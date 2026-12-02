/**
 * 关系承接（Relationship Handover）：解除关系后，用正常模式把「这段关系」接住。
 *
 * 背景（01_产品与开发计划 §1.2）：情侣产品的天然生命周期是「分手 / 结婚 / 换机」。
 * 以前解除情侣绑定后，绑定行变成 unbound 就再也没人读：情侣空间、天数、纪念日
 * 直接消失，用户在正常模式里除了空白什么都没有。这个文件定义「承接」的产品契约：
 *
 * 1. **解除要有原因**（分手 / 结婚 / 换机 / 其他），不同原因给不同的文案与下一步；
 * 2. **正常模式承接**：解除后双方仍然是正常模式好友（聊天记录 / 文件 / 通话都在），
 *    已读回执关闭，关系收进「关系档案」，默认保留 30 天，任一方可以提前删除；
 * 3. **承接码**：档案或生效中的关系可以生成一张 24 小时有效的承接码，
 *    对方（或换号后的新账号）输入后，新关系会带上原来的开始时间与已走天数，
 *    也就是「天数继续」，而不是从第 1 天重新开始；
 * 4. **结婚承接**：情侣模式 -> 家人模式的定向承接（reason=marriage），
 *    把情侣阶段收进档案，天数和纪念日延续；
 * 5. **换机承接**：档案存在服务端（跟着账号走），同一账号在新设备登录自动恢复；
 *    换新账号时用承接码接回。
 *
 * 本文件是承接功能的唯一文案 / 规则 / 纯函数来源：服务端算档案与承接快照、
 * 客户端渲染承接卡与档案卡、测试断言都从这里取，不写死第二份。
 */

import type {
  CustomRelationshipSnapshot,
  RelationshipMode,
} from "./relationships.ts";

/** 解除关系的四种用户可选原因；`other` 也是老客户端 / 非情侣模式的兜底。 */
export type RelationshipHandoverReason =
  | "breakup"
  | "marriage"
  | "device"
  | "other";

export type RelationshipHandoverReasonSpec = {
  id: RelationshipHandoverReason;
  /** 解除原因选择卡上的短名：分手 / 结婚 / 换机 / 其他。 */
  label: string;
  /** 选择卡上的一句说明。 */
  hint: string;
  /** 二次确认的标题。 */
  confirmTitle: string;
  /** 二次确认的正文：解除后会发生什么。 */
  confirmNote: string;
  /** 解除成功后的 toast（客户端直接用）。 */
  toast: string;
  /** 关系档案上的原因 chip。 */
  archiveChip: string;
  /** 关系档案卡片上的一句说明。 */
  archiveNote: string;
  /** 档案卡上的主按钮文案（接回 / 转为家人 / 生成承接码）。 */
  archiveAction: string;
};

/**
 * 解除原因目录。顺序 = 面板里的展示顺序，第一个是默认选中项。
 * 文案口径：分手是「结束」，结婚是「阶段完成、可以接着走」，换机是「技术上不丢」。
 */
export const HANDOVER_REASONS: readonly RelationshipHandoverReasonSpec[] = [
  {
    id: "breakup",
    label: "分手",
    hint: "回到正常模式，仍是好友；关系档案保留 30 天",
    confirmTitle: "分手后，关系回到正常模式",
    confirmNote:
      "聊天记录、文件和通话记录都不会丢；已读回执立即关闭，情侣空间收进「关系档案」、保留 30 天。7 天内不能和同一个人重新绑定同一模式。",
    toast: "已回到正常模式，关系档案保留 30 天",
    archiveChip: "已分手",
    archiveNote: "这段关系已经结束，档案保留 30 天",
    archiveAction: "接回这段关系",
  },
  {
    id: "marriage",
    label: "结婚",
    hint: "不是分手：可以转为家人模式，天数延续",
    confirmTitle: "结婚不是分手，关系可以接着走",
    confirmNote:
      "解除情侣模式后先回到正常模式；双方用承接码确认后转为家人模式，在一起的天数和纪念日都会延续。在那之前，聊天记录与关系档案都保留。",
    toast: "已回到正常模式；可以转为家人模式，天数延续",
    archiveChip: "已结婚",
    archiveNote: "恋爱阶段已完成，可以转为家人模式继续",
    archiveAction: "转为家人模式",
  },
  {
    id: "device",
    label: "换机",
    hint: "换手机 / 换号不丢关系；档案跟着账号走",
    confirmTitle: "换机不会丢掉这段关系",
    confirmNote:
      "关系档案跟着账号走：同一账号在新设备登录会自动恢复；如果是换新账号，让 TA 生成一张承接码，你在新账号里输入就能接回原来的天数。",
    toast: "换机保留：关系档案跟着账号走",
    archiveChip: "换机保留",
    archiveNote: "换机保留：新设备登录自动恢复，新账号可用承接码接回",
    archiveAction: "生成承接码",
  },
  {
    id: "other",
    label: "其他",
    hint: "回到正常模式，关系档案保留 30 天",
    confirmTitle: "解除后回到正常模式",
    confirmNote:
      "聊天记录、文件和通话记录都不会丢；已读回执立即关闭，情侣空间收进「关系档案」、保留 30 天。7 天内不能和同一个人重新绑定同一模式。",
    toast: "已回到正常模式，关系档案保留 30 天",
    archiveChip: "已解除",
    archiveNote: "这段关系已经结束，档案保留 30 天",
    archiveAction: "接回这段关系",
  },
];

