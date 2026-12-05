import * as api from "./api.ts";

/**
 * 浏览器端 ICE 配置缓存。
 *
 * 服务端 /api/rtc-config 会在配置了 TURN 时返回带短期凭证的 iceServers；
 * 拉不到（未登录、离线、旧服务端）就用这组公共 STUN 兜底。
 */
export const DEFAULT_ICE_SERVERS: RTCIceServer[] = [
  {
    urls: [
      "stun:stun.cloudflare.com:3478",
      "stun:stun.l.google.com:19302",
      "stun:stun.miwifi.com:3478",
    ],
  },
];

let iceServers: RTCIceServer[] = DEFAULT_ICE_SERVERS;
let relay = false;
let expiresAt = 0;
let loading: Promise<void> | null = null;
let prewarmedFor: string | null = null;

/** 缓存 key：刷新/重开页面后首通通话不必再等 /api/rtc-config。 */
const ICE_CACHE_KEY = "paopao:ice-config-v2";

type CachedIceConfig = {
  iceServers: RTCIceServer[];
  relay: boolean;
  expiresAt: number;
};

function loadCachedIceConfig(): void {
  if (typeof window === "undefined") return;
  try {
    const raw = window.localStorage.getItem(ICE_CACHE_KEY);
    if (!raw) return;
    const cached = JSON.parse(raw) as CachedIceConfig;
    if (
      !Array.isArray(cached?.iceServers) ||
      !cached.iceServers.length ||
      !Number.isFinite(cached.expiresAt) ||
      cached.expiresAt <= Date.now() + 60_000
    ) {
      window.localStorage.removeItem(ICE_CACHE_KEY);
      return;
    }
    iceServers = cached.iceServers;
    relay = Boolean(cached.relay);
    expiresAt = cached.expiresAt;
  } catch {
    // 隐私模式 / 损坏缓存：继续用默认 STUN。
  }
}

function saveCachedIceConfig(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      ICE_CACHE_KEY,
      JSON.stringify({ iceServers, relay, expiresAt } satisfies CachedIceConfig),
    );
  } catch {
    // 隐私模式写不了 localStorage，不影响本次通话。
  }
}

loadCachedIceConfig();

export function getIceServers(): RTCIceServer[] {
  return iceServers;
}

/** 是否配置了 TURN 中继（用来给「正在接通」加更准确的提示）。 */
export function hasTurnRelay(): boolean {
  return relay;
}

export async function refreshIceServers(force = false): Promise<void> {
  if (!force && expiresAt > Date.now()) return;
  if (loading) return loading;
  loading = (async () => {
    try {
      const config = await api.getRtcConfig();
      if (Array.isArray(config.iceServers) && config.iceServers.length) {
        iceServers = config.iceServers;
        relay = Boolean(config.relay);
        // 服务端凭证有效期可能是一天；客户端最多 10 分钟就重新问一次，
        // 这样配置改了或凭证被撤销都能较快生效。
        expiresAt = Math.min(
          Number(config.expiresAt) || 0,
          Date.now() + 10 * 60_000,
        );
        saveCachedIceConfig();
      }
    } catch {
      // 拉不到就用默认 STUN；不影响通话本身，只是没有中继。
    }
  })().finally(() => {
    loading = null;
  });
  return loading;
}

/**
 * 登录/拿到 bootstrap 后预热 ICE 配置（强制刷新一次，不阻塞 UI）。
 *
 * 这样第一次点「通话」按钮时 getIceServers() 里已经带着服务端下发的
 * TURN 凭证，创建 PeerConnection 就开始收集 relay 候选，不用等这次请求。
 * 同一个账号只触发一次，避免 bootstrap 刷新时反复请求。
 */
export function prewarmIceServers(accountId?: string): Promise<void> {
  const key = accountId ?? "anonymous";
  if (prewarmedFor === key) return Promise.resolve();
  prewarmedFor = key;
  return refreshIceServers(true);
}

/**
 * 建 PeerConnection 前确保至少尝试过一次服务端 ICE 配置。
 *
 * 登录预热和「点通话」是并行的：如果用户登录后立刻点视频，`refreshIceServers`
 * 可能还在路上，而 createPeer 是同步的，会先拿到默认 STUN 建连 —— 需要 TURN
 * 的网络下这一通就必失败。这里最多等 `timeoutMs`，超时也不阻塞呼叫（继续用
 * 当前配置，后台请求完成后下一通生效）。
 */
