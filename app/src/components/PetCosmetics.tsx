import { useId, type CSSProperties, type ReactNode } from "react";
import {
  PET_LOOK_DEFAULT,
  findPetCosmeticItem,
  type PetCosmeticSlot,
  type PetLook,
} from "../../../shared/petCosmetics.ts";

/**
 * 泡泡衣橱 · 宠物身上的装扮 / 特效渲染层
 * ------------------------------------------------------------
 * 契约（AI_PET_SPEC §21.4）：
 *   · 与 PetMascot / PetMascotMale 共用同一 200×240 viewBox；
 *   · layer="back" 的翅膀画在角色 SVG 之下，layer="front" 的服装 / 头饰 /
 *     面饰 / 特效 / 光环画在角色 SVG 之上；
 *   · 所有图层 pointer-events:none，不挡点击 / 拖动 / 口型 / 表情；
 *   · compact=true（卡面 38px）只保留 outfit / headwear / face，隐藏其余；
 *   · 颜色来自 look.colors 调色盘：发色派生 4 段，服装主色派生深/浅/描边，
 *     特效色用于粒子与光环。
 *
 * 角色本体几何、10 表情、3 皮肤、性别契约都不在这里改动。
 */

export type PetCosmeticsLayer = "back" | "front";

export type PetCosmeticsProps = {
  look: PetLook;
  compact?: boolean;
  /** 默认 front；PetMascot 会在角色 SVG 前后各挂一层。 */
  layer?: PetCosmeticsLayer;
};

const VIEW_W = 200;
const VIEW_H = 240;
const DEFAULT_OUTFIT_COLOR = PET_LOOK_DEFAULT.colors.outfit;

/* ------------------------------------------------------------------
   颜色工具：调色盘给的是单一主色，渲染层派生深浅。
   ------------------------------------------------------------------ */
type Palette = {
  outfitId: string;
  main: string;
  mainDark: string;
  mainDeep: string;
  mainLight: string;
  ink: string;
  accent: string;
  accentSoft: string;
  blouse: string;
  hair: string;
  hairMid: string;
  hairLight: string;
  hairHi: string;
  hairLine: string;
  hairTie: string;
  hairTieDeep: string;
  effect: string;
  effectSoft: string;
  effectDeep: string;
  petal: string;
  customHair: boolean;
  customOutfitColor: boolean;
};

const OUTFIT_DEFAULTS: Record<
  string,
  { main: string; accent: string; accentSoft: string; blouse?: string }
> = {
  "outfit-uniform": { main: "#f7f5ef", accent: "#4c82c4", accentSoft: "#f7ce5c" },
  "outfit-sailor": { main: "#2f4a72", accent: "#d95f6a", accentSoft: "#f8f3e6", blouse: "#fffdf6" },
  "outfit-hoodie": { main: "#f3e0b8", accent: "#e0a44e", accentSoft: "#fff8e7" },
  "outfit-stardress": { main: "#1f2b50", accent: "#f6d27a", accentSoft: "#b8a6ff" },
  "outfit-pajama": { main: "#f7ecd6", accent: "#7fb8d8", accentSoft: "#ffffff" },
};

function expandHex(raw: string): string | null {
  const value = raw.trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(value)) return value;
  if (/^#[0-9a-f]{3}$/.test(value)) {
    return `#${value[1]}${value[1]}${value[2]}${value[2]}${value[3]}${value[3]}`;
  }
  return null;
}

function safeHex(value: unknown, fallback: string): string {
  return (typeof value === "string" ? expandHex(value) : null) ?? fallback;
}

function rgbOf(hex: string): [number, number, number] {
  const value = expandHex(hex) ?? "#000000";
  return [
    parseInt(value.slice(1, 3), 16),
    parseInt(value.slice(3, 5), 16),
    parseInt(value.slice(5, 7), 16),
  ];
}

function hexOf(rgb: [number, number, number]): string {
  return `#${rgb
    .map((channel) => Math.max(0, Math.min(255, Math.round(channel))).toString(16).padStart(2, "0"))
    .join("")}`;
}

/** ratio 0 = a，1 = b。 */
function mix(a: string, b: string, ratio: number): string {
  const [ar, ag, ab] = rgbOf(a);
  const [br, bg, bb] = rgbOf(b);
  return hexOf([
    ar + (br - ar) * ratio,
    ag + (bg - ag) * ratio,
    ab + (bb - ab) * ratio,
  ]);
}

function lighten(hex: string, ratio: number): string {
  return mix(hex, "#ffffff", ratio);
}

function darken(hex: string, ratio: number): string {
  return mix(hex, "#121827", ratio);
}

function alpha(hex: string, opacity: number): string {
  const [r, g, b] = rgbOf(hex);
  return `rgba(${r}, ${g}, ${b}, ${Math.max(0, Math.min(1, opacity)).toFixed(3)})`;
}

function slotId(look: PetLook, slot: PetCosmeticSlot): string {
  const item = findPetCosmeticItem(look?.[slot]);
  if (item && item.slot === slot) return item.id;
  return PET_LOOK_DEFAULT[slot];
}

function buildPalette(input: PetLook): Palette {
  const look = input ?? PET_LOOK_DEFAULT;
  const outfitId = slotId(look, "outfit");
  const customOutfitColor =
    safeHex(look.colors?.outfit, DEFAULT_OUTFIT_COLOR) !== DEFAULT_OUTFIT_COLOR;
  const customHair =
    safeHex(look.colors?.hair, PET_LOOK_DEFAULT.colors.hair) !== PET_LOOK_DEFAULT.colors.hair;
  const effect = safeHex(look.colors?.effect, PET_LOOK_DEFAULT.colors.effect);
  const hair = safeHex(look.colors?.hair, PET_LOOK_DEFAULT.colors.hair);
  const fallback = OUTFIT_DEFAULTS[outfitId] ?? OUTFIT_DEFAULTS["outfit-uniform"];
  const main = customOutfitColor
    ? safeHex(look.colors?.outfit, fallback.main)
    : fallback.main;
  const blouse = fallback.blouse
    ? mix(fallback.blouse, main, customOutfitColor ? 0.12 : 0)
    : main;
  return {
    outfitId,
    main,
    mainDark: darken(main, 0.2),
    mainDeep: darken(main, 0.4),
    mainLight: lighten(main, 0.34),
    ink: darken(main, 0.55),
    accent: fallback.accent,
    accentSoft: fallback.accentSoft,
    blouse,
    hair,
    hairMid: mix(hair, "#ffffff", 0.22),
    hairLight: mix(hair, "#ffffff", 0.42),
    hairHi: mix(hair, "#ffffff", 0.62),
    hairLine: alpha(darken(hair, 0.52), 0.55),
    hairTie: mix(hair, "#ffffff", 0.38),
    hairTieDeep: darken(hair, 0.08),
    effect,
    effectSoft: lighten(effect, 0.4),
    effectDeep: darken(effect, 0.22),
    petal: mix(effect, "#ff9bc0", 0.5),
    customHair,
    customOutfitColor,
  };
}

/**
 * 根节点样式：--pet-cos-* 给浮层用；只有非默认发色 / 非默认服装时才覆盖
 * 现有 --pet-hair-* / --pet-shirt-* / --pet-skirt-* 等变量，默认 Look 的
 * 原始观感完全不动。
 */
export function petLookStyle(input: PetLook): CSSProperties {
  const look = input ?? PET_LOOK_DEFAULT;
  const palette = buildPalette(look);
  const style: Record<string, string> = {
    "--pet-cos-outfit": palette.main,
    "--pet-cos-outfit-dark": palette.mainDark,
    "--pet-cos-outfit-deep": palette.mainDeep,
    "--pet-cos-outfit-light": palette.mainLight,
    "--pet-cos-outfit-ink": palette.ink,
    "--pet-cos-accent": palette.accent,
    "--pet-cos-accent-soft": palette.accentSoft,
    "--pet-cos-blouse": palette.blouse,
    "--pet-cos-effect": palette.effect,
    "--pet-cos-effect-soft": palette.effectSoft,
    "--pet-cos-effect-deep": palette.effectDeep,
    "--pet-cos-petal": palette.petal,
  };

  if (palette.customHair) {
    style["--pet-hair-dark"] = palette.hair;
    style["--pet-hair-mid"] = palette.hairMid;
    style["--pet-hair-light"] = palette.hairLight;
    style["--pet-hair-hi"] = palette.hairHi;
    style["--pet-hair-line"] = palette.hairLine;
    style["--pet-hair-tie-1"] = palette.hairTie;
    style["--pet-hair-tie-2"] = palette.hairTieDeep;
  }

  const outfitChanged = palette.outfitId !== PET_LOOK_DEFAULT.outfit;
  if (outfitChanged || palette.customOutfitColor) {
    const shirt = palette.blouse;
    style["--pet-shirt-1"] = shirt;
    style["--pet-shirt-2"] = darken(shirt, 0.09);
    style["--pet-shirt-line"] = alpha(palette.ink, 0.34);
    style["--pet-collar"] = lighten(shirt, 0.18);
    style["--pet-collar-line"] = alpha(palette.ink, 0.3);
    style["--pet-button"] = darken(shirt, 0.16);
    style["--pet-skirt-1"] = palette.main;
    style["--pet-skirt-2"] = palette.mainDark;
    style["--pet-skirt-3"] = palette.mainDeep;
    style["--pet-skirt-line"] = alpha(palette.ink, 0.46);
    style["--pet-pants-1"] = palette.main;
    style["--pet-pants-2"] = palette.mainDark;
    style["--pet-pants-3"] = palette.mainDeep;
    style["--pet-pants-line"] = alpha(palette.ink, 0.46);
    style["--pet-belt"] = palette.mainDeep;
    style["--pet-belt-line"] = alpha(palette.ink, 0.55);
    style["--pet-buckle"] = palette.accentSoft;
    style["--pet-buckle-line"] = alpha(palette.ink, 0.4);
    style["--pet-bow-blue-1"] = palette.mainLight;
    style["--pet-bow-blue-2"] = palette.mainDeep;
    style["--pet-bow-line"] = alpha(palette.ink, 0.46);
    style["--pet-bow-yellow-1"] = palette.accentSoft;
    style["--pet-bow-yellow-2"] = darken(palette.accentSoft, 0.18);
  }

  return style as CSSProperties;
}

/* ------------------------------------------------------------------
   可复用小图形
   ------------------------------------------------------------------ */
const STAR4 =
  "M0 -5C0.7 -1.6 1.6 -0.7 5 0C1.6 0.7 0.7 1.6 0 5C-0.7 1.6 -1.6 0.7 -5 0C-1.6 -0.7 -0.7 -1.6 0 -5Z";
const STAR5 =
  "M0 -6L1.8 -1.9L6.2 -1.8L2.7 1L3.9 5.4L0 2.9L-3.9 5.4L-2.7 1L-6.2 -1.8L-1.8 -1.9Z";
const HEART_SMALL =
  "M0 6C-5.6 2.2 -8.8 -1 -8.8 -4.4C-8.8 -7.4 -6.2 -9 -3.8 -8.1C-2.2 -7.4 -0.9 -6.1 0 -4.6C0.9 -6.1 2.2 -7.4 3.8 -8.1C6.2 -9 8.8 -7.4 8.8 -4.4C8.8 -1 5.6 2.2 0 6Z";
const PETAL_SMALL =
  "M0 7.4C-4.8 5.6 -6.6 1.4 -5.2 -2.4C-4.2 -5.2 -2.2 -6.8 0 -7C2.2 -6.8 4.2 -5.2 5.2 -2.4C6.6 1.4 4.8 5.6 0 7.4Z";
const CLOUD =
  "M-9 2C-10.4 -1.6 -7.2 -4.8 -3.6 -4.2C-2.6 -7.8 2.6 -8.4 4.6 -5.2C8.4 -6.2 11 -2.6 9.4 1.2C11 4.4 8 7 4.6 6.2C1.6 8.8 -3.8 7.6 -4.6 4.8C-6.4 5.4 -8.4 4.2 -9 2Z";

function Sparkle({
  x,
  y,
  scale,
  fill,
  opacity,
  className,
}: {
  x: number;
  y: number;
  scale: number;
  fill: string;
  opacity?: number;
  className?: string;
}) {
  return (
    <path
      className={className}
      d={STAR4}
      transform={`translate(${x} ${y}) scale(${scale})`}
      fill={fill}
      opacity={opacity}
    />
  );
}

function FourPointStar({
  x,
  y,
  scale,
  fill,
  stroke,
  opacity,
  className,
}: {
  x: number;
  y: number;
  scale: number;
  fill: string;
  stroke?: string;
  opacity?: number;
  className?: string;
}) {
  return (
    <path
      className={className}
      d={STAR5}
      transform={`translate(${x} ${y}) scale(${scale})`}
      fill={fill}
      stroke={stroke}
      strokeWidth={stroke ? 0.7 : undefined}
      strokeLinejoin="round"
      opacity={opacity}
    />
  );
}

/* ------------------------------------------------------------------
   背饰（在角色 SVG 之下）
   ------------------------------------------------------------------ */
const BUBBLE_WING_BUBBLES: Array<[number, number, number]> = [
  [12, 108, 14.2],
  [2, 128, 12.4],
  [16, 140, 9.6],
  [34, 112, 8.6],
  [34, 134, 7.4],
  [50, 124, 6.2],
  [24, 120, 5.4],
  [46, 144, 4.2],
  [-4, 148, 3.2],
  [6, 94, 3.4],
];

/* 泡泡翅膀：横向大翼膜 + 两个泡泡翼尖，翼尖越过 200 viewBox 宽度。
   女版大波浪后发遮住 x 21–179，可见部分集中在两侧 0–30 / 170–200。 */
