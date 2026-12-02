#!/usr/bin/env node
/**
 * 提醒中心「新功能上线提醒」自动同步。
 *
 * 目标：
 * - 每次部署后自动把「用户能用到的新功能」写成更新公告，所有人打开提醒中心都能看到；
 * - 「内部更新」（修复 / 优化 / 后端就绪但前端没入口 / 开发中）不打扰用户，只发一条
 *   仅管理员可见的内部公告（audience=internal），并在命令行里报给管理员；
 * - 已公告过的功能不重复发：台账 features.json 记着每条公告和已收录的 *_SPEC.md。
 *
 * 台账 features.json 结构：
 * {
 *   "autoAnnounce": true,              // 关掉后只跑台账，不自动收录新 spec
 *   "nextVersion": "0.9.0",            // 下一条公告的版本号（之后按 patch 顺延）
 *   "lastSyncedAt": "ISO 时间",
 *   "syncedSpecs": { "XXX_SPEC.md": "ISO 时间" },   // 已收录/已公告过的设计文档
 *   "deferredSpecs": { "YYY_SPEC.md": "为什么暂缓" },// 还没做完、先不公告的
 *   "entries": [                       // 待发布 / 已发布的公告条目
 *     {
 *       "slug": "security-questions",
 *       "audience": "users",           // users=所有人；internal=仅管理员
 *       "title": "密保问题上线",
 *       "items": ["..."],
 *       "spec": "SECURITY_QUESTIONS_SPEC.md", // 可选：这条公告对应的设计文档
 *       "status": "pending" | "published",
 *       "version": "0.9.0", "publishedAt": 1234567890
 *     }
 *   ]
 * }
 *
 * 用法：
 *   node scripts/sync-features.mjs                 # 发布台账里 pending 的条目
 *   node scripts/sync-features.mjs --discover     # 只扫描候选、不写不改（给 agent/人看）
 *   node scripts/sync-features.mjs --dry-run      # 打印将要发布的内容，不写库、不改台账
 *   node scripts/sync-features.mjs --auto         # deploy.sh 调用：发布 + 自动收录新 spec
 *
 * 默认连本机 http://127.0.0.1:8787，用审核员演示账号（13800000004 + 验证码 123456）。
 * 正式环境用 PAOPAO_BASE_URL / PAOPAO_ADMIN_PHONE / PAOPAO_ADMIN_PASSWORD / PAOPAO_ADMIN_CODE / PAOPAO_TOKEN。
 */
import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";

const ROOT = process.cwd();
const LEDGER_PATH = path.join(ROOT, "features.json");
const BASE = (process.env.PAOPAO_BASE_URL ?? "http://127.0.0.1:8787").replace(/\/+$/, "");
const ADMIN_PHONE = process.env.PAOPAO_ADMIN_PHONE ?? "13800000004";
const ADMIN_PASSWORD = process.env.PAOPAO_ADMIN_PASSWORD ?? "";
const ADMIN_CODE = process.env.PAOPAO_ADMIN_CODE ?? (ADMIN_PASSWORD ? "" : "123456");
const ENV_TOKEN = process.env.PAOPAO_TOKEN ?? "";

const ARGS = new Set(process.argv.slice(2));
const DRY_RUN = ARGS.has("--dry-run");
const DISCOVER_ONLY = ARGS.has("--discover");
const AUTO = ARGS.has("--auto");

const MAX_ITEMS = 5;
const MAX_ITEM_CHARS = 120;
const MAX_TITLE_CHARS = 60;

const log = (...args) => console.log("[feature-sync]", ...args);
const warn = (...args) => console.warn("[feature-sync]", ...args);

function charLength(text) {
  return [...String(text)].length;
}

function trimChars(text, max) {
  const chars = [...String(text).trim()];
  return chars.length <= max ? chars.join("") : `${chars.slice(0, max - 1).join("")}…`;
}

function loadLedger() {
  return JSON.parse(readFileSync(LEDGER_PATH, "utf8"));
}

