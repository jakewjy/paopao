/**
 * 自定义新消息提示音 · 端到端回归（契约见 MESSAGE_SOUND_SPEC.md）。
 *
 * 验证用户要求的「加入可以自己添加提示音功能」：从本机选一段音频，作为「新消息提示音」。
 * 覆盖：
 *   1. 设置 →「消息提醒」→「提示音」下面出现「提示音声音」行，默认显示系统默认；
 *      点「更换」打开「提示音声音」面板，空态提示可见、系统默认项被选中；
 *   2. 上传本机 WAV → 列表出现一行（名字/大小/时长）、自动选中、
 *      localStorage `paopao:notification-prefs`.customSoundId 写入；关面板后设置行显示「自定义：…」；
 *   3. 试听：点「试听」后 AudioBufferSourceNode.start() 被调用；点「停止」后不再新增播放；
 *   4. 刷新页面：设置行仍显示自定义、面板里行仍在（IndexedDB 持久化）、customSoundId 不变；
 *   5. 后台（窗口失焦）收到新消息：自定义提示音真的开始播放（createBufferSource 探针），
 *      系统通知桩新增一条且 options.silent === true（自定义声音生效、通知静音）；
 *   6. 关掉「提示音」开关：不新增自定义播放，通知 silent === true；
 *   7. 切回「系统默认」：不新增自定义播放，通知 silent === false（系统提示音兜底）；
 *   8. 删除当前自定义提示音：列表为空、设置行回「系统默认」、customSoundId === null；
 *   9. 非法文件（.txt）/ 超大文件（>2MB .wav）：面板显示错误且列表数量不变（不写入）；
 *  10. 时长上限：31.5 秒合法 WAV（约 1.32MB < 2MB）→ 错误含「提示音最长 30 秒」、列表/localStorage 不变；
 *  11. 解码失败：.mp3 扩展名但内容为随机字节 → 错误「浏览器无法解码这个音频」、列表不新增；
 *  12. 数量上限：连传 6 个短 WAV 后第 7 个 → 错误「最多保存 6 个提示音」、添加按钮 disabled、
 *      列表仍 6 行；清理后列表回空、customSoundId 回 null；
 *  13. 总量上限：连传 5 个约 2.0MB / 20.8 秒的合法大 WAV（均在单文件上限内）后传 0.6MB →
 *      错误「总大小超过 10MB」、列表仍 5 行；清理后列表回空、customSoundId 回 null；
 *  14. 手机 390×844：设置 → 打开面板不横向溢出（scrollWidth <= innerWidth + 2），关键按钮可点；
 *  15. 全程 0 pageerror / 0 console error（过滤 favicon 404、Web Push 无痕模式提示等已知噪音）。
 *
 * 关于「真实声音」与「真实系统通知」：无头 Playwright 听不到声音，也看不到 macOS 通知中心。
 * 本测试在页面脚本之前注入两套桩，只验证「调用参数和时机」：
 *   - Web Audio 探针：包裹 window.AudioContext 的 createBufferSource()，记录每个
 *     AudioBufferSourceNode.start() 调用（window.__bufferSources），用来断言自定义提示音
 *     「真的开始播放」；同时记录 AudioContext 实例（window.__audioContexts）便于排查 suspended。
 *   - Notification 桩：permission=granted，记录 new Notification(title, options) 实例
 *     （window.__notifications，含 silent/tag/body/title），验证后台通知静音逻辑。
 *   - 前后台桩：覆盖 document.hasFocus / visibilityState / hidden + window.__setPageActive(bool)，
 *     实现里浏览器路径正是用 visibilityState === "visible" && hasFocus() 判断「有没有人在看泡泡」。
 *
 * 自包含：默认自己 spawn 独立服务（唯一端口 18907 + 全新 SQLite 库），跑完 SIGTERM 关掉并清理 DB；
 * 为防其他会话并行改代码/重建 dist 导致页面随机失败，运行前把 dist/ 快照到
 * dsh-scratchpad/message-sound-test/dist-static 并用它作为 STATIC_DIR。
 *
 * 用法：
 *   先构建前端（脚本会检查 dist/，缺失或没有提示音代码时自动构建）：
 *     node scripts/build.mjs
 *   运行：
 *     pnpm test:message-sounds
 *     或 PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" \
 *          node scripts/test-message-sounds.mjs
 *   接已有服务（不再 spawn、不动 DB）：
 *     BASE_URL=http://127.0.0.1:8787 node scripts/test-message-sounds.mjs
 *
 * 可选环境变量：
 *   BASE_URL                         连接已有服务（跳过自建服务）
 *   MESSAGE_SOUNDS_E2E_PORT          自建服务端口，默认 18907
 *   MESSAGE_SOUNDS_DB_PATH           自建服务数据库，默认 .data/message-sounds-e2e.db
 *   MESSAGE_SOUNDS_STATIC_DIR        指定静态目录（默认用 dist 快照）
 *   MESSAGE_SOUNDS_SKIP_BUILD=1      不检查/不自动构建 dist
 */
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { cp, mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";

/* ══════════════════════════ 配置 ══════════════════════════ */

const PORT = Number(process.env.MESSAGE_SOUNDS_E2E_PORT ?? 18907);
const externalServer = Boolean(process.env.BASE_URL);
const base = (process.env.BASE_URL ?? `http://127.0.0.1:${PORT}`).replace(/\/$/, "");
const dbPath = path.resolve(
  process.env.MESSAGE_SOUNDS_DB_PATH ?? ".data/message-sounds-e2e.db",
);
const distDir = path.resolve("dist");
const scratchDir = path.resolve("dsh-scratchpad/message-sound-test");
/** 共享 dist/ 可能被其他会话并行重建：先快照到测试私有目录，保证整个用例期间产物稳定。 */
const staticDir = path.resolve(
  process.env.MESSAGE_SOUNDS_STATIC_DIR ?? path.join(scratchDir, "dist-static"),
);
const serverLogPath = path.join(scratchDir, "server.log");
const shotsDir = "shots";
const skipBuild = process.env.MESSAGE_SOUNDS_SKIP_BUILD === "1";
const PREFS_KEY = "paopao:notification-prefs";

/** 本机生成的合法音频：16-bit PCM 单声道 22050Hz 440Hz 正弦，4 秒。 */
const WAV_NAME = "ding-4s.wav";
const WAV_SECONDS = 4;
const WAV_SAMPLE_RATE = 22050;
const WAV_FREQ = 440;
const wavPath = path.join(scratchDir, WAV_NAME);
/** 非法类型文件：应当被「请选择音频文件」拦截。 */
const txtPath = path.join(scratchDir, "not-audio.txt");
/** 超过 2MB 的 .wav：应当被大小上限拦截（不必是合法音频）。 */
const bigWavPath = path.join(scratchDir, "too-big.wav");
const BIG_WAV_BYTES = Math.ceil(2.5 * 1024 * 1024);

/* ── 校验边界用例用的音频（都放在 scratch 目录） ── */
/** 31.5 秒合法 WAV（22050Hz 16-bit 单声道，约 1.32MB < 2MB）：命中「最长 30 秒」分支。 */
const LONG_WAV_PATH = path.join(scratchDir, "long-31.5s.wav");
/** 7 个 1 秒短 WAV：前 6 个把音效库填满，第 7 个命中「最多保存 6 个」分支。 */
const SHORT_WAV_PATHS = Array.from({ length: 7 }, (_, index) =>
  path.join(scratchDir, `short-${index + 1}.wav`),
);
/**
 * 5 个约 2.0MB / 20.8 秒的合法 WAV（48000Hz 16-bit 单声道）。
 * 单文件 < 2MB、< 30 秒、数量 < 6，所以前 5 个都能加进去；再加第 6 个就超过 10MB 总量。
 */
const BIG_WAV_PATHS = Array.from({ length: 5 }, (_, index) =>
  path.join(scratchDir, `big-${index + 1}.wav`),
);
/** 0.6MB / 约 6.25 秒的合法 WAV：让「已用 10.0MB + 0.6MB」越过 10MB 总量上限。 */
const TOTAL_EXTRA_PATH = path.join(scratchDir, "total-over-0.6mb.wav");
/** 扩展名合法（.mp3）但内容是随机字节：命中「浏览器无法解码这个音频」分支。 */
const BROKEN_MP3_PATH = path.join(scratchDir, "broken.mp3");
/** 演示账号一键登录按钮里的名字。 */
const SENDER_NAME = "林一";
const SUBJECT_NAME = "苏晚";

await mkdir(shotsDir, { recursive: true });
await mkdir(scratchDir, { recursive: true });

/* ══════════════════════════ 测试音频生成 ══════════════════════════ */

/** 写一个合法的 16-bit PCM 单声道 WAV（带 20ms 淡入淡出，不起爆音）。 */
function makeWavBuffer({ seconds, sampleRate, freq }) {
  const samples = Math.round(seconds * sampleRate);
  const dataBytes = samples * 2;
  const buffer = Buffer.alloc(44 + dataBytes);
  buffer.write("RIFF", 0);
  buffer.writeUInt32LE(36 + dataBytes, 4);
  buffer.write("WAVE", 8);
  buffer.write("fmt ", 12);
  buffer.writeUInt32LE(16, 16); // fmt chunk size
  buffer.writeUInt16LE(1, 20); // PCM
  buffer.writeUInt16LE(1, 22); // mono
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28); // byte rate
  buffer.writeUInt16LE(2, 32); // block align
  buffer.writeUInt16LE(16, 34); // bits per sample
  buffer.write("data", 36);
  buffer.writeUInt32LE(dataBytes, 40);
  const fade = Math.max(1, Math.round(sampleRate * 0.02));
  for (let index = 0; index < samples; index += 1) {
    const envelope = Math.min(1, index / fade, (samples - index) / fade);
    const sample = Math.sin((2 * Math.PI * freq * index) / sampleRate) * 0.6 * envelope;
    const value = Math.max(-32768, Math.min(32767, Math.round(sample * 32767)));
    buffer.writeInt16LE(value, 44 + index * 2);
  }
  return buffer;
}

