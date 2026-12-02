import { useCallback, useEffect, useRef, useState } from "react";
import * as api from "../../api.ts";
import type {
  MiniGameDefinition,
  MiniGameLeaderboard,
  MiniGameLeaderboardEntry,
  MiniGameLeaderboardScope,
} from "../../types.ts";
import { formatLeaderboardValue } from "../../../../shared/miniapps.ts";
import { Avatar } from "../Avatar.tsx";
import { Icon } from "../Icon.tsx";
import { Modal } from "../Modal.tsx";
import { MiniLevelBadge } from "./MiniLevelBadge.tsx";

function entryUser(entry: MiniGameLeaderboardEntry) {
  return {
    id: entry.userId,
    name: entry.name,
    avatarColor: entry.avatarColor,
    avatarUrl: entry.avatarUrl,
  };
}

function Row({
  entry,
  metric,
  compact,
}: {
  entry: MiniGameLeaderboardEntry;
  metric: MiniGameDefinition["leaderboard"]["metric"];
  compact?: boolean;
}) {
  return (
    <div
      className={`mini-rank-row${entry.me ? " me" : ""}${
        entry.rank <= 3 ? ` top top-${entry.rank}` : ""
      }`}
    >
      <span className={`mini-rank-no${entry.rank <= 3 ? " medal" : ""}`}>
        {entry.rank <= 3 ? ["🥇", "🥈", "🥉"][entry.rank - 1] : entry.rank}
      </span>
      <Avatar user={entryUser(entry)} size={compact ? 26 : 30} showMood={false} />
      <span className="mini-rank-name">
        {entry.name}
        {entry.me ? <em>我</em> : null}
        <MiniLevelBadge level={entry.level} />
      </span>
      <span className="mini-rank-value">
        {formatLeaderboardValue(metric, entry.value)}
        {metric === "wins" && !compact ? (
          <small>
            {entry.wins ?? 0}胜 {entry.draws ?? 0}平 {entry.losses ?? 0}负
          </small>
        ) : null}
      </span>
    </div>
  );
}

function Skeleton() {
  return (
    <div className="mini-rank-skeleton" aria-hidden="true">
      <span />
      <i />
      <b />
    </div>
  );
}

export function MiniLeaderboard({
  game,
  variant,
  meId,
  refreshKey,
  compact = false,
}: {
  game: MiniGameDefinition;
  variant: string;
  meId: string;
  refreshKey: number;
  compact?: boolean;
}) {
  const [board, setBoard] = useState<MiniGameLeaderboard | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [scope, setScope] = useState<MiniGameLeaderboardScope>("all");
  const requestRef = useRef(0);

  const load = useCallback(async () => {
    const token = ++requestRef.current;
    setLoading(true);
    setError(null);
    try {
      const next = await api.fetchMiniGameLeaderboard(
        game.id,
        game.online ? undefined : variant,
        20,
        scope,
      );
      if (requestRef.current !== token) return;
      setBoard(next);
    } catch (err) {
      if (requestRef.current !== token) return;
      setError(err instanceof Error ? err.message : "排行榜加载失败");
    } finally {
      if (requestRef.current === token) setLoading(false);
    }
  }, [game.id, game.online, scope, variant]);

  useEffect(() => {
    void load();
    return () => {
      requestRef.current += 1;
    };
  }, [load, refreshKey]);

  const variantLabel =
    game.variants.find((item) => item.id === variant)?.label ??
    game.variants[0].label;
  const entries = board?.entries ?? [];
  const shown = compact ? entries.slice(0, 3) : entries.slice(0, 6);
  const me = board?.me ?? null;
  const meInShown = shown.some((entry) => entry.userId === meId);

  return (
    <section className="mini-leaderboard" aria-label={`${game.name}排行榜`}>
      <header className="mini-leaderboard-head">
        <span className="mini-leaderboard-icon">
          <Icon name="trophy" size={16} />
        </span>
        <div>
          <b>{game.leaderboard.title}</b>
          <small>
            {scope === "friends" ? "仅好友 + 我" : "全部泡泡玩家"} ·{" "}
            {game.leaderboard.metric === "wins" ? "联机胜场" : variantLabel}
          </small>
        </div>
        {!compact ? (
          <div className="mini-rank-scope" role="tablist" aria-label="排行榜范围">
            <button
              role="tab"
              aria-selected={scope === "all"}
              className={scope === "all" ? "active" : ""}
              onClick={() => setScope("all")}
            >
              全站
            </button>
            <button
              role="tab"
              aria-selected={scope === "friends"}
              className={scope === "friends" ? "active" : ""}
              onClick={() => setScope("friends")}
            >
              好友
            </button>
          </div>
        ) : null}
        <button
          className="icon-btn soft mini-rank-refresh"
          onClick={() => void load()}
          aria-label="刷新排行榜"
          title="刷新排行榜"
          disabled={loading}
        >
          <Icon name="refresh" size={14} />
        </button>
      </header>

      {loading && !board ? (
        <div className="mini-rank-list">
          <Skeleton />
          <Skeleton />
          <Skeleton />
        </div>
      ) : error ? (
        <div className="mini-rank-empty">
          <p>{error}</p>
          <button className="ghost-btn small" onClick={() => void load()}>
            重试
          </button>
        </div>
      ) : shown.length === 0 ? (
        <div className="mini-rank-empty">
          <span className="mini-rank-empty-icon">
            <Icon name="trophy" size={20} />
          </span>
          <p>
            {scope === "friends"
              ? "好友里还没有人上榜，邀请朋友来一局吧。"
              : game.leaderboard.empty}
          </p>
        </div>
      ) : (
        <div className="mini-rank-list">
          {shown.map((entry) => (
            <Row key={entry.userId} entry={entry} metric={board?.metric ?? game.leaderboard.metric} compact={compact} />
          ))}
        </div>
      )}

      {!compact && me && !meInShown ? (
        <div className="mini-rank-mine">
          <span>我的排名</span>
          <b>第 {me.rank} 名</b>
          <span>{formatLeaderboardValue(board?.metric ?? "score", me.value)}</span>
        </div>
      ) : null}

      {!compact && entries.length > 0 ? (
        <button
          className="mini-rank-more"
          onClick={() => setExpanded(true)}
        >
          查看完整榜单
          <Icon name="chevronRight" size={13} />
        </button>
      ) : null}

      {compact ? null : (
        <Modal
          open={expanded}
          title={`${game.name} · ${game.leaderboard.title}`}
          subtitle={`${variantLabel} · 共 ${
            board?.entries.length ?? 0
          } 位玩家上榜`}
          onClose={() => setExpanded(false)}
          width="sm"
        >
          <div className="mini-rank-modal">
            {entries.length === 0 ? (
              <p className="mini-rank-empty-text">{game.leaderboard.empty}</p>
            ) : (
              entries.map((entry) => (
                <Row
                  key={entry.userId}
                  entry={entry}
                  metric={board?.metric ?? game.leaderboard.metric}
                />
              ))
            )}
            {me && !entries.some((entry) => entry.userId === meId) ? (
              <Row entry={me} metric={board?.metric ?? "score"} />
            ) : null}
          </div>
        </Modal>
      )}
    </section>
  );
}
