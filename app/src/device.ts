/**
 * 设备识别的浏览器侧：读取真实环境、算软键盘、把结论写到 <html data-*>，
 * 并让 React 通过 `useDevice()` 订阅变化。
 *
 * 纯计算（UA 解析、视口分档、单双栏判断）在 `shared/device.ts`，
 * 那里没有 window/document，node:test 可以直接覆盖。
 */

import {
  EMPTY_SAFE_AREA,
  classifyDevice,
  formatDpr,
  type DeviceEnvironment,
  type DeviceSnapshot,
  type SafeAreaInsets,
} from "../../shared/device.ts";

// 让 `import { ... } from "./device.ts"` 仍然能拿到类型和常量。
export * from "../../shared/device.ts";

// ---------------------------------------------------------------------------
// 浏览器侧：读取环境、算键盘、写 DOM、订阅变化
// ---------------------------------------------------------------------------

let currentSnapshot: DeviceSnapshot | null = null;
let started = false;
let heightBaseline = 0;
// iOS 点开输入框时，可视视口可能「先整体平移、后收高度」；平移刚开始的那几帧
// 高度还没明显变矮。这里记一个很短的聚焦过渡窗口，窗口内即使高度没缩到位，
// 也允许按 offsetTop 补偿，避免输入条先被顶上去再弹回来。
let focusTransitionUntil = 0;

// iOS Safari 聚焦输入框时会「自己」把页面往上滚：即使文档根本没有可滚内容
//（scrollHeight === clientHeight），它也能把页面滚出 400+px（且滚动量每次不同、
// 可能超出文档底部）。外壳在正常文档流里，被滚多少就上移多少，于是：
//   · 键盘弹出后输入条停在键盘上方一大段，下面露出黑带（用户照片里的「空档区」）；
//   · 滚动量不稳定 + visualViewport 事件偶尔缺帧，输入条就会来回跳（「卡、闪」）。
// visualViewport 只反映「可视视口在布局视口里的平移」，看不到系统改的
// window.scrollY，所以必须在输入框聚焦期间把页面滚动钉回 0。
// 实测参考：iOS Safari 标签页里 focus 一次会把页面滚 431~543px，且
// visualViewport 高度可能停在旧值、不派发 resize 事件。
let scrollPinRaf = 0;
let scrollPinTimer = 0;
let scrollPinning = false;

function isEditingElement(element: Element | null): boolean {
  return (
    element instanceof HTMLElement &&
    (element.tagName === "INPUT" ||
      element.tagName === "TEXTAREA" ||
      element.isContentEditable)
  );
}

/** 页面被系统滚走的距离（window.scrollY / 各滚动容器取最大）。 */
function pageScrollOffset(): number {
  if (typeof window === "undefined" || typeof document === "undefined") return 0;
  return Math.max(
    window.scrollY || 0,
    document.scrollingElement?.scrollTop || 0,
    document.documentElement?.scrollTop || 0,
    document.body?.scrollTop || 0,
  );
}

/** 输入框聚焦 + 有应用外壳时，把页面的系统滚动复位到 0；登录页等没有外壳的页面不干预。 */
function pinPageScroll(): void {
  if (typeof window === "undefined" || typeof document === "undefined") return;
  if (scrollPinning) return;
  if (!isEditingElement(document.activeElement)) return;
  if (!document.querySelector(".app-shell")) return;
  if (pageScrollOffset() <= 0.5) return;
  scrollPinning = true;
  try {
    window.scrollTo(0, 0);
    if (document.scrollingElement) document.scrollingElement.scrollTop = 0;
    if (document.documentElement) document.documentElement.scrollTop = 0;
    if (document.body) document.body.scrollTop = 0;
  } catch {
    // 极少数内嵌浏览器拒绝滚动；下一轮再试即可
  } finally {
    scrollPinning = false;
  }
}

