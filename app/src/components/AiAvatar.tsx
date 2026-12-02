import type { CSSProperties } from "react";
import {
  AI_ASSISTANT_AVATAR_COLOR,
  AI_ASSISTANT_NAME,
} from "../../../shared/aiUser.ts";

type Props = {
  /** 圆角方形边长；侧栏 48、窄条 / 聊天头部 42 / 28、消息气泡 30。 */
  size?: number;
  className?: string;
  /** 主色；默认取共享契约里的 AI 头像色（#6C5CE7）。 */
  color?: string;
};

/**
 * 「泡泡 AI 助手」专属头像：紫色渐变圆角方块 + ✦ 星形。
 *
 * 和真人头像（圆形、带在线绿点、可点开大图）刻意区分开：这是系统账号，
 * 没有在线状态也没有个人资料页。渐变底 / 星形 / 描边 / 深色适配都由
 * aiUser.css 提供，组件只负责尺寸和颜色变量。
 */
export function AiAvatar({ size = 42, className, color }: Props) {
  const style = {
    width: size,
    height: size,
    fontSize: Math.max(10, Math.round(size * 0.46)),
    "--ai-user-avatar-color": color ?? AI_ASSISTANT_AVATAR_COLOR,
  } as CSSProperties;
  return (
    <span
      className={`ai-user-avatar${className ? ` ${className}` : ""}`}
      style={style}
      aria-hidden="true"
      title={AI_ASSISTANT_NAME}
    >
      <span className="ai-user-avatar-star">✦</span>
    </span>
  );
}
