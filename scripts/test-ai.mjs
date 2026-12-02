/**
 * AI 接入回归（真实模型，会消耗少量额度）。
 *
 * 覆盖：
 *   1. 输入条 AI 帮写：入口 / 面板 / 真实候选 / 填入输入框；
 *   2. AI 自动回复：开启 → 本人离线 → 对方发消息 → AI 以本人身份代回；
 *   3. 重新登录后能看到「AI 代回」标记；
 *   4. 敏感话题（借钱）不代回。
 *
 * 用法（先起一个带 AI 密钥的实例）：
 *   PORT=19002 DB_PATH=$PWD/.data/ai-e2e.db STATIC_DIR=$PWD/.data/ai-dist \
 *     node server/src/index.ts
 *   BASE=http://127.0.0.1:19002 node scripts/test-ai.mjs
 *
 * 只测帮写（不测自动回复、也能少消耗额度）：
 *   BASE=... SKIP_AUTO_REPLY=1 node scripts/test-ai.mjs
 *
 * Playwright 浏览器不在默认缓存目录时：
 *   PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" node scripts/test-ai.mjs
 */
import { chromium } from "playwright";

const BASE = process.env.BASE ?? "http://127.0.0.1:8787";
const SKIP_AUTO_REPLY = process.env.SKIP_AUTO_REPLY === "1";
const TIMEOUT = 90_000;

const errors = [];
let failures = 0;

function check(name, ok, detail = "") {
  console.log(`${ok ? "✓" : "✗"} ${name}${detail ? ` · ${detail}` : ""}`);
  if (!ok) failures += 1;
}

const browser = await chromium.launch({
  headless: true,
  args: ["--force-color-profile=srgb", "--font-render-hinting=none"],
});

async function openAs(name) {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1,
  });
  page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(`console: ${message.text().slice(0, 200)}`);
  });
  await page.addInitScript(() => {
    localStorage.setItem("paopao-appearance", "light");
    localStorage.removeItem("paopao-theme");
  });
  await page.goto(BASE, { waitUntil: "networkidle" });
  await page.waitForTimeout(500);
  await page.locator(".demo-account", { hasText: name }).first().click();
  await page.waitForSelector(".app-shell", { timeout: 20_000 });
  await page.waitForTimeout(1200);
  return page;
}

async function openChat(page, name) {
  await page.locator(".conversation", { hasText: name }).first().click();
  await page.waitForTimeout(1000);
}

try {
  // 0) 服务端是否配置了 AI（这个接口要登录：先用演示账号换一个 token）
  const loginResponse = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone: "13800000001", code: "123456" }),
  });
  const auth = await loginResponse.json();
  const status = await fetch(`${BASE}/api/ai/status`, {
    headers: { Authorization: `Bearer ${auth.token}` },
  }).then((response) => response.json());
  check("AI 状态可用", Boolean(status.available), JSON.stringify(status));
  if (!status.available) throw new Error("这个实例没有配置 AI 密钥，先配 .data/ai.json");

  // 1) AI 帮写
  const lin = await openAs("林一");
  await openChat(lin, "苏晚");
  check("输入条 AI 入口", (await lin.locator('[data-testid="ai-entry"]').count()) === 1);
  await lin.locator('[data-testid="ai-entry"]').click();
  await lin.waitForTimeout(300);
  check("AI 面板打开", (await lin.locator('[data-testid="ai-compose-panel"]').count()) === 1);

  const startedAt = Date.now();
  await lin.locator('.ai-tool[data-mode="reply"]').click();
  await lin.locator(".ai-candidate").first().waitFor({ timeout: TIMEOUT });
  const candidates = await lin.locator(".ai-candidate").count();
  const texts = await lin.locator(".ai-candidate-text").allInnerTexts();
  check("真实模型候选", candidates === 3, `${candidates} 条 / ${Date.now() - startedAt}ms`);
  check("候选有内容", texts.every((text) => text.trim().length >= 2), texts.join(" | ").slice(0, 120));

  await lin.locator(".ai-candidate").first().click();
  await lin.waitForTimeout(300);
  const draft = await lin.locator(".composer textarea").inputValue();
  check("候选填入输入框（未发送）", draft.trim().length >= 2, draft.slice(0, 40));
  await lin.screenshot({
    path: `shots/ai-test-compose-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "")}.png`,
  });

  if (!SKIP_AUTO_REPLY) {
    // 2) 打开自动回复
    await lin.locator('.chat-actions button[title="更多"]').click();
    await lin.waitForTimeout(300);
    await lin.locator('[data-testid="menu-ai-auto-reply"]').click();
    await lin.waitForTimeout(800);
    check("自动回复设置弹窗", (await lin.locator('[data-testid="ai-auto-modal"]').count()) === 1);
    const switchLabel = lin.locator('[data-testid="ai-auto-switch"]');
    const enabled = await switchLabel.locator("input").isChecked();
    if (!enabled) await switchLabel.click();
    await lin.locator('[data-testid="ai-auto-save"]').click();
    await lin.waitForTimeout(1200);
    check("状态条出现", (await lin.locator('[data-testid="ai-auto-banner"]').count()) === 1);

    // 林一离线
    await lin.close();

    // 3) 苏晚发消息，等 AI 代回
    const su = await openAs("苏晚");
    await openChat(su, "林一");
    const textarea = su.locator(".composer textarea");
    await textarea.fill("你到家了吗？");
    await textarea.press("Enter");
    let replied = false;
    let replyText = "";
    for (let i = 0; i < Math.min(45, TIMEOUT / 1000); i += 1) {
      await su.waitForTimeout(1000);
      const rows = await su.locator(".message-row").allInnerTexts();
      const last = rows.at(-1) ?? "";
      if (last && !last.includes("你到家了吗")) {
        replied = true;
        replyText = last.replace(/\s+/g, " ").slice(0, 60);
        break;
      }
    }
    check("对方收到 AI 代回", replied, replyText);
    await su.screenshot({
      path: `shots/ai-test-autoreply-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "")}.png`,
    });

    // 4) 敏感话题不代回
    if (replied) {
      await textarea.fill("能借我两千块钱吗？");
      await textarea.press("Enter");
      await su.waitForTimeout(8000);
      const rows = await su.locator(".message-row").allInnerTexts();
      const last = rows.at(-1) ?? "";
      check("借钱话题不代回", last.includes("借我两千"), last.replace(/\s+/g, " ").slice(0, 60));
    }
    await su.close();

    // 5) 林一重新登录，应看到 AI 代回标记
    const lin2 = await openAs("林一");
    await openChat(lin2, "苏晚");
    await lin2.waitForTimeout(1200);
    const tagCount = await lin2.locator('[data-testid="ai-reply-tag"]').count();
    check("本人看到 AI 代回标记", tagCount >= 1, `${tagCount} 条`);
    await lin2.screenshot({
      path: `shots/ai-test-tag-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "")}.png`,
    });
    await lin2.close();
  }

  check("控制台无报错", errors.length === 0, errors.slice(0, 2).join(" | "));
} catch (error) {
  failures += 1;
  console.error("✗ 测试中断：", error?.message ?? error);
} finally {
  await browser.close();
}

console.log(failures === 0 ? "\nAI 回归全部通过" : `\nAI 回归失败 ${failures} 项`);
process.exit(failures === 0 ? 0 : 1);