await writeFile(
  wavPath,
  makeWavBuffer({
    seconds: WAV_SECONDS,
    sampleRate: WAV_SAMPLE_RATE,
    freq: WAV_FREQ,
  }),
);
await writeFile(txtPath, "这不是音频文件，只是一段普通文本。\n", "utf8");
await writeFile(bigWavPath, Buffer.alloc(BIG_WAV_BYTES, 0));

/* ── 校验边界用例的音频：真实合法 WAV（时长/总量都走 addMessageSound 的校验分支） ── */
/** 由目标文件字节数反推时长：WAV = 44 字节头 + 单声道 16-bit 采样。 */
function secondsForBytes(bytes, sampleRate) {
  return Math.floor((bytes - 44) / 2) / sampleRate;
}

// 31.5 秒 / 22050Hz：44100 字节每秒 → 约 1.32MB，低于 2MB 单文件上限，只触发时长分支。
await writeFile(
  LONG_WAV_PATH,
  makeWavBuffer({ seconds: 31.5, sampleRate: 22050, freq: 440 }),
);
// 7 个 1 秒短音频（音高错开，方便日志里区分），每个约 43KB。
for (let index = 0; index < SHORT_WAV_PATHS.length; index += 1) {
  await writeFile(
    SHORT_WAV_PATHS[index],
    makeWavBuffer({ seconds: 1, sampleRate: 22050, freq: 440 + index * 110 }),
  );
}
// 5 个约 2.0MB（20.8 秒，48000Hz 16-bit 单声道）的大音频：单文件、时长、数量都在上限内。
for (let index = 0; index < BIG_WAV_PATHS.length; index += 1) {
  await writeFile(
    BIG_WAV_PATHS[index],
    makeWavBuffer({
      seconds: secondsForBytes(2_000_000, 48_000),
      sampleRate: 48_000,
      freq: 330 + index * 40,
    }),
  );
}
// 0.6MB（约 6.25 秒）的合法音频：5 × 2.0MB 之后再传它 → 总大小超过 10MB。
await writeFile(
  TOTAL_EXTRA_PATH,
  makeWavBuffer({
    seconds: secondsForBytes(600_000, 48_000),
    sampleRate: 48_000,
    freq: 520,
  }),
);
// 扩展名是 .mp3、内容却是随机字节：应当命中解码失败分支（xorshift 保证字节不像任何音频头）。
{
  const broken = Buffer.alloc(30_000);
  let seed = 0x9e3779b9;
  for (let index = 0; index < broken.length; index += 1) {
    seed ^= (seed << 13) >>> 0;
    seed ^= seed >>> 17;
    seed ^= (seed << 5) >>> 0;
    broken[index] = seed & 0xff;
  }
  await writeFile(BROKEN_MP3_PATH, broken);
}

/* ══════════════════════════ 断言 / 记录 ══════════════════════════ */

const results = [];
const browserErrors = [];
const shots = [];

function check(name, ok, detail = "") {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
}

function note(name, detail = "") {
  console.log(`INFO  ${name}${detail ? ` — ${detail}` : ""}`);
}

function isBenignError(text) {
  return (
    /favicon/i.test(text) ||
    /Failed to load resource: the server responded with a status of 404/i.test(text) ||
    /net::ERR_ABORTED/.test(text) ||
    // 并行开发的离线来电（Web Push）在 Playwright 的无痕上下文里订阅时，
    // Chrome 会打这条提示；不是本功能报错，也不影响提示音/通知断言。
    /Push API in incognito mode/i.test(text)
  );
}

function trackPage(page, label) {
  page.on("pageerror", (error) => {
    const message = `[${label}] pageerror: ${error.message}`;
    browserErrors.push(message);
    console.log(`ERR   ${message}`);
  });
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    const text = message.text();
    if (isBenignError(text)) return;
    const line = `[${label}] console: ${text}`;
    browserErrors.push(line);
    console.log(`ERR   ${line}`);
  });
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function screenshot(page, file) {
  const shotPath = `${shotsDir}/${file}`;
  // 弹层有缩放/模糊过渡动画，截图时关掉动画，避免拍到半透明/模糊的中间帧。
  await page.screenshot({ path: shotPath, animations: "disabled" });
  shots.push(shotPath);
  return shotPath;
}

/* ══════════════════════════ 构建 / 服务生命周期 ══════════════════════════ */

async function isServerUp(origin) {
  try {
    const response = await fetch(`${origin}/api/health`, {
      signal: AbortSignal.timeout(1500),
    });
    return response.ok;
  } catch {
    return false;
  }
}

function listPortPids(port) {
  try {
    return execFileSync("lsof", ["-ti", `tcp:${port}`], { encoding: "utf8" })
      .trim()
      .split(/\s+/)
      .filter(Boolean);
  } catch {
    return [];
  }
}

async function endExistingServerOnPort() {
  if (!(await isServerUp(base)) && listPortPids(PORT).length === 0) return true;
  const initialPids = listPortPids(PORT);
  if (initialPids.length === 0) {
    for (let tick = 0; tick < 25; tick += 1) {
      if (!(await isServerUp(base))) return true;
      await sleep(200);
    }
    return false;
  }
  console.log(`  端口 ${PORT} 有残留服务（pid=${initialPids.join(",")}），先结束它`);
  for (const pid of initialPids) {
    try {
      process.kill(Number(pid), "SIGTERM");
    } catch {
      // 已退出。
    }
  }
  for (let tick = 0; tick < 75; tick += 1) {
    if (!(await isServerUp(base)) && listPortPids(PORT).length === 0) return true;
    await sleep(200);
  }
  for (const pid of listPortPids(PORT)) {
    try {
      process.kill(Number(pid), "SIGKILL");
    } catch {
      // 已退出。
    }
  }
  for (let tick = 0; tick < 30; tick += 1) {
    if (!(await isServerUp(base)) && listPortPids(PORT).length === 0) return true;
    await sleep(200);
  }
  return false;
}

/** dist 里有没有自定义提示音的实现（IndexedDB 名 paopao-message-sounds 会进 bundle）。 */
async function hasMessageSoundsCode() {
  try {
    const assets = await readdir(path.join(distDir, "assets"));
    for (const file of assets) {
      if (!file.endsWith(".js")) continue;
      const text = await readFile(path.join(distDir, "assets", file), "utf8");
      if (text.includes("paopao-message-sounds")) return true;
    }
  } catch {
    return false;
  }
  return false;
}

/** 与提示音/通知链路相关的源码：只要比 dist 产物新，就必须重新构建后再测。 */
const BUILD_RELEVANT_SOURCES = [
  "app/src/messageSounds.ts",
  "app/src/components/MessageSoundModal.tsx",
  "app/src/components/SettingsModal.tsx",
  "app/src/App.tsx",
  "app/src/notifications.ts",
];

async function newestRelevantSourceMtime() {
  let newest = 0;
  for (const file of BUILD_RELEVANT_SOURCES) {
    try {
      const info = await stat(path.resolve(file));
      newest = Math.max(newest, info.mtimeMs);
    } catch {
      // 文件不存在的分支忽略。
    }
  }
  return newest;
}

async function readBuildInfo() {
  try {
    return JSON.parse(await readFile(path.join(distDir, "build.json"), "utf8"));
  } catch {
    return null;
  }
}

/**
 * dist 是否可用：有 index.html、bundle 里有提示音实现、且构建时间不早于相关源码。
 * 最后一条很重要——Lead 随时可能修 messageSounds.ts，不能用旧产物跑新用例。
 */
async function isDistReady() {
  if (!existsSync(path.join(distDir, "index.html"))) return false;
  if (!(await hasMessageSoundsCode())) return false;
  const info = await readBuildInfo();
  const builtAt = Date.parse(info?.builtAt ?? "");
  if (!Number.isFinite(builtAt)) return false;
  const newestSource = await newestRelevantSourceMtime();
  // 容差 1s：构建过程中源码 mtime 与 builtAt 可能落在同一秒级附近。
  if (newestSource > builtAt + 1000) return false;
  return true;
}

