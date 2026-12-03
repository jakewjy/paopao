/**
 * AI 服务商预设 + 接口地址归一化：前端（BYOK 表单）和服务端（保存校验）共用一份。
 *
 * 为什么要有这个文件：AI 自动回复的「用你自己的 API」对普通用户是天书。真实踩到的错法：
 *   - 把「密钥管理页面」当接口地址填：`https://platform.deepseek.com/api_keys`；
 *   - 模型名只写服务商名：`deepseek`（正确是 `deepseek-chat`）；
 *   - 把 Key 粘到接口地址栏、把地址粘到 Key 栏；
 *   - 复制了完整请求地址 `https://api.deepseek.com/v1/chat/completions`；
 *   - 只写了域名 `api.deepseek.com/v1`，没有 `https://`。
 * 这里集中定义「每个服务商的接口地址 / 推荐模型 / 去哪个页面拿 Key」，以及
 * 对这些常见错法的自动纠正。前端据此「自动填好、只让用户粘 Key」，服务端也做同样的
 * 归一化，保证别的客户端 / 旧版本前端粘错时也能存成正确配置。
 */

/** 预设服务商 id（custom 表示用户自己填任意 OpenAI 兼容接口）。 */
export type AiProviderId = "zhipu" | "deepseek" | "openai" | "kimi" | "custom";

export type AiProviderPreset = {
  id: Exclude<AiProviderId, "custom">;
  label: string;
  /** OpenAI 兼容接口的 baseURL，不含结尾的 /chat/completions。 */
  baseUrl: string;
  /** 推荐模型，第一个是默认值。 */
  models: readonly string[];
  /** 去哪复制 API Key。注意这是「密钥页面」，不是接口地址。 */
  keyUrl: string;
};

/** 预设列表；顺序就是表单里服务商按钮的顺序。 */
export const AI_PROVIDER_PRESETS: readonly AiProviderPreset[] = [
  {
    id: "zhipu",
    label: "智谱 GLM（免费）",
    baseUrl: "https://open.bigmodel.cn/api/paas/v4",
    models: ["glm-4-flash", "glm-4.7-flash", "glm-4-plus"],
    keyUrl: "https://open.bigmodel.cn/usercenter/apikey",
  },
  {
    id: "deepseek",
    label: "DeepSeek",
    baseUrl: "https://api.deepseek.com/v1",
    models: ["deepseek-chat", "deepseek-reasoner"],
    keyUrl: "https://platform.deepseek.com/api_keys",
  },
  {
    id: "openai",
    label: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    models: ["gpt-4o-mini", "gpt-4o", "gpt-4.1-mini", "gpt-4.1"],
    keyUrl: "https://platform.openai.com/api-keys",
  },
  {
    id: "kimi",
    label: "Kimi",
    baseUrl: "https://api.moonshot.cn/v1",
    models: ["moonshot-v1-8k", "moonshot-v1-32k", "moonshot-v1-128k", "kimi-latest"],
    keyUrl: "https://platform.moonshot.cn/console/api-keys",
  },
];

/** 没保存过配置时默认选中的服务商。 */
export const DEFAULT_AI_PROVIDER_ID: Exclude<AiProviderId, "custom"> = "zhipu";

/**
 * 服务商视觉模型映射：发照片提问时自动从「文本模型」切到「能看图的模型」。
 * 空字符串表示该服务商没有推荐的免费/默认视觉模型（deepseek / kimi 纯文本）。
 */
const VISION_MODELS: Partial<Record<Exclude<AiProviderId, "custom">, string>> = {
  zhipu: "glm-4v-flash",
  openai: "gpt-4o-mini",
  deepseek: "",
  kimi: "",
};

/**
 * 根据接口地址反推该服务商有没有可用的视觉模型；没有就返回 null，
 * 调用方据此给出「当前接入的模型看不了图」的提示。
 */