function BubbleWingSide({ gradient }: { gradient: string }) {
  return (
    <g>
      <path
        d="M 88 120 C 74 110 56 100 38 95 C 26 92 12 92 2 96 C -8 100 -14 106 -16 112 C -18 118 -14 122 -6 122 C -14 126 -20 132 -20 140 C -20 148 -12 152 -2 148 C 10 143 28 140 46 142 C 62 143 76 147 88 154 Z"
        fill={`url(#${gradient})`}
        stroke="#7bdff2"
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
      <path
        d="M 84 119 C 70 109 52 100 36 96 C 24 93 10 94 0 98"
        fill="none"
        stroke="#ffffff"
        strokeWidth="1.9"
        strokeLinecap="round"
        opacity="0.62"
      />
      <g fill="none" stroke="#a9eefb" strokeWidth="0.9" opacity="0.66" strokeLinecap="round">
        <path d="M 86 124 C 64 115 38 106 14 102" />
        <path d="M 86 132 C 64 128 38 124 12 124" />
        <path d="M 86 140 C 64 140 40 142 16 146" />
      </g>
      {BUBBLE_WING_BUBBLES.map(([cx, cy, r], index) => (
        <g key={index}>
          <circle
            cx={cx}
            cy={cy}
            r={r}
            fill={`url(#${gradient})`}
            stroke="#7bdff2"
            strokeWidth={r > 8 ? 1.35 : 0.9}
            strokeOpacity="0.95"
          />
          <path
            d={`M ${(cx - r * 0.62).toFixed(2)} ${(cy - r * 0.3).toFixed(2)} A ${(r * 0.7).toFixed(2)} ${(r * 0.7).toFixed(2)} 0 0 1 ${(cx - r * 0.12).toFixed(2)} ${(cy - r * 0.62).toFixed(2)}`}
            fill="none"
            stroke="#ffffff"
            strokeWidth={r > 8 ? 1.6 : 0.95}
            strokeLinecap="round"
            opacity="0.85"
          />
        </g>
      ))}
      <path
        d="M -8 106 C -13 114 -12 122 -6 128"
        fill="none"
        stroke="#eafcff"
        strokeWidth="1"
        strokeDasharray="2 4"
        opacity="0.8"
      />
      <path
        d="M -12 132 C -14 140 -9 147 -1 148"
        fill="none"
        stroke="#eafcff"
        strokeWidth="1"
        strokeDasharray="2 4"
        opacity="0.7"
      />
      <Sparkle x={-10} y={100} scale={0.64} fill="#ffffff" opacity={0.9} />
      <Sparkle x={6} y={156} scale={0.44} fill="#e8fbff" opacity={0.8} />
      <circle cx="-14" cy="122" r="2.4" fill="#ffffff" opacity="0.8" />
      <circle cx="30" cy="100" r="1.8" fill="#ffffff" opacity="0.7" />
      <circle cx="24" cy="152" r="1.5" fill="#ffffff" opacity="0.65" />
      <circle cx="-2" cy="86" r="2.1" fill="#eafcff" fillOpacity="0.5" stroke="#7bdff2" strokeWidth="0.8" />
    </g>
  );
}

const ANGEL_FEATHERS: Array<[string, string]> = [
  [
    "M 84 121 C 68 111 48 102 30 97 C 40 106 62 117 84 127 Z",
    "M 78 122 C 64 115 48 107 34 100",
  ],
  [
    "M 84 131 C 66 121 42 112 18 108 C 34 120 60 133 82 139 Z",
    "M 78 132 C 62 125 44 117 26 111",
  ],
  [
    "M 84 141 C 66 133 40 127 14 127 C 30 140 58 149 80 149 Z",
    "M 76 141 C 60 137 42 132 22 130",
  ],
  [
    "M 80 149 C 62 145 38 144 16 148 C 32 156 58 160 76 156 Z",
    "M 72 150 C 58 148 42 147 26 148",
  ],
];

/* 小天使翅膀：横向羽翼剪影 + 四层羽片 + 金色羽轴；翼尖越过 200 宽度。 */
const ANGEL_WING_SHAPE =
  "M 88 120 C 74 110 56 100 38 95 C 26 92 12 92 2 96 C -8 100 -14 106 -16 112 C -18 118 -14 122 -6 122 C -14 126 -20 132 -20 140 C -20 148 -12 152 -2 148 C 10 143 28 140 46 142 C 62 143 76 147 88 154 Z";

function AngelWingSide({ gradient }: { gradient: string }) {
  return (
    <g>
      <path d={ANGEL_WING_SHAPE} transform="translate(2.6 3.2)" fill="#b8914f" fillOpacity="0.3" stroke="none" />
      <path
        d={ANGEL_WING_SHAPE}
        fill={`url(#${gradient})`}
        stroke="#b8914f"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
      <path
        d="M 84 119 C 70 109 52 100 36 96 C 24 93 10 94 0 98"
        fill="none"
        stroke="#fffdf4"
        strokeWidth="1.7"
        strokeLinecap="round"
        opacity="0.85"
      />
      {ANGEL_FEATHERS.map(([d, barbs], index) => (
        <g key={index}>
          <path d={d} fill="#fff6e2" stroke="#d3b783" strokeWidth="1" strokeLinejoin="round" />
          <path d={barbs} fill="none" stroke="#c9a86a" strokeWidth="0.7" strokeLinecap="round" opacity="0.8" />
        </g>
      ))}
      <path
        d="M 86 126 C 64 117 38 108 12 104 M 86 136 C 64 129 38 124 12 124 M 84 148 C 64 144 40 142 16 144"
        fill="none"
        stroke="#b8914f"
        strokeWidth="0.8"
        opacity="0.5"
      />
      <path
        d="M -12 146 C -4 150 4 150 10 146 C 20 141 32 140 44 142"
        fill="none"
        stroke="#b8914f"
        strokeWidth="1"
        strokeLinecap="round"
        opacity="0.45"
      />
      <circle cx="24" cy="102" r="1.8" fill="#ffffff" opacity="0.85" />
      <circle cx="-2" cy="130" r="1.5" fill="#ffffff" opacity="0.75" />
      <circle cx="10" cy="150" r="1.2" fill="#ffffff" opacity="0.7" />
      <Sparkle x={-8} y={116} scale={0.46} fill="#fff6dc" opacity={0.85} />
      <Sparkle x={34} y={120} scale={0.38} fill="#fff6dc" opacity={0.75} />
    </g>
  );
}

function BackLayer({ look, gid }: { look: PetLook; gid: (name: string) => string }) {
  const back = slotId(look, "back");
  return (
    <>
      {back === "back-bubble-wings" ? (
        <g className="pet-cos-back pet-cos-back--bubble-wings" data-cosmetic="back">
          {/* 大波浪长发很厚：翅膀向外扩、放大，翼尖从发侧露出来。 */}
          <g transform="translate(-13 5) scale(1.12)">
            <BubbleWingSide gradient={gid("bubbleWing")} />
          </g>
          <g transform="translate(200 0) scale(-1 1)">
            <g transform="translate(-13 5) scale(1.12)">
              <BubbleWingSide gradient={gid("bubbleWing")} />
            </g>
          </g>
          <Sparkle x={100} y={96} scale={0.5} fill="#eafcff" opacity={0.65} />
        </g>
      ) : null}
      {back === "back-angel-wings" ? (
        <g className="pet-cos-back pet-cos-back--angel-wings" data-cosmetic="back">
          <g transform="translate(-15 7) scale(1.14)">
            <AngelWingSide gradient={gid("angelWing")} />
          </g>
          <g transform="translate(200 0) scale(-1 1)">
            <g transform="translate(-15 7) scale(1.14)">
              <AngelWingSide gradient={gid("angelWing")} />
            </g>
          </g>
          <Sparkle x={100} y={94} scale={0.55} fill="#fff6dc" opacity={0.8} />
        </g>
      ) : null}
    </>
  );
}

/* ------------------------------------------------------------------
   服装
   ------------------------------------------------------------------ */
const SAILOR_BODY =
  "M 100 122.5 C 88 122.5 78.5 126 73 132.5 C 68.6 140.5 68 153 69.6 166 C 70.4 171.5 71.2 175.5 71.8 178 L 128.2 178 C 128.8 175.5 129.6 171.5 130.4 166 C 132 153 131.4 140.5 127 132.5 C 121.5 126 112 122.5 100 122.5 Z";
const HOODIE_BODY =
  "M 100 125.6 C 92.6 125.6 85.4 126.6 79 128.6 L 67 133.4 C 63.4 141 61.4 150.4 60.4 159.6 C 59.6 168.6 61 175.6 63.6 181.8 L 136.4 181.8 C 139 175.6 140.4 168.6 139.6 159.6 C 138.6 150.4 136.6 141 133 133.4 L 121 128.6 C 114.6 126.6 107.4 125.6 100 125.6 Z";
const HOODIE_FEMALE_SKIRT =
  "M 71.6 167.6 C 64.6 180.6 59.2 193 55.6 205.2 C 65.2 207.8 81 208.8 100 208.8 C 119 208.8 134.8 207.8 144.4 205.2 C 140.8 193 135.4 180.6 128.4 167.6 Z";
const HOODIE_MALE_PANTS =
  "M 69.2 175 C 79 172.6 90 171.8 100 171.8 C 110 171.8 121 172.6 130.8 175 C 129.9 186 128.8 205 128.2 218.6 L 106.6 218.6 C 105.8 208 103.6 199 100 193 C 96.4 199 94.2 208 93.4 218.6 L 71.8 218.6 C 71.2 205 70.1 186 69.2 175 Z";
const PAJAMA_GOWN =
  "M 100 126.6 C 88.4 126.6 76.6 129.4 70.2 135.4 C 63.8 141.4 60.6 150.6 59.8 160.6 C 59 172 56.8 190 55.2 204.8 C 64.8 207.4 81 208.4 100 208.4 C 119 208.4 135.2 207.4 144.8 204.8 C 143.2 190 141 172 140.2 160.6 C 139.4 150.6 136.2 141.4 129.8 135.4 C 123.4 129.4 111.6 126.6 100 126.6 Z";
const PAJAMA_TOP =
  "M 100 126.4 C 87.4 126.4 75 129.4 68.6 135.4 C 62.2 141.4 59.4 150.4 58.8 160.4 C 58.2 169.8 59.8 177 62.4 183.2 C 69.4 186 84 187 100 187 C 116 187 130.6 186 137.6 183.2 C 140.2 177 141.8 169.8 141.2 160.4 C 140.6 150.4 137.8 141.4 131.4 135.4 C 125 129.4 112.6 126.4 100 126.4 Z";
const PAJAMA_MALE_PANTS =
  "M 68.4 175 C 78.2 172.6 89.4 171.8 100 171.8 C 110.6 171.8 121.8 172.6 131.6 175 C 130.6 186 129.4 206 128.8 219.4 L 106.8 219.4 C 106 208.6 103.8 199.4 100 193.6 C 96.2 199.4 94 208.6 93.2 219.4 L 71.2 219.4 C 70.6 206 69.4 186 68.4 175 Z";
const FEMALE_SKIRT =
  "M 71 169.5 C 64.5 181 59.6 192.8 55.6 205 C 64 207.5 80 208.3 100 208.3 C 120 208.3 136 207.5 144.4 205 C 140.4 192.8 135.5 181 129 169.5 Z";
const MALE_TROUSERS =
  "M 72 170 C 82 168.4 99 168 100 168 L 100 194 C 97.4 198 95.8 206 95 218 L 74.5 218 C 72 206 71 188 72 170 Z M 128 170 C 118 168.4 101 168 100 168 L 100 194 C 102.6 198 104.2 206 105 218 L 125.5 218 C 128 206 129 188 128 170 Z";

/* 长袖：沿手臂整段包住（袖口收口），被拎起时换成垂手版本；
   卫衣 / 睡衣共用，cuff 决定袖口是罗纹收口还是云朵包边。 */
const SLEEVE_L_NORMAL =
  "M 81 138 C 69 133.6 58.2 125.2 52.8 113.6 C 50.8 109.2 49.4 105 48.9 100.6";
const SLEEVE_R_NORMAL =
  "M 119 138 C 132.6 140.8 146.2 145.2 152.2 152.6 C 153.8 155 154 157.8 153.2 160.6";
const SLEEVE_L_HELD =
  "M 79.4 138 C 69 140.6 61.8 147.6 58.6 157.4 C 57.6 159.8 57.6 161.6 58.6 163.4";
const SLEEVE_R_HELD =
  "M 120.6 138 C 131 140.6 138.2 147.6 141.4 157.4 C 142.4 159.8 142.4 161.6 141.4 163.4";

function SleeveCuff({
  kind,
  x,
  y,
  rotate = 0,
  scale = 1,
}: {
  kind: "ribbed" | "cloud";
  x: number;
  y: number;
  rotate?: number;
  scale?: number;
}) {
  if (kind === "cloud") {
    return (
      <g transform={`translate(${x} ${y}) rotate(${rotate}) scale(${scale})`}>
        <path
          d="M -9.6 1.6 C -10.8 -2.2 -6.8 -5 -3 -3.8 C -1.8 -7.4 3 -8 5.4 -4.8 C 9.4 -5.6 12.4 -1.6 10.6 2 C 12.8 5.2 9.4 8.6 5.6 7.6 C 3 10.4 -1.8 9.6 -3.6 6.4 C -6.8 7.2 -10 4.6 -9.6 1.6 Z"
          fill="#f4fbff"
          stroke="var(--pet-cos-accent)"
          strokeWidth="1.15"
          strokeLinejoin="round"
        />
        <circle cx="-6.4" cy="-1.4" r="1.1" fill="#ffffff" opacity="0.9" />
        <circle cx="2.4" cy="-3.4" r="0.9" fill="#ffffff" opacity="0.8" />
        <circle cx="6.4" cy="2.6" r="0.8" fill="#ffffff" opacity="0.7" />
      </g>
    );
  }
  return (
    <g transform={`translate(${x} ${y}) rotate(${rotate}) scale(${scale})`}>
      <path
        d="M -8.2 0.6 C -8.2 -1.2 -6.8 -2.2 -4.8 -2.2 L 4.8 -2.2 C 6.8 -2.2 8.2 -1.2 8.2 0.6 C 8.2 2.4 6.8 3.4 4.8 3.4 L -4.8 3.4 C -6.8 3.4 -8.2 2.4 -8.2 0.6 Z"
        fill="var(--pet-cos-outfit-dark)"
        stroke="var(--pet-cos-outfit-ink)"
        strokeWidth="0.85"
      />
      <g stroke="var(--pet-cos-outfit-light)" strokeWidth="0.8" opacity="0.75">
        <path d="M -5.4 -1.6 L -5.4 2.8" />
        <path d="M -2.6 -1.8 L -2.6 3" />
        <path d="M 0.2 -1.8 L 0.2 3" />
        <path d="M 3 -1.8 L 3 3" />
        <path d="M 5.6 -1.6 L 5.6 2.8" />
      </g>
    </g>
  );
}

