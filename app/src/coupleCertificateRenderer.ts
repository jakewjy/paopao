/**
 * 情侣证书 / 恋爱天数卡的 Canvas 绘制层。
 *
 * 预览（弹层里的 <canvas>）和导出（保存 / 发给 TA 的 PNG）共用这一份绘制代码，
 * 所以导出的图与用户看到的一定一致。文案、尺寸、编号全部来自
 * shared/coupleCertificate.ts，这里不写裸中文。
 *
 * 关键取舍：
 * - 先同步画一版（头像用「配色圆 + 名字首字」占位），保证打开 / 切换样式后
 *   立刻有内容；头像图片加载完（最多等 1.2s）再整张补画一次。这样网络慢也不会
 *   出现长时间空白，导出时 await 的则是补画完成的最终图。
 * - 同一张 canvas 可能被连续切换样式复用：用 WeakMap 记一个递增 token，
 *   过期的异步头像回来时直接放弃，避免把竖版内容画到横版画布上。
 */

import type { RelationshipState, User } from "./types.ts";
import {
  COUPLE_CERTIFICATE_COPY,
  coupleCertificateAnniversaryText,
  coupleCertificateBoundDate,
  coupleCertificateDays,
  coupleCertificateSerial,
  coupleCertificateVariant,
  formatCertificateDateCn,
  formatCertificateDateDot,
  type CoupleCertificateVariant,
} from "../../shared/coupleCertificate.ts";

export type CoupleCertificateRenderInput = {
  variant: CoupleCertificateVariant;
  me: User;
  partner: User;
  relationship: RelationshipState;
  /** 关系主题：relationshipTheme(relationshipDefinitionOf(relationship), relationship.theme) */
  accent: string;
  accent2: string;
  now?: number;
};

/* ============================================================
   常量：字体 / 纸张配色（见契约 §6.1）
   ============================================================ */

const SERIF = '"Songti SC", "Noto Serif SC", "STSong", "SimSun", serif';
const SANS =
  '-apple-system, "PingFang SC", "Noto Sans SC", "Microsoft YaHei", sans-serif';
/** 大数字：Didot / Bodoni 的衬线数字更有证书感；没有就退回 Georgia / 宋体。 */
const DIGIT = '"Didot", "Bodoni 72", Georgia, "Songti SC", serif';

const INK = "#3A2A2A";
const MUTED = "#8C7A72";
const FAINT = "#B3A49C";
const PAPER_TOP = "#FFF9F4";
const PAPER_BOTTOM = "#FFFDFB";

/** 整卡圆角（逻辑像素）。 */
const CARD_RADIUS = 36;
/** 头像加载超时：超时先按配色圆渲染，之后不再等。 */
const AVATAR_TIMEOUT_MS = 1200;

/* ============================================================
   颜色 / 尺寸小工具
   ============================================================ */

function parseHexColor(value: string): [number, number, number] | null {
  const match = /^#?([0-9a-f]{6})$/i.exec(value.trim());
  if (!match) return null;
  const int = Number.parseInt(match[1], 16);
  return [(int >> 16) & 255, (int >> 8) & 255, int & 255];
}

