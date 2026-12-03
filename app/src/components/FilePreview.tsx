import { useEffect, useRef, useState } from "react";
import { renderAsync } from "docx-preview";
import { createMediaDownloadUrl, fetchMediaBlob } from "../api.ts";
import { sanitizeDocxDom } from "../docxSanitize.ts";
import {
  DIRECT_DOWNLOAD_THRESHOLD,
  EXECUTABLE_FILE_WARNING,
} from "../../../shared/fileTransfer.ts";
import {
  DOCX_PREVIEW_LIMIT,
  downloadBlob,
  fileCategory,
  fileExtension,
  filePreviewKind,
  formatFileSize,
  isExecutableFile,
  readTextPreview,
  TEXT_PREVIEW_LIMIT,
  triggerNativeDownload,
  XLSX_PREVIEW_LIMIT,
  type FileContent,
  type FilePreviewKind,
  type TextPreview,
} from "../files.ts";
import { Icon } from "./Icon";
import { ImagePreview } from "./ImagePreview";
import { PreviewFallback } from "./FilePreviewFallback";
import { XlsxPreview } from "./XlsxPreview";

type LoadState =
  | { status: "loading" }
  | { status: "ready"; url: string; blob: Blob }
  | { status: "error"; message: string };

type TextState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "ready"; preview: TextPreview }
  | { status: "error"; message: string };

/**
 * Word 的项目符号用的是 Symbol 字体的私用区字符（U+F0B7 之类）。
 * macOS 没有 Symbol 字体，Chromium 会退化成方框；这里把常见的几个映射回
 * 普通 Unicode，并把 font-family: Symbol 换成有字形的系统字体。
 */
const SYMBOL_GLYPHS: Record<string, string> = {
  "\uF0B7": "•",
  "\uF0A7": "▪",
  "\uF0D8": "➢",
  "\uF0FC": "✓",
  "\uF0A8": "◆",
  "\uF076": "❖",
  "\uF0E0": "→",
  "\uF06C": "●",
  "\uF06E": "■",
  "\uF075": "❑",
  "\uF0D7": "◆",
};

function normalizeDocxGlyphs(container: HTMLElement): void {
  for (const style of container.querySelectorAll("style")) {
    const css = style.textContent;
    if (!css || !/[\uF000-\uF0FF]|Symbol/.test(css)) continue;
    style.textContent = css
      .replace(/[\uF000-\uF0FF]/g, (char) => SYMBOL_GLYPHS[char] ?? char)
      .replace(
        /font-family:\s*Symbol;?/g,
        'font-family: "Apple Symbols", "Segoe UI Symbol", "Noto Sans Symbols", sans-serif;',
      );
  }
}

/** Word 文档渲染状态；内容由 docx-preview 直接写进容器 DOM。 */
type DocxState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "ready" }
  | { status: "error"; message: string };

/**
 * 关闭预览时不能立刻 revoke：PDF 阅读器与音视频元素在卸载后还会补发一次
 * 请求，立即回收会让 Chrome 控制台报 net::ERR_FILE_NOT_FOUND。这里延迟
 * 15 秒回收，既让迟到请求拿到内容，也不会长期占住大文件内存。
 */
const pendingRevokes = new Map<string, number>();

function releaseObjectUrl(url: string): void {
  const existing = pendingRevokes.get(url);
  if (existing) window.clearTimeout(existing);
  const timer = window.setTimeout(() => {
    pendingRevokes.delete(url);
    URL.revokeObjectURL(url);
  }, 15000);
  pendingRevokes.set(url, timer);
}

const KIND_LABELS: Record<FilePreviewKind, string> = {
  pdf: "PDF 文档",
  image: "图片",
  video: "视频",
  audio: "音频",
  text: "文本",
  docx: "Word 文档",
  xlsx: "Excel 表格",
  office: "Office 文档",
  archive: "压缩包",
  other: "文件",
};

