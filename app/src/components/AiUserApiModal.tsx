/**
 * AI 助手「接入自己的 API」弹窗（BYOK）。
 *
 * 和「AI 自动回复 → 我的 API」读写同一份服务端配置（`ai_user_config`），
 * 只是入口不同：AI 助手会话里用更大的入口引导用户接入自己的 Key，
 * 接入后 AI 助手额度翻倍（服务端 quota.limit 直接变成 2 倍）。
 *
 * 交互原则沿用现有 BYOK 表单：选服务商 → 地址 / 模型自动填好 → 用户只粘 Key。
 * 纯逻辑（回显 / 粘贴纠错 / 归一化 / 当前来源文案）在 app/src/aiByok.ts，
 * 这里只负责渲染、校验提示和发起请求。
 */
import {
  useLayoutEffect,
  useRef,
  useState,
  type ClipboardEvent,
} from "react";
import {
  AI_PROVIDER_PRESETS,
  findAiProviderPreset,
  looksLikeApiKey,
} from "../../../shared/aiProviders.ts";
import type {
  AiConfigState,
  AiConfigTestResult,
  AiUserConfigPublic,
} from "../ai.ts";
import {
  AI_LOCAL_MODEL_PRESETS,
  clearAiLocalModelConfig,
  describeAiLocalMode,
  detectLocalModels,
  findAiLocalPreset,
  findAiLocalPresetForBaseUrl,
  normalizeLocalBaseUrl,
  readAiLocalModelConfig,
  saveAiLocalModelConfig,
  type AiLocalPreset,
  type AiLocalPresetId,
} from "../aiLocal.ts";
import type { AiUserStatus } from "../../../shared/aiUser.ts";
import {
  CUSTOM_AI_PROVIDER,
  absorbAiByokApiKey,
  absorbAiByokBaseUrl,
  aiByokFormValues,
  aiByokKeyHintLine,
  aiByokKeyPlaceholder,
  aiByokPresetFields,
  describeAiByokCurrent,
  resolveAiByokEndpoint,
  type AiByokProviderChoice,
} from "../aiByok.ts";
import { Icon } from "./Icon";
import { Modal } from "./Modal";

type Props = {
  open: boolean;
  /** 当前登录用户 id：本地模型配置要按账号存（换账号不自动沿用）。 */
  userId: string;
  /** 服务端当前 AI 配置：`own.configured` 表示是否已接入自己的 API。 */
  aiConfig: AiConfigState | null;
  /** AI 助手状态：`local.enabled` 决定本地 Tab 的当前状态 / 停用按钮。 */
  aiUserStatus?: AiUserStatus | null;
  /** 保存自己的 API；成功后由调用方负责 toast + 刷新 AI 助手状态。 */
  onSave: (input: { apiKey: string; baseUrl: string; model: string }) => Promise<void>;
  /** 测试连接：直接复用现有 /api/ai/config/test。 */
  onTest: (input: {
    apiKey?: string;
    baseUrl: string;
    model: string;
  }) => Promise<AiConfigTestResult>;
  /** 改用平台默认额度；成功后由调用方负责 toast + 刷新状态。 */
  onClear: () => Promise<void>;
  /** 启用本地小模型（只传模型名，地址 / Key 已在弹窗里写进 localStorage）。 */
  onSaveLocalMode: (model: string) => Promise<void>;
  /** 停用本地小模型。 */
  onClearLocalMode: () => Promise<void>;
  onClose: () => void;
};

/** 本地 Tab 的状态提示；cors 为 true 时额外显示跨域排查块。 */
type LocalStatus = { ok: boolean; text: string; cors?: boolean };

type Notice = { ok: boolean; text: string };

