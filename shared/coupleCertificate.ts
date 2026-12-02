/**
 * 情侣证书 / 恋爱天数卡 · 唯一文案、尺寸、编号与文件名的来源，前后端共用。
 *
 * 设计约束（见 dsh-scratchpad/couple-certificate-contract.md）：
 * - 证书**不新增服务端数据**：一切从已有的 RelationshipState 推导；
 * - 编号由 bindingId 确定性派生，双方看到的编号一致；它不是安全凭证，只是仪式感；
 * - 纯函数、零依赖，可以直接在 node 里 import（server/test 的单测就跑在本文件上）。
 *
 * 视觉代码（app/src/coupleCertificateRenderer.ts）和弹层（CoupleCertificateModal）
 * 只从这里取文案，不许再写裸中文，避免文案漂移。
 */

export type CoupleCertificateVariant = "certificate" | "days";

export type CoupleCertificateVariantSpec = {
  id: CoupleCertificateVariant;
  /** 弹层 tab 文案：情侣证书 / 恋爱天数卡 */
  label: string;
  /** 英文小标：CERTIFICATE OF LOVE / LOVE DAYS */
  englishLabel: string;
  /** 逻辑尺寸（渲染时内部 ×exportScale 导出） */
  width: number;
  height: number;
  /** 固定 2：导出像素 = 逻辑尺寸 ×2 */
  exportScale: number;
  /** 下载文件名前缀：泡泡情侣证书 / 泡泡恋爱天数卡 */
  fileNamePrefix: string;
};

/** 所有 UI / Canvas 文案，唯一来源。占位符用函数拼，避免各处自己拼接格式。 */
export type CoupleCertificateCopy = {
  /* ---- 入口 ---- */
  panelTitle: string;
  /** 关系面板入口小字：「在一起第 N 天 · 可保存、可发给 TA」 */
  panelHint: (days: number) => string;
  panelAction: string;
  onboardingTitle: string;
  onboardingHint: string;
  onboardingAction: string;
  /* ---- 弹层 ---- */
  modalTitle: string;
  modalSubtitle: string;
  tabs: { certificate: string; days: string };
  save: string;
  saveBusy: string;
  send: string;
  sendBusy: string;
  savedToast: string;
  saveFailed: string;
  sendFailed: string;
  /** 「已发给〈partnerName〉」 */
  sentToast: (partnerName: string) => string;
  privacyNote: string;
  privacyShort: string;
  closeLabel: string;
  renderFailed: string;
  /** 长名字提示：只给测试与将来需要展示时用，弹层不渲染。 */
  longNameHint: string;
  /* ---- Canvas ---- */
  brandMark: string;
  brandFooter: string;
  certificateTitle: string;
  certificateSubtitle: string;
  /** 「我们于〈日期〉，在泡泡成为彼此的另一半」 */
  certificateStatement: (dateText: string) => string;
  certificateWish: string;
  daysCardTitle: string;
  daysCardSubtitle: string;
  daysCardQuote: string;
  /** 「在一起第」——后面紧跟天数。 */
  boundPrefix: string;
  daysUnit: string;
  serialLabel: string;
  daysSerialLabel: string;
  issueLabel: string;
  anniversaryLabel: string;
  /** 「每年 M 月 D 日」 */
  anniversaryText: (month: number, day: number) => string;
  /** 「从〈2026.11.12〉开始」 */
  boundDateLabel: (dotDate: string) => string;
  sealText: string;
  sealSubText: string;
};

/* ============================================================
   文案
   ============================================================ */

