import { useCallback, useEffect, useRef, useState } from "react";
import {
  adminGiftCoins,
  fetchAdminCoinGifts,
  fetchAdminUserCoins,
  fetchAdminUsers,
} from "../api.ts";
import type {
  AdminUser,
  AdminUserCoinInfo,
  CoinGiftRecord,
} from "../types.ts";
import {
  COIN_GIFT_MAX,
  COIN_GIFT_MIN,
  COIN_GIFT_NOTE_MAX,
  COIN_GIFT_PAGE_SIZE,
  DEFAULT_COIN_NAME,
  coinNameLength,
  normalizeCoinGiftAmount,
  normalizeCoinGiftNote,
  validateCoinGiftAmount,
  validateCoinGiftNote,
} from "../../../shared/coins.ts";
import { formatRelative } from "../utils.ts";
import { Avatar } from "./Avatar";
import { Icon } from "./Icon";

type Props = {
  /** 当前 tab 是否可见；变为 true 时刷新最近送出。 */
  active: boolean;
  /** 审核中心右上角刷新按钮递增，用来强制刷新。 */
  version: number;
  onNotice: (text: string) => void;
};

/** 搜索去抖：停止输入 300ms 再发请求，避免边打字边打接口。 */
const SEARCH_DEBOUNCE_MS = 300;
/** 结果列表最多显示几个成员（手机上一屏能看完，不用滚动找）。 */
const MEMBER_LIMIT = 8;

const numberFormat = new Intl.NumberFormat("zh-CN");

/** 金额 / 余额统一用千分位，和金币中心保持一致。 */
function formatCoin(value: number): string {
  const safe = Number.isFinite(value) ? value : 0;
  return numberFormat.format(Math.round(safe));
}

/**
 * 审核中心 → 送币：审核员先自己输入金额，再搜索 / 选择任意成员送出泡泡币。
 *
 * 币是**系统发放**：送多少，收币人余额就 +多少，不扣审核员自己的余额；
 * 每笔都会写服务端审计记录（谁、送给谁、多少、备注、时间），
 * 收币人金币明细里出现「审核员赠送」。契约见 COIN_GIFT_SPEC.md 与
 * shared/coins.ts；只有 is_admin = 1 的账号能调用，服务端会再校验一次。
 */
