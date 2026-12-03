/**
 * 3D 桌宠 AI 闲聊 · 回归测试。
 *
 * 覆盖：
 *  1. 打开对话：第一条是主动提问（带问号）；
 *  2. 闲聊：走 /api/ai/pet/chat，返回非空短句；
 *  3. 本地命令优先：「现在几点」仍然本地秒回，不经过 AI；
 *  4. AI 不可用：接口被拦截时回落本地兜底话术，界面不报错；
 *  5. 皮肤抽屉有「AI 生成」提示。
 *
 * 用法：
 *   PORT=8788 DB_PATH=$PWD/.data/dev.db node server/src/index.ts
 *   node scripts/test-pet3d-ai.mjs
 */
import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:8788";
const checks = [];
const failures = [];
function check(cond, name, detail) {
  (cond ? checks : failures).push(detail ? `${name}（${detail}）` : name);
  console.log(`${cond ? "  ✔" : "  ✘"} ${name}${detail ? `（${detail}）` : ""}`);
}

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3 });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));

const aiCount = () =>
  page.evaluate(
    () => document.querySelector("#paopao-pet3d")?.shadowRoot?.querySelectorAll("#chat-log .msg.ai").length ?? 0,
  );
const lastAi = () => page.locator("#chat-log .msg.ai .bubble").last().textContent();
const send = async (text) => {
  const before = await aiCount();
  await page.locator("#chat-input").fill(text);
  await page.locator("#chat-form button[type=submit]").click();
  await page.waitForFunction(
    (n) => (document.querySelector("#paopao-pet3d")?.shadowRoot?.querySelectorAll("#chat-log .msg.ai").length ?? 0) > n,
    before,
    { timeout: 30000 },
  );
  return lastAi();
};

await page.goto(BASE, { waitUntil: "domcontentloaded" });
await page.getByRole("button", { name: /男方视角/ }).click();
await page.waitForSelector(".app-shell", { timeout: 20000 });
await page.waitForSelector("#paopao-pet3d", { timeout: 20000 });
await page.waitForTimeout(1200);
await page.evaluate(() => window.PAOPAO_PET3D?.selectCharacter("lordpig"));
await page.waitForTimeout(600);
await page.locator("#pet").click();
await page.waitForTimeout(500);

const greeting = await lastAi();
check(/[?？]/.test(greeting), "打开对话会先问一句", greeting);

const chatReply = await send("在吗，今天有点累");
check(Boolean(chatReply && chatReply.trim()), "闲聊有 AI 回复", chatReply);
check(!/AI|模型|助手/.test(chatReply ?? ""), "回复不出戏", chatReply);
await page.screenshot({ path: "shots/pet3d-ai-chat.png" });

const clock = await send("现在几点");
check(/现在是 \d{2}:\d{2}/.test(clock ?? ""), "本地命令仍然秒回", clock);

await page.route("**/api/ai/pet/chat", (route) => route.abort());
const fallback = await send("讲个故事吧，随便讲点啥");
check(/卡壳|再说一遍/.test(fallback ?? ""), "AI 不可用时本地兜底", fallback);

await page.locator("#chat-settings").click();
await page.waitForTimeout(400);
const note = await page.locator(".drawer-note").textContent();
check(/AI 生成/.test(note ?? ""), "抽屉有 AI 提示", note);

check(errors.filter((e) => !/ERR_FAILED/.test(e)).length === 0, "无页面报错", errors.slice(0, 3).join(" | "));

await browser.close();
console.log(`\n通过 ${checks.length} 项，失败 ${failures.length} 项`);
if (failures.length) {
  console.log("失败项：", failures.join("；"));
  process.exit(1);
}
