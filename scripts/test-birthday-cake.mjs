/**
 * 「氧惢生日快乐」聊天特效 · 真实 App 端到端验收
 *
 * 验收目标（和需求原话一一对应）：
 *  1. 在聊天输入框发送「氧惢生日快乐」（带不带「小」、放在句子里都行），聊天框出现专属特效；
 *  2. 特效里有一行大大的口令字样（按用户实际发的写法）；
 *  3. 有一个大大的两层生日蛋糕（5 根蜡烛、奶油、草莓、HAPPY BIRTHDAY）；
 *  4. 蛋糕四周有烟花：canvas 上真的有彩色火星、纸屑，不是一张静态图；
 *  5. 只认这个名字的口令：「生日快乐」这类散词仍然走原来的轻量烟花，不触发大特效；
 *  6. 浮层不挡点击（播放中输入框、侧栏都能用），约 7.8 秒后自动收尾卸载；
 *  7. 切走会话立即停止，不在别的聊天里继续播；
 *  8. 浅色 / 深色 / 手机 390×844 / 减少动态效果 四套环境都成立；
 *  9. 全程 0 pageerror、0 console.error。
 *
 * 自带独立服务（不碰 8788 / 18833 / 18948 等已有端口）：
 *  - 端口默认 18949，独立 DB .data/birthday-cake-e2e.db；
 *  - 独立构建目录 .cache/birthday-cake-dist（缺失才构建，BC_REBUILD=1 强制重建）；
 *  - 日志 .cache/birthday-cake-logs/，截图 shots/birthday-cake/app-*.png。
 *
 * Usage（仓库根目录）：
 *   PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" node scripts/test-birthday-cake.mjs
 */
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";

/* ══════════════════════════ 运行时准备 ══════════════════════════ */

const root = process.cwd();
if (!existsSync(path.join(root, "scripts", "build.mjs"))) {
  throw new Error(`请在仓库根目录运行本脚本（当前 ${root}）`);
}
if (!process.env.PLAYWRIGHT_BROWSERS_PATH) {
  const localBrowsers = path.join(root, ".playwright-browsers");
  if (existsSync(localBrowsers)) process.env.PLAYWRIGHT_BROWSERS_PATH = localBrowsers;
}
const { chromium } = await import("playwright");

const PORT = Number(process.env.BC_PORT ?? 18949);
const base = `http://127.0.0.1:${PORT}`;
const dbPath = path.join(root, ".data", "birthday-cake-e2e.db");
// 默认用独立构建目录；BC_STATIC_DIR=dist 时可直接验收正式构建产物。
const staticDir = path.resolve(root, process.env.BC_STATIC_DIR ?? ".cache/birthday-cake-dist");
const buildDir = path.relative(root, staticDir);
const logDir = path.join(root, ".cache", "birthday-cake-logs");
const serverLogPath = path.join(logDir, "server.log");
const shotDir = path.join(root, "shots", "birthday-cake");
const detailPath = path.join(logDir, "e2e-summary.json");

await mkdir(logDir, { recursive: true });
await mkdir(shotDir, { recursive: true });

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/* ══════════════════════════ 断言 / 记录 ══════════════════════════ */

const failures = [];
const errors = [];
const checks = [];
const shots = [];
function check(condition, name, detail) {
  if (condition) {
    checks.push(name);
    console.log(`  ✔ ${name}`);
    return true;
  }
  const message = detail ? `${name}（${detail}）` : name;
  failures.push(message);
  console.log(`  ✘ ${message}`);
  return false;
}

/* ══════════════════════════ 构建 / 服务 ══════════════════════════ */

async function ensureBuild() {
  const indexHtml = path.join(staticDir, "index.html");
  if (process.env.BC_SKIP_BUILD === "1") {
    if (!existsSync(indexHtml)) {
      throw new Error(`BC_SKIP_BUILD=1 但构建产物不存在：${buildDir}/index.html`);
    }
    console.log(`  跳过构建，直接验收 ${buildDir}/index.html（BC_SKIP_BUILD=1）`);
    return;
  }
  if (existsSync(indexHtml) && process.env.BC_REBUILD !== "1") {
    console.log(`  复用构建产物 ${buildDir}/（BC_REBUILD=1 可强制重建）`);
    return;
  }
  console.log(`  构建前端 → BUILD_OUT=${buildDir}`);
  execFileSync(process.execPath, ["scripts/build.mjs"], {
    cwd: root,
    env: { ...process.env, BUILD_OUT: buildDir },
    stdio: "inherit",
  });
}

async function isServerUp() {
  try {
    const response = await fetch(`${base}/api/health`);
    return response.ok;
  } catch {
    return false;
  }
}

