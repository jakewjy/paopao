#!/usr/bin/env node
// scripts/build-asr-native.mjs
//
// 构建 macOS 原生语音转写 CLI（server/asr/macos/speech_transcribe.m → build/asr/speech-transcribe），
// 并提供两条自检命令：
//
//   node scripts/build-asr-native.mjs                  编译（幂等：源文件不比产物新则跳过）
//   node scripts/build-asr-native.mjs --force          强制重新编译
//   node scripts/build-asr-native.mjs --check          生成中文样例音频 → 识别 → 断言文本含“电影”
//   node scripts/build-asr-native.mjs --bench          生成 5s / 30s 中文音频并测识别耗时（默认各跑 2 次）
//   node scripts/build-asr-native.mjs --help
//
// 说明：
//   - 产物、临时音频、TMPDIR 全部落在项目内：build/asr/ 与 .cache/asr-check/（后者已被 .gitignore 忽略）。
//   - 只有 --check / --bench 的最终结果写 stdout（单行 JSON），其余日志一律写 stderr。
//   - 非 darwin 平台打印“仅支持 macOS”提示并以 exit 0 跳过，避免中断 npm 构建。
//   - 不引入任何新依赖，仅使用 Node 内置模块与系统命令（clang / say / afconvert / afinfo）。
import { spawnSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { mkdir, stat } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(SCRIPT_DIR, "..");
const SOURCE = path.join(ROOT, "server/asr/macos/speech_transcribe.m");
const OUTPUT = path.join(ROOT, "build/asr/speech-transcribe");
const CACHE_DIR = path.join(ROOT, ".cache/asr-check");
const TMP_DIR = path.join(CACHE_DIR, "tmp");

const CLANG = "/usr/bin/clang";
const SAY = "/usr/bin/say";
const AFCONVERT = "/usr/bin/afconvert";
const AFINFO = "/usr/bin/afinfo";

// --check 固定使用需求里的中文样例句；--bench 使用两句时长不同的话。
const CHECK_SENTENCE = "今天天气很好我们一起去看电影吧";
const CHECK_SENTENCE_EN = "Can we meet at seven tonight I will bring the documents";
const CHECK_SENTENCE_MIXED = "我们明天下午三点 meeting 记得带上合同";
const BENCH_SENTENCE_5S = "今天天气非常不错，我们一起去看电影，然后回家吧";
const BENCH_SENTENCE_30S =
  "今天天气非常好，我们一起去公园散步，然后看一场电影，晚上再去吃一顿火锅，周末打算开车去海边玩两天。";

class CliError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "CliError";
    this.code = code;
  }
}

function rel(target) {
  return path.relative(ROOT, target) || target;
}

function log(message) {
  console.error(`[build-asr] ${message}`);
}

function nowMs() {
  return Number(process.hrtime.bigint()) / 1e6;
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    encoding: "utf8",
    cwd: ROOT,
    env: { ...process.env, TMPDIR: TMP_DIR, ...(options.env || {}) },
    timeout: options.timeout ?? 0,
    maxBuffer: 32 * 1024 * 1024,
  });
  return {
    status: typeof result.status === "number" ? result.status : -1,
    signal: result.signal || null,
    stdout: result.stdout || "",
    stderr: result.stderr || "",
    error: result.error || null,
  };
}

async function ensureDirs() {
  await mkdir(path.dirname(OUTPUT), { recursive: true });
  await mkdir(TMP_DIR, { recursive: true });
}

async function fileSize(target) {
  try {
    const info = await stat(target);
    return info.size;
  } catch {
    return -1;
  }
}

function fail(code, message) {
  throw new CliError(code, message);
}

// ---------------------------------------------------------------------------
// 编译
// ---------------------------------------------------------------------------

