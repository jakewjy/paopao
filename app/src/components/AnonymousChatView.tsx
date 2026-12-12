import { useCallback, useEffect, useRef, useState } from "react";
import type { ChatSocket, ServerEvent } from "../ws.ts";
import { Icon } from "./Icon";
import { Modal } from "./Modal";

type Phase = "idle" | "waiting" | "chat" | "left";

type Line = {
  id: string;
  text: string;
  mine: boolean;
  system?: boolean;
  at?: number;
};

type Props = {
  getSocket: () => ChatSocket | null;
  onClose: () => void;
  onNotice: (text: string) => void;
};

function lineId(): string {
  return `anon_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function timeLabel(at?: number): string {
  if (!at) return "";
  return new Date(at).toLocaleTimeString("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** 匿名聊天初版：随机昵称匹配一个陌生人，聊完即散，不落盘、不显示真实身份。 */
export function AnonymousChatView({ getSocket, onClose, onNotice }: Props) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [alias, setAlias] = useState("");
  const [peerAlias, setPeerAlias] = useState("");
  const [lines, setLines] = useState<Line[]>([]);
  const [draft, setDraft] = useState("");
  const endRef = useRef<HTMLDivElement>(null);

  // 父组件每次 render 都可能换掉这两个函数；事件订阅只装一次，取最新引用。
  const getSocketRef = useRef(getSocket);
  const noticeRef = useRef(onNotice);
  getSocketRef.current = getSocket;
  noticeRef.current = onNotice;

  const emit = useCallback((type: string, extra: Record<string, unknown> = {}) => {
    const socket = getSocketRef.current();
    if (!socket) {
      noticeRef.current("还没连上服务器，稍等一下");
      return;
    }
    socket.send({ type, ...extra });
  }, []);

  useEffect(() => {
    const socket = getSocketRef.current();
    if (!socket) return;
    const off = socket.addListener((event: ServerEvent) => {
      switch (event.type) {
        case "anon:waiting":
          setAlias(String(event.selfAlias ?? ""));
          setPhase("waiting");
          break;
        case "anon:matched":
          setAlias(String(event.selfAlias ?? ""));
          setPeerAlias(String(event.peerAlias ?? "陌生人"));
          setLines([
            {
              id: lineId(),
              text: `已和 ${String(event.peerAlias ?? "陌生人")} 连上 · 聊完即散`,
              mine: false,
              system: true,
            },
          ]);
          setDraft("");
          setPhase("chat");
          break;
        case "anon:message":
          setLines((prev) => [
            ...prev,
            {
              id: lineId(),
              text: String(event.text ?? ""),
              mine: false,
              at: Number(event.at ?? Date.now()),
            },
          ]);
          break;
        case "anon:partner-left":
          setLines((prev) => [
            ...prev,
            { id: lineId(), text: "对方离开了，可以再换一个", mine: false, system: true },
          ]);
          setPhase("left");
          break;
        case "anon:stopped":
          setPhase("idle");
          break;
        case "anon:error":
          noticeRef.current(String(event.message ?? "出错了，再试一次"));
          break;
        default:
          break;
      }
    });
    return () => {
      off();
      getSocketRef.current()?.send({ type: "anon:stop" });
    };
  }, []);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "nearest" });
  }, [lines, phase]);

  const start = () => {
    setLines([]);
    setPeerAlias("");
    emit("anon:find");
  };

  const send = () => {
    const text = draft.trim();
    if (!text || phase !== "chat") return;
    emit("anon:send", { text });
    setLines((prev) => [
      ...prev,
      { id: lineId(), text, mine: true, at: Date.now() },
    ]);
    setDraft("");
  };

  const skip = () => {
    setLines([]);
    setPeerAlias("");
    emit("anon:next");
  };

  const finish = () => {
    setLines([]);
    setPeerAlias("");
    emit("anon:stop");
  };

  return (
    <Modal
      open
      title="匿名聊天"
      subtitle="随机连上一个陌生人 · 不显示昵称头像，聊完即散"
      onClose={onClose}
      width="lg"
    >
      <div className="anon-chat">
        <div className="anon-notice">
          <Icon name="shield" size={16} />
          <span>
            对方只看到随机昵称，消息不保存、不在聊天列表留痕。请友善聊天。
          </span>
        </div>

        {phase === "idle" && (
          <div className="anon-intro">
            <div className="anon-intro-icon">
              <Icon name="message" size={38} />
            </div>
            <h3>想找个陌生人聊聊？</h3>
            <p>
              点开始后会给你一个临时昵称，系统帮你匹配一个也在等待的人。
              <br />
              聊不来就「换一个」，不想聊了「结束」即可。
            </p>
            <button className="anon-primary" onClick={start}>
              <Icon name="spark" size={17} />
              开始匹配
            </button>
          </div>
        )}

        {phase === "waiting" && (
          <div className="anon-intro">
            <div className="anon-pulse">
              <span />
              <span />
              <span />
            </div>
            <h3>正在找人聊天…</h3>
            <p>
              你的临时昵称是 <strong>{alias}</strong>
              <br />
              有人加入就会立刻连上
            </p>
            <button className="anon-ghost" onClick={finish}>
              取消匹配
            </button>
          </div>
        )}

        {(phase === "chat" || phase === "left") && (
          <div className="anon-session">
            <div className="anon-peer">
              <span className="anon-peer-avatar">?</span>
              <span className="anon-peer-info">
                <strong>{peerAlias || "陌生人"}</strong>
                <small>{phase === "left" ? "对方已离开" : "临时匿名伙伴"}</small>
              </span>
              <span className="anon-self">你是 {alias}</span>
              <button className="anon-ghost small" onClick={skip}>
                <Icon name="refresh" size={15} />
                换一个
              </button>
              <button className="anon-ghost small" onClick={finish}>
                结束
              </button>
            </div>

            <div className="anon-lines">
              {lines.map((line) =>
                line.system ? (
                  <div className="anon-line system" key={line.id}>
                    {line.text}
                  </div>
                ) : (
                  <div
                    className={`anon-line${line.mine ? " mine" : ""}`}
                    key={line.id}
                  >
                    <span className="anon-bubble">{line.text}</span>
                    <time>{timeLabel(line.at)}</time>
                  </div>
                ),
              )}
              <div ref={endRef} />
            </div>

            <div className="anon-composer">
              <textarea
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (
                    event.key === "Enter" &&
                    !event.shiftKey &&
                    !event.nativeEvent.isComposing
                  ) {
                    event.preventDefault();
                    send();
                  }
                }}
                placeholder={phase === "chat" ? "说点什么…（Enter 发送）" : "对方已离开，点「换一个」继续"}
                disabled={phase !== "chat"}
                maxLength={500}
                rows={2}
              />
              <button
                className="anon-send"
                onClick={send}
                disabled={phase !== "chat" || !draft.trim()}
                aria-label="发送"
              >
                <Icon name="send" size={18} />
              </button>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}
