import { useState } from "react";
import {
  MUSIC_SOURCE_LABEL,
  qqOfficialPlayerUrl,
} from "../../../shared/music.ts";
import type { MomentMusic } from "../types.ts";
import { AlbumArt } from "./AlbumArt";
import { Icon } from "./Icon";
import { Modal } from "./Modal";

function formatClock(ms?: number): string {
  if (!ms || !Number.isFinite(ms) || ms <= 0) return "";
  // 和浏览器 <audio> 的总时长一样向下取整，避免卡片显示 0:20、播放器显示 0:19。
  const total = Math.floor(ms / 1000);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

function sourceLabel(music: MomentMusic): string {
  return MUSIC_SOURCE_LABEL[music.source];
}

/**
 * 听歌面板：
 * - 有 previewUrl（演示音源 / B2B 授权音源）才给站内 `<audio>`；
 * - 没有就只给「去官方平台听」的按钮，绝不给盗链。
 */
function MusicPlayerSheet({
  music,
  open,
  onClose,
}: {
  music: MomentMusic;
  open: boolean;
  onClose: () => void;
}) {
  const label = sourceLabel(music);
  const duration = formatClock(music.durationMs);
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="音乐卡片"
      subtitle={music.previewUrl ? "演示音源 · 仅用于体验播放器" : "正版歌曲请到官方平台收听"}
      width="sm"
      footer={
        music.externalUrl ? (
          <a
            className="primary-btn music-open-link"
            href={music.externalUrl}
            target="_blank"
            rel="noopener noreferrer"
          >
            <Icon name="link" size={15} />
            在 {label} 听完整版
          </a>
        ) : (
          <button className="primary-btn" onClick={onClose}>
            知道了
          </button>
        )
      }
    >
      <div className="music-player" data-testid="music-player">
        <AlbumArt music={music} className="xl" />
        <div className="music-player-meta">
          <h3>{music.title}</h3>
          <p>
            {music.artist}
            {music.album ? ` · ${music.album}` : ""}
          </p>
          <small>
            {label}
            {duration ? ` · ${duration}` : ""}
          </small>
          {music.coverUrl && music.coverCredit ? (
            <span className="music-cover-credit">封面：{music.coverCredit}</span>
          ) : music.coverImageUrl ? (
            <span className="music-cover-credit">封面：QQ音乐（演示占位，未获授权）</span>
          ) : null}
        </div>

        {music.previewUrl ? (
          <div className="music-player-audio">
            {/* 演示音源由泡泡自己合成，公开接口，不需要 token。 */}
            <audio
              controls
              autoPlay
              preload="metadata"
              src={music.previewUrl}
              data-testid="music-player-audio"
            />
            <p className="music-player-note">
              这段是泡泡程序合成的演示音源，不是真实歌曲；完整正版请到 {label} 收听。
            </p>
          </div>
        ) : music.qqSongId ? (
          <div className="music-official-player">
            {/* 官方外链播放器：封面、播放、进度条都由 QQ音乐 自己渲染，泡泡不复制封面图。 */}
            <iframe
              title="QQ音乐官方播放器"
              src={qqOfficialPlayerUrl(music.qqSongId)}
              width="100%"
              height="96"
              frameBorder="0"
              loading="lazy"
              allow="autoplay"
              referrerPolicy="no-referrer-when-downgrade"
              data-testid="music-official-player"
            />
            <p className="music-player-note">
              播放器由 QQ音乐 提供，封面和播放都来自平台官方；泡泡不复制封面图片，
              版权归原权利人。
            </p>
          </div>
        ) : (
          <p className="music-player-note">
            受版权限制，泡泡不提供完整歌曲的站内播放。点下面的按钮去 {label} 收听正版。
          </p>
        )}
      </div>
    </Modal>
  );
}

/** 信息流里的音乐卡片：点击打开听歌面板。 */
export function MomentMusicCard({ music }: { music: MomentMusic }) {
  const [open, setOpen] = useState(false);
  const label = sourceLabel(music);
  const duration = formatClock(music.durationMs);
  return (
    <>
      <button
        type="button"
        className="moment-music"
        onClick={() => setOpen(true)}
        aria-label={`打开音乐卡片：${music.title} - ${music.artist}`}
        data-testid="moment-music"
      >
        <AlbumArt music={music} />
        <span className="moment-music-body">
          <b className="moment-music-title">{music.title}</b>
          <span className="moment-music-artist">
            {music.artist}
            {music.album ? ` · ${music.album}` : ""}
          </span>
          <small className="moment-music-source">
            {label}
            {duration ? ` · ${duration}` : ""}
          </small>
        </span>
        <span className="moment-music-play" aria-hidden="true">
          <Icon name="play" size={16} />
        </span>
      </button>
      <MusicPlayerSheet
        music={music}
        open={open}
        onClose={() => setOpen(false)}
      />
    </>
  );
}
