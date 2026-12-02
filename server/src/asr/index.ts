import { CloudAsr } from "./cloud.ts";
import { NativeMacAsr } from "./native.ts";
import {
  ASR_DEFAULTS,
  AsrError,
  type AsrEngine,
  type AsrStatus,
} from "./types.ts";

export type AsrConfig = {
  /** 项目根目录（开发时仓库根，Electron 里 app.getAppPath()） */
  rootDir: string;
  /** 可写工作目录：临时 WAV、按需编译的识别二进制 */
  workDir: string;
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
};

export type AsrCandidate = {
  lang: string;
  text: string;
  confidence?: number;
  durationMs: number;
};

export type AsrTranscription = {
  text: string;
  /** 实际采用的识别语言；自动检测时是检测出来的语言 */
  lang: string;
  engine: string;
  durationMs: number;
  confidence?: number;
  /** 自动检测时各语言的候选结果，便于排查与展示 */
  alternatives?: AsrCandidate[];
};

/** http 层只依赖这个接口，测试可以注入假实现。 */
export interface AsrService {
  readonly enabled: boolean;
  status(): AsrStatus;
  transcribe(
    userId: string,
    audio: Buffer,
    options?: { lang?: string },
  ): Promise<AsrTranscription>;
}

type ResolvedConfig = {
  rootDir: string;
  workDir: string;
  lang: string;
  auto: boolean;
  timeoutMs: number;
  allowNetwork: boolean;
  requestedEngine: string;
  apiUrl: string;
  apiKey: string;
  model: string;
  nativeBin: string;
  languages: string[];
  punctuation: boolean;
  earlyConfidence: number;
  platform: NodeJS.Platform;
};

/** 简单信号量：限制同时进行的识别任务，避免把 CPU 打满。 */
class Semaphore {
  private active = 0;
  private readonly waiting: Array<() => void> = [];
  private readonly limit: number;

  constructor(limit: number) {
    this.limit = limit;
  }

  async acquire(): Promise<void> {
    if (this.active < this.limit) {
      this.active += 1;
      return;
    }
    if (this.waiting.length >= 20) {
      throw new AsrError(429, "asr_busy", "现在排队转文字的语音太多了，稍后再试");
    }
    await new Promise<void>((resolve) => this.waiting.push(resolve));
    this.active += 1;
  }

  release(): void {
    this.active = Math.max(0, this.active - 1);
    const next = this.waiting.shift();
    if (next) next();
  }
}

/**
 * 语音转文字服务：选择引擎、限制频率、给出前端可用的 status。
 *
 * 引擎优先级（ASR_ENGINE=auto 时）：
 *   1. 配置了 ASR_API_KEY + ASR_API_URL → 云端（OpenAI 兼容协议）
 *   2. macOS → 系统 Speech.framework（离线、免密钥）
 *   3. 都没有 → 关闭，前端隐藏入口并提示
 */
export class Asr implements AsrService {
  private readonly config: ResolvedConfig;
  private readonly engine: AsrEngine | null;
  private readonly statusValue: AsrStatus;
  private readonly semaphore = new Semaphore(ASR_DEFAULTS.concurrency);
  private readonly buckets = new Map<string, { count: number; resetAt: number }>();

  constructor(config: AsrConfig) {
    const env = config.env ?? process.env;
    const platform = config.platform ?? process.platform;
    this.config = {
      rootDir: config.rootDir,
      workDir: config.workDir,
      lang: (env.ASR_LANG ?? ASR_DEFAULTS.lang).trim() || ASR_DEFAULTS.lang,
      auto: env.ASR_AUTO !== "0",
      timeoutMs: toPositiveInt(env.ASR_TIMEOUT_MS, ASR_DEFAULTS.timeoutMs),
      allowNetwork: env.ASR_ALLOW_NETWORK === "1",
      requestedEngine: (env.ASR_ENGINE ?? "auto").trim().toLowerCase() || "auto",
      apiUrl: (env.ASR_API_URL ?? "").trim(),
      apiKey: (env.ASR_API_KEY ?? "").trim(),
      model: (env.ASR_MODEL ?? "").trim() || "whisper-1",
      nativeBin: (env.ASR_NATIVE_BIN ?? "").trim(),
      languages: parseLanguageList(env.ASR_LANGS, ASR_DEFAULTS.lang),
      punctuation: env.ASR_PUNCTUATION !== "0",
      earlyConfidence: toConfidence(
        env.ASR_EARLY_CONFIDENCE,
        ASR_DEFAULTS.earlyConfidence,
      ),
      platform,
    };

    const resolved = this.resolveEngine();
    this.engine = resolved.engine;
    this.statusValue = {
      enabled: resolved.enabled,
      engine: resolved.kind,
      engineName: resolved.engine?.name ?? "none",
      lang: this.config.lang,
      autoLang: this.config.languages.length > 1,
      languages: this.config.languages,
      auto: this.config.auto,
      reason: resolved.reason,
    };
  }

  status(): AsrStatus {
    return { ...this.statusValue };
  }

