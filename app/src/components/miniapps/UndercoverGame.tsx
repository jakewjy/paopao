import type { User } from "../../types.ts";
import type { PartyRoomView } from "../../../../shared/party.ts";
import type {
  UndercoverPhase,
  UndercoverRole,
  UndercoverView,
  UndercoverWinner,
} from "../../../../shared/undercover.ts";
import { Avatar } from "../Avatar.tsx";
import { Icon } from "../Icon.tsx";
import {
  PartyChat,
  PartyLobby,
  PartyTopBar,
  usePartyCountdown,
} from "./partyShared.tsx";
import { usePartyGame } from "./usePartyGame.ts";
import type { MiniGameProps } from "./types.ts";
import "./undercover.css";

const ROLE_LABEL: Record<UndercoverRole, string> = {
  civilian: "平民",
  undercover: "卧底",
};

type Outcome = "win" | "loss" | "neutral";

function roleLabel(role: UndercoverRole | null | undefined): string {
  return role ? ROLE_LABEL[role] : "身份同步中";
}

function winnerLabel(winner: UndercoverWinner | null): string {
  if (winner === "civilians") return "平民获胜";
  if (winner === "undercover") return "卧底获胜";
  return "本局结束";
}

function outcomeOf(
  role: UndercoverRole | null | undefined,
  winner: UndercoverWinner | null,
): Outcome {
  if (!role || !winner) return "neutral";
  return (winner === "undercover") === (role === "undercover") ? "win" : "loss";
}

function outcomeSentence(
  role: UndercoverRole | null,
  winner: UndercoverWinner | null,
): string {
  if (!role) return "正在同步你的身份…";
  if (!winner) return `你的身份：${ROLE_LABEL[role]}`;
  return `你的身份：${ROLE_LABEL[role]} · ${
    outcomeOf(role, winner) === "win" ? "你所在的阵营获胜" : "你所在的阵营惜败"
  }`;
}

function votesReceived(
  votes: Record<string, string>,
  targetId: string,
): number {
  return Object.values(votes).filter((id) => id === targetId).length;
}

function playerNameOf(
  room: PartyRoomView,
  playerId: string | null | undefined,
): string | null {
  if (!playerId) return null;
  return room.players.find((player) => player.id === playerId)?.name ?? null;
}

/** 谁是卧底：描述 → 投票 → 结算，词与身份只下发到本人。 */
export function UndercoverGame({
  game,
  me,
  sendEvent,
  onNotice,
  onBackToHub,
}: MiniGameProps) {
  const party = usePartyGame({ gameId: "undercover", sendEvent, onNotice });
  const room = party.room;

  if (!room || room.status === "waiting") {
    return (
      <div
        className="undercover-game undercover-game-lobby"
        data-testid="undercover-game"
      >
        <PartyLobby
          game={game}
          me={me}
          controller={party}
          onNotice={onNotice}
          onBack={onBackToHub}
        />
      </div>
    );
  }

  return (
    <UndercoverTable
      room={room}
      me={me}
      onLeave={party.leave}
      onAction={party.action}
      onChat={party.chat}
      onBack={onBackToHub}
      onRematch={party.rematch}
    />
  );
}

