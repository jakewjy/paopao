/**
 * 联系人列表的「字母分组」工具（左侧栏「联系人」视图用）。
 *
 * 为什么不用拼音词库：`Intl.Collator("zh-Hans-CN")` 在 macOS / Chrome / Node
 * 里都是按拼音排序的（ICU 自带 collation），我们不需要知道「张」读 zhāng，
 * 只需要知道它排在哪个字母段里——拿 23 个拼音首字母的边界字逐个比较即可，
 * 体积 0、也不需要联网或字典。
 *
 * 局限：多音字姓氏（曾 / 单 / 解 / 查 / 区…）按 ICU 的常用读音归组，可能和
 * 本人习惯差一个字母；这类名字仍能通过联系人搜索（拼音首字母串）找到。
 */

const collator = new Intl.Collator("zh-Hans-CN", {
  usage: "sort",
  sensitivity: "base",
});

/**
 * 拼音首字母边界字：每个字读作对应字母的开头（阿 a、八 ba、嚓 ca…）。
 * 汉字按拼音排序后，位于「边界字 >= 自己」的最大一个就是自己的首字母段。
 * 拼音没有 i / u / v 开头的音节，所以只有 23 段。
 */
const PINYIN_BOUNDARIES: ReadonlyArray<readonly [string, string]> = [
  ["阿", "A"],
  ["八", "B"],
  ["嚓", "C"],
  ["搭", "D"],
  ["蛾", "E"],
  ["发", "F"],
  ["噶", "G"],
  ["哈", "H"],
  ["击", "J"],
  ["喀", "K"],
  ["拉", "L"],
  ["妈", "M"],
  ["拿", "N"],
  ["哦", "O"],
  ["啪", "P"],
  ["期", "Q"],
  ["然", "R"],
  ["撒", "S"],
  ["塌", "T"],
  ["挖", "W"],
  ["昔", "X"],
  ["压", "Y"],
  ["匝", "Z"],
];

const HAN = /[\u3400-\u9fff]/;

/** 单个字 / 字符落在哪个字母段：英文取首字母，汉字按拼音走，数字与表情归 “#”。 */
export function contactInitial(name: string): string {
  const first = Array.from(String(name ?? "").trim())[0];
  if (!first) return "#";
  if (first >= "a" && first <= "z") return first.toUpperCase();
  if (first >= "A" && first <= "Z") return first;
  if (!HAN.test(first)) return "#";
  let letter = "#";
  for (const [boundary, value] of PINYIN_BOUNDARIES) {
    if (collator.compare(first, boundary) >= 0) letter = value;
    else break;
  }
  return letter;
}

/** 会话 / 联系人按显示名排序（中文按拼音，英文按字母，和 Intl 的排序保持一致）。 */
export function compareContactNames(a: string, b: string): number {
  return collator.compare(String(a ?? ""), String(b ?? ""));
}

/**
 * 名字的逐字首字母串：小小左 → XXZ、James → JAMES。
 * 联系人搜索里用它做「拼音首字母」匹配（输入 xxz / james 都能命中）。
 */
export function contactInitials(name: string): string {
  return Array.from(String(name ?? ""))
    .map((char) => contactInitial(char))
    .join("");
}

export type ContactLetterGroup<T> = {
  letter: string;
  items: T[];
};

/**
 * 按首字母分组并组内排序；“#”（数字 / 表情 / 其他）固定排在最后，
 * 和 iOS 通讯录的「#」段习惯一致。
 *
 * 排序键是「字母段 → 名字」而不是直接比 collator：ICU 的 zh-CN 排序会把
 * 拉丁字母名整体排在汉字后面（Anan 会跑到「周周」后面）。先按首字母段排，
 * 中英文就能正确穿插到同一段里（C 段：C.L / 策哥 / 陈默）。
 */
export function groupContactsByInitial<T>(
  items: readonly T[],
  nameOf: (item: T) => string,
): ContactLetterGroup<T>[] {
  const letterRank = (name: string) => {
    const initial = contactInitial(name);
    return initial === "#" ? 26 : initial.charCodeAt(0) - 65;
  };
  const sorted = [...items].sort(
    (a, b) =>
      letterRank(nameOf(a)) - letterRank(nameOf(b)) ||
      compareContactNames(nameOf(a), nameOf(b)),
  );
  const groups: ContactLetterGroup<T>[] = [];
  for (const item of sorted) {
    const letter = contactInitial(nameOf(item));
    const last = groups[groups.length - 1];
    if (last && last.letter === letter) last.items.push(item);
    else groups.push({ letter, items: [item] });
  }
  return groups;
}
