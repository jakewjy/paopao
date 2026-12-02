/**
 * 设置面板里的通知选项回归测试。
 * - 三个开关（消息提醒 / 提示音 / 息屏锁屏提醒）可用并持久化
 * - “发送测试”能拿到主进程结果
 * - 关闭消息提醒后不再发系统通知，重新打开后恢复
 *
 * 运行前先打包：
 *   node scripts/build-desktop.mjs && node scripts/package-macos.mjs
 * 然后：
 *   node scripts/test-notification-settings.mjs
 */
import { _electron as electron } from "playwright";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";

const root = process.cwd();
const dataDir = path.join(root, ".electron-notify-settings-test");
const logPath = path.join(root, ".electron-notify-settings-test.log");
const shotsDir = path.join(root, "shots");
const port = 17996;
const base = `http://127.0.0.1:${port}`;

rmSync(dataDir, { recursive: true, force: true });
rmSync(logPath, { force: true });
mkdirSync(shotsDir, { recursive: true });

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

function notifyEntries() {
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
    })
    .filter((entry) => entry.event === "notify");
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

  // 模拟“用户在用其他软件”：直接让主进程窗口失焦。
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0].blur();
  });
  await page
    .locator(".conversation", { hasText: "苏晚" })
    .first()
    .click();
  await page.waitForTimeout(400);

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
  let clientSeq = 0;
  async function sendFromPeer(text) {
    clientSeq += 1;
    await api(`/api/conversations/${conversation.id}/messages`, {
      method: "POST",
      headers: peerHeaders,
      body: JSON.stringify({
        content: text,
        clientMsgId: `settings-test-${Date.now()}-${clientSeq}`,
      }),
    });
    await page.waitForTimeout(900);
  }

  // 打开设置，确认通知区域。
  await page.locator(".me-button").click();
  await page.waitForSelector(".notify-settings", { timeout: 5000 });
  const switches = page.locator(".notify-settings .switch input");
  check((await switches.count()) === 3, "设置里有三个通知开关");
  const labels = await page
    .locator(".notify-settings .settings-row b")
    .allTextContents();
  check(labels.includes("消息提醒"), "有消息提醒开关");
  check(labels.includes("提示音"), "有提示音开关");
  check(labels.includes("息屏 / 锁屏也提醒"), "有息屏/锁屏提醒开关");

  await page.locator(".notify-settings").scrollIntoViewIfNeeded();
  await page.locator(".notify-settings").screenshot({
    path: path.join(shotsDir, "46-notification-settings.png"),
  });

  // 测试按钮：dry-run 模式走同一个主进程路径。
  await page.getByRole("button", { name: "发送测试" }).click();
  await page.waitForTimeout(700);
  const toastText = await page.locator(".toast").first().textContent().catch(() => "");
  check(
    String(toastText).includes("测试通知已发送"),
    "发送测试按钮能拿到主进程成功结果",
  );

  // 关闭消息提醒后不应再发通知（点可见的开关轨道，input 本身是不可见的）。
  await page.locator(".notify-settings .switch").nth(0).click();
  await page.waitForTimeout(300);
  const beforeOff = notifyEntries().length;
  await sendFromPeer("关闭提醒后不应通知");
  await page.waitForTimeout(500);
  check(notifyEntries().length === beforeOff, "关闭消息提醒后不再发系统通知");

  // 刷新页面后设置仍然保留（localStorage 持久化）。
  await page.reload();
  await page.waitForSelector(".app-shell", { timeout: 15000 });
  await page.waitForTimeout(900);
  // 刷新后进程还在后台，继续停在苏晚会话并保持窗口失焦。
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0].blur();
  });
  await page
    .locator(".conversation", { hasText: "苏晚" })
    .first()
    .click();
  await page.waitForTimeout(500);
  await page.locator(".me-button").click();
  await page.waitForSelector(".notify-settings", { timeout: 5000 });
  const enabledAfterReload = await page
    .locator(".notify-settings .switch input")
    .nth(0)
    .isChecked();
  check(enabledAfterReload === false, "关闭状态在刷新后仍然保留");

  // 重新打开后恢复通知。
  await page.locator(".notify-settings .switch").nth(0).click();
  await page.waitForTimeout(300);
  const beforeOn = notifyEntries().length;
  await sendFromPeer("重新打开提醒后应该通知");
  await page.waitForTimeout(700);
  check(notifyEntries().length > beforeOn, "重新打开消息提醒后恢复通知");
  const last = notifyEntries().at(-1);
  check(last.body === "重新打开提醒后应该通知", "恢复后的通知内容正确");

  // 关闭设置弹窗，避免影响后续截图。
  await page.getByRole("button", { name: "关闭" }).click();
  await page.waitForTimeout(300);

  console.log(
    JSON.stringify(
      {
        checks,
        notificationCount: notifyEntries().length,
        toastText,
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