async function build({ force = false } = {}) {
  await ensureDirs();

  if (!existsSync(SOURCE)) {
    fail("build", `源文件不存在: ${rel(SOURCE)}`);
  }
  if (!existsSync(CLANG)) {
    fail("build", `找不到 clang（${CLANG}）。请安装 Xcode Command Line Tools：xcode-select --install`);
  }

  if (!force && existsSync(OUTPUT)) {
    const [sourceInfo, outputInfo] = await Promise.all([stat(SOURCE), stat(OUTPUT)]);
    if (sourceInfo.mtimeMs <= outputInfo.mtimeMs && outputInfo.size > 0) {
      log(`产物已是最新，跳过编译（${rel(OUTPUT)}，${outputInfo.size} 字节）；--force 可强制重建`);
      return { built: false, output: OUTPUT, bytes: outputInfo.size };
    }
    log(`需要重新编译：源文件比产物新（source=${new Date(sourceInfo.mtimeMs).toISOString()} output=${new Date(outputInfo.mtimeMs).toISOString()}）`);
  } else if (force) {
    log("--force：强制重新编译");
  } else {
    log(`需要编译：产物不存在（${rel(OUTPUT)}）`);
  }

  const clangArgs = [
    "-fobjc-arc",
    "-O2",
    "-framework",
    "Foundation",
    "-framework",
    "Speech",
    "-o",
    OUTPUT,
    SOURCE,
  ];
  log(`clang ${clangArgs.map((item) => (item === OUTPUT || item === SOURCE ? rel(item) : item)).join(" ")}`);

  const startedAt = nowMs();
  const result = run(CLANG, clangArgs);
  const elapsedMs = Math.round(nowMs() - startedAt);

  if (result.stdout.trim().length > 0) {
    console.error(result.stdout.trim());
  }
  if (result.stderr.trim().length > 0) {
    console.error(result.stderr.trim());
  }
  if (result.status !== 0) {
    fail("build", `clang 编译失败（exit=${result.status}，${elapsedMs}ms）`);
  }

  const bytes = await fileSize(OUTPUT);
  if (bytes <= 0) {
    fail("build", `编译命令返回成功但产物不存在或为空: ${rel(OUTPUT)}`);
  }
  log(`编译成功：${rel(OUTPUT)}（${bytes} 字节，${elapsedMs}ms）`);
  return { built: true, output: OUTPUT, bytes, elapsedMs };
}

// ---------------------------------------------------------------------------
// say / afconvert / afinfo 辅助
// ---------------------------------------------------------------------------

function listSayVoices() {
  const result = run(SAY, ["-v", "?"]);
  if (result.status !== 0) {
    fail("synth", `无法列出系统语音（say -v ?）：${(result.stderr || result.stdout).trim()}`);
  }
  const voices = [];
  for (const line of result.stdout.split("\n")) {
    // 形如：Tingting            zh_CN    # 你好！我叫婷婷。
    const match = line.match(/^(.+?)\s{2,}([a-z]{2}_[A-Z]{2})\s/);
    if (match) {
      voices.push({ name: match[1].trim(), locale: match[2] });
    }
  }
  return voices;
}

function pickVoice(localeCode, preferredName, label) {
  const voices = listSayVoices().filter((voice) => voice.locale === localeCode);
  if (voices.length === 0) {
    fail("synth", `系统中没有可用${label}（${localeCode}）语音，无法生成样例音频`);
  }
  if (voices.some((voice) => voice.name === preferredName)) {
    return preferredName;
  }
  log(`未找到 ${preferredName} 语音，回退使用 ${localeCode} 语音：${voices[0].name}`);
  return voices[0].name;
}

function pickChineseVoice() {
  return pickVoice("zh_CN", "Tingting", "中文");
}

function pickEnglishVoice() {
  return pickVoice("en_US", "Samantha", "英文");
}

function synth(text, outPath, voice) {
  const result = run(SAY, ["-v", voice, text, "-o", outPath]);
  if (result.status !== 0) {
    fail("synth", `say 生成音频失败（voice=${voice}, exit=${result.status}）：${(result.stderr || result.stdout).trim()}`);
  }
  if (!existsSync(outPath) || fileSizeSync(outPath) <= 0) {
    fail("synth", `say 未生成有效音频：${rel(outPath)}`);
  }
}

function fileSizeSync(target) {
  try {
    return statSync(target).size;
  } catch {
    return -1;
  }
}

function audioInfo(file) {
  const result = run(AFINFO, [file]);
  if (result.status !== 0) {
    fail("audio", `afinfo 读取音频信息失败: ${rel(file)}`);
  }
  const durationMatch = result.stdout.match(/estimated duration:\s*([\d.]+)\s*sec/);
  const formatMatch = result.stdout.match(/Data format:\s*(.+)/);
  return {
    durationSec: durationMatch ? Number.parseFloat(durationMatch[1]) : null,
    format: formatMatch ? formatMatch[1].trim() : null,
    bytes: fileSizeSync(file),
  };
}

