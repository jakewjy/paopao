/**
 * 免密钥公共 AI 接口池。
 *
 * 定位：让「没配任何 Key」的部署也能开箱即用 —— 尤其是桌宠闲聊这种短句场景。
 * 这些端点都不需要注册、不需要 API Key，但都有各自的限速，所以这里做一个
 * 极简调度器：按优先级取用、限制并发/频率/每日次数，失败后冷却换下一个。
 *
 * 运营方随时可以用环境变量 AI_FREE_ENDPOINTS 覆盖（JSON 数组），例如换成
 * 智谱 GLM-4-Flash 的免费 Key：
 *   AI_FREE_ENDPOINTS='[{"baseUrl":"https://open.bigmodel.cn/api/paas/v4",
 *                         "model":"glm-4-flash","apiKey":"<你的Key>"}]'
 */

export type FreeEndpoint = {
  /** 日志/统计用的稳定 id。 */
  id: string;
  /** 面板/日志里的可读名字。 */
  label: string;
  baseUrl: string;
  model: string;
  /** 空字符串 = 不带 Authorization 头。 */
  apiKey: string;
  /** 两次请求的最小间隔。 */
  minGapMs: number;
  /** 每分钟上限。 */
  maxPerMinute: number;
  /** 同时在途的请求数上限。 */
  maxInFlight: number;
  /** 每天最多用多少次（UTC 零点重置）。 */
  dailyLimit: number;
};

const OVH_BASE = "https://oai.endpoints.kepler.ai.cloud.ovh.net/v1";

/**
 * 默认池（按优先级）：
 * 1. apikeyfreellm：1 次/秒、2 并发、1 万次/天，中文可用，实测 1.5~2.5 秒。
 * 2. OVHcloud 匿名免费层：2 次/分钟/模型，模型之间互相独立，所以多列几个轮换。
 * 3. Pollinations：1 次/45 秒，只当最后的备胎。
 */
const DEFAULT_ENDPOINTS: FreeEndpoint[] = [
  {
    id: "apikeyfreellm",
    label: "公共免费接口",
    baseUrl: "https://api.apikeyfreellm.com/v1",
    model: "free-ai",
    apiKey: "free",
    minGapMs: 1100,
    maxPerMinute: 50,
    maxInFlight: 2,
    dailyLimit: 9_000,
  },
  ...["Qwen3.8-27B", "Qwen3.5-9B", "gpt-oss-120b", "Meta-Llama-3_3-70B-Instruct", "Mistral-Small-3.2-24B-Instruct-2506", "gemma-4-26b-a4b"].map(
    (model): FreeEndpoint => ({
      id: `ovh:${model}`,
      label: "OVH 免费层",
      baseUrl: OVH_BASE,
      model,
      apiKey: "",
      minGapMs: 1_000,
      maxPerMinute: 2,
      maxInFlight: 1,
      dailyLimit: 2_000,
    }),
  ),
  {
    id: "pollinations",
    label: "Pollinations 公共接口",
    baseUrl: "https://text.pollinations.ai/openai",
    model: "openai-fast",
    apiKey: "",
    minGapMs: 45_000,
    maxPerMinute: 1,
    maxInFlight: 1,
    dailyLimit: 800,
  },
];

function parseEnvEndpoints(): FreeEndpoint[] | null {
  const raw = (process.env.AI_FREE_ENDPOINTS ?? "").trim();
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed) || !parsed.length) return null;
    const list: FreeEndpoint[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== "object") continue;
      const row = item as Record<string, unknown>;
      const baseUrl = String(row.baseUrl ?? "").trim().replace(/\/+$/, "");
      const model = String(row.model ?? "").trim();
      if (!baseUrl || !model) continue;
      list.push({
        id: String(row.id ?? `${baseUrl}#${model}`),
        label: String(row.label ?? "自定义免费接口"),
        baseUrl,
        model,
        apiKey: typeof row.apiKey === "string" ? row.apiKey.trim() : "",
        minGapMs: Number(row.minGapMs ?? 1_100) || 1_100,
        maxPerMinute: Number(row.maxPerMinute ?? 40) || 40,
        maxInFlight: Number(row.maxInFlight ?? 2) || 2,
        dailyLimit: Number(row.dailyLimit ?? 5_000) || 5_000,
      });
    }
    return list.length ? list : null;
  } catch {
    return null;
  }
}

