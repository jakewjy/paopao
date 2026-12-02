import { useState } from "react";
import type {
  MiniGameDefinition,
  MiniGameFriendSummary,
  MiniGameRoomView,
  MiniGameSide,
  MiniGamePlayer,
  MiniGameSocial,
  OnlineMiniGameId,
} from "../../types.ts";
import type { OnlineGameController } from "./useOnlineGame.ts";
import { Avatar } from "../Avatar.tsx";
import { Icon } from "../Icon.tsx";
import { MiniLevelBadge } from "./MiniLevelBadge.tsx";
import {
  miniGameRoomReasonText,
} from "../../../../shared/miniapps.ts";
import type { PingPongState } from "../../../../shared/pingpong.ts";

export function sideLabel(side: MiniGameSide | null): string {
  if (side === "black") return "执黑";
  if (side === "white") return "执白";
  return "未入座";
}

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
      document.body.removeChild(area);
      onDone("已复制");
    } catch {
      onDone("复制失败，请手动选择房间码");
    }
  };
  if (navigator.clipboard?.writeText) {
    navigator.clipboard
      .writeText(text)
      .then(() => onDone("已复制"))
      .catch(fallback);
  } else {
    fallback();
  }
}

function PlayerChip({
  player,
  side,
  online,
  active,
  me,
  level,
}: {
  player: MiniGamePlayer | null;
  side: MiniGameSide | null;
  online: boolean;
  active: boolean;
  me: boolean;
  level?: number;
}) {
  return (
    <div
      className={`online-player${active ? " active" : ""}${
        player ? "" : " empty"
      }`}
    >
      {player ? (
        <Avatar user={player} size={34} online={online} showMood={false} />
      ) : (
        <span className="online-player-empty">
          <Icon name="user" size={16} />
        </span>
      )}
      <span className="online-player-text">
        <b>
          {player ? player.name : "等待加入"}
          {me ? <em>你</em> : null}
        </b>
        <small>
          {level ? `Lv.${level} · ` : ""}
          {sideLabel(side)}
          {player && !online ? " · 掉线中" : ""}
        </small>
      </span>
      {active ? <span className="online-player-turn" /> : null}
    </div>
  );
}

