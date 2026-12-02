import {
  getDesktopBridge,
  notifyIncomingCall,
  type CallNotifyResult,
} from "./notifications.ts";

/**
 * 通话提醒：来电铃声 + 后台来电系统通知 + 标题闪烁。
 *
 * 用户要求：
 * - 「通话添加提示音」：以前来电只有画面，没有声音，人离开电脑就完全不知道；
 * - 「不在浏览器页面可以接到电话」：切到别的标签页 / 别的软件 / 桌面版窗口收起时，
 *   也要有系统通知把人叫回来，点通知直接回到来电界面。
 *
 * 组成：
 * 1. **铃声**：Web Audio 程序合成，不依赖音频文件。铃声图案用「前瞻调度器」
 *    提前 20 秒排进 AudioContext 时间轴，后台标签页的 setInterval 被浏览器
 *    节流到 1 秒一次也不会断音。
 * 2. **多标签页选主**：同一账号开几个标签页时，只有 Web Locks 抢到锁的主标签页
 *    响铃和弹通知，避免一屋子的电脑同时响。抢不到锁的标签页只显示页面内来电界面。
 * 3. **后台通知**：主标签页发现没有任何标签页在前台（BroadcastChannel 互报活跃，
 *    桌面版看主进程的窗口焦点），才弹系统通知 + 闪标题；用户回到页面就把通知撤掉。
 * 4. **回铃音**：自己呼叫别人时播放低音量回铃音，等接听时知道电话真的拨出去了。
 *
 * 所有导出函数都是幂等的：React 状态反复变化不会重复起铃，也不会漏停。
 */

export type CallAlertKind = "direct" | "group";
export type CallAlertType = "audio" | "video";

/** 一次来电需要展示的信息。 */
export type IncomingCallAlert = {
  kind: CallAlertKind;
  callId: string;
  conversationId: string;
  type: CallAlertType;
  /** 单聊是来电人昵称，群聊是群名。 */
  title: string;
  /** 群聊发起人昵称。 */
  initiator?: string;
};

export type CallAlertSettings = {
  /** 设置里的「通话提醒」开关。 */
  enabled: boolean;
  /** 桌面版：息屏/锁屏时是否点亮屏幕（沿用消息提醒里的同一项）。 */
  wakeScreen: boolean;
};

type RingName = "direct" | "group" | "ringback";

type RingTone = {
  /** 相对本轮铃声起点的秒数。 */
  at: number;
  duration: number;
  freqs: number[];
  gain: number;
  type?: OscillatorType;
};

type RingPattern = {
  /** 两轮铃声之间隔多少秒。 */
  period: number;
  tones: RingTone[];
};

/** 单聊来电：两声「叮咚」，循环 2.8 秒。 */
const DIRECT_PATTERN: RingPattern = {
  period: 2.8,
  tones: [
    { at: 0, duration: 0.42, freqs: [659.25], gain: 0.15 }, // E5
    { at: 0.2, duration: 0.5, freqs: [987.77], gain: 0.11 }, // B5
    { at: 1.1, duration: 0.42, freqs: [659.25], gain: 0.13 },
    { at: 1.3, duration: 0.5, freqs: [987.77], gain: 0.1 },
  ],
};

/** 群通话来电：更明亮的琶音，和单聊铃声区分开，循环 3 秒。 */
const GROUP_PATTERN: RingPattern = {
  period: 3,
  tones: [
    { at: 0, duration: 0.35, freqs: [523.25, 783.99], gain: 0.1, type: "triangle" },
    { at: 0.26, duration: 0.35, freqs: [587.33, 880], gain: 0.1, type: "triangle" },
    { at: 0.52, duration: 0.6, freqs: [659.25, 1046.5], gain: 0.11, type: "triangle" },
  ],
};

/** 回铃音：450Hz 短音，循环 3.2 秒（和运营商回铃音接近）。 */
const RINGBACK_PATTERN: RingPattern = {
  period: 3.2,
  tones: [{ at: 0, duration: 0.9, freqs: [450], gain: 0.045 }],
};

const LEADER_LOCK = "paopao:call-alert-leader";
const CHANNEL_NAME = "paopao:call-alerts";
/** 活跃标签页心跳间隔；失焦会立刻广播 inactive，正常情况下不用等过期。 */
const ACTIVE_PING_MS = 2000;
/** 别的标签页最后一次报活跃之后，隔多久算「可能已经离开」。 */
const ACTIVE_TTL_MS = 6000;
/** 铃声提前排进时间轴的长度：要覆盖后台标签页的定时器节流。 */
const LOOKAHEAD_SECONDS = 20;
/** 停止铃声的淡出时间，避免啪的一声。 */
const STOP_FADE_SECONDS = 0.12;

