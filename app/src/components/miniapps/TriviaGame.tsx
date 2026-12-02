import { useEffect, useRef, useState } from "react";
import type {
  PartyPlayerView,
  PartyRoomView,
} from "../../../../shared/party.ts";
import type { TriviaView } from "../../../../shared/trivia.ts";
import type { User } from "../../types.ts";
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
import "./trivia.css";

const OPTION_LETTERS = ["A", "B", "C", "D"] as const;
const POINTS_PER_CORRECT = 100;

type Correctness = "correct" | "wrong" | "missed" | null;

type RankedPlayer = {
  player: PartyPlayerView;
  score: number;
  rank: number;
};

type PlayerEntry = RankedPlayer & {
  answered: boolean;
  correctness: Correctness;
};

function scoreOf(trivia: TriviaView, playerId: string): number {
  return trivia.scores[playerId] ?? 0;
}

/** 按得分排名：同分并列，名次跳号（1、2、2、4）。 */
function rankPlayers(room: PartyRoomView, trivia: TriviaView): RankedPlayer[] {
  const sorted = [...room.players].sort((a, b) => {
    const diff = scoreOf(trivia, b.id) - scoreOf(trivia, a.id);
    if (diff !== 0) return diff;
    return a.name.localeCompare(b.name, "zh-Hans-CN");
  });
  const ranked: RankedPlayer[] = [];
  let rank = 0;
  let lastScore = Number.NaN;
  sorted.forEach((player, index) => {
    const score = scoreOf(trivia, player.id);
    if (index === 0 || score !== lastScore) rank = index + 1;
    lastScore = score;
    ranked.push({ player, score, rank });
  });
  return ranked;
}

