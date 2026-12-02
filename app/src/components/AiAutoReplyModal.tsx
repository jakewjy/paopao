/**
 * AI 自动回复设置（按单个单聊会话生效）。
 *
 * 产品判断：AI 不知道本人现在在哪、到没到家，所以「状态类问题」必须由人给状态，
 * 否则宁可不回；用户也可以选择先回一句纯缓冲（不涉及事实）。
 */
import { useEffect, useState, type ClipboardEvent } from "react";
import { Icon } from "./Icon";
import { Modal } from "./Modal";
import {
  AI_FALLBACK_OPTIONS,
  AI_RETORT_OPTIONS,
  AI_TONE_OPTIONS,
  type AiAutoReplySettings,
  type AiConfigState,
  type AiConfigTestResult,
  type AiLeaveStatus,
  type AutoReplyFallback,
  type AutoReplyRetort,
  type AutoReplyTone,
} from "../ai.ts";
import {
  AI_PROVIDER_PRESETS,
  DEFAULT_AI_PROVIDER_ID,
  defaultModelFor,
  describeBaseUrlFix,
  findAiProviderPreset,
  findProviderForBaseUrl,
  looksLikeApiKey,
  looksLikeUrl,
  normalizeBaseUrl,
  type AiProviderId,
} from "../../../shared/aiProviders.ts";

type Props = {
  open: boolean;
  peerName: string;
  settings: AiAutoReplySettings | null;
  leaveStatus: AiLeaveStatus | null;
  saving: boolean;
  /** 当前用户的 AI 来源：自己的 API / 平台默认。 */
  aiConfig: AiConfigState | null;
  onSaveConfig: (input: { apiKey: string; baseUrl: string; model: string }) => Promise<void>;
  onTestConfig: (input: {
    apiKey?: string;
    baseUrl: string;
    model: string;
  }) => Promise<AiConfigTestResult>;
  onClearConfig: () => Promise<void>;
  onClose: () => void;
  onSave: (patch: {
    enabled: boolean;
    tone: AutoReplyTone;
    fallback: AutoReplyFallback;
    retort: AutoReplyRetort;
    provoke: boolean;
    leaveStatusText: string;
  }) => void;
};

const GUARD_TOPICS = ["借钱", "见面", "地址", "验证码", "身体不舒服", "工作"];

const STATUS_PRESETS = ["已到家", "还在路上", "在忙", "准备睡了"];

/** 「自定义」不是真实服务商：选它才允许手填接口地址和模型名。 */
const CUSTOM_PRESET_ID = "custom" as const;

/** 选服务商后自动填好的两组值（地址 / 模型）——普通用户只需要粘 Key。 */
function presetFields(id: Exclude<AiProviderId, "custom">): { baseUrl: string; model: string } {
  const preset = findAiProviderPreset(id) ?? findAiProviderPreset(DEFAULT_AI_PROVIDER_ID)!;
  return { baseUrl: preset.baseUrl, model: defaultModelFor(preset) };
}

