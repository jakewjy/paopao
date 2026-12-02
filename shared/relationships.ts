/**
 * 关系模式目录：情侣 / 兄弟 / 闺蜜 / 家人 + 用户自建关系，前后端共用。
 *
 * 以前「情侣绑定」是写死的一套文案和一套玫瑰主题色。加入兄弟、闺蜜、家人之后，
 * 绑定的数据结构和接口保持不变，只是多了一个 `mode`；具体叫什么、什么颜色、
 * 默认开不开已读、纪念日叫什么，全部从这里取。
 *
 * 第二轮（自定义关系）：内置四种之外，用户可以用「名字 + 图标 + 颜色」自己造一种关系，
 * 通过邀请码和对方绑定。自建关系的 id 由服务端生成（`c_` + uuid），定义存在
 * relationship_modes 表；绑定时把 label / icon / color 快照进 couple_bindings，
 * 双方读同一份快照，即使发起人后来删掉模板也不会让已绑定的对话框失去名称和配色。
 *
 * 本文件仍然是**唯一文案 / 颜色 / 图标 / 校验来源**：
 * 服务端校验主题 / 图标 / 颜色 / 模式、客户端渲染面板、聊天配色、测试断言都从这里取。
 *
 * 约束：一个用户可以同时拥有每種内置模式各 1 段关系，自建关系每种最多 1 段；
 * 同一个人之间只能有一段关系（想换模式需要先解除再重新绑定）。
 */

export type BuiltinRelationshipMode = "couple" | "bro" | "bestie" | "family";

/**
 * 关系模式 id：
 * - 内置四种：couple / bro / bestie / family；
 * - 用户自建：`c_` + uuid，定义在该用户的 relationship_modes 里。
 */
export type RelationshipMode = BuiltinRelationshipMode | (string & {});

/** 内置模式的固定顺序，也是面板卡片 / 列表 / 排序的展示顺序。 */
export const BUILTIN_RELATIONSHIP_MODES: readonly BuiltinRelationshipMode[] = [
  "couple",
  "bro",
  "bestie",
  "family",
];

/**
 * 关系图标：必须是 app/src/components/Icon.tsx 里存在的 IconName。
 * 前四个是四种内置关系的专属图标（第二轮重新画过），后面是自建关系可选的图标库。
 */
export type RelationshipModeIcon =
  | "bondHeart"
  | "bondCheers"
  | "bondStars"
  | "bondHome"
  | "star"
  | "moon"
  | "sun"
  | "crown"
  | "paw"
  | "flower"
  | "leaf"
  | "coffee"
  | "luggage"
  | "mountain"
  | "book"
  | "rocket"
  | "fire"
  | "dice"
  | "wave"
  | "music"
  | "gamepad"
  | "camera";

export type RelationshipIconOption = {
  id: RelationshipModeIcon;
  label: string;
};

/** 自建关系图标选择器里的图标（和 Icon.tsx 一一对应）。 */
export const RELATIONSHIP_ICON_OPTIONS: readonly RelationshipIconOption[] = [
  { id: "bondHeart", label: "心意" },
  { id: "bondCheers", label: "碰杯" },
  { id: "bondStars", label: "并肩" },
  { id: "bondHome", label: "小窝" },
  { id: "star", label: "星星" },
  { id: "moon", label: "月亮" },
  { id: "sun", label: "太阳" },
  { id: "crown", label: "皇冠" },
  { id: "paw", label: "爪印" },
  { id: "flower", label: "小花" },
  { id: "leaf", label: "叶子" },
  { id: "coffee", label: "咖啡" },
  { id: "luggage", label: "旅行" },
  { id: "mountain", label: "远方" },
  { id: "book", label: "书页" },
  { id: "rocket", label: "火箭" },
  { id: "fire", label: "火焰" },
  { id: "dice", label: "骰子" },
  { id: "wave", label: "击掌" },
  { id: "music", label: "音乐" },
  { id: "gamepad", label: "游戏" },
  { id: "camera", label: "相机" },
];

/** 关系主色候选：内置模式用前四个，自建关系从这里挑。 */
export type RelationshipColorOption = {
  id: string;
  label: string;
  color: string;
};

export const RELATIONSHIP_COLOR_OPTIONS: readonly RelationshipColorOption[] = [
  { id: "rose", label: "玫瑰", color: "#D23662" },
  { id: "coral", label: "珊瑚", color: "#E2582F" },
  { id: "amber", label: "琥珀", color: "#D98324" },
  { id: "gold", label: "麦金", color: "#A88612" },
  { id: "forest", label: "森林", color: "#2F8F5B" },
  { id: "teal", label: "青碧", color: "#0F8C9E" },
  { id: "sky", label: "晴空", color: "#1F7ECF" },
  { id: "indigo", label: "靛蓝", color: "#3E63DD" },
  { id: "violet", label: "紫罗兰", color: "#9333EA" },
  { id: "plum", label: "梅子", color: "#B23FAE" },
  { id: "slate", label: "石墨", color: "#5B6B7C" },
  { id: "cocoa", label: "可可", color: "#8A5A3B" },
];

