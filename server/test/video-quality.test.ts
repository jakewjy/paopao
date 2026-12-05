import assert from "node:assert/strict";
import test from "node:test";

import {
  CALL_AUDIO_CONSTRAINTS,
  applyVideoSenderQuality,
  cameraCaptureConstraints,
  callMediaConstraints,
  screenCaptureConstraints,
  videoQualityProfile,
  type VideoEnvironment,
  type VideoQualityProfile,
} from "../../app/src/videoQuality.ts";

const mobile: VideoEnvironment = {
  mobile: true,
  lowPerf: false,
  constrainedNetwork: false,
};

test("mobile 1:1 uses a 1080p30 profile", () => {
  const profile = videoQualityProfile(mobile, "camera");
  assert.equal(profile.maxBitrate, 4_000_000);
  assert.equal(profile.maxFramerate, 30);
  assert.equal(profile.degradationPreference, "maintain-resolution");
  assert.equal(profile.contentHint, "motion");
  assert.deepEqual(profile.capture, {
    width: 1920,
    height: 1080,
    frameRate: 30,
    maxFrameRate: 30,
  });
});

test("low-end and constrained networks keep 1080p but lower fps/bitrate", () => {
  const low = videoQualityProfile({ ...mobile, lowPerf: true }, "camera");
  assert.equal(low.capture.width, 1920);
  assert.equal(low.capture.height, 1080);
  assert.equal(low.maxFramerate, 20);
  assert.equal(low.degradationPreference, "maintain-resolution");
  assert.ok(low.maxBitrate >= 2_000_000);

  const constrained = videoQualityProfile(
    { ...mobile, constrainedNetwork: true },
    "camera",
  );
  assert.equal(constrained.capture.width, 1920);
  assert.equal(constrained.capture.height, 1080);
  assert.equal(constrained.maxBitrate, 1_500_000);
  assert.equal(constrained.maxFramerate, 15);
  assert.equal(constrained.degradationPreference, "maintain-resolution");
});

test("group calls keep balanced degradation so one weak peer does not freeze the grid", () => {
  assert.equal(
    videoQualityProfile(mobile, "group-camera").degradationPreference,
    "balanced",
  );
});

test("group calls cap each mesh leg below the 1:1 bitrate", () => {
  const group = videoQualityProfile(mobile, "group-camera");
  const direct = videoQualityProfile(mobile, "camera");
  assert.ok(group.maxBitrate < direct.maxBitrate);
  assert.equal(group.capture.width, 640);
  assert.equal(group.capture.height, 360);
  assert.ok(group.maxFramerate <= 24);
});

test("screen sharing keeps resolution and lowers frame rate", () => {
  const screen = videoQualityProfile(mobile, "screen");
  assert.equal(screen.degradationPreference, "maintain-resolution");
  assert.equal(screen.contentHint, "detail");
  assert.equal(screen.maxFramerate, 15);
  assert.ok(screen.maxBitrate >= 2_000_000);
});

test("camera constraints use ideal resolution + hard frame-rate cap", () => {
  const constraints = cameraCaptureConstraints(mobile, "camera");
  assert.deepEqual(constraints.width, { ideal: 1920 });
  assert.deepEqual(constraints.height, { ideal: 1080 });
  assert.deepEqual(constraints.frameRate, { ideal: 30, max: 30 });
  assert.equal(constraints.facingMode, "user");

  const group = cameraCaptureConstraints(mobile, "group-camera");
  assert.deepEqual(group.width, { ideal: 640 });
  assert.deepEqual(group.height, { ideal: 360 });
});

test("portrait phones capture portrait 1080x1920 for 1:1 cover", () => {
  const portrait = cameraCaptureConstraints(mobile, "camera", true);
  assert.deepEqual(portrait.width, { ideal: 1080 });
  assert.deepEqual(portrait.height, { ideal: 1920 });
  // 群通话仍按横屏 640×360 送，避免每个成员画面被竖屏旋转。
  const group = cameraCaptureConstraints(mobile, "group-camera", true);
  assert.deepEqual(group.width, { ideal: 640 });
  assert.deepEqual(group.height, { ideal: 360 });
});

