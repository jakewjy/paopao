/**
 * 消息翻译端到端测试（真实本地模型 qwen2.5:3b）。
 * 覆盖三条用户路径：① 长按/右键菜单手动翻译 ② 设置里改目标语言 ③ 自动翻译外语消息。
 * 运行：PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" node scripts/test-translate.mjs
 */
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import process from "node:process";

const root = process.cwd();
// 用系统默认缓存里的浏览器（不强制 .playwright-browsers）。
const { chromium } = await import("playwright");
const shotsDir = path.join(root, "shots");
mkdirSync(shotsDir, { recursive: true });

let nextPort = 19031;
function freePort() {
  return new Promise((resolve) => {
    const probe = createServer();
    probe.once("error", () => resolve(nextPort++));
    probe.listen(0, "127.0.0.1", () => {
      const a = probe.address();
      const port = typeof a === "object" && a ? a.port : nextPort++;
      probe.close(() => resolve(port));
    });
  });
}

async function startServer(dbPath) {
  const port = await freePort();
  rmSync(dbPath, { recursive: true, force: true });
  mkdirSync(path.dirname(dbPath), { recursive: true });
  const child = spawn(process.execPath, [path.join(root, "server/src/index.ts")], {
    cwd: root,
    env: {
      ...process.env,
      PORT: String(port),
      HOST: "127.0.0.1",
      DB_PATH: dbPath,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  child.stdout.on("data", (c) => (output += c.toString()));
  child.stderr.on("data", (c) => (output += c.toString()));
  const base = `http://127.0.0.1:${port}`;
  // 等健康检查
  const deadline = Date.now() + 25000;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(700) });
      if (r.ok) break;
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  return {
    base,
    output: () => output,
    stop: () =>
      new Promise((resolve) => {
        if (child.exitCode !== null) return resolve();
        child.once("exit", () => resolve());
        child.kill("SIGTERM");
        setTimeout(() => child.kill("SIGKILL"), 4000);
      }),
  };
}

async function login(page, base, phone) {
  await page.goto(base, { waitUntil: "domcontentloaded" });
  const demo = page.locator(".demo-account", { hasText: phone });
  if (await demo.count()) {
    await demo.first().click();
  } else {
    const codeLogin = page.getByRole("button", { name: /用验证码登录/ });
    if (await codeLogin.count()) await codeLogin.click();
    await page.locator('input[inputmode="tel"]').fill(phone);
    await page.locator('input[inputmode="numeric"]').fill("123456");
    await page.locator("button.auth-submit").click();
  }
  await page.waitForSelector(".app-shell", { timeout: 20000 });
  await page.waitForTimeout(600);
}

async function openPeer(page, name) {
  await page
    .locator(".conversation")
    .filter({ has: page.locator(".conversation-name", { hasText: name }) })
    .first()
    .click();
  await page.waitForTimeout(900);
}

async function sendText(page, text) {
  await page.locator(".composer textarea").fill(text);
  await page.locator(".composer textarea").press("Enter");
  await page.waitForTimeout(500);
}

const results = {};
const log = (k, v) => {
  console.log(`\n=== ${k} ===`);
  if (v !== undefined) console.log(typeof v === "string" ? v : JSON.stringify(v, null, 2));
};

const server = await startServer(path.join(root, ".cache/translate-e2e/demo.db"));
const browser = await chromium.launch();

try {
  // ── 场景 A：手动翻译（右键菜单） ──
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await ctx.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await login(page, server.base, "13800000001");
    await openPeer(page, "苏晚");
    await sendText(page, "Can we meet at seven tonight? I miss you.");
    // 右键最新一条消息 → 翻译
    await page.locator(".message-row").last().click({ button: "right" });
    await page.waitForSelector('[data-testid="message-menu-translate"]', { timeout: 8000 });
    await page.locator('[data-testid="message-menu-translate"]').click();
    await page.waitForSelector('[data-testid="message-translation"]', { timeout: 30000 });
    const translation = await page.locator('[data-testid="message-translation"]').last().innerText();
    results.manual = { translation, errors };
    log("A 手动翻译", { translation, errors });
    await page.screenshot({ path: path.join(shotsDir, "translate-manual.png") });
    await ctx.close();
  }

  // ── 场景 B：设置里改目标语言 + 自动翻译开关 ──
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await ctx.newPage();
    await login(page, server.base, "13800000001");
    await page.locator('[aria-label="打开账号与设置"]').click();
    await page.waitForSelector('[data-testid="translate-settings"]', { timeout: 8000 });
    const targetOptions = await page.locator('[data-testid="translate-target-options"] .asr-lang-option').count();
    // 改成「中文」（精确匹配，避免命中「自动（中文 ⇄ 其它）」）
    await page
      .locator('[data-testid="translate-target-options"]')
      .getByRole("button", { name: "中文", exact: true })
      .click();
    // 打开自动翻译开关
    const autoSwitch = page.locator('[data-testid="translate-settings"] .switch input');
    const before = await autoSwitch.isChecked();
    await page.locator('[data-testid="translate-settings"] .switch').click();
    const after = await page.locator('[data-testid="translate-settings"] .switch input').isChecked();
    results.settings = { targetOptions, autoBefore: before, autoAfter: after };
    log("B 设置", { targetOptions, autoBefore: before, autoAfter: after });
    await page.screenshot({ path: path.join(shotsDir, "translate-settings.png") });
    await ctx.close();
  }

  // ── 场景 C：自动翻译外语消息（对方发英文 → 我这边自动出译文） ──
  {
    const ctxA = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const ctxB = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const a = await ctxA.newPage(); // 林一（接收方，开自动翻译）
    const b = await ctxB.newPage(); // 苏晚（发送方）
    const errors = [];
    a.on("pageerror", (e) => errors.push(e.message));
    await login(a, server.base, "13800000001");
    await login(b, server.base, "13800000002");
    // 林一开自动翻译
    await a.locator('[aria-label="打开账号与设置"]').click();
    await a.waitForSelector('[data-testid="translate-settings"]', { timeout: 8000 });
    const autoSwitch = a.locator('[data-testid="translate-settings"] .switch input');
    if (!(await autoSwitch.isChecked())) {
      await a.locator('[data-testid="translate-settings"] .switch').click();
    }
    // 关闭设置（点遮罩或关闭按钮）
    await a.keyboard.press("Escape");
    await a.waitForTimeout(400);
    // 林一打开和苏晚的会话
    await openPeer(a, "苏晚");
    // 苏晚发一条英文
    await openPeer(b, "林一");
    await sendText(b, "Good night, see you tomorrow!");
    // 林一这边应自动出现译文卡片
    await a.waitForSelector('[data-testid="message-translation"]', { timeout: 30000 });
    const auto = await a.locator('[data-testid="message-translation"]').last().innerText();
    results.auto = { auto, errors };
    log("C 自动翻译", { auto, errors });
    await a.screenshot({ path: path.join(shotsDir, "translate-auto.png") });
    await ctxA.close();
    await ctxB.close();
  }
} catch (error) {
  console.error("测试失败：", error);
  console.error("服务端输出：\n", server.output());
} finally {
  await browser.close();
  await server.stop();
}

console.log("\n=== 结果汇总 ===");
console.log(JSON.stringify(results, null, 2));
