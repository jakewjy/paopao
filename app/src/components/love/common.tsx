import type { ReactNode } from "react";
import { Icon, type IconName } from "../Icon";

/**
 * 恋爱空间共用的小组件：卡片 / 骨架屏 / 错误重试 / 空状态。
 *
 * 只做排版，不碰数据；颜色全部走 theme.css 的语义 token（含强调色由页面根节点
 * 写入的 --love-accent 系），所以浅色 / 深色 / 毛玻璃主题都不用另写一份。
 */

type CardProps = {
  /** 卡片标题；没有标题也能当纯容器用。 */
  title?: string;
  hint?: string;
  icon?: IconName;
  /** 标题右侧的附加操作（例如「去聊天」小按钮）。 */
  toolbar?: ReactNode;
  className?: string;
  testId?: string;
  children: ReactNode;
};

/** 恋爱空间的统一卡片：和关系面板的 .panel-card 同一套视觉语言。 */
export function LoveCard({
  title,
  hint,
  icon,
  toolbar,
  className,
  testId,
  children,
}: CardProps) {
  return (
    <section
      className={`love-card${className ? ` ${className}` : ""}`}
      data-testid={testId}
    >
      {title ? (
        <div className="love-card-head">
          {icon ? (
            <span className="love-card-icon" aria-hidden="true">
              <Icon name={icon} size={16} />
            </span>
          ) : null}
          <div className="love-card-title">
            <b>{title}</b>
            {hint ? <small>{hint}</small> : null}
          </div>
          {toolbar ? <div className="love-card-toolbar">{toolbar}</div> : null}
        </div>
      ) : null}
      {children}
    </section>
  );
}

/** 一个数字 + 说明，报告 / 打卡 / 横幅共用同一种排版。 */
export function LoveStat({
  value,
  unit,
  label,
  testId,
}: {
  value: ReactNode;
  unit?: string;
  label: string;
  testId?: string;
}) {
  return (
    <div className="love-stat" data-testid={testId}>
      <span className="love-stat-value">
        {value}
        {unit ? <em>{unit}</em> : null}
      </span>
      <span className="love-stat-label">{label}</span>
    </div>
  );
}

/** 首屏 / 切 tab 时的骨架屏。行数由调用方按内容高度挑。 */
export function LoveSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div className="love-skeleton" aria-hidden="true">
      {Array.from({ length: rows }, (_, index) => (
        <div className="love-skeleton-card" key={index}>
          <span className="love-skeleton-line short" />
          <span className="love-skeleton-line" />
          <span className="love-skeleton-line medium" />
        </div>
      ))}
    </div>
  );
}

/** 接口失败：一句话说明 + 重试。绝不因为接口 404 / 断网把整页白屏。 */
export function LoveError({
  title = "恋爱空间暂时打不开",
  message,
  onRetry,
  testId = "love-error",
}: {
  title?: string;
  message: string;
  onRetry: () => void;
  testId?: string;
}) {
  return (
    <div className="love-state love-error" data-testid={testId}>
      <span className="love-state-icon">
        <Icon name="heart" size={26} />
      </span>
      <b>{title}</b>
      <p>{message}</p>
      <button className="ghost-btn" type="button" onClick={onRetry}>
        <Icon name="refresh" size={15} />
        重试
      </button>
    </div>
  );
}

/** 空状态：图标 + 标题 + 说明 + 可选的一个动作按钮。 */
export function LoveEmpty({
  icon,
  title,
  body,
  action,
  testId,
}: {
  icon: IconName;
  title: string;
  body: string;
  action?: ReactNode;
  testId?: string;
}) {
  return (
    <div className="love-state love-empty" data-testid={testId}>
      <span className="love-state-icon">
        <Icon name={icon} size={26} />
      </span>
      <b>{title}</b>
      <p>{body}</p>
      {action}
    </div>
  );
}
