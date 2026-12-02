/**
 * 泡泡 · 聊天框「氧惢生日快乐」生日特效 —— 客户端契约。
 *
 * 需求原话：「增加发送『小氧惢生日快乐』这条消息会在聊天框显示出
 * 『小氧惢生日快乐』的特效，而且该特效有一个大大的生日蛋糕和周围分布着烟花的画面。」
 *
 * 边界和聊天框烟花彩蛋（app/src/components/Fireworks.tsx）一致：
 * 只在本机播放，不改消息内容、不写数据库、不广播给对方；切走会话立即停。
 *
 * 触发规则刻意收得很窄：
 * - 去掉首尾空白、句末语气符号（！!。.、~～…）和生日表情（🎂🎉🥳）之后，
 *   必须和 BIRTHDAY_CAKE_TEXT 完全相同才播放；
 * - 其他带「生日快乐 / 生日 / 庆祝」字样的消息仍然走原来的烟花逻辑，
 *   所以这场大特效不会被半句话误触发，也不会和烟花叠在一起。
 */

/** 口令核心（不带称呼前缀）：消息里出现这一串就触发。 */
export const BIRTHDAY_CAKE_COMMAND = "氧惢生日快乐";

/** 带「小」的完整写法；命中时标题也按这个显示。 */
export const BIRTHDAY_CAKE_TEXT = "小氧惢生日快乐";

/** 完整演出时长（毫秒），不含退场；组件按它自动收尾。 */
export const BIRTHDAY_CAKE_DURATION_MS = 7800;

/** 退场淡出时长，和 birthdayCake.css 里的 birthday-fx-out 保持一致。 */
export const BIRTHDAY_CAKE_EXIT_MS = 520;

/** 系统开启「减少动态效果」时的静态展示时长。 */
export const BIRTHDAY_CAKE_REDUCED_MS = 2800;

/** 蛋糕上的蜡烛数，组件和验收脚本共用。 */
export const BIRTHDAY_CAKE_CANDLES = 5;

/**
 * 演出配色：暖金、玫红、蜜桃、青、紫，再加奶油白。
 * 和品牌色（系统蓝 + 情侣玫瑰）不冲突，但这是「影院感」的一场演出，
 * 刻意只在浮层里用，不改成主题 token。
 */
export const BIRTHDAY_CAKE_PALETTE = [
  "#ffd166",
  "#ff6b8a",
  "#ffb38a",
  "#7ee3d5",
  "#c9a7ff",
  "#fff3d6",
] as const;

/** 空白、中英文标点、生日表情：只影响触发判断，不会改消息本身。 */
const NOISE = /[\s\u3000，,。.、！!～~…·.'"“”‘’🎂🎉🥳🎁❤️🎈✨]+/gu;

/**
 * 去掉空白 / 标点 / 生日表情后的文本，用来做「口令出现在句子里任意位置」的判断。
 * 「祝氧惢生日快乐呀」「氧惢生日快乐！」「小 氧惢 生日快乐」都能命中。
 */
export function normalizeBirthdayText(text: string): string {
  return text.replace(NOISE, "");
}

/**
 * 从消息里提取要展示的生日口令，识别不出来返回 null。
 * 优先认带「小」的完整写法（老口令），再认新的核心口令「氧惢生日快乐」。
 */
export function birthdayCakePhrase(text: string): string | null {
  const normalized = normalizeBirthdayText(text);
  if (!normalized) return null;
  if (normalized.includes(BIRTHDAY_CAKE_TEXT)) return BIRTHDAY_CAKE_TEXT;
  if (normalized.includes(BIRTHDAY_CAKE_COMMAND)) return BIRTHDAY_CAKE_COMMAND;
  return null;
}

/** 这条消息里是否出现了生日口令（任意位置、任意会话）。 */
export function shouldPlayBirthdayCake(text: string): boolean {
  return birthdayCakePhrase(text) !== null;
}