export function AdminCoinGift({ active, version, onNotice }: Props) {
  /** 第一步：金额（用户自己输入的字符串，校验交给 shared 函数）。 */
  const [amount, setAmount] = useState("");

  /** 第二步：成员搜索 / 选择。 */
  const [query, setQuery] = useState("");
  const [members, setMembers] = useState<AdminUser[] | null>(null);
  const [membersLoading, setMembersLoading] = useState(false);
  const [membersError, setMembersError] = useState<string | null>(null);
  const [selected, setSelected] = useState<AdminUser | null>(null);
  /** 已选成员的当前余额；失败时静默降级，只显示一行提示。 */
  const [targetCoin, setTargetCoin] = useState<AdminUserCoinInfo | null>(null);
  const [targetLoading, setTargetLoading] = useState(false);
  const [targetFailed, setTargetFailed] = useState(false);

  /** 备注（选填）。 */
  const [note, setNote] = useState("");

  /** 提交 + 最近送出。 */
  const [submitting, setSubmitting] = useState(false);
  const [gifts, setGifts] = useState<CoinGiftRecord[] | null>(null);
  const [giftsLoading, setGiftsLoading] = useState(false);
  const [giftsError, setGiftsError] = useState<string | null>(null);

  const mountedRef = useRef(true);
  /** 搜索 / 余额请求序号：快速切换时只认最后一次结果，避免旧响应覆盖新状态。 */
  const searchTokenRef = useRef(0);
  const targetTokenRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadMembers = useCallback(async (keyword: string) => {
    const token = ++searchTokenRef.current;
    setMembersLoading(true);
    try {
      const page = await fetchAdminUsers(keyword, { limit: MEMBER_LIMIT });
      if (!mountedRef.current || token !== searchTokenRef.current) return;
      setMembers(page.users);
      setMembersError(null);
    } catch (error) {
      if (!mountedRef.current || token !== searchTokenRef.current) return;
      setMembersError(
        error instanceof Error ? error.message : "成员列表加载失败",
      );
    } finally {
      if (mountedRef.current && token === searchTokenRef.current) {
        setMembersLoading(false);
      }
    }
  }, []);

  // 空查询也加载最近 8 个成员：先看到人再搜，比空白列表好找。
  useEffect(() => {
    if (!active) return;
    const keyword = query.trim();
    const timer = window.setTimeout(
      () => void loadMembers(keyword),
      keyword ? SEARCH_DEBOUNCE_MS : 0,
    );
    return () => window.clearTimeout(timer);
  }, [active, query, loadMembers]);

  const loadGifts = useCallback(async () => {
    setGiftsLoading(true);
    try {
      const page = await fetchAdminCoinGifts({ limit: COIN_GIFT_PAGE_SIZE });
      if (!mountedRef.current) return;
      setGifts(page.gifts);
      setGiftsError(null);
    } catch (error) {
      if (!mountedRef.current) return;
      setGiftsError(
        error instanceof Error ? error.message : "最近送出加载失败",
      );
    } finally {
      if (mountedRef.current) setGiftsLoading(false);
    }
  }, []);

  // 切到送币页 / 点右上角刷新时重新拉「最近送出」。
  useEffect(() => {
    if (!active) return;
    void loadGifts();
  }, [active, version, loadGifts]);

  /** 选中成员后拉一次对方当前余额；失败静默，不打扰正在填表的人。 */
  const selectMember = (user: AdminUser) => {
    setSelected(user);
    setTargetCoin(null);
    setTargetFailed(false);
    setTargetLoading(true);
    const token = ++targetTokenRef.current;
    void fetchAdminUserCoins(user.id)
      .then((info) => {
        if (!mountedRef.current || token !== targetTokenRef.current) return;
        setTargetCoin(info);
      })
      .catch(() => {
        if (!mountedRef.current || token !== targetTokenRef.current) return;
        setTargetFailed(true);
      })
      .finally(() => {
        if (mountedRef.current && token === targetTokenRef.current) {
          setTargetLoading(false);
        }
      });
  };

  const amountError =
    amount.trim() === "" ? null : validateCoinGiftAmount(amount);
  const amountValue = normalizeCoinGiftAmount(amount);
  const noteLength = coinNameLength(note);
  const coinName = targetCoin?.coinName ?? DEFAULT_COIN_NAME;

  const canSubmit =
    !submitting && Boolean(selected) && amountError === null && amount.trim() !== "";

  const submitLabel = submitting
    ? "送出中…"
    : !selected
      ? "选择成员后送出"
      : amount.trim() === ""
        ? "输入金额后送出"
        : amountError !== null
          ? "先填写正确的金额"
          : `送 ${amountValue} ${coinName}给 ${selected.name}`;

  const submit = async () => {
    if (!selected || submitting) return;
    const invalidAmount = validateCoinGiftAmount(amount);
    if (invalidAmount) {
      onNotice(invalidAmount);
      return;
    }
    const invalidNote = validateCoinGiftNote(note);
    if (invalidNote) {
      onNotice(invalidNote);
      return;
    }
    setSubmitting(true);
    try {
      const result = await adminGiftCoins({
        toUserId: selected.id,
        amount: normalizeCoinGiftAmount(amount),
        note: normalizeCoinGiftNote(note) || undefined,
      });
      onNotice(
        `已送出 ${formatCoin(result.gift.amount)} ${result.coinName}给 ${result.gift.toName}`,
      );
      // 成功：清空金额 / 备注、刷新对方余额与最近送出，保留已选成员方便继续送。
      setAmount("");
      setNote("");
      targetTokenRef.current += 1;
      setTargetLoading(false);
      setTargetFailed(false);
      setTargetCoin({
        userId: result.gift.toUserId,
        balance: result.balance,
        coinName: result.coinName,
      });
      await loadGifts();
    } catch (error) {
      // 失败：表单原样保留，审核员不用重新填一遍。
      onNotice(error instanceof Error ? error.message : "送币失败，稍后再试");
    } finally {
      if (mountedRef.current) setSubmitting(false);
    }
  };

  return (
    <div className="coin-gift" data-testid="coin-gift-panel">
      <div className="coin-gift-main">
        {/* 第一步：金额由审核员自己输入，不做快捷金额按钮。 */}
        <section className="coin-gift-card coin-gift-amount-card" aria-label="送多少泡泡币">
          <header className="coin-gift-card-head">
            <span className="coin-gift-step" aria-hidden="true">
              1
            </span>
            <div>
              <h3>送多少泡泡币</h3>
              <span>金额由你决定，送出的是系统发放</span>
            </div>
          </header>
          <label className="coin-gift-field">
            <span className="coin-gift-label">送多少泡泡币</span>
            <span className="coin-gift-amount-shell">
              <input
                data-testid="coin-gift-amount"
                type="number"
                min={COIN_GIFT_MIN}
                max={COIN_GIFT_MAX}
                step={1}
                inputMode="numeric"
                placeholder="输入要送的币数"
                aria-label="送多少泡泡币"
                aria-invalid={amountError !== null}
                value={amount}
                onChange={(event) => setAmount(event.target.value)}
                autoComplete="off"
                spellCheck={false}
              />
              <span className="coin-gift-amount-unit">{coinName}</span>
            </span>
          </label>
          <p className="coin-gift-hint">
            {COIN_GIFT_MIN}–{COIN_GIFT_MAX} 币，自己输入；送出的是系统发放，不扣自己的余额
          </p>
          {amountError ? (
            <p
              className="coin-gift-error"
              data-testid="coin-gift-amount-error"
              role="alert"
            >
              {amountError}
            </p>
          ) : null}
        </section>

        {/* 第二步：搜索 / 选择成员。 */}
        <section className="coin-gift-card" aria-label="选择成员">
          <header className="coin-gift-card-head">
            <span className="coin-gift-step" aria-hidden="true">
              2
            </span>
            <div>
              <h3>选择成员</h3>
              <span>按手机号或昵称搜索，可以送给自己</span>
            </div>
          </header>
          <div className="coin-gift-search">
            <Icon name="search" size={14} />
            <input
              data-testid="coin-gift-search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="搜索手机号或昵称"
              aria-label="搜索成员"
              autoComplete="off"
              spellCheck={false}
            />
            {membersLoading ? (
              <Icon name="refresh" size={13} className="coin-gift-spin" />
            ) : null}
          </div>

          {selected ? (
            <div className="coin-gift-target" data-testid="coin-gift-target">
              <span className="coin-gift-target-avatar" aria-hidden="true">
                <Avatar user={selected} size={30} online={selected.online} showMood={false} />
              </span>
              <span className="coin-gift-target-main">
                <b>已选择：{selected.name}</b>
                <small
                  className="coin-gift-target-balance"
                  data-testid="coin-gift-target-balance"
                >
                  {targetCoin
                    ? `当前余额 ${formatCoin(targetCoin.balance)} ${targetCoin.coinName}`
                    : targetLoading
                      ? "正在读取当前余额…"
                      : targetFailed
                        ? "当前余额暂时读不到"
                        : "当前余额读取中…"}
                </small>
              </span>
              <button
                type="button"
                className="ghost-btn small coin-gift-clear"
                onClick={() => {
                  targetTokenRef.current += 1;
                  setSelected(null);
                  setTargetCoin(null);
                  setTargetFailed(false);
                  setTargetLoading(false);
                }}
              >
                重选
              </button>
            </div>
          ) : (
            <p className="coin-gift-hint">点下面任意一行选中送币对象，选中后可以再换。</p>
          )}

          <div
            className="coin-gift-results"
            data-testid="coin-gift-results"
            aria-busy={membersLoading}
          >
            {membersError ? (
              <div className="coin-gift-results-tip">
                <p className="coin-gift-error">{membersError}</p>
                <button
                  type="button"
                  className="ghost-btn small"
                  onClick={() => void loadMembers(query.trim())}
                  disabled={membersLoading}
                >
                  <Icon name="refresh" size={13} />
                  重试
                </button>
              </div>
            ) : null}
            {!membersError && members === null && membersLoading ? (
              <p className="coin-gift-hint">正在读取成员…</p>
            ) : null}
            {!membersError && members && members.length === 0 ? (
              <p className="coin-gift-hint coin-gift-results-empty">
                {query.trim() ? "没有找到匹配的成员" : "还没有可送的成员"}
              </p>
            ) : null}
            {members?.map((user) => {
              const isSelected = selected?.id === user.id;
              return (
                <button
                  type="button"
                  key={user.id}
                  className={`coin-gift-member${isSelected ? " selected" : ""}`}
                  data-testid="coin-gift-member"
                  data-user-id={user.id}
                  data-selected={isSelected ? "true" : "false"}
                  aria-pressed={isSelected}
                  onClick={() => selectMember(user)}
                >
                  <Avatar user={user} size={32} online={user.online} showMood={false} />
                  <span className="coin-gift-member-main">
                    <b>{user.name}</b>
                    <small>
                      {user.phone}
                      {user.isAdmin ? " · 审核员" : ""}
                    </small>
                  </span>
                  {isSelected ? (
                    <span className="coin-gift-member-check">
                      <Icon name="check" size={14} />
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
        </section>

        {/* 备注 + 送出。 */}
        <section className="coin-gift-card" aria-label="备注与送出">
          <label className="coin-gift-field">
            <span className="coin-gift-label">
              备注 <small>选填，会写进对方明细</small>
            </span>
            <span className="coin-gift-note-shell">
              <input
                data-testid="coin-gift-note"
                value={note}
                onChange={(event) => setNote(event.target.value)}
                maxLength={COIN_GIFT_NOTE_MAX}
                placeholder="比如：客服补偿（选填）"
                aria-label={`备注，最多 ${COIN_GIFT_NOTE_MAX} 个字`}
                autoComplete="off"
              />
              <em
                className="coin-gift-note-count"
                data-testid="coin-gift-note-count"
              >
                {noteLength}/{COIN_GIFT_NOTE_MAX}
              </em>
            </span>
          </label>
          <button
            type="button"
            className="primary-btn coin-gift-submit"
            data-testid="coin-gift-submit"
            onClick={() => void submit()}
            disabled={!canSubmit}
          >
            <Icon name="spark" size={15} />
            {submitLabel}
          </button>
        </section>
      </div>

      {/* 最近送出：每笔都在服务端审计表里留痕。 */}
      <section className="coin-gift-card coin-gift-history-card" aria-label="最近送出">
        <header className="coin-gift-card-head">
          <span className="coin-gift-step" aria-hidden="true">
            <Icon name="clock" size={13} />
          </span>
          <div>
            <h3>最近送出</h3>
            <span>最近 {COIN_GIFT_PAGE_SIZE} 笔 · 每笔都留审计</span>
          </div>
        </header>
        <div className="coin-gift-history" data-testid="coin-gift-history">
          {giftsError ? (
            <div className="coin-gift-results-tip">
              <p className="coin-gift-error">{giftsError}</p>
              <button
                type="button"
                className="ghost-btn small"
                onClick={() => void loadGifts()}
                disabled={giftsLoading}
              >
                <Icon name="refresh" size={13} />
                重试
              </button>
            </div>
          ) : null}
          {!giftsError && giftsLoading && gifts === null ? (
            <p className="coin-gift-hint">正在读取最近送出…</p>
          ) : null}
          {!giftsError && gifts && gifts.length === 0 && !giftsLoading ? (
            <p className="coin-gift-empty" data-testid="coin-gift-empty">
              还没有送过币
            </p>
          ) : null}
          {gifts && gifts.length > 0 ? (
            <ul className="coin-gift-history-list">
              {gifts.map((gift) => (
                <li
                  className="coin-gift-history-item"
                  data-testid="coin-gift-history-item"
                  key={gift.id}
                >
                  <span className="coin-gift-history-main">
                    <b>给 {gift.toName}</b>
                    <small>{gift.note || "没有备注"}</small>
                  </span>
                  <span className="coin-gift-history-side">
                    <b className="coin-gift-history-amount">
                      +{formatCoin(gift.amount)}
                    </b>
                    <small>{formatRelative(gift.createdAt)}</small>
                  </span>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      </section>
    </div>
  );
}
