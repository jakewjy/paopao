import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
} from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { WebSocket } from "ws";
import { createApp } from "../src/http.ts";
import {
  AsrError,
  cjkRatio,
  normalizeLang,
  pickBestCandidate,
  scoreCandidate,
  type AsrService,
} from "../src/asr/index.ts";
import type { AsrStatus } from "../src/asr/types.ts";
import { parseWav } from "../src/asr/wav.ts";

type App = ReturnType<typeof createApp>;

/** 生成一段 16kHz 单声道 16-bit PCM WAV（默认 1 秒 440Hz）。 */
function makeWav(seconds = 1, sampleRate = 16_000): Buffer {
  const samples = Math.floor(seconds * sampleRate);
  const buffer = Buffer.alloc(44 + samples * 2);
  buffer.write("RIFF", 0);
  buffer.writeUInt32LE(36 + samples * 2, 4);
  buffer.write("WAVE", 8);
  buffer.write("fmt ", 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write("data", 36);
  buffer.writeUInt32LE(samples * 2, 40);
  for (let i = 0; i < samples; i += 1) {
    const value = Math.round(Math.sin((2 * Math.PI * 440 * i) / sampleRate) * 8000);
    buffer.writeInt16LE(value, 44 + i * 2);
  }
  return buffer;
}

class FakeAsr implements AsrService {
  enabled = true;
  calls: Array<{ audio: Buffer; lang?: string }> = [];
  nextText = "今天天气很好我们一起去看电影吧";
  textByLang: Record<string, string> = {};

  status(): AsrStatus {
    return {
      enabled: this.enabled,
      engine: "native",
      engineName: "fake-native",
      lang: "zh-CN",
      autoLang: true,
      languages: ["zh-CN", "en-US"],
      auto: true,
    };
  }

  async transcribe(
    _userId: string,
    audio: Buffer,
    options?: { lang?: string },
  ): Promise<{ text: string; lang: string; engine: string; durationMs: number }> {
    const lang = options?.lang ?? "zh-CN";
    this.calls.push({ audio, lang });
    const text = this.textByLang[lang] ?? this.nextText;
    if (!text) {
      throw new AsrError(422, "asr_no_speech", "没有听清这段语音，换个地方再试试");
    }
    return {
      text,
      lang,
      engine: "fake-native",
      durationMs: 12,
    };
  }
}

type Harness = { app: App; base: string; dir: string };

async function startApp(asr: AsrService): Promise<Harness> {
  const dir = mkdtempSync(path.join(os.tmpdir(), "paopao-asr-"));
  const app = createApp({ dbPath: path.join(dir, "test.db"), asr });
  await new Promise<void>((resolve) => app.server.listen(0, "127.0.0.1", resolve));
  const address = app.server.address() as AddressInfo;
  return { app, base: `http://127.0.0.1:${address.port}`, dir };
}

async function stopApp(harness: Harness): Promise<void> {
  harness.app.realtime.close();
  await new Promise<void>((resolve) => harness.app.server.close(() => resolve()));
  harness.app.db.close();
  rmSync(harness.dir, { recursive: true, force: true });
}

async function login(base: string, phone: string): Promise<{ token: string; user: any }> {
  const response = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone, code: "123456" }),
  });
  assert.equal(response.status, 200);
  return response.json() as Promise<{ token: string; user: any }>;
}

async function bootstrap(base: string, token: string): Promise<any> {
  const response = await fetch(`${base}/api/bootstrap`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(response.status, 200);
  return response.json();
}

async function uploadVoice(
  base: string,
  token: string,
  conversationId: string,
  audio: Buffer,
): Promise<{ id: string; mime: string; size: number }> {
  const response = await fetch(
    `${base}/api/conversations/${encodeURIComponent(conversationId)}/media`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "audio/wav",
      },
      body: new Uint8Array(audio),
    },
  );
  assert.equal(response.status, 200);
  const data = (await response.json()) as { media: any };
  return data.media;
}

async function sendVoiceMessage(
  base: string,
  token: string,
  conversationId: string,
  media: { id: string; mime: string; size: number },
  duration = 2,
): Promise<any> {
  const response = await fetch(
    `${base}/api/conversations/${encodeURIComponent(conversationId)}/messages`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        type: "voice",
        content: JSON.stringify({
          mediaId: media.id,
          mime: media.mime,
          size: media.size,
          duration,
        }),
        clientMsgId: `voice-${Date.now()}-${Math.random().toString(16).slice(2)}`,
      }),
    },
  );
  assert.equal(response.status, 200);
  const data = (await response.json()) as { message: any };
  return data.message;
}

