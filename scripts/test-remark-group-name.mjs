/**
 * 好友备注 + 修改群名称 的端到端回归。
 *
 * 验证：
 * - 单聊「⋯ → 设置备注」：保存、会话列表 / 聊天头部同步、刷新后保留
 * - 备注只对自己可见：对方看到的仍是昵称
 * - 「恢复昵称」清空备注
 * - 群主在「群信息 → 群聊名称」改名：群信息、聊天头部、会话列表和群成员实时同步
 * - 非群主看不到改名入口
 *
 * Usage:
 *   PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" node scripts/test-remark-group-name.mjs
 *   BASE_URL=http://127.0.0.1:8899 node scripts/test-remark-group-name.mjs
 *
 * 脚本会改演示数据：把「周末小分队」暂时改名，结束时改回；备注也会恢复。
 * 仍建议用独立端口 + 独立数据库运行：
 *   PORT=8899 DB_PATH="$PWD/.cache/e2e-contacts/paopao.db" node server/src/index.ts
 */
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright";

const base = process.env.BASE_URL ?? "http://127.0.0.1:8787";
const shotsDir = "shots";
await mkdir(shotsDir, { recursive: true });

const checks = [];
function check(condition, name) {
  if (!condition) throw new Error(`检查失败：${name}`);
  checks.push(name);
}

const browser = await chromium.launch({ headless: true });
const errors = [];

async function login(name) {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 960 },
  });
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(`${name}: ${error.message}`));
  await page.goto(base, { waitUntil: "networkidle" });
  // 演示账号一键进入（只在 127.0.0.1 / localhost 显示）。
  await page.locator(".demo-account", { hasText: name }).first().click();
  await page.waitForSelector(".app-shell");
  await page.waitForTimeout(700);
  return { page, context };
}

async function openConversation(page, name) {
  const item = page.locator(".conversation", { hasText: name }).first();
  await item.waitFor({ timeout: 8000 });
  await item.click();
  await page.waitForTimeout(450);
}

async function openChatMenu(page) {
  await page.getByRole("button", { name: "更多", exact: true }).click();
  const popover = page.locator(".popover");
  await popover.waitFor();
  return popover;
}

const lin = await login("林一");
const su = await login("苏晚");

// ---------- 好友备注 ----------

await openConversation(lin.page, "苏晚");
check(
  (await lin.page.locator(".chat-name").innerText()).includes("苏晚"),
  "打开和苏晚的单聊",
);

let menu = await openChatMenu(lin.page);
await menu.getByRole("button", { name: "设置备注", exact: true }).click();
const remarkModal = lin.page.locator(".modal-card", { hasText: "设置备注" });
await remarkModal.waitFor();
check(
  (await remarkModal.locator(".remark-peer").innerText()).includes("苏晚"),
  "备注弹窗显示对方昵称",
);
await remarkModal.locator('input[aria-label="备注名"]').fill("阿晚");
await lin.page.waitForTimeout(250);
await lin.page.screenshot({
  path: `${shotsDir}/feature-remark-modal.png`,
  fullPage: false,
});
await remarkModal.getByRole("button", { name: "保存备注" }).click();
await lin.page.waitForTimeout(1100);

check(
  (await lin.page.locator(".chat-name").innerText()).includes("阿晚"),
  "聊天头部立刻显示备注",
);
check(
  (await lin.page.locator(".conversation", { hasText: "阿晚" }).count()) > 0,
  "会话列表显示备注",
);
check(
  (await lin.page.locator(".toast").innerText()).includes("阿晚"),
  "保存备注后有提示",
);

// 备注只对自己可见。
await su.page.waitForTimeout(500);
check(
  (await su.page.locator(".conversation", { hasText: "林一" }).count()) > 0,
  "对方仍看到昵称",
);
check(
  (await su.page.locator(".conversation", { hasText: "阿晚" }).count()) === 0,
  "备注没有泄露给对方",
);

// 再次打开：输入框保留备注名，昵称仍展示。
menu = await openChatMenu(lin.page);
await menu.getByRole("button", { name: "修改备注", exact: true }).click();
await remarkModal.waitFor();
check(
  (await remarkModal.locator('input[aria-label="备注名"]').inputValue()) === "阿晚",
  "再次打开保留已保存的备注",
);
check(
  (await remarkModal.locator(".remark-peer").innerText()).includes("昵称"),
  "备注弹窗仍展示昵称",
);
await lin.page.waitForTimeout(300);
await lin.page.screenshot({
  path: `${shotsDir}/feature-remark-modal-saved.png`,
  fullPage: false,
});
await remarkModal.getByRole("button", { name: "取消" }).click();

// 刷新后备注仍然在（服务端持久化）。
await lin.page.reload({ waitUntil: "networkidle" });
await lin.page.waitForSelector(".app-shell");
await lin.page.waitForTimeout(700);
check(
  (await lin.page.locator(".conversation", { hasText: "阿晚" }).count()) > 0,
  "刷新后备注仍然保留",
);

