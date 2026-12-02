/**
 * 返回栈：把「App 内叠层界面」映射到浏览器 / 系统历史（2026-11-13 三端 UX 十条 · L-01）。
 *
 * 背景：App 是单页应用，但从来没有往 history 里写东西。手机上打开聊天 / 设置 /
 * 朋友圈之后按系统返回，浏览器直接离开整个应用（实测 goBack → about:blank），
 * 用户第一反应是「App 崩了 / 被退出了」。桌面浏览器返回键同理。
 *
 * 做法：每个「可返回的层」注册一个 close 回调 + 在 history 里压一条记录；
 * - 浏览器 / 系统返回（popstate）：弹出最上层并调用它的 close，等于「关掉最上一层」；
 * - App 内主动关闭（点 × / 点返回 / 侧滑手势）：组件卸载时消费自己那条历史，保证下一
 *   次返回不会踩到「死记录」；
 * - 栈空时不拦截，交还浏览器（再返回就是离开应用，符合验收「再 goBack 才退出」）。
 *
 * ⚠️ 2026-11-13 回归修复（Modal 互换白屏，见 reports/device.md「回归修复」）：
 * 上一版是「release 立刻 history.back()、push 立刻 history.pushState()」。当同一次
 * React commit 里弹窗 A 关闭 + 弹窗 B 打开（聊天样式 → 聊天背景）时，back() 的遍历是
 * 异步的，紧跟其后的 pushState 会被浏览器**丢弃**（traversal pending），结果浏览器
 * 停在 App 基座条目、栈里却还有 1 层；再点取消就多 back 一条，把 App 自己的条目也退掉
 * → about:blank 白屏。
 *
 * 现在改成**微任务合并 + 一次对齐（reconcile）**：
 * - push / release 只改内存栈并 schedule 一次 sync（同一 commit 的多次变化合并成一次）；
 * - sync 比较「栈深 desired」和「当前 history 条目深度 actual」：
 *   desired > actual → 补 push；desired < actual → 一次 go(-diff)（带抑制计数）；
 *   desired === actual 但条目归属还是旧层的 id → **replaceState 移交归属**。
 *   这样「A 关 + B 开」= 深度不变 → 只做一次 replaceState，不产生任何历史移动；
 * - popstate 处理里用 event.state 自带深度自愈（我们的 back 被抑制时也校准 knownDepth），
 *   并对「前进」直接丢弃（回到原位置），避免栈与浏览器位置错位。
 *
 * 这里只做纯 TS 的注册表 + history 同步，不依赖 React；React 绑定在
 * `hooks/useBackStack.ts`（App 聚合层）与 Modal.tsx（单个弹窗）里。
 */

type NavLayerHandle = {
  id: string;
  close: () => void;
  /** 已经被 popstate 弹出（close 是返回键触发的），卸载时不要再消费历史。 */
  popped: boolean;
};

/** history.state 上的标记：当前条目属于哪个层 + 它对应第几层（1 起）。 */
const LAYER_KEY = "__paopaoLayer";
const DEPTH_KEY = "__paopaoDepth";

/** 层级栈：越往后越靠上（越先被返回键关闭）。 */
const layers: NavLayerHandle[] = [];

/** 由「App 内主动关闭 → history.go(-n)」触发的 popstate 要跳过，否则会双跳。 */
let suppressPopCount = 0;
let suppressTimer: number | null = null;

/** 我们认知里的浏览器位置深度（App 基座 = 0）。 */
let knownDepth = 0;

/** 是否有一次 sync 已排队（同一 commit 内的多次 push/release 合并）。 */
let syncScheduled = false;

let installed = false;
let layerSequence = 0;

/** 只被 App / Modal 关掉、但没有对应 React state 的浮层：用 DOM 观察兜底。 */
const DOM_ONLY_OVERLAY_SELECTOR =
  ".photo-lightbox, .avatar-preview, .file-preview";
let domOverlayLayer: NavLayerHandle | null = null;
let domObserver: MutationObserver | null = null;

const canUseDom = () => typeof window !== "undefined" && typeof document !== "undefined";

function readStateDepth(state: unknown): number {
  if (!state || typeof state !== "object") return 0;
  const value = (state as Record<string, unknown>)[DEPTH_KEY];
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? Math.floor(value)
    : 0;
}

function readStateLayerId(state: unknown): string | null {
  if (!state || typeof state !== "object") return null;
  const value = (state as Record<string, unknown>)[LAYER_KEY];
  return typeof value === "string" ? value : null;
}

function currentHistoryState(): Record<string, unknown> {
  const state = window.history.state;
  return state && typeof state === "object"
    ? (state as Record<string, unknown>)
    : {};
}

function currentHistoryDepth(): number {
  return readStateDepth(window.history.state);
}

