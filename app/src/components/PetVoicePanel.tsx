/**
 * 小泡泡 · 语音面板（展示组件，设计见 AI_PET_SPEC.md §十五）
 *
 * 职责边界：
 * - 只负责渲染：不做存储、不调 speechSynthesis / getUserMedia / fetch；
 * - 所有状态与动作都来自 AiPet 控制器（open / phase / prefs / voices …）；
 * - 位置由控制器决定：推荐在 `.ai-pet` 层里用 `.ai-pet-pop` 包裹本组件再定位；
 *   直接挂在 `.ai-pet` 下时由 petVoice.css 的兜底规则放到宠物上方。
 *
 * 面板宽 340–380px（桌面 only，手机端由控制器不渲染）。
 */
import { useMemo } from "react";
import type { CSSProperties, ReactNode } from "react";
import type { PetVoiceOption, PetVoicePrefs } from "../petVoice.ts";
import { Icon } from "./Icon";

export type PetVoicePhase =
  | "idle"
  | "listening"
  | "transcribing"
  | "speaking"
  | "result"
  | "error";

export type PetVoicePanelProps = {
  open: boolean;
  phase: PetVoicePhase;
  transcript: string;
  reply: string;
  error: string;
  supported: boolean;
  asrEnabled: boolean;
  prefs: PetVoicePrefs;
  voices: PetVoiceOption[];
  settingsOpen: boolean;
  onClose: () => void;
  onMic: () => void;
  onStop: () => void;
  onOpenCard: () => void;
  onOpenSettings: () => void;
  onCloseSettings: () => void;
  onSelectVoice: (uri: string) => void;
  onTestVoice: () => void;
  onUpdatePrefs: (patch: Partial<PetVoicePrefs>) => void;
  onAskAi: () => void;
  onRetry: () => void;
  onDismissError: () => void;
};

const PHASE_STATUS: Record<PetVoicePhase, string> = {
  idle: "在呢",
  listening: "我在听…",
  transcribing: "正在听清…",
  speaking: "正在说…",
  result: "说完了",
  error: "没听清",
};

/** 语言代码 → 短展示名（设置里的音色列表用，避免一长串 en-US）。 */
const LANG_LABELS: Record<string, string> = {
  "zh-cn": "中文",
  "zh-sg": "中文",
  "zh-hans": "中文",
  zh: "中文",
  "zh-tw": "繁中",
  "zh-hk": "繁中",
  "zh-hant": "繁中",
  yue: "粤语",
  "yue-hant-hk": "粤语",
  "yue-hans-cn": "粤语",
  "en-us": "English",
  "en-gb": "English",
  en: "English",
  "ja-jp": "日本語",
  "ko-kr": "한국어",
  "fr-fr": "Français",
  "de-de": "Deutsch",
  "es-es": "Español",
};

function langLabel(lang: string): string {
  const key = (lang ?? "").toLowerCase();
  if (!key) return "未知";
  return LANG_LABELS[key] ?? lang;
}

function isChineseVoice(voice: PetVoiceOption): boolean {
  const lang = (voice.lang ?? "").toLowerCase();
  if (lang.startsWith("zh") || lang.startsWith("yue")) return true;
  const name = (voice.name ?? "").toLowerCase();
  return (
    name.includes("中文") ||
    name.includes("普通话") ||
    name.includes("國語") ||
    name.includes("国语") ||
    name.includes("粤语") ||
    name.includes("粵語") ||
    name.includes("chinese")
  );
}