// 恢复昵称。
await openConversation(lin.page, "阿晚");
menu = await openChatMenu(lin.page);
await menu.getByRole("button", { name: "修改备注", exact: true }).click();
await remarkModal.waitFor();
await remarkModal.getByRole("button", { name: "恢复昵称" }).click();
await remarkModal.getByRole("button", { name: /保存/ }).click();
await lin.page.waitForTimeout(1000);
check(
  (await lin.page.locator(".chat-name").innerText()).includes("苏晚"),
  "恢复昵称后聊天头部回到昵称",
);
check(
  (await lin.page.locator(".conversation", { hasText: "阿晚" }).count()) === 0,
  "恢复昵称后会话列表不再显示备注",
);

// ---------- 修改群名称 ----------

await openConversation(lin.page, "周末小分队");
menu = await openChatMenu(lin.page);
await menu.getByRole("button", { name: "群信息", exact: true }).click();
const groupModal = lin.page.locator(".modal-card", { hasText: "群信息" });
await groupModal.waitFor();
await groupModal.locator(".group-name-row").waitFor({ timeout: 8000 });
check(
  (await groupModal.locator(".group-name-row").count()) === 1,
  "群主能看到「群聊名称」入口",
);

await groupModal.getByRole("button", { name: "修改群聊名称" }).click();
const nameInput = groupModal.locator('input[aria-label="群聊名称"]');
await nameInput.waitFor();
check((await nameInput.inputValue()) === "周末小分队", "改名输入框带出当前群名");
await nameInput.fill("深夜食堂");
await groupModal.locator(".group-name-hint").waitFor();
// 等弹窗的展开动效结束再截图，否则会拍到只有底色的过渡帧。
await lin.page.waitForTimeout(900);
await lin.page.screenshot({
  path: `${shotsDir}/feature-group-rename.png`,
  fullPage: false,
});
await groupModal.getByRole("button", { name: "保存名称" }).click();
await lin.page.waitForTimeout(1200);

check(
  (await groupModal.locator(".group-info-head h3").innerText()).includes("深夜食堂"),
  "群信息头部显示新群名",
);
check(
  (await lin.page.locator(".chat-name").innerText()).includes("深夜食堂"),
  "聊天头部显示新群名",
);
check(
  (await lin.page.locator(".conversation", { hasText: "深夜食堂" }).count()) > 0,
  "会话列表显示新群名",
);

// 关闭群信息，检查系统提示。
await groupModal.getByRole("button", { name: "关闭", exact: true }).click();
await lin.page.waitForTimeout(600);
const chatText = await lin.page.locator(".chat").innerText();
check(chatText.includes("修改群名为“深夜食堂”"), "群里留下改名系统提示");

// 另一个成员实时看到新群名，且没有改名入口。
await su.page
  .locator(".conversation", { hasText: "深夜食堂" })
  .first()
  .waitFor({ timeout: 8000 });
check(true, "群成员实时看到新群名");
await openConversation(su.page, "深夜食堂");
const suMenu = await openChatMenu(su.page);
await suMenu.getByRole("button", { name: "群信息", exact: true }).click();
const suGroupModal = su.page.locator(".modal-card", { hasText: "群信息" });
await suGroupModal.waitFor();
await suGroupModal.locator(".group-member").first().waitFor({ timeout: 8000 });
check(
  (await suGroupModal.locator(".group-name-row").count()) === 0,
  "非群主看不到改名入口",
);
check(
  (await suGroupModal.locator(".group-info-head h3").innerText()).includes("深夜食堂"),
  "成员看到的群名同步更新",
);

// 深色模式截图。
await lin.page.emulateMedia({ colorScheme: "dark" });
await lin.page.waitForTimeout(500);
await openConversation(lin.page, "苏晚");
menu = await openChatMenu(lin.page);
await menu.getByRole("button", { name: "设置备注", exact: true }).click();
await remarkModal.waitFor();
await lin.page.waitForTimeout(400);
await lin.page.screenshot({
  path: `${shotsDir}/feature-remark-dark.png`,
  fullPage: false,
});
await remarkModal.getByRole("button", { name: "取消" }).click();

// 收尾：把演示群改回原名。
await openConversation(lin.page, "深夜食堂");
menu = await openChatMenu(lin.page);
await menu.getByRole("button", { name: "群信息", exact: true }).click();
await groupModal.waitFor();
await groupModal.getByRole("button", { name: "修改群聊名称" }).click();
await nameInput.fill("周末小分队");
await groupModal.getByRole("button", { name: "保存名称" }).click();
await lin.page.waitForTimeout(800);

check(errors.length === 0, `页面没有报错${errors.length ? `：${errors.join("; ")}` : ""}`);

console.log(
  JSON.stringify(
    {
      ok: true,
      checks,
      shots: [
        "shots/feature-remark-modal.png",
        "shots/feature-remark-modal-saved.png",
        "shots/feature-group-rename.png",
        "shots/feature-remark-dark.png",
      ],
      errors,
    },
    null,
    2,
  ),
);

await browser.close();
