import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type DragEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { parseCallRecord } from "../../../shared/callRecords.ts";
import { isComposingEvent } from "../shortcuts.ts";
import { playEffectSound } from "../effectSounds";
import {
  MESSAGE_TEXT_COUNTER_FROM,
  MESSAGE_TEXT_MAX,
  MESSAGE_BATCH_MAX,
  canRecallMessage,
  countMessageChars,
  isForwardableMessageType,
  truncateMessageText,
} from "../../../shared/messages.ts";
import {
  deleteSticker,
  fetchGiftBadges,
  fetchStickerPacks,
  fetchStickerSettings,
  fetchStickers,
  forwardChatRecord,
  forwardMessages,
} from "../api.ts";
import { useConfirm } from "../confirm";
import {
  AI_ASSISTANT_NAME,
  AI_USER_MAX_INPUT_CHARS,
  formatAiQuotaText,
  type AiUserCommand,
  type AiUserQuotaBucket,
  type AiUserStatus,
} from "../../../shared/aiUser.ts";
import {
  chatRecordPreviewLines,
  parseChatRecordContent,
  type ChatRecordContent,
} from "../../../shared/chatRecords.ts";
import { DEFAULT_STICKER_SETTINGS, findBuiltInSticker } from "../../../shared/stickers.ts";
import {
  detectComicEffect,
  detectStickerEffect,
  resolveComboEffect,
  type ComicEffectKind,
} from "../emojiEffects";
import { ComicEffect } from "./ComicEffect";
import { GiftEffect, type GiftEffectRequest } from "./GiftEffect";
import {
  formatPokeText,
  formatSelfPokeText,
  parsePokeMessageContent,
} from "../../../shared/pokes.ts";
import {
  giftById,
  giftMessageSummary,
  parseGiftMessageContent,
} from "../../../shared/gifts.ts";
import { DEFAULT_COIN_NAME } from "../../../shared/coins.ts";
import {
  coupleNicknameOf,
  relationshipDefinitionOf,
  relationshipTheme,
} from "../../../shared/relationships.ts";
import {
  EXECUTABLE_FILE_WARNING,
  FILE_TRANSFER_ASSISTANT_NAME,
  MAX_FILE_BYTES,
  MAX_FILE_SIZE_LABEL,
  MAX_FILES_PER_PICK,
  UNLIMITED_FILE_SIZE_LABEL,
  isExecutableFileExtension,
} from "../../../shared/fileTransfer.ts";
import { prepareImage } from "../image.ts";
import { primeStickerLibrary } from "../stickerLibrary.ts";
import type {
  BatchSendOptions,
  Conversation,
  CustomSticker,
  CustomStickerPack,
  FileSendResult,
  GiftFriendIntimacy,
  Message,
  OutgoingFile,
  OutgoingPhoto,
  PhotoSendResult,
  StickerRef,
  StickerSettings,
  User,
} from "../types.ts";
import {
  callRecordSummary,
  callRecordTitle,
  dayKey,
  dayLabel,
  formatClock,
  formatDuration,
  isConversationMuted,
} from "../utils.ts";
import { Avatar } from "./Avatar";
import { AiAvatar } from "./AiAvatar";
import { AiUserIntro } from "./AiUserIntro";
import { AssistantAvatar, FileTransferInfoCard } from "./FileTransferAssistant";
import { Icon } from "./Icon";
import { useActiveMood } from "./MoodChip";
import {
  FileMessage,
  ImageMessage,
  VoiceMessage,
  VoiceTranscript,
  parseMediaContent,
  type ImageContent,
  type VoiceContent,
  type VoiceTranscriptState,
} from "./MediaMessage.tsx";
import {
  MessageTranslation,
  type MessageTranslationState,
} from "./MessageTranslation.tsx";
import {
  getTranslateAuto,
  getTranslateTarget,
  shouldAutoTranslate,
} from "../translate.ts";
import {
  fileCategory,
  formatFileSize,
  type FileContent,
} from "../files.ts";
import { useDevice } from "../hooks/useDevice";
import { useBubbleStyle } from "../bubbleStyle";
import {
  chatBackgroundDataAttributes,
  chatBackgroundStyle,
  hasConversationOverride,
  resolveChatBackground,
  useChatBackground,
} from "../chatBackground";
const FilePreview = lazy(() =>
  import("./FilePreview.tsx").then((module) => ({ default: module.FilePreview })),
);
import { StickerManager, type ManagerView } from "./StickerManager.tsx";
import { Modal } from "./Modal";
import { ChatOfflineBar } from "./ChatOfflineBar.tsx";
import {
  ChatActionSheet,
  type SheetAction,
  type SheetSection,
} from "./ChatActionSheet.tsx";
import { StickerPicker } from "./StickerPicker.tsx";
import { StickerStudio } from "./StickerStudio.tsx";
import { StickerMessage, parseStickerContent } from "./StickerMessage.tsx";
import { AiComposePanel } from "./AiComposePanel.tsx";
import { AiAutoReplyModal } from "./AiAutoReplyModal.tsx";
import { AiUserApiModal } from "./AiUserApiModal.tsx";
import { AiRetortConfirmModal } from "./AiRetortConfirmModal.tsx";
import { MessageForwardDialog } from "./MessageForwardDialog.tsx";
import { ChatRecordModal } from "./ChatRecordModal.tsx";
import { MarkdownMessage } from "./MarkdownMessage.tsx";
import { isHostileText } from "../../../shared/aiHostile.ts";
import {
  beginAiTakeover,
  clearAiConfig,
  endAiTakeover,
  fetchAiAutoReply,
  fetchAiReplyIds,
  fetchAiStatus,
  saveAiAutoReply,
  saveAiConfig,
  saveAiUserLocalMode,
  testAiConfig,
  type AiAutoReplySettings,
  type AiConfigState,
  type AiLeaveStatus,
  type AutoReplyRetort,
} from "../ai.ts";
import { PhotoPreview } from "./PhotoPreview.tsx";
import { Fireworks, shouldLaunchFireworks } from "./Fireworks.tsx";
import { BirthdayCake } from "./BirthdayCake.tsx";
import { birthdayCakePhrase } from "../birthdayCakeSpec.ts";
import { CoupleNewbieTasks } from "./CoupleNewbieTasks";

type Props = {
  /** 送礼特效请求（App 在送出 / 预览礼物后下发；真送出时在聊天面板里播）。 */
  giftEffect?: GiftEffectRequest | null;
  /** 对方发来的生日口令：App 只把「当前会话」的那条传进来，打开会话时补播一次。 */
  incomingBirthday?: {
    conversationId: string;
    phrase: string;
    messageId: string;
  } | null;
  onIncomingBirthdayDone?: (messageId: string) => void;
  onGiftEffectDone?: () => void;
  /** 点礼物卡片上的「特效」标记：重播这件礼物的特效。 */
  onReplayGiftEffect?: (giftId: string) => void;
  conversation: Conversation | null;
  me: User;
  messages: Message[];
  online: boolean;
  typing: boolean;
  /**
   * AI 助手状态（可用性 / 每日额度）。只有 AI 会话会用到，普通会话传 null。
   * App 在登录后拉一次、收到 AI 消息后防抖刷新，聊天页只负责显示。
   */
  aiUserStatus?: AiUserStatus | null;
  /**
   * 重新拉一次 AI 助手状态（App 的 syncAiUserStatus）。
   * 「接入自己的 API」保存 / 清除后调用：额度翻倍、byok 标记立即更新。
   */
  onRefreshAiUserStatus?: () => Promise<void> | void;
  loading: boolean;
  /** 这次打开会话时历史消息没拉下来（超时 / 断网）：显示重新加载入口。 */
  loadError?: boolean;
  /** 点「重新加载」时由 App 重新拉这个会话的历史消息。 */
  onReloadHistory?: () => void;
  /** 全局搜索跳过来时要定位的消息 id；滚动 + 高亮完成后由 App 清空。 */
  focusMessageId?: string | null;
  /** 定位高亮结束（或放弃）时回调，App 据此清空 focusMessageId。 */
  onFocusMessageDone?: () => void;
  /** 这个会话更早的位置还有没有聊天记录。 */
  hasMoreHistory: boolean;
  /** 正在拉上一页聊天记录。 */
  loadingEarlier: boolean;
  /** 用户滚到顶部或点「查看更早的消息」时触发。 */
  onLoadEarlier: () => void;
  onBack: () => void;
  onSend: (text: string, replyTo?: Message | null) => void;
  /** 给某条消息加/取消一个表情回应。 */
  onReactMessage: (message: Message, emoji: string) => void;
  /** 编辑自己的文本消息；返回 true 表示保存成功。 */
  onEditMessage: (message: Message, content: string) => Promise<boolean>;
  onToggleFavorite: (message: Message) => void;
  /** 仅从自己这边删除一条消息。 */
  onDeleteForMe: (message: Message) => void;
  /** 批量仅自己删除（多选后调用）。 */
  onDeleteManyForMe: (conversationId: string, messageIds: string[]) => Promise<void>;
  /** 会话列表：多选后转发时用来选目标会话。 */
  conversations: Conversation[];
  onSendMedia: (
    file: File,
    type: "image" | "voice" | "file",
    meta?: { width?: number; height?: number; duration?: number; name?: string },
  ) => Promise<void>;
  /** 用户确认后，批量上传并发送待发送的照片（可回传进度、可取消）。 */
  onSendPhotoBatch: (
    photos: OutgoingPhoto[],
    options?: BatchSendOptions,
  ) => Promise<PhotoSendResult>;
  /** 用户确认后，批量上传并发送待发送的文件（按添加顺序，最多 3 路并行上传）。 */
  onSendFileBatch: (
    files: OutgoingFile[],
    options?: BatchSendOptions,
  ) => Promise<FileSendResult>;
  onSendSticker: (ref: StickerRef) => void;
  /** 重发一条发送失败的文字消息（沿用原 clientMsgId，服务端幂等）。 */
  onRetryMessage: (message: Message) => void;
  /** 删除一条没发出去的失败消息（只清本地）。 */
  onDiscardMessage: (message: Message) => void;
  onTyping: (typing: boolean) => void;
  onCall: (type: "audio" | "video") => void;
  onOpenCouple: () => void;
  /** 和当前单聊好友的亲密度快照（null = 还没加载 / 不是好友）：聊天头部徽章用。 */
  intimacy: GiftFriendIntimacy | null;
  /** 打开「送礼物」弹窗（App 会预选当前好友）。 */
  onOpenGiftBox: () => void;
  /** 我的金币名称（礼物卡片「附赠 N 泡泡币」用；缺省「泡泡币」）。 */
  coinName?: string;
  onOpenGroup: () => void;
  /** 打开「聊天样式」（气泡材质 / 颜色 / 背景）面板。 */
  onOpenChatStyle: () => void;
  /** 打开「聊天背景」（当前会话 / 所有聊天）面板。 */
  onOpenChatBackground: () => void;
  /** 打开「消息免打扰」设置（群聊和单聊通用）。 */
  onOpenConversationSettings: () => void;
  /** 置顶 / 取消置顶当前会话。 */
  onTogglePin: () => void;
  /** 清空当前会话的聊天记录（只影响自己，对方和其他成员不受影响）。 */
  onClearHistory: () => void;
  /** 给单聊好友设置备注。 */
  onOpenRemark: () => void;
  /** 给单聊好友设置专属拍一拍文案（POKE_SPEC.md 第四轮）。 */
  onOpenPokeOverride?: () => void;
  onLeaveGroup: () => void;
  onJoinGroup: () => void;
  onReport: () => void;
  onBlock: () => void;
  /**
   * 拍一拍（双击头像）：单聊拍好友，群聊拍任一成员（含自己）。
   *
   * - 单聊：聊天头部好友头像 + 消息气泡旁好友头像 → `onPokeMember(对方 id)`；
   * - 群聊：每位成员（含自己）的消息头像 → `onPokeMember(该成员 id)`；群头部群头像不传；
   * - AI 助手 / 文件传输助手不传（行为完全不变）。
   */
  onPokeMember?: (targetUserId: string) => void;
  /** 解除对当前单聊对象的拉黑（横幅「解除拉黑」和菜单「解除黑名单」共用）。 */
  onUnblock: () => void;
  onNotice: (text: string) => void;
  /** 服务端是否支持语音转文字；false 时隐藏「转文字」入口并禁用语音输入。 */
  asrEnabled: boolean;
  /** 每条语音消息的转写状态，key 为 mediaId。 */
  transcriptState: VoiceTranscriptState;
  /** 用户点击「转文字」/「重试」时调用，由 App 负责请求、落库与广播。 */
  onTranscribeVoice: (mediaId: string, options?: { force?: boolean }) => void;
  /** 语音输入：App 负责转写，成功返回文本，失败返回 null（App 已 toast）。 */
  onDictate: (blob: Blob) => Promise<string | null>;
  /** 每条文字消息的翻译状态，key 为 message.id。 */
  translateState: MessageTranslationState;
  /** 用户点「翻译」/「重新翻译」/自动翻译时调用，由 App 负责请求并写回状态。 */
  onTranslateMessage: (message: Message) => void;
  /** 撤回自己发送的消息；App 负责调用接口、同步状态并 toast。 */
  onRecallMessage: (message: Message) => void;
};

type PickerTab = "emoji" | "stickers" | "search";

const MAX_PHOTO_SIZE = 20 * 1024 * 1024;
const MAX_PHOTOS_PER_SEND = 9;

/** 引用条/引用预览用的一句话摘要。 */
function summarizeMessage(message: Message): string {
  if (message.type === "image") return "[图片]";
  if (message.type === "voice") return "[语音]";
  if (message.type === "sticker") return "[表情]";
  if (message.type === "poll") return "[投票]";
  if (message.type === "call") return "[通话]";
  if (message.type === "gift") {
    return giftMessageSummary(parseGiftMessageContent(message.content));
  }
  if (message.type === "chat_record") {
    const record = parseChatRecordContent(message.content);
    return record ? `[聊天记录] ${record.title}` : "[聊天记录]";
  }
  if (message.type === "file") {
    try {
      const name = (JSON.parse(message.content) as { name?: unknown }).name;
      return typeof name === "string" && name ? `[文件] ${name}` : "[文件]";
    } catch {
      return "[文件]";
    }
  }
  return message.content.replace(/\s+/g, " ").trim().slice(0, 80);
}

/**
 * 额度桶是不是用完了：不限量永远没用完；服务端正常会给 remaining，
 * 拿不到时按 used >= limit 兜底，避免额度用完还允许发消息。
 */
function isQuotaBucketExhausted(bucket: AiUserQuotaBucket): boolean {
  if (bucket.unlimited) return false;
  if (bucket.remaining !== null) return bucket.remaining <= 0;
  if (bucket.limit !== null) return bucket.used >= bucket.limit;
  return false;
}

/** 拖拽/选择时按 MIME 或扩展名识别照片；HEIC 交给 prepareImage 转 JPEG。 */
const PHOTO_EXTENSION = /\.(jpe?g|png|webp|gif|heic|heif)$/i;
const PHOTO_MIME = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/heic",
  "image/heif",
]);

function isPhotoFile(file: File): boolean {
  return PHOTO_MIME.has(file.type.toLowerCase()) || PHOTO_EXTENSION.test(file.name);
}

function dataTransferHasFiles(dataTransfer: DataTransfer | null): boolean {
  if (!dataTransfer) return false;
  return Array.from(dataTransfer.types ?? []).includes("Files");
}

type OpenPhoto = { url: string; mime?: string; origin?: DOMRect };
type PendingPhoto = {
  id: string;
  file: File;
  previewUrl: string;
  name: string;
  size: number;
  status: "preparing" | "ready" | "error";
  prepared?: { file: File; width?: number; height?: number };
  error?: string;
};

/** 已在聊天框里待确认、准备发送的普通文件（不含照片）。 */
type PendingFile = {
  id: string;
  file: File;
  name: string;
  size: number;
  status: "ready" | "error";
  error?: string;
};

function fileExtension(name: string): string {
  const match = /\.([^./\\]+)$/.exec(name.trim());
  return match ? match[1].toLowerCase() : "";
}

const FALLBACK_MEMBER: User = {
  id: "unknown",
  phone: "",
  name: "群成员",
  avatarColor: "#94A3B8",
  bio: "",
  hasPassword: false,
};

function MessageBubble({
  message,
  own,
  sender,
  ownUser,
  showSenderName,
  showStatus,
  onOpenImage,
  onOpenFile,
  asrEnabled,
  transcriptState,
  onTranscribeVoice,
  translateState,
  onTranslateMessage,
  onRetryMessage,
  onDiscardMessage,
  onOpenMessageMenu,
  onReactMessage,
  onJumpToMessage,
  onNotice,
  onOpenChatRecord,
  onOpenGiftBox,
  onReplayGiftEffect,
  coinName,
  sheen,
  aiAutoReply,
  peerIsAi,
  onPokeAvatar,
}: {
  message: Message;
  own: boolean;
  sender: User;
  ownUser: User;
  showSenderName: boolean;
  showStatus: string | null;
  onOpenImage: (url: string, mime?: string, origin?: DOMRect) => void;
  onOpenFile: (content: FileContent) => void;
  /** 大文件下载失败等需要提示用户的轻提示。 */
  onNotice: (text: string) => void;
  asrEnabled: boolean;
  transcriptState: VoiceTranscriptState;
  onTranscribeVoice: (mediaId: string, options?: { force?: boolean }) => void;
  translateState: MessageTranslationState;
  onTranslateMessage: (message: Message) => void;
  onRetryMessage: (message: Message) => void;
  onDiscardMessage: (message: Message) => void;
  onOpenMessageMenu: (
    message: Message,
    x: number,
    y: number,
    anchor?: DOMRect | null,
  ) => void;
  onReactMessage: (message: Message, emoji: string) => void;
  onJumpToMessage: (messageId: string) => void;
  /** 点「聊天记录」卡片：打开只读查看器（谁发的、什么时候、说了什么）。 */
  onOpenChatRecord: (content: ChatRecordContent) => void;
  /** 点礼物卡片：打开送礼物弹窗（同时能看亲密度）。 */
  onOpenGiftBox: () => void;
  /** 点礼物卡片上的「✨ 特效」：重播这件礼物的特效（可选）。 */
  onReplayGiftEffect?: (giftId: string) => void;
  /** 查看者自己的金币名称（礼物卡片附赠文案用）。 */
  coinName: string;
  /** 是否在气泡上叠一层流光（光效开启且不是经典气泡时才有意义）。 */
  sheen: boolean;
  /** 这条消息是 AI 替本人自动回复的（只有本人看得到这个标记）。 */
  aiAutoReply: boolean;
  /** 对方是「泡泡 AI 助手」：气泡旁用 ✦ AI 头像，而不是真人头像。 */
  peerIsAi: boolean;
  /**
   * 双击这个头像拍一拍的目标：
   * - 单聊：对方 id（自己的头像不传）；
   * - 群聊：这条消息发送者的 id（含自己，双击自己的头像 = 拍自己）。
   * 没传时头像保持原来的单击预览行为（不延迟、不加属性）。
   */
  onPokeAvatar?: () => void;
}) {
  const media = parseMediaContent(message);
  const sticker = parseStickerContent(message);
  const record =
    message.type === "chat_record" ? parseChatRecordContent(message.content) : null;
  // 礼物消息 content 是 GiftMessageContent JSON；解析失败（脏数据 / 旧版本）降级成
  // 「收到一个礼物」，不能把 JSON 当普通文字气泡显示。
  const isGift = message.type === "gift";
  const gift = isGift ? parseGiftMessageContent(message.content) : null;
  const giftDef = gift ? giftById(gift.giftId) : null;
  const voice = message.type === "voice" && media ? (media as VoiceContent) : null;
  const transcriptEntry = voice ? transcriptState[voice.mediaId] : undefined;
  // 文字消息的翻译状态（key = message.id）；只有纯文本消息有翻译卡片。
  const translationEntry =
    message.type === "text" ? translateState[message.id] : undefined;
  // 只有文字和语音气泡上材质；图片 / 文件 / 表情 / 聊天记录保持卡片原样。
  const skinnable =
    !sticker && !record && !isGift && (!media || message.type === "voice");

  // 移动端长按 / 桌面端右键打开统一消息菜单。
  // 用 pointer 事件而不是 click，避免图片、文件按钮的长按被当成打开。
  const pressTimer = useRef<number | null>(null);
  const pressOrigin = useRef<{ x: number; y: number } | null>(null);
  const suppressClickUntil = useRef(0);

  const clearPress = () => {
    if (pressTimer.current !== null) {
      window.clearTimeout(pressTimer.current);
      pressTimer.current = null;
    }
    pressOrigin.current = null;
  };

  useEffect(() => clearPress, []);

  const startPress = (event: ReactPointerEvent<HTMLDivElement>) => {
    // 所有消息都支持长按菜单；鼠标仍走右键，避免拖动选择文字时误触。
    if (event.pointerType === "mouse") return;
    clearPress();
    const x = event.clientX;
    const y = event.clientY;
    // 菜单在键盘态要用「消息行 rect - 外壳 rect」定位；事件对象进 timeout 后
    // currentTarget 会失效，先量好。
    const anchor = event.currentTarget.getBoundingClientRect();
    pressOrigin.current = { x, y };
    pressTimer.current = window.setTimeout(() => {
      pressTimer.current = null;
      pressOrigin.current = null;
      // 长按结束后浏览器还会补一个 click，短暂拦截，避免同时打开图片/文件。
      suppressClickUntil.current = Date.now() + 700;
      onOpenMessageMenu(message, x, y, anchor);
    }, 450);
  };

  const movePress = (event: ReactPointerEvent<HTMLDivElement>) => {
    const origin = pressOrigin.current;
    if (!origin) return;
    if (
      Math.abs(event.clientX - origin.x) > 10 ||
      Math.abs(event.clientY - origin.y) > 10
    ) {
      clearPress();
    }
  };

  const handleContextMenu = (event: ReactMouseEvent<HTMLDivElement>) => {
    // 所有消息都走统一菜单；菜单里有「复制」，不会丢掉复制文本的能力。
    event.preventDefault();
    clearPress();
    onOpenMessageMenu(
      message,
      event.clientX,
      event.clientY,
      event.currentTarget.getBoundingClientRect(),
    );
  };

  const suppressClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (Date.now() >= suppressClickUntil.current) return;
    event.preventDefault();
    event.stopPropagation();
  };

  return (
    <div
      className={`message-row ${own ? "own" : "other"}`}
      data-message-id={message.id}
      onContextMenu={handleContextMenu}
      onPointerDown={startPress}
      onPointerMove={movePress}
      onPointerUp={clearPress}
      onPointerCancel={clearPress}
      onClickCapture={suppressClick}
    >
      {!own &&
        (peerIsAi ? (
          <AiAvatar size={30} />
        ) : (
          <Avatar
            user={sender}
            size={30}
            viewable
            // 单聊好友 / 群成员（含自己的消息以外的头像）双击拍一拍。
            onDoubleTap={onPokeAvatar}
          />
        ))}
      <div className="message-stack">
        {showSenderName && <span className="message-sender">{sender.name}</span>}
        {message.replyTo && (
          <button
            type="button"
            className="message-reply-ref"
            onClick={() => onJumpToMessage(message.replyTo!.messageId)}
            title="跳到被引用的消息"
          >
            <span>{message.replyTo.recalled ? "原消息已失效" : message.replyTo.preview}</span>
          </button>
        )}
        <div
          className={`message-bubble${
            media || sticker || record || isGift ? " media-bubble" : ""
          }${message.failed ? " failed" : ""}${skinnable ? " bubble-art" : ""}`}
        >
          {record ? (
            <button
              type="button"
              className="chat-record-card"
              data-testid="chat-record-card"
              title="查看聊天记录"
              onClick={() => onOpenChatRecord(record)}
            >
              <span className="chat-record-card-head">
                <span className="chat-record-card-icon" aria-hidden="true">
                  <Icon name="message" size={14} />
                </span>
                <span className="chat-record-card-title">{record.title}</span>
              </span>
              <span className="chat-record-card-preview">
                {chatRecordPreviewLines(record).map((line, index) => (
                  <span key={index}>{line}</span>
                ))}
              </span>
              <span className="chat-record-card-foot">
                <span className="chat-record-card-count">共 {record.entries.length} 条</span>
                <span className="chat-record-card-more">查看全部</span>
              </span>
            </button>
          ) : isGift ? (
            <button
              type="button"
              className={`gift-message${gift ? "" : " is-broken"}`}
              data-testid="gift-message"
              data-gift-id={gift ? gift.giftId : undefined}
              data-own={own ? "true" : "false"}
              title={gift ? `${gift.giftName} · 查看亲密度` : "查看礼物"}
              onClick={() => onOpenGiftBox()}
              style={
                giftDef
                  ? ({
                      "--gift-accent": giftDef.accent,
                      "--gift-tint": giftDef.tint,
                    } as CSSProperties)
                  : undefined
              }
            >
              {gift ? (
                <>
                  <span className="gift-message-head">
                    <span className="gift-message-emoji" aria-hidden="true">
                      {gift.emoji}
                    </span>
                    <span className="gift-message-title">
                      <b>{gift.giftName}</b>
                      <span className="gift-message-caption">
                        {giftDef?.caption ?? (own ? "你送出的礼物" : "收到的礼物")}
                      </span>
                    </span>
                  </span>
                  {gift.coinAmount > 0 ? (
                    <span
                      className="gift-message-coins"
                      data-testid="gift-message-coins"
                      data-coin-amount={gift.coinAmount}
                    >
                      附赠 {gift.coinAmount} {coinName}
                    </span>
                  ) : null}
                  {gift.note ? (
                    <span className="gift-message-note">{gift.note}</span>
                  ) : null}
                  {giftDef && onReplayGiftEffect ? (
                    <span
                      className="gift-message-effect-chip"
                      role="button"
                      tabIndex={0}
                      data-testid="gift-message-effect"
                      title="再看一次这件礼物的特效"
                      onClick={(event) => {
                        event.stopPropagation();
                        onReplayGiftEffect(gift.giftId);
                      }}
                      onKeyDown={(event) => {
                        if (event.key !== "Enter" && event.key !== " ") return;
                        event.preventDefault();
                        event.stopPropagation();
                        onReplayGiftEffect(gift.giftId);
                      }}
                    >
                      ✨ 特效
                    </span>
                  ) : null}
                  <span className="gift-message-foot">
                    <span className="gift-message-intimacy">
                      亲密度 +{gift.intimacy}
                    </span>
                    <span className="gift-message-level">
                      {gift.levelIcon} Lv.{gift.level} {gift.levelName}
                    </span>
                  </span>
                </>
              ) : (
                <span className="gift-message-broken">
                  <span aria-hidden="true">🎁</span>
                  收到一个礼物
                </span>
              )}
            </button>
          ) : sticker ? (
            <StickerMessage content={sticker} size={132} onOpen={onOpenImage} />
          ) : message.type === "image" && media ? (
            <ImageMessage content={media as ImageContent} onOpen={onOpenImage} />
          ) : message.type === "voice" && media ? (
            <VoiceMessage content={media as VoiceContent} />
          ) : message.type === "file" && media ? (
            <FileMessage
              content={media as FileContent}
              onOpen={onOpenFile}
              onNotice={onNotice}
            />
          ) : message.type === "chat_record" ? (
            <span className="message-text">[聊天记录]</span>
          ) : message.type === "text" && !own && peerIsAi ? (
            /* AI 助手自己的回复按 Markdown 排版；用户消息 / AI 代回仍是纯文本。 */
            <MarkdownMessage text={message.content} className="message-text" />
          ) : (
            <span className="message-text">{message.content}</span>
          )}
          {!media && !sticker && !record && !isGift && (
            <time>{formatClock(message.createdAt)}</time>
          )}
          {skinnable && sheen ? <span className="bubble-sheen" aria-hidden="true" /> : null}
        </div>
        {voice && (
          <VoiceTranscript
            mediaId={voice.mediaId}
            entry={transcriptEntry}
            asrEnabled={asrEnabled}
            onTranscribe={onTranscribeVoice}
          />
        )}
        {message.type === "text" && (
          <MessageTranslation
            entry={translationEntry}
            onTranslate={() => onTranslateMessage(message)}
          />
        )}
        {(media || sticker || record || isGift) && (
          <time className="media-time">{formatClock(message.createdAt)}</time>
        )}
        {message.editedAt ? <span className="message-edited">已编辑</span> : null}
        {aiAutoReply && own && (
          <span className="ai-reply-tag" data-testid="ai-reply-tag" title="你不在时由 AI 代回的">
            <Icon name="spark" size={10} />
            AI 代回
          </span>
        )}
        {showStatus && (
          <span className={`message-status${showStatus === "已读" ? " read" : ""}`}>
            {showStatus === "已读" && <Icon name="checks" size={12} />}
            {showStatus}
          </span>
        )}
        {/* D-01：发送中 / 等待网络。刻意不复用 .message-status —— native.css 桌面 ≥920
            的 `.message-row.own .message-status:not(.read){display:none}` 会把它藏掉，
            用户看不出消息还没发出去；这里和失败操作区一样单独渲染，三端都可见。 */}
        {own && !message.failed && (message.pending || message.queued) && (
          <span
            className={`message-delivery${message.queued ? " queued" : " pending"}`}
            data-testid={message.queued ? "message-queued" : "message-sending"}
            role="status"
          >
            <span className="message-delivery-dot" aria-hidden="true" />
            {message.queued ? "等待网络" : "发送中"}
          </span>
        )}
        {/* 被对方拉黑时本地拦截出来的失败消息：红叉 + 原因。
            这条消息没有发出、也没有投递给对方，所以下面只给「删除」。 */}
        {message.failed && own && message.failedReason === "blocked" && (
          <span
            className="message-blocked-error"
            data-testid="message-blocked-error"
            role="alert"
          >
            <span className="message-blocked-x" aria-hidden="true">
              <Icon name="close" size={11} />
            </span>
            你已被对方拉黑，你不能再发信息。
          </span>
        )}
        {message.reactions?.length ? (
          <div className="message-reactions">
            {message.reactions.map((reaction) => (
              <button
                key={reaction.emoji}
                type="button"
                className={`message-reaction${reaction.mine ? " mine" : ""}`}
                onClick={() => onReactMessage(message, reaction.emoji)}
                aria-label={`${reaction.emoji} ${reaction.count} 个回应`}
              >
                <span>{reaction.emoji}</span>
                {reaction.count > 1 ? <em>{reaction.count}</em> : null}
              </button>
            ))}
          </div>
        ) : null}
        {message.failed && own && (
          <span className="message-failed-actions" data-testid="message-failed-actions">
            {message.failedReason === "blocked" ? (
              /* 被对方拉黑：重试也发不出去，只保留删除（清掉本地失败气泡）。 */
              <button
                type="button"
                className="message-discard"
                data-testid="message-discard"
                onClick={() => onDiscardMessage(message)}
              >
                删除
              </button>
            ) : (
              <>
                {/* MESSAGE_RELIABILITY_SPEC §5：失败气泡必须同时出现「发送失败」与「重试」。
                    放在这里而不是 .message-status，避免被桌面端的「自己不发未读」规则隐藏。 */}
                <span
                  className="message-failed-label"
                  data-testid="message-failed-label"
                  role="status"
                  style={{ color: "var(--danger, #c0392b)", fontSize: "11.5px" }}
                >
                  发送失败
                </span>
                <button
                  type="button"
                  className="message-retry"
                  data-testid="message-retry"
                  onClick={() => onRetryMessage(message)}
                >
                  重试
                </button>
                {message.queued && (
                  <>
                    <span aria-hidden="true">·</span>
                    <button
                      type="button"
                      className="message-discard"
                      data-testid="message-discard"
                      onClick={() => onDiscardMessage(message)}
                    >
                      删除
                    </button>
                  </>
                )}
              </>
            )}
          </span>
        )}
      </div>
      {own && <Avatar user={ownUser} size={30} viewable onDoubleTap={onPokeAvatar} />}
    </div>
  );
}

