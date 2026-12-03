#!/usr/bin/env node
/**
 * 一键接入免费 AI 模型（智谱 GLM-4-Flash，永久免费）。
 *
 * 写 .data/ai.json 作为「平台默认模型」，所有用户登录后 AI 入口自动点亮。
 *
 * 注意：现在「零配置」时已经内置了免费公共端点兜底（见 server/src/ai/config.ts），
 * 本脚本是「升级」到更稳、更快、不限速、更私密的智谱 GLM-4-Flash（永久免费）。
 *
 * 用法：
 *   node scripts/setup-ai.mjs <你的智谱APIKey>
 *   ZHIPU_API_KEY=xxx node scripts/setup-ai.mjs
 *   node scripts/setup-ai.mjs            # 不带 Key 打印「怎么拿免费 Key」的教程
 */
import { readFileSync, writeFileSync, chmodSync, mkdirSync, existsSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const DATA_DIR = path.join(ROOT, ".data");
const CONFIG_FILE = path.join(DATA_DIR, "ai.json");

// 与 shared/aiProviders.ts 里的智谱预设保持一致。
const ZHIPU_BASE_URL = "https://open.bigmodel.cn/api/paas/v4";
const ZHIPU_MODEL = "glm-4-flash";

function tutorial() {
  console.log(`
还没有提供 API Key。按下面 2 分钟拿一个「永久免费」的智谱 Key：

  1. 打开  https://open.bigmodel.cn  用手机号注册（国内直连，无需翻墙）
  2. 登录后，左侧菜单点「API 密钥」→「创建新 API Key」→ 复制那串 Key
     （Key 只显示一次，记得先存下来）
  3. 回到这里执行：
         node scripts/setup-ai.mjs <粘贴你的Key>

拿到 Key 后，我也可以直接帮你写进配置，把 Key 发我即可。
`);
}

function readKey() {
  const fromArg = process.argv[2];
  const fromEnv = process.env.ZHIPU_API_KEY || process.env.AI_API_KEY;
  const key = (fromArg ?? fromEnv ?? "").trim();
  return key;
}

async function testConnection(key) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20_000);
  try {
    const res = await fetch(`${ZHIPU_BASE_URL}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${key}`,
      },
      body: JSON.stringify({
        model: ZHIPU_MODEL,
        messages: [
          { role: "system", content: "你是连通性测试助手。" },
          { role: "user", content: "只回复两个字：在的" },
        ],
        max_tokens: 8,
        temperature: 0,
      }),
      signal: controller.signal,
    });
    if (!res.ok) {
      const status = res.status;
      let hint = "";
      if (status === 401 || status === 403) hint = "（Key 无效或已失效，去控制台重新复制）";
      else if (status === 429) hint = "（触发限流，稍后再试）";
      else if (status === 404) hint = "（模型名或地址不对）";
      return { ok: false, error: `上游返回 ${status}${hint}` };
    }
    const data = await res.json();
    const text = data?.choices?.[0]?.message?.content ?? "";
    return { ok: true, sample: String(text).trim().slice(0, 40) };
  } catch (err) {
    if (err?.name === "AbortError") return { ok: false, error: "连接超时" };
    return { ok: false, error: `连接失败：${err?.message ?? err}` };
  } finally {
    clearTimeout(timer);
  }
}

async function main() {
  const key = readKey();
  if (!key) {
    tutorial();
    process.exit(0);
  }
  if (key.length < 8 || /\s/.test(key)) {
    console.error("Key 看起来不对：太短或含空格。请完整粘贴智谱 API Key（sk-xxx 那一整串）。");
    process.exit(1);
  }

  // 已有旧配置时提示会覆盖。
  if (existsSync(CONFIG_FILE)) {
    try {
      const old = JSON.parse(readFileSync(CONFIG_FILE, "utf8"));
      if (old?.apiKey && old.apiKey !== key) {
        console.log("⚠️  .data/ai.json 已有一个旧 Key，本次会覆盖。");
      }
    } catch {
      // 旧文件损坏，直接覆盖。
    }
  }

  mkdirSync(DATA_DIR, { recursive: true });
  const config = {
    apiKey: key,
    baseUrl: ZHIPU_BASE_URL,
    model: ZHIPU_MODEL,
    timeoutMs: 30_000,
  };
  writeFileSync(CONFIG_FILE, JSON.stringify(config, null, 2) + "\n", { mode: 0o600 });
  try {
    chmodSync(CONFIG_FILE, 0o600);
  } catch {
    // 权限设置失败不阻塞。
  }

  console.log(`已写入 ${path.relative(ROOT, CONFIG_FILE)}（模型 ${ZHIPU_MODEL}，权限 600）`);
  console.log("正在测试连通性…");
  const result = await testConnection(key);
  if (result.ok) {
    console.log(`✅ 连接成功，模型回复示例：${result.sample}`);
    console.log("重启服务后，AI 助手 / 帮写 / 自动回复等入口就会对所有用户点亮。");
  } else {
    console.error(`❌ 测试失败：${result.error}`);
    console.error("配置已写入，但请检查 Key 是否正确；Key 不对就重跑本脚本覆盖。");
    process.exit(1);
  }
}

main();
