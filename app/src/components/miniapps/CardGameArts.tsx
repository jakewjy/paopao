import type { CSSProperties } from "react";
import "./cardgame-covers.css";

/**
 * 纸牌类小游戏封面：不再共用「A K Q 三张牌」，每款游戏画自己的牌桌。
 *
 * 辨识思路：颜色只是辅助，真正区分靠各自的「牌桌摆法」剪影——
 *   纸牌接龙：K→7 红黑交替的阶梯牌列 + 右上收牌位
 *   空当接龙：顶部 4 个空位格 + 8 列全明牌
 *   蜘蛛纸牌：10 列窄牌墙 + 同花色 K→9 一条龙 + 角落蛛网
 *   21 点：庄家/闲家上下两排牌 + 正中间的大号「21」+ 筹码
 *   战争纸牌：左右两张牌对撞 + VS + 各自牌堆
 *   小丑扑克：戴小丑帽的 JOKER 牌 + ×2 / ×4 倍率筹码
 *
 * 全部用 DOM / CSS 画（和项目里其它封面一致，不依赖图片资源），
 * 尺寸统一用容器查询单位 cqw，卡片封面和 mini 方图封面共用一套构图。
 */

type CardSpec = {
  rank: string;
  suit: string;
  red?: boolean;
};

function FaceCard({
  card,
  className,
  style,
}: {
  card: CardSpec;
  className?: string;
  style?: CSSProperties;
}) {
  return (
    <span className={`cg-card up${card.red ? " red" : ""}${className ? ` ${className}` : ""}`} style={style}>
      <b>{card.rank}</b>
      <i>{card.suit}</i>
    </span>
  );
}

function CardBack({ className, style }: { className?: string; style?: CSSProperties }) {
  return <span className={`cg-card back${className ? ` ${className}` : ""}`} style={style} />;
}

/* ---------------------------------------------------------------- 纸牌接龙 */