async function postWav(
  base: string,
  token: string,
  pathname: string,
  audio: Buffer,
): Promise<Response> {
  return fetch(`${base}${pathname}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "audio/wav",
    },
    body: new Uint8Array(audio),
  });
}

function waitForEvent(ws: WebSocket, type: string, timeout = 8000): Promise<any> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      ws.off("message", handler);
      reject(new Error(`timeout waiting for ${type}`));
    }, timeout);
    const handler = (raw: WebSocket.RawData) => {
      const event = JSON.parse(raw.toString());
      if (event.type === type) {
        clearTimeout(timer);
        ws.off("message", handler);
        resolve(event);
      }
    };
    ws.on("message", handler);
  });
}

function openSocket(base: string, token: string): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const url = `${base.replace("http://", "ws://")}/ws?token=${encodeURIComponent(token)}`;
    const ws = new WebSocket(url);
    ws.once("open", () => resolve(ws));
    ws.once("error", reject);
  });
}

test("wav validation accepts 16k mono pcm and rejects broken input", () => {
  const info = parseWav(makeWav(2));
  assert.equal(info.sampleRate, 16_000);
  assert.equal(info.channels, 1);
  assert.equal(info.bitsPerSample, 16);
  assert.ok(info.durationMs >= 1900 && info.durationMs <= 2100);

  assert.throws(() => parseWav(Buffer.from("not a wav at all, just text")), AsrError);
  // 8-bit PCM 不支持
  const eightBit = makeWav(1);
  eightBit.writeUInt16LE(8, 34);
  assert.throws(() => parseWav(eightBit), AsrError);
  // 采样率太低
  const lowRate = makeWav(1);
  lowRate.writeUInt32LE(4000, 24);
  assert.throws(() => parseWav(lowRate), AsrError);
  // 太短
  assert.throws(() => parseWav(makeWav(0.05)), AsrError);
});

test("voice message transcription is stored, shared and cached", async () => {
  const asr = new FakeAsr();
  const harness = await startApp(asr);
  try {
    const a = await login(harness.base, "13800000001");
    const b = await login(harness.base, "13800000002");
    const aData = await bootstrap(harness.base, a.token);
    assert.equal(aData.features.asr.enabled, true);
    assert.equal(aData.features.asr.engineName, "fake-native");
    const conversation = aData.conversations.find((item: any) => item.isPartner);
    assert.ok(conversation);

    const audio = makeWav(2);
    const media = await uploadVoice(harness.base, a.token, conversation.id, audio);
    const message = await sendVoiceMessage(
      harness.base,
      a.token,
      conversation.id,
      media,
    );

    const socket = await openSocket(harness.base, b.token);
    try {
      const eventPromise = waitForEvent(socket, "message:transcript");
      const response = await postWav(
        harness.base,
        a.token,
        `/api/media/${encodeURIComponent(media.id)}/transcribe`,
        audio,
      );
      assert.equal(response.status, 200);
      const data = (await response.json()) as any;
      assert.equal(data.transcript.text, "今天天气很好我们一起去看电影吧");
      assert.equal(data.transcript.mediaId, media.id);
      assert.equal(data.transcript.engine, "fake-native");
      assert.ok(data.transcript.durationMs > 0);

      // 对方（苏晚）不用自己点也能收到转写结果
      const event = await eventPromise;
      assert.equal(event.conversationId, conversation.id);
      assert.equal(event.transcript.mediaId, media.id);

      // 历史消息里带上转写
      const historyResponse = await fetch(
        `${harness.base}/api/conversations/${encodeURIComponent(conversation.id)}/messages`,
        { headers: { Authorization: `Bearer ${b.token}` } },
      );
      const history = (await historyResponse.json()) as any;
      const stored = history.messages.find((item: any) => item.id === message.id);
      assert.equal(stored.transcript.text, "今天天气很好我们一起去看电影吧");
      assert.equal(stored.transcript.engine, "fake-native");

      // 再点一次直接命中缓存，不再调用识别引擎
      const callsBefore = asr.calls.length;
      const again = await postWav(
        harness.base,
        b.token,
        `/api/media/${encodeURIComponent(media.id)}/transcribe`,
        audio,
      );
      assert.equal(again.status, 200);
      const againData = (await again.json()) as any;
      assert.equal(againData.cached, true);
      assert.equal(asr.calls.length, callsBefore);
      assert.equal(asr.calls[0].audio.length, audio.length);
    } finally {
      socket.close();
    }
  } finally {
    await stopApp(harness);
  }
});

test("transcription enforces membership, audio type and empty speech", async () => {
  const asr = new FakeAsr();
  const harness = await startApp(asr);
  try {
    const a = await login(harness.base, "13800000001");
    const outsider = await login(harness.base, "13800000003");
    const aData = await bootstrap(harness.base, a.token);
    const conversation = aData.conversations.find((item: any) => item.isPartner);

    const audio = makeWav(2);
    const media = await uploadVoice(harness.base, a.token, conversation.id, audio);

    // 不在会话里的人不能转
    const forbidden = await postWav(
      harness.base,
      outsider.token,
      `/api/media/${encodeURIComponent(media.id)}/transcribe`,
      audio,
    );
    assert.equal(forbidden.status, 403);

    // 不是 WAV
    const broken = await postWav(
      harness.base,
      a.token,
      `/api/media/${encodeURIComponent(media.id)}/transcribe`,
      Buffer.from("definitely-not-wav"),
    );
    assert.equal(broken.status, 400);
    assert.match(((await broken.json()) as any).error, /WAV|音频/);

    // 图片媒体不能转文字
    const imageResponse = await fetch(
      `${harness.base}/api/conversations/${encodeURIComponent(conversation.id)}/media`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${a.token}`,
          "Content-Type": "image/png",
        },
        body: new Uint8Array(
          Buffer.from(
            "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c6360000002000154a24f5f0000000049454e44ae426082",
            "hex",
          ),
        ),
      },
    );
    assert.equal(imageResponse.status, 200);
    const imageMedia = ((await imageResponse.json()) as any).media;
    const notVoice = await postWav(
      harness.base,
      a.token,
      `/api/media/${encodeURIComponent(imageMedia.id)}/transcribe`,
      audio,
    );
    assert.equal(notVoice.status, 400);
    assert.match(((await notVoice.json()) as any).error, /不是语音/);

    // 识别结果为空 → 422，不落库
    asr.nextText = "";
    const empty = await postWav(
      harness.base,
      a.token,
      `/api/media/${encodeURIComponent(media.id)}/transcribe`,
      audio,
    );
    assert.equal(empty.status, 422);
    const emptyData = (await empty.json()) as any;
    assert.equal(emptyData.code, "asr_no_speech");
    const transcriptRow = harness.app.db
      .prepare("SELECT COUNT(*) AS n FROM media_transcripts WHERE media_id = ?")
      .get(media.id) as any;
    assert.equal(Number(transcriptRow.n), 0);
  } finally {
    await stopApp(harness);
  }
});

