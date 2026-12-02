import { useEffect, useRef, useState } from "react";
import type { BingoView } from "../../../../shared/bingo.ts";
import { bingoLines } from "../../../../shared/bingo.ts";
import type {
  PartyPlayerView,
  PartyRoomView,
} from "../../../../shared/party.ts";
import type { User } from "../../types.ts";
import { Avatar } from "../Avatar.tsx";
import { Icon } from "../Icon.tsx";
import {
  PartyChat,
  PartyLobby,
  PartyTopBar,
} from "./partyShared.tsx";
import { usePartyGame } from "./usePartyGame.ts";
import type { MiniGameProps } from "./types.ts";
import "./bingo.css";

const COLUMNS = ["B", "I", "N", "G", "O"] as const;
const TONES = ["b", "i", "n", "g", "o"] as const;
const FREE_NUMBER = 0;
const TOTAL_NUMBERS = 75;

function normalizeTone(index: number): (typeof TONES)[number] {
  return TONES[Math.min(TONES.length - 1, Math.max(0, index))];
}

/** 号码所属列：B 1–15、I 16–30、N 31–45、G 46–60、O 61–75。 */
function letterOf(number: number): string {
  if (number <= 0) return "★";
  return COLUMNS[Math.min(COLUMNS.length - 1, Math.floor((number - 1) / 15))];
}

function toneOf(number: number): (typeof TONES)[number] {
  if (number <= 0) return "n";
  return normalizeTone(Math.floor((number - 1) / 15));
}

/** 去掉免费格 0，进度展示只数 24 个数字格。 */
function numberedMarks(marks: number[] | undefined): number[] {
  return (marks ?? []).filter((number) => number > 0);
}

function lineName(line: Array<[number, number]>): string {
  if (!line.length) return "一条线";
  const rows = new Set(line.map(([row]) => row));
  const columns = new Set(line.map(([, column]) => column));
  if (rows.size === 1) return "横向线";
  if (columns.size === 1) return "纵向线";
  return "斜线";
}