function startScrollPin(): void {
  if (typeof window === "undefined") return;
  stopScrollPin();
  const startedAt =
    typeof performance !== "undefined" ? performance.now() : Date.now();
  const step = () => {
    pinPageScroll();
    const now = typeof performance !== "undefined" ? performance.now() : Date.now();
    if (now - startedAt < 1200) {
      scrollPinRaf = window.requestAnimationFrame(step);
    }
  };
  scrollPinRaf = window.requestAnimationFrame(step);
  // 键盘动画结束后系统仍可能补滚一次；输入框聚焦期间低频兜底，失焦即停。
  scrollPinTimer = window.setInterval(pinPageScroll, 180);
}

function stopScrollPin(): void {
  if (typeof window === "undefined") return;
  if (scrollPinRaf) {
    window.cancelAnimationFrame?.(scrollPinRaf);
    scrollPinRaf = 0;
  }
  if (scrollPinTimer) {
    window.clearInterval?.(scrollPinTimer);
    scrollPinTimer = 0;
  }
}

const listeners = new Set<() => void>();

function media(query: string): boolean {
  if (typeof window === "undefined" || !window.matchMedia) return false;
  return window.matchMedia(query).matches;
}

/** iOS 的地址栏伸缩会改 innerHeight，键盘只改 visualViewport；记一个「没键盘时」的基线。 */
function measureKeyboardInset(
  viewportHeight: number,
  layoutHeight: number,
  touch: boolean,
): number {
  if (!touch || typeof document === "undefined") return 0;
  const active = document.activeElement;
  const editing =
    active instanceof HTMLElement &&
    (active.tagName === "INPUT" ||
      active.tagName === "TEXTAREA" ||
      active.isContentEditable);
  if (!editing) {
    heightBaseline = Math.max(layoutHeight, viewportHeight);
    return 0;
  }
  if (heightBaseline <= 0) {
    heightBaseline = Math.max(layoutHeight, viewportHeight);
  }
  return Math.max(0, heightBaseline - viewportHeight);
}

/** 用一次性的探针元素读 env(safe-area-inset-*)，JS 没有别的办法拿到刘海高度。 */
function readSafeArea(): SafeAreaInsets {
  if (typeof document === "undefined" || !document.body) {
    return { ...EMPTY_SAFE_AREA };
  }
  const probe = document.createElement("div");
  probe.setAttribute("aria-hidden", "true");
  probe.style.cssText = [
    "position:fixed",
    "top:0",
    "left:0",
    "width:0",
    "height:0",
    "visibility:hidden",
    "pointer-events:none",
    "padding-top:env(safe-area-inset-top)",
    "padding-right:env(safe-area-inset-right)",
    "padding-bottom:env(safe-area-inset-bottom)",
    "padding-left:env(safe-area-inset-left)",
  ].join(";");
  document.body.appendChild(probe);
  const style = window.getComputedStyle(probe);
  const area = {
    top: parseFloat(style.paddingTop) || 0,
    right: parseFloat(style.paddingRight) || 0,
    bottom: parseFloat(style.paddingBottom) || 0,
    left: parseFloat(style.paddingLeft) || 0,
  };
  probe.remove();
  return area;
}

