import { randomUUID } from "node:crypto";
import type { DB } from "./db.ts";
import { AppError } from "./errors.ts";
import { hashPasswordAsync, verifyPasswordAsync } from "./password.ts";

/**
 * 密保问题（「回答问题找回密码」）。
 *
 * 规则来自产品要求，服务端强制校验：
 * - 每个用户一套自己的问题，两种模式二选一；
 * - 用户自己出题：至少 1 道；
 * - 用系统预设题：至少 3 道。
 *
 * 安全上只做「辅助验证」的量级：答案用 scrypt 加盐哈希存储、比较时统一归一化，
 * 查询问题与提交答案都按手机号限流，账户锁定 / 管理员封禁仍然生效。
 * 明文答案不落库、不进日志、不出现在任何接口响应里。
 */

export type SecurityMode = "preset" | "custom";

export type PresetQuestion = { id: string; prompt: string };

/** 预设题库。都是「本人记得、别人未必知道」的生活事实，不涉及证件号等敏感信息。 */
export const PRESET_QUESTIONS: PresetQuestion[] = [
  { id: "birth_city", prompt: "你出生的城市是哪里？" },
  { id: "first_school", prompt: "你的第一所学校叫什么名字？" },
  { id: "first_teacher", prompt: "你小学班主任姓什么？" },
  { id: "childhood_street", prompt: "你小时候住的那条街叫什么？" },
  { id: "first_pet", prompt: "你养的第一只宠物叫什么名字？" },
  { id: "childhood_food", prompt: "你小时候最爱吃的一道菜是什么？" },
  { id: "first_job", prompt: "你的第一份工作是什么？" },
  { id: "first_trip", prompt: "你第一次独自出远门去的城市是哪里？" },
];

const PRESET_BY_ID = new Map(PRESET_QUESTIONS.map((item) => [item.id, item]));

export const SECURITY_MIN_PRESET = 3;
export const SECURITY_MIN_CUSTOM = 1;
export const SECURITY_MAX_QUESTIONS = 5;
export const SECURITY_ANSWER_MAX = 64;
export const SECURITY_PROMPT_MIN = 2;
export const SECURITY_PROMPT_MAX = 40;

export type SecurityQuestionView = {
  id: string;
  source: SecurityMode;
  prompt: string;
  /** 预设模式下对应的题库 id；自定义问题为空。 */
  presetId?: string;
};

export type SecurityQuestionDraft = {
  source: SecurityMode;
  presetId?: string;
  prompt: string;
  answer: string;
};

export type SecuritySet = {
  mode: SecurityMode;
  items: SecurityQuestionDraft[];
};

/**
 * 答案归一化：全角转半角（NFKC）、统一小写、去掉所有空白与标点符号。
 * 「育才小学。」和「 育才小学 」算同一个答案；大小写不同的英文名也一致。
 */
export function normalizeAnswer(raw: string): string {
  return raw
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, "");
}