/**
 * 其他会话可能正好在重建 dist（build.mjs 会先 rm 整个 outdir，期间 index.html 不存在）。
 * 先等最多 12s，避免两个构建同时写同一目录；对方构建完成后直接复用。
 */
async function waitForExternalBuild(timeout = 12_000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await isDistReady()) return true;
    await sleep(2000);
  }
  return false;
}

/**
 * 工作区里还有其他会话并行开发，`node scripts/build.mjs` 可能因为对方尚未提交的
 * 引用（例如 DrawGuessGame.tsx、shared/stickerCatalog/*.ts）短暂失败。
 * 这里最多重试 4 次、每次间隔 60s；仍失败则抛出「构建被外部 WIP 阻塞」。
 */
async function ensureBuilt() {
  if (skipBuild && existsSync(path.join(distDir, "index.html"))) {
    note("跳过构建检查（MESSAGE_SOUNDS_SKIP_BUILD=1）");
    return;
  }
  let lastError = null;
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    if (await isDistReady()) {
      if (attempt > 1) console.log("  dist/ 已就绪");
      return;
    }
    if (await waitForExternalBuild(attempt === 1 ? 12_000 : 5_000)) {
      console.log("  检测到其他会话已完成最新构建，复用其 dist/");
      return;
    }
    console.log(
      `  dist/ 缺失、没有提示音代码或比 app/src 源码旧，构建前端（第 ${attempt}/4 次）…`,
    );
    try {
      execFileSync(process.execPath, ["scripts/build.mjs"], {
        cwd: process.cwd(),
        stdio: ["ignore", "ignore", "inherit"],
      });
      lastError = null;
    } catch (error) {
      lastError = error;
    }
    if (await isDistReady()) return;
    if (attempt < 4) {
      console.log("  构建失败或不完整（工作区可能有并行 WIP），60 秒后重试…");
      await sleep(60_000);
    }
  }
  throw new Error(
    `前端构建不可用（dist 比源码旧，或构建被并行会话的外部 WIP 阻塞，如 DrawGuessGame.tsx / shared/stickerCatalog）：${
      lastError instanceof Error ? lastError.message : String(lastError ?? "构建产物里没有 paopao-message-sounds")
    }`,
  );
}

/** 把 dist/ 快照成测试私有静态目录：避免其他会话中途重建 dist 造成页面随机失败。 */
async function snapshotStatic() {
  if (process.env.MESSAGE_SOUNDS_STATIC_DIR) return staticDir;
  await rm(staticDir, { recursive: true, force: true });
  await cp(distDir, staticDir, { recursive: true });
  if (!existsSync(path.join(staticDir, "index.html"))) {
    throw new Error(`静态快照失败：${staticDir}/index.html 不存在`);
  }
  return staticDir;
}

async function startOwnServer() {
  if (!(await endExistingServerOnPort())) {
    throw new Error(`端口 ${PORT} 仍被占用，无法启动独立验证服务`);
  }
  for (const suffix of ["", "-shm", "-wal"]) {
    await rm(`${dbPath}${suffix}`, { force: true });
  }
  console.log(
    `  启动独立服务：PORT=${PORT} DB=${path.relative(process.cwd(), dbPath)} STATIC=${path.relative(process.cwd(), staticDir)}`,
  );
  const child = spawn(process.execPath, ["server/src/index.ts"], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      PORT: String(PORT),
      HOST: "127.0.0.1",
      DB_PATH: dbPath,
      STATIC_DIR: staticDir,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const log = { text: "" };
  child.stdout.on("data", (chunk) => (log.text += chunk.toString()));
  child.stderr.on("data", (chunk) => (log.text += chunk.toString()));
  child.once("exit", (code) => {
    log.text += `\n[exit ${code}]`;
  });
  const startedAt = Date.now();
  while (Date.now() - startedAt < 30_000) {
    if (child.exitCode !== null) {
      await writeFile(serverLogPath, log.text).catch(() => undefined);
      throw new Error(`验证服务提前退出（code=${child.exitCode}）：\n${log.text.slice(-2000)}`);
    }
    if (await isServerUp(base)) {
      await writeFile(serverLogPath, log.text).catch(() => undefined);
      return { child, log };
    }
    await sleep(200);
  }
  await writeFile(serverLogPath, log.text).catch(() => undefined);
  throw new Error(`验证服务启动超时：\n${log.text.slice(-2000)}`);
}

async function stopOwnServer(server) {
  if (!server) return;
  try {
    if (server.child.exitCode === null) {
      server.child.kill("SIGTERM");
      const exited = await Promise.race([
        once(server.child, "exit").then(() => true),
        sleep(8000).then(() => false),
      ]);
      if (!exited && server.child.exitCode === null) server.child.kill("SIGKILL");
    }
  } catch {
    // 清理失败不影响结论。
  }
  await writeFile(serverLogPath, server.log.text).catch(() => undefined);
  for (const suffix of ["", "-shm", "-wal"]) {
    await rm(`${dbPath}${suffix}`, { force: true }).catch(() => undefined);
  }
}

/* ══════════════════════════ 浏览器注入桩 ══════════════════════════ */

/**
 * 页面脚本执行前注入：
 *  - Web Audio 探针：包裹 AudioContext 的 createBufferSource()，记录每次 start()
 *    （= 自定义提示音真的开始播放），并记录 AudioContext 实例用于排查 suspended；
 *  - Notification 桩：permission=granted、requestPermission=granted，记录实例与 options；
 *  - 前台/后台控制：覆盖 document.hasFocus / visibilityState / hidden，
 *    实现里浏览器路径正是用 visibilityState === "visible" && hasFocus() 判断窗口是否活跃。
 */
function makeInitScript() {
  const Native = window.AudioContext || window.webkitAudioContext;
  window.__bufferSources = [];
  window.__audioContexts = [];
  window.__decodeStats = { started: 0, done: 0, failed: 0 };
  if (Native) {
    // 探针：记录 decodeAudioData 的完成情况，用来断言「刷新后自定义提示音已完成预解码」，
    // 这样后台消息用例不会因为「解码慢了一点」变成随机失败。
    const nativeDecode = Native.prototype.decodeAudioData;
    if (typeof nativeDecode === "function") {
      Native.prototype.decodeAudioData = function instrumentedDecode(...args) {
        window.__decodeStats.started += 1;
        const result = nativeDecode.apply(this, args);
        if (result && typeof result.then === "function") {
          result.then(
            () => {
              window.__decodeStats.done += 1;
            },
            () => {
              window.__decodeStats.failed += 1;
            },
          );
        }
        return result;
      };
    }
    class InstrumentedAudioContext extends Native {
      constructor(...args) {
        super(...args);
        window.__audioContexts.push(this);
      }
      createBufferSource() {
        const source = super.createBufferSource();
        const nativeStart = source.start.bind(source);
        source.start = (when, offset, duration) => {
          window.__bufferSources.push({
            at: Math.round(performance.now()),
            when: typeof when === "number" ? when : null,
            offset: typeof offset === "number" ? offset : null,
            duration: typeof duration === "number" ? duration : null,
            bufferDuration: source.buffer ? Math.round(source.buffer.duration * 100) / 100 : null,
          });
          return nativeStart(when, offset, duration);
        };
        return source;
      }
    }
    window.AudioContext = InstrumentedAudioContext;
    window.webkitAudioContext = InstrumentedAudioContext;
  }

  window.__notifications = [];
  class FakeNotification {
    constructor(title, options) {
      this.title = title;
      this.options = options ?? {};
      this.createdAt = Date.now();
      this.onclick = null;
      this.closed = false;
      window.__notifications.push(this);
    }
    close() {
      this.closed = true;
    }
    static permission = "granted";
    static requestPermission() {
      return Promise.resolve("granted");
    }
  }
  window.Notification = FakeNotification;

  window.__pageActive = true;
  Object.defineProperty(document, "hasFocus", {
    configurable: true,
    value: () => window.__pageActive === true,
  });
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    get: () => (window.__pageActive === true ? "visible" : "hidden"),
  });
  Object.defineProperty(document, "hidden", {
    configurable: true,
    get: () => window.__pageActive !== true,
  });
  window.__setPageActive = (value) => {
    window.__pageActive = Boolean(value);
    window.dispatchEvent(new Event(value ? "focus" : "blur"));
    document.dispatchEvent(new Event("visibilitychange"));
  };
}

/* ══════════════════════════ 页面 helpers ══════════════════════════ */

async function injectProbes(context) {
  await context.addInitScript(makeInitScript);
}