export type RelationshipTheme = {
  /** 稳定 id，存进数据库、写进 `.chat[data-theme]`。 */
  id: string;
  label: string;
  /** 主强调色：聊天气泡、面板 hero、关系 chip。 */
  color: string;
  /** 深一档的强调色，用于渐变 / hover。 */
  accent2: string;
};

export type RelationshipModeDefinition = {
  id: RelationshipMode;
  /** 完整名称，用于标题、设置页：情侣模式。 */
  label: string;
  /** 简称，用于 chip、toast、按钮：情侣 / 兄弟 / 闺蜜 / 家人。 */
  shortLabel: string;
  /** 右侧信息栏标题 / 聊天头部状态：我们的空间 / 兄弟空间。 */
  spaceLabel: string;
  /** 会话列表小 chip 的 title：情侣绑定 / 兄弟关系。 */
  chipLabel: string;
  /** 面板眉题，沿用全站的英文小标题风格。 */
  eyebrow: string;
  icon: RelationshipModeIcon;
  /** 模式主色（面板 hero 光晕、选中态、聊天气泡）。 */
  accent: string;
  /** 模式浅色底，用于未选中卡片 / 空状态。 */
  softAccent: string;
  /** 未绑定面板里模式卡片的一句说明。 */
  pickerHint: string;
  /** 未绑定 hero 的主标题。 */
  tagline: string;
  /** 未绑定 hero 的说明。 */
  description: string;
  /** 「邀请对方」卡片的小字。 */
  inviteHint: string;
  /** 绑定后的天数：在一起的第 N 天 / 并肩的第 N 天。 */
  dayLabel: (days: number) => string;
  /** 聊天头部状态：情侣空间 · 第 30 天。 */
  chatStatus: (days: number) => string;
  /** 空聊天页的第一句。 */
  startHint: string;
  /** 绑定时的默认已读回执开关（只有情侣默认开）。 */
  readReceiptsDefault: boolean;
  /** 已读回执卡片的小字。 */
  readReceiptsHint: string;
  /** 已读回执卡片的说明。 */
  readReceiptsNote: string;
  /** 主题卡片标题：我们的主题 / 专属配色。 */
  themeTitle: string;
  /** 主题卡片小字。 */
  themeHint: string;
  /** 共同的日期：纪念日 / 结拜日 / 相识日 / 家庭日。 */
  anniversaryLabel: string;
  /** 日期卡片小字。 */
  anniversaryHint: string;
  /** 「边界感」卡片标题。 */
  boundaryTitle: string;
  /** 「边界感」卡片小字。 */
  boundaryHint: string;
  /** 「边界感」卡片正文。 */
  boundaryNote: string;
  /** 解除绑定按钮文案。 */
  unbindLabel: string;
  /** 解除绑定二次确认正文。 */
  unbindConfirm: string;
  /** 绑定成功时的系统消息（不带名字）。 */
  systemBind: string;
  /** 解除绑定时的系统消息。 */
  systemUnbind: string;
  /** 可选配色，至少 3 套；第一套是默认。 */
  themes: readonly RelationshipTheme[];
  /** 自建关系标记：面板给这类模式卡加「自定义」小标，并允许改名 / 换图标。 */
  custom?: boolean;
};

/* ============================================================
   颜色工具：自建关系只有「一个主色」，其余颜色派生出来，
   保证前端不需要为每个自定义颜色再写一条 CSS。
   ============================================================ */

function clampChannel(value: number): number {
  return Math.max(0, Math.min(255, Math.round(value)));
}

function parseHexColor(value: string): [number, number, number] {
  const match = /^#?([0-9a-f]{6})$/i.exec(value.trim());
  if (!match) return [0, 0, 0];
  const int = Number.parseInt(match[1], 16);
  return [(int >> 16) & 255, (int >> 8) & 255, int & 255];
}

function toHexColor(rgb: [number, number, number]): string {
  return `#${rgb
    .map((channel) => clampChannel(channel).toString(16).padStart(2, "0"))
    .join("")
    .toUpperCase()}`;
}

/** 把颜色按比例和 `mixWith` 混合（t=0 取 color，t=1 取 mixWith）。 */
export function mixRelationshipColor(
  color: string,
  mixWith: string,
  t: number,
): string {
  const ratio = Math.max(0, Math.min(1, t));
  const a = parseHexColor(color);
  const b = parseHexColor(mixWith);
  return toHexColor([
    a[0] + (b[0] - a[0]) * ratio,
    a[1] + (b[1] - a[1]) * ratio,
    a[2] + (b[2] - a[2]) * ratio,
  ]);
}