function UndercoverTable({
  room,
  me,
  onLeave,
  onAction,
  onChat,
  onBack,
  onRematch,
}: {
  room: PartyRoomView;
  me: User;
  onLeave: () => void;
  onAction: (targetId: string) => void;
  onChat: (text: string) => void;
  onBack?: () => void;
  onRematch: () => void;
}) {
  const undercover = room.undercover;
  const role = room.self.undercoverRole ?? null;
  const word = room.self.undercoverWord ?? "";
  const phase: UndercoverPhase = undercover?.phase ?? "describe";
  const finished = room.status === "finished" || phase === "ended";
  const aliveIds = undercover?.aliveIds ?? room.players.map((player) => player.id);
  const aliveCount = aliveIds.length;
  const votes = undercover?.votes ?? {};
  const selected = room.self.voteTargetId ?? votes[me.id] ?? null;
  const isAlive = aliveIds.includes(me.id);
  const round = undercover?.round ?? room.round;
  const isHost = room.hostId === me.id;
  const phaseClass = finished ? "ended" : phase;
  const chatDisabled = finished || !isAlive || !undercover;
  const chatPlaceholder = finished
    ? "本局已结束，等房主再来一局…"
    : !undercover
      ? "正在同步对局信息…"
      : !isAlive
        ? "你已出局，旁观本局讨论…"
        : phase === "describe"
          ? "用一句话描述你的词，别直接说出它…"
          : "说说你为什么怀疑 TA…";

  return (
    <div className="undercover-game" data-testid="undercover-game">
      <PartyTopBar
        room={room}
        onLeave={onLeave}
        onBack={onBack}
        onRematch={isHost ? onRematch : undefined}
      />

      <div className="undercover-meta" aria-label="对局公开信息">
        <span className="undercover-meta-item">
          <Icon name="users" size={13} />第 <b>{round}</b> 轮
        </span>
        <span className="undercover-meta-item">
          <Icon name="spark" size={13} />
          存活 <b>{aliveCount}</b> / {room.players.length}
        </span>
        <span className="undercover-meta-note">
          <Icon name="lock" size={11} />
          词与身份仅自己可见
        </span>
      </div>

      <div className="undercover-layout">
        <div className="undercover-main">
          <UndercoverWordCard
            role={role}
            word={word}
            isAlive={isAlive}
            round={round}
          />

          <section
            className={`undercover-phase undercover-phase-${phaseClass}`}
            aria-label="当前阶段"
          >
            <header className="undercover-section-head">
              <div>
                <span className="eyebrow">PHASE</span>
                <h3>{undercover ? room.phaseLabel : "正在同步对局"}</h3>
              </div>
              <UndercoverCountdown endsAt={room.phaseEndsAt} />
            </header>

            {!undercover ? (
              <p className="undercover-empty">正在同步对局信息，请稍候…</p>
            ) : phase === "describe" ? (
              <DescribePanel
                aliveCount={aliveCount}
                total={room.players.length}
                isAlive={isAlive}
              />
            ) : phase === "vote" ? (
              <VotePanel
                room={room}
                me={me}
                aliveIds={aliveIds}
                votes={votes}
                selected={selected}
                isAlive={isAlive}
                onAction={onAction}
              />
            ) : (
              <UndercoverResult
                room={room}
                me={me}
                undercover={undercover}
                role={role}
              />
            )}
          </section>

          <UndercoverPlayersGrid
            room={room}
            me={me}
            aliveIds={aliveIds}
            votes={votes}
            phase={phaseClass}
            selected={selected}
            undercover={undercover}
          />
        </div>

        <aside className="undercover-side">
          <div className="undercover-chat" data-testid="undercover-chat">
            <PartyChat
              room={room}
              me={me}
              onSend={onChat}
              placeholder={chatPlaceholder}
              disabled={chatDisabled}
              title="描述区"
            />
          </div>
          <p className="undercover-chat-hint">
            {finished
              ? "本局已结束，所有身份和词已经公开。"
              : !undercover
                ? "正在同步房间状态…"
                : !isAlive
                  ? "你已出局，可以旁观本局。"
                  : "描述别太直白，也别照抄别人的说法；给卧底留一点混淆空间。"}
          </p>
        </aside>
      </div>
    </div>
  );
}

function UndercoverCountdown({ endsAt }: { endsAt: number | null }) {
  const left = usePartyCountdown(endsAt);
  if (left === null) return null;
  return (
    <span
      className={`undercover-countdown${left <= 5 ? " is-urgent" : ""}`}
      data-testid="undercover-countdown"
      aria-label={`剩余 ${left} 秒`}
    >
      <Icon name="clock" size={12} />
      {left}s
    </span>
  );
}