export function AiAutoReplyModal({
  open,
  peerName,
  settings,
  leaveStatus,
  saving,
  aiConfig,
  onSaveConfig,
  onTestConfig,
  onClearConfig,
  onClose,
  onSave,
}: Props) {
  const [enabled, setEnabled] = useState(false);
  const [tone, setTone] = useState<AutoReplyTone>("self");
  const [fallback, setFallback] = useState<AutoReplyFallback>("none");
  const [retort, setRetort] = useState<AutoReplyRetort>("off");
  const [provoke, setProvoke] = useState(false);
  const [statusText, setStatusText] = useState("");

  // 我的 API：默认收起；没 Key 又没平台额度时自动展开，引导用户接入。
  // 地址 / 模型跟着服务商自动填，用户只需要粘 Key（普通用户不会填这两项）。
  const [apiOpen, setApiOpen] = useState(false);
  const [preset, setPreset] = useState<AiProviderId>(DEFAULT_AI_PROVIDER_ID);
  const [apiBaseUrl, setApiBaseUrl] = useState("");
  const [apiModel, setApiModel] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [apiBusy, setApiBusy] = useState<"save" | "test" | "clear" | null>(null);
  const [apiMessage, setApiMessage] = useState<{ ok: boolean; text: string } | null>(null);
  /** 自动纠正 / 粘错栏的提示（中性提示，不是报错）。 */
  const [apiFix, setApiFix] = useState<string | null>(null);

  // 每次打开时用服务端最新值重置草稿，避免沿上一次的临时修改。
  useEffect(() => {
    if (!open) return;
    setEnabled(settings?.enabled ?? false);
    setTone(settings?.tone ?? "self");
    setFallback(settings?.fallback ?? "none");
    setRetort(settings?.retort ?? "off");
    setProvoke(settings?.provoke ?? false);
    setStatusText(leaveStatus?.text ?? "");
    setApiKey("");
    setApiMessage(null);
    setApiFix(null);
    setApiOpen(!aiConfig?.own.configured && !aiConfig?.sharedAvailable);

    // 已经保存过配置：回显服务端值，并按接口地址反推出是哪个服务商；
    // 从没配置过：直接把 DeepSeek 的接口地址和模型填好 —— 用户只需要粘 Key，
    // 不用知道「接口地址」和「模型名」是什么（这正是这轮要解决的问题）。
    const saved = aiConfig?.own.configured && aiConfig.own.baseUrl ? aiConfig.own : null;
    if (saved) {
      setPreset(findProviderForBaseUrl(saved.baseUrl ?? "") ?? CUSTOM_PRESET_ID);
      setApiBaseUrl(saved.baseUrl ?? "");
      setApiModel(saved.model ?? "");
      return;
    }
    const defaults = presetFields(DEFAULT_AI_PROVIDER_ID);
    setPreset(DEFAULT_AI_PROVIDER_ID);
    setApiBaseUrl(defaults.baseUrl);
    setApiModel(defaults.model);
  }, [open, settings, leaveStatus, aiConfig]);

  const apiConfigured = Boolean(aiConfig?.own.configured);
  const apiAvailable = Boolean(aiConfig?.available);
  const sharedAvailable = Boolean(aiConfig?.sharedAvailable);

  /** 当前选中的真实服务商；null 表示「自定义」，允许手填地址和模型。 */
  const activePreset = preset === CUSTOM_PRESET_ID ? null : findAiProviderPreset(preset);
  const isCustom = activePreset === null;
  /** 预设服务商的模型下拉；保存过的旧模型不在列表里时也保留一项，避免悄悄改掉。 */
  const modelChoices = activePreset ? [...activePreset.models] : [];
  if (apiModel && !modelChoices.includes(apiModel)) modelChoices.unshift(apiModel);

  /** 保存 / 测试前统一归一化；返回 null 表示还没填全。 */
  const resolveEndpoint = (): { baseUrl: string; model: string } | null => {
    const normalized = normalizeBaseUrl(apiBaseUrl);
    const baseUrl = normalized.baseUrl || apiBaseUrl.trim();
    const model = apiModel.trim();
    if (!baseUrl || !model) {
      setApiMessage({
        ok: false,
        text: "先选一个服务商：接口地址和模型名会自动填好，你只要粘贴 Key",
      });
      return null;
    }
    return { baseUrl, model };
  };

  const saveApi = async () => {
    setApiMessage(null);
    const endpoint = resolveEndpoint();
    if (!endpoint) return;
    if (!apiConfigured && !apiKey.trim()) {
      setApiMessage({
        ok: false,
        text: activePreset
          ? `还差 API Key：点「去 ${activePreset.label} 复制 Key」，把 sk- 开头的那一串粘进来`
          : "还差 API Key：把服务商给你的那串密钥粘到「API Key」里",
      });
      return;
    }
    setApiBusy("save");
    try {
      await onSaveConfig({
        apiKey: apiKey.trim(),
        baseUrl: endpoint.baseUrl,
        model: endpoint.model,
      });
      setApiKey("");
      setApiFix(null);
      setApiMessage({ ok: true, text: "已保存。之后 AI 就用你自己的额度了。" });
      setApiOpen(false);
    } catch (error) {
      setApiMessage({
        ok: false,
        text: error instanceof Error ? error.message : "保存失败，请检查配置",
      });
    } finally {
      setApiBusy(null);
    }
  };

  const testApi = async () => {
    setApiMessage(null);
    const endpoint = resolveEndpoint();
    if (!endpoint) return;
    if (!apiConfigured && !apiKey.trim()) {
      setApiMessage({ ok: false, text: "请先粘贴 API Key 再测试" });
      return;
    }
    setApiBusy("test");
    try {
      const result = await onTestConfig({
        apiKey: apiKey.trim() || undefined,
        baseUrl: endpoint.baseUrl,
        model: endpoint.model,
      });
      setApiMessage(
        result.ok
          ? { ok: true, text: `连接成功（${result.model ?? endpoint.model}）` }
          : { ok: false, text: result.error ?? "连接失败" },
      );
    } catch (error) {
      setApiMessage({
        ok: false,
        text: error instanceof Error ? error.message : "连接失败",
      });
    } finally {
      setApiBusy(null);
    }
  };

  const clearApi = async () => {
    setApiBusy("clear");
    setApiMessage(null);
    try {
      await onClearConfig();
      setApiKey("");
      setApiFix(null);
      setApiMessage({ ok: true, text: "已清除，之后用平台默认额度（如果可用）" });
    } catch (error) {
      setApiMessage({
        ok: false,
        text: error instanceof Error ? error.message : "清除失败",
      });
    } finally {
      setApiBusy(null);
    }
  };

  const applyPreset = (nextPreset: AiProviderId) => {
    setPreset(nextPreset);
    setApiFix(null);
    setApiMessage(null);
    // 切到「自定义」时保留现在的地址 / 模型当起点，用户直接改就行。
    if (nextPreset === CUSTOM_PRESET_ID) return;
    const fields = presetFields(nextPreset);
    setApiBaseUrl(fields.baseUrl);
    setApiModel(fields.model);
  };

  /** 用户把 Key 粘进了「接口地址」：挪到 Key 栏。 */
  const moveKeyToKeyField = (key: string) => {
    setApiKey(key.trim());
    setApiBaseUrl("");
    setApiFix("这看起来是 API Key，已自动放进下面的「API Key」一栏；接口地址选上面的服务商会自动填好。");
  };

  /** 归一化「接口地址」里粘进来的内容：是 Key 就挪走、是密钥页面就自动换服务商。 */
  const absorbBaseUrl = (raw: string): boolean => {
    const value = raw.trim();
    if (!value) return false;
    if (looksLikeApiKey(value)) {
      moveKeyToKeyField(value);
      return true;
    }
    const normalized = normalizeBaseUrl(value);
    const note = describeBaseUrlFix(normalized);
    if (normalized.provider && normalized.fixes.includes("key_page")) {
      // 粘的是密钥管理页面（例如 platform.deepseek.com/api_keys）：
      // 直接切到对应服务商，地址和模型一起自动填好 —— 这正是最常见的错法。
      applyPreset(normalized.provider);
      setApiFix(note ?? "这是密钥页面，不是接口地址；已自动换成接口地址，Key 在下面粘。");
      return true;
    }
    if (normalized.baseUrl && normalized.baseUrl !== value) {
      setApiBaseUrl(normalized.baseUrl);
      setApiFix(note ?? "已自动整理成标准接口地址");
      return true;
    }
    return false;
  };

  const handleBaseUrlChange = (value: string) => {
    if (looksLikeApiKey(value)) {
      moveKeyToKeyField(value);
      return;
    }
    setApiBaseUrl(value);
    setApiFix(null);
  };

  const handleBaseUrlPaste = (event: ClipboardEvent<HTMLInputElement>) => {
    const text = event.clipboardData?.getData("text") ?? "";
    if (!text.trim()) return;
    if (absorbBaseUrl(text)) event.preventDefault();
  };

  const handleBaseUrlBlur = () => {
    if (!apiBaseUrl.trim()) return;
    absorbBaseUrl(apiBaseUrl);
  };

  const handleApiKeyChange = (value: string) => {
    // 把接口地址粘进 Key 栏：放回地址栏，并按域名自动切服务商。
    if (looksLikeUrl(value)) {
      const normalized = normalizeBaseUrl(value);
      setApiBaseUrl(normalized.baseUrl || value.trim());
      if (normalized.provider) {
        setPreset(normalized.provider);
        setApiModel(presetFields(normalized.provider).model);
      } else {
        setPreset(CUSTOM_PRESET_ID);
      }
      setApiKey("");
      setApiFix("刚才那个是接口地址，已放到「接口地址」一栏；Key 是 sk- 开头的那一串。");
      return;
    }
    setApiKey(value.replace(/\s+/g, ""));
  };

  /**
   * 底部那颗「保存」：如果用户刚在 API 表单里粘了 Key，先把 API 配置存了，
   * 再保存自动回复设置 —— 弹窗里有两个「保存」，点哪个都不该把刚粘的 Key 弄丢。
   */
  const saveEverything = async () => {
    if (saving) return;
    if (apiOpen && apiKey.trim()) {
      setApiMessage(null);
      const endpoint = resolveEndpoint();
      if (!endpoint) return;
      setApiBusy("save");
      try {
        await onSaveConfig({
          apiKey: apiKey.trim(),
          baseUrl: endpoint.baseUrl,
          model: endpoint.model,
        });
        setApiKey("");
        setApiFix(null);
        setApiOpen(false);
      } catch (error) {
        setApiMessage({
          ok: false,
          text: error instanceof Error ? error.message : "保存失败，请检查配置",
        });
        setApiBusy(null);
        return;
      }
      setApiBusy(null);
    }
    onSave({
      enabled,
      tone,
      fallback,
      retort,
      provoke,
      leaveStatusText: statusText,
    });
  };

  return (
    <Modal
      open={open}
      title="AI 自动回复"
      subtitle={`只对「${peerName}」生效 · 你不在时替你看语境回消息`}
      onClose={() => {
        if (!saving) onClose();
      }}
      width="md"
      footer={
        <div className="ai-auto-foot">
          <span className="ai-auto-foot-note">效果由服务端 AI 生成，发送前不经过你的手机</span>
          <div className="ai-auto-foot-actions">
            <button type="button" className="ghost-btn" onClick={onClose} disabled={saving}>
              取消
            </button>
            <button
              type="button"
              className="primary-btn"
              data-testid="ai-auto-save"
              disabled={saving || apiBusy !== null}
              onClick={() => void saveEverything()}
            >
              {saving ? "保存中…" : "保存"}
            </button>
          </div>
        </div>
      }
    >
      <div className="ai-auto-body" data-testid="ai-auto-modal">
        <div className="ai-auto-hero">
          <span className="ai-auto-hero-mark" aria-hidden="true">
            <Icon name="spark" size={16} />
          </span>
          <div>
            <b>你不在的时候，它替你回</b>
            <p>
              锁屏、切到别的 App 超过 3 分钟，或者干脆关掉页面，都算「不在」。
              AI 只读这段聊天（内容会发送给 AI 服务商），按你的语气回一条；
              回过的消息在你这边标「AI 代回」，你回来可以撤回或自己重答。
              <b>注意：目前对方看不到 AI 标识，</b>请只在信任的人之间开启。
            </p>
          </div>
        </div>

        <div className="ai-auto-row">
          <span className="ai-auto-row-text">
            <b>开启 AI 自动回复</b>
            <small>只在你不在时生效；对方不会看到这个开关。不设回复上限：对方发多少条，它回多少条（安全规则命中的除外）。</small>
          </span>
          <label className="switch" data-testid="ai-auto-switch">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(event) => setEnabled(event.target.checked)}
            />
            <span />
          </label>
        </div>

        <div className="ai-auto-group ai-api-section">
          <span className="ai-auto-label">AI 额度：用你自己的 API</span>
          <div className="ai-api-status">
            <span
              className={`ai-api-dot${apiConfigured || sharedAvailable ? " on" : ""}`}
              aria-hidden="true"
            />
            <span className="ai-api-status-text" data-testid="ai-api-summary">
              {apiConfigured ? (
                <>
                  已接入 <b>{aiConfig?.own.model}</b>
                  <span className="ai-api-masked"> · {aiConfig?.own.keyHint}</span>
                </>
              ) : sharedAvailable ? (
                "当前用平台默认额度（演示），建议接入自己的 API"
              ) : (
                "还没有可用的 AI：接入后 AI 才会生效"
              )}
            </span>
            <button
              type="button"
              className="ai-api-toggle"
              onClick={() => setApiOpen((value) => !value)}
              data-testid="ai-api-toggle"
            >
              {apiConfigured ? "修改" : "接入我的 API"}
            </button>
          </div>

          {apiOpen && (
            <div className="ai-api-editor" data-testid="ai-api-editor">
              <p className="ai-api-intro">
                选一个服务商：接口地址和模型名<b>已经自动填好</b>，你只要粘贴自己的 API Key。
              </p>
              <div className="ai-auto-chips">
                {AI_PROVIDER_PRESETS.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className={`ai-auto-chip${preset === item.id ? " on" : ""}`}
                    onClick={() => applyPreset(item.id)}
                    data-testid={`ai-api-preset-${item.id}`}
                  >
                    {item.label}
                  </button>
                ))}
                <button
                  type="button"
                  className={`ai-auto-chip${isCustom ? " on" : ""}`}
                  onClick={() => applyPreset(CUSTOM_PRESET_ID)}
                  data-testid="ai-api-preset-custom"
                >
                  自定义
                </button>
              </div>

              <label className="ai-api-field">
                <span>
                  接口地址
                  {!isCustom && <em className="ai-api-auto-badge">自动填写</em>}
                </span>
                <input
                  className={`ai-auto-status ai-api-endpoint${isCustom ? "" : " is-auto"}`}
                  value={apiBaseUrl}
                  placeholder="https://api.deepseek.com/v1"
                  readOnly={!isCustom}
                  aria-readonly={!isCustom}
                  autoComplete="off"
                  spellCheck={false}
                  inputMode="url"
                  onChange={(event) => handleBaseUrlChange(event.target.value)}
                  onPaste={handleBaseUrlPaste}
                  onBlur={handleBaseUrlBlur}
                  data-testid="ai-api-base-url"
                />
                {isCustom && (
                  <small className="ai-api-hint-inline">
                    填 OpenAI 兼容接口的地址，通常以 /v1 结尾；粘成网页地址会自动纠正。
                  </small>
                )}
              </label>

              <label className="ai-api-field">
                <span>
                  模型名
                  {!isCustom && <em className="ai-api-auto-badge">自动填写</em>}
                </span>
                {isCustom ? (
                  <input
                    className="ai-auto-status"
                    value={apiModel}
                    placeholder="deepseek-chat"
                    autoComplete="off"
                    spellCheck={false}
                    onChange={(event) => setApiModel(event.target.value)}
                    data-testid="ai-api-model"
                  />
                ) : (
                  <select
                    className="ai-auto-status ai-api-select"
                    value={apiModel}
                    onChange={(event) => setApiModel(event.target.value)}
                    data-testid="ai-api-model"
                  >
                    {modelChoices.map((model) => (
                      <option key={model} value={model}>
                        {model}
                      </option>
                    ))}
                  </select>
                )}
              </label>

              <label className="ai-api-field">
                <span>
                  API Key
                  {activePreset && (
                    <a
                      className="ai-api-keylink"
                      href={activePreset.keyUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      data-testid="ai-api-key-link"
                    >
                      去 {activePreset.label} 复制 Key ↗
                    </a>
                  )}
                </span>
                <input
                  className="ai-auto-status"
                  type="password"
                  autoComplete="off"
                  spellCheck={false}
                  value={apiKey}
                  placeholder={
                    apiConfigured
                      ? "已保存，留空则不修改"
                      : activePreset
                        ? "粘贴 sk- 开头的那一串"
                        : "粘贴服务商给你的 API Key"
                  }
                  onChange={(event) => handleApiKeyChange(event.target.value)}
                  data-testid="ai-api-key"
                />
                {!apiConfigured && activePreset && (
                  <small className="ai-api-hint-inline">
                    没有？点上面「去 {activePreset.label} 复制 Key」，登录后点「创建 API Key」，
                    复制出来的那一串就是 Key（不是网页地址）。
                  </small>
                )}
              </label>

              {apiFix && (
                <small className="ai-api-fix" role="status" data-testid="ai-api-fix">
                  ✓ {apiFix}
                </small>
              )}
              <div className="ai-api-actions">
                <button
                  type="button"
                  className="ai-api-btn"
                  onClick={() => void testApi()}
                  disabled={apiBusy !== null}
                  data-testid="ai-api-test"
                >
                  {apiBusy === "test" ? "测试中…" : "测试连接"}
                </button>
                <button
                  type="button"
                  className="ai-api-btn primary"
                  onClick={() => void saveApi()}
                  disabled={apiBusy !== null}
                  data-testid="ai-api-save"
                >
                  {apiBusy === "save" ? "保存中…" : "保存"}
                </button>
                {apiConfigured && (
                  <button
                    type="button"
                    className="ai-api-btn danger"
                    onClick={() => void clearApi()}
                    disabled={apiBusy !== null}
                    data-testid="ai-api-clear"
                  >
                    清除
                  </button>
                )}
                {isCustom && (
                  <button
                    type="button"
                    className="ai-api-btn"
                    onClick={() => applyPreset(DEFAULT_AI_PROVIDER_ID)}
                    disabled={apiBusy !== null}
                    data-testid="ai-api-use-default"
                  >
                    用推荐配置
                  </button>
                )}
              </div>
              {apiMessage && (
                <small
                  className={`ai-api-message${apiMessage.ok ? " ok" : " error"}`}
                  role="status"
                  data-testid="ai-api-message"
                >
                  {apiMessage.text}
                </small>
              )}
              <small className="ai-auto-hint">
                Key 只在服务端加密保存、前端只显示尾号；支持任何 OpenAI 兼容接口（DeepSeek / OpenAI / Kimi / 其他）。
              </small>
            </div>
          )}
        </div>

        <div className="ai-auto-group">
          <span className="ai-auto-label">语气</span>
          <div className="ai-auto-chips">
            {AI_TONE_OPTIONS.map((option) => (
              <button
                key={option.id}
                type="button"
                className={`ai-auto-chip${tone === option.id ? " on" : ""}`}
                disabled={!enabled}
                onClick={() => setTone(option.id)}
              >
                {option.label}
              </button>
            ))}
          </div>
          <small className="ai-auto-hint">
            {AI_TONE_OPTIONS.find((option) => option.id === tone)?.hint}
          </small>
        </div>

        <div className="ai-auto-group">
          <span className="ai-auto-label">拿不准的时候（比如「你到家了吗」）</span>
          <div className="ai-auto-chips">
            {AI_FALLBACK_OPTIONS.map((option) => (
              <button
                key={option.id}
                type="button"
                className={`ai-auto-chip${fallback === option.id ? " on" : ""}`}
                disabled={!enabled}
                onClick={() => setFallback(option.id)}
                data-testid={`ai-auto-fallback-${option.id}`}
              >
                {option.label}
              </button>
            ))}
          </div>
          <small className="ai-auto-hint">
            {AI_FALLBACK_OPTIONS.find((option) => option.id === fallback)?.hint}
            {fallback === "hold" ? "（不会编造你到了 / 没到这类事实）" : ""}
          </small>
        </div>

        <div className="ai-auto-group">
          <span className="ai-auto-label">被骂时回击</span>
          <div className="ai-auto-chips">
            {AI_RETORT_OPTIONS.map((option) => (
              <button
                key={option.id}
                type="button"
                className={`ai-auto-chip${retort === option.id ? " on" : ""}`}
                disabled={!enabled}
                onClick={() => setRetort(option.id)}
                data-testid={`ai-auto-retort-${option.id}`}
              >
                {option.label}
              </button>
            ))}
          </div>
          <small className="ai-auto-hint">
            {AI_RETORT_OPTIONS.find((option) => option.id === retort)?.hint}
            {retort === "sarcasm"
              ? "。阴阳怪气：正话反说、假夸捧杀、用「您」礼貌复读、归谬——不带脏字，但让他听出被嘲讽又抓不到把柄。"
              : retort === "breakdown"
              ? "。诛心打法：把他骂人的话当笑话点评、用他的原话反证、点破他先急——目标是让他半天不知道怎么回。仍不威胁、不骂家人去死、不歧视、不曝隐私、不教唆自伤。"
              : retort === "savage"
                ? "。允许常见脏话，但仍不威胁、不骂家人去死、不歧视、不曝隐私；不设回复上限，对方每骂一次最多回一次。"
                : retort !== "off"
                ? "。不爆粗、不威胁、不牵连家人；不设回复上限，对方每骂一次最多回一次；对方威胁或提到自伤时一律不接。"
                : "。关闭时对方骂你 / 阴阳你，AI 不接话、不回骂；想让它替你怼回去，可以选「犀利」「毒舌」「破防」「反讽」或「带脏话」。"}
          </small>
          <small className="ai-auto-hint">
            对方刷屏（10 秒内 4 条以上、且带骂人）时，它会连发 3 条短回击，替代一条条回；3 分钟内最多一次。
          </small>
          <small className="ai-auto-hint">
            对方停止对骂 10 分钟后，对骂和接管会自动关闭（回击回到「不回」）；想再开需要重新确认。
          </small>
          {(retort === "savage" || retort === "breakdown") && (
            <small className="ai-auto-warn">
              {retort === "breakdown"
                ? "破防档会往「让人崩溃」的方向打，可能造成真实情绪伤害；只建议对主动挑衅你的人用，别用在你还在乎的人身上。"
                : "带脏话的回击是用你的账号发出去的，对方举报或截图都可能算在你头上；建议只对真的撕破脸的人开。"}
              消息都是你的账号发的。
            </small>
          )}
        </div>

        <div className="ai-auto-row">
          <span className="ai-auto-row-text">
            <b>自动挑事</b>
            <small>
              你不在时，它可能主动找茬 / 互损，把话头递过去。会话 20 分钟没动静才会挑；
              6 小时最多一次、每天最多 3 次。
            </small>
          </span>
          <label className="switch" data-testid="ai-auto-provoke">
            <input
              type="checkbox"
              checked={provoke}
              disabled={!enabled}
              onChange={(event) => setProvoke(event.target.checked)}
            />
            <span />
          </label>
        </div>
        {provoke && (
          <small className="ai-auto-warn">
            挑事消息同样是你账号发出去的；只建议对平时就互损的朋友开，别对领导、长辈或刚认识的人开。
          </small>
        )}

        <div className="ai-auto-group">
          <span className="ai-auto-label">离开状态（对所有开了自动回复的聊天生效）</span>
          <div className="ai-auto-chips">
            {STATUS_PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                className={`ai-auto-chip${statusText === preset ? " on" : ""}`}
                disabled={!enabled}
                onClick={() => setStatusText(statusText === preset ? "" : preset)}
              >
                {preset}
              </button>
            ))}
          </div>
          <input
            className="ai-auto-status"
            data-testid="ai-auto-status"
            value={statusText}
            maxLength={40}
            disabled={!enabled}
            placeholder="或者自己写一句，例如：还在路上，七点前到"
            onChange={(event) => setStatusText(event.target.value)}
          />
          <small className="ai-auto-hint">
            只有留了状态，它才会回答「你到家了吗」这类问题；2 小时内有效。留空则这类问题不代回。
          </small>
        </div>

        <div className="ai-auto-group">
          <span className="ai-auto-label">这些话题不代回，留给你本人</span>
          <div className="ai-auto-guards">
            {GUARD_TOPICS.map((topic) => (
              <span key={topic}>{topic}</span>
            ))}
            <span>问「你是不是 AI」</span>
          </div>
        </div>

        <p className="ai-auto-note">
          <Icon name="lock" size={11} /> AI 代回的内容不用于训练；这条设置只对当前会话生效。
        </p>
      </div>
    </Modal>
  );
}
