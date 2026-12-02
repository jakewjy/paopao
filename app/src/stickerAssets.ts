import { useEffect, useMemo, useState } from "react";
import { fetchStickerBlob } from "./api.ts";

/**
 * Auth-protected custom sticker images are fetched with the Bearer token and
 * cached as object URLs for the page lifetime. The picker, the manager and the
 * pack covers all share this cache so a sticker is downloaded only once.
 */
const stickerUrls = new Map<string, string>();
const stickerLoads = new Map<string, Promise<string>>();

export function getCachedStickerUrl(stickerId: string): string | null {
  return stickerUrls.get(stickerId) ?? null;
}

export function loadStickerUrl(stickerId: string): Promise<string> {
  const cached = stickerUrls.get(stickerId);
  if (cached) return Promise.resolve(cached);
  const pending = stickerLoads.get(stickerId);
  if (pending) return pending;
  const task = fetchStickerBlob(stickerId)
    .then((blob) => {
      const url = URL.createObjectURL(blob);
      stickerUrls.set(stickerId, url);
      return url;
    })
    .finally(() => {
      stickerLoads.delete(stickerId);
    });
  stickerLoads.set(stickerId, task);
  return task;
}

export function evictStickerUrl(stickerId: string): void {
  const url = stickerUrls.get(stickerId);
  if (url) {
    URL.revokeObjectURL(url);
    stickerUrls.delete(stickerId);
  }
  stickerLoads.delete(stickerId);
}

/**
 * Resolve URLs for a set of stickers with a small concurrency cap. Returns
 * failed ids so the UI can show "加载失败，点此重试" instead of a blank tile.
 */
export function useStickerUrls(
  stickers: Array<{ id: string }>,
  enabled = true,
): {
  urls: Record<string, string>;
  failed: string[];
  retry: (stickerId?: string) => void;
} {
  const [urls, setUrls] = useState<Record<string, string>>(() => {
    const initial: Record<string, string> = {};
    for (const sticker of stickers) {
      const cached = stickerUrls.get(sticker.id);
      if (cached) initial[sticker.id] = cached;
    }
    return initial;
  });
  const [failed, setFailed] = useState<string[]>([]);
  const [retryToken, setRetryToken] = useState(0);

  const idsKey = useMemo(
    () => stickers.map((sticker) => sticker.id).join("\n"),
    [stickers],
  );

  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    const ids = idsKey ? idsKey.split("\n") : [];
    const cached: Record<string, string> = {};
    const missing: string[] = [];
    for (const id of ids) {
      const url = stickerUrls.get(id);
      if (url) cached[id] = url;
      else if (!failed.includes(id)) missing.push(id);
    }
    if (Object.keys(cached).length > 0) {
      setUrls((previous) => {
        let changed = false;
        const next = { ...previous };
        for (const [id, url] of Object.entries(cached)) {
          if (next[id] !== url) {
            next[id] = url;
            changed = true;
          }
        }
        return changed ? next : previous;
      });
    }
    if (missing.length === 0) return;

    let cursor = 0;
    const worker = async () => {
      while (alive && cursor < missing.length) {
        const id = missing[cursor];
        cursor += 1;
        if (!id) continue;
        try {
          const url = await loadStickerUrl(id);
          if (!alive) return;
          setUrls((previous) =>
            previous[id] === url ? previous : { ...previous, [id]: url },
          );
        } catch {
          if (!alive) return;
          setFailed((previous) =>
            previous.includes(id) ? previous : [...previous, id],
          );
        }
      }
    };
    void Promise.all(
      Array.from({ length: Math.min(4, missing.length) }, () => worker()),
    );
    return () => {
      alive = false;
    };
    // `idsKey` covers content changes; failed is intentionally read as a
    // snapshot so a newly failed id does not restart the whole queue.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idsKey, enabled, retryToken]);

  const retry = (stickerId?: string) => {
    setFailed((previous) =>
      stickerId ? previous.filter((id) => id !== stickerId) : [],
    );
    setRetryToken((value) => value + 1);
  };

  return { urls, failed, retry };
}
