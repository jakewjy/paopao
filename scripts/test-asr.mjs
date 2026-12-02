/**
 * 语音转文字端到端测试（真实语音 + 真实识别 + 真实 WebSocket）。
 *
 * 做法：用 macOS 的 say 合成一句中文，转成 48kHz/16-bit WAV 作为 Chromium 的
 * 假麦克风输入（--use-file-for-fake-audio-capture），这样“录音 → 发送 → 转文字”
 * 全程喂的是真语音，能真正验证识别链路，而不是 mock。
 *
 * 运行：
 *   PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" node scripts/test-asr.mjs
 */
import { execFileSync, spawn } from "node:child_process";
import { createServer } from "node:net";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";

const root = process.cwd();
// 注意：fixture 目录和每次运行的数据目录要分开。数据目录会被逐次清空，
// 如果把假麦克风音频放在里面，会在录制前被删掉（表现为“麦克风没声音”）。
const cacheDir = path.join(root, ".cache/asr-e2e");
const fixtureDir = path.join(root, ".cache/asr-e2e-fixture");
const shotsDir = path.join(root, "shots");
const micWav = path.join(fixtureDir, "mic.wav");
const micWavEn = path.join(fixtureDir, "mic-en.wav");
const SPEECH = "今天天气很好，我们一起去看电影吧";
const KEYWORDS = ["电影", "天气"];
const SPEECH_EN = "Can we meet at seven tonight? I will bring the documents.";
const KEYWORDS_EN = ["documents", "meet", "seven", "tonight"];

process.env.PLAYWRIGHT_BROWSERS_PATH ??= path.join(root, ".playwright-browsers");
const { chromium } = await import("playwright");

const results = {};

function log(step, data) {
  console.log(`\n=== ${step} ===`);
  if (data !== undefined) console.log(JSON.stringify(data, null, 2));
}

function makeMicFixture() {
  mkdirSync(fixtureDir, { recursive: true });
  if (!existsSync(micWavEn)) {
    const aiffEn = path.join(fixtureDir, "mic-en.aiff");
    execFileSync("/usr/bin/say", ["-v", "Samantha", SPEECH_EN, "-o", aiffEn], {
      env: { ...process.env, TMPDIR: fixtureDir },
      timeout: 60_000,
    });
    execFileSync(
      "/usr/bin/afconvert",
      ["-f", "WAVE", "-d", "LEI16@48000", "-c", "2", aiffEn, micWavEn],
      { env: { ...process.env, TMPDIR: fixtureDir }, timeout: 60_000 },
    );
  }
  if (existsSync(micWav)) return;
  const aiff = path.join(fixtureDir, "mic.aiff");
  // Chromium 的假麦克风要求 WAV（16-bit PCM）；48kHz 立体声最稳。
  execFileSync(
    "/usr/bin/say",
    ["-v", "Tingting", SPEECH, "-o", aiff],
    { env: { ...process.env, TMPDIR: fixtureDir }, timeout: 60_000 },
  );
  execFileSync(
    "/usr/bin/afconvert",
    ["-f", "WAVE", "-d", "LEI16@48000", "-c", "2", aiff, micWav],
    { env: { ...process.env, TMPDIR: fixtureDir }, timeout: 60_000 },
  );
  if (!existsSync(micWav)) throw new Error("无法生成假麦克风音频");
}

let nextPort = 18991;

/** 找一个空闲端口，避免上一轮残留的服务端/其它测试占用导致启动失败。 */
function freePort() {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once("error", () => resolve(nextPort++));
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();
      const port = typeof address === "object" && address ? address.port : nextPort++;
      probe.close(() => resolve(port));
    });
  });
}

