/**
 * Emoji catalog for the composer picker.
 *
 * Kept intentionally plain (no generated keyword table) so the picker can stay
 * a single small bundle with zero runtime dependencies. Categories are ordered
 * by usefulness; "常用" is pinned first and is also the default tab.
 */

export type EmojiCategory = {
  id: string;
  name: string;
  emojis: string[];
};

/** 24 high-frequency emoji shown first on the default tab. */
const COMMON: string[] = [
  "😀", "😄", "😊", "🥰", "😍", "😘", "😎", "🤔",
  "😴", "🥳", "😭", "😤", "🫠", "🙌", "👏", "👍",
  "🫶", "✌️", "✨", "❤️", "🔥", "🎉", "🌙", "🙏",
];

const SMILE: string[] = [
  "😃", "😁", "😆", "😅", "🤣", "😂", "🙂", "🙃",
  "😉", "😇", "🤩", "☺️", "😗", "😙", "🥲", "😋",
  "😛", "😜", "🤪", "😝", "🤑", "🤗", "🤭", "🫢",
  "🫣", "🤫", "🫡", "😏", "😒", "🙄", "😬", "😮‍💨",
  "🤥", "😌", "😔", "😪", "🤤", "😷", "🤒", "🤕",
  "🤢", "🤮", "🥵", "🥶", "🥴", "😵", "🤯", "🥸",
];

const GESTURE: string[] = [
  "👋", "🤚", "🖐️", "✋", "🖖", "🫱", "🫲", "🫳",
  "🫴", "👌", "🤌", "🤏", "✌️", "🤞", "🫰", "🤟",
  "🤘", "🤙", "👈", "👉", "👆", "🖕", "👇", "☝️",
  "🫵", "👍", "👎", "✊", "👊", "🤛", "🤜", "👏",
  "🙌", "👐", "🤲", "🤝", "🙏", "💪", "🦾", "🫶",
];

const LOVE: string[] = [
  "❤️", "🧡", "💛", "💚", "💙", "💜", "🤎", "🖤",
  "🤍", "🩷", "🩵", "🩶", "💔", "❣️", "💕", "💞",
  "💓", "💗", "💖", "💘", "💝", "💟", "💌", "💋",
  "🫦", "💐", "🌹", "🥀", "🌷", "🌺", "🌸", "🌼",
];

const ANIMAL: string[] = [
  "🐶", "🐱", "🐭", "🐹", "🐰", "🦊", "🐻", "🐼",
  "🐨", "🐯", "🦁", "🐮", "🐷", "🐸", "🐵", "🙈",
  "🙉", "🙊", "🐔", "🐧", "🐦", "🐤", "🐣", "🦆",
  "🦅", "🦉", "🦄", "🐝", "🐛", "🦋", "🐌", "🐞",
  "🐢", "🐍", "🦎", "🐙", "🦑", "🦐", "🦀", "🐟",
  "🐠", "🐡", "🐬", "🐳",
];

const FOOD: string[] = [
  "🍎", "🍊", "🍋", "🍌", "🍉", "🍇", "🍓", "🍒",
  "🍑", "🥭", "🍍", "🥥", "🥝", "🍅", "🥑", "🥦",
  "🌽", "🥕", "🍞", "🥐", "🧀", "🍳", "🥞", "🧇",
  "🍟", "🍕", "🍔", "🍜", "🍣", "🍱", "🍚", "🍙",
  "🍰", "🎂", "🧁", "🍩", "🍪", "🍫", "🍬", "🍭",
  "🍦", "☕", "🍵", "🥤", "🍺", "🍻", "🥂", "🍷",
];

const ACTIVITY: string[] = [
  "⚽", "🏀", "🏈", "⚾", "🎾", "🏐", "🏓", "🏸",
  "🥊", "🎯", "🎳", "🎮", "🕹️", "🎲", "🧩", "🎨",
  "🎬", "🎤", "🎧", "🎹", "🎸", "🥁", "🎺", "🎻",
  "🎪", "🎭", "🎟️", "🎫", "🛹", "🛼", "🏃", "🚴",
  "🏊", "🧘", "🎉", "🎊", "🎈", "🎁", "🎄", "🎃",
];

/**
 * 「互动」分类：互动彩蛋 emoji 的入口（规则见 app/src/emojiEffects.ts）。
 * 这一栏支持多选 / 全选后一键发送；界面不做额外提示，让用户自己发现：
 * 💣 炸一下 / 💩 掉下来 / 💩→💣 炸屎 / 🎉 彩纸 / ❤️ 爱心。
 */
const INTERACTIVE: string[] = [
  "💣", "💥", "💩", "🎉", "🎊", "❤️", "🧡", "💛", "💚", "💙", "💜",
];

const SYMBOL: string[] = [
  "✨", "⭐", "🌟", "💫", "⚡", "🌈", "☀️", "🌤️",
  "⛅", "🌧️", "⛈️", "❄️", "⛄", "🌙", "🌕", "✅",
  "❌", "❗", "❓", "‼️", "⁉️", "💤", "💯", "🔔",
  "🎵", "🎶", "➕", "➖", "💬", "💭", "💢", "💨",
];

export const EMOJI_CATEGORIES: EmojiCategory[] = [
  { id: "common", name: "常用", emojis: COMMON },
  // 互动彩蛋靠前：用户逛面板第一眼就能看到（顺序可在面板里自己调）。
  { id: "interactive", name: "互动", emojis: INTERACTIVE },
  { id: "smile", name: "笑脸", emojis: SMILE },
  { id: "gesture", name: "手势", emojis: GESTURE },
  { id: "love", name: "爱心", emojis: LOVE },
  { id: "animal", name: "动物", emojis: ANIMAL },
  { id: "food", name: "食物", emojis: FOOD },
  { id: "activity", name: "活动", emojis: ACTIVITY },
  { id: "symbol", name: "符号", emojis: SYMBOL },
];

/** Flat unique list; handy for the studio's compact emoji grid. */
export const ALL_EMOJIS: string[] = Array.from(
  new Set(EMOJI_CATEGORIES.flatMap((category) => category.emojis)),
);
