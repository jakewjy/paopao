import type { ServerEvent } from "./ws";

/**
 * 小程序联机事件的总线。
 *
 * WebSocket 只有 App 里一个实例；小程序页面可能没打开，也可能刚打开。
 * App 把 `game:*` 事件转到这里，页面订阅后自己维护房间状态，
 * 不需要把整棵事件处理链塞进 App 的 useCallback 依赖里。
 */
type Listener = (event: ServerEvent) => void;

const listeners = new Set<Listener>();

export function subscribeGameEvents(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function publishGameEvent(event: ServerEvent): void {
  for (const listener of [...listeners]) {
    try {
      listener(event);
    } catch (error) {
      console.error("处理小程序事件失败", error);
    }
  }
}