test("screen capture caps 4K monitors at 1080p/15fps", () => {
  const constraints = screenCaptureConstraints();
  assert.deepEqual(constraints.width, { ideal: 1920, max: 1920 });
  assert.deepEqual(constraints.height, { ideal: 1080, max: 1080 });
  assert.deepEqual(constraints.frameRate, { ideal: 15, max: 20 });
});

test("callMediaConstraints combines audio and video without mutating them", () => {
  const video = callMediaConstraints(mobile, "video", "group-camera");
  assert.deepEqual(video.audio, CALL_AUDIO_CONSTRAINTS);
  assert.deepEqual((video.video as MediaTrackConstraints).width, {
    ideal: 640,
  });

  const audio = callMediaConstraints(mobile, "audio");
  assert.equal(audio.video, false);
});

test("audio uses mono AGC for phone calls", () => {
  assert.equal(CALL_AUDIO_CONSTRAINTS.echoCancellation, true);
  assert.equal(CALL_AUDIO_CONSTRAINTS.noiseSuppression, true);
  assert.equal(CALL_AUDIO_CONSTRAINTS.autoGainControl, true);
  assert.deepEqual(CALL_AUDIO_CONSTRAINTS.channelCount, { ideal: 1 });
  assert.deepEqual(CALL_AUDIO_CONSTRAINTS.sampleRate, { ideal: 48_000 });
});

test("applyVideoSenderQuality writes bitrate, framerate, degradation and contentHint", async () => {
  const profile: VideoQualityProfile = videoQualityProfile(mobile, "camera");
  const track = { kind: "video", contentHint: "" } as MediaStreamTrack;
  const parameters = {
    encodings: [{ active: true }],
    degradationPreference: "balanced",
  } as RTCRtpSendParameters;
  let applied: RTCRtpSendParameters | null = null;
  const sender = {
    track,
    getParameters: () => parameters,
    setParameters: async (next: RTCRtpSendParameters) => {
      applied = next;
    },
  } as unknown as RTCRtpSender;

  const ok = await applyVideoSenderQuality(sender, profile);
  assert.equal(ok, true);
  assert.equal(track.contentHint, "motion");
  assert.equal(parameters.encodings[0].maxBitrate, 4_000_000);
  assert.equal(parameters.encodings[0].maxFramerate, 30);
  assert.equal(parameters.encodings[0].scaleResolutionDownBy, 1);
  assert.equal(parameters.degradationPreference, "maintain-resolution");
  assert.equal(applied, parameters);
});

test("applyVideoSenderQuality retries with bitrate-only when Safari rejects extra encodings", async () => {
  const track = { kind: "video", contentHint: "" } as MediaStreamTrack;
  let calls = 0;
  const sender = {
    track,
    getParameters: () =>
      ({
        encodings: [{ active: true }],
        degradationPreference: "balanced",
      }) as RTCRtpSendParameters,
    setParameters: async (next: RTCRtpSendParameters) => {
      calls += 1;
      if (next.encodings[0].scaleResolutionDownBy !== undefined) {
        throw new DOMException("unsupported", "NotSupportedError");
      }
      assert.equal(next.encodings[0].maxBitrate, 4_000_000);
      assert.equal(next.degradationPreference, undefined);
    },
  } as unknown as RTCRtpSender;

  const ok = await applyVideoSenderQuality(
    sender,
    videoQualityProfile(mobile, "camera"),
  );
  assert.equal(ok, true);
  assert.equal(calls, 2);
});

test("applyVideoSenderQuality returns false before negotiation instead of throwing", async () => {
  const sender = {
    track: { kind: "video", contentHint: "" } as MediaStreamTrack,
    getParameters: () => ({ encodings: [] }) as unknown as RTCRtpSendParameters,
    setParameters: async () => {
      throw new Error("should not be called");
    },
  } as unknown as RTCRtpSender;
  const ok = await applyVideoSenderQuality(
    sender,
    videoQualityProfile(mobile, "camera"),
  );
  assert.equal(ok, false);
});