  get enabled(): boolean {
    return this.statusValue.enabled;
  }

  private resolveEngine(): {
    engine: AsrEngine | null;
    enabled: boolean;
    kind: AsrStatus["engine"];
    reason?: string;
  } {
    const { requestedEngine, apiKey, apiUrl, platform } = this.config;
    const cloudConfigured = Boolean(apiKey && apiUrl);

    if (requestedEngine === "none" || requestedEngine === "off") {
      return {
        engine: null,
        enabled: false,
        kind: "none",
        reason: "语音转文字已关闭（ASR_ENGINE=none）",
      };
    }

    if (requestedEngine === "cloud" || requestedEngine === "openai") {
      if (!cloudConfigured) {
        return {
          engine: null,
          enabled: false,
          kind: "none",
          reason: "没有配置 ASR_API_KEY / ASR_API_URL",
        };
      }
      return { engine: this.createCloud(), enabled: true, kind: "cloud" };
    }

    const native = new NativeMacAsr({
      rootDir: this.config.rootDir,
      workDir: this.config.workDir,
      platform,
      timeoutMs: this.config.timeoutMs,
      allowNetwork: this.config.allowNetwork,
      punctuation: this.config.punctuation,
      binPath: this.config.nativeBin || undefined,
    });

    if (requestedEngine === "native" || requestedEngine === "macos") {
      if (!native.isSupported()) {
        return {
          engine: null,
          enabled: false,
          kind: "none",
          reason:
            platform === "darwin"
              ? "没有找到本机语音识别组件，请运行 pnpm asr:build"
              : "本地语音识别只支持 macOS，请配置云端识别",
        };
      }
      return { engine: native, enabled: true, kind: "native" };
    }

    // auto
    if (cloudConfigured) {
      return { engine: this.createCloud(), enabled: true, kind: "cloud" };
    }
    if (native.isSupported()) {
      return { engine: native, enabled: true, kind: "native" };
    }
    return {
      engine: null,
      enabled: false,
      kind: "none",
      reason:
        platform === "darwin"
          ? "本机语音识别组件还没编译好，请运行 pnpm asr:build"
          : "当前系统暂不支持语音转文字，可用 ASR_API_KEY 配置云端识别",
    };
  }

  private createCloud(): CloudAsr {
    return new CloudAsr({
      url: this.config.apiUrl,
      apiKey: this.config.apiKey,
      model: this.config.model,
      timeoutMs: this.config.timeoutMs,
    });
  }

  private checkRate(userId: string): void {
    const now = Date.now();
    const bucket = this.buckets.get(userId);
    if (!bucket || bucket.resetAt <= now) {
      this.buckets.set(userId, {
        count: 1,
        resetAt: now + 60_000,
      });
      if (this.buckets.size > 5000) {
        for (const [key, value] of this.buckets) {
          if (value.resetAt <= now) this.buckets.delete(key);
        }
      }
      return;
    }
    if (bucket.count >= ASR_DEFAULTS.ratePerMinute) {
      throw new AsrError(429, "asr_rate_limited", "转文字太频繁了，休息一下再试");
    }
    bucket.count += 1;
  }

  /**
   * 转写一段 WAV（已通过 parseWav 校验）。
   *
   * `lang = auto`（或留空）时：本机引擎会并行用配置里的多个语言各识别一遍，
   * 再按置信度挑最优；云端引擎不传语言，让服务商自己判语种。
   * 指定语言时只识别一遍。
   */
  async transcribe(
    userId: string,
    audio: Buffer,
    options: { lang?: string } = {},
  ): Promise<AsrTranscription> {
    const engine = this.engine;
    if (!engine) {
      throw new AsrError(
        501,
        "asr_unavailable",
        this.statusValue.reason ?? "当前环境不支持语音转文字",
      );
    }
    this.checkRate(userId);

    const requested = (options.lang ?? "").trim().slice(0, 20);
    const autoRequested =
      !requested || requested.toLowerCase() === "auto" || requested.toLowerCase() === "detect";
    const multiLocales =
      this.config.languages.length > 1 && engine.supportsMultiLocale === true;

    await this.semaphore.acquire();
    try {
      if (autoRequested && multiLocales) {
        return await this.transcribeMulti(engine, audio);
      }
      const lang = autoRequested ? "" : normalizeLang(requested);
      const result = await engine.transcribe(audio, lang);
      if (!result.text) {
        throw new AsrError(422, "asr_no_speech", "没有听清这段语音，换个地方再试试");
      }
      return {
        text: result.text,
        lang: autoRequested ? "auto" : lang,
        engine: engine.name,
        durationMs: result.durationMs,
        confidence: result.confidence,
      };
    } finally {
      this.semaphore.release();
    }
  }

