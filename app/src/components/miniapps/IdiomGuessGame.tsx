import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { formatClock } from "../../../../shared/miniapps.ts";
import { Icon } from "../Icon.tsx";
import type { MiniGameProps } from "./types.ts";
import "./popular.css";
import "./newgames.css";

type Phase = "idle" | "playing" | "won" | "lost";
type Mark = "correct" | "present" | "absent";

type IdiomEntry = { word: string; zh: string };

const IDIOM_LENGTH = 4;
const MAX_GUESSES = 6;
const BEST_KEY = "paopao:popular:idiomguess:best";

/**
 * 内置成语词库：答案与释义都来自这里，不联网。
 * 全部为常见四字成语，按拼音首字母大致排列，便于人工核对重复。
 */
const IDIOMS: readonly IdiomEntry[] = [
  { word: "安居乐业", zh: "安定地生活，愉快地工作" },
  { word: "跋山涉水", zh: "翻山越岭，趟水过河" },
  { word: "百发百中", zh: "每次都命中，形容箭法或枪法高明" },
  { word: "百折不挠", zh: "无论受多少挫折都不退缩" },
  { word: "半途而废", zh: "事情没做完就停止" },
  { word: "包罗万象", zh: "内容丰富，应有尽有" },
  { word: "抱薪救火", zh: "用错误的方法消除灾祸，反而扩大" },
  { word: "杯弓蛇影", zh: "疑神疑鬼，自相惊扰" },
  { word: "背井离乡", zh: "离开家乡到外地生活" },
  { word: "本末倒置", zh: "把主次、轻重搞反了" },
  { word: "闭月羞花", zh: "形容女子容貌极美" },
  { word: "变化多端", zh: "变化很多，样式繁多" },
  { word: "标新立异", zh: "提出新奇主张，与众不同" },
  { word: "彬彬有礼", zh: "形容文雅而有礼貌" },
  { word: "冰天雪地", zh: "冰雪漫天盖地，非常寒冷" },
  { word: "病入膏肓", zh: "病情严重到无法医治" },
  { word: "伯乐相马", zh: "善于发现和举荐人才" },
  { word: "不屈不挠", zh: "在压力面前毫不屈服" },
  { word: "不约而同", zh: "事先没有商量而意见或行动一致" },
  { word: "不知所措", zh: "不知道怎么办才好" },
  { word: "才高八斗", zh: "形容人极有才华" },
  { word: "沧海一粟", zh: "大海里的一粒谷子，比喻非常渺小" },
  { word: "草木皆兵", zh: "惊慌时疑神疑鬼" },
  { word: "层出不穷", zh: "接连不断地出现，没有穷尽" },
  { word: "长年累月", zh: "形容经历很多年月，时间漫长" },
  { word: "超群绝伦", zh: "超出众人，同辈中无人可比" },
  { word: "车水马龙", zh: "车马来往不断，热闹繁华" },
  { word: "乘风破浪", zh: "志向远大，奋勇前进" },
  { word: "吃苦在前", zh: "享受在后，先人后己的精神" },
  { word: "出类拔萃", zh: "才能超出同类之上" },
  { word: "川流不息", zh: "行人车马像水流一样连续不断" },
  { word: "吹毛求疵", zh: "故意挑剔毛病，寻找差错" },
  { word: "垂头丧气", zh: "形容失望或受挫时情绪低落" },
  { word: "唇齿相依", zh: "关系密切，互相依存" },
  { word: "从容不迫", zh: "镇定沉着，不慌不忙" },
  { word: "粗心大意", zh: "做事马虎，不细心" },
  { word: "寸步不离", zh: "距离极近，一直跟在身边" },
  { word: "打草惊蛇", zh: "行动不慎，惊动了对方" },
  { word: "大公无私", zh: "一心为公，没有私心" },
  { word: "大海捞针", zh: "比喻极难找到" },
  { word: "大器晚成", zh: "能担当重任的人要经过长期锻炼" },
  { word: "大同小异", zh: "大体相同，略有差异" },
  { word: "单刀直入", zh: "说话直截了当，不绕弯子" },
  { word: "胆大心细", zh: "办事果断又考虑周密" },
  { word: "道听途说", zh: "路上听来又在路上传播的消息" },
  { word: "得不偿失", zh: "得到的抵不上失去的" },
  { word: "灯红酒绿", zh: "寻欢作乐的腐化生活景象" },
  { word: "滴水穿石", zh: "坚持不懈，事情总会成功" },
  { word: "地大物博", zh: "土地广阔，物产丰富" },
  { word: "颠倒是非", zh: "把对的说成错，错的说成对" },
  { word: "调虎离山", zh: "用计使对方离开原来的地方" },
  { word: "东张西望", zh: "四处张望，心神不定" },
  { word: "独树一帜", zh: "自成一家，风格独特" },
  { word: "对症下药", zh: "针对具体问题采取有效措施" },
  { word: "断章取义", zh: "不顾全文，孤立地取一段意思" },
  { word: "对答如流", zh: "回答问话像流水一样流畅" },
  { word: "夺眶而出", zh: "眼泪一下子涌出眼眶" },
  { word: "翻山越岭", zh: "翻越不少山岭，形容旅途艰辛" },
  { word: "反躬自省", zh: "回过头来检查自己的过错" },
  { word: "方兴未艾", zh: "正在蓬勃发展，一时不会停止" },
  { word: "飞蛾扑火", zh: "自取灭亡" },
  { word: "分门别类", zh: "按事物性质归类整理" },
  { word: "风和日丽", zh: "天气晴朗暖和" },
  { word: "风雨同舟", zh: "共历患难，同舟共济" },
  { word: "逢凶化吉", zh: "遇到凶险转化为吉祥" },
  { word: "扶老携幼", zh: "搀着老人，领着孩子" },
  { word: "负重致远", zh: "背着重东西走远路，能担当重任" },
  { word: "肝胆相照", zh: "真心相见，坦诚相待" },
  { word: "高瞻远瞩", zh: "站得高看得远，眼光远大" },
  { word: "根深蒂固", zh: "基础牢固，不容易动摇" },
  { word: "功成名就", zh: "事业有成，声名远扬" },
  { word: "孤注一掷", zh: "危急时用尽全部力量冒险一搏" },
  { word: "古往今来", zh: "从古代到现在" },
  { word: "瓜熟蒂落", zh: "条件成熟，事情自然成功" },
  { word: "光明磊落", zh: "胸怀坦荡，正大光明" },
  { word: "国泰民安", zh: "国家太平，人民安乐" },
  { word: "海阔天空", zh: "形容无拘无束或想像不受限制" },
  { word: "含辛茹苦", zh: "忍受辛苦地过日子" },
  { word: "好高骛远", zh: "不切实际地追求过高目标" },
  { word: "和颜悦色", zh: "脸色和蔼喜悦" },
  { word: "鹤立鸡群", zh: "才能或仪表在众人中十分突出" },
  { word: "后来居上", zh: "后来的人或事物胜过先前的" },
  { word: "花好月圆", zh: "美好圆满的生活景象" },
  { word: "化险为夷", zh: "使危险转变为平安" },
  { word: "画龙点睛", zh: "在关键处用精辟语句点明主旨" },
  { word: "欢天喜地", zh: "非常高兴" },
  { word: "恍然大悟", zh: "一下子明白过来" },
  { word: "灰心丧气", zh: "因失败或不顺利而失去信心" },
  { word: "回心转意", zh: "改变原来的想法和态度" },
  { word: "精益求精", zh: "好了还求更好" },
  { word: "九牛一毛", zh: "极大数量中微不足道的一部分" },
  { word: "举世闻名", zh: "全世界都知道，非常著名" },
  { word: "聚精会神", zh: "注意力高度集中" },
  { word: "卷土重来", zh: "失败后重新恢复势力再来" },
  { word: "开卷有益", zh: "读书总有好处" },
  { word: "开天辟地", zh: "前所未有，第一次出现" },
  { word: "侃侃而谈", zh: "说话理直气壮、从容不迫" },
  { word: "刻舟求剑", zh: "拘泥成法，不知变通" },
  { word: "空前绝后", zh: "以前没有过，以后也不会有" },
  { word: "口若悬河", zh: "说话滔滔不绝，能言善辩" },
  { word: "脍炙人口", zh: "诗文或事物人人赞美流传" },
  { word: "来龙去脉", zh: "事情的前因后果" },
  { word: "狼狈为奸", zh: "坏人勾结一起干坏事" },
  { word: "老生常谈", zh: "听惯了的老话，毫无新意" },
  { word: "雷厉风行", zh: "执行政策法令严格迅速" },
  { word: "冷嘲热讽", zh: "用尖刻辛辣的话讥讽嘲笑" },
  { word: "理直气壮", zh: "理由充分，说话气势就壮" },
  { word: "力挽狂澜", zh: "尽力挽回危险的局势" },
  { word: "两全其美", zh: "做事顾全两方面都好" },
  { word: "量力而行", zh: "按照自己能力大小去做事" },
  { word: "琳琅满目", zh: "美好的东西很多，眼前全是" },
  { word: "淋漓尽致", zh: "描述得非常细致、彻底" },
  { word: "灵机一动", zh: "突然想出好办法" },
  { word: "柳暗花明", zh: "困境中出现转机与希望" },
  { word: "龙飞凤舞", zh: "笔势舒展活泼，也形容字迹潦草" },
  { word: "炉火纯青", zh: "技艺达到纯熟完美的境界" },
  { word: "路不拾遗", zh: "社会风气良好，没人捡走失物" },
  { word: "络绎不绝", zh: "人马车辆来往不断" },
  { word: "满载而归", zh: "收获满满地回来" },
  { word: "毛遂自荐", zh: "自告奋勇，自己推荐自己" },
  { word: "茅塞顿开", zh: "忽然理解、领会了" },
  { word: "美中不足", zh: "虽然很好，但还有缺陷" },
  { word: "门当户对", zh: "婚嫁双方家庭条件相当" },
  { word: "梦寐以求", zh: "睡梦中都在追求，渴望之极" },
  { word: "妙笔生花", zh: "文笔极佳，写出佳作" },
  { word: "名列前茅", zh: "名次排在前面" },
  { word: "名落孙山", zh: "考试落榜或选拔未被录取" },
  { word: "明察秋毫", zh: "目光敏锐，连极小事物都看得清" },
  { word: "明哲保身", zh: "回避斗争保全自己" },
  { word: "鸣锣开道", zh: "为某人某事造声势" },
  { word: "墨守成规", zh: "守着老规矩不肯改变" },
  { word: "目不转睛", zh: "看得非常专注" },
  { word: "南辕北辙", zh: "行动和目的正好相反" },
  { word: "内忧外患", zh: "内部的忧患和外部的祸乱" },
  { word: "年富力强", zh: "年轻且精力旺盛" },
  { word: "宁死不屈", zh: "宁可牺牲也不屈服" },
  { word: "弄虚作假", zh: "耍花招欺骗人" },
  { word: "呕心沥血", zh: "费尽心思，耗尽心血" },
  { word: "排山倒海", zh: "声势浩大，力量强盛" },
  { word: "旁敲侧击", zh: "说话绕弯子，不直说本意" },
  { word: "披星戴月", zh: "早出晚归，连夜奔波" },
  { word: "匹夫有责", zh: "普通人也对国家大事有责任" },
  { word: "贫病交加", zh: "贫穷和疾病一起压在身上" },
  { word: "平易近人", zh: "态度谦和，让人容易接近" },
  { word: "破釜沉舟", zh: "下定决心，不留退路" },
  { word: "扑朔迷离", zh: "事情错综复杂，难以分辨" },
  { word: "七上八下", zh: "心里慌乱不安" },
  { word: "齐心协力", zh: "认识一致，共同努力" },
  { word: "旗鼓相当", zh: "双方力量不相上下" },
  { word: "杞人忧天", zh: "为不必要的事担忧" },
  { word: "气喘吁吁", zh: "呼吸急促，大口喘气" },
  { word: "千钧一发", zh: "情况万分危急" },
  { word: "千里迢迢", zh: "路途十分遥远" },
  { word: "前车之鉴", zh: "把前人的失败当作教训" },
  { word: "前赴后继", zh: "前面的人冲上去，后面紧跟着上" },
  { word: "潜移默化", zh: "思想性格在不知不觉中受影响" },
  { word: "强词夺理", zh: "无理强辩，硬说成有理" },
  { word: "锲而不舍", zh: "坚持到底，不肯放弃" },
  { word: "琴棋书画", zh: "弹琴、下棋、写字、绘画等技艺" },
  { word: "青山绿水", zh: "美好的自然景色" },
  { word: "青出于蓝", zh: "学生超过老师，后人胜过前人" },
  { word: "情不自禁", zh: "感情激动，控制不住自己" },
  { word: "晴空万里", zh: "天空晴朗无云" },
  { word: "秋高气爽", zh: "秋天天空明净，气候凉爽" },
  { word: "求同存异", zh: "找出共同点，保留不同意见" },
  { word: "取长补短", zh: "吸取别人长处，弥补自己不足" },
  { word: "全神贯注", zh: "全部精神集中在一点上" },
  { word: "热火朝天", zh: "场面、情绪或气氛热烈高涨" },
  { word: "人山人海", zh: "聚集的人非常多" },
  { word: "日新月异", zh: "发展变化快，不断出现新事物" },
  { word: "入木三分", zh: "描写或议论深刻有力" },
  { word: "三顾茅庐", zh: "诚心诚意一再邀请有贤能的人" },
  { word: "三思而行", zh: "经过反复考虑再行动" },
  { word: "山清水秀", zh: "风景优美" },
  { word: "善始善终", zh: "事情从开头到结尾都做得很好" },
  { word: "赏心悦目", zh: "看了美好的景物心情舒畅" },
  { word: "身临其境", zh: "仿佛亲自到了那个境地" },
  { word: "深谋远虑", zh: "计划周密，考虑长远" },
  { word: "深思熟虑", zh: "深入细致地反复考虑" },
  { word: "神采奕奕", zh: "精神饱满，容光焕发" },
  { word: "事半功倍", zh: "用力小收效大" },
  { word: "事在人为", zh: "事情的成功全靠人的努力" },
  { word: "守株待兔", zh: "妄想不劳而获，坐享其成" },
  { word: "首屈一指", zh: "位居第一" },
  { word: "熟视无睹", zh: "经常看到却像没看见一样" },
  { word: "鼠目寸光", zh: "目光短浅，缺乏远见" },
  { word: "水深火热", zh: "人民生活处境极端困难" },
  { word: "顺水推舟", zh: "顺着趋势办事情" },
  { word: "说一不二", zh: "说话算数，说到做到" },
  { word: "深思熟虑", zh: "周密地考虑，深思熟虑地谋划" },
  { word: "四面八方", zh: "各个方向、各个方面" },
  { word: "素不相识", zh: "向来不认识" },
  { word: "随波逐流", zh: "没有主见，跟着别人走" },
  { word: "损人利己", zh: "损害别人来使自己得益" },
  { word: "泰然自若", zh: "镇定镇静，毫不在意的样子" },
  { word: "贪得无厌", zh: "贪心不知满足" },
  { word: "谈笑风生", zh: "说话有说有笑，兴致很高" },
  { word: "昙花一现", zh: "美好事物出现不久就消失" },
  { word: "堂堂正正", zh: "光明正大，光明磊落" },
  { word: "滔滔不绝", zh: "说话连续不断" },
  { word: "天长地久", zh: "时间悠久，情谊永恒" },
  { word: "天衣无缝", zh: "事物完美自然，没有破绽" },
  { word: "挺身而出", zh: "遇危难时勇敢地站出来" },
  { word: "同甘共苦", zh: "一同享乐，一同吃苦" },
  { word: "铜墙铁壁", zh: "防御十分坚固，不可摧毁" },
  { word: "痛改前非", zh: "彻底改正以前的错误" },
  { word: "土崩瓦解", zh: "彻底垮台或失败" },
  { word: "推陈出新", zh: "去掉旧事物的糟粕，取其精华" },
  { word: "脱颖而出", zh: "本领全部显露出来" },
  { word: "外强中干", zh: "外表强大，实际空虚" },
  { word: "完璧归赵", zh: "原物完整无损地归还本人" },
  { word: "万无一失", zh: "非常有把握，绝对不会出差错" },
  { word: "望尘莫及", zh: "远远落后，追赶不上" },
  { word: "微不足道", zh: "非常渺小，不值一提" },
  { word: "为非作歹", zh: "做各种坏事" },
  { word: "围魏救赵", zh: "攻击后方迫使对方撤兵的战术" },
  { word: "唯利是图", zh: "只贪图利益，别的都不顾" },
  { word: "蔚然成风", zh: "逐渐发展壮大形成良好风气" },
  { word: "温故知新", zh: "温习旧知识，获得新的理解" },
  { word: "闻鸡起舞", zh: "有志之士及时奋发努力" },
  { word: "稳如泰山", zh: "形容极其稳固牢靠" },
  { word: "问心无愧", zh: "自我反省，没有什么可愧疚的" },
  { word: "瓮中捉鳖", zh: "手到擒来，非常有把握" },
  { word: "无懈可击", zh: "没有一点破绽，找不到漏洞" },
  { word: "五彩缤纷", zh: "颜色繁多，色彩艳丽" },
  { word: "物尽其用", zh: "充分发挥各种东西的效用" },
  { word: "雾里看花", zh: "对事物模糊不清" },
  { word: "熙熙攘攘", zh: "人来人往，非常热闹" },
  { word: "息息相关", zh: "关系非常密切" },
  { word: "嬉皮笑脸", zh: "嬉笑不严肃的样子" },
  { word: "喜怒无常", zh: "一会儿高兴一会儿生气，变化不定" },
  { word: "洗耳恭听", zh: "专心恭敬地听别人讲话" },
  { word: "先见之明", zh: "能预先看清问题的眼光" },
  { word: "险象环生", zh: "危险的局面不断出现" },
  { word: "相辅相成", zh: "互相配合，互相促进" },
  { word: "想入非非", zh: "胡思乱想，脱离实际" },
  { word: "逍遥法外", zh: "犯了法却没有受到法律制裁" },
  { word: "小题大做", zh: "把小事当作大事来处理" },
  { word: "心安理得", zh: "自认为事情做得合理，心里很坦然" },
  { word: "心旷神怡", zh: "心情舒畅，精神愉快" },
  { word: "心平气和", zh: "心情平静，态度温和" },
  { word: "欣欣向荣", zh: "事业蓬勃发展，兴旺昌盛" },
  { word: "新陈代谢", zh: "新旧更替的自然规律" },
  { word: "兴高采烈", zh: "兴致高，情绪热烈" },
  { word: "胸有成竹", zh: "做事之前已有完整的谋划打算" },
  { word: "雄心壮志", zh: "伟大的理想和宏伟的志愿" },
  { word: "袖手旁观", zh: "置身事外，不参与不过问" },
  { word: "虚张声势", zh: "假造声势，借以吓人" },
  { word: "雪中送炭", zh: "在别人急需时给予帮助" },
  { word: "循规蹈矩", zh: "遵守规则，不敢违反" },
  { word: "寻根究底", zh: "追问一件事的原由底细" },
  { word: "鸦雀无声", zh: "非常安静，一点声音都没有" },
  { word: "烟消云散", zh: "事物完全消失" },
  { word: "言而有信", zh: "说话靠得住，有信用" },
  { word: "言过其实", zh: "话说得过分，超过了实际情况" },
  { word: "奄奄一息", zh: "只剩微弱气息，临近死亡" },
  { word: "扬长避短", zh: "发扬长处，回避短处" },
  { word: "扬眉吐气", zh: "摆脱压抑后心情舒畅" },
  { word: "野心勃勃", zh: "非常大的野心" },
  { word: "夜以继日", zh: "日夜不停，加紧工作" },
  { word: "一鸣惊人", zh: "平时默默无闻，一下子做出惊人成绩" },
  { word: "一诺千金", zh: "说话极有信用" },
  { word: "一丝不苟", zh: "办事认真，连最细微的地方也不马虎" },
  { word: "一意孤行", zh: "不听劝告，固执地按自己的意愿行事" },
  { word: "以身作则", zh: "用自己的行动做榜样" },
  { word: "异想天开", zh: "想法离奇，不切实际" },
  { word: "饮水思源", zh: "不忘本，不忘恩情" },
  { word: "应有尽有", zh: "该有的全都有" },
  { word: "迎刃而解", zh: "主要问题解决，其他问题跟着解决" },
  { word: "游手好闲", zh: "游荡懒散，不愿劳动" },
  { word: "有备无患", zh: "事先有准备就可以避免祸患" },
  { word: "有口皆碑", zh: "人人称赞" },
  { word: "愚公移山", zh: "下定决心不怕困难，坚持就一定成功" },
  { word: "雨过天晴", zh: "情况由坏变好" },
  { word: "语重心长", zh: "言辞恳切，情意深长" },
  { word: "玉树临风", zh: "人风度潇洒，姿容秀美" },
  { word: "原形毕露", zh: "本来面目完全暴露" },
  { word: "缘木求鱼", zh: "方向或办法不对，达不到目的" },
  { word: "约法三章", zh: "事先讲明，共同遵守" },
  { word: "跃跃欲试", zh: "心里急切地想试试" },
  { word: "运筹帷幄", zh: "在后方制定作战策略" },
  { word: "杂乱无章", zh: "乱七八糟，没有条理" },
  { word: "再接再厉", zh: "继续努力，更加努力" },
  { word: "赞叹不已", zh: "不停地称赞" },
  { word: "曾几何时", zh: "时间过去没有多久" },
  { word: "沾沾自喜", zh: "自以为很好而得意的样子" },
  { word: "瞻前顾后", zh: "做事谨慎，也形容顾虑太多" },
  { word: "斩草除根", zh: "清除祸根，不留后患" },
  { word: "战战兢兢", zh: "因害怕而小心谨慎的样子" },
  { word: "张冠李戴", zh: "弄错了对象，认错了事实" },
  { word: "招兵买马", zh: "扩充人员，组织或扩大力量" },
  { word: "遮天蔽日", zh: "遮住天空和太阳，声势浩大" },
  { word: "真知灼见", zh: "正确而透彻的见解" },
  { word: "震耳欲聋", zh: "声音大得快要震聋耳朵" },
  { word: "争分夺秒", zh: "抓紧时间，一分一秒也不放过" },
  { word: "蒸蒸日上", zh: "事业不断向上发展" },
  { word: "郑重其事", zh: "对事情严肃认真地对待" },
  { word: "知恩图报", zh: "记住别人的恩情并设法报答" },
  { word: "指鹿为马", zh: "颠倒黑白，混淆是非" },
  { word: "众志成城", zh: "万众一心，坚如城墙" },
  { word: "周而复始", zh: "不断循环往复" },
  { word: "专心致志", zh: "心思专一，聚精会神" },
  { word: "追根溯源", zh: "追究事物产生的根源" },
  { word: "谆谆教导", zh: "恳切耐心地劝告、教导" },
  { word: "自暴自弃", zh: "自甘堕落，不求上进" },
  { word: "自得其乐", zh: "自己体会到其中的乐趣" },
  { word: "自力更生", zh: "依靠自己的力量发展事业" },
  { word: "自强不息", zh: "努力向上，永不松懈" },
  { word: "纵情欢乐", zh: "尽情地欢乐" },
  { word: "足智多谋", zh: "智谋很多，善于料事用兵" },
  { word: "罪有应得", zh: "受到的惩罚是完全应该的" },
  { word: "左右为难", zh: "怎样做都有难处，不好决定" },
];