/** 自建关系的浅色底：和白色混合 88%，浅色主题下当装饰底，深色主题下只做微光。 */
export function softRelationshipColor(color: string): string {
  return mixRelationshipColor(color, "#FFFFFF", 0.88);
}

/** 自建关系的亮一档颜色：和白色混合 26%，用于渐变 / 图标章的高光。 */
export function brightRelationshipColor(color: string): string {
  return mixRelationshipColor(color, "#FFFFFF", 0.26);
}

/** 深一档：用于描边 / 强调文字，保证浅色底上的对比度。 */
export function deepRelationshipColor(color: string): string {
  return mixRelationshipColor(color, "#1D1D1F", 0.18);
}

const BUILTIN_ICON_IDS = new Set<string>(RELATIONSHIP_ICON_OPTIONS.map((item) => item.id));
const BUILTIN_COLORS = new Set<string>(RELATIONSHIP_COLOR_OPTIONS.map((item) => item.color));
const BUILTIN_COLOR_BY_ID = new Map(
  RELATIONSHIP_COLOR_OPTIONS.map((option) => [option.id, option] as const),
);

export function isRelationshipModeIcon(value: unknown): value is RelationshipModeIcon {
  return typeof value === "string" && BUILTIN_ICON_IDS.has(value);
}

/** 自建关系只能从候选色板里选，避免任意色值把深浅主题对比度搞坏。 */
export function isRelationshipModeColor(value: unknown): value is string {
  return typeof value === "string" && BUILTIN_COLORS.has(value.toUpperCase());
}

export function relationshipColorOption(value: unknown): RelationshipColorOption | undefined {
  return typeof value === "string" ? BUILTIN_COLOR_BY_ID.get(value) : undefined;
}

/** 图标 / 颜色非法时回落到第一个候选项，旧数据不会把界面炸掉。 */
export function normalizeRelationshipIcon(value: unknown): RelationshipModeIcon {
  return isRelationshipModeIcon(value) ? value : RELATIONSHIP_ICON_OPTIONS[0].id;
}

export function normalizeRelationshipColor(value: unknown): string {
  return isRelationshipModeColor(value)
    ? value.toUpperCase()
    : RELATIONSHIP_COLOR_OPTIONS[0].color;
}

/* ============================================================
   自建关系
   ============================================================ */

/** 绑定行里保存的自建关系快照：双方都按这同一份快照渲染。 */
export type CustomRelationshipSnapshot = {
  label: string;
  icon: RelationshipModeIcon;
  color: string;
};

/** 用户自己创建的一种关系（模板，可重复用来邀请不同的人）。 */
export type CustomRelationshipMode = {
  id: string;
  label: string;
  icon: RelationshipModeIcon;
  color: string;
};

/** 自建关系名称长度（按 Unicode 字符数）；服务端和输入框共用。 */
export const CUSTOM_RELATIONSHIP_LABEL_MAX = 6;
export const CUSTOM_RELATIONSHIP_LABEL_MIN = 1;
/** 每人最多创建 6 种自建关系（连同 4 种内置，最多 10 段关系）。 */
export const CUSTOM_RELATIONSHIP_LIMIT = 6;

/** 不能和内置模式的简称重名，否则面板上会出现两个「家人」。 */
export const RESERVED_RELATIONSHIP_LABELS: readonly string[] = [
  "情侣",
  "兄弟",
  "闺蜜",
  "家人",
];

const LABEL_PATTERN = /^[\p{L}\p{N}·._+\-]{1,6}$/u;

/** 名称合法性：1-6 个字符，中文 / 字母 / 数字 / · . _ + -，不允许空白和表情。 */
export function isValidCustomRelationshipLabel(value: unknown): value is string {
  return typeof value === "string" && LABEL_PATTERN.test(value);
}

/** 输入框侧的统一清洗（去首尾空白、压缩全角空格）。 */
export function normalizeCustomRelationshipLabel(value: unknown): string {
  return typeof value === "string"
    ? value.trim().replace(/\u3000/g, "").replace(/\s+/g, "")
    : "";
}

/** 自建关系 id 形状：`c_` + 32 位以上小写字母数字 / 连字符（服务端 uuid）。 */
export function isCustomRelationshipMode(value: unknown): value is string {
  return typeof value === "string" && /^c_[0-9a-z-]{8,64}$/.test(value);
}

export function isBuiltinRelationshipMode(
  value: unknown,
): value is BuiltinRelationshipMode {
  return (
    value === "couple" ||
    value === "bro" ||
    value === "bestie" ||
    value === "family"
  );
}

export function isRelationshipMode(value: unknown): value is RelationshipMode {
  return isBuiltinRelationshipMode(value) || isCustomRelationshipMode(value);
}

