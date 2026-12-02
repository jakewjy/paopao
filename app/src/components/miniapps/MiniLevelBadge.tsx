/** 玩家等级 / 搭档等级的小徽章，首页、好友榜和联机大厅共用。 */
export function MiniLevelBadge({
  level,
  kind = "player",
  title,
  showTitle = false,
}: {
  level: number;
  kind?: "player" | "partner";
  /** 悬浮说明，例如「竞技达人 · 还需 120 经验升级」。 */
  title?: string;
  showTitle?: boolean;
}) {
  return (
    <span
      className={`mini-level-badge ${kind}`}
      title={title}
      aria-label={title}
    >
      <b>Lv.{level}</b>
      {showTitle && title ? <em>{title.split(" · ")[0]}</em> : null}
    </span>
  );
}
