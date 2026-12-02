import type { StickerPackSeed } from "./types.ts";

/**
 * 热梗速递 · 2025–2026 年的热梗嘴替。
 *
 * 每一条都是从这两年的热梗里核实含义后改写的短句（不是梗百科条目）：
 * 动物梗（背手负鼠 / 哭哭马 / 卡急马）、AI 梗（养龙虾 / 雪山救狐 / AI水果 /
 * 前额叶放生）、2025 十大网络流行语（敬自己一杯 / 助我破鼎 / 如何呢又能怎 /
 * 来财 / 村咖）、以及 2026 上半年的新梗（SBTI / 我要验牌 / 我是真人 / 烧心）。
 * 文案统一压到 3–7 字，保证 76px 卡片里不被截断。
 */
export const HOT_PACK: StickerPackSeed = {
  id: "hot",
  name: "热梗速递",
  cover: "👀",
  blurb: "2025–2026 的热梗嘴替",
  seeds: [
    ["🐭", "我累了但没倒", "slate", "dots"],
    ["🐴", "不要不开心", "butter", "rings"],
    ["🐎", "急但卡住", "peach", "waves"],
    ["🦞", "养虾上头", "ocean", "spark"],
    ["🦊", "酱板鸭报到", "sky", "dots"],
    ["🍌", "水果也抓马", "lime", "rings"],
    ["🐒", "我是吗喽", "sand", "waves"],
    ["🥣", "喝碗丝瓜汤", "mint", "spark"],
    ["😤", "回答我", "cherry", "dots"],
    ["🎲", "技能五子棋", "indigo", "rings"],
    ["🫓", "哎捧友", "sand", "waves"],
    ["🏃", "连滚带爬", "slate", "spark"],
    ["🏎️", "老法拉利", "night", "dots"],
    ["🥂", "敬自己一杯", "cocoa", "rings"],
    ["🏺", "助我破鼎", "plum", "waves"],
    ["🤷", "如何呢又能怎", "slate", "spark"],
    ["💰", "八方来财", "butter", "dots"],
    ["☕", "去村咖坐坐", "cocoa", "rings"],
    ["🌱", "基础不基础", "lime", "waves"],
    ["🎯", "只为这一刻", "mint", "spark"],
    ["💖", "情绪价值拉满", "rose", "dots"],
    ["👑", "信我是秦始皇", "butter", "rings"],
    ["🍜", "贵但不烧心", "peach", "waves"],
    ["🌀", "被硬控了", "lilac", "spark"],
    ["👽", "AI都做不到", "plum", "dots"],
    ["📦", "冤种三件套", "sand", "rings"],
    ["🫧", "脆皮捏捏", "peach", "waves"],
    ["😮‍💨", "力竭了", "indigo", "spark"],
    ["🥴", "晕碳了", "cocoa", "dots"],
    ["🐑", "最棒的小羊", "mint", "rings"],
    ["🙋", "我是真人", "teal", "waves"],
    ["🪪", "我要验牌", "slate", "spark"],
    ["📺", "我上电视了", "sky", "dots"],
    ["💨", "适度外耗", "lime", "rings"],
    ["🧾", "赛博对账", "indigo", "waves"],
    ["🥡", "预制人生", "sand", "spark"],
    ["😑", "没空陪你闹", "slate", "dots"],
    ["😭", "你已急哭", "sky", "rings"],
    ["🙊", "我去不早说", "butter", "waves"],
    ["🍗", "做完你的做你的", "cherry", "spark"],
    ["🐔", "鸡排主理人", "peach", "dots"],
    ["📻", "老式人类", "cocoa", "rings"],
    ["💬", "含人量超标", "teal", "waves"],
    ["💫", "活人感拉满", "lilac", "spark"],
    ["🚧", "保持边界感", "night", "dots"],
    ["🎭", "抽象力拉满", "plum", "rings"],
    ["🧙", "邪修选手", "lilac", "waves"],
    ["💗", "爱你老己", "rose", "spark"],
    ["🧘", "从从容容", "mint", "dots"],
    ["💳", "支付成功", "teal", "rings"],
  ],
};