/** 宾果：2–8 人联机，服务端自动叫号，玩家在自己的 5×5 卡上盖章。 */
export function BingoGame({
  game,
  me,
  sendEvent,
  onNotice,
  onBackToHub,
}: MiniGameProps) {
  const party = usePartyGame({ gameId: "bingo", sendEvent, onNotice });
  const room = party.room;

  if (!room || room.status === "waiting") {
    return (
      <div
        className={`bingo-game${room ? "" : " bingo-game-lobby"}`}
        data-testid="bingo-game"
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

  const bingo = room.bingo;
  if (!bingo) {
    return (
      <div className="bingo-game" data-testid="bingo-game">
        <div className="bingo-sync" role="status">
          <span className="bingo-sync-icon">
            <Icon name="dice" size={20} />
          </span>
          <div className="bingo-sync-copy">
            <b>正在同步宾果房间…</b>
            <p>你的 5×5 卡片和叫号马上就到，请稍等一下。</p>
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
    <div className="bingo-game" data-testid="bingo-game">
      <BingoTable
        room={room}
        bingo={bingo}
        me={me}
        onMark={party.bingoMark}
        onChat={party.chat}
        onLeave={party.leave}
        onRematch={party.rematch}
        onBack={onBackToHub}
      />
    </div>
  );
}

function BingoTable({
  room,
  bingo,
  me,
  onMark,
  onChat,
  onLeave,
  onRematch,
  onBack,
}: {
  room: PartyRoomView;
  bingo: BingoView;
  me: User;
  onMark: (number: number) => void;
  onChat: (text: string) => void;
  onLeave: () => void;
  onRematch: () => void;
  onBack?: () => void;
}) {
  const [pending, setPending] = useState<number[]>([]);
  const pendingRef = useRef<number[]>([]);
  const card = room.self.bingoCard ?? null;
  const myMarks = bingo.marks[me.id] ?? [];
  const marksKey = [...myMarks].sort((a, b) => a - b).join(",");
  const myMarkedSet = new Set(myMarks);
  const pendingSet = new Set(pending);
  const calledSet = new Set(bingo.called);
  const cardNumbers = new Set<number>((card ?? []).flat());
  const last =
    bingo.last ??
    (bingo.called.length ? bingo.called[bingo.called.length - 1] : null);
  const ended = bingo.phase === "ended" || room.status === "finished";
  const isHost = room.hostId === me.id;
  const myCount = Math.min(24, numberedMarks(myMarks).length);
  const myLine = card ? bingoLines(card, myMarks) : [];
  const winCells = new Set(
    myLine.map(([row, column]) => `${row}-${column}`),
  );
  const winner = bingo.winnerId
    ? room.players.find((player) => player.id === bingo.winnerId) ?? null
    : null;

  const missedCount = bingo.called.filter(
    (number) =>
      cardNumbers.has(number) &&
      !myMarkedSet.has(number) &&
      !pendingSet.has(number),
  ).length;

  // 服务端确认盖章后，乐观的「标记中」状态自动消失。
  useEffect(() => {
    pendingRef.current = pendingRef.current.filter(
      (number) => !myMarkedSet.has(number),
    );
    setPending((previous) => {
      const next = previous.filter((number) => !myMarkedSet.has(number));
      return next.length === previous.length ? previous : next;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [marksKey]);

  // 网络异常或服务端拒绝时，4.5 秒后解除「标记中」，避免一直转。
  useEffect(() => {
    if (!pending.length) return;
    const timer = window.setTimeout(() => {
      pendingRef.current = [];
      setPending([]);
    }, 4500);
    return () => window.clearTimeout(timer);
  }, [pending]);

  useEffect(() => {
    if (!ended) return;
    pendingRef.current = [];
    setPending([]);
  }, [ended]);

  const mark = (number: number) => {
    if (ended || number === FREE_NUMBER) return;
    if (!cardNumbers.has(number) || !calledSet.has(number)) return;
    if (myMarkedSet.has(number) || pendingRef.current.includes(number)) return;
    pendingRef.current = [...pendingRef.current, number];
    setPending((previous) => [...previous, number]);
    onMark(number);
  };

  let lastHint = "等待第一个号码…";
  let lastIsAction = false;
  if (ended) {
    lastHint = "本局已经结束";
  } else if (last !== null) {
    if (!cardNumbers.has(last)) {
      lastHint = "你的卡上没有这个号码";
    } else if (myMarkedSet.has(last)) {
      lastHint = "这个号码已经盖章";
    } else if (pendingSet.has(last)) {
      lastHint = "正在盖章…";
    } else {
      lastHint = "在你的卡上，点一下盖章";
      lastIsAction = true;
    }
  }

  return (
    <div className="bingo-table">
      <PartyTopBar
        room={room}
        onLeave={onLeave}
        onBack={onBack}
        onRematch={isHost ? onRematch : undefined}
      />

      <div className="bingo-layout">
        <div className="bingo-main">
          {ended ? (
            <BingoResult
              room={room}
              bingo={bingo}
              me={me}
              winner={winner}
              myCount={myCount}
              myLine={myLine}
              isHost={isHost}
              onRematch={onRematch}
              onLeave={onLeave}
            />
          ) : null}

          <section className="bingo-card-panel" aria-label="我的宾果卡区域">
            <header className="bingo-card-head">
              <div className="bingo-card-title">
                <span className="eyebrow">BINGO CARD</span>
                <h3>我的宾果卡</h3>
              </div>
              <div className="bingo-card-stats">
                <span className="bingo-stat">
                  <small>已标记</small>
                  <b>
                    {myCount}
                    <em>/24</em>
                  </b>
                </span>
                <span className="bingo-stat">
                  <small>已叫号</small>
                  <b>
                    {bingo.called.length}
                    <em>/{TOTAL_NUMBERS}</em>
                  </b>
                </span>
              </div>
            </header>

            <div
              className={`bingo-last-call${lastIsAction ? " is-action" : ""}`}
              role="status"
              aria-live="polite"
            >
              <span className="bingo-last-call-icon" aria-hidden="true">
                <Icon name="dice" size={16} />
              </span>
              <span className="bingo-last-call-body">
                <small>最近叫号</small>
                {last !== null ? (
                  <span className="bingo-last-call-value" key={last}>
                    <span
                      className={`bingo-last-call-letter bingo-col-${toneOf(last)}`}
                      aria-hidden="true"
                    >
                      {letterOf(last)}
                    </span>
                    <strong>{last}</strong>
                  </span>
                ) : (
                  <span className="bingo-last-call-value">
                    <strong className="is-idle">—</strong>
                  </span>
                )}
              </span>
              <span className="bingo-last-call-hint">{lastHint}</span>
            </div>

            <div
              className="bingo-card-board"
              data-testid="bingo-card"
              role="group"
              aria-label="我的 5×5 宾果卡"
              aria-busy={!card}
            >
              {COLUMNS.map((letter, index) => (
                <span
                  className={`bingo-col-head bingo-col-${TONES[index]}`}
                  key={`head-${letter}`}
                  aria-hidden="true"
                >
                  {letter}
                </span>
              ))}
              {card
                ? card.map((row, rowIndex) =>
                    row.map((number, columnIndex) => {
                      const free = number === FREE_NUMBER;
                      const marked = free || myMarkedSet.has(number);
                      const isPending =
                        !marked && pendingSet.has(number);
                      const called = calledSet.has(number);
                      const available =
                        !ended &&
                        !free &&
                        called &&
                        !marked &&
                        !isPending;
                      const winning = winCells.has(
                        `${rowIndex}-${columnIndex}`,
                      );
                      const letter = free ? "★" : letterOf(number);
                      const stateLabel = free
                        ? "免费格，已默认标记"
                        : marked
                          ? "已标记"
                          : isPending
                            ? "正在标记"
                            : called
                              ? "已叫号，点击标记"
                              : "还没叫到这个号码，暂时不能点";
                      return (
                        <button
                          type="button"
                          key={`cell-${rowIndex}-${columnIndex}`}
                          className={`bingo-cell${free ? " is-free" : ""}${
                            marked ? " is-marked" : ""
                          }${isPending ? " is-pending" : ""}${
                            available ? " is-called" : ""
                          }${winning ? " is-win" : ""}`}
                          aria-label={
                            free
                              ? "中心免费格，已自动标记"
                              : `${letter} ${number}，${stateLabel}`
                          }
                          aria-pressed={marked}
                          data-number={number}
                          disabled={!available}
                          onClick={() => mark(number)}
                        >
                          <span className="bingo-cell-letter" aria-hidden="true">
                            {letter}
                          </span>
                          {free ? (
                            <span className="bingo-cell-number bingo-cell-free">
                              <b>FREE</b>
                              <small>免费</small>
                            </span>
                          ) : (
                            <span className="bingo-cell-number">{number}</span>
                          )}
                          {marked ? (
                            <span className="bingo-stamp" aria-hidden="true">
                              <Icon name="check" size={13} />
                            </span>
                          ) : null}
                          {isPending ? (
                            <span className="bingo-cell-dot" aria-hidden="true" />
                          ) : null}
                        </button>
                      );
                    }),
                  )
                : Array.from({ length: 25 }, (_, index) => (
                    <span
                      className="bingo-cell bingo-cell-skeleton"
                      key={`skeleton-${index}`}
                      aria-hidden="true"
                    />
                  ))}
            </div>

            <footer className="bingo-card-foot">
              <span>
                <Icon name="check" size={11} />
                中心格免费，默认已盖章
              </span>
              {ended ? (
                myLine.length ? (
                  <span className="bingo-foot-win">
                    <Icon name="spark" size={11} />
                    {lineName(myLine)} BINGO！
                  </span>
                ) : (
                  <span>本局已结束</span>
                )
              ) : missedCount > 0 ? (
                <span className="bingo-foot-warn">
                  <Icon name="clock" size={11} />
                  还有 {missedCount} 个已叫号未盖章
                </span>
              ) : (
                <span className="bingo-foot-done">
                  <Icon name="checks" size={11} />
                  已跟上所有叫号
                </span>
              )}
            </footer>
          </section>
        </div>

        <aside className="bingo-side">
          <BingoCalled
            bingo={bingo}
            last={last}
            cardNumbers={cardNumbers}
            markedNumbers={myMarkedSet}
          />
          <BingoPlayers room={room} bingo={bingo} me={me} />
          <div className="bingo-chat" data-testid="bingo-chat">
            <PartyChat
              room={room}
              me={me}
              onSend={onChat}
              placeholder={ended ? "本局结束，聊聊刚才的运气…" : "聊聊这局的运气…"}
              title="宾果聊天"
            />
          </div>
        </aside>
      </div>
    </div>
  );
}

function BingoCalled({
  bingo,
  last,
  cardNumbers,
  markedNumbers,
}: {
  bingo: BingoView;
  last: number | null;
  cardNumbers: Set<number>;
  markedNumbers: Set<number>;
}) {
  const newestFirst = [...bingo.called].reverse();
  return (
    <section
      className="bingo-called"
      data-testid="bingo-called"
      aria-label="已叫号码"
    >
      <header className="bingo-panel-head">
        <div>
          <span className="eyebrow">NUMBERS</span>
          <h3>已叫号码</h3>
        </div>
        <span className="bingo-panel-count">
          {bingo.called.length}
          <small>/{TOTAL_NUMBERS}</small>
        </span>
      </header>

      {newestFirst.length ? (
        <div className="bingo-called-list" role="list" aria-label="已叫号码列表">
          {newestFirst.map((number, index) => {
            const onMyCard = cardNumbers.has(number);
            const marked = markedNumbers.has(number);
            return (
              <span
                className={`bingo-called-pill bingo-col-${toneOf(
                  number,
                )}${onMyCard ? " is-hit" : ""}${
                  marked ? " is-marked" : ""
                }${number === last ? " is-latest" : ""}`}
                key={`${number}-${index}`}
                role="listitem"
                title={`${letterOf(number)} ${number}${
                  onMyCard ? " · 在你的卡上" : ""
                }${marked ? " · 已盖章" : ""}`}
              >
                <span aria-hidden="true">{letterOf(number)}</span>
                <b>{number}</b>
              </span>
            );
          })}
        </div>
      ) : (
        <p className="bingo-called-empty">
          第一个号码马上叫出，先看看自己的卡片。
        </p>
      )}

      <p className="bingo-called-note">
        <Icon name="spark" size={11} />
        最新号码排在最前 · 绿色表示已盖章 · 先连成横/竖/斜线者获胜。
      </p>
    </section>
  );
}

function BingoPlayers({
  room,
  bingo,
  me,
}: {
  room: PartyRoomView;
  bingo: BingoView;
  me: User;
}) {
  return (
    <section
      className="bingo-players"
      data-testid="bingo-players"
      aria-label="玩家印章进度"
    >
      <header className="bingo-panel-head">
        <div>
          <span className="eyebrow">PLAYERS</span>
          <h3>印章进度</h3>
        </div>
        <span className="bingo-panel-count">
          {room.players.length}
          <small> 人</small>
        </span>
      </header>

      <div className="bingo-player-list">
        {room.players.map((player) => (
          <BingoPlayerRow
            key={player.id}
            player={player}
            bingo={bingo}
            me={me}
            isHost={player.id === room.hostId}
          />
        ))}
      </div>

      <p className="bingo-players-note">
        <Icon name="lock" size={11} />
        只公开各自的印章数量，卡片号码只有本人可见。
      </p>
    </section>
  );
}

function BingoPlayerRow({
  player,
  bingo,
  me,
  isHost,
}: {
  player: PartyPlayerView;
  bingo: BingoView;
  me: User;
  isHost: boolean;
}) {
  const isMe = player.id === me.id;
  const isWinner = player.id === bingo.winnerId;
  const marked = numberedMarks(bingo.marks[player.id]).length;
  const count = Math.min(24, marked);
  const filled = Math.min(25, count + 1);
  const percent = Math.round((filled / 25) * 100);
  return (
    <article
      className={`bingo-player${isMe ? " is-me" : ""}${
        isWinner ? " is-winner" : ""
      }`}
      aria-label={`${player.name}${isMe ? "，我" : ""}${
        isHost ? "，房主" : ""
      }，已盖章 ${count}/24 格${isWinner ? "，宾果获胜" : ""}`}
    >
      <Avatar
        user={player}
        size={30}
        online={player.online}
        showMood={false}
      />
      <div className="bingo-player-body">
        <div className="bingo-player-name">
          <b>{player.name}</b>
          {isMe ? <em>我</em> : null}
          {isHost ? <Icon name="crown" size={11} /> : null}
          {isWinner ? <span className="bingo-player-win">BINGO</span> : null}
        </div>
        <span
          className="bingo-player-track"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={25}
          aria-valuenow={filled}
          aria-label={`${player.name} 的印章进度`}
        >
          <i style={{ width: `${percent}%` }} />
        </span>
      </div>
      <span className="bingo-player-score">
        {count}
        <small>格</small>
      </span>
    </article>
  );
}

function BingoResult({
  room,
  bingo,
  me,
  winner,
  myCount,
  myLine,
  isHost,
  onRematch,
  onLeave,
}: {
  room: PartyRoomView;
  bingo: BingoView;
  me: User;
  winner: PartyPlayerView | null;
  myCount: number;
  myLine: Array<[number, number]>;
  isHost: boolean;
  onRematch: () => void;
  onLeave: () => void;
}) {
  const isWin = winner?.id === me.id;
  const noWinner = winner === null;
  const title = isWin
    ? "BINGO！你赢了"
    : winner
      ? `${winner.name} 拿下 BINGO`
      : "本局无人宾果";
  const description = isWin
    ? `你连成了${lineName(myLine)}，${room.players.length} 人局里率先盖章成功。`
    : winner
      ? `${winner.name} 率先连成一条线，本局结束。再来一局试试手气。`
      : `${TOTAL_NUMBERS} 个号码全部叫完，还没有人连成一条线。`;

  return (
    <section
      className={`bingo-result${isWin ? " is-win" : ""}${
        noWinner ? " is-draw" : ""
      }`}
      data-testid="bingo-result"
      aria-live="polite"
      aria-label="宾果本局结果"
    >
      <span className="bingo-result-icon">
        {isWin ? (
          <Icon name="trophy" size={22} />
        ) : winner ? (
          <Avatar
            user={winner}
            size={36}
            online={winner.online}
            showMood={false}
          />
        ) : (
          <Icon name="dice" size={22} />
        )}
      </span>

      <div className="bingo-result-copy">
        <span className="eyebrow light">BINGO RESULT</span>
        <h3>{title}</h3>
        <p>{description}</p>
        <div className="bingo-result-stats">
          <span>
            <small>叫号</small>
            <b>
              {bingo.called.length}
              <em>/{TOTAL_NUMBERS}</em>
            </b>
          </span>
          <span>
            <small>我的印章</small>
            <b>
              {myCount}
              <em>/24</em>
            </b>
          </span>
          <span>
            <small>玩家</small>
            <b>{room.players.length}</b>
          </span>
        </div>
      </div>

      <div className="bingo-result-actions">
        {isHost ? (
          <button
            type="button"
            className="bingo-action bingo-action-primary"
            onClick={onRematch}
          >
            <Icon name="refresh" size={15} />
            再来一局
          </button>
        ) : (
          <span className="bingo-result-wait">
            <Icon name="clock" size={12} />
            等房主发起再来一局…
          </span>
        )}
        <button
          type="button"
          className="bingo-action bingo-action-ghost"
          onClick={onLeave}
        >
          <Icon name="logout" size={14} />
          退出房间
        </button>
      </div>
    </section>
  );
}
