import { useEffect, useRef, useState } from "react";
import {
  MESSAGE_SOUND_ACCEPT,
  MAX_SOUNDS,
  MAX_SOUND_BYTES,
  MAX_SOUND_SECONDS,
  PLAY_LIMIT_SECONDS,
  addMessageSound,
  deleteMessageSound,
  listMessageSounds,
  messageSoundsStorageUsable,
  previewMessageSound,
  stopMessageSound,
  type MessageSound,
} from "../messageSounds.ts";
import { Icon } from "./Icon";
import { Modal } from "./Modal";

type Props = {
  open: boolean;
  onClose: () => void;
  /** 当前选中的自定义提示音 id；null = 系统默认。 */
  activeId: string | null;
  onChange: (id: string | null) => void;
  onNotice: (text: string) => void;
};

function sizeLabel(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)}MB`;
  return `${Math.max(1, Math.round(bytes / 1024))}KB`;
}

function errorText(error: unknown, fallback: string): string {
  return error instanceof Error && error.message
    ? error.message
    : fallback;
}

/**
 * 「提示音声音」面板：从本机选一段音频当新消息提示音。
 *
 * 只保存在本机 IndexedDB，不上传服务器；可以试听、选用、删除。
 */
export function MessageSoundModal({
  open,
  onClose,
  activeId,
  onChange,
  onNotice,
}: Props) {
  const [sounds, setSounds] = useState<MessageSound[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [previewingId, setPreviewingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const previewTimer = useRef<number | null>(null);
  const activeRef = useRef(activeId);
  activeRef.current = activeId;

  const stopPreview = () => {
    if (previewTimer.current !== null) {
      window.clearTimeout(previewTimer.current);
      previewTimer.current = null;
    }
    setPreviewingId(null);
    stopMessageSound();
  };

  const refresh = async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await listMessageSounds();
      setSounds(list);
      // 选中的文件被删掉了（或 IndexedDB 被清空）：退回系统默认，避免设置里
      // 显示一个永远播不出来的提示音。不支持本地存储时不自动清，避免无痕模式误伤。
      const current = activeRef.current;
      if (
        messageSoundsStorageUsable() &&
        current &&
        !list.some((item) => item.id === current)
      ) {
        onChange(null);
      }
    } catch (err) {
      setError(errorText(err, "读取本地提示音失败"));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!open) {
      stopPreview();
      return;
    }
    void refresh();
    return () => {
      stopPreview();
    };
    // 只在打开时刷新一次；列表变化由 add/delete 内部主动刷新。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    return () => {
      if (previewTimer.current !== null) {
        window.clearTimeout(previewTimer.current);
        previewTimer.current = null;
      }
      stopMessageSound();
    };
  }, []);

  const pickFile = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const added = await addMessageSound(file);
      const list = await listMessageSounds();
      setSounds(list);
      onChange(added.id);
      onNotice(`已添加提示音：${added.name}`);
    } catch (err) {
      setError(errorText(err, "添加提示音失败，请换一个音频"));
    } finally {
      setBusy(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const preview = async (sound: MessageSound) => {
    if (previewingId === sound.id) {
      stopPreview();
      return;
    }
    setError(null);
    try {
      const playing = await previewMessageSound(sound.id);
      if (!playing) {
        setError("这次没能播放，点一下页面再试");
        return;
      }
      setPreviewingId(sound.id);
      if (previewTimer.current !== null) {
        window.clearTimeout(previewTimer.current);
      }
      const seconds = Math.min(sound.duration || 1, PLAY_LIMIT_SECONDS);
      previewTimer.current = window.setTimeout(() => {
        previewTimer.current = null;
        setPreviewingId(null);
      }, Math.max(400, seconds * 1000 + 150));
    } catch (err) {
      setError(errorText(err, "试听失败"));
    }
  };

  const remove = async (sound: MessageSound) => {
    setBusy(true);
    setError(null);
    try {
      if (previewingId === sound.id) stopPreview();
      await deleteMessageSound(sound.id);
      const list = await listMessageSounds();
      setSounds(list);
      if (activeId === sound.id) onChange(null);
      onNotice(`已删除提示音：${sound.name}`);
    } catch (err) {
      setError(errorText(err, "删除提示音失败"));
    } finally {
      setBusy(false);
    }
  };

  const select = (id: string | null) => {
    if (activeId === id) return;
    stopPreview();
    onChange(id);
  };

  return (
    <Modal
      open={open}
      title="提示音声音"
      subtitle="从本机选一段音频，新消息到达时用它提醒；只保存在这台设备，不上传服务器。"
      width="md"
      onClose={() => {
        stopPreview();
        onClose();
      }}
      footer={
        <div className="ms-foot">
          <span className="ms-foot-hint">换设备需要重新添加；提示音不影响对方。</span>
          <button
            type="button"
            className="primary-btn"
            onClick={() => {
              stopPreview();
              onClose();
            }}
          >
            完成
          </button>
        </div>
      }
    >
      <div className="ms-body" data-testid="message-sound-modal">
        <button
          type="button"
          className={`ms-default${activeId === null ? " is-on" : ""}`}
          aria-pressed={activeId === null}
          onClick={() => select(null)}
          data-testid="message-sound-default"
        >
          <span className="ms-default-icon">
            <Icon name="bell" size={17} />
          </span>
          <span className="ms-default-text">
            <b>系统默认</b>
            <small>使用系统 / 桌面版自带的提示音，不用自己的音频</small>
          </span>
          {activeId === null ? (
            <span className="ms-check">
              <Icon name="check" size={12} />
            </span>
          ) : null}
        </button>

        <div className="ms-list-head">
          <b>我的提示音</b>
          <small>
            {sounds.length} / {MAX_SOUNDS}
          </small>
        </div>

        {loading ? (
          <div className="ms-empty" data-testid="message-sound-loading">
            正在读取本机提示音…
          </div>
        ) : sounds.length === 0 ? (
          <div className="ms-empty" data-testid="message-sound-empty">
            还没有自己的提示音。从本机选一段音频添加进来，就能替换系统提示音。
          </div>
        ) : (
          <ul className="ms-list">
            {sounds.map((sound) => {
              const active = activeId === sound.id;
              return (
                <li
                  key={sound.id}
                  className={`ms-row${active ? " is-on" : ""}`}
                  data-testid="message-sound-row"
                  data-sound-id={sound.id}
                >
                  <button
                    type="button"
                    className="ms-row-main"
                    aria-pressed={active}
                    onClick={() => select(sound.id)}
                    title={active ? "正在使用这个提示音" : "用这个提示音"}
                  >
                    <span className={`ms-radio${active ? " is-on" : ""}`} />
                    <span className="ms-row-text">
                      <b>{sound.name}</b>
                      <small>
                        {sizeLabel(sound.size)} · {sound.duration.toFixed(1)} 秒
                      </small>
                    </span>
                  </button>
                  <button
                    type="button"
                    className="ghost-btn compact ms-preview"
                    onClick={() => void preview(sound)}
                    disabled={busy}
                  >
                    {previewingId === sound.id ? "停止" : "试听"}
                  </button>
                  <button
                    type="button"
                    className="ghost-btn compact ms-delete"
                    aria-label={`删除提示音 ${sound.name}`}
                    title="删除这段提示音"
                    onClick={() => void remove(sound)}
                    disabled={busy}
                  >
                    <Icon name="trash" size={14} />
                  </button>
                </li>
              );
            })}
          </ul>
        )}

        {error ? (
          <div className="form-error ms-error" data-testid="message-sound-error">
            {error}
          </div>
        ) : null}

        <button
          type="button"
          className="ghost-btn full ms-add"
          onClick={() => fileInputRef.current?.click()}
          disabled={busy || sounds.length >= MAX_SOUNDS}
        >
          <Icon name="plus" size={14} />
          {busy ? "添加中…" : "从本机添加音频"}
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept={MESSAGE_SOUND_ACCEPT}
          hidden
          data-testid="message-sound-file-input"
          onChange={(event) => void pickFile(event.target.files?.[0])}
        />

        <p className="ms-hint">
          支持 mp3 / wav / m4a / ogg 等，单个不超过{" "}
          {sizeLabel(MAX_SOUND_BYTES)}、时长不超过 {MAX_SOUND_SECONDS} 秒，最多{" "}
          {MAX_SOUNDS} 个；播放一次最长 {PLAY_LIMIT_SECONDS} 秒。音量取决于音频文件本身。
        </p>
      </div>
    </Modal>
  );
}