function cleanText(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

/** 校验请求体，返回可直接落库的草稿；不合规抛 400 并把原因说清楚。 */
export function parseSecuritySet(body: any): SecuritySet {
  const mode = body?.mode;
  if (mode !== "preset" && mode !== "custom") {
    throw new AppError(400, "请选择密保问题模式（预设问题或自己出题）");
  }
  const rawItems = Array.isArray(body?.items) ? body.items : [];
  const min = mode === "preset" ? SECURITY_MIN_PRESET : SECURITY_MIN_CUSTOM;
  if (rawItems.length < min) {
    throw new AppError(
      400,
      mode === "preset"
        ? `用预设问题至少要选 ${min} 道`
        : `自己出题至少要有 ${min} 道`,
    );
  }
  if (rawItems.length > SECURITY_MAX_QUESTIONS) {
    throw new AppError(400, `最多设置 ${SECURITY_MAX_QUESTIONS} 道密保问题`);
  }

  const seenPreset = new Set<string>();
  const seenPrompt = new Set<string>();
  const items: SecurityQuestionDraft[] = [];

  rawItems.forEach((raw: any, index: number) => {
    const label = `第 ${index + 1} 道题`;
    const answer = cleanText(raw?.answer, SECURITY_ANSWER_MAX + 1);
    if (!answer) throw new AppError(400, `${label}的答案不能为空`);
    if (answer.length > SECURITY_ANSWER_MAX) {
      throw new AppError(400, `答案最多 ${SECURITY_ANSWER_MAX} 个字`);
    }
    if (!normalizeAnswer(answer)) {
      throw new AppError(400, `${label}的答案不能只有空格或符号`);
    }

    if (mode === "preset") {
      const presetId = cleanText(raw?.presetId ?? raw?.id, 40);
      const preset = PRESET_BY_ID.get(presetId);
      if (!preset) throw new AppError(400, `${label}不是有效的预设问题`);
      if (seenPreset.has(presetId)) {
        throw new AppError(400, "预设问题不能重复选择");
      }
      seenPreset.add(presetId);
      items.push({
        source: "preset",
        presetId,
        prompt: preset.prompt,
        answer,
      });
      return;
    }

    const prompt = cleanText(raw?.prompt, SECURITY_PROMPT_MAX + 1);
    if (prompt.length < SECURITY_PROMPT_MIN) {
      throw new AppError(
        400,
        `${label}的问题至少 ${SECURITY_PROMPT_MIN} 个字`,
      );
    }
    if (prompt.length > SECURITY_PROMPT_MAX) {
      throw new AppError(400, `问题最多 ${SECURITY_PROMPT_MAX} 个字`);
    }
    if (/密码|password/i.test(prompt)) {
      throw new AppError(400, "问题里不要提及密码，换一种问法");
    }
    if (seenPrompt.has(prompt)) {
      throw new AppError(400, "自定义问题不能重复");
    }
    seenPrompt.add(prompt);
    items.push({ source: "custom", prompt, answer });
  });

  return { mode, items };
}

/** 覆盖式保存：先删该用户旧的问题，再写入新的一套（同一个事务）。 */
export async function saveSecuritySet(
  db: DB,
  userId: string,
  set: SecuritySet,
): Promise<SecurityQuestionView[]> {
  const now = Date.now();
  // 先算哈希（异步、较慢），再开事务，避免事务期间 await 占住写锁。
  const rows: Array<{
    id: string;
    position: number;
    source: SecurityMode;
    presetId: string | null;
    prompt: string;
    answerHash: string;
  }> = [];
  for (const [position, item] of set.items.entries()) {
    rows.push({
      id: `sq_${randomUUID()}`,
      position,
      source: item.source,
      presetId: item.presetId ?? null,
      prompt: item.prompt,
      answerHash: await hashPasswordAsync(normalizeAnswer(item.answer)),
    });
  }

  db.exec("BEGIN");
  try {
    db.prepare("DELETE FROM user_security_questions WHERE user_id = ?").run(userId);
    const insert = db.prepare(
      `INSERT INTO user_security_questions
         (id, user_id, position, source, preset_id, prompt, answer_hash, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const row of rows) {
      insert.run(
        row.id,
        userId,
        row.position,
        row.source,
        row.presetId,
        row.prompt,
        row.answerHash,
        now,
        now,
      );
    }
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }

  return listSecurityQuestions(db, userId);
}

export function listSecurityQuestions(
  db: DB,
  userId: string,
): SecurityQuestionView[] {
  const rows = db
    .prepare(
      `SELECT id, source, preset_id, prompt FROM user_security_questions
        WHERE user_id = ? ORDER BY position ASC`,
    )
    .all(userId) as any[];
  return rows.map((row) => ({
    id: String(row.id),
    source: row.source === "custom" ? "custom" : "preset",
    prompt: String(row.prompt),
    presetId: row.preset_id ? String(row.preset_id) : undefined,
  }));
}

export function getSecurityMode(
  db: DB,
  userId: string,
): SecurityMode | null {
  const row = db
    .prepare(
      "SELECT source FROM user_security_questions WHERE user_id = ? ORDER BY position ASC LIMIT 1",
    )
    .get(userId) as any;
  return row ? (row.source === "custom" ? "custom" : "preset") : null;
}

/**
 * 校验整套答案：必须每道题都答对。
 * 逐题比较、不提前返回，避免通过响应时间看出「前几题是否答对」。
 */
export async function verifySecurityAnswers(
  db: DB,
  userId: string,
  answers: unknown,
): Promise<{ ok: boolean; expected: number }> {
  const rows = db
    .prepare(
      "SELECT id, answer_hash FROM user_security_questions WHERE user_id = ? ORDER BY position ASC",
    )
    .all(userId) as any[];
  if (rows.length === 0) return { ok: false, expected: 0 };

  const input = new Map<string, string>();
  if (Array.isArray(answers)) {
    for (const item of answers) {
      if (typeof item?.id !== "string") continue;
      input.set(item.id, typeof item.answer === "string" ? item.answer : "");
    }
  }

  let ok = true;
  for (const row of rows) {
    const raw = input.get(row.id);
    if (raw === undefined) {
      ok = false;
      continue;
    }
    const normalized = normalizeAnswer(raw).slice(0, SECURITY_ANSWER_MAX);
    const matched = await verifyPasswordAsync(normalized, row.answer_hash);
    if (!matched) ok = false;
  }
  return { ok, expected: rows.length };
}
