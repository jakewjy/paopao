import { useCallback, useEffect, useRef, useState } from "react";
import * as api from "../api.ts";
import { ApiError } from "../api.ts";
import type {
  CoinSummary,
  CoinTaskProgress,
  CoinTransaction,
} from "../../../shared/coins.ts";
import {
  AVATAR_NAME_MAX,
  COIN_NAME_MAX,
  COIN_RULE_GROUPS,
  COIN_TX_PAGE_SIZE,
  coinNameLength,
  coinRule,
  normalizeCoinCustomName,
  validateCoinCustomName,
} from "../../../shared/coins.ts";
import { festivalDayLabel } from "../../../shared/festivals.ts";
import { Icon } from "./Icon.tsx";
import { Modal } from "./Modal.tsx";

type Props = {
  open: boolean;
  onClose: () => void;
  /** App 里已缓存的 summary；打开时还会再拉一次最新数据。 */
  summary: CoinSummary | null;
  onSummaryChange: (summary: CoinSummary) => void;
};

const numberFormat = new Intl.NumberFormat("zh-CN");

/** 余额等数字统一用等宽数字 + 千分位。 */
function formatCoin(value: number): string {
  const safe = Number.isFinite(value) ? value : 0;
  return numberFormat.format(Math.round(safe));
}

/** 明细时间：今天只显示时分，今年显示月日，往年显示年月日。 */
function formatWhen(timestamp: number): string {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return "";
  const now = new Date();
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  if (sameDay) return `${hh}:${mm}`;
  if (date.getFullYear() === now.getFullYear()) {
    return `${date.getMonth() + 1}月${date.getDate()}日`;
  }
  return `${date.getFullYear()}/${date.getMonth() + 1}/${date.getDate()}`;
}

/** 时长文案：不足 1 分钟显示秒，否则向下取整显示分钟（负数按 0 处理）。 */
function formatUsageDuration(seconds: number): string {
  const safe = Math.max(0, Math.floor(Number(seconds) || 0));
  return safe < 60 ? `${safe} 秒` : `${Math.floor(safe / 60)} 分钟`;
}

function progressOf(task: CoinTaskProgress): number {
  if (task.complete || task.usedToday) return 100;
  // 时长类任务（AI 助手 / 小程序玩满 1 小时）按今天累计秒数占目标秒数的比例展示进度。
  if (task.goalSeconds && task.goalSeconds > 0) {
    const ratio = ((task.progressSeconds ?? 0) / task.goalSeconds) * 100;
    return Math.max(0, Math.min(100, Math.round(ratio)));
  }
  if (task.dailyCap <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((task.earnedToday / task.dailyCap) * 100)));
}

function TaskCard({ task }: { task: CoinTaskProgress }) {
  const percent = progressOf(task);
  const done = task.complete || task.usedToday;
  // 「每天一次 / 只发一次」的任务没有「进度」概念：签到封顶 20 是连续签到上限，
  // 不是今天还要做 20 币。这类任务用「待完成 · +N / 已完成 · +N」表达，避免出现
  // 「已完成 10/20」这种看起来只做了一半的进度文案。
  const rule = coinRule(task.id);
  const onceOnly = Boolean(rule?.oncePerDay || rule?.onceEver);
  const progressText =
    (task.goalSeconds ?? 0) > 0 && !done
      ? // 时长类任务：按今天累计使用时长展示，和进度条口径一致。
        // 「小程序玩满 1 小时」每满 1 小时发一次、当天最多 3 次，进度按「当前这一小时」算；
        // 已经领过时再附上今天已领 / 每日上限，让用户知道还能领到多少。
        task.id === "mini_game_hour" && task.earnedToday > 0
        ? `已累计 ${formatUsageDuration(task.progressSeconds ?? 0)} / ${formatUsageDuration(task.goalSeconds ?? 0)} · 今日 +${formatCoin(task.earnedToday)}/${formatCoin(task.dailyCap)}`
        : `已累计 ${formatUsageDuration(task.progressSeconds ?? 0)} / ${formatUsageDuration(task.goalSeconds ?? 0)}`
      : onceOnly
        ? done
          ? task.earnedToday > 0
            ? `已完成 · +${formatCoin(task.earnedToday)}`
            : "已完成"
          : `待完成 · +${formatCoin(task.amount)}`
        : done
          ? task.earnedToday > 0
            ? `已完成 ${formatCoin(task.earnedToday)}/${formatCoin(task.dailyCap)}`
            : "已完成"
          : `今日 ${formatCoin(task.earnedToday)}/${formatCoin(task.dailyCap)}`;
  return (
    <article
      className={`coin-task${done ? " complete" : ""}`}
      data-testid={`coin-task-${task.id}`}
      data-complete={done ? "true" : "false"}
    >
      <span className="coin-task-icon" aria-hidden="true">
        {task.icon}
      </span>
      <div className="coin-task-main">
        <div className="coin-task-title">
          <b>{task.label}</b>
          <span className={`coin-task-amount${done ? " done" : ""}`}>
            {done ? <Icon name="check" size={12} /> : null}+{formatCoin(task.amount)}
          </span>
        </div>
        <small className="coin-task-desc">{task.description}</small>
        <span className="coin-task-track" aria-hidden="true">
          <i style={{ width: `${percent}%` }} />
        </span>
        <span className="coin-task-progress" data-testid={`coin-task-progress-${task.id}`}>
          {progressText}
        </span>
      </div>
    </article>
  );
}