async function startServer({ dbPath, auto }) {
  // 2026-11-13 QA：支持复用外部最终构建实例（BASE_URL=http://127.0.0.1:8845），
  // 否则自起 server 会读 dist/（旧构建），测不到本轮 M-02 输入条改动。
  const externalBase = process.env.BASE_URL ?? process.env.BASE;
  if (externalBase) {
    return { base: externalBase.replace(/\/+$/, ""), child: null, output: () => "", stop: async () => {} };
  }
  const port = await freePort();
  rmSync(path.dirname(dbPath), { recursive: true, force: true });
  mkdirSync(path.dirname(dbPath), { recursive: true });
  const child = spawn(process.execPath, [path.join(root, "server/src/index.ts")], {
    cwd: root,
    env: {
      ...process.env,
      PORT: String(port),
      HOST: "127.0.0.1",
      DB_PATH: dbPath,
      ASR_AUTO: auto ? "1" : "0",
      ASR_ENGINE: "auto",
      ASR_TIMEOUT_MS: "20000",
      // 2026-11-13 QA：自起服务默认读仓库 dist/（旧构建）。设置 ASR_E2E_STATIC_DIR
      // 可指向本轮最终构建（如 .cache/ux10-build-final），在不复用外部实例的前提下
      // 仍验证最新前端 + 真实 ASR 链路（外部实例没有测试要求的 ASR 启动参数）。
      ...(process.env.ASR_E2E_STATIC_DIR ? { STATIC_DIR: path.resolve(root, process.env.ASR_E2E_STATIC_DIR) } : {}),
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  child.stdout.on("data", (chunk) => {
    output += chunk.toString();
  });
  child.stderr.on("data", (chunk) => {
    output += chunk.toString();
  });
  return {
    base: `http://127.0.0.1:${port}`,
    child,
    output: () => output,
    stop() {
      return new Promise((resolve) => {
        if (child.exitCode !== null) return resolve();
        child.once("exit", () => resolve());
        child.kill("SIGTERM");
        setTimeout(() => child.kill("SIGKILL"), 4000);
      });
    },
  };
}

async function waitForHealth(base, timeout = 20_000, log = null) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${base}/api/health`, {
        signal: AbortSignal.timeout(700),
      });
      if (response.ok) return;
    } catch {
      // server still booting
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`服务端启动超时${log ? `\n${log()}` : ""}`);
}

async function login(page, base, phone) {
  await page.goto(base, { waitUntil: "domcontentloaded" });
  // 登录页改版：自动化浏览器（navigator.webdriver）仍显示演示账号卡片；
  // 没有再回退到「密码 / 验证码」表单（新表单的提交按钮是 .auth-submit）。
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
  await page.waitForSelector(".app-shell", { timeout: 20_000 });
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

async function recordVoice(page, seconds) {
  await page.locator('[aria-label="发送语音"]').click();
  await page.waitForSelector(".recording-banner", { timeout: 10_000 });
  await page.waitForTimeout(seconds * 1000);
  await page.locator('[aria-label="结束录音并发送"]').click();
}

function hasKeyword(text) {
  return KEYWORDS.some((word) => text.includes(word));
}

function hasEnglishKeyword(text) {
  const lower = text.toLowerCase();
  return KEYWORDS_EN.some((word) => lower.includes(word));
}

async function runManualFlow(browser) {
  log("场景 A：手动转文字 + 双方共享 + 刷新保留");
  const server = await startServer({
    dbPath: path.join(cacheDir, "manual", "test.db"),
    auto: false,
  });
  const contextA = await browser.newContext({
    viewport: { width: 1440, height: 960 },
    permissions: ["microphone"],
  });
  const contextB = await browser.newContext({
    viewport: { width: 1440, height: 960 },
    permissions: ["microphone"],
  });
  const pageA = await contextA.newPage();
  const pageB = await contextB.newPage();
  const errors = [];
  for (const page of [pageA, pageB]) {
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(message.text());
    });
  }
  try {
    await waitForHealth(server.base, 20_000, server.output);
    await login(pageA, server.base, "13800000001");
    await openPeer(pageA, "苏晚");
    await login(pageB, server.base, "13800000002");
    await openPeer(pageB, "林一");

    await recordVoice(pageA, 5);
    await pageA.waitForSelector(".voice-message", { timeout: 20_000 });
    await pageB.waitForSelector(".voice-message", { timeout: 20_000 });
    await pageA.waitForTimeout(1200);

    const autoTranscripts = await pageA.locator('[data-testid="voice-transcript"]').count();
    const transcribeButtons = await pageA
      .locator('[data-testid="voice-transcribe"]')
      .count();
    log("发送语音后", { autoTranscripts, transcribeButtons });

    await pageA.locator('[data-testid="voice-transcribe"]').last().click();
    await pageA.waitForSelector('[data-testid="voice-transcript"]', {
      timeout: 40_000,
    });
    const textA = (
      await pageA.locator('[data-testid="voice-transcript"]').last().innerText()
    ).trim();

    // 对方不用自己点，WebSocket 推送后直接看到同一段文字
    await pageB.waitForSelector('[data-testid="voice-transcript"]', {
      timeout: 40_000,
    });
    const textB = (
      await pageB.locator('[data-testid="voice-transcript"]').last().innerText()
    ).trim();

    // 刷新后从历史消息里恢复转写结果
    await pageA.reload({ waitUntil: "domcontentloaded" });
    await pageA.waitForSelector(".app-shell", { timeout: 20_000 });
    await openPeer(pageA, "苏晚");
    await pageA.waitForTimeout(1200);
    const restored = await pageA
      .locator('[data-testid="voice-transcript"]')
      .last()
      .innerText()
      .catch(() => "");

    await pageA.screenshot({ path: path.join(shotsDir, "asr-01-voice-transcript.png") });
    await pageB.screenshot({ path: path.join(shotsDir, "asr-02-peer-shared.png") });

    results.manual = {
      textA,
      textB,
      restored,
      textMatches: hasKeyword(textA),
      peerMatches: hasKeyword(textB),
      restoredMatches: hasKeyword(restored),
      errors,
    };
  } finally {
    await contextA.close();
    await contextB.close();
    await server.stop();
  }
  return server;
}

async function runDictationFlow(browser) {
  log("场景 B：语音输入（说话 → 文字进输入框）");
  const server = await startServer({
    dbPath: path.join(cacheDir, "dictate", "test.db"),
    auto: false,
  });
  // 桌面 ≥920px 的「克制原生」输入条按设计隐藏了语音输入按钮（native.css §12.5），
  // 语音输入只在手机/窄屏提供，所以场景 B 用手机单栏视口验证真实入口。
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    permissions: ["microphone"],
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  try {
    await waitForHealth(server.base, 20_000, server.output);
    await login(page, server.base, "13800000001");
    await openPeer(page, "苏晚");

    // 2026-11-13 M-02：手机输入条收敛为 [表情][＋][输入框][发送]，语音输入在「＋」面板里。
    const clickDictate = async () => {
      const btn = page.locator('[data-testid="dictate-btn"]').first();
      if (!(await btn.isVisible().catch(() => false))) {
        const plus = page.locator('[data-testid="composer-plus"]').first();
        if ((await plus.count()) > 0) {
          await plus.click();
          await page.waitForTimeout(500);
        }
      }
      await page.locator('[data-testid="dictate-btn"]').first().click();
    };
    await clickDictate();
    await page.waitForSelector('[data-testid="dictate-banner"]', {
      timeout: 10_000,
    });
    await page.waitForTimeout(4500);
    await clickDictate();
    // 转写可能 300ms 内就完成（本机离线识别很快），所以不等待中间的 busy 状态，
    // 直接等输入框里出现识别文本。
    await page.waitForFunction(
      () => {
        const input = document.querySelector(".composer textarea");
        return Boolean(input && String(input.value).includes("电影"));
      },
      { timeout: 40_000 },
    );
    const draft = await page.locator(".composer textarea").inputValue();
    await page.screenshot({ path: path.join(shotsDir, "asr-03-dictation.png") });
    results.dictation = {
      draft,
      matches: hasKeyword(draft),
      errors,
    };
  } finally {
    await context.close();
    await server.stop();
  }
}

async function runAutoFlow(browser) {
  log("场景 C：发出的语音自动转文字");
  const server = await startServer({
    dbPath: path.join(cacheDir, "auto", "test.db"),
    auto: true,
  });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 960 },
    permissions: ["microphone"],
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  try {
    await waitForHealth(server.base, 20_000, server.output);
    await login(page, server.base, "13800000001");
    await openPeer(page, "苏晚");
    await recordVoice(page, 5);
    await page.waitForSelector(".voice-message", { timeout: 20_000 });
    // 不点任何按钮，等自动转写结果出现
    await page.waitForSelector('[data-testid="voice-transcript"]', {
      timeout: 45_000,
    });
    const text = (
      await page.locator('[data-testid="voice-transcript"]').last().innerText()
    ).trim();
    await page.screenshot({ path: path.join(shotsDir, "asr-04-auto-transcript.png") });
    results.auto = { text, matches: hasKeyword(text), errors };
  } finally {
    await context.close();
    await server.stop();
  }
}

async function runEnglishFlow() {
  log("场景 D：英文语音自动识别 + 设置里的语言选择");
  const server = await startServer({
    dbPath: path.join(cacheDir, "english", "test.db"),
    auto: false,
  });
  // 英文语音要用英文假麦克风，所以单独启动一个浏览器实例
  const browser = await chromium.launch({
    headless: true,
    args: [
      "--use-fake-ui-for-media-stream",
      "--use-fake-device-for-media-stream",
      `--use-file-for-fake-audio-capture=${micWavEn}`,
      "--autoplay-policy=no-user-gesture-required",
    ],
  });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 960 },
    permissions: ["microphone"],
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  try {
    await waitForHealth(server.base, 20_000, server.output);
    await login(page, server.base, "13800000001");
    await openPeer(page, "苏晚");

    // 设置面板里的识别语言选项：先确认有选项、能选中英文，再切回自动
    await page.locator(".sidebar-foot .me-button").click();
    await page.waitForSelector('[data-testid="asr-lang-options"]', {
      timeout: 10_000,
    });
    const langOptions = await page
      .locator('[data-testid="asr-lang-options"] .asr-lang-option')
      .allInnerTexts();
    const pickLang = async (label) => {
      await page
        .locator('[data-testid="asr-lang-options"] .asr-lang-option')
        .filter({ hasText: label })
        .first()
        .click();
    };
    await pickLang("English");
    const storedLang = await page.evaluate(() =>
      localStorage.getItem("paopao_asr_lang"),
    );
    await pickLang("自动");
    const autoLang = await page.evaluate(() =>
      localStorage.getItem("paopao_asr_lang"),
    );
    await page.locator('.modal-head button[aria-label="关闭"]').click();
    await page.waitForTimeout(400);

    await recordVoice(page, 5);
    await page.waitForSelector(".voice-message", { timeout: 20_000 });
    await page
      .locator('[data-testid="voice-transcribe"]')
      .last()
      .click({ timeout: 10_000 })
      .catch(() => undefined);
    await page.waitForSelector('[data-testid="voice-transcript"]', {
      timeout: 45_000,
    });
    const text = (
      await page.locator('[data-testid="voice-transcript"]').last().innerText()
    ).trim();
    await page.screenshot({ path: path.join(shotsDir, "asr-05-english.png") });
    results.english = {
      text,
      matches: hasEnglishKeyword(text),
      langOptions,
      storedLang,
      autoLang,
      errors,
    };
  } finally {
    await context.close();
    await browser.close();
    await server.stop();
  }
}

makeMicFixture();
mkdirSync(shotsDir, { recursive: true });
const browser = await chromium.launch({
  headless: true,
  args: [
    "--use-fake-ui-for-media-stream",
    "--use-fake-device-for-media-stream",
    `--use-file-for-fake-audio-capture=${micWav}`,
    "--autoplay-policy=no-user-gesture-required",
  ],
});

let failed = false;
try {
  const serverA = await runManualFlow(browser);
  writeFileSync(
    path.join(cacheDir, "manual-server.log"),
    serverA.output(),
    "utf8",
  );
  await runDictationFlow(browser);
  await runAutoFlow(browser);
  await runEnglishFlow();
} catch (error) {
  failed = true;
  results.error = error instanceof Error ? `${error.message}\n${error.stack}` : String(error);
} finally {
  await browser.close();
}

const ok =
  !failed &&
  results.manual?.textMatches &&
  results.manual?.peerMatches &&
  results.manual?.restoredMatches &&
  results.dictation?.matches &&
  results.auto?.matches &&
  results.english?.matches &&
  !(results.manual?.errors?.length) &&
  !(results.dictation?.errors?.length) &&
  !(results.auto?.errors?.length) &&
  !(results.english?.errors?.length);

log("RESULT", results);
console.log(ok ? "\n✅ 语音转文字端到端测试通过" : "\n❌ 语音转文字端到端测试失败");
process.exit(ok ? 0 : 1);
