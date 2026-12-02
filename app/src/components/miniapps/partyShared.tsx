import { useEffect, useRef, useState } from "react";
import type { User } from "../../types.ts";
import type { MiniGameDefinition } from "../../../../shared/miniapps.ts";
import type {
  PartyChatMessage,
  PartyRoomView,
} from "../../../../shared/party.ts";
import { Avatar } from "../Avatar.tsx";
import { Icon } from "../Icon.tsx";
import type { PartyController } from "./usePartyGame.ts";
import "./party.css";

function copyText(text: string, onDone: (message: string) => void): void {
  const fallback = () => {
    try {
      const area = document.createElement("textarea");
      area.value = text;
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      document.execCommand("copy");
      area.remove();
      onDone("已复制");
    } catch {
      onDone("复制失败，请手动选择");
    }
  };
  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(text).then(() => onDone("已复制"), fallback);
  } else {
    fallback();
  }
}

export function PartyLobby({
  game,
  me,
  controller,
  onNotice,
  onBack,
}: {
  game: MiniGameDefinition;
  me: User;
  controller: PartyController;
  onNotice: (text: string) => void;
  /** 收起房间但不退出；离开页面后房间码仍然有效。 */
  onBack?: () => void;
}) {
  const [code, setCode] = useState("");
  const room = controller.room;
  if (!room) {
    return (
      <div className="party-lobby party-lobby-empty" data-testid="party-lobby">
        <div className="party-lobby-hero">
          <span className="party-lobby-icon">
            <Icon name="users" size={30} />
          </span>
          <div>
            <span className="eyebrow">PARTY ROOM</span>
            <h3>{game.name} · 多人房间</h3>
            <p>{game.description}</p>
          </div>
        </div>
        <div className="party-lobby-actions">
          <button className="primary-btn" onClick={controller.create}>
            <Icon name="plus" size={16} />
            创建房间
          </button>
          {controller.queue ? (
            <div className="party-queue" data-testid="party-queue">
              <span>
                匹配中 {controller.queue.size}/{controller.queue.needed}
                <small>{game.name} · 凑齐自动开局</small>
              </span>
              <button className="ghost-btn small" onClick={controller.cancelQueue}>
                取消
              </button>
            </div>
          ) : (
            <button
              className="ghost-btn party-quick-btn"
              onClick={controller.quick}
              data-testid="party-quick"
              title="自动匹配队友，凑齐人数直接开局"
            >
              <Icon name="users" size={16} />
              快速匹配
            </button>
          )}
          <form
            className="party-join-form"
            onSubmit={(event) => {
              event.preventDefault();
              controller.join(code);
            }}
          >
            <input
              value={code}
              onChange={(event) =>
                setCode(
                  event.target.value
                    .toUpperCase()
                    .replace(/[^A-Z0-9]/g, "")
                    .slice(0, 5),
                )
              }
              placeholder="输入 5 位房间码"
              aria-label="派对房间码"
              autoComplete="off"
              spellCheck={false}
            />
            <button className="ghost-btn" type="submit" disabled={code.length < 4}>
              加入
            </button>
          </form>
        </div>
        <p className="party-lobby-note">
          {game.party
            ? `${game.party.min}–${game.party.max} 人一起玩，房主创建后把房间码发给朋友。`
            : "多人一起玩，房主创建后把房间码发给朋友。"}
        </p>
      </div>
    );
  }

  if (room.status !== "waiting") return null;
  const self = room.players.find((player) => player.id === me.id);
  const isHost = room.hostId === me.id;
  const enough = room.players.length >= room.minPlayers;
  return (
    <div className="party-lobby" data-testid="party-waiting">
      <div className="party-lobby-head">
        <div>
          <span className="eyebrow">ROOM READY</span>
          <h3>{game.name} · 等待玩家</h3>
          <p>
            {room.players.length}/{room.maxPlayers} 人 · 至少 {room.minPlayers} 人开始
          </p>
        </div>
        <div className="party-lobby-head-actions">
          {onBack ? (
            <button className="ghost-btn small" onClick={onBack}>
              <Icon name="back" size={14} />
              收起
            </button>
          ) : null}
          <button
            className="ghost-btn small"
            onClick={controller.leave}
            title="退出后房间码会失效"
          >
            离开房间
          </button>
        </div>
      </div>
      <div className="party-code-row">
        <span className="party-code-label">房间码</span>
        <strong className="party-code">{room.code}</strong>
        <button
          className="ghost-btn small"
          onClick={() => copyText(room.code, onNotice)}
        >
          <Icon name="copy" size={14} />
          复制
        </button>
        <button
          className="ghost-btn small"
          onClick={() =>
            copyText(
              `来泡泡玩${game.name}，房间码 ${room.code}，打开小程序 → ${game.name} → 加入房间。`,
              onNotice,
            )
          }
        >
          <Icon name="link" size={14} />
          复制邀请
        </button>
      </div>
      <p className="party-keep-note">
        复制后可以直接返回聊天发给朋友，房间会在后台保留；只有点「离开房间」才会退房。
      </p>
      <div className="party-player-grid">
        {room.players.map((player) => (
          <div className="party-player-card" key={player.id}>
            <Avatar user={player} size={38} online={player.online} showMood={false} />
            <span>
              <b>
                {player.name}
                {player.id === room.hostId ? <em>房主</em> : null}
                {player.id === me.id ? <em>我</em> : null}
              </b>
              <small>{player.ready ? "已准备" : "等待准备"}</small>
            </span>
            {player.id === room.hostId ? (
              <Icon name="crown" size={15} />
            ) : (
              <i className={`party-ready-dot${player.ready ? " on" : ""}`} />
            )}
          </div>
        ))}
        {Array.from({ length: Math.max(0, room.minPlayers - room.players.length) }).map(
          (_, index) => (
            <div className="party-player-card empty" key={`empty-${index}`}>
              <span className="party-empty-avatar">
                <Icon name="users" size={17} />
              </span>
              <span>
                <b>等待玩家</b>
                <small>把房间码发出去</small>
              </span>
            </div>
          ),
        )}
      </div>
      <div className="party-lobby-foot">
        <button
          className={`ghost-btn small${self?.ready ? " active" : ""}`}
          onClick={controller.ready}
        >
          {self?.ready ? "取消准备" : "准备"}
        </button>
        {isHost ? (
          <button
            className="primary-btn"
            onClick={controller.start}
            disabled={!enough}
            title={enough ? "开始游戏" : `还需要 ${room.minPlayers - room.players.length} 人`}
          >
            <Icon name="play" size={15} />
            {enough
              ? "开始游戏"
              : `还差 ${room.minPlayers - room.players.length} 人`}
          </button>
        ) : (
          <span className="party-wait-host">等房主开始游戏…</span>
        )}
      </div>
    </div>
  );
}