type ChannelMessage =
  | { type: "active"; tabId: string; at: number }
  | { type: "inactive"; tabId: string };

type RingEngine = {
  kind: RingName;
  master: GainNode;
  timer: number;
  nextAt: number;
};

let initialized = false;
let disposers: Array<() => void> = [];

let audioContext: AudioContext | null = null;
let engine: RingEngine | null = null;

let enabled = true;
let wakeScreen = true;
let activeAlert: IncomingCallAlert | null = null;
let baseTitle = "";

let titleFlashTimer: number | null = null;
let titleFlashOn = false;

let attentionTimer: number | null = null;
let activePingTimer: number | null = null;

let notificationClose: (() => void) | null = null;
let notificationPending = false;
let notificationTried = false;

let leader = false;
let releaseLeaderLock: (() => void) | null = null;
let channel: BroadcastChannel | null = null;
let tabId = "";
const otherTabActiveAt = new Map<string, number>();

/** 桌面版窗口是否在前台（主进程通过 IPC 同步；浏览器用自己的判断）。 */
let desktopWindowActive = false;
let hasDesktopBridge = false;

// ---------------------------------------------------------------------------
// 音频引擎
// ---------------------------------------------------------------------------

function ensureAudio(): AudioContext | null {
  if (audioContext) return audioContext;
  const w = window as Window & { webkitAudioContext?: typeof AudioContext };
  const Ctor = window.AudioContext ?? w.webkitAudioContext;
  if (!Ctor) return null;
  try {
    audioContext = new Ctor();
  } catch {
    return null;
  }
  return audioContext;
}

/** 浏览器的自动播放策略要求先有用户手势；登录/点按都会走到这里解锁。 */
function unlockAudio(): void {
  const ctx = ensureAudio();
  if (!ctx) return;
  if (ctx.state === "suspended") {
    void ctx.resume().catch(() => undefined);
  }
}

/**
 * 浏览器通知权限默认是「未决定」，不申请就永远弹不出来电通知。
 * 这里借用用户进入泡泡后的第一次点按（是合法手势）顺手申请一次；
 * 桌面版走主进程通知，不需要网页权限。
 */
let notificationPermissionRequested = false;

function maybeRequestNotificationPermission(): void {
  if (notificationPermissionRequested || hasDesktopBridge || !enabled) return;
  if (typeof Notification === "undefined") return;
  if (Notification.permission !== "default") return;
  notificationPermissionRequested = true;
  try {
    void Notification.requestPermission().catch(() => undefined);
  } catch {
    // 某些浏览器不支持 Promise 形式；忽略即可。
  }
}

function schedulePattern(
  ctx: AudioContext,
  master: GainNode,
  pattern: RingPattern,
  loopAt: number,
): void {
  for (const tone of pattern.tones) {
    const start = loopAt + tone.at;
    const gain = ctx.createGain();
    const peak = Math.max(0.0001, tone.gain);
    // 快速起音 + 指数衰减，听起来像铃声而不是刺耳的蜂鸣。
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(peak, start + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + tone.duration);
    gain.connect(master);
    for (const freq of tone.freqs) {
      const osc = ctx.createOscillator();
      osc.type = tone.type ?? "sine";
      osc.frequency.setValueAtTime(freq, start);
      osc.connect(gain);
      osc.start(start);
      osc.stop(start + tone.duration + 0.02);
      osc.onended = () => {
        try {
          osc.disconnect();
          gain.disconnect();
        } catch {
          // 已经断开时忽略。
        }
      };
    }
  }
}

function markCallAlertState(): void {
  document.documentElement.dataset.callAlert = engine
    ? engine.kind === "ringback"
      ? "ringback"
      : "ringing"
    : "";
}

function stopEngine(): void {
  const current = engine;
  if (!current) {
    markCallAlertState();
    return;
  }
  engine = null;
  window.clearInterval(current.timer);
  const ctx = audioContext;
  if (ctx) {
    const now = ctx.currentTime;
    try {
      current.master.gain.cancelScheduledValues(now);
      current.master.gain.setValueAtTime(current.master.gain.value, now);
      current.master.gain.linearRampToValueAtTime(0.0001, now + STOP_FADE_SECONDS);
    } catch {
      // 上下文已经被关闭时忽略。
    }
    window.setTimeout(() => {
      try {
        current.master.disconnect();
      } catch {
        // 已经断开时忽略。
      }
    }, 400);
  }
  markCallAlertState();
}