function UndercoverWordCard({
  role,
  word,
  isAlive,
  round,
}: {
  role: UndercoverRole | null;
  word: string;
  isAlive: boolean;
  round: number;
}) {
  const roleClass = role ?? "unknown";
  const tip =
    role === "undercover"
      ? "你是卧底：听别人怎么描述，跟着说，但别露馅。"
      : role === "civilian"
        ? "你是平民：描述得刚刚好，帮同伴锁定卧底。"
        : "正在同步你的身份与词…";

  return (
    <section
      className={`undercover-word undercover-word-${roleClass}${
        isAlive ? "" : " is-dead"
      }`}
      data-testid="undercover-word"
      aria-label="我的词卡，仅自己可见"
    >
      <header className="undercover-word-head">
        <span className="undercover-word-privacy">
          <Icon name="lock" size={11} />
          仅自己可见
        </span>
        <span className="undercover-word-round">第 {round} 轮</span>
      </header>

      <div className="undercover-word-body">
        <span className="undercover-word-role">{roleLabel(role)}</span>
        <strong className="undercover-word-text">{word || "……"}</strong>
        <span className="undercover-word-caption">
          {role ? "你的词 · 别直接说出来" : "身份与词同步中…"}
        </span>
      </div>

      <footer className="undercover-word-foot">
        <span>{tip}</span>
        {isAlive ? null : <em>你已出局</em>}
      </footer>
    </section>
  );
}

function DescribePanel({
  aliveCount,
  total,
  isAlive,
}: {
  aliveCount: number;
  total: number;
  isAlive: boolean;
}) {
  return (
    <div className="undercover-describe">
      <div className="undercover-phase-copy">
        <h4>用一句话描述你的词</h4>
        <p>
          每个人在「描述区」说一句话，既不能直接说出词，也别描述得太像标准答案。倒计时结束后进入投票。
        </p>
      </div>

      <div className="undercover-tip">
        <span className="undercover-tip-icon">
          <Icon name="pencil" size={16} />
        </span>
        <div>
          <b>描述小提示</b>
          <p>先听上一位怎么说，再换一个角度补充；重复别人的描述容易被当成卧底。</p>
        </div>
      </div>

      <div className="undercover-describe-foot">
        <span>
          <Icon name="users" size={12} />
          存活 {aliveCount}/{total}
        </span>
        <span>
          <Icon name="message" size={12} />
          描述区{isAlive ? "可以发言" : "旁观中"}
        </span>
      </div>

      {isAlive ? null : (
        <p className="undercover-self-note">
          你已出局，身份与词已公开；本轮只能旁观。
        </p>
      )}
    </div>
  );
}

