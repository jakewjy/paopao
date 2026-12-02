/**
 * 内置表情包目录质检（1000 张）：数据完整性 + 文案质量 + id 稳定性。
 *
 * 用法：
 *   node scripts/check-sticker-catalog.mjs
 *
 * 退出码 1 表示有错误；warnings 只提示不阻塞。
 * 依赖 `shared/stickers.ts`（Node 24 直接跑 .ts）。
 */
import { STICKER_PACKS, STICKER_PALETTES } from "../shared/stickers.ts";

const EXPECTED_PACKS = 20;
const EXPECTED_PER_PACK = 50;
const EXPECTED_TOTAL = 1000;
const PATTERNS = new Set(["dots", "rings", "waves", "spark"]);

/** 首发 5 套里每条的顺序不能变（消息只存 <packId>_<n>）。 */
const FROZEN_FIRST_16 = {
  daily: ["早安", "晚安", "谢谢", "收到", "加油", "哈哈", "好耶", "抱抱", "想你", "慢走", "吃了吗", "等你", "困了", "比心", "在吗", "没关系"],
  couple: ["爱你", "贴贴", "亲亲", "想你", "晚安", "吃醋", "委屈", "生气", "等你", "陪你", "么么", "惊喜", "甜甜", "难过", "永伴", "想见你"],
  work: ["收到", "在忙", "下班", "摸鱼", "加薪", "救命", "裂开", "冲了", "开会", "画饼", "累了", "不想上班", "续命", "搞定", "好的", "牛啊"],
  pets: ["喵呜", "汪汪", "兔兔", "熊猫", "考拉", "小老虎", "猪猪", "小鸡", "狐狸", "抱抱", "仓鼠", "蛙蛙", "独角兽", "企鹅", "章鱼", "鲸鱼"],
  festival: ["生日快乐", "恭喜", "红包", "圣诞", "中秋", "七夕", "节日快乐", "元宵", "月饼", "冬日", "春天", "新年", "甜甜", "庆祝", "过年", "干杯"],
};

/** 明确不适合出现在内置表情包里的词（脏话 / 敏感 / 危险行为）。 */
const BLOCKLIST = [
  "傻逼", "傻B", "妈的", "妈蛋", "操你", "卧槽", "尼玛", "去死", "想死", "自杀", "自残",
  "色情", "约炮", "裸聊", "赌博", "赌钱", "赌狗", "吸毒", "毒品", "杀人", "恐怖主义",
  "法轮", "台独", "港独", "反华", "支那", "强奸", "性侵", "包养", "婊", "妓", "贱人",
  "废物", "垃圾人", "死胖子", "残疾", "弱智", "神经病", "智障",
];

const errors = [];
const warnings = [];
const fail = (message) => errors.push(message);
const warn = (message) => warnings.push(message);

const paletteKeys = new Set(Object.keys(STICKER_PALETTES));
const captionCount = new Map();
const stickerIds = new Set();
const packIds = new Set();
let total = 0;

