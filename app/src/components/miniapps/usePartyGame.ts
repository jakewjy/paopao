import { useCallback, useEffect, useRef, useState } from "react";
import { subscribeGameEvents } from "../../gameBus.ts";
import type { ServerEvent } from "../../ws.ts";
import type {
  DrawStroke,
  PartyGameId,
  PartyRoomView,
} from "../../../../shared/party.ts";

export type PartyQueueState = {
  gameId: PartyGameId;
  size: number;
  needed: number;
};

export type PartyDrawEvent = {
  roomId: string;
  strokeId: string;
  userId: string;
  color: string;
  width: number;
  tool: "pen" | "eraser";
  points: Array<{ x: number; y: number }>;
  done: boolean;
  seq: number;
};

export type PartyController = {
  room: PartyRoomView | null;
  drawEvent: PartyDrawEvent | null;
  create: () => void;
  join: (code: string) => void;
  leave: () => void;
  ready: () => void;
  start: () => void;
  chat: (text: string) => void;
  draw: (stroke: {
    points: Array<{ x: number; y: number }>;
    color: string;
    width: number;
    tool: "pen" | "eraser";
    done?: boolean;
  }) => void;
  undo: () => void;
  action: (targetId: string) => void;
  bid: (call: boolean) => void;
  play: (cardIds: string[]) => void;
  pass: () => void;
  unoPlay: (cardId: string, color?: string) => void;
  unoDraw: () => void;
  answerTrivia: (index: number) => void;
  bingoMark: (number: number) => void;
  battleshipFire: (row: number, col: number) => void;
  rematch: () => void;
  quick: () => void;
  cancelQueue: () => void;
  queue: PartyQueueState | null;
  sync: () => void;
};

