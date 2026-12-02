import { useEffect, useMemo, useRef, useState } from "react";
import { importSearchSticker, searchStickers } from "../api.ts";
import type {
  CustomSticker,
  CustomStickerPack,
  StickerRef,
  StickerSearchHit,
  StickerSettings,
} from "../types.ts";
import {
  findBuiltInSticker,
  STICKER_LIMITS,
  STICKER_PACKS,
  type BuiltInSticker,
} from "../../../shared/stickers.ts";
import { STICKER_SEARCH_HOT_WORDS } from "../../../shared/stickerSearchHints.ts";
import {
  HOT_LIBRARY_QUERY_RE,
  STICKER_LIBRARY_SOURCE,
} from "../../../shared/stickerLibrarySearch.ts";
import { EMOJI_CATEGORIES } from "../emoji.ts";
import {
  primeStickerLibrary,
  searchLocalStickerLibrary,
} from "../stickerLibrary.ts";
import { evictStickerUrl, useStickerUrls } from "../stickerAssets.ts";
import { Icon } from "./Icon";
import { StickerArt } from "./StickerArt";

export type StickerPickerTab = "emoji" | "stickers" | "search";

type Props = {
  customStickers: CustomSticker[];
  customPacks: CustomStickerPack[];
  settings: StickerSettings;
  onSendSticker: (ref: StickerRef) => void;
  onOpenStudio: () => void;
  onOpenManager: (view?: "home" | "create" | "settings") => void;
  onInsertEmoji: (emoji: string) => void;
  /** 「互动」分类里多选 / 全选后一次性发送（直接作为一条消息发出，触发彩蛋）。 */
  onSendEmojis?: (text: string) => void;
  onDeleteSticker: (sticker: CustomSticker) => void;
  onClose: () => void;
  onNotice: (text: string) => void;
  /** Called after a searched web sticker is imported into "我的表情". */
  onStickerImported?: (sticker: CustomSticker) => void;
  /** Which tab to open on. ChatView remounts the picker (key) when it changes. */
  initialTab?: StickerPickerTab;
};

type PickerTab = StickerPickerTab;

type ResolvedSticker =
  | { key: string; kind: "builtin"; builtin: BuiltInSticker }
  | { key: string; kind: "custom"; custom: CustomSticker };

const RECENT_EMOJI_KEY = "paopao:recentEmoji";
const RECENT_STICKERS_KEY = "paopao:recentStickers";
const RECENT_SEARCH_KEY = "paopao:recentStickerSearches";
const RECENT_EMOJI_MAX = 24;
const RECENT_STICKERS_MAX = 16;
const RECENT_SEARCH_MAX = 8;
const RECENT_CATEGORY = "recent";
/** 「互动」分类 id：支持多选 / 全选后一键发送（见 emoji.ts 与 emojiEffects.ts）。 */
const INTERACTIVE_CATEGORY = "interactive";
/** 分类顺序的本地存储键（每个浏览器各自保存，和表情「最近使用」一致）。 */
const CATEGORY_ORDER_KEY = "paopao:emoji-category-order";
const LONG_PRESS_MS = 480;
const LONG_PRESS_SUPPRESS_MS = 700;

/** 热搜词：默认打开搜索先看「热梗」精选图库，再给一排当前热梗关键词。 */
const SEARCH_HOT = STICKER_SEARCH_HOT_WORDS;
const HOT_LIBRARY_QUERY = "热梗";

type SearchStatus = "idle" | "loading" | "ready" | "error";

/* --------------------------------------------------------------------------
   服务端搜索结果缓存（module Map + sessionStorage，TTL 10 分钟）
   --------------------------------------------------------------------------
   公网一次搜索要 1.5~6 秒：重开面板、重复搜同一个词、手滑重搜时，
   有缓存的感知差别是「秒开」和「转圈等 6 秒」。
   module Map 供当前页面直接复用；sessionStorage 让面板重新挂载 / 同标签页
   刷新之后还能命中（跨标签不共享，避免不同会话串数据）。
   -------------------------------------------------------------------------- */

const SEARCH_CACHE_KEY = "paopao:stickerSearchCache";
const SEARCH_CACHE_TTL_MS = 10 * 60 * 1000;
const SEARCH_CACHE_MAX = 20;

type CachedSearch = { at: number; results: StickerSearchHit[] };

const searchCache = new Map<string, CachedSearch>();
let searchCacheLoaded = false;

function isCachedHit(value: unknown): value is StickerSearchHit {
  if (!value || typeof value !== "object") return false;
  const hit = value as Record<string, unknown>;
  return (
    typeof hit.id === "string" &&
    typeof hit.title === "string" &&
    typeof hit.thumbUrl === "string"
  );
}

