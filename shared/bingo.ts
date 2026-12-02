/** 宾果：2–8 人房间、5×5 卡、自动叫号。 */

export type BingoView = {
  phase: "playing" | "ended";
  /** 已叫出的号码，最新的在最后。 */
  called: number[];
  last: number | null;
  winnerId: string | null;
  /** 每个玩家已标记的号码（公开进度）。 */
  marks: Record<string, number[]>;
};

const COLUMN_RANGES: ReadonlyArray<readonly [number, number]> = [
  [1, 15],
  [16, 30],
  [31, 45],
  [46, 60],
  [61, 75],
];

function shuffle<T>(items: T[]): T[] {
  const list = [...items];
  for (let index = list.length - 1; index > 0; index -= 1) {
    const target = Math.floor(Math.random() * (index + 1));
    [list[index], list[target]] = [list[target], list[index]];
  }
  return list;
}

/** 生成一张 5×5 卡；中心 0 = 免费格。 */
export function createBingoCard(): number[][] {
  const card: number[][] = [];
  for (let row = 0; row < 5; row += 1) card.push([]);
  for (let column = 0; column < 5; column += 1) {
    const [start, end] = COLUMN_RANGES[column];
    const pool = shuffle(
      Array.from({ length: end - start + 1 }, (_, index) => start + index),
    ).slice(0, 5);
    for (let row = 0; row < 5; row += 1) {
      card[row][column] = column === 2 && row === 2 ? 0 : pool[row];
    }
  }
  return card;
}

/** 检查某个玩家是否已经连成一条线（横/竖/两条对角）；返回线内坐标。 */
export function bingoLines(card: number[][], marked: number[]): Array<[number, number]> {
  const markedSet = new Set(marked);
  const has = (row: number, col: number) => {
    const value = card[row]?.[col];
    return value === 0 || (value !== undefined && markedSet.has(value));
  };
  const lines: Array<Array<[number, number]>> = [];
  for (let index = 0; index < 5; index += 1) {
    lines.push(Array.from({ length: 5 }, (_, col) => [index, col] as [number, number]));
    lines.push(Array.from({ length: 5 }, (_, row) => [row, index] as [number, number]));
  }
  lines.push(Array.from({ length: 5 }, (_, index) => [index, index] as [number, number]));
  lines.push(Array.from({ length: 5 }, (_, index) => [index, 4 - index] as [number, number]));
  for (const line of lines) {
    if (line.every(([row, col]) => has(row, col))) return line;
  }
  return [];
}

export function hasBingo(card: number[][], marked: number[]): boolean {
  return bingoLines(card, marked).length > 0;
}

export function bingoColumns(): readonly string[] {
  return ["B", "I", "N", "G", "O"] as const;
}
