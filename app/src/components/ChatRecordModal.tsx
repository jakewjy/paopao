/**
 * 聊天记录查看器（微信式「合并转发」的只读快照弹窗）。
 *
 * 数据来自 `type: "chat_record"` 消息 content 解析出的 `ChatRecordContent`：
 * 转发那一刻就把「谁发的、什么时候、说了什么」拍成了快照，所以这里只做展示，
 * 不回查会话 / 用户 / 原消息。图片、语音、文件、表情都复用聊天里现成的渲染组件，
 * 快照里的 mediaId 是服务端复制到目标会话的新媒体，能直接加载。
 *
 * 布局：按天分组（今天 / 昨天 / 某月某日），每条一个 `.chat-record-entry`：
 * 28px 头像 + 发送者名字 + HH:MM 时间 + 正文。查看器颜色全部走 chatRecord.css
 * 的语义 token，深浅色 / 毛玻璃主题都能看。
 */
import type {
  ChatRecordContent,
  ChatRecordEntry,
} from "../../../shared/chatRecords.ts";
import type { FileContent } from "../files.ts";
import type { AvatarUser, StickerRef } from "../types.ts";
import { dayKey, dayLabel, formatClock } from "../utils.ts";
import { Avatar } from "./Avatar.tsx";
import {
  FileMessage,
  ImageMessage,
  VoiceMessage,
  type ImageContent,
  type VoiceContent,
} from "./MediaMessage.tsx";
import { Modal } from "./Modal.tsx";
import { StickerMessage } from "./StickerMessage.tsx";

type Props = {
  open: boolean;
  /** 为 null 时不渲染任何内容（卡片的 content 解析失败时由调用方兜底）。 */
  content: ChatRecordContent | null;
  onClose: () => void;
  onOpenImage: (url: string, mime?: string, origin?: DOMRect) => void;
  onOpenFile: (content: FileContent) => void;
  onNotice: (text: string) => void;
};

type DayGroup = {
  key: string;
  label: string;
  entries: ChatRecordEntry[];
};