function VotePanel({
  room,
  me,
  aliveIds,
  votes,
  selected,
  isAlive,
  onAction,
}: {
  room: PartyRoomView;
  me: User;
  aliveIds: string[];
  votes: Record<string, string>;
  selected: string | null;
  isAlive: boolean;
  onAction: (targetId: string) => void;
}) {
  const alivePlayers = room.players.filter((player) =>
    aliveIds.includes(player.id),
  );
  const votedCount = alivePlayers.filter((player) =>
    Boolean(votes[player.id]),
  ).length;
  const targets = isAlive
    ? alivePlayers.filter((player) => player.id !== me.id)
    : [];
  const selectedName = playerNameOf(room, selected);
  const percent =
    alivePlayers.length > 0
      ? Math.round((votedCount / alivePlayers.length) * 100)
      : 0;

  return (
    <div
      className="undercover-vote"
      data-testid="undercover-vote"
      aria-label="投票找出卧底"
    >
      <div className="undercover-phase-copy">
        <h4>{isAlive ? "投票找出卧底" : "旁观投票"}</h4>
        <p>
          {isAlive
            ? "选出你最怀疑的人。自己不能投自己，投完还可以改票；所有存活玩家投完或倒计时结束就结算。"
            : "你已出局，不能参与本轮投票；可以看大家的投票去向。"}
        </p>
      </div>

      <div className="undercover-vote-progress">
        <div className="undercover-vote-progress-head">
          <span>
            <Icon name="checks" size={12} />
            已投票
          </span>
          <b>
            {votedCount}/{alivePlayers.length}
          </b>
        </div>
        <div
          className="undercover-progress"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={Math.max(1, alivePlayers.length)}
          aria-valuenow={votedCount}
          aria-label="已投票人数"
        >
          <i style={{ width: `${percent}%` }} />
        </div>
      </div>

      {isAlive ? (
        <>
          {selectedName ? (
            <p className="undercover-selected-note">
              <Icon name="check" size={14} />
              已投给 <b>{selectedName}</b>，可以继续改票。
            </p>
          ) : (
            <p className="undercover-vote-hint">
              <Icon name="flag" size={13} />
              还没投票，点下面的玩家投出你的一票。
            </p>
          )}

          <div
            className="undercover-vote-list"
            role="group"
            aria-label="选择投票对象"
          >
            {targets.map((player) => {
              const isSelected = player.id === selected;
              const received = votesReceived(votes, player.id);
              return (
                <button
                  key={player.id}
                  type="button"
                  className={`undercover-vote-target${
                    isSelected ? " is-selected" : ""
                  }`}
                  aria-pressed={isSelected}
                  aria-label={
                    isSelected
                      ? `已投给${player.name}，点击可改投`
                      : `投票给${player.name}`
                  }
                  onClick={() => onAction(player.id)}
                >
                  <Avatar
                    user={player}
                    size={34}
                    online={player.online}
                    showMood={false}
                  />
                  <span className="undercover-vote-target-main">
                    <b>{player.name}</b>
                    <small>
                      {isSelected
                        ? "已投给 TA · 可改投别人"
                        : `${received} 票 · 点击投给 TA`}
                    </small>
                  </span>
                  <span className="undercover-vote-target-action">
                    <Icon name={isSelected ? "check" : "flag"} size={13} />
                    {isSelected ? "已投" : "投票"}
                  </span>
                </button>
              );
            })}
          </div>

          {targets.length === 0 ? (
            <p className="undercover-empty">没有可投的玩家。</p>
          ) : null}

          <p className="undercover-vote-note">
            所有人投完会自动开票；如果平票，本轮无人出局。
          </p>
        </>
      ) : (
        <div className="undercover-waiting">
          <span className="undercover-waiting-icon">
            <Icon name="moon" size={21} />
          </span>
          <div>
            <h4>你已出局，正在旁观投票</h4>
            <p>玩家卡片上会显示每个人的投票去向和已投状态。</p>
          </div>
        </div>
      )}
    </div>
  );
}

function UndercoverPlayersGrid({
  room,
  me,
  aliveIds,
  votes,
  phase,
  selected,
  undercover,
}: {
  room: PartyRoomView;
  me: User;
  aliveIds: string[];
  votes: Record<string, string>;
  phase: UndercoverPhase;
  selected: string | null;
  undercover: UndercoverView | null;
}) {
  const eliminated = undercover?.eliminated ?? [];
  const isVoting = phase === "vote";

  return (
    <section
      className="undercover-players"
      data-testid="undercover-players"
      aria-label="玩家状态与投票"
    >
      <header className="undercover-section-head">
        <div>
          <span className="eyebrow">PLAYERS</span>
          <h3>
            玩家 · 存活 {aliveIds.length}/{room.players.length}
          </h3>
        </div>
        <span className="undercover-public-note">
          {phase === "ended" ? "身份已公开" : "出局后公开身份"}
        </span>
      </header>

      <div className="undercover-player-grid">
        {room.players.map((player) => {
          const alive = aliveIds.includes(player.id);
          const record = eliminated.find((item) => item.id === player.id);
          const voteTargetId = votes[player.id] ?? null;
          const voteTargetName = playerNameOf(room, voteTargetId);
          const received = isVoting ? votesReceived(votes, player.id) : 0;
          const selectedTarget = isVoting && selected === player.id;

          return (
            <article
              key={player.id}
              className={`undercover-player${alive ? " is-alive" : " is-out"}${
                player.id === me.id ? " is-me" : ""
              }${selectedTarget ? " is-selected-target" : ""}`}
              aria-label={`${player.name}${alive ? "，存活" : "，已出局"}${
                player.id === me.id ? "，我" : ""
              }`}
            >
              <div className="undercover-player-head">
                <Avatar
                  user={player}
                  size={36}
                  online={player.online}
                  showMood={false}
                />
                <span className="undercover-player-name">
                  <b title={player.name}>
                    {player.name}
                    {player.id === me.id ? <em>我</em> : null}
                    {player.id === room.hostId ? (
                      <Icon name="crown" size={11} />
                    ) : null}
                  </b>
                  <small>
                    {alive
                      ? isVoting
                        ? voteTargetId
                          ? "已投票"
                          : "待投票"
                        : "存活"
                      : "已出局"}
                  </small>
                </span>
                {isVoting && alive && received > 0 ? (
                  <span className="undercover-player-tally">
                    {received} 票
                  </span>
                ) : null}
              </div>

              {isVoting ? (
                <p className="undercover-player-vote">
                  <Icon
                    name={voteTargetId ? "check" : "clock"}
                    size={11}
                  />
                  <span>
                    {alive
                      ? voteTargetId
                        ? `投给 ${voteTargetName ?? "已离开的玩家"}`
                        : "还没投票"
                      : "不参与本轮投票"}
                  </span>
                </p>
              ) : null}

              {!alive && record ? (
                <div className="undercover-player-out">
                  <span className={`undercover-role-chip ${record.role}`}>
                    {ROLE_LABEL[record.role]}
                  </span>
                  <span className="undercover-player-word">
                    词 · {record.word || "—"}
                  </span>
                </div>
              ) : null}
            </article>
          );
        })}
      </div>

      <p className="undercover-player-legend">
        <Icon name="lock" size={11} />
        {phase === "ended"
          ? "结算后所有人的身份与词已在结算区公开。"
          : "存活玩家的身份不会提前公开；仅出局者显示公开身份与词。"}
      </p>
    </section>
  );
}