function syncDepthAttribute(): void {
  if (!canUseDom()) return;
  // QA / 调试用：当前返回栈层数，可以直接断言「点开一层后 depth+1」。
  document.documentElement.dataset.navDepth = String(layers.length);
}

/* ------------------------------------------------------------------ */
/* sync：把内存栈对齐到浏览器历史（微任务合并，一 commit 最多一次）          */
/* ------------------------------------------------------------------ */

function scheduleSync(): void {
  if (!canUseDom() || syncScheduled) return;
  syncScheduled = true;
  queueMicrotask(runSync);
}

function pushHistoryEntry(index: number): void {
  const layer = layers[index];
  if (!layer) return;
  try {
    window.history.pushState(
      {
        ...currentHistoryState(),
        [LAYER_KEY]: layer.id,
        [DEPTH_KEY]: index + 1,
      },
      "",
    );
  } catch {
    // pushState 失败（极端隐私模式 / 序列化失败）时仍然保留栈内层，
    // 返回键至少还能关；主动关闭时的 go 由 suppress 计数兜底。
  }
}

function takeoverHistoryEntry(): void {
  const top = layers[layers.length - 1];
  if (!top) return;
  // 当前条目属于一个「已经不在栈里」的旧层（同 commit 内 A 关 + B 开的典型场景）：
  // 直接把归属改成新的栈顶，而不是再压一条（也不会 back 一条）。
  try {
    window.history.replaceState(
      {
        ...currentHistoryState(),
        [LAYER_KEY]: top.id,
        [DEPTH_KEY]: layers.length,
      },
      "",
    );
  } catch {
    // replaceState 失败时保持现状：下一次返回仍会关掉最上层（只是多一条历史条目）。
  }
}

function runSync(): void {
  syncScheduled = false;
  if (!canUseDom()) return;
  // 有自己触发的 back / go 还在路上：等 popstate 到了再对齐，避免再次打断遍历
  // （浏览器在 traversal pending 时会丢弃新的 pushState —— 本次白屏 bug 的根因）。
  if (suppressPopCount > 0) return;

  const desired = layers.length;
  const actual = currentHistoryDepth();

  if (desired === actual) {
    if (desired > 0) {
      const top = layers[desired - 1];
      const owner = readStateLayerId(window.history.state);
      if (top && owner !== top.id) takeoverHistoryEntry();
    }
    knownDepth = desired;
    return;
  }

  if (desired < actual) {
    // UI 主动关闭了层：一次性退掉差出来的历史条目。
    const diff = actual - desired;
    bumpSuppress(diff);
    knownDepth = desired;
    try {
      window.history.go(-diff);
    } catch {
      // ignore
    }
    return;
  }

  // desired > actual：补压差出来的历史条目。
  for (let index = actual; index < desired; index += 1) pushHistoryEntry(index);
  knownDepth = desired;
  // 刚 push 的条目归属就是栈顶，不需要 takeover；但也可能有 external replace 干扰，
  // 这里不额外处理（下一次 sync 会自愈）。
}

function bumpSuppress(count: number): void {
  suppressPopCount += count;
  armSuppressWatchdog();
}

/**
 * 防御：如果 history.go 被浏览器忽略（例如已在最早条目、或 traversal 被打断），
 * 对应 popstate 不会到达，抑制计数会一直挂着、吞掉用户下一次返回。
 * 1.5s 内没有任何 popstate 消费就把计数清零（同文档遍历正常在几十毫秒内完成）。
 */
function armSuppressWatchdog(): void {
  if (!canUseDom()) return;
  if (suppressTimer !== null) window.clearTimeout(suppressTimer);
  suppressTimer = window.setTimeout(() => {
    suppressTimer = null;
    if (suppressPopCount > 0) {
      suppressPopCount = 0;
      knownDepth = currentHistoryDepth();
      syncDepthAttribute();
      scheduleSync();
    }
  }, 1500);
}

/* ------------------------------------------------------------------ */
/* popstate                                                            */
/* ------------------------------------------------------------------ */

function handlePopState(event: PopStateEvent): void {
  if (suppressPopCount > 0) {
    // 是我们自己 go() 造成的移动：只校准深度，不关界面。
    suppressPopCount -= 1;
    knownDepth = readStateDepth(event.state);
    syncDepthAttribute();
    scheduleSync();
    return;
  }

  const newDepth = readStateDepth(event.state);
  const previous = knownDepth;

  if (newDepth >= previous) {
    // 前进（浏览器 forward）：按契约「不恢复页面」，直接丢弃——退回原位置，
    // 否则 knownDepth 会和栈错位，下一次返回会关错层。
    const diff = newDepth - previous;
    if (diff > 0) {
      bumpSuppress(diff);
      try {
        window.history.go(-diff);
      } catch {
        // ignore
      }
    }
    return;
  }

  // 返回：关掉差出来的层（最上层优先）。
  const closeCount = previous - newDepth;
  knownDepth = newDepth;
  for (let index = 0; index < closeCount; index += 1) {
    const layer = layers.pop();
    if (!layer) break;
    layer.popped = true;
    try {
      layer.close();
    } catch (error) {
      // 关闭回调抛错不能把返回栈弄坏：这一层已经从栈里摘掉了。
      console.error("paopao back stack: close failed", error);
    }
  }
  syncDepthAttribute();
  if (suppressTimer !== null) {
    window.clearTimeout(suppressTimer);
    suppressTimer = null;
  }
  scheduleSync();
}