function SleeveSet({ cuff = "ribbed" }: { cuff?: "ribbed" | "cloud" }) {
  return (
    <>
      <g className="pet-cos-sleeves pet-cos-sleeves--normal">
        <path d={SLEEVE_L_NORMAL} fill="none" stroke="var(--pet-cos-outfit-ink)" strokeWidth="20" strokeLinecap="round" opacity="0.42" />
        <path d={SLEEVE_R_NORMAL} fill="none" stroke="var(--pet-cos-outfit-ink)" strokeWidth="20" strokeLinecap="round" opacity="0.42" />
        <path d={SLEEVE_L_NORMAL} fill="none" stroke="var(--pet-cos-outfit)" strokeWidth="18.4" strokeLinecap="round" />
        <path d={SLEEVE_R_NORMAL} fill="none" stroke="var(--pet-cos-outfit)" strokeWidth="18.4" strokeLinecap="round" />
        <path
          className="pet-cos-detail"
          d="M 75.6 133.4 C 67 129.6 59.4 122.6 54.6 114.2"
          fill="none"
          stroke="var(--pet-cos-outfit-dark)"
          strokeWidth="0.9"
          strokeLinecap="round"
          opacity="0.5"
        />
        <path
          className="pet-cos-detail"
          d="M 127 143 C 136.4 145.6 143.4 149.6 148.2 154.6"
          fill="none"
          stroke="var(--pet-cos-outfit-dark)"
          strokeWidth="0.9"
          strokeLinecap="round"
          opacity="0.5"
        />
        <path
          className="pet-cos-detail"
          d="M 71.4 133.4 C 62 129.6 55.4 122.4 51.6 113.2"
          fill="none"
          stroke="var(--pet-cos-outfit-light)"
          strokeWidth="0.8"
          strokeLinecap="round"
          opacity="0.55"
        />
        <SleeveCuff kind={cuff} x={50} y={104} rotate={-8} scale={1.12} />
        <SleeveCuff kind={cuff} x={151.6} y={162.4} rotate={82} scale={1.04} />
      </g>
    </>
  );
}

/**
 * 被拎起时的垂手长袖。必须画在「衣身」之后：正常 SleeveSet 里的袖子在衣身之前，
 * 垂手后袖子落在身体轮廓内，会被衣身盖住，出现「长袖卫衣/睡衣却露整条手臂」。
 */
function HeldSleeves({ cuff = "ribbed" }: { cuff?: "ribbed" | "cloud" }) {
  return (
    <g className="pet-cos-sleeves pet-cos-sleeves--held">
      <path d={SLEEVE_L_HELD} fill="none" stroke="var(--pet-cos-outfit-ink)" strokeWidth="20" strokeLinecap="round" opacity="0.42" />
      <path d={SLEEVE_R_HELD} fill="none" stroke="var(--pet-cos-outfit-ink)" strokeWidth="20" strokeLinecap="round" opacity="0.42" />
      <path d={SLEEVE_L_HELD} fill="none" stroke="var(--pet-cos-outfit)" strokeWidth="18.4" strokeLinecap="round" />
      <path d={SLEEVE_R_HELD} fill="none" stroke="var(--pet-cos-outfit)" strokeWidth="18.4" strokeLinecap="round" />
      <SleeveCuff kind={cuff} x={58.4} y={163.6} rotate={98} />
      <SleeveCuff kind={cuff} x={141.6} y={163.6} rotate={82} />
    </g>
  );
}

function SailorOutfit() {
  return (
    <g className="pet-cos-outfit pet-cos-outfit--sailor">
      <path d={SAILOR_BODY} fill="var(--pet-cos-blouse)" stroke="var(--pet-cos-outfit-ink)" strokeWidth="1" />
      <path
        d="M 76 124.4 C 84 120.6 92 119.4 100 119.4 C 108 119.4 116 120.6 124 124.4 L 129 140.2 C 120 135.8 110.4 133.6 100 133.6 C 89.6 133.6 80 135.8 71 140.2 Z"
        fill="var(--pet-cos-outfit)"
        stroke="var(--pet-cos-outfit-ink)"
        strokeWidth="1.1"
        strokeLinejoin="round"
      />
      <path
        d="M 88 128.2 C 92 127.2 96 126.8 100 126.8 C 104 126.8 108 127.2 112 128.2 L 100 153.4 Z"
        fill="var(--pet-cos-outfit)"
        stroke="var(--pet-cos-outfit-ink)"
        strokeWidth="1.1"
        strokeLinejoin="round"
      />
      <path
        d="M 79 127.6 C 86 123 93 121.6 100 121.6 C 107 121.6 114 123 121 127.6"
        fill="none"
        stroke="#fdfbf1"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
      <path
        d="M 82.4 131.2 C 88 127.6 94 126.2 100 126.2 C 106 126.2 112 127.6 117.6 131.2"
        fill="none"
        stroke="#fdfbf1"
        strokeWidth="1.1"
        strokeLinecap="round"
        opacity="0.9"
      />
      <path
        d="M 89.6 129.4 L 100 152.4 L 110.4 129.4"
        fill="none"
        stroke="#fdfbf1"
        strokeWidth="1.2"
        strokeLinecap="round"
        opacity="0.92"
      />
      <path
        d="M 100 144 C 95.6 144.8 92.4 148.6 92.8 153.4 L 100 149.2 L 107.2 153.4 C 107.6 148.6 104.4 144.8 100 144 Z"
        fill="var(--pet-cos-accent)"
        stroke="var(--pet-cos-outfit-ink)"
        strokeWidth="0.8"
        strokeLinejoin="round"
      />
      <path
        d="M 96 152.4 L 91.6 165.4 L 98.2 161.6 Z"
        fill="var(--pet-cos-accent)"
        stroke="var(--pet-cos-outfit-ink)"
        strokeWidth="0.8"
        strokeLinejoin="round"
      />
      <path
        d="M 104 152.4 L 108.4 165.4 L 101.8 161.6 Z"
        fill="var(--pet-cos-accent)"
        stroke="var(--pet-cos-outfit-ink)"
        strokeWidth="0.8"
        strokeLinejoin="round"
      />
      <ellipse cx="100" cy="150.2" rx="3.1" ry="3.5" fill="var(--pet-cos-accent)" stroke="var(--pet-cos-outfit-ink)" strokeWidth="0.7" />
      <path
        d="M 52.8 120.6 C 56.4 122.4 60 122 63 118.8"
        fill="none"
        stroke="var(--pet-cos-outfit)"
        strokeWidth="3.6"
        strokeLinecap="round"
      />
      <path
        d="M 143 145.6 C 145.2 148.8 144 152.4 140.6 154.6"
        fill="none"
        stroke="var(--pet-cos-outfit)"
        strokeWidth="3.6"
        strokeLinecap="round"
      />
      <path
        className="pet-cos-detail"
        d="M 52.8 120.6 C 56.4 122.4 60 122 63 118.8"
        fill="none"
        stroke="#fdfbf1"
        strokeWidth="0.9"
        strokeLinecap="round"
      />
      <path
        d="M 74 168.8 C 84 166.8 116 166.8 126 168.8"
        fill="none"
        stroke="var(--pet-cos-outfit-ink)"
        strokeWidth="2.2"
        strokeLinecap="round"
        opacity="0.7"
      />
      <g className="pet-cos-female-only">
        <path d={FEMALE_SKIRT} fill="var(--pet-cos-outfit)" stroke="var(--pet-cos-outfit-ink)" strokeWidth="1.1" />
        <path
          d="M 58.4 198.6 C 67 201.2 82 202.2 100 202.2 C 118 202.2 133 201.2 141.6 198.6"
          fill="none"
          stroke="#fdfbf1"
          strokeWidth="2.4"
        />
        <path
          d="M 57 202.2 C 66 204.8 82 205.8 100 205.8 C 118 205.8 134 204.8 143 202.2"
          fill="none"
          stroke="#fdfbf1"
          strokeWidth="1.8"
          opacity="0.9"
        />
        <g className="pet-cos-detail" opacity="0.38">
          <path d="M 76 172.6 L 68.6 205.4" stroke="var(--pet-cos-outfit-ink)" strokeWidth="0.9" fill="none" />
          <path d="M 88 172.6 L 85 206" stroke="var(--pet-cos-outfit-ink)" strokeWidth="0.9" fill="none" />
          <path d="M 112 172.6 L 115 206" stroke="var(--pet-cos-outfit-ink)" strokeWidth="0.9" fill="none" />
          <path d="M 124 172.6 L 131.4 205.4" stroke="var(--pet-cos-outfit-ink)" strokeWidth="0.9" fill="none" />
        </g>
      </g>
      <g className="pet-cos-male-only">
        <path d={MALE_TROUSERS} fill="var(--pet-cos-outfit)" stroke="var(--pet-cos-outfit-ink)" strokeWidth="1.1" />
        <path d="M 78 172 L 76.4 216" fill="none" stroke="#fdfbf1" strokeWidth="2" />
        <path d="M 122 172 L 123.6 216" fill="none" stroke="#fdfbf1" strokeWidth="2" />
        <path
          d="M 75.2 214.6 L 94 214.6 M 106 214.6 L 124.8 214.6"
          fill="none"
          stroke="var(--pet-cos-outfit-ink)"
          strokeWidth="1.6"
          opacity="0.7"
        />
      </g>
    </g>
  );
}