export function KlondikeArt() {
  /** 一列 K→7、红黑交替的完整接龙，正好是 Klondike 里最常见的画面。 */
  const cascade: CardSpec[] = [
    { rank: "K", suit: "♠" },
    { rank: "Q", suit: "♥", red: true },
    { rank: "J", suit: "♠" },
    { rank: "10", suit: "♥", red: true },
    { rank: "9", suit: "♠" },
    { rank: "8", suit: "♥", red: true },
    { rank: "7", suit: "♠" },
  ];
  return (
    <div className="cardgame-art klondike-art">
      <div className="cardgame-stage">
        <div className="klondike-foundation">
          {[0, 1, 2, 3].map((slot) =>
            slot === 3 ? (
              <span className="klondike-slot filled" key={slot}>
                <b>A</b>
                <i>♠</i>
              </span>
            ) : (
              <span className="klondike-slot" key={slot} />
            ),
          )}
        </div>
        <div className="klondike-tableau">
          {cascade.map((card, index) => (
            <span
              className="klondike-col"
              key={`${card.rank}${card.suit}`}
              style={{ left: `${4.4 + index * 12.9}%` }}
            >
              <FaceCard card={card} />
              {Array.from({ length: index }).map((_, back) => (
                <CardBack key={back} />
              ))}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- 空当接龙 */

export function FreeCellArt() {
  const columns: Array<{ card: CardSpec; buried: CardSpec[]; top: string }> = [
    { card: { rank: "8", suit: "♣" }, buried: [{ rank: "10", suit: "♠" }, { rank: "9", suit: "♦", red: true }], top: "31%" },
    {
      card: { rank: "3", suit: "♥", red: true },
      buried: [{ rank: "6", suit: "♣" }, { rank: "5", suit: "♦", red: true }, { rank: "4", suit: "♠" }],
      top: "33%",
    },
    {
      card: { rank: "J", suit: "♦", red: true },
      buried: [{ rank: "K", suit: "♥", red: true }, { rank: "Q", suit: "♠" }],
      top: "31%",
    },
    {
      card: { rank: "9", suit: "♠" },
      buried: [{ rank: "J", suit: "♠" }, { rank: "10", suit: "♥", red: true }],
      top: "34%",
    },
    {
      card: { rank: "A", suit: "♥", red: true },
      buried: [{ rank: "3", suit: "♦", red: true }, { rank: "2", suit: "♠" }],
      top: "32%",
    },
    {
      card: { rank: "6", suit: "♦", red: true },
      buried: [{ rank: "8", suit: "♥", red: true }, { rank: "7", suit: "♠" }],
      top: "34%",
    },
    {
      card: { rank: "4", suit: "♦", red: true },
      buried: [{ rank: "6", suit: "♥", red: true }, { rank: "5", suit: "♠" }],
      top: "30%",
    },
    { card: { rank: "Q", suit: "♦", red: true }, buried: [{ rank: "K", suit: "♣" }], top: "33%" },
  ];
  return (
    <div className="cardgame-art freecell-art">
      <div className="cardgame-stage">
        <div className="fc-free-cells">
          {[0, 1, 2, 3].map((cell) =>
            cell === 2 ? (
              <span className="fc-slot filled" key={cell}>
                <b>9</b>
                <i>♥</i>
              </span>
            ) : (
              <span className="fc-slot" key={cell} />
            ),
          )}
        </div>
        <div className="fc-foundation">
          {[0, 1, 2, 3].map((slot) =>
            slot === 0 ? (
              <span className="fc-slot filled" key={slot}>
                <b>A</b>
                <i>♠</i>
              </span>
            ) : (
              <span className="fc-slot" key={slot} />
            ),
          )}
        </div>
        <div className="fc-tableau">
          {columns.map(({ card, buried, top }, index) => (
            <span
              className="fc-col"
              key={`${card.rank}${card.suit}`}
              style={{ left: `${3 + index * 12.1}%`, top }}
            >
              {buried.map((hidden) => (
                <span className="cg-card up fc-sliver" key={`${hidden.rank}${hidden.suit}`}>
                  <b>{hidden.rank}</b>
                </span>
              ))}
              <FaceCard card={card} />
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- 蜘蛛纸牌 */

export function SpiderArt() {
  /** 第 5 列是一条同花色 K→9，也就是蜘蛛纸牌要「收整副」的那条龙。 */
  const run: CardSpec[] = [
    { rank: "K", suit: "♠" },
    { rank: "Q", suit: "♠" },
    { rank: "J", suit: "♠" },
    { rank: "10", suit: "♠" },
    { rank: "9", suit: "♠" },
  ];
  const columns: Array<{ card: CardSpec; buried: CardSpec[]; top: string } | null> = [
    {
      card: { rank: "6", suit: "♥", red: true },
      buried: [{ rank: "8", suit: "♥", red: true }, { rank: "7", suit: "♥", red: true }],
      top: "42%",
    },
    {
      card: { rank: "2", suit: "♣" },
      buried: [{ rank: "5", suit: "♣" }, { rank: "4", suit: "♣" }, { rank: "3", suit: "♣" }],
      top: "37%",
    },
    { card: { rank: "J", suit: "♦", red: true }, buried: [{ rank: "Q", suit: "♦", red: true }], top: "45%" },
    {
      card: { rank: "4", suit: "♠" },
      buried: [{ rank: "6", suit: "♠" }, { rank: "5", suit: "♠" }],
      top: "40%",
    },
    null,
    {
      card: { rank: "8", suit: "♥", red: true },
      buried: [{ rank: "10", suit: "♥", red: true }, { rank: "9", suit: "♥", red: true }],
      top: "43%",
    },
    {
      card: { rank: "A", suit: "♣" },
      buried: [{ rank: "4", suit: "♣" }, { rank: "3", suit: "♣" }, { rank: "2", suit: "♣" }],
      top: "36%",
    },
    { card: { rank: "Q", suit: "♦", red: true }, buried: [{ rank: "K", suit: "♦", red: true }], top: "44%" },
    {
      card: { rank: "3", suit: "♠" },
      buried: [{ rank: "5", suit: "♠" }, { rank: "4", suit: "♠" }],
      top: "40%",
    },
    {
      card: { rank: "10", suit: "♥", red: true },
      buried: [
        { rank: "K", suit: "♥", red: true },
        { rank: "Q", suit: "♥", red: true },
        { rank: "J", suit: "♥", red: true },
      ],
      top: "38%",
    },
  ];
  return (
    <div className="cardgame-art spider-art">
      <span className="spider-art-web" />
      <svg className="spider-art-spider" viewBox="0 0 60 66" aria-hidden="true">
        <path d="M30 0 V26" stroke="rgba(255,255,255,0.5)" strokeWidth="0.9" />
        <g stroke="#1b0f2b" strokeWidth="2.6" strokeLinecap="round" fill="none">
          <path d="M23 31 L9 23 M23 34 L7 31 M23 37 L9 43 M24 40 L15 51" />
          <path d="M37 31 L51 23 M37 34 L53 31 M37 37 L51 43 M36 40 L45 51" />
        </g>
        <ellipse cx="30" cy="33" rx="8.6" ry="9.4" fill="#1b0f2b" />
        <ellipse cx="30" cy="33" rx="4.2" ry="4.8" fill="#3a2357" />
        <circle cx="30" cy="27.5" r="5.2" fill="#26163a" />
        <circle cx="27.8" cy="26.6" r="1.15" fill="#ffe08a" />
        <circle cx="32.2" cy="26.6" r="1.15" fill="#ffe08a" />
      </svg>
      <div className="cardgame-stage">
        <div className="spider-tableau">
          {columns.map((column, index) => (
            <span
              className={`spider-col${column === null ? " run" : ""}`}
              key={index}
              style={{ left: `${2.2 + index * 9.7}%`, top: column?.top }}
            >
              {column === null
                ? run.map((card) => <FaceCard card={card} key={`${card.rank}${card.suit}`} />)
                : (
                  <>
                    {column.buried.map((hidden) => (
                      <span className="cg-card up spider-sliver" key={`${hidden.rank}${hidden.suit}`}>
                        <b>{hidden.rank}</b>
                      </span>
                    ))}
                    <FaceCard card={column.card} />
                  </>
                )}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- 21 点 */

export function BlackjackArt() {
  return (
    <div className="cardgame-art blackjack-art">
      <div className="cardgame-stage">
        <div className="bj-hand dealer">
          <CardBack style={{ transform: "rotate(-8deg) translateY(-1cqw)" }} />
          <FaceCard card={{ rank: "7", suit: "♦", red: true }} style={{ transform: "rotate(6deg)" }} />
        </div>
        <div className="bj-chips">
          <i className="chip c1" />
          <i className="chip c2" />
          <i className="chip c3" />
        </div>
        <span className="bj-score">21</span>
        <span className="bj-word">BLACKJACK</span>
        <div className="bj-hand player">
          <FaceCard card={{ rank: "A", suit: "♥", red: true }} style={{ transform: "rotate(7deg)" }} />
          <FaceCard card={{ rank: "K", suit: "♠" }} style={{ transform: "rotate(-5deg)" }} />
        </div>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- 战争纸牌 */

export function WarArt() {
  return (
    <div className="cardgame-art war-art">
      <span className="war-glow left" />
      <span className="war-glow right" />
      <div className="cardgame-stage">
        <div className="war-pile left">
          <CardBack />
          <CardBack />
          <CardBack />
        </div>
        <div className="war-pile right">
          <CardBack />
          <CardBack />
          <CardBack />
        </div>
        <FaceCard
          card={{ rank: "8", suit: "♥", red: true }}
          className="war-card left"
          style={{ transform: "rotate(-9deg)" }}
        />
        <FaceCard
          card={{ rank: "K", suit: "♠" }}
          className="war-card right"
          style={{ transform: "rotate(9deg)" }}
        />
        <span className="war-burst" />
        <span className="war-vs">VS</span>
        <span className="war-crown">♔</span>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- 小丑扑克 */

export function JokerPokerArt() {
  return (
    <div className="cardgame-art jokerpoker-art">
      <div className="cardgame-stage">
        <span className="jp-spark one" />
        <span className="jp-spark two" />
        <span className="jp-bigcard">
          <span className="jp-inner" />
          <span className="jp-face">
            <i className="jp-eye left" />
            <i className="jp-eye right" />
            <i className="jp-nose" />
            <i className="jp-mouth" />
          </span>
          <b className="jp-word">JOKER</b>
        </span>
        <span className="jp-hat">
          <i className="jp-hat-cone" />
          <i className="jp-hat-brim" />
          <i className="jp-hat-bell" />
        </span>
        <span className="jp-token gold">×2</span>
        <span className="jp-token pink">×4</span>
      </div>
    </div>
  );
}