function fallbackCopy(
  kind: FilePreviewKind,
  extension: string,
): { title: string; description: string } {
  if (kind === "docx") {
    return {
      title: "这个 Word 文档暂时打不开",
      description: "可能设置了打开密码或用了不支持的排版，下载后用 Word / WPS 查看。",
    };
  }
  if (kind === "xlsx") {
    return {
      title: "这个表格暂时打不开",
      description: "可能设置了打开密码或文件已损坏，下载后用 Excel / WPS 查看。",
    };
  }
  if (kind === "office") {
    return {
      title: "此文档暂不支持在线预览",
      description: "下载后用 Word / Excel / PowerPoint / WPS 等本地应用打开。",
    };
  }
  if (kind === "archive") {
    return {
      title: "压缩包暂不支持在线预览",
      description: "下载后解压查看。",
    };
  }
  if (kind === "other") {
    return {
      title: extension ? `.${extension} 文件暂不支持在线预览` : "此文件暂不支持在线预览",
      description: "下载后用本地应用打开。",
    };
  }
  return {
    title: "暂时无法预览",
    description: "下载后用本地应用打开。",
  };
}

/**
 * 文件消息的全屏预览：PDF 用浏览器内置阅读器，图片 / 视频 / 音频用原生标签，
 * 文本只读展示。Office 与压缩包不解析，给出说明和下载入口。
 *
 * 预览内容通过 fetchMediaBlob 取回后在本地生成 blob URL，所以不会触发下载，
 * 也不需要服务端新增接口；关闭时回收 URL，Esc / 关闭按钮 / 点击空白处都能退出。
 */
