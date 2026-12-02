/**
 * 「小泡泡」AI 实体宠物 · 端到端回归（AI_PET_SPEC.md §十一 验收标准）。
 *
 * 覆盖 12 组断言：
 *  1. 常驻：聊天 / 朋友圈 / 附近的人 / 小程序 四视图切换宠物仍在、位置不变；
 *  2. 时间：点宠物 → 快捷卡；「现在几点」→ [data-testid=ai-pet-clock] 匹配
 *     ^\d{2}:\d{2}$、与本机 Date 相差 ≤1 分钟、3 秒后仍合法；
 *  3. 未读：第二个演示账号发 3 条消息 → 通知气泡 + 红点数字；6 秒后通知自动收起；
 *     再补 1 条 → 点气泡打开会话、红点清零；
 *  4. 拖动：拖动后位置变化，reload 后从 localStorage 恢复；拖到边缘 clamp 不丢；
 *  5. 菜单：右键出现菜单（含 现在几点 / 谁找我 / 帮我回复 / 藏起来）；
 *     「睡 15 分钟」→ data-quiet=true + data-expression=sleepy；点它唤醒；
 *  6. 帮我回复（stub /api/ai/status + /api/ai/compose）：3 条候选 → 点候选填进
 *     聊天输入框并聚焦 → 点「直接发」→ 消息出现在聊天记录里；
 *  7. 隐藏/唤醒：菜单「藏起来」→ 宠物消失、出现唤醒胶囊；点胶囊恢复；
 *  8. 层级：打开设置弹窗 → 宠物 z-index 低于遮罩、中心点不在宠物上、弹窗内容可点；
 *  9. 手机 390×844：宠物可见、大小合理、不横向溢出；卡片是底部浮层且在标签栏上方；
 *     软键盘（html[data-keyboard="open"]）时宠物隐藏；
 * 10. 无障碍：role=button + tabIndex=0；Tab 能聚焦宠物；Enter 打开卡片（焦点进卡片）；
 *     Esc 关闭且焦点回到宠物；
 * 11. 减少动态效果：reducedMotion=reduce 下宠物子树里没有仍在无限循环的动画；
 * 12. 全程 pageerror / console.error 为零 + 截图（桌面快捷卡 / 时间卡 / 通知 /
 *     帮我回复 / 手机卡片 / 深色模式 + 四个视图）。
 *
 * 已知问题回归（2026-11-12 controller 修复迭代期间追加）：
 *  R1 卡片 / 菜单打开时来新消息：按钮仍完整可见可点，通知气泡不遮挡按钮
 *     （实现若选择「卡片打开时不冒通知」也可，但红点必须更新）；
 *  R2 指针打开卡片不抢焦点：activeElement 不落在卡片内、卡片内无 :focus-visible 焦点环；
 *  R3 全新登录 3.5 秒内不冒「历史提醒到点」通知（P2），但铃铛红点 / 提醒数量仍显示，
 *     且之后真实新消息仍会冒通知气泡。
 *
 * v2（2026-11-12 第二轮需求，spec §十四）：形象升级 + 桌面自由漫游
 *  - 主回归页面（含手机 / 深色 / reduced-motion / R3）统一 seed
 *    localStorage `paopao-ai-pet-v1:<userId>` = 关闭漫游 + 默认位置，
 *    保证既有 98 条里位置类断言可复现；漫游验收页面**故意不 seed**（默认开启）。
 *  - A/B：桌面登录后 10s 内自主移动（≥30px）且始终在 .app-shell 内；滑翔时
 *    data-gliding=true、data-facing=left|right 出现过；连续 20 次采样不覆盖
 *    .composer-wrap / 发送按钮 / .sidebar-foot。
 *  - C：打开快捷卡 / 悬停 / 输入框聚焦后各 3 秒位置不变（先等滑翔 transition 停下）。
 *  - D：拖动到新位置后 5 秒内不再自行移动（20s 冷却），冷却期 data-gliding≠true。
 *  - E：设置卡「自由活动」关闭 → data-roaming=false + 6s 不动；重开恢复移动；
 *    动作菜单「自由活动 / 停在原地」同样校验关 / 开两向。
 *  - F：手机 390×844 data-roaming=false、6s 不动、不横向溢出。
 *  - G：reducedMotion=reduce 下 8s 不漫游、data-gliding 不为 true。
 *  - H：把角色克隆成静态网格截图（10 表情 / 3 皮肤 / 56·96·120 / 浅色深色），
 *    校验无零尺寸/裁切、全内联 SVG，产出 mascot-grid-v2-verify*.png；
 *    v1 对照 shots/ai-pet/mascot-grid.png 保留。
 *  - R1/R2/R3 沿用上一轮，与旧 98 条不冲突。
 *
 * v3（2026-11-12 第三轮需求，spec §十五）：会说话 + 会听 + 音色自定义
 *  - 主回归 context（含桌面 / 手机 / 深色 / reduce / R3 / 漫游 / 形象网格）额外 seed
 *    localStorage `paopao-ai-pet-voice-v1:<userId>` = enabled:false / clickAction:"card"，
 *    保证单击行为不变、旧 148 条继续确定性通过；语音页面故意不 seed（默认语音开）。
 *  - 浏览器 stub（addInitScript，先于 app 脚本）：
 *      · speechSynthesis + SpeechSynthesisUtterance（Tingting/Xiaoxiao/Meijia/Rocko/Reed/Google 普通话/Aaron），
 *        speak 记录到 window.__spoken 并触发 onstart/onend，cancel 计数；
 *      · navigator.mediaDevices.getUserMedia：WebAudio 振荡器 + MediaStreamDestination 生成
 *        真实 MediaStream（MediaRecorder 可录），mode="deny" 时抛 NotAllowedError；
 *      · page.route 拦截 /api/asr/transcribe 按队列返回固定文本；可选重写 /api/bootstrap
 *        的 features.asr.enabled（true/false）验证降级。
 *  - 断言：单击 → 语音面板 + 问候 + listening；停止 → transcribing → 「现在几点」→ 时间卡 +
 *    朗读含「现在」→ result；命令批量 谁找我 / 帮我回复 / 没听懂 / 睡吧；音色列表 + 试听
 *    voiceURI 变化 + rate/pitch 持久化 + reload 保留 + 默认 Tingting；关闭语音后单击回卡片；
 *    ASR 关闭 / 无 TTS / 麦克风拒绝降级；语音期间漫游暂停、关闭恢复；手机不出现语音面板。
 *  - 截图：voice-panel-listening / voice-panel-result / voice-unknown / voice-settings /
 *    voice-disabled-card / voice-degraded-asr / voice-degraded-no-tts / voice-mic-denied /
 *    voice-roam-paused / voice-mobile。
 *
 * v4（2026-11-12 第四轮需求，spec §十六）：助手性别可切换 + 男版形象
 *  - 旧 214 条不变：既有 seed 补 `gender:"female"`（产品默认也是 female），旧断言语义不动。
 *  - 断言：默认 `.pet-mascot[data-gender=female]`；设置卡 `ai-pet-gender` / 女生·男生
 *    （`ai-pet-gender-female|male`，aria-pressed）；切男生 → data-gender=male +
 *    `.pet-mascot--male` + SVG 结构差异；卡片/面板形象同步；宠物与语音两份 localStorage
 *    都写 gender；reload 保持 male；可切回 female；切回后卡片/金币入口不回归。
 *  - 声音联动：stub 音色含 Tingting/Meijia 女声 + Rocko/Reed 男声；男版问候/命令回复
 *    `__spoken.voice` ∈ Rocko/Reed；手动选过 Xiaoxiao 后切性别保留 Xiaoxiao；
 *    切回女生自动音色恢复 Tingting。
 *  - 男版 10 表情 / 3 皮肤：DOM 克隆网格（16 副本全部 data-gender=male、无零尺寸/裁切），
 *    截图 gender-male-grid.png；另出 gender-female-vs-male.png 并排对照。
 *  - 男版 + 漫游不回归；手机 390×844 无性别入口、单击仍旧卡片、无横向溢出；
 *    全程 pageerror/console.error = 0。
 *  - 截图：gender-female / gender-male / gender-female-vs-male / gender-settings /
 *    gender-male-voice / gender-male-grid / gender-mobile。
 *
 * v5（2026-11-12 第七轮需求，spec §十九）：推翻 v1–v4，形象从零重做「蓝调校园」
 *  - 视觉 identity：深海蓝分层大波浪 + 高髻 + 碎刘海 + 长卷侧发；奶油白有领短袖衬衫；
 *    蓝/黄多层蝴蝶结；灰蓝百褶裙（女）/ 灰蓝长裤（男）；白短袜 + 深色乐福鞋；
 *    happy 单眼 wink + 小虎牙 + 爱心气泡 companion（旧鲸伙伴/星发夹/光环已删除）。
 *  - 功能契约不变：data-expression / data-skin / data-gender / data-facing / data-gliding、
 *    10 表情 / 3 皮肤 / 滑翔 / 口型 / 减少动效 / 尺寸契约、点击/语音/性别/漫游/卡片/降级/持久化；
 *    旧 303 条中的功能断言保持，旧 v3/v4 视觉专用断言已被本节 v5 断言替换。
 *  - 断言：发/髻/刘海/长卷、领子/衬衫、蓝黄多层蝴蝶结（颜色）、百褶裙/长裤、白袜/深色乐福鞋、
 *    头/颈/躯干连接（无悬空头）、约 3 头身、happy wink/虎牙/爱心气泡（显隐、不超盒、不挡眼嘴）、
 *    56/96/120/340 无零尺寸、16 副本网格（10 表情 / 3 皮肤计算样式不同 / 无裁切）、
 *    深色可见、reducedMotion 无无限动画、实际快捷卡/语音面板形象。
 *  - 截图：v5-female-showcase、v5-male-showcase、v5-female-grid、v5-male-grid、v5-dark-grid、
 *    v5-happy-wink、v5-card-female-verify、v5-card-male-verify、
 *    v5-voice-panel-female-verify、v5-voice-panel-male-verify、v5-reduced
 *    （Lead 的 v5-inapp-* 真机截图与旧 v2/v3 参考物保留不覆盖）。
 *
 * v5.1（2026-11-12 第八轮）：眼睛人性化修正（只改视觉，旧 312 条功能/视觉断言不变）
 *  - 断言：杏仁眼宽高比、虹膜相对眼白缩小、上睫毛变细（≤2.4）、无整圈黑下眼环（sclera 柔影）、
 *    每眼 1 大 shine + 1 小 spark + 下部暖反光、眼睑褶 + 下眼睑暖线 + 卧蚕节点、
 *    wink 自然闭眼弧（细睫毛 + 下眼睑淡线、闭眼内无眼白/虹膜）、curious 看侧、96/56px 识别。
 *  - 注意：眼睛节点有多套表情状态组（祖先 display:none 隐藏），可见性必须按祖先过滤。
 *  - 截图：v5e-female-eyes、v5e-male-eyes、v5e-small-eyes（340 女/男 睁眼 / wink / 看侧 + 96/56）。
 *
 * 测试环境（独立临时库，别打线上 8787/8788）：
 *   export PATH="/Users/zhangbixiademacbook/.dsh/dsh-runtimes/dsh-next-primary-runtime/dependencies/node/bin:$PATH"
 *   BUILD_OUT=dsh-scratchpad/pet-verify-dist node scripts/build.mjs
 *   STATIC_DIR="$PWD/dsh-scratchpad/pet-verify-dist" PORT=8824 \
 *     DB_PATH="$PWD/.data/ai-pet-e2e.db" node server/src/index.ts
 *   PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" \
 *     BASE_URL=http://127.0.0.1:8824 node scripts/test-ai-pet.mjs
 *
 * v2（形象升级 + 自由漫游）建议用独立端口 / 临时库，避免污染主回归库：
 *   BUILD_OUT=dsh-scratchpad/pet-verify-dist node scripts/build.mjs
 *   rm -f .data/ai-pet-e2e-v2.db*
 *   STATIC_DIR="$PWD/dsh-scratchpad/pet-verify-dist" PORT=8828 \
 *     DB_PATH="$PWD/.data/ai-pet-e2e-v2.db" node server/src/index.ts
 *   PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" \
 *     BASE_URL=http://127.0.0.1:8828 node scripts/test-ai-pet.mjs
 *
 * 演示种子：13800000001 林一（u_lin）、13800000002 苏晚（u_su，单聊 c_lin_su）、
 * 13800000003 陈默（u_chen，单聊 c_chen_lin）。验证码 123456。
 * 局部调试：`PET_TEST_ONLY="v2-"` 只跑标题命中的 section（默认空 = 全跑）。
 * 测试只写 shots/ai-pet/**；不改任何应用源码。
 */
import { access, mkdir, readFile } from "node:fs/promises";
import { chromium } from "playwright";

const BASE = (process.env.BASE_URL ?? process.env.BASE ?? "http://127.0.0.1:8824").replace(
  /\/$/,
  "",
);
const SHOTS_DIR = "shots/ai-pet";
const DEMO_CODE = "123456";
const ME_PHONE = "13800000001"; // 林一（主账号）
const PEER_PHONE = "13800000002"; // 苏晚（第二个账号，用于造未读）
const PET_STORAGE_PREFIX = "paopao-ai-pet-v1:";

/** stub 里的候选文案：和 AI 接口返回严格一致，供输入框 / 聊天记录断言使用。 */
const COMPOSE_CANDIDATES = [
  { tone: "温柔", text: "好呀，晚上一起吃饭吧。" },
  { tone: "简洁", text: "行，几点？" },
  { tone: "俏皮", text: "吃饭可以，你请客～" },
];
const FIRST_CANDIDATE_TEXT = COMPOSE_CANDIDATES[0].text;
const AI_STATUS_STUB = {
  available: true,
  sharedAvailable: true,
  provider: "shared",
  own: { configured: false, baseUrl: null, model: null, keyHint: null, updatedAt: null },
};

const checks = [];
const failures = [];
const notes = [];
const errors = [];
const screenshots = [];

// ---------------------------------------------------------------------------
// 通用小工具
// ---------------------------------------------------------------------------

function check(condition, name, detail) {
  if (condition) {
    checks.push(name);
    console.log(`  ✔ ${name}`);
  } else {
    const message = detail ? `${name}（${detail}）` : name;
    failures.push(message);
    console.log(`  ✘ ${message}`);
  }
}

function note(text) {
  notes.push(text);
  console.log(`  · ${text}`);
}

function isBenignConsoleError(message) {
  const text = message.text();
  const url = message.location?.()?.url ?? "";
  return /favicon/i.test(text) || /favicon/i.test(url);
}

function trackPage(page, label) {
  page.on("pageerror", (error) => {
    errors.push(`[${label}] pageerror: ${error.message}`);
  });
  page.on("console", (message) => {
    if (message.type() !== "error" || isBenignConsoleError(message)) return;
    errors.push(`[${label}] console: ${message.text()}`);
  });
}

async function snap(page, name) {
  const file = `${SHOTS_DIR}/${name}`;
  await page.screenshot({ path: file });
  screenshots.push(file);
  console.log(`  📸 ${file}`);
}

/** `PET_TEST_ONLY="v2-"` 时只跑标题命中的 section，便于局部调试/冒烟（默认全跑）。 */
const SECTION_FILTER = (process.env.PET_TEST_ONLY ?? "")
  .split(",")
  .map((item) => item.trim())
  .filter(Boolean);

async function section(title, fn) {
  if (SECTION_FILTER.length > 0 && !SECTION_FILTER.some((token) => title.includes(token))) {
    console.log(`\n${title}\n  · 跳过（PET_TEST_ONLY=${process.env.PET_TEST_ONLY}）`);
    return;
  }
  console.log(`\n${title}`);
  try {
    await fn();
  } catch (error) {
    const message = `${title} 执行异常：${error instanceof Error ? error.message : String(error)}`;
    failures.push(message);
    console.log(`  ✘ ${message}`);
  }
}

// ---------------------------------------------------------------------------
// 服务端 API（造数据 / 登录 token）
// ---------------------------------------------------------------------------

async function apiRaw(pathname, { method = "GET", token, body } = {}) {
  const headers = {};
  if (token) headers.authorization = `Bearer ${token}`;
  if (body !== undefined) headers["content-type"] = "application/json";
  const response = await fetch(`${BASE}${pathname}`, {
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
    body: { phone, code: DEMO_CODE },
  });
  if (status !== 200 || !data?.token) {
    throw new Error(`登录 ${phone} 失败：${status} ${JSON.stringify(data)}`);
  }
  return data; // { token, user }
}

async function apiJson(pathname, { method = "GET", token, body } = {}) {
  const { status, data } = await apiRaw(pathname, { method, token, body });
  if (status < 200 || status >= 300) {
    throw new Error(`${method} ${pathname} → ${status} ${JSON.stringify(data)}`);
  }
  return data;
}

