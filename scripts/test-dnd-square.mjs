/**
 * 免打扰 + 朋友圈好友/广场 的端到端回归。
 *
 * 验证：
 * - 单聊/群聊的「消息免打扰」设置弹窗、限时免打扰、会话列表小红点（不显示数字）
 * - 朋友圈「好友动态 / 全站广场」切换、陌生人公开动态只在广场出现
 * - 发布框的「公开到广场」选项
 *
 * Usage:
 *   PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" node scripts/test-dnd-square.mjs
 *   BASE_URL=http://127.0.0.1:8787 node scripts/test-dnd-square.mjs
 *
 * 测试会创建一个临时账号和专属单聊，结束时注销账号（会话/消息级联删除），
 * 并删除测试动态；仍建议用独立端口 + 独立数据库跑，避免中途失败留下数据：
 *   PORT=8899 DB_PATH="$PWD/.data/dnd-square-test.db" node server/src/index.ts
 */
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright";

const base = process.env.BASE_URL ?? "http://127.0.0.1:8787";
const stamp = Date.now().toString().slice(-6);
const publicText = `广场上的陌生人动态 ${stamp}`;
const privateText = `只给好友看的动态 ${stamp}`;
const shotsDir = "shots";
await mkdir(shotsDir, { recursive: true });

const checks = [];
function check(condition, name) {
  if (!condition) throw new Error(`检查失败：${name}`);
  checks.push(name);
}

async function api(pathname, init = {}) {
  const response = await fetch(`${base}${pathname}`, init);
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(`API ${pathname} 返回 ${response.status}: ${JSON.stringify(data)}`);
  }
  return data;
}

async function login(phone, code = "123456") {
  const response = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ phone, code }),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(`登录失败 ${phone}: ${JSON.stringify(data)}`);
  return data;
}