export function usePartyGame({
  gameId,
  sendEvent,
  onNotice,
}: {
  gameId: PartyGameId;
  sendEvent: (event: ServerEvent) => void;
  onNotice: (text: string) => void;
}): PartyController {
  const [room, setRoom] = useState<PartyRoomView | null>(null);
  const [drawEvent, setDrawEvent] = useState<PartyDrawEvent | null>(null);
  const [queue, setQueue] = useState<PartyQueueState | null>(null);
  const roomRef = useRef<PartyRoomView | null>(null);
  const sendRef = useRef(sendEvent);
  const noticeRef = useRef(onNotice);
  const drawSeqRef = useRef(0);
  sendRef.current = sendEvent;
  noticeRef.current = onNotice;
  roomRef.current = room;

  useEffect(() => {
    const unsubscribe = subscribeGameEvents((event) => {
      if (event.type === "game:party-room" && event.room) {
        const next = event.room as PartyRoomView;
        if (next.gameId !== gameId) {
          // 已经在一个别的派对房间里，进入这个游戏时先退出旧房间，
          // 避免服务端一直提示「你已经在派对房间里」。
          sendRef.current({ type: "game:party-leave", roomId: next.id });
          return;
        }
        setQueue(null);
        setRoom(next);
        return;
      }
      if (event.type === "game:party-draw") {
        const payload = event as unknown as PartyDrawEvent;
        if (payload.roomId !== roomRef.current?.id) return;
        drawSeqRef.current += 1;
        setDrawEvent({ ...payload, seq: drawSeqRef.current });
        return;
      }
      if (event.type === "game:party-queue") {
        if (event.gameId !== gameId) return;
        if (event.canceled || Number(event.size) <= 0) {
          setQueue(null);
          return;
        }
        setQueue({
          gameId,
          size: Number(event.size) || 0,
          needed: Number(event.needed) || 0,
        });
        return;
      }
      if (event.type === "game:party-closed") {
        if (event.roomId === roomRef.current?.id || !event.roomId) {
          setRoom(null);
        }
      }
    });
    // 断线重连/进入页面时补拉一次；没有房间时服务端不会响应。
    const timer = window.setTimeout(() => {
      sendRef.current({ type: "game:party-sync" });
    }, 80);
    return () => {
      window.clearTimeout(timer);
      unsubscribe();
    };
  }, [gameId]);

  // 注意：离开派对页面（回聊天/大厅）时不能自动退出房间。
  // 房主要能先把房间码发给朋友、再回来等人；只有明确点「离开房间」才退房。

  const send = useCallback((payload: Record<string, unknown>) => {
    sendRef.current(payload as ServerEvent);
  }, []);

  const create = useCallback(() => {
    send({ type: "game:party-create", gameId });
  }, [gameId, send]);

  const join = useCallback(
    (code: string) => {
      const trimmed = code.trim().toUpperCase();
      if (!trimmed) {
        noticeRef.current("先输入房间码");
        return;
      }
      send({ type: "game:party-join", code: trimmed });
    },
    [send],
  );

  const leave = useCallback(() => {
    const current = roomRef.current;
    if (current) send({ type: "game:party-leave", roomId: current.id });
    setRoom(null);
  }, [send]);

  const ready = useCallback(() => {
    const current = roomRef.current;
    if (current) send({ type: "game:party-ready", roomId: current.id });
  }, [send]);

  const start = useCallback(() => {
    const current = roomRef.current;
    if (current) send({ type: "game:party-start", roomId: current.id });
  }, [send]);

  const chat = useCallback(
    (text: string) => {
      const current = roomRef.current;
      if (!current || !text.trim()) return;
      send({
        type: "game:party-chat",
        roomId: current.id,
        text: text.trim().slice(0, 120),
      });
    },
    [send],
  );

  const draw = useCallback(
    (stroke: {
      points: Array<{ x: number; y: number }>;
      color: string;
      width: number;
      tool: "pen" | "eraser";
      done?: boolean;
    }) => {
      const current = roomRef.current;
      if (!current || !stroke.points.length) return;
      send({
        type: "game:party-draw",
        roomId: current.id,
        points: stroke.points,
        color: stroke.color,
        width: stroke.width,
        tool: stroke.tool,
        done: Boolean(stroke.done),
      });
    },
    [send],
  );

  const undo = useCallback(() => {
    const current = roomRef.current;
    if (current) send({ type: "game:party-undo", roomId: current.id });
  }, [send]);

  const action = useCallback(
    (targetId: string) => {
      const current = roomRef.current;
      if (current) send({ type: "game:party-action", roomId: current.id, targetId });
    },
    [send],
  );

  const bid = useCallback(
    (call: boolean) => {
      const current = roomRef.current;
      if (current) send({ type: "game:party-bid", roomId: current.id, call });
    },
    [send],
  );

  const play = useCallback(
    (cardIds: string[]) => {
      const current = roomRef.current;
      if (current) send({ type: "game:party-play", roomId: current.id, cardIds });
    },
    [send],
  );

  const pass = useCallback(() => {
    const current = roomRef.current;
    if (current) send({ type: "game:party-pass", roomId: current.id });
  }, [send]);

  const unoPlay = useCallback(
    (cardId: string, color?: string) => {
      const current = roomRef.current;
      if (current) {
        send({
          type: "game:party-uno-play",
          roomId: current.id,
          cardId,
          ...(color ? { color } : {}),
        });
      }
    },
    [send],
  );

  const unoDraw = useCallback(() => {
    const current = roomRef.current;
    if (current) send({ type: "game:party-uno-draw", roomId: current.id });
  }, [send]);

  const answerTrivia = useCallback(
    (index: number) => {
      const current = roomRef.current;
      if (current) {
        send({ type: "game:party-trivia-answer", roomId: current.id, index });
      }
    },
    [send],
  );

  const bingoMark = useCallback(
    (number: number) => {
      const current = roomRef.current;
      if (current) {
        send({ type: "game:party-bingo-mark", roomId: current.id, number });
      }
    },
    [send],
  );

  const battleshipFire = useCallback(
    (row: number, col: number) => {
      const current = roomRef.current;
      if (current) {
        send({ type: "game:party-battleship-fire", roomId: current.id, row, col });
      }
    },
    [send],
  );

  const rematch = useCallback(() => {
    const current = roomRef.current;
    if (current) send({ type: "game:party-rematch", roomId: current.id });
  }, [send]);

  const quick = useCallback(() => {
    send({ type: "game:party-quick", gameId });
  }, [gameId, send]);

  const cancelQueue = useCallback(() => {
    send({ type: "game:party-quick-cancel", gameId });
    setQueue(null);
  }, [gameId, send]);

  const sync = useCallback(() => {
    send({ type: "game:party-sync" });
  }, [send]);

  return {
    room,
    drawEvent,
    create,
    join,
    leave,
    ready,
    start,
    chat,
    draw,
    undo,
    action,
    bid,
    play,
    pass,
    unoPlay,
    unoDraw,
    answerTrivia,
    bingoMark,
    battleshipFire,
    rematch,
    quick,
    cancelQueue,
    queue,
    sync,
  };
}