function HoodieOutfit() {
  return (
    <g className="pet-cos-outfit pet-cos-outfit--hoodie">
      <SleeveSet cuff="ribbed" />

      {/* 帽子：垂下的帽兜（帽口沿领口 + 两片肩侧帽褶） */}
      <g>
        <path
          d="M 79.6 128.4 C 85.4 122.6 92.4 120.4 100 120.4 C 107.6 120.4 114.6 122.6 120.4 128.4 C 123.4 131.4 124.6 135.4 123.6 139.4 L 76.4 139.4 C 75.4 135.4 76.6 131.4 79.6 128.4 Z"
          fill="var(--pet-cos-outfit-dark)"
          stroke="var(--pet-cos-outfit-ink)"
          strokeWidth="1.1"
          strokeLinejoin="round"
        />
        <path
          d="M 82.4 127.6 C 87.4 123.6 93.2 122.2 100 122.2 C 106.8 122.2 112.6 123.6 117.6 127.6"
          fill="none"
          stroke="var(--pet-cos-outfit-light)"
          strokeWidth="1.6"
          strokeLinecap="round"
          opacity="0.85"
        />
        <path
          d="M 76 138.4 C 68 136 61.6 137.6 57.4 142.2 C 54 146 53.6 151.6 56.4 155.4 C 60.2 160.4 67.6 160 71.6 154.8 C 75 150.4 75.6 144.4 76 138.4 Z"
          fill="var(--pet-cos-outfit-dark)"
          stroke="var(--pet-cos-outfit-ink)"
          strokeWidth="1.1"
          strokeLinejoin="round"
        />
        <path
          d="M 124 138.4 C 132 136 138.4 137.6 142.6 142.2 C 146 146 146.4 151.6 143.6 155.4 C 139.8 160.4 132.4 160 128.4 154.8 C 125 150.4 124.4 144.4 124 138.4 Z"
          fill="var(--pet-cos-outfit-dark)"
          stroke="var(--pet-cos-outfit-ink)"
          strokeWidth="1.1"
          strokeLinejoin="round"
        />
        <path
          d="M 60.6 142.4 C 56.6 146.2 56.4 151 58.8 154.4 M 139.4 142.4 C 143.4 146.2 143.6 151 141.2 154.4"
          fill="none"
          stroke="var(--pet-cos-outfit-light)"
          strokeWidth="1.2"
          strokeLinecap="round"
          opacity="0.6"
        />
        <path
          d="M 68.6 141 C 65.6 144.4 65.4 148.6 67.6 151.6 M 131.4 141 C 134.4 144.4 134.6 148.6 132.4 151.6"
          fill="none"
          stroke="var(--pet-cos-outfit-ink)"
          strokeWidth="0.85"
          strokeLinecap="round"
          opacity="0.3"
        />
      </g>

      {/* 卫衣主体（吃掉原白衬衫 / 蝴蝶结） */}
      <path
        d={HOODIE_BODY}
        fill="var(--pet-cos-outfit)"
        stroke="var(--pet-cos-outfit-ink)"
        strokeWidth="1.15"
        strokeLinejoin="round"
      />
      <path
        d="M 76.6 130.6 C 73.4 136 71.6 142 71 148.4 M 123.4 130.6 C 126.6 136 128.4 142 129 148.4"
        fill="none"
        stroke="var(--pet-cos-outfit-ink)"
        strokeWidth="1.1"
        strokeLinecap="round"
        opacity="0.35"
      />
      <path
        d="M 71 135.4 C 79 131.4 89.4 130 100 130 C 110.6 130 121 131.4 129 135.4"
        fill="none"
        stroke="var(--pet-cos-outfit-ink)"
        strokeWidth="0.9"
        opacity="0.3"
      />

      {/* 侧面暗部 + 胸前亮部，撑出体积 */}
      <path
        d="M 63.4 143 C 61.8 151 61.8 161 63.4 170.6 C 64.4 176 65.2 179 66 181 C 63.4 178.6 61.4 173.6 60.4 166.6 C 59.4 158 59.8 149.6 62 143 C 62.6 141 63.2 140 64 139.2 Z"
        fill="var(--pet-cos-outfit-dark)"
        opacity="0.32"
      />
      <path
        d="M 136.6 143 C 138.2 151 138.2 161 136.6 170.6 C 135.6 176 134.8 179 134 181 C 136.6 178.6 138.6 173.6 139.6 166.6 C 140.6 158 140.2 149.6 138 143 C 137.4 141 136.8 140 136 139.2 Z"
        fill="var(--pet-cos-outfit-dark)"
        opacity="0.32"
      />
      <path
        d="M 82 134 C 88 132 94 131.4 100 131.4 C 106 131.4 112 132 118 134 C 112 136.6 106 137.6 100 137.6 C 94 137.6 88 136.6 82 134 Z"
        fill="var(--pet-cos-outfit-light)"
        opacity="0.4"
      />

      {/* 抽绳 */}
      <g className="pet-cos-detail">
        <path d="M 95.2 131.8 C 94.4 135.4 94 138.4 93.8 141.2" fill="none" stroke="var(--pet-cos-accent)" strokeWidth="1.35" strokeLinecap="round" />
        <path d="M 104.8 131.8 C 105.6 135.4 106 138.4 106.2 141.2" fill="none" stroke="var(--pet-cos-accent)" strokeWidth="1.35" strokeLinecap="round" />
        <rect x="92.6" y="140.6" width="2.3" height="4.2" rx="1.1" fill="var(--pet-cos-accent)" stroke="var(--pet-cos-outfit-ink)" strokeWidth="0.45" transform="rotate(-6 88.6 145)" />
        <rect x="105" y="140.6" width="2.3" height="4.2" rx="1.1" fill="var(--pet-cos-accent)" stroke="var(--pet-cos-outfit-ink)" strokeWidth="0.45" transform="rotate(6 111.4 145)" />
      </g>

      {/* 腹部大口袋（插袋） */}
      <path
        d="M 75.4 156.8 C 75.4 154.6 76.8 153.6 78.8 153.6 L 121.2 153.6 C 123.2 153.6 124.6 154.6 124.6 156.8 L 123.2 176.6 C 114.6 178.8 85.4 178.8 76.8 176.6 Z"
        fill="var(--pet-cos-outfit-dark)"
        fillOpacity="0.45"
        stroke="var(--pet-cos-outfit-ink)"
        strokeWidth="1.15"
        strokeLinejoin="round"
      />
      <path
        d="M 77.6 155 C 85 152.4 115 152.4 122.4 155"
        fill="none"
        stroke="var(--pet-cos-outfit-ink)"
        strokeWidth="4"
        strokeLinecap="round"
        opacity="0.45"
      />
      <path
        d="M 79.4 154.6 C 86 152.8 114 152.8 120.6 154.6"
        fill="none"
        stroke="var(--pet-cos-outfit-light)"
        strokeWidth="1.1"
        strokeLinecap="round"
        opacity="0.8"
      />
      <path
        d="M 82 158 C 85 163 84.6 169 82.2 174.2"
        fill="none"
        stroke="var(--pet-cos-outfit-ink)"
        strokeWidth="1.3"
        strokeLinecap="round"
        opacity="0.55"
      />
      <path
        d="M 118 158 C 115 163 115.4 169 117.8 174.2"
        fill="none"
        stroke="var(--pet-cos-outfit-ink)"
        strokeWidth="1.3"
        strokeLinecap="round"
        opacity="0.55"
      />
      <path
        d="M 84 174.8 C 90 176.8 110 176.8 116 174.8"
        fill="none"
        stroke="var(--pet-cos-outfit-accent, var(--pet-cos-accent))"
        strokeWidth="1"
        strokeLinecap="round"
        opacity="0.7"
      />
      <g className="pet-cos-detail" fill="none" stroke="var(--pet-cos-accent)" strokeWidth="1" opacity="0.8">
        <circle cx="76.2" cy="147.4" r="2.6" />
        <circle cx="81.4" cy="145.6" r="1.7" />
        <circle cx="72.6" cy="144" r="1.2" />
      </g>

      {/* 下摆罗纹收口 */}
      <path
        d="M 63.4 176.8 C 75 179.8 87.4 181 100 181 C 112.6 181 125 179.8 136.6 176.8 L 136.4 182 C 125 185.2 112.6 186.4 100 186.4 C 87.4 186.4 75 185.2 63.6 182 Z"
        fill="var(--pet-cos-outfit-dark)"
        fillOpacity="0.85"
        stroke="var(--pet-cos-outfit-ink)"
        strokeWidth="1"
        strokeLinejoin="round"
      />
      <path
        d="M 65.4 177.6 C 76.6 180.4 88.6 181.4 100 181.4 C 111.4 181.4 123.4 180.4 134.6 177.6"
        fill="none"
        stroke="var(--pet-cos-accent)"
        strokeWidth="1.1"
        opacity="0.8"
      />
      <path
        d="M 64 184.8 C 76 187.6 88 188.6 100 188.6 C 112 188.6 124 187.6 136 184.8"
        fill="none"
        stroke="var(--pet-cos-accent)"
        strokeWidth="0.9"
        opacity="0.55"
      />
      <g className="pet-cos-detail" stroke="var(--pet-cos-outfit-ink)" strokeWidth="0.7" opacity="0.4">
        <path d="M 69 179 L 69.4 185 M 76 180 L 76.2 185.4 M 83 180.8 L 83.2 185.8 M 90 181.2 L 90 186 M 100 181.4 L 100 186 M 110 181.2 L 110 186 M 117 180.8 L 116.8 185.8 M 124 180 L 123.8 185.4 M 131 179 L 130.6 185" />
      </g>
      <path
        d="M 64 181 C 70 183 80 184 90 184.4 M 136 181 C 130 183 120 184 110 184.4"
        fill="none"
        stroke="var(--pet-cos-outfit-dark)"
        strokeWidth="0.9"
        opacity="0.6"
      />

      {/* 垂手时长袖必须盖在衣身之后，否则会被衣身吃掉 */}
      <HeldSleeves cuff="ribbed" />

      {/* 背带：让奶油块读成背带裙而不是围兜 */}
      <path d="M 84.4 125 C 82.6 132 82.8 138.4 85 144" fill="none" stroke="var(--pet-cos-outfit-ink)" strokeWidth="3.2" strokeLinecap="round" />
      <path d="M 84.4 125 C 82.6 132 82.8 138.4 85 144" fill="none" stroke="var(--pet-cos-outfit)" strokeWidth="2" strokeLinecap="round" />
      <path d="M 115.6 125 C 117.4 132 117.2 138.4 115 144" fill="none" stroke="var(--pet-cos-outfit-ink)" strokeWidth="3.2" strokeLinecap="round" />
      <path d="M 115.6 125 C 117.4 132 117.2 138.4 115 144" fill="none" stroke="var(--pet-cos-outfit)" strokeWidth="2" strokeLinecap="round" />
      <circle cx="85" cy="144" r="1.5" fill="var(--pet-cos-accent)" stroke="var(--pet-cos-outfit-ink)" strokeWidth="0.45" />
      <circle cx="115" cy="144" r="1.5" fill="var(--pet-cos-accent)" stroke="var(--pet-cos-outfit-ink)" strokeWidth="0.45" />
      <path d="M 72 139 C 81 134.6 90 132.2 100 132.2 C 110 132.2 119 134.6 128 139" fill="none" stroke="var(--pet-cos-outfit-ink)" strokeWidth="1.1" strokeLinecap="round" opacity="0.6" />
    </g>
  );
}

function StardressOutfit() {
  return (
    <g className="pet-cos-outfit pet-cos-outfit--stardress">
      <g className="pet-cos-female-only">
        <path
          d="M 70 168 C 61.6 182 53.8 198 45.6 214.6 C 61 218.4 80 220 100 220 C 120 220 139 218.4 154.4 214.6 C 146.2 198 138.4 182 130 168 Z"
          fill="var(--pet-cos-outfit)"
          stroke="var(--pet-cos-outfit-ink)"
          strokeWidth="1.1"
          strokeLinejoin="round"
        />
        <path
          d="M 68.4 174 C 60.6 188 54 201.4 48.4 211 C 60 214 78 215.2 100 215.2 C 122 215.2 140 214 151.6 211 C 146 201.4 139.4 188 131.6 174 C 121 181 79 181 68.4 174 Z"
          fill="var(--pet-cos-outfit-light)"
          fillOpacity="0.2"
        />
        <path
          d="M 70 168 C 61.4 183 54.6 198.4 47.4 214.4 C 54 216.2 66 217.4 78 217.8 C 74 206 76 186 84 169 Z"
          fill="var(--pet-cos-outfit-deep)"
          opacity="0.22"
        />
        <path
          d="M 130 168 C 138.6 183 145.4 198.4 152.6 214.4 C 146 216.2 134 217.4 122 217.8 C 126 206 124 186 116 169 Z"
          fill="var(--pet-cos-outfit-deep)"
          opacity="0.22"
        />
        <path
          d="M 47.4 213 C 62 216.4 80 217.8 100 217.8 C 120 217.8 138 216.4 152.6 213"
          fill="none"
          stroke="var(--pet-cos-accent)"
          strokeWidth="1.4"
          opacity="0.85"
        />
        <path
          className="pet-cos-detail"
          d="M 51 210.8 C 55.4 209 58.6 210 61 212.4 M 67 214.4 C 71 212.4 74.4 213.4 77 215.8 M 84 215.8 C 88 214 91 214.8 94 216.8 M 106 216.8 C 109 214.8 112 214 116 215.8 M 123 215.8 C 125.6 213.4 129 212.4 133 214.4 M 139 212.4 C 141.4 210 144.6 209 149 210.8"
          fill="none"
          stroke="#fff4d2"
          strokeWidth="0.9"
          strokeLinecap="round"
          opacity="0.7"
        />
        <g className="pet-cos-detail" fill="var(--pet-cos-accent)" opacity="0.85">
          <circle cx="73" cy="185" r="0.9" />
          <circle cx="128" cy="183" r="0.9" />
          <circle cx="65" cy="197" r="1.1" />
          <circle cx="135" cy="199" r="1" />
        </g>
        <g className="pet-cos-detail">
          <FourPointStar x={76} y={190} scale={0.7} fill="var(--pet-cos-accent)" opacity={0.95} />
          <FourPointStar x={91} y={201} scale={0.48} fill="var(--pet-cos-accent)" opacity={0.85} />
          <FourPointStar x={112} y={194} scale={0.6} fill="var(--pet-cos-accent)" opacity={0.9} />
          <FourPointStar x={126} y={207} scale={0.42} fill="var(--pet-cos-accent)" opacity={0.8} />
          <FourPointStar x={101} y={211} scale={0.5} fill="var(--pet-cos-accent)" opacity={0.75} />
          <FourPointStar x={137} y={199} scale={0.38} fill="var(--pet-cos-accent)" opacity={0.7} />
          <circle cx="83" cy="198" r="1.1" fill="#fff6d6" opacity="0.9" />
          <circle cx="120" cy="189" r="1" fill="#fff6d6" opacity="0.85" />
          <circle cx="107" cy="205" r="0.9" fill="#fff6d6" opacity="0.75" />
        </g>
        <path
          d="M 72 126.8 C 78 123.2 85 121.4 92 120.8"
          fill="none"
          stroke="var(--pet-cos-accent)"
          strokeWidth="1.3"
          strokeLinecap="round"
          opacity="0.9"
        />
        <path
          d="M 128 126.8 C 122 123.2 115 121.4 108 120.8"
          fill="none"
          stroke="var(--pet-cos-accent)"
          strokeWidth="1.3"
          strokeLinecap="round"
          opacity="0.9"
        />
      </g>
      <g className="pet-cos-male-only">
        <path d={MALE_TROUSERS} fill="var(--pet-cos-outfit-dark)" stroke="var(--pet-cos-outfit-ink)" strokeWidth="1.1" />
        <path d="M 76.6 172 C 75 188 75.4 204 77.2 217" fill="none" stroke="var(--pet-cos-accent)" strokeWidth="1.5" opacity="0.9" />
        <path d="M 123.4 172 C 125 188 124.6 204 122.8 217" fill="none" stroke="var(--pet-cos-accent)" strokeWidth="1.5" opacity="0.9" />
        <g className="pet-cos-detail">
          <FourPointStar x={82} y={188} scale={0.44} fill="var(--pet-cos-accent)" />
          <FourPointStar x={118} y={196} scale={0.4} fill="var(--pet-cos-accent)" />
          <FourPointStar x={87} y={208} scale={0.32} fill="var(--pet-cos-accent)" />
        </g>
        <path
          d="M 70 168 L 100 168 L 100 189 C 89 193 78 194 66 191 Z"
          fill="var(--pet-cos-outfit)"
          stroke="var(--pet-cos-outfit-ink)"
          strokeWidth="1"
          strokeLinejoin="round"
        />
        <path
          d="M 130 168 L 100 168 L 100 189 C 111 193 122 194 134 191 Z"
          fill="var(--pet-cos-outfit)"
          stroke="var(--pet-cos-outfit-ink)"
          strokeWidth="1"
          strokeLinejoin="round"
        />
        <path d="M 66 191 C 78 194 89 193 100 189 M 134 191 C 122 194 111 193 100 189" fill="none" stroke="var(--pet-cos-accent)" strokeWidth="1.1" opacity="0.85" />
        <path
          d="M 74 126.4 C 80 122.6 87 120.8 94 120.2 M 126 126.4 C 120 122.6 113 120.8 106 120.2"
          fill="none"
          stroke="var(--pet-cos-accent)"
          strokeWidth="1.3"
          strokeLinecap="round"
          opacity="0.9"
        />
        <FourPointStar x={84} y={125.4} scale={0.4} fill="var(--pet-cos-accent)" />
        <FourPointStar x={116} y={125.4} scale={0.4} fill="var(--pet-cos-accent)" />
      </g>
      <path
        d="M 100 132 C 92 132 85 128.6 82 124.4 C 74.6 127.6 69.2 133.4 67.6 140.6 C 66.2 149.4 68 160.6 70.4 171 L 129.6 171 C 132 160.6 133.8 149.4 132.4 140.6 C 130.8 133.4 125.4 127.6 118 124.4 C 115 128.6 108 132 100 132 Z"
        fill="var(--pet-cos-outfit-dark)"
        stroke="var(--pet-cos-outfit-ink)"
        strokeWidth="1.1"
      />
      <path
        d="M 72 126.4 C 80 121.6 90 119.6 100 119.6 C 110 119.6 120 121.6 128 126.4 C 132.4 135.4 132.6 144.6 129.6 151.6 C 124 147.4 117.6 144.6 111 143.4 C 103.6 142 96.4 142 89 143.4 C 82.4 144.6 76 147.4 70.4 151.6 C 67.4 144.6 67.6 135.4 72 126.4 Z"
        fill="var(--pet-cos-outfit)"
        fillOpacity="0.94"
        stroke="var(--pet-cos-accent)"
        strokeWidth="1.1"
        strokeLinejoin="round"
      />
      <path
        d="M 87 134.4 C 91 138.6 95.2 140.4 100 140.4 C 104.8 140.4 109 138.6 113 134.4 C 111 139 108 142 104 144 C 101 145.4 99 145.4 96 144 C 92 142 89 139 87 134.4 Z"
        fill="var(--pet-cos-outfit-light)"
        fillOpacity="0.16"
        stroke="var(--pet-cos-accent)"
        strokeWidth="0.7"
        opacity="0.9"
      />
      <path
        d="M 74 128 C 82 124 91 122.2 100 122.2 C 109 122.2 118 124 126 128"
        fill="none"
        stroke="var(--pet-cos-accent)"
        strokeWidth="1.2"
        strokeLinecap="round"
        opacity="0.85"
      />
      <path
        d="M 72.4 128 C 80 123.6 89.4 121.8 100 121.8 C 110.6 121.8 120 123.6 127.6 128"
        fill="none"
        stroke="var(--pet-cos-accent)"
        strokeWidth="0.9"
        opacity="0.8"
      />
      <path
        d="M 70.8 148.4 C 77 145.2 83.4 143.2 89.8 142.4 C 96.4 141.6 103.6 141.6 110.2 142.4 C 116.6 143.2 123 145.2 129.2 148.4"
        fill="none"
        stroke="#fff4d2"
        strokeWidth="0.9"
        opacity="0.75"
      />
      <path
        d="M 100 158 C 96.6 158.2 94.2 160.6 94 163.6 L 100 160.4 L 106 163.6 C 105.8 160.6 103.4 158.2 100 158 Z"
        fill="var(--pet-cos-accent)"
        stroke="var(--pet-cos-outfit-ink)"
        strokeWidth="0.7"
      />
      <path
        d="M 73 168.6 C 84 166.4 116 166.4 127 168.6"
        fill="none"
        stroke="var(--pet-cos-accent)"
        strokeWidth="2.1"
        strokeLinecap="round"
      />
      <path
        d="M 100 167 C 95.6 164 90.8 163.6 88.6 166.4 C 86.6 169 91.2 172 100 171 Z"
        fill="var(--pet-cos-accent)"
        stroke="var(--pet-cos-outfit-ink)"
        strokeWidth="0.55"
      />
      <path
        d="M 100 167 C 104.4 164 109.2 163.6 111.4 166.4 C 113.4 169 108.8 172 100 171 Z"
        fill="var(--pet-cos-accent)"
        stroke="var(--pet-cos-outfit-ink)"
        strokeWidth="0.55"
      />
      <path d="M 97.6 170.4 L 94.2 177.8 L 99.2 175.2 Z" fill="var(--pet-cos-accent)" stroke="var(--pet-cos-outfit-ink)" strokeWidth="0.45" />
      <path d="M 102.4 170.4 L 105.8 177.8 L 100.8 175.2 Z" fill="var(--pet-cos-accent)" stroke="var(--pet-cos-outfit-ink)" strokeWidth="0.45" />
      <circle cx="100" cy="167.8" r="2.4" fill="var(--pet-cos-accent-soft)" stroke="var(--pet-cos-outfit-ink)" strokeWidth="0.5" />
    </g>
  );
}