export function readDeviceEnvironment(): DeviceEnvironment {
  if (typeof window === "undefined" || typeof navigator === "undefined") {
    return { userAgent: "", width: 1280, height: 800 };
  }
  const nav = navigator as Navigator & {
    deviceMemory?: number;
    standalone?: boolean;
  };
  const width = Math.round(window.innerWidth);
  const height = Math.round(window.innerHeight);
  const viewport = window.visualViewport;
  const rawViewportHeight = Math.round(viewport?.height ?? height);
  // iOS 在键盘 / 旋转动画过程中偶尔会瞬时上报 0 或明显离谱的可视高度。
  // 照搬会让 --app-height 变成几十像素，手机上输入条会先闪到屏幕顶部
  //（聊天区高度≈0，输入条被挤到最上面）再弹回来。这种值直接落回布局
  // 视口高度，等下一帧（动画继续）再取真实值。
  const viewportHeight =
    Number.isFinite(rawViewportHeight) &&
    rawViewportHeight >= 160 &&
    rawViewportHeight <= height + 80
      ? rawViewportHeight
      : height;
  // iOS Safari 弹键盘时，可视视口会在布局视口里整体下移（offsetTop > 0）；
  // 固定定位层仍然按布局视口绘制，只跟高度不跟平移就会被顶到屏幕外。
  // 平移量理论上不会超过布局视口高度，超了就是瞬时的脏数据，夹掉。
  const rawOffsetTop = Math.round(viewport?.offsetTop ?? 0);
  const viewportOffsetTop = Number.isFinite(rawOffsetTop)
    ? Math.min(Math.max(0, rawOffsetTop), height)
    : 0;
  const rawOffsetLeft = Math.round(viewport?.offsetLeft ?? 0);
  const viewportOffsetLeft = Number.isFinite(rawOffsetLeft)
    ? Math.min(Math.max(0, rawOffsetLeft), width)
    : 0;
  const viewportScale = viewport?.scale ?? 1;
  const coarsePointer = media("(pointer: coarse)");
  const finePointer = media("(pointer: fine)");
  // 老浏览器可能两个媒体查询都不匹配，这时只有真的有多点触控才当触屏。
  const touch =
    coarsePointer || (!finePointer && (navigator.maxTouchPoints || 0) > 0);
  const keyboardInset = measureKeyboardInset(
    viewportHeight,
    height,
    touch,
  );
  return {
    userAgent: navigator.userAgent,
    platform: navigator.platform,
    width,
    height,
    dpr: window.devicePixelRatio || 1,
    maxTouchPoints: navigator.maxTouchPoints || 0,
    coarsePointer,
    finePointer,
    hover: media("(hover: hover)"),
    standaloneDisplay: media("(display-mode: standalone)") || nav.standalone === true,
    desktopBridge: Boolean(
      (window as unknown as { paopaoDesktop?: unknown }).paopaoDesktop,
    ),
    hardwareConcurrency: navigator.hardwareConcurrency || 0,
    deviceMemory: nav.deviceMemory ?? 0,
    viewportHeight,
    viewportOffsetTop,
    viewportOffsetLeft,
    viewportScale,
    keyboardInset,
    safeArea: readSafeArea(),
  };
}

/** 供 useSyncExternalStore 使用：没有变化时返回同一个对象，避免无意义的 re-render。 */
export function getDeviceSnapshot(): DeviceSnapshot {
  currentSnapshot ??= classifyDevice(readDeviceEnvironment());
  return currentSnapshot;
}

/**
 * React 只在「结构性变化」时重渲染。手机 Safari 的地址栏伸缩会让
 * visualViewport.height 连续变化几十像素，如果每一帧都通知订阅者，整个 App
 * 会在滚动时不停 re-render；高度只影响 CSS 变量，交给 paintSignature 处理。
 */
function layoutSignature(snapshot: DeviceSnapshot): string {
  return [
    snapshot.kind,
    snapshot.platform,
    snapshot.browser,
    snapshot.runtime,
    snapshot.input,
    snapshot.band,
    snapshot.orientation,
    snapshot.width,
    snapshot.dpr,
    snapshot.twoPane ? 1 : 0,
    snapshot.compactLandscape ? 1 : 0,
    snapshot.keyboardOpen ? 1 : 0,
    snapshot.performance,
    snapshot.safeArea.top,
    snapshot.safeArea.right,
    snapshot.safeArea.bottom,
    snapshot.safeArea.left,
    snapshot.standalone ? 1 : 0,
    snapshot.electron ? 1 : 0,
  ].join("|");
}

/** 写 DOM 用的签名：可视高度、键盘高度、可视视口平移也要算进去，CSS 变量才能实时跟手。 */
function paintSignature(snapshot: DeviceSnapshot): string {
  return [
    layoutSignature(snapshot),
    snapshot.height,
    snapshot.viewportHeight,
    snapshot.viewportOffsetTop,
    snapshot.viewportOffsetLeft,
    snapshot.viewportScale,
    snapshot.keyboardInset,
  ].join("|");
}

