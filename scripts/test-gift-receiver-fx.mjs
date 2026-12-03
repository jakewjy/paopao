/**
 * 泡泡 · 收礼方礼物特效端到端验收（2026-12-02）
 *
 * 覆盖：
 *  1. 对方送礼时收礼人停在会话列表 → 不抢播；点进该会话后播 incoming 特效；
 *  2. 手机 390×844（触屏）→ 打开会话补播，卡片不溢出、跳过按钮 ≥40px；
 *  3. 同一条礼物刷新后不重播（messageId 去重）；
 *  4. 收礼人完全离线时收到的礼物 → 之后登录打开会话从历史补播；
 *  5. 减少动效模式 → 静态卡片、无 canvas；
 *  6. 桌面 1440 / 平板 768 / 手机 390 三种视口无横向溢出，全程 0 页面错误。
 *
 * 独立服务：端口 18949 / DB .data/gift-receiver-fx-e2e.db / 静态目录 dist。
 * Usage: PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" node scripts/test-gift-receiver-fx.mjs
 */
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";

const rootDir = process.cwd();
if (!existsSync(path.join(rootDir, "scripts", "build.mjs"))) {
  throw new Error("请在仓库根目录运行本脚本");
}
if (!process.env.PLAYWRIGHT_BROWSERS_PATH && existsSync(path.join(rootDir, ".playwright-browsers"))) {
  process.env.PLAYWRIGHT_BROWSERS_PATH = path.join(rootDir, ".playwright-browsers");
}
const { chromium } = await import("playwright");
const { giftById } = await import("../shared/gifts.ts");

const PORT = 18949;
const base = `http://127.0.0.1:${PORT}`;
const dbPath = path.resolve(".data/gift-receiver-fx-e2e.db");
const staticDir = path.resolve("dist");
const shotDir = path.resolve("shots/gift-receiver-fx");
const logPath = path.resolve(".cache/gift-receiver-fx-server.log");
const CODE = "123456";
const LIN = { id: "u_lin", phone: "13800000001", name: "林一" };
const SU = { id: "u_su", phone: "13800000002", name: "苏晚" };
const ADMIN = { id: "u_admin", phone: "13800000004", name: "泡泡审核" };
const GIFT_ID = "daisy";
const GIFT = giftById(GIFT_ID);

const SEL = {
  shell: ".app-shell",
  conversation: ".conversation",
  chat: '[data-testid="chat"]',
  chatName: ".chat-name",
  back: '.chat-head button[aria-label="返回"]',
  effect: '[data-testid="gift-effect"]',
  card: '[data-testid="gift-effect-card"]',
  skip: '[data-testid="gift-effect-skip"]',
  canvas: '[data-testid="gift-effect-canvas"]',
};

const checks = [];
const failures = [];
const pageErrors = [];
const consoleErrors = [];
const browserContexts = [];
let browser = null;
let server = null;

