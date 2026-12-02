import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import * as api from "../api.ts";
import { ApiError } from "../api.ts";
import {
  GIFT_CATALOG,
  GIFT_COIN_DAILY_CAP,
  GIFT_COIN_MAX,
  GIFT_COIN_MIN,
  GIFT_HISTORY_PAGE_SIZE,
  GIFT_NOTE_MAX,
  giftById,
  giftCharLength,
  intimacyLevelLabel,
  normalizeGiftCoinAmount,
  normalizeGiftNote,
  validateGiftCoinAmount,
  type GiftFriendIntimacy,
  type GiftRecord,
  type GiftSummary,
} from "../../../shared/gifts.ts";
import {
  GIFT_EFFECT_TIER,
  giftEffectSpec,
  type GiftEffectSpec,
  type GiftEffectTier,
} from "../giftEffectSpec.ts";
import type { GiftSendResponse } from "../types.ts";
import { Avatar } from "./Avatar.tsx";
import { Icon } from "./Icon.tsx";
import { Modal } from "./Modal.tsx";

type Props = {
  open: boolean;
  onClose: () => void;
  /** 从聊天进入时预选的好友；null 时选列表第一个。 */
  initialFriendId?: string | null;
  /** 在线好友 id（聊天页已有 online 集合，传进来画小圆点；可选）。 */
  onlineUserIds?: Set<string>;
  onNotice: (text: string) => void;
  /** 送出成功后交给 App：更新余额 / 插入礼物消息 / 刷新亲密度。 */
  onSent: (result: GiftSendResponse) => void;
  /** 预览选中礼物的送礼特效（App 播放同一条特效通道，preview=true）。 */
  onPreviewEffect?: (giftId: string) => void;
  /** 打开「我的礼物成就」面板（2026-11-30 礼物成就）。 */
  onOpenAchievements?: () => void;
};

const numberFormat = new Intl.NumberFormat("zh-CN");

/** 余额 / 价格 / 亲密度统一用千分位，和金币中心口径一致。 */
function formatNumber(value: number): string {
  const safe = Number.isFinite(value) ? value : 0;
  return numberFormat.format(Math.round(safe));
}

/** 最近礼物的时间：今天只显示时分，今年显示月日，往年显示年月日。 */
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

/** 亲密度快照 → Avatar 需要的字段（好友列表 / 亲密度卡的头像）。 */
function avatarUserOf(friend: GiftFriendIntimacy) {
  return {
    id: friend.userId,
    name: friend.name,
    avatarColor: friend.avatarColor,
    avatarUrl: friend.avatarUrl,
  };
}

/**
 * 送礼物弹窗（好友互赠 + 亲密度）。
 *
 * 契约 dsh-scratchpad/gift-intimacy-contract.md §4.1：
 * - 左侧好友列表（可搜索）；右侧选中好友的亲密度卡 + 10 件礼物网格 + 祝福语 +
 *   和 TA 的最近礼物；底部余额与送出按钮；
 * - 成功保持弹窗打开并清空祝福语，可继续送；失败保留表单只 toast；
 * - 价格 / 每日上限都由服务端权威判定，客户端只做「提前禁用」避免白跑一次请求。
 */
