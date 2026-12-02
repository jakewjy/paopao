/**
 * 搜索面板（⌘ K / Ctrl + K）。
 *
 * 一个输入框同时搜索三件事：
 *   1. 会话（单聊 / 群聊 / 文件传输助手，匹配名称与最后一条消息摘要）；
 *   2. 聊天记录（后端 /api/search/messages 全局搜索历史消息，点结果跳到那条消息）；
 *   3. 功能入口（App 组装的 PaletteAction，按名称 / 说明 / 同义词 keywords 召回）。
 * 分组顺序固定：会话 → 聊天记录 → 功能；空查询只有「会话 / 功能」两组，也不发请求。
 *
 * 键盘行为按「命令面板」的通用习惯：
 *   ↑ / ↓ 选择 · Home / End 跳到首尾 · Tab / Shift + Tab 循环 ·
 *   Enter 打开选中项 · Esc 关闭。
 * 输入法组词期间不响应方向键和 Enter（交给输入法），也不发起聊天记录请求。
 *
 * 侧栏搜索框以前点一下会直接打开「添加好友」，但框里写着 ⌘ K 却没人监听，
 * 按下去毫无反应。现在 ⌘ K 打开这个面板，添加好友 / 发起群聊作为功能项保留。
 */
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import {
  FILE_TRANSFER_ASSISTANT_BIO,
  FILE_TRANSFER_ASSISTANT_NAME,
} from "../../../shared/fileTransfer.ts";
import { RECALLED_MESSAGE_TEXT } from "../../../shared/messages.ts";
import { searchMessages } from "../api.ts";
import { isComposingEvent } from "../shortcuts.ts";
import type { Conversation, MessageSearchHit, User } from "../types.ts";
import { formatTime, truncate } from "../utils.ts";
import { Avatar } from "./Avatar";
import { AssistantAvatar } from "./FileTransferAssistant";
import { Icon, type IconName } from "./Icon";

/** 搜索面板里的一条功能入口（由 App 组装并传入，面板只负责展示、筛选和执行）。 */
export type PaletteAction = {
  id: string;
  label: string;
  hint?: string;
  icon: IconName;
  /**
   * 同义词 / 近义说法：让「主题」「深色」「密码」这类词也能召回到「设置」。
   * 和 label、hint 一起参与大小写不敏感的子串匹配。
   */
  keywords?: string[];
  /** 只在键盘上有意义的提示（组合键）：触屏上隐藏。 */
  keyOnly?: boolean;
  run: () => void;
};

type Props = {
  open: boolean;
  onClose: () => void;
  /** 页脚的「全部快捷键」：先关面板、再打开快捷键帮助（避免焦点互相抢）。 */
  onOpenHelp: () => void;
  me: User;
  conversations: Conversation[];
  activeId: string | null;
  onSelectConversation: (conversation: Conversation) => void;
  /** 点击 / Enter 聊天记录结果：由 App 负责切到会话并定位到那条消息。 */
  onOpenMessage: (hit: MessageSearchHit) => void;
  actions: PaletteAction[];
};

type ConversationPaletteItem = {
  kind: "conversation";
  id: string;
  label: string;
  detail: string;
  time: string;
  unread: number;
  muted: boolean;
  current: boolean;
  conversation: Conversation;
};

type MessagePaletteItem = {
  kind: "message";
  /** 消息 id：既做 React key，也方便 E2E 断言「点的是哪一条」。 */
  id: string;
  hit: MessageSearchHit;
};

type ActionPaletteItem = {
  kind: "action";
  id: string;
  label: string;
  detail: string;
  icon: IconName;
  action: PaletteAction;
};

type PaletteItem =
  | ConversationPaletteItem
  | MessagePaletteItem
  | ActionPaletteItem;

/** 聊天记录请求的生命周期：idle=没有查询 / loading=防抖或请求中 / ready / error。 */
type MessageSearchStatus = "idle" | "loading" | "ready" | "error";