export function visionModelForBaseUrl(baseUrl: string): string | null {
  const provider = findProviderForBaseUrl(baseUrl);
  if (!provider) return null;
  return VISION_MODELS[provider] || null;
}

export function findAiProviderPreset(id: string): AiProviderPreset | null {
  return AI_PROVIDER_PRESETS.find((item) => item.id === id) ?? null;
}

/** 某个预设的默认模型（列表第一个）。 */
export function defaultModelFor(provider: AiProviderPreset): string {
  return provider.models[0] ?? "";
}

/**
 * 已知的「密钥管理控制台」域名：用户很容易把浏览器地址栏里这个页面当成接口地址。
 * 命中后直接换成该服务商的真实接口地址 —— 这正是截图里那种错法。
 */
const KEY_PAGE_HOSTS: Record<string, Exclude<AiProviderId, "custom">> = {
  "platform.deepseek.com": "deepseek",
  "platform.openai.com": "openai",
  "platform.moonshot.cn": "kimi",
  "console.moonshot.cn": "kimi",
};

/** 已知的「接口」域名：只写了域名 / 少了 /v1 时补成标准 baseURL。 */
const API_HOSTS: Record<string, Exclude<AiProviderId, "custom">> = {
  "open.bigmodel.cn": "zhipu",
  "api.deepseek.com": "deepseek",
  "api.openai.com": "openai",
  "api.moonshot.cn": "kimi",
};

export type BaseUrlFixName =
  | "trim"
  | "scheme"
  | "slash"
  | "chat_completions"
  | "key_page"
  | "provider_base";

export type BaseUrlNormalization = {
  /** 归一化后的接口地址；空字符串表示用户没填。 */
  baseUrl: string;
  /** 自动改了哪些地方，前端据此显示一句「已自动改好」。 */
  fixes: BaseUrlFixName[];
  /** 归一化后能识别出的服务商（用于自动选中对应预设）。 */
  provider: Exclude<AiProviderId, "custom"> | null;
};

/**
 * 把用户粘进来的地址归一化成 OpenAI 兼容 baseURL：
 *  - 去首尾空格；
 *  - 缺协议时补 `https://`；
 *  - 去掉结尾 `/chat/completions`（用户复制了完整请求地址）；
 *  - 去掉结尾多余 `/`；
 *  - 密钥管理页面 → 换成该服务商真实接口地址；
 *  - 只写了接口域名 / 少了 `/v1` → 补成预设 baseURL。
 */
export function normalizeBaseUrl(raw: string): BaseUrlNormalization {
  const original = String(raw ?? "");
  const fixes: BaseUrlFixName[] = [];
  let value = original.trim();
  if (value && value !== original) fixes.push("trim");
  if (!value) return { baseUrl: "", fixes, provider: null };

  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) {
    value = `https://${value.replace(/^\/+/, "")}`;
    fixes.push("scheme");
  }

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    // 实在不像 URL 就原样返回，交给服务端报错；前端只负责别把用户的输入吃掉。
    return { baseUrl: value, fixes, provider: null };
  }

  if (/\/chat\/completions\/?$/i.test(url.pathname)) {
    url.pathname = url.pathname.replace(/\/chat\/completions\/?$/i, "");
    fixes.push("chat_completions");
  }
  while (url.pathname.length > 1 && url.pathname.endsWith("/")) {
    url.pathname = url.pathname.slice(0, -1);
    fixes.push("slash");
  }

  let provider: BaseUrlNormalization["provider"] = null;
  const host = url.hostname.toLowerCase();
  // 用户明确写了 http:// 时保持原样，让服务端的「必须 https」校验去拒绝它 ——
  // 不能因为自动纠错把 http 悄悄升级成 https，那等于绕过了安全提示。
  // 带查询串 / hash 的地址也不能被「纠正」成干净地址，否则服务端的参数校验被绕过。
  if (url.protocol !== "https:" || url.search || url.hash || url.username || url.password) {
    return { baseUrl: url.toString().replace(/\/+$/, ""), fixes, provider: null };
  }
  const keyPageProvider = KEY_PAGE_HOSTS[host];
  if (keyPageProvider) {
    const preset = findAiProviderPreset(keyPageProvider);
    if (preset && url.toString().replace(/\/+$/, "") !== preset.baseUrl) {
      url = new URL(preset.baseUrl);
      fixes.push("key_page");
      provider = preset.id;
    }
  } else {
    const apiProvider = API_HOSTS[host];
    // 只写了域名、或只写到 /v1（URL 解析后根路径是 "/"）时补成预设地址。
    const barePath = url.pathname === "" || url.pathname === "/" || url.pathname === "/v1";
    if (apiProvider && barePath) {
      const preset = findAiProviderPreset(apiProvider);
      if (preset) {
        provider = preset.id;
        const presetUrl = new URL(preset.baseUrl);
        if (presetUrl.toString().replace(/\/+$/, "") !== url.toString().replace(/\/+$/, "")) {
          url = presetUrl;
          fixes.push("provider_base");
        }
      }
    }
  }

  const baseUrl = url.toString().replace(/\/+$/, "");
  return { baseUrl, fixes, provider };
}

