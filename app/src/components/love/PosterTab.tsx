import { useEffect, useRef, useState } from "react";
import {
  LOVE_POSTER_HEIGHT,
  LOVE_POSTER_STORAGE_KEY,
  LOVE_POSTER_TEMPLATES,
  LOVE_POSTER_TEXTS,
  LOVE_POSTER_TITLE_MAX,
  LOVE_POSTER_WIDTH,
  LOVE_SPACE_EYEBROW,
  loveCityDistance,
  loveDayKey,
  loveDistanceLabel,
  lovePosterDayLine,
  lovePosterFileName,
  lovePosterTemplate,
  loveReachedMilestones,
  type LovePosterTemplate,
  type LovePosterTemplateId,
  type LoveSpaceInfo,
} from "../../../../shared/love.ts";
import type { User } from "../../types.ts";
import { Icon } from "../Icon";
import { LoveCard } from "./common";

type Props = {
  me: User;
  info: LoveSpaceInfo;
  /** 双方最近一次打卡城市：异地恋模板画两座城市和一条虚线时用。 */
  cities: { mine: string | null; partner: string | null } | null;
  onNotice: (text: string) => void;
};

/**
 * 海报 canvas 里用的字体栈：和页面同一套系统中文字体，避免 1080 宽下中文
 * 被回退成奇怪的字体或直接被裁掉。canvas 不认 CSS 变量，这里必须是字面量。
 */
const POSTER_FONT =
  '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", -apple-system, BlinkMacSystemFont, "Helvetica Neue", sans-serif';

/** 上次选的模板记在本机：下次进来还是同一套配色。读坏了就回落到第一套。 */
function readStoredTemplate(): LovePosterTemplateId {
  try {
    return lovePosterTemplate(localStorage.getItem(LOVE_POSTER_STORAGE_KEY)).id;
  } catch {
    return LOVE_POSTER_TEMPLATES[0].id;
  }
}

function rememberTemplate(id: LovePosterTemplateId) {
  try {
    localStorage.setItem(LOVE_POSTER_STORAGE_KEY, id);
  } catch {
    // 隐私模式 / 存储已满：记不住模板不影响生成海报。
  }
}

/** 浏览器支不支持「分享文件」（桌面 Safari/Chrome 大多不支持，按钮直接隐藏）。 */
function canSharePosterFiles(): boolean {
  if (typeof navigator === "undefined" || typeof File === "undefined") return false;
  if (typeof navigator.canShare !== "function") return false;
  try {
    return navigator.canShare({
      files: [new File(["paopao"], "paopao.png", { type: "image/png" })],
    });
  } catch {
    return false;
  }
}

/** 可复现的伪随机：每次重绘的装饰位置一样，不会闪。 */
function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function paintHeart(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
) {
  const half = size / 2;
  ctx.beginPath();
  ctx.moveTo(x, y + half * 0.32);
  ctx.bezierCurveTo(x, y, x - half, y, x - half, y + half * 0.34);
  ctx.bezierCurveTo(x - half, y + half * 0.72, x - half * 0.16, y + half, x, y + half);
  ctx.bezierCurveTo(x + half * 0.16, y + half, x + half, y + half * 0.72, x + half, y + half * 0.34);
  ctx.bezierCurveTo(x + half, y, x, y, x, y + half * 0.32);
  ctx.closePath();
}

function paintSparkle(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
) {
  ctx.beginPath();
  ctx.moveTo(x, y - size);
  ctx.quadraticCurveTo(x, y, x + size, y);
  ctx.quadraticCurveTo(x, y, x, y + size);
  ctx.quadraticCurveTo(x, y, x - size, y);
  ctx.quadraticCurveTo(x, y, x, y - size);
  ctx.closePath();
}

