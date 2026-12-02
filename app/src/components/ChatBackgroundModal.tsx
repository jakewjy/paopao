/**
 * 聊天背景面板。
 *
 * 产品语义（DESIGN_CONTRACT.md §4）：
 * - 每个聊天可以单独换背景（作用范围=当前会话），也可以设一个「所有聊天」的默认；
 * - 选择立即生效，聊天区实时跟着变，不需要「保存」；
 * - ⚠️ 取消 / ESC / 点遮罩 = 还原成打开面板时的状态；「完成」只关闭、不还原。
 *
 * Props（Lead 已接好线，不要改签名）：
 * - open：是否打开；
 * - conversation：从聊天页打开时传 { id, name }，顶部出现作用范围切换；null = 只编辑全局默认；
 * - onClose：关闭（取消路径会先还原快照，见 handleCancel）；
 * - onNotice：toast（上传失败、已应用到所有聊天等）。
 *
 * 视觉：左栏 = 作用范围 + 真实预览 + 当前值 + 一键应用；右栏 = 跟随主题 + 8 张预置 + 相册卡片。
 * 缩略图/预览的壁纸画法由 chatBackground.css（wallpaper-engine）提供，本文件只负责结构与几何。
 */
import { useEffect, useMemo, useRef, useState } from "react";
import {
  CHAT_BACKGROUND_PRESETS,
  addChatBackgroundImage,
  applyChatBackgroundToAll,
  chatBackgroundDataAttributes,
  chatBackgroundImageUrl,
  chatBackgroundLabel,
  chatBackgroundStyle,
  fileToChatBackgroundDataUrl,
  hasConversationOverride,
  resolveChatBackground,
  restoreChatBackgroundState,
  setAllConversationsChatBackground,
  setConversationChatBackground,
  setGlobalChatBackground,
  snapshotChatBackgroundState,
  useChatBackground,
  type ChatBackgroundChoice,
} from "../chatBackground";
import { useDevice } from "../hooks/useDevice";
import { Icon } from "./Icon";
import { Modal } from "./Modal";

export type ChatBackgroundModalProps = {
  open: boolean;
  conversation?: { id: string; name: string } | null;
  onClose: () => void;
  onNotice?: (text: string) => void;
};

type Scope = "conversation" | "all";

/**
 * 预览里的 3 条 mock 气泡（对方 2 条 + 自己 1 条），只用来判断壁纸上的文字是否清楚。
 * 类和骨架保持一致：`.cb-preview-bubble` + `.other` / `.own`，深色壁纸下的字色由
 * chatBackground.css 覆盖，这里不写死颜色冲突规则。
 */
const PREVIEW_BUBBLES = [
  { side: "other", text: "到家了跟我说一声。" },
  { side: "own", text: "到了，刚洗完澡。" },
  { side: "other", text: "明天想吃什么？" },
] as const;

