/**
 * 泡泡衣橱 · 面板（设计见 AI_PET_SPEC.md §二十一）
 *
 * 职责边界：
 * - 这个组件是**展示 + 交互**：商城分类/试穿/购买确认、DIY 六槽位与三组调色、
 *   自定义设计收藏。数据（catalog/owned/look/customDesigns）由 AiPet 统一加载并传入，
 *   买卖/保存/删除都通过回调交给 AiPet（它负责 api + 缓存 + 金币同步），
 *   面板自己不碰 localStorage、不直接发请求，避免出现两份权威状态。
 * - 左侧预览直接渲染 `<PetMascot look={...}>`：试穿只改这里的 look，穿上才回调父级。
 * - 桌面 only（手机由控制器不渲染）；所有装扮层 pointer-events 由渲染层处理。
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import type { CSSProperties, ReactElement } from "react";
import {
  PET_COSMETIC_CATALOG,
  PET_COSMETIC_RARITY_LABEL,
  PET_COSMETIC_SLOTS,
  PET_COSMETIC_SLOT_LABEL,
  PET_CUSTOM_DESIGN_LIMIT,
  PET_CUSTOM_DESIGN_NAME_MAX,
  PET_EFFECT_COLORS,
  PET_HAIR_COLORS,
  PET_LOOK_DEFAULT,
  PET_OUTFIT_COLORS,
  findPetCosmeticItem,
  isFreePetCosmetic,
  normalizePetLook,
  type PetColorOption,
  type PetCosmeticItem,
  type PetCosmeticSlot,
  type PetCustomDesign,
  type PetLook,
} from "../../../shared/petCosmetics.ts";
import { Icon } from "./Icon";
import { PetMascot } from "./PetMascot";

/** PetMascot 的 look 由艺术家并行添加；先按契约渲染，避免等文件期间整包 tsc 变红。 */
type MascotLookProps = {
  expression?: "idle" | "happy" | "curious" | "thinking" | "sleepy" | "dizzy" | "held" | "notify" | "talk" | "shy";
  talking?: boolean;
  skin?: "bubble" | "sakura" | "mint";
  size?: number;
  gender?: "female" | "male";
  look?: PetLook;
  className?: string;
};
const WardrobeMascot = PetMascot as unknown as (
  props: MascotLookProps,
) => ReactElement;

export type PetWardrobeTab = "shop" | "design" | "favorites";

export type PetWardrobeProps = {
  open: boolean;
  petName: string;
  gender: "female" | "male";
  skin: "bubble" | "sakura" | "mint";
  /** 当前泡泡币余额；null = 还没加载出来。 */
  balance: number | null;
  coinName: string;
  /** 服务端目录（价格权威）；缺省用 shared 本地目录兜底。 */
  catalog?: PetCosmeticItem[];
  /** 已穿戴的权威 Look（服务端返回）。 */
  look: PetLook;
  owned: string[];
  customDesigns: PetCustomDesign[];
  loading: boolean;
  error: string;
  purchasePendingId: string | null;
  savePending: boolean;
  onClose: () => void;
  onOpenCoinCenter: () => void;
  onRetry: () => void;
  onEquip: (look: PetLook) => void;
  onPurchase: (itemId: string) => void;
  onSaveDesign: (name: string, look: PetLook) => void;
  onDeleteDesign: (designId: string) => void;
  onNotice: (text: string) => void;
};

type WardrobeCategory = "all" | PetCosmeticSlot;

const CATEGORY_TABS: Array<{ id: WardrobeCategory; label: string }> = [
  { id: "all", label: "全部" },
  ...PET_COSMETIC_SLOTS.map((slot) => ({
    id: slot,
    label: PET_COSMETIC_SLOT_LABEL[slot],
  })),
];

/** 槽位图标：纯展示（emoji 全部 aria-hidden）。 */
const SLOT_EMOJI: Record<PetCosmeticSlot, string> = {
  outfit: "👗",
  headwear: "🎀",
  face: "👓",
  back: "🪽",
  effect: "✨",
  aura: "💫",
};