/**
 * 通话结束后的记录卡片：图标 + 类型 + 状态/时长 + 发生时间。
 * 居中展示，不参与未读/已读状态，和普通消息气泡区分开。
 */
function CallRecordRow({
  message,
  own,
  onCall,
}: {
  message: Message;
  own: boolean;
  /** 单聊里可以一键回拨；群聊记录不显示（群通话按钮在会话头部）。 */
  onCall?: (type: "audio" | "video") => void;
}) {
  const record = parseCallRecord(message.content);
  const video = record?.callType === "video";
  // 对方发起但没接通的记录（未接/被拒/取消）加一个「回拨」；已接通的记录不加。
  const canRedial = Boolean(
    onCall && record && !record.group && !own && record.status !== "answered",
  );
  return (
    <div className="call-record" data-testid="call-record">
      <span className={`call-record-icon${video ? " video" : ""}`} aria-hidden="true">
        <Icon name={video ? "video" : "phone"} size={16} />
      </span>
      <div className="call-record-body">
        <b>{record ? callRecordTitle(record) : "通话记录"}</b>
        <span>
          {record
            ? record.status === "rejected"
              ? own
                ? "对方已拒绝"
                : "你已拒绝"
              : record.status === "busy"
                ? own
                  ? "对方忙线未接"
                  : "你正忙，未接来电"
                : record.status === "cancelled"
                  ? own
                    ? "你已取消"
                    : "对方已取消"
                  : record.status === "missed"
                    ? "响铃未接听"
                    : `${callRecordSummary(record)} · ${own ? "你发起" : "对方发起"}`
            : "记录已失效"}
        </span>
      </div>
      {canRedial && record && (
        <button
          type="button"
          className="ghost-btn small"
          data-testid="call-record-redial"
          title="回拨"
          aria-label={`回拨${video ? "视频" : "语音"}通话`}
          onClick={() => onCall?.(record.callType)}
        >
          <Icon name={video ? "video" : "phone"} size={11} />
          回拨
        </button>
      )}
      <time>{formatClock(message.createdAt)}</time>
    </div>
  );
}

/** AI 助手 3D 角色页（app/public/paopao-avatar/）里的角色 slug 与中文名。 */
const AI_AVATAR_CHARACTERS: Array<{ slug: string; name: string }> = [
  { slug: "agnes", name: "小骸" },
  { slug: "drake", name: "阿龙" },
  { slug: "toaster", name: "吐司" },
  { slug: "lordpig", name: "猪肉国王" },
  { slug: "possum", name: "负鼠" },
  { slug: "yeti", name: "雪怪" },
  { slug: "beachking", name: "沙滩王" },
  { slug: "conehead", name: "锥头" },
  { slug: "bluepixie", name: "蓝精灵" },
  { slug: "megan", name: "小狐狸" },
  // 2026-12-03：二批高颜值女性角色（官方样例模型）；上一批 CC0 五个里仅保留大天使，
  // 其余四个（anna/ladyfawn/moongirl/amy）默认隐藏，可在桌宠抽屉「管理」里恢复。
  { slug: "violet", name: "紫罗兰" },
  { slug: "raven", name: "墨黛" },
  { slug: "amika", name: "亚美可" },
  { slug: "beibei", name: "蓓蓓" },
  { slug: "alicia", name: "艾丽西亚" },
  { slug: "gin", name: "小银" },
  { slug: "vivi", name: "薇薇" },
  { slug: "angel", name: "大天使" },
  // 2026-12-03：Live2D 官方免费样例少女（2D，会眨眼/呼吸/视线跟随）。
  { slug: "hiyori", name: "阳夜" },
  { slug: "haru", name: "小春" },
  { slug: "chitose", name: "千岁" },
  { slug: "epsilon", name: "艾普西" },
  { slug: "miara", name: "米娅拉" },
];
const AI_AVATAR_DEFAULT = "agnes";

