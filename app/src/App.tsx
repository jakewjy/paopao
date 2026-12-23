import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import type { MoodKey } from "../../shared/moods.ts";
import {
  LOVE_SPACE_NAME,
  LOVE_SPACE_TAGLINE,
  loveEventToast,
  type LoveUpdatedEvent,
} from "../../shared/love.ts";
import {
  BUILTIN_RELATIONSHIP_MODES,
  relationshipDefinitionOf,
  relationshipModeRank,
  type CustomRelationshipMode,
  type RelationshipMode,
  type RelationshipModeIcon,
} from "../../shared/relationships.ts";
import {
  handoverReasonSpec,
  type RelationshipArchive,
  type RelationshipHandoverReason,
} from "../../shared/relationshipHandover.ts";
import * as api from "./api.ts";
import { playEffectSound } from "./effectSounds";
import { birthdayCakePhrase } from "./birthdayCakeSpec.ts";
import { useConfirm } from "./confirm";
import { ApiError } from "./api.ts";
import {
  announceSessionChanged,
  forgetAccount,
  rememberAuth,
  rememberCurrentSession,
  refreshAccountProfile,
  signOutAccount,
} from "./accounts.ts";
import { AddContactModal } from "./components/AddContactModal";
import { AiPet } from "./components/AiPet";
import { AuthScreen } from "./components/AuthScreen";
import { BootScreen } from "./components/BootScreen";
import { CallOverlay } from "./components/CallOverlay";
import { AvatarPreviewProvider } from "./components/AvatarPreview";
import { ChatView } from "./components/ChatView";
import { CoupleCertificateModal, type CoupleCertificateArtifact } from "./components/CoupleCertificateModal";
import { DynamicIsland, type IslandMessage, type IslandState } from "./components/DynamicIsland";
import { ChatStyleModal } from "./components/ChatStyleModal";
import { ChatBackgroundModal } from "./components/ChatBackgroundModal";
import { CoinCenter } from "./components/CoinCenter";
import { FestivalEffect } from "./components/FestivalEffect";
import { GiftBoxModal } from "./components/GiftBoxModal";
import { GiftAchievementsModal } from "./components/GiftAchievementsModal";
import { newlyUnlockedAchievements, markAchievementsSeen } from "./giftAchievements";
import { GiftEffect, type GiftEffectRequest } from "./components/GiftEffect";
import {
  collectUnseenGiftEffects,
  giftEffectFromMessage,
  loadPendingGiftEffects,
  loadSeenGiftEffects,
  savePendingGiftEffects,
  saveSeenGiftEffects,
  type PendingGiftEffect,
} from "./incomingGiftEffects.ts";
import { EdgeSwipe } from "./components/EdgeSwipe";
import { PanelResizeHandle } from "./components/PanelResizeHandle";
import { OnboardingInvite, type OnboardingFinish } from "./components/OnboardingInvite";
import { RelationshipPanel } from "./components/RelationshipPanel";
import { CreateGroupModal } from "./components/CreateGroupModal";
import { GroupCallOverlay } from "./components/GroupCallOverlay";
import { GroupInfoModal } from "./components/GroupInfoModal";
import { GameInviteBanner } from "./components/GameInviteBanner";
import { MiniAppsView } from "./components/miniapps/MiniAppsView";
import { ContentReportModal, type ContentReportTarget } from "./components/ContentReportModal";
import { ConversationSettingsModal } from "./components/ConversationSettingsModal";
import { PokeOverrideModal } from "./components/PokeOverrideModal";
import { FriendRemarkModal } from "./components/FriendRemarkModal";
import { FavoritesModal } from "./components/FavoritesModal";
import { FriendsMoodModal } from "./components/FriendsMoodModal";
import { ModerationModal } from "./components/ModerationModal";
import { MomentComposer } from "./components/MomentComposer";
import { MomentSettingsModal } from "./components/MomentSettingsModal";
import { MomentsView } from "./components/MomentsView";
import { NearbyView } from "./components/NearbyView";
import { AnonymousWallView } from "./components/AnonymousWallView";
import { LoveSpaceView } from "./components/LoveSpaceView";
import { ReminderCenter } from "./components/ReminderCenter";
import { MoodPicker } from "./components/MoodPicker";
import { ReportModal } from "./components/ReportModal";
import { AccountSwitchModal } from "./components/AccountSwitchModal";
import { SettingsModal } from "./components/SettingsModal";
import { Sidebar } from "./components/Sidebar";
import { SearchPalette, type PaletteAction } from "./components/SearchPalette";
import { ShortcutHelp } from "./components/ShortcutHelp";
import {
  formatCombo,
  isComposingEvent,
  isEditableTarget,
  matchesCombo,
} from "./shortcuts.ts";
import { useCall } from "./hooks/useCall";
import { useBackStack } from "./hooks/useBackStack.ts";
import { useCallAlerts } from "./hooks/useCallAlerts";
import { useDevice } from "./hooks/useDevice";
import { useGroupCall } from "./hooks/useGroupCall";
import { PANEL_WIDTH, SIDEBAR_WIDTH, usePanelResize } from "./hooks/usePanelResize";
import { usePersistentFlag } from "./hooks/usePersistentFlag";
import {
  rememberAsrFeature,
  transcribeMessageMedia,
  transcribeRecordedMedia,
  transcribeRecording,
} from "./asr.ts";
import { backOneNavLayer, hasNavLayer } from "./navHistory.ts";
import {
  clearAllNotifications,
  clearConversationNotification,
  getDesktopBridge,
  loadNotifyPrefs,
  notifyAnnouncement,
  notifyIncomingMessage,
  notifyReminder,
  saveNotifyPrefs,
  setNotificationOpenHandler,
  setUnreadBadge,
  shouldNotifyMessage,
  type NotifyPrefs,
  type WindowState,
} from "./notifications.ts";
import { isReminderDue } from "../../shared/reminders.ts";
import { findMiniGame, type MiniGameId } from "../../shared/miniapps.ts";
import {
  COIN_AI_ASSISTANT_PING_INTERVAL_MS,
  COIN_MINI_GAME_HOUR_PING_INTERVAL_MS,
  DEFAULT_AVATAR_NAME,
  DEFAULT_COIN_NAME,
  coinReasonLabel,
  type CoinSummary,
} from "../../shared/coins.ts";
import { getStoredAppearance, subscribeAppearance } from "./appearance";
import { getStoredTheme, subscribeTheme } from "./theme";
import {
  isAiAssistantUserId,
  type AiUserStatus,
} from "../../shared/aiUser.ts";
import { parseGiftMessageContent } from "../../shared/gifts.ts";
import {
  POKE_PREVIEW_TEXT,
  POKE_SETTINGS_TOAST_HINT,
  formatPokeNotice,
  parsePokeMessageContent,
  type PokeOverride,
} from "../../shared/pokes.ts";
import {
  fetchAiUserStatus,
  postAiUserLocalReply,
  saveAiUserLocalMode,
  aiTranslate,
} from "./ai.ts";
import { getTranslateTarget } from "./translate.ts";
import {
  readAiLocalModelConfig,
  runLocalChat,
  type AiLocalChatMessage,
} from "./aiLocal.ts";
import { publishGameEvent } from "./gameBus.ts";
import { DEFAULT_MOOD_CARE } from "./moodCare.ts";
import { BUILD_ID, fetchServerBuildId } from "./version.ts";
import { rememberMediaBlob } from "./mediaCache.ts";
import {
  initMessageSounds,
  playMessageSound,
  preloadMessageSound,
} from "./messageSounds.ts";
import { prewarmIceServers } from "./rtc.ts";
import { disablePush, enablePush, pushSupported, refreshPushSubscription } from "./push.ts";
import type {
  Announcement,
  AsrFeature,
  AvatarUser,
  BatchSendOptions,
  Bootstrap,
  CallType,
  Conversation,
  MediaUpload,
  Message,
  MessageSearchHit,
  MessageTranscript,
  FileSendResult,
  GiftFriendIntimacy,
  GiftSendResponse,
  MiniGameInvite,
  OnlineMiniGameId,
  Moment,
  MomentComment,
  MomentFeedScope,
  MomentProfileRelation,
  MomentSettings,
  OutgoingFile,
  OutgoingPhoto,
  PhotoSendResult,
  RelationshipState,
  Reminder,
  ReminderCenterData,
  StickerRef,
  User,
} from "./types.ts";
import { isConversationMuted, muteStatusLabel } from "./utils.ts";
import { ChatSocket, type ServerEvent, type WsStatus } from "./ws";

type ModalName = "add" | "settings" | "report" | "createGroup" | "groupInfo" | null;

/**
 * 主视图状态：聊天 / 朋友圈 / 附近的人 / 小程序 / 恋爱空间。
 *
 * 以前这个联合类型在 view、viewRef、momentsReturnView 三处各写一遍，
 * 每加一个整页视图都要全文件搜一遍；现在收敛成一处，新增页面只改这里。
 */
type AppView = "chat" | "moments" | "nearby" | "mini" | "love" | "admin";

/** 语音转文字在 UI 里的三态，供 ChatView 渲染。 */
type TranscriptUiState = {
  status: "pending" | "done" | "error";
  text?: string;
  error?: string;
  engine?: string;
  lang?: string;
};

/** 消息翻译在 UI 里的三态，供 ChatView 渲染。 */
type TranslateUiState = {
  status: "pending" | "done" | "error";
  text?: string;
  error?: string;
  from?: string;
  to?: string;
};

/** 处理过的本地推理 requestId：同一台设备只推理一次，多端派发时不会重复调用本地模型。 */
const handledAiUserLocalRequests = new Set<string>();

/**
 * WS `ai-user:local-request`：浏览器直连用户本机跑的 OpenAI 兼容服务推理一次，
 * 再把结果（或失败原因）POST 回服务端（AI_USER_ASSISTANT_SPEC.md §6.6.2）。
 *
 * 为什么放在 App 的 WS 处理里：本地模型是**设备级**能力，和当前正在看哪个会话无关。
 * 手机端发消息时，在线的电脑浏览器要能代为推理；同一 requestId 只处理一次。
 *
 * 不管有没有本地配置都必须回 `local-reply`：服务端要收齐「所有在线设备都报错」
 * 才能快速回落到服务端 AI / 固定提示，不回复只能干等超时。
 */
async function handleAiUserLocalRequest(
  event: ServerEvent,
  userId: string | null,
): Promise<void> {
  const requestId = typeof event.requestId === "string" ? event.requestId : "";
  if (!requestId || handledAiUserLocalRequests.has(requestId)) return;
  handledAiUserLocalRequests.add(requestId);
  // 页面开很久时避免集合无限增长：requestId 只用一次，超过 200 个直接清空。
  if (handledAiUserLocalRequests.size > 200) handledAiUserLocalRequests.clear();

  const reply = (payload: { text?: string; error?: string }) =>
    postAiUserLocalReply({ requestId, ...payload }).catch(() => undefined);

  const rawMessages: unknown[] = Array.isArray(event.messages) ? event.messages : [];
  const messages: AiLocalChatMessage[] = [];
  for (const item of rawMessages) {
    if (!item || typeof item !== "object") continue;
    const role = (item as { role?: unknown }).role;
    const content = (item as { content?: unknown }).content;
    if (
      (role === "system" || role === "user" || role === "assistant") &&
      typeof content === "string"
    ) {
      messages.push({ role, content });
    }
  }
  if (messages.length === 0) {
    await reply({ error: "invalid-local-request" });
    return;
  }

  // 只读当前登录账号在这台设备上的配置（换账号不会误用上一个账号的本地模型）。
  const config = userId ? readAiLocalModelConfig(userId) : null;
  if (!config) {
    await reply({ error: "no-local-config" });
    return;
  }

  const result = await runLocalChat(config, messages, {
    maxTokens:
      typeof event.maxTokens === "number" ? event.maxTokens : undefined,
    temperature:
      typeof event.temperature === "number" ? event.temperature : undefined,
    timeoutMs:
      typeof event.timeoutMs === "number" ? event.timeoutMs : undefined,
  });
  if (result.ok) {
    await reply({ text: result.text });
  } else {
    await reply({ error: result.error });
  }
}

/**
 * 会话列表排序（和服务端 listConversations 完全一致，服务端才是权威）：
 * 文件传输助手永远第一；然后置顶组；最后普通组；后两组组内都按最后一条消息时间倒序，
 * 没有消息的会话按 0 算。
 */
function sortConversations(items: Conversation[]): Conversation[] {
  return [...items].sort((a, b) => {
    if (a.kind === "assistant") {
      return b.kind === "assistant" ? 0 : -1;
    }
    if (b.kind === "assistant") return 1;
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    const at = a.lastMessage?.createdAt ?? 0;
    const bt = b.lastMessage?.createdAt ?? 0;
    return bt - at;
  });
}

/**
 * 关系列表排序：内置模式按「情侣 → 兄弟 → 闺蜜 → 家人」的固定顺序（和服务端一致），
 * 自建关系按「我的模板」的创建时间排在内置之后；同时过滤掉 active=false 的占位状态。
 * 对方用 ta 自己创建的模式绑定时，这个模式不在我的模板里，统一排到自建组最后。
 */
function sortRelationships(
  items: RelationshipState[],
  customModes: CustomRelationshipMode[] = [],
): RelationshipState[] {
  const customOrder = new Map(
    customModes.map((mode, index) => [mode.id, index] as const),
  );
  const order = (mode?: string) => {
    const rank = relationshipModeRank(mode);
    if (rank < BUILTIN_RELATIONSHIP_MODES.length) return rank;
    const index = mode ? customOrder.get(mode) : undefined;
    return index === undefined
      ? 10000
      : BUILTIN_RELATIONSHIP_MODES.length * 100 + index;
  };
  return items
    .filter((item) => item.active)
    .sort((a, b) => order(a.mode) - order(b.mode));
}

/**
 * 聊天记录每页条数（服务端上限 100）。打开会话先加载最近一页，
 * 往上滚 / 点「查看更早的消息」时以当前最早一条的 seq 为游标继续翻。
 */
const MESSAGE_PAGE_SIZE = 100;

/**
 * 拍一拍的本地节流（毫秒）。
 *
 * 双击判定由 Avatar 负责（一次双击只回调一次），这里再挡一层连点；
 * 比服务端 POKE_COOLDOWN_MS（2 秒）短，所以本地只挡「明显重复」的请求，
 * 真的拍太快时由服务端 429 文案兜底。
 */
const POKE_THROTTLE_MS = 1200;

/** 引用条在本地乐观消息里用的摘要，口径和服务端 replyPreviewOf 保持一致。 */
function replyPreviewOf(message: Message): string {
  if (message.type === "poke") return POKE_PREVIEW_TEXT;
  if (message.type === "image") return "[图片]";
  if (message.type === "voice") return "[语音]";
  if (message.type === "sticker") return "[表情]";
  if (message.type === "poll") return "[投票]";
  if (message.type === "call") return "[通话]";
  if (message.type === "gift") return "[礼物]";
  if (message.type === "chat_record") return "[聊天记录]";
  if (message.type === "file") {
    try {
      const parsed = JSON.parse(message.content) as { name?: unknown };
      return typeof parsed.name === "string" && parsed.name
        ? `[文件] ${parsed.name}`
        : "[文件]";
    } catch {
      return "[文件]";
    }
  }
  return Array.from(message.content.replace(/\s+/g, " ").trim())
    .slice(0, 80)
    .join("");
}