function afconvert(args, description) {
  const result = run(AFCONVERT, args);
  if (result.status !== 0) {
    fail("audio", `${description} 失败（afconvert exit=${result.status}）：${(result.stderr || result.stdout).trim()}`);
  }
}

/** 合成接近 targetSec 秒的音频：整句重复 + 按句补齐，避免整句重复导致大幅超调。 */
function synthAround(baseSentence, outPath, targetSec, voice) {
  const probePath = path.join(TMP_DIR, "bench-probe.aiff");
  synth(baseSentence, probePath, voice);
  const baseDuration = audioInfo(probePath).durationSec;
  if (!baseDuration || baseDuration <= 0) {
    fail("synth", "无法测量样例音频时长");
  }

  // 中文文本内部多用逗号分句，按 。，！？；、 切分，便于按句补齐时长。
  const sentences = baseSentence.split(/(?<=[。，！？；、])/).filter((sentence) => sentence.trim().length > 0);
  const fullRepeats = Math.max(0, Math.floor(targetSec / baseDuration));
  let partial = "";
  const neededSec = targetSec - fullRepeats * baseDuration;
  if (neededSec > 0) {
    const targetChars = (neededSec / baseDuration) * baseSentence.length;
    let chars = 0;
    for (const sentence of sentences) {
      if (chars >= targetChars) {
        break;
      }
      partial += sentence;
      chars += sentence.length;
    }
  }

  let text = baseSentence.repeat(fullRepeats) + partial;
  if (text.length === 0) {
    text = baseSentence;
  }

  let info = null;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    synth(text, outPath, voice);
    info = {
      ...audioInfo(outPath),
      fullRepeats,
      partialChars: partial.length,
      textChars: text.length,
    };
    if (info.durationSec >= targetSec * 0.95) {
      break;
    }
    // 时长不足时继续补一整句（取尚未用在结尾的句子，避免重复同一句）。
    const next = sentences.find((sentence) => !text.endsWith(sentence)) || sentences[0];
    text += next;
    partial += next;
    info.partialChars = partial.length;
    info.textChars = text.length;
  }
  return info;
}

// ---------------------------------------------------------------------------
// 调用原生 CLI
// ---------------------------------------------------------------------------

function transcribe(audioPath, {
  locale = "zh-CN",
  timeoutMs = null,
  allowNetwork = false,
  punctuation = false,
} = {}) {
  if (!existsSync(OUTPUT)) {
    fail("build", `原生 CLI 不存在: ${rel(OUTPUT)}，请先运行 node scripts/build-asr-native.mjs`);
  }
  const env = {};
  if (timeoutMs != null) {
    env.ASR_TIMEOUT_MS = String(timeoutMs);
  }
  if (allowNetwork) {
    env.ASR_ALLOW_NETWORK = "1";
  }
  if (punctuation) {
    env.ASR_PUNCTUATION = "1";
  }
  const startedAt = nowMs();
  const result = run(OUTPUT, [audioPath, locale], { env, timeout: 300_000 });
  const wallMs = Math.round(nowMs() - startedAt);

  const raw = result.stdout.trim();
  const lines = raw.length > 0 ? raw.split("\n") : [];
  let json = null;
  let parseError = null;
  if (lines.length > 0) {
    try {
      json = JSON.parse(lines[lines.length - 1]);
    } catch (error) {
      parseError = error.message;
    }
  }
  return { ...result, json, parseError, raw, lineCount: lines.length, wallMs };
}

function formatConfidence(value) {
  return typeof value === "number" ? value.toFixed(3) : "-";
}