/** 从词库随机抽一个成语（避开启发日同一题的简单做法：直接随机即可）。 */
function pickIdiom(): IdiomEntry {
  return IDIOMS[Math.floor(Math.random() * IDIOMS.length)];
}

function markGuess(guess: string, answer: string): Mark[] {
  const marks: Mark[] = Array<Mark>(IDIOM_LENGTH).fill("absent");
  // 先标记位置完全正确的，再从剩余里标「存在但位置不对」。
  const rest: string[] = [];
  for (let i = 0; i < IDIOM_LENGTH; i += 1) {
    if (guess[i] === answer[i]) {
      marks[i] = "correct";
    } else {
      rest.push(answer[i]);
    }
  }
  for (let i = 0; i < IDIOM_LENGTH; i += 1) {
    if (marks[i] === "correct") continue;
    const idx = rest.indexOf(guess[i]);
    if (idx >= 0) {
      marks[i] = "present";
      rest.splice(idx, 1);
    }
  }
  return marks;
}

type BestEntry = { score: number; durationMs: number };
type BestMap = Record<string, BestEntry>;

function loadBest(): BestMap {
  try {
    const raw = window.localStorage.getItem(BEST_KEY);
    return raw ? (JSON.parse(raw) as BestMap) : {};
  } catch {
    return {};
  }
}

