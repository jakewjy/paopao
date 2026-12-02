import { useCallback, useEffect, useRef, useState } from "react";
import * as api from "../../api.ts";
import { subscribeGameEvents } from "../../gameBus.ts";
import type {
  MiniGameLobbySnapshot,
  MiniGameRoomView,
  OnlineMiniGameId,
} from "../../types.ts";
import type { ServerEvent } from "../../ws.ts";

export type OnlineGameController = {
  lobby: MiniGameLobbySnapshot | null;
  room: MiniGameRoomView | null;
  queued: boolean;
  busy: boolean;
  queue: () => void;
  cancelQueue: () => void;
  createRoom: (inviteUserId?: string) => void;
  inviteFriend: (userId: string) => void;
  joinRoom: (code: string) => void;
  move: (payload: {
    index?: number;
    move?: unknown;
    from?: number;
    to?: number;
    x?: number;
  }) => void;
  resign: () => void;
  rematch: () => void;
  leave: () => void;
};

type Options = {
  gameId: OnlineMiniGameId;
  enabled: boolean;
  sendEvent: (event: ServerEvent) => void;
  onNotice: (text: string) => void;
  onFinished: () => void;
  autoJoinCode?: string | null;
  onAutoJoinConsumed?: () => void;
  /** 从好友等级卡直接「邀战」：打开页面后立刻建房并邀请这位好友。 */
  autoInviteUserId?: string | null;
  onAutoInviteConsumed?: () => void;
};

/**
 * 联机棋局的控制 hook：排队、建房、加入、落子和房间状态都在这里。
 *
 * 事件通过 gameBus 分发；页面关掉或切回人机时自动离开房间（服务端判对手胜），
 * 避免出现「人已经走了，对面还在等你落子」。
 */
