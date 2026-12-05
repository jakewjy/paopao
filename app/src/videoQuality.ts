/**
 * 通话视频质量策略。
 *
 * 为什么需要这一层：WebRTC 不给 sender 设参数时，浏览器会按「桌面 + 充足带宽」
 * 的默认值工作（起步分辨率低、带宽一差就连续降分辨率）。手机端的
 * 实际上行通常只有 0.3–1.5 Mbps，还要和系统相机、屏幕合成、页面动画抢 GPU：
 * - 默认码率对手机上行偏高 → 发送队列堆积，画面越来越卡；
 * - 拥塞后浏览器按默认 balanced 策略猛降分辨率 → 对方看到 320×180 的糊图；
 * - 相机默认 30fps + 不设帧率上限 → 编码器和手机发热进一步拖慢。
 *
 * 这里给 1:1 / 群通话 / 屏幕共享分别定义「可预期的码率 + 帧率 + 降级策略」，
 * 并在 getUserMedia 时就把采集分辨率定在 1080p、帧率按设备/网络分档。
 * 1:1 默认保持 1080p；群通话仍按 mesh 上行压力降到 360p。
 */

export type VideoUsage = "camera" | "group-camera" | "screen";

export type VideoQualityProfile = {
  /** 单路视频最大码率（bps）。 */
  maxBitrate: number;
  /** 单路视频最大帧率。 */
  maxFramerate: number;
  /** 带宽不足时优先保帧率还是保分辨率。 */
  degradationPreference: RTCDegradationPreference;
  /** 提示编码器画面类型：相机是 motion，屏幕是 detail。 */
  contentHint: "motion" | "detail";
  /** 采集约束（getUserMedia / getDisplayMedia）。 */
  capture: {
    width: number;
    height: number;
    frameRate: number;
    maxFrameRate: number;
  };
};

export type VideoEnvironment = {
  /** 手机 / 平板等触屏移动设备。 */
  mobile: boolean;
  /** 低端机（data-perf="low"）。 */
  lowPerf: boolean;
  /** 省流模式或 2G/3G。 */
  constrainedNetwork: boolean;
};

const DESKTOP_CAMERA: VideoQualityProfile = {
  maxBitrate: 4_500_000,
  maxFramerate: 30,
  // 1:1 默认 1080p：优先保分辨率，弱网先掉帧，不要退回 720p/320p。
  degradationPreference: "maintain-resolution",
  contentHint: "motion",
  capture: { width: 1920, height: 1080, frameRate: 30, maxFrameRate: 30 },
};

const MOBILE_CAMERA: VideoQualityProfile = {
  // 手机前摄普遍支持 1080p30；4 Mbps 足够给出干净的人脸和背景。
  // 保持 1080p 不主动降分辨率，弱网/发热时由浏览器降帧率。
  maxBitrate: 4_000_000,
  maxFramerate: 30,
  degradationPreference: "maintain-resolution",
  contentHint: "motion",
  capture: { width: 1920, height: 1080, frameRate: 30, maxFrameRate: 30 },
};

const MOBILE_LOW_PERF: VideoQualityProfile = {
  // 低端机也尽量维持 1080p 采集，只把帧率/码率压下来。
  maxBitrate: 2_500_000,
  maxFramerate: 20,
  degradationPreference: "maintain-resolution",
  contentHint: "motion",
  capture: { width: 1920, height: 1080, frameRate: 20, maxFrameRate: 24 },
};

const CONSTRAINED_CAMERA: VideoQualityProfile = {
  // 3G/省流仍保留 1080p 分辨率，用 15fps + 低码率换稳定。
  maxBitrate: 1_500_000,
  maxFramerate: 15,
  degradationPreference: "maintain-resolution",
  contentHint: "motion",
  capture: { width: 1920, height: 1080, frameRate: 15, maxFrameRate: 20 },
};

const GROUP_CAMERA: VideoQualityProfile = {
  // mesh 群通话每个人都要给 N-1 个成员各发一路，单路不能按 1:1 的码率给。
  maxBitrate: 650_000,
  maxFramerate: 24,
  degradationPreference: "balanced",
  contentHint: "motion",
  capture: { width: 640, height: 360, frameRate: 24, maxFrameRate: 30 },
};