for (const pack of STICKER_PACKS) {
  const where = `pack「${pack.id}」`;
  if (packIds.has(pack.id)) fail(`${where} id 重复`);
  packIds.add(pack.id);
  if (pack.stickers.length !== EXPECTED_PER_PACK) {
    fail(`${where} 应有 ${EXPECTED_PER_PACK} 张，实际 ${pack.stickers.length}`);
  }
  if (!pack.name || [...pack.name].length > 8) fail(`${where} 名称应为 1–8 字：${pack.name}`);
  if (!pack.blurb || [...pack.blurb].length > 24) fail(`${where} 简介应为 1–24 字：${pack.blurb}`);
  if (!pack.cover) fail(`${where} 缺少封面 emoji`);

  const captionsInPack = new Set();
  const palettesInPack = new Set();
  const patternsInPack = new Map();
  let previousPalette = "";
  let paletteRun = 0;

  pack.stickers.forEach((sticker, index) => {
    total += 1;
    const at = `${where} 第 ${index + 1} 张「${sticker.caption}」`;
    if (sticker.id !== `${pack.id}_${index + 1}`) fail(`${at} id 不符合 <packId>_<n>：${sticker.id}`);
    if (stickerIds.has(sticker.id)) fail(`${at} id 重复`);
    stickerIds.add(sticker.id);

    const captionChars = [...sticker.caption];
    if (captionChars.length < 2) fail(`${at} 文案至少 2 个字符`);
    if (captionChars.length > 8) fail(`${at} 文案超过 8 个字符（面板里会被截断）`);
    if (/\s/.test(sticker.caption)) fail(`${at} 文案不能含空格`);
    if (/[，。！？、；：,.!?;:]/.test(sticker.caption)) warn(`${at} 文案含标点，建议去掉`);
    if (/^[\x00-\x7F]+$/.test(sticker.caption) && sticker.caption.length > 12) {
      fail(`${at} 英文文案超过 12 个字符`);
    }
    for (const word of BLOCKLIST) {
      if (sticker.caption.includes(word)) fail(`${at} 命中敏感词「${word}」`);
    }

    if (!captionsInPack.has(sticker.caption)) captionsInPack.add(sticker.caption);
    else fail(`${at} 本包内文案重复`);
    captionCount.set(sticker.caption, (captionCount.get(sticker.caption) ?? 0) + 1);

    if (!sticker.emoji || /\s/.test(sticker.emoji)) fail(`${at} emoji 非法`);
    if ([...sticker.emoji].length > 5) fail(`${at} emoji 过长（可能不是单个字符）`);
    if (!paletteKeys.has(sticker.palette)) fail(`${at} palette 不存在：${sticker.palette}`);
    if (!PATTERNS.has(sticker.pattern)) fail(`${at} pattern 不存在：${sticker.pattern}`);

    palettesInPack.add(sticker.palette);
    patternsInPack.set(sticker.pattern, (patternsInPack.get(sticker.pattern) ?? 0) + 1);
    paletteRun = sticker.palette === previousPalette ? paletteRun + 1 : 1;
    previousPalette = sticker.palette;
    if (paletteRun > 3) warn(`${at} 相同 palette 连续 3 张以上（${sticker.palette}）`);
  });

  if (palettesInPack.size < 8) fail(`${where} 只用了 ${palettesInPack.size} 种 palette（至少 8 种）`);
  for (const pattern of PATTERNS) {
    const count = patternsInPack.get(pattern) ?? 0;
    if (count < 6) warn(`${where} pattern「${pattern}」只有 ${count} 张，建议更均衡`);
  }

  const frozen = FROZEN_FIRST_16[pack.id];
  if (frozen) {
    const actual = pack.stickers.slice(0, 16).map((item) => item.caption);
    if (actual.join("|") !== frozen.join("|")) {
      fail(`${where} 前 16 张顺序/文案被改动（历史消息 id 会换表情）：\n  期望 ${frozen.join(" ")}\n  实际 ${actual.join(" ")}`);
    }
  }
}

if (STICKER_PACKS.length !== EXPECTED_PACKS) {
  fail(`应有 ${EXPECTED_PACKS} 个内置表情包，实际 ${STICKER_PACKS.length}`);
}
if (total !== EXPECTED_TOTAL) fail(`内置表情总数应为 ${EXPECTED_TOTAL}，实际 ${total}`);

for (const [caption, count] of captionCount) {
  if (count > 2) fail(`文案「${caption}」全库出现 ${count} 次（最多 2 次）`);
}

const summary = {
  packs: STICKER_PACKS.length,
  stickers: total,
  distinctCaptions: captionCount.size,
  palettes: paletteKeys.size,
  errors,
  warnings,
};
console.log(JSON.stringify(summary, null, 2));
if (errors.length) {
  console.error(`\n✗ 表情包目录质检未通过：${errors.length} 个错误`);
  process.exitCode = 1;
} else {
  console.log(`\n✓ 表情包目录质检通过：${STICKER_PACKS.length} 套 / ${total} 张`);
}
