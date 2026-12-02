/**
 * 金币发放的安全封装：所有「聊天 / 朋友圈 / 游戏 / 功能使用」的加币都走这里。
 *
 * 设计约束（COIN_SPEC.md §4.6 / §9）：
 * - 金币是奖励，不是业务流程：**发放失败只记日志，绝不能让发消息、发朋友圈、
 *   玩游戏、拨电话这些主流程失败**；
 * - 服务端权威：只有这里会真正写账（db.awardCoins 内部做每日上限 + ref 去重 + 原子事务）；
 * - 余额变化后通过 WebSocket 推给本人所有设备（coins:updated），客户端据此更新
 *   余额 / 任务进度并弹 toast。
 */
import { coinReasonLabel, type CoinReasonId, type CoinUpdatedEvent } from "../../shared/coins.ts";
import { awardCoins, type CoinAwardResult, type DB } from "./db.ts";
import type { Realtime } from "./realtime.ts";

export type GrantCoinsOptions = {
  /** 覆盖规则里的单次金额；不传就用 shared/coins.ts 的规则值。 */
  amount?: number;
  /** 明细里展示的具体说明，如「连续签到 2 天」「解锁《数独》」。 */
  detail?: string;
  /** 唯一引用：同一个 ref 只会记一笔（用于签到 / 新手礼 / 解锁这类幂等场景）。 */
  ref?: string;
  /** 测试用可控时钟；生产不传，用当前时间。 */
  now?: number;
};

/** 只做广播的容错封装：广播失败同样不影响主流程。 */
export function broadcastCoinsSafe(
  realtime: Pick<Realtime, "broadcastCoins"> | null | undefined,
  userId: string,
  payload: CoinUpdatedEvent,
): void {
  if (!realtime) return;
  try {
    realtime.broadcastCoins(userId, payload);
  } catch (error) {
    console.warn("[coins] 广播金币变化失败（不影响主流程）", error);
  }
}

/**
 * 发放金币 + 广播余额变化；任何异常都被吞掉并记日志。
 *
 * @returns 发放结果（awarded=false 表示今天已封顶 / 已去重）；发放异常返回 null。
 */
export function grantCoinsSafe(
  db: DB,
  realtime: Pick<Realtime, "broadcastCoins"> | null | undefined,
  userId: string,
  reason: CoinReasonId,
  options: GrantCoinsOptions = {},
): CoinAwardResult | null {
  try {
    const result = awardCoins(db, userId, reason, options);
    if (result?.awarded) {
      broadcastCoinsSafe(realtime, userId, {
        type: "coins:updated",
        balance: result.balance,
        delta: result.amount,
        reason: result.reason,
        label: coinReasonLabel(result.reason),
      });
    }
    return result;
  } catch (error) {
    // 金币只是奖励：DB 异常、规则缺失都不能让聊天/发布/游戏本身失败。
    console.warn(`[coins] 发放金币失败：${reason}（用户 ${userId}）`, error);
    return null;
  }
}

/** 花币后的余额广播（解锁游戏等）；失败不影响主流程。 */
export function broadcastCoinsSpent(
  realtime: Pick<Realtime, "broadcastCoins"> | null | undefined,
  userId: string,
  amount: number,
  balance: number,
  reason = "game_unlock",
): void {
  if (!(amount > 0) || !Number.isFinite(balance)) return;
  broadcastCoinsSafe(realtime, userId, {
    type: "coins:updated",
    balance,
    delta: -Math.floor(amount),
    reason,
    label: coinReasonLabel(reason),
  });
}