/** 内置模式在列表里的排序位；自建关系排在所有内置模式之后。 */
export function relationshipModeRank(mode: unknown): number {
  const index = BUILTIN_RELATIONSHIP_MODES.indexOf(
    mode as BuiltinRelationshipMode,
  );
  return index === -1 ? BUILTIN_RELATIONSHIP_MODES.length : index;
}

/** 自建关系的三套配色：首选用户挑的颜色，另外两套是通用深色 / 中性色。 */
function customRelationshipThemes(
  color: string,
): readonly RelationshipTheme[] {
  const option = RELATIONSHIP_COLOR_OPTIONS.find(
    (item) => item.color === color,
  );
  return [
    {
      id: "custom",
      label: option?.label ?? "专属",
      color,
      accent2: brightRelationshipColor(color),
    },
    { id: "ink", label: "深海", color: "#26314F", accent2: "#4B5C7E" },
    { id: "mist", label: "晨雾", color: "#6E7E94", accent2: "#9BA9BB" },
  ];
}

/**
 * 用快照造一个完整的关系定义：所有文案给通用默认值，颜色 / 图标用用户选的。
 * 内置关系的文案在下面四个常量里手写；自建关系没有专属文案，走这套通用文案。
 */
export function customRelationshipDefinition(
  id: string,
  snapshot: CustomRelationshipSnapshot,
): RelationshipModeDefinition {
  const label = normalizeCustomRelationshipLabel(snapshot.label) || "自定义";
  const icon = normalizeRelationshipIcon(snapshot.icon);
  const color = normalizeRelationshipColor(snapshot.color);
  return {
    id,
    label: `${label}模式`,
    shortLabel: label,
    spaceLabel: `${label}空间`,
    chipLabel: `${label}关系`,
    eyebrow: "CUSTOM BOND",
    icon,
    accent: color,
    softAccent: softRelationshipColor(color),
    pickerHint: "你们自己定义的关系",
    tagline: `${label}，也值得一个专属空间`,
    description:
      "绑定后，你们会有专属空间、相伴天数和专属配色。已读默认关闭，想看再开，随时可以解除。",
    inviteHint: `生成一个 24 小时有效的「${label}」邀请码`,
    dayLabel: (days) => `相伴的第 ${days} 天`,
    chatStatus: (days) => `${label}空间 · 第 ${days} 天`,
    startHint: `这里是你们的${label}空间`,
    readReceiptsDefault: false,
    readReceiptsHint: "默认关闭，可以打开",
    readReceiptsNote:
      "开启后，对方打开聊天框、消息进入视口，你才会看到“已读”。任一方关闭，双方都看不到；解绑后立即失效。",
    themeTitle: "专属配色",
    themeHint: `给这段${label}关系一个颜色`,
    anniversaryLabel: "纪念日",
    anniversaryHint: "用来计算“相伴的第几天”",
    boundaryTitle: `${label}边界`,
    boundaryHint: "你们说了算",
    boundaryNote:
      "已读回执默认关闭，想看再开；我们只保存“最后读到哪一条”，不记录读了几次、读了多久。任何一方都能关闭，或者直接解除。",
    unbindLabel: `解除${label}关系`,
    unbindConfirm: `解除后，已读回执立即失效，${label}空间归档 30 天；对方会立刻收到解除通知，7 天内不能和同一个人重新绑定同一模式。确定吗？`,
    systemBind: `已绑定${label}关系`,
    systemUnbind: `${label}关系已解除`,
    themes: customRelationshipThemes(color),
    custom: true,
  };
}

/** 由 relationship_modes 表里的模板造定义（app 侧模式选择卡 / 服务端校验共用）。 */
export function customRelationshipDefinitionFromMode(
  mode: CustomRelationshipMode,
): RelationshipModeDefinition {
  return customRelationshipDefinition(mode.id, mode);
}

/**
 * 关系状态 → 展示定义：内置模式直接取 registry；自建关系优先用绑定快照，
 * 快照缺失（老数据 / 异常）时才回落到情侣模式，保证界面永远能渲染。
 */
export function relationshipDefinitionOf(state: {
  mode?: unknown;
  custom?: Partial<CustomRelationshipSnapshot> | null;
}): RelationshipModeDefinition {
  const mode = state.mode;
  if (isBuiltinRelationshipMode(mode)) return RELATIONSHIP_MODE_MAP[mode];
  if (
    state.custom &&
    typeof state.custom.label === "string" &&
    state.custom.label.trim()
  ) {
    return customRelationshipDefinition(String(mode ?? ""), {
      label: state.custom.label,
      icon: normalizeRelationshipIcon(state.custom.icon),
      color: normalizeRelationshipColor(state.custom.color),
    });
  }
  return COUPLE;
}

/**
 * 由「模式 id + 我的自建关系模板」取定义：
 * 模式选择卡、邀请面板用这个；绑定后的聊天 / 列表用 relationshipDefinitionOf（带快照）。
 */