export const DEFAULT_HANDOVER_REASON: RelationshipHandoverReason = "breakup";

const HANDOVER_REASON_IDS: readonly RelationshipHandoverReason[] =
  HANDOVER_REASONS.map((reason) => reason.id);

export function isHandoverReason(
  value: unknown,
): value is RelationshipHandoverReason {
  return (
    typeof value === "string" &&
    HANDOVER_REASON_IDS.includes(value as RelationshipHandoverReason)
  );
}

/** 归一：未知 / 历史值（admin / blocked / 空）统一按「其他」展示。 */
export function handoverReason(value: unknown): RelationshipHandoverReason {
  return isHandoverReason(value) ? value : "other";
}

export function handoverReasonSpec(
  value: unknown,
): RelationshipHandoverReasonSpec {
  const id = handoverReason(value);
  return HANDOVER_REASONS.find((reason) => reason.id === id) ?? HANDOVER_REASONS[0];
}

/* ══════════════════════════ 时间 / 档案规则 ══════════════════════════ */

const DAY_MS = 24 * 60 * 60 * 1000;

/** 关系档案默认保留 30 天；和解绑确认文案里的「归档 30 天」一致。 */
export const ARCHIVE_TTL_DAYS = 30;
export const ARCHIVE_TTL_MS = ARCHIVE_TTL_DAYS * DAY_MS;

/** 承接码有效期：和邀请码一样 24 小时。 */
export const HANDOVER_CODE_TTL_MS = DAY_MS;

/** 承接码长度 / 字母表（和邀请码的 6 位大写码一致，输入框复用同一套样式）。 */
export const HANDOVER_CODE_LENGTH = 6;

export function archiveExpiresAt(unboundAt: number): number {
  return unboundAt + ARCHIVE_TTL_MS;
}

/** 档案还剩几天自动清除；已过期返回 0。 */
export function archiveDaysLeft(unboundAt: number, now = Date.now()): number {
  const expiresAt = archiveExpiresAt(unboundAt);
  if (expiresAt <= now) return 0;
  return Math.ceil((expiresAt - now) / DAY_MS);
}

export function isArchiveExpired(unboundAt: number, now = Date.now()): boolean {
  return archiveExpiresAt(unboundAt) <= now;
}

/**
 * 档案里的「在一起 N 天」：从开始时间（纪念日零点或绑定时间）算到解除时刻。
 * 和 getRelationshipState 的 daysSince 口径一致：当天算第 1 天。
 */
export function handoverDays(
  since: number,
  endedAt: number,
): number {
  const start = Number(since);
  const end = Number(endedAt);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return 1;
  return Math.max(1, Math.floor((end - start) / DAY_MS) + 1);
}

/** YYYY-MM-DD，按中国时区渲染（+08，无夏令时）。 */
export function formatHandoverDate(timestamp: number): string {
  const value = Number(timestamp);
  if (!Number.isFinite(value)) return "";
  const shifted = new Date(value + 8 * 60 * 60 * 1000);
  return shifted.toISOString().slice(0, 10);
}

/** 把 YYYY-MM-DD 的日期（按 +08 零点）解析成毫秒时间戳；非法返回 null。 */
export function parseHandoverDate(value: unknown): number | null {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return null;
  }
  const parsed = Date.parse(`${value}T00:00:00+08:00`);
  return Number.isFinite(parsed) ? parsed : null;
}

/* ══════════════════════════ 数据类型 ══════════════════════════ */

