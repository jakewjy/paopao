/**
 * 最小 OpenAI 兼容客户端：只做 chat/completions、非流式。
 * 不引入 SDK，避免多一个依赖；Node 24 自带 fetch。
 */
import process from "node:process";
import { getAiConfig } from "./config.ts";
import { acquireFreeEndpoint } from "./freeEndpoints.ts";

export type ChatContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } };

export type ChatMessage = {
  role: "system" | "user" | "assistant";
  content: string | ChatContentPart[];
};

export class AiError extends Error {
  readonly status: number;

  constructor(message: string, status = 502) {
    super(message);
    this.name = "AiError";
    this.status = status;
  }
}

export type CompleteOptions = {
  /** 让模型只输出 JSON（DeepSeek / OpenAI 兼容接口都支持 response_format）。 */
  json?: boolean;
  maxTokens?: number;
  temperature?: number;
  timeoutMs?: number;
};

/** 一次调用实际使用的供应商（平台默认 / 用户自带）。 */
export type ProviderConfig = {
  apiKey: string;
  baseUrl: string;
  model: string;
  timeoutMs?: number;
  /** 免费池占位配置：交给 complete() 在多个公共端点之间自动切换。 */
  free?: boolean;
};

export async function complete(
  messages: ChatMessage[],
  options: CompleteOptions = {},
  provider?: ProviderConfig,
): Promise<string> {
  const config = provider ?? getAiConfig();
  if (!config) throw new AiError("AI 还没有配置密钥", 503);
  // 免费池：不做单点调用，改走带限速/冷却/故障转移的调度器。
  if (config.free) return completeViaFreePool(messages, options);
  return completeOnce(messages, options, config);
}

/** 免费池最多尝试几个端点；每个端点单独限时，整体不超过调用方给的时间。 */
const FREE_MAX_ATTEMPTS = 3;

async function completeViaFreePool(
  messages: ChatMessage[],
  options: CompleteOptions,
): Promise<string> {
  const budget = Math.min(options.timeoutMs ?? 22_000, 22_000);
  const deadline = Date.now() + budget + 2_000;
  let lastError: AiError | null = null;
  for (let attempt = 0; attempt < FREE_MAX_ATTEMPTS; attempt += 1) {
    const remaining = deadline - Date.now();
    if (remaining < 3_000) break;
    const lease = acquireFreeEndpoint();
    // 全都限速/冷却中：直接告诉前端「忙」，由界面降级成本地回复。
    if (!lease) break;
    try {
      const text = await completeOnce(
        messages,
        { ...options, timeoutMs: Math.min(14_000, remaining) },
        {
          apiKey: lease.endpoint.apiKey,
          baseUrl: lease.endpoint.baseUrl,
          model: lease.endpoint.model,
          timeoutMs: Math.min(14_000, remaining),
        },
      );
      lease.ok();
      return text;
    } catch (error) {
      const err =
        error instanceof AiError
          ? error
          : new AiError("AI 服务连接失败，稍后再试", 502);
      lease.fail(err.status);
      lastError = err;
      // 请求参数本身有问题（比如模型不支持该格式），换端点也没意义。
      if (err.status === 400) throw err;
    }
  }
  throw lastError ?? new AiError("AI 有点忙，稍后再试", 503);
}

async function completeOnce(
  messages: ChatMessage[],
  options: CompleteOptions,
  config: ProviderConfig,
): Promise<string> {
  const controller = new AbortController();
  const timeoutMs = options.timeoutMs ?? config.timeoutMs;
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${config.baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        // 免费公共端点（apiKey 为空）无需鉴权头。
        ...(config.apiKey ? { Authorization: `Bearer ${config.apiKey}` } : {}),
      },
      body: JSON.stringify({
        model: config.model,
        messages,
        max_tokens: options.maxTokens ?? 400,
        temperature: options.temperature ?? 0.7,
        ...(options.json ? { response_format: { type: "json_object" } } : {}),
      }),
      signal: controller.signal,
    });
    if (!response.ok) {
      // 不把上游的错误正文透给客户端：可能带密钥/账号信息。
      if (response.status === 401 || response.status === 403) {
        throw new AiError("AI 密钥无效，请检查服务端配置", 502);
      }
      if (response.status === 429) {
        throw new AiError("AI 有点忙，稍后再试", 503);
      }
      throw new AiError("AI 服务暂时不可用", 502);
    }
    const data = (await response.json()) as {
      choices?: Array<{ message?: { content?: unknown } }>;
    };
    const text = data.choices?.[0]?.message?.content;
    if (typeof text !== "string" || !text.trim()) {
      throw new AiError("AI 没有返回内容，稍后再试", 502);
    }
    return text.trim();
  } catch (error) {
    if (error instanceof AiError) throw error;
    if ((error as Error)?.name === "AbortError") {
      throw new AiError("AI 响应超时，稍后再试", 504);
    }
    throw new AiError("AI 服务连接失败，稍后再试", 502);
  } finally {
    clearTimeout(timer);
  }
}

/** 容忍模型偶尔用 ```json 包一层；失败返回 null，由调用方降级。 */
export function parseJsonObject<T>(text: string): T | null {
  const cleaned = text
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/```\s*$/i, "")
    .trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start < 0 || end <= start) {
    try {
      return JSON.parse(cleaned) as T;
    } catch {
      return null;
    }
  }
  try {
    return JSON.parse(cleaned.slice(start, end + 1)) as T;
  } catch {
    return null;
  }
}
