import { useEffect, useRef, useState } from "react";
import {
  createMomentGroup,
  deleteMomentMedia,
  fetchLinkPreview,
  fetchMomentGroups,
  publishMoment,
  uploadMomentMedia,
} from "../api.ts";
import { prepareImage } from "../image.ts";
import { useMomentLocation } from "../hooks/useMomentLocation.ts";
import type {
  LinkPreview,
  Moment,
  MomentGroup,
  MomentMedia,
  MusicSong,
  User,
} from "../types.ts";
import { MUSIC_SOURCE_LABEL } from "../../../shared/music.ts";
import { Avatar } from "./Avatar";
import { Icon } from "./Icon";
import { Modal } from "./Modal";
import { AlbumArt } from "./AlbumArt";
import { MusicPicker } from "./MusicPicker";

type DraftImage = {
  key: string;
  file: File;
  previewUrl: string;
  width?: number;
  height?: number;
  uploaded?: MomentMedia;
};

type DraftVideo = {
  file: File;
  previewUrl: string;
  posterBlob: Blob | null;
  posterUrl: string | null;
  width?: number;
  height?: number;
  duration: number;
  uploaded?: MomentMedia;
  posterUploaded?: MomentMedia;
};

type Props = {
  open: boolean;
  me: User;
  friends: User[];
  /** 从「广场」打开时默认勾选「公开到广场」。 */
  defaultPublic?: boolean;
  onClose: () => void;
  onPublished: (moment: Moment) => void;
  onNotice: (text: string) => void;
};

const MAX_IMAGES = 9;
const MAX_TEXT = 500;
const MAX_LOCATION = 30;
const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
const MAX_VIDEO_BYTES = 50 * 1024 * 1024;
const MAX_VIDEO_SECONDS = 60;

let draftKey = 0;
function nextKey(): string {
  draftKey += 1;
  return `draft-${draftKey}`;
}

/** 读视频时长并截一帧当封面；浏览器不支持截帧时允许没有封面。 */
async function prepareVideo(file: File): Promise<{
  duration: number;
  width?: number;
  height?: number;
  posterBlob: Blob | null;
  previewUrl: string;
}> {
  const previewUrl = URL.createObjectURL(file);
  const element = document.createElement("video");
  element.preload = "auto";
  element.muted = true;
  element.playsInline = true;
  element.src = previewUrl;
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(() => reject(new Error("读取视频超时")), 12000);
      element.onloadedmetadata = () => {
        window.clearTimeout(timer);
        resolve();
      };
      element.onerror = () => {
        window.clearTimeout(timer);
        reject(new Error("无法读取这个视频"));
      };
    });
    const duration = Number(element.duration);
    if (!Number.isFinite(duration) || duration <= 0) {
      throw new Error("无法读取视频时长");
    }
    if (duration > MAX_VIDEO_SECONDS + 1) {
      throw new Error(`视频不能超过 ${MAX_VIDEO_SECONDS} 秒`);
    }
    const width = element.videoWidth || undefined;
    const height = element.videoHeight || undefined;
    let posterBlob: Blob | null = null;
    try {
      await new Promise<void>((resolve, reject) => {
        const timer = window.setTimeout(() => reject(new Error("截帧超时")), 8000);
        element.onseeked = () => {
          window.clearTimeout(timer);
          resolve();
        };
        element.currentTime = Math.min(0.6, Math.max(0.05, duration / 2));
      });
      const canvas = document.createElement("canvas");
      canvas.width = width ?? 720;
      canvas.height = height ?? 1280;
      const context = canvas.getContext("2d");
      if (context) {
        context.drawImage(element, 0, 0, canvas.width, canvas.height);
        posterBlob = await new Promise<Blob | null>((resolve) =>
          canvas.toBlob(resolve, "image/jpeg", 0.86),
        );
      }
    } catch {
      posterBlob = null;
    }
    return { duration, width, height, posterBlob, previewUrl };
  } catch (error) {
    URL.revokeObjectURL(previewUrl);
    throw error;
  } finally {
    element.removeAttribute("src");
  }
}