export function AiUserApiModal({
  open,
  userId,
  aiConfig,
  aiUserStatus = null,
  onSave,
  onTest,
  onClear,
  onSaveLocalMode,
  onClearLocalMode,
  onClose,
}: Props) {
  const own: AiUserConfigPublic | null = aiConfig?.own ?? null;
  const configured = Boolean(own?.configured);
  const sharedAvailable = Boolean(aiConfig?.sharedAvailable);

  // 首帧就用服务端最新值填好（弹窗平时挂载着、open 才显示，首帧来源是 aiConfig）。
  const [provider, setProvider] = useState<AiByokProviderChoice>(
    () => aiByokFormValues(aiConfig?.own).provider,
  );
  const [baseUrl, setBaseUrl] = useState(
    () => aiByokFormValues(aiConfig?.own).baseUrl,
  );
  const [model, setModel] = useState(
    () => aiByokFormValues(aiConfig?.own).model,
  );
  const [apiKey, setApiKey] = useState("");
  const [busy, setBusy] = useState<"save" | "test" | "clear" | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  /** 自动纠正 / 粘错栏的中性提示（不是报错）。 */
  const [fix, setFix] = useState<string | null>(null);

  // ---------- 本地小模型 Tab ----------
  const [tab, setTab] = useState<"cloud" | "local">("cloud");
  const [localPreset, setLocalPreset] = useState<AiLocalPresetId | null>(null);
  const [localEndpoint, setLocalEndpoint] = useState("");
  const [localModelName, setLocalModelName] = useState("");
  const [localKey, setLocalKey] = useState("");
  const [localBusy, setLocalBusy] = useState<"detect" | "save" | "clear" | null>(
    null,
  );
  const [localStatus, setLocalStatus] = useState<LocalStatus | null>(null);
  /** 本机是否存着当前账号的本地配置（决定「停用」是否显示）。 */
  const [hasLocalConfig, setHasLocalConfig] = useState(false);
  const localEnabled = Boolean(aiUserStatus?.local?.enabled);

  // 只在「打开」这一下用服务端最新值重置草稿；弹窗开着时保存 / 清除更新
  // aiConfig 不能把用户正在编辑的内容冲掉。
  const wasOpenRef = useRef(false);
  // 用 layout effect：打开弹窗的那一帧就把地址 / 模型填好，不会先闪一下空输入框。
  useLayoutEffect(() => {
    if (!open) {
      wasOpenRef.current = false;
      return;
    }
    if (wasOpenRef.current) return;
    wasOpenRef.current = true;
    const values = aiByokFormValues(aiConfig?.own);
    setProvider(values.provider);
    setBaseUrl(values.baseUrl);
    setModel(values.model);
    setApiKey("");
    setBusy(null);
    setNotice(null);
    setFix(null);

    // 本地 Tab：回显当前账号在这台设备上的配置；没有配置就用推荐预设（Ollama）。
    setTab("cloud");
    setLocalBusy(null);
    const savedLocal = readAiLocalModelConfig(userId);
    if (savedLocal) {
      setLocalPreset(findAiLocalPresetForBaseUrl(savedLocal.baseUrl)?.id ?? null);
      setLocalEndpoint(savedLocal.baseUrl);
      setLocalModelName(savedLocal.model);
      setLocalKey(savedLocal.apiKey ?? "");
      setHasLocalConfig(true);
    } else {
      const preset = AI_LOCAL_MODEL_PRESETS[0];
      setLocalPreset(preset.id);
      setLocalEndpoint(preset.baseUrl);
      setLocalModelName(preset.model);
      setLocalKey("");
      setHasLocalConfig(false);
    }
    setLocalStatus(
      aiUserStatus?.local?.enabled
        ? {
            ok: true,
            text: "本地模式已在服务端启用：浏览器会直连本机模型推理",
          }
        : null,
    );
  }, [open, aiConfig, userId, aiUserStatus]);

  const activePreset =
    provider === CUSTOM_AI_PROVIDER ? null : findAiProviderPreset(provider);
  const isCustom = activePreset === null;

  const applyProvider = (next: AiByokProviderChoice) => {
    setProvider(next);
    setFix(null);
    setNotice(null);
    // 切到「自定义」时保留现在的地址 / 模型当起点，用户直接改就行。
    if (next === CUSTOM_AI_PROVIDER) return;
    const fields = aiByokPresetFields(next);
    setBaseUrl(fields.baseUrl);
    setModel(fields.model);
  };

  /** 用户把 Key 粘进了「接口地址」：挪到 Key 栏。 */
  const moveKeyToKeyField = (key: string) => {
    setApiKey(key.trim());
    setBaseUrl("");
    setNotice(null);
    setFix(
      "这看起来是 API Key，已自动放进下面的「API Key」一栏；接口地址选上面的服务商会自动填好。",
    );
  };

  /** 归一化「接口地址」里粘进来的内容：是 Key 就挪走、是密钥页面就自动换服务商。 */
  const absorbBaseUrl = (raw: string): boolean => {
    const result = absorbAiByokBaseUrl(raw);
    if (result.kind === "none") return false;
    if (result.kind === "api-key") {
      moveKeyToKeyField(result.apiKey);
      return true;
    }
    setBaseUrl(result.baseUrl);
    if (result.provider) {
      setProvider(result.provider);
      setModel(aiByokPresetFields(result.provider).model);
    }
    setNotice(null);
    setFix(result.note);
    return true;
  };

  const handleBaseUrlChange = (value: string) => {
    // 只在粘贴 / 失焦时做归一化；打字过程中把输入原样留着，否则会边打边被改写。
    if (looksLikeApiKey(value)) {
      moveKeyToKeyField(value);
      return;
    }
    setBaseUrl(value);
    setFix(null);
  };

  const handleBaseUrlPaste = (event: ClipboardEvent<HTMLInputElement>) => {
    const text = event.clipboardData?.getData("text") ?? "";
    if (!text.trim()) return;
    if (absorbBaseUrl(text)) event.preventDefault();
  };

  const handleBaseUrlBlur = () => {
    if (!baseUrl.trim()) return;
    absorbBaseUrl(baseUrl);
  };

  const handleApiKeyChange = (value: string) => {
    const result = absorbAiByokApiKey(value);
    if (result.kind === "base-url") {
      // 把接口地址粘进了 Key 栏：放回地址栏，并按域名自动切服务商。
      setBaseUrl(result.baseUrl);
      if (result.provider) {
        setProvider(result.provider);
        setModel(aiByokPresetFields(result.provider).model);
      } else {
        setProvider(CUSTOM_AI_PROVIDER);
      }
      setApiKey("");
      setNotice(null);
      setFix(result.note);
      return;
    }
    setApiKey(value.replace(/\s+/g, ""));
    setFix(null);
  };

  const resolveEndpoint = (): { baseUrl: string; model: string } | null => {
    const endpoint = resolveAiByokEndpoint(baseUrl, model);
    if (!endpoint) {
      setNotice({
        ok: false,
        text: "先选一个服务商：接口地址和模型名会自动填好，你只要粘贴 Key",
      });
      return null;
    }
    return endpoint;
  };

  const save = async () => {
    setNotice(null);
    setFix(null);
    const endpoint = resolveEndpoint();
    if (!endpoint) return;
    if (!configured && !apiKey.trim()) {
      setNotice({
        ok: false,
        text: activePreset
          ? `还差 API Key：点「去 ${activePreset.label} 复制 Key」，把 sk- 开头的那一串粘进来`
          : "还差 API Key：把服务商给你的那串密钥粘到「API Key」里",
      });
      return;
    }
    setBusy("save");
    try {
      await onSave({
        apiKey: apiKey.trim(),
        baseUrl: endpoint.baseUrl,
        model: endpoint.model,
      });
      setApiKey("");
      setFix(null);
      onClose();
    } catch (error) {
      setNotice({
        ok: false,
        text: error instanceof Error ? error.message : "保存失败，请检查配置",
      });
    } finally {
      setBusy(null);
    }
  };

  const test = async () => {
    setNotice(null);
    setFix(null);
    const endpoint = resolveEndpoint();
    if (!endpoint) return;
    if (!configured && !apiKey.trim()) {
      setNotice({ ok: false, text: "请先粘贴 API Key 再测试" });
      return;
    }
    setBusy("test");
    try {
      const result = await onTest({
        apiKey: apiKey.trim() || undefined,
        baseUrl: endpoint.baseUrl,
        model: endpoint.model,
      });
      setNotice(
        result.ok
          ? { ok: true, text: `连接成功（${result.model ?? endpoint.model}）` }
          : { ok: false, text: result.error ?? "连接失败" },
      );
    } catch (error) {
      setNotice({
        ok: false,
        text: error instanceof Error ? error.message : "连接失败",
      });
    } finally {
      setBusy(null);
    }
  };

  const clear = async () => {
    setBusy("clear");
    setNotice(null);
    setFix(null);
    try {
      await onClear();
      setApiKey("");
      setNotice({
        ok: true,
        text: "已改用平台默认额度，AI 助手额度恢复 30/10",
      });
    } catch (error) {
      setNotice({
        ok: false,
        text: error instanceof Error ? error.message : "切回平台额度失败",
      });
    } finally {
      setBusy(null);
    }
  };


  // ---------- 本地小模型：检测 / 保存 / 停用 ----------

  /** 选预设：地址 + 默认模型自动填好（模型名仍允许按 `ollama list` 改）。 */
  const applyLocalPreset = (preset: AiLocalPreset) => {
    setLocalPreset(preset.id);
    setLocalEndpoint(preset.baseUrl);
    setLocalModelName(preset.model);
    setLocalStatus(null);
  };

  /** 浏览器直连本地服务 `GET {base}/models`：验证地址 / 端口 / CORS。 */
  const detectLocal = async () => {
    setLocalStatus(null);
    const endpoint = normalizeLocalBaseUrl(localEndpoint);
    if (!endpoint) {
      setLocalStatus({
        ok: false,
        text: "先选一个本地服务预设，或填本地服务的接口地址",
      });
      return;
    }
    setLocalEndpoint(endpoint);
    setLocalBusy("detect");
    try {
      const result = await detectLocalModels({
        baseUrl: endpoint,
        apiKey: localKey.trim() || undefined,
      });
      if (result.ok) {
        const preview = result.models.slice(0, 5).join("、");
        const typed = localModelName.trim();
        const missing =
          typed && result.models.length > 0 && !result.models.includes(typed)
            ? `；注意：你填的「${typed}」不在这个列表里，保存前确认模型名没写错`
            : "";
        setLocalStatus({
          ok: true,
          text: result.models.length
            ? `连接成功：发现 ${result.models.length} 个模型${
                preview ? `（${preview}${result.models.length > 5 ? "…" : ""}）` : ""
              }${missing}`
            : "连接成功，但 /models 没有返回模型列表；可以直接填模型名保存",
        });
        // 用户没填模型名时，顺手用检测到的第一个模型填上。
        if (!localModelName.trim() && result.models[0]) {
          setLocalModelName(result.models[0]);
        }
      } else {
        setLocalStatus({ ok: false, text: result.error, cors: result.cors });
      }
    } finally {
      setLocalBusy(null);
    }
  };

  /**
   * 保存本地模式：地址 / Key 只写本机 localStorage（带当前账号 id），
   * 服务端只收 `{ enabled: true, model }` —— 绝不上传接口地址和 Key。
   */
  const saveLocal = async () => {
    setLocalStatus(null);
    const endpoint = normalizeLocalBaseUrl(localEndpoint);
    const modelName = localModelName.trim();
    if (!endpoint || !modelName) {
      setLocalStatus({
        ok: false,
        text: "先选一个本地服务预设（或填接口地址）并确认模型名",
      });
      return;
    }
    setLocalBusy("save");
    try {
      const saved = saveAiLocalModelConfig({
        baseUrl: endpoint,
        model: modelName,
        apiKey: localKey.trim() || undefined,
        userId,
      });
      if (!saved) {
        setLocalStatus({
          ok: false,
          text: "保存本机配置失败：浏览器禁用了 localStorage",
        });
        return;
      }
      setLocalEndpoint(saved.baseUrl);
      setLocalModelName(saved.model);
      setHasLocalConfig(true);
      await onSaveLocalMode(saved.model);
      onClose();
    } catch (error) {
      setLocalStatus({
        ok: false,
        text:
          error instanceof Error ? error.message : "启用本地模式失败，请稍后再试",
      });
    } finally {
      setLocalBusy(null);
    }
  };

  /** 停用：先让服务端关掉，成功后再清本机地址 / Key。 */
  const clearLocal = async () => {
    setLocalStatus(null);
    setLocalBusy("clear");
    try {
      await onClearLocalMode();
      clearAiLocalModelConfig();
      setHasLocalConfig(false);
      setLocalKey("");
      setLocalStatus({
        ok: true,
        text: "已停用本地小模型：之后走平台默认额度 / 云 API",
      });
    } catch (error) {
      setLocalStatus({
        ok: false,
        text: error instanceof Error ? error.message : "停用失败，请稍后再试",
      });
    } finally {
      setLocalBusy(null);
    }
  };

  const activeLocalPreset = localPreset
    ? findAiLocalPreset(localPreset)
    : findAiLocalPresetForBaseUrl(localEndpoint);

  return (
    <Modal
      open={open}
      title="接入自己的 API"
      subtitle="用云 API 或本机跑的小模型；都会让 AI 助手额度翻倍"
      onClose={onClose}
      width="md"
    >
      <div className="ai-user-api" data-testid="ai-user-api-modal">
        <div className="ai-user-api-tabs" role="tablist" aria-label="AI 接入方式">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "cloud"}
            className={`ai-user-api-tab${tab === "cloud" ? " active" : ""}`}
            data-testid="ai-user-api-tab-cloud"
            onClick={() => setTab("cloud")}
          >
            <Icon name="globe" size={13} />
            云 API
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "local"}
            className={`ai-user-api-tab${tab === "local" ? " active" : ""}`}
            data-testid="ai-user-api-tab-local"
            onClick={() => setTab("local")}
          >
            <Icon name="spark" size={13} />
            本地小模型
          </button>
        </div>

        {tab === "cloud" ? (
          <>
        {/* 当前来源：平台默认 / 自己的 API（模型 + Key 尾号） */}
        <div className="ai-user-api-current" data-testid="ai-user-api-current">
          <span
            className={`ai-api-dot${configured ? " on" : ""}`}
            aria-hidden="true"
          />
          <span className="ai-user-api-current-text">
            {describeAiByokCurrent(own)}
          </span>
        </div>
        {!configured && !sharedAvailable && (
          <p className="ai-user-api-warn">
            平台默认额度当前不可用；接入你自己的 API 后，AI 助手才能聊天。
          </p>
        )}

        <p className="ai-api-intro">
          选一个服务商：<b>接口地址和模型名已经自动填好</b>，你只要粘贴自己的 API Key。
        </p>

        <div className="ai-auto-chips" role="group" aria-label="选择服务商">
          {AI_PROVIDER_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              className={`ai-auto-chip${provider === preset.id ? " on" : ""}`}
              data-testid={`ai-user-api-provider-${preset.id}`}
              onClick={() => applyProvider(preset.id)}
            >
              {preset.label}
            </button>
          ))}
          <button
            type="button"
            className={`ai-auto-chip${isCustom ? " on" : ""}`}
            data-testid="ai-user-api-provider-custom"
            onClick={() => applyProvider(CUSTOM_AI_PROVIDER)}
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
            value={baseUrl}
            placeholder="https://api.deepseek.com/v1"
            readOnly={!isCustom}
            aria-readonly={!isCustom}
            autoComplete="off"
            spellCheck={false}
            inputMode="url"
            data-testid="ai-user-api-base-url"
            onChange={(event) => handleBaseUrlChange(event.target.value)}
            onPaste={handleBaseUrlPaste}
            onBlur={handleBaseUrlBlur}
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
          <input
            className={`ai-auto-status${isCustom ? "" : " ai-api-endpoint is-auto"}`}
            value={model}
            placeholder="deepseek-chat"
            readOnly={!isCustom}
            aria-readonly={!isCustom}
            autoComplete="off"
            spellCheck={false}
            data-testid="ai-user-api-model"
            onChange={(event) => {
              if (isCustom) setModel(event.target.value);
            }}
          />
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
              >
                {aiByokKeyHintLine(provider)} ↗
              </a>
            )}
          </span>
          <input
            className="ai-auto-status"
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={apiKey}
            placeholder={aiByokKeyPlaceholder(own)}
            data-testid="ai-user-api-key"
            onChange={(event) => handleApiKeyChange(event.target.value)}
          />
          {!configured && activePreset && (
            <small className="ai-api-hint-inline">
              没有？点上面「去 {activePreset.label} 复制 Key」，登录后点「创建 API Key」，
              复制出来的那一串就是 Key（不是网页地址）。
            </small>
          )}
        </label>

        {fix && (
          <small className="ai-api-fix" role="status">
            ✓ {fix}
          </small>
        )}

        <div className="ai-api-actions">
          <button
            type="button"
            className="ai-api-btn"
            data-testid="ai-user-api-test"
            disabled={busy !== null}
            onClick={() => void test()}
          >
            {busy === "test" ? "测试中…" : "测试连接"}
          </button>
          <button
            type="button"
            className="ai-api-btn primary"
            data-testid="ai-user-api-save"
            disabled={busy !== null}
            onClick={() => void save()}
          >
            {busy === "save" ? "保存中…" : "保存"}
          </button>
          {configured && (
            <button
              type="button"
              className="ai-api-btn danger"
              data-testid="ai-user-api-clear"
              disabled={busy !== null}
              onClick={() => void clear()}
            >
              改用平台额度
            </button>
          )}
        </div>

        <p
          className={`ai-user-api-notice${notice ? ` ${notice.ok ? "ok" : "error"}` : " empty"}`}
          role="status"
          data-testid="ai-user-api-notice"
        >
          {notice?.text ?? ""}
        </p>

        <div className="ai-user-api-facts">
          <p>
            <Icon name="spark" size={12} />
            <span>
              用自己的 API 后，<b>聊天额度 30→60、查询 10→20</b>；费用与限速由你的 API
              账号决定。
            </span>
          </p>
          <p>
            <Icon name="shield" size={12} />
            <span>
              Key 只加密存服务端（AES-256-GCM），前端只能看到尾号；随时可以改回平台额度。
            </span>
          </p>
        </div>
          </>
        ) : (
          <>
            <div className="ai-user-api-current">
              <span
                className={`ai-api-dot${localEnabled ? " on" : ""}`}
                aria-hidden="true"
              />
              <span className="ai-user-api-current-text">
                {describeAiLocalMode(aiUserStatus?.local)}
                {localEnabled ? " · 浏览器直连本机推理" : ""}
              </span>
            </div>

            <p className="ai-api-intro">
              在你自己电脑上跑一个 OpenAI 兼容的本地服务（Ollama / LM Studio /
              llama.cpp），浏览器会<b>直连本机</b>推理：对话内容不出本机，不花平台额度。
            </p>

            <div className="ai-auto-chips" role="group" aria-label="选择本地服务预设">
              {AI_LOCAL_MODEL_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  className={`ai-auto-chip${localPreset === preset.id ? " on" : ""}`}
                  data-testid={`ai-user-api-local-preset-${preset.id}`}
                  onClick={() => applyLocalPreset(preset)}
                >
                  {preset.label}
                </button>
              ))}
            </div>
            {activeLocalPreset && (
              <small className="ai-api-hint-inline">
                {activeLocalPreset.hint}；选好预设后点「检测连接」确认端口通不通。
              </small>
            )}

            <label className="ai-api-field">
              <span>
                接口地址
                <em className="ai-api-auto-badge">只存本机</em>
              </span>
              <input
                className="ai-auto-status"
                value={localEndpoint}
                placeholder="http://127.0.0.1:11434/v1"
                autoComplete="off"
                spellCheck={false}
                inputMode="url"
                data-testid="ai-user-api-local-endpoint"
                onChange={(event) => {
                  setLocalEndpoint(event.target.value);
                  setLocalStatus(null);
                }}
                onBlur={() =>
                  setLocalEndpoint((value) => normalizeLocalBaseUrl(value))
                }
              />
            </label>

            <label className="ai-api-field">
              <span>模型名</span>
              <input
                className="ai-auto-status"
                value={localModelName}
                placeholder="qwen2.5:3b"
                autoComplete="off"
                spellCheck={false}
                data-testid="ai-user-api-local-model"
                onChange={(event) => {
                  setLocalModelName(event.target.value);
                  setLocalStatus(null);
                }}
              />
              <small className="ai-api-hint-inline">
                名称要和本地服务里的一致（Ollama 用 `ollama list` 查看）。
              </small>
            </label>

            <label className="ai-api-field">
              <span>
                API Key（可选）
                <em className="ai-api-auto-badge">只存本机</em>
              </span>
              <input
                className="ai-auto-status"
                type="password"
                autoComplete="off"
                spellCheck={false}
                value={localKey}
                placeholder="多数本地服务不需要"
                data-testid="ai-user-api-local-key"
                onChange={(event) => setLocalKey(event.target.value)}
              />
            </label>

            <div className="ai-api-actions">
              <button
                type="button"
                className="ai-api-btn"
                data-testid="ai-user-api-local-detect"
                disabled={localBusy !== null}
                onClick={() => void detectLocal()}
              >
                {localBusy === "detect" ? "检测中…" : "检测连接"}
              </button>
              <button
                type="button"
                className="ai-api-btn primary"
                data-testid="ai-user-api-local-save"
                disabled={localBusy !== null}
                onClick={() => void saveLocal()}
              >
                {localBusy === "save" ? "保存中…" : "保存"}
              </button>
              {(localEnabled || hasLocalConfig) && (
                <button
                  type="button"
                  className="ai-api-btn danger"
                  data-testid="ai-user-api-local-clear"
                  disabled={localBusy !== null}
                  onClick={() => void clearLocal()}
                >
                  {localBusy === "clear" ? "停用中…" : "停用"}
                </button>
              )}
            </div>

            <p
              className={`ai-user-api-notice${
                localStatus ? (localStatus.ok ? " ok" : " error") : " empty"
              }`}
              role="status"
              data-testid="ai-user-api-local-status"
            >
              {localStatus?.text ?? ""}
            </p>

            <div
              className={`ai-user-api-cors${localStatus?.cors ? " is-error" : ""}`}
              data-testid="ai-user-api-local-cors"
            >
              <strong>跨域（CORS）被拦住了？</strong>
              <p>
                网页和本地服务不同源，需要在本地服务里允许跨域，否则浏览器会拒绝连接：
              </p>
              <code>OLLAMA_ORIGINS=* ollama serve</code>
              <code>LM Studio：Developer → Local Server 打开 CORS</code>
              <code>llama.cpp：启动参数加 --cors（或等价的跨域配置）</code>
              <p>生产环境把 * 换成泡泡的实际域名更安全。</p>
            </div>

            <div className="ai-user-api-facts">
              <p>
                <Icon name="spark" size={12} />
                <span>
                  本地模型跑在<b>你自己的电脑上</b>，对话内容不出本机，也不消耗平台额度；
                  启用后额度仍按 BYOK 倍率（聊天 60 / 查询 20）。
                </span>
              </p>
              <p>
                <Icon name="message" size={12} />
                <span>
                  需要保持装有本地模型的那台设备浏览器（或桌面版）开着；手机端发起时，
                  由在线的电脑代为推理。
                </span>
              </p>
              <p>
                <Icon name="globe" size={12} />
                <span>
                  浏览器建议 Chrome / Edge / Firefox；Safari 可能拦截 https 页面访问
                  http 本地服务。本地模式只影响 AI 助手闲聊，AI 帮写 / 自动回复仍走平台或
                  云 API。
                </span>
              </p>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