function describeProblems(run, {
  fragments = [],
  fragmentMode = "all",
  locale = "zh-CN",
  punctuation = false,
  requireOnDevice = true,
} = {}) {
  const problems = [];
  if (run.lineCount !== 1) {
    problems.push(`stdout 应恰好输出 1 行 JSON，实际 ${run.lineCount} 行（内容：${JSON.stringify(run.raw.slice(0, 200))}）`);
  }
  if (run.status !== 0) {
    problems.push(`退出码应为 0，实际 ${run.status}`);
  }
  if (run.json == null) {
    problems.push(`stdout 不是合法 JSON：${run.parseError || JSON.stringify(run.raw.slice(0, 200))}`);
    return problems;
  }
  if (run.json.ok !== true) {
    problems.push(`ok 应为 true，实际 ${JSON.stringify(run.json)}`);
  }
  const text = typeof run.json.text === "string" ? run.json.text : "";
  if (fragments.length > 0) {
    const haystack = text.toLowerCase();
    const matched = fragments.filter((fragment) => haystack.includes(String(fragment).toLowerCase()));
    const satisfied = fragmentMode === "any" ? matched.length > 0 : matched.length === fragments.length;
    if (!satisfied) {
      const expectText = fragments.map((fragment) => `“${fragment}”`).join(fragmentMode === "any" ? " 或 " : "、");
      problems.push(`text 应${fragmentMode === "any" ? "至少包含" : "包含"} ${expectText}，实际“${text}”`);
    }
  }
  if (run.json.locale !== locale) {
    problems.push(`locale 应为 ${locale}，实际 ${JSON.stringify(run.json.locale)}`);
  }
  if (requireOnDevice && run.json.onDevice !== true) {
    problems.push(`onDevice 应为 true，实际 ${JSON.stringify(run.json.onDevice)}`);
  }
  if (typeof run.json.elapsedMs !== "number" || !(run.json.elapsedMs >= 0)) {
    problems.push(`elapsedMs 应为非负数字，实际 ${JSON.stringify(run.json.elapsedMs)}`);
  }
  const confidence = run.json.confidence;
  if (typeof confidence !== "number" || !(confidence >= 0) || !(confidence <= 1)) {
    problems.push(`confidence 应为 0–1 之间的数字，实际 ${JSON.stringify(confidence)}`);
  }
  const expectedPunctuation = Boolean(punctuation);
  if (run.json.punctuation !== expectedPunctuation) {
    problems.push(`punctuation 应为 ${expectedPunctuation}，实际 ${JSON.stringify(run.json.punctuation)}`);
  }
  return problems;
}

function printJSON(payload) {
  process.stdout.write(`${JSON.stringify(payload)}\n`);
}

// ---------------------------------------------------------------------------
// --check
// ---------------------------------------------------------------------------

