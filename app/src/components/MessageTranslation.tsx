/**
 * 消息翻译卡片：长按文字消息点「翻译」后显示在气泡下方。
 *
 * 状态全部来自 App 的 translateState，本组件只负责展示与本地收起；
 * 样式复用语音转文字（.voice-transcript / .voice-transcribe）的交互节奏，
 * 换成 .message-translation / .message-translate 类名。
 */
import { useEffect, useState } from "react";
import { Icon } from "./Icon";
import { translateTargetLabel } from "../../../shared/aiTranslate.ts";

export type MessageTranslationEntry = {
  status: "pending" | "done" | "error";
  text?: string;
  error?: string;
  from?: string;
  to?: string;
};

export type MessageTranslationState = Record<string, MessageTranslationEntry>;

export function MessageTranslation({
  entry,
  onTranslate,
}: {
  entry?: MessageTranslationEntry;
  /** 触发（或重新）翻译；结果由 App 写回 entry。 */
  onTranslate: () => void;
}) {
  const [collapsed, setCollapsed] = useState(false);
  const status = entry?.status;

  useEffect(() => {
    setCollapsed(false);
  }, [status]);

  // 翻译由「长按菜单 → 翻译」或「自动翻译」触发；没触发过时不渲染任何东西，
  // 不在每条文字消息下面常驻一个「翻译」按钮。
  if (!entry) {
    return null;
  }

  if (entry.status === "pending") {
    return (
      <button
        type="button"
        className="message-translate pending"
        data-testid="message-translate"
        aria-busy="true"
        disabled
      >
        <i className="voice-spinner" aria-hidden="true" />
        正在翻译…
      </button>
    );
  }

  if (entry.status === "error") {
    return (
      <div className="message-translation error" data-testid="message-translation-error">
        <div className="message-translation-error-main">
          <span>翻译失败</span>
          <button
            type="button"
            className="message-translate-retry"
            data-testid="message-translate-retry"
            onClick={onTranslate}
          >
            <Icon name="refresh" size={11} />
            重试
          </button>
        </div>
        {entry.error && (
          <span className="message-translation-error-detail" title={entry.error}>
            {entry.error}
          </span>
        )}
      </div>
    );
  }

  const text = (entry.text ?? "").trim();
  const fromLabel = translateTargetLabel(entry.from ?? "");
  const toLabel = translateTargetLabel(entry.to ?? "");
  const direction = fromLabel && toLabel ? ` · ${fromLabel} → ${toLabel}` : "";

  if (collapsed) {
    return (
      <button
        type="button"
        className="message-translate show"
        data-testid="message-translation-show"
        onClick={() => setCollapsed(false)}
      >
        显示译文
      </button>
    );
  }

  return (
    <div
      className="message-translation"
      data-testid="message-translation"
      aria-label="翻译结果"
    >
      <div className="message-translation-head">
        <span className="message-translation-label">译文{direction}</span>
        <span className="message-translation-tools">
          <button
            type="button"
            className="message-translate-retry"
            data-testid="message-retranslate"
            title="重新翻译"
            onClick={onTranslate}
          >
            <Icon name="refresh" size={11} />
            重新翻译
          </button>
          <button
            type="button"
            className="message-translation-collapse"
            onClick={() => setCollapsed(true)}
          >
            收起
          </button>
        </span>
      </div>
      {text ? (
        <p className="message-translation-text">{text}</p>
      ) : (
        <div className="message-translation-empty">
          <span>没有翻译出内容</span>
          <button
            type="button"
            className="message-translate-retry"
            data-testid="message-translate-retry"
            onClick={onTranslate}
          >
            <Icon name="refresh" size={11} />
            重试
          </button>
        </div>
      )}
    </div>
  );
}
