import { useEffect, useRef, useState } from "react";
import { createMediaDownloadUrl, fetchMediaBlob } from "../api.ts";
import { getCachedMediaUrl, rememberMediaBlob } from "../mediaCache.ts";
import { languageLabel } from "../asr.ts";
import {
  DIRECT_DOWNLOAD_THRESHOLD,
  EXECUTABLE_FILE_WARNING,
} from "../../../shared/fileTransfer.ts";
import {
  downloadBlob,
  fileCategory,
  fileExtension,
  formatFileSize,
  isExecutableFile,
  triggerNativeDownload,
  type FileContent,
} from "../files.ts";
import type { Message } from "../types.ts";
import { Icon } from "./Icon";

export type ImageContent = {
  mediaId: string;
  mime: string;
  size: number;
  width?: number;
  height?: number;
};

export type VoiceContent = {
  mediaId: string;
  mime: string;
  size: number;
  duration: number;
};

export type MediaContent = ImageContent | VoiceContent | FileContent;

/** 一条语音消息的转写状态，由 App 以 mediaId 为 key 维护。 */
export type VoiceTranscriptEntry = {
  status: "pending" | "done" | "error";
  text?: string;
  error?: string;
  engine?: string;
  lang?: string;
};

export type VoiceTranscriptState = Record<string, VoiceTranscriptEntry>;

export function parseMediaContent(message: Message): MediaContent | null {
  if (
    message.type !== "image" &&
    message.type !== "voice" &&
    message.type !== "file"
  ) {
    return null;
  }
  try {
    const parsed = JSON.parse(message.content);
    if (!parsed?.mediaId) return null;
    return parsed as MediaContent;
  } catch {
    return null;
  }
}

export function FileMessage({
  content,
  onOpen,
  onNotice,
}: {
  content: FileContent;
  onOpen: (content: FileContent) => void;
  /** 大文件下载失败时给一条 toast；不传则只把按钮改成「下载失败」。 */
  onNotice?: (text: string) => void;
}) {
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState(false);
  const name = content.name || "文件";
  const extension = fileExtension(name);
  const category = fileCategory(extension);
  /** 可执行文件 / 安装包：只加一个「可执行」小标签提示来源，不拦发送。 */
  const executable = isExecutableFile(name);
  const badge = extension ? extension.toUpperCase().slice(0, 4) : "FILE";
  /**
   * 大文件不再 fetch 成 Blob（200MB 手机端容易 OOM），先换 10 分钟签名短链，
   * 再交给浏览器原生下载；≤50MB 保持原来的 Blob 下载逻辑。
   */
  const largeFile = content.size > DIRECT_DOWNLOAD_THRESHOLD;

  const download = async () => {
    if (downloading) return;
    setDownloading(true);
    setError(false);
    try {
      if (largeFile) {
        const { url } = await createMediaDownloadUrl(content.mediaId, name);
        triggerNativeDownload(url);
        return;
      }
      const blob = await fetchMediaBlob(content.mediaId);
      downloadBlob(blob, name);
    } catch {
      setError(true);
      if (largeFile) onNotice?.("下载失败");
    } finally {
      setDownloading(false);
    }
  };

  const badgeAndMeta = (
    <>
      <span className={`file-badge ${category}`} aria-hidden="true">
        {badge}
      </span>
      <span className="file-meta">
        <span className="file-name" title={name}>
          {name}
        </span>
        <span className="file-size">
          {executable ? (
            <span className="file-warn" title={EXECUTABLE_FILE_WARNING}>
              可执行
            </span>
          ) : null}
          {formatFileSize(content.size)}
          {executable ? null : <span className="file-open-hint"> · 打开</span>}
        </span>
      </span>
    </>
  );

  return (
    <div
      className={`file-message${downloading ? " loading" : ""}${error ? " error" : ""}`}
      data-testid="file-message"
    >
      {/* 可执行文件/安装包不提供在线「打开」：预览无意义，且等于诱导用户直接运行 */}
      {executable ? (
        <div
          className="file-open is-static"
          data-testid="file-open-static"
          title={EXECUTABLE_FILE_WARNING}
        >
          {badgeAndMeta}
        </div>
      ) : (
        <button
          type="button"
          className="file-open"
          data-testid="file-open"
          title={`打开 ${name}`}
          aria-label={`预览文件 ${name}`}
          onClick={() => onOpen(content)}
        >
          {badgeAndMeta}
        </button>
      )}
      <button
        type="button"
        className="file-download"
        data-testid="file-download"
        title={largeFile ? "下载文件（大文件走浏览器原生下载）" : "下载文件"}
        aria-label="下载文件"
        onClick={() => void download()}
        disabled={downloading}
      >
        <Icon name="download" size={16} />
        <span>{downloading ? "下载中…" : error ? "下载失败" : "下载"}</span>
      </button>
    </div>
  );
}