function formatClock(date: Date): string {
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

function formatNumber(value: number): string {
  return String(Math.round(value * 100) / 100);
}

function voiceOptionLabel(voice: PetVoiceOption): string {
  const where = voice.local ? "本地" : "在线";
  return `${voice.name}（${langLabel(voice.lang)}·${where}）`;
}

export function PetVoicePanel(props: PetVoicePanelProps) {
  const {
    open,
    phase,
    transcript,
    reply,
    error,
    supported,
    asrEnabled,
    prefs,
    voices,
    settingsOpen,
    onClose,
    onMic,
    onStop,
    onOpenCard,
    onOpenSettings,
    onCloseSettings,
    onSelectVoice,
    onTestVoice,
    onUpdatePrefs,
    onAskAi,
    onRetry,
    onDismissError,
  } = props;

  const clock = useMemo(() => formatClock(new Date()), []);
  const rateProgress = Math.round(((prefs.rate - 0.8) / (1.4 - 0.8)) * 100);
  const pitchProgress = Math.round(((prefs.pitch - 0.8) / (1.3 - 0.8)) * 100);
  const chineseVoices = useMemo(() => voices.filter(isChineseVoice), [voices]);
  const otherVoices = useMemo(() => voices.filter((voice) => !isChineseVoice(voice)), [voices]);
  const hasChineseMaleVoice = useMemo(
    () => chineseVoices.some((voice) => !voice.female),
    [chineseVoices],
  );

  if (!open) return null;

  const micDisabled = !asrEnabled;
  const statusText = settingsOpen ? "声音与音色" : PHASE_STATUS[phase];

  const header = settingsOpen ? (
    <div className="ai-pet-voice-head">
      <button
        type="button"
        className="ai-pet-voice-head-btn"
        aria-label="返回语音面板"
        title="返回"
        onClick={onCloseSettings}
      >
        <Icon name="chevronLeft" size={15} />
      </button>
      <span className="ai-pet-voice-title">
        <b>声音与音色</b>
        <small>调好立刻生效</small>
      </span>
      <button
        type="button"
        className="ai-pet-voice-head-btn"
        aria-label="关闭语音面板"
        title="关闭"
        onClick={onClose}
      >
        <Icon name="close" size={14} />
      </button>
    </div>
  ) : (
    <div className="ai-pet-voice-head">
      <span className="ai-pet-voice-face" aria-hidden="true">
        🫧
      </span>
      <span className="ai-pet-voice-title">
        <b>小泡泡</b>
        <small>
          {statusText}
          <span className="ai-pet-voice-clock"> · {clock}</span>
        </small>
      </span>
      <button
        type="button"
        className="ai-pet-voice-head-btn"
        aria-label="关闭语音面板"
        title="关闭"
        onClick={onClose}
      >
        <Icon name="close" size={14} />
      </button>
    </div>
  );

  let body: ReactNode = null;
  if (settingsOpen) {
    body = (
      <div
        className="ai-pet-voice-body ai-pet-voice-settings"
        data-testid="ai-pet-voice-settings-panel"
      >
        <div className="ai-pet-voice-row">
          <span className="ai-pet-voice-row-label">
            <b>语音</b>
            <small>让它开口说话</small>
          </span>
          <button
            type="button"
            role="switch"
            aria-checked={prefs.enabled}
            aria-label="语音开关"
            className="ai-pet-voice-switch"
            data-testid="ai-pet-voice-enabled"
            onClick={() => onUpdatePrefs({ enabled: !prefs.enabled })}
          >
            <i aria-hidden="true" />
          </button>
        </div>

        <div className="ai-pet-voice-row">
          <span className="ai-pet-voice-row-label">
            <b>点击自动听</b>
            <small>点一下就打开麦克风</small>
          </span>
          <button
            type="button"
            role="switch"
            aria-checked={prefs.autoListen}
            aria-label="点击自动听"
            className="ai-pet-voice-switch"
            data-testid="ai-pet-voice-autolisten"
            disabled={!prefs.enabled || !asrEnabled}
            onClick={() => onUpdatePrefs({ autoListen: !prefs.autoListen })}
          >
            <i aria-hidden="true" />
          </button>
        </div>

        <div className="ai-pet-voice-row is-stack">
          <span className="ai-pet-voice-row-label">
            <b>单击小泡泡</b>
            <small>想要语音还是原来的快捷卡</small>
          </span>
          <select
            className="ai-pet-voice-select"
            data-testid="ai-pet-voice-click-mode"
            value={prefs.clickAction}
            onChange={(event) =>
              onUpdatePrefs({
                clickAction: event.currentTarget.value === "card" ? "card" : "voice",
              })
            }
          >
            <option value="voice">语音对话</option>
            <option value="card">快捷卡</option>
          </select>
        </div>

        <div className="ai-pet-voice-group">
          <div className="ai-pet-voice-group-head">
            <b>音色</b>
            <small>{supported ? "系统自带，不用下载" : "这台浏览器不能朗读"}</small>
          </div>
          <div className="ai-pet-voice-voice-row">
            <select
              className="ai-pet-voice-select"
              data-testid="ai-pet-voice-select"
              aria-label="选择音色"
              value={prefs.voiceURI ?? ""}
              disabled={!supported}
              onChange={(event) => onSelectVoice(event.currentTarget.value)}
            >
              <option value="">
                {prefs.gender === "male"
                  ? "自动（最好听的中文男声）"
                  : "自动（最好听的中文女声）"}
              </option>
              {chineseVoices.length > 0 && (
                <optgroup label="中文">
                  {chineseVoices.map((voice) => (
                    <option key={voice.uri} value={voice.uri}>
                      {voiceOptionLabel(voice)}
                    </option>
                  ))}
                </optgroup>
              )}
              {otherVoices.length > 0 && (
                <optgroup label="其它语言">
                  {otherVoices.map((voice) => (
                    <option key={voice.uri} value={voice.uri}>
                      {voiceOptionLabel(voice)}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
            <button
              type="button"
              className="ai-pet-voice-test"
              data-testid="ai-pet-voice-test"
              disabled={!supported}
              onClick={onTestVoice}
            >
              试听
            </button>
          </div>
          {!supported && (
            <p className="ai-pet-voice-hint">
              当前浏览器没有语音朗读。在系统设置里装一个中文语音，或用文字跟我聊。
            </p>
          )}
          {supported && voices.length === 0 && (
            <p className="ai-pet-voice-hint">还没读到系统音色，点「试听」再试一次。</p>
          )}
          {supported && voices.length > 0 && prefs.gender === "male" && !hasChineseMaleVoice && (
            <p className="ai-pet-voice-hint">
              系统里没找到中文男声：可以在系统设置里装一个，或先手动挑个音色。
            </p>
          )}
        </div>

        <div className="ai-pet-voice-row is-stack">
          <span className="ai-pet-voice-row-label">
            <b>语速</b>
            <small className="ai-pet-voice-value">{formatNumber(prefs.rate)}×</small>
          </span>
          <input
            type="range"
            className="ai-pet-voice-range"
            data-testid="ai-pet-voice-rate"
            aria-label="语速"
            min={0.8}
            max={1.4}
            step={0.05}
            value={prefs.rate}
            style={{ "--voice-progress": `${rateProgress}%` } as CSSProperties}
            onChange={(event) => onUpdatePrefs({ rate: Number(event.currentTarget.value) })}
          />
        </div>

        <div className="ai-pet-voice-row is-stack">
          <span className="ai-pet-voice-row-label">
            <b>音调</b>
            <small className="ai-pet-voice-value">{formatNumber(prefs.pitch)}</small>
          </span>
          <input
            type="range"
            className="ai-pet-voice-range"
            data-testid="ai-pet-voice-pitch"
            aria-label="音调"
            min={0.8}
            max={1.3}
            step={0.05}
            value={prefs.pitch}
            style={{ "--voice-progress": `${pitchProgress}%` } as CSSProperties}
            onChange={(event) => onUpdatePrefs({ pitch: Number(event.currentTarget.value) })}
          />
        </div>

        <div className="ai-pet-voice-row">
          <span className="ai-pet-voice-row-label">
            <b>新消息语音提醒</b>
            <small>免打扰会话不播</small>
          </span>
          <button
            type="button"
            role="switch"
            aria-checked={prefs.announce}
            aria-label="新消息语音提醒"
            className="ai-pet-voice-switch"
            data-testid="ai-pet-voice-announce"
            onClick={() => onUpdatePrefs({ announce: !prefs.announce })}
          >
            <i aria-hidden="true" />
          </button>
        </div>

        <p className="ai-pet-voice-hint">
          声音用系统自带语音，不下载音频；在宠物设置里切换女生 / 男生会自动换默认音色，
          手动选过音色则保留。
        </p>
      </div>
    );
  } else if (phase === "listening") {
    body = (
      <div className="ai-pet-voice-body ai-pet-voice-listen">
        <div className="ai-pet-voice-wave" aria-hidden="true">
          <i />
          <i />
          <i />
          <i />
          <i />
          <i />
          <i />
        </div>
        <b className="ai-pet-voice-state">我在听…</b>
        <p className="ai-pet-voice-sub">说完停一下，或者点停止。</p>
        <button type="button" className="ai-pet-voice-primary" onClick={onStop}>
          停止
        </button>
      </div>
    );
  } else if (phase === "transcribing") {
    body = (
      <div className="ai-pet-voice-body ai-pet-voice-busy">
        <span className="ai-pet-voice-dots" aria-hidden="true">
          <i />
          <i />
          <i />
        </span>
        <b className="ai-pet-voice-state">正在听清…</b>
        <p className="ai-pet-voice-sub">马上就好。</p>
      </div>
    );
  } else if (phase === "speaking") {
    body = (
      <div className="ai-pet-voice-body ai-pet-voice-speaking">
        <div className="ai-pet-voice-wave is-speaking" aria-hidden="true">
          <i />
          <i />
          <i />
          <i />
          <i />
          <i />
          <i />
        </div>
        <b className="ai-pet-voice-state">我在说…</b>
        {reply ? <p className="ai-pet-voice-sub">{reply}</p> : null}
        <button type="button" className="ai-pet-voice-primary is-quiet" onClick={onStop}>
          安静一下
        </button>
      </div>
    );
  } else if (phase === "result") {
    body = (
      <div className="ai-pet-voice-body ai-pet-voice-result">
        <p className="ai-pet-voice-heard">
          我听到：
          <b data-testid="ai-pet-voice-transcript">{transcript || "（没听清）"}</b>
        </p>
        {reply ? (
          <p className="ai-pet-voice-reply" data-testid="ai-pet-voice-reply">
            {reply}
          </p>
        ) : null}
        <div className="ai-pet-voice-actions">
          <button type="button" className="is-primary" onClick={onAskAi}>
            去问 AI 助手
          </button>
          <button type="button" onClick={onRetry}>
            再说一次
          </button>
        </div>
      </div>
    );
  } else if (phase === "error") {
    body = (
      <div className="ai-pet-voice-body ai-pet-voice-error" role="alert">
        <span className="ai-pet-voice-error-icon" aria-hidden="true">
          <Icon name="micOff" size={20} />
        </span>
        <b className="ai-pet-voice-state">没听清</b>
        <p className="ai-pet-voice-error-text" data-testid="ai-pet-voice-error">
          {error || "出了点小问题，再试一次？"}
        </p>
        <div className="ai-pet-voice-actions">
          <button type="button" className="is-primary" onClick={onRetry}>
            再试一次
          </button>
          <button type="button" onClick={onOpenCard}>
            改用文字
          </button>
        </div>
        <button type="button" className="ai-pet-voice-link" onClick={onDismissError}>
          知道了
        </button>
      </div>
    );
  } else {
    body = (
      <div className="ai-pet-voice-body ai-pet-voice-idle">
        <p className="ai-pet-voice-blurb">
          {supported ? "点一下麦克风，跟我说句话。" : "点一下麦克风，我听你说。"}
        </p>
        <button
          type="button"
          className="ai-pet-voice-mic"
          data-testid="ai-pet-mic"
          aria-label="开始说话"
          title="开始说话"
          disabled={micDisabled}
          onClick={onMic}
        >
          <span className="ai-pet-voice-mic-ring" aria-hidden="true" />
          <span className="ai-pet-voice-mic-ring ai-pet-voice-mic-ring-2" aria-hidden="true" />
          <Icon name="mic" size={26} />
        </button>
        {micDisabled ? (
          <>
            <p className="ai-pet-voice-note">语音识别暂时没开，先用文字吧。</p>
            <button type="button" className="ai-pet-voice-link" onClick={onOpenCard}>
              改用文字
            </button>
          </>
        ) : (
          <p className="ai-pet-voice-tips">试试「现在几点」「谁找我」「帮我回复」</p>
        )}
        {!supported && !micDisabled && (
          <p className="ai-pet-voice-note">这台浏览器不能朗读，我只能用文字回你。</p>
        )}
      </div>
    );
  }

  return (
    <div
      className="ai-pet-voice"
      data-testid="ai-pet-voice"
      data-voice-phase={phase}
      data-voice-settings={settingsOpen ? "open" : "closed"}
      role="dialog"
      aria-label="小泡泡语音"
    >
      {header}
      {body}
      {settingsOpen ? (
        <div className="ai-pet-voice-foot">
          <button type="button" className="ai-pet-voice-done" onClick={onCloseSettings}>
            完成
          </button>
        </div>
      ) : (
        <div className="ai-pet-voice-foot">
          <button
            type="button"
            className="ai-pet-voice-foot-btn"
            data-testid="ai-pet-voice-open-card"
            onClick={onOpenCard}
          >
            <Icon name="spark" size={14} />
            <span>快捷卡</span>
          </button>
          <button
            type="button"
            className="ai-pet-voice-foot-btn"
            data-testid="ai-pet-voice-settings"
            onClick={onOpenSettings}
          >
            <Icon name="music" size={14} />
            <span>音色</span>
          </button>
          <button
            type="button"
            className="ai-pet-voice-foot-btn"
            data-testid="ai-pet-voice-stop"
            onClick={onStop}
            title="立即静音 / 停止聆听"
          >
            <Icon name="pause" size={14} />
            <span>静音</span>
          </button>
        </div>
      )}
    </div>
  );
}