/** 测试用的“陌生人”：不存在就注册，存在就密码登录。 */
async function ensureStranger(phone, name, password) {
  const registered = await fetch(`${base}/api/auth/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ phone, password, name }),
  });
  if (registered.ok) return registered.json();
  const response = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ phone, password }),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(`登录测试账号失败: ${JSON.stringify(data)}`);
  return data;
}

const lin = await login("13800000001");
// 两个临时账号：一个只用来测免打扰（会和主账号建单聊），
// 另一个保持陌生人身份，用来发广场动态。
const muteStranger = await ensureStranger(
  `135${stamp}01`,
  `免打扰测试号${stamp}`,
  "square-test-123",
);
const squareStranger = await ensureStranger(
  `135${stamp}02`,
  `广场测试号${stamp}`,
  "square-test-123",
);

const linHeaders = {
  "content-type": "application/json",
  authorization: `Bearer ${lin.token}`,
};
const muteHeaders = {
  "content-type": "application/json",
  authorization: `Bearer ${muteStranger.token}`,
};
const squareHeaders = {
  "content-type": "application/json",
  authorization: `Bearer ${squareStranger.token}`,
};

// 给这次测试创建一个专属单聊：免打扰和未读小红点都在这个会话里验证，
// 测试结束注销账号时会话和消息一起级联删除，不会污染演示聊天记录。
const createdConversation = await api("/api/conversations", {
  method: "POST",
  headers: linHeaders,
  body: JSON.stringify({ phone: muteStranger.user.phone }),
});

const linBootstrap = await api("/api/bootstrap", { headers: linHeaders });
const targetConversation = linBootstrap.conversations.find(
  (item) => item.id === createdConversation.conversation.id,
);
const targetName = targetConversation?.peer.name ?? muteStranger.user.name;
const otherConversation = linBootstrap.conversations.find(
  (item) => item.kind === "direct" && item.id !== targetConversation?.id,
);
const groupConversation = linBootstrap.conversations.find(
  (item) => item.kind === "group",
);
check(
  Boolean(targetConversation && otherConversation),
  "测试单聊和另一个演示单聊都存在",
);

// 每次从「未开启免打扰」开始，避免上次失败留下状态。
await api(`/api/conversations/${targetConversation.id}/settings`, {
  method: "PATCH",
  headers: linHeaders,
  body: JSON.stringify({ muted: false }),
});
await api("/api/moments/settings", {
  method: "PATCH",
  headers: linHeaders,
  body: JSON.stringify({ feedScope: "friends" }),
});

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 960 } });
await context.addInitScript((token) => {
  localStorage.setItem("paopao_token", token);
}, lin.token);
const page = await context.newPage();
const errors = [];
page.on("pageerror", (error) => errors.push(error.message));

const createdMomentIds = [];
try {
  await page.goto(base, { waitUntil: "domcontentloaded" });
  await page.waitForSelector(".app-shell", { timeout: 15000 });
  await page.waitForTimeout(700);

  // ---------- 免打扰 ----------
  await page.locator(".conversation", { hasText: targetName }).first().click();
  await page.waitForTimeout(400);
  await page.getByRole("button", { name: "更多" }).click();
  await page.locator(".popover").getByRole("button", { name: "消息免打扰" }).click();
  await page.waitForSelector(".conversation-settings", { timeout: 5000 });
  await page.waitForTimeout(500);
  check(
    (await page.getByRole("dialog", { name: "消息免打扰" }).count()) > 0,
    "单聊打开免打扰弹窗",
  );
  await page.screenshot({
    path: `${shotsDir}/60-dnd-modal-off.png`,
    fullPage: false,
  });

  await page.getByRole("button", { name: "开启消息免打扰" }).click();
  await page.waitForTimeout(700);
  check(
    (await page.locator(".conversation-settings-status").innerText()).includes(
      "永久免打扰",
    ),
    "开启后显示永久免打扰",
  );
  await page.getByRole("button", { name: "1 小时" }).click();
  await page.waitForTimeout(700);
  check(
    (await page.locator(".conversation-settings-status").innerText()).includes(
      "免打扰至",
    ),
    "切换为限时免打扰",
  );
  await page.screenshot({
    path: `${shotsDir}/61-dnd-modal-on.png`,
    fullPage: false,
  });
  await page.getByRole("button", { name: "完成" }).click();
  await page.waitForTimeout(500);
  check(
    (await page.locator(".chat-title .mute-chip").count()) > 0,
    "聊天头部显示免打扰标记",
  );
  check(
    (await page
      .locator(".conversation", { hasText: targetName })
      .locator(".sidebar-mute")
      .count()) > 0,
    "会话列表显示免打扰图标",
  );

  // 切到别的会话，让对方的测试消息变成未读；免打扰会话应显示红点而不是数字。
  await page
    .locator(".conversation", { hasText: otherConversation.peer.name })
    .first()
    .click();
  await page.waitForTimeout(300);
  await api(`/api/conversations/${targetConversation.id}/messages`, {
    method: "POST",
    headers: muteHeaders,
    body: JSON.stringify({ content: "免打扰测试消息" }),
  });
  const suItem = page
    .locator(".conversation", { hasText: targetName })
    .first();
  await page.waitForTimeout(900);
  check((await suItem.locator(".unread-dot").count()) > 0, "免打扰会话显示小红点");
  check(
    (await suItem.locator(".unread-badge").count()) === 0,
    "免打扰会话不显示未读数字",
  );
  await page.screenshot({
    path: `${shotsDir}/62-dnd-sidebar-dot.png`,
    fullPage: false,
  });
  await suItem.click();
  await page.waitForFunction(
    (name) => {
      const item = [...document.querySelectorAll(".conversation")].find(
        (element) => element.textContent?.includes(name),
      );
      return item?.classList.contains("active") ?? false;
    },
    targetName,
    { timeout: 5000 },
  );
  await page.waitForTimeout(1500);
  check((await suItem.locator(".unread-dot").count()) === 0, "打开会话后小红点消失");

  // 关闭免打扰，避免影响后续人工演示。
  await api(`/api/conversations/${targetConversation.id}/settings`, {
    method: "PATCH",
    headers: linHeaders,
    body: JSON.stringify({ muted: false }),
  });

  // 群聊：群信息里也能直接进免打扰设置。
  if (groupConversation) {
    await page
      .locator(".conversation", { hasText: groupConversation.peer.name })
      .first()
      .click();
    await page.waitForTimeout(400);
    await page.getByRole("button", { name: "更多" }).click();
    await page.locator(".popover").getByRole("button", { name: "群信息" }).click();
    await page.waitForSelector(".group-info-head", { timeout: 6000 });
    await page.waitForTimeout(400);
    check(
      (await page.locator(".group-mute-row").count()) > 0,
      "群信息里有免打扰入口",
    );
    await page.locator(".group-mute-row").click();
    await page.waitForSelector(".conversation-settings", { timeout: 5000 });
    check(
      (await page.getByRole("dialog", { name: "群聊免打扰" }).count()) > 0,
      "群聊免打扰弹窗可打开",
    );
    await page.waitForTimeout(400);
    await page.screenshot({
      path: `${shotsDir}/68-group-mute.png`,
      fullPage: false,
    });
    await page.getByRole("button", { name: "完成" }).click();
    await page.waitForTimeout(300);
  }

  // ---------- 朋友圈：好友 / 广场 ----------
  await page.getByRole("button", { name: "打开朋友圈" }).click();
  await page.waitForSelector(".moments-view", { timeout: 8000 });
  await page.waitForTimeout(600);
  check((await page.locator(".moments-scope-switch").count()) > 0, "朋友圈有范围切换");

  await page.getByRole("tab", { name: "全站广场" }).click();
  await page.waitForTimeout(900);

  // 陌生人公开动态 + 好友可见动态。
  const publicMoment = await api("/api/moments", {
    method: "POST",
    headers: squareHeaders,
    body: JSON.stringify({ content: publicText, isPublic: true }),
  });
  createdMomentIds.push(publicMoment.moment.id);
  const privateMoment = await api("/api/moments", {
    method: "POST",
    headers: squareHeaders,
    body: JSON.stringify({ content: privateText }),
  });
  createdMomentIds.push(privateMoment.moment.id);

  await page.waitForTimeout(900);
  check(
    (await page.locator(".moment-card", { hasText: publicText }).count()) > 0,
    "广场能看到陌生人的公开动态",
  );
  check(
    (await page.locator(".moment-card", { hasText: privateText }).count()) === 0,
    "广场看不到陌生人的好友动态",
  );
  check(
    (await page
      .locator(".moment-card", { hasText: publicText })
      .locator(".moment-visibility.public")
      .count()) > 0,
    "公开动态带「公开」标签",
  );
  await page.screenshot({
    path: `${shotsDir}/63-moments-square.png`,
    fullPage: false,
  });

  await page.getByRole("tab", { name: "好友动态" }).click();
  await page.waitForTimeout(900);
  check(
    (await page.locator(".moment-card", { hasText: publicText }).count()) === 0,
    "好友动态里不会混入陌生人内容",
  );

  // 设置弹窗的「浏览范围」与发布框的「公开到广场」。
  await page.getByRole("button", { name: "朋友圈设置" }).click();
  await page.waitForSelector(".moment-settings", { timeout: 5000 });
  await page.waitForTimeout(600);
  check(
    (await page.getByRole("button", { name: "浏览范围" }).count()) > 0,
    "朋友圈设置新增浏览范围",
  );
  await page.screenshot({
    path: `${shotsDir}/64-moment-settings-browse.png`,
    fullPage: false,
  });
  await page.getByRole("button", { name: "浏览范围" }).click().catch(() => undefined);
  await page.waitForTimeout(300);
  await page.locator(".modal-head .icon-btn").click();
  await page.waitForTimeout(300);

  await page.getByRole("tab", { name: "全站广场" }).click();
  await page.waitForTimeout(800);
  await page.getByRole("button", { name: "公开一条" }).click();
  await page.waitForSelector(".moment-compose", { timeout: 5000 });
  await page.waitForTimeout(300);
  check(
    (await page.locator(".moment-audience-toggle b").innerText()).includes(
      "公开到广场",
    ),
    "从广场打开发布框默认公开",
  );
  await page.locator(".moment-audience-toggle").click();
  await page.waitForTimeout(250);
  check(
    (await page.locator(".moment-audience-hint.public").count()) > 0,
    "公开模式显示广场说明",
  );
  await page.screenshot({
    path: `${shotsDir}/65-composer-public.png`,
    fullPage: false,
  });
  await page.locator(".modal-head .icon-btn").click();
  await page.waitForTimeout(300);

  // ---------- 移动端 ----------
  const mobileContext = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  await mobileContext.addInitScript((token) => {
    localStorage.setItem("paopao_token", token);
  }, lin.token);
  const mobile = await mobileContext.newPage();
  mobile.on("pageerror", (error) => errors.push(error.message));
  await mobile.goto(base, { waitUntil: "domcontentloaded" });
  await mobile.waitForSelector(".app-shell", { timeout: 15000 });
  await mobile.waitForTimeout(700);
  await mobile
    .locator(".conversation", { hasText: targetName })
    .first()
    .click();
  await mobile.waitForTimeout(400);
  await mobile.getByRole("button", { name: "更多" }).click();
  await mobile
    .locator(".popover")
    .getByRole("button", { name: "消息免打扰" })
    .click();
  await mobile.waitForSelector(".conversation-settings", { timeout: 5000 });
  await mobile.waitForTimeout(500);
  await mobile.screenshot({
    path: `${shotsDir}/66-dnd-mobile.png`,
    fullPage: false,
  });
  await mobile.getByRole("button", { name: "完成" }).click();
  await mobile.waitForTimeout(300);
  await mobile.getByRole("button", { name: "返回" }).click();
  await mobile.waitForTimeout(400);
  await mobile.getByRole("button", { name: "打开朋友圈" }).click();
  await mobile.waitForSelector(".moments-view", { timeout: 8000 });
  await mobile.waitForTimeout(500);
  await mobile.getByRole("tab", { name: "全站广场" }).click();
  await mobile.waitForTimeout(900);
  await mobile.screenshot({
    path: `${shotsDir}/67-moments-square-mobile.png`,
    fullPage: false,
  });
  check(
    (await mobile.locator(".moments-square-hero").count()) > 0,
    "移动端广场头图正常显示",
  );
  await mobileContext.close();

  // 恢复默认：好友动态。
  await api("/api/moments/settings", {
    method: "PATCH",
    headers: linHeaders,
    body: JSON.stringify({ feedScope: "friends" }),
  });

  check(errors.length === 0, `页面没有报错（${errors.join("; ")}）`);
  console.log(`✔ ${checks.length} 项检查全部通过`);
} finally {
  for (const id of createdMomentIds) {
    await fetch(`${base}/api/moments/${id}`, {
      method: "DELETE",
      headers: squareHeaders,
    }).catch(() => undefined);
  }
  await fetch(`${base}/api/conversations/${targetConversation.id}/settings`, {
    method: "PATCH",
    headers: linHeaders,
    body: JSON.stringify({ muted: false }),
  }).catch(() => undefined);
  // 测试注册的陌生人账号也一并注销，避免每次跑测试都在演示库里留下账号。
  await fetch(`${base}/api/account`, {
    method: "DELETE",
    headers: squareHeaders,
  }).catch(() => undefined);
  await fetch(`${base}/api/account`, {
    method: "DELETE",
    headers: muteHeaders,
  }).catch(() => undefined);
  await browser.close();
}
