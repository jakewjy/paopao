import { randomInt, randomUUID } from "node:crypto";
import type { DB } from "./db.ts";
import { hashPasswordAsync, verifyPasswordAsync } from "./password.ts";

/**
 * 一次性恢复码（管理员发给「没有密保问题」老账号的找回密码凭据）。
 *
 * 背景：2026-11-11 上线密保问题时没有强制注册时设置，生产库里大量老账号
 * 一个密保问题都没有；公网「忘记密码」的演示验证码通道又只对本机开放，
 * 于是老用户在公网根本无法自助重置。这里补一条管理员可控的通道：
 *
 * - 管理员在「审核中心 → 用户管理」生成，只显示一次，24 小时有效；
 * - 每个账号同时只有一个有效码，生成新码会把旧码作废；
 * - 数据库只存 scrypt 加盐哈希；明文不落库、不进日志；
 * - 用户提交成功即核销，重放返回 401；
 * - 校验和重置都按手机号 + IP 限流（在 http.ts 里）。
 */

/** 去掉 0/O、1/I/L 等容易抄错的字符，剩 32 个。 */
const CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";

export const RECOVERY_CODE_LENGTH = 10;
export const RECOVERY_CODE_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * 归一化用户输入：大小写不敏感，允许带空格 / 连字符（复制粘贴时常见），
 * 去掉之后必须正好 10 位、且全部落在字符集里，否则视为格式不对。
 */
export function normalizeRecoveryCode(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const cleaned = raw.toUpperCase().replace(/[^0-9A-Z]/g, "");
  if (cleaned.length !== RECOVERY_CODE_LENGTH) return null;
  for (const char of cleaned) {
    if (!CODE_ALPHABET.includes(char)) return null;
  }
  return cleaned;
}

/** 展示用格式：前 5 位 + 连字符 + 后 5 位（例如 ABCDE-FGHJK）。 */
export function formatRecoveryCode(code: string): string {
  const clean = code.replace(/[^0-9A-Z]/g, "").toUpperCase();
  return `${clean.slice(0, 5)}-${clean.slice(5)}`;
}

function generateRecoveryCode(): string {
  let code = "";
  for (let index = 0; index < RECOVERY_CODE_LENGTH; index += 1) {
    code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  }
  return code;
}

export type IssuedRecoveryCode = {
  /** 已经格式化成 XXXXX-XXXXX，只返回这一次。 */
  code: string;
  expiresAt: number;
};

/** 把某个账号所有未使用的恢复码作废（发新码、改密、其他通道重置密码时调用）。 */
export function revokeRecoveryCodes(
  db: DB,
  userId: string,
  now = Date.now(),
): void {
  db.prepare(
    `UPDATE password_recovery_codes
        SET revoked_at = ?
      WHERE user_id = ? AND used_at IS NULL AND revoked_at IS NULL`,
  ).run(now, userId);
}

/**
 * 给某个账号签发一条恢复码。
 *
 * 先算哈希（scrypt 异步，较慢）再开事务；签发时把该账号所有未使用旧码作废，
 * 保证「同时只有一个有效码」。返回的明文由调用方负责只展示一次，不要落日志。
 */
export async function issueRecoveryCode(
  db: DB,
  userId: string,
  options: { createdBy?: string | null; ttlMs?: number; now?: number } = {},
): Promise<IssuedRecoveryCode> {
  const now = options.now ?? Date.now();
  const ttlMs = options.ttlMs ?? RECOVERY_CODE_TTL_MS;
  const rawCode = generateRecoveryCode();
  const codeHash = await hashPasswordAsync(rawCode);
  const expiresAt = now + ttlMs;

  db.exec("BEGIN");
  try {
    // 同一个账号只保留最新一条有效码；旧码立即作废。
    revokeRecoveryCodes(db, userId, now);
    db.prepare(
      `INSERT INTO password_recovery_codes
         (id, user_id, code_hash, created_by, created_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(
      `rc_${randomUUID()}`,
      userId,
      codeHash,
      options.createdBy ?? null,
      now,
      expiresAt,
    );
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }

  return { code: formatRecoveryCode(rawCode), expiresAt };
}

function activeCodeRows(
  db: DB,
  userId: string,
  now: number,
): Array<{ id: string; code_hash: string }> {
  return db
    .prepare(
      `SELECT id, code_hash FROM password_recovery_codes
        WHERE user_id = ? AND used_at IS NULL AND revoked_at IS NULL
          AND expires_at > ?
        ORDER BY created_at DESC`,
    )
    .all(userId, now) as Array<{ id: string; code_hash: string }>;
}

/**
 * 校验并核销恢复码。返回 true 表示这次请求拿到了改密资格。
 *
 * 先逐条比较哈希（正常情况下只有一条），命中后再用带条件的 UPDATE 核销：
 * 如果同一瞬间有另一个请求先核销成功，`changes` 为 0，这里仍然返回 false。
 */
export async function consumeRecoveryCode(
  db: DB,
  userId: string,
  input: unknown,
  now = Date.now(),
): Promise<boolean> {
  const normalized = normalizeRecoveryCode(input);
  if (!normalized) return false;

  for (const row of activeCodeRows(db, userId, now)) {
    const matched = await verifyPasswordAsync(normalized, row.code_hash);
    if (!matched) continue;
    const result = db
      .prepare(
        `UPDATE password_recovery_codes
            SET used_at = ?
          WHERE id = ? AND used_at IS NULL AND revoked_at IS NULL`,
      )
      .run(now, row.id);
    return Number(result.changes ?? 0) > 0;
  }
  return false;
}
