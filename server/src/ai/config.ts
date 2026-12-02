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

export type AiConfig = {
  apiKey: string;
  /** OpenAI 兼容的 baseURL，例如 https://api.deepseek.com/v1 */
  baseUrl: string;
  model: string;
  timeoutMs: number;
};

let cachedConfig: AiConfig | null = null;
let cachedAt = 0;
const CACHE_MS = 30_000;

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
    cachedConfig = null;
    return null;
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
export function describeAi(): { available: boolean; model: string | null; baseUrl: string | null } {
  const config = getAiConfig();
  if (!config) return { available: false, model: null, baseUrl: null };
  return { available: true, model: config.model, baseUrl: config.baseUrl };
}
