/**
 * 本地小模型（浏览器直连）的浏览器端能力。
 *
 * 背景（AI_USER_ASSISTANT_SPEC.md §6.6）：服务端在公网 VPS，永远够不到用户电脑上的
 * `http://127.0.0.1:11434`。所以本地推理必须由**用户浏览器**直接 fetch 本机跑的
 * OpenAI 兼容服务（Ollama / LM Studio / llama.cpp / vLLM …）；服务端只负责派发提示词、
 * 收回复、落消息、扣额度。
 *
 * 这里集中三件事：
 *  1. localStorage 读写：接口地址 / 模型名 / 可选 Key **只存本机**，绝不上传服务端；
 *     配置带 `userId`，同一个浏览器换账号时不能把上一个账号的本地模型配置自动挂过去。
 *  2. 检测连接：`GET {base}/models`，把 CORS / 超时 / 端口错误翻译成人话。
 *  3. 本地推理：`POST {base}/chat/completions`，把 OpenAI 兼容响应转成一段文本。
 */
import {
  AI_USER_LOCAL_STORAGE_KEY,
  type AiUserLocalModel,
} from "../../shared/aiUser.ts";

export type AiLocalModelConfig = {
  /** OpenAI 兼容 baseURL，例如 http://127.0.0.1:11434/v1。 */
  baseUrl: string;
  /** 本地模型名，例如 qwen2.5:3b / local-model。 */
  model: string;
  /** 可选：少数本地服务要求鉴权；只存在本机。 */
  apiKey?: string;
  /** 写入配置时的登录用户 id；换账号不自动沿用。 */
  userId: string;
};

export type AiLocalChatMessage = {
  role: "system" | "user" | "assistant";
  content: string;
};

export type AiLocalPresetId = "ollama" | "lmstudio" | "llamacpp";

export type AiLocalPreset = {
  id: AiLocalPresetId;
  label: string;
  baseUrl: string;
  model: string;
  hint: string;
};

/**
 * 三个常见本地服务预设：地址和默认模型都来自 §6.6.3 的固定值。
 * 普通用户点一下预设就能把地址 / 模型填好，只需要确认模型名和自己本地的一致。
 */
export const AI_LOCAL_MODEL_PRESETS: readonly AiLocalPreset[] = [
  {
    id: "ollama",
    label: "Ollama",
    baseUrl: "http://127.0.0.1:11434/v1",
    model: "qwen2.5:3b",
    hint: "模型名以 `ollama list` 输出为准",
  },
  {
    id: "lmstudio",
    label: "LM Studio",
    baseUrl: "http://127.0.0.1:1234/v1",
    model: "local-model",
    hint: "LM Studio 里加载的模型 id",
  },
  {
    id: "llamacpp",
    label: "llama.cpp",
    baseUrl: "http://127.0.0.1:8080/v1",
    model: "local-model",
    hint: "llama-server 启动时的模型",
  },
];

export function findAiLocalPreset(id: string): AiLocalPreset | null {
  return AI_LOCAL_MODEL_PRESETS.find((preset) => preset.id === id) ?? null;
}

/** 从已保存的接口地址反推预设，打开弹窗时回显对应高亮。 */
export function findAiLocalPresetForBaseUrl(
  baseUrl: string,
): AiLocalPreset | null {
  const normalized = normalizeLocalBaseUrl(baseUrl);
  if (!normalized) return null;
  return (
    AI_LOCAL_MODEL_PRESETS.find(
      (preset) => normalizeLocalBaseUrl(preset.baseUrl) === normalized,
    ) ?? null
  );
}

/**
 * 本地服务地址归一化：
 *  - 去空格 / 去结尾 `/`；
 *  - 去掉误粘的 `/chat/completions`；
 *  - 没写协议时补 `http://`（本地服务基本都是 http，不能像公网地址那样补 https）。
 * 不做域名白名单 / https 限制：允许 127.0.0.1、局域网 IP、其它端口。
 */
export function normalizeLocalBaseUrl(raw: string): string {
  let value = String(raw ?? "").trim().replace(/\s+/g, "");
  if (!value) return "";
  value = value.replace(/\/chat\/completions\/?$/i, "");
  while (value.endsWith("/")) value = value.slice(0, -1);
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) {
    value = `http://${value.replace(/^\/+/, "")}`;
  }
  return value;
}

