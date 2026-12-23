import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { parseCallRecord } from "../../../shared/callRecords.ts";
import { parseChatRecordContent } from "../../../shared/chatRecords.ts";
import { moodNeedsCare } from "../../../shared/moods.ts";
import { RECALLED_MESSAGE_TEXT } from "../../../shared/messages.ts";
import {
  giftMessageSummary,
  parseGiftMessageContent,
} from "../../../shared/gifts.ts";
import { POKE_PREVIEW_TEXT } from "../../../shared/pokes.ts";
import { FILE_TRANSFER_ASSISTANT_NAME } from "../../../shared/fileTransfer.ts";
import { MINI_GAMES } from "../../../shared/miniapps.ts";
import { LOVE_SPACE_DOCK_LABEL } from "../../../shared/love.ts";
import {
  RELATIONSHIP_MODES,
  relationshipDefinitionOf,
} from "../../../shared/relationships.ts";
import {
  AI_ASSISTANT_NAME,
  type AiUserStatus,
} from "../../../shared/aiUser.ts";
import type {
  Conversation,
  MiniGameDefinition,
  Moment,
  RelationshipState,
  User,
} from "../types.ts";
import {
  callRecordSummary,
  callRecordTitle,
  formatClock,
  formatRelative,
  formatTime,
  isConversationMuted,
  truncate,
} from "../utils.ts";
import { useDevice } from "../hooks/useDevice.ts";
import { formatCombo, isComposingEvent } from "../shortcuts.ts";
import { installDockClickFallback } from "../dockActivation.ts";
import {
  contactInitials,
  compareContactNames,
  groupContactsByInitial,
} from "../contactIndex.ts";
import { AiAvatar } from "./AiAvatar";
import { Avatar } from "./Avatar";
import { ConversationMenu } from "./ConversationMenu";
import { AssistantAvatar } from "./FileTransferAssistant";
import { Icon, type IconName } from "./Icon";
import { useActiveMood } from "./MoodChip";
import { MomentMediaThumbs } from "./MomentCard";
import { MiniGameCover } from "./miniapps/MiniGameArt";
import type { WsStatus } from "../ws.ts";

type Props = {
  me: User;
  conversations: Conversation[];
  /**
   * AI 助手状态（可用性 / 每日额度）。available=false 时整个 AI 特殊行不渲染，
   * 和现有 AI 帮写 / 自动回复的降级保持一致。
   */
  aiUserStatus: AiUserStatus | null;
  activeId: string | null;
  online: Set<string>;
  wsStatus: WsStatus;
  /** 朋友圈里好友的新动态数量，显示在侧栏入口上。 */
  momentsUnseen: number;
  momentsActive: boolean;
  /** 附近的人页面是否正在显示。 */
  nearbyActive: boolean;
  /** 小程序页面是否正在显示。 */
  miniActive: boolean;
  /** 恋爱空间页面是否正在显示。 */
  loveActive: boolean;
  /** 审核工作台页面是否正在显示。 */
  adminActive: boolean;
  moderationCount: number;
  /** 提醒中心待处理数量：未读公告 + 到点提醒 + 特别关心未读。 */
  reminderCount: number;
  /** 金币余额；null = 还没加载出来（金币胶囊显示占位符，点了也能打开金币中心）。 */
  coinBalance: number | null;
  /** 用户自定义的金币名（默认「泡泡币」）。 */
  coinName: string;
  /** 打开金币中心弹窗。 */
  onOpenCoinCenter: () => void;
  /** 「不显示该聊天」：只从列表隐藏，不删好友、不清记录（2026-11-30，参考微信）。 */
  onHideConversation?: (conversationId: string) => void;
  /** 标为未读：只影响自己的列表，打开会话后清除。 */
  onMarkUnread?: (conversation: Conversation) => void;
  /** 朋友圈最近几条动态，手机「发现」页用来做新鲜事预览。 */
  recentMoments: Moment[];
  momentsLoading: boolean;
  /** 当前用户全部生效的关系（情侣 / 兄弟 / 闺蜜 / 家人，每种最多一段）；手机「发现」页的关系卡片。 */
  relationships: RelationshipState[];
  /** 侧栏是否收成图标窄条。 */
  collapsed: boolean;
  onToggleCollapsed: () => void;
  onOpenReminders: () => void;
  /** 打开收藏页（D-08）：收藏的消息在弹窗里回看、可跳回原消息。 */
  onOpenFavorites: () => void;
  /** 预留：收藏目前是弹窗（FavoritesModal），没有独立页面态，双栏端由 ⌘K 进入。 */
  favoritesActive?: boolean;
  onOpenMoments: () => void;
  onOpenNearby: () => void;
  /** 打开匿名留言墙（飘屏留言 + 异步回声）。 */
  onOpenAnonymous: () => void;
  onOpenMiniApps: () => void;
  /** 打开「恋爱空间」二级页（始终显示；没有情侣关系时进去是锁定页）。 */
  onOpenLoveSpace: () => void;
  onOpenModeration: () => void;
  onOpenMood: () => void;
  /** 打开「好友心情」面板：谁需要一句关心、一键发预设关心语。 */
  onOpenFriendsMood: () => void;
  onOpenCouple: () => void;
  /** 没有情侣关系时，会话列表顶部的「邀请另一半」卡片；点开重新进入首屏。 */
  onOpenInvite?: () => void;
  /** 第一次打开「发现」页时拉一次朋友圈动态做预览。 */
  onRefreshMoments: () => void;
  onSelect: (conversation: Conversation) => void;
  /** 打开搜索面板（⌘K）；手机端点搜索框也走这里。 */
  onOpenSearch: () => void;
  /** 打开键盘快捷键帮助；侧栏头部的「?」按钮给不记快捷键的新手用。 */
  onOpenShortcuts: () => void;
  onAdd: () => void;
  onCreateGroup: () => void;
  onSettings: () => void;
  /** 右键 / 长按会话列表里的一行：置顶或取消置顶。 */
  onTogglePin: (conversation: Conversation) => void;
  /** 右键 / 长按菜单里的「送礼物」（仅单聊；群聊 / AI 助手不显示）。 */
  onSendGift: (conversation: Conversation) => void;
};

const COLLAPSE_HINT = `收起会话列表（${formatCombo("mod+b")}）`;

/** 触屏长按多久弹出会话菜单；手指移动超过这个距离就当作滚动，不算长按。 */
const LONG_PRESS_MS = 450;
const LONG_PRESS_MOVE_TOLERANCE = 10;
/** 长按弹出菜单后，这段时间内拦掉行上的 click，避免同时打开会话。 */
const LONG_PRESS_CLICK_GUARD_MS = 700;

/**
 * 手机单栏（≤919px）的底部标签页。桌面双栏不使用，永远停在消息页。
 *
 * 以前朋友圈 / 附近的人 / 小程序 / 心情 / 设置都竖排在会话列表下面，手机上一屏
 * 只剩得下 4 个会话。改成微信式的底部标签栏后，会话列表独占整块高度，「发现」
 * 承接朋友圈 / 附近的人 / 小程序 / 审核中心，「我」承接心情和设置。
 */
type MobileTab = "messages" | "discover" | "me";

/**
 * 桌面双栏左栏的视图。手机单栏不渲染这个切换（见 Sidebar 里的 activeView），
 * 手机仍然是「消息 / 发现 / 我」三个底部标签。
 */
type SidebarView = "messages" | "contacts";


const MOBILE_TABS: Array<{ id: MobileTab; label: string; icon: IconName }> = [
  { id: "messages", label: "消息", icon: "message" },
  { id: "discover", label: "发现", icon: "compass" },
  { id: "me", label: "我", icon: "user" },
];

/**
 * AI 助手的单聊会话：单聊 + peer.isAi。
 * 群聊 / 文件传输助手永远不会命中（那边 kind 不是 direct，也没有 isAi）。
 */
function isAiUserConversation(conversation: Conversation): boolean {
  return conversation.kind === "direct" && conversation.peer.isAi === true;
}

function preview(conversation: Conversation, me: User): string {
  // AI 助手是固定特殊行：副标题写清楚它是谁，而不是跟普通会话一样显示最后一条消息。
  if (conversation.peer.isAi) return "要帮你回复谁吗？";
  const message = conversation.lastMessage;
  if (!message) {
    return conversation.kind === "assistant"
      ? "暂无文件"
      : "还没有消息，打个招呼吧";
  }
  // 撤回后的原消息内容已清空，列表只显示统一的撤回痕迹。
  if (message.recalledAt) return RECALLED_MESSAGE_TEXT;
  if (message.type === "system") return message.content;
  // 拍一拍不是普通消息：会话列表统一显示「[拍一拍]」，未读口径照旧。
  if (message.type === "poke") return POKE_PREVIEW_TEXT;
  if (message.type === "call") {
    const record = parseCallRecord(message.content);
    if (!record) return "［通话记录］";
    return `［${callRecordTitle(record)}］${callRecordSummary(record)}`;
  }
  if (message.type === "chat_record") {
    const record = parseChatRecordContent(message.content);
    return record ? `［聊天记录］${record.title}` : "［聊天记录］";
  }
  if (message.type === "gift") {
    // 礼物消息 content 是 GiftMessageContent JSON；有附赠时摘要带「· 附赠 N 泡泡币」。
    return giftMessageSummary(parseGiftMessageContent(message.content));
  }
  if (message.type === "image") return "［图片］";
  if (message.type === "voice") return "［语音］";
  if (message.type === "file") {
    try {
      const parsed = JSON.parse(message.content) as { name?: unknown };
      const name = typeof parsed?.name === "string" ? parsed.name : "";
      return name ? `［文件］${name}` : "［文件］";
    } catch {
      return "［文件］";
    }
  }
  if (message.type === "sticker") return "［表情］";
  const prefix =
    message.senderId === me.id
      ? // 助手会话全是自己发的，再标「你：」就多余了。
        conversation.kind === "assistant"
        ? ""
        : "你："
      : conversation.kind === "group"
        ? `${conversation.members?.find((member) => member.id === message.senderId)?.name ?? "群成员"}：`
        : "";
  return `${prefix}${message.content}`;
}

/**
 * 侧栏金币胶囊里的余额文案：还没加载出来时用占位符，
 * 余额超出五位数时折成「x.x 万」，窄条里也放得下。
 */
function coinPillText(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "—";
  if (value >= 100000) return `${(value / 10000).toFixed(1)}万`;
  return value.toLocaleString("zh-CN");
}

/** 「发现」页玩一玩区挑 8 款封面辨识度高、玩法差异大的游戏（两行）。 */
const DISCOVER_GAME_IDS = [  "minesweeper",
  "gomoku",
  "tetris",
  "2048",
  "pong",
  "snake",
  "memory",
  "chess",
];
const DISCOVER_GAMES: MiniGameDefinition[] = DISCOVER_GAME_IDS.map((id) =>
  MINI_GAMES.find((game) => game.id === id),
).filter((game): game is MiniGameDefinition => Boolean(game));