export function usePartyCountdown(endsAt: number | null): number | null {
  const [left, setLeft] = useState<number | null>(() =>
    endsAt ? Math.max(0, Math.ceil((endsAt - Date.now()) / 1000)) : null,
  );
  useEffect(() => {
    if (!endsAt) {
      setLeft(null);
      return;
    }
    const tick = () => setLeft(Math.max(0, Math.ceil((endsAt - Date.now()) / 1000)));
    tick();
    const timer = window.setInterval(tick, 250);
    return () => window.clearInterval(timer);
  }, [endsAt]);
  return left;
}

export function PartyTopBar({
  room,
  onLeave,
  onBack,
  onRematch,
}: {
  room: PartyRoomView;
  onLeave: () => void;
  /** 收起房间去发房间码，不退出房间。 */
  onBack?: () => void;
  /** 房主在结算后发起再来一局。 */
  onRematch?: () => void;
}) {
  const left = usePartyCountdown(room.phaseEndsAt);
  return (
    <div className="party-topbar">
      <div className="party-topbar-phase">
        <span className="party-live-dot" />
        <strong>{room.phaseLabel}</strong>
        {left !== null ? <em>{left}s</em> : null}
      </div>
      <span className="party-topbar-code">房间 {room.code}</span>
      {onRematch && room.status === "finished" ? (
        <button className="primary-btn small" onClick={onRematch}>
          <Icon name="refresh" size={14} />
          再来一局
        </button>
      ) : null}
      {onBack ? (
        <button className="ghost-btn small" onClick={onBack}>
          <Icon name="back" size={14} />
          收起
        </button>
      ) : null}
      <button
        className="ghost-btn small"
        onClick={onLeave}
        title="退出后房间码会失效"
      >
        离开房间
      </button>
    </div>
  );
}

export function PartyPlayers({
  room,
  me,
  compact = false,
}: {
  room: PartyRoomView;
  me: User;
  compact?: boolean;
}) {
  return (
    <div className={`party-players${compact ? " compact" : ""}`}>
      {room.players.map((player) => {
        const dead = room.werewolf ? player.alive === false : false;
        return (
          <div
            className={`party-player-pill${player.id === me.id ? " me" : ""}${
              dead ? " dead" : ""
            }`}
            key={player.id}
          >
            <Avatar user={player} size={compact ? 22 : 26} online={player.online} showMood={false} />
            <span>
              <b>{player.name}</b>
              <small>
                {room.gameId === "werewolf"
                  ? dead
                    ? "已出局"
                    : player.online
                      ? "在线"
                      : "离线"
                  : `${player.score} 分`}
                {room.werewolf?.votes[player.id]
                  ? ` · ${room.werewolf.votes[player.id]} 票`
                  : ""}
              </small>
            </span>
          </div>
        );
      })}
    </div>
  );
}

export function PartyChat({
  room,
  me,
  onSend,
  placeholder = "说点什么…",
  disabled = false,
  title = "房间聊天",
}: {
  room: PartyRoomView;
  me: User;
  onSend: (text: string) => void;
  placeholder?: string;
  disabled?: boolean;
  title?: string;
}) {
  const [text, setText] = useState("");
  const scrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [room.chat.length]);
  const messages: PartyChatMessage[] = room.chat;
  return (
    <section className="party-chat">
      <header>
        <span>{title}</span>
        <small>{messages.length} 条</small>
      </header>
      <div className="party-chat-list" ref={scrollRef} data-testid="party-chat-list">
        {messages.map((message) => (
          <div
            className={`party-chat-line party-chat-${message.kind}${
              message.userId === me.id ? " me" : ""
            }`}
            key={message.id}
          >
            {message.name ? <b>{message.name}</b> : <span>系统</span>}
            <p>{message.text}</p>
          </div>
        ))}
      </div>
      <form
        className="party-chat-form"
        onSubmit={(event) => {
          event.preventDefault();
          const value = text.trim();
          if (!value) return;
          onSend(value);
          setText("");
        }}
      >
        <input
          value={text}
          onChange={(event) => setText(event.target.value.slice(0, 120))}
          placeholder={placeholder}
          aria-label={placeholder}
          disabled={disabled}
        />
        <button className="primary-btn small" type="submit" disabled={disabled || !text.trim()}>
          发送
        </button>
      </form>
    </section>
  );
}