function startEngine(kind: RingName): void {
  if (!enabled) return;
  if (engine?.kind === kind) return;
  stopEngine();
  const ctx = ensureAudio();
  if (!ctx) return;
  if (ctx.state === "suspended") {
    // 可能是刚加载页面还没手势：先尝试恢复，失败就静音等待手势。
    void ctx.resume().catch(() => undefined);
  }
  const master = ctx.createGain();
  master.gain.setValueAtTime(1, ctx.currentTime);
  master.connect(ctx.destination);
  const pattern = kind === "ringback" ? RINGBACK_PATTERN : kind === "group" ? GROUP_PATTERN : DIRECT_PATTERN;
  const started: RingEngine = {
    kind,
    master,
    timer: 0,
    nextAt: ctx.currentTime + 0.02,
  };
  const pump = () => {
    if (engine !== started || !audioContext) return;
    const horizon = audioContext.currentTime + LOOKAHEAD_SECONDS;
    while (started.nextAt < horizon) {
      schedulePattern(audioContext, master, pattern, started.nextAt);
      started.nextAt += pattern.period;
    }
  };
  // 先登记 engine 再 pump：pump 里用 `engine !== started` 防止旧引擎的定时器
  // 继续排程，所以顺序不能反，否则第一次排程会落空、铃声要等 500ms 才响。
  engine = started;
  pump();
  started.timer = window.setInterval(pump, 500);
  markCallAlertState();
}

// ---------------------------------------------------------------------------
// 标题闪烁
// ---------------------------------------------------------------------------

function flashTitleText(): string {
  if (!activeAlert) return baseTitle;
  return activeAlert.kind === "group"
    ? `📞 ${activeAlert.title} 通话`
    : `📞 ${activeAlert.title} 来电`;
}

function startTitleFlash(): void {
  if (titleFlashTimer !== null) return;
  titleFlashOn = true;
  document.title = flashTitleText();
  titleFlashTimer = window.setInterval(() => {
    titleFlashOn = !titleFlashOn;
    document.title = titleFlashOn ? flashTitleText() : baseTitle;
  }, 1000);
}

function stopTitleFlash(): void {
  if (titleFlashTimer === null) return;
  window.clearInterval(titleFlashTimer);
  titleFlashTimer = null;
  titleFlashOn = false;
  document.title = baseTitle;
}

// ---------------------------------------------------------------------------
// 系统通知
// ---------------------------------------------------------------------------

function notificationText(alert: IncomingCallAlert): { title: string; body: string } {
  const media = alert.type === "video" ? "视频通话" : "语音通话";
  if (alert.kind === "group") {
    return {
      title: `📞 ${alert.title}：${media}`,
      body: `${alert.initiator ?? "群成员"} 邀请你加入 · 点击回到 paoapo接听`,
    };
  }
  return {
    title: `📞 ${alert.title} 来电`,
    body: `${media} · 点击回到 paoapo接听`,
  };
}

/** 铃声是不是真的在响（浏览器自动播放被拦时 AudioContext 会停在 suspended）。 */
function isRingtoneAudible(): boolean {
  return engine !== null && audioContext !== null && audioContext.state === "running";
}

function clearCallNotification(): void {
  const close = notificationClose;
  notificationClose = null;
  if (close) {
    try {
      close();
    } catch {
      // 通知已经被系统关掉时忽略。
    }
  }
}

function ensureCallNotification(): void {
  const alert = activeAlert;
  if (!alert || !enabled || !leader) return;
  if (notificationClose || notificationPending || notificationTried) return;
  notificationPending = true;
  const text = notificationText(alert);
  void notifyIncomingCall(
    {
      callId: alert.callId,
      conversationId: alert.conversationId,
      title: text.title,
      body: text.body,
      // 铃声能响就让通知静音，避免两个声音叠在一起；铃声被拦时让系统提示音兜底。
      silent: isRingtoneAudible(),
    },
    { wakeScreen },
  ).then((result: CallNotifyResult) => {
    notificationPending = false;
    notificationTried = true;
    const stillValid =
      activeAlert !== null &&
      activeAlert.callId === alert.callId &&
      enabled &&
      leader;
    if (!stillValid) {
      result.close();
      return;
    }
    if (result.ok) notificationClose = result.close;
  });
}

// ---------------------------------------------------------------------------
// 前台/后台判断与多标签页选主
// ---------------------------------------------------------------------------