export function OnlineRoomBar({
  room,
  me,
  social,
  onResign,
  onRematch,
  onLeave,
}: {
  room: MiniGameRoomView;
  me: { id: string };
  social: MiniGameSocial | null;
  onResign: () => void;
  onRematch: () => void;
  onLeave: () => void;
}) {
  const [confirmResign, setConfirmResign] = useState(false);
  const opponent = room.host.id === me.id ? room.guest : room.host;
  const opponentId = opponent?.id ?? "";
  const opponentPresent = Boolean(
    opponent && opponentId && opponentId !== "removed",
  );
  const opponentOnline = opponentPresent
    ? room.online[opponentId] !== false
    : false;
  const meVoted = room.rematchVotes.includes(me.id);
  const opponentVoted = Boolean(
    opponentId && room.rematchVotes.includes(opponentId),
  );
  const opponentSummary =
    social?.friends.find((friend) => friend.user.id === opponentId) ??
    social?.recentOpponents.find((friend) => friend.user.id === opponentId) ??
    null;
  const myLevel = social?.me.level.level;
  const isPong = room.gameId === "pong";
  const pongState = isPong ? (room.state as PingPongState) : null;
  const pongScore = pongState
    ? `黑 ${pongState.score.black} : ${pongState.score.white} 白`
    : "";
  const turnIsMine = room.status === "playing" && room.turnSide === room.mySide;
  const resultTitle =
    isPong && room.status === "playing"
      ? "先到 7 分获胜"
      : room.status !== "finished"
        ? turnIsMine
          ? "轮到你走"
          : "等待对方走棋"
        : room.winnerSide === null
          ? "和棋"
          : room.winnerSide === room.mySide
            ? "你赢了"
            : "你输了";

  return (
    <div className={`online-room-bar${room.status === "finished" ? " finished" : ""}`}>
      <div className="online-versus">
        <PlayerChip
          player={room.host}
          side={room.hostSide}
          online={room.online[room.host.id] !== false}
          active={
            room.status === "playing" &&
            !isPong &&
            room.turnSide === room.hostSide
          }
          me={room.host.id === me.id}
          level={
            room.host.id === me.id
              ? myLevel
              : room.host.id === opponentId
                ? opponentSummary?.level.level
                : undefined
          }
        />
        <span className="online-vs">
          <em>VS</em>
          <small>
            {isPong
              ? pongScore
              : room.moveCount > 0
                ? `${room.moveCount} 手`
                : "房间 " + room.code}
          </small>
        </span>
        <PlayerChip
          player={room.guest}
          side={room.guestSide}
          online={room.guest ? room.online[room.guest.id] !== false : false}
          active={
            room.status === "playing" &&
            !isPong &&
            room.guest !== null &&
            room.turnSide === room.guestSide
          }
          me={room.guest?.id === me.id}
          level={
            room.guest?.id === me.id
              ? myLevel
              : room.guest?.id === opponentId
                ? opponentSummary?.level.level
                : undefined
          }
        />
      </div>

      <div className="online-room-state">
        <strong>{resultTitle}</strong>
        <small>
          {isPong
            ? `${pongScore}${
                room.status === "finished"
                  ? ` · ${miniGameRoomReasonText(room.reason)}`
                  : " · 球越快越难接"
              }`
            : room.status === "finished"
              ? `${miniGameRoomReasonText(room.reason)}${
                  room.winnerSide === null ? "" : ` · 共 ${room.moveCount} 手`
                }`
              : room.turnSide === room.mySide
                ? "这是你的回合"
                : "对方思考中…"}
          {opponentSummary && opponentSummary.pair.matches > 0 ? (
            <>
              {" · 搭档 "}
              <MiniLevelBadge
                level={opponentSummary.partnerLevel.level}
                kind="partner"
                title={`你和 ${opponentSummary.user.name} 的搭档等级`}
              />
            </>
          ) : null}
        </small>
      </div>

      {!opponentOnline && room.status === "playing" ? (
        <p className="online-offline-hint">
          <Icon name="clock" size={14} />
          对方暂时掉线，90 秒内没有回来将判你获胜。
        </p>
      ) : null}

      <div className="online-room-actions">
        {room.status === "playing" ? (
          confirmResign ? (
            <span className="online-confirm">
              确定认输？
              <button
                className="ghost-btn small danger"
                onClick={() => {
                  setConfirmResign(false);
                  onResign();
                }}
              >
                认输
              </button>
              <button
                className="ghost-btn small"
                onClick={() => setConfirmResign(false)}
              >
                继续下
              </button>
            </span>
          ) : (
            <button
              className="ghost-btn small"
              onClick={() => setConfirmResign(true)}
            >
              认输
            </button>
          )
        ) : null}

        {room.status === "finished" ? (
          <>
            <button
              className="ghost-btn small"
              onClick={onRematch}
              disabled={meVoted || !opponentPresent}
            >
              <Icon name="refresh" size={13} />
              {!opponentPresent
                ? "对方已离开"
                : meVoted
                  ? "等待对方…"
                  : opponentVoted
                    ? "对方想再来一局"
                    : "再来一局"}
            </button>
            <button className="ghost-btn small" onClick={onLeave}>
              离开房间
            </button>
          </>
        ) : (
          <button className="ghost-btn small" onClick={onLeave}>
            离开
          </button>
        )}
      </div>
    </div>
  );
}

