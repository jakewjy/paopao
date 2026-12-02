/**
 * 桌面版系统通知回归测试（不真正弹通知）。
 *
 * 覆盖：
 * - 切到其他软件（窗口失焦）时收到消息 → 走主进程通知
 * - 正盯着会话时收到消息 → 不打扰
 * - 在看别的会话时收到消息 → 通知 + Dock 未读角标
 * - 回到会话 → 清掉通知、角标归零
 * - 通知点击事件 → 打开对应会话
 * - 关闭窗口后应用留在后台，仍然能收到通知
 *
 * 运行前先打包：
 *   node scripts/build-desktop.mjs && node scripts/package-macos.mjs
 * 然后：
 *   node scripts/test-notifications.mjs
 */
import { _electron as electron } from "playwright";
import { existsSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";

const root = process.cwd();
const dataDir = path.join(root, ".electron-notify-test");
const logPath = path.join(root, ".electron-notify-test.log");
const port = 17993;
const base = `http://127.0.0.1:${port}`;

rmSync(dataDir, { recursive: true, force: true });
rmSync(logPath, { force: true });

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
env.PAOPAO_DATA_DIR = dataDir;
env.PAOPAO_PORT = String(port);
env.PAOPAO_NOTIFY_LOG = logPath;
env.PAOPAO_NOTIFY_DRY_RUN = "1";

const errors = [];
const checks = [];

function check(condition, name) {
  if (!condition) throw new Error(`检查失败：${name}`);
  checks.push(name);
}

function logEntries() {
  if (!existsSync(logPath)) return [];
  return readFileSync(logPath, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      try {
        return JSON.parse(line);
      } catch {
        return null;
      }
    })
    .filter(Boolean);
}

function notifyEntries() {
  return logEntries().filter((entry) => entry.event === "notify");
}

async function waitFor(predicate, timeoutMs, label) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`等待超时：${label}`);
}

async function api(pathname, init = {}) {
  const response = await fetch(`${base}${pathname}`, init);
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(`API ${pathname} 返回 ${response.status}: ${JSON.stringify(data)}`);
  }
  return data;
}

const app = await electron.launch({
  executablePath: path.join(root, "release/泡泡.app/Contents/MacOS/Electron"),
  args: ["--no-sandbox", "--disable-gpu"],
  env,
  timeout: 30000,
});

