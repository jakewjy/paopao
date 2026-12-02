/**
 * AI 助手「接入自己的 API」（BYOK）表单的纯逻辑。
 *
 * 为什么单独抽一个文件：AI 助手弹窗和「AI 自动回复 → 我的 API」是两套入口、
 * 同一份服务端配置（`ai_user_config`）。这里只放**不依赖 React**的纯函数：
 * 打开弹窗时的回显值、粘贴自动纠错、保存前归一化、当前来源文案。
 * 这样新弹窗（AiUserApiModal）只负责渲染和请求，不重复实现一遍纠错规则。
 *
 * 规则来源：shared/aiProviders.ts（前后端共用）+ AI_USER_ASSISTANT_SPEC.md §6.5。
 */
import {
  DEFAULT_AI_PROVIDER_ID,
  describeBaseUrlFix,
  findAiProviderPreset,
  findProviderForBaseUrl,
  looksLikeApiKey,
  looksLikeUrl,
  normalizeBaseUrl,
  type AiProviderId,
} from "../../shared/aiProviders.ts";
import type { AiUserConfigPublic } from "./ai.ts";

/** 「自定义」不是真实服务商：选它才允许手填接口地址和模型名。 */
export const CUSTOM_AI_PROVIDER = "custom" as const;

export type AiByokProviderChoice = AiProviderId;

export type AiByokFormValues = {
  provider: AiByokProviderChoice;
  baseUrl: string;
  model: string;
};

/** 选服务商后自动填好的两组值：普通用户只需要粘 Key，地址和模型不用懂。 */
export function aiByokPresetFields(id: Exclude<AiProviderId, "custom">): {
  baseUrl: string;
  model: string;
} {
  const preset =
    findAiProviderPreset(id) ?? findAiProviderPreset(DEFAULT_AI_PROVIDER_ID)!;
  return { baseUrl: preset.baseUrl, model: preset.models[0] ?? "" };
}

/**
 * 弹窗打开时的回显值：
 * - 已经保存过：用服务端值，并按接口地址反推服务商（认不出就是「自定义」）；
 * - 从没保存过：自动选中推荐服务商并把接口地址 / 模型填好。
 */
export function aiByokFormValues(
  own: AiUserConfigPublic | null | undefined,
): AiByokFormValues {
  const saved = own?.configured && own.baseUrl ? own : null;
  if (saved) {
    return {
      provider: findProviderForBaseUrl(saved.baseUrl ?? "") ?? CUSTOM_AI_PROVIDER,
      baseUrl: saved.baseUrl ?? "",
      model: saved.model ?? "",
    };
  }
  return {
    provider: DEFAULT_AI_PROVIDER_ID,
    ...aiByokPresetFields(DEFAULT_AI_PROVIDER_ID),
  };
}

/**
 * 保存 / 测试前的归一化：补协议、去掉 /chat/completions 等；返回 null 表示
 * 地址或模型还空着（由界面提示「先选一个服务商」）。
 */
export function resolveAiByokEndpoint(
  baseUrl: string,
  model: string,
): { baseUrl: string; model: string } | null {
  const normalized = normalizeBaseUrl(baseUrl);
  const nextBaseUrl = normalized.baseUrl || String(baseUrl ?? "").trim();
  const nextModel = String(model ?? "").trim();
  if (!nextBaseUrl || !nextModel) return null;
  return { baseUrl: nextBaseUrl, model: nextModel };
}

export type AiByokAbsorbResult =
  | { kind: "none" }
  /** 内容其实是接口地址：填回接口地址栏；provider 非空时顺带选中服务商。 */
  | {
      kind: "base-url";
      baseUrl: string;
      provider: Exclude<AiProviderId, "custom"> | null;
      note: string;
    }
  /** 内容其实是 Key：挪到 Key 栏。 */
  | { kind: "api-key"; apiKey: string; note: string };

/**
 * 「接口地址」输入框收到粘贴 / 失焦时调用：
 *  - 粘进来的是 Key → 挪到 Key 栏；
 *  - 粘进来的是密钥管理页面 → 自动换成该服务商的真实接口地址；
 *  - 缺协议 / 带 /chat/completions / 只写域名 → 自动整理并提示。
 */
export function absorbAiByokBaseUrl(raw: string): AiByokAbsorbResult {
  const value = String(raw ?? "").trim();
  if (!value) return { kind: "none" };
  if (looksLikeApiKey(value)) {
    return {
      kind: "api-key",
      apiKey: value,
      note: "这看起来是 API Key，已自动放进下面的「API Key」一栏；接口地址选上面的服务商会自动填好。",
    };
  }
  const normalized = normalizeBaseUrl(value);
  const note = describeBaseUrlFix(normalized);
  if (normalized.provider && normalized.fixes.includes("key_page")) {
    // 最常见错法：把「密钥管理页面」当成接口地址。直接换成真实接口地址。
    return {
      kind: "base-url",
      baseUrl: normalized.baseUrl,
      provider: normalized.provider,
      note:
        note ??
        "这是密钥页面，不是接口地址；已自动换成接口地址，Key 在下面粘。",
    };
  }
  if (normalized.baseUrl && normalized.baseUrl !== value) {
    return {
      kind: "base-url",
      baseUrl: normalized.baseUrl,
      provider: normalized.provider,
      note: note ?? "已自动整理成标准接口地址",
    };
  }
  return { kind: "none" };
}

/**
 * 「API Key」输入框收到内容时调用：如果粘进来的是接口地址，挪回接口地址栏，
 * 并尽量选中对应服务商；普通 Key 返回 none，由组件自己收下。
 */
export function absorbAiByokApiKey(raw: string): AiByokAbsorbResult {
  const value = String(raw ?? "").trim();
  if (!value || !looksLikeUrl(value)) return { kind: "none" };
  const normalized = normalizeBaseUrl(value);
  return {
    kind: "base-url",
    baseUrl: normalized.baseUrl || value,
    provider: normalized.provider,
    note: "刚才那个是接口地址，已放到「接口地址」一栏；Key 是 sk- 开头的那一串。",
  };
}

/** 弹窗顶部「当前来源」的固定文案（§6.5.2）。 */
export function describeAiByokCurrent(
  own: AiUserConfigPublic | null | undefined,
): string {
  if (!own?.configured) return "当前使用：平台默认额度";
  const model = own.model || "未命名模型";
  const hint = own.keyHint ? ` · Key 尾号 ${own.keyHint}` : "";
  return `当前使用：你自己的 API（${model}${hint}）`;
}

/** Key 输入框的 placeholder：已保存时显示尾号并说明留空沿用旧 Key。 */
export function aiByokKeyPlaceholder(
  own: AiUserConfigPublic | null | undefined,
): string {
  if (!own?.configured) return "粘贴服务商给你的 API Key";
  return own.keyHint
    ? `已保存（尾号 ${own.keyHint}），留空沿用旧 Key`
    : "已保存，留空沿用旧 Key";
}

/** 服务商按钮里展示的说明（去哪拿 Key），给没有预设的「自定义」用兜底文案。 */
export function aiByokKeyHintLine(provider: AiProviderId | null): string | null {
  if (!provider) return null;
  const preset = findAiProviderPreset(provider);
  if (!preset) return null;
  return `去 ${preset.label} 复制 Key`;
}