/** 从已保存的接口地址反推服务商：能匹配预设就选中对应按钮，否则是「自定义」。 */
export function findProviderForBaseUrl(raw: string): Exclude<AiProviderId, "custom"> | null {
  const normalized = normalizeBaseUrl(raw);
  if (normalized.provider) return normalized.provider;
  if (!normalized.baseUrl) return null;
  let host = "";
  try {
    host = new URL(normalized.baseUrl).hostname.toLowerCase();
  } catch {
    return null;
  }
  for (const preset of AI_PROVIDER_PRESETS) {
    try {
      if (host === new URL(preset.baseUrl).hostname.toLowerCase()) return preset.id;
    } catch {
      // 预设地址写错了才会走到这里，跳过即可。
    }
  }
  return null;
}

/** 「接口地址」栏里看起来像 Key（用户粘错了栏）。 */
export function looksLikeApiKey(raw: string): boolean {
  const value = String(raw ?? "").trim();
  if (!value || /\s/.test(value)) return false;
  if (looksLikeUrl(value)) return false;
  if (/^(?:sk|ak|pk|key)[-_]/i.test(value)) return value.length >= 16;
  // 没有域名 / 路径特征的长串：模型名一般很短，这么长的更可能是 Key。
  return value.length >= 24 && /^[A-Za-z0-9._+/=-]+$/.test(value);
}

/** 「Key」栏里看起来像地址（用户粘错了栏）。 */
export function looksLikeUrl(raw: string): boolean {
  const value = String(raw ?? "").trim();
  if (!value) return false;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) return true;
  if (value.startsWith("//")) return true;
  return /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}(?::\d+)?(?:[/?#]|$)/i.test(
    value,
  );
}

/**
 * 地址归一化后给用户的一句人话提示；没做任何修正时返回 null。
 * 前端把这句话显示在表单里，让「自动填好」是可见的，而不是悄悄改。
 */
export function describeBaseUrlFix(normalization: BaseUrlNormalization): string | null {
  const { fixes, provider } = normalization;
  if (!fixes.length) return null;
  if (fixes.includes("key_page")) {
    const label = provider ? findAiProviderPreset(provider)?.label ?? provider : "服务商";
    return `刚才那个是「${label}」的密钥页面，不是接口地址；已自动换成接口地址，你只要把 Key 粘到下面。`;
  }
  if (fixes.includes("provider_base")) {
    return `已补全成标准接口地址 ${normalization.baseUrl}`;
  }
  if (fixes.includes("chat_completions")) {
    return "接口地址不需要带 /chat/completions，已自动去掉";
  }
  if (fixes.includes("scheme")) {
    return "已自动补上 https://";
  }
  if (fixes.length) return null; // 只去了空格或结尾斜杠，不用打扰用户
  return null;
}
