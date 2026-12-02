/**
 * 「把泡泡装到桌面 / 主屏幕」端到端回归。
 *
 * 覆盖：
 * - manifest / Service Worker / 图标都能从站点根路径拿到，MIME 正确；
 * - index.html 带 manifest、apple-touch-icon，安卓和 iOS 都认；
 * - 登录页出现安装入口，Mac Chrome 文案是「安装到程序坞」；
 * - 点安装 → 弹分步指引（headless Chrome 不会真的弹系统安装框）；
 * - iPhone Safari 指引是「分享 → 添加到主屏幕」；
 * - 安卓 Chrome 指引是「⋮ → 安装应用 / 添加到主屏幕」，落点是手机桌面；
 * - 登录后设置页也有「安装到桌面」入口；
 * - 收到 appinstalled 后入口变「已安装」，不会重复引导；
 * - 深色模式下入口可读；页面无 console error / pageerror。
 *
 * 运行：
 *   PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" node scripts/test-install.mjs
 */
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import process from "node:process";

process.env.PLAYWRIGHT_BROWSERS_PATH ??= path.join(process.cwd(), ".playwright-browsers");
const { chromium, devices } = await import("playwright");

const root = process.cwd();
const shotsDir = path.join(root, "shots");
const workDir = path.join(root, ".cache/install-e2e");
mkdirSync(shotsDir, { recursive: true });

const failures = [];
const errors = [];
function check(condition, message) {
  if (!condition) failures.push(message);
}
function log(step, data) {
  console.log(`\n=== ${step} ===`);
  if (data !== undefined) console.log(JSON.stringify(data, null, 2));
}

let nextPort = 18961;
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

async function startServer() {
  rmSync(path.join(workDir, "test.db"), { recursive: true, force: true });
  mkdirSync(path.dirname(path.join(workDir, "test.db")), { recursive: true });
  const port = await freePort();
  const child = spawn(process.execPath, [path.join(root, "server/src/index.ts")], {
    cwd: root,
    env: {
      ...process.env,
      PORT: String(port),
      HOST: "127.0.0.1",
      DB_PATH: path.join(workDir, "test.db"),
      STATIC_DIR: path.join(root, "dist"),
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  child.stdout.on("data", (chunk) => (output += chunk.toString()));
  child.stderr.on("data", (chunk) => (output += chunk.toString()));
  return {
    base: `http://127.0.0.1:${port}`,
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

async function waitForHealth(base, timeout = 20_000, readLog = null) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(700) });
      if (response.ok) return;
    } catch {
      // still booting
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`服务端启动超时${readLog ? `\n${readLog()}` : ""}`);
}

function watchPage(page, label) {
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(`[${label}] console: ${message.text()}`);
  });
  page.on("pageerror", (error) => {
    errors.push(`[${label}] pageerror: ${error.message}`);
  });
  page.on("requestfailed", (request) => {
    errors.push(`[${label}] requestfailed: ${request.url()} ${request.failure()?.errorText ?? ""}`);
  });
  page.on("response", (response) => {
    if (response.status() >= 400) {
      errors.push(`[${label}] HTTP ${response.status()}: ${response.url()}`);
    }
  });
}