/** 登录（全新库演示账号一键进入）；刷新后的页面也用它兜底。 */
async function login(context, label, name) {
  const page = await context.newPage();
  trackPage(page, label);
  await page.goto(base, { waitUntil: "networkidle" });
  if ((await page.locator(".app-shell").count()) === 0) {
    const demoRow = page.locator(".demo-account").filter({ hasText: name }).first();
    if ((await demoRow.count()) > 0) {
      await demoRow.click();
    } else {
      await page.getByRole("button", { name: new RegExp(name) }).first().click();
    }
  }
  await page.waitForSelector(".app-shell", { timeout: 30_000 });
  await page.waitForFunction(() => Boolean(document.querySelector(".connection.ok")), null, {
    timeout: 20_000,
  });
  await page.waitForTimeout(400);
  return page;
}

/** 刷新 / 重开页面后等应用恢复（token 还在 localStorage 时应自动登录）。 */
async function waitAppReady(page, name) {
  try {
    await page.waitForSelector(".app-shell", { timeout: 12_000 });
  } catch {
    // 备份路径：token 失效/未自动登录时手动点演示账号。
    const demoRow = page.locator(".demo-account").filter({ hasText: name }).first();
    if ((await demoRow.count()) > 0) {
      await demoRow.click();
    } else {
      await page.getByRole("button", { name: new RegExp(name) }).first().click();
    }
    await page.waitForSelector(".app-shell", { timeout: 30_000 });
  }
  await page.waitForTimeout(600);
}

async function readBootstrap(page) {
  return page.evaluate(async () => {
    const token = localStorage.getItem("paopao_token");
    const response = await fetch("/api/bootstrap", {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!response.ok) throw new Error(`bootstrap ${response.status}`);
    return response.json();
  });
}

/* ---------- 设置 / 提示音面板 ---------- */

async function openSettings(page) {
  await page
    .locator('[aria-label="打开设置"]:visible, [aria-label="打开账号与设置"]:visible')
    .first()
    .click();
  const card = page.locator('.modal-card[role="dialog"]').first();
  await card.waitFor({ state: "visible", timeout: 10_000 });
  await page
    .locator(".settings-row")
    .filter({ hasText: "提示音声音" })
    .first()
    .waitFor({ state: "visible", timeout: 10_000 });
  await page.waitForTimeout(300);
}

async function closeSettings(page) {
  const card = page.locator('.modal-card[aria-label="账号与设置"]');
  if ((await card.count()) === 0) return;
  await card
    .locator('button[aria-label="关闭"]')
    .first()
    .click()
    .catch(() => undefined);
  await card.waitFor({ state: "hidden", timeout: 8000 }).catch(() => undefined);
  await page.waitForTimeout(250);
}

const soundRow = (page) =>
  page.locator(".settings-row").filter({ hasText: "提示音声音" }).first();

async function settingsSoundRowText(page) {
  return (await soundRow(page).innerText()).replace(/\s+/g, " ");
}

async function openSoundPanel(page) {
  await soundRow(page).getByRole("button", { name: "更换" }).click();
  await page
    .locator('[data-testid="message-sound-modal"]')
    .waitFor({ state: "visible", timeout: 10_000 });
  await page.waitForTimeout(400);
}

const soundPanelCard = (page) => page.locator('.modal-card[aria-label="提示音声音"]');

async function closeSoundPanel(page) {
  const card = soundPanelCard(page);
  if ((await card.count()) === 0) return;
  await card.getByRole("button", { name: "完成" }).click();
  await page
    .locator('[data-testid="message-sound-modal"]')
    .waitFor({ state: "hidden", timeout: 8000 })
    .catch(() => undefined);
  await page.waitForTimeout(250);
}

const soundRows = (page) => page.locator('[data-testid="message-sound-row"]');

/** 等面板错误区出现匹配文案（pattern 会作为正则源码传给页面）。 */
async function waitForSoundError(page, pattern, timeout = 20_000) {
  try {
    await page.waitForFunction(
      (source) => {
        const node = document.querySelector('[data-testid="message-sound-error"]');
        return Boolean(node && new RegExp(source).test(node.textContent ?? ""));
      },
      pattern,
      { timeout },
    );
    return true;
  } catch {
    return false;
  }
}

async function soundErrorText(page) {
  try {
    return (await page.locator('[data-testid="message-sound-error"]').innerText())
      .replace(/\s+/g, " ")
      .trim();
  } catch {
    return "";
  }
}

/** 等列表行数变成期望值（上传 / 删除都是异步刷新列表）。 */
async function waitForSoundRows(page, expected, timeout = 20_000) {
  try {
    await page.waitForFunction(
      (count) =>
        document.querySelectorAll('[data-testid="message-sound-row"]').length === count,
      expected,
      { timeout },
    );
    return true;
  } catch {
    return false;
  }
}

/** 清理阶段：逐个点删除按钮，把音效库清空（顺便验证删除按钮可用）。 */
async function deleteAllSounds(page) {
  for (let guard = 0; guard < 12; guard += 1) {
    const rows = soundRows(page);
    const count = await rows.count();
    if (count === 0) return true;
    await rows
      .first()
      .locator('button[aria-label^="删除提示音"]')
      .click()
      .catch(() => undefined);
    await waitForSoundRows(page, count - 1, 10_000);
  }
  return (await soundRows(page).count()) === 0;
}

const readPrefs = (page) =>
  page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? "null"), PREFS_KEY);

async function waitPrefs(page, predicateSource, timeout = 6000) {
  try {
    await page.waitForFunction(
      ({ key, source }) => {
        const prefs = JSON.parse(localStorage.getItem(key) ?? "null");
        // eslint-disable-next-line no-new-func
        const predicate = new Function("prefs", `return (${source});`);
        return Boolean(predicate(prefs));
      },
      { key: PREFS_KEY, source: predicateSource },
      { timeout },
    );
    return true;
  } catch {
    return false;
  }
}

/** 提示音开关（「提示音」那一行的 switch，不是「消息提醒」）。 */
function soundSwitch(page) {
  return page
    .locator(".settings-row")
    .filter({ has: page.locator("b", { hasText: /^提示音$/ }) })
    .first()
    .locator("label.switch")
    .first();
}

async function setSoundEnabled(page, enabled) {
  const switchLabel = soundSwitch(page);
  if ((await switchLabel.count()) === 0) throw new Error("设置里找不到「提示音」开关");
  const input = switchLabel.locator('input[type="checkbox"]').first();
  if ((await input.isChecked()) === enabled) return;
  await switchLabel.click();
  const ok = await waitPrefs(page, `prefs && prefs.sound === ${enabled ? "true" : "false"}`);
  if (!ok) throw new Error(`「提示音」开关没有切到 ${enabled}（localStorage 未更新）`);
}

/* ---------- 前后台 / 音频探针 ---------- */

async function setPageActive(page, active) {
  await page.evaluate((value) => window.__setPageActive(value), active);
  await page.waitForTimeout(150);
}

const bufferSourceCount = (page) =>
  page.evaluate(() => (window.__bufferSources ?? []).length);

const bufferSources = (page) => page.evaluate(() => window.__bufferSources ?? []);

/** 等到 buffer source 数量增长（= 真的有提示音开始播放）。 */
async function waitForBufferGrowth(page, baseline, timeout = 4000) {
  try {
    await page.waitForFunction(
      (min) => (window.__bufferSources ?? []).length > min,
      baseline,
      { timeout },
    );
    return true;
  } catch {
    return false;
  }
}

/**
 * 刷新后的新页面：确认 AudioContext 处于 running（自动播放策略可能要求手势），
 * 实现里 startBuffer() 只有 running 才返回 true，否则会让系统通知声音兜底。
 */
async function ensureAudioRunning(page, timeout = 4000) {
  const startedAt = Date.now();
  let states = [];
  while (Date.now() - startedAt < timeout) {
    states = await page.evaluate(() => (window.__audioContexts ?? []).map((ctx) => ctx.state));
    if (states.includes("running")) return { states, ok: true };
    // Escape 是真实键盘手势，会触发 initMessageSounds 里注册的 unlockAudio。
    await page.keyboard.press("Escape").catch(() => undefined);
    await page.waitForTimeout(300);
  }
  states = await page.evaluate(() => (window.__audioContexts ?? []).map((ctx) => ctx.state));
  return { states, ok: states.includes("running") };
}

/* ---------- 通知桩 ---------- */

const notifications = (page) =>
  page.evaluate(() =>
    (window.__notifications ?? []).map((notification) => ({
      title: notification.title ?? "",
      body: notification.options?.body ?? "",
      tag: notification.options?.tag ?? "",
      silent: notification.options?.silent,
      requireInteraction: notification.options?.requireInteraction,
    })),
  );

async function notificationsByTag(page, tag) {
  return (await notifications(page)).filter((item) => item.tag === tag);
}

async function waitForNewNotification(page, tag, baseline, timeout = 6000) {
  try {
    await page.waitForFunction(
      ({ tag, baseline: min }) =>
        (window.__notifications ?? []).filter(
          (notification) => (notification.options?.tag ?? "") === tag,
        ).length > min,
      { tag, baseline },
      { timeout },
    );
    return true;
  } catch {
    return false;
  }
}

/* ---------- 聊天发送 ---------- */