test("dictation endpoint returns text without storing a transcript", async () => {
  const asr = new FakeAsr();
  asr.nextText = "你好呀";
  const harness = await startApp(asr);
  try {
    const a = await login(harness.base, "13800000001");
    asr.nextText = "你好呀，我在路上";
    const response = await postWav(
      harness.base,
      a.token,
      "/api/asr/transcribe",
      makeWav(2),
    );
    assert.equal(response.status, 200);
    const data = (await response.json()) as any;
    assert.equal(data.text, "你好呀，我在路上");
    assert.equal(data.lang, "zh-CN");
    const count = harness.app.db
      .prepare("SELECT COUNT(*) AS n FROM media_transcripts")
      .get() as any;
    assert.equal(Number(count.n), 0);
  } finally {
    await stopApp(harness);
  }
});

test("unsupported environment hides the feature and answers 501", async () => {
  const disabled: AsrService = {
    enabled: false,
    status: () => ({
      enabled: false,
      engine: "none",
      engineName: "none",
      lang: "zh-CN",
      autoLang: false,
      languages: ["zh-CN"],
      auto: false,
      reason: "当前系统暂不支持语音转文字",
    }),
    transcribe: async () => {
      throw new AsrError(501, "asr_unavailable", "当前系统暂不支持语音转文字");
    },
  };
  const harness = await startApp(disabled);
  try {
    const a = await login(harness.base, "13800000001");
    const data = await bootstrap(harness.base, a.token);
    assert.equal(data.features.asr.enabled, false);
    assert.match(data.features.asr.reason, /不支持/);

    const aData = await bootstrap(harness.base, a.token);
    const conversation = aData.conversations.find((item: any) => item.isPartner);
    const media = await uploadVoice(
      harness.base,
      a.token,
      conversation.id,
      makeWav(1),
    );
    const response = await postWav(
      harness.base,
      a.token,
      `/api/media/${encodeURIComponent(media.id)}/transcribe`,
      makeWav(1),
    );
    assert.equal(response.status, 501);
    assert.equal(((await response.json()) as any).code, "asr_unavailable");
  } finally {
    await stopApp(harness);
  }
});