try {
  const page = await app.firstWindow();
  page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));

  await page.waitForLoadState("domcontentloaded");
  await page.waitForTimeout(900);
  await page.locator('input[inputmode="tel"]').fill("13800000001");
  await page.locator('input[inputmode="numeric"]').fill("123456");
  await page.getByRole("button", { name: /进入泡泡/ }).click();
  await page.waitForSelector(".app-shell", { timeout: 15000 });
  await page.waitForTimeout(800);

  // Playwright 启动的 Electron 在无头环境里 document.hasFocus() 不可靠，
  // 通知判断用的是主进程的窗口焦点状态，这里直接 blur/focus 窗口来模拟。
  const setWindowActive = async (active) => {
    await app.evaluate(
      ({ app: electronApp, BrowserWindow }, shouldFocus) => {
        const target = BrowserWindow.getAllWindows()[0];
        if (!target) return;
        if (shouldFocus) {
          target.show();
          electronApp.focus({ steal: true });
          target.focus();
        } else {
          target.blur();
        }
      },
      active,
    );
    await page.waitForTimeout(400);
  };

  const bridge = await page.evaluate(async () => ({
    hasBridge: Boolean(window.paopaoDesktop),
    platform: window.paopaoDesktop?.platform ?? null,
    state: await window.paopaoDesktop?.state?.().catch(() => null),
  }));
  check(bridge.hasBridge, "preload 通知桥已注入");
  check(bridge.platform === "darwin", "运行在 macOS 桌面端");
  check(bridge.state?.supported === true, "系统支持桌面通知");

  // 用另一个账号（苏晚）通过 API 发消息，模拟“对方发来消息”。
  const peer = await api("/api/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ phone: "13800000002", code: "123456" }),
  });
  const peerHeaders = {
    "content-type": "application/json",
    authorization: `Bearer ${peer.token}`,
  };
  const peerBootstrap = await api("/api/bootstrap", { headers: peerHeaders });
  const peerConversation = peerBootstrap.conversations.find(
    (conversation) => conversation.peer.name === "林一",
  );
  check(Boolean(peerConversation), "苏晚侧找到与林一的会话");
  const conversationId = peerConversation.id;

  let clientSeq = 0;
  async function sendFromPeer(text) {
    clientSeq += 1;
    await api(`/api/conversations/${conversationId}/messages`, {
      method: "POST",
      headers: peerHeaders,
      body: JSON.stringify({
        content: text,
        clientMsgId: `notify-test-${Date.now()}-${clientSeq}`,
      }),
    });
    await page.waitForTimeout(900);
  }

  // 打开与苏晚的会话，然后模拟切到其他软件。
  await page
    .locator(".conversation", { hasText: "苏晚" })
    .first()
    .click();
  await page.waitForTimeout(500);
  await setWindowActive(false);
  const backgroundWindowState = await page.evaluate(() =>
    window.paopaoDesktop.windowState(),
  );
  check(
    backgroundWindowState.focused === false,
    "窗口已失焦（用户在用其他软件）",
  );

  await sendFromPeer("你在吗？我到家了");
  const firstNotification = notifyEntries().at(-1);
  check(Boolean(firstNotification), "失焦时收到消息会发系统通知");
  check(firstNotification.dryRun === true, "测试模式不真正弹出通知");
  check(firstNotification.title === "苏晚", "通知标题显示对方昵称");
  check(firstNotification.body === "你在吗？我到家了", "通知正文显示消息内容");
  check(firstNotification.conversationId === conversationId, "通知绑定正确会话");
  check(firstNotification.wakeRequested === true, "请求了息屏点亮屏幕");
  await page.waitForSelector("text=你在吗？我到家了", { timeout: 5000 });

  // 窗口回到前台并且正看着这个会话：不应该再弹通知。
  await app.evaluate(({ app: electronApp, BrowserWindow }) => {
    const target = BrowserWindow.getAllWindows()[0];
    target.show();
    electronApp.focus({ steal: true });
    target.focus();
  });
  await page.waitForTimeout(500);
  await setWindowActive(true);
  const focusedWindowState = await page.evaluate(() =>
    window.paopaoDesktop.windowState(),
  );
  check(focusedWindowState.focused === true, "窗口已回到前台");
  const beforeFocused = notifyEntries().length;
  await sendFromPeer("这条不应该打扰我");
  await page.waitForTimeout(400);
  check(
    notifyEntries().length === beforeFocused,
    "正在看这个会话时不发通知",
  );
  await page.waitForSelector("text=这条不应该打扰我", { timeout: 5000 });

  // 看别的会话时收到苏晚的消息：通知 + Dock 角标。
  await page
    .locator(".conversation", { hasText: "陈默" })
    .first()
    .click();
  await page.waitForTimeout(500);
  await setWindowActive(false);
  await sendFromPeer("看角标：这是苏晚发的");
  const badge = await app.evaluate(({ app: electronApp }) =>
    electronApp.dock?.getBadge?.() ?? "",
  );
  check(badge === "1", `未读角标为 1（实际 ${JSON.stringify(badge)}）`);
  const badgeNotification = notifyEntries().at(-1);
  check(badgeNotification.title === "苏晚", "看别的会话时仍会通知苏晚的消息");

  // 回到苏晚会话：通知清掉、角标归零。
  await app.evaluate(({ app: electronApp, BrowserWindow }) => {
    const target = BrowserWindow.getAllWindows()[0];
    target.show();
    electronApp.focus({ steal: true });
    target.focus();
  });
  await page.waitForTimeout(400);
  await setWindowActive(true);
  await page
    .locator(".conversation", { hasText: "苏晚" })
    .first()
    .click();
  await page.waitForTimeout(1200);
  const badgeAfterRead = await app.evaluate(({ app: electronApp }) =>
    electronApp.dock?.getBadge?.() ?? "",
  );
  check(badgeAfterRead === "", "读完消息后角标清空");
  const cleared = logEntries().filter((entry) => entry.event === "cleared");
  check(
    cleared.some((entry) => entry.id === `paopao-msg-${conversationId}`),
    "读完会话后从通知中心移除对应通知",
  );

  // 通知点击后打开对应会话。
  await page
    .locator(".conversation", { hasText: "陈默" })
    .first()
    .click();
  await page.waitForTimeout(400);
  await app.evaluate(({ BrowserWindow }, targetConversationId) => {
    BrowserWindow.getAllWindows()[0].webContents.send(
      "paopao:notification:open",
      targetConversationId,
    );
  }, conversationId);
  await page.waitForTimeout(500);
  const chatName = await page.locator(".chat-name").first().textContent();
  check(String(chatName).includes("苏晚"), "点击通知后打开对应会话");

  // 关闭窗口后应用留在后台：窗口隐藏但进程/长连接还在，仍能收到通知。
  await setWindowActive(false);
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0].close();
  });
  await page.waitForTimeout(600);
  const hidden = await app.evaluate(({ BrowserWindow }) => {
    const target = BrowserWindow.getAllWindows()[0];
    return target ? !target.isVisible() : false;
  });
  check(hidden, "关闭窗口后只是隐藏，应用继续在后台运行");
  check((await page.evaluate(() => 1)) === 1, "隐藏后渲染进程仍存活（WebSocket 不断线）");
  await sendFromPeer("窗口关了也要提醒");
  const hiddenNotification = notifyEntries().at(-1);
  check(
    hiddenNotification.body === "窗口关了也要提醒",
    "窗口关闭后仍会收到系统通知",
  );

  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0].show();
  });

  console.log(
    JSON.stringify(
      {
        checks,
        notifications: notifyEntries().map((entry) => ({
          title: entry.title,
          body: entry.body,
          conversationId: entry.conversationId,
        })),
        badgeAfterUnread: badge,
        badgeAfterRead,
        cleared: cleared.length,
        errors,
      },
      null,
      2,
    ),
  );
  if (errors.length) process.exitCode = 1;
} finally {
  await app.close().catch(() => undefined);
}
