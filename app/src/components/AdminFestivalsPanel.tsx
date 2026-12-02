import { useCallback, useEffect, useState } from "react";
import {
  FESTIVAL_MAX_TOTAL,
  festivalTuningProblem,
  type FestivalTuning,
} from "../../../shared/festivals.ts";
import * as api from "../api.ts";
import type { AdminFestivalRow } from "../types.ts";
import { Icon } from "./Icon.tsx";

type Props = {
  /** 页签被激活时才拉数据。 */
  active: boolean;
  onNotice: (text: string) => void;
};

function draftOf(row: AdminFestivalRow): FestivalTuning {
  return { ...row.effective };
}

/**
 * 审核中心 → 节日：管理员可以调每个节日「每天多少币 / 开几天 / 任务条数与奖励」。
 * 合计（福利 + 任务）不能超过 66 币，前后端都会挡；保存后对所有人立即生效。
 */
export function AdminFestivalsPanel({ active, onNotice }: Props) {
  const [rows, setRows] = useState<AdminFestivalRow[] | null>(null);
  const [drafts, setDrafts] = useState<Record<string, FestivalTuning>>({});
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [rowError, setRowError] = useState<Record<string, string>>({});

  const applyRows = useCallback((list: AdminFestivalRow[]) => {
    setRows(list);
    setDrafts(Object.fromEntries(list.map((row) => [row.id, draftOf(row)])));
    setRowError({});
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      applyRows(await api.fetchAdminFestivals());
    } catch (error) {
      onNotice(error instanceof Error ? error.message : "节日列表加载失败");
    } finally {
      setLoading(false);
    }
  }, [applyRows, onNotice]);

  useEffect(() => {
    if (active && rows === null) void load();
  }, [active, rows, load]);

  const patchDraft = (id: string, patch: Partial<FestivalTuning>) => {
    setDrafts((previous) => ({
      ...previous,
      [id]: { ...previous[id], ...patch },
    }));
  };

  const save = async (row: AdminFestivalRow) => {
    const draft = drafts[row.id];
    if (!draft) return;
    const problem = festivalTuningProblem(draft);
    if (problem) {
      setRowError((previous) => ({ ...previous, [row.id]: problem }));
      return;
    }
    setBusyId(row.id);
    setRowError((previous) => ({ ...previous, [row.id]: "" }));
    try {
      applyRows(await api.saveAdminFestival(row.id, draft));
      onNotice(`已保存「${row.name}」的节日参数`);
    } catch (error) {
      const text = error instanceof Error ? error.message : "保存失败";
      setRowError((previous) => ({ ...previous, [row.id]: text }));
    } finally {
      setBusyId(null);
    }
  };

  const reset = async (row: AdminFestivalRow) => {
    if (!window.confirm(`把「${row.name}」恢复成默认参数？`)) return;
    setBusyId(row.id);
    try {
      applyRows(await api.resetAdminFestival(row.id));
      onNotice(`「${row.name}」已恢复默认`);
    } catch (error) {
      onNotice(error instanceof Error ? error.message : "恢复默认失败");
    } finally {
      setBusyId(null);
    }
  };

  if (loading && rows === null) {
    return <p className="muted small">正在读取节日设置…</p>;
  }

  return (
    <div className="admin-festivals" data-testid="admin-festivals">
      <p className="admin-festivals-note">
        <Icon name="spark" size={13} />
        改完对所有人立即生效：金币中心的节日卡片会按新金额和天数显示。合计（福利 +
        任务）最多 {FESTIVAL_MAX_TOTAL} 币。
      </p>

      {(rows ?? []).map((row) => {
        const draft = drafts[row.id] ?? draftOf(row);
        const total = draft.reward * draft.days + draft.taskBonus;
        const dirty = JSON.stringify(draft) !== JSON.stringify(row.effective);
        const error = rowError[row.id];
        return (
          <div
            className={`admin-festival-row${row.active ? " active" : ""}`}
            key={row.id}
            data-testid={`admin-festival-${row.id}`}
          >
            <div className="admin-festival-head">
              <span className="admin-festival-emoji" aria-hidden="true">
                {row.emoji}
              </span>
              <div className="admin-festival-title">
                <b>
                  {row.name}
                  {row.active ? <i className="admin-festival-live">进行中</i> : null}
                  {row.tuning ? <i className="admin-festival-tuned">已调参</i> : null}
                </b>
                <small>
                  {row.window
                    ? `${row.window.start} → ${row.window.end}`
                    : "今年没有再排这个节日"}
                  {row.effect !== "none" ? ` · 特效 ${row.effect}` : ""}
                </small>
              </div>
              <span className={`admin-festival-total${total > FESTIVAL_MAX_TOTAL ? " over" : ""}`}>
                {total}/{FESTIVAL_MAX_TOTAL}
              </span>
            </div>

            <div className="admin-festival-fields">
              <label>
                每天
                <input
                  type="number"
                  min={0}
                  max={66}
                  value={draft.reward}
                  onChange={(event) =>
                    patchDraft(row.id, { reward: Number(event.target.value) })
                  }
                />
                币
              </label>
              <label>
                开
                <input
                  type="number"
                  min={1}
                  max={15}
                  value={draft.days}
                  onChange={(event) =>
                    patchDraft(row.id, { days: Number(event.target.value) })
                  }
                />
                天
              </label>
              <label>
                任务
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={draft.taskGoal}
                  onChange={(event) =>
                    patchDraft(row.id, { taskGoal: Number(event.target.value) })
                  }
                />
                条 +
                <input
                  type="number"
                  min={0}
                  max={66}
                  value={draft.taskBonus}
                  onChange={(event) =>
                    patchDraft(row.id, { taskBonus: Number(event.target.value) })
                  }
                />
              </label>
            </div>

            {error ? <p className="admin-festival-error">{error}</p> : null}

            <div className="admin-festival-actions">
              <button
                type="button"
                className="primary-btn compact"
                onClick={() => void save(row)}
                disabled={busyId === row.id || !dirty}
              >
                {busyId === row.id ? "保存中…" : dirty ? "保存" : "未改动"}
              </button>
              <button
                type="button"
                className="ghost-btn compact"
                onClick={() => void reset(row)}
                disabled={busyId === row.id || !row.tuning}
              >
                恢复默认
              </button>
              <span className="admin-festival-default">
                默认：{row.defaults.reward} 币 × {row.defaults.days} 天 · 任务 +
                {row.defaults.taskBonus}
              </span>
            </div>
          </div>
        );
      })}
    </div>
  );
}