function useMediaUrl(mediaId: string): {
  url: string | null;
  error: string | null;
} {
  // 发送方刚上传的图、以及滚动时已经加载过的图，直接从缓存拿 object URL，
  // 不再走一次鉴权下载 + 解码。
  const [url, setUrl] = useState<string | null>(() => getCachedMediaUrl(mediaId));
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const cached = getCachedMediaUrl(mediaId);
    if (cached) {
      setUrl(cached);
      setError(null);
      return;
    }
    let alive = true;
    setUrl(null);
    setError(null);
    fetchMediaBlob(mediaId)
      .then((blob) => {
        if (!alive) return;
        setUrl(rememberMediaBlob(mediaId, blob));
      })
      .catch((err: unknown) => {
        if (alive) setError(err instanceof Error ? err.message : "加载失败");
      });
    return () => {
      alive = false;
    };
  }, [mediaId]);

  return { url, error };
}

export function ImageMessage({
  content,
  onOpen,
}: {
  content: ImageContent;
  onOpen: (url: string, mime?: string, origin?: DOMRect) => void;
}) {
  const { url, error } = useMediaUrl(content.mediaId);
  const ratio =
    content.width && content.height
      ? Math.min(Math.max(content.width / content.height, 0.45), 2.2)
      : 1.25;

  if (error) {
    return (
      <div className="media-error">
        <Icon name="image" size={18} />
        {error}
      </div>
    );
  }

  return (
    <button
      type="button"
      className="image-message"
      style={{ aspectRatio: String(ratio) }}
      onClick={(event) =>
        url && onOpen(url, content.mime, event.currentTarget.getBoundingClientRect())
      }
      disabled={!url}
      aria-label="预览图片"
      title="点击预览大图"
      data-testid="image-preview"
    >
      {url ? (
        <>
          <img src={url} alt="聊天图片" loading="lazy" />
          <span className="image-message-hint" aria-hidden="true">
            <Icon name="expand" size={13} />
            预览
          </span>
        </>
      ) : (
        <span className="media-loading">
          <i />
        </span>
      )}
    </button>
  );
}

export function VoiceMessage({ content }: { content: VoiceContent }) {
  const { url, error } = useMediaUrl(content.mediaId);
  const audioRef = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [progress, setProgress] = useState(0);
  const duration = Math.max(0.1, Number(content.duration) || 1);

  const toggle = () => {
    const audio = audioRef.current;
    if (!audio || !url) return;
    if (playing) {
      audio.pause();
      setPlaying(false);
    } else {
      void audio.play().then(() => setPlaying(true)).catch(() => undefined);
    }
  };

  if (error) {
    return (
      <div className="media-error">
        <Icon name="mic" size={18} />
        {error}
      </div>
    );
  }

  const bars = 18;
  const activeBars = Math.round(progress * bars);

  return (
    <div className={`voice-message${playing ? " playing" : ""}`}>
      <button
        type="button"
        className="voice-play"
        onClick={toggle}
        disabled={!url}
        aria-label={playing ? "暂停语音" : "播放语音"}
      >
        <Icon name={playing ? "pause" : "play"} size={17} />
      </button>
      <div className="voice-wave" aria-hidden="true">
        {Array.from({ length: bars }, (_, index) => (
          <i
            key={index}
            className={index < activeBars ? "active" : ""}
            style={{ height: `${7 + ((index * 7) % 13)}px` }}
          />
        ))}
      </div>
      <span className="voice-duration">{Math.ceil(duration)}″</span>
      {url && (
        <audio
          ref={audioRef}
          src={url}
          preload="metadata"
          onTimeUpdate={(event) => {
            const audio = event.currentTarget;
            if (audio.duration) setProgress(audio.currentTime / audio.duration);
          }}
          onEnded={() => {
            setPlaying(false);
            setProgress(0);
          }}
          onPause={() => setPlaying(false)}
          onPlay={() => setPlaying(true)}
        />
      )}
    </div>
  );
}

/** 服务端可能返回各种引擎代号，统一映射成界面上的中文小标签。 */
const ENGINE_LABELS: Record<string, string> = {
  macos: "macOS 语音识别",
  "macos-speech": "macOS 语音识别",
  "apple-speech": "macOS 语音识别",
  sfspeech: "macOS 语音识别",
  speech: "macOS 语音识别",
  funasr: "FunASR 识别",
  paraformer: "Paraformer 识别",
  sensevoice: "SenseVoice 识别",
  whisper: "Whisper 识别",
  "whisper-cpp": "Whisper 识别",
  "whisper.cpp": "Whisper 识别",
  sherpa: "Sherpa 识别",
  "sherpa-onnx": "Sherpa 识别",
  vosk: "Vosk 识别",
  browser: "浏览器识别",
  "web-speech": "浏览器识别",
  mock: "模拟识别",
  stub: "模拟识别",
  fake: "模拟识别",
};

