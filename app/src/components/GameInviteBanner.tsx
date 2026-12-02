import type { MiniGameInvite } from "../types.ts";
import { findMiniGame } from "../../../shared/miniapps.ts";
import { Avatar } from "./Avatar.tsx";
import { Icon } from "./Icon.tsx";

/**
 * 好友从「小程序 → 联机」发来的对战邀请。
 *
 * 不占用聊天消息：邀请只在对方愿意时打开小程序并自动加入房间；
 * 拒绝或关闭都会告诉房主，不会让对面一直干等。
 */
export function GameInviteBanner({
  invite,
  onAccept,
  onDecline,
}: {
  invite: MiniGameInvite | null;
  onAccept: () => void;
  onDecline: () => void;
}) {
  if (!invite) return null;
  const game = findMiniGame(invite.gameId);
  return (
    <div className="game-invite-banner" role="dialog" aria-label="游戏对战邀请">
      <div className="game-invite-glow" aria-hidden="true" />
      <span className="game-invite-icon">
        <Icon name="gamepad" size={20} />
      </span>
      <div className="game-invite-copy">
        <div className="game-invite-from">
          <Avatar user={invite.from} size={26} online showMood={false} />
          <b>{invite.from.name}</b>
          <span>邀请你</span>
        </div>
        <p>
          来一局 <b>{game?.name ?? "小游戏"}</b>
          <em>房间码 {invite.code}</em>
        </p>
      </div>
      <div className="game-invite-actions">
        <button className="ghost-btn small" onClick={onDecline}>
          下次吧
        </button>
        <button className="primary-btn small" onClick={onAccept}>
          接受
        </button>
      </div>
      <button
        className="game-invite-close"
        onClick={onDecline}
        aria-label="关闭邀请"
      >
        <Icon name="close" size={14} />
      </button>
    </div>
  );
}