async function startServer() {
  // 只清理自己的 DB / 端口产物。
  for (const suffix of ["", "-shm", "-wal"]) {
    await rm(`${dbPath}${suffix}`, { force: true });
  }
  console.log(
    `  启动独立服务：PORT=${PORT} DB=${path.relative(root, dbPath)} STATIC=${buildDir}`,
  );
  const child = spawn(process.execPath, ["server/src/index.ts"], {
    cwd: root,
    env: {
      ...process.env,
      PORT: String(PORT),
      HOST: "127.0.0.1",
      DB_PATH: dbPath,
      STATIC_DIR: staticDir,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const log = { text: "" };
  child.stdout.on("data", (chunk) => (log.text += chunk.toString()));
  child.stderr.on("data", (chunk) => (log.text += chunk.toString()));
  child.once("exit", (code) => (log.text += `\n[exit ${code}]`));

  const startedAt = Date.now();
  while (Date.now() - startedAt < 30_000) {
    if (child.exitCode !== null) {
      await writeFile(serverLogPath, log.text);
      throw new Error(`服务提前退出（code=${child.exitCode}）\n${log.text.slice(-3000)}`);
    }
    if (await isServerUp()) {
      await writeFile(serverLogPath, log.text);
      return { child, log };
    }
    await sleep(200);
  }
  await writeFile(serverLogPath, log.text);
  throw new Error(`服务启动超时\n${log.text.slice(-3000)}`);
}

async function stopServer(server) {
  if (!server || server.child.exitCode !== null) return;
  server.child.kill("SIGTERM");
  await Promise.race([once(server.child, "exit"), sleep(6000)]);
  if (server.child.exitCode === null) server.child.kill("SIGKILL");
  await writeFile(serverLogPath, server.log.text);
}

/* ══════════════════════════ Playwright 工具 ══════════════════════════ */

const browser = await chromium.launch({ headless: true });

async function openApp({
  label,
  viewport,
  mobile = false,
  appearance,
  reducedMotion = false,
  phone = "13800000001",
  target = "苏晚",
}) {
  const context = await browser.newContext({
    viewport,
    deviceScaleFactor: mobile ? 3 : 2,
    isMobile: mobile,
    hasTouch: mobile,
    colorScheme: appearance === "dark" ? "dark" : "light",
    reducedMotion: reducedMotion ? "reduce" : "no-preference",
  });
  if (appearance) {
    await context.addInitScript((value) => {
      try {
        localStorage.setItem("paopao-appearance", value);
      } catch {
        /* 隐私模式忽略 */
      }
    }, appearance);
  }
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(`${label} pageerror: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(`${label} console: ${message.text()}`);
  });
  await page.goto(base, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: new RegExp(phone) }).first().click();
  await page.waitForSelector(".app-shell", { timeout: 15000 });
  await page.waitForTimeout(700);
  await openDirectChat(page, label, target);
  return { context, page };
}

/**
 * 打开和 target 的单聊（默认苏晚）。种子数据里第一行是 AI 助手 / 文件传输助手，
 * 不能简单点第一行；找不到目标就逐个普通会话试，直到出现 data-testid="chat"。
 */
async function openDirectChat(page, label, target = "苏晚") {
  const conversation = page.locator(".conversation", { hasText: target }).first();
  if ((await conversation.count()) > 0) {
    await conversation.click();
  } else {
    const rows = page.locator(".conversation:not(.assistant)");
    const total = await rows.count();
    check(total > 0, `${label}: 应该至少有一个普通会话`);
    for (let index = 0; index < total; index += 1) {
      await rows.nth(index).click();
      await page.waitForTimeout(400);
      if ((await page.locator('[data-testid="chat"]').count()) > 0) break;
    }
  }
  await page.waitForSelector('[data-testid="chat"]', { timeout: 10000 });
  await page.waitForTimeout(500);
}

async function sendText(page, text) {
  const composer = page.locator(".composer textarea");
  await composer.fill(text);
  await composer.press("Enter");
}

async function lastBubble(page) {
  return (await page.locator(".message-bubble").last().textContent()) ?? "";
}

async function canvasStats(page) {
  const canvas = page.locator(".birthday-fx-canvas");
  if ((await canvas.count()) === 0) return { lit: 0, colored: 0 };
  return canvas.evaluate((node) => {
    const context = node.getContext("2d");
    if (!context || node.width === 0) return { lit: 0, colored: 0 };
    const { data } = context.getImageData(0, 0, node.width, node.height);
    let lit = 0;
    let colored = 0;
    for (let index = 0; index < data.length; index += 4) {
      if (data[index + 3] === 0) continue;
      lit += 1;
      const max = Math.max(data[index], data[index + 1], data[index + 2]);
      const min = Math.min(data[index], data[index + 1], data[index + 2]);
      if (max - min > 38 && max > 90) colored += 1;
    }
    return { lit, colored };
  });
}

async function shot(page, name) {
  await page.screenshot({ path: path.join(shotDir, `${name}.png`) });
  shots.push(`${name}.png`);
  console.log(`  📸 ${name}.png`);
}

async function waitForBirthdayGone(page, timeout = 10000) {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeout) {
    if ((await page.locator('[data-testid="birthday-cake"]').count()) === 0) return true;
    await page.waitForTimeout(200);
  }
  return false;
}

/* ══════════════════════════ 主流程 ══════════════════════════ */

let server = null;
let exitCode = 0;
try {
  await ensureBuild();
  server = await startServer();

  /* ---------- A. 桌面浅色：触发规则 + 分层 + 完整演出 ---------- */
  console.log("\n── A. 桌面浅色 ──");
  {
    const { context, page } = await openApp({
      label: "desktop-light",
      viewport: { width: 1280, height: 900 },
    });
    const layer = page.locator('[data-testid="birthday-cake"]');
    const fireworks = page.locator('[data-testid="fireworks"]');

    check((await layer.count()) === 0, "未发送口令前不应该有生日浮层");

    // 「生日快乐」是普通烟花的口令，不该触发这一场大特效。
    await sendText(page, "生日快乐");
    await page.waitForTimeout(1000);
    check(
      (await fireworks.getAttribute("data-run")) === "1",
      "「生日快乐」应该触发原来的轻量烟花（data-run=1）",
    );
    check((await layer.count()) === 0, "「生日快乐」不应该触发生日大特效");
    await page.waitForTimeout(5200);

    // 真口令。
    await sendText(page, "小氧惢生日快乐");
    await page.waitForSelector('[data-testid="birthday-cake"]', { timeout: 4000 });
    check((await layer.getAttribute("data-run")) === "1", "发送口令后 data-run 应该是 1");
    check(
      (await fireworks.getAttribute("data-run")) === "1",
      "生日大特效应该独占，不再叠一层普通烟花",
    );
    const title = ((await page.locator(".birthday-fx-title").innerText()) ?? "").replace(/\s+/g, "");
    check(title === "小氧惢生日快乐", `标题应逐字显示「小氧惢生日快乐」，实际「${title}」`);
    check(
      (await page.locator(".birthday-fx-cake").count()) === 1,
      "特效里必须有蛋糕 SVG",
    );
    check(
      (await page.locator(".bd-candle").count()) === 5,
      "蛋糕上必须有 5 根蜡烛",
    );
    check((await lastBubble(page)).includes("小氧惢生日快乐"), "消息本身应该真的发出去");

    // 全屏演出期间两只宠物都要让位（2D .ai-pet / 3D #paopao-pet3d）。
    // 让位是 220ms 淡出，等它走完再取 opacity。
    await page.waitForTimeout(400);
    const pet3d = page.locator("#paopao-pet3d");
    if ((await pet3d.count()) > 0) {
      const petOpacity = await pet3d.evaluate((element) =>
        Number.parseFloat(getComputedStyle(element).opacity),
      );
      check(petOpacity <= 0.05, `3D 桌宠在演出期间应该隐藏，实际 opacity=${petOpacity}`);
    }

    const layerStyle = await layer.evaluate((element) => {
      const style = getComputedStyle(element);
      return { pointerEvents: style.pointerEvents, position: style.position, zIndex: style.zIndex };
    });
    check(layerStyle.pointerEvents === "none", "生日浮层不能拦截点击");
    // 2026-11-30 起演出改「全屏 fixed」：铺满整个窗口（原来是聊天列内 absolute）。
    check(layerStyle.position === "fixed", "生日浮层应该是全屏 fixed 铺满窗口");
    check(Number(layerStyle.zIndex) >= 20, "生日浮层应该盖在消息和输入框之上");

    const viewport = page.viewportSize();
    const layerBox = await layer.boundingBox();
    check(
      Boolean(viewport && layerBox) &&
        Math.abs(layerBox.x) <= 2 &&
        Math.abs(layerBox.y) <= 2 &&
        Math.abs(layerBox.width - viewport.width) <= 2 &&
        Math.abs(layerBox.height - viewport.height) <= 2,
      "生日浮层应该铺满整个视口",
    );

    await page.waitForTimeout(1000);
    await shot(page, "app-desktop-light-1-title");
    const early = await canvasStats(page);
    check(early.colored > 120, `开场应该有第一发烟花的彩色火星，实际 ${early.colored}`);

    await page.waitForTimeout(1500);
    await shot(page, "app-desktop-light-2-cake");
    const peak = await canvasStats(page);
    check(peak.colored > 400, `演出中段应该有很多彩色火星，实际 ${peak.colored}`);

    // 浮层不挡输入：播放中还能继续打字。
    const composer = page.locator(".composer textarea");
    await composer.fill("演出时还能输入");
    check(
      (await composer.inputValue()) === "演出时还能输入",
      "特效播放时输入框应该仍然可用",
    );
    await composer.fill("");

    await page.waitForTimeout(1600);
    await shot(page, "app-desktop-light-3-peak");

    // 自动收尾。
    check(await waitForBirthdayGone(page), "约 7.8 秒后生日浮层应该自动卸载");
    await shot(page, "app-desktop-light-4-clean");

    // 切走会话立即停止。
    await sendText(page, "小氧惢生日快乐");
    await page.waitForSelector('[data-testid="birthday-cake"]', { timeout: 4000 });
    await page.waitForTimeout(500);
    await page.locator(".conversation.assistant").first().click();
    await page.waitForTimeout(700);
    check(
      (await page.locator('[data-testid="birthday-cake"]').count()) === 0,
      "切走会话后生日浮层应该立即卸载，不在别的聊天里继续播",
    );

    // 句末语气符号不影响口令。
    await openDirectChat(page, "desktop-light");
    await sendText(page, "小氧惢生日快乐！🎂");
    await page.waitForTimeout(600);
    check(
      (await page.locator('[data-testid="birthday-cake"]').count()) === 1,
      "「小氧惢生日快乐！🎂」这类带语气符号的写法也应该触发",
    );

    // 不带「小」的新口令：同样触发，标题按用户实际发的写。
    await sendText(page, "氧惢生日快乐");
    await page.waitForTimeout(600);
    check(
      (await page.locator('[data-testid="birthday-cake"]').count()) === 1,
      "「氧惢生日快乐」（不带「小」）也应该触发",
    );
    check(
      (
        (await page.locator(".birthday-fx-title").innerText()) || ""
      ).replace(/\s+/g, "") === "氧惢生日快乐",
      "标题应该按用户实际发的「氧惢生日快乐」显示",
    );

    // 放在句子里任意位置也认。
    await sendText(page, "祝氧惢生日快乐呀");
    await page.waitForTimeout(600);
    check(
      (await page.locator('[data-testid="birthday-cake"]').count()) === 1,
      "「祝氧惢生日快乐呀」这种句中出现也应该触发",
    );
    check(
      (
        (await page.locator(".birthday-fx-title").innerText()) || ""
      ).replace(/\s+/g, "") === "氧惢生日快乐",
      "句中出现时标题应该只显示口令本身",
    );
    await page.waitForTimeout(8200);
    await context.close();
  }

  /* ---------- B. 桌面深色 ---------- */
  console.log("\n── B. 桌面深色 ──");
  {
    const { context, page } = await openApp({
      label: "desktop-dark",
      viewport: { width: 1280, height: 900 },
      appearance: "dark",
    });
    await sendText(page, "小氧惢生日快乐");
    await page.waitForTimeout(2600);
    check(
      (await page.locator("html").getAttribute("data-appearance")) === "dark",
      "深色模式下 data-appearance 应该是 dark",
    );
    const stats = await canvasStats(page);
    check(stats.colored > 350, `深色模式应该有彩色烟花，实际 ${stats.colored}`);
    await shot(page, "app-desktop-dark-peak");
    await page.waitForTimeout(5600);
    await context.close();
  }

  /* ---------- C. 手机 390×844 ---------- */
  console.log("\n── C. 手机 390×844 ──");
  {
    const { context, page } = await openApp({
      label: "mobile",
      viewport: { width: 390, height: 844 },
      mobile: true,
    });
    await sendText(page, "小氧惢生日快乐");
    await page.waitForTimeout(2600);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    check(overflow <= 2, `手机端不应该横向溢出，实际多出 ${overflow}px`);
    const stats = await canvasStats(page);
    check(stats.colored > 250, `手机端也应该看到烟花，实际 ${stats.colored}`);
    await shot(page, "app-mobile-peak");
    await page.waitForTimeout(5600);
    await context.close();
  }

  /* ---------- D. 减少动态效果 ---------- */
  console.log("\n── D. 减少动态效果 ──");
  {
    const { context, page } = await openApp({
      label: "reduced",
      viewport: { width: 1280, height: 900 },
      reducedMotion: true,
    });
    await sendText(page, "小氧惢生日快乐");
    await page.waitForSelector('[data-testid="birthday-cake"]', { timeout: 4000 });
    await page.waitForTimeout(600);
    check(
      (await page.locator('[data-testid="birthday-cake"][data-reduced="true"]').count()) === 1,
      "减少动态效果时浮层应该带 data-reduced=true",
    );
    check(
      (await page.locator(".birthday-fx-canvas").count()) === 0,
      "减少动态效果时不挂 canvas（不放烟花）",
    );
    await shot(page, "app-reduced-motion");
    await page.waitForTimeout(2600);
    await context.close();
  }
  /* ---------- E. 对方（接收方）也能看到 ---------- */
  console.log("\n── E. 接收方也能看到 ──");
  {
    // 林一（发送方）和苏晚（接收方）各开一个浏览器上下文，两边都停在对方的单聊里。
    const sender = await openApp({
      label: "sender",
      viewport: { width: 1280, height: 900 },
      phone: "13800000001",
      target: "苏晚",
    });
    const receiver = await openApp({
      label: "receiver",
      viewport: { width: 1280, height: 900 },
      phone: "13800000002",
      target: "林一",
    });

    await sendText(sender.page, "氧惢生日快乐");
    await sender.page.waitForSelector('[data-testid="birthday-cake"]', { timeout: 5000 });
    await receiver.page.waitForSelector('[data-testid="birthday-cake"]', { timeout: 6000 });

    check(
      (await receiver.page.locator('[data-testid="birthday-cake"]').count()) === 1,
      "接收方（苏晚）聊天页也应该出现生日特效，而不是只有发送方能看到",
    );
    check(
      (
        (await receiver.page.locator(".birthday-fx-title").innerText()) || ""
      ).replace(/\s+/g, "") === "氧惢生日快乐",
      "接收方看到的标题应该同样是「氧惢生日快乐」",
    );
    check(
      (await receiver.page.locator('[data-testid="birthday-cake"]').getAttribute("data-run")) === "1",
      "接收方只应该播一轮（不能被自己的历史消息重复触发）",
    );
    await receiver.page.waitForTimeout(2600);
    await shot(receiver.page, "app-receive-partner");

    // 接收方切到别的会话时收到口令：先生效不打扰，点回这个会话时补播一次。
    // 苏晚的种子会话里没有陈默，用「文件传输助手」当别的会话。
    await receiver.page.locator(".conversation.assistant").first().click();
    await receiver.page.waitForTimeout(700);
    await sendText(sender.page, "祝氧惢生日快乐呀");
    await receiver.page.waitForTimeout(900);
    check(
      (await receiver.page.locator('[data-testid="birthday-cake"]').count()) === 0,
      "接收方在别的会话时不应突然弹出生日特效",
    );
    await receiver.page.locator(".conversation", { hasText: "林一" }).first().click();
    await receiver.page.waitForSelector('[data-testid="birthday-cake"]', { timeout: 6000 });
    check(
      (
        (await receiver.page.locator(".birthday-fx-title").innerText()) || ""
      ).replace(/\s+/g, "") === "氧惢生日快乐",
      "点回会话后补播的标题应该是句子里提取出的「氧惢生日快乐」",
    );
    await receiver.page.waitForTimeout(2200);
    await shot(receiver.page, "app-receive-on-open");

    await sender.context.close();
    await receiver.context.close();
  }
} catch (error) {
  exitCode = 1;
  failures.push(`执行异常：${error instanceof Error ? error.message : String(error)}`);
  console.error(error);
} finally {
  await browser.close().catch(() => undefined);
  await stopServer(server).catch(() => undefined);
  await writeFile(
    detailPath,
    `${JSON.stringify({ checks, failures, errors, shots }, null, 2)}\n`,
  ).catch(() => undefined);
}

if (errors.length > 0) {
  console.error("\n页面错误：");
  for (const error of errors) console.error(`  ✗ ${error}`);
  failures.push(...errors);
}

if (failures.length > 0) {
  console.error("\nFAIL");
  for (const failure of failures) console.error(`  ✗ ${failure}`);
  console.error(`\n现场保留：DB=${path.relative(root, dbPath)} 日志=${path.relative(root, logDir)}`);
  process.exit(1);
}

// 成功才删自己的 DB。
for (const suffix of ["", "-shm", "-wal"]) {
  await rm(`${dbPath}${suffix}`, { force: true });
}
console.log(`\n截图 ${shots.length} 张 → ${path.relative(root, shotDir)}/`);
console.log("\nPASS 氧惢生日快乐聊天特效（真实 App 端到端）");
process.exit(exitCode);
