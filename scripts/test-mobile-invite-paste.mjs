/**
 * 手机端情侣邀请码 · 粘贴 / 键盘 / 抽屉排版 · 专项回归
 *
 * 锁定用户反馈（2026-11-26）：「手机版泡泡情侣模式的邀请码粘贴不上，感觉手机版排版不太好」。
 * 复现后是四条同时成立，本脚本逐条守住：
 *
 *  A. 首屏「输入邀请码」（OnboardingInvite）
 *     A1 整段邀请语 / 链接 / 带空格 / 小写，粘贴后都只剩 6 位码；
 *     A2 粘贴内容里没有码时，输入框保持空并给出明确提示（不能静默清空）；
 *     A3 「粘贴」按钮能读剪贴板；
 *     A4 某些输入法绕过 paste 直接改 value 时，也能从整段文本里认出码；
 *     A5 假 iOS 键盘（visualViewport 缩到 524 + 下移 320）时，输入框和「绑定」
 *        按钮都停在可视区里（`.onboarding` 跟 `--app-height` / `--app-offset-top` 收口）；
 *
 *  B. 手机关系空间抽屉（RelationshipPanel）
 *     B1 抽屉铺满 390（不再留 50px 暗边）；
 *     B2 抽屉打开时右下角小泡泡隐藏（它比遮罩层级高，会挡住输入框）；
 *     B3 模式卡说明固定一行，不再在词中间折行；
 *     B4「绑定这段关系」卡（输入码 + 绑定 + 生成码）进入第一屏；
 *     B5 假键盘态下输入框与「绑定」按钮都在可视区；
 *     B6 抽屉里「粘贴」按钮识别整段邀请语 → 点绑定 → 服务端关系 active；
 *     B7 绑定后抽屉自动关闭、小泡泡恢复显示。
 *
 * 全程自建新账号（注册 → 生成邀请码 → 输入绑定），不修改任何已有关系；
 * 可在任意隔离库上重复运行。
 *
 * 用法：
 *   PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" \
 *     BASE_URL=http://127.0.0.1:8788 node scripts/test-mobile-invite-paste.mjs
 *
 * 输出：shots/mobile-invite-paste-*.png、.cache/mobile-invite-paste/report.json；
 * 退出码：全部通过 0 / 有失败 1。
 */
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";

const BASE = (process.env.BASE_URL ?? process.env.BASE ?? "http://127.0.0.1:8788").replace(/\/$/, "");
const shotsDir = path.resolve(process.env.SHOTS_DIR ?? "shots");
const reportDir = path.resolve(process.env.REPORT_DIR ?? ".cache/mobile-invite-paste");
await mkdir(shotsDir, { recursive: true });
await mkdir(reportDir, { recursive: true });

const UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1";
const INVITE_MESSAGE = (code) =>
  `我在泡泡里给你留了一个位置——邀请码：${code}（24 小时内有效）`;

const results = [];
const shots = [];
const errors = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok: Boolean(ok), detail: detail === "" ? null : detail });
  console.log(`  ${ok ? "✔" : "✖"} ${name}${detail === "" || ok ? "" : ` — ${detail}`}`);
  return Boolean(ok);
};

const shot = async (page, name, options = {}) => {
  const file = path.join(shotsDir, `mobile-invite-paste-${name}.png`);
  shots.push(file);
  await page.screenshot({ path: file, ...options });
  return file;
};

/** iOS 键盘态：只覆写 visualViewport 原型 getter，事件仍由真正的对象派发。 */
const installFakeVisualViewport = () => {
  const viewport = window.visualViewport;
  if (!viewport) return;
  const proto = Object.getPrototypeOf(viewport);
  const real = (key) => {
    const descriptor = Object.getOwnPropertyDescriptor(proto, key);
    return descriptor?.get ? descriptor.get.call(viewport) : undefined;
  };
  let fake = {};
  for (const key of ["height", "offsetTop", "offsetLeft", "scale"]) {
    Object.defineProperty(viewport, key, {
      configurable: true,
      get: () => (key in fake ? fake[key] : real(key)),
    });
  }
  window.__setVvp = (height, offsetTop, scale = 1) => {
    fake = { height, offsetTop, scale };
    viewport.dispatchEvent(new Event("resize"));
    viewport.dispatchEvent(new Event("scroll"));
    window.dispatchEvent(new Event("resize"));
  };
};