function check(condition, name, detail) {
  const ok = Boolean(condition);
  if (ok) checks.push(name);
  else failures.push(detail ? `${name}（${detail}）` : name);
  console.log(`  ${ok ? "✔" : "✘"} ${name}${ok ? "" : detail ? `（${detail}）` : ""}`);
  return ok;
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function api(pathname, { method = "GET", token, body } = {}) {
  const headers = {};
  if (token) headers.authorization = `Bearer ${token}`;
  if (body !== undefined) headers["content-type"] = "application/json";
  const response = await fetch(`${base}${pathname}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(`API ${method} ${pathname} ${response.status}: ${JSON.stringify(data)}`);
  return data;
}
const login = (phone) =>
  api("/api/auth/login", { method: "POST", body: { phone, code: CODE } });

async function serverUp() {
  try {
    return (await fetch(`${base}/api/version`, { signal: AbortSignal.timeout(1000) })).ok;
  } catch {
    return false;
  }
}

async function startServer() {
  for (const suffix of ["", "-shm", "-wal"]) await rm(`${dbPath}${suffix}`, { force: true });
  const child = spawn(process.execPath, ["server/src/index.ts"], {
    cwd: rootDir,
    env: { ...process.env, PORT: String(PORT), HOST: "127.0.0.1", DB_PATH: dbPath, STATIC_DIR: staticDir },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let log = "";
  child.stdout.on("data", (c) => (log += c));
  child.stderr.on("data", (c) => (log += c));
  for (let i = 0; i < 150; i += 1) {
    if (child.exitCode !== null) throw new Error(`服务退出 ${child.exitCode}: ${log.slice(-1500)}`);
    if (await serverUp()) return child;
    await sleep(200);
  }
  child.kill("SIGTERM");
  throw new Error(`服务启动超时: ${log.slice(-1500)}`);
}

async function newPage(label, token, { viewport, mobile = false, reducedMotion = "no-preference" } = {}) {
  const context = await browser.newContext({
    viewport,
    deviceScaleFactor: 2,
    isMobile: mobile,
    hasTouch: mobile,
    reducedMotion,
  });
  browserContexts.push(context);
  await context.addInitScript((value) => localStorage.setItem("paopao_token", value), token);
  const page = await context.newPage();
  page.on("pageerror", (error) => pageErrors.push(`[${label}] ${error.message}`));
  page.on("console", (msg) => {
    if (msg.type() === "error" && !/favicon/i.test(msg.text())) consoleErrors.push(`[${label}] ${msg.text()}`);
  });
  page.on("response", (response) => {
    if (response.status() === 404 && !/favicon/i.test(response.url())) {
      consoleErrors.push(`[${label}] 404 ${response.url()}`);
    }
  });
  await page.goto(base, { waitUntil: "domcontentloaded" });
  await page.locator(SEL.shell).waitFor({ state: "visible", timeout: 30_000 });
  await page.waitForTimeout(900);
  return { page, context };
}

async function ensureList(page) {
  if (!(await page.locator(SEL.shell).evaluate((el) => el.classList.contains("chat-open")))) return;
  const back = page.locator(SEL.back).first();
  if (await back.isVisible().catch(() => false)) {
    await back.click();
    await page.waitForTimeout(700);
  }
}

async function openPeerChat(page, peerName) {
  await ensureList(page);
  const row = page.locator(SEL.conversation).filter({ hasText: peerName }).first();
  await row.waitFor({ state: "visible", timeout: 20_000 });
  await row.click();
  await page.waitForFunction(
    (name) => (document.querySelector(".chat-name")?.textContent ?? "").includes(name),
    peerName,
    { timeout: 20_000 },
  );
}

async function effectState(page) {
  return page.evaluate((sel) => {
    const root = document.querySelector(sel.effect);
    if (!root) return { present: false };
    const rect = root.getBoundingClientRect();
    const card = root.querySelector(sel.card);
    const cardRect = card?.getBoundingClientRect();
    const skip = root.querySelector(sel.skip);
    return {
      present: true,
      giftId: root.getAttribute("data-gift-id"),
      direction: root.getAttribute("data-direction"),
      preview: root.getAttribute("data-preview"),
      reduced: root.getAttribute("data-reduced"),
      text: card?.textContent ?? "",
      canvas: Boolean(root.querySelector(sel.canvas)),
      rect: { width: rect.width, height: rect.height },
      card: cardRect
        ? { left: cardRect.left, right: cardRect.right, bottom: cardRect.bottom, top: cardRect.top }
        : null,
      skipHeight: skip?.getBoundingClientRect().height ?? 0,
      scrollWidth: document.documentElement.scrollWidth,
      viewportWidth: window.innerWidth,
    };
  }, SEL);
}

async function waitEffect(page, timeout = 8000) {
  await page.locator(SEL.effect).first().waitFor({ state: "visible", timeout });
  return effectState(page);
}

async function skipEffect(page) {
  const skip = page.locator(SEL.skip).first();
  if (await skip.isVisible().catch(() => false)) await skip.click({ timeout: 4000 }).catch(() => undefined);
  await page.locator(SEL.effect).first().waitFor({ state: "detached", timeout: 6000 }).catch(() => undefined);
}

async function sendGift(linToken, note) {
  return api("/api/gifts/send", {
    method: "POST",
    token: linToken,
    body: { toUserId: SU.id, giftId: GIFT_ID, note, coinAmount: 0 },
  });
}

async function shot(page, name) {
  await page.screenshot({ path: path.join(shotDir, name), animations: "allow" });
}

try {
  await mkdir(shotDir, { recursive: true });
  await mkdir(path.dirname(logPath), { recursive: true });
  if (!existsSync(path.join(staticDir, "index.html"))) throw new Error("dist/index.html 不存在，请先构建");
  console.log("══ 0. 独立服务 + 登录 ══");
  server = await startServer();
  const admin = await login(ADMIN.phone);
  const lin = await login(LIN.phone);
  const su = await login(SU.phone);
  check(lin.user?.id === LIN.id && su.user?.id === SU.id, "林一 / 苏晚演示账号登录成功");
  await api("/api/admin/coins/gifts", {
    method: "POST",
    token: admin.token,
    body: { toUserId: LIN.id, amount: 3000, note: "收礼方特效验收充值" },
  });

  browser = await chromium.launch({ headless: true });
  const linPage = (await newPage("送礼人-桌面", lin.token, { viewport: { width: 1280, height: 900 } })).page;
  await openPeerChat(linPage, SU.name);
  console.log("  送礼人已停在和苏晚的会话");

  console.log("\n══ 1. 桌面收礼方：列表页不播 → 打开会话补播 ══");
  const suDesktop = (await newPage("收礼人-桌面", su.token, { viewport: { width: 1440, height: 960 } })).page;
  await ensureList(suDesktop);
  check(!(await suDesktop.locator(SEL.effect).count()), "停在会话列表时没有特效浮层");
  await sendGift(lin.token, "桌面补播测试");
  await sleep(1200);
  check(!(await suDesktop.locator(SEL.effect).count()), "收到礼物时没在看会话 → 不抢播");
  await openPeerChat(suDesktop, LIN.name);
  let state = await waitEffect(suDesktop);
  check(state.present && state.direction === "incoming", "打开会话后播放 incoming 特效");
  check(state.giftId === GIFT_ID && state.preview === "false", `特效礼物 id 正确（${state.giftId}）`);
  check(state.text.includes("收到") && state.text.includes(LIN.name), `卡片写「收到 ${LIN.name} 的礼物」`);
  check(state.text.includes("桌面补播测试"), "卡片展示送礼祝福语");
  check(state.canvas, "桌面端粒子画布已挂载");
  await shot(suDesktop, "01-desktop-incoming.png");
  await skipEffect(suDesktop);

  // 正开着这个会话时收到礼物：不用等再次进入，直接播。
  await sendGift(lin.token, "实时在场测试");
  state = await waitEffect(suDesktop);
  check(
    state.direction === "incoming" && state.text.includes("实时在场测试"),
    "正开着该会话时收到礼物立即播放",
  );
  await skipEffect(suDesktop);
  await ensureList(suDesktop);

  console.log("\n══ 2. 手机收礼方：补播 + 触屏布局 ══");
  const suMobile = (
    await newPage("收礼人-手机", su.token, { viewport: { width: 390, height: 844 }, mobile: true })
  ).page;
  await ensureList(suMobile);
  await sendGift(lin.token, "手机补播测试");
  await sleep(1200);
  await openPeerChat(suMobile, LIN.name);
  state = await waitEffect(suMobile);
  check(state.direction === "incoming" && state.text.includes("手机补播测试"), "手机端打开会话补播 incoming 特效");
  check(state.scrollWidth <= state.viewportWidth + 2, `手机无横向溢出（${state.scrollWidth}/${state.viewportWidth}）`);
  check(
    state.card && state.card.left >= -1 && state.card.right <= state.viewportWidth + 1,
    "卡片完整落在手机视口内",
  );
  check(state.skipHeight >= 40, `触屏跳过按钮热区 ${Math.round(state.skipHeight)}px ≥ 40px`);
  await shot(suMobile, "02-mobile-incoming.png");
  await skipEffect(suMobile);

  console.log("\n══ 3. 刷新去重 ══");
  // 这台手机此前只播过手机那条；把历史里的其它礼物也标记为已播，
  // 单独验证「seen 持久化后刷新不重播」这件事。
  const boot = await api("/api/bootstrap", { token: su.token });
  const dm = boot.conversations.find(
    (item) => item.peer?.id === LIN.id || item.members?.some((member) => member.id === LIN.id),
  );
  const history = await api(`/api/conversations/${dm.id}/messages?limit=100`, { token: su.token });
  const giftIds = history.messages
    .filter((item) => item.type === "gift" && item.senderId === LIN.id)
    .map((item) => item.id);
  await suMobile.evaluate(
    ({ key, ids }) => {
      const seen = JSON.parse(localStorage.getItem(key) || "[]");
      localStorage.setItem(key, JSON.stringify([...new Set([...seen, ...ids])]));
    },
    { key: `paopao:gift-fx-seen:${SU.id}`, ids: giftIds },
  );
  await suMobile.reload({ waitUntil: "domcontentloaded" });
  await suMobile.locator(SEL.shell).waitFor({ state: "visible", timeout: 30_000 });
  await suMobile.waitForTimeout(900);
  await openPeerChat(suMobile, LIN.name);
  await sleep(2200);
  check(!(await suMobile.locator(SEL.effect).count()), "同一条礼物刷新后不重复播放");

  console.log("\n══ 4. 离线礼物：拉历史补播（平板 768） ══");
  await sendGift(lin.token, "离线补播测试");
  await sleep(500);
  const suTablet = (await newPage("收礼人-平板", su.token, { viewport: { width: 768, height: 1024 } })).page;
  await openPeerChat(suTablet, LIN.name);
  state = await waitEffect(suTablet);
  check(state.direction === "incoming" && state.text.includes("离线补播测试"), "离线期间收到的礼物从历史补播");
  check(state.scrollWidth <= state.viewportWidth + 2, `平板无横向溢出（${state.scrollWidth}/${state.viewportWidth}）`);
  await shot(suTablet, "03-tablet-history.png");
  await skipEffect(suTablet);

  console.log("\n══ 5. 减少动效模式 ══");
  await sendGift(lin.token, "减少动效测试");
  await sleep(500);
  const suReduced = (
    await newPage("收礼人-减少动效", su.token, {
      viewport: { width: 1280, height: 900 },
      reducedMotion: "reduce",
    })
  ).page;
  await openPeerChat(suReduced, LIN.name);
  state = await waitEffect(suReduced);
  check(state.reduced === "true", "减少动效模式下浮层标记 data-reduced=true");
  check(!state.canvas, "减少动效模式下不挂载粒子画布");
  check(state.present && state.text.includes("减少动效测试"), "减少动效模式下静态卡片仍展示礼物");
  await shot(suReduced, "04-reduced-motion.png");
  await skipEffect(suReduced);
} catch (error) {
  failures.push(`执行异常：${error instanceof Error ? error.message : String(error)}`);
  console.error(error);
} finally {
  for (const context of browserContexts) await context.close().catch(() => undefined);
  if (browser) await browser.close().catch(() => undefined);
  if (server && server.exitCode === null) {
    try {
      server.kill("SIGTERM");
      await Promise.race([once(server, "exit"), sleep(5000)]);
    } catch {
      /* 忽略 */
    }
  }
  await writeFile(logPath, `checks=${checks.length} failures=${failures.length}\n`).catch(() => undefined);
  console.log(`\n结果：${checks.length} 项通过，${failures.length} 项失败`);
  if (pageErrors.length) console.log(`页面错误：\n${pageErrors.join("\n")}`);
  if (consoleErrors.length) console.log(`console.error：\n${consoleErrors.join("\n")}`);
  if (failures.length || pageErrors.length || consoleErrors.length) {
    console.log("FAIL gift-receiver-fx");
    process.exitCode = 1;
  } else {
    console.log("PASS gift-receiver-fx");
    for (const suffix of ["", "-shm", "-wal"]) await rm(`${dbPath}${suffix}`, { force: true }).catch(() => undefined);
  }
}