let ledgerDirty = false;
function saveLedger(ledger) {
  if (DRY_RUN || DISCOVER_ONLY || !ledgerDirty) return;
  writeFileSync(LEDGER_PATH, `${JSON.stringify(ledger, null, 2)}\n`, "utf8");
}

function markSynced(ledger, file) {
  ledger.syncedSpecs ??= {};
  ledger.syncedSpecs[file] = new Date().toISOString();
  ledgerDirty = true;
}

/** ---------------- 解析设计文档，生成候选公告 ---------------- */

const TITLE_NOISE = [
  /[·・]\s*(实现说明|实现契约|实现注记|实现方案|说明|契约)/g,
  /（\s*实现说明\s*）/g,
  /实现(?:说明|契约|注记|方案|指南)/g,
  /功能(?:说明|介绍|概览)/g,
  /\*\*/g,
];

function specTitle(text) {
  const line = text.split(/\r?\n/).find((item) => /^#\s+\S/.test(item)) ?? "";
  let title = line.replace(/^#\s+/, "").trim();
  for (const pattern of TITLE_NOISE) title = title.replace(pattern, "");
  title = title.replace(/[（(][^）)]*实现[^）)]*[）)]/g, "").trim();
  return trimChars(title || "新功能上线", MAX_TITLE_CHARS);
}

function specStatusImplemented(text) {
  const head = text.split(/\r?\n/).slice(0, 25).join("\n");
  if (/状态[:：][^\n]*(?:实现中|未实现|计划中|进行中|待实现)/.test(head)) return false;
  if (/状态[:：][^\n]*已实现/.test(head)) return true;
  // 有些文档不写「状态」，用「实现时间 / 上线时间」表示已完成。
  if (/(?:实现|上线|完成|发布)时间[:：]\s*20\d\d[-./年]/.test(head)) return true;
  return false;
}