test("language scoring prefers a result that looks like the chosen language", () => {
  assert.equal(normalizeLang("zh_cn"), "zh-CN");
  assert.equal(normalizeLang("EN-us"), "en-US");
  assert.equal(normalizeLang(" ja "), "ja");

  // 英文文本：en-US 置信度略低也应该赢（中文识别器把英文硬翻成汉字）
  const english = pickBestCandidate([
    { lang: "zh-CN", text: "看闺蜜的seven tonight", confidence: 0.44, durationMs: 300 },
    { lang: "en-US", text: "Can we meet at seven tonight", confidence: 0.84, durationMs: 320 },
  ]);
  assert.equal(english?.lang, "en-US");

  // 中文文本：zh-CN 明显更高
  const chinese = pickBestCandidate([
    { lang: "zh-CN", text: "我们明天下午开会", confidence: 0.99, durationMs: 300 },
    { lang: "en-US", text: "Woman shower Sandy and Kay", confidence: 0.1, durationMs: 900 },
  ]);
  assert.equal(chinese?.lang, "zh-CN");

  // 置信度相同：中文识别器给出纯英文文本时扣分，选英文
  const tie = pickBestCandidate([
    { lang: "zh-CN", text: "hello world", confidence: 0.7, durationMs: 300 },
    { lang: "en-US", text: "hello world", confidence: 0.7, durationMs: 300 },
  ]);
  assert.equal(tie?.lang, "en-US");

  // 空文本永远不选
  const empty = pickBestCandidate([
    { lang: "zh-CN", text: "   ", confidence: 0.99, durationMs: 100 },
    { lang: "en-US", text: "", confidence: 0.99, durationMs: 100 },
  ]);
  assert.equal(empty, null);
  assert.equal(scoreCandidate({ lang: "en-US", text: "", confidence: 1, durationMs: 1 }), Number.NEGATIVE_INFINITY);

  // 汉字占比：用来判断“中文识别器是不是真的听到了中文”
  assert.ok(cjkRatio("我们明天下午开会，记得带上合同") > 0.9);
  assert.ok(cjkRatio("看闺蜜的seven tonight I walk brain the Jackman") < 0.2);
  assert.equal(cjkRatio(""), 0);
  assert.equal(cjkRatio("   "), 0);
});

test("changing the recognition language re-transcribes instead of reusing the cache", async () => {
  const asr = new FakeAsr();
  asr.textByLang = { "zh-CN": "看闺蜜的seven tonight", "en-US": "Can we meet at seven tonight" };
  const harness = await startApp(asr);
  try {
    const a = await login(harness.base, "13800000001");
    const aData = await bootstrap(harness.base, a.token);
    const conversation = aData.conversations.find((item: any) => item.isPartner);
    const audio = makeWav(2);
    const media = await uploadVoice(harness.base, a.token, conversation.id, audio);
    await sendVoiceMessage(harness.base, a.token, conversation.id, media);

    const zh = await postWav(
      harness.base,
      a.token,
      `/api/media/${encodeURIComponent(media.id)}/transcribe?lang=zh-CN`,
      audio,
    );
    const zhData = (await zh.json()) as any;
    assert.equal(zhData.transcript.lang, "zh-CN");
    assert.equal(zhData.transcript.text, "看闺蜜的seven tonight");

    // 同语言再点一次 → 命中缓存
    const cached = await postWav(
      harness.base,
      a.token,
      `/api/media/${encodeURIComponent(media.id)}/transcribe?lang=zh-CN`,
      audio,
    );
    assert.equal(((await cached.json()) as any).cached, true);
    assert.equal(asr.calls.length, 1);

    // 换成英文识别 → 不返回旧的中文结果，而是重新识别并覆盖
    const english = await postWav(
      harness.base,
      a.token,
      `/api/media/${encodeURIComponent(media.id)}/transcribe?lang=en-US`,
      audio,
    );
    const englishData = (await english.json()) as any;
    assert.equal(englishData.cached, undefined);
    assert.equal(englishData.transcript.lang, "en-US");
    assert.equal(englishData.transcript.text, "Can we meet at seven tonight");
    assert.equal(asr.calls.length, 2);
    assert.equal(asr.calls[1].lang, "en-US");

    const stored = harness.app.db
      .prepare("SELECT text, lang FROM media_transcripts WHERE media_id = ?")
      .get(media.id) as any;
    assert.equal(stored.lang, "en-US");
    assert.equal(stored.text, "Can we meet at seven tonight");

    // 自动语言模式接受缓存（服务端不知道用户会选哪种语言，缓存就是最优结果）
    const auto = await postWav(
      harness.base,
      a.token,
      `/api/media/${encodeURIComponent(media.id)}/transcribe?lang=auto`,
      audio,
    );
    assert.equal(((await auto.json()) as any).cached, true);
  } finally {
    await stopApp(harness);
  }
});