async function openChatWith(page, peerName) {
  await page.locator(".conversation").filter({ hasText: peerName }).first().click();
  await page.waitForFunction(
    (name) => document.querySelector(".chat-name")?.textContent?.includes(name),
    peerName,
    { timeout: 10_000 },
  );
  await page.waitForTimeout(250);
}

/** A 在聊天里真实发一条消息（填 composer + 回车），并等气泡出现确认已发出。 */
async function sendMessage(page, peerName, text) {
  await openChatWith(page, peerName);
  const composer = page.locator(".composer textarea").first();
  await composer.fill(text);
  await composer.press("Enter");
  await page
    .waitForFunction(
      (value) => [...document.querySelectorAll(".message-text")].some((node) => node.textContent?.includes(value)),
      text,
      { timeout: 8000 },
    )
    .catch(() => undefined);
  await page.waitForTimeout(200);
}

/* ══════════════════════════ 测试主体 ══════════════════════════ */

const startedAt = Date.now();
let server = null;
let browser = null;
const pages = [];

// 总超时看门狗：卡死时也能收尾，避免挂住 10 分钟。
const watchdog = setTimeout(() => {
  console.error("测试超时（>10 分钟），强制退出");
  process.exit(2);
}, 10 * 60 * 1000);
watchdog.unref?.();

