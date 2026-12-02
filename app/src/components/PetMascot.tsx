import { useId, type CSSProperties } from "react";
import { PetMascotMale } from "./PetMascotMale.tsx";
import { PetCosmetics, petLookStyle } from "./PetCosmetics.tsx";
import { PET_LOOK_DEFAULT, type PetLook } from "../../../shared/petCosmetics.ts";

/**
 * 「小泡泡」· v5「蓝调校园」女版（从零重绘）
 * ------------------------------------------------------------
 * 设计语言取自用户参考图（只取语言，不复制构图）：
 *   · 深海蓝分层大波浪长发 + 头顶大卷/发圈髻 + 碎刘海 + 过腰长侧发
 *   · 动漫大眼：深海蓝渐变虹膜 + 深色瞳孔 + 粗上睫毛 + 多高光
 *   · 软腮红 + 微笑小虎牙 + happy 单眼 wink
 *   · 奶油白有领短袖衬衫 + 灰蓝百褶裙（及膝）+ 蓝/黄多层蝴蝶结
 *   · 白短袜 + 深色乐福鞋；一手比耶、一手叉腰
 *   · 爱心气泡「心泡」companion（happy/notify 明显，idle 淡淡的）
 *
 * 技术契约（AI_PET_SPEC §10.2 / §19.2，保持不变）：
 *   · 根节点 .pet-mascot + data-expression / data-skin / data-gender /
 *     data-facing / data-gliding + aria-hidden
 *   · 10 表情 / 3 皮肤（只换 --pet-* 变量）/ 视线由祖先 --pet-look-x/y 驱动
 *   · .is-talking 口型、.is-bounce / .is-hop 工具类、reduced-motion 静止、
 *     html[data-perf="low"] 降级
 *   · height = size，width = size * 5/6
 * 纯内联 SVG + CSS，无外链素材；不读业务状态、不发请求、不依赖 App 上下文。
 */

export type PetExpression =
  | "idle"
  | "happy"
  | "curious"
  | "thinking"
  | "sleepy"
  | "dizzy"
  | "held"
  | "notify"
  | "talk"
  | "shy";

export type PetSkin = "bubble" | "sakura" | "mint";

type Props = {
  expression?: PetExpression;
  talking?: boolean;
  skin?: PetSkin;
  /** 高度 px（默认 112）；宽度按 5:6 比例自适应。 */
  size?: number;
  className?: string;
  /** 滑翔朝向；null = 静止（根节点不输出 data-facing）。 */
  facing?: "left" | "right" | null;
  /** 是否正在滑翔：轻微前倾 + 悬浮加快 + 泡泡尾迹。 */
  gliding?: boolean;
  /** 助手性别：默认女生；male 时渲染男版组件。 */
  gender?: "female" | "male";
  /** 泡泡衣橱 Look；缺省 = 默认校园制服，向后兼容。 */
  look?: PetLook;
};

const VIEW_W = 200;
const VIEW_H = 240;

/* 眼睛外轮廓（左右眼镜像；clipPath / 眼白 / 虹膜裁切都靠它） */
const EYE_L =
  "M 92.2 92.2 C 89.6 85.4 85.2 80.8 79.4 80.4 C 74.4 80 69.8 83.8 67 89.6 C 66.2 90.8 65.6 92.4 65.2 93.6 C 67.2 99.2 72.8 103.6 79.4 103.8 C 85.2 104 90.2 99.6 92.2 92.2 Z";
const EYE_R =
  "M 107.8 92.2 C 110.4 85.4 114.8 80.8 120.6 80.4 C 125.6 80 130.2 83.8 133 89.6 C 133.8 90.8 134.4 92.4 134.8 93.6 C 132.8 99.2 127.2 103.6 120.6 103.8 C 114.8 104 109.8 99.6 107.8 92.2 Z";

/** 4 角小星光（爱心气泡旁边的小闪） */
const SPARK_PATH =
  "M0 -3.4C0.5 -1.1 1.1 -0.5 3.4 0C1.1 0.5 0.5 1.1 0 3.4C-0.5 1.1 -1.1 0.5 -3.4 0C-1.1 -0.5 -0.5 -1.1 0 -3.4Z";

/** 小爱心（发夹 / 心泡共用，以 0 0 为中心，约 22×18 视野） */
const HEART_PATH =
  "M0 7.2C-7 2.4 -11 -1.6 -11 -5.8C-11 -9.4 -8.2 -11.6 -5 -10.4C-3 -9.6 -1.4 -8 0 -6C1.4 -8 3 -9.6 5 -10.4C8.2 -11.6 11 -9.4 11 -5.8C11 -1.6 7 2.4 0 7.2Z";

/* ------------------------------------------------------------------
   发丝工具：把「中心线 + 宽度序列」生成两端收尖 / 一端平口的丝带路径。
   这样大波浪、碎刘海、侧发都是连续渐细的曲线，而不是一块块圆头色块。
   ------------------------------------------------------------------ */
type Pt = [number, number];

function catmullRom(ctrl: Pt[], samples: number): Pt[] {
  const out: Pt[] = [];
  for (let i = 0; i < ctrl.length - 1; i++) {
    const p0 = ctrl[i - 1] ?? ctrl[i];
    const p1 = ctrl[i];
    const p2 = ctrl[i + 1];
    const p3 = ctrl[i + 2] ?? p2;
    for (let j = 0; j < samples; j++) {
      const t = j / samples;
      const t2 = t * t;
      const t3 = t2 * t;
      const x =
        0.5 *
        (2 * p1[0] +
          (-p0[0] + p2[0]) * t +
          (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 +
          (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3);
      const y =
        0.5 *
        (2 * p1[1] +
          (-p0[1] + p2[1]) * t +
          (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 +
          (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3);
      out.push([x, y]);
    }
  }
  out.push(ctrl[ctrl.length - 1]);
  return out;
}

function curveThrough(pts: Pt[]): string {
  let d = "";
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] ?? pts[i];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[i + 2] ?? p2;
    const c1x = p1[0] + (p2[0] - p0[0]) / 6;
    const c1y = p1[1] + (p2[1] - p0[1]) / 6;
    const c2x = p2[0] - (p3[0] - p1[0]) / 6;
    const c2y = p2[1] - (p3[1] - p1[1]) / 6;
    d += ` C ${c1x.toFixed(1)} ${c1y.toFixed(1)} ${c2x.toFixed(1)} ${c2y.toFixed(1)} ${p2[0].toFixed(1)} ${p2[1].toFixed(1)}`;
  }
  return d;
}

/** tip: "point" = 发梢收尖；"flat" = 平口（做短袖袖口） */
function ribbon(ctrl: Pt[], widths: number[], tip: "point" | "flat" = "point"): string {
  const pts = catmullRom(ctrl, 8);
  const n = pts.length;
  const widthAt = (t: number) => {
    const f = t * (widths.length - 1);
    const i = Math.min(widths.length - 2, Math.floor(f));
    const k = f - i;
    return widths[i] + (widths[i + 1] - widths[i]) * k;
  };
  const left: Pt[] = [];
  const right: Pt[] = [];
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1);
    const p = pts[i];
    const prev = pts[Math.max(0, i - 1)];
    const next = pts[Math.min(n - 1, i + 1)];
    let dx = next[0] - prev[0];
    let dy = next[1] - prev[1];
    const len = Math.hypot(dx, dy) || 1;
    dx /= len;
    dy /= len;
    const nx = -dy;
    const ny = dx;
    const w = widthAt(t) / 2;
    left.push([p[0] + nx * w, p[1] + ny * w]);
    right.push([p[0] - nx * w, p[1] - ny * w]);
  }
  const last = n - 1;
  const path = [
    `M ${left[0][0].toFixed(1)} ${left[0][1].toFixed(1)}`,
    curveThrough(left),
    ` L ${right[last][0].toFixed(1)} ${right[last][1].toFixed(1)}`,
    curveThrough(right.slice().reverse()),
    tip === "point" ? "" : "",
    " Z",
  ].join("");
  return path;
}

