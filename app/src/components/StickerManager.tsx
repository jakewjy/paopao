import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
} from "react";
import {
  createSticker,
  createStickerPack,
  deleteSticker,
  deleteStickerPack,
  fetchStickerPacks,
  fetchStickerSettings,
  fetchStickers,
  reorderStickerPacks,
  updateSticker,
  updateStickerPack,
  updateStickerSettings,
} from "../api.ts";
import type {
  CustomSticker,
  CustomStickerPack,
  StickerSettings,
} from "../types.ts";
import {
  DEFAULT_STICKER_SETTINGS,
  STICKER_LIMITS,
} from "../../../shared/stickers.ts";
import { evictStickerUrl, useStickerUrls } from "../stickerAssets.ts";
import { useConfirm } from "../confirm";
import { prepareStickerFile } from "../stickerUpload.ts";
import { Icon } from "./Icon";
import { Modal } from "./Modal";

type Props = {
  open: boolean;
  initialView?: ManagerView;
  onClose: () => void;
  onNotice: (text: string) => void;
  /** Re-read stickers/packs/settings in ChatView after a change. */
  onChanged: () => void;
  /** Open the canvas sticker studio from the empty single-sticker state. */
  onOpenStudio?: () => void;
};

export type ManagerView = "home" | "create" | "pack" | "settings";

type DraftImage = {
  key: string;
  file: File;
  url: string;
};

type UploadProgress = {
  done: number;
  total: number;
} | null;

const MAX_NAME = STICKER_LIMITS.packNameMax;

