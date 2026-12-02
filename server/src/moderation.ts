/**
 * 内容审核（文字 + 图片/视频）。
 *
 * 文字审核是本地敏感词库，能抓到明显的赌博、诈骗、违禁品、色情低俗和站外引流内容；
 * 图片/视频审核做成可插拔：配置 MODERATION_API_URL 后走外部审核服务，
 * 没有配置时由“先审后发”的人工审核兜底（见 moderation_items 表）。
 *
 * 这是一个演示实现，不能代替真实的内容审核服务：
 * 正式上线必须接入有资质的图片/视频审核（色情、暴恐、政治敏感、未成年人保护），
 * 并把审核结果与申诉流程留档。
 */

export type TextModerationResult = {
  ok: boolean;
  /** 命中时给用户看的原因，不暴露具体词表。 */
  reason?: string;
  category?: string;
  /** 命中词，只写审核日志，不返回给发布者。 */
  matched?: string;
};

export type MediaModerationResult = {
  ok: boolean;
  reason?: string;
  /** true 表示没有真正扫描（未配置外部审核服务），交给人工审核兜底。 */
  skipped?: boolean;
};

export type MediaModerationProvider = {
  enabled: boolean;
  name: string;
  scan(input: { buffer: Buffer; mime: string }): Promise<MediaModerationResult>;
};

type BlockedTerm = { term: string; category: string };

/** 只放“演示能说明问题”的明显违规词，避免误伤正常聊天。 */
const BASE_BLOCKED_TERMS: BlockedTerm[] = [
  { term: "博彩", category: "赌博" },
  { term: "赌球", category: "赌博" },
  { term: "网络下注", category: "赌博" },
  { term: "六合彩", category: "赌博" },
  { term: "代开发票", category: "违法信息" },
  { term: "办假证", category: "违法信息" },
  { term: "刷单", category: "诈骗" },
  { term: "杀猪盘", category: "诈骗" },
  { term: "裸聊", category: "色情低俗" },
  { term: "成人视频", category: "色情低俗" },
  { term: "约炮", category: "色情低俗" },
  { term: "冰毒", category: "违禁品" },
  { term: "枪支弹药", category: "违禁品" },
  { term: "代办学历", category: "违法信息" },
];

function extraTerms(): BlockedTerm[] {
  const raw = process.env.MODERATION_EXTRA_WORDS ?? "";
  return raw
    .split(/[,，\s]+/)
    .map((term) => term.trim())
    .filter(Boolean)
    .map((term) => ({ term, category: "自定义" }));
}

export function moderationEnabled(): boolean {
  return process.env.MODERATION_MODE !== "off";
}

/** 去掉空白、标点、零宽字符，全角转半角，防止“赌 博”这种简单绕过。 */
export function normalizeForModeration(text: string): string {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s\u200b-\u200f\u2060\ufeff]/g, "")
    .replace(/[·•.。!！?？,，、;；:：'"“”‘’()（）[\]【】<>《》\-_~`*#@%^&+=|\\/]/g, "");
}

export function moderateText(text: string): TextModerationResult {
  if (!moderationEnabled()) return { ok: true };
  const normalized = normalizeForModeration(text);
  if (!normalized) return { ok: true };
  for (const entry of [...BASE_BLOCKED_TERMS, ...extraTerms()]) {
    const term = normalizeForModeration(entry.term);
    if (!term) continue;
    if (normalized.includes(term)) {
      return {
        ok: false,
        category: entry.category,
        matched: entry.term,
        reason: `内容包含${entry.category}信息，请修改后再发布`,
      };
    }
  }
  return { ok: true };
}

function looksLikeImage(mime: string, buffer: Buffer): boolean {
  if (buffer.length < 12) return false;
  if (mime === "image/jpeg") return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  if (mime === "image/png") return buffer.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  if (mime === "image/gif") return buffer.subarray(0, 4).toString() === "GIF8";
  if (mime === "image/webp") {
    return buffer.subarray(0, 4).toString() === "RIFF" && buffer.subarray(8, 12).toString() === "WEBP";
  }
  return false;
}

/**
 * 外部审核服务约定（演示版）：
 * POST MODERATION_API_URL
 * Authorization: Bearer MODERATION_API_KEY
 * body: { mime, size, data: base64 }
 * 返回：{ flagged: boolean, reason?: string }
 * 也兼容 OpenAI moderation 形状 { results: [{ flagged: true }] }。
 */
function createRemoteProvider(): MediaModerationProvider {
  const url = process.env.MODERATION_API_URL?.trim();
  if (!url) {
    return {
      enabled: false,
      name: "manual",
      async scan() {
        return { ok: true, skipped: true };
      },
    };
  }
  return {
    enabled: true,
    name: "remote",
    async scan({ buffer, mime }) {
      try {
        const response = await fetch(url, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(process.env.MODERATION_API_KEY
              ? { Authorization: `Bearer ${process.env.MODERATION_API_KEY}` }
              : {}),
          },
          body: JSON.stringify({
            mime,
            size: buffer.length,
            data: buffer.toString("base64"),
          }),
          signal: AbortSignal.timeout(8000),
        });
        if (!response.ok) {
          // 审核服务不可用时宁可拒绝，也不要把未审核内容放出去。
          return { ok: false, reason: "内容审核服务暂时不可用，请稍后再试" };
        }
        const payload = (await response.json()) as any;
        const flagged = Boolean(
          payload?.flagged ?? payload?.results?.[0]?.flagged ?? false,
        );
        if (flagged) {
          return {
            ok: false,
            reason:
              typeof payload?.reason === "string"
                ? payload.reason
                : "图片或视频未通过内容审核",
          };
        }
        return { ok: true };
      } catch {
        return { ok: false, reason: "内容审核服务超时，请稍后再试" };
      }
    },
  };
}

let provider: MediaModerationProvider | null = null;

export function mediaModeration(): MediaModerationProvider {
  provider ??= createRemoteProvider();
  return provider;
}

/** 本地兜底检查：至少确认文件真的是图片/视频，避免把任意内容当媒体存下来。 */
export async function moderateMedia(input: {
  buffer: Buffer;
  mime: string;
}): Promise<MediaModerationResult> {
  const { buffer, mime } = input;
  if (mime.startsWith("image/") && !looksLikeImage(mime, buffer)) {
    return { ok: false, reason: "图片内容与格式不一致" };
  }
  return mediaModeration().scan(input);
}