function FriendRow({
  friend,
  actionLabel,
  onAction,
  disabled = false,
  compact = false,
}: {
  friend: MiniGameFriendSummary;
  actionLabel: string;
  onAction: () => void;
  disabled?: boolean;
  compact?: boolean;
}) {
  return (
    <div className={`online-friend-row${compact ? " compact" : ""}`}>
      <Avatar
        user={friend.user}
        size={compact ? 28 : 34}
        online={friend.online}
        showMood={false}
      />
      <span className="online-friend-main">
        <b>
          {friend.user.name}
          {friend.online ? <i className="online-friend-dot" /> : null}
        </b>
        <small>
          <MiniLevelBadge
            level={friend.level.level}
            title={`${friend.level.title} · ${friend.level.xp} 经验`}
          />
          <span className="mini-badge-label">搭档</span>
          <MiniLevelBadge
            level={friend.partnerLevel.level}
            kind="partner"
            title={`搭档 ${friend.partnerLevel.title} · 一起玩过 ${friend.pair.matches} 局`}
          />
          {friend.pair.matches > 0
            ? `一起 ${friend.pair.matches} 局`
            : "还没一起玩过"}
        </small>
      </span>
      <button
        className="ghost-btn small online-invite-btn"
        onClick={onAction}
        disabled={disabled || !friend.online}
        title={friend.online ? `${actionLabel} ${friend.user.name}` : "对方不在线"}
      >
        {friend.online ? actionLabel : "离线"}
      </button>
    </div>
  );
}