async function cmdCheck({ force }) {
  await ensureDirs();
  await build({ force });

  const zhVoice = pickChineseVoice();
  const enVoice = pickEnglishVoice();
  log(`使用语音：中文=${zhVoice} 英文=${enVoice}`);

  const zhAiffPath = path.join(CACHE_DIR, "zh-sample.aiff");
  const enAiffPath = path.join(CACHE_DIR, "en-sample.aiff");
  log(`生成中文样例音频：${CHECK_SENTENCE}`);
  synth(CHECK_SENTENCE, zhAiffPath, zhVoice);
  log(`生成英文样例音频：${CHECK_SENTENCE_EN}`);
  synth(CHECK_SENTENCE_EN, enAiffPath, enVoice);

  const wavPath = path.join(CACHE_DIR, "zh-sample-16k.wav");
  const m4aPath = path.join(CACHE_DIR, "zh-sample.m4a");
  const cafPath = path.join(CACHE_DIR, "zh-sample.caf");
  log("转码：16kHz 单声道 WAV / AAC M4A / CAF");
  afconvert(["-f", "WAVE", "-d", "LEI16@16000", "-c", "1", zhAiffPath, wavPath], "WAV 转码");
  afconvert(["-f", "m4af", "-d", "aac", zhAiffPath, m4aPath], "M4A 转码");
  afconvert(["-f", "caff", "-d", "LEI16", zhAiffPath, cafPath], "CAF 转码");

  const cases = [
    { format: "aiff", file: zhAiffPath, note: "原始 AIFF" },
    { format: "wav", file: wavPath, note: "16kHz 单声道 WAV" },
    { format: "m4a", file: m4aPath, note: "AAC M4A" },
    { format: "caf", file: cafPath, note: "CAF" },
  ];

  const formats = [];
  const failures = [];
  for (const item of cases) {
    const info = audioInfo(item.file);
    const run = transcribe(item.file);
    const problems = describeProblems(run, {
      fragments: ["电影"], locale: "zh-CN", punctuation: false,
    });
    if (problems.length > 0) {
      failures.push({ sample: `format:${item.format}`, problems, stdout: run.raw, stderr: run.stderr.trim() });
    }
    const entry = {
      format: item.format,
      note: item.note,
      audio: rel(item.file),
      durationSec: info.durationSec,
      ok: problems.length === 0,
      text: run.json?.text ?? null,
      locale: run.json?.locale ?? null,
      onDevice: run.json?.onDevice ?? null,
      elapsedMs: run.json?.elapsedMs ?? null,
      confidence: run.json?.confidence ?? null,
      punctuation: run.json?.punctuation ?? null,
      wallMs: run.wallMs,
      exitCode: run.status,
      stdoutLines: run.lineCount,
    };
    formats.push(entry);
    log(`格式 ${item.format.padEnd(5)} ${entry.ok ? "ok" : "FAIL"} confidence=${formatConfidence(entry.confidence)} `
        + `elapsedMs=${entry.elapsedMs} wallMs=${wallMsText(run.wallMs)} text="${entry.text}"`);
    if (run.stderr.trim().length > 0) {
      console.error(run.stderr.trim().split("\n").map((line) => `    ${line}`).join("\n"));
    }
  }

  // 语言样例：中文样例用 zh-CN、英文样例用 en-US，各跑一次标点关/标点开。
  const sampleSpecs = [
    {
      name: "zh",
      note: "中文样例",
      file: zhAiffPath,
      locale: "zh-CN",
      voice: zhVoice,
      fragments: ["电影"],
      fragmentMode: "all",
    },
    {
      name: "en",
      note: "英文样例",
      file: enAiffPath,
      locale: "en-US",
      voice: enVoice,
      fragments: ["meet", "documents"],
      fragmentMode: "any",
    },
  ];

  const samples = [];
  for (const spec of sampleSpecs) {
    for (const punctuation of [false, true]) {
      const run = transcribe(spec.file, { locale: spec.locale, punctuation });
      const problems = describeProblems(run, {
        fragments: spec.fragments,
        fragmentMode: spec.fragmentMode,
        locale: spec.locale,
        punctuation,
      });
      if (problems.length > 0) {
        failures.push({
          sample: `${spec.name}:${spec.locale}:punctuation=${punctuation ? 1 : 0}`,
          problems,
          stdout: run.raw,
          stderr: run.stderr.trim(),
        });
      }
      const entry = {
        sample: spec.name,
        note: spec.note,
        locale: spec.locale,
        voice: spec.voice,
        punctuation,
        ok: problems.length === 0,
        text: run.json?.text ?? null,
        confidence: run.json?.confidence ?? null,
        onDevice: run.json?.onDevice ?? null,
        elapsedMs: run.json?.elapsedMs ?? null,
        wallMs: run.wallMs,
        exitCode: run.status,
        stdoutLines: run.lineCount,
      };
      samples.push(entry);
      log(`样例 ${spec.name.padEnd(2)} locale=${spec.locale.padEnd(5)} punctuation=${punctuation ? 1 : 0} `
          + `${entry.ok ? "ok" : "FAIL"} confidence=${formatConfidence(entry.confidence)} `
          + `elapsedMs=${entry.elapsedMs} text="${entry.text}"`);
      if (run.stderr.trim().length > 0) {
        console.error(run.stderr.trim().split("\n").map((line) => `    ${line}`).join("\n"));
      }
    }
  }

  if (failures.length > 0) {
    const first = failures[0];
    log(`自检失败（${failures.length} 项）：${first.problems.join("；")}`);
    printJSON({
      ok: false,
      code: "check-failed",
      error: first.problems.join("；"),
      formats,
      samples,
    });
    process.exitCode = 1;
    return;
  }

  const primary = samples.find((entry) => entry.sample === "zh" && entry.punctuation === false) ?? formats[0];
  const summary = {
    ok: true,
    text: primary.text,
    locale: primary.locale ?? "zh-CN",
    onDevice: primary.onDevice ?? true,
    elapsedMs: primary.elapsedMs,
    confidence: primary.confidence,
    punctuation: primary.punctuation ?? false,
    voice: zhVoice,
    englishVoice: enVoice,
    formats,
    samples,
  };
  log(`自检通过：${formats.length} 种格式 + 中文/英文样例（标点关/开）全部通过；confidence 见 samples`);
  printJSON(summary);
}