export function useOnlineGame({
  gameId,
  enabled,
  sendEvent,
  onNotice,
  onFinished,
  autoJoinCode,
  onAutoJoinConsumed,
  autoInviteUserId,
  onAutoInviteConsumed,
}: Options): OnlineGameController {
  const [lobby, setLobby] = useState<MiniGameLobbySnapshot | null>(null);
  const [room, setRoom] = useState<MiniGameRoomView | null>(null);
  const [queued, setQueued] = useState(false);
  const [busy, setBusy] = useState(false);

  const roomRef = useRef<MiniGameRoomView | null>(null);
  /** 已经主动离开的房间：服务端随后补来的终局事件不要把人再拽回房间。 */
  const leftRoomIdsRef = useRef<Set<string>>(new Set());
  const sendRef = useRef(sendEvent);
  const noticeRef = useRef(onNotice);
  const finishedRef = useRef(onFinished);
  const joinConsumedRef = useRef(onAutoJoinConsumed);
  const inviteConsumedRef = useRef(onAutoInviteConsumed);
  const sentInviteRef = useRef<string | null>(null);
  const busyTimerRef = useRef<number | null>(null);

  sendRef.current = sendEvent;
  noticeRef.current = onNotice;
  finishedRef.current = onFinished;
  joinConsumedRef.current = onAutoJoinConsumed;
  inviteConsumedRef.current = onAutoInviteConsumed;

  const markBusy = useCallback((value: boolean, timeoutMs = 0) => {
    setBusy(value);
    if (busyTimerRef.current !== null) {
      window.clearTimeout(busyTimerRef.current);
      busyTimerRef.current = null;
    }
    if (value && timeoutMs > 0) {
      busyTimerRef.current = window.setTimeout(() => {
        busyTimerRef.current = null;
        setBusy(false);
      }, timeoutMs);
    }
  }, []);

  useEffect(() => {
    roomRef.current = room;
  }, [room]);

  useEffect(() => {
    if (!enabled) return;
    let alive = true;

    void api
      .fetchMiniGameLobby()
      .then((snapshot) => {
        if (alive) setLobby(snapshot);
      })
      .catch(() => undefined);

    // 页面刷新/断线重连后，如果服务端还留着我的对局，把它补回来。
    sendRef.current({ type: "game:sync" });

    const unsubscribe = subscribeGameEvents((event) => {
      switch (event.type) {
        case "game:lobby": {
          const snapshot = event.lobby as MiniGameLobbySnapshot | undefined;
          if (snapshot) setLobby(snapshot);
          break;
        }
        case "game:queued": {
          if (event.gameId !== gameId) return;
          setQueued(true);
          markBusy(false);
          break;
        }
        case "game:queue-canceled": {
          if (event.gameId !== gameId) return;
          setQueued(false);
          markBusy(false);
          break;
        }
        case "game:matched": {
          if (event.gameId !== gameId) return;
          setQueued(false);
          markBusy(false);
          break;
        }
        case "game:room":
        case "game:state":
        case "game:over": {
          const next = event.room as MiniGameRoomView | undefined;
          if (!next || next.gameId !== gameId) return;
          // 主动离开后服务端还会广播一次 game:over；别再显示成「你输了」。
          if (leftRoomIdsRef.current.has(next.id)) return;
          roomRef.current = next;
          setRoom(next);
          setQueued(false);
          markBusy(false);
          if (event.type === "game:over") {
            finishedRef.current();
          } else if (event.type === "game:room" && next.status !== "finished") {
            // 握手/重连补回房间时告诉服务端「我回到棋盘了」，取消掉线判负。
            sendRef.current({ type: "game:present", roomId: next.id });
          }
          break;
        }
        case "game:closed": {
          if (event.roomId) leftRoomIdsRef.current.delete(event.roomId);
          // 用函数式更新，保证能清掉同一批事件里刚到的 game:over。
          setRoom((previous) => {
            if (
              event.roomId &&
              previous &&
              previous.id !== event.roomId
            ) {
              return previous;
            }
            roomRef.current = null;
            return null;
          });
          markBusy(false);
          break;
        }
        case "game:error": {
          // 服务端拒绝了创建 / 加入 / 排队等操作（例如服务端还是旧版本，
          // 不认识新游戏）：立刻恢复按钮，别让「创建中…」挂 8 秒兜底，
          // 期间再点会看起来像没反应。Toast 由 App 统一提示。
          const requestType = String(event.requestType ?? "");
          markBusy(false);
          if (requestType === "game:queue") setQueued(false);
          break;
        }
        case "game:opponent": {
          const userId = String(event.userId ?? "");
          if (!userId) return;
          setRoom((previous) => {
            if (!previous || previous.id !== event.roomId) return previous;
            const next = {
              ...previous,
              online: {
                ...previous.online,
                [userId]: Boolean(event.online),
              },
            };
            roomRef.current = next;
            return next;
          });
          break;
        }
        case "game:started":
          noticeRef.current(
            `和 ${event.opponent?.name ?? "对手"} 的对局开始了`,
          );
          break;
        case "game:invite-declined":
          noticeRef.current(
            `${event.by?.name ?? "对方"} 暂时没空，把房间码发给朋友吧`,
          );
          break;
        default:
          break;
      }
    });

    return () => {
      alive = false;
      unsubscribe();
      if (busyTimerRef.current !== null) {
        window.clearTimeout(busyTimerRef.current);
        busyTimerRef.current = null;
      }
      const current = roomRef.current;
      if (current && current.status !== "finished") {
        sendRef.current({ type: "game:leave", roomId: current.id });
      }
      roomRef.current = null;
      setRoom(null);
      setQueued(false);
      markBusy(false);
    };
  }, [enabled, gameId, markBusy]);

  useEffect(() => {
    if (!enabled || !autoJoinCode) return;
    markBusy(true, 8000);
    sendRef.current({ type: "game:join", code: autoJoinCode });
    joinConsumedRef.current?.();
  }, [enabled, autoJoinCode, markBusy]);

  useEffect(() => {
    if (!enabled || !autoInviteUserId) return;
    const key = `${gameId}:${autoInviteUserId}`;
    if (sentInviteRef.current === key) return;
    sentInviteRef.current = key;
    markBusy(true, 8000);
    sendRef.current({
      type: "game:create",
      gameId,
      inviteUserId: autoInviteUserId,
    });
    inviteConsumedRef.current?.();
  }, [autoInviteUserId, enabled, gameId, markBusy]);

  const queue = useCallback(() => {
    markBusy(true, 8000);
    sendRef.current({ type: "game:queue", gameId });
  }, [gameId, markBusy]);

  const cancelQueue = useCallback(() => {
    sendRef.current({ type: "game:queue-cancel", gameId });
    setQueued(false);
    markBusy(false);
  }, [gameId, markBusy]);

  const createRoom = useCallback(
    (inviteUserId?: string) => {
      markBusy(true, 8000);
      sendRef.current({
        type: "game:create",
        gameId,
        ...(inviteUserId ? { inviteUserId } : {}),
      });
    },
    [gameId, markBusy],
  );

  const inviteFriend = useCallback(
    (userId: string) => {
      const current = roomRef.current;
      if (!current) return;
      sendRef.current({
        type: "game:invite",
        roomId: current.id,
        inviteUserId: userId,
      });
    },
    [],
  );

  const joinRoom = useCallback(
    (code: string) => {
      const trimmed = code.trim().toUpperCase();
      if (!trimmed) {
        noticeRef.current("先输入房间码");
        return;
      }
      markBusy(true, 8000);
      sendRef.current({ type: "game:join", code: trimmed });
    },
    [markBusy],
  );

  const move = useCallback((payload: {
    index?: number;
    move?: unknown;
    from?: number;
    to?: number;
    x?: number;
  }) => {
    const current = roomRef.current;
    if (!current) return;
    sendRef.current({ type: "game:move", roomId: current.id, ...payload });
  }, []);

  const resign = useCallback(() => {
    const current = roomRef.current;
    if (!current) return;
    sendRef.current({ type: "game:resign", roomId: current.id });
  }, []);

  const rematch = useCallback(() => {
    const current = roomRef.current;
    if (!current) return;
    sendRef.current({ type: "game:rematch", roomId: current.id });
  }, []);

  const leave = useCallback(() => {
    const current = roomRef.current;
    if (current) {
      leftRoomIdsRef.current.add(current.id);
      sendRef.current({ type: "game:leave", roomId: current.id });
    }
    roomRef.current = null;
    setRoom(null);
    setQueued(false);
    markBusy(false);
  }, [markBusy]);

  return {
    lobby,
    room,
    queued,
    busy,
    queue,
    cancelQueue,
    createRoom,
    inviteFriend,
    joinRoom,
    move,
    resign,
    rematch,
    leave,
  };
}