export function FilePreview({
  file,
  onClose,
}: {
  file: FileContent | null;
  onClose: () => void;
}) {
  const [load, setLoad] = useState<LoadState>({ status: "loading" });
  const [text, setText] = useState<TextState>({ status: "idle" });
  const [docx, setDocx] = useState<DocxState>({ status: "idle" });
  const [docxPage, setDocxPage] = useState(1);
  const [docxPageCount, setDocxPageCount] = useState(0);
  const [docxZoom, setDocxZoom] = useState(1);
  const [mediaFailed, setMediaFailed] = useState(false);
  const [retryKey, setRetryKey] = useState(0);
  // 大文件下载走签名短链：记录「获取链接中 / 失败」用于按钮反馈。
  const [downloading, setDownloading] = useState(false);
  const [downloadFailed, setDownloadFailed] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const docxRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const previousFocus = useRef<HTMLElement | null>(null);
  // ChatView 每次渲染都会传新的 onClose；用 ref 固定住，避免 effect 反复重跑。
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const mediaId = file?.mediaId ?? null;
  const name = file?.name?.trim() || "文件";
  const extension = fileExtension(name);
  const category = fileCategory(extension);
  const kind = file ? filePreviewKind(name, file.mime) : "other";
  const badge = extension ? extension.toUpperCase().slice(0, 4) : "FILE";
  /**
   * 超过 DIRECT_DOWNLOAD_THRESHOLD（50MB）的文件不整包 fetch 成 Blob，
   * 避免手机端 OOM；只显示说明卡 + 签名短链下载入口。
   */
  const largeFile = Boolean(file && file.size > DIRECT_DOWNLOAD_THRESHOLD);

  useEffect(() => {
    if (!mediaId || !file) return;
    let alive = true;
    let objectUrl: string | null = null;
    const previewKind = filePreviewKind(file.name, file.mime);

    setLoad({ status: "loading" });
    setText({ status: "idle" });
    setDocx({ status: "idle" });
    setMediaFailed(false);
    setDownloading(false);
    setDownloadFailed(false);

    // 大文件不进预览：不 fetch、不创建 blob URL，界面由 content() 走说明卡分支。
    if (file.size > DIRECT_DOWNLOAD_THRESHOLD) return;

    fetchMediaBlob(mediaId)
      .then(async (blob) => {
        if (!alive) return;
        objectUrl = URL.createObjectURL(blob);
        setLoad({ status: "ready", url: objectUrl, blob });
        if (previewKind !== "text") return;
        setText({ status: "loading" });
        try {
          const preview = await readTextPreview(blob);
          if (alive) setText({ status: "ready", preview });
        } catch {
          if (alive) {
            setText({ status: "error", message: "文本读取失败，请下载后查看" });
          }
        }
      })
      .catch((error: unknown) => {
        if (!alive) return;
        setLoad({
          status: "error",
          message: error instanceof Error ? error.message : "文件加载失败",
        });
      });

    return () => {
      alive = false;
      if (objectUrl) releaseObjectUrl(objectUrl);
    };
    // file 的 name / mime 与 mediaId 同步变化，按 mediaId 重新拉取即可。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mediaId, retryKey]);

  // .docx 在浏览器里解压 OOXML 再排成 DOM：docx-preview 直接往容器里写节点，
  // 所以这里不用受控渲染，切换文件 / 关闭时清空容器即可。
  useEffect(() => {
    if (kind !== "docx" || load.status !== "ready") return;
    const container = docxRef.current;
    if (!container) return;
    setDocxPage(1);
    setDocxPageCount(0);
    setDocxZoom(1);
    if (load.blob.size > DOCX_PREVIEW_LIMIT) {
      setDocx({
        status: "error",
        message: "文件较大，浏览器解析会明显卡顿，建议下载后查看。",
      });
      return;
    }

    let alive = true;
    container.innerHTML = "";
    setDocx({ status: "loading" });
    // 手机 / 窄窗口放不下 A4 的固定页宽：改成按容器宽度排版，
    // 否则 794px 的页面会被裁掉一半，还要横向拖着看。
    const narrow = document.documentElement.clientWidth < 900;
    renderAsync(load.blob, container, container, {
      className: "docx",
      inWrapper: true,
      breakPages: !narrow,
      ignoreWidth: narrow,
      ignoreHeight: narrow,
      renderHeaders: true,
      renderFooters: true,
      renderFootnotes: true,
      renderEndnotes: true,
      // 图片内联成 data URL：关掉预览时容器一清空就回收，不留 blob 缓存。
      useBase64URL: true,
    })
      .then(() => {
        if (!alive) return;
        // 先清洗再套字形：清洗会删掉部分节点，顺序反过来会白跑一遍。
        sanitizeDocxDom(container);
        normalizeDocxGlyphs(container);
        const pages = container.querySelectorAll(".docx-wrapper > section.docx");
        setDocxPageCount(pages.length);
        setDocxPage(1);
        setDocx({ status: "ready" });
      })
      .catch(() => {
        if (!alive) return;
        container.innerHTML = "";
        setDocx({
          status: "error",
          message: "这个 .docx 解析失败，可能加了打开密码或用了不支持的排版；下载后用 Word / WPS 查看。",
        });
      });

    return () => {
      alive = false;
      container.innerHTML = "";
    };
  }, [kind, load]);

  // docx 的翻页：滚动时高亮最近的一页，点上一个 / 下一个把那一页滚到顶部。
  useEffect(() => {
    if (kind !== "docx" || docx.status !== "ready" || docxPageCount === 0) return;
    const stage = stageRef.current;
    const container = docxRef.current;
    if (!stage || !container) return;
    const pages = Array.from(
      container.querySelectorAll<HTMLElement>(".docx-wrapper > section.docx"),
    );
    if (pages.length === 0) return;

    const onScroll = () => {
      const stageTop = stage.getBoundingClientRect().top;
      let nearest = 1;
      let nearestDistance = Number.POSITIVE_INFINITY;
      pages.forEach((page, index) => {
        const distance = Math.abs(page.getBoundingClientRect().top - stageTop - 12);
        if (distance < nearestDistance) {
          nearestDistance = distance;
          nearest = index + 1;
        }
      });
      setDocxPage(nearest);
    };

    stage.addEventListener("scroll", onScroll, { passive: true });
    onScroll();
    return () => stage.removeEventListener("scroll", onScroll);
  }, [kind, docx.status, docxPageCount]);

  useEffect(() => {
    if (!mediaId) return;
    previousFocus.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const focusFrame = window.requestAnimationFrame(() => {
      closeRef.current?.focus({ preventScroll: true });
    });

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key !== "Tab") return;
      const dialog = dialogRef.current;
      if (!dialog) return;
      const focusables = Array.from(
        dialog.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input, [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((element) => element.offsetParent !== null);
      if (!focusables.length) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const activeInside = dialog.contains(document.activeElement);
      if (event.shiftKey) {
        if (!activeInside || document.activeElement === first) {
          event.preventDefault();
          last.focus();
        }
      } else if (!activeInside || document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.cancelAnimationFrame(focusFrame);
      window.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previousOverflow;
      const previous = previousFocus.current;
      if (previous?.isConnected) previous.focus({ preventScroll: true });
    };
  }, [mediaId]);

  if (!file) return null;
  const currentFile = file;

  const pdfSupported =
    typeof navigator === "undefined" || navigator.pdfViewerEnabled !== false;
  const download = () => {
    if (downloading) return;
    if (largeFile) {
      setDownloading(true);
      setDownloadFailed(false);
      void createMediaDownloadUrl(currentFile.mediaId, name)
        .then(({ url }) => triggerNativeDownload(url))
        .catch(() => setDownloadFailed(true))
        .finally(() => setDownloading(false));
      return;
    }
    if (load.status !== "ready") return;
    downloadBlob(load.blob, name);
  };

  const executable = isExecutableFile(name);
  const fallback = fallbackCopy(kind, extension);
  // 可执行文件 / 安装包：说明卡换成醒目的来源提醒，仍然只提示、不拦下载。
  if (executable) {
    fallback.title = "可执行文件 / 安装包";
    fallback.description = EXECUTABLE_FILE_WARNING + "；下载后在系统里打开。";
  }
  const mediaFallback = {
    title: "无法在当前应用内显示",
    description: "可能是浏览器不支持的编码格式，下载后用本地应用打开。",
  };

  const docxSections = () =>
    Array.from(
      docxRef.current?.querySelectorAll<HTMLElement>(
        ".docx-wrapper > section.docx",
      ) ?? [],
    );

  /** 跳到某一页：把页面顶端滚到可视区顶部，而不是整篇文档重新排版。 */
  const goDocxPage = (target: number) => {
    const stage = stageRef.current;
    const pages = docxSections();
    if (!stage || pages.length === 0) return;
    const index = Math.min(pages.length, Math.max(1, target)) - 1;
    const page = pages[index];
    const stageRect = stage.getBoundingClientRect();
    const top =
      page.getBoundingClientRect().top - stageRect.top + stage.scrollTop - 12;
    stage.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
    setDocxPage(index + 1);
  };

  const zoomDocx = (delta: number) => {
    setDocxZoom((value) => {
      const next = Math.min(2, Math.max(0.5, value + delta));
      return Math.round(next * 100) / 100;
    });
  };

  const fitDocxWidth = () => {
    const stage = stageRef.current;
    const page = docxSections()[0];
    if (!stage || !page) return;
    // CSS zoom 会同时影响 offsetWidth 和 getBoundingClientRect，先还原到 100% 再量。
    const baseWidth = page.offsetWidth / docxZoom || 794;
    const available = Math.max(220, stage.clientWidth - 36);
    const next = Math.min(2, Math.max(0.4, available / baseWidth));
    setDocxZoom(Math.round(next * 100) / 100);
  };

  const content = () => {
    if (largeFile) {
      return (
        <PreviewFallback
          badge={badge}
          category={category}
          title="文件较大，暂不在线预览"
          description={`文件较大（${formatFileSize(currentFile.size)}），请下载后用本地应用打开。`}
          testId="file-preview-too-large"
          onDownload={download}
        />
      );
    }
    if (load.status === "loading") {
      return (
        <div className="file-preview-loading" data-testid="file-preview-loading">
          <i className="file-preview-spinner" aria-hidden="true" />
          正在加载…
        </div>
      );
    }
    if (load.status === "error") {
      return (
        <PreviewFallback
          badge={badge}
          category={category}
          title="文件加载失败"
          description={load.message}
          testId="file-preview-error"
          extra={
            <button
              type="button"
              className="file-preview-retry"
              onClick={() => setRetryKey((value) => value + 1)}
            >
              <Icon name="refresh" size={14} />
              重试
            </button>
          }
        />
      );
    }

    if (kind === "pdf") {
      if (!pdfSupported) {
        return (
          <PreviewFallback
            badge={badge}
            category={category}
            title="当前浏览器不支持 PDF 预览"
            description="下载后用系统应用打开，或在 Chrome / Edge / Paopao 桌面版里查看。"
            testId="file-preview-pdf-fallback"
            onDownload={download}
          />
        );
      }
      return (
        <iframe
          className="file-preview-frame"
          src={`${load.url}#view=FitH`}
          title={name}
          data-testid="file-preview-pdf"
        />
      );
    }

    if (kind === "image") {
      if (mediaFailed) {
        return (
          <PreviewFallback
            badge={badge}
            category={category}
            {...mediaFallback}
            testId="file-preview-media-fallback"
            onDownload={download}
          />
        );
      }
      return (
        <ImagePreview
          url={load.url}
          name={name}
          onError={() => setMediaFailed(true)}
        />
      );
    }

    if (kind === "video") {
      if (mediaFailed) {
        return (
          <PreviewFallback
            badge={badge}
            category={category}
            {...mediaFallback}
            testId="file-preview-media-fallback"
            onDownload={download}
          />
        );
      }
      return (
        <video
          className="file-preview-video"
          src={load.url}
          controls
          playsInline
          preload="metadata"
          data-testid="file-preview-video"
          onError={() => setMediaFailed(true)}
        />
      );
    }

    if (kind === "audio") {
      if (mediaFailed) {
        return (
          <PreviewFallback
            badge={badge}
            category={category}
            {...mediaFallback}
            testId="file-preview-media-fallback"
            onDownload={download}
          />
        );
      }
      return (
        <div className="file-preview-audio">
          <span className={`file-badge ${category}`} aria-hidden="true">
            {badge}
          </span>
          <span className="file-preview-audio-name" title={name}>
            {name}
          </span>
          <audio
            src={load.url}
            controls
            preload="metadata"
            data-testid="file-preview-audio"
            onError={() => setMediaFailed(true)}
          />
        </div>
      );
    }

    if (kind === "text") {
      if (text.status === "ready") {
        const preview = text.preview;
        return (
          <div className="file-preview-textbox" data-testid="file-preview-textbox">
            {(preview.truncated || preview.encoding !== "UTF-8") && (
              <div className="file-preview-textbar">
                {preview.truncated && (
                  <span>文件较大，仅显示前 {formatFileSize(TEXT_PREVIEW_LIMIT)}</span>
                )}
                {preview.encoding !== "UTF-8" && (
                  <span>按 {preview.encoding} 解码</span>
                )}
              </div>
            )}
            <pre className="file-preview-text" data-testid="file-preview-text">
              {preview.text || "（空文件）"}
            </pre>
          </div>
        );
      }
      if (text.status === "error") {
        return (
          <PreviewFallback
            badge={badge}
            category={category}
            title="文本读取失败"
            description={text.message}
            testId="file-preview-text-error"
            onDownload={download}
          />
        );
      }
      return (
        <div className="file-preview-loading" data-testid="file-preview-loading">
          <i className="file-preview-spinner" aria-hidden="true" />
          正在读取文本…
        </div>
      );
    }

    if (kind === "xlsx") {
      if (load.blob.size > XLSX_PREVIEW_LIMIT) {
        return (
          <PreviewFallback
            badge={badge}
            category={category}
            title="表格较大，暂不在线渲染"
            description={`超过 ${formatFileSize(XLSX_PREVIEW_LIMIT)} 的表格直接下载后用 Excel / WPS 打开更稳。`}
            testId="file-preview-xlsx-too-large"
            onDownload={download}
          />
        );
      }
      return (
        <XlsxPreview blob={load.blob} name={name} onDownload={download} />
      );
    }

    if (kind === "docx") {
      if (docx.status === "error") {
        return (
          <PreviewFallback
            badge={badge}
            category={category}
            title={fallback.title}
            description={docx.message}
            testId="file-preview-docx-error"
            onDownload={download}
          />
        );
      }
      return (
        <div
          className="file-preview-docx"
          data-testid="file-preview-docx"
          aria-busy={docx.status !== "ready"}
        >
          <div
            ref={docxRef}
            className="file-preview-docx-pages"
            style={{ zoom: docxZoom }}
          />
          {docx.status !== "ready" && (
            <div
              className="file-preview-loading file-preview-docx-loading"
              data-testid="file-preview-docx-loading"
            >
              <i className="file-preview-spinner" aria-hidden="true" />
              正在排版…
            </div>
          )}
        </div>
      );
    }

    return (
      <PreviewFallback
        badge={badge}
        category={category}
        title={fallback.title}
        description={fallback.description}
        testId="file-preview-fallback"
        onDownload={download}
      />
    );
  };

  return (
    <div
      ref={dialogRef}
      className="file-preview"
      data-testid="file-preview"
      role="dialog"
      aria-modal="true"
      aria-label={`文件预览：${name}`}
      onClick={() => onCloseRef.current()}
    >
      <header
        className="file-preview-head"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="file-preview-title">
          <span className={`file-badge ${category}`} aria-hidden="true">
            {badge}
          </span>
          <span className="file-preview-heading">
            <strong title={name}>{name}</strong>
            <span className="file-preview-sub">
              {KIND_LABELS[kind]} · {formatFileSize(file.size)}
            </span>
          </span>
        </div>
        <div className="file-preview-actions">
          <button
            type="button"
            className="file-preview-action"
            data-testid="file-preview-download"
            onClick={download}
            disabled={downloading || (!largeFile && load.status !== "ready")}
          >
            <Icon name="download" size={15} />
            {downloading ? "下载中…" : downloadFailed ? "下载失败" : "下载"}
          </button>
          <button
            type="button"
            ref={closeRef}
            className="file-preview-action close"
            data-testid="file-preview-close"
            aria-label="关闭文件预览"
            onClick={() => onCloseRef.current()}
          >
            <Icon name="close" size={19} />
          </button>
        </div>
      </header>

      <div
        ref={stageRef}
        className={`file-preview-stage kind-${kind}`}
        onClick={(event) => event.stopPropagation()}
      >
        {content()}
      </div>

      {kind === "docx" && docx.status === "ready" && docxPageCount > 0 && (
        <div
          className="file-preview-tools docx-tools"
          role="toolbar"
          aria-label="文档浏览工具"
          data-testid="docx-tools"
          onClick={(event) => event.stopPropagation()}
        >
          <button
            type="button"
            className="file-preview-tool"
            aria-label="上一页"
            data-testid="docx-prev"
            disabled={docxPage <= 1}
            onClick={() => goDocxPage(docxPage - 1)}
          >
            <Icon name="chevronLeft" size={16} />
          </button>
          <span className="file-preview-tool-label" data-testid="docx-page">
            {docxPage} / {docxPageCount}
          </span>
          <button
            type="button"
            className="file-preview-tool"
            aria-label="下一页"
            data-testid="docx-next"
            disabled={docxPage >= docxPageCount}
            onClick={() => goDocxPage(docxPage + 1)}
          >
            <Icon name="chevronRight" size={16} />
          </button>
          <i className="file-preview-tools-divider" aria-hidden="true" />
          <button
            type="button"
            className="file-preview-tool"
            aria-label="缩小文档"
            data-testid="docx-zoom-out"
            disabled={docxZoom <= 0.5}
            onClick={() => zoomDocx(-0.1)}
          >
            <Icon name="minus" size={16} />
          </button>
          <button
            type="button"
            className="file-preview-tool file-preview-tool-label"
            aria-label="重置文档缩放"
            title="点击还原到 100%"
            data-testid="docx-zoom-reset"
            onClick={() => setDocxZoom(1)}
          >
            {Math.round(docxZoom * 100)}%
          </button>
          <button
            type="button"
            className="file-preview-tool"
            aria-label="放大文档"
            data-testid="docx-zoom-in"
            disabled={docxZoom >= 2}
            onClick={() => zoomDocx(0.1)}
          >
            <Icon name="plus" size={16} />
          </button>
          <button
            type="button"
            className="file-preview-tool"
            aria-label="适应宽度"
            data-testid="docx-fit"
            onClick={fitDocxWidth}
          >
            <Icon name="expand" size={16} />
          </button>
        </div>
      )}

      {kind !== "xlsx" &&
        !(kind === "image" && !mediaFailed) &&
        !(kind === "docx" && docx.status === "ready" && docxPageCount > 0) && (
          <div className="file-preview-foot">按 Esc 关闭</div>
        )}
    </div>
  );
}