export function ChatBackgroundModal({
  open,
  conversation = null,
  onClose,
  onNotice,
}: ChatBackgroundModalProps) {
  const state = useChatBackground();
  // 手机（≤520）头部只放一行短文案，避免副标题在关闭按钮旁边折出「天。」这种断行。
  const device = useDevice();
  const compact = device.band === "compact";
  const [scope, setScope] = useState<Scope>(conversation ? "conversation" : "all");
  const [uploading, setUploading] = useState(false);
  /** 打开面板那一刻的完整背景状态，取消时原样还原。 */
  const originalRef = useRef(snapshotChatBackgroundState());
  const wasOpen = useRef(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  // 每次「打开」重新记快照 + 复位作用范围；关闭时清掉上传中状态。
  useEffect(() => {
    if (open && !wasOpen.current) {
      originalRef.current = snapshotChatBackgroundState();
      setScope(conversation ? "conversation" : "all");
      setUploading(false);
    } else if (!open && wasOpen.current) {
      setUploading(false);
    }
    wasOpen.current = open;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const conversationId = conversation?.id ?? null;
  const scopeConversationId = scope === "conversation" ? conversationId : null;
  const currentChoice = useMemo(
    () => resolveChatBackground(state, scopeConversationId),
    [state, scopeConversationId],
  );
  const currentImageUrl = chatBackgroundImageUrl(state, currentChoice);
  const currentLabel = chatBackgroundLabel(state, currentChoice);
  const isImageChoice = currentChoice?.kind === "image";

  /** 会话作用域下没有单独设置、但所有聊天有默认值时，告诉用户当前是继承来的。 */
  const inheritedFromAll =
    scope === "conversation" &&
    Boolean(conversationId) &&
    !hasConversationOverride(state, conversationId as string) &&
    Boolean(state.global);

  const scopeName =
    scope === "conversation" && conversation ? conversation.name : "所有聊天";
  /** 预览头部跟着作用范围走：会话作用域显示对方，所有聊天作用域显式标注是预览。 */
  const previewName =
    scope === "conversation" && conversation ? conversation.name : "所有聊天 · 预览";
  const previewInitial = previewName.trim().slice(0, 1) || "聊";

  const subtitle =
    scope === "conversation" && conversation
      ? compact
        ? "只改当前聊天，可应用到所有聊天"
        : `只改「${conversation.name}」这一个聊天；下面也可以一键应用到所有聊天。`
      : compact
        ? "选择所有聊天的默认背景"
        : "设一个所有聊天都在用的默认背景；在聊天页可以单独给某个人换一张。";

  const applyChoice = (choice: ChatBackgroundChoice | null) => {
    if (scope === "conversation" && conversationId) {
      setConversationChatBackground(conversationId, choice);
    } else {
      setGlobalChatBackground(choice);
    }
  };

  /** 取消 / ESC / 遮罩：完整还原成打开面板时的状态，再关闭。 */
  const handleCancel = () => {
    restoreChatBackgroundState(originalRef.current);
    onClose();
  };

  const handleReset = () => {
    applyChoice(null);
  };

  /** 「把这套背景用到所有聊天」：当前作用域的选择 → 全局默认，并清空所有单独设置。 */
  const handleApplyToAll = () => {
    if (!currentChoice) {
      setAllConversationsChatBackground(null);
      onNotice?.("所有聊天已恢复跟随主题");
    } else {
      applyChatBackgroundToAll(currentChoice);
      onNotice?.("已应用到所有聊天");
    }
    setScope("all");
  };

  const handleUpload = async (file: File | null) => {
    if (!file) return;
    setUploading(true);
    try {
      const dataUrl = await fileToChatBackgroundDataUrl(file);
      const imageId = addChatBackgroundImage(dataUrl);
      if (!imageId) {
        onNotice?.("这张图太大了，换一张小一点的试试");
        return;
      }
      applyChoice({ kind: "image", imageId });
    } catch (error) {
      onNotice?.(error instanceof Error ? error.message : "图片读取失败");
    } finally {
      setUploading(false);
    }
  };

  const resetHint =
    scope === "conversation"
      ? "删掉这个聊天单独的背景，回到所有聊天 / 主题的默认"
      : "所有聊天都回到主题自带的背景";

  return (
    <Modal
      open={open}
      title="聊天背景"
      subtitle={subtitle}
      width="xl"
      onClose={handleCancel}
      footer={
        <div className="cb-foot">
          <button
            type="button"
            className="ghost-btn cb-foot-reset"
            data-testid="cb-reset"
            title={resetHint}
            onClick={handleReset}
          >
            {scope === "conversation" ? "跟随默认" : "恢复跟随主题"}
          </button>
          <span className="cb-foot-hint">选择立即生效；取消会还原</span>
          <button
            type="button"
            className="ghost-btn"
            data-testid="cb-cancel"
            onClick={handleCancel}
          >
            取消
          </button>
          <button
            type="button"
            className="primary-btn cb-foot-done"
            data-testid="cb-done"
            onClick={onClose}
          >
            完成
          </button>
        </div>
      }
    >
      <div className="cb-layout" data-testid="chat-background-modal">
        <aside className="cb-side">
          {conversation && (
            <div className="cb-scope" role="tablist" aria-label="背景作用范围">
              <button
                type="button"
                role="tab"
                aria-selected={scope === "conversation"}
                data-testid="cb-scope-current"
                className={`cb-scope-item${scope === "conversation" ? " is-on" : ""}`}
                onClick={() => setScope("conversation")}
              >
                仅「{conversation.name}」
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={scope === "all"}
                data-testid="cb-scope-all"
                className={`cb-scope-item${scope === "all" ? " is-on" : ""}`}
                onClick={() => setScope("all")}
              >
                所有聊天
              </button>
            </div>
          )}

          <div className="cb-side-label">
            <span className="cb-live" aria-hidden="true" />
            实时预览 · {scopeName}
          </div>

          <div
            className="cb-preview"
            data-testid="cb-preview"
            aria-label={`「${scopeName}」的聊天背景预览`}
            {...chatBackgroundDataAttributes(currentChoice)}
            style={chatBackgroundStyle(state, currentChoice)}
          >
            <div className="cb-pv-head">
              <span className="cb-pv-avatar" aria-hidden="true">
                {previewInitial}
              </span>
              <span className="cb-pv-name">{previewName}</span>
            </div>

            <div className="cb-pv-body">
              <span className="cb-preview-day">今天 22:41</span>
              {PREVIEW_BUBBLES.map((bubble) => (
                <div key={bubble.text} className={`cb-pv-row ${bubble.side}`}>
                  <div className={`cb-preview-bubble ${bubble.side}`}>
                    {bubble.text}
                    {bubble.side === "own" && (
                      <i className="cb-preview-meta">22:45</i>
                    )}
                  </div>
                </div>
              ))}
            </div>

            <div className="cb-pv-composer" aria-hidden="true">
              <span className="cb-pv-field">发消息…</span>
              <span className="cb-pv-send">
                <Icon name="send" size={12} />
              </span>
            </div>
          </div>

          <div className="cb-current">
            <span className="cb-current-kicker">当前</span>
            <b className="cb-current-value">{currentLabel}</b>
            {inheritedFromAll && <span className="cb-current-extra">继承自所有聊天</span>}
          </div>

          {scope === "conversation" && conversationId && (
            <button
              type="button"
              className="cb-apply"
              data-testid="cb-apply-all"
              title={`把「${conversation?.name ?? "当前聊天"}」当前的背景写成所有聊天的默认，并清掉其它聊天单独的设置`}
              onClick={handleApplyToAll}
            >
              <Icon name="users" size={15} />
              <span>把这套背景用到所有聊天</span>
            </button>
          )}
        </aside>

        <div className="cb-controls">
          <section className="cb-group">
            <h3>
              背景
              <small>只改聊天区，气泡和主题不变</small>
            </h3>

            <div className="cb-grid">
              <button
                type="button"
                className={`cb-card cb-card-theme${currentChoice === null ? " is-on" : ""}`}
                data-testid="cb-preset-theme"
                aria-pressed={currentChoice === null}
                title="保持当前主题的聊天背景"
                onClick={() => applyChoice(null)}
              >
                <span className="cb-wall cb-wall-theme" aria-hidden="true" />
                <span className="cb-card-label">跟随主题</span>
                {currentChoice === null && (
                  <span className="cb-check" aria-hidden="true">
                    <Icon name="check" size={10} />
                  </span>
                )}
              </button>

              {CHAT_BACKGROUND_PRESETS.map((preset) => {
                const active =
                  currentChoice?.kind === "preset" && currentChoice.preset === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    className={`cb-card${active ? " is-on" : ""}`}
                    data-testid={`cb-preset-${preset.id}`}
                    aria-pressed={active}
                    title={preset.hint}
                    onClick={() => applyChoice({ kind: "preset", preset: preset.id })}
                  >
                    <span className="cb-wall" data-chatbg={preset.id} aria-hidden="true" />
                    <span className="cb-card-label">{preset.label}</span>
                    {preset.dark && <em className="cb-card-tag">深色</em>}
                    {active && (
                      <span className="cb-check" aria-hidden="true">
                        <Icon name="check" size={10} />
                      </span>
                    )}
                  </button>
                );
              })}

              <button
                type="button"
                className={`cb-card cb-card-upload${isImageChoice ? " is-on" : ""}`}
                data-testid="cb-upload"
                aria-pressed={isImageChoice}
                aria-busy={uploading}
                disabled={uploading}
                title="从相册选一张自己的图，只存在本机"
                onClick={() => inputRef.current?.click()}
              >
                <span
                  className="cb-wall cb-wall-image"
                  aria-hidden="true"
                  style={
                    currentImageUrl
                      ? { backgroundImage: `url("${currentImageUrl}")` }
                      : undefined
                  }
                >
                  {!currentImageUrl && <Icon name="image" size={18} />}
                  {uploading && <span className="cb-upload-busy" />}
                </span>
                <span className="cb-card-label">
                  {uploading ? "处理中…" : "从相册选择"}
                </span>
                {isImageChoice && !uploading && (
                  <span className="cb-check" aria-hidden="true">
                    <Icon name="check" size={10} />
                  </span>
                )}
              </button>
            </div>

            <input
              ref={inputRef}
              type="file"
              accept="image/*"
              hidden
              data-testid="cb-upload-input"
              onChange={(event) => {
                const file = event.target.files?.[0] ?? null;
                // 清空 value，连续选同一张图也能再次触发 change。
                event.target.value = "";
                void handleUpload(file);
              }}
            />

            <div className="cb-notes">
              <p className="cb-hint">
                {scope === "conversation" && conversation
                  ? `只对「${conversation.name}」生效，其它聊天不受影响。想让所有聊天都换成这张，点左下角的「把这套背景用到所有聊天」。`
                  : "所有没有单独设置过背景的聊天都会用这张；在聊天页右上角可以只给某个人单独换。"}
              </p>

              <aside className="cb-tip">
                <span className="cb-tip-icon" aria-hidden="true">
                  <Icon name="image" size={13} />
                </span>
                <p>
                  在聊天页右上角点「聊天背景」按钮，随时可以只给当前这个人换一张；单独换过的聊天，那个按钮上会出现一个小红点。
                </p>
              </aside>
            </div>
          </section>
        </div>
      </div>
    </Modal>
  );
}
