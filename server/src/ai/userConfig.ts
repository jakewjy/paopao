/**
 * 用户自带的 AI API（BYOK：bring your own key）。
 *
 * - 用户开启 AI 功能后可以接入自己的 OpenAI 兼容接口，额度/费用走用户自己的账号；
 * - Key 用 AES-256-GCM 加密后存服务端（密钥来自 APP_SECRET，或本机 .data/ai-enc.key）；
 * - 前端永远拿不到明文，只能拿到尾号提示；
 * - baseUrl 走校验 + 公网 DNS 检查，挡掉 SSRF（内网地址 / localhost / 非 https）。
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import type { DB } from "../db.ts";
import { isAdminUser } from "../db.ts";
import { AppError } from "../errors.ts";
import { getAiConfig, publicFallbackEnabled } from "./config.ts";
import {
  AI_PROVIDER_PRESETS,
  defaultModelFor,
  normalizeBaseUrl,
} from "../../../shared/aiProviders.ts";

export type UserAiConfig = {
  baseUrl: string;
  model: string;
  apiKey: string;
};

export type UserAiConfigPublic = {
  configured: boolean;
  baseUrl: string | null;
  model: string | null;
  keyHint: string | null;
  updatedAt: number | null;
};

export type AiProvider = {
  apiKey: string;
  baseUrl: string;
  model: string;
  timeoutMs: number;
  /** own = 用户自己的 key；shared = 运营方配置的默认 key（可用 AI_SHARED_KEY=0 关闭）。 */
  source: "own" | "shared";
  /** shared 且平台没配 Key 时，走免密钥公共接口池（自动故障转移）。 */
  free?: boolean;
};

const SCHEMA = `
CREATE TABLE IF NOT EXISTS ai_user_config (
  user_id TEXT PRIMARY KEY,
  base_url TEXT NOT NULL,
  model TEXT NOT NULL,
  api_key_enc TEXT NOT NULL,
  key_hint TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
`;

const ensured = new WeakSet<DB>();

export function ensureUserAiSchema(db: DB): void {
  if (ensured.has(db)) return;
  db.exec(SCHEMA);
  ensured.add(db);
}

// ---------------------------------------------------------------------------
// 加密 / 解密
// ---------------------------------------------------------------------------

const KEY_FILE =
  process.env.AI_ENC_KEY_PATH ?? path.join(process.cwd(), ".data", "ai-enc.key");

let cachedKey: Buffer | null = null;

function encryptionKey(): Buffer {
  if (cachedKey) return cachedKey;
  const appSecret = (process.env.APP_SECRET ?? "").trim();
  if (appSecret) {
    cachedKey = createHash("sha256").update(`paopao-ai-config:${appSecret}`).digest();
    return cachedKey;
  }
  // 开发/本机没配 APP_SECRET 时，用一个本地随机密钥文件（600 权限）。
  try {
    const raw = readFileSync(KEY_FILE);
    if (raw.length === 32) {
      cachedKey = raw;
      return cachedKey;
    }
  } catch {
    // 文件不存在就生成
  }
  const generated = randomBytes(32);
  mkdirSync(path.dirname(KEY_FILE), { recursive: true });
  writeFileSync(KEY_FILE, generated, { mode: 0o600 });
  try {
    chmodSync(KEY_FILE, 0o600);
  } catch {
    // 权限设置失败不阻塞（Windows 等平台）
  }
  cachedKey = generated;
  return cachedKey;
}

function encryptSecret(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [iv.toString("base64"), tag.toString("base64"), encrypted.toString("base64")].join(".");
}

function decryptSecret(payload: string): string {
  const [ivPart, tagPart, dataPart] = payload.split(".");
  if (!ivPart || !tagPart || !dataPart) throw new Error("bad ciphertext");
  const decipher = createDecipheriv(
    "aes-256-gcm",
    encryptionKey(),
    Buffer.from(ivPart, "base64"),
  );
  decipher.setAuthTag(Buffer.from(tagPart, "base64"));
  return Buffer.concat([
    decipher.update(Buffer.from(dataPart, "base64")),
    decipher.final(),
  ]).toString("utf8");
}

export function maskKey(key: string): string {
  const trimmed = key.trim();
  if (trimmed.length <= 8) return "****";
  return `${trimmed.slice(0, 3)}****${trimmed.slice(-4)}`;
}

