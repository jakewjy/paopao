#!/usr/bin/env node
/**
 * 泡泡 · T2 视觉与声音设置回归（账号与设置 → 外观 / 主题 / 字体大小 / 聊天背景 / 聊天样式 / PWA 安装）
 *
 * 覆盖本轮修复的 4 个 bug（2026-11-13）：
 *  1. 桌面（≥920）聊天页右上角「聊天背景 / 聊天样式」入口必须可见且能打开面板；
 *     手机（390）聊天背景仍在「⋯」菜单里（不要求头部按钮）。
 *  2. 手机 390×844「大字号（关怀模式）」必须真实生效：会话名 17px、预览 15px、
 *     聊天正文 22px / 行高 1.7（37.4px）、输入 18px、发送键 44×44，且无横向溢出；
 *     刷新后保持；切回标准恢复原字号。
 *  3. 外观 / 主题 / 字体大小跨标签同步：A 标签修改后，B 标签不刷新 1.5s 内跟随。
 *  4. PWA「已安装」标记：`paopao:installed=1` 时重开浏览器，设置页入口显示「已安装」并禁用。
 *
 * 用法（仓库根目录）：
 *   export PATH="/Users/zhangbixiademacbook/.dsh/dsh-runtimes/dsh-next-primary-runtime/dependencies/node/bin:$PATH"
 *   export PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers"
 *   BASE_URL=http://127.0.0.1:8822 node scripts/test-t2-visual-settings.mjs
 *
 * 脚本只连接已有服务、不负责构建；截图落 shots/audit-t2-regress-*.png，失败 exit 1。
 */
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright";
import { openAppAs, DEMO } from "../dsh-scratchpad/audit-kit.mjs";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:8822";
await mkdir("shots", { recursive: true });
const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`  ${ok ? "✔" : "✖"} ${name}${detail ? ` — ${detail}` : ""}`);
  return Boolean(ok);
}

const browser = await chromium.launch({ headless: true });
const errors = [];

async function openSettings(page) {
  const visible = page.locator('[aria-label="打开账号与设置"]:visible');
  if ((await visible.count()) === 0) {
    await page.keyboard.press("Escape");
    await page.waitForTimeout(400);
    const meTab = page.locator('.sidebar-tab[data-tab="me"]:visible');
    if (await meTab.count()) {
      await meTab.first().click();
      await page.waitForTimeout(500);
    }
  }
  await page.locator('[aria-label="打开账号与设置"]:visible').first().click();
  await page.waitForSelector(".modal-card", { timeout: 8000 });
  await page.waitForTimeout(400);
  return page;
}