function loadSearchCache(): void {
  if (searchCacheLoaded) return;
  searchCacheLoaded = true;
  try {
    const raw = sessionStorage.getItem(SEARCH_CACHE_KEY);
    if (!raw) return;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return;
    const now = Date.now();
    for (const [query, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (!value || typeof value !== "object") continue;
      const record = value as Record<string, unknown>;
      if (typeof record.at !== "number" || now - record.at > SEARCH_CACHE_TTL_MS) continue;
      if (!Array.isArray(record.results)) continue;
      const results = record.results.filter(isCachedHit);
      if (results.length === 0) continue;
      searchCache.set(query, { at: record.at, results });
    }
  } catch {
    // 会话存储不可用（隐私模式）：只影响跨刷新复用，当前页面照样走 module Map。
  }
}

function persistSearchCache(): void {
  try {
    const payload: Record<string, CachedSearch> = {};
    for (const [query, entry] of searchCache) payload[query] = entry;
    sessionStorage.setItem(SEARCH_CACHE_KEY, JSON.stringify(payload));
  } catch {
    // 写不进去不影响已展示的结果。
  }
}

function readCachedSearch(query: string): StickerSearchHit[] | null {
  loadSearchCache();
  const entry = searchCache.get(query);
  if (!entry) return null;
  if (Date.now() - entry.at > SEARCH_CACHE_TTL_MS) {
    searchCache.delete(query);
    persistSearchCache();
    return null;
  }
  return entry.results;
}

function writeCachedSearch(query: string, results: StickerSearchHit[]): void {
  loadSearchCache();
  // 先删再插：Map 的迭代顺序即写入顺序，淘汰时先丢最久没用的。
  searchCache.delete(query);
  searchCache.set(query, { at: Date.now(), results });
  while (searchCache.size > SEARCH_CACHE_MAX) {
    const oldest = searchCache.keys().next().value;
    if (oldest === undefined) break;
    searchCache.delete(oldest);
  }
  persistSearchCache();
}

/* --------------------------------------------------------------------------
   localStorage helpers (private mode / disabled storage must never throw)
   -------------------------------------------------------------------------- */

function readStringList(key: string, max: number): string[] {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((value): value is string => typeof value === "string" && value.length > 0)
      .slice(0, max);
  } catch {
    return [];
  }
}

function writeStringList(key: string, values: string[]): void {
  try {
    localStorage.setItem(key, JSON.stringify(values));
  } catch {
    // Storage can be unavailable (private mode); the picker still works.
  }
}

/** True when the outside click landed on the composer button that toggles us. */
function isComposerTrigger(target: Element): boolean {
  const button = target.closest("button");
  if (!button) return false;
  if (button.hasAttribute("data-sticker-toggle") || button.hasAttribute("data-sticker-trigger")) {
    return true;
  }
  const label = `${button.getAttribute("aria-label") ?? ""} ${button.getAttribute("title") ?? ""}`;
  return label.includes("表情");
}