// ---------------------------------------------------------------------------
// 校验（含 SSRF 防护）
// ---------------------------------------------------------------------------

const PRIVATE_V4 =
  /^(?:10\.|127\.|0\.|169\.254\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|22[4-9]\.|23\d\.|24\d\.|25[0-5]\.)/;

function isPrivateAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return PRIVATE_V4.test(address);
  if (family === 6) {
    const normalized = address.toLowerCase();
    return (
      normalized === "::1" ||
      normalized === "::" ||
      normalized.startsWith("fe80:") ||
      normalized.startsWith("fc") ||
      normalized.startsWith("fd") ||
      normalized.startsWith("::ffff:127.") ||
      normalized.startsWith("::ffff:10.") ||
      normalized.startsWith("::ffff:192.168.") ||
      normalized.startsWith("::ffff:172.")
    );
  }
  return true;
}

export type ValidatedEndpoint = { baseUrl: string; model: string };

/**
 * 校验用户填的接口地址：
 * 只允许 https；域名解析后必须是公网地址；禁止带用户名密码、查询串和 hash。
 *
 * 地址和前端共用 shared/aiProviders.ts 的归一化：用户把「密钥管理页面」
 * （如 https://platform.deepseek.com/api_keys）当接口地址粘进来、或带上了
 * /chat/completions、缺 https://，这里会先换成正确的 baseURL 再校验，
 * 保证别的客户端 / 旧版本前端也能存成一份可用配置。
 */
export async function validateEndpoint(rawBaseUrl: string, rawModel: string): Promise<ValidatedEndpoint> {
  const baseUrl = normalizeBaseUrl(String(rawBaseUrl ?? "")).baseUrl;
  let model = String(rawModel ?? "").trim();
  if (!baseUrl) throw new AppError(400, "请填写 API 地址");
  if (!/^[A-Za-z0-9._:\/-]{1,80}$/.test(model)) {
    throw new AppError(400, "模型名不合法（只支持字母、数字和 . _ : / -）");
  }
  // 「模型名」只写了服务商名（deepseek / openai / kimi）时给一句具体建议：
  // 这是 BYOK 表单里最常见的第二种错法。
  const providerNameOnly = AI_PROVIDER_PRESETS.find(
    (preset) => preset.label.toLowerCase() === model.toLowerCase() || preset.id === model.toLowerCase(),
  );
  if (providerNameOnly) {
    throw new AppError(
      400,
      `模型名要写具体模型，${providerNameOnly.label} 一般填 ${defaultModelFor(providerNameOnly)}`,
    );
  }

  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    throw new AppError(400, "API 地址格式不对");
  }
  if (url.protocol !== "https:") {
    throw new AppError(400, "API 地址必须是 https");
  }
  if (url.username || url.password) {
    throw new AppError(400, "API 地址里不要带用户名密码");
  }
  if (url.search || url.hash) {
    throw new AppError(400, "API 地址不要带查询参数");
  }
  const host = url.hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".local") || host.endsWith(".internal")) {
    throw new AppError(400, "不支持内网地址");
  }
  // 域名解析后检查一遍：挡掉解析到内网的域名（SSRF）。
  let addresses: Array<{ address: string }>;
  try {
    addresses = await lookup(host, { all: true });
  } catch {
    throw new AppError(400, "域名解析失败，请检查 API 地址");
  }
  if (!addresses.length || addresses.some((item) => isPrivateAddress(item.address))) {
    throw new AppError(400, "不支持内网地址");
  }
  return { baseUrl, model };
}

export function validateApiKey(raw: string): string {
  const key = String(raw ?? "").trim();
  if (!key) throw new AppError(400, "请填写 API Key");
  if (key.length < 8 || key.length > 400) throw new AppError(400, "API Key 长度不合法");
  if (/\s/.test(key)) throw new AppError(400, "API Key 里不要有空格或换行");
  return key;
}

// ---------------------------------------------------------------------------
// 读写用户配置
// ---------------------------------------------------------------------------

type Row = {
  base_url: string;
  model: string;
  api_key_enc: string;
  key_hint: string;
  updated_at: number;
};

function readRow(db: DB, userId: string): Row | null {
  ensureUserAiSchema(db);
  return (db.prepare("SELECT * FROM ai_user_config WHERE user_id = ?").get(userId) as Row) ?? null;
}

