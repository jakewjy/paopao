import {
  AI_ASSISTANT_NAME,
  AI_USER_COMMANDS,
  AI_USER_WELCOME_LINES,
  type AiUserCommand,
} from "../../../shared/aiUser.ts";
import { AiAvatar } from "./AiAvatar";
import { Icon } from "./Icon";

type Props = {
  /** 点命令 chip：只把示例填进输入框，不发送。 */
  onPickCommand: (command: AiUserCommand) => void;
  /** 今日额度已用完：chip 只读，避免用户以为还能点来发消息。 */
  disabled?: boolean;
  /** 是否已经接入自己的 API（决定底部引导按钮的文案）。 */
  apiConfigured?: boolean;
  /** 打开「接入自己的 API」弹窗；不传时不渲染底部入口。 */
  onOpenApi?: () => void;
};

/**
 * AI 会话的空状态：欢迎卡 + 命令 chip 网格。
 *
 * 文案 / 命令清单全部来自 shared/aiUser.ts，和侧栏、服务端识别保持同一份契约：
 * 用户点 chip 只会把 example 填进输入框（比如 `/搜索 ` 带一个空格等用户补关键词），
 * 不会自动发送，避免误消耗额度。
 */
export function AiUserIntro({
  onPickCommand,
  disabled = false,
  apiConfigured = false,
  onOpenApi,
}: Props) {
  return (
    <section
      className="ai-user-intro"
      data-testid="ai-user-intro"
      aria-label={`${AI_ASSISTANT_NAME}使用说明`}
    >
      <header className="ai-user-intro-head">
        <AiAvatar size={44} />
        <div className="ai-user-intro-title">
          <strong>{AI_ASSISTANT_NAME}</strong>
          <small>可以陪你聊天，也能帮你查自己的消息</small>
        </div>
      </header>

      <div className="ai-user-welcome">
        {AI_USER_WELCOME_LINES.map((line) => (
          <p key={line}>{line}</p>
        ))}
      </div>

      <div className="ai-user-commands" role="group" aria-label="常用查询命令">
        {AI_USER_COMMANDS.map((command) => (
          <button
            key={command.id}
            type="button"
            className={`ai-user-command${command.needsArg ? " needs-arg" : ""}`}
            data-testid={`ai-user-command-${command.id}`}
            title={`${command.example} · ${command.hint}`}
            disabled={disabled}
            onClick={() => onPickCommand(command)}
          >
            <span className="ai-user-command-label">
              <Icon name="spark" size={11} />
              {command.label}
            </span>
            <span className="ai-user-command-hint">{command.hint}</span>
          </button>
        ))}
      </div>

      <p className="ai-user-intro-foot">
        点命令只会填进输入框，确认后再发送；查询和聊天共用每天的聊天额度。
      </p>

      {onOpenApi && (
        <button
          type="button"
          className={`ai-user-intro-api${apiConfigured ? " configured" : ""}`}
          data-testid="ai-user-intro-api"
          onClick={onOpenApi}
        >
          <Icon name="link" size={12} />
          {apiConfigured
            ? "管理我接入的 API"
            : "接入自己的 API，额度翻倍"}
        </button>
      )}
    </section>
  );
}