export function StickerPicker({
  customStickers,
  customPacks,
  settings,
  onSendSticker,
  onOpenStudio,
  onOpenManager,
  onInsertEmoji,
  onSendEmojis,
  onDeleteSticker,
  onClose,
  onNotice,
  onStickerImported,
  initialTab = "emoji",
}: Props) {
  const [tab, setTab] = useState<PickerTab>(initialTab);
  const [recentEmojis, setRecentEmojis] = useState<string[]>(() =>
    readStringList(RECENT_EMOJI_KEY, RECENT_EMOJI_MAX),
  );
  const [emojiCategory, setEmojiCategory] = useState<string>(() =>
    readStringList(RECENT_EMOJI_KEY, RECENT_EMOJI_MAX).length > 0
      ? RECENT_CATEGORY
      : EMOJI_CATEGORIES[0]?.id ?? "common",
  );
  /** 「互动」分类的多选：点一下选中 / 再点取消；全选或挑几个后一键发送。 */
  const [pickedEmojis, setPickedEmojis] = useState<string[]>([]);
  /** 用户自定义的分类顺序（谁在前谁在后，持久化在本机）。 */
  const [categoryOrder, setCategoryOrder] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(CATEGORY_ORDER_KEY);
      const parsed: unknown = raw ? JSON.parse(raw) : null;
      if (Array.isArray(parsed)) {
        const ids = parsed.filter(
          (item): item is string => typeof item === "string",
        );
        if (ids.length > 0) return ids;
      }
    } catch {
      /* 隐私模式忽略 */
    }
    return EMOJI_CATEGORIES.map((category) => category.id);
  });
  const [sortMode, setSortMode] = useState(false);
  const [recentStickerKeys, setRecentStickerKeys] = useState<string[]>(() =>
    readStringList(RECENT_STICKERS_KEY, RECENT_STICKERS_MAX),
  );
  const [selectedPack, setSelectedPack] = useState<string>(() => {
    if (settings.packsFirst && customPacks[0]) {
      return `pack:${customPacks[0].id}`;
    }
    return STICKER_PACKS[0]?.id ?? "daily";
  });
  const [revealedId, setRevealedId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<StickerSearchHit[]>([]);
  const [searchStatus, setSearchStatus] = useState<SearchStatus>("idle");
  const [searchError, setSearchError] = useState("");
  const [recentSearches, setRecentSearches] = useState<string[]>(() =>
    readStringList(RECENT_SEARCH_KEY, RECENT_SEARCH_MAX),
  );
  const [importingSearchId, setImportingSearchId] = useState<string | null>(
    null,
  );

  const panelRef = useRef<HTMLDivElement>(null);
  const pressTimerRef = useRef<number | null>(null);
  const longPressAtRef = useRef(0);
  const onNoticeRef = useRef(onNotice);
  /** 搜索请求序号：慢请求回来时如果用户已经搜了别的词，旧响应直接丢弃。 */
  const searchSeqRef = useRef(0);

  const {
    urls: customUrls,
    failed: failedCustomIds,
    retry: retryCustomUrl,
  } = useStickerUrls(customStickers);

  useEffect(() => {
    onNoticeRef.current = onNotice;
  }, [onNotice]);

  useEffect(() => {
    if (failedCustomIds.length > 0) {
      onNoticeRef.current("部分自定义表情加载失败，点对应的表情可重试");
    }
  }, [failedCustomIds.length]);

  const clearPressTimer = () => {
    if (pressTimerRef.current !== null) {
      window.clearTimeout(pressTimerRef.current);
      pressTimerRef.current = null;
    }
  };

  useEffect(() => clearPressTimer, []);

  // 面板挂载就预热热梗图库索引：ChatView 已经预热过一次，这里是兜底
  // （比如面板挂在别的容器里、或索引还没落地）。fire-and-forget，绝不阻塞 UI。
  useEffect(() => {
    primeStickerLibrary();
  }, []);

  /* Close on outside mousedown / Escape. The panel lives inside the composer
     wrapper, so there is deliberately no full-screen backdrop. */
  useEffect(() => {
    const handleMouseDown = (event: MouseEvent) => {
      const panel = panelRef.current;
      const target = event.target;
      if (!panel || !(target instanceof Node)) return;
      if (panel.contains(target)) return;
      if (target instanceof Element && isComposerTrigger(target)) return;
      onClose();
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      onClose();
    };
    document.addEventListener("mousedown", handleMouseDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleMouseDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [onClose]);

  useEffect(() => {
    setRevealedId(null);
  }, [tab, selectedPack]);

  const resolvedRecent = useMemo<ResolvedSticker[]>(() => {
    const list: ResolvedSticker[] = [];
    for (const key of recentStickerKeys) {
      if (key.startsWith("builtin:")) {
        const builtin = findBuiltInSticker(key.slice("builtin:".length));
        if (builtin) list.push({ key, kind: "builtin", builtin });
      } else if (key.startsWith("custom:")) {
        const id = key.slice("custom:".length);
        const custom = customStickers.find((item) => item.id === id);
        if (custom) list.push({ key, kind: "custom", custom });
      }
    }
    return list;
  }, [recentStickerKeys, customStickers]);

  const customPacksWithStickers = useMemo(
    () =>
      customPacks.map((pack) => ({
        pack,
        stickers: customStickers.filter(
          (sticker) => sticker.packId === pack.id,
        ),
      })),
    [customPacks, customStickers],
  );
  const singleStickers = useMemo(
    () => customStickers.filter((sticker) => !sticker.packId),
    [customStickers],
  );

  const fallbackPack = () => {
    if (settings.packsFirst && customPacks[0]) {
      return `pack:${customPacks[0].id}`;
    }
    return STICKER_PACKS[0]?.id ?? "daily";
  };

  useEffect(() => {
    if (selectedPack === "recent") {
      if (!settings.showRecent || resolvedRecent.length === 0) {
        setSelectedPack(fallbackPack());
      }
      return;
    }
    if (selectedPack.startsWith("pack:")) {
      const packId = selectedPack.slice("pack:".length);
      if (!customPacks.some((pack) => pack.id === packId)) {
        setSelectedPack(fallbackPack());
      }
      return;
    }
    if (
      selectedPack !== "mine" &&
      !STICKER_PACKS.some((pack) => pack.id === selectedPack)
    ) {
      setSelectedPack(fallbackPack());
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedPack, customPacks, settings.showRecent, resolvedRecent.length]);

  const activePack = STICKER_PACKS.find((pack) => pack.id === selectedPack);
  const activeCustomPack = selectedPack.startsWith("pack:")
    ? customPacksWithStickers.find(
        (item) => item.pack.id === selectedPack.slice("pack:".length),
      ) ?? null
    : null;
  const showMine = selectedPack === "mine";
  const showRecent = selectedPack === "recent";
  /** 按用户顺序排好 + 补齐新版本新加的分类（追加到末尾，不会丢）。 */
  const orderedCategories = (() => {
    const byId = new Map(EMOJI_CATEGORIES.map((category) => [category.id, category]));
    const ordered = categoryOrder
      .map((id) => byId.get(id))
      .filter((category): category is (typeof EMOJI_CATEGORIES)[number] => Boolean(category));
    for (const category of EMOJI_CATEGORIES) {
      if (!ordered.some((item) => item.id === category.id)) ordered.push(category);
    }
    return ordered;
  })();
  const moveCategory = (id: string, direction: -1 | 1) => {
    const ids = orderedCategories.map((category) => category.id);
    const index = ids.indexOf(id);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= ids.length) return;
    [ids[index], ids[target]] = [ids[target], ids[index]];
    setCategoryOrder(ids);
    try {
      localStorage.setItem(CATEGORY_ORDER_KEY, JSON.stringify(ids));
    } catch {
      /* 忽略 */
    }
  };
  const activeCategory = EMOJI_CATEGORIES.find((category) => category.id === emojiCategory);
  const activeEmojis =
    emojiCategory === RECENT_CATEGORY ? recentEmojis : activeCategory?.emojis ?? [];
  /** 「互动」分类：多选 + 全选后一键发送（规则见 emojiEffects.ts）。 */
  const isInteractive = emojiCategory === INTERACTIVE_CATEGORY;
  useEffect(() => {
    setPickedEmojis([]);
  }, [emojiCategory]);
  const togglePick = (emoji: string) => {
    setPickedEmojis((previous) =>
      previous.includes(emoji)
        ? previous.filter((item) => item !== emoji)
        : [...previous, emoji],
    );
  };
  const sendPickedEmojis = () => {
    if (pickedEmojis.length === 0 || !onSendEmojis) return;
    onSendEmojis(pickedEmojis.join(""));
    setPickedEmojis([]);
    onClose();
  };

  const insertEmoji = (emoji: string) => {
    onInsertEmoji(emoji);
    setRecentEmojis((previous) => {
      const next = [emoji, ...previous.filter((item) => item !== emoji)].slice(
        0,
        RECENT_EMOJI_MAX,
      );
      writeStringList(RECENT_EMOJI_KEY, next);
      return next;
    });
  };

  const pushRecentSticker = (key: string) => {
    setRecentStickerKeys((previous) => {
      const next = [key, ...previous.filter((item) => item !== key)].slice(
        0,
        RECENT_STICKERS_MAX,
      );
      writeStringList(RECENT_STICKERS_KEY, next);
      return next;
    });
  };

  const sendBuiltin = (sticker: BuiltInSticker) => {
    pushRecentSticker(`builtin:${sticker.id}`);
    onSendSticker({ kind: "builtin", stickerId: sticker.id });
  };

  const sendCustom = (sticker: CustomSticker) => {
    pushRecentSticker(`custom:${sticker.id}`);
    onSendSticker({ kind: "custom", stickerId: sticker.id });
  };

  const handleDelete = (sticker: CustomSticker) => {
    evictStickerUrl(sticker.id);
    setRecentStickerKeys((previous) => {
      const next = previous.filter((key) => key !== `custom:${sticker.id}`);
      if (next.length !== previous.length) writeStringList(RECENT_STICKERS_KEY, next);
      return next;
    });
    setRevealedId(null);
    onDeleteSticker(sticker);
  };

  const retryCustom = (stickerId: string) => {
    retryCustomUrl(stickerId);
  };

  const armLongPress = (stickerId: string) => {
    clearPressTimer();
    pressTimerRef.current = window.setTimeout(() => {
      pressTimerRef.current = null;
      longPressAtRef.current = Date.now();
      setRevealedId(stickerId);
    }, LONG_PRESS_MS);
  };

  const handleCustomCellClick = (sticker: CustomSticker) => {
    if (failedCustomIds.includes(sticker.id)) {
      retryCustom(sticker.id);
      return;
    }
    // A long-press just revealed the delete button; don't immediately send.
    if (Date.now() - longPressAtRef.current < LONG_PRESS_SUPPRESS_MS) return;
    sendCustom(sticker);
  };

  /* --------------------------- web search ------------------------------ */

  /**
   * 搜索 = 本地图库优先 + 渐进增强 + 服务端结果缓存。
   *
   * 公网单次 /api/sticker-search 要 1.5~6 秒，所以按下面顺序决策：
   *  1. 本地图库命中热梗词 / 精确命中 → 直接出图，不发请求；
   *  2. 同一关键词 10 分钟内的服务端结果 → 直接出图，不发请求；
   *  3. 本地只有模糊命中 → 先渲染本地图，再请求在线结果补充（渐进增强）；
   *  4. 本地没命中 → 保持原来的 loading → 请求 → 结果/错误。
   */
  const runSearch = async (raw: string, remember = true) => {
    const query = [...raw.replace(/\s+/g, " ").trim()].slice(0, 20).join("");
    if (!query) return;
    // 每次搜索自增序号：慢请求回来时如果用户已经搜了别的词，旧响应直接丢弃。
    const seq = ++searchSeqRef.current;
    setSearchQuery(query);
    setSearchError("");

    // 既有行为：搜索成功后在「最近搜索」里记一笔（热梗默认视图 remember=false 不记）。
    const rememberQuery = () => {
      if (!remember) return;
      setRecentSearches((previous) => {
        const next = [query, ...previous.filter((item) => item !== query)].slice(
          0,
          RECENT_SEARCH_MAX,
        );
        writeStringList(RECENT_SEARCH_KEY, next);
        return next;
      });
    };

    // 1) 本地图库快路径：热梗词 / 精确命中时，客户端和服务端出的是同一批图。
    const local = searchLocalStickerLibrary(query);
    if (
      local &&
      local.hits.length > 0 &&
      (HOT_LIBRARY_QUERY_RE.test(query) || local.exact)
    ) {
      setSearchResults(local.hits);
      setSearchStatus("ready");
      rememberQuery();
      return;
    }

    // 2) 服务端结果缓存：同一个词不再跨境请求第二次。
    const cached = readCachedSearch(query);
    if (cached) {
      setSearchResults(cached);
      setSearchStatus("ready");
      rememberQuery();
      return;
    }

    // 3) 本地模糊命中：先把本地图渲染出来（用户立刻有东西看），
    //    再等在线结果补齐；在线失败也保留本地结果，不把面板变成错误页。
    const localHits = local?.hits ?? [];
    setSearchResults(localHits);
    setSearchStatus("loading");
    try {
      const data = await searchStickers(query);
      if (seq !== searchSeqRef.current) return;
      // 服务端结果含「图库 + 在线」，顺序更权威，直接覆盖本地预览。
      setSearchResults(data.results);
      setSearchStatus("ready");
      writeCachedSearch(query, data.results);
      rememberQuery();
    } catch (error) {
      if (seq !== searchSeqRef.current) return;
      if (localHits.length > 0) {
        setSearchResults(localHits);
        setSearchStatus("ready");
        rememberQuery();
        return;
      }
      setSearchResults([]);
      setSearchStatus("error");
      setSearchError(
        error instanceof Error ? error.message : "网络表情搜索失败",
      );
    }
  };

  const importAndSendSearchHit = async (hit: StickerSearchHit) => {
    if (importingSearchId) return;
    setImportingSearchId(hit.id);
    try {
      const sticker = await importSearchSticker(hit.id);
      onStickerImported?.(sticker);
      onSendSticker({ kind: "custom", stickerId: sticker.id });
    } catch (error) {
      onNotice(
        error instanceof Error ? error.message : "这个网络表情暂时用不了",
      );
    } finally {
      setImportingSearchId(null);
    }
  };

  // Opening the search tab preloads a lively default grid, like WeChat's
  // sticker recommendation panel. Keep the effect scoped to the tab switch.
  // 本地图库索引就绪时直接用本地「热梗」精选出格子（零网络）；索引不可用时
  // 保持原来的在线兜底，行为与修复前一致。
  useEffect(() => {
    if (tab !== "search" || searchStatus !== "idle" || searchResults.length > 0) return;
    const local = searchLocalStickerLibrary(HOT_LIBRARY_QUERY);
    if (local && local.hits.length > 0) {
      setSearchQuery(HOT_LIBRARY_QUERY);
      setSearchResults(local.hits);
      setSearchStatus("ready");
      return;
    }
    void runSearch(HOT_LIBRARY_QUERY, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  /* ----------------------------- rendering ------------------------------ */

  const renderBuiltinCell = (sticker: BuiltInSticker, key?: string) => (
    <div className="sticker-cell" key={key ?? sticker.id}>
      <button
        type="button"
        className="sticker-cell-button"
        onClick={() => sendBuiltin(sticker)}
        aria-label={`发送表情 ${sticker.caption}`}
        title={sticker.caption}
      >
        <StickerArt sticker={sticker} size={68} />
      </button>
    </div>
  );

  const renderCustomCell = (sticker: CustomSticker) => {
    const url = customUrls[sticker.id];
    const failed = failedCustomIds.includes(sticker.id);
    const revealed = revealedId === sticker.id;
    const label = failed
      ? `重新加载表情 ${sticker.name}`
      : `发送表情 ${sticker.name}`;
    return (
      <div className={`sticker-cell${revealed ? " is-revealed" : ""}`} key={sticker.id}>
        <button
          type="button"
          className="sticker-cell-button"
          onClick={() => handleCustomCellClick(sticker)}
          onPointerDown={() => armLongPress(sticker.id)}
          onPointerUp={clearPressTimer}
          onPointerLeave={clearPressTimer}
          onPointerCancel={clearPressTimer}
          onContextMenu={(event) => {
            event.preventDefault();
            longPressAtRef.current = Date.now();
            setRevealedId(sticker.id);
          }}
          aria-label={label}
          title={failed ? "加载失败，点击重试" : sticker.name}
        >
          {failed ? (
            <span className="sticker-thumb-error">
              加载失败
              <br />
              点此重试
            </span>
          ) : url ? (
            <img className="sticker-thumb" src={url} alt="" loading="lazy" />
          ) : (
            <span className="sticker-thumb-loading" />
          )}
        </button>
        <button
          type="button"
          className="sticker-delete"
          aria-label={`删除表情 ${sticker.name}`}
          title="删除这个表情"
          onClick={(event) => {
            event.stopPropagation();
            handleDelete(sticker);
          }}
        >
          <Icon name="close" size={11} />
        </button>
      </div>
    );
  };

  const customPackCoverUrl = (pack: CustomStickerPack): string | null => {
    const inPack = customStickers.filter(
      (sticker) => sticker.packId === pack.id,
    );
    const coverId =
      pack.coverStickerId &&
      inPack.some((sticker) => sticker.id === pack.coverStickerId)
        ? pack.coverStickerId
        : inPack[0]?.id;
    return coverId ? customUrls[coverId] ?? null : null;
  };

  const stickerSectionTitle = showMine
    ? "我的单个表情"
    : showRecent
      ? "最近发送"
      : activeCustomPack
        ? activeCustomPack.pack.name
        : activePack?.name ?? "表情包";
  const stickerSectionHint = showMine
    ? `单个 ${singleStickers.length} 个 · 全部 ${customStickers.length}/${STICKER_LIMITS.maxCustom} 个`
    : showRecent
      ? "点一下直接发送"
      : activeCustomPack
        ? `${activeCustomPack.stickers.length} 个 · 点一下发送`
        : activePack?.blurb ?? "";

  const renderBuiltinPackChips = () =>
    STICKER_PACKS.map((pack) => (
      <button
        key={pack.id}
        type="button"
        className={`sticker-chip${selectedPack === pack.id ? " active" : ""}`}
        aria-pressed={selectedPack === pack.id}
        title={pack.blurb}
        data-pack-kind="builtin"
        data-testid={`sticker-chip-${pack.id}`}
        onClick={() => setSelectedPack(pack.id)}
      >
        <span className="sticker-chip-cover" aria-hidden="true">
          {pack.cover}
        </span>
        {pack.name}
      </button>
    ));

  const renderCustomPackChips = () =>
    customPacksWithStickers.map(({ pack, stickers: packStickers }) => {
      const key = `pack:${pack.id}`;
      const coverUrl = customPackCoverUrl(pack);
      return (
        <button
          key={key}
          type="button"
          className={`sticker-chip${selectedPack === key ? " active" : ""}`}
          aria-pressed={selectedPack === key}
          title={`${pack.name} · ${packStickers.length} 个表情`}
          onClick={() => setSelectedPack(key)}
          data-testid={`sticker-chip-${pack.id}`}
        >
          <span
            className={`sticker-chip-cover${coverUrl ? " is-image" : ""}`}
            aria-hidden="true"
          >
            {coverUrl ? <img src={coverUrl} alt="" /> : "🧩"}
          </span>
          {pack.name}
          {packStickers.length > 0 && (
            <span className="sticker-chip-count">{packStickers.length}</span>
          )}
        </button>
      );
    });

  return (
    <div
      className="sticker-panel"
      ref={panelRef}
      role="dialog"
      aria-label="表情与表情包"
    >
      <div className="sticker-panel-head">
        <div className="sticker-tabs" role="tablist" aria-label="表情类型">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "emoji"}
            className={`sticker-tab${tab === "emoji" ? " active" : ""}`}
            onClick={() => setTab("emoji")}
          >
            <Icon name="smile" size={14} />
            表情
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "stickers"}
            className={`sticker-tab${tab === "stickers" ? " active" : ""}`}
            onClick={() => setTab("stickers")}
          >
            <Icon name="spark" size={14} />
            表情包
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "search"}
            className={`sticker-tab${tab === "search" ? " active" : ""}`}
            onClick={() => setTab("search")}
          >
            <Icon name="search" size={14} />
            搜索
          </button>
        </div>
        <button
          type="button"
          className="sticker-panel-manage"
          onClick={() => onOpenManager("home")}
          aria-label="管理表情包"
          title="管理我的表情"
          data-testid="sticker-manage"
        >
          <Icon name="sliders" size={15} />
        </button>
        <button
          type="button"
          className="sticker-panel-close"
          onClick={onClose}
          aria-label="关闭表情面板"
          title="关闭"
        >
          <Icon name="close" size={16} />
        </button>
      </div>

      <div className="sticker-panel-body">
        {tab === "emoji" ? (
          <>
            {sortMode ? (
              <div className="sticker-category-sort" data-testid="emoji-category-sort">
                <div className="sticker-category-sort-head">
                  <span>分类顺序（靠前的先显示）</span>
                  <button
                    type="button"
                    className="sticker-category-sort-done"
                    onClick={() => setSortMode(false)}
                  >
                    完成
                  </button>
                </div>
                {orderedCategories.map((category, index) => (
                  <div className="sticker-category-sort-row" key={category.id}>
                    <span className="sticker-category-sort-index">{index + 1}</span>
                    <span className="sticker-category-sort-name">{category.name}</span>
                    <span className="sticker-category-sort-actions">
                      <button
                        type="button"
                        aria-label={`${category.name} 前移`}
                        disabled={index === 0}
                        onClick={() => moveCategory(category.id, -1)}
                      >
                        ‹
                      </button>
                      <button
                        type="button"
                        aria-label={`${category.name} 后移`}
                        disabled={index === orderedCategories.length - 1}
                        onClick={() => moveCategory(category.id, 1)}
                      >
                        ›
                      </button>
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <div className="sticker-chips" aria-label="表情分类">
                {recentEmojis.length > 0 && (
                  <button
                    type="button"
                    className={`sticker-chip${emojiCategory === RECENT_CATEGORY ? " active" : ""}`}
                    aria-pressed={emojiCategory === RECENT_CATEGORY}
                    onClick={() => setEmojiCategory(RECENT_CATEGORY)}
                  >
                    <span className="sticker-chip-cover" aria-hidden="true">
                      🕘
                    </span>
                    最近
                  </button>
                )}
                {orderedCategories.map((category) => (
                  <button
                    key={category.id}
                    type="button"
                    className={`sticker-chip${emojiCategory === category.id ? " active" : ""}`}
                    aria-pressed={emojiCategory === category.id}
                    onClick={() => setEmojiCategory(category.id)}
                  >
                    {category.name}
                  </button>
                ))}
                <button
                  type="button"
                  className="sticker-chip sticker-chip-sort"
                  data-testid="emoji-category-sort-toggle"
                  title="调整分类顺序"
                  onClick={() => setSortMode(true)}
                >
                  ⇅ 排序
                </button>
              </div>
            )}

            <div className="sticker-section-head">
              <span className="sticker-panel-title">
                {emojiCategory === RECENT_CATEGORY ? "最近使用" : activeCategory?.name ?? "表情"}
              </span>
              <span className="sticker-panel-hint">
                {isInteractive
                  ? pickedEmojis.length > 0
                    ? `已选 ${pickedEmojis.length} 个`
                    : `${activeEmojis.length} 个表情 · 可多选`
                  : `${activeEmojis.length} 个表情`}
              </span>
            </div>

            {isInteractive && (
              <div className="sticker-emoji-toolbar" data-testid="interactive-toolbar">
                <button
                  type="button"
                  className="sticker-emoji-action"
                  onClick={() =>
                    setPickedEmojis(
                      pickedEmojis.length === activeEmojis.length ? [] : [...activeEmojis],
                    )
                  }
                >
                  {pickedEmojis.length === activeEmojis.length ? "取消全选" : "全选"}
                </button>
                {pickedEmojis.length > 0 && (
                  <>
                    <button
                      type="button"
                      className="sticker-emoji-action"
                      onClick={() => setPickedEmojis([])}
                    >
                      清空
                    </button>
                    <button
                      type="button"
                      className="sticker-emoji-send"
                      data-testid="send-picked-emojis"
                      onClick={sendPickedEmojis}
                    >
                      发送 {pickedEmojis.length} 个
                    </button>
                  </>
                )}
              </div>
            )}

            <div className="sticker-emoji-grid">
              {activeEmojis.map((emoji, index) => (
                <button
                  key={`${emoji}-${index}`}
                  type="button"
                  className={`sticker-emoji${
                    isInteractive && pickedEmojis.includes(emoji) ? " is-picked" : ""
                  }`}
                  title={emoji}
                  aria-label={
                    isInteractive
                      ? `${pickedEmojis.includes(emoji) ? "取消" : "选择"}互动表情 ${emoji}`
                      : `插入表情 ${emoji}`
                  }
                  aria-pressed={isInteractive ? pickedEmojis.includes(emoji) : undefined}
                  onClick={() =>
                    isInteractive ? togglePick(emoji) : insertEmoji(emoji)
                  }
                >
                  {emoji}
                </button>
              ))}
            </div>
          </>
        ) : tab === "search" ? (
          <>
            <form
              className="sticker-search-form"
              onSubmit={(event) => {
                event.preventDefault();
                void runSearch(searchQuery);
              }}
            >
              <Icon name="search" size={15} />
              <input
                value={searchQuery}
                maxLength={20}
                placeholder="搜热梗或表情，如：哭哭马 / 猫咪"
                aria-label="搜索网络表情"
                onChange={(event) => setSearchQuery(event.target.value)}
              />
              <button
                type="submit"
                className="sticker-search-submit"
                disabled={searchStatus === "loading" || !searchQuery.trim()}
              >
                搜索
              </button>
            </form>

            <div className="sticker-chips sticker-search-suggestions" aria-label="搜索建议">
              <button
                type="button"
                className="sticker-chip"
                onClick={() => void runSearch(HOT_LIBRARY_QUERY, false)}
              >
                <span className="sticker-chip-cover" aria-hidden="true">🔥</span>
                热梗
              </button>
              {(recentSearches.length > 0 ? recentSearches : SEARCH_HOT)
                .filter((item) => item !== "表情包" && item !== HOT_LIBRARY_QUERY)
                .slice(0, 9)
                .map((keyword) => (
                  <button
                    key={keyword}
                    type="button"
                    className="sticker-chip"
                    onClick={() => void runSearch(keyword)}
                  >
                    {keyword}
                  </button>
                ))}
            </div>

            <div className="sticker-section-head">
              <span className="sticker-panel-title">
                {searchStatus === "loading" && searchResults.length === 0
                  ? "正在搜索网络表情…"
                  : searchResults.length > 0
                    ? `网络表情 · ${searchQuery}`
                    : "网络表情"}
              </span>
              <span className="sticker-panel-hint">
                {searchStatus === "loading"
                  ? searchResults.length > 0
                    ? "正在补充网络结果…"
                    : "请稍候"
                  : searchResults.length > 0
                    ? `${searchResults.length} 个结果 · 点击直接发送`
                    : "点一下结果直接发给对方"}
              </span>
            </div>

            {/* 骨架只在「还在 loading 且没有任何结果」时出现；渐进增强时
                本地命中已经能点了，继续盖骨架反而让面板看起来更慢。 */}
            {searchStatus === "loading" && searchResults.length === 0 ? (
              <div className="sticker-search-grid" aria-hidden="true">
                {Array.from({ length: 9 }, (_, index) => (
                  <span className="sticker-search-skeleton" key={index} />
                ))}
              </div>
            ) : searchStatus === "error" ? (
              <div className="sticker-search-state">
                <Icon name="search" size={20} />
                <b>没有搜到网络表情</b>
                <span>{searchError}</span>
                <button
                  type="button"
                  className="sticker-search-retry"
                  onClick={() => void runSearch(searchQuery)}
                >
                  重试
                </button>
              </div>
            ) : searchResults.length === 0 ? (
              <div className="sticker-search-state">
                <Icon name="search" size={20} />
                <b>换个关键词试试</b>
                <span>比如「哭哭马」「丝瓜汤」「猫咪」</span>
              </div>
            ) : (
              <div className="sticker-search-grid">
                {searchResults.map((hit) => (
                  <button
                    key={hit.id}
                    type="button"
                    className="sticker-search-cell"
                    title={hit.title}
                    aria-label={`发送网络表情 ${hit.title}`}
                    onClick={() => void importAndSendSearchHit(hit)}
                    disabled={Boolean(importingSearchId)}
                  >
                    <img
                      src={hit.thumbUrl}
                      alt={hit.title}
                      loading="lazy"
                      referrerPolicy="no-referrer"
                    />
                    {hit.source === STICKER_LIBRARY_SOURCE && (
                      <span className="sticker-search-badge" aria-hidden="true">
                        热梗
                      </span>
                    )}
                    {importingSearchId === hit.id && (
                      <span className="sticker-search-busy" aria-hidden="true">
                        <i />
                      </span>
                    )}
                  </button>
                ))}
              </div>
            )}

            <p className="sticker-search-note">
              搜索结果里「热梗」标记的来自本地精选图库（人工筛选）；其余来自公开图片搜索。均仅用于演示，
              正式上线需接入有授权的表情服务与内容审核。
            </p>
          </>
        ) : (
          <>
            <div className="sticker-chips" aria-label="表情包">
              {settings.showRecent && resolvedRecent.length > 0 && (
                <button
                  type="button"
                  className={`sticker-chip${showRecent ? " active" : ""}`}
                  aria-pressed={showRecent}
                  onClick={() => setSelectedPack("recent")}
                >
                  <span className="sticker-chip-cover" aria-hidden="true">
                    🕘
                  </span>
                  最近
                </button>
              )}
              {settings.packsFirst ? (
                <>
                  {renderCustomPackChips()}
                  {renderBuiltinPackChips()}
                </>
              ) : (
                <>
                  {renderBuiltinPackChips()}
                  {renderCustomPackChips()}
                </>
              )}
              <button
                type="button"
                className={`sticker-chip${showMine ? " active" : ""}`}
                aria-pressed={showMine}
                onClick={() => setSelectedPack("mine")}
              >
                <Icon name="spark" size={11} />
                我的
                {singleStickers.length > 0 && (
                  <span className="sticker-chip-count">
                    {singleStickers.length}
                  </span>
                )}
              </button>
              <button
                type="button"
                className="sticker-chip sticker-chip-add"
                onClick={() => onOpenManager("create")}
                aria-label="添加自己的表情包"
                title="添加自己的表情包"
              >
                <Icon name="plus" size={12} />
                添加
              </button>
            </div>

            <div className="sticker-section-head">
              <span className="sticker-panel-title">{stickerSectionTitle}</span>
              <span className="sticker-panel-hint">{stickerSectionHint}</span>
            </div>

            {showMine ? (
              <>
                <div className="sticker-grid">
                  <button
                    type="button"
                    className="sticker-create"
                    onClick={onOpenStudio}
                    aria-label="打开表情工坊，创作一个新表情"
                    title="创作我的表情"
                  >
                    <Icon name="plus" size={18} />
                    <span>创作</span>
                  </button>
                  {singleStickers.map((sticker) => renderCustomCell(sticker))}
                </div>
                {singleStickers.length === 0 && (
                  <div className="sticker-mine-empty">
                    <span>还没有自己的单个表情</span>
                    <div className="sticker-mine-empty-actions">
                      <button type="button" onClick={onOpenStudio}>
                        创作一个
                      </button>
                      <button
                        type="button"
                        onClick={() => onOpenManager("create")}
                      >
                        添加表情包
                      </button>
                    </div>
                  </div>
                )}
              </>
            ) : showRecent ? (
              <div className="sticker-grid">
                {resolvedRecent.map((item) =>
                  item.kind === "builtin"
                    ? renderBuiltinCell(item.builtin, item.key)
                    : renderCustomCell(item.custom),
                )}
              </div>
            ) : activeCustomPack ? (
              <>
                <div className="sticker-grid">
                  {activeCustomPack.stickers.map((sticker) =>
                    renderCustomCell(sticker),
                  )}
                </div>
                {activeCustomPack.stickers.length === 0 && (
                  <div className="sticker-mine-empty">
                    <span>这个表情包还是空的</span>
                    <div className="sticker-mine-empty-actions">
                      <button
                        type="button"
                        onClick={() => onOpenManager("home")}
                      >
                        去添加表情
                      </button>
                    </div>
                  </div>
                )}
              </>
            ) : (
              <div className="sticker-grid">
                {(activePack?.stickers ?? []).map((sticker) => renderBuiltinCell(sticker))}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