function isDocumentActive(): boolean {
  return document.visibilityState === "visible" && document.hasFocus();
}

function isWindowActive(): boolean {
  if (hasDesktopBridge) return desktopWindowActive;
  return isDocumentActive();
}

function anyTabActive(): boolean {
  if (isWindowActive()) return true;
  const now = Date.now();
  for (const at of otherTabActiveAt.values()) {
    if (now - at < ACTIVE_TTL_MS) return true;
  }
  return false;
}

function postChannel(message: ChannelMessage): void {
  if (!channel) return;
  try {
    channel.postMessage(message);
  } catch {
    // 页面正在卸载时忽略。
  }
}

function broadcastActive(): void {
  postChannel({ type: "active", tabId, at: Date.now() });
}

function broadcastInactive(): void {
  postChannel({ type: "inactive", tabId });
}

function onActivityChange(active: boolean): void {
  if (active) broadcastActive();
  else broadcastInactive();
  if (activeAlert) refreshAttention();
}

/** 只有主标签页负责响铃/弹通知；抢不到锁的标签页安静显示页面内来电界面。 */
function onLeaderChange(): void {
  if (activeAlert) refreshAlertState();
}

function acquireLeaderLock(): void {
  const locks = (navigator as Navigator & { locks?: LockManager }).locks;
  if (!locks) {
    // 老浏览器没有 Web Locks：退化成每个标签页都响（行为回到改动前，不丢功能）。
    leader = true;
    onLeaderChange();
    return;
  }
  leader = false;
  void locks
    .request(
      LEADER_LOCK,
      { mode: "exclusive" },
      () =>
        new Promise<void>((resolve) => {
          if (!initialized) {
            resolve();
            return;
          }
          releaseLeaderLock = resolve;
          leader = true;
          onLeaderChange();
        }),
    )
    .catch(() => {
      leader = true;
      onLeaderChange();
    });
}

// ---------------------------------------------------------------------------
// 提醒状态机
// ---------------------------------------------------------------------------

function refreshAttention(): void {
  const alert = activeAlert;
  if (!alert || !enabled || !leader) {
    stopTitleFlash();
    clearCallNotification();
    return;
  }
  if (anyTabActive()) {
    // 用户正在看泡泡（任意标签页 / 桌面版窗口）：来电界面就在眼前，
    // 不再弹系统通知、不闪标题；铃声继续响（和手机来电一致）。
    stopTitleFlash();
    clearCallNotification();
    return;
  }
  startTitleFlash();
  ensureCallNotification();
}

function refreshAlertState(): void {
  const alert = activeAlert;
  if (!alert || !enabled || !leader) {
    stopEngine();
    if (activeAlert) {
      // 非主标签页 / 关闭提醒：不响铃、不通知，但页面内来电界面照常显示。
      stopTitleFlash();
      clearCallNotification();
    }
    return;
  }
  startEngine(alert.kind);
  refreshAttention();
}

function stopAttentionTimer(): void {
  if (attentionTimer !== null) {
    window.clearInterval(attentionTimer);
    attentionTimer = null;
  }
}

export function startIncomingAlert(alert: IncomingCallAlert): void {
  if (activeAlert?.callId === alert.callId) return;
  stopIncomingAlert();
  activeAlert = alert;
  baseTitle = document.title || "泡泡";
  notificationTried = false;
  notificationPending = false;
  notificationClose = null;
  // 立刻告诉其它标签页自己是不是在前台：主标签页才能在第一时间判断
  // 「用户正看着来电界面」还是「人已经离开」，避免先弹一条多余通知再撤回。
  if (isWindowActive()) broadcastActive();
  else broadcastInactive();
  if (attentionTimer === null) {
    // 用户中途离开/回来、别的标签页关闭... 每 2 秒重新判断一次要不要通知。
    attentionTimer = window.setInterval(refreshAttention, 2000);
  }
  refreshAlertState();
}

export function stopIncomingAlert(): void {
  if (!activeAlert) return;
  activeAlert = null;
  stopEngine();
  stopTitleFlash();
  clearCallNotification();
  stopAttentionTimer();
  notificationTried = false;
  notificationPending = false;
}

/** 自己呼叫别人时的回铃音；等接通/挂断后由调用方停掉。 */
export function startRingbackAlert(): void {
  if (activeAlert) return;
  if (!enabled || !leader) return;
  startEngine("ringback");
}

export function stopRingbackAlert(): void {
  if (engine?.kind === "ringback") stopEngine();
}