/** 用 macOS 的 say + afconvert 合成一句话，返回 wav 路径；不可用时返回 null。 */
function synthesize(
  dir: string,
  text: string,
  voice: string,
): string | null {
  if (process.platform !== "darwin") return null;
  const say = "/usr/bin/say";
  const afconvert = "/usr/bin/afconvert";
  if (!existsSync(say) || !existsSync(afconvert)) return null;
  const aiff = path.join(dir, `${voice}.aiff`);
  const wav = path.join(dir, `${voice}.wav`);
  try {
    execFileSync(say, ["-v", voice, text, "-o", aiff], {
      env: { ...process.env, TMPDIR: dir },
      timeout: 60_000,
    });
    execFileSync(afconvert, ["-f", "WAVE", "-d", "LEI16@16000", "-c", "1", aiff, wav], {
      env: { ...process.env, TMPDIR: dir },
      timeout: 60_000,
    });
    return wav;
  } catch {
    return null;
  }
}

/** 启动一个使用真实引擎（不走注入）的 app，返回 base / 关闭函数。 */
async function startRealApp(dir: string): Promise<{
  base: string;
  app: App;
  stop: () => Promise<void>;
}> {
  const dbDir = mkdtempSync(path.join(dir, "db-"));
  const app = createApp({ dbPath: path.join(dbDir, "test.db") });
  await new Promise<void>((resolve) => app.server.listen(0, "127.0.0.1", resolve));
  const address = app.server.address() as AddressInfo;
  return {
    base: `http://127.0.0.1:${address.port}`,
    app,
    stop: async () => {
      app.realtime.close();
      await new Promise<void>((resolve) => app.server.close(() => resolve()));
      app.db.close();
    },
  };
}

test("auto language detection picks English for English speech and Chinese for Chinese", async (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "paopao-asr-auto-"));
  const enWav = synthesize(dir, "Can we meet at seven tonight? I will bring the documents.", "Samantha");
  const zhWav = synthesize(dir, "今天天气很好，我们一起去看电影吧", "Tingting");
  if (!enWav || !zhWav) {
    rmSync(dir, { recursive: true, force: true });
    t.skip("缺少 say/afconvert，跳过真实语言检测");
    return;
  }

  const previousEngine = process.env.ASR_ENGINE;
  const previousLangs = process.env.ASR_LANGS;
  process.env.ASR_ENGINE = "native";
  process.env.ASR_LANGS = "zh-CN,en-US";
  let real: Awaited<ReturnType<typeof startRealApp>> | null = null;
  try {
    real = await startRealApp(dir);
    assert.equal(real.app.asr.status().autoLang, true);
    assert.deepEqual(real.app.asr.status().languages, ["zh-CN", "en-US"]);

    const a = await login(real.base, "13800000001");
    const data = await bootstrap(real.base, a.token);
    const conversation = data.conversations.find((item: any) => item.isPartner);

    const runAuto = async (wavPath: string) => {
      const audio = Buffer.from(readFileSync(wavPath));
      const media = await uploadVoice(real!.base, a.token, conversation.id, audio);
      await sendVoiceMessage(real!.base, a.token, conversation.id, media, 4);
      const response = await postWav(
        real!.base,
        a.token,
        `/api/media/${encodeURIComponent(media.id)}/transcribe?lang=auto`,
        audio,
      );
      const payload = (await response.json()) as any;
      assert.equal(response.status, 200, JSON.stringify(payload));
      return payload;
    };

    const english = await runAuto(enWav);
    assert.equal(english.transcript.lang, "en-US", JSON.stringify(english));
    assert.match(english.transcript.text.toLowerCase(), /documents|meet|seven/);
    assert.ok(
      Array.isArray(english.alternatives) && english.alternatives.length >= 2,
      "应返回各语言候选",
    );
    const zhCandidate = english.alternatives.find(
      (item: any) => item.lang === "zh-CN",
    );
    const enCandidate = english.alternatives.find(
      (item: any) => item.lang === "en-US",
    );
    assert.ok(enCandidate.confidence > zhCandidate.confidence);

    const chinese = await runAuto(zhWav);
    assert.equal(chinese.transcript.lang, "zh-CN", JSON.stringify(chinese));
    assert.match(chinese.transcript.text, /电影|天气/);
    // 标点默认开启：中文结果应带逗号或句号，可读性更好
    assert.match(chinese.transcript.text, /[，。？！]/);
  } finally {
    await real?.stop();
    rmSync(dir, { recursive: true, force: true });
    if (previousEngine === undefined) delete process.env.ASR_ENGINE;
    else process.env.ASR_ENGINE = previousEngine;
    if (previousLangs === undefined) delete process.env.ASR_LANGS;
    else process.env.ASR_LANGS = previousLangs;
  }
});

