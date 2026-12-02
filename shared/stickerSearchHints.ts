/**
 * 「网络表情搜索」的热搜词与本地热梗图库关键词。
 *
 * 同一份清单同时用于：
 *  - 搜索面板顶部的热搜 chips；
 *  - `scripts/harvest_sticker_library.py` 抓取本地热梗图库（每词条抓几张候选图）。
 *
 * aliases 只用于图库命中（比如用户搜「猫咪」也能命中「猫猫」词条的图）。
 * 演示口径：图库来自公开图片搜索，正式上线需换成有授权的表情服务并接入审核。
 */
export type StickerSearchHint = {
  keyword: string;
  aliases?: string[];
  /** 老牌经典表情（抖图啦这类老站更全）；新热梗用图片搜索更新）。 */
  classic?: boolean;
};

export const STICKER_SEARCH_HINTS: StickerSearchHint[] = [
  // 2025–2026 热梗
  { keyword: "哭哭马", aliases: ["哭", "难过"] },
  { keyword: "背手负鼠", aliases: ["无语", "尴尬"] },
  { keyword: "卡急马", aliases: ["着急", "急"] },
  { keyword: "丝瓜汤", aliases: ["家里", "关心"] },
  { keyword: "吗喽", aliases: ["猴", "我"] },
  { keyword: "养龙虾", aliases: ["龙虾", "钱"] },
  { keyword: "雪山救狐狸", aliases: ["狐狸", "救命"] },
  { keyword: "技能五子棋", aliases: ["五子棋", "技能"] },
  { keyword: "回答我", aliases: ["回答", "为什么"] },
  { keyword: "连滚带爬", aliases: ["上班", "迟到"] },
  { keyword: "老法拉利", aliases: ["法拉利", "经典"] },
  { keyword: "敬自己一杯", aliases: ["自己", "干杯"] },
  { keyword: "助我破鼎", aliases: ["破鼎", "好运"] },
  { keyword: "八方来财", aliases: ["来财", "发财", "暴富"] },
  { keyword: "基础不基础", aliases: ["基础", "心情"] },
  { keyword: "情绪价值", aliases: ["情绪", "安慰"] },
  { keyword: "显眼包", aliases: ["显眼", "搞笑"] },
  { keyword: "尊嘟假嘟", aliases: ["真的假的", "怀疑"] },
  { keyword: "退退退", aliases: ["退", "走开"] },
  { keyword: "蚌埠住了", aliases: ["绷不住", "笑了", "无语"] },
  { keyword: "破防", aliases: ["破防", "难过"] },
  { keyword: "打工人", aliases: ["上班", "工作", "职场"] },
  { keyword: "摸鱼", aliases: ["偷懒", "上班"] },
  { keyword: "干饭", aliases: ["吃饭", "饭"] },
  { keyword: "社恐", aliases: ["尴尬", "社交"] },
  { keyword: "发疯", aliases: ["崩溃", "抓狂"] },
  // 经典常用表情
  { keyword: "熊猫头", aliases: ["熊猫"], classic: true },
  { keyword: "修勾", aliases: ["狗", "狗狗", "小狗"], classic: true },
  { keyword: "猫猫", aliases: ["猫", "猫咪"], classic: true },
  { keyword: "无语", aliases: ["汗", "沉默"], classic: true },
  { keyword: "拿捏", aliases: ["稳了", "自信"], classic: true },
  { keyword: "摆烂", aliases: ["躺平", "摆"], classic: true },
];

/** 搜索面板顶部默认展示的热搜词（打开搜索先看到精选图库）。 */
export const STICKER_SEARCH_HOT_WORDS = STICKER_SEARCH_HINTS.slice(0, 12).map(
  (hint) => hint.keyword,
);
