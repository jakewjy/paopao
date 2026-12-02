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
      return mode === "relay" ? "relay" : undefined;
    }
    return window.localStorage.getItem(ICE_POLICY_KEY) === "relay"
      ? "relay"
      : undefined;
  } catch {
    // location / localStorage 不可用（隐私模式等）时保持浏览器默认。
    return undefined;
  }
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