/** 知识问答：服务端权威出题，2–8 人抢答，答对一题 +100 分。 */
export function TriviaGame({
  game,
  me,
  sendEvent,
  onNotice,
  onBackToHub,
}: MiniGameProps) {
  const party = usePartyGame({ gameId: "trivia", sendEvent, onNotice });
  const room = party.room;

  if (!room || room.status === "waiting") {
    return (
      <div
        className="trivia-game trivia-game-lobby"
        data-testid="trivia-game"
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

  if (!room.trivia) {
    return (
      <div className="trivia-game" data-testid="trivia-game">
        <div className="trivia-sync" role="status">
          <span className="trivia-sync-icon">
            <Icon name="clock" size={20} />
          </span>
          <div>
            <b>正在同步答题房间…</b>
            <p>题目和分数马上就到，请稍等一下。</p>
          </div>
          {onBackToHub ? (
            <button className="ghost-btn small" onClick={onBackToHub}>
              <Icon name="back" size={14} />
              收起
            </button>
          ) : null}
          <button className="ghost-btn small" onClick={party.leave}>
            离开房间
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="trivia-game" data-testid="trivia-game">
      <TriviaTable
        room={room}
        trivia={room.trivia}
        me={me}
        onAnswer={party.answerTrivia}
        onChat={party.chat}
        onLeave={party.leave}
        onRematch={party.rematch}
        onBack={onBackToHub}
      />
    </div>
  );
}

function TriviaTable({
  room,
  trivia,
  me,
  onAnswer,
  onChat,
  onLeave,
  onRematch,
  onBack,
}: {
  room: PartyRoomView;
  trivia: TriviaView;
  me: User;
  onAnswer: (index: number) => void;
  onChat: (text: string) => void;
  onLeave: () => void;
  onRematch: () => void;
  onBack?: () => void;
}) {
  const [pick, setPick] = useState<{ round: number; index: number } | null>(
    null,
  );
  // 同步锁：同一帧内连点两次时，state 还没更新，用 ref 拦住第二次提交。
  const pickRef = useRef<{ round: number; index: number } | null>(null);
  // 记录「本题开始时的分数」，答案公布后用它推断其他玩家这题答对/答错。
  const baselineRef = useRef<{
    round: number;
    scores: Record<string, number>;
  } | null>(null);
  const secondsLeft = usePartyCountdown(room.phaseEndsAt);

  useEffect(() => {
    if (trivia.phase !== "question") return;
    if (baselineRef.current?.round === trivia.round) return;
    baselineRef.current = {
      round: trivia.round,
      scores: { ...trivia.scores },
    };
  }, [trivia.phase, trivia.round, trivia.scores]);

  const phase = trivia.phase;
  const ended = phase === "ended" || room.status === "finished";
  const reveal = phase === "reveal";
  const isHost = room.hostId === me.id;
  const question = trivia.question;
  const correctIndex = trivia.revealedIndex;
  const answeredSet = new Set(trivia.answeredIds);
  const serverAnswer =
    typeof room.self.triviaAnswer === "number"
      ? room.self.triviaAnswer
      : null;
  // 只有答题阶段才信任本地乐观选择；公布答案后以服务端记录为准，
  // 避免卡点提交没被服务端接收却显示成「你选了」。
  const localAnswer =
    phase === "question" && pick && pick.round === trivia.round
      ? pick.index
      : null;
  const myAnswer = serverAnswer ?? localAnswer;
  const locked = myAnswer !== null || answeredSet.has(me.id);
  const answeredCount = room.players.filter((player) =>
    answeredSet.has(player.id),
  ).length;
  const myScore = scoreOf(trivia, me.id);
  const isLast = trivia.round >= trivia.totalRounds;

  const ranked = rankPlayers(room, trivia);
  const rankOf = new Map(ranked.map((entry) => [entry.player.id, entry.rank]));

  const correctnessFor = (playerId: string): Correctness => {
    if (!reveal) return null;
    if (!answeredSet.has(playerId)) return "missed";
    if (playerId === me.id && myAnswer !== null) {
      return myAnswer === correctIndex ? "correct" : "wrong";
    }
    const baseline = baselineRef.current;
    if (!baseline || baseline.round !== trivia.round) return null;
    const gained =
      scoreOf(trivia, playerId) - (baseline.scores[playerId] ?? 0);
    return gained >= POINTS_PER_CORRECT ? "correct" : "wrong";
  };

  const ordered: RankedPlayer[] = reveal
    ? ranked
    : room.players.map((player) => ({
        player,
        score: scoreOf(trivia, player.id),
        rank: rankOf.get(player.id) ?? room.players.length,
      }));
  const playerEntries: PlayerEntry[] = ordered.map((entry) => ({
    ...entry,
    answered: answeredSet.has(entry.player.id),
    correctness: correctnessFor(entry.player.id),
  }));

  const choose = (index: number) => {
    if (phase !== "question" || locked) return;
    if (pickRef.current?.round === trivia.round) return;
    pickRef.current = { round: trivia.round, index };
    setPick({ round: trivia.round, index });
    onAnswer(index);
  };

  const chatPlaceholder = ended
    ? "本局结束，聊聊刚才的题…"
    : reveal
      ? "答案公布，聊聊这题…"
      : "聊聊你的判断，别直接报答案…";
  const chatHint = ended
    ? "最终排名已经产生，房主可以发起再来一局。"
    : reveal
      ? "绿色是正确答案；自己的选项会在旁边标出对错。"
      : "答题阶段只公开谁已作答，不公开大家选了什么。";

  return (
    <div className="trivia-table">
      <PartyTopBar
        room={room}
        onLeave={onLeave}
        onBack={onBack}
        onRematch={isHost ? onRematch : undefined}
      />

      <div className="trivia-layout">
        <div className="trivia-main">
          {ended ? (
            <TriviaFinal
              room={room}
              trivia={trivia}
              me={me}
              ranked={ranked}
              onRematch={onRematch}
            />
          ) : (
            <>
              <section
                className="trivia-card"
                data-testid="trivia-question"
                key={`${phase}-${trivia.round}-${question?.id ?? "sync"}`}
                aria-label={`第 ${trivia.round} 题，共 ${trivia.totalRounds} 题`}
              >
                <header className="trivia-card-head">
                  <span className="trivia-round">
                    第 <b>{trivia.round}</b>/{trivia.totalRounds} 题
                  </span>
                  <span className="trivia-answered">
                    <Icon name="checks" size={12} />
                    已答 <b>{answeredCount}</b>/{room.players.length}
                  </span>
                  <div className="trivia-head-right">
                    <span
                      className="trivia-score"
                      data-testid="trivia-score"
                      title="我的累计得分"
                    >
                      <Icon name="trophy" size={13} />
                      <b>{myScore}</b>
                      <small>分</small>
                    </span>
                    <TriviaCountdown
                      seconds={secondsLeft}
                      phase={phase}
                    />
                  </div>
                </header>

                <div className="trivia-question-kicker">
                  <span>QUESTION {String(trivia.round).padStart(2, "0")}</span>
                  <i aria-hidden="true" />
                </div>
                <h3 className="trivia-question-text">
                  {question?.question ?? "题目同步中…"}
                </h3>

                <div
                  className="trivia-options"
                  data-testid="trivia-options"
                  role="group"
                  aria-label="答案选项"
                >
                  {question ? (
                    question.options.map((option, index) => {
                      const letter = OPTION_LETTERS[index];
                      const isCorrect = reveal && correctIndex === index;
                      const isWrong =
                        reveal &&
                        myAnswer === index &&
                        correctIndex !== index;
                      const isPicked = !reveal && myAnswer === index;
                      const isDim = reveal
                        ? !isCorrect && !isWrong
                        : myAnswer !== null && myAnswer !== index;
                      const tag = isCorrect
                        ? "正确答案"
                        : isWrong
                          ? "你的选择"
                          : isPicked
                            ? "已选"
                            : null;
                      const markIcon = isCorrect
                        ? "check"
                        : isWrong
                          ? "close"
                          : isPicked
                            ? "lock"
                            : null;
                      return (
                        <button
                          key={letter}
                          type="button"
                          className={`trivia-option trivia-option-${letter.toLowerCase()}${
                            isPicked ? " is-picked" : ""
                          }${isCorrect ? " is-correct" : ""}${
                            isWrong ? " is-wrong" : ""
                          }${isDim ? " is-dim" : ""}`}
                          data-testid={`trivia-option-${letter.toLowerCase()}`}
                          aria-pressed={myAnswer === index}
                          aria-label={`${letter}. ${option}${
                            isCorrect
                              ? "，正确答案"
                              : isWrong
                                ? "，你的选择，答错了"
                                : isPicked
                                  ? "，已选择"
                                  : ""
                          }`}
                          disabled={phase !== "question" || locked}
                          onClick={() => choose(index)}
                        >
                          <span
                            className="trivia-option-letter"
                            aria-hidden="true"
                          >
                            {letter}
                          </span>
                          <span className="trivia-option-body">
                            <span className="trivia-option-text">
                              {option}
                            </span>
                            {tag ? (
                              <span
                                className={`trivia-option-tag${
                                  isCorrect
                                    ? " is-correct"
                                    : isWrong
                                      ? " is-wrong"
                                      : ""
                                }`}
                              >
                                {tag}
                              </span>
                            ) : null}
                          </span>
                          <span
                            className="trivia-option-mark"
                            aria-hidden="true"
                          >
                            {markIcon ? (
                              <Icon name={markIcon} size={15} />
                            ) : null}
                          </span>
                        </button>
                      );
                    })
                  ) : (
                    <p className="trivia-options-sync">正在加载选项…</p>
                  )}
                </div>

                <footer className="trivia-card-foot">
                  <span className="trivia-answered-bar">
                    <span
                      className="trivia-progress"
                      role="progressbar"
                      aria-valuemin={0}
                      aria-valuemax={Math.max(1, room.players.length)}
                      aria-valuenow={answeredCount}
                      aria-label="已答人数"
                    >
                      <i
                        style={{
                          width: `${
                            room.players.length > 0
                              ? Math.round(
                                  (answeredCount / room.players.length) * 100,
                                )
                              : 0
                          }%`,
                        }}
                      />
                    </span>
                    <small>
                      {answeredCount}/{room.players.length}
                    </small>
                  </span>
                  <p className="trivia-foot-hint">
                    {reveal
                      ? isLast
                        ? "最后一题已公布答案，马上结算。"
                        : "答案已公布，准备进入下一题。"
                      : myAnswer !== null
                        ? "答案已锁定，等待其他玩家…"
                        : "点击选项提交，答对 +100 分，提交后不能修改。"}
                  </p>
                </footer>

                {reveal ? (
                  <TriviaReveal
                    trivia={trivia}
                    options={question?.options ?? null}
                    myAnswer={myAnswer}
                    isLast={isLast}
                    seconds={secondsLeft}
                  />
                ) : null}
              </section>

              <TriviaPlayers
                entries={playerEntries}
                meId={me.id}
                hostId={room.hostId}
                reveal={reveal}
              />
            </>
          )}
        </div>

        <aside className="trivia-side">
          <div className="trivia-chat">
            <PartyChat
              room={room}
              me={me}
              onSend={onChat}
              placeholder={chatPlaceholder}
              title="答题聊天"
            />
          </div>
          <p className="trivia-chat-hint">
            <Icon name="message" size={11} />
            {chatHint}
          </p>
        </aside>
      </div>
    </div>
  );
}

function TriviaCountdown({
  seconds,
  phase,
}: {
  seconds: number | null;
  phase: TriviaView["phase"];
}) {
  if (seconds === null) return null;
  const limit = phase === "reveal" ? 4 : 15;
  const percent = Math.max(0, Math.min(100, (seconds / limit) * 100));
  return (
    <span
      className={`trivia-countdown${seconds <= 3 ? " is-urgent" : ""}`}
      data-testid="trivia-countdown"
      aria-label={`剩余 ${seconds} 秒`}
    >
      <Icon name="clock" size={12} />
      <b>{seconds}</b>
      <small>s</small>
      <span className="trivia-countdown-track" aria-hidden="true">
        <i style={{ width: `${percent}%` }} />
      </span>
    </span>
  );
}

function TriviaReveal({
  trivia,
  options,
  myAnswer,
  isLast,
  seconds,
}: {
  trivia: TriviaView;
  options: readonly string[] | null;
  myAnswer: number | null;
  isLast: boolean;
  seconds: number | null;
}) {
  const correctIndex = trivia.revealedIndex;
  const correctText =
    correctIndex !== null && options ? options[correctIndex] ?? null : null;
  const outcome =
    myAnswer === null
      ? "missed"
      : myAnswer === correctIndex
        ? "correct"
        : "wrong";
  const iconName =
    outcome === "correct" ? "check" : outcome === "wrong" ? "close" : "clock";
  return (
    <div
      className={`trivia-reveal is-${outcome}`}
      data-testid="trivia-result"
      role="status"
      aria-live="polite"
    >
      <span className="trivia-reveal-icon">
        <Icon name={iconName} size={18} />
      </span>
      <div className="trivia-reveal-copy">
        <small>正确答案</small>
        <b>
          {correctIndex !== null
            ? `${OPTION_LETTERS[correctIndex]} · ${correctText ?? ""}`
            : "答案同步中…"}
        </b>
        <span>
          {outcome === "correct"
            ? `答对了，+${POINTS_PER_CORRECT} 分`
            : outcome === "wrong"
              ? `你选了 ${
                  myAnswer !== null ? OPTION_LETTERS[myAnswer] : "—"
                }，这题答错了`
              : "这题没来得及作答"}
        </span>
      </div>
      <span className="trivia-reveal-next">
        <small>{isLast ? "结算倒计时" : "下一题倒计时"}</small>
        <b>{seconds === null ? "—" : `${seconds}s`}</b>
      </span>
    </div>
  );
}

function TriviaPlayers({
  entries,
  meId,
  hostId,
  reveal,
}: {
  entries: PlayerEntry[];
  meId: string;
  hostId: string;
  reveal: boolean;
}) {
  return (
    <section
      className="trivia-players"
      data-testid="trivia-players"
      aria-label="玩家得分与答题状态"
    >
      <header className="trivia-section-head">
        <div>
          <span className="eyebrow">PLAYERS</span>
          <h3>{reveal ? "得分排名" : "答题进度"}</h3>
        </div>
        <span className="trivia-section-note">
          {reveal ? "答案公布后显示对错" : "不公开他人选择"}
        </span>
      </header>

      <div className="trivia-player-grid">
        {entries.map(({ player, score, rank, answered, correctness }) => {
          const isMe = player.id === meId;
          const isHost = player.id === hostId;
          const status = reveal
            ? `第 ${rank} 名 · ${
                correctness === "correct"
                  ? "答对"
                  : correctness === "wrong"
                    ? "答错"
                    : correctness === "missed"
                      ? "未作答"
                      : "已作答"
              }`
            : answered
              ? "已答"
              : "思考中…";
          const tone = correctness ?? (answered ? "answered" : "waiting");
          return (
            <article
              className={`trivia-player is-${tone}${
                isMe ? " is-me" : ""
              }`}
              key={player.id}
              aria-label={`${player.name}${isMe ? "，我" : ""}${
                reveal ? `，第 ${rank} 名` : ""
              }，${score} 分，${status}`}
            >
              <Avatar
                user={player}
                size={32}
                online={player.online}
                showMood={false}
              />
              <span className="trivia-player-body">
                <b className="trivia-player-name">
                  <span className="trivia-player-name-text">
                    {player.name}
                  </span>
                  {isMe ? <em>我</em> : null}
                  {isHost ? <Icon name="crown" size={11} /> : null}
                </b>
                <small>{status}</small>
              </span>
              <span className="trivia-player-score">
                {score}
                <small>分</small>
              </span>
            </article>
          );
        })}
      </div>

      <p className="trivia-players-note">
        <Icon name="lock" size={11} />
        {reveal
          ? "只显示对错，不公开其他人选的具体选项。"
          : "答题阶段只显示谁已作答，不泄露具体选项。"}
      </p>
    </section>
  );
}

function TriviaFinal({
  room,
  trivia,
  me,
  ranked,
  onRematch,
}: {
  room: PartyRoomView;
  trivia: TriviaView;
  me: User;
  ranked: RankedPlayer[];
  onRematch: () => void;
}) {
  const isHost = room.hostId === me.id;
  const myScore = scoreOf(trivia, me.id);
  const myRank = ranked.find((entry) => entry.player.id === me.id)?.rank ?? null;
  const winner =
    room.players.find((player) => player.id === trivia.winnerId) ?? null;

  return (
    <section
      className="trivia-final"
      data-testid="trivia-result"
      aria-live="polite"
      aria-label="知识问答最终排名"
    >
      <header className="trivia-final-head">
        <span className="trivia-final-icon">
          <Icon name="trophy" size={24} />
        </span>
        <div className="trivia-final-title">
          <span className="eyebrow light">FINAL SCORE</span>
          <h3>{winner ? `${winner.name} 赢得本局` : "本局结束"}</h3>
          <p>
            {trivia.totalRounds} 题 · {room.players.length} 位玩家 · 答对 +
            {POINTS_PER_CORRECT}
          </p>
        </div>
        <div className="trivia-my-place">
          <span>我的名次</span>
          <strong>{myRank ? `第 ${myRank} 名` : "—"}</strong>
          <small data-testid="trivia-score">{myScore} 分</small>
        </div>
      </header>

      <div
        className="trivia-final-list"
        data-testid="trivia-players"
        role="list"
        aria-label="最终排名列表"
      >
        {ranked.map(({ player, score, rank }) => {
          const isMe = player.id === me.id;
          const isWinner = player.id === trivia.winnerId;
          return (
            <div
              className={`trivia-final-row${
                rank <= 3 ? ` is-top-${rank}` : ""
              }${isMe ? " is-me" : ""}`}
              key={player.id}
              role="listitem"
              aria-label={`第 ${rank} 名，${player.name}${isMe ? "，我" : ""}，${score} 分`}
            >
              <span className="trivia-final-rank">
                {rank <= 3 ? (
                  <Icon name={rank === 1 ? "crown" : "star"} size={13} />
                ) : null}
                <b>{rank}</b>
              </span>
              <Avatar
                user={player}
                size={28}
                online={player.online}
                showMood={false}
              />
              <span className="trivia-final-name">
                <b>
                  <span className="trivia-final-name-text">{player.name}</span>
                  {isMe ? <em>我</em> : null}
                  {isWinner ? <Icon name="trophy" size={11} /> : null}
                </b>
                <small>
                  {isWinner
                    ? "本局冠军"
                    : rank <= 3
                      ? "登上领奖台"
                      : "下一局再战"}
                </small>
              </span>
              <span className="trivia-final-score">
                {score}
                <small>分</small>
              </span>
            </div>
          );
        })}
      </div>

      <footer className="trivia-final-foot">
        {isHost ? (
          <button
            type="button"
            className="trivia-rematch"
            onClick={onRematch}
          >
            <Icon name="refresh" size={15} />
            再玩一次
          </button>
        ) : (
          <p className="trivia-final-wait">
            <Icon name="clock" size={13} />
            等房主发起再来一局…
          </p>
        )}
        <span className="trivia-final-note">
          {isHost
            ? "再玩一次会回到等待房间，可换人或直接开始。"
            : "本局结果已计入排行榜。"}
        </span>
      </footer>
    </section>
  );
}