function stripMarkdown(line) {
  return line
    .replace(/^\s*(?:[-*+]|\d+[.)])\s+/, "")
    .replace(/\*\*/g, "")
    .replace(/`/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .trim();
}

/** 从「目标 / 功能 / 用户能感知」小节里抽条目；没有就退到状态行后面的正文。 */
function specItems(text) {
  const lines = text.split(/\r?\n/);
  const collected = [];
  const headings = [
    /^##+\s*(?:[一二三四五六七八九十]+[、.．]|\d+[.、．])?\s*(?:目标|功能|用户|能力|看得到|做了什么|解决的问题|实现内容|概览)/,
    /^##+\s*(?:[一二三四五六七八九十]+[、.．]|\d+[.、．])?\s*(?:产品规则|交互规则|入口|怎么用)/,
  ];
  for (const pattern of headings) {
    for (let index = 0; index < lines.length; index += 1) {
      if (!pattern.test(lines[index])) continue;
      for (let cursor = index + 1; cursor < lines.length; cursor += 1) {
        const line = lines[cursor];
        if (/^##+\s/.test(line)) break;
        if (!/^\s*(?:[-*+]|\d+[.)])\s+/.test(line)) continue;
        let item = stripMarkdown(line);
        // 条目跨行时把缩进的续行接上，避免句子被截断。
        for (let next = cursor + 1; next < lines.length; next += 1) {
          const follow = lines[next];
          if (!/^\s{2,}\S/.test(follow) || /^##+\s/.test(follow) || /^\s*(?:[-*+]|\d+[.)])\s+/.test(follow)) break;
          item = `${item} ${stripMarkdown(follow)}`;
          cursor = next;
        }
        if (!item || charLength(item) < 6) continue;
        if (/^(?:见|参考|docs?\/|scripts?\/)/.test(item)) continue;
        if (/代码位置|测试[:：]|playwright|server\/|app\/|shared\//i.test(item)) continue;
        collected.push(trimChars(item, MAX_ITEM_CHARS));
        if (collected.length >= MAX_ITEMS) return collected;
      }
      if (collected.length) break;
    }
    if (collected.length) break;
  }
  if (collected.length) return collected;

  // 兜底：状态行之后的说明文字（含状态行自己后半句），取前几句。
  const statusIndex = lines.findIndex((line) => /状态[:：]/.test(line));
  const statusTail = statusIndex >= 0 ? lines[statusIndex].replace(/^.*?状态[:：]/, "") : "";
  const proseLines = lines
    .slice(statusIndex + 1)
    .filter((line) => line.trim())
    .filter((line) => !/^\s*(?:[-*+]|\d+[.)]|#|\||`)/.test(line))
    .filter((line) => !/代码位置|测试[:：]|playwright|^\s*[a-z]+\/[a-z]/i.test(line))
    .slice(0, 8);
  const cleanProse = (text) =>
    text
      .replace(/\*\*/g, "")
      .replace(/`/g, "")
      .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
      .trim();
  const sentences = cleanProse(`${statusTail} ${proseLines.join(" ")}`)
    .split(/(?<=[。！？])/)
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence && !/^[|#>`-]/.test(sentence))
    .filter((sentence) => !/^已实现[（(]/.test(sentence))
    .filter((sentence) => !/代码位置|测试[:：]|playwright|状态[:：]|app\/src|server\/src|shared\/|\.(?:tsx?|css|mjs|json)\b/i.test(sentence));
  for (const sentence of sentences) {
    if (charLength(sentence) < 8) continue;
    collected.push(trimChars(sentence, MAX_ITEM_CHARS));
    if (collected.length >= 3) break;
  }
  // 还没凑够：退到第一个编号小节的要点（很多文档没有「目标」，先讲“为什么这样做”）。
  if (collected.length < 2) {
    const firstSection = lines.findIndex((line) => /^##+\s*1[.、．]\s*/.test(line));
    if (firstSection >= 0) {
      for (let cursor = firstSection + 1; cursor < lines.length; cursor += 1) {
        const line = lines[cursor];
        if (/^##+\s/.test(line)) break;
        if (!/^\s*(?:[-*+]|\d+[.)])\s+/.test(line)) continue;
        const item = cleanProse(line.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, ""));
        if (charLength(item) < 8) continue;
        if (/代码位置|测试[:：]|playwright|https?:\/\//i.test(item)) continue;
        collected.push(trimChars(item, MAX_ITEM_CHARS));
        if (collected.length >= 3) break;
      }
    }
  }
  return collected.length ? collected.slice(0, MAX_ITEMS) : [`新功能已上线：${specTitle(text)}`];
}

function specHasVerification(text) {
  return /测试|验证|已通过|playwright/i.test(text);
}

function discoverSpecs(ledger) {
  const candidates = [];
  for (const file of readdirSync(ROOT).sort()) {
    if (!/_SPEC\.md$/.test(file)) continue;
    if (ledger.syncedSpecs?.[file]) continue;
    if (ledger.deferredSpecs?.[file]) continue;
    let text;
    try {
      text = readFileSync(path.join(ROOT, file), "utf8");
    } catch {
      continue;
    }
    if (!specStatusImplemented(text)) continue;
    if (!specHasVerification(text)) continue;
    const curated = (ledger.entries ?? []).find(
      (entry) => entry.spec === file && entry.status !== "published",
    );
    candidates.push({
      file,
      fileMtime: statSync(path.join(ROOT, file)).mtimeMs,
      title: specTitle(text),
      items: specItems(text),
      curated,
    });
  }
  return candidates;
}

/** ---------------- 服务端交互 ---------------- */

async function api(pathname, options = {}) {
  const response = await fetch(`${BASE}${pathname}`, options);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(
      `${options.method ?? "GET"} ${pathname} -> ${response.status} ${data.error ?? ""}`,
    );
  }
  return data;
}