/** 朋友圈预览的一行文案：没写正文时按媒体类型兜底。 */
function momentPreviewText(moment: Moment): string {
  const text = moment.content?.trim();
  if (text) return text;
  if (moment.music) return `分享了《${moment.music.title}》`;
  if (moment.media.length > 0) {
    return moment.media[0].kind === "video"
      ? "分享了一段视频"
      : `分享了 ${moment.media.length} 张照片`;
  }
  if (moment.link) return moment.link.title;
  return "更新了一条动态";
}

/**
 * 手机单栏的会话行里，心情只用一个 emoji 显示在名字后面。
 *
 * 头像下方的心情标签会把行高从 64 撑到 84（给绝对定位的标签留 20px），
 * 手机上一屏少看到一个人；桌面双栏空间宽裕，仍然用头像下方的完整标签。
 */
function ListMood({ mood }: { mood: User["mood"] }) {
  const active = useActiveMood(mood);
  if (!active) return null;
  return (
    <span
      className="conversation-mood"
      title={`心情：${active.label}`}
      aria-label={`心情：${active.label}`}
    >
      {active.emoji}
    </span>
  );
}

export function Sidebar({
  me,
  conversations,
  aiUserStatus,
  activeId,
  online,
  wsStatus,
  momentsUnseen,
  momentsActive,
  nearbyActive,
  miniActive,
  loveActive,
  adminActive,
  moderationCount,
  reminderCount,
  coinBalance,
  coinName,
  onOpenCoinCenter,
  onHideConversation,
  onMarkUnread,
  recentMoments,
  momentsLoading,
  relationships,
  collapsed,
  onToggleCollapsed,
  onOpenReminders,
  onOpenFavorites,
  onOpenMoments,
  onOpenNearby,
  onOpenAnonymous,
  onOpenMiniApps,
  onOpenLoveSpace,
  onOpenModeration,
  onOpenMood,
  onOpenFriendsMood,
  onOpenCouple,
  onOpenInvite,
  onRefreshMoments,
  onSelect,
  onOpenSearch,
  onOpenShortcuts,
  onAdd,
  onCreateGroup,
  onSettings,
  onTogglePin,
  onSendGift,
}: Props) {
  // 自己的心情也放在这里算一次，侧栏入口文案和到期隐藏保持一致。
  const myMood = useActiveMood(me.mood);
  // 已经绑定情侣就不要再顶一张邀请卡；其它模式（兄弟 / 闺蜜 / 家人）不影响。
  const hasCoupleRelationship = relationships.some(
    (item) => item.active && (item.mode ?? "couple") === "couple",
  );

  // 邀请卡可以关掉：按账号记住，不再反复弹。没绑定前入口仍在「恋爱空间」。
  const inviteDismissKey = `paopao-invite-card-dismissed:${me.id}`;
  const [inviteDismissed, setInviteDismissed] = useState(() => {
    try {
      return window.localStorage.getItem(inviteDismissKey) === "1";
    } catch {
      return false;
    }
  });
  useEffect(() => {
    try {
      setInviteDismissed(window.localStorage.getItem(inviteDismissKey) === "1");
    } catch {
      setInviteDismissed(false);
    }
  }, [inviteDismissKey]);

  // 好友心情入口：单聊好友里此刻有未过期心情的人；negative 的算「需要关心」。
  // 每 30 秒 / 最早一个心情到期时重算一次，保证 12 小时到点后角标自动消失。
  const [moodNow, setMoodNow] = useState(() => Date.now());
  const friendsWithMood = conversations.filter(
    (conversation) =>
      conversation.kind === "direct" &&
      !conversation.peer.isAi &&
      conversation.peer.mood &&
      conversation.peer.mood.expiresAt > moodNow,
  );
  const careCount = friendsWithMood.filter((conversation) =>
    moodNeedsCare(conversation.peer.mood),
  ).length;
  useEffect(() => {
    const current = Date.now();
    let nextExpiry = Number.POSITIVE_INFINITY;
    for (const conversation of conversations) {
      const expiresAt =
        conversation.kind === "direct" ? conversation.peer.mood?.expiresAt : undefined;
      if (expiresAt && expiresAt > current) {
        nextExpiry = Math.min(nextExpiry, expiresAt);
      }
    }
    if (!Number.isFinite(nextExpiry)) return;
    const timer = window.setTimeout(
      () => setMoodNow(Date.now()),
      Math.max(1_000, nextExpiry - current + 60),
    );
    return () => window.clearTimeout(timer);
  }, [conversations, moodNow]);

  const [mobileTab, setMobileTab] = useState<MobileTab>("messages");
  const device = useDevice();
  // 单栏才允许切页；拖宽到双栏时立即回到消息页，桌面布局和以前完全一致。
  const singlePane = !device.twoPane;
  const activeTab: MobileTab = singlePane ? mobileTab : "messages";
  const unreadTotal = conversations.reduce(
    (total, conversation) => total + conversation.unreadCount,
    0,
  );
  // 「我」页「最近常聊」：按会话列表顺序取最近 6 个联系人（助手 / AI 除外）。
  const recentPeers = conversations
    .filter(
      (conversation) =>
        conversation.kind !== "assistant" && !isAiUserConversation(conversation),
    )
    .slice(0, 6);
  // 「我」页资料卡的小统计：单聊好友 / 群聊（文件传输助手 / AI 助手不算）。
  const friendCount = conversations.filter(
    (conversation) =>
      conversation.kind === "direct" && !conversation.peer.isAi,
  ).length;
  const groupCount = conversations.filter(
    (conversation) => conversation.kind === "group",
  ).length;
  // 发现页有新东西时给标签一个红点：新动态 / 待审核。
  const discoverAttention =
    momentsUnseen > 0 || (me.isAdmin && moderationCount > 0);
  // 「发现」页关系卡片：第一段关系做主视觉，标题按关系数量变化；
  // 文案 / 图标都取共享关系定义，避免四种模式各写死一套。
  const primaryRelationship = relationships[0] ?? null;
  const primaryRelationshipDef = primaryRelationship
    ? relationshipDefinitionOf(primaryRelationship)
    : null;
  const relationshipPartners = relationships
    .map((relationship) => {
      const def = relationshipDefinitionOf(relationship);
      return `${relationship.partner?.name ?? ""} · ${def.shortLabel}`;
    })
    .join(" / ");

  /**
   * 切到「发现」页时顺手拉一次朋友圈动态，给卡片做预览。
   * 已经有数据就不重复拉；朋友圈本身打开时会刷新，这里只负责首屏。
   */
  const selectMobileTab = (tab: MobileTab) => {
    // 手机端联系人视图是「消息」页的子视图：点底部「消息」时先回到会话列表，
    // 否则会停在联系人页且找不到返回入口。
    if (tab === "messages" && activeView === "contacts") setView("messages");
    setMobileTab(tab);
    if (
      tab === "discover" &&
      recentMoments.length === 0 &&
      !momentsLoading
    ) {
      onRefreshMoments();
    }
  };

  /*
   * 文件传输助手固定置顶：单独拆出来渲染，不参与普通会话的映射，
   * 也不作为「还没有会话」空状态的判断依据（每个账号都有它）。
   */
  const assistantConversation =
    conversations.find((conversation) => conversation.kind === "assistant") ?? null;
  /*
   * AI 助手是第二个特殊行：固定在文件传输助手**上方**。
   * 只有服务端说 AI 可用时才出现（平台 / 用户都没配 Key 时整块降级掉），
   * 并且不进入普通会话列表、联系人、置顶排序与搜索。
   */
  const aiConversation =
    aiUserStatus?.available === true
      ? conversations.find(isAiUserConversation) ?? null
      : null;
  const otherConversations = conversations.filter(
    (conversation) =>
      conversation.kind !== "assistant" && !isAiUserConversation(conversation),
  );

  /*
   * 桌面双栏左栏（2026-11-11 改版）：一屏只放得下 7 个会话，找一个人得滚列表。
   * 现在把左栏分成「消息 / 联系人」两块：
   * - 消息：置顶区单独分组，可切成「只看未读」；
   * - 联系人：全部单聊按拼音首字母分组、群聊单列，右侧 A-Z 跳转，
   *   顶部搜索框就地过滤（⌘K 的搜索面板仍然保留，覆盖聊天记录与功能）。
   * 手机单栏没有分段控件，但「消息 / 联系人」由标题行按钮切换，两者共用 view。
   */
  const [view, setView] = useState<SidebarView>("messages");
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [contactQuery, setContactQuery] = useState("");
  const [contactsScroll, setContactsScroll] = useState<HTMLDivElement | null>(null);

  const activeView: SidebarView = view;
  const directConversations = otherConversations.filter(
    (conversation) => conversation.kind === "direct",
  );
  const groupConversations = otherConversations.filter(
    (conversation) => conversation.kind === "group",
  );
  // 文件传输助手永远第一、不参与置顶，所以分组只在其它会话里做。
  const pinnedConversations = otherConversations.filter(
    (conversation) => conversation.pinned,
  );
  const recentConversations = otherConversations.filter(
    (conversation) => !conversation.pinned,
  );
  const unreadConversations = otherConversations.filter(
    (conversation) => conversation.unreadCount > 0,
  );
  const contactNeedle = contactQuery.trim().toLowerCase();
  const matchesContact = (conversation: Conversation) => {
    if (!contactNeedle) return true;
    // 名字子串 + 逐字拼音首字母（小小左 → xxz）都能命中。
    return (
      conversation.peer.name.toLowerCase().includes(contactNeedle) ||
      contactInitials(conversation.peer.name)
        .toLowerCase()
        .includes(contactNeedle)
    );
  };
  const visibleDirectContacts = directConversations.filter(matchesContact);
  const visibleGroups = groupConversations
    .filter(matchesContact)
    .sort((a, b) => compareContactNames(a.peer.name, b.peer.name));
  const contactLetterGroups = groupContactsByInitial(
    visibleDirectContacts,
    (conversation) => conversation.peer.name,
  );
  /** 点右侧字母跳到对应分组；用 rect 差值算，避免嵌套滚动容器里 offsetTop 不可靠。 */
  const jumpToContactLetter = (letter: string) => {
    if (!contactsScroll) return;
    const target = contactsScroll.querySelector<HTMLElement>(
      `[data-letter="${letter}"]`,
    );
    if (!target) return;
    const delta =
      target.getBoundingClientRect().top -
      contactsScroll.getBoundingClientRect().top;
    contactsScroll.scrollTop = Math.max(0, contactsScroll.scrollTop + delta - 2);
  };

  /*
   * 右键 / 触屏长按会话行弹出的置顶菜单。文件传输助手永远第一、不参与置顶，
   * 所以那一行不绑菜单事件（见 renderConversationRow 的 menuEnabled）。
   */
  /** 手机左滑：把某一行的操作按钮滑出来（微信式）。 */
  const [swipedRow, setSwipedRow] = useState<{
    id: string;
    x: number;
    top: number;
    height: number;
  } | null>(null);
  const swipeStart = useRef<{ id: string; x: number; y: number } | null>(null);
  const [conversationMenu, setConversationMenu] = useState<{
    conversation: Conversation;
    x: number;
    y: number;
  } | null>(null);
  /**
   * 桌面底部快捷栏 / 收起窄条的容器。装「click 兜底」用（见 app/src/dockActivation.ts）：
   * Safari Web App 偶发丢 click 时，入口会整行「按下有反馈、抬手没反应」，
   * 兜底层负责在 click 没来时补一次，保证入口不会因为浏览器少发一个事件就全坏。
   */
  const dockRef = useRef<HTMLElement | null>(null);
  const railRef = useRef<HTMLDivElement | null>(null);
  const longPressTimer = useRef<number | null>(null);
  const longPressOrigin = useRef<{ x: number; y: number } | null>(null);
  const longPressPoint = useRef<{ x: number; y: number } | null>(null);
  const longPressFired = useRef(false);
  // 触屏长按后部分浏览器还会补一个 contextmenu，别让菜单位置因此跳走。
  const lastLongPressAt = useRef(0);
  // 长按弹出菜单后的 click 要拦掉；按会话 id 记，避免误伤其它行。
  const suppressedClick = useRef<{ id: string; until: number } | null>(null);

  const cancelLongPress = () => {
    if (longPressTimer.current != null) {
      window.clearTimeout(longPressTimer.current);
      longPressTimer.current = null;
    }
    longPressOrigin.current = null;
  };

  // 组件卸载时清掉未触发的计时器。
  useEffect(() => () => cancelLongPress(), []);

  /*
   * 桌面快捷栏 / 收起窄条的点击兜底（Safari Web App 会偶发丢 click，只挂 onClick
   * 的话一整行入口都会变成「点不进去」）。单栏两处都不渲染，切回双栏时重新挂。
   */
  useEffect(() => {
    const cleanups = [dockRef.current, railRef.current]
      .filter((node): node is HTMLElement => Boolean(node))
      .map((node) => installDockClickFallback(node));
    if (cleanups.length === 0) return;
    return () => {
      for (const cleanup of cleanups) cleanup();
    };
  }, [singlePane]);

  const openConversationMenu = (
    conversation: Conversation,
    x: number,
    y: number,
  ) => {
    cancelLongPress();
    setConversationMenu({ conversation, x, y });
  };

  const handleConversationContextMenu = (
    event: ReactMouseEvent<HTMLButtonElement>,
    conversation: Conversation,
  ) => {
    event.preventDefault();
    // 触屏长按已经弹过菜单：浏览器随后补发的 contextmenu 只拦掉，不重开。
    if (Date.now() - lastLongPressAt.current < 1000) return;
    openConversationMenu(conversation, event.clientX, event.clientY);
  };

  const handleConversationPointerDown = (
    event: ReactPointerEvent<HTMLButtonElement>,
    conversation: Conversation,
  ) => {
    // 鼠标交给右键菜单，只有触屏 / 手写笔走长按。
    if (event.pointerType !== "touch" && event.pointerType !== "pen") return;
    cancelLongPress();
    swipeStart.current = { id: conversation.id, x: event.clientX, y: event.clientY };
    longPressFired.current = false;
    longPressOrigin.current = { x: event.clientX, y: event.clientY };
    longPressPoint.current = { x: event.clientX, y: event.clientY };
    longPressTimer.current = window.setTimeout(() => {
      longPressTimer.current = null;
      const point = longPressPoint.current;
      if (!point) return;
      longPressFired.current = true;
      lastLongPressAt.current = Date.now();
      suppressedClick.current = {
        id: conversation.id,
        until: Date.now() + LONG_PRESS_CLICK_GUARD_MS,
      };
      openConversationMenu(conversation, point.x, point.y);
    }, LONG_PRESS_MS);
  };

  const handleConversationPointerMove = (
    event: ReactPointerEvent<HTMLButtonElement>,
  ) => {
    // 手机左滑：横向位移明显大于纵向时进入「滑出操作」状态（微信式）。
    const swipe = swipeStart.current;
    if (swipe && event.pointerType === "touch") {
      const dx = event.clientX - swipe.x;
      const dy = event.clientY - swipe.y;
      if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy) * 1.4) {
        cancelLongPress();
        const rect = event.currentTarget.getBoundingClientRect();
        setSwipedRow({
          id: swipe.id,
          x: Math.max(-84, Math.min(0, dx)),
          top: rect.top,
          height: rect.height,
        });
        return;
      }
    }
    const origin = longPressOrigin.current;
    if (!origin || longPressTimer.current == null) return;
    if (
      Math.hypot(event.clientX - origin.x, event.clientY - origin.y) >
      LONG_PRESS_MOVE_TOLERANCE
    ) {
      cancelLongPress();
    }
  };

  const handleConversationPointerUp = () => {
    cancelLongPress();
    swipeStart.current = null;
    setSwipedRow((previous) => {
      if (!previous) return previous;
      return previous.x <= -48
        ? { ...previous, x: -84 }
        : null;
    });
    // 按住超过 700ms 再松手时 click 会晚于长按触发，从松手时刻重新起算。
    if (!longPressFired.current || !suppressedClick.current) return;
    longPressFired.current = false;
    suppressedClick.current = {
      id: suppressedClick.current.id,
      until: Math.max(
        suppressedClick.current.until,
        Date.now() + LONG_PRESS_CLICK_GUARD_MS,
      ),
    };
  };

  /**
   * 会话列表的方向键导航（展开列表和折叠后的窄条共用）：
   * Tab / 点击先把焦点落到某一行，再用 ↑ / ↓ / Home / End 在会话之间移动
   * 焦点（不切换会话，回车才打开），避免误触。
   * 只处理「无修饰键」的方向键：⌥↑/⌥↓ 是全局切换会话，不能被列表再处理一遍。
   */
  const moveConversationFocus = (
    event: ReactKeyboardEvent<HTMLDivElement>,
    rowSelector: string,
  ) => {
    if (isComposingEvent(event.nativeEvent)) return;
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (!["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return;
    const rows = Array.from(
      event.currentTarget.querySelectorAll<HTMLButtonElement>(rowSelector),
    );
    if (rows.length === 0) return;
    // 边界也阻止默认滚动：焦点已经在第一 / 最后一行时，方向键不该滚走列表。
    event.preventDefault();
    const focused =
      document.activeElement instanceof HTMLElement
        ? document.activeElement.closest(
            ".conversation, .rail-conversation, .contact-row",
          )
        : null;
    const index = focused ? rows.indexOf(focused as HTMLButtonElement) : -1;
    let nextIndex = index;
    if (event.key === "ArrowDown") {
      nextIndex = index < 0 ? 0 : Math.min(rows.length - 1, index + 1);
    } else if (event.key === "ArrowUp") {
      nextIndex = index < 0 ? rows.length - 1 : Math.max(0, index - 1);
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = rows.length - 1;
    }
    if (nextIndex === index) return;
    rows[nextIndex]?.focus();
  };

  const handleConversationListKeyDown = (
    event: ReactKeyboardEvent<HTMLDivElement>,
  ) => {
    moveConversationFocus(event, ".conversation");
  };

  const handleRailListKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    moveConversationFocus(event, ".rail-conversation");
  };

  const handleContactsListKeyDown = (
    event: ReactKeyboardEvent<HTMLDivElement>,
  ) => {
    moveConversationFocus(event, ".contact-row");
  };

  /** 消息 / 联系人分段：← → 切换（ARIA tabs 的标准键盘行为），不抢 ⌘1 / ⌘2。 */
  const handleViewSwitchKeyDown = (
    event: ReactKeyboardEvent<HTMLDivElement>,
  ) => {
    if (
      !["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)
    ) {
      return;
    }
    event.preventDefault();
    const next: SidebarView =
      event.key === "ArrowLeft" || event.key === "Home"
        ? "messages"
        : "contacts";
    setView(next);
    window.requestAnimationFrame(() => {
      document
        .getElementById(
          next === "messages" ? "sidebar-tab-messages" : "sidebar-tab-contacts",
        )
        ?.focus();
    });
  };

  const handleConversationClick = (conversation: Conversation) => {
    if (swipedRow) setSwipedRow(null);
    const suppressed = suppressedClick.current;
    if (
      suppressed &&
      suppressed.id === conversation.id &&
      Date.now() < suppressed.until
    ) {
      return;
    }
    onSelect(conversation);
  };

  /** 完整列表里的一行会话；助手 / AI 助手复用同一套结构，只换头像与名称。 */
  const renderConversationRow = (conversation: Conversation) => {
    const isAssistant = conversation.kind === "assistant";
    const isAi = isAiUserConversation(conversation);
    const isActive =
      conversation.id === activeId && !momentsActive && !nearbyActive && !miniActive && !adminActive;
    const hasUnread = conversation.unreadCount > 0;
    const muted = isConversationMuted(conversation);
    // 关系模式 chip：图标和 title 都按当前这段关系的模式取；自建关系带快照。
    const relationshipDef = relationshipDefinitionOf(conversation.couple);
    // 文件传输助手永远第一、不参与置顶，所以不绑右键 / 长按菜单。
    const menuEnabled = !isAssistant;
    return (
      <button
        key={conversation.id}
        className={`conversation${isAssistant ? " assistant" : ""}${isAi ? " ai-user" : ""}${isActive ? " active" : ""}${conversation.pinned ? " pinned" : ""}`}
        style={
          swipedRow && swipedRow.id === conversation.id
            ? { transform: `translateX(${swipedRow.x}px)`, transition: "transform 120ms ease" }
            : undefined
        }
        onClick={() => handleConversationClick(conversation)}
        onContextMenu={
          menuEnabled
            ? (event) => handleConversationContextMenu(event, conversation)
            : undefined
        }
        onPointerDown={
          menuEnabled
            ? (event) => handleConversationPointerDown(event, conversation)
            : undefined
        }
        onPointerMove={menuEnabled ? handleConversationPointerMove : undefined}
        onPointerUp={menuEnabled ? handleConversationPointerUp : undefined}
        onPointerCancel={menuEnabled ? handleConversationPointerUp : undefined}
        data-testid={
          isAi
            ? "ai-user-conversation"
            : isAssistant
              ? "assistant-conversation"
              : undefined
        }
        data-pinned={conversation.pinned ? "true" : undefined}
      >
        {isAi ? (
          <AiAvatar size={48} />
        ) : isAssistant ? (
          <AssistantAvatar size={48} />
        ) : (
          <Avatar
            user={conversation.peer}
            size={48}
            online={online.has(conversation.peer.id)}
            ring={conversation.isPartner}
            // 心情统一放名字后面一个 emoji：头像下方的标签会溢出到下一行、压住头像。
            showMood={false}
            viewable
            focusable={false}
          />
        )}
        <span className="conversation-main">
          <span className="conversation-top">
            <span className="conversation-name">
              {conversation.kind === "group" && (
                <span className="group-chip" title="群聊">
                  <Icon name="users" size={9} />
                </span>
              )}
              {isAi
                ? conversation.peer.name || AI_ASSISTANT_NAME
                : isAssistant
                  ? FILE_TRANSFER_ASSISTANT_NAME
                  : conversation.peer.name}
              {!isAssistant && !isAi && (
                <ListMood mood={conversation.peer.mood} />
              )}
              {conversation.isPartner && (
                <span
                  className="couple-chip"
                  title={relationshipDef.chipLabel}
                  data-mode={conversation.couple.mode}
                  data-custom={conversation.couple.custom ? "true" : undefined}
                  style={
                    conversation.couple.custom
                      ? ({ "--chip-accent": relationshipDef.accent } as CSSProperties)
                      : undefined
                  }
                >
                  <Icon name={relationshipDef.icon} size={10} />
                </span>
              )}
              {conversation.pinned && (
                <span className="pin-chip" title="置顶会话" aria-label="置顶会话">
                  <Icon name="pin" size={9} />
                </span>
              )}
              {conversation.priority && (
                <span
                  className="priority-chip"
                  title="特别关心：免打扰也提醒"
                  aria-label="特别关心"
                >
                  <Icon name="star" size={9} />
                </span>
              )}
              {muted && (
                <span
                  className="mute-chip sidebar-mute"
                  title="消息免打扰"
                  aria-label="消息免打扰"
                >
                  <Icon name="bellOff" size={9} />
                </span>
              )}
            </span>
            <span className="conversation-time">
              {conversation.lastMessage
                ? formatTime(conversation.lastMessage.createdAt)
                : ""}
            </span>
          </span>
          <span className="conversation-bottom">
            <span className={`conversation-preview${hasUnread ? " unread" : ""}`}>
              {truncate(preview(conversation, me), 24)}
            </span>
            {hasUnread &&
              (muted ? (
                <span
                  className="unread-dot"
                  title={`${conversation.unreadCount} 条未读消息（免打扰）`}
                  aria-label={`${conversation.unreadCount} 条未读消息，免打扰`}
                />
              ) : (
                <span className="unread-badge">{conversation.unreadCount}</span>
              ))}
          </span>
        </span>
      </button>
    );
  };

  /**
   * 联系人视图的一行：只做「扫一眼、点开」，比会话行更紧凑（30px 头像 / 36px 行）。
   * 名字取的是备注名（服务端已经把 remark 合进 peer.name），和聊天里看到的一致。
   */
  const renderContactRow = (conversation: Conversation) => {
    const isActive =
      conversation.id === activeId && !momentsActive && !nearbyActive && !miniActive && !adminActive;
    const hasUnread = conversation.unreadCount > 0;
    const muted = isConversationMuted(conversation);
    const relationshipDef = relationshipDefinitionOf(conversation.couple);
    const name = conversation.peer.name;
    return (
      <button
        key={conversation.id}
        className={`contact-row${isActive ? " active" : ""}`}
        onClick={() => onSelect(conversation)}
        title={name}
        aria-label={[
          name,
          conversation.kind === "group" ? "群聊" : "",
          hasUnread ? `${conversation.unreadCount} 条未读` : "",
          muted ? "免打扰" : "",
          conversation.isPartner ? relationshipDef.chipLabel : "",
        ]
          .filter(Boolean)
          .join(" · ")}
      >
        <Avatar
          user={conversation.peer}
          size={30}
          online={online.has(conversation.peer.id)}
          ring={conversation.isPartner}
          showMood={false}
          focusable={false}
        />
        <span className="contact-row-main">
          {conversation.kind === "group" ? (
            <span className="group-chip" title="群聊">
              <Icon name="users" size={9} />
            </span>
          ) : null}
          <span className="contact-row-name">{name}</span>
          {conversation.pinned ? (
            <span className="pin-chip contact-row-pin" title="置顶会话">
              <Icon name="pin" size={9} />
            </span>
          ) : null}
          {conversation.isPartner ? (
            <span
              className="contact-row-partner"
              title={relationshipDef.chipLabel}
              aria-hidden="true"
            >
              <Icon name={relationshipDef.icon} size={10} />
            </span>
          ) : null}
        </span>
        {hasUnread
          ? muted
            ? <span className="unread-dot" aria-hidden="true" />
            : (
              <span className="unread-badge">
                {conversation.unreadCount > 99 ? "99+" : conversation.unreadCount}
              </span>
            )
          : null}
      </button>
    );
  };

  /** 窄条模式的一个头像按钮；助手 / AI 助手同样固定在最上面，且不带在线绿点。 */
  const renderRailRow = (conversation: Conversation) => {
    const isAssistant = conversation.kind === "assistant";
    const isAi = isAiUserConversation(conversation);
    const isActive =
      conversation.id === activeId && !momentsActive && !nearbyActive && !miniActive && !adminActive;
    const hasUnread = conversation.unreadCount > 0;
    const muted = isConversationMuted(conversation);
    const relationshipDef = relationshipDefinitionOf(conversation.couple);
    const title = isAi
      ? conversation.peer.name || AI_ASSISTANT_NAME
      : isAssistant
        ? FILE_TRANSFER_ASSISTANT_NAME
        : [
            conversation.peer.name,
            hasUnread ? `${conversation.unreadCount} 条未读` : "",
            muted && hasUnread ? "免打扰" : "",
            conversation.isPartner ? relationshipDef.chipLabel : "",
          ]
            .filter(Boolean)
            .join(" · ");
    return (
      <button
        key={conversation.id}
        className={`rail-conversation${isAssistant ? " assistant" : ""}${isAi ? " ai-user" : ""}${isActive ? " active" : ""}`}
        onClick={() => onSelect(conversation)}
        aria-label={title}
        title={title}
      >
        {isAi ? (
          <AiAvatar size={42} />
        ) : isAssistant ? (
          <AssistantAvatar size={42} />
        ) : (
          <Avatar
            user={conversation.peer}
            size={42}
            online={online.has(conversation.peer.id)}
            ring={conversation.isPartner}
            showMood={false}
            // 窄条里整行就是头像：点行应该是「打开会话」而不是「看头像大图」，
            // 否则窄条里的会话永远点不开（完整列表里点头像看大图的入口保持不变）。
            focusable={false}
          />
        )}
        {hasUnread &&
          (muted ? (
            <span className="rail-unread muted" aria-hidden="true" />
          ) : (
            <span className="rail-unread" aria-hidden="true">
              {conversation.unreadCount > 99 ? "99+" : conversation.unreadCount}
            </span>
          ))}
      </button>
    );
  };

  return (
    <aside className={`sidebar${collapsed ? " collapsed" : ""}`} data-tab={activeTab}>
      <div className="sidebar-full" aria-hidden={collapsed || undefined}>
        <header className="sidebar-head">
          <div className="brand-lockup small">
            <span className="brand-mark" aria-hidden="true">
              <i />
              <i />
            </span>
            <span className="brand-name">Paopao</span>
          </div>
          <div className="sidebar-head-tools">
            <div className={`connection${wsStatus === "open" ? " ok" : ""}`}>
              <i />
              {wsStatus === "open" ? "已连接" : wsStatus === "connecting" ? "连接中" : "离线"}
            </div>
            <button
              className="icon-btn sidebar-toggle-btn"
              onClick={onToggleCollapsed}
              aria-label="收起会话列表"
              title={COLLAPSE_HINT}
            >
              <Icon name="panelLeft" size={17} />
            </button>
          </div>
        </header>

        {/*
          单栏时三个页面共用同一块高度，只显示当前标签页（CSS 控制 display），
          这样从「发现」切回「消息」时会话列表的滚动位置还在。
        */}
        <div className="sidebar-pages" data-active={activeTab}>
          <section
            className="sidebar-page"
            data-page="messages"
            aria-hidden={activeTab !== "messages" || undefined}
          >
            <div className="sidebar-title-row">
              {singlePane ? (
                activeView === "contacts" ? (
                  <div className="sidebar-mobile-title">
                    <div>
                      <span className="eyebrow">CONTACTS</span>
                      <h2>
                        联系人
                        <span className="sidebar-unread-total">
                          {directConversations.length} 位好友
                        </span>
                      </h2>
                    </div>
                    <button
                      type="button"
                      className="ghost-btn compact"
                      data-testid="mobile-back-messages"
                      onClick={() => setView("messages")}
                    >
                      消息
                    </button>
                  </div>
                ) : (
                  <div className="sidebar-mobile-title">
                    <div>
                      <span className="eyebrow">MESSAGES</span>
                      <h2>
                        消息
                        {unreadTotal > 0 && (
                          <span className="sidebar-unread-total">{unreadTotal} 条未读</span>
                        )}
                      </h2>
                    </div>
                    <div className="sidebar-mobile-title-actions">
                      {me.isAdmin ? (
                        <button
                          type="button"
                          className={`icon-btn admin-home-btn${adminActive ? " active" : ""}`}
                          onClick={onOpenModeration}
                          aria-label={
                            moderationCount > 0
                              ? `打开审核工作台，有 ${moderationCount} 项待处理`
                              : "打开审核工作台"
                          }
                          title="审核工作台"
                        >
                          <Icon name="shield" size={15} />
                          {moderationCount > 0 ? (
                            <span className="admin-home-dot" aria-hidden="true">
                              {moderationCount > 9 ? "9+" : moderationCount}
                            </span>
                          ) : null}
                        </button>
                      ) : null}
                      <button
                        type="button"
                        className="ghost-btn compact"
                        data-testid="mobile-contacts-entry"
                        onClick={() => setView("contacts")}
                        aria-label="打开联系人列表"
                      >
                        <Icon name="users" size={14} />
                        联系人
                      </button>
                    </div>
                  </div>
                )
              ) : (
                <>
                  <div
                    className="sidebar-view-switch"
                    role="tablist"
                    aria-label="左栏视图"
                    onKeyDown={handleViewSwitchKeyDown}
                  >
                    <button
                      type="button"
                      role="tab"
                      id="sidebar-tab-messages"
                      aria-selected={activeView === "messages"}
                      aria-controls="sidebar-panel"
                      tabIndex={activeView === "messages" ? 0 : -1}
                      className={`sidebar-view-tab${
                        activeView === "messages" ? " active" : ""
                      }`}
                      onClick={() => setView("messages")}
                    >
                      消息
                      {unreadTotal > 0 && (
                        <span className="sidebar-view-count">
                          {unreadTotal > 99 ? "99+" : unreadTotal}
                        </span>
                      )}
                    </button>
                    <button
                      type="button"
                      role="tab"
                      id="sidebar-tab-contacts"
                      aria-selected={activeView === "contacts"}
                      aria-controls="sidebar-panel"
                      tabIndex={activeView === "contacts" ? 0 : -1}
                      className={`sidebar-view-tab${
                        activeView === "contacts" ? " active" : ""
                      }`}
                      onClick={() => setView("contacts")}
                    >
                      联系人
                    </button>
                  </div>
                  {activeView === "messages" && unreadTotal > 0 ? (
                    <button
                      type="button"
                      className={`sidebar-unread-filter${unreadOnly ? " active" : ""}`}
                      aria-pressed={unreadOnly}
                      title={unreadOnly ? "显示全部会话" : "只看未读会话"}
                      onClick={() => setUnreadOnly((value) => !value)}
                    >
                      {unreadOnly ? "全部" : `未读 ${unreadTotal}`}
                    </button>
                  ) : activeView === "contacts" ? (
                    <span className="sidebar-contact-total">
                      {directConversations.length} 位
                    </span>
                  ) : null}
                </>
              )}
              <div className="sidebar-head-actions">
                <button
                  className={`icon-btn soft reminder-bell${reminderCount > 0 ? " has" : ""}`}
                  onClick={onOpenReminders}
                  aria-label={
                    reminderCount > 0
                      ? `打开提醒中心，有 ${reminderCount} 条未读`
                      : "打开提醒中心"
                  }
                  title={
                    reminderCount > 0
                      ? `提醒中心 · ${reminderCount} 条未读`
                      : "提醒中心"
                  }
                >
                  <Icon name="bell" size={19} />
                  {reminderCount > 0 && (
                    <span className="reminder-bell-badge">
                      {reminderCount > 99 ? "99+" : reminderCount}
                    </span>
                  )}
                </button>
                <button
                  className="icon-btn soft"
                  onClick={onCreateGroup}
                  aria-label="发起群聊"
                  title="发起群聊"
                >
                  <Icon name="users" size={19} />
                </button>
                <button className="icon-btn soft" onClick={onAdd} aria-label="添加好友" title="添加好友">
                  <Icon name="plus" size={19} />
                </button>
                <button
                  className="icon-btn soft shortcut-help-toggle"
                  onClick={onOpenShortcuts}
                  aria-label="键盘快捷键"
                  title={`键盘快捷键（${formatCombo("mod+/")}）`}
                >
                  <span aria-hidden="true">?</span>
                </button>
              </div>
            </div>

            {activeView === "contacts" ? (
              <label className="search-box contact-search">
                <Icon name="search" size={17} />
                <input
                  value={contactQuery}
                  onChange={(event) => setContactQuery(event.target.value)}
                  placeholder="搜索联系人（可输拼音首字母）"
                  aria-label="搜索联系人"
                  enterKeyHint="search"
                />
                {contactQuery ? (
                  <button
                    type="button"
                    className="contact-search-clear"
                    onClick={() => setContactQuery("")}
                    aria-label="清空联系人搜索"
                  >
                    <Icon name="close" size={14} />
                  </button>
                ) : null}
              </label>
            ) : (
              <button
                className="search-box"
                onClick={onOpenSearch}
                aria-label={`搜索会话、好友、聊天记录或功能（${formatCombo("mod+k")}）`}
                title="搜索会话、好友、聊天记录或功能"
              >
                <Icon name="search" size={17} />
                <span>搜索会话、好友或功能</span>
                <kbd>{formatCombo("mod+k")}</kbd>
              </button>
            )}

            {activeView === "contacts" ? (
              <div
                className="contacts-pane"
                id="sidebar-panel"
                role="tabpanel"
                aria-labelledby="sidebar-tab-contacts"
              >
                <div
                  className="contacts-list"
                  ref={setContactsScroll}
                  onKeyDown={handleContactsListKeyDown}
                >
                  {visibleDirectContacts.length === 0 &&
                  visibleGroups.length === 0 ? (
                    <div className="empty-list">
                      {contactNeedle ? (
                        <>
                          <span className="empty-orb">
                            <Icon name="search" size={22} />
                          </span>
                          <p>没有找到「{contactQuery.trim()}」</p>
                          <small>试试姓名里的字，或拼音首字母（如 xxz）。</small>
                          <button
                            className="ghost-btn"
                            onClick={() => setContactQuery("")}
                          >
                            清空搜索
                          </button>
                        </>
                      ) : (
                        <>
                          <span className="empty-orb">
                            <Icon name="spark" size={22} />
                          </span>
                          <p>还没有联系人</p>
                          <small>点右上角的加号，按手机号添加好友。</small>
                          <button className="ghost-btn" onClick={onAdd}>
                            <Icon name="userPlus" size={16} />
                            添加好友
                          </button>
                        </>
                      )}
                    </div>
                  ) : null}

                  {contactLetterGroups.map((group) => (
                    <section
                      className="contact-group"
                      data-letter={group.letter}
                      key={group.letter}
                    >
                      <div className="contact-letter-head">{group.letter}</div>
                      {group.items.map((conversation) =>
                        renderContactRow(conversation),
                      )}
                    </section>
                  ))}

                  {visibleGroups.length > 0 ? (
                    <section className="contact-group" data-letter="群聊" key="groups">
                      <div className="contact-letter-head">群聊</div>
                      {visibleGroups.map((conversation) =>
                        renderContactRow(conversation),
                      )}
                    </section>
                  ) : null}
                </div>

                {!contactNeedle && contactLetterGroups.length >= 6 ? (
                  <div
                    className="contact-index"
                    role="group"
                    aria-label="按首字母跳转"
                  >
                    {contactLetterGroups.map((group) => (
                      <button
                        key={group.letter}
                        type="button"
                        className="contact-index-key"
                        onClick={() => jumpToContactLetter(group.letter)}
                        aria-label={`跳到 ${group.letter} 组`}
                      >
                        {group.letter}
                      </button>
                    ))}
                    {visibleGroups.length > 0 ? (
                      <button
                        type="button"
                        className="contact-index-key"
                        onClick={() => jumpToContactLetter("群聊")}
                        aria-label="跳到群聊"
                      >
                        群
                      </button>
                    ) : null}
                  </div>
                ) : null}
              </div>
            ) : (
              <div
                className="conversation-list"
                id="sidebar-panel"
                role="tabpanel"
                aria-labelledby={singlePane ? undefined : "sidebar-tab-messages"}
                onKeyDown={handleConversationListKeyDown}
              >
                {!hasCoupleRelationship && !inviteDismissed && onOpenInvite ? (
                  <div className="invite-partner-card">
                    <button
                      type="button"
                      className="invite-partner-main"
                      onClick={onOpenInvite}
                      aria-label="邀请另一半，开启只属于你们两个人的空间"
                    >
                      <span className="invite-partner-icon">
                        <Icon name="heartFilled" size={15} />
                      </span>
                      <span className="invite-partner-copy">
                        <b>只属于你们两个人的空间</b>
                        <span className="invite-partner-meta">
                          <span className="invite-partner-benefit">双方 +15</span>
                          <span className="invite-partner-progress">还差 1 人</span>
                        </span>
                      </span>
                      <span className="invite-partner-cta">邀请</span>
                    </button>
                    <button
                      type="button"
                      className="invite-partner-close"
                      aria-label="关闭邀请卡片"
                      title="关闭，不再显示"
                      onClick={() => {
                        setInviteDismissed(true);
                        try {
                          window.localStorage.setItem(inviteDismissKey, "1");
                        } catch {
                          /* 隐私模式下存不了，本次会话先收起 */
                        }
                      }}
                    >
                      <Icon name="close" size={13} />
                    </button>
                  </div>
                ) : null}

                {otherConversations.length === 0 && (
                  <div className="empty-list">
                    <span className="empty-orb">
                      <Icon name="spark" size={22} />
                    </span>
                    <p>还没有好友会话</p>
                    <small>添加一个朋友，开始第一段对话；文件传输助手在最上面。</small>
                    <button className="ghost-btn" onClick={onAdd}>
                      <Icon name="userPlus" size={16} />
                      添加好友
                    </button>
                  </div>
                )}

                {/* AI 助手固定行在文件传输助手之上；AI 不可用时整行消失。 */}
                {aiConversation
                  ? renderConversationRow(aiConversation)
                  : null}
                {assistantConversation
                  ? renderConversationRow(assistantConversation)
                  : null}

                {!singlePane && unreadOnly ? (
                  <>
                    <div className="list-section-label">
                      <span>未读</span>
                      <span className="list-section-count">
                        {unreadConversations.length}
                      </span>
                    </div>
                    {unreadConversations.map((conversation) =>
                      renderConversationRow(conversation),
                    )}
                    {unreadConversations.length === 0 ? (
                      <div className="empty-list compact">
                        <p>没有未读消息</p>
                        <small>所有会话都已经看过了。</small>
                        <button
                          className="ghost-btn"
                          onClick={() => setUnreadOnly(false)}
                        >
                          看全部会话
                        </button>
                      </div>
                    ) : null}
                  </>
                ) : (
                  <>
                    {!singlePane && pinnedConversations.length > 0 ? (
                      <>
                        <div className="list-section-label">
                          <span>置顶</span>
                          <span className="list-section-count">
                            {pinnedConversations.length}
                          </span>
                        </div>
                        {pinnedConversations.map((conversation) =>
                          renderConversationRow(conversation),
                        )}
                        <div className="list-section-divider" role="presentation" />
                        {recentConversations.map((conversation) =>
                          renderConversationRow(conversation),
                        )}
                      </>
                    ) : (
                      otherConversations.map((conversation) =>
                        renderConversationRow(conversation),
                      )
                    )}
                  </>
                )}
              </div>
            )}

          </section>

          {singlePane && (
            <>
              <section
                className="sidebar-page"
                data-page="discover"
                aria-hidden={activeTab !== "discover" || undefined}
              >
                <div className="sidebar-title-row">
                  <div>
                    <h2>发现</h2>
                  </div>
                </div>
                <div className="discover-scroll">
                  {/* 朋友圈：最近两条动态预览，点卡片进朋友圈 */}
                  <section className="discover-card">
                    <button
                      className="discover-link discover-card-head"
                      onClick={onOpenMoments}
                      aria-label="打开朋友圈"
                    >
                      <span className="discover-icon">
                        <Icon name="compass" size={18} />
                      </span>
                      <span className="discover-card-text">
                        <b className="discover-card-title">朋友圈</b>
                        <small
                          className={`discover-card-sub${
                            momentsUnseen > 0 ? " has-new" : ""
                          }`}
                        >
                          {momentsUnseen > 0
                            ? `${momentsUnseen} 条新动态`
                            : "朋友们的近况"}
                        </small>
                      </span>
                      <Icon name="chevronRight" size={15} className="discover-arrow" />
                    </button>

                    {momentsLoading && recentMoments.length === 0 ? (
                      <div className="discover-skeleton" aria-hidden="true">
                        {[0, 1].map((row) => (
                          <span className="discover-skeleton-row" key={row}>
                            <i className="discover-skeleton-avatar" />
                            <span className="discover-skeleton-lines">
                              <i />
                              <i />
                            </span>
                          </span>
                        ))}
                      </div>
                    ) : recentMoments.length > 0 ? (
                      <div className="discover-moments">
                        {recentMoments.slice(0, 3).map((moment) => (
                          <button
                            key={moment.id}
                            className="discover-moment"
                            onClick={onOpenMoments}
                          >
                            <Avatar user={moment.author} size={32} showMood={false} />
                            <span className="discover-moment-main">
                              <span className="discover-moment-meta">
                                <b>{moment.author.name}</b>
                                <i>{formatRelative(moment.createdAt)}</i>
                              </span>
                              <span className="discover-moment-text">
                                {momentPreviewText(moment)}
                              </span>
                            </span>
                            {moment.media.length > 0 ? (
                              <MomentMediaThumbs moment={moment} size={42} limit={1} />
                            ) : null}
                          </button>
                        ))}
                      </div>
                    ) : (
                      <button className="discover-empty" onClick={onOpenMoments}>
                        朋友们还没有发新动态，去朋友圈看看
                        <Icon name="chevronRight" size={13} />
                      </button>
                    )}
                  </section>

                  {/* 附近的人 + 关系空间 */}
                  <div className="discover-tiles">
                    <button
                      className="discover-tile nearby"
                      onClick={onOpenNearby}
                      aria-label="打开附近的人"
                    >
                      <span className="discover-tile-icon">
                        <Icon name="mapPin" size={20} />
                      </span>
                      <span className="discover-tile-title">附近的人</span>
                      <span className="discover-tile-sub">开启定位，看看谁在附近</span>
                    </button>
                    <button
                      className="discover-tile anon"
                      onClick={onOpenAnonymous}
                      aria-label="打开匿名留言墙"
                    >
                      <span className="discover-tile-icon">
                        <Icon name="shield" size={20} />
                      </span>
                      <span className="discover-tile-title">匿名留言墙</span>
                      <span className="discover-tile-sub">飘屏留言，等一个回声</span>
                    </button>
                    <button
                      className={`discover-tile couple${relationships.length > 0 ? " bound" : ""}`}
                      onClick={onOpenCouple}
                      aria-label="打开关系空间"
                      data-mode={primaryRelationship?.mode}
                    >
                      <span className="discover-tile-icon">
                        <Icon
                          name={primaryRelationshipDef ? primaryRelationshipDef.icon : "heart"}
                          size={20}
                        />
                      </span>
                      {primaryRelationship && primaryRelationshipDef ? (
                        <>
                          <span className="discover-tile-title">
                            {relationships.length === 1
                              ? `${primaryRelationshipDef.shortLabel}空间`
                              : `${relationships.length} 段关系`}
                          </span>
                          <span className="discover-tile-sub">
                            {relationshipPartners}
                          </span>
                        </>
                      ) : (
                        <>
                          <span className="discover-tile-title">关系空间</span>
                          <span className="discover-tile-sub">
                            {RELATIONSHIP_MODES.map((def) => def.shortLabel).join(" / ")}
                          </span>
                        </>
                      )}
                    </button>
                    {/* 恋爱空间：情侣专属，但入口始终显示（没有情侣关系也能进锁定页）。 */}
                    <button
                      className="discover-tile love"
                      onClick={onOpenLoveSpace}
                      aria-label="打开恋爱空间"
                      data-testid="love-discover-tile"
                    >
                      <span className="discover-tile-icon">
                        <Icon name="heartFilled" size={20} />
                      </span>
                      <span className="discover-tile-text">
                        <span className="discover-tile-title">恋爱空间</span>
                        <span className="discover-tile-sub">
                          恋爱报告 · 默契测试 · 纪念日海报 · 异地恋打卡
                        </span>
                      </span>
                    </button>
                  </div>

                  {/* 玩一玩：小程序游戏封面墙 */}
                  <section className="discover-card discover-games">
                    <button
                      className="discover-card-head"
                      onClick={onOpenMiniApps}
                      aria-label="打开小程序"
                    >
                      <span className="discover-icon mini">
                        <Icon name="gamepad" size={18} />
                      </span>
                      <span className="discover-card-text">
                        <b className="discover-card-title">玩一玩</b>
                        <small className="discover-card-sub">
                          小程序 · {MINI_GAMES.length} 款小游戏
                        </small>
                      </span>
                      <span className="discover-games-all">
                        全部
                        <Icon name="chevronRight" size={13} />
                      </span>
                    </button>
                    <div className="discover-games-grid">
                      {DISCOVER_GAMES.map((game) => (
                        <button
                          key={game.id}
                          className="discover-game"
                          onClick={onOpenMiniApps}
                          aria-label={`打开小程序：${game.name}`}
                        >
                          <MiniGameCover game={game} size="mini" />
                          <span className="discover-game-name">{game.name}</span>
                        </button>
                      ))}
                    </div>
                  </section>

                  {me.isAdmin ? (
                    <button
                      className={`discover-admin${adminActive ? " active" : ""}`}
                      onClick={onOpenModeration}
                      aria-label={
                        moderationCount > 0
                          ? `打开审核工作台，有 ${moderationCount} 项待处理`
                          : "打开审核工作台"
                      }
                    >
                      <span className="discover-icon admin">
                        <Icon name="shield" size={18} />
                      </span>
                      <span className="discover-card-text">
                        <b className="discover-card-title">审核工作台</b>
                        <small className="discover-card-sub">待审核、举报、用户与亲密度</small>
                      </span>
                      {moderationCount > 0 ? (
                        <span className="discover-badge">
                          {moderationCount > 99 ? "99+" : moderationCount}
                        </span>
                      ) : null}
                      <Icon name="chevronRight" size={15} className="discover-arrow" />
                    </button>
                  ) : null}
                </div>
              </section>

              <section
                className="sidebar-page"
                data-page="me"
                aria-hidden={activeTab !== "me" || undefined}
              >
                <div className="sidebar-title-row">
                  <div>
                    <h2>我</h2>
                  </div>
                </div>
                <div className="sidebar-page-scroll me-page">
                  {/* 资料卡：和发现页的卡片同一套圆角 / 描边 / 渐变 */}
                  <button
                    className="me-button me-hero"
                    onClick={onSettings}
                    aria-label="打开账号与设置"
                  >
                    <Avatar user={me} size={64} online />
                    <span className="me-hero-body">
                      <b className="me-hero-name">{me.name}</b>
                      <small className="me-hero-bio">
                        {me.bio || "在泡泡，和重要的人慢慢聊"}
                      </small>
                      <span className="me-hero-meta">
                        {friendCount} 位好友 · {groupCount} 个群聊
                        {relationships.length > 0
                          ? ` · ${relationships.length} 段关系`
                          : ""}
                      </span>
                    </span>
                    <Icon name="chevronRight" size={16} />
                  </button>

                  {/* 金币中心入口：余额 + 币名；和资料卡 / 功能卡同一套卡片。 */}
                  <button
                    type="button"
                    className="coin-me-card"
                    data-testid={singlePane ? "coin-balance" : undefined}
                    onClick={onOpenCoinCenter}
                    aria-label={`金币中心：${coinPillText(coinBalance)} ${coinName}`}
                  >
                    <span className="coin-me-icon" aria-hidden="true">
                      🫧
                    </span>
                    <span className="coin-me-main">
                      <b>
                        <span className="coin-me-value">{coinPillText(coinBalance)}</span>
                        <span className="coin-me-name">{coinName}</span>
                      </b>
                      <small>聊天、分享、玩一局都能赚 · 点开看任务和明细</small>
                    </span>
                    <Icon name="chevronRight" size={16} />
                  </button>

                  {/* 收藏页入口（D-08）：消息菜单「收藏」之后，在这里回看 / 跳回原消息。 */}
                  <div className="sidebar-menu" role="group" aria-label="收藏">
                    <button
                      type="button"
                      className="menu-row"
                      data-testid="favorites-entry"
                      onClick={onOpenFavorites}
                      aria-label="打开收藏，收藏的消息都在这里"
                    >
                      <span className="menu-icon">
                        <Icon name="star" size={18} />
                      </span>
                      <span className="menu-text">
                        <b>收藏</b>
                        <small>收藏的消息都在这里</small>
                      </span>
                      <Icon name="chevronRight" size={15} className="discover-arrow" />
                    </button>
                  </div>

                  {/* 两张功能卡：今天的心情 / 提醒中心 */}
                  <div className="me-tiles">
                    <button
                      className={`mood-entry me-tile mood${myMood ? " active" : ""}`}
                      onClick={onOpenMood}
                      aria-label={
                        myMood ? `今天的心情：${myMood.label}，点击更换` : "设置今天的心情"
                      }
                    >
                      <span className="me-tile-icon" aria-hidden="true">
                        {myMood ? myMood.emoji : "🫧"}
                      </span>
                      <span className="me-tile-title">
                        {myMood ? "今天的心情" : "记录今天的心情"}
                      </span>
                      <span className="me-tile-sub">
                        {myMood
                          ? `${myMood.label} · ${formatClock(myMood.expiresAt)} 消失`
                          : "让朋友知道你此刻的状态"}
                      </span>
                    </button>

                    <button
                      className="me-tile reminder"
                      onClick={onOpenReminders}
                      aria-label={
                        reminderCount > 0
                          ? `打开提醒中心，有 ${reminderCount} 条未读`
                          : "打开提醒中心"
                      }
                    >
                      <span className="me-tile-icon">
                        <Icon name="bell" size={20} />
                        {reminderCount > 0 && (
                          <span className="me-tile-badge">
                            {reminderCount > 99 ? "99+" : reminderCount}
                          </span>
                        )}
                      </span>
                      <span className="me-tile-title">提醒中心</span>
                      <span className="me-tile-sub">
                        {reminderCount > 0
                          ? `${reminderCount} 条未读`
                          : "公告、纪念日和特别关心"}
                      </span>
                    </button>
                  </div>

                  {/* 好友心情：谁记录了心情、谁需要一句关心；点开是一键关心面板。 */}
                  <button
                    className={`friends-mood-entry me-wide-card${
                      careCount > 0 ? " has-care" : ""
                    }`}
                    data-testid="friends-mood-entry"
                    onClick={onOpenFriendsMood}
                    aria-label={
                      friendsWithMood.length > 0
                        ? `打开好友心情：${friendsWithMood.length} 位好友记录了心情，${careCount} 位需要关心`
                        : "打开好友心情：看看好友此刻的状态"
                    }
                  >
                    <span className="me-tile-icon friends-mood-tile-icon" aria-hidden="true">
                      🫂
                      {careCount > 0 && (
                        <span className="me-tile-badge">
                          {careCount > 99 ? "99+" : careCount}
                        </span>
                      )}
                    </span>
                    <span className="me-tile-title">好友心情</span>
                    <span className="me-tile-sub">
                      {friendsWithMood.length > 0
                        ? `${friendsWithMood.length} 位好友记录了心情 · ${careCount} 位需要关心`
                        : "看看好友此刻的状态"}
                    </span>
                  </button>

                  {/* 最近常聊：直接从「我」回到最近的聊天 */}
                  {recentPeers.length > 0 && (
                    <section className="discover-card me-recent">
                      <button
                        className="discover-card-head"
                        onClick={() => selectMobileTab("messages")}
                        aria-label="回到消息列表"
                      >
                        <span className="discover-icon">
                          <Icon name="message" size={18} />
                        </span>
                        <span className="discover-card-text">
                          <b className="discover-card-title">最近常聊</b>
                          <small className="discover-card-sub">点一下直接回到聊天</small>
                        </span>
                        <span className="discover-games-all">
                          全部
                          <Icon name="chevronRight" size={13} />
                        </span>
                      </button>
                      <div className="me-recent-row">
                        {recentPeers.map((conversation) => (
                          <button
                            key={conversation.id}
                            className="me-recent-peer"
                            onClick={() => onSelect(conversation)}
                            aria-label={`打开与${conversation.peer.name}的聊天`}
                          >
                            <Avatar
                              user={conversation.peer}
                              size={44}
                              online={online.has(conversation.peer.id)}
                              ring={conversation.isPartner}
                              showMood={false}
                            />
                            <span className="me-recent-name">
                              {conversation.peer.name}
                            </span>
                          </button>
                        ))}
                      </div>
                    </section>
                  )}

                  {/* 账号列表：和「发现」页的分组卡片同一套样式 */}
                  <div className="sidebar-menu" role="group" aria-label="账号">
                    <button
                      className="menu-row"
                      onClick={onSettings}
                      aria-label="打开账号与设置"
                    >
                      <span className="menu-icon settings">
                        <Icon name="settings" size={18} />
                      </span>
                      <span className="menu-text">
                        <b>账号与设置</b>
                        <small>头像、密码、外观与通知</small>
                      </span>
                      <Icon name="chevronRight" size={15} className="discover-arrow" />
                    </button>

                    {assistantConversation ? (
                      <button
                        className="menu-row"
                        onClick={() => onSelect(assistantConversation)}
                        aria-label="打开文件传输助手"
                      >
                        <span className="menu-icon assistant">
                          <Icon name="file" size={18} />
                        </span>
                        <span className="menu-text">
                          <b>文件传输助手</b>
                          <small>给自己发文件，换设备继续下载</small>
                        </span>
                        <Icon name="chevronRight" size={15} className="discover-arrow" />
                      </button>
                    ) : null}

                    {relationships.length > 0 ? (
                      <button
                        className="menu-row"
                        onClick={onOpenCouple}
                        aria-label="打开关系空间"
                      >
                        <span className="menu-icon relationship">
                          <Icon
                            name={primaryRelationshipDef ? primaryRelationshipDef.icon : "heart"}
                            size={18}
                          />
                        </span>
                        <span className="menu-text">
                          <b>关系空间</b>
                          <small>{relationshipPartners}</small>
                        </span>
                        <Icon name="chevronRight" size={15} className="discover-arrow" />
                      </button>
                    ) : null}

                    {me.isAdmin ? (
                      <button
                        className={`menu-row${adminActive ? " active" : ""}`}
                        onClick={onOpenModeration}
                        aria-label="打开审核工作台"
                      >
                        <span className="menu-icon admin">
                          <Icon name="shield" size={18} />
                        </span>
                        <span className="menu-text">
                          <b>审核工作台</b>
                          <small>待审核、举报、用户与亲密度</small>
                        </span>
                        {moderationCount > 0 ? (
                          <span className="discover-badge">
                            {moderationCount > 99 ? "99+" : moderationCount}
                          </span>
                        ) : null}
                        <Icon name="chevronRight" size={15} className="discover-arrow" />
                      </button>
                    ) : null}
                  </div>

                  {/* 手机端顶部品牌栏让位给会话列表，连接状态挪到「我」的底部。 */}
                  <p className={`me-connection${wsStatus === "open" ? " ok" : ""}`}>
                    <i aria-hidden="true" />
                    {wsStatus === "open"
                      ? "已连接，消息实时同步"
                      : wsStatus === "connecting"
                        ? "正在连接…"
                        : "离线，恢复后自动同步"}
                  </p>
                </div>
              </section>
            </>
          )}
        </div>

        {/* 侧栏底部金币胶囊：余额 + 币名，点开金币中心；窄轨 / 手机「我」页各有入口。 */}
        {!singlePane && (
          <button
            type="button"
            className="coin-pill sidebar-coin"
            data-testid={collapsed ? undefined : "coin-balance"}
            onClick={onOpenCoinCenter}
            aria-label={`金币中心：${coinPillText(coinBalance)} ${coinName}`}
            title={`${coinName} · 打开金币中心`}
          >
            <span className="coin-pill-icon" aria-hidden="true">
              🫧
            </span>
            <span className="coin-pill-main">
              <b className="coin-pill-value">{coinPillText(coinBalance)}</b>
              <span className="coin-pill-name">{coinName}</span>
            </span>
            <Icon name="chevronRight" size={14} className="coin-pill-arrow" />
          </button>
        )}

        {/*
          桌面双栏：底部快捷栏。
          原来朋友圈 / 附近的人 / 小程序 / 心情 / 我 竖排在会话列表下面，1440×900
          的窗口里要占掉约 253px（差不多 4 个会话的高度）。现在收成一条图标栏，
          入口仍然一点直达；手机单栏是另一套「消息 / 发现 / 我」标签栏。
          .sidebar-foot 类保留（有回归脚本按 .sidebar-foot .me-button 点设置）。
        */}
        {!singlePane && (
          /*
           * 2026-11-12 重构：原来 6~8 个入口挤在一行 45px 的格子里，4 个汉字的标签
           * 互相撞在一起（用户截图反馈「太拥挤、好丑」）。现在按 2 行等宽网格排：
           * 正常账号 7 个入口（2026-11-13「恋爱」入口恢复显示后）→ 4 列 × 2 行；
           * 审核员多「审核中心」→ 8 个 → 4 列 × 2 行（第二行补满）。
           * 列数写成行内自定义属性，几何全部交给 dock.css。
           */
          <footer
            className="sidebar-foot sidebar-dock"
            ref={dockRef}
            style={{ "--dock-cols": 4 } as CSSProperties}
          >
            <button
              className={`discover-link dock-item tone-moments${momentsActive ? " active" : ""}`}
              onClick={onOpenMoments}
              aria-label="打开朋友圈"
              title={
                momentsUnseen > 0 ? `朋友圈 · ${momentsUnseen} 条新动态` : "朋友圈"
              }
            >
              <span className="discover-icon">
                <Icon name="compass" size={17} />
              </span>
              <span className="discover-label">朋友圈</span>
              {momentsUnseen > 0 && (
                <span className="discover-badge" title={`${momentsUnseen} 条新动态`}>
                  {momentsUnseen > 99 ? "99+" : momentsUnseen}
                </span>
              )}
            </button>
            <button
              className={`discover-link dock-item tone-nearby${nearbyActive ? " active" : ""}`}
              onClick={onOpenNearby}
              aria-label="打开附近的人"
              title="附近的人"
            >
              <span className="discover-icon nearby">
                <Icon name="mapPin" size={17} />
              </span>
              <span className="discover-label">附近的人</span>
            </button>
            <button
              className="discover-link dock-item tone-nearby"
              onClick={onOpenAnonymous}
              aria-label="打开匿名留言墙"
              title="匿名留言墙 · 飘屏留言，等一个回声"
            >
              <span className="discover-icon nearby">
                <Icon name="shield" size={17} />
              </span>
              <span className="discover-label">匿名留言墙</span>
            </button>
            {/* 恋爱空间：始终显示；没有情侣关系时进去是锁定页，入口不做权限判断。 */}
            <button
              className={`discover-link love dock-item tone-love${loveActive ? " active" : ""}`}
              onClick={onOpenLoveSpace}
              aria-label="打开恋爱空间"
              title="恋爱空间 · 只有你们两个人的地方"
              data-testid="love-dock"
            >
              <span className="discover-icon love">
                <Icon name="heartFilled" size={17} />
              </span>
              <span className="discover-label">{LOVE_SPACE_DOCK_LABEL}</span>
            </button>
            <button
              className={`discover-link dock-item tone-mini${miniActive ? " active" : ""}`}
              onClick={onOpenMiniApps}
              aria-label="打开小程序"
              title="小程序 · 点开就玩"
            >
              <span className="discover-icon mini">
                <Icon name="gamepad" size={17} />
              </span>
              <span className="discover-label">小程序</span>
            </button>
            {me.isAdmin ? (
              <button
                className={`discover-link admin dock-item tone-admin${adminActive ? " active" : ""}`}
                onClick={onOpenModeration}
                aria-label={
                  moderationCount > 0
                    ? `打开审核工作台，有 ${moderationCount} 项待处理`
                    : "打开审核工作台"
                }
                title={
                  moderationCount > 0
                    ? `审核工作台 · ${moderationCount} 项待处理`
                    : "审核工作台"
                }
              >
                <span className="discover-icon admin">
                  <Icon name="shield" size={17} />
                </span>
                <span className="discover-label">工作台</span>
                {moderationCount > 0 && (
                  <span className="discover-badge">
                    {moderationCount > 99 ? "99+" : moderationCount}
                  </span>
                )}
              </button>
            ) : null}
            <button
              className={`mood-entry dock-item tone-mood${myMood ? " active" : ""}`}
              onClick={onOpenMood}
              aria-label={myMood ? `今天的心情：${myMood.label}，点击更换` : "设置今天的心情"}
              title={
                myMood
                  ? `今天的心情 · ${myMood.label}（${formatClock(myMood.expiresAt)} 自动消失）`
                  : "记录今天的心情"
              }
            >
              {/* 统一图标底座：已选心情时底座里就是「今天的心情」emoji，未选时是笑脸线性图标，
                  不再用 emoji 当图标、和旁边的线性图标混成两种图层。 */}
              <span
                className={`mood-entry-emoji dock-icon${myMood ? " has-emoji" : ""}`}
                aria-hidden="true"
              >
                {myMood ? myMood.emoji : <Icon name="smile" size={16} />}
              </span>
              <span className="discover-label">心情</span>
              <span className="mood-entry-text">
                <b>{myMood ? `今天的心情 · ${myMood.label}` : "记录今天的心情"}</b>
                <small>
                  {myMood
                    ? `${formatClock(myMood.expiresAt)} 自动消失`
                    : "选一个词，让朋友知道你此刻的状态"}
                </small>
              </span>
            </button>
            <button
              className={`friends-mood-entry dock-item tone-friends${careCount > 0 ? " has-care" : ""}`}
              data-testid="friends-mood-entry"
              onClick={onOpenFriendsMood}
              aria-label={
                careCount > 0
                  ? `打开好友心情，有 ${careCount} 位好友需要关心`
                  : "打开好友心情"
              }
              title={
                friendsWithMood.length > 0
                  ? `好友心情 · ${friendsWithMood.length} 位好友记录了心情`
                  : "好友心情 · 看看好友此刻的状态"
              }
            >
              <span className="friends-mood-entry-emoji dock-icon" aria-hidden="true">
                <Icon name="users" size={16} />
              </span>
              <span className="discover-label">好友心情</span>
              {careCount > 0 && (
                <span className="discover-badge">
                  {careCount > 99 ? "99+" : careCount}
                </span>
              )}
            </button>
            <button
              className="me-button dock-me"
              onClick={onSettings}
              aria-label="打开账号与设置"
              title={`${me.name} · 账号与设置`}
            >
              {/* 图标栏一行的高度是 52px，头像压到 28px 才和旁边 26px 图标的文字基线齐平。 */}
              <Avatar user={me} size={28} online />
              <span className="me-meta">
                <b>{me.name}</b>
                <small>{me.bio || "在泡泡，和重要的人慢慢聊"}</small>
              </span>
              <Icon name="settings" size={18} />
              <span className="discover-label me-dock-label">我</span>
            </button>
          </footer>
        )}

        {/* 手机单栏：微信式底部标签栏。带未读数 / 新动态红点，切换时保留列表滚动位置。 */}
        {singlePane && (
          <nav className="sidebar-tabs" aria-label="主导航">
            {MOBILE_TABS.map((tab) => {
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  className={`sidebar-tab${active ? " active" : ""}`}
                  data-tab={tab.id}
                  onClick={() => selectMobileTab(tab.id)}
                  aria-current={active ? "page" : undefined}
                  aria-label={
                    tab.id === "messages" && unreadTotal > 0
                      ? `消息，${unreadTotal} 条未读`
                      : tab.id === "discover" && discoverAttention
                        ? "发现，有新内容"
                        : tab.label
                  }
                >
                  <span className="sidebar-tab-icon">
                    <Icon name={tab.icon} size={22} />
                    {tab.id === "messages" && unreadTotal > 0 && (
                      <span className="sidebar-tab-badge">
                        {unreadTotal > 99 ? "99+" : unreadTotal}
                      </span>
                    )}
                    {tab.id === "discover" && discoverAttention && (
                      <span className="sidebar-tab-dot" aria-hidden="true" />
                    )}
                  </span>
                  <span className="sidebar-tab-label">{tab.label}</span>
                </button>
              );
            })}
          </nav>
        )}
      </div>

      {/*
        收起后的窄条：只保留头像、红点和主要入口。
        aria-hidden 跟随状态切换，展开时整条对读屏和 Tab 隐藏。
      */}
      <div className="sidebar-rail" ref={railRef} aria-hidden={!collapsed || undefined}>
        <button
          className="rail-brand"
          onClick={onToggleCollapsed}
          aria-label="展开会话列表"
          title={`展开会话列表（${formatCombo("mod+b")}）`}
        >
          <span className="brand-mark" aria-hidden="true">
            <i />
            <i />
          </span>
        </button>

        <div className="rail-actions">
          <button
            className={`rail-btn${reminderCount > 0 ? " has" : ""}`}
            onClick={onOpenReminders}
            aria-label={
              reminderCount > 0
                ? `打开提醒中心，有 ${reminderCount} 条未读`
                : "打开提醒中心"
            }
            title={
              reminderCount > 0
                ? `提醒中心 · ${reminderCount} 条未读`
                : "提醒中心"
            }
          >
            <Icon name="bell" size={18} />
            {reminderCount > 0 && (
              <span className="rail-badge">{reminderCount > 99 ? "99+" : reminderCount}</span>
            )}
          </button>
          <button
            className="rail-btn"
            onClick={onCreateGroup}
            aria-label="发起群聊"
            title="发起群聊"
          >
            <Icon name="users" size={18} />
          </button>
          <button className="rail-btn" onClick={onAdd} aria-label="添加好友" title="添加好友">
            <Icon name="plus" size={18} />
          </button>
          <button
            className="rail-btn shortcut-help-toggle"
            onClick={onOpenShortcuts}
            aria-label="键盘快捷键"
            title={`键盘快捷键（${formatCombo("mod+/")}）`}
          >
            <span aria-hidden="true">?</span>
          </button>
        </div>

        <div
          className="rail-conversations"
          role="group"
          aria-label="会话列表"
          onKeyDown={handleRailListKeyDown}
        >
          {aiConversation ? renderRailRow(aiConversation) : null}
          {assistantConversation ? renderRailRow(assistantConversation) : null}
          {otherConversations.map((conversation) => renderRailRow(conversation))}
          {otherConversations.length === 0 && (
            <span className="rail-empty" title="还没有对话，点上面的加号开始">
              <Icon name="message" size={16} />
            </span>
          )}
        </div>

        <div className="rail-discover">
          <button
            className={`rail-btn moments${momentsActive ? " active" : ""}`}
            onClick={onOpenMoments}
            aria-label={
              momentsUnseen > 0 ? `打开朋友圈，有 ${momentsUnseen} 条新动态` : "打开朋友圈"
            }
            title={
              momentsUnseen > 0 ? `朋友圈 · ${momentsUnseen} 条新动态` : "朋友圈"
            }
          >
            <Icon name="compass" size={18} />
            {momentsUnseen > 0 && (
              <span className="rail-badge">{momentsUnseen > 99 ? "99+" : momentsUnseen}</span>
            )}
          </button>
          <button
            className={`rail-btn nearby${nearbyActive ? " active" : ""}`}
            onClick={onOpenNearby}
            aria-label="打开附近的人"
            title="附近的人"
          >
            <Icon name="mapPin" size={18} />
          </button>
          <button
            className="rail-btn anon"
            onClick={onOpenAnonymous}
            aria-label="打开匿名留言墙"
            title="匿名留言墙"
          >
            <Icon name="shield" size={18} />
          </button>
          <button
            className={`rail-btn love${loveActive ? " active" : ""}`}
            onClick={onOpenLoveSpace}
            aria-label="打开恋爱空间"
            title="恋爱空间"
            data-testid="love-rail"
          >
            <Icon name="heartFilled" size={18} />
          </button>
          <button
            className={`rail-btn mini${miniActive ? " active" : ""}`}
            onClick={onOpenMiniApps}
            aria-label="打开小程序"
            title="小程序 · 点开就玩"
          >
            <Icon name="gamepad" size={18} />
          </button>
          {me.isAdmin ? (
            <button
              className={`rail-btn admin${adminActive ? " active" : ""}`}
              onClick={onOpenModeration}
              aria-label={
                moderationCount > 0
                  ? `打开审核工作台，有 ${moderationCount} 项待处理`
                  : "打开审核工作台"
              }
              title={
                moderationCount > 0
                  ? `审核工作台 · ${moderationCount} 项待处理`
                  : "审核工作台"
              }
            >
              <Icon name="shield" size={18} />
              {moderationCount > 0 && (
                <span className="rail-badge">{moderationCount > 99 ? "99+" : moderationCount}</span>
              )}
            </button>
          ) : null}
        </div>

        <div className="rail-foot">
          <button
            type="button"
            className="rail-coin"
            data-testid={collapsed && !singlePane ? "coin-balance" : undefined}
            onClick={onOpenCoinCenter}
            aria-label={`金币中心：${coinPillText(coinBalance)} ${coinName}`}
            title={`${coinName} · 打开金币中心`}
          >
            <span className="rail-coin-icon" aria-hidden="true">
              🫧
            </span>
            <span className="rail-coin-value">{coinPillText(coinBalance)}</span>
          </button>
          <button
            className={`rail-friends-mood${careCount > 0 ? " has" : ""}`}
            onClick={onOpenFriendsMood}
            aria-label="好友心情"
            title={
              careCount > 0
                ? `好友心情 · ${careCount} 位好友需要关心`
                : "好友心情 · 看看好友此刻的状态"
            }
          >
            🫂
            {careCount > 0 && (
              <span className="rail-badge">{careCount > 99 ? "99+" : careCount}</span>
            )}
          </button>
          <button
            className={`rail-mood${myMood ? " active" : ""}`}
            onClick={onOpenMood}
            aria-label={myMood ? `今天的心情：${myMood.label}，点击更换` : "设置今天的心情"}
            title={myMood ? `今天的心情 · ${myMood.label}` : "记录今天的心情"}
          >
            {myMood ? myMood.emoji : "🫧"}
          </button>
          <button
            className="rail-me"
            onClick={onSettings}
            aria-label="打开设置"
            title={`${me.name} · 设置`}
          >
            <Avatar user={me} size={38} online showMood={false} />
          </button>
        </div>
      </div>

      {/* 手机左滑滑出的「不显示」操作（桌面端由右键菜单提供）。 */}
      {swipedRow && onHideConversation ? (
        <button
          type="button"
          className="conversation-swipe-hide"
          data-testid="conversation-swipe-hide"
          style={{ top: swipedRow.top, height: swipedRow.height }}
          onClick={() => {
            onHideConversation(swipedRow.id);
            setSwipedRow(null);
          }}
        >
          <Icon name="eyeOff" size={16} />
          不显示
        </button>
      ) : null}

      {/* 右键 / 长按菜单：portal 到 body，定位夹在视口里（见 ConversationMenu）。 */}
      {conversationMenu && (
        <ConversationMenu
          conversation={conversationMenu.conversation}
          x={conversationMenu.x}
          y={conversationMenu.y}
          onClose={() => setConversationMenu(null)}
          onTogglePin={() => onTogglePin(conversationMenu.conversation)}
          onMarkUnread={
            onMarkUnread && (singlePane || conversationMenu.conversation.id !== activeId)
              ? () => onMarkUnread(conversationMenu.conversation)
              : undefined
          }
          onSendGift={() => onSendGift(conversationMenu.conversation)}
          onHide={
            onHideConversation
              ? () => onHideConversation(conversationMenu.conversation.id)
              : undefined
          }
        />
      )}
    </aside>
  );
}
