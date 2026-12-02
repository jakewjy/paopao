import type { IconName } from "../Icon.tsx";
import type { User } from "../../types.ts";
import type {
  PartyPlayerView,
  PartyRoomView,
  WerewolfDeath,
  WerewolfPhase,
  WerewolfRole,
} from "../../../../shared/party.ts";
import { Avatar } from "../Avatar.tsx";
import { Icon } from "../Icon.tsx";
import {
  PartyChat,
  PartyLobby,
  PartyPlayers,
  PartyTopBar,
  usePartyCountdown,
} from "./partyShared.tsx";
import { usePartyGame } from "./usePartyGame.ts";
import type { MiniGameProps } from "./types.ts";
import "./werewolf.css";

type RoleMeta = {
  label: string;
  icon: IconName;
  camp: string;
  blurb: string;
};

const ROLE_META: Record<WerewolfRole, RoleMeta> = {
  wolf: {
    label: "狼人",
    icon: "paw",
    camp: "狼人阵营",
    blurb: "夜里和队友一起刀人，白天把身份藏好。",
  },
  seer: {
    label: "预言家",
    icon: "spark",
    camp: "村民阵营",
    blurb: "每晚查验一名玩家，白天带大家找出狼人。",
  },
  villager: {
    label: "村民",
    icon: "house",
    camp: "村民阵营",
    blurb: "夜里没有行动，白天靠发言和投票放逐狼人。",
  },
};

function roleLabel(role: WerewolfRole | null | undefined): string {
  return role ? ROLE_META[role].label : "未知";
}

function alivePlayersOf(room: PartyRoomView): PartyPlayerView[] {
  return room.players.filter((player) => player.alive !== false);
}

function resultText(room: PartyRoomView): string {
  if (room.winner) return room.winner;
  if (room.werewolf?.winner === "wolves") return "狼人阵营获胜";
  if (room.werewolf?.winner === "villagers") return "村民阵营获胜";
  return "本局结束";
}

function selfOutcome(
  room: PartyRoomView,
  role: WerewolfRole | null,
): "win" | "loss" | "neutral" {
  const winner = room.werewolf?.winner;
  if (!role || !winner) return "neutral";
  const wolvesWin = winner === "wolves";
  return wolvesWin === (role === "wolf") ? "win" : "loss";
}

/** 已知阵营的玩家才能算出本局得分；未知身份不瞎猜。 */
function knownScore(
  room: PartyRoomView,
  role: WerewolfRole | null,
): number | null {
  const winner = room.werewolf?.winner;
  if (!role || !winner) return null;
  return winner === (role === "wolf" ? "wolves" : "villagers") ? 3 : 0;
}

/** 只揭晓服务端已经公开、或本来就只属于我的身份信息。 */
function knownRoleOf(
  room: PartyRoomView,
  meId: string,
  selfRole: WerewolfRole | null,
  targetId: string,
): WerewolfRole | null {
  if (selfRole && targetId === meId) return selfRole;
  if (selfRole === "wolf" && room.self.teammates?.includes(targetId)) {
    return "wolf";
  }
  const seerResult = room.self.seerResult;
  if (seerResult && seerResult.targetId === targetId) return seerResult.role;
  const death = room.werewolf?.deaths.find((item) => item.id === targetId);
  return death?.role ?? null;
}

type WerewolfGameProps = Pick<
  MiniGameProps,
  "game" | "me" | "sendEvent" | "onNotice" | "onBackToHub"
>;