export function OnlineLobby({
  game,
  online,
  social,
  me,
  onNotice,
}: {
  game: MiniGameDefinition;
  online: OnlineGameController;
  social: MiniGameSocial | null;
  me: { id: string };
  onNotice: (text: string) => void;
}) {
  const [code, setCode] = useState("");
  const [inviteOpen, setInviteOpen] = useState(false);
  const room = online.room;
  const friendList = social?.friends ?? [];
  const onlineFriends = friendList.filter((friend) => friend.online);
  const recentOpponents = (social?.recentOpponents ?? []).filter(
    (opponent) =>
      opponent.online &&
      !onlineFriends.some((friend) => friend.user.id === opponent.user.id),
  );
  const queueCount =
    online.lobby?.queues?.[game.id as OnlineMiniGameId] ?? 0;

  if (room && room.status === "waiting") {
    const inviteLine = `我在泡泡小程序等你下${game.name}，房间码 ${room.code}。打开 Paopao → 小程序 → ${game.name} → 联机 → 输入房间码。`;
    return (
      <div className="online-waiting">
        <span className="online-waiting-icon">
          <Icon name="gamepad" size={30} />
        </span>
        <div className="online-waiting-copy">
          <span className="eyebrow">ROOM READY</span>
          <h3>房间建好了，等朋友进来</h3>
          <p>把房间码发给朋友，或者直接邀请在线的泡泡好友。</p>
        </div>
        <div className="online-code">
          <span className="online-code-label">房间码</span>
          <strong>{room.code}</strong>
          <button
            className="ghost-btn compact"
            onClick={() => copyText(room.code, onNotice)}
          >
            <Icon name="copy" size={14} />
            复制
          </button>
        </div>
        <div className="online-waiting-actions">
          <button
            className="primary-btn"
            onClick={() => {
              setInviteOpen(true);
            }}
          >
            <Icon name="users" size={15} />
            邀请在线好友
          </button>
          <button
            className="ghost-btn"
            onClick={() => copyText(inviteLine, onNotice)}
          >
            <Icon name="link" size={14} />
            复制邀请语
          </button>
        </div>
        <div className="online-waiting-pulse" aria-hidden="true">
          <i />
          <i />
          <i />
          等待好友加入
        </div>
        <div className="online-waiting-friends">
          {onlineFriends.length === 0 ? (
            <p className="mini-muted-note">
              现在没有在线好友，把房间码发给对方也能加入。
            </p>
          ) : inviteOpen || onlineFriends.length <= 4 ? (
            onlineFriends.slice(0, 8).map((friend) => (
              <FriendRow
                key={friend.user.id}
                friend={friend}
                actionLabel="邀请"
                onAction={() => {
                  online.inviteFriend(friend.user.id);
                  onNotice(`已邀请 ${friend.user.name}`);
                }}
                disabled={online.busy}
                compact
              />
            ))
          ) : (
            <button
              className="ghost-btn small"
              onClick={() => setInviteOpen(true)}
            >
              查看 {onlineFriends.length} 位在线好友
            </button>
          )}
        </div>
        <button
          className="ghost-btn small online-cancel-room"
          onClick={online.leave}
        >
          取消房间
        </button>
      </div>
    );
  }

  return (
    <div className="online-lobby" data-testid="online-lobby">
      <div className="online-lobby-head">
        <span className="online-lobby-icon">
          <Icon name="gamepad" size={26} />
        </span>
        <div>
          <span className="eyebrow">PLAY TOGETHER</span>
          <h3>和好友实时下一局</h3>
          <p>
            快速匹配一位在线玩家，或者直接点好友「邀战」；棋局由泡泡实时同步，
            不用同时打开聊天。
          </p>
        </div>
        <span className="online-lobby-live">
          <i />
          {queueCount} 人在匹配
        </span>
      </div>

      <div className="online-lobby-grid">
        <section className="online-action-card match">
          <span className="online-action-icon">
            <Icon name="spark" size={20} />
          </span>
          <h4>快速匹配</h4>
          <p>和其他在线的泡泡玩家随机配对，开局即下。</p>
          {online.queued ? (
            <>
              <div className="online-queue">
                <span className="online-queue-dot" />
                正在为你寻找对手…
              </div>
              <button className="ghost-btn full" onClick={online.cancelQueue}>
                取消匹配
              </button>
            </>
          ) : (
            <button
              className="primary-btn full"
              onClick={online.queue}
              disabled={online.busy}
            >
              {online.busy ? "连接中…" : "开始匹配"}
            </button>
          )}
        </section>

        <section className="online-action-card create">
          <span className="online-action-icon">
            <Icon name="users" size={20} />
          </span>
          <h4>创建好友房</h4>
          <p>生成一个 5 位房间码，发给朋友，等对方进来。</p>
          <button
            className="ghost-btn full"
            onClick={() => online.createRoom()}
            disabled={online.busy}
          >
            {online.busy ? "创建中…" : "创建房间"}
          </button>
        </section>

        <section className="online-action-card join">
          <span className="online-action-icon">
            <Icon name="link" size={20} />
          </span>
          <h4>加入房间</h4>
          <p>输入朋友发来的房间码，加入 TA 的对局。</p>
          <form
            className="online-join-form"
            onSubmit={(event) => {
              event.preventDefault();
              online.joinRoom(code);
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
              placeholder="例如 K7M4Q"
              aria-label="房间码"
              autoComplete="off"
              spellCheck={false}
            />
            <button
              className="ghost-btn"
              type="submit"
              disabled={code.length < 4 || online.busy}
            >
              加入
            </button>
          </form>
        </section>
      </div>

      <section className="online-friends-panel">
        <header className="online-friends-head">
          <span>
            <Icon name="users" size={15} />
            在线好友
            <em>{social?.totals.onlineFriends ?? 0}</em>
          </span>
          <small>点「邀战」会直接建房并发出邀请</small>
        </header>
        {onlineFriends.length === 0 ? (
          <p className="mini-muted-note">
            现在没有在线好友，可以先快速匹配，或创建房间把房间码发给朋友。
          </p>
        ) : (
          <div className="online-friend-rows">
            {onlineFriends.slice(0, 6).map((friend) => (
              <FriendRow
                key={friend.user.id}
                friend={friend}
                actionLabel="邀战"
                onAction={() => online.createRoom(friend.user.id)}
                disabled={online.busy}
              />
            ))}
          </div>
        )}
        {recentOpponents.length > 0 ? (
          <div className="online-recent-opponents">
            <span className="online-recent-label">最近对手</span>
            {recentOpponents.slice(0, 4).map((opponent) => (
              <FriendRow
                key={opponent.user.id}
                friend={opponent}
                actionLabel="再战"
                onAction={() => online.createRoom(opponent.user.id)}
                disabled={online.busy}
                compact
              />
            ))}
          </div>
        ) : null}
      </section>

      <p className="online-lobby-foot">
        <Icon name="shield" size={13} />
        对局只保存在本次联机中，结束后自动把胜负记录到「我的战绩」和好友等级。
      </p>
    </div>
  );
}
