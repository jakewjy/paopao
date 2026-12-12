/**
 * 匿名留言墙 · 前后端共享定义
 *
 * 设计目标：用户量不高时也能玩得起来。
 * - 留言 / 回声都落库，异步互动，不要求双方同时在线；
 * - 「捞一条」随机翻一条还没人回的留言，像漂流瓶一样先回别人的；
 * - 留言 7 天自动下架，避免老内容把墙铺满；
 * - 示例留言只在空墙时由前端展示，明确标注「演示」，不伪装成真实用户。
 */

export type AnonymousMood = "heart" | "vent" | "wish" | "praise" | "ask" | "random";

export const ANON_MOODS: {
  id: AnonymousMood;
  label: string;
  emoji: string;
  hint: string;
}[] = [
  { id: "heart", label: "心事", emoji: "💌", hint: "想说给陌生人听" },
  { id: "vent", label: "吐槽", emoji: "🌧️", hint: "今天有点不顺利" },
  { id: "wish", label: "许愿", emoji: "✨", hint: "偷偷许一个愿" },
  { id: "praise", label: "夸夸", emoji: "🌻", hint: "夸夸自己或某个人" },
  { id: "ask", label: "求助", emoji: "🫶", hint: "想听听大家的意见" },
  { id: "random", label: "随便", emoji: "🎲", hint: "没有理由，就是想留言" },
];

export const ANON_NOTE_MAX = 280;
export const ANON_REPLY_MAX = 200;
export const ANON_ALIAS_MAX = 16;
/** 留言默认存活 7 天；每收到一条回声多留 1 天（最多 14 天），墙面保持翻新。 */
export const ANON_NOTE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const ANON_REPLY_EXTEND_MS = 24 * 60 * 60 * 1000;
export const ANON_NOTE_MAX_TTL_MS = 14 * 24 * 60 * 60 * 1000;

export type AnonymousNote = {
  id: string;
  alias: string;
  mood: AnonymousMood;
  text: string;
  createdAt: number;
  expiresAt: number;
  replyCount: number;
  likeCount: number;
  liked: boolean;
  mine: boolean;
};

export type AnonymousReply = {
  id: string;
  noteId: string;
  alias: string;
  text: string;
  createdAt: number;
  mine: boolean;
};

export type AnonymousNoteDetail = AnonymousNote & {
  replies: AnonymousReply[];
};

export type AnonymousStats = {
  notes: number;
  replies: number;
  voices: number;
};

/** 空墙时的演示留言：只做视觉占位，不写数据库、不可回复。 */
export const ANON_DEMO_NOTES: {
  alias: string;
  mood: AnonymousMood;
  text: string;
}[] = [
  {
    alias: "路过的猫",
    mood: "heart",
    text: "今天下班路上看到很漂亮的晚霞，想分享给不认识的你。",
  },
  {
    alias: "一颗柠檬",
    mood: "vent",
    text: "改了八版的方案又打回重做，好在楼下咖啡还热着。",
  },
  {
    alias: "月亮邮差",
    mood: "wish",
    text: "希望这个月能把拖延很久的事情做完，也希望你今天睡个好觉。",
  },
  {
    alias: "小熊饼干",
    mood: "praise",
    text: "想夸夸自己：明明很累，还是把今天的饭好好吃完了。",
  },
];

const DEMO_ADJECTIVES = [
  "温柔", "快乐", "安静", "勇敢", "好奇", "元气", "月光", "薄荷", "奶油", "星星",
];
const DEMO_NOUNS = [
  "小鹿", "狐狸", "猫咪", "企鹅", "兔子", "鲸鱼", "水獭", "海豚", "柴犬", "云朵",
];

/** 生成一个不暴露真实身份的马甲，同一浏览器可沿用，也能一键换一个。 */
export function randomAnonymousAlias(): string {
  const adjective = DEMO_ADJECTIVES[Math.floor(Math.random() * DEMO_ADJECTIVES.length)]!;
  const noun = DEMO_NOUNS[Math.floor(Math.random() * DEMO_NOUNS.length)]!;
  const suffix = Math.floor(Math.random() * 90 + 10);
  return `${adjective}${noun}${suffix}`;
}

export function anonMoodOf(value: unknown): AnonymousMood {
  return ANON_MOODS.some((mood) => mood.id === value) ? (value as AnonymousMood) : "random";
}

export function anonMoodMeta(mood: AnonymousMood) {
  return ANON_MOODS.find((item) => item.id === mood) ?? ANON_MOODS[ANON_MOODS.length - 1]!;
}

/** 相对时间：刚刚 / x 分钟前 / x 小时前 / x 天前。 */
export function anonRelativeTime(createdAt: number, now = Date.now()): string {
  const diff = Math.max(0, now - createdAt);
  if (diff < 60_000) return "刚刚";
  if (diff < 60 * 60_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  if (diff < 24 * 60 * 60_000) return `${Math.floor(diff / (60 * 60_000))} 小时前`;
  return `${Math.floor(diff / (24 * 60 * 60_000))} 天前`;
}

/** 剩余天数，向上取整；过期返回 0。 */
export function anonDaysLeft(expiresAt: number, now = Date.now()): number {
  return Math.max(0, Math.ceil((expiresAt - now) / (24 * 60 * 60_000)));
}