/** 档案里展示的对方（只含渲染需要的字段；备注名以当前查看者视角返回）。 */
export type RelationshipArchivePartner = {
  id: string;
  name: string;
  avatarColor: string;
  avatarUrl?: string;
  remark?: string;
  nickname?: string;
};

/**
 * 一段已归档的关系。由服务端从 unbound 的 couple_bindings + couple_settings 计算，
 * 双方各自视角返回（对方名字按自己的备注），字段够面板直接渲染，不需要二次请求。
 */
export type RelationshipArchive = {
  /** 原绑定行的 id；「删除档案」「承接」都用它。 */
  id: string;
  /** 归档时的关系模式（couple / bro / bestie / family / c_xxx）。 */
  mode: RelationshipMode;
  /** 自建关系的快照（内置模式没有）。 */
  custom?: CustomRelationshipSnapshot;
  partner: RelationshipArchivePartner | null;
  /** 原来关系的开始时间（纪念日 / 绑定时间，毫秒）。 */
  since: number;
  /** 到解除那一刻，这段关系走了多少天（>=1）。 */
  days: number;
  /** 开始日期 YYYY-MM-DD（中国时区）。 */
  startDate: string;
  /** 解除时间（毫秒）。 */
  endedAt: number;
  /** 解除日期 YYYY-MM-DD（中国时区）。 */
  endDate: string;
  /** 档案自动清除时间（endedAt + 30 天）。 */
  expiresAt: number;
  /** 还剩几天自动清除（>=1；过期档案不会下发）。 */
  daysLeft: number;
  /** 解除原因（未知 / 历史值归一成 other）。 */
  reason: RelationshipHandoverReason;
  /** 归档时的主题 id。 */
  theme: string;
  /** 归档时的纪念日 YYYY-MM-DD。 */
  anniversary?: string;
  /** 归档时的已读回执开关。 */
  readReceipts: boolean;
  /** 是否已经被承接成新的关系（档案保留但不再提供「接回」）。 */
  handedOver: boolean;
  /** 承接成的新关系模式（handedOver 时有）。 */
  handedOverToMode?: RelationshipMode;
};

/**
 * 一段由承接产生的新关系上的历史快照（RelationshipState.handover）。
 * 客户端据此显示「承接自情侣关系 · 第 N 天接着走」，不依赖已删除的档案行。
 */
export type RelationshipHandoverSnapshot = {
  /** 承接来源的旧绑定 id（档案 id 或刚才被换掉的 active 绑定 id）。 */
  fromBindingId: string;
  fromMode: RelationshipMode;
  /** 旧模式的短名（情侣 / 兄弟 / 闺蜜 / 家人 / 自建短名），用于拼文案。 */
  fromModeLabel: string;
  /** 承接原因（marriage = 结婚转家人，device = 换机，breakup/other = 复合接回）。 */
  reason: RelationshipHandoverReason;
  /** 旧关系的开始时间（新关系的 since / 纪念日就以它为锚，保证天数延续）。 */
  since: number;
  /** 承接时旧关系已经走了多少天。 */
  days: number;
};

/** 生成承接码接口的返回。 */
export type RelationshipHandoverInvite = {
  code: string;
  expiresAt: number;
  /** 承接后的模式。 */
  mode: RelationshipMode;
  /** 承接前的模式。 */
  fromMode: RelationshipMode;
  reason: RelationshipHandoverReason;
};

/* ══════════════════════════ 文案 ══════════════════════════ */

/**
 * 承接相关 UI 文案（面板 / 档案卡 / 承接卡）。客户端直接引用，不在组件里写第二份；
 * 服务端只在错误文案与系统消息里用本文件里的函数。
 */
