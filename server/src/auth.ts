import { createHmac, timingSafeEqual } from "node:crypto";
import type { IncomingMessage } from "node:http";
import { SIGNED_DOWNLOAD_TTL_MS } from "../../shared/fileTransfer.ts";

const SECRET = process.env.APP_SECRET ?? "dev-only-change-me";
const TTL = 30 * 24 * 60 * 60 * 1000;

type Payload = {
  sub: string;
  exp: number;
  /** 会话版本号；管理员重置密码后旧 token 失效。 */
  epoch?: number;
  /**
   * 设备会话 id（user_sessions.id）。有它就按设备校验，可以单独下线某一台；
   * 没有它的老 token（本次改造前签发的）继续按 epoch 校验，避免升级把所有人踢下线。
   */
  sid?: string;
};

function encode(value: string): string {
  return Buffer.from(value, "utf8").toString("base64url");
}

function sign(payload: string): string {
  return createHmac("sha256", SECRET).update(payload).digest("base64url");
}

export function signToken(
  userId: string,
  sessionEpoch = 0,
  sessionId?: string,
): string {
  const payload = encode(
    JSON.stringify({
      sub: userId,
      exp: Date.now() + TTL,
      epoch: sessionEpoch,
      ...(sessionId ? { sid: sessionId } : {}),
    } satisfies Payload),
  );
  return `${payload}.${sign(payload)}`;
}

export type TokenDetails = {
  userId: string;
  sessionEpoch: number;
  /** 设备会话 id；老 token 为空字符串。 */
  sessionId: string;
};

export function verifyTokenDetails(
  token: string | null | undefined,
): TokenDetails | null {
  if (!token) return null;
  const [payload, signature] = token.split(".");
  if (!payload || !signature) return null;
  const expected = sign(payload);
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(
      Buffer.from(payload, "base64url").toString("utf8"),
    ) as Payload;
    if (!parsed.sub || typeof parsed.exp !== "number") return null;
    if (parsed.exp < Date.now()) return null;
    const epoch = Number(parsed.epoch ?? 0);
    return {
      userId: parsed.sub,
      sessionEpoch: Number.isInteger(epoch) && epoch >= 0 ? epoch : 0,
      sessionId: typeof parsed.sid === "string" ? parsed.sid : "",
    };
  } catch {
    return null;
  }
}

export function verifyToken(token: string | null | undefined): string | null {
  return verifyTokenDetails(token)?.userId ?? null;
}

export function tokenFromRequest(req: IncomingMessage): string | null {
  const header = req.headers.authorization;
  if (header?.startsWith("Bearer ")) return header.slice(7);
  return null;
}

/** 大文件签名下载 token 的 payload；和登录 token 用不同校验函数，互不通用。 */
type MediaDownloadPayload = {
  mediaId: string;
  name?: string;
  /** 签发者 userId。下载时据此复查账号是否已被封禁，链接不能比账号活得久。 */
  uid?: string;
  exp: number;
};

/**
 * 签发短时下载 token：把 mediaId 和下载名放进 payload，复用登录 token 的 APP_SECRET HMAC。
 * 浏览器原生下载带不了 Bearer，所以这条链接只凭签名鉴权；有效期见
 * shared/fileTransfer.ts 的 SIGNED_DOWNLOAD_TTL_MS。
 *
 * ownerId 也写进签名（客户端改不了）：链接被转发出去、或者账号随后被管理员封禁，
 * 下载那一刻还能凭它把链接掐掉，而不是眼睁睁等到 10 分钟过期。
 */
export function signMediaDownloadToken(
  mediaId: string,
  name?: string,
  ownerId?: string,
  now = Date.now(),
): string {
  const payload = encode(
    JSON.stringify({
      mediaId,
      ...(name ? { name } : {}),
      ...(ownerId ? { uid: ownerId } : {}),
      exp: now + SIGNED_DOWNLOAD_TTL_MS,
    } satisfies MediaDownloadPayload),
  );
  return `${payload}.${sign(payload)}`;
}

export type MediaDownloadTokenDetails = {
  mediaId: string;
  /** 下载时展示的文件名（可能为空，由调用方回退成 file.ext）。 */
  name: string;
  /** 签发者 userId；老 token（本次改造前签发的）为空，调用方按「不复查」处理。 */
  ownerId: string;
};

/** 校验签名下载 token；签名不对/过期/字段缺失都返回 null（调用方统一 401）。 */
export function verifyMediaDownloadToken(
  token: string | null | undefined,
): MediaDownloadTokenDetails | null {
  if (!token) return null;
  const [payload, signature] = token.split(".");
  if (!payload || !signature) return null;
  const expected = sign(payload);
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(
      Buffer.from(payload, "base64url").toString("utf8"),
    ) as MediaDownloadPayload;
    if (!parsed.mediaId || typeof parsed.mediaId !== "string") return null;
    if (typeof parsed.exp !== "number" || parsed.exp < Date.now()) return null;
    return {
      mediaId: parsed.mediaId,
      name: typeof parsed.name === "string" ? parsed.name : "",
      ownerId: typeof parsed.uid === "string" ? parsed.uid : "",
    };
  } catch {
    return null;
  }
}
