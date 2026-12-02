/**
 * 真实投递测试：确认打包后的 泡泡.app 能把通知送进 macOS 通知中心。
 * 锁屏提醒依赖的正是系统通知中心，所以这一步通过就说明锁屏/通知中心链路可用。
 *
 * 会真的弹出一条测试通知（约几秒），运行前先打包：
 *   node scripts/build-desktop.mjs && node scripts/package-macos.mjs
 * 然后：
 *   node scripts/test-notification-delivery.mjs
 */
import { _electron as electron } from "playwright";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";

const root = process.cwd();
const dataDir = path.join(root, ".electron-notify-delivery");
const logPath = path.join(root, ".electron-notify-delivery.log");
const shotsDir = path.join(root, "shots");
const port = 17994;
const base = `http://127.0.0.1:${port}`;

rmSync(dataDir, { recursive: true, force: true });
rmSync(logPath, { force: true });
mkdirSync(shotsDir, { recursive: true });

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
env.PAOPAO_DATA_DIR = dataDir;
env.PAOPAO_PORT = String(port);
env.PAOPAO_NOTIFY_LOG = logPath;

function check(condition, name) {
  if (!condition) throw new Error(`检查失败：${name}`);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function entries() {
  if (!existsSync(logPath)) return [];
  return readFileSync(logPath, "utf8")
    .split("\n")
    .filter(Boolean)
    .flatMap((line) => {
      try {
        return [JSON.parse(line)];
      } catch {
        return [];
      }
    });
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
  await page.waitForLoadState("domcontentloaded");
  await page.waitForTimeout(900);
  await page.locator('input[inputmode="tel"]').fill("13800000001");
  await page.locator('input[inputmode="numeric"]').fill("123456");
  await page.getByRole("button", { name: /进入泡泡/ }).click();
  await page.waitForSelector(".app-shell", { timeout: 15000 });
  await page.waitForTimeout(900);

  // 清掉上一轮留下的通知，保证断言只看到本轮结果。
  await app.evaluate(({ Notification }) => {
    Notification.removeAll();
  });

  // 1) 设置里的“发送测试”按钮走的就是 bridge.test()。
  const testResult = await page.evaluate(() => window.paopaoDesktop.test());
  check(testResult?.ok === true, "测试通知发送成功（没有 failed 事件）");
  check(testResult?.supported === true, "系统通知能力可用");

  // 2) 真实消息通知：模拟用户在用其他软件（主进程窗口失焦）。
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0].blur();
  });
  await page.waitForTimeout(500);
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
  const conversation = peerBootstrap.conversations.find(
    (item) => item.peer.name === "林一",
  );
  check(Boolean(conversation), "苏晚侧找到与林一的会话");
  await page
    .locator(".conversation", { hasText: "苏晚" })
    .first()
    .click();
  await page.waitForTimeout(500);

  const body = `真实通知测试 ${Date.now()}`;
  await api(`/api/conversations/${conversation.id}/messages`, {
    method: "POST",
    headers: peerHeaders,
    body: JSON.stringify({
      content: body,
      clientMsgId: `delivery-test-${Date.now()}`,
    }),
  });

  // 等主进程完成投递并留一张屏幕截图（通知横幅在屏幕右上角）。
  await sleep(1200);
  let bannerShot = null;
  try {
    bannerShot = path.join("shots", "45-notification-banner.png");
    execFileSync("screencapture", ["-x", path.join(root, bannerShot)], {
      timeout: 15_000,
    });
  } catch (error) {
    console.warn("截屏失败（不影响通知断言）：", error.message);
    bannerShot = null;
  }

  const history = await app.evaluate(async ({ Notification }) => {
    const delivered = await Notification.getHistory();
    return delivered.map((item) => ({
      id: item.id,
      title: item.title,
      subtitle: item.subtitle,
      body: item.body,
    }));
  });
  const delivered = history.find((item) => item.body === body);
  check(
    delivered?.id === `paopao-msg-${conversation.id}`,
    "真实消息已进入 macOS 通知中心",
  );
  check(delivered.title === "苏晚", "通知中心里的标题正确");
  const testDelivered = history.some((item) => item.id === "paopao-test");
  check(testDelivered, "测试通知也进入了通知中心");
  const logEvents = entries().map((entry) => entry.event);
  check(logEvents.includes("shown"), "主进程收到了系统 show 事件");
  check(!logEvents.includes("failed"), "主进程没有收到 failed 事件");

  // 收尾：把测试通知从通知中心移除。
  await app.evaluate(({ Notification }) => {
    Notification.removeAll();
  });

  console.log(
    JSON.stringify(
      {
        testResult,
        history,
        bannerShot,
        logEvents,
        ok: true,
      },
      null,
      2,
    ),
  );
} finally {
  await app.close().catch(() => undefined);
}