function wallMsText(value) {
  return `${value}ms`;
}

// ---------------------------------------------------------------------------
// --bench
// ---------------------------------------------------------------------------

async function cmdBench({ force, runs = 2 }) {
  await ensureDirs();
  await build({ force });

  const voice = pickChineseVoice();
  log(`使用语音：${voice}`);

  const targets = [
    { targetSec: 5, sentence: BENCH_SENTENCE_5S, file: path.join(CACHE_DIR, "bench-5s.aiff") },
    { targetSec: 30, sentence: BENCH_SENTENCE_30S, file: path.join(CACHE_DIR, "bench-30s.aiff") },
  ];

  const results = [];
  for (const item of targets) {
    const info = synthAround(item.sentence, item.file, item.targetSec, voice);
    log(`生成 ${item.targetSec}s 目标音频：${rel(item.file)}（实际 ${info.durationSec.toFixed(3)}s，`
        + `整句重复 ${info.fullRepeats} 次 + 补句 ${info.partialChars} 字，共 ${info.textChars} 字）`);

    // 转成服务端更常见的 16kHz 单声道 WAV 再测。
    const wavPath = item.file.replace(/\.aiff$/, ".wav");
    afconvert(["-f", "WAVE", "-d", "LEI16@16000", "-c", "1", item.file, wavPath], "WAV 转码");

    const runEntries = [];
    for (let index = 0; index < runs; index += 1) {
      const run = transcribe(wavPath);
      const problems = describeProblems(run, { fragments: ["电影"], locale: "zh-CN", punctuation: false });
      const text = run.json?.text ?? "";
      const elapsedMs = run.json?.elapsedMs ?? null;
      const realtimeFactor = elapsedMs != null && info.durationSec > 0
        ? Number((elapsedMs / (info.durationSec * 1000)).toFixed(3))
        : null;
      runEntries.push({
        run: index + 1,
        ok: problems.length === 0,
        text,
        elapsedMs,
        wallMs: run.wallMs,
        realtimeFactor,
        problems,
      });
      log(`  ${item.targetSec}s run#${index + 1}: elapsedMs=${elapsedMs} wallMs=${run.wallMs} RTF=${realtimeFactor} text="${text}"`);
      if (problems.length > 0) {
        log(`  ⚠️ 第 ${index + 1} 次运行存在问题：${problems.join("；")}`);
        if (run.stderr.trim().length > 0) {
          console.error(run.stderr.trim());
        }
      }
    }

    results.push({
      targetSec: item.targetSec,
      audio: rel(wavPath),
      durationSec: Number(info.durationSec.toFixed(3)),
      bytes: fileSizeSync(wavPath),
      runs: runEntries,
    });
  }

  const ok = results.every((item) => item.runs.every((entry) => entry.ok));
  if (!ok) {
    printJSON({ ok: false, code: "bench-failed", error: "部分识别运行失败，详见 runs[].problems", results });
    process.exitCode = 1;
    return;
  }
  printJSON({ ok: true, locale: "zh-CN", onDevice: true, results });
}

// ---------------------------------------------------------------------------
// --matrix：语言 × 标点 的 confidence 数据表
// ---------------------------------------------------------------------------

