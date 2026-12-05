import { useCallback, useEffect, useRef, useState } from "react";
import type { CallState, CallType, User } from "../types.ts";
import {
  ensureIceServersReady,
  getIceServers,
  getIceTransportPolicy,
  hasTurnRelay,
} from "../rtc.ts";
import type { VideoQualityProfile } from "../videoQuality.ts";
import {
  CALL_AUDIO_CONSTRAINTS,
  applyAudioSenderQuality,
  applyReceiverLowLatency,
  applyVideoSenderQuality,
  callMediaConstraints,
  captureConstraintsForProfile,
  dismissMobileKeyboard,
  readVideoEnvironment,
  screenCaptureConstraints,
  tuneVideoSenders,
  videoQualityProfile,
} from "../videoQuality.ts";

type Params = {
  me: User | null;
  enabled: boolean;
  /** 群通话是否正忙；忙的时候自动拒接 1:1 来电。 */
  busyRef: { current: boolean };
  send: (event: { type: string; [key: string]: unknown }) => void;
  onNotice: (text: string) => void;
};

/** 被叫正在通话/呼叫中：和「对方拒绝了通话」区分开，不能都显示成拒绝。 */
const BUSY_NOTICE = "对方忙，请稍后再拨";

/**
 * 1:1 视频自适应档位：先保 1080p，CPU/带宽持续吃紧时逐级降帧率，
 * 最后才退回 720p。目标是长通话不断线，而不是一直硬扛 1080p30。
 */
const ADAPTIVE_VIDEO_STEPS: VideoQualityProfile[] = [
  { maxBitrate: 4_000_000, maxFramerate: 30, degradationPreference: "maintain-resolution", contentHint: "motion", capture: { width: 1920, height: 1080, frameRate: 30, maxFrameRate: 30 } },
  { maxBitrate: 3_200_000, maxFramerate: 24, degradationPreference: "maintain-resolution", contentHint: "motion", capture: { width: 1920, height: 1080, frameRate: 24, maxFrameRate: 24 } },
  { maxBitrate: 2_500_000, maxFramerate: 20, degradationPreference: "maintain-resolution", contentHint: "motion", capture: { width: 1920, height: 1080, frameRate: 20, maxFrameRate: 20 } },
  { maxBitrate: 1_800_000, maxFramerate: 15, degradationPreference: "maintain-resolution", contentHint: "motion", capture: { width: 1920, height: 1080, frameRate: 15, maxFrameRate: 15 } },
  { maxBitrate: 1_600_000, maxFramerate: 30, degradationPreference: "balanced", contentHint: "motion", capture: { width: 1280, height: 720, frameRate: 30, maxFrameRate: 30 } },
  { maxBitrate: 1_000_000, maxFramerate: 20, degradationPreference: "balanced", contentHint: "motion", capture: { width: 1280, height: 720, frameRate: 20, maxFrameRate: 20 } },
];

function mediaError(error: unknown): string {
  if (error instanceof DOMException) {
    if (error.name === "NotAllowedError") return "你拒绝了摄像头/麦克风权限";
    if (error.name === "NotFoundError") return "没有找到可用的摄像头或麦克风";
    if (error.name === "NotReadableError") return "摄像头或麦克风被其他应用占用了";
    if (error.name === "AbortError") return "通话已结束";
  }
  if (error instanceof Error && error.message.includes("HTTPS")) {
    return error.message;
  }
  return "无法打开摄像头/麦克风";
}

/**
 * 找到视频发送器。媒体还没挂上时 sender.track 是 null，
 * 用 transceiver 的 receiver 类型兜底，共享屏幕后不需要重新协商。
 */
function videoSenderOf(pc: RTCPeerConnection | null | undefined): RTCRtpSender | undefined {
  if (!pc) return undefined;
  return (
    pc.getSenders().find((sender) => sender.track?.kind === "video") ??
    pc.getTransceivers().find((transceiver) => transceiver.receiver.track?.kind === "video")
      ?.sender
  );
}

function screenError(error: unknown): string {
  if (error instanceof DOMException) {
    if (error.name === "NotAllowedError") return "你取消了共享屏幕";
    if (error.name === "NotFoundError") return "没有找到可共享的屏幕或窗口";
    if (error.name === "NotReadableError") return "无法读取屏幕画面，可能被系统权限拦截";
    if (error.name === "AbortError") return "共享屏幕已结束";
  }
  if (error instanceof Error && error.message.includes("HTTPS")) {
    return error.message;
  }
  return "无法共享屏幕";
}

/**
 * 方案 D：主叫本地预生成 callId（格式必须和服务端校验一致：call_<uuid>）。
 * 生成后可以不等服务端回 call:ringing 就发 offer，省掉一个 WS RTT。
 */
function newClientCallId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `call_${crypto.randomUUID()}`;
  }
  // 极老浏览器兜底：拼一个同样符合 call_<uuid v4> 格式的 id。
  const hex = () => Math.floor(Math.random() * 16).toString(16);
  const block = (length: number) => Array.from({ length }, hex).join("");
  const variant = "89ab"[Math.floor(Math.random() * 4)];
  return `call_${block(8)}-${block(4)}-4${block(3)}-${variant}${block(3)}-${block(12)}`;
}

/**
 * 通话提速方案开关（默认方案 B/early；安全模式可关）：
 * - 默认（无参数、`?callmode=early`、或没把 localStorage 设成 "safe"）→ 方案 B（预连接）；
 * - URL `?callmode=safe` 或 localStorage["paopao:call-mode"]="safe" → 方案 A（安全模式）。
 *
 * 方案 B 会在被叫点击接听前就完成 ICE/DTLS 握手（被叫 IP 会提前暴露给主叫）；
 * 设置里的「极速接通」开关就是写这个 localStorage key（关 = "safe"）。
 * 新旧客户端混合时靠能力门控（call:incoming.early）自动回退方案 A。
 */
function isEarlyCallMode(): boolean {
  if (typeof window === "undefined") return true;
  try {
    const params = new URLSearchParams(window.location.search);
    if (params.has("callmode")) {
      return params.get("callmode") !== "safe";
    }
    return window.localStorage.getItem("paopao:call-mode") !== "safe";
  } catch {
    // location / localStorage 不可用（隐私模式等）时保持默认的方案 B。
    return true;
  }
}

