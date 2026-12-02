/** 知识问答：2–8 人派对，服务端权威出题/计分。 */

export type TriviaQuestion = {
  id: string;
  question: string;
  options: [string, string, string, string];
  answer: 0 | 1 | 2 | 3;
};

export type TriviaView = {
  phase: "question" | "reveal" | "ended";
  round: number;
  totalRounds: number;
  question: {
    id: string;
    question: string;
    options: [string, string, string, string];
  } | null;
  answeredIds: string[];
  /** 只有 reveal/ended 才返回正确答案。 */
  revealedIndex: number | null;
  scores: Record<string, number>;
  winnerId: string | null;
};

export const TRIVIA_QUESTIONS: readonly TriviaQuestion[] = [
  { id: "q1", question: "太阳系中体积最大的行星是？", options: ["地球", "木星", "火星", "土星"], answer: 1 },
  { id: "q2", question: "《西游记》的作者是？", options: ["罗贯中", "施耐庵", "吴承恩", "曹雪芹"], answer: 2 },
  { id: "q3", question: "水在标准大气压下的沸点约是多少？", options: ["80°C", "90°C", "100°C", "120°C"], answer: 2 },
  { id: "q4", question: "下列哪个不是编程语言？", options: ["Python", "Java", "HTML", "C++"], answer: 2 },
  { id: "q5", question: "世界上面积最大的海洋是？", options: ["大西洋", "印度洋", "北冰洋", "太平洋"], answer: 3 },
  { id: "q6", question: "一年中白昼最长（北半球）的节气是？", options: ["春分", "夏至", "秋分", "冬至"], answer: 1 },
  { id: "q7", question: "中国的首都是？", options: ["上海", "北京", "广州", "深圳"], answer: 1 },
  { id: "q8", question: "光速约为每秒多少公里？", options: ["3 万", "30 万", "300 万", "3000 万"], answer: 1 },
  { id: "q9", question: "下列哪个是哺乳动物？", options: ["鲨鱼", "海豚", "章鱼", "企鹅"], answer: 1 },
  { id: "q10", question: "《哈利·波特》的作者是？", options: ["J.K. 罗琳", "托尔金", "C.S. 刘易斯", "乔治·马丁"], answer: 0 },
  { id: "q11", question: "中国的国球是？", options: ["羽毛球", "乒乓球", "篮球", "足球"], answer: 1 },
  { id: "q12", question: "Earth 的中文是？", options: ["月球", "地球", "太阳", "火星"], answer: 1 },
  { id: "q13", question: "一整天有多少小时？", options: ["12", "24", "36", "48"], answer: 1 },
  { id: "q14", question: "下列哪个不是水果？", options: ["番茄", "黄瓜", "土豆", "茄子"], answer: 2 },
  { id: "q15", question: "《英雄联盟》是哪种类型的游戏？", options: ["MOBA", "FPS", "RPG", "RTS"], answer: 0 },
  { id: "q16", question: "中国最大的淡水湖是？", options: ["洞庭湖", "鄱阳湖", "太湖", "青海湖"], answer: 1 },
  { id: "q17", question: "世界上最长的河流是？", options: ["长江", "尼罗河", "亚马逊河", "密西西比河"], answer: 1 },
  { id: "q18", question: "下列哪个不是 HTML 标签？", options: ["div", "span", "python", "p"], answer: 2 },
  { id: "q19", question: "彩虹通常有几种颜色？", options: ["5", "6", "7", "8"], answer: 2 },
  { id: "q20", question: "“床前明月光”的下一句是？", options: ["疑是地上霜", "低头思故乡", "举头望明月", "春眠不觉晓"], answer: 0 },
  { id: "q21", question: "世界上最高的山峰是？", options: ["乔戈里峰", "珠穆朗玛峰", "干城章嘉峰", "洛子峰"], answer: 1 },
  { id: "q22", question: "下列哪个是中国的传统节日？", options: ["圣诞节", "端午节", "感恩节", "万圣节"], answer: 1 },
  { id: "q23", question: "一个 standard 足球队上场多少人？", options: ["9", "10", "11", "12"], answer: 2 },
  { id: "q24", question: "“Hello World”通常用于？", options: ["报错", "第一个程序", "关机", "加密"], answer: 1 },
  { id: "q25", question: "太阳从哪个方向升起？", options: ["东", "南", "西", "北"], answer: 0 },
  { id: "q26", question: "下列哪个不是四大发明？", options: ["造纸术", "指南针", "火药", "电灯"], answer: 3 },
  { id: "q27", question: "企鹅主要生活在？", options: ["北极", "南极", "赤道", "沙漠"], answer: 1 },
  { id: "q28", question: "1 GB 等于多少 MB？", options: ["10", "100", "1024", "10240"], answer: 2 },
  { id: "q29", question: "《三国演义》中“卧龙”指的是？", options: ["曹操", "诸葛亮", "刘备", "周瑜"], answer: 1 },
  { id: "q30", question: "下列哪个颜色不是光的三原色？", options: ["红", "绿", "蓝", "黄"], answer: 3 },
];

export function shuffleTriviaQuestions(): TriviaQuestion[] {
  const list = [...TRIVIA_QUESTIONS];
  for (let index = list.length - 1; index > 0; index -= 1) {
    const target = Math.floor(Math.random() * (index + 1));
    [list[index], list[target]] = [list[target], list[index]];
  }
  return list;
}