async function login() {
  if (ENV_TOKEN) return ENV_TOKEN;
  const body = ADMIN_PASSWORD
    ? { phone: ADMIN_PHONE, password: ADMIN_PASSWORD }
    : { phone: ADMIN_PHONE, code: ADMIN_CODE };
  const data = await api("/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return data.token;
}

/** 服务端是否已经部署了 audience 过滤；没有就绝不发布 internal，避免误发给所有人。 */
function serverSupportsAudience() {
  try {
    const shared = readFileSync(path.join(ROOT, "shared/reminders.ts"), "utf8");
    const db = readFileSync(path.join(ROOT, "server/src/db.ts"), "utf8");
    return /AnnouncementAudience|"internal"/.test(shared) && /audience/.test(db);
  } catch {
    return false;
  }
}

function parseVersion(version) {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(String(version ?? ""));
  if (!match) return null;
  return { major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3]) };
}

function formatVersion({ major, minor, patch }) {
  return `${major}.${minor}.${patch}`;
}

function allocateVersion(ledger, existingVersions) {
  const seeded = parseVersion(ledger.nextVersion) ?? { major: 0, minor: 9, patch: 0 };
  let candidate = seeded;
  while (existingVersions.has(formatVersion(candidate))) {
    candidate = { ...candidate, patch: candidate.patch + 1 };
  }
  ledger.nextVersion = formatVersion({ ...candidate, patch: candidate.patch + 1 });
  existingVersions.add(formatVersion(candidate));
  ledgerDirty = true;
  return formatVersion(candidate);
}

function validateEntry(entry) {
  if (!entry.title || charLength(entry.title) > MAX_TITLE_CHARS) {
    throw new Error(`公告标题不合法：${entry.title}`);
  }
  if (!Array.isArray(entry.items) || entry.items.length < 1 || entry.items.length > MAX_ITEMS) {
    throw new Error(`「${entry.title}」需要 1-${MAX_ITEMS} 条更新内容`);
  }
  for (const item of entry.items) {
    if (charLength(item) > MAX_ITEM_CHARS) {
      throw new Error(`「${entry.title}」有条目超过 ${MAX_ITEM_CHARS} 字：${item}`);
    }
  }
}

