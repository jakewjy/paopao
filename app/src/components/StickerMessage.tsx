import { useEffect, useState } from "react";
import { fetchStickerBlob } from "../api.ts";
import { findBuiltInSticker } from "../../../shared/stickers.ts";
import type { Message, StickerRef } from "../types.ts";
import { StickerArt } from "./StickerArt";
import { Icon } from "./Icon";

/**
 * Sticker messages only store a reference, never the image itself.
 * Built-ins are redrawn from the shared catalog; custom stickers are fetched
 * with the auth token and cached as object URLs for the lifetime of the page.
 */
export function parseStickerContent(message: Message): StickerRef | null {
  if (message.type !== "sticker") return null;
  try {
    const parsed = JSON.parse(message.content) as {
      kind?: unknown;
      stickerId?: unknown;
    };
    if (parsed?.kind !== "builtin" && parsed?.kind !== "custom") return null;
    if (typeof parsed.stickerId !== "string" || !parsed.stickerId) return null;
    return { kind: parsed.kind, stickerId: parsed.stickerId };
  } catch {
    return null;
  }
}

const CUSTOM_URLS = new Map<string, string>();
const CUSTOM_LOADS = new Map<string, Promise<string>>();

function loadCustomSticker(stickerId: string): Promise<string> {
  const cached = CUSTOM_URLS.get(stickerId);
  if (cached) return Promise.resolve(cached);
  const pending = CUSTOM_LOADS.get(stickerId);
  if (pending) return pending;
  const task = fetchStickerBlob(stickerId)
    .then((blob) => {
      const url = URL.createObjectURL(blob);
      CUSTOM_URLS.set(stickerId, url);
      return url;
    })
    .finally(() => {
      CUSTOM_LOADS.delete(stickerId);
    });
  CUSTOM_LOADS.set(stickerId, task);
  return task;
}

/** Lets the picker reuse an already downloaded custom sticker image. */
export function getCachedStickerUrl(stickerId: string): string | null {
  return CUSTOM_URLS.get(stickerId) ?? null;
}

export function warmStickerCache(stickerId: string, url: string): void {
  if (!CUSTOM_URLS.has(stickerId)) CUSTOM_URLS.set(stickerId, url);
}

function StickerFallback({ size, text }: { size: number; text: string }) {
  return (
    <div className="sticker-fallback" style={{ width: size, height: size }}>
      <Icon name="smile" size={26} />
      <span>{text}</span>
    </div>
  );
}

function CustomSticker({
  stickerId,
  size,
  onOpen,
}: {
  stickerId: string;
  size: number;
  onOpen?: (url: string, mime?: string, origin?: DOMRect) => void;
}) {
  const [url, setUrl] = useState<string | null>(
    () => CUSTOM_URLS.get(stickerId) ?? null,
  );
  const [error, setError] = useState(false);

  useEffect(() => {
    if (url) return;
    let alive = true;
    setError(false);
    loadCustomSticker(stickerId)
      .then((next) => {
        if (alive) setUrl(next);
      })
      .catch(() => {
        if (alive) setError(true);
      });
    return () => {
      alive = false;
    };
  }, [stickerId, url]);

  if (error) return <StickerFallback size={size} text="表情已失效" />;
  if (!url) {
    return (
      <div className="sticker-pending" style={{ width: size, height: size }}>
        <i />
      </div>
    );
  }
  return (
    <button
      type="button"
      className="sticker-image"
      style={{ width: size, height: size }}
      onClick={(event) =>
        onOpen?.(url, "image/png", event.currentTarget.getBoundingClientRect())
      }
      aria-label="查看表情"
    >
      <img src={url} alt="自定义表情" width={size} height={size} />
    </button>
  );
}

export function StickerMessage({
  content,
  size = 132,
  onOpen,
}: {
  content: StickerRef;
  size?: number;
  onOpen?: (url: string, mime?: string, origin?: DOMRect) => void;
}) {
  if (content.kind === "builtin") {
    const sticker = findBuiltInSticker(content.stickerId);
    if (!sticker) return <StickerFallback size={size} text="表情已失效" />;
    return <StickerArt sticker={sticker} size={size} className="chat-sticker" />;
  }
  return <CustomSticker stickerId={content.stickerId} size={size} onOpen={onOpen} />;
}