const PAJAMA_LAPEL_L =
  "M 87.8 121.4 C 79 123.4 72.4 128.6 69.6 135.6 C 67.8 140.6 68.6 145.4 71.8 148.6 L 82.4 140.4 C 80.4 137.2 81 133.4 83.6 130.8 C 87 127.4 91.2 125.6 94.4 125.2 Z";
const PAJAMA_LAPEL_R =
  "M 112.2 121.4 C 121 123.4 127.6 128.6 130.4 135.6 C 132.2 140.6 131.4 145.4 128.2 148.6 L 117.6 140.4 C 119.6 137.2 119 133.4 116.4 130.8 C 113 127.4 108.8 125.6 105.6 125.2 Z";
const PAJAMA_CLOUD_HEM_F =
  "M 55.4 203.4 C 57.4 199 62.4 198.6 64.8 202.4 C 67.4 198.2 72.6 198.2 75.2 202.4 C 77.8 198.2 83 198.2 85.6 202.4 C 88.2 198.2 93.4 198.2 96 202.4 C 98.6 198.2 103.8 198.2 106.4 202.4 C 109 198.2 114.2 198.2 116.8 202.4 C 119.4 198.2 124.6 198.2 127.2 202.4 C 129.8 198.2 135 198.2 137.6 202.4 C 140 198.6 145 199 147 203.4 L 144.8 204.8 C 135.2 207.4 119 208.4 100 208.4 C 81 208.4 64.8 207.4 55.2 204.8 Z";
const PAJAMA_CLOUD_HEM_M =
  "M 59 180.4 C 61 176.2 66 175.8 68.4 179.6 C 71 175.4 76.2 175.4 78.8 179.6 C 81.4 175.4 86.6 175.4 89.2 179.6 C 91.8 175.4 97 175.4 99.6 179.6 C 102.2 175.4 107.4 175.4 110 179.6 C 112.6 175.4 117.8 175.4 120.4 179.6 C 123 175.4 128.2 175.4 130.8 179.6 C 133.2 175.8 138.2 176.2 140.2 180.4 L 140 183 C 130.6 186 116 187 100 187 C 84 187 69.4 186 60 183 Z";

function PajamaButtons({ top, gap = 10 }: { top: number; gap?: number }) {
  return (
    <g>
      {[0, 1, 2, 3].map((index) => (
        <g key={index}>
          <circle
            cx="100"
            cy={top + index * gap}
            r="1.8"
            fill="var(--pet-cos-accent)"
            stroke="var(--pet-cos-outfit-ink)"
            strokeWidth="0.45"
          />
          <circle cx="99.2" cy={top - 0.5 + index * gap} r="0.6" fill="#ffffff" opacity="0.85" />
        </g>
      ))}
    </g>
  );
}

function PajamaOutfit() {
  return (
    <g className="pet-cos-outfit pet-cos-outfit--pajama">
      <SleeveSet cuff="cloud" />

      {/* 女版：睡袍式长睡衣（吃掉百褶裙） */}
      <g className="pet-cos-female-only">
        <path
          d={PAJAMA_GOWN}
          fill="var(--pet-cos-outfit)"
          stroke="var(--pet-cos-outfit-ink)"
          strokeWidth="1.15"
          strokeLinejoin="round"
        />
        <path
          d="M 61 145 C 59 155 58 168 57.6 184 C 58.4 192 58 199 57.6 203.6 C 55.4 202.4 55 190 55.2 178 C 55.4 165 56.6 153 59.4 145 Z"
          fill="var(--pet-cos-outfit-dark)"
          opacity="0.2"
        />
        <path
          d="M 139 145 C 141 155 142 168 142.4 184 C 141.6 192 142 199 142.4 203.6 C 144.6 202.4 145 190 144.8 178 C 144.6 165 143.4 153 140.6 145 Z"
          fill="var(--pet-cos-outfit-dark)"
          opacity="0.2"
        />
        {/* 云朵包边下摆 */}
        <path d={PAJAMA_CLOUD_HEM_F} fill="#eef9ff" stroke="var(--pet-cos-accent)" strokeWidth="1.25" strokeLinejoin="round" />
        <path
          d="M 60 202 C 70 204.6 84 205.6 100 205.6 C 116 205.6 130 204.6 140 202"
          fill="none"
          stroke="#ffffff"
          strokeWidth="1.2"
          opacity="0.9"
        />
        <g className="pet-cos-detail" fill="#f7fcff" stroke="var(--pet-cos-accent)" strokeWidth="0.85">
          <path d={CLOUD} transform="translate(78 196.4) scale(0.42)" />
          <path d={CLOUD} transform="translate(122 197.6) scale(0.36)" />
        </g>
      </g>

      <g className="pet-cos-male-only">
        {/* 睡裤（先画，上衣与云朵下摆压在上面） */}
        <path
          d={PAJAMA_MALE_PANTS}
          fill="var(--pet-cos-outfit)"
          stroke="var(--pet-cos-outfit-ink)"
          strokeWidth="1.15"
          strokeLinejoin="round"
        />
        <path
          d="M 74 180 C 73.6 192 73.2 205 73 216 M 126 180 C 126.4 192 126.8 205 127 216"
          fill="none"
          stroke="var(--pet-cos-outfit-dark)"
          strokeWidth="0.9"
          opacity="0.4"
        />
        <path
          d="M 100 193.6 C 96.4 199 94.2 208.6 93.4 219.4 M 100 193.6 C 103.6 199 105.8 208.6 106.6 219.4"
          fill="none"
          stroke="var(--pet-cos-outfit-ink)"
          strokeWidth="1.05"
          opacity="0.5"
        />
        <path
          d="M 71.4 216.4 C 73 212.6 77 212 79.6 214.8 C 81.8 211.6 86 211.6 88.2 214.8 C 90.4 211.8 92.6 212.6 93.2 215.6 L 93.2 219.6 L 71.2 219.6 Z"
          fill="#eef9ff"
          stroke="var(--pet-cos-accent)"
          strokeWidth="1.15"
          strokeLinejoin="round"
        />
        <path
          d="M 106.8 215.6 C 107.4 212.6 109.6 211.8 111.8 214.8 C 114 211.6 118.2 211.6 120.4 214.8 C 123 212 127 212.6 128.6 216.4 L 128.8 219.6 L 106.8 219.6 Z"
          fill="#eef9ff"
          stroke="var(--pet-cos-accent)"
          strokeWidth="1.15"
          strokeLinejoin="round"
        />
      </g>
      {/* 男版：睡衣上衣（下摆云朵包边） */}
      <g className="pet-cos-male-only">
        <path
          d={PAJAMA_TOP}
          fill="var(--pet-cos-outfit)"
          stroke="var(--pet-cos-outfit-ink)"
          strokeWidth="1.15"
          strokeLinejoin="round"
        />
        <path
          d="M 61.4 142 C 59.4 152 58.6 164 58.8 178 C 59 182 59.4 185 60 187 C 58.2 184.4 58 176 58.4 166 C 58.8 154 60 146 61.4 142 Z"
          fill="var(--pet-cos-outfit-dark)"
          opacity="0.2"
        />
        <path
          d="M 138.6 142 C 140.6 152 141.4 164 141.2 178 C 141 182 140.6 185 140 187 C 141.8 184.4 142 176 141.6 166 C 141.2 154 140 146 138.6 142 Z"
          fill="var(--pet-cos-outfit-dark)"
          opacity="0.2"
        />
        <path d={PAJAMA_CLOUD_HEM_M} fill="#eef9ff" stroke="var(--pet-cos-accent)" strokeWidth="1.25" strokeLinejoin="round" />
        <path
          d="M 62 180 C 72 182.6 86 183.6 100 183.6 C 114 183.6 128 182.6 138 180"
          fill="none"
          stroke="#ffffff"
          strokeWidth="1.2"
          opacity="0.9"
        />
      </g>

      {/* 内搭小圆领（V 口里） */}
      <path
        d="M 87.4 122.4 C 90.4 128.4 95.2 132.4 100 134.2 C 104.8 132.4 109.6 128.4 112.6 122.4 C 108.4 120.8 103.6 120 100 120 C 96.4 120 91.6 120.8 87.4 122.4 Z"
        fill="#f4fbff"
        stroke="var(--pet-cos-accent)"
        strokeWidth="0.9"
      />
      <path
        d="M 88.8 123.4 C 91.6 128.6 95.6 132 100 133.6 C 104.4 132 108.4 128.6 111.2 123.4"
        fill="none"
        stroke="#ffffff"
        strokeWidth="1"
        opacity="0.9"
      />

      {/* 睡衣翻领（女版云朵领边） */}
      <path d={PAJAMA_LAPEL_L} fill="#fffdf7" stroke="var(--pet-cos-accent)" strokeWidth="1.2" strokeLinejoin="round" />
      <path d={PAJAMA_LAPEL_R} fill="#fffdf7" stroke="var(--pet-cos-accent)" strokeWidth="1.2" strokeLinejoin="round" />
      <path
        d="M 86.2 124.2 C 80 126.8 75.6 131.4 73.6 137 C 72.2 140.8 72.4 144 74.4 146.6"
        fill="none"
        stroke="var(--pet-cos-accent)"
        strokeWidth="0.8"
        opacity="0.75"
      />
      <path
        d="M 113.8 124.2 C 120 126.8 124.4 131.4 126.4 137 C 127.8 140.8 127.6 144 125.6 146.6"
        fill="none"
        stroke="var(--pet-cos-accent)"
        strokeWidth="0.8"
        opacity="0.75"
      />
      <g className="pet-cos-female-only pet-cos-detail" fill="#f2fbff" stroke="var(--pet-cos-accent)" strokeWidth="1">
        <circle cx="73.4" cy="134.4" r="2.7" />
        <circle cx="70.6" cy="140.6" r="2.4" />
        <circle cx="72.2" cy="147.2" r="2.1" />
        <circle cx="126.6" cy="134.4" r="2.7" />
        <circle cx="129.4" cy="140.6" r="2.4" />
        <circle cx="127.8" cy="147.2" r="2.1" />
      </g>

      {/* 门襟 + 纽扣（女版长睡衣到裙摆，男版只到上衣下摆） */}
      <g className="pet-cos-female-only">
        <path
          d="M 96.4 141.6 L 103.6 141.6 L 104.4 202.4 L 95.6 202.4 Z"
          fill="var(--pet-cos-outfit-light)"
          stroke="var(--pet-cos-accent)"
          strokeWidth="0.95"
          strokeLinejoin="round"
        />
      </g>
      <g className="pet-cos-male-only">
        <path
          d="M 96.4 141.6 L 103.6 141.6 L 104 183 L 96 183 Z"
          fill="var(--pet-cos-outfit-light)"
          stroke="var(--pet-cos-accent)"
          strokeWidth="0.95"
          strokeLinejoin="round"
        />
      </g>
      <path
        d="M 96.4 141.6 L 96 182 M 103.6 141.6 L 104 182"
        fill="none"
        stroke="var(--pet-cos-outfit-ink)"
        strokeWidth="0.6"
        opacity="0.35"
      />
      <PajamaButtons top={150} gap={10} />
      <path
        d="M 97.4 143 L 97 181"
        fill="none"
        stroke="#ffffff"
        strokeWidth="0.9"
        opacity="0.7"
      />
      <HeldSleeves cuff="cloud" />
    </g>
  );
}