function readText(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function readNumber(value: unknown, fallback = 0): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

/** 把 entry.content 当成 JSON 对象解析；不是对象（含数组 / null / 脏数据）返回 null。 */
function parseEntryObject(content: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(content);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

function readImageContent(entry: ChatRecordEntry): ImageContent | null {
  const data = parseEntryObject(entry.content);
  if (!data) return null;
  const mediaId = readText(data.mediaId);
  if (!mediaId) return null;
  const image: ImageContent = {
    mediaId,
    mime: readText(data.mime) || "image/jpeg",
    size: readNumber(data.size),
  };
  const width = readNumber(data.width);
  const height = readNumber(data.height);
  if (width > 0) image.width = width;
  if (height > 0) image.height = height;
  return image;
}

function readVoiceContent(entry: ChatRecordEntry): VoiceContent | null {
  const data = parseEntryObject(entry.content);
  if (!data) return null;
  const mediaId = readText(data.mediaId);
  if (!mediaId) return null;
  return {
    mediaId,
    mime: readText(data.mime) || "audio/webm",
    size: readNumber(data.size),
    duration: readNumber(data.duration),
  };
}

function readFileContent(entry: ChatRecordEntry): FileContent | null {
  const data = parseEntryObject(entry.content);
  if (!data) return null;
  const mediaId = readText(data.mediaId);
  if (!mediaId) return null;
  return {
    mediaId,
    name: readText(data.name) || "文件",
    mime: readText(data.mime) || undefined,
    size: readNumber(data.size),
  };
}

/** sticker 快照只存 { kind, stickerId }，与聊天里的 StickerRef 同构。 */
function readStickerRef(entry: ChatRecordEntry): StickerRef | null {
  const data = parseEntryObject(entry.content);
  if (!data) return null;
  const kind = readText(data.kind);
  if (kind !== "builtin" && kind !== "custom") return null;
  const stickerId = readText(data.stickerId);
  if (!stickerId) return null;
  return { kind, stickerId };
}

/** 头像只需要 AvatarUser 的这几个字段；快照里没有头像图片，只有 monogram 底色。 */
function senderUser(entry: ChatRecordEntry): AvatarUser {
  // 快照里没有手机号 / 密码等账号字段，这里补默认值只是为了让合成的 user
  // 和 AvatarUser 的形状一致（Avatar 只读 id / name / avatarColor）。
  const user: AvatarUser & { phone: string; hasPassword: boolean } = {
    id: entry.senderId,
    name: entry.senderName,
    avatarColor: entry.senderAvatarColor,
    bio: "",
    phone: "",
    hasPassword: false,
  };
  return user;
}

/** 同一天的消息归到一组；用 Map 保持首次出现顺序，脏数据乱序也不会出现重复日期头。 */
function groupEntriesByDay(entries: ChatRecordEntry[]): DayGroup[] {
  const groups = new Map<string, DayGroup>();
  for (const entry of entries) {
    const key = dayKey(entry.createdAt);
    const group = groups.get(key);
    if (group) {
      group.entries.push(entry);
      continue;
    }
    groups.set(key, { key, label: dayLabel(entry.createdAt), entries: [entry] });
  }
  return [...groups.values()];
}

function EntryFallback({ label }: { label: string }) {
  return <span className="chat-record-entry-fallback">{label}</span>;
}

/** 正文按 entry.type 分发；图片 / 语音 / 文件 / 表情解析失败时退回文字兜底。 */
function EntryBody({
  entry,
  onOpenImage,
  onOpenFile,
  onNotice,
}: {
  entry: ChatRecordEntry;
  onOpenImage: Props["onOpenImage"];
  onOpenFile: Props["onOpenFile"];
  onNotice: Props["onNotice"];
}) {
  if (entry.type === "text") {
    return (
      <div className="chat-record-entry-text" data-testid="chat-record-entry-text">
        {entry.content}
      </div>
    );
  }
  if (entry.type === "image") {
    const image = readImageContent(entry);
    if (!image) return <EntryFallback label="[图片]" />;
    return (
      <div className="chat-record-entry-media">
        <ImageMessage content={image} onOpen={onOpenImage} />
      </div>
    );
  }
  if (entry.type === "voice") {
    const voice = readVoiceContent(entry);
    if (!voice) return <EntryFallback label="[语音]" />;
    return (
      <div className="chat-record-entry-media">
        <VoiceMessage content={voice} />
      </div>
    );
  }
  if (entry.type === "file") {
    const file = readFileContent(entry);
    if (!file) return <EntryFallback label="[文件]" />;
    return (
      <div className="chat-record-entry-media">
        <FileMessage content={file} onOpen={onOpenFile} onNotice={onNotice} />
      </div>
    );
  }
  const sticker = readStickerRef(entry);
  if (!sticker) return <EntryFallback label="[表情]" />;
  return (
    <div className="chat-record-entry-media">
      <StickerMessage content={sticker} size={96} onOpen={onOpenImage} />
    </div>
  );
}

function EntryRow({
  entry,
  onOpenImage,
  onOpenFile,
  onNotice,
}: {
  entry: ChatRecordEntry;
  onOpenImage: Props["onOpenImage"];
  onOpenFile: Props["onOpenFile"];
  onNotice: Props["onNotice"];
}) {
  const validTime = Number.isFinite(entry.createdAt) && entry.createdAt > 0;
  return (
    <div className="chat-record-entry" data-testid="chat-record-entry">
      <Avatar user={senderUser(entry)} size={28} />
      <div className="chat-record-entry-main">
        <div className="chat-record-entry-head">
          <span
            className="chat-record-entry-sender"
            data-testid="chat-record-entry-sender"
            title={entry.senderName}
          >
            {entry.senderName}
          </span>
          <time
            className="chat-record-entry-time"
            data-testid="chat-record-entry-time"
            dateTime={validTime ? new Date(entry.createdAt).toISOString() : undefined}
          >
            {validTime ? formatClock(entry.createdAt) : "--:--"}
          </time>
        </div>
        <div className="chat-record-entry-body">
          <EntryBody
            entry={entry}
            onOpenImage={onOpenImage}
            onOpenFile={onOpenFile}
            onNotice={onNotice}
          />
        </div>
      </div>
    </div>
  );
}

export function ChatRecordModal({
  open,
  content,
  onClose,
  onOpenImage,
  onOpenFile,
  onNotice,
}: Props) {
  // content 为空 / 解析失败 / 一条都没有：整个弹窗都不渲染，调用方不必再判空。
  if (!open || !content || content.entries.length === 0) return null;

  const groups = groupEntriesByDay(content.entries);

  return (
    <Modal
      open
      title={content.title}
      subtitle={`共 ${content.entries.length} 条消息 · 只读快照`}
      width="lg"
      onClose={onClose}
      footer={
        <button
          type="button"
          className="chat-record-close"
          data-testid="chat-record-close"
          onClick={onClose}
        >
          关闭
        </button>
      }
    >
      <div className="chat-record-viewer" data-testid="chat-record-viewer">
        {groups.map((group) => (
          <section className="chat-record-day" key={group.key}>
            <div className="chat-record-day-label" data-testid="chat-record-day">
              {group.label}
            </div>
            {group.entries.map((entry, index) => (
              <EntryRow
                key={`${group.key}-${index}`}
                entry={entry}
                onOpenImage={onOpenImage}
                onOpenFile={onOpenFile}
                onNotice={onNotice}
              />
            ))}
          </section>
        ))}
      </div>
    </Modal>
  );
}
