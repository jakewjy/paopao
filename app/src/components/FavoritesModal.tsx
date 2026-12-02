import { useCallback, useEffect, useRef, useState } from "react";
import * as api from "../api.ts";
import type { FavoriteMessage } from "../types.ts";
import { formatRelative } from "../utils.ts";
import { Icon } from "./Icon";
import { Modal } from "./Modal";

/**
 * 收藏夹（2026-11-13 三端 UX 十条 · D-08）。
 *
 * 背景：消息菜单里一直有「收藏」，点完只弹 toast；服务端 `/api/favorites`
 * 和 `api.fetchFavorites()` 其实都实现好了，但全站没有收藏入口——用户
 * 收藏完就再也找不到。这里把「收藏消息」做成可回看的列表：
 * 按收藏时间倒序、可搜索、可取消收藏、点一条跳到原消息。
 */

type Props = {
  open: boolean;
  onClose: () => void;
  /** 跳到原消息：由 App 负责切会话 + 定位高亮（focusMessageId 机制）。
   *  传整条收藏（含 message.seq），App 才能像搜索面板一样加载命中窗口。 */
  onOpenMessage: (item: FavoriteMessage) => void;
  onNotice?: (text: string) => void;
};

/** 非文本消息在列表里的简短占位，避免把 JSON 内容直接显示出来。 */
const TYPE_LABELS: Record<string, string> = {
  image: "[图片]",
  voice: "[语音]",
  file: "[文件]",
  sticker: "[表情]",
  gift: "[礼物]",
  call: "[通话]",
  chat_record: "[聊天记录]",
  poll: "[投票]",
  system: "[系统消息]",
};

function previewOf(item: FavoriteMessage): string {
  const message = item.message;
  if (message.recalledAt) return "（原消息已撤回）";
  if (message.type === "text") {
    return (message.content || "").replace(/\s+/g, " ").trim() || "（空消息）";
  }
  return TYPE_LABELS[message.type] || "[消息]";
}

export function FavoritesModal({ open, onClose, onOpenMessage, onNotice }: Props) {
  const [items, setItems] = useState<FavoriteMessage[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const searchRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setError(null);
    let cancelled = false;
    setItems(null);
    api
      .fetchFavorites()
      .then((list) => {
        if (!cancelled) setItems(list);
      })
      .catch((caught: unknown) => {
        if (cancelled) return;
        setError(caught instanceof Error ? caught.message : "收藏加载失败");
        setItems([]);
      });
    return () => {
      cancelled = true;
    };
  }, [open, reloadKey]);

  const remove = useCallback(
    async (item: FavoriteMessage) => {
      const id = item.message.id;
      setBusyId(id);
      try {
        const result = await api.toggleFavorite(id);
        if (!result.favorited) {
          setItems((previous) =>
            (previous ?? []).filter((entry) => entry.message.id !== id),
          );
          onNotice?.("已取消收藏");
        }
      } catch (caught: unknown) {
        onNotice?.(caught instanceof Error ? caught.message : "取消收藏失败");
      } finally {
        setBusyId(null);
      }
    },
    [onNotice],
  );

  const keyword = query.trim().toLowerCase();
  const filtered = (items ?? []).filter((item) => {
    if (!keyword) return true;
    const haystack = [
      item.conversationTitle,
      item.message.content,
      previewOf(item),
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    return haystack.includes(keyword);
  });

  const total = items?.length ?? 0;

  return (
    <Modal
      open={open}
      title="收藏"
      subtitle={
        items === null
          ? "加载中…"
          : total === 0
            ? "收藏的消息会出现在这里，随时回来找"
            : `共 ${total} 条 · 按收藏时间倒序`
      }
      onClose={onClose}
      width="md"
    >
      <div className="favorites" data-testid="favorites-modal">
        <div className="favorites-search">
          <Icon name="search" size={15} />
          <input
            ref={searchRef}
            type="search"
            value={query}
            placeholder="搜索收藏的消息、会话或发送者"
            aria-label="搜索收藏"
            data-testid="favorites-search"
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>

        {error ? (
          <div className="favorites-state" role="alert">
            <p>{error}</p>
            <button
              type="button"
              className="ghost-btn"
              onClick={() => setReloadKey((key) => key + 1)}
            >
              重新加载
            </button>
          </div>
        ) : items === null ? (
          <div className="favorites-state" role="status">
            <p>正在加载收藏…</p>
          </div>
        ) : filtered.length === 0 ? (
          <div className="favorites-state" role="status">
            <span className="favorites-state-icon" aria-hidden="true">
              <Icon name="star" size={22} />
            </span>
            <p>{total === 0 ? "还没有收藏消息" : "没有找到匹配的收藏"}</p>
            <small>
              {total === 0
                ? "在消息菜单里点「收藏」，之后就能在这里找回。"
                : "换个关键词试试，比如好友昵称或会话名。"}
            </small>
          </div>
        ) : (
          <ul className="favorites-list">
            {filtered.map((item) => (
              <li key={`${item.conversationId}:${item.message.id}`}>
                <div className="favorite-item" data-testid="favorite-item">
                  <button
                    type="button"
                    className="favorite-open"
                    onClick={() => {
                      onClose();
                      onOpenMessage(item);
                    }}
                    aria-label={`跳到收藏的消息：${previewOf(item)}`}
                  >
                    <span className="favorite-meta">
                      <b>{item.conversationTitle || "会话"}</b>
                      <span className="favorite-time">
                        {formatRelative(item.savedAt)}
                      </span>
                    </span>
                    <span className="favorite-preview">{previewOf(item)}</span>
                  </button>
                  <button
                    type="button"
                    className="favorite-remove"
                    aria-label="取消收藏"
                    title="取消收藏"
                    disabled={busyId === item.message.id}
                    onClick={() => void remove(item)}
                  >
                    <Icon name="trash" size={15} />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Modal>
  );
}