export const HANDOVER_COPY = {
  /** 面板里的承接卡标题。 */
  cardTitle: "关系承接",
  cardHint: "分开、结婚、换机，关系都能接着走",
  /** 关系档案卡。 */
  archiveTitle: "关系档案",
  archiveHint: "已归档 · 30 天后自动清除 · 任一方可提前删除",
  archiveRange: (startDate: string, endDate: string) =>
    `${startDate} — ${endDate}`,
  archiveDays: (days: number) => `在一起 ${days} 天`,
  archiveCountdown: (daysLeft: number) => `${daysLeft} 天后自动清除`,
  archiveHandedOver: "已承接成新的关系",
  archiveHandedOverTo: (label: string) => `已承接为${label}`,
  handedOverBadge: "已承接",
  /** 承接码。 */
  codeLabel: "承接码",
  codeExpireHint: "24 小时内有效",
  codeCopyDone: "承接码已复制",
  restoreCodeHint:
    "把这串承接码发给 TA；TA 在「关系承接」里输入、双方确认后，关系就接回来了，天数接着走。",
  restoreDone: "关系已接回，天数接着走",
  /** 删除档案。 */
  deleteLabel: "删除档案",
  deleteConfirm:
    "删除后你们双方都看不到这段关系档案，也无法恢复（新的关系不受影响）。确定吗？",
  deleteCancel: "先留着",
  deleteDone: "关系档案已删除",
  deleteConfirmButton: "确定删除",
  /** 正常模式承接说明（解除后展示）。 */
  normalTitle: "正常模式",
  normalNote:
    "已回到正常模式：聊天记录、文件和通话记录都在；不显示已读；关系档案保留 30 天。",
  deviceNote:
    "换机不影响关系：档案跟着账号走，同一账号在新设备登录会自动恢复；换新账号时用承接码接回。",
  /** 结婚承接（情侣 -> 家人）。 */
  marriageTitle: "我们结婚了",
  marriageNote:
    "转为家人模式：在一起的天数和纪念日都会延续，情侣阶段收进关系档案。",
  marriageGenerate: "生成承接码",
  marriageGenerateBusy: "生成中…",
  marriageGenerated: "承接码已生成，让 TA 在「关系承接」里输入",
  marriageCodeHint:
    "24 小时内有效；TA 输入并确认后，双方一起换成家人模式，天数继续。",
  /** 输入承接码（已绑定的关系里也能用）。 */
  acceptTitle: "承接 TA 的关系",
  acceptHint: "输入 TA 给你的承接码，双方确认后接回原来的天数",
  acceptPlaceholder: "输入 6 位承接码",
  acceptButton: "确认承接",
  acceptBusy: "承接中…",
  acceptDone: "已承接，天数接着走",
  /** 生效关系上的承接小标。 */
  badge: (fromModeLabel: string) => `承接自${fromModeLabel}关系`,
  timeline: (fromModeLabel: string, days: number) =>
    `之前是${fromModeLabel} · 第 ${days} 天，现在接着往下走`,
  /** 错误文案（服务端与客户端同文案）。 */
  errors: {
    unknownReason: "未知的解除原因",
    archiveNotFound: "没有找到这段关系档案",
    archiveExpired: "这段关系档案已经过期",
    handoverNotFound: "没有找到可以承接的关系",
    handoverOnlyCouple: "只有情侣关系可以承接为家人关系",
    handoverSameMode: "承接后的关系模式不能和原来一样",
    handoverPairActive: "你们已经有一段关系了，先解除再承接",
    handoverCodeInvalid: "承接码无效或已过期",
    handoverBlocked: "你们之间暂时无法承接",
    handoverSelf: "不能和自己承接",
    handoverModeTakenSelf: (label: string) => `你已经有一段${label}关系了`,
    handoverModeTakenPeer: (label: string) => `对方已经有一段${label}关系了`,
    handoverAi: "AI 助手不能承接关系",
  },
} as const;

/**
 * 解除关系后写进会话的系统消息。`shortLabel` 是这段关系在 registry 里的短名
 * （情侣 / 兄弟 / 闺蜜 / 家人 / 自建短名），保证兄弟解除不会写成「情侣关系已结束」。
 */
export function handoverSystemMessage(
  reason: RelationshipHandoverReason,
  shortLabel: string,
): string {
  switch (reason) {
    case "marriage":
      return `${shortLabel}阶段已完成，回到正常模式。可以转为家人模式，天数延续。`;
    case "device":
      return `${shortLabel}关系已解除（换机保留）。关系档案跟着账号走，新设备登录会自动恢复。`;
    case "breakup":
      return `${shortLabel}关系已结束，回到正常模式。聊天记录和关系档案都保留着。`;
    default:
      return `${shortLabel}关系已解除，回到正常模式。聊天记录和关系档案都保留着。`;
  }
}

/** 承接完成后的系统消息（会话里）：「情侣 -> 家人，第 N 天接着走」。 */
export function handoverSystemMessageDone(
  fromModeLabel: string,
  toModeLabel: string,
  days: number,
): string {
  return `承接成功：${fromModeLabel} · 第 ${days} 天起，转为${toModeLabel}关系，天数继续。`;
}
