import { useState } from "react";
import type { AdminUserStats } from "../types.ts";
import { avatarTint } from "../avatarTint.ts";
import { formatRelative } from "../utils.ts";
import { Icon } from "./Icon";

type Props = {
  stats: AdminUserStats | null;
  loading: boolean;
  onRetry?: () => void;
};

function growthOf(current: number, previous: number): number | null {
  if (previous <= 0) return current > 0 ? 100 : null;
  return Math.round(((current - previous) / previous) * 100);
}

/**
 * 管理员「用户统计」的可视化面板：
 * KPI + 30 天加入趋势（SVG 面积图）+ 密码/验证码构成 + 最近加入。
 * 不引第三方图表库，避免把首屏包再撑大。
 */
export function AdminStats({ stats, loading, onRetry }: Props) {
  /** 「最近加入」分真人 / 测试员两栏，默认看真人。 */
  const [recentTab, setRecentTab] = useState<"real" | "tester">("real");
  if (loading && !stats) {
    return <p className="muted small">正在统计…</p>;
  }
  if (!stats) {
    return (
      <div className="moderation-empty">
        <Icon name="users" size={22} />
        <p>统计加载失败</p>
        <small>服务器可能正在重启，面板每 15 秒自动重试一次。</small>
        {onRetry ? (
          <button className="ghost-btn small" onClick={onRetry}>
            <Icon name="refresh" size={13} />
            立即重试
          </button>
        ) : null}
      </div>
    );
  }

  const weekGrowth = growthOf(stats.last7Days, stats.previous7Days);
  // 账号构成：真人 / 测试员（演示账号单独计数，不画进环里）。
  const registered = stats.totalUsers + stats.testerUsers;
  const realPercent = registered
    ? Math.round((stats.totalUsers / registered) * 100)
    : 0;
  const testerPercent = registered ? 100 - realPercent : 0;
  const recentList =
    recentTab === "real" ? stats.recent : stats.recentTesters;

  // SVG 折线/面积图：30 天，宽度固定 600 的 viewBox，外层自适应缩放。
  const chartWidth = 600;
  const chartHeight = 180;
  const padX = 12;
  const padTop = 14;
  const padBottom = 24;
  const maxCount = Math.max(1, ...stats.daily.map((day) => day.count));
  const stepX =
    stats.daily.length > 1
      ? (chartWidth - padX * 2) / (stats.daily.length - 1)
      : 0;
  const points = stats.daily.map((day, index) => {
    const x = padX + index * stepX;
    const y =
      chartHeight -
      padBottom -
      (day.count / maxCount) * (chartHeight - padTop - padBottom);
    return { x, y, day };
  });
  const linePath = points
    .map((point, index) => `${index === 0 ? "M" : "L"}${point.x.toFixed(1)},${point.y.toFixed(1)}`)
    .join(" ");
  const areaPath = points.length
    ? `${linePath} L${points.at(-1)!.x.toFixed(1)},${chartHeight - padBottom} L${points[0].x.toFixed(1)},${chartHeight - padBottom} Z`
    : "";
  const labelEvery = 5;

  return (
    <div className="admin-dash" data-testid="admin-stats">
      <div className="admin-dash-hero">
        <div className="admin-dash-hero-main">
          <span>累计加入</span>
          <b>{stats.totalUsers}</b>
          <small>
            另有 {stats.testerUsers} 个测试员、{stats.demoUsers} 个演示账号不计入
          </small>
        </div>
        <div className="admin-dash-hero-side">
          <div>
            <span>今天</span>
            <b className="positive">+{stats.today}</b>
            <small>昨天 {stats.yesterday}</small>
          </div>
          <div>
            <span>近 7 天</span>
            <b>{stats.last7Days}</b>
            <small
              className={
                weekGrowth === null
                  ? ""
                  : weekGrowth >= 0
                    ? "positive"
                    : "negative"
              }
            >
              {weekGrowth === null
                ? "上周没有新增"
                : `较上周 ${weekGrowth >= 0 ? "+" : ""}${weekGrowth}%`}
            </small>
          </div>
        </div>
      </div>

      <div className="admin-dash-kpis">
        <div>
          <span>近 30 天</span>
          <b>{stats.last30Days}</b>
        </div>
        <div>
          <span>当前在线</span>
          <b>{stats.onlineNow}</b>
        </div>
        <div>
          <span>活跃 7 天</span>
          <b>{stats.activeUsers7d}</b>
          <small>发过消息的人</small>
        </div>
        <div>
          <span>消息 7 天</span>
          <b>{stats.messages7d}</b>
        </div>
      </div>

      <div className="admin-dash-chart">
        <div className="admin-dash-chart-head">
          <span>近 30 天加入趋势</span>
          <span>
            {stats.peakDay
              ? `峰值 ${stats.peakDay.label} · ${stats.peakDay.count} 人`
              : "还没有新增"}
          </span>
        </div>
        <svg
          viewBox={`0 0 ${chartWidth} ${chartHeight}`}
          role="img"
          aria-label="近 30 天每天加入人数折线图"
          className="admin-dash-svg"
        >
          <defs>
            <linearGradient id="adminJoinFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--blue)" stopOpacity="0.28" />
              <stop offset="100%" stopColor="var(--blue)" stopOpacity="0.02" />
            </linearGradient>
          </defs>
          {[0, 0.5, 1].map((ratio) => {
            const y =
              padTop + ratio * (chartHeight - padTop - padBottom);
            return (
              <line
                key={ratio}
                x1={padX}
                x2={chartWidth - padX}
                y1={y}
                y2={y}
                className="admin-dash-grid"
              />
            );
          })}
          {areaPath ? (
            <path d={areaPath} fill="url(#adminJoinFill)" />
          ) : null}
          {linePath ? (
            <path
              d={linePath}
              fill="none"
              stroke="var(--blue)"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          ) : null}
          {points.map((point, index) =>
            point.day.count > 0 ? (
              <circle
                key={point.day.date}
                cx={point.x}
                cy={point.y}
                r="2.6"
                fill="var(--blue)"
              >
                <title>
                  {point.day.date} 加入 {point.day.count} 人
                </title>
              </circle>
            ) : null,
          )}
          {points.map((point, index) =>
            index % labelEvery === 0 || index === points.length - 1 ? (
              <text
                key={`label-${point.day.date}`}
                x={point.x}
                y={chartHeight - 6}
                textAnchor={index === 0 ? "start" : index === points.length - 1 ? "end" : "middle"}
                className="admin-dash-axis"
              >
                {point.day.label}
              </text>
            ) : null,
          )}
          <text
            x={padX}
            y={padTop + 4}
            className="admin-dash-axis admin-dash-axis-max"
          >
            {maxCount}
          </text>
        </svg>
      </div>

      <div className="admin-dash-split">
        <div className="admin-dash-compose">
          <div className="admin-dash-chart-head">
            <span>账号构成</span>
            <span>
              {stats.totalUsers} 真人 · {stats.testerUsers} 测试员
            </span>
          </div>
          <div className="admin-dash-compose-body">
            <div
              className="admin-dash-donut"
              style={{
                background: `conic-gradient(var(--blue) 0 ${realPercent}%, var(--orange) ${realPercent}% 100%)`,
              }}
              role="img"
              aria-label={`真人 ${realPercent}%，测试员 ${testerPercent}%`}
            >
              <div>
                <b>{realPercent}%</b>
                <span>真人</span>
              </div>
            </div>
            <ul className="admin-dash-legend">
              <li>
                <i style={{ background: "var(--blue)" }} />
                真人 <b>{stats.totalUsers}</b>
              </li>
              <li>
                <i style={{ background: "var(--orange)" }} />
                测试员 <b>{stats.testerUsers}</b>
              </li>
              <li>
                <i style={{ background: "var(--muted-2)" }} />
                演示账号 <b>{stats.demoUsers}</b>
              </li>
              <li>
                <i style={{ background: "var(--green, #34c759)" }} />
                管理员 <b>{stats.admins}</b>
              </li>
              <li>
                <i style={{ background: "var(--fill-2)" }} />
                群聊 <b>{stats.groups}</b>
              </li>
            </ul>
          </div>
          <p className="muted small admin-dash-compose-note">
            已设密码 {stats.withPassword} · 验证码登录 {stats.passwordless}；演示账号不进环图。
          </p>
        </div>
      </div>

      <div className="admin-dash-recent">
        <div className="admin-dash-chart-head">
          <span>最近加入</span>
          <span>
            在线 {stats.onlineNow} 人 ·{" "}
            {new Date(stats.generatedAt).toLocaleTimeString("zh-CN", {
              hour12: false,
            })}{" "}
            更新
          </span>
        </div>
        <div
          className="admin-dash-recent-tabs"
          role="tablist"
          aria-label="最近加入：真人 / 测试员"
        >
          <button
            type="button"
            role="tab"
            aria-selected={recentTab === "real"}
            className={recentTab === "real" ? "active" : ""}
            onClick={() => setRecentTab("real")}
          >
            真人 <b>{stats.totalUsers}</b>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={recentTab === "tester"}
            className={recentTab === "tester" ? "active" : ""}
            onClick={() => setRecentTab("tester")}
          >
            测试员 <b>{stats.testerUsers}</b>
          </button>
        </div>
        {recentList.length === 0 ? (
          <p className="muted small admin-dash-recent-empty">
            {recentTab === "real"
              ? "还没有真人用户加入。"
              : "还没有识别到测试员账号。"}
          </p>
        ) : (
          recentList.map((user) => (
            <div className="admin-dash-user" key={user.id}>
              <span
                className="admin-dash-avatar"
                data-tint={avatarTint(user.avatarColor)}
              >
                {user.name.slice(0, 1)}
              </span>
              <span className="admin-dash-name">
                {user.name}
                {user.isAdmin ? <i>管理员</i> : null}
                {user.tester ? <i className="tester">测试员</i> : null}
              </span>
              <span className="admin-dash-phone">{user.phone}</span>
              <span className="admin-dash-time">
                {formatRelative(user.createdAt)}
              </span>
              {user.online ? (
                <span className="admin-dash-online">在线</span>
              ) : null}
            </div>
          ))
        )}
      </div>

      <p className="admin-dash-note">
        按服务器本地时间的自然日统计；演示账号（{stats.demoUsers} 个）和测试员账号（
        {stats.testerUsers} 个）不参与加入/活跃统计。测试员按测试手机号段自动识别，
        可以在「用户管理」里改成真人。面板开着时每 15 秒自动刷新。
      </p>
    </div>
  );
}