const GROUP_LOW_PERF: VideoQualityProfile = {
  maxBitrate: 420_000,
  maxFramerate: 20,
  degradationPreference: "balanced",
  contentHint: "motion",
  capture: { width: 640, height: 360, frameRate: 20, maxFrameRate: 24 },
};

const SCREEN: VideoQualityProfile = {
  // 屏幕上的文字/表格需要分辨率，宁可掉帧也不要糊；15fps 对共享足够。
  maxBitrate: 2_500_000,
  maxFramerate: 15,
  degradationPreference: "maintain-resolution",
  contentHint: "detail",
  capture: { width: 1920, height: 1080, frameRate: 15, maxFrameRate: 20 },
};

/** 通话音频的统一约束：移动端单声道 + AGC，避免对方听到忽大忽小。 */
export const CALL_AUDIO_CONSTRAINTS: MediaTrackConstraints = {
  echoCancellation: true,
  noiseSuppression: true,
  autoGainControl: true,
  channelCount: { ideal: 1 },
  sampleRate: { ideal: 48_000 },
};

/**
 * 在基础音频约束上按浏览器支持追加 `voiceIsolation`（人声隔离）。
 * 不支持时直接返回基础约束；约束失败时 getMedia 还有一层回退。
 */
export function callAudioConstraints(): MediaTrackConstraints {
  if (typeof navigator === "undefined") return CALL_AUDIO_CONSTRAINTS;
  try {
    const supported = navigator.mediaDevices?.getSupportedConstraints?.() as
      | Record<string, boolean>
      | undefined;
    if (supported?.voiceIsolation) {
      return { ...CALL_AUDIO_CONSTRAINTS, voiceIsolation: true } as MediaTrackConstraints;
    }
  } catch {
    // 老浏览器没有 getSupportedConstraints；用基础约束。
  }
  return { ...CALL_AUDIO_CONSTRAINTS };
}

/**
 * 音频发送参数：64 kbps Opus + 高优先级。
 *
 * 视频和音频抢带宽时，浏览器会先丢低优先级的视频；这里把音频标成 high，
 * 视频保持 low，避免声音断断续续/延迟飙升。部分 Safari 不接受 priority，
 * 失败时退回只设 maxBitrate。
 */
export async function applyAudioSenderQuality(
  sender: RTCRtpSender | null | undefined,
): Promise<boolean> {
  if (!sender?.track || sender.track.kind !== "audio") return false;
  try {
    const parameters = sender.getParameters();
    if (!parameters.encodings?.length) return false;
    for (const encoding of parameters.encodings) {
      encoding.maxBitrate = 64_000;
      encoding.priority = "high";
      encoding.networkPriority = "high";
    }
    await sender.setParameters(parameters);
    return true;
  } catch {
    try {
      const parameters = sender.getParameters();
      for (const encoding of parameters.encodings ?? []) {
        encoding.maxBitrate = 64_000;
      }
      await sender.setParameters(parameters);
      return true;
    } catch {
      return false;
    }
  }
}

/**
 * 接收端低延迟播放：把抖动缓冲压到最低。
 *
 * `playoutDelayHint` 单位是秒，`jitterBufferTarget` 单位是毫秒；Chrome 支持，
 * Safari 会忽略。网络抖动大时浏览器仍会自动回调，不会因为设为 0 就永久卡死。
 */
export function applyReceiverLowLatency(
  receiver: RTCRtpReceiver | null | undefined,
): void {
  if (!receiver) return;
  try {
    (receiver as RTCRtpReceiver & { playoutDelayHint?: number }).playoutDelayHint = 0;
  } catch {
    // 不支持就保持浏览器默认。
  }
  try {
    (receiver as RTCRtpReceiver & { jitterBufferTarget?: number }).jitterBufferTarget = 0;
  } catch {
    // 不支持就保持浏览器默认。
  }
}

/**
 * 读当前环境。参数可注入，方便 node:test 直接覆盖。
 *
 * `navigator.connection` 在 iOS Safari 不存在，所以省流判断是「有就用、没有就当正常」。
 */