export function relationshipDefinitionFor(
  mode: unknown,
  customModes: readonly CustomRelationshipMode[] = [],
): RelationshipModeDefinition {
  if (isBuiltinRelationshipMode(mode)) return RELATIONSHIP_MODE_MAP[mode];
  const found = customModes.find((item) => item.id === mode);
  if (found) return customRelationshipDefinitionFromMode(found);
  return COUPLE;
}

/* ============================================================
   情侣绑定奖励（注册后第一屏 / onboarding）

   第一次成功绑定情侣关系的两个人，双方各得 15 泡泡币 + 一套限定主题。
   奖励只在服务端发（server/src/coupleRewards.ts），这里的常量与类型
   同时给客户端渲染「绑定成功」页使用，避免两边各写一份数字 / 文案。
   ============================================================ */

/** 情侣首次绑定奖励：每人 15 泡泡币（与 shared/coins.ts 的 couple_bind 规则一致）。 */
export const COUPLE_BIND_REWARD_COINS = 15;

/** 情侣绑定奖励的限定主题 id；只在成功绑定时由服务端随奖励一起下发。 */
export const LIMITED_COUPLE_THEME_ID = "bonded";

/** 绑定接口在「情侣模式 + 本次新发奖励」时返回的奖励信息。 */
export type CoupleBindReward = {
  coins: number;
  themeId: string;
  themeLabel: string;
};

/* ============================================================
   情侣新手 3 步任务（首次绑定情侣后的引导任务）

   需求：新手绑定情侣模式后，给 TA 一个 3 步任务 ——
   改情侣昵称 → 设纪念日 → 发第一条消息。

   - 情侣昵称：这段关系里的「专属称呼」，一人一个、双方可见；只存在情侣模式。
   - 纪念日：绑定当天会先写一个默认日期，用户「确认 / 修改」过才算完成（
     服务端 couple_settings.anniversary_set_at 记录确认时间）。
   - 第一条消息：绑定之后自己在这个单聊里发出的第一条非系统消息（客户端可用
     本地 messages + boundAt 直接推导，服务端不需要额外存状态）。

   本段落里的常量 / 纯函数前后端与 E2E 共用：文案不重复写、判定规则只有一份。
   ============================================================ */

/** 情侣昵称最多 12 个字（按 Unicode 码点计，emoji 算一个）。 */
export const COUPLE_NICKNAME_MAX = 12;

/** 绑定后多少天内仍算「新手」：超过这个窗口不再展示 3 步任务。 */
export const COUPLE_NEWBIE_WINDOW_DAYS = 7;

/** 新手 3 步任务的文案与顺序（客户端 / E2E 共用）。 */
export const COUPLE_NEWBIE_TASK_COPY = {
  eyebrow: "NEW COUPLE TASKS",
  title: "新手 3 步",
  subtitle: "完成这 3 步，把情侣空间布置成你们的",
  steps: {
    nickname: {
      title: "改情侣昵称",
      hint: "给彼此起一个只在这段关系里显示的称呼",
    },
    anniversary: {
      title: "设纪念日",
      hint: "用来计算“在一起的第几天”",
    },
    firstMessage: {
      title: "发第一条消息",
      hint: "让 TA 收到你们空间的第一句话",
    },
  },
  completedTitle: "3 步都完成了",
  completedSubtitle: "这个空间，从今天开始只属于你们两个人",
  completedNote: "之后随时可以在「关系空间」里改昵称和纪念日",
} as const;

export type CoupleNewbieTaskId = keyof typeof COUPLE_NEWBIE_TASK_COPY.steps;

/** 3 步任务的固定顺序，也是进度显示顺序。 */
export const COUPLE_NEWBIE_TASK_IDS: readonly CoupleNewbieTaskId[] = [
  "nickname",
  "anniversary",
  "firstMessage",
];

/** 去掉换行 / 制表符和多余空白；空字符串表示「清除情侣昵称」。 */
export function normalizeCoupleNickname(value: unknown): string {
  return String(value ?? "")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
}

/** 情侣昵称合法性：1–12 个码点；空字符串 / 全空白表示清除，不算「已设置」。 */
export function isValidCoupleNickname(value: unknown): boolean {
  const text = normalizeCoupleNickname(value);
  if (!text) return false;
  return Array.from(text).length <= COUPLE_NICKNAME_MAX;
}

/** 从绑定设置里取某个用户的「情侣昵称」；没设置返回空字符串。 */
export function coupleNicknameOf(
  relationship: CoupleTaskRelationshipLike | null | undefined,
  userId: string | null | undefined,
): string {
  if (!relationship || !userId) return "";
  const nicknames = relationship.nicknames;
  if (!nicknames) return "";
  return normalizeCoupleNickname(nicknames[userId]);
}