/** 把识别结果写到 <html>，CSS 只读这些属性，不再各处重复写媒体查询。 */
function paintDevice(snapshot: DeviceSnapshot): void {
  if (typeof document === "undefined") return;
  const dataset = document.documentElement.dataset;
  dataset.device = snapshot.kind;
  dataset.platform = snapshot.platform;
  dataset.browser = snapshot.browser;
  dataset.input = snapshot.input;
  dataset.runtime = snapshot.runtime;
  dataset.viewport = snapshot.band;
  dataset.orientation = snapshot.orientation;
  dataset.twoPane = snapshot.twoPane ? "true" : "false";
  dataset.keyboard = snapshot.keyboardOpen ? "open" : "closed";
  // iOS / iPadOS 弹键盘时可视视口会在布局视口里整体下移（offsetTop>0）。补偿不能只看
  // keyboardInset：键盘动画是「先平移、后缩高度」两步，前几帧里高度还没缩到
  // 阈值以下，只看 keyboardInset 会漏掉这段——fixed 的聊天页被平移顶上去，
  // 表现就是「一点输入框，输入条先窜到屏幕最上面，再弹回键盘上沿」。
  // 所以改成只看「可视视口变矮了（键盘/动画中）+ 有平移 + 没被捏合缩放」：
  //  - 键盘收起（高度回到布局视口高度）或 iOS 26 收键盘后 offsetTop 残留 → 不触发；
  //  - 页面滚动 / pinch-zoom 也不会被误判成键盘平移；
  //  - 桌面（鼠标 / 触控板）保持原样；安卓键盘会直接改 layout viewport，通常也触发不到。
  // iPad 例外（2026-11-12 用户真机反馈）：iPadOS 横屏同样是 iOS 这套可视视口，
  // 键盘弹出时也会平移，而双栏布局原来被 CSS 的 data-two-pane=false 门控挡住，
  // 结果整个双栏外壳被顶上去（聊天头出屏、输入条悬在屏幕中部、键盘上方一条黑带）。
  // 所以这里改成按「触屏 / iOS」判断，不再按单双栏判断——双栏也要补偿。
  const touchLike = snapshot.touch || snapshot.platform === "ios";
  const heightShrunk = snapshot.viewportHeight < snapshot.height - 40;
  const focusTransition =
    typeof performance !== "undefined" &&
    performance.now() < focusTransitionUntil;
  const viewportShifted =
    touchLike &&
    snapshot.viewportOffsetTop > 0 &&
    snapshot.viewportScale <= 1.01 &&
    (heightShrunk || focusTransition);
  dataset.viewportShift = viewportShifted ? "true" : "false";
  dataset.compactHeight = snapshot.compactLandscape ? "true" : "false";
  dataset.perf = snapshot.performance;
  dataset.standalone = snapshot.standalone ? "true" : "false";
  // 刘海 / 灵动岛 / 挖孔屏检测：safe-area-inset-top > 20px 基本就是
  dataset.notch = snapshot.safeArea.top > 20 ? "true" : "false";
  const style = document.documentElement.style;
  // 软键盘弹出时，手机上的 app-shell / chat 用这个真实可视高度，输入框不会被顶到屏幕外。
  style.setProperty("--app-height", `${snapshot.viewportHeight}px`);
  style.setProperty("--app-width", `${snapshot.width}px`);
  style.setProperty("--keyboard-inset", `${snapshot.keyboardInset}px`);
  // iOS Safari 弹键盘时可视视口整体下移：CSS 在 data-keyboard="open" 时用这个
  // 把 App 平移回可视视口。键盘收起后 CSS 不再使用它，iOS 26 偶发的
  //「offsetTop 没归零」也就不会把界面顶上去。
  style.setProperty("--app-offset-top", `${snapshot.viewportOffsetTop}px`);
  style.setProperty("--app-offset-left", `${snapshot.viewportOffsetLeft}px`);
}