export async function ensureIceServersReady(timeoutMs = 800): Promise<void> {
  if (expiresAt > Date.now() + 30_000) return;
  const refresh = refreshIceServers(true);
  if (timeoutMs <= 0) {
    await refresh;
    return;
  }
  await Promise.race([
    refresh,
    new Promise<void>((resolve) => {
      setTimeout(resolve, timeoutMs);
    }),
  ]);
}

/** 调试开关存在 localStorage 里的 key；改完刷新页面生效。 */
const ICE_POLICY_KEY = "paopao:ice-policy";

/**
 * 调试/网络诊断用：强制 PeerConnection 只使用 relay（TURN 中继）候选。
 *
 * 入口（按优先级）：
 * - URL 参数：`?ice=relay` 强制 relay；`?ice=all`（或其它值）恢复默认；
 *   `?ice=reset` 另外清掉 localStorage 里的残留开关再恢复默认；
 * - 或 localStorage["paopao:ice-policy"] = "relay"（刷新页面生效）。
 *
 * 其它情况一律返回 undefined，此时 createPeer 不要设置 iceTransportPolicy，
 * 浏览器保持默认的 "all" —— 正常用户行为完全不变。
 *
 * 清理方式：调试完用 `?ice=reset` 打开一次，或调用
 * clearIceTransportPolicyOverride()（localStorage 开关在登出/切账号后不会
 * 自动清掉，因为它和登录态无关；只影响调试页，正常用户不会设置）。
 *
 * 用途：方案 C（TURN 中继）实验、排查对称 NAT / 跨运营商连不通的问题；
 * 让 T2 在 useCall/useGroupCall 创建 PeerConnection 时直接透传这个值即可：
 *   new RTCPeerConnection(policy ? { iceServers, iceTransportPolicy: policy } : { iceServers })
 */
export function getIceTransportPolicy(): RTCIceTransportPolicy | undefined {
  if (typeof window === "undefined") return undefined;
  try {
    const params = new URLSearchParams(window.location.search);
    // URL 参数显式指定时以它为准；否则再看 localStorage。
    if (params.has("ice")) {
      const mode = params.get("ice");
      if (mode === "reset") clearIceTransportPolicyOverride();
      return applyRelayPolicyGuard(mode === "relay" ? "relay" : undefined);
    }
    return applyRelayPolicyGuard(
      window.localStorage.getItem(ICE_POLICY_KEY) === "relay"
        ? "relay"
        : undefined,
    );
  } catch {
    // location / localStorage 不可用（隐私模式等）时保持浏览器默认。
    return undefined;
  }
}

/**
 * 纯函数：只有确实拿到 TURN 配置时才允许强制 relay。
 *
 * `?ice=relay` / localStorage 是诊断开关，会持久化。如果 TURN 被移除、过期或
 * 从未配置，继续强制 relay 等于「一个候选都不收」，所有通话必然失败。这种
 * 残留调试开关是「总连接失败」的一个常见来源，必须在这里降级回默认 all。
 */
export function resolveIceTransportPolicy(
  requested: RTCIceTransportPolicy | undefined,
  hasRelay: boolean,
): RTCIceTransportPolicy | undefined {
  return requested === "relay" && hasRelay ? "relay" : undefined;
}

let warnedIgnoredRelay = false;

function applyRelayPolicyGuard(
  requested: RTCIceTransportPolicy | undefined,
): RTCIceTransportPolicy | undefined {
  const resolved = resolveIceTransportPolicy(requested, relay);
  if (requested === "relay" && !resolved && !warnedIgnoredRelay) {
    warnedIgnoredRelay = true;
    // 不弹 toast 打扰用户；控制台留一条，排查时能解释为什么 ?ice=relay 没生效。
    console.warn("[rtc] 已忽略 ice=relay：当前没有可用的 TURN 配置");
  }
  return resolved;
}

/** 清掉 localStorage 里残留的强制 relay 调试开关；`?ice=reset` 也走这里。 */
export function clearIceTransportPolicyOverride(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(ICE_POLICY_KEY);
  } catch {
    // 隐私模式下 localStorage 可能不可写，忽略。
  }
}
