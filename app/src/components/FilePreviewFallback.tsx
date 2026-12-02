import type { ReactNode } from "react";
import { Icon } from "./Icon";

/** 文件预览的统一降级卡片：说不支持的原因，同时给出下载入口。 */
export function PreviewFallback({
  badge,
  category,
  title,
  description,
  testId,
  onDownload,
  extra,
}: {
  badge: string;
  category: string;
  title: string;
  description: string;
  testId?: string;
  onDownload?: () => void;
  extra?: ReactNode;
}) {
  return (
    <div className="file-preview-fallback" data-testid={testId}>
      <span className={`file-badge ${category}`} aria-hidden="true">
        {badge}
      </span>
      <h3>{title}</h3>
      <p>{description}</p>
      <div className="file-preview-fallback-actions">
        {onDownload && (
          <button
            type="button"
            className="file-preview-cta"
            data-testid="file-preview-fallback-download"
            onClick={onDownload}
          >
            <Icon name="download" size={15} />
            下载文件
          </button>
        )}
        {extra}
      </div>
    </div>
  );
}