/** 给接口返回的公开信息：绝不含明文 key。 */
export function getUserAiConfigPublic(db: DB, userId: string): UserAiConfigPublic {
  const row = readRow(db, userId);
  if (!row) {
    return { configured: false, baseUrl: null, model: null, keyHint: null, updatedAt: null };
  }
  return {
    configured: true,
    baseUrl: row.base_url,
    model: row.model,
    keyHint: row.key_hint,
    updatedAt: Number(row.updated_at),
  };
}

export function saveUserAiConfig(db: DB, userId: string, config: UserAiConfig): UserAiConfigPublic {
  ensureUserAiSchema(db);
  const now = Date.now();
  db.prepare(
    `INSERT INTO ai_user_config (user_id, base_url, model, api_key_enc, key_hint, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET
       base_url = excluded.base_url,
       model = excluded.model,
       api_key_enc = excluded.api_key_enc,
       key_hint = excluded.key_hint,
       updated_at = excluded.updated_at`,
  ).run(
    userId,
    config.baseUrl,
    config.model,
    encryptSecret(config.apiKey),
    maskKey(config.apiKey),
    now,
    now,
  );
  return getUserAiConfigPublic(db, userId);
}

export function clearUserAiConfig(db: DB, userId: string): void {
  ensureUserAiSchema(db);
  db.prepare("DELETE FROM ai_user_config WHERE user_id = ?").run(userId);
}

/** 解密读取用户自己的 key；解密失败（换了 APP_SECRET）返回 null，让用户重填。 */
export function getUserAiConfig(db: DB, userId: string): UserAiConfig | null {
  const row = readRow(db, userId);
  if (!row) return null;
  try {
    return {
      baseUrl: row.base_url,
      model: row.model,
      apiKey: decryptSecret(row.api_key_enc),
    };
  } catch {
    return null;
  }
}

/**
 * 运营方付费 key 是否配置好了（环境变量 / .data/ai.json）。
 * 这个是全局能力检测，不涉及用户权限。
 */
export function platformPaidKeyConfigured(): boolean {
  const cfg = getAiConfig();
  return cfg !== null && cfg.free !== true;
}

/**
 * 平台付费 key 对某个用户是否可用：只有 admin 能用运营方付费 key。
 * 非 admin 用户即使平台配了付费 key 也看不到，强制 BYOK 或走免费池。
 */
export function isSharedKeyUsable(db: DB, userId: string): boolean {
  const isAdmin = isAdminUser(db, userId);
  if (!isAdmin) return false;
  return platformPaidKeyConfigured();
}

/**
 * 解析某个用户实际使用的 AI 供应商：
 * 1. 优先用户自己配的 BYOK key（source: "own"）；
 * 2. admin 可以用运营方配置的付费 key（source: "shared"）；
 * 3. 非 admin 没配自己的 key → 走免费公共端点池（source: "shared", free: true）；
 * 4. 免费池也关了 → 返回 null。
 *
 * 设计意图：运营方的付费额度只给自己（admin）用，普通用户要么接自己的 API，
 * 要么用免费端点池兜底。关掉免费池（AI_PUBLIC_FALLBACK=0）+ 不自己配 key
 * 就会得到 503，前端引导去接入自己的 API。
 */
export function resolveAiProvider(db: DB, userId: string): AiProvider | null {
  // ① 用户自己配了 key → 优先用
  const own = getUserAiConfig(db, userId);
  if (own) {
    return { ...own, timeoutMs: 30_000, source: "own" };
  }

  const isAdmin = isAdminUser(db, userId);
  const shared = getAiConfig();

  // ② admin 且运营方配了付费 key → 可以用
  if (isAdmin && shared && shared.free !== true) {
    return { ...shared, source: "shared" };
  }

  // ③ 非 admin / 运营方没配付费 key → 只允许走免费公共端点池
  if (shared && shared.free === true) {
    return { ...shared, source: "shared", free: true };
  }

  // ④ getAiConfig() 在没配任何 key 且免费池开着时已经返回 free:true 的配置了；
  //    到这里要么免费池关了（getAiConfig 返回 null），要么配置不存在。
  //    再做一次兜底检查，防止 getAiConfig() 内部行为变化。
  if (publicFallbackEnabled() && shared === null) {
    // 免费池开着但 getAiConfig 没返回（理论上不会，防御性）
    return null;
  }

  return null;
}

export function hasUsableAi(db: DB, userId: string): boolean {
  return resolveAiProvider(db, userId) !== null;
}
