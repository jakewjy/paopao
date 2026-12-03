/**
 * AI 配置：密钥只放在服务端，不下发前端。
 *
 * 读取顺序：
 *   1. 环境变量 AI_API_KEY / AI_API_URL / AI_MODEL
 *   2. 本机 .data/ai.json（权限 600，gitignore 已覆盖 .data/）
 *
 * 没配置密钥时所有 AI 接口返回 503，前端据此隐藏 AI 入口 —— 和 ASR 的做法一致。
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { freeEndpointAvailable, primaryFreeEndpoint } from "./freeEndpoints.ts";

export type AiConfig = {
  apiKey: string;
  /** OpenAI 兼容的 baseURL，例如 https://api.deepseek.com/v1 */
  baseUrl: string;
  model: string;
  timeoutMs: number;
  /**
   * 是否是「免密钥公共接口池」的占位配置。
   * true 时 complete() 会在整个免费池里做故障转移，而不是只打这一个地址。
   */
  free?: boolean;
};

let cachedConfig: AiConfig | null = null;
let cachedAt = 0;
const CACHE_MS = 30_000;

/**
 * 内置「免费公共端点」兜底：没配任何 Key 时，让用户开箱即用、先跑起来。
 *
 * 现在走 freeEndpoints.ts 的免费池（按优先级 + 限速 + 冷却自动切换），
 * 这里保留常量是为了兼容旧引用与状态展示。运营方可以用 AI_PUBLIC_FALLBACK=0
 * 关掉它，强制人人自带或配平台 Key。
 */
export const PUBLIC_FALLBACK_BASE_URL =
  primaryFreeEndpoint()?.baseUrl ?? "https://api.apikeyfreellm.com/v1";
export const PUBLIC_FALLBACK_MODEL = primaryFreeEndpoint()?.model ?? "free-ai";

export function publicFallbackEnabled(): boolean {
  return (process.env.AI_PUBLIC_FALLBACK ?? "1") !== "0";
}

function readConfigFile(): Partial<AiConfig> | null {
  const file = process.env.AI_CONFIG_PATH ?? path.join(process.cwd(), ".data", "ai.json");
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object") return null;
    const result: Partial<AiConfig> = {};
    if (typeof parsed.apiKey === "string") result.apiKey = parsed.apiKey;
    if (typeof parsed.baseUrl === "string") result.baseUrl = parsed.baseUrl;
    if (typeof parsed.model === "string") result.model = parsed.model;
    if (typeof parsed.timeoutMs === "number") result.timeoutMs = parsed.timeoutMs;
    return result;
  } catch {
    return null;
  }
}

export function getAiConfig(): AiConfig | null {
  const now = Date.now();
  if (now - cachedAt < CACHE_MS) return cachedConfig;
  cachedAt = now;

  const file = readConfigFile();
  const apiKey = (process.env.AI_API_KEY ?? file?.apiKey ?? "").trim();
  if (!apiKey) {
    // 没配 Key：回落到内置免费池，让 AI 入口开箱即用（免鉴权 / 占位 Key）。
    const primary = primaryFreeEndpoint();
    if (!publicFallbackEnabled() || !primary || !freeEndpointAvailable()) {
      cachedConfig = null;
      return null;
    }
    cachedConfig = {
      apiKey: primary.apiKey,
      baseUrl: primary.baseUrl,
      model: primary.model,
      timeoutMs: 20_000,
      free: true,
    };
    return cachedConfig;
  }
  const baseUrl =
    (process.env.AI_API_URL ?? file?.baseUrl ?? "").trim().replace(/\/+$/, "") ||
    "https://api.deepseek.com/v1";
  const model = (process.env.AI_MODEL ?? file?.model ?? "").trim() || "deepseek-chat";
  const timeoutMs =
    Number(process.env.AI_TIMEOUT_MS ?? file?.timeoutMs ?? 30_000) || 30_000;
  cachedConfig = { apiKey, baseUrl, model, timeoutMs };
  return cachedConfig;
}

export function isAiEnabled(): boolean {
  return getAiConfig() !== null;
}

/** 只用于日志/状态展示，不要把密钥本身返回给前端。 */
export function describeAi(): {
  available: boolean;
  model: string | null;
  baseUrl: string | null;
  /** 是否正在使用内置免费公共端点（而非平台配置的 Key）。 */
  fallback: boolean;
} {
  const config = getAiConfig();
  if (!config) return { available: false, model: null, baseUrl: null, fallback: false };
  return {
    available: true,
    model: config.model,
    baseUrl: config.baseUrl,
    fallback: config.free === true,
  };
}