export function readVideoEnvironment(overrides?: Partial<VideoEnvironment>): VideoEnvironment {
  if (overrides && overrides.mobile !== undefined && overrides.lowPerf !== undefined && overrides.constrainedNetwork !== undefined) {
    return overrides as VideoEnvironment;
  }
  const nav =
    typeof navigator !== "undefined"
      ? (navigator as Navigator & {
          connection?: {
            saveData?: boolean;
            effectiveType?: string;
            addEventListener?: (type: string, listener: () => void) => void;
          };
        })
      : null;
  const ua = nav?.userAgent ?? "";
  const touch =
    typeof navigator !== "undefined" && (navigator.maxTouchPoints ?? 0) > 0;
  const coarse =
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(pointer: coarse)").matches;
  const mobile =
    overrides?.mobile ??
    (/Android|iPhone|iPad|iPod|Mobile/i.test(ua) || (touch && coarse));
  const lowPerf =
    overrides?.lowPerf ??
    (typeof document !== "undefined" &&
      document.documentElement.dataset.perf === "low");
  const connection = nav?.connection;
  const effectiveType = connection?.effectiveType ?? "";
  const constrainedNetwork =
    overrides?.constrainedNetwork ??
    (Boolean(connection?.saveData) ||
      effectiveType === "slow-2g" ||
      effectiveType === "2g" ||
      effectiveType === "3g");
  return { mobile, lowPerf, constrainedNetwork };
}

/** 按场景/设备选质量档。 */
export function videoQualityProfile(
  env: VideoEnvironment,
  usage: VideoUsage,
): VideoQualityProfile {
  if (usage === "screen") return SCREEN;
  if (usage === "group-camera") {
    return env.lowPerf || env.constrainedNetwork ? GROUP_LOW_PERF : GROUP_CAMERA;
  }
  if (env.constrainedNetwork) return CONSTRAINED_CAMERA;
  if (env.mobile) return env.lowPerf ? MOBILE_LOW_PERF : MOBILE_CAMERA;
  return DESKTOP_CAMERA;
}

/**
 * 相机采集约束。
 *
 * 这里只给 `ideal`，不用 width/height 硬 `max`：手机竖屏时很多浏览器返回的是
 * 旋转后的 720×1280，`max: 720` 会直接 OverconstrainedError，通话退回完全
 * 不受控的分辨率。真正的高分辨率兜底放在 sender 的 scaleResolutionDownBy
 * （见 applyVideoSenderQuality），既能压住 1080p，又不会因为方向判断失败。
 * 帧率仍然给 `max`：30fps 是明确的性能上限，各浏览器都能接受。
 */
export function captureConstraintsForProfile(
  profile: VideoQualityProfile,
  env: VideoEnvironment,
  usage: "camera" | "group-camera" = "camera",
  portraitOverride?: boolean,
): MediaTrackConstraints {
  // 手机竖屏时请求竖屏采集（1080×1920），对方竖屏 cover 才能显示完整画面，
  // 而不是把 16:9 横屏画面裁成中间一条造成巨大放大/马赛克。
  const portrait =
    usage === "camera" &&
    (portraitOverride ??
      (env.mobile && typeof window !== "undefined" && window.innerHeight > window.innerWidth));
  const { width, height, frameRate, maxFrameRate } = profile.capture;
  return {
    width: { ideal: portrait ? height : width },
    height: { ideal: portrait ? width : height },
    frameRate: { ideal: frameRate, max: maxFrameRate },
    facingMode: "user",
  };
}

export function cameraCaptureConstraints(
  env: VideoEnvironment,
  usage: "camera" | "group-camera" = "camera",
  portraitOverride?: boolean,
): MediaTrackConstraints {
  return captureConstraintsForProfile(
    videoQualityProfile(env, usage),
    env,
    usage,
    portraitOverride,
  );
}

/** 屏幕共享约束：限制最高分辨率和帧率，避免 4K 屏把上行打满。 */
export function screenCaptureConstraints(): MediaTrackConstraints {
  const { width, height, frameRate, maxFrameRate } = SCREEN.capture;
  return {
    width: { ideal: width, max: width },
    height: { ideal: height, max: height },
    frameRate: { ideal: frameRate, max: maxFrameRate },
  };
}

