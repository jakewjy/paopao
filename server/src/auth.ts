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
};

function encode(value: string): string {
  return Buffer.from(value, "utf8").toString("base64url");
}

function sign(payload: string): string {
  return createHmac("sha256", SECRET).update(payload).digest("base64url");
}

export function signToken(userId: string, sessionEpoch = 0): string {
  const payload = encode(
    JSON.stringify({
      sub: userId,
      exp: Date.now() + TTL,
      epoch: sessionEpoch,
    } satisfies Payload),
  );
  return `${payload}.${sign(payload)}`;
}

export type TokenDetails = {
  userId: string;
  sessionEpoch: number;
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
  exp: number;
};

/**
 * 签发短时下载 token：把 mediaId 和下载名放进 payload，复用登录 token 的 APP_SECRET HMAC。
 * 浏览器原生下载带不了 Bearer，所以这条链接只凭签名鉴权；有效期见
 * shared/fileTransfer.ts 的 SIGNED_DOWNLOAD_TTL_MS。
 */
export function signMediaDownloadToken(
  mediaId: string,
  name?: string,
  now = Date.now(),
): string {
  const payload = encode(
    JSON.stringify({
      mediaId,
      ...(name ? { name } : {}),
      exp: now + SIGNED_DOWNLOAD_TTL_MS,
    } satisfies MediaDownloadPayload),
  );
  return `${payload}.${sign(payload)}`;
}

export type MediaDownloadTokenDetails = {
  mediaId: string;
  /** 下载时展示的文件名（可能为空，由调用方回退成 file.ext）。 */
  name: string;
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
    };
  } catch {
    return null;
  }
}