async function cmdMatrix({ force }) {
  await ensureDirs();
  await build({ force });

  const zhVoice = pickChineseVoice();
  const enVoice = pickEnglishVoice();
  log(`使用语音：中文=${zhVoice} 英文=${enVoice}`);

  const samples = [
    {
      name: "zh",
      note: "中文样例",
      sentence: CHECK_SENTENCE,
      voice: zhVoice,
      file: path.join(CACHE_DIR, "matrix-zh.aiff"),
    },
    {
      name: "en",
      note: "英文样例",
      sentence: CHECK_SENTENCE_EN,
      voice: enVoice,
      file: path.join(CACHE_DIR, "matrix-en.aiff"),
    },
    {
      name: "mixed",
      note: "中英混合样例",
      sentence: CHECK_SENTENCE_MIXED,
      voice: zhVoice,
      file: path.join(CACHE_DIR, "matrix-mixed.aiff"),
    },
  ];

  for (const sample of samples) {
    log(`生成${sample.note}（voice=${sample.voice}）：${sample.sentence}`);
    synth(sample.sentence, sample.file, sample.voice);
    sample.durationSec = audioInfo(sample.file).durationSec;
    log(`  ${sample.name.padEnd(5)} ${rel(sample.file)}（${sample.durationSec.toFixed(3)}s）`);
  }

  const locales = ["zh-CN", "en-US"];
  const entries = [];
  for (const sample of samples) {
    for (const locale of locales) {
      for (const punctuation of [false, true]) {
        const run = transcribe(sample.file, { locale, punctuation });
        const problems = describeProblems(run, { fragments: [], locale, punctuation });
        const entry = {
          audio: sample.name,
          note: sample.note,
          audioFile: rel(sample.file),
          durationSec: Number(sample.durationSec.toFixed(3)),
          locale,
          punctuation,
          ok: problems.length === 0,
          text: run.json?.text ?? null,
          confidence: run.json?.confidence ?? null,
          elapsedMs: run.json?.elapsedMs ?? null,
          wallMs: run.wallMs,
          exitCode: run.status,
          stdoutLines: run.lineCount,
          problems,
        };
        entries.push(entry);
        log(`${sample.name.padEnd(5)} ${locale.padEnd(5)} punct=${punctuation ? 1 : 0} `
            + `${entry.ok ? "ok" : "FAIL"} confidence=${formatConfidence(entry.confidence)} `
            + `elapsedMs=${entry.elapsedMs} text="${entry.text}"`);
        if (problems.length > 0 && run.stderr.trim().length > 0) {
          console.error(run.stderr.trim().split("\n").map((line) => `    ${line}`).join("\n"));
        }
      }
    }
  }

  const ok = entries.every((entry) => entry.ok);
  printJSON({ ok, locale: "zh-CN", onDevice: true, voices: { zh: zhVoice, en: enVoice }, matrix: entries });
  if (!ok) {
    process.exitCode = 1;
  }
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

function printHelp() {
  const lines = [
    "用法：",
    "  node scripts/build-asr-native.mjs [--force]      编译原生 CLI（幂等）",
    "  node scripts/build-asr-native.mjs --check        编译 + 中文/英文样例 + aiff/wav/m4a/caf + 标点断言（打印 confidence）",
    "  node scripts/build-asr-native.mjs --bench        编译 + 生成 5s / 30s 中文音频 + 测量识别耗时",
    "  node scripts/build-asr-native.mjs --matrix       编译 + 中/英/混合样例 × zh-CN/en-US × 标点开关的 confidence 数据表",
    "  node scripts/build-asr-native.mjs --help         显示本帮助",
    "",
    `源文件：${rel(SOURCE)}`,
    `产物：  ${rel(OUTPUT)}`,
    `临时：  ${rel(CACHE_DIR)}/`,
    "",
    "非 macOS 平台会打印提示并以 exit 0 跳过。",
  ];
  process.stderr.write(`${lines.join("\n")}\n`);
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv.includes("--help") || argv.includes("-h")) {
    printHelp();
    return;
  }

  if (process.platform !== "darwin") {
    log(`当前平台 ${process.platform} 不支持 macOS 原生语音识别（Speech framework 仅存在于 darwin），已跳过。`);
    return;
  }

  const force = argv.includes("--force");
  const runsArg = argv.find((item) => item.startsWith("--runs="));
  const runs = runsArg ? Math.max(1, Number.parseInt(runsArg.split("=")[1], 10) || 2) : 2;

  if (argv.includes("--check")) {
    await cmdCheck({ force });
    return;
  }
  if (argv.includes("--bench")) {
    await cmdBench({ force, runs });
    return;
  }
  if (argv.includes("--matrix")) {
    await cmdMatrix({ force });
    return;
  }
  await build({ force });
}

main().catch((error) => {
  const code = error instanceof CliError ? error.code : "other";
  const message = error?.message || String(error);
  console.error(`[build-asr] 失败（${code}）：${message}`);
  // --check / --bench / --matrix 需要标准输出上的机器可读结果；其它模式只在 stderr 报错。
  const wantsJSON = process.argv.includes("--check") || process.argv.includes("--bench")
    || process.argv.includes("--matrix");
  if (wantsJSON) {
    printJSON({ ok: false, code, error: message });
  }
  process.exitCode = 1;
});