export function CoinCenter({ open, onClose, summary, onSummaryChange }: Props) {
  const [summaryError, setSummaryError] = useState<string | null>(null);
  const [loadingSummary, setLoadingSummary] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  const [festivalBusy, setFestivalBusy] = useState<"welfare" | "task" | null>(null);
  const [checkinBusy, setCheckinBusy] = useState(false);
  const [checkinError, setCheckinError] = useState<string | null>(null);
  const [checkinBurst, setCheckinBurst] = useState<{ id: number; amount: number } | null>(
    null,
  );

  const [transactions, setTransactions] = useState<CoinTransaction[]>([]);
  const [txBefore, setTxBefore] = useState<number | undefined>(undefined);
  const [txLoading, setTxLoading] = useState(false);
  const [txDone, setTxDone] = useState(false);
  const [txError, setTxError] = useState<string | null>(null);

  const [coinNameDraft, setCoinNameDraft] = useState("");
  const [avatarNameDraft, setAvatarNameDraft] = useState("");
  const [savingNames, setSavingNames] = useState(false);
  const [nameError, setNameError] = useState<string | null>(null);
  const [pageToast, setPageToast] = useState<{ id: number; text: string } | null>(null);

  const toastTimerRef = useRef<number | null>(null);
  const draftTouchedRef = useRef(false);
  const requestTokenRef = useRef(0);

  const showPageToast = useCallback((text: string) => {
    setPageToast({ id: Date.now(), text });
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => {
      toastTimerRef.current = null;
      setPageToast(null);
    }, 2800);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!checkinBurst) return;
    const timer = window.setTimeout(() => setCheckinBurst(null), 1300);
    return () => window.clearTimeout(timer);
  }, [checkinBurst]);

  const refreshTransactions = useCallback(async () => {
    const token = ++requestTokenRef.current;
    setTxLoading(true);
    setTxError(null);
    try {
      const page = await api.listCoinTransactions({ limit: COIN_TX_PAGE_SIZE });
      if (token !== requestTokenRef.current) return;
      setTransactions(page.items);
      setTxBefore(page.before);
      setTxDone(!page.before);
    } catch (error) {
      if (token !== requestTokenRef.current) return;
      setTxError(error instanceof Error ? error.message : "明细暂时没加载出来");
    } finally {
      if (token === requestTokenRef.current) setTxLoading(false);
    }
  }, []);

  // 每次打开金币中心：拉一次最新 summary（失败保留缓存、静默降级）+ 明细第一页。
  useEffect(() => {
    if (!open) return;
    let alive = true;
    draftTouchedRef.current = false;
    setCheckinError(null);
    setSummaryError(null);
    setTransactions([]);
    setTxBefore(undefined);
    setTxDone(false);
    setTxError(null);

    void (async () => {
      setLoadingSummary(true);
      try {
        const next = await api.getCoinSummary();
        if (!alive) return;
        onSummaryChange(next);
        if (!draftTouchedRef.current) {
          setCoinNameDraft(next.customCoinName ?? "");
          setAvatarNameDraft(next.customAvatarName ?? "");
        }
      } catch (error) {
        if (!alive) return;
        setSummaryError(
          error instanceof Error ? error.message : "金币数据暂时没加载出来",
        );
      } finally {
        if (alive) setLoadingSummary(false);
      }
      if (!alive) return;
      await refreshTransactions();
    })();

    return () => {
      alive = false;
      requestTokenRef.current += 1;
    };
  }, [open, reloadKey, onSummaryChange, refreshTransactions]);

  const handleCheckin = async () => {
    if (!summary || checkinBusy || summary.checkin.checkedInToday) return;
    setCheckinBusy(true);
    setCheckinError(null);
    try {
      const result = await api.checkInCoins();
      onSummaryChange(result.summary);
      setCheckinBurst({ id: Date.now(), amount: result.amount });
      showPageToast(`签到成功，+${formatCoin(result.amount)} ${result.summary.coinName}`);
      void refreshTransactions();
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        // 已经签过到：把服务端的「明天再来」文案给用户看，并刷新状态。
        showPageToast(error.message);
        void api
          .getCoinSummary()
          .then(onSummaryChange)
          .catch(() => undefined);
      } else {
        setCheckinError(error instanceof Error ? error.message : "签到失败，稍后再试");
      }
    } finally {
      setCheckinBusy(false);
    }
  };

  /** 领节日福利 / 节日任务奖励：服务端按 ref 去重，重复点只会拿到 409 文案。 */
  const handleFestivalClaim = async (task: boolean) => {
    if (festivalBusy) return;
    setFestivalBusy(task ? "task" : "welfare");
    try {
      const result = await api.claimFestival(task);
      onSummaryChange(result.summary);
      showPageToast(
        `${task ? "节日任务完成" : "节日福利到账"}，+${formatCoin(result.amount)} ${result.summary.coinName}`,
      );
      void refreshTransactions();
    } catch (error) {
      showPageToast(error instanceof Error ? error.message : "领取失败，稍后再试");
    } finally {
      setFestivalBusy(null);
    }
  };

  const loadMoreTransactions = async () => {
    if (txLoading || txDone) return;
    const token = ++requestTokenRef.current;
    setTxLoading(true);
    try {
      const page = await api.listCoinTransactions({
        limit: COIN_TX_PAGE_SIZE,
        before: txBefore,
      });
      if (token !== requestTokenRef.current) return;
      setTransactions((previous) => [...previous, ...page.items]);
      setTxBefore(page.before);
      setTxDone(!page.before);
    } catch (error) {
      if (token !== requestTokenRef.current) return;
      setTxError(error instanceof Error ? error.message : "加载更多失败，稍后再试");
    } finally {
      if (token === requestTokenRef.current) setTxLoading(false);
    }
  };

  const coinLength = coinNameLength(coinNameDraft);
  const avatarLength = coinNameLength(avatarNameDraft);
  const coinOver = coinLength > COIN_NAME_MAX;
  const avatarOver = avatarLength > AVATAR_NAME_MAX;
  const coinNameValue = summary?.customCoinName ?? "";
  const avatarNameValue = summary?.customAvatarName ?? "";
  const nameDirty =
    coinNameDraft !== coinNameValue || avatarNameDraft !== avatarNameValue;

  const saveNames = async (override?: { coinName: string; avatarName: string }) => {
    const rawCoin = override?.coinName ?? coinNameDraft;
    const rawAvatar = override?.avatarName ?? avatarNameDraft;
    const coinInvalid = validateCoinCustomName(rawCoin, COIN_NAME_MAX, "金币名字");
    const avatarInvalid = validateCoinCustomName(
      rawAvatar,
      AVATAR_NAME_MAX,
      "形象名字",
    );
    if (coinInvalid || avatarInvalid) {
      setNameError(coinInvalid ?? avatarInvalid);
      return;
    }
    setSavingNames(true);
    setNameError(null);
    try {
      const result = await api.updateCoinConfig({
        coinName: normalizeCoinCustomName(rawCoin, COIN_NAME_MAX),
        avatarName: normalizeCoinCustomName(rawAvatar, AVATAR_NAME_MAX),
      });
      setCoinNameDraft(result.customCoinName);
      setAvatarNameDraft(result.customAvatarName);
      if (summary) {
        onSummaryChange({
          ...summary,
          coinName: result.coinName,
          avatarName: result.avatarName,
          customCoinName: result.customCoinName,
          customAvatarName: result.customAvatarName,
        });
      } else {
        const next = await api.getCoinSummary();
        onSummaryChange(next);
      }
      showPageToast("名字已保存，全站同步");
    } catch (error) {
      setNameError(error instanceof Error ? error.message : "保存失败，稍后再试");
    } finally {
      setSavingNames(false);
    }
  };

  const resetNames = () => {
    draftTouchedRef.current = true;
    setCoinNameDraft("");
    setAvatarNameDraft("");
    setNameError(null);
    void saveNames({ coinName: "", avatarName: "" });
  };

  const coinName = summary?.coinName ?? "泡泡币";
  const checkin = summary?.checkin;
  const checkedIn = Boolean(checkin?.checkedInToday);

  return (
    <Modal
      open={open}
      title="金币中心"
      subtitle={
        summary
          ? `每天 0 点（北京时间）刷新任务；当前名字：${summary.coinName} / ${summary.avatarName}`
          : "聊天、分享、玩一局都能攒到虚拟奖励"
      }
      width="md"
      onClose={onClose}
      footer={
        <div className="coin-center-foot">
          <span>
            虚拟奖励 · 好友间可随礼物互赠（每人每天送出 / 收到各 1314）· 不能提现 /
            兑换现金
          </span>
          <button
            type="button"
            className="ghost-btn compact"
            data-testid="coin-center-close"
            onClick={onClose}
          >
            关闭
          </button>
        </div>
      }
    >
      <div className="coin-center" data-testid="coin-center">
        {pageToast ? (
          <div className="coin-page-toast" data-testid="coin-page-toast" role="status">
            {pageToast.text}
          </div>
        ) : null}

        {!summary ? (
          <div className="coin-center-empty">
            <span className="coin-center-empty-icon" aria-hidden="true">
              🫧
            </span>
            <b>{loadingSummary ? "正在读取金币数据…" : "金币数据暂时没加载出来"}</b>
            <p>{summaryError ?? "可能是网络抖动，稍后再试一次就好。"}</p>
            <button
              type="button"
              className="ghost-btn"
              onClick={() => setReloadKey((key) => key + 1)}
              disabled={loadingSummary}
            >
              {loadingSummary ? "加载中…" : "再试一次"}
            </button>
          </div>
        ) : (
          <>
            <section className="coin-hero" aria-label="金币余额">
              <div className="coin-hero-main">
                <span className="coin-hero-label">我的{coinName}</span>
                <div className="coin-balance-line">
                  <b className="coin-balance-value" data-testid="coin-balance-value">
                    {formatCoin(summary.balance)}
                  </b>
                  <span className="coin-balance-unit">{coinName}</span>
                  {checkinBurst ? (
                    <span key={checkinBurst.id} className="coin-float-plus" aria-hidden="true">
                      +{formatCoin(checkinBurst.amount)}
                    </span>
                  ) : null}
                </div>
                <div className="coin-hero-meta">
                  <span>
                    今日已赚 <b>{formatCoin(summary.todayEarned)}</b>
                  </span>
                  <span>
                    累计赚 <b>{formatCoin(summary.lifetimeEarned)}</b>
                  </span>
                  {summary.newUserGift.claimed ? (
                    <span className="coin-gift-chip">
                      见面礼 +{formatCoin(summary.newUserGift.amount)} 已领取
                    </span>
                  ) : null}
                </div>
              </div>

              <div className={`coin-checkin-card${checkedIn ? " done" : ""}`}>
                <button
                  type="button"
                  className={`coin-checkin-btn${checkedIn ? " done" : ""}`}
                  data-testid="coin-checkin"
                  onClick={() => void handleCheckin()}
                  disabled={checkedIn || checkinBusy}
                >
                  {checkedIn ? (
                    <>
                      <Icon name="check" size={15} />
                      已签到
                    </>
                  ) : checkinBusy ? (
                    "签到中…"
                  ) : (
                    <>签到 +{formatCoin(checkin?.todayReward ?? 0)}</>
                  )}
                </button>
                <span className="coin-checkin-streak" data-testid="coin-checkin-streak">
                  {checkedIn
                    ? `已签到 · 连续 ${checkin?.streakDays ?? 0} 天 · 明天 +${formatCoin(
                        checkin?.nextReward ?? 0,
                      )}`
                    : `连续签到 ${checkin?.streakDays ?? 0} 天 · 明天 +${formatCoin(
                        checkin?.nextReward ?? 0,
                      )}`}
                </span>
                {checkinError ? <span className="coin-checkin-error">{checkinError}</span> : null}
              </div>
            </section>

            {summary.festival ? (
              <section
                className="coin-section coin-festival"
                aria-label="节日福利"
                data-testid="coin-festival"
              >
                <header className="coin-festival-head">
                  <span className="coin-festival-emoji" aria-hidden="true">
                    {summary.festival.emoji}
                  </span>
                  <div className="coin-festival-title">
                    <b>{summary.festival.name}</b>
                    <small>{summary.festival.description}</small>
                  </div>
                  <span className="coin-festival-day">
                    {festivalDayLabel(summary.festival)}
                  </span>
                </header>

                <div className="coin-festival-welfare">
                  <div className="coin-festival-reward">
                    <span>今天的节日福利</span>
                    <b>+{formatCoin(summary.festival.reward)}</b>
                    <small>
                      {summary.festival.claimed
                        ? "今天已经领过了，明天再来"
                        : "节日期间每天都能领一次"}
                    </small>
                  </div>
                  <button
                    type="button"
                    className="primary-btn compact"
                    data-testid="coin-festival-claim"
                    onClick={() => void handleFestivalClaim(false)}
                    disabled={summary.festival.claimed || festivalBusy !== null}
                  >
                    {summary.festival.claimed
                      ? "今天已领"
                      : festivalBusy === "welfare"
                        ? "领取中…"
                        : `领取 +${formatCoin(summary.festival.reward)}`}
                  </button>
                </div>

                <div className="coin-festival-task" data-testid="coin-festival-task">
                  <span className="coin-festival-task-text">
                    🎯 今天发 {summary.festival.task.goal} 条消息，额外 +
                    {formatCoin(summary.festival.task.bonus)}
                  </span>
                  <span className="coin-festival-task-progress">
                    {summary.festival.task.progress}/{summary.festival.task.goal}
                  </span>
                  <button
                    type="button"
                    className="ghost-btn compact"
                    onClick={() => void handleFestivalClaim(true)}
                    disabled={
                      summary.festival.task.claimed ||
                      summary.festival.task.progress < summary.festival.task.goal ||
                      festivalBusy !== null
                    }
                  >
                    {summary.festival.task.claimed
                      ? "已领"
                      : summary.festival.task.progress < summary.festival.task.goal
                        ? "还没完成"
                        : "领任务奖励"}
                  </button>
                </div>
              </section>
            ) : null}

            <section className="coin-section coin-names" aria-label="名字设置">
              <header className="coin-section-head">
                <h3>名字由你定</h3>
                <span>保存后所有设备一起同步</span>
              </header>
              <div className="coin-name-grid">
                <label className="coin-field">
                  <span className="coin-field-label">
                    金币名字
                    <em className={coinOver ? "over" : undefined}>
                      {coinLength}/{COIN_NAME_MAX}
                    </em>
                  </span>
                  <span className="coin-input-shell">
                    <input
                      data-testid="coin-name-input"
                      value={coinNameDraft}
                      onChange={(event) => {
                        draftTouchedRef.current = true;
                        setNameError(null);
                        setCoinNameDraft(event.target.value);
                      }}
                      placeholder={summary.defaultCoinName}
                      aria-label={`金币名字，最多 ${COIN_NAME_MAX} 个字，留空恢复默认`}
                      autoComplete="off"
                      spellCheck={false}
                    />
                  </span>
                </label>
                <label className="coin-field">
                  <span className="coin-field-label">
                    形象名字
                    <em className={avatarOver ? "over" : undefined}>
                      {avatarLength}/{AVATAR_NAME_MAX}
                    </em>
                  </span>
                  <span className="coin-input-shell">
                    <input
                      data-testid="avatar-name-input"
                      value={avatarNameDraft}
                      onChange={(event) => {
                        draftTouchedRef.current = true;
                        setNameError(null);
                        setAvatarNameDraft(event.target.value);
                      }}
                      placeholder={summary.defaultAvatarName}
                      aria-label={`虚拟形象名字，最多 ${AVATAR_NAME_MAX} 个字，留空恢复默认`}
                      autoComplete="off"
                      spellCheck={false}
                    />
                  </span>
                </label>
              </div>
              {nameError ? <div className="form-error">{nameError}</div> : null}
              <div className="coin-name-actions">
                <button
                  type="button"
                  className="primary-btn"
                  data-testid="coin-name-save"
                  onClick={() => void saveNames()}
                  disabled={savingNames || coinOver || avatarOver}
                >
                  {savingNames ? "保存中…" : "保存名称"}
                </button>
                <button
                  type="button"
                  className="ghost-btn"
                  onClick={resetNames}
                  disabled={savingNames}
                  title="清空自定义名字，恢复「泡泡币 / 小泡泡」"
                >
                  恢复默认
                </button>
                {nameDirty ? <span className="coin-name-dirty">有改动还没保存</span> : null}
              </div>
              <p className="coin-name-hint">
                默认是「{summary.defaultCoinName}」和「{summary.defaultAvatarName}」；留空保存就恢复默认。
                名字只影响显示，不影响余额和赚币规则。
              </p>
            </section>

            {COIN_RULE_GROUPS.map((group) => {
              const tasks = summary.rules.filter((task) => task.group === group.id);
              if (tasks.length === 0) return null;
              return (
                <section
                  key={group.id}
                  className="coin-section coin-task-group"
                  aria-label={group.label}
                >
                  <header className="coin-section-head">
                    <span className="coin-group-icon" aria-hidden="true">
                      {group.icon}
                    </span>
                    <div>
                      <h3>{group.label}</h3>
                      <span>{group.caption}</span>
                    </div>
                  </header>
                  <div className="coin-task-list">
                    {tasks.map((task) => (
                      <TaskCard key={task.id} task={task} />
                    ))}
                  </div>
                </section>
              );
            })}

            <section className="coin-section coin-tx" aria-label="金币明细">
              <header className="coin-section-head">
                <h3>金币明细</h3>
                <span>每一笔都记在服务端账本里</span>
              </header>
              {txError ? (
                <p className="coin-tx-empty">{txError}</p>
              ) : transactions.length === 0 ? (
                <p className="coin-tx-empty">
                  {txLoading ? "正在加载明细…" : "还没有明细，先去完成任务赚第一笔吧"}
                </p>
              ) : (
                <ul className="coin-tx-list" data-testid="coin-tx-list">
                  {transactions.map((item) => (
                    <li key={item.id} className="coin-tx-item" data-testid="coin-tx-item">
                      <span
                        className={`coin-tx-amount${item.amount < 0 ? " spend" : ""}`}
                      >
                        {item.amount > 0 ? "+" : ""}
                        {formatCoin(item.amount)}
                      </span>
                      <span className="coin-tx-main">
                        <b>{item.label}</b>
                        {item.detail ? <small>{item.detail}</small> : null}
                      </span>
                      <span className="coin-tx-side">
                        <span className="coin-tx-time">{formatWhen(item.createdAt)}</span>
                        <span className="coin-tx-balance">
                          余额 {formatCoin(item.balanceAfter)}
                        </span>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              {!txDone && transactions.length > 0 ? (
                <button
                  type="button"
                  className="ghost-btn full coin-tx-more"
                  onClick={() => void loadMoreTransactions()}
                  disabled={txLoading}
                >
                  {txLoading ? "加载中…" : "加载更多"}
                </button>
              ) : null}
            </section>

            <p className="coin-foot-note">
              {coinName}是虚拟奖励：只能通过在 paoapo 里聊天、分享、玩游戏和使用功能获得；
              好友间可以通过送礼物附赠泡泡币互赠（每人每天有上限），不能提现，也不兑换现金或实物。
            </p>
          </>
        )}
      </div>
    </Modal>
  );
}