/** 给十六进制颜色加透明度；非十六进制（rgb() 等）原样返回，避免把颜色弄坏。 */
function withAlpha(color: string, alpha: number): string {
  const rgb = parseHexColor(color);
  if (!rgb) return color;
  const ratio = Math.max(0, Math.min(1, alpha));
  return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${ratio})`;
}

/** 深色 / 浅色底上的可读文字色：头像底色浅时用墨色首字，深时用白色。 */
function contrastInk(color: string): string {
  const rgb = parseHexColor(color);
  if (!rgb) return "#FFFFFF";
  const luminance = (rgb[0] * 0.299 + rgb[1] * 0.587 + rgb[2] * 0.114) / 255;
  return luminance > 0.66 ? INK : "#FFFFFF";
}

function normalizeAccent(value: string, fallback: string): string {
  return typeof value === "string" && value.trim() ? value.trim() : fallback;
}

/* ============================================================
   Canvas 基础图元
   ============================================================ */

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + width - r, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + r);
  ctx.lineTo(x + width, y + height - r);
  ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  ctx.lineTo(x + r, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function circlePath(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
): void {
  ctx.beginPath();
  ctx.arc(cx, cy, Math.max(0.1, radius), 0, Math.PI * 2);
}

/**
 * 爱心：两段对称贝塞尔拼成的标准心形，宽高都按 size 缩放。
 * 不用 emoji / 图标字体，保证任何机器导出的图完全一致。
 */
function heartPath(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  size: number,
): void {
  const halfWidth = size * 0.52;
  const top = cy - size * 0.34;
  const bottom = cy + size * 0.46;
  ctx.beginPath();
  ctx.moveTo(cx, bottom);
  ctx.bezierCurveTo(
    cx - halfWidth * 1.35,
    cy + size * 0.06,
    cx - halfWidth,
    top,
    cx,
    cy - size * 0.02,
  );
  ctx.bezierCurveTo(
    cx + halfWidth,
    top,
    cx + halfWidth * 1.35,
    cy + size * 0.06,
    cx,
    bottom,
  );
  ctx.closePath();
}

function fillHeart(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  size: number,
  fill: string | CanvasGradient,
): void {
  ctx.save();
  heartPath(ctx, cx, cy, size);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.restore();
}

/* ============================================================
   文字：测量 / 缩放拟合 / 字距
   ============================================================ */

function setFont(
  ctx: CanvasRenderingContext2D,
  size: number,
  family: string,
  weight: string | number = "normal",
): void {
  ctx.font = `${weight} ${size}px ${family}`;
}

function measureText(
  ctx: CanvasRenderingContext2D,
  text: string,
  size: number,
  family: string,
  weight: string | number = "normal",
): number {
  ctx.save();
  setFont(ctx, size, family, weight);
  const width = ctx.measureText(text).width;
  ctx.restore();
  return width;
}

type TextOptions = {
  size: number;
  family?: string;
  weight?: string | number;
  color: string;
  align?: CanvasTextAlign;
  baseline?: CanvasTextBaseline;
  alpha?: number;
};

function drawText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  options: TextOptions,
): void {
  ctx.save();
  ctx.globalAlpha = options.alpha ?? 1;
  setFont(ctx, options.size, options.family ?? SANS, options.weight);
  ctx.fillStyle = options.color;
  ctx.textAlign = options.align ?? "left";
  ctx.textBaseline = options.baseline ?? "alphabetic";
  ctx.fillText(text, x, y);
  ctx.restore();
}

/** 手动字距（Canvas 的 letterSpacing 兼容性一般，这里逐字排版保证一致）。 */
function drawTrackedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  centerX: number,
  y: number,
  options: Omit<TextOptions, "align"> & { spacing: number },
): number {
  const chars = Array.from(text);
  if (chars.length === 0) return 0;
  ctx.save();
  ctx.globalAlpha = options.alpha ?? 1;
  setFont(ctx, options.size, options.family ?? SANS, options.weight);
  ctx.fillStyle = options.color;
  ctx.textAlign = "left";
  ctx.textBaseline = options.baseline ?? "alphabetic";
  const widths = chars.map((char) => ctx.measureText(char).width);
  const total =
    widths.reduce((sum, width) => sum + width, 0) +
    options.spacing * (chars.length - 1);
  let x = centerX - total / 2;
  chars.forEach((char, index) => {
    ctx.fillText(char, x, y);
    x += widths[index] + options.spacing;
  });
  ctx.restore();
  return total;
}

type FitOptions = {
  size: number;
  minSize: number;
  family?: string;
  weight?: string | number;
  /**
   * 缩到最小字号仍放不下时，最多保留多少个字再加省略号。
   * 24 个字的名字如果一路缩到 6px 反而看不清，宁可截断也要保住可读字号。
   */
  maxChars?: number;
};

/**
 * 名字 / 标题的「先缩字号、再省略号」拟合：
 * 契约要求 24 个中文字符的名字不能溢出画布，缩小仍放不下时用省略号截断。
 */
function fitTextLine(
  ctx: CanvasRenderingContext2D,
  rawText: string,
  maxWidth: number,
  options: FitOptions,
): { text: string; size: number } {
  const text = rawText.trim() || " ";
  const family = options.family ?? SANS;
  for (let size = options.size; size >= options.minSize; size -= 1) {
    if (measureText(ctx, text, size, family, options.weight) <= maxWidth) {
      return { text, size };
    }
  }
  const size = options.minSize;
  const chars = Array.from(text).slice(
    0,
    options.maxChars ?? Number.POSITIVE_INFINITY,
  );
  ctx.save();
  setFont(ctx, size, family, options.weight);
  let clipped = "";
  for (const char of chars) {
    if (ctx.measureText(`${clipped}${char}…`).width > maxWidth) break;
    clipped += char;
  }
  ctx.restore();
  return { text: clipped ? `${clipped}…` : "…", size };
}

function drawFittedText(
  ctx: CanvasRenderingContext2D,
  rawText: string,
  centerX: number,
  baseline: number,
  maxWidth: number,
  options: FitOptions & { color: string; alpha?: number },
): void {
  const fitted = fitTextLine(ctx, rawText, maxWidth, options);
  drawText(ctx, fitted.text, centerX, baseline, {
    size: fitted.size,
    family: options.family,
    weight: options.weight,
    color: options.color,
    align: "center",
    baseline: "alphabetic",
    alpha: options.alpha,
  });
}

/* ============================================================
   头像：缓存 + 超时加载 + 圆形裁切
   ============================================================ */

const avatarImageCache = new Map<string, HTMLImageElement | null>();
const avatarLoading = new Map<string, Promise<HTMLImageElement | null>>();

function cachedAvatar(url: string | undefined): HTMLImageElement | null {
  if (!url) return null;
  return avatarImageCache.get(url) ?? null;
}

/**
 * 加载头像。失败 / 超过 1.2s 返回 null（调用方画配色圆），永远 reject。
 * 成功与失败都写缓存：同一张证书重新打开时不用再请求一次。
 */
function loadAvatarImage(url: string | undefined): Promise<HTMLImageElement | null> {
  if (!url) return Promise.resolve(null);
  const cached = avatarImageCache.get(url);
  if (cached !== undefined) return Promise.resolve(cached);
  const pending = avatarLoading.get(url);
  if (pending) return pending;

  const task = new Promise<HTMLImageElement | null>((resolve) => {
    let settled = false;
    const finish = (image: HTMLImageElement | null, cache: boolean) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      if (cache) avatarImageCache.set(url, image);
      avatarLoading.delete(url);
      resolve(image);
    };
    // 超时不写缓存：这次可能是弱网，下次打开证书仍值得再试一次。
    const timer = window.setTimeout(() => finish(null, false), AVATAR_TIMEOUT_MS);
    const image = new Image();
    image.decoding = "async";
    // 头像接口是同源公开文件；绝对地址（外部头像）加 anonymous 以免污染画布导致导出失败。
    if (/^https?:/i.test(url)) image.crossOrigin = "anonymous";
    image.onload = () => finish(image, true);
    image.onerror = () => finish(null, true);
    image.src = url;
  });
  avatarLoading.set(url, task);
  return task;
}

function avatarInitial(user: User): string {
  const first = Array.from(String(user.name ?? "").trim())[0];
  return first ?? "·";
}

/**
 * 圆形头像：有图按 cover 裁切，没有 / 加载失败画 avatarColor 圆 + 名字首字。
 * 外面再套一圈白描边 + 淡强调色光环，和证书纸张分层。
 */
function drawAvatar(
  ctx: CanvasRenderingContext2D,
  user: User,
  cx: number,
  cy: number,
  diameter: number,
  image: HTMLImageElement | null,
  accent: string,
): void {
  const radius = diameter / 2;
  ctx.save();

  // 柔和落影，让头像从纸面上浮起来。
  circlePath(ctx, cx, cy + 4, radius + 2);
  ctx.fillStyle = "rgba(58, 42, 42, 0.06)";
  ctx.fill();

  ctx.save();
  circlePath(ctx, cx, cy, radius);
  ctx.clip();
  if (image && image.width > 0 && image.height > 0) {
    const scale = Math.max(diameter / image.width, diameter / image.height);
    const drawWidth = image.width * scale;
    const drawHeight = image.height * scale;
    ctx.drawImage(
      image,
      cx - drawWidth / 2,
      cy - drawHeight / 2,
      drawWidth,
      drawHeight,
    );
  } else {
    ctx.fillStyle = user.avatarColor || "#94A3B8";
    ctx.fillRect(cx - radius, cy - radius, diameter, diameter);
    drawText(ctx, avatarInitial(user), cx, cy + diameter * 0.02, {
      size: diameter * 0.4,
      family: SANS,
      weight: "600",
      color: contrastInk(user.avatarColor || "#94A3B8"),
      align: "center",
      baseline: "middle",
    });
  }
  ctx.restore();

  // 白描边 + 淡强调色外环。
  circlePath(ctx, cx, cy, radius + 1.5);
  ctx.lineWidth = 3;
  ctx.strokeStyle = "rgba(255, 255, 255, 0.96)";
  ctx.stroke();
  circlePath(ctx, cx, cy, radius + 4);
  ctx.lineWidth = 1;
  ctx.strokeStyle = withAlpha(accent, 0.18);
  ctx.stroke();
  ctx.restore();
}

/* ============================================================
   纸张 / 边框 / 装饰
   ============================================================ */

/** 四角强调色柔光：用大半径径向渐变，避免出现明显的圆形边界。 */
function drawCornerGlow(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  color: string,
  alpha: number,
): void {
  const gradient = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius);
  gradient.addColorStop(0, withAlpha(color, alpha));
  gradient.addColorStop(1, withAlpha(color, 0));
  ctx.fillStyle = gradient;
  ctx.fillRect(cx - radius, cy - radius, radius * 2, radius * 2);
}

/** 纸张底：暖白微渐变 + 四角强调色光（裁进整卡圆角内）。 */
function drawPaperBase(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  accent: string,
): void {
  ctx.save();
  roundRectPath(ctx, 0, 0, width, height, CARD_RADIUS);
  ctx.clip();
  const gradient = ctx.createLinearGradient(0, 0, width * 0.55, height);
  gradient.addColorStop(0, PAPER_TOP);
  gradient.addColorStop(0.52, "#FFFCFA");
  gradient.addColorStop(1, PAPER_BOTTOM);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, width, height);

  const glowRadius = Math.max(width, height) * 0.46;
  drawCornerGlow(ctx, width * 0.02, height * 0.02, glowRadius, accent, 0.055);
  drawCornerGlow(ctx, width * 0.98, height * 0.04, glowRadius, accent, 0.04);
  drawCornerGlow(ctx, width * 0.02, height * 0.98, glowRadius, accent, 0.04);
  drawCornerGlow(ctx, width * 0.98, height * 0.96, glowRadius, accent, 0.055);
  ctx.restore();
}

type CornerHearts = {
  tl: string;
  tr: string;
  bl: string;
  br: string;
};

/** 外框 3px（强调色 38%）+ 内框 1px（14%）+ 四角小爱心。 */
function drawFrame(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  accent: string,
  cornerHearts: CornerHearts,
): void {
  ctx.save();
  roundRectPath(ctx, 1.5, 1.5, width - 3, height - 3, CARD_RADIUS - 1.5);
  ctx.lineWidth = 3;
  ctx.strokeStyle = withAlpha(accent, 0.38);
  ctx.stroke();

  roundRectPath(ctx, 20, 20, width - 40, height - 40, CARD_RADIUS - 16);
  ctx.lineWidth = 1;
  ctx.strokeStyle = withAlpha(accent, 0.14);
  ctx.stroke();

  const inset = 58;
  fillHeart(ctx, inset, inset, 13, cornerHearts.tl);
  fillHeart(ctx, width - inset, inset, 13, cornerHearts.tr);
  fillHeart(ctx, inset, height - inset, 13, cornerHearts.bl);
  fillHeart(ctx, width - inset, height - inset, 13, cornerHearts.br);
  ctx.restore();
}

/** 渐隐细线（从 fromX 实到 toX 虚），证书里给纪念日这类单行小字做两侧延伸。 */
function drawFadedRule(
  ctx: CanvasRenderingContext2D,
  fromX: number,
  toX: number,
  y: number,
  color: string,
): void {
  if (!Number.isFinite(fromX) || !Number.isFinite(toX) || fromX === toX) return;
  ctx.save();
  const gradient = ctx.createLinearGradient(fromX, y, toX, y);
  gradient.addColorStop(0, withAlpha(color, 0.24));
  gradient.addColorStop(1, withAlpha(color, 0));
  ctx.strokeStyle = gradient;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(fromX, y);
  ctx.lineTo(toX, y);
  ctx.stroke();
  ctx.restore();
}

/** 两端带小爱心的细分割线（证书顶部）。 */
function drawOrnamentDivider(
  ctx: CanvasRenderingContext2D,
  centerX: number,
  y: number,
  halfWidth: number,
  accent: string,
): void {
  ctx.save();
  const gradient = ctx.createLinearGradient(
    centerX - halfWidth,
    y,
    centerX + halfWidth,
    y,
  );
  gradient.addColorStop(0, withAlpha(accent, 0));
  gradient.addColorStop(0.18, withAlpha(accent, 0.3));
  gradient.addColorStop(0.82, withAlpha(accent, 0.3));
  gradient.addColorStop(1, withAlpha(accent, 0));
  ctx.strokeStyle = gradient;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(centerX - halfWidth, y);
  ctx.lineTo(centerX + halfWidth, y);
  ctx.stroke();

  fillHeart(ctx, centerX - halfWidth + 5, y, 11, withAlpha(accent, 0.4));
  fillHeart(ctx, centerX + halfWidth - 5, y, 11, withAlpha(accent, 0.4));
  ctx.restore();
}

/** 圆形印章：双圈 + 中心爱心 + 泡泡 / PAOPAO。 */
function drawSeal(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  diameter: number,
  accent: string,
): void {
  const radius = diameter / 2;
  ctx.save();

  circlePath(ctx, cx, cy, radius - 2);
  ctx.lineWidth = Math.max(1.2, diameter * 0.026);
  ctx.strokeStyle = withAlpha(accent, 0.52);
  ctx.stroke();

  circlePath(ctx, cx, cy, radius * 0.8);
  ctx.lineWidth = Math.max(0.8, diameter * 0.011);
  ctx.strokeStyle = withAlpha(accent, 0.28);
  ctx.stroke();

  fillHeart(ctx, cx, cy - radius * 0.24, radius * 0.64, withAlpha(accent, 0.9));

  drawText(ctx, COUPLE_CERTIFICATE_COPY.sealText, cx, cy + radius * 0.36, {
    size: radius * 0.3,
    family: SERIF,
    weight: "600",
    color: withAlpha(accent, 0.86),
    align: "center",
  });
  drawTrackedText(
    ctx,
    COUPLE_CERTIFICATE_COPY.sealSubText,
    cx,
    cy + radius * 0.64,
    {
      size: radius * 0.15,
      family: SANS,
      weight: "600",
      color: withAlpha(accent, 0.6),
      spacing: radius * 0.07,
    },
  );
  ctx.restore();
}

/* ============================================================
   横版「情侣证书」1200 × 800
   ============================================================ */

function drawCertificate(
  ctx: CanvasRenderingContext2D,
  input: CoupleCertificateRenderInput,
  accent: string,
  accent2: string,
  meImage: HTMLImageElement | null,
  partnerImage: HTMLImageElement | null,
): void {
  const width = 1200;
  const height = 800;
  const center = width / 2;
  const copy = COUPLE_CERTIFICATE_COPY;

  drawPaperBase(ctx, width, height, accent);
  drawFrame(ctx, width, height, accent, {
    tl: withAlpha(accent, 0.3),
    tr: withAlpha(accent, 0.3),
    bl: withAlpha(accent, 0.3),
    br: withAlpha(accent, 0.3),
  });

  /* 1. 品牌 → 标题 → 英文 → 分割线 */
  drawTrackedText(ctx, copy.brandMark, center, 92, {
    size: 12,
    family: SANS,
    weight: "600",
    color: FAINT,
    spacing: 4,
  });
  drawFittedText(ctx, copy.certificateTitle, center, 158, width - 240, {
    size: 56,
    minSize: 40,
    family: SERIF,
    weight: "400",
    color: INK,
  });
  drawTrackedText(ctx, copy.certificateSubtitle, center, 190, {
    size: 11,
    family: SANS,
    weight: "600",
    color: withAlpha(accent, 0.8),
    spacing: 6,
  });
  drawOrnamentDivider(ctx, center, 216, 170, accent);

  /* 2. 左头像 + 名字 / 中间爱心 / 右头像 + 名字 */
  const avatarDiameter = 132;
  const avatarY = 302;
  const avatarOffset = 215;
  drawAvatar(ctx, input.me, center - avatarOffset, avatarY, avatarDiameter, meImage, accent);
  drawAvatar(
    ctx,
    input.partner,
    center + avatarOffset,
    avatarY,
    avatarDiameter,
    partnerImage,
    accent,
  );

  ctx.save();
  circlePath(ctx, center, avatarY, 34);
  ctx.fillStyle = "rgba(255, 253, 251, 0.94)";
  ctx.fill();
  ctx.restore();
  const heartGradient = ctx.createLinearGradient(
    center - 26,
    avatarY - 26,
    center + 26,
    avatarY + 26,
  );
  heartGradient.addColorStop(0, accent);
  heartGradient.addColorStop(1, accent2);
  fillHeart(ctx, center, avatarY, 54, heartGradient);

  for (const [name, nameX] of [
    [input.me.name, center - avatarOffset],
    [input.partner.name, center + avatarOffset],
  ] as const) {
    drawFittedText(ctx, name, nameX, 396, 210, {
      size: 22,
      minSize: 15,
      maxChars: 10,
      family: SERIF,
      weight: "400",
      color: INK,
    });
  }

  /* 3. 主陈述 */
  const boundDate = coupleCertificateBoundDate(input.relationship, input.now);
  drawFittedText(
    ctx,
    copy.certificateStatement(formatCertificateDateCn(boundDate.getTime())),
    center,
    434,
    width - 220,
    { size: 17, minSize: 13, family: SANS, color: MUTED },
  );

  /* 4. 天数：标签 + 大数字 + 单位，三者基线对齐并整体居中 */
  const days = coupleCertificateDays(input.relationship);
  const daysText = String(days);
  const labelWidth = measureText(ctx, copy.boundPrefix, 16, SANS);
  const numberWidth = measureText(ctx, daysText, 92, DIGIT);
  const unitWidth = measureText(ctx, copy.daysUnit, 18, SANS);
  const gapAfterLabel = 18;
  const gapBeforeUnit = 10;
  const totalWidth = labelWidth + gapAfterLabel + numberWidth + gapBeforeUnit + unitWidth;
  const daysLeft = center - totalWidth / 2;
  const daysBaseline = 570;

  drawText(ctx, copy.boundPrefix, daysLeft, daysBaseline, {
    size: 16,
    family: SANS,
    color: MUTED,
  });
  const numberGradient = ctx.createLinearGradient(
    daysLeft + labelWidth + gapAfterLabel,
    daysBaseline - 78,
    daysLeft + labelWidth + gapAfterLabel + numberWidth,
    daysBaseline + 6,
  );
  numberGradient.addColorStop(0, accent);
  numberGradient.addColorStop(1, accent2);
  // 大数字直接填渐变（drawText 只收纯色，这里单独画）。
  ctx.save();
  setFont(ctx, 92, DIGIT);
  ctx.fillStyle = numberGradient;
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  ctx.fillText(daysText, daysLeft + labelWidth + gapAfterLabel, daysBaseline);
  ctx.restore();

  drawText(
    ctx,
    copy.daysUnit,
    daysLeft + labelWidth + gapAfterLabel + numberWidth + gapBeforeUnit,
    daysBaseline,
    { size: 18, family: SANS, color: MUTED },
  );

  const anniversary = coupleCertificateAnniversaryText(input.relationship);
  if (anniversary) {
    const anniversaryText = `${copy.anniversaryLabel} · ${anniversary}`;
    drawText(ctx, anniversaryText, center, 606, {
      size: 13,
      family: SANS,
      color: MUTED,
      align: "center",
    });
    // 两侧渐隐细线：证书中段留白多，这样一行小字不会孤零零飘在中间。
    const textWidth = measureText(ctx, anniversaryText, 13, SANS);
    const lineY = 601;
    const lineLeft = center - textWidth / 2 - 18;
    const lineRight = center + textWidth / 2 + 18;
    drawFadedRule(ctx, lineRight, lineRight + 84, lineY, accent);
    drawFadedRule(ctx, lineLeft - 84, lineLeft, lineY, accent);
  }

  /* 5. 底部一行：编号 / 颁发日期 / 印章 */
  const serial = coupleCertificateSerial(input.relationship);
  drawText(ctx, `${copy.serialLabel} ${serial}`, 80, 664, {
    size: 12,
    family: SANS,
    weight: "500",
    color: MUTED,
  });
  drawText(
    ctx,
    `${copy.issueLabel} ${formatCertificateDateDot(boundDate.getTime())}`,
    center,
    664,
    { size: 12, family: SANS, color: MUTED, align: "center" },
  );
  drawSeal(ctx, width - 112, 656, 88, accent);

  /* 6. 最底部祝福 + 品牌落款 */
  drawText(ctx, copy.certificateWish, center, 708, {
    size: 13,
    family: SERIF,
    color: MUTED,
    align: "center",
  });
  drawText(ctx, copy.brandFooter, center, 734, {
    size: 11,
    family: SANS,
    color: FAINT,
    align: "center",
  });
}

/* ============================================================
   竖版「恋爱天数卡」900 × 1200
   ============================================================ */

/** 顶部 220px 渐变头图：强调色渐变 + 大爱心水印 + 白色标题。 */
function drawDaysHeader(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  accent: string,
  accent2: string,
): void {
  const headerHeight = 220;
  ctx.save();
  roundRectPath(ctx, 0, 0, width, height, CARD_RADIUS);
  ctx.clip();

  const gradient = ctx.createLinearGradient(0, 0, width, headerHeight);
  gradient.addColorStop(0, accent);
  gradient.addColorStop(1, accent2);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, width, headerHeight);

  // 大爱心水印：右侧露出半个，像是印在纸上的暗纹。
  ctx.save();
  ctx.translate(width * 0.82, headerHeight * 0.5);
  ctx.rotate(-0.2);
  fillHeart(ctx, 0, 0, 230, "rgba(255, 255, 255, 0.11)");
  fillHeart(ctx, -150, -58, 64, "rgba(255, 255, 255, 0.07)");
  ctx.restore();

  // 头图底部一条高光，收住渐变。
  ctx.fillStyle = "rgba(255, 255, 255, 0.16)";
  ctx.fillRect(0, headerHeight - 1, width, 1);
  ctx.restore();

  const center = width / 2;
  drawFittedText(ctx, COUPLE_CERTIFICATE_COPY.daysCardTitle, center, 106, width - 220, {
    size: 34,
    minSize: 25,
    family: SERIF,
    weight: "600",
    color: "#FFFFFF",
  });
  drawTrackedText(ctx, COUPLE_CERTIFICATE_COPY.daysCardSubtitle, center, 140, {
    size: 10,
    family: SANS,
    weight: "600",
    color: "rgba(255, 255, 255, 0.72)",
    spacing: 5,
  });
}

function drawDaysCard(
  ctx: CanvasRenderingContext2D,
  input: CoupleCertificateRenderInput,
  accent: string,
  accent2: string,
  meImage: HTMLImageElement | null,
  partnerImage: HTMLImageElement | null,
): void {
  const width = 900;
  const height = 1200;
  const center = width / 2;
  const copy = COUPLE_CERTIFICATE_COPY;

  drawPaperBase(ctx, width, height, accent);
  drawDaysHeader(ctx, width, height, accent, accent2);
  drawFrame(ctx, width, height, accent, {
    tl: "rgba(255, 255, 255, 0.42)",
    tr: "rgba(255, 255, 255, 0.42)",
    bl: withAlpha(accent, 0.3),
    br: withAlpha(accent, 0.3),
  });

  /* 1. 天数主体：标签居中 → 220px 大数字居中 → 单位在数字右侧基线对齐 */
  drawText(ctx, copy.boundPrefix, center, 342, {
    size: 18,
    family: SANS,
    color: MUTED,
    align: "center",
  });

  const days = coupleCertificateDays(input.relationship);
  const daysText = String(days);
  const numberBaseline = 580;
  const numberWidth = measureText(ctx, daysText, 220, DIGIT);
  const numberLeft = center - numberWidth / 2;
  const numberGradient = ctx.createLinearGradient(
    numberLeft,
    numberBaseline - 175,
    numberLeft + numberWidth,
    numberBaseline + 10,
  );
  numberGradient.addColorStop(0, accent);
  numberGradient.addColorStop(0.6, accent);
  numberGradient.addColorStop(1, accent2);
  ctx.save();
  setFont(ctx, 220, DIGIT);
  ctx.fillStyle = numberGradient;
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  ctx.fillText(daysText, numberLeft, numberBaseline);
  ctx.restore();
  drawText(ctx, copy.daysUnit, center + numberWidth / 2 + 10, numberBaseline, {
    size: 26,
    family: SANS,
    color: MUTED,
  });

  /* 2. 双头像叠压 8px + 中间小爱心 */
  const avatarDiameter = 104;
  const avatarY = 704;
  const avatarOffset = (avatarDiameter - 8) / 2;
  drawAvatar(ctx, input.me, center - avatarOffset, avatarY, avatarDiameter, meImage, accent);
  drawAvatar(
    ctx,
    input.partner,
    center + avatarOffset,
    avatarY,
    avatarDiameter,
    partnerImage,
    accent,
  );
  ctx.save();
  circlePath(ctx, center, avatarY, 20);
  ctx.fillStyle = "rgba(255, 253, 251, 0.98)";
  ctx.fill();
  const heartGradient = ctx.createLinearGradient(
    center - 12,
    avatarY - 12,
    center + 12,
    avatarY + 12,
  );
  heartGradient.addColorStop(0, accent);
  heartGradient.addColorStop(1, accent2);
  fillHeart(ctx, center, avatarY, 22, heartGradient);
  ctx.restore();

  /* 3. 名字行：林一 ♥ 苏晚（名字长自动缩，中间是画出来的爱心） */
  const nameBaseline = 806;
  const gapToHeart = 18;
  const fittedMe = fitTextLine(ctx, input.me.name, 210, {
    size: 24,
    minSize: 16,
    maxChars: 10,
    family: SERIF,
    weight: "400",
  });
  const fittedPartner = fitTextLine(ctx, input.partner.name, 210, {
    size: 24,
    minSize: 16,
    maxChars: 10,
    family: SERIF,
    weight: "400",
  });
  const meWidth = measureText(ctx, fittedMe.text, fittedMe.size, SERIF, "400");
  const partnerWidth = measureText(
    ctx,
    fittedPartner.text,
    fittedPartner.size,
    SERIF,
    "400",
  );
  const heartGap = 24;
  const totalNameWidth =
    meWidth + gapToHeart + heartGap + gapToHeart + partnerWidth;
  const nameLeft = center - totalNameWidth / 2;
  drawText(ctx, fittedMe.text, nameLeft, nameBaseline, {
    size: fittedMe.size,
    family: SERIF,
    weight: "400",
    color: INK,
  });
  fillHeart(
    ctx,
    nameLeft + meWidth + gapToHeart + heartGap / 2,
    nameBaseline - 8,
    17,
    withAlpha(accent, 0.75),
  );
  drawText(
    ctx,
    fittedPartner.text,
    nameLeft + meWidth + gapToHeart + heartGap + gapToHeart,
    nameBaseline,
    { size: fittedPartner.size, family: SERIF, weight: "400", color: INK },
  );

  /* 4. 开始日期 + 纪念日 chip */
  const boundDate = coupleCertificateBoundDate(input.relationship, input.now);
  drawText(
    ctx,
    copy.boundDateLabel(formatCertificateDateDot(boundDate.getTime())),
    center,
    854,
    { size: 15, family: SANS, color: MUTED, align: "center" },
  );

  const anniversary = coupleCertificateAnniversaryText(input.relationship);
  if (anniversary) {
    const chipText = `${copy.anniversaryLabel} · ${anniversary}`;
    const chipTextWidth = measureText(ctx, chipText, 14, SANS, "500");
    const chipWidth = chipTextWidth + 44;
    const chipHeight = 34;
    const chipTop = 878;
    ctx.save();
    roundRectPath(
      ctx,
      center - chipWidth / 2,
      chipTop,
      chipWidth,
      chipHeight,
      chipHeight / 2,
    );
    ctx.fillStyle = withAlpha(accent, 0.08);
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = withAlpha(accent, 0.2);
    ctx.stroke();
    ctx.restore();
    drawText(ctx, chipText, center, chipTop + 22, {
      size: 14,
      family: SANS,
      weight: "500",
      color: withAlpha(accent, 0.92),
      align: "center",
    });
  }

  /* 5. 引号句 */
  drawText(ctx, `「${copy.daysCardQuote}」`, center, 972, {
    size: 20,
    family: SERIF,
    color: MUTED,
    align: "center",
  });

  /* 6. 装饰：细分割线 + 左右半透明爱心 / 点点，填住中下段留白 */
  ctx.save();
  const dividerGradient = ctx.createLinearGradient(140, 0, width - 140, 0);
  dividerGradient.addColorStop(0, withAlpha(accent, 0));
  dividerGradient.addColorStop(0.5, withAlpha(accent, 0.16));
  dividerGradient.addColorStop(1, withAlpha(accent, 0));
  ctx.strokeStyle = dividerGradient;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(140, 1014);
  ctx.lineTo(width - 140, 1014);
  ctx.stroke();
  ctx.restore();

  fillHeart(ctx, 92, 1046, 28, withAlpha(accent, 0.2));
  fillHeart(ctx, width - 92, 1046, 28, withAlpha(accent, 0.2));
  fillHeart(ctx, 128, 1052, 12, withAlpha(accent, 0.12));
  fillHeart(ctx, width - 128, 1052, 12, withAlpha(accent, 0.12));
  ctx.save();
  ctx.fillStyle = withAlpha(accent, 0.18);
  for (const offset of [-14, 0, 14]) {
    circlePath(ctx, center + offset, 1046, 2.2);
    ctx.fill();
  }
  ctx.restore();

  /* 7. 底部：卡号 / 小印章 / 隐私说明 */
  const serial = coupleCertificateSerial(input.relationship);
  drawText(ctx, `${copy.daysSerialLabel} ${serial}`, 72, 1098, {
    size: 11,
    family: SANS,
    weight: "500",
    color: FAINT,
  });
  drawSeal(ctx, width - 104, 1082, 56, accent);
  drawFittedText(ctx, copy.privacyNote, center, 1142, width - 180, {
    size: 11,
    minSize: 9,
    family: SANS,
    color: FAINT,
  });
}

/* ============================================================
   对外接口
   ============================================================ */

/** 逻辑尺寸（未 ×exportScale）。 */
export function coupleCertificateCanvasSize(variant: CoupleCertificateVariant): {
  width: number;
  height: number;
} {
  const spec = coupleCertificateVariant(variant);
  return { width: spec.width, height: spec.height };
}

/** 每张 canvas 自己的渲染序号：异步头像回来时用它判断这一轮是否已经过期。 */
const canvasRenderTokens = new WeakMap<HTMLCanvasElement, number>();

type DrawPass = {
  meImage: HTMLImageElement | null;
  partnerImage: HTMLImageElement | null;
};

function drawCertificatePass(
  canvas: HTMLCanvasElement,
  input: CoupleCertificateRenderInput,
  accent: string,
  accent2: string,
  pass: DrawPass,
): void {
  const spec = coupleCertificateVariant(input.variant);
  const scale = spec.exportScale;
  canvas.width = spec.width * scale;
  canvas.height = spec.height * scale;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("couple certificate: 2d context unavailable");
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.clearRect(0, 0, spec.width, spec.height);
  if (input.variant === "days") {
    drawDaysCard(ctx, input, accent, accent2, pass.meImage, pass.partnerImage);
  } else {
    drawCertificate(ctx, input, accent, accent2, pass.meImage, pass.partnerImage);
  }
}

/**
 * 在传入的 canvas 上绘制证书（canvas.width/height 会被设置为逻辑尺寸 ×2）。
 * 头像加载失败 / 超时回落为「配色圆 + 名字首字」，不抛错、不卡住渲染。
 */
export async function renderCoupleCertificate(
  canvas: HTMLCanvasElement,
  input: CoupleCertificateRenderInput,
): Promise<void> {
  const token = (canvasRenderTokens.get(canvas) ?? 0) + 1;
  canvasRenderTokens.set(canvas, token);

  const accent = normalizeAccent(input.accent, "#D23662");
  const accent2 = normalizeAccent(input.accent2, "#EF6C93");

  // 第一遍同步绘制：头像用缓存（没有就占位），保证打开 / 切换立刻看得见内容。
  const meImage = cachedAvatar(input.me.avatarUrl);
  const partnerImage = cachedAvatar(input.partner.avatarUrl);
  drawCertificatePass(canvas, input, accent, accent2, { meImage, partnerImage });

  // 第二遍等头像：成功或超时（1.2s）后补画；期间用户看到的是占位版，不会白屏。
  const [loadedMe, loadedPartner] = await Promise.all([
    loadAvatarImage(input.me.avatarUrl),
    loadAvatarImage(input.partner.avatarUrl),
  ]);
  if (canvasRenderTokens.get(canvas) !== token) return;
  if (loadedMe === meImage && loadedPartner === partnerImage) return;

  drawCertificatePass(canvas, input, accent, accent2, {
    meImage: loadedMe,
    partnerImage: loadedPartner,
  });
}