/** 设置里的「通话提醒」开关变化。 */
export function updateCallAlertSettings(next: CallAlertSettings): void {
  const wasEnabled = enabled;
  enabled = next.enabled;
  wakeScreen = next.wakeScreen;
  if (!enabled) {
    stopEngine();
    stopTitleFlash();
    clearCallNotification();
    return;
  }
  if (!wasEnabled && activeAlert) refreshAlertState();
}

// ---------------------------------------------------------------------------
// 生命周期
// ---------------------------------------------------------------------------

export function initCallAlerts(): () => void {
  if (initialized) return disposeCallAlerts;
  initialized = true;
  tabId = `call-${Math.random().toString(36).slice(2, 10)}`;
  document.documentElement.dataset.callAlert = "";

  const unlock = () => {
    unlockAudio();
    maybeRequestNotificationPermission();
  };
  document.addEventListener("pointerdown", unlock, true);
  document.addEventListener("keydown", unlock, true);
  document.addEventListener("touchstart", unlock, { capture: true, passive: true });
  disposers.push(() => {
    document.removeEventListener("pointerdown", unlock, true);
    document.removeEventListener("keydown", unlock, true);
    document.removeEventListener("touchstart", unlock, true);
  });

  const onFocus = () => onActivityChange(true);
  const onBlur = () => onActivityChange(false);
  const onVisibility = () =>
    onActivityChange(document.visibilityState === "visible" && document.hasFocus());
  window.addEventListener("focus", onFocus);
  window.addEventListener("blur", onBlur);
  document.addEventListener("visibilitychange", onVisibility);
  disposers.push(() => {
    window.removeEventListener("focus", onFocus);
    window.removeEventListener("blur", onBlur);
    document.removeEventListener("visibilitychange", onVisibility);
  });

  if (typeof BroadcastChannel !== "undefined") {
    try {
      channel = new BroadcastChannel(CHANNEL_NAME);
      channel.addEventListener("message", (event: MessageEvent<ChannelMessage>) => {
        const data = event.data;
        if (!data || typeof data !== "object" || data.tabId === tabId) return;
        if (data.type === "active" && typeof data.at === "number") {
          otherTabActiveAt.set(data.tabId, data.at);
          if (activeAlert) refreshAttention();
          return;
        }
        if (data.type === "inactive") {
          otherTabActiveAt.delete(data.tabId);
          if (activeAlert) refreshAttention();
        }
      });
      disposers.push(() => {
        try {
          channel?.close();
        } catch {
          // 忽略重复关闭。
        }
        channel = null;
      });
    } catch {
      channel = null;
    }
  }

  activePingTimer = window.setInterval(() => {
    if (isWindowActive()) broadcastActive();
  }, ACTIVE_PING_MS);
  disposers.push(() => {
    if (activePingTimer !== null) {
      window.clearInterval(activePingTimer);
      activePingTimer = null;
    }
  });
  // 启动时先报一次自己的状态，避免主标签页刚打开就误判「没人在看」。
  if (isWindowActive()) broadcastActive();
  else broadcastInactive();

  const bridge = getDesktopBridge();
  hasDesktopBridge = Boolean(bridge);
  desktopWindowActive = isDocumentActive();
  if (bridge) {
    const applyWindowState = (state: {
      focused: boolean;
      visible: boolean;
      minimized: boolean;
    }) => {
      desktopWindowActive =
        Boolean(state.focused) && Boolean(state.visible) && !state.minimized;
      if (activeAlert) refreshAttention();
    };
    void bridge
      .windowState()
      .then(applyWindowState)
      .catch(() => undefined);
    disposers.push(bridge.onWindowState(applyWindowState));
  }

  acquireLeaderLock();
  return disposeCallAlerts;
}

/** App 卸载（退出登录/切账号）时调用：停铃、关通知、释放选主锁和音频上下文。 */
export function disposeCallAlerts(): void {
  if (!initialized) return;
  initialized = false;
  stopIncomingAlert();
  stopRingbackAlert();
  stopEngine();
  for (const dispose of disposers.splice(0)) {
    try {
      dispose();
    } catch {
      // 清理失败不影响退出。
    }
  }
  otherTabActiveAt.clear();
  releaseLeaderLock?.();
  releaseLeaderLock = null;
  leader = false;
  hasDesktopBridge = false;
  desktopWindowActive = false;
  notificationTried = false;
  notificationPending = false;
  if (audioContext) {
    void audioContext.close().catch(() => undefined);
    audioContext = null;
  }
  document.documentElement.dataset.callAlert = "";
}