function makeKey(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `draft-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function stickerNameFromFile(file: File, index: number): string {
  const stem = file.name
    .replace(/\.[^.]+$/, "")
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return (
    [...(stem || `表情 ${index + 1}`)]
      .slice(0, STICKER_LIMITS.nameMax)
      .join("") || `表情 ${index + 1}`
  );
}

function formatPackDate(timestamp: number): string {
  try {
    return new Date(timestamp).toLocaleDateString("zh-CN", {
      month: "numeric",
      day: "numeric",
    });
  } catch {
    return "";
  }
}

function revokeDrafts(items: DraftImage[]): void {
  for (const item of items) URL.revokeObjectURL(item.url);
}

function ToggleRow({
  title,
  description,
  checked,
  disabled,
  onChange,
  testId,
}: {
  title: string;
  description: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (value: boolean) => void;
  testId: string;
}) {
  return (
    <div className="sticker-setting-row">
      <div className="sticker-setting-copy">
        <b>{title}</b>
        <span>{description}</span>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={title}
        data-testid={testId}
        className={`sticker-switch${checked ? " is-on" : ""}`}
        disabled={disabled}
        onClick={() => onChange(!checked)}
      >
        <span aria-hidden="true" />
      </button>
    </div>
  );
}

export function StickerManager({
  open,
  initialView = "home",
  onClose,
  onNotice,
  onChanged,
  onOpenStudio,
}: Props) {
  // D-03：删除表情包 / 批量删除表情走应用内确认框。
  const confirm = useConfirm();
  const [stickers, setStickers] = useState<CustomSticker[]>([]);
  const [packs, setPacks] = useState<CustomStickerPack[]>([]);
  const [settings, setSettings] = useState<StickerSettings>(
    DEFAULT_STICKER_SETTINGS,
  );
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [view, setView] = useState<ManagerView>(initialView);
  const [activePackId, setActivePackId] = useState<string | null>(null);
  const [sorting, setSorting] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<UploadProgress>(null);
  const [renaming, setRenaming] = useState(false);
  const [renameValue, setRenameValue] = useState("");
  const [settingsBusy, setSettingsBusy] = useState(false);

  const [draftName, setDraftName] = useState("");
  const [draftImages, setDraftImages] = useState<DraftImage[]>([]);
  const [draftCoverKey, setDraftCoverKey] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);

  const draftInputRef = useRef<HTMLInputElement>(null);
  const addInputRef = useRef<HTMLInputElement>(null);
  const singleInputRef = useRef<HTMLInputElement>(null);
  const aliveRef = useRef(true);
  const draftImagesRef = useRef<DraftImage[]>([]);

  draftImagesRef.current = draftImages;

  const { urls, failed, retry } = useStickerUrls(stickers, open);

  const refresh = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const [nextStickers, nextPacks, nextSettings] = await Promise.all([
        fetchStickers(),
        fetchStickerPacks(),
        fetchStickerSettings(),
      ]);
      if (!aliveRef.current) return;
      setStickers(nextStickers);
      setPacks(nextPacks);
      setSettings(nextSettings);
      setLoadError("");
    } catch (error) {
      if (!aliveRef.current) return;
      const message =
        error instanceof Error ? error.message : "表情加载失败，请稍后再试";
      if (!silent) setLoadError(message);
      else onNotice(message);
    } finally {
      if (aliveRef.current) setLoading(false);
    }
  }, [onNotice]);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    setView(initialView);
    setActivePackId(null);
    setSorting(false);
    setSelectedIds([]);
    setRenaming(false);
    setBusy(false);
    setSettingsBusy(false);
    setUploadProgress(null);
    setDraftName("");
    setDraftCoverKey(null);
    revokeDrafts(draftImagesRef.current);
    setDraftImages([]);
    void refresh();
    // Only re-initialise when the modal is opened (or re-opened).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    return () => {
      revokeDrafts(draftImagesRef.current);
      draftImagesRef.current = [];
    };
  }, []);

  useEffect(() => {
    setSelectedIds([]);
    setRenaming(false);
  }, [view, activePackId]);

  const packsWithStickers = useMemo(
    () =>
      packs.map((pack) => ({
        pack,
        stickers: stickers.filter((sticker) => sticker.packId === pack.id),
      })),
    [packs, stickers],
  );
  const singleStickers = useMemo(
    () => stickers.filter((sticker) => !sticker.packId),
    [stickers],
  );
  const activePack =
    packsWithStickers.find(({ pack }) => pack.id === activePackId) ?? null;

  const coverUrlFor = (pack: CustomStickerPack): string | null => {
    const ids = new Set(
      stickers
        .filter((sticker) => sticker.packId === pack.id)
        .map((sticker) => sticker.id),
    );
    const coverId =
      pack.coverStickerId && ids.has(pack.coverStickerId)
        ? pack.coverStickerId
        : stickers.find((sticker) => sticker.packId === pack.id)?.id;
    return coverId ? urls[coverId] ?? null : null;
  };

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const selectedStickers = useMemo(
    () => stickers.filter((sticker) => selectedSet.has(sticker.id)),
    [stickers, selectedSet],
  );
  const toggleSelected = (sticker: CustomSticker) => {
    if (failed.includes(sticker.id) && !urls[sticker.id]) {
      retry(sticker.id);
      return;
    }
    setSelectedIds((previous) =>
      previous.includes(sticker.id)
        ? previous.filter((id) => id !== sticker.id)
        : [...previous, sticker.id],
    );
  };

  const requestClose = () => {
    if (busy) return;
    onClose();
  };

  const openHome = () => {
    setView("home");
    setActivePackId(null);
    setSorting(false);
    setSelectedIds([]);
  };

  const openSettings = () => {
    setView("settings");
    setSelectedIds([]);
  };

  const startCreate = () => {
    setView("create");
    setDraftName("");
    setDraftCoverKey(null);
    revokeDrafts(draftImagesRef.current);
    setDraftImages([]);
  };

  const openPack = (packId: string) => {
    if (sorting) return;
    setActivePackId(packId);
    setView("pack");
    setSelectedIds([]);
  };

  const addDraftFiles = (files: File[]) => {
    if (files.length === 0) return;
    const remaining = STICKER_LIMITS.uploadBatchMax - draftImages.length;
    if (remaining <= 0) {
      onNotice(`一次最多选择 ${STICKER_LIMITS.uploadBatchMax} 张图片`);
      return;
    }
    const accepted = files.slice(0, remaining);
    if (files.length > accepted.length) {
      onNotice(`一次最多添加 ${STICKER_LIMITS.uploadBatchMax} 张图片`);
    }
    const next = accepted.map((file) => ({
      key: makeKey(),
      file,
      url: URL.createObjectURL(file),
    }));
    setDraftImages((previous) => [...previous, ...next]);
    setDraftCoverKey((previous) => previous ?? next[0]?.key ?? null);
  };

  const removeDraftImage = (key: string) => {
    const target = draftImagesRef.current.find((item) => item.key === key);
    if (target) URL.revokeObjectURL(target.url);
    const next = draftImagesRef.current.filter((item) => item.key !== key);
    setDraftImages(next);
    if (draftCoverKey === key) setDraftCoverKey(next[0]?.key ?? null);
  };

  const pickDraftFiles = (event: ChangeEvent<HTMLInputElement>) => {
    addDraftFiles(Array.from(event.target.files ?? []));
    event.target.value = "";
  };

  const dropDraftFiles = (event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    setDragging(false);
    addDraftFiles(
      Array.from(event.dataTransfer.files ?? []).filter(
        (file) =>
          file.type.startsWith("image/") ||
          /\.(jpe?g|png|webp|gif|bmp|heic|heif|avif)$/i.test(file.name),
      ),
    );
  };

  const uploadFiles = async (
    files: File[],
    packId: string | null,
  ): Promise<{
    created: CustomSticker[];
    failed: number;
    results: Array<CustomSticker | null>;
  }> => {
    const created: CustomSticker[] = [];
    const results: Array<CustomSticker | null> = [];
    let failedCount = 0;
    try {
      for (let index = 0; index < files.length; index += 1) {
        const file = files[index]!;
        setUploadProgress({ done: index, total: files.length });
        try {
          const blob = await prepareStickerFile(file);
          const sticker = await createSticker(
            blob,
            stickerNameFromFile(file, index),
            packId,
          );
          created.push(sticker);
          results.push(sticker);
        } catch (error) {
          failedCount += 1;
          results.push(null);
          if (files.length === 1) {
            onNotice(
              error instanceof Error ? error.message : "这张图片添加失败",
            );
          }
        }
        setUploadProgress({ done: index + 1, total: files.length });
      }
    } finally {
      setUploadProgress(null);
    }
    if (created.length > 0) {
      setStickers((previous) => [
        ...created,
        ...previous.filter(
          (sticker) => !created.some((item) => item.id === sticker.id),
        ),
      ]);
    }
    return { created, failed: failedCount, results };
  };

  const createPackFromDraft = async () => {
    if (busy) return;
    const name = draftName.trim();
    if (!name) {
      onNotice("先给表情包起个名字");
      return;
    }
    if (draftImages.length === 0) {
      onNotice("至少添加一张表情图片");
      return;
    }
    if (stickers.length + draftImages.length > STICKER_LIMITS.maxCustom) {
      onNotice(
        `自定义表情总数最多 ${STICKER_LIMITS.maxCustom} 个，先删掉一些再添加`,
      );
      return;
    }
    const coverIndex = Math.max(
      0,
      draftImages.findIndex((item) => item.key === draftCoverKey),
    );
    setBusy(true);
    let pack: CustomStickerPack | null = null;
    try {
      pack = await createStickerPack([...name].slice(0, MAX_NAME).join(""));
      setPacks((previous) => [...previous, pack!]);
      const files = draftImages.map((item) => item.file);
      const { created, failed: failedCount, results } = await uploadFiles(
        files,
        pack.id,
      );
      const cover = results[coverIndex] ?? created[0];
      if (cover && cover.id !== created[0]?.id) {
        try {
          pack = await updateStickerPack(pack.id, {
            coverStickerId: cover.id,
          });
        } catch {
          // Cover is a cosmetic preference; the pack is still usable.
        }
      }
      if (!aliveRef.current) return;
      revokeDrafts(draftImagesRef.current);
      setDraftImages([]);
      setDraftCoverKey(null);
      setDraftName("");
      await refresh(true);
      if (!aliveRef.current) return;
      setActivePackId(pack.id);
      setView("pack");
      setSorting(false);
      onChanged();
      if (failedCount > 0) {
        onNotice(
          `表情包已创建，${failedCount} 张图片没有添加成功，可以稍后重试`,
        );
      } else {
        onNotice(`表情包「${pack.name}」已创建`);
      }
    } catch (error) {
      if (pack) {
        // The pack exists but the first upload chain failed unexpectedly.
        await refresh(true);
        setActivePackId(pack.id);
        setView("pack");
      }
      onNotice(
        error instanceof Error ? error.message : "表情包创建失败，请稍后再试",
      );
    } finally {
      if (aliveRef.current) setBusy(false);
    }
  };

  const addFilesToTarget = async (
    files: File[],
    packId: string | null,
  ) => {
    if (busy || files.length === 0) return;
    const currentCount = packId
      ? stickers.filter((sticker) => sticker.packId === packId).length
      : stickers.filter((sticker) => !sticker.packId).length;
    if (stickers.length + files.length > STICKER_LIMITS.maxCustom) {
      onNotice(
        `自定义表情总数最多 ${STICKER_LIMITS.maxCustom} 个，先删掉一些再添加`,
      );
      return;
    }
    if (packId && currentCount + files.length > STICKER_LIMITS.maxPackStickers) {
      onNotice(
        `每个表情包最多 ${STICKER_LIMITS.maxPackStickers} 个表情`,
      );
      return;
    }
    setBusy(true);
    try {
      const { created, failed: failedCount } = await uploadFiles(
        files,
        packId,
      );
      await refresh(true);
      onChanged();
      if (created.length > 0) {
        onNotice(
          failedCount > 0
            ? `已添加 ${created.length} 个表情，${failedCount} 张图片失败`
            : `已添加 ${created.length} 个表情`,
        );
      } else if (failedCount > 0) {
        onNotice("这些图片没有添加成功，请换几张再试");
      }
    } catch (error) {
      onNotice(
        error instanceof Error ? error.message : "表情添加失败，请稍后再试",
      );
    } finally {
      if (aliveRef.current) setBusy(false);
    }
  };

  const pickAddFiles = (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (!activePack) return;
    void addFilesToTarget(files, activePack.pack.id);
  };

  const pickSingleFiles = (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    void addFilesToTarget(files, null);
  };

  const deletePack = async () => {
    if (!activePack || busy) return;
    const { pack, stickers: packStickers } = activePack;
    if (
      !(await confirm({
        title: `删除表情包「${pack.name}」？`,
        description: `表情包里的 ${packStickers.length} 个表情会一起删除，已经发送的消息会显示为失效表情。`,
        confirmText: "删除",
        danger: true,
      }))
    ) {
      return;
    }
    setBusy(true);
    try {
      await deleteStickerPack(pack.id);
      for (const sticker of packStickers) evictStickerUrl(sticker.id);
      setStickers((previous) =>
        previous.filter((sticker) => sticker.packId !== pack.id),
      );
      setPacks((previous) => previous.filter((item) => item.id !== pack.id));
      onChanged();
      openHome();
      onNotice(`已删除表情包「${pack.name}」`);
    } catch (error) {
      onNotice(
        error instanceof Error ? error.message : "表情包删除失败，请稍后再试",
      );
    } finally {
      if (aliveRef.current) setBusy(false);
    }
  };

  const saveRename = async () => {
    if (!activePack || busy) return;
    const name = renameValue.trim();
    if (!name) {
      onNotice("表情包名称不能为空");
      return;
    }
    setBusy(true);
    try {
      const updated = await updateStickerPack(activePack.pack.id, {
        name: [...name].slice(0, MAX_NAME).join(""),
      });
      setPacks((previous) =>
        previous.map((pack) => (pack.id === updated.id ? updated : pack)),
      );
      setRenaming(false);
      onChanged();
      onNotice("表情包名称已更新");
    } catch (error) {
      onNotice(
        error instanceof Error ? error.message : "重命名失败，请稍后再试",
      );
    } finally {
      if (aliveRef.current) setBusy(false);
    }
  };

  const setCover = async () => {
    if (!activePack || selectedStickers.length !== 1 || busy) return;
    const sticker = selectedStickers[0]!;
    setBusy(true);
    try {
      const updated = await updateStickerPack(activePack.pack.id, {
        coverStickerId: sticker.id,
      });
      setPacks((previous) =>
        previous.map((pack) => (pack.id === updated.id ? updated : pack)),
      );
      setSelectedIds([]);
      onChanged();
      onNotice("已设为表情包封面");
    } catch (error) {
      onNotice(
        error instanceof Error ? error.message : "封面设置失败，请稍后再试",
      );
    } finally {
      if (aliveRef.current) setBusy(false);
    }
  };

  const moveSelectedToSingles = async () => {
    if (selectedStickers.length === 0 || busy) return;
    setBusy(true);
    try {
      const moved: CustomSticker[] = [];
      for (const sticker of selectedStickers) {
        moved.push(await updateSticker(sticker.id, { packId: null }));
      }
      const movedById = new Map(moved.map((sticker) => [sticker.id, sticker]));
      setStickers((previous) =>
        previous.map((sticker) => movedById.get(sticker.id) ?? sticker),
      );
      setSelectedIds([]);
      onChanged();
      onNotice(`已将 ${moved.length} 个表情移出表情包`);
    } catch (error) {
      onNotice(
        error instanceof Error ? error.message : "移出表情包失败，请稍后再试",
      );
      await refresh(true);
    } finally {
      if (aliveRef.current) setBusy(false);
    }
  };

  const moveSelectedToPack = async (packId: string) => {
    if (!packId || selectedStickers.length === 0 || busy) return;
    setBusy(true);
    try {
      const moved: CustomSticker[] = [];
      for (const sticker of selectedStickers) {
        moved.push(await updateSticker(sticker.id, { packId }));
      }
      const movedById = new Map(moved.map((sticker) => [sticker.id, sticker]));
      setStickers((previous) =>
        previous.map((sticker) => movedById.get(sticker.id) ?? sticker),
      );
      setSelectedIds([]);
      onChanged();
      const pack = packs.find((item) => item.id === packId);
      onNotice(
        `已将 ${moved.length} 个表情加入「${pack?.name ?? "表情包"}」`,
      );
    } catch (error) {
      onNotice(
        error instanceof Error ? error.message : "加入表情包失败，请稍后再试",
      );
      await refresh(true);
    } finally {
      if (aliveRef.current) setBusy(false);
    }
  };

  const deleteSelected = async () => {
    if (selectedStickers.length === 0 || busy) return;
    if (
      !(await confirm({
        title: `删除选中的 ${selectedStickers.length} 个表情？`,
        description: "已经发送的消息会显示为失效表情。",
        confirmText: "删除",
        danger: true,
      }))
    ) {
      return;
    }
    setBusy(true);
    let removed = 0;
    try {
      for (const sticker of selectedStickers) {
        await deleteSticker(sticker.id);
        evictStickerUrl(sticker.id);
        removed += 1;
      }
      const removedIds = new Set(selectedStickers.map((sticker) => sticker.id));
      setStickers((previous) =>
        previous.filter((sticker) => !removedIds.has(sticker.id)),
      );
      setSelectedIds([]);
      onChanged();
      onNotice(`已删除 ${removed} 个表情`);
    } catch (error) {
      onNotice(
        error instanceof Error
          ? `已删除 ${removed} 个表情，${error.message}`
          : "部分表情删除失败，请刷新后重试",
      );
      await refresh(true);
    } finally {
      if (aliveRef.current) setBusy(false);
    }
  };

  const movePack = async (packId: string, direction: -1 | 1) => {
    if (busy || sorting === false) return;
    const index = packs.findIndex((pack) => pack.id === packId);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= packs.length) return;
    const next = [...packs];
    const [moved] = next.splice(index, 1);
    if (!moved) return;
    next.splice(target, 0, moved);
    const previous = packs;
    setPacks(next);
    setBusy(true);
    try {
      const saved = await reorderStickerPacks(next.map((pack) => pack.id));
      setPacks(saved);
      onChanged();
    } catch (error) {
      setPacks(previous);
      onNotice(
        error instanceof Error ? error.message : "排序保存失败，请稍后再试",
      );
    } finally {
      if (aliveRef.current) setBusy(false);
    }
  };

  const changeSetting = async (
    key: keyof StickerSettings,
    value: boolean,
  ) => {
    if (settingsBusy) return;
    const previous = settings;
    setSettings({ ...settings, [key]: value });
    setSettingsBusy(true);
    try {
      const next = await updateStickerSettings({ [key]: value });
      setSettings(next);
      onChanged();
    } catch (error) {
      setSettings(previous);
      onNotice(
        error instanceof Error ? error.message : "设置保存失败，请稍后再试",
      );
    } finally {
      if (aliveRef.current) setSettingsBusy(false);
    }
  };

  const renderStickerCell = (sticker: CustomSticker, coverId?: string | null) => {
    const selected = selectedSet.has(sticker.id);
    const isFailed = failed.includes(sticker.id);
    const url = urls[sticker.id];
    return (
      <button
        key={sticker.id}
        type="button"
        className={`sticker-manager-cell${selected ? " is-selected" : ""}${
          isFailed && !url ? " is-failed" : ""
        }`}
        onClick={() => toggleSelected(sticker)}
        aria-pressed={selected}
        aria-label={
          isFailed && !url
            ? `重新加载表情 ${sticker.name}`
            : `选择表情 ${sticker.name}`
        }
        title={
          isFailed && !url ? "加载失败，点击重试" : sticker.name
        }
        disabled={busy}
      >
        {url ? (
          <img src={url} alt="" loading="lazy" />
        ) : isFailed ? (
          <span className="sticker-manager-cell-error">
            加载失败
            <small>点此重试</small>
          </span>
        ) : (
          <span className="sticker-manager-cell-loading" />
        )}
        <span className="sticker-manager-check" aria-hidden="true">
          <Icon name="check" size={12} />
        </span>
        {coverId === sticker.id && (
          <span className="sticker-manager-cover-badge">封面</span>
        )}
      </button>
    );
  };

  const renderSelectionBar = (mode: "pack" | "singles") => {
    if (selectedStickers.length === 0) return null;
    return (
      <div className="sticker-selection-bar" role="status">
        <span className="sticker-selection-count">
          已选 {selectedStickers.length} 个
        </span>
        <div className="sticker-selection-actions">
          {mode === "pack" ? (
            <>
              <button
                type="button"
                className="sticker-manager-textbtn"
                disabled={busy || selectedStickers.length !== 1}
                onClick={() => void setCover()}
              >
                设为封面
              </button>
              <button
                type="button"
                className="sticker-manager-textbtn"
                disabled={busy}
                onClick={() => void moveSelectedToSingles()}
              >
                移出表情包
              </button>
            </>
          ) : (
            <label className="sticker-move-select">
              <span>加入表情包</span>
              <select
                value=""
                disabled={busy || packs.length === 0}
                onChange={(event) => {
                  const packId = event.target.value;
                  event.target.value = "";
                  void moveSelectedToPack(packId);
                }}
                aria-label="把选中的表情加入表情包"
              >
                <option value="">
                  {packs.length === 0 ? "还没有表情包" : "选择表情包…"}
                </option>
                {packs.map((pack) => (
                  <option key={pack.id} value={pack.id}>
                    {pack.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <button
            type="button"
            className="sticker-manager-textbtn danger"
            disabled={busy}
            onClick={() => void deleteSelected()}
          >
            删除
          </button>
          <button
            type="button"
            className="sticker-manager-textbtn"
            disabled={busy}
            onClick={() => setSelectedIds([])}
          >
            取消
          </button>
        </div>
      </div>
    );
  };

  const renderHome = () => (
    <div className="sticker-manager-view" data-testid="sticker-manager-home">
      <div className="sticker-manager-toolbar">
        <div>
          <h3>我的表情包</h3>
          <p>自己导入的整套表情，会出现在聊天的表情包面板里。</p>
        </div>
        <div className="sticker-manager-toolbar-actions">
          <button
            type="button"
            className="sticker-manager-chipbtn"
            onClick={openSettings}
            aria-label="表情设置"
            data-testid="sticker-manager-settings-link"
          >
            <Icon name="sliders" size={13} />
            设置
          </button>
          {packs.length > 1 && (
            <button
              type="button"
              className={`sticker-manager-chipbtn${sorting ? " active" : ""}`}
              onClick={() => {
                setSorting((value) => !value);
                setSelectedIds([]);
              }}
            >
              {sorting ? "完成" : "排序"}
            </button>
          )}
          <button
            type="button"
            className="sticker-manager-primary"
            data-testid="sticker-pack-new"
            onClick={startCreate}
            disabled={busy}
          >
            <Icon name="plus" size={14} />
            新建
          </button>
        </div>
      </div>

      <div className="sticker-pack-grid">
        <button
          type="button"
          className="sticker-pack-card is-create"
          onClick={startCreate}
          disabled={busy}
        >
          <span className="sticker-pack-cover is-empty" aria-hidden="true">
            <Icon name="plus" size={22} />
          </span>
          <span className="sticker-pack-copy">
            <b>新建表情包</b>
            <small>从相册一次添加多张</small>
          </span>
        </button>

        {packsWithStickers.map(({ pack, stickers: packStickers }, index) => {
          const coverUrl = coverUrlFor(pack);
          return (
            <div
              className={`sticker-pack-card${sorting ? " is-sorting" : ""}`}
              key={pack.id}
              data-testid={`sticker-pack-${pack.id}`}
            >
              <button
                type="button"
                className="sticker-pack-open"
                onClick={() => openPack(pack.id)}
                disabled={sorting || busy}
                aria-label={`打开表情包 ${pack.name}`}
              >
                <span className="sticker-pack-cover">
                  {coverUrl ? (
                    <img src={coverUrl} alt="" loading="lazy" />
                  ) : (
                    <span className="sticker-pack-empty-art" aria-hidden="true">
                      🧩
                    </span>
                  )}
                  <span className="sticker-pack-count">
                    {packStickers.length}
                  </span>
                </span>
                <span className="sticker-pack-copy">
                  <b>{pack.name}</b>
                  <small>
                    {packStickers.length > 0
                      ? `${packStickers.length} 个表情`
                      : "还没有表情"}
                  </small>
                </span>
              </button>
              {sorting && (
                <div className="sticker-pack-sort">
                  <button
                    type="button"
                    aria-label={`把 ${pack.name} 往前移`}
                    disabled={busy || index === 0}
                    onClick={() => void movePack(pack.id, -1)}
                  >
                    <Icon name="back" size={14} />
                  </button>
                  <button
                    type="button"
                    aria-label={`把 ${pack.name} 往后移`}
                    disabled={busy || index === packsWithStickers.length - 1}
                    onClick={() => void movePack(pack.id, 1)}
                  >
                    <Icon name="chevronRight" size={14} />
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>
      {sorting && (
        <p className="sticker-manager-hint">
          用左右箭头调整顺序，聊天表情面板会按这个顺序显示。
        </p>
      )}

      <div className="sticker-manager-section-head">
        <div>
          <h3>单个表情</h3>
          <p>没归进表情包的表情。可以批量加入表情包或删除。</p>
        </div>
        <div className="sticker-manager-toolbar-actions">
          {onOpenStudio && (
            <button
              type="button"
              className="sticker-manager-chipbtn"
              onClick={onOpenStudio}
              disabled={busy}
            >
              <Icon name="spark" size={13} />
              工坊
            </button>
          )}
          <button
            type="button"
            className="sticker-manager-chipbtn"
            onClick={() => singleInputRef.current?.click()}
            disabled={busy}
          >
            <Icon name="plus" size={13} />
            添加图片
          </button>
        </div>
      </div>

      {renderSelectionBar("singles")}
      <div className="sticker-manager-grid">
        <button
          type="button"
          className="sticker-manager-add"
          onClick={() => singleInputRef.current?.click()}
          disabled={busy}
          aria-label="从相册添加单个表情"
        >
          <Icon name="plus" size={20} />
          <span>添加</span>
        </button>
        {singleStickers.map((sticker) => renderStickerCell(sticker))}
      </div>
      {singleStickers.length === 0 && (
        <p className="sticker-manager-hint">
          还没有单个表情。点「添加」从相册导入，或用「工坊」做一张。
        </p>
      )}

      <div className="sticker-manager-footnote">
        <b>{stickers.length}/{STICKER_LIMITS.maxCustom}</b> 个自定义表情 ·{' '}
        <b>{packs.length}/{STICKER_LIMITS.maxPacks}</b> 个表情包
      </div>

      <input
        ref={singleInputRef}
        type="file"
        accept="image/*"
        multiple
        hidden
        data-testid="sticker-single-input"
        onChange={pickSingleFiles}
      />
    </div>
  );

  const renderCreate = () => (
    <div className="sticker-manager-view" data-testid="sticker-manager-create">
      <button type="button" className="sticker-manager-back" onClick={openHome}>
        <Icon name="back" size={15} />
        全部表情
      </button>

      <div className="sticker-create-hero">
        <div className="sticker-create-hero-art" aria-hidden="true">
          {draftImages[0] ? (
            <img
              src={
                draftImages.find((item) => item.key === draftCoverKey)?.url ??
                draftImages[0].url
              }
              alt=""
            />
          ) : (
            <span>🧩</span>
          )}
        </div>
        <div>
          <h3>做一个自己的表情包</h3>
          <p>选一组图片，给它们起个名字；聊天时整套表情会一起出现。</p>
        </div>
      </div>

      <label className="sticker-field">
        <span>
          表情包名称
          <small>
            {draftName.length}/{MAX_NAME}
          </small>
        </span>
        <input
          value={draftName}
          maxLength={MAX_NAME}
          placeholder="例如：我的猫、今天也要加油"
          autoFocus
          onChange={(event) => setDraftName(event.target.value)}
          data-testid="sticker-pack-name"
        />
      </label>

      <div className="sticker-field">
        <span>
          表情图片
          <small>
            {draftImages.length}/{STICKER_LIMITS.uploadBatchMax}
          </small>
        </span>
        <input
          ref={draftInputRef}
          type="file"
          accept="image/*"
          multiple
          hidden
          data-testid="sticker-pack-files"
          onChange={pickDraftFiles}
        />
        <div
          className={`sticker-draft-grid${dragging ? " is-dragging" : ""}`}
          onDragOver={(event) => {
            event.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={dropDraftFiles}
        >
          {draftImages.map((item) => (
            <div
              className={`sticker-draft${
                draftCoverKey === item.key ? " is-cover" : ""
              }`}
              key={item.key}
            >
              <button
                type="button"
                className="sticker-draft-pick"
                onClick={() => setDraftCoverKey(item.key)}
                aria-label={`把 ${item.file.name} 设为表情包封面`}
                title="点一下设为封面"
              >
                <img src={item.url} alt="" />
                {draftCoverKey === item.key && (
                  <span className="sticker-draft-cover">封面</span>
                )}
              </button>
              <button
                type="button"
                className="sticker-draft-remove"
                onClick={() => removeDraftImage(item.key)}
                aria-label={`移除 ${item.file.name}`}
              >
                <Icon name="close" size={11} />
              </button>
            </div>
          ))}
          <button
            type="button"
            className="sticker-draft-add"
            onClick={() => draftInputRef.current?.click()}
            disabled={busy}
          >
            <Icon name="plus" size={20} />
            <span>{draftImages.length > 0 ? "继续添加" : "选择图片"}</span>
          </button>
        </div>
        <p className="sticker-field-hint">
          支持相册多选；图片会自动居中裁成 512 × 512 的静态 PNG。拖拽图片到这里也可以。
        </p>
      </div>

      <div className="sticker-manager-note">
        表情包创建后会出现在聊天输入框的「表情包」面板里。封面点一下就能换。
      </div>
    </div>
  );

  const renderPack = () => {
    if (!activePack) {
      return (
        <div className="sticker-manager-view">
          <div className="sticker-manager-empty">这个表情包不存在或已被删除。</div>
          <button type="button" className="sticker-manager-chipbtn" onClick={openHome}>
            返回全部表情
          </button>
        </div>
      );
    }
    const { pack, stickers: packStickers } = activePack;
    const coverId =
      pack.coverStickerId &&
      packStickers.some((sticker) => sticker.id === pack.coverStickerId)
        ? pack.coverStickerId
        : packStickers[0]?.id ?? null;
    const coverUrl = coverId ? urls[coverId] ?? null : null;
    return (
      <div className="sticker-manager-view" data-testid="sticker-manager-pack">
        <button type="button" className="sticker-manager-back" onClick={openHome}>
          <Icon name="back" size={15} />
          全部表情
        </button>

        <div className="sticker-pack-hero">
          <div className="sticker-pack-hero-cover">
            {coverUrl ? (
              <img src={coverUrl} alt={`${pack.name} 封面`} />
            ) : (
              <span aria-hidden="true">🧩</span>
            )}
          </div>
          <div className="sticker-pack-hero-copy">
            {renaming ? (
              <div className="sticker-rename-row">
                <input
                  value={renameValue}
                  maxLength={MAX_NAME}
                  autoFocus
                  aria-label="表情包新名称"
                  onChange={(event) => setRenameValue(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") void saveRename();
                    if (event.key === "Escape") setRenaming(false);
                  }}
                />
                <button
                  type="button"
                  className="sticker-manager-primary"
                  disabled={busy}
                  onClick={() => void saveRename()}
                >
                  保存
                </button>
                <button
                  type="button"
                  className="sticker-manager-textbtn"
                  disabled={busy}
                  onClick={() => setRenaming(false)}
                >
                  取消
                </button>
              </div>
            ) : (
              <>
                <h3>{pack.name}</h3>
                <p>
                  {packStickers.length} 个表情 · 创建于{' '}
                  {formatPackDate(pack.createdAt)}
                </p>
                <div className="sticker-pack-hero-actions">
                  <button
                    type="button"
                    className="sticker-manager-chipbtn"
                    onClick={() => {
                      setRenameValue(pack.name);
                      setRenaming(true);
                    }}
                    disabled={busy}
                  >
                    <Icon name="pencil" size={12} />
                    重命名
                  </button>
                  <button
                    type="button"
                    className="sticker-manager-chipbtn danger"
                    onClick={() => void deletePack()}
                    disabled={busy}
                  >
                    <Icon name="trash" size={12} />
                    删除表情包
                  </button>
                </div>
              </>
            )}
          </div>
        </div>

        <div className="sticker-manager-section-head">
          <div>
            <h3>表情</h3>
            <p>点选表情后，可以设封面、移出表情包或删除。</p>
          </div>
          <div className="sticker-manager-toolbar-actions">
            <button
              type="button"
              className="sticker-manager-primary"
              onClick={() => addInputRef.current?.click()}
              disabled={busy || packStickers.length >= STICKER_LIMITS.maxPackStickers}
            >
              <Icon name="plus" size={14} />
              添加表情
            </button>
          </div>
        </div>

        {renderSelectionBar("pack")}
        <div className="sticker-manager-grid">
          <button
            type="button"
            className="sticker-manager-add"
            onClick={() => addInputRef.current?.click()}
            disabled={busy || packStickers.length >= STICKER_LIMITS.maxPackStickers}
            aria-label="给这个表情包添加表情"
          >
            <Icon name="plus" size={20} />
            <span>添加</span>
          </button>
          {packStickers.map((sticker) => renderStickerCell(sticker, coverId))}
        </div>
        {packStickers.length === 0 && (
          <p className="sticker-manager-hint">
            这个表情包还是空的，点「添加」放几张图片进来。
          </p>
        )}

        <input
          ref={addInputRef}
          type="file"
          accept="image/*"
          multiple
          hidden
          data-testid="sticker-pack-add-input"
          onChange={pickAddFiles}
        />
      </div>
    );
  };

  const renderSettings = () => (
    <div className="sticker-manager-view" data-testid="sticker-manager-settings">
      <button type="button" className="sticker-manager-back" onClick={openHome}>
        <Icon name="back" size={15} />
        全部表情
      </button>

      <div className="sticker-manager-toolbar">
        <div>
          <h3>聊天面板偏好</h3>
          <p>参考微信的表情包设置，跟随账号同步到手机和桌面。</p>
        </div>
      </div>

      <div className="sticker-settings-card">
        <ToggleRow
          title="显示最近使用的表情"
          description="在表情面板顶部保留最近发送过的表情，最多 16 个。"
          checked={settings.showRecent}
          disabled={settingsBusy}
          onChange={(value) => void changeSetting("showRecent", value)}
          testId="sticker-setting-recent"
        />
        <ToggleRow
          title="发送后收起表情面板"
          description="关闭后可以连续点几个表情，面板会一直开着。"
          checked={settings.autoCloseAfterSend}
          disabled={settingsBusy}
          onChange={(value) => void changeSetting("autoCloseAfterSend", value)}
          testId="sticker-setting-autoclose"
        />
        <ToggleRow
          title="我的表情包排在前面"
          description="打开时自建表情包排在官方表情包之前。"
          checked={settings.packsFirst}
          disabled={settingsBusy}
          onChange={(value) => void changeSetting("packsFirst", value)}
          testId="sticker-setting-packs-first"
        />
      </div>

      <div className="sticker-settings-card">
        <div className="sticker-settings-title">
          <b>存储与整理</b>
          <span>表情包和单个表情共用 {STICKER_LIMITS.maxCustom} 个上限</span>
        </div>
        <div className="sticker-usage-row">
          <span>单个表情</span>
          <b>{singleStickers.length} 个</b>
        </div>
        <div className="sticker-usage-row">
          <span>表情包</span>
          <b>
            {packs.length}/{STICKER_LIMITS.maxPacks} 个
          </b>
        </div>
        <div className="sticker-usage-row">
          <span>自定义表情总数</span>
          <b>
            {stickers.length}/{STICKER_LIMITS.maxCustom} 个
          </b>
        </div>
        <div className="sticker-usage-meter" aria-hidden="true">
          <span
            style={{
              width: `${Math.min(
                100,
                (stickers.length / STICKER_LIMITS.maxCustom) * 100,
              )}%`,
            }}
          />
        </div>
        <div className="sticker-settings-card-actions">
          <button
            type="button"
            className="sticker-manager-chipbtn"
            onClick={openHome}
          >
            管理表情包
          </button>
          <button
            type="button"
            className="sticker-manager-chipbtn"
            onClick={startCreate}
          >
            <Icon name="plus" size={13} />
            新建表情包
          </button>
        </div>
      </div>

      <div className="sticker-manager-note">
        删除表情包会连同里面的表情一起删除；已经发送出去的消息会显示「表情已失效」。
        自定义表情都是本账号私有的，只有本人或收到过该表情的会话能查看。
      </div>
    </div>
  );

  const title =
    view === "create"
      ? "新建表情包"
      : view === "pack"
        ? activePack?.pack.name ?? "表情包"
        : view === "settings"
          ? "表情设置"
          : "我的表情";
  const subtitle =
    view === "create"
      ? "把喜欢的图片一次做成一套表情，聊天时整套发送"
      : view === "pack"
        ? "管理这套表情的内容、封面和名字"
        : view === "settings"
          ? "最近使用、发送后收起、表情包顺序"
          : `${stickers.length}/${STICKER_LIMITS.maxCustom} 个表情 · ${packs.length}/${STICKER_LIMITS.maxPacks} 个表情包`;

  return (
    <Modal
      open={open}
      title={title}
      subtitle={subtitle}
      width="lg"
      onClose={requestClose}
      footer={
        view === "create" ? (
          <div className="sticker-manager-footer">
            <span className="sticker-manager-footer-hint">
              {uploadProgress
                ? `正在添加 ${uploadProgress.done}/${uploadProgress.total}…`
                : `${draftImages.length} 张图片 · 创建后可继续编辑`}
            </span>
            <div className="sticker-manager-footer-actions">
              <button
                type="button"
                className="sticker-manager-chipbtn"
                onClick={openHome}
                disabled={busy}
              >
                取消
              </button>
              <button
                type="button"
                className="sticker-manager-primary"
                onClick={() => void createPackFromDraft()}
                disabled={busy || draftImages.length === 0}
                data-testid="sticker-pack-submit"
              >
                {busy ? "创建中…" : "创建表情包"}
              </button>
            </div>
          </div>
        ) : undefined
      }
    >
      <div className="sticker-manager" data-testid="sticker-manager">
        {loading ? (
          <div className="sticker-manager-loading">
            <span className="sticker-manager-spinner" aria-hidden="true" />
            正在整理你的表情…
          </div>
        ) : loadError ? (
          <div className="sticker-manager-empty">
            <p>{loadError}</p>
            <button
              type="button"
              className="sticker-manager-chipbtn"
              onClick={() => void refresh()}
            >
              重试
            </button>
          </div>
        ) : (
          <>
            {busy && uploadProgress && (
              <div className="sticker-manager-progress" role="status">
                <span
                  className="sticker-manager-progress-bar"
                  style={{
                    width: `${Math.round(
                      (uploadProgress.done / uploadProgress.total) * 100,
                    )}%`,
                  }}
                />
                <span>
                  正在添加 {uploadProgress.done}/{uploadProgress.total} 张图片…
                </span>
              </div>
            )}
            {view === "home"
              ? renderHome()
              : view === "create"
                ? renderCreate()
                : view === "pack"
                  ? renderPack()
                  : renderSettings()}
          </>
        )}
      </div>
    </Modal>
  );
}
