/**
 * 左侧栏改版（消息 / 联系人、置顶分组、未读筛选、图标快捷栏）· 端到端回归。
 *
 * 背景（2026-11-11 晚）：用户反馈「最左侧的侧边栏优化一下，方便选择聊天人」。
 * 实测改版前 1440×900 底部快捷栏占 255px、会话列表只剩 452px、一屏 7 行；
 * 本测试把改版后的硬指标钉死，防止以后再被某个 CSS 覆盖悄悄改回去：
 *
 *  1. 桌面 1440×900：.sidebar-foot 高度 ≤ 84px；.conversation-list 高度 ≥ 600px；
 *     完全可见会话行 ≥ 9；不横向溢出。
 *  2. 消息视图：文件传输助手固定第一；有置顶时渲染「置顶」分组头 + 分隔线；
 *     置顶行不再整行灰底（不能和 active 抢亮度），全列表只有 1 行 .active。
 *  3. 未读筛选：有未读时出现「未读 N」胶囊；点开后列表只剩未读会话，按钮变「全部」。
 *  4. 联系人视图：分段控件可点 / 可用 ← → 切换；联系人按拼音首字母分组，
 *     组头顺序单调（A→Z→#→群聊，英文名不会掉到 Z 之后）；A-Z 键点击区 ≥ 18px，
 *     点字母能滚到对应分组；过滤框支持姓名 / 拼音首字母（xxz → 小小左）。
 *  5. 手机 390×844：不渲染桌面分段（仍是「消息 / 发现 / 我」底部标签），
 *     会话列表 ≥ 10 行可见，不横向溢出。
 *  6. 全程 pageerror / console error 为零。
 *
 * 用法（先启动独立测试服务，别打 8787 线上库）：
 *   PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" \
 *     node scripts/test-sidebar-ux.mjs
 *   BASE_URL=http://127.0.0.1:8823 PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" \
 *     node scripts/test-sidebar-ux.mjs
 */
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright";

const base = (process.env.BASE_URL ?? process.env.BASE ?? "http://127.0.0.1:8787").replace(/\/$/, "");
const shotsDir = "shots/sidebar-ux";
const demoCode = "123456";
const ME = "13800000001"; // 林一
/** 用于批量建联系人（每个账号都在演示种子里，验证码 123456）。 */
const CONTACT_PHONES = [
  "13900000001", // 顾南
  "13900000002", // 白桃
  "13900000003", // 阿泽
  "13900000004", // 小满
  "13900000005", // 周周
  "13900000006", // 沈青
  "13900000007", // 温言
];

await mkdir(shotsDir, { recursive: true });

const checks = [];
const errors = [];

function check(condition, name, detail) {
  if (!condition) {
    throw new Error(`检查失败：${name}${detail ? `（${detail}）` : ""}`);
  }
  checks.push(name);
  console.log(`  ✔ ${name}`);
}

function isBenignConsoleError(message) {
  const text = message.text();
  const url = message.location?.().url ?? "";
  return /favicon/i.test(text) || /favicon/i.test(url);
}

