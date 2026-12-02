/**
 * 最小 OpenAI 兼容客户端：只做 chat/completions、非流式。
 * 不引入 SDK，避免多一个依赖；Node 24 自带 fetch。
 */
import process from "node:process";
import { getAiConfig } from "./config.ts";

export type ChatMessage = {
  role: "system" | "user" | "assistant";
  content: string;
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
};

export async function complete(
  messages: ChatMessage[],
  options: CompleteOptions = {},
  provider?: ProviderConfig,
): Promise<string> {
  const config = provider ?? getAiConfig();
  if (!config) throw new AiError("AI 还没有配置密钥", 503);

  const controller = new AbortController();
  const timeoutMs = options.timeoutMs ?? config.timeoutMs;
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${config.baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${config.apiKey}`,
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
