import { readFileSync, statSync } from "node:fs";
import path from "node:path";

/**
 * WebRTC ICE 配置（STUN / TURN）。
 *
 * 为什么需要 TURN：手机热点、运营商 CGNAT 等网络是「对称 NAT」，同一台机器
 * 访问不同 STUN 服务器会被映射成不同的公网端口，P2P 打洞基本不可能成功，
 * 通话会一直停在「正在接通」。TURN 是中继服务器，任何网络都能连上它。
 *
 * 配置来源（优先级从高到低）：
 * 1. 环境变量：
 *    - CLOUDFLARE_TURN_KEY_ID + CLOUDFLARE_TURN_API_TOKEN（自动生成短期凭证）
 *    - TURN_URLS（逗号分隔）+ TURN_USERNAME + TURN_CREDENTIAL（静态 TURN）
 * 2. 项目根目录的 rtc.config.json（改完不用重启，下一次请求自动生效）：
 *    {
 *      "cloudflareTurn": { "keyId": "...", "apiToken": "..." },
 *      "turn": { "urls": ["turn:..."], "username": "...", "credential": "..." }
 *    }
 */
export type IceServer = {
  urls: string[];
  username?: string;
  credential?: string;
};

export type RtcConfig = {
  iceServers: IceServer[];
  /** 凭证过期时间（毫秒时间戳），客户端可以据此决定何时重新拉取。 */
  expiresAt: number;
  /** 是否配置了 TURN 中继（前端用来提示「正在通过中继连接」）。 */
  relay: boolean;
  source: "cloudflare" | "static" | "stun";
};

type FileConfig = {
  cloudflareTurn?: { keyId?: string; apiToken?: string };
  turn?: { urls?: string | string[]; username?: string; credential?: string };
};

/** 稳定的公共 STUN：去掉经常超时的 stun.qq.com，补上 Cloudflare / Google。 */
const STUN_SERVERS: IceServer[] = [
  {
    urls: [
      "stun:stun.cloudflare.com:3478",
      "stun:stun.l.google.com:19302",
      "stun:stun.miwifi.com:3478",
    ],
  },
];

const CLOUDFLARE_TURN_TTL = 86_400;

let fileCache: { key: string; value: FileConfig } | null = null;

function readFileConfig(): FileConfig {
  const file = process.env.RTC_CONFIG_FILE
    ? path.resolve(process.env.RTC_CONFIG_FILE)
    : path.join(process.cwd(), "rtc.config.json");
  try {
    const stat = statSync(file);
    const key = `${file}:${stat.mtimeMs}:${stat.size}`;
    if (fileCache?.key === key) return fileCache.value;
    const parsed = JSON.parse(readFileSync(file, "utf8")) as FileConfig;
    const value = parsed && typeof parsed === "object" ? parsed : {};
    fileCache = { key, value };
    return value;
  } catch {
    return {};
  }
}

function asString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function asUrlList(value: unknown): string[] {
  const raw = Array.isArray(value) ? value : typeof value === "string" ? value.split(",") : [];
  const urls: string[] = [];
  for (const item of raw) {
    const url = asString(item);
    if (!url) continue;
    if (!/^turns?:/i.test(url)) continue;
    // 端口 53 会被浏览器拦掉，留着只会让 ICE 等一次超时。
    if (/:53(?:\?|$)/.test(url)) continue;
    if (!urls.includes(url)) urls.push(url);
  }
  return urls;
}

function normalizeServers(raw: unknown): IceServer[] {
  if (!Array.isArray(raw)) return [];
  const servers: IceServer[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    const urls = Array.isArray(record.urls)
      ? record.urls.map(asString).filter(Boolean).filter((url) => !/:53(?:\?|$)/.test(url))
      : [asString(record.urls)].filter(Boolean);
    if (!urls.length) continue;
    const server: IceServer = { urls };
    const username = asString(record.username);
    const credential = asString(record.credential);
    if (username) server.username = username;
    if (credential) server.credential = credential;
    servers.push(server);
  }
  return servers;
}