async function apiSendText(token, conversationId, content) {
  return apiJson(`/api/conversations/${conversationId}/messages`, {
    method: "POST",
    token,
    body: {
      content,
      clientMsgId: `ai-pet-e2e-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    },
  });
}

// ---------------------------------------------------------------------------
// 页面打开 / AI stub
// ---------------------------------------------------------------------------

/**
 * 把 AI 相关接口固定成可重复结果：不依赖真实密钥，也不消耗真实额度。
 * status 一律 available，compose 一律返回 3 条固定候选。
 */
function installAiStubs(page) {
  const stubs = { statusCalls: 0, composeCalls: 0, composeBodies: [] };
  page.route("**/api/ai/status", async (route) => {
    stubs.statusCalls += 1;
    try {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(AI_STATUS_STUB),
      });
    } catch {
      // 页面关闭时在途请求会被取消，忽略即可，不能让未处理的 rejection 打断回归。
    }
  });
  page.route("**/api/ai/compose", async (route) => {
    stubs.composeCalls += 1;
    try {
      stubs.composeBodies.push(route.request().postDataJSON());
    } catch {
      stubs.composeBodies.push(route.request().postData());
    }
    try {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          mode: "reply",
          contextCount: 2,
          candidates: COMPOSE_CANDIDATES,
        }),
      });
    } catch {
      // 同上：页面关闭导致的取消不影响结果。
    }
  });
  page.aiPetStubs = stubs;
  return stubs;
}

async function openApp(
  browser,
  {
    token,
    userId = null,
    petState = null,
    voiceState = null,
    voiceStubs = null,
    bootstrapAsr = null,
    label = "page",
    viewport = { width: 1440, height: 900 },
    deviceScaleFactor = 2,
    appearance = "light",
    isMobile = false,
    hasTouch = false,
    reducedMotion = null,
  } = {},
) {
  const page = await browser.newPage({ viewport, deviceScaleFactor, isMobile, hasTouch });
  trackPage(page, label);
  // 主回归 context 用 seed 的宠物本地状态（roam:false / 语音关闭）保证旧断言可复现；
  // 漫游 / 语音验收页面按需故意不 seed（缺省 → 桌面默认开启）。
  await page.addInitScript(
    ({ token, appearance, userId, petState, voiceState }) => {
      try {
        localStorage.setItem("paopao_token", token);
        localStorage.setItem("paopao-appearance", appearance);
        // 只在「首次导航」seed：addInitScript 每次导航（含 reload）都会执行，
        // 若无条件覆盖，会把宠物自己刚持久化的拖动位置/隐藏状态/语音设置冲掉。
        if (
          userId &&
          petState &&
          localStorage.getItem(`paopao-ai-pet-v1:${userId}`) === null
        ) {
          localStorage.setItem(`paopao-ai-pet-v1:${userId}`, JSON.stringify(petState));
        }
        if (
          userId &&
          voiceState &&
          localStorage.getItem(`paopao-ai-pet-voice-v1:${userId}`) === null
        ) {
          localStorage.setItem(
            `paopao-ai-pet-voice-v1:${userId}`,
            JSON.stringify(voiceState),
          );
        }
      } catch {
        /* 隐私模式等存储不可用时忽略 */
      }
    },
    { token, appearance, userId, petState, voiceState },
  );
  let voiceHandle = null;
  if (voiceStubs) {
    voiceHandle = createVoiceStubHandle(voiceStubs);
    await installVoiceBrowserStubs(page, voiceStubs);
  }
  if (reducedMotion) await page.emulateMedia({ reducedMotion });
  installAiStubs(page);
  if (voiceHandle) {
    installVoiceRoutes(page, voiceHandle, { ...voiceStubs, bootstrapAsr });
    page.voiceStubs = voiceHandle;
  }
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  try {
    await page.waitForSelector(".app-shell", { timeout: 20000 });
  } catch (error) {
    // headless 偶发一次 boot 超时：抓 DOM 快照 + reload 重试一次；仍失败才抛（带诊断）。
    const snapshot = await page
      .evaluate(() => ({
        title: document.title,
        bodyText: (document.body?.innerText ?? "").replace(/\s+/g, " ").slice(0, 240),
        hasRoot: Boolean(document.getElementById("root")),
        rootChildren: document.getElementById("root")?.childElementCount ?? 0,
        hasToken: (() => {
          try {
            return Boolean(localStorage.getItem("paopao_token"));
          } catch {
            return null;
          }
        })(),
      }))
      .catch(() => null);
    await page.reload({ waitUntil: "domcontentloaded" }).catch(() => undefined);
    await page
      .waitForSelector(".app-shell", { timeout: 20000 })
      .catch(() => {
        throw new Error(
          `应用外壳未渲染（boot 失败）：${JSON.stringify(snapshot)} / 原始错误：${error.message}`,
        );
      });
  }
  await page.waitForSelector('[data-testid="ai-pet"]', { timeout: 20000 });
  await page.waitForTimeout(800);
  return page;
}

/** 主回归（旧 148 条）seed：关闭漫游、默认位置，保持位置类断言确定性。 */
function seedPetStateRoamOff() {
  return {
    v: 1,
    hidden: false,
    size: "m",
    skin: "bubble",
    quietUntil: 0,
    chatter: true,
    roam: false,
    pos: null,
    gender: "female",
  };
}

/** 主回归 seed：语音关闭 + 单击走快捷卡，保证旧 148 条的单击行为不变。 */
function seedPetVoiceStateOff() {
  return {
    v: 1,
    enabled: false,
    autoListen: false,
    clickAction: "card",
    voiceURI: null,
    rate: 1,
    pitch: 1,
    announce: false,
    gender: "female",
  };
}

/** 语音 stub 的 Node 侧句柄（ASR 文本队列、调用计数、延迟、麦克风模式）。 */
function createVoiceStubHandle(options = {}) {
  return {
    asrQueue: [],
    lastAsrText: "现在几点",
    asrCalls: 0,
    asrDelayMs: options.asrDelayMs ?? 350,
    tts: options.tts !== false,
    mic: options.mic ?? true, // true | false | "deny"
  };
}

/** TTS stub：在 app 脚本前替换 speechSynthesis / SpeechSynthesisUtterance。 */
function voiceTtsStubInit() {
  const voices = [
    { voiceURI: "Tingting", name: "Tingting", lang: "zh-CN", localService: true, default: true },
    { voiceURI: "Xiaoxiao", name: "Xiaoxiao", lang: "zh-CN", localService: true, default: false },
    { voiceURI: "Meijia", name: "Meijia", lang: "zh-CN", localService: true, default: false },
    { voiceURI: "Rocko", name: "Rocko", lang: "zh-CN", localService: true, default: false },
    { voiceURI: "Reed", name: "Reed", lang: "zh-CN", localService: true, default: false },
    { voiceURI: "Google 普通话", name: "Google 普通话", lang: "zh-CN", localService: false, default: false },
    { voiceURI: "Aaron", name: "Aaron", lang: "en-US", localService: true, default: false },
  ];
  window.__spoken = [];
  window.__speechCancelCount = 0;
  window.__voiceList = voices;
  class StubUtterance {
    constructor(text) {
      this.text = text ?? "";
      this.voice = null;
      this.lang = "";
      this.rate = 1;
      this.pitch = 1;
      this.volume = 1;
      this.onstart = null;
      this.onend = null;
      this.onerror = null;
      this.onboundary = null;
    }
  }
  try {
    window.SpeechSynthesisUtterance = StubUtterance;
  } catch {
    try {
      Object.defineProperty(window, "SpeechSynthesisUtterance", {
        configurable: true,
        get: () => StubUtterance,
      });
    } catch {
      /* ignore */
    }
  }
  const listeners = new Map();
  const synth = {
    speaking: false,
    pending: false,
    paused: false,
    getVoices: () => voices.map((voice) => ({ ...voice })),
    speak(utterance) {
      const item = {
        text: String(utterance?.text ?? ""),
        voice: utterance?.voice?.voiceURI ?? null,
        voiceName: utterance?.voice?.name ?? null,
        voiceLang: utterance?.voice?.lang ?? utterance?.lang ?? "",
        rate: utterance?.rate ?? 1,
        pitch: utterance?.pitch ?? 1,
        at: Date.now(),
      };
      window.__spoken.push(item);
      synth.speaking = true;
      try {
        utterance?.onstart?.(new Event("start"));
      } catch {
        /* stub */
      }
      window.setTimeout(() => {
        synth.speaking = false;
        try {
          utterance?.onend?.(new Event("end"));
        } catch {
          /* stub */
        }
      }, 40);
    },
    cancel() {
      window.__speechCancelCount += 1;
      synth.speaking = false;
    },
    pause() {},
    resume() {},
    addEventListener(type, callback) {
      const list = listeners.get(type) ?? [];
      list.push(callback);
      listeners.set(type, list);
    },
    removeEventListener(type, callback) {
      const list = listeners.get(type) ?? [];
      listeners.set(
        type,
        list.filter((item) => item !== callback),
      );
    },
    dispatchEvent() {
      return false;
    },
  };
  let synthInstalled = false;
  try {
    Object.defineProperty(window, "speechSynthesis", {
      configurable: true,
      get: () => synth,
    });
    synthInstalled = Boolean(window.speechSynthesis);
  } catch {
    synthInstalled = false;
  }
  if (!synthInstalled) {
    try {
      window.speechSynthesis = synth;
    } catch {
      /* ignore */
    }
  }
  window.setTimeout(() => {
    for (const callback of listeners.get("voiceschanged") ?? []) {
      try {
        callback();
      } catch {
        /* stub */
      }
    }
  }, 0);
}

/** 无 TTS 降级场景：把 speechSynthesis / SpeechSynthesisUtterance 抹掉。 */
function voiceNoTtsStubInit() {
  try {
    Object.defineProperty(window, "speechSynthesis", {
      configurable: true,
      get: () => undefined,
    });
  } catch {
    /* ignore */
  }
  try {
    Object.defineProperty(window, "SpeechSynthesisUtterance", {
      configurable: true,
      get: () => undefined,
    });
  } catch {
    /* ignore */
  }
}

/**
 * 麦克风 stub：用 WebAudio 造真实 MediaStream（MediaRecorder 可录到静音音轨）；
 * 没有 WebAudio 时退回最小 fake stream。mode="deny" 模拟用户拒绝授权。
 */
function voiceMicStubInit({ mode }) {
  const makeFakeStream = () => {
    const track = {
      kind: "audio",
      enabled: true,
      readyState: "live",
      muted: false,
      stop() {},
      addEventListener() {},
      removeEventListener() {},
    };
    const stream = {
      id: "stub-mic-stream",
      active: true,
      getTracks: () => [track],
      getAudioTracks: () => [track],
      getVideoTracks: () => [],
      addTrack() {},
      removeTrack() {},
      addEventListener() {},
      removeEventListener() {},
    };
    return stream;
  };
  const getUserMedia = async () => {
    window.__getUserMediaCalls = (window.__getUserMediaCalls ?? 0) + 1;
    if (mode === "deny") {
      throw new DOMException("Permission denied", "NotAllowedError");
    }
    const AudioCtor = window.AudioContext ?? window.webkitAudioContext;
    if (AudioCtor) {
      try {
        const ctx = new AudioCtor();
        const oscillator = ctx.createOscillator();
        const gain = ctx.createGain();
        const destination = ctx.createMediaStreamDestination();
        gain.gain.value = 0.05;
        oscillator.type = "sine";
        oscillator.frequency.value = 220;
        oscillator.connect(gain);
        gain.connect(destination);
        oscillator.start();
        if (ctx.state === "suspended") {
          try {
            await ctx.resume();
          } catch {
            /* 自动播放策略可能拒绝；MediaRecorder 仍能录到静音音轨 */
          }
        }
        window.__testAudioContext = ctx;
        window.__testOscillator = oscillator;
        return destination.stream;
      } catch (error) {
        window.__micStubError = String(error?.message ?? error);
      }
    }
    return makeFakeStream();
  };
  const mediaDevices = navigator.mediaDevices ?? {};
  mediaDevices.getUserMedia = getUserMedia;
  if (!mediaDevices.enumerateDevices) {
    mediaDevices.enumerateDevices = async () => [
      { kind: "audioinput", deviceId: "stub-mic", groupId: "stub", label: "Stub Microphone" },
    ];
  }
  // 非安全上下文（about:blank / http 非 localhost）里 navigator.mediaDevices 可能不存在，
  // 直接 defineProperty 在实例上不一定成功；逐级兜底到 Navigator.prototype。
  let installed = false;
  try {
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      get: () => mediaDevices,
    });
    installed = Boolean(navigator.mediaDevices);
  } catch {
    installed = false;
  }
  if (!installed) {
    try {
      Object.defineProperty(
        Object.getPrototypeOf(navigator) ?? Navigator.prototype,
        "mediaDevices",
        { configurable: true, get: () => mediaDevices },
      );
      installed = Boolean(navigator.mediaDevices);
    } catch {
      installed = false;
    }
  }
  if (!installed) {
    try {
      navigator.mediaDevices = mediaDevices;
    } catch {
      /* ignore */
    }
  }
  if (!navigator.getUserMedia) {
    navigator.getUserMedia = (_constraints, success) => {
      getUserMedia()
        .then((stream) => success?.(stream))
        .catch(() => undefined);
    };
  }
}

async function installVoiceBrowserStubs(page, options = {}) {
  if (options.tts !== false) {
    await page.addInitScript(voiceTtsStubInit);
  } else {
    await page.addInitScript(voiceNoTtsStubInit);
  }
  if (options.mic !== false) {
    await page.addInitScript(voiceMicStubInit, { mode: options.mic === "deny" ? "deny" : "allow" });
  }
}

function installVoiceRoutes(page, handle, options = {}) {
  page.route(/\/api\/asr\/transcribe(\?|$)/, async (route) => {
    handle.asrCalls += 1;
    const text = handle.asrQueue.length > 0 ? handle.asrQueue.shift() : handle.lastAsrText;
    handle.lastAsrText = text;
    try {
      await new Promise((resolve) => setTimeout(resolve, handle.asrDelayMs));
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ text, lang: "zh-CN", engine: "stub", durationMs: 1200 }),
      });
    } catch {
      /* 页面关闭导致请求取消：忽略 */
    }
  });
  if (options.bootstrapAsr === true || options.bootstrapAsr === false) {
    page.route(/\/api\/bootstrap(\?|$)/, async (route) => {
      try {
        const response = await route.fetch();
        const body = await response.text();
        let data;
        try {
          data = JSON.parse(body);
        } catch {
          await route.fulfill({ response });
          return;
        }
        data.features = data.features ?? {};
        data.features.asr = {
          ...(data.features.asr ?? {}),
          enabled: Boolean(options.bootstrapAsr),
        };
        await route.fulfill({
          response,
          body: JSON.stringify(data),
          headers: { ...response.headers(), "content-type": "application/json" },
        });
      } catch {
        try {
          await route.continue();
        } catch {
          /* ignore */
        }
      }
    });
  }
}

// ---------------------------------------------------------------------------
// 宠物 DOM 小工具
// ---------------------------------------------------------------------------

const PET = '[data-testid="ai-pet"]';
const CARD = '[data-testid="ai-pet-card"]';
const MENU = '[data-testid="ai-pet-menu"]';
const CLOCK = '[data-testid="ai-pet-clock"]';
const BADGE = '[data-testid="ai-pet-badge"]';
const NOTIFICATION = '[data-testid="ai-pet-notification"]';
const RESTORE = '[data-testid="ai-pet-restore"]';
const REPLY_CANDIDATE = '[data-testid="ai-pet-reply-candidate"]';
const REPLY_SEND = '[data-testid="ai-pet-reply-send"]';

async function petRect(page) {
  return page.evaluate((selector) => {
    const node = document.querySelector(selector);
    if (!node) return null;
    const box = node.getBoundingClientRect();
    if (box.width === 0 && box.height === 0) return null;
    return {
      x: Math.round(box.x * 100) / 100,
      y: Math.round(box.y * 100) / 100,
      width: Math.round(box.width * 100) / 100,
      height: Math.round(box.height * 100) / 100,
      right: Math.round(box.right * 100) / 100,
      bottom: Math.round(box.bottom * 100) / 100,
    };
  }, PET);
}

async function isPetVisible(page) {
  const node = page.locator(PET).first();
  if ((await node.count()) === 0) return false;
  return node.isVisible().catch(() => false);
}

async function isVisible(page, selector) {
  const node = page.locator(selector).first();
  if ((await node.count()) === 0) return false;
  return node.isVisible().catch(() => false);
}

/** 通知气泡是否真的可见（display / visibility / opacity / 尺寸四重判断）。 */
async function noticeState(page) {
  return page.evaluate((selector) => {
    const node = document.querySelector(selector);
    if (!node) return { count: 0, visible: false, text: "" };
    const style = getComputedStyle(node);
    const box = node.getBoundingClientRect();
    const visible =
      style.display !== "none" &&
      style.visibility !== "hidden" &&
      Number.parseFloat(style.opacity || "1") > 0.05 &&
      box.width > 0 &&
      box.height > 0;
    return {
      count: document.querySelectorAll(selector).length,
      visible,
      text: (node.textContent ?? "").trim(),
    };
  }, NOTIFICATION);
}

/** 说话气泡 / hover 提示会干扰 elementFromPoint，等它退场（最多 8s）。 */
async function waitPetSpeechGone(page) {
  await page
    .waitForFunction(
      () => !document.querySelector(".ai-pet-say") && !document.querySelector(".ai-pet-hint"),
      null,
      { timeout: 8000 },
    )
    .catch(() => undefined);
}

/**
 * R1 回归用：量一组按钮「存在 / 完整可见 / 中心点命中自己 / 是否被通知气泡矩形覆盖」。
 * 卡片与菜单共用，rootSelector 限定在卡片或菜单内部查。
 */
async function measureCoverage(page, rootSelector, noticeSelector, selectors) {
  return page.evaluate(
    ({ rootSelector, noticeSelector, selectors }) => {
      const root = document.querySelector(rootSelector);
      const notice = document.querySelector(noticeSelector);
      let noticeVisible = false;
      let noticeRect = null;
      if (notice) {
        const style = getComputedStyle(notice);
        const box = notice.getBoundingClientRect();
        noticeVisible =
          style.display !== "none" &&
          style.visibility !== "hidden" &&
          Number.parseFloat(style.opacity || "1") > 0.05 &&
          box.width > 0 &&
          box.height > 0;
        if (noticeVisible) {
          noticeRect = { left: box.left, right: box.right, top: box.top, bottom: box.bottom };
        }
      }
      const intersects = (a, b) =>
        a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
      const results = selectors.map((selector) => {
        const node = root?.querySelector(selector);
        if (!node) return { selector, exists: false };
        const box = node.getBoundingClientRect();
        const visible = box.width > 0 && box.height > 0;
        const hit = document.elementFromPoint(
          box.left + box.width / 2,
          box.top + box.height / 2,
        );
        const hitInside = Boolean(hit && (hit === node || node.contains(hit)));
        const covered = Boolean(
          noticeRect &&
            intersects(noticeRect, {
              left: box.left,
              right: box.right,
              top: box.top,
              bottom: box.bottom,
            }),
        );
        return { selector, exists: true, visible, hitInside, covered };
      });
      return { noticeVisible, results };
    },
    { rootSelector, noticeSelector, selectors },
  );
}

/** R1 回归用：动作菜单里所有菜单项是否可见、可命中、是否被通知气泡覆盖。 */
async function measureMenuItems(page) {
  return page.evaluate((noticeSelector) => {
    const notice = document.querySelector(noticeSelector);
    let noticeVisible = false;
    let noticeRect = null;
    if (notice) {
      const style = getComputedStyle(notice);
      const box = notice.getBoundingClientRect();
      noticeVisible =
        style.display !== "none" &&
        style.visibility !== "hidden" &&
        Number.parseFloat(style.opacity || "1") > 0.05 &&
        box.width > 0 &&
        box.height > 0;
      if (noticeVisible) {
        noticeRect = { left: box.left, right: box.right, top: box.top, bottom: box.bottom };
      }
    }
    const intersects = (a, b) =>
      a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
    const results = Array.from(
      document.querySelectorAll('[data-testid="ai-pet-menu"] .ai-pet-menu-item'),
    ).map((node) => {
      const box = node.getBoundingClientRect();
      const visible = box.width > 0 && box.height > 0;
      const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      const label =
        node.querySelector(".ai-pet-menu-label")?.textContent?.trim() ?? node.textContent.trim();
      return {
        label,
        disabled: node.disabled === true,
        visible,
        hitInside: Boolean(hit && (hit === node || node.contains(hit))),
        covered: Boolean(
          noticeRect &&
            intersects(noticeRect, {
              left: box.left,
              right: box.right,
              top: box.top,
              bottom: box.bottom,
            }),
        ),
      };
    });
    return { noticeVisible, results };
  }, NOTIFICATION);
}

/** 关掉可能开着的快捷卡 / 菜单，保证后续「点宠物 / 右键宠物」从干净状态开始。 */
async function closePetPanels(page) {
  for (let index = 0; index < 3; index += 1) {
    const anyOpen = (await isVisible(page, CARD)) || (await isVisible(page, MENU));
    if (!anyOpen) return;
    await page.keyboard.press("Escape");
    await page.waitForTimeout(180);
  }
  if ((await isVisible(page, CARD)) || (await isVisible(page, MENU))) {
    const viewport = await page.evaluate(() => ({ w: innerWidth, h: innerHeight }));
    await page.mouse.click(Math.round(viewport.w * 0.7), Math.round(viewport.h * 0.4));
    await page.waitForTimeout(200);
  }
}

/** 在 scope 内按文字点按钮；菜单项往往带 emoji，用 hasText 容错。 */
async function clickText(scope, text, timeout = 6000) {
  const button = scope.locator("button", { hasText: text }).first();
  if ((await button.count()) > 0) {
    await button.click({ timeout });
    return;
  }
  const fallback = scope.getByText(text, { exact: false }).first();
  if ((await fallback.count()) > 0) {
    await fallback.click({ timeout });
    return;
  }
  throw new Error(`找不到可点的「${text}」`);
}

async function clickPet(page) {
  await page.locator(PET).first().click({ timeout: 6000 });
}

/** 卡片场景专用：清掉可能残留的展示层/浮层，用鼠标点击宠物并轮询卡片；最多重试 3 次。 */
async function openCardWithRetry(page, attempts = 3) {
  for (let index = 0; index < attempts; index += 1) {
    await page.evaluate(() => {
      document.getElementById("pet-v3-showcase")?.remove();
      document.getElementById("pet-v3-zoom")?.remove();
    });
    await closeAllPetPanels(page);
    const rect = await petRect(page);
    if (!rect) {
      await page.waitForTimeout(300);
      continue;
    }
    await page.mouse.click(rect.x + rect.width / 2, rect.y + rect.height / 2);
    const shown = await page
      .waitForSelector(CARD, { state: "visible", timeout: 3000 })
      .then(() => true)
      .catch(() => false);
    if (shown) return true;
    await page.waitForTimeout(350);
  }
  return false;
}

async function rightClickPet(page) {
  await page.locator(PET).first().click({ button: "right", timeout: 6000 });
}

async function openPetMenu(page) {
  await closePetPanels(page);
  await rightClickPet(page);
  await page.waitForSelector(MENU, { state: "visible", timeout: 6000 });
}

async function dragPetTo(page, targetX, targetY) {
  const box = await petRect(page);
  if (!box) throw new Error("宠物不可见，无法拖动");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(targetX, targetY, { steps: 14 });
  await page.mouse.up();
  await page.waitForTimeout(520);
}

async function readStoredPet(page, storageKey) {
  const raw = await page.evaluate((key) => {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  }, storageKey);
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return { parseError: raw };
  }
}

/** 读时间卡文本 + 浏览器本机时间（同一帧内取，避免跨分钟误差）。 */
async function readClock(page) {
  return page.evaluate((selector) => {
    const node = document.querySelector(selector);
    if (!node) return null;
    const text = (node.textContent ?? "").trim();
    const now = new Date();
    return { text, nowMinutes: now.getHours() * 60 + now.getMinutes() };
  }, CLOCK);
}

/** 时间文本与本机时间的分钟差（跨 0 点取最短距离）；文本非法返回 null。 */
function clockDelta(clock) {
  if (!clock || !/^\d{2}:\d{2}$/.test(clock.text)) return null;
  const [hours, minutes] = clock.text.split(":").map(Number);
  if (hours > 23 || minutes > 59) return null;
  const position = hours * 60 + minutes;
  const delta = Math.abs(position - clock.nowMinutes);
  return Math.min(delta, 1440 - delta);
}

function rectMoved(before, after) {
  if (!before || !after) return Infinity;
  return Math.abs(before.x - after.x) + Math.abs(before.y - after.y);
}

// ---------------------------------------------------------------------------
// v2 漫游 / 形象升级辅助（AI_PET_SPEC.md §十四）
// ---------------------------------------------------------------------------

/** 漫游位置看 `.ai-pet-anchor`（left/top 由控制器写），角色本体兜底。 */
async function petAnchorRect(page) {
  return page.evaluate(() => {
    const node =
      document.querySelector(".ai-pet-anchor") ?? document.querySelector('[data-testid="ai-pet"]');
    if (!node) return null;
    const box = node.getBoundingClientRect();
    if (box.width === 0 && box.height === 0) return null;
    return {
      x: box.x,
      y: box.y,
      width: box.width,
      height: box.height,
      right: box.right,
      bottom: box.bottom,
    };
  });
}

/** `.ai-pet` 根层与 `.pet-mascot` 的漫游 / 滑翔契约属性（§14.3）。 */
async function aiPetLayerState(page) {
  return page.evaluate(() => {
    const layer = document.querySelector(".ai-pet");
    const mascot = document.querySelector(".pet-mascot");
    return {
      layerFound: Boolean(layer),
      roaming: layer?.getAttribute("data-roaming") ?? null,
      gliding: layer?.getAttribute("data-gliding") ?? null,
      hidden: layer?.getAttribute("data-hidden") ?? null,
      quiet: layer?.getAttribute("data-quiet") ?? null,
      mascotFound: Boolean(mascot),
      facing: mascot?.getAttribute("data-facing") ?? null,
      mascotGliding: mascot?.getAttribute("data-gliding") ?? null,
    };
  });
}

async function appShellRect(page) {
  return page.evaluate(() => {
    const shell = document.querySelector(".app-shell");
    if (!shell) return null;
    const box = shell.getBoundingClientRect();
    return { left: box.left, right: box.right, top: box.top, bottom: box.bottom };
  });
}

/** §14.4-1：在 timeout 内等宠物自己移动 ≥ minDistance，并记录是否一直在 .app-shell 内。 */
async function waitForRoamMovement(page, { timeout = 10000, minDistance = 30, interval = 250 } = {}) {
  const startedAt = Date.now();
  const first = await petAnchorRect(page);
  const shell = await appShellRect(page);
  const samples = [];
  let last = first;
  while (Date.now() - startedAt < timeout) {
    await page.waitForTimeout(interval);
    const current = await petAnchorRect(page);
    if (!current) continue;
    const insideShell = Boolean(
      shell &&
        current.x >= shell.left - 1 &&
        current.y >= shell.top - 1 &&
        current.right <= shell.right + 1 &&
        current.bottom <= shell.bottom + 1,
    );
    samples.push({
      t: Date.now() - startedAt,
      x: Math.round(current.x),
      y: Math.round(current.y),
      insideShell,
    });
    if (first && Math.hypot(current.x - first.x, current.y - first.y) >= minDistance) {
      return {
        moved: true,
        elapsed: Date.now() - startedAt,
        distance: Math.round(Math.hypot(current.x - first.x, current.y - first.y)),
        from: first,
        to: current,
        insideShell: samples.every((sample) => sample.insideShell),
        samples,
      };
    }
    last = current;
  }
  return {
    moved: false,
    elapsed: timeout,
    distance: first && last ? Math.round(Math.hypot(last.x - first.x, last.y - first.y)) : 0,
    from: first,
    to: last,
    insideShell: samples.every((sample) => sample.insideShell),
    samples,
  };
}

/**
 * 先等滑翔 transition 自然停下（最多 settleTimeout），再在 duration 内采样，
 * 断言位置不再变化（容差 tolerance px）。用于 §14.4-3 的暂停验收。
 */
async function waitStable(page, { duration = 3000, tolerance = 2, settleTimeout = 3200, interval = 200 } = {}) {
  const settleStart = Date.now();
  let prev = await petAnchorRect(page);
  let lastMoveAt = Date.now();
  let settled = false;
  while (Date.now() - settleStart < settleTimeout) {
    await page.waitForTimeout(interval);
    const current = await petAnchorRect(page);
    if (!current) continue;
    if (prev && Math.hypot(current.x - prev.x, current.y - prev.y) > tolerance) {
      lastMoveAt = Date.now();
    }
    prev = current;
    if (Date.now() - lastMoveAt >= 500) {
      settled = true;
      break;
    }
  }
  const baseline = await petAnchorRect(page);
  const spanStart = Date.now();
  const samples = [];
  while (Date.now() - spanStart < duration) {
    await page.waitForTimeout(interval);
    const current = await petAnchorRect(page);
    if (current) samples.push(current);
  }
  const maxDrift = samples.reduce(
    (max, item) =>
      Math.max(max, baseline ? Math.hypot(item.x - baseline.x, item.y - baseline.y) : Infinity),
    0,
  );
  return {
    stable: settled && maxDrift <= tolerance,
    settled,
    maxDrift: Math.round(maxDrift * 10) / 10,
    baseline,
    samples: samples.map((sample) => ({ x: Math.round(sample.x), y: Math.round(sample.y) })),
  };
}

/** §14.4-2：连续采样宠物矩形与输入区 / 发送按钮 / 底部快捷栏是否重叠。 */
async function sampleRoamSafety(page, { samples = 20, interval = 350 } = {}) {
  const results = [];
  for (let index = 0; index < samples; index += 1) {
    const snapshot = await page.evaluate(() => {
      const pet = document.querySelector('[data-testid="ai-pet"]');
      const petBox = pet?.getBoundingClientRect();
      const zone = (selector) => {
        const node = document.querySelector(selector);
        if (!node) return null;
        const box = node.getBoundingClientRect();
        if (box.width <= 0 || box.height <= 0) return null;
        return { left: box.left, right: box.right, top: box.top, bottom: box.bottom };
      };
      return {
        pet:
          petBox && petBox.width > 0
            ? { left: petBox.left, right: petBox.right, top: petBox.top, bottom: petBox.bottom }
            : null,
        zones: [
          { name: ".composer-wrap", rect: zone(".composer-wrap") },
          { name: 'button[aria-label="发送"]', rect: zone('button[aria-label="发送"]') },
          { name: ".sidebar-foot", rect: zone(".sidebar-foot") },
        ],
      };
    });
    const intersects = (a, b) =>
      a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
    const overlaps = snapshot.zones
      .filter((zone) => snapshot.pet && zone.rect && intersects(snapshot.pet, zone.rect))
      .map((zone) => zone.name);
    results.push({ pet: snapshot.pet, overlaps });
    await page.waitForTimeout(interval);
  }
  return results;
}

/** 宠物在漫游时也会动：反复把指针移到它当前中心，直到它因悬停停下。 */
async function hoverPet(page) {
  for (let attempt = 0; attempt < 16; attempt += 1) {
    const rect = await petAnchorRect(page);
    if (!rect) return false;
    await page.mouse.move(rect.x + rect.width / 2, rect.y + rect.height / 2);
    await page.waitForTimeout(140);
    const again = await petAnchorRect(page);
    if (again && Math.hypot(again.x - rect.x, again.y - rect.y) <= 2) return true;
  }
  return false;
}

/** 悬停定住后按真实鼠标点击宠物（漫游页面专用）。 */
async function clickRoamingPet(page) {
  const rect = await petAnchorRect(page);
  if (!rect) throw new Error("漫游宠物不可见，无法点击");
  await page.mouse.click(rect.x + rect.width / 2, rect.y + rect.height / 2);
  await page.waitForTimeout(260);
}

async function moveMouseAwayFromPet(page) {
  // 输入区是漫游排除区，宠物不会停在那里，用它当「安全鼠标位」。
  const viewport = await page.evaluate(() => ({ w: innerWidth, h: innerHeight }));
  await page.mouse.move(Math.round(viewport.w / 2), Math.round(viewport.h - 90));
  await page.waitForTimeout(250);
}

async function focusComposer(page) {
  return page.evaluate(() => {
    const textarea = document.querySelector(".composer textarea");
    if (!textarea) return false;
    textarea.focus();
    return document.activeElement === textarea;
  });
}

async function blurActive(page) {
  await page.evaluate(() => document.activeElement?.blur?.());
  await page.waitForTimeout(150);
}

/** 设置卡里点「自由活动」开关；返回找到/点击信息（实现 DOM 未定，做多路兜底）。 */
async function toggleRoamInSettings(page) {
  const result = await page.evaluate(() => {
    const card = document.querySelector('[data-testid="ai-pet-card"]');
    if (!card) return { ok: false, reason: "card not found" };
    const visible = (node) => {
      const box = node.getBoundingClientRect();
      const style = getComputedStyle(node);
      return (
        box.width > 0 &&
        box.height > 0 &&
        style.display !== "none" &&
        style.visibility !== "hidden" &&
        style.pointerEvents !== "none"
      );
    };
    const labelOf = (node) =>
      `${node.getAttribute?.("aria-label") ?? ""} ${node.textContent ?? ""}`.replace(/\s+/g, "");
    const direct = Array.from(
      card.querySelectorAll("button, [role='switch'], [role='checkbox'], input[type='checkbox']"),
    ).filter((node) => visible(node) && labelOf(node).includes("自由活动"));
    for (const node of direct) {
      node.click();
      return { ok: true, mode: "direct", tag: node.tagName, label: labelOf(node).slice(0, 60) };
    }
    const rows = Array.from(
      card.querySelectorAll("[class*='setting-row'], [class*='setting'], label, .ai-pet-setting"),
    );
    for (const row of rows) {
      if (!visible(row) || !labelOf(row).includes("自由活动")) continue;
      const control = Array.from(
        row.querySelectorAll("button, [role='switch'], [role='checkbox'], input"),
      ).find(visible);
      if (control) {
        control.click();
        return { ok: true, mode: "row", tag: control.tagName, label: labelOf(row).slice(0, 60) };
      }
    }
    return {
      ok: false,
      reason: "找不到「自由活动」开关",
      cardText: (card.textContent ?? "").replace(/\s+/g, " ").slice(0, 240),
    };
  });
  await page.waitForTimeout(450);
  return result;
}

/** 动作菜单里点「自由活动 / 停在原地」项；返回菜单项文案，便于判断当前状态。 */
async function toggleRoamInMenu(page) {
  const result = await page.evaluate(() => {
    const menu = document.querySelector('[data-testid="ai-pet-menu"]');
    if (!menu) return { ok: false, reason: "menu not found" };
    const items = Array.from(menu.querySelectorAll("[role='menuitem'], button"));
    for (const item of items) {
      const text = (item.textContent ?? "").replace(/\s+/g, "");
      if (!/自由活动|停在原地/.test(text)) continue;
      if (item.disabled) return { ok: false, reason: "菜单项 disabled", text };
      const label = (item.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 60);
      item.click();
      return { ok: true, text: label };
    }
    return {
      ok: false,
      reason: "菜单里没有「自由活动 / 停在原地」",
      menuText: (menu.textContent ?? "").replace(/\s+/g, " ").slice(0, 260),
    };
  });
  await page.waitForTimeout(450);
  return result;
}

/**
 * §14.4-8：把已渲染的 PetMascot 克隆成静态网格（10 表情 / 3 皮肤 / 3 尺寸）。
 * 只操作 DOM 副本、不改任何源码；用于截图与「无裁切」检查。
 */
async function buildMascotGridOverlay(page) {
  return page.evaluate(() => {
    const source = document.querySelector(".pet-mascot");
    if (!source) return { ok: false, reason: ".pet-mascot 不存在" };
    document.getElementById("pet-verify-grid")?.remove();
    document.getElementById("pet-verify-grid-style")?.remove();
    const style = document.createElement("style");
    style.id = "pet-verify-grid-style";
    style.textContent = "#pet-verify-grid .pet-mascot, #pet-verify-grid .pet-mascot * { animation: none !important; transition: none !important; }";
    document.head.appendChild(style);
    const overlay = document.createElement("div");
    overlay.id = "pet-verify-grid";
    Object.assign(overlay.style, {
      position: "fixed",
      inset: "0",
      zIndex: "9999",
      background: "var(--surface, #ffffff)",
      color: "var(--ink, #111111)",
      padding: "18px 22px 22px",
      overflow: "auto",
      display: "flex",
      flexDirection: "column",
      gap: "14px",
      fontFamily: "var(--font, system-ui, sans-serif)",
      boxSizing: "border-box",
    });
    const addSection = (title) => {
      const heading = document.createElement("h3");
      heading.textContent = title;
      Object.assign(heading.style, { margin: "2px 0 0", fontSize: "13px", fontWeight: "600", opacity: "0.72" });
      overlay.appendChild(heading);
    };
    const addRow = () => {
      const row = document.createElement("div");
      Object.assign(row.style, { display: "flex", alignItems: "flex-end", gap: "12px", flexWrap: "wrap" });
      overlay.appendChild(row);
      return row;
    };
    const addCell = (row, labelText, height = 132) => {
      const cell = document.createElement("div");
      Object.assign(cell.style, {
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "flex-end",
        gap: "4px",
        minWidth: "78px",
      });
      const holder = document.createElement("div");
      Object.assign(holder.style, {
        display: "flex",
        alignItems: "flex-end",
        justifyContent: "center",
        height: `${height}px`,
        width: "78px",
      });
      const label = document.createElement("small");
      label.textContent = labelText;
      Object.assign(label.style, { fontSize: "11px", lineHeight: "1.2", opacity: "0.75", whiteSpace: "nowrap" });
      cell.append(holder, label);
      row.appendChild(cell);
      return holder;
    };
    // 克隆会复制 SVG 里 useId 生成的 id；必须给每个副本重写 id + 引用，
    // 否则 url(#gradient) 会解析到文档里第一个同 id（原角色），皮肤颜色就串了。
    const retargetCloneIds = (root, suffix) => {
      const idMap = new Map();
      const nodesWithId = [];
      if (root.id) nodesWithId.push(root);
      root.querySelectorAll("[id]").forEach((node) => nodesWithId.push(node));
      for (const node of nodesWithId) {
        const oldId = node.id;
        const newId = `${oldId}-${suffix}`;
        idMap.set(oldId, newId);
        node.id = newId;
      }
      if (idMap.size === 0) return;
      // 注意：根节点自己的内联 style 里也有 --pet-fill-*: url(#uid-*)，
      // 必须一起重定向，否则所有副本的渐变都会解析到原角色（皮肤串色）。
      const targets = [root, ...root.querySelectorAll("*")];
      for (const node of targets) {
        for (const attr of [
          "href",
          "xlink:href",
          "fill",
          "stroke",
          "filter",
          "clip-path",
          "mask",
          "style",
        ]) {
          const value = node.getAttribute(attr);
          if (!value || !value.includes("#")) continue;
          let next = value;
          for (const [oldId, newId] of idMap) {
            next = next.split(`#${oldId}`).join(`#${newId}`);
          }
          if (next !== value) node.setAttribute(attr, next);
        }
      }
    };
    let cloneSeq = 0;
    const cloneMascot = (expression, skin, size) => {
      const node = source.cloneNode(true);
      cloneSeq += 1;
      retargetCloneIds(node, `v2g${cloneSeq}`);
      node.setAttribute("data-expression", expression);
      node.setAttribute("data-skin", skin);
      node.removeAttribute("data-facing");
      node.setAttribute("data-gliding", "false");
      node.style.width = `${Math.round(((size * 5) / 6) * 100) / 100}px`;
      node.style.height = `${size}px`;
      return node;
    };
    const expressions = [
      "idle",
      "happy",
      "curious",
      "thinking",
      "sleepy",
      "dizzy",
      "held",
      "notify",
      "talk",
      "shy",
    ];
    const skins = ["bubble", "sakura", "mint"];
    const sizes = [56, 96, 120];
    addSection("10 表情（skin=bubble · 96px）");
    let row = addRow();
    for (const expression of expressions) {
      addCell(row, expression).appendChild(cloneMascot(expression, "bubble", 96));
    }
    addSection("3 皮肤（expression=idle · 96px）");
    row = addRow();
    for (const skin of skins) {
      addCell(row, skin).appendChild(cloneMascot("idle", skin, 96));
    }
    addSection("尺寸 56 / 96 / 120px（idle · bubble）");
    row = addRow();
    for (const size of sizes) {
      addCell(row, `${size}px`).appendChild(cloneMascot("idle", "bubble", size));
    }
    document.body.appendChild(overlay);
    const clones = Array.from(overlay.querySelectorAll(".pet-mascot"));
    // 「无裁切」口径：角色根/SVG 不能是零尺寸，且 SVG 必须完整落在角色盒内
    // （装饰气泡画在 viewBox 内部，不会因此误报；不再用 scrollWidth 判溢出）。
    const zeroSize = clones.filter((node) => {
      const box = node.getBoundingClientRect();
      const svg = node.querySelector("svg");
      const svgBox = svg?.getBoundingClientRect();
      return box.width <= 0 || box.height <= 0 || !svgBox || svgBox.width <= 0 || svgBox.height <= 0;
    }).length;
    const svgOutside = clones.filter((node) => {
      const box = node.getBoundingClientRect();
      const svgBox = node.querySelector("svg")?.getBoundingClientRect();
      if (!svgBox) return true;
      return (
        svgBox.left < box.left - 2 ||
        svgBox.right > box.right + 2 ||
        svgBox.top < box.top - 2 ||
        svgBox.bottom > box.bottom + 2
      );
    }).length;
    const fitsViewport =
      overlay.scrollWidth <= window.innerWidth + 2 &&
      overlay.scrollHeight <= window.innerHeight + 2;
    const svgCount = overlay.querySelectorAll("svg").length;
    const externalImages = overlay.querySelectorAll("image, img").length;
    const genderCounts = { female: 0, male: 0, none: 0 };
    for (const node of clones) {
      const gender = node.getAttribute("data-gender");
      if (gender === "male") genderCounts.male += 1;
      else if (gender === "female") genderCounts.female += 1;
      else genderCounts.none += 1;
    }
    // 10 表情是否都渲染出来（去重后的 data-expression 列表）。
    const expressionsSeen = Array.from(
      new Set(clones.map((node) => node.getAttribute("data-expression") ?? "")),
    ).filter(Boolean);
    // 3 套皮肤是否真的换色：取肌肤行的 3 个克隆，收集子元素 fill/stroke 计算样式签名。
    const skinSignatures = clones.slice(10, 13).map((node) => {
      const styles = [];
      for (const child of [node, ...node.querySelectorAll("*")].slice(0, 160)) {
        const cs = getComputedStyle(child);
        styles.push(`${cs.fill}|${cs.stroke}|${cs.color}|${cs.opacity}`);
      }
      // 服装/头发多走渐变 url，纯 fill 字符串相同；皮肤差异在根节点 CSS 变量里，补进来。
      const skinStyle = getComputedStyle(node);
      const palette = [
        "--pet-hair-dark",
        "--pet-hair-mid",
        "--pet-hair-light",
        "--pet-skirt-1",
        "--pet-skirt-2",
        "--pet-bow-blue-1",
        "--pet-bow-yellow-1",
        "--pet-heart-1",
        "--pet-heart-2",
      ]
        .map((name) => skinStyle.getPropertyValue(name).trim())
        .join(",");
      return `${node.getAttribute("data-skin") ?? "?"}:${palette}:${styles.join(";")}`;
    });
    return {
      ok: true,
      cloneCount: clones.length,
      expressions: 10,
      skins: 3,
      sizes: 3,
      zeroSize,
      svgOutside,
      fitsViewport,
      svgCount,
      externalImages,
      genderCounts,
      maleClones: genderCounts.male,
      femaleClones: genderCounts.female,
      expressionsSeen,
      skinSignatures,
      overlayWidth: overlay.scrollWidth,
      overlayHeight: overlay.scrollHeight,
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
    };
  });
}

async function removeMascotGridOverlay(page) {
  await page.evaluate(() => {
    document.getElementById("pet-verify-grid")?.remove();
    document.getElementById("pet-verify-grid-style")?.remove();
  });
}

// ---------------------------------------------------------------------------
// v3 语音辅助（AI_PET_SPEC.md §十五）
// ---------------------------------------------------------------------------

const VOICE = '[data-testid="ai-pet-voice"]';
const VOICE_MIC = '[data-testid="ai-pet-mic"]';
const VOICE_STOP = '[data-testid="ai-pet-voice-stop"]';
const VOICE_TRANSCRIPT = '[data-testid="ai-pet-voice-transcript"]';
const VOICE_REPLY = '[data-testid="ai-pet-voice-reply"]';
const VOICE_SETTINGS = '[data-testid="ai-pet-voice-settings"]';
const VOICE_ENABLED = '[data-testid="ai-pet-voice-enabled"]';
const VOICE_SELECT = '[data-testid="ai-pet-voice-select"]';
const VOICE_TEST = '[data-testid="ai-pet-voice-test"]';
const VOICE_RATE = '[data-testid="ai-pet-voice-rate"]';
const VOICE_PITCH = '[data-testid="ai-pet-voice-pitch"]';

async function readSpoken(page) {
  return page.evaluate(() => (Array.isArray(window.__spoken) ? window.__spoken.slice() : []));
}

async function waitSpokenMatch(page, pattern, timeout = 8000) {
  const source = pattern instanceof RegExp ? pattern.source : String(pattern);
  return page
    .waitForFunction(
      (regexSource) => {
        const re = new RegExp(regexSource);
        return (window.__spoken ?? []).some((item) => re.test(String(item?.text ?? "")));
      },
      source,
      { timeout },
    )
    .then(() => true)
    .catch(() => false);
}

async function voicePhase(page) {
  return page.evaluate(
    (selector) => document.querySelector(selector)?.getAttribute("data-voice-phase") ?? null,
    VOICE,
  );
}

async function waitVoicePhase(page, phases, timeout = 8000) {
  const wanted = Array.isArray(phases) ? phases : [phases];
  return page
    .waitForFunction(
      ({ selector, list }) => {
        const node = document.querySelector(selector);
        return Boolean(node && list.includes(node.getAttribute("data-voice-phase")));
      },
      { selector: VOICE, list: wanted },
      { timeout },
    )
    .then(() => true)
    .catch(() => false);
}

/** 只在实际处于 listening 时点「停止」，避免把 transcribing/result 的静音按钮误点。 */
async function clickVoiceStop(page) {
  const phase = await voicePhase(page);
  if (phase !== "listening") return false;
  const stop = page.locator(VOICE_STOP).first();
  if ((await stop.count()) === 0) return false;
  if (!(await stop.isVisible().catch(() => false))) return false;
  await stop.click({ timeout: 5000 }).catch(() => undefined);
  return true;
}

/** 关掉语音面板 / 卡片 / 菜单（三者都可能同时存在）。 */
async function closeAllPetPanels(page) {
  for (let index = 0; index < 4; index += 1) {
    const anyOpen =
      (await isVisible(page, VOICE)) ||
      (await isVisible(page, CARD)) ||
      (await isVisible(page, MENU));
    if (!anyOpen) return;
    await page.keyboard.press("Escape");
    await page.waitForTimeout(200);
  }
}

/** 语音面板开着就直接用；否则关掉其它浮层后单击宠物重新打开。 */
async function ensureVoicePanel(page) {
  if (await isVisible(page, VOICE)) return true;
  await closePetPanels(page);
  await clickPet(page);
  return page
    .waitForSelector(VOICE, { state: "visible", timeout: 10000 })
    .then(() => true)
    .catch(() => false);
}

/** 跑一条语音命令：设置 ASR 队列 → 点麦克风 / 再说一次 → 停止 → 等转写文本出现。 */
async function runVoiceCommand(page, text) {
  const opened = await ensureVoicePanel(page);
  if (!opened) return { ok: false, reason: "语音面板打不开" };
  page.voiceStubs.asrQueue = [text, text, text];
  await page.waitForTimeout(200);
  const panel = page.locator(VOICE).first();
  const mic = panel.locator(VOICE_MIC).first();
  let micStarted = false;
  if ((await mic.count()) > 0 && (await mic.isVisible().catch(() => false))) {
    await mic.click({ timeout: 5000 }).catch(() => undefined);
    micStarted = true;
  }
  if (!micStarted) {
    // 结果 / error 态没有麦克风按钮时，用面板里的「再说一次」重新起听。
    const retry = panel.getByText(/再说一次|重新听|再试一次/, { exact: false }).first();
    if ((await retry.count()) > 0 && (await retry.isVisible().catch(() => false))) {
      await retry.click({ timeout: 4000 }).catch(() => undefined);
      micStarted = true;
    }
  }
  // 不管手动起听还是面板自动听，都等 listening 后点停止；若已自动停进 transcribing
  // （状态机自己走了），直接等转写结果即可。
  const listeningReady = await waitVoicePhase(page, "listening", 8000);
  if (listeningReady) {
    // 录到 ≥800ms 再停，避免识别链路把「太短」的录音丢掉。
    await page.waitForTimeout(800);
    await clickVoiceStop(page);
  }
  const gotTranscript = await page
    .waitForFunction(
      ({ selector, expected }) => {
        const node = document.querySelector(selector);
        return Boolean(node && (node.textContent ?? "").includes(expected));
      },
      { selector: VOICE_TRANSCRIPT, expected: text },
      { timeout: 15000 },
    )
    .then(() => true)
    .catch(() => false);
  await page.waitForTimeout(600);
  return { ok: gotTranscript, reason: gotTranscript ? "" : "转写文本未出现" };
}

