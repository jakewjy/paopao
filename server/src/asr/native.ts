import { spawn } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync, unlinkSync } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import {
  AsrError,
  type AsrEngine,
  type AsrEngineResult,
} from "./types.ts";

const HELPER_NAME = "speech-transcribe";
const SOURCE_RELATIVE = path.join("server", "asr", "macos", "speech_transcribe.m");

export type NativeAsrOptions = {
  /** 项目根目录：开发时是仓库根，Electron 里是 app.getAppPath() */
  rootDir: string;
  /** 运行时可写目录：存放临时 WAV 与按需编译的二进制 */
  workDir: string;
  platform?: NodeJS.Platform;
  timeoutMs: number;
  allowNetwork: boolean;
  /** 让系统识别补上标点（默认开） */
  punctuation?: boolean;
  /** 环境变量 ASR_NATIVE_BIN 指定的二进制 */
  binPath?: string;
};

type HelperJson = {
  ok?: boolean;
  text?: string;
  locale?: string;
  onDevice?: boolean;
  elapsedMs?: number;
  confidence?: number;
  punctuation?: boolean;
  code?: string;
  error?: string;
};

/**
 * macOS 原生识别：调用系统 Speech.framework（默认离线、on-device）。
 *
 * 二进制由 scripts/build-asr-native.mjs 预先编译；如果用户直接 `pnpm dev`
 * 没跑构建，这里会在第一次转写时按需用 clang 编译一份到 workDir。
 */
export class NativeMacAsr implements AsrEngine {
  readonly name = "macos-native";
  readonly supportsMultiLocale = true;
  private readonly options: NativeAsrOptions;
  private buildPromise: Promise<string> | null = null;

  constructor(options: NativeAsrOptions) {
    this.options = options;
  }

  private get workDir(): string {
    return this.options.workDir;
  }

  private get platform(): NodeJS.Platform {
    return this.options.platform ?? process.platform;
  }

  /** 是否有机会在本机跑起来（用于启动时给前端一个 enabled 判断）。 */
  isSupported(): boolean {
    if (this.platform !== "darwin") return false;
    if (this.options.binPath && existsSync(this.options.binPath)) return true;
    return this.candidateBins().some((candidate) => existsSync(candidate)) ||
      existsSync(this.sourcePath());
  }

  private sourcePath(): string {
    return path.join(this.options.rootDir, SOURCE_RELATIVE);
  }

  private builtPath(): string {
    return path.join(this.options.workDir, HELPER_NAME);
  }

  private candidateBins(): string[] {
    const list: string[] = [];
    if (this.options.binPath) list.push(this.options.binPath);
    list.push(path.join(this.options.rootDir, "build", "asr", HELPER_NAME));
    list.push(this.builtPath());
    return list;
  }

  private resolveBinary(): string | null {
    for (const candidate of this.candidateBins()) {
      if (existsSync(candidate)) return candidate;
    }
    return null;
  }

  /** 按需编译 helper；并发调用共享同一个编译 Promise。 */
  private ensureBinary(): Promise<string> {
    const existing = this.resolveBinary();
    if (existing) return Promise.resolve(existing);
    if (this.platform !== "darwin") {
      return Promise.reject(
        new AsrError(501, "asr_unavailable", "当前系统暂不支持本地语音转文字"),
      );
    }
    if (!this.buildPromise) {
      this.buildPromise = this.build().catch((error: unknown) => {
        this.buildPromise = null;
        throw error;
      });
    }
    return this.buildPromise;
  }

  private async build(): Promise<string> {
    const source = this.sourcePath();
    if (!existsSync(source)) {
      throw new AsrError(
        501,
        "asr_unavailable",
        "缺少语音识别组件，请先运行 pnpm asr:build",
      );
    }
    mkdirSync(this.options.workDir, { recursive: true });
    const tmp = path.join(this.options.workDir, "tmp");
    mkdirSync(tmp, { recursive: true });
    const out = this.builtPath();
    await new Promise<void>((resolve, reject) => {
      const child = spawn(
        "/usr/bin/clang",
        [
          "-fobjc-arc",
          "-O2",
          "-framework",
          "Foundation",
          "-framework",
          "Speech",
          "-o",
          out,
          source,
        ],
        { env: { ...process.env, TMPDIR: tmp }, stdio: ["ignore", "pipe", "pipe"] },
      );
      let stderr = "";
      child.stderr.on("data", (chunk: Buffer) => {
        stderr += chunk.toString();
      });
      const timer = setTimeout(() => {
        child.kill("SIGKILL");
        reject(new AsrError(504, "build_timeout", "语音识别组件编译超时"));
      }, 120_000);
      child.on("error", (error: Error) => {
        clearTimeout(timer);
        reject(
          new AsrError(
            501,
            "asr_unavailable",
            `无法编译语音识别组件：${error.message}`,
          ),
        );
      });
      child.on("close", (code: number | null) => {
        clearTimeout(timer);
        if (code === 0 && existsSync(out)) resolve();
        else {
          reject(
            new AsrError(
              501,
              "asr_unavailable",
              `无法编译语音识别组件${stderr ? `：${stderr.slice(0, 300)}` : ""}`,
            ),
          );
        }
      });
    });
    return out;
  }