/** 背景装饰：每套模板一种气质，全部低透明度，不抢文字。 */
function drawDecoration(
  ctx: CanvasRenderingContext2D,
  template: LovePosterTemplate,
) {
  const W = LOVE_POSTER_WIDTH;
  const H = LOVE_POSTER_HEIGHT;
  const random = seededRandom(
    template.deco === "hearts"
      ? 20250520
      : template.deco === "stars"
        ? 1314
        : template.deco === "clouds"
          ? 520
          : 8848,
  );
  ctx.save();
  if (template.deco === "hearts") {
    for (let index = 0; index < 16; index += 1) {
      const x = 70 + random() * (W - 140);
      const y = 90 + random() * (H - 180);
      // 中间留给文字：心形只落在上下两条带和左右留白里。
      const inQuietBand = y > 380 && y < 1080;
      const inSide = x < 170 || x > W - 170;
      if (inQuietBand && !inSide) continue;
      ctx.globalAlpha = 0.16 + random() * 0.12;
      ctx.fillStyle = random() > 0.45 ? template.soft : template.accent;
      paintHeart(ctx, x, y, 22 + random() * 40);
      ctx.fill();
    }
  } else if (template.deco === "stars") {
    for (let index = 0; index < 90; index += 1) {
      const x = random() * W;
      const y = random() * H;
      const radius = 1 + random() * 2.2;
      ctx.globalAlpha = 0.25 + random() * 0.55;
      ctx.fillStyle = "#FFFFFF";
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      ctx.fill();
    }
    for (let index = 0; index < 7; index += 1) {
      const x = 80 + random() * (W - 160);
      const y = 120 + random() * (H - 240);
      ctx.globalAlpha = 0.5 + random() * 0.3;
      ctx.fillStyle = index % 2 === 0 ? template.accent : template.ink;
      paintSparkle(ctx, x, y, 7 + random() * 12);
      ctx.fill();
    }
  } else if (template.deco === "clouds") {
    for (let index = 0; index < 7; index += 1) {
      const x = 90 + random() * (W - 180);
      const y = index < 3 ? 80 + random() * 220 : H - 120 - random() * 300;
      const width = 200 + random() * 260;
      ctx.globalAlpha = 0.24 + random() * 0.2;
      ctx.fillStyle = index % 2 === 0 ? template.soft : "#FFFFFF";
      ctx.beginPath();
      ctx.ellipse(x, y, width / 2, 34 + random() * 26, 0, 0, Math.PI * 2);
      ctx.ellipse(x + width * 0.24, y - 20, width * 0.34, 28 + random() * 18, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  } else {
    // 异地恋：淡淡的经纬网格 + 底部的城市光点，像一张夜空下的地图。
    ctx.globalAlpha = 0.1;
    ctx.strokeStyle = template.ink;
    ctx.lineWidth = 1.5;
    for (let row = 1; row < 8; row += 1) {
      ctx.beginPath();
      ctx.moveTo(0, (H / 8) * row);
      ctx.lineTo(W, (H / 8) * row);
      ctx.stroke();
    }
    for (let column = 1; column < 6; column += 1) {
      ctx.beginPath();
      ctx.moveTo((W / 6) * column, 0);
      ctx.lineTo((W / 6) * column, H);
      ctx.stroke();
    }
  }
  ctx.restore();
}

/** 标题自适应字号：1080 宽下中文标题绝不能溢出，超长就一级级缩小。 */
function fitTitleSize(
  ctx: CanvasRenderingContext2D,
  title: string,
  maxWidth: number,
): number {
  let size = 96;
  while (size > 42) {
    ctx.font = `700 ${size}px ${POSTER_FONT}`;
    if (ctx.measureText(title).width <= maxWidth) return size;
    size -= 4;
  }
  return 42;
}

function drawCenteredText(
  ctx: CanvasRenderingContext2D,
  text: string,
  y: number,
  font: string,
  color: string,
) {
  ctx.font = font;
  ctx.fillStyle = color;
  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";
  ctx.fillText(text, LOVE_POSTER_WIDTH / 2, y);
}

/** 中部装饰：爱心 / 星星 / 云朵各一个不抢字的图形（异地恋模板由路线代替）。 */
function drawCenterMotif(
  ctx: CanvasRenderingContext2D,
  template: LovePosterTemplate,
) {
  const W = LOVE_POSTER_WIDTH;
  ctx.save();
  if (template.deco === "hearts") {
    ctx.globalAlpha = 0.14;
    ctx.fillStyle = template.accent;
    paintHeart(ctx, W / 2, 1010, 190);
    ctx.fill();
  } else if (template.deco === "stars") {
    ctx.globalAlpha = 0.6;
    ctx.fillStyle = template.accent;
    paintSparkle(ctx, W / 2, 1050, 34);
    ctx.fill();
    ctx.globalAlpha = 0.32;
    paintSparkle(ctx, W / 2 - 150, 1000, 16);
    ctx.fill();
    paintSparkle(ctx, W / 2 + 160, 1010, 12);
    ctx.fill();
  } else if (template.deco === "clouds") {
    ctx.globalAlpha = 0.34;
    ctx.fillStyle = template.soft;
    ctx.beginPath();
    ctx.ellipse(W / 2, 1040, 230, 46, 0, 0, Math.PI * 2);
    ctx.ellipse(W / 2 - 120, 1024, 120, 34, 0, 0, Math.PI * 2);
    ctx.ellipse(W / 2 + 130, 1026, 100, 30, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

/** 异地恋模板：两座城市 + 一条虚线 + 距离。没有城市就不画。 */
function drawRoute(
  ctx: CanvasRenderingContext2D,
  template: LovePosterTemplate,
  cities: { mine: string | null; partner: string | null } | null,
) {
  if (!cities) return;
  const mine = cities.mine;
  const partner = cities.partner;
  if (!mine && !partner) return;
  const W = LOVE_POSTER_WIDTH;
  const y = 990;
  const leftX = 250;
  const rightX = W - 250;
  ctx.save();
  ctx.strokeStyle = template.accent;
  ctx.globalAlpha = 0.62;
  ctx.lineWidth = 4;
  ctx.setLineDash([14, 16]);
  ctx.beginPath();
  ctx.moveTo(leftX + 26, y + 6);
  ctx.quadraticCurveTo(W / 2, y - 90, rightX - 26, y + 6);
  ctx.stroke();
  ctx.setLineDash([]);

  // 两端的城市光点 + 光晕
  for (const x of [leftX, rightX]) {
    ctx.globalAlpha = 0.16;
    ctx.fillStyle = template.accent;
    ctx.beginPath();
    ctx.arc(x, y + 6, 34, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.fillStyle = template.accent;
    ctx.beginPath();
    ctx.arc(x, y + 6, 11, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 0.9;
    ctx.fillStyle = template.ink;
    ctx.beginPath();
    ctx.arc(x, y + 6, 4.5, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.globalAlpha = 1;
  ctx.fillStyle = template.ink;
  ctx.font = `600 36px ${POSTER_FONT}`;
  ctx.textAlign = "center";
  ctx.fillText(mine || "我", leftX, y + 96);
  ctx.fillText(partner || "TA", rightX, y + 96);

  const distance = loveDistanceLabel(loveCityDistance(mine, partner));
  if (distance) {
    ctx.font = `600 32px ${POSTER_FONT}`;
    const width = ctx.measureText(distance).width + 48;
    ctx.fillStyle = template.soft;
    ctx.globalAlpha = 0.9;
    ctx.beginPath();
    ctx.roundRect(W / 2 - width / 2, y - 94, width, 56, 28);
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.fillStyle = template.ink;
    ctx.fillText(distance, W / 2, y - 55);
  }
  ctx.restore();
}

type DrawOptions = {
  template: LovePosterTemplate;
  title: string;
  days: number;
  anniversary: string | null;
  myName: string;
  partnerName: string;
  cities: { mine: string | null; partner: string | null } | null;
};

/** 整张海报的绘制入口：1080×1440，纯客户端 canvas，不经过服务端。 */
function drawPoster(canvas: HTMLCanvasElement, options: DrawOptions) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const { template, title, days, anniversary, myName, partnerName, cities } = options;
  const W = LOVE_POSTER_WIDTH;
  const H = LOVE_POSTER_HEIGHT;

  ctx.clearRect(0, 0, W, H);
  const background = ctx.createLinearGradient(0, 0, 0, H);
  background.addColorStop(0, template.background[0]);
  background.addColorStop(1, template.background[1]);
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, W, H);

  drawDecoration(ctx, template);

  // ---- 上半部分：COUPLE SPACE / 第 N 天 / 两个名字 ----
  drawCenteredText(
    ctx,
    LOVE_SPACE_EYEBROW,
    168,
    `600 26px ${POSTER_FONT}`,
    template.accent,
  );

  drawCenteredText(
    ctx,
    lovePosterDayLine(days),
    300,
    `700 62px ${POSTER_FONT}`,
    template.ink,
  );

  drawCenteredText(
    ctx,
    `${myName}  ♥  ${partnerName}`,
    382,
    `600 40px ${POSTER_FONT}`,
    template.accent,
  );

  // 分割线 + 中间的小爱心
  ctx.save();
  ctx.globalAlpha = 0.5;
  ctx.strokeStyle = template.sub;
  ctx.lineWidth = 2;
  for (const direction of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(W / 2 + direction * 34, 445);
    ctx.lineTo(W / 2 + direction * 170, 445);
    ctx.stroke();
  }
  ctx.globalAlpha = 0.85;
  ctx.fillStyle = template.accent;
  paintHeart(ctx, W / 2 - 11, 432, 22);
  ctx.fill();
  ctx.restore();

  // ---- 中部：主标题（超长自动缩字号） ----
  const titleText = (title.trim() || LOVE_POSTER_TEXTS[0]).slice(
    0,
    LOVE_POSTER_TITLE_MAX,
  );
  const titleSize = fitTitleSize(ctx, titleText, W - 200);
  drawCenteredText(
    ctx,
    titleText,
    660,
    `700 ${titleSize}px ${POSTER_FONT}`,
    template.ink,
  );

  // ---- 纪念日 ----
  const anniversaryText = anniversary
    ? `纪念日 · ${anniversary.replace(/-/g, ".")}`
    : "每一天都值得纪念";
  drawCenteredText(
    ctx,
    anniversaryText,
    742,
    `500 30px ${POSTER_FONT}`,
    template.sub,
  );

  if (template.deco === "route") {
    drawRoute(ctx, template, cities);
  } else {
    drawCenterMotif(ctx, template);
  }

  // ---- 底部品牌 ----
  drawCenteredText(
    ctx,
    "paoapo · 两个人的秘密基地",
    1322,
    `500 28px ${POSTER_FONT}`,
    template.sub,
  );
  drawCenteredText(
    ctx,
    loveDayKey(Date.now()).replace(/-/g, "."),
    1364,
    `400 22px ${POSTER_FONT}`,
    template.sub,
  );
}

/**
 * 纪念日海报：纯客户端 canvas（1080×1440），可选模板 / 标题 / 天数，
 * 支持保存图片 / Web Share / 换一换。海报不上传、不落库，只留在本机。
 */
export function PosterTab({ me, info, cities, onNotice }: Props) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [templateId, setTemplateId] = useState<LovePosterTemplateId>(() =>
    readStoredTemplate(),
  );
  const [title, setTitle] = useState(LOVE_POSTER_TEXTS[0]);
  const [dayOverride, setDayOverride] = useState<number | null>(null);
  const [busy, setBusy] = useState<"save" | "share" | null>(null);
  const [canShare] = useState(canSharePosterFiles);

  const template = lovePosterTemplate(templateId);
  const days = dayOverride ?? info.days;
  const milestones = loveReachedMilestones(info.days);

  // 任何一项变化都重绘：模板（点选）/ 标题（实时）/ 天数（里程碑）/ 城市（实时）。
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    drawPoster(canvas, {
      template: lovePosterTemplate(templateId),
      title,
      days,
      anniversary: info.anniversary,
      myName: me.name,
      partnerName: info.partner.name,
      cities,
    });
  }, [
    templateId,
    title,
    days,
    info.anniversary,
    info.partner.name,
    me.name,
    cities,
  ]);

  const chooseTemplate = (nextId: LovePosterTemplateId) => {
    setTemplateId(nextId);
    rememberTemplate(nextId);
  };

  const shuffle = () => {
    // 随机换到「不等于当前」的另一套模板；只有 4 套，循环找最省事。
    if (LOVE_POSTER_TEMPLATES.length < 2) return;
    let nextId = templateId;
    for (let attempt = 0; attempt < 8 && nextId === templateId; attempt += 1) {
      nextId =
        LOVE_POSTER_TEMPLATES[
          Math.floor(Math.random() * LOVE_POSTER_TEMPLATES.length)
        ].id;
    }
    chooseTemplate(nextId);
  };

  const posterBlob = (): Promise<Blob | null> =>
    new Promise((resolve) => {
      const canvas = canvasRef.current;
      if (!canvas) {
        resolve(null);
        return;
      }
      canvas.toBlob((blob) => resolve(blob), "image/png");
    });

  const fileName = () =>
    lovePosterFileName({
      myName: me.name,
      partnerName: info.partner.name,
      days,
      templateId,
    });

  const save = async () => {
    if (busy) return;
    setBusy("save");
    try {
      const blob = await posterBlob();
      if (!blob) throw new Error("海报生成失败，请重试");
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = fileName();
      document.body.appendChild(link);
      link.click();
      link.remove();
      // 给下载留一点时间再回收 URL，避免 Safari 还没读完就被释放。
      window.setTimeout(() => URL.revokeObjectURL(url), 1500);
      onNotice("海报已保存到下载文件夹");
    } catch (err) {
      onNotice(err instanceof Error ? err.message : "保存失败，请重试");
    } finally {
      setBusy(null);
    }
  };

  const share = async () => {
    if (busy) return;
    setBusy("share");
    try {
      const blob = await posterBlob();
      if (!blob) throw new Error("海报生成失败，请重试");
      const file = new File([blob], fileName(), { type: "image/png" });
      if (!navigator.canShare?.({ files: [file] })) {
        throw new Error("当前浏览器不支持直接分享，请先保存图片");
      }
      await navigator.share({
        files: [file],
        title: lovePosterDayLine(days),
        text: lovePosterDayLine(days),
      });
    } catch (err) {
      // 用户在系统分享面板里点取消不算失败，不弹提示。
      if (err instanceof DOMException && err.name === "AbortError") return;
      onNotice(err instanceof Error ? err.message : "分享失败，请先保存图片");
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="love-tab-body">
      <div className="love-poster-layout">
        <div className="love-poster-preview">
          <canvas
            ref={canvasRef}
            width={LOVE_POSTER_WIDTH}
            height={LOVE_POSTER_HEIGHT}
            className="love-poster-canvas"
            data-testid="love-poster-canvas"
            aria-label="纪念日海报预览"
          />
          <p className="love-poster-caption">
            {loveDayLineText(days, info.anniversary)}
          </p>
        </div>

        <div className="love-poster-controls">
          <LoveCard title="模板" hint={template.hint} icon="poster">
            <div className="love-poster-templates">
              {LOVE_POSTER_TEMPLATES.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`love-poster-template${
                    item.id === templateId ? " active" : ""
                  }`}
                  aria-pressed={item.id === templateId}
                  data-testid={`love-poster-template-${item.id}`}
                  onClick={() => chooseTemplate(item.id)}
                >
                  <span
                    className="love-poster-swatch"
                    style={{
                      background: `linear-gradient(135deg, ${item.background[0]}, ${item.background[1]})`,
                      borderColor: item.accent,
                    }}
                    aria-hidden="true"
                  />
                  <b>{item.label}</b>
                </button>
              ))}
            </div>
          </LoveCard>

          <LoveCard title="标题" hint={`最多 ${LOVE_POSTER_TITLE_MAX} 个字`} icon="spark">
            <div className="love-chip-row">
              {LOVE_POSTER_TEXTS.map((text) => (
                <button
                  key={text}
                  type="button"
                  className={`love-chip${title === text ? " active" : ""}`}
                  aria-pressed={title === text}
                  data-testid="love-poster-title-preset"
                  onClick={() => setTitle(text)}
                >
                  {text}
                </button>
              ))}
            </div>
            <input
              className="love-input"
              type="text"
              value={title}
              maxLength={LOVE_POSTER_TITLE_MAX}
              placeholder={LOVE_POSTER_TEXTS[0]}
              aria-label="海报标题"
              data-testid="love-poster-title"
              onChange={(event) => setTitle(event.target.value)}
            />
            <p className="love-note">
              标题最多 {LOVE_POSTER_TITLE_MAX} 个字，太长会自动缩小字号，不会溢出。
            </p>
          </LoveCard>

          {milestones.length > 0 ? (
            <LoveCard
              title="海报天数"
              hint={
                dayOverride === null
                  ? "已经走过的里程碑"
                  : "点一下换个天数"
              }
              icon="calendar"
            >
              <div className="love-chip-row">
                {milestones.map((milestone) => (
                  <button
                    key={milestone.days}
                    type="button"
                    className={`love-chip${
                      days === milestone.days ? " active" : ""
                    }`}
                    aria-pressed={days === milestone.days}
                    onClick={() => setDayOverride(milestone.days)}
                  >
                    第 {milestone.days} 天
                  </button>
                ))}
                {dayOverride !== null ? (
                  <button
                    type="button"
                    className="love-chip"
                    onClick={() => setDayOverride(null)}
                  >
                    回到今天
                  </button>
                ) : null}
              </div>
              <p className="love-note">
                点一下里程碑，海报上的「在一起的 第 N 天」会跟着变。
              </p>
            </LoveCard>
          ) : null}

          <div className="love-poster-actions">
            <button
              className="primary-btn"
              type="button"
              data-testid="love-poster-save"
              disabled={busy !== null}
              onClick={() => void save()}
            >
              <Icon name="download" size={16} />
              {busy === "save" ? "正在生成…" : "保存图片"}
            </button>
            {canShare ? (
              <button
                className="ghost-btn"
                type="button"
                data-testid="love-poster-share"
                disabled={busy !== null}
                onClick={() => void share()}
              >
                <Icon name="link" size={15} />
                {busy === "share" ? "正在分享…" : "分享"}
              </button>
            ) : null}
            <button
              className="ghost-btn"
              type="button"
              data-testid="love-poster-shuffle"
              onClick={shuffle}
            >
              <Icon name="shuffle" size={15} />
              换一换
            </button>
          </div>
          <p className="love-note">
            海报只在你的设备上生成，不会上传，也不会出现在朋友圈。
          </p>
        </div>
      </div>
    </div>
  );
}

/** 预览下方的说明：在一起第 N 天 + 纪念日。 */
function loveDayLineText(days: number, anniversary: string | null): string {
  const base = lovePosterDayLine(days);
  return anniversary
    ? `${base} · 纪念日 ${anniversary.replace(/-/g, ".")}`
    : base;
}