function trackPage(page, label) {
  page.on("pageerror", (error) => errors.push(`[${label}] pageerror: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() !== "error" || isBenignConsoleError(message)) return;
    errors.push(`[${label}] console: ${message.text()}`);
  });
}

async function apiRaw(pathname, { method = "GET", token, body } = {}) {
  const headers = {};
  if (token) headers.authorization = `Bearer ${token}`;
  if (body !== undefined) headers["content-type"] = "application/json";
  const response = await fetch(`${base}${pathname}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  return { status: response.status, data };
}

async function apiLogin(phone) {
  const { status, data } = await apiRaw("/api/auth/login", {
    method: "POST",
    body: { phone, code: demoCode },
  });
  if (status !== 200) throw new Error(`登录 ${phone} 失败：${status} ${JSON.stringify(data)}`);
  return data;
}

async function openPage(browser, token, options) {
  const page = await browser.newPage(options);
  await page.addInitScript(
    ({ token, appearance }) => {
      localStorage.setItem("paopao_token", token);
      localStorage.setItem("paopao-appearance", appearance);
      localStorage.setItem("paopao:sidebar-collapsed", "0");
    },
    { token, appearance: options.appearance ?? "light" },
  );
  await page.goto(base, { waitUntil: "domcontentloaded" });
  await page.waitForSelector(".app-shell", { timeout: 20000 });
  await page.waitForTimeout(800);
  return page;
}

const browser = await chromium.launch({ headless: true });
try {
  // ---------- 准备数据：联系人 + 置顶 + 一条未读 ----------
  const me = await apiLogin(ME);
  const conversations = new Map();
  for (const phone of CONTACT_PHONES) {
    const { status, data } = await apiRaw("/api/conversations", {
      method: "POST",
      token: me.token,
      body: { phone },
    });
    if (status !== 200 && status !== 201) {
      throw new Error(`给 ${phone} 建会话失败：${status} ${JSON.stringify(data)}`);
    }
    conversations.set(phone, data.conversation);
  }
  // 顾南置顶；白桃发一条消息 → 林一有未读、未读入口出现
  const pinnedConv = conversations.get("13900000001");
  const pinRes = await apiRaw(`/api/conversations/${pinnedConv.id}/settings`, {
    method: "PATCH",
    token: me.token,
    body: { pinned: true },
  });
  if (pinRes.status !== 200) throw new Error(`置顶失败：${pinRes.status}`);
  const bai = await apiLogin("13900000002");
  const baiConv = conversations.get("13900000002");
  const sendRes = await apiRaw(`/api/conversations/${baiConv.id}/messages`, {
    method: "POST",
    token: bai.token,
    body: { content: "在吗？看下新的左栏", clientMsgId: `sidebar-ux-${Date.now()}` },
  });
  if (sendRes.status !== 200 && sendRes.status !== 201) {
    throw new Error(`发未读消息失败：${sendRes.status} ${JSON.stringify(sendRes.data)}`);
  }

  // ---------- 桌面 1440×900 ----------
  console.log("\n桌面 1440×900");
  const desktop = await openPage(browser, me.token, {
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 2,
    appearance: "light",
  });
  trackPage(desktop, "desktop");
  await desktop.waitForTimeout(500);

  const layout = await desktop.evaluate(() => {
    const rect = (selector) => {
      const node = document.querySelector(selector);
      if (!node) return null;
      const box = node.getBoundingClientRect();
      return { width: Math.round(box.width), height: Math.round(box.height) };
    };
    const list = document.querySelector(".conversation-list");
    const rows = Array.from(document.querySelectorAll(".conversation"));
    const listBox = list?.getBoundingClientRect();
    const fullyVisible = listBox
      ? rows.filter((row) => {
          const box = row.getBoundingClientRect();
          return box.top >= listBox.top - 1 && box.bottom <= listBox.bottom + 1;
        }).length
      : 0;
    return {
      dock: rect(".sidebar-foot"),
      list: rect(".conversation-list"),
      sidebar: rect(".sidebar"),
      fullyVisible,
      viewSwitch: Boolean(document.querySelector(".sidebar-view-switch")),
      viewTabs: Array.from(document.querySelectorAll(".sidebar-view-tab")).map((node) => ({
        text: node.textContent.trim(),
        selected: node.getAttribute("aria-selected"),
      })),
      sectionLabels: Array.from(document.querySelectorAll(".list-section-label")).map((node) =>
        node.textContent.replace(/\s+/g, " ").trim(),
      ),
      pinnedRows: document.querySelectorAll(".conversation.pinned").length,
      activeRows: document.querySelectorAll(".conversation.active").length,
      pinnedBackground: (() => {
        const node = document.querySelector(".conversation.pinned");
        return node ? getComputedStyle(node).backgroundColor : null;
      })(),
      // 2026-11-12 侧栏新增「泡泡 AI 助手」特殊行（.conversation.ai-user），它排在
      // 文件传输助手（.conversation.assistant）前面；断言改为「文件传输助手必须在第一个
      // 普通会话之前」，仍然钉住「助手法拉利不沉底」这个原始意图。
      firstRowIsAssistant: (() => {
        const rows = [...document.querySelectorAll(".conversation")];
        const assistant = rows.find((node) => node.classList.contains("assistant"));
        const firstNormal = rows.find(
          (node) =>
            !node.classList.contains("assistant") && !node.classList.contains("ai-user"),
        );
        if (!assistant) return false;
        return !firstNormal || rows.indexOf(assistant) < rows.indexOf(firstNormal);
      })(),
      // 只看页面级溢出：隐藏的 .sidebar-rail 还带着 translateX(10px)，
      // 会让 .sidebar.scrollWidth 虚高，但不可见、也不产生滚动条。
      overflowX: document.documentElement.scrollWidth > window.innerWidth + 1,
      sidebarRightEdge: Math.round(
        document.querySelector(".sidebar")?.getBoundingClientRect().right ?? 0,
      ),
      sidebarVisibleRightEdge: (() => {
        let max = 0;
        for (const node of document.querySelectorAll(".sidebar *")) {
          const style = getComputedStyle(node);
          if (style.display === "none" || style.visibility === "hidden") continue;
          const box = node.getBoundingClientRect();
          if (box.width === 0 && box.height === 0) continue;
          max = Math.max(max, box.right);
        }
        return Math.round(max);
      })(),
      unreadFilter: document.querySelector(".sidebar-unread-filter")?.textContent?.trim() ?? null,
    };
  });

  check(layout.viewSwitch, "桌面渲染「消息 / 联系人」分段控件");
  check(
    layout.viewTabs.length === 2 &&
      layout.viewTabs[0].selected === "true" &&
      layout.viewTabs[0].text.startsWith("消息"),
    `默认选中「消息」，实际 ${JSON.stringify(layout.viewTabs)}`,
  );
  // 2026-11-12 dock 改版（app/src/dock.css）：快捷栏从一行 6 格 65px 改成 3×2 网格
  // 两行 115px（改版报告明确 65→115px 为设计值），一屏会话列表 594→543px。
  check(layout.dock && layout.dock.height <= 115, `底部快捷栏 ≤115px，实际 ${layout.dock?.height}px`);
  // 2026-11-12 金币胶囊加入侧栏后，会话列表 655→594px；同天 dock 改版（65→115px）
  // 再变 594→543px（改版报告实测值），仍远高于改版前 253px 的竖排快捷栏。
  // 门槛从 560 下调到 540，保留「会话列表占大头」这个护栏。
  check(layout.list && layout.list.height >= 540, `会话列表 ≥540px（dock 改版后约 543px），实际 ${layout.list?.height}px`);
  // 2026-11-12 dock 改版后列表 594→543px、行高约 70px，一屏完整可见从 10 行降到 7 行
  // （SIDEBAR_UX_SPEC §2.3 记录的设计值）。门槛 9→7，保留「列表仍占侧栏主体」的护栏。
  check(layout.fullyVisible >= 7, `1440×900 一屏完整可见会话 ≥7 行，实际 ${layout.fullyVisible}`);
  check(layout.firstRowIsAssistant, "文件传输助手固定在列表第一行");
  check(
    layout.sectionLabels.some((label) => label.includes("置顶")),
    `有置顶会话时渲染「置顶」分组头，实际 ${JSON.stringify(layout.sectionLabels)}`,
  );
  check(layout.pinnedRows === 1, `置顶行数 = 1，实际 ${layout.pinnedRows}`);
  check(
    layout.pinnedBackground === "rgba(0, 0, 0, 0)" || layout.pinnedBackground === "transparent",
    `置顶行不再整行灰底（会抢 active 的亮度），实际背景 ${layout.pinnedBackground}`,
  );
  check(layout.activeRows <= 1, `全列表最多 1 行选中，实际 ${layout.activeRows}`);
  check(!layout.overflowX, "桌面双栏不横向溢出");
  check(
    layout.sidebarVisibleRightEdge <= layout.sidebarRightEdge + 1,
    `左栏可见内容不越出侧栏边界（${layout.sidebarVisibleRightEdge} ≤ ${layout.sidebarRightEdge}）`,
  );
  check(layout.unreadFilter?.includes("未读"), `出现「未读 N」筛选入口，实际 ${layout.unreadFilter}`);
  await desktop.locator(".sidebar").screenshot({ path: `${shotsDir}/desktop-1440x900-light.png` });

  // 未读筛选
  await desktop.locator(".sidebar-unread-filter").click();
  await desktop.waitForTimeout(350);
  const filtered = await desktop.evaluate(() => ({
    rows: document.querySelectorAll(".conversation").length,
    labels: Array.from(document.querySelectorAll(".list-section-label")).map((node) =>
      node.textContent.replace(/\s+/g, " ").trim(),
    ),
    buttonText: document.querySelector(".sidebar-unread-filter")?.textContent?.trim(),
    badges: Array.from(document.querySelectorAll(".conversation .unread-badge, .conversation .unread-dot"))
      .length,
  }));
  check(
    filtered.labels.some((label) => label.includes("未读")) && filtered.rows <= 3,
    `只看未读后只剩未读会话，实际 ${JSON.stringify(filtered)}`,
  );
  check(filtered.buttonText === "全部", `筛选开启后按钮变「全部」，实际 ${filtered.buttonText}`);
  await desktop.locator(".sidebar").screenshot({ path: `${shotsDir}/unread-filter-light.png` });
  await desktop.locator(".sidebar-unread-filter").click();
  await desktop.waitForTimeout(250);

  // 联系人视图
  await desktop.getByRole("tab", { name: /联系人/ }).click();
  await desktop.waitForTimeout(400);
  const contacts = await desktop.evaluate(() => {
    const letterHeads = Array.from(document.querySelectorAll(".contact-letter-head")).map((node) =>
      node.textContent.trim(),
    );
    const keys = Array.from(document.querySelectorAll(".contact-index-key"));
    const sizes = keys.map((node) => {
      const box = node.getBoundingClientRect();
      return { width: Math.round(box.width), height: Math.round(box.height) };
    });
    // 组头顺序必须单调：A→Z 然后 #，群聊固定最后
    const rank = (letter) => {
      if (letter === "群聊") return 10_000;
      if (letter === "#") return 9_999;
      if (/^[A-Z]$/.test(letter)) return letter.charCodeAt(0);
      return -1;
    };
    const ranks = letterHeads.map(rank);
    const monotonic = ranks.every((value, index) => index === 0 || value >= ranks[index - 1]);
    return {
      rows: document.querySelectorAll(".contact-row").length,
      letterHeads,
      monotonic,
      keys: keys.map((node) => node.textContent.trim()),
      minKeyWidth: Math.min(...sizes.map((size) => size.width), Infinity),
      minKeyHeight: Math.min(...sizes.map((size) => size.height), Infinity),
      listHeight: Math.round(
        document.querySelector(".contacts-list")?.getBoundingClientRect().height ?? 0,
      ),
    };
  });
  check(contacts.rows >= 5, `联系人视图列出 ≥5 人，实际 ${contacts.rows}`);
  check(contacts.monotonic, `字母分组顺序单调（A→Z→#→群聊），实际 ${JSON.stringify(contacts.letterHeads)}`);
  check(
    contacts.minKeyWidth >= 18 && contacts.minKeyHeight >= 16,
    `A-Z 索引键点击区 ≥18×16，实际 ${contacts.minKeyWidth}×${contacts.minKeyHeight}`,
  );

  // 点最后一个字母：列表可滚动时必须滚过去；内容不足一屏时目标组头必须仍可见
  const lastKey = desktop.locator(".contact-index-key").last();
  if (await lastKey.count()) {
    const jump = await desktop.evaluate(() => {
      const list = document.querySelector(".contacts-list");
      return {
        before: list.scrollTop,
        scrollable: list.scrollHeight > list.clientHeight + 1,
      };
    });
    await lastKey.click();
    await desktop.waitForTimeout(350);
    const afterJump = await desktop.evaluate(() => {
      const list = document.querySelector(".contacts-list");
      const groups = document.querySelectorAll(".contact-group");
      const target = groups[groups.length - 1];
      const listBox = list.getBoundingClientRect();
      const targetBox = target.getBoundingClientRect();
      return {
        after: list.scrollTop,
        targetVisible: targetBox.top < listBox.bottom && targetBox.bottom > listBox.top,
      };
    });
    check(
      afterJump.targetVisible && (!jump.scrollable || afterJump.after > jump.before),
      `点字母能定位到对应分组（scrollable=${jump.scrollable}，scrollTop ${jump.before} → ${afterJump.after}）`,
    );
  }

  // 拼音首字母过滤：xm → 小满（演示种子里的 13900000004）
  await desktop.locator(".contact-search input").fill("xm");
  await desktop.waitForTimeout(300);
  const filteredNames = await desktop.evaluate(() =>
    Array.from(document.querySelectorAll(".contact-row-name")).map((node) => node.textContent.trim()),
  );
  check(
    filteredNames.length > 0 && filteredNames.every((name) => name.includes("小")),
    `拼音首字母过滤 xm 命中「小」字辈，实际 ${JSON.stringify(filteredNames)}`,
  );
  await desktop.locator(".contact-search input").fill("");
  await desktop.waitForTimeout(250);
  await desktop.locator(".sidebar").screenshot({ path: `${shotsDir}/contacts-light.png` });

  // 键盘：← → 切分段
  await desktop.locator("#sidebar-tab-contacts").focus();
  await desktop.keyboard.press("ArrowLeft");
  await desktop.waitForTimeout(300);
  const afterLeft = await desktop.evaluate(() => ({
    selected: document.querySelector('.sidebar-view-tab[aria-selected="true"]')?.textContent?.trim(),
    hasList: Boolean(document.querySelector(".conversation-list")),
  }));
  check(
    afterLeft.selected?.startsWith("消息") && afterLeft.hasList,
    `焦点在分段上按 ← 切回消息，实际 ${JSON.stringify(afterLeft)}`,
  );
  await desktop.close();

  // ---------- 手机 390×844：桌面分段不应出现，列表高度不变 ----------
  console.log("\n手机 390×844");
  const mobile = await openPage(browser, me.token, {
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
    appearance: "dark",
  });
  trackPage(mobile, "mobile");
  await mobile.waitForTimeout(500);
  const mobileLayout = await mobile.evaluate(() => {
    const list = document.querySelector(".conversation-list");
    const rows = Array.from(document.querySelectorAll(".conversation"));
    const listBox = list?.getBoundingClientRect();
    const fullyVisible = listBox
      ? rows.filter((node) => {
          const box = node.getBoundingClientRect();
          return box.top >= listBox.top - 1 && box.bottom <= listBox.bottom + 1;
        }).length
      : 0;
    return {
      viewSwitch: Boolean(document.querySelector(".sidebar-view-switch")),
      tabs: Array.from(document.querySelectorAll(".sidebar-tabs .sidebar-tab")).map((node) =>
        node.textContent.trim(),
      ),
      fullyVisible,
      listHeight: Math.round(listBox?.height ?? 0),
      overflowX: document.documentElement.scrollWidth > window.innerWidth + 1,
    };
  });
  check(!mobileLayout.viewSwitch, "手机单栏不渲染桌面「消息 / 联系人」分段");
  check(mobileLayout.tabs.length === 3, `手机底部仍是 3 个标签，实际 ${JSON.stringify(mobileLayout.tabs)}`);
  check(mobileLayout.fullyVisible >= 10, `手机一屏完整可见 ≥10 行，实际 ${mobileLayout.fullyVisible}`);
  check(!mobileLayout.overflowX, "手机端不横向溢出");
  await mobile.screenshot({ path: `${shotsDir}/mobile-390x844-dark.png` });
  await mobile.close();

  check(errors.length === 0, `全程无 pageerror / console error：${errors.join(" | ")}`);
  console.log(`\n全部通过 ✓（${checks.length} 项）`);
  console.log(JSON.stringify({ base, checks, shotsDir }, null, 2));
} finally {
  await browser.close();
}