function refreshDevice(): void {
  const next = classifyDevice(readDeviceEnvironment());
  const previous = currentSnapshot;
  const layoutChanged =
    !previous || layoutSignature(previous) !== layoutSignature(next);
  const paintChanged =
    !previous || paintSignature(previous) !== paintSignature(next);
  currentSnapshot = next;
  if (paintChanged) paintDevice(next);
  if (layoutChanged) {
    for (const listener of listeners) listener();
  }
}

export function resetDeviceBaseline(): void {
  heightBaseline = 0;
}

/** 渲染前调用一次：先让 CSS 拿到 data-*，再挂 React。 */
export function initDevice(): DeviceSnapshot {
  const snapshot = getDeviceSnapshot();
  paintDevice(snapshot);
  if (typeof window === "undefined" || started) return snapshot;
  started = true;

  let frame = 0;
  const schedule = () => {
    if (frame) return;
    frame = window.requestAnimationFrame(() => {
      frame = 0;
      // iOS 聚焦输入框时系统会滚页面；每轮设备刷新都先钉回去，键盘动画期间
      // 的高度/平移采样才是基于「没被系统滚走」的文档。
      pinPageScroll();
      refreshDevice();
    });
  };

  window.addEventListener("resize", schedule, { passive: true });
  // 系统在 focus 时滚页面、用户/输入法也可能触发滚动；只要输入框还聚焦就钉回顶部。
  window.addEventListener(
    "scroll",
    () => {
      if (isEditingElement(document.activeElement)) pinPageScroll();
    },
    { passive: true },
  );
  window.addEventListener("orientationchange", () => {
    resetDeviceBaseline();
    schedule();
  });
  // 地址栏 / 软键盘只改 visualViewport，不一定会触发 window.resize。
  window.visualViewport?.addEventListener("resize", schedule, { passive: true });
  // iOS 弹键盘时不是改高度就完事：可视视口还会在布局视口里整体平移（offsetTop 变化），
  // 这个平移只发 visualViewport 的 scroll 事件，不发 resize。
  window.visualViewport?.addEventListener("scroll", schedule, { passive: true });
  for (const query of [
    "(pointer: coarse)",
    "(pointer: fine)",
    "(hover: hover)",
    "(display-mode: standalone)",
  ]) {
    const list = window.matchMedia?.(query);
    list?.addEventListener?.("change", schedule);
  }
  // 键盘弹起/收起时重新量一次；iOS 的键盘动画会分几步调整可视视口
  //（先平移、再缩高度、最后可能再修一次），focusin 后补几次采样，
  // 让输入条从第一帧起就贴着可视视口底，不会先窜到上面再弹回来。
  document.addEventListener("focusin", (event) => {
    const target = event.target;
    const editing =
      target instanceof HTMLElement &&
      (target.tagName === "INPUT" ||
        target.tagName === "TEXTAREA" ||
        target.isContentEditable);
    if (editing) {
      // 键盘动画最多几百毫秒；窗口稍微放宽一点，覆盖 iOS 的多次可视视口修正。
      focusTransitionUntil = performance.now() + 1000;
      startScrollPin();
    }
    schedule();
    for (const delay of [60, 140, 240, 380, 560]) {
      window.setTimeout(schedule, delay);
    }
  });
  document.addEventListener("focusout", () => {
    if (document.activeElement === document.body) {
      focusTransitionUntil = 0;
    }
    // 焦点离开输入框（收起键盘 / 点空白）后停止钉滚动，别影响其它页面的正常滚动。
    window.setTimeout(() => {
      if (!isEditingElement(document.activeElement)) stopScrollPin();
    }, 0);
    window.setTimeout(schedule, 140);
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") schedule();
  });
  return snapshot;
}

