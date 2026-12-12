export type WsStatus = "connecting" | "open" | "closed";

export type ServerEvent = {
  type: string;
  [key: string]: any;
};

/* ---------------------------------------------------------------------------
 * 连接状态只读旁路（2026-11-13 UX 十条 · D-01）
 *
 * App.tsx 已经把 wsStatus 收进 useState 给侧栏徽标用；聊天页里的断网条需要
 * 在 ChatView 内部拿到同一份状态，但 ChatView 不接收 App 的 props。为了不改
 * App 的既有发送/重试逻辑，这里额外维护一份模块级镜像：ChatSocket 每次
 * connecting / open / closed 时写一次，ChatView 通过 useSyncExternalStore 订阅。
 * App 的 setWsStatus 照旧，两边互不影响。
 * ------------------------------------------------------------------------- */

let currentWsStatus: WsStatus = "connecting";
const wsStatusListeners = new Set<() => void>();

/** 当前 WebSocket 连接状态（模块级，第一次连接前是 "connecting"）。 */
export function getWsStatus(): WsStatus {
  return currentWsStatus;
}

/** 订阅连接状态变化；返回取消订阅函数。 */
export function subscribeWsStatus(listener: () => void): () => void {
  wsStatusListeners.add(listener);
  return () => {
    wsStatusListeners.delete(listener);
  };
}

function publishWsStatus(status: WsStatus): void {
  if (currentWsStatus === status) return;
  currentWsStatus = status;
  for (const listener of wsStatusListeners) {
    try {
      listener();
    } catch {
      // 订阅方自己的异常不能影响 socket 生命周期。
    }
  }
}

export class ChatSocket {
  private ws: WebSocket | null = null;
  private queue: ServerEvent[] = [];
  private retry = 0;
  private closedByUser = false;
  private timer: number | null = null;
  /** 只读旁路订阅：同一个 socket 的事件可以分给多个页面（如匿名聊天）。 */
  private readonly listeners = new Set<(event: ServerEvent) => void>();

  constructor(
    private readonly token: string,
    private readonly onEvent: (event: ServerEvent) => void,
    private readonly onStatus: (status: WsStatus) => void,
  ) {}

  /** 订阅所有服务端事件；返回取消订阅函数。自己的异常不会影响其他人。 */
  addListener(listener: (event: ServerEvent) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  connect(): void {
    this.closedByUser = false;
    publishWsStatus("connecting");
    this.onStatus("connecting");
    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    const url = `${protocol}//${window.location.host}/ws?token=${encodeURIComponent(this.token)}`;
    const ws = new WebSocket(url);
    this.ws = ws;

    ws.onopen = () => {
      this.retry = 0;
      publishWsStatus("open");
      this.onStatus("open");
      for (const event of this.queue.splice(0)) {
        ws.send(JSON.stringify(event));
      }
    };

    ws.onmessage = (message) => {
      try {
        const event = JSON.parse(String(message.data)) as ServerEvent;
        if (event?.type) {
          this.onEvent(event);
          for (const listener of this.listeners) {
            try {
              listener(event);
            } catch {
              // 订阅方自己的异常不能影响 socket 生命周期。
            }
          }
        }
      } catch {
        // Ignore malformed frames; the server owns the protocol.
      }
    };

    ws.onclose = () => {
      publishWsStatus("closed");
      this.onStatus("closed");
      if (!this.closedByUser) this.scheduleReconnect();
    };

    ws.onerror = () => {
      ws.close();
    };
  }

  /** 真正写进 socket 返回 "sent"；断线时进队列返回 "queued"，重连后统一补发。 */
  send(event: ServerEvent): "sent" | "queued" {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(event));
      return "sent";
    }
    this.queue.push(event);
    return "queued";
  }

  /**
   * 丢掉一条还在排队、没发出去的事件（用户删除了发送失败的消息）。
   * 已经写进 socket 的消息撤不回来，返回 false 由调用方决定怎么提示。
   */
  cancel(clientMsgId: string): boolean {
    const before = this.queue.length;
    this.queue = this.queue.filter((event) => event.clientMsgId !== clientMsgId);
    return this.queue.length !== before;
  }

  close(): void {
    this.closedByUser = true;
    if (this.timer !== null) window.clearTimeout(this.timer);
    this.timer = null;
    this.ws?.close();
    this.ws = null;
    this.queue = [];
  }

  private scheduleReconnect(): void {
    if (this.timer !== null) window.clearTimeout(this.timer);
    const delay = Math.min(1000 * 2 ** this.retry, 10_000);
    this.retry += 1;
    this.timer = window.setTimeout(() => this.connect(), delay);
  }
}
