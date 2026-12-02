import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { formatClock } from "../../../../shared/miniapps.ts";
import { Icon } from "../Icon.tsx";
import type { MiniGameProps } from "./types.ts";
import "./popular.css";

type Phase = "idle" | "playing" | "won" | "lost";
type Mode = "daily" | "random";
type Mark = "correct" | "present" | "absent";

type WordEntry = { word: string; zh: string };

type BestEntry = { score: number; durationMs: number };
type BestMap = Record<Mode, BestEntry>;

const WORD_LENGTH = 5;
const MAX_GUESSES = 6;
const BEST_KEY = "paopao:popular:wordguess:best";

/**
 * 内置词库：答案与中文释义都来自这里，不联网、不读外部词典。
 * 全部为常见 5 字母英文单词，按字母序排列便于人工核对重复。
 */
const WORDS: readonly WordEntry[] = [
  { word: "about", zh: "关于" },
  { word: "above", zh: "在上方" },
  { word: "actor", zh: "演员" },
  { word: "adopt", zh: "收养" },
  { word: "adult", zh: "成年人" },
  { word: "after", zh: "之后" },
  { word: "again", zh: "再次" },
  { word: "agent", zh: "特工" },
  { word: "agree", zh: "同意" },
  { word: "ahead", zh: "在前方" },
  { word: "alarm", zh: "闹钟" },
  { word: "album", zh: "相册" },
  { word: "alert", zh: "警觉的" },
  { word: "alive", zh: "活着的" },
  { word: "allow", zh: "允许" },
  { word: "alone", zh: "独自" },
  { word: "along", zh: "沿着" },
  { word: "alter", zh: "改变" },
  { word: "among", zh: "在中间" },
  { word: "anger", zh: "愤怒" },
  { word: "angle", zh: "角度" },
  { word: "angry", zh: "生气的" },
  { word: "apart", zh: "分开" },
  { word: "apple", zh: "苹果" },
  { word: "apply", zh: "申请" },
  { word: "arena", zh: "竞技场" },
  { word: "argue", zh: "争论" },
  { word: "arrow", zh: "箭" },
  { word: "aside", zh: "在旁边" },
  { word: "asset", zh: "资产" },
  { word: "audio", zh: "音频" },
  { word: "avoid", zh: "避免" },
  { word: "awake", zh: "醒着的" },
  { word: "award", zh: "奖项" },
  { word: "aware", zh: "察觉到的" },
  { word: "baker", zh: "面包师" },
  { word: "basic", zh: "基础的" },
  { word: "basin", zh: "盆" },
  { word: "beach", zh: "海滩" },
  { word: "beard", zh: "胡须" },
  { word: "beast", zh: "野兽" },
  { word: "begin", zh: "开始" },
  { word: "blank", zh: "空白的" },
  { word: "blaze", zh: "火焰" },
  { word: "blend", zh: "混合" },
  { word: "bloom", zh: "开花" },
  { word: "board", zh: "木板" },
  { word: "boost", zh: "提升" },
  { word: "brain", zh: "大脑" },
  { word: "brave", zh: "勇敢的" },
  { word: "bread", zh: "面包" },
  { word: "brick", zh: "砖块" },
  { word: "bride", zh: "新娘" },
  { word: "brief", zh: "简短的" },
  { word: "bring", zh: "带来" },
  { word: "broad", zh: "宽阔的" },
  { word: "brown", zh: "棕色" },
  { word: "brush", zh: "刷子" },
  { word: "build", zh: "建造" },
  { word: "cabin", zh: "小木屋" },
  { word: "cable", zh: "电缆" },
  { word: "camel", zh: "骆驼" },
  { word: "candy", zh: "糖果" },
  { word: "carry", zh: "携带" },
  { word: "cedar", zh: "雪松" },
  { word: "chain", zh: "链条" },
  { word: "chair", zh: "椅子" },
  { word: "chalk", zh: "粉笔" },
  { word: "charm", zh: "魅力" },
  { word: "chess", zh: "国际象棋" },
  { word: "chill", zh: "寒意" },
  { word: "choir", zh: "合唱团" },
  { word: "civil", zh: "公民的" },
  { word: "claim", zh: "声称" },
  { word: "class", zh: "班级" },
  { word: "clean", zh: "干净的" },
  { word: "clear", zh: "清楚的" },
  { word: "climb", zh: "攀爬" },
  { word: "clock", zh: "时钟" },
  { word: "close", zh: "关闭" },
  { word: "cloth", zh: "布料" },
  { word: "cloud", zh: "云" },
  { word: "coast", zh: "海岸" },
  { word: "color", zh: "颜色" },
  { word: "coral", zh: "珊瑚" },
  { word: "couch", zh: "沙发" },
  { word: "count", zh: "计数" },
  { word: "court", zh: "法庭" },
  { word: "cover", zh: "覆盖" },
  { word: "craft", zh: "手艺" },
  { word: "crane", zh: "鹤" },
  { word: "crash", zh: "碰撞" },
  { word: "cream", zh: "奶油" },
  { word: "crisp", zh: "脆的" },
  { word: "cross", zh: "十字" },
  { word: "crowd", zh: "人群" },
  { word: "crown", zh: "王冠" },
  { word: "dance", zh: "跳舞" },
  { word: "delta", zh: "三角洲" },
  { word: "diary", zh: "日记" },
  { word: "dirty", zh: "脏的" },
  { word: "doubt", zh: "怀疑" },
  { word: "dough", zh: "面团" },
  { word: "dozen", zh: "一打" },
  { word: "draft", zh: "草稿" },
  { word: "drain", zh: "排水" },
  { word: "dream", zh: "梦" },
  { word: "dress", zh: "连衣裙" },
  { word: "drift", zh: "漂流" },
  { word: "drill", zh: "钻头" },
  { word: "drink", zh: "喝" },
  { word: "drive", zh: "驾驶" },
  { word: "eagle", zh: "鹰" },
  { word: "early", zh: "早的" },
  { word: "earth", zh: "地球" },
  { word: "eight", zh: "八" },
  { word: "elbow", zh: "手肘" },
  { word: "elder", zh: "年长的" },
  { word: "empty", zh: "空的" },
  { word: "enjoy", zh: "享受" },
  { word: "entry", zh: "入口" },
  { word: "equal", zh: "相等的" },
  { word: "error", zh: "错误" },
  { word: "essay", zh: "文章" },
  { word: "event", zh: "事件" },
  { word: "every", zh: "每一个" },
  { word: "exact", zh: "精确的" },
  { word: "exist", zh: "存在" },
  { word: "extra", zh: "额外的" },
  { word: "fable", zh: "寓言" },
  { word: "faith", zh: "信念" },
  { word: "false", zh: "假的" },
  { word: "fancy", zh: "花哨的" },
  { word: "fault", zh: "过错" },
  { word: "favor", zh: "恩惠" },
  { word: "feast", zh: "盛宴" },
  { word: "fence", zh: "栅栏" },
  { word: "ferry", zh: "渡轮" },
  { word: "field", zh: "田野" },
  { word: "fifth", zh: "第五" },
  { word: "fight", zh: "战斗" },
  { word: "final", zh: "最终的" },
  { word: "first", zh: "第一" },
  { word: "flame", zh: "火焰" },
  { word: "flash", zh: "闪光" },
  { word: "fleet", zh: "舰队" },
  { word: "float", zh: "漂浮" },
  { word: "flood", zh: "洪水" },
  { word: "floor", zh: "地板" },
  { word: "flour", zh: "面粉" },
  { word: "fluid", zh: "液体" },
  { word: "focus", zh: "焦点" },
  { word: "force", zh: "力量" },
  { word: "forge", zh: "锻造" },
  { word: "forth", zh: "向前" },
  { word: "frame", zh: "框架" },
  { word: "fresh", zh: "新鲜的" },
  { word: "frost", zh: "霜" },
  { word: "fruit", zh: "水果" },
  { word: "funny", zh: "有趣的" },
  { word: "giant", zh: "巨人" },
  { word: "glass", zh: "玻璃" },
  { word: "globe", zh: "地球仪" },
  { word: "glory", zh: "荣耀" },
  { word: "glove", zh: "手套" },
  { word: "grace", zh: "优雅" },
  { word: "grade", zh: "年级" },
  { word: "grain", zh: "谷物" },
  { word: "grand", zh: "宏伟的" },
  { word: "grape", zh: "葡萄" },
  { word: "graph", zh: "图表" },
  { word: "grass", zh: "草" },
  { word: "great", zh: "很棒的" },
  { word: "green", zh: "绿色" },
  { word: "group", zh: "小组" },
  { word: "guard", zh: "守卫" },
  { word: "guess", zh: "猜测" },
  { word: "guest", zh: "客人" },
  { word: "guide", zh: "向导" },
  { word: "habit", zh: "习惯" },
  { word: "happy", zh: "快乐的" },
  { word: "heart", zh: "心" },
  { word: "heavy", zh: "沉重的" },
  { word: "honey", zh: "蜂蜜" },
  { word: "horse", zh: "马" },
  { word: "hotel", zh: "旅馆" },
  { word: "house", zh: "房子" },
  { word: "human", zh: "人类" },
  { word: "humor", zh: "幽默" },
  { word: "ideal", zh: "理想" },
  { word: "image", zh: "图像" },
  { word: "index", zh: "索引" },
  { word: "inner", zh: "内部的" },
  { word: "input", zh: "输入" },
  { word: "irony", zh: "讽刺" },
  { word: "issue", zh: "问题" },
  { word: "ivory", zh: "象牙" },
  { word: "jelly", zh: "果冻" },
  { word: "jewel", zh: "宝石" },
  { word: "joint", zh: "关节" },
  { word: "judge", zh: "法官" },
  { word: "juice", zh: "果汁" },
  { word: "knife", zh: "刀" },
  { word: "knock", zh: "敲" },
  { word: "known", zh: "已知的" },
  { word: "label", zh: "标签" },
  { word: "labor", zh: "劳动" },
  { word: "large", zh: "大的" },
  { word: "laser", zh: "激光" },
  { word: "later", zh: "稍后" },
  { word: "laugh", zh: "笑" },
  { word: "layer", zh: "层" },
  { word: "learn", zh: "学习" },
  { word: "lemon", zh: "柠檬" },
  { word: "light", zh: "光" },
  { word: "limit", zh: "限制" },
  { word: "linen", zh: "亚麻" },
  { word: "liver", zh: "肝脏" },
  { word: "lobby", zh: "大堂" },
  { word: "local", zh: "本地的" },
  { word: "lodge", zh: "小屋" },
  { word: "logic", zh: "逻辑" },
  { word: "lucky", zh: "幸运的" },
  { word: "lunch", zh: "午餐" },
  { word: "magic", zh: "魔法" },
  { word: "major", zh: "主要的" },
  { word: "maker", zh: "制造者" },
  { word: "maple", zh: "枫树" },
  { word: "march", zh: "行军" },
  { word: "match", zh: "比赛" },
  { word: "maybe", zh: "也许" },
  { word: "mayor", zh: "市长" },
  { word: "medal", zh: "奖牌" },
  { word: "media", zh: "媒体" },
  { word: "mercy", zh: "仁慈" },
  { word: "merit", zh: "优点" },
  { word: "metal", zh: "金属" },
  { word: "meter", zh: "米" },
  { word: "minor", zh: "次要的" },
  { word: "model", zh: "模型" },
  { word: "money", zh: "钱" },
  { word: "month", zh: "月份" },
  { word: "moral", zh: "道德的" },
  { word: "motor", zh: "发动机" },
  { word: "mount", zh: "山" },
  { word: "mouse", zh: "老鼠" },
  { word: "mouth", zh: "嘴" },
  { word: "movie", zh: "电影" },
  { word: "music", zh: "音乐" },
  { word: "naked", zh: "裸露的" },
  { word: "noble", zh: "高贵的" },
  { word: "noise", zh: "噪音" },
  { word: "north", zh: "北方" },
  { word: "novel", zh: "小说" },
  { word: "nurse", zh: "护士" },
  { word: "ocean", zh: "海洋" },
  { word: "offer", zh: "提供" },
  { word: "often", zh: "经常" },
  { word: "olive", zh: "橄榄" },
  { word: "onion", zh: "洋葱" },
  { word: "opera", zh: "歌剧" },
  { word: "orbit", zh: "轨道" },
  { word: "order", zh: "顺序" },
  { word: "other", zh: "其他的" },
  { word: "outer", zh: "外部的" },
  { word: "owner", zh: "主人" },
  { word: "paint", zh: "油漆" },
  { word: "panel", zh: "面板" },
  { word: "paper", zh: "纸" },
  { word: "party", zh: "聚会" },
  { word: "paste", zh: "粘贴" },
  { word: "patch", zh: "补丁" },
  { word: "pause", zh: "暂停" },
  { word: "peace", zh: "和平" },
  { word: "pearl", zh: "珍珠" },
  { word: "penny", zh: "便士" },
  { word: "phase", zh: "阶段" },
  { word: "phone", zh: "手机" },
  { word: "photo", zh: "照片" },
  { word: "piano", zh: "钢琴" },
  { word: "piece", zh: "一片" },
  { word: "pilot", zh: "飞行员" },
  { word: "pitch", zh: "音高" },
  { word: "place", zh: "地方" },
  { word: "plain", zh: "朴素的" },
  { word: "plane", zh: "飞机" },
  { word: "plant", zh: "植物" },
  { word: "plate", zh: "盘子" },
  { word: "plaza", zh: "广场" },
  { word: "point", zh: "观点" },
  { word: "polar", zh: "极地的" },
  { word: "porch", zh: "门廊" },
  { word: "pound", zh: "磅" },
  { word: "power", zh: "力量" },
  { word: "press", zh: "按压" },
  { word: "price", zh: "价格" },
  { word: "pride", zh: "骄傲" },
  { word: "prime", zh: "主要的" },
  { word: "print", zh: "打印" },
  { word: "prize", zh: "奖品" },
  { word: "proof", zh: "证据" },
  { word: "proud", zh: "自豪的" },
  { word: "queen", zh: "女王" },
  { word: "quest", zh: "探索" },
  { word: "quick", zh: "快速的" },
  { word: "quiet", zh: "安静的" },
  { word: "quota", zh: "配额" },
  { word: "radio", zh: "收音机" },
  { word: "raise", zh: "举起" },
  { word: "rally", zh: "集会" },
  { word: "range", zh: "范围" },
  { word: "rapid", zh: "迅速的" },
  { word: "ratio", zh: "比率" },
  { word: "reach", zh: "到达" },
  { word: "ready", zh: "准备好的" },
  { word: "realm", zh: "领域" },
  { word: "relax", zh: "放松" },
  { word: "reply", zh: "回复" },
  { word: "rider", zh: "骑手" },
  { word: "ridge", zh: "山脊" },
  { word: "right", zh: "正确的" },
  { word: "rival", zh: "对手" },
  { word: "river", zh: "河流" },
  { word: "roast", zh: "烘烤" },
  { word: "robot", zh: "机器人" },
  { word: "rocky", zh: "多岩石的" },
  { word: "rough", zh: "粗糙的" },
  { word: "round", zh: "圆形的" },
  { word: "route", zh: "路线" },
  { word: "royal", zh: "皇家的" },
  { word: "rural", zh: "乡村的" },
  { word: "saint", zh: "圣徒" },
  { word: "salad", zh: "沙拉" },
  { word: "sauce", zh: "酱汁" },
  { word: "scale", zh: "规模" },
  { word: "scarf", zh: "围巾" },
  { word: "scene", zh: "场景" },
  { word: "scent", zh: "香味" },
  { word: "scope", zh: "范围" },
  { word: "score", zh: "分数" },
  { word: "screw", zh: "螺丝" },
  { word: "sense", zh: "感觉" },
  { word: "serve", zh: "服务" },
  { word: "seven", zh: "七" },
  { word: "shade", zh: "阴影" },
  { word: "shake", zh: "摇晃" },
  { word: "shape", zh: "形状" },
  { word: "share", zh: "分享" },
  { word: "shark", zh: "鲨鱼" },
  { word: "sharp", zh: "锋利的" },
  { word: "sheep", zh: "绵羊" },
  { word: "sheet", zh: "床单" },
  { word: "shelf", zh: "架子" },
  { word: "shell", zh: "贝壳" },
  { word: "shift", zh: "转移" },
  { word: "shine", zh: "闪耀" },
  { word: "shirt", zh: "衬衫" },
  { word: "shock", zh: "震惊" },
  { word: "shore", zh: "海岸" },
  { word: "short", zh: "短的" },
  { word: "shout", zh: "喊叫" },
  { word: "sight", zh: "视力" },
  { word: "silly", zh: "傻的" },
  { word: "since", zh: "自从" },
  { word: "skill", zh: "技能" },
  { word: "sleep", zh: "睡觉" },
  { word: "slice", zh: "切片" },
  { word: "slide", zh: "滑动" },
  { word: "slope", zh: "斜坡" },
  { word: "smart", zh: "聪明的" },
  { word: "smile", zh: "微笑" },
  { word: "smoke", zh: "烟" },
  { word: "snack", zh: "小吃" },
  { word: "snake", zh: "蛇" },
  { word: "solar", zh: "太阳的" },
  { word: "solid", zh: "固体的" },
  { word: "solve", zh: "解决" },
  { word: "sorry", zh: "抱歉" },
  { word: "sound", zh: "声音" },
  { word: "south", zh: "南方" },
  { word: "space", zh: "空间" },
  { word: "spare", zh: "备用的" },
  { word: "spark", zh: "火花" },
  { word: "speak", zh: "说话" },
  { word: "speed", zh: "速度" },
  { word: "spell", zh: "拼写" },
  { word: "spend", zh: "花费" },
  { word: "spice", zh: "香料" },
  { word: "spine", zh: "脊柱" },
  { word: "split", zh: "分开" },
  { word: "sport", zh: "运动" },
  { word: "spray", zh: "喷雾" },
  { word: "squad", zh: "小队" },
  { word: "stack", zh: "堆叠" },
  { word: "staff", zh: "员工" },
  { word: "stage", zh: "舞台" },
  { word: "stair", zh: "楼梯" },
  { word: "stamp", zh: "邮票" },
  { word: "stand", zh: "站立" },
  { word: "start", zh: "开始" },
  { word: "state", zh: "状态" },
  { word: "steam", zh: "蒸汽" },
  { word: "steel", zh: "钢" },
  { word: "stick", zh: "棍子" },
  { word: "still", zh: "仍然" },
  { word: "stock", zh: "库存" },
  { word: "stone", zh: "石头" },
  { word: "store", zh: "商店" },
  { word: "storm", zh: "风暴" },
  { word: "story", zh: "故事" },
  { word: "stove", zh: "炉子" },
  { word: "straw", zh: "稻草" },
  { word: "strip", zh: "条带" },
  { word: "study", zh: "学习" },
  { word: "stuff", zh: "东西" },
  { word: "style", zh: "风格" },
  { word: "sugar", zh: "糖" },
  { word: "suite", zh: "套房" },
  { word: "sushi", zh: "寿司" },
  { word: "sweep", zh: "打扫" },
  { word: "sweet", zh: "甜的" },
  { word: "swift", zh: "迅速的" },
  { word: "swing", zh: "秋千" },
  { word: "sword", zh: "剑" },
  { word: "table", zh: "桌子" },
  { word: "taste", zh: "味道" },
  { word: "teach", zh: "教" },
  { word: "tempo", zh: "节奏" },
  { word: "tenth", zh: "第十" },
  { word: "thank", zh: "感谢" },
  { word: "theme", zh: "主题" },
  { word: "thick", zh: "厚的" },
  { word: "thief", zh: "小偷" },
  { word: "thing", zh: "东西" },
  { word: "think", zh: "思考" },
  { word: "third", zh: "第三" },
  { word: "thorn", zh: "刺" },
  { word: "those", zh: "那些" },
  { word: "three", zh: "三" },
  { word: "throw", zh: "扔" },
  { word: "tiger", zh: "老虎" },
  { word: "tight", zh: "紧的" },
  { word: "timer", zh: "计时器" },
  { word: "title", zh: "标题" },
  { word: "toast", zh: "吐司" },
  { word: "today", zh: "今天" },
  { word: "topic", zh: "话题" },
  { word: "torch", zh: "火炬" },
  { word: "total", zh: "总计" },
  { word: "touch", zh: "触摸" },
  { word: "tough", zh: "艰难的" },
  { word: "towel", zh: "毛巾" },
  { word: "tower", zh: "塔" },
  { word: "trace", zh: "痕迹" },
  { word: "track", zh: "轨道" },
  { word: "trade", zh: "贸易" },
  { word: "trail", zh: "小径" },
  { word: "train", zh: "火车" },
  { word: "treat", zh: "对待" },
  { word: "trend", zh: "趋势" },
  { word: "trial", zh: "审判" },
  { word: "tribe", zh: "部落" },
  { word: "trick", zh: "把戏" },
  { word: "truck", zh: "卡车" },
  { word: "truly", zh: "真实地" },
  { word: "trunk", zh: "树干" },
  { word: "trust", zh: "信任" },
  { word: "truth", zh: "真相" },
  { word: "tulip", zh: "郁金香" },
  { word: "tutor", zh: "家教" },
  { word: "ultra", zh: "极端的" },
  { word: "uncle", zh: "叔叔" },
  { word: "under", zh: "在下面" },
  { word: "union", zh: "工会" },
  { word: "unity", zh: "团结" },
  { word: "upper", zh: "上面的" },
  { word: "urban", zh: "城市的" },
  { word: "usage", zh: "用法" },
  { word: "usual", zh: "平常的" },
  { word: "vague", zh: "模糊的" },
  { word: "valid", zh: "有效的" },
  { word: "value", zh: "价值" },
  { word: "vapor", zh: "蒸汽" },
  { word: "vault", zh: "金库" },
  { word: "venue", zh: "场地" },
  { word: "video", zh: "视频" },
  { word: "vital", zh: "关键的" },
  { word: "vivid", zh: "生动的" },
  { word: "vocal", zh: "声音的" },
  { word: "voice", zh: "声音" },
  { word: "voter", zh: "选民" },
  { word: "wagon", zh: "马车" },
  { word: "waste", zh: "浪费" },
  { word: "watch", zh: "手表" },
  { word: "water", zh: "水" },
  { word: "weird", zh: "奇怪的" },
  { word: "whale", zh: "鲸鱼" },
  { word: "wheat", zh: "小麦" },
  { word: "wheel", zh: "轮子" },
  { word: "where", zh: "哪里" },
  { word: "which", zh: "哪个" },
  { word: "while", zh: "当……时" },
  { word: "white", zh: "白色" },
  { word: "whole", zh: "整个的" },
  { word: "width", zh: "宽度" },
  { word: "witch", zh: "女巫" },
  { word: "woman", zh: "女人" },
  { word: "world", zh: "世界" },
  { word: "worry", zh: "担心" },
  { word: "worse", zh: "更糟的" },
  { word: "worst", zh: "最糟的" },
  { word: "worth", zh: "值得" },
  { word: "would", zh: "将会" },
  { word: "wound", zh: "伤口" },
  { word: "write", zh: "写" },
  { word: "wrong", zh: "错误的" },
  { word: "yacht", zh: "游艇" },
  { word: "young", zh: "年轻的" },
  { word: "youth", zh: "青年" },
  { word: "zebra", zh: "斑马" },
  { word: "zesty", zh: "有活力的" },
];