export function subscribeDevice(listener: () => void): () => void {
  listeners.add(listener);
  initDevice();
  return () => {
    listeners.delete(listener);
  };
}

/**
 * 把正在编辑的输入框滚进「最近的可滚动容器」的可视区。
 *
 * 为什么需要它：关系空间的抽屉是 fixed 层，iOS Safari 弹键盘时只保证「页面级」
 * 的滚动，不会替 fixed 浮层里的内部滚动面板（.relationship-panel，overflow-y:auto）
 * 把焦点滚出来。焦点落在抽屉底部的邀请码输入框上时，输入框一直压在键盘下面：
 * 打字看不见、长按粘贴也点不到，键盘上方只剩 iOS 原生的 ↑↓✓ 浮条，看起来像
 * 一个坏掉的「聊天框」。
 *
 * `clearance` 是输入框下沿到容器底要留出的距离：键盘态传 76，给 iOS 键盘上方
 * 那条原生表单辅助浮条（约 52px）+ 间距留位置，输入框才不会被它盖住。
 *
 * 只处理「比容器底更低」的情况（以及被容器顶部盖住的情况），不会无端改滚动位置；
 * 页面级滚动由 `pinPageScroll` 负责，这里不碰窗口。
 */
export function revealEditingField(
  element: HTMLElement | null,
  clearance = 12,
): void {
  if (!element || typeof getComputedStyle !== "function") return;
  let scroller = element.parentElement;
  while (scroller) {
    const style = getComputedStyle(scroller);
    const scrollable =
      /(auto|scroll)/.test(style.overflowY) &&
      scroller.scrollHeight > scroller.clientHeight + 1;
    if (scrollable) {
      const box = element.getBoundingClientRect();
      const frame = scroller.getBoundingClientRect();
      // 输入框下沿需要停到容器底上方 clearance 处（键盘态躲开原生工具栏）。
      const hiddenBelow = box.bottom + clearance - frame.bottom;
      if (hiddenBelow > 0) {
        scroller.scrollTop += hiddenBelow;
        return;
      }
      const hiddenAbove = frame.top + 8 - box.top;
      if (hiddenAbove > 0) {
        scroller.scrollTop -= hiddenAbove;
      }
      return;
    }
    scroller = scroller.parentElement;
  }
}


/** 给「复制设备信息」用：客服 / 排查问题时能直接拿到 UA 和视口。 */
export function deviceDiagnostics(snapshot: DeviceSnapshot): string {
  return [
    "Paopao · 本机设备信息",
    `设备：${snapshot.label}`,
    `系统：${snapshot.platformLabel}${snapshot.osVersion ? ` ${snapshot.osVersion}` : ""}`,
    `屏幕：${snapshot.width} × ${snapshot.height} @${formatDpr(snapshot.dpr)}x`,
    `布局：${snapshot.twoPane ? "双栏" : "单栏"} · ${snapshot.touch ? "触屏" : "鼠标"} · ${
      snapshot.orientation === "portrait" ? "竖屏" : "横屏"
    }`,
    `可视高度：${snapshot.viewportHeight}${snapshot.keyboardOpen ? "（软键盘已弹出）" : ""}`,
    `可视视口位移：${snapshot.viewportOffsetTop}/${snapshot.viewportOffsetLeft}${
      snapshot.viewportOffsetTop > 0 ? "（iOS 弹键盘时可视视口被下移，已按此平移回）" : ""
    }`,
    `缩放：${formatDpr(snapshot.viewportScale)}x`,
    `页面滚动：${Math.round(pageScrollOffset())}px${
      pageScrollOffset() > 0
        ? "（iOS 聚焦输入框时会自己滚页面，输入期间已自动钉回 0）"
        : ""
    }`,
    `运行：${snapshot.runtimeLabel}`,
    `安全区：${snapshot.safeArea.top}/${snapshot.safeArea.right}/${snapshot.safeArea.bottom}/${snapshot.safeArea.left}`,
    `UA：${snapshot.userAgent}`,
  ].join("\n");
}
