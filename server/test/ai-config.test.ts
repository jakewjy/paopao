import assert from "node:assert/strict";
import test from "node:test";
import {
  AI_PROVIDER_PRESETS,
  DEFAULT_AI_PROVIDER_ID,
  defaultModelFor,
  describeBaseUrlFix,
  findAiProviderPreset,
  findProviderForBaseUrl,
  looksLikeApiKey,
  looksLikeUrl,
  normalizeBaseUrl,
} from "../../shared/aiProviders.ts";
import { validateApiKey, validateEndpoint } from "../src/ai/userConfig.ts";

/**
 * BYOK 表单「自动填好 / 自动纠错」的契约测试。
 *
 * 用户不会填接口地址和模型名是真实问题（见 AI_ASSISTANT_SPEC.md「用户自带 API」）：
 * 最常见的错法是把密钥管理页面（platform.deepseek.com/api_keys）当接口地址、
 * 模型名只写 deepseek、把 Key 和地址粘反。归一化逻辑前后端共用，这里锁住行为，
 * 也保证服务端别把 http / 内网地址「自动纠正」成合法配置（SSRF 防护不能被绕过）。
 */

test("服务商预设：默认智谱（免费），每个预设都有地址 / 模型 / 拿 Key 的页面", () => {
  assert.equal(DEFAULT_AI_PROVIDER_ID, "zhipu");
  assert.equal(AI_PROVIDER_PRESETS.length, 4);
  for (const preset of AI_PROVIDER_PRESETS) {
    assert.match(preset.baseUrl, /^https:\/\//, `${preset.id} 的接口地址必须是 https`);
    assert.ok(preset.models.length > 0, `${preset.id} 至少要有一个推荐模型`);
    assert.match(preset.keyUrl, /^https:\/\//, `${preset.id} 的拿 Key 页面必须是 https`);
    // 拿 Key 的页面和接口地址不是同一个 URL —— 这正是用户最容易搞混的地方。
    // （智谱两者同域名、只是路径不同，所以这里比 URL 而不是域名。）
    assert.notEqual(preset.keyUrl, preset.baseUrl);
    assert.equal(findAiProviderPreset(preset.id)?.id, preset.id);
  }
  assert.equal(findAiProviderPreset("custom"), null);
  assert.equal(defaultModelFor(findAiProviderPreset("deepseek")!), "deepseek-chat");
});

test("接口地址归一化：空值 / 空格 / 缺协议", () => {
  assert.deepEqual(normalizeBaseUrl(""), { baseUrl: "", fixes: [], provider: null });
  assert.deepEqual(normalizeBaseUrl("   "), { baseUrl: "", fixes: [], provider: null });

  const trimmed = normalizeBaseUrl("  https://api.openai.com/v1  ");
  assert.equal(trimmed.baseUrl, "https://api.openai.com/v1");
  assert.deepEqual(trimmed.fixes, ["trim"]);

  const noScheme = normalizeBaseUrl("api.deepseek.com/v1");
  assert.equal(noScheme.baseUrl, "https://api.deepseek.com/v1");
  assert.ok(noScheme.fixes.includes("scheme"));
  assert.equal(noScheme.provider, "deepseek");
});

test("接口地址归一化：把「密钥页面」换成真正的接口地址", () => {
  const deepseek = normalizeBaseUrl("https://platform.deepseek.com/api_keys");
  assert.equal(deepseek.baseUrl, "https://api.deepseek.com/v1");
  assert.ok(deepseek.fixes.includes("key_page"));
  assert.equal(deepseek.provider, "deepseek");
  assert.match(describeBaseUrlFix(deepseek) ?? "", /密钥页面/);

  assert.equal(
    normalizeBaseUrl("https://platform.openai.com/api-keys").baseUrl,
    "https://api.openai.com/v1",
  );
  assert.equal(
    normalizeBaseUrl("https://platform.moonshot.cn/console/api-keys").baseUrl,
    "https://api.moonshot.cn/v1",
  );
  // 只写了密钥页面域名（没有路径、没有协议）也要能纠正。
  assert.equal(normalizeBaseUrl("platform.deepseek.com").baseUrl, "https://api.deepseek.com/v1");
});

test("接口地址归一化：去掉 /chat/completions、结尾斜杠，补 /v1", () => {
  assert.equal(
    normalizeBaseUrl("https://api.openai.com/v1/chat/completions").baseUrl,
    "https://api.openai.com/v1",
  );
  assert.equal(
    normalizeBaseUrl("https://api.deepseek.com/v1/").baseUrl,
    "https://api.deepseek.com/v1",
  );
  assert.equal(
    normalizeBaseUrl("https://api.deepseek.com").baseUrl,
    "https://api.deepseek.com/v1",
  );
  assert.equal(
    normalizeBaseUrl("https://api.moonshot.cn/v1/chat/completions/").baseUrl,
    "https://api.moonshot.cn/v1",
  );
});

test("接口地址归一化：自定义代理地址原样保留，不瞎改", () => {
  for (const url of [
    "https://my-proxy.example.com/v1",
    "https://ai.example.cn/api/openai/v1",
    "https://example.com/v2/chat",
  ]) {
    const result = normalizeBaseUrl(url);
    assert.equal(result.baseUrl, url);
    assert.deepEqual(result.fixes, []);
    assert.equal(result.provider, null);
  }
});

test("接口地址归一化：http 不能被悄悄升级成 https（安全校验留给服务端）", () => {
  const insecure = normalizeBaseUrl("http://api.deepseek.com/v1");
  assert.equal(insecure.baseUrl, "http://api.deepseek.com/v1");
  assert.equal(insecure.provider, null);

  const insecureKeyPage = normalizeBaseUrl("http://platform.deepseek.com/api_keys");
  assert.match(insecureKeyPage.baseUrl, /^http:\/\/platform\.deepseek\.com/);
  assert.ok(!insecureKeyPage.fixes.includes("key_page"));
});

test("从已保存的地址反推服务商：匹配预设或回落自定义", () => {
  assert.equal(findProviderForBaseUrl("https://api.deepseek.com/v1"), "deepseek");
  assert.equal(findProviderForBaseUrl("https://api.deepseek.com"), "deepseek");
  assert.equal(findProviderForBaseUrl("https://api.openai.com/v1"), "openai");
  assert.equal(findProviderForBaseUrl("https://api.moonshot.cn/v1"), "kimi");
  assert.equal(findProviderForBaseUrl("https://my-proxy.example.com/v1"), null);
  assert.equal(findProviderForBaseUrl(""), null);
});

test("粘错栏识别：Key / 网址", () => {
  assert.equal(looksLikeApiKey("sk-0123456789abcdef0123456789abcdef"), true);
  assert.equal(looksLikeApiKey("sk-proj-abcdefghijklmnopqrstuvwxyz0123456789"), true);
  assert.equal(looksLikeApiKey("deepseek-chat"), false);
  assert.equal(looksLikeApiKey("https://api.deepseek.com/v1"), false);
  assert.equal(looksLikeApiKey(""), false);
  assert.equal(looksLikeApiKey("abcdefghijklmnopqrstuvwxyz012345"), true);

  assert.equal(looksLikeUrl("https://api.deepseek.com/v1"), true);
  assert.equal(looksLikeUrl("api.deepseek.com/v1"), true);
  assert.equal(looksLikeUrl("platform.deepseek.com/api_keys"), true);
  assert.equal(looksLikeUrl("sk-0123456789abcdef0123456789abcdef"), false);
  assert.equal(looksLikeUrl("deepseek-chat"), false);
});

test("服务端校验：模型名只写服务商名时给具体建议", async () => {
  for (const [model, expected] of [
    ["deepseek", "deepseek-chat"],
    ["openai", "gpt-4o-mini"],
    ["kimi", "moonshot-v1-8k"],
  ] as const) {
    await assert.rejects(
      () => validateEndpoint("https://api.example.com/v1", model),
      (error: any) => {
        assert.equal(error.status, 400);
        assert.match(error.message, /模型名要写具体模型/);
        assert.match(error.message, new RegExp(expected.replace(/[.-]/g, "\\$&")));
        return true;
      },
    );
  }
});

test("服务端校验：非 https / 内网 / 非法参数在联网校验之前就拒绝", async () => {
  const cases: Array<[string, string, RegExp]> = [
    ["", "deepseek-chat", /请填写 API 地址/],
    ["http://api.deepseek.com/v1", "deepseek-chat", /必须是 https/],
    ["https://localhost/v1", "deepseek-chat", /内网地址/],
    ["https://127.0.0.1/v1", "deepseek-chat", /内网地址/],
    ["https://169.254.169.254/latest", "deepseek-chat", /内网地址/],
    ["https://api.deepseek.com/v1?token=1", "deepseek-chat", /不要带查询参数/],
    ["https://api.deepseek.com/v1#x", "deepseek-chat", /不要带查询参数/],
    ["https://user:pass@api.deepseek.com/v1", "deepseek-chat", /用户名密码/],
    ["not a url", "deepseek-chat", /API 地址格式不对|域名解析失败/],
    ["https://api.deepseek.com/v1", "模型名 with space", /模型名不合法/],
    ["https://api.deepseek.com/v1", "", /模型名不合法/],
  ];
  for (const [baseUrl, model, pattern] of cases) {
    await assert.rejects(
      () => validateEndpoint(baseUrl, model),
      (error: any) => {
        assert.equal(error.status, 400);
        assert.match(error.message, pattern);
        return true;
      },
      `应该拒绝：${baseUrl} / ${model}`,
    );
  }
});

test("服务端校验：API Key 的基本约束", () => {
  assert.equal(validateApiKey("  sk-0123456789abcdef  "), "sk-0123456789abcdef");
  for (const bad of ["", "short", "sk-0123 456789abcdef"]) {
    assert.throws(() => validateApiKey(bad), (error: any) => error.status === 400);
  }
  assert.throws(
    () => validateApiKey("x".repeat(401)),
    (error: any) => error.status === 400,
  );
});