  /**
   * 多语言识别，按置信度+文字特征选最优。
   *
   * 依次尝试配置的语言：第一种（默认中文）置信度足够高就直接用它，
   * 不再跑其它语言——中文语音只需要 ~0.4s，英文语音才会多跑一轮
   * （用中文识别器听英文置信度通常只有 0.2~0.4）。这样既保证准确，
   * 又不会让每条中文语音都白等 2 秒的英文识别。
   */
  private async transcribeMulti(
    engine: AsrEngine,
    audio: Buffer,
  ): Promise<AsrTranscription> {
    const locales = this.config.languages;
    const candidates: AsrCandidate[] = [];
    const failures: unknown[] = [];
    for (const lang of locales) {
      try {
        const result = await engine.transcribe(audio, lang);
        candidates.push({
          lang,
          text: result.text,
          confidence: result.confidence,
          durationMs: result.durationMs,
        });
        if (result.text.trim() && typeof result.confidence === "number") {
          if (result.confidence >= this.config.earlyConfidence) break;
          // 中文识别器给出“以汉字为主”的结果时基本可以确定是中文：
          // 英文被中文识别器听错时通常是一串拉丁字母夹几个汉字，汉字占比很低。
          // 这样中英混说的语音不用白等一轮英文识别（约省 2 秒）。
          if (
            lang.toLowerCase().startsWith("zh") &&
            result.confidence >= 0.5 &&
            cjkRatio(result.text) >= 0.5
          ) {
            break;
          }
        }
      } catch (error) {
        failures.push(error);
      }
    }

    const best = pickBestCandidate(candidates);
    if (!best) {
      // 全都失败时把最有价值的错误抛给前端（例如未授权、超时）
      const firstFailure = failures.find(
        (error) => !(error instanceof AsrError && error.status === 422),
      );
      if (firstFailure instanceof AsrError) throw firstFailure;
      if (failures[0] instanceof Error) throw failures[0];
      throw new AsrError(422, "asr_no_speech", "没有听清这段语音，换个地方再试试");
    }

    return {
      text: best.text,
      lang: best.lang,
      engine: engine.name,
      durationMs: best.durationMs,
      confidence: best.confidence,
      alternatives: candidates,
    };
  }
}

const CJK_CHAR = /[\u3400-\u9fff\uf900-\ufaff]/;

/** 汉字占非空白字符的比例，用来判断“这段文本像不像中文”。 */
export function cjkRatio(text: string): number {
  const chars = [...text].filter((char) => !/\s/u.test(char));
  if (!chars.length) return 0;
  let cjk = 0;
  for (const char of chars) if (CJK_CHAR.test(char)) cjk += 1;
  return cjk / chars.length;
}

/**
 * 给候选结果打分：置信度为主，再用“文字是否像该语言”做小修正。
 * 例如中文识别器把英文硬翻成汉字、英文识别器把中文听成拉丁字母，
 * 这两种情况即使置信度略高也不该被选中。
 */
export function scoreCandidate(candidate: AsrCandidate): number {
  const text = (candidate.text ?? "").trim();
  if (!text) return Number.NEGATIVE_INFINITY;
  let score = Number.isFinite(candidate.confidence)
    ? Number(candidate.confidence)
    : 0.5;
  const isChinese = candidate.lang.toLowerCase().startsWith("zh");
  const hasCjk = CJK_CHAR.test(text);
  if (isChinese && !hasCjk) score -= 0.25;
  if (!isChinese && hasCjk) score -= 0.25;
  return score;
}

export function pickBestCandidate(
  candidates: AsrCandidate[],
): AsrCandidate | null {
  let best: AsrCandidate | null = null;
  let bestScore = Number.NEGATIVE_INFINITY;
  for (const candidate of candidates) {
    const score = scoreCandidate(candidate);
    if (score > bestScore) {
      best = candidate;
      bestScore = score;
    }
  }
  return best;
}

/** 归一化 `zh_cn` / `zh-CN` / `ZH-cn` 这类写法。 */
export function normalizeLang(value: string): string {
  const trimmed = value.trim().replace(/_/g, "-");
  if (!trimmed) return ASR_DEFAULTS.lang;
  const [language, ...rest] = trimmed.split("-");
  const region = rest.join("-");
  if (!language) return ASR_DEFAULTS.lang;
  if (!region) return language.toLowerCase();
  return `${language.toLowerCase()}-${region.toUpperCase()}`;
}

function parseLanguageList(raw: string | undefined, fallback: string): string[] {
  const source = (raw ?? "").trim();
  // 没显式配置 ASR_LANGS 时：默认语言优先，再带上内置的英文，这样英文语音不会
  // 被中文识别器硬翻成汉字。
  const list = source
    ? source.split(/[,;\s]+/).filter(Boolean)
    : [fallback, ...ASR_DEFAULTS.languages];
  const normalized: string[] = [];
  for (const item of list) {
    const lang = normalizeLang(item);
    if (!normalized.includes(lang)) normalized.push(lang);
    if (normalized.length >= ASR_DEFAULTS.maxLocales) break;
  }
  return normalized.length ? normalized : [normalizeLang(fallback)];
}

function toConfidence(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1) return fallback;
  return parsed;
}

function toPositiveInt(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed) : fallback;
}

export function createAsr(config: AsrConfig): Asr {
  return new Asr(config);
}

export { AsrError } from "./types.ts";
export type { AsrStatus } from "./types.ts";
