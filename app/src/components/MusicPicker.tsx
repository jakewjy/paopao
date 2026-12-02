import { useEffect, useRef, useState } from "react";
import { MUSIC_SOURCE_LABEL, type MusicSource } from "../../../shared/music.ts";
import { searchMusicSongs } from "../api.ts";
import type { MusicSong } from "../types.ts";
import { Icon } from "./Icon";
import { Modal } from "./Modal";
import { AlbumArt } from "./AlbumArt";

type Props = {
  open: boolean;
  onPick: (song: MusicSong) => void;
  onClose: () => void;
};

/**
 * 发朋友圈时选歌：搜索 + 推荐列表。
 * 曲库里只有歌名/歌手等元数据；站内能播的只有演示音源，其余跳官方平台。
 */
export function MusicPicker({ open, onPick, onClose }: Props) {
  const [query, setQuery] = useState("");
  const [songs, setSongs] = useState<MusicSong[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<"all" | MusicSource>("all");
  const requestRef = useRef(0);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setSongs([]);
    setError(null);
    setFilter("all");
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const id = requestRef.current + 1;
    requestRef.current = id;
    setLoading(true);
    // 输入时防抖；空查询立即拉推荐列表。
    const timer = window.setTimeout(
      () => {
        searchMusicSongs(query)
          .then((list) => {
            if (requestRef.current !== id) return;
            setSongs(list);
            setError(null);
          })
          .catch((err) => {
            if (requestRef.current !== id) return;
            setSongs([]);
            setError(err instanceof Error ? err.message : "曲库加载失败");
          })
          .finally(() => {
            if (requestRef.current === id) setLoading(false);
          });
      },
      query.trim() ? 280 : 0,
    );
    return () => window.clearTimeout(timer);
  }, [open, query]);

  const visibleSongs =
    filter === "all" ? songs : songs.filter((song) => song.source === filter);
  const filters: Array<{ key: "all" | MusicSource; label: string }> = [
    { key: "all", label: "全部" },
    { key: "qq", label: MUSIC_SOURCE_LABEL.qq },
    { key: "netease", label: MUSIC_SOURCE_LABEL.netease },
    { key: "demo", label: MUSIC_SOURCE_LABEL.demo },
  ];

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="选一首歌"
      subtitle="选好后会生成一张音乐卡片 · 正版歌曲跳官方平台收听"
      width="md"
    >
      <div className="music-picker" data-testid="music-picker">
        <label className="music-search">
          <Icon name="search" size={16} />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value.slice(0, 30))}
            placeholder="搜歌名、歌手或专辑"
            autoFocus
            aria-label="搜索歌曲"
            data-testid="music-search-input"
          />
          {query ? (
            <button
              type="button"
              className="icon-btn"
              onClick={() => setQuery("")}
              aria-label="清空搜索"
            >
              <Icon name="close" size={14} />
            </button>
          ) : null}
        </label>

        <div className="music-filters" role="group" aria-label="按平台筛选">
          {filters.map((item) => (
            <button
              key={item.key}
              type="button"
              className={`music-filter${filter === item.key ? " active" : ""}`}
              aria-pressed={filter === item.key}
              onClick={() => setFilter(item.key)}
              data-testid={`music-filter-${item.key}`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="music-pick-head">
          <span>
            {query.trim() ? "搜索结果" : "推荐"}
            <em className="music-pick-count">共 {visibleSongs.length} 首</em>
          </span>
          {loading ? <i className="music-pick-loading" aria-label="加载中" /> : null}
        </div>

        <div className="music-pick-list" role="listbox" aria-label="歌曲列表">
          {visibleSongs.map((song) => (
            <button
              type="button"
              key={song.id}
              className="music-pick-row"
              role="option"
              aria-selected="false"
              onClick={() => onPick(song)}
              data-testid="music-pick-row"
            >
              <AlbumArt music={song} className="sm" />
              <span className="music-pick-body">
                <b>{song.title}</b>
                <span>
                  {song.artist}
                  {song.album ? ` · ${song.album}` : ""}
                </span>
              </span>
              <span className="music-pick-source">
                {MUSIC_SOURCE_LABEL[song.source]}
              </span>
              <span className="music-pick-add" aria-hidden="true">
                <Icon name="plus" size={15} />
              </span>
            </button>
          ))}

          {!visibleSongs.length && !loading && (
            <div className="music-pick-empty">
              <Icon name="music" size={20} />
              <p>
                {error ??
                  (query.trim()
                    ? "没有搜到这首歌"
                    : songs.length
                      ? "这个平台下暂时没有歌"
                      : "曲库是空的")}
              </p>
              <small>试试搜「晴天」「周杰伦」「孤勇者」或者「演示」。</small>
            </div>
          )}
          {!visibleSongs.length && loading && (
            <div className="music-pick-empty">
              <i className="music-pick-loading" />
              <p>正在翻曲库…</p>
            </div>
          )}
        </div>

        <p className="music-pick-note">
          <Icon name="lock" size={12} />
          曲库只提供歌名、歌手等元数据；站内能播放的是「Paopao 演示」音源，
          正式歌曲会跳转到 QQ 音乐 / 网易云音乐的官方页面。
        </p>
      </div>
    </Modal>
  );
}
