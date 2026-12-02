import {
  randomBytes,
  scrypt as scryptCallback,
  scryptSync,
  timingSafeEqual,
} from "node:crypto";

/**
 * 登录密码的哈希与校验。
 *
 * 演示版没有接短信服务，正式用户改用「手机号 + 自设密码」注册/登录；
 * 这里用 Node 内置 scrypt（带随机盐）存储，绝不落明文。
 * 存储格式：scrypt$N$r$p$salt$hash（salt/hash 为 base64url）。
 *
 * 同步版保留给测试和命令行脚本；HTTP 服务用异步版，
 * 避免一次登录在主线程里占住 40ms、把其他用户的静态资源请求一起卡住。
 */

const N = 16384;
const R = 8;
const P = 1;
const KEY_LENGTH = 64;
const MAX_MEM = 128 * 1024 * 1024;

export const PASSWORD_MIN = 6;
export const PASSWORD_MAX = 32;

type ScryptOptions = { N: number; r: number; p: number; maxmem: number };

type StoredPassword = {
  N: number;
  r: number;
  p: number;
  salt: Buffer;
  expected: Buffer;
};

/** 返回第一条不满足要求的提示；合法时返回 null。 */
export function passwordProblem(password: string): string | null {
  if (password.length < PASSWORD_MIN) return `密码至少 ${PASSWORD_MIN} 位`;
  if (password.length > PASSWORD_MAX) return `密码最多 ${PASSWORD_MAX} 位`;
  if (/\s/.test(password)) return "密码不能包含空格";
  return null;
}

function formatHash(salt: Buffer, hash: Buffer): string {
  return ["scrypt", N, R, P, salt.toString("base64url"), hash.toString("base64url")].join(
    "$",
  );
}

function deriveKeyAsync(
  password: string,
  salt: Buffer,
  keyLength: number,
  options: ScryptOptions,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scryptCallback(password, salt, keyLength, options, (error, derivedKey) => {
      if (error) {
        reject(error);
        return;
      }
      resolve(derivedKey);
    });
  });
}

export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, KEY_LENGTH, {
    N,
    r: R,
    p: P,
    maxmem: MAX_MEM,
  });
  return formatHash(salt, hash);
}

/**
 * 异步哈希：scrypt 在 libuv 线程池里算，期间 Node 仍能继续处理
 * 其他请求（尤其是首屏的 JS/CSS）。注册、重置密码、改密码用这个。
 */
export async function hashPasswordAsync(password: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await deriveKeyAsync(password, salt, KEY_LENGTH, {
    N,
    r: R,
    p: P,
    maxmem: MAX_MEM,
  });
  return formatHash(salt, hash);
}

function parseStored(stored: string | null | undefined): StoredPassword | null {
  if (!stored) return null;
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return null;
  const n = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  if (!Number.isInteger(n) || !Number.isInteger(r) || !Number.isInteger(p)) {
    return null;
  }
  if (n < 1024 || n > 1 << 20 || r < 1 || r > 32 || p < 1 || p > 16) return null;
  let salt: Buffer;
  let expected: Buffer;
  try {
    salt = Buffer.from(parts[4], "base64url");
    expected = Buffer.from(parts[5], "base64url");
  } catch {
    return null;
  }
  if (!salt.length || expected.length !== KEY_LENGTH) return null;
  return { N: n, r, p, salt, expected };
}

export function verifyPassword(
  password: string,
  stored: string | null | undefined,
): boolean {
  const parsed = parseStored(stored);
  if (!parsed) return false;
  let actual: Buffer;
  try {
    actual = scryptSync(password, parsed.salt, parsed.expected.length, {
      N: parsed.N,
      r: parsed.r,
      p: parsed.p,
      maxmem: MAX_MEM,
    });
  } catch {
    return false;
  }
  return (
    actual.length === parsed.expected.length &&
    timingSafeEqual(actual, parsed.expected)
  );
}

/** 异步校验：登录接口用这个，别让 scrypt 阻塞主线程。 */
export async function verifyPasswordAsync(
  password: string,
  stored: string | null | undefined,
): Promise<boolean> {
  const parsed = parseStored(stored);
  if (!parsed) return false;
  let actual: Buffer;
  try {
    actual = await deriveKeyAsync(password, parsed.salt, parsed.expected.length, {
      N: parsed.N,
      r: parsed.r,
      p: parsed.p,
      maxmem: MAX_MEM,
    });
  } catch {
    return false;
  }
  return (
    actual.length === parsed.expected.length &&
    timingSafeEqual(actual, parsed.expected)
  );
}
