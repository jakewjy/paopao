import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from "react";
import type { AvatarUser } from "../types.ts";
import { avatarTint } from "../avatarTint.ts";
import { POKE_DOUBLE_TAP_MS } from "../../../shared/pokes.ts";
import { MoodTag, useActiveMood } from "./MoodChip";
import { useAvatarPreview } from "./AvatarPreview";

/** 被双击的头像抖动时长，和 poke.css 里的动画时长保持一致。 */
const POKE_SHAKE_MS = 420;

type Props = {
  user: AvatarUser;
  size?: number;
  online?: boolean;
  ring?: boolean;
  /**
   * 是否在头像下方显示心情。默认只给 38px 以上的头像显示，
   * 聊天气泡旁 30px 的小头像不显示，避免每条消息都挂一个标签。
   */
  showMood?: boolean;
  /**
   * 点一下查看大头像。聊天头部、消息气泡、朋友圈等「看一眼对方是谁」的
   * 位置打开；设置页里自己的头像、列表勾选等场景保持原来的行为。
   */
  viewable?: boolean;
  /**
   * 是否把头像放进 Tab 序列，默认只给 38px 以上的头像（聊天头部、资料卡、
   * 附近的人、朋友圈作者）。消息气泡旁 30px 的小头像只响应点击，
   * 否则一个长会话会多出几百个 Tab 停靠点。
   */
  focusable?: boolean;
  /**
   * 双击头像（拍一拍）：只在单聊里双击好友头像时由 ChatView 传入。
   *
   * 传入后单击会先等 `POKE_DOUBLE_TAP_MS`（450ms）确认没有第二击再打开预览；
   * 450ms 内第二击 → 取消预览、头像抖一下并回调。不传时行为和以前完全一致
   * （点击立即打开预览，不额外延迟、不加任何属性）。
   */
  onDoubleTap?: () => void;
};

export function Avatar({
  user,
  size = 44,
  online = false,
  ring = false,
  showMood,
  viewable = false,
  focusable,
  onDoubleTap,
}: Props) {
  const [failed, setFailed] = useState(false);
  /** 刚被双击：头像临时加 `avatar-poked` 抖一次，约 420ms 后移除。 */
  const [poked, setPoked] = useState(false);
  /** 单击后等待第二击的定时器（可拍头像才有）。 */
  const pendingPreview = useRef<number | null>(null);
  /** 抖动 class 的移除定时器。 */
  const shakeTimer = useRef<number | null>(null);
  const withMood = showMood ?? size >= 38;
  const mood = useActiveMood(withMood ? user.mood : null);
  const openAvatarPreview = useAvatarPreview();
  const canView = viewable && Boolean(openAvatarPreview);
  const tabbable = canView && (focusable ?? size >= 38);
  const pokeable = Boolean(onDoubleTap);

  useEffect(() => {
    setFailed(false);
  }, [user.avatarUrl]);

  // 组件卸载时清理延迟预览 / 抖动定时器，避免对已卸载组件 setState。
  useEffect(() => {
    return () => {
      if (pendingPreview.current !== null) {
        window.clearTimeout(pendingPreview.current);
        pendingPreview.current = null;
      }
      if (shakeTimer.current !== null) {
        window.clearTimeout(shakeTimer.current);
        shakeTimer.current = null;
      }
    };
  }, []);

  // 切换会话时头像对象会换人：丢掉上一个用户的延迟预览请求。
  useEffect(() => {
    return () => {
      if (pendingPreview.current !== null) {
        window.clearTimeout(pendingPreview.current);
        pendingPreview.current = null;
      }
    };
  }, [user.id]);

  const showImage = Boolean(user.avatarUrl) && !failed;

  /** 打开大图预览（原来的单击行为）。 */
  const openPreview = (source: HTMLElement | null) => {
    if (!canView || !openAvatarPreview) return;
    openAvatarPreview(user, { online, source });
  };

  const activate = (
    event:
      | ReactMouseEvent<HTMLSpanElement>
      | ReactKeyboardEvent<HTMLSpanElement>,
  ) => {
    if (!canView || !openAvatarPreview) return;
    event.preventDefault();
    event.stopPropagation();
    openPreview(event.currentTarget);
  };

  /**
   * 可拍头像的点击：
   * - 第一击只先记住触发元素、停 450ms；没有第二击就照常打开预览；
   * - 第二击落在 450ms 内 → 取消预览、抖一下、回调 onDoubleTap（只算一次）；
   * - preventDefault / stopPropagation 立即执行，避免冒泡到会话行 / 消息菜单。
   */
  const handlePokeClick = (event: ReactMouseEvent<HTMLSpanElement>) => {
    event.preventDefault();
    event.stopPropagation();
    if (pendingPreview.current !== null) {
      window.clearTimeout(pendingPreview.current);
      pendingPreview.current = null;
      if (shakeTimer.current !== null) window.clearTimeout(shakeTimer.current);
      setPoked(true);
      shakeTimer.current = window.setTimeout(() => {
        shakeTimer.current = null;
        setPoked(false);
      }, POKE_SHAKE_MS);
      onDoubleTap?.();
      return;
    }
    // synthetic event 的 currentTarget 在异步回调里会失效，先存下来。
    const source = event.currentTarget;
    pendingPreview.current = window.setTimeout(() => {
      pendingPreview.current = null;
      openPreview(source);
    }, POKE_DOUBLE_TAP_MS);
  };

  const baseTitle = canView ? `查看${user.name}的头像` : user.name;

  return (
    <span
      className={`avatar${showImage ? " avatar-image" : ""}${
        ring ? " avatar-ring" : ""
      }${mood ? " has-mood" : ""}${canView ? " avatar-viewable" : ""}${
        poked ? " avatar-poked" : ""
      }`}
      style={{
        width: size,
        height: size,
        fontSize: Math.max(12, size * 0.36),
      }}
      data-tint={avatarTint(user.avatarColor)}
      // 可拍头像的标记：测试和样式靠它识别「双击拍一拍」入口。
      data-poke={pokeable ? "true" : undefined}
      title={pokeable ? `${baseTitle} · 双击拍一拍` : baseTitle}
      role={tabbable ? "button" : undefined}
      tabIndex={tabbable ? 0 : undefined}
      aria-label={
        tabbable
          ? `查看${user.name}的头像${pokeable ? " · 双击拍一拍" : ""}`
          : undefined
      }
      data-avatar-viewable={canView ? "true" : undefined}
      onClick={
        pokeable ? handlePokeClick : canView ? activate : undefined
      }
      onKeyDown={
        tabbable
          ? (event) => {
              if (event.key !== "Enter" && event.key !== " ") return;
              // 键盘立即打开预览，不做双击判定（键盘不触发拍一拍）。
              activate(event);
            }
          : undefined
      }
    >
      {showImage ? (
        <img
          src={user.avatarUrl}
          alt={user.name}
          onError={() => setFailed(true)}
          draggable={false}
        />
      ) : (
        user.name.slice(0, 1)
      )}
      {online && <i className="online-dot" />}
      {mood && <MoodTag mood={mood} className="avatar-mood" />}
    </span>
  );
}