/* ------------------------------------------------------------------ */
/* 对外 API                                                            */
/* ------------------------------------------------------------------ */

/**
 * 压入一层。`close` 会存成最新引用（调用方用 ref 包一层，别把过期闭包传进来）。
 * 只改内存栈 + 排队一次 sync，不会在这个调用里碰 history（合并到微任务里统一对齐）。
 */
export function pushNavLayer(close: () => void, id?: string): NavLayerHandle | null {
  if (!canUseDom()) return null;
  const handle: NavLayerHandle = {
    id: id ?? `layer-${++layerSequence}`,
    close,
    popped: false,
  };
  layers.push(handle);
  syncDepthAttribute();
  scheduleSync();
  return handle;
}

/** 摘掉一层并排队对齐历史；已经被 popstate 弹出的层什么都不做（幂等）。 */
export function releaseNavLayer(handle: NavLayerHandle | null | undefined): void {
  if (!handle || handle.popped) return;
  const index = layers.indexOf(handle);
  if (index < 0) return;
  layers.splice(index, 1);
  syncDepthAttribute();
  scheduleSync();
}

/** 返回键当前是否还有可关闭的层（App 用它给 EdgeSwipe 提供 canBack）。 */
export function hasNavLayer(): boolean {
  return layers.length > 0;
}

/** 栈里最上层是不是指定 id（调试 / 断言用）。 */
export function topNavLayerId(): string | null {
  return layers[layers.length - 1]?.id ?? null;
}

/**
 * 等价于「浏览器返回一次」：关掉最上层，并由它自己的卸载流程消费历史记录。
 * 返回 false 表示栈空（调用方退回旧的返回判定）。
 */
export function backOneNavLayer(): boolean {
  const layer = layers[layers.length - 1];
  if (!layer) return false;
  try {
    layer.close();
  } catch (error) {
    console.error("paopao back stack: close failed", error);
  }
  return true;
}

/** 只供调试 / QA 读取：当前层数。 */
export function getNavDepth(): number {
  return layers.length;
}

/* ------------------------------------------------------------------ */
/* DOM 兜底层：图片预览 / 头像预览这类「不是 App state 也不是 Modal」的浮层   */
/* ------------------------------------------------------------------ */

function closeDomOnlyOverlay(): void {
  // 这些浮层组件自己监听 Esc 关闭（PhotoPreview / AvatarPreview / FilePreview），
  // 用键盘事件关和用户按 Esc 的行为完全一致，也不需要改那些组件。
  window.dispatchEvent(
    new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
    }),
  );
}

function syncDomOnlyOverlay(): void {
  if (!canUseDom()) return;
  const present = Boolean(document.querySelector(DOM_ONLY_OVERLAY_SELECTOR));
  if (present && !domOverlayLayer) {
    domOverlayLayer = pushNavLayer(closeDomOnlyOverlay, "dom-overlay");
    return;
  }
  if (!present && domOverlayLayer) {
    const layer = domOverlayLayer;
    domOverlayLayer = null;
    releaseNavLayer(layer);
  }
}

/**
 * 全局只安装一次（App 重新挂载 / 切账号后不会再装一遍）。
 * 幂等：重复调用安全。
 */
export function installNavHistory(): void {
  if (!canUseDom() || installed) return;
  installed = true;
  knownDepth = readStateDepth(window.history.state);
  window.addEventListener("popstate", handlePopState);
  if (typeof MutationObserver !== "undefined" && document.body) {
    domObserver = new MutationObserver(syncDomOnlyOverlay);
    domObserver.observe(document.body, { childList: true, subtree: true });
  }
  syncDepthAttribute();
  syncDomOnlyOverlay();
}

/** HMR / 测试环境清理用（生产不会调用）。 */
export function resetNavHistoryForTests(): void {
  if (!canUseDom() || !installed) return;
  window.removeEventListener("popstate", handlePopState);
  domObserver?.disconnect();
  domObserver = null;
  installed = false;
  layers.length = 0;
  domOverlayLayer = null;
  suppressPopCount = 0;
  knownDepth = 0;
  syncScheduled = false;
  if (suppressTimer !== null) {
    window.clearTimeout(suppressTimer);
    suppressTimer = null;
  }
  syncDepthAttribute();
}

export type { NavLayerHandle };