function conversationDetail(conversation: Conversation, me: User): string {
  if (conversation.kind === "assistant") return FILE_TRANSFER_ASSISTANT_BIO;
  const message = conversation.lastMessage;
  if (!message) return "还没有消息，打个招呼吧";
  if (message.recalledAt) return RECALLED_MESSAGE_TEXT;
  if (message.type === "system") return message.content;
  if (message.type === "call") return "［通话记录］";
  if (message.type === "poll") return "［群投票］";
  if (message.type === "gift") return "[礼物]";
  const own = message.senderId === me.id;
  // 群聊里要用「发送者」而不是群名（和会话列表的摘要保持一致）。
  const groupSender =
    conversation.members?.find((member) => member.id === message.senderId)?.name ??
    "群成员";
  const who =
    conversation.kind === "group"
      ? `${own ? "我" : groupSender}：`
      : own
        ? "我："
        : "";
  if (message.type !== "text") {
    const media: Record<string, string> = {
      image: "［图片］",
      voice: "［语音］",
      file: "［文件］",
      sticker: "［表情］",
    };
    return `${who}${media[message.type] ?? "［消息］"}`;
  }
  return `${who}${message.content}`;
}

/** 把查询命中的第一段包成 <mark>。 */
function Highlight({ text, query }: { text: string; query: string }) {
  const needle = query.trim();
  if (!needle) return <>{text}</>;
  const index = text.toLowerCase().indexOf(needle.toLowerCase());
  if (index === -1) return <>{text}</>;
  return (
    <>
      {text.slice(0, index)}
      <mark>{text.slice(index, index + needle.length)}</mark>
      {text.slice(index + needle.length)}
    </>
  );
}

/** 命令面板一次最多列 10 条结果：再多就该继续输入缩小范围了（参考自动补全的通用建议）。 */
const MAX_RESULTS = 10;
/** 空查询时给两类结果各留固定名额：会话再多也不能把「设置 / 添加好友」挤没。 */
const EMPTY_CONVERSATION_LIMIT = 6;
const EMPTY_ACTION_LIMIT = 6;
/** 有查询时的分组配额：会话 4 / 聊天记录 4 / 功能 3，总数仍由 MAX_RESULTS 封顶。 */
const QUERY_CONVERSATION_LIMIT = 4;
const MESSAGE_VISIBLE_LIMIT = 4;
const QUERY_ACTION_LIMIT = 3;
/** 输入变化后等 220ms 再请求：连续打字只发最后一次，又不至于让人觉得卡。 */
const MESSAGE_DEBOUNCE_MS = 220;
/** 聊天记录一次最多取 30 条（服务端上限 100），面板只展示其中前 4 条。 */
const MESSAGE_FETCH_LIMIT = 30;

/** 功能项参与搜索的整段文本：名称 + 一句说明 + 同义词，大小写不敏感。 */
function actionSearchText(action: PaletteAction): string {
  return [action.label, action.hint ?? "", ...(action.keywords ?? [])]
    .join(" ")
    .toLowerCase();
}

type BuiltGroups = {
  conversations: ConversationPaletteItem[];
  messages: MessagePaletteItem[];
  actions: ActionPaletteItem[];
  /** M：命中总数（会话 + 服务端本次返回的聊天记录 + 功能），用于页脚「共 M 个结果」。 */
  total: number;
};

/**
 * 把三类结果按固定顺序和配额组装成「可见列表」。
 * 不直接返回平铺数组，是因为渲染时要给每组加标题、给聊天记录组插加载 / 失败行，
 * 分组数组比「在平铺数组里猜当前是谁」清楚得多。
 */