/**
 * 发朋友圈：文字 + 最多 9 张图片 或 1 段视频（≤60 秒）+ 可选位置/链接卡片，
 * 并可以按好友分组设置“谁可以看 / 不给谁看”。
 */
export function MomentComposer({
  open,
  me,
  friends,
  defaultPublic = false,
  onClose,
  onPublished,
  onNotice,
}: Props) {
  const [content, setContent] = useState("");
  const momentLocation = useMomentLocation({
    active: open,
    maxLength: MAX_LOCATION,
  });
  const [images, setImages] = useState<DraftImage[]>([]);
  const [video, setVideo] = useState<DraftVideo | null>(null);
  const [linkInput, setLinkInput] = useState<string | null>(null);
  const [link, setLink] = useState<{ url: string; preview: LinkPreview | null; loading: boolean } | null>(null);
  const [music, setMusic] = useState<MusicSong | null>(null);
  const [musicPickerOpen, setMusicPickerOpen] = useState(false);
  const [visibility, setVisibility] = useState<"all" | "include" | "exclude">("all");
  const [isPublic, setIsPublic] = useState(false);
  const [audienceIds, setAudienceIds] = useState<string[]>([]);
  const [audienceOpen, setAudienceOpen] = useState(false);
  const [groups, setGroups] = useState<MomentGroup[]>([]);
  const [creatingGroup, setCreatingGroup] = useState(false);
  const [groupName, setGroupName] = useState("");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState<string | null>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const videoInputRef = useRef<HTMLInputElement>(null);
  const imagesRef = useRef<DraftImage[]>([]);
  const videoRef = useRef<DraftVideo | null>(null);
  imagesRef.current = images;
  videoRef.current = video;

  useEffect(() => {
    if (!open) return;
    setContent("");
    setError(null);
    setProgress("");
    setBusy(false);
    setLink(null);
    setLinkInput(null);
    setMusic(null);
    setMusicPickerOpen(false);
    setVisibility("all");
    setIsPublic(defaultPublic);
    setAudienceIds([]);
    setAudienceOpen(false);
    setCreatingGroup(false);
    setGroupName("");
    setImages((previous) => {
      for (const item of previous) URL.revokeObjectURL(item.previewUrl);
      return [];
    });
    setVideo((previous) => {
      if (previous) URL.revokeObjectURL(previous.previewUrl);
      return null;
    });
    void fetchMomentGroups()
      .then((list) => setGroups(list))
      .catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const revokeDrafts = () => {
    for (const item of imagesRef.current) URL.revokeObjectURL(item.previewUrl);
    const currentVideo = videoRef.current;
    if (currentVideo) {
      URL.revokeObjectURL(currentVideo.previewUrl);
      if (currentVideo.posterUrl) URL.revokeObjectURL(currentVideo.posterUrl);
    }
  };

  /** 关掉发布框时清掉已上传但没发布的内容。 */
  const discard = () => {
    const currentVideo = videoRef.current;
    for (const item of imagesRef.current) {
      if (item.uploaded) void deleteMomentMedia(item.uploaded.id).catch(() => undefined);
    }
    if (currentVideo) {
      if (currentVideo.uploaded) {
        void deleteMomentMedia(currentVideo.uploaded.id).catch(() => undefined);
      }
      if (currentVideo.posterUploaded) {
        void deleteMomentMedia(currentVideo.posterUploaded.id).catch(() => undefined);
      }
    }
    revokeDrafts();
    setImages([]);
    setVideo(null);
    setContent("");
    setLink(null);
    setLinkInput(null);
    setMusic(null);
    setError(null);
    setProgress("");
    setVisibility("all");
    setIsPublic(defaultPublic);
    setAudienceIds([]);
    setAudienceOpen(false);
  };

  const close = () => {
    if (busy) return;
    discard();
    onClose();
  };

  const addFiles = async (files: File[]) => {
    if (videoRef.current) {
      onNotice("图片和视频不能同时发布");
      return;
    }
    const remaining = MAX_IMAGES - imagesRef.current.length;
    if (remaining <= 0) {
      onNotice(`一条动态最多 ${MAX_IMAGES} 张图片`);
      return;
    }
    const picked = files.slice(0, remaining);
    const next: DraftImage[] = [];
    for (const file of picked) {
      const isImage =
        file.type.startsWith("image/") || /\.(heic|heif)$/i.test(file.name);
      if (!isImage) {
        onNotice(`${file.name} 不是图片`);
        continue;
      }
      if (file.size > MAX_IMAGE_BYTES) {
        onNotice(`${file.name} 超过 20MB，换一张小一点的`);
        continue;
      }
      try {
        const prepared = await prepareImage(file);
        next.push({
          key: nextKey(),
          file: prepared.file,
          previewUrl: URL.createObjectURL(prepared.file),
          width: prepared.width,
          height: prepared.height,
        });
      } catch (err) {
        onNotice(err instanceof Error ? err.message : "无法读取这张图片");
      }
    }
    if (next.length) {
      setImages((previous) => [...previous, ...next].slice(0, MAX_IMAGES));
      setError(null);
      setLink(null);
      setLinkInput(null);
    }
  };

  const removeImage = (key: string) => {
    setImages((previous) => {
      const target = previous.find((item) => item.key === key);
      if (target) {
        URL.revokeObjectURL(target.previewUrl);
        if (target.uploaded) {
          void deleteMomentMedia(target.uploaded.id).catch(() => undefined);
        }
      }
      return previous.filter((item) => item.key !== key);
    });
  };

  const pickVideo = async (file: File) => {
    if (imagesRef.current.length > 0) {
      onNotice("图片和视频不能同时发布，请先移除图片");
      return;
    }
    if (!file.type.startsWith("video/")) {
      onNotice("请选择 MP4、MOV 或 WebM 视频");
      return;
    }
    if (file.size > MAX_VIDEO_BYTES) {
      onNotice("视频不能超过 50MB");
      return;
    }
    setError(null);
    setProgress("正在读取视频…");
    try {
      const prepared = await prepareVideo(file);
      setVideo({
        file,
        previewUrl: prepared.previewUrl,
        posterBlob: prepared.posterBlob,
        posterUrl: prepared.posterBlob ? URL.createObjectURL(prepared.posterBlob) : null,
        width: prepared.width,
        height: prepared.height,
        duration: prepared.duration,
      });
      setLink(null);
      setLinkInput(null);
    } catch (err) {
      onNotice(err instanceof Error ? err.message : "无法读取这个视频");
    } finally {
      setProgress("");
    }
  };

  const removeVideo = () => {
    setVideo((previous) => {
      if (previous) {
        URL.revokeObjectURL(previous.previewUrl);
        if (previous.posterUrl) URL.revokeObjectURL(previous.posterUrl);
        if (previous.uploaded) {
          void deleteMomentMedia(previous.uploaded.id).catch(() => undefined);
        }
        if (previous.posterUploaded) {
          void deleteMomentMedia(previous.posterUploaded.id).catch(() => undefined);
        }
      }
      return null;
    });
  };

  const runLinkPreview = async (raw?: string) => {
    const candidate = (raw ?? linkInput ?? "").trim();
    if (!/^https?:\/\//i.test(candidate)) {
      setError("请粘贴 http/https 开头的链接");
      return;
    }
    if (imagesRef.current.length > 0 || videoRef.current) {
      setError("链接卡片不能和图片、视频同时发布");
      return;
    }
    setError(null);
    setLink({ url: candidate, preview: null, loading: true });
    try {
      const preview = await fetchLinkPreview(candidate);
      setLink({ url: candidate, preview, loading: false });
      setLinkInput(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "链接预览失败");
      setLink(null);
    }
  };

  const toggleAudience = (userId: string) => {
    setAudienceIds((previous) =>
      previous.includes(userId)
        ? previous.filter((id) => id !== userId)
        : [...previous, userId],
    );
  };

  const toggleGroup = (group: MomentGroup) => {
    const ids = group.members.map((member) => member.id);
    const allSelected = ids.every((id) => audienceIds.includes(id));
    setAudienceIds((previous) =>
      allSelected
        ? previous.filter((id) => !ids.includes(id))
        : [...new Set([...previous, ...ids])],
    );
  };

  const createGroup = async () => {
    const name = groupName.trim();
    if (!name) {
      setError("分组名称不能为空");
      return;
    }
    try {
      const group = await createMomentGroup(name, audienceIds);
      setGroups((previous) => [...previous, group]);
      setCreatingGroup(false);
      setGroupName("");
      onNotice("分组已创建");
    } catch (err) {
      onNotice(err instanceof Error ? err.message : "创建分组失败");
    }
  };

  const publish = async () => {
    const text = content.trim();
    const hasMedia = images.length > 0 || Boolean(video);
    if (!text && !hasMedia && !link && !music) {
      setError("写点什么，或者选一张图片、一段视频、一首歌");
      return;
    }
    if (visibility !== "all" && audienceIds.length === 0) {
      setError("请选择可见或不可见的好友");
      setAudienceOpen(true);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const mediaIds: string[] = [];
      const total = imagesRef.current.length;
      let done = 0;
      for (const item of imagesRef.current) {
        let uploaded = item.uploaded;
        if (!uploaded) {
          setProgress(`正在上传图片 ${done + 1}/${total}…`);
          uploaded = await uploadMomentMedia(item.file, {
            width: item.width,
            height: item.height,
          });
          setImages((previous) =>
            previous.map((current) =>
              current.key === item.key ? { ...current, uploaded } : current,
            ),
          );
        }
        mediaIds.push(uploaded.id);
        done += 1;
      }

      let videoPayload: { mediaId: string; posterId?: string; duration: number } | undefined;
      const currentVideo = videoRef.current;
      if (currentVideo) {
        let uploaded = currentVideo.uploaded;
        if (!uploaded) {
          setProgress("正在上传视频…");
          uploaded = await uploadMomentMedia(currentVideo.file, {
            kind: "video",
            duration: currentVideo.duration,
            width: currentVideo.width,
            height: currentVideo.height,
          });
        }
        let posterUploaded = currentVideo.posterUploaded;
        if (!posterUploaded && currentVideo.posterBlob) {
          setProgress("正在上传视频封面…");
          try {
            posterUploaded = await uploadMomentMedia(
              new File([currentVideo.posterBlob], "poster.jpg", { type: "image/jpeg" }),
              { kind: "poster" },
            );
          } catch {
            posterUploaded = undefined;
          }
        }
        setVideo((previous) =>
          previous ? { ...previous, uploaded, posterUploaded } : previous,
        );
        videoPayload = {
          mediaId: uploaded.id,
          posterId: posterUploaded?.id,
          duration: currentVideo.duration,
        };
      }

      setProgress("正在发布…");
      const moment = await publishMoment({
        content: text,
        location: momentLocation.value.trim(),
        mediaIds,
        video: videoPayload,
        linkUrl: link?.url,
        musicSongId: music?.id,
        visibility,
        audienceIds: visibility === "all" ? [] : audienceIds,
        isPublic,
      });
      // 发布成功后这些媒体已经属于这条动态，不能再按“未发布”删除。
      revokeDrafts();
      setImages([]);
      setVideo(null);
      setContent("");
      setLink(null);
      setMusic(null);
      setProgress("");
      onPublished(moment);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "发布失败，请稍后再试");
    } finally {
      setBusy(false);
    }
  };

  const audienceLabel = isPublic
    ? "公开到广场"
    : visibility === "all"
      ? "全部好友"
      : visibility === "include"
        ? `部分好友可见${audienceIds.length ? `（${audienceIds.length} 人）` : ""}`
        : `不给谁看${audienceIds.length ? `（${audienceIds.length} 人）` : ""}`;
  const hasMedia = images.length > 0 || Boolean(video);
  const hasAttached = hasMedia || Boolean(link) || Boolean(music);

  return (
    <Modal
      open={open}
      onClose={close}
      title="发朋友圈"
      subtitle="好友可见或公开到广场 · 图片、视频、链接、音乐卡片 · 自动定位"
      width="md"
      footer={
        <div className="moment-compose-foot">
          <span className="moment-compose-hint">
            {busy
              ? progress
              : video
                ? `视频 ${Math.round(video.duration)} 秒`
                : music
                  ? `已选《${music.title}》`
                  : `${images.length}/${MAX_IMAGES} 张图片`}
          </span>
          <div className="moment-compose-buttons">
            <button className="ghost-btn" onClick={close} disabled={busy}>
              取消
            </button>
            <button
              className="primary-btn"
              onClick={() => void publish()}
              disabled={busy || (!content.trim() && !hasAttached)}
            >
              <Icon name="send" size={15} />
              {busy ? "发布中…" : "发布"}
            </button>
          </div>
        </div>
      }
    >
      <div className="moment-compose">
        <label className="moment-compose-field">
          <span className="sr-only">这一刻的想法</span>
          <textarea
            value={content}
            onChange={(event) => setContent(event.target.value.slice(0, MAX_TEXT))}
            placeholder="这一刻的想法…"
            rows={4}
            autoFocus
            disabled={busy}
          />
          <span className="moment-compose-counter">
            {content.length}/{MAX_TEXT}
          </span>
        </label>

        {images.length > 0 && (
          <div className="moment-compose-images">
            {images.map((item) => (
              <div className="moment-compose-tile" key={item.key}>
                <img src={item.previewUrl} alt="待发布图片" />
                <button
                  className="moment-compose-remove"
                  onClick={() => removeImage(item.key)}
                  disabled={busy}
                  aria-label="移除这张图片"
                >
                  <Icon name="close" size={12} />
                </button>
              </div>
            ))}
            {images.length < MAX_IMAGES && (
              <button
                className="moment-compose-add"
                onClick={() => imageInputRef.current?.click()}
                disabled={busy}
              >
                <Icon name="plus" size={20} />
                <span>添加图片</span>
              </button>
            )}
          </div>
        )}

        {video && (
          <div className="moment-video-draft">
            <video src={video.previewUrl} poster={video.posterUrl ?? undefined} controls muted />
            <button
              className="moment-compose-remove"
              onClick={removeVideo}
              disabled={busy}
              aria-label="移除视频"
            >
              <Icon name="close" size={12} />
            </button>
            <span className="moment-video-draft-meta">
              <Icon name="video" size={12} />
              {Math.round(video.duration)} 秒
            </span>
          </div>
        )}

        {music && (
          <div className="moment-music-draft" data-testid="moment-music-draft">
            <AlbumArt music={music} className="sm" />
            <div className="moment-music-draft-body">
              <b>{music.title}</b>
              <span>
                {music.artist}
                {music.album ? ` · ${music.album}` : ""}
              </span>
              <small>{MUSIC_SOURCE_LABEL[music.source]}</small>
            </div>
            <button
              className="moment-compose-remove"
              onClick={() => setMusic(null)}
              disabled={busy}
              aria-label="移除音乐"
            >
              <Icon name="close" size={12} />
            </button>
          </div>
        )}

        {link && (
          <div className="moment-link-draft">
            {link.preview?.thumbRemoteUrl ? (
              <img
                src={link.preview.thumbRemoteUrl}
                alt=""
                referrerPolicy="no-referrer"
                onError={(event) => {
                  event.currentTarget.style.display = "none";
                }}
              />
            ) : null}
            <div className="moment-link-draft-body">
              {link.loading ? (
                <span className="muted">正在生成链接卡片…</span>
              ) : (
                <>
                  <b>{link.preview?.title ?? link.url}</b>
                  {link.preview?.description ? <p>{link.preview.description}</p> : null}
                  <small>{link.preview?.site ?? link.url}</small>
                </>
              )}
            </div>
            <button
              className="moment-compose-remove"
              onClick={() => {
                setLink(null);
                setLinkInput(null);
              }}
              disabled={busy}
              aria-label="移除链接"
            >
              <Icon name="close" size={12} />
            </button>
          </div>
        )}

        {linkInput !== null && (
          <div className="moment-link-input">
            <Icon name="link" size={15} />
            <input
              value={linkInput}
              onChange={(event) => setLinkInput(event.target.value)}
              placeholder="粘贴 https:// 开头的链接"
              autoFocus
              disabled={busy}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  void runLinkPreview();
                }
              }}
            />
            <button
              className="ghost-btn small"
              onClick={() => void runLinkPreview()}
              disabled={busy}
            >
              生成卡片
            </button>
            <button
              className="icon-btn"
              onClick={() => setLinkInput(null)}
              aria-label="取消添加链接"
            >
              <Icon name="close" size={14} />
            </button>
          </div>
        )}

        {!hasMedia && !link && !music && linkInput === null && (
          <div className="moment-compose-tools">
            <button onClick={() => imageInputRef.current?.click()} disabled={busy}>
              <Icon name="image" size={16} />
              图片
            </button>
            <button onClick={() => videoInputRef.current?.click()} disabled={busy}>
              <Icon name="video" size={16} />
              视频
            </button>
            <button
              onClick={() => setMusicPickerOpen(true)}
              disabled={busy}
              data-testid="moment-music-entry"
            >
              <Icon name="music" size={16} />
              音乐
            </button>
            <button onClick={() => setLinkInput("")} disabled={busy}>
              <Icon name="link" size={16} />
              链接
            </button>
          </div>
        )}

        <input
          ref={imageInputRef}
          type="file"
          accept="image/*"
          multiple
          hidden
          data-testid="moment-file-input"
          onChange={(event) => {
            const files = Array.from(event.target.files ?? []);
            event.target.value = "";
            void addFiles(files);
          }}
        />
        <input
          ref={videoInputRef}
          type="file"
          accept="video/mp4,video/quicktime,video/webm"
          hidden
          data-testid="moment-video-input"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) void pickVideo(file);
          }}
        />

        <div
          className="moment-compose-location"
          data-status={momentLocation.status}
          data-auto={momentLocation.automatic ? "true" : undefined}
        >
          <Icon name="mapPin" size={15} />
          <input
            value={momentLocation.value}
            onChange={(event) => momentLocation.setValue(event.target.value)}
            placeholder={
              momentLocation.status === "locating"
                ? "正在自动定位…"
                : "所在位置（选填）"
            }
            maxLength={MAX_LOCATION}
            disabled={busy}
            aria-label="所在位置"
            data-testid="moment-location-input"
          />
          <span className="moment-location-count" aria-hidden="true">
            {momentLocation.value.length}/{MAX_LOCATION}
          </span>
          {momentLocation.value && !busy ? (
            <button
              type="button"
              className="moment-location-clear"
              onClick={momentLocation.clear}
              aria-label="清除位置"
              title="清除位置"
            >
              <Icon name="close" size={12} />
            </button>
          ) : null}
          <button
            type="button"
            className="moment-locate-btn"
            onClick={() => momentLocation.locate({ force: true })}
            disabled={busy || momentLocation.status === "locating"}
            aria-label={momentLocation.value ? "重新定位" : "自动定位"}
            title="用系统定位自动填写所在位置"
          >
            <Icon
              name={momentLocation.status === "locating" ? "refresh" : "locate"}
              size={13}
              className={momentLocation.status === "locating" ? "spin" : undefined}
            />
            <span>
              {momentLocation.status === "locating"
                ? "定位中"
                : momentLocation.value
                  ? "重新定位"
                  : "自动定位"}
            </span>
          </button>
        </div>
        {momentLocation.hint && (
          <p
            className={`moment-locate-hint${momentLocation.status === "failed" ? " warn" : ""}`}
            aria-live="polite"
          >
            <span>{momentLocation.hint}</span>
            {momentLocation.retryable && (
              <button
                type="button"
                className="moment-locate-retry"
                onClick={() => momentLocation.locate({ force: true })}
                disabled={busy}
              >
                重试
              </button>
            )}
          </p>
        )}

        <div className="moment-audience">
          <button
            type="button"
            className="moment-audience-toggle"
            onClick={() => setAudienceOpen((previous) => !previous)}
            aria-expanded={audienceOpen}
          >
            <Icon name="users" size={15} />
            <span>谁可以看</span>
            <b>{audienceLabel}</b>
            <Icon
              name="chevronDown"
              size={14}
              className={audienceOpen ? "flip" : undefined}
            />
          </button>
          {audienceOpen && (
            <div className="moment-audience-panel">
              <div className="moment-audience-modes">
                {(
                  [
                    ["all", "全部好友"],
                    ["public", "公开到广场"],
                    ["include", "部分好友可见"],
                    ["exclude", "不给谁看"],
                  ] as const
                ).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    className={
                      (value === "public" ? isPublic : !isPublic && visibility === value)
                        ? "active"
                        : ""
                    }
                    onClick={() => {
                      if (value === "public") {
                        setIsPublic(true);
                        setVisibility("all");
                        setAudienceIds([]);
                        return;
                      }
                      setIsPublic(false);
                      setVisibility(value);
                      if (value === "all") setAudienceIds([]);
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {isPublic && (
                <p className="moment-audience-hint public">
                  所有在这里注册的用户都能在「广场」看到这条动态，不限于好友；
                  图片和视频仍然会经过审核。拉黑你的人看不到。
                </p>
              )}
              {!isPublic && visibility !== "all" && (
                <>
                  {groups.length > 0 && (
                    <div className="moment-group-chips">
                      <span>按分组选择：</span>
                      {groups.map((group) => (
                        <button
                          key={group.id}
                          type="button"
                          className={
                            group.members.every((member) =>
                              audienceIds.includes(member.id),
                            )
                              ? "active"
                              : ""
                          }
                          onClick={() => toggleGroup(group)}
                        >
                          {group.name}（{group.members.length}）
                        </button>
                      ))}
                    </div>
                  )}
                  <div className="moment-friend-list">
                    {friends.map((friend) => (
                      <label key={friend.id}>
                        <input
                          type="checkbox"
                          checked={audienceIds.includes(friend.id)}
                          onChange={() => toggleAudience(friend.id)}
                        />
                        <Avatar user={friend} size={26} />
                        <span>{friend.name}</span>
                      </label>
                    ))}
                  </div>
                  <p className="moment-audience-hint">
                    {visibility === "include"
                      ? "只有选中的好友能看到这条动态"
                      : "选中的好友看不到这条动态，其他好友正常可见"}
                    ，已选 {audienceIds.length} 人。
                  </p>
                  {creatingGroup ? (
                    <div className="moment-group-create">
                      <input
                        value={groupName}
                        onChange={(event) => setGroupName(event.target.value.slice(0, 20))}
                        placeholder="给这个分组起个名字"
                        maxLength={20}
                      />
                      <button className="ghost-btn small" onClick={() => void createGroup()}>
                        保存分组（{audienceIds.length} 人）
                      </button>
                      <button
                        className="icon-btn"
                        onClick={() => setCreatingGroup(false)}
                        aria-label="取消创建分组"
                      >
                        <Icon name="close" size={14} />
                      </button>
                    </div>
                  ) : (
                    <button
                      className="moment-group-new"
                      onClick={() => setCreatingGroup(true)}
                    >
                      + 把已选的人保存为分组
                    </button>
                  )}
                </>
              )}
            </div>
          )}
        </div>

        <MusicPicker
          open={musicPickerOpen}
          onPick={(song) => {
            setMusic(song);
            setMusicPickerOpen(false);
            setError(null);
          }}
          onClose={() => setMusicPickerOpen(false)}
        />

        {error && <div className="form-error">{error}</div>}
        <p className="moment-compose-note">
          <Icon name="lock" size={12} />
          发布内容会经过敏感词与图片/视频审核；违规内容可能无法发布或被下架。
        </p>
      </div>
    </Modal>
  );
}
