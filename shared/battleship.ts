/** 海战：2 人房间，10×10 棋盘，服务端权威开火。 */

export type BattleshipCell = { row: number; col: number };
export type BattleshipShip = {
  id: string;
  length: number;
  cells: BattleshipCell[];
};
export type BattleshipShot = {
  row: number;
  col: number;
  hit: boolean;
};

export type BattleshipView = {
  phase: "battle" | "ended";
  currentTurnId: string;
  winnerId: string | null;
  /** 我打向对手的落点。 */
  myShots: BattleshipShot[];
  /** 对手打向我的落点。 */
  incomingShots: BattleshipShot[];
  /** 只有本局结束/自己看自己的船。 */
  myShips: BattleshipShip[];
  revealedShips: Record<string, BattleshipShip[]> | null;
  lastShot: { by: string; row: number; col: number; hit: boolean } | null;
};

export const BATTLESHIP_SIZE = 10;
export const BATTLESHIP_FLEET = [5, 4, 3, 3, 2] as const;

/** 随机生成不重叠、不贴边的舰队。 */
export function createBattleshipFleet(): BattleshipShip[] {
  const occupied = new Set<string>();
  const ships: BattleshipShip[] = [];
  for (let index = 0; index < BATTLESHIP_FLEET.length; index += 1) {
    const length = BATTLESHIP_FLEET[index];
    let placed: BattleshipCell[] | null = null;
    for (let attempt = 0; attempt < 500 && !placed; attempt += 1) {
      const horizontal = Math.random() > 0.5;
      const maxRow = horizontal ? BATTLESHIP_SIZE - 1 : BATTLESHIP_SIZE - length;
      const maxCol = horizontal ? BATTLESHIP_SIZE - length : BATTLESHIP_SIZE - 1;
      const row = Math.floor(Math.random() * (maxRow + 1));
      const col = Math.floor(Math.random() * (maxCol + 1));
      const cells = Array.from({ length }, (_, offset) =>
        horizontal ? { row, col: col + offset } : { row: row + offset, col },
      );
      if (cells.every((cell) => !occupied.has(`${cell.row}:${cell.col}`))) {
        placed = cells;
        for (const cell of cells) occupied.add(`${cell.row}:${cell.col}`);
      }
    }
    if (placed) ships.push({ id: `ship-${index}`, length, cells: placed });
  }
  return ships;
}

export function battleshipCellKey(row: number, col: number): string {
  return `${row}:${col}`;
}