/** 当前账号在本机的本地模型配置；没配置 / 数据损坏 / 属于别的账号时返回 null。 */
export function readAiLocalModelConfig(
  userId?: string | null,
): AiLocalModelConfig | null {
  try {
    const raw = window.localStorage.getItem(AI_USER_LOCAL_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<AiLocalModelConfig> | null;
    if (!parsed || typeof parsed !== "object") return null;
    const baseUrl = normalizeLocalBaseUrl(
      typeof parsed.baseUrl === "string" ? parsed.baseUrl : "",
    );
    const model = typeof parsed.model === "string" ? parsed.model.trim() : "";
    const owner = typeof parsed.userId === "string" ? parsed.userId : "";
    if (!baseUrl || !model || !owner) return null;
    // 传了当前用户 id 时只认这个账号的配置（换账号不能自动沿用别人的本地模型）。
    if (userId && owner !== userId) return null;
    const apiKey =
      typeof parsed.apiKey === "string" && parsed.apiKey.trim()
        ? parsed.apiKey.trim()
        : undefined;
    return { baseUrl, model, apiKey, userId: owner };
  } catch {
    return null;
  }
}

/** 写入本机配置（只写 localStorage，不上传服务端）。 */
export function saveAiLocalModelConfig(input: {
  baseUrl: string;
  model: string;
  apiKey?: string;
  userId: string;
}): AiLocalModelConfig | null {
  const baseUrl = normalizeLocalBaseUrl(input.baseUrl);
  const model = String(input.model ?? "").trim();
  const userId = String(input.userId ?? "").trim();
  if (!baseUrl || !model || !userId) return null;
  const config: AiLocalModelConfig = {
    baseUrl,
    model,
    userId,
    ...(input.apiKey?.trim() ? { apiKey: input.apiKey.trim() } : {}),
  };
  try {
    window.localStorage.setItem(
      AI_USER_LOCAL_STORAGE_KEY,
      JSON.stringify(config),
    );
  } catch {
    // 隐私模式写不进去：配置仍然可以在这次页面里用，只是刷新后消失。
  }
  return config;
}

/** 停用本地模式时清掉本机地址 / Key（服务端只保留 enabled=false 与模型名）。 */
export function clearAiLocalModelConfig(): void {
  try {
    window.localStorage.removeItem(AI_USER_LOCAL_STORAGE_KEY);
  } catch {
    // 读不到 / 写不了都不影响停用本身。
  }
}

/** 给弹窗「本地 Tab」回显用：服务端登记的启用状态。 */
export function describeAiLocalMode(
  local: AiUserLocalModel | null | undefined,
): string {
  if (local?.enabled) return local.model ? `本地模型：${local.model}` : "本地模型已启用";
  return "尚未启用本地模式";
}

function localAuthHeaders(apiKey?: string): Record<string, string> {
  return apiKey ? { Authorization: `Bearer ${apiKey}` } : {};
}

function isAbortError(error: unknown): boolean {
  return (
    (error instanceof DOMException && error.name === "AbortError") ||
    (error instanceof Error && error.name === "AbortError")
  );
}

/** 浏览器连不上本地服务时的统一兜底文案：既可能是 CORS，也可能是服务没启动。 */
const LOCAL_FETCH_ERROR =
  "浏览器连不上本地服务：可能是服务没启动 / 地址端口不对，或者被 CORS 拦住了（按下面的提示给本地服务开跨域）。";

export type AiLocalDetectResult =
  | { ok: true; endpoint: string; models: string[] }
  | { ok: false; error: string; cors: boolean };

/**
 * 检测本地服务：浏览器 `GET {base}/models`。
 * 返回可用模型列表（OpenAI 兼容 `{ data: [{ id }] }`，也兼容 Ollama 原生 `{ models: [{ name }] }`）。
 */
export async function detectLocalModels(
  input: { baseUrl: string; apiKey?: string },
  timeoutMs = 6000,
): Promise<AiLocalDetectResult> {
  const baseUrl = normalizeLocalBaseUrl(input.baseUrl);
  if (!baseUrl) return { ok: false, error: "先填本地服务的接口地址", cors: false };
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), Math.max(2000, timeoutMs));
  try {
    const response = await fetch(`${baseUrl}/models`, {
      method: "GET",
      headers: { Accept: "application/json", ...localAuthHeaders(input.apiKey) },
      signal: controller.signal,
    });
    if (!response.ok) {
      return {
        ok: false,
        cors: false,
        error: `本地服务返回 HTTP ${response.status}：检查接口地址是否以 /v1 结尾、端口是否正确`,
      };
    }
    const data = (await response.json().catch(() => null)) as
      | {
          data?: Array<{ id?: unknown }>;
          models?: Array<{ id?: unknown; name?: unknown; model?: unknown }>;
        }
      | null;
    const models: string[] = [];
    for (const item of data?.data ?? []) {
      if (typeof item?.id === "string" && item.id) models.push(item.id);
    }
    for (const item of data?.models ?? []) {
      const name =
        typeof item?.name === "string"
          ? item.name
          : typeof item?.model === "string"
            ? item.model
            : typeof item?.id === "string"
              ? item.id
              : "";
      if (name) models.push(name);
    }
    const unique = Array.from(new Set(models));
    return { ok: true, endpoint: baseUrl, models: unique };
  } catch (error) {
    if (isAbortError(error)) {
      return {
        ok: false,
        cors: true,
        error: "检测超时：本地服务没响应，确认它已经启动、地址端口正确，并已允许跨域（CORS）。",
      };
    }
    return { ok: false, cors: true, error: LOCAL_FETCH_ERROR };
  } finally {
    window.clearTimeout(timer);
  }
}