function UndercoverResult({
  room,
  me,
  undercover,
  role,
}: {
  room: PartyRoomView;
  me: User;
  undercover: UndercoverView;
  role: UndercoverRole | null;
}) {
  const winner = undercover.winner;
  const outcome = outcomeOf(role, winner);
  const revealed = undercover.revealed ?? [];
  const aliveIds = new Set(undercover.aliveIds);

  return (
    <section
      className={`undercover-result is-${outcome} winner-${winner ?? "none"}`}
      data-testid="undercover-result"
      aria-live="polite"
      aria-label="本局结算"
    >
      <div className="undercover-result-hero">
        <span className="undercover-result-icon">
          <Icon
            name={winner === "undercover" ? "spark" : "trophy"}
            size={22}
          />
        </span>
        <div className="undercover-result-copy">
          <span className="eyebrow">GAME OVER</span>
          <h3>{winnerLabel(winner)}</h3>
          <p>{outcomeSentence(role, winner)}</p>
        </div>
      </div>

      <div className="undercover-reveal">
        <header className="undercover-reveal-head">
          <b>身份公开</b>
          <small>所有人的身份与词</small>
        </header>

        {revealed.length > 0 ? (
          <div className="undercover-reveal-list">
            {revealed.map((entry) => {
              const player = room.players.find(
                (item) => item.id === entry.id,
              );
              const alive = aliveIds.has(entry.id);
              return (
                <div
                  className={`undercover-reveal-row${
                    entry.id === me.id ? " is-me" : ""
                  }${entry.role === "undercover" ? " is-undercover" : ""}`}
                  key={entry.id}
                >
                  {player ? (
                    <Avatar
                      user={player}
                      size={24}
                      online={player.online}
                      showMood={false}
                    />
                  ) : null}
                  <span className="undercover-reveal-name">
                    <b title={entry.name}>{entry.name}</b>
                    {entry.id === me.id ? <em>我</em> : null}
                  </span>
                  <span className={`undercover-role-chip ${entry.role}`}>
                    {ROLE_LABEL[entry.role]}
                  </span>
                  <span className="undercover-reveal-word" title={entry.word}>
                    词 · {entry.word || "—"}
                  </span>
                  <span className="undercover-reveal-state">
                    {alive ? "存活" : "出局"}
                  </span>
                </div>
              );
            })}
          </div>
        ) : (
          <p className="undercover-empty">身份公开同步中…</p>
        )}
      </div>

      <p className="undercover-result-note">
        {winner
          ? "本局按阵营胜负计入排行榜。"
          : "本局没有产生获胜阵营。"}
        {room.hostId === me.id
          ? " 你是房主，点顶部「再来一局」重新开始。"
          : " 等房主开下一局…"}
      </p>
    </section>
  );
}