export function IdiomGuessGame({
  game,
  variant,
  onResult,
  onNotice,
}: MiniGameProps) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [guesses, setGuesses] = useState<string[]>([]);
  const [draft, setDraft] = useState("");
  const [answer, setAnswer] = useState<IdiomEntry>(() => pickIdiom());
  const [score, setScore] = useState(0);
  const [hintOpen, setHintOpen] = useState(false);
  const [message, setMessage] = useState("");
  const [shake, setShake] = useState(false);
  const [best, setBest] = useState<BestMap>(() => loadBest());
  const [finished, setFinished] = useState(false);
  const startedAtRef = useRef(0);
  const answerRef = useRef(answer);
  const hintUsedRef = useRef(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  // 为了让 submit 能读到最新的 phase / guesses，用 ref 同步。
  const phaseRef = useRef(phase);
  const guessesRef = useRef(guesses);
  useEffect(() => {
    phaseRef.current = phase;
    guessesRef.current = guesses;
  }, [phase, guesses]);

  useEffect(() => {
    answerRef.current = answer;
  }, [answer]);

  const bumpShake = useCallback(() => {
    setShake(true);
    window.setTimeout(() => setShake(false), 320);
  }, []);

  const finishRound = useCallback(
    (won: boolean, nextGuesses: string[]) => {
      const duration = Date.now() - startedAtRef.current;
      const finalScore = won
        ? Math.max(
            40,
            100 * (MAX_GUESSES + 1 - nextGuesses.length) -
              (hintUsedRef.current ? 15 : 0),
          )
        : 0;
      setScore(finalScore);
      setPhase(won ? "won" : "lost");
      setFinished(true);
      onResult({
        gameId: game.id,
        variant: variant || game.defaultVariant,
        mode: "solo",
        result: won ? "win" : "complete",
        score: finalScore,
        durationMs: duration,
        detail: won
          ? `第 ${nextGuesses.length} 次猜中「${answerRef.current.word}」 · 用时 ${formatClock(duration)}`
          : `6 次未猜中 · 答案「${answerRef.current.word}」`,
      });
      if (won) {
        const prev = loadBest()[variant || game.defaultVariant];
        if (!prev || duration < prev.durationMs) {
          const nextBest = {
            ...loadBest(),
            [variant || game.defaultVariant]: {
              score: finalScore,
              durationMs: duration,
            },
          };
          setBest(nextBest);
          try {
            window.localStorage.setItem(BEST_KEY, JSON.stringify(nextBest));
          } catch {
            /* 忽略存储失败 */
          }
        }
      }
      onNotice(
        won
          ? `猜中了！${answerRef.current.word}（${answerRef.current.zh}）· ${formatClock(duration)} · ${finalScore} 分`
          : `本局没猜中，答案是「${answerRef.current.word}」（${answerRef.current.zh}），再来一局？`,
      );
    },
    [game.defaultVariant, game.id, onNotice, onResult, variant],
  );

  const beginRound = useCallback(() => {
    setAnswer(pickIdiom());
    setGuesses([]);
    setDraft("");
    setHintOpen(false);
    setFinished(false);
    setMessage("");
    hintUsedRef.current = false;
    startedAtRef.current = Date.now();
    setPhase("playing");
    window.setTimeout(() => inputRef.current?.focus(), 60);
  }, []);

  const submit = useCallback(() => {
    if (phaseRef.current === "idle") {
      beginRound();
      return;
    }
    if (phaseRef.current !== "playing") return;
    const guess = draft.trim();
    if (guess.length !== IDIOM_LENGTH) {
      setMessage(`还需要 ${IDIOM_LENGTH - guess.length} 个字`);
      bumpShake();
      return;
    }
    if (!IDIOMS.some((entry) => entry.word === guess)) {
      setMessage("词库里没有这个成语，换一个试试");
      bumpShake();
      return;
    }
    const nextGuesses = [...guessesRef.current, guess];
    setGuesses(nextGuesses);
    setDraft("");
    if (guess === answerRef.current.word) {
      finishRound(true, nextGuesses);
      return;
    }
    if (nextGuesses.length >= MAX_GUESSES) {
      finishRound(false, nextGuesses);
      return;
    }
    setMessage(`${MAX_GUESSES - nextGuesses.length} 次机会，接着猜`);
  }, [beginRound, bumpShake, draft, finishRound]);

  const marksFor = useMemo(() => {
    const map = new Map<string, Mark[]>();
    guesses.forEach((guess) => map.set(guess, markGuess(guess, answer.word)));
    return map;
  }, [guesses, answer.word]);

  const rows = useMemo(() => {
    const done = guesses.map((guess) => ({
      guess,
      marks: marksFor.get(guess) ?? [],
    }));
    if (phase === "playing") {
      done.push({ guess: draft, marks: [] });
    }
    while (done.length < MAX_GUESSES) {
      done.push({ guess: "", marks: [] });
    }
    return done.slice(0, MAX_GUESSES);
  }, [draft, guesses, marksFor, phase]);

  const bestEntry = best[variant || game.defaultVariant];

  return (
    <div className="pop-game ng-idiom-root" data-testid="idiomguess-game">
      <div className="ng-board">
        <div className="ng-idiom-grid" data-testid="idiomguess-grid">
          {rows.map((row, rowIndex) => {
            const isCurrent = phase === "playing" && rowIndex === guesses.length;
            return (
              <div className="ng-idiom-row" key={rowIndex}>
                {Array.from({ length: IDIOM_LENGTH }, (_, col) => {
                  const ch = row.guess[col] ?? "";
                  const mark = row.marks[col];
                  const cls = [
                    "ng-idiom-cell",
                    mark ? `ng-is-${mark}` : "",
                    isCurrent && shake ? "ng-shake" : "",
                  ]
                    .filter(Boolean)
                    .join(" ");
                  return (
                    <div
                      key={col}
                      className={cls}
                      aria-label={
                        mark
                          ? `${ch}，${
                              mark === "correct"
                                ? "位置正确"
                                : mark === "present"
                                  ? "成语里有这个字但位置不对"
                                  : "成语里没有这个字"
                            }`
                          : ch || "空"
                      }
                    >
                      {ch}
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>

        {phase === "playing" ? (
          <div className="ng-idiom-input-row">
            <input
              ref={inputRef}
              className="ng-idiom-input"
              value={draft}
              maxLength={IDIOM_LENGTH}
              placeholder="输入四字成语"
              aria-label="输入四字成语"
              onChange={(event) =>
                setDraft(event.target.value.replace(/\s/g, ""))
              }
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  submit();
                }
              }}
            />
            <button
              type="button"
              className="pop-btn pop-btn-primary"
              onClick={submit}
            >
              提交
            </button>
          </div>
        ) : null}

        {phase === "idle" ? (
          <div className="pop-overlay" role="dialog" aria-modal="true" aria-label="开始成语猜词">
            <div className="pop-overlay-card pop-overlay-start">
              <span className="pop-overlay-icon" aria-hidden="true">
                <Icon name="pencil" size={24} />
              </span>
              <b className="pop-overlay-title">猜出四字成语</b>
              <p className="pop-overlay-sub">
                6 次机会。绿色代表字和位置都对，黄色代表成语里有这个字但位置不对，
                灰色代表答案里没有这个字。只能填词库里的成语。
              </p>
              <div className="pop-overlay-rules">
                <span>内置 {IDIOMS.length} 个常见成语</span>
                <span>卡住了可以看释义提示</span>
              </div>
              <div className="pop-overlay-actions">
                <button
                  type="button"
                  className="pop-btn pop-btn-primary"
                  onClick={beginRound}
                >
                  开始一局
                </button>
              </div>
            </div>
          </div>
        ) : null}

        {finished ? (
          <div
            className="pop-overlay"
            data-testid="idiomguess-result"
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
                {answer.word}
                <small>{answer.zh}</small>
              </p>
              <div className="pop-overlay-grid">
                <span>
                  <small>用时</small>
                  <b className="pop-mono">{formatClock(Date.now() - startedAtRef.current)}</b>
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
                  ? `本地最快 ${bestEntry ? formatClock(bestEntry.durationMs) : formatClock(Date.now() - startedAtRef.current)}`
                  : "答案已揭晓，再来一局换个新成语。"}
              </p>
              <div className="pop-overlay-actions">
                <button
                  type="button"
                  className="pop-btn pop-btn-primary"
                  onClick={beginRound}
                >
                  再来一局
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
            {phase === "playing" ? <small>（提示会略微扣分）</small> : null}
          </span>
        ) : (
          <button
            type="button"
            className="pop-btn pop-btn-quiet"
            onClick={() => {
              if (phase !== "playing" || hintOpen) return;
              hintUsedRef.current = true;
              setHintOpen(true);
            }}
            disabled={phase !== "playing" || hintOpen}
          >
            <Icon name="help" size={14} />
            释义提示
          </button>
        )}
        <span className="pop-wg-message" aria-live="polite">
          {message ||
            (phase === "playing"
              ? "输入四字成语 · 回车提交"
              : " ")}
        </span>
      </div>

      <p className="pop-foot">
        <Icon name="help" size={13} />
        <span>
          汉兜式猜成语规则：绿色 = 位置正确，黄色 = 有这个字但位置不对，灰色 =
          不在答案里。内置 {IDIOMS.length} 个常见四字成语与释义。
        </span>
      </p>
    </div>
  );
}
