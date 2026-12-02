/**
 * 侧栏底部快捷栏（dock）/ 收起窄条（rail）入口的「click 兜底」。
 *
 * 背景（2026-11-12 晚用户反馈：截图指出「朋友圈 / 附近的人 / 小程序 / 心情 /
 * 好友心情 / 我 整个这一行都点不进去」）：
 * 快捷栏每个入口都只挂了 `onClick`。而同一晚同一个运行环境（macOS Safari Web App，
 * `~/Applications/泡泡.app`）已经报过一次「提醒中心右上角 × 点不动，只有点空白能关」，
 * 那次查实的根因就是：**pointerdown 到了，WebKit 没把那次 click 补发出来**
 * （macOS 窗口激活首击 / 按下与抬起之间指针或按钮位置变化等）。
 * 只挂 onClick 的控件在这种时刻就是「按下有反馈、抬手没反应」，一整行看起来全坏了。
 * 弹窗 × 的修法是「按下就关」（见 components/Modal.tsx）；导航入口不能这么激进
 * （用户按下后可能想拖走取消），所以这里用「等一拍看 click 来没来，没来才补一次」。
 *
 * 行为约定（有 E2E 回归 scripts/test-dock-activation.mjs）：
 * - 正常点击：click 照常到达 → 什么都不额外做，一次点击只触发一次；
 * - click 被浏览器丢掉：pointerup 之后 ~80ms 仍没等到 click → 自己补一次 `.click()`
 *   （走原生 click，派发 React 的 onClick，不改任何调用方代码）；
 * - 补发之后如果那个迟到的 click 又来了（WebKit 有时会补发）→ 在捕获阶段吞掉，
 *   避免一次点击触发两遍（第一次被吞的是「迟到的那一下」，不会影响后续点击）；
 * - 右键 / 中键 / Ctrl+单击（macOS 右键）不参与兜底，保留原生右键菜单；
 * - 按下后拖走再松手（松手点不在这个按钮上）不触发，和原生按钮语义一致；
 * - 键盘 Enter / Space 走原生 click，不经过指针路径，行为不变。
 */

/** pointerup 之后等 click 的宽限时间：正常 click 在同一个任务里就会派发。 */
const CLICK_GRACE_MS = 80;

/** 补发 click 之后，多长的窗口内吞掉可能迟到的重复 click。 */
const REPEAT_GUARD_MS = 600;

type PendingInteraction = {
  button: HTMLButtonElement;
  pointerId: number;
  /** 这次交互的 click 是否已经到达（到达就不再兜底）。 */
  clicked: boolean;
  /** pointerup 之后等待 click 的定时器。 */
  releaseTimer: number;
};

function buttonFromTarget(
  footer: HTMLElement,
  target: EventTarget | null,
): HTMLButtonElement | null {
  if (!(target instanceof Element)) return null;
  const button = target.closest("button");
  if (!(button instanceof HTMLButtonElement)) return null;
  return footer.contains(button) ? button : null;
}

function pointInsideButton(button: HTMLButtonElement, event: PointerEvent): boolean {
  const rect = button.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return false;
  return (
    event.clientX >= rect.left &&
    event.clientX <= rect.right &&
    event.clientY >= rect.top &&
    event.clientY <= rect.bottom
  );
}

/**
 * 给一个「入口容器」（桌面快捷栏 / 收起窄条）装兜底逻辑，返回卸载函数
 * （useEffect 的 cleanup 直接用）。只监听容器上的指针事件 + document 的捕获点击，
 * 不改任何按钮的 React 属性，因此对普通点击是零影响。
 */
export function installDockClickFallback(footer: HTMLElement): () => void {
  let pending: PendingInteraction | null = null;
  /** 刚由兜底补发过 click 的按钮；窗口内吞掉迟到的重复 click。 */
  let suppress: { button: HTMLButtonElement; until: number } | null = null;

  const clearPending = () => {
    if (!pending) return;
    if (pending.releaseTimer) window.clearTimeout(pending.releaseTimer);
    pending = null;
  };

  const onPointerDown = (event: PointerEvent) => {
    clearPending();
    // 只认主键 / 单指；右键、中键、Ctrl+单击（macOS 右键）交回原生。
    if (event.button !== 0 || event.ctrlKey || !event.isPrimary) return;
    const button = buttonFromTarget(footer, event.target);
    if (!button || button.disabled) return;
    pending = {
      button,
      pointerId: event.pointerId,
      clicked: false,
      releaseTimer: 0,
    };
  };

  const onPointerUp = (event: PointerEvent) => {
    const state = pending;
    if (!state || state.pointerId !== event.pointerId) return;
    // 按下与抬起之间指针可能轻微抖动 / 按钮可能被 re-render 换过引用：
    // 松手点既不在这个按钮上、也不在它的矩形里，就当作「拖走取消」。
    const releasedOnButton =
      buttonFromTarget(footer, event.target) === state.button ||
      pointInsideButton(state.button, event);
    if (!releasedOnButton) {
      clearPending();
      return;
    }
    state.releaseTimer = window.setTimeout(() => {
      if (pending === state) pending = null;
      state.releaseTimer = 0;
      if (state.clicked) return;
      if (!state.button.isConnected || state.button.disabled) return;
      // 先补发（`.click()` 同步派发 click，不能把这一下自己吞掉），
      // 再进入「吞迟到重复 click」窗口：WebKit 偶发在补发之后又补发一次。
      state.button.click();
      suppress = { button: state.button, until: Date.now() + REPEAT_GUARD_MS };
    }, CLICK_GRACE_MS);
  };

  const onPointerCancel = (event: PointerEvent) => {
    if (pending && pending.pointerId !== event.pointerId) return;
    clearPending();
  };

  // document 捕获阶段先于 React root 的监听：既能记录「click 到达」，
  // 也能在补发之后把迟到的那一次重复 click 吞掉（不影响其它按钮的点击）。
  const onClickCapture = (event: MouseEvent) => {
    const button = buttonFromTarget(footer, event.target);
    if (!button) return;
    if (suppress) {
      if (suppress.button === button && Date.now() < suppress.until) {
        event.preventDefault();
        event.stopPropagation();
        suppress = null;
        return;
      }
      suppress = null;
    }
    if (pending && pending.button === button) pending.clicked = true;
  };

  footer.addEventListener("pointerdown", onPointerDown, true);
  footer.addEventListener("pointerup", onPointerUp, true);
  footer.addEventListener("pointercancel", onPointerCancel, true);
  document.addEventListener("click", onClickCapture, true);

  return () => {
    clearPending();
    footer.removeEventListener("pointerdown", onPointerDown, true);
    footer.removeEventListener("pointerup", onPointerUp, true);
    footer.removeEventListener("pointercancel", onPointerCancel, true);
    document.removeEventListener("click", onClickCapture, true);
  };
}