  async transcribe(audio: Buffer, lang: string): Promise<AsrEngineResult> {
    const binary = await this.ensureBinary();
    mkdirSync(this.options.workDir, { recursive: true });
    const tmp = path.join(this.options.workDir, "tmp");
    mkdirSync(tmp, { recursive: true });
    const audioPath = path.join(tmp, `${randomUUID()}.wav`);
    writeFileSync(audioPath, audio);

    try {
      const startedAt = Date.now();
      const payload = await this.runHelper(binary, audioPath, lang);
      const elapsed = Date.now() - startedAt;
      if (payload.ok === false) throw mapHelperError(payload);
      const text = normalizeText(payload.text ?? "");
      const confidence = Number(payload.confidence);
      return {
        text,
        durationMs: Number.isFinite(payload.elapsedMs) ? Number(payload.elapsedMs) : elapsed,
        confidence: Number.isFinite(confidence)
          ? Math.min(1, Math.max(0, confidence))
          : undefined,
      };
    } finally {
      try {
        unlinkSync(audioPath);
      } catch {
        // 临时文件清理失败不影响结果
      }
    }
  }

  private runHelper(
    binary: string,
    audioPath: string,
    lang: string,
  ): Promise<HelperJson> {
    return new Promise((resolve, reject) => {
      const child = spawn(binary, [audioPath, lang], {
        env: {
          ...process.env,
          ASR_TIMEOUT_MS: String(this.options.timeoutMs),
          ASR_PUNCTUATION: this.options.punctuation === false ? "0" : "1",
          ...(this.options.allowNetwork ? { ASR_ALLOW_NETWORK: "1" } : {}),
        },
        stdio: ["ignore", "pipe", "pipe"],
      });
      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (chunk: Buffer) => {
        stdout += chunk.toString();
      });
      child.stderr.on("data", (chunk: Buffer) => {
        stderr += chunk.toString();
      });
      const timer = setTimeout(() => {
        child.kill("SIGKILL");
        reject(new AsrError(504, "asr_timeout", "语音识别超时了，请稍后再试"));
      }, this.options.timeoutMs + 8_000);

      child.on("error", (error: Error) => {
        clearTimeout(timer);
        reject(
          new AsrError(501, "asr_unavailable", `语音识别组件启动失败：${error.message}`),
        );
      });
      child.on("close", () => {
        clearTimeout(timer);
        const parsed = parseHelperOutput(stdout);
        if (parsed) {
          resolve(parsed);
          return;
        }
        reject(
          new AsrError(
            500,
            "asr_failed",
            `语音识别失败${stderr ? `：${stderr.trim().split("\n").at(-1)?.slice(0, 200)}` : ""}`,
          ),
        );
      });
    });
  }
}

function parseHelperOutput(stdout: string): HelperJson | null {
  const lines = stdout
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = lines[i];
    if (!line.startsWith("{")) continue;
    try {
      return JSON.parse(line) as HelperJson;
    } catch {
      // 继续向前找
    }
  }
  return null;
}

function mapHelperError(payload: HelperJson): AsrError {
  const message = payload.error?.trim();
  switch (payload.code) {
    case "authorization":
      return new AsrError(
        501,
        "asr_unauthorized",
        "系统还没有授权语音识别，请在系统设置 → 隐私与安全性 → 语音识别里允许「泡泡」",
      );
    case "unavailable":
      return new AsrError(
        501,
        "asr_unavailable",
        "这台 Mac 暂时不可用本地语音识别，请检查系统语言包或改用云端识别",
      );
    case "unsupported-locale":
      return new AsrError(400, "unsupported_locale", "这个语言的语音识别还没有装好");
    case "decode":
      return new AsrError(400, "invalid_audio", "这段语音没法读取，请重新录制");
    case "timeout":
      return new AsrError(504, "asr_timeout", "语音识别超时了，请稍后再试");
    default:
      return new AsrError(500, "asr_failed", message || "语音识别失败，请稍后再试");
  }
}

export function normalizeText(raw: string): string {
  return raw
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 2000);
}