export function ChatView({
  conversation,
  me,
  messages,
  giftEffect = null,
  onGiftEffectDone,
  onReplayGiftEffect,
  incomingBirthday = null,
  onIncomingBirthdayDone,
  online,
  typing,
  aiUserStatus = null,
  onRefreshAiUserStatus,
  loading,
  loadError,
  onReloadHistory,
  focusMessageId,
  onFocusMessageDone,
  hasMoreHistory,
  loadingEarlier,
  onLoadEarlier,
  onBack,
  onSend,
  onReactMessage,
  onEditMessage,
  onToggleFavorite,
  onDeleteForMe,
  onDeleteManyForMe,
  conversations,
  onSendMedia,
  onSendPhotoBatch,
  onSendFileBatch,
  onSendSticker,
  onRetryMessage,
  onDiscardMessage,
  onTyping,
  onCall,
  onOpenCouple,
  intimacy,
  onOpenGiftBox,
  coinName = DEFAULT_COIN_NAME,
  onOpenGroup,
  onOpenChatStyle,
  onOpenChatBackground,
  onOpenConversationSettings,
  onTogglePin,
  onClearHistory,
  onOpenRemark,
  onOpenPokeOverride,
  onLeaveGroup,
  onJoinGroup,
  onReport,
  onBlock,
  onUnblock,
  onPokeMember,
  onNotice,
  asrEnabled,
  transcriptState,
  onTranscribeVoice,
  onDictate,
  translateState,
  onTranslateMessage,
  onRecallMessage,
}: Props) {
  // D-03：应用内确认框（仅自己删除单条/批量、删除表情）。
  const confirm = useConfirm();
  // 紧凑输入框（≤520）和软键盘状态都从设备识别层来，不再自己挂一份 matchMedia。
  const device = useDevice();
  const compactComposer = device.band === "compact";
  // 手机：输入条收敛成微信式 [表情][＋][输入框][发送] 4 个触控目标（M-02/I-06）。
  // 按设备类型而不是宽度判断——桌面窗口拖窄时保持原有 7 个入口，不误伤。
  const isPhone = device.kind === "phone";
  /**
   * 什么时候把输入条的次要入口收进「＋」面板：
   * - 手机：所有尺寸都收（M-02 要求 4 个 44px 目标，320 下输入框还能 ≥120px）；
   * - 触屏 iPad 双栏（768/810/820 竖屏 + 1024+ 横屏，2026-12-03 全量收进）：
   *   横屏之前套桌面双行布局（6 按钮 + composer 高 ~98px），纵向浪费大；
   *   现在触屏平板统一 [表情][＋][输入框][发送] 单行，按钮行让给输入框；
   * - 桌面（data-device=desktop，鼠标键鼠）保持全部入口常驻，不误伤窄窗口。
   */
  const needsPlusSheet =
    isPhone || (device.kind === "tablet" && device.twoPane);
  // 单栏（手机 / 窄窗口）：聊天「⋯」用底部 Sheet（M-05），双栏桌面保持 popover。
  const singlePane = !device.twoPane;
  const bubbleStyle = useBubbleStyle();
  const chatBackgroundState = useChatBackground();
  const chatBackgroundChoice = resolveChatBackground(
    chatBackgroundState,
    conversation?.id ?? null,
  );
  const chatBackgroundAttrs = chatBackgroundDataAttributes(chatBackgroundChoice);
  const chatBackgroundInlineStyle = chatBackgroundStyle(
    chatBackgroundState,
    chatBackgroundChoice,
  );

  // 自动翻译：设置里切换目标语言 / 开关时 SettingsModal 会派发事件，这里 +1 触发重查。
  const [translateSettingsVersion, setTranslateSettingsVersion] = useState(0);
  useEffect(() => {
    const onChange = () => setTranslateSettingsVersion((version) => version + 1);
    window.addEventListener("paopao:translate-settings-changed", onChange);
    return () =>
      window.removeEventListener("paopao:translate-settings-changed", onChange);
  }, []);

  // 收到非我方语言的文字消息时自动翻译（只翻对方发的，不翻自己的）。
  useEffect(() => {
    if (!getTranslateAuto()) return;
    const target = getTranslateTarget();
    for (const message of messages) {
      if (message.type !== "text") continue;
      if (message.senderId === me.id) continue;
      if (translateState[message.id]) continue;
      const content = message.content.trim();
      if (!content || !shouldAutoTranslate(content, target)) continue;
      onTranslateMessage(message);
    }
  }, [messages, me.id, translateState, onTranslateMessage, translateSettingsVersion]);

  const [text, setText] = useState("");
  // 消息命中「烟花 / 生日 / 庆祝」等关键词：每次 +1，Fireworks 按这个值重启动画。
  const [fireworksRun, setFireworksRun] = useState(0);
  // 隐藏互动特效（彩蛋）：💣 / 💩 / 💩→💣 炸屎 / 🎉 / ❤️，规则见 emojiEffects.ts。
  const [comicRun, setComicRun] = useState(0);
  const [comicKind, setComicKind] = useState<ComicEffectKind | null>(null);
  const lastPoopRef = useRef<{ conversationId: string; at: number } | null>(null);
  const lastComicAtRef = useRef(0);
  const lastComicMessageRef = useRef<string | null>(null);
  /** AI 助手 3D 角色面板（2026-11-30 接入手交包）：默认收起，点头顶按钮展开。 */
  const [avatar3dOpen, setAvatar3dOpen] = useState(false);
  const [avatar3dChar, setAvatar3dChar] = useState<string>(() => {
    try {
      const stored = localStorage.getItem("paopao:ai-avatar3d-char");
      if (stored && AI_AVATAR_CHARACTERS.some((item) => item.slug === stored)) {
        return stored;
      }
    } catch {
      /* 隐私模式忽略 */
    }
    return AI_AVATAR_DEFAULT;
  });
  /** 对方「收到最多的礼物」徽章（2026-11-30）：头像旁边显示别人显示别人送了他什么。 */
  const [peerGiftBadge, setPeerGiftBadge] = useState<{
    count: number;
    giftId: string;
  } | null>(null);
  /** 触发一次彩蛋：处理连击、节流（1.2s 内只播一个，避免连发刷屏）。 */
  const triggerComic = (kind: ComicEffectKind) => {
    const conversationId = conversation?.id ?? "";
    const finalKind = resolveComboEffect(
      kind,
      lastPoopRef.current?.conversationId === conversationId
        ? lastPoopRef.current.at
        : null,
    );
    if (finalKind === "poop") {
      lastPoopRef.current = { conversationId, at: Date.now() };
    }
    const now = Date.now();
    // 「爱你」的大爱心是主角特效：每次发送都要放，所以不受 1.2s 节流限制，
    // 连发会重启同一场演出（run 自增），不会叠成两层。
    if (finalKind !== "love" && now - lastComicAtRef.current < 1200) return;
    lastComicAtRef.current = now;
    setComicKind(finalKind);
    setComicRun((run) => run + 1);
  };
  // 对方（或群里其他人）发来彩蛋消息时也播：只认「刚到的」消息（8 秒内），
  // 打开历史记录不会重放；同一条消息只播一次。
  useEffect(() => {
    if (!messages.length) return;
    const last = messages[messages.length - 1];
    if (!last || last.senderId === me.id) return;
    if (Date.now() - last.createdAt > 8000) return;
    if (lastComicMessageRef.current === last.id) return;
    lastComicMessageRef.current = last.id;
    let kind: ComicEffectKind | null = null;
    if (last.type === "text" && typeof last.content === "string") {
      kind = detectComicEffect(last.content);
    } else if (last.type === "sticker" && typeof last.content === "string") {
      try {
        const ref = JSON.parse(last.content) as {
          kind?: string;
          stickerId?: string;
        };
        if (ref.kind === "builtin" && ref.stickerId) {
          const meta = findBuiltInSticker(ref.stickerId);
          kind = detectStickerEffect({
            emoji: meta?.emoji,
            caption: meta?.caption,
          });
        }
      } catch {
        /* 不是 JSON 的表情内容，跳过 */
      }
    }
    if (kind) triggerComic(kind);
  }, [messages, me.id]);
  // 对方头像旁的礼物徽章：切会话时拉一次，失败静默（不影响聊天）。
  useEffect(() => {
    const peerId = conversation?.peer?.id;
    if (!peerId || conversation?.kind !== "direct" || conversation.peer.isAi) {
      setPeerGiftBadge(null);
      return;
    }
    let alive = true;
    fetchGiftBadges([peerId])
      .then((map) => {
        if (alive) setPeerGiftBadge(map[peerId] ?? null);
      })
      .catch(() => {
        if (alive) setPeerGiftBadge(null);
      });
    return () => {
      alive = false;
    };
  }, [conversation?.id, conversation?.kind, conversation?.peer?.id]);
  // 新礼物消息（自己送出 / 对方送来）到达时刷新徽章，不用等切会话。
  useEffect(() => {
    const last = messages[messages.length - 1];
    if (!last || last.type !== "gift") return;
    const peerId = conversation?.peer?.id;
    if (!peerId || conversation?.kind !== "direct") return;
    let alive = true;
    fetchGiftBadges([peerId])
      .then((map) => {
        if (alive) setPeerGiftBadge(map[peerId] ?? null);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [messages, conversation?.kind, conversation?.peer?.id]);
  // 「氧惢生日快乐」口令：单独的蛋糕 + 烟花演出，每次 +1 重新开始。
  const [birthdayRun, setBirthdayRun] = useState(0);
  // 标题按用户实际发的口令显示（带不带「小」都行）。
  const [birthdayPhrase, setBirthdayPhrase] = useState("");
  // 同一条收到的口令只补播一次（App 可能在状态清空前的下一次渲染里再传一遍）。
  const handledIncomingBirthdayRef = useRef<string | null>(null);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [pickerTab, setPickerTab] = useState<PickerTab>("emoji");
  const [customStickers, setCustomStickers] = useState<CustomSticker[]>([]);
  const [customPacks, setCustomPacks] = useState<CustomStickerPack[]>([]);
  const [stickerSettings, setStickerSettings] = useState<StickerSettings>(
    DEFAULT_STICKER_SETTINGS,
  );
  const [studioOpen, setStudioOpen] = useState(false);
  const [managerOpen, setManagerOpen] = useState(false);
  const [managerView, setManagerView] = useState<ManagerView>("home");
  const [menuOpen, setMenuOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  /** 手动刷新当前会话：复用已有的历史重新加载；保留草稿与滚动位置。 */
  const refreshConversation = () => {
    if (refreshing || !onReloadHistory) return;
    setRefreshing(true);
    onReloadHistory();
    window.setTimeout(() => setRefreshing(false), 720);
  };
  // D-02：上翻历史时收到对方新消息的计数（浮标「N 条新消息 ↓」）。
  const [newMessages, setNewMessages] = useState(0);
  // M-02：手机输入条「＋」展开的底部面板（发送图片/文件/语音/语音输入/AI 帮写）。
  const [composerSheetOpen, setComposerSheetOpen] = useState(false);
  // AI：服务端没配密钥时 aiAvailable 为 false，输入条和菜单里的入口都不出现。
  const [aiAvailable, setAiAvailable] = useState(false);
  const [aiComposeOpen, setAiComposeOpen] = useState(false);
  const [aiAutoSettings, setAiAutoSettings] = useState<AiAutoReplySettings | null>(null);
  const [aiLeaveStatus, setAiLeaveStatus] = useState<AiLeaveStatus | null>(null);
  /** 接管回骂到期时间戳；> 当前时间表示接管中。 */
  const [aiTakeoverUntil, setAiTakeoverUntil] = useState(0);
  /** 当前用户的 AI 来源：自己的 API 配置 / 平台默认额度。 */
  const [aiConfig, setAiConfig] = useState<AiConfigState | null>(null);
  /** AI 助手「接入自己的 API」弹窗。 */
  const [aiUserApiOpen, setAiUserApiOpen] = useState(false);
  const [aiAutoOpen, setAiAutoOpen] = useState(false);
  const [aiAutoSaving, setAiAutoSaving] = useState(false);
  /** 开启对骂前的确认弹窗；settings / prompt / takeover 三种来源。 */
  const [aiRetortConfirm, setAiRetortConfirm] = useState<{
    mode: "settings" | "prompt" | "takeover";
    flood?: boolean;
    pending?: {
      enabled: boolean;
      tone?: AiAutoReplySettings["tone"];
      fallback?: AiAutoReplySettings["fallback"];
      retort?: AiAutoReplySettings["retort"];
      provoke?: boolean;
      leaveStatusText?: string;
    };
  } | null>(null);
  /** 已经点过「先不用」的那条消息，不再重复弹提示。 */
  const [aiRetortPromptDismissed, setAiRetortPromptDismissed] = useState("");
  /** 当前会话里由 AI 代我发出的消息 id；只用于在气泡下显示「AI 代回」。 */
  const [aiReplyIds, setAiReplyIds] = useState<Set<string>>(() => new Set());
  const [uploading, setUploading] = useState(false);
  const [recordMode, setRecordMode] = useState<"voice" | "dictate" | null>(null);
  const [dictateBusy, setDictateBusy] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [lightbox, setLightbox] = useState<OpenPhoto | null>(null);
  const [filePreview, setFilePreview] = useState<FileContent | null>(null);
  const [draggingFiles, setDraggingFiles] = useState(false);
  const [pendingPhotos, setPendingPhotos] = useState<PendingPhoto[]>([]);
  const [sendingPhotos, setSendingPhotos] = useState(false);
  // 拖进来的普通文件同样先进入待发送区，确认后再上传；和照片共用一个确认按钮。
  const [pendingFiles, setPendingFiles] = useState<PendingFile[]>([]);
  const [sendingFiles, setSendingFiles] = useState(false);
  // 发送中的上传进度：网络慢/隧道抖动时用户能看到百分比，而不是干等「发送中…」。
  const [sendProgress, setSendProgress] = useState<{
    loaded: number;
    total: number;
  } | null>(null);
  // 发送已用秒数：每隔一秒刷新，进度不动时也能看出请求还在进行。
  const [sendElapsedSeconds, setSendElapsedSeconds] = useState(0);
  // 「取消发送」用：abort 后所有在途上传立即结束，待发送区回到可重试状态。
  const cancelSendRef = useRef<AbortController | null>(null);
  const [cancellingSend, setCancellingSend] = useState(false);
  // 消息右键/长按菜单：记录目标消息和打开位置（fixed 定位，靠近视口时自动收边）。
  const [messageMenu, setMessageMenu] = useState<{
    message: Message;
    x: number;
    y: number;
  } | null>(null);
  // 多选消息：勾选后批量转发 / 收藏 / 复制 / 删除。
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [selectBusy, setSelectBusy] = useState(false);
  const [forwardOpen, setForwardOpen] = useState(false);
  // 转聊天记录：目标选择器 + 只读查看器（谁发的、什么时候发的、说了什么）。
  const [recordShareOpen, setRecordShareOpen] = useState(false);
  const [recordViewer, setRecordViewer] = useState<ChatRecordContent | null>(null);
  // 正在引用的消息；发送成功后清空。
  const [replyTo, setReplyTo] = useState<Message | null>(null);
  // 编辑弹层：目标消息、草稿正文、保存中。
  const [editTarget, setEditTarget] = useState<Message | null>(null);
  const [editText, setEditText] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);
  const messageMenuRef = useRef<HTMLDivElement>(null);
  const messageMenuOpenedAt = useRef(0);

  const recording = recordMode !== null;

  // 输入框文字的镜像：语音听写、表情追加都在异步回调里执行，用 ref 读最新值，
  // 避免闭包里拿到上次渲染的旧 text。
  const draftRef = useRef("");
  const setDraft = (value: string) => {
    draftRef.current = value;
    setText(value);
  };
  const draftChars = countMessageChars(text);

  const scrollRef = useRef<HTMLDivElement>(null);
  // 聊天面板根节点：window 兜底拖放要靠它判断「拖放目标是否在聊天区内」。
  const chatRef = useRef<HTMLElement>(null);
  // 向上翻页时记录滚动高度，插入旧消息后把视野垫回原处，避免「跳回顶部」。
  const historyAnchor = useRef<{ height: number; top: number } | null>(null);
  const firstMessageId = messages[0]?.id ?? "";
  const lastMessageId = messages.at(-1)?.id ?? "";
  const prevFirstId = useRef(firstMessageId);
  const prevLastId = useRef(lastMessageId);
  // 上一次滚动位置：只有「往上滚」才触发自动翻页。
  // 打开会话落底、来新消息贴底、补页后还原位置都会让 scrollTop 变大（往下走），
  // 不能把这些程序化滚动当成用户在要求翻页。
  const lastScrollTop = useRef(0);
  // 键盘/旋转改变可视高度前，用户是不是停在底部。键盘弹出后 scroller 变矮，
  // 现算的距离会突然变大，不能拿它判断「用户正在往上翻」。
  const atBottomRef = useRef(true);

  /** 立即落到底部，不播放平滑滚动（进入会话时用，避免闪过整段历史）。 */
  const jumpToBottom = (node: HTMLDivElement) => {
    const behavior = node.style.scrollBehavior;
    node.style.scrollBehavior = "auto";
    node.scrollTop = node.scrollHeight;
    node.style.scrollBehavior = behavior;
  };

  /** 点「N 条新消息 ↓」浮标：平滑滚到底并清零计数。 */
  const scrollToLatest = () => {
    setNewMessages(0);
    const node = scrollRef.current;
    if (!node) return;
    node.scrollTo({ top: node.scrollHeight, behavior: "smooth" });
  };

  /** 请求上一页：先记下当前滚动位置，旧消息插入后由 layout effect 还原。 */
  const requestEarlier = () => {
    const node = scrollRef.current;
    if (!node || loadingEarlier || !hasMoreHistory) return;
    historyAnchor.current = { height: node.scrollHeight, top: node.scrollTop };
    onLoadEarlier();
  };

  /** 滚到接近顶部时自动拉上一页；顶部的按钮是给不想滚的人的显式入口。 */
  const handleMessageScroll = () => {
    const node = scrollRef.current;
    if (!node) return;
    atBottomRef.current =
      node.scrollHeight - node.scrollTop - node.clientHeight < 90;
    // 回到底部（手动滚 / 点浮标 / 自己发消息贴底）就把未读浮标清零。
    if (atBottomRef.current) {
      setNewMessages((count) => (count === 0 ? count : 0));
    }
    const movedUp = node.scrollTop < lastScrollTop.current;
    lastScrollTop.current = node.scrollTop;
    if (!movedUp || loadingEarlier || !hasMoreHistory) return;
    if (node.scrollTop <= 120) requestEarlier();
  };
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const typingTimer = useRef<number | null>(null);
  // 输入法拼写期间先不截断，等 compositionend 再收口，避免打断中文候选词。
  const composingRef = useRef(false);
  // 「超字数」提示做节流，否则粘贴一大段时每敲一个字都弹 toast。
  const textLimitNoticeAt = useRef(0);
  const recordTimer = useRef<number | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordStreamRef = useRef<MediaStream | null>(null);
  const recordChunks = useRef<Blob[]>([]);
  const recordStartedAt = useRef(0);
  const recordCancelled = useRef(false);
  const recordMime = useRef("audio/webm");
  const conversationIdRef = useRef(conversation?.id ?? "");
  const pendingPhotosRef = useRef<PendingPhoto[]>([]);
  // 文件待发送区的镜像：同一帧内连续 drop 时用 ref 算上限，避免用到旧 state。
  const pendingFilesRef = useRef<PendingFile[]>([]);
  // 两条准备队列：最多同时解码/压缩 2 张，避免一次拖 9 张时卡住页面。
  const prepareQueues = useRef<[Promise<void>, Promise<void>]>([
    Promise.resolve(),
    Promise.resolve(),
  ]);

  conversationIdRef.current = conversation?.id ?? "";
  pendingPhotosRef.current = pendingPhotos;
  pendingFilesRef.current = pendingFiles;

  const isGroup = conversation?.kind === "group";
  const isAssistant = conversation?.kind === "assistant";
  const isDirect = conversation?.kind === "direct";
  const aiConversationId = conversation?.id ?? "";
  // AI 助手会话：单聊 + peer.isAi。群聊 / 文件传输助手不会命中（没有 peer.isAi）。
  const isAiConversation = Boolean(isDirect && conversation?.peer.isAi);
  /**
   * 能不能拍对方：只支持「单聊 + 真人好友」。群聊 / AI 助手 / 文件传输助手
   * 不给头像传 onDoubleTap（点它们的行为完全不变）。
   */
  // 单聊头部头像可拍对方；群聊头部是群头像，不拍任何人（保持原行为）。
  const canPokePeer = Boolean(isDirect && !isAiConversation);
  /**
   * 单向拉黑的两种状态（只对普通单聊生效，群聊 / 文件传输助手 / AI 会话都排除）：
   * - peerBlockedMe：对方拉黑了我 → 文本仍可「尝试发送」，由 App 拦成本地失败气泡；
   *   媒体 / 表情 / 语音等非文本入口直接禁用，避免传到一半才知道发不出去；
   * - iBlockedPeer：我拉黑了对方 → 我仍可以发消息，显示横幅 + 解除拉黑入口。
   */
  const peerBlockedMe =
    isDirect && !isAssistant && !isAiConversation && conversation?.blockedByPeer === true;
  const iBlockedPeer =
    isDirect && !isAssistant && !isAiConversation && conversation?.blockedByMe === true;
  /** 被对方拉黑时的统一提示文案：横幅 / 非文本入口 guard / 失败气泡共用。 */
  const peerBlockedNotice = "你已被对方拉黑，你不能再发信息";
  // 额度文案 / 输入上限 / 用完锁定都只看 AI 会话；普通会话保持原来的 5000 字。
  const aiQuota = isAiConversation ? aiUserStatus?.quota ?? null : null;
  const aiQuotaText = aiQuota
    ? `今日${formatAiQuotaText(aiQuota)}`
    : "今日额度加载中…";
  /**
   * 用户自己的 API 来源：本地小模型（设备直连）> 云 BYOK。
   * 服务端 byok 同时覆盖本地模式（额度同样 ×2），所以先看 local.enabled 决定 chip 文案。
   */
  const aiUserLocalEnabled = Boolean(aiUserStatus?.local?.enabled);
  const aiUserByok = Boolean(
    aiConfig?.own.configured || aiUserStatus?.byok || aiUserLocalEnabled,
  );
  /** 头部 chip：本地启用时「本地模型」，否则云 BYOK「自带 API」。 */
  const aiUserChipLabel = aiUserLocalEnabled
    ? "本地模型"
    : aiUserByok
      ? "自带 API"
      : null;
  const aiQuotaExhausted = Boolean(
    aiQuota && isQuotaBucketExhausted(aiQuota.chat),
  );
  /** AI 会话单条输入上限 500 字（普通会话仍是 5000）。 */
  const inputLimit = isAiConversation ? AI_USER_MAX_INPUT_CHARS : MESSAGE_TEXT_MAX;
  /** 字数计数从上限前 100 字开始显示；AI 会话就是 400 起。 */
  const counterFrom = isAiConversation
    ? Math.max(1, AI_USER_MAX_INPUT_CHARS - 100)
    : MESSAGE_TEXT_COUNTER_FROM;

  // 没开对骂时：检测对方是不是在骂你 / 刷屏骂你，弹一句「要开启对骂功能吗？」。
  const aiRetortEnabled =
    (aiAutoSettings?.retort !== undefined && aiAutoSettings.retort !== "off") ||
    aiTakeoverUntil > Date.now();
  let aiRetortPrompt: { key: string; flood: boolean } | null = null;
  if (
    aiAvailable &&
    isDirect &&
    !isAiConversation &&
    !aiRetortEnabled &&
    !aiRetortConfirm &&
    conversation
  ) {
    const now = Date.now();
    const peerMessages = messages.filter(
      (message) =>
        message.senderId !== me.id && message.type === "text" && !message.recalledAt,
    );
    const lastPeerMessage = peerMessages.at(-1);
    if (lastPeerMessage) {
      const recent = peerMessages.filter((message) => now - message.createdAt < 10_000);
      const flood = recent.length >= 4 && recent.some((message) => isHostileText(message.content));
      // 只对「刚发生」的对骂弹提示，避免一打开老聊天就冒出来。
      const fresh = now - lastPeerMessage.createdAt < 5 * 60 * 1000;
      const hostile = isHostileText(lastPeerMessage.content) && fresh;
      if (hostile || flood) {
        const key = `${conversation.id}:${lastPeerMessage.id}:${flood ? "flood" : "hostile"}`;
        if (aiRetortPromptDismissed !== key) {
          aiRetortPrompt = { key, flood };
        }
      }
    }
  }
  // 单聊头部显示对方此刻的心情和配文；心情过期后钩子自己会让它消失。
  // 群聊 / 文件传输助手没有「对方心情」，传 null。
  const peerMood = useActiveMood(
    conversation?.kind === "direct" ? conversation.peer.mood : null,
  );
  const replyTargetName = replyTo
    ? replyTo.senderId === me.id
      ? "你"
      : isGroup
        ? conversation?.members?.find((member) => member.id === replyTo.senderId)?.name ??
          "群成员"
        : conversation?.peer.name ?? "对方"
    : "";
  // 菜单里用最新的消息快照（回应/收藏可能在菜单打开后变化）。
  const menuMessage = messageMenu
    ? messages.find((item) => item.id === messageMenu.message.id) ??
      messageMenu.message
    : null;

  useEffect(() => {
    setDraft("");
    setReplyTo(null);
    setEditTarget(null);
    setFireworksRun(0);
    setBirthdayRun(0);
    setEmojiOpen(false);
    setStudioOpen(false);
    setManagerOpen(false);
    setMenuOpen(false);
    setComposerSheetOpen(false);
    setNewMessages(0);
    setLightbox(null);
    setDraggingFiles(false);
    setSendingPhotos(false);
    setSendingFiles(false);
    setPendingPhotos((previous) => {
      for (const photo of previous) URL.revokeObjectURL(photo.previewUrl);
      return [];
    });
    pendingFilesRef.current = [];
    setPendingFiles([]);
  }, [conversation?.id]);

  // 对方发来的生日口令：会话当前打开就立刻播；如果是切到别的会话时收到的，
  // App 会把这条待播放口令传进来，用户点回这个会话时补播一次。
  useEffect(() => {
    if (!incomingBirthday) return;
    if (!conversation || incomingBirthday.conversationId !== conversation.id) return;
    if (handledIncomingBirthdayRef.current === incomingBirthday.messageId) return;
    handledIncomingBirthdayRef.current = incomingBirthday.messageId;
    setBirthdayPhrase(incomingBirthday.phrase);
    setBirthdayRun((run) => run + 1);
    onIncomingBirthdayDone?.(incomingBirthday.messageId);
  }, [incomingBirthday, conversation?.id, onIncomingBirthdayDone]);

  useEffect(() => {
    return () => {
      for (const photo of pendingPhotosRef.current) {
        URL.revokeObjectURL(photo.previewUrl);
      }
    };
  }, []);

  // 进聊天就预热热梗图库索引：用户打开表情搜索面板前，本地检索所需的
  // 索引已经在后台就位（后台请求，不阻塞聊天，失败也不影响任何功能）。
  useEffect(() => {
    primeStickerLibrary();
  }, []);

  // 切换会话时直接落到最新一条。
  useEffect(() => {
    const node = scrollRef.current;
    if (node) jumpToBottom(node);
    historyAnchor.current = null;
    lastScrollTop.current = 0;
    atBottomRef.current = true;
    prevFirstId.current = messages[0]?.id ?? "";
    prevLastId.current = messages.at(-1)?.id ?? "";
  }, [conversation?.id]);

  // 软键盘弹出、横竖屏切换时可视高度会变：原本在底部就重新贴回最新消息，
  // 正在往上翻聊天记录时不强行拉回，避免打断阅读。是否在底部看变化前的
  // atBottomRef，而不是变化后的距离（键盘一弹，距离会凭空多出键盘高度）。
  useLayoutEffect(() => {
    if (!atBottomRef.current) return;
    const node = scrollRef.current;
    if (!node) return;
    const frame = window.requestAnimationFrame(() => {
      node.scrollTop = node.scrollHeight;
      atBottomRef.current = true;
    });
    return () => window.cancelAnimationFrame(frame);
  }, [device.keyboardOpen, device.viewportHeight]);

  // 消息变化：插入更早的记录时保持视野不动；只有来了新消息才贴底。
  useLayoutEffect(() => {
    const node = scrollRef.current;
    if (!node) return;
    const anchor = historyAnchor.current;
    // 只要求「最早一条变了」：翻页的同时刚好来新消息时，也优先保住视野。
    const prepended =
      anchor !== null && firstMessageId !== prevFirstId.current;
    if (anchor && prepended) {
      // 关掉平滑滚动，否则补一页历史会从顶部慢慢滑回来。
      const behavior = node.style.scrollBehavior;
      node.style.scrollBehavior = "auto";
      node.scrollTop = node.scrollHeight - anchor.height + anchor.top;
      node.style.scrollBehavior = behavior;
    } else if (lastMessageId && lastMessageId !== prevLastId.current) {
      // 自己发的消息、或者本来就贴着底部时才自动落底；
      // 正在往上翻旧记录时来新消息，不要把人从历史里拽走。
      const ownMessage = messages.at(-1)?.senderId === me.id;
      const nearBottom =
        node.scrollHeight - node.scrollTop - node.clientHeight < 160;
      if (!prevLastId.current) {
        // 第一次拿到消息：直接落底，别让平滑滚动从顶部经过触发自动翻页。
        jumpToBottom(node);
      } else if (ownMessage || nearBottom) {
        node.scrollTop = node.scrollHeight;
        if (ownMessage) setNewMessages(0);
      } else {
        // D-02：用户正停在上翻的历史里，对方来了新消息——不把人拽回底部，
        // 只累计「N 条新消息 ↓」的数字，点浮标后再平滑滚到底。
        const previousIndex = prevLastId.current
          ? messages.findIndex((item) => item.id === prevLastId.current)
          : -1;
        if (previousIndex >= 0) {
          const incoming = messages
            .slice(previousIndex + 1)
            .filter(
              (item) =>
                item.senderId !== me.id &&
                item.type !== "system" &&
                item.type !== "call" &&
                !item.recalledAt,
            ).length;
          if (incoming > 0) setNewMessages((count) => count + incoming);
        }
      }
    }
    // 记下这一次操作之后用户所在的位置，下次键盘/旋转时用。
    atBottomRef.current =
      node.scrollHeight - node.scrollTop - node.clientHeight < 90;
    historyAnchor.current = null;
    prevFirstId.current = firstMessageId;
    prevLastId.current = lastMessageId;
  }, [firstMessageId, lastMessageId, messages.length]);

  /*
   * 从全局搜索跳到某条历史消息：等消息真正渲染出来后，把它滚到视野中央并高亮。
   *
   * 刻意放在上面两个滚动 effect 之后（且用 passive effect，晚于它们执行）：
   * 「切换会话落底 / 新消息贴底」负责把列表放到底部，这里再覆盖成目标消息，
   * 不然刚滚过去就被贴底逻辑拽回最新一条。
   * 消息可能还在 loading 或排版中，所以没找到节点时 50ms 重试，约 1s 后放弃
   * （不弹错误：可能是命中消息刚被对方撤回，属于正常竞态）。
   */
  useEffect(() => {
    if (!focusMessageId) return;
    let retryTimer = 0;
    let removeTimer = 0;
    let tries = 0;
    let target: HTMLElement | null = null;
    const clearHighlight = () => {
      target?.classList.remove("message-highlight");
      target = null;
    };
    const locate = () => {
      target = document.querySelector<HTMLElement>(
        `[data-message-id="${CSS.escape(focusMessageId)}"]`,
      );
      if (!target) {
        if (tries < 20) {
          tries += 1;
          retryTimer = window.setTimeout(locate, 50);
        } else {
          onFocusMessageDone?.();
        }
        return;
      }
      target.scrollIntoView({ block: "center" });
      target.classList.add("message-highlight");
      // 高亮动画本身 1.6s；2s 后移除并通知 App 清空 focusMessageId，
      // 免得用户以后正常打开这个会话时又高亮一次。
      removeTimer = window.setTimeout(() => {
        clearHighlight();
        onFocusMessageDone?.();
      }, 2000);
    };
    locate();
    return () => {
      window.clearTimeout(retryTimer);
      window.clearTimeout(removeTimer);
      clearHighlight();
    };
  }, [focusMessageId, onFocusMessageDone]);

  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.style.height = "auto";
    input.style.height = `${Math.min(input.scrollHeight, 168)}px`;
  }, [text]);

  useEffect(() => {
    // 只有桌面 popover 才需要「点外面关闭」；单栏的底部 Sheet 是 portal 到 body 的，
    // 用这条 mousedown 规则会把 Sheet 自己在 mousedown 就卸掉（click 永远到不了菜单项）。
    if (!menuOpen || singlePane) return;
    const close = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setMenuOpen(false);
      }
    };
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, [menuOpen, singlePane]);

  useEffect(() => {
    if (mediaRecorderRef.current?.state === "recording") {
      recordCancelled.current = true;
      mediaRecorderRef.current.stop();
    }
    recordStreamRef.current?.getTracks().forEach((track) => track.stop());
    recordStreamRef.current = null;
    if (recordTimer.current) window.clearInterval(recordTimer.current);
    recordTimer.current = null;
    setRecordMode(null);
    setRecordSeconds(0);
    setDictateBusy(false);
  }, [conversation?.id]);

  useEffect(() => {
    return () => {
      if (recordTimer.current) window.clearInterval(recordTimer.current);
      if (mediaRecorderRef.current?.state === "recording") {
        recordCancelled.current = true;
        mediaRecorderRef.current.stop();
      }
      recordStreamRef.current?.getTracks().forEach((track) => track.stop());
    };
  }, []);

  const refreshStickerData = useCallback(async () => {
    const [stickersResult, packsResult, settingsResult] = await Promise.allSettled(
      [fetchStickers(), fetchStickerPacks(), fetchStickerSettings()],
    );
    if (stickersResult.status === "fulfilled") {
      setCustomStickers(stickersResult.value);
    }
    if (packsResult.status === "fulfilled") {
      setCustomPacks(packsResult.value);
    }
    if (settingsResult.status === "fulfilled") {
      setStickerSettings(settingsResult.value);
    }
    const failure = [stickersResult, packsResult, settingsResult].find(
      (result) => result.status === "rejected",
    );
    if (failure && failure.status === "rejected") {
      onNotice(
        failure.reason instanceof Error
          ? failure.reason.message
          : "自定义表情加载失败",
      );
    }
  }, [onNotice]);

  useEffect(() => {
    void refreshStickerData();
  }, [refreshStickerData]);

  useEffect(() => {
    if (emojiOpen || managerOpen) void refreshStickerData();
  }, [emojiOpen, managerOpen, refreshStickerData]);

  // AI 是否可用：只问一次；没配密钥时服务端 503，页面里不出现任何 AI 入口。
  useEffect(() => {
    let alive = true;
    void fetchAiStatus().then((status) => {
      if (!alive) return;
      setAiAvailable(status.available);
      setAiConfig({
        own: status.own,
        sharedAvailable: status.sharedAvailable,
        available: status.available,
      });
    });
    return () => {
      alive = false;
    };
  }, []);

  // 切会话：退出多选，避免把上一个会话的消息带到新会话。
  useEffect(() => {
    setSelectMode(false);
    setSelectedIds(new Set());
    setForwardOpen(false);
  }, [conversation?.id]);

  // 消息更新（撤回 / 删除 / 清空）后，把已经不存在的选中项清掉。
  useEffect(() => {
    if (!selectMode) return;
    const alive = new Set(messages.map((message) => message.id));
    setSelectedIds((previous) => {
      let changed = false;
      const next = new Set<string>();
      for (const id of previous) {
        if (alive.has(id)) next.add(id);
        else changed = true;
      }
      return changed ? next : previous;
    });
  }, [messages, selectMode]);

  // 切会话：重置 AI 面板，并拉一次这个会话的自动回复设置 + 已代回消息 id。
  useEffect(() => {
    setAiComposeOpen(false);
    setAiUserApiOpen(false);
    setAiAutoOpen(false);
    setAiAutoSettings(null);
    setAiLeaveStatus(null);
    setAiReplyIds(new Set());
    if (!aiAvailable || !isDirect || isAiConversation || !aiConversationId) return;
    let alive = true;
    void fetchAiAutoReply(aiConversationId)
      .then((settings) => {
        if (!alive) return;
        setAiAutoSettings(settings);
        setAiLeaveStatus(settings.leaveStatus ?? null);
        setAiTakeoverUntil(settings.takeoverUntil ?? 0);
      })
      .catch(() => {});
    void fetchAiReplyIds(aiConversationId).then((ids) => {
      if (alive) setAiReplyIds(new Set(ids));
    });
    return () => {
      alive = false;
    };
  }, [aiAvailable, isDirect, isAiConversation, aiConversationId]);

  // 对骂静默自动关闭是服务端定时做的，不会主动推送；开着对骂时每分钟对一次设置，
  // 把「已自动关闭」收回来，并告诉用户一声。
  const retortWasOnRef = useRef(false);
  useEffect(() => {
    if (!aiAvailable || !isDirect || isAiConversation || !aiConversationId) return;
    const active =
      aiTakeoverUntil > Date.now() ||
      (aiAutoSettings?.retort !== undefined && aiAutoSettings.retort !== "off");
    retortWasOnRef.current = active;
    if (!active) return;
    const timer = window.setInterval(() => {
      void fetchAiAutoReply(aiConversationId)
        .then((settings) => {
          const stillOn =
            (settings.retort ?? "off") !== "off" ||
            (settings.takeoverUntil ?? 0) > Date.now();
          setAiAutoSettings(settings);
          setAiLeaveStatus(settings.leaveStatus ?? null);
          setAiTakeoverUntil(settings.takeoverUntil ?? 0);
          if (retortWasOnRef.current && !stillOn) {
            onNotice("对骂已自动关闭：对方已经停止对骂");
          }
          retortWasOnRef.current = stillOn;
        })
        .catch(() => {});
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [
    aiAvailable,
    isDirect,
    isAiConversation,
    aiConversationId,
    aiTakeoverUntil,
    aiAutoSettings?.retort,
    onNotice,
  ]);

  // 消息变化时补拉一次「AI 代回」id：AI 在服务端代回后，另一端会通过 WebSocket 收到消息。
  useEffect(() => {
    if (!aiAvailable || !isDirect || isAiConversation || !aiConversationId) return;
    const timer = window.setTimeout(() => {
      void fetchAiReplyIds(aiConversationId).then((ids) => setAiReplyIds(new Set(ids)));
    }, 400);
    return () => window.clearTimeout(timer);
  }, [aiAvailable, isDirect, isAiConversation, aiConversationId, lastMessageId]);

  /**
   * 打开消息菜单；只有自己发出的、还在 5 分钟窗口内的普通消息可撤回。
   *
   * 菜单是 fixed 层：普通态相对视口定位；iOS 弹键盘把可视视口下移、外壳被
   * translate 时，它跟着外壳走（包含块变成 .app-shell），坐标语义变成「可视
   * 视口坐标」。所以夹取要用 visualViewport 的真实可视尺寸，并且优先用消息行
   * 自身的 rect 做锚点——行 rect 与外壳 rect 都是布局视口坐标，相减得到的可视
   * 坐标不受 offsetTop 影响；指针坐标只在拿不到锚点时兜底。
   */
  const openMessageMenu = useCallback(
    (message: Message, x: number, y: number, anchor?: DOMRect | null) => {
      if (message.recalledAt) return;
      if (message.pending || message.failed) {
        onNotice("消息发送完成后才能操作");
        return;
      }
      // 菜单内容最少 3 项、最多 8 项 + 一排回应，先按最大高度收进视口。
      // 菜单宽高随 --ctl-scale 一起放大（见 controls-responsive.css），夹取要用
      // 同一个尺度：大屏上真实宽度会超过这里估的 224px，不换算的话右/下边会被
      // 顶出视口。
      const ctlScale = (() => {
        const value = Number.parseFloat(
          getComputedStyle(document.documentElement).getPropertyValue("--ctl-scale"),
        );
        return Number.isFinite(value) && value > 0 ? value : 1;
      })();
      const width = Math.ceil(224 * ctlScale);
      const height = Math.ceil(366 * ctlScale);
      const padding = 8;
      const visual = window.visualViewport;
      const viewportWidth = Math.round(visual?.width ?? window.innerWidth);
      const viewportHeight = Math.round(visual?.height ?? window.innerHeight);
      const shifted =
        document.documentElement.dataset.keyboard === "open" &&
        document.documentElement.dataset.viewportShift === "true";
      let baseX = x;
      let baseY = y;
      if (shifted && anchor) {
        const shellRect = document
          .querySelector(".app-shell")
          ?.getBoundingClientRect();
        if (shellRect) {
          baseX = anchor.left - shellRect.left;
          baseY = anchor.bottom - shellRect.top + 4;
        }
      }
      messageMenuOpenedAt.current = Date.now();
      setMessageMenu({
        message,
        x: Math.max(
          padding,
          Math.min(baseX, viewportWidth - width - padding),
        ),
        y: Math.max(
          padding,
          Math.min(baseY, viewportHeight - height - padding),
        ),
      });
    },
    [onNotice],
  );

  const recallSelectedMessage = useCallback(() => {
    if (!messageMenu) return;
    const selected = messageMenu;
    setMessageMenu(null);
    const latest =
      messages.find((item) => item.id === selected.message.id) ??
      selected.message;
    if (!canRecallMessage(latest, me.id)) {
      onNotice("发送超过 5 分钟的消息不能撤回");
      return;
    }
    onRecallMessage(latest);
  }, [me.id, messageMenu, messages, onNotice, onRecallMessage]);

  const closeMessageMenu = useCallback(() => setMessageMenu(null), []);

  const copyMessage = async (message: Message) => {
    const text =
      message.type === "text"
        ? message.content
        : message.type === "file"
          ? (() => {
              try {
                return String(
                  (JSON.parse(message.content) as { name?: unknown }).name ?? "",
                );
              } catch {
                return "";
              }
            })()
          : message.content;
    if (!text) {
      onNotice("这条消息没有可复制的文本");
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      onNotice("已复制");
    } catch {
      // 剪贴板不可用（非安全上下文/权限被拒）时用隐藏 textarea 兜底。
      const area = document.createElement("textarea");
      area.value = text;
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand("copy");
      area.remove();
      onNotice(ok ? "已复制" : "复制失败，请长按选择文本");
    }
  };

  const quoteMessage = (message: Message) => {
    setReplyTo(message);
    setMessageMenu(null);
    window.setTimeout(() => inputRef.current?.focus(), 0);
  };

  const reactToMessage = (message: Message, emoji: string) => {
    onReactMessage(message, emoji);
    setMessageMenu(null);
  };

  const favoriteMessage = (message: Message) => {
    onToggleFavorite(message);
    setMessageMenu(null);
  };

  const editMessage = (message: Message) => {
    setEditText(message.content);
    setEditTarget(message);
    setMessageMenu(null);
  };

  /**
   * 输入框为空时按 ↑ 编辑自己上一条文本消息（和终端 / 命令面板的习惯一致）。
   * 只找真正发出去的文本消息：撤回、发送中、失败、排队中的都跳过。
   */
  const findLastOwnTextMessage = (): Message | null => {
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      const message = messages[index];
      if (!message || message.senderId !== me.id) continue;
      if (message.type !== "text" || message.recalledAt) continue;
      if (message.pending || message.failed || message.queued) continue;
      return message;
    }
    return null;
  };

  const deleteForMe = async (message: Message) => {
    setMessageMenu(null);
    if (
      !(await confirm({
        title: "仅自己删除这条消息？",
        description: "只从你这边删除，对方仍然可以看到。",
        confirmText: "删除",
        danger: true,
      }))
    ) {
      return;
    }
    onDeleteForMe(message);
  };

  // ── 多选消息：批量转发 / 收藏 / 复制 / 删除 ─────────────────
  const selectableMessages = messages.filter(
    (message) =>
      message.type !== "system" &&
      message.type !== "call" &&
      // 拍一拍不是普通消息：不进多选（多选后不能转发 / 收藏 / 删除它）。
      message.type !== "poke" &&
      !message.recalledAt &&
      !message.pending &&
      !message.failed &&
      !message.queued,
  );
  const selectedMessages = messages.filter((message) => selectedIds.has(message.id));
  const allSelected =
    selectableMessages.length > 0 &&
    selectableMessages.every((message) => selectedIds.has(message.id));

  const enterSelectMode = (message?: Message) => {
    // AI 会话不支持多选（更多菜单 / 消息菜单里也不会出现入口）。
    if (isAiConversation) return;
    setSelectMode(true);
    setSelectedIds(message ? new Set([message.id]) : new Set());
    setMessageMenu(null);
    setMenuOpen(false);
  };

  const exitSelectMode = () => {
    setSelectMode(false);
    setSelectedIds(new Set());
    setForwardOpen(false);
    setRecordShareOpen(false);
  };

  const toggleSelected = (message: Message) => {
    setSelectedIds((previous) => {
      const next = new Set(previous);
      if (next.has(message.id)) next.delete(message.id);
      else if (next.size < MESSAGE_BATCH_MAX) next.add(message.id);
      return next;
    });
  };

  const toggleSelectAll = () => {
    setSelectedIds(
      allSelected ? new Set() : new Set(selectableMessages.map((message) => message.id)),
    );
  };

  const copySelected = async () => {
    const texts = selectedMessages
      .filter((message) => message.type === "text" && !message.recalledAt)
      .map((message) => message.content)
      .filter(Boolean);
    if (!texts.length) {
      onNotice("选中的消息里没有可复制的文本");
      return;
    }
    try {
      await navigator.clipboard.writeText(texts.join("\n"));
      onNotice(`已复制 ${texts.length} 条消息`);
    } catch {
      const area = document.createElement("textarea");
      area.value = texts.join("\n");
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand("copy");
      area.remove();
      onNotice(ok ? `已复制 ${texts.length} 条消息` : "复制失败，请长按选择文本");
    }
  };

  const favoriteSelected = () => {
    const pending = selectedMessages.filter((message) => !message.favorited);
    if (!pending.length) {
      onNotice("选中的消息都已收藏");
      return;
    }
    pending.slice(0, MESSAGE_BATCH_MAX).forEach((message) => onToggleFavorite(message));
    onNotice(`已收藏 ${Math.min(pending.length, MESSAGE_BATCH_MAX)} 条消息`);
  };

  const deleteSelected = async () => {
    if (!conversation || !selectedMessages.length) return;
    if (
      !(await confirm({
        title: `仅自己删除选中的 ${selectedMessages.length} 条消息？`,
        description: "只从你这边删除，对方仍然可以看到。",
        confirmText: "删除",
        danger: true,
      }))
    ) {
      return;
    }
    setSelectBusy(true);
    try {
      await onDeleteManyForMe(
        conversation.id,
        selectedMessages.map((message) => message.id),
      );
      exitSelectMode();
    } finally {
      setSelectBusy(false);
    }
  };

  const forwardableSelected = selectedMessages.filter((message) =>
    isForwardableMessageType(message.type),
  );

  const openForward = () => {
    if (!forwardableSelected.length) {
      onNotice("选中的消息里没有可转发的");
      return;
    }
    if (forwardableSelected.length < selectedMessages.length) {
      onNotice(`有 ${selectedMessages.length - forwardableSelected.length} 条不支持转发，已跳过`);
    }
    setForwardOpen(true);
  };

  const forwardSelected = async (targetConversationIds: string[]) => {
    if (!conversation) return;
    const ids = forwardableSelected.map((message) => message.id);
    if (!ids.length) {
      onNotice("选中的消息里没有可转发的");
      return;
    }
    setSelectBusy(true);
    try {
      await forwardMessages(conversation.id, ids, targetConversationIds);
      setForwardOpen(false);
      exitSelectMode();
      onNotice(`已转发 ${ids.length} 条消息到 ${targetConversationIds.length} 个会话`);
    } catch (error) {
      onNotice(error instanceof Error ? error.message : "转发失败");
    } finally {
      setSelectBusy(false);
    }
  };

  /** 转聊天记录：把多选消息合并成一条「聊天记录」卡片发出去。 */
  const openRecordShare = () => {
    if (!forwardableSelected.length) {
      onNotice("选中的消息里没有可转成聊天记录的");
      return;
    }
    if (forwardableSelected.length < selectedMessages.length) {
      onNotice(
        `有 ${selectedMessages.length - forwardableSelected.length} 条不支持转成聊天记录，已跳过`,
      );
    }
    setRecordShareOpen(true);
  };

  const shareAsChatRecord = async (targetConversationIds: string[]) => {
    if (!conversation) return;
    const ids = forwardableSelected.map((message) => message.id);
    if (!ids.length) {
      onNotice("选中的消息里没有可转成聊天记录的");
      return;
    }
    setSelectBusy(true);
    try {
      await forwardChatRecord(conversation.id, ids, targetConversationIds);
      setRecordShareOpen(false);
      exitSelectMode();
      onNotice(
        `已把 ${ids.length} 条消息转成聊天记录，发到 ${targetConversationIds.length} 个会话`,
      );
    } catch (error) {
      onNotice(error instanceof Error ? error.message : "转聊天记录失败");
    } finally {
      setSelectBusy(false);
    }
  };

  /** 点击引用条：滚到原消息并短暂高亮；没加载出来就提示先往上翻。 */
  const jumpToMessage = (messageId: string) => {
    const node = document.querySelector<HTMLElement>(
      `[data-message-id="${CSS.escape(messageId)}"]`,
    );
    if (!node) {
      onNotice("这条消息还没有加载出来，往上翻一下聊天记录再试");
      return;
    }
    node.scrollIntoView({ block: "center", behavior: "smooth" });
    node.classList.add("message-highlight");
    window.setTimeout(() => node.classList.remove("message-highlight"), 1600);
  };

  // 点空白处、滚动、切换会话或按 Esc 时关闭消息菜单。
  useEffect(() => {
    if (!messageMenu) return;
    const close = (event: MouseEvent | TouchEvent) => {
      if (
        messageMenuRef.current &&
        !messageMenuRef.current.contains(event.target as Node)
      ) {
        setMessageMenu(null);
      }
    };
    const onScroll = () => {
      // 打开菜单的那一次点击可能带出延迟到达的滚动事件（例如 Playwright
      // 或浏览器把气泡滚进视口），短暂忽略，避免菜单刚出现就消失。
      if (Date.now() - messageMenuOpenedAt.current < 350) return;
      setMessageMenu(null);
    };
    // 长按打开菜单后，手指抬起时浏览器还会补一次 pointerup/mousedown/click，
    // 落点正好是刚出现在手指下的菜单项——实测会误触「撤回 / 仅自己删除 / 加入黑名单」
    // 这类危险操作（菜单闪现后立即消失也是这个原因）。这里用「手势感知」拦截：
    // 菜单打开后如果还没有新的 pointerdown（即这次按下仍属于长按本身），
    // 把这批合成事件全部吞掉；用户真正去点菜单项时会有新的 pointerdown，之后放行。
    let realPressAfterOpen = false;
    const markRealPress = () => {
      realPressAfterOpen = true;
    };
    const swallowSyntheticPress = (event: MouseEvent | TouchEvent) => {
      if (realPressAfterOpen) return;
      event.preventDefault();
      event.stopPropagation();
    };
    window.addEventListener("mousedown", close, true);
    window.addEventListener("touchstart", close, true);
    window.addEventListener("pointerdown", markRealPress, true);
    window.addEventListener("pointerup", swallowSyntheticPress, true);
    window.addEventListener("mousedown", swallowSyntheticPress, true);
    window.addEventListener("mouseup", swallowSyntheticPress, true);
    window.addEventListener("click", swallowSyntheticPress, true);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("mousedown", close, true);
      window.removeEventListener("touchstart", close, true);
      window.removeEventListener("pointerdown", markRealPress, true);
      window.removeEventListener("pointerup", swallowSyntheticPress, true);
      window.removeEventListener("mousedown", swallowSyntheticPress, true);
      window.removeEventListener("mouseup", swallowSyntheticPress, true);
      window.removeEventListener("click", swallowSyntheticPress, true);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onScroll);
    };
  }, [messageMenu]);

  // 菜单打开期间消息被撤回或会话切换时，直接收起，避免操作到旧快照。
  useEffect(() => {
    if (!messageMenu) return;
    if (messageMenu.message.conversationId !== conversation?.id) {
      setMessageMenu(null);
    }
  }, [conversation?.id, messageMenu]);

  /**
   * ChatView 内部的 Esc 优先级（只处理一层）：
   * 消息菜单 → 头部「更多」菜单 → 编辑 → 回复 → 表情面板。
   * 上方已经有弹窗 / 图片预览 / 文件预览 / 搜索面板时，交给它们自己处理，
   * 避免「一次 Esc 关两层」（例如引用状态下打开帮助，Esc 只应关帮助）。
   * 回复 / 编辑 / 表情面板同时通过 composer-wrap 的 data-composer-active 让 App 的全局 Esc 让步。
   */
  const hasOverlayAboveChat = () =>
    Boolean(
      document.querySelector(
        '.modal-overlay, .photo-lightbox, .file-preview, .avatar-preview, [data-testid="search-palette"]',
      ),
    );

  useEffect(() => {
    if (
      !messageMenu &&
      !menuOpen &&
      !editTarget &&
      !replyTo &&
      !emojiOpen &&
      !selectMode
    ) {
      return;
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || isComposingEvent(event)) return;
      if (hasOverlayAboveChat()) return;
      if (selectMode) {
        event.preventDefault();
        exitSelectMode();
        return;
      }
      if (messageMenu) {
        event.preventDefault();
        setMessageMenu(null);
        return;
      }
      if (menuOpen) {
        event.preventDefault();
        setMenuOpen(false);
        return;
      }
      if (editTarget) {
        event.preventDefault();
        setEditTarget(null);
        return;
      }
      if (replyTo) {
        event.preventDefault();
        setReplyTo(null);
        return;
      }
      if (emojiOpen) {
        event.preventDefault();
        setEmojiOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [messageMenu, menuOpen, editTarget, replyTo, emojiOpen, selectMode]);

  /**
   * 窗口级兜底：含文件的拖放只要不在聊天面板内，一律阻止默认行为，
   * 否则浏览器会直接打开拖进来的文件（页面跳走 / 下载）。
   */
  useEffect(() => {
    // 这里拿的是原生 DOM 事件（不是 React 的 DragEvent），只用到 dataTransfer/target。
    const guard = (event: Event) => {
      const native = event as Event & {
        dataTransfer?: DataTransfer | null;
        target: EventTarget | null;
      };
      if (!dataTransferHasFiles(native.dataTransfer ?? null)) return;
      const root = chatRef.current;
      if (root && native.target instanceof Node && root.contains(native.target)) {
        return;
      }
      event.preventDefault();
    };
    window.addEventListener("dragover", guard, false);
    window.addEventListener("drop", guard, false);
    return () => {
      window.removeEventListener("dragover", guard, false);
      window.removeEventListener("drop", guard, false);
    };
  }, []);

  // 发送中每秒刷新一次「已用 N 秒」，让用户知道请求还在走。
  useEffect(() => {
    if (!sendingPhotos && !sendingFiles) {
      setSendElapsedSeconds(0);
      return;
    }
    const startedAt = Date.now();
    setSendElapsedSeconds(0);
    const timer = window.setInterval(() => {
      setSendElapsedSeconds(Math.max(1, Math.round((Date.now() - startedAt) / 1000)));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [sendingPhotos, sendingFiles]);

  // 桌面宠物「小泡泡」的「帮我回复」：把 AI 候选填进输入框（只填不发，用户还能改）。
  // 走全局事件而不是 props 直连：草稿一直是 ChatView 的内部 state（draftRef），
  // 从 App 传受控值会多一层，且容易和听写 / 表情 / 引用回复抢值。
  useEffect(() => {
    const onPetFill = (event: Event) => {
      const detail = (event as CustomEvent<{ text?: string }>).detail;
      const text = typeof detail?.text === "string" ? detail.text.trim() : "";
      if (!text) return;
      // 和用户手输同一套截断规则，不绕过输入上限。
      setDraft(truncateMessageText(text, inputLimit));
      onTyping(false);
      window.requestAnimationFrame(() => {
        const input = inputRef.current;
        if (!input) return;
        input.focus();
        const end = input.value.length;
        input.setSelectionRange(end, end);
      });
    };
    window.addEventListener("paopao:pet-fill-draft", onPetFill);
    return () => window.removeEventListener("paopao:pet-fill-draft", onPetFill);
    // setDraft 每次渲染重建但它只写 ref + setText，闭包安全；依赖只放输入上限，
    // 避免每敲一个字都重绑一次全局监听。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inputLimit, onTyping]);

  /** 发送中主动取消：中止在途上传，失败的条目留在待发送区可重试。 */
  const cancelDraftSend = () => {
    const controller = cancelSendRef.current;
    if (!controller || controller.signal.aborted) return;
    setCancellingSend(true);
    controller.abort();
  };

  if (!conversation) {
    return (
      <main className="chat empty-chat" data-testid="chat-empty">
        <div className="empty-chat-inner">
          <div className="empty-illustration" aria-hidden="true">
            <span className="orb one" />
            <span className="orb two" />
            <span className="empty-mark">
              <Icon name="heart" size={26} />
            </span>
          </div>
          <span className="eyebrow">A ROOM FOR TWO</span>
          <h2>选一个人，开始聊天</h2>
          <p>
            正常模式不显示已读，熟人聊天更自在。
            <br />
            绑定关系之后（情侣 / 兄弟 / 闺蜜 / 家人），已读只在你们之间可见。
          </p>
          <button
            className="primary-btn empty-join-btn"
            onClick={onJoinGroup}
            type="button"
          >
            <Icon name="users" size={16} />
            加入群聊 / 多人测试
          </button>
          <div className="empty-hints">
            <span>
              <Icon name="checks" size={15} /> 双向已读
            </span>
            <span>
              <Icon name="lock" size={15} /> 可随时关闭
            </span>
            <span>
              <Icon name="users" size={15} /> 群聊
            </span>
          </div>
        </div>
      </main>
    );
  }

  // 关系模式（情侣 / 兄弟 / 闺蜜 / 家人 + 用户自建）的文案与配色都从共享定义里取：
  // conversation.couple 沿用旧字段名，实际存的是任意模式的一段关系；自建关系带
  // custom 快照，relationshipDefinitionOf 会按快照造完整定义。
  const relationship = conversation.couple;
  const relationshipDef = relationshipDefinitionOf(relationship);
  const relationshipThemeDef = relationshipTheme(
    relationshipDef,
    relationship.theme,
  );
  // 自建关系没有 registry 里的 CSS 色表，主色由行内变量注入；内置模式不写行内
  // 变量，让 relationship.css 的 12 套选择器继续生效。
  const customRelationshipStyle = relationship.custom
    ? ({
        "--accent": relationshipThemeDef.color,
        "--accent-2": relationshipThemeDef.accent2,
      } as CSSProperties)
    : undefined;

  const readReceiptsVisible =
    !isGroup &&
    conversation.isPartner &&
    conversation.couple.active &&
    Boolean(conversation.couple.readReceipts);

  let lastOwnIndex = -1;
  messages.forEach((message, index) => {
    if (
      message.senderId === me.id &&
      !message.recalledAt &&
      (message.type === "text" ||
        message.type === "image" ||
        message.type === "voice" ||
        message.type === "file" ||
        message.type === "sticker" ||
        message.type === "chat_record")
    ) {
      lastOwnIndex = index;
    }
  });

  let currentDay = "";
  // 顺手版：微信式时间分隔——同一天里消息间隔 ≥5 分钟时插一条居中时间。
  let lastMessageTs = 0;

  const statusFor = (message: Message, index: number): string | null => {
    if (message.senderId !== me.id) return null;
    if (message.recalledAt) return null;
    // 2026-11-13（D-01）：「发送中 / 等待网络」不再走 .message-status —— 桌面规则
    // 会把非 .read 的状态整行隐藏，改由 MessageBubble 里单独的 .message-delivery 渲染。
    if (message.pending || message.queued) return null;
    // 失败文案同样不走 .message-status，由下面的 .message-failed-actions 固定显示。
    if (message.failed) return null;
    if (index !== lastOwnIndex) return null;
    if (!readReceiptsVisible) return null;
    return conversation.peerReadSeq >= message.seq ? "已读" : "未读";
  };

  /**
   * 输入框按码点截断到 MESSAGE_TEXT_MAX（和服务端同一个常量）。
   * 超出部分直接丢弃；提示做 2.5 秒节流，粘一大段时不会连弹。
   */
  const clampDraft = (value: string): string => {
    const next = truncateMessageText(value, inputLimit);
    if (next === value) return next;
    const now = Date.now();
    if (now - textLimitNoticeAt.current > 2500) {
      textLimitNoticeAt.current = now;
      onNotice(`单条消息最多 ${inputLimit} 字`);
    }
    return next;
  };

  /** 保存这个单聊的 AI 自动回复设置；保存成功后就地更新状态条。 */
  const persistAiAutoReply = (patch: {
    enabled: boolean;
    tone?: AiAutoReplySettings["tone"];
    fallback?: AiAutoReplySettings["fallback"];
    retort?: AiAutoReplySettings["retort"];
    provoke?: boolean;
    leaveStatusText?: string;
  }) => {
    setAiAutoSaving(true);
    const body: Parameters<typeof saveAiAutoReply>[1] = {
      enabled: patch.enabled,
      tone: patch.tone ?? aiAutoSettings?.tone ?? "self",
      fallback: patch.fallback ?? aiAutoSettings?.fallback ?? "none",
      retort: patch.retort ?? aiAutoSettings?.retort ?? "off",
      provoke: patch.provoke ?? aiAutoSettings?.provoke ?? false,
    };
    // 「关掉自动回复」时不要顺带把离开状态清掉。
    if (patch.leaveStatusText !== undefined) body.leaveStatusText = patch.leaveStatusText;
    void saveAiAutoReply(conversation.id, body)
      .then((settings) => {
        setAiAutoSettings(settings);
        setAiLeaveStatus(settings.leaveStatus ?? null);
        setAiTakeoverUntil(settings.takeoverUntil ?? 0);
        setAiAutoOpen(false);
        onNotice(settings.enabled ? "AI 自动回复已开启" : "AI 自动回复已关闭");
      })
      .catch((error) => {
        onNotice(error instanceof Error ? error.message : "保存失败，稍后再试");
      })
      .finally(() => setAiAutoSaving(false));
  };

  /** 接入 / 修改「我的 API」：保存后立刻刷新入口是否可见。 */
  const saveMyAiConfig = async (input: {
    apiKey: string;
    baseUrl: string;
    model: string;
  }) => {
    const next = await saveAiConfig(input);
    setAiConfig(next);
    setAiAvailable(next.available);
  };

  const clearMyAiConfig = async () => {
    const next = await clearAiConfig();
    setAiConfig(next);
    setAiAvailable(next.available);
  };

  /**
   * AI 助手弹窗「保存」：写同一份 ai_user_config，成功后刷新 AI 助手状态
   * （头部额度倍率与「自带 API」chip 立即变），再给一句明确的 toast。
   */
  const saveAiUserApiConfig = async (input: {
    apiKey: string;
    baseUrl: string;
    model: string;
  }) => {
    await saveMyAiConfig(input);
    await onRefreshAiUserStatus?.();
    onNotice("已接入你的 API，AI 助手额度翻倍");
  };

  /** AI 助手弹窗「改用平台额度」：清除配置并刷新额度 / byok 标记。 */
  const clearAiUserApiConfig = async () => {
    await clearMyAiConfig();
    await onRefreshAiUserStatus?.();
    onNotice("已改用平台默认额度");
  };

  /**
   * 本地小模型：服务端只登记 enabled + model（地址 / Key 已由弹窗写进 localStorage）。
   * 保存后刷新 AI 助手状态，头部 chip 与额度倍率立即更新。
   */
  const saveAiUserLocalModeConfig = async (model: string) => {
    await saveAiUserLocalMode({ enabled: true, model });
    await onRefreshAiUserStatus?.();
    onNotice("已启用本地小模型，额度翻倍");
  };

  /** 停用本地小模型：服务端 enabled=false，本机 localStorage 由弹窗清除。 */
  const clearAiUserLocalModeConfig = async () => {
    await saveAiUserLocalMode({ enabled: false });
    await onRefreshAiUserStatus?.();
    onNotice("已停用本地小模型");
  };

  /** 一键接管回骂：接下来 30 分钟对方一骂就自动回击，并顺手回击最近一条。 */
  const startAiTakeover = () => {
    if (!conversation) return;
    beginAiTakeover(conversation.id, 30)
      .then(({ takeoverUntil }) => {
        setAiTakeoverUntil(takeoverUntil);
        onNotice("AI 已接管回骂 30 分钟：对方再骂会自动回击，刚才那条也替你回了");
      })
      .catch((error) =>
        onNotice(error instanceof Error ? error.message : "接管失败，稍后再试"),
      );
  };

  const stopAiTakeover = () => {
    if (!conversation) return;
    endAiTakeover(conversation.id)
      .then(() => {
        setAiTakeoverUntil(0);
        onNotice("已结束 AI 接管回骂");
      })
      .catch((error) =>
        onNotice(error instanceof Error ? error.message : "结束接管失败"),
      );
  };

  /** 确认开启对骂：按来源分别处理（设置保存 / 检测提示 / 接管确认）。 */
  const handleAiRetortConfirm = (level: AutoReplyRetort) => {
    if (!conversation || !aiRetortConfirm) return;
    const mode = aiRetortConfirm.mode;
    const pending = aiRetortConfirm.pending;
    setAiRetortConfirm(null);
    if (mode === "settings" && pending) {
      persistAiAutoReply({ ...pending, enabled: true, retort: level });
      return;
    }
    if (mode === "takeover") {
      startAiTakeover();
      return;
    }
    // 检测到被骂：开启该档 + 接管 30 分钟，并立刻回击刚才那条。
    setAiAutoSaving(true);
    saveAiAutoReply(conversation.id, {
      enabled: true,
      tone: aiAutoSettings?.tone ?? "self",
      fallback: aiAutoSettings?.fallback ?? "none",
      retort: level,
      provoke: aiAutoSettings?.provoke ?? false,
    })
      .then((settings) => {
        setAiAutoSettings(settings);
        setAiLeaveStatus(settings.leaveStatus ?? null);
        return beginAiTakeover(conversation.id, 30);
      })
      .then(({ takeoverUntil }) => {
        setAiTakeoverUntil(takeoverUntil);
        onNotice("对骂已开启：AI 接管 30 分钟，刚才那条已替你回击");
      })
      .catch((error) =>
        onNotice(error instanceof Error ? error.message : "开启失败，稍后再试"),
      )
      .finally(() => setAiAutoSaving(false));
  };

  /** 「⋯ → AI 接管回骂」：先确认再接管。 */
  const requestAiTakeover = () => {
    if (aiTakeoverUntil > Date.now()) {
      stopAiTakeover();
      return;
    }
    setAiRetortConfirm({ mode: "takeover" });
  };

  const send = () => {
    const content = text.trim();
    if (!content || uploading || recording) return;
    if (aiQuotaExhausted) return;
    // 正常路径下输入框已经截断；输入法拼写中若短暂超限，这里兜一层底，不发送。
    if (countMessageChars(content) > inputLimit) {
      onNotice(`单条消息最多 ${inputLimit} 字`);
      return;
    }
    onSend(content, replyTo);
    // 「小氧惢生日快乐」本话：生日蛋糕 + 环绕烟花的大演出（独占，不再叠普通烟花）。
    // 其他带「烟花 / 生日 / 庆祝」等关键词的消息仍然走下面那套轻量烟花。
    // 被对方拉黑时这条只会变成本地失败气泡，没有真正发出去，两种特效都不触发。
    if (!peerBlockedMe) {
      const birthdayText = birthdayCakePhrase(content);
      if (birthdayText) {
        setBirthdayPhrase(birthdayText);
        setBirthdayRun((run) => run + 1);
      } else if (shouldLaunchFireworks(content)) {
        setFireworksRun((run) => run + 1);
      }
      // 隐藏彩蛋：💣/💩/💩→💣/🎉/❤️（与烟花互相独立，同一条消息最多命中一个体系）。
      const comic = detectComicEffect(content);
      if (comic) triggerComic(comic);
    }
    setReplyTo(null);
    setDraft("");
    setEmojiOpen(false);
    onTyping(false);
    inputRef.current?.focus();
  };

  const handleChange = (value: string) => {
    // 拼写中的候选词先原样收下，compositionend 时再截断，避免输入法被打断。
    setDraft(composingRef.current ? value : clampDraft(value));
    onTyping(true);
    if (typingTimer.current) window.clearTimeout(typingTimer.current);
    typingTimer.current = window.setTimeout(() => onTyping(false), 1400);
  };

  const addEmoji = (emoji: string) => {
    setDraft(clampDraft(`${draftRef.current}${emoji}`));
    inputRef.current?.focus();
  };

  /** 「互动」分类多选 / 全选后一键发送：选中的 emoji 合成一条消息直接发出（会触发彩蛋）。 */
  const sendEmojiBurst = (text: string) => {
    const content = text.trim();
    if (!content) return;
    if (peerBlockedMe) {
      onNotice(peerBlockedNotice);
      return;
    }
    onSend(content, replyTo);
    const comic = detectComicEffect(content);
    if (comic) triggerComic(comic);
    setReplyTo(null);
    setDraft("");
    setEmojiOpen(false);
    onTyping(false);
    inputRef.current?.focus();
  };

  /** 把听写结果追加进输入框：保留已有文字，必要时补一个空格。 */
  const appendDictation = (spoken: string | null) => {
    const piece = (spoken ?? "").trim();
    if (!piece) return;
    const current = draftRef.current;
    const merged = !current
      ? piece
      : /\s$/.test(current)
        ? `${current}${piece}`
        : `${current} ${piece}`;
    setDraft(clampDraft(merged));
    window.requestAnimationFrame(() => {
      const input = inputRef.current;
      if (!input) return;
      input.focus();
      const end = input.value.length;
      input.setSelectionRange(end, end);
    });
  };

  /**
   * 点 AI 命令 chip：只把示例填进输入框，不自动发送（避免误消耗额度）。
   * `/搜索 关键词` 这类需要补参数的命令只填 `/搜索 `，光标停在末尾等用户输入。
   */
  const fillAiCommand = (command: AiUserCommand) => {
    if (aiQuotaExhausted) {
      onNotice("今日 AI 额度已用完，明天 0 点重置");
      return;
    }
    const value = command.needsArg
      ? `${command.example.split(" ")[0]} `
      : command.example;
    setDraft(clampDraft(value));
    window.requestAnimationFrame(() => {
      const input = inputRef.current;
      if (!input) return;
      input.focus();
      const end = input.value.length;
      input.setSelectionRange(end, end);
    });
  };

  /** 把新照片放进输入框上方的待发送区；此时不上传、不发送。 */
  const stagePhotos = (
    files: File[],
    fromPicker = false,
    options: { quiet?: boolean } = {},
  ) => {
    if (sendingPhotos || sendingFiles) {
      onNotice("文件正在发送，请稍候再添加");
      return;
    }
    const current = pendingPhotosRef.current;
    const room = Math.max(0, MAX_PHOTOS_PER_SEND - current.length);
    if (room === 0) {
      onNotice(`一次最多添加 ${MAX_PHOTOS_PER_SEND} 张照片`);
      return;
    }
    const accepted: PendingPhoto[] = [];
    let skipped = 0;
    let overflow = 0;
    for (const file of files) {
      if (!isPhotoFile(file)) {
        skipped += 1;
        continue;
      }
      if (file.size > MAX_PHOTO_SIZE) {
        onNotice(
          fromPicker
            ? "图片不能超过 20MB"
            : `「${file.name || "照片"}」超过 20MB，已跳过`,
        );
        continue;
      }
      if (accepted.length >= room) {
        overflow += 1;
        continue;
      }
      accepted.push({
        id: `photo-${Date.now()}-${Math.random().toString(16).slice(2)}`,
        file,
        previewUrl: URL.createObjectURL(file),
        name: file.name || `照片 ${current.length + accepted.length + 1}`,
        size: file.size,
        status: "preparing",
      });
    }
    if (!accepted.length) {
      // 混合拖拽时其它文件由 stageFiles 负责提示，别让「没有照片」把提示冲掉。
      if (!options.quiet) {
        onNotice(
          fromPicker ? "请选择 JPG/PNG/WebP/GIF 图片" : "没有可添加的照片",
        );
      }
      return;
    }
    if (overflow > 0) onNotice(`一次最多添加 ${MAX_PHOTOS_PER_SEND} 张照片`);

    const next = [...current, ...accepted];
    pendingPhotosRef.current = next;
    setPendingPhotos(next);

    // 用户看预览、决定要不要发的时候，先在后台把尺寸和压缩处理好；
    // 确认后上传阶段就不用再等图片解码了。
    let queueIndex = 0;
    for (const photo of accepted) {
      const queue = queueIndex % prepareQueues.current.length;
      queueIndex += 1;
      const task = prepareQueues.current[queue].then(async () => {
        try {
          const prepared = await prepareImage(photo.file);
          setPendingPhotos((previous) =>
            previous.map((item) =>
              item.id === photo.id
                ? {
                    ...item,
                    status: "ready",
                    prepared: {
                      file: prepared.file,
                      width: prepared.width,
                      height: prepared.height,
                    },
                  }
                : item,
            ),
          );
        } catch (error) {
          setPendingPhotos((previous) =>
            previous.map((item) =>
              item.id === photo.id
                ? {
                    ...item,
                    status: "error",
                    error:
                      error instanceof Error
                        ? error.message
                        : "无法读取这张图片",
                  }
                : item,
            ),
          );
        }
      });
      prepareQueues.current[queue] = task.catch(() => undefined);
    }
  };

  const removePendingPhoto = (id: string) => {
    if (sendingPhotos || sendingFiles) return;
    setPendingPhotos((previous) => {
      const target = previous.find((photo) => photo.id === id);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return previous.filter((photo) => photo.id !== id);
    });
  };

  const removePendingFile = (id: string) => {
    if (sendingPhotos || sendingFiles) return;
    setPendingFiles((previous) => {
      const next = previous.filter((file) => file.id !== id);
      pendingFilesRef.current = next;
      return next;
    });
  };

  const clearPendingDraft = () => {
    if (sendingPhotos || sendingFiles) return;
    setPendingPhotos((previous) => {
      for (const photo of previous) URL.revokeObjectURL(photo.previewUrl);
      return [];
    });
    pendingFilesRef.current = [];
    setPendingFiles([]);
  };

  /**
   * 把拖进聊天区的普通文件放进待发送区：只做本地校验，不上传。
   *
   * **没有扩展名白名单**：任何格式都能进待发送区（含 exe / msi / dmg / pkg / bat /
   * ps1 等可执行文件和安装包）。可执行文件只额外给一句来源提示，不拦。
   */
  const stageFiles = (files: File[]) => {
    if (sendingPhotos || sendingFiles) {
      onNotice("文件正在发送，请稍候再添加");
      return;
    }
    if (!files.length) return;
    const room = Math.max(
      0,
      MAX_FILES_PER_PICK - pendingFilesRef.current.length,
    );
    const accepted: PendingFile[] = [];
    let overflow = 0;
    let skipped = 0;
    let executableCount = 0;
    let firstReason = "";
    const skip = (reason: string) => {
      skipped += 1;
      if (!firstReason) firstReason = reason;
    };
    for (const file of files) {
      if (file.size === 0) {
        skip("空文件不能发送");
        continue;
      }
      // 文件传输助手不设单文件上限（只受服务器磁盘空间约束）；普通会话仍是 200MB。
      if (!isAssistant && file.size > MAX_FILE_BYTES) {
        skip(`文件不能超过 ${MAX_FILE_SIZE_LABEL}`);
        continue;
      }
      if (accepted.length >= room) {
        overflow += 1;
        continue;
      }
      if (isExecutableFileExtension(fileExtension(file.name))) {
        executableCount += 1;
      }
      accepted.push({
        id: `file-${Date.now()}-${Math.random().toString(16).slice(2)}`,
        file,
        name: file.name || "文件",
        size: file.size,
        status: "ready",
      });
    }
    if (!accepted.length) {
      if (overflow > 0) {
        onNotice(`一次最多添加 ${MAX_FILES_PER_PICK} 个文件`);
      } else {
        onNotice(firstReason || "没有可添加的文件");
      }
      return;
    }
    setPendingFiles((previous) => {
      const next = [...previous, ...accepted];
      pendingFilesRef.current = next;
      return next;
    });
    const notes: string[] = [];
    const totalSkipped = skipped + overflow;
    if (totalSkipped > 0) {
      const detail =
        overflow > 0 ? `一次最多 ${MAX_FILES_PER_PICK} 个` : firstReason;
      notes.push(
        `已添加 ${accepted.length} 个文件，${totalSkipped} 个被跳过（${detail}）`,
      );
    }
    if (executableCount > 0) notes.push(EXECUTABLE_FILE_WARNING);
    if (notes.length) onNotice(notes.join(" · "));
  };

  const pickImage = (file: File | undefined) => {
    if (peerBlockedMe) {
      onNotice(peerBlockedNotice);
      return;
    }
    if (imageInputRef.current) imageInputRef.current.value = "";
    if (file) stagePhotos([file], true);
  };

  const confirmDraftSend = async () => {
    // 被对方拉黑：待发送区里可能还留着拉黑前添加的照片 / 文件，这里同样拦住。
    if (peerBlockedMe) {
      onNotice(peerBlockedNotice);
      return;
    }
    if (sendingPhotos || sendingFiles) return;
    if (pendingPhotos.some((photo) => photo.status === "preparing")) {
      onNotice("照片还在处理中，请稍候");
      return;
    }
    const ready = pendingPhotos.filter((photo) => photo.prepared);
    const filesToSend = pendingFiles;
    if (!ready.length && !filesToSend.length) {
      onNotice("没有可发送的文件");
      return;
    }
    const outgoing: OutgoingPhoto[] = ready.map((photo) => ({
      id: photo.id,
      file: photo.prepared!.file,
      width: photo.prepared!.width,
      height: photo.prepared!.height,
    }));
    const outgoingFiles: OutgoingFile[] = filesToSend.map((file) => ({
      id: file.id,
      file: file.file,
      name: file.name,
    }));
    const totalBytes =
      outgoing.reduce((sum, photo) => sum + photo.file.size, 0) +
      outgoingFiles.reduce((sum, file) => sum + file.file.size, 0);
    // 网络抖动时上传可能拖很久：先记下进度和取消句柄，用户随时能中止这一批。
    const controller = new AbortController();
    cancelSendRef.current = controller;
    setCancellingSend(false);
    setSendProgress({ loaded: 0, total: totalBytes });
    const batchOptions: BatchSendOptions = {
      signal: controller.signal,
      onProgress: (progress) => setSendProgress({ ...progress }),
    };
    if (outgoing.length) setSendingPhotos(true);
    if (outgoingFiles.length) setSendingFiles(true);
    setUploading(true);
    try {
      // 先照片、后文件：两类各自保持用户添加顺序，整批结束后才放开按钮。
      if (outgoing.length) {
        try {
          const result = await onSendPhotoBatch(outgoing, batchOptions);
          const sent = new Set(result.sent);
          const failed = new Map(
            result.failed.map((item) => [item.id, item.message]),
          );
          setPendingPhotos((previous) => {
            const kept: PendingPhoto[] = [];
            for (const photo of previous) {
              if (sent.has(photo.id)) {
                URL.revokeObjectURL(photo.previewUrl);
                continue;
              }
              const message = failed.get(photo.id);
              if (message && !controller.signal.aborted) {
                kept.push({ ...photo, status: "error", error: message });
              } else {
                // 取消后不标红：照片还在待发送区，点确认就能重发。
                kept.push({ ...photo, status: "ready", error: undefined });
              }
            }
            pendingPhotosRef.current = kept;
            return kept;
          });
          if (result.failed.length && !controller.signal.aborted) {
            onNotice(
              `有 ${result.failed.length} 张照片发送失败：${result.failed[0].message}`,
            );
          }
        } catch (error) {
          onNotice(error instanceof Error ? error.message : "照片发送失败");
        }
      }
      if (outgoingFiles.length) {
        try {
          const result = await onSendFileBatch(outgoingFiles, batchOptions);
          const sent = new Set(result.sent);
          const failed = new Map(
            result.failed.map((item) => [item.id, item.message]),
          );
          setPendingFiles((previous) => {
            const kept: PendingFile[] = [];
            for (const file of previous) {
              if (sent.has(file.id)) continue;
              const message = failed.get(file.id);
              if (message && !controller.signal.aborted) {
                kept.push({ ...file, status: "error", error: message });
              } else {
                kept.push({ ...file, status: "ready", error: undefined });
              }
            }
            pendingFilesRef.current = kept;
            return kept;
          });
          if (result.failed.length && !controller.signal.aborted) {
            onNotice(
              `有 ${result.failed.length} 个文件发送失败：${result.failed[0].message}`,
            );
          }
        } catch (error) {
          onNotice(error instanceof Error ? error.message : "文件发送失败");
        }
      }
      if (controller.signal.aborted) {
        onNotice("已取消发送，可以重新点发送");
      }
    } finally {
      if (cancelSendRef.current === controller) cancelSendRef.current = null;
      setCancellingSend(false);
      setSendProgress(null);
      setSendingPhotos(false);
      setSendingFiles(false);
      setUploading(false);
      if (imageInputRef.current) imageInputRef.current.value = "";
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const handleFileDragEnter = (event: DragEvent<HTMLElement>) => {
    if (!dataTransferHasFiles(event.dataTransfer)) return;
    // 被对方拉黑：不弹「松手添加文件」遮罩，直接忽略这次拖拽。
    if (peerBlockedMe) return;
    event.preventDefault();
    if (!sendingPhotos && !sendingFiles) setDraggingFiles(true);
  };

  const handleFileDragOver = (event: DragEvent<HTMLElement>) => {
    if (!dataTransferHasFiles(event.dataTransfer)) return;
    if (peerBlockedMe) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
    if (!sendingPhotos && !sendingFiles) setDraggingFiles(true);
  };

  const handleFileDragLeave = (event: DragEvent<HTMLElement>) => {
    if (!dataTransferHasFiles(event.dataTransfer) && !draggingFiles) return;
    // 在子元素之间移动时 relatedTarget 仍在聊天区内，不能把遮罩收掉。
    const related = event.relatedTarget;
    if (related instanceof Node && event.currentTarget.contains(related)) return;
    setDraggingFiles(false);
  };

  /** 松手：照片进照片区，其它文件进文件区；文件夹单独提示，不上传。 */
  const handleFileDrop = (event: DragEvent<HTMLElement>) => {
    if (!dataTransferHasFiles(event.dataTransfer)) return;
    event.preventDefault();
    event.stopPropagation();
    setDraggingFiles(false);
    if (peerBlockedMe) {
      onNotice(peerBlockedNotice);
      return;
    }
    if (sendingPhotos || sendingFiles) {
      onNotice("文件正在发送，请稍候再添加");
      return;
    }
    const transfer = event.dataTransfer;
    const folderNames = new Set<string>();
    for (const item of Array.from(transfer.items ?? [])) {
      if (item.kind !== "file") continue;
      const entry =
        typeof item.webkitGetAsEntry === "function"
          ? item.webkitGetAsEntry()
          : null;
      if (entry?.isDirectory) folderNames.add(entry.name);
    }
    const files = Array.from(transfer.files ?? []).filter(
      (file) => !folderNames.has(file.name),
    );
    if (folderNames.size > 0) {
      onNotice("暂不支持发送文件夹，请先压缩成 ZIP");
    }
    if (!files.length) {
      if (!folderNames.size) onNotice("没有可添加的文件");
      return;
    }
    const photos = files.filter((file) => isPhotoFile(file));
    const others = files.filter((file) => !isPhotoFile(file));
    if (photos.length) {
      // 混合拖拽时别让照片区的失败提示盖住文件区的提示。
      stagePhotos(photos, false, { quiet: others.length > 0 });
    }
    if (others.length) stageFiles(others);
  };

  /**
   * L-02：文件选择器 / 拖拽里挑出来的图片按「图片消息」发送。
   *
   * 和「发送图片」按钮共用同一条图片链路（prepareImage 压尺寸 + onSendPhotoBatch
   * 上传成 type:"image"），所以桌面用「发送文件」选 PNG 会变成图片气泡，而不是
   * 粉色文件卡。单张失败只提示，不挡同批其它图片。
   */
  const sendPickedPhotos = async (files: File[]) => {
    const outgoing: OutgoingPhoto[] = [];
    for (const file of files) {
      if (file.size > MAX_PHOTO_SIZE) {
        onNotice(`「${file.name || "照片"}」超过 20MB，已跳过`);
        continue;
      }
      try {
        const prepared = await prepareImage(file);
        outgoing.push({
          id: `photo-${Date.now()}-${Math.random().toString(16).slice(2)}`,
          file: prepared.file,
          width: prepared.width,
          height: prepared.height,
        });
      } catch {
        onNotice(`「${file.name || "照片"}」无法作为图片发送`);
      }
    }
    if (!outgoing.length) return;
    try {
      const result = await onSendPhotoBatch(outgoing);
      if (result.failed.length) {
        onNotice(
          `有 ${result.failed.length} 张照片发送失败：${result.failed[0].message}`,
        );
      }
    } catch (error) {
      onNotice(error instanceof Error ? error.message : "照片发送失败");
    }
  };

  const pickFiles = async (fileList: FileList | null | undefined) => {
    if (peerBlockedMe) {
      onNotice(peerBlockedNotice);
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    }
    const files = fileList ? Array.from(fileList) : [];
    if (!files.length) {
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    }
    setUploading(true);
    // 一次最多处理 MAX_FILES_PER_PICK 个（和一次最多 9 张照片同口径），超出的不处理。
    if (files.length > MAX_FILES_PER_PICK) {
      onNotice(`一次最多发送 ${MAX_FILES_PER_PICK} 个文件`);
    }
    const picked = files.slice(0, MAX_FILES_PER_PICK);
    // L-02：按 MIME 分流 —— image/*（以及 HEIC 这类按扩展名识别的图片）走图片消息，
    // 其它文件仍然走文件卡。拖拽那条路径（handleFileDrop）本来就是这么分的。
    const photos = picked.filter(
      (file) => file.type.startsWith("image/") || isPhotoFile(file),
    );
    const others = picked.filter(
      (file) => !(file.type.startsWith("image/") || isPhotoFile(file)),
    );
    try {
      if (photos.length) await sendPickedPhotos(photos);
      // 可执行文件 / 安装包照样发，只提前提醒一句来源（不阻断）。
      if (others.some((file) => isExecutableFileExtension(fileExtension(file.name)))) {
        onNotice(EXECUTABLE_FILE_WARNING);
      }
      // Upload one by one so the server receives them in the selected order.
      for (const file of others) {
        // 文件传输助手不设单文件上限；普通会话仍按 200MB 拦截。
        if (!isAssistant && file.size > MAX_FILE_BYTES) {
          onNotice(`文件不能超过 ${MAX_FILE_SIZE_LABEL}`);
          continue;
        }
        try {
          await onSendMedia(file, "file", { name: file.name });
        } catch (error) {
          onNotice(error instanceof Error ? error.message : "文件发送失败");
        }
      }
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const stopRecording = (cancelled = false) => {
    recordCancelled.current = cancelled;
    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state === "recording") recorder.stop();
  };

  const startRecording = async (mode: "voice" | "dictate") => {
    // 被对方拉黑：语音 / 语音输入入口都拦住，避免白录一段后才发不出去。
    if (peerBlockedMe) {
      onNotice(peerBlockedNotice);
      return;
    }
    if (recordMode || uploading) return;
    if (mode === "dictate" && !asrEnabled) {
      onNotice("当前环境不支持语音转文字");
      return;
    }
    if (!window.isSecureContext) {
      onNotice("语音录制需要 HTTPS 地址：当前是 HTTP 局域网地址");
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      onNotice("当前浏览器不支持语音录制");
      return;
    }
    setEmojiOpen(false);
    setStudioOpen(false);
    setMenuOpen(false);
    let stream: MediaStream | null = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const preferred = [
        "audio/webm;codecs=opus",
        "audio/webm",
        "audio/mp4",
        "audio/ogg",
      ].find((candidate) => MediaRecorder.isTypeSupported(candidate));
      let recorder: MediaRecorder;
      try {
        recorder = preferred
          ? new MediaRecorder(stream, { mimeType: preferred })
          : new MediaRecorder(stream);
      } catch {
        // Safari/iOS versions differ in which mimeType they accept; fall back
        // to the browser default and read recorder.mimeType back.
        recorder = new MediaRecorder(stream);
      }
      recordMime.current =
        (recorder.mimeType || preferred || "audio/webm").split(";")[0];
      recordChunks.current = [];
      recordCancelled.current = false;
      recordStartedAt.current = Date.now();
      recordStreamRef.current = stream;
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) recordChunks.current.push(event.data);
      };
      recorder.onstop = () => {
        stream?.getTracks().forEach((track) => track.stop());
        recordStreamRef.current = null;
        mediaRecorderRef.current = null;
        if (recordTimer.current) window.clearInterval(recordTimer.current);
        recordTimer.current = null;
        setRecordMode(null);
        setRecordSeconds(0);
        if (recordCancelled.current) return;
        const elapsedSeconds = (Date.now() - recordStartedAt.current) / 1000;
        if (!recordChunks.current.length) return;
        if (elapsedSeconds < 0.5) {
          onNotice(mode === "dictate" ? "说话太短了" : "录音太短了");
          return;
        }
        const blob = new Blob(recordChunks.current, {
          type: recordMime.current.split(";")[0],
        });
        if (mode === "dictate") {
          // 语音输入只把文字填进输入框，不发送任何消息；切换会话后丢弃结果。
          const startedConversationId = conversationIdRef.current;
          setDictateBusy(true);
          void onDictate(blob)
            .then((spoken) => {
              if (conversationIdRef.current !== startedConversationId) return;
              appendDictation(spoken);
            })
            .catch(() => undefined)
            .finally(() => setDictateBusy(false));
          return;
        }
        const duration = Math.max(1, Math.round(elapsedSeconds));
        const extension = recordMime.current.startsWith("audio/mp4")
          ? "m4a"
          : recordMime.current.startsWith("audio/ogg")
            ? "ogg"
            : "webm";
        const file = new File([blob], `voice.${extension}`, { type: blob.type });
        setUploading(true);
        void onSendMedia(file, "voice", { duration })
          .catch((error) => {
            onNotice(error instanceof Error ? error.message : "语音发送失败");
          })
          .finally(() => setUploading(false));
      };

      recorder.start();
      setRecordMode(mode);
      setRecordSeconds(0);
      recordTimer.current = window.setInterval(() => {
        const elapsed = Math.floor((Date.now() - recordStartedAt.current) / 1000);
        setRecordSeconds(elapsed);
        if (elapsed >= 60) stopRecording();
      }, 500);
    } catch (error) {
      stream?.getTracks().forEach((track) => track.stop());
      recordStreamRef.current = null;
      mediaRecorderRef.current = null;
      setRecordMode(null);
      onNotice(
        error instanceof DOMException && error.name === "NotAllowedError"
          ? "你拒绝了麦克风权限"
          : "无法开始录音",
      );
    }
  };

  const toggleVoiceRecording = () => {
    if (recordMode === "voice") stopRecording();
    else if (!recordMode) void startRecording("voice");
  };

  const toggleDictate = () => {
    if (recordMode === "dictate") stopRecording();
    else if (!recordMode && !dictateBusy) void startRecording("dictate");
  };

  const sendSticker = (ref: StickerRef) => {
    if (peerBlockedMe) {
      onNotice(peerBlockedNotice);
      return;
    }
    onSendSticker(ref);
    // 小气泡「啵」：贴纸发送的即时反馈（连续发送时节流在 effectSounds 里做）。
    playEffectSound("sticker");
    // 表情包彩蛋：内置按 caption / emoji 匹配（炸弹 / 屎 / 爱心…），自定义按名字匹配。
    const builtIn =
      ref.kind === "builtin" ? findBuiltInSticker(ref.stickerId) : null;
    const custom =
      ref.kind === "custom"
        ? customStickers.find((sticker) => sticker.id === ref.stickerId)
        : null;
    const comic = detectStickerEffect({
      emoji: builtIn?.emoji,
      caption: builtIn?.caption,
      name: custom?.name,
    });
    if (comic) triggerComic(comic);
    // 「发送后收起面板」是账号级表情设置；关闭后可以连续发送多个表情。
    if (stickerSettings.autoCloseAfterSend) setEmojiOpen(false);
  };

  const openPicker = (tab: PickerTab) => {
    if (emojiOpen && pickerTab === tab) {
      setEmojiOpen(false);
      return;
    }
    setPickerTab(tab);
    setEmojiOpen(true);
  };

  const openStickerManager = (view: ManagerView = "home") => {
    setEmojiOpen(false);
    setManagerView(view);
    setManagerOpen(true);
  };

  const removeCustomSticker = async (sticker: CustomSticker) => {
    if (
      !(await confirm({
        title: `删除表情「${sticker.name}」？`,
        description: "已经发送的消息会显示为失效表情。",
        confirmText: "删除",
        danger: true,
      }))
    ) {
      return;
    }
    void deleteSticker(sticker.id)
      .then(() => {
        setCustomStickers((previous) =>
          previous.filter((item) => item.id !== sticker.id),
        );
        void refreshStickerData();
        onNotice("已删除这个表情");
      })
      .catch((error) => {
        onNotice(error instanceof Error ? error.message : "删除表情失败");
      });
  };

  const handleStickerCreated = (sticker: CustomSticker, send: boolean) => {
    setCustomStickers((previous) => [
      sticker,
      ...previous.filter((item) => item.id !== sticker.id),
    ]);
    setStudioOpen(false);
    if (send) {
      onSendSticker({ kind: "custom", stickerId: sticker.id });
    } else {
      onNotice("已保存到「我的表情」");
    }
  };

  const preparingPhotos = pendingPhotos.some(
    (photo) => photo.status === "preparing",
  );
  const sendablePhotos = pendingPhotos.filter((photo) => photo.prepared);
  // 解码失败（没法发）和上传失败（可以重试）分开提示，用户才知道下一步做什么。
  const brokenPhotos = pendingPhotos.filter(
    (photo) => photo.status === "error" && !photo.prepared,
  ).length;
  const failedPhotos = pendingPhotos.filter(
    (photo) => photo.status === "error" && Boolean(photo.prepared),
  ).length;
  const brokenFiles = pendingFiles.filter(
    (file) => file.status === "error",
  ).length;
  const sendableCount = sendablePhotos.length + pendingFiles.length;
  const sendingDraft = sendingPhotos || sendingFiles;
  const draftItemCount = pendingPhotos.length + pendingFiles.length;
  // 上传百分比：字节全部交给服务器后显示「等待服务器确认」。
  const uploadPercent =
    sendProgress && sendProgress.total > 0
      ? Math.min(100, Math.round((sendProgress.loaded / sendProgress.total) * 100))
      : null;
  const baseDraftTitle = sendingDraft
    ? pendingFiles.length && pendingPhotos.length
      ? `正在发送 ${draftItemCount} 项…`
      : pendingFiles.length
        ? `正在发送 ${pendingFiles.length} 个文件…`
        : `正在发送 ${pendingPhotos.length} 张照片…`
    : pendingFiles.length && pendingPhotos.length
      ? `${pendingPhotos.length} 张照片 · ${pendingFiles.length} 个文件待发送`
      : pendingFiles.length
        ? `${pendingFiles.length} 个文件待发送`
        : `${pendingPhotos.length} 张照片待发送`;
  const draftTitle =
    sendingDraft &&
    uploadPercent !== null &&
    uploadPercent > 0 &&
    uploadPercent < 100
      ? `${baseDraftTitle} 已上传 ${uploadPercent}%`
      : baseDraftTitle;
  const sendButtonText = sendingDraft
    ? "发送中…"
    : pendingFiles.length && pendingPhotos.length
      ? `发送 ${sendablePhotos.length + pendingFiles.length} 项`
      : pendingFiles.length
        ? `发送 ${pendingFiles.length} 个文件`
        : `发送 ${sendablePhotos.length} 张照片`;
  const draftHint = sendingDraft
    ? uploadPercent !== null && uploadPercent >= 100
      ? `已传完，等待服务器确认… 已用 ${sendElapsedSeconds} 秒`
      : sendElapsedSeconds >= 3
        ? `已用 ${sendElapsedSeconds} 秒，网络不太稳定时可以点「取消」重试`
        : uploadPercent !== null && uploadPercent > 0
          ? `正在上传 ${uploadPercent}%…`
          : "正在上传，网络慢时会久一点"
    : preparingPhotos
      ? "正在处理照片…"
      : brokenPhotos > 0
        ? `${brokenPhotos} 张照片无法读取，请移除`
        : failedPhotos > 0
          ? `${failedPhotos} 张照片上次发送失败，可再试一次`
          : brokenFiles > 0
            ? `${brokenFiles} 个文件上次发送失败，可重试`
            : "确认后才会发送";
  const muted = isConversationMuted(conversation);
  const statusText = isGroup
    ? `群聊 · ${conversation.memberCount} 人${muted ? " · 免打扰" : ""}`
    : isAiConversation
      ? aiQuotaText
      : isAssistant
      ? `${FILE_TRANSFER_ASSISTANT_NAME} · 单文件不限大小 · 一次最多 ${MAX_FILES_PER_PICK} 个`
      : conversation.isPartner
        ? `${relationshipDef.chatStatus(relationship.days ?? 0)}${
            relationship.readReceipts ? " · 已读回执已开启" : ""
          }${muted ? " · 免打扰" : ""}`
        : online
          ? muted
            ? "在线 · 免打扰"
            : "在线"
          : muted
            ? "普通模式 · 免打扰"
            : "普通模式 · 不显示已读";

  /** 回形针按钮的提示：助手会话标明「不限大小」，其它会话保持原文案。 */
  const attachFileTitle = isAssistant
    ? `发送文件（单个${UNLIMITED_FILE_SIZE_LABEL}，一次最多 ${MAX_FILES_PER_PICK} 个，任何格式都行）`
    : "发送文件";

  /**
   * 聊天「⋯」菜单的唯一数据源（M-05）。
   *
   * 桌面双栏仍然是右上角 `.popover`，单栏（手机 / 窄窗口）是底部 ChatActionSheet；
   * 两边共用这一份动作，菜单项数量、文案、顺序和 data-testid 都只有一处定义，
   * 不会出现「手机版少一项」或「桌面版点不动」。危险项标 danger，由 Sheet 单独分组。
   */
  const chatMenuSections: SheetSection[] = (() => {
    /** 点完菜单项统一先收起菜单再执行动作（和原来 popover 的行为一致）。 */
    const run = (action: () => void) => () => {
      setMenuOpen(false);
      action();
    };
    if (isGroup) {
      return [
        {
          id: "chat",
          actions: [
            {
              id: "pin",
              label: conversation.pinned ? "取消置顶" : "置顶聊天",
              icon: "pin",
              onClick: run(onTogglePin),
            },
            {
              id: "mute",
              label: muted ? "免打扰已开启" : "消息免打扰",
              icon: muted ? "bellOff" : "bell",
              onClick: run(onOpenConversationSettings),
            },
            {
              id: "chat-background",
              label: "聊天背景",
              icon: "image",
              testid: "menu-chat-background",
              onClick: run(onOpenChatBackground),
            },
            {
              id: "group-info",
              label: "群信息",
              icon: "users",
              onClick: run(onOpenGroup),
            },
            {
              id: "report",
              label: "举报",
              icon: "shield",
              onClick: run(onReport),
            },
          ],
        },
        {
          id: "danger",
          actions: [
            {
              id: "clear-history",
              label: "清空聊天记录",
              icon: "trash",
              danger: true,
              testid: "menu-clear-history",
              onClick: run(onClearHistory),
            },
            {
              id: "leave-group",
              label: "退出群聊",
              icon: "logout",
              danger: true,
              onClick: run(onLeaveGroup),
            },
          ],
        },
      ];
    }
    if (isAiConversation) {
      /* AI 会话：只保留置顶 / 免打扰 / 清空聊天记录 / 加入黑名单；
         AI 帮写、自动回复、接管回骂、关系空间、举报、备注、多选都不适用。 */
      return [
        {
          id: "chat",
          actions: [
            {
              id: "pin",
              label: conversation.pinned ? "取消置顶" : "置顶聊天",
              icon: "pin",
              onClick: run(onTogglePin),
            },
            {
              id: "mute",
              label: muted ? "免打扰已开启" : "消息免打扰",
              icon: muted ? "bellOff" : "bell",
              onClick: run(onOpenConversationSettings),
            },
          ],
        },
        {
          id: "danger",
          actions: [
            {
              id: "clear-history",
              label: "清空聊天记录",
              icon: "trash",
              danger: true,
              testid: "menu-clear-history",
              onClick: run(onClearHistory),
            },
            {
              id: "block",
              label: "加入黑名单",
              icon: "lock",
              danger: true,
              testid: "menu-block",
              onClick: run(onBlock),
            },
          ],
        },
      ];
    }
    const main: SheetAction[] = [];
    if (aiAvailable) {
      main.push(
        {
          id: "ai-auto-reply",
          label: `AI 自动回复${aiAutoSettings?.enabled ? "（已开启）" : ""}`,
          icon: "spark",
          testid: "menu-ai-auto-reply",
          onClick: run(() => setAiAutoOpen(true)),
        },
        {
          id: "ai-takeover",
          label:
            aiTakeoverUntil > Date.now()
              ? "结束 AI 接管回骂"
              : "AI 接管回骂（30 分钟）",
          icon: "spark",
          testid: "menu-ai-takeover",
          onClick: run(requestAiTakeover),
        },
      );
    }
    main.push(
      {
        id: "multi-select",
        label: "多选消息",
        icon: "checks",
        testid: "menu-multi-select",
        onClick: run(enterSelectMode),
      },
      {
        id: "pin",
        label: conversation.pinned ? "取消置顶" : "置顶聊天",
        icon: "pin",
        onClick: run(onTogglePin),
      },
      {
        id: "mute",
        label: muted ? "免打扰已开启" : "消息免打扰",
        icon: muted ? "bellOff" : "bell",
        onClick: run(onOpenConversationSettings),
      },
      {
        id: "chat-background",
        label: "聊天背景",
        icon: "image",
        testid: "menu-chat-background",
        onClick: run(onOpenChatBackground),
      },
      {
        id: "remark",
        label: conversation.peer.remark ? "修改备注" : "设置备注",
        icon: "pencil",
        onClick: run(onOpenRemark),
      },
      ...(onOpenPokeOverride
        ? [
            {
              id: "poke-override",
              label: "拍一拍文案",
              icon: "spark",
              testid: "menu-poke-override",
              onClick: run(onOpenPokeOverride),
            } satisfies SheetAction,
          ]
        : []),
      {
        id: "couple",
        label: conversation.isPartner ? relationshipDef.spaceLabel : "关系空间",
        icon: relationshipDef.icon,
        onClick: run(onOpenCouple),
      },
      {
        id: "report",
        label: "举报",
        icon: "shield",
        onClick: run(onReport),
      },
    );
    return [
      { id: "chat", actions: main },
      {
        id: "danger",
        actions: [
          {
            id: "clear-history",
            label: "清空聊天记录",
            icon: "trash",
            danger: true,
            testid: "menu-clear-history",
            onClick: run(onClearHistory),
          },
          {
            id: "block",
            label: iBlockedPeer ? "解除黑名单" : "加入黑名单",
            icon: "lock",
            danger: !iBlockedPeer,
            testid: "menu-block",
            onClick: run(() => {
              // 已拉黑对方：这里变成「解除黑名单」入口，和聊天页横幅一致。
              if (iBlockedPeer) onUnblock();
              else onBlock();
            }),
          },
        ],
      },
    ];
  })();

  /**
   * M-02：手机输入条「＋」面板的数据。
   *
   * 原输入条上被收起的按钮（发送图片 / 发送文件 / 发送语音 / 语音输入 / AI 帮写）
   * 全部搬到这里，aria-label、data-testid 和 disabled 条件保持原样；
   * 面板关闭后按钮才消失，回归脚本在手机上多点一步「＋」即可。
   */
  const composerSheetSections: SheetSection[] = (() => {
    const actions: SheetAction[] = [
      {
        id: "pick-image",
        label: "发送图片",
        icon: "image",
        ariaLabel: "发送图片",
        disabled: uploading || recording || aiQuotaExhausted || peerBlockedMe,
        onClick: () => imageInputRef.current?.click(),
      },
      {
        id: "attach-file",
        label: "发送文件",
        icon: "paperclip",
        testid: "attach-file",
        ariaLabel: attachFileTitle,
        disabled: uploading || recording || aiQuotaExhausted || peerBlockedMe,
        onClick: () => fileInputRef.current?.click(),
      },
      {
        id: "record-voice",
        label: recordMode === "voice" ? "结束录音并发送" : "发送语音",
        icon: recordMode === "voice" ? "pause" : "mic",
        ariaLabel: recordMode === "voice" ? "结束录音并发送" : "发送语音",
        disabled:
          uploading ||
          recordMode === "dictate" ||
          dictateBusy ||
          aiQuotaExhausted ||
          peerBlockedMe,
        onClick: toggleVoiceRecording,
      },
      {
        id: "dictate",
        label: "语音输入",
        icon: "textMic",
        testid: "dictate-btn",
        ariaLabel: "语音输入",
        disabled:
          uploading ||
          !asrEnabled ||
          recordMode === "voice" ||
          dictateBusy ||
          aiQuotaExhausted ||
          peerBlockedMe,
        onClick: toggleDictate,
      },
    ];
    // AI 帮写只在「有 AI 能力 + 普通单聊」出现，和原输入条入口的条件一致。
    if (aiAvailable && isDirect && !isAiConversation) {
      actions.push({
        id: "ai-entry",
        label: "AI 帮写",
        icon: "spark",
        testid: "ai-entry",
        ariaLabel: "AI 帮写",
        disabled: peerBlockedMe,
        onClick: () => setAiComposeOpen(true),
      });
    }
    return [{ id: "composer", actions }];
  })();

  return (
    <main
      className={`chat${conversation.isPartner ? " is-couple" : ""}${
        conversation.isPartner ? " is-relationship" : ""
      }${isGroup ? " is-group" : ""}${isAssistant ? " assistant" : ""}${
        isAiConversation ? " ai-user-chat" : ""
      }`}
      data-mode={conversation.isPartner ? relationship.mode : undefined}
      data-theme={conversation.isPartner ? relationshipThemeDef.id : "plain"}
      data-custom={relationship.custom ? "true" : undefined}
      {...chatBackgroundAttrs}
      style={
        customRelationshipStyle
          ? { ...chatBackgroundInlineStyle, ...customRelationshipStyle }
          : chatBackgroundInlineStyle
      }
      data-testid={isAiConversation ? "ai-user-chat" : "chat"}
      ref={chatRef}
      onDragEnter={handleFileDragEnter}
      onDragOver={handleFileDragOver}
      onDragLeave={handleFileDragLeave}
      onDrop={handleFileDrop}
    >
      {draggingFiles && (
        <div className="chat-drop" data-testid="drop-overlay" aria-hidden="true">
          <div className="chat-drop-card">
            <span className="chat-drop-icon">
              <Icon name="paperclip" size={26} />
            </span>
            <strong>松手添加文件</strong>
            <span>
              照片先预览确认 · 文件确认后统一发送 ·{" "}
              {isAssistant
                ? `单个文件${UNLIMITED_FILE_SIZE_LABEL}`
                : `单个不超过 ${MAX_FILE_SIZE_LABEL}`}
            </span>
          </div>
        </div>
      )}
      <header className="chat-head">
        <button className="icon-btn mobile-only" onClick={onBack} aria-label="返回">
          <Icon name="back" size={20} />
        </button>
        {isAssistant ? (
          <AssistantAvatar size={28} />
        ) : isAiConversation ? (
          <AiAvatar size={28} />
        ) : (
          <span className="chat-head-avatar">
          <Avatar
            user={conversation.peer}
            size={28}
            online={online}
            ring={conversation.isPartner}
            viewable
            // 单聊真人：双击头像拍对方；群聊头部是群头像，不传，保持原来只有单击预览。
            onDoubleTap={
              canPokePeer && onPokeMember
                ? () => onPokeMember(conversation.peer.id)
                : undefined
            }
            // AVATAR_PREVIEW_SPEC「哪些头像会进入 Tab 序列」明确要求聊天头部头像
            // 可 Tab 聚焦 + Enter/空格打开预览；但 28px < Avatar.tsx 默认 38px 阈值，
            // 这里显式打开（只加聊天头部这一处，避免消息气泡旁头像产生大量 Tab 停靠点）。
            focusable
          />
          {peerGiftBadge ? (
            <span
              className="chat-head-gift-badge"
              data-testid="chat-head-gift-badge"
              title={`TA 收到最多的礼物：${giftById(peerGiftBadge.giftId)?.name ?? "礼物"} × ${peerGiftBadge.count}`}
            >
              {giftById(peerGiftBadge.giftId)?.emoji ?? "🎁"}
              {peerGiftBadge.count}
            </span>
          ) : null}
          </span>
        )}
        <div className="chat-title">
          <div className="chat-name">
            {isAssistant
              ? FILE_TRANSFER_ASSISTANT_NAME
              : isAiConversation
                ? conversation.peer.name || AI_ASSISTANT_NAME
                : conversation.peer.name}
            {isAiConversation && (
              <span
                className="ai-user-badge"
                data-testid="ai-user-badge"
                title="AI 助手"
              >
                AI
              </span>
            )}
            {isGroup && (
              <span className="group-chip" title="群聊">
                <Icon name="users" size={10} />
                群聊
              </span>
            )}
            {conversation.isPartner && (
              <span
                className="couple-chip"
                title={relationshipDef.chipLabel}
                data-mode={relationship.mode}
                data-custom={relationship.custom ? "true" : undefined}
                style={
                  relationship.custom
                    ? ({ "--chip-accent": relationshipDef.accent } as CSSProperties)
                    : undefined
                }
              >
                <Icon name={relationshipDef.icon} size={10} />
                {relationshipDef.shortLabel}
              </span>
            )}
            {conversation.isPartner &&
              (relationship.mode ?? "couple") === "couple" &&
              coupleNicknameOf(relationship, conversation.peer.id) && (
                <span
                  className="couple-nickname-chip"
                  data-testid="couple-nickname-chip"
                  title="TA 在这段关系里的情侣昵称"
                >
                  {coupleNicknameOf(relationship, conversation.peer.id)}
                </span>
              )}
            {conversation.pinned && (
              <span className="pin-chip" title="已置顶会话">
                <Icon name="pin" size={10} />
                置顶
              </span>
            )}
            {muted && (
              <span className="mute-chip" title="消息免打扰已开启">
                <Icon name="bellOff" size={10} />
                免打扰
              </span>
            )}
            {/* 好友亲密度：单聊（非 AI / 非文件助手）才显示，点一下打开送礼物弹窗。
                数据由 App 从礼物总览和 intimacy:updated 实时事件维护。 */}
            {isDirect && !isAiConversation && intimacy ? (
              <button
                type="button"
                className="chat-intimacy-badge"
                data-testid="chat-intimacy-badge"
                data-level={intimacy.level}
                data-total={intimacy.total}
                title={`和 TA 的亲密度 ${intimacy.total} · 点击送礼物`}
                onClick={onOpenGiftBox}
              >
                <span className="chat-intimacy-badge-text">
                  {intimacy.levelIcon} Lv.{intimacy.level} {intimacy.levelName}
                </span>
              </button>
            ) : null}
          </div>
          <div className="chat-sub">
            {typing ? (
              <span className="typing-text">
                {isGroup ? "有人正在输入" : "对方正在输入"}
                <i />
                <i />
                <i />
              </span>
            ) : (
              <>
                {isAiConversation ? (
                  <>
                    {aiUserChipLabel && (
                      <span
                        className="ai-user-byok-chip"
                        data-testid="ai-user-byok-chip"
                        title={
                          aiUserLocalEnabled
                            ? "正在使用你本地的小模型，额度翻倍"
                            : "正在使用你自己的 API，AI 助手额度翻倍"
                        }
                      >
                        {aiUserChipLabel}
                      </span>
                    )}
                    <span
                      className="ai-user-quota"
                      data-testid="ai-user-quota"
                    >
                      {aiQuotaText}
                    </span>
                  </>
                ) : (
                  statusText
                )}
                {/* 单聊在状态后面追加对方的心情和配文；正在输入时优先显示输入中。 */}
                {peerMood && (
                  <span
                    className="chat-sub-mood"
                    title={`心情：${peerMood.label}${
                      peerMood.note ? ` · ${peerMood.note}` : ""
                    }`}
                  >
                    {" · "}
                    {peerMood.emoji} {peerMood.label}
                    {peerMood.note ? `：${peerMood.note}` : ""}
                  </span>
                )}
              </>
            )}
          </div>
        </div>

        {/* 文件传输助手没有通话、举报、黑名单、备注、情侣空间这些入口。 */}
        {!isAssistant && (
          <div className="chat-actions">
            <button
              className={`icon-btn soft${
                hasConversationOverride(chatBackgroundState, conversation.id) ? " has-custom" : ""
              }`}
              title="聊天背景"
              aria-label="聊天背景"
              data-testid="chat-background-button"
              onClick={onOpenChatBackground}
            >
              <Icon name="image" size={18} />
            </button>
            <button
              className="icon-btn soft"
              title="聊天样式"
              aria-label="聊天样式"
              onClick={onOpenChatStyle}
            >
              <Icon name="brush" size={18} />
            </button>
            {isAiConversation && (
              <button
                className={`icon-btn soft ai-user-api-entry${aiUserByok ? " active" : ""}`}
                title="接入自己的 API"
                aria-label="接入自己的 API"
                data-testid="ai-user-api-entry"
                onClick={() => setAiUserApiOpen(true)}
              >
                <Icon name="globe" size={18} />
              </button>
            )}
            {isAiConversation && (
              <button
                className={`icon-btn soft ai-avatar3d-entry${avatar3dOpen ? " active" : ""}`}
                title="3D 角色"
                aria-label="3D 角色"
                data-testid="ai-avatar3d-toggle"
                onClick={() => setAvatar3dOpen((open) => !open)}
              >
                <Icon name="spark" size={18} />
              </button>
            )}
            {/* 送礼物：只给普通单聊（群聊 / AI 助手 / 文件传输助手不发礼物）。 */}
            {isDirect && !isAiConversation && (
              <button
                className="icon-btn soft chat-gift-button"
                title="送礼物"
                aria-label="送礼物"
                data-testid="chat-gift-button"
                onClick={onOpenGiftBox}
              >
                <Icon name="gift" size={18} />
              </button>
            )}
            {!isAiConversation && (
              <>
                <button
                  className="icon-btn soft"
                  title="语音通话"
                  aria-label="语音通话"
                  onClick={() => onCall("audio")}
                >
                  <Icon name="phone" size={18} />
                </button>
                <button
                  className="icon-btn soft"
                  title="视频通话"
                  aria-label="视频通话"
                  onClick={() => onCall("video")}
                >
                  <Icon name="video" size={19} />
                </button>
              </>
            )}
            {onReloadHistory && (
              <button
                type="button"
                className={`icon-btn soft chat-refresh-btn${refreshing ? " is-refreshing" : ""}`}
                title="刷新消息"
                aria-label="刷新消息"
                aria-busy={refreshing}
                disabled={refreshing}
                data-testid="chat-refresh-button"
                onClick={refreshConversation}
              >
                <Icon name="refresh" size={18} />
              </button>
            )}
            <div className="menu-wrap" ref={menuRef}>
              <button
                className={`icon-btn soft${menuOpen ? " active" : ""}`}
                title="更多"
                aria-label="更多"
                onClick={() => setMenuOpen((open) => !open)}
              >
                <Icon name="more" size={19} />
              </button>
              {menuOpen && !singlePane && (
                <div className="popover">
                  {chatMenuSections.flatMap((section) =>
                    section.actions.map((action) => (
                      <button
                        key={action.id}
                        className={action.danger ? "danger" : undefined}
                        data-testid={action.testid}
                        aria-label={action.ariaLabel ?? action.label}
                        onClick={action.onClick}
                      >
                        <Icon name={action.icon} size={16} />
                        {action.label}
                      </button>
                    )),
                  )}
                </div>
              )}
            </div>
          </div>
        )}
      </header>

      {/* D-01：连接状态细条。WS 断开或浏览器离线时出现，连接正常时不渲染。 */}
      <ChatOfflineBar />

      {/* M-05：单栏（手机 / 窄窗口）的「⋯」= 底部 Action Sheet；双栏桌面仍是右上 popover。 */}
      <ChatActionSheet
        open={singlePane && menuOpen}
        title="聊天设置"
        testid="chat-more-sheet"
        sections={chatMenuSections}
        onClose={() => setMenuOpen(false)}
      />

      {/* 单向拉黑：两种状态互不误伤群聊 / 文件传输助手 / AI 会话（peerBlockedMe /
          iBlockedPeer 已经排除）。拉黑者仍可发送，只提示 + 给解除入口；
          被拉黑者文本仍可输入、点了发送会变成本地失败气泡，所以横幅只讲清楚规则。 */}
      {iBlockedPeer && (
        <div
          className="block-banner blocked-by-me"
          data-testid="blocked-by-me-banner"
          role="status"
        >
          <Icon name="lock" size={13} />
          <span className="block-banner-text">
            你已将对方拉黑：你仍可以发送消息，对方无法回复你
          </span>
          <button type="button" data-testid="chat-unblock" onClick={onUnblock}>
            解除拉黑
          </button>
        </div>
      )}
      {peerBlockedMe && (
        <div
          className="block-banner blocked-by-peer"
          data-testid="blocked-by-peer-banner"
          role="alert"
        >
          <Icon name="lock" size={13} />
          <span className="block-banner-text">你已被对方拉黑，你不能再发信息</span>
        </div>
      )}

      {/* AI 会话：常驻提示条（只能看你自己的数据）+ 额度用完警示条。 */}
      {isAiConversation && (
        <div className="ai-user-note" data-testid="ai-user-note">
          <Icon name="lock" size={12} />
          <span>AI 助手只能看得到你自己的数据 · 每天 0 点重置额度</span>
        </div>
      )}
      {isAiConversation && aiQuotaExhausted && (
        <div
          className="ai-user-limit-banner"
          data-testid="ai-user-limit-banner"
          role="alert"
        >
          <Icon name="calendar" size={13} />
          <span>今日 AI 额度已用完，明天 0 点重置</span>
        </div>
      )}

      {aiAvailable && isDirect && !isAiConversation && aiAutoSettings?.enabled && (
        <div className="ai-auto-banner" data-testid="ai-auto-banner">
          <Icon name="spark" size={13} />
          <span className="ai-auto-banner-text">
            <b>AI 自动回复</b> 已开启 · 你不在时会看语境替我回
          </span>
          <span className="ai-auto-banner-actions">
            <button type="button" onClick={() => setAiAutoOpen(true)}>
              设置
            </button>
            <button
              type="button"
              data-testid="ai-auto-off"
              onClick={() => persistAiAutoReply({ enabled: false })}
            >
              关掉
            </button>
          </span>
        </div>
      )}

      {aiAvailable && isDirect && !isAiConversation && aiTakeoverUntil > Date.now() && (
        <div className="ai-auto-banner ai-takeover-banner" data-testid="ai-takeover-banner">
          <Icon name="spark" size={13} />
          <span className="ai-auto-banner-text">
            <b>AI 接管回骂中</b> · 对方再骂会自动回击（剩{" "}
            {Math.max(1, Math.ceil((aiTakeoverUntil - Date.now()) / 60000))} 分钟）
          </span>
          <span className="ai-auto-banner-actions">
            <button type="button" data-testid="ai-takeover-stop" onClick={stopAiTakeover}>
              结束
            </button>
          </span>
        </div>
      )}

      {aiRetortPrompt && (
        <div className="ai-retort-prompt" data-testid="ai-retort-prompt">
          <Icon name="spark" size={13} />
          <span className="ai-retort-prompt-text">
            <b>{aiRetortPrompt.flood ? "对方在刷屏骂你" : "对方在骂你 / 阴阳你"}</b>
            <span> · 要开启对骂功能吗？</span>
          </span>
          <span className="ai-retort-prompt-actions">
            <button
              type="button"
              data-testid="ai-retort-prompt-open"
              onClick={() => setAiRetortConfirm({ mode: "prompt", flood: aiRetortPrompt?.flood })}
            >
              打开对骂
            </button>
            <button
              type="button"
              data-testid="ai-retort-prompt-dismiss"
              onClick={() => setAiRetortPromptDismissed(aiRetortPrompt?.key ?? "")}
            >
              先不用
            </button>
          </span>
        </div>
      )}

      {!isGroup && conversation.isPartner && conversation.couple.readReceipts && (
        <div className="read-banner">
          <Icon name="checks" size={14} />
          已读回执已开启 · 只对你们两个人可见 · 可在{relationshipDef.spaceLabel}关闭
        </div>
      )}

      {!isGroup &&
        conversation.isPartner &&
        relationship.active &&
        (relationship.mode ?? "couple") === "couple" && (
          <CoupleNewbieTasks
            me={me}
            relationship={relationship}
            messages={messages}
            partnerName={conversation.peer.name}
            onNotice={onNotice}
            onFocusComposer={() => {
              inputRef.current?.focus();
              inputRef.current?.scrollIntoView({ block: "nearest" });
            }}
          />
        )}

      <div className="message-scroll" ref={scrollRef} onScroll={handleMessageScroll}>
        {loading ? (
          <div className="message-skeleton">
            <span />
            <span />
            <span />
          </div>
        ) : (
          <>
            {/* 上传限制与支持格式说明：永远在消息区最上面，历史按钮之前。 */}
            {isAssistant && <FileTransferInfoCard />}
            {/* AI 会话空状态：欢迎卡 + 命令 chip。点 chip 只填输入框，不自动发送。 */}
            {isAiConversation && messages.length === 0 && !loadError && (
              <AiUserIntro
                onPickCommand={fillAiCommand}
                disabled={aiQuotaExhausted}
                apiConfigured={aiUserByok}
                onOpenApi={() => setAiUserApiOpen(true)}
              />
            )}
            {/* 历史没拉下来时给一个明确的重试入口：不能退回空白 / 「开始聊天吧」，
                否则用户会以为聊天记录被清掉了（2026-11-12 早上就踩到过）。 */}
            {loadError && (
              <div
                className="history-error"
                role="alert"
                data-testid="history-load-error"
              >
                <span>聊天记录加载失败，网络有点慢</span>
                <button
                  type="button"
                  onClick={onReloadHistory}
                  data-testid="history-reload"
                >
                  <Icon name="refresh" size={12} /> 重新加载
                </button>
              </div>
            )}
            {hasMoreHistory || loadingEarlier ? (
              <div className="history-more">
                <button
                  type="button"
                  onClick={requestEarlier}
                  disabled={loadingEarlier}
                >
                  {loadingEarlier ? "正在加载更早的消息…" : "查看更早的消息"}
                </button>
              </div>
            ) : isAssistant ? (
              messages.length === 0 ? (
                <div className="chat-day assistant-empty">
                  <span>
                    <Icon name="uploadTray" size={13} />
                    选个文件发给自己吧 · 换设备也能下载
                  </span>
                </div>
              ) : null
            ) : messages.length === 0 && !loadError && !isAiConversation ? (
              <div className="chat-day">
                <span>
                  {isGroup
                    ? "群聊开始了"
                    : conversation.isPartner
                      ? relationshipDef.startHint
                      : "开始聊天吧"}
                </span>
              </div>
            ) : null}

            {messages.map((message, index) => {
              const key = dayKey(message.createdAt);
              const showDay = key !== currentDay;
              const prevTs = lastMessageTs;
              lastMessageTs = message.createdAt;
              currentDay = key;
              const showTime =
                prevTs > 0 && !showDay && message.createdAt - prevTs >= 5 * 60 * 1000;
              const timeSeparator = showTime ? (
                <div className="time-separator">
                  {formatClock(message.createdAt)}
                </div>
              ) : null;
              if (message.type === "system") {
                return (
                  <div className="message-unit" key={message.id}>
                    {showDay && (
                      <div className="date-separator">
                        {dayLabel(message.createdAt)} {formatClock(message.createdAt)}
                      </div>
                    )}
                    {timeSeparator}
                    <div className="system-message">{message.content}</div>
                  </div>
                );
              }
              // 拍一拍：不是气泡，居中一行灰字；日期 / 时间分隔线口径和 system 消息一致，
              // 提前 return，不参与多选 / 右键菜单 / 引用 / 回应。
              if (message.type === "poke") {
                const pokeContent = parsePokeMessageContent(message.content);
                // 群聊里 name 从 conversation.members 解析（找不到回退 content 昵称快照）；
                // 拍自己时被拍者固定显示「自己」（不带引号，微信 7.0.14 口径）。
                const memberName = (userId: string | undefined): string =>
                  userId
                    ? conversation.members?.find((member) => member.id === userId)?.name ??
                      ""
                    : "";
                const groupFromName =
                  (message.senderId === me.id ? me.name : memberName(message.senderId)) ||
                  pokeContent?.fromName ||
                  "群成员";
                const groupToName =
                  memberName(pokeContent?.toUserId) || pokeContent?.toName || "群成员";
                const selfPoke = pokeContent
                  ? pokeContent.toUserId === message.senderId
                  : false;
                // 单聊逻辑保持第一轮不变：自己 = me.name，对方 = conversation.peer.name。
                const singleFromName =
                  message.senderId === me.id ? me.name : conversation.peer.name;
                const singleToName =
                  message.senderId === me.id ? conversation.peer.name : me.name;
                // 自定义后缀（微信式「朋友拍了拍我的____」）在消息正文快照里，按快照渲染：
                // 之后对方改后缀也不会改写已经拍过的历史。
                const toSuffix = pokeContent?.toSuffix;
                const pokeText = !pokeContent
                  ? message.content.trim() || "拍了拍"
                  : isGroup
                    ? selfPoke
                      ? formatSelfPokeText(groupFromName, toSuffix)
                      : formatPokeText(groupFromName, groupToName, toSuffix)
                    : formatPokeText(singleFromName, singleToName, toSuffix);
                // 刚收到的拍一拍轻微上浮淡入；超过 2.5 秒的重渲染不再播放动画。
                const fresh = Date.now() - message.createdAt < 2500;
                // 群聊里只有被拍的人这一行加粗（拍自己时自己也是被拍者）。
                const forMe = isGroup && pokeContent?.toUserId === me.id;
                return (
                  <div className="message-unit" key={message.id}>
                    {showDay && (
                      <div className="date-separator">
                        {dayLabel(message.createdAt)} {formatClock(message.createdAt)}
                      </div>
                    )}
                    {timeSeparator}
                    <div
                      className={`poke-message${fresh ? " is-fresh" : ""}${
                        forMe ? " is-for-me" : ""
                      }`}
                      data-testid="poke-message"
                    >
                      {pokeText}
                    </div>
                  </div>
                );
              }
              if (message.type === "call") {
                return (
                  <div className="message-unit" key={message.id}>
                    {showDay && (
                      <div className="date-separator">
                        {dayLabel(message.createdAt)} {formatClock(message.createdAt)}
                      </div>
                    )}
                    {timeSeparator}
                    <CallRecordRow
                      message={message}
                      own={message.senderId === me.id}
                      onCall={isGroup ? undefined : onCall}
                    />
                  </div>
                );
              }
              if (message.recalledAt) {
                // 撤回文案区分「谁撤回的」：自己 / 对方（单聊）/ 群成员名。
                const recallLabel =
                  message.senderId === me.id
                    ? "你撤回了一条消息"
                    : isGroup
                      ? `${conversation.members?.find((member) => member.id === message.senderId)?.name ?? "群成员"} 撤回了一条消息`
                      : "对方撤回了一条消息";
                return (
                  <div
                    className="message-unit"
                    key={message.id}
                    data-recalled-message-id={message.id}
                  >
                    {showDay && (
                      <div className="date-separator">
                        {dayLabel(message.createdAt)} {formatClock(message.createdAt)}
                      </div>
                    )}
                    {timeSeparator}
                    <div className="recalled-message" data-testid="recalled-message">
                      <Icon name="undo" size={12} />
                      <span>{recallLabel}</span>
                    </div>
                  </div>
                );
              }
              const sender = isGroup
                ? conversation.members?.find((member) => member.id === message.senderId) ??
                  FALLBACK_MEMBER
                : conversation.peer;
              // 双击这条消息的头像拍谁：
              // - 群聊：拍发送者（自己发的消息 → 拍自己）；
              // - 单聊：拍对方（自己的头像不拍，保持第一轮行为）；
              // - AI 助手 / 文件传输助手：不拍。
              const pokeAvatarTarget = !onPokeMember
                ? null
                : message.senderId === me.id
                  ? isGroup
                    ? me.id
                    : null
                  : isGroup || (isDirect && !isAiConversation)
                    ? sender.id
                    : null;
              return (
                <div className="message-unit" key={message.id}>
                  {showDay && (
                    <div className="date-separator">
                      {dayLabel(message.createdAt)} {formatClock(message.createdAt)}
                    </div>
                  )}
                  {timeSeparator}
                  <div
                    className={`message-select-wrap${selectMode ? " selecting" : ""}${
                      selectedIds.has(message.id) ? " selected" : ""
                    }`}
                  >
                    <MessageBubble
                    message={message}
                    own={message.senderId === me.id}
                    sender={sender}
                    ownUser={me}
                    showSenderName={isGroup && message.senderId !== me.id}
                    showStatus={statusFor(message, index)}
                    onOpenImage={(url, mime, origin) => setLightbox({ url, mime, origin })}
                    onOpenFile={setFilePreview}
                    asrEnabled={asrEnabled}
                    transcriptState={transcriptState}
                    onTranscribeVoice={onTranscribeVoice}
                    translateState={translateState}
                    onTranslateMessage={onTranslateMessage}
                    onRetryMessage={(retry) => {
                      // 被对方拉黑：失败消息的「重发」也是发送入口，同样不允许。
                      if (peerBlockedMe) {
                        onNotice(peerBlockedNotice);
                        return;
                      }
                      onRetryMessage(retry);
                    }}
                    onDiscardMessage={onDiscardMessage}
                    onOpenMessageMenu={openMessageMenu}
                    onReactMessage={onReactMessage}
                    onJumpToMessage={jumpToMessage}
                    onNotice={onNotice}
                    onOpenChatRecord={(content) => setRecordViewer(content)}
                    onOpenGiftBox={onOpenGiftBox}
                    onReplayGiftEffect={onReplayGiftEffect}
                    coinName={coinName}
                    sheen={bubbleStyle.effect === "sheen" && bubbleStyle.skin !== "classic"}
                    aiAutoReply={aiReplyIds.has(message.id)}
                    peerIsAi={isAiConversation}
                    // 双击谁的头像就拍谁：群聊可拍任一成员（含自己），单聊只拍对方。
                    onPokeAvatar={
                      pokeAvatarTarget
                        ? () => onPokeMember?.(pokeAvatarTarget)
                        : undefined
                    }
                    />
                    {selectMode && (
                      <button
                        type="button"
                        className="message-select-hit"
                        data-testid={`message-select-row-${message.id}`}
                        aria-label={
                          selectedIds.has(message.id) ? "取消选择这条消息" : "选择这条消息"
                        }
                        aria-pressed={selectedIds.has(message.id)}
                        onClick={() => toggleSelected(message)}
                      >
                        <span className="message-select-check">
                          {selectedIds.has(message.id) ? <Icon name="check" size={12} /> : null}
                        </span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}

            {typing && (
              <div className="message-row other typing-row">
                {isAiConversation ? (
                  <AiAvatar size={30} />
                ) : (
                  <Avatar user={conversation.peer} size={30} viewable />
                )}
                <div className="typing-bubble">
                  <i />
                  <i />
                  <i />
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {selectMode && (
        <div className="message-select-bar" data-testid="message-select-bar">
          <button
            type="button"
            className="select-close"
            onClick={exitSelectMode}
            aria-label="退出多选"
          >
            <Icon name="close" size={13} />
            退出
          </button>
          <span className="select-count">已选 {selectedIds.size} 条</span>
          <button type="button" className="select-all" onClick={toggleSelectAll}>
            {allSelected ? "取消全选" : "全选"}
          </button>
          <span className="select-actions">
            <button
              type="button"
              data-testid="message-select-copy"
              disabled={!selectedIds.size || selectBusy}
              onClick={() => void copySelected()}
            >
              <Icon name="copy" size={13} />
              复制
            </button>
            <button
              type="button"
              data-testid="message-select-forward"
              disabled={!selectedIds.size || selectBusy}
              onClick={openForward}
            >
              <Icon name="send" size={13} />
              转发
            </button>
            <button
              type="button"
              data-testid="message-select-chat-record"
              disabled={!selectedIds.size || selectBusy}
              onClick={openRecordShare}
            >
              <Icon name="book" size={13} />
              转聊天记录
            </button>
            <button
              type="button"
              data-testid="message-select-favorite"
              disabled={!selectedIds.size || selectBusy}
              onClick={favoriteSelected}
            >
              <Icon name="star" size={13} />
              收藏
            </button>
            <button
              type="button"
              className="danger"
              data-testid="message-select-delete"
              disabled={!selectedIds.size || selectBusy}
              onClick={() => void deleteSelected()}
            >
              <Icon name="trash" size={13} />
              删除
            </button>
          </span>
        </div>
      )}

      {isAiConversation && avatar3dOpen ? (
        <div className="ai-avatar3d-panel" data-testid="ai-avatar3d-panel">
          <div className="ai-avatar3d-head">
            <b>3D 角色</b>
            <select
              value={avatar3dChar}
              aria-label="选择 3D 角色"
              onChange={(event) => {
                const next = event.target.value;
                setAvatar3dChar(next);
                try {
                  localStorage.setItem("paopao:ai-avatar3d-char", next);
                } catch {
                  /* 忽略 */
                }
              }}
            >
              {AI_AVATAR_CHARACTERS.map((character) => (
                <option key={character.slug} value={character.slug}>
                  {character.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="ai-avatar3d-close"
              aria-label="收起 3D 角色"
              onClick={() => setAvatar3dOpen(false)}
            >
              ×
            </button>
          </div>
          <iframe
            key={avatar3dChar}
            src={`/paopao-avatar/index.html?embed=1&char=${avatar3dChar}`}
            title="泡泡 AI 助手 3D 角色"
            allow="autoplay"
          />
        </div>
      ) : null}

      <div
        className={`composer-wrap${replyTo || editTarget || emojiOpen ? " has-pending" : ""}${
          selectMode ? " select-mode-hidden" : ""
        }${aiQuotaExhausted ? " ai-user-locked" : ""}`}
        data-composer-active={replyTo || editTarget || emojiOpen ? "true" : undefined}
        data-testid={aiQuotaExhausted ? "ai-user-input-locked" : undefined}
      >
        {replyTo && (
          <div className="composer-reply" data-testid="composer-reply">
            <Icon name="message" size={14} />
            <div>
              <b>回复 {replyTargetName}</b>
              <span>{summarizeMessage(replyTo)}</span>
            </div>
            <button
              type="button"
              aria-label="取消引用"
              onClick={() => setReplyTo(null)}
            >
              <Icon name="close" size={14} />
            </button>
          </div>
        )}
        {!window.isSecureContext && (
          <div className="insecure-banner">
            <Icon name="lock" size={13} />
            当前是 HTTP 地址：语音和通话会被浏览器禁用，请改用 HTTPS 地址
          </div>
        )}
        {recordMode === "voice" && (
          <div className="recording-banner">
            <span className="recording-dot" />
            录音中 {formatDuration(recordSeconds)}
            <span className="recording-hint">点击麦克风结束并发送</span>
            <button className="ghost-btn small" onClick={() => stopRecording(true)}>
              取消
            </button>
          </div>
        )}
        {recordMode === "dictate" && (
          <div className="dictate-banner recording" data-testid="dictate-banner">
            <span className="recording-dot" />
            正在听… {formatDuration(recordSeconds)}
            <span className="recording-hint">点击按钮结束并转文字</span>
            <button className="ghost-btn small" onClick={() => stopRecording(true)}>
              取消
            </button>
          </div>
        )}
        {dictateBusy && (
          <div className="dictate-banner busy">
            <i className="dictate-spinner" aria-hidden="true" />
            正在转文字…
            <span className="recording-hint">识别完成后自动填入输入框</span>
          </div>
        )}
        {uploading && !sendingPhotos && !sendingFiles && (
          <div className="uploading-banner">
            <i />
            正在发送…
          </div>
        )}
        {draftItemCount > 0 && (
          <div className="photo-draft" data-testid="photo-draft">
            <div className="photo-draft-head">
              <span className="photo-draft-title">
                <Icon
                  name={pendingFiles.length ? "paperclip" : "image"}
                  size={14}
                />
                {draftTitle}
              </span>
              <button
                type="button"
                className="photo-draft-clear"
                onClick={clearPendingDraft}
                disabled={sendingDraft}
              >
                清空
              </button>
            </div>
            {pendingPhotos.length > 0 && (
              <div className="photo-draft-list">
                {pendingPhotos.map((photo) => (
                  <div
                    className={`photo-draft-item ${photo.status}`}
                    key={photo.id}
                    data-testid="photo-draft-item"
                  >
                    <button
                      type="button"
                      className="photo-draft-thumb"
                      onClick={(event) =>
                        setLightbox({
                          url: photo.previewUrl,
                          mime: photo.file.type,
                          origin: event.currentTarget.getBoundingClientRect(),
                        })
                      }
                      title={`预览 ${photo.name}`}
                      aria-label={`预览 ${photo.name}`}
                    >
                      <img src={photo.previewUrl} alt={photo.name} />
                      {photo.status === "preparing" && (
                        <span
                          className="photo-draft-spinner"
                          aria-label="正在处理"
                        />
                      )}
                      {photo.status === "error" && (
                        <span
                          className="photo-draft-error"
                          title={photo.error ?? "照片处理失败"}
                        >
                          !
                        </span>
                      )}
                    </button>
                    {!sendingDraft && (
                      <button
                        type="button"
                        className="photo-draft-remove"
                        onClick={() => removePendingPhoto(photo.id)}
                        aria-label={`移除 ${photo.name}`}
                        title="移除"
                      >
                        <Icon name="close" size={12} />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
            {pendingFiles.length > 0 && (
              <div className="photo-draft-files" data-testid="file-draft-list">
                {pendingFiles.map((file) => {
                  const extension = fileExtension(file.name);
                  const category = fileCategory(extension);
                  const badge = extension
                    ? extension.toUpperCase().slice(0, 4)
                    : "FILE";
                  return (
                    <div
                      className={`file-draft-item ${file.status}`}
                      key={file.id}
                      data-testid="file-draft-item"
                      title={
                        file.status === "error"
                          ? `${file.name} · ${file.error ?? "发送失败"}`
                          : undefined
                      }
                    >
                      <span
                        className={`file-badge ${category}`}
                        aria-hidden="true"
                      >
                        {badge}
                      </span>
                      <span className="file-draft-meta">
                        <span className="file-draft-name" title={file.name}>
                          {file.name}
                        </span>
                        <span className="file-draft-size">
                          {formatFileSize(file.size)}
                          {file.status === "error"
                            ? ` · ${file.error ?? "发送失败"}`
                            : ""}
                        </span>
                      </span>
                      {!sendingDraft && (
                        <button
                          type="button"
                          className="file-draft-remove"
                          data-testid="file-draft-remove"
                          onClick={() => removePendingFile(file.id)}
                          aria-label={`移除 ${file.name}`}
                          title="移除"
                        >
                          <Icon name="close" size={12} />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
            <div className="photo-draft-foot">
              <span className="photo-draft-hint" aria-live="polite">
                {draftHint}
              </span>
              <span className="photo-draft-actions">
                {sendingDraft && (
                  <button
                    type="button"
                    className="ghost-btn photo-draft-cancel"
                    data-testid="photo-draft-cancel"
                    onClick={cancelDraftSend}
                    disabled={cancellingSend}
                    title="中止上传，内容留在待发送区可以重试"
                  >
                    {cancellingSend ? "取消中…" : "取消"}
                  </button>
                )}
                <button
                  type="button"
                  className="primary-btn photo-draft-send"
                  data-testid="photo-draft-send"
                  onClick={() => void confirmDraftSend()}
                  disabled={sendingDraft || preparingPhotos || sendableCount === 0}
                >
                  <Icon name="send" size={15} />
                  {sendButtonText}
                </button>
              </span>
            </div>
          </div>
        )}
        {emojiOpen && (
          <StickerPicker
            key={pickerTab}
            initialTab={pickerTab}
            customStickers={customStickers}
            customPacks={customPacks}
            settings={stickerSettings}
            onSendSticker={sendSticker}
            onOpenStudio={() => {
              setEmojiOpen(false);
              setStudioOpen(true);
            }}
            onOpenManager={openStickerManager}
            onInsertEmoji={addEmoji}
            onSendEmojis={sendEmojiBurst}
            onDeleteSticker={removeCustomSticker}
            onStickerImported={(sticker) =>
              setCustomStickers((previous) => [
                sticker,
                ...previous.filter((item) => item.id !== sticker.id),
              ])
            }
            onClose={() => setEmojiOpen(false)}
            onNotice={onNotice}
          />
        )}
        {aiAvailable && isDirect && !isAiConversation && aiComposeOpen && (
          <AiComposePanel
            conversationId={conversation.id}
            peerName={conversation.peer.name}
            draft={text}
            onFill={(value) => {
              setDraft(clampDraft(value));
              setAiComposeOpen(false);
              requestAnimationFrame(() => {
                inputRef.current?.focus();
                inputRef.current?.setSelectionRange(value.length, value.length);
              });
            }}
            onClose={() => setAiComposeOpen(false)}
            onNotice={onNotice}
          />
        )}
        <div className="composer">
          {/* D-02：上翻历史时收到新消息的浮标（输入条正上方，点它平滑回到底部）。 */}
          {newMessages > 0 && (
            <button
              type="button"
              className="new-messages-pill"
              data-testid="new-messages-pill"
              aria-label={`${newMessages} 条新消息，点击回到底部`}
              onClick={scrollToLatest}
            >
              {newMessages} 条新消息 ↓
            </button>
          )}
          {aiAvailable && isDirect && !isAiConversation && !needsPlusSheet && (
            <button
              className={`icon-btn soft ai-entry-btn${aiComposeOpen ? " active" : ""}`}
              title="AI 帮写"
              aria-label="AI 帮写"
              data-testid="ai-entry"
              onClick={() => setAiComposeOpen((open) => !open)}
              disabled={peerBlockedMe}
            >
              <Icon name="spark" size={19} />
            </button>
          )}
          <button
            className={`icon-btn soft${emojiOpen && pickerTab === "emoji" ? " active" : ""}`}
            title="表情"
            aria-label="表情"
            data-sticker-toggle
            onClick={() => openPicker("emoji")}
            disabled={aiQuotaExhausted || peerBlockedMe}
          >
            <Icon name="smile" size={20} />
          </button>
          {/* M-02：手机输入条收敛成 [表情][＋][输入框][发送] 4 个 44px 目标，
              原「表情包 / 附件 / 图片 / 语音 / 语音输入 / AI」入口全部收进「＋」面板。 */}
          {!needsPlusSheet && (
            <button
              className={`icon-btn soft${emojiOpen && pickerTab === "stickers" ? " active" : ""}`}
              title="表情包"
              aria-label="表情包"
              data-sticker-toggle
              onClick={() => openPicker("stickers")}
              disabled={aiQuotaExhausted || peerBlockedMe}
            >
              <Icon name="spark" size={19} />
            </button>
          )}
          {needsPlusSheet && (
            <button
              className={`icon-btn soft composer-plus${composerSheetOpen ? " active" : ""}`}
              title="更多功能"
              aria-label="更多功能"
              data-testid="composer-plus"
              onClick={() => setComposerSheetOpen((open) => !open)}
              disabled={aiQuotaExhausted}
            >
              <Icon name="plus" size={20} />
            </button>
          )}
          {!needsPlusSheet && (
            <>
              <button
                className="icon-btn soft"
                title={attachFileTitle}
                aria-label={attachFileTitle}
                data-testid="attach-file"
                onClick={() => fileInputRef.current?.click()}
                disabled={uploading || recording || aiQuotaExhausted || peerBlockedMe}
              >
                <Icon name="paperclip" size={19} />
              </button>
              <button
                className="icon-btn soft"
                title="发送图片"
                aria-label="发送图片"
                onClick={() => imageInputRef.current?.click()}
                disabled={uploading || recording || aiQuotaExhausted || peerBlockedMe}
              >
                <Icon name="image" size={19} />
              </button>
            </>
          )}
          <input
            ref={imageInputRef}
            type="file"
            accept="image/*"
            hidden
            onChange={(event) => void pickImage(event.target.files?.[0])}
          />
          <input
            ref={fileInputRef}
            type="file"
            multiple
            data-testid="file-input"
            hidden
            onChange={(event) => void pickFiles(event.target.files)}
          />
          {!needsPlusSheet && (
            <>
              <button
                className={`icon-btn soft${recordMode === "voice" ? " recording" : ""}`}
                title={
                  recordMode === "voice"
                    ? "结束录音并发送"
                    : recordMode === "dictate"
                      ? "正在语音输入"
                      : "发送语音"
                }
                aria-label={recordMode === "voice" ? "结束录音并发送" : "发送语音"}
                onClick={toggleVoiceRecording}
                disabled={
                  uploading ||
                  recordMode === "dictate" ||
                  dictateBusy ||
                  aiQuotaExhausted ||
                  peerBlockedMe
                }
              >
                <Icon name={recordMode === "voice" ? "pause" : "mic"} size={19} />
              </button>
              <button
                className={`icon-btn soft dictate-btn${
                  recordMode === "dictate" ? " recording" : ""
                }`}
                data-testid="dictate-btn"
                title={
                  !asrEnabled
                    ? "当前环境不支持语音转文字"
                    : recordMode === "dictate"
                      ? "结束并转文字"
                      : dictateBusy
                        ? "正在转文字…"
                        : "语音输入"
                }
                aria-label="语音输入"
                onClick={toggleDictate}
                disabled={
                  uploading ||
                  !asrEnabled ||
                  recordMode === "voice" ||
                  dictateBusy ||
                  aiQuotaExhausted ||
                  peerBlockedMe
                }
              >
                <Icon name="textMic" size={19} />
              </button>
            </>
          )}
          <textarea
            ref={inputRef}
            rows={1}
            value={text}
            disabled={aiQuotaExhausted}
            placeholder={
              aiQuotaExhausted
                ? "今日 AI 额度已用完，明天 0 点重置"
                : isAiConversation
                  ? compactComposer
                    ? "和 AI 助手聊聊…"
                    : "和泡泡 AI 助手聊聊，或输入 /帮助"
                  : isAssistant
                    ? compactComposer
                      ? "发文件…"
                      : "给自己发个文件…"
                    : compactComposer
                      ? "说点什么…"
                      : isGroup
                        ? "在群里说点什么…"
                        : `和${conversation.peer.name}说点什么…`
            }
            onChange={(event) => handleChange(event.target.value)}
            onCompositionStart={() => {
              composingRef.current = true;
            }}
            onCompositionEnd={(event) => {
              composingRef.current = false;
              // 拼写期间没有截断，选词结束后统一收口到上限。
              setDraft(clampDraft(event.currentTarget.value));
            }}
            onKeyDown={(event) => {
              if (isComposingEvent(event.nativeEvent)) return;
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                send();
                return;
              }
              // 空输入框按 ↑：编辑自己上一条文本消息；有草稿 / 正在回复时不抢按键。
              if (event.key === "ArrowUp" && !event.shiftKey && !event.altKey) {
                if (event.metaKey || event.ctrlKey) return;
                if (text.trim() || replyTo || editTarget) return;
                const lastOwn = findLastOwnTextMessage();
                if (!lastOwn) return;
                event.preventDefault();
                editMessage(lastOwn);
              }
            }}
            onBlur={() => onTyping(false)}
          />
          <button
            className="send-btn"
            onClick={send}
            disabled={!text.trim() || uploading || recording || aiQuotaExhausted}
            aria-label="发送"
            title="发送"
          >
            <Icon name="send" size={19} />
          </button>
        </div>
        <div
          className={`composer-hint${draftChars >= counterFrom ? " with-count" : ""}`}
        >
          <span className="composer-hint-text">
            <span className="composer-hint-keys">
              Enter 发送 · Shift + Enter 换行
            </span>
            {draftChars >= counterFrom && (
              <span
                className={`char-count${draftChars >= inputLimit ? " limit" : ""}`}
                data-testid="composer-count"
                aria-live="polite"
              >
                {draftChars}/{inputLimit}
              </span>
            )}
          </span>
          <span
            className="secure-hint"
            title={
              window.location.protocol === "https:"
                ? "浏览器到Paopao 服务器之间用 HTTPS 加密传输；消息在服务器上仍以可读形式存储，不是端到端加密"
                : "当前是本机 / 局域网 HTTP 连接，正式站点使用 HTTPS"
            }
          >
            <Icon name="lock" size={12} />{" "}
            {window.location.protocol === "https:" ? "HTTPS 加密传输" : "本地连接"}
          </span>
        </div>
      </div>

      {/* M-02：手机输入条「＋」展开的底部面板（图片 / 文件 / 语音 / 语音输入 / AI 帮写）。 */}
      <ChatActionSheet
        open={needsPlusSheet && composerSheetOpen}
        title="更多功能"
        testid="composer-sheet"
        sections={composerSheetSections}
        onClose={() => setComposerSheetOpen(false)}
      />

      <Fireworks run={fireworksRun} />

      <ComicEffect kind={comicKind} run={comicRun} />

      {/* 送礼特效（真送出）：在聊天面板里播；预览模式在 App 层级全屏播放。 */}
      {giftEffect && !giftEffect.preview ? (
        <GiftEffect request={giftEffect} onDone={onGiftEffectDone ?? (() => undefined)} />
      ) : null}

      <BirthdayCake run={birthdayRun} phrase={birthdayPhrase} />

      {messageMenu && menuMessage && (
        <div
          className="message-menu"
          role="menu"
          data-testid="message-menu"
          ref={messageMenuRef}
          style={{ left: messageMenu.x, top: messageMenu.y }}
        >
          <div className="message-menu-emoji" role="group" aria-label="快速回应">
            {["👍", "❤️", "😂", "😮", "😢"].map((emoji) => (
              <button
                key={emoji}
                type="button"
                className="message-menu-emoji-btn"
                onClick={() => reactToMessage(menuMessage, emoji)}
                aria-label={`回应 ${emoji}`}
              >
                {emoji}
              </button>
            ))}
          </div>
          {menuMessage.type === "text" && (
            <button role="menuitem" onClick={() => void copyMessage(menuMessage)}>
              <Icon name="copy" size={16} />
              复制
            </button>
          )}
          {menuMessage.type === "text" && (
            <button
              role="menuitem"
              data-testid="message-menu-translate"
              onClick={() => onTranslateMessage(menuMessage)}
            >
              <Icon name="globe" size={16} />
              翻译
            </button>
          )}
          <button role="menuitem" onClick={() => quoteMessage(menuMessage)}>
            <Icon name="message" size={16} />
            引用
          </button>
          {!isAiConversation && (
            <button role="menuitem" onClick={() => enterSelectMode(menuMessage)}>
              <Icon name="checks" size={16} />
              多选
            </button>
          )}
          <button
            role="menuitem"
            onClick={() => favoriteMessage(menuMessage)}
          >
            <Icon name="star" size={16} />
            {menuMessage.favorited ? "取消收藏" : "收藏"}
          </button>
          {menuMessage.senderId === me.id && menuMessage.type === "text" && (
            <button role="menuitem" onClick={() => editMessage(menuMessage)}>
              <Icon name="pencil" size={16} />
              编辑
            </button>
          )}
          {menuMessage.senderId === me.id && canRecallMessage(menuMessage, me.id) && (
            <button role="menuitem" onClick={recallSelectedMessage}>
              <Icon name="undo" size={16} />
              撤回
            </button>
          )}
          <button
            role="menuitem"
            className="danger"
            onClick={() => deleteForMe(menuMessage)}
          >
            <Icon name="trash" size={16} />
            仅自己删除
          </button>
          <span className="message-menu-hint">
            逐条删除只影响你这边，对方不受影响
          </span>
        </div>
      )}

      <Modal
        open={Boolean(editTarget)}
        title="编辑消息"
        subtitle="修改后对方会实时看到新内容"
        onClose={() => {
          if (!savingEdit) setEditTarget(null);
        }}
        width="sm"
        footer={
          <div className="remark-foot">
            <button
              type="button"
              className="ghost-btn"
              onClick={() => setEditTarget(null)}
              disabled={savingEdit}
            >
              取消
            </button>
            <button
              type="button"
              className="primary-btn"
              data-testid="message-edit-save"
              disabled={
                savingEdit ||
                !editText.trim() ||
                editText.trim() === editTarget?.content
              }
              onClick={() => {
                if (!editTarget) return;
                const next = editText.trim();
                setSavingEdit(true);
                void onEditMessage(editTarget, next)
                  .then((ok) => {
                    if (ok) setEditTarget(null);
                  })
                  .finally(() => setSavingEdit(false));
              }}
            >
              {savingEdit ? "保存中…" : "保存"}
            </button>
          </div>
        }
      >
        <label className="field">
          <span>内容</span>
          <textarea
            value={editText}
            onChange={(event) => setEditText(event.target.value.slice(0, MESSAGE_TEXT_MAX))}
            rows={5}
            autoFocus
            data-testid="message-edit-input"
          />
          <em className="field-counter">
            {countMessageChars(editText)}/{MESSAGE_TEXT_MAX}
          </em>
        </label>
        {editTarget?.editedAt ? (
          <p className="modal-note">这条消息已经编辑过 {editTarget.editCount ?? 1} 次</p>
        ) : null}
      </Modal>

      <PhotoPreview
        url={lightbox?.url ?? null}
        mime={lightbox?.mime}
        origin={lightbox?.origin}
        onClose={() => setLightbox(null)}
      />

      {filePreview && (
        <Suspense fallback={null}>
          <FilePreview file={filePreview} onClose={() => setFilePreview(null)} />
        </Suspense>
      )}

      <StickerManager
        open={managerOpen}
        initialView={managerView}
        onClose={() => {
          setManagerOpen(false);
          void refreshStickerData();
        }}
        onChanged={() => {
          void refreshStickerData();
        }}
        onOpenStudio={() => {
          setManagerOpen(false);
          setStudioOpen(true);
        }}
        onNotice={onNotice}
      />

      <StickerStudio
        open={studioOpen}
        onClose={() => setStudioOpen(false)}
        onCreated={handleStickerCreated}
        onNotice={onNotice}
      />

      <AiUserApiModal
        open={aiUserApiOpen}
        userId={me.id}
        aiConfig={aiConfig}
        aiUserStatus={aiUserStatus}
        onSave={saveAiUserApiConfig}
        onTest={testAiConfig}
        onClear={clearAiUserApiConfig}
        onSaveLocalMode={saveAiUserLocalModeConfig}
        onClearLocalMode={clearAiUserLocalModeConfig}
        onClose={() => setAiUserApiOpen(false)}
      />

      <AiAutoReplyModal
        open={aiAutoOpen}
        peerName={conversation.peer.name}
        settings={aiAutoSettings}
        leaveStatus={aiLeaveStatus}
        saving={aiAutoSaving}
        aiConfig={aiConfig}
        onSaveConfig={saveMyAiConfig}
        onTestConfig={testAiConfig}
        onClearConfig={clearMyAiConfig}
        onClose={() => setAiAutoOpen(false)}
        onSave={(patch) => {
          const turningRetortOn =
            (patch.retort ?? "off") !== "off" &&
            (aiAutoSettings?.retort ?? "off") === "off";
          if (turningRetortOn) {
            setAiRetortConfirm({ mode: "settings", pending: patch });
            return;
          }
          persistAiAutoReply(patch);
        }}
      />

      <MessageForwardDialog
        open={forwardOpen}
        conversations={conversations}
        excludeConversationId={conversation.id}
        messageCount={forwardableSelected.length}
        busy={selectBusy}
        onClose={() => setForwardOpen(false)}
        onConfirm={(targets) => void forwardSelected(targets)}
      />

      <MessageForwardDialog
        open={recordShareOpen}
        mode="record"
        conversations={conversations}
        excludeConversationId={conversation.id}
        messageCount={forwardableSelected.length}
        busy={selectBusy}
        onClose={() => setRecordShareOpen(false)}
        onConfirm={(targets) => void shareAsChatRecord(targets)}
      />

      <ChatRecordModal
        open={Boolean(recordViewer)}
        content={recordViewer}
        onClose={() => setRecordViewer(null)}
        onOpenImage={(url, mime, origin) => setLightbox({ url, mime, origin })}
        onOpenFile={setFilePreview}
        onNotice={onNotice}
      />

      <AiRetortConfirmModal
        open={Boolean(aiRetortConfirm)}
        mode={aiRetortConfirm?.mode ?? "settings"}
        flood={aiRetortConfirm?.flood}
        defaultLevel={
          aiAutoSettings?.retort && aiAutoSettings.retort !== "off"
            ? aiAutoSettings.retort
            : "sharp"
        }
        busy={aiAutoSaving}
        onClose={() => setAiRetortConfirm(null)}
        onConfirm={handleAiRetortConfirm}
      />
    </main>
  );
}