export function useCall({ me, enabled, busyRef, send, onNotice }: Params) {
  const [call, setCallState] = useState<CallState | null>(null);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const [muted, setMuted] = useState(false);
  const [cameraOff, setCameraOff] = useState(false);
  const [screenStream, setScreenStream] = useState<MediaStream | null>(null);
  const [screenSharing, setScreenSharing] = useState(false);
  const [remoteSharing, setRemoteSharing] = useState(false);

  const callRef = useRef<CallState | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localRef = useRef<MediaStream | null>(null);
  const screenRef = useRef<MediaStream | null>(null);
  const screenStarting = useRef(false);
  const pendingIce = useRef<RTCIceCandidateInit[]>([]);
  const ringTimer = useRef<number | null>(null);
  /** 服务端给的响铃截止时间（call:ringing.ringExpiresAt；旧服务端为空）。 */
  const ringDeadline = useRef<number | null>(null);
  /** 对方接听后迟迟没等到 answer（早先的 offer 丢了）时的补发计时器。 */
  const reofferTimer = useRef<number | null>(null);
  const offerNudged = useRef(false);
  const endTimer = useRef<number | null>(null);
  const acceptingRef = useRef(false);
  /** 一次通话的媒体令牌；挂断后让迟到的 getUserMedia 结果直接作废。 */
  const mediaSession = useRef(0);
  const mediaPromise = useRef<Promise<MediaStream> | null>(null);
  const offerPromise = useRef<Promise<void> | null>(null);
  const offerSent = useRef(false);
  /** 被叫在点接听前就可能收到 offer，先缓存，绝不提前开摄像头。 */
  const pendingOffer = useRef<RTCSessionDescriptionInit | null>(null);
  const acceptingOffer = useRef(false);
  const acceptedSent = useRef(false);
  const mediaFailureHandled = useRef(false);
  /** 网络断开后只做一次 ICE restart，避免反复重协商。 */
  const iceRestarted = useRef(false);
  /** connectionState=disconnected 的恢复计时器（长通话切网/弱网）。 */
  const disconnectTimer = useRef<number | null>(null);
  /** 自适应画质档位：0=1080p30，越大越保守。 */
  const qualityStep = useRef(0);
  const qualityBadSamples = useRef(0);
  const qualityAdjusted = useRef(false);
  /** 这通电话是否真的收到过 relay 候选；用来区分「中继慢」和「中继不可达」。 */
  const seenRelayCandidate = useRef(false);
  /** 方案 A：被叫在振铃阶段预先算好的 answer（点接听后直接回传，不再等 SDP）。 */
  const prebuiltAnswer = useRef<RTCSessionDescriptionInit | null>(null);
  /** 方案 B：预协商好的 answer 是否已经在振铃阶段发给主叫（接听时不再重复发）。 */
  const prebuiltAnswerSent = useRef(false);
  /**
   * 对端主叫是否支持 early 预连接（`call:incoming.early === true`）。
   * 旧服务端/旧客户端不带这个字段 → false，被叫自动回退方案 A，避免新旧混合出问题。
   */
  const remoteEarlyOk = useRef(false);
  /** 预协商进行中的任务；用户「秒接」时要先等它收尾。 */
  const prebuildPromise = useRef<Promise<void> | null>(null);
  /** 预协商期间收集到的本端 ICE 候选：点接听前不发（隐私），接听后统一补发。 */
  const prebuiltIce = useRef<RTCIceCandidateInit[]>([]);
  /** 预协商期间收到的远端轨：未接听前不挂到界面，避免提前放对方声音/画面。 */
  const prebuiltRemoteTracks = useRef(new Map<string, MediaStreamTrack>());
  /** 方案 D：提前发的 offer 因对方离线/服务端回退 callId 作废，接听后要 ICE restart 重发。 */
  const offerNeedsIceRestart = useRef(false);

  const sendRef = useRef(send);
  const noticeRef = useRef(onNotice);
  const meRef = useRef(me);
  const enabledRef = useRef(enabled);
  sendRef.current = send;
  noticeRef.current = onNotice;
  meRef.current = me;
  enabledRef.current = enabled;

  const commit = useCallback((next: CallState | null) => {
    callRef.current = next;
    setCallState(next);
  }, []);

  const cleanupMedia = useCallback(() => {
    if (ringTimer.current) window.clearTimeout(ringTimer.current);
    ringTimer.current = null;
    ringDeadline.current = null;
    if (reofferTimer.current) window.clearTimeout(reofferTimer.current);
    reofferTimer.current = null;
    offerNudged.current = false;
    if (endTimer.current) window.clearTimeout(endTimer.current);
    endTimer.current = null;
    if (disconnectTimer.current) window.clearTimeout(disconnectTimer.current);
    disconnectTimer.current = null;
    qualityStep.current = 0;
    qualityBadSamples.current = 0;
    qualityAdjusted.current = false;
    localRef.current?.getTracks().forEach((track) => track.stop());
    localRef.current = null;
    setLocalStream(null);
    const screen = screenRef.current;
    screenRef.current = null;
    screen?.getTracks().forEach((track) => {
      track.onended = null;
      track.stop();
    });
    setScreenStream(null);
    setScreenSharing(false);
    setRemoteSharing(false);
    screenStarting.current = false;
    pcRef.current?.close();
    pcRef.current = null;
    pendingIce.current = [];
    acceptingRef.current = false;
    mediaSession.current += 1;
    mediaPromise.current = null;
    offerPromise.current = null;
    offerSent.current = false;
    pendingOffer.current = null;
    acceptingOffer.current = false;
    acceptedSent.current = false;
    mediaFailureHandled.current = false;
    iceRestarted.current = false;
    seenRelayCandidate.current = false;
    prebuiltAnswer.current = null;
    prebuiltAnswerSent.current = false;
    remoteEarlyOk.current = false;
    prebuildPromise.current = null;
    prebuiltIce.current = [];
    prebuiltRemoteTracks.current.clear();
    offerNeedsIceRestart.current = false;
    setRemoteStream(null);
  }, []);

  const finish = useCallback(
    (error?: string) => {
      const current = callRef.current;
      cleanupMedia();
      if (!current) return;
      commit({ ...current, status: error ? "failed" : "ended", error });
      endTimer.current = window.setTimeout(() => {
        if (callRef.current?.status === "ended" || callRef.current?.status === "failed") {
          commit(null);
        }
      }, 1600);
    },
    [cleanupMedia, commit],
  );

  /**
   * 主叫响铃超时兜底。
   *
   * 服务端到点会发 call:ended(timeout) 并写「未接」通话记录；客户端这里只是
   * 兜底（服务端重启 / 信令丢失），所以故意比响铃截止时间晚 6 秒触发：
   * 服务端 5 秒扫一轮，抢在它前面发 call:end 会把「未接听」记录写成「已取消」。
   */
  const armRingTimeout = useCallback(
    (expiresAt: number | null) => {
      if (ringTimer.current) window.clearTimeout(ringTimer.current);
      ringTimer.current = null;
      const deadline =
        expiresAt && Number.isFinite(expiresAt) && expiresAt > Date.now()
          ? expiresAt
          : Date.now() + 60_000;
      ringDeadline.current = deadline;
      ringTimer.current = window.setTimeout(() => {
        ringTimer.current = null;
        const current = callRef.current;
        if (current?.status !== "calling" && current?.status !== "ringing") return;
        sendRef.current({ type: "call:end", callId: current.id ?? "" });
        finish("对方没有接听");
      }, Math.max(1_000, deadline - Date.now() + 6_000));
    },
    [finish],
  );

  const getMedia = useCallback(async (type: CallType) => {
    if (!window.isSecureContext) {
      throw new Error(
        "通话需要 HTTPS 地址：当前是 HTTP 局域网地址，浏览器禁止使用摄像头/麦克风",
      );
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error("当前浏览器不支持音视频通话");
    }
    const session = mediaSession.current;
    const env = readVideoEnvironment();
    // 720p24 而不是「720p 起步、帧率随相机默认」：手机编码器稳定，
    // 对方收到的帧率/清晰度不会被发热和上行拥塞拖到 320×180。
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia(
        callMediaConstraints(env, type, "camera"),
      );
    } catch (error) {
      // 个别安卓前置摄像头没有精确的 1280×720 / 640×360 模式，硬上限会抛
      // OverconstrainedError。宁可退回浏览器自选分辨率，也不能让通话打不开。
      if (
        type === "video" &&
        error instanceof DOMException &&
        (error.name === "OverconstrainedError" ||
          error.name === "ConstraintNotSatisfiedError")
      ) {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: CALL_AUDIO_CONSTRAINTS,
          video: { facingMode: "user" },
        });
      } else {
        throw error;
      }
    }
    if (session !== mediaSession.current || !callRef.current) {
      for (const track of stream.getTracks()) track.stop();
      throw new DOMException("通话已结束", "AbortError");
    }
    localRef.current = stream;
    setLocalStream(stream);
    return stream;
  }, []);

  /**
   * 同一通电话只申请一次摄像头/麦克风。
   * 呼叫方在按下按钮时就开始申请，和振铃并行；这样对方点接听后
   * 不用再等呼叫方打开设备，才发 offer。
   */
  const ensureMedia = useCallback(
    (type: CallType): Promise<MediaStream> => {
      if (localRef.current) return Promise.resolve(localRef.current);
      if (!mediaPromise.current) {
        const task = getMedia(type);
        mediaPromise.current = task;
        void task.catch(() => {
          if (mediaPromise.current === task) mediaPromise.current = null;
        });
      }
      return mediaPromise.current as Promise<MediaStream>;
    },
    [getMedia],
  );

  /**
   * 连接中途断了（切换 Wi-Fi/流量、NAT 映射过期）时做一次 ICE restart。
   * 只有主叫负责重新发 offer；被叫收到重协商 offer 会走正常的 answer 流程。
   */
  const restartIce = useCallback(async (pc: RTCPeerConnection) => {
    const live = callRef.current;
    if (
      !live?.id ||
      live.direction !== "outgoing" ||
      live.status === "ended" ||
      live.status === "failed" ||
      iceRestarted.current
    ) {
      return;
    }
    iceRestarted.current = true;
    noticeRef.current("网络连接中断，正在尝试重新连接…");
    try {
      const offer = await pc.createOffer({ iceRestart: true });
      await pc.setLocalDescription(offer);
      const after = callRef.current;
      if (
        !after?.id ||
        after.id !== live.id ||
        after.status === "ended" ||
        after.status === "failed"
      ) {
        return;
      }
      sendRef.current({
        type: "webrtc:offer",
        callId: live.id,
        sdp: pc.localDescription,
      });
    } catch {
      // 重连失败就交给接通看门狗结束，不把用户永远留在「正在接通」。
    }
  }, []);

  /** 把本地音视频轨挂到已协商的 transceiver 的 sender 上，不需要重新协商。 */
  const attachLocalMedia = useCallback((pc: RTCPeerConnection, stream: MediaStream) => {
    const tracks = stream.getTracks();
    const screen =
      screenRef.current?.getVideoTracks().find((track) => track.readyState === "live") ?? null;
    const videoProfile = videoQualityProfile(
      readVideoEnvironment(),
      screen ? "screen" : "camera",
    );
    const pending: Promise<unknown>[] = [];
    for (const transceiver of pc.getTransceivers()) {
      const kind = transceiver.receiver.track?.kind;
      if (!kind) continue;
      // 屏幕共享期间重新协商时，sender 上已经是屏幕轨，不能再被本地摄像头轨覆盖。
      const track =
        kind === "video" && screen ? screen : tracks.find((item) => item.kind === kind);
      if (!track || transceiver.sender.track === track) continue;
      // replaceTrack 是异步的：必须等它完成后再设 maxBitrate/帧率，
      // 否则 sender 上还是旧轨（甚至 null），setParameters 会被浏览器忽略。
      pending.push(
        transceiver.sender.replaceTrack(track).catch(() => undefined),
      );
    }
    // sender 就绪后统一写码率/帧率 + 音频优先级；协商没完成时 tuneVideoSenders 会重试。
    const apply = () => {
      tuneVideoSenders(pc, videoProfile);
      for (const sender of pc.getSenders()) {
        if (sender.track?.kind === "audio") void applyAudioSenderQuality(sender);
      }
    };
    if (pending.length) void Promise.all(pending).then(apply);
    else apply();
  }, []);

  const ensureLocalMedia = useCallback(
    async (pc: RTCPeerConnection, type: CallType): Promise<MediaStream> => {
      const stream = await ensureMedia(type);
      attachLocalMedia(pc, stream);
      return stream;
    },
    [attachLocalMedia, ensureMedia],
  );

  const createPeer = useCallback(
    (
      callId: string,
      type: CallType,
      /**
       * offer：主叫，先建好 audio/video transceiver 再 createOffer；
       * answer：被叫，必须等 setRemoteDescription(offer) 按 m-line 创建 transceiver。
       *
       * 被叫如果提前 addTransceiver，Chromium 会在 setRemoteDescription 时
       * 额外创建一遍（实测 2 条变 4 条：两条没 mid、两条有 mid）。多余的
       * sender 仍会被 attachLocalMedia 挂上摄像头，videoSenderOf 也会优先
       * 拿到这条没协商的 sender，屏幕共享/码率参数就全写到废 sender 上了。
       */
      role: "offer" | "answer" = "offer",
    ) => {
      if (typeof RTCPeerConnection === "undefined") {
        throw new Error("当前浏览器不支持 WebRTC 通话");
      }
      const pc = new RTCPeerConnection({
        // 每次建连都取最新配置：服务端可能刚下发 TURN 凭证。
        iceServers: getIceServers(),
        // 方案 C（网络诊断/bench）：?ice=relay 时强制走 TURN 中继；
        // 默认返回 undefined，不加这个字段，用户行为不变。
        ...(getIceTransportPolicy()
          ? { iceTransportPolicy: getIceTransportPolicy() }
          : {}),
        // 提前收集候选，等对方接听时能更快开始连通性检查。
        iceCandidatePoolSize: 4,
      });
      if (role === "offer") {
        // 主叫先把收发方向建好，SDP/ICE 立刻开始；摄像头/麦克风就绪后再用
        // replaceTrack 挂上同一条 sender，不需要重新协商，也不用让接通等设备启动。
        pc.addTransceiver("audio", { direction: "sendrecv" });
        if (type === "video") {
          pc.addTransceiver("video", { direction: "sendrecv" });
        }
      }
      pc.onicecandidate = (event) => {
        if (!event.candidate) return;
        if (event.candidate.type === "relay") seenRelayCandidate.current = true;
        // 方案 D 时 callId 可能被服务端回退/覆盖，始终按当前通话状态里的 id 发。
        const liveId = callRef.current?.id ?? callId;
        // 方案 A 隐私：被叫还没点接听时，不把本端网络候选发给主叫，先缓存，
        // 接听后由 flushPrebuiltIce 统一补发。
        // 方案 B（early）且对端也支持 early：候选在振铃阶段就发，让主叫提前完成 ICE/DTLS。
        if (
          !(isEarlyCallMode() && remoteEarlyOk.current) &&
          callRef.current?.direction === "incoming" &&
          !acceptedSent.current
        ) {
          prebuiltIce.current.push(event.candidate.toJSON());
          return;
        }
        sendRef.current({
          type: "webrtc:ice",
          callId: liveId,
          candidate: event.candidate.toJSON(),
        });
      };
      pc.ontrack = (event) => {
        // 接收端低延迟播放：音频/视频都尽量压低抖动缓冲。
        applyReceiverLowLatency(event.receiver);
        // 方案 A：预协商可能比点接听更早收到远端轨；未接听前先缓存，
        // 否则会在响铃界面里提前放出对方的声音/画面。
        // 方案 B 且对端支持 early：不缓存远端轨（对方接听前也不会挂本地轨，没有真实媒体）。
        if (
          !(isEarlyCallMode() && remoteEarlyOk.current) &&
          callRef.current?.direction === "incoming" &&
          !acceptedSent.current
        ) {
          prebuiltRemoteTracks.current.set(event.track.kind, event.track);
          return;
        }
        // 走 transceiver + replaceTrack 时 track 没有绑定 MediaStream，
        // 这里把音频/视频合成同一路远程流，避免后到的轨覆盖先到的轨。
        setRemoteStream((previous) => {
          const tracks = new Map<string, MediaStreamTrack>();
          for (const track of previous?.getTracks() ?? []) {
            tracks.set(track.kind, track);
          }
          tracks.set(event.track.kind, event.track);
          return new MediaStream([...tracks.values()]);
        });
      };
      pc.onconnectionstatechange = () => {
        if (pc.connectionState === "connected") {
          // 协商完成后编码参数才最终生效：这里再补一次，覆盖「先挂轨、
          // 后 setRemoteDescription」以及 Safari 在协商前拒绝 setParameters 的情况。
          tuneVideoSenders(
            pc,
            videoQualityProfile(
              readVideoEnvironment(),
              screenRef.current ? "screen" : "camera",
            ),
          );
          for (const sender of pc.getSenders()) {
            if (sender.track?.kind === "audio") void applyAudioSenderQuality(sender);
          }
          const current = callRef.current;
          // 方案 A：被叫预协商把 ICE/DTLS 提前握好时，用户还没点接听，
          // 界面必须停在「来电」，不能提前显示「通话中」。
          // 方案 B：主叫在收到 call:accepted 前（status 还是 calling/ringing）、
          // 被叫在点接听前，即使预连接已 connected 也保持呼叫/来电界面。
          const waitingAccept =
            current &&
            ((current.direction === "incoming" && !acceptedSent.current) ||
              (current.direction === "outgoing" && current.status !== "connecting"));
          if (current && !waitingAccept && current.status !== "active") {
            commit({ ...current, status: "active", startedAt: Date.now() });
          }
        }
        if (pc.connectionState === "disconnected") {
          // 长通话切 Wi-Fi/流量时先进入 disconnected；给 5 秒自愈窗口，
          // 期间若恢复就取消计时器，不要立刻结束通话。
          const live = callRef.current;
          if (!live || live.status === "ended" || live.status === "failed") return;
          if (disconnectTimer.current) return;
          disconnectTimer.current = window.setTimeout(() => {
            disconnectTimer.current = null;
            if (pc.connectionState !== "disconnected" && pc.connectionState !== "failed") {
              return;
            }
            const after = callRef.current;
            if (!after || after.status === "ended" || after.status === "failed") return;
            if (after.direction === "outgoing" && !iceRestarted.current) {
              void restartIce(pc);
            } else {
              noticeRef.current("网络不稳定，正在尝试恢复通话…");
            }
          }, 5_000);
          return;
        }
        if (disconnectTimer.current) {
          window.clearTimeout(disconnectTimer.current);
          disconnectTimer.current = null;
        }
        if (pc.connectionState === "failed") {
          const live = callRef.current;
          // 方案 A：响铃阶段的预协商连接失败不算这通来电失败（用户还没接听，
          // 主叫可能也还没送候选）；等接听后由主叫的 ICE restart/接通看门狗兜底。
          if (live?.direction === "incoming" && !acceptedSent.current) return;
          if (live?.direction === "outgoing" && !iceRestarted.current) {
            void restartIce(pc);
            return;
          }
          finish("通话连接失败");
        }
      };
      pc.oniceconnectionstatechange = () => {
        if (pc.iceConnectionState !== "failed") return;
        const live = callRef.current;
        if (!live || live.status === "ended" || live.status === "failed") return;
        // 响铃阶段的预协商连接失败不结束来电（原因同上）。
        if (live.direction === "incoming" && !acceptedSent.current) return;
        if (live.direction === "outgoing" && !iceRestarted.current) {
          void restartIce(pc);
          return;
        }
        finish("通话连接失败");
      };
      // 方案 B（early）：媒体只在接听后挂到 sender（未接听前不发送音视频），
      // 所以这里不自动 attach；方案 A 保持原来的「设备就绪就挂上」。
      if (!isEarlyCallMode() && localRef.current) {
        attachLocalMedia(pc, localRef.current);
      }
      pcRef.current = pc;
      return pc;
    },
    [attachLocalMedia, commit, finish, restartIce],
  );

  const flushIce = useCallback(async (pc: RTCPeerConnection) => {
    if (!pc.remoteDescription) return;
    for (const candidate of pendingIce.current.splice(0)) {
      try {
        await pc.addIceCandidate(candidate);
      } catch {
        // Ignore candidates that arrive after the connection is torn down.
      }
    }
  }, []);

  /** 方案 A：点接听后，把预协商期间缓存的远端轨挂到界面（此前保持响铃界面）。 */
  const publishPrebuiltRemoteTracks = useCallback(() => {
    const tracks = [...prebuiltRemoteTracks.current.values()];
    prebuiltRemoteTracks.current.clear();
    if (!tracks.length) return;
    setRemoteStream((previous) => {
      const merged = new Map<string, MediaStreamTrack>();
      for (const track of previous?.getTracks() ?? []) merged.set(track.kind, track);
      for (const track of tracks) merged.set(track.kind, track);
      return new MediaStream([...merged.values()]);
    });
  }, []);

  /** 方案 A：点接听后，把预协商期间缓存的 ICE 候选按原顺序补发给主叫。 */
  const flushPrebuiltIce = useCallback(() => {
    const callId = callRef.current?.id;
    const candidates = prebuiltIce.current.splice(0);
    if (!callId) return;
    for (const candidate of candidates) {
      sendRef.current({ type: "webrtc:ice", callId, candidate });
    }
  }, []);

  const failOutgoing = useCallback(
    (error: unknown) => {
      const current = callRef.current;
      if (
        !current ||
        current.direction !== "outgoing" ||
        current.status === "ended" ||
        current.status === "failed" ||
        mediaFailureHandled.current
      ) {
        return;
      }
      mediaFailureHandled.current = true;
      const message = mediaError(error);
      noticeRef.current(message);
      sendRef.current({ type: "call:end", callId: current.id ?? "" });
      finish(message);
    },
    [finish],
  );

  /**
   * 呼叫方在振铃阶段就准备好 offer：
   * - 摄像头/麦克风从按下呼叫按钮时开始申请，不再等对方接听；
   * - 拿到 callId 后立刻 createOffer + setLocalDescription，把 offer 提前放到对方；
   * - 对方接听时只需开自己的设备、setRemote、answer，少了一整段串行等待。
   */
  const prepareOffer = useCallback(
    (callId: string): Promise<void> => {
      if (offerSent.current) return Promise.resolve();
      if (offerPromise.current) return offerPromise.current;

      const task = (async () => {
        const current = callRef.current;
        if (
          !current ||
          current.id !== callId ||
          current.direction !== "outgoing" ||
          current.status === "ended" ||
          current.status === "failed"
        ) {
          return;
        }
        // 先确保 ICE/TURN 配置已经拉过：createPeer 是同步的，
        // 登录预热和点通话并行时不能拿默认 STUN 建连。
        await ensureIceServersReady();
        // 不再等摄像头/麦克风：先建 transceiver、发 offer、开始 ICE。
        const pc = pcRef.current ?? createPeer(callId, current.type, "offer");
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);

        const after = callRef.current;
        if (
          !after ||
          after.id !== callId ||
          after.status === "ended" ||
          after.status === "failed" ||
          offerSent.current
        ) {
          return;
        }
        offerSent.current = true;
        sendRef.current({
          type: "webrtc:offer",
          callId,
          sdp: pc.localDescription,
        });
        // 媒体在后台启动，就绪后 replaceTrack 挂上去；失败则由 failOutgoing 结束通话。
        // 方案 B（early）：只启动设备、暂不挂轨（未接听前不发送音视频），
        // 等 call:accepted 后再把轨道挂到 sender 上。
        if (isEarlyCallMode()) {
          await ensureMedia(current.type);
        } else {
          await ensureLocalMedia(pc, current.type);
        }
      })();

      const guarded = task.catch((error) => {
        failOutgoing(error);
      });
      offerPromise.current = guarded;
      void guarded.finally(() => {
        if (offerPromise.current === guarded) offerPromise.current = null;
      });
      return guarded;
    },
    [createPeer, ensureLocalMedia, failOutgoing],
  );

  /**
   * 对方接听后迟迟没等到 answer 时补发一次 offer。
   *
   * 典型场景：对方在线时收到了来电、随后页面断开又在响铃期内重连（服务端
   * 补送 call:incoming）。主叫早先发出的 offer/ICE 在对方离线期间已经丢了，
   * 只等 call:accepted 不会重发，双方会一直卡在「正在接通」直到看门狗失败。
   * 这里用 ICE restart 重新生成 offer 和候选；1.5s 内正常接听的通话不受影响。
   */
  const nudgeOffer = useCallback((callId: string) => {
    if (reofferTimer.current) window.clearTimeout(reofferTimer.current);
    if (offerNudged.current) return;
    reofferTimer.current = window.setTimeout(() => {
      reofferTimer.current = null;
      void (async () => {
        const live = callRef.current;
        if (!live || live.id !== callId || live.direction !== "outgoing") return;
        if (live.status !== "connecting") return;
        const pc = pcRef.current;
        // 已经收到 answer、或者首轮 offer 还没发出去：不需要补发。
        if (!pc || pc.remoteDescription || !offerSent.current) return;
        offerNudged.current = true;
        try {
          const offer = await pc.createOffer({ iceRestart: true });
          const after = callRef.current;
          if (!after || after.id !== callId || after.status !== "connecting") return;
          if (pc.remoteDescription) return;
          await pc.setLocalDescription(offer);
          sendRef.current({
            type: "webrtc:offer",
            callId,
            sdp: pc.localDescription,
          });
        } catch {
          // 补发失败交给接通看门狗结束，不把用户永远留在「正在接通」。
        }
      })();
    }, 1_500);
  }, []);

  /**
   * 方案 D：本端提前发的 offer 可能已经作废（对方离线时服务端转发不出去，
   * 或服务端回退了自己的 callId 让旧 offer 被丢弃）。这里用 ICE restart 重新
   * 生成 offer 和候选，再按最终 callId 发一次，保证接听前被叫仍能收到 offer。
   */
  const reissueOffer = useCallback(
    async (callId: string) => {
      // 等上一轮 createOffer 收尾，避免两处同时操作同一个 PeerConnection。
      const inFlight = offerPromise.current;
      if (inFlight) {
        try {
          await inFlight;
        } catch {
          // 首轮失败已经由 failOutgoing 处理。
        }
      }
      const live = callRef.current;
      const pc = pcRef.current;
      if (!live || live.id !== callId || live.direction !== "outgoing") return;
      if (live.status === "ended" || live.status === "failed") return;
      if (!pc) {
        // 本地还没建好连接：走正常流程即可。
        void prepareOffer(callId);
        return;
      }
      try {
        const offer = await pc.createOffer({ iceRestart: true });
        await pc.setLocalDescription(offer);
        const after = callRef.current;
        if (
          !after ||
          after.id !== callId ||
          after.status === "ended" ||
          after.status === "failed"
        ) {
          return;
        }
        offerSent.current = true;
        sendRef.current({
          type: "webrtc:offer",
          callId,
          sdp: pc.localDescription,
        });
      } catch {
        // 补发失败交给接通看门狗结束，不把用户永远留在「正在接通」。
      }
    },
    [prepareOffer],
  );

  /**
   * 方案 A：被叫在振铃阶段就预协商（不申请摄像头/麦克风）。
   *
   * 收到 offer 后立刻 createPeer → setRemoteDescription → answer → setLocalDescription，
   * 把 SDP 和本端候选提前准备好；点接听时直接回传 answer，省掉接听后一整段
   * 串行 SDP/候选收集时间。本端候选与远端画面在未接听前一律不发/不挂界面。
   */
  const prebuildAnswer = useCallback(
    (sdp: RTCSessionDescriptionInit): Promise<void> => {
      if (acceptedSent.current) return Promise.resolve();
      const current = callRef.current;
      if (
        !current?.id ||
        current.direction !== "incoming" ||
        current.status === "ended" ||
        current.status === "failed"
      ) {
        return Promise.resolve();
      }
      // 已经有一段预协商在跑：把最新 offer 排队，跑完后再覆盖，绝不并发。
      if (prebuildPromise.current) {
        pendingOffer.current = sdp;
        return prebuildPromise.current;
      }

      const run = async (offer: RTCSessionDescriptionInit) => {
        const live = callRef.current;
        if (!live?.id || live.direction !== "incoming" || acceptedSent.current) return;
        await ensureIceServersReady();
        const pc = pcRef.current ?? createPeer(live.id, live.type, "answer");
        await pc.setRemoteDescription(offer);
        await flushIce(pc);
        // 和点接听后的 answer 路径一致：补成 sendrecv，设备就绪后 replaceTrack。
        for (const transceiver of pc.getTransceivers()) {
          if (!transceiver.receiver.track?.kind) continue;
          if (transceiver.direction === "recvonly") {
            transceiver.direction = "sendrecv";
          }
        }
        const answer = await pc.createAnswer();
        // 重新生成 answer 后（重复 offer / ICE restart），上一代候选作废，
        // 只保留这一版 answer 收集到的候选；第一次预协商时保留候选池里的候选。
        if (prebuiltAnswer.current) prebuiltIce.current = [];
        await pc.setLocalDescription(answer);
        prebuiltAnswer.current = pc.localDescription;
        // 方案 B（early）：预协商完成立刻把 answer 发给主叫（本端候选在
        // onicecandidate 里也会直接发），让主叫在振铃阶段就完成 ICE/DTLS；
        // 点接听时不再重复发。只有「本端 early + 对端也支持 early」才提前发，
        // 新旧客户端混合时对端会回退方案 A（缓存到接听）。
        if (isEarlyCallMode() && remoteEarlyOk.current && !acceptedSent.current) {
          prebuiltAnswerSent.current = true;
          sendRef.current({
            type: "webrtc:answer",
            callId: live.id,
            sdp: prebuiltAnswer.current,
          });
        }
      };

      const task = (async () => {
        let latestOffer = sdp;
        try {
          await run(latestOffer);
          // 预协商期间又来了一版 offer（重复 offer / ICE restart）：覆盖旧的。
          let queued = pendingOffer.current;
          while (queued && !acceptedSent.current) {
            pendingOffer.current = null;
            latestOffer = queued;
            await run(queued);
            queued = pendingOffer.current;
          }
        } catch {
          // 预协商失败不能影响来电：清掉半成品，点接听时回退到原来的路径。
          if (pcRef.current) {
            pcRef.current.close();
            pcRef.current = null;
          }
          pendingIce.current = [];
          prebuiltIce.current = [];
          prebuiltAnswer.current = null;
          prebuiltAnswerSent.current = false;
          const live = callRef.current;
          if (live?.id && live.direction === "incoming" && !acceptedSent.current) {
            // 回退时用「最后收到的那版 offer」，不能拿已经作废的旧 offer 重新 answer。
            pendingOffer.current = latestOffer;
          }
        } finally {
          prebuildPromise.current = null;
        }
      })();
      prebuildPromise.current = task;
      return task;
    },
    [createPeer, flushIce],
  );

  /**
   * 被叫侧处理 offer。点接听前只缓存，不打开设备；
   * 接听后先 setRemote/answer，媒体在后台启动再 replaceTrack。
   */
  const applyRemoteOffer = useCallback(
    async (sdp: RTCSessionDescriptionInit): Promise<void> => {
      const current = callRef.current;
      if (
        !current ||
        !current.id ||
        current.direction !== "incoming" ||
        !acceptedSent.current
      ) {
        pendingOffer.current = sdp;
        return;
      }
      if (current.status === "ended" || current.status === "failed") return;
      if (acceptingOffer.current) {
        pendingOffer.current = sdp;
        return;
      }

      acceptingOffer.current = true;
      try {
        const live = callRef.current;
        if (!live?.id || live.direction !== "incoming" || !acceptedSent.current) {
          pendingOffer.current = sdp;
          return;
        }
        await ensureIceServersReady();
        const pc = pcRef.current ?? createPeer(live.id, live.type, "answer");
        await pc.setRemoteDescription(sdp);
        await flushIce(pc);
        // answer 里先声明 sendrecv，设备就绪后再 replaceTrack；接通不用等摄像头。
        for (const transceiver of pc.getTransceivers()) {
          if (!transceiver.receiver.track?.kind) continue;
          if (transceiver.direction === "recvonly") {
            transceiver.direction = "sendrecv";
          }
        }
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        sendRef.current({
          type: "webrtc:answer",
          callId: live.id,
          sdp: pc.localDescription,
        });
        await ensureLocalMedia(pc, live.type);
      } catch (error) {
        const live = callRef.current;
        if (!live || live.status === "ended" || live.status === "failed") return;
        noticeRef.current(mediaError(error));
        // 协商/媒体失败要主动结束，否则对方会一直停在「正在接通」。
        if (live.id) sendRef.current({ type: "call:end", callId: live.id });
        finish("通话连接失败");
      } finally {
        acceptingOffer.current = false;
        const queued = pendingOffer.current;
        const live = callRef.current;
        if (
          queued &&
          live?.direction === "incoming" &&
          acceptedSent.current &&
          live.status !== "ended" &&
          live.status !== "failed"
        ) {
          pendingOffer.current = null;
          void applyRemoteOffer(queued);
        }
      }
    },
    [createPeer, ensureLocalMedia, finish, flushIce],
  );

  const startCall = useCallback(
    async (peer: User, conversationId: string, type: CallType) => {
      if (!enabledRef.current) {
        noticeRef.current("连接还没有准备好，请稍后再试");
        return;
      }
      if (callRef.current || busyRef.current) {
        noticeRef.current("你正在通话中");
        return;
      }
      if (!meRef.current) return;
      if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
        noticeRef.current(
          "通话需要 HTTPS 地址：当前是 HTTP 局域网地址，请改用 HTTPS 测试地址",
        );
        return;
      }
      // 手机从输入框直接点呼叫时键盘还开着：先收起，通话浮层才能占满屏幕。
      dismissMobileKeyboard();
      // 建 PeerConnection 前尽量拿到最新的 STUN/TURN 配置（服务端有缓存，开销很小）。
      // prepareOffer 里还会 await，这里先并行发起，省掉冷启动等待。
      seenRelayCandidate.current = false;
      void ensureIceServersReady();
      // 方案 D：本地先生成 callId，不必等服务端回 call:ringing 就能建 PC、发 offer。
      const localCallId = newClientCallId();
      const next: CallState = {
        status: "calling",
        id: localCallId,
        conversationId,
        peer,
        direction: "outgoing",
        type,
      };
      setMuted(false);
      setCameraOff(false);
      setRemoteStream(null);
      mediaFailureHandled.current = false;
      offerNeedsIceRestart.current = false;
      commit(next);
      // 振铃和设备启动并行：先发 invite 让对方立刻响铃，同时打开摄像头/麦克风。
      void ensureMedia(type).catch(failOutgoing);
      // prepareOffer 里先 createPeer + createOffer + setLocalDescription，再发 offer；
      // 这里同步发 invite（带本地 callId），WS 顺序保证服务端先建通话、后转发 offer。
      void prepareOffer(localCallId);
      sendRef.current({
        type: "call:invite",
        conversationId,
        callType: type,
        callId: localCallId,
        // 方案 B 能力声明：让被叫知道主叫支持「预连接」，双方都支持才提前握手；
        // 旧服务端会忽略这个字段，旧被叫也不认识，表现为自动回退方案 A。
        early: isEarlyCallMode(),
      });
      // 先按默认 60s 兜底；call:ringing 到达后按服务端给的 ringExpiresAt 重挂
      // （离线来电是 90s，不能被这里的定时器提前挂断）。
      armRingTimeout(null);
    },
    [armRingTimeout, busyRef, commit, ensureMedia, failOutgoing, prepareOffer],
  );

  const acceptCall = useCallback(async () => {
    const current = callRef.current;
    if (
      !current ||
      current.status !== "incoming" ||
      !current.id ||
      acceptingRef.current
    ) {
      return;
    }
    acceptingRef.current = true;
    try {
      // 接听时同样先收起键盘，避免通话浮层被键盘压成半屏。
      dismissMobileKeyboard();
      void ensureIceServersReady();
      setMuted(false);
      setCameraOff(false);
      // 方案 A：用户可能「秒接」，预协商还没跑完 —— 先等它收尾（最多一个 SDP 往返）。
      if (prebuildPromise.current) {
        await prebuildPromise.current.catch(() => undefined);
      }
      const prebuilt = prebuiltAnswer.current;
      const heldPc = pcRef.current;
      // 点接听后立刻回执并开始协商；摄像头/麦克风在后台启动，不挡接通。
      commit({ ...current, status: "connecting" });
      let pc: RTCPeerConnection;
      if (prebuilt && heldPc) {
        // 预协商已经准备好：接听后直接把 answer 和缓存的候选补发给主叫。
        pc = heldPc;
        acceptedSent.current = true;
        sendRef.current({ type: "call:accept", callId: current.id });
        // 方案 B 在振铃阶段已经发过 answer；方案 A 到现在才发。
        if (!prebuiltAnswerSent.current) {
          sendRef.current({ type: "webrtc:answer", callId: current.id, sdp: prebuilt });
        }
        prebuiltAnswerSent.current = false;
        prebuiltAnswer.current = null;
        flushPrebuiltIce();
        // 预协商期间可能已经连上（ICE/DTLS 提前完成）：接听后直接进「通话中」。
        if (heldPc.connectionState === "connected") {
          const live = callRef.current;
          if (live && live.status !== "active") {
            commit({ ...live, status: "active", startedAt: Date.now() });
          }
        }
        // 预协商期间收到的远端轨现在才挂到界面（未接听前不出声/不出画面）。
        publishPrebuiltRemoteTracks();
      } else {
        // 没有预协商结果（offer 还没到 / 预协商失败）：回退到原来的路径。
        await ensureIceServersReady();
        pc = createPeer(current.id, current.type, "answer");
        acceptedSent.current = true;
        prebuiltAnswerSent.current = false;
        sendRef.current({ type: "call:accept", callId: current.id });
        // offer 可能已经在来电阶段提前到达，先缓存，接听后立刻 answer。
        const queued = pendingOffer.current;
        if (queued) {
          pendingOffer.current = null;
          void applyRemoteOffer(queued);
        }
      }
      try {
        await ensureLocalMedia(pc, current.type);
      } catch (error) {
        const live = callRef.current;
        if (
          !live ||
          live.id !== current.id ||
          live.status === "ended" ||
          live.status === "failed"
        ) {
          return;
        }
        noticeRef.current(mediaError(error));
        sendRef.current({ type: "call:end", callId: current.id });
        finish(mediaError(error));
      }
    } finally {
      acceptingRef.current = false;
    }
  }, [
    applyRemoteOffer,
    commit,
    createPeer,
    ensureLocalMedia,
    finish,
    flushPrebuiltIce,
    publishPrebuiltRemoteTracks,
  ]);

  const rejectCall = useCallback(() => {
    const current = callRef.current;
    if (current?.id) {
      sendRef.current({ type: "call:reject", callId: current.id });
    }
    finish();
  }, [finish]);

  const endCall = useCallback(() => {
    const current = callRef.current;
    if (current) {
      // 还没收到 call:ringing 时用空 callId：本地预生成的 callId 旧服务端不认，
      // 空 callId 让服务端按「发起人唯一的响铃通话」查找（新旧服务端都兼容）。
      sendRef.current({
        type: "call:end",
        callId: current.status === "calling" ? "" : (current.id ?? ""),
      });
    }
    finish();
  }, [finish]);

  const toggleMute = useCallback(() => {
    setMuted((previous) => {
      const next = !previous;
      localRef.current?.getAudioTracks().forEach((track) => {
        track.enabled = !next;
      });
      return next;
    });
  }, []);

  const toggleCamera = useCallback(() => {
    setCameraOff((previous) => {
      const next = !previous;
      localRef.current?.getVideoTracks().forEach((track) => {
        track.enabled = !next;
      });
      return next;
    });
  }, []);

  /** 停止共享：把发送中的视频轨换回摄像头（或黑屏），并通知对方。 */
  const stopScreenShare = useCallback((notify = true) => {
    const stream = screenRef.current;
    if (!stream) return;
    screenRef.current = null;
    for (const track of stream.getTracks()) {
      track.onended = null;
      track.stop();
    }
    setScreenStream(null);
    setScreenSharing(false);
    const camera = localRef.current?.getVideoTracks()[0] ?? null;
    const replacement = camera && camera.readyState === "live" ? camera : null;
    const sender = videoSenderOf(pcRef.current);
    if (sender) {
      const pc = pcRef.current;
      const cameraProfile = videoQualityProfile(readVideoEnvironment(), "camera");
      void sender
        .replaceTrack(replacement)
        .then(() => tuneVideoSenders(pc, cameraProfile))
        .catch(() => undefined);
    }
    const current = callRef.current;
    if (current?.id && current.status === "active") {
      sendRef.current({ type: "call:screen", callId: current.id, sharing: false });
    }
    if (notify) noticeRef.current("已停止共享屏幕");
  }, []);

  /**
   * 开始共享屏幕。
   *
   * 用 getDisplayMedia 抓屏幕后，直接 replaceTrack 替换视频发送轨：
   * 不动 SDP、不重协商，所以通话不会闪断；摄像头轨保留在本地，
   * 停止共享时可以原样换回去（摄像头之前关着就仍然关着）。
   */
  const startScreenShare = useCallback(async () => {
    const current = callRef.current;
    if (!current || current.type !== "video") {
      noticeRef.current("只有视频通话可以共享屏幕");
      return;
    }
    if (current.status !== "active") {
      noticeRef.current("通话接通后才能共享屏幕");
      return;
    }
    if (screenRef.current || screenStarting.current) return;
    if (remoteSharing) {
      noticeRef.current("对方正在共享屏幕，等对方结束后再试");
      return;
    }
    if (!window.isSecureContext) {
      noticeRef.current("共享屏幕需要 HTTPS 地址：当前是 HTTP 局域网地址");
      return;
    }
    if (!navigator.mediaDevices?.getDisplayMedia) {
      noticeRef.current("当前浏览器不支持共享屏幕");
      return;
    }
    const pc = pcRef.current;
    const sender = videoSenderOf(pc);
    if (!pc || !sender) {
      noticeRef.current("通话还没有连接好，请稍后再试");
      return;
    }

    screenStarting.current = true;
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: screenCaptureConstraints(),
        audio: false,
      });
      const track = stream.getVideoTracks()[0];
      const live = callRef.current;
      if (
        !track ||
        !live?.id ||
        live.id !== current.id ||
        live.status !== "active" ||
        screenRef.current
      ) {
        stream.getTracks().forEach((item) => item.stop());
        return;
      }

      screenRef.current = stream;
      setScreenStream(stream);
      setScreenSharing(true);
      // 用户点浏览器自带的「停止共享」时也要回到摄像头。
      track.onended = () => stopScreenShare(false);
      await sender.replaceTrack(track);
      await applyVideoSenderQuality(
        sender,
        videoQualityProfile(readVideoEnvironment(), "screen"),
      );

      const after = callRef.current;
      if (!after?.id || after.id !== current.id || after.status !== "active") {
        stopScreenShare(false);
        return;
      }
      sendRef.current({ type: "call:screen", callId: current.id, sharing: true });
      noticeRef.current("正在共享屏幕，对方可以看到你的屏幕");
    } catch (error) {
      if (screenRef.current) stopScreenShare(false);
      const live = callRef.current;
      if (live?.status === "active") noticeRef.current(screenError(error));
    } finally {
      screenStarting.current = false;
    }
  }, [remoteSharing, stopScreenShare]);

  const toggleScreenShare = useCallback(() => {
    if (screenRef.current) stopScreenShare();
    else void startScreenShare();
  }, [startScreenShare, stopScreenShare]);

  const handleEvent = useCallback(
    async (event: { type: string; [key: string]: any }) => {
      const current = callRef.current;
      switch (event.type) {
        case "call:ringing": {
          if (
            !current ||
            current.direction !== "outgoing" ||
            (current.status !== "calling" && current.status !== "ringing")
          ) {
            return;
          }
          const peerOffline = event.peerOffline === true;
          // 旧服务端没有这个字段；未知时按「能收到」处理，避免吓到用户。
          const peerCanReceivePush = peerOffline
            ? event.peerCanReceivePush !== false
            : undefined;
          const serverExpiresAt = Number(event.ringExpiresAt);
          // 方案 D：本地预生成的 callId 正常会被服务端沿用；旧服务端/校验失败
          // 会退回它自己生成的 id，这时以服务端为准，保证后续信令都用最终 id。
          const serverId = String(event.callId ?? "");
          const finalId = serverId || current.id;
          const idChanged =
            Boolean(finalId) && Boolean(current.id) && current.id !== finalId;
          commit({
            ...current,
            id: finalId,
            status: "ringing",
            peerOffline,
            peerCanReceivePush,
          });
          // 响铃截止时间以服务端为准：在线被叫 60s、离线被叫 90s（服务端保留
          // 更久等对方上线）。旧服务端没有 ringExpiresAt 时按 60s 兜底。
          armRingTimeout(
            Number.isFinite(serverExpiresAt) && serverExpiresAt > 0
              ? serverExpiresAt
              : Date.now() + (peerOffline ? 90_000 : 60_000),
          );
          if (peerOffline) {
            // 对方离线：本地提前发出的 offer/候选服务端转发不出去、已经丢了，
            // 等对方上线接听（call:accepted）时用 ICE restart 重新发一次。
            offerNeedsIceRestart.current = true;
          } else if (idChanged) {
            // 服务端换了 id：旧 id 的 offer 已被丢弃，立刻用最终 id 补发一次。
            void reissueOffer(String(finalId));
          } else {
            // 在线且 id 一致：offer 通常在点击呼叫时就已经发出，prepareOffer 会去重。
            void prepareOffer(String(finalId));
          }
          return;
        }
        case "call:incoming": {
          // WS 断线重连后服务端会补送同一通来电：界面已经显示着就忽略，
          // 不能把自己的来电当「忙线」自动拒接掉。
          if (callRef.current?.id && callRef.current.id === event.callId) return;
          if (callRef.current || busyRef.current) {
            // 自己正在通话/呼叫中：自动拒接，并把「忙」的原因带回给呼叫方，
            // 让对方看到「对方忙」而不是「对方拒绝了通话」。
            sendRef.current({
              type: "call:reject",
              callId: event.callId,
              reason: "busy",
            });
            return;
          }
          // 来电到达时如果正在输入，键盘会占掉半屏；先收起再展示来电界面。
          dismissMobileKeyboard();
          seenRelayCandidate.current = false;
          const peer = event.fromUser as User;
          // 能力门控：只有主叫也声明 early（服务端转发 call:incoming.early）时才允许
          // 振铃阶段预连接；旧服务端/旧主叫没有该字段 → 走方案 A，安全回退。
          remoteEarlyOk.current = event.early === true;
          setMuted(false);
          setCameraOff(false);
          commit({
            id: event.callId,
            status: "incoming",
            conversationId: event.conversationId,
            peer,
            direction: "incoming",
            type: event.callType === "audio" ? "audio" : "video",
          });
          return;
        }
        case "call:accepted": {
          if (!current) return;
          if (current.id && event.callId && current.id !== event.callId) return;
          if (current.direction === "incoming") {
            // 同一个账号在另一台设备/另一个标签页接听了，这台设备停止响铃。
            noticeRef.current("通话已在其他设备接听");
            finish();
            return;
          }
          if (current.status !== "calling" && current.status !== "ringing") {
            return;
          }
          commit({ ...current, id: event.callId, status: "connecting" });
          // 已接听：撤掉主叫侧的响铃兜底计时器。
          if (ringTimer.current) window.clearTimeout(ringTimer.current);
          ringTimer.current = null;
          ringDeadline.current = null;
          // 方案 B（early）：双方都到接听后才发现本地音视频轨（未接听前不发送媒体）。
          const acceptedPc = pcRef.current;
          if (isEarlyCallMode() && acceptedPc) {
            void ensureLocalMedia(acceptedPc, current.type).catch((error) => {
              failOutgoing(error);
            });
            // 预连接在振铃阶段就完成了：收到 accepted 立刻进「通话中」，计时从接听时刻开始。
            if (acceptedPc.connectionState === "connected") {
              const live = callRef.current;
              if (live && live.status !== "active") {
                commit({ ...live, status: "active", startedAt: Date.now() });
              }
            }
          }
          if (offerNeedsIceRestart.current) {
            // 提前发的 offer 可能作废（对方离线时转发不出去 / 服务端换了 id）。
            // 但对方也可能恰好在上线后收到了原 offer 并已经回了 answer ——
            // 等一小段（answer 和 call:accepted 是前后脚到达的）确认没收到再补发，
            // 避免新旧两版 SDP 互相覆盖。
            offerNeedsIceRestart.current = false;
            const restartCallId = String(event.callId);
            window.setTimeout(() => {
              const live = callRef.current;
              if (!live || live.id !== restartCallId || live.direction !== "outgoing") {
                return;
              }
              if (live.status !== "connecting") return;
              const pc = pcRef.current;
              if (!pc || pc.remoteDescription) return;
              void reissueOffer(restartCallId);
            }, 150);
          } else {
            // offer 多半在响铃阶段就发过了；如果设备还没就绪，会在这里补发。
            void prepareOffer(event.callId);
          }
          // 离线补送等场景下早先的 offer 可能丢了：1.5s 内没等到 answer 就补发一次。
          nudgeOffer(event.callId);
          return;
        }
        case "call:rejected": {
          if (!current) return;
          if (current.id && event.callId && current.id !== event.callId) return;
          // 被叫忙线时客户端会自动拒接，原因不是「对方拒绝」；分开显示。
          const busy = event.reason === "busy";
          if (current.direction === "outgoing") {
            if (busy) {
              // overlay 只停留 1.6 秒，再补一条 toast，避免用户什么都没看清
              // 通话就已经结束。
              noticeRef.current(BUSY_NOTICE);
              finish(BUSY_NOTICE);
            } else {
              finish("对方拒绝了通话");
            }
          } else if (current.direction === "incoming") {
            // 同一账号的另一台设备拒接了这通来电。
            noticeRef.current(
              busy ? "通话已在其他设备自动拒接" : "通话已在其他设备拒接",
            );
            finish();
          }
          return;
        }
        case "call:screen": {
          if (!current || !current.id || current.id !== event.callId) return;
          if (current.status === "ended" || current.status === "failed") return;
          if (String(event.fromUserId ?? "") !== current.peer.id) return;
          const sharing = Boolean(event.sharing);
          setRemoteSharing(sharing);
          if (sharing) noticeRef.current(`${current.peer.name} 开始共享屏幕`);
          return;
        }
        case "call:screen-error": {
          if (screenRef.current) stopScreenShare(false);
          return;
        }
        case "call:error": {
          // The server rejected the invite (offline/busy) or a signaling step
          // failed; do not leave the caller stuck in "正在呼叫".
          // 拒接/挂断后迟到的 ICE 404 不能覆盖真正的结束原因。
          if (
            !current ||
            current.status === "ended" ||
            current.status === "failed"
          ) {
            return;
          }
          const requestType = String(event.requestType ?? "");
          // 滚动发布兼容：旧服务端不认客户端预生成的 callId，会把点击时提前
          // 发出的 webrtc:offer/ice 当成「通话不存在」回一个错误。这种错误
          // 不能结束整通呼叫 —— 随后 call:ringing 会带回服务端最终 id，
          // 由 reissueOffer 用最终 id 补发 offer。真正结束呼叫的是
          // call:invite 类错误、call:ended 和超时看门狗。
          if (
            requestType.startsWith("webrtc:") &&
            (current.status === "calling" || current.status === "ringing")
          ) {
            return;
          }
          finish(String(event.message ?? "通话失败"));
          return;
        }
        case "call:ended": {
          if (!current) return;
          // 迟到/别的通话的结束事件不要误关当前通话。
          if (current.id && event.callId && current.id !== event.callId) return;
          // 已经结束/失败的终态不要再被迟到的 call:ended 覆盖：否则本端
          // 30s 看门狗刚写下的「网络无法接通 / 需要 TURN」会被对方的挂断
          // 事件改回含糊的「通话已结束」。
          if (current.status === "ended" || current.status === "failed") return;
          const reason = event.reason;
          // 还在接通中就收到结束（对面先超时/挂断）：没配 TURN 时直接点明
          // 原因，避免用户只看到一句「通话已结束」不知道该怎么修。
          const connectingWithoutRelay =
            current.status === "connecting" && !hasTurnRelay();
          finish(
            reason === "timeout"
              ? "对方没有接听"
              : connectingWithoutRelay
                ? "网络无法接通：同一 Wi-Fi 内可重试；跨网络通话需要服务器配置 TURN 中继"
                : "通话已结束",
          );
          return;
        }
        case "webrtc:offer": {
          if (
            !current ||
            !current.id ||
            current.id !== event.callId ||
            current.direction !== "incoming" ||
            !event.sdp ||
            current.status === "ended" ||
            current.status === "failed"
          ) {
            return;
          }
          if (!acceptedSent.current) {
            // 方案 A：来电阶段就到达的 offer 立刻开始预协商（不申请摄像头/麦克风、
            // 候选先缓存不发），点接听时直接回传已经算好的 answer。
            void prebuildAnswer(event.sdp);
            return;
          }
          void applyRemoteOffer(event.sdp);
          return;
        }
        case "webrtc:answer": {
          if (!current || current.id !== event.callId || current.direction !== "outgoing") {
            return;
          }
          const pc = pcRef.current;
          if (!pc) return;
          // 已经稳定（answer 已应用）时再收到迟到/重复的 answer 直接忽略：
          // 否则会和 ICE restart/补发 offer 的新一轮协商互相覆盖，变「通话连接失败」。
          if (pc.signalingState === "stable" && pc.remoteDescription) return;
          try {
            await pc.setRemoteDescription(event.sdp);
            await flushIce(pc);
          } catch {
            finish("通话连接失败");
          }
          return;
        }
        case "webrtc:ice": {
          if (!current || !event.candidate) return;
          if (current.id && current.id !== event.callId) return;
          const pc = pcRef.current;
          if (!pc || !pc.remoteDescription) {
            // offer 提前发过来时，被叫可能还没建 PeerConnection；先缓存。
            pendingIce.current.push(event.candidate);
            return;
          }
          try {
            await pc.addIceCandidate(event.candidate);
          } catch {
            // Ignore late candidates.
          }
          return;
        }
        default:
          return;
      }
    },
    [
      applyRemoteOffer,
      armRingTimeout,
      busyRef,
      commit,
      ensureLocalMedia,
      failOutgoing,
      finish,
      flushIce,
      nudgeOffer,
      prebuildAnswer,
      prepareOffer,
      reissueOffer,
      stopScreenShare,
    ],
  );

  /** 把一个自适应档位同时应用到采集和 sender。 */
  const applyQualityStep = useCallback(async (next: number) => {
    const pc = pcRef.current;
    const track = localRef.current?.getVideoTracks()[0] ?? null;
    if (!pc || pc.signalingState === "closed" || !track) return;
    const profile = ADAPTIVE_VIDEO_STEPS[Math.max(0, Math.min(ADAPTIVE_VIDEO_STEPS.length - 1, next))];
    qualityStep.current = next;
    try {
      await track.applyConstraints(
        captureConstraintsForProfile(profile, readVideoEnvironment(), "camera"),
      );
    } catch {
      // 某个机型不接受这个组合：保留原采集，只调 sender。
    }
    for (const sender of pc.getSenders()) {
      if (sender.track?.kind === "video") {
        await applyVideoSenderQuality(sender, profile).catch(() => false);
      }
    }
    if (!qualityAdjusted.current) {
      qualityAdjusted.current = true;
      noticeRef.current(
        next >= 4
          ? "设备/网络压力较大，已自动切换到 720p 以保证通话稳定"
          : "设备/网络压力较大，已自动降低帧率以保持 1080p 通话稳定",
      );
    }
  }, []);

  /** 每 3 秒看一次发送质量，CPU/带宽持续吃紧就降一档，稳定后再逐级回升。 */
  const sampleQuality = useCallback(async () => {
    const pc = pcRef.current;
    if (!pc || pc.signalingState === "closed" || pc.connectionState !== "connected") return;
    if (screenRef.current) return;
    let fps = 0;
    let qualityReason = "";
    let sawVideo = false;
    try {
      const report = await pc.getStats();
      report.forEach((entry) => {
        if (entry.type === "outbound-rtp" && entry.kind === "video") {
          sawVideo = true;
          fps = Number(entry.framesPerSecond) || 0;
          qualityReason = String(entry.qualityLimitationReason ?? "");
        }
      });
    } catch {
      return;
    }
    if (!sawVideo) return;
    const step = qualityStep.current;
    // 只用浏览器的质量限制原因，不用「当前 fps 低于目标」判断：
    // 很多前摄本身只有 20fps，目标 30 会造成误降档。
    const limited = qualityReason === "cpu" || qualityReason === "bandwidth";
    if (limited) {
      qualityBadSamples.current += 1;
      // 连续 3 次（约 9 秒）都受限才降一档；降下去后本通电话不再自动升档，
      // 避免 1080p/720p 来回跳。下一通电话重新从最高档开始。
      if (
        qualityBadSamples.current >= 3 &&
        step < ADAPTIVE_VIDEO_STEPS.length - 1
      ) {
        qualityBadSamples.current = 0;
        await applyQualityStep(step + 1);
      }
    } else {
      qualityBadSamples.current = 0;
    }
  }, [applyQualityStep]);

  useEffect(() => {
    if (call?.status !== "active" || call.type !== "video") return;
    const timer = window.setInterval(() => {
      void sampleQuality();
    }, 3_000);
    return () => window.clearInterval(timer);
  }, [call?.status, call?.type, sampleQuality]);

  /**
   * 接通看门狗：对称 NAT / 没有 TURN 时 ICE 会一直卡在 checking，
   * 用户看到的就是永远「正在接通」。先给提示，30 秒还连不上就明确失败，
   * 避免无限等待；对方也会收到 call:ended。
   */
  useEffect(() => {
    if (call?.status !== "connecting") return;
    const hintTimer = window.setTimeout(() => {
      if (callRef.current?.status !== "connecting") return;
      noticeRef.current(
        hasTurnRelay()
          ? seenRelayCandidate.current
            ? "网络连接较慢，正在通过中继连接…"
            : "中继服务器不可达：请检查 TURN 的 3478 / 49160-49200 端口或改用 Cloudflare TURN"
          : "网络连接较慢，正在继续尝试…（跨网络通话需要 TURN 中继）",
      );
    }, 8000);
    const failTimer = window.setTimeout(() => {
      const live = callRef.current;
      if (!live || live.status !== "connecting") return;
      if (pcRef.current?.connectionState === "connected") return;
      if (live.id) {
        // 标记「接通失败」：服务端据此记「未能接通」，而不是通了 30 秒。
        sendRef.current({ type: "call:end", callId: live.id, reason: "failed" });
      }
      finish(
        hasTurnRelay()
          ? seenRelayCandidate.current
            ? "网络无法接通，请切换 Wi-Fi/移动网络后重试"
            : "中继服务器不可达：TURN 端口可能被防火墙拦截（3478 / 49160-49200），或改用 Cloudflare TURN"
          : "网络无法接通：同一 Wi-Fi 内可重试；跨网络通话需要服务器配置 TURN 中继",
      );
    }, 30_000);
    return () => {
      window.clearTimeout(hintTimer);
      window.clearTimeout(failTimer);
    };
  }, [call?.status, finish]);

  useEffect(() => {
    return () => {
      cleanupMedia();
    };
  }, [cleanupMedia]);

  return {
    call,
    localStream,
    remoteStream,
    screenStream,
    screenSharing,
    remoteSharing,
    muted,
    cameraOff,
    startCall,
    acceptCall,
    rejectCall,
    endCall,
    toggleMute,
    toggleCamera,
    toggleScreenShare,
    handleEvent,
  };
}