export function GiftBoxModal({
  open,
  onClose,
  initialFriendId,
  onlineUserIds,
  onNotice,
  onSent,
  onPreviewEffect,
  onOpenAchievements,
}: Props) {
  const [summary, setSummary] = useState<GiftSummary | null>(null);
  const [loadingSummary, setLoadingSummary] = useState(false);
  const [summaryError, setSummaryError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const [search, setSearch] = useState("");
  const [selectedFriendId, setSelectedFriendId] = useState<string | null>(null);
  const [detail, setDetail] = useState<{
    friend: GiftFriendIntimacy;
    records: GiftRecord[];
  } | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailReloadKey, setDetailReloadKey] = useState(0);

  const [selectedGiftId, setSelectedGiftId] = useState<string | null>(null);
  /** 附赠泡泡币：字符串状态，空 = 不附赠（1–1314 的整数，见 shared/gifts.ts）。 */
  const [coinAmount, setCoinAmount] = useState("");
  const [note, setNote] = useState("");
  const [sending, setSending] = useState(false);

  const summaryTokenRef = useRef(0);
  const detailTokenRef = useRef(0);
  const detailIdRef = useRef<string | null>(null);
  // 上一次渲染时弹窗是不是开着：区分「刚打开」和「开着时刷新」。
  const wasOpenRef = useRef(false);

  const friends = summary?.friends ?? [];
  const balance = summary?.balance ?? 0;
  const coinName = summary?.coinName ?? "泡泡币";

  // 每次打开都回到干净的初始表单（礼物选择 / 祝福语 / 附赠金额 / 搜索），避免上次的输入串场。
  useEffect(() => {
    if (!open) return;
    setSearch("");
    setNote("");
    setCoinAmount("");
    setSending(false);
    setSelectedGiftId(null);
  }, [open]);

  // 打开 / 重试时拉一次总览，并按 initialFriendId（没有就第一个好友）预选。
  useEffect(() => {
    if (!open) {
      wasOpenRef.current = false;
      return;
    }
    const justOpened = !wasOpenRef.current;
    wasOpenRef.current = true;
    let alive = true;
    const token = ++summaryTokenRef.current;
    setLoadingSummary(true);
    setSummaryError(null);
    void api
      .fetchGiftSummary()
      .then((data) => {
        if (!alive || token !== summaryTokenRef.current) return;
        setSummary(data);
        setSelectedFriendId((previous) => {
          const list = data.friends;
          if (
            initialFriendId &&
            list.some((friend) => friend.userId === initialFriendId)
          ) {
            return initialFriendId;
          }
          if (justOpened) return list[0]?.userId ?? null;
          if (previous && list.some((friend) => friend.userId === previous)) {
            return previous;
          }
          return list[0]?.userId ?? null;
        });
      })
      .catch((error: unknown) => {
        if (!alive || token !== summaryTokenRef.current) return;
        setSummaryError(
          error instanceof Error ? error.message : "礼物数据暂时没加载出来",
        );
      })
      .finally(() => {
        if (alive && token === summaryTokenRef.current) setLoadingSummary(false);
      });
    return () => {
      alive = false;
    };
  }, [open, reloadKey, initialFriendId]);

  // 选中好友变化（或送出后）拉 TA 的亲密度 + 最近礼物。
  useEffect(() => {
    if (!open || !selectedFriendId) {
      detailIdRef.current = null;
      setDetail(null);
      return;
    }
    if (detailIdRef.current !== selectedFriendId) {
      detailIdRef.current = selectedFriendId;
      setDetail(null);
    }
    let alive = true;
    const token = ++detailTokenRef.current;
    setDetailLoading(true);
    void api
      .fetchGiftFriend(selectedFriendId)
      .then((data) => {
        if (!alive || token !== detailTokenRef.current) return;
        setDetail({ friend: data.friend, records: data.records });
        // 总览里的好友快照也顺手对齐（今日剩余 / 累计亲密度）。
        setSummary((previous) =>
          previous
            ? {
                ...previous,
                friends: previous.friends.map((friend) =>
                  friend.userId === data.friend.userId ? data.friend : friend,
                ),
              }
            : previous,
        );
      })
      .catch(() => {
        // 详情失败降级成总览里的快照：不打断送礼主流程。
        if (alive && token === detailTokenRef.current) setDetail(null);
      })
      .finally(() => {
        if (alive && token === detailTokenRef.current) setDetailLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [open, selectedFriendId, detailReloadKey]);

  const filteredFriends = useMemo(() => {
    const needle = search.trim().toLowerCase();
    if (!needle) return friends;
    return friends.filter((friend) =>
      `${friend.name} ${friend.remark ?? ""}`.toLowerCase().includes(needle),
    );
  }, [friends, search]);

  const summaryFriend =
    friends.find((friend) => friend.userId === selectedFriendId) ?? null;
  const friend =
    detail && detail.friend.userId === selectedFriendId
      ? detail.friend
      : summaryFriend;
  const gift = selectedGiftId ? giftById(selectedGiftId) : null;
  // 选中礼物的特效规格：礼物卡片角标、弹窗里的「预览特效」入口、送出后播放都用同一份。
  const giftSpec: GiftEffectSpec | null = gift ? giftEffectSpec(gift.id) : null;
  const history = detail?.records ?? [];

  const noteLength = giftCharLength(note);
  const todayRemaining = friend?.todayRemaining ?? 0;
  const dailyFull = Boolean(friend && todayRemaining <= 0);
  // 附赠区块：单次范围 / 今日剩余额度以服务端下发的 summary 为准（缺字段时回退共享常量）。
  const coinGiftMin = summary?.coinGiftMin ?? GIFT_COIN_MIN;
  const coinGiftMax = summary?.coinGiftMax ?? GIFT_COIN_MAX;
  const coinGiftDailyCap = summary?.coinGiftDailyCap ?? GIFT_COIN_DAILY_CAP;
  const coinRemaining = summary
    ? (summary.coinSentRemaining ?? coinGiftDailyCap)
    : coinGiftDailyCap;
  const coinError = validateGiftCoinAmount(coinAmount);
  const coinValue = normalizeGiftCoinAmount(coinAmount);
  // 金额合法但超过今天剩余额度：提前禁用，避免白跑一次请求。
  const coinOverRemaining = !coinError && coinValue > coinRemaining;
  const coinInlineError =
    coinError ??
    (coinOverRemaining
      ? `今天最多还能赠送 ${coinRemaining} 泡泡币，明天再来吧`
      : null);
  // 余额要同时覆盖「礼物价 + 附赠」；没附赠时与旧版逐字一致。
  const coinTotal = (gift?.price ?? 0) + coinValue;
  const insufficient = Boolean(gift && balance < coinTotal);
  const overDailyCap = Boolean(
    friend && gift && !dailyFull && gift.intimacy > todayRemaining,
  );

  let inlineError: string | null = null;
  if (insufficient && gift) {
    inlineError = `还差 ${formatNumber(coinTotal - balance)} ${coinName}，去赚一点再来`;
  } else if (dailyFull) {
    inlineError = "今天的亲密度已加满，明天再来吧";
  } else if (overDailyCap && gift) {
    inlineError = `今天还能增加 ${formatNumber(todayRemaining)} 点亲密度，换一件小一点的礼物吧`;
  }

  const todayRemainingText = !friend
    ? "先选一个好友"
    : dailyFull
      ? "今天的亲密度已加满，明天再来吧"
      : `今天还能增加 ${formatNumber(todayRemaining)} 亲密度`;

  const coinRemainingText =
    coinRemaining <= 0
      ? "今天的赠送额度已用完，明天再来吧"
      : `今天还能赠送 ${coinRemaining} / ${coinGiftDailyCap} 泡泡币`;

  const sendDisabled =
    sending ||
    !friend ||
    !gift ||
    insufficient ||
    dailyFull ||
    overDailyCap ||
    Boolean(coinInlineError);
  const sendLabel = sending
    ? "送出中…"
    : !friend
      ? "先选一个好友"
      : !gift
        ? "先选一件礼物"
        : `送出 ${gift.emoji} ${gift.name} · ${formatNumber(gift.price)} ${coinName}`;

  const handleSend = async () => {
    if (!friend || !gift || sendDisabled) return;
    setSending(true);
    try {
      const result = await api.sendGift({
        toUserId: friend.userId,
        giftId: gift.id,
        note: normalizeGiftNote(note),
        // 0 = 不附赠：省略字段，旧服务端 / 旧记录行为与现在完全一致。
        ...(coinValue > 0 ? { coinAmount: coinValue } : {}),
      });
      const sentCoin = result.coinAmount ?? 0;
      // 先交给 App（更新余额 / 插入礼物消息 / 刷新亲密度），再给成功提示。
      onSent(result);
      onNotice(
        sentCoin > 0
          ? `已把 ${gift.emoji} ${gift.name}送给 ${result.intimacy.name}，附赠 ${sentCoin} ${result.coinName}，亲密度 +${formatNumber(gift.intimacy)}`
          : `已把 ${gift.emoji} ${gift.name}送给 ${result.intimacy.name}，亲密度 +${formatNumber(gift.intimacy)}`,
      );
      // 清空祝福语和附赠金额，弹窗保持打开继续送；余额 / 今日附赠额度 / 最近礼物立即对齐。
      setNote("");
      setCoinAmount("");
      setSummary((previous) =>
        previous
          ? {
              ...previous,
              balance: result.balance,
              coinName: result.coinName,
              coinSentToday: (previous.coinSentToday ?? 0) + sentCoin,
              coinSentRemaining: Math.max(
                0,
                (previous.coinGiftDailyCap ?? GIFT_COIN_DAILY_CAP) -
                  ((previous.coinSentToday ?? 0) + sentCoin),
              ),
              friends: previous.friends.map((item) =>
                item.userId === result.intimacy.userId
                  ? result.intimacy
                  : item,
              ),
            }
          : previous,
      );
      setDetail((previous) =>
        previous && previous.friend.userId === result.intimacy.userId
          ? {
              friend: result.intimacy,
              records: [result.gift, ...previous.records].slice(
                0,
                GIFT_HISTORY_PAGE_SIZE,
              ),
            }
          : previous,
      );
      setDetailReloadKey((key) => key + 1);
    } catch (error) {
      const message =
        error instanceof ApiError
          ? error.message
          : error instanceof Error
            ? error.message
            : "送礼失败，稍后再试";
      onNotice(message);
    } finally {
      setSending(false);
    }
  };

  const selectFriend = (userId: string) => {
    setSelectedFriendId(userId);
  };

  const hasFriends = friends.length > 0;

  return (
    <Modal
      open={open}
      title="送礼物"
      subtitle="送 TA 一件小礼物，亲密度会一起长大"
      width="lg"
      onClose={onClose}
      footer={
        <div className="gift-foot">
          {inlineError ? (
            <p className="gift-send-error" data-testid="gift-send-error" role="alert">
              {inlineError}
            </p>
          ) : null}
          <div className="gift-foot-row">
            {onOpenAchievements ? (
              <button
                type="button"
                className="ghost-btn compact gift-achievements-entry"
                data-testid="open-gift-achievements"
                onClick={onOpenAchievements}
              >
                🏅 我的礼物成就
              </button>
            ) : null}
            <span className="gift-balance" data-testid="gift-balance">
              余额 {formatNumber(balance)} {coinName}
            </span>
            {gift && giftSpec && onPreviewEffect ? (
              <button
                type="button"
                className="ghost-btn compact gift-effect-preview"
                data-testid="gift-effect-preview"
                data-gift-id={gift.id}
                style={
                  {
                    "--gift-accent": gift.accent,
                  } as CSSProperties
                }
                title={`预览「${giftSpec.title}」特效，不消耗金币`}
                onClick={() => onPreviewEffect(gift.id)}
              >
                ✦ 预览特效
              </button>
            ) : null}
            <button
              type="button"
              className="ghost-btn compact"
              data-testid="gift-box-close"
              onClick={onClose}
            >
              关闭
            </button>
            <button
              type="button"
              className="primary-btn gift-send"
              data-testid="gift-send"
              onClick={() => void handleSend()}
              disabled={sendDisabled}
            >
              {sendLabel}
            </button>
          </div>
        </div>
      }
    >
      <div className="gift-box" data-testid="gift-box">
        <aside className="gift-side" aria-label="好友">
          <label className="gift-friend-search">
            <Icon name="search" size={14} />
            <input
              data-testid="gift-friend-search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="搜索好友"
              aria-label="搜索好友"
              autoComplete="off"
              spellCheck={false}
            />
          </label>
          {loadingSummary && !summary ? (
            <p className="gift-side-hint">正在加载好友…</p>
          ) : !hasFriends ? (
            <div className="gift-empty" data-testid="gift-empty">
              <span aria-hidden="true">🫂</span>
              <b>还没有好友，先去加个好友吧</b>
            </div>
          ) : filteredFriends.length === 0 ? (
            <p className="gift-side-hint">没有找到这位好友</p>
          ) : (
            <div className="gift-friend-list" data-testid="gift-friend-list">
              {filteredFriends.map((item) => {
                const selected = item.userId === selectedFriendId;
                return (
                  <button
                    key={item.userId}
                    type="button"
                    className="gift-friend-item"
                    data-testid="gift-friend-item"
                    data-user-id={item.userId}
                    data-selected={selected ? "true" : "false"}
                    aria-pressed={selected}
                    onClick={() => selectFriend(item.userId)}
                  >
                    <span className="gift-friend-avatar">
                      <Avatar user={avatarUserOf(item)} size={30} />
                      {onlineUserIds?.has(item.userId) ? (
                        <i className="gift-online-dot" aria-label="在线" />
                      ) : null}
                    </span>
                    <span className="gift-friend-main">
                      <span className="gift-friend-name">{item.name}</span>
                      <span className="gift-friend-meta">
                        {item.levelIcon} {intimacyLevelLabel(item.level, item.levelName)}
                      </span>
                    </span>
                    <span className="gift-friend-total">
                      {formatNumber(item.total)}
                      <small>亲密度</small>
                    </span>
                  </button>
                );
              })}
            </div>
          )}
          {summaryError && !summary ? (
            <div className="gift-side-error">
              <span>{summaryError}</span>
              <button
                type="button"
                className="ghost-btn compact"
                onClick={() => setReloadKey((key) => key + 1)}
                disabled={loadingSummary}
              >
                {loadingSummary ? "重试中…" : "再试一次"}
              </button>
            </div>
          ) : null}
        </aside>

        <section className="gift-main" aria-label="礼物与亲密度">
          {friend ? (
            <div className="gift-intimacy-card">
              <div className="gift-intimacy-head">
                <Avatar user={avatarUserOf(friend)} size={38} />
                <div className="gift-intimacy-person">
                  <b>{friend.name}</b>
                  <span className="gift-intimacy-level" data-testid="gift-intimacy-level">
                    {friend.levelIcon} {intimacyLevelLabel(friend.level, friend.levelName)}
                  </span>
                </div>
                <div className="gift-intimacy-total">
                  <b data-testid="gift-intimacy-total">{formatNumber(friend.total)}</b>
                  <span>累计亲密度</span>
                </div>
              </div>
              <div
                className="gift-intimacy-track"
                data-testid="gift-intimacy-progress"
                role="progressbar"
                aria-label="当前等级亲密度进度"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(friend.progress * 100)}
              >
                <i style={{ width: `${Math.round(friend.progress * 100)}%` }} />
              </div>
              <p
                className={`gift-today-remaining${dailyFull ? " is-full" : ""}`}
                data-testid="gift-today-remaining"
              >
                {todayRemainingText}
              </p>
            </div>
          ) : (
            <div className="gift-pick-hint">
              <span aria-hidden="true">🎁</span>
              <b>{hasFriends ? "先选一个好友" : "先去加个好友，就能互送礼物啦"}</b>
              <p>选好收礼人，再挑一件礼物，亲密度就会一起长大。</p>
            </div>
          )}

          <div className="gift-grid" data-testid="gift-grid" aria-label="礼物列表">
            {GIFT_CATALOG.map((item) => {
              const selected = item.id === selectedGiftId;
              // 每件礼物都有自己的特效档位：卡片角标让「贵的更华丽」在买之前就看得见。
              const itemSpec = giftEffectSpec(item.id);
              return (
                <button
                  key={item.id}
                  type="button"
                  className="gift-item"
                  data-testid="gift-item"
                  data-gift-id={item.id}
                  data-price={item.price}
                  data-tier={itemSpec.tier}
                  data-selected={selected ? "true" : "false"}
                  aria-pressed={selected}
                  title={item.caption}
                  onClick={() => setSelectedGiftId(item.id)}
                  style={
                    {
                      "--gift-accent": item.accent,
                      "--gift-tint": item.tint,
                    } as CSSProperties
                  }
                >
                  <span
                    className="gift-item-tier"
                    data-tier={itemSpec.tier}
                    title={`${GIFT_EFFECT_TIER[itemSpec.tier].label}特效 · ${itemSpec.title}`}
                  >
                    {GIFT_EFFECT_TIER[itemSpec.tier].label}
                  </span>
                  <span className="gift-item-emoji" aria-hidden="true">
                    {item.emoji}
                  </span>
                  <span className="gift-item-name">{item.name}</span>
                  <span className="gift-item-price">
                    {formatNumber(item.price)} {coinName}
                  </span>
                  <span className="gift-item-intimacy">
                    +{formatNumber(item.intimacy)} 亲密度
                  </span>
                </button>
              );
            })}
          </div>

          {gift && giftSpec ? (
            <p
              className="gift-effect-hint"
              data-testid="gift-effect-hint"
              data-gift-id={gift.id}
              style={
                {
                  "--gift-accent": gift.accent,
                  "--gift-tint": gift.tint,
                } as CSSProperties
              }
            >
              <span className="gift-effect-hint-tier" data-tier={giftSpec.tier}>
                {GIFT_EFFECT_TIER[giftSpec.tier].label}
              </span>
              <span className="gift-effect-hint-title">✦ {giftSpec.title}</span>
              <span className="gift-effect-hint-desc">
                {GIFT_EFFECT_TIER[giftSpec.tier].hint}
              </span>
            </p>
          ) : null}

          <section
            className="gift-coin-field"
            data-testid="gift-coin-field"
            aria-labelledby="gift-coin-label"
          >
            <label
              className="gift-coin-label"
              data-testid="gift-coin-label"
              htmlFor="gift-coin-amount"
            >
              <span>附赠泡泡币</span>
              <em>
                {coinGiftMin}–{coinGiftMax}
              </em>
            </label>
            <div className="gift-coin-input-row">
              <input
                id="gift-coin-amount"
                data-testid="gift-coin-amount"
                type="number"
                min={0}
                max={GIFT_COIN_MAX}
                step={1}
                inputMode="numeric"
                value={coinAmount}
                onChange={(event) => setCoinAmount(event.target.value)}
                placeholder="0（不附赠）"
                aria-label={`附赠泡泡币，选填，${GIFT_COIN_MIN} 到 ${GIFT_COIN_MAX}`}
                aria-invalid={coinInlineError ? true : undefined}
                autoComplete="off"
                spellCheck={false}
              />
              <span className="gift-coin-unit">{coinName}</span>
            </div>
            <p className="gift-coin-hint" data-testid="gift-coin-hint">
              选填：送出的币会从你的余额转到 TA 的余额
            </p>
            <p
              className={`gift-coin-remaining${coinRemaining <= 0 ? " is-empty" : ""}`}
              data-testid="gift-coin-remaining"
            >
              {coinRemainingText}
            </p>
            {coinInlineError ? (
              <p
                className="gift-coin-error"
                data-testid="gift-coin-error"
                role="alert"
              >
                {coinInlineError}
              </p>
            ) : null}
            <p className="gift-coin-total" data-testid="gift-coin-total">
              {gift
                ? `共需 ${coinTotal} ${coinName}（礼物 ${gift.price} + 附赠 ${coinValue}）`
                : coinValue > 0
                  ? `附赠 ${coinValue} ${coinName}（选好礼物后显示合计）`
                  : "选好礼物后显示合计"}
            </p>
          </section>

          <label className="gift-note-field">
            <span className="gift-note-label">
              祝福语
              <em className={noteLength > GIFT_NOTE_MAX ? "over" : undefined}>
                <span data-testid="gift-note-count">
                  {noteLength}/{GIFT_NOTE_MAX}
                </span>
              </em>
            </span>
            <textarea
              data-testid="gift-note"
              value={note}
              onChange={(event) => setNote(event.target.value)}
              maxLength={GIFT_NOTE_MAX}
              rows={2}
              placeholder="写一句祝福语（选填，最多 30 个字）"
              aria-label={`祝福语，最多 ${GIFT_NOTE_MAX} 个字`}
              spellCheck={false}
            />
          </label>

          <div className="gift-history-wrap">
            <header className="gift-history-head">
              <b>和 TA 的最近礼物</b>
              {detailLoading ? <span>加载中…</span> : null}
            </header>
            {history.length === 0 ? (
              <p className="gift-history-empty" data-testid="gift-history-empty">
                还没有互赠记录，送出第一件礼物吧
              </p>
            ) : (
              <ul className="gift-history" data-testid="gift-history">
                {history.map((record) => (
                  <li
                    key={record.id}
                    className="gift-history-item"
                    data-testid="gift-history-item"
                    data-direction={record.direction}
                  >
                    <span className="gift-history-emoji" aria-hidden="true">
                      {record.emoji}
                    </span>
                    <span className="gift-history-main">
                      <b>
                        {record.giftName}
                        {record.coinAmount > 0 ? (
                          <span
                            className="gift-history-coin"
                            data-testid="gift-history-coin"
                            data-coin-amount={record.coinAmount}
                          >
                            附赠 {record.coinAmount}
                          </span>
                        ) : null}
                      </b>
                      <small>
                        {record.direction === "sent"
                          ? `你送给 ${friend?.name ?? record.toName}`
                          : `${record.fromName} 送给你`}
                        {record.note ? ` · ${record.note}` : ""}
                      </small>
                    </span>
                    <span className="gift-history-side">
                      <em>+{formatNumber(record.intimacy)}</em>
                      <small>{formatWhen(record.createdAt)}</small>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      </div>
    </Modal>
  );
}
