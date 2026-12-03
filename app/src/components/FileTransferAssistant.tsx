import { useState, type CSSProperties } from "react";
import {
  ALL_FILE_FORMATS_LABEL,
  ASSISTANT_FILE_SIZE_NOTE,
  EXECUTABLE_FILE_WARNING,
  FILE_FORMAT_GROUPS,
  FILE_TRANSFER_ASSISTANT_BIO,
  FILE_TRANSFER_ASSISTANT_NAME,
  LARGE_FILE_UPLOAD_NOTE,
  MAX_FILES_PER_PICK,
  UNLIMITED_FILE_SIZE_LABEL,
} from "../../../shared/fileTransfer.ts";
import { Icon } from "./Icon";

type AssistantAvatarProps = {
  /** 圆角方形边长；侧栏 48、窄条/聊天头部 42、说明卡 46。 */
  size?: number;
  className?: string;
};

/**
 * 文件传输助手专属头像：低饱和奶白青圆角方块 + 上传托盘图标。
 *
 * 和真人头像（圆形、可点开大图预览）刻意区分开：这是「给自己的会话」，
 * 没有在线状态也没有头像大图，所以不套 Avatar、不带绿点、不可点击。
 * 配色/描边/内高光全部由 assistant.css 提供（浅色 + 三套深色上下文）。
 */
export function AssistantAvatar({ size = 42, className }: AssistantAvatarProps) {
  const style: CSSProperties = {
    width: size,
    height: size,
  };
  return (
    <span
      className={`assistant-avatar${className ? ` ${className}` : ""}`}
      style={style}
      aria-hidden="true"
    >
      <Icon name="uploadTray" size={Math.round(size * 0.52)} />
    </span>
  );
}

/**
 * 聊天里的「上传说明卡」：把限制一次性写清楚。
 * 文件传输助手不设单文件上限（只受服务器磁盘剩余空间限制）；9 个 / 格式分组 /
 * 分片说明 / 不支持的可执行格式等文案全部来自 shared/fileTransfer.ts，客户端拦截、
 * 服务端校验和这张卡用同一份常量，避免三处文案漂移。
 *
 * 视觉上是一张安静的欢迎卡：标题 → 限制 → 格式文本 → 脚注，不再把 70 个格式
 * 画成一屏描边小方块。
 */
export function FileTransferInfoCard() {
  const [showDetails, setShowDetails] = useState(false);
  return (
    <section
      className="file-transfer-card"
      data-testid="file-transfer-info"
      aria-label={`${FILE_TRANSFER_ASSISTANT_NAME}使用说明`}
    >
      <header className="ft-head">
        <AssistantAvatar size={46} />
        <div className="ft-head-text">
          <strong>{FILE_TRANSFER_ASSISTANT_NAME}</strong>
          <p>把文件拖到这里，或选择文件</p>
        </div>
      </header>

      <div className={`ft-details${showDetails ? " open" : ""}`}>
      <div className="ft-limits">
        <div className="ft-limit" data-testid="file-transfer-limit-size">
          <Icon name="file" size={15} />
          <span>
            单个文件 <b>{UNLIMITED_FILE_SIZE_LABEL}</b>
            <span className="ft-limit-sub">
              （{ASSISTANT_FILE_SIZE_NOTE}）
            </span>
          </span>
        </div>
        <div className="ft-limit" data-testid="file-transfer-limit-count">
          <Icon name="plus" size={15} />
          <span>
            一次最多选择 <b>{MAX_FILES_PER_PICK}</b> 个文件
          </span>
        </div>
        {/* 大文件分片说明：数字来自共享常量，别处不要再写一遍。 */}
        <div className="ft-note" data-testid="file-transfer-large-note">
          <Icon name="refresh" size={15} />
          <span>{LARGE_FILE_UPLOAD_NOTE}</span>
        </div>
      </div>

      <div className="ft-formats" data-testid="file-transfer-formats">
        {FILE_FORMAT_GROUPS.map((group) => (
          <div className="ft-row" key={group.label}>
            <span className="ft-label">{group.label}</span>
            {/* 纯文本行：格式之间只用「 · 」连接，不再给每个格式描边。 */}
            <span className="ft-items">{group.items.join(" · ")}</span>
          </div>
        ))}
      </div>
      </div>

      {/* 手机端输入条的附件按钮被隐藏（≤520px 为了让输入框有宽度），
          这里给文件传输助手一个显式入口：直接触发聊天输入条的 file input。 */}
      <button
        type="button"
        className="primary-btn ft-pick-file"
        data-testid="file-transfer-pick"
        onClick={() => {
          document
            .querySelector<HTMLInputElement>('input[type="file"][data-testid="file-input"]')
            ?.click();
        }}
      >
        <Icon name="paperclip" size={15} />
        选择文件发给自己
      </button>

      <footer className="ft-foot">
        <p className="ft-blocked" data-testid="file-transfer-formats-all">
          <Icon name="shield" size={12} />
          <span>{ALL_FILE_FORMATS_LABEL}</span>
        </p>
        <p className="ft-warn" data-testid="file-transfer-exec-warning">
          <Icon name="alert" size={12} />
          <span>{EXECUTABLE_FILE_WARNING}</span>
        </p>
        <p className="ft-privacy">
          <Icon name="lock" size={12} />
          <span>
            文件只在这个会话里，其它账号看不到；在别的设备登录同一账号即可下载
          </span>
        </p>
      </footer>

      <button
        type="button"
        className="ft-toggle"
        aria-expanded={showDetails}
        onClick={() => setShowDetails((value) => !value)}
      >
        {showDetails ? "收起说明" : "支持格式与限制"}
      </button>
    </section>
  );
}