export function WerewolfGame({
  game,
  me,
  sendEvent,
  onNotice,
  onBackToHub,
}: WerewolfGameProps) {
  const party = usePartyGame({ gameId: "werewolf", sendEvent, onNotice });
  const room = party.room;

  if (!room || room.status === "waiting") {
    return (
      <div className="werewolf-game werewolf-game-lobby" data-testid="werewolf-game">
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
    <WerewolfTable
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

function WerewolfTable({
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
  const werewolf = room.werewolf;
  const phase: WerewolfPhase = werewolf?.phase ?? "ended";
  const finished = room.status === "finished" || phase === "ended";
  const selfRole = room.self.role ?? null;
  const isAlive = werewolf
    ? werewolf.aliveIds.includes(me.id)
    : room.players.find((player) => player.id === me.id)?.alive !== false;
  const aliveCount = alivePlayersOf(room).length;
  const day = werewolf?.day ?? room.round;
  const deaths = werewolf?.deaths ?? [];
  const chatDisabled =
    room.status === "finished" || !isAlive || phase === "night";
  const chatPlaceholder =
    phase === "day"
      ? "讨论一下谁是狼…"
      : phase === "vote"
        ? "投票阶段，先投出你的选择…"
        : phase === "night"
          ? "天黑请闭眼，夜晚不能发言"
          : "本局已结束";
  const phaseClass = finished ? "ended" : phase;

  return (
    <div className="werewolf-game" data-testid="werewolf-game">
      <PartyTopBar
        room={room}
        onLeave={onLeave}
        onBack={onBack}
        onRematch={room.hostId === me.id ? onRematch : undefined}
      />

      <div className="werewolf-meta" aria-label="对局公开信息">
        <span className="werewolf-meta-item">
          <Icon name="moon" size={13} />
          第 <b>{day}</b> 天
        </span>
        <span className="werewolf-meta-item">
          <Icon name="users" size={13} />
          存活 <b>{aliveCount}</b> / {room.players.length}
        </span>
        <span className="werewolf-meta-note">身份信息仅自己可见</span>
      </div>

      <div className="werewolf-layout">
        <div className="werewolf-main">
          <RoleCard room={room} role={selfRole} isAlive={isAlive} />
          <PlayerBoard
            room={room}
            me={me}
            aliveCount={aliveCount}
            deaths={deaths}
          />
          <section
            className={`werewolf-actions ${phaseClass}`}
            data-testid="werewolf-actions"
            aria-label="当前阶段行动"
          >
            <header className="werewolf-section-head">
              <div>
                <span className="eyebrow">PHASE</span>
                <h3>{room.phaseLabel}</h3>
              </div>
              <WerewolfCountdown endsAt={room.phaseEndsAt} />
            </header>
            <PhasePanel
              room={room}
              me={me}
              role={selfRole}
              isAlive={isAlive}
              finished={finished}
              onAction={onAction}
            />
          </section>
        </div>

        <div className="werewolf-side">
          <div className="werewolf-chat" data-testid="werewolf-chat">
            <PartyChat
              room={room}
              me={me}
              onSend={onChat}
              placeholder={chatPlaceholder}
              disabled={chatDisabled}
              title="发言区"
            />
          </div>
        </div>
      </div>
    </div>
  );
}

function WerewolfCountdown({ endsAt }: { endsAt: number | null }) {
  const left = usePartyCountdown(endsAt);
  if (left === null) return null;
  return (
    <span
      className={`werewolf-countdown${left <= 5 ? " urgent" : ""}`}
      aria-label={`剩余 ${left} 秒`}
      data-testid="werewolf-countdown"
    >
      <Icon name="clock" size={12} />
      {left}s
    </span>
  );
}

function RoleCard({
  room,
  role,
  isAlive,
}: {
  room: PartyRoomView;
  role: WerewolfRole | null;
  isAlive: boolean;
}) {
  const meta = role ? ROLE_META[role] : null;
  const teammates = role === "wolf" ? (room.self.teammates ?? []) : [];
  const seerResult = role === "seer" ? (room.self.seerResult ?? null) : null;
  const seerTarget = seerResult
    ? room.players.find((player) => player.id === seerResult.targetId) ?? null
    : null;
  const seerTargetName = seerTarget?.name ?? "该玩家";

  return (
    <section
      className={`werewolf-role ${role ?? "unknown"}${isAlive ? "" : " is-dead"}`}
      data-testid="werewolf-role"
      aria-label="我的身份（仅自己可见）"
    >
      <header className="werewolf-role-head">
        <span className="werewolf-role-badge">
          <Icon name={meta?.icon ?? "help"} size={22} />
        </span>
        <div className="werewolf-role-copy">
          <span className="werewolf-role-eyebrow">
            <Icon name="lock" size={11} />
            你的身份 · 仅自己可见
          </span>
          <h3>{meta?.label ?? "身份确认中"}</h3>
          <p>{meta?.blurb ?? "正在同步你的身份，请稍候…"}</p>
        </div>
        <span className="werewolf-role-camp">
          {meta?.camp ?? "—"}
          {isAlive ? null : <em>已出局</em>}
        </span>
      </header>

      {role === "wolf" ? (
        <div className="werewolf-role-extra">
          <span className="werewolf-extra-label">狼队友</span>
          {teammates.length > 0 ? (
            <div className="werewolf-teammates">
              {teammates.map((id) => {
                const player = room.players.find((item) => item.id === id);
                if (!player) return null;
                const dead = player.alive === false;
                return (
                  <span
                    className={`werewolf-teammate${dead ? " dead" : ""}`}
                    key={id}
                  >
                    <Avatar
                      user={player}
                      size={24}
                      online={player.online}
                      showMood={false}
                    />
                    <b>{player.name}</b>
                    {dead ? <em>已出局</em> : null}
                  </span>
                );
              })}
            </div>
          ) : (
            <p className="werewolf-role-hint">
              暂时没有队友信息，可能已经离开房间。
            </p>
          )}
        </div>
      ) : null}

      {role === "seer" ? (
        <div className="werewolf-role-extra">
          <span className="werewolf-extra-label">查验记录</span>
          {seerResult ? (
            <div
              className={`werewolf-seer-result ${
                seerResult.role === "wolf" ? "is-wolf" : "is-good"
              }`}
            >
              <Icon
                name={seerResult.role === "wolf" ? "paw" : "check"}
                size={15}
              />
              <span>
                <small>最近一次查验</small>
                <b>
                  {seerTargetName} · {roleLabel(seerResult.role)}
                </b>
              </span>
            </div>
          ) : (
            <p className="werewolf-role-hint">
              还没有查验记录，今晚可以验一名玩家。
            </p>
          )}
        </div>
      ) : null}

      {role === "villager" ? (
        <p className="werewolf-role-hint">
          你夜里没有行动，白天听发言、跟投票就好，别把身份细节说给狼人听。
        </p>
      ) : null}
    </section>
  );
}

function PlayerBoard({
  room,
  me,
  aliveCount,
  deaths,
}: {
  room: PartyRoomView;
  me: User;
  aliveCount: number;
  deaths: WerewolfDeath[];
}) {
  return (
    <section
      className="werewolf-players"
      data-testid="werewolf-players"
      aria-label="玩家与出局记录"
    >
      <header className="werewolf-section-head">
        <div>
          <span className="eyebrow">PLAYERS</span>
          <h3>
            玩家 · 存活 {aliveCount}/{room.players.length}
          </h3>
        </div>
        <span className="werewolf-public-note">只公开存活状态</span>
      </header>

      <PartyPlayers room={room} me={me} />

      <div className="werewolf-deaths">
        <div className="werewolf-deaths-head">
          <span>
            <Icon name="flag" size={12} />
            死亡记录
          </span>
          <small>夜晚出局不公开身份</small>
        </div>
        {deaths.length > 0 ? (
          <div className="werewolf-death-list">
            {deaths.map((death, index) => (
              <div
                className={`werewolf-death ${death.at}`}
                key={`${death.id}-${death.at}-${index}`}
              >
                <span className={`werewolf-death-kind ${death.at}`}>
                  {death.at === "night" ? "夜晚" : "投票"}
                </span>
                <b>{death.name}</b>
                <span className="werewolf-death-role">
                  {death.role ? `身份：${roleLabel(death.role)}` : "身份未公开"}
                </span>
              </div>
            ))}
          </div>
        ) : (
          <p className="werewolf-empty">
            还没有人出局，天亮后这里会记录夜晚和投票结果。
          </p>
        )}
      </div>
    </section>
  );
}

function PhasePanel({
  room,
  me,
  role,
  isAlive,
  finished,
  onAction,
}: {
  room: PartyRoomView;
  me: User;
  role: WerewolfRole | null;
  isAlive: boolean;
  finished: boolean;
  onAction: (targetId: string) => void;
}) {
  if (!room.werewolf) {
    return <p className="werewolf-empty">正在同步对局信息…</p>;
  }
  if (finished || room.werewolf.phase === "ended") {
    return <ResultPanel room={room} me={me} role={role} />;
  }
  if (room.werewolf.phase === "night") {
    return (
      <NightPanel
        room={room}
        me={me}
        role={role}
        isAlive={isAlive}
        onAction={onAction}
      />
    );
  }
  if (room.werewolf.phase === "vote") {
    return (
      <VotePanel
        room={room}
        me={me}
        isAlive={isAlive}
        onAction={onAction}
      />
    );
  }
  return <DayPanel room={room} isAlive={isAlive} />;
}

function NightPanel({
  room,
  me,
  role,
  isAlive,
  onAction,
}: {
  room: PartyRoomView;
  me: User;
  role: WerewolfRole | null;
  isAlive: boolean;
  onAction: (targetId: string) => void;
}) {
  const teammates = role === "wolf" ? (room.self.teammates ?? []) : [];

  if (!isAlive) {
    return (
      <div className="werewolf-waiting">
        <span className="werewolf-waiting-icon">
          <Icon name="moon" size={22} />
        </span>
        <div>
          <h4>你已出局，夜晚观战中</h4>
          <p>夜里聊天暂闭，天亮后可以继续看大家讨论。</p>
        </div>
      </div>
    );
  }

  if (role === "wolf" || role === "seer") {
    const isWolf = role === "wolf";
    const targets = alivePlayersOf(room).filter(
      (player) =>
        player.id !== me.id && (!isWolf || !teammates.includes(player.id)),
    );
    const selected = room.self.actionTarget ?? null;
    const selectedPlayer = selected
      ? room.players.find((player) => player.id === selected) ?? null
      : null;
    const checkedId = room.self.seerResult?.targetId ?? null;

    return (
      <div className="werewolf-phase">
        <div className="werewolf-phase-copy">
          <h4>{isWolf ? "选择今晚要刀的人" : "查验一名玩家"}</h4>
          <p>
            {isWolf
              ? "和队友一起锁定目标；队友不会出现在名单里，选中的目标可以改。"
              : "查验结果只有你自己能看到，验到狼人时白天要想办法说服大家。"}
          </p>
        </div>

        {selectedPlayer ? (
          <p className="werewolf-selected-note">
            <Icon name="check" size={14} />
            已选择 <b>{selectedPlayer.name}</b>，等其他人行动…
          </p>
        ) : null}

        <div
          className="werewolf-target-list"
          role="group"
          aria-label={isWolf ? "选择今晚要刀的人" : "选择查验目标"}
        >
          {targets.map((player) => (
            <TargetButton
              key={player.id}
              player={player}
              selected={player.id === selected}
              onSelect={onAction}
              mode="night"
              note={!isWolf && player.id === checkedId ? "已查验" : undefined}
            />
          ))}
        </div>

        {targets.length === 0 ? (
          <p className="werewolf-empty">现在没有可选目标。</p>
        ) : null}
      </div>
    );
  }

  if (!role) {
    return (
      <div className="werewolf-waiting">
        <span className="werewolf-waiting-icon">
          <Icon name="moon" size={22} />
        </span>
        <div>
          <h4>正在确认你的身份…</h4>
          <p>身份同步完成后，这里会显示今晚可以做的行动。</p>
        </div>
      </div>
    );
  }

  return (
    <div className="werewolf-waiting">
      <span className="werewolf-waiting-icon">
        <Icon name="moon" size={22} />
      </span>
      <div>
        <h4>天黑请闭眼，等狼人行动</h4>
        <p>你是村民，今晚没有行动。天亮后会公布昨晚的出局情况。</p>
      </div>
    </div>
  );
}

function VotePanel({
  room,
  me,
  isAlive,
  onAction,
}: {
  room: PartyRoomView;
  me: User;
  isAlive: boolean;
  onAction: (targetId: string) => void;
}) {
  const votes = room.werewolf?.votes ?? {};
  const selected = room.self.voteTargetId ?? null;
  const selectedPlayer = selected
    ? room.players.find((player) => player.id === selected) ?? null
    : null;
  const targets = isAlive
    ? alivePlayersOf(room).filter((player) => player.id !== me.id)
    : [];
  const tally = room.players
    .map((player) => ({ player, count: votes[player.id] ?? 0 }))
    .filter((entry) => entry.count > 0)
    .sort((a, b) => b.count - a.count);

  return (
    <div className="werewolf-phase">
      <div className="werewolf-phase-copy">
        <h4>投票放逐</h4>
        <p>
          {isAlive
            ? "选出你最怀疑的狼人，不能投自己；所有人投完后立即结算。"
            : "你已出局，只能旁观投票结果。"}
        </p>
      </div>

      {isAlive ? (
        selectedPlayer ? (
          <p className="werewolf-selected-note">
            <Icon name="check" size={14} />
            已投给 <b>{selectedPlayer.name}</b>，等待其他玩家…
          </p>
        ) : (
          <p className="werewolf-extra-hint">
            投完仍可在结算前改票，倒计时结束会自动结算。
          </p>
        )
      ) : null}

      {isAlive ? (
        <div
          className="werewolf-target-list"
          role="group"
          aria-label="选择投票对象"
        >
          {targets.map((player) => (
            <TargetButton
              key={player.id}
              player={player}
              selected={player.id === selected}
              onSelect={onAction}
              mode="vote"
              votes={votes[player.id] ?? 0}
            />
          ))}
        </div>
      ) : null}

      <div className="werewolf-tally">
        <span className="werewolf-extra-label">当前票数</span>
        {tally.length > 0 ? (
          <div className="werewolf-tally-list">
            {tally.map(({ player, count }) => (
              <span
                className={`werewolf-tally-item${
                  player.id === selected ? " me" : ""
                }`}
                key={player.id}
              >
                <b>{player.name}</b>
                <em>{count} 票</em>
              </span>
            ))}
          </div>
        ) : (
          <p className="werewolf-extra-hint">还没有人投票。</p>
        )}
      </div>
    </div>
  );
}

function DayPanel({
  room,
  isAlive,
}: {
  room: PartyRoomView;
  isAlive: boolean;
}) {
  const deaths = room.werewolf?.deaths ?? [];
  const latest = deaths.length > 0 ? deaths[deaths.length - 1] : null;

  return (
    <div className="werewolf-phase">
      <div className="werewolf-phase-copy">
        <h4>白天讨论</h4>
        <p>
          {isAlive
            ? "聊一聊昨晚谁最可疑，倒计时结束后进入投票放逐。"
            : "你已出局，可以留在房间里旁观讨论。"}
        </p>
      </div>

      {latest ? (
        <div className="werewolf-bulletin">
          <span className="werewolf-bulletin-icon">
            <Icon name="bell" size={16} />
          </span>
          <div>
            <b>死亡公告</b>
            <p>
              {latest.name} ·{" "}
              {latest.at === "night" ? "夜晚出局" : "投票放逐"}
              {latest.role
                ? ` · 身份 ${roleLabel(latest.role)}`
                : " · 身份未公开"}
            </p>
          </div>
        </div>
      ) : (
        <p className="werewolf-empty">
          还没有出局记录，昨晚可能是平安夜。
        </p>
      )}

      <p className="werewolf-extra-hint">
        {isAlive
          ? "发言时别把自己的身份说太细，狼人也在听。"
          : "观战中：聊天区能看到所有人的发言。"}
      </p>
    </div>
  );
}

function ResultPanel({
  room,
  me,
  role,
}: {
  room: PartyRoomView;
  me: User;
  role: WerewolfRole | null;
}) {
  const outcome = selfOutcome(room, role);
  const title = resultText(room);

  return (
    <div className={`werewolf-result ${outcome}`}>
      <div className="werewolf-result-hero">
        <span className="werewolf-result-icon">
          <Icon name={outcome === "win" ? "trophy" : "flag"} size={23} />
        </span>
        <div>
          <span className="eyebrow">GAME OVER</span>
          <h4>{title}</h4>
          <p>
            {role
              ? `你的身份：${roleLabel(role)} · ${
                  outcome === "win"
                    ? "你所在的阵营获胜"
                    : outcome === "loss"
                      ? "你所在的阵营惜败"
                      : "本局已结束"
                }`
              : "本局已结束"}
          </p>
        </div>
      </div>

      <div className="werewolf-result-list">
        {room.players.map((player) => {
          const known = knownRoleOf(room, me.id, role, player.id);
          const points = knownScore(room, known);
          return (
            <div
              className={`werewolf-result-row${
                player.id === me.id ? " me" : ""
              }`}
              key={player.id}
            >
              <Avatar
                user={player}
                size={26}
                online={player.online}
                showMood={false}
              />
              <b>{player.name}</b>
              <span
                className={`werewolf-result-role${
                  known ? ` role-${known}` : ""
                }`}
              >
                {known ? roleLabel(known) : "身份未公开"}
              </span>
              <span className="werewolf-result-state">
                {player.alive === false ? "已出局" : "存活"}
                {points !== null ? ` · ${points} 分` : ""}
              </span>
            </div>
          );
        })}
      </div>

      {room.werewolf?.winner ? (
        <p className="werewolf-result-note">
          本局只公开投票放逐者的身份；夜晚出局和存活玩家的身份不公开。按阵营胜负计入排行榜（胜场），胜利方
          3 分。
        </p>
      ) : (
        <p className="werewolf-result-note">
          本局没有产生获胜阵营，不计入胜负。
        </p>
      )}
    </div>
  );
}

function TargetButton({
  player,
  selected,
  onSelect,
  mode,
  votes,
  note,
}: {
  player: PartyPlayerView;
  selected: boolean;
  onSelect: (targetId: string) => void;
  mode: "night" | "vote";
  votes?: number;
  note?: string;
}) {
  return (
    <button
      type="button"
      className={`werewolf-target${selected ? " selected" : ""}`}
      aria-pressed={selected}
      onClick={() => onSelect(player.id)}
    >
      <Avatar
        user={player}
        size={30}
        online={player.online}
        showMood={false}
      />
      <span className="werewolf-target-main">
        <b>{player.name}</b>
        <small>
          {note ? `${note} · ` : ""}
          {mode === "vote" ? `${votes ?? 0} 票` : "存活"}
        </small>
      </span>
      <span className="werewolf-target-state">
        {selected ? (
          <>
            <Icon name="check" size={13} />
            {mode === "vote" ? "已投" : "已选择"}
          </>
        ) : (
          "选择"
        )}
      </span>
    </button>
  );
}