export type AiLocalChatResult =
  | { ok: true; text: string }
  | { ok: false; error: string };

type RunLocalChatOptions = {
  maxTokens?: number;
  temperature?: number;
  timeoutMs?: number;
};

/**
 * 浏览器直连本地模型跑一次闲聊：`POST {base}/chat/completions`。
 * 不要把地址 / Key 发给服务端；这里只返回文本给调用方（App 再 POST local-reply）。
 */
export async function runLocalChat(
  config: Pick<AiLocalModelConfig, "baseUrl" | "model" | "apiKey">,
  messages: AiLocalChatMessage[],
  options: RunLocalChatOptions = {},
): Promise<AiLocalChatResult> {
  const baseUrl = normalizeLocalBaseUrl(config.baseUrl);
  const model = String(config.model ?? "").trim();
  if (!baseUrl || !model) return { ok: false, error: "no-local-config" };
  // 比服务端超时略早失败：留出 POST local-reply 的时间，否则服务端先超时回复就浪费了。
  const timeoutMs = Math.max(
    3000,
    Math.min((options.timeoutMs ?? 25000) - 800, 55000),
  );
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        ...localAuthHeaders(config.apiKey),
      },
      body: JSON.stringify({
        model,
        messages: messages.map((message) => ({
          role: message.role,
          content: message.content,
        })),
        temperature: options.temperature ?? 0.8,
        max_tokens: options.maxTokens ?? 300,
        stream: false,
      }),
      signal: controller.signal,
    });
    if (!response.ok) {
      return {
        ok: false,
        error: `本地模型返回 HTTP ${response.status}`,
      };
    }
    const data = (await response.json().catch(() => null)) as
      | {
          choices?: Array<{
            message?: { content?: unknown };
            text?: unknown;
          }>;
        }
      | null;
    const choice = data?.choices?.[0];
    const raw =
      typeof choice?.message?.content === "string"
        ? choice.message.content
        : typeof choice?.text === "string"
          ? choice.text
          : "";
    const text = raw.trim().slice(0, 4000);
    if (!text) return { ok: false, error: "本地模型返回了空内容" };
    return { ok: true, text };
  } catch (error) {
    if (isAbortError(error)) {
      return {
        ok: false,
        error: `本地模型超时（${Math.round(timeoutMs / 1000)} 秒没有响应）`,
      };
    }
    return { ok: false, error: LOCAL_FETCH_ERROR };
  } finally {
    window.clearTimeout(timer);
  }
}
