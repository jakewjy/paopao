/** 谁是卧底：4–8 人，私密词 + 描述 + 投票。 */

export type UndercoverRole = "civilian" | "undercover";
export type UndercoverPhase = "describe" | "vote" | "ended";
export type UndercoverWinner = "civilians" | "undercover";

export type UndercoverView = {
  phase: UndercoverPhase;
  round: number;
  aliveIds: string[];
  eliminated: Array<{
    id: string;
    name: string;
    role: UndercoverRole;
    word: string;
  }>;
  winner: UndercoverWinner | null;
  votes: Record<string, string>;
  revealed: Array<{
    id: string;
    name: string;
    role: UndercoverRole;
    word: string;
  }> | null;
};

export type UndercoverWordPair = {
  civilian: string;
  undercover: string;
};

export const UNDERCOVER_WORDS: readonly UndercoverWordPair[] = [
  { civilian: "可乐", undercover: "雪碧" },
  { civilian: "奶茶", undercover: "咖啡" },
  { civilian: "火锅", undercover: "烧烤" },
  { civilian: "包子", undercover: "饺子" },
  { civilian: "西瓜", undercover: "哈密瓜" },
  { civilian: "草莓", undercover: "樱桃" },
  { civilian: "猫", undercover: "老虎" },
  { civilian: "狗", undercover: "狼" },
  { civilian: "沙发", undercover: "床" },
  { civilian: "椅子", undercover: "凳子" },
  { civilian: "雨伞", undercover: "帐篷" },
  { civilian: "眼镜", undercover: "墨镜" },
  { civilian: "手机", undercover: "平板" },
  { civilian: "电脑", undercover: "电视" },
  { civilian: "飞机", undercover: "火箭" },
  { civilian: "地铁", undercover: "公交" },
  { civilian: "篮球", undercover: "足球" },
  { civilian: "羽毛球", undercover: "乒乓球" },
  { civilian: "游泳", undercover: "跳水" },
  { civilian: "跑步", undercover: "竞走" },
  { civilian: "医生", undercover: "护士" },
  { civilian: "老师", undercover: "教授" },
  { civilian: "警察", undercover: "保安" },
  { civilian: "歌手", undercover: "演员" },
  { civilian: "夏天", undercover: "春天" },
  { civilian: "冬天", undercover: "秋天" },
  { civilian: "月亮", undercover: "太阳" },
  { civilian: "星星", undercover: "萤火虫" },
  { civilian: "洗发水", undercover: "沐浴露" },
  { civilian: "牙膏", undercover: "洗面奶" },
  { civilian: "电影院", undercover: "剧院" },
  { civilian: "游乐园", undercover: "动物园" },
  { civilian: "婚礼", undercover: "生日会" },
  { civilian: "加班", undercover: "熬夜" },
  { civilian: "放假", undercover: "逃课" },
  { civilian: "红包", undercover: "礼物" },
  { civilian: "微信", undercover: "QQ" },
  { civilian: "抖音", undercover: "快手" },
  { civilian: "歌手", undercover: "作曲家" },
  { civilian: "面条", undercover: "米线" },
  { civilian: "米饭", undercover: "馒头" },
  { civilian: "鸡蛋", undercover: "鸭蛋" },
  { civilian: "牛奶", undercover: "豆浆" },
  { civilian: "冰淇淋", undercover: "雪糕" },
  { civilian: "蛋糕", undercover: "面包" },
  { civilian: "巧克力", undercover: "糖果" },
  { civilian: "薯片", undercover: "锅巴" },
  { civilian: "螺蛳粉", undercover: "臭豆腐" },
  { civilian: "螺蛳粉", undercover: "酸辣粉" },
  { civilian: "狗", undercover: "猫" },
];

export function undercoverCountFor(playerCount: number): number {
  return playerCount >= 7 ? 2 : 1;
}

export function pickUndercoverPair(): UndercoverWordPair {
  return UNDERCOVER_WORDS[Math.floor(Math.random() * UNDERCOVER_WORDS.length)];
}