/** 3 步任务判定只需要这些字段（RelationshipState 的子集，双端结构兼容）。 */
export type CoupleTaskRelationshipLike = {
  active?: boolean | null;
  mode?: string | null;
  /** 绑定时间（毫秒）；老数据 / 老服务端没有时按「不是新手」处理。 */
  boundAt?: number | null;
  /** 纪念日是否被用户确认 / 修改过（绑定默认值不算）。 */
  anniversaryConfirmed?: boolean | null;
  /** userId -> 情侣昵称；只包含设置过的用户。 */
  nicknames?: Record<string, string | undefined> | null;
};

/** 判定「发第一条消息」用到的消息字段（Message 的子集）。 */
export type CoupleNewbieTaskMessageLike = {
  senderId: string;
  createdAt: number;
  /** system / call 不算「发消息」。 */
  type?: string | null;
  /** 客户端还在发送 / 发送失败的消息不算。 */
  failed?: boolean | null;
};

export type CoupleNewbieTaskProgress = {
  /** 绑定 7 天内的新手情侣；false 时整个卡片不展示。 */
  newcomer: boolean;
  nicknameDone: boolean;
  anniversaryDone: boolean;
  firstMessageDone: boolean;
  /** 已完成步数 0–3。 */
  doneCount: number;
  total: number;
  completed: boolean;
};

/**
 * 推导情侣新手 3 步任务的完成情况。
 *
 * - `nicknameDone`：我自己的情侣昵称是否已设置（双方各自一步）；
 * - `anniversaryDone`：这段关系的纪念日是否被确认过（共享一步，任一方确认即双方完成）；
 * - `firstMessageDone`：绑定时间之后，我在这个单聊里发过至少一条非系统消息。
 */
export function coupleNewbieTaskProgress(input: {
  relationship: CoupleTaskRelationshipLike | null | undefined;
  meId: string;
  messages?: readonly CoupleNewbieTaskMessageLike[] | null;
  now?: number;
}): CoupleNewbieTaskProgress {
  const relationship = input.relationship ?? null;
  const now = input.now ?? Date.now();
  const boundAt =
    typeof relationship?.boundAt === "number" && relationship.boundAt > 0
      ? relationship.boundAt
      : 0;
  const newcomer =
    Boolean(relationship?.active) &&
    (relationship?.mode ?? "couple") === "couple" &&
    boundAt > 0 &&
    now - boundAt <= COUPLE_NEWBIE_WINDOW_DAYS * 24 * 60 * 60 * 1000;
  const nicknameDone = Boolean(coupleNicknameOf(relationship, input.meId));
  const anniversaryDone = Boolean(relationship?.anniversaryConfirmed);
  const firstMessageDone =
    boundAt > 0 &&
    (input.messages ?? []).some(
      (message) =>
        !message.failed &&
        message.senderId === input.meId &&
        message.createdAt >= boundAt &&
        message.type !== "system" &&
        message.type !== "call",
    );
  const doneCount = [nicknameDone, anniversaryDone, firstMessageDone].filter(
    Boolean,
  ).length;
  return {
    newcomer,
    nicknameDone,
    anniversaryDone,
    firstMessageDone,
    doneCount,
    total: COUPLE_NEWBIE_TASK_IDS.length,
    completed: doneCount === COUPLE_NEWBIE_TASK_IDS.length,
  };
}

/* ============================================================
   四种内置模式
   ============================================================ */

const COUPLE: RelationshipModeDefinition = {
  id: "couple",
  label: "情侣模式",
  shortLabel: "情侣",
  spaceLabel: "我们的空间",
  chipLabel: "情侣绑定",
  eyebrow: "OUR SPACE",
  icon: "bondHeart",
  accent: "#D23662",
  softAccent: "#FBE9F0",
  pickerHint: "喜欢的人，把日子过成纪念日",
  tagline: "把这段关系，再靠近一点",
  description:
    "绑定后，你们会有专属主题、纪念日、已读回执。已读只对彼此可见，任一方都可以随时关闭。",
  inviteHint: "生成一个 24 小时有效的「情侣」邀请码",
  dayLabel: (days) => `在一起的第 ${days} 天`,
  chatStatus: (days) => `第 ${days} 天`,
  startHint: "你们的故事从一句晚安开始",
  readReceiptsDefault: true,
  readReceiptsHint: "只对你们两个人可见，任何一方都能关闭",
  readReceiptsNote:
    "开启后，对方打开聊天框、消息进入视口，你才会看到“已读”。任一方关闭，双方都看不到；解绑后立即失效。",
  themeTitle: "情侣主题",
  themeHint: "只改你们这段关系的颜色",
  anniversaryLabel: "纪念日",
  anniversaryHint: "用来计算“在一起的第几天”",
  boundaryTitle: "边界",
  boundaryHint: "已读不是监控",
  boundaryNote:
    "我们只保存“最后读到哪一条”，不记录每条消息读了几次、读了多久。任何一方都可以在设置里关闭，或者直接解除绑定。",
  unbindLabel: "解除情侣绑定",
  unbindConfirm:
    "解除后，已读回执立即失效，情侣空间归档 30 天；对方会立刻收到解除通知，7 天内不能和同一个人重新绑定同一模式。确定吗？",
  systemBind: "已绑定情侣关系",
  systemUnbind: "情侣绑定已解除",
  themes: [
    { id: "rose", label: "玫瑰", color: "#D23662", accent2: "#EF6C93" },
    { id: "ink", label: "深海", color: "#26314F", accent2: "#4B5C7E" },
    { id: "mist", label: "晨雾", color: "#6E7E94", accent2: "#9BA9BB" },
    // 首次绑定情侣的限定奖励主题：只有拿到奖励的两个人会在 onboarding 里应用。
    {
      id: LIMITED_COUPLE_THEME_ID,
      label: "心泡（限定）",
      color: "#D6355C",
      accent2: "#F27C9B",
    },
  ],
};

