import { useCallback, useEffect, useRef, useState } from "react";
import type { CallType, Conversation, User } from "../types.ts";
import { ensureIceServersReady, getIceServers } from "../rtc.ts";
import {
  CALL_AUDIO_CONSTRAINTS,
  applyAudioSenderQuality,
  applyReceiverLowLatency,
  applyVideoSenderQuality,
  callMediaConstraints,
  dismissMobileKeyboard,
  readVideoEnvironment,
  screenCaptureConstraints,
  tuneVideoSenders,
  videoQualityProfile,
} from "../videoQuality.ts";

/**
 * 群通话（WebRTC mesh）。
 *
 * 每个已经加入的成员和“后来加入的人”各建一条 PeerConnection：
 * - 后加入的人负责向所有已加入成员发 offer；
 * - 已加入的人只负责 answer，避免双方同时 offer 抢麦克风；
 * - 服务端只做房间成员管理和信令转发，媒体仍然是 P2P。
 *
 * 这只适合小群演示：人数上限由服务端控制（8 人），生产要换 TRTC/SFU。
 */

export type GroupCallPeer = {
  user: User;
  stream: MediaStream | null;
  state: "connecting" | "connected" | "failed";
};

export type GroupCallState = {
  id?: string;
  conversationId: string;
  groupName: string;
  groupColor: string;
  memberCount: number;
  direction: "outgoing" | "incoming";
  type: CallType;
  status:
    | "ringing"
    | "incoming"
    | "connecting"
    | "active"
    | "ended"
    | "failed";
  startedAt?: number;
  error?: string;
  initiator: User;
  peers: GroupCallPeer[];
  /** 当前正在共享屏幕的成员 id；同一时间只允许一个人共享。 */
  screenSharerId?: string;
};

type Params = {
  me: User | null;
  enabled: boolean;
  /** 另一端（1:1 通话）是否正忙；忙的时候自动拒接群通话。 */
  busyRef: { current: boolean };
  send: (event: { type: string; [key: string]: unknown }) => void;
  onNotice: (text: string) => void;
};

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
 * 找到视频发送器。媒体还没挂上时 sender.track 是 null，
 * 用 transceiver 的 receiver 类型兜底，共享屏幕后不需要重新协商。
 */
function videoSenderOf(pc: RTCPeerConnection | undefined): RTCRtpSender | undefined {
  if (!pc) return undefined;
  return (
    pc.getSenders().find((sender) => sender.track?.kind === "video") ??
    pc.getTransceivers().find((transceiver) => transceiver.receiver.track?.kind === "video")
      ?.sender
  );
}

