/**
 * 真实前后台切换测试：验证“用户在用其他软件时收到系统通知”。
 *
 * 前面的 Playwright 用例会在无头环境里伪造 hasFocus。这个脚本改用
 * LaunchServices（open --env）启动真正的 .app，再用 Finder 抢前台，
 * 验证真实的窗口焦点检测路径。
 *
 * 运行前先打包：
 *   node scripts/build-desktop.mjs && node scripts/package-macos.mjs
 * 然后：
 *   node scripts/test-notification-background.mjs
 *
 * 脚本只写入测试用的临时数据目录和日志；测试结束会退出泡泡并恢复
 * 运行前的最前台应用。
 */
import { _electron as electron } from "playwright";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";

const root = process.cwd();
const dataDir = path.join(root, ".electron-notify-background-test");
const logPath = path.join(root, ".electron-notify-background-test.log");
const appPath = path.join(root, "release/泡泡.app");
const port = 17997;
const base = `http://127.0.0.1:${port}`;

rmSync(dataDir, { recursive: true, force: true });
rmSync(logPath, { force: true });

const checks = [];
function check(condition, name) {
  if (!condition) throw new Error(`检查失败：${name}`);
  checks.push(name);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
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

function frontmostBundleId() {
  try {
    const front = execFileSync("lsappinfo", ["front"], { encoding: "utf8" }).trim();
    const info = execFileSync("lsappinfo", ["info", "-only", "bundleID", front], {
      encoding: "utf8",
    });
    const match = info.match(/"CFBundleIdentifier"="([^"]+)"/);
    return match ? match[1] : null;
  } catch {
    return null;
  }
}

function quitPaopao() {
  try {
    const pid = execFileSync(
      "/usr/sbin/lsof",
      ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-t"],
      { encoding: "utf8" },
    )
      .trim()
      .split("\n")[0];
    if (pid) execFileSync("kill", [pid]);
  } catch {
    // 已经退出就忽略。
  }
}

async function api(pathname, init = {}) {
  const response = await fetch(`${base}${pathname}`, init);
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(`API ${pathname} 返回 ${response.status}: ${JSON.stringify(data)}`);
  }
  return data;
}

const executablePath = path.join(appPath, "Contents/MacOS/Electron");
const baseEnv = { ...process.env };
delete baseEnv.ELECTRON_RUN_AS_NODE;
baseEnv.PAOPAO_DATA_DIR = dataDir;
baseEnv.PAOPAO_PORT = String(port);

// 1) 先用 Playwright 登录并停在苏晚会话，登录态会写进临时数据目录。
{
  const warmup = await electron.launch({
    executablePath,
    args: ["--no-sandbox", "--disable-gpu"],
    env: { ...baseEnv, PAOPAO_NOTIFY_DRY_RUN: "1" },
    timeout: 30000,
  });
  try {
    const page = await warmup.firstWindow();
    await page.waitForLoadState("domcontentloaded");
    await page.waitForTimeout(900);
    await page.locator('input[inputmode="tel"]').fill("13800000001");
    await page.locator('input[inputmode="numeric"]').fill("123456");
    await page.getByRole("button", { name: /进入泡泡/ }).click();
    await page.waitForSelector(".app-shell", { timeout: 15000 });
    await page.waitForTimeout(800);
    await page
      .locator(".conversation", { hasText: "苏晚" })
      .first()
      .click();
    await page.waitForTimeout(700);
  } finally {
    await warmup.close().catch(() => undefined);
  }
}

const previousFrontmost = frontmostBundleId();

// 2) 用正常的 GUI 方式启动 .app（不是 Playwright 的调试启动），
//    这样窗口焦点和用户真实双击打开时一致。
const child = spawn(executablePath, ["--no-sandbox", "--disable-gpu"], {
  env: {
    ...baseEnv,
    PAOPAO_NOTIFY_LOG: logPath,
    PAOPAO_NOTIFY_DRY_RUN: "1",
  },
  detached: true,
  stdio: "ignore",
});
child.unref();

try {
  // 等本地服务起来（同时说明应用已经能接收消息）。
  let ready = false;
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      await api("/api/health");
      ready = true;
      break;
    } catch {
      await sleep(500);
    }
  }
  check(ready, "桌面版以正常 GUI 方式启动并监听端口");
  await sleep(2500);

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

  async function sendFromPeer(text) {
    await api(`/api/conversations/${conversation.id}/messages`, {
      method: "POST",
      headers: peerHeaders,
      body: JSON.stringify({
        content: text,
        clientMsgId: `background-test-${Date.now()}-${Math.random()}`,
      }),
    });
    await sleep(1500);
  }

  // 3) 泡泡在前台、用户正看着苏晚会话：不提醒。
  execFileSync("open", ["-a", appPath]);
  await sleep(1500);
  check(frontmostBundleId() === "com.paopao.desktop", "泡泡在前台");
  const beforeForeground = notifyEntries().length;
  await sendFromPeer("前台时不应该弹通知");
  check(
    notifyEntries().length === beforeForeground,
    "前台看着这个会话时不发通知（真实焦点路径）",
  );

  // 4) 切到 Finder：真实失焦后收到消息，必须提醒。
  execFileSync("open", ["-a", "Finder"]);
  await sleep(1200);
  check(frontmostBundleId() === "com.apple.finder", "Finder 已在前台");
  await sendFromPeer("切到 Finder 后应该弹通知");
  const backgroundNotification = notifyEntries().at(-1);
  check(Boolean(backgroundNotification), "切到其他软件后收到通知（真实焦点路径）");
  check(backgroundNotification.title === "苏晚", "真实失焦通知标题正确");
  check(
    backgroundNotification.body === "切到 Finder 后应该弹通知",
    "真实失焦通知正文正确",
  );

  console.log(
    JSON.stringify(
      {
        checks,
        previousFrontmost,
        notifications: notifyEntries().map((entry) => ({
          title: entry.title,
          body: entry.body,
          dryRun: entry.dryRun,
        })),
      },
      null,
      2,
    ),
  );
} finally {
  // 5) 收尾：退出测试实例并恢复用户原来的前台应用。
  quitPaopao();
  try {
    process.kill(child.pid, "SIGTERM");
  } catch {
    // 已经退出就忽略。
  }
  await sleep(1500);
  if (previousFrontmost) {
    try {
      execFileSync("open", ["-b", previousFrontmost]);
    } catch {
      // 恢复失败就算了，不影响测试结果。
    }
  }
}