function buildGroups(
  conversations: Conversation[],
  actions: PaletteAction[],
  messageHits: MessageSearchHit[],
  me: User,
  query: string,
  activeId: string | null,
): BuiltGroups {
  const conversationItems: ConversationPaletteItem[] = conversations.map(
    (conversation) => {
      const isAssistant = conversation.kind === "assistant";
      return {
        kind: "conversation",
        id: conversation.id,
        label: isAssistant ? FILE_TRANSFER_ASSISTANT_NAME : conversation.peer.name,
        detail: conversationDetail(conversation, me),
        time: conversation.lastMessage
          ? formatTime(conversation.lastMessage.createdAt)
          : "",
        unread: conversation.unreadCount,
        muted: conversation.muted,
        current: conversation.id === activeId,
        conversation,
      };
    },
  );
  const actionItems: ActionPaletteItem[] = actions.map((action) => ({
    kind: "action",
    id: action.id,
    label: action.label,
    detail: action.hint ?? "",
    icon: action.icon,
    action,
  }));

  const needle = query.trim().toLowerCase();
  if (!needle) {
    // 空查询：不发聊天记录请求、不显示聊天记录组；会话 / 功能各自最多 6 条，
    // 总数封顶 10（会话优先，功能入口靠后但不会被会话全部吃掉）。
    const shownConversations = conversationItems.slice(
      0,
      EMPTY_CONVERSATION_LIMIT,
    );
    const actionSeats = Math.min(
      EMPTY_ACTION_LIMIT,
      Math.max(0, MAX_RESULTS - shownConversations.length),
    );
    return {
      conversations: shownConversations,
      messages: [],
      actions: actionItems.slice(0, actionSeats),
      total: conversationItems.length + actionItems.length,
    };
  }

  const matchedConversations = conversationItems.filter((item) =>
    `${item.label} ${item.detail}`.toLowerCase().includes(needle),
  );
  const matchedActions = actionItems.filter((item) =>
    actionSearchText(item.action).includes(needle),
  );
  const matchedMessages: MessagePaletteItem[] = messageHits.map((hit) => ({
    kind: "message",
    id: hit.message.id,
    hit,
  }));

  // 按「会话 → 聊天记录 → 功能」的优先级依次取满 10 条：
  // 每组先按自己的配额（4 / 4 / 3）取，配额加起来 11 > 10，所以功能组最后一两条
  // 会让位给总上限；某组命中不足时，后面的组自然拿到空出来的名额。
  const shownConversations = matchedConversations.slice(
    0,
    QUERY_CONVERSATION_LIMIT,
  );
  const seatsAfterConversations = MAX_RESULTS - shownConversations.length;
  const shownMessages = matchedMessages.slice(
    0,
    Math.min(MESSAGE_VISIBLE_LIMIT, Math.max(0, seatsAfterConversations)),
  );
  const seatsAfterMessages = seatsAfterConversations - shownMessages.length;
  const shownActions = matchedActions.slice(
    0,
    Math.min(QUERY_ACTION_LIMIT, Math.max(0, seatsAfterMessages)),
  );

  return {
    conversations: shownConversations,
    messages: shownMessages,
    actions: shownActions,
    total:
      matchedConversations.length + matchedMessages.length + matchedActions.length,
  };
}