async function openVoiceSettings(page) {
  const opened = await ensureVoicePanel(page);
  if (!opened) return false;
  const button = page.locator(VOICE_SETTINGS).first();
  if ((await button.count()) === 0) return false;
  await button.click({ timeout: 6000 }).catch(() => undefined);
  await page.waitForTimeout(500);
  return (await page.locator(VOICE_SELECT).count()) > 0;
}

/** 音色列表兼容原生 select / 按钮列表两种实现。 */
async function readVoiceOptions(page) {
  return page.evaluate((selector) => {
    const root = document.querySelector(selector);
    if (!root) return { ok: false, options: [] };
    if (root.tagName === "SELECT") {
      return {
        ok: true,
        kind: "select",
        options: Array.from(root.options).map((option) => ({
          value: option.value,
          text: option.textContent ?? "",
        })),
      };
    }
    const nodes = Array.from(root.querySelectorAll("button, [role='option'], li, label"));
    return {
      ok: true,
      kind: "list",
      options: nodes.map((node) => ({
        value: node.getAttribute("data-voice-uri") ?? node.getAttribute("value") ?? "",
        text: (node.textContent ?? "").replace(/\s+/g, " ").trim(),
      })),
    };
  }, VOICE_SELECT);
}

async function selectVoiceOption(page, name) {
  return page.evaluate(
    ({ selector, wanted }) => {
      const root = document.querySelector(selector);
      if (!root) return { ok: false, reason: "找不到音色列表" };
      const matches = (text) => String(text ?? "").includes(wanted);
      if (root.tagName === "SELECT") {
        const option = Array.from(root.options).find(
          (item) => matches(item.textContent) || matches(item.value),
        );
        if (!option) {
          return {
            ok: false,
            reason: "select 里没有该音色",
            options: Array.from(root.options).map((item) => item.textContent),
          };
        }
        root.value = option.value;
        root.dispatchEvent(new Event("input", { bubbles: true }));
        root.dispatchEvent(new Event("change", { bubbles: true }));
        return { ok: true, value: option.value, text: option.textContent };
      }
      const nodes = Array.from(root.querySelectorAll("button, [role='option'], li, label"));
      const hit = nodes.find((node) => matches(node.textContent) || matches(node.getAttribute("data-voice-uri")));
      if (!hit) {
        return {
          ok: false,
          reason: "列表里没有该音色",
          options: nodes.map((node) => (node.textContent ?? "").replace(/\s+/g, " ").trim()),
        };
      }
      hit.click();
      return {
        ok: true,
        value: hit.getAttribute("data-voice-uri") ?? "",
        text: (hit.textContent ?? "").replace(/\s+/g, " ").trim(),
      };
    },
    { selector: VOICE_SELECT, wanted: name },
  );
}

async function clickVoiceTest(page) {
  const button = page.locator(VOICE_TEST).first();
  if ((await button.count()) === 0) return false;
  const clicked = await button.click({ timeout: 5000 }).then(() => true).catch(() => false);
  await page.waitForTimeout(450);
  return clicked;
}

/** 语速 / 音调控件兼容 input[type=range] 与按钮组。 */
async function setVoiceRangeValue(page, testid, value) {
  return page.evaluate(
    ({ testid: id, value: nextValue }) => {
      const root = document.querySelector(`[data-testid="${id}"]`);
      if (!root) return { ok: false, reason: "找不到控件" };
      const input = root.matches("input") ? root : root.querySelector("input");
      if (input) {
        const setter = Object.getOwnPropertyDescriptor(
          window.HTMLInputElement.prototype,
          "value",
        )?.set;
        setter?.call(input, String(nextValue));
        input.dispatchEvent(new Event("input", { bubbles: true }));
        input.dispatchEvent(new Event("change", { bubbles: true }));
        return { ok: true, mode: "input", value: input.value };
      }
      const buttons = Array.from(root.querySelectorAll("button"));
      const hit = buttons.find((node) => (node.textContent ?? "").includes(String(nextValue)));
      if (hit) {
        hit.click();
        return { ok: true, mode: "button", text: (hit.textContent ?? "").trim() };
      }
      return { ok: false, reason: "没有 input / 对应按钮" };
    },
    { testid, value },
  );
}

/** 通用开关点击：支持 button[role=switch] / input[type=checkbox] 等。 */
async function clickToggleByTestId(page, testid) {
  return page.evaluate((id) => {
    const node = document.querySelector(`[data-testid="${id}"]`);
    if (!node) return { ok: false, reason: "找不到开关" };
    const control =
      node.matches("button, input, [role='switch'], [role='checkbox']")
        ? node
        : node.querySelector("button, input, [role='switch'], [role='checkbox']");
    if (!control) return { ok: false, reason: "开关节点不可点" };
    control.click();
    return {
      ok: true,
      tag: control.tagName,
      role: control.getAttribute("role"),
      checked: control.getAttribute("aria-checked") ?? control.checked ?? null,
    };
  }, testid);
}