function hasRelay(servers: IceServer[]): boolean {
  return servers.some((server) => server.urls.some((url) => /^turns?:/i.test(url)));
}

type Settings = {
  keyId: string;
  apiToken: string;
  turnUrls: string[];
  turnUsername: string;
  turnCredential: string;
};

function readSettings(): Settings {
  const file = readFileConfig();
  return {
    keyId:
      asString(process.env.CLOUDFLARE_TURN_KEY_ID) ||
      asString(file.cloudflareTurn?.keyId),
    apiToken:
      asString(process.env.CLOUDFLARE_TURN_API_TOKEN) ||
      asString(file.cloudflareTurn?.apiToken),
    turnUrls: asUrlList(process.env.TURN_URLS ?? file.turn?.urls ?? []),
    turnUsername:
      asString(process.env.TURN_USERNAME) || asString(file.turn?.username),
    turnCredential:
      asString(process.env.TURN_CREDENTIAL) || asString(file.turn?.credential),
  };
}

async function cloudflareServers(
  keyId: string,
  apiToken: string,
): Promise<IceServer[]> {
  const response = await fetch(
    `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(keyId)}/credentials/generate-ice-servers`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ ttl: CLOUDFLARE_TURN_TTL }),
      signal: AbortSignal.timeout(8000),
    },
  );
  if (!response.ok) {
    throw new Error(`Cloudflare TURN ${response.status}`);
  }
  const data = (await response.json()) as { iceServers?: unknown };
  const servers = normalizeServers(data.iceServers);
  if (!servers.length) throw new Error("Cloudflare TURN 没有返回 iceServers");
  return servers;
}

type Cache = { key: string; expiresAt: number; config: RtcConfig };

let cache: Cache | null = null;
let pending: { key: string; promise: Promise<RtcConfig> } | null = null;

/**
 * 返回可直接塞进 RTCPeerConnection 的 iceServers。
 * 结果带缓存：Cloudflare 凭证按 TTL 缓存，静态配置 30 分钟；
 * 配置文件一改（mtime 变化）下一次请求就会重新生成。
 */
export async function getRtcConfig(): Promise<RtcConfig> {
  const settings = readSettings();
  const key = JSON.stringify(settings);
  const now = Date.now();
  if (cache && cache.key === key && cache.expiresAt > now + 60_000) {
    return cache.config;
  }
  if (pending && pending.key === key) return pending.promise;

  const task = buildConfig(settings).then((config) => {
    cache = {
      key,
      expiresAt: config.expiresAt,
      config,
    };
    return config;
  });
  pending = { key, promise: task };
  void task.finally(() => {
    if (pending?.promise === task) pending = null;
  });
  return task;
}

async function buildConfig(settings: Settings): Promise<RtcConfig> {
  const now = Date.now();

  if (settings.keyId && settings.apiToken) {
    try {
      const servers = await cloudflareServers(settings.keyId, settings.apiToken);
      return {
        iceServers: [...STUN_SERVERS, ...servers],
        expiresAt: now + (CLOUDFLARE_TURN_TTL - 600) * 1000,
        relay: true,
        source: "cloudflare",
      };
    } catch (error) {
      console.error(
        "[rtc] Cloudflare TURN 凭证生成失败，退回 STUN：",
        error instanceof Error ? error.message : error,
      );
    }
  }

  if (settings.turnUrls.length && settings.turnCredential) {
    const server: IceServer = {
      urls: settings.turnUrls,
      credential: settings.turnCredential,
    };
    if (settings.turnUsername) server.username = settings.turnUsername;
    return {
      iceServers: [...STUN_SERVERS, server],
      expiresAt: now + 30 * 60_000,
      relay: hasRelay([server]),
      source: "static",
    };
  }

  return {
    iceServers: STUN_SERVERS,
    expiresAt: now + 10 * 60_000,
    relay: false,
    source: "stun",
  };
}