const TAB_LABEL: Record<PetWardrobeTab, string> = {
  shop: "商城",
  design: "我的设计",
  favorites: "我的收藏",
};

function cloneLook(look: PetLook): PetLook {
  return { ...look, colors: { ...look.colors } };
}

function looksEqual(a: PetLook, b: PetLook): boolean {
  return (
    a.outfit === b.outfit &&
    a.headwear === b.headwear &&
    a.face === b.face &&
    a.back === b.back &&
    a.effect === b.effect &&
    a.aura === b.aura &&
    a.colors.hair === b.colors.hair &&
    a.colors.outfit === b.colors.outfit &&
    a.colors.effect === b.colors.effect
  );
}

function rarityClass(item: PetCosmeticItem): string {
  return `is-${item.rarity}`;
}

function formatPrice(price: number): string {
  return price > 0 ? `${price}` : "免费";
}

export function PetWardrobe(props: PetWardrobeProps) {
  const {
    open,
    petName,
    gender,
    skin,
    balance,
    coinName,
    catalog,
    look,
    owned,
    customDesigns,
    loading,
    error,
    purchasePendingId,
    savePending,
    onClose,
    onOpenCoinCenter,
    onRetry,
    onEquip,
    onPurchase,
    onSaveDesign,
    onDeleteDesign,
    onNotice,
  } = props;

  const [tab, setTab] = useState<PetWardrobeTab>("shop");
  const [category, setCategory] = useState<WardrobeCategory>("all");
  const [tryLook, setTryLook] = useState<PetLook>(() => cloneLook(look));
  const [pendingBuy, setPendingBuy] = useState<PetCosmeticItem | null>(null);
  const [designName, setDesignName] = useState("");
  const [busyDesignId, setBusyDesignId] = useState("");

  // 打开 / 权威 Look 变化时，把预览重置成当前穿戴（试穿状态不跨面板生命周期）。
  useEffect(() => {
    if (!open) return;
    setTryLook(cloneLook(look));
  }, [open, look]);

  // 服务端目录是价格权威；本地 shared 目录只做兜底（服务端未返回/离线时）。
  const allItems = useMemo(
    () => (catalog && catalog.length ? catalog : PET_COSMETIC_CATALOG),
    [catalog],
  );

  const ownedSet = useMemo(() => {
    const set = new Set<string>(owned);
    for (const item of allItems) {
      if (isFreePetCosmetic(item)) set.add(item.id);
    }
    return set;
  }, [allItems, owned]);

  const isEquipped = useCallback(
    (item: PetCosmeticItem) => look[item.slot] === item.id,
    [look],
  );

  const isOwned = useCallback(
    (item: PetCosmeticItem) => ownedSet.has(item.id) || isFreePetCosmetic(item),
    [ownedSet],
  );

  const tryOnItem = useCallback((item: PetCosmeticItem) => {
    setTryLook((previous) => ({ ...previous, [item.slot]: item.id }));
  }, []);

  const tryOnDesign = useCallback((design: PetCustomDesign) => {
    setTryLook(cloneLook(normalizePetLook(design.look)));
  }, []);

  const ownedItemsForSlot = useCallback(
    (slot: PetCosmeticSlot) =>
      allItems.filter((item) => item.slot === slot && ownedSet.has(item.id)),
    [allItems, ownedSet],
  );

  const shopItems = useMemo(() => {
    const list = allItems.filter(
      (item) => category === "all" || item.slot === category,
    );
    // 已拥有 / 使用中排前面，方便看自己有什么。
    return [...list].sort((a, b) => {
      const rank = (item: PetCosmeticItem) =>
        isEquipped(item) ? 0 : isOwned(item) ? 1 : 2;
      return rank(a) - rank(b);
    });
  }, [allItems, category, isEquipped, isOwned]);

  /** 点击商品卡：先试穿；已拥有直接可穿，未拥有给购买入口。 */
  const handleItemClick = useCallback(
    (item: PetCosmeticItem) => {
      if (isOwned(item)) {
        tryOnItem(item);
        return;
      }
      // 余额不足也先进确认弹窗：里面会提示「还差多少」并给「去赚币」。
      setPendingBuy(item);
    },
    [balance, coinName, isOwned, onNotice, tryOnItem],
  );

  const confirmPurchase = useCallback(() => {
    if (!pendingBuy) return;
    onPurchase(pendingBuy.id);
    setPendingBuy(null);
  }, [onPurchase, pendingBuy]);

  const wearTryLook = useCallback(() => {
    if (looksEqual(tryLook, look)) {
      onNotice("现在穿的就是这套");
      return;
    }
    onEquip(normalizePetLook(tryLook));
  }, [look, onEquip, onNotice, tryLook]);

  const resetToDefault = useCallback(() => {
    setTryLook(cloneLook(PET_LOOK_DEFAULT));
    onEquip(cloneLook(PET_LOOK_DEFAULT));
  }, [onEquip]);

  const updateDesignSlot = useCallback((slot: PetCosmeticSlot, itemId: string) => {
    setTryLook((previous) => ({ ...previous, [slot]: itemId }));
  }, []);

  const updateDesignColor = useCallback(
    (key: "hair" | "outfit" | "effect", hex: string) => {
      setTryLook((previous) => ({
        ...previous,
        colors: { ...previous.colors, [key]: hex },
      }));
    },
    [],
  );

  const randomizeDesign = useCallback(() => {
    setTryLook((previous) => {
      const next = cloneLook(previous);
      for (const slot of PET_COSMETIC_SLOTS) {
        const pool = ownedItemsForSlot(slot);
        if (!pool.length) continue;
        next[slot] = pool[Math.floor(Math.random() * pool.length)].id;
      }
      const hair = PET_HAIR_COLORS[Math.floor(Math.random() * PET_HAIR_COLORS.length)];
      const outfit = PET_OUTFIT_COLORS[Math.floor(Math.random() * PET_OUTFIT_COLORS.length)];
      const effect = PET_EFFECT_COLORS[Math.floor(Math.random() * PET_EFFECT_COLORS.length)];
      next.colors = { hair: hair.hex, outfit: outfit.hex, effect: effect.hex };
      return next;
    });
  }, [ownedItemsForSlot]);

  const trimmedDesignName = designName.trim();
  const canSaveDesign =
    trimmedDesignName.length >= 1 &&
    trimmedDesignName.length <= PET_CUSTOM_DESIGN_NAME_MAX &&
    !savePending;
  const designLimitReached = customDesigns.length >= PET_CUSTOM_DESIGN_LIMIT;

  const saveDesign = useCallback(() => {
    const name = trimmedDesignName;
    if (!name) {
      onNotice("先给设计起个名字吧");
      return;
    }
    if (Array.from(name).length > PET_CUSTOM_DESIGN_NAME_MAX) {
      onNotice(`名字最多 ${PET_CUSTOM_DESIGN_NAME_MAX} 个字`);
      return;
    }
    if (designLimitReached) {
      onNotice(`最多存 ${PET_CUSTOM_DESIGN_LIMIT} 套设计，先删一套吧`);
      return;
    }
    onSaveDesign(name, normalizePetLook(tryLook));
    setDesignName("");
  }, [
    designLimitReached,
    onNotice,
    onSaveDesign,
    trimmedDesignName,
    tryLook,
  ]);

  const deleteDesign = useCallback(
    (design: PetCustomDesign) => {
      setBusyDesignId(design.id);
      onDeleteDesign(design.id);
    },
    [onDeleteDesign],
  );

  useEffect(() => {
    if (!busyDesignId) return;
    if (!customDesigns.some((design) => design.id === busyDesignId)) {
      setBusyDesignId("");
    }
  }, [busyDesignId, customDesigns]);

  if (!open) return null;

  const equippedNow = looksEqual(tryLook, look);
  const balanceLabel =
    typeof balance === "number" && Number.isFinite(balance)
      ? balance.toLocaleString("zh-CN")
      : "—";

  /* ---------------------------- 左预览 ---------------------------- */
  const preview = (
    <div className="ai-wardrobe-preview">
      <div className="ai-wardrobe-preview-stage">
        <WardrobeMascot
          expression="idle"
          skin={skin}
          gender={gender}
          size={240}
          look={tryLook}
        />
      </div>
      <div className="ai-wardrobe-preview-actions">
        <button
          type="button"
          className="ai-wardrobe-btn"
          data-testid="ai-pet-wardrobe-wear"
          onClick={wearTryLook}
          disabled={equippedNow || savePending}
        >
          {equippedNow ? "已穿上" : "穿上这套"}
        </button>
        <button
          type="button"
          className="ai-wardrobe-btn is-ghost"
          data-testid="ai-pet-wardrobe-reset"
          onClick={resetToDefault}
        >
          恢复默认
        </button>
      </div>
      <p className="ai-wardrobe-preview-note">试穿只改预览，点「穿上这套」才会保存。</p>
    </div>
  );

  /* ---------------------------- Tab1 商城 ---------------------------- */
  const shopPanel = (
    <div className="ai-wardrobe-shop">
      <div className="ai-wardrobe-chips" role="group" aria-label="商品分类">
        {CATEGORY_TABS.map((entry) => (
          <button
            key={entry.id}
            type="button"
            className={`ai-wardrobe-chip${category === entry.id ? " is-active" : ""}`}
            data-testid={`ai-pet-wardrobe-cat-${entry.id}`}
            aria-pressed={category === entry.id}
            onClick={() => setCategory(entry.id)}
          >
            {entry.label}
          </button>
        ))}
      </div>
      <div className="ai-wardrobe-items">
        {shopItems.map((item) => {
          const equipped = isEquipped(item);
          const ownedItem = isOwned(item);
          const buying = purchasePendingId === item.id;
          return (
            <div
              key={item.id}
              className={`ai-wardrobe-item ${rarityClass(item)}${equipped ? " is-equipped" : ""}`}
              data-testid={`ai-pet-wardrobe-item-${item.id}`}
            >
              <button
                type="button"
                className="ai-wardrobe-item-try"
                onClick={() => tryOnItem(item)}
                aria-label={`试穿 ${item.name}`}
              >
                <span
                  className="ai-wardrobe-item-thumb"
                  style={{ "--item-accent": item.accent } as CSSProperties}
                  aria-hidden="true"
                >
                  {SLOT_EMOJI[item.slot]}
                </span>
                <span className="ai-wardrobe-item-main">
                  <span className="ai-wardrobe-item-name">{item.name}</span>
                  <span className="ai-wardrobe-item-desc">{item.description}</span>
                  <span className="ai-wardrobe-item-meta">
                    <span className="ai-wardrobe-rarity">
                      {PET_COSMETIC_RARITY_LABEL[item.rarity]}
                    </span>
                    <span className="ai-wardrobe-slot-tag">
                      {PET_COSMETIC_SLOT_LABEL[item.slot]}
                    </span>
                    <span className="ai-wardrobe-price">
                      {formatPrice(item.price)}
                    </span>
                  </span>
                </span>
              </button>
              <div className="ai-wardrobe-item-actions">
                {equipped ? (
                  <span className="ai-wardrobe-state is-equipped">使用中</span>
                ) : ownedItem ? (
                  <button
                    type="button"
                    className="ai-wardrobe-btn is-small"
                    data-testid={`ai-pet-wardrobe-wear-${item.id}`}
                    onClick={() => {
                      tryOnItem(item);
                      onEquip(
                        normalizePetLook({ ...tryLook, [item.slot]: item.id }),
                      );
                    }}
                  >
                    穿上
                  </button>
                ) : item.price <= 0 ? (
                  <span className="ai-wardrobe-state">免费</span>
                ) : (
                  <button
                    type="button"
                    className="ai-wardrobe-btn is-small is-primary"
                    data-testid={`ai-pet-wardrobe-buy-${item.id}`}
                    disabled={buying}
                    onClick={() => handleItemClick(item)}
                  >
                    {buying ? "购买中…" : `购买 ${item.price}`}
                  </button>
                )}
              </div>
            </div>
          );
        })}
        {!shopItems.length && <p className="ai-wardrobe-empty">这个分类还没有商品。</p>}
      </div>
    </div>
  );

  /* ---------------------------- Tab2 我的设计 ---------------------------- */
  const designPanel = (
    <div className="ai-wardrobe-design">
      <div className="ai-wardrobe-design-scroll">
        <div className="ai-wardrobe-design-head">
          <b>六个槽位</b>
          <button
            type="button"
            className="ai-wardrobe-btn is-small is-ghost"
            data-testid="ai-pet-wardrobe-random"
            onClick={randomizeDesign}
          >
            <Icon name="shuffle" size={13} /> 换一个
          </button>
        </div>
        <div className="ai-wardrobe-slots">
          {PET_COSMETIC_SLOTS.map((slot) => {
            const slotItems = ownedItemsForSlot(slot);
            return (
              <label key={slot} className="ai-wardrobe-slot-row">
                <span className="ai-wardrobe-slot-label">
                  <span aria-hidden="true">{SLOT_EMOJI[slot]}</span>
                  {PET_COSMETIC_SLOT_LABEL[slot]}
                </span>
                <select
                  className="ai-wardrobe-select"
                  data-testid={`ai-pet-wardrobe-slot-${slot}`}
                  value={tryLook[slot]}
                  onChange={(event) => updateDesignSlot(slot, event.currentTarget.value)}
                >
                  {slotItems.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                  {!slotItems.some((item) => item.id === tryLook[slot]) && (
                    <option value={tryLook[slot]}>未拥有</option>
                  )}
                </select>
              </label>
            );
          })}
        </div>

        <div className="ai-wardrobe-colors">
          <ColorRow
            title="发色"
            colors={PET_HAIR_COLORS}
            value={tryLook.colors.hair}
            testIdPrefix="ai-pet-wardrobe-color-hair"
            onPick={(hex) => updateDesignColor("hair", hex)}
          />
          <ColorRow
            title="服装主色"
            colors={PET_OUTFIT_COLORS}
            value={tryLook.colors.outfit}
            testIdPrefix="ai-pet-wardrobe-color-outfit"
            onPick={(hex) => updateDesignColor("outfit", hex)}
          />
          <ColorRow
            title="特效色"
            colors={PET_EFFECT_COLORS}
            value={tryLook.colors.effect}
            testIdPrefix="ai-pet-wardrobe-color-effect"
            onPick={(hex) => updateDesignColor("effect", hex)}
          />
        </div>

        <div className="ai-wardrobe-save">
          <label className="ai-wardrobe-name-row">
            <span>名字</span>
            <input
              type="text"
              className="ai-wardrobe-name"
              data-testid="ai-pet-wardrobe-name"
              value={designName}
              maxLength={PET_CUSTOM_DESIGN_NAME_MAX}
              placeholder="给我的设计起个名字"
              onChange={(event) =>
                setDesignName(event.currentTarget.value.slice(0, PET_CUSTOM_DESIGN_NAME_MAX))
              }
            />
            <em>
              {Array.from(designName).length}/{PET_CUSTOM_DESIGN_NAME_MAX}
            </em>
          </label>
          <button
            type="button"
            className="ai-wardrobe-btn is-primary"
            data-testid="ai-pet-wardrobe-save"
            disabled={!canSaveDesign}
            onClick={saveDesign}
          >
            {savePending ? "保存中…" : "保存设计"}
          </button>
          <p className="ai-wardrobe-design-hint">
            已存 {customDesigns.length}/{PET_CUSTOM_DESIGN_LIMIT} 套；保存后会同步到账号。
          </p>
        </div>
      </div>
    </div>
  );

  /* ---------------------------- Tab3 我的收藏 ---------------------------- */
  const favoritesPanel = (
    <div className="ai-wardrobe-favorites">
      {customDesigns.length === 0 ? (
        <p className="ai-wardrobe-empty">
          还没有设计。去「我的设计」配一套，起个名字保存吧。
        </p>
      ) : (
        <div className="ai-wardrobe-design-cards">
          {customDesigns.map((design) => (
            <div
              key={design.id}
              className="ai-wardrobe-design-card"
              data-testid={`ai-pet-wardrobe-design-${design.id}`}
            >
              <div className="ai-wardrobe-design-thumb" aria-hidden="true">
                <WardrobeMascot
                  expression="idle"
                  skin={skin}
                  gender={gender}
                  size={64}
                  look={design.look}
                />
              </div>
              <div className="ai-wardrobe-design-main">
                <b>{design.name}</b>
                <span className="ai-wardrobe-design-date">
                  {new Date(design.createdAt).toLocaleDateString("zh-CN")}
                </span>
              </div>
              <div className="ai-wardrobe-design-actions">
                <button
                  type="button"
                  className="ai-wardrobe-btn is-small is-ghost"
                  data-testid={`ai-pet-wardrobe-design-try-${design.id}`}
                  onClick={() => tryOnDesign(design)}
                >
                  试穿
                </button>
                <button
                  type="button"
                  className="ai-wardrobe-btn is-small"
                  data-testid={`ai-pet-wardrobe-design-wear-${design.id}`}
                  onClick={() => onEquip(normalizePetLook(design.look))}
                >
                  穿上
                </button>
                <button
                  type="button"
                  className="ai-wardrobe-btn is-small is-danger"
                  data-testid={`ai-pet-wardrobe-design-delete-${design.id}`}
                  disabled={busyDesignId === design.id || savePending}
                  onClick={() => deleteDesign(design)}
                >
                  {busyDesignId === design.id ? "删除中…" : "删除"}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
      <p className="ai-wardrobe-design-hint">最多保存 {PET_CUSTOM_DESIGN_LIMIT} 套设计。</p>
    </div>
  );

  /* ---------------------------- 购买确认 ---------------------------- */
  const confirmDialog = pendingBuy
    ? (() => {
        const item = pendingBuy;
        const enough = balance === null || balance >= item.price;
        const missing = balance === null ? 0 : Math.max(0, item.price - balance);
        return (
          <div
            className="ai-wardrobe-confirm"
            role="dialog"
            aria-modal="true"
            aria-label={`确认购买${item.name}`}
            data-testid="ai-pet-wardrobe-confirm"
          >
            <div className="ai-wardrobe-confirm-card">
              <b>买下「{item.name}」？</b>
              <p>
                价格 {item.price} {coinName}
                {balance !== null ? `，当前 ${balanceLabel}，买完剩 ${Math.max(0, balance - item.price)}。` : "。"}
              </p>
              {!enough && (
                <p className="ai-wardrobe-confirm-warn">
                  还差 {missing} {coinName}，去金币中心赚一点吧。
                </p>
              )}
              <div className="ai-wardrobe-confirm-actions">
                <button
                  type="button"
                  className="ai-wardrobe-btn is-ghost"
                  onClick={() => setPendingBuy(null)}
                >
                  取消
                </button>
                {enough ? (
                  <button
                    type="button"
                    className="ai-wardrobe-btn is-primary"
                    data-testid="ai-pet-wardrobe-confirm-buy"
                    onClick={confirmPurchase}
                  >
                    确认购买
                  </button>
                ) : (
                  <button
                    type="button"
                    className="ai-wardrobe-btn is-primary"
                    data-testid="ai-pet-wardrobe-earn"
                    onClick={() => {
                      setPendingBuy(null);
                      onOpenCoinCenter();
                    }}
                  >
                    去赚币
                  </button>
                )}
              </div>
            </div>
          </div>
        );
      })()
    : null;

  return (
    <div
      className="ai-wardrobe"
      data-testid="ai-pet-wardrobe-panel"
      data-tab={tab}
      role="dialog"
      aria-label={`${petName}的泡泡衣橱`}
    >
      <div className="ai-wardrobe-head">
        <div className="ai-wardrobe-title">
          <span className="ai-wardrobe-title-mark" aria-hidden="true">
            ✦
          </span>
          <b>泡泡衣橱</b>
          <small>只改外观，不影响表情和声音</small>
        </div>
        <div className="ai-wardrobe-head-right">
          <span
            className="ai-wardrobe-balance"
            data-testid="ai-pet-wardrobe-balance"
            title={`${coinName}余额`}
          >
            <span aria-hidden="true">🫧</span>
            <b>{balanceLabel}</b>
            <span>{coinName}</span>
          </span>
          <button
            type="button"
            className="ai-wardrobe-btn is-small"
            data-testid="ai-pet-wardrobe-earn"
            onClick={onOpenCoinCenter}
          >
            去赚币
          </button>
          <button
            type="button"
            className="ai-wardrobe-close"
            data-testid="ai-pet-wardrobe-close"
            aria-label="关闭泡泡衣橱"
            title="关闭"
            onClick={onClose}
          >
            <Icon name="close" size={15} />
          </button>
        </div>
      </div>

      {(loading || error) && (
        <div className="ai-wardrobe-status" role="status">
          {loading ? (
            <span>正在打开衣橱…</span>
          ) : (
            <>
              <span>衣橱没连上服务器，先按默认装扮显示。</span>
              <button
                type="button"
                className="ai-wardrobe-btn is-small"
                data-testid="ai-pet-wardrobe-retry"
                onClick={onRetry}
              >
                重试
              </button>
            </>
          )}
        </div>
      )}

      <div className="ai-wardrobe-body">
        {preview}
        <div className="ai-wardrobe-main">
          <div className="ai-wardrobe-tabs" role="tablist" aria-label="衣橱分区">
            {(["shop", "design", "favorites"] as PetWardrobeTab[]).map((entry) => (
              <button
                key={entry}
                type="button"
                role="tab"
                aria-selected={tab === entry}
                className={`ai-wardrobe-tab${tab === entry ? " is-active" : ""}`}
                data-testid={`ai-pet-wardrobe-tab-${entry}`}
                onClick={() => setTab(entry)}
              >
                {TAB_LABEL[entry]}
                {entry === "favorites" && customDesigns.length > 0 && (
                  <span className="ai-wardrobe-tab-count">{customDesigns.length}</span>
                )}
              </button>
            ))}
          </div>
          <div className="ai-wardrobe-tab-body" role="tabpanel">
            {tab === "shop" && shopPanel}
            {tab === "design" && designPanel}
            {tab === "favorites" && favoritesPanel}
          </div>
        </div>
      </div>

      {confirmDialog}
    </div>
  );
}

/* ---------------------------- 调色盘行 ---------------------------- */
function ColorRow(props: {
  title: string;
  colors: readonly PetColorOption[];
  value: string;
  testIdPrefix: string;
  onPick: (hex: string) => void;
}) {
  const { title, colors, value, testIdPrefix, onPick } = props;
  return (
    <div className="ai-wardrobe-color-row">
      <span className="ai-wardrobe-color-title">{title}</span>
      <div className="ai-wardrobe-color-swatches" role="group" aria-label={title}>
        {colors.map((color) => (
          <button
            key={color.id}
            type="button"
            className={`ai-wardrobe-color${value === color.hex ? " is-active" : ""}`}
            style={{ "--swatch": color.hex } as CSSProperties}
            data-testid={`${testIdPrefix}-${color.id}`}
            aria-pressed={value === color.hex}
            aria-label={`${title}：${color.name}`}
            title={color.name}
            onClick={() => onPick(color.hex)}
          />
        ))}
      </div>
    </div>
  );
}