/**
 * 把码率/帧率/降级策略写到 sender 上。
 *
 * 返回 false 表示 encoding 还没协商出来（例如 answer 还没 setLocalDescription），
 * 调用方可以在 connected / 下一轮再试；这不是错误，不要打断通话。
 */
export async function applyVideoSenderQuality(
  sender: RTCRtpSender | null | undefined,
  profile: VideoQualityProfile,
): Promise<boolean> {
  const track = sender?.track;
  if (!sender || !track || track.kind !== "video") return false;
  try {
    track.contentHint = profile.contentHint;
  } catch {
    // 老浏览器没有 contentHint，忽略。
  }
  try {
    const parameters = sender.getParameters();
    if (!parameters.encodings || parameters.encodings.length === 0) {
      return false;
    }
    // 把采集帧压到目标尺寸再编码：部分安卓机会无视 ideal 返回 1080p，
    // 竖屏时目标宽高要跟着旋转（1280×720 的目标在竖屏是 720×1280）。
    const settings = track.getSettings?.() ?? {};
    const sourceWidth = Number(settings.width) || 0;
    const sourceHeight = Number(settings.height) || 0;
    const portrait = sourceHeight > sourceWidth;
    const targetWidth = portrait ? profile.capture.height : profile.capture.width;
    const targetHeight = portrait ? profile.capture.width : profile.capture.height;
    const scale = Math.max(
      1,
      sourceWidth / Math.max(1, targetWidth),
      sourceHeight / Math.max(1, targetHeight),
    );
    for (const encoding of parameters.encodings) {
      encoding.active = true;
      encoding.maxBitrate = profile.maxBitrate;
      encoding.maxFramerate = profile.maxFramerate;
      encoding.scaleResolutionDownBy = Math.ceil(scale * 100) / 100;
    }
    parameters.degradationPreference = profile.degradationPreference;
    try {
      await sender.setParameters(parameters);
      return true;
    } catch {
      // 个别 Safari 版本不接受 maxFramerate / scaleResolutionDownBy；
      // 退回只设码率 + 降级策略，至少保住「不要再掉到 320×180」的核心收益。
      for (const encoding of parameters.encodings) {
        delete encoding.maxFramerate;
        delete encoding.scaleResolutionDownBy;
      }
      delete parameters.degradationPreference;
      await sender.setParameters(parameters);
      return true;
    }
  } catch {
    // 协商还没完成 / Safari 连 maxBitrate 都拒绝：等 connected 后重试。
    return false;
  }
}

/**
 * 对一条 PeerConnection 上所有已挂轨的视频 sender 应用质量档，并在协商未完成时
 * 做有限次重试（不无限定时器，避免挂断后还残留任务）。
 */
export function tuneVideoSenders(
  pc: RTCPeerConnection | null | undefined,
  profile: VideoQualityProfile,
  retries = 2,
): void {
  if (!pc || pc.signalingState === "closed") return;
  const senders = pc
    .getSenders()
    .filter((sender) => sender.track?.kind === "video");
  for (const sender of senders) {
    void applyVideoSenderQuality(sender, profile).then((ok) => {
      if (ok || retries <= 0) return;
      if (pc.signalingState === "closed") return;
      setTimeout(() => tuneVideoSenders(pc, profile, retries - 1), 700);
    });
  }
}

/**
 * 手机上从输入框直接点呼叫/接听时键盘还开着：先收起，通话浮层才能占满屏幕。
 * 这里只处理输入框/可编辑区，按钮失焦等其它情况不动。
 */
export function dismissMobileKeyboard(): void {
  if (typeof document === "undefined") return;
  const active = document.activeElement;
  if (
    active instanceof HTMLElement &&
    (active.tagName === "INPUT" ||
      active.tagName === "TEXTAREA" ||
      active.isContentEditable)
  ) {
    active.blur();
  }
}

/** 通话 getUserMedia 的完整约束（音频 + 视频/不视频）。 */
export function callMediaConstraints(
  env: VideoEnvironment,
  type: "audio" | "video",
  usage: "camera" | "group-camera" = "camera",
): MediaStreamConstraints {
  return {
    audio: callAudioConstraints(),
    video: type === "video" ? cameraCaptureConstraints(env, usage) : false,
  };
}