const BRO: RelationshipModeDefinition = {
  id: "bro",
  label: "兄弟模式",
  shortLabel: "兄弟",
  spaceLabel: "兄弟空间",
  chipLabel: "兄弟关系",
  eyebrow: "BRO CODE",
  icon: "bondCheers",
  accent: "#3E63DD",
  softAccent: "#EDF1FE",
  pickerHint: "一起开黑、互损不散的搭子",
  tagline: "是兄弟，就把后背交给你",
  description:
    "绑定后，你们会有专属开黑空间、结拜日和专属配色。已读默认关闭，想开再开，随时可以解除。",
  inviteHint: "生成一个 24 小时有效的「兄弟」邀请码",
  dayLabel: (days) => `并肩的第 ${days} 天`,
  chatStatus: (days) => `兄弟空间 · 第 ${days} 天`,
  startHint: "兄弟，开一局？",
  readReceiptsDefault: false,
  readReceiptsHint: "默认关闭，可以打开",
  readReceiptsNote:
    "兄弟之间不必已读秒回。开启后，对方打开聊天框、消息进入视口，你才会看到“已读”；任一方关闭，双方都看不到。",
  themeTitle: "专属配色",
  themeHint: "给这段兄弟情一个颜色",
  anniversaryLabel: "结拜日",
  anniversaryHint: "用来计算“并肩的第几天”",
  boundaryTitle: "兄弟边界",
  boundaryHint: "不查岗，不内耗",
  boundaryNote:
    "已读回执默认关闭，想看再开；我们只保存“最后读到哪一条”，不记录读了几次、读了多久。任何一方都能关闭，或者直接解除。",
  unbindLabel: "解除兄弟关系",
  unbindConfirm:
    "解除后，已读回执立即失效，兄弟空间归档 30 天；对方会立刻收到解除通知，7 天内不能和同一个人重新绑定同一模式。确定吗？",
  systemBind: "已结为兄弟",
  systemUnbind: "兄弟关系已解除",
  themes: [
    { id: "steel", label: "靛蓝", color: "#3E63DD", accent2: "#6B8AF2" },
    { id: "ember", label: "烈焰", color: "#C2410C", accent2: "#EA580C" },
    { id: "pine", label: "松柏", color: "#15803D", accent2: "#22C55E" },
  ],
};

const BESTIE: RelationshipModeDefinition = {
  id: "bestie",
  label: "闺蜜模式",
  shortLabel: "闺蜜",
  spaceLabel: "闺蜜空间",
  chipLabel: "闺蜜关系",
  eyebrow: "BESTIE ZONE",
  icon: "bondStars",
  accent: "#9333EA",
  softAccent: "#F4ECFE",
  pickerHint: "交换心事，永远站你这边",
  tagline: "把悄悄话，留给对的人",
  description:
    "绑定后，你们会有专属闺蜜空间、相识日和专属配色。已读默认关闭，分享欲不用被“已读”绑架。",
  inviteHint: "生成一个 24 小时有效的「闺蜜」邀请码",
  dayLabel: (days) => `相伴的第 ${days} 天`,
  chatStatus: (days) => `闺蜜空间 · 第 ${days} 天`,
  startHint: "从今天的悄悄话开始",
  readReceiptsDefault: false,
  readReceiptsHint: "默认关闭，可以打开",
  readReceiptsNote:
    "想被秒回的时候再打开。开启后，对方打开聊天框、消息进入视口，你才会看到“已读”；任一方关闭，双方都看不到。",
  themeTitle: "专属配色",
  themeHint: "挑一个你们都喜欢的气场",
  anniversaryLabel: "相识日",
  anniversaryHint: "用来计算“相伴的第几天”",
  boundaryTitle: "闺蜜边界",
  boundaryHint: "悄悄话留在你们之间",
  boundaryNote:
    "已读回执默认关闭，想看再开；我们只保存“最后读到哪一条”，不记录读了几次、读了多久。任何一方都能关闭，或者直接解除。",
  unbindLabel: "解除闺蜜关系",
  unbindConfirm:
    "解除后，已读回执立即失效，闺蜜空间归档 30 天；对方会立刻收到解除通知，7 天内不能和同一个人重新绑定同一模式。确定吗？",
  systemBind: "已成为闺蜜",
  systemUnbind: "闺蜜关系已解除",
  themes: [
    { id: "peach", label: "紫罗兰", color: "#9333EA", accent2: "#B26BF5" },
    { id: "taro", label: "蜜桃", color: "#F06292", accent2: "#F48FB1" },
    { id: "sky", label: "晴空", color: "#0EA5E9", accent2: "#38BDF8" },
  ],
};