test("native macOS engine transcribes synthesized speech end to end", async (t) => {
  if (process.platform !== "darwin") {
    t.skip("native engine 只在 macOS 上可用");
    return;
  }
  const say = "/usr/bin/say";
  const afconvert = "/usr/bin/afconvert";
  if (!existsSync(say) || !existsSync(afconvert)) {
    t.skip("缺少 say/afconvert");
    return;
  }

  const dir = mkdtempSync(path.join(os.tmpdir(), "paopao-asr-native-"));
  const aiff = path.join(dir, "speech.aiff");
  const wav = path.join(dir, "speech.wav");
  try {
    execFileSync(
      say,
      ["-v", "Tingting", "今天天气很好，我们一起去看电影吧", "-o", aiff],
      { env: { ...process.env, TMPDIR: dir }, timeout: 60_000 },
    );
    execFileSync(afconvert, ["-f", "WAVE", "-d", "LEI16", "-c", "1", aiff, wav], {
      env: { ...process.env, TMPDIR: dir },
      timeout: 60_000,
    });
  } catch (error) {
    rmSync(dir, { force: true, recursive: true });
    t.skip(`无法生成测试语音：${error instanceof Error ? error.message : error}`);
    return;
  }

  const audio = Buffer.from(
    await import("node:fs").then((fs) => fs.readFileSync(wav)),
  );
  parseWav(audio);

  const previousEngine = process.env.ASR_ENGINE;
  process.env.ASR_ENGINE = "native";
  process.env.ASR_ALLOW_NETWORK = "0";
  const harnessDir = mkdtempSync(path.join(os.tmpdir(), "paopao-asr-native-db-"));
  const app = createApp({ dbPath: path.join(harnessDir, "test.db") });
  try {
    assert.equal(app.asr.enabled, true);
    assert.equal(app.asr.status().engine, "native");
    await new Promise<void>((resolve) =>
      app.server.listen(0, "127.0.0.1", resolve),
    );
    const address = app.server.address() as AddressInfo;
    const base = `http://127.0.0.1:${address.port}`;
    const a = await login(base, "13800000001");
    const data = await bootstrap(base, a.token);
    const conversation = data.conversations.find((item: any) => item.isPartner);
    const media = await uploadVoice(base, a.token, conversation.id, audio);
    await sendVoiceMessage(base, a.token, conversation.id, media, 4);
    const response = await postWav(
      base,
      a.token,
      `/api/media/${encodeURIComponent(media.id)}/transcribe`,
      audio,
    );
    const payload = (await response.json()) as any;
    assert.equal(response.status, 200, JSON.stringify(payload));
    assert.equal(payload.transcript.engine, "macos-native");
    assert.match(payload.transcript.text, /电影/);
    assert.match(payload.transcript.text, /天气/);
  } finally {
    app.realtime.close();
    await new Promise<void>((resolve) => app.server.close(() => resolve()));
    app.db.close();
    rmSync(harnessDir, { recursive: true, force: true });
    rmSync(dir, { recursive: true, force: true });
    if (previousEngine === undefined) delete process.env.ASR_ENGINE;
    else process.env.ASR_ENGINE = previousEngine;
  }
});