function uuid(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `tmp-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

/**
 * 合并补拉回来的消息：按 clientMsgId（优先）或 id 去重，
 * 服务端版本替换本地乐观消息，再按 seq 升序排好。
 */
function mergeMessages(existing: Message[], incoming: Message[]): Message[] {
  const byKey = new Map<string, Message>();
  for (const message of existing) {
    byKey.set(message.clientMsgId ? `c:${message.clientMsgId}` : `i:${message.id}`, message);
  }
  for (const message of incoming) {
    byKey.set(message.clientMsgId ? `c:${message.clientMsgId}` : `i:${message.id}`, message);
  }
  return [...byKey.values()].sort((a, b) => a.seq - b.seq);
}

function BootErrorScreen({
  message,
  onRetry,
  onLogout,
}: {
  message: string;
  onRetry: () => void;
  onLogout: () => void;
}) {
  return (
    <div className="boot-screen">
      <span className="brand-mark large" aria-hidden="true">
        <i />
        <i />
      </span>
      <h1>Paopao</h1>
      <p className="boot-error-text">{message}</p>
      <div className="boot-error-actions">
        <button className="primary-btn" onClick={onRetry}>
          重新连接
        </button>
        <button className="ghost-btn" onClick={onLogout}>
          退出登录
        </button>
      </div>
    </div>
  );
}

export default function App() {
  // 设备识别结果：视口、横竖屏、触屏、软键盘变化时都会更新。
  // 布局判断统一走 device.twoPane / device.band，不再各写一份 innerWidth 判断。
  const device = useDevice();
  const deviceRef = useRef(device);
  deviceRef.current = device;
  // 应用内确认框（D-03）：替换浏览器原生 confirm，危险操作统一走 Modal。
  const confirm = useConfirm();

  const [token, setTokenState] = useState<string | null>(() => api.getToken());
  const [booting, setBooting] = useState(Boolean(token));
  const [bootError, setBootError] = useState<string | null>(null);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [me, setMe] = useState<User | null>(null);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  /** 当前用户所有生效关系（每种模式最多 1 段），由 bootstrap / 实时事件维护。 */
  const [relationships, setRelationships] = useState<RelationshipState[]>([]);
  /** 当前用户创建的自建关系模板（名字 + 图标 + 颜色，最多 6 种）。 */
  const [customModes, setCustomModes] = useState<CustomRelationshipMode[]>([]);
  // 关系排序要用模板顺序，但 applyRelationships 是稳定引用；用 ref 拿最新值。
  const customModesRef = useRef<CustomRelationshipMode[]>([]);
  /** 关系档案（解除后的关系，默认保留 30 天）；bootstrap 下发，实时事件后重拉。 */
  const [archives, setArchives] = useState<RelationshipArchive[]>([]);
  /** 情侣模式那一段（兼容朋友圈 / 设置页等按「情侣」语义取数据的组件）。 */
  const [couple, setCouple] = useState<RelationshipState>({ active: false });
  const [activeId, setActiveId] = useState<string | null>(null);
  // 全局搜索点「聊天记录」结果时，要等消息写进 messages 之后才能滚动定位：
  // 先把目标消息 id 交给 ChatView，它滚完 / 高亮完再回调清空。
  const [focusMessageId, setFocusMessageId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Record<string, Message[]>>({});
  const [loadingMessages, setLoadingMessages] = useState(false);
  // 打开会话时历史消息没拉下来（超时 / 断网）的会话。聊天页据此显示
  // 「聊天记录加载失败 · 重新加载」，而不是退回空白或「开始聊天吧」。
  const [messageLoadError, setMessageLoadError] = useState<Record<string, boolean>>(
    {},
  );
  // 每个会话的聊天记录翻页状态：hasMore=更早还有消息，loading=正在拉上一页。
  const [messageHistory, setMessageHistory] = useState<
    Record<string, { hasMore: boolean; loading: boolean }>
  >({});
  const [online, setOnline] = useState<Set<string>>(new Set());
  const [typing, setTyping] = useState<Record<string, boolean>>({});
  const [wsStatus, setWsStatus] = useState<WsStatus>("connecting");
  /** 灵动岛状态：映射 wsStatus → online/connecting/idle */
  const islandState: IslandState =
    wsStatus === "open"
      ? "online"
      : wsStatus === "connecting"
        ? "connecting"
        : "idle";
  /** 灵动岛最新消息（新消息到了就展开 5 秒） */
  const [islandMsg, setIslandMsg] = useState<IslandMessage | null>(null);
  /** Toast 三态：info=默认 / success=绿（成功）/ error=红（失败）/ warning=橙（警告）
   *  签名兼容：showToast(text) 或 showToast(text, duration) 或 showToast(text, type) 或 showToast(text, type, duration) */
  type ToastType = "info" | "success" | "error" | "warning";
  type ToastState = { text: string; type: ToastType } | null;
  const [toast, setToast] = useState<ToastState>(null);
  /**
   * 金币总览（余额 / 签到 / 今日任务 / 商店）。
   * null = 还没拿到（金币后端不可用或网络抖动）：所有入口静默降级，
   * 拿到后侧栏胶囊、金币中心、小程序商店、宠物快捷卡共享同一份数据。
   */
  const [coinSummary, setCoinSummary] = useState<CoinSummary | null>(null);
  /** 金币中心弹窗开关（桌面居中 / 手机底部浮层，关闭走 Modal 自己的 Esc / 遮罩）。 */
  const [coinCenterOpen, setCoinCenterOpen] = useState(false);
  /**
   * 好友礼物与亲密度：
   * - giftOpen / giftTarget：送礼物弹窗开关与从聊天进入时预选的好友 id；
   * - giftFriends：好友亲密度快照（userId → 快照），聊天头部徽章与送礼弹窗共用，
   *   登录后从 GET /api/gifts/summary 填充，之后由 intimacy:updated 实时事件维护。
   */
  const [giftOpen, setGiftOpen] = useState(false);
  /** 「不显示该聊天」：只在会话列表里隐藏，不删好友、不清聊天记录（2026-11-30，参考微信）。
   *  权威状态在服务端（多设备一致），localStorage 只做首屏缓存；
   *  新消息到达 / 从联系人打开会话时自动恢复显示。 */
  const [hiddenConversationIds, setHiddenConversationIds] = useState<string[]>([]);
  /** 同一份数据的 ref：乐观更新 / 回滚要读到"当前最新"，不能等下一次 render。 */
  const hiddenConversationIdsRef = useRef<string[]>([]);
  /** 礼物成就面板（2026-11-30）：从送礼物弹窗进入。 */
  const [giftAchievementsOpen, setGiftAchievementsOpen] = useState(false);
  const [giftTarget, setGiftTarget] = useState<string | null>(null);
  /**
   * 送礼特效：送出成功后播放该礼物专属动画（GiftEffect），预览时也是同一条通道。
   * 每次播放换一个新 key（时间戳）→ 连送同一件礼物也会重新播；
   * onDone 里置空，浮层卸载后不影响弹窗 / 聊天等其它界面。
   */
  const [giftEffect, setGiftEffect] = useState<GiftEffectRequest | null>(null);
  const giftEffectRef = useRef<GiftEffectRequest | null>(null);
  giftEffectRef.current = giftEffect;
  /**
   * 收礼方特效队列：礼物是对方实时送来 / 我离线时送来两种情况，都先记下来，
   * 等用户真的打开那个会话再播。seen 按 messageId 去重，刷新也不会重播。
   */
  const [pendingGiftEffects, setPendingGiftEffects] = useState<PendingGiftEffect[]>([]);
  const [seenGiftEffectIds, setSeenGiftEffectIds] = useState<string[]>([]);
  const pendingGiftEffectsRef = useRef<PendingGiftEffect[]>([]);
  const seenGiftEffectIdsRef = useRef<string[]>([]);
  pendingGiftEffectsRef.current = pendingGiftEffects;
  seenGiftEffectIdsRef.current = seenGiftEffectIds;
  /**
   * 收到对方发来的生日口令：正开着该会话就马上播；没开着就等用户点进会话时补播一次。
   * 只靠消息文本在客户端识别，不新增消息类型 / 服务端字段。
   */
  const [incomingBirthday, setIncomingBirthday] = useState<{
    conversationId: string;
    phrase: string;
    messageId: string;
  } | null>(null);
  const [giftFriends, setGiftFriends] = useState<Record<string, GiftFriendIntimacy>>({});
  /**
   * 当前打开的小游戏 id（null = 小程序首页 / 已退出）。
   * MiniAppsView 通过 onActiveGameChange 通知；只有 view === "mini" 且它非空时
   * 才按 30 秒上报「玩小游戏」时长（玩满 1 小时 +10 币，每天最多 3 小时）。
   */
  const [activeMiniGameId, setActiveMiniGameId] = useState<MiniGameId | null>(null);
  /**
   * 已经在小程序页里时，再点一次侧栏「小程序」/ 发现页入口的递增信号。
   *
   * 小程序页内部自己持有「当前打开了哪款游戏」，App 拿不到；没有这个信号时
   * 再点入口只会 `setView("mini")`，界面毫无变化，用户会以为「点小程序没反应」。
   * 收到信号后 MiniAppsView 会像点顶部返回按钮一样回到小程序首页。
   */
  const [miniHubSignal, setMiniHubSignal] = useState(0);
  // 部署了新版本、但当前页面还是旧 bundle 时，提示刷新（尤其手机端页面会被
  // 浏览器一直留在后台，不刷新就会一直跑旧代码，看起来像功能「消失」了）。
  const [updateReady, setUpdateReady] = useState(false);
  const [modal, setModal] = useState<ModalName>(null);
  // 匿名留言墙弹窗独立于 modal 状态机，和设置页可以互相叠加。
  const [anonWallOpen, setAnonWallOpen] = useState(false);
  // 「切换账号」弹窗独立于 modal 状态机：可以从设置页叠一层打开，关闭后仍回设置页。
  const [accountSwitchOpen, setAccountSwitchOpen] = useState(false);
  const [chatStyleOpen, setChatStyleOpen] = useState(false);
  const [chatBackgroundOpen, setChatBackgroundOpen] = useState(false);
  /** 聊天背景面板的入口来源：从聊天页打开 = 当前会话；从设置/聊天样式打开 = null（只设所有聊天）。 */
  const [chatBackgroundTarget, setChatBackgroundTarget] = useState<{
    id: string;
    name: string;
  } | null>(null);
  const [coupleOpen, setCoupleOpen] = useState(false);
  /**
   * 强制用抽屉展示关系面板（恋爱空间锁定页「去绑定情侣关系」专用）。
   *
   * ≥1180px 时右侧信息栏承担关系面板，`.drawer-overlay` 本来是 display:none；
   * 但从恋爱空间这种整页视图进不去右侧信息栏，只能把抽屉强制显示出来。
   * 只在从锁定页触发时置 true，关闭抽屉时复位，不影响其它入口的既有行为。
   */
  const [coupleForceDrawer, setCoupleForceDrawer] = useState(false);
  /**
   * 当前打开的情侣证书（null = 关闭）。
   *
   * 证书完全由客户端从这段关系推导（编号由 bindingId 派生、天数 / 绑定日期来自
   * RelationshipState），不新增服务端表；这里只保存「要展示哪一段关系」。
   * 绑定成功页与右侧关系面板是它的两个入口。
   */
  const [certificateRelationship, setCertificateRelationship] =
    useState<RelationshipState | null>(null);
  /** 证书弹层打开期间，这段关系是否曾经出现在服务端生效列表里（用于解绑自动关闭）。 */
  const certificateSeenInListRef = useRef(false);
  const [mobileChat, setMobileChat] = useState(false);
  // 键盘交互：⌘K 搜索面板、⌘/ 快捷键帮助面板。两者都不进 modal 状态机，
  // 因为它们不属于业务弹窗，Esc / 快捷键的处理走 shortcuts.ts 的统一入口。
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [shortcutHelpOpen, setShortcutHelpOpen] = useState(false);
  /** 收藏页（D-08）：⌘K / 我页入口打开，列表由 FavoritesModal 自己拉 /api/favorites。 */
  const [favoritesOpen, setFavoritesOpen] = useState(false);
  // 左右两栏都可以折起来：会话列表收成图标窄条，信息栏收成竖向窄条。
  // 记在本机，下次打开还是上次的偏好；手机端由 CSS 强制展开。
  const [sidebarCollapsed, toggleSidebarCollapsed] = usePersistentFlag(
    "sidebar-collapsed",
  );
  // 顺手版：信息栏默认收起，把宽度还给聊天；想展开仍然可以点右侧细轨。
  const [infoPanelCollapsed, toggleInfoPanelCollapsed] = usePersistentFlag(
    "info-panel-collapsed",
    true,
  );
  // 左右两栏的宽度：默认 304 / 320px，桌面端可以拖分隔条调整，记在本机。
  const {
    sidebarWidth,
    panelWidth,
    sidebarMax,
    panelMax,
    resizing,
    setResizing,
    applySidebarWidth,
    applyPanelWidth,
    resetSidebarWidth,
    resetPanelWidth,
  } = usePanelResize();
  const [asrFeature, setAsrFeature] = useState<AsrFeature | null>(null);
  /**
   * 「泡泡 AI 助手」状态：是否可用 + 今日聊天/查询额度 + 懒创建的会话 id。
   *
   * AI 不可用（平台没配 Key / 用户额度关掉）时 available=false，侧栏与聊天页
   * 里所有 AI 助手入口都不出现；普通会话不受影响。
   */
  const [aiUserStatus, setAiUserStatus] = useState<AiUserStatus | null>(null);
  const [notifyPrefs, setNotifyPrefs] = useState<NotifyPrefs>(() => loadNotifyPrefs());
  // 语音转文字进度以 mediaId 为 key：pending / done / error
  const [transcripts, setTranscripts] = useState<Record<string, TranscriptUiState>>({});
  // 消息翻译进度以 message.id 为 key：pending / done / error
  const [translations, setTranslations] = useState<Record<string, TranslateUiState>>({});
  // 翻译去重：同一消息并发触发（自动翻译连翻）时只发一次请求。
  const translateInFlight = useRef<Set<string>>(new Set());
  // 朋友圈：主视图在「聊天」和「朋友圈」之间切换，聊天组件保持挂载以保留输入草稿。
  const [view, setView] = useState<AppView>("chat");
  /**
   * 恋爱空间的实时版本号：收到 love:updated 时 +1。
   * 页面打开期间恋爱空间自己重新拉 space；页面没打开时只静默累加，
   * 下次打开会拿到最新数据（不发 toast、不震动）。
   */
  const [loveVersion, setLoveVersion] = useState(0);
  /** 用户已经看过首屏后，从消息页的邀请卡再次打开；关闭后不重复弹。 */
  const [inviteReopen, setInviteReopen] = useState(false);
  /** 首屏是否正在盖住主界面；金币到账 toast 不要盖在首屏按钮上。 */
  const onboardingVisible = Boolean(
    me && (me.onboardingSeen === false || inviteReopen),
  );
  const onboardingVisibleRef = useRef(onboardingVisible);
  onboardingVisibleRef.current = onboardingVisible;
  const [gameInvite, setGameInvite] = useState<MiniGameInvite | null>(null);
  const [miniJoinRequest, setMiniJoinRequest] = useState<{
    code: string;
    gameId: OnlineMiniGameId;
    fromName: string;
    nonce: number;
  } | null>(null);
  const [moments, setMoments] = useState<Moment[]>([]);
  const [momentsLoading, setMomentsLoading] = useState(false);
  const [momentsLoadingMore, setMomentsLoadingMore] = useState(false);
  const [momentsHasMore, setMomentsHasMore] = useState(false);
  // 点好友头像进入的「TA 的朋友圈」：author 非空时，朋友圈页面只展示这个人的动态。
  const [momentsAuthor, setMomentsAuthor] = useState<AvatarUser | null>(null);
  const [profileMoments, setProfileMoments] = useState<Moment[]>([]);
  const [profileMomentsLoading, setProfileMomentsLoading] = useState(false);
  const [profileMomentsLoadingMore, setProfileMomentsLoadingMore] = useState(false);
  const [profileMomentsHasMore, setProfileMomentsHasMore] = useState(false);
  const [profileMomentRelation, setProfileMomentRelation] =
    useState<MomentProfileRelation>("friend");
  // 从哪个视图点开的个人朋友圈：返回时回到原处，而不是一律跳回聊天。
  const [momentsReturnView, setMomentsReturnView] = useState<AppView>("chat");
  const [momentsUnseen, setMomentsUnseen] = useState(0);
  const [momentComposerOpen, setMomentComposerOpen] = useState(false);
  const [momentSettings, setMomentSettings] = useState<MomentSettings>({
    visibility: "all",
    feedScope: "friends",
  });
  const [momentSettingsOpen, setMomentSettingsOpen] = useState(false);
  const [conversationSettingsOpen, setConversationSettingsOpen] = useState(false);
  const [remarkOpen, setRemarkOpen] = useState(false);
  // 好友专属拍一拍文案（POKE_SPEC.md 第四轮）：弹窗开关 + 我的专属列表。
  const [pokeOverrideOpen, setPokeOverrideOpen] = useState(false);
  const [pokeOverrides, setPokeOverrides] = useState<PokeOverride[]>([]);
  // 限时免打扰到点后强制重算一次，让会话列表的小红点和通知判断及时恢复。
  const [muteClock, setMuteClock] = useState(0);
  const [moderationVersion, setModerationVersion] = useState(0);
  /** 审核员主页面：第一次拿到 / 切到某个管理员账号时自动进工作台，之后尊重手动切换。 */
  const adminHomeUserRef = useRef<string | null>(null);
  const [moderationStats, setModerationStats] = useState<{
    pendingCount: number;
    reportCount: number;
    reviewRequired: boolean;
  } | null>(null);
  const [reportTarget, setReportTarget] = useState<ContentReportTarget | null>(
    null,
  );
  const [moodOpen, setMoodOpen] = useState(false);
  /** 「好友心情」面板：谁需要一句关心，一键发预设关心语。 */
  const [friendsMoodOpen, setFriendsMoodOpen] = useState(false);
  const [reminderCenter, setReminderCenter] = useState<ReminderCenterData | null>(
    null,
  );
  const [reminderOpen, setReminderOpen] = useState(false);
  const [reminderClock, setReminderClock] = useState(0);

  const socketRef = useRef<ChatSocket | null>(null);
  // AI 自动回复的「离开」判定：页面隐藏超过 3 分钟后告诉服务端；
  // 多端时只要还有一端活跃，服务端就不算离开。
  const awayRef = useRef(false);
  const awayTimerRef = useRef<number | null>(null);
  const activeIdRef = useRef<string | null>(null);
  /**
   * 单栏布局下聊天页是否展开（false = 停在会话列表）。
   *
   * 手机 / iPad 竖屏只有一栏：返回会话列表时只把 mobileChat 置 false，
   * activeId 仍指向刚看过的会话。事件回调 / 定时器里必须能读到最新的展开状态，
   * 否则会把「会话列表页」误判成「正在看这个会话」（2026-11-12 用户反馈：
   * 好友发消息手机 / iPad 收不到提醒）。
   */
  const mobileChatRef = useRef(false);
  // 搜索跳转的请求序号：用户中途切到别的会话时，丢掉迟到的消息页和定位结果。
  const focusJumpToken = useRef(0);
  const conversationsRef = useRef<Conversation[]>([]);
  const relationshipsRef = useRef<RelationshipState[]>([]);
  const messagesRef = useRef<Record<string, Message[]>>({});
  const messageHistoryRef = useRef<
    Record<string, { hasMore: boolean; loading: boolean }>
  >({});
  // 翻页请求进行中的会话集合，避免滚动事件连发时重复请求同一页。
  const loadingEarlierRef = useRef<Set<string>>(new Set());
  /**
   * 已经成功从服务端拉过一页历史的会话。
   *
   * 只有这些会话才允许走 openConversation 的「本地缓存直接复用」快速路径。
   * 否则：历史拉取失败后只收到/发出过几条实时消息时，缓存里只有最新的 seq，
   * 会被误判成「服务端最新消息已经缓存」，切走再切回来永远不再拉历史
   * （2026-11-12 早上用户看到「打开只有刚发的一条」就是这个）。
   */
  const historyLoadedRef = useRef<Set<string>>(new Set());
  const meRef = useRef<User | null>(null);
  const toastTimer = useRef<number | null>(null);
  /** 好友专属拍一拍文案的最新值镜像：WS 回调里读，避免闭包旧值。 */
  const pokeOverridesRef = useRef<PokeOverride[]>([]);
  /** 当前账号的已隐藏会话（localStorage 键带用户 id）。 */
  const hiddenConversationsKey = me ? `paopao:hidden-conversations:${me.id}` : null;
  /** 收礼方特效队列 / 已播记录同样按账号隔离，切号不串。 */
  const giftFxStorageKey = me?.id ?? null;

  /** 金币 summary 的最新值镜像：ws 事件回调 / 定时器里读最新币名等字段。 */
  const coinSummaryRef = useRef<CoinSummary | null>(null);
  /** 收到 coins:updated 后的防抖重拉计时器（连续多笔只拉一次）。 */
  const coinRefreshTimerRef = useRef<number | null>(null);
  const typingTimers = useRef<Record<string, number>>({});
  const pendingTimers = useRef<Record<string, number>>({});
  const lastTypingSent = useRef(0);
  /** 上一次拍一拍请求的时间（本地节流，见 POKE_THROTTLE_MS）。 */
  const pokeLastAtRef = useRef(0);
  /** 正在请求中的拍一拍会话 id：同会话在途去重，避免双击 / 连点重复请求。 */
  const pokeInFlightRef = useRef<Set<string>>(new Set());
  const didAutoSelect = useRef(false);
  const asrFeatureRef = useRef<AsrFeature | null>(null);
  const notifyPrefsRef = useRef<NotifyPrefs>(notifyPrefs);
  const notifyErrorToastAt = useRef(0);
  const momentsRef = useRef<Moment[]>([]);
  const profileMomentsRef = useRef<Moment[]>([]);
  const momentsAuthorRef = useRef<AvatarUser | null>(null);
  const viewRef = useRef<AppView>("chat");
  const momentFeedScopeRef = useRef<MomentFeedScope>("friends");
  const momentLoadToken = useRef(0);
  const profileMomentLoadToken = useRef(0);
  // “用户是不是正在看泡泡”以主进程的窗口焦点/可见状态为准。
  const desktopWindowActiveRef = useRef(true);
  const reminderCenterRef = useRef<ReminderCenterData | null>(null);
  const reminderOpenRef = useRef(false);
  const firedRemindersRef = useRef<Set<string>>(new Set());
  // AI 助手状态：当前值镜像（事件回调里读最新值）+ 并发去重 + 防抖计时器。
  const aiUserStatusRef = useRef<AiUserStatus | null>(null);
  const aiUserSyncInFlightRef = useRef<Promise<void> | null>(null);
  const aiUserRefreshTimerRef = useRef<number | null>(null);
  /** 首次把懒创建的 AI 会话同步进 bootstrap 只做一次，避免每次刷新额度都重拉整包。 */
  const aiUserConversationSyncedRef = useRef(false);
  /** 退出登录 / 换账号时递增，让在途的 AI 状态请求结果作废。 */
  const aiUserEpochRef = useRef(0);
  /** 本机本地模型配置自动补启用只做一次，避免每次刷新状态都 PUT。 */
  const aiLocalModeSyncedRef = useRef(false);

  activeIdRef.current = activeId;
  mobileChatRef.current = mobileChat;
  notifyPrefsRef.current = notifyPrefs;
  asrFeatureRef.current = asrFeature;
  conversationsRef.current = conversations;
  relationshipsRef.current = relationships;
  messagesRef.current = messages;
  messageHistoryRef.current = messageHistory;
  meRef.current = me;
  momentsRef.current = moments;
  profileMomentsRef.current = profileMoments;
  momentsAuthorRef.current = momentsAuthor;
  viewRef.current = view;
  /**
   * 审核员的主页面是「审核工作台」：
   * - 首次登录 / 从普通账号切到管理员账号时自动进入；
   * - 同一个管理员手动点「返回聊天」后不再强制跳回（按 user id 记忆）；
   * - 切到普通账号或退出登录时回到聊天首页。
   */
  useEffect(() => {
    if (!me) {
      adminHomeUserRef.current = null;
      return;
    }
    if (me.isAdmin) {
      if (adminHomeUserRef.current === me.id) return;
      adminHomeUserRef.current = me.id;
      setView("admin");
      setModerationVersion((previous) => previous + 1);
      return;
    }
    adminHomeUserRef.current = null;
    setView((current) => (current === "admin" ? "chat" : current));
  }, [me]);

  momentFeedScopeRef.current = momentSettings.feedScope;
  reminderCenterRef.current = reminderCenter;
  reminderOpenRef.current = reminderOpen;
  aiUserStatusRef.current = aiUserStatus;

  /**
   * 自建关系模板的单一入口：state 和排序用的 ref 一起更新。
   * 服务端按创建时间返回，新建的模板直接追加在末尾即可。
   */
  const applyCustomModes = useCallback((next: CustomRelationshipMode[]) => {
    customModesRef.current = next;
    setCustomModes(next);
  }, []);

  /**
   * 关系列表的单一入口：同步 React 状态、情侣兼容字段和会话列表里的
   * isPartner / couple，避免三处数据各走各的。
   */
  const applyRelationships = useCallback((next: RelationshipState[]) => {
    const sorted = sortRelationships(next, customModesRef.current);
    relationshipsRef.current = sorted;
    setRelationships(sorted);
    setCouple(sorted.find((item) => item.mode === "couple") ?? { active: false });
    setConversations((previous) =>
      previous.map((item) => {
        if (item.kind !== "direct") return item;
        const relationship = sorted.find(
          (candidate) => candidate.partner?.id === item.peer.id,
        );
        return relationship
          ? { ...item, isPartner: true, couple: relationship }
          : { ...item, isPartner: false, couple: { active: false } };
      }),
    );
  }, []);

  /** 绑定 / 解绑 / 修改设置后，用服务端返回的单段关系更新整张关系表。 */
  const applyRelationship = useCallback(
    (state: RelationshipState) => {
      const current = relationshipsRef.current;
      if (!state.active) {
        if (!state.mode) return;
        applyRelationships(
          current.filter((item) => item.mode !== state.mode),
        );
        return;
      }
      applyRelationships([
        ...current.filter((item) => item.mode !== state.mode),
        state,
      ]);
    },
    [applyRelationships],
  );

  const showToast = useCallback(
    (
      text: string,
      typeOrDuration?: ToastType | number,
      duration?: number,
    ) => {
      // 兼容两种旧签名：showToast(text, duration) 和新签名 showToast(text, type, duration)
      let type: ToastType = "info";
      let ms = 3200;
      if (typeof typeOrDuration === "number") {
        // 旧：showToast(text, duration)
        ms = typeOrDuration;
      } else if (typeOrDuration) {
        // 新：showToast(text, type) 或 showToast(text, type, duration)
        type = typeOrDuration;
        ms = duration ?? 3200;
      }
      setToast({ text, type });
      if (toastTimer.current) window.clearTimeout(toastTimer.current);
      toastTimer.current = window.setTimeout(() => setToast(null), ms);
    },
    [],
  );

  /** 快捷：成功提示（绿色，短时长） */
  const toastSuccess = useCallback(
    (text: string, duration = 2400) => showToast(text, "success", duration),
    [showToast],
  );
  /** 快捷：错误提示（红色，长时长，需要用户注意） */
  const toastError = useCallback(
    (text: string, duration = 4000) => showToast(text, "error", duration),
    [showToast],
  );
  /** 快捷：警告提示（橙色，中等时长） */
  const toastWarning = useCallback(
    (text: string, duration = 3200) => showToast(text, "warning", duration),
    [showToast],
  );

  // 切换账号：先用本地缓存把首屏画对（服务端的权威值随 bootstrap 覆盖）。
  useEffect(() => {
    if (!hiddenConversationsKey) return;
    try {
      const raw = localStorage.getItem(hiddenConversationsKey);
      const parsed: unknown = raw ? JSON.parse(raw) : [];
      const ids = Array.isArray(parsed)
        ? parsed.filter((item): item is string => typeof item === "string")
        : [];
      hiddenConversationIdsRef.current = ids;
      setHiddenConversationIds(ids);
    } catch {
      hiddenConversationIdsRef.current = [];
      setHiddenConversationIds([]);
    }
  }, [hiddenConversationsKey]);

  // state 是唯一事实来源：任何路径（bootstrap / 乐观更新 / 回滚）改了它，ref 都跟上。
  useEffect(() => {
    hiddenConversationIdsRef.current = hiddenConversationIds;
  }, [hiddenConversationIds]);

  // 切换账号：恢复这个账号还没播完的礼物特效队列与已播记录。
  useEffect(() => {
    if (!giftFxStorageKey) {
      setPendingGiftEffects([]);
      setSeenGiftEffectIds([]);
      return;
    }
    setPendingGiftEffects(loadPendingGiftEffects(giftFxStorageKey));
    setSeenGiftEffectIds(loadSeenGiftEffects(giftFxStorageKey));
  }, [giftFxStorageKey]);

  /**
   * 本地缓存只负责「首屏不要跳一下」：真正的权威状态在服务端（conversation_hidden 表），
   * 多设备才能一致。所以这里写 localStorage 不再顺带 setState ——
   * bootstrap 已经用服务端结果更新过 state 了，再 set 一次反而会和刚拉到的值打架。
   */
  const persistHiddenConversations = useCallback((ids: string[]) => {
    try {
      if (hiddenConversationsKey) {
        localStorage.setItem(hiddenConversationsKey, JSON.stringify(ids));
      }
    } catch {
      /* 隐私模式忽略 */
    }
  }, [hiddenConversationsKey]);

  // applyBootstrap 在 useCallback 里定义得更早，用 ref 拿最新的写缓存函数。
  const persistHiddenConversationsRef = useRef(persistHiddenConversations);
  useEffect(() => {
    persistHiddenConversationsRef.current = persistHiddenConversations;
  }, [persistHiddenConversations]);

  /**
   * 不显示该聊天：只在列表里藏起来（不删好友、不清记录）。
   *
   * 状态写到服务端，所以手机藏了、桌面也会跟着藏。本地先乐观更新
   * （点一下就消失，不用等网络），失败再回滚并提示，避免"看起来成功了其实没同步"。
   */
  const hideConversation = useCallback(
    (conversationId: string) => {
      const before = hiddenConversationIdsRef.current;
      if (before.includes(conversationId)) return;
      const next = [...before, conversationId];
      hiddenConversationIdsRef.current = next;
      setHiddenConversationIds(next);
      persistHiddenConversations(next);
      void api
        .hideConversation(conversationId)
        .catch((error: unknown) => {
          hiddenConversationIdsRef.current = before;
          setHiddenConversationIds(before);
          persistHiddenConversations(before);
          showToast(
            error instanceof Error ? error.message : "设置失败，请稍后再试",
          );
        });
      // 藏起来的同时退出这个会话（微信同样会关掉当前聊天）。
      if (activeIdRef.current === conversationId) {
        setActiveId(null);
      }
      showToast("已设为不显示；有新消息会重新出现");
    },
    [persistHiddenConversations, showToast],
  );

  /** 恢复显示（从联系人搜索打开 / 收到新消息时自动调用）。 */
  const unhideConversation = useCallback(
    (conversationId: string) => {
      const before = hiddenConversationIdsRef.current;
      if (!before.includes(conversationId)) return;
      const next = before.filter((item) => item !== conversationId);
      hiddenConversationIdsRef.current = next;
      setHiddenConversationIds(next);
      persistHiddenConversations(next);
      void api.unhideConversation(conversationId).catch(() => {
        // 恢复显示失败不打扰用户：最坏情况是下次刷新列表还在，再点一次就好。
        hiddenConversationIdsRef.current = before;
        setHiddenConversationIds(before);
        persistHiddenConversations(before);
      });
    },
    [persistHiddenConversations],
  );

  /** 标为未读：服务端落标记，打开会话时 markRead 自动清除；不倒退阅读水位。 */
  const markConversationUnread = useCallback(
    (conversation: Conversation) => {
      if (conversation.kind === "assistant") return;
      void api
        .markConversationUnread(conversation.id)
        .then((updated) => {
          setConversations((previous) =>
            previous.map((item) => (item.id === updated.id ? updated : item)),
          );
          showToast("已标为未读");
        })
        .catch((error: unknown) => {
          showToast(
            error instanceof Error ? error.message : "标为未读失败，请稍后再试",
          );
        });
    },
    [showToast],
  );

  /** 左侧会话列表只显示「没被隐藏」的会话（搜索结果仍显示全部，方便找回）。 */
  const visibleConversations = useMemo(
    () => conversations.filter((item) => !hiddenConversationIds.includes(item.id)),
    [conversations, hiddenConversationIds],
  );

  // ---------- 金币：summary 的唯一写入口 + 防抖刷新 ----------

  /** 金币 summary 的唯一写入口：state 驱动界面，ref 给 ws / 定时器读最新值。 */
  const applyCoinSummary = useCallback((summary: CoinSummary | null) => {
    coinSummaryRef.current = summary;
    setCoinSummary(summary);
  }, []);

  /** 只同步余额（心跳 / ws / 主题事件带来的变化），保留任务进度等旧字段。 */
  const syncCoinBalance = useCallback((balance: number) => {
    if (!Number.isFinite(balance)) return;
    setCoinSummary((previous) => {
      if (!previous) {
        coinSummaryRef.current = null;
        return previous;
      }
      const next = { ...previous, balance };
      coinSummaryRef.current = next;
      return next;
    });
  }, []);

  /**
   * 余额变化后防抖重拉 summary：任务进度 / 签到状态 / 商店「已拥有」都以服务端为准。
   * 连续多笔变化只拉一次；失败静默（下一笔 / 下次打开金币中心还会再拉）。
   */
  const refreshCoinSummary = useCallback(
    (delay = 0) => {
      if (coinRefreshTimerRef.current) {
        window.clearTimeout(coinRefreshTimerRef.current);
      }
      coinRefreshTimerRef.current = window.setTimeout(() => {
        coinRefreshTimerRef.current = null;
        void api
          .getCoinSummary()
          .then((summary) => applyCoinSummary(summary))
          .catch(() => undefined);
      }, delay);
    },
    [applyCoinSummary],
  );

  useEffect(() => {
    return () => {
      if (coinRefreshTimerRef.current) {
        window.clearTimeout(coinRefreshTimerRef.current);
      }
    };
  }, []);

  /**
   * 把消息里带回来的转写结果合并进 UI 状态。
   * 服务端是转写的唯一来源，本地只保存进度和展示所需字段。
   */
  const seedTranscripts = useCallback((list: Message[]) => {
    setTranscripts((previous) => {
      let next: Record<string, TranscriptUiState> | null = null;
      for (const message of list) {
        const transcript = message.transcript;
        if (!transcript) continue;
        const existing = previous[transcript.mediaId];
        if (
          existing?.status === "done" &&
          existing.text === transcript.text
        ) {
          continue;
        }
        next ??= { ...previous };
        next[transcript.mediaId] = {
          status: "done",
          text: transcript.text,
          engine: transcript.engine,
          lang: transcript.lang,
        };
      }
      return next ?? previous;
    });
  }, []);

  /** 通话结束后强制回拉一次消息，避免 WebSocket 事件漏掉时聊天页看不到通话记录。 */
  const refreshConversationMessages = useCallback(
    async (conversationId: string) => {
      try {
        const page = await api.fetchMessages(conversationId, {
          limit: MESSAGE_PAGE_SIZE,
        });
        setMessages((previous) => {
          const existing = previous[conversationId] ?? [];
          const pending = existing.filter(
            (message) => message.pending || message.failed,
          );
          // 已经向上翻出来的旧消息要保留，别被这一页最新记录覆盖掉。
          const loaded = existing.filter(
            (message) => !message.pending && !message.failed,
          );
          return {
            ...previous,
            [conversationId]: [...mergeMessages(loaded, page.messages), ...pending],
          };
        });
        setMessageHistory((previous) => ({
          ...previous,
          [conversationId]: {
            // 已经翻到最早一页的会话，补拉最新消息后仍然保持「到底了」。
            hasMore:
              previous[conversationId]?.hasMore === false ? false : page.hasMore,
            loading: false,
          },
        }));
        seedTranscripts(page.messages);
        // 这是一页真实的服务端历史：之后打开会话可以直接复用本地缓存。
        historyLoadedRef.current.add(conversationId);
      } catch {
        // 拉取失败不打扰用户；下次打开会话还会再拉。
      }
    },
    [seedTranscripts],
  );

  /**
   * 向上翻一页聊天记录：以当前最早一条的 seq 作为 before 游标。
   * 滚动到顶部会调用，顶部的「查看更早的消息」按钮也走这里；
   * 是否还有更早消息由服务端 hasMore 决定。
   */
  const loadEarlierMessages = useCallback(
    async (conversationId: string) => {
      if (loadingEarlierRef.current.has(conversationId)) return;
      if (messageHistoryRef.current[conversationId]?.hasMore === false) return;
      const oldestSeq = (messagesRef.current[conversationId] ?? []).reduce(
        (min, message) =>
          message.seq >= 1 && message.seq < min ? message.seq : min,
        Number.POSITIVE_INFINITY,
      );
      if (!Number.isFinite(oldestSeq)) return;

      loadingEarlierRef.current.add(conversationId);
      setMessageHistory((previous) => ({
        ...previous,
        [conversationId]: {
          hasMore: previous[conversationId]?.hasMore ?? true,
          loading: true,
        },
      }));
      try {
        const page = await api.fetchMessages(conversationId, {
          before: oldestSeq,
          limit: MESSAGE_PAGE_SIZE,
        });
        setMessages((previous) => ({
          ...previous,
          [conversationId]: mergeMessages(
            previous[conversationId] ?? [],
            page.messages,
          ),
        }));
        setMessageHistory((previous) => ({
          ...previous,
          [conversationId]: {
            // 空页面也当作到底了，避免按钮点了没反应。
            hasMore: page.hasMore && page.messages.length > 0,
            loading: false,
          },
        }));
        seedTranscripts(page.messages);
        historyLoadedRef.current.add(conversationId);
      } catch (error) {
        setMessageHistory((previous) => ({
          ...previous,
          [conversationId]: {
            hasMore: previous[conversationId]?.hasMore ?? true,
            loading: false,
          },
        }));
        showToast(
          error instanceof Error ? error.message : "更早的聊天记录加载失败",
        );
      } finally {
        loadingEarlierRef.current.delete(conversationId);
      }
    },
    [seedTranscripts, showToast],
  );

  const openConversation = useCallback(
    async (conversation: Conversation, force = false) => {
      // 普通打开会话（点会话 / 通知 / 加好友）不做历史定位；同时作废在途的
      // 搜索跳转，避免旧请求回来把用户从新会话里拽走。
      focusJumpToken.current += 1;
      setFocusMessageId(null);
      setActiveId(conversation.id);
      setMobileChat(true);
      setCoupleOpen(false);
      // 点会话、点通知、加好友都从这里进聊天，顺手把主视图切回来。
      setView("chat");
      // 打开会话即表示看到了，清掉通知中心里这个会话的提醒。
      clearConversationNotification(conversation.id);
      const cached = messagesRef.current[conversation.id];
      // 只有「确实从服务端拉过一页历史」的会话才允许复用本地缓存；
      // 历史拉取失败过、只靠实时消息攒了几条的会话必须重新拉。
      if (!force && cached && historyLoadedRef.current.has(conversation.id)) {
        // 服务端最后一条消息比本地缓存新（例如通话记录是在别处产生的）就重新拉。
        const cachedSeq = cached.reduce(
          (max, message) => Math.max(max, message.seq ?? 0),
          0,
        );
        const latestSeq = conversation.lastMessage?.seq ?? 0;
        if (latestSeq <= cachedSeq) {
          // 缓存里可能已经翻过更早的记录，沿用原来的 hasMore；
          // 没有记录时按缓存条数推断（正好一页就当作前面可能还有）。
          const cachedCount = cached.filter(
            (message) => !message.pending && !message.failed,
          ).length;
          setMessageHistory((previous) =>
            previous[conversation.id]
              ? previous
              : {
                  ...previous,
                  [conversation.id]: {
                    hasMore: cachedCount >= MESSAGE_PAGE_SIZE,
                    loading: false,
                  },
                },
          );
          return;
        }
      }
      setLoadingMessages(true);
      setMessageLoadError((previous) =>
        previous[conversation.id]
          ? { ...previous, [conversation.id]: false }
          : previous,
      );
      try {
        const page = await api.fetchMessages(conversation.id, {
          limit: MESSAGE_PAGE_SIZE,
        });
        historyLoadedRef.current.add(conversation.id);
        setMessages((previous) => {
          // 拉历史期间可能已经发出/收到几条实时消息（发送失败、AI 代回等），
          // 用这一页最新记录替换时要把还没落库的本地消息保留下来。
          const local = (previous[conversation.id] ?? []).filter(
            (message) => message.pending || message.failed,
          );
          return {
            ...previous,
            [conversation.id]: mergeMessages(page.messages, local),
          };
        });
        setMessageHistory((previous) => ({
          ...previous,
          [conversation.id]: { hasMore: page.hasMore, loading: false },
        }));
        seedTranscripts(page.messages);
        setMessageLoadError((previous) =>
          previous[conversation.id]
            ? { ...previous, [conversation.id]: false }
            : previous,
        );
      } catch {
        // 标记为「加载失败」：聊天页显示重新加载入口（不再弹 3 秒就消失的 toast，
        // 也不会退回空白让用户以为聊天记录丢了）；切走再切回来会重新拉。
        setMessageLoadError((previous) => ({
          ...previous,
          [conversation.id]: true,
        }));
      } finally {
        setLoadingMessages(false);
      }
    },
    [seedTranscripts],
  );

  /** 聊天页「重新加载」：强制重拉当前会话的历史（force 绕开本地缓存）。 */
  const retryConversationHistory = useCallback(() => {
    const conversation = conversationsRef.current.find(
      (item) => item.id === activeIdRef.current,
    );
    if (conversation) void openConversation(conversation, true);
  }, [openConversation]);

  const applyBootstrap = useCallback(
    (data: Bootstrap) => {
      // 别的窗口 / 设备清空了聊天记录：bootstrap 里的 clearedSeq 会变大。
      // 这里同步清掉本地的消息缓存和翻页状态，否则「另一端已清空、这端还看得到」。
      const clearedBefore = new Map(
        conversationsRef.current.map((item) => [item.id, item.clearedSeq ?? 0]),
      );
      const clearedIds = data.conversations
        .filter(
          (item) => (item.clearedSeq ?? 0) > (clearedBefore.get(item.id) ?? 0),
        )
        .map((item) => item.id);
      if (clearedIds.length > 0) {
        const cleared = new Set(clearedIds);
        setMessages((previous) => {
          let changed = false;
          const next: Record<string, Message[]> = { ...previous };
          for (const id of cleared) {
            if (next[id]?.length) {
              next[id] = [];
              changed = true;
            }
          }
          return changed ? next : previous;
        });
        setMessageHistory((previous) => {
          const next = { ...previous };
          for (const id of cleared) {
            next[id] = { hasMore: false, loading: false };
            loadingEarlierRef.current.delete(id);
          }
          return next;
        });
      }
      setMe(data.me);
      // bootstrap 成功 = 这个账号在本机活着：补进「最近登录」列表并刷新昵称 / 头像。
      // （老版本升级上来的用户第一次打开时，当前账号就是靠这一行自动出现的。）
      rememberCurrentSession(data.me);
      {
        // 同步写一次 ref：紧跟着的 AI 状态同步要判断「懒创建的会话是否已经在列表里」，
        // 不能等下一次 render 才更新（否则会多刷一次 bootstrap）。
        const sortedConversations = sortConversations(data.conversations);
        conversationsRef.current = sortedConversations;
        setConversations(sortedConversations);
      }
      // 自建关系模板要先于关系列表写入：排序要用模板的创建顺序。
      // 老服务端没有 customModes 字段，兜底成空数组。
      applyCustomModes(data.customModes ?? []);
      // 新版服务端直接给 relationships；老服务端只有 couple，兜底成一段。
      applyRelationships(
        data.relationships ?? (data.couple?.active ? [data.couple] : []),
      );
      // 关系档案：换机 / 新设备登录时靠 bootstrap 恢复；老服务端没有这个字段。
      setArchives(data.archives ?? []);
      // 「不显示」的会话也跟着账号走：别的设备藏了/恢复了，这里立刻对齐。
      // 老服务端没有这个字段时返回 undefined，保留本机 localStorage 的旧行为。
      if (Array.isArray(data.hiddenConversationIds)) {
        hiddenConversationIdsRef.current = data.hiddenConversationIds;
        setHiddenConversationIds(data.hiddenConversationIds);
        persistHiddenConversationsRef.current?.(data.hiddenConversationIds);
      }
      setOnline(new Set(data.onlineUserIds));
      // 好友改了资料/心情后，已经加载出来的朋友圈卡片也要跟着更新作者头像。
      const latestUsers = new Map<string, User>([[data.me.id, data.me]]);
      for (const conversation of data.conversations) {
        if (conversation.kind === "direct") {
          latestUsers.set(conversation.peer.id, conversation.peer);
        }
      }
      setMoments((previous) =>
        previous.map((moment) => {
          const author = latestUsers.get(moment.author.id);
          return author ? { ...moment, author } : moment;
        }),
      );
      rememberAsrFeature(data.features?.asr);
      if (data.features?.asr) setAsrFeature(data.features.asr);
      if (data.moments) {
        // 正在看朋友圈时后端计数可能还没跟上，直接归零更符合直觉。
        setMomentsUnseen(viewRef.current === "moments" ? 0 : data.moments.unseenCount);
        setMomentSettings({
          visibility: data.moments.visibility ?? "all",
          feedScope: data.moments.feedScope ?? "friends",
        });
        setModerationStats(data.moments.moderation ?? null);
      }
      const currentId = activeIdRef.current;
      if (currentId && !data.conversations.some((item) => item.id === currentId)) {
        setActiveId(null);
        setMobileChat(false);
      }
      if (
        !didAutoSelect.current &&
        !currentId &&
        data.conversations[0] &&
        deviceRef.current.twoPane
      ) {
        didAutoSelect.current = true;
        void openConversation(data.conversations[0]);
      }
    },
    [applyCustomModes, applyRelationships, openConversation],
  );

  const refreshBootstrap = useCallback(async (): Promise<Bootstrap> => {
    const data = await api.bootstrap();
    applyBootstrap(data);
    return data;
  }, [applyBootstrap]);

  /** 拉我的好友专属拍一拍文案列表（设置页摘要 / 被拍 toast 引导用；失败静默）。 */
  const refreshPokeOverrides = useCallback(async (): Promise<void> => {
    try {
      const overrides = await api.getPokeOverrides();
      pokeOverridesRef.current = overrides;
      setPokeOverrides(overrides);
    } catch {
      // 拉不到专属列表不影响拍一拍主链路：引导文案按「空」处理，下次刷新再补。
    }
  }, []);

  // 登录 / 换账号后拉一次好友专属拍一拍文案；打开专属弹窗时还会再拉一遍。
  useEffect(() => {
    if (!me?.id) {
      pokeOverridesRef.current = [];
      setPokeOverrides([]);
      return;
    }
    void refreshPokeOverrides();
  }, [me?.id, refreshPokeOverrides]);

  // ---------- AI 助手（AI 作为Paopao 里的一个用户） ----------

  /**
   * 拉一次 `/api/ai/user/status`：可用性 + 今日额度 + 懒创建的 AI 会话 id。
   *
   * 服务端在第一次调用时才会创建「和 AI 的单聊会话」；发现会话还不在本地列表里
   * 就补一次 bootstrap（只补一次），侧栏才会出现 AI 那一行。并发调用会合并成
   * 同一个请求；退出登录 / 换账号后由 epoch 让在途结果作废。
   */
  const syncAiUserStatus = useCallback((): Promise<void> => {
    if (aiUserSyncInFlightRef.current) return aiUserSyncInFlightRef.current;
    const epoch = aiUserEpochRef.current;
    const task = (async () => {
      const status = await fetchAiUserStatus();
      if (epoch !== aiUserEpochRef.current) return;
      aiUserStatusRef.current = status;
      setAiUserStatus(status);
      const conversationId = status.available ? status.conversationId : null;
      if (
        conversationId &&
        !conversationsRef.current.some((item) => item.id === conversationId) &&
        !aiUserConversationSyncedRef.current
      ) {
        aiUserConversationSyncedRef.current = true;
        try {
          await refreshBootstrap();
        } catch {
          // 会话列表这次没拉下来：允许下次事件再补一次，避免 AI 行一直不出现。
          aiUserConversationSyncedRef.current = false;
        }
      }
    })()
      .catch(() => undefined)
      .finally(() => {
        aiUserSyncInFlightRef.current = null;
      });
    aiUserSyncInFlightRef.current = task;
    return task;
  }, [refreshBootstrap]);

  /** 退出登录 / 会话失效：清空 AI 助手状态并作废在途请求，换账号重新拉。 */
  const resetAiUserState = useCallback(() => {
    aiUserEpochRef.current += 1;
    aiUserSyncInFlightRef.current = null;
    if (aiUserRefreshTimerRef.current !== null) {
      window.clearTimeout(aiUserRefreshTimerRef.current);
      aiUserRefreshTimerRef.current = null;
    }
    aiUserConversationSyncedRef.current = false;
    aiLocalModeSyncedRef.current = false;
    handledAiUserLocalRequests.clear();
    aiUserStatusRef.current = null;
    setAiUserStatus(null);
  }, []);

  /**
   * 收到 AI 消息后防抖刷新额度：AI 回复一条就消耗一条聊天额度，
   * 500ms 内的连续事件只发一次请求。
   */
  const scheduleAiUserStatusRefresh = useCallback(() => {
    if (aiUserRefreshTimerRef.current !== null) {
      window.clearTimeout(aiUserRefreshTimerRef.current);
    }
    aiUserRefreshTimerRef.current = window.setTimeout(() => {
      aiUserRefreshTimerRef.current = null;
      void syncAiUserStatus();
    }, 500);
  }, [syncAiUserStatus]);

  // 卸载时清掉防抖计时器；退出登录在 logout 里会再清一次并作废在途请求。
  useEffect(
    () => () => {
      if (aiUserRefreshTimerRef.current !== null) {
        window.clearTimeout(aiUserRefreshTimerRef.current);
        aiUserRefreshTimerRef.current = null;
      }
    },
    [],
  );

  // 切到 AI 会话时补拉一次额度：发送 / 回复之间 used 可能已经变了。
  useEffect(() => {
    if (!token) return;
    const active = conversationsRef.current.find(
      (item) => item.id === activeIdRef.current,
    );
    if (active?.peer.isAi) void syncAiUserStatus();
  }, [token, activeId, syncAiUserStatus]);

  /**
   * 本地小模型：本机有「当前账号」的配置、但服务端 status.local.enabled=false
   * （换设备登录 / 服务端重置过）时自动补一次 PUT enabled:true，让两端一致。
   * 配置带 userId：换账号登录同一浏览器时不会把上一个账号的本地模型挂到新账号上。
   */
  useEffect(() => {
    const userId = me?.id;
    if (!userId || !aiUserStatus) return;
    if (aiUserStatus.local?.enabled === true) {
      // 已经一致：允许以后服务端状态再被重置时重新补一次。
      aiLocalModeSyncedRef.current = false;
      return;
    }
    if (aiLocalModeSyncedRef.current) return;
    const config = readAiLocalModelConfig(userId);
    if (!config) return;
    aiLocalModeSyncedRef.current = true;
    void saveAiUserLocalMode({ enabled: true, model: config.model })
      .then(() => {
        void syncAiUserStatus();
      })
      .catch(() => {
        aiLocalModeSyncedRef.current = false;
      });
  }, [me?.id, aiUserStatus, syncAiUserStatus]);

  /** 提醒中心整包拉取；失败不打扰用户，下一次 tick 或打开面板时会重试。 */
  const refreshReminderCenter = useCallback(async () => {
    try {
      const center = await api.fetchReminderCenter();
      setReminderCenter(center);
    } catch {
      // 提醒中心是辅助功能，网络抖动时不打断聊天。
    }
  }, []);

  const openReminderCenter = useCallback(() => {
    setReminderOpen(true);
    void refreshReminderCenter();
  }, [refreshReminderCenter]);

  // ---------- 朋友圈 ----------

  const replaceMoment = (next: Moment) => {
    setMoments((previous) =>
      previous.map((item) => (item.id === next.id ? next : item)),
    );
    // 个人朋友圈是独立列表，点赞/评论/审核结果两边都要同步。
    setProfileMoments((previous) =>
      previous.map((item) => (item.id === next.id ? next : item)),
    );
  };

  /** 拉第一页并清掉“有新动态”的红点。打开朋友圈、切换好友/广场和手动刷新都走这里。 */
  const loadMoments = async (scope = momentFeedScopeRef.current) => {
    const token = ++momentLoadToken.current;
    setMomentsLoading(true);
    try {
      const page = await api.fetchMoments({ limit: 20, scope });
      if (token !== momentLoadToken.current) return;
      setMoments((previous) => {
        // 拉取期间通过 WebSocket 新到的动态比第一页还新，保留下来不要被覆盖。
        const pageIds = new Set(page.moments.map((item) => item.id));
        const newest = page.moments[0]?.createdAt ?? 0;
        const arrivedMeanwhile = previous.filter(
          (item) =>
            !pageIds.has(item.id) &&
            item.createdAt > newest &&
            (scope === "all" ? item.isPublic : item.author.id === meRef.current?.id ||
              conversationsRef.current.some(
                (conversation) =>
                  conversation.kind === "direct" &&
                  conversation.peer.id === item.author.id,
              )),
        );
        return [...arrivedMeanwhile, ...page.moments];
      });
      setMomentsHasMore(page.hasMore);
      setMomentsUnseen(0);
      await api.markMomentsSeen().catch(() => undefined);
    } catch (error) {
      if (token !== momentLoadToken.current) return;
      showToast(error instanceof Error ? error.message : "朋友圈加载失败");
    } finally {
      if (token === momentLoadToken.current) setMomentsLoading(false);
    }
  };

  /**
   * 手机「发现」页的朋友圈预览：只拉到预览条数，不标记已读、不弹错误提示。
   * （正式打开朋友圈仍走 loadMoments，会清红点。）
   */
  const loadMomentsPreview = useCallback(async () => {
    try {
      const page = await api.fetchMoments({
        limit: 6,
        scope: momentFeedScopeRef.current,
      });
      setMoments(page.moments);
      setMomentsHasMore(page.hasMore);
    } catch {
      // 预览失败就保持空状态，等用户点进朋友圈时再正常加载/提示。
    }
  }, []);

  /** 拉某个好友的个人朋友圈（点好友头像 → 朋友圈）。 */
  const loadProfileMoments = async (
    author: AvatarUser | null = momentsAuthorRef.current,
  ) => {
    if (!author) return;
    const token = ++profileMomentLoadToken.current;
    setProfileMomentsLoading(true);
    try {
      const page = await api.fetchUserMoments(author.id, { limit: 20 });
      if (token !== profileMomentLoadToken.current) return;
      if (momentsAuthorRef.current?.id !== author.id) return;
      setProfileMoments(page.moments);
      setProfileMomentsHasMore(page.hasMore);
      setProfileMomentRelation(page.relation);
    } catch (error) {
      if (token !== profileMomentLoadToken.current) return;
      showToast(error instanceof Error ? error.message : "朋友圈加载失败");
    } finally {
      if (token === profileMomentLoadToken.current) setProfileMomentsLoading(false);
    }
  };

  /** 退出个人朋友圈：让正在飞的请求失效，并把上一页的状态清掉。 */
  const resetProfileMoments = () => {
    profileMomentLoadToken.current += 1;
    setMomentsAuthor(null);
    momentsAuthorRef.current = null;
    setProfileMoments([]);
    profileMomentsRef.current = [];
    setProfileMomentsLoading(false);
    setProfileMomentsLoadingMore(false);
    setProfileMomentsHasMore(false);
    setProfileMomentRelation("friend");
  };

  /**
   * 切换「好友动态 / 广场」。选择会存进服务端设置，换个设备打开也还在同一页。
   * 先清空列表再拉，避免两种信息流的内容混在一起。
   */
  const changeMomentScope = (scope: MomentFeedScope) => {
    if (scope === momentFeedScopeRef.current) return;
    momentFeedScopeRef.current = scope;
    setMomentSettings((previous) => ({ ...previous, feedScope: scope }));
    setMoments([]);
    setMomentsHasMore(false);
    setMomentsUnseen(0);
    void api
      .updateMomentSettings({ feedScope: scope })
      .catch((error: unknown) => {
        showToast(error instanceof Error ? error.message : "朋友圈设置保存失败");
      });
    void loadMoments(scope);
  };

  const openMoments = () => {
    resetProfileMoments();
    setView("moments");
    setMobileChat(true);
    setCoupleOpen(false);
    setModal(null);
    void loadMoments();
  };

  const closeMoments = () => {
    resetProfileMoments();
    setView("chat");
    setMobileChat(false);
    void refreshBootstrap().catch(() => undefined);
  };

  /** 从头像预览打开「TA 的朋友圈」，返回时回到点开前的视图。 */
  const openUserMoments = (user: AvatarUser) => {
    if (user.id.startsWith("group:")) return;
    setMomentsReturnView(viewRef.current);
    setMomentsAuthor(user);
    momentsAuthorRef.current = user;
    setProfileMoments([]);
    profileMomentsRef.current = [];
    setProfileMomentsHasMore(false);
    setProfileMomentsLoadingMore(false);
    setProfileMomentRelation("friend");
    setView("moments");
    setMobileChat(true);
    setCoupleOpen(false);
    setModal(null);
    setMomentComposerOpen(false);
    void loadProfileMoments(user);
  };

  /** 个人朋友圈的返回：从朋友圈点进来就回朋友圈，从聊天/附近点进来就回原处。 */
  const backFromMoments = () => {
    if (!momentsAuthorRef.current) {
      closeMoments();
      return;
    }
    const returnView = momentsReturnView;
    resetProfileMoments();
    if (returnView === "moments") {
      setView("moments");
      setMobileChat(true);
      void loadMoments();
      return;
    }
    if (returnView === "nearby") {
      setView("nearby");
      setMobileChat(true);
      return;
    }
    // 从聊天点进来：手机端回到刚才的聊天，不把用户丢回会话列表。
    setView("chat");
    setMobileChat(true);
    void refreshBootstrap().catch(() => undefined);
  };

  // ---------- 附近的人 ----------

  const openNearby = () => {
    setView("nearby");
    setMobileChat(true);
    setCoupleOpen(false);
    setModal(null);
  };

  const closeNearby = () => {
    setView("chat");
    setMobileChat(false);
    void refreshBootstrap().catch(() => undefined);
  };

  // ---------- 匿名留言墙 ----------

  const openAnonymousWall = () => {
    setAnonWallOpen(true);
    setModal(null);
  };

  // ---------- 小程序 ----------

  const openMiniApps = () => {
    // 已经在小程序页：再点一次入口 = 回到小程序首页（和顶部返回按钮一致）。
    // 联机对局中的离开守卫仍然生效，会先弹确认，避免误触判负。
    if (view === "mini") {
      setMiniHubSignal((signal) => signal + 1);
      return;
    }
    setView("mini");
    setMobileChat(true);
    setCoupleOpen(false);
    setModal(null);
  };

  const closeMiniApps = () => {
    setView("chat");
    setMobileChat(false);
    void refreshBootstrap().catch(() => undefined);
  };

  // ---------- 恋爱空间 ----------

  /**
   * 打开恋爱空间（情侣专属整页视图，和朋友圈 / 附近的人 / 小程序同级）。
   *
   * 手机端和附近的人保持一致：整页是 fixed 浮层，同时把 mobileChat 置 true；
   * 关闭时再回到会话列表，而不是把用户丢进某条聊天。
   */
  const openLoveSpace = () => {
    setView("love");
    setMobileChat(true);
    setCoupleOpen(false);
    setModal(null);
  };

  const closeLoveSpace = () => {
    setView("chat");
    setMobileChat(false);
    // 回到聊天时顺便同步一次会话 / 关系，和附近的人 / 小程序关闭时一致。
    void refreshBootstrap().catch(() => undefined);
  };

  /** 稳定回调：MiniAppsView 打开 / 切换 / 退出小游戏时同步「当前在玩哪款」。 */
  const handleMiniGameActiveChange = useCallback((gameId: MiniGameId | null) => {
    setActiveMiniGameId(gameId);
  }, []);

  // ---------- 金币中心 ----------

  /**
   * 打开金币中心。它是叠加弹窗，任何页面（含设置 / 小程序 / 宠物卡）都能打开；
   * 顺便关掉当前业务弹窗，避免两层遮罩叠在一起。
   */
  const openCoinCenter = () => {
    setModal(null);
    setCoinCenterOpen(true);
  };

  // ---------- 好友礼物与亲密度 ----------

  /** 特效播完 / 被跳过：卸载浮层，回到送礼物弹窗继续送。 */
  const handleGiftEffectDone = useCallback(() => setGiftEffect(null), []);

  /** 标记礼物已播：开始播放时就写，切走 / 刷新都不会再重播一次。 */
  const markGiftEffectsSeen = useCallback(
    (ids: string[]) => {
      if (!giftFxStorageKey || ids.length === 0) return;
      const next = Array.from(new Set([...seenGiftEffectIdsRef.current, ...ids]));
      seenGiftEffectIdsRef.current = next;
      setSeenGiftEffectIds(next);
      saveSeenGiftEffects(giftFxStorageKey, next);
    },
    [giftFxStorageKey],
  );

  /** 从待播队列移除（播放开始时调用，seen 同时由 markGiftEffectsSeen 落盘）。 */
  const dropPendingGiftEffect = useCallback(
    (messageId: string) => {
      const next = pendingGiftEffectsRef.current.filter(
        (item) => item.messageId !== messageId,
      );
      pendingGiftEffectsRef.current = next;
      setPendingGiftEffects(next);
      if (giftFxStorageKey) savePendingGiftEffects(giftFxStorageKey, next);
    },
    [giftFxStorageKey],
  );

  /** 收到一条别人送的礼物：记账入队，真正播放交给「这个人打开了会话」。 */
  const enqueueIncomingGiftEffect = useCallback(
    (message: Message, senderName: string) => {
      const meId = meRef.current?.id;
      if (!meId || !giftFxStorageKey) return;
      const pending = giftEffectFromMessage(message, meId, senderName);
      if (!pending) return;
      if (seenGiftEffectIdsRef.current.includes(pending.messageId)) return;
      if (pendingGiftEffectsRef.current.some((item) => item.messageId === pending.messageId)) {
        return;
      }
      const next = [...pendingGiftEffectsRef.current, pending];
      pendingGiftEffectsRef.current = next;
      setPendingGiftEffects(next);
      savePendingGiftEffects(giftFxStorageKey, next);
    },
    [giftFxStorageKey],
  );

  const handleIncomingBirthdayDone = useCallback((messageId: string) => {
    setIncomingBirthday((current) =>
      current && current.messageId === messageId ? null : current,
    );
  }, []);

  /** 弹窗里点「预览特效」：只播动画（preview=true），不假装已经送达。 */
  const previewGiftEffect = useCallback((giftId: string) => {
    setGiftEffect({ key: Date.now(), giftId, preview: true });
  }, []);

  /** 聊天页点礼物卡片「✨ 特效」重播：在聊天面板里播（不是全屏预览）。 */
  const replayGiftEffect = useCallback((giftId: string) => {
    setGiftEffect({ key: Date.now(), giftId, preview: false });
  }, []);

  /**
   * 打开送礼物弹窗。friendId 非空表示从某个好友入口（聊天头部 / 会话菜单）进入，
   * 弹窗会预选 TA；null 表示全局入口（搜索面板），默认选列表第一个好友。
   */
  const openGiftBox = (friendId: string | null = null) => {
    setModal(null);
    setGiftTarget(friendId);
    setGiftOpen(true);
  };

  /**
   * 送礼成功：余额 / 亲密度立即对齐，并把服务端写好的礼物消息插进对应会话。
   * 实时 message:new 也会到（同一条消息），这里按 id 去重；会话没加载时不动列表，
   * 打开会话后服务端历史里会有这条消息。
   */
  const handleGiftSent = useCallback(
    (result: GiftSendResponse) => {
      setGiftFriends((previous) => ({
        ...previous,
        [result.intimacy.userId]: result.intimacy,
      }));
      syncCoinBalance(result.balance);
      refreshCoinSummary(1200);
      // 送出成功：先关掉送礼弹窗，让用户回到聊天页——特效现在是在聊天面板里播的。
      setGiftOpen(false);
      // 播这件礼物的专属特效。每件礼物一套独立设计，
      // 价格越高档位越高（小雏菊 2.1s 轻巧收尾 → 永恒之约 5.4s 铺满整屏）。
      setGiftEffect({
        key: Date.now(),
        giftId: result.gift.giftId,
        toName: result.intimacy.name,
        note: result.gift.note,
        intimacy: result.gift.intimacy,
        preview: false,
      });
      const message = result.message;
      setMessages((previous) => {
        const list = previous[message.conversationId];
        if (!list) return previous;
        if (list.some((item) => item.id === message.id)) return previous;
        return {
          ...previous,
          [message.conversationId]: [...list, message],
        };
      });
      setConversations((previous) => {
        if (!previous.some((item) => item.id === message.conversationId)) {
          return previous;
        }
        return sortConversations(
          previous.map((item) =>
            item.id === message.conversationId
              ? { ...item, lastMessage: message }
              : item,
          ),
        );
      });
      // 礼物成就：送出后检查有没有新解锁的，第一次达成时轻提示一句。
      void api
        .fetchGiftAchievements()
        .then((stats) => {
          const fresh = newlyUnlockedAchievements(stats);
          if (fresh.length === 0) return;
          markAchievementsSeen(fresh.map((item) => item.id));
          showToast(`解锁礼物成就：${fresh[0].emoji} ${fresh[0].title}`);
        })
        .catch(() => undefined);
    },
    [syncCoinBalance, refreshCoinSummary, showToast],
  );

  const sendGameEvent = useCallback((event: ServerEvent) => {
    socketRef.current?.send(event);
  }, []);

  /** 接受好友的对战邀请：打开小程序并自动用房间码加入。 */
  const acceptGameInvite = () => {
    if (!gameInvite) return;
    const invite = gameInvite;
    setGameInvite(null);
    setMiniJoinRequest({
      code: invite.code,
      gameId: invite.gameId,
      fromName: invite.from.name,
      nonce: Date.now(),
    });
    setView("mini");
    setMobileChat(true);
    setCoupleOpen(false);
    setModal(null);
  };

  const declineGameInvite = () => {
    if (!gameInvite) return;
    socketRef.current?.send({
      type: "game:invite-decline",
      roomId: gameInvite.roomId,
    });
    setGameInvite(null);
  };

  /** 从附近的人打开会话：先并入列表，再走统一的 openConversation。 */
  const openNearbyChat = (conversation: Conversation) => {
    setConversations((previous) =>
      sortConversations([
        conversation,
        ...previous.filter((item) => item.id !== conversation.id),
      ]),
    );
    void openConversation(conversation);
  };

  /** 恋爱报告空状态的「去聊天」：找到和 TA 的单聊，切回聊天页。 */
  const openLovePartnerChat = (partnerId: string) => {
    const conversation = conversationsRef.current.find(
      (item) => item.kind === "direct" && item.peer.id === partnerId,
    );
    if (!conversation) {
      showToast("还没找到和 TA 的会话，先在列表里打开聊天");
      return;
    }
    setView("chat");
    setMobileChat(true);
    void openConversation(conversation, true);
  };

  const loadMoreMoments = async () => {
    const author = momentsAuthorRef.current;
    if (author) {
      const last = profileMomentsRef.current.at(-1);
      if (!last || profileMomentsLoadingMore) return;
      setProfileMomentsLoadingMore(true);
      try {
        const page = await api.fetchUserMoments(author.id, {
          before: last.createdAt,
          beforeId: last.id,
          limit: 20,
        });
        if (momentsAuthorRef.current?.id !== author.id) return;
        setProfileMoments((previous) => {
          const seen = new Set(previous.map((item) => item.id));
          return [...previous, ...page.moments.filter((item) => !seen.has(item.id))];
        });
        setProfileMomentsHasMore(page.hasMore);
        setProfileMomentRelation(page.relation);
      } catch (error) {
        if (momentsAuthorRef.current?.id !== author.id) return;
        showToast(error instanceof Error ? error.message : "加载更多动态失败");
      } finally {
        if (momentsAuthorRef.current?.id === author.id) {
          setProfileMomentsLoadingMore(false);
        }
      }
      return;
    }
    const last = momentsRef.current.at(-1);
    if (!last || momentsLoadingMore) return;
    const scope = momentFeedScopeRef.current;
    setMomentsLoadingMore(true);
    try {
      const page = await api.fetchMoments({
        before: last.createdAt,
        beforeId: last.id,
        limit: 20,
        scope,
      });
      if (scope !== momentFeedScopeRef.current) return;
      setMoments((previous) => {
        const seen = new Set(previous.map((item) => item.id));
        return [...previous, ...page.moments.filter((item) => !seen.has(item.id))];
      });
      setMomentsHasMore(page.hasMore);
    } catch (error) {
      showToast(error instanceof Error ? error.message : "加载更多动态失败");
    } finally {
      setMomentsLoadingMore(false);
    }
  };

  /** 先本地切换，失败再回滚；网络往返期间点赞手感不会卡顿。 */
  const toggleLikeMoment = async (moment: Moment) => {
    const meUser = meRef.current;
    if (!meUser) return;
    const liked = moment.likedBy.some((user) => user.id === meUser.id);
    const optimistic: Moment = {
      ...moment,
      likedBy: liked
        ? moment.likedBy.filter((user) => user.id !== meUser.id)
        : [...moment.likedBy, meUser],
    };
    replaceMoment(optimistic);
    try {
      const result = await api.toggleMomentLike(moment.id);
      replaceMoment(result.moment);
    } catch (error) {
      replaceMoment(moment);
      showToast(error instanceof Error ? error.message : "点赞失败");
    }
  };

  const commentMoment = async (
    moment: Moment,
    content: string,
    replyToCommentId?: string,
  ): Promise<boolean> => {
    try {
      const result = await api.addMomentComment(
        moment.id,
        content,
        replyToCommentId,
      );
      replaceMoment(result.moment);
      return true;
    } catch (error) {
      showToast(error instanceof Error ? error.message : "评论失败");
      return false;
    }
  };

  const removeMoment = async (moment: Moment) => {
    if (
      !(await confirm({
        title: "删除这条动态？",
        description: "图片和评论会一起删除，删除后无法恢复。",
        confirmText: "删除",
        danger: true,
      }))
    ) {
      return;
    }
    try {
      await api.deleteMoment(moment.id);
      setMoments((previous) => previous.filter((item) => item.id !== moment.id));
      setProfileMoments((previous) =>
        previous.filter((item) => item.id !== moment.id),
      );
      showToast("动态已删除");
    } catch (error) {
      showToast(error instanceof Error ? error.message : "删除动态失败");
    }
  };

  const removeMomentComment = async (moment: Moment, commentId: string) => {
    try {
      const updated = await api.deleteMomentComment(moment.id, commentId);
      replaceMoment(updated);
    } catch (error) {
      showToast(error instanceof Error ? error.message : "删除评论失败");
    }
  };

  const handleMomentPublished = (moment: Moment) => {
    const scope = momentFeedScopeRef.current;
    // 广场只放公开动态；好友动态里则连自己的审核中动态也先显示出来。
    const showHere =
      scope === "all"
        ? moment.isPublic && moment.status === "published"
        : true;
    if (showHere) {
      setMoments((previous) =>
        previous.some((item) => item.id === moment.id)
          ? previous
          : [moment, ...previous],
      );
    }
    const profileAuthor = momentsAuthorRef.current;
    if (profileAuthor && profileAuthor.id === moment.author.id) {
      setProfileMoments((previous) =>
        previous.some((item) => item.id === moment.id)
          ? previous
          : [moment, ...previous],
      );
    }
    if (scope === "friends") setMomentsUnseen(0);
    showToast(
      moment.status === "pending"
        ? "已提交审核，通过后好友才能看到"
        : moment.isPublic
          ? "已发布到朋友圈和广场"
          : "已发布到好友动态",
    );
    void refreshBootstrap().catch(() => undefined);
  };

  /** 保存某个会话的免打扰设置；先本地乐观更新，接口失败再回滚。 */
  const saveConversationMute = async (
    muted: boolean,
    muteUntil?: number | null,
  ) => {
    const target = activeConversation;
    if (!target) return;
    const before = conversationsRef.current;
    const optimistic: Conversation = {
      ...target,
      muted,
      muteUntil: muted && muteUntil ? muteUntil : undefined,
    };
    setConversations((previous) =>
      previous.map((item) => (item.id === target.id ? optimistic : item)),
    );
    try {
      const updated = await api.updateConversationSettings(
        target.id,
        muted,
        muteUntil,
      );
      setConversations((previous) =>
        previous.map((item) => (item.id === updated.id ? updated : item)),
      );
      showToast(
        muted
          ? `已开启免打扰 · ${muteStatusLabel(updated)}`
          : "已关闭消息免打扰",
      );
    } catch (error) {
      setConversations(before);
      showToast(error instanceof Error ? error.message : "免打扰设置失败");
      throw error;
    }
  };

  /**
   * 置顶 / 取消置顶（会话列表右键菜单、聊天头部「⋯」、会话设置弹窗共用）。
   * 先本地乐观更新并重排，接口失败回滚；弹窗里的按钮依赖这里的 reject 恢复状态。
   */
  const saveConversationPinned = async (
    conversationId: string,
    pinned: boolean,
  ): Promise<void> => {
    const target = conversationsRef.current.find(
      (item) => item.id === conversationId,
    );
    if (!target) return;
    const before = conversationsRef.current;
    setConversations((previous) =>
      sortConversations(
        previous.map((item) =>
          item.id === conversationId ? { ...item, pinned } : item,
        ),
      ),
    );
    try {
      const updated = await api.setConversationPinned(conversationId, pinned);
      setConversations((previous) =>
        sortConversations(
          previous.map((item) => (item.id === updated.id ? updated : item)),
        ),
      );
      showToast(
        `${pinned ? "已置顶" : "已取消置顶"}「${updated.peer.name}」`,
      );
    } catch (error) {
      setConversations(before);
      showToast(error instanceof Error ? error.message : "置顶设置失败");
      throw error;
    }
  };

  /** 特别关心：只影响自己的提醒，不影响对方。 */
  const saveConversationPriority = async (priority: boolean) => {
    const target = activeConversation;
    if (!target) return;
    const before = conversationsRef.current;
    setConversations((previous) =>
      previous.map((item) =>
        item.id === target.id ? { ...item, priority } : item,
      ),
    );
    try {
      const updated = await api.setConversationPriority(target.id, priority);
      setConversations((previous) =>
        previous.map((item) => (item.id === updated.id ? updated : item)),
      );
      showToast(
        priority
          ? `${updated.peer.name} 已设为特别关心，免打扰也会提醒`
          : "已关闭特别关心",
      );
      void refreshReminderCenter();
    } catch (error) {
      setConversations(before);
      showToast(error instanceof Error ? error.message : "特别关心设置失败");
      throw error;
    }
  };

  /** 保存好友备注：备注只对自己可见，对方不会收到通知。 */
  const saveFriendRemark = async (remark: string) => {
    const target = activeConversation;
    if (!target) return;
    try {
      const updated = await api.updateConversationRemark(target.id, remark);
      setConversations((previous) =>
        previous.map((item) => (item.id === updated.id ? updated : item)),
      );
      showToast(
        updated.peer.remark
          ? `已备注为「${updated.peer.name}」`
          : "已恢复对方昵称",
      );
      void refreshBootstrap().catch(() => undefined);
    } catch (error) {
      showToast(error instanceof Error ? error.message : "备注保存失败");
      throw error;
    }
  };

  const handleMarkAnnouncementRead = async (announcementId: string) => {
    const announcement = await api.markAnnouncementRead(announcementId);
    setReminderCenter((previous) =>
      previous
        ? {
            ...previous,
            announcements: previous.announcements.map((item) =>
              item.id === announcement.id ? announcement : item,
            ),
          }
        : previous,
    );
  };

  const handleMarkAllAnnouncementsRead = async () => {
    const center = await api.markAllAnnouncementsRead();
    setReminderCenter(center);
  };

  const handlePublishAnnouncement = async (input: {
    version: string;
    title: string;
    items: string[];
  }) => {
    const announcement = await api.publishAnnouncement(input);
    // 发布者自己不会收到 WebSocket 广播，本地直接补一条已读记录。
    setReminderCenter((previous) =>
      previous
        ? {
            ...previous,
            announcements: [
              announcement,
              ...previous.announcements.filter(
                (item) => item.id !== announcement.id,
              ),
            ],
          }
        : previous,
    );
  };

  const sortReminders = (list: Reminder[]) =>
    [...list].sort((a, b) => a.nextAt - b.nextAt);

  const handleCreateReminder = async (input: {
    title: string;
    note: string;
    kind: Reminder["kind"];
    repeat: Reminder["repeat"];
    dueAt: number;
  }) => {
    const reminder = await api.createReminder(input);
    setReminderCenter((previous) =>
      previous
        ? { ...previous, reminders: sortReminders([...previous.reminders, reminder]) }
        : previous,
    );
  };

  const handleUpdateReminder = async (
    reminderId: string,
    patch: {
      title: string;
      note: string;
      kind: Reminder["kind"];
      repeat: Reminder["repeat"];
      dueAt: number;
    },
  ) => {
    const reminder = await api.updateReminder(reminderId, patch);
    setReminderCenter((previous) =>
      previous
        ? {
            ...previous,
            reminders: sortReminders(
              previous.reminders.map((item) =>
                item.id === reminder.id ? reminder : item,
              ),
            ),
          }
        : previous,
    );
  };

  const handleDeleteReminder = async (reminderId: string) => {
    await api.deleteReminder(reminderId);
    setReminderCenter((previous) =>
      previous
        ? {
            ...previous,
            reminders: previous.reminders.filter(
              (item) => item.id !== reminderId,
            ),
          }
        : previous,
    );
  };

  const openMomentSettings = () => {
    setMomentSettingsOpen(true);
  };

  const openModeration = () => {
    // 管理员的主页面就是审核工作台：入口统一切到整页视图，不再弹旧弹窗。
    setView("admin");
    setModerationVersion((previous) => previous + 1);
    void refreshBootstrap().catch(() => undefined);
  };

  const handleModerationUpdated = useCallback(() => {
    setModerationVersion((previous) => previous + 1);
    void refreshBootstrap().catch(() => undefined);
  }, [refreshBootstrap]);

  const reportMoment = (moment: Moment) => {
    setReportTarget({
      targetType: "moment",
      targetId: moment.id,
      label: `${moment.author.name} 的动态`,
    });
  };

  const reportComment = (moment: Moment, comment: MomentComment) => {
    setReportTarget({
      targetType: "moment_comment",
      targetId: comment.id,
      label: `${comment.author.name} 的评论：${comment.content.slice(0, 24)}`,
    });
  };

  /**
   * 这个会话此刻是不是真的在屏幕上。
   *
   * 手机 / iPad 竖屏 / 窄窗口是单栏布局：返回会话列表后 `activeId` 仍指向刚看过的
   * 会话，但聊天页已经不在屏幕上。只看 activeId 会把「列表页」当成「正在看这个会话」，
   * 于是好友（恰好是刚聊过的人）发来消息时：不弹提醒、未读不 +1、还被 markActiveRead
   * 350ms 后标成已读。桌面双栏聊天区常驻，只要 view 是聊天页就算正在看。
   */
  const isConversationOnScreen = useCallback((conversationId: string | null): boolean => {
    if (!conversationId) return false;
    if (viewRef.current !== "chat") return false;
    if (!deviceRef.current.twoPane && !mobileChatRef.current) return false;
    return activeIdRef.current === conversationId;
  }, []);

  /** 收到新消息时决定是否投递系统通知；会话信息可能还没同步过来。 */
  const maybeNotifyMessage = useCallback(
    (message: Message, conversation: Conversation | null) => {
      const meId = meRef.current?.id;
      if (!meId) return;
      const windowActive =
        document.visibilityState === "visible" &&
        (getDesktopBridge()
          ? desktopWindowActiveRef.current
          : document.hasFocus());
      if (
        !shouldNotifyMessage({
          message,
          meId,
          // 正在看朋友圈或附近的人时，即使聊天窗口还停在某个会话上，也照常提醒。
          // 单栏布局里返回会话列表（mobileChat=false）同样不算「正在看这个会话」。
          activeConversationId: isConversationOnScreen(activeIdRef.current)
            ? activeIdRef.current
            : null,
          prefs: notifyPrefsRef.current,
          windowActive,
          muted: conversation ? isConversationMuted(conversation) : false,
          priority: Boolean(conversation?.priority),
        })
      ) {
        return;
      }
      const prefs = notifyPrefsRef.current;
      // 自己选了提示音就先在页面里播（同步播放缓存好的 AudioBuffer）；
      // 真的响起来了才让系统通知静音，否则让系统提示音兜底。
      const customSoundPlaying = playMessageSound(
        prefs.customSoundId,
        prefs.sound,
      );
      void notifyIncomingMessage({
        message,
        conversation,
        prefs,
        customSoundPlaying,
        // 拍一拍的推送正文按被拍者视角写（「“A” 拍了拍你」），其它类型忽略。
        meId,
      });
    },
    [isConversationOnScreen],
  );

  /**
   * 拍一拍（双击头像，契约见 POKE_SPEC.md）。
   *
   * - 单聊：拍对方（服务端固定目标，沿用第一轮的无 body 调用）；
   * - 群聊：拍 `targetUserId` 这个成员（可以传自己 = 拍自己），必须在本群成员里；
   * - 本地 1.2 秒节流 + 同会话在途去重：双击 / 连点只会发一次请求；
   * - 成功把返回的消息按 id 幂等插进当前会话（WS message:new 可能先到），
   *   并同步会话摘要，列表预览 / 置顶排序立即更新；会话历史没加载过就不动
   *   列表，等打开会话时从服务端历史里拿；
   * - 失败直接展示服务端文案（429「拍得太快啦，歇一下再拍」、
   *   403「对方已将你拉黑，消息无法发送」、群聊 target 非法等）。
   */
  const pokePeer = useCallback(
    (targetUserId?: string) => {
      const conversationId = activeIdRef.current;
      if (!conversationId) return;
      const now = Date.now();
      if (now - pokeLastAtRef.current < POKE_THROTTLE_MS) return;
      const conversation = conversationsRef.current.find(
        (item) => item.id === conversationId,
      );
      if (!conversation) return;
      const meId = meRef.current?.id ?? "";
      const isGroup = conversation.kind === "group";
      let target: string | undefined;
      if (isGroup) {
        // 群聊：只能拍本群成员或自己（双击自己的头像 = 拍自己）。
        const isMember = Boolean(
          targetUserId &&
            (targetUserId === meId ||
              conversation.members?.some((member) => member.id === targetUserId)),
        );
        if (!isMember) return;
        target = targetUserId;
      } else if (conversation.kind !== "direct" || conversation.peer.isAi) {
        // AI 助手 / 文件传输助手不可拍（防御；ChatView 不会传）。
        return;
      }
      // 单聊不带 target（服务端固定拍对方，保持第一轮调用完全一致）；
      // 群聊按「会话 + 被拍人」在途去重，避免同一目标连点重复请求。
      const inFlightKey = `${conversationId}:${target ?? ""}`;
      if (pokeInFlightRef.current.has(inFlightKey)) return;
      pokeLastAtRef.current = now;
      pokeInFlightRef.current.add(inFlightKey);
      void api
        .pokeConversation(conversationId, target)
        .then((message) => {
          // 拍成功了才响「啵」：请求被冷却/禁言拒绝时不播。
          playEffectSound("poke");
          setMessages((previous) => {
            const list = previous[message.conversationId];
            // 历史还没加载（没打开过这个会话）：不动列表，打开后服务端历史里有。
            if (!list) return previous;
            if (list.some((item) => item.id === message.id)) return previous;
            // WS 可能已经把这条推进来了；按 seq 插到正确位置，保证顺序稳定。
            const next = [...list, message].sort((a, b) => a.seq - b.seq);
            return { ...previous, [message.conversationId]: next };
          });
          setConversations((previous) =>
            sortConversations(
              previous.map((item) =>
                item.id === message.conversationId
                  ? { ...item, lastMessage: message }
                  : item,
              ),
            ),
          );
        })
        .catch((error: unknown) => {
          showToast(error instanceof Error ? error.message : "拍一拍失败");
        })
        .finally(() => {
          pokeInFlightRef.current.delete(inFlightKey);
        });
    },
    [showToast],
  );

  /**
   * 把一条消息替换成撤回墓碑：清空正文、记录撤回时间。
   * 服务端实时事件和撤回接口的返回值都会走这里，重复执行是幂等的。
   */
  const applyMessageRecall = useCallback((message: Message) => {
    const recalledAt = message.recalledAt ?? Date.now();
    setMessages((previous) => {
      const list = previous[message.conversationId];
      if (!list || !list.some((item) => item.id === message.id)) {
        return previous;
      }
      return {
        ...previous,
        [message.conversationId]: list.map((item) =>
          item.id === message.id
            ? {
                ...item,
                content: "",
                recalledAt,
                pending: false,
                failed: false,
                transcript: null,
              }
            : item,
        ),
      };
    });
    setConversations((previous) =>
      previous.map((item) =>
        item.id === message.conversationId &&
        item.lastMessage?.id === message.id
          ? {
              ...item,
              lastMessage: {
                ...item.lastMessage,
                content: "",
                recalledAt,
              },
            }
          : item,
      ),
    );
    setReminderCenter((previous) =>
      previous
        ? {
            ...previous,
            priority: previous.priority.map((item) =>
              item.conversationId === message.conversationId &&
              item.lastMessage?.id === message.id
                ? {
                    ...item,
                    lastMessage: {
                      ...item.lastMessage,
                      content: "",
                      recalledAt,
                    },
                  }
                : item,
            ),
          }
        : previous,
    );
  }, []);

  const openConversationById = useCallback(
    (conversationId: string) => {
      // 从联系人 / 搜索里打开：恢复显示（微信同样会重新出现在列表里）。
      unhideConversation(conversationId);
      // 提醒/公告通知点开后落在提醒中心，而不是某个会话。
      if (conversationId === "reminders") {
        setReminderOpen(true);
        void refreshReminderCenter();
        return;
      }
      const existing = conversationsRef.current.find(
        (item) => item.id === conversationId,
      );
      if (existing) {
        void openConversation(existing);
        return;
      }
      void refreshBootstrap()
        .then((data) => {
          const conversation = data.conversations.find(
            (item) => item.id === conversationId,
          );
          if (conversation) void openConversation(conversation);
        })
        .catch(() => undefined);
    },
    [openConversation, refreshBootstrap, refreshReminderCenter],
  );

  /** ChatView 定位 / 高亮结束后清空目标消息，避免下次正常打开同一会话又高亮一次。 */
  const clearFocusMessage = useCallback(() => setFocusMessageId(null), []);

  /**
   * 从全局搜索点「聊天记录」结果：打开会话并把目标消息定位到视野中央。
   *
   * 取数分两种，避免为了看一眼老消息把整段历史都翻一遍：
   * - 命中消息还在最新一页里（距最新不足一页）：按普通方式加载最新 100 条；
   * - 更早的历史：以命中消息为中心取前后各 25 条的小窗口（before 是排他游标）。
   * 消息写进 state 后由 ChatView 负责滚动 + 高亮（focusMessageId），App 不直接碰 DOM。
   */
  const openMessageHit = useCallback(
    async (hit: MessageSearchHit) => {
      const hitSeq = hit.message.seq;
      let conversation = conversationsRef.current.find(
        (item) => item.id === hit.conversationId,
      );
      if (!conversation) {
        // 会话列表可能滞后（例如刚被拉进群）：刷新一次再找。
        try {
          const data = await refreshBootstrap();
          conversation = data.conversations.find(
            (item) => item.id === hit.conversationId,
          );
        } catch {
          // 刷新失败也按「会话不存在」处理：没有会话列表就打不开。
        }
      }
      if (!conversation) {
        showToast("这条消息所在的会话已经找不到了");
        return;
      }

      // 从这里开始算一次有效的跳转；期间用户手动切会话会让 token 失效。
      const token = ++focusJumpToken.current;
      const conversationId = conversation.id;
      setFocusMessageId(null);
      setActiveId(conversationId);
      setMobileChat(true);
      setCoupleOpen(false);
      // 点搜索结果等同于打开会话：切回聊天主视图并清掉这个会话的提醒。
      setView("chat");
      clearConversationNotification(conversationId);

      const latestSeq = conversation.lastMessage?.seq ?? 0;
      const nearLatest = latestSeq - hitSeq < MESSAGE_PAGE_SIZE;
      setLoadingMessages(true);
      try {
        const page = nearLatest
          ? await api.fetchMessages(conversationId, { limit: MESSAGE_PAGE_SIZE })
          : await api.fetchMessages(conversationId, {
              // 排他游标：窗口 = 命中前 25 ~ 命中后 25，共 51 条。
              before: hitSeq + 26,
              limit: 51,
            });
        if (token !== focusJumpToken.current) return;
        // 直接替换这一页，不 merge 缓存：窗口页可能和缓存里的最新页错开，
        // 混在一起会留下跳号；hasMore 用本页返回值，保证还能继续往上翻。
        setMessages((previous) => ({
          ...previous,
          [conversationId]: page.messages,
        }));
        setMessageHistory((previous) => ({
          ...previous,
          [conversationId]: { hasMore: page.hasMore, loading: false },
        }));
        seedTranscripts(page.messages);
        // 搜索跳转拿到的也是真实服务端历史，之后打开会话可以复用缓存。
        historyLoadedRef.current.add(conversationId);
        // 消息已经进 state，交棒给 ChatView 的 focus effect 滚动 + 高亮。
        setFocusMessageId(hit.message.id);
      } catch {
        if (token !== focusJumpToken.current) return;
        showToast("聊天记录打开失败，请重试");
        // 回退成普通打开会话：至少让用户落在最新消息上。
        void openConversation(conversation, true);
      } finally {
        // 只有这次跳转仍然有效时才收 loading，避免盖掉用户新会话的加载态。
        if (token === focusJumpToken.current) setLoadingMessages(false);
      }
    },
    [openConversation, refreshBootstrap, seedTranscripts, showToast],
  );

  const updateNotifyPrefs = useCallback((patch: Partial<NotifyPrefs>) => {
    setNotifyPrefs((previous) => {
      const next = { ...previous, ...patch };
      saveNotifyPrefs(next);
      return next;
    });
  }, []);

  // 自定义新消息提示音：进 App 时初始化本机音效库（手势解锁 + 退出清理），
  // 选中的音频提前解码好，消息到达时才能立刻响，不用现场解码。
  useEffect(() => initMessageSounds(), []);
  useEffect(() => {
    void preloadMessageSound(notifyPrefs.customSoundId);
  }, [notifyPrefs.customSoundId]);

  // ---------- 心情 ----------

  /** 心情变化后把 `me` 同步到侧栏、设置和朋友圈封面。 */
  const applyMoodUser = useCallback((user: User) => {
    setMe(user);
    setMoments((previous) =>
      previous.map((moment) =>
        moment.author.id === user.id ? { ...moment, author: user } : moment,
      ),
    );
  }, []);

  const saveMood = useCallback(
    async (mood: MoodKey, note = "") => {
      const result = await api.setMood(mood, note);
      applyMoodUser(result.user);
      // 配文可能被服务端清洗过（折叠空白 / 审核），toast 用服务端返回的那份。
      showToast(
        `今天的心情：${result.mood.emoji} ${result.mood.label}${
          result.mood.note ? ` · ${result.mood.note}` : ""
        }`,
      );
      void refreshBootstrap().catch(() => undefined);
    },
    [applyMoodUser, refreshBootstrap, showToast],
  );

  const clearMyMood = useCallback(async () => {
    const result = await api.clearMood();
    applyMoodUser(result.user);
    showToast("已取消心情");
    void refreshBootstrap().catch(() => undefined);
  }, [applyMoodUser, refreshBootstrap, showToast]);

  const openMoodPicker = useCallback(() => {
    // 从设置页打开时先关掉设置弹窗，避免两层弹窗叠在一起。
    setModal(null);
    setMoodOpen(true);
  }, []);

  const openFriendsMood = useCallback(() => {
    // 好友心情面板和设置 / 其它弹窗不叠着开。
    setModal(null);
    setFriendsMoodOpen(true);
  }, []);

  // 免打扰会话只显示小红点，不计入 Dock 角标；限时免打扰到期后自动恢复计数。
  const unreadTotal = useMemo(
    () =>
      conversations.reduce(
        (sum, item) =>
          sum + (isConversationMuted(item) ? 0 : item.unreadCount),
        0,
      ),
    // muteClock 让限时免打扰到点后重新计算一次。
    [conversations, muteClock],
  );

  useEffect(() => {
    setUnreadBadge(unreadTotal);
  }, [unreadTotal]);

  // 提醒中心角标由客户端自己算：提醒到点/公告已读都即时更新，不用等下一次接口。
  const reminderCounts = useMemo(() => {
    const now = reminderClock || Date.now();
    const updates =
      reminderCenter?.announcements.filter((item) => !item.read).length ?? 0;
    const due =
      reminderCenter?.reminders.filter((item) => isReminderDue(item, now))
        .length ?? 0;
    const priorityUnread =
      reminderCenter?.priority.reduce(
        (sum, item) => sum + item.unreadCount,
        0,
      ) ?? 0;
    return {
      updates,
      reminders: due,
      priority: priorityUnread,
      total: updates + due + priorityUnread,
    };
  }, [reminderCenter, reminderClock]);

  const reminderData = useMemo(
    () =>
      reminderCenter
        ? { ...reminderCenter, counts: reminderCounts }
        : null,
    [reminderCenter, reminderCounts],
  );

  useEffect(() => {
    const now = Date.now();
    const next = conversations
      .filter(
        (item) =>
          item.muted && item.muteUntil !== undefined && item.muteUntil > now,
      )
      .map((item) => item.muteUntil as number)
      .sort((a, b) => a - b)[0];
    if (!next) return;
    const timer = window.setTimeout(
      () => setMuteClock((previous) => previous + 1),
      Math.min(next - now + 500, 2_147_483_000),
    );
    return () => window.clearTimeout(timer);
  }, [conversations, muteClock]);

  useEffect(() => {
    return () => setUnreadBadge(0);
  }, []);

  useEffect(() => {
    // 浏览器回退路径：点通知时聚焦窗口并打开会话。
    return setNotificationOpenHandler(openConversationById);
  }, [openConversationById]);

  useEffect(() => {
    const bridge = getDesktopBridge();
    if (!bridge) return;
    const applyState = (state: WindowState) => {
      desktopWindowActiveRef.current =
        state.focused && state.visible && !state.minimized;
    };
    void bridge
      .windowState()
      .then(applyState)
      .catch(() => undefined);
    return bridge.onWindowState(applyState);
  }, []);

  useEffect(() => {
    const bridge = getDesktopBridge();
    if (!bridge) return;
    const offOpen = bridge.onOpenConversation(openConversationById);
    const offError = bridge.onNotificationError((message) => {
      const now = Date.now();
      if (now - notifyErrorToastAt.current < 30_000) return;
      notifyErrorToastAt.current = now;
      showToast(
        `系统通知发送失败：${message}。请在「系统设置 → 通知 → Paopao」里允许通知`,
      );
    });
    const offResume = bridge.onSystemResume(() => {
      // 系统睡眠期间收不到实时消息；唤醒后同步一次，角标和未读数随之更新。
      void refreshBootstrap().catch(() => undefined);
    });
    return () => {
      offOpen();
      offError();
      offResume();
    };
  }, [openConversationById, refreshBootstrap, showToast]);

  const directCallActiveRef = useRef(false);
  const groupCallActiveRef = useRef(false);
  const call = useCall({
    me,
    enabled: wsStatus === "open",
    busyRef: groupCallActiveRef,
    send: (event) => socketRef.current?.send(event),
    onNotice: showToast,
  });
  const groupCall = useGroupCall({
    me,
    enabled: wsStatus === "open",
    busyRef: directCallActiveRef,
    send: (event) => socketRef.current?.send(event),
    onNotice: showToast,
  });
  directCallActiveRef.current = Boolean(call.call);
  groupCallActiveRef.current = Boolean(groupCall.call);

  // 通话提醒：来电铃声 + 页面不在前台时的系统通知/标题闪烁（设置「通话提醒」可关）。
  useCallAlerts({
    direct: call.call,
    group: groupCall.call,
    enabled: notifyPrefs.callAlerts,
    wakeScreen: notifyPrefs.wakeScreen,
  });

  // 通话结束后兜底刷新：即使 message:new 丢了，聊天气泡和会话列表也要出现通话记录。
  const lastCallEndKey = useRef("");
  useEffect(() => {
    const directEnded = Boolean(
      call.call &&
        (call.call.status === "ended" || call.call.status === "failed"),
    );
    const groupEnded = Boolean(
      groupCall.call &&
        (groupCall.call.status === "ended" || groupCall.call.status === "failed"),
    );
    const target = directEnded
      ? call.call
      : groupEnded
        ? groupCall.call
        : null;
    if (!target) return;
    const key = `${target.id ?? target.conversationId}:${target.status}`;
    if (lastCallEndKey.current === key) return;
    lastCallEndKey.current = key;
    const conversationId = target.conversationId;
    const timer = window.setTimeout(() => {
      if (
        messagesRef.current[conversationId] ||
        activeIdRef.current === conversationId
      ) {
        void refreshConversationMessages(conversationId);
      }
      void refreshBootstrap().catch(() => undefined);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [call.call, groupCall.call, refreshBootstrap, refreshConversationMessages]);

  const handleEvent = useCallback(
    (event: ServerEvent) => {
      switch (event.type) {
        case "love:updated": {
          // 对方的恋爱空间动作（开始一轮 / 交卷 / 打卡）。
          // 页面打开时：版本号 +1 让 LoveSpaceView 自己重拉 space，并 toast 一句；
          // 页面没打开时：只静默累加版本号，不发 toast、不震动（不打扰）。
          setLoveVersion((version) => version + 1);
          if (viewRef.current === "love") {
            const loveEvent = event as LoveUpdatedEvent & { score?: number };
            const text = loveEventToast(
              loveEvent.kind,
              String(loveEvent.actorName ?? "TA"),
              {
                score:
                  typeof loveEvent.score === "number"
                    ? loveEvent.score
                    : undefined,
              },
            );
            if (text) showToast(text);
          }
          break;
        }
        case "coins:updated": {
          // 任何余额变化（自己赚 / 花，或另一台设备赚 / 花）都推给本人所有设备：
          // 先同步余额、弹一条轻提示，再防抖重拉 summary 对齐任务进度和商店状态。
          const balance = Number(event.balance);
          const delta = Number(event.delta) || 0;
          if (Number.isFinite(balance)) syncCoinBalance(balance);
          const reason = String(event.reason ?? "");
          // 送礼物扣币由礼物弹窗自己给成功提示（「已把 🌹 玫瑰送给 …」），
          // 不再叠一条「送出礼物 −50」的自动 toast；其余原因照旧提示。
          const silent = reason === "gift_send";
          const label =
            typeof event.label === "string" && event.label.trim()
              ? event.label.trim()
              : coinReasonLabel(reason);
          // 首屏绑定成功时服务端会推 coins:updated；这时首屏已经用奖励卡展示，
          // 不要再弹一条盖住「进入你们的空间」按钮。
          if (delta !== 0 && !silent && !onboardingVisibleRef.current) {
            const coinName =
              coinSummaryRef.current?.coinName ?? DEFAULT_COIN_NAME;
            // toast 复用 App 的 showToast：连续获得时后一条替换前一条，不刷屏。
            showToast(
              `${label || "金币变动"} ${delta > 0 ? "+" : "−"}${Math.abs(delta)} ${coinName}`,
            );
          }
          refreshCoinSummary(1200);
          break;
        }
        case "intimacy:updated": {
          // 一对好友的亲密度变化（自己送 / 收到礼物）：把新快照按 userId 写进
          // giftFriends，聊天头部徽章与礼物弹窗立即更新。friend 已按当前收件人
          // 视角套好备注名 / 头像，客户端不需要再算一遍。
          const friend = event.friend as GiftFriendIntimacy | undefined;
          if (!friend?.userId) break;
          setGiftFriends((previous) => ({
            ...previous,
            [friend.userId]: friend,
          }));
          break;
        }
        case "presence:init": {
          setOnline(new Set((event.userIds as string[]) ?? []));
          break;
        }
        case "presence": {
          const userId = event.userId as string;
          setOnline((previous) => {
            const next = new Set(previous);
            if (event.online) next.add(userId);
            else next.delete(userId);
            return next;
          });
          break;
        }
        case "ai-user:local-request": {
          // 本地模型派发：与当前是否正在看该会话无关，回包是异步的，不阻塞 WS 处理。
          void handleAiUserLocalRequest(event, meRef.current?.id ?? null);
          break;
        }
        case "message:transcript": {
          const transcript = event.transcript as MessageTranscript | undefined;
          if (transcript?.mediaId) {
            setTranscripts((previous) => ({
              ...previous,
              [transcript.mediaId]: {
                status: "done",
                text: transcript.text,
                engine: transcript.engine,
                lang: transcript.lang,
              },
            }));
          }
          break;
        }
        case "message:new": {
          const message = event.message as Message;
          // AI 助手回复会消耗额度：防抖刷新一次状态，头部额度 / 额度用完提示及时更新。
          if (isAiAssistantUserId(message.senderId)) {
            scheduleAiUserStatusRefresh();
          }
          if (message.transcript) seedTranscripts([message]);
          const currentUserId = meRef.current?.id;
          if (!currentUserId) return;
          // 对方发来的生日口令：双方都能看到特效（自己发的走 ChatView.send 那条路）。
          if (message.senderId !== currentUserId && message.type === "text") {
            const phrase = birthdayCakePhrase(message.content ?? "");
            if (phrase) {
              setIncomingBirthday({
                conversationId: message.conversationId,
                phrase,
                messageId: message.id,
              });
            }
          }
          const knownConversation =
            conversationsRef.current.find(
              (item) => item.id === message.conversationId,
            ) ?? null;
          // 拍一拍的「提醒口径」：只有被拍的人算被提醒（微信 7.0.14 / 群聊不打扰旁观者）。
          // - pokeForMe：这条是拍我（单聊对方拍我 / 群成员拍我 / 我自己拍自己）；
          // - pokeFromMe：这条是我发的（含拍自己、我的其它设备同步）；
          // - pokePassive：群里有人拍别人（旁观者）——只多一行信息流：不震动、不轻提示、
          //   不响提示音、不加未读；会话 lastMessage / 排序照常更新。
          // 隐藏的会话收到新消息：重新出现在列表里（和微信一致）。
          unhideConversation(message.conversationId);
          const pokeContent =
            message.type === "poke"
              ? parsePokeMessageContent(message.content)
              : null;
          const pokeForMe = pokeContent
            ? pokeContent.toUserId === currentUserId
            : false;
          const pokeFromMe =
            message.type === "poke" && message.senderId === currentUserId;
          const pokePassive = message.type === "poke" && !pokeForMe;
          // 收到好友送的礼物：聊天里渲染礼物卡片，这里再轻提示一句是谁送的。
          // 自己送出的礼物（多端同步）由送礼弹窗负责提示，不重复弹。
          if (message.type === "gift" && message.senderId !== currentUserId) {
            const giftContent = parseGiftMessageContent(message.content);
            const senderName =
              knownConversation?.peer.name ??
              knownConversation?.members?.find(
                (member) => member.id === message.senderId,
              )?.name ??
              "好友";
            showToast(
              `收到 ${senderName} 送的 ${
                giftContent ? `${giftContent.emoji}${giftContent.giftName}` : "礼物"
              }`,
            );
            // 收礼方也要看到特效：若此刻正开着这个会话，下面的播放 effect 会
            // 立刻播；否则入队，等用户点进来再播（刷新也丢不了）。
            enqueueIncomingGiftEffect(message, senderName);
          }
          // 拍我的人 → 手机轻震动（不支持的设备静默跳过）；正好在这个聊天里看着时
          // 弹一句轻提示。自己拍自己（pokeFromMe）/ 群聊旁观者 / 页面不可见 /
          // 不在当前会话都不在这里弹，交给下面的未读 + 通知链路（旁观者不提醒）。
          if (pokeForMe && !pokeFromMe) {
            try {
              navigator.vibrate?.([15, 30, 15]);
            } catch {
              // 桌面浏览器 / iOS Safari 没有震动能力，忽略。
            }
            // 被拍提示音：和震动同口径（只有被拍的人、且不是自己拍自己）；
            // 只在页面可见时响——后台时交给系统通知声音，避免两个声音叠在一起。
            if (document.visibilityState === "visible") {
              playEffectSound("poke-incoming");
            }
            const viewing =
              isConversationOnScreen(message.conversationId) &&
              document.visibilityState === "visible";
            if (viewing) {
              const senderName =
                knownConversation?.kind === "group"
                  ? knownConversation.members?.find(
                      (member) => member.id === message.senderId,
                    )?.name
                  : knownConversation?.peer.name;
              const pokeNotice = formatPokeNotice(
                pokeContent,
                currentUserId,
                senderName ?? "好友",
              );
              // 发现性引导：自己还没有任何自定义文案（全局 / 好友专属都没设）时，
              // 轻提示尾部追加一句设置引导；设过就不再打扰。系统通知正文保持干净。
              const hasCustomPokeText = Boolean(
                meRef.current?.pokeSuffix || pokeOverridesRef.current.length > 0,
              );
              showToast(
                hasCustomPokeText
                  ? pokeNotice
                  : `${pokeNotice}${POKE_SETTINGS_TOAST_HINT}`,
              );
            }
          }
          setTyping((previous) => ({
            ...previous,
            [message.conversationId]: false,
          }));
          setMessages((previous) => {
            const list = previous[message.conversationId];
            if (!list) return previous;
            const existingIndex = list.findIndex(
              (item) =>
                item.id === message.id ||
                (Boolean(message.clientMsgId) &&
                  item.clientMsgId === message.clientMsgId),
            );
            if (existingIndex >= 0) {
              const next = [...list];
              next[existingIndex] = message;
              return { ...previous, [message.conversationId]: next };
            }
            return {
              ...previous,
              [message.conversationId]: [...list, message],
            };
          });
          setConversations((previous) => {
            const current = previous.find((item) => item.id === message.conversationId);
            if (!current) return previous;
            // 单栏布局停在会话列表时（mobileChat=false）不算「正在看」，要累计未读。
            const isActive = isConversationOnScreen(message.conversationId);
            const fromMe = message.senderId === currentUserId;
            return sortConversations(
              previous.map((item) =>
                item.id === message.conversationId
                  ? {
                      ...item,
                      lastMessage: message,
                      // 拍一拍只有被拍者算未读：群聊旁观者 / 自己拍自己都不加
                      // （单聊被拍仍照常 +1，和第一轮一致）。
                      unreadCount:
                        isActive ||
                        fromMe ||
                        message.type === "system" ||
                        pokePassive
                          ? item.unreadCount
                          : item.unreadCount + 1,
                    }
                  : item,
              ),
            );
          });
          // 特别关心的未读数汇总在提醒中心：正在看这个会话时不算未读。
          // 拍一拍只有拍我时才 +1（群聊旁观者 / 自己拍自己不算）。
          if (
            knownConversation?.priority &&
            message.senderId !== currentUserId &&
            message.type !== "system" &&
            !pokePassive
          ) {
            const viewing =
              isConversationOnScreen(message.conversationId) &&
              document.visibilityState === "visible";
            if (!viewing) {
              setReminderCenter((previous) =>
                previous
                  ? {
                      ...previous,
                      priority: previous.priority.map((item) =>
                        item.conversationId === message.conversationId
                          ? {
                              ...item,
                              unreadCount: item.unreadCount + 1,
                              lastMessage: message,
                            }
                          : item,
                      ),
                    }
                  : previous,
              );
            }
          }
          if (pokePassive) {
            // 群聊旁观者（有人拍别人 / 拍自己）：只在信息流里多一行，
            // 不响提示音、不弹系统通知、不加未读——避免被一次拍一拍刷全体提醒。
          } else if (knownConversation) {
            maybeNotifyMessage(message, knownConversation);
          } else {
            // 对方新建会话后发来的第一条消息：等会话信息同步回来再提醒，
            // 这样通知标题能显示对方名字而不是“泡泡”。
            void refreshBootstrap()
              .then((data) => {
                const conversation =
                  data.conversations.find(
                    (item) => item.id === message.conversationId,
                  ) ?? null;
                maybeNotifyMessage(message, conversation);
              })
              .catch(() => maybeNotifyMessage(message, null));
          }
          break;
        }
        case "message:updated": {
          const message = event.message as Message | undefined;
          if (message?.id) replaceMessage(message);
          break;
        }
        case "message:reaction": {
          const conversationId = String(event.conversationId ?? "");
          const messageId = String(event.messageId ?? "");
          const reactions = (event.reactions ?? []) as Message["reactions"];
          if (!conversationId || !messageId) break;
          setMessages((previous) => {
            const list = previous[conversationId];
            if (!list) return previous;
            return {
              ...previous,
              [conversationId]: list.map((item) =>
                item.id === messageId ? { ...item, reactions } : item,
              ),
            };
          });
          break;
        }
        case "poll:updated": {
          const conversationId = String(event.conversationId ?? "");
          const messageId = String(event.messageId ?? "");
          const poll = event.poll as Message["poll"];
          if (!conversationId || !messageId) break;
          setMessages((previous) => {
            const list = previous[conversationId];
            if (!list) return previous;
            return {
              ...previous,
              [conversationId]: list.map((item) =>
                item.id === messageId ? { ...item, poll } : item,
              ),
            };
          });
          break;
        }
        case "message:recalled": {
          const message = event.message as Message | undefined;
          if (message?.id && message.conversationId) {
            applyMessageRecall(message);
          }
          break;
        }
        case "message:ack": {
          const message = event.message as Message;
          if (message.transcript) seedTranscripts([message]);
          const clientMsgId = event.clientMsgId as string;
          const timer = pendingTimers.current[clientMsgId];
          if (timer) {
            window.clearTimeout(timer);
            delete pendingTimers.current[clientMsgId];
          }
          setMessages((previous) => {
            const list = previous[message.conversationId];
            if (!list) return previous;
            const next = list.map((item) =>
              item.clientMsgId === clientMsgId ? message : item,
            );
            const seen = new Set<string>();
            return {
              ...previous,
              [message.conversationId]: next.filter((item) => {
                if (seen.has(item.id)) return false;
                seen.add(item.id);
                return true;
              }),
            };
          });
          setConversations((previous) =>
            sortConversations(
              previous.map((item) =>
                item.id === message.conversationId
                  ? { ...item, lastMessage: message }
                  : item,
              ),
            ),
          );
          break;
        }
        case "conversation:read": {
          const conversationId = event.conversationId as string;
          const userId = event.userId as string;
          const seq = Number(event.seq);
          setConversations((previous) =>
            previous.map((item) => {
              if (item.id !== conversationId) return item;
              if (userId === meRef.current?.id) {
                return {
                  ...item,
                  lastReadSeq: Math.max(item.lastReadSeq, seq),
                  unreadCount: 0,
                  markedUnread: false,
                };
              }
              return { ...item, peerReadSeq: Math.max(item.peerReadSeq, seq) };
            }),
          );
          break;
        }
        case "conversation:unread": {
          const conversationId = event.conversationId as string;
          setConversations((previous) =>
            previous.map((item) =>
              item.id === conversationId
                ? {
                    ...item,
                    unreadCount: Math.max(item.unreadCount, 1),
                    markedUnread: true,
                  }
                : item,
            ),
          );
          break;
        }
        case "typing": {
          const conversationId = event.conversationId as string;
          const userId = event.userId as string;
          if (userId === meRef.current?.id) return;
          const isTyping = Boolean(event.isTyping);
          if (typingTimers.current[conversationId]) {
            window.clearTimeout(typingTimers.current[conversationId]);
          }
          setTyping((previous) => ({ ...previous, [conversationId]: isTyping }));
          if (isTyping) {
            typingTimers.current[conversationId] = window.setTimeout(() => {
              setTyping((previous) => ({ ...previous, [conversationId]: false }));
            }, 3500);
          }
          break;
        }
        case "moment:new": {
          const moment = event.moment as Moment | undefined;
          if (!moment?.id) return;
          const meId = meRef.current?.id;
          const mine = moment.author.id === meId;
          const scope = momentFeedScopeRef.current;
          // 服务端会把公开动态推给所有人：好友流只收好友（和自己）的动态，
          // 广场只收公开动态，避免两种信息流互相串内容。
          const friendAuthor =
            mine ||
            conversationsRef.current.some(
              (conversation) =>
                conversation.kind === "direct" &&
                conversation.peer.id === moment.author.id,
            );
          const belongsHere = scope === "all" ? moment.isPublic : friendAuthor;
          const profileAuthor = momentsAuthorRef.current;
          if (profileAuthor && viewRef.current === "moments") {
            // 正在看某个人的个人朋友圈：只把 TA 的新动态插到当前列表，
            // 其它好友的新动态留给侧栏红点，等回到好友动态时再拉。
            if (moment.author.id === profileAuthor.id) {
              setProfileMoments((previous) =>
                previous.some((item) => item.id === moment.id)
                  ? previous
                  : [moment, ...previous],
              );
            } else if (!mine && friendAuthor) {
              setMomentsUnseen((previous) => previous + 1);
            }
            break;
          }
          if (belongsHere) {
            setMoments((previous) =>
              previous.some((item) => item.id === moment.id)
                ? previous
                : [moment, ...previous],
            );
          }
          if (!mine) {
            if (belongsHere && viewRef.current === "moments") {
              // 正看着朋友圈，新动态已经出现在列表顶部，顺手标记已读。
              void api.markMomentsSeen().catch(() => undefined);
            } else if (friendAuthor) {
              // 侧栏红点只统计好友的新动态，广场里的陌生人不计数。
              setMomentsUnseen((previous) => previous + 1);
            }
          }
          break;
        }
        case "moment:updated": {
          const moment = event.moment as Moment | undefined;
          if (!moment?.id) return;
          setMoments((previous) =>
            previous.map((item) => (item.id === moment.id ? moment : item)),
          );
          setProfileMoments((previous) =>
            previous.map((item) => (item.id === moment.id ? moment : item)),
          );
          const meId = meRef.current?.id;
          const actor = event.actor as User | undefined;
          const reason = String(event.reason ?? "");
          const comment = event.comment as MomentComment | undefined;
          const mineAsAuthor = moment.author.id === meId;
          const repliesToMe = comment?.replyTo?.author.id === meId;
          if (actor && actor.id !== meId) {
            if (reason === "like" && mineAsAuthor) {
              showToast(`${actor.name} 赞了你的动态`);
            } else if (reason === "comment") {
              // 回复我的评论优先提示；否则才提示评论了我的动态。
              if (repliesToMe) showToast(`${actor.name} 回复了你的评论`);
              else if (mineAsAuthor) showToast(`${actor.name} 评论了你的动态`);
            }
          }
          break;
        }
        case "moment:deleted": {
          const momentId = String(event.momentId ?? "");
          if (!momentId) return;
          setMoments((previous) =>
            previous.filter((item) => item.id !== momentId),
          );
          setProfileMoments((previous) =>
            previous.filter((item) => item.id !== momentId),
          );
          break;
        }
        case "moment:moderated": {
          const moment = event.moment as Moment | undefined;
          if (!moment?.id) return;
          setMoments((previous) => {
            const known = previous.some((item) => item.id === moment.id);
            if (
              !known &&
              moment.status === "published" &&
              moment.isPublic &&
              momentFeedScopeRef.current === "all"
            ) {
              return [moment, ...previous];
            }
            return previous.map((item) => (item.id === moment.id ? moment : item));
          });
          setProfileMoments((previous) => {
            const known = previous.some((item) => item.id === moment.id);
            if (
              !known &&
              momentsAuthorRef.current?.id === moment.author.id &&
              moment.status === "published"
            ) {
              return [moment, ...previous];
            }
            return previous.map((item) => (item.id === moment.id ? moment : item));
          });
          const reason = String(event.reason ?? "");
          if (moment.author.id === meRef.current?.id) {
            if (moment.status === "published") {
              showToast(reason === "approved" ? "动态已通过审核" : "动态已恢复");
            } else {
              showToast(
                moment.reviewReason
                  ? `动态未通过审核：${moment.reviewReason}`
                  : "动态被下架了",
              );
            }
          }
          setModerationVersion((previous) => previous + 1);
          void refreshBootstrap().catch(() => undefined);
          break;
        }
        case "moderation:updated": {
          setModerationVersion((previous) => previous + 1);
          void refreshBootstrap().catch(() => undefined);
          break;
        }
        case "announcement:new": {
          const announcement = event.announcement as Announcement;
          setReminderCenter((previous) => {
            if (!previous) return previous;
            if (
              previous.announcements.some((item) => item.id === announcement.id)
            ) {
              return previous;
            }
            return {
              ...previous,
              announcements: [announcement, ...previous.announcements],
            };
          });
          showToast(`Paopao 更新 · ${announcement.title}`);
          const windowActive =
            document.visibilityState === "visible" &&
            (getDesktopBridge()
              ? desktopWindowActiveRef.current
              : document.hasFocus());
          // 正在看提醒中心时不重复弹系统通知，红点和 toast 已经够了。
          if (
            notifyPrefsRef.current.enabled &&
            (!windowActive || !reminderOpenRef.current)
          ) {
            void notifyAnnouncement(announcement, notifyPrefsRef.current);
          }
          break;
        }
        case "couple:updated": {
          // 事件名沿用旧的 couple:updated，payload 现在是任意模式的一段关系
          //（解绑时 mode 也会带上，用来知道该移除哪一段）。
          applyRelationship(event.couple as RelationshipState);
          void refreshBootstrap().catch(() => undefined);
          break;
        }
        case "relationship-archives:updated": {
          // 关系档案新增 / 删除（本人或对方操作）：bootstrap 才是权威数据，重拉。
          void refreshBootstrap().catch(() => undefined);
          break;
        }
        case "relationship-modes:updated": {
          // 同账号的其它窗口新建 / 改 / 删了自建关系模板：重新拉 bootstrap
          // 同步模板列表（和 couple:updated 一样，bootstrap 才是权威数据）。
          void refreshBootstrap().catch(() => undefined);
          break;
        }
        case "conversation:updated":
        case "user:updated": {
          void refreshBootstrap().catch(() => undefined);
          void refreshReminderCenter();
          break;
        }
        case "game:invite": {
          const from = event.from as MiniGameInvite["from"] | undefined;
          const code = String(event.code ?? "");
          const game = findMiniGame(String(event.gameId ?? ""));
          if (!from?.id || !code || !game?.online) {
            return;
          }
          setGameInvite({
            roomId: String(event.roomId ?? ""),
            code,
            gameId: game.id as OnlineMiniGameId,
            from,
            expiresAt:
              typeof event.expiresAt === "number" ? event.expiresAt : null,
          });
          showToast(`${from.name} 邀请你下${game.name}`);
          break;
        }
        case "game:invite-declined": {
          const by = event.by as { name?: string } | undefined;
          showToast(`${by?.name ?? "对方"} 暂时没空，把房间码发给朋友吧`);
          break;
        }
        case "error": {
          const message = String(event.message ?? "操作没有成功");
          const requestType = String(event.requestType ?? "");
          // 单个 peer 的 offer/answer/ice 失败（通常是人刚好退出）不能结束整通群通话。
          const groupSignaling =
            requestType === "gcall:offer" ||
            requestType === "gcall:answer" ||
            requestType === "gcall:ice";
          // 联机小游戏失败：服务端版本比前端旧时会回「这个游戏不支持联机」，
          // 只提示一句不够，用户会以为是按钮没反应；这里给一条能自己处理的说明。
          const staleGameServer =
            requestType.startsWith("game:") && message.includes("不支持联机");
          if (!groupSignaling) {
            showToast(
              staleGameServer
                ? "联机服务还是旧版本，暂时开不了这个游戏；重启或更新服务端后刷新页面再试"
                : message,
            );
          }
          // 让联机大厅把「创建中… / 连接中…」的按钮立即恢复可点，
          // 否则失败后要等 8 秒兜底，期间再点看起来像没反应。
          if (requestType.startsWith("game:")) {
            publishGameEvent({ type: "game:error", message, requestType });
          }
          // 共享屏幕被拒绝（例如群里已有人在共享、语音通话不支持）只提示并撤回本地共享，不能挂断通话。
          if (requestType === "call:screen") {
            void call.handleEvent({ type: "call:screen-error", message });
            return;
          }
          if (requestType === "gcall:screen") {
            void groupCall.handleEvent({ type: "gcall:screen-error", message });
            return;
          }
          if (requestType.startsWith("call:") || requestType.startsWith("webrtc:")) {
            // 带上 requestType：客户端靠它区分「邀请被拒（要结束）」和
            // 「提前发 offer 被旧服务端 404（可忽略、补发即可）」。
            void call.handleEvent({ type: "call:error", message, requestType });
          } else if (requestType.startsWith("gcall:") && !groupSignaling) {
            void groupCall.handleEvent({ type: "gcall:error", message });
          }
          const clientMsgId = event.clientMsgId as string | undefined;
          if (clientMsgId) {
            const timer = pendingTimers.current[clientMsgId];
            if (timer) {
              window.clearTimeout(timer);
              delete pendingTimers.current[clientMsgId];
            }
            setMessages((previous) => {
              const next: Record<string, Message[]> = { ...previous };
              for (const key of Object.keys(next)) {
                if (next[key].some((item) => item.clientMsgId === clientMsgId)) {
                  next[key] = next[key].map((item) =>
                    item.clientMsgId === clientMsgId
                      ? { ...item, pending: false, failed: true }
                      : item,
                  );
                }
              }
              return next;
            });
          }
          break;
        }
        default: {
          if (event.type.startsWith("game:")) {
            publishGameEvent(event);
          } else if (event.type.startsWith("gcall:")) {
            void groupCall.handleEvent(event);
          } else if (event.type.startsWith("call:") || event.type.startsWith("webrtc:")) {
            void call.handleEvent(event);
          }
        }
      }
    },
    [
      applyMessageRecall,
      applyRelationship,
      call,
      enqueueIncomingGiftEffect,
      groupCall,
      maybeNotifyMessage,
      refreshBootstrap,
      refreshCoinSummary,
      refreshReminderCenter,
      scheduleAiUserStatusRefresh,
      seedTranscripts,
      setGiftFriends,
      showToast,
      syncCoinBalance,
    ],
  );

  const handleEventRef = useRef(handleEvent);
  handleEventRef.current = handleEvent;

  useEffect(() => {
    if (!token) {
      setBooting(false);
      return;
    }
    let alive = true;
    setBooting(true);
    api
      .bootstrap()
      .then((data) => {
        if (!alive) return;
        applyBootstrap(data);
        // 登录 / 刷新页面后主动拉一次 AI 助手状态：第一次调用会懒创建 AI 会话。
        void syncAiUserStatus();
      })
      .catch((error) => {
        if (!alive) return;
        if (error instanceof ApiError && error.status === 401) {
          api.clearToken();
          setTokenState(null);
          setMe(null);
          setBootError(null);
          // 会话已失效：让 Root 同步换成登录页（否则 Root 还停在这份旧 token 上）。
          resetAiUserState();
          announceSessionChanged();
        } else {
          setMe(null);
          setBootError(error instanceof Error ? error.message : "连接失败");
        }
      })
      .finally(() => {
        if (alive) setBooting(false);
      });
    return () => {
      alive = false;
    };
  }, [token, applyBootstrap, syncAiUserStatus, resetAiUserState]);

  useEffect(() => {
    if (!token || !me?.id) return;
    const socket = new ChatSocket(
      token,
      (event) => handleEventRef.current(event),
      setWsStatus,
    );
    socketRef.current = socket;
    socket.connect();
    return () => {
      socket.close();
      socketRef.current = null;
    };
  }, [token, me?.id]);

  /**
   * 登录后拉一次金币总览（失败静默重试一次）。
   * 金币只是奖励系统：任何失败都不能阻塞聊天 / 通话，入口显示占位符即可。
   */
  useEffect(() => {
    if (!token || !me?.id) {
      applyCoinSummary(null);
      return;
    }
    let alive = true;
    let retryTimer: number | null = null;
    const load = async (attempt: number): Promise<void> => {
      try {
        const summary = await api.getCoinSummary();
        if (!alive) return;
        applyCoinSummary(summary);
      } catch {
        if (!alive || attempt >= 1) return;
        retryTimer = window.setTimeout(() => {
          retryTimer = null;
          void load(1);
        }, 2500);
      }
    };
    void load(0);
    return () => {
      alive = false;
      if (retryTimer !== null) window.clearTimeout(retryTimer);
    };
  }, [token, me?.id, applyCoinSummary]);

  /**
   * 登录后拉一次好友亲密度总览（失败静默：礼物入口降级成不显示徽章，
   * 不能因为礼物后端抖动影响聊天）。之后由 intimacy:updated 实时事件维护。
   */
  useEffect(() => {
    if (!token || !me?.id) {
      setGiftFriends({});
      return;
    }
    let alive = true;
    void api
      .fetchGiftSummary()
      .then((summary) => {
        if (!alive) return;
        const next: Record<string, GiftFriendIntimacy> = {};
        for (const friend of summary.friends) next[friend.userId] = friend;
        setGiftFriends(next);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [token, me?.id]);

  /**
   * 在线心跳：页面可见时挂载一次 + 每 5 分钟一次 + visibilitychange 变可见补一次。
   * 服务端按最小间隔 / 每日上限发币，客户端失败一律静默（不能因为心跳打扰聊天）。
   */
  useEffect(() => {
    if (!token || !me?.id) return;
    let alive = true;
    const beat = () => {
      if (!alive || document.visibilityState !== "visible") return;
      void api
        .sendCoinHeartbeat()
        .then((result) => {
          if (!alive) return;
          if (result.awarded && result.amount > 0) {
            syncCoinBalance(result.balance);
            refreshCoinSummary(900);
          }
        })
        .catch(() => undefined);
    };
    beat();
    const interval = window.setInterval(beat, 5 * 60 * 1000);
    const onVisibility = () => {
      if (document.visibilityState === "visible") beat();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      alive = false;
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [token, me?.id, syncCoinBalance, refreshCoinSummary]);

  /**
   * 用户主动切主题 / 外观时上报 `theme_switch` 白名单事件（每天最多 1 次，服务端封顶）。
   *
   * 为什么订阅而不改 ThemeControl：`setTheme` / `setAppearance` 只在用户点击时调用，
   * 启动时 applyStoredTheme / applyStoredAppearance 只 paint、不通知订阅者；
   * 「跟随系统」时系统深浅色变化虽然也会通知，但本地存储值没变，这里会跳过。
   */
  useEffect(() => {
    if (!token || !me?.id) return;
    let lastTheme = getStoredTheme();
    let lastAppearance = getStoredAppearance();
    let lastReportedAt = 0;
    const report = () => {
      const nextTheme = getStoredTheme();
      const nextAppearance = getStoredAppearance();
      const changed =
        nextTheme !== lastTheme || nextAppearance !== lastAppearance;
      lastTheme = nextTheme;
      lastAppearance = nextAppearance;
      if (!changed) return;
      const now = Date.now();
      // 同一次操作可能同时触发主题 / 外观两个订阅，800ms 内只上报一次。
      if (now - lastReportedAt < 800) return;
      lastReportedAt = now;
      void api
        .reportCoinEvent("theme_switch")
        .then((result) => {
          if (result.awarded && result.amount > 0) {
            syncCoinBalance(result.balance);
            refreshCoinSummary(900);
          }
        })
        .catch(() => undefined);
    };
    const unsubscribeTheme = subscribeTheme(report);
    const unsubscribeAppearance = subscribeAppearance(report);
    return () => {
      unsubscribeTheme();
      unsubscribeAppearance();
    };
  }, [token, me?.id, syncCoinBalance, refreshCoinSummary]);

  /**
   * 「离开」上报：页面隐藏（锁屏 / 切 App / 切标签页）超过 3 分钟算离开，
   * 回到页面立刻取消。服务端只在「离开」时让 AI 自动回复。
   */
  useEffect(() => {
    const AWAY_AFTER_MS = 3 * 60 * 1000;
    const clearAwayTimer = () => {
      if (awayTimerRef.current !== null) {
        window.clearTimeout(awayTimerRef.current);
        awayTimerRef.current = null;
      }
    };
    const scheduleAway = () => {
      if (awayTimerRef.current !== null || awayRef.current) return;
      awayTimerRef.current = window.setTimeout(() => {
        awayTimerRef.current = null;
        if (awayRef.current) return;
        awayRef.current = true;
        socketRef.current?.send({ type: "presence:away", away: true });
      }, AWAY_AFTER_MS);
    };
    const reportActive = () => {
      clearAwayTimer();
      if (!awayRef.current) return;
      awayRef.current = false;
      socketRef.current?.send({ type: "presence:away", away: false });
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") scheduleAway();
      else reportActive();
    };
    document.addEventListener("visibilitychange", onVisibility);
    if (document.visibilityState === "hidden") scheduleAway();
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      clearAwayTimer();
    };
  }, []);

  // 断线重连后补报一次「离开」状态：服务端的 socket 是新的，旧状态已经丢了。
  useEffect(() => {
    if (wsStatus !== "open") return;
    socketRef.current?.send({ type: "presence:away", away: awayRef.current });
  }, [wsStatus]);

  /**
   * 断线重连补偿（P0：弱网可恢复、多端一致）：
   * 1. 重新拉一次 bootstrap，把别的设备 / 断线期间产生的会话、未读、已读回执对齐；
   * 2. 当前会话按 last_seq 往后补拉缺失消息，合并时按 clientMsgId 去重。
   */
  const resyncAfterReconnect = useCallback(async () => {
    try {
      await refreshBootstrap();
    } catch {
      // 刷新失败不阻塞补拉；下一次重连还会再试。
    }
    const conversationId = activeIdRef.current;
    if (!conversationId) return;
    const local = messagesRef.current[conversationId] ?? [];
    let lastSeq = local.reduce(
      (max, message) => Math.max(max, message.seq ?? 0),
      0,
    );
    try {
      // 单次最多 100 条；最多补 5 页，剩下的交给打开会话时的重新拉取。
      for (let page = 0; page < 5; page += 1) {
        const missed = await api.fetchMessagesAfter(conversationId, lastSeq);
        if (!missed.length) break;
        setMessages((previous) => ({
          ...previous,
          [conversationId]: mergeMessages(
            previous[conversationId] ?? [],
            missed,
          ),
        }));
        seedTranscripts(missed);
        lastSeq = missed.reduce(
          (max, message) => Math.max(max, message.seq),
          lastSeq,
        );
        if (missed.length < 100) break;
      }
      // 断线期间补来的消息只有在用户真看着这个会话时才标已读：
      // 手机单栏停在会话列表时（isConversationOnScreen=false）必须保留未读。
      if (lastSeq > 0 && isConversationOnScreen(conversationId)) {
        socketRef.current?.send({
          type: "conversation:read",
          conversationId,
          seq: lastSeq,
        });
        setConversations((previous) =>
          previous.map((item) =>
            item.id === conversationId
              ? {
                  ...item,
                  lastReadSeq: Math.max(item.lastReadSeq, lastSeq),
                  unreadCount: 0,
                }
              : item,
          ),
        );
      }
    } catch {
      // 补拉失败不打扰用户：下一次重连或打开会话时会再拉。
    }
  }, [isConversationOnScreen, refreshBootstrap, seedTranscripts]);

  // 首次连上时 bootstrap 已经是最新的，只处理「断线后又连上」。
  const hasOpenedSocket = useRef(false);
  const previousWsStatus = useRef<WsStatus>(wsStatus);
  useEffect(() => {
    const previous = previousWsStatus.current;
    previousWsStatus.current = wsStatus;
    if (wsStatus !== "open" || previous === "open") return;
    if (!hasOpenedSocket.current) {
      hasOpenedSocket.current = true;
      return;
    }
    void resyncAfterReconnect();
  }, [wsStatus, resyncAfterReconnect]);

  const markActiveRead = useCallback(() => {
    const id = activeIdRef.current;
    if (!id || document.visibilityState !== "visible") return;
    // 单栏布局停在会话列表页时 activeId 还指向刚看过的会话，但用户已经不在看它；
    // 这里若不拦掉，新消息会在 350ms 后被悄悄标成已读（对方还会看到已读回执）。
    if (!isConversationOnScreen(id)) return;
    const list = messagesRef.current[id];
    if (!list?.length) return;
    const maxSeq = Math.max(...list.map((item) => item.seq));
    const conversation = conversationsRef.current.find((item) => item.id === id);
    // marked_unread 是手动标记：即使阅读水位已经到最新一条，打开会话也要清掉它。
    if (maxSeq <= (conversation?.lastReadSeq ?? 0) && !conversation?.markedUnread) return;
    const hadUnread = (conversation?.unreadCount ?? 0) > 0;
    socketRef.current?.send({ type: "conversation:read", conversationId: id, seq: maxSeq });
    setConversations((previous) =>
      previous.map((item) =>
        item.id === id
          ? {
              ...item,
              lastReadSeq: Math.max(item.lastReadSeq, maxSeq),
              unreadCount: 0,
              markedUnread: false,
            }
          : item,
      ),
    );
    // 特别关心的未读数会显示在提醒中心；读完顺手同步一次。
    if (hadUnread) void refreshReminderCenter();
  }, [isConversationOnScreen, refreshReminderCenter]);

  // mobileChat / view / twoPane 必须进依赖：单栏布局停在会话列表时收到消息，
  // 这一轮 350ms 后的 markActiveRead 会被「不在看会话」守卫拦掉；用户随后点开
  // 该会话时 activeId / messages / conversations 可能都没变，只有 mobileChat 变了。
  // 不重新调度就不会补发 conversation:read，未读永远清不掉、对方也收不到已读回执
  // （桌面双栏「看朋友圈时收到当前会话消息 → 点回聊天」同理，靠 view 变化触发）。
  useEffect(() => {
    const timer = window.setTimeout(markActiveRead, 350);
    return () => window.clearTimeout(timer);
  }, [
    activeId,
    messages,
    conversations,
    markActiveRead,
    mobileChat,
    view,
    device.twoPane,
  ]);

  useEffect(() => {
    if (!me?.id) return;
    void refreshReminderCenter();
  }, [me?.id, refreshReminderCenter]);

  // 每 15 秒检查一次到点提醒：弹系统通知、写回服务端，避免刷新后重复提醒。
  useEffect(() => {
    if (!me?.id) return;
    const tick = () => {
      setReminderClock(Date.now());
      const center = reminderCenterRef.current;
      if (!center) return;
      const now = Date.now();
      for (const reminder of center.reminders) {
        if (!isReminderDue(reminder, now)) continue;
        const key = `${reminder.id}:${reminder.nextAt}`;
        if (firedRemindersRef.current.has(key)) continue;
        firedRemindersRef.current.add(key);
        void api
          .markReminderFired(reminder.id, reminder.nextAt)
          .then((updated) => {
            setReminderCenter((previous) =>
              previous
                ? {
                    ...previous,
                    reminders: previous.reminders.map((item) =>
                      item.id === updated.id ? updated : item,
                    ),
                  }
                : previous,
            );
          })
          .catch(() => {
            firedRemindersRef.current.delete(key);
          });
        showToast(`⏰ 提醒：${reminder.title}`);
        if (notifyPrefsRef.current.enabled) {
          void notifyReminder(reminder, notifyPrefsRef.current);
        }
      }
    };
    tick();
    const timer = window.setInterval(tick, 15_000);
    return () => window.clearInterval(timer);
  }, [me?.id, showToast]);

  // 多端/后台同步：每分钟静默刷新一次提醒中心，正在编辑表单时不打扰。
  useEffect(() => {
    if (!me?.id) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void refreshReminderCenter();
      }
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [me?.id, refreshReminderCenter]);

  // 视口跨过 920px（拖窗口、旋转屏幕、平板分屏）时保持用户正在看的会话：
  // 变窄进入单栏后继续停在聊天页，而不是把人弹回列表；变宽后恢复双栏。
  const previousTwoPane = useRef(device.twoPane);
  useEffect(() => {
    const previous = previousTwoPane.current;
    previousTwoPane.current = device.twoPane;
    if (previous === device.twoPane) return;
    if (device.twoPane) {
      setMobileChat(false);
    } else if (activeIdRef.current) {
      setMobileChat(true);
    }
  }, [device.twoPane]);

  // 键盘交互的统一入口：⌘K 搜索、⌘B 折叠侧栏、⌘, 设置、⌘/ 快捷键帮助、
  // ⌥↑/⌥↓（输入框里为 ⌥⌘↑/⌥⌘↓）切换会话，以及 Esc 逐层返回。
  // 组合键定义全部来自 shortcuts.ts，帮助面板展示的就是同一份注册表。
  useEffect(() => {
    if (!me) return;
    // 弹窗 / 全屏通话 / 全屏预览自己有键盘处理，全局快捷键不越过它们。
    // 最小化的通话只是角落里的悬浮条，不应该让整个键盘层失效（界面文案还写着「继续聊天」）。
    const blockingOverlay = () => {
      if (
        document.querySelector(
          ".call-overlay:not(.minimized), .group-call-overlay:not(.minimized)",
        )
      ) {
        return true;
      }
      return Boolean(
        document.querySelector(
          ".modal-overlay, .photo-lightbox, .file-preview, .avatar-preview",
        ),
      );
    };
    // 轻浮层（消息菜单 / 会话菜单 / 表情面板）的 Esc 由组件自己收尾，
    // App 只在它们都关着的时候才执行「返回上一层」。
    const innerMenu = () =>
      Boolean(
        document.querySelector(
          '.message-menu, .conversation-menu, .popover, .sticker-panel, .emoji-panel, .composer-wrap[data-composer-active="true"]',
        ),
      );

    /**
     * 按会话列表的显示顺序切换上一个 / 下一个；没有选中时从第一（或最后）个开始。
     * 只在聊天页生效：在朋友圈 / 小程序里按方向键不应该把人拽回聊天。
     */
    const switchConversation = (direction: -1 | 1) => {
      if (viewRef.current !== "chat") return;
      const ordered = sortConversations(conversationsRef.current);
      if (ordered.length === 0) return;
      const current = ordered.findIndex((item) => item.id === activeIdRef.current);
      const next =
        current === -1
          ? ordered[direction > 0 ? 0 : ordered.length - 1]
          : ordered[(current + direction + ordered.length) % ordered.length];
      if (!next) return;
      setView("chat");
      void openConversation(next);
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (isComposingEvent(event)) return;
      if (blockingOverlay()) return;
      // 按住不放时 keydown 会连发：开关类快捷键只认第一次，避免面板 / 侧栏闪开闪关。
      if (
        event.repeat &&
        (matchesCombo(event, "mod+k") ||
          matchesCombo(event, "mod+b") ||
          matchesCombo(event, "mod+,") ||
          matchesCombo(event, "mod+/") ||
          matchesCombo(event, "?"))
      ) {
        return;
      }

      if (matchesCombo(event, "mod+k")) {
        event.preventDefault();
        setPaletteOpen((open) => !open);
        return;
      }
      if (matchesCombo(event, "mod+b")) {
        event.preventDefault();
        // 单栏（手机 / 窄窗口）时侧栏是整屏列表，没有折叠形态，忽略但不留给浏览器。
        if (!deviceRef.current.twoPane) return;
        setPaletteOpen(false);
        toggleSidebarCollapsed();
        return;
      }
      if (matchesCombo(event, "mod+,")) {
        event.preventDefault();
        setPaletteOpen(false);
        setModal("settings");
        return;
      }
      if (matchesCombo(event, "mod+/")) {
        event.preventDefault();
        setPaletteOpen(false);
        setShortcutHelpOpen(true);
        return;
      }
      if (matchesCombo(event, "?") && !isEditableTarget(event.target)) {
        // 小程序里方向键 / 空格 / 各种字母属于游戏，不再抢 ? 弹帮助。
        if (viewRef.current === "mini") return;
        event.preventDefault();
        setPaletteOpen(false);
        setShortcutHelpOpen(true);
        return;
      }
      // 直觉主键位：聊天页里 ⌥↑ / ⌥↓（Windows Alt+↑/↓）。
      if (
        matchesCombo(event, "alt+arrowup") &&
        !isEditableTarget(event.target)
      ) {
        event.preventDefault();
        switchConversation(-1);
        return;
      }
      if (
        matchesCombo(event, "alt+arrowdown") &&
        !isEditableTarget(event.target)
      ) {
        event.preventDefault();
        switchConversation(1);
        return;
      }
      // 输入框里 ⌥↑ 是「移到段落开头」，所以打字时用带 ⌘ 的版本。
      if (matchesCombo(event, "alt+mod+arrowup")) {
        event.preventDefault();
        switchConversation(-1);
        return;
      }
      if (matchesCombo(event, "alt+mod+arrowdown")) {
        event.preventDefault();
        switchConversation(1);
        return;
      }
      if (matchesCombo(event, "escape")) {
        // 注意：这里不能因为焦点在输入框就跳过 Esc。
        // 回复 / 编辑 / 表情面板这些「输入框自己的状态」由 data-composer-active 标记拦下；
        // 清空这些状态后，单栏里再按 Esc 应该能返回会话列表（否则焦点停在输入框时永远退不出去）。
        if (innerMenu()) return;
        event.preventDefault();
        if (paletteOpen) {
          setPaletteOpen(false);
          return;
        }
        if (shortcutHelpOpen) {
          setShortcutHelpOpen(false);
          return;
        }
        if (coupleOpen) {
          setCoupleOpen(false);
          setCoupleForceDrawer(false);
          return;
        }
        if (viewRef.current === "love") {
          // 恋爱空间整页：Esc = 左上返回；叠在上面的弹层已由 blockingOverlay / innerMenu 拦掉。
          setView("chat");
          setMobileChat(false);
          return;
        }
        if (viewRef.current === "chat" && !deviceRef.current.twoPane && mobileChat) {
          setMobileChat(false);
          return;
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    me,
    toggleSidebarCollapsed,
    openConversation,
    paletteOpen,
    shortcutHelpOpen,
    coupleOpen,
    mobileChat,
  ]);

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      // 回到 Paopao窗口时，当前会话的通知就没有必要继续留在通知中心了。
      // 单栏布局停在会话列表（聊天页已收起）时不算「回来了在看这个会话」，保留通知。
      if (document.hasFocus() && isConversationOnScreen(activeIdRef.current)) {
        const id = activeIdRef.current;
        if (id) clearConversationNotification(id);
      }
      markActiveRead();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
    };
  }, [isConversationOnScreen, markActiveRead]);

  // 系统推送点通知（Service Worker 转发）：切回泡泡并打开对应会话。
  // sw.js 的 notificationclick 会先聚焦窗口，再 postMessage 这条消息。
  useEffect(() => {
    if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) {
      return;
    }
    const onServiceWorkerMessage = (event: MessageEvent) => {
      const data = event.data as
        | { type?: unknown; conversationId?: unknown }
        | null
        | undefined;
      if (!data || data.type !== "paopao:open-conversation") return;
      const conversationId =
        typeof data.conversationId === "string" ? data.conversationId : "";
      if (conversationId) openConversationById(conversationId);
    };
    navigator.serviceWorker.addEventListener(
      "message",
      onServiceWorkerMessage,
    );
    return () => {
      navigator.serviceWorker.removeEventListener(
        "message",
        onServiceWorkerMessage,
      );
    };
  }, [openConversationById]);

  // 从系统推送冷启动：URL 带 ?c=<会话 id>。登录 / bootstrap 完成后打开一次，
  // 然后把参数从地址栏清掉，避免刷新页面又弹一次。
  const coldStartConversationHandled = useRef(false);
  useEffect(() => {
    if (!me?.id || coldStartConversationHandled.current) return;
    coldStartConversationHandled.current = true;
    let conversationId = "";
    try {
      conversationId =
        new URLSearchParams(window.location.search).get("c") ?? "";
    } catch {
      conversationId = "";
    }
    if (!conversationId) return;
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete("c");
      window.history.replaceState(
        null,
        "",
        `${url.pathname}${url.search}${url.hash}`,
      );
    } catch {
      // 地址栏清理失败不影响打开会话。
    }
    openConversationById(conversationId);
  }, [me?.id, openConversationById]);

  // 登录后预取通话的 ICE 配置（配置了 TURN 时带短期凭证），
  // 等真正开始通话就不用再等这一次请求：第一次点通话按钮时
  // getIceServers() 里已经包含服务端下发的 TURN，建连就开始收集 relay 候选。
  // prewarmIceServers 内部按账号去重，bootstrap 刷新不会重复请求。
  useEffect(() => {
    if (!me?.id) return;
    void prewarmIceServers(me.id);
  }, [me?.id]);

  // 离线提醒（来电 + 新消息）：已经允许过通知的浏览器，启动时静默补一次推送订阅（浏览器
  // 可能清理过旧订阅、或换了账号需要把订阅归属改到当前用户）。没授权时保持
  // 安静，等用户自己去「设置 → 通知 → 离线提醒」开启。
  useEffect(() => {
    if (!token) return;
    let stopped = false;
    let timer = 0;
    let attempts = 0;
    const sync = () => {
      if (stopped || attempts > 6) return;
      attempts += 1;
      void refreshPushSubscription();
    };
    // 通知权限由 callAlerts 在用户首次点按/按键时申请（浏览器要求手势）。
    // 申请结果落定后再补订阅，否则要等到下次刷新页面才会生效。
    const onGesture = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(sync, 1_500);
    };
    sync();
    document.addEventListener("pointerdown", onGesture, true);
    document.addEventListener("keydown", onGesture, true);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      document.removeEventListener("pointerdown", onGesture, true);
      document.removeEventListener("keydown", onGesture, true);
    };
  }, [token]);

  // 版本检查：页面跑的是旧 bundle 时（手机后台挂着不刷新、桌面标签页长期不关），
  // 功能会看起来「消失」。回到前台/每分钟问一次服务端，发现不一致就提示刷新。
  useEffect(() => {
    if (BUILD_ID === "dev") return;
    let cancelled = false;
    let timer = 0;
    const check = async () => {
      if (document.visibilityState !== "visible") return;
      const serverId = await fetchServerBuildId();
      if (!cancelled && serverId && serverId !== BUILD_ID) setUpdateReady(true);
    };
    const schedule = () => {
      if (cancelled) return;
      timer = window.setTimeout(() => {
        void check().finally(schedule);
      }, 60_000);
    };
    void check();
    schedule();
    const onVisible = () => {
      if (document.visibilityState === "visible") void check();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  useEffect(() => {
    if (!me || !navigator.userAgent.includes("Electron")) return;
    const bridge = getDesktopBridge();
    const timers: number[] = [];
    let cancelled = false;

    const showOnce = (key: string, text: string, delay = 0) => {
      try {
        if (localStorage.getItem(key)) return;
        localStorage.setItem(key, "1");
      } catch {
        return;
      }
      if (delay > 0) {
        timers.push(
          window.setTimeout(() => {
            if (!cancelled) showToast(text);
          }, delay),
        );
      } else {
        showToast(text);
      }
    };

    showOnce(
      "paopao:desktop-notification-hint",
      "消息提醒已开启：切到其他软件时会用系统通知提醒你；菜单栏「文件 → 新建聊天窗口」可再登录一个账号",
    );

    // macOS 的两个全局开关（锁屏 / 息屏显示通知）默认不一定开着，
    // 关掉时通知能投递到通知中心但不会出现在锁屏上，所以登录后提醒一次。
    void bridge
      ?.state()
      .then((state) => {
        if (cancelled || !state?.system) return;
        const issues: string[] = [];
        if (state.system.authorized === false) {
          issues.push("系统通知权限被关闭");
        }
        if (state.system.lockScreen === false) {
          issues.push("锁屏通知被系统关闭");
        }
        if (state.system.displaySleep === false) {
          issues.push("息屏通知被系统关闭");
        }
        if (issues.length === 0) return;
        showOnce(
          "paopao:notification-system-hint",
          `提醒设置需要注意：${issues.join("；")}。打开「系统设置 → 通知」检查`,
          4200,
        );
      })
      .catch(() => undefined);

    return () => {
      cancelled = true;
      for (const timer of timers) window.clearTimeout(timer);
    };
  }, [me, showToast]);

  const clearAuthError = () => setAuthError(null);

  const registerAccount = async (
    phone: string,
    password: string,
    name: string,
  ) => {
    setAuthBusy(true);
    setAuthError(null);
    try {
      const data = await api.register(phone, password, name);
      api.setToken(data.token);
      // 记住这个账号（本机「最近登录」列表），并让 Root 用新会话重挂载主界面。
      rememberAuth(data);
      announceSessionChanged();
      setMe(data.user);
      setBootError(null);
      setTokenState(data.token);
      didAutoSelect.current = false;
      setBooting(true);
      // 每位用户都该有一套自己的密保问题；注册后先把入口提示出来。
      showToast("注册成功。到「设置 → 密保问题」设一套问题，忘记密码时可自己找回", 5600);
    } catch (error) {
      setAuthError(error instanceof Error ? error.message : "注册失败");
    } finally {
      setAuthBusy(false);
    }
  };

  const login = async (phone: string, password: string) => {
    setAuthBusy(true);
    setAuthError(null);
    try {
      const data = await api.login(phone, password);
      api.setToken(data.token);
      // 记住这个账号（本机「最近登录」列表），并让 Root 用新会话重挂载主界面。
      rememberAuth(data);
      announceSessionChanged();
      setMe(data.user);
      setBootError(null);
      setTokenState(data.token);
      didAutoSelect.current = false;
      setBooting(true);
    } catch (error) {
      setAuthError(error instanceof Error ? error.message : "登录失败");
    } finally {
      setAuthBusy(false);
    }
  };

  const codeLogin = async (phone: string, code: string) => {
    setAuthBusy(true);
    setAuthError(null);
    try {
      const data = await api.loginWithCode(phone, code);
      api.setToken(data.token);
      // 记住这个账号（本机「最近登录」列表），并让 Root 用新会话重挂载主界面。
      rememberAuth(data);
      announceSessionChanged();
      setMe(data.user);
      setBootError(null);
      setTokenState(data.token);
      didAutoSelect.current = false;
      setBooting(true);
    } catch (error) {
      setAuthError(error instanceof Error ? error.message : "登录失败");
    } finally {
      setAuthBusy(false);
    }
  };

  /** 忘记密码：重置成功后服务端直接发 token，不用再登录一次。 */
  const resetPassword = async (phone: string, code: string, password: string) => {
    setAuthBusy(true);
    setAuthError(null);
    try {
      const data = await api.resetPassword(phone, code, password);
      api.setToken(data.token);
      // 记住这个账号（本机「最近登录」列表），并让 Root 用新会话重挂载主界面。
      rememberAuth(data);
      announceSessionChanged();
      setMe(data.user);
      setBootError(null);
      setTokenState(data.token);
      didAutoSelect.current = false;
      setBooting(true);
      showToast("登录密码已重置");
    } catch (error) {
      setAuthError(error instanceof Error ? error.message : "重置失败");
    } finally {
      setAuthBusy(false);
    }
  };

  /** 忘记密码（密保问题）：全部答对后服务端直接发 token，不用再登录一次。 */
  const resetPasswordWithSecurity = async (
    phone: string,
    answers: Array<{ id: string; answer: string }>,
    password: string,
  ) => {
    setAuthBusy(true);
    setAuthError(null);
    try {
      const data = await api.resetPasswordWithSecurity(phone, answers, password);
      api.setToken(data.token);
      // 记住这个账号（本机「最近登录」列表），并让 Root 用新会话重挂载主界面。
      rememberAuth(data);
      announceSessionChanged();
      setMe(data.user);
      setBootError(null);
      setTokenState(data.token);
      didAutoSelect.current = false;
      setBooting(true);
      showToast("登录密码已重置");
    } catch (error) {
      setAuthError(error instanceof Error ? error.message : "重置失败");
    } finally {
      setAuthBusy(false);
    }
  };

  /** 忘记密码（管理员发的一次性恢复码）：成功后同样直接发 token，等同登录。 */
  const resetPasswordWithRecovery = async (
    phone: string,
    code: string,
    password: string,
  ) => {
    setAuthBusy(true);
    setAuthError(null);
    try {
      const data = await api.resetPasswordWithRecovery(phone, code, password);
      api.setToken(data.token);
      // 记住这个账号（本机「最近登录」列表），并让 Root 用新会话重挂载主界面。
      rememberAuth(data);
      announceSessionChanged();
      setMe(data.user);
      setBootError(null);
      setTokenState(data.token);
      didAutoSelect.current = false;
      setBooting(true);
      showToast("登录密码已重置");
    } catch (error) {
      setAuthError(error instanceof Error ? error.message : "重置失败");
    } finally {
      setAuthBusy(false);
    }
  };

  const logout = useCallback(() => {
    call.endCall();
    for (const timer of Object.values(pendingTimers.current)) {
      window.clearTimeout(timer);
    }
    pendingTimers.current = {};
    socketRef.current?.close();
    socketRef.current = null;
    // 退出登录：账号资料留在「最近登录」里，但本机不再保存 token（下次要重新输密码）。
    signOutAccount(me?.id);
    // 退出前清掉浏览器推送订阅：否则已经登出的账号还能收到来电系统通知。
    void disablePush();
    api.clearToken();
    announceSessionChanged();
    clearAllNotifications();
    setUnreadBadge(0);
    setTokenState(null);
    setMe(null);
    setInviteReopen(false);
    setConversations([]);
    setRelationships([]);
    relationshipsRef.current = [];
    setArchives([]);
    setCouple({ active: false });
    setActiveId(null);
    setMessages({});
    // 换账号后所有会话的缓存 / 失败态都作废，避免把上一个账号的加载状态带过去。
    historyLoadedRef.current.clear();
    setMessageLoadError({});
    setOnline(new Set());
    setTyping({});
    setTranscripts({});
    setAsrFeature(null);
    // AI 助手状态属于账号数据：退出登录后清空并作废在途请求，下次登录重新拉。
    resetAiUserState();
    setView("chat");
    setMoments([]);
    setMomentsAuthor(null);
    momentsAuthorRef.current = null;
    profileMomentLoadToken.current += 1;
    setProfileMoments([]);
    setProfileMomentsLoading(false);
    setProfileMomentsLoadingMore(false);
    setProfileMomentsHasMore(false);
    setProfileMomentRelation("friend");
    setMomentsUnseen(0);
    setMomentsHasMore(false);
    setMomentComposerOpen(false);
    setMomentSettings({ visibility: "all", feedScope: "friends" });
    setMomentSettingsOpen(false);
    setConversationSettingsOpen(false);
    setRemarkOpen(false);
    setModerationStats(null);
    setReportTarget(null);
    setMoodOpen(false);
    setMobileChat(false);
    // 礼物特效队列也是账号数据，换号立刻丢弃，避免把上一个人的礼物播给下一个人看。
    setPendingGiftEffects([]);
    pendingGiftEffectsRef.current = [];
    setSeenGiftEffectIds([]);
    seenGiftEffectIdsRef.current = [];
    setGiftEffect(null);
    giftEffectRef.current = null;
    setModal(null);
    setAccountSwitchOpen(false);
    setBooting(false);
    setBootError(null);
    setAuthError(null);
    didAutoSelect.current = false;
  }, [call, me?.id, resetAiUserState]);

  const activeConversation =
    conversations.find((conversation) => conversation.id === activeId) ?? null;

  /**
   * 收礼方特效：会话真的在屏幕上（桌面双栏 / 手机已展开聊天）才播。
   * 单栏停在会话列表时 activeId 还指着上一条会话，但用户并没有在看，
   * 这时播了等于白发一场动画。
   */
  const giftFxOnScreen = Boolean(activeId) && view === "chat" && (device.twoPane || mobileChat);

  /** 打开会话拉到历史后，把「离线期间收到、还没播过」的礼物补进队列。 */
  useEffect(() => {
    if (!me?.id || !activeId || !giftFxOnScreen) return;
    if (document.visibilityState !== "visible") return;
    if (!historyLoadedRef.current.has(activeId)) return;
    const list = messages[activeId];
    if (!list) return;
    const conversation = conversations.find((item) => item.id === activeId);
    if (!conversation) return;
    const giftMessage = list.find(
      (item) => item.type === "gift" && item.senderId !== me.id,
    );
    const senderName =
      conversation.kind === "direct"
        ? conversation.peer.name
        : (conversation.members?.find((member) => member.id === giftMessage?.senderId)?.name ??
          "好友");
    const { queue, skipIds } = collectUnseenGiftEffects(
      list,
      me.id,
      senderName,
      new Set(seenGiftEffectIds),
      new Set(pendingGiftEffects.map((item) => item.messageId)),
    );
    if (skipIds.length > 0) markGiftEffectsSeen(skipIds);
    if (queue.length === 0) return;
    const next = [...pendingGiftEffectsRef.current, ...queue];
    pendingGiftEffectsRef.current = next;
    setPendingGiftEffects(next);
    if (giftFxStorageKey) savePendingGiftEffects(giftFxStorageKey, next);
  }, [
    activeId,
    giftFxOnScreen,
    me?.id,
    messages,
    conversations,
    seenGiftEffectIds,
    pendingGiftEffects,
    giftFxStorageKey,
    markGiftEffectsSeen,
  ]);

  /** 队列里属于当前会话的第一条：延迟一点开播，让聊天页先落位；播过的不再播。 */
  useEffect(() => {
    if (!giftFxOnScreen || !activeId || document.visibilityState !== "visible") return;
    if (giftEffectRef.current) return;
    const next = pendingGiftEffects.find((item) => item.conversationId === activeId);
    if (!next) return;
    const timer = window.setTimeout(() => {
      if (!isConversationOnScreen(activeId) || document.visibilityState !== "visible") return;
      if (giftEffectRef.current || seenGiftEffectIdsRef.current.includes(next.messageId)) return;
      markGiftEffectsSeen([next.messageId]);
      dropPendingGiftEffect(next.messageId);
      setGiftEffect({
        key: Date.now(),
        giftId: next.giftId,
        note: next.note,
        intimacy: next.intimacy,
        incoming: true,
        fromName: next.senderName,
      });
    }, 650);
    return () => window.clearTimeout(timer);
  }, [
    activeId,
    giftFxOnScreen,
    pendingGiftEffects,
    giftEffect,
    isConversationOnScreen,
    markGiftEffectsSeen,
    dropPendingGiftEffect,
  ]);

  /**
   * 当前屏幕上是否真的在看「泡泡 AI 助手」单聊：
   * - 必须是聊天页（切到朋友圈 / 附近 / 小程序的 view 不算）；
   * - 手机单栏时还必须是「聊天已展开」（会话列表页不算）。
   * 只依赖 id 字符串作为 effect 依赖，会话列表刷新（对象重建）不会重置心跳。
   */
  const aiConversationId =
    view === "chat" &&
    (device.twoPane || mobileChat) &&
    activeConversation?.kind === "direct" &&
    activeConversation.peer.isAi
      ? activeConversation.id
      : null;

  /**
   * 「泡泡 AI 助手」使用时长：在 AI 助手会话里且页面可见时每 30 秒上报一次。
   * resume=true 表示「刚进入会话 / 页面刚变可见」：服务端只重置基线，
   * 不把离开期间的时间算进使用时长。发币成功才更新余额；失败静默，不影响聊天。
   */
  useEffect(() => {
    if (!token || !me?.id || !aiConversationId) return;
    const conversationId = aiConversationId;
    let alive = true;
    const beat = (resume: boolean) => {
      if (!alive || document.visibilityState !== "visible") return;
      void api
        .reportAiAssistantUsage(conversationId, resume)
        .then((result) => {
          if (!alive) return;
          if (result.awarded && result.amount > 0) {
            syncCoinBalance(result.balance);
            refreshCoinSummary(900);
          }
        })
        .catch(() => undefined);
    };
    // 进入会话先建立基线；之后按固定节奏累计，切回页面时同样重新建立基线。
    beat(true);
    const interval = window.setInterval(
      () => beat(false),
      COIN_AI_ASSISTANT_PING_INTERVAL_MS,
    );
    const onVisibility = () => {
      if (document.visibilityState === "visible") beat(true);
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      alive = false;
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [token, me?.id, aiConversationId, syncCoinBalance, refreshCoinSummary]);

  /**
   * 当前是否真的在「小程序里玩小游戏」：必须在小程序页，且 MiniAppsView 里打开了一款
   * 小游戏（首页 / 已退出时 activeMiniGameId 为 null）。切到别的 view 立刻停止计时。
   */
  const miniGamePlayingId = view === "mini" ? activeMiniGameId : null;

  /**
   * 「小程序玩满 1 小时」时长：和小游戏页可见时每 30 秒上报一次。
   * resume=true 表示「刚进游戏 / 页面刚变可见」：服务端只重置基线，
   * 不把离开期间的时间算进游戏时长 —— 只在小游戏页可见时计时，切走 / 后台 / resume 不计离开时间。
   * 发币成功才更新余额并刷新任务进度；失败静默，不影响玩游戏。
   */
  useEffect(() => {
    if (!token || !me?.id || !miniGamePlayingId) return;
    const gameId = miniGamePlayingId;
    let alive = true;
    const beat = (resume: boolean) => {
      if (!alive || document.visibilityState !== "visible") return;
      void api
        .reportMiniGameUsage(gameId, resume)
        .then((result) => {
          if (!alive) return;
          if (result.awarded && result.amount > 0) {
            syncCoinBalance(result.balance);
            refreshCoinSummary(900);
          }
        })
        .catch(() => undefined);
    };
    // 进入游戏先建立基线；之后按固定节奏累计，切回页面时同样重新建立基线。
    beat(true);
    const interval = window.setInterval(
      () => beat(false),
      COIN_MINI_GAME_HOUR_PING_INTERVAL_MS,
    );
    const onVisibility = () => {
      if (document.visibilityState === "visible") beat(true);
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      alive = false;
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [token, me?.id, miniGamePlayingId, syncCoinBalance, refreshCoinSummary]);

  /** 撤回自己发送的消息（服务端最终校验 5 分钟窗口）。 */
  const handleRecallMessage = useCallback(
    async (message: Message) => {
      try {
        const recalled = await api.recallMessage(message.id);
        applyMessageRecall(recalled);
        showToast("已撤回一条消息");
      } catch (error) {
        showToast(error instanceof Error ? error.message : "撤回失败");
      }
    },
    [applyMessageRecall, showToast],
  );

  /** 用服务端返回的最新消息替换本地快照（编辑、回应、投票都走这里）。 */
  const replaceMessage = useCallback((updated: Message) => {
    setMessages((previous) => {
      const list = previous[updated.conversationId];
      if (!list) return previous;
      return {
        ...previous,
        [updated.conversationId]: list.map((item) =>
          item.id === updated.id || (updated.clientMsgId && item.clientMsgId === updated.clientMsgId)
            ? updated
            : item,
        ),
      };
    });
    setConversations((previous) =>
      previous.map((item) =>
        item.id === updated.conversationId && item.lastMessage?.id === updated.id
          ? { ...item, lastMessage: updated }
          : item,
      ),
    );
  }, []);

  /** 表情回应：已点过的再点就是取消；服务端返回整条消息的最新聚合。 */
  const handleReactMessage = useCallback(
    async (message: Message, emoji: string) => {
      try {
        const mine = message.reactions?.some(
          (reaction) => reaction.emoji === emoji && reaction.mine,
        );
        const updated = mine
          ? await api.removeReaction(message.id, emoji)
          : await api.addReaction(message.id, emoji);
        replaceMessage(updated);
      } catch (error) {
        showToast(error instanceof Error ? error.message : "回应失败");
      }
    },
    [replaceMessage, showToast],
  );

  /** 编辑自己的文本消息；成功返回 true，让弹层自己关掉。 */
  const handleEditMessage = useCallback(
    async (message: Message, content: string): Promise<boolean> => {
      try {
        const updated = await api.editMessage(message.id, content);
        replaceMessage(updated);
        showToast("已保存");
        return true;
      } catch (error) {
        showToast(error instanceof Error ? error.message : "编辑失败");
        return false;
      }
    },
    [replaceMessage, showToast],
  );

  const handleToggleFavorite = useCallback(
    async (message: Message) => {
      try {
        const result = await api.toggleFavorite(message.id);
        setMessages((previous) => {
          const list = previous[message.conversationId];
          if (!list) return previous;
          return {
            ...previous,
            [message.conversationId]: list.map((item) =>
              item.id === message.id
                ? { ...item, favorited: result.favorited }
                : item,
            ),
          };
        });
        showToast(result.favorited ? "已收藏" : "已取消收藏");
      } catch (error) {
        showToast(error instanceof Error ? error.message : "收藏失败");
      }
    },
    [showToast],
  );

  /** 仅从自己这边删除：服务端只隐藏当前用户，对方不受影响。 */
  const handleDeleteForMe = useCallback(
    async (message: Message) => {
      try {
        await api.deleteMessagesForMe(message.conversationId, [message.id]);
        setMessages((previous) => ({
          ...previous,
          [message.conversationId]: (previous[message.conversationId] ?? []).filter(
            (item) => item.id !== message.id,
          ),
        }));
        showToast("已从本机删除");
        void refreshBootstrap().catch(() => undefined);
      } catch (error) {
        showToast(error instanceof Error ? error.message : "删除失败");
      }
    },
    [refreshBootstrap, showToast],
  );

  /** 多选后批量仅自己删除：服务端只隐藏当前用户，对方不受影响。 */
  const handleDeleteManyForMe = useCallback(
    async (conversationId: string, messageIds: string[]) => {
      try {
        await api.deleteMessagesForMe(conversationId, messageIds);
        const removed = new Set(messageIds);
        setMessages((previous) => ({
          ...previous,
          [conversationId]: (previous[conversationId] ?? []).filter(
            (item) => !removed.has(item.id),
          ),
        }));
        showToast(`已从本机删除 ${messageIds.length} 条`);
        void refreshBootstrap().catch(() => undefined);
      } catch (error) {
        showToast(error instanceof Error ? error.message : "删除失败");
        throw error;
      }
    },
    [refreshBootstrap, showToast],
  );

  /**
   * 清空当前会话的聊天记录：只影响自己。
   *
   * 服务端保留消息行（对方/群成员完全不受影响），只是把本人视图的水位
   * cleared_seq 抬到当前最大 seq。成功后本地消息缓存和翻页状态一起清掉，
   * 会话列表预览/未读用接口返回的 summary 更新；聊天页自然落到开场空态。
   */
  const handleClearHistory = useCallback(async () => {
    const conversation = activeConversation;
    if (!conversation) return;
    const scope =
      conversation.kind === "group"
        ? `「${conversation.peer.name}」群聊`
        : `与「${conversation.peer.name}」的`;
    const confirmed = await confirm({
      title: `清空${scope}聊天记录？`,
      description:
        "清空后只影响你的账号，聊天记录无法恢复；对方和其他成员仍然保留。",
      confirmText: "清空",
      danger: true,
    });
    if (!confirmed) return;
    try {
      const result = await api.clearConversationHistory(conversation.id);
      setMessages((previous) => ({ ...previous, [conversation.id]: [] }));
      setMessageHistory((previous) => ({
        ...previous,
        [conversation.id]: { hasMore: false, loading: false },
      }));
      loadingEarlierRef.current.delete(conversation.id);
      setFocusMessageId(null);
      setConversations((previous) =>
        sortConversations(
          previous.map((item) =>
            item.id === conversation.id ? result.conversation : item,
          ),
        ),
      );
      showToast(
        result.cleared > 0
          ? `已清空 ${result.cleared} 条聊天记录`
          : "没有可清空的聊天记录",
      );
      // 兜底和清除/通知等其它操作保持一致：会话列表以 bootstrap 为权威。
      void refreshBootstrap().catch(() => undefined);
    } catch (error) {
      showToast(error instanceof Error ? error.message : "清空聊天记录失败");
    }
  }, [activeConversation, refreshBootstrap, showToast]);

  /** 断线时把它标成「只在本地队列里」，失败后删除才是安全的（不会留下服务端幽灵）。 */
  const markQueued = useCallback((conversationId: string, clientMsgId: string) => {
    setMessages((previous) => {
      const list = previous[conversationId];
      if (!list) return previous;
      return {
        ...previous,
        [conversationId]: list.map((item) =>
          item.clientMsgId === clientMsgId ? { ...item, queued: true } : item,
        ),
      };
    });
  }, []);

  /** 10 秒没收到 ack 就把消息标成发送失败，交给用户重试或删除。 */
  const armMessageTimeout = useCallback(
    (conversationId: string, clientMsgId: string) => {
      const existing = pendingTimers.current[clientMsgId];
      if (existing) window.clearTimeout(existing);
      pendingTimers.current[clientMsgId] = window.setTimeout(() => {
        delete pendingTimers.current[clientMsgId];
        setMessages((previous) => {
          const list = previous[conversationId];
          if (!list) return previous;
          return {
            ...previous,
            [conversationId]: list.map((item) =>
              item.clientMsgId === clientMsgId && item.pending
                ? { ...item, pending: false, failed: true }
                : item,
            ),
          };
        });
      }, 10_000);
    },
    [],
  );

  /** 乐观插入一条文字消息并发出；重试复用同一套逻辑（同 clientMsgId，服务端幂等）。 */
  const sendTextMessage = useCallback(
    (
      conversationId: string,
      content: string,
      clientMsgId: string,
      replyTo?: Message | null,
    ) => {
      const senderId = meRef.current?.id;
      if (!senderId) return;
      const replySnapshot: Message["replyTo"] = replyTo
        ? {
            messageId: replyTo.id,
            senderId: replyTo.senderId,
            type: replyTo.type,
            preview: replyPreviewOf(replyTo),
            recalled: Boolean(replyTo.recalledAt),
          }
        : null;
      /**
       * 被对方拉黑：允许输入、允许点发送，但消息只在本机变成一条「发送失败」气泡，
       * 不请求服务端、也不投递给对方（failedReason: "blocked" 让气泡显示拉黑说明）。
       */
      const target = conversationsRef.current.find(
        (item) => item.id === conversationId,
      );
      if (target?.kind === "direct" && target.blockedByPeer === true) {
        const blockedMessage: Message = {
          id: `tmp-${clientMsgId}`,
          conversationId,
          seq: (messagesRef.current[conversationId]?.at(-1)?.seq ?? 0) + 0.5,
          senderId,
          type: "text",
          content,
          createdAt: Date.now(),
          clientMsgId,
          pending: false,
          failed: true,
          failedReason: "blocked",
          replyTo: replySnapshot,
        };
        setMessages((previous) => ({
          ...previous,
          [conversationId]: [
            ...(previous[conversationId] ?? []),
            blockedMessage,
          ],
        }));
        setConversations((previous) =>
          sortConversations(
            previous.map((item) =>
              item.id === conversationId
                ? { ...item, lastMessage: blockedMessage }
                : item,
            ),
          ),
        );
        return;
      }
      const optimistic: Message = {
        id: `tmp-${clientMsgId}`,
        conversationId,
        seq: (messagesRef.current[conversationId]?.at(-1)?.seq ?? 0) + 0.5,
        senderId,
        type: "text",
        content,
        createdAt: Date.now(),
        clientMsgId,
        pending: true,
        replyTo: replySnapshot,
      };
      setMessages((previous) => ({
        ...previous,
        [conversationId]: [...(previous[conversationId] ?? []), optimistic],
      }));
      setConversations((previous) =>
        sortConversations(
          previous.map((item) =>
            item.id === conversationId
              ? { ...item, lastMessage: optimistic }
              : item,
          ),
        ),
      );
      armMessageTimeout(conversationId, clientMsgId);
      const delivery = socketRef.current?.send({
        type: "message:send",
        conversationId,
        content,
        clientMsgId,
        replyToId: replyTo?.id,
      });
      if (delivery !== "sent") markQueued(conversationId, clientMsgId);
    },
    [armMessageTimeout, markQueued],
  );

  /**
   * 好友心情面板 / 关系空间的一键关心：直接复用普通文本消息发送（乐观插入、
   * 断线队列、失败重试都沿用），不额外写一套网络请求。
   */
  const careForFriend = useCallback(
    (peerId: string, text: string) => {
      const conversation = conversationsRef.current.find(
        (item) => item.kind === "direct" && item.peer.id === peerId,
      );
      if (!conversation) {
        showToast("没找到和 TA 的会话，先在列表里打开聊天再试试");
        return;
      }
      sendTextMessage(conversation.id, text, uuid());
      // 被对方拉黑时关心只会变成本地失败气泡（不会真的发出），不能说「已发送」。
      showToast(
        conversation.blockedByPeer
          ? "你已被对方拉黑，你不能再发信息"
          : `已把关心发给${conversation.peer.name}`,
      );
    },
    [sendTextMessage, showToast],
  );

  const sendMessage = (content: string, replyTo?: Message | null) => {
    if (!me || !activeConversation) return;
    sendTextMessage(activeConversation.id, content, uuid(), replyTo);
  };

  /*
   * ---------- 桌面宠物「小泡泡」（AI 的实体形象） ----------
   * 宠物常驻在 App 根节点，聊天 / 朋友圈 / 附近 / 小程序之间切换不会卸载它。
   * App 只负责把现有状态整理成宠物要的最小快照、提供动作回调；拖动、卡片、菜单、
   * 睡眠、设置、持久化全部封装在 AiPet 内部（设计见 AI_PET_SPEC.md）。
   */

  /**
   * 当前会话里最后一条「对方发来的、可回复的文本消息」。
   * 宠物「帮我回复」用它告诉用户"对方最后一句是什么"，也用来判断入口是否可用；
   * 群聊 / AI 助手 / 文件传输助手 / 已撤回 / 失败消息都不算。
   */
  const petLastIncoming = useMemo(() => {
    if (!me || !activeConversation) return null;
    if (activeConversation.kind !== "direct" || activeConversation.peer.isAi) {
      return null;
    }
    const list = activeId ? messages[activeId] ?? [] : [];
    for (let index = list.length - 1; index >= 0; index -= 1) {
      const message = list[index];
      if (!message || message.senderId === me.id) continue;
      if (message.recalledAt || message.pending || message.failed) continue;
      if (message.type !== "text") continue;
      return message;
    }
    return null;
  }, [activeConversation, activeId, messages, me]);

  // 在线好友数：只统计有单聊的人，和「谁找我」卡片里的口径一致。
  const petOnlineFriendCount = useMemo(
    () =>
      conversations.filter(
        (conversation) =>
          conversation.kind === "direct" &&
          !conversation.peer.isAi &&
          online.has(conversation.peer.id),
      ).length,
    [conversations, online],
  );

  // AI 助手正在输入时，宠物同步「思考」表情（AI 的实体形象要能反映 AI 的状态）。
  const petAiTyping = Boolean(
    aiUserStatus?.conversationId && typing[aiUserStatus.conversationId],
  );

  const openAiAssistant = useCallback(() => {
    const conversationId = aiUserStatusRef.current?.conversationId;
    if (conversationId) {
      openConversationById(conversationId);
      return;
    }
    showToast("AI 助手暂时不可用，先试试别的");
  }, [openConversationById, showToast]);

  /**
   * 宠物「帮我回复」点候选 → 填进聊天输入框。
   * 走全局事件而不是 props 直连：ChatView 的草稿是内部 state（draftRef），
   * 从 App 传受控值会多一层，且容易和听写 / 表情 / 引用回复抢值。
   */
  const fillChatDraft = useCallback((text: string) => {
    window.dispatchEvent(
      new CustomEvent("paopao:pet-fill-draft", { detail: { text } }),
    );
  }, []);

  // 宠物「直接发」→ 复用普通文本发送链路（乐观消息 / 断线队列 / 失败重试都沿用）。
  const sendTextFromPet = useCallback(
    (conversationId: string, text: string) => {
      sendTextMessage(conversationId, text, uuid());
    },
    [sendTextMessage],
  );

  // ⌘K / 设置页的宠物入口：宠物自己持有隐藏与设置状态，外部入口只派发事件。
  const openPetSettings = useCallback(() => {
    window.dispatchEvent(new Event("paopao:pet-open-settings"));
  }, []);

  /**
   * 失败消息重试：沿用原 clientMsgId 重发。如果上一次其实已经入库、只是 ack 丢了，
   * 服务端按 (sender_id, client_msg_id) 返回同一条消息，不会重复。
   */
  const retryMessage = useCallback(
    (message: Message) => {
      // 被对方拉黑的本地失败消息、或会话当前仍被对方拉黑：重试没有意义，
      // 不发请求（发送入口 sendTextMessage 也会再兜底拦一次）。
      if (message.failedReason === "blocked") return;
      const target = conversationsRef.current.find(
        (item) => item.id === message.conversationId,
      );
      if (target?.kind === "direct" && target.blockedByPeer === true) return;
      const clientMsgId = message.clientMsgId || uuid();
      setMessages((previous) => {
        const list = previous[message.conversationId];
        if (!list) return previous;
        return {
          ...previous,
          [message.conversationId]: list.map((item) =>
            item.id === message.id
              ? { ...item, clientMsgId, pending: true, failed: false, queued: false }
              : item,
          ),
        };
      });
      armMessageTimeout(message.conversationId, clientMsgId);
      const delivery = socketRef.current?.send({
        type: "message:send",
        conversationId: message.conversationId,
        content: message.content,
        clientMsgId,
        replyToId: message.replyTo?.messageId,
      });
      if (delivery !== "sent") {
        markQueued(message.conversationId, clientMsgId);
      }
    },
    [armMessageTimeout, markQueued],
  );

  /**
   * 删除一条没发出去的失败消息：取消还在 WS 队列里的重发、清掉本地乐观消息。
   * 如果消息其实已经到了服务端（只是回执丢了），这里只影响本机，对方仍会收到。
   */
  const discardFailedMessage = useCallback((message: Message) => {
    const clientMsgId = message.clientMsgId;
    if (clientMsgId) {
      const timer = pendingTimers.current[clientMsgId];
      if (timer) window.clearTimeout(timer);
      delete pendingTimers.current[clientMsgId];
      socketRef.current?.cancel(clientMsgId);
    }
    setMessages((previous) => {
      const list = previous[message.conversationId];
      if (!list) return previous;
      return {
        ...previous,
        [message.conversationId]: list.filter((item) => item.id !== message.id),
      };
    });
    setConversations((previous) => {
      const remaining = (messagesRef.current[message.conversationId] ?? []).filter(
        (item) => item.id !== message.id,
      );
      const last = remaining.at(-1) ?? null;
      return previous.map((item) =>
        item.id === message.conversationId && item.lastMessage?.id === message.id
          ? { ...item, lastMessage: last }
          : item,
      );
    });
  }, []);

  /** 用户点「转文字」：把服务端结果写进 UI 状态。force 用于换了语言后重新识别。 */
  const handleTranscribeVoice = useCallback(
    (mediaId: string, options?: { force?: boolean }) => {
    setTranscripts((previous) => {
      if (previous[mediaId]?.status === "pending") return previous;
      return { ...previous, [mediaId]: { status: "pending" } };
    });
    void (async () => {
      try {
        const transcript = await transcribeMessageMedia(mediaId, {
          force: options?.force,
        });
        setTranscripts((previous) => ({
          ...previous,
          [mediaId]: {
            status: "done",
            text: transcript.text,
            engine: transcript.engine,
            lang: transcript.lang,
          },
        }));
      } catch (error) {
        setTranscripts((previous) => ({
          ...previous,
          [mediaId]: {
            status: "error",
            error: error instanceof Error ? error.message : "转文字失败",
          },
        }));
      }
    })();
    },
    [],
  );

  /** 语音输入：把刚录的一段话转成文字，不落库、不发送。 */
  const handleDictate = useCallback(
    async (blob: Blob): Promise<string | null> => {
      try {
        const result = await transcribeRecording(blob);
        return result.text || null;
      } catch (error) {
        showToast(error instanceof Error ? error.message : "语音转文字失败");
        return null;
      }
    },
    [showToast],
  );

  /** 翻译一条文字消息：由「长按菜单 → 翻译」或「自动翻译」触发，结果写回 UI。 */
  const handleTranslateMessage = useCallback((message: Message) => {
    const id = message.id;
    if (translateInFlight.current.has(id)) return;
    translateInFlight.current.add(id);
    setTranslations((previous) => {
      const existing = previous[id];
      if (existing && existing.status !== "error") return previous;
      return { ...previous, [id]: { status: "pending" } };
    });
    void (async () => {
      try {
        const result = await aiTranslate(message.content, getTranslateTarget());
        setTranslations((previous) => ({
          ...previous,
          [id]: {
            status: "done",
            text: result.text,
            from: result.from,
            to: result.to,
          },
        }));
      } catch (error) {
        setTranslations((previous) => ({
          ...previous,
          [id]: {
            status: "error",
            error: error instanceof Error ? error.message : "翻译失败",
          },
        }));
      } finally {
        translateInFlight.current.delete(id);
      }
    })();
  }, []);

  /**
   * 自己发出的语音自动转一次：对方打开聊天就能直接读。
   * 失败时静默清掉进度，用户仍可手动点「转文字」重试。
   */
  const autoTranscribeVoice = useCallback(async (mediaId: string, blob: Blob) => {
    const feature = asrFeatureRef.current;
    if (!feature?.enabled || !feature.auto) return;
    setTranscripts((previous) => ({ ...previous, [mediaId]: { status: "pending" } }));
    try {
      const transcript = await transcribeRecordedMedia(mediaId, blob);
      setTranscripts((previous) => ({
        ...previous,
        [mediaId]: {
          status: "done",
          text: transcript.text,
          engine: transcript.engine,
          lang: transcript.lang,
        },
      }));
    } catch {
      setTranscripts((previous) => {
        if (!previous[mediaId]) return previous;
        const next = { ...previous };
        delete next[mediaId];
        return next;
      });
    }
  }, []);

  /** 上传完成后统一生成乐观消息；单张和批量照片都复用这里。 */
  const enqueueMediaMessage = (
    conversation: Conversation,
    media: MediaUpload,
    type: "image" | "voice" | "file",
    meta?: { width?: number; height?: number; duration?: number; name?: string },
    file?: File,
  ) => {
    if (!me) return;
    const clientMsgId = uuid();
    const content = JSON.stringify({
      mediaId: media.id,
      mime: media.mime,
      size: media.size,
      ...(type === "image"
        ? { width: meta?.width, height: meta?.height }
        : type === "voice"
          ? { duration: meta?.duration }
          : { name: meta?.name ?? media.name ?? file?.name }),
    });
    const optimistic: Message = {
      id: `tmp-${clientMsgId}`,
      conversationId: conversation.id,
      seq: 0,
      senderId: me.id,
      type,
      content,
      createdAt: Date.now(),
      clientMsgId,
      pending: true,
    };
    setMessages((previous) => {
      const list = previous[conversation.id] ?? [];
      const seq = (list.at(-1)?.seq ?? 0) + 0.5;
      return {
        ...previous,
        [conversation.id]: [...list, { ...optimistic, seq }],
      };
    });
    setConversations((previous) =>
      sortConversations(
        previous.map((item) =>
          item.id === conversation.id
            ? { ...item, lastMessage: optimistic }
            : item,
        ),
      ),
    );
    const timer = window.setTimeout(() => {
      delete pendingTimers.current[clientMsgId];
      setMessages((previous) => {
        const list = previous[conversation.id];
        if (!list) return previous;
        return {
          ...previous,
          [conversation.id]: list.map((item) =>
            item.clientMsgId === clientMsgId && item.pending
              ? { ...item, pending: false, failed: true }
              : item,
          ),
        };
      });
    }, 15_000);
    pendingTimers.current[clientMsgId] = timer;
    socketRef.current?.send({
      type: "message:send",
      conversationId: conversation.id,
      content,
      messageType: type,
      clientMsgId,
    });
    if (type === "voice" && file) {
      void autoTranscribeVoice(media.id, file);
    }
  };

  const sendMedia = async (
    file: File,
    type: "image" | "voice" | "file",
    meta?: { width?: number; height?: number; duration?: number; name?: string },
  ) => {
    if (!me || !activeConversation) return;
    const conversation = activeConversation;
    const media = await api.uploadMedia(
      conversation.id,
      file,
      type === "file" ? { name: meta?.name ?? file.name } : undefined,
    );
    // 发送方本来就有文件，直接缓存 object URL，气泡不用再下载一遍。
    rememberMediaBlob(media.id, file);
    enqueueMediaMessage(conversation, media, type, meta, file);
  };

  /**
   * 照片批量发送：最多 3 个上传请求并行，上传完成后再按选择顺序落到聊天里。
   * 并行只影响上传速度，不会打乱消息顺序。
   *
   * options 用来把上传进度回传给待发送区，并在用户点「取消发送」时中止在途请求。
   */
  const sendPhotoBatch = async (
    photos: OutgoingPhoto[],
    options: BatchSendOptions = {},
  ): Promise<PhotoSendResult> => {
    if (!me || !activeConversation) {
      return {
        sent: [],
        failed: photos.map((photo) => ({ id: photo.id, message: "当前会话已关闭" })),
      };
    }
    const conversation = activeConversation;
    const results: Array<{
      photo: OutgoingPhoto;
      media?: MediaUpload;
      error?: string;
    }> = new Array(photos.length);
    const sent: string[] = [];
    const failed: PhotoSendResult["failed"] = [];
    // 整批上传进度：各照片已传字节之和 / 总字节数，用来显示「已上传 42%」。
    const totalBytes = photos.reduce((sum, photo) => sum + photo.file.size, 0);
    const loadedByIndex = new Map<number, number>();
    const reportProgress = () => {
      if (!options.onProgress || totalBytes <= 0) return;
      let loaded = 0;
      for (const value of loadedByIndex.values()) loaded += value;
      options.onProgress({ loaded: Math.min(loaded, totalBytes), total: totalBytes });
    };
    let nextIndex = 0;
    // 按选择顺序发布：前一张传完就先把它的气泡放进聊天，
    // 不用等整批（尤其最后一张很慢时）才一起出现。
    let publishIndex = 0;
    const publishReady = () => {
      while (publishIndex < photos.length) {
        const result = results[publishIndex];
        if (!result) break;
        if (result.media) {
          enqueueMediaMessage(conversation, result.media, "image", {
            width: result.photo.width,
            height: result.photo.height,
          });
          sent.push(result.photo.id);
        } else {
          failed.push({
            id: result.photo.id,
            message: result.error ?? "上传失败",
          });
        }
        publishIndex += 1;
      }
    };
    const worker = async () => {
      while (true) {
        const index = nextIndex;
        nextIndex += 1;
        if (index >= photos.length) return;
        const photo = photos[index];
        try {
          const media = await api.uploadMedia(conversation.id, photo.file, {
            signal: options.signal,
            onProgress: (progress) => {
              loadedByIndex.set(index, progress.loaded);
              reportProgress();
            },
          });
          rememberMediaBlob(media.id, photo.file);
          results[index] = { photo, media };
        } catch (error) {
          results[index] = {
            photo,
            error: error instanceof Error ? error.message : "上传失败",
          };
        }
        publishReady();
      }
    };
    const workers = Array.from(
      { length: Math.min(3, photos.length) },
      () => worker(),
    );
    await Promise.all(workers);
    // 所有 worker 都结束后再兜底一次，确保异常路径也没有漏发。
    publishReady();
    reportProgress();
    return { sent, failed };
  };

  /**
   * 文件批量发送：最多 3 个上传请求并行，上传完成后按添加顺序落到聊天里。
   * 和照片批量一致，并行只影响上传速度，不会打乱消息顺序。
   */
  const sendFileBatch = async (
    files: OutgoingFile[],
    options: BatchSendOptions = {},
  ): Promise<FileSendResult> => {
    if (!me || !activeConversation) {
      return {
        sent: [],
        failed: files.map((file) => ({
          id: file.id,
          message: "当前会话已关闭",
        })),
      };
    }
    const conversation = activeConversation;
    const results: Array<{
      file: OutgoingFile;
      media?: MediaUpload;
      error?: string;
    }> = new Array(files.length);
    const sent: string[] = [];
    const failed: FileSendResult["failed"] = [];
    const totalBytes = files.reduce((sum, file) => sum + file.file.size, 0);
    const loadedByIndex = new Map<number, number>();
    const reportProgress = () => {
      if (!options.onProgress || totalBytes <= 0) return;
      let loaded = 0;
      for (const value of loadedByIndex.values()) loaded += value;
      options.onProgress({ loaded: Math.min(loaded, totalBytes), total: totalBytes });
    };
    let nextIndex = 0;
    let publishIndex = 0;
    const publishReady = () => {
      while (publishIndex < files.length) {
        const result = results[publishIndex];
        if (!result) break;
        if (result.media) {
          enqueueMediaMessage(conversation, result.media, "file", {
            name: result.file.name,
          });
          sent.push(result.file.id);
        } else {
          failed.push({
            id: result.file.id,
            message: result.error ?? "上传失败",
          });
        }
        publishIndex += 1;
      }
    };
    const worker = async () => {
      while (true) {
        const index = nextIndex;
        nextIndex += 1;
        if (index >= files.length) return;
        const file = files[index];
        try {
          const media = await api.uploadMedia(conversation.id, file.file, {
            name: file.name,
            signal: options.signal,
            onProgress: (progress) => {
              loadedByIndex.set(index, progress.loaded);
              reportProgress();
            },
          });
          rememberMediaBlob(media.id, file.file);
          results[index] = { file, media };
        } catch (error) {
          results[index] = {
            file,
            error: error instanceof Error ? error.message : "上传失败",
          };
        }
        publishReady();
      }
    };
    const workers = Array.from(
      { length: Math.min(3, files.length) },
      () => worker(),
    );
    await Promise.all(workers);
    // 所有 worker 都结束后再兜底一次，确保异常路径也没有漏发。
    publishReady();
    reportProgress();
    return { sent, failed };
  };

  const sendSticker = (ref: StickerRef) => {
    if (!me || !activeConversation) return;
    const clientMsgId = uuid();
    const content = JSON.stringify(ref);
    const optimistic: Message = {
      id: `tmp-${clientMsgId}`,
      conversationId: activeConversation.id,
      seq: (messages[activeConversation.id]?.at(-1)?.seq ?? 0) + 0.5,
      senderId: me.id,
      type: "sticker",
      content,
      createdAt: Date.now(),
      clientMsgId,
      pending: true,
    };
    setMessages((previous) => ({
      ...previous,
      [activeConversation.id]: [
        ...(previous[activeConversation.id] ?? []),
        optimistic,
      ],
    }));
    setConversations((previous) =>
      sortConversations(
        previous.map((item) =>
          item.id === activeConversation.id
            ? { ...item, lastMessage: optimistic }
            : item,
        ),
      ),
    );
    const timer = window.setTimeout(() => {
      delete pendingTimers.current[clientMsgId];
      setMessages((previous) => {
        const list = previous[activeConversation.id];
        if (!list) return previous;
        return {
          ...previous,
          [activeConversation.id]: list.map((item) =>
            item.clientMsgId === clientMsgId && item.pending
              ? { ...item, pending: false, failed: true }
              : item,
          ),
        };
      });
    }, 10_000);
    pendingTimers.current[clientMsgId] = timer;
    socketRef.current?.send({
      type: "message:send",
      conversationId: activeConversation.id,
      content,
      messageType: "sticker",
      clientMsgId,
    });
  };

  const notifyTyping = (isTyping: boolean) => {
    if (!activeConversation) return;
    const now = Date.now();
    if (isTyping && now - lastTypingSent.current < 700) return;
    lastTypingSent.current = isTyping ? now : 0;
    socketRef.current?.send({
      type: "typing",
      conversationId: activeConversation.id,
      isTyping,
    });
  };

  const offlinePushPromptTried = useRef(false);

  /**
   * 离线提醒（Web Push：来电 + 新消息）的自动开通。
   *
   * 浏览器通知权限必须由用户手势触发，而「打电话 / 接听」就是最自然的手势：
   * 第一次通话时顺手申请一次权限并订阅，之后用户关掉页面也能收到来电通知。
   * 已经授权过的用户静默补订阅（浏览器可能清理过旧订阅）；失败不打断通话。
   */
  const ensureOfflineCallPush = useCallback(() => {
    if (!pushSupported()) return;
    if (typeof Notification === "undefined") return;
    if (Notification.permission === "granted") {
      void refreshPushSubscription();
      return;
    }
    if (Notification.permission !== "default") return;
    if (offlinePushPromptTried.current) return;
    offlinePushPromptTried.current = true;
    void enablePush()
      .then((result) => {
        if (result.ok) {
          showToast("已开启离线提醒：关掉页面或锁屏后来电和新消息都会提醒");
        }
      })
      .catch(() => {
        // 权限被拒或浏览器不支持：不影响正常通话，设置里仍可重试。
      });
  }, [showToast]);

  const startCall = (type: CallType) => {
    if (!activeConversation) return;
    // 通话按钮是合法用户手势，顺手把离线提醒开上（只申请一次）。
    ensureOfflineCallPush();
    if (activeConversation.kind === "group") {
      void groupCall.startGroupCall(activeConversation, type);
      return;
    }
    void call.startCall(activeConversation.peer, activeConversation.id, type);
  };

  /** 关系面板里点某段关系的另一半：跳到和他的聊天。 */
  const openRelationshipPartner = (partnerId: string) => {
    const conversation = conversationsRef.current.find(
      (item) => item.kind === "direct" && item.peer.id === partnerId,
    );
    if (conversation) void openConversation(conversation, true);
  };

  /**
   * 打开「情侣证书 / 恋爱天数卡」弹层。
   *
   * 只有情侣模式（且已绑定、有另一半）才允许：兄弟 / 闺蜜 / 家人 / 自建关系
   * 不显示入口，即使误调用也只 toast 不打开。证书不需要服务端数据，直接拿
   * 当前这段 RelationshipState 就能推导编号 / 天数 / 日期。
   */
  const openCoupleCertificate = useCallback(
    (relationship: RelationshipState) => {
      if (!relationship.active) return;
      if ((relationship.mode ?? "couple") !== "couple") return;
      if (!relationship.partner) {
        showToast("还没有绑定另一半，暂时不能生成证书");
        return;
      }
      // 记录「打开时这段关系是否已经在服务端列表里」：onboarding 刚绑定的一瞬间
      // bootstrap 可能还没刷新，这种情况下不能用列表缺失来判定「已解绑」。
      certificateSeenInListRef.current = relationshipsRef.current.some(
        (item) =>
          (item.mode ?? "couple") === "couple" &&
          Boolean(relationship.bindingId) &&
          item.bindingId === relationship.bindingId,
      );
      setCertificateRelationship(relationship);
    },
    [showToast],
  );

  const closeCoupleCertificate = useCallback(() => {
    certificateSeenInListRef.current = false;
    setCertificateRelationship(null);
  }, []);

  /**
   * 把证书 / 天数卡图片作为一条普通图片消息发给另一半。
   *
   * 复用现有媒体上传 + image 消息链路：服务端 `message:new` 广播后，双方和
   * 其它设备都按普通图片更新，不新造消息类型。只在「我 × 另一半」的单聊里发，
   * 这就是「默认不公开」的实现方式。
   */
  const shareCoupleCertificate = useCallback(
    async (artifact: CoupleCertificateArtifact) => {
      const relationship = certificateRelationship;
      const partner = relationship?.partner;
      if (!partner) throw new Error("还没有和 TA 绑定关系");
      let conversation =
        conversationsRef.current.find(
          (item) => item.kind === "direct" && item.peer.id === partner.id,
        ) ?? null;
      if (!conversation) {
        // 绑定成功时服务端一定已建好单聊；这里兜底「bootstrap 还没刷新」的场景。
        // createConversation 服务端幂等，不会建出第二条会话。
        conversation = await api.createConversation(partner.phone);
        const created = conversation;
        setConversations((previous) =>
          previous.some((item) => item.id === created.id)
            ? previous
            : sortConversations([created, ...previous]),
        );
      }
      const media = await api.uploadMedia(conversation.id, artifact.file, {
        name: artifact.file.name,
      });
      rememberMediaBlob(media.id, artifact.file);
      await api.sendMessage(
        conversation.id,
        JSON.stringify({
          mediaId: media.id,
          mime: media.mime,
          size: media.size,
          width: artifact.width,
          height: artifact.height,
        }),
        uuid(),
        "image",
      );
    },
    [certificateRelationship],
  );

  /**
   * 解绑 / 换绑（含其它设备操作触发的实时同步）后自动收起证书弹层：
   * 已经不存在的关系不该继续展示「我们的证书」。只有这段关系曾经出现在
   * 生效列表里之后才据此关闭，避免 onboarding 刚绑定、列表还没刷新时误关。
   */
  useEffect(() => {
    const target = certificateRelationship;
    if (!target) {
      certificateSeenInListRef.current = false;
      return;
    }
    const targetMode = target.mode ?? "couple";
    const live = relationships.some(
      (item) =>
        (item.mode ?? "couple") === targetMode &&
        (target.bindingId
          ? item.bindingId === target.bindingId
          : item.partner?.id === target.partner?.id),
    );
    if (live) {
      certificateSeenInListRef.current = true;
      return;
    }
    if (certificateSeenInListRef.current) {
      certificateSeenInListRef.current = false;
      setCertificateRelationship(null);
    }
  }, [relationships, certificateRelationship]);

  /** 输入邀请码绑定：模式由邀请码决定，绑定后自动跳到和对方的关系会话。 */
  const bindRelationship = async (code: string): Promise<RelationshipState> => {
    const state = await api.bindRelationship(code);
    applyRelationship(state);
    const data = await refreshBootstrap();
    if (state.partner) {
      const conversation = data.conversations.find(
        (item) => item.peer.id === state.partner?.id,
      );
      if (conversation) await openConversation(conversation, true);
    }
    const def = relationshipDefinitionOf(state);
    showToast(
      state.mode === "couple"
        ? "已绑定情侣关系，已读回执从现在开始生效"
        : `已和「${state.partner?.name ?? "对方"}」建立${def.shortLabel}关系`,
    );
    return state;
  };

  const unbindRelationship = async (
    mode: RelationshipMode,
    reason?: RelationshipHandoverReason,
  ) => {
    const target =
      relationshipsRef.current.find((item) => item.mode === mode) ??
      (couple.mode === mode ? couple : undefined);
    const partnerId = target?.partner?.id ?? activeConversation?.peer.id;
    const partnerName =
      target?.partner?.name ?? activeConversation?.peer.name ?? "对方";
    // reason 只有情侣模式的 4 张原因卡会传；老流程（其它模式 / 外部调用）不传。
    const { relationship: state } = await api.unbindRelationship(mode, reason);
    applyRelationship(state);
    const data = await refreshBootstrap();
    const conversation = data.conversations.find((item) => item.peer.id === partnerId);
    if (conversation) await openConversation(conversation, true);
    // 带原因时用该原因在 shared 里定义的 toast（分手 / 结婚 / 换机 / 其他），
    // 其它模式沿用原来的通用文案。
    showToast(
      reason
        ? handoverReasonSpec(reason).toast
        : `已解除和「${partnerName}」的${relationshipDefinitionOf(target ?? { mode }).shortLabel}关系`,
    );
  };

  const updateRelationshipValue = async (
    mode: RelationshipMode,
    patch: Partial<Pick<RelationshipState, "readReceipts" | "theme" | "anniversary">>,
  ) => {
    const state = await api.updateRelationship(mode, patch);
    applyRelationship(state);
  };

  /**
   * 自建关系模板 CRUD：服务端是权威，本地只维护模板列表（排序用）。
   * 同账号其它窗口靠 `relationship-modes:updated` 事件重新拉 bootstrap 对齐。
   */
  const createCustomMode = async (input: {
    label: string;
    icon: RelationshipModeIcon;
    color: string;
  }): Promise<CustomRelationshipMode> => {
    const mode = await api.createCustomRelationshipMode(input);
    applyCustomModes([
      ...customModesRef.current.filter((item) => item.id !== mode.id),
      mode,
    ]);
    return mode;
  };

  const updateCustomMode = async (
    id: string,
    input: { label?: string; icon?: RelationshipModeIcon; color?: string },
  ): Promise<CustomRelationshipMode> => {
    const mode = await api.updateCustomRelationshipMode(id, input);
    applyCustomModes(
      customModesRef.current.map((item) => (item.id === mode.id ? mode : item)),
    );
    return mode;
  };

  const deleteCustomMode = async (id: string): Promise<void> => {
    await api.deleteCustomRelationshipMode(id);
    applyCustomModes(customModesRef.current.filter((item) => item.id !== id));
  };

  const leaveActiveGroup = async (): Promise<boolean> => {
    if (!activeConversation || activeConversation.kind !== "group") return false;
    if (
      !(await confirm({
        title: "退出群聊？",
        description: "退出后，你将不再收到这个群的消息。",
        confirmText: "退出群聊",
        danger: true,
      }))
    ) {
      return false;
    }
    const groupId = activeConversation.id;
    await api.leaveGroup(groupId);
    setConversations((previous) => previous.filter((item) => item.id !== groupId));
    setActiveId(null);
    setMobileChat(false);
    setModal(null);
    showToast("已退出群聊");
    return true;
  };

  const groupCandidates = useMemo(() => {
    const map = new Map<string, User>();
    for (const conversation of conversations) {
      if (conversation.kind !== "direct") continue;
      map.set(conversation.peer.id, conversation.peer);
    }
    if (me) map.delete(me.id);
    return [...map.values()];
  }, [conversations, me]);

  /** 朋友圈好友列表 = 有单聊会话的人（和服务端 listFriendIds 一致）。 */
  const friends = groupCandidates;

  /**
   * 拉黑当前单聊对象。新版是「单向拉黑」：
   * 拉黑者仍可发消息（对方能收到），被拉黑者无法发消息；会话要留在列表里，
   * 聊天页保持打开并显示「你已将对方拉黑」横幅，所以这里不再删会话 / 清 activeId。
   * AI 会话沿用旧体验：拉黑后服务端不再返回该会话，聊天页回到空状态。
   */
  const blockActive = async () => {
    if (!activeConversation) return;
    const conversation = activeConversation;
    const peer = conversation.peer;
    if (
      !(await confirm({
        title: `将 ${peer.name} 加入黑名单？`,
        description:
          "拉黑后：\n· 你仍然可以给对方发消息，对方能收到；\n· 对方无法给你发消息；\n· 如果你们绑定了关系，会自动解除（解除拉黑后在「设置 → 黑名单」恢复，但关系需要重新绑定）。",
        confirmText: "加入黑名单",
        danger: true,
      }))
    ) {
      return;
    }
    try {
      await api.blockUser(peer.id);
      // 服务端会把和这个人的所有模式关系一起解除，本地同步移除。
      applyRelationships(
        relationshipsRef.current.filter((item) => item.partner?.id !== peer.id),
      );
      const data = await refreshBootstrap().catch(() => null);
      // AI 会话（以及任何刷新后不存在的会话）保持旧体验：回到空聊天页。
      // 真正的单聊会话由服务端保留，这里不会命中。
      if (
        peer.isAi &&
        (!data || !data.conversations.some((item) => item.id === conversation.id))
      ) {
        setActiveId(null);
        setMobileChat(false);
      }
      setModal(null);
      showToast("已加入黑名单：你仍可以给对方发消息，对方无法回复");
    } catch (error) {
      showToast(error instanceof Error ? error.message : "操作失败");
    }
  };

  /**
   * 解除对某个人的拉黑：聊天页横幅的「解除拉黑」和会话菜单「解除黑名单」共用。
   * 解除后对方可以重新给我发消息；被拉黑时自动解除的关系绑定不会自动恢复。
   */
  const unblockActive = async (userId: string, name: string) => {
    try {
      await api.unblockUser(userId);
      await refreshBootstrap();
      showToast(`已解除对 ${name} 的拉黑`);
    } catch (error) {
      showToast(error instanceof Error ? error.message : "解除拉黑失败");
    }
  };

  const retryBootstrap = async () => {
    setBooting(true);
    setBootError(null);
    try {
      const data = await api.bootstrap();
      applyBootstrap(data);
      void syncAiUserStatus();
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        logout();
      } else {
        setBootError(error instanceof Error ? error.message : "连接失败");
      }
    } finally {
      setBooting(false);
    }
  };

  /**
   * 「注册后第一屏」/ 消息页邀请卡结束：标记 onboarding 已看并回到主界面。
   *
   * - 跳过 / 关闭：进入正常模式，不写关系、不发奖励；
   * - 绑定成功：刷新 bootstrap，顺手打开和另一半的会话；
   * - 标记失败只影响下次是否再弹，不能挡住进入主界面（本地也把 flag 置 true）。
   */
  const finishOnboarding = async (result: OnboardingFinish) => {
    setInviteReopen(false);
    try {
      const user = await api.markOnboardingSeen();
      setMe(user);
    } catch {
      setMe((previous) =>
        previous ? { ...previous, onboardingSeen: true } : previous,
      );
    }

    if (!result.relationship) {
      // 邀请方可能是在等待页被对方绑定后点「关闭」：这时已经不是「正常模式」了。
      const boundCouple = relationships.some(
        (item) => item.active && (item.mode ?? "couple") === "couple",
      );
      showToast(
        boundCouple
          ? "对方已接受邀请 · 已绑定情侣关系，双方各得 15 泡泡币和限定情侣主题"
          : "已进入正常模式",
        boundCouple ? 4200 : 2600,
      );
      return;
    }

    const data = await refreshBootstrap().catch(() => null);
    showToast("已绑定情侣关系 · 双方各得 15 泡泡币和限定情侣主题", 4200);
    const partnerId = result.relationship.partner?.id;
    const conversation =
      partnerId && data
        ? data.conversations.find(
            (item) => item.kind === "direct" && item.peer.id === partnerId,
          )
        : null;
    if (conversation) {
      setView("chat");
      void openConversation(conversation);
    }
  };

  /**
   * 关闭当前整页二级视图（朋友圈 / 附近的人 / 小程序 / 恋爱空间）。
   * L-01 的返回层用它；和 edgeSwipeBack 的 view 分支保持一致，但这里必须定义在
   * 「未登录 / booting 的早退 return」之前 —— hooks 不能排在条件 return 后面。
   */
  const closeCurrentFullView = () => {
    const current = viewRef.current;
    if (current === "moments") {
      if (momentsAuthorRef.current) backFromMoments();
      else closeMoments();
      return;
    }
    if (current === "nearby") {
      closeNearby();
      return;
    }
    if (current === "mini") {
      closeMiniApps();
      return;
    }
    if (current === "love") {
      closeLoveSpace();
      return;
    }
    if (current === "admin") {
      // 管理员主工作台也是整页二级视图：系统返回 / 浏览器后退回到聊天。
      setView("chat");
      return;
    }
  };

  /*
   * L-01 浏览器 / 系统返回接入：把「App 内叠层界面」映射到历史栈。
   * 数组顺序 = 压栈顺序（越靠后越先被返回键关掉），和 edgeSwipeBack 的优先级一致：
   * 整页视图（朋友圈 / 附近 / 小程序 / 恋爱空间）→ 朋友圈个人页 → 小程序里的游戏
   * → 单栏聊天 → 搜索面板 → 关系抽屉 → 情侣证书。
   * close 由 useBackStack 每帧刷新，所以「朋友圈 → 某人朋友圈」这种不换 view 的
   * 二级页面也能逐层返回；再往下（栈空）交还浏览器，真正退出应用。
   * 弹窗类（设置 / 账号切换 / 聊天样式 / 提醒中心…）全部由 Modal.tsx 自动注册。
   * 位置必须在下面的「未登录 / booting / 无 me」早退 return 之前（Rules of Hooks）。
   */
  useBackStack([
    {
      id: "app-view",
      active: view !== "chat",
      close: () => closeCurrentFullView(),
    },
    {
      id: "moments-profile",
      active: view === "moments" && Boolean(momentsAuthor),
      close: () => backFromMoments(),
    },
    {
      id: "mini-game",
      active: view === "mini" && Boolean(activeMiniGameId),
      close: () => setMiniHubSignal((signal) => signal + 1),
    },
    {
      id: "single-pane-chat",
      active: view === "chat" && !device.twoPane && mobileChat,
      close: () => setMobileChat(false),
    },
    {
      id: "search-palette",
      active: paletteOpen,
      close: () => setPaletteOpen(false),
    },
    {
      id: "relationship-drawer",
      active: coupleOpen,
      close: () => {
        setCoupleOpen(false);
        setCoupleForceDrawer(false);
      },
    },
    {
      id: "couple-certificate",
      active: Boolean(certificateRelationship),
      close: () => closeCoupleCertificate(),
    },
  ]);

  if (!token) {
    return (
      <>
        <AuthScreen
          onLogin={login}
          onCodeLogin={codeLogin}
          onRegister={registerAccount}
          onReset={resetPassword}
          onResetWithSecurity={resetPasswordWithSecurity}
          onResetWithRecovery={resetPasswordWithRecovery}
          onClearError={clearAuthError}
          busy={authBusy}
          error={authError}
        />
        {/* Paopao 灵动岛：独立应用模式 + 刘海/挖孔屏才显示 */}
        <DynamicIsland
          state={islandState}
          message={islandMsg}
          autoCollapseMs={5000}
          onDismiss={() => setIslandMsg(null)}
          onMarkRead={() => setIslandMsg(null)}
        />

        {toast && (
          <div className={`toast toast-${toast.type}`} data-toast-type={toast.type}>
            {toast.text}
          </div>
        )}
      </>
    );
  }

  if (booting) {
    return <BootScreen />;
  }

  if (!me) {
    return bootError ? (
      <BootErrorScreen
        message={bootError}
        onRetry={() => void retryBootstrap()}
        onLogout={logout}
      />
    ) : (
      <BootScreen />
    );
  }

  const showOnboarding = onboardingVisible;

  /*
   * 搜索面板里的「功能」分组：把侧栏 / 设置里常用的入口收进键盘可达的命令面板。
   * keywords 是给搜索用的同义词：用户想找「深色」「密码」时不一定记得入口叫「设置」，
   * 面板按 label + hint + keywords 匹配，这些词能把它捞出来。
   */
  const paletteActions: PaletteAction[] = [
    {
      id: "add-friend",
      label: "添加好友",
      hint: "按手机号 / 昵称搜索",
      icon: "userPlus",
      keywords: ["加好友", "好友申请", "手机号"],
      run: () => setModal("add"),
    },
    {
      id: "create-group",
      label: "发起群聊",
      hint: "选择联系人新建群聊",
      icon: "users",
      keywords: ["建群", "群聊"],
      run: () => setModal("createGroup"),
    },
    {
      id: "open-settings",
      label: "设置",
      hint: "账号、安全、通知与外观",
      icon: "settings",
      keywords: [
        "偏好",
        "外观",
        "主题",
        "深色",
        "密码",
        "安全",
        "通知",
        "头像",
        "资料",
        "注销",
      ],
      run: () => setModal("settings"),
    },
    {
      id: "switch-account",
      label: "切换账号",
      hint: "本机登录过的账号一键切换",
      icon: "users",
      keywords: ["切换账号", "多账号", "账号", "换账号", "登录"],
      run: () => setAccountSwitchOpen(true),
    },
    {
      id: "keyboard-help",
      label: "键盘快捷键",
      hint: formatCombo("mod+/"),
      icon: "spark",
      keywords: ["快捷键", "键位", "帮助"],
      // 触屏上没有键盘，隐藏这行键位提示。
      keyOnly: true,
      run: () => setShortcutHelpOpen(true),
    },
    {
      id: "reminders",
      label: "提醒中心",
      hint: "新功能、纪念日与特别关心",
      icon: "bell",
      keywords: ["公告", "纪念日", "提醒"],
      run: () => openReminderCenter(),
    },
    {
      id: "favorites",
      label: "收藏",
      hint: "收藏的消息都在这里，可跳回原消息",
      icon: "star",
      keywords: ["收藏", "收藏夹", "收藏消息", "favorite", "star", "消息"],
      run: () => setFavoritesOpen(true),
    },
    {
      id: "send-gift",
      label: "送礼物",
      hint: "给好友送礼物，亲密度一起长大",
      icon: "gift",
      keywords: ["礼物", "送礼", "互赠", "亲密度", "玫瑰"],
      run: () => openGiftBox(null),
    },
    {
      id: "pet-settings",
      label: "泡泡宠物设置",
      hint: "小泡泡：几点 / 谁找我 / 帮我回复",
      icon: "star",
      keywords: ["宠物", "小泡泡", "桌宠", "吉祥物", "实体", "AI 形象"],
      run: () => openPetSettings(),
    },
    {
      id: "pet-toggle",
      label: "隐藏 / 显示桌面宠物",
      hint: "小泡泡常驻在所有页面",
      icon: "spark",
      keywords: ["宠物", "隐藏", "显示", "小泡泡", "桌宠"],
      run: () => window.dispatchEvent(new Event("paopao:pet-toggle")),
    },
    {
      id: "moments",
      label: "朋友圈",
      hint: "看看好友动态",
      icon: "image",
      keywords: ["动态", "新鲜事"],
      run: () => openMoments(),
    },
    {
      id: "nearby",
      label: "附近的人",
      hint: "看看附近有谁",
      icon: "compass",
      keywords: ["附近", "周边"],
      run: () => openNearby(),
    },
    {
      id: "anonymous-chat",
      label: "匿名留言墙",
      hint: "飘屏留言，异步回声",
      icon: "shield",
      keywords: ["匿名", "留言", "飘屏", "上墙", "陌生人", "树洞"],
      run: openAnonymousWall,
    },
    {
      id: "love-space",
      label: LOVE_SPACE_NAME,
      hint: LOVE_SPACE_TAGLINE,
      icon: "heartFilled",
      keywords: ["恋爱", "报告", "默契", "纪念日", "海报", "异地恋", "打卡"],
      run: () => openLoveSpace(),
    },
    {
      id: "miniapps",
      label: "小程序",
      hint: "13 款小游戏",
      icon: "spark",
      keywords: ["游戏", "小游戏"],
      run: () => openMiniApps(),
    },
    {
      id: "mood",
      label: "今天的心情",
      hint: "给自己挂一个心情",
      icon: "smile",
      keywords: ["心情", "状态"],
      run: () => openMoodPicker(),
    },
    {
      id: "relationship",
      label: "关系空间",
      hint: "情侣 / 兄弟 / 闺蜜 / 家人",
      icon: "heart",
      keywords: ["情侣", "兄弟", "闺蜜", "家人", "纪念日", "已读"],
      run: () => setCoupleOpen(true),
    },
    {
      id: "friends-mood",
      label: "好友心情",
      hint: "看看谁需要一句关心",
      icon: "heartFilled",
      keywords: ["关心", "心情", "特别关心"],
      run: () => openFriendsMood(),
    },
    {
      id: "chat-style",
      label: "聊天样式",
      hint: "气泡材质与颜色",
      icon: "brush",
      keywords: ["气泡", "颜色", "样式"],
      run: () => {
        // 从面板开面板：先关掉业务弹窗，避免和设置之类叠在一起。
        setModal(null);
        setChatStyleOpen(true);
      },
    },
    {
      id: "chat-background",
      label: "聊天背景",
      hint: "给所有聊天换壁纸",
      icon: "image",
      keywords: ["壁纸", "背景图"],
      run: () => {
        // 从搜索面板进来没有「当前会话」：只设所有聊天的背景（和设置里的入口一致）。
        setModal(null);
        setChatBackgroundTarget(null);
        setChatBackgroundOpen(true);
      },
    },
    {
      id: "file-assistant",
      label: "文件传输助手",
      hint: "在自己设备间传文件",
      icon: "fileTransfer",
      keywords: ["传输", "发送文件", "自己的会话"],
      run: () => {
        // 助手会话由 bootstrap 固定下发；列表还没同步到就提示稍后重试。
        const assistant = conversations.find(
          (item) => item.kind === "assistant",
        );
        if (assistant) void openConversation(assistant);
        else showToast("文件传输助手暂时不可用，请稍后再试");
      },
    },
    // 审核中心只有审核员能进：普通用户的「功能」列表里不该出现死入口。
    ...(me.isAdmin
      ? [
          {
            id: "moderation",
            label: "审核工作台",
            hint: "审核、用户与亲密度（仅管理员）",
            icon: "shield" as const,
            keywords: ["审核", "举报", "管理员"],
            run: () => openModeration(),
          },
        ]
      : []),
    // 单栏没有折叠形态，这个动作在手机 / 窄窗口里不出现（避免改了偏好却看不到效果）。
    ...(device.twoPane
      ? [
          {
            id: "toggle-sidebar",
            label: "收起 / 展开会话列表",
            hint: formatCombo("mod+b"),
            icon: "panelLeft" as const,
            keyOnly: true,
            keywords: ["折叠", "侧栏", "会话列表"],
            run: () => toggleSidebarCollapsed(),
          },
        ]
      : []),
  ];

  /*
   * 手机单栏的 iOS 式侧边滑动：
   * - 左边缘向右滑 = 退出当前页（聊天 → 会话列表；朋友圈 / 附近的人 / 小程序 → 回列表）；
   * - 右边缘向左滑 = 往右看（列表 → 朋友圈；和某个人的聊天 → TA 的朋友圈；群聊 → 群信息）。
   * 只在触屏 + 单栏启用；有弹层 / 图片预览时先让用户用弹层自己的关闭按钮。
   */
  const edgeSwipeEnabled = Boolean(device.touch && !device.twoPane);

  const edgeSwipeBlocked = () =>
    Boolean(
      document.querySelector(
        ".modal-overlay, .drawer-overlay, .reminder-center, .photo-lightbox, .avatar-preview",
      ),
    );

  const edgeSwipeCanBack = () => {
    if (edgeSwipeBlocked()) return false;
    if (
      view === "moments" ||
      view === "nearby" ||
      view === "mini" ||
      view === "love" ||
      view === "admin"
    ) {
      return true;
    }
    return view === "chat" && mobileChat;
  };

  const edgeSwipeBack = () => {
    if (view === "moments") {
      if (momentsAuthorRef.current) backFromMoments();
      else closeMoments();
      return;
    }
    if (view === "nearby") {
      closeNearby();
      return;
    }
    if (view === "mini") {
      closeMiniApps();
      return;
    }
    if (view === "love") {
      closeLoveSpace();
      return;
    }
    if (view === "admin") {
      setView("chat");
      return;
    }
    if (mobileChat) setMobileChat(false);
  };

  const edgeSwipeCanForward = () => {
    if (edgeSwipeBlocked()) return false;
    if (view !== "chat") return false;
    if (mobileChat) {
      return Boolean(
        activeConversation && activeConversation.kind !== "assistant",
      );
    }
    // 会话列表：「消息 / 发现」两个标签的右边是朋友圈，「我」页不再往右翻。
    const tab = document
      .querySelector(".sidebar-pages")
      ?.getAttribute("data-active");
    return tab !== "me";
  };

  const edgeSwipeForward = () => {
    if (view !== "chat") return;
    if (mobileChat && activeConversation) {
      if (activeConversation.kind === "group") {
        setModal("groupInfo");
        return;
      }
      if (activeConversation.kind === "assistant") return;
      openUserMoments(activeConversation.peer);
      return;
    }
    openMoments();
  };

  return (
    <AvatarPreviewProvider onOpenUserMoments={openUserMoments}>
      {showOnboarding ? (
        <OnboardingInvite
          me={me}
          revisiting={inviteReopen && me.onboardingSeen !== false}
          onDismiss={() => void finishOnboarding({ skipped: true })}
          onFinish={(result) => void finishOnboarding(result)}
          onOpenCertificate={openCoupleCertificate}
          certificateOpen={Boolean(certificateRelationship)}
          onNotice={showToast}
        />
      ) : null}
      {/* 证书弹层必须排在 onboarding 之后、用更高的 z-index 盖住全屏首屏；
          绑定成功页与关系面板共用同一个弹层，关闭后各自回到原来的页面。 */}
      {certificateRelationship ? (
        <CoupleCertificateModal
          me={me}
          relationship={certificateRelationship}
          onClose={closeCoupleCertificate}
          onShare={shareCoupleCertificate}
          onNotice={showToast}
        />
      ) : null}
      <div
        className={`app-shell${mobileChat ? " chat-open" : ""}${
          view === "moments" ? " moments-open" : ""
        }${view === "nearby" ? " nearby-open" : ""}${
          view === "mini" ? " mini-open" : ""
        }${view === "love" ? " love-open" : ""}${
          view === "admin" ? " admin-open" : ""
        }`}
        data-sidebar-collapsed={sidebarCollapsed ? "true" : undefined}
        data-panel-collapsed={infoPanelCollapsed ? "true" : undefined}
        data-resizing={resizing ? "true" : undefined}
        style={
          {
            "--sidebar-w": `${sidebarWidth}px`,
            "--panel-w": `${panelWidth}px`,
          } as CSSProperties
        }
      >
        <Sidebar
          me={me}
          conversations={visibleConversations}
          onHideConversation={hideConversation}
          onMarkUnread={markConversationUnread}
          aiUserStatus={aiUserStatus}
          activeId={activeId}
          online={online}
          wsStatus={wsStatus}
          momentsUnseen={momentsUnseen}
          momentsActive={view === "moments"}
          nearbyActive={view === "nearby"}
          miniActive={view === "mini"}
          loveActive={view === "love"}
          adminActive={view === "admin"}
          moderationCount={
            (moderationStats?.pendingCount ?? 0) + (moderationStats?.reportCount ?? 0)
          }
          reminderCount={reminderCounts.total}
          coinBalance={coinSummary?.balance ?? null}
          coinName={coinSummary?.coinName ?? DEFAULT_COIN_NAME}
          onOpenCoinCenter={openCoinCenter}
          recentMoments={moments}
          momentsLoading={momentsLoading}
          relationships={relationships}
          collapsed={sidebarCollapsed}
          onToggleCollapsed={toggleSidebarCollapsed}
          onOpenReminders={openReminderCenter}
          onOpenFavorites={() => setFavoritesOpen(true)}
          onOpenMoments={openMoments}
          onOpenNearby={openNearby}
          onOpenAnonymous={openAnonymousWall}
          onOpenMiniApps={openMiniApps}
          onOpenLoveSpace={openLoveSpace}
          onOpenModeration={openModeration}
          onOpenMood={openMoodPicker}
          onOpenFriendsMood={openFriendsMood}
          onOpenCouple={() => setCoupleOpen(true)}
          onOpenInvite={() => setInviteReopen(true)}
          onRefreshMoments={() => void loadMomentsPreview()}
          onSelect={(conversation) => {
            setView("chat");
            void openConversation(conversation);
          }}
          onOpenSearch={() => setPaletteOpen(true)}
          onOpenShortcuts={() => setShortcutHelpOpen(true)}
          onAdd={() => setModal("add")}
          onCreateGroup={() => setModal("createGroup")}
          onSettings={() => {
            setModal("settings");
            // 多端登录时，另一台设备可能刚设置过密码；打开设置时同步一次。
            void api
              .fetchMe()
              .then((user) => setMe(user))
              .catch(() => undefined);
          }}
          onTogglePin={(conversation) => {
            void saveConversationPinned(
              conversation.id,
              !conversation.pinned,
            ).catch(() => undefined);
          }}
          onSendGift={(conversation) => openGiftBox(conversation.peer.id)}
        />

        {!sidebarCollapsed && (
          <PanelResizeHandle
            side="left"
            width={sidebarWidth}
            min={SIDEBAR_WIDTH.min}
            max={sidebarMax}
            label="调整会话列表宽度"
            testId="sidebar-resizer"
            onChange={applySidebarWidth}
            onResizeStart={() => setResizing("sidebar")}
            onResizeEnd={() => setResizing(null)}
            onReset={resetSidebarWidth}
          />
        )}

        <ChatView
          giftEffect={giftEffect}
          onGiftEffectDone={handleGiftEffectDone}
          onReplayGiftEffect={replayGiftEffect}
          incomingBirthday={
            activeConversation &&
            incomingBirthday?.conversationId === activeConversation.id
              ? incomingBirthday
              : null
          }
          onIncomingBirthdayDone={handleIncomingBirthdayDone}
          conversation={activeConversation}
          me={me}
          messages={activeId ? messages[activeId] ?? [] : []}
          hasMoreHistory={Boolean(activeId && messageHistory[activeId]?.hasMore)}
          loadingEarlier={Boolean(activeId && messageHistory[activeId]?.loading)}
          onLoadEarlier={() => {
            if (activeId) void loadEarlierMessages(activeId);
          }}
          online={Boolean(activeConversation && online.has(activeConversation.peer.id))}
          typing={Boolean(activeId && typing[activeId])}
          aiUserStatus={activeConversation?.peer.isAi ? aiUserStatus : null}
          onRefreshAiUserStatus={syncAiUserStatus}
          loading={loadingMessages}
          loadError={Boolean(activeId && messageLoadError[activeId])}
          onReloadHistory={retryConversationHistory}
          focusMessageId={focusMessageId}
          onFocusMessageDone={clearFocusMessage}
          onBack={() => setMobileChat(false)}
          onSend={sendMessage}
          onReactMessage={handleReactMessage}
          onEditMessage={handleEditMessage}
          onToggleFavorite={handleToggleFavorite}
          onDeleteForMe={handleDeleteForMe}
          onDeleteManyForMe={handleDeleteManyForMe}
          conversations={conversations}
          onSendMedia={sendMedia}
          onSendPhotoBatch={sendPhotoBatch}
          onSendFileBatch={sendFileBatch}
          onSendSticker={sendSticker}
          onRetryMessage={retryMessage}
          onDiscardMessage={discardFailedMessage}
          onTyping={notifyTyping}
          onCall={startCall}
          onOpenCouple={() => setCoupleOpen(true)}
          intimacy={
            activeConversation &&
            activeConversation.kind === "direct" &&
            !activeConversation.peer.isAi
              ? giftFriends[activeConversation.peer.id] ?? null
              : null
          }
          coinName={coinSummary?.coinName ?? DEFAULT_COIN_NAME}
          onOpenGiftBox={() => {
            if (!activeConversation) return;
            openGiftBox(activeConversation.peer.id);
          }}
          onOpenGroup={() => setModal("groupInfo")}
          onOpenChatStyle={() => setChatStyleOpen(true)}
          onOpenChatBackground={() => {
            setChatBackgroundTarget(
              activeConversation
                ? { id: activeConversation.id, name: activeConversation.peer.name }
                : null,
            );
            setChatBackgroundOpen(true);
          }}
          onOpenConversationSettings={() => setConversationSettingsOpen(true)}
          onTogglePin={() => {
            if (!activeConversation) return;
            void saveConversationPinned(
              activeConversation.id,
              !activeConversation.pinned,
            ).catch(() => undefined);
          }}
          onClearHistory={() => void handleClearHistory()}
          onOpenRemark={() => setRemarkOpen(true)}
          onLeaveGroup={() => {
            void leaveActiveGroup().catch((error: unknown) => {
              showToast(error instanceof Error ? error.message : "退出群聊失败");
            });
          }}
          onJoinGroup={() => setModal("add")}
          onReport={() => setModal("report")}
          onBlock={() => void blockActive()}
          onUnblock={() => {
            if (!activeConversation) return;
            void unblockActive(
              activeConversation.peer.id,
              activeConversation.peer.name,
            );
          }}
          // 拍一拍：双击头像拍对方 / 群成员（ChatView 决定每颗头像拍谁）。
          onPokeMember={pokePeer}
          onOpenPokeOverride={() => setPokeOverrideOpen(true)}
          onNotice={showToast}
          asrEnabled={Boolean(asrFeature?.enabled)}
          transcriptState={transcripts}
          onTranscribeVoice={handleTranscribeVoice}
          onDictate={handleDictate}
          translateState={translations}
          onTranslateMessage={handleTranslateMessage}
          onRecallMessage={handleRecallMessage}
        />

        {view === "admin" && me.isAdmin ? (
          <ModerationModal
            variant="page"
            open
            version={moderationVersion}
            onClose={() => setView("chat")}
            onUpdated={handleModerationUpdated}
            onNotice={showToast}
            onOpenChat={(conversationId) => {
              // 工作台里点「发消息」：直接切回聊天并打开那个会话。
              setView("chat");
              openConversationById(conversationId);
            }}
          />
        ) : null}

        {view === "nearby" && (
          <NearbyView
            me={me}
            onClose={closeNearby}
            onOpenChat={openNearbyChat}
            onNotice={showToast}
          />
        )}

        {anonWallOpen && (
          <AnonymousWallView
            getSocket={() => socketRef.current}
            onClose={() => setAnonWallOpen(false)}
            onNotice={showToast}
          />
        )}

        {view === "love" && (
          <LoveSpaceView
            me={me}
            couple={couple}
            refreshKey={loveVersion}
            onClose={closeLoveSpace}
            onNotice={showToast}
            onOpenRelationship={() => {
              // 锁定页「去绑定情侣关系」：宽屏下必须强制显示抽屉，
              // 否则 ≥1180 时右侧信息栏被整页视图盖住，点了没有任何反馈。
              setCoupleForceDrawer(true);
              setCoupleOpen(true);
            }}
            onOpenChat={openLovePartnerChat}
          />
        )}

        {view === "mini" && (
          <MiniAppsView
            me={me}
            online={online}
            onClose={closeMiniApps}
            onNotice={showToast}
            sendEvent={sendGameEvent}
            joinRequest={miniJoinRequest}
            onJoinHandled={() => setMiniJoinRequest(null)}
            coinSummary={coinSummary}
            onCoinSummaryChange={applyCoinSummary}
            onOpenCoinCenter={openCoinCenter}
            onActiveGameChange={handleMiniGameActiveChange}
            hubSignal={miniHubSignal}
          />
        )}

        {view === "moments" && (
          <MomentsView
            me={me}
            couple={couple}
            moments={momentsAuthor ? profileMoments : moments}
            loading={momentsAuthor ? profileMomentsLoading : momentsLoading}
            loadingMore={momentsAuthor ? profileMomentsLoadingMore : momentsLoadingMore}
            hasMore={momentsAuthor ? profileMomentsHasMore : momentsHasMore}
            momentSettings={momentSettings}
            feedScope={momentSettings.feedScope}
            profileAuthor={momentsAuthor}
            profileRelation={profileMomentRelation}
            backLabel={
              momentsAuthor
                ? momentsReturnView === "moments"
                  ? "返回朋友圈"
                  : momentsReturnView === "nearby"
                    ? "返回附近的人"
                    : "返回聊天"
                : "返回聊天"
            }
            moderationStats={moderationStats}
            onClose={momentsAuthor ? backFromMoments : closeMoments}
            onRefresh={() =>
              void (momentsAuthor ? loadProfileMoments() : loadMoments())
            }
            onScopeChange={changeMomentScope}
            onOpenSettings={openMomentSettings}
            onOpenModeration={openModeration}
            onLoadMore={() => void loadMoreMoments()}
            onCompose={() => setMomentComposerOpen(true)}
            onLike={(moment) => void toggleLikeMoment(moment)}
            onComment={commentMoment}
            onDeleteMoment={(moment) => void removeMoment(moment)}
            onDeleteComment={(moment, commentId) =>
              void removeMomentComment(moment, commentId)
            }
            onReportMoment={reportMoment}
            onReportComment={reportComment}
            onNotice={showToast}
          />
        )}

        <RelationshipPanel
          conversation={activeConversation}
          me={me}
          relationships={relationships}
          archives={archives}
          online={Boolean(activeConversation && online.has(activeConversation.peer.id))}
          onCreateInvite={api.createInvite}
          onBind={bindRelationship}
          onUnbind={unbindRelationship}
          onArchivesChanged={refreshBootstrap}
          onUpdate={updateRelationshipValue}
          onNotice={showToast}
          customModes={customModes}
          onCreateCustomMode={createCustomMode}
          onUpdateCustomMode={updateCustomMode}
          onDeleteCustomMode={deleteCustomMode}
          onOpenRelationship={openRelationshipPartner}
          onOpenCertificate={openCoupleCertificate}
          onOpenLoveSpace={openLoveSpace}
          onOpenGroup={() => setModal("groupInfo")}
          onCarePeer={(peerId) => careForFriend(peerId, DEFAULT_MOOD_CARE)}
          collapsed={infoPanelCollapsed}
          onToggleCollapsed={toggleInfoPanelCollapsed}
        />

        {view === "chat" && !infoPanelCollapsed && (
          <PanelResizeHandle
            side="right"
            width={panelWidth}
            min={PANEL_WIDTH.min}
            max={panelMax}
            label="调整右侧信息栏宽度"
            testId="panel-resizer"
            onChange={applyPanelWidth}
            onResizeStart={() => setResizing("panel")}
            onResizeEnd={() => setResizing(null)}
            onReset={resetPanelWidth}
          />
        )}

        {coupleOpen && (
          <div
            className={`drawer-overlay${coupleForceDrawer ? " forced" : ""}`}
            onClick={() => {
              setCoupleOpen(false);
              setCoupleForceDrawer(false);
            }}
          >
            <div className="drawer" onClick={(event) => event.stopPropagation()}>
              <RelationshipPanel
                conversation={activeConversation}
                me={me}
                relationships={relationships}
                archives={archives}
                online={Boolean(activeConversation && online.has(activeConversation.peer.id))}
                onCreateInvite={api.createInvite}
                onBind={bindRelationship}
                onUnbind={unbindRelationship}
                onArchivesChanged={refreshBootstrap}
                onUpdate={updateRelationshipValue}
                onNotice={showToast}
                customModes={customModes}
                onCreateCustomMode={createCustomMode}
                onUpdateCustomMode={updateCustomMode}
                onDeleteCustomMode={deleteCustomMode}
                onOpenRelationship={openRelationshipPartner}
          onOpenCertificate={openCoupleCertificate}
                onOpenLoveSpace={openLoveSpace}
                onCarePeer={(peerId) => careForFriend(peerId, DEFAULT_MOOD_CARE)}
                onClose={() => {
                  setCoupleOpen(false);
                  setCoupleForceDrawer(false);
                }}
                onOpenGroup={() => {
                  setCoupleOpen(false);
                  setModal("groupInfo");
                }}
              />
            </div>
          </div>
        )}

        <AddContactModal
          open={modal === "add"}
          onClose={() => setModal(null)}
          onCreated={(conversation) => {
            setConversations((previous) =>
              sortConversations([
                conversation,
                ...previous.filter((item) => item.id !== conversation.id),
              ]),
            );
            void openConversation(conversation);
          }}
          onJoined={(conversation) => {
            setConversations((previous) =>
              sortConversations([
                conversation,
                ...previous.filter((item) => item.id !== conversation.id),
              ]),
            );
            void openConversation(conversation);
          }}
          onNotice={showToast}
        />

        <CoinCenter
          open={coinCenterOpen}
          onClose={() => setCoinCenterOpen(false)}
          summary={coinSummary}
          onSummaryChange={applyCoinSummary}
        />

        <FestivalEffect effect={coinSummary?.festival?.effect} />

        <GiftBoxModal
          open={giftOpen}
          onClose={() => setGiftOpen(false)}
          initialFriendId={giftTarget}
          onlineUserIds={online}
          onNotice={showToast}
          onSent={handleGiftSent}
          onPreviewEffect={previewGiftEffect}
          onOpenAchievements={() => {
            setGiftOpen(false);
            setGiftAchievementsOpen(true);
          }}
        />

        <GiftAchievementsModal
          open={giftAchievementsOpen}
          onClose={() => setGiftAchievementsOpen(false)}
        />

        {/* 送礼特效（预览）：从送礼弹窗点「预览特效」时全屏播放，盖住弹窗；
            真送出的特效改在聊天面板里播（ChatView 里渲染，见 2026-11-30 用户反馈）。 */}
        {giftEffect?.preview ? (
          <GiftEffect request={giftEffect} onDone={handleGiftEffectDone} />
        ) : null}

        <SettingsModal
          open={modal === "settings"}
          me={me}
          pokeOverrideCount={pokeOverrides.length}
          onClose={() => setModal(null)}
          onOpenPetSettings={() => {
            // 设置页只是入口：关掉设置弹窗，让宠物自己打开设置卡（隐藏时先显形）。
            setModal(null);
            openPetSettings();
          }}
          onOpenShortcuts={() => {
            setModal(null);
            setShortcutHelpOpen(true);
          }}
          onOpenNearby={openNearby}
          onLogout={logout}
          onDeleted={() => {
            // 注销成功后把账号从本机「最近登录」里彻底删掉。
            forgetAccount(me.id);
            logout();
          }}
          onNotice={showToast}
          notifyPrefs={notifyPrefs}
          onNotifyPrefsChange={updateNotifyPrefs}
          onProfileUpdated={(user) => {
            setMe(user);
            // 昵称 / 头像变了，本机最近登录列表里的资料快照也要跟上。
            refreshAccountProfile(user);
            void refreshBootstrap().catch(() => undefined);
          }}
          onSessionToken={(nextToken, user) => {
            // 改密 / 首次设置密码后服务端 bump 了 session_epoch：旧 token 立即失效。
            // 必须先把新 token 写回本机（并更新最近登录列表），再让 App 用新 token
            // 重新 bootstrap / 重连 WebSocket；否则后续请求拿旧 token 会 401，
            // 把刚刚操作成功的当前设备也踢回登录页（见 SECURITY.md「改密让旧 token 失效」）。
            api.setToken(nextToken);
            rememberAuth({ token: nextToken, user });
            setMe(user);
            setTokenState(nextToken);
          }}
          onOpenMood={openMoodPicker}
          onOpenChatStyle={() => {
            setModal(null);
            setChatStyleOpen(true);
          }}
          onOpenChatBackground={() => {
            setModal(null);
            setChatBackgroundTarget(null);
            setChatBackgroundOpen(true);
          }}
          onOpenAccountSwitch={() => setAccountSwitchOpen(true)}
          onBlockedChanged={() => void refreshBootstrap().catch(() => undefined)}
          coinSummary={coinSummary}
          onOpenCoinCenter={openCoinCenter}
          onOpenCoinShop={() => {
            setModal(null);
            openMiniApps();
          }}
        />

        <AccountSwitchModal
          open={accountSwitchOpen}
          currentUserId={me.id}
          onClose={() => setAccountSwitchOpen(false)}
          onNotice={showToast}
        />

        <ChatStyleModal
          open={chatStyleOpen}
          onClose={() => setChatStyleOpen(false)}
          onOpenChatBackground={() => {
            setChatStyleOpen(false);
            setChatBackgroundTarget(null);
            setChatBackgroundOpen(true);
          }}
        />

        <ChatBackgroundModal
          open={chatBackgroundOpen}
          conversation={chatBackgroundTarget}
          onClose={() => setChatBackgroundOpen(false)}
          onNotice={showToast}
        />

        <MoodPicker
          open={moodOpen}
          me={me}
          onClose={() => setMoodOpen(false)}
          onSelect={saveMood}
          onClear={clearMyMood}
        />

        <FriendsMoodModal
          open={friendsMoodOpen}
          conversations={conversations}
          onClose={() => setFriendsMoodOpen(false)}
          onCare={careForFriend}
          onOpenChat={(conversationId) => {
            setFriendsMoodOpen(false);
            openConversationById(conversationId);
          }}
        />

        <ReportModal
          open={modal === "report"}
          conversation={activeConversation}
          onClose={() => setModal(null)}
          onSubmitted={() => showToast("举报已提交，我们会在 24 小时内处理")}
        />

        <CreateGroupModal
          open={modal === "createGroup"}
          me={me}
          candidates={groupCandidates}
          onClose={() => setModal(null)}
          onCreated={(conversation) => {
            setConversations((previous) =>
              sortConversations([
                conversation,
                ...previous.filter((item) => item.id !== conversation.id),
              ]),
            );
            void openConversation(conversation);
          }}
        />

        <ConversationSettingsModal
          open={conversationSettingsOpen}
          conversation={activeConversation}
          onClose={() => setConversationSettingsOpen(false)}
          onSave={saveConversationMute}
          onSavePriority={saveConversationPriority}
          onSavePinned={(pinned) =>
            activeConversation
              ? saveConversationPinned(activeConversation.id, pinned)
              : Promise.resolve()
          }
        />

        <PokeOverrideModal
          open={pokeOverrideOpen}
          conversation={
            activeConversation?.kind === "direct" ? activeConversation : null
          }
          me={me}
          globalSuffix={me.pokeSuffix ?? ""}
          onClose={() => setPokeOverrideOpen(false)}
          onSaved={(overrides) => {
            pokeOverridesRef.current = overrides;
            setPokeOverrides(overrides);
          }}
        />

        <FriendRemarkModal
          open={remarkOpen}
          conversation={
            activeConversation?.kind === "direct" ? activeConversation : null
          }
          onClose={() => setRemarkOpen(false)}
          onSave={saveFriendRemark}
        />

        <GroupInfoModal
          open={modal === "groupInfo"}
          conversation={
            activeConversation?.kind === "group" ? activeConversation : null
          }
          me={me}
          candidates={groupCandidates}
          onClose={() => setModal(null)}
          onChanged={async () => {
            await refreshBootstrap();
          }}
          onLeave={leaveActiveGroup}
          onOpenMuteSettings={() => {
            setModal(null);
            setConversationSettingsOpen(true);
          }}
          onNotice={showToast}
        />

        <MomentComposer
          open={momentComposerOpen}
          me={me}
          friends={friends}
          defaultPublic={momentSettings.feedScope === "all"}
          onClose={() => setMomentComposerOpen(false)}
          onPublished={handleMomentPublished}
          onNotice={showToast}
        />

        <MomentSettingsModal
          open={momentSettingsOpen}
          me={me}
          friends={friends}
          settings={momentSettings}
          moderationStats={moderationStats}
          onClose={() => setMomentSettingsOpen(false)}
          onSettingsChanged={(settings) => {
            const scopeChanged = settings.feedScope !== momentSettings.feedScope;
            setMomentSettings(settings);
            if (scopeChanged) {
              momentFeedScopeRef.current = settings.feedScope;
              setMoments([]);
              setMomentsHasMore(false);
              void loadMoments(settings.feedScope);
            }
          }}
          onModerationChanged={handleModerationUpdated}
          onOpenModeration={openModeration}
          onNotice={showToast}
        />

        <ReminderCenter
          open={reminderOpen}
          data={reminderData}
          me={me}
          onClose={() => setReminderOpen(false)}
          onMarkRead={handleMarkAnnouncementRead}
          onMarkAllRead={handleMarkAllAnnouncementsRead}
          onPublish={handlePublishAnnouncement}
          onCreateReminder={handleCreateReminder}
          onUpdateReminder={handleUpdateReminder}
          onDeleteReminder={handleDeleteReminder}
          onOpenConversation={openConversationById}
          onNotice={showToast}
        />

        <SearchPalette
          open={paletteOpen}
          onClose={() => setPaletteOpen(false)}
          onOpenHelp={() => setShortcutHelpOpen(true)}
          me={me}
          conversations={conversations.filter((conversation) => !conversation.peer.isAi)}
          activeId={activeId}
          onSelectConversation={(conversation) => {
            setPaletteOpen(false);
            setView("chat");
            void openConversation(conversation);
          }}
          // 聊天记录结果：关面板后打开会话并定位到那条消息（面板内部也会先 onClose）。
          onOpenMessage={(hit) => {
            setPaletteOpen(false);
            void openMessageHit(hit);
          }}
          actions={paletteActions}
        />

        <ShortcutHelp
          open={shortcutHelpOpen}
          onClose={() => setShortcutHelpOpen(false)}
        />

        {/* 收藏页（D-08）：入口在「我」页 / ⌘K 功能列表；点条目光标回原消息。
            跳转复用搜索面板那套 openMessageHit（加载命中窗口 + focusMessageId
            高亮）；消息不在本地缓存时退回 openConversationById + setFocusMessageId。 */}
        <FavoritesModal
          open={favoritesOpen}
          onClose={() => setFavoritesOpen(false)}
          onOpenMessage={(item) => {
            setFavoritesOpen(false);
            setView("chat");
            // 收藏条目自带完整消息（含 seq），直接走搜索面板同一套「按命中窗口
            // 加载 + focusMessageId 高亮」，不依赖当前会话缓存里恰好有这条消息。
            void openMessageHit({
              message: item.message,
              conversationId: item.conversationId,
              conversationTitle: item.conversationTitle,
              conversationKind: item.conversationKind,
              snippet: "",
            });
          }}
          onNotice={showToast}
        />

        <ContentReportModal
          open={Boolean(reportTarget)}
          target={reportTarget}
          onClose={() => setReportTarget(null)}
          onSubmitted={() => {
            showToast("举报已提交，审核员会尽快处理");
            setModerationVersion((previous) => previous + 1);
            void refreshBootstrap().catch(() => undefined);
          }}
        />

        {groupCall.call && me && (
          <GroupCallOverlay
            call={groupCall.call}
            localStream={groupCall.localStream}
            screenStream={groupCall.screenStream}
            screenSharing={groupCall.screenSharing}
            muted={groupCall.muted}
            cameraOff={groupCall.cameraOff}
            me={me}
            onAccept={() => {
              ensureOfflineCallPush();
              void groupCall.acceptCall();
            }}
            onReject={groupCall.rejectCall}
            onLeave={groupCall.leaveCall}
            onToggleMute={groupCall.toggleMute}
            onToggleCamera={groupCall.toggleCamera}
            onToggleScreenShare={groupCall.toggleScreenShare}
          />
        )}

        {call.call && (
          <CallOverlay
            call={call.call}
            localStream={call.localStream}
            remoteStream={call.remoteStream}
            screenStream={call.screenStream}
            screenSharing={call.screenSharing}
            remoteSharing={call.remoteSharing}
            muted={call.muted}
            cameraOff={call.cameraOff}
            onAccept={() => {
              ensureOfflineCallPush();
              void call.acceptCall();
            }}
            onReject={call.rejectCall}
            onEnd={call.endCall}
            onToggleMute={call.toggleMute}
            onToggleCamera={call.toggleCamera}
            onToggleScreenShare={call.toggleScreenShare}
          />
        )}

        {updateReady && (
          <div className="update-pill" role="status">
            <span>发现新版本</span>
            <button type="button" onClick={() => window.location.reload()}>
              立即刷新
            </button>
          </div>
        )}

        <GameInviteBanner
          invite={gameInvite}
          onAccept={acceptGameInvite}
          onDecline={declineGameInvite}
        />

        {/*
          桌面宠物「小泡泡」：AI 的实体形象，常驻所有功能页。
          层级 z-index 50（在内容之上，弹窗遮罩/通话/图片预览/Toast 之下），
          不挡发送按钮；数据只读 App 快照，动作全部走现有链路。
        */}
        <AiPet
          userId={me.id}
          conversations={conversations}
          activeConversation={activeConversation}
          // 恋爱空间是情侣专属二级页：小泡泡照常常驻，但对它来说仍是「聊天」语境
          // （AiPet 的 view 只用于判断能不能帮回消息，新增页面不需要它感知）。
          view={view === "love" || view === "admin" ? "chat" : view}
          lastIncoming={petLastIncoming}
          unreadTotal={unreadTotal}
          reminderCount={reminderCounts.total}
          onlineFriendCount={petOnlineFriendCount}
          wsOnline={wsStatus === "open"}
          aiConversationId={aiUserStatus?.conversationId ?? null}
          aiUserAvailable={Boolean(aiUserStatus?.available)}
          aiTyping={petAiTyping}
          onOpenConversation={openConversationById}
          onOpenAiChat={openAiAssistant}
          onOpenReminders={openReminderCenter}
          onSendText={sendTextFromPet}
          onFillDraft={fillChatDraft}
          onNotice={showToast}
          asrEnabled={Boolean(asrFeature?.enabled)}
          inGame={Boolean(miniGamePlayingId)}
          avatarName={coinSummary?.avatarName ?? DEFAULT_AVATAR_NAME}
          coinBalance={coinSummary?.balance ?? null}
          coinName={coinSummary?.coinName ?? DEFAULT_COIN_NAME}
          onOpenCoinCenter={openCoinCenter}
          onCoinBalanceChange={syncCoinBalance}
        />

        <EdgeSwipe
          enabled={edgeSwipeEnabled}
          // L-01：侧滑返回和浏览器返回共用同一个返回栈——优先消费历史层，
          // 栈空（或还没注册）时才退回原来的视图判定，两种返回行为不会不一致。
          canBack={() => hasNavLayer() || edgeSwipeCanBack()}
          canForward={edgeSwipeCanForward}
          onBack={() => {
            if (!backOneNavLayer()) edgeSwipeBack();
          }}
          onForward={edgeSwipeForward}
        />

        {toast && !onboardingVisible && (
          <div className={`toast toast-${toast.type}`} data-toast-type={toast.type}>
            {toast.text}
          </div>
        )}
      </div>
    </AvatarPreviewProvider>
  );
}