async function main() {
  const ledger = loadLedger();
  const existing = [];
  let token = "";
  let serverVersions = new Set();
  const capabilities = { audience: false };

  if (!DRY_RUN && !DISCOVER_ONLY) {
    token = await login();
    const center = (await api("/api/reminder-center", {
      headers: { Authorization: `Bearer ${token}` },
    })).center;
    existing.push(...center.announcements);
    serverVersions = new Set(center.announcements.map((announcement) => announcement.version));
    capabilities.audience = serverSupportsAudience();
    if (!capabilities.audience) {
      warn("服务端还没部署 audience 支持：内部更新只打印，不会发布（避免误发给所有用户）");
    }
  }

  const discovered = discoverSpecs(ledger);
  const pending = (ledger.entries ?? []).filter((entry) => entry.status !== "published");

  if (DISCOVER_ONLY) {
    log(`发现 ${discovered.length} 个已实现但没公告的设计文档：`);
    for (const candidate of discovered) {
      console.log(`\n· ${candidate.file}（候选标题：${candidate.title}${candidate.curated ? "，台账里已有策划条目" : ""}）`);
      for (const item of candidate.items) console.log(`    - ${item}`);
    }
    if (ledger.deferredSpecs && Object.keys(ledger.deferredSpecs).length) {
      console.log("\n暂缓：");
      for (const [file, reason] of Object.entries(ledger.deferredSpecs)) console.log(`  · ${file}：${reason}`);
    }
    if (!discovered.length) log("没有新候选。");
    return;
  }

  const toPublish = [...pending];
  for (const candidate of discovered) {
    if (candidate.curated) {
      // 台账里已有策划文案，用策划的，不自动生成。
      continue;
    }
    if (!ledger.autoAnnounce) {
      warn(`发现 ${candidate.file} 已实现，但 autoAnnounce=false，先不自动发布`);
      continue;
    }
    const placeholderOnly =
      candidate.items.length === 1 && candidate.items[0].startsWith("新功能已上线：");
    const autoEntry = {
      slug: candidate.file.replace(/_SPEC\.md$/, "").toLowerCase(),
      // 抽不到用户能看懂的说明时只发内部提醒，避免给用户发一条空话公告。
      audience: placeholderOnly ? "internal" : "users",
      title: placeholderOnly ? `内部：${candidate.title} 已上线，待补文案` : candidate.title,
      items: placeholderOnly
        ? [`检测到 ${candidate.file} 的状态是「已实现」，但没抽到用户能看懂的更新条目；请在 features.json 里补一条用户公告`]
        : candidate.items,
      spec: candidate.file,
      status: "pending",
    };
    ledger.entries ??= [];
    ledger.entries.push(autoEntry);
    ledgerDirty = true;
    toPublish.push(autoEntry);
    log(`自动收录：${candidate.file} → 「${candidate.title}」`);
  }

  if (!toPublish.length) {
    log("没有待发布的更新公告。");
    saveLedger(ledger);
    return;
  }

  const order = { internal: 1, users: 0 };
  toPublish.sort((left, right) => (order[left.audience] ?? 0) - (order[right.audience] ?? 0));

  log(`准备发布 ${toPublish.length} 条公告（${AUTO ? "部署自动同步" : "手动同步"}）`);
  for (const entry of toPublish) {
    validateEntry(entry);
    // 台账里写 "users" 更好读，接口只认 "all" / "internal"。
    const audience = entry.audience === "internal" ? "internal" : "all";
    if (audience === "internal" && !capabilities.audience) {
      console.warn(`  ⏭ 内部更新「${entry.title}」暂不发布（服务端未部署 audience 支持）`);
      continue;
    }
    if (DRY_RUN) {
      console.log(`  [dry-run] ${audience === "internal" ? "内部" : "所有人"}：${entry.title}（${entry.items.length} 条）`);
      continue;
    }
    if (existing.some((announcement) => announcement.title === entry.title)) {
      entry.status = "published";
      entry.version ??= "已存在";
      ledgerDirty = true;
      log(`  ⏭ 「${entry.title}」已经在提醒中心里，跳过`);
      continue;
    }
    entry.version ??= allocateVersion(ledger, serverVersions);
    const data = await api("/api/announcements", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        version: entry.version,
        title: entry.title,
        items: entry.items,
        audience,
      }),
    });
    const published = data.announcement ?? {};
    if (audience === "internal" && published.audience !== "internal") {
      throw new Error(`「${entry.title}」发布后服务端没返回 audience=internal，立即停止（避免内部更新发给了所有人）`);
    }
    entry.status = "published";
    entry.version = published.version ?? entry.version;
    entry.publishedAt = published.publishedAt ?? Date.now();
    ledgerDirty = true;
    if (entry.spec) markSynced(ledger, entry.spec);
    const target = audience === "internal" ? "仅管理员可见" : "所有人可见";
    log(`  ✓ v${entry.version} 「${entry.title}」（${entry.items.length} 条，${target}）`);
    // 每条发布成功立刻落台账，避免中途失败后重跑重复发布。
    saveLedger(ledger);
  }

  if (AUTO) {
    // 自动收录的 spec 在发布成功后才算收录过（失败下轮会重试）。
    for (const entry of toPublish) {
      if (entry.status === "published" && entry.spec) markSynced(ledger, entry.spec);
    }
  }

  ledger.lastSyncedAt = new Date().toISOString();
  ledgerDirty = true;
  saveLedger(ledger);

  const internalCount = existing.filter((announcement) => announcement.audience === "internal").length;
  if (internalCount) {
    log(`提醒中心里现有 ${internalCount} 条内部更新（只有管理员能看见）。`);
  }
  if (ledger.deferredSpecs && Object.keys(ledger.deferredSpecs).length) {
    for (const [file, reason] of Object.entries(ledger.deferredSpecs)) {
      log(`暂缓：${file}（${reason}）`);
    }
  }
  log("完成。");
}

main().catch((error) => {
  console.error(`\n[feature-sync] 失败：${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