async function readVoiceStorage(page, key) {
  return page.evaluate((storageKey) => {
    try {
      const raw = localStorage.getItem(storageKey);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }, key);
}

/**
 * 降级口径：单击退回文字卡片时，界面上还应给出原因（toast / 宠物说话 / 卡片状态行）。
 * 返回 { matched, texts }，texts 便于失败时定位。
 */
async function findVisibleReason(page, pattern) {
  const source = pattern instanceof RegExp ? pattern.source : String(pattern);
  return page.evaluate((regexSource) => {
    const re = new RegExp(regexSource);
    const selectors = [
      ".toast",
      ".ai-pet-say",
      '[data-testid="ai-pet-card"]',
      '[data-testid="ai-pet-voice"]',
      ".ai-pet-status-line",
      ".ai-pet-error-line",
    ];
    const texts = [];
    for (const selector of selectors) {
      for (const node of document.querySelectorAll(selector)) {
        const text = (node.textContent ?? "").replace(/\s+/g, " ").trim();
        if (text) texts.push(text.slice(0, 160));
      }
    }
    return { matched: texts.some((text) => re.test(text)), texts: texts.slice(0, 8) };
  }, source);
}

async function clickTextWithin(page, rootSelector, text) {
  const root = page.locator(rootSelector).first();
  if ((await root.count()) > 0) {
    const button = root.locator("button", { hasText: text }).first();
    if ((await button.count()) > 0) {
      const clicked = await button.click({ timeout: 5000 }).then(() => true).catch(() => false);
      if (clicked) return true;
    }
    const any = root.getByText(text, { exact: false }).first();
    if ((await any.count()) > 0) {
      const clicked = await any.click({ timeout: 5000 }).then(() => true).catch(() => false);
      if (clicked) return true;
    }
  }
  const fallback = page.getByText(text, { exact: false }).first();
  if ((await fallback.count()) > 0) {
    return fallback.click({ timeout: 5000 }).then(() => true).catch(() => false);
  }
  return false;
}

// ---------------------------------------------------------------------------
// v4 性别辅助（AI_PET_SPEC.md §十六）
// ---------------------------------------------------------------------------

const GENDER = '[data-testid="ai-pet-gender"]';
const GENDER_FEMALE = '[data-testid="ai-pet-gender-female"]';
const GENDER_MALE = '[data-testid="ai-pet-gender-male"]';

/** 宠物本体的性别结构：data-gender / .pet-mascot--male / path 数量 / markup 长度。 */
async function mascotGenderState(page, scopeSelector = '[data-testid="ai-pet"]') {
  return page.evaluate((scope) => {
    const root = document.querySelector(scope) ?? document;
    const mascot = root.querySelector(".pet-mascot");
    if (!mascot) return { found: false };
    const svg = mascot.querySelector("svg");
    const html = mascot.outerHTML;
    return {
      found: true,
      gender: mascot.getAttribute("data-gender") ?? null,
      maleClass: mascot.classList.contains("pet-mascot--male"),
      pathCount: mascot.querySelectorAll("path").length,
      svgCount: mascot.querySelectorAll("svg").length,
      htmlLength: html.length,
      viewBox: svg?.getAttribute("viewBox") ?? null,
      expression: mascot.getAttribute("data-expression") ?? null,
      skin: mascot.getAttribute("data-skin") ?? null,
    };
  }, scopeSelector);
}

/** 页面里所有 .pet-mascot 的性别（验证卡片 / 面板形象同步）。 */
async function allMascotGenders(page, scopeSelector = "body") {
  return page.evaluate((scope) => {
    const root = document.querySelector(scope) ?? document.body;
    return Array.from(root.querySelectorAll(".pet-mascot")).map((node) => ({
      gender: node.getAttribute("data-gender") ?? null,
      maleClass: node.classList.contains("pet-mascot--male"),
      inCard: Boolean(node.closest('[data-testid="ai-pet-card"]')),
      inPanel: Boolean(node.closest('[data-testid="ai-pet-voice"]')),
    }));
  }, scopeSelector);
}

/** 打开宠物卡片 → 设置视图（桌面）。 */
async function openCardSettings(page) {
  await closeAllPetPanels(page);
  await clickPet(page);
  const cardShown = await page
    .waitForSelector(CARD, { state: "visible", timeout: 8000 })
    .then(() => true)
    .catch(() => false);
  if (!cardShown) return false;
  const clicked = await page
    .locator(CARD)
    .first()
    .locator('[data-testid="ai-pet-settings"]')
    .first()
    .click({ timeout: 6000 })
    .then(() => true)
    .catch(() => false);
  await page.waitForTimeout(450);
  return clicked;
}

/** 读取「助手性别」分段控件的状态与按钮 aria-pressed。 */
async function readGenderControl(page) {
  return page.evaluate(() => {
    const group = document.querySelector('[data-testid="ai-pet-gender"]');
    if (!group) return { found: false };
    const female = group.querySelector('[data-testid="ai-pet-gender-female"]');
    const male = group.querySelector('[data-testid="ai-pet-gender-male"]');
    return {
      found: true,
      text: (group.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 60),
      femalePresent: Boolean(female),
      malePresent: Boolean(male),
      femalePressed: female?.getAttribute("aria-pressed") ?? null,
      malePressed: male?.getAttribute("aria-pressed") ?? null,
    };
  });
}

async function clickGenderOption(page, gender) {
  const selector = gender === "male" ? GENDER_MALE : GENDER_FEMALE;
  const button = page.locator(selector).first();
  if ((await button.count()) === 0) return false;
  await button.click({ timeout: 6000 }).catch(() => undefined);
  await page.waitForTimeout(700);
  return true;
}

/** 等宠物本体 data-gender 切到 expected。 */
async function waitMascotGender(page, expected, timeout = 8000) {
  return page
    .waitForFunction(
      (value) => {
        const node = document.querySelector('[data-testid="ai-pet"] .pet-mascot');
        return Boolean(node && node.getAttribute("data-gender") === value);
      },
      expected,
      { timeout },
    )
    .then(() => true)
    .catch(() => false);
}

/** 女/男并排对照图：用「切换前克隆 + 当前形象」拼一张。 */
async function snapFemaleVsMale(page, femaleHtml, path) {
  const composed = await page.evaluate((markup) => {
    document.getElementById("pet-gender-compare")?.remove();
    const overlay = document.createElement("div");
    overlay.id = "pet-gender-compare";
    Object.assign(overlay.style, {
      position: "fixed",
      inset: "0",
      zIndex: "9999",
      background: "var(--surface, #fff)",
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
      gap: "56px",
      padding: "32px",
      boxSizing: "border-box",
      fontFamily: "var(--font, system-ui)",
      color: "var(--ink, #111)",
    });
    const wrap = document.createElement("div");
    wrap.innerHTML = markup;
    const female = wrap.firstElementChild;
    const maleSource = document.querySelector('[data-testid="ai-pet"] .pet-mascot');
    if (!female || !maleSource) return { ok: false };
    const makeCell = (node, labelText, size) => {
      const cell = document.createElement("div");
      Object.assign(cell.style, {
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        gap: "10px",
      });
      node.style.width = `${Math.round((size * 5) / 6 * 100) / 100}px`;
      node.style.height = `${size}px`;
      node.style.animation = "none";
      node.querySelectorAll("*").forEach((child) => { child.style.animation = "none"; });
      const label = document.createElement("small");
      label.textContent = labelText;
      Object.assign(label.style, { fontSize: "13px", opacity: "0.75" });
      cell.append(node, label);
      return cell;
    };
    const male = maleSource.cloneNode(true);
    const retarget = (root, suffix) => {
      const map = new Map();
      root.querySelectorAll("[id]").forEach((node) => {
        const oldId = node.id;
        const newId = `${oldId}-${suffix}`;
        map.set(oldId, newId);
        node.id = newId;
      });
      for (const node of [root, ...root.querySelectorAll("*")]) {
        for (const attr of ["href", "xlink:href", "fill", "stroke", "filter", "clip-path", "mask", "style"]) {
          const value = node.getAttribute(attr);
          if (!value || !value.includes("#")) continue;
          let next = value;
          for (const [oldId, newId] of map) next = next.split(`#${oldId}`).join(`#${newId}`);
          if (next !== value) node.setAttribute(attr, next);
        }
      }
    };
    retarget(female, "cmp-f");
    retarget(male, "cmp-m");
    overlay.append(makeCell(female, "女生（female）", 180), makeCell(male, "男生（male）", 180));
    document.body.appendChild(overlay);
    return { ok: true };
  }, femaleHtml);
  if (!composed.ok) return false;
  await page.screenshot({ path });
  screenshots.push(path);
  console.log(`  📸 ${path}`);
  await page.evaluate(() => document.getElementById("pet-gender-compare")?.remove());
  return true;
}

// ---------------------------------------------------------------------------
// v5 视觉 v3 辅助（AI_PET_SPEC.md §十七）
// ---------------------------------------------------------------------------

async function readV2Reference() {
  try {
    const raw = await readFile(`${SHOTS_DIR}/v2-reference-signature.json`, "utf8");
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

async function fileToDataUrl(filePath) {
  const buffer = await readFile(filePath);
  return `data:image/png;base64,${buffer.toString("base64")}`;
}

/** 当前角色结构（含鲸伙伴启发式探测）：用于 v3 vs v2 可区分断言。 */
async function mascotStructure(page, scopeSelector = '[data-testid="ai-pet"]') {
  return page.evaluate((scope) => {
    const root = document.querySelector(scope) ?? document;
    const mascot = root.querySelector(".pet-mascot");
    if (!mascot) return { found: false };
    const svg = mascot.querySelector("svg");
    const companions = Array.from(
      mascot.querySelectorAll('[data-companion], [class*="whale" i], [class*="companion" i]'),
    );
    return {
      found: true,
      gender: mascot.getAttribute("data-gender") ?? null,
      expression: mascot.getAttribute("data-expression") ?? null,
      skin: mascot.getAttribute("data-skin") ?? null,
      pathCount: mascot.querySelectorAll("path").length,
      elementCount: mascot.querySelectorAll("*").length,
      svgCount: mascot.querySelectorAll("svg").length,
      htmlLength: mascot.outerHTML.length,
      viewBox: svg?.getAttribute("viewBox") ?? null,
      companionCount: companions.length,
      companionClasses: companions
        .slice(0, 4)
        .map((node) => String(node.getAttribute("class") ?? "").slice(0, 80)),
      classList: String(mascot.getAttribute("class") ?? ""),
    };
  }, scopeSelector);
}

/**
 * 生成紧凑展示层：参考图（可选）+ N 个角色克隆（可指定 size / expression / skin / gender）。
 * 只做 DOM 克隆，不改源码；返回每个克隆的尺寸 / 鲸伙伴位置诊断。
 */
async function buildMascotShowcase(page, options = {}) {
  const {
    title = "",
    notice = "",
    cells = [{ size: 340, label: "340px" }, { size: 96, label: "96px" }],
    referenceDataUrl = null,
    referenceLabel = "v2 参考",
  } = options;
  return page.evaluate(
    ({ title, notice, cells, referenceDataUrl, referenceLabel }) => {
      document.getElementById("pet-v3-showcase")?.remove();
      const source =
        document.querySelector('[data-testid="ai-pet"] .pet-mascot') ??
        document.querySelector(".pet-mascot");
      if (!source) return { ok: false, reason: "找不到 .pet-mascot" };
      const overlay = document.createElement("div");
      overlay.id = "pet-v3-showcase";
      Object.assign(overlay.style, {
        position: "fixed",
        left: "50%",
        top: "50%",
        transform: "translate(-50%, -50%)",
        zIndex: "9999",
        background: "var(--surface, #ffffff)",
        color: "var(--ink, #111111)",
        padding: "20px 24px",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        gap: "12px",
        border: "1px solid var(--line, #eeeeee)",
        borderRadius: "14px",
        fontFamily: "var(--font, system-ui, sans-serif)",
        width: "max-content",
        maxWidth: "min(94vw, 1500px)",
      });
      if (title) {
        const heading = document.createElement("b");
        heading.textContent = title;
        heading.style.fontSize = "14px";
        overlay.appendChild(heading);
      }
      const row = document.createElement("div");
      Object.assign(row.style, {
        display: "flex",
        alignItems: "flex-end",
        justifyContent: "center",
        gap: "24px",
        flexWrap: "wrap",
      });
      const retarget = (root, suffix) => {
        const idMap = new Map();
        const nodesWithId = [];
        if (root.id) nodesWithId.push(root);
        root.querySelectorAll("[id]").forEach((node) => nodesWithId.push(node));
        for (const node of nodesWithId) {
          const oldId = node.id;
          const newId = `${oldId}-${suffix}`;
          idMap.set(oldId, newId);
          node.id = newId;
        }
        if (idMap.size === 0) return;
        for (const node of [root, ...root.querySelectorAll("*")]) {
          for (const attr of ["href", "xlink:href", "fill", "stroke", "filter", "clip-path", "mask", "style"]) {
            const value = node.getAttribute(attr);
            if (!value || !value.includes("#")) continue;
            let next = value;
            for (const [oldId, newId] of idMap) next = next.split(`#${oldId}`).join(`#${newId}`);
            if (next !== value) node.setAttribute(attr, next);
          }
        }
      };
      const addColumn = (node, labelText) => {
        const column = document.createElement("div");
        Object.assign(column.style, {
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          gap: "8px",
        });
        const label = document.createElement("small");
        label.textContent = labelText;
        Object.assign(label.style, { fontSize: "12px", opacity: "0.75", whiteSpace: "nowrap" });
        column.append(node, label);
        row.appendChild(column);
      };
      if (referenceDataUrl) {
        const img = document.createElement("img");
        img.src = referenceDataUrl;
        img.style.cssText = "max-height:440px;max-width:56vw;border-radius:10px;display:block;";
        addColumn(img, referenceLabel);
      }
      const diagnostics = [];
      const pending = [];
      let counter = 0;
      for (const cell of cells) {
        counter += 1;
        const node = source.cloneNode(true);
        retarget(node, `show${counter}`);
        if (cell.expression) node.setAttribute("data-expression", cell.expression);
        if (cell.skin) node.setAttribute("data-skin", cell.skin);
        if (cell.gender) node.setAttribute("data-gender", cell.gender);
        node.removeAttribute("data-facing");
        node.style.width = `${Math.round(((cell.size * 5) / 6) * 100) / 100}px`;
        node.style.height = `${cell.size}px`;
        node.style.animation = "none";
        node.querySelectorAll("*").forEach((child) => {
          child.style.animation = "none";
        });
        addColumn(node, cell.label ?? `${cell.size}px`);
        pending.push({ cell, node });
      }
      overlay.appendChild(row);
      if (notice) {
        const footnote = document.createElement("small");
        footnote.textContent = notice;
        Object.assign(footnote.style, { opacity: "0.6", fontSize: "11px" });
        overlay.appendChild(footnote);
      }
      document.body.appendChild(overlay);
      // 只有挂到文档后才有布局：现在再量尺寸 / 鲸伙伴位置（此前 bbox 恒为 0）。
      for (const { cell, node } of pending) {
        const companionNodes = Array.from(
          node.querySelectorAll('[data-companion], [class*="whale" i], [class*="companion" i]'),
        );
        const mascotBox = node.getBoundingClientRect();
        const companionBoxes = companionNodes.map((item) => {
          const box = item.getBoundingClientRect();
          return { x: box.x, y: box.y, width: box.width, height: box.height };
        });
        const inside = (box) =>
          box.x >= mascotBox.x - 2 &&
          box.y >= mascotBox.y - 2 &&
          box.x + box.width <= mascotBox.x + mascotBox.width + 2 &&
          box.y + box.height <= mascotBox.y + mascotBox.height + 2;
        // 命中 class 的节点里混有零尺寸的渐变 / 装饰子节点：只拿「可见」的算包围盒。
        const visibleCompanionBoxes = companionBoxes.filter(
          (box) => box.width > 0 && box.height > 0,
        );
        const companionInsideViewport = visibleCompanionBoxes.every(
          (box) =>
            box.x >= -2 &&
            box.y >= -2 &&
            box.x + box.width <= window.innerWidth + 2 &&
            box.y + box.height <= window.innerHeight + 2,
        );
        const companionVisible = visibleCompanionBoxes.length > 0;
        const visibleCount = (selector) =>
          Array.from(node.querySelectorAll(selector)).filter((child) => {
            const style = getComputedStyle(child);
            return (
              style.display !== "none" &&
              style.visibility !== "hidden" &&
              Number(style.opacity) > 0.01
            );
          }).length;
        diagnostics.push({
          label: cell.label ?? `${cell.size}px`,
          size: cell.size,
          mascotBox: {
            x: mascotBox.x,
            y: mascotBox.y,
            width: mascotBox.width,
            height: mascotBox.height,
          },
          pathCount: node.querySelectorAll("path").length,
          htmlLength: node.outerHTML.length,
          companionCount: companionNodes.length,
          companionBoxes,
          companionInside: companionBoxes.every(inside),
          companionInsideViewport,
          companionVisible,
          features: {
            eyeWhite: visibleCount(".pet-eye-white"),
            irisShine: visibleCount(".pet-iris-shine"),
            bowBlue: visibleCount(".pet-bow--blue"),
            hairFront: visibleCount(".pet-hair--front"),
            heartBubble: visibleCount(".pet-heart-bubble"),
          },
        });
      }
      const overlayBox = overlay.getBoundingClientRect();
      return {
        ok: true,
        cells: diagnostics,
        width: Math.round(overlayBox.width),
        height: Math.round(overlayBox.height),
      };
    },
    { title, notice, cells, referenceDataUrl, referenceLabel },
  );
}

async function screenshotShowcase(page, path) {
  const target = page.locator("#pet-v3-showcase").first();
  if ((await target.count()) === 0) return false;
  await target.screenshot({ path });
  screenshots.push(path);
  console.log(`  📸 ${path}`);
  return true;
}

async function removeShowcase(page) {
  await page.evaluate(() => {
    document.getElementById("pet-v3-showcase")?.remove();
    document.getElementById("pet-v3-zoom")?.remove();
  });
}

/** 鲸伙伴细节：240px 角色内截取鲸伙伴区域，再放大成一张细节图。 */
async function captureCompanionDetail(page, path, { size = 240 } = {}) {
  const showcase = await buildMascotShowcase(page, {
    title: "泡泡鲸伙伴细节（角色 240px）",
    cells: [{ size, label: `${size}px` }],
  });
  if (!showcase.ok) return { ok: false, showcase };
  const detail = await page.evaluate(() => {
    const root = document.getElementById("pet-v3-showcase");
    const mascot = root?.querySelector(".pet-mascot");
    if (!mascot) return { ok: false };
    const companionNodes = Array.from(
      mascot.querySelectorAll('[data-companion], [class*="whale" i], [class*="companion" i]'),
    );
    const mascotBox = mascot.getBoundingClientRect();
    const boxes = companionNodes.map((node) => {
      const box = node.getBoundingClientRect();
      return {
        left: box.left,
        top: box.top,
        right: box.right,
        bottom: box.bottom,
        width: box.width,
        height: box.height,
      };
    });
    return {
      ok: true,
      hasCompanion: boxes.some((box) => box.width > 0 && box.height > 0),
      boxes,
      mascotBox: {
        left: mascotBox.left,
        top: mascotBox.top,
        right: mascotBox.right,
        bottom: mascotBox.bottom,
        width: mascotBox.width,
        height: mascotBox.height,
      },
    };
  });
  if (!detail.ok) {
    await removeShowcase(page);
    return { ok: false, detail };
  }
  const pad = 20;
  const viewport = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
  let clipRect;
  const visibleBoxes = detail.boxes.filter((box) => box.width > 0 && box.height > 0);
  if (visibleBoxes.length > 0) {
    const union = visibleBoxes.reduce(
      (acc, box) => ({
        left: Math.min(acc.left, box.left),
        top: Math.min(acc.top, box.top),
        right: Math.max(acc.right, box.right),
        bottom: Math.max(acc.bottom, box.bottom),
      }),
      { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity },
    );
    const left = Math.max(0, union.left - pad);
    const top = Math.max(0, union.top - pad);
    clipRect = {
      x: left,
      y: top,
      width: Math.max(24, Math.min(viewport.width - left, union.right - union.left + pad * 2)),
      height: Math.max(24, Math.min(viewport.height - top, union.bottom - union.top + pad * 2)),
    };
  } else {
    const left = Math.max(0, detail.mascotBox.left - pad);
    const top = Math.max(0, detail.mascotBox.top - pad);
    clipRect = {
      x: left,
      y: top,
      width: Math.max(24, Math.min(viewport.width - left, detail.mascotBox.width + pad * 2)),
      height: Math.max(24, Math.min(viewport.height - top, detail.mascotBox.height + pad * 2)),
    };
  }
  const buffer = await page.screenshot({ clip: clipRect });
  await page.evaluate(
    ({ dataUrl, caption }) => {
      document.getElementById("pet-v3-showcase")?.remove();
      const overlay = document.createElement("div");
      overlay.id = "pet-v3-zoom";
      Object.assign(overlay.style, {
        position: "fixed",
        left: "50%",
        top: "50%",
        transform: "translate(-50%, -50%)",
        zIndex: "9999",
        background: "var(--surface, #ffffff)",
        padding: "14px 16px",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        gap: "8px",
        border: "1px solid var(--line, #eeeeee)",
        borderRadius: "14px",
        width: "max-content",
        maxWidth: "94vw",
      });
      const img = document.createElement("img");
      img.src = dataUrl;
      img.style.cssText = "max-height:70vh;max-width:70vw;image-rendering:auto;border-radius:10px;display:block;";
      const note = document.createElement("small");
      note.textContent = caption;
      Object.assign(note.style, { fontSize: "12px", opacity: "0.7" });
      overlay.append(img, note);
      document.body.appendChild(overlay);
    },
    {
      dataUrl: `data:image/png;base64,${buffer.toString("base64")}`,
      caption: `v3 · 泡泡鲸伙伴放大（${size}px 角色内截取）`,
    },
  );
  await page.locator("#pet-v3-zoom").screenshot({ path });
  screenshots.push(path);
  console.log(`  📸 ${path}`);
  await removeShowcase(page);
  return { ok: true, ...detail, size, clipRect };
}

/** 宠物层里是否还有无限循环动画（v3 减少动效断言复用）。 */
async function findInfiniteAnimations(page, scopeSelector = '[data-testid="ai-pet"]') {
  return page.evaluate((scope) => {
    const pet = document.querySelector(scope);
    const layer = pet?.closest(".ai-pet") ?? pet;
    const nodes = new Set();
    if (layer) {
      nodes.add(layer);
      layer.querySelectorAll("*").forEach((node) => nodes.add(node));
    }
    const offenders = [];
    for (const node of nodes) {
      const style = getComputedStyle(node);
      const durations = style.animationDuration
        .split(",")
        .map((value) => Number.parseFloat(value) || 0);
      const infinite = style.animationIterationCount
        .split(",")
        .some((value) => value.trim() === "infinite");
      if (infinite && Math.max(...durations, 0) > 0.01) {
        offenders.push({
          className: String(node.className ?? "").slice(0, 100),
          animationName: style.animationName,
          animationDuration: style.animationDuration,
        });
      }
    }
    return { nodeCount: nodes.size, offenders: offenders.slice(0, 6), offenderCount: offenders.length };
  }, scopeSelector);
}

// ---------------------------------------------------------------------------
// v5「蓝调校园」视觉辅助（AI_PET_SPEC.md §十九）
// ---------------------------------------------------------------------------

function parseCssColor(value) {
  if (!value || typeof value !== "string") return null;
  const text = value.trim().toLowerCase();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(text);
  if (hex) {
    let digits = hex[1];
    if (digits.length === 3) {
      digits = digits
        .split("")
        .map((char) => char + char)
        .join("");
    }
    return {
      r: Number.parseInt(digits.slice(0, 2), 16),
      g: Number.parseInt(digits.slice(2, 4), 16),
      b: Number.parseInt(digits.slice(4, 6), 16),
      a: digits.length === 8 ? Number.parseInt(digits.slice(6, 8), 16) / 255 : 1,
    };
  }
  const rgb = /^rgba?\(([^)]+)\)$/.exec(text);
  if (rgb) {
    const parts = rgb[1]
      .split(/[,\s/]+/)
      .filter(Boolean)
      .map(Number);
    if (parts.length >= 3 && parts.slice(0, 3).every((part) => Number.isFinite(part))) {
      return { r: parts[0], g: parts[1], b: parts[2], a: parts[3] ?? 1 };
    }
  }
  return null;
}

function colorLuma(color) {
  return color ? 0.2126 * color.r + 0.7152 * color.g + 0.0722 * color.b : null;
}

function isBlueDominant(color) {
  return Boolean(color) && color.b >= color.r + 10 && color.b >= color.g + 4 && colorLuma(color) < 235;
}

function isYellowDominant(color) {
  return Boolean(color) && color.r >= color.b + 40 && color.g >= color.b + 30 && colorLuma(color) > 110;
}

function isNearWhite(color) {
  if (!color || color.a < 0.4) return false;
  const values = [color.r, color.g, color.b];
  return (
    Math.min(...values) >= 220 &&
    Math.max(...values) >= 235 &&
    Math.max(...values) - Math.min(...values) <= 28
  );
}

function isDarkColor(color) {
  return Boolean(color) && color.a > 0.4 && colorLuma(color) < 95;
}

function isPinkish(color) {
  return Boolean(color) && color.r >= 200 && color.r > color.g + 30 && color.r > color.b + 20;
}

function unionBoxes(boxes) {
  if (!boxes || boxes.length === 0) return null;
  return boxes.reduce(
    (acc, box) => ({
      l: Math.min(acc.l, box.l),
      t: Math.min(acc.t, box.t),
      r: Math.max(acc.r, box.r),
      b: Math.max(acc.b, box.b),
    }),
    { l: Infinity, t: Infinity, r: -Infinity, b: -Infinity },
  );
}

function boxesOverlap(a, b) {
  if (!a || !b) return false;
  return a.l < b.r - 1 && a.r > b.l + 1 && a.t < b.b - 1 && a.b > b.t + 1;
}

async function setMascotExpression(page, expression) {
  await page.evaluate((next) => {
    document.querySelectorAll(".pet-mascot").forEach((node) => node.setAttribute("data-expression", next));
  }, expression);
  await page.waitForTimeout(400);
}

/**
 * v5 角色特征快照：发/髻/刘海/领子/蝴蝶结/百褶裙/长裤/袜/乐福鞋/头颈躯干/
 * happy 的 wink + 小虎牙 + 爱心气泡。只读 DOM/CSS，不做产品级写操作。
 */
async function v5Snapshot(page, scopeSelector = '[data-testid="ai-pet"]') {
  return page.evaluate((scope) => {
    const root = document.querySelector(scope) ?? document;
    const mascot = root.querySelector(".pet-mascot");
    if (!mascot) return { found: false };
    const svg = mascot.querySelector("svg");
    const boxOf = (node) => {
      if (!node) return null;
      const rect = node.getBoundingClientRect();
      return {
        x: rect.x,
        y: rect.y,
        w: rect.width,
        h: rect.height,
        l: rect.left,
        t: rect.top,
        r: rect.right,
        b: rect.bottom,
      };
    };
    const isVisible = (node) => {
      if (!node) return false;
      const style = getComputedStyle(node);
      const rect = node.getBoundingClientRect();
      return (
        style.display !== "none" &&
        style.visibility !== "hidden" &&
        Number(style.opacity) > 0.01 &&
        rect.width > 0.5 &&
        rect.height > 0.5
      );
    };
    const list = (selector) => Array.from(mascot.querySelectorAll(selector));
    const visibleBoxes = (selector) => list(selector).filter(isVisible).map(boxOf).filter(Boolean);
    const firstVisible = (selector) => list(selector).find(isVisible) ?? null;
    const firstVisibleStyle = (selector) => {
      const node = firstVisible(selector);
      if (!node) return null;
      const style = getComputedStyle(node);
      return { fill: style.fill, stroke: style.stroke, opacity: Number(style.opacity) };
    };
    const rootStyle = getComputedStyle(mascot);
    const cssVars = {};
    for (const name of [
      "--pet-hair-dark",
      "--pet-hair-mid",
      "--pet-hair-light",
      "--pet-shirt-1",
      "--pet-collar",
      "--pet-skirt-1",
      "--pet-skirt-2",
      "--pet-skirt-3",
      "--pet-sock",
      "--pet-shoe-1",
      "--pet-shoe-2",
      "--pet-bow-blue-1",
      "--pet-bow-blue-2",
      "--pet-bow-yellow-1",
      "--pet-bow-yellow-2",
      "--pet-heart-1",
      "--pet-heart-2",
    ]) {
      cssVars[name] = rootStyle.getPropertyValue(name).trim();
    }
    const heartNode = firstVisible(".pet-heart");
    return {
      found: true,
      gender: mascot.getAttribute("data-gender"),
      expression: mascot.getAttribute("data-expression"),
      skin: mascot.getAttribute("data-skin"),
      className: String(mascot.getAttribute("class") ?? ""),
      viewBox: svg?.getAttribute("viewBox") ?? null,
      pathCount: mascot.querySelectorAll("path").length,
      htmlLength: mascot.outerHTML.length,
      mascotBox: boxOf(mascot),
      svgBox: boxOf(svg),
      cssVars,
      hair: {
        frontVisible: isVisible(firstVisible(".pet-hair--front")),
        backVisible: isVisible(firstVisible(".pet-hair--back")),
        bunVisible: isVisible(firstVisible(".pet-bun")),
        bun: boxOf(firstVisible(".pet-bun")),
        bangsVisible: isVisible(firstVisible(".pet-bangs")),
        sideLocksVisible: isVisible(firstVisible(".pet-side-locks")),
        sideLocksBox: boxOf(firstVisible(".pet-side-locks")),
        shineCount: list(".pet-hair-shine").length,
      },
      body: {
        head: boxOf(firstVisible(".pet-head")),
        face: boxOf(firstVisible(".pet-face")),
        torso: boxOf(firstVisible(".pet-body")),
        neck: boxOf(firstVisible(".pet-neck")),
      },
      outfit: {
        shirtVisible: isVisible(firstVisible(".pet-shirt")),
        collarVisible: isVisible(firstVisible(".pet-collar")),
        collarFill: firstVisibleStyle(".pet-collar")?.fill ?? null,
        bowBlueCount: visibleBoxes(".pet-bow--blue").length,
        bowYellowCount: visibleBoxes(".pet-bow--yellow").length,
        bowKnotBlueCount: visibleBoxes(".pet-bow-knot--blue").length,
        bowKnotYellowCount: visibleBoxes(".pet-bow-knot--yellow").length,
        bowTailBlueCount: visibleBoxes(".pet-bow-tail--blue").length,
        bowTailYellowCount: visibleBoxes(".pet-bow-tail--yellow").length,
        bowBoxes: [...visibleBoxes(".pet-bow--blue"), ...visibleBoxes(".pet-bow--yellow")],
        skirtVisible: isVisible(firstVisible(".pet-skirt")),
        skirtBox: boxOf(firstVisible(".pet-skirt")),
        pleatCount: visibleBoxes(".pet-pleat, .pet-pleat-fold").length,
        pantsCount: visibleBoxes(".pet-pants").length,
        // .pet-sock 是描边线段（fill none、几何 bbox 宽为 0）：按 stroke-width 判可见，而不是 bbox。
        sockCount: list(".pet-sock").filter((node) => {
          const style = getComputedStyle(node);
          return (
            style.display !== "none" &&
            style.visibility !== "hidden" &&
            Number(style.opacity) > 0.01 &&
            Number.parseFloat(style.strokeWidth) > 0.5
          );
        }).length,
        sockStroke: (() => {
          const node = list(".pet-sock").find(
            (item) => Number.parseFloat(getComputedStyle(item).strokeWidth) > 0.5,
          );
          return node ? getComputedStyle(node).stroke : null;
        })(),
        shoeCount: visibleBoxes(".pet-shoe").length,
        shoeFill: firstVisibleStyle(".pet-shoe")?.fill ?? null,
      },
      faceParts: {
        eyesOpenCount: visibleBoxes(".pet-eyes-open").length,
        eyesWinkCount: visibleBoxes(".pet-eyes-wink").length,
        eyeBoxes: [...visibleBoxes(".pet-eyes-open"), ...visibleBoxes(".pet-eyes-wink")],
        mouthGrinVisible: isVisible(firstVisible(".pet-mouth--grin")),
        fangVisible: isVisible(firstVisible(".pet-mouth-fang")),
        mouthBoxes: Array.from(mascot.querySelectorAll(".pet-mouths > *"))
          .filter(isVisible)
          .map(boxOf),
        heartOpacity: heartNode ? Number(getComputedStyle(heartNode).opacity) : 0,
        heartBubbleBox: boxOf(firstVisible(".pet-heart-bubble")),
        heartShapeFill: firstVisibleStyle(".pet-heart-shape")?.fill ?? null,
      },
    };
  }, scopeSelector);
}

/** v5.1 眼睛快照：眼型比例 / 虹膜大小 / 睫毛粗细 / 高光 / 眼睑褶 / 卧蚕 / wink 自然闭眼。 */
async function v5EyeSnapshot(page, scopeSelector = '[data-testid="ai-pet"]') {
  return page.evaluate((scope) => {
    const root = document.querySelector(scope) ?? document;
    const mascot = root.querySelector(".pet-mascot");
    if (!mascot) return { found: false };
    const boxOf = (node) => {
      if (!node) return null;
      const rect = node.getBoundingClientRect();
      return { w: rect.width, h: rect.height, l: rect.left, t: rect.top, r: rect.right, b: rect.bottom };
    };
    // 表情状态组是「祖先 display:none」隐藏的，只看节点自身 display 会把 6 组眼睛全算进来；
    // 必须向上检查祖先可见性。
    const hiddenByAncestor = (node) => {
      let current = node;
      while (current && current !== mascot.parentElement) {
        const style = getComputedStyle(current);
        if (
          style.display === "none" ||
          style.visibility === "hidden" ||
          Number(style.opacity) === 0
        ) {
          return true;
        }
        current = current.parentElement;
      }
      return false;
    };
    const drawn = (node) => {
      if (hiddenByAncestor(node)) return false;
      const style = getComputedStyle(node);
      const rect = node.getBoundingClientRect();
      const strokeWidth = Number.parseFloat(style.strokeWidth) || 0;
      return (
        style.display !== "none" &&
        style.visibility !== "hidden" &&
        Number(style.opacity) > 0.01 &&
        (strokeWidth > 0.3 || (rect.width > 0.2 && rect.height > 0.2))
      );
    };
    const list = (selector) => Array.from(mascot.querySelectorAll(selector));
    const drawnNodes = (selector) => list(selector).filter(drawn);
    const styleOf = (node) => getComputedStyle(node);
    const widths = (selector) =>
      drawnNodes(selector)
        .map((node) => Number.parseFloat(styleOf(node).strokeWidth) || 0)
        .filter((width) => width > 0);
    const eyeWhites = drawnNodes(".pet-eye-white").map(boxOf).filter(Boolean);
    const irisBodies = drawnNodes(".pet-iris-body").map(boxOf).filter(Boolean);
    const irisRatios = irisBodies
      .slice(0, eyeWhites.length)
      .map((iris, index) => {
        const white = eyeWhites[index];
        return white && white.w > 0 ? iris.w / white.w : null;
      })
      .filter((ratio) => Number.isFinite(ratio));
    const eyeRatios = eyeWhites
      .map((box) => (box.h > 0 ? box.w / box.h : null))
      .filter((ratio) => Number.isFinite(ratio));
    const visibleWinkGroups = list(".pet-eyes-wink").filter(drawn);
    const winkGroup = visibleWinkGroups[0] ?? null;
    const firstIris = drawnNodes(".pet-iris")[0] ?? null;
    const sclera = drawnNodes(".pet-sclera-shade")[0] ?? null;
    return {
      found: true,
      gender: mascot.getAttribute("data-gender"),
      expression: mascot.getAttribute("data-expression"),
      eyeWhiteCount: eyeWhites.length,
      eyeRatios,
      irisRatios,
      maxLashWidth: Math.max(0, ...widths(".pet-lash, .pet-lash-extra")),
      maxWinkWidth: Math.max(0, ...widths(".pet-wink, .pet-wink-lash")),
      hardRingCount: drawnNodes(".pet-lash-lower, .pet-eye-outline").filter(
        (node) => (Number.parseFloat(styleOf(node).strokeWidth) || 0) >= 1.5,
      ).length,
      scleraOpacity: sclera ? Number(styleOf(sclera).opacity) : 0,
      shineCount: drawnNodes(".pet-iris-shine").length,
      sparkCount: drawnNodes(".pet-iris-spark").length,
      warmCount: drawnNodes(".pet-iris-warm").length,
      lidCreaseCount: drawnNodes(".pet-lid-crease").length,
      lidWarmCount: drawnNodes(".pet-lid-warm").length,
      aegyoCount: list(".pet-aegyo").length,
      aegyoDrawnCount: drawnNodes(".pet-aegyo").length,
      winkVisible: visibleWinkGroups.length > 0,
      winkLashCount: drawnNodes(".pet-wink-lash").length,
      winkSoftCount: drawnNodes(".pet-wink-soft").length,
      winkWhiteCount: visibleWinkGroups.reduce(
        (sum, group) => sum + group.querySelectorAll(".pet-eye-white").length,
        0,
      ),
      winkIrisCount: visibleWinkGroups.reduce(
        (sum, group) => sum + group.querySelectorAll(".pet-iris").length,
        0,
      ),
      eyesOpenCount: drawnNodes(".pet-eyes-open").length,
      eyesWinkCount: drawnNodes(".pet-eyes-wink").length,
      irisTransform: firstIris ? styleOf(firstIris).transform : null,
    };
  }, scopeSelector);
}

// ---------------------------------------------------------------------------
// 主流程
// ---------------------------------------------------------------------------

let browser = null;
let fatalError = null;

try {
  await mkdir(SHOTS_DIR, { recursive: true });

  // ---------- 数据准备（只用演示种子，不造账号） ----------
  const me = await apiLogin(ME_PHONE);
  const peer = await apiLogin(PEER_PHONE);
  const meUserId = me.user?.id ?? "u_lin";
  const storageKey = `${PET_STORAGE_PREFIX}${meUserId}`;
  const bootstrap = await apiJson("/api/bootstrap", { token: me.token });
  const peerConversation =
    (bootstrap.conversations ?? []).find(
      (conversation) =>
        conversation.kind === "direct" && conversation.peer?.id === peer.user?.id,
    ) ?? null;
  const chenConversation =
    (bootstrap.conversations ?? []).find(
      (conversation) => conversation.kind === "direct" && conversation.peer?.name === "陈默",
    ) ?? null;
  if (!peerConversation) {
    throw new Error("演示种子数据里找不到林一 ↔ 苏晚的单聊会话（期望 c_lin_su）");
  }
  if (!chenConversation) {
    throw new Error("演示种子数据里找不到林一 ↔ 陈默的单聊会话（期望 c_chen_lin）");
  }
  note(
    `账号 ${me.user?.name ?? ME_PHONE}(${meUserId})，第二账号 ${peer.user?.name ?? PEER_PHONE}；` +
      `未读测试会话 ${peerConversation.id}，切换会话 ${chenConversation.id}`,
  );

  browser = await chromium.launch({ headless: true });

  // =========================================================================
  // 桌面 1440×900 主页面
  // =========================================================================
  const desktop = await openApp(browser, {
    token: me.token,
    userId: meUserId,
    petState: seedPetStateRoamOff(),
    voiceState: seedPetVoiceStateOff(),
    label: "desktop",
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 2,
    appearance: "light",
  });

  // ---------- 1. 常驻四视图 ----------
  await section("1. 常驻：四视图切换宠物仍在、位置不变", async () => {
    const firstRect = await petRect(desktop);
    check(Boolean(firstRect), "登录后聊天页出现宠物 [data-testid=ai-pet]");
    const attributes = await desktop.evaluate((selector) => {
      const node = document.querySelector(selector);
      return {
        expression: node?.getAttribute("data-expression") ?? null,
        quiet: node?.getAttribute("data-quiet") ?? null,
        role: node?.getAttribute("role") ?? null,
        tabIndex: node?.getAttribute("tabindex") ?? node?.tabIndex ?? null,
      };
    }, PET);
    check(
      Boolean(attributes.expression),
      "宠物根节点暴露 data-expression",
      JSON.stringify(attributes),
    );
    check(
      attributes.quiet === "true" || attributes.quiet === "false",
      "宠物根节点暴露 data-quiet=true|false",
      JSON.stringify(attributes),
    );
    await snap(desktop, "view-chat.png");

    const visited = [{ view: "chat", rect: firstRect }];
    const views = [
      {
        name: "朋友圈",
        selector: '.sidebar-foot [aria-label="打开朋友圈"]',
        shot: "view-moments.png",
      },
      {
        name: "附近的人",
        selector: '.sidebar-foot [aria-label="打开附近的人"]',
        shot: "view-nearby.png",
      },
      {
        name: "小程序",
        selector: '.sidebar-foot [aria-label="打开小程序"]',
        shot: "view-mini.png",
      },
    ];
    for (const view of views) {
      await desktop.locator(view.selector).click({ timeout: 8000 });
      await desktop.waitForTimeout(700);
      check(await isPetVisible(desktop), `切到「${view.name}」后宠物仍在`);
      visited.push({ view: view.name, rect: await petRect(desktop) });
      await snap(desktop, view.shot);
    }

    // 设置弹窗不属于四视图，但「所有登录后页面」都应常驻。
    await desktop.locator(".sidebar-foot .me-button").click({ timeout: 8000 });
    await desktop.waitForSelector(".modal-overlay .modal-card", { timeout: 8000 });
    check(await isPetVisible(desktop), "打开设置弹窗时宠物仍挂载");
    await desktop.locator('.modal-card button[aria-label="关闭"]').first().click();
    await desktop.waitForTimeout(400);

    // 回到聊天
    await desktop.locator(".conversation", { hasText: "苏晚" }).first().click();
    await desktop.waitForTimeout(800);
    check(await isPetVisible(desktop), "回到聊天页后宠物仍在");
    const backRect = await petRect(desktop);
    visited.push({ view: "回到聊天", rect: backRect });

    const baseRect = firstRect;
    const stable = visited.every(
      (entry) =>
        entry.rect &&
        Math.abs(entry.rect.x - baseRect.x) <= 1 &&
        Math.abs(entry.rect.y - baseRect.y) <= 1,
    );
    check(
      stable,
      "四视图 + 设置弹窗切换期间宠物位置不变",
      JSON.stringify(visited.map((entry) => ({ view: entry.view, x: entry.rect?.x, y: entry.rect?.y }))),
    );
  });

  // ---------- 2. 时间卡 ----------
  await section("2. 现在几点：时间卡文本与每秒刷新", async () => {
    await closePetPanels(desktop);
    await clickPet(desktop);
    await desktop.waitForSelector(CARD, { state: "visible", timeout: 8000 });
    check(await isVisible(desktop, CARD), "点宠物出现快捷卡");
    const role = await desktop.locator(CARD).first().getAttribute("role");
    check(role === "dialog", "快捷卡 role=dialog", `实际 role=${role}`);

    // ---------- R2 回归：指针打开卡片不抢焦点 ----------
    // openCard 的焦点处理在 rAF 里执行，等两帧再断言，既不会抢跑也不会误判。
    await desktop.waitForTimeout(350);
    const pointerFocus = await desktop.evaluate(() => {
      const card = document.querySelector('[data-testid="ai-pet-card"]');
      const active = document.activeElement;
      const buttons = card ? Array.from(card.querySelectorAll("button, [role='menuitem']")) : [];
      return {
        activeTag: active?.tagName ?? null,
        activeTestId: active?.getAttribute?.("data-testid") ?? null,
        activeLabel: active?.getAttribute?.("aria-label") ?? null,
        insideCard: Boolean(card && active && (active === card || card.contains(active))),
        focusVisible: buttons
          .filter((button) => {
            try {
              return button.matches(":focus-visible");
            } catch {
              return false;
            }
          })
          .map(
            (button) =>
              button.getAttribute("aria-label") ??
              button.textContent?.trim().slice(0, 24) ??
              button.tagName,
          ),
      };
    });
    check(
      !pointerFocus.insideCard,
      "R2 指针打开卡片不抢焦点（activeElement 不落在卡片内）",
      JSON.stringify(pointerFocus),
    );
    check(
      pointerFocus.focusVisible.length === 0,
      "R2 指针打开卡片时卡片内没有 :focus-visible 焦点环",
      JSON.stringify(pointerFocus),
    );
    await snap(desktop, "desktop-card.png");

    await clickText(desktop.locator(CARD), "现在几点");
    await desktop.waitForSelector(CLOCK, { state: "visible", timeout: 8000 });
    const first = await readClock(desktop);
    check(Boolean(first), "点「现在几点」出现时间文本 [data-testid=ai-pet-clock]");
    check(
      first && /^\d{2}:\d{2}$/.test(first.text),
      "时间文本匹配 ^\\d{2}:\\d{2}$",
      JSON.stringify(first),
    );
    const firstDelta = clockDelta(first);
    check(
      firstDelta !== null && firstDelta <= 1,
      "时间文本与本机 Date 相差 ≤1 分钟",
      `delta=${firstDelta}分钟 text=${first?.text} nowMinutes=${first?.nowMinutes}`,
    );
    await desktop.waitForTimeout(3000);
    const second = await readClock(desktop);
    check(
      second && /^\d{2}:\d{2}$/.test(second.text),
      "3 秒后时间文本仍合法（定时刷新没有停掉 / 没有变空）",
      JSON.stringify(second),
    );
    const secondDelta = clockDelta(second);
    check(
      secondDelta !== null && secondDelta <= 1,
      "3 秒后时间仍与本机 Date 一致（≤1 分钟）",
      `delta=${secondDelta}分钟 text=${second?.text}`,
    );
    await snap(desktop, "desktop-clock.png");
    await closePetPanels(desktop);
    check(!(await isVisible(desktop, CARD)), "Esc / 关闭后快捷卡收起");
  });

  // ---------- 3. 未读通知 ----------
  await section("3. 未读：第二账号发 3 条 → 通知气泡 + 红点 → 点开清零", async () => {
    await closePetPanels(desktop);
    // 先切到和陈默的会话，避免苏晚的新消息被「正在看」直接标为已读。
    await desktop.locator(".conversation", { hasText: "陈默" }).first().click();
    await desktop.waitForTimeout(800);
    const activeName = await desktop.locator(".chat-name").first().innerText().catch(() => "");
    check(activeName.includes("陈默"), "未读测试前已切到陈默的会话", `实际 ${activeName}`);
    // 清掉可能残留的未读（打开会话即已读），保证下面红点从 0 开始。
    await desktop.waitForTimeout(600);

    const messages = [
      "宠物未读测试 1：在吗？",
      "宠物未读测试 2：晚上一起吃饭吗？",
      "宠物未读测试 3：看到回我～",
    ];
    for (const text of messages) {
      await apiSendText(peer.token, peerConversation.id, text);
    }

    let notificationVisible = true;
    try {
      await desktop.waitForSelector(NOTIFICATION, { state: "visible", timeout: 20000 });
    } catch {
      notificationVisible = false;
    }
    check(notificationVisible, "收到 3 条新消息后出现通知气泡 [data-testid=ai-pet-notification]");
    const notificationText = notificationVisible
      ? (await desktop.locator(NOTIFICATION).first().innerText().catch(() => "")).trim()
      : "";
    if (notificationText) note(`通知气泡文案：${notificationText.replace(/\s+/g, " ")}`);

    let badgeNumber = null;
    try {
      await desktop.waitForSelector(BADGE, { state: "visible", timeout: 8000 });
      const badgeText = (await desktop.locator(BADGE).first().innerText()).trim();
      badgeNumber = Number(badgeText.replace(/\D/g, ""));
    } catch {
      badgeNumber = null;
    }
    check(badgeNumber === 3, "红点数字为 3", `实际 ${badgeNumber}`);
    if (notificationVisible) await snap(desktop, "desktop-notification.png");

    // Lead 追加观察项：spec §四「通知气泡 6 秒后收起」——6 秒后应从 DOM 消失。
    if (notificationVisible) {
      const autoDismissed = await desktop
        .waitForFunction(
          (selector) => {
            const node = document.querySelector(selector);
            if (!node) return true;
            const style = getComputedStyle(node);
            return (
              style.display === "none" ||
              style.visibility === "hidden" ||
              Number.parseFloat(style.opacity || "1") <= 0.05
            );
          },
          NOTIFICATION,
          { timeout: 9000 },
        )
        .then(() => true)
        .catch(() => false);
      const stillThere = await desktop.evaluate(
        (selector) => Boolean(document.querySelector(selector)),
        NOTIFICATION,
      );
      check(
        autoDismissed,
        "通知气泡约 6 秒后自动从 DOM 收起",
        stillThere ? "9 秒后 [data-testid=ai-pet-notification] 仍在 DOM" : "",
      );
    } else {
      check(false, "通知气泡约 6 秒后自动从 DOM 收起", "通知气泡没有出现");
    }

    // 再补 1 条消息造一个新通知，专门验证「点气泡打开会话、红点清零」。
    // （第一个通知可能已经被 6 秒计时收起了。）
    if (notificationVisible) {
      try {
        await apiSendText(peer.token, peerConversation.id, "宠物未读测试 4：补一条用于点通知");
        await desktop.waitForSelector(NOTIFICATION, { state: "visible", timeout: 20000 });
        await desktop.locator(NOTIFICATION).first().click({ timeout: 6000 });
        await desktop.waitForTimeout(1000);
        const openedName = await desktop.locator(".chat-name").first().innerText().catch(() => "");
        check(
          openedName.includes("苏晚"),
          "点通知气泡打开对应会话（苏晚）",
          `实际会话标题 ${openedName}`,
        );
        const badgeGone = await desktop
          .waitForFunction(
            (selector) => !document.querySelector(selector),
            BADGE,
            { timeout: 10000 },
          )
          .then(() => true)
          .catch(() => false);
        check(badgeGone, "打开会话后红点清零（未读数归零）");
      } catch (error) {
        check(
          false,
          "点通知气泡打开对应会话（苏晚）",
          `补发通知后点击失败：${error instanceof Error ? error.message : String(error)}`,
        );
        check(false, "打开会话后红点清零（未读数归零）", "通知点击链路中断");
      }
    } else {
      check(false, "点通知气泡打开对应会话（苏晚）", "通知气泡没有出现，无法点击");
      check(false, "打开会话后红点清零（未读数归零）", "通知气泡没有出现，无法点击");
    }
    await desktop.waitForTimeout(600);
  });

  // ---------- 3b. 回归 R1：卡片 / 菜单打开时来通知，不遮挡也不挡按钮 ----------
  await section("3b. R1 回归：卡片/菜单打开时来通知不遮挡按钮", async () => {
    await waitPetSpeechGone(desktop);

    // ---- R1a：快捷卡打开时来 1 条消息 ----
    await closePetPanels(desktop);
    await desktop.locator(".conversation", { hasText: "陈默" }).first().click();
    await desktop.waitForTimeout(700);
    await clickPet(desktop);
    await desktop.waitForSelector(CARD, { state: "visible", timeout: 8000 });
    await desktop.waitForTimeout(350);
    await apiSendText(peer.token, peerConversation.id, "R1 卡片打开时的新消息");
    const cardBadgeUpdated = await desktop
      .waitForFunction(
        (selector) => {
          const node = document.querySelector(selector);
          return Boolean(node && /\d/.test(node.textContent ?? ""));
        },
        BADGE,
        { timeout: 15000 },
      )
      .then(() => true)
      .catch(() => false);
    const cardBadgeText = await desktop
      .evaluate((selector) => document.querySelector(selector)?.textContent?.trim() ?? null, BADGE);
    check(
      cardBadgeUpdated && cardBadgeText === "1",
      "R1 卡片打开时新消息仍更新红点（未读数 1）",
      `badge=${cardBadgeText}`,
    );
    const cardCoverage = await measureCoverage(desktop, CARD, NOTIFICATION, [
      '[data-pet-action="reminders"]',
      '[data-pet-action="reply"]',
      '[data-testid="ai-pet-settings"]',
    ]);
    const cardButtonsOk = cardCoverage.results.every(
      (item) => item.exists && item.visible && item.hitInside,
    );
    const cardButtonsUncovered = cardCoverage.results.every((item) => !item.covered);
    check(
      cardButtonsOk,
      "R1 卡片打开时来通知：我的提醒/帮我回复/设置按钮仍完整可见可点",
      JSON.stringify(cardCoverage),
    );
    check(
      !cardCoverage.noticeVisible || cardButtonsUncovered,
      "R1 卡片打开时来通知：通知气泡不遮挡卡片按钮（允许实现选择不冒通知）",
      JSON.stringify(cardCoverage),
    );
    await snap(desktop, "r1-card-notification.png");
    // 清理：关卡片 → 打开苏晚会话把未读清零
    await desktop.keyboard.press("Escape");
    await desktop.waitForTimeout(250);
    await desktop.locator(".conversation", { hasText: "苏晚" }).first().click();
    await desktop.waitForTimeout(800);
    await waitPetSpeechGone(desktop);

    // ---- R1b：动作菜单打开时来 1 条消息 ----
    await closePetPanels(desktop);
    await desktop.locator(".conversation", { hasText: "陈默" }).first().click();
    await desktop.waitForTimeout(700);
    await openPetMenu(desktop);
    await desktop.waitForTimeout(300);
    await apiSendText(peer.token, peerConversation.id, "R1 菜单打开时的新消息");
    const menuBadgeUpdated = await desktop
      .waitForFunction(
        (selector) => {
          const node = document.querySelector(selector);
          return Boolean(node && /\d/.test(node.textContent ?? ""));
        },
        BADGE,
        { timeout: 15000 },
      )
      .then(() => true)
      .catch(() => false);
    const menuBadgeText = await desktop
      .evaluate((selector) => document.querySelector(selector)?.textContent?.trim() ?? null, BADGE);
    check(
      menuBadgeUpdated && menuBadgeText === "1",
      "R1 菜单打开时新消息仍更新红点（未读数 1）",
      `badge=${menuBadgeText}`,
    );
    const menuCoverage = await measureMenuItems(desktop);
    const enabledItems = menuCoverage.results.filter((item) => !item.disabled);
    const menuItemsOk =
      enabledItems.length >= 5 && enabledItems.every((item) => item.visible && item.hitInside);
    const menuItemsUncovered = enabledItems.every((item) => !item.covered);
    check(
      menuItemsOk,
      "R1 菜单打开时来通知：菜单项仍完整可见可点",
      JSON.stringify(menuCoverage),
    );
    check(
      !menuCoverage.noticeVisible || menuItemsUncovered,
      "R1 菜单打开时来通知：通知气泡不遮挡菜单项（允许实现选择不冒通知）",
      JSON.stringify(menuCoverage),
    );
    await snap(desktop, "r1-menu-notification.png");
    // 清理：Esc 关菜单 → 打开苏晚会话清未读
    await desktop.keyboard.press("Escape");
    await desktop.waitForTimeout(250);
    await closePetPanels(desktop);
    if (await isVisible(desktop, NOTIFICATION)) {
      await desktop.locator(NOTIFICATION).first().click({ timeout: 5000 }).catch(() => undefined);
      await desktop.waitForTimeout(800);
    }
    await desktop.locator(".conversation", { hasText: "苏晚" }).first().click();
    await desktop.waitForTimeout(800);

    // ---- R1c：通知气泡已经显示后再用指针打开卡片（「盖住卡片按钮」的另一种时序）----
    await closePetPanels(desktop);
    await desktop.locator(".conversation", { hasText: "陈默" }).first().click();
    await desktop.waitForTimeout(700);
    await waitPetSpeechGone(desktop);
    await apiSendText(peer.token, peerConversation.id, "R1c 通知先出现再开卡片");
    let noticeBeforeCard = true;
    try {
      await desktop.waitForSelector(NOTIFICATION, { state: "visible", timeout: 20000 });
    } catch {
      noticeBeforeCard = false;
    }
    check(noticeBeforeCard, "R1c 通知气泡先出现（延迟打开卡片回归的前置条件）");
    if (noticeBeforeCard) {
      await clickPet(desktop);
      await desktop.waitForSelector(CARD, { state: "visible", timeout: 6000 });
      await desktop.waitForTimeout(400);
      const noticeThenCard = await measureCoverage(desktop, CARD, NOTIFICATION, [
        '[data-pet-action="reminders"]',
        '[data-pet-action="reply"]',
        '[data-testid="ai-pet-settings"]',
      ]);
      const noticeThenCardButtonsOk = noticeThenCard.results.every(
        (item) => item.exists && item.visible && item.hitInside,
      );
      const noticeThenCardUncovered = noticeThenCard.results.every((item) => !item.covered);
      check(
        noticeThenCardButtonsOk,
        "R1c 通知已显示时打开卡片：卡片按钮仍完整可见可点",
        JSON.stringify(noticeThenCard),
      );
      check(
        !noticeThenCard.noticeVisible || noticeThenCardUncovered,
        "R1c 通知已显示时打开卡片：通知气泡不遮挡卡片按钮",
        JSON.stringify(noticeThenCard),
      );
      await snap(desktop, "r1c-notice-then-card.png");
      await desktop.keyboard.press("Escape");
      await desktop.waitForTimeout(250);
    }
    // 清理：打开苏晚会话清未读
    await closePetPanels(desktop);
    if (await isVisible(desktop, NOTIFICATION)) {
      await desktop.locator(NOTIFICATION).first().click({ timeout: 5000 }).catch(() => undefined);
      await desktop.waitForTimeout(800);
    }
    await desktop.locator(".conversation", { hasText: "苏晚" }).first().click();
    await desktop.waitForTimeout(800);
  });

  // ---------- 4. 菜单 / 睡眠 / 唤醒 ----------
  await section("4. 菜单与睡觉：右键菜单、睡 15 分钟、点击唤醒", async () => {
    await closePetPanels(desktop);
    await openPetMenu(desktop);
    check(await isVisible(desktop, MENU), "右键宠物出现动作菜单 [data-testid=ai-pet-menu]");
    const menuText = (await desktop.locator(MENU).first().innerText()).replace(/\s+/g, " ");
    for (const item of ["现在几点", "谁找我", "帮我回复", "藏起来"]) {
      check(menuText.includes(item), `动作菜单包含「${item}」`, menuText.slice(0, 220));
    }

    await clickText(desktop.locator(MENU), "睡 15 分钟");
    await desktop.waitForTimeout(700);
    const sleeping = await desktop.evaluate((selector) => {
      const node = document.querySelector(selector);
      return {
        quiet: node?.getAttribute("data-quiet") ?? null,
        expression: node?.getAttribute("data-expression") ?? null,
      };
    }, PET);
    check(sleeping.quiet === "true", "点「睡 15 分钟」后 data-quiet=true", JSON.stringify(sleeping));
    check(
      sleeping.expression === "sleepy",
      "睡觉时 data-expression=sleepy",
      JSON.stringify(sleeping),
    );

    // 点它唤醒
    await clickPet(desktop);
    const woke = await desktop
      .waitForFunction(
        (selector) => document.querySelector(selector)?.getAttribute("data-quiet") === "false",
        PET,
        { timeout: 6000 },
      )
      .then(() => true)
      .catch(() => false);
    check(woke, "点击睡觉中的宠物后唤醒（data-quiet=false）");
    await desktop.waitForTimeout(500);
    await closePetPanels(desktop);
  });

  // ---------- 5. 帮我回复 ----------
  await section("5. 帮我回复：3 条候选 → 填入草稿 → 直接发", async () => {
    await closePetPanels(desktop);
    // 打开和苏晚的会话（最后一条消息是苏晚发来的文本，满足「帮我回复」前提）。
    await desktop.locator(".conversation", { hasText: "苏晚" }).first().click();
    await desktop.waitForTimeout(800);
    const chatName = await desktop.locator(".chat-name").first().innerText().catch(() => "");
    check(chatName.includes("苏晚"), "已打开和苏晚的聊天", `实际 ${chatName}`);

    await openPetMenu(desktop);
    await clickText(desktop.locator(MENU), "帮我回复");
    let candidatesFound = true;
    try {
      await desktop.waitForSelector(REPLY_CANDIDATE, { state: "visible", timeout: 12000 });
    } catch {
      candidatesFound = false;
    }
    check(candidatesFound, "菜单「帮我回复」出现 AI 回复候选");
    if (!candidatesFound) throw new Error("候选没有出现，后续「填草稿 / 直接发」无法继续");

    const candidateCount = await desktop.locator(REPLY_CANDIDATE).count();
    check(candidateCount === 3, "候选数量为 3", `实际 ${candidateCount}`);
    const composeStub = desktop.aiPetStubs ?? { composeCalls: 0, composeBodies: [] };
    check(
      composeStub.composeCalls >= 1,
      "确实调用了 /api/ai/compose（stub 命中）",
      `composeCalls=${composeStub.composeCalls}`,
    );
    const composeMode = composeStub.composeBodies.at(-1)?.mode ?? null;
    check(
      composeMode === "reply",
      "调用 /api/ai/compose 时 mode=reply",
      `实际 mode=${JSON.stringify(composeStub.composeBodies.at(-1) ?? null)}`,
    );
    await snap(desktop, "desktop-reply.png");

    // 点第一条候选 → 聊天输入框 value 等于候选文案 + 聚焦
    await desktop.locator(REPLY_CANDIDATE).first().click({ timeout: 6000 });
    const draftFilled = await desktop
      .waitForFunction(
        (expected) => {
          const textarea = document.querySelector(".composer textarea");
          return Boolean(textarea && textarea.value === expected);
        },
        FIRST_CANDIDATE_TEXT,
        { timeout: 6000 },
      )
      .then(() => true)
      .catch(() => false);
    // ChatView 的 fill 监听在 requestAnimationFrame 里 focus（还会设置光标到末尾），
    // 所以 value 到位后要等焦点真正落进 textarea，不能同一帧立刻断言（否则是脚本误报）。
    const draftFocused = await desktop
      .waitForFunction(
        () => {
          const textarea = document.querySelector(".composer textarea");
          return Boolean(textarea && document.activeElement === textarea);
        },
        null,
        { timeout: 3000 },
      )
      .then(() => true)
      .catch(() => false);
    const draftState = await desktop.evaluate(() => {
      const textarea = document.querySelector(".composer textarea");
      return {
        value: textarea?.value ?? null,
        focused: document.activeElement === textarea,
        activeTestId: document.activeElement?.getAttribute?.("data-testid") ?? null,
      };
    });
    check(draftFilled, "点候选后聊天输入框 value 等于候选文案", JSON.stringify(draftState));
    check(
      draftFocused && draftState.focused,
      "填入草稿后输入框获得焦点",
      JSON.stringify(draftState),
    );

    // 点「直接发」→ 聊天记录里出现该文案
    await desktop.locator(REPLY_SEND).first().click({ timeout: 6000 });
    const sent = await desktop
      .waitForFunction(
        (expected) =>
          Array.from(document.querySelectorAll(".message-text")).some((node) =>
            (node.textContent ?? "").includes(expected),
          ),
        FIRST_CANDIDATE_TEXT,
        { timeout: 12000 },
      )
      .then(() => true)
      .catch(() => false);
    check(sent, "点「直接发」后聊天记录里出现候选文案", `文案：${FIRST_CANDIDATE_TEXT}`);
    await desktop.waitForTimeout(500);
    await closePetPanels(desktop);
  });

  // ---------- 6. 隐藏 / 唤醒 ----------
  await section("6. 藏起来 / 唤醒胶囊", async () => {
    await closePetPanels(desktop);
    await openPetMenu(desktop);
    await clickText(desktop.locator(MENU), "藏起来");
    await desktop.waitForTimeout(700);
    check(!(await isPetVisible(desktop)), "点「藏起来」后宠物消失");
    let restoreVisible = true;
    try {
      await desktop.waitForSelector(RESTORE, { state: "visible", timeout: 5000 });
    } catch {
      restoreVisible = false;
    }
    check(restoreVisible, "隐藏后出现唤醒胶囊 [data-testid=ai-pet-restore]");
    if (restoreVisible) {
      await snap(desktop, "desktop-hidden.png");
      // 唤醒胶囊带 3.2s 无限浮动动画（aiPet.css ai-pet-float），Playwright 的
      // 「element is stable」等待永远过不了——这是断言方式问题，不是胶囊不可点。
      // 用 force 点击跳过稳定性等待；若浮动导致点偏就退回 DOM click。
      const restoreButton = desktop.locator(RESTORE).first();
      try {
        await restoreButton.click({ force: true, timeout: 5000 });
      } catch {
        await desktop.evaluate((selector) => {
          document.querySelector(selector)?.click();
        }, RESTORE);
      }
      await desktop.waitForSelector(PET, { state: "visible", timeout: 5000 });
      check(await isPetVisible(desktop), "点唤醒胶囊后宠物恢复");
      const stored = await readStoredPet(desktop, storageKey);
      check(
        stored?.hidden === false,
        "唤醒后 localStorage 写回 hidden=false",
        JSON.stringify(stored),
      );
    } else {
      check(false, "点唤醒胶囊后宠物恢复", "唤醒胶囊没有出现");
    }
    await closePetPanels(desktop);
  });

  // ---------- 7. 层级：设置弹窗 ----------
  await section("7. 层级：设置弹窗打开时宠物在遮罩下、不挡弹窗", async () => {
    await closePetPanels(desktop);
    await desktop.locator(".sidebar-foot .me-button").click({ timeout: 8000 });
    await desktop.waitForSelector(".modal-overlay .modal-card", { timeout: 8000 });
    const layer = await desktop.evaluate((selector) => {
      const pet = document.querySelector(selector);
      const overlay = document.querySelector(".modal-overlay");
      const card = document.querySelector(".modal-overlay .modal-card");
      const effectiveZ = (node) => {
        let current = node;
        while (current && current !== document.body) {
          const style = getComputedStyle(current);
          if (style.position !== "static" && style.zIndex !== "auto") {
            return Number.parseInt(style.zIndex, 10);
          }
          current = current.parentElement;
        }
        return null;
      };
      const petBox = pet?.getBoundingClientRect();
      const cardBox = card?.getBoundingClientRect();
      const petCenter = petBox
        ? { x: petBox.left + petBox.width / 2, y: petBox.top + petBox.height / 2 }
        : null;
      const hitAtPet = petCenter ? document.elementFromPoint(petCenter.x, petCenter.y) : null;
      const cardCenter = cardBox
        ? { x: cardBox.left + cardBox.width / 2, y: cardBox.top + cardBox.height / 2 }
        : null;
      const hitAtCard = cardCenter
        ? document.elementFromPoint(cardCenter.x, cardCenter.y)
        : null;
      return {
        petMounted: Boolean(pet),
        petZ: effectiveZ(pet),
        overlayZ: effectiveZ(overlay),
        overlayDisplay: overlay ? getComputedStyle(overlay).display : null,
        petCovered: Boolean(
          pet && hitAtPet && hitAtPet !== pet && !pet.contains(hitAtPet) && !hitAtPet.contains(pet),
        ),
        hitAtPetTag:
          hitAtPet?.tagName ??
          (hitAtPet === overlay ? "modal-overlay" : null),
        cardHitInside: Boolean(
          card && hitAtCard && (hitAtCard === card || card.contains(hitAtCard)),
        ),
      };
    }, PET);
    check(layer.petMounted, "设置弹窗打开时宠物仍挂载（不卸载）");
    check(
      layer.overlayZ !== null && layer.petZ !== null && layer.overlayZ > layer.petZ,
      "宠物层级（z-index）低于弹窗遮罩",
      JSON.stringify({ petZ: layer.petZ, overlayZ: layer.overlayZ }),
    );
    check(
      layer.petCovered,
      "宠物中心点被遮罩覆盖（不在弹窗卡片 / 遮罩之上）",
      JSON.stringify(layer),
    );
    check(layer.cardHitInside, "弹窗卡片中心点可命中弹窗内容（没被宠物挡住）", JSON.stringify(layer));
    await snap(desktop, "desktop-settings-layer.png");

    // 弹窗内容真的可点：点关闭按钮
    await desktop.locator('.modal-card button[aria-label="关闭"]').first().click({ timeout: 6000 });
    const modalClosed = await desktop
      .waitForFunction(() => !document.querySelector(".modal-overlay"), null, { timeout: 5000 })
      .then(() => true)
      .catch(() => false);
    check(modalClosed, "弹窗内容可点击（点关闭按钮成功关闭）");
    check(await isPetVisible(desktop), "关闭弹窗后宠物仍可见");
  });

  // ---------- 8. 无障碍 ----------
  await section("8. 无障碍：Tab 聚焦宠物、Enter 开卡、Esc 关闭并回焦", async () => {
    await closePetPanels(desktop);
    const a11y = await desktop.evaluate((selector) => {
      const node = document.querySelector(selector);
      return {
        role: node?.getAttribute("role") ?? null,
        tabIndex: node?.tabIndex ?? null,
        ariaLabel: node?.getAttribute("aria-label") ?? null,
      };
    }, PET);
    check(a11y.role === "button", "宠物 role=button", JSON.stringify(a11y));
    check(a11y.tabIndex === 0, "宠物 tabIndex=0（可被 Tab 聚焦）", JSON.stringify(a11y));
    check(
      typeof a11y.ariaLabel === "string" && a11y.ariaLabel.length > 0,
      "宠物有 aria-label",
      JSON.stringify(a11y),
    );

    await desktop.evaluate(() => {
      document.body.tabIndex = -1;
      document.body.focus();
    });
    let focusedPet = false;
    let tabPresses = 0;
    for (let index = 0; index < 240; index += 1) {
      await desktop.keyboard.press("Tab");
      tabPresses += 1;
      const isPet = await desktop.evaluate((selector) => {
        const active = document.activeElement;
        return Boolean(
          active &&
            (active.getAttribute("data-testid") === "ai-pet" ||
              active.closest?.(selector)),
        );
      }, PET);
      if (isPet) {
        focusedPet = true;
        break;
      }
    }
    check(focusedPet, `Tab 能聚焦到宠物（按了 ${tabPresses} 次）`);

    await desktop.keyboard.press("Enter");
    await desktop.waitForSelector(CARD, { state: "visible", timeout: 6000 });
    check(await isVisible(desktop, CARD), "聚焦后按 Enter 打开快捷卡");
    const cardRole = await desktop.locator(CARD).first().getAttribute("role");
    check(cardRole === "dialog", "快捷卡 role=dialog", `实际 role=${cardRole}`);
    const focusInCard = await desktop
      .waitForFunction(
        (selector) => {
          const card = document.querySelector('[data-testid="ai-pet-card"]');
          const active = document.activeElement;
          return Boolean(card && active && (active === card || card.contains(active)));
        },
        PET,
        { timeout: 3000 },
      )
      .then(() => true)
      .catch(() => false);
    check(focusInCard, "键盘打开时焦点进入卡片（第一个按钮）");

    await desktop.keyboard.press("Escape");
    const cardClosed = await desktop
      .waitForFunction(
        (selector) => {
          const node = document.querySelector('[data-testid="ai-pet-card"]');
          if (!node) return true;
          const style = getComputedStyle(node);
          return style.display === "none" || style.visibility === "hidden";
        },
        PET,
        { timeout: 4000 },
      )
      .then(() => true)
      .catch(() => false);
    check(cardClosed, "Esc 关闭快捷卡");
    const focusBack = await desktop
      .waitForFunction(
        () => document.activeElement?.getAttribute?.("data-testid") === "ai-pet",
        null,
        { timeout: 4000 },
      )
      .then(() => true)
      .catch(() => false);
    check(focusBack, "Esc 关闭后焦点回到宠物");
    await closePetPanels(desktop);
  });

  // ---------- 9. 拖动 / 持久化 / clamp（放最后，避免拖到角落影响前面点击） ----------
  await section("9. 拖动：位置变化、reload 保留、拖到边缘 clamp", async () => {
    await closePetPanels(desktop);
    const before = await petRect(desktop);
    check(Boolean(before), "拖动前宠物可见");
    await dragPetTo(desktop, 420, 300);
    const moved = await petRect(desktop);
    check(rectMoved(before, moved) > 40, "拖动后宠物位置发生变化", JSON.stringify({ before, moved }));

    const stored = await readStoredPet(desktop, storageKey);
    check(
      Boolean(stored) && stored.v === 1 && typeof stored.pos?.x === "number" && typeof stored.pos?.y === "number",
      "localStorage 写入 paopao-ai-pet-v1:<userId> 的归一化位置",
      JSON.stringify(stored),
    );
    check(
      Boolean(stored) &&
        stored.pos.x >= 0 &&
        stored.pos.x <= 1 &&
        stored.pos.y >= 0 &&
        stored.pos.y <= 1,
      "持久化位置是 0..1 的归一化比例",
      JSON.stringify(stored?.pos ?? null),
    );
    await snap(desktop, "desktop-dragged.png");

    // reload 后位置保留
    await desktop.reload({ waitUntil: "domcontentloaded" });
    await desktop.waitForSelector(PET, { timeout: 20000 });
    await desktop.waitForTimeout(900);
    const afterReload = await petRect(desktop);
    const reloadKept =
      afterReload &&
      Math.abs(afterReload.x - moved.x) <= 3 &&
      Math.abs(afterReload.y - moved.y) <= 3;
    check(reloadKept, "刷新后宠物位置保留（差值 ≤3px）", JSON.stringify({ moved, afterReload }));

    // 拖到左上角外侧 → clamp 回可视区
    await dragPetTo(desktop, 4, 4);
    const clamped = await petRect(desktop);
    const viewport = await desktop.evaluate(() => ({ w: innerWidth, h: innerHeight }));
    check(
      Boolean(clamped) &&
        clamped.x >= -1 &&
        clamped.y >= -1 &&
        clamped.right <= viewport.w + 1 &&
        clamped.bottom <= viewport.h + 1,
      "拖到视口边缘外会被 clamp 回可视区，不会拖丢",
      JSON.stringify({ clamped, viewport }),
    );
    check(await isPetVisible(desktop), "clamp 后宠物仍可见");
  });

  // =========================================================================
  // 减少动态效果
  // =========================================================================
  await section("10. 减少动态效果（prefers-reduced-motion: reduce）", async () => {
    const reduced = await openApp(browser, {
      token: me.token,
      userId: meUserId,
      petState: seedPetStateRoamOff(),
      voiceState: seedPetVoiceStateOff(),
      label: "reduced-motion",
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 1,
      appearance: "light",
      reducedMotion: "reduce",
    });
    try {
      check(await isPetVisible(reduced), "reducedMotion=reduce 下宠物仍渲染");
      const motion = await reduced.evaluate((selector) => {
        const pet = document.querySelector(selector);
        const nodes = new Set();
        // 动画可能挂在 `[data-testid=ai-pet]` 按钮、它的 `.ai-pet` 固定层或角色 SVG 上，
        // 三层都收进来，避免只查按钮漏掉无限循环的悬浮 / 粒子。
        const layer = pet?.closest(".ai-pet") ?? pet?.parentElement ?? null;
        if (layer) {
          nodes.add(layer);
          layer.querySelectorAll("*").forEach((node) => nodes.add(node));
        }
        if (pet) nodes.add(pet);
        document.querySelectorAll(".pet-mascot").forEach((node) => nodes.add(node));
        const offenders = [];
        for (const node of nodes) {
          const style = getComputedStyle(node);
          const durations = style.animationDuration
            .split(",")
            .map((value) => Number.parseFloat(value) || 0);
          const iterations = style.animationIterationCount.split(",").map((value) => value.trim());
          const infinite = iterations.some((value) => value === "infinite");
          const maxDuration = Math.max(...durations, 0);
          if (infinite && maxDuration > 0.01) {
            offenders.push({
              className: String(node.className ?? "").slice(0, 120),
              animationName: style.animationName,
              animationDuration: style.animationDuration,
            });
          }
        }
        return { nodeCount: nodes.size, offenders: offenders.slice(0, 6), offenderCount: offenders.length };
      }, PET);
      check(
        motion.offenderCount === 0,
        "reduce 下宠物子树没有仍在无限循环的动画",
        JSON.stringify(motion),
      );
      await snap(reduced, "reduced-motion.png");
    } finally {
      await reduced.close().catch(() => undefined);
    }
  });

  // =========================================================================
  // 手机 390×844
  // =========================================================================
  await section("11. 手机 390×844：宠物可见、卡片底部浮层、软键盘隐藏", async () => {
    const mobile = await openApp(browser, {
      token: me.token,
      userId: meUserId,
      petState: seedPetStateRoamOff(),
      voiceState: seedPetVoiceStateOff(),
      label: "mobile",
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 3,
      appearance: "light",
      isMobile: true,
      hasTouch: true,
    });
    try {
      check(await isPetVisible(mobile), "手机端宠物可见");
      const metrics = await mobile.evaluate((selector) => {
        const pet = document.querySelector(selector);
        const box = pet?.getBoundingClientRect();
        const tabs = document.querySelector(".sidebar-tabs");
        const tabBox = tabs?.getBoundingClientRect();
        return {
          overflowX: document.documentElement.scrollWidth > window.innerWidth + 1,
          innerWidth: window.innerWidth,
          innerHeight: window.innerHeight,
          scrollWidth: document.documentElement.scrollWidth,
          petBox: box
            ? { x: box.x, y: box.y, width: box.width, height: box.height, right: box.right, bottom: box.bottom }
            : null,
          tabBarTop: tabBox ? Math.round(tabBox.top) : null,
        };
      }, PET);
      check(!metrics.overflowX, "手机端不横向溢出", JSON.stringify(metrics));
      check(
        Boolean(metrics.petBox) &&
          metrics.petBox.height >= 40 &&
          metrics.petBox.height <= 140 &&
          metrics.petBox.width >= 32,
        "手机端宠物大小合理（默认 56/68/80px 档）",
        JSON.stringify(metrics.petBox),
      );
      check(
        Boolean(metrics.petBox) &&
          metrics.petBox.x >= -1 &&
          metrics.petBox.right <= metrics.innerWidth + 1 &&
          metrics.petBox.bottom <= metrics.innerHeight + 1,
        "手机端宠物完整在视口内",
        JSON.stringify(metrics.petBox),
      );
      if (metrics.tabBarTop !== null && metrics.petBox) {
        check(
          metrics.petBox.bottom <= metrics.tabBarTop + 2,
          "手机端宠物不遮挡底部标签栏",
          JSON.stringify({ petBottom: metrics.petBox.bottom, tabBarTop: metrics.tabBarTop }),
        );
      } else {
        check(false, "手机端宠物不遮挡底部标签栏", "找不到 .sidebar-tabs");
      }

      await mobile.locator(PET).first().click({ timeout: 6000 });
      await mobile.waitForSelector(CARD, { state: "visible", timeout: 8000 });
      check(await isVisible(mobile, CARD), "手机端点宠物出现快捷卡");
      const cardMetrics = await mobile.evaluate(() => {
        const card = document.querySelector('[data-testid="ai-pet-card"]');
        const box = card?.getBoundingClientRect();
        const tabs = document.querySelector(".sidebar-tabs");
        const tabBox = tabs?.getBoundingClientRect();
        return {
          box: box
            ? { x: box.x, y: box.y, width: box.width, height: box.height, right: box.right, bottom: box.bottom }
            : null,
          innerWidth: window.innerWidth,
          innerHeight: window.innerHeight,
          tabBarTop: tabBox ? Math.round(tabBox.top) : null,
        };
      });
      check(
        Boolean(cardMetrics.box) &&
          cardMetrics.box.x >= -1 &&
          cardMetrics.box.right <= cardMetrics.innerWidth + 1,
        "手机端卡片不横向溢出",
        JSON.stringify(cardMetrics),
      );
      check(
        Boolean(cardMetrics.box) && cardMetrics.box.width >= cardMetrics.innerWidth - 60,
        "手机端卡片是接近全宽的底部浮层",
        JSON.stringify(cardMetrics.box),
      );
      check(
        Boolean(cardMetrics.box) &&
          cardMetrics.box.bottom <= cardMetrics.innerHeight + 1 &&
          cardMetrics.box.bottom >= cardMetrics.innerHeight - 240,
        "手机端卡片贴底部（bottom 浮层）",
        JSON.stringify(cardMetrics.box),
      );
      if (cardMetrics.tabBarTop !== null && cardMetrics.box) {
        check(
          cardMetrics.box.bottom <= cardMetrics.tabBarTop + 2,
          "手机端卡片在底部标签栏上方",
          JSON.stringify({ cardBottom: cardMetrics.box.bottom, tabBarTop: cardMetrics.tabBarTop }),
        );
      } else {
        check(false, "手机端卡片在底部标签栏上方", "找不到 .sidebar-tabs");
      }
      await snap(mobile, "mobile-card.png");

      // 软键盘：html[data-keyboard="open"] 时宠物淡出并禁用点击
      await closePetPanels(mobile);
      await mobile.evaluate(() => {
        document.documentElement.dataset.keyboard = "open";
      });
      await mobile.waitForTimeout(400);
      const keyboardState = await mobile.evaluate((selector) => {
        const pet = document.querySelector(selector);
        if (!pet) return { mounted: false };
        // 淡出 / 禁用点击可能写在 `.ai-pet` 根层（父级 opacity 不会出现在按钮的
        // computed opacity 上），所以根层和按钮都读一遍。
        const layer = pet.closest(".ai-pet") ?? pet;
        const style = getComputedStyle(layer);
        const hitStyle = getComputedStyle(pet);
        return {
          mounted: true,
          layerOpacity: style.opacity,
          layerVisibility: style.visibility,
          layerDisplay: style.display,
          layerPointerEvents: style.pointerEvents,
          hitOpacity: hitStyle.opacity,
          hitVisibility: hitStyle.visibility,
          hitPointerEvents: hitStyle.pointerEvents,
        };
      }, PET);
      const hiddenByKeyboard =
        !keyboardState.mounted ||
        keyboardState.layerDisplay === "none" ||
        keyboardState.layerVisibility === "hidden" ||
        keyboardState.hitVisibility === "hidden" ||
        Number.parseFloat(keyboardState.layerOpacity ?? "1") <= 0.05 ||
        Number.parseFloat(keyboardState.hitOpacity ?? "1") <= 0.05 ||
        keyboardState.layerPointerEvents === "none" ||
        keyboardState.hitPointerEvents === "none";
      check(
        hiddenByKeyboard,
        "软键盘打开（html[data-keyboard=open]）时宠物隐藏 / 禁用点击",
        JSON.stringify(keyboardState),
      );
      await mobile.evaluate(() => {
        delete document.documentElement.dataset.keyboard;
      });
      await mobile.waitForTimeout(400);
      const restoredState = await mobile.evaluate((selector) => {
        const pet = document.querySelector(selector);
        if (!pet) return null;
        const layer = pet.closest(".ai-pet") ?? pet;
        const style = getComputedStyle(layer);
        const hitStyle = getComputedStyle(pet);
        return {
          layerOpacity: style.opacity,
          layerPointerEvents: style.pointerEvents,
          hitOpacity: hitStyle.opacity,
          hitVisibility: hitStyle.visibility,
          hitPointerEvents: hitStyle.pointerEvents,
        };
      }, PET);
      check(
        Boolean(restoredState) &&
          Number.parseFloat(restoredState.layerOpacity) > 0.5 &&
          Number.parseFloat(restoredState.hitOpacity) > 0.5 &&
          restoredState.hitVisibility !== "hidden" &&
          restoredState.hitPointerEvents !== "none",
        "软键盘收起后宠物恢复可点",
        JSON.stringify(restoredState),
      );
    } finally {
      await mobile.close().catch(() => undefined);
    }
  });

  // =========================================================================
  // 深色模式截图
  // =========================================================================
  await section("12. 深色模式", async () => {
    const dark = await openApp(browser, {
      token: me.token,
      userId: meUserId,
      petState: seedPetStateRoamOff(),
      voiceState: seedPetVoiceStateOff(),
      label: "dark",
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 2,
      appearance: "dark",
    });
    try {
      const appearance = await dark.evaluate(() => document.documentElement.dataset.appearance ?? null);
      check(appearance === "dark", "深色模式已生效（html[data-appearance=dark]）", `实际 ${appearance}`);
      check(await isPetVisible(dark), "深色模式下宠物可见");
      await dark.locator(PET).first().click({ timeout: 6000 });
      await dark.waitForSelector(CARD, { state: "visible", timeout: 8000 });
      check(await isVisible(dark, CARD), "深色模式下快捷卡可见");
      await snap(dark, "dark-mode.png");
    } finally {
      await dark.close().catch(() => undefined);
    }
  });

  // =========================================================================
  // 回归 R3：全新登录不冒「历史提醒到点」通知（P2）；真实新消息仍要冒泡
  // =========================================================================
  await section("12b. R3 回归：全新登录历史提醒不冒泡、新消息仍冒泡", async () => {
    const fresh = await openApp(browser, {
      token: me.token,
      userId: meUserId,
      petState: seedPetStateRoamOff(),
      voiceState: seedPetVoiceStateOff(),
      label: "fresh-login",
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 1,
      appearance: "light",
    });
    try {
      const earlyNotice = await fresh
        .waitForFunction(
          (selector) => {
            const node = document.querySelector(selector);
            if (!node) return false;
            const style = getComputedStyle(node);
            const box = node.getBoundingClientRect();
            return (
              style.display !== "none" &&
              style.visibility !== "hidden" &&
              Number.parseFloat(style.opacity || "1") > 0.05 &&
              box.width > 0 &&
              box.height > 0
            );
          },
          NOTIFICATION,
          { timeout: 3500 },
        )
        .then(() => true)
        .catch(() => false);
      check(
        !earlyNotice,
        "R3 全新登录 3.5 秒内不冒历史提醒 / 历史消息通知（P2 回归）",
        earlyNotice ? "登录后立刻出现了 [data-testid=ai-pet-notification]" : "",
      );
      if (earlyNotice) await snap(fresh, "r3-historical-notice.png");
      // 红点 / 提醒数量仍显示（不能靠吞掉历史通知把红点也关了）
      const bellText = await fresh
        .locator(".reminder-bell-badge")
        .first()
        .innerText()
        .catch(() => "");
      const bellNumber = Number(String(bellText).replace(/\D/g, "")) || 0;
      check(
        bellNumber > 0,
        "R3 全新登录后铃铛未读红点仍显示（历史公告未被吞掉）",
        `bell=${bellText}`,
      );
      await closePetPanels(fresh);
      await waitPetSpeechGone(fresh);
      await clickPet(fresh);
      await fresh.waitForSelector(CARD, { state: "visible", timeout: 8000 });
      const reminderEntry = await fresh.evaluate(() => {
        const button = document.querySelector('[data-pet-action="reminders"]');
        return {
          exists: Boolean(button),
          text: button?.innerText?.replace(/\s+/g, " ").trim() ?? null,
          count: button?.querySelector(".ai-pet-grid-count")?.textContent?.trim() ?? null,
        };
      });
      check(
        reminderEntry.exists && Boolean(reminderEntry.count),
        "R3 卡片「我的提醒」入口 / 数量仍显示",
        JSON.stringify(reminderEntry),
      );
      await closePetPanels(fresh);
      // 真实新消息仍应冒泡：切到陈默，让苏晚发一条
      await fresh.locator(".conversation", { hasText: "陈默" }).first().click();
      await fresh.waitForTimeout(700);
      await apiSendText(
        peer.token,
        peerConversation.id,
        `R3 新消息 ${Date.now().toString().slice(-6)}`,
      );
      const newNotice = await fresh
        .waitForSelector(NOTIFICATION, { state: "visible", timeout: 20000 })
        .then(() => true)
        .catch(() => false);
      check(newNotice, "R3 真实新消息仍会触发通知气泡（不是把通知整体关掉）");
      if (newNotice) {
        await snap(fresh, "r3-new-message-notification.png");
        await fresh.locator(NOTIFICATION).first().click({ timeout: 5000 }).catch(() => undefined);
        await fresh.waitForTimeout(800);
      }
      await closePetPanels(fresh);
    } finally {
      await fresh.close().catch(() => undefined);
    }
  });

  // =========================================================================
  // v2 §14.4 A/B：桌面默认会动 + 漫游不挡操作
  // =========================================================================
  let roamPage = null;
  await section("13. v2-A/B 漫游：默认会动、滑翔契约、不挡输入区/发送/快捷栏", async () => {
    // 关键：这个 context **不 seed** petState → 缺省桌面默认开启漫游。
    roamPage = await openApp(browser, {
      token: me.token,
      userId: meUserId,
      petState: null,
      voiceState: seedPetVoiceStateOff(),
      label: "roam",
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 2,
      appearance: "light",
    });
    const layer = await aiPetLayerState(roamPage);
    check(layer.layerFound, "v2 宠物常驻层 .ai-pet 存在");
    check(
      layer.roaming === "true",
      "A 桌面端默认 data-roaming=true",
      JSON.stringify(layer),
    );
    const glidingSeenPromise = roamPage
      .waitForFunction(
        () => {
          const layerNode = document.querySelector(".ai-pet");
          const mascotNode = document.querySelector(".pet-mascot");
          return (
            layerNode?.getAttribute("data-gliding") === "true" ||
            mascotNode?.getAttribute("data-gliding") === "true"
          );
        },
        null,
        { timeout: 14000 },
      )
      .then(() => true)
      .catch(() => false);
    const facingSeenPromise = roamPage
      .waitForFunction(
        () => ["left", "right"].includes(document.querySelector(".pet-mascot")?.getAttribute("data-facing") ?? ""),
        null,
        { timeout: 14000 },
      )
      .then(() => true)
      .catch(() => false);
    const movement = await waitForRoamMovement(roamPage, { timeout: 10000, minDistance: 30 });
    check(
      movement.moved,
      "A 桌面登录后 10s 内宠物自行移动（位移 ≥30px）",
      JSON.stringify({
        moved: movement.moved,
        elapsed: movement.elapsed,
        distance: movement.distance,
        from: movement.from,
        to: movement.to,
      }),
    );
    check(
      movement.insideShell,
      "A 漫游期间宠物始终在 .app-shell 内",
      JSON.stringify((movement.samples ?? []).filter((sample) => !sample.insideShell).slice(0, 5)),
    );
    const glidingSeen = await glidingSeenPromise;
    const facingSeen = await facingSeenPromise;
    check(glidingSeen, "A 滑翔时 data-gliding=true 出现过（§14.3 契约）");
    check(facingSeen, "A 滑翔时 .pet-mascot[data-facing=left|right] 出现过（§14.3 契约）");
    await snap(roamPage, "v2-roam-moved.png");

    // B：连续 20 次采样不覆盖输入区 / 发送按钮 / 底部快捷栏
    const safety = await sampleRoamSafety(roamPage, { samples: 20, interval: 350 });
    const safetyViolations = safety.filter((sample) => !sample.pet || sample.overlaps.length > 0);
    check(
      safetyViolations.length === 0,
      "B 连续 20 次采样：宠物矩形与输入区/发送按钮/底部快捷栏无重叠",
      JSON.stringify(safetyViolations.slice(0, 4)),
    );
    await snap(roamPage, "v2-roam-safe-zones.png");
  });

  // =========================================================================
  // v2 §14.4 C：暂停优先级（卡片 / 悬停 / 输入框聚焦）
  // =========================================================================
  await section("14. v2-C 漫游暂停：卡片打开 / 悬停 / 输入框聚焦 3 秒不动", async () => {
    if (!roamPage) {
      check(false, "v2-C 漫游暂停前置页面存在", "漫游页面未创建");
      return;
    }
    await moveMouseAwayFromPet(roamPage);
    await closePetPanels(roamPage);
    await blurActive(roamPage);
    // C1：打开快捷卡
    const hoveredForCard = await hoverPet(roamPage);
    check(hoveredForCard, "C 悬停能定住宠物（用于打开卡片）");
    await clickRoamingPet(roamPage);
    await roamPage.waitForSelector(CARD, { state: "visible", timeout: 8000 });
    const cardPause = await waitStable(roamPage, { duration: 3000, settleTimeout: 3200 });
    check(cardPause.stable, "C1 打开快捷卡后 3 秒内位置不变", JSON.stringify(cardPause));
    await snap(roamPage, "v2-roam-paused-card.png");
    await closePetPanels(roamPage);
    await moveMouseAwayFromPet(roamPage);
    // C2：鼠标悬停
    const hovered = await hoverPet(roamPage);
    check(hovered, "C 指针能持续悬停在宠物上");
    const hoverPause = await waitStable(roamPage, { duration: 3000, settleTimeout: 3200 });
    check(hoverPause.stable, "C2 鼠标悬停 3 秒内位置不变", JSON.stringify(hoverPause));
    await moveMouseAwayFromPet(roamPage);
    // C3：输入框聚焦（用户正在打字优先）
    const focused = await focusComposer(roamPage);
    check(focused, "C 聊天输入框可以聚焦");
    const inputPause = await waitStable(roamPage, { duration: 3000, settleTimeout: 3200 });
    check(inputPause.stable, "C3 输入框聚焦 3 秒内位置不变", JSON.stringify(inputPause));
    await blurActive(roamPage);
    await moveMouseAwayFromPet(roamPage);
  });

  // =========================================================================
  // v2 §14.4 E：自由活动开关（设置卡 + 动作菜单）
  // =========================================================================
  await section("15. v2-E 自由活动开关：设置卡与动作菜单都能关/开", async () => {
    if (!roamPage) {
      check(false, "v2-E 开关前置页面存在", "漫游页面未创建");
      return;
    }
    await moveMouseAwayFromPet(roamPage);
    await closePetPanels(roamPage);
    await blurActive(roamPage);

    // ---- E1：设置卡「自由活动」关闭 ----
    await hoverPet(roamPage);
    await clickRoamingPet(roamPage);
    await roamPage.waitForSelector(CARD, { state: "visible", timeout: 8000 });
    await roamPage.locator(CARD).first().locator('[data-testid="ai-pet-settings"]').first().click({
      timeout: 6000,
    });
    await roamPage.waitForTimeout(400);
    const toggleOff = await toggleRoamInSettings(roamPage);
    check(toggleOff.ok, "E 设置卡存在「自由活动」开关", JSON.stringify(toggleOff));
    const offState = await aiPetLayerState(roamPage);
    check(
      offState.roaming === "false",
      "E 关闭「自由活动」后 data-roaming=false",
      JSON.stringify(offState),
    );
    const offStored = await readStoredPet(roamPage, storageKey);
    check(offStored?.roam === false, "E 关闭后 localStorage roam=false", JSON.stringify(offStored));
    await snap(roamPage, "v2-roam-toggle.png");
    await closePetPanels(roamPage);
    await moveMouseAwayFromPet(roamPage);
    await blurActive(roamPage);
    const offPause = await waitStable(roamPage, { duration: 6000, settleTimeout: 2600 });
    check(offPause.stable, "E 关闭自由活动后 6 秒内位置不变", JSON.stringify(offPause));

    // ---- E2：设置卡重新打开 → 恢复漫游 ----
    await hoverPet(roamPage);
    await clickRoamingPet(roamPage);
    await roamPage.waitForSelector(CARD, { state: "visible", timeout: 8000 });
    await roamPage.locator(CARD).first().locator('[data-testid="ai-pet-settings"]').first().click({
      timeout: 6000,
    });
    await roamPage.waitForTimeout(400);
    const toggleOn = await toggleRoamInSettings(roamPage);
    check(toggleOn.ok, "E 设置卡「自由活动」可再次打开", JSON.stringify(toggleOn));
    const onState = await aiPetLayerState(roamPage);
    check(onState.roaming === "true", "E 重新打开后 data-roaming=true", JSON.stringify(onState));
    await closePetPanels(roamPage);
    await moveMouseAwayFromPet(roamPage);
    const resumed = await waitForRoamMovement(roamPage, { timeout: 12000, minDistance: 30 });
    check(
      resumed.moved,
      "E 重新打开自由活动后恢复自行移动",
      JSON.stringify({ moved: resumed.moved, elapsed: resumed.elapsed, distance: resumed.distance }),
    );

    // ---- E3：动作菜单「自由活动 / 停在原地」----
    await hoverPet(roamPage);
    const menuRect = await petAnchorRect(roamPage);
    await roamPage.mouse.click(menuRect.x + menuRect.width / 2, menuRect.y + menuRect.height / 2, {
      button: "right",
    });
    await roamPage.waitForSelector(MENU, { state: "visible", timeout: 6000 });
    await snap(roamPage, "v2-roam-menu.png");
    const menuOff = await toggleRoamInMenu(roamPage);
    check(
      menuOff.ok,
      "E 动作菜单含「自由活动 / 停在原地」项",
      JSON.stringify(menuOff),
    );
    const afterMenuOff = await aiPetLayerState(roamPage);
    check(
      afterMenuOff.roaming === "false",
      "E 动作菜单关闭自由活动后 data-roaming=false",
      JSON.stringify(afterMenuOff),
    );
    await moveMouseAwayFromPet(roamPage);
    const menuOffPause = await waitStable(roamPage, { duration: 6000, settleTimeout: 2600 });
    check(menuOffPause.stable, "E 动作菜单关闭后 6 秒内位置不变", JSON.stringify(menuOffPause));
    // 菜单重新打开
    await hoverPet(roamPage);
    const menuRect2 = await petAnchorRect(roamPage);
    await roamPage.mouse.click(
      menuRect2.x + menuRect2.width / 2,
      menuRect2.y + menuRect2.height / 2,
      { button: "right" },
    );
    await roamPage.waitForSelector(MENU, { state: "visible", timeout: 6000 });
    const menuOn = await toggleRoamInMenu(roamPage);
    check(menuOn.ok, "E 动作菜单可重新打开自由活动", JSON.stringify(menuOn));
    const afterMenuOn = await aiPetLayerState(roamPage);
    check(
      afterMenuOn.roaming === "true",
      "E 动作菜单重新打开后 data-roaming=true",
      JSON.stringify(afterMenuOn),
    );
    await moveMouseAwayFromPet(roamPage);
    const resumedByMenu = await waitForRoamMovement(roamPage, { timeout: 12000, minDistance: 30 });
    check(
      resumedByMenu.moved,
      "E 动作菜单重新打开后恢复自行移动",
      JSON.stringify({
        moved: resumedByMenu.moved,
        elapsed: resumedByMenu.elapsed,
        distance: resumedByMenu.distance,
      }),
    );
  });

  // =========================================================================
  // v2 §14.4 D：用户拖动优先（20s 冷却）
  // =========================================================================
  await section("16. v2-D 用户拖动后 5 秒内不再自行移动（20s 冷却）", async () => {
    if (!roamPage) {
      check(false, "v2-D 拖动前置页面存在", "漫游页面未创建");
      return;
    }
    try {
      await moveMouseAwayFromPet(roamPage);
      await closePetPanels(roamPage);
      await blurActive(roamPage);
      const hovered = await hoverPet(roamPage);
      check(hovered, "D 拖动前悬停定住宠物");
      const beforeDrag = await petAnchorRect(roamPage);
      const startX = beforeDrag.x + beforeDrag.width / 2;
      const startY = beforeDrag.y + beforeDrag.height / 2;
      await roamPage.mouse.move(startX, startY);
      await roamPage.mouse.down();
      await roamPage.mouse.move(520, 300, { steps: 14 });
      await roamPage.mouse.up();
      await roamPage.waitForTimeout(700);
      const afterDrag = await petAnchorRect(roamPage);
      check(
        rectMoved(beforeDrag, afterDrag) > 30,
        "D 可以把宠物拖到新位置",
        JSON.stringify({ beforeDrag, afterDrag }),
      );
      // 松手后先把指针移开（否则悬停暂停会替漫游背锅），再观察 5s。
      await moveMouseAwayFromPet(roamPage);
      const cooldownStart = Date.now();
      const cooldownStablePromise = waitStable(roamPage, { duration: 5000, settleTimeout: 2500 });
      let glidingDuringCooldown = false;
      while (Date.now() - cooldownStart < 5000) {
        await roamPage.waitForTimeout(250);
        const state = await aiPetLayerState(roamPage);
        if (state.gliding === "true" || state.mascotGliding === "true") {
          glidingDuringCooldown = true;
          break;
        }
      }
      const cooldownStable = await cooldownStablePromise;
      check(
        cooldownStable.stable,
        "D 拖动后 5 秒内不再自行移动",
        JSON.stringify(cooldownStable),
      );
      check(!glidingDuringCooldown, "D 冷却期内 data-gliding 不为 true");
      await snap(roamPage, "v2-roam-dragged.png");
    } finally {
      await roamPage.close().catch(() => undefined);
      roamPage = null;
    }
  });

  // =========================================================================
  // v2 §14.4 F：手机 390×844 不漫游
  // =========================================================================
  await section("17. v2-F 手机 390×844：data-roaming=false、6 秒不动、不横向溢出", async () => {
    const roamMobile = await openApp(browser, {
      token: me.token,
      userId: meUserId,
      petState: null,
      voiceState: seedPetVoiceStateOff(),
      label: "roam-mobile",
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 3,
      appearance: "light",
      isMobile: true,
      hasTouch: true,
    });
    try {
      const layer = await aiPetLayerState(roamMobile);
      check(
        layer.roaming === "false",
        "F 手机端 data-roaming=false（不漫游）",
        JSON.stringify(layer),
      );
      const mobileStable = await waitStable(roamMobile, { duration: 6000, settleTimeout: 2600 });
      check(mobileStable.stable, "F 手机端 6 秒内位置不变", JSON.stringify(mobileStable));
      const overflow = await roamMobile.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth + 1,
      );
      check(!overflow, "F 手机端不横向溢出");
      await snap(roamMobile, "v2-roam-mobile.png");
    } finally {
      await roamMobile.close().catch(() => undefined);
    }
  });

  // =========================================================================
  // v2 §14.4 G：降低动态效果（reduced motion）不漫游、不滑翔
  // =========================================================================
  await section("18. v2-G reducedMotion=reduce：不漫游、不滑翔", async () => {
    const roamReduced = await openApp(browser, {
      token: me.token,
      userId: meUserId,
      petState: null,
      voiceState: seedPetVoiceStateOff(),
      label: "roam-reduced",
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 1,
      appearance: "light",
      reducedMotion: "reduce",
    });
    try {
      const startedAt = Date.now();
      const first = await petAnchorRect(roamReduced);
      let maxDistance = 0;
      let glidingSeen = false;
      const samples = [];
      while (Date.now() - startedAt < 8000) {
        await roamReduced.waitForTimeout(300);
        const rect = await petAnchorRect(roamReduced);
        const state = await aiPetLayerState(roamReduced);
        if (rect && first) {
          maxDistance = Math.max(maxDistance, Math.hypot(rect.x - first.x, rect.y - first.y));
        }
        if (state.gliding === "true" || state.mascotGliding === "true") glidingSeen = true;
        samples.push({
          x: rect ? Math.round(rect.x) : null,
          y: rect ? Math.round(rect.y) : null,
          gliding: state.gliding,
        });
      }
      check(
        maxDistance < 30,
        "G reducedMotion=reduce 下 8 秒内不漫游（位移 <30px）",
        JSON.stringify({ maxDistance: Math.round(maxDistance), samples: samples.slice(0, 6) }),
      );
      check(!glidingSeen, "G reducedMotion=reduce 下 data-gliding 始终不为 true");
      await snap(roamReduced, "v2-roam-reduced.png");
    } finally {
      await roamReduced.close().catch(() => undefined);
    }
  });

  // =========================================================================
  // v2 §14.4 H / §14.1：形象 v2 截图（10 表情 / 3 皮肤 / 56·96·120 / 浅色深色）
  // =========================================================================
  await section("19. 形象基础契约：10 表情 / 3 皮肤 / 3 尺寸 / 浅色深色", async () => {
    note("形象视觉已进入 v5「蓝调校园」；本组只验证 data-* / 表情 / 皮肤 / 尺寸等通用契约。");

    const lightPage = await openApp(browser, {
      token: me.token,
      userId: meUserId,
      petState: seedPetStateRoamOff(),
      voiceState: seedPetVoiceStateOff(),
      label: "mascot-grid-light",
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 2,
      appearance: "light",
    });
    try {
      const live = await lightPage.evaluate(() => {
        const mascot = document.querySelector(".pet-mascot");
        return {
          found: Boolean(mascot),
          expression: mascot?.getAttribute("data-expression") ?? null,
          skin: mascot?.getAttribute("data-skin") ?? null,
          glidingAttr: mascot?.getAttribute("data-gliding") ?? null,
          facingAttr: mascot?.getAttribute("data-facing") ?? null,
        };
      });
      check(live.found, "H 页面里能找到 .pet-mascot 角色根节点");
      check(Boolean(live.expression), "H 角色根节点暴露 data-expression", JSON.stringify(live));
      check(Boolean(live.skin), "H 角色根节点暴露 data-skin", JSON.stringify(live));
      check(live.glidingAttr !== null, "H 角色根节点暴露 data-gliding", JSON.stringify(live));
      const grid = await buildMascotGridOverlay(lightPage);
      check(grid.ok, "H 生成形象网格（10 表情 + 3 皮肤 + 3 尺寸）", JSON.stringify(grid));
      check(
        grid.ok && grid.cloneCount === 16 && grid.expressions === 10 && grid.skins === 3 && grid.sizes === 3,
        "H 网格数量正确：10 表情 / 3 皮肤 / 3 尺寸",
        JSON.stringify(grid),
      );
      check(
        grid.ok && grid.zeroSize === 0 && grid.svgOutside === 0,
        "H 所有角色副本无零尺寸、SVG 完整落在角色盒内（无裁切）",
        JSON.stringify(grid),
      );
      check(
        grid.ok && grid.fitsViewport,
        "H 浅色网格完整落在一屏内（截图不被视口裁切）",
        JSON.stringify(grid),
      );
      check(
        grid.ok && grid.externalImages === 0,
        "H 角色全部内联 SVG，无外链图片",
        JSON.stringify(grid),
      );
      await snap(lightPage, "mascot-contract-grid.png");
      await removeMascotGridOverlay(lightPage);
    } finally {
      await lightPage.close().catch(() => undefined);
    }

    const darkPage = await openApp(browser, {
      token: me.token,
      userId: meUserId,
      petState: seedPetStateRoamOff(),
      voiceState: seedPetVoiceStateOff(),
      label: "mascot-grid-dark",
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 2,
      appearance: "dark",
    });
    try {
      const appearance = await darkPage.evaluate(
        () => document.documentElement.dataset.appearance ?? null,
      );
      check(appearance === "dark", "H 深色 context 生效（data-appearance=dark）", `实际 ${appearance}`);
      const darkGrid = await buildMascotGridOverlay(darkPage);
      check(darkGrid.ok, "H 深色形象网格生成", JSON.stringify(darkGrid));
      check(
        darkGrid.ok && darkGrid.zeroSize === 0 && darkGrid.svgOutside === 0,
        "H 深色网格无零尺寸、SVG 完整走角色盒内（无裁切）",
        JSON.stringify(darkGrid),
      );
      check(
        darkGrid.ok && darkGrid.fitsViewport,
        "H 深色网格完整落在一屏内",
        JSON.stringify(darkGrid),
      );
      await snap(darkPage, "mascot-contract-grid-dark.png");
      await removeMascotGridOverlay(darkPage);
    } finally {
      await darkPage.close().catch(() => undefined);
    }
  });

  // =========================================================================
  // v3 §15.5：语音（会说话 / 会听 / 命令 / 音色自定义 / 降级 / 不打扰 / 手机）
  // =========================================================================
  await section("20. 语音：会说话 / 会听 / 命令 / 音色自定义", async () => {
    // 关键：不 seed voiceState → 桌面默认语音开启（clickAction=voice、autoListen）。
    const voicePage = await openApp(browser, {
      token: me.token,
      userId: meUserId,
      petState: seedPetStateRoamOff(), // 宠物位置稳定，方便单击
      voiceStubs: { tts: true, mic: true },
      bootstrapAsr: true,
      label: "voice",
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 2,
      appearance: "light",
    });
    try {
      // ---------- 1. 会说话：单击 → 语音面板 + 问候 + listening ----------
      // ASR 队列提前设置：自动静音停（1.6s）与手动「停止」两条路径都拿到「现在几点」。
      voicePage.voiceStubs.asrQueue = ["现在几点", "现在几点"];
      await clickPet(voicePage);
      const panelShown = await voicePage
        .waitForSelector(VOICE, { state: "visible", timeout: 12000 })
        .then(() => true)
        .catch(() => false);
      check(panelShown, "语音：单击宠物出现语音面板 [data-testid=ai-pet-voice]");
      const greetingSpoken = await voicePage
        .waitForFunction(() => (window.__spoken ?? []).length > 0, null, { timeout: 8000 })
        .then(() => true)
        .catch(() => false);
      check(greetingSpoken, "语音：单击后调用了 speechSynthesis.speak（问候）");
      const spokenAtGreeting = await readSpoken(voicePage);
      check(
        spokenAtGreeting.length > 0 &&
          /在呢|想让我|你好|我在|点我|泡泡/.test(String(spokenAtGreeting[0]?.text ?? "")),
        "语音：问候文案符合预期",
        JSON.stringify(spokenAtGreeting.slice(0, 2)),
      );
      check(
        spokenAtGreeting[0]?.voice === "Tingting",
        "语音：默认音色优先中文女声 Tingting",
        JSON.stringify(spokenAtGreeting[0]),
      );
      const listening = await waitVoicePhase(voicePage, "listening", 12000);
      check(
        listening,
        "语音：单击后进入 listening 阶段（自动听）",
        JSON.stringify(await voicePhase(voicePage)),
      );
      // 先挂上 transcribing 观察（自动静音停可能在截图期间就触发，避免观测不到）。
      const transcribingPromise = waitVoicePhase(voicePage, "transcribing", 12000);
      await snap(voicePage, "voice-panel-listening.png");

      // ---------- 2. 会听：停止 → transcribing → 现在几点 → 时间卡 + 朗读 ----------
      // 停之前保证录到 ≥800ms（避免「录音太短」被识别链路拒绝）；若 1.6s 静音
      // 自动停已经先走，就不必再补点停止（两条路径都已被预置队列覆盖）。
      await voicePage.waitForTimeout(800);
      await clickVoiceStop(voicePage);
      const transcribing = await transcribingPromise;
      check(
        transcribing,
        "语音：停止录音后进入 transcribing 阶段",
        JSON.stringify(await voicePhase(voicePage)),
      );
      const transcriptOk = await voicePage
        .waitForFunction(
          (selector) => {
            const node = document.querySelector(selector);
            return Boolean(node && (node.textContent ?? "").includes("现在几点"));
          },
          VOICE_TRANSCRIPT,
          { timeout: 15000 },
        )
        .then(() => true)
        .catch(() => false);
      check(transcriptOk, "语音：转写文本含「现在几点」");
      const clockShown = await voicePage
        .waitForSelector(CLOCK, { state: "visible", timeout: 12000 })
        .then(() => true)
        .catch(() => false);
      check(clockShown, "语音：「现在几点」执行后出现时间卡");
      const replySpoken = await waitSpokenMatch(voicePage, /现在/, 12000);
      check(replySpoken, "语音：朗读回复文本含「现在」");
      const resultPhase = await waitVoicePhase(voicePage, "result", 12000);
      check(
        resultPhase,
        "语音：回答后 data-voice-phase 回到 result",
        JSON.stringify({ phase: await voicePhase(voicePage), panel: await isVisible(voicePage, VOICE) }),
      );
      await snap(voicePage, "voice-panel-result.png");

      // ---------- 3. 命令批量：谁找我 / 帮我回复 / 没听懂 / 睡吧 ----------
      const whoCmd = await runVoiceCommand(voicePage, "谁找我");
      check(whoCmd.ok, "语音命令：谁找我 被识别", JSON.stringify(whoCmd));
      const whoState = await voicePage.evaluate(
        ({ cardSelector, voiceSelector }) => {
          const card = document.querySelector(cardSelector);
          const voice = document.querySelector(voiceSelector);
          const cardBox = card?.getBoundingClientRect();
          return {
            cardVisible: Boolean(cardBox && cardBox.width > 0),
            cardView: card?.getAttribute("data-view") ?? null,
            text: `${card?.textContent ?? ""} ${voice?.textContent ?? ""}`
              .replace(/\s+/g, " ")
              .slice(0, 220),
          };
        },
        { cardSelector: CARD, voiceSelector: VOICE },
      );
      check(
        (whoState.cardVisible && whoState.cardView === "who") ||
          /找你|未读|发了|消息/.test(whoState.text),
        "语音命令：谁找我 打开消息卡 / 给出未读回复",
        JSON.stringify(whoState),
      );

      const replyCmd = await runVoiceCommand(voicePage, "帮我回复");
      check(replyCmd.ok, "语音命令：帮我回复 被识别", JSON.stringify(replyCmd));
      let replyCandidateSeen = false;
      try {
        await voicePage.waitForSelector(REPLY_CANDIDATE, { state: "visible", timeout: 10000 });
        replyCandidateSeen = true;
      } catch {
        replyCandidateSeen = false;
      }
      const replyPanelText = await voicePage.evaluate(() => {
        const voice = document.querySelector('[data-testid="ai-pet-voice"]');
        const card = document.querySelector('[data-testid="ai-pet-card"]');
        return `${voice?.textContent ?? ""} ${card?.textContent ?? ""}`
          .replace(/\s+/g, " ")
          .slice(0, 240);
      });
      check(
        replyCandidateSeen || /聊天|帮你回|候选|读了一下|回复/.test(replyPanelText),
        "语音命令：帮我回复 进入候选 / 给出提示",
        JSON.stringify({ replyCandidateSeen, replyPanelText }),
      );
      await closeAllPetPanels(voicePage);

      const unknownCmd = await runVoiceCommand(voicePage, "今天天气怎么样");
      check(unknownCmd.ok, "语音命令：未识别句子也被转写", JSON.stringify(unknownCmd));
      const askAiButton = await voicePage
        .waitForFunction(
          () => {
            const voice = document.querySelector('[data-testid="ai-pet-voice"]') ?? document.body;
            return Array.from(voice.querySelectorAll("button")).some((button) =>
              /去问 AI 助手|问 AI 助手/.test(button.textContent ?? ""),
            );
          },
          null,
          { timeout: 10000 },
        )
        .then(() => true)
        .catch(() => false);
      check(askAiButton, "语音命令：没听懂时出现「去问 AI 助手」按钮");
      await snap(voicePage, "voice-unknown.png");

      const sleepCmd = await runVoiceCommand(voicePage, "睡吧");
      check(sleepCmd.ok, "语音命令：睡吧 被识别", JSON.stringify(sleepCmd));
      const quietAfterCommand = await voicePage
        .waitForFunction(
          (selector) => document.querySelector(selector)?.getAttribute("data-quiet") === "true",
          PET,
          { timeout: 10000 },
        )
        .then(() => true)
        .catch(() => false);
      check(quietAfterCommand, "语音命令：睡吧 后 data-quiet=true");

      // ---------- 4. 音色自定义 ----------
      await clickPet(voicePage); // 睡觉中点击 = 唤醒
      await voicePage.waitForTimeout(800);
      const settingsOpened = await openVoiceSettings(voicePage);
      check(settingsOpened, "语音设置：打开 ai-pet-voice-settings 后出现音色列表");
      const options = await readVoiceOptions(voicePage);
      const optionTexts = (options.options ?? []).map((item) => item.text);
      check(
        options.ok && optionTexts.length >= 4,
        "语音设置：列出 stub 系统音色（≥4 个）",
        JSON.stringify(options),
      );
      check(
        optionTexts.some((text) => /Tingting|Xiaoxiao|Meijia/.test(text)),
        "语音设置：包含中文女声（Tingting / Xiaoxiao / Meijia）",
        JSON.stringify(optionTexts),
      );
      const selectResult = await selectVoiceOption(voicePage, "Xiaoxiao");
      check(selectResult.ok, "语音设置：可选第二个 stub 音色 Xiaoxiao", JSON.stringify(selectResult));
      const testClicked = await clickVoiceTest(voicePage);
      check(testClicked, "语音设置：点「试听」触发朗读");
      const spokenAfterTest = await readSpoken(voicePage);
      check(
        spokenAfterTest.at(-1)?.voice === "Xiaoxiao",
        "语音设置：试听使用所选音色（voiceURI=Xiaoxiao）",
        JSON.stringify(spokenAfterTest.at(-1)),
      );
      const rateResult = await setVoiceRangeValue(voicePage, "ai-pet-voice-rate", "1.3");
      const pitchResult = await setVoiceRangeValue(voicePage, "ai-pet-voice-pitch", "1.2");
      check(rateResult.ok, "语音设置：可修改语速", JSON.stringify(rateResult));
      check(pitchResult.ok, "语音设置：可修改音调", JSON.stringify(pitchResult));
      await voicePage.waitForTimeout(600);
      const voiceStorageKey = `paopao-ai-pet-voice-v1:${meUserId}`;
      const storedVoice = await readVoiceStorage(voicePage, voiceStorageKey);
      check(
        storedVoice?.voiceURI === "Xiaoxiao" &&
          Number(storedVoice?.rate) === 1.3 &&
          Number(storedVoice?.pitch) === 1.2,
        "语音设置：音色 / 语速 / 音调写入 localStorage",
        JSON.stringify(storedVoice),
      );
      await snap(voicePage, "voice-settings.png");
      await voicePage.reload({ waitUntil: "domcontentloaded" });
      await voicePage.waitForSelector(PET, { timeout: 20000 });
      await voicePage.waitForTimeout(900);
      const storedAfterReload = await readVoiceStorage(voicePage, voiceStorageKey);
      check(
        storedAfterReload?.voiceURI === "Xiaoxiao" && Number(storedAfterReload?.rate) === 1.3,
        "语音设置：刷新后设置保留",
        JSON.stringify(storedAfterReload),
      );

      // ---------- 5. 关闭语音 → 单击恢复快捷卡 ----------
      const panelAfterReload = await ensureVoicePanel(voicePage);
      check(panelAfterReload, "语音：刷新后单击仍打开语音面板");
      const toggleVisible = await voicePage
        .locator(VOICE_ENABLED)
        .first()
        .isVisible()
        .catch(() => false);
      if (!toggleVisible) await openVoiceSettings(voicePage);
      check(
        (await voicePage.locator(VOICE_ENABLED).count()) > 0,
        "语音设置：存在 ai-pet-voice-enabled 开关",
      );
      const toggleOff = await clickToggleByTestId(voicePage, "ai-pet-voice-enabled");
      check(toggleOff.ok, "语音设置：可关闭语音", JSON.stringify(toggleOff));
      const storedDisabled = await readVoiceStorage(voicePage, voiceStorageKey);
      check(
        storedDisabled?.enabled === false,
        "语音设置：关闭语音写入 localStorage enabled=false",
        JSON.stringify(storedDisabled),
      );
      await closeAllPetPanels(voicePage);
      await clickPet(voicePage);
      await voicePage
        .waitForSelector(CARD, { state: "visible", timeout: 8000 })
        .catch(() => undefined);
      check(await isVisible(voicePage, CARD), "语音关闭后：单击宠物恢复旧快捷卡");
      check(!(await isVisible(voicePage, VOICE)), "语音关闭后：不再出现语音面板");
      await snap(voicePage, "voice-disabled-card.png");
      await closePetPanels(voicePage);
    } finally {
      await voicePage.close().catch(() => undefined);
    }
  });

  // =========================================================================
  // v3 §15.5-5：降级（ASR 关闭 / 无 TTS / 麦克风拒绝）
  // =========================================================================
  await section("21. 语音降级：ASR 关闭 / 无 TTS / 麦克风拒绝", async () => {
    // ASR 被服务端关闭 → 单击仍打开文字快捷卡
    const asrOff = await openApp(browser, {
      token: me.token,
      userId: meUserId,
      petState: seedPetStateRoamOff(),
      voiceStubs: { tts: true, mic: true },
      bootstrapAsr: false,
      label: "voice-asr-off",
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 2,
      appearance: "light",
    });
    try {
      await clickPet(asrOff);
      const cardShown = await asrOff
        .waitForSelector(CARD, { state: "visible", timeout: 10000 })
        .then(() => true)
        .catch(() => false);
      check(cardShown, "降级 ASR 关闭：单击宠物仍打开文字快捷卡");
      check(!(await isVisible(asrOff, VOICE)), "降级 ASR 关闭：不出现语音面板");
      // toast 可能只显示 ~2.6s：先显式等它出现，再汇总卡片 / toast 的原因文案。
      const asrOffToast = await asrOff
        .waitForSelector(".toast", { state: "visible", timeout: 4000 })
        .then(() => true)
        .catch(() => false);
      const asrOffReason = await findVisibleReason(asrOff, /语音|识别|麦克风|朗读|文字|不可用|没开/);
      check(
        asrOffToast || asrOffReason.matched,
        "降级 ASR 关闭：界面给出原因（卡片 / toast）",
        JSON.stringify({ asrOffToast, texts: asrOffReason.texts }),
      );
      await snap(asrOff, "voice-degraded-asr.png");
      // 口径：ASR 关闭时卡片设置里「声音与音色」仍可进；打开的是语音设置、不自动听。
      const cardSettingsClicked = await asrOff
        .locator(CARD)
        .first()
        .locator('[data-testid="ai-pet-settings"]')
        .first()
        .click({ timeout: 6000 })
        .then(() => true)
        .catch(() => false);
      check(cardSettingsClicked, "降级 ASR 关闭：卡片「设置」入口可点");
      const voiceEntryClicked = await asrOff
        .locator(CARD)
        .first()
        .locator('[data-testid="ai-pet-voice-entry"]')
        .first()
        .click({ timeout: 6000 })
        .then(() => true)
        .catch(() => false);
      check(voiceEntryClicked, "降级 ASR 关闭：卡片设置里有「声音与音色」入口（打开按钮可点）");
      const voiceSettingsVisible = await asrOff
        .waitForSelector(VOICE, { state: "visible", timeout: 8000 })
        .then(() => true)
        .catch(() => false);
      const voiceSettingsMode = await asrOff.evaluate(
        (selector) => document.querySelector(selector)?.getAttribute("data-voice-settings") ?? null,
        VOICE,
      );
      const settingsPhase = await voicePhase(asrOff);
      check(
        voiceSettingsVisible && voiceSettingsMode === "open",
        "降级 ASR 关闭：打开的是语音设置（data-voice-settings=open）",
        JSON.stringify({ voiceSettingsVisible, voiceSettingsMode }),
      );
      check(
        settingsPhase === "idle",
        "降级 ASR 关闭：语音设置不自动开始听",
        `phase=${settingsPhase}`,
      );
      await closeAllPetPanels(asrOff);
    } finally {
      await asrOff.close().catch(() => undefined);
    }

    // 无 speechSynthesis → 回退文字卡片
    const noTts = await openApp(browser, {
      token: me.token,
      userId: meUserId,
      petState: seedPetStateRoamOff(),
      voiceStubs: { tts: false, mic: true },
      bootstrapAsr: true,
      label: "voice-no-tts",
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 2,
      appearance: "light",
    });
    try {
      const ttsGone = await noTts.evaluate(() => !window.speechSynthesis);
      check(ttsGone, "降级前置：speechSynthesis 已被抹掉");
      await clickPet(noTts);
      const cardShown = await noTts
        .waitForSelector(CARD, { state: "visible", timeout: 10000 })
        .then(() => true)
        .catch(() => false);
      check(cardShown, "降级无 TTS：单击宠物回退文字快捷卡");
      const noTtsToast = await noTts
        .waitForSelector(".toast", { state: "visible", timeout: 4000 })
        .then(() => true)
        .catch(() => false);
      const noTtsReason = await findVisibleReason(noTts, /语音|识别|麦克风|朗读|文字|不可用|不能|先用文字/);
      check(
        noTtsToast || noTtsReason.matched,
        "降级无 TTS：界面给出原因（卡片 / toast）",
        JSON.stringify({ noTtsToast, texts: noTtsReason.texts }),
      );
      await snap(noTts, "voice-degraded-no-tts.png");
      await closePetPanels(noTts);
    } finally {
      await noTts.close().catch(() => undefined);
    }

    // 麦克风被拒绝 → 面板给原因 + 改用文字，不反复请求权限
    const denied = await openApp(browser, {
      token: me.token,
      userId: meUserId,
      petState: seedPetStateRoamOff(),
      voiceStubs: { tts: true, mic: "deny" },
      bootstrapAsr: true,
      label: "voice-mic-denied",
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 2,
      appearance: "light",
    });
    try {
      await clickPet(denied);
      const panelShown = await denied
        .waitForSelector(VOICE, { state: "visible", timeout: 12000 })
        .then(() => true)
        .catch(() => false);
      check(panelShown, "降级：麦克风拒绝时仍打开语音面板");
      const errorPhase = await waitVoicePhase(denied, ["error"], 12000);
      const deniedText = await denied.evaluate(() => {
        const errorNode = document.querySelector('[data-testid="ai-pet-voice-error"]');
        const scope = errorNode ?? document.querySelector('[data-testid="ai-pet-voice"]');
        return (scope?.textContent ?? "").replace(/\s+/g, " ").slice(0, 240);
      });
      check(
        errorPhase && /麦克风/.test(deniedText) && /拒绝|权限|不允许/.test(deniedText),
        "降级：进入 error 阶段且文案提示麦克风被拒绝",
        JSON.stringify({ errorPhase, deniedText }),
      );
      const switchToText = await clickTextWithin(denied, VOICE, "改用文字");
      check(switchToText, "降级：提供「改用文字」按钮");
      const cardAfterSwitch = await denied
        .waitForSelector(CARD, { state: "visible", timeout: 8000 })
        .then(() => true)
        .catch(() => false);
      check(cardAfterSwitch, "降级：点「改用文字」回到文字卡片");
      const gUMCalls = await denied.evaluate(() => window.__getUserMediaCalls ?? 0);
      check(
        gUMCalls <= 3,
        "降级：麦克风拒绝后不反复请求权限",
        `getUserMedia calls=${gUMCalls}`,
      );
      await snap(denied, "voice-mic-denied.png");
    } finally {
      await denied.close().catch(() => undefined);
    }
  });

  // =========================================================================
  // v3 §15.5-6：不打扰（语音活动期间漫游暂停、关闭后恢复）
  // =========================================================================
  await section("22. 语音不打扰：语音面板打开期间漫游暂停、关闭后恢复", async () => {
    const voiceRoam = await openApp(browser, {
      token: me.token,
      userId: meUserId,
      petState: null, // 默认开启漫游
      voiceState: null, // 默认开启语音
      voiceStubs: { tts: true, mic: true },
      bootstrapAsr: true,
      label: "voice-roam",
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 2,
      appearance: "light",
    });
    try {
      const roaming = await waitForRoamMovement(voiceRoam, { timeout: 12000, minDistance: 30 });
      check(
        roaming.moved,
        "语音不打扰前置：宠物正在漫游",
        JSON.stringify({ moved: roaming.moved, distance: roaming.distance, elapsed: roaming.elapsed }),
      );
      const hovered = await hoverPet(voiceRoam);
      check(hovered, "语音不打扰：悬停定住宠物后单击");
      await clickRoamingPet(voiceRoam);
      const panelShown = await voiceRoam
        .waitForSelector(VOICE, { state: "visible", timeout: 10000 })
        .then(() => true)
        .catch(() => false);
      check(panelShown, "语音不打扰：漫游中点宠物打开语音面板");
      const paused = await waitStable(voiceRoam, { duration: 3000, settleTimeout: 2600 });
      check(
        paused.stable,
        "语音不打扰：语音面板打开期间 3 秒位置不变（漫游暂停）",
        JSON.stringify(paused),
      );
      await snap(voiceRoam, "voice-roam-paused.png");
      await voiceRoam.keyboard.press("Escape");
      await closePetPanels(voiceRoam);
      await moveMouseAwayFromPet(voiceRoam);
      const resumed = await waitForRoamMovement(voiceRoam, { timeout: 14000, minDistance: 30 });
      check(
        resumed.moved,
        "语音不打扰：关闭语音面板后恢复漫游",
        JSON.stringify({ moved: resumed.moved, elapsed: resumed.elapsed, distance: resumed.distance }),
      );
    } finally {
      await voiceRoam.close().catch(() => undefined);
    }
  });

  // =========================================================================
  // v3 §15.5-7：手机 390×844 不出现语音面板
  // =========================================================================
  await section("23. 语音手机：390×844 单击仍是原快捷卡、不出现语音面板", async () => {
    const voiceMobile = await openApp(browser, {
      token: me.token,
      userId: meUserId,
      petState: seedPetStateRoamOff(),
      voiceState: null, // 默认语音开，但手机端约定不出现语音面板
      voiceStubs: { tts: true, mic: true },
      bootstrapAsr: true,
      label: "voice-mobile",
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 3,
      appearance: "light",
      isMobile: true,
      hasTouch: true,
    });
    try {
      await voiceMobile.locator(PET).first().click({ timeout: 6000 });
      const cardShown = await voiceMobile
        .waitForSelector(CARD, { state: "visible", timeout: 10000 })
        .then(() => true)
        .catch(() => false);
      check(cardShown, "语音手机：单击宠物仍打开原快捷卡");
      check(!(await isVisible(voiceMobile, VOICE)), "语音手机：不出现语音面板");
      const overflow = await voiceMobile.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth + 1,
      );
      check(!overflow, "语音手机：无横向溢出");
      await snap(voiceMobile, "voice-mobile.png");
      await closePetPanels(voiceMobile);
    } finally {
      await voiceMobile.close().catch(() => undefined);
    }
  });

  // =========================================================================
  // v3 补充口径：新消息语音播报（默认关 / 开启 / 免打扰）+ 页面隐藏停止
  // =========================================================================
  await section("24. 语音补充：新消息播报开关 / 免打扰不播 / 页面隐藏停止", async () => {
    const voiceNotice = await openApp(browser, {
      token: me.token,
      userId: meUserId,
      petState: seedPetStateRoamOff(),
      // 不 seed voiceState → 语音默认开；只关心播报设置。
      voiceStubs: { tts: true, mic: true },
      bootstrapAsr: true,
      label: "voice-announce",
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 2,
      appearance: "light",
    });
    try {
      // 先切到陈默：苏晚的新消息才算「未读」，才会触发通知/播报链路。
      await voiceNotice.locator(".conversation", { hasText: "陈默" }).first().click();
      await voiceNotice.waitForTimeout(800);
      const spokenBeforeDefault = await readSpoken(voiceNotice);
      await apiSendText(peer.token, peerConversation.id, `播报默认关 ${Date.now().toString().slice(-6)}`);
      await voiceNotice.waitForTimeout(2400);
      const spokenAfterDefault = await readSpoken(voiceNotice);
      const defaultAnnounced = spokenAfterDefault
        .slice(spokenBeforeDefault.length)
        .some((item) => /条新消息/.test(String(item?.text ?? "")));
      check(
        !defaultAnnounced,
        "语音播报：默认关闭时新消息不朗读（只出气泡）",
        JSON.stringify(spokenAfterDefault.slice(-2)),
      );

      // 打开语音设置 → 打开「新消息语音提醒」
      await clickPet(voiceNotice);
      await voiceNotice
        .waitForSelector(VOICE, { state: "visible", timeout: 10000 })
        .catch(() => undefined);
      const settingsOpened = await openVoiceSettings(voiceNotice);
      check(settingsOpened, "语音播报：语音设置可打开");
      const announceToggle = await clickToggleByTestId(voiceNotice, "ai-pet-voice-announce");
      check(announceToggle.ok, "语音播报：可开启「新消息语音提醒」", JSON.stringify(announceToggle));
      const announceStored = await readVoiceStorage(voiceNotice, `paopao-ai-pet-voice-v1:${meUserId}`);
      check(
        announceStored?.announce === true,
        "语音播报：开启后写入 localStorage announce=true",
        JSON.stringify(announceStored),
      );
      await closeAllPetPanels(voiceNotice);
      await moveMouseAwayFromPet(voiceNotice);

      await voiceNotice.locator(".conversation", { hasText: "陈默" }).first().click();
      await voiceNotice.waitForTimeout(700);
      await apiSendText(peer.token, peerConversation.id, `播报开启 ${Date.now().toString().slice(-6)}`);
      const announced = await voiceNotice
        .waitForFunction(
          () =>
            (window.__spoken ?? []).some((item) => /条新消息/.test(String(item?.text ?? ""))),
          null,
          { timeout: 10000 },
        )
        .then(() => true)
        .catch(() => false);
      check(announced, "语音播报：开启后新消息朗读「发了 N 条新消息」");
      if (announced) await snap(voiceNotice, "voice-announce.png");

      // 免打扰会话不播：API 静音 → reload 让客户端加载 muted 状态 → 再发消息。
      await apiJson(`/api/conversations/${peerConversation.id}/settings`, {
        method: "PATCH",
        token: me.token,
        body: { muted: true },
      });
      await voiceNotice.reload({ waitUntil: "domcontentloaded" });
      await voiceNotice.waitForSelector(PET, { timeout: 20000 });
      await voiceNotice.waitForTimeout(1000);
      await voiceNotice.locator(".conversation", { hasText: "陈默" }).first().click();
      await voiceNotice.waitForTimeout(700);
      const spokenBeforeMuted = await readSpoken(voiceNotice);
      await apiSendText(peer.token, peerConversation.id, `免打扰 ${Date.now().toString().slice(-6)}`);
      await voiceNotice.waitForTimeout(2400);
      const spokenAfterMuted = await readSpoken(voiceNotice);
      const mutedAnnounced = spokenAfterMuted
        .slice(spokenBeforeMuted.length)
        .some((item) => /条新消息/.test(String(item?.text ?? "")));
      check(
        !mutedAnnounced,
        "语音播报：免打扰会话不朗读",
        JSON.stringify(spokenAfterMuted.slice(-2)),
      );
      await apiJson(`/api/conversations/${peerConversation.id}/settings`, {
        method: "PATCH",
        token: me.token,
        body: { muted: false },
      });
      await voiceNotice.locator(".conversation", { hasText: "苏晚" }).first().click();
      await voiceNotice.waitForTimeout(900);

      // 页面隐藏 → 停止录音/朗读、phase 回 idle
      await clickPet(voiceNotice);
      const panelForHide = await voiceNotice
        .waitForSelector(VOICE, { state: "visible", timeout: 10000 })
        .then(() => true)
        .catch(() => false);
      check(panelForHide, "页面隐藏前置：语音面板已打开");
      const listeningBeforeHide = await waitVoicePhase(voiceNotice, "listening", 12000);
      check(listeningBeforeHide, "页面隐藏前置：处于 listening（录音中）");
      await voiceNotice.evaluate(() => {
        Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
        Object.defineProperty(document, "visibilityState", {
          configurable: true,
          get: () => "hidden",
        });
        document.dispatchEvent(new Event("visibilitychange"));
      });
      await voiceNotice.waitForTimeout(800);
      const phaseAfterHidden = await voicePhase(voiceNotice);
      check(
        phaseAfterHidden === "idle",
        "页面隐藏后：语音阶段回到 idle（停止录音 / 朗读）",
        `phase=${phaseAfterHidden}`,
      );
      await snap(voiceNotice, "voice-page-hidden.png");
      await voiceNotice.evaluate(() => {
        Object.defineProperty(document, "hidden", { configurable: true, get: () => false });
        Object.defineProperty(document, "visibilityState", {
          configurable: true,
          get: () => "visible",
        });
        document.dispatchEvent(new Event("visibilitychange"));
      });
      await voiceNotice.waitForTimeout(500);
      await closeAllPetPanels(voiceNotice);
    } finally {
      await voiceNotice.close().catch(() => undefined);
    }
  });

  // =========================================================================
  // v4 §16.5：助手性别可切换 + 男版形象（默认女版 / 切换持久化 / 声音联动 /
  //          男版 10 表情 3 皮肤网格 / 手机无入口 / 卡片金币不回归）
  // =========================================================================
  await section("25. 性别：默认女版 / 切换男版持久化 / 男版形象与声音联动", async () => {
    const voiceStorageKey = `paopao-ai-pet-voice-v1:${meUserId}`;
    const maleVoiceNames = ["Rocko", "Reed"];

    // ---------- A. 默认女版（旧数据无 gender 字段 → 缺省 female）----------
    const petSeedNoGender = { ...seedPetStateRoamOff() };
    delete petSeedNoGender.gender;
    const femalePage = await openApp(browser, {
      token: me.token,
      userId: meUserId,
      petState: petSeedNoGender,
      voiceState: seedPetVoiceStateOff(),
      voiceStubs: { tts: true, mic: true },
      bootstrapAsr: true,
      label: "gender-female",
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 2,
      appearance: "light",
    });
    try {
      const initial = await mascotGenderState(femalePage);
      check(initial.found, "性别：默认能渲染 .pet-mascot");
      check(
        initial.gender === "female",
        "性别：默认是女版（.pet-mascot[data-gender=female]）",
        JSON.stringify(initial),
      );
      check(initial.maleClass === false, "性别：默认女版不带 .pet-mascot--male");
      const femaleMascots = await allMascotGenders(femalePage);
      check(
        femaleMascots.length >= 1 && femaleMascots.every((item) => item.gender === "female"),
        "性别：默认所有形象副本都是女版",
        JSON.stringify(femaleMascots),
      );
      const femaleHtml = await femalePage.evaluate(
        () => document.querySelector('[data-testid="ai-pet"] .pet-mascot')?.outerHTML ?? "",
      );
      await snap(femalePage, "gender-female.png");

      // ---------- B. 设置卡切到男生 ----------
      const settingsOpened = await openCardSettings(femalePage);
      check(settingsOpened, "性别：宠物设置卡可打开");
      const controlBefore = await readGenderControl(femalePage);
      check(
        controlBefore.found,
        "性别：设置卡存在「助手性别」分段 [data-testid=ai-pet-gender]",
        JSON.stringify(controlBefore),
      );
      check(
        controlBefore.femalePresent &&
          controlBefore.malePresent &&
          controlBefore.femalePressed === "true",
        "性别：有 女生/男生 两个选项且默认选中女生（aria-pressed）",
        JSON.stringify(controlBefore),
      );
      await snap(femalePage, "gender-settings.png");
      const clickedMale = await clickGenderOption(femalePage, "male");
      check(clickedMale, "性别：可点「男生」选项");
      const maleReady = await waitMascotGender(femalePage, "male");
      check(maleReady, "性别：切换后宠物 data-gender=male");
      const maleState = await mascotGenderState(femalePage);
      check(
        maleState.maleClass === true,
        "性别：男版根节点带 .pet-mascot--male",
        JSON.stringify(maleState),
      );
      check(
        maleState.pathCount !== initial.pathCount ||
          maleState.htmlLength !== initial.htmlLength,
        "性别：男版 SVG 结构与女版不同（path 数量 / markup 长度变化）",
        JSON.stringify({
          femalePaths: initial.pathCount,
          malePaths: maleState.pathCount,
          femaleLength: initial.htmlLength,
          maleLength: maleState.htmlLength,
        }),
      );
      const controlAfter = await readGenderControl(femalePage);
      check(
        controlAfter.malePressed === "true" && controlAfter.femalePressed === "false",
        "性别：切 male 后设置项 aria-pressed 正确",
        JSON.stringify(controlAfter),
      );
      const bodyMascots = await allMascotGenders(femalePage);
      check(
        bodyMascots.length >= 1 && bodyMascots.every((item) => item.gender === "male"),
        "性别：宠物本体形象已切为男版",
        JSON.stringify(bodyMascots),
      );
      const storedPetMale = await readStoredPet(femalePage, storageKey);
      check(
        storedPetMale?.gender === "male",
        "性别：宠物 localStorage 写入 gender=male",
        JSON.stringify(storedPetMale),
      );
      const storedVoiceMale = await readVoiceStorage(femalePage, voiceStorageKey);
      check(
        storedVoiceMale?.gender === "male",
        "性别：语音 localStorage 联动 gender=male",
        JSON.stringify(storedVoiceMale),
      );
      // 卡片头像 / 金币条只在「家」视图渲染：先确认当前是设置视图，再点「回到快捷卡」，
      // 轮询等 home 视图真正就绪（不固定 sleep，避免慢一帧就误判）。
      const cardViewBefore = await femalePage.evaluate(
        (cardSelector) => document.querySelector(cardSelector)?.getAttribute("data-view") ?? null,
        CARD,
      );
      check(
        cardViewBefore === "settings",
        "性别：切男生时卡片处于设置视图（回到快捷卡前置条件）",
        `data-view=${cardViewBefore}`,
      );
      const backToHome = await femalePage
        .locator(CARD)
        .first()
        .locator('button[aria-label="回到快捷卡"]')
        .first()
        .click({ timeout: 6000 })
        .then(() => true)
        .catch(() => false);
      check(backToHome, "性别：设置视图可回到快捷卡");
      const homeReady = await femalePage
        .waitForFunction(
          (cardSelector) => {
            const card = document.querySelector(cardSelector);
            if (!card || card.getAttribute("data-view") !== "home") return false;
            return Boolean(
              card.querySelector('[data-testid="ai-pet-coin"]')?.getBoundingClientRect().width &&
                card.querySelector('[data-pet-action="time"]')?.getBoundingClientRect().width,
            );
          },
          CARD,
          { timeout: 4000 },
        )
        .then(() => true)
        .catch(() => false);
      const cardSnapshot = await femalePage.evaluate((cardSelector) => {
        const card = document.querySelector(cardSelector);
        const box = (node) => Boolean(node && node.getBoundingClientRect().width > 0);
        return {
          dataView: card?.getAttribute("data-view") ?? null,
          hasCoin: box(card?.querySelector('[data-testid="ai-pet-coin"]')),
          hasTimeAction: box(card?.querySelector('[data-pet-action="time"]')),
          mascotGenders: card
            ? Array.from(card.querySelectorAll(".pet-mascot")).map(
                (node) => node.getAttribute("data-gender") ?? null,
              )
            : [],
          text: (card?.textContent ?? "").replace(/\s+/g, " ").slice(0, 200),
        };
      }, CARD);
      check(
        homeReady,
        "性别：点「回到快捷卡」后卡片进入 home 视图（金币条 / 现在几点出现）",
        JSON.stringify({ cardViewBefore, cardSnapshot }),
      );
      if (!homeReady) await snap(femalePage, "gender-card-stuck.png");
      const cardMascots = await allMascotGenders(femalePage);
      check(
        cardMascots.length >= 2 && cardMascots.every((item) => item.gender === "male"),
        "性别：卡片 home 视图下 ≥2 个 mascot 且全为男版",
        JSON.stringify({ cardMascots, cardSnapshot }),
      );
      // 卡片金币条不应因性别切换而消失（回到快捷卡后检查 footer）
      check(
        cardSnapshot.hasCoin && /泡泡币|金币/.test(cardSnapshot.text),
        "性别：切换男版后卡片金币入口仍在（不回归）",
        JSON.stringify(cardSnapshot),
      );
      await closeAllPetPanels(femalePage);
      await snap(femalePage, "gender-male.png");
      const compared = await snapFemaleVsMale(
        femalePage,
        femaleHtml,
        `${SHOTS_DIR}/gender-female-vs-male.png`,
      );
      check(compared, "性别：产出女/男并排对照截图");

      // ---------- C. 刷新后保持男版 ----------
      await femalePage.reload({ waitUntil: "domcontentloaded" });
      await femalePage.waitForSelector(PET, { timeout: 20000 });
      await femalePage.waitForTimeout(1000);
      const afterReload = await mascotGenderState(femalePage);
      check(
        afterReload.gender === "male" && afterReload.maleClass === true,
        "性别：刷新后保持男版",
        JSON.stringify(afterReload),
      );

      // ---------- D. 切回女生 ----------
      const reopened = await openCardSettings(femalePage);
      check(reopened, "性别：刷新后设置卡可再次打开");
      await clickGenderOption(femalePage, "female");
      const backFemale = await waitMascotGender(femalePage, "female");
      check(backFemale, "性别：可切回女版（data-gender=female）");
      const backState = await mascotGenderState(femalePage);
      check(backState.maleClass === false, "性别：切回后不再带 .pet-mascot--male");
      const storedBack = await readStoredPet(femalePage, storageKey);
      check(
        storedBack?.gender === "female",
        "性别：切回女生后 localStorage gender=female",
        JSON.stringify(storedBack),
      );
      // 切回后卡片/语音入口仍正常（不回归）
      await closeAllPetPanels(femalePage);
      const cardAgain = await openCardSettings(femalePage);
      check(cardAgain, "性别：切回女生后设置卡仍可打开（卡片不回归）");
      await closeAllPetPanels(femalePage);
    } finally {
      await femalePage.close().catch(() => undefined);
    }

    // ---------- E. 男版默认音色（问候 + 命令回复都应是中文男声）----------
    const maleVoicePage = await openApp(browser, {
      token: me.token,
      userId: meUserId,
      petState: { ...seedPetStateRoamOff(), gender: "male" },
      voiceState: {
        v: 1,
        enabled: true,
        autoListen: true,
        clickAction: "voice",
        voiceURI: null,
        rate: 1,
        pitch: 1,
        announce: false,
        gender: "male",
      },
      voiceStubs: { tts: true, mic: true },
      bootstrapAsr: true,
      label: "gender-voice-male",
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 2,
      appearance: "light",
    });
    try {
      await clickPet(maleVoicePage);
      const panelShown = await maleVoicePage
        .waitForSelector(VOICE, { state: "visible", timeout: 12000 })
        .then(() => true)
        .catch(() => false);
      check(panelShown, "性别声音：男版单击打开语音面板");
      const greetingSpoken = await maleVoicePage
        .waitForFunction(() => (window.__spoken ?? []).length > 0, null, { timeout: 8000 })
        .then(() => true)
        .catch(() => false);
      check(greetingSpoken, "性别声音：男版问候已调用 speak");
      const spokenMale = await readSpoken(maleVoicePage);
      check(
        maleVoiceNames.includes(String(spokenMale[0]?.voice ?? "")),
        "性别声音：男版问候使用中文男声（Rocko / Reed）",
        JSON.stringify(spokenMale[0]),
      );
      // 男版命令回复同样用男声
      maleVoicePage.voiceStubs.asrQueue = ["现在几点", "现在几点"];
      await waitVoicePhase(maleVoicePage, "listening", 12000);
      await maleVoicePage.waitForTimeout(800);
      await clickVoiceStop(maleVoicePage);
      const maleReplySpoken = await waitSpokenMatch(maleVoicePage, /现在/, 12000);
      check(maleReplySpoken, "性别声音：男版命令回复已朗读");
      const spokenReply = await readSpoken(maleVoicePage);
      const replyEntry = [...spokenReply].reverse().find((item) => /现在/.test(item.text));
      check(
        Boolean(replyEntry) && maleVoiceNames.includes(String(replyEntry?.voice ?? "")),
        "性别声音：男版回复朗读使用中文男声（Rocko / Reed）",
        JSON.stringify(replyEntry),
      );
      const malePageMascots = await allMascotGenders(maleVoicePage);
      check(
        malePageMascots.every((item) => item.gender === "male"),
        "性别：男版语音页面形象同步为 male",
        JSON.stringify(malePageMascots),
      );
      await snap(maleVoicePage, "gender-male-voice.png");
    } finally {
      await maleVoicePage.close().catch(() => undefined);
    }

    // ---------- F. 手动选过的音色跨性别保留（显式选择优先）----------
    const explicitPage = await openApp(browser, {
      token: me.token,
      userId: meUserId,
      petState: { ...seedPetStateRoamOff(), gender: "female" },
      voiceState: {
        v: 1,
        enabled: true,
        autoListen: false,
        clickAction: "card",
        voiceURI: "Xiaoxiao",
        rate: 1,
        pitch: 1,
        announce: false,
        gender: "female",
      },
      voiceStubs: { tts: true, mic: true },
      bootstrapAsr: true,
      label: "gender-voice-explicit",
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 2,
      appearance: "light",
    });
    try {
      const openedForExplicit = await openCardSettings(explicitPage);
      check(openedForExplicit, "性别声音：显式音色页设置卡可打开");
      await clickGenderOption(explicitPage, "male");
      await waitMascotGender(explicitPage, "male");
      const storedExplicit = await readVoiceStorage(explicitPage, voiceStorageKey);
      check(
        storedExplicit?.voiceURI === "Xiaoxiao" && storedExplicit?.gender === "male",
        "性别声音：手动选过 Xiaoxiao 后切男生仍保留显式音色",
        JSON.stringify(storedExplicit),
      );
      const voiceEntryClicked = await explicitPage
        .locator(CARD)
        .first()
        .locator('[data-testid="ai-pet-voice-entry"]')
        .first()
        .click({ timeout: 6000 })
        .then(() => true)
        .catch(() => false);
      check(voiceEntryClicked, "性别声音：卡片「声音与音色」入口可点");
      await explicitPage
        .waitForSelector(VOICE, { state: "visible", timeout: 8000 })
        .catch(() => undefined);
      await clickVoiceTest(explicitPage);
      const spokenExplicit = await readSpoken(explicitPage);
      check(
        spokenExplicit.at(-1)?.voice === "Xiaoxiao",
        "性别声音：男版下显式选择的 Xiaoxiao 仍生效（试听）",
        JSON.stringify(spokenExplicit.at(-1)),
      );
    } finally {
      await explicitPage.close().catch(() => undefined);
    }

    // ---------- G. 切回女生恢复中文女声（自动音色）----------
    const backVoicePage = await openApp(browser, {
      token: me.token,
      userId: meUserId,
      petState: { ...seedPetStateRoamOff(), gender: "male" },
      voiceState: {
        v: 1,
        enabled: true,
        autoListen: false,
        clickAction: "card",
        voiceURI: null,
        rate: 1,
        pitch: 1,
        announce: false,
        gender: "male",
      },
      voiceStubs: { tts: true, mic: true },
      bootstrapAsr: true,
      label: "gender-voice-back",
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 2,
      appearance: "light",
    });
    try {
      const openedBack = await openCardSettings(backVoicePage);
      check(openedBack, "性别声音：女声恢复页设置卡可打开");
      await clickGenderOption(backVoicePage, "female");
      await waitMascotGender(backVoicePage, "female");
      const storedBackVoice = await readVoiceStorage(backVoicePage, voiceStorageKey);
      check(
        storedBackVoice?.gender === "female" &&
          (storedBackVoice?.voiceURI === null ||
            storedBackVoice?.voiceURI === "Tingting"),
        "性别声音：切回女生后自动音色（gender=female，voiceURI=null/Tingting）",
        JSON.stringify(storedBackVoice),
      );
      await backVoicePage
        .locator(CARD)
        .first()
        .locator('[data-testid="ai-pet-voice-entry"]')
        .first()
        .click({ timeout: 6000 })
        .catch(() => undefined);
      await backVoicePage
        .waitForSelector(VOICE, { state: "visible", timeout: 8000 })
        .catch(() => undefined);
      await clickVoiceTest(backVoicePage);
      const spokenBack = await readSpoken(backVoicePage);
      check(
        String(spokenBack.at(-1)?.voice ?? "").startsWith("Tingting"),
        "性别声音：切回女生试听恢复中文女声 Tingting",
        JSON.stringify(spokenBack.at(-1)),
      );
    } finally {
      await backVoicePage.close().catch(() => undefined);
    }

    // ---------- H. 男版 10 表情 / 3 皮肤网格截图 ----------
    const maleGridPage = await openApp(browser, {
      token: me.token,
      userId: meUserId,
      petState: { ...seedPetStateRoamOff(), gender: "male" },
      voiceState: seedPetVoiceStateOff(),
      label: "gender-male-grid",
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 2,
      appearance: "light",
    });
    try {
      const gridState = await mascotGenderState(maleGridPage);
      check(
        gridState.gender === "male" && gridState.maleClass === true,
        "性别网格：页面角色是男版",
        JSON.stringify(gridState),
      );
      const grid = await buildMascotGridOverlay(maleGridPage);
      check(grid.ok, "性别网格：生成男版形象网格", JSON.stringify(grid));
      check(
        grid.ok && grid.cloneCount === 16 && grid.maleClones === 16,
        "性别网格：16 个副本（10 表情 / 3 皮肤 / 3 尺寸）全部是男版",
        JSON.stringify({ cloneCount: grid.cloneCount, maleClones: grid.maleClones }),
      );
      check(
        grid.ok && grid.zeroSize === 0 && grid.svgOutside === 0,
        "性别网格：男版 10 表情 / 3 皮肤无零尺寸、无裁切",
        JSON.stringify(grid),
      );
      check(grid.ok && grid.fitsViewport, "性别网格：整屏不裁切", JSON.stringify(grid));
      await snap(maleGridPage, "gender-male-grid.png");
      await removeMascotGridOverlay(maleGridPage);
    } finally {
      await maleGridPage.close().catch(() => undefined);
    }

    // ---------- I. 男版 + 漫游不回归 ----------
    const maleRoamPage = await openApp(browser, {
      token: me.token,
      userId: meUserId,
      petState: { v: 1, hidden: false, size: "m", skin: "bubble", quietUntil: 0, chatter: true, roam: true, pos: null, gender: "male" },
      voiceState: seedPetVoiceStateOff(),
      label: "gender-male-roam",
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 1,
      appearance: "light",
    });
    try {
      const roamLayer = await aiPetLayerState(maleRoamPage);
      check(roamLayer.roaming === "true", "性别漫游：男版桌面默认 data-roaming=true", JSON.stringify(roamLayer));
      const maleMascot = await mascotGenderState(maleRoamPage);
      check(maleMascot.gender === "male", "性别漫游：漫游状态下仍是男版", JSON.stringify(maleMascot));
      const moved = await waitForRoamMovement(maleRoamPage, { timeout: 12000, minDistance: 30 });
      check(
        moved.moved,
        "性别漫游：男版仍会自行漫游（不回归）",
        JSON.stringify({ moved: moved.moved, distance: moved.distance, elapsed: moved.elapsed }),
      );
    } finally {
      await maleRoamPage.close().catch(() => undefined);
    }

    // ---------- J. 手机 390×844 无性别入口 / 仍是旧卡片 ----------
    const genderMobile = await openApp(browser, {
      token: me.token,
      userId: meUserId,
      petState: seedPetStateRoamOff(),
      label: "gender-mobile",
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 3,
      appearance: "light",
      isMobile: true,
      hasTouch: true,
    });
    try {
      await clickPet(genderMobile);
      const mobileCard = await genderMobile
        .waitForSelector(CARD, { state: "visible", timeout: 8000 })
        .then(() => true)
        .catch(() => false);
      check(mobileCard, "性别手机：单击宠物仍是旧快捷卡");
      await genderMobile
        .locator(CARD)
        .first()
        .locator('[data-testid="ai-pet-settings"]')
        .first()
        .click({ timeout: 6000 })
        .catch(() => undefined);
      await genderMobile.waitForTimeout(400);
      const mobileGenderCount = await genderMobile.locator(GENDER).count();
      check(mobileGenderCount === 0, "性别手机：390×844 不出现性别切换入口", `count=${mobileGenderCount}`);
      const mobileOverflow = await genderMobile.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth + 1,
      );
      check(!mobileOverflow, "性别手机：无横向溢出");
      await snap(genderMobile, "gender-mobile.png");
      await closeAllPetPanels(genderMobile);
    } finally {
      await genderMobile.close().catch(() => undefined);
    }
  });

  // =========================================================================
  // v5 §19.3：形象重做「蓝调校园」视觉验收（参考特征 / 头颈躯干 / 爱心气泡 /
  //          10 表情·3 皮肤·尺寸·深色·reducedMotion / 实际卡片与语音面板）
  // =========================================================================
  await section("26. v5 蓝调校园：参考特征 / 头颈躯干 / 爱心气泡 / 表情皮肤尺寸", async () => {
    const featureDetail = (snap) => JSON.stringify({
      gender: snap?.gender ?? null,
      expression: snap?.expression ?? null,
      hair: snap?.hair
        ? {
            front: snap.hair.frontVisible,
            bun: snap.hair.bunVisible,
            bangs: snap.hair.bangsVisible,
            sideLocks: snap.hair.sideLocksVisible,
          }
        : null,
      outfit: snap?.outfit
        ? {
            collar: snap.outfit.collarVisible,
            bowBlue: snap.outfit.bowBlueCount,
            bowYellow: snap.outfit.bowYellowCount,
            skirt: snap.outfit.skirtVisible,
            pants: snap.outfit.pantsCount,
            socks: snap.outfit.sockCount,
            shoes: snap.outfit.shoeCount,
          }
        : null,
      face: snap?.faceParts
        ? {
            eyesOpen: snap.faceParts.eyesOpenCount,
            eyesWink: snap.faceParts.eyesWinkCount,
            fang: snap.faceParts.fangVisible,
            heartOpacity: snap.faceParts.heartOpacity,
          }
        : null,
    });

    // ---------- A. 女版 v5 ----------
    const v5Female = await openApp(browser, {
      token: me.token,
      userId: meUserId,
      petState: seedPetStateRoamOff(),
      voiceState: seedPetVoiceStateOff(),
      label: "v5-female",
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 2,
      appearance: "light",
    });
    try {
      const female = await v5Snapshot(v5Female);
      check(female.found, "v5：女版角色可渲染");
      check(female.gender === "female", "v5：默认仍为女版（data-gender=female）", featureDetail(female));
      check(
        Boolean(female.hair?.frontVisible && female.hair?.backVisible && female.hair?.bunVisible && female.hair?.bangsVisible),
        "v5 女版：深海蓝发 + 高髻 + 碎刘海节点齐全（hair-front / bun / bangs）",
        featureDetail(female),
      );
      const hairColors = ["--pet-hair-dark", "--pet-hair-mid", "--pet-hair-light"]
        .map((name) => parseCssColor(female.cssVars?.[name]))
        .filter(Boolean);
      check(
        hairColors.filter((color) => isBlueDominant(color)).length >= 2,
        "v5 女版：发色为深海蓝系（--pet-hair-dark/mid/light 蓝通道占优）",
        JSON.stringify(female.cssVars),
      );
      check(
        Boolean(female.hair?.sideLocksVisible),
        "v5 女版：长卷侧发（pet-side-locks）可见",
        featureDetail(female),
      );
      const head = female.body?.head;
      const bun = female.hair?.bun;
      check(
        Boolean(head && bun) &&
          bun.t <= head.t + head.h * 0.35 &&
          Math.abs((bun.l + bun.r) / 2 - (head.l + head.r) / 2) <= head.w * 0.32,
        "v5 女版：高髻位于头顶中线（非侧挂）",
        JSON.stringify({ head, bun }),
      );
      const neck = female.body?.neck;
      const body = female.body?.torso;
      check(
        Boolean(head && neck && body) &&
          neck.t <= head.b + head.h * 0.4 &&
          neck.b >= body.t - 12 &&
          head.b >= body.t - head.h * 0.9,
        "v5：女版头/颈/躯干连接自然（无悬空头）",
        JSON.stringify({ head, neck, body }),
      );
      const femaleFaceRatio = head && female.mascotBox && female.body?.face
        ? female.body.face.h / female.mascotBox.h
        : 0;
      check(
        femaleFaceRatio >= 0.28 && femaleFaceRatio <= 0.48,
        "v5：女版约 3 头身比例（脸占 28%–48%）",
        `faceRatio=${femaleFaceRatio.toFixed(3)}`,
      );
      const outfit = female.outfit;
      check(
        Boolean(outfit?.shirtVisible && outfit?.collarVisible) &&
          isNearWhite(parseCssColor(outfit?.collarFill)),
        "v5 女版：奶油白有领短袖衬衫（shirt + collar 可见且近白）",
        JSON.stringify({ shirt: outfit?.shirtVisible, collar: outfit?.collarVisible, collarFill: outfit?.collarFill }),
      );
      const bowBlue = parseCssColor(female.cssVars?.["--pet-bow-blue-1"]);
      const bowYellow = parseCssColor(female.cssVars?.["--pet-bow-yellow-1"]);
      check(
        (outfit?.bowBlueCount ?? 0) >= 2 &&
          (outfit?.bowYellowCount ?? 0) >= 2 &&
          (outfit?.bowKnotBlueCount ?? 0) >= 1 &&
          (outfit?.bowKnotYellowCount ?? 0) >= 1 &&
          (outfit?.bowTailBlueCount ?? 0) >= 1 &&
          (outfit?.bowTailYellowCount ?? 0) >= 1 &&
          isBlueDominant(bowBlue) &&
          isYellowDominant(bowYellow),
        "v5 女版：蓝/黄多层蝴蝶结（蓝黄两色 + 结扣 + 飘带齐全、颜色正确）",
        JSON.stringify({
          blue: outfit?.bowBlueCount,
          yellow: outfit?.bowYellowCount,
          knots: [outfit?.bowKnotBlueCount, outfit?.bowKnotYellowCount],
          tails: [outfit?.bowTailBlueCount, outfit?.bowTailYellowCount],
          bowBlueVar: female.cssVars?.["--pet-bow-blue-1"],
          bowYellowVar: female.cssVars?.["--pet-bow-yellow-1"],
        }),
      );
      const skirt1 = parseCssColor(female.cssVars?.["--pet-skirt-1"]);
      const skirt2 = parseCssColor(female.cssVars?.["--pet-skirt-2"]);
      check(
        Boolean(outfit?.skirtVisible) &&
          (outfit?.pleatCount ?? 0) >= 4 &&
          isBlueDominant(skirt1) &&
          isBlueDominant(skirt2),
        "v5 女版：灰蓝百褶裙（裙身 + ≥4 条褶线、灰蓝色）",
        JSON.stringify({
          skirt: outfit?.skirtVisible,
          pleats: outfit?.pleatCount,
          skirt1: female.cssVars?.["--pet-skirt-1"],
          skirt2: female.cssVars?.["--pet-skirt-2"],
        }),
      );
      const shoe1 = parseCssColor(female.cssVars?.["--pet-shoe-1"]);
      const shoe2 = parseCssColor(female.cssVars?.["--pet-shoe-2"]);
      check(
        (outfit?.pantsCount ?? 0) === 0 &&
          (outfit?.sockCount ?? 0) === 2 &&
          isNearWhite(parseCssColor(outfit?.sockStroke)) &&
          (outfit?.shoeCount ?? 0) === 2 &&
          isDarkColor(shoe1) &&
          isDarkColor(shoe2),
        "v5 女版：百褶裙（非长裤）+ 白短袜 + 深色乐福鞋（各 2 只、颜色正确）",
        JSON.stringify({
          pants: outfit?.pantsCount,
          socks: outfit?.sockCount,
          sockStroke: outfit?.sockStroke,
          shoes: outfit?.shoeCount,
          shoe1: female.cssVars?.["--pet-shoe-1"],
          shoe2: female.cssVars?.["--pet-shoe-2"],
        }),
      );
      const femaleShowcase = await buildMascotShowcase(v5Female, {
        title: "v5 蓝调校园 · 女版（340 / 120 / 96 / 56px）",
        cells: [
          { size: 340, label: "340px" },
          { size: 120, label: "120px" },
          { size: 96, label: "96px" },
          { size: 56, label: "56px" },
        ],
      });
      check(
        Boolean(femaleShowcase.ok) && femaleShowcase.cells?.length === 4,
        "v5：女版展示层生成（340/120/96/56px）",
        JSON.stringify({ ok: femaleShowcase.ok }),
      );
      check(
        (femaleShowcase.cells ?? []).every(
          (cell) => cell.mascotBox.width > 0 && cell.mascotBox.height > 0,
        ),
        "v5：女版 56/96/120/340px 均无零尺寸",
        JSON.stringify(femaleShowcase.cells?.map((cell) => ({ size: cell.size, box: cell.mascotBox }))),
      );
      await screenshotShowcase(v5Female, `${SHOTS_DIR}/v5-female-showcase.png`);
      await removeShowcase(v5Female);

      const femaleGrid = await buildMascotGridOverlay(v5Female);
      check(
        Boolean(femaleGrid.ok) && femaleGrid.cloneCount === 16,
        "v5：女版 16 副本网格（10 表情 / 3 皮肤 / 3 尺寸）",
        JSON.stringify({ cloneCount: femaleGrid.cloneCount }),
      );
      check(
        femaleGrid.expressionsSeen?.length === 10,
        "v5：10 个 data-expression 全部渲染",
        JSON.stringify(femaleGrid.expressionsSeen),
      );
      check(
        femaleGrid.skinSignatures?.length === 3 && new Set(femaleGrid.skinSignatures).size === 3,
        "v5：3 套皮肤计算样式 / 调色板不同（确实换色）",
        JSON.stringify(femaleGrid.skinSignatures?.map((sig) => sig.slice(0, 30))),
      );
      check(
        femaleGrid.zeroSize === 0 && femaleGrid.svgOutside === 0,
        "v5：女版网格无零尺寸 / 无裁切",
        JSON.stringify({ zeroSize: femaleGrid.zeroSize, svgOutside: femaleGrid.svgOutside }),
      );
      await snap(v5Female, "v5-female-grid.png");
      await removeMascotGridOverlay(v5Female);

      // happy：单眼 wink + 小虎牙 + 爱心气泡 companion
      await setMascotExpression(v5Female, "happy");
      const happy = await v5Snapshot(v5Female);
      check(
        happy.faceParts?.eyesWinkCount === 1 && happy.faceParts?.eyesOpenCount === 1,
        "v5：happy 单眼 wink（一只睁眼 + 一只 wink 笑眼）",
        JSON.stringify({ open: happy.faceParts?.eyesOpenCount, wink: happy.faceParts?.eyesWinkCount }),
      );
      check(
        Boolean(happy.faceParts?.fangVisible),
        "v5：happy 小虎牙可见（pet-mouth-fang）",
        featureDetail(happy),
      );
      check(
        Boolean(happy.faceParts?.mouthGrinVisible),
        "v5：happy 咧嘴嘴型可见（pet-mouth--grin）",
        featureDetail(happy),
      );
      const heart1 = parseCssColor(happy.cssVars?.["--pet-heart-1"]);
      check(
        (happy.faceParts?.heartOpacity ?? 0) >= 0.95 &&
          Boolean(happy.faceParts?.heartBubbleBox) &&
          isPinkish(heart1),
        "v5：happy 爱心气泡 companion 可见（透明度拉满 + 粉心）",
        JSON.stringify({
          heartOpacity: happy.faceParts?.heartOpacity,
          bubble: happy.faceParts?.heartBubbleBox,
          heartVar: happy.cssVars?.["--pet-heart-1"],
        }),
      );
      const bubble = happy.faceParts?.heartBubbleBox;
      const eyeUnion = unionBoxes(happy.faceParts?.eyeBoxes ?? []);
      const mouthUnion = unionBoxes(happy.faceParts?.mouthBoxes ?? []);
      const bubbleInside = Boolean(
        bubble &&
          happy.mascotBox &&
          bubble.l >= happy.mascotBox.l - 2 &&
          bubble.r <= happy.mascotBox.r + 2 &&
          bubble.t >= happy.mascotBox.t - 2 &&
          bubble.b <= happy.mascotBox.b + 2,
      );
      check(
        bubbleInside,
        "v5：爱心气泡完整落在角色盒内（不超屏 / 不飞出）",
        JSON.stringify({ bubble, mascotBox: happy.mascotBox }),
      );
      check(
        Boolean(bubble) && !boxesOverlap(bubble, eyeUnion) && !boxesOverlap(bubble, mouthUnion),
        "v5：爱心气泡不遮挡眼睛 / 嘴",
        JSON.stringify({ bubble, eyeUnion, mouthUnion }),
      );
      const femaleHappyShowcase = await buildMascotShowcase(v5Female, {
        title: "v5 蓝调校园 · happy（单眼 wink + 小虎牙 + 爱心气泡）",
        cells: [
          { size: 340, expression: "happy", label: "happy · 340px" },
          { size: 160, expression: "happy", label: "happy · 160px" },
        ],
      });
      check(
        Boolean(femaleHappyShowcase.ok),
        "v5：happy 特写展示层生成（wink / 虎牙 / 爱心气泡）",
        JSON.stringify({ ok: femaleHappyShowcase.ok }),
      );
      await screenshotShowcase(v5Female, `${SHOTS_DIR}/v5-happy-wink.png`);
      await removeShowcase(v5Female);
      await setMascotExpression(v5Female, "idle");
      const idleAgain = await v5Snapshot(v5Female);
      check(
        (idleAgain.faceParts?.heartOpacity ?? 1) < 0.6 &&
          (idleAgain.faceParts?.heartOpacity ?? 1) < (happy.faceParts?.heartOpacity ?? 1) - 0.3,
        "v5：idle 时爱心气泡淡出为背景装饰（happy 才拉满）",
        JSON.stringify({
          idleOpacity: idleAgain.faceParts?.heartOpacity,
          happyOpacity: happy.faceParts?.heartOpacity,
        }),
      );

      // ---- v5.1 眼睛人性化：杏仁眼 / 细睫 / 单柔和竖向高光 / 眼睑褶 / 卧蚕 / wink 自然闭眼 ----
      const femaleEyes = await v5EyeSnapshot(v5Female);
      check(
        femaleEyes.eyeWhiteCount === 2 &&
          femaleEyes.eyeRatios.length === 2 &&
          femaleEyes.eyeRatios.every((ratio) => ratio >= 1.02 && ratio <= 1.95),
        "v5.1 女版：睁眼为杏仁形（2 只眼、宽高比 1.02–1.95）",
        JSON.stringify({ count: femaleEyes.eyeWhiteCount, ratios: femaleEyes.eyeRatios }),
      );
      check(
        femaleEyes.irisRatios.length === 2 &&
          femaleEyes.irisRatios.every((ratio) => ratio <= 0.8),
        "v5.1 女版：虹膜相对眼白缩小（≤0.80）",
        JSON.stringify(femaleEyes.irisRatios),
      );
      check(
        femaleEyes.maxLashWidth > 0 && femaleEyes.maxLashWidth <= 2.4,
        "v5.1 女版：上睫毛变细（最大描边 ≤2.4）",
        `maxLashWidth=${femaleEyes.maxLashWidth}`,
      );
      check(
        femaleEyes.hardRingCount === 0 && femaleEyes.scleraOpacity <= 0.4,
        "v5.1 女版：无整圈黑下眼环（无粗下眼线；sclera 柔影 ≤0.4）",
        JSON.stringify({ hardRing: femaleEyes.hardRingCount, scleraOpacity: femaleEyes.scleraOpacity }),
      );
      check(
        femaleEyes.shineCount === 2 && femaleEyes.sparkCount === 2 && femaleEyes.warmCount === 2,
        "v5.1 女版：高光自然（每眼 1 大 shine + 1 小 spark + 下部暖反光 warm）",
        JSON.stringify({ shine: femaleEyes.shineCount, spark: femaleEyes.sparkCount, warm: femaleEyes.warmCount }),
      );
      check(
        femaleEyes.lidCreaseCount >= 2 && femaleEyes.lidWarmCount >= 2 && femaleEyes.aegyoCount === 2,
        "v5.1 女版：有眼睑褶 + 下眼睑暖线 + 卧蚕节点",
        JSON.stringify({
          crease: femaleEyes.lidCreaseCount,
          lidWarm: femaleEyes.lidWarmCount,
          aegyo: femaleEyes.aegyoCount,
        }),
      );
      await setMascotExpression(v5Female, "happy");
      const femaleWinkEyes = await v5EyeSnapshot(v5Female);
      check(
        femaleWinkEyes.winkVisible &&
          femaleWinkEyes.winkLashCount >= 2 &&
          femaleWinkEyes.winkSoftCount >= 1 &&
          femaleWinkEyes.winkWhiteCount === 0 &&
          femaleWinkEyes.winkIrisCount === 0,
        "v5.1 女版：wink 为自然闭眼弧（细睫毛 + 下眼睑淡线、闭眼内无眼白/虹膜）",
        JSON.stringify({
          wink: femaleWinkEyes.winkVisible,
          lash: femaleWinkEyes.winkLashCount,
          soft: femaleWinkEyes.winkSoftCount,
          white: femaleWinkEyes.winkWhiteCount,
          iris: femaleWinkEyes.winkIrisCount,
        }),
      );
      await setMascotExpression(v5Female, "curious");
      const femaleLookEyes = await v5EyeSnapshot(v5Female);
      check(
        femaleLookEyes.expression === "curious" && femaleLookEyes.eyesOpenCount === 2,
        "v5.1 女版：看侧（curious）时双眼睁开、视线偏移",
        JSON.stringify({
          expression: femaleLookEyes.expression,
          open: femaleLookEyes.eyesOpenCount,
          irisTransform: femaleLookEyes.irisTransform,
        }),
      );
      const femaleEyesShowcase = await buildMascotShowcase(v5Female, {
        title: "v5.1 眼睛 · 女版（睁眼 / wink / 看侧，340px）",
        cells: [
          { size: 340, expression: "idle", label: "睁眼 · idle" },
          { size: 340, expression: "happy", label: "wink · happy" },
          { size: 340, expression: "curious", label: "看侧 · curious" },
        ],
      });
      check(
        Boolean(femaleEyesShowcase.ok) &&
          (femaleEyesShowcase.cells ?? []).every((cell) => (cell.features?.eyeWhite ?? 0) > 0),
        "v5.1：女版眼睛三态特写层生成（睁眼 / wink / 看侧）",
        JSON.stringify({ ok: femaleEyesShowcase.ok }),
      );
      await screenshotShowcase(v5Female, `${SHOTS_DIR}/v5e-female-eyes.png`);
      await removeShowcase(v5Female);
      await setMascotExpression(v5Female, "idle");
      const femaleEyeSizes = await buildMascotShowcase(v5Female, {
        title: "v5.1 小尺寸识别 · 女版（96 / 56px）",
        cells: [
          { size: 96, expression: "idle", label: "96px" },
          { size: 56, expression: "idle", label: "56px" },
          { size: 96, expression: "happy", label: "96px · happy" },
        ],
      });
      check(
        Boolean(femaleEyeSizes.ok) &&
          (femaleEyeSizes.cells ?? []).every(
            (cell) =>
              (cell.features?.eyeWhite ?? 0) > 0 &&
              (cell.features?.bowBlue ?? 0) > 0 &&
              (cell.features?.hairFront ?? 0) > 0,
          ),
        "v5.1：女版 96/56px 仍可识别（眼白 / 蓝发 / 蝴蝶结可见）",
        JSON.stringify(femaleEyeSizes.cells?.map((cell) => ({ size: cell.size, features: cell.features }))),
      );
      await screenshotShowcase(v5Female, `${SHOTS_DIR}/v5e-small-eyes.png`);
      await removeShowcase(v5Female);

      const femaleCardShown = await openCardWithRetry(v5Female);
      check(femaleCardShown, "v5：女版快捷卡可打开");
      const femaleCard = await v5Snapshot(v5Female, CARD);
      check(
        Boolean(femaleCard.found) && femaleCard.gender === "female",
        "v5：快捷卡 / 设置入口里的形象为女版",
        featureDetail(femaleCard),
      );
      await snap(v5Female, "v5-card-female-verify.png");
      await closeAllPetPanels(v5Female);
    } finally {
      await v5Female.close().catch(() => undefined);
    }

    // ---------- B. 男版 v5 ----------
    const v5Male = await openApp(browser, {
      token: me.token,
      userId: meUserId,
      petState: { ...seedPetStateRoamOff(), gender: "male" },
      voiceState: { ...seedPetVoiceStateOff(), gender: "male" },
      label: "v5-male",
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 2,
      appearance: "light",
    });
    try {
      const male = await v5Snapshot(v5Male);
      check(
        Boolean(male.found) && male.gender === "male",
        "v5：男版角色可渲染（data-gender=male）",
        featureDetail(male),
      );
      const maleHairColors = ["--pet-hair-dark", "--pet-hair-mid", "--pet-hair-light"]
        .map((name) => parseCssColor(male.cssVars?.[name]))
        .filter(Boolean);
      check(
        Boolean(male.hair?.frontVisible && male.hair?.backVisible && male.hair?.bunVisible && male.hair?.bangsVisible) &&
          maleHairColors.filter((color) => isBlueDominant(color)).length >= 2,
        "v5 男版：同色系短波浪蓝发 + 小发髻 / 呆毛 + 碎刘海",
        featureDetail(male),
      );
      const maleHead = male.body?.head;
      const maleNeck = male.body?.neck;
      const maleBody = male.body?.torso;
      check(
        Boolean(maleHead && maleNeck && maleBody) &&
          maleNeck.t <= maleHead.b + maleHead.h * 0.4 &&
          maleNeck.b >= maleBody.t - 12 &&
          maleHead.b >= maleBody.t - maleHead.h * 0.9,
        "v5：男版头/颈/躯干连接自然（无悬空头）",
        JSON.stringify({ head: maleHead, neck: maleNeck, body: maleBody }),
      );
      const maleFaceRatio = maleHead && male.mascotBox && male.body?.face
        ? male.body.face.h / male.mascotBox.h
        : 0;
      check(
        maleFaceRatio >= 0.28 && maleFaceRatio <= 0.48,
        "v5：男版约 3 头身比例（脸占 28%–48%）",
        `faceRatio=${maleFaceRatio.toFixed(3)}`,
      );
      const maleOutfit = male.outfit;
      check(
        Boolean(maleOutfit?.shirtVisible && maleOutfit?.collarVisible) &&
          isNearWhite(parseCssColor(maleOutfit?.collarFill)) &&
          (maleOutfit?.bowBlueCount ?? 0) >= 2 &&
          (maleOutfit?.bowYellowCount ?? 0) >= 2 &&
          isBlueDominant(parseCssColor(male.cssVars?.["--pet-bow-blue-1"])) &&
          isYellowDominant(parseCssColor(male.cssVars?.["--pet-bow-yellow-1"])),
        "v5 男版：白衬衫领子 + 蓝/黄领结（颜色正确）",
        JSON.stringify({
          collar: maleOutfit?.collarVisible,
          collarFill: maleOutfit?.collarFill,
          blue: maleOutfit?.bowBlueCount,
          yellow: maleOutfit?.bowYellowCount,
        }),
      );
      const maleShoe1 = parseCssColor(male.cssVars?.["--pet-shoe-1"]);
      const maleShoe2 = parseCssColor(male.cssVars?.["--pet-shoe-2"]);
      check(
        (maleOutfit?.pantsCount ?? 0) >= 2 &&
          !maleOutfit?.skirtVisible &&
          (maleOutfit?.sockCount ?? 0) === 2 &&
          isNearWhite(parseCssColor(maleOutfit?.sockStroke)) &&
          (maleOutfit?.shoeCount ?? 0) === 2 &&
          isDarkColor(maleShoe1) &&
          isDarkColor(maleShoe2),
        "v5 男版：灰蓝长裤（非裙子）+ 白袜 + 深色乐福鞋",
        JSON.stringify({
          pants: maleOutfit?.pantsCount,
          skirt: maleOutfit?.skirtVisible,
          socks: maleOutfit?.sockCount,
          shoes: maleOutfit?.shoeCount,
        }),
      );
      const maleShowcase = await buildMascotShowcase(v5Male, {
        title: "v5 蓝调校园 · 男版（340 / 120 / 96 / 56px）",
        cells: [
          { size: 340, label: "340px" },
          { size: 120, label: "120px" },
          { size: 96, label: "96px" },
          { size: 56, label: "56px" },
        ],
      });
      check(
        Boolean(maleShowcase.ok) &&
          (maleShowcase.cells ?? []).every(
            (cell) => cell.mascotBox.width > 0 && cell.mascotBox.height > 0,
          ),
        "v5：男版 56/96/120/340px 展示层无零尺寸",
        JSON.stringify({ ok: maleShowcase.ok }),
      );
      await screenshotShowcase(v5Male, `${SHOTS_DIR}/v5-male-showcase.png`);
      await removeShowcase(v5Male);
      const maleGrid = await buildMascotGridOverlay(v5Male);
      check(
        Boolean(maleGrid.ok) && maleGrid.cloneCount === 16 && maleGrid.maleClones === 16,
        "v5：男版 16 副本网格且全部男版",
        JSON.stringify({ cloneCount: maleGrid.cloneCount, maleClones: maleGrid.maleClones }),
      );
      check(
        maleGrid.expressionsSeen?.length === 10 && maleGrid.zeroSize === 0 && maleGrid.svgOutside === 0,
        "v5：男版 10 表情齐全、网格无零尺寸 / 无裁切",
        JSON.stringify({
          expressions: maleGrid.expressionsSeen?.length,
          zeroSize: maleGrid.zeroSize,
          svgOutside: maleGrid.svgOutside,
        }),
      );
      await snap(v5Male, "v5-male-grid.png");
      await removeMascotGridOverlay(v5Male);
      await setMascotExpression(v5Male, "happy");
      const maleHappy = await v5Snapshot(v5Male);
      const maleBubble = maleHappy.faceParts?.heartBubbleBox;
      const maleEyeUnion = unionBoxes(maleHappy.faceParts?.eyeBoxes ?? []);
      const maleMouthUnion = unionBoxes(maleHappy.faceParts?.mouthBoxes ?? []);
      check(
        maleHappy.faceParts?.eyesWinkCount === 1 &&
          maleHappy.faceParts?.eyesOpenCount === 1 &&
          Boolean(maleHappy.faceParts?.fangVisible) &&
          (maleHappy.faceParts?.heartOpacity ?? 0) >= 0.95 &&
          isPinkish(parseCssColor(maleHappy.cssVars?.["--pet-heart-1"])),
        "v5 男版：happy 单眼 wink + 小虎牙 + 爱心气泡",
        featureDetail(maleHappy),
      );
      check(
        Boolean(maleBubble) &&
          !boxesOverlap(maleBubble, maleEyeUnion) &&
          !boxesOverlap(maleBubble, maleMouthUnion),
        "v5 男版：爱心气泡不遮挡眼睛 / 嘴",
        JSON.stringify({ bubble: maleBubble, eyeUnion: maleEyeUnion, mouthUnion: maleMouthUnion }),
      );
      await setMascotExpression(v5Male, "idle");
      // ---- v5.1 男版眼睛：同款杏仁眼 / 细睫 / 高光 / 褶 / wink 自然闭眼 ----
      const maleEyesIdle = await v5EyeSnapshot(v5Male);
      check(
        maleEyesIdle.eyeWhiteCount === 2 &&
          maleEyesIdle.eyeRatios.every((ratio) => ratio >= 1.02 && ratio <= 1.95) &&
          maleEyesIdle.irisRatios.every((ratio) => ratio <= 0.8) &&
          maleEyesIdle.maxLashWidth > 0 &&
          maleEyesIdle.maxLashWidth <= 2.4 &&
          maleEyesIdle.hardRingCount === 0 &&
          maleEyesIdle.shineCount === 2 &&
          maleEyesIdle.sparkCount === 2 &&
          maleEyesIdle.warmCount === 2 &&
          maleEyesIdle.lidCreaseCount >= 2 &&
          maleEyesIdle.lidWarmCount >= 2,
        "v5.1 男版：杏仁眼 / 虹膜缩小 / 细睫 / 无黑下眼环 / 三件套高光 / 眼睑褶齐全",
        JSON.stringify({
          ratios: maleEyesIdle.eyeRatios,
          iris: maleEyesIdle.irisRatios,
          lash: maleEyesIdle.maxLashWidth,
          ring: maleEyesIdle.hardRingCount,
          shine: [maleEyesIdle.shineCount, maleEyesIdle.sparkCount, maleEyesIdle.warmCount],
          crease: [maleEyesIdle.lidCreaseCount, maleEyesIdle.lidWarmCount],
        }),
      );
      await setMascotExpression(v5Male, "happy");
      const maleEyesWink = await v5EyeSnapshot(v5Male);
      check(
        maleEyesWink.winkVisible &&
          maleEyesWink.winkLashCount >= 2 &&
          maleEyesWink.winkSoftCount >= 1 &&
          maleEyesWink.winkWhiteCount === 0 &&
          maleEyesWink.winkIrisCount === 0,
        "v5.1 男版：wink 为自然闭眼弧（细睫毛 + 下眼睑淡线）",
        JSON.stringify({
          wink: maleEyesWink.winkVisible,
          lash: maleEyesWink.winkLashCount,
          soft: maleEyesWink.winkSoftCount,
        }),
      );
      await setMascotExpression(v5Male, "curious");
      const maleEyesShowcase = await buildMascotShowcase(v5Male, {
        title: "v5.1 眼睛 · 男版（睁眼 / wink / 看侧，340px）",
        cells: [
          { size: 340, expression: "idle", label: "睁眼 · idle" },
          { size: 340, expression: "happy", label: "wink · happy" },
          { size: 340, expression: "curious", label: "看侧 · curious" },
        ],
      });
      check(
        Boolean(maleEyesShowcase.ok) &&
          (maleEyesShowcase.cells ?? []).every((cell) => (cell.features?.eyeWhite ?? 0) > 0),
        "v5.1：男版眼睛三态特写层生成（睁眼 / wink / 看侧）",
        JSON.stringify({ ok: maleEyesShowcase.ok }),
      );
      await screenshotShowcase(v5Male, `${SHOTS_DIR}/v5e-male-eyes.png`);
      await removeShowcase(v5Male);
      await setMascotExpression(v5Male, "idle");
      const maleEyeSizes = await buildMascotShowcase(v5Male, {
        title: "v5.1 小尺寸识别 · 男版（96 / 56px）",
        cells: [
          { size: 96, expression: "idle", label: "96px" },
          { size: 56, expression: "idle", label: "56px" },
        ],
      });
      check(
        Boolean(maleEyeSizes.ok) &&
          (maleEyeSizes.cells ?? []).every(
            (cell) =>
              (cell.features?.eyeWhite ?? 0) > 0 &&
              (cell.features?.bowBlue ?? 0) > 0 &&
              (cell.features?.hairFront ?? 0) > 0,
          ),
        "v5.1：男版 96/56px 仍可识别（眼白 / 蓝发 / 蝴蝶结可见）",
        JSON.stringify(maleEyeSizes.cells?.map((cell) => ({ size: cell.size, features: cell.features }))),
      );
      await removeShowcase(v5Male);

      const maleCardShown = await openCardWithRetry(v5Male);
      check(maleCardShown, "v5：男版快捷卡可打开");
      const maleCard = await v5Snapshot(v5Male, CARD);
      check(
        Boolean(maleCard.found) && maleCard.gender === "male",
        "v5：快捷卡内形象为男版",
        featureDetail(maleCard),
      );
      await snap(v5Male, "v5-card-male-verify.png");
      await closeAllPetPanels(v5Male);
    } finally {
      await v5Male.close().catch(() => undefined);
    }

    // ---------- C. 深色：可见 + 网格 ----------
    const v5Dark = await openApp(browser, {
      token: me.token,
      userId: meUserId,
      petState: seedPetStateRoamOff(),
      voiceState: seedPetVoiceStateOff(),
      label: "v5-dark",
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 2,
      appearance: "dark",
    });
    try {
      const darkSnap = await v5Snapshot(v5Dark);
      check(
        Boolean(darkSnap.found && darkSnap.hair?.frontVisible && darkSnap.outfit?.shirtVisible),
        "v5：深色模式下角色可见（发 / 衬衫仍在）",
        featureDetail(darkSnap),
      );
      const darkGrid = await buildMascotGridOverlay(v5Dark);
      check(
        Boolean(darkGrid.ok) && darkGrid.cloneCount === 16 && darkGrid.zeroSize === 0 && darkGrid.svgOutside === 0,
        "v5：深色 16 副本网格无零尺寸 / 无裁切",
        JSON.stringify({
          cloneCount: darkGrid.cloneCount,
          zeroSize: darkGrid.zeroSize,
          svgOutside: darkGrid.svgOutside,
        }),
      );
      await snap(v5Dark, "v5-dark-grid.png");
      await removeMascotGridOverlay(v5Dark);
    } finally {
      await v5Dark.close().catch(() => undefined);
    }

    // ---------- D. reducedMotion：无无限动画 ----------
    const v5Reduced = await openApp(browser, {
      token: me.token,
      userId: meUserId,
      petState: seedPetStateRoamOff(),
      voiceState: seedPetVoiceStateOff(),
      label: "v5-reduced",
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 1,
      appearance: "light",
      reducedMotion: "reduce",
    });
    try {
      check(await isPetVisible(v5Reduced), "v5：reducedMotion 下角色仍渲染");
      const motion = await findInfiniteAnimations(v5Reduced);
      check(
        motion.offenderCount === 0,
        "v5：reducedMotion 下角色 / 爱心气泡无无限循环动画",
        JSON.stringify(motion),
      );
      await snap(v5Reduced, "v5-reduced.png");
    } finally {
      await v5Reduced.close().catch(() => undefined);
    }

    // ---------- E. 实际页面：语音面板里的形象（女 / 男各 1 张）----------
    for (const gender of ["female", "male"]) {
      const voicePage = await openApp(browser, {
        token: me.token,
        userId: meUserId,
        petState: { ...seedPetStateRoamOff(), gender },
        voiceState: {
          v: 1,
          enabled: true,
          autoListen: false,
          clickAction: "voice",
          voiceURI: null,
          rate: 1,
          pitch: 1,
          announce: false,
          gender,
        },
        voiceStubs: { tts: true, mic: true },
        bootstrapAsr: true,
        label: `v5-voice-${gender}`,
        viewport: { width: 1440, height: 900 },
        deviceScaleFactor: 2,
        appearance: "light",
      });
      try {
        const genderLabel = gender === "female" ? "女版" : "男版";
        await clickPet(voicePage);
        const panelShown = await voicePage
          .waitForSelector(VOICE, { state: "visible", timeout: 12000 })
          .then(() => true)
          .catch(() => false);
        check(panelShown, `v5：${genderLabel}语音面板可打开`);
        const panelPet = await v5Snapshot(voicePage);
        check(
          Boolean(panelPet.found) && panelPet.gender === gender,
          `v5：${genderLabel}语音面板页面形象正确`,
          featureDetail(panelPet),
        );
        await snap(voicePage, `v5-voice-panel-${gender}-verify.png`);
      } finally {
        await voicePage.close().catch(() => undefined);
      }
    }
  });

  // ---------- 27. 全程错误为零 ----------
  await section("27. 全程 pageerror / console.error", async () => {
    check(
      errors.length === 0,
      "全程无 pageerror / console.error",
      errors.slice(0, 10).join(" | "),
    );
  });
} catch (error) {
  fatalError = error;
  const message = `致命错误：${error instanceof Error ? error.message : String(error)}`;
  failures.push(message);
  console.error(`\n✘ ${message}`);
  if (error instanceof Error && error.stack) console.error(error.stack);
} finally {
  if (browser) await browser.close().catch(() => undefined);

  const summary = {
    base: BASE,
    script: "scripts/test-ai-pet.mjs",
    checks: checks.length,
    failures: failures.length,
    passed: checks,
    failureDetails: failures,
    pageErrors: errors,
    notes,
    screenshots,
    shotsDir: SHOTS_DIR,
    fatalError: fatalError ? String(fatalError.message ?? fatalError) : null,
  };
  console.log("\n========================================");
  console.log(`通过 ${checks.length} 项，失败 ${failures.length} 项`);
  if (failures.length > 0) {
    console.log("\n失败明细：");
    failures.forEach((item, index) => console.log(`  ${index + 1}. ${item}`));
  }
  if (errors.length > 0) {
    console.log("\n页面错误：");
    errors.forEach((item) => console.log(`  - ${item}`));
  }
  if (screenshots.length > 0) {
    console.log(`\n截图 ${screenshots.length} 张：${screenshots.map((item) => item.replace(`${SHOTS_DIR}/`, "")).join(", ")}`);
  }
  console.log("\nJSON 结果：");
  console.log(JSON.stringify(summary, null, 2));
  console.log("========================================");
  process.exitCode = failures.length > 0 ? 1 : 0;
}