function OutfitLayer({ look }: { look: PetLook }) {
  const outfit = slotId(look, "outfit");
  let body: ReactNode = null;
  switch (outfit) {
    case "outfit-sailor":
      body = <SailorOutfit />;
      break;
    case "outfit-hoodie":
      body = <HoodieOutfit />;
      break;
    case "outfit-stardress":
      body = <StardressOutfit />;
      break;
    case "outfit-pajama":
      body = <PajamaOutfit />;
      break;
    default:
      // 校园制服：本体就是默认服装，只在自定义主色时由 CSS 变量换色。
      body = null;
  }
  return body ? <g data-cosmetic="outfit">{body}</g> : null;
}

/* ------------------------------------------------------------------
   头饰
   ------------------------------------------------------------------ */
function BowHeadwear() {
  return (
    <g className="pet-cos-headwear pet-cos-headwear--bow" transform="translate(124 37) rotate(-11)">
      <path
        d="M -2 0 C -9 -8.4 -18.6 -9.8 -20.6 -3.4 C -22.4 2.8 -12.6 8 -2 4.2 Z"
        fill="#4f7fd0"
        stroke="#2f5fae"
        strokeWidth="1"
        strokeLinejoin="round"
      />
      <path
        d="M 2 0 C 9 -8.4 18.6 -9.8 20.6 -3.4 C 22.4 2.8 12.6 8 2 4.2 Z"
        fill="#5b8bdc"
        stroke="#2f5fae"
        strokeWidth="1"
        strokeLinejoin="round"
      />
      <path
        d="M -1.6 3.2 C -5.6 6.4 -8.2 12.6 -8.8 17.6 L -3.2 14.4 C -1.6 10.4 -0.6 6.4 0 4.2 Z"
        fill="#3f6fbe"
        stroke="#2f5fae"
        strokeWidth="0.8"
      />
      <path
        d="M 1.6 3.2 C 5.6 6.4 8.2 12.6 8.8 17.6 L 3.2 14.4 C 1.6 10.4 0.6 6.4 0 4.2 Z"
        fill="#3f6fbe"
        stroke="#2f5fae"
        strokeWidth="0.8"
      />
      <ellipse cx="0" cy="1.4" rx="4" ry="4.6" fill="#2f5fae" stroke="#244a8a" strokeWidth="0.8" />
      <path d="M -12.6 -4.4 C -9 -6.6 -5.4 -6.8 -2.6 -5" fill="none" stroke="#dcecff" strokeWidth="1.3" strokeLinecap="round" opacity="0.8" />
      <path d="M 12.6 -4.4 C 9 -6.6 5.4 -6.8 2.6 -5" fill="none" stroke="#dcecff" strokeWidth="1.3" strokeLinecap="round" opacity="0.8" />
      <ellipse cx="-1.2" cy="-0.4" rx="1.1" ry="1.6" fill="#dcecff" opacity="0.8" />
    </g>
  );
}

function CatEarSide() {
  return (
    <g>
      <path
        d="M 70 45 C 67 33 70.4 19 78.4 10.4 C 85.6 20 89.4 32 90 44 Z"
        fill="var(--pet-hair-light)"
        stroke="var(--pet-hair-line)"
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
      <path
        d="M 76.2 38 C 74.6 30.4 76.4 23 79.6 17.6 C 83 24 85 31 85.2 37.6 Z"
        fill="#f2b4c4"
        stroke="var(--pet-hair-line)"
        strokeWidth="0.6"
        opacity="0.92"
      />
      <path
        d="M 73 12.6 C 75.6 11.2 78.4 11.4 80.4 13.2"
        fill="none"
        stroke="var(--pet-hair-hi)"
        strokeWidth="1.3"
        strokeLinecap="round"
        opacity="0.7"
      />
    </g>
  );
}

function CatEars() {
  return (
    <g className="pet-cos-headwear pet-cos-headwear--cat-ears">
      <CatEarSide />
      <g transform="translate(200 0) scale(-1 1)">
        <CatEarSide />
      </g>
      <path
        d="M 82 42 C 86 39 93 38.6 98 40.4 M 118 42 C 114 39 107 38.6 102 40.4"
        fill="none"
        stroke="var(--pet-hair-line)"
        strokeWidth="0.9"
        opacity="0.5"
      />
    </g>
  );
}

function BunnyEarSide() {
  return (
    <g>
      <path
        d="M 79 41 C 72.6 30 69.4 16 72.4 5.6 C 75.4 -2.4 84.6 -0.4 87.2 11 C 89.6 22 88.6 33 86 41 Z"
        fill="var(--pet-hair-light)"
        stroke="var(--pet-hair-line)"
        strokeWidth="1.1"
        strokeLinejoin="round"
      />
      <path
        d="M 80.4 36.4 C 76.4 27 74.4 16.4 76.4 8.8 C 78.2 3 83 3.4 84.8 11.4 C 86.4 19.4 86 29 84.4 36.4 Z"
        fill="#f4bfd0"
        opacity="0.9"
      />
      <path
        d="M 78.2 14.4 C 79.2 9.4 81.6 6.6 84 7.2"
        fill="none"
        stroke="#fff3f7"
        strokeWidth="1.1"
        strokeLinecap="round"
        opacity="0.75"
      />
    </g>
  );
}

function BunnyEars() {
  return (
    <g className="pet-cos-headwear pet-cos-headwear--bunny-ears">
      <BunnyEarSide />
      <g transform="translate(200 0) scale(-1 1)">
        <BunnyEarSide />
      </g>
      <path
        d="M 81 40 C 86 37.6 92 37 97 38.4 M 119 40 C 114 37.6 108 37 103 38.4"
        fill="none"
        stroke="var(--pet-hair-line)"
        strokeWidth="0.9"
        opacity="0.45"
      />
    </g>
  );
}

const CROWN_FLOWERS = [
  { x: 57.6, y: 54.4, scale: 1.0, color: "#f4a8bb", rotate: 12 },
  { x: 68.4, y: 46.4, scale: 0.88, color: "#fff1d8", rotate: -8 },
  { x: 79.6, y: 41.2, scale: 1.05, color: "#e7b7d4", rotate: 22 },
  { x: 90.2, y: 38.4, scale: 0.82, color: "#fff1d8", rotate: 6 },
  { x: 100.4, y: 37.6, scale: 1.12, color: "#f4a8bb", rotate: 0 },
  { x: 110.6, y: 38.4, scale: 0.82, color: "#fff1d8", rotate: -6 },
  { x: 121.2, y: 41.2, scale: 1.05, color: "#e7b7d4", rotate: -22 },
  { x: 132.4, y: 46.4, scale: 0.88, color: "#fff1d8", rotate: 8 },
  { x: 143.2, y: 54.4, scale: 1.0, color: "#f4a8bb", rotate: -12 },
];

function FlowerCrown() {
  return (
    <g className="pet-cos-headwear pet-cos-headwear--flower-crown">
      <path
        d="M 56 57 C 64 43.6 81 34.4 100 33.4 C 119 34.4 136 43.6 144 57"
        fill="none"
        stroke="#6e9c6a"
        strokeWidth="2.3"
        strokeLinecap="round"
        opacity="0.92"
      />
      {CROWN_FLOWERS.map((flower, index) => (
        <g key={index} transform={`translate(${flower.x} ${flower.y}) rotate(${flower.rotate}) scale(${flower.scale})`}>
          {[0, 72, 144, 216, 288].map((angle) => (
            <ellipse
              key={angle}
              cx="0"
              cy="-4.6"
              rx="2.8"
              ry="3.9"
              fill={flower.color}
              stroke="#c98aa8"
              strokeWidth="0.5"
              transform={`rotate(${angle})`}
              opacity="0.96"
            />
          ))}
          <circle cx="0" cy="0" r="2" fill="#f6cf6a" stroke="#c99a32" strokeWidth="0.5" />
          <circle cx="-0.7" cy="-0.7" r="0.7" fill="#fff6d6" opacity="0.9" />
        </g>
      ))}
      <g fill="#78a86f" stroke="#4f7b4c" strokeWidth="0.5">
        <ellipse cx="63" cy="50" rx="4.6" ry="1.9" transform="rotate(-34 63 50)" />
        <ellipse cx="137" cy="50" rx="4.6" ry="1.9" transform="rotate(34 137 50)" />
        <ellipse cx="72" cy="43" rx="3.4" ry="1.5" transform="rotate(-20 72 43)" />
        <ellipse cx="128" cy="43" rx="3.4" ry="1.5" transform="rotate(20 128 43)" />
        <ellipse cx="100" cy="32.4" rx="3.8" ry="1.6" transform="rotate(-6 100 32.4)" />
        <ellipse cx="88" cy="39.6" rx="2.8" ry="1.3" transform="rotate(-26 88 39.6)" />
        <ellipse cx="112" cy="39.6" rx="2.8" ry="1.3" transform="rotate(26 112 39.6)" />
      </g>
      <g className="pet-cos-detail" fill="#f9dfe8" stroke="#d79bb4" strokeWidth="0.5">
        <circle cx="94.6" cy="49.4" r="2.4" />
        <circle cx="105.4" cy="49.4" r="2.4" />
        <circle cx="100" cy="49.8" r="2" />
      </g>
      <g className="pet-cos-detail" fill="#ffffff" opacity="0.85">
        <circle cx="83.4" cy="40.6" r="0.8" />
        <circle cx="117" cy="40.6" r="0.8" />
        <circle cx="63.8" cy="49.8" r="0.7" />
        <circle cx="136.2" cy="49.8" r="0.7" />
        <circle cx="100" cy="35.4" r="0.8" />
      </g>
    </g>
  );
}

function Crown({ gid }: { gid: (name: string) => string }) {
  return (
    <g className="pet-cos-headwear pet-cos-headwear--crown">
      <path
        d="M 78.2 39.4 L 80 15.6 L 90.2 25.4 L 100 7.4 L 109.8 25.4 L 120 15.6 L 121.8 39.4 Z"
        fill={`url(#${gid("gold")})`}
        stroke="#a97822"
        strokeWidth="1.35"
        strokeLinejoin="round"
      />
      <path
        d="M 78.2 39.4 C 88 42 112 42 121.8 39.4 L 122.1 45.6 C 112 48.6 88 48.6 77.9 45.6 Z"
        fill={`url(#${gid("gold")})`}
        stroke="#a97822"
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
      <path
        d="M 81.6 38.6 C 90 40.8 110 40.8 118.4 38.6"
        fill="none"
        stroke="#fff4cc"
        strokeWidth="1.1"
        strokeLinecap="round"
        opacity="0.85"
      />
      <circle cx="100" cy="9.4" r="2.6" fill="#fff6d6" stroke="#a97822" strokeWidth="0.7" />
      <circle cx="81.6" cy="18" r="2" fill="#fff6d6" stroke="#a97822" strokeWidth="0.6" />
      <circle cx="118.4" cy="18" r="2" fill="#fff6d6" stroke="#a97822" strokeWidth="0.6" />
      <circle cx="100" cy="32" r="3.2" fill="#e05a7a" stroke="#9c3650" strokeWidth="0.7" />
      <circle cx="89.2" cy="34.8" r="2.3" fill="#7bdff2" stroke="#3e9cb4" strokeWidth="0.6" />
      <circle cx="110.8" cy="34.8" r="2.3" fill="#7bdff2" stroke="#3e9cb4" strokeWidth="0.6" />
      <circle cx="82.6" cy="36.4" r="1.5" fill="#e05a7a" opacity="0.95" />
      <circle cx="117.4" cy="36.4" r="1.5" fill="#e05a7a" opacity="0.95" />
      <circle cx="100" cy="42.4" r="1.7" fill="#f7ce5c" stroke="#a97822" strokeWidth="0.55" />
      <circle cx="86.2" cy="43.4" r="1.4" fill="#7bdff2" stroke="#3e9cb4" strokeWidth="0.5" />
      <circle cx="113.8" cy="43.4" r="1.4" fill="#7bdff2" stroke="#3e9cb4" strokeWidth="0.5" />
      <path d="M 86.4 20.6 L 90.6 26.4 M 113.6 20.6 L 109.4 26.4" fill="none" stroke="#fff4cc" strokeWidth="1" strokeLinecap="round" opacity="0.85" />
      <path d="M 100.8 13 L 103 20 M 96.6 13.4 L 94.6 20" fill="none" stroke="#fff4cc" strokeWidth="0.9" strokeLinecap="round" opacity="0.8" />
      <circle cx="99.2" cy="30.6" r="1.1" fill="#ffffff" opacity="0.85" />
      <circle cx="88.2" cy="33.8" r="0.7" fill="#ffffff" opacity="0.8" />
      <circle cx="109.8" cy="33.8" r="0.7" fill="#ffffff" opacity="0.8" />
      <g className="pet-cos-detail" fill="#fff4cc" opacity="0.9">
        <circle cx="92.4" cy="45.4" r="0.7" />
        <circle cx="100" cy="46.4" r="0.7" />
        <circle cx="107.6" cy="45.4" r="0.7" />
      </g>
    </g>
  );
}

