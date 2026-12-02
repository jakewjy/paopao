/**
 * 情侣绑定奖励：第一次成功绑定情侣关系的两个人，双方各得 15 泡泡币。
 *
 * 产品契约（注册后第一屏 / onboarding）：
 * - 只有**情侣模式**有奖励；兄弟 / 闺蜜 / 家人 / 自建关系不发；
 * - 通过 ref = `couple_bind:<low>:<high>` 按 (user_id, ref) 去重，
 *   所以「同一对永久只发一次」：解绑后 7 天再绑、跨天、换设备都不会重复发；
 * - 发币失败只记日志（grantCoinsSafe 已吞异常），绝不能影响绑定主流程；
 * - 服务端**不自动改主题**：限定主题只是随 reward 一起下发给客户端，
 *   由客户端在 onboarding 成功页里调用 updateRelationship 应用。
 */
import { grantCoinsSafe } from "./coins.ts";
import type { DB } from "./db.ts";
import type { Realtime } from "./realtime.ts";
import type { RelationshipState } from "./types.ts";
import {
  COUPLE_BIND_REWARD_COINS,
  LIMITED_COUPLE_THEME_ID,
  RELATIONSHIP_MODE_MAP,
  type CoupleBindReward,
} from "../../shared/relationships.ts";

/** 发币明细里展示的说明文案。 */
export const COUPLE_BIND_REWARD_DETAIL = "情侣绑定奖励";

/** 限定主题的展示名：从 shared/relationships.ts 的主题表取，不在服务端另写一份。 */
const LIMITED_COUPLE_THEME_LABEL =
  RELATIONSHIP_MODE_MAP.couple.themes.find(
    (theme) => theme.id === LIMITED_COUPLE_THEME_ID,
  )?.label ?? "心泡（限定）";

/**
 * 同一对用户的幂等 ref：id 先排序再拼，双方调用算出来是同一个值。
 * 放在这里导出，测试可以直接断言 ref 唯一性。
 */
export function coupleBindRewardRef(userA: string, userB: string): string {
  const [low, high] = [userA, userB].sort();
  return `couple_bind:${low}:${high}`;
}

/**
 * 情侣绑定成功后发放双方奖励。
 *
 * @param db 数据库
 * @param realtime 用于 coins:updated 广播；测试可传 null
 * @param relationship bindWithCode 返回的关系状态
 * @param currentUserId 当前发起绑定的用户（本次响应的接收者）
 * @returns 本次双方都新发放时返回奖励信息；非情侣模式 / 已发过 / 发放失败返回 null。
 */
export function grantCoupleBindReward(
  db: DB,
  realtime: Pick<Realtime, "broadcastCoins"> | null | undefined,
  relationship: RelationshipState,
  currentUserId: string,
): CoupleBindReward | null {
  // 只有生效中的情侣关系才有奖励；其它模式静默跳过（绑定本身已经成功）。
  if (!relationship.active) return null;
  if (relationship.mode !== "couple") return null;
  const partner = relationship.partner;
  if (!partner?.id || partner.id === currentUserId) return null;

  const ref = coupleBindRewardRef(currentUserId, partner.id);
  // 双方各发一次；grantCoinsSafe 内部按 ref 去重、按每日上限封顶，异常不会抛出。
  const mine = grantCoinsSafe(db, realtime, currentUserId, "couple_bind", {
    ref,
    detail: COUPLE_BIND_REWARD_DETAIL,
  });
  const partners = grantCoinsSafe(db, realtime, partner.id, "couple_bind", {
    ref,
    detail: COUPLE_BIND_REWARD_DETAIL,
  });
  // 只有双方本次都真的到账才算「新发放」：一边已发过 / 今天封顶时不返回，
  // 避免客户端显示「双方各得 15」但实际只有一个人加币。
  if (!mine?.awarded || !partners?.awarded) return null;
  return {
    coins: COUPLE_BIND_REWARD_COINS,
    themeId: LIMITED_COUPLE_THEME_ID,
    themeLabel: LIMITED_COUPLE_THEME_LABEL,
  };
}