try {
  await ensureBuilt();
  if (!externalServer) {
    await snapshotStatic();
    console.log(`  静态产物快照 → ${path.relative(process.cwd(), staticDir)}`);
    server = await startOwnServer();
  } else {
    if (!(await isServerUp(base))) throw new Error(`BASE_URL 服务不可达：${base}`);
    console.log(`  使用已有服务 ${base}（不 spawn、不动数据库）`);
  }
  check("独立验证服务可用（/api/health 200）", await isServerUp(base), base);

  browser = await chromium.launch({
    headless: true,
    args: [
      "--use-fake-ui-for-media-stream",
      "--use-fake-device-for-media-stream",
      "--autoplay-policy=no-user-gesture-required",
    ],
  });

  const desktopContextOptions = {
    viewport: { width: 1280, height: 860 },
    deviceScaleFactor: 2,
  };

  // B = 苏晚：本机提示音的「主体」（上传/试听/设置/接收消息）。
  const subjectContext = await browser.newContext(desktopContextOptions);
  await injectProbes(subjectContext);
  // A = 林一：发送消息的一方。
  const senderContext = await browser.newContext(desktopContextOptions);
  await injectProbes(senderContext);

  const pageSubject = await login(subjectContext, "B-苏晚", SUBJECT_NAME);
  const pageSender = await login(senderContext, "A-林一", SENDER_NAME);
  pages.push(pageSubject, pageSender);

  const dataSubject = await readBootstrap(pageSubject);
  const dataSender = await readBootstrap(pageSender);
  const senderId = dataSender.me.id;
  const subjectId = dataSubject.me.id;
  note("账号", `${SENDER_NAME}=${senderId}（发消息） ${SUBJECT_NAME}=${subjectId}（本机提示音）`);

  check(
    `${SENDER_NAME} / ${SUBJECT_NAME} 登录成功且 WS 已连接`,
    Boolean(
      (await pageSubject.$(".app-shell")) &&
        (await pageSubject.$(".connection.ok")) &&
        (await pageSender.$(".app-shell")) &&
        (await pageSender.$(".connection.ok")),
    ),
  );

  const conversation = dataSubject.conversations.find(
    (item) => item.kind !== "group" && item.peer?.id === senderId,
  );
  if (!conversation) {
    throw new Error(`${SUBJECT_NAME} 与 ${SENDER_NAME} 之间没有单聊会话，无法测试新消息提示音`);
  }
  const conversationId = conversation.id;
  const conversationTag = `paopao-${conversationId}`;
  note("会话", `${SENDER_NAME} ↔ ${SUBJECT_NAME} conversationId=${conversationId}`);

  /* ─────────── 阶段 1：设置入口 + 面板空态 ─────────── */
  note("阶段 1", "设置 →「消息提醒」出现「提示音声音」行；默认系统默认；开面板看空态");
  await openSettings(pageSubject);

  const settingsRowCount = await soundRow(pageSubject).count();
  check("设置里出现「提示音声音」行", settingsRowCount === 1);
  const defaultRowText = await settingsSoundRowText(pageSubject);
  check(
    "「提示音声音」默认显示系统默认提示音",
    defaultRowText.includes("系统默认提示音"),
    defaultRowText.slice(0, 100),
  );
  const placement = await soundRow(pageSubject).evaluate((element) => ({
    previousText: (element.previousElementSibling?.textContent ?? "").replace(/\s+/g, " ").trim(),
  }));
  check(
    "「提示音声音」行位于「消息提醒」区、紧跟在「提示音」开关下面",
    placement.previousText.includes("提示音"),
    placement.previousText.slice(0, 80),
  );
  // 全新账号可能还没写过 paopao:notification-prefs（readPrefs 返回 null）；
  // 没有这条记录本身就等价于默认值 customSoundId: null。
  const initialPrefs = await readPrefs(pageSubject);
  check(
    "默认没有自定义提示音（customSoundId === null）",
    initialPrefs === null || initialPrefs.customSoundId === null,
    JSON.stringify(initialPrefs),
  );
  // 设置页较长：先把「提示音声音」行滚进可视区再截图，作为入口证据。
  await soundRow(pageSubject).scrollIntoViewIfNeeded();
  await pageSubject.waitForTimeout(300);
  await screenshot(pageSubject, "message-sounds-01-settings.png");

  const replaceVisible = await soundRow(pageSubject)
    .getByRole("button", { name: "更换" })
    .isVisible();
  check("「提示音声音」行右侧「更换」按钮可见", replaceVisible);

  await openSoundPanel(pageSubject);
  const panel = pageSubject.locator('[data-testid="message-sound-modal"]');
  check("点「更换」打开「提示音声音」面板", await panel.isVisible());
  check("面板空态提示可见", await pageSubject.locator('[data-testid="message-sound-empty"]').isVisible());
  const defaultItem = pageSubject.locator('[data-testid="message-sound-default"]');
  check(
    "面板里有「系统默认」项且当前被选中",
    (await defaultItem.isVisible()) && (await defaultItem.getAttribute("aria-pressed")) === "true",
  );
  await screenshot(pageSubject, "message-sounds-02-panel.png");

  /* ─────────── 阶段 2：上传本机 WAV → 列表 / 自动选择 / localStorage ─────────── */
  note("阶段 2", `上传本机生成的 ${WAV_NAME}（合法 WAV）→ 列表出现 / 自动选中 / 写入 localStorage`);
  await pageSubject
    .locator('[data-testid="message-sound-file-input"]')
    .setInputFiles(wavPath);
  await soundRows(pageSubject).first().waitFor({ state: "visible", timeout: 20_000 });
  await pageSubject.waitForTimeout(300);

  check("上传合法 WAV 后音效列表出现一行", (await soundRows(pageSubject).count()) === 1);
  const rowText = (await soundRows(pageSubject).first().innerText()).replace(/\s+/g, " ");
  check(
    "列表行显示名字 / 大小 / 时长",
    rowText.includes("ding-4s.wav") && /KB/.test(rowText) && rowText.includes("4.0 秒"),
    rowText.slice(0, 100),
  );
  const soundId = await soundRows(pageSubject).first().getAttribute("data-sound-id");
  const selectedInList = await soundRows(pageSubject)
    .first()
    .locator(".ms-row-main")
    .getAttribute("aria-pressed");
  const prefsAfterUpload = await readPrefs(pageSubject);
  check(
    "上传后自动选中该提示音并写入 localStorage customSoundId",
    Boolean(soundId) && prefsAfterUpload?.customSoundId === soundId && selectedInList === "true",
    `soundId=${soundId} customSoundId=${prefsAfterUpload?.customSoundId} aria-pressed=${selectedInList}`,
  );

  /* ─────────── 阶段 3：试听（Web Audio 探针） ─────────── */
  note("阶段 3", "试听：AudioBufferSourceNode.start() 被调用；点「停止」后不再新增播放");
  const audioBeforePreview = await bufferSourceCount(pageSubject);
  await soundRows(pageSubject).first().getByRole("button", { name: "试听" }).click();
  const previewPlayed = await waitForBufferGrowth(pageSubject, audioBeforePreview, 5000);
  const newSources = (await bufferSources(pageSubject)).slice(audioBeforePreview);
  check(
    "点「试听」后自定义提示音真的开始播放（buffer source start 被调用）",
    previewPlayed && newSources.length > 0,
    `新增 ${newSources.length} 个播放，${JSON.stringify(newSources.slice(0, 2))}`,
  );
  check(
    "试听的播放用的是刚上传的 4 秒音频",
    newSources.some((source) => source.bufferDuration !== null && Math.abs(source.bufferDuration - WAV_SECONDS) < 0.2),
    JSON.stringify(newSources.map((source) => source.bufferDuration)),
  );
  const stopButton = soundRows(pageSubject).first().getByRole("button", { name: "停止" });
  const stopVisible = await stopButton
    .waitFor({ state: "visible", timeout: 3000 })
    .then(() => true)
    .catch(() => false);
  check("试听中按钮变为「停止」", stopVisible);
  await screenshot(pageSubject, "message-sounds-03-preview-playing.png");
  if (stopVisible) await stopButton.click().catch(() => undefined);
  const audioBeforeStop = await bufferSourceCount(pageSubject);
  await pageSubject.waitForTimeout(1200);
  const audioAfterStop = await bufferSourceCount(pageSubject);
  check(
    "点「停止」后不再新增播放",
    audioAfterStop === audioBeforeStop,
    `${audioBeforeStop} → ${audioAfterStop}`,
  );

  /* ─────────── 阶段 4：关面板 → 设置行「自定义」；刷新持久化 ─────────── */
  note("阶段 4", "关面板后设置行显示「自定义：…」；刷新页面后设置 / 面板 / localStorage 都还在");
  await closeSoundPanel(pageSubject);
  const customRowText = await (async () => {
    try {
      await pageSubject.waitForFunction(
        () =>
          [...document.querySelectorAll(".settings-row")].some(
            (row) => (row.textContent ?? "").includes("提示音声音") && (row.textContent ?? "").includes("自定义："),
          ),
        null,
        { timeout: 6000 },
      );
      return true;
    } catch {
      return false;
    }
  })();
  check(
    "关闭面板后设置行显示「自定义：<名字>」",
    customRowText && (await settingsSoundRowText(pageSubject)).includes("自定义："),
    (await settingsSoundRowText(pageSubject)).slice(0, 120),
  );

  await closeSettings(pageSubject);
  await pageSubject.reload({ waitUntil: "networkidle" });
  await waitAppReady(pageSubject, SUBJECT_NAME);
  const audioStateAfterReload = await ensureAudioRunning(pageSubject);
  note("刷新后 AudioContext", JSON.stringify(audioStateAfterReload.states));

  await openSettings(pageSubject);
  await pageSubject
    .waitForFunction(
      () =>
        [...document.querySelectorAll(".settings-row")].some(
          (row) => (row.textContent ?? "").includes("提示音声音") && (row.textContent ?? "").includes("自定义："),
        ),
      null,
      { timeout: 6000 },
    )
    .catch(() => undefined);
  const reloadedRowText = await settingsSoundRowText(pageSubject);
  check(
    "刷新页面后设置行仍显示自定义提示音",
    reloadedRowText.includes("自定义：") && reloadedRowText.includes("ding-4s.wav"),
    reloadedRowText.slice(0, 120),
  );
  const prefsAfterReload = await readPrefs(pageSubject);
  check(
    "刷新后 localStorage customSoundId 保持",
    Boolean(soundId) && prefsAfterReload?.customSoundId === soundId,
    `customSoundId=${prefsAfterReload?.customSoundId}`,
  );
  await openSoundPanel(pageSubject);
  check(
    "刷新后 IndexedDB 里的提示音仍在（面板列表一行）",
    (await soundRows(pageSubject).count()) === 1 &&
      !(await pageSubject.locator('[data-testid="message-sound-empty"]').isVisible().catch(() => false)),
  );
  await closeSoundPanel(pageSubject);
  await closeSettings(pageSubject);
  // 刷新后 AudioContext 可能已重建：再解锁一次，并给 preload 解码留时间。
  await ensureAudioRunning(pageSubject);
  await pageSubject.waitForTimeout(500);
  // 「消息到达时同步起播」依赖 App 挂载时的 preload：等它真的解码完成再测后台消息，
  // 否则会把「解码还没跑完」误报成「自定义提示音没播」。
  const preloadReady = await pageSubject
    .waitForFunction(() => (window.__decodeStats?.done ?? 0) >= 1, null, { timeout: 10_000 })
    .then(() => true)
    .catch(() => false);
  const decodeStatsAfterReload = await pageSubject.evaluate(() => window.__decodeStats);
  check(
    "刷新后自定义提示音已完成预解码（preload，消息到达才能同步起播）",
    preloadReady,
    JSON.stringify(decodeStatsAfterReload),
  );

  /* ─────────── 阶段 5：后台收到新消息 → 自定义提示音播放 + 系统通知静音 ─────────── */
  note("阶段 5", "窗口失焦时收到新消息：自定义提示音播放，系统通知 silent === true");
  await setPageActive(pageSubject, false);
  const audioBeforeMessage = await bufferSourceCount(pageSubject);
  const notifBaseline = (await notificationsByTag(pageSubject, conversationTag)).length;
  const ctxStatesBeforeMessage = await pageSubject.evaluate(() =>
    (window.__audioContexts ?? []).map((ctx) => ctx.state),
  );
  check(
    "后台消息前 AudioContext 处于 running（否则会走系统提示音兜底）",
    ctxStatesBeforeMessage.includes("running"),
    JSON.stringify(ctxStatesBeforeMessage),
  );
  const message1 = `提示音回归：后台消息 ${Date.now()}`;
  const sentAt = Date.now();
  await sendMessage(pageSender, SUBJECT_NAME, message1);
  const playedInBackground = await waitForBufferGrowth(pageSubject, audioBeforeMessage, 3000);
  const playLatency = Date.now() - sentAt;
  check(
    "后台收到新消息：3 秒内自定义提示音开始播放",
    playedInBackground && playLatency <= 3000,
    `${playLatency}ms，baseline=${audioBeforeMessage} ctx=${JSON.stringify(ctxStatesBeforeMessage)} decode=${JSON.stringify(await pageSubject.evaluate(() => window.__decodeStats))}`,
  );
  const notified1 = await waitForNewNotification(pageSubject, conversationTag, notifBaseline, 5000);
  const messageNotification = (await notificationsByTag(pageSubject, conversationTag)).at(-1);
  check("后台收到新消息会弹系统通知", notified1, messageNotification?.title ?? "(无通知)");
  check(
    "自定义提示音生效时系统通知 silent === true（避免双声）",
    messageNotification?.silent === true,
    JSON.stringify({
      silent: messageNotification?.silent,
      title: messageNotification?.title,
      body: messageNotification?.body,
    }),
  );
  check(
    "后台消息通知标题是发送者昵称、正文含消息内容",
    messageNotification?.title === SENDER_NAME && messageNotification?.body.includes(message1),
    `${messageNotification?.title} / ${messageNotification?.body}`,
  );
  await screenshot(pageSubject, "message-sounds-04-background-notification.png");
  await setPageActive(pageSubject, true);

  /* ─────────── 阶段 6：关掉「提示音」开关 → 不播放自定义声音，通知静音 ─────────── */
  note("阶段 6", "关掉「提示音」开关：不新增自定义播放，通知 silent === true");
  await openSettings(pageSubject);
  await setSoundEnabled(pageSubject, false);
  await closeSettings(pageSubject);
  await setPageActive(pageSubject, false);
  const audioBeforeQuiet = await bufferSourceCount(pageSubject);
  const notifBaselineQuiet = (await notificationsByTag(pageSubject, conversationTag)).length;
  await sendMessage(pageSender, SUBJECT_NAME, `提示音回归：关闭提示音 ${Date.now()}`);
  const notifiedQuiet = await waitForNewNotification(
    pageSubject,
    conversationTag,
    notifBaselineQuiet,
    5000,
  );
  await pageSubject.waitForTimeout(1200);
  const audioAfterQuiet = await bufferSourceCount(pageSubject);
  const quietNotification = (await notificationsByTag(pageSubject, conversationTag)).at(-1);
  check(
    "关闭「提示音」后不再播放自定义提示音",
    notifiedQuiet && audioAfterQuiet === audioBeforeQuiet,
    `${audioBeforeQuiet} → ${audioAfterQuiet}`,
  );
  check(
    "关闭「提示音」后系统通知 silent === true",
    quietNotification?.silent === true,
    `silent=${quietNotification?.silent}`,
  );
  await setPageActive(pageSubject, true);

  /* ─────────── 阶段 7：切回「系统默认」 → 不播自定义，通知 silent === false ─────────── */
  note("阶段 7", "切回「系统默认」：不播自定义声音，通知 silent === false（系统提示音兜底）");
  await openSettings(pageSubject);
  await setSoundEnabled(pageSubject, true);
  await openSoundPanel(pageSubject);
  await pageSubject.locator('[data-testid="message-sound-default"]').click();
  const backToDefault = await waitPrefs(pageSubject, "prefs && prefs.customSoundId === null");
  await closeSoundPanel(pageSubject);
  await closeSettings(pageSubject);
  check("切回「系统默认」后 customSoundId === null", backToDefault);

  await setPageActive(pageSubject, false);
  const audioBeforeDefault = await bufferSourceCount(pageSubject);
  const notifBaselineDefault = (await notificationsByTag(pageSubject, conversationTag)).length;
  await sendMessage(pageSender, SUBJECT_NAME, `提示音回归：系统默认 ${Date.now()}`);
  const notifiedDefault = await waitForNewNotification(
    pageSubject,
    conversationTag,
    notifBaselineDefault,
    5000,
  );
  await pageSubject.waitForTimeout(1200);
  const audioAfterDefault = await bufferSourceCount(pageSubject);
  const defaultNotification = (await notificationsByTag(pageSubject, conversationTag)).at(-1);
  check(
    "系统默认时不再播放自定义提示音",
    notifiedDefault && audioAfterDefault === audioBeforeDefault,
    `${audioBeforeDefault} → ${audioAfterDefault}`,
  );
  check(
    "系统默认时系统通知 silent === false（让系统提示音兜底）",
    defaultNotification?.silent === false,
    `silent=${defaultNotification?.silent}`,
  );
  await setPageActive(pageSubject, true);

  /* ─────────── 阶段 8：删除当前提示音 → 回退系统默认 ─────────── */
  note("阶段 8", "删除当前自定义提示音：列表清空、设置行回「系统默认」、localStorage 回 null");
  await openSettings(pageSubject);
  await openSoundPanel(pageSubject);
  await soundRows(pageSubject).first().locator(".ms-row-main").click();
  const reselected = await waitPrefs(pageSubject, `prefs && prefs.customSoundId === ${JSON.stringify(soundId)}`);
  check("重新选中自定义提示音（删除前的准备）", reselected);
  await soundRows(pageSubject)
    .first()
    .locator('button[aria-label^="删除提示音"]')
    .click();
  const deleted = await (async () => {
    try {
      await pageSubject.waitForFunction(
        () => document.querySelectorAll('[data-testid="message-sound-row"]').length === 0,
        null,
        { timeout: 8000 },
      );
      return true;
    } catch {
      return false;
    }
  })();
  check("删除当前提示音后列表清空", deleted && (await soundRows(pageSubject).count()) === 0);
  check(
    "删除后显示空态提示",
    await pageSubject.locator('[data-testid="message-sound-empty"]').isVisible(),
  );
  const prefsAfterDelete = await readPrefs(pageSubject);
  check(
    "删除当前提示音后 localStorage customSoundId === null",
    prefsAfterDelete?.customSoundId === null,
    `customSoundId=${prefsAfterDelete?.customSoundId}`,
  );
  await closeSoundPanel(pageSubject);
  await pageSubject
    .waitForFunction(
      () =>
        [...document.querySelectorAll(".settings-row")].some(
          (row) => (row.textContent ?? "").includes("提示音声音") && (row.textContent ?? "").includes("系统默认提示音"),
        ),
      null,
      { timeout: 6000 },
    )
    .catch(() => undefined);
  const rowAfterDelete = await settingsSoundRowText(pageSubject);
  check("删除后设置行回到「系统默认提示音」", rowAfterDelete.includes("系统默认提示音"), rowAfterDelete.slice(0, 100));

  /* ─────────── 阶段 9/10：非法文件 / 超大文件 → 错误且不新增 ─────────── */
  note("阶段 9/10", "上传 .txt（非法类型）与 >2MB .wav（超大小）：显示错误、列表数量不变");
  await openSoundPanel(pageSubject);
  await pageSubject
    .locator('[data-testid="message-sound-file-input"]')
    .setInputFiles(txtPath);
  const invalidError = pageSubject.locator('[data-testid="message-sound-error"]');
  const invalidErrorVisible = await invalidError
    .waitFor({ state: "visible", timeout: 8000 })
    .then(() => true)
    .catch(() => false);
  const invalidErrorText = invalidErrorVisible ? (await invalidError.innerText()).replace(/\s+/g, " ") : "";
  check(
    "上传非法文件（.txt）显示错误提示且列表不新增",
    invalidErrorVisible && (await soundRows(pageSubject).count()) === 0 && invalidErrorText.includes("音频"),
    invalidErrorText.slice(0, 120),
  );

  await pageSubject
    .locator('[data-testid="message-sound-file-input"]')
    .setInputFiles(bigWavPath);
  const oversizedErrorVisible = await (async () => {
    try {
      await pageSubject.waitForFunction(
        () => {
          const node = document.querySelector('[data-testid="message-sound-error"]');
          return Boolean(node && /2\.0MB|不能超过/.test(node.textContent ?? ""));
        },
        null,
        { timeout: 8000 },
      );
      return true;
    } catch {
      return false;
    }
  })();
  const oversizedText = oversizedErrorVisible
    ? (await invalidError.innerText()).replace(/\s+/g, " ")
    : "";
  check(
    "上传超大文件（>2MB .wav）显示大小超限错误且列表不新增",
    oversizedErrorVisible && (await soundRows(pageSubject).count()) === 0 && /2\.0MB|不能超过/.test(oversizedText),
    oversizedText.slice(0, 120),
  );
  await screenshot(pageSubject, "message-sounds-05-upload-error.png");
  await closeSoundPanel(pageSubject);
  await closeSettings(pageSubject);
  const prefsAfterFailures = await readPrefs(pageSubject);
  check(
    "非法/超大文件都没有写入 localStorage customSoundId（仍为 null）",
    prefsAfterFailures?.customSoundId === null,
    `customSoundId=${prefsAfterFailures?.customSoundId}`,
  );

  /* ─────────── 阶段 11：时长上限（>30 秒） ─────────── */
  note("阶段 11", "上传 31.5 秒合法 WAV（22050Hz，约 1.32MB < 2MB）：错误含「提示音最长 30 秒」、不落库");
  const fileInput = pageSubject.locator('[data-testid="message-sound-file-input"]');
  const prefsBeforeLimits = await readPrefs(pageSubject);
  await openSettings(pageSubject);
  await openSoundPanel(pageSubject);
  await fileInput.setInputFiles(LONG_WAV_PATH);
  const longLimitHit = await waitForSoundError(pageSubject, "提示音最长 30 秒");
  const longLimitText = await soundErrorText(pageSubject);
  check(
    "超过 30 秒的音频被拒绝（错误含「提示音最长 30 秒」）",
    longLimitHit && longLimitText.includes("提示音最长 30 秒"),
    longLimitText.slice(0, 120),
  );
  const longRows = await soundRows(pageSubject).count();
  const prefsAfterLong = await readPrefs(pageSubject);
  check(
    "时长超限后列表不新增、localStorage 不变",
    longRows === 0 && JSON.stringify(prefsAfterLong) === JSON.stringify(prefsBeforeLimits),
    `rows=${longRows} prefs=${JSON.stringify(prefsAfterLong)}`,
  );
  await screenshot(pageSubject, "message-sounds-07-duration-limit.png");

  /* ─────────── 阶段 12：解码失败（扩展名合法、内容不是音频） ─────────── */
  note("阶段 12", "上传 .mp3 扩展名但内容为随机字节：错误「浏览器无法解码这个音频」、不落库");
  await fileInput.setInputFiles(BROKEN_MP3_PATH);
  const decodeLimitHit = await waitForSoundError(pageSubject, "无法解码");
  const decodeLimitText = await soundErrorText(pageSubject);
  check(
    "内容不是音频的 .mp3 被拒绝（错误含「浏览器无法解码这个音频」）",
    decodeLimitHit && decodeLimitText.includes("无法解码"),
    decodeLimitText.slice(0, 120),
  );
  const decodeRows = await soundRows(pageSubject).count();
  const prefsAfterDecode = await readPrefs(pageSubject);
  check(
    "解码失败后列表不新增、localStorage 不变",
    decodeRows === 0 && JSON.stringify(prefsAfterDecode) === JSON.stringify(prefsBeforeLimits),
    `rows=${decodeRows} prefs=${JSON.stringify(prefsAfterDecode)}`,
  );

  /* ─────────── 阶段 13：数量上限 6 个 ─────────── */
  note("阶段 13", "数量上限：连传 6 个 1 秒短 WAV，第 7 个被「最多保存 6 个」拒绝、按钮 disabled；清理回空");
  for (let index = 0; index < 6; index += 1) {
    await fileInput.setInputFiles(SHORT_WAV_PATHS[index]);
    const added = await waitForSoundRows(pageSubject, index + 1, 20_000);
    if (!added) note("上传短音频", `第 ${index + 1} 个没有在 20s 内出现在列表（继续断言）`);
  }
  const countRows = await soundRows(pageSubject).count();
  const prefsAfterSix = await readPrefs(pageSubject);
  check("连续上传 6 个短音频后列表恰好 6 行", countRows === 6, `rows=${countRows}`);
  const sixthRowName = prefsAfterSix?.customSoundId
    ? (
        await pageSubject
          .locator(
            `[data-testid="message-sound-row"][data-sound-id="${prefsAfterSix.customSoundId}"]`,
          )
          .innerText()
          .catch(() => "")
      )
          .replace(/\s+/g, " ")
          .trim()
    : "";
  check(
    "第 6 个上传后自动选中（customSoundId 指向 short-6.wav）",
    Boolean(prefsAfterSix?.customSoundId) && sixthRowName.includes("short-6.wav"),
    `customSoundId=${prefsAfterSix?.customSoundId} row=${sixthRowName.slice(0, 80)}`,
  );

  await fileInput.setInputFiles(SHORT_WAV_PATHS[6]);
  const countLimitHit = await waitForSoundError(pageSubject, "最多保存 6 个提示音");
  const countLimitText = await soundErrorText(pageSubject);
  check(
    "第 7 个提示音被数量上限拒绝（错误含「最多保存 6 个提示音」）",
    countLimitHit && countLimitText.includes("最多保存 6 个提示音"),
    countLimitText.slice(0, 120),
  );
  const rowsAfterSeventh = await soundRows(pageSubject).count();
  check("数量超限后列表仍 6 行", rowsAfterSeventh === 6, `rows=${rowsAfterSeventh}`);
  const addButtonDisabled = await pageSubject
    .waitForFunction(
      () => {
        const button = [...document.querySelectorAll("button")].find((node) =>
          (node.textContent ?? "").includes("从本机添加音频"),
        );
        return Boolean(button && button.disabled);
      },
      null,
      { timeout: 6000 },
    )
    .then(() => true)
    .catch(() => false);
  check("达到 6 个后「从本机添加音频」按钮 disabled", addButtonDisabled);
  await screenshot(pageSubject, "message-sounds-08-count-limit.png");

  const clearedAfterCount = await deleteAllSounds(pageSubject);
  const countClearedEmpty = await pageSubject
    .locator('[data-testid="message-sound-empty"]')
    .isVisible()
    .catch(() => false);
  const prefsAfterCountCleanup = await readPrefs(pageSubject);
  check(
    "清理 6 个测试提示音后列表回空 + 空态",
    clearedAfterCount && (await soundRows(pageSubject).count()) === 0 && countClearedEmpty,
  );
  check(
    "数量上限用例清理后 customSoundId 回 null",
    prefsAfterCountCleanup?.customSoundId === null,
    `customSoundId=${prefsAfterCountCleanup?.customSoundId}`,
  );

  /* ─────────── 阶段 14：总量上限 10MB ─────────── */
  note(
    "阶段 14",
    "总量上限：连传 5 个约 2.0MB / 20.8 秒合法大 WAV，第 6 个 0.6MB 触发「总大小超过 10MB」；清理回空",
  );
  for (let index = 0; index < BIG_WAV_PATHS.length; index += 1) {
    await fileInput.setInputFiles(BIG_WAV_PATHS[index]);
    const added = await waitForSoundRows(pageSubject, index + 1, 30_000);
    if (!added) note("上传大音频", `第 ${index + 1} 个没有在 30s 内出现在列表（继续断言）`);
  }
  const bigRows = await soundRows(pageSubject).count();
  const prefsAfterFiveBig = await readPrefs(pageSubject);
  check(
    "5 个约 2.0MB / 20.8 秒的大音频都添加成功（单文件/时长/数量都在上限内）",
    bigRows === 5,
    `rows=${bigRows}`,
  );
  check(
    "5 个大音频添加后 customSoundId 指向最后一个（非 null）",
    Boolean(prefsAfterFiveBig?.customSoundId),
    `customSoundId=${prefsAfterFiveBig?.customSoundId}`,
  );

  await fileInput.setInputFiles(TOTAL_EXTRA_PATH);
  const totalLimitHit = await waitForSoundError(pageSubject, "总大小超过 10MB");
  const totalLimitText = await soundErrorText(pageSubject);
  check(
    "总量超过 10MB 被拒绝（错误含「总大小超过 10MB」）",
    totalLimitHit && totalLimitText.includes("总大小超过 10MB"),
    totalLimitText.slice(0, 120),
  );
  const rowsAfterTotal = await soundRows(pageSubject).count();
  const prefsAfterTotal = await readPrefs(pageSubject);
  check(
    "总量超限后列表仍 5 行、localStorage 不变",
    rowsAfterTotal === 5 &&
      prefsAfterTotal?.customSoundId === prefsAfterFiveBig?.customSoundId,
    `rows=${rowsAfterTotal} customSoundId=${prefsAfterTotal?.customSoundId}`,
  );
  await screenshot(pageSubject, "message-sounds-09-total-size-limit.png");

  const clearedAfterTotal = await deleteAllSounds(pageSubject);
  const totalClearedEmpty = await pageSubject
    .locator('[data-testid="message-sound-empty"]')
    .isVisible()
    .catch(() => false);
  const prefsAfterTotalCleanup = await readPrefs(pageSubject);
  check(
    "清理 5 个大音频后列表回空 + 空态",
    clearedAfterTotal && (await soundRows(pageSubject).count()) === 0 && totalClearedEmpty,
  );
  check(
    "总量上限用例清理后 customSoundId 回 null（不影响后续用例）",
    prefsAfterTotalCleanup?.customSoundId === null,
    `customSoundId=${prefsAfterTotalCleanup?.customSoundId}`,
  );
  await closeSoundPanel(pageSubject);
  await closeSettings(pageSubject);

  /* ─────────── 阶段 15：手机 390×844 不横向溢出 ─────────── */
  note("阶段 15", "手机 390×844：设置 → 打开提示音面板不横向溢出，关键按钮可点");
  const mobileContext = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  });
  await injectProbes(mobileContext);
  const pageMobile = await login(mobileContext, "M-手机", SENDER_NAME);
  pages.push(pageMobile);
  await pageMobile.locator('.sidebar-tab[data-tab="me"]').click();
  await pageMobile.waitForTimeout(400);
  await openSettings(pageMobile);
  await openSoundPanel(pageMobile);
  const mobileMetrics = await pageMobile.evaluate(() => {
    const doc = document.documentElement;
    const panel = document.querySelector('[data-testid="message-sound-modal"]');
    const card = document.querySelector('.modal-card[aria-label="提示音声音"]');
    const panelRect = panel ? panel.getBoundingClientRect() : null;
    const cardRect = card ? card.getBoundingClientRect() : null;
    return {
      innerWidth: window.innerWidth,
      scrollWidth: doc.scrollWidth,
      bodyScrollWidth: document.body.scrollWidth,
      panelLeft: panelRect ? Math.round(panelRect.left) : null,
      panelRight: panelRect ? Math.round(panelRect.right) : null,
      cardLeft: cardRect ? Math.round(cardRect.left) : null,
      cardRight: cardRect ? Math.round(cardRect.right) : null,
    };
  });
  check(
    "手机 390×844：设置 → 提示音面板不横向溢出（scrollWidth <= innerWidth + 2）",
    mobileMetrics.scrollWidth <= mobileMetrics.innerWidth + 2 &&
      mobileMetrics.panelRight !== null &&
      mobileMetrics.panelRight <= mobileMetrics.innerWidth + 2,
    JSON.stringify(mobileMetrics),
  );
  const addButtonMobile = pageMobile.getByRole("button", { name: /从本机添加音频/ });
  const defaultMobile = pageMobile.locator('[data-testid="message-sound-default"]');
  const finishMobile = soundPanelCard(pageMobile).getByRole("button", { name: "完成" });
  const mobileButtons = {
    add: (await addButtonMobile.isVisible()) && (await addButtonMobile.isEnabled()),
    defaultItem: await defaultMobile.isVisible(),
    finish: (await finishMobile.isVisible()) && (await finishMobile.isEnabled()),
  };
  check(
    "手机面板关键按钮（从本机添加音频 / 系统默认 / 完成）可见可点",
    mobileButtons.add && mobileButtons.defaultItem && mobileButtons.finish,
    JSON.stringify(mobileButtons),
  );
  await screenshot(pageMobile, "message-sounds-06-mobile-panel.png");
  if (mobileButtons.finish) {
    await finishMobile.click().catch(() => undefined);
    await pageMobile.waitForTimeout(400);
  }
  await closeSettings(pageMobile);
} catch (error) {
  check(
    "测试脚本执行完成（无未捕获异常）",
    false,
    error instanceof Error ? `${error.message}` : String(error),
  );
  console.error(error);
} finally {
  clearTimeout(watchdog);
  try {
    if (browser) await browser.close();
  } catch {
    // 忽略关闭失败。
  }
  await stopOwnServer(server);
}

/* ══════════════════════════ 汇总 ══════════════════════════ */

// 这条结论也要算进失败：先补到 results 里再汇总，否则「有 console error」时还会报全绿。
if (browserErrors.length) {
  check("浏览器无 pageerror / console error", false, browserErrors.slice(0, 5).join(" | "));
} else {
  check("浏览器无 pageerror / console error", true);
}
const failed = results.filter((item) => !item.ok);

const seconds = ((Date.now() - startedAt) / 1000).toFixed(1);
console.log("");
if (shots.length) {
  console.log("截图：");
  for (const shot of shots) console.log(`  - ${shot}`);
}
console.log(`\n${results.length - failed.length}/${results.length} passed（耗时 ${seconds}s）`);
if (failed.length) {
  console.log("失败项：");
  for (const item of failed) {
    console.log(`  - ${item.name}${item.detail ? `：${item.detail}` : ""}`);
  }
  process.exitCode = 1;
}