const EMPTY_BEST: BestMap = {
  daily: { score: 0, durationMs: 0 },
  random: { score: 0, durationMs: 0 },
};

function readBest(): BestMap {
  if (typeof window === "undefined") return EMPTY_BEST;
  try {
    const raw = window.localStorage.getItem(BEST_KEY);
    if (!raw) return EMPTY_BEST;
    const parsed = JSON.parse(raw) as Partial<Record<Mode, Partial<BestEntry>>>;
    const pick = (mode: Mode): BestEntry => {
      const value = parsed?.[mode];
      return {
        score:
          typeof value?.score === "number" && Number.isFinite(value.score)
            ? Math.max(0, Math.round(value.score))
            : 0,
        durationMs:
          typeof value?.durationMs === "number" &&
          Number.isFinite(value.durationMs) &&
          value.durationMs > 0
            ? Math.round(value.durationMs)
            : 0,
      };
    };
    return { daily: pick("daily"), random: pick("random") };
  } catch {
    return EMPTY_BEST;
  }
}

function writeBest(best: BestMap) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(BEST_KEY, JSON.stringify(best));
  } catch {
    // 私密模式 / 存储被禁用时只保留当前会话里的最佳成绩。
  }
}

function todayKey(date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function hashText(text: string): number {
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function pickWord(mode: Mode, avoid?: string): WordEntry {
  if (mode === "daily") {
    return WORDS[hashText(`paopao-wordguess:${todayKey()}`) % WORDS.length];
  }
  let candidate = WORDS[Math.floor(Math.random() * WORDS.length)];
  for (let attempt = 0; attempt < 8 && candidate.word === avoid; attempt += 1) {
    candidate = WORDS[Math.floor(Math.random() * WORDS.length)];
  }
  return candidate;
}

/** Wordle 判定：先全部定位绿色，再用剩余字母数标记黄色，重复字母不会多算。 */
function evaluateGuess(guess: string, answer: string): Mark[] {
  const marks: Mark[] = new Array<Mark>(WORD_LENGTH).fill("absent");
  const remaining = new Map<string, number>();
  for (let index = 0; index < WORD_LENGTH; index += 1) {
    if (guess[index] === answer[index]) {
      marks[index] = "correct";
    } else {
      const letter = answer[index];
      remaining.set(letter, (remaining.get(letter) ?? 0) + 1);
    }
  }
  for (let index = 0; index < WORD_LENGTH; index += 1) {
    if (marks[index] === "correct") continue;
    const letter = guess[index];
    const left = remaining.get(letter) ?? 0;
    if (left > 0) {
      marks[index] = "present";
      remaining.set(letter, left - 1);
    }
  }
  return marks;
}

function scoreOf(attempts: number, durationMs: number, hinted: boolean): number {
  const seconds = Math.floor(durationMs / 1000);
  const base = 120 + (MAX_GUESSES - attempts + 1) * 140;
  const speed = Math.max(0, 360 - seconds * 3);
  return Math.max(60, base + speed - (hinted ? 120 : 0));
}

function minimumPositive(values: Array<number | null | undefined>): number | null {
  let result: number | null = null;
  for (const value of values) {
    if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
      continue;
    }
    if (result === null || value < result) result = value;
  }
  return result;
}

const KEYBOARD_LETTERS: readonly string[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("");

export function WordGuessGame({
  game,
  stat,
  onResult,
  onNotice,
}: MiniGameProps) {
  const [mode, setMode] = useState<Mode>("daily");
  const [answer, setAnswer] = useState<WordEntry>(() => pickWord("daily"));
  const [guesses, setGuesses] = useState<string[]>([]);
  const [draft, setDraft] = useState("");
  const [phase, setPhase] = useState<Phase>("idle");
  const [hintOpen, setHintOpen] = useState(false);
  const [score, setScore] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [finalDuration, setFinalDuration] = useState(0);
  const [best, setBest] = useState<BestMap>(() => readBest());
  const [message, setMessage] = useState("");
  const [shaking, setShaking] = useState(false);
  const [roundId, setRoundId] = useState(0);

  const answerRef = useRef(answer);
  const modeRef = useRef<Mode>(mode);
  const guessesRef = useRef<string[]>([]);
  const draftRef = useRef("");
  const phaseRef = useRef<Phase>("idle");
  const hintUsedRef = useRef(false);
  const startedAtRef = useRef<number | null>(null);
  const reportedRef = useRef(false);
  const shakeTimerRef = useRef<number | null>(null);

  answerRef.current = answer;
  modeRef.current = mode;
  guessesRef.current = guesses;
  draftRef.current = draft;
  phaseRef.current = phase;

  const statVariant =
    stat?.variants.find((item) => item.variant === "classic") ?? stat;
  const localBest = best[mode];
  const serverBestScore = statVariant?.bestScore ?? 0;
  const serverBestTime = statVariant?.bestDurationMs ?? null;
  const bestScore = Math.max(serverBestScore, localBest.score, score);
  const bestTime = minimumPositive([serverBestTime, localBest.durationMs]);

  const bumpShake = useCallback(() => {
    setShaking(true);
    if (shakeTimerRef.current !== null) {
      window.clearTimeout(shakeTimerRef.current);
    }
    shakeTimerRef.current = window.setTimeout(() => {
      shakeTimerRef.current = null;
      setShaking(false);
    }, 360);
  }, []);

  useEffect(() => {
    return () => {
      if (shakeTimerRef.current !== null) {
        window.clearTimeout(shakeTimerRef.current);
        shakeTimerRef.current = null;
      }
    };
  }, []);

  const beginRound = useCallback((nextMode: Mode, sameWord = false) => {
    const nextAnswer = sameWord
      ? answerRef.current
      : pickWord(nextMode, answerRef.current.word);
    answerRef.current = nextAnswer;
    modeRef.current = nextMode;
    setMode(nextMode);
    setAnswer(nextAnswer);
    guessesRef.current = [];
    setGuesses([]);
    draftRef.current = "";
    setDraft("");
    phaseRef.current = "playing";
    setPhase("playing");
    hintUsedRef.current = false;
    setHintOpen(false);
    setScore(0);
    setElapsed(0);
    setFinalDuration(0);
    setMessage("");
    setShaking(false);
    startedAtRef.current = Date.now();
    reportedRef.current = false;
    setRoundId((value) => value + 1);
  }, []);

  const restart = useCallback(() => {
    beginRound(modeRef.current, true);
  }, [beginRound]);

  const finish = useCallback(
    (won: boolean, nextGuesses: string[]) => {
      const startedAt = startedAtRef.current;
      const duration =
        startedAt === null ? 0 : Math.max(1, Date.now() - startedAt);
      const finalScore = won
        ? scoreOf(nextGuesses.length, duration, hintUsedRef.current)
        : 0;

      phaseRef.current = won ? "won" : "lost";
      setPhase(won ? "won" : "lost");
      setScore(finalScore);
      setFinalDuration(duration);
      setElapsed(duration);
      setMessage("");

      if (won) {
        setBest((previous) => {
          const entry = previous[modeRef.current];
          const nextEntry: BestEntry = {
            score: Math.max(entry.score, finalScore),
            durationMs:
              entry.durationMs > 0
                ? Math.min(entry.durationMs, duration)
                : duration,
          };
          const nextBest: BestMap = {
            ...previous,
            [modeRef.current]: nextEntry,
          };
          writeBest(nextBest);
          return nextBest;
        });
      }

      if (reportedRef.current) return;
      reportedRef.current = true;
      const modeLabel = modeRef.current === "daily" ? "每日挑战" : "随机挑战";
      const hintLabel = hintUsedRef.current ? " · 用了中文提示" : "";
      onResult({
        gameId: game.id,
        variant: game.defaultVariant,
        mode: "solo",
        result: won ? "win" : "complete",
        score: finalScore,
        durationMs: duration,
        detail: won
          ? `${modeLabel} · 第 ${nextGuesses.length} 次猜中 · 用时 ${formatClock(duration)}${hintLabel}`
          : `${modeLabel} · 6 次未猜中 · 答案 ${answerRef.current.word.toUpperCase()}`,
      });
      onNotice(
        won
          ? `猜中了！${answerRef.current.word.toUpperCase()}（${answerRef.current.zh}）· ${formatClock(duration)} · ${finalScore} 分，已记入战绩`
          : `本局没猜中，答案是 ${answerRef.current.word.toUpperCase()}（${answerRef.current.zh}），再来一局？`,
      );
    },
    [game.defaultVariant, game.id, onNotice, onResult],
  );

  const submit = useCallback(() => {
    if (phaseRef.current === "idle") {
      beginRound(modeRef.current);
      return;
    }
    if (phaseRef.current !== "playing") return;
    const guess = draftRef.current.trim().toLowerCase();
    if (guess.length !== WORD_LENGTH) {
      setMessage(`还需要 ${WORD_LENGTH - guess.length} 个字母`);
      bumpShake();
      return;
    }
    if (!/^[a-z]{5}$/.test(guess)) {
      setMessage("只能输入 5 个英文字母");
      bumpShake();
      return;
    }
    if (guessesRef.current.includes(guess)) {
      setMessage("这个单词已经猜过了");
      bumpShake();
      return;
    }

    const nextGuesses = [...guessesRef.current, guess];
    guessesRef.current = nextGuesses;
    setGuesses(nextGuesses);
    draftRef.current = "";
    setDraft("");
    setMessage("");

    if (guess === answerRef.current.word) {
      finish(true, nextGuesses);
    } else if (nextGuesses.length >= MAX_GUESSES) {
      finish(false, nextGuesses);
    }
  }, [beginRound, bumpShake, finish]);

  const appendLetter = useCallback((letter: string) => {
    if (phaseRef.current === "idle") {
      beginRound(modeRef.current);
    }
    if (phaseRef.current !== "playing") return;
    if (draftRef.current.length >= WORD_LENGTH) return;
    const next = `${draftRef.current}${letter.toUpperCase()}`;
    draftRef.current = next;
    setDraft(next);
    setMessage("");
  }, [beginRound]);

  const eraseLetter = useCallback(() => {
    if (phaseRef.current !== "playing") return;
    if (!draftRef.current.length) return;
    const next = draftRef.current.slice(0, -1);
    draftRef.current = next;
    setDraft(next);
    setMessage("");
  }, []);

  // 物理键盘：A–Z 输入、Enter 提交、退格删除；输入框里打字时不抢键。
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey) return;

      // 焦点在按钮上时把 Enter 让给按钮本身，键盘用户才能直接确认结算按钮。
      const onControl = target?.closest?.("button, a, [role='button']");
      if (onControl && event.key === "Enter") return;

      if (event.key === "Enter") {
        event.preventDefault();
        if (!event.repeat) submit();
        return;
      }
      if (event.key === "Backspace" || event.key === "Delete") {
        event.preventDefault();
        eraseLetter();
        return;
      }
      if (/^[a-zA-Z]$/.test(event.key)) {
        event.preventDefault();
        if (!event.repeat) appendLetter(event.key);
      }
    };
    window.addEventListener("keydown", onKeyDown, { passive: false });
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [appendLetter, eraseLetter, submit]);

  // 计时器：从点开始 / 第一次输入算起，结束时冻结。
  useEffect(() => {
    if (phase !== "playing") return;
    const tick = () => {
      const startedAt = startedAtRef.current;
      setElapsed(startedAt === null ? 0 : Math.max(0, Date.now() - startedAt));
    };
    tick();
    const timer = window.setInterval(tick, 500);
    return () => window.clearInterval(timer);
  }, [phase, roundId]);

  const letterStatus = useMemo(() => {
    const status = new Map<string, Mark>();
    const rank: Record<Mark, number> = { absent: 1, present: 2, correct: 3 };
    for (const guess of guesses) {
      const marks = evaluateGuess(guess, answer.word);
      for (let index = 0; index < WORD_LENGTH; index += 1) {
        const letter = guess[index].toUpperCase();
        const mark = marks[index];
        const previous = status.get(letter);
        if (!previous || rank[mark] > rank[previous]) status.set(letter, mark);
      }
    }
    return status;
  }, [answer.word, guesses]);

  const rows = useMemo(() => {
    return Array.from({ length: MAX_GUESSES }, (_, row) => {
      const submitted = guesses[row];
      if (submitted) {
        return {
          letters: submitted.toUpperCase().split(""),
          marks: evaluateGuess(submitted, answer.word),
          draft: false,
        };
      }
      if (row === guesses.length) {
        const letters = draft.toUpperCase().split("");
        return {
          letters: Array.from(
            { length: WORD_LENGTH },
            (_, index) => letters[index] ?? "",
          ),
          marks: null,
          draft: true,
        };
      }
      return {
        letters: new Array<string>(WORD_LENGTH).fill(""),
        marks: null,
        draft: false,
      };
    });
  }, [answer.word, draft, guesses]);

  const keyboardLetters = KEYBOARD_LETTERS;
  const playing = phase === "playing";
  const finished = phase === "won" || phase === "lost";
  const canChangeMode = phase === "idle" || finished;
  const selectedMode = mode;
  const attemptsLeft = MAX_GUESSES - guesses.length;

  return (
    <div className="pop-game pop-wg" data-testid="wordguess-game">
      <div className="pop-toolbar">
        <div
          className="pop-seg"
          role="tablist"
          aria-label="猜单词模式"
        >
          {(
            [
              { id: "daily" as Mode, label: "每日" },
              { id: "random" as Mode, label: "随机" },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={selectedMode === item.id}
              className={`pop-seg-item${selectedMode === item.id ? " pop-is-active" : ""}`}
              disabled={!canChangeMode}
              onClick={() => {
                if (selectedMode === item.id) return;
                if (finished) {
                  beginRound(item.id);
                  return;
                }
                setMode(item.id);
                modeRef.current = item.id;
                setAnswer(pickWord(item.id, answerRef.current.word));
                setHintOpen(false);
                setMessage("");
              }}
            >
              {item.label}
            </button>
          ))}
        </div>
        <div className="pop-actions">
          <button
            type="button"
            className="pop-btn"
            data-testid="wordguess-restart"
            onClick={restart}
            aria-label="重置本局猜单词"
          >
            <Icon name="refresh" size={15} />
            重开
          </button>
        </div>
      </div>

      <div className="pop-hud">
        <span className="pop-hud-item">
          <small>用时</small>
          <b className="pop-mono">{formatClock(elapsed)}</b>
        </span>
        <span className="pop-hud-item">
          <small>已猜</small>
          <b>
            {guesses.length}
            <em>/{MAX_GUESSES}</em>
          </b>
        </span>
        <span className="pop-hud-item">
          <small>得分</small>
          <b>{score}</b>
        </span>
        <span className="pop-hud-item">
          <small>最高分</small>
          <b>{bestScore}</b>
        </span>
      </div>

      <div className="pop-record">
        <span>
          <span className={`pop-pill${mode === "daily" ? " pop-pill-accent" : ""}`}>
            {mode === "daily" ? `每日 · ${todayKey().slice(5)}` : "随机挑战"}
          </span>
          <em className="pop-sep">·</em>
          最快 <b>{bestTime === null ? "—" : formatClock(bestTime)}</b>
        </span>
        <span>
          剩余 {attemptsLeft} 次
          <em className="pop-sep">·</em>
          已玩 {stat?.plays ?? 0} 局 · 胜 {stat?.wins ?? 0}
        </span>
      </div>

      <div className="pop-wg-stage">
        <div
          className={`pop-wg-board${shaking ? " pop-is-shaking" : ""}`}
          data-testid="wordguess-board"
          role="grid"
          aria-label="猜单词棋盘：6 行，每行 5 个字母"
          aria-rowcount={MAX_GUESSES}
          aria-colcount={WORD_LENGTH}
        >
          {rows.map((row, rowIndex) => (
            <div
              key={rowIndex}
              className={`pop-wg-row${row.draft ? " pop-is-draft" : ""}`}
              role="row"
              aria-label={`第 ${rowIndex + 1} 行${
                row.marks
                  ? `：${row.letters.join("")}`
                  : row.draft && row.letters.some(Boolean)
                    ? `：正在输入 ${row.letters.filter(Boolean).join("")}`
                    : "：空"
              }`}
            >
              {row.letters.map((letter, index) => {
                const mark = row.marks?.[index] ?? null;
                return (
                  <div
                    key={index}
                    role="gridcell"
                    className={`pop-wg-tile${
                      letter ? " pop-is-filled" : ""
                    }${mark ? ` pop-is-${mark}` : ""}${row.draft ? " pop-is-draft" : ""}`}
                    style={
                      mark
                        ? { animationDelay: `${index * 90}ms` }
                        : undefined
                    }
                    aria-label={
                      mark
                        ? `${letter}，${
                            mark === "correct"
                              ? "位置正确"
                              : mark === "present"
                                ? "字母存在但位置不对"
                                : "不在答案里"
                          }`
                        : letter || "空"
                    }
                  >
                    {letter}
                  </div>
                );
              })}
            </div>
          ))}
        </div>

        {phase === "idle" ? (
          <div
            className="pop-overlay"
            role="dialog"
            aria-modal="true"
            aria-label="开始猜单词"
          >
            <div className="pop-overlay-card pop-overlay-start">
              <span className="pop-overlay-icon" aria-hidden="true">
                <Icon name="pencil" size={24} />
              </span>
              <b className="pop-overlay-title">猜出 5 字母单词</b>
              <p className="pop-overlay-sub">
                6 次机会。绿色代表字母和位置都对，黄色代表字母在词里但位置不对，
                灰色代表答案里没有这个字母。
              </p>
              <div className="pop-overlay-rules">
                <span>每日一题 · 每天同一个单词</span>
                <span>支持实体键盘和屏幕字母键盘</span>
                <span>卡住了可以看中文释义</span>
              </div>
              <div className="pop-overlay-actions">
                <button
                  type="button"
                  className="pop-btn pop-btn-primary"
                  onClick={() => beginRound(mode)}
                >
                  开始{selectedMode === "daily" ? "今日挑战" : "一局"}
                </button>
                <button
                  type="button"
                  className="pop-btn"
                  onClick={() => beginRound("random")}
                >
                  随机一局
                </button>
              </div>
            </div>
          </div>
        ) : null}

        {finished ? (
          <div
            className="pop-overlay"
            data-testid="wordguess-result"
            role="dialog"
            aria-modal="true"
            aria-label={phase === "won" ? "猜中了" : "本局结束"}
          >
            <div className="pop-overlay-card">
              <span className="pop-overlay-icon" aria-hidden="true">
                <Icon name={phase === "won" ? "trophy" : "help"} size={24} />
              </span>
              <b className="pop-overlay-title">
                {phase === "won" ? "猜中了！" : "差一点"}
              </b>
              <p className="pop-overlay-word">
                {answer.word.toUpperCase()}
                <small>{answer.zh}</small>
              </p>
              <div className="pop-overlay-grid">
                <span>
                  <small>用时</small>
                  <b className="pop-mono">{formatClock(finalDuration)}</b>
                </span>
                <span>
                  <small>次数</small>
                  <b>
                    {guesses.length}/{MAX_GUESSES}
                  </b>
                </span>
                <span>
                  <small>得分</small>
                  <b>{score}</b>
                </span>
              </div>
              <p className="pop-overlay-sub">
                {phase === "won"
                  ? `本地最高 ${Math.max(best[mode].score, score)} 分 · 最快 ${
                      bestTime === null ? "—" : formatClock(bestTime)
                    }`
                  : "答案已揭晓，明天的每日挑战会换一个新单词。"}
              </p>
              <div className="pop-overlay-actions">
                <button
                  type="button"
                  className="pop-btn pop-btn-primary"
                  onClick={() => beginRound("random")}
                >
                  再来一局
                </button>
                <button
                  type="button"
                  className="pop-btn"
                  onClick={() => beginRound(mode, true)}
                >
                  重玩本词
                </button>
              </div>
            </div>
          </div>
        ) : null}
      </div>

      <div className="pop-wg-hint">
        {hintOpen ? (
          <span className="pop-wg-meaning">
            <Icon name="help" size={14} />
            释义：<b>{answer.zh}</b>
            {playing ? <small>（提示会略微扣分）</small> : null}
          </span>
        ) : (
          <button
            type="button"
            className="pop-btn pop-btn-quiet"
            onClick={() => {
              if (!playing || hintOpen) return;
              hintUsedRef.current = true;
              setHintOpen(true);
            }}
            disabled={!playing || hintOpen}
          >
            <Icon name="help" size={14} />
            中文提示
          </button>
        )}
        <span className="pop-wg-message" aria-live="polite">
          {message ||
            (playing
              ? draft.length === WORD_LENGTH
                ? "按 Enter 提交，或用屏幕键盘提交"
                : "A–Z 输入字母 · 回车提交 · 退格删除"
              : " ")}
        </span>
      </div>

      <div
        className="pop-wg-keyboard"
        data-testid="wordguess-keyboard"
        aria-label="屏幕字母键盘"
      >
        <div className="pop-wg-letters">
          {keyboardLetters.map((letter) => {
            const mark = letterStatus.get(letter);
            return (
              <button
                key={letter}
                type="button"
                className={`pop-wg-key${mark ? ` pop-is-${mark}` : ""}`}
                disabled={!playing}
                onClick={() => appendLetter(letter)}
                aria-label={`字母 ${letter}${mark ? (mark === "correct" ? "，位置正确" : mark === "present" ? "，在答案中" : "，不在答案中") : ""}`}
              >
                {letter}
              </button>
            );
          })}
        </div>
        <div className="pop-wg-key-actions">
          <button
            type="button"
            className="pop-wg-key pop-wg-del"
            disabled={!playing}
            onClick={eraseLetter}
            aria-label="删除上一个字母"
          >
            <span className="pop-wg-del-icon" aria-hidden="true">⌫</span>
            删除
          </button>
          <button
            type="button"
            className="pop-wg-key pop-wg-enter"
            disabled={!playing}
            onClick={submit}
            aria-label="提交当前单词"
          >
            提交
            <Icon name="check" size={16} />
          </button>
        </div>
      </div>

      <p className="pop-foot">
        <Icon name="help" size={13} />
        <span>
          经典猜词规则：绿色 = 位置正确，黄色 = 字母存在但位置不对，灰色 = 不在答案里。
          内置 {WORDS.length} 个常见 5 字母单词，中文释义来自本地词库。
        </span>
      </p>
    </div>
  );
}