const stamp = Date.now().toString().slice(-6);
let seq = 0;
const nextPhone = () => {
  seq += 1;
  return `155${String(seq).padStart(2, "0")}${stamp}`;
};

async function api(token, method, pathname, body) {
  const response = await fetch(`${BASE}${pathname}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(`${method} ${pathname} -> ${response.status}: ${JSON.stringify(data)}`);
  }
  return data;
}

async function register(prefix) {
  const phone = nextPhone();
  const data = await api(null, "POST", "/api/auth/register", {
    phone,
    name: `${prefix}${seq}`,
    password: "test-pass-123",
  });
  return { token: data.token, user: data.user, phone };
}

async function openAs(account, viewport = { width: 390, height: 844 }) {
  const context = await browser.newContext({
    viewport,
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 2,
    locale: "zh-CN",
    timezoneId: "Asia/Shanghai",
    userAgent: UA,
    permissions: ["clipboard-read", "clipboard-write"],
  });
  await context.addInitScript(
    ({ token, user }) => {
      const now = Date.now();
      localStorage.setItem("paopao_token", token);
      localStorage.setItem(
        "paopao_accounts",
        JSON.stringify({
          version: 1,
          accounts: [
            {
              id: user.id,
              phone: user.phone,
              name: user.name,
              avatarColor: user.avatarColor ?? "#4b5563",
              token,
              savedAt: now,
              lastUsedAt: now,
            },
          ],
        }),
      );
    },
    { token: account.token, user: account.user },
  );
  await context.addInitScript(installFakeVisualViewport);
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(`console: ${message.text()}`);
  });
  await page.goto(`${BASE}/`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector(".app-shell", { timeout: 30000 });
  await page.waitForTimeout(1200);
  return { context, page };
}

/** 读输入框的值 + 同一字段里的提示文案。 */
const readField = (page, selector) =>
  page.evaluate((sel) => {
    const input = document.querySelector(sel);
    const hint = input
      ?.closest(".invite-code-field")
      ?.querySelector(".invite-code-hint");
    return {
      value: input?.value ?? null,
      hint: hint?.textContent?.replace(/\s+/g, " ").trim() ?? null,
      maxLength: input?.maxLength ?? null,
    };
  }, selector);

const pasteByKeyboard = async (page, selector, text) => {
  await page.locator(selector).click();
  await page.waitForTimeout(200);
  await page.evaluate((value) => navigator.clipboard.writeText(value), text);
  await page.keyboard.press(process.platform === "darwin" ? "Meta+V" : "Control+V");
  await page.waitForTimeout(320);
};

const pasteByButton = async (page, selector, text) => {
  await page.evaluate((value) => navigator.clipboard.writeText(value), text);
  await page
    .locator(selector)
    .locator("xpath=ancestor::div[contains(@class,'invite-code-field')]")
    .locator(".invite-code-paste")
    .click();
  await page.waitForTimeout(450);
};

/** 元素相对「可视视口」的位置（假键盘下 visualViewport 会整体下移）。 */
const visualBox = (page, selector) =>
  page.evaluate((sel) => {
    const vv = window.visualViewport;
    const el = document.querySelector(sel);
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    return {
      top: Math.round(rect.top - vv.offsetTop),
      bottom: Math.round(rect.bottom - vv.offsetTop),
      viewportHeight: Math.round(vv.height),
    };
  }, selector);

let browser;
const startedAt = new Date().toISOString();

try {
  browser = await chromium.launch({ headless: true });

  /* ================================================================
     A. 首屏「输入邀请码」
     ================================================================ */
  console.log("\n== A. 首屏「输入邀请码」· 手机 390 ==");
  const invitee = await register("首屏乙");
  const a = await openAs(invitee);
  await a.page.getByRole("button", { name: "我已有邀请码" }).click();
  await a.page.waitForTimeout(500);
  const codeSelector = "#onboarding-invite-code";
  check(
    "首屏进入「输入邀请码」",
    (await a.page.evaluate(() => document.querySelector(".onboarding")?.getAttribute("data-step"))) === "enter",
  );
  await shot(a.page, "01-enter-390");

  for (const [label, text, expected] of [
    ["整段邀请语", "我在泡泡里给你留了一个位置——邀请码：GH34JK（24 小时内有效）", "GH34JK"],
    ["纯邀请码", "GH34JK", "GH34JK"],
    ["码中间带空格", "GH 34 JK", "GH34JK"],
    ["邀请链接", "https://paopao0515.com/i/GH34JK", "GH34JK"],
    ["小写", "gh34jk", "GH34JK"],
  ]) {
    await a.page.locator(codeSelector).fill("");
    await pasteByKeyboard(a.page, codeSelector, text);
    const state = await readField(a.page, codeSelector);
    check(`A1 ${label}粘贴后只剩 6 位码`, state.value === expected, JSON.stringify(state));
  }

  // 没有码的内容：不能静默清空，必须明确提示。
  await a.page.locator(codeSelector).fill("");
  await pasteByKeyboard(a.page, codeSelector, "我把邀请码发你微信了");
  const noCode = await readField(a.page, codeSelector);
  check(
    "A2 内容里没有码：保持空 + 明确提示",
    noCode.value === "" && /没有 6 位邀请码/.test(noCode.hint ?? ""),
    JSON.stringify(noCode),
  );

  // 「粘贴」按钮（读剪贴板），iOS 会弹系统允许粘贴。
  await a.page.locator(codeSelector).fill("");
  await pasteByButton(a.page, codeSelector, INVITE_MESSAGE("AB23CD"));
  const byPaste = await readField(a.page, codeSelector);
  check("A3「粘贴」按钮读剪贴板并识别整段邀请语", byPaste.value === "AB23CD", JSON.stringify(byPaste));
  await shot(a.page, "02-enter-pasted-390");

  // 有些输入法 / 系统粘贴面板不派发 paste，直接把整段文本塞进 value。
  await a.page.locator(codeSelector).fill("邀请码：XY34ZW 24小时有效");
  const byFill = await readField(a.page, codeSelector);
  check("A4 绕过 paste 直接改 value 也能识别", byFill.value === "XY34ZW", JSON.stringify(byFill));

  // 假 iOS 键盘：输入框与绑定按钮必须都停在可视区内。
  await a.page.locator(codeSelector).click();
  await a.page.evaluate(() => window.__setVvp(524, 320));
  await a.page.waitForTimeout(1000);
  const inputBox = await visualBox(a.page, codeSelector);
  const bindBox = await visualBox(a.page, ".onboarding-enter-card .onboarding-btn");
  check(
    "A5 键盘态：邀请码输入框在可视区",
    inputBox && inputBox.top >= 0 && inputBox.bottom <= inputBox.viewportHeight,
    JSON.stringify(inputBox),
  );
  check(
    "A5 键盘态：「绑定」按钮在可视区",
    bindBox && bindBox.top >= 0 && bindBox.bottom <= bindBox.viewportHeight,
    JSON.stringify(bindBox),
  );
  // 截图裁到「可视视口」本身，和真机看到的画面一致。
  await shot(a.page, "03-enter-keyboard-390", {
    clip: { x: 0, y: 320, width: 390, height: 524 },
  });
  await a.context.close();

  /* ================================================================
     B. 等待页（6 个码格子）+ 手机关系空间抽屉
     ================================================================ */
  console.log("\n== B. 等待页 + 手机关系空间抽屉 ==");
  const inviter = await register("抽屉甲");
  const b = await openAs(inviter);
  await b.page.getByRole("button", { name: "邀请另一半", exact: true }).click();
  await b.page.waitForTimeout(1200);
  const code = ((await b.page.locator(".onboarding-code-value").textContent()) ?? "").replace(/\s+/g, "");
  const cells = await b.page
    .locator(".onboarding-code-value > span, .onboarding-code-value > em")
    .count();
  check("B0 等待页邀请码是 6 个格子", /^[A-Z0-9]{6}$/.test(code) && cells === 6, `${code} / ${cells}`);
  await shot(b.page, "04-wait-390");
  await b.context.close();

  // 甲和乙先有一个普通单聊（未绑定），甲打开抽屉看未绑定视图。
  const peer = await register("抽屉乙");
  await api(inviter.token, "POST", "/api/me/onboarding-seen", {});
  await api(inviter.token, "POST", "/api/conversations", { phone: peer.phone });
  const c = await openAs(inviter);
  await c.page.locator("button.conversation").filter({ hasText: peer.user.name }).first().click();
  await c.page.waitForTimeout(900);
  await c.page.locator('button[aria-label="更多"]').first().click();
  await c.page.waitForTimeout(400);
  await c.page.getByRole("button", { name: /关系空间/ }).first().click();
  await c.page.waitForTimeout(900);
  await shot(c.page, "05-drawer-390");

  const layout = await c.page.evaluate(() => {
    const drawer = document.querySelector(".drawer");
    const bindCard = document.querySelector(".drawer .bind-card");
    const pet = document.querySelector(".ai-pet");
    const petStyle = pet ? getComputedStyle(pet) : null;
    const box = (el) => (el ? el.getBoundingClientRect().toJSON() : null);
    const modeHints = [...document.querySelectorAll(".drawer .mode-card-text small")].map(
      (el) => {
        const style = getComputedStyle(el);
        return {
          text: el.textContent,
          lines: Math.round(el.scrollHeight / (parseFloat(style.lineHeight) || 1)),
          clipped: el.scrollWidth > el.clientWidth + 1,
        };
      },
    );
    return {
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
      drawer: box(drawer),
      bindCard: box(bindCard),
      pet: petStyle
        ? {
            visibility: petStyle.visibility,
            opacity: petStyle.opacity,
            pointerEvents: petStyle.pointerEvents,
          }
        : null,
      modeHints,
      bindText: bindCard?.innerText?.replace(/\s+/g, " ").trim() ?? "",
    };
  });
  check(
    "B1 抽屉在手机上铺满宽度",
    Math.round(layout.drawer?.x ?? -1) === 0 &&
      Math.round(layout.drawer?.width ?? 0) === layout.viewportWidth,
    JSON.stringify({ x: layout.drawer?.x, w: layout.drawer?.width, vw: layout.viewportWidth }),
  );
  check(
    "B2 抽屉打开时小泡泡隐藏（不再挡住输入框）",
    layout.pet?.visibility === "hidden" && layout.pet?.pointerEvents === "none",
    JSON.stringify(layout.pet),
  );
  check(
    "B3 模式卡说明固定一行、不在词中间折行",
    layout.modeHints.length >= 4 && layout.modeHints.every((hint) => hint.lines <= 1),
    JSON.stringify(layout.modeHints),
  );
  check(
    "B4「绑定这段关系」卡在第一屏内（输入码 + 绑定 + 生成码）",
    layout.bindCard &&
      layout.bindCard.top < layout.viewportHeight &&
      /输入对方的邀请码/.test(layout.bindText) &&
      /生成情侣邀请码/.test(layout.bindText),
    `top=${Math.round(layout.bindCard?.top ?? -1)} / ${layout.bindText.slice(0, 120)}`,
  );

  // 假键盘：输入框与「绑定」按钮都要在键盘上方。
  await c.page.locator(".drawer .code-input").click();
  await c.page.waitForTimeout(400);
  await c.page.evaluate(() => window.__setVvp(524, 320));
  await c.page.waitForTimeout(1000);
  const drawerInput = await visualBox(c.page, ".drawer .code-input");
  const drawerBind = await visualBox(c.page, ".drawer .bind-submit");
  check(
    "B5 键盘态：抽屉邀请码输入框在可视区",
    drawerInput && drawerInput.top >= 0 && drawerInput.bottom <= drawerInput.viewportHeight,
    JSON.stringify(drawerInput),
  );
  check(
    "B5 键盘态：抽屉「绑定」按钮在可视区",
    drawerBind && drawerBind.top >= 0 && drawerBind.bottom <= drawerBind.viewportHeight,
    JSON.stringify(drawerBind),
  );
  await shot(c.page, "06-drawer-keyboard-390", {
    clip: { x: 0, y: 320, width: 390, height: 524 },
  });
  await c.page.evaluate(() => window.__setVvp(844, 0));
  await c.page.waitForTimeout(700);

  // 抽屉里粘贴 → 绑定（邀请码由对方用接口生成，等价于对方在面板上点「生成」）。
  const invite = await api(peer.token, "POST", "/api/relationships/invite", { mode: "couple" });
  await pasteByButton(c.page, ".drawer .code-input", INVITE_MESSAGE(invite.code));
  const drawerField = await readField(c.page, ".drawer .code-input");
  check(
    "B6 抽屉里「粘贴」按钮识别整段邀请语",
    drawerField.value === invite.code,
    JSON.stringify(drawerField),
  );
  await shot(c.page, "07-drawer-pasted-390");
  await c.page.locator(".drawer .bind-submit").click();
  await c.page.waitForTimeout(2500);
  const relationships = await api(inviter.token, "GET", "/api/relationships");
  const bound = (relationships.relationships ?? []).find(
    (item) => item.active && item.mode === "couple" && item.partner?.id === peer.user.id,
  );
  const after = await c.page.evaluate(() => ({
    drawerOpen: Boolean(document.querySelector(".drawer")),
    bodyClass: document.body.className,
    petVisibility: document.querySelector(".ai-pet")
      ? getComputedStyle(document.querySelector(".ai-pet")).visibility
      : null,
  }));
  check("B6 输入邀请码后绑定成功（服务端情侣关系 active）", Boolean(bound), JSON.stringify(bound ?? null).slice(0, 160));
  check(
    "B7 绑定后抽屉自动关闭、小泡泡恢复",
    after.drawerOpen === false &&
      after.petVisibility === "visible" &&
      !/relationship-drawer-open/.test(after.bodyClass),
    JSON.stringify(after),
  );
  await shot(c.page, "08-bound-chat-390");
  await c.context.close();
} finally {
  if (browser) await browser.close();
  const failed = results.filter((item) => !item.ok);
  const report = {
    base: BASE,
    startedAt,
    finishedAt: new Date().toISOString(),
    userAgent: UA,
    results,
    shots,
    pageErrors: errors,
    passed: results.length - failed.length,
    failed: failed.length,
  };
  await writeFile(path.join(reportDir, "report.json"), JSON.stringify(report, null, 2));
  console.log(
    `\n结果：${report.passed}/${results.length} 通过` +
      (failed.length ? `，${failed.length} 条失败` : "") +
      `\n截图：${shots.length} 张 · 报告：${path.join(reportDir, "report.json")}`,
  );
  if (errors.length) {
    console.log(`页面异常：${errors.length} 条`);
    for (const message of errors.slice(0, 5)) console.log(`  · ${message}`);
  }
  process.exitCode = failed.length || errors.length ? 1 : 0;
}