/** 等 Service Worker 注册完成（注册在 window load 之后触发）。 */
async function serviceWorkerScopes(page) {
  return page.evaluate(async () => {
    if (!("serviceWorker" in navigator)) return [];
    for (let attempt = 0; attempt < 60; attempt += 1) {
      const registrations = await navigator.serviceWorker.getRegistrations();
      if (registrations.length) {
        return registrations.map((registration) => ({
          scope: registration.scope,
          active: Boolean(registration.active),
        }));
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    return [];
  });
}

/**
 * 把浏览器真实的 beforeinstallprompt 拦住，让测试稳定走「分步指引」分支；
 * 手工 dispatch 的合成事件（isTrusted=false）仍然放行，用来覆盖一键安装路径。
 */
async function blockNativePrompt(context) {
  await context.addInitScript(() => {
    window.addEventListener(
      "beforeinstallprompt",
      (event) => {
        if (event.isTrusted) event.stopImmediatePropagation();
      },
      true,
    );
  });
}

/** 打开引导弹窗并返回里面所有步骤文字。 */
async function openGuide(page) {
  const entry = page.locator('[data-testid="install-entry"]');
  await entry.waitFor({ state: "visible" });
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const promptReady = await entry.getAttribute("data-prompt-ready");
    await entry.click();
    if (promptReady === "true") {
      // headless Chrome 不渲染系统安装框；这条路径只确认点击没有报错。
      await page.waitForTimeout(600);
      return { promptReady: true, steps: [] };
    }
    try {
      await page.waitForSelector('[data-testid="install-guide"]', { timeout: 5000 });
      const steps = await page
        .locator('[data-testid="install-guide-step"]')
        .allInnerTexts();
      // 等弹窗的 morph / 淡入动画结束，截图和后续点击都稳定。
      await page.waitForTimeout(700);
      return { promptReady: false, steps };
    } catch (error) {
      // 极少数情况下浏览器在「读属性」和「点击」之间派发了 beforeinstallprompt，
      // 第一次点击走了原生安装框（headless 里看不到）。再点一次就会打开步骤。
      if (attempt === 0) continue;
      await page.screenshot({ path: path.join(shotsDir, "install-debug-fail.png") });
      const state = await page.evaluate(() => ({
        promptReady: document
          .querySelector('[data-testid="install-entry"]')
          ?.getAttribute("data-prompt-ready"),
        guides: document.querySelectorAll('[data-testid="install-guide"]').length,
        modals: document.querySelectorAll(".modal-card").length,
      }));
      console.error("[install] 步骤弹窗没有打开：", state);
      throw error;
    }
  }
  throw new Error("步骤弹窗没有打开");
}

const server = await startServer();
const browser = await chromium.launch({ headless: true });
let desktopContext = null;
let settingsContext = null;
let iphoneContext = null;
let androidContext = null;
let installedContext = null;
let promptContext = null;

try {
  await waitForHealth(server.base, 20_000, server.output);
  const base = server.base;

  // ---------- 1. 安装所需的静态资源 ----------
  log("1. manifest / Service Worker / 图标");
  const manifestResponse = await fetch(`${base}/manifest.webmanifest`);
  check(manifestResponse.status === 200, `manifest 状态码 ${manifestResponse.status}`);
  const manifestType = manifestResponse.headers.get("content-type") ?? "";
  check(
    manifestType.startsWith("application/manifest+json"),
    `manifest Content-Type 应为 application/manifest+json，实际 ${manifestType}`,
  );
  const manifest = await manifestResponse.json();
  check(manifest.name?.includes("泡泡"), "manifest name 应包含泡泡");
  check(manifest.short_name === "泡泡", `manifest short_name 应为泡泡，实际 ${manifest.short_name}`);
  check(manifest.start_url === "/", `manifest start_url 应为 /，实际 ${manifest.start_url}`);
  check(manifest.display === "standalone", `manifest display 应为 standalone，实际 ${manifest.display}`);
  const iconSizes = (manifest.icons ?? []).map((icon) => icon.sizes);
  check(iconSizes.includes("192x192"), "manifest 缺少 192×192 图标");
  check(iconSizes.includes("512x512"), "manifest 缺少 512×512 图标");
  check(
    (manifest.icons ?? []).some((icon) => icon.purpose === "maskable"),
    "manifest 缺少 maskable 图标（安卓自适应图标会裁切）",
  );
  // 换图标必须换 URL：图标文件名固定，URL 不带 ?v=<内容哈希> 的话，
  // 浏览器 / iOS 主屏幕 / CDN 会一直用缓存里的旧图标（2026-11-12 双泡图标事故）。
  for (const icon of manifest.icons ?? []) {
    check(
      /\?v=[0-9a-f]{6,}$/.test(String(icon.src)),
      `manifest 图标缺少内容版本号：${icon.src}`,
    );
  }

  for (const icon of manifest.icons ?? []) {
    const response = await fetch(`${base}${icon.src}`);
    const type = response.headers.get("content-type") ?? "";
    check(response.status === 200, `图标 ${icon.src} 状态码 ${response.status}`);
    check(type.startsWith("image/png"), `图标 ${icon.src} Content-Type 应为 image/png，实际 ${type}`);
  }

  const html = await (await fetch(`${base}/`)).text();
  const appleHref = html.match(
    /<link rel="apple-touch-icon"[^>]*href="([^"]+)"/,
  )?.[1];
  check(Boolean(appleHref), "index.html 缺少 apple-touch-icon");
  check(
    Boolean(appleHref && /\?v=[0-9a-f]{6,}$/.test(appleHref)),
    `apple-touch-icon 缺少内容版本号：${appleHref}`,
  );

  const appleIcon = await fetch(`${base}${appleHref ?? "/icons/apple-touch-icon-180.png"}`);
  check(appleIcon.status === 200, `apple-touch-icon 状态码 ${appleIcon.status}`);

  const swResponse = await fetch(`${base}/sw.js`);
  const swType = swResponse.headers.get("content-type") ?? "";
  check(swResponse.status === 200, `sw.js 状态码 ${swResponse.status}`);
  check(swType.includes("javascript"), `sw.js Content-Type 应为 javascript，实际 ${swType}`);

  check(html.includes('rel="manifest"'), "index.html 缺少 manifest link");
  check(html.includes("manifest.webmanifest"), "index.html 的 manifest 地址不对");

  // ---------- 2. 桌面 Chrome：登录页入口 + 分步指引 + Service Worker ----------
  log("2. 桌面 Chrome：安装入口 / Service Worker");
  desktopContext = await browser.newContext({ viewport: { width: 1440, height: 960 } });
  await blockNativePrompt(desktopContext);
  const desktop = await desktopContext.newPage();
  watchPage(desktop, "desktop");
  await desktop.goto(base, { waitUntil: "networkidle" });
  const desktopEntry = desktop.locator('[data-testid="install-entry"]');
  await desktopEntry.waitFor({ state: "visible" });
  const desktopEntryText = (await desktopEntry.innerText()).replace(/\s+/g, " ");
  check(
    desktopEntryText.includes("安装到程序坞"),
    `Mac Chrome 登录页入口应写「安装到程序坞」，实际：${desktopEntryText}`,
  );
  await desktop.screenshot({ path: path.join(shotsDir, "install-auth-desktop.png") });

  const scopes = await serviceWorkerScopes(desktop);
  check(scopes.length > 0, "Service Worker 应已注册（Chrome 判断可安装的条件之一）");
  check(
    scopes.some((item) => item.scope === `${base}/`),
    `Service Worker scope 应为站点根，实际 ${JSON.stringify(scopes)}`,
  );

  // Chrome 自己的安装条件检查（DevTools → Application → Manifest 用的同一套）。
  try {
    const cdp = await desktopContext.newCDPSession(desktop);
    const installability = await cdp.send("Page.getInstallabilityErrors");
    const installErrors = (installability.installabilityErrors ?? []).map(
      (item) => item.errorId,
    );
    check(
      installErrors.length === 0,
      `Chrome 判定不可安装：${JSON.stringify(installability.installabilityErrors)}`,
    );
    const manifestCheck = await cdp.send("Page.getAppManifest");
    check(
      (manifestCheck.errors ?? []).length === 0,
      `Chrome 解析 manifest 有错：${JSON.stringify(manifestCheck.errors)}`,
    );
  } catch (error) {
    check(false, `Chrome 安装条件检查失败：${error.message}`);
  }

  const desktopGuide = await openGuide(desktop);
  if (!desktopGuide.promptReady) {
    const guideText = desktopGuide.steps.join("\n");
    check(desktopGuide.steps.length >= 3, `桌面安装步骤太少：${desktopGuide.steps.length}`);
    check(/安装图标|安装 泡泡|安装程序坞|文件/.test(guideText), `桌面指引缺安装动作：${guideText}`);
    await desktop.screenshot({ path: path.join(shotsDir, "install-guide-desktop.png") });
    await desktop.getByRole("button", { name: "知道了" }).click();
    await desktop.waitForTimeout(300);
    check(
      (await desktop.locator('[data-testid="install-guide"]').count()) === 0,
      "点「知道了」后安装指引应关闭",
    );
  }

  // ---------- 3. 装好后的状态：appinstalled / 原生安装框 accepted ----------
  log("3. 装好后入口显示「已安装」");
  installedContext = await browser.newContext({ viewport: { width: 1440, height: 960 } });
  await blockNativePrompt(installedContext);
  const installedPage = await installedContext.newPage();
  watchPage(installedPage, "installed");
  await installedPage.goto(base, { waitUntil: "networkidle" });
  await installedPage.locator('[data-testid="install-entry"]').waitFor({ state: "visible" });
  await installedPage.evaluate(() => {
    window.dispatchEvent(new Event("appinstalled"));
  });
  await installedPage.waitForFunction(
    () =>
      document
        .querySelector('[data-testid="install-entry"]')
        ?.textContent?.includes("已安装") === true,
    { timeout: 5000 },
  );
  const installedText = (
    await installedPage.locator('[data-testid="install-entry"]').innerText()
  ).replace(/\s+/g, " ");
  check(
    installedText.includes("已安装到程序坞"),
    `装好后应显示「已安装到程序坞」，实际：${installedText}`,
  );
  await installedPage.screenshot({ path: path.join(shotsDir, "install-auth-installed.png") });

  // 浏览器原生安装框返回 accepted 时也立即切到已安装，不用等 appinstalled 事件。
  promptContext = await browser.newContext({ viewport: { width: 1440, height: 960 } });
  await blockNativePrompt(promptContext);
  const promptPage = await promptContext.newPage();
  watchPage(promptPage, "prompt");
  await promptPage.goto(base, { waitUntil: "networkidle" });
  const promptEntry = promptPage.locator('[data-testid="install-entry"]');
  await promptEntry.waitFor({ state: "visible" });
  await promptPage.evaluate(() => {
    window.__installPrompted = false;
    const event = new Event("beforeinstallprompt");
    event.prompt = async () => {
      window.__installPrompted = true;
    };
    event.userChoice = Promise.resolve({ outcome: "accepted", platform: "web" });
    window.dispatchEvent(event);
  });
  await promptPage.waitForFunction(
    () =>
      document
        .querySelector('[data-testid="install-entry"]')
        ?.getAttribute("data-prompt-ready") === "true",
    { timeout: 5000 },
  );
  check(
    (await promptEntry.innerText()).includes("安装到程序坞"),
    "浏览器可一键安装时，入口仍应说明装到程序坞",
  );
  await promptEntry.click();
  await promptPage.waitForFunction(
    () =>
      document
        .querySelector('[data-testid="install-entry"]')
        ?.textContent?.includes("已安装") === true,
    { timeout: 5000 },
  );
  check(
    await promptPage.evaluate(() => window.__installPrompted === true),
    "点击入口应调用浏览器原生安装框 prompt()",
  );

  // ---------- 4. iPhone Safari：添加到主屏幕指引 ----------
  log("4. iPhone Safari：添加到主屏幕");
  iphoneContext = await browser.newContext({ ...devices["iPhone 14"] });
  await blockNativePrompt(iphoneContext);
  const iphone = await iphoneContext.newPage();
  watchPage(iphone, "iphone");
  await iphone.goto(base, { waitUntil: "networkidle" });
  const iphoneEntry = iphone.locator('[data-testid="install-entry"]');
  await iphoneEntry.waitFor({ state: "visible" });
  check(
    (await iphoneEntry.innerText()).includes("安装到主屏幕"),
    "iPhone 入口应写「安装到主屏幕」",
  );
  const iphoneGuide = await openGuide(iphone);
  const iphoneSteps = iphoneGuide.steps.join("\n");
  check(iphoneGuide.steps.length >= 2, "iPhone 安装步骤太少");
  check(/分享/.test(iphoneSteps), `iPhone 指引应提到「分享」，实际：${iphoneSteps}`);
  check(/添加到主屏幕/.test(iphoneSteps), `iPhone 指引应提到「添加到主屏幕」，实际：${iphoneSteps}`);
  await iphone.screenshot({ path: path.join(shotsDir, "install-guide-iphone.png") });

  // ---------- 5. 安卓 Chrome：⋮ → 安装应用 / 添加到主屏幕 ----------
  log("5. 安卓 Chrome：安装到手机桌面");
  androidContext = await browser.newContext({ ...devices["Pixel 7"] });
  await blockNativePrompt(androidContext);
  const android = await androidContext.newPage();
  watchPage(android, "android");
  await android.goto(base, { waitUntil: "networkidle" });
  const androidEntry = android.locator('[data-testid="install-entry"]');
  await androidEntry.waitFor({ state: "visible" });
  check(
    (await androidEntry.innerText()).includes("安装到手机桌面"),
    "安卓入口应写「安装到手机桌面」",
  );
  const androidGuide = await openGuide(android);
  const androidSteps = androidGuide.steps.join("\n");
  check(androidGuide.steps.length >= 2, "安卓安装步骤太少");
  check(/⋮/.test(androidSteps), `安卓指引应提到浏览器菜单「⋮」，实际：${androidSteps}`);
  check(
    /安装应用|添加到主屏幕/.test(androidSteps),
    `安卓指引应提到「安装应用 / 添加到主屏幕」，实际：${androidSteps}`,
  );
  await android.screenshot({ path: path.join(shotsDir, "install-guide-android.png") });
  await android.getByRole("button", { name: "知道了" }).click();

  // ---------- 6. 登录后的设置页入口 ----------
  log("6. 设置页安装入口");
  settingsContext = await browser.newContext({ viewport: { width: 1440, height: 960 } });
  const settingsPage = await settingsContext.newPage();
  watchPage(settingsPage, "settings");
  await settingsPage.goto(base, { waitUntil: "domcontentloaded" });
  await settingsPage.locator(".demo-account", { hasText: "林一" }).first().click();
  await settingsPage.waitForSelector(".app-shell", { timeout: 20_000 });
  await settingsPage.waitForTimeout(600);
  await settingsPage.locator('[aria-label="打开账号与设置"]').first().click();
  const settingsRow = settingsPage.locator('[data-testid="install-settings"]');
  await settingsRow.waitFor({ state: "visible", timeout: 8000 });
  // 等弹窗 morph 结束，并把安装这一行滚进可视区再截图。
  await settingsPage.waitForTimeout(700);
  await settingsRow.scrollIntoViewIfNeeded();
  await settingsPage.waitForTimeout(400);
  const settingsText = (await settingsRow.innerText()).replace(/\s+/g, " ");
  check(settingsText.includes("安装到程序坞"), `设置页应显示「安装到程序坞」，实际：${settingsText}`);
  check(settingsText.includes("安装"), "设置页安装入口应可点击");
  await settingsPage.screenshot({ path: path.join(shotsDir, "install-settings-desktop.png") });

  // ---------- 7. 深色模式下的登录页入口 ----------
  log("7. 深色模式可读性");
  const darkContext = await browser.newContext({
    viewport: { width: 1440, height: 960 },
    colorScheme: "dark",
  });
  const darkPage = await darkContext.newPage();
  watchPage(darkPage, "dark");
  await darkPage.goto(base, { waitUntil: "networkidle" });
  const darkEntry = darkPage.locator('[data-testid="install-entry"]');
  await darkEntry.waitFor({ state: "visible" });
  const darkBox = await darkEntry.boundingBox();
  check(Boolean(darkBox && darkBox.height > 30), "深色模式下安装入口应有足够点击高度");
  await darkPage.screenshot({ path: path.join(shotsDir, "install-auth-dark.png") });
  await darkContext.close();
} catch (error) {
  console.error("[install] 测试中断：", error?.message ?? error);
  console.error("[install] 已收集的失败：", JSON.stringify(failures, null, 2));
  console.error("[install] 已收集的页面错误：", JSON.stringify(errors, null, 2));
  for (const [name, context] of [
    ["desktop", desktopContext],
    ["installed", installedContext],
    ["prompt", promptContext],
    ["iphone", iphoneContext],
    ["android", androidContext],
    ["settings", settingsContext],
  ]) {
    try {
      const pages = context?.pages() ?? [];
      for (const page of pages) {
        const state = await page.evaluate(() => ({
          url: location.href,
          title: document.title,
          root: document.getElementById("root")?.innerText?.slice(0, 200) ?? "",
          splash: Boolean(document.querySelector(".boot-splash")),
          entry: document.querySelectorAll('[data-testid="install-entry"]').length,
        }));
        console.error(`[install] page ${name}:`, JSON.stringify(state));
      }
    } catch {
      // ignore
    }
  }
  throw error;
} finally {
  for (const context of [
    desktopContext,
    settingsContext,
    iphoneContext,
    androidContext,
    installedContext,
    promptContext,
  ]) {
    await context?.close().catch(() => {});
  }
  await browser.close().catch(() => {});
  await server.stop();
}

const summary = { baseUrl: server.base, failures, errors };
console.log(JSON.stringify(summary, null, 2));
if (failures.length || errors.length) process.exitCode = 1;
