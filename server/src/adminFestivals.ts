/**
 * 审核中心「节日福利」调参：列出所有节日、默认值、当前生效值，供管理员改。
 *
 * 只负责拼展示数据；写库在 db.ts 的 setFestivalTuning，校验在
 * shared/festivals.ts 的 festivalTuningProblem（≤66 的红线也在那里）。
 */
import {
  FESTIVALS,
  defaultFestivalTuning,
  festivalOccurrenceFor,
  type FestivalEffect,
  type FestivalTuning,
} from "../../shared/festivals.ts";
import { currentFestival, getFestivalTunings, type DB } from "./db.ts";

export type AdminFestivalRow = {
  id: string;
  name: string;
  emoji: string;
  description: string;
  effect: FestivalEffect;
  /** 日历里写死的默认参数。 */
  defaults: FestivalTuning;
  /** 管理员改过的参数；null = 还在用默认值。 */
  tuning: FestivalTuning | null;
  /** 实际生效的参数（tuning ?? defaults）。 */
  effective: FestivalTuning;
  /** 福利 + 任务奖励合计，不能超过 66。 */
  total: number;
  /** 当前是否正在进行（含 PAOPAO_FESTIVAL 预览）。 */
  active: boolean;
  /** 当前 / 下一次的日期区间。 */
  window: { start: string; end: string } | null;
};


export function listAdminFestivals(db: DB, now = Date.now()): AdminFestivalRow[] {
  const tunings = getFestivalTunings(db);
  const active = currentFestival(db, now);
  return FESTIVALS.map((def) => {
    const defaults = defaultFestivalTuning(def);
    const tuning = tunings[def.id] ?? null;
    const effective = tuning ?? defaults;
    return {
      id: def.id,
      name: def.name,
      emoji: def.emoji,
      description: def.description,
      effect: def.effect,
      defaults,
      tuning,
      effective,
      total: effective.reward * effective.days + effective.taskBonus,
      active: active?.id === def.id,
      window: festivalOccurrenceFor(def, now, effective.days),
    };
  });
}