function HeadwearLayer({ look, gid }: { look: PetLook; gid: (name: string) => string }) {
  let body: ReactNode = null;
  switch (slotId(look, "headwear")) {
    case "headwear-bow":
      body = <BowHeadwear />;
      break;
    case "headwear-cat-ears":
      body = <CatEars />;
      break;
    case "headwear-bunny-ears":
      body = <BunnyEars />;
      break;
    case "headwear-flower-crown":
      body = <FlowerCrown />;
      break;
    case "headwear-crown":
      body = <Crown gid={gid} />;
      break;
    default:
      body = null;
  }
  return body ? <g data-cosmetic="headwear">{body}</g> : null;
}

/* ------------------------------------------------------------------
   面饰
   ------------------------------------------------------------------ */
function RoundGlasses() {
  return (
    <g className="pet-cos-face pet-cos-face--round-glasses" fill="none" stroke="#657792" opacity="0.94">
      <ellipse className="pet-cos-glasses-lens" cx="79.2" cy="92" rx="12.2" ry="11.7" fill="#e4eefb" fillOpacity="0.11" strokeWidth="1.4" />
      <ellipse className="pet-cos-glasses-lens" cx="120.8" cy="92" rx="12.2" ry="11.7" fill="#e4eefb" fillOpacity="0.11" strokeWidth="1.4" />
      <path d="M 91.4 90.6 C 95.8 89 104.2 89 108.6 90.6" strokeWidth="1.3" strokeLinecap="round" />
      <path d="M 67 90 C 63.8 88.8 61.8 89.4 60 91.8" strokeWidth="1.3" strokeLinecap="round" />
      <path d="M 133 90 C 136.2 88.8 138.2 89.4 140 91.8" strokeWidth="1.3" strokeLinecap="round" />
      <path d="M 73.2 84.8 C 76 82.8 79.8 82.4 82.6 83.8" stroke="#ffffff" strokeWidth="0.95" strokeLinecap="round" opacity="0.6" />
      <path d="M 114.8 84.8 C 117.6 82.8 121.4 82.4 124.2 83.8" stroke="#ffffff" strokeWidth="0.95" strokeLinecap="round" opacity="0.6" />
      <path d="M 90.2 93.2 C 91.4 95.4 93.4 96.4 95.4 96" stroke="#657792" strokeWidth="0.9" strokeLinecap="round" opacity="0.65" />
      <path d="M 109.8 93.2 C 108.6 95.4 106.6 96.4 104.6 96" stroke="#657792" strokeWidth="0.9" strokeLinecap="round" opacity="0.65" />
      <g className="pet-cos-detail" stroke="#657792" strokeWidth="0.9" strokeLinecap="round" opacity="0.55">
        <path d="M 68.6 96.8 C 70.4 99 72.8 100.4 75.2 100.8" />
        <path d="M 131.4 96.8 C 129.6 99 127.2 100.4 124.8 100.8" />
      </g>
    </g>
  );
}

function StarStickers() {
  return (
    <g className="pet-cos-face pet-cos-face--star-stickers">
      <g transform="translate(68.4 99) rotate(-12)">
        <path d={STAR5} fill="#f6cf6a" stroke="#d9a93c" strokeWidth="0.7" strokeLinejoin="round" />
        <circle cx="-3.2" cy="-2.8" r="0.9" fill="#fff8dc" opacity="0.9" />
      </g>
      <g transform="translate(131.6 99) rotate(12)">
        <path d={STAR5} fill="#f6cf6a" stroke="#d9a93c" strokeWidth="0.7" strokeLinejoin="round" />
        <circle cx="-3.2" cy="-2.8" r="0.9" fill="#fff8dc" opacity="0.9" />
      </g>
      <g className="pet-cos-detail">
        <Sparkle x={76} y={106.4} scale={0.34} fill="#f8b7ca" opacity={0.9} />
        <Sparkle x={124} y={106.4} scale={0.34} fill="#f8b7ca" opacity={0.9} />
        <circle cx="62.6" cy="103.4" r="1" fill="#f6cf6a" opacity="0.85" />
        <circle cx="137.4" cy="103.4" r="1" fill="#f6cf6a" opacity="0.85" />
      </g>
    </g>
  );
}

function FaceLayer({ look }: { look: PetLook }) {
  let body: ReactNode = null;
  switch (slotId(look, "face")) {
    case "face-round-glasses":
      body = <RoundGlasses />;
      break;
    case "face-star-stickers":
      body = <StarStickers />;
      break;
    default:
      body = null;
  }
  return body ? <g data-cosmetic="face">{body}</g> : null;
}

/* ------------------------------------------------------------------
   特效（纯 SVG + CSS 动画）
   ------------------------------------------------------------------ */
function Particle({
  children,
  delay,
  duration,
}: {
  children: ReactNode;
  delay: string;
  duration?: string;
}) {
  return (
    <g className="pet-cos-particle" style={{ animationDelay: delay, animationDuration: duration }}>
      {children}
    </g>
  );
}

const STARDUST_STARS: Array<[number, number, number, string]> = [
  [26, 54, 0.92, "0s"],
  [40, 82, 1.08, "0.7s"],
  [30, 112, 0.72, "1.4s"],
  [46, 144, 1.0, "0.3s"],
  [33, 172, 0.66, "1.1s"],
  [50, 202, 0.9, "2.1s"],
  [174, 50, 0.8, "1.7s"],
  [160, 76, 1.12, "0.5s"],
  [172, 106, 0.7, "2.6s"],
  [154, 134, 1.02, "1.3s"],
  [166, 164, 0.74, "0.9s"],
  [150, 194, 0.88, "2.9s"],
  [58, 26, 0.62, "1.9s"],
  [142, 22, 0.56, "2.4s"],
];

const STARDUST_DOTS: Array<[number, number, number, string]> = [
  [20, 96, 1.9, "0.4s"],
  [56, 124, 1.6, "1.5s"],
  [36, 160, 2.1, "2.2s"],
  [162, 62, 1.8, "1.1s"],
  [142, 112, 1.7, "0.2s"],
  [178, 142, 2.0, "2.7s"],
];

function StardustEffect() {
  return (
    <g className="pet-cos-effect pet-cos-effect--stardust">
      {STARDUST_STARS.map(([x, y, scale, delay], index) => (
        <g key={index} transform={`translate(${x} ${y})`}>
          <Particle delay={delay}>
            <path d={STAR4} transform={`scale(${scale})`} fill="var(--pet-cos-effect)" />
            <path
              d={STAR4}
              transform={`scale(${scale * 0.42})`}
              fill="#ffffff"
              opacity="0.85"
            />
          </Particle>
        </g>
      ))}
      {STARDUST_DOTS.map(([x, y, r, delay], index) => (
        <g key={`dot-${index}`} transform={`translate(${x} ${y})`}>
          <Particle delay={delay} duration="3.2s">
            <circle r={r} fill="var(--pet-cos-effect-soft)" />
          </Particle>
        </g>
      ))}
    </g>
  );
}

const PETALS: Array<[number, number, number, number, string]> = [
  [30, 48, 1.15, -18, "0s"],
  [22, 92, 0.9, 24, "0.8s"],
  [34, 128, 1.25, -35, "1.6s"],
  [26, 166, 0.85, 10, "2.4s"],
  [40, 200, 1.0, 40, "0.4s"],
  [48, 226, 0.78, -12, "1.2s"],
  [176, 60, 1.05, 40, "0.5s"],
  [168, 100, 0.88, -14, "1.4s"],
  [180, 138, 1.2, 30, "2.1s"],
  [164, 174, 0.8, -25, "3s"],
  [152, 206, 1.0, 16, "0.9s"],
  [56, 60, 0.72, -30, "1.9s"],
  [146, 232, 0.7, 22, "2.6s"],
];

function PetalsEffect() {
  return (
    <g className="pet-cos-effect pet-cos-effect--petals">
      {PETALS.map(([x, y, scale, rotate, delay], index) => (
        <g key={index} transform={`translate(${x} ${y})`}>
          <Particle delay={delay} duration="5.4s">
            <path
              d={PETAL_SMALL}
              transform={`scale(${scale}) rotate(${rotate})`}
              fill="var(--pet-cos-petal)"
              fillOpacity="0.96"
              stroke="var(--pet-cos-effect-deep)"
              strokeWidth="0.55"
            />
            <path
              d={PETAL_SMALL}
              transform={`scale(${scale * 0.62}) rotate(${rotate}) translate(-1.6 -1.2)`}
              fill="var(--pet-cos-effect-soft)"
              fillOpacity="0.8"
            />
            <path
              d="M 0 5.4 C -0.8 1.6 -0.8 -1.6 0 -5.2"
              transform={`scale(${scale}) rotate(${rotate})`}
              fill="none"
              stroke="var(--pet-cos-effect-deep)"
              strokeWidth="0.55"
              strokeLinecap="round"
              opacity="0.55"
            />
            <path
              d="M -2.8 0.6 C -0.6 -1.2 1.8 -1 3 0.4"
              transform={`scale(${scale}) rotate(${rotate})`}
              fill="none"
              stroke="#ffffff"
              strokeWidth="0.8"
              strokeLinecap="round"
              opacity="0.7"
            />
          </Particle>
        </g>
      ))}
    </g>
  );
}

const SNOWFLAKES: Array<[number, number, number, string]> = [
  [28, 44, 0.9, "0s"],
  [20, 86, 0.68, "1.1s"],
  [34, 124, 0.82, "2.2s"],
  [26, 162, 0.6, "0.6s"],
  [38, 198, 0.95, "1.8s"],
  [48, 228, 0.7, "2.5s"],
  [176, 60, 0.78, "1.7s"],
  [184, 102, 0.98, "0.3s"],
  [168, 140, 0.64, "2.8s"],
  [156, 178, 0.88, "1.4s"],
  [146, 212, 0.66, "2.1s"],
  [56, 70, 0.55, "0.9s"],
  [140, 40, 0.6, "3.2s"],
  [54, 236, 0.55, "1.2s"],
];

function SnowEffect() {
  return (
    <g className="pet-cos-effect pet-cos-effect--snow">
      {SNOWFLAKES.map(([x, y, scale, delay], index) => (
        <g key={index} transform={`translate(${x} ${y})`}>
          <Particle delay={delay} duration="7s">
            <g transform={`scale(${scale * 1.35})`} stroke="var(--pet-cos-effect-deep)" strokeWidth="2.1" strokeLinecap="round" opacity="0.38">
              <path d="M 0 -4 L 0 4 M -3.6 -2 L 3.6 2 M -3.6 2 L 3.6 -2" />
            </g>
            <g transform={`scale(${scale * 1.35})`} stroke="var(--pet-cos-effect-soft)" strokeWidth="1.15" strokeLinecap="round" opacity="0.98">
              <path d="M 0 -4 L 0 4 M -3.6 -2 L 3.6 2 M -3.6 2 L 3.6 -2" />
              <circle cx="0" cy="0" r="1.05" fill="var(--pet-cos-effect-soft)" stroke="none" />
            </g>
            <circle r={scale * 7.4} fill="var(--pet-cos-effect)" opacity="0.08" />
          </Particle>
        </g>
      ))}
    </g>
  );
}

const HEARTS: Array<[number, number, number, string]> = [
  [30, 76, 0.78, "0s"],
  [44, 118, 0.62, "1.2s"],
  [26, 154, 0.92, "2.4s"],
  [40, 192, 0.52, "0.5s"],
  [52, 222, 0.66, "1.9s"],
  [176, 54, 0.6, "0.7s"],
  [166, 96, 0.84, "1.8s"],
  [182, 132, 0.56, "3s"],
  [156, 170, 0.76, "2.1s"],
  [146, 206, 0.58, "1.4s"],
  [58, 44, 0.55, "2.7s"],
];

function HeartsEffect() {
  return (
    <g className="pet-cos-effect pet-cos-effect--hearts">
      {HEARTS.map(([x, y, scale, delay], index) => (
        <g key={index} transform={`translate(${x} ${y})`}>
          <Particle delay={delay} duration="4.6s">
            <path
              d={HEART_SMALL}
              transform={`scale(${scale})`}
              fill="var(--pet-cos-effect)"
              stroke="var(--pet-cos-effect-deep)"
              strokeWidth="0.55"
              fillOpacity="0.96"
            />
            <ellipse
              cx={-2.4 * scale}
              cy={-4.2 * scale}
              rx={1.6 * scale}
              ry={1 * scale}
              fill="#ffffff"
              opacity="0.85"
            />
          </Particle>
        </g>
      ))}
    </g>
  );
}

