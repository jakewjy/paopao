import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactElement,
} from "react";
import { giftById } from "../../../shared/gifts.ts";
import {
  GIFT_EFFECT_EXIT_MS,
  GIFT_EFFECT_TIER,
  giftEffectSpec,
  type GiftEffectSpec,
} from "../giftEffectSpec.ts";
import { mountGiftCanvas } from "../giftEffectCanvas.ts";
import { prefersReducedMotion } from "../motion.ts";
import { playEffectSound, type EffectSoundKind } from "../effectSounds";

/**
 * 一次送礼特效播放请求。
 *
 * App 在「送出成功」后把 `key` 换成新值即触发重播（连送两件同一礼物也会再播一次）；
 * 送礼物弹窗的「预览特效」用 `preview: true`，文案不伪装成真实送达。
 */
export type GiftEffectRequest = {
  /** 唯一且递增：同一个 key 只播一次，换 key 就重播。 */
  key: number;
  /** 礼物 id（= GIFT_CATALOG 的 id）。 */
  giftId: string;
  /** 收礼人展示名（预览时没有）。 */
  toName?: string;
  /** 祝福语原文（空 = 没有祝福语）。 */
  note?: string;
  /** 本次增加的亲密度。 */
  intimacy?: number;
  /** 是不是「预览特效」（弹窗里点预览）：只放动画，不写「已送达」。 */
  preview?: boolean;
  /** 收礼方视角：对方送礼 / 打开会话补播时为 true，卡片文案改成「收到 …」。 */
  incoming?: boolean;
  /** 送礼人展示名（仅 incoming 时展示）。 */
  fromName?: string;
};

type Props = {
  request: GiftEffectRequest | null;
  /** 演完（或用户跳过）后通知 App 卸载浮层。 */
  onDone: () => void;
};

/** 减少动效模式下的演出时长：只留卡片淡入淡出，不做舞台运动。 */
const REDUCED_DURATION = 1200;
const REDUCED_EXIT = 300;
/** 演出结束后卡片多留的时间（ms）：让「已送出给 TA · 亲密度 +N」看得清。 */
const GIFT_EFFECT_LINGER_MS = 2600;

/** 演出期间让开底部 AI 宠物挂件（它的 z-index 比聊天浮层高，手机会压住卡片）。 */
let activeEffectCount = 0;

/**
 * 送礼特效浮层。
 *
 * 设计（GIFT_EFFECT_SPEC.md）：
 * - 全屏 fixed 覆盖层，压在送礼物弹窗之上、全局 toast（z-index 100）之下；
 * - 分三层：`backdrop`（压暗 + 礼物主色晕染）→ `canvas`（专属粒子）→
 *   `stage`（每件礼物自己的 DOM 舞台）→ `card`（礼物名 / 旁白 / 祝福语 /
 *   亲密度 / 收礼人），档位越高层数越多（tier≥3 叠光柱，tier=4 叠双光环）；
 * - **每件礼物的舞台 DOM 都不一样**（花瓣 / 糖果 / 奶茶杯 / 蛋糕 / 城堡 / 戒指…），
 *   CSS 也只按 `[data-gift-id]` 各自实现，没有一套通用动画复用到 10 件礼物上；
 * - 演出结束自动退场；点浮层任意位置、按 Esc、点「跳过」都会立刻结束；
 * - 系统开启「减少动态效果」时：不画 canvas、不跑舞台位移，只留一张静态卡片。
 */