function PaletteOverlay({
  onClose,
  onOpenHelp,
  me,
  conversations,
  activeId,
  onSelectConversation,
  onOpenMessage,
  actions,
}: Omit<Props, "open">) {
  const [query, setQuery] = useState("");
  const [rawActiveIndex, setRawActiveIndex] = useState(0);
  const [messageHits, setMessageHits] = useState<MessageSearchHit[]>([]);
  const [messageStatus, setMessageStatus] = useState<MessageSearchStatus>("idle");
  // 输入法组词中：不请求、不移动选中项（等 compositionend 再用最终文字搜）。
  const [composing, setComposing] = useState(false);
  const composingRef = useRef(false);
  // 请求序号：只有「最后一次输入」的响应能写进状态，慢的旧请求回来直接丢弃。
  const requestSeqRef = useRef(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<Element | null>(
    typeof document !== "undefined" ? document.activeElement : null,
  );

  // 聊天记录是异步结果：220ms 防抖 + 序号防串台 + 组词/空查询不发请求。
  useEffect(() => {
    const needle = query.trim();
    const seq = requestSeqRef.current + 1;
    requestSeqRef.current = seq;
    if (!needle) {
      setMessageHits([]);
      setMessageStatus("idle");
      return;
    }
    if (composing) {
      // 组词期间只显示「搜索中」，不发中间态拼音的请求；composing 变回 false 时
      // 这个 effect 会带着最终选定的文字再跑一遍。
      setMessageStatus("loading");
      return;
    }
    setMessageStatus("loading");
    // 新查询还没回来前清掉上一轮结果，聊天记录组显示骨架而不是旧结果。
    setMessageHits([]);
    const timer = window.setTimeout(() => {
      void searchMessages(needle, { limit: MESSAGE_FETCH_LIMIT })
        .then((hits) => {
          if (requestSeqRef.current !== seq) return;
          setMessageHits(hits);
          setMessageStatus("ready");
        })
        .catch(() => {
          // 聊天记录搜索失败只影响这一组：会话 / 功能结果照常可用，再次输入即重试。
          if (requestSeqRef.current !== seq) return;
          setMessageHits([]);
          setMessageStatus("error");
        });
    }, MESSAGE_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [query, composing]);

  const {
    conversations: conversationItems,
    messages: messageItems,
    actions: actionItems,
    total: totalResults,
  } = useMemo(
    () =>
      buildGroups(conversations, actions, messageHits, me, query, activeId),
    [conversations, actions, messageHits, me, query, activeId],
  );
  const visibleItems = useMemo<PaletteItem[]>(
    () => [...conversationItems, ...messageItems, ...actionItems],
    [conversationItems, messageItems, actionItems],
  );
  const querying = query.trim().length > 0;
  /** 聊天记录组要显示的条件：有查询，且加载中 / 失败 / 有命中（空结果不占位）。 */
  const showMessageGroup =
    querying &&
    (messageItems.length > 0 ||
      messageStatus === "loading" ||
      messageStatus === "error");
  const messageIndexBase = conversationItems.length;
  const actionIndexBase = messageIndexBase + messageItems.length;

  // 选中项用「原始下标 + 当前列表长度」派生，查询变短时不会被旧的 clamp effect 覆盖成最后一条。
  const activeIndex =
    visibleItems.length === 0
      ? 0
      : Math.min(rawActiveIndex, visibleItems.length - 1);

  // 打开时把焦点放到输入框；关闭后把焦点还给打开面板之前的位置（通常是输入框）。
  useEffect(() => {
    const input = inputRef.current;
    input?.focus();
    input?.select();
    const previous = previousFocusRef.current;
    // 背景滚动锁：面板开着时滚轮 / 触控板不应该把后面的聊天滚走。
    const body = document.body;
    const previousOverflow = body.style.overflow;
    body.style.overflow = "hidden";
    return () => {
      body.style.overflow = previousOverflow;
      // 动作项可能紧接着打开弹窗：焦点已经落到弹窗里就不要再抢回来。
      const active = document.activeElement;
      if (active && active !== document.body && active.closest(".modal-overlay")) {
        return;
      }
      if (previous instanceof HTMLElement && previous.isConnected) {
        previous.focus({ preventScroll: true });
      }
    };
  }, []);

  // 焦点陷阱：搜索面板声明了 aria-modal，Tab 不能跑到遮罩后面的背景页去
  // （实测 40 次 Tab 有 37 次逃到提醒中心 / 会话搜索上，读屏用户会迷失）。
  useEffect(() => {
    const FOCUSABLE =
      'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Tab") return;
      const card = cardRef.current;
      if (!card) return;
      const focusable = Array.from(
        card.querySelectorAll<HTMLElement>(FOCUSABLE),
      ).filter(
        (element) =>
          element.getClientRects().length > 0 &&
          getComputedStyle(element).visibility !== "hidden",
      );
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;
      if (!card.contains(active)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus({ preventScroll: true });
        return;
      }
      if (event.shiftKey && active === first) {
        event.preventDefault();
        last.focus({ preventScroll: true });
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus({ preventScroll: true });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // 键盘选中的结果始终留在可视区域里。
  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const active = list.querySelector<HTMLElement>('[data-active="true"]');
    active?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, visibleItems.length, query]);

  const runItem = (item: PaletteItem) => {
    onClose();
    if (item.kind === "conversation") {
      onSelectConversation(item.conversation);
      return;
    }
    if (item.kind === "message") {
      // 先关面板再交给 App 切会话 / 定位（和会话项一致的顺序）。
      onOpenMessage(item.hit);
      return;
    }
    // 功能项可能打开弹窗（添加好友、设置…）。等面板卸载、焦点归还后再执行，
    // 否则「归还焦点」会把弹窗刚聚焦好的输入框抢走。
    window.setTimeout(() => item.action.run(), 0);
  };

  const move = (delta: number) => {
    if (visibleItems.length === 0) return;
    setRawActiveIndex(
      (index) => (index + delta + visibleItems.length) % visibleItems.length,
    );
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (isComposingEvent(event.nativeEvent)) return;
    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        move(1);
        break;
      case "ArrowUp":
        event.preventDefault();
        move(-1);
        break;
      case "Enter":
        if (visibleItems[activeIndex]) {
          event.preventDefault();
          runItem(visibleItems[activeIndex]);
        }
        break;
      case "Escape":
        event.preventDefault();
        onClose();
        break;
      default:
        break;
    }
  };

  const renderItem = (item: PaletteItem, index: number) => {
    const active = index === activeIndex;
    const itemSide =
      item.kind === "conversation" ? (
        <>
          {item.unread > 0 && (
            <span
              className={`palette-badge${item.muted ? " muted" : ""}`}
              aria-label={`${item.unread} 条未读`}
            >
              {item.unread > 99 ? "99+" : item.unread}
            </span>
          )}
          <span className="palette-time">{item.time}</span>
        </>
      ) : item.kind === "message" ? (
        <span className="palette-time">
          {formatTime(item.hit.message.createdAt)}
        </span>
      ) : (
        <span className="palette-enter" aria-hidden="true">
          ↵
        </span>
      );
    return (
      <div
        key={`${item.kind}-${item.id}`}
        id={`palette-item-${index}`}
        className={`palette-item${active ? " is-active" : ""}${
          item.kind === "conversation" && item.current ? " is-current" : ""
        }`}
        data-testid={item.kind === "message" ? "palette-message-item" : "palette-item"}
        data-kind={item.kind}
        // 聊天记录行带上消息 / 会话 id：E2E 可以精确断言点中了哪一条。
        data-message-id={item.kind === "message" ? item.id : undefined}
        data-conversation-id={
          item.kind === "message" ? item.hit.conversationId : undefined
        }
        data-active={active ? "true" : "false"}
        role="option"
        aria-selected={active}
        onMouseEnter={() => setRawActiveIndex(index)}
        onClick={() => runItem(item)}
      >
        {item.kind === "conversation" ? (
          item.conversation.kind === "assistant" ? (
            <AssistantAvatar size={30} />
          ) : (
            <Avatar user={item.conversation.peer} size={30} focusable={false} />
          )
        ) : (
          <span className="palette-action-icon" aria-hidden="true">
            <Icon name={item.kind === "message" ? "message" : item.icon} size={17} />
          </span>
        )}
        <span className="palette-item-main">
          <span className="palette-item-label">
            <Highlight
              text={
                item.kind === "message"
                  ? item.hit.conversationTitle
                  : item.label
              }
              query={query}
            />
            {item.kind === "conversation" && item.current && (
              <span className="palette-current">当前</span>
            )}
          </span>
          <span
            className={`palette-item-detail${
              item.kind === "action" && item.action.keyOnly
                ? " palette-item-detail-keyonly"
                : ""
            }`}
          >
            <Highlight
              text={truncate(
                item.kind === "message" ? item.hit.snippet : item.detail,
                46,
              )}
              query={query}
            />
          </span>
        </span>
        <span className="palette-item-side">{itemSide}</span>
      </div>
    );
  };

  // 有查询、但聊天记录还在路上（或失败）时，其余结果照常显示；两者都没有时才进空态。
  const showEmptyState =
    visibleItems.length === 0 &&
    (!querying || (messageStatus !== "loading" && messageStatus !== "error"));

  return (
    <div
      className="palette-overlay"
      data-testid="search-palette"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        className="palette-card"
        role="dialog"
        aria-modal="true"
        aria-label="搜索会话、好友、聊天记录或功能"
        ref={cardRef}
      >
        <div className="palette-search">
          <Icon name="search" size={18} />
          <input
            ref={inputRef}
            className="palette-input"
            data-testid="palette-input"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              // 输入法组词期间不移动选中项（等选词结束再回到第一条）。
              if (!composingRef.current) setRawActiveIndex(0);
            }}
            onCompositionStart={() => {
              composingRef.current = true;
              setComposing(true);
            }}
            onCompositionEnd={() => {
              composingRef.current = false;
              setComposing(false);
              setRawActiveIndex(0);
            }}
            onKeyDown={onKeyDown}
            placeholder="搜索会话、好友、聊天记录或功能"
            aria-label="搜索会话、好友、聊天记录或功能"
            role="combobox"
            aria-expanded="true"
            aria-autocomplete="list"
            aria-controls="palette-list"
            aria-activedescendant={
              visibleItems[activeIndex] ? `palette-item-${activeIndex}` : undefined
            }
            autoComplete="off"
            spellCheck={false}
          />
          {query && (
            <button
              className="palette-clear"
              type="button"
              aria-label="清空搜索"
              title="清空"
              onClick={() => {
                setQuery("");
                setRawActiveIndex(0);
                inputRef.current?.focus();
              }}
            >
              <Icon name="close" size={12} />
            </button>
          )}
          <kbd className="palette-kbd">Esc</kbd>
        </div>

        <div
          ref={listRef}
          className="palette-list"
          id="palette-list"
          data-testid="palette-list"
          role="listbox"
          aria-label="搜索结果"
          tabIndex={-1}
        >
          {conversationItems.length > 0 && (
            <div className="palette-group" role="presentation">
              <p className="palette-group-title" role="presentation">
                会话
                <span>{conversationItems.length}</span>
              </p>
              {conversationItems.map((item, index) =>
                renderItem(item, index),
              )}
            </div>
          )}

          {showMessageGroup && (
            <div className="palette-group" role="presentation">
              <p className="palette-group-title" role="presentation">
                聊天记录
                <span>{messageItems.length}</span>
              </p>
              {messageItems.map((item, index) =>
                renderItem(item, messageIndexBase + index),
              )}
              {messageStatus === "loading" && (
                // 细骨架行：不可选中，只是告诉用户「聊天记录正在搜」。
                <div
                  className="palette-messages-loading"
                  data-testid="palette-messages-loading"
                  role="status"
                  aria-label="正在搜索聊天记录"
                >
                  <span className="palette-loading-icon" aria-hidden="true" />
                  <span className="palette-loading-lines" aria-hidden="true">
                    <span />
                    <span />
                  </span>
                </div>
              )}
              {messageStatus === "error" && (
                // 失败行不可选中：会话 / 功能结果照常可用，再次输入会重试。
                <p
                  className="palette-messages-error"
                  data-testid="palette-messages-error"
                  role="status"
                >
                  聊天记录搜索失败，稍后重试
                </p>
              )}
            </div>
          )}

          {actionItems.length > 0 && (
            <div className="palette-group" role="presentation">
              <p className="palette-group-title" role="presentation">
                功能
                <span>{actionItems.length}</span>
              </p>
              {actionItems.map((item, index) =>
                renderItem(item, actionIndexBase + index),
              )}
            </div>
          )}

          {showEmptyState && (
            <div className="palette-empty" data-testid="palette-empty">
              <span className="palette-empty-orb" aria-hidden="true">
                <Icon name="search" size={20} />
              </span>
              <p>没有找到「{query.trim()}」</p>
              <small>
                试试会话名、好友昵称、聊天记录里的关键词，或「设置」「添加好友」这类功能名。
              </small>
            </div>
          )}
        </div>

        <footer className="palette-foot">
          <span className="palette-foot-keys">
            <kbd>↑</kbd>
            <kbd>↓</kbd>
            选择
            <kbd>↵</kbd>
            打开
            <kbd>Esc</kbd>
            关闭
          </span>
          <button
            type="button"
            className="palette-foot-link"
            data-testid="palette-shortcut-help"
            onClick={() => {
              onClose();
              // 和动作项同样的顺序：先卸载面板，再打开帮助，避免焦点互抢。
              window.setTimeout(onOpenHelp, 0);
            }}
          >
            全部快捷键
          </button>
          <span
            className="palette-foot-count"
            data-testid="palette-count"
            aria-live="polite"
          >
            {visibleItems.length < totalResults
              ? `显示 ${visibleItems.length} 个 · 共 ${totalResults} 个结果`
              : `${totalResults} 个结果`}
          </span>
        </footer>
      </div>
    </div>
  );
}

export function SearchPalette({ open, ...rest }: Props) {
  if (!open) return null;
  return <PaletteOverlay {...rest} />;
}