const NOTES: Array<[number, number, number, number, string]> = [
  [34, 68, 1.15, -12, "0s"],
  [26, 116, 0.95, 10, "1.3s"],
  [42, 160, 1.3, -6, "2.6s"],
  [30, 202, 0.85, 8, "0.7s"],
  [178, 78, 1.05, 12, "0.8s"],
  [168, 124, 1.25, -10, "2s"],
  [184, 166, 0.9, 6, "3.1s"],
  [154, 208, 1.0, -8, "1.6s"],
  [56, 236, 0.8, 4, "2.3s"],
];

function NoteShape({ scale }: { scale: number }) {
  return (
    <g transform={`scale(${scale})`}>
      <ellipse cx="-1.6" cy="4.4" rx="3.5" ry="2.5" transform="rotate(-18 -1.6 4.4)" fill="var(--pet-cos-effect)" stroke="var(--pet-cos-effect-deep)" strokeWidth="0.55" />
      <path d="M 1.4 3.4 L 1.4 -7.6" fill="none" stroke="var(--pet-cos-effect-deep)" strokeWidth="2.1" strokeLinecap="round" />
      <path d="M 1.4 3.4 L 1.4 -7.6" fill="none" stroke="var(--pet-cos-effect)" strokeWidth="1.3" strokeLinecap="round" />
      <path d="M 1.4 -7.6 C 4.4 -6.6 6.6 -5 7.2 -2.6 C 5.2 -3.8 3.2 -3.6 1.4 -2.6 Z" fill="var(--pet-cos-effect)" stroke="var(--pet-cos-effect-deep)" strokeWidth="0.45" />
      <circle cx="-2.6" cy="3.4" r="0.85" fill="#ffffff" opacity="0.85" />
    </g>
  );
}

function NotesEffect() {
  return (
    <g className="pet-cos-effect pet-cos-effect--notes">
      {NOTES.map(([x, y, scale, rotate, delay], index) => (
        <g key={index} transform={`translate(${x} ${y}) rotate(${rotate})`}>
          <Particle delay={delay} duration="5.2s">
            <NoteShape scale={scale} />
          </Particle>
        </g>
      ))}
    </g>
  );
}

const RAINBOW_BUBBLES: Array<[number, number, number, string, string]> = [
  [26, 110, 8.2, "#ff9bc0", "0s"],
  [42, 168, 6.2, "#ffd166", "1.2s"],
  [54, 54, 5.2, "#7bdff2", "2.3s"],
  [176, 92, 7.2, "#b388ff", "0.7s"],
  [184, 144, 10.4, "#7ef0c0", "1.8s"],
  [158, 194, 5.6, "#ff9bc0", "2.9s"],
  [142, 228, 6.4, "#ffd166", "0.3s"],
  [36, 64, 4.2, "#7ef0c0", "1.7s"],
  [164, 44, 4.6, "#ffd166", "2.5s"],
  [50, 212, 4.4, "#b388ff", "3.4s"],
];

function RainbowBubblesEffect() {
  return (
    <g className="pet-cos-effect pet-cos-effect--rainbow-bubbles">
      {RAINBOW_BUBBLES.map(([x, y, r, color, delay], index) => (
        <g key={index} transform={`translate(${x} ${y})`}>
          <Particle delay={delay} duration="5.8s">
            <circle r={r} fill={color} fillOpacity="0.24" stroke={color} strokeWidth="1.7" />
            <circle r={r * 0.78} fill="none" stroke="#ffffff" strokeWidth="1.1" opacity="0.55" />
            <circle r={r} fill="none" stroke="var(--pet-cos-effect)" strokeWidth="0.8" strokeDasharray="2 4" opacity="0.7" />
            <path
              d={`M ${-r * 0.62} ${-r * 0.28} A ${r * 0.7} ${r * 0.7} 0 0 1 ${-r * 0.12} ${-r * 0.62}`}
              fill="none"
              stroke="#ffffff"
              strokeWidth="1.6"
              strokeLinecap="round"
              opacity="0.9"
            />
            <circle cx={r * 0.34} cy={r * 0.42} r={r * 0.12} fill="#ffffff" opacity="0.75" />
          </Particle>
        </g>
      ))}
    </g>
  );
}

function EffectLayer({ look }: { look: PetLook }) {
  let content: ReactNode = null;
  switch (slotId(look, "effect")) {
    case "effect-stardust":
      content = <StardustEffect />;
      break;
    case "effect-petals":
      content = <PetalsEffect />;
      break;
    case "effect-snow":
      content = <SnowEffect />;
      break;
    case "effect-hearts":
      content = <HeartsEffect />;
      break;
    case "effect-notes":
      content = <NotesEffect />;
      break;
    case "effect-rainbow-bubbles":
      content = <RainbowBubblesEffect />;
      break;
    default:
      content = null;
  }
  if (!content) return null;
  // 整体放大一点，让 96px 的桌面宠物也能看清特效；仍以角色中心为锚点，不遮脸。
  return (
    <g
      className="pet-cos-effect-scale"
      data-cosmetic="effect"
      transform="translate(100 128) scale(1.24) translate(-100 -128)"
    >
      {content}
    </g>
  );
}

/* ------------------------------------------------------------------
   光环（脚边）
   ------------------------------------------------------------------ */
function AuraLayer({ look, gid }: { look: PetLook; gid: (name: string) => string }) {
  const aura = slotId(look, "aura");
  if (aura === "aura-warm-glow") {
    return (
      <g className="pet-cos-aura pet-cos-aura--warm-glow" data-cosmetic="aura">
        <ellipse cx="100" cy="231" rx="43" ry="7.4" fill={`url(#${gid("auraGlow")})`} />
        <ellipse
          className="pet-cos-aura-pulse"
          cx="100"
          cy="230.6"
          rx="30"
          ry="4.2"
          fill="none"
          stroke="var(--pet-cos-effect)"
          strokeWidth="1.3"
          opacity="0.45"
        />
        <circle cx="63" cy="230.4" r="1.3" fill="var(--pet-cos-effect-soft)" opacity="0.8" />
        <circle cx="138" cy="230.4" r="1.1" fill="var(--pet-cos-effect-soft)" opacity="0.7" />
      </g>
    );
  }
  if (aura === "aura-neon-ring") {
    return (
      <g className="pet-cos-aura pet-cos-aura--neon-ring" data-cosmetic="aura">
        <ellipse cx="100" cy="230.8" rx="33" ry="5.9" fill="none" stroke="var(--pet-cos-effect)" strokeWidth="4.6" opacity="0.14" />
        <ellipse
          className="pet-cos-aura-pulse"
          cx="100"
          cy="230.8"
          rx="33"
          ry="5.9"
          fill="none"
          stroke="var(--pet-cos-effect)"
          strokeWidth="1.2"
          opacity="0.9"
        />
        <ellipse
          className="pet-cos-aura-dash"
          cx="100"
          cy="230.8"
          rx="26"
          ry="4.5"
          fill="none"
          stroke="var(--pet-cos-effect-soft)"
          strokeWidth="1.1"
          strokeDasharray="7 6"
          opacity="0.85"
        />
        <circle cx="65" cy="232" r="1.4" fill="var(--pet-cos-effect)" />
        <circle cx="135" cy="232" r="1.4" fill="var(--pet-cos-effect)" />
      </g>
    );
  }
  if (aura === "aura-rainbow-halo") {
    return (
      <g className="pet-cos-aura pet-cos-aura--rainbow-halo" data-cosmetic="aura">
        <ellipse cx="100" cy="230.8" rx="41" ry="7.4" fill={`url(#${gid("auraGlow")})`} opacity="0.7" />
        <ellipse cx="100" cy="230.8" rx="36" ry="6.2" fill="none" stroke="var(--pet-cos-effect)" strokeWidth="5.2" opacity="0.12" />
        <ellipse
          cx="100"
          cy="230.8"
          rx="36"
          ry="6.2"
          fill="none"
          stroke={`url(#${gid("rainbow")})`}
          strokeWidth="2"
          opacity="0.95"
        />
        <ellipse
          className="pet-cos-aura-dash"
          cx="100"
          cy="230.8"
          rx="29"
          ry="4.6"
          fill="none"
          stroke="#ffffff"
          strokeWidth="0.9"
          strokeDasharray="3 7"
          opacity="0.55"
        />
        <circle cx="64" cy="229.6" r="1.3" fill="#ff9bc0" />
        <circle cx="136" cy="236" r="1.1" fill="#7bdff2" />
      </g>
    );
  }
  return null;
}

/* ------------------------------------------------------------------
   主组件
   ------------------------------------------------------------------ */
export function PetCosmetics({ look, compact = false, layer = "front" }: PetCosmeticsProps) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const gid = (name: string) => `pet-cos-${uid}-${name}`;
  const style = petLookStyle(look);
  const classes = [
    "pet-cosmetics",
    `pet-cosmetics--${layer}`,
    compact ? "pet-cosmetics--compact" : "",
  ]
    .filter(Boolean)
    .join(" ");

  if (layer === "back") {
    if (compact) return null;
    const back = slotId(look, "back");
    if (back === "back-none") return null;
    return (
      <svg
        className={classes}
        viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
        focusable="false"
        aria-hidden="true"
        data-testid="pet-cosmetics-back"
        data-cosmetics-layer="back"
        data-cosmetics-back={back}
        style={style}
      >
        <defs>
          <linearGradient id={gid("bubbleWing")} x1="0.15" y1="0.2" x2="0.85" y2="0.9">
            <stop offset="0" stopColor="#f2feff" stopOpacity="0.8" />
            <stop offset="0.55" stopColor="#a8ecfa" stopOpacity="0.5" />
            <stop offset="1" stopColor="#7bdff2" stopOpacity="0.26" />
          </linearGradient>
          <linearGradient id={gid("angelWing")} x1="0.12" y1="0.1" x2="0.86" y2="0.92">
            <stop offset="0" stopColor="#fffaea" />
            <stop offset="0.48" stopColor="#f4e3c2" />
            <stop offset="1" stopColor="#e0c69b" />
          </linearGradient>
        </defs>
        <g className="pet-cos-figure">
          <BackLayer look={look} gid={gid} />
        </g>
      </svg>
    );
  }

  return (
    <svg
      className={classes}
      viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
      focusable="false"
      aria-hidden="true"
      data-testid="pet-cosmetics"
      data-cosmetics-layer="front"
      data-cosmetics-outfit={slotId(look, "outfit")}
      data-cosmetics-headwear={slotId(look, "headwear")}
      data-cosmetics-face={slotId(look, "face")}
      data-cosmetics-effect={compact ? "effect-none" : slotId(look, "effect")}
      data-cosmetics-aura={compact ? "aura-none" : slotId(look, "aura")}
      style={style}
    >
      <defs>
        <linearGradient id={gid("gold")} x1="0.2" y1="0" x2="0.8" y2="1">
          <stop offset="0" stopColor="#fff0ae" />
          <stop offset="0.42" stopColor="#f6cf6a" />
          <stop offset="1" stopColor="#dfa23e" />
        </linearGradient>
        <radialGradient id={gid("auraGlow")} cx="0.5" cy="0.5" r="0.5">
          <stop offset="0" stopColor="var(--pet-cos-effect)" stopOpacity="0.52" />
          <stop offset="0.55" stopColor="var(--pet-cos-effect)" stopOpacity="0.2" />
          <stop offset="1" stopColor="var(--pet-cos-effect)" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={gid("rainbow")} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#ff9bc0" />
          <stop offset="0.2" stopColor="#ffd166" />
          <stop offset="0.4" stopColor="#7ef0c0" />
          <stop offset="0.6" stopColor="#7bdff2" />
          <stop offset="0.8" stopColor="#b388ff" />
          <stop offset="1" stopColor="#ff9bc0" />
        </linearGradient>
        <linearGradient id={gid("handSkin")} x1="0.5" y1="0" x2="0.5" y2="1">
          <stop offset="0" stopColor="var(--pet-skin-1)" />
          <stop offset="1" stopColor="var(--pet-skin-2)" />
        </linearGradient>
      </defs>

      {!compact ? <AuraLayer look={look} gid={gid} /> : null}

      <g className="pet-cos-figure">
        <g className="pet-cos-body">
          <OutfitLayer look={look} />
        </g>
        <g className="pet-cos-head">
          <HeadwearLayer look={look} gid={gid} />
          <FaceLayer look={look} />
        </g>
        {/* 拖拽垂手：必须在 figure 内才跟身体/袖子一起 sway，否则会与袖口脱节。 */}
        {slotId(look, "outfit") === "outfit-hoodie" || slotId(look, "outfit") === "outfit-pajama" ? (
          <g className="pet-cos-held-hands" fill={`url(#${gid("handSkin")})`} stroke="var(--pet-skin-line)" strokeWidth="1">
            <ellipse cx="58.6" cy="175.4" rx="6.2" ry="7.2" transform="rotate(8 58.6 175.4)" />
            <ellipse cx="141.4" cy="175.4" rx="6.2" ry="7.2" transform="rotate(-8 141.4 175.4)" />
            <path d="M 55.2 173.6 C 57 174.4 58.8 174.4 60.4 173.6" fill="none" strokeLinecap="round" />
            <path d="M 144.8 173.6 C 143 174.4 141.2 174.4 139.6 173.6" fill="none" strokeLinecap="round" />
          </g>
        ) : null}
      </g>

      {!compact ? <EffectLayer look={look} /> : null}
    </svg>
  );
}