function engineLabel(engine?: string): string {
  const raw = (engine ?? "").trim();
  if (!raw) return "";
  const key = raw.toLowerCase().replace(/[\s_]+/g, "-");
  const exact = ENGINE_LABELS[key];
  if (exact) return exact;
  if (key.includes("whisper")) return "Whisper 识别";
  if (
    key.includes("funasr") ||
    key.includes("paraformer") ||
    key.includes("sensevoice")
  ) {
    return "FunASR 识别";
  }
  if (key.includes("speech") || key.includes("sfspeech") || key.includes("apple")) {
    return "macOS 语音识别";
  }
  if (key.includes("sherpa")) return "Sherpa 识别";
  if (key.includes("vosk")) return "Vosk 识别";
  if (key.includes("mock") || key.includes("stub") || key.includes("fake")) {
    return "模拟识别";
  }
  return raw;
}

/**
 * 语音气泡下方的转写区：未转写时是「转文字」小按钮，转写中/失败/完成
 * 时分别展示状态、错误与可收起的文字卡片。状态全部来自 App 的
 * transcriptState，本组件只负责展示与本地收起。
 */
export function VoiceTranscript({
  mediaId,
  entry,
  asrEnabled,
  onTranscribe,
}: {
  mediaId: string;
  entry?: VoiceTranscriptEntry;
  asrEnabled: boolean;
  onTranscribe: (mediaId: string, options?: { force?: boolean }) => void;
}) {
  const [collapsed, setCollapsed] = useState(false);
  const status = entry?.status;

  useEffect(() => {
    setCollapsed(false);
  }, [status]);

  if (!entry) {
    if (!asrEnabled) return null;
    return (
      <button
        type="button"
        className="voice-transcribe"
        data-testid="voice-transcribe"
        title="把这段语音转成文字"
        aria-label="转文字"
        onClick={() => onTranscribe(mediaId)}
      >
        转文字
      </button>
    );
  }

  if (entry.status === "pending") {
    return (
      <button
        type="button"
        className="voice-transcribe pending"
        data-testid="voice-transcribe"
        aria-busy="true"
        disabled
      >
        <i className="voice-spinner" aria-hidden="true" />
        正在转文字…
      </button>
    );
  }

  if (entry.status === "error") {
    return (
      <div className="voice-transcript error" data-testid="voice-transcript-error">
        <div className="voice-transcript-error-main">
          <span>转文字失败</span>
          <button
            type="button"
            className="voice-transcript-retry"
            data-testid="voice-transcript-retry"
            onClick={() => onTranscribe(mediaId)}
          >
            <Icon name="refresh" size={11} />
            重试
          </button>
        </div>
        {entry.error && (
          <span className="voice-transcript-error-detail" title={entry.error}>
            {entry.error}
          </span>
        )}
      </div>
    );
  }

  const text = (entry.text ?? "").trim();
  const label = engineLabel(entry.engine);
  const langLabel = languageLabel(entry.lang);

  if (collapsed) {
    return (
      <div className="voice-transcript-actions">
        <button
          type="button"
          className="voice-transcribe show"
          onClick={() => setCollapsed(false)}
        >
          显示文字
        </button>
        {!text && (
          <button
            type="button"
            className="voice-transcript-retry"
            data-testid="voice-transcript-retry"
            onClick={() => onTranscribe(mediaId)}
          >
            <Icon name="refresh" size={11} />
            重试
          </button>
        )}
      </div>
    );
  }

  return (
    <div
      className="voice-transcript"
      data-testid="voice-transcript"
      aria-label="语音转文字结果"
    >
      <div className="voice-transcript-head">
        <span className="voice-transcript-label">
          文字转写{label ? ` · ${label}` : ""}
          {langLabel ? ` · ${langLabel}` : ""}
        </span>
        <span className="voice-transcript-tools">
          <button
            type="button"
            className="voice-transcript-retry"
            data-testid="voice-retranscribe"
            title="按当前语言重新识别这段语音"
            onClick={() => onTranscribe(mediaId, { force: true })}
          >
            <Icon name="refresh" size={11} />
            重新识别
          </button>
          <button
            type="button"
            className="voice-transcript-collapse"
            onClick={() => setCollapsed(true)}
          >
            收起
          </button>
        </span>
      </div>
      {text ? (
        <p className="voice-transcript-text">{text}</p>
      ) : (
        <div className="voice-transcript-empty">
          <span>没有听清这段语音</span>
          <button
            type="button"
            className="voice-transcript-retry"
            data-testid="voice-transcript-retry"
            onClick={() => onTranscribe(mediaId)}
          >
            <Icon name="refresh" size={11} />
            重试
          </button>
        </div>
      )}
    </div>
  );
}