const FAMILY: RelationshipModeDefinition = {
  id: "family",
  label: "家人模式",
  shortLabel: "家人",
  spaceLabel: "家人空间",
  chipLabel: "家人关系",
  eyebrow: "FAMILY ROOM",
  icon: "bondHome",
  accent: "#B45309",
  softAccent: "#FBF1E3",
  pickerHint: "血浓于水，报个平安就好",
  tagline: "把家人，放在心边",
  description:
    "绑定后，你们会有专属家人空间、家庭日和专属配色。已读默认关闭，报平安，不查行踪。",
  inviteHint: "生成一个 24 小时有效的「家人」邀请码",
  dayLabel: (days) => `同行的第 ${days} 天`,
  chatStatus: (days) => `家人空间 · 第 ${days} 天`,
  startHint: "家人之间，也值得好好说话",
  readReceiptsDefault: false,
  readReceiptsHint: "默认关闭，可以打开",
  readReceiptsNote:
    "家人之间也需要边界。开启后，对方打开聊天框、消息进入视口，你才会看到“已读”；任一方关闭，双方都看不到。",
  themeTitle: "专属配色",
  themeHint: "给这个家一个暖暖的颜色",
  anniversaryLabel: "家庭日",
  anniversaryHint: "用来计算“同行的第几天”",
  boundaryTitle: "家人边界",
  boundaryHint: "报平安，不查行踪",
  boundaryNote:
    "已读回执默认关闭，想看再开；我们只保存“最后读到哪一条”，不记录读了几次、读了多久。任何一方都能关闭，或者直接解除。",
  unbindLabel: "解除家人关系",
  unbindConfirm:
    "解除后，已读回执立即失效，家人空间归档 30 天；对方会立刻收到解除通知，7 天内不能和同一个人重新绑定同一模式。确定吗？",
  systemBind: "已绑定家人关系",
  systemUnbind: "家人关系已解除",
  themes: [
    { id: "sun", label: "琥珀", color: "#B45309", accent2: "#E08A2E" },
    { id: "celadon", label: "青瓷", color: "#0F766E", accent2: "#14B8A6" },
    { id: "slate", label: "墨蓝", color: "#334155", accent2: "#475569" },
  ],
};

/** 四种内置关系模式，顺序即面板模式卡片 / 系统消息的展示顺序。 */
export const RELATIONSHIP_MODES: readonly RelationshipModeDefinition[] = [
  COUPLE,
  BRO,
  BESTIE,
  FAMILY,
];

export const RELATIONSHIP_MODE_MAP: Record<
  BuiltinRelationshipMode,
  RelationshipModeDefinition
> = {
  couple: COUPLE,
  bro: BRO,
  bestie: BESTIE,
  family: FAMILY,
};

/** 展示用：未知值统一回落到情侣模式，避免旧数据让界面炸掉。 */
export function relationshipModeDefinition(
  value: unknown,
): RelationshipModeDefinition {
  return isBuiltinRelationshipMode(value) ? RELATIONSHIP_MODE_MAP[value] : COUPLE;
}

/** 某个模式里是否存在这个主题 id（服务端校验、客户端渲染都走这里）。 */
export function isRelationshipThemeAllowed(
  mode: RelationshipModeDefinition,
  themeId: unknown,
): boolean {
  return (
    typeof themeId === "string" &&
    mode.themes.some((theme) => theme.id === themeId)
  );
}

/** 取主题定义；未知 / 空值回落到该模式的第一套配色。 */
export function relationshipTheme(
  mode: RelationshipModeDefinition,
  themeId: unknown,
): RelationshipTheme {
  return mode.themes.find((theme) => theme.id === themeId) ?? mode.themes[0];
}

/** 关系简称 + 关系：情侣关系 / 兄弟关系（服务端报错文案用）。 */
export function relationshipNoun(
  mode: RelationshipModeDefinition,
): string {
  return `${mode.shortLabel}关系`;
}

/** 模式主色的「文字 / 描边」版本：在深浅主题里都能看清。 */
export function relationshipAccentText(color: string): string {
  return deepRelationshipColor(color);
}