export const COUPLE_CERTIFICATE_COPY: CoupleCertificateCopy = {
  panelTitle: "我们的情侣证书",
  panelHint: (days) => `在一起第 ${days} 天 · 可保存、可发给 TA`,
  panelAction: "查看证书",
  onboardingTitle: "你们的情侣证书已生成",
  onboardingHint: "把第 1 天存下来，以后每一年都能重新领取",
  onboardingAction: "查看我们的证书",

  modalTitle: "我们的情侣证书",
  modalSubtitle: "绑定成功那一刻，它就只属于你们",
  tabs: { certificate: "情侣证书", days: "恋爱天数卡" },
  save: "保存图片",
  saveBusy: "保存中…",
  send: "发给 TA",
  sendBusy: "发送中…",
  savedToast: "证书已保存到本地",
  saveFailed: "保存失败，请重试",
  sendFailed: "发送失败，请再试一次",
  sentToast: (partnerName) => `已发给${partnerName}`,
  privacyNote: "只有你们两个人能看到 · 不会公开到朋友圈或广场",
  privacyShort: "只属于你们两个人",
  closeLabel: "关闭证书",
  renderFailed: "证书加载失败，点这里重试",
  longNameHint: "名字太长时会自动缩小或省略，不会溢出证书",

  brandMark: "泡泡 PAOPAO",
  brandFooter: "泡泡 · 只属于你们两个人的空间",
  certificateTitle: "情侣证书",
  certificateSubtitle: "CERTIFICATE OF LOVE",
  certificateStatement: (dateText) =>
    `我们于 ${dateText}，在泡泡成为彼此的另一半`,
  certificateWish: "愿你们的每一天，都值得被记住",
  daysCardTitle: "恋爱天数卡",
  daysCardSubtitle: "LOVE DAYS",
  daysCardQuote: "每一天，都算数",
  boundPrefix: "在一起第",
  daysUnit: "天",
  serialLabel: "证书编号",
  daysSerialLabel: "卡号",
  issueLabel: "颁发于",
  anniversaryLabel: "纪念日",
  anniversaryText: (month, day) => `每年 ${month} 月 ${day} 日`,
  boundDateLabel: (dotDate) => `从 ${dotDate} 开始`,
  sealText: "泡泡",
  sealSubText: "PAOPAO",
};

/* ============================================================
   两种样式
   ============================================================ */

export const COUPLE_CERTIFICATE_VARIANTS: readonly CoupleCertificateVariantSpec[] = [
  {
    id: "certificate",
    label: COUPLE_CERTIFICATE_COPY.tabs.certificate,
    englishLabel: COUPLE_CERTIFICATE_COPY.certificateSubtitle,
    width: 1200,
    height: 800,
    exportScale: 2,
    fileNamePrefix: "泡泡情侣证书",
  },
  {
    id: "days",
    label: COUPLE_CERTIFICATE_COPY.tabs.days,
    englishLabel: COUPLE_CERTIFICATE_COPY.daysCardSubtitle,
    width: 900,
    height: 1200,
    exportScale: 2,
    fileNamePrefix: "泡泡恋爱天数卡",
  },
];

export function coupleCertificateVariant(
  id: CoupleCertificateVariant,
): CoupleCertificateVariantSpec {
  return (
    COUPLE_CERTIFICATE_VARIANTS.find((variant) => variant.id === id) ??
    COUPLE_CERTIFICATE_VARIANTS[0]
  );
}

/* ============================================================
   数据推导
   ============================================================ */

/**
 * 证书需要的字段是 RelationshipState 的子集：shared 层不 import app 的 types，
 * 但结构上足以接收客户端与服务端各自的 RelationshipState 结构。
 */
export type CoupleCertificateRelationship = {
  active?: boolean;
  mode?: string | null;
  bindingId?: string | null;
  since?: number | null;
  days?: number | null;
  anniversary?: string | null;
  theme?: string | null;
  partner?: { id: string; name: string } | null;
};

/** 只有「已生效 + 情侣模式 + 有另一半」才允许生成证书。 */
export function isCoupleCertificateEligible(
  rel: CoupleCertificateRelationship | null | undefined,
): boolean {
  if (!rel) return false;
  return rel.active === true && rel.mode === "couple" && Boolean(rel.partner?.id);
}

/** FNV-1a 32 位：把任意字符串折成 8 位大写十六进制，同一输入永远同一结果。 */
function foldToHex(source: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < source.length; index += 1) {
    hash ^= source.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).toUpperCase().padStart(8, "0");
}

function formatSerialDigits(digits: string): string {
  const clean = digits.padStart(8, "0").slice(-8);
  return `PP-${clean.slice(0, 4)}-${clean.slice(4)}`;
}

/**
 * 稳定证书编号 `PP-XXXX-XXXX`。
 *
 * 真实 bindingId 是 `b_` + uuid：去掉下划线后就是 33 位字母数字，取最后 8 位
 * 恰好是 uuid 尾部 8 个十六进制字符，双方拿同一段关系读到的编号天然一致。
 * 长度不足 8（老数据 / 测试数据）时用 since + partner.id 折叠补足——同一段关系
 * 里 since 与 partner 不变，所以补出来的编号仍然稳定。
 */