export function GiftEffect({ request, onDone }: Props) {
  const [leaving, setLeaving] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const dimsRef = useRef({ width: 0, height: 0 });
  const spec: GiftEffectSpec | null = request ? giftEffectSpec(request.giftId) : null;
  const def = request ? giftById(request.giftId) : null;
  const reduced = useMemo(() => prefersReducedMotion(), []);
  const reducedRef = useRef(reduced);
  reducedRef.current = reduced;

  // 演出期间隐藏 AI 宠物挂件：它在手机上固定停在底部中间，会挡住卡片文案。
  useEffect(() => {
    if (!request) return;
    activeEffectCount += 1;
    document.documentElement.classList.add("gift-fx-active");
    return () => {
      activeEffectCount = Math.max(0, activeEffectCount - 1);
      if (activeEffectCount === 0) {
        document.documentElement.classList.remove("gift-fx-active");
      }
    };
  }, [request?.key]);

  // 一次请求 = 一轮演出：先复位退场态，再排「开始退场」和「回调卸载」两个定时器。
  useEffect(() => {
    if (!request || !spec) return;
    setLeaving(false);
    // 音效按档位递进：小惊喜「咻叮」→ 史诗五音号角（预览特效同样会响，帮用户先听再送）。
    playEffectSound(`gift-${spec.tier}` as EffectSoundKind);
    // 收礼方在手机上收到礼物时轻震一下（Android/支持 vibrate 的浏览器；
    // iOS Safari 和桌面没有这个 API，静默跳过，不影响演出）。
    if (request.incoming) {
      const patterns: Record<number, number[]> = {
        1: [18, 50, 18],
        2: [22, 60, 22, 60, 30],
        3: [26, 70, 26, 70, 45],
        4: [32, 90, 38, 90, 70],
      };
      try {
        navigator.vibrate?.(patterns[spec.tier] ?? patterns[2]);
      } catch {
        /* 不支持震动：忽略 */
      }
    }
    // 演出结束后多停留一会儿（2026-11-30 用户要求「停留时间久一点」）：
    // 舞台动画照旧播 spec.duration，卡片和压暗的背景再留 LINGER_MS 让人看清楚。
    const playMs = reducedRef.current
      ? REDUCED_DURATION
      : spec.duration + GIFT_EFFECT_LINGER_MS;
    const exitMs = reducedRef.current ? REDUCED_EXIT : GIFT_EFFECT_EXIT_MS;
    const leaveTimer = window.setTimeout(() => setLeaving(true), playMs);
    const doneTimer = window.setTimeout(() => onDone(), playMs + exitMs);
    return () => {
      window.clearTimeout(leaveTimer);
      window.clearTimeout(doneTimer);
    };
  }, [request?.key, request, spec, onDone]);

  // 画布粒子：每轮演出重新挂载，卸载时把 rAF / 监听一起收掉。
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!request || !spec || !canvas || reducedRef.current) return;
    return mountGiftCanvas(canvas, {
      kind: spec.particle,
      density: spec.density,
      accent: def?.accent ?? "#c9a227",
      tint: def?.tint ?? "#fff8dc",
      duration: spec.duration,
    });
  }, [request?.key, request, spec, def?.accent, def?.tint]);

  // Esc 立刻结束；浮层里再点任何地方也算跳过（演出不阻塞任何主流程）。
  useEffect(() => {
    if (!request) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onDone();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [request, onDone]);

  const skip = useCallback(() => onDone(), [onDone]);

  if (!request || !spec) return null;

  const tierMeta = GIFT_EFFECT_TIER[spec.tier];
  const preview = Boolean(request.preview);
  const note = (request.note ?? "").trim();
  const intimacy = Math.max(0, Math.round(request.intimacy ?? 0));
  const toName = (request.toName ?? "").trim();
  const fromName = (request.fromName ?? "").trim();

  const metaText = preview
    ? "特效预览 · 实际送出时会放给好友看"
    : request.incoming
      ? `收到${fromName ? ` ${fromName} ` : ""}的礼物${
          intimacy > 0 ? ` · 亲密度 +${intimacy}` : ""
        }`
      : intimacy > 0
        ? `已送出${toName ? `给 ${toName}` : ""} · 亲密度 +${intimacy}`
        : `已送出${toName ? `给 ${toName}` : ""}`;

  return (
    <div
      className={`gift-fx${leaving ? " is-leaving" : ""}${preview ? " is-preview" : ""}${
        reduced ? " is-reduced" : ""
      }`}
      data-testid="gift-effect"
      data-gift-id={spec.giftId}
      data-tier={spec.tier}
      data-preview={preview ? "true" : "false"}
      data-direction={request.incoming ? "incoming" : "outgoing"}
      data-reduced={reduced ? "true" : "false"}
      style={
        {
          "--fx-duration": `${reduced ? REDUCED_DURATION : spec.duration}ms`,
          "--fx-scrim": spec.scrim,
          "--fx-accent": def?.accent ?? "#c9a227",
          "--fx-tint": def?.tint ?? "#fff8dc",
          "--fx-density": spec.density,
        } as CSSProperties
      }
      onClick={skip}
      role="presentation"
    >
      <span className="gift-fx-backdrop" aria-hidden="true" />
      {/* 氛围层：漂浮光斑 + 呼吸光晕 + 暗角，档位越高光斑越多（1→9 颗 … 4→18 颗）。 */}
      <span className="gift-fx-ambient" aria-hidden="true" data-tier={spec.tier}>
        {Array.from({ length: 6 + spec.tier * 3 }, (_, index) => (
          <i
            key={index}
            style={
              {
                "--bx": `${(index * 37 + 11) % 96}%`,
                "--by": `${(index * 53 + 7) % 88}%`,
                "--bs": `${4 + (index % 4) * 3}px`,
                "--bd": `${(index % 5) * 0.9}s`,
                "--bt": `${7 + (index % 6) * 1.6}s`,
              } as CSSProperties
            }
          />
        ))}
      </span>
      {tierMeta.rays ? <span className="gift-fx-rays" aria-hidden="true" /> : null}
      {reduced ? null : (
        <canvas className="gift-fx-canvas" ref={canvasRef} data-testid="gift-effect-canvas" aria-hidden="true" />
      )}
      <div className="gift-fx-stage" aria-hidden="true" data-testid="gift-effect-stage">
        <GiftStage giftId={spec.giftId} />
      </div>

      <div className="gift-fx-card" data-testid="gift-effect-card" role="status" aria-live="polite">
        <span className="gift-fx-tier" data-tier={spec.tier}>
          {tierMeta.label}
        </span>
        <span className="gift-fx-head">
          <span className="gift-fx-emoji" aria-hidden="true">
            {def?.emoji ?? "🎁"}
          </span>
          <span className="gift-fx-title">
            <b className="gift-fx-name">{def?.name ?? "礼物"}</b>
            <small className="gift-fx-effect">{spec.title}</small>
          </span>
        </span>
        <p className="gift-fx-line">{spec.line}</p>
        {note ? (
          <p className="gift-fx-note" data-testid="gift-effect-note">
            “{note}”
          </p>
        ) : null}
        <p className="gift-fx-meta">{metaText}</p>
        <button
          type="button"
          className="gift-fx-skip"
          data-testid="gift-effect-skip"
          onClick={(event) => {
            event.stopPropagation();
            skip();
          }}
        >
          跳过
        </button>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 舞台：每件礼物一套只属于它的 DOM                                            */
/* -------------------------------------------------------------------------- */

/** 花瓣 / 星屑这类重复元素：`--i` 是序号，CSS 用 calc(var(--i) * …) 铺开。 */
function repeated(
  count: number,
  render: (index: number, style: CSSProperties) => ReactElement,
) {
  return Array.from({ length: count }, (_, index) =>
    render(index, { "--i": index } as CSSProperties),
  );
}

/**
 * 礼物专属舞台。
 *
 * 这里只是把「结构」写出来（CSS 负责长什么样、怎么动）；每件礼物元素数量、
 * 层次都刻意不同 —— 小雏菊是 8 瓣花心 + 飘散花粉，城堡是 3 座塔 + 城墙 +
 * 城门 + 旗帜 + 星空，永恒之约是 8 道光柱 + 双层光环 + 钻戒 + 刻字。
 * 新增礼物时在这里加一个 case，并在 giftEffect.css 里补它的造型动画。
 */
function GiftStage({ giftId }: { giftId: string }) {
  switch (giftId) {
    /* ---------- 1 小雏菊：一朵花慢慢转正、花粉飘散 ---------- */
    case "daisy":
      return (
        <div className="fx fx-daisy" data-testid="gift-effect-daisy">
          <span className="fx-daisy-glow" />
          <span className="fx-daisy-stem" />
          <span className="fx-daisy-leaf fx-daisy-leaf-l" />
          <span className="fx-daisy-leaf fx-daisy-leaf-r" />
          <span className="fx-daisy-bloom">
            {repeated(8, (index, style) => (
              <i key={index} className="fx-daisy-petal" style={style} />
            ))}
            <i className="fx-daisy-core" />
          </span>
          {repeated(4, (index, style) => (
            <i key={index} className="fx-daisy-pollen" style={style} />
          ))}
        </div>
      );

    /* ---------- 2 星星糖：糖纸一拆，糖果跳出来 ---------- */
    case "candy":
      return (
        <div className="fx fx-candy" data-testid="gift-effect-candy">
          <span className="fx-candy-glow" />
          <span className="fx-candy-drop">
            <i className="fx-candy-wrap fx-candy-wrap-l" />
            <i className="fx-candy-wrap fx-candy-wrap-r" />
            <i className="fx-candy-body" />
            <i className="fx-candy-shine" />
          </span>
          {repeated(6, (index, style) => (
            <i key={index} className="fx-candy-fleck" style={style} />
          ))}
        </div>
      );

    /* ---------- 3 热奶茶：杯子落下、热气上升、珍珠弹跳 ---------- */
    case "milktea":
      return (
        <div className="fx fx-milktea" data-testid="gift-effect-milktea">
          <span className="fx-cup-glow" />
          {repeated(3, (index, style) => (
            <i key={index} className="fx-cup-steam" style={style} />
          ))}
          <span className="fx-cup">
            <i className="fx-cup-lid" />
            <i className="fx-cup-straw" />
            <i className="fx-cup-tea" />
            <i className="fx-cup-shine" />
            {repeated(5, (index, style) => (
              <i key={index} className="fx-cup-pearl" style={style} />
            ))}
          </span>
        </div>
      );

    /* ---------- 4 玫瑰：花茎抽长、花瓣层叠展开 ---------- */
    case "rose":
      return (
        <div className="fx fx-rose" data-testid="gift-effect-rose">
          <span className="fx-rose-glow" />
          <span className="fx-rose-stem" />
          <i className="fx-rose-leaf" />
          <span className="fx-rose-bloom">
            {repeated(7, (index, style) => (
              <i key={index} className="fx-rose-petal" style={style} />
            ))}
            <i className="fx-rose-heart" />
          </span>
        </div>
      );

    /* ---------- 5 生日蛋糕：蛋糕升起、三根蜡烛依次点亮 ---------- */
    case "cake":
      return (
        <div className="fx fx-cake" data-testid="gift-effect-cake">
          <span className="fx-cake-glow" />
          <span className="fx-cake-stack">
            <span className="fx-cake-candles">
              {repeated(3, (index, style) => (
                <i key={index} className="fx-candle" style={style}>
                  <b className="fx-flame" />
                </i>
              ))}
            </span>
            <i className="fx-cake-cream" />
            <i className="fx-cake-body" />
            <i className="fx-cake-plate" />
          </span>
          <span className="fx-cake-ring" />
        </div>
      );

    /* ---------- 6 烟花：城市天际线上空连放三发 ---------- */
    case "firework":
      return (
        <div className="fx fx-firework" data-testid="gift-effect-firework">
          <span className="fx-fw-sky" />
          <span className="fx-fw-city">
            {repeated(9, (index, style) => (
              <i key={index} className="fx-fw-tower" style={style} />
            ))}
          </span>
          {repeated(3, (index, style) => (
            <i key={index} className="fx-fw-rocket" style={style} />
          ))}
          {repeated(3, (index, style) => (
            <i key={index} className="fx-fw-burst" style={style} />
          ))}
        </div>
      );

    /* ---------- 7 心意礼盒：盒盖弹开、爱心涌上来 ---------- */
    case "heartbox":
      return (
        <div className="fx fx-heartbox" data-testid="gift-effect-heartbox">
          <span className="fx-box-glow" />
          <span className="fx-box">
            {repeated(5, (index, style) => (
              <i key={index} className="fx-box-heart" style={style}>
                ❤
              </i>
            ))}
            <i className="fx-box-body" />
            <i className="fx-box-ribbon-v" />
            <i className="fx-box-ribbon-h" />
            <i className="fx-box-lid" />
          </span>
          {repeated(4, (index, style) => (
            <i key={index} className="fx-loose-heart" style={style}>
              ♥
            </i>
          ))}
        </div>
      );

    /* ---------- 8 抱抱熊：小熊一蹦一跳地张开手 ---------- */
    case "teddy":
      return (
        <div className="fx fx-teddy" data-testid="gift-effect-teddy">
          <span className="fx-teddy-glow" />
          <span className="fx-teddy-bear">
            <i className="fx-teddy-ear fx-l" />
            <i className="fx-teddy-ear fx-r" />
            <span className="fx-teddy-head">
              <i className="fx-teddy-eye fx-l" />
              <i className="fx-teddy-eye fx-r" />
              <i className="fx-teddy-muzzle" />
              <i className="fx-teddy-nose" />
            </span>
            <i className="fx-teddy-arm fx-l" />
            <i className="fx-teddy-arm fx-r" />
            <i className="fx-teddy-body" />
            <i className="fx-teddy-foot fx-l" />
            <i className="fx-teddy-foot fx-r" />
            <i className="fx-teddy-bow" />
          </span>
          {repeated(4, (index, style) => (
            <i key={index} className="fx-teddy-bubble" style={style} />
          ))}
        </div>
      );

    /* ---------- 9 泡泡城堡：三座塔 + 城墙 + 城门从地平线升起 ---------- */
    case "castle":
      return (
        <div className="fx fx-castle" data-testid="gift-effect-castle">
          <span className="fx-castle-sky" />
          <span className="fx-castle-stars">
            {repeated(7, (index, style) => (
              <i key={index} className="fx-castle-star" style={style} />
            ))}
          </span>
          <span className="fx-castle-glow" />
          <span className="fx-castle-hill" />
          <span className="fx-castle-build">
            <span className="fx-castle-tower fx-t1">
              <i className="fx-tower-body" />
              <i className="fx-tower-roof" />
              <i className="fx-tower-flag" />
            </span>
            <span className="fx-castle-tower fx-t2">
              <i className="fx-tower-body" />
              <i className="fx-tower-roof" />
              <i className="fx-tower-flag" />
            </span>
            <span className="fx-castle-tower fx-t3">
              <i className="fx-tower-body" />
              <i className="fx-tower-roof" />
              <i className="fx-tower-flag" />
            </span>
            <span className="fx-castle-wall">
              <i className="fx-castle-gate" />
              {repeated(5, (index, style) => (
                <i key={index} className="fx-castle-window" style={style} />
              ))}
            </span>
          </span>
        </div>
      );

    /* ---------- 10 永恒之约：光柱 + 双光环 + 钻戒旋转 + 刻字 ---------- */
    case "promise":
      return (
        <div className="fx fx-promise" data-testid="gift-effect-promise">
          <span className="fx-promise-rays">
            {repeated(8, (index, style) => (
              <i key={index} className="fx-beam" style={style} />
            ))}
          </span>
          <span className="fx-promise-halo" />
          <span className="fx-promise-halo fx-halo-2" />
          <span className="fx-ring-scene">
            <i className="fx-ring" />
            <i className="fx-ring-inner" />
            <i className="fx-diamond" />
            <i className="fx-diamond-spark" />
          </span>
          <span className="fx-promise-seal">1314</span>
        </div>
      );

    default:
      return (
        <div className="fx fx-generic" data-testid="gift-effect-generic">
          <span className="fx-generic-burst" />
          <span className="fx-generic-emoji">{giftById(giftId)?.emoji ?? "🎁"}</span>
        </div>
      );
  }
}