export function useGroupCall({ me, enabled, busyRef, send, onNotice }: Params) {
  const [call, setCallState] = useState<GroupCallState | null>(null);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [muted, setMuted] = useState(false);
  const [cameraOff, setCameraOff] = useState(false);
  const [screenStream, setScreenStream] = useState<MediaStream | null>(null);
  const [screenSharing, setScreenSharing] = useState(false);

  const callRef = useRef<GroupCallState | null>(null);
  const localRef = useRef<MediaStream | null>(null);
  const screenRef = useRef<MediaStream | null>(null);
  const screenStarting = useRef(false);
  const pcs = useRef(new Map<string, RTCPeerConnection>());
  const pendingIce = useRef(new Map<string, RTCIceCandidateInit[]>());
  /** 每个成员收到的远端 track（audio/video 合成一路流；用 transceiver 时 streams 可能为空）。 */
  const remoteTracks = useRef(new Map<string, Map<string, MediaStreamTrack>>());
  const endTimer = useRef<number | null>(null);
  const acceptingRef = useRef(false);
  /** 一次群通话的媒体令牌；挂断后让迟到的 getUserMedia 结果作废。 */
  const mediaSession = useRef(0);
  const mediaPromise = useRef<Promise<MediaStream> | null>(null);
  const mediaFailureHandled = useRef(false);

  const sendRef = useRef(send);
  const noticeRef = useRef(onNotice);
  const meRef = useRef(me);
  const enabledRef = useRef(enabled);
  sendRef.current = send;
  noticeRef.current = onNotice;
  meRef.current = me;
  enabledRef.current = enabled;

  const commit = useCallback((next: GroupCallState | null) => {
    callRef.current = next;
    setCallState(next);
  }, []);

  const stopLocal = useCallback(() => {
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
    screenStarting.current = false;
  }, []);

  const cleanup = useCallback(() => {
    if (endTimer.current) window.clearTimeout(endTimer.current);
    endTimer.current = null;
    for (const pc of pcs.current.values()) pc.close();
    pcs.current.clear();
    pendingIce.current.clear();
    remoteTracks.current.clear();
    stopLocal();
    acceptingRef.current = false;
    mediaSession.current += 1;
    mediaPromise.current = null;
    mediaFailureHandled.current = false;
  }, [stopLocal]);

  const finish = useCallback(
    (error?: string) => {
      const current = callRef.current;
      cleanup();
      if (!current) return;
      commit({ ...current, status: error ? "failed" : "ended", error });
      endTimer.current = window.setTimeout(() => {
        if (callRef.current?.status === "ended" || callRef.current?.status === "failed") {
          commit(null);
        }
      }, 1600);
    },
    [cleanup, commit],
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
    // mesh 群通话每人给 N-1 个成员各发一路，采集固定 360p 并限帧，
    // 否则 3 人以上时手机上行/编码器会先崩，画面集体变糊。
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia(
        callMediaConstraints(env, type, "group-camera"),
      );
    } catch (error) {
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

  /** 同一通群通话只申请一次摄像头/麦克风，发起和振铃并行。 */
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
   * 把本地音视频轨挂到已协商好的 transceiver 的 sender 上，不需要重新协商。
   * 共享屏幕时视频 sender 用屏幕轨；媒体还没就绪就什么也不挂，等 startLocalMedia。
   */
  const attachLocalMedia = useCallback((pc: RTCPeerConnection) => {
    const local = localRef.current;
    const audio = local?.getAudioTracks()[0] ?? null;
    const camera = local?.getVideoTracks()[0] ?? null;
    const screen = screenRef.current?.getVideoTracks()[0] ?? null;
    const byKind: Record<string, MediaStreamTrack | null> = {
      audio,
      video: screen ?? camera,
    };
    const pending: Promise<unknown>[] = [];
    for (const transceiver of pc.getTransceivers()) {
      const kind = transceiver.receiver.track?.kind;
      if (kind !== "audio" && kind !== "video") continue;
      const track = byKind[kind] ?? null;
      if (track === transceiver.sender.track) continue;
      // 等 replaceTrack 完成再写编码参数；sender 还是旧轨/空轨时设了也不生效。
      pending.push(transceiver.sender.replaceTrack(track).catch(() => undefined));
    }
    const profile = videoQualityProfile(
      readVideoEnvironment(),
      screen ? "screen" : "group-camera",
    );
    const apply = () => {
      tuneVideoSenders(pc, profile);
      for (const sender of pc.getSenders()) {
        if (sender.track?.kind === "audio") void applyAudioSenderQuality(sender);
      }
    };
    if (pending.length) void Promise.all(pending).then(apply);
    else apply();
  }, []);

  const upsertPeer = useCallback((user: User) => {
    const current = callRef.current;
    if (!current) return;
    if (current.peers.some((peer) => peer.user.id === user.id)) return;
    commit({
      ...current,
      peers: [...current.peers, { user, stream: null, state: "connecting" }],
    });
  }, [commit]);

  const patchPeer = useCallback(
    (userId: string, patch: Partial<GroupCallPeer>) => {
      const current = callRef.current;
      if (!current) return;
      commit({
        ...current,
        peers: current.peers.map((peer) =>
          peer.user.id === userId ? { ...peer, ...patch } : peer,
        ),
      });
    },
    [commit],
  );

  const flushIce = useCallback(async (userId: string, pc: RTCPeerConnection) => {
    if (!pc.remoteDescription) return;
    for (const candidate of pendingIce.current.get(userId) ?? []) {
      try {
        await pc.addIceCandidate(candidate);
      } catch {
        // Late candidates after teardown are harmless.
      }
    }
    pendingIce.current.delete(userId);
  }, []);

  /**
   * 建一条到某个成员的 PeerConnection。
   *
   * role = "offer"：自己主动发 offer 的一方，先建好 audio/video 收发方向，SDP/ICE
   * 立刻开始，媒体就绪后再 replaceTrack，不需要重新协商。
   * role = "answer"：由对方的 offer 建连接，transceiver 等 setRemoteDescription
   * 时按 m-line 创建（提前 addTransceiver 会让 Chromium 建出重复的收发方向），
   * 再由调用方把方向补成 sendrecv 并挂上本地媒体。
   */
  const createPeer = useCallback(
    (user: User, role: "offer" | "answer" = "offer"): RTCPeerConnection | null => {
      const current = callRef.current;
      if (!current?.id) return null;
      const existing = pcs.current.get(user.id);
      if (existing) return existing;
      if (typeof RTCPeerConnection === "undefined") {
        finish("当前浏览器不支持 WebRTC 通话");
        return null;
      }
      const callId = current.id;
      const pc = new RTCPeerConnection({
        iceServers: getIceServers(),
        iceCandidatePoolSize: 4,
      });
      if (role === "offer") {
        pc.addTransceiver("audio", { direction: "sendrecv" });
        if (current.type === "video") {
          pc.addTransceiver("video", { direction: "sendrecv" });
        }
      }
      pc.onicecandidate = (event) => {
        if (event.candidate) {
          sendRef.current({
            type: "gcall:ice",
            callId,
            toUserId: user.id,
            candidate: event.candidate.toJSON(),
          });
        }
      };
      pc.ontrack = (event) => {
        applyReceiverLowLatency(event.receiver);
        // 走 transceiver + replaceTrack 时 track 不一定绑定 MediaStream，
        // 这里把同一成员的音频/视频合成一路远程流，避免后到的轨覆盖先到的轨。
        const tracks =
          remoteTracks.current.get(user.id) ?? new Map<string, MediaStreamTrack>();
        tracks.set(event.track.kind, event.track);
        remoteTracks.current.set(user.id, tracks);
        patchPeer(user.id, { stream: new MediaStream([...tracks.values()]) });
      };
      pc.onconnectionstatechange = () => {
        if (pc.connectionState === "connected") {
          // 协商完成后补写一次编码参数；此时 sender 的 encodings 一定存在。
          tuneVideoSenders(
            pc,
            videoQualityProfile(
              readVideoEnvironment(),
              screenRef.current ? "screen" : "group-camera",
            ),
          );
          for (const sender of pc.getSenders()) {
            if (sender.track?.kind === "audio") void applyAudioSenderQuality(sender);
          }
          patchPeer(user.id, { state: "connected" });
          const live = callRef.current;
          // 发起人一开始就是 active（等人加入），所以不能只看 status，
          // 要用“第一次真正连上人”的时间启动计时。
          if (
            live &&
            !live.startedAt &&
            live.status !== "ended" &&
            live.status !== "failed"
          ) {
            commit({ ...live, status: "active", startedAt: Date.now() });
          }
        } else if (pc.connectionState === "failed") {
          patchPeer(user.id, { state: "failed" });
        }
      };
      pcs.current.set(user.id, pc);
      upsertPeer(user);
      // 媒体已经就绪（或正在共享屏幕）时立刻挂上；还没就绪由 startLocalMedia 补。
      attachLocalMedia(pc);
      return pc;
    },
    [attachLocalMedia, commit, finish, patchPeer, upsertPeer],
  );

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
      const text = mediaError(error);
      noticeRef.current(text);
      // 设备打不开时房间已经建好（invite 先发出去了），必须主动离开，避免别人接进空房间。
      sendRef.current({ type: "gcall:leave", callId: current.id ?? "" });
      finish(text);
    },
    [finish],
  );

  /**
   * 摄像头/麦克风在后台启动：就绪后把 track replaceTrack 到所有已建连接上，
   * 失败时按方向收尾（发起人离开房间 / 接听者离开并提示），不阻塞 SDP 协商。
   */
  const startLocalMedia = useCallback(
    (type: CallType) => {
      const attachAll = () => {
        for (const pc of pcs.current.values()) attachLocalMedia(pc);
      };
      if (localRef.current) {
        attachAll();
        return;
      }
      void ensureMedia(type)
        .then(() => {
          attachAll();
        })
        .catch((error) => {
          const live = callRef.current;
          if (!live || live.status === "ended" || live.status === "failed") return;
          if (live.direction === "outgoing") {
            failOutgoing(error);
            return;
          }
          // 被叫已经发出 gcall:accept、进了房间，只能离开；不能留一个没声音的空位。
          if (mediaFailureHandled.current) return;
          mediaFailureHandled.current = true;
          const text = mediaError(error);
          noticeRef.current(text);
          if (live.id) sendRef.current({ type: "gcall:leave", callId: live.id });
          finish(text);
        });
    },
    [attachLocalMedia, ensureMedia, failOutgoing, finish],
  );

  const startGroupCall = useCallback(
    async (conversation: Conversation, type: CallType) => {
      if (!enabledRef.current) {
        noticeRef.current("连接还没有准备好，请稍后再试");
        return;
      }
      if (callRef.current) {
        noticeRef.current("你正在通话中");
        return;
      }
      if (busyRef.current) {
        noticeRef.current("你正在通话中");
        return;
      }
      const self = meRef.current;
      if (!self) return;
      // 键盘开着时群通话浮层会被压成半屏，先收起。
      dismissMobileKeyboard();
      void ensureIceServersReady();
      if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
        noticeRef.current(
          "通话需要 HTTPS 地址：当前是 HTTP 局域网地址，请改用 HTTPS 测试地址",
        );
        return;
      }
      const next: GroupCallState = {
        conversationId: conversation.id,
        groupName: conversation.peer.name,
        groupColor: conversation.peer.avatarColor,
        memberCount: conversation.memberCount,
        direction: "outgoing",
        type,
        status: "ringing",
        initiator: self,
        peers: [],
      };
      setMuted(false);
      setCameraOff(false);
      mediaFailureHandled.current = false;
      commit(next);
      // 先邀请成员，让对方立刻响铃；摄像头/麦克风同时启动，不再串行等待。
      sendRef.current({
        type: "gcall:invite",
        conversationId: conversation.id,
        callType: type,
      });
      void ensureMedia(type).catch(failOutgoing);
    },
    [busyRef, commit, ensureMedia, failOutgoing],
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
      dismissMobileKeyboard();
      void ensureIceServersReady();
      setMuted(false);
      setCameraOff(false);
      // 立刻接受进房，设备在后台启动；offer/answer 不再等摄像头/麦克风。
      commit({ ...current, status: "connecting" });
      sendRef.current({ type: "gcall:accept", callId: current.id });
      startLocalMedia(current.type);
    } finally {
      acceptingRef.current = false;
    }
  }, [commit, startLocalMedia]);

  const rejectCall = useCallback(() => {
    const current = callRef.current;
    if (current?.id) {
      sendRef.current({ type: "gcall:reject", callId: current.id });
    }
    finish();
  }, [finish]);

  const leaveCall = useCallback(() => {
    const current = callRef.current;
    if (current) {
      sendRef.current({ type: "gcall:leave", callId: current.id ?? "" });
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

  /** 停止共享：所有 PeerConnection 的视频发送轨换回摄像头，并广播状态。 */
  const stopScreenShare = useCallback(
    (notify = true) => {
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
      const cameraProfile = videoQualityProfile(readVideoEnvironment(), "group-camera");
      for (const pc of pcs.current.values()) {
        const sender = videoSenderOf(pc);
        if (!sender) continue;
        void sender
          .replaceTrack(replacement)
          .then(() => applyVideoSenderQuality(sender, cameraProfile))
          .catch(() => undefined);
        tuneVideoSenders(pc, cameraProfile);
      }
      const current = callRef.current;
      const me = meRef.current;
      if (current && me && current.screenSharerId === me.id) {
        commit({ ...current, screenSharerId: undefined });
      }
      if (current?.id && current.status === "active") {
        sendRef.current({ type: "gcall:screen", callId: current.id, sharing: false });
      }
      if (notify) noticeRef.current("已停止共享屏幕");
    },
    [commit],
  );

  /**
   * 群通话共享屏幕：抓屏后给每个 peer 的视频发送轨做 replaceTrack，
   * 不重新协商 SDP；其他成员通过 gcall:screen 知道谁在共享，
   * 后加入的成员由服务端在 gcall:accepted 里带上 screenSharer。
   */
  const startScreenShare = useCallback(async () => {
    const current = callRef.current;
    if (!current || current.type !== "video") {
      noticeRef.current("只有群视频通话可以共享屏幕");
      return;
    }
    if (current.status !== "active") {
      noticeRef.current("通话接通后才能共享屏幕");
      return;
    }
    if (screenRef.current || screenStarting.current) return;
    const me = meRef.current;
    if (!me) return;
    if (current.screenSharerId && current.screenSharerId !== me.id) {
      const holder = current.peers.find((peer) => peer.user.id === current.screenSharerId);
      noticeRef.current(`${holder?.user.name ?? "其他成员"} 正在共享屏幕`);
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
      track.onended = () => stopScreenShare(false);
      const screenProfile = videoQualityProfile(readVideoEnvironment(), "screen");
      for (const pc of pcs.current.values()) {
        const sender = videoSenderOf(pc);
        if (!sender) continue;
        await sender.replaceTrack(track);
        await applyVideoSenderQuality(sender, screenProfile);
      }
      const after = callRef.current;
      if (!after?.id || after.id !== current.id || after.status !== "active") {
        stopScreenShare(false);
        return;
      }
      sendRef.current({ type: "gcall:screen", callId: current.id, sharing: true });
      noticeRef.current("正在共享屏幕，群里成员都能看到你的屏幕");
    } catch (error) {
      if (screenRef.current) stopScreenShare(false);
      const live = callRef.current;
      if (live && live.status !== "ended" && live.status !== "failed") {
        noticeRef.current(screenError(error));
      }
    } finally {
      screenStarting.current = false;
    }
  }, [stopScreenShare]);

  const toggleScreenShare = useCallback(() => {
    if (screenRef.current) stopScreenShare();
    else void startScreenShare();
  }, [startScreenShare, stopScreenShare]);

  const handleEvent = useCallback(
    async (event: { type: string; [key: string]: any }) => {
      const current = callRef.current;
      switch (event.type) {
        case "gcall:ringing": {
          if (
            !current ||
            current.direction !== "outgoing" ||
            current.status !== "ringing"
          ) {
            return;
          }
          commit({ ...current, id: event.callId, status: "active" });
          return;
        }
        case "gcall:incoming": {
          if (callRef.current || busyRef.current) {
            sendRef.current({ type: "gcall:reject", callId: event.callId });
            return;
          }
          dismissMobileKeyboard();
          const initiator = event.fromUser as User;
          commit({
            id: String(event.callId),
            conversationId: String(event.conversationId),
            groupName: String(event.groupName ?? "群聊"),
            groupColor: String(event.groupColor ?? "#1F2A44"),
            memberCount: Number(event.memberCount ?? 0),
            direction: "incoming",
            type: event.callType === "audio" ? "audio" : "video",
            status: "incoming",
            initiator,
            peers: [],
          });
          return;
        }
        case "gcall:accepted": {
          const live = callRef.current;
          if (
            !live ||
            live.id !== event.callId ||
            live.status !== "connecting"
          ) {
            return;
          }
          // 先建连接、发 offer：transceiver 先协商，摄像头/麦克风在后台启动后
          // 再 replaceTrack，不再让进房等设备。
          const users = (event.participants as User[]) ?? [];
          commit({
            ...live,
            status: "active",
            peers: live.peers,
            screenSharerId: String(event.screenSharer ?? "") || undefined,
          });
          startLocalMedia(live.type);
          // 群通话会同时建多条 PC；先确保 TURN 配置已经拉过，避免每条都退到 STUN。
          await ensureIceServersReady();
          for (const user of users) {
            const pc = createPeer(user);
            if (!pc) continue;
            try {
              const offer = await pc.createOffer();
              await pc.setLocalDescription(offer);
              sendRef.current({
                type: "gcall:offer",
                callId: live.id,
                toUserId: user.id,
                sdp: pc.localDescription,
              });
            } catch {
              patchPeer(user.id, { state: "failed" });
            }
          }
          return;
        }
        case "gcall:participant-joined": {
          if (!current || current.id !== event.callId) return;
          if (current.status === "ended" || current.status === "failed") return;
          upsertPeer(event.user as User);
          return;
        }
        case "gcall:participant-left": {
          if (!current || current.id !== event.callId) return;
          if (current.status === "ended" || current.status === "failed") return;
          const userId = String(event.userId);
          pcs.current.get(userId)?.close();
          pcs.current.delete(userId);
          pendingIce.current.delete(userId);
          remoteTracks.current.delete(userId);
          commit({
            ...current,
            peers: current.peers.filter((peer) => peer.user.id !== userId),
            screenSharerId:
              current.screenSharerId === userId ? undefined : current.screenSharerId,
          });
          return;
        }
        case "gcall:screen": {
          if (!current || current.id !== event.callId) return;
          if (current.status === "ended" || current.status === "failed") return;
          const userId = String(event.userId ?? event.fromUserId ?? "");
          if (!userId) return;
          const sharing = Boolean(event.sharing);
          if (sharing) {
            commit({ ...current, screenSharerId: userId });
            if (userId !== meRef.current?.id) {
              const name =
                current.peers.find((peer) => peer.user.id === userId)?.user.name ??
                "对方";
              noticeRef.current(`${name} 开始共享屏幕`);
            }
          } else {
            commit({
              ...current,
              screenSharerId:
                current.screenSharerId === userId ? undefined : current.screenSharerId,
            });
          }
          return;
        }
        case "gcall:screen-error": {
          if (screenRef.current) stopScreenShare(false);
          return;
        }
        case "gcall:offer": {
          const live = callRef.current;
          if (!live || live.id !== event.callId) return;
          if (live.status === "ended" || live.status === "failed") return;
          const fromUserId = String(event.fromUserId);
          const user =
            (event.fromUser as User | undefined) ??
            live.peers.find((peer) => peer.user.id === fromUserId)?.user;
          if (!user) return;
          await ensureIceServersReady();
          const pc = createPeer(user, "answer");
          if (!pc) return;
          // 媒体在后台启动；先 answer，不再等摄像头/麦克风。
          startLocalMedia(live.type);
          try {
            await pc.setRemoteDescription(event.sdp);
            await flushIce(fromUserId, pc);
            // 对方 offer 是 sendrecv，但我们这边没有现成 sender：把方向补成
            // sendrecv 再用 replaceTrack 挂本地轨，否则 answer 会是 recvonly，
            // 对端永远收不到我们的画面/声音（和 1:1 通话的处理保持一致）。
            for (const transceiver of pc.getTransceivers()) {
              const kind = transceiver.receiver.track?.kind;
              if (kind !== "audio" && kind !== "video") continue;
              if (transceiver.direction === "recvonly") {
                transceiver.direction = "sendrecv";
              }
            }
            attachLocalMedia(pc);
            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);
            sendRef.current({
              type: "gcall:answer",
              callId: live.id,
              toUserId: fromUserId,
              sdp: pc.localDescription,
            });
          } catch {
            patchPeer(fromUserId, { state: "failed" });
          }
          return;
        }
        case "gcall:answer": {
          const live = callRef.current;
          if (!live || live.id !== event.callId) return;
          if (live.status === "ended" || live.status === "failed") return;
          const fromUserId = String(event.fromUserId);
          const pc = pcs.current.get(fromUserId);
          if (!pc) return;
          try {
            await pc.setRemoteDescription(event.sdp);
            await flushIce(fromUserId, pc);
          } catch {
            patchPeer(fromUserId, { state: "failed" });
          }
          return;
        }
        case "gcall:ice": {
          const live = callRef.current;
          if (!live || live.id !== event.callId) return;
          if (live.status === "ended" || live.status === "failed") return;
          const fromUserId = String(event.fromUserId);
          const pc = pcs.current.get(fromUserId);
          if (!event.candidate) return;
          if (pc?.remoteDescription) {
            try {
              await pc.addIceCandidate(event.candidate);
            } catch {
              // Ignore late candidates.
            }
          } else {
            // offer 还没到或者 remoteDescription 还没设好，先缓存。
            const list = pendingIce.current.get(fromUserId) ?? [];
            list.push(event.candidate);
            pendingIce.current.set(fromUserId, list);
          }
          return;
        }
        case "gcall:left": {
          // 同一账号在另一台设备上退出了这通群通话，当前设备也关掉通话界面。
          if (!current || current.id !== event.callId) return;
          finish();
          return;
        }
        case "gcall:rejected": {
          const user = event.user as User | undefined;
          if (user) noticeRef.current(`${user.name} 拒绝了群通话`);
          return;
        }
        case "gcall:ended": {
          if (!current || current.id !== event.callId) return;
          finish(
            event.reason === "timeout" || event.reason === "no-answer"
              ? "没有人接听"
              : "通话已结束",
          );
          return;
        }
        case "gcall:error": {
          finish(String(event.message ?? "群通话失败"));
          return;
        }
        default:
          return;
      }
    },
    [
      attachLocalMedia,
      busyRef,
      commit,
      createPeer,
      finish,
      flushIce,
      patchPeer,
      startLocalMedia,
      stopScreenShare,
      upsertPeer,
    ],
  );

  useEffect(() => {
    return () => {
      cleanup();
    };
  }, [cleanup]);

  return {
    call,
    localStream,
    screenStream,
    screenSharing,
    muted,
    cameraOff,
    startGroupCall,
    acceptCall,
    rejectCall,
    leaveCall,
    toggleMute,
    toggleCamera,
    toggleScreenShare,
    handleEvent,
  };
}