export function coupleCertificateSerial(
  rel: CoupleCertificateRelationship,
): string {
  const raw = String(rel?.bindingId ?? "")
    .replace(/[^0-9A-Za-z]/g, "")
    .toUpperCase();
  const tail = raw.slice(-8);
  if (/^[0-9A-F]{8}$/.test(tail)) return formatSerialDigits(tail);
  // bindingId 有 8 位以上但不是纯十六进制（理论上不该发生）：只按 bindingId 折叠，
  // 保证和 since / partner 无关、永远稳定。
  if (raw.length >= 8) return formatSerialDigits(foldToHex(raw));
  // 不足 8 位：先保留 bindingId 里的十六进制字符，再用 since + partner.id
  // 折叠出的十六进制补足到 8 位——同一段关系里两个输入都不变，编号永远一致。
  const seed = `${raw}|${rel?.since ?? ""}|${rel?.partner?.id ?? ""}`;
  const merged = `${raw.replace(/[^0-9A-F]/g, "")}${foldToHex(seed)}`.slice(0, 8);
  return formatSerialDigits(merged);
}

/** 「在一起第 N 天」：服务端算好的 days 优先；缺失 / 0 / 负数一律按第 1 天。 */
export function coupleCertificateDays(
  rel: CoupleCertificateRelationship,
): number {
  const days = rel?.days;
  if (typeof days !== "number" || !Number.isFinite(days) || days < 1) return 1;
  return Math.floor(days);
}

/** 绑定日期：since 缺失 / 非法时用当前时间兜底。 */
export function coupleCertificateBoundDate(
  rel: CoupleCertificateRelationship,
  now: number = Date.now(),
): Date {
  const since = rel?.since;
  if (typeof since === "number" && Number.isFinite(since) && since > 0) {
    return new Date(since);
  }
  return new Date(Number.isFinite(now) ? now : Date.now());
}

/** 纪念日文案「每年 M 月 D 日」；没有 / 非法日期返回 null。 */
export function coupleCertificateAnniversaryText(
  rel: CoupleCertificateRelationship,
): string | null {
  const raw = typeof rel?.anniversary === "string" ? rel.anniversary.trim() : "";
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  // 校验真实存在：排除 2026-02-30 / 2026-13-01 这类非法日期。
  const date = new Date(year, month - 1, day);
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  ) {
    return null;
  }
  return COUPLE_CERTIFICATE_COPY.anniversaryText(month, day);
}

/** 中文日期：2026 年 11 月 12 日（Canvas 主陈述用，全角标点 + 半角数字）。 */
export function formatCertificateDateCn(ts: number): string {
  const date = new Date(Number.isFinite(ts) ? ts : Date.now());
  return `${date.getFullYear()} 年 ${date.getMonth() + 1} 月 ${date.getDate()} 日`;
}

/** 点分日期：2026.11.12（文件名把 `.` 换成 `-`）。 */
export function formatCertificateDateDot(ts: number): string {
  const date = new Date(Number.isFinite(ts) ? ts : Date.now());
  return `${date.getFullYear()}.${date.getMonth() + 1}.${date.getDate()}`;
}

/* ============================================================
   文件名
   ============================================================ */

/** 文件名里名字的最大字符数（Unicode 字符，不是 UTF-16 单元）。 */
const FILE_NAME_PART_MAX = 12;

/** 文件名非法字符 + 空白 / 换行统一换成 `-`，避免下载时被系统截断或报错。 */
function sanitizeFileNamePart(name: string): string {
  const cleaned = Array.from(String(name ?? ""))
    .slice(0, FILE_NAME_PART_MAX)
    .join("")
    .replace(/[\\/:*?"<>|\s]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^-+|-+$/g, "");
  // 极端情况（名字全是非法字符）：给一个占位，文件名不会变成 `证书--2026-11-12.png`。
  return cleaned || "TA";
}

/** 下载文件名：泡泡情侣证书-林一×苏晚-2026-11-12.png */
export function coupleCertificateFileName(
  variant: CoupleCertificateVariant,
  meName: string,
  partnerName: string,
  now: number = Date.now(),
): string {
  const spec = coupleCertificateVariant(variant);
  const me = sanitizeFileNamePart(meName);
  const partner = sanitizeFileNamePart(partnerName);
  const date = formatCertificateDateDot(now).replace(/\./g, "-");
  return `${spec.fileNamePrefix}-${me}×${partner}-${date}.png`;
}