export function PetMascot({
  expression = "idle",
  talking = false,
  skin = "bubble",
  size = 112,
  className,
  facing = null,
  gliding = false,
  gender = "female",
  look = PET_LOOK_DEFAULT,
}: Props) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const gid = (name: string) => `pet-${uid}-${name}`;
  if (gender === "male") {
    return (
      <PetMascotMale
        expression={expression}
        talking={talking}
        skin={skin}
        size={size}
        className={className}
        facing={facing}
        gliding={gliding}
        look={look}
      />
    );
  }
  const width = Math.round(((size * VIEW_W) / VIEW_H) * 100) / 100;
  const compact = size <= 52;
  const lock = ribbon;

  /* ---- 后发分层（左右同形，镜像复用同一份路径） ---- */
  const backWave = lock(
    [
      [58, 43],
      [42, 70],
      [38, 100],
      [30, 128],
      [40, 148],
      [34, 168],
      [46, 186],
      [57, 197],
    ],
    [15, 19, 20, 20, 18, 16, 11, 2],
  );
  const backInner = lock(
    [
      [66, 49],
      [50, 78],
      [54, 104],
      [46, 130],
      [54, 152],
      [50, 170],
      [61, 184],
    ],
    [11, 14, 15, 14, 12, 9, 2],
  );
  const backAccent = lock(
    [
      [75, 55],
      [63, 86],
      [66, 112],
      [58, 138],
      [66, 160],
      [62, 176],
      [72, 188],
    ],
    [6, 8, 8, 7, 6, 4, 1],
  );
  const backCurl = lock(
    [
      [52, 188],
      [58, 196],
      [66, 196],
      [70, 190],
    ],
    [5, 6, 4, 1],
  );
  /* ---- 过腰长侧发 ---- */
  const sideBig = lock(
    [
      [67, 50],
      [48, 78],
      [58, 104],
      [44, 132],
      [54, 156],
      [44, 176],
      [60, 192],
    ],
    [16, 20, 20, 18, 15, 10, 1.5],
  );
  const sideAccent = lock(
    [
      [75, 56],
      [62, 88],
      [72, 114],
      [58, 142],
      [68, 166],
      [58, 184],
    ],
    [7, 9, 8, 7, 5, 1],
  );
  const sideFace = lock(
    [
      [65, 54],
      [58, 80],
      [59, 104],
      [63, 122],
    ],
    [8, 8, 6, 1],
  );
  /* ---- 直筒短袖（沿手臂方向，平口袖口） ---- */
  const sleeveL = lock(
    [
      [86.5, 134.4],
      [74.5, 130],
      [65.5, 123.2],
      [60.5, 117.4],
    ],
    [15.5, 15, 14.5, 14],
    "flat",
  );
  const sleeveR = lock(
    [
      [114, 136.4],
      [124.6, 139],
      [133, 143.4],
      [138, 148.4],
    ],
    [15.5, 15, 14.5, 14],
    "flat",
  );
  /* 渐变 id 按实例唯一；fill 用 CSS 变量交给 petMascot.css，
     这样 3 套皮肤只覆盖 --pet-* 变量，SVG 结构不变。 */
  const style = {
    ...petLookStyle(look),
    width,
    height: size,
    "--pet-fill-hair": `url(#${gid("hair")})`,
    "--pet-fill-hair-back": `url(#${gid("hairBack")})`,
    "--pet-fill-hair-front": `url(#${gid("hairFront")})`,
    "--pet-fill-skin": `url(#${gid("skin")})`,
    "--pet-fill-iris": `url(#${gid("iris")})`,
    "--pet-fill-shirt": `url(#${gid("shirt")})`,
    "--pet-fill-skirt": `url(#${gid("skirt")})`,
    "--pet-fill-shoe": `url(#${gid("shoe")})`,
    "--pet-fill-bow-blue": `url(#${gid("bowBlue")})`,
    "--pet-fill-bow-yellow": `url(#${gid("bowYellow")})`,
    "--pet-fill-heart": `url(#${gid("heart")})`,
    "--pet-fill-blush": `url(#${gid("blush")})`,
    "--pet-fill-shine": `url(#${gid("shine")})`,
    "--pet-fill-ground": `url(#${gid("ground")})`,
    "--pet-fill-soft-shine": `url(#${gid("softShine")})`,
  } as CSSProperties;
  const classes = ["pet-mascot", talking ? "is-talking" : "", className ?? ""]
    .filter(Boolean)
    .join(" ");

  return (
    <span
      className={classes}
      data-expression={expression}
      data-skin={skin}
      data-gender="female"
      data-gliding={gliding ? "true" : "false"}
      data-facing={facing ?? undefined}
      data-look-outfit={look.outfit}
      data-look-headwear={look.headwear}
      data-look-face={look.face}
      data-look-back={look.back}
      data-look-effect={look.effect}
      data-look-aura={look.aura}
      data-look-compact={compact ? "true" : "false"}
      style={style}
      aria-hidden="true"
    >
      <PetCosmetics look={look} layer="back" compact={compact} />
      <svg
        className="pet-mascot-svg"
        viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
        focusable="false"
        aria-hidden="true"
      >
        <defs>
          {/* 主发：深海蓝分层（暗根 → 亮发梢） */}
          <linearGradient id={gid("hair")} x1="0.34" y1="0" x2="0.7" y2="1">
            <stop offset="0" className="pet-gs-hair-dark" />
            <stop offset="0.38" className="pet-gs-hair-mid" />
            <stop offset="0.76" className="pet-gs-hair-light" />
            <stop offset="1" className="pet-gs-hair-hi" />
          </linearGradient>
          <linearGradient id={gid("hairBack")} x1="0.5" y1="0" x2="0.5" y2="1">
            <stop offset="0" className="pet-gs-hair-dark" />
            <stop offset="0.5" className="pet-gs-hair-mid" />
            <stop offset="1" className="pet-gs-hair-light" />
          </linearGradient>
          <linearGradient id={gid("hairFront")} x1="0.42" y1="0" x2="0.64" y2="1">
            <stop offset="0" className="pet-gs-hair-mid" />
            <stop offset="0.48" className="pet-gs-hair-light" />
            <stop offset="1" className="pet-gs-hair-hi" />
          </linearGradient>
          {/* 皮肤 / 虹膜 */}
          <linearGradient id={gid("skin")} x1="0.5" y1="0" x2="0.5" y2="1">
            <stop offset="0" className="pet-gs-skin-1" />
            <stop offset="0.74" className="pet-gs-skin-1" />
            <stop offset="1" className="pet-gs-skin-2" />
          </linearGradient>
          <linearGradient id={gid("iris")} x1="0.5" y1="0.02" x2="0.5" y2="1">
            <stop offset="0" className="pet-gs-iris-1" />
            <stop offset="0.34" className="pet-gs-iris-2" />
            <stop offset="0.72" className="pet-gs-iris-3" />
            <stop offset="1" className="pet-gs-iris-4" />
          </linearGradient>
          {/* 服装 */}
          <linearGradient id={gid("shirt")} x1="0.5" y1="0" x2="0.5" y2="1">
            <stop offset="0" className="pet-gs-shirt-1" />
            <stop offset="0.68" className="pet-gs-shirt-1" />
            <stop offset="1" className="pet-gs-shirt-2" />
          </linearGradient>
          <linearGradient id={gid("skirt")} x1="0.5" y1="0" x2="0.5" y2="1">
            <stop offset="0" className="pet-gs-skirt-1" />
            <stop offset="0.55" className="pet-gs-skirt-2" />
            <stop offset="1" className="pet-gs-skirt-1" />
          </linearGradient>
          <linearGradient id={gid("shoe")} x1="0.28" y1="0" x2="0.72" y2="1">
            <stop offset="0" className="pet-gs-shoe-1" />
            <stop offset="1" className="pet-gs-shoe-2" />
          </linearGradient>
          <linearGradient id={gid("bowBlue")} x1="0" y1="0" x2="0.9" y2="1">
            <stop offset="0" className="pet-gs-bow-blue-1" />
            <stop offset="1" className="pet-gs-bow-blue-2" />
          </linearGradient>
          <linearGradient id={gid("bowYellow")} x1="0" y1="0" x2="0.9" y2="1">
            <stop offset="0" className="pet-gs-bow-yellow-1" />
            <stop offset="1" className="pet-gs-bow-yellow-2" />
          </linearGradient>
          <linearGradient id={gid("heart")} x1="0.15" y1="0" x2="0.7" y2="1">
            <stop offset="0" className="pet-gs-heart-1" />
            <stop offset="1" className="pet-gs-heart-2" />
          </linearGradient>
          <linearGradient id={gid("shine")} x1="0.1" y1="0" x2="0.55" y2="1">
            <stop offset="0" stopColor="#ffffff" stopOpacity="0.9" />
            <stop offset="0.55" stopColor="#ffffff" stopOpacity="0.32" />
            <stop offset="1" stopColor="#ffffff" stopOpacity="0" />
          </linearGradient>
          <radialGradient id={gid("blush")} cx="0.5" cy="0.5" r="0.5">
            <stop offset="0" className="pet-gs-blush-1" />
            <stop offset="1" className="pet-gs-blush-2" />
          </radialGradient>
          <radialGradient id={gid("ground")} cx="0.5" cy="0.5" r="0.5">
            <stop offset="0" className="pet-gs-ground-1" />
            <stop offset="1" className="pet-gs-ground-2" />
          </radialGradient>
          <radialGradient id={gid("softShine")} cx="0.5" cy="0.5" r="0.5">
            <stop offset="0" stopColor="#ffffff" stopOpacity="0.95" />
            <stop offset="0.55" stopColor="#ffffff" stopOpacity="0.45" />
            <stop offset="1" stopColor="#ffffff" stopOpacity="0" />
          </radialGradient>
          <clipPath id={gid("eyeL")}>
            <path d={EYE_L} />
          </clipPath>
          <clipPath id={gid("eyeR")}>
            <path d={EYE_R} />
          </clipPath>
        </defs>

        {/* 地面软影（被拎起时淡出） */}
        <ellipse className="pet-ground" cx="100" cy="236" rx="31" ry="3.6" />

        <g className="pet-char">
          {/* ================= 1. 后发：整体发量 + 分层大波浪（身体后面） ================= */}
          <g className="pet-hair-backwig">
            {/* 大波浪外轮廓（过腰，中间被身体挡住） */}
            <path
              className="pet-hair pet-hair--back"
              d="M 100 11 C 73 11 51 27 42 54 C 35 76 31 98 30 118 C 29 138 32 158 37 172 C 41 182 46 190 52 194 C 58 198 64 193 63 186 C 61 178 67 172 73 168 C 81 176 89 180 100 180 C 111 180 119 176 127 168 C 133 172 139 178 137 186 C 136 193 142 198 148 194 C 154 190 159 182 163 172 C 168 158 171 138 170 118 C 169 98 165 76 158 54 C 149 27 127 11 100 11 Z"
            />
            <g transform="translate(200 0) scale(-1 1)">
              <path className="pet-hair pet-hair--back2" d={backWave} />
              <path className="pet-hair pet-hair--front" d={backInner} />
              <path className="pet-hair pet-hair--front2" d={backAccent} />
              <path className="pet-hair pet-hair--front2" d={backCurl} />
              <path className="pet-hair-shine pet-hair-shine--lock" d="M 44 84 C 38 106 37 130 42 152" />
              <path className="pet-hair-strand" d="M 57 60 C 45 84 41 112 36 140 C 33 158 36 176 46 190" />
              <path className="pet-hair-strand" d="M 65 64 C 54 90 53 118 46 144 C 43 158 46 174 54 186" />
              <path className="pet-hair-strand" d="M 73 70 C 64 96 65 120 58 144" />
            </g>
            <path className="pet-hair pet-hair--back2" d={backWave} />
            <path className="pet-hair pet-hair--front" d={backInner} />
            <path className="pet-hair pet-hair--front2" d={backAccent} />
            <path className="pet-hair pet-hair--front2" d={backCurl} />
            <path className="pet-hair-shine pet-hair-shine--lock" d="M 156 84 C 162 106 163 130 158 152" />
            <path className="pet-hair-strand" d="M 143 60 C 155 84 159 112 164 140 C 167 158 164 176 154 190" />
            <path className="pet-hair-strand" d="M 135 64 C 146 90 147 118 154 144 C 157 158 154 174 146 186" />
            <path className="pet-hair-strand" d="M 127 70 C 136 96 135 120 142 144" />
          </g>

          {/* ================= 2. 脖子（在身体/领子后面） ================= */}
          <path
            className="pet-neck"
            d="M 89.4 109 C 89.8 116 89.8 121.6 89.2 126 C 93 129.2 107 129.2 110.8 126 C 110.2 121.6 110.2 116 110.6 109 Z"
          />
          <ellipse className="pet-chin-shadow" cx="100" cy="118.6" rx="13" ry="4.8" />

          {/* ================= 3. 身体：腿 / 鞋 / 裙 / 衬衫 ================= */}
          <g className="pet-body">
            <g className="pet-legs">
              <path className="pet-leg-outline" d="M 88 195 C 87.2 203 86.6 210 87 218.4" />
              <path className="pet-leg" d="M 88 195 C 87.2 203 86.6 210 87 218.4" />
              <path className="pet-leg-outline" d="M 112 195 C 112.8 203 113.4 210 113 218.4" />
              <path className="pet-leg" d="M 112 195 C 112.8 203 113.4 210 113 218.4" />
              <path className="pet-sock-outline" d="M 87 217.6 C 86.6 220 86.6 223 87 226" />
              <path className="pet-sock" d="M 87 218.2 C 86.6 220.4 86.6 223.2 87 226" />
              <path className="pet-sock-outline" d="M 113 217.6 C 113.4 220 113.4 223 113 226" />
              <path className="pet-sock" d="M 113 218.2 C 113.4 220.4 113.4 223.2 113 226" />
              <path className="pet-sock-cuff" d="M 82.2 217.4 C 84.8 215.4 90.4 215.4 92.2 217.4" />
              <path className="pet-sock-cuff" d="M 107.8 217.4 C 109.6 215.4 115.2 215.4 117.8 217.4" />
              <path className="pet-calf-line" d="M 84.4 212.6 C 86.8 211.6 89.2 211.8 91.4 213.2" />
              <path className="pet-calf-line" d="M 108.6 213.2 C 110.8 211.8 113.2 211.6 115.6 212.6" />
              <path className="pet-sock-shade" d="M 84.4 218.8 C 84.2 221.2 84.4 223.2 85 224.8" />
              <path className="pet-sock-shade" d="M 115.6 218.8 C 115.8 221.2 115.6 223.2 115 224.8" />
            </g>
            <g className="pet-shoes">
              <path className="pet-shoe" d="M 78.2 224.6 C 76.8 226.8 76.4 230.2 77.4 233 C 78.4 235.8 81 237 84.6 237 L 90.2 237 C 94.6 237 97.2 234.6 97.2 231.2 C 97.2 227.8 94.4 224.8 90.4 224.4 C 85.8 223.9 80.2 223.6 78.2 224.6 Z" />
              <path className="pet-shoe" d="M 121.8 224.6 C 123.2 226.8 123.6 230.2 122.6 233 C 121.6 235.8 119 237 115.4 237 L 109.8 237 C 105.4 237 102.8 234.6 102.8 231.2 C 102.8 227.8 105.6 224.8 109.6 224.4 C 114.2 223.9 119.8 223.6 121.8 224.6 Z" />
              <ellipse className="pet-shoe-opening" cx="87.4" cy="224.2" rx="5.2" ry="1.35" />
              <ellipse className="pet-shoe-opening" cx="112.6" cy="224.2" rx="5.2" ry="1.35" />
              <path className="pet-shoe-sole-fill" d="M 78.6 233.6 C 80.2 236 83.4 237 87.2 237 L 91 237 C 94.4 237 96.8 235.4 97.2 233.2 L 78.6 233.2 Z" />
              <path className="pet-shoe-sole-fill" d="M 121.4 233.6 C 119.8 236 116.6 237 112.8 237 L 109 237 C 105.6 237 103.2 235.4 102.8 233.2 L 121.4 233.2 Z" />
              <path className="pet-shoe-sole" d="M 78.8 233.4 C 81 236.2 84.4 237 87.6 237 C 91.4 237 95 235.6 96.8 233" />
              <path className="pet-shoe-sole" d="M 121.2 233.4 C 119 236.2 115.6 237 112.4 237 C 108.6 237 105 235.6 103.2 233" />
              <path className="pet-shoe-strap" d="M 79.2 226.4 C 81.4 224 85 223 88.8 223.2 C 92.6 223.4 95.6 224.8 97 227.4" />
              <path className="pet-shoe-strap" d="M 120.8 226.4 C 118.6 224 115 223 111.2 223.2 C 107.4 223.4 104.4 224.8 103 227.4" />
              <path className="pet-shoe-toe" d="M 79.6 231.8 C 83 229.6 92.8 229.6 96.2 231.8" />
              <path className="pet-shoe-toe" d="M 120.4 231.8 C 117 229.6 107.2 229.6 103.8 231.8" />
              <ellipse className="pet-shoe-shine" cx="83.2" cy="226.4" rx="2.2" ry="1.1" />
              <ellipse className="pet-shoe-shine" cx="116.8" cy="226.4" rx="2.2" ry="1.1" />
              <ellipse className="pet-shoe-buckle" cx="88.6" cy="227.4" rx="1.1" ry="1.1" />
              <ellipse className="pet-shoe-buckle" cx="111.4" cy="227.4" rx="1.1" ry="1.1" />
            </g>
            {/* 灰蓝百褶裙（及膝） */}
            <g className="pet-skirt-group">
              <path
                className="pet-skirt"
                d="M 72 171.5 C 66 181.6 61.2 192 56.6 203.4 C 62.6 205 70.6 205.8 81 206.1 C 88 206.3 94 206.3 100 206.3 C 106 206.3 112 206.3 119 206.1 C 129.4 205.8 137.4 205 143.4 203.4 C 138.8 192 134 181.6 128 171.5 Z"
              />
              <path
                className="pet-skirt-shade"
                d="M 72 171.5 C 66 181.6 61.2 192 56.6 203.4 C 63 204.2 70 204.8 77 205 C 76.4 194.4 76.6 183.4 79 172.6 Z"
              />
              <path
                className="pet-skirt-shade"
                d="M 128 171.5 C 134 181.6 138.8 192 143.4 203.4 C 137 204.2 130 204.8 123 205 C 123.6 194.4 123.4 183.4 121 172.6 Z"
              />
              <path className="pet-pleat" d="M 79.6 173 L 71.4 204.9" />
              <path className="pet-pleat" d="M 88 173 L 84.8 205.5" />
              <path className="pet-pleat" d="M 96.4 173 L 95.6 205.9" />
              <path className="pet-pleat" d="M 104.4 173 L 105.2 205.9" />
              <path className="pet-pleat" d="M 112.6 173 L 115.6 205.6" />
              <path className="pet-pleat" d="M 120.8 173 L 128.4 205" />
              <path className="pet-pleat-hi" d="M 83.6 173 L 78 205.2" />
              <path className="pet-pleat-hi" d="M 100.2 173 L 100.2 206.1" />
              <path className="pet-pleat-hi" d="M 116.6 173 L 122.2 205.2" />
              <path className="pet-pleat-fold" d="M 72.4 172.6 C 77.4 174 84 174.6 92 174.8 C 97.6 175 102.4 175 108 174.8 C 116 174.6 122.6 174 127.6 172.6" />
              <path className="pet-skirt-hem" d="M 56.6 203.4 C 62.6 205 70.6 205.8 81 206.1 C 88 206.3 94 206.3 100 206.3 C 106 206.3 112 206.3 119 206.1 C 129.4 205.8 137.4 205 143.4 203.4" />
              <path
                className="pet-waistband"
                d="M 73.4 169.6 C 82.4 168.3 117.6 168.3 126.6 169.6 L 127.6 175.6 C 117.4 177 82.6 177 72.4 175.6 Z"
              />
            </g>
            {/* 衬衫躯干 */}
            <path
              className="pet-shirt"
              d="M 100 120.5 C 82.5 120.5 67.8 127.4 63.8 138.6 C 61.2 147.2 63 157.8 67 167.6 C 68.4 171.2 69 173.4 69.2 176 L 130.8 176 C 131 173.4 131.6 171.2 133 167.6 C 137 157.8 138.8 147.2 136.2 138.6 C 132.2 127.4 117.5 120.5 100 120.5 Z"
            />
            <path
              className="pet-shirt-shade"
              d="M 71.8 164 C 76.2 171 82.4 175.6 91 177.6 C 84.8 171.8 80.6 164 78.6 155 C 76.6 145.6 77.8 136.4 81.4 129.6 C 75.6 133.2 70.8 139.6 69.2 147.4 C 68.2 155.4 69.6 161 71.8 164 Z"
            />
            <path className="pet-placket" d="M 97.8 133.6 L 97.8 175 M 102.2 133.6 L 102.2 175" />
            <circle className="pet-button" cx="100" cy="140.6" r="1.5" />
            <circle className="pet-button" cx="100" cy="154" r="1.5" />
            <circle className="pet-button" cx="100" cy="165" r="1.5" />
            {/* 有领：领座 + 左右领角 */}
            <path
              className="pet-collar"
              d="M 87.2 121 C 90.2 128.2 109.8 128.2 112.8 121 L 117 127.2 C 111 134.4 89 134.4 83 127.2 Z"
            />
            <path className="pet-collar" d="M 88.2 123.6 L 99.4 131.4 L 83.4 137.4 C 81 133.6 82.4 127.4 88.2 123.6 Z" />
            <path className="pet-collar" d="M 111.8 123.6 L 100.6 131.4 L 116.6 137.4 C 119 133.6 117.6 127.4 111.8 123.6 Z" />
            {/* 胸前：蓝 / 黄 / 蓝黄 三层蝴蝶结 */}
            <g className="pet-bows">
              {/* 第一层：蓝（扁、横向最大） */}
              <path
                className="pet-bow pet-bow--blue"
                d="M 100 147.6 C 92 141 77.2 140 74.6 145 C 72 150.2 84.4 155.4 100 152.2 Z"
              />
              <path
                className="pet-bow pet-bow--blue"
                d="M 100 147.6 C 108 141 122.8 140 125.4 145 C 128 150.2 115.6 155.4 100 152.2 Z"
              />
              <path className="pet-bow-tail pet-bow-tail--blue" d="M 95.6 151.4 L 89.8 161.6 L 98 157.6 Z" />
              <path className="pet-bow-tail pet-bow-tail--blue" d="M 104.4 151.4 L 110.2 161.6 L 102 157.6 Z" />
              <path className="pet-bow-fold" d="M 100 148.8 C 93 147.6 80 147.2 76.6 149.4" />
              <path className="pet-bow-fold" d="M 100 148.8 C 107 147.6 120 147.2 123.4 149.4" />
              <ellipse className="pet-bow-knot pet-bow-knot--blue" cx="100" cy="147.8" rx="4.2" ry="4.4" />
              <path className="pet-bow-shine" d="M 80.4 143.8 C 84.6 141.8 90.4 142 94.2 144" />
              <path className="pet-bow-shine" d="M 119.6 143.8 C 115.4 141.8 109.6 142 105.8 144" />
              {/* 第二层：黄（更扁） */}
              <path
                className="pet-bow pet-bow--yellow"
                d="M 100 157 C 94.4 152.2 86 151.6 84.6 155.4 C 83.2 159.4 91 162.6 100 160.6 Z"
              />
              <path
                className="pet-bow pet-bow--yellow"
                d="M 100 157 C 105.6 152.2 114 151.6 115.4 155.4 C 116.8 159.4 109 162.6 100 160.6 Z"
              />
              <path className="pet-bow-tail pet-bow-tail--yellow" d="M 96.6 159.6 L 92.6 168.2 L 99.6 165.2 Z" />
              <path className="pet-bow-tail pet-bow-tail--yellow" d="M 103.4 159.6 L 107.4 168.2 L 100.4 165.2 Z" />
              <path className="pet-bow-fold" d="M 100 158.2 C 94 157 84 156.6 81.4 158.2" />
              <path className="pet-bow-fold" d="M 100 158.2 C 106 157 116 156.6 118.6 158.2" />
              <ellipse className="pet-bow-knot pet-bow-knot--yellow" cx="100" cy="157" rx="3.5" ry="3.9" />
              <path className="pet-bow-shine" d="M 83.4 153.8 C 87 151.8 92 152.2 95 153.8" />
              <path className="pet-bow-shine" d="M 116.6 153.8 C 113 151.8 108 152.2 105 153.8" />
              {/* 第三层：蓝黄拼色（最小） */}
              <path
                className="pet-bow pet-bow--blue"
                d="M 100 166.4 C 94.8 161.4 86 160.6 84.8 164.4 C 83.6 168.4 92 171.6 100 169 Z"
              />
              <path
                className="pet-bow pet-bow--yellow"
                d="M 100 166.4 C 105.2 161.4 114 160.6 115.2 164.4 C 116.4 168.4 108 171.6 100 169 Z"
              />
              <path className="pet-bow-fold" d="M 100 167 C 95.4 166 88.4 165.8 86.4 166.8" />
              <ellipse className="pet-bow-knot pet-bow-knot--yellow" cx="100" cy="166" rx="2.9" ry="3.3" />
              <path className="pet-bow-shine" d="M 90 163.4 C 92.2 162.4 95 162.6 96.6 163.6" />
              <path className="pet-bow-shine" d="M 110 163.4 C 107.8 162.4 105 162.6 103.4 163.6" />
            </g>
          </g>

          {/* ================= 4. 头部（脸 / 五官 / 前发 / 发髻） ================= */}
          <g className="pet-head">
            <path
              className="pet-face"
              d="M 100 30 C 79.5 30 65 46 62.4 71.4 C 60.8 86.4 65 101 75.2 109.6 C 83 115.6 91.4 119 100 119 C 108.6 119 117 115.6 124.8 109.6 C 135 101 139.2 86.4 137.6 71.4 C 135 46 120.5 30 100 30 Z"
            />
            <ellipse className="pet-ear" cx="61.6" cy="90" rx="4.8" ry="6.4" />
            <ellipse className="pet-ear" cx="138.4" cy="90" rx="4.8" ry="6.4" />
            <path
              className="pet-forehead-shade"
              d="M 63.4 66 C 71 76 84 80 100 80 C 116 80 129 76 136.6 66 C 134.6 56 127 48.4 115.6 46.6 C 105.6 45 94.4 45 84.4 46.6 C 73 48.4 65.4 56 63.4 66 Z"
            />
            <ellipse className="pet-blush" cx="71.4" cy="102.8" rx="8.8" ry="4.4" />
            <ellipse className="pet-blush" cx="128.6" cy="102.8" rx="8.8" ry="4.4" />
            <g className="pet-blush-lines">
              <path d="M 65.8 106.6 L 68.2 101.4" />
              <path d="M 70 107.4 L 72.4 101.8" />
              <path d="M 74 107.4 L 76 102.2" />
              <path d="M 134.2 106.6 L 131.8 101.4" />
              <path d="M 130 107.4 L 127.6 101.8" />
              <path d="M 126 107.4 L 124 102.2" />
            </g>

            {/* ---------- 左眼（自然杏仁眼：上睑褶 / 上睑阴影 / 卧蚕 / 眼尾睫毛） ---------- */}
            <g className="pet-eye pet-eye-l">
              <g className="pet-eyes-open">
                <path className="pet-eye-white" d={EYE_L} />
                <path className="pet-sclera-shade" d="M 67.4 89.2 C 69.6 83.4 74.4 80.8 79.6 80.8 C 84.8 80.8 89.6 83.2 91.8 88.2 C 88.8 84.8 84.4 83 79.6 83 C 74.6 83 70.2 84.8 67.4 89.2 Z" />
                <g clipPath={`url(#${gid("eyeL")})`}>
                  <g className="pet-iris">
                    <circle className="pet-iris-body" cx="79.2" cy="92.2" r="9.3" />
                    <circle className="pet-limbal" cx="79.2" cy="92.2" r="9.05" />
                    <ellipse className="pet-iris-glow" cx="79.2" cy="98.2" rx="6" ry="2.6" />
                    <ellipse className="pet-pupil" cx="79.2" cy="93" rx="3.2" ry="3.8" />
                    <ellipse className="pet-pupil-hi" cx="79.2" cy="89.2" rx="1.8" ry="1.1" />
                    <ellipse className="pet-iris-shine" cx="76.4" cy="87.6" rx="1.95" ry="3.5" transform="rotate(-10 76.4 87.6)" />
                    <circle className="pet-iris-spark" cx="82.6" cy="89.6" r="1.05" />
                    <ellipse className="pet-iris-warm" cx="81.2" cy="98" rx="2.2" ry="0.95" />
                  </g>
                </g>
                <path className="pet-lash" d="M 65.6 93.2 C 67.4 85.4 72.8 81 79.2 80.6 C 83.8 80.2 88 82.2 90.8 86" />
                <path className="pet-lash-extra" d="M 66.6 92.2 C 64.6 90 63.2 87.6 62.6 84.8" />
                <path className="pet-lash-extra pet-lash-extra--b" d="M 67.2 95 C 64.8 93.8 62.8 91.8 61.6 89" />
                <path className="pet-lash-extra pet-lash-extra--c" d="M 68.2 97.4 C 66 97 64 95.6 62.6 93.8" />
                <path className="pet-lid-crease" d="M 68.6 84.6 C 72.4 81 82.8 80.4 89.4 83.4" />
                <path className="pet-lid-warm" d="M 69.6 97.2 C 71.8 100.6 75.2 102.4 79.2 102.6" />
              </g>
              <g className="pet-eyes-wink">
                <path className="pet-wink" d="M 108.2 95.4 C 112.4 89.8 119.2 87.8 125.8 90.2 C 128.4 91.6 130.6 93.6 131.8 95.8" />
                <path className="pet-wink-lash" d="M 129.6 92.6 C 131.4 90.8 132.8 88.6 133.6 86" />
                <path className="pet-wink-lash" d="M 131.4 94.6 C 133.6 93.4 135.4 91.6 136.6 89.4" />
                <path className="pet-wink-lash" d="M 109 95.8 C 107.4 95 106 93.6 105 92" />
                <path className="pet-wink-soft" d="M 109.6 98.4 C 113.8 100.8 120.4 100.8 125.4 98.8" />
              </g>
              <g className="pet-eyes-closed">
                <path className="pet-closed-eye" d="M 67.8 92.2 C 71.6 96.4 85 96.4 90.4 92.4" />
                <path className="pet-closed-lash" d="M 67.8 92.2 C 65.6 90.8 63.8 88.6 62.8 86" />
                <path className="pet-closed-lash" d="M 70.2 94.8 C 68.4 94.8 66.4 93.8 64.8 92.2" />
                <path className="pet-closed-lash" d="M 88 95 C 89.6 94.8 91.2 94 92.6 92.8" />
                <path className="pet-lid-crease" d="M 69.4 86.8 C 73.6 83.8 83.8 83.8 88.6 86.6" />
              </g>
              <g className="pet-eyes-wide">
                <path className="pet-eye-white" d={EYE_L} />
                <path className="pet-sclera-shade" d="M 67.4 89.2 C 69.6 83.4 74.4 80.8 79.6 80.8 C 84.8 80.8 89.6 83.2 91.8 88.2 C 88.8 84.8 84.4 83 79.6 83 C 74.6 83 70.2 84.8 67.4 89.2 Z" />
                <g clipPath={`url(#${gid("eyeL")})`}>
                  <g className="pet-iris">
                    <circle className="pet-iris-body" cx="79.2" cy="92" r="7.4" />
                    <circle className="pet-limbal" cx="79.2" cy="92" r="7.15" />
                    <ellipse className="pet-pupil" cx="79.2" cy="92.6" rx="2.9" ry="3.6" />
                    <ellipse className="pet-iris-shine" cx="76.2" cy="88.2" rx="2.2" ry="2.8" transform="rotate(-20 76.2 88.2)" />
                    <circle className="pet-iris-spark" cx="82.4" cy="89.6" r="1" />
                    <ellipse className="pet-iris-warm" cx="80.8" cy="97" rx="2.2" ry="1" />
                  </g>
                </g>
                <path className="pet-lash" d="M 65.6 93.2 C 67.4 85.4 72.8 81 79.2 80.6 C 83.8 80.2 88 82.2 90.8 86" />
                <path className="pet-lash-extra" d="M 66.6 92.2 C 64.6 90 63.2 87.6 62.6 84.8" />
                <path className="pet-lash-extra pet-lash-extra--b" d="M 67.2 95 C 64.8 93.8 62.8 91.8 61.6 89" />
                <path className="pet-lid-crease" d="M 68.6 84.6 C 72.4 81 82.8 80.4 89.4 83.4" />
                <ellipse className="pet-aegyo" cx="75.2" cy="100.2" rx="5" ry="1.3" transform="rotate(-6 75.2 100.2)" />
              </g>
              <g className="pet-eyes-shy">
                <path className="pet-eye-white" d={EYE_L} />
                <g clipPath={`url(#${gid("eyeL")})`}>
                  <g className="pet-iris">
                    <circle className="pet-iris-body" cx="77.6" cy="94.6" r="9.2" />
                    <circle className="pet-limbal" cx="77.6" cy="94.6" r="8.95" />
                    <ellipse className="pet-pupil" cx="77.4" cy="95.2" rx="3.1" ry="3.8" />
                    <ellipse className="pet-iris-shine" cx="74.4" cy="90.4" rx="2.4" ry="3" transform="rotate(-20 74.4 90.4)" />
                    <circle className="pet-iris-spark" cx="81" cy="92" r="1" />
                    <ellipse className="pet-iris-warm" cx="79.6" cy="100.6" rx="2.3" ry="1" />
                  </g>
                </g>
                <path className="pet-eyelid-shy" d="M 66.4 90.2 C 69.4 84.4 74.4 81 79.6 81 C 85 81 89.8 84.4 92.2 90.4 C 90 92.8 85.6 94 79.6 94 C 73.2 94 68.8 92.8 66.4 90.2 Z" />
                <path className="pet-lash" d="M 66.4 90.2 C 69.4 84.4 74.4 81 79.6 81 C 85 81 89.8 84.4 92.2 90.4" />
                <path className="pet-lash-extra" d="M 67 89.6 C 65.2 87.8 64 85.6 63.6 83.2" />
                <path className="pet-lash-extra pet-lash-extra--b" d="M 67.8 92 C 65.8 91 64 89.2 63 87" />
                <path className="pet-lid-warm" d="M 70.4 96.4 C 73.4 99.2 77 100.6 80.4 100.6" />
              </g>
              <g className="pet-eyes-dizzy">
                <path className="pet-eye-white" d={EYE_L} />
                <path className="pet-dizzy-eye" d="M 71.8 86.8 C 80 84 85.4 89.4 83 95.4 C 81 100.8 73.4 100.4 71.8 95.2 C 70.6 91.4 74 89 78.2 90.2 C 80.8 91 82.2 93 81.8 95.2" />
              </g>
            </g>

            {/* ---------- 右眼（与左眼同一套自然眼型） ---------- */}
            <g className="pet-eye pet-eye-r">
              <g className="pet-eyes-open">
                <path className="pet-eye-white" d={EYE_R} />
                <path className="pet-sclera-shade" d="M 132.6 89.2 C 130.4 83.4 125.6 80.8 120.4 80.8 C 115.2 80.8 110.4 83.2 108.2 88.2 C 111.2 84.8 115.6 83 120.4 83 C 125.4 83 129.8 84.8 132.6 89.2 Z" />
                <g clipPath={`url(#${gid("eyeR")})`}>
                  <g className="pet-iris">
                    <circle className="pet-iris-body" cx="120.8" cy="92.2" r="9.3" />
                    <circle className="pet-limbal" cx="120.8" cy="92.2" r="9.05" />
                    <ellipse className="pet-iris-glow" cx="120.8" cy="98.2" rx="6" ry="2.6" />
                    <ellipse className="pet-pupil" cx="120.8" cy="93" rx="3.2" ry="3.8" />
                    <ellipse className="pet-pupil-hi" cx="120.8" cy="89.2" rx="1.8" ry="1.1" />
                    <ellipse className="pet-iris-shine" cx="117.6" cy="87.6" rx="1.95" ry="3.5" transform="rotate(-10 117.6 87.6)" />
                    <circle className="pet-iris-spark" cx="124" cy="89.6" r="1.05" />
                    <ellipse className="pet-iris-warm" cx="122.8" cy="98" rx="2.2" ry="0.95" />
                  </g>
                </g>
                <path className="pet-lash" d="M 134.4 93.2 C 132.6 85.4 127.2 81 120.8 80.6 C 116.2 80.2 112 82.2 109.2 86" />
                <path className="pet-lash-extra" d="M 133.4 92.2 C 135.4 90 136.8 87.6 137.4 84.8" />
                <path className="pet-lash-extra pet-lash-extra--b" d="M 132.8 95 C 135.2 93.8 137.2 91.8 138.4 89" />
                <path className="pet-lash-extra pet-lash-extra--c" d="M 131.8 97.4 C 134 97 136 95.6 137.4 93.8" />
                <path className="pet-lid-crease" d="M 131.4 84.6 C 127.6 81 117.2 80.4 110.6 83.4" />
                <path className="pet-lid-warm" d="M 130.4 97.2 C 128.2 100.6 124.8 102.4 120.8 102.6" />
              </g>
              <g className="pet-eyes-wink">
                <path className="pet-wink" d="M 108.2 95.4 C 112.4 89.8 119.2 87.8 125.8 90.2 C 128.4 91.6 130.6 93.6 131.8 95.8" />
                <path className="pet-wink-lash" d="M 129.6 92.6 C 131.4 90.8 132.8 88.6 133.6 86" />
                <path className="pet-wink-lash" d="M 131.4 94.6 C 133.6 93.4 135.4 91.6 136.6 89.4" />
                <path className="pet-wink-lash" d="M 109 95.8 C 107.4 95 106 93.6 105 92" />
                <path className="pet-wink-soft" d="M 109.6 98.4 C 113.8 100.8 120.4 100.8 125.4 98.8" />
              </g>
              <g className="pet-eyes-closed">
                <path className="pet-closed-eye" d="M 132.2 92.2 C 128.4 96.4 115 96.4 109.6 92.4" />
                <path className="pet-closed-lash" d="M 132.2 92.2 C 134.4 90.8 136.2 88.6 137.2 86" />
                <path className="pet-closed-lash" d="M 129.8 94.8 C 131.6 94.8 133.6 93.8 135.2 92.2" />
                <path className="pet-closed-lash" d="M 112 95 C 110.4 94.8 108.8 94 107.4 92.8" />
                <path className="pet-lid-crease" d="M 130.6 86.8 C 126.4 83.8 116.2 83.8 111.4 86.6" />
              </g>
              <g className="pet-eyes-wide">
                <path className="pet-eye-white" d={EYE_R} />
                <path className="pet-sclera-shade" d="M 132.6 89.2 C 130.4 83.4 125.6 80.8 120.4 80.8 C 115.2 80.8 110.4 83.2 108.2 88.2 C 111.2 84.8 115.6 83 120.4 83 C 125.4 83 129.8 84.8 132.6 89.2 Z" />
                <g clipPath={`url(#${gid("eyeR")})`}>
                  <g className="pet-iris">
                    <circle className="pet-iris-body" cx="120.8" cy="92" r="7.4" />
                    <circle className="pet-limbal" cx="120.8" cy="92" r="7.15" />
                    <ellipse className="pet-pupil" cx="120.8" cy="92.6" rx="2.9" ry="3.6" />
                    <ellipse className="pet-iris-shine" cx="117.8" cy="88.2" rx="2.2" ry="2.8" transform="rotate(-20 117.8 88.2)" />
                    <circle className="pet-iris-spark" cx="124" cy="89.6" r="1" />
                    <ellipse className="pet-iris-warm" cx="122.4" cy="97" rx="2.2" ry="1" />
                  </g>
                </g>
                <path className="pet-lash" d="M 134.4 93.2 C 132.6 85.4 127.2 81 120.8 80.6 C 116.2 80.2 112 82.2 109.2 86" />
                <path className="pet-lash-extra" d="M 133.4 92.2 C 135.4 90 136.8 87.6 137.4 84.8" />
                <path className="pet-lash-extra pet-lash-extra--b" d="M 132.8 95 C 135.2 93.8 137.2 91.8 138.4 89" />
                <path className="pet-lid-crease" d="M 131.4 84.6 C 127.6 81 117.2 80.4 110.6 83.4" />
                <ellipse className="pet-aegyo" cx="124.8" cy="100.2" rx="5" ry="1.3" transform="rotate(6 124.8 100.2)" />
              </g>
              <g className="pet-eyes-shy">
                <path className="pet-eye-white" d={EYE_R} />
                <g clipPath={`url(#${gid("eyeR")})`}>
                  <g className="pet-iris">
                    <circle className="pet-iris-body" cx="122.4" cy="94.6" r="9.2" />
                    <circle className="pet-limbal" cx="122.4" cy="94.6" r="8.95" />
                    <ellipse className="pet-pupil" cx="122.6" cy="95.2" rx="3.1" ry="3.8" />
                    <ellipse className="pet-iris-shine" cx="119.2" cy="90.4" rx="2.4" ry="3" transform="rotate(-20 119.2 90.4)" />
                    <circle className="pet-iris-spark" cx="125.8" cy="92" r="1" />
                    <ellipse className="pet-iris-warm" cx="124.4" cy="100.6" rx="2.3" ry="1" />
                  </g>
                </g>
                <path className="pet-eyelid-shy" d="M 133.6 90.2 C 130.6 84.4 125.6 81 120.4 81 C 115 81 110.2 84.4 107.8 90.4 C 110 92.8 114.4 94 120.4 94 C 126.8 94 131.2 92.8 133.6 90.2 Z" />
                <path className="pet-lash" d="M 133.6 90.2 C 130.6 84.4 125.6 81 120.4 81 C 115 81 110.2 84.4 107.8 90.4" />
                <path className="pet-lash-extra" d="M 133 89.6 C 134.8 87.8 136 85.6 136.4 83.2" />
                <path className="pet-lash-extra pet-lash-extra--b" d="M 132.2 92 C 134.2 91 136 89.2 137 87" />
                <path className="pet-lid-warm" d="M 129.6 96.4 C 126.6 99.2 123 100.6 119.6 100.6" />
              </g>
              <g className="pet-eyes-dizzy">
                <path className="pet-eye-white" d={EYE_R} />
                <path className="pet-dizzy-eye" d="M 128.2 86.8 C 120 84 114.6 89.4 117 95.4 C 119 100.8 126.6 100.4 128.2 95.2 C 129.4 91.4 126 89 121.8 90.2 C 119.2 91 117.8 93 118.2 95.2" />
              </g>
            </g>

            {/* ---------- 眉毛（画在刘海之下、留出额头可见区） ---------- */}
            <g className="pet-brows">
              <g className="pet-brows-neutral">
                <path className="pet-brow" d="M 68.2 71.4 C 73.6 69.6 82 69.4 87 71" />
                <path className="pet-brow" d="M 131.8 71.4 C 126.4 69.6 118 69.4 113 71" />
              </g>
              <g className="pet-brows-soft">
                <path className="pet-brow" d="M 68 70.4 C 73.4 68.6 82 68.4 87 70.4" />
                <path className="pet-brow" d="M 132 70.4 C 126.6 68.6 118 68.4 113 70.4" />
              </g>
              <g className="pet-brows-curious">
                <path className="pet-brow" d="M 68.2 71.8 C 73.4 70.2 82 69.8 87 71.2" />
                <path className="pet-brow" d="M 131.8 68.2 C 126.8 65.6 118.4 65.2 113 67.4" />
              </g>
              <g className="pet-brows-worry">
                <path className="pet-brow" d="M 68.2 72.6 C 73.6 71.6 82 69.4 87 69.8" />
                <path className="pet-brow" d="M 131.8 72.6 C 126.4 71.6 118 69.4 113 69.8" />
              </g>
              <g className="pet-brows-raised">
                <path className="pet-brow" d="M 68.2 68.6 C 73.4 66.4 82 66 87 68.2" />
                <path className="pet-brow" d="M 131.8 68.6 C 126.6 66.4 118 66 113 68.2" />
              </g>
              <g className="pet-brows-droop">
                <path className="pet-brow" d="M 68.2 72.8 C 73.4 71.2 82 70.6 87 71.4" />
                <path className="pet-brow" d="M 131.8 72.8 C 126.6 71.2 118 70.6 113 71.4" />
              </g>
            </g>

            {/* ---------- 鼻子 / 嘴 ---------- */}
            <path className="pet-nose" d="M 99.4 102.4 C 100 103 100.6 103 101 102.4" />
            <g className="pet-mouths">
              <g className="pet-mouth pet-mouth--smile">
                <path d="M 92.2 110.8 C 95.6 115.2 104.4 115.2 107.8 110.8" />
              </g>
              <g className="pet-mouth pet-mouth--grin">
                <path
                  className="pet-mouth-grin-bg"
                  d="M 90.8 109.2 C 93 118.8 107 118.8 109.2 109.2 C 103.2 111.2 96.8 111.2 90.8 109.2 Z"
                />
                <path className="pet-mouth-tongue" d="M 95 115.6 C 96.8 118.8 103.2 118.8 105 115.6 C 101.8 114.2 98.2 114.2 95 115.6 Z" />
                <path className="pet-mouth-fang" d="M 103.6 110.2 L 106.2 110.6 L 104.8 113.8 Z" />
              </g>
              <g className="pet-mouth pet-mouth--o">
                <ellipse className="pet-mouth-o" cx="100" cy="112.4" rx="2.9" ry="3.5" />
              </g>
              <g className="pet-mouth pet-mouth--flat">
                <path d="M 96.4 112.4 C 98.4 113.4 101.6 113.4 103.6 112.4" />
              </g>
              <g className="pet-mouth pet-mouth--wave">
                <path d="M 93.6 112.2 C 95.6 109.4 98.6 114.8 100.6 112 C 102.6 109.4 105 114.4 106.6 111.6" />
              </g>
              <g className="pet-mouth pet-mouth--shout">
                <ellipse className="pet-mouth-shout" cx="100" cy="113.2" rx="4.6" ry="5.6" />
                <path className="pet-mouth-tongue" d="M 96.6 116.2 C 98.2 118.6 102 118.6 103.6 116.2 C 101.2 115.2 99 115.2 96.6 116.2 Z" />
              </g>
              <g className="pet-mouth pet-mouth--pout">
                <path d="M 95.8 112.2 C 97.4 110.6 99 112.4 100.4 111.4 C 101.8 110.4 103.2 112 104.4 111.4" />
              </g>
              <g className="pet-mouth pet-mouth--talk">
                <ellipse className="pet-mouth-talk-hole" cx="100" cy="112.6" rx="3" ry="3.6" />
                <path className="pet-mouth-talk-lip" d="M 96.6 110.2 C 98.4 109.2 101.6 109.2 103.4 110.2" />
              </g>
            </g>

            {/* ---------- 过腰长侧发（身体前面、手臂后面） ---------- */}
            <g className="pet-side-locks">
              <g transform="translate(200 0) scale(-1 1)">
                <path className="pet-hair pet-hair--front" d={sideBig} />
                <path className="pet-hair pet-hair--front2" d={sideAccent} />
                <path className="pet-hair pet-hair--front2" d={sideFace} />
                <path className="pet-hair-shine pet-hair-shine--lock" d="M 53 88 C 48 108 48 130 52 150" />
                <path className="pet-hair-shine pet-hair-shine--lock" d="M 57 160 C 55 168 56 176 59 182" />
              </g>
              <path className="pet-hair pet-hair--front" d={sideBig} />
              <path className="pet-hair pet-hair--front2" d={sideAccent} />
              <path className="pet-hair pet-hair--front2" d={sideFace} />
              <path className="pet-hair-shine pet-hair-shine--lock" d="M 53 88 C 48 108 48 130 52 150" />
              <path className="pet-hair-shine pet-hair-shine--lock" d="M 57 160 C 55 168 56 176 59 182" />
            </g>

            {/* ---------- 碎刘海（宽束分层，不是锯齿） ---------- */}
            <g className="pet-bangs">
              {/* 刘海主体：柔和扇贝下缘，发根被头顶发量盖住 */}
              <path
                className="pet-hair pet-hair--front"
                d="M 55 60 C 53 35 73 19 100 19 C 127 19 147 35 145 60 C 144 63 143 65 141 67.4 C 139 67.6 137 65.8 135 63 C 132 66.8 129.2 68.8 126 68.8 C 122.8 68.8 120.8 66.4 119 62.6 C 116 66.4 113 68.6 109.4 68.6 C 106.4 68.6 103.4 66.2 100 62 C 96.6 66.2 93.6 68.6 90.6 68.6 C 87 68.6 84 66.4 81 62.6 C 79.2 66.4 77.2 68.8 74 68.8 C 70.8 68.8 68 66.8 65 63 C 63 65.8 61 67.6 59 67.4 C 57 65 55.6 62.6 55 60 Z"
              />
              {/* 5 缕不同长度碎发（发梢圆润、方向略偏） */}
              <path className="pet-hair pet-hair--front2" d={lock([[77, 42], [71, 52], [68, 62], [69, 69]], [11, 10, 8.5, 3.6])} />
              <path className="pet-hair pet-hair--front" d={lock([[89, 40], [85, 52], [85, 62], [88, 68]], [11, 10, 8, 3.2])} />
              <path className="pet-hair pet-hair--front2" d={lock([[101, 38], [101, 51], [103, 61], [106, 67]], [10, 9, 7, 3])} />
              <path className="pet-hair pet-hair--front" d={lock([[112, 40], [116, 52], [116, 62], [113, 68]], [11, 10, 8, 3.2])} />
              <path className="pet-hair pet-hair--front2" d={lock([[124, 42], [130, 52], [131, 62], [128, 69]], [10, 9, 8, 3.4])} />
              {/* 两侧长一点的碎发（在眉毛外侧） */}
              <path className="pet-hair pet-hair--front" d={lock([[63, 46], [58, 58], [58, 70], [62, 79]], [8, 7, 6, 2])} />
              <path className="pet-hair pet-hair--front" d={lock([[137, 46], [142, 58], [142, 70], [138, 79]], [8, 7, 6, 2])} />
              <path className="pet-hair-shine pet-hair-shine--bang" d="M 86 42 C 80 52 77 62 78 69" />
              <path className="pet-hair-shine pet-hair-shine--bang" d="M 114 42 C 120 52 123 62 122 69" />
            </g>

            {/* ---------- 头顶：大卷 / 发圈髻 ---------- */}
            <g className="pet-bun">
              <path
                className="pet-hair pet-hair--bun"
                d="M 81 28 C 77 12 88 2 100 2 C 112 2 123 12 119 28 C 115 38 85 38 81 28 Z"
              />
              <path className="pet-bun-swirl" d="M 88 20 C 90 13 96 9.6 102 10.8 C 108 12 111 16.6 109.4 22" />
              <path className="pet-bun-swirl" d="M 85 25.6 C 85.6 19.6 89.6 14.6 95.2 12.6" />
              <path className="pet-bun-swirl" d="M 112 22 C 114 17 118.6 14.6 122.4 16.4" />
              <path className="pet-bun-curl" d="M 84 21 C 85 11.6 92.6 5.4 102 6.4 C 110.4 7.2 116 13 115.4 20.6" />
              <path className="pet-bun-curl-hi" d="M 88 16 C 91 9.6 97.4 6.6 103.6 8" />
              {/* 发圈（scrunchie）：一圈带高光的发圈 */}
              <ellipse
                className="pet-hair-tie-ring"
                cx="100"
                cy="30"
                rx="16"
                ry="4.6"
                transform="rotate(-4 100 30)"
              />
              <path className="pet-hair-tie-hi" d="M 88 28.8 C 92 27 100 26.4 107.4 27.4" />
              <ellipse
                className="pet-hair-tie-knot"
                cx="115"
                cy="29"
                rx="3.4"
                ry="2.8"
                transform="rotate(-16 115 29)"
              />
              <path className="pet-bun-wisp" d="M 85 17 C 78 10 70 11 65 17" />
              <path className="pet-bun-wisp" d="M 90 10 C 84 5 77 5.6 73 10.6" />
              <path className="pet-hair-shine pet-hair-shine--bun" d="M 89 12 C 93 8 99 7.4 104 9.4" />
              <ellipse className="pet-hair-shine-dot" cx="97" cy="13.4" rx="3.4" ry="2" transform="rotate(-16 97 13.4)" />
              {/* 蓝色小爱心发夹（品牌玫瑰描边） */}
              <g className="pet-clip" transform="translate(50.6 90) rotate(-14)">
                <path className="pet-clip-heart" d={HEART_PATH} transform="scale(0.74)" />
                <path className="pet-clip-handle" d="M -7.6 5.6 C -10.6 8 -13.4 11.6 -14.2 15" />
                <ellipse className="pet-clip-shine" cx="-4" cy="-4.2" rx="2.2" ry="1.4" transform="rotate(-30 -4 -4.2)" />
              </g>
            </g>

            {/* 耳边碎发（增加动感） */}
            <path className="pet-bun-wisp" d="M 62 96 C 56 104 54 114 56 122" />
            <path className="pet-bun-wisp" d="M 138 96 C 144 104 146 114 144 122" />

            {/* 头顶高光 */}
            <path className="pet-hair-shine pet-hair-shine--top" d="M 73 44 C 80 37 91 34 100 34" />
            <path className="pet-hair-shine pet-hair-shine--top" d="M 100 34 C 110 34 121 37 127 44" />
            <ellipse className="pet-hair-shine-dot" cx="78" cy="50" rx="3.6" ry="1.5" transform="rotate(32 78 50)" />
            <ellipse className="pet-hair-shine-dot" cx="122" cy="50" rx="3.6" ry="1.5" transform="rotate(-32 122 50)" />
          </g>

          {/* ================= 5. 手臂：一手比耶 + 一手叉腰 ================= */}
          <g className="pet-arms pet-arms-normal">
            {/* 比耶的手（画面左） */}
            <g className="pet-arm-peace">
              <path
                className="pet-arm-outline"
                d="M 80 138 C 68.6 134 58.4 125.8 53 114.4 C 50.2 108.2 48.8 101.6 48.4 96"
              />
              <path
                className="pet-arm"
                d="M 80 138 C 68.6 134 58.4 125.8 53 114.4 C 50.2 108.2 48.8 101.6 48.4 96"
              />
              <path
                className="pet-sleeve"
                d={sleeveL}
              />
              <path className="pet-sleeve-cuff" d="M 53.4 121.2 C 56.6 122.8 59.8 122.4 62.2 119.8" />
              <path className="pet-wrist-line" d="M 52.4 101.6 C 55.2 103.2 57.8 102.4 59.4 99.2" />
              <g className="pet-hand-peace">
                <path
                  className="pet-hand"
                  d="M 42.6 78.6 C 42 76.2 43.4 74.4 45.4 74.6 C 47.4 74.8 48.4 76.4 48.6 78.6 L 49.4 85 L 50.4 77.6 C 50.7 75.2 52.4 73.8 54.4 74 C 56.4 74.2 57.6 76 57.5 78.4 L 57 89.8 C 59.8 92.4 61.2 96.8 60.2 100.8 C 59 105.6 54 108.4 48.4 107.4 C 42.4 106.2 38.8 102 39.4 97.2 C 39.8 94.2 41.2 91.2 43 89 Z"
                />
                <path className="pet-hand-line" d="M 49.6 89.8 L 50.2 92.8" />
                <path className="pet-hand-line" d="M 43.2 92 C 44.6 92.8 45.8 92.8 47 92" />
                <path className="pet-hand-line" d="M 58 96.8 C 56.2 96.4 55 96.8 54 98" />
                <path className="pet-finger-line" d="M 45.5 74.8 L 46 82.4" />
                <path className="pet-finger-line" d="M 53.6 74.8 L 53.6 82.2" />
                <path className="pet-finger-line" d="M 57 89.8 C 55.4 90.6 53.8 90.6 52.2 89.8" />
              </g>
            </g>

            {/* 叉腰的手（画面右） */}
            <g className="pet-arm-akimbo">
              <path
                className="pet-arm-outline"
                d="M 120 138 C 133 141 146.4 145.4 152 152.8 C 155.6 157.8 153 166 146.4 170.2"
              />
              <path
                className="pet-arm"
                d="M 120 138 C 133 141 146.4 145.4 152 152.8 C 155.6 157.8 153 166 146.4 170.2"
              />
              <path
                className="pet-sleeve pet-sleeve--r"
                d={sleeveR}
              />
              <path className="pet-sleeve-cuff" d="M 143.6 145.2 C 145.4 148.6 144.2 152.2 141 154.4" />
              <path className="pet-wrist-line" d="M 147.4 166 C 145 167.8 143 168.8 141.2 169" />
              <path
                className="pet-hand pet-hand--fist"
                d="M 133.4 173.4 C 130.2 169.8 131.2 164.8 135.6 163.2 C 140 161.6 145.2 163.6 147.6 167.4 C 150.8 172 149.6 177.8 145.2 179.4 C 140 181.4 135.2 178.4 133.4 173.4 Z"
              />
              <path className="pet-hand-line" d="M 135.6 167.6 C 138 166.8 140.6 167.2 142.6 168.6" />
              <path className="pet-hand-line" d="M 135.2 171.6 C 137.6 171 140 171.2 141.8 172.4" />
              <path className="pet-finger-line" d="M 143.8 165.4 C 142 167.2 141 169.4 140.8 171.6" />
            </g>
          </g>

          {/* 被拎起：手臂垂下（拖拽状态） */}
          <g className="pet-arms pet-arms-held">
            <path
              className="pet-arm-outline"
              d="M 79 138 C 68.6 140.6 61.6 147.6 58.4 157.6 C 57 162.4 57.2 167 58.6 171"
            />
            <path className="pet-arm" d="M 79 138 C 68.6 140.6 61.6 147.6 58.4 157.6 C 57 162.4 57.2 167 58.6 171" />
            <path
              className="pet-arm-outline"
              d="M 121 138 C 131.4 140.6 138.4 147.6 141.6 157.6 C 143 162.4 142.8 167 141.4 171"
            />
            <path className="pet-arm" d="M 121 138 C 131.4 140.6 138.4 147.6 141.6 157.6 C 143 162.4 142.8 167 141.4 171" />
            <path
              className="pet-sleeve"
              d={sleeveL}
            />
            <path
              className="pet-sleeve pet-sleeve--r"
              d={sleeveR}
            />
            <path className="pet-sleeve-cuff" d="M 53.4 121.2 C 56.6 122.8 59.8 122.4 62.2 119.8" />
            <path className="pet-sleeve-cuff" d="M 143.6 145.2 C 145.4 148.6 144.2 152.2 141 154.4" />
            <ellipse className="pet-hand pet-hand--dangle" cx="58.6" cy="175.4" rx="6.2" ry="7.2" transform="rotate(8 58.6 175.4)" />
            <ellipse className="pet-hand pet-hand--dangle" cx="141.4" cy="175.4" rx="6.2" ry="7.2" transform="rotate(-8 141.4 175.4)" />
            <path className="pet-hand-line" d="M 55.2 173.6 C 57 174.4 58.8 174.4 60.4 173.6" />
            <path className="pet-hand-line" d="M 144.8 173.6 C 143 174.4 141.2 174.4 139.6 173.6" />
          </g>

          {/* 滑翔尾迹泡泡（左右各一份，按 facing 显示身后的那一侧） */}
          <g className="pet-trail-l">
            <circle className="pet-trail-bubble" cx="34" cy="150" r="4.6" />
            <circle className="pet-trail-bubble" cx="25" cy="172" r="3.2" />
            <circle className="pet-trail-bubble" cx="38" cy="192" r="2.2" />
          </g>
          <g className="pet-trail-r">
            <circle className="pet-trail-bubble" cx="166" cy="150" r="4.6" />
            <circle className="pet-trail-bubble" cx="175" cy="172" r="3.2" />
            <circle className="pet-trail-bubble" cx="162" cy="192" r="2.2" />
          </g>
        </g>

        {/* ================= 6. 爱心气泡「心泡」（signature companion） ================= */}
        <g className="pet-heart">
          <circle className="pet-heart-bubble" cx="164.5" cy="47.5" r="15.4" />
          <path
            className="pet-heart-tail"
            d="M 153.4 58.6 C 150 63.4 146.8 68.2 144 73.4 C 149.6 71.4 154.4 69.2 158.8 67.2 Z"
          />
          <g transform="translate(164.5 48) scale(0.96)">
            <path className="pet-heart-shape" d={HEART_PATH} />
            <ellipse className="pet-heart-shine" cx="-4.4" cy="-4.6" rx="2.6" ry="1.6" transform="rotate(-30 -4.4 -4.6)" />
          </g>
          <path
            className="pet-heart-spark pet-heart-spark--a"
            d={SPARK_PATH}
            transform="translate(145.8 32.4) scale(0.6)"
          />
          <path
            className="pet-heart-spark pet-heart-spark--b"
            d={SPARK_PATH}
            transform="translate(180.4 37) scale(0.42)"
          />
        </g>

        {/* ================= 7. 表情装饰 ================= */}
        <g className="pet-zzz">
          <path className="pet-z pet-z-1" d="M 46 60 L 54 60 L 46 68 L 54 68" />
          <path className="pet-z pet-z-2" d="M 56 44 L 66 44 L 56 54 L 66 54" />
          <path className="pet-z pet-z-3" d="M 68 26 L 80 26 L 68 38 L 80 38" />
        </g>
        <g className="pet-alert">
          <circle className="pet-alert-bg" cx="43.5" cy="43.5" r="9.6" />
          <rect className="pet-alert-mark" x="42.1" y="37.6" width="2.8" height="7" rx="1.4" />
          <circle className="pet-alert-dot" cx="43.5" cy="48.2" r="1.55" />
        </g>
        <g className="pet-dizzy-swirls">
          <path className="pet-dizzy-swirl" d="M 44 74 C 49 69 55 70 56 75 C 57 80 50 82 48 78" />
          <path className="pet-dizzy-swirl" d="M 156 74 C 151 69 145 70 144 75 C 143 80 150 82 152 78" />
        </g>

        {/* 泡泡粒子（低端机隐藏） */}
        <g className="pet-particles">
          <g className="pet-particle pet-particle--1">
            <circle className="pet-particle-body" cx="43" cy="182" r="4.4" />
            <circle className="pet-particle-shine" cx="41.6" cy="180.6" r="1.1" />
          </g>
          <g className="pet-particle pet-particle--2">
            <circle className="pet-particle-body" cx="159" cy="162" r="3.4" />
            <circle className="pet-particle-shine" cx="158" cy="161" r="0.9" />
          </g>
          <g className="pet-particle pet-particle--3">
            <circle className="pet-particle-body" cx="54" cy="210" r="2.6" />
            <circle className="pet-particle-shine" cx="53.2" cy="209.2" r="0.7" />
          </g>
        </g>
      </svg>
      <PetCosmetics look={look} layer="front" compact={compact} />
    </span>
  );
}