try {
  // ============================================================
  // 1. 桌面：聊天背景 / 聊天样式头部入口
  // ============================================================
  console.log("\n[1/4] 桌面聊天页头部入口");
  {
    const { page, context, errors: pageErrors } = await openAppAs(browser, DEMO.lin);
    pageErrors.forEach((e) => errors.push(`desktop: ${e}`));
    await page.locator(".conversation", { hasText: "苏晚" }).first().click();
    await page.waitForTimeout(700);
    const head = await page.evaluate(() => {
      const el = document.querySelector(".chat-head");
      const btn = document.querySelector('[data-testid="chat-background-button"]');
      const style = [...document.querySelectorAll(".chat-actions button")].find(
        (b) => b.getAttribute("title") === "聊天样式",
      );
      return {
        bgVisible: btn ? Boolean(btn.getBoundingClientRect().width) : false,
        styleVisible: style ? Boolean(style.getBoundingClientRect().width) : false,
        headOverflow: el ? el.scrollWidth - el.clientWidth : null,
        docOverflow: document.documentElement.scrollWidth > innerWidth,
      };
    });
    check("聊天背景按钮在 1440 桌面可见", head.bgVisible);
    check("聊天样式按钮在 1440 桌面可见", head.styleVisible);
    check("聊天头部无横向溢出", head.headOverflow === 0, `overflow=${head.headOverflow}`);
    check("页面无横向溢出", head.docOverflow === false);
    await page
      .screenshot({ path: "shots/audit-t2-regress-01-desktop-chathead.png" })
      .catch(() => undefined);

    await page.locator('[data-testid="chat-background-button"]').click();
    const bgOpen = await page
      .waitForSelector('[data-testid="chat-background-modal"]', { timeout: 6000 })
      .then(() => true)
      .catch(() => false);
    check("点聊天背景按钮打开面板（当前会话作用域）", bgOpen);
    if (bgOpen) {
      const scope = await page.evaluate(
        () => document.querySelector('[data-testid="cb-scope-current"]')?.getAttribute("aria-selected"),
      );
      check("面板默认作用域是当前会话", scope === "true", `aria-selected=${scope}`);
    }
    await page.keyboard.press("Escape");
    await page.waitForTimeout(400);
    await page.locator('.chat-actions .icon-btn[title="聊天样式"]').click();
    const styleOpen = await page
      .waitForSelector(".bs-mat", { timeout: 6000 })
      .then(() => true)
      .catch(() => false);
    check("点聊天样式按钮打开面板", styleOpen);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(300);

    // ---- 3. 跨标签同步（同一个 context 共享 localStorage） ----
    console.log("\n[3/4] 跨标签同步（外观 / 主题 / 字号）");
    const tab2 = await context.newPage();
    tab2.on("pageerror", (e) => errors.push(`tab2: ${e.message}`));
    await tab2.goto(`${BASE}/`, { waitUntil: "domcontentloaded" });
    await tab2.waitForSelector(".app-shell");
    await tab2.waitForTimeout(800);
    await openSettings(page);
    await page.getByRole("radio", { name: "深色" }).click();
    await page.waitForTimeout(120);
    await page.locator('.theme-choice[aria-label="纸感"]').click();
    await page.waitForTimeout(120);
    await page.getByRole("radio", { name: "大字号（关怀模式）" }).click();
    const started = Date.now();
    let synced = null;
    while (Date.now() - started < 1500) {
      const state = await tab2.evaluate(() => ({
        appearance: document.documentElement.getAttribute("data-appearance"),
        skin: document.documentElement.getAttribute("data-skin"),
        familiar: document.documentElement.getAttribute("data-familiar-size"),
      }));
      if (state.appearance === "dark" && state.skin === "paper" && state.familiar === "large") {
        synced = { ...state, ms: Date.now() - started };
        break;
      }
      await tab2.waitForTimeout(60);
    }
    check(
      "tab A 改深色 / 纸感 / 大字号后 tab B 1.5s 内跟随",
      Boolean(synced),
      synced ? `${synced.ms}ms` : "超时未同步",
    );
    // 复位
    await page.getByRole("radio", { name: "跟随系统" }).click();
    await page.locator('.theme-choice[aria-label="默认"]').click();
    await page.getByRole("radio", { name: "标准" }).click();
    await page.waitForTimeout(250);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(300);
    await tab2.close();

    // ---- 4. PWA 已安装标记 ----
    console.log("\n[4/4] PWA「已安装」标记重开后仍在");
    await page.evaluate(() => localStorage.setItem("paopao:installed", "1"));
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForSelector(".app-shell");
    await page.waitForTimeout(800);
    await openSettings(page);
    await page.evaluate(() => {
      document.querySelector('[data-testid="install-settings"]')?.scrollIntoView({ block: "center" });
    });
    await page.waitForTimeout(300);
    const install = await page.evaluate(() => {
      const row = document.querySelector('[data-testid="install-settings"]');
      const btn = row?.querySelector('[data-testid="install-entry"]');
      return {
        title: row?.querySelector("b")?.textContent ?? "",
        buttonText: btn?.textContent ?? "",
        disabled: Boolean(btn?.disabled),
      };
    });
    check(
      "本机装过后重开浏览器设置页显示「已安装」",
      install.title.includes("安装到") && install.buttonText.includes("已安装"),
      `${install.title} / ${install.buttonText}`,
    );
    check("已安装时入口禁用", install.disabled);
    await page.evaluate(() => localStorage.removeItem("paopao:installed"));
    await page.keyboard.press("Escape");
    await page.waitForTimeout(300);
    await context.close();
  }

  // ============================================================
  // 2. 手机 390×844 大字号关怀模式
  // ============================================================
  console.log("\n[2/4] 手机 390×844 大字号（关怀模式）");
  {
    const { page, context, errors: pageErrors } = await openAppAs(browser, DEMO.lin, {
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
    });
    pageErrors.forEach((e) => errors.push(`mobile: ${e}`));
    await openSettings(page);
    await page.getByRole("radio", { name: "大字号（关怀模式）" }).click();
    await page.waitForTimeout(500);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(500);

    const msgTab = page.locator('.sidebar-tab[data-tab="messages"]:visible');
    if (await msgTab.count()) {
      await msgTab.first().click();
      await page.waitForTimeout(400);
    }
    const list = await page.evaluate(() => {
      const read = (sel) => {
        const el = document.querySelector(sel);
        return el ? getComputedStyle(el).fontSize : null;
      };
      return {
        familiar: document.documentElement.getAttribute("data-familiar-size"),
        convName: read(".conversation-name"),
        convPreview: read(".conversation-preview"),
        docOverflow: document.documentElement.scrollWidth > innerWidth,
      };
    });
    check("手机端 data-familiar-size=large 生效", list.familiar === "large");
    check("会话名放大到 17px", list.convName === "17px", `实际 ${list.convName}`);
    check("会话预览放大到 15px", list.convPreview === "15px", `实际 ${list.convPreview}`);
    check("手机大字号下无横向溢出", list.docOverflow === false);

    await page.locator(".conversation", { hasText: "苏晚" }).first().click();
    await page.waitForTimeout(800);
    const chat = await page.evaluate(() => {
      const read = (sel) => {
        const el = document.querySelector(sel);
        if (!el) return null;
        const s = getComputedStyle(el);
        const r = el.getBoundingClientRect();
        return { fs: s.fontSize, lh: s.lineHeight, w: Math.round(r.width), h: Math.round(r.height) };
      };
      const head = document.querySelector(".chat-head");
      return {
        chatName: read(".chat-head .chat-name"),
        msgText: read(".message-text"),
        textarea: read(".composer textarea"),
        sendBtn: read(".send-btn"),
        headOverflow: head ? head.scrollWidth - head.clientWidth : null,
        docOverflow: document.documentElement.scrollWidth > innerWidth,
      };
    });
    check("聊天正文放大到 22px", chat.msgText?.fs === "22px", `实际 ${chat.msgText?.fs}`);
    const lineHeight = parseFloat(chat.msgText?.lh ?? "0");
    check("聊天正文行高 1.7（22×1.7≈37.4px）", Math.abs(lineHeight - 37.4) < 0.6, `实际 ${chat.msgText?.lh}`);
    check("输入框放大到 18px", chat.textarea?.fs === "18px", `实际 ${chat.textarea?.fs}`);
    check(
      "发送键 44×44（触控目标）",
      chat.sendBtn?.w === 44 && chat.sendBtn?.h === 44,
      `实际 ${chat.sendBtn?.w}×${chat.sendBtn?.h}`,
    );
    check("聊天头部无横向溢出", chat.headOverflow === 0, `overflow=${chat.headOverflow}`);
    check("手机聊天页无横向溢出", chat.docOverflow === false);
    await page.screenshot({ path: "shots/audit-t2-regress-02-mobile-large-chat.png" });

    // 刷新后保持
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForSelector(".app-shell");
    await page.waitForTimeout(900);
    const afterReload = await page.evaluate(() => ({
      familiar: document.documentElement.getAttribute("data-familiar-size"),
      convName: (() => {
        const el = document.querySelector(".conversation-name");
        return el ? getComputedStyle(el).fontSize : null;
      })(),
    }));
    check("刷新后大字号保持", afterReload.familiar === "large" && afterReload.convName === "17px");

    // 切回标准
    await openSettings(page);
    await page.getByRole("radio", { name: "标准" }).click();
    await page.waitForTimeout(400);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(500);
    const backToStandard = await page.evaluate(() => {
      const el = document.querySelector(".conversation-name");
      return {
        familiar: document.documentElement.getAttribute("data-familiar-size"),
        convName: el ? getComputedStyle(el).fontSize : null,
      };
    });
    check(
      "切回标准字号恢复 14.5px",
      backToStandard.familiar === null && backToStandard.convName === "14.5px",
      `familiar=${backToStandard.familiar} / ${backToStandard.convName}`,
    );
    await context.close();
  }
} finally {
  await browser.close();
}

const failed = results.filter((r) => !r.ok);
console.log(`\n[T2 设置回归] ${results.length - failed.length}/${results.length} 通过`);
if (errors.length) {
  console.log("运行期错误：");
  errors.slice(0, 10).forEach((e) => console.log(" -", e));
}
if (failed.length || errors.length) {
  if (failed.length) {
    console.log("失败项：");
    failed.forEach((f) => console.log(` - ${f.name}${f.detail ? `：${f.detail}` : ""}`));
  }
  process.exitCode = 1;
}