export const freeEndpoints: FreeEndpoint[] = parseEnvEndpoints() ?? DEFAULT_ENDPOINTS;

export function freeEndpointAvailable(): boolean {
  return freeEndpoints.length > 0;
}

export function primaryFreeEndpoint(): FreeEndpoint | null {
  return freeEndpoints[0] ?? null;
}

type EndpointState = {
  /** 最近一分钟内的请求开始时间。 */
  starts: number[];
  inflight: number;
  day: string;
  dayCount: number;
  cooldownUntil: number;
  lastStartAt: number;
  failures: number;
};

const states = new Map<string, EndpointState>();

function dayKey(now: number): string {
  return new Date(now).toISOString().slice(0, 10);
}

function stateOf(id: string, now: number): EndpointState {
  let state = states.get(id);
  if (!state) {
    state = {
      starts: [],
      inflight: 0,
      day: dayKey(now),
      dayCount: 0,
      cooldownUntil: 0,
      lastStartAt: 0,
      failures: 0,
    };
    states.set(id, state);
  }
  const today = dayKey(now);
  if (state.day !== today) {
    state.day = today;
    state.dayCount = 0;
  }
  return state;
}

function usable(endpoint: FreeEndpoint, now: number): boolean {
  const state = stateOf(endpoint.id, now);
  if (now < state.cooldownUntil) return false;
  if (state.inflight >= endpoint.maxInFlight) return false;
  if (state.dayCount >= endpoint.dailyLimit) return false;
  if (now - state.lastStartAt < endpoint.minGapMs) return false;
  const windowStart = now - 60_000;
  const recent = state.starts.filter((at) => at > windowStart);
  state.starts = recent;
  return recent.length < endpoint.maxPerMinute;
}

export type FreeLease = {
  endpoint: FreeEndpoint;
  /** 调用结束后必须调用：ok() 记成功，fail(status) 记失败并冷却。 */
  ok: () => void;
  fail: (status?: number) => void;
};

/**
 * 取一个当前可用的端点；全都限速/冷却/用满时返回 null。
 * 调用方必须保证最终调用 ok/fail，否则 inflight 会泄漏。
 */
export function acquireFreeEndpoint(now = Date.now()): FreeLease | null {
  for (const endpoint of freeEndpoints) {
    if (!usable(endpoint, now)) continue;
    const state = stateOf(endpoint.id, now);
    state.starts.push(now);
    state.lastStartAt = now;
    state.inflight += 1;
    state.dayCount += 1;
    let settled = false;
    const release = () => {
      if (settled) return;
      settled = true;
      state.inflight = Math.max(0, state.inflight - 1);
    };
    return {
      endpoint,
      ok: () => {
        release();
        state.failures = 0;
      },
      fail: (status?: number) => {
        release();
        state.failures += 1;
        // 401/403：Key 不对，长时间别再碰；429：被别人抢满，短暂冷却；其余：稍后重试。
        const cooldown =
          status === 401 || status === 403
            ? 10 * 60_000
            : status === 429
              ? 50_000
              : Math.min(60_000, 8_000 * state.failures);
        state.cooldownUntil = Date.now() + cooldown;
      },
    };
  }
  return null;
}

/** 状态展示（管理后台/日志用），不含任何密钥。 */
export function describeFreeEndpoints(): Array<{
  id: string;
  label: string;
  model: string;
  coolingDown: boolean;
  inflight: number;
  today: number;
}> {
  const now = Date.now();
  return freeEndpoints.map((endpoint) => {
    const state = stateOf(endpoint.id, now);
    return {
      id: endpoint.id,
      label: endpoint.label,
      model: endpoint.model,
      coolingDown: now < state.cooldownUntil,
      inflight: state.inflight,
      today: state.dayCount,
    };
  });
}
