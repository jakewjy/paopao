/**
 * 多标签页协作。
 *
 * 每个标签页都自己连一条 WebSocket，所以同一个账号开三个标签页时，
 * 一条新消息会被收到三次。如果三个标签页都弹桌面通知，用户会被轰炸；
 * 已读也会各自为政，A 标签页读过之后 B 标签页的角标还挂着。
 *
 * 这里做两件事：
 * 1. **选主**：用 Web Locks API 抢一个名为 paopao:notify-leader 的锁，
 *    抢到的标签页负责弹通知。标签页关掉时锁自动释放，下一个标签页接手。
 * 2. **广播**：用 BroadcastChannel 把「已读」「某条消息已经提醒过」同步给其它标签页。
 *
 * 两个 API 都不可用时（很老的浏览器 / 非安全上下文）退化成「每个标签页都是主」，
 * 行为回到改动之前，不会因为多标签而丢功能。
 */

const CHANNEL_NAME = "paopao:sync";
const LEADER_LOCK = "paopao:notify-leader";

type SyncMessage =
  | { type: "read"; conversationId: string; seq: number; tabId: string }
  | { type: "notified"; conversationId: string; messageId: string; tabId: string }
  | { type: "release"; tabId: string };

export type MultiTabHandlers = {
  /** 别的标签页把这个会话读到了 seq。 */
  onRead?: (conversationId: string, seq: number) => void;
  /** 别的标签页已经为这条消息弹过通知。 */
  onNotified?: (conversationId: string, messageId: string) => void;
  /** 主标签页变化（丢锁或接手）时通知 UI，可以用来显示「本页负责通知」。 */
  onLeaderChange?: (isLeader: boolean) => void;
};

export type MultiTab = {
  readonly tabId: string;
  /** 当前标签页是不是负责弹通知的那一个。 */
  isLeader: () => boolean;
  broadcastRead: (conversationId: string, seq: number) => void;
  broadcastNotified: (conversationId: string, messageId: string) => void;
  /** 别的标签页已经为这条消息弹过通知（本地去重表）。 */
  wasNotifiedElsewhere: (messageId: string) => boolean;
  close: () => void;
};

const FALLBACK_TAB_ID = `tab_${Math.random().toString(36).slice(2)}`;

/** 已经由别的标签页弹过的消息 id，最多记这么多条。 */
const NOTIFIED_MEMORY_MAX = 200;

export function createMultiTab(handlers: MultiTabHandlers = {}): MultiTab {
  const tabId = FALLBACK_TAB_ID;
  let leader = true;
  let closed = false;
  const notifiedElsewhere = new Set<string>();
  const notifiedOrder: string[] = [];

  const supportsBroadcast = typeof BroadcastChannel !== "undefined";
  const lockManager =
    typeof navigator !== "undefined"
      ? (navigator as Navigator & { locks?: LockManager }).locks
      : undefined;
  /** 持有锁期间调用它可以提前放锁（页面卸载时用）。 */
  let releaseLock: (() => void) | null = null;

  const channel = supportsBroadcast ? new BroadcastChannel(CHANNEL_NAME) : null;

  const post = (message: SyncMessage) => {
    try {
      channel?.postMessage(message);
    } catch {
      // 序列化失败或页面正在卸载：多标签同步是增强能力，失败不影响主流程。
    }
  };

  channel?.addEventListener("message", (event: MessageEvent<SyncMessage>) => {
    if (closed) return;
    const data = event.data;
    if (!data || typeof data !== "object" || data.tabId === tabId) return;
    if (data.type === "read") {
      handlers.onRead?.(data.conversationId, data.seq);
      return;
    }
    if (data.type === "notified") {
      remember(data.messageId);
      handlers.onNotified?.(data.conversationId, data.messageId);
    }
  });

  function remember(messageId: string): void {
    if (notifiedElsewhere.has(messageId)) return;
    notifiedElsewhere.add(messageId);
    notifiedOrder.push(messageId);
    while (notifiedOrder.length > NOTIFIED_MEMORY_MAX) {
      const oldest = notifiedOrder.shift();
      if (oldest) notifiedElsewhere.delete(oldest);
    }
  }

  const setLeader = (next: boolean) => {
    if (leader === next) return;
    leader = next;
    handlers.onLeaderChange?.(next);
  };

  /*
   * 抢锁：navigator.locks.request 的 Promise 要一直不 resolve，
   * 相当于「一直持有这把锁」；标签页关掉时浏览器自动释放，下一个等着的人拿到。
   */
  if (lockManager) {
    // 先假设自己不是主，等锁到手再提升，避免多个标签页同时弹一轮通知。
    leader = false;
    void lockManager
      .request(
        LEADER_LOCK,
        { mode: "exclusive" },
        () =>
          new Promise<void>((resolve) => {
            if (closed) {
              resolve();
              return;
            }
            setLeader(true);
            // 页面卸载（或显式 close）时释放锁，让下一个标签页接手。
            const release = () => {
              resolve();
            };
            window.addEventListener("pagehide", release, { once: true });
            releaseLock = release;
          }),
      )
      .catch(() => {
        // 锁 API 出问题时退化成「每页都弹」，比完全不弹通知更好。
        setLeader(true);
      });
  }

  return {
    tabId,
    isLeader: () => leader,
    broadcastRead(conversationId, seq) {
      post({ type: "read", conversationId, seq, tabId });
    },
    broadcastNotified(conversationId, messageId) {
      post({ type: "notified", conversationId, messageId, tabId });
    },
    wasNotifiedElsewhere: (messageId) => notifiedElsewhere.has(messageId),
    close() {
      if (closed) return;
      closed = true;
      post({ type: "release", tabId });
      releaseLock?.();
      releaseLock = null;
      channel?.close();
    },
  };
}
