import { useEffect, useRef, useState } from "react";
import type { Conversation, User } from "../types.ts";
import {
  POKE_SUFFIX_MAX,
  POKE_SUFFIX_PLACEHOLDER,
  type PokeOverride,
} from "../../../shared/pokes.ts";
import { getPokeOverrides, savePokeOverride } from "../api.ts";
import { Icon } from "./Icon";
import { Modal } from "./Modal";

type Props = {
  open: boolean;
  /** 单聊（真人好友）会话；其它会话不渲染这个弹窗。 */
  conversation: Conversation | null;
  me: User;
  /** 我的全局拍一拍后缀（用于展示兜底文案）。 */
  globalSuffix: string;
  onClose: () => void;
  /** 保存后把最新专属列表同步回 App（设置页摘要 / 被拍 toast 引导用）。 */
  onSaved: (overrides: PokeOverride[]) => void;
};

/**
 * 好友专属拍一拍文案（POKE_SPEC.md 第四轮）：单聊「⋯」菜单 → 拍一拍文案。
 * 这位好友拍我时优先显示这里的内容；空 = 用全局后缀 / 默认文案。
 */
export function PokeOverrideModal({
  open,
  conversation,
  me,
  globalSuffix,
  onClose,
  onSaved,
}: Props) {
  const [draft, setDraft] = useState("");
  const [savedSuffix, setSavedSuffix] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  // 用户已经开始输入时，异步拉回来的初始值不能再覆盖输入框（避免打字被抹掉）。
  const typedRef = useRef(false);

  const peer = conversation?.kind === "direct" ? conversation.peer : null;

  useEffect(() => {
    if (!open) return;
    setBusy(false);
    setError(null);
    setHint(null);
    setSavedSuffix("");
    setDraft("");
    typedRef.current = false;
    if (!peer) return;
    let cancelled = false;
    getPokeOverrides()
      .then((overrides) => {
        if (cancelled) return;
        const found = overrides.find((item) => item.peerUserId === peer.id);
        setSavedSuffix(found?.suffix ?? "");
        if (!typedRef.current) setDraft(found?.suffix ?? "");
      })
      .catch(() => {
        if (cancelled) return;
        setError("专属文案加载失败，请稍后重试");
      });
    return () => {
      cancelled = true;
    };
  }, [open, peer?.id]);

  if (!peer) return null;

  const previewSuffix = draft.trim();
  const save = async (next: string) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    setHint(null);
    try {
      const overrides = await savePokeOverride(peer.id, next);
      setSavedSuffix(next.trim());
      setDraft(next.trim());
      setHint(next.trim() ? "专属文案已保存" : "已恢复默认（用全局文案）");
      onSaved(overrides);
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存失败，请重试");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="拍一拍文案"
      subtitle={`${peer.name} 拍你时显示的专属文案（只对这位好友生效）`}
      width="sm"
      footer={
        <div className="settings-actions" style={{ borderTop: "none" }}>
          <button type="button" className="ghost-btn" onClick={onClose}>
            完成
          </button>
        </div>
      }
    >
      <div className="settings-edit settings-poke-form">
        <label className="field">
          <span>拍你时显示（最多 {POKE_SUFFIX_MAX} 个字）</span>
          <div className="input-shell">
            <input
              data-testid="poke-override-input"
              value={draft}
              maxLength={POKE_SUFFIX_MAX}
              placeholder={POKE_SUFFIX_PLACEHOLDER}
              onChange={(event) => {
                typedRef.current = true;
                setDraft(event.target.value);
              }}
            />
          </div>
        </label>
        <p className="settings-poke-preview" data-testid="poke-override-preview">
          他拍你时会显示：
          {previewSuffix
            ? `“${peer.name}” 拍了拍 “${me.name}” 的${previewSuffix}`
            : `“${peer.name}” 拍了拍 “${me.name}”`}
        </p>
        <p className="settings-poke-hint" data-testid="poke-override-fallback">
          {globalSuffix
            ? `留空时用全局文案：「拍了拍你的${globalSuffix}」；全局文案在 设置 → 资料与隐私 → 拍一拍 里改。`
            : "留空时显示默认「拍了拍你」；也可以在 设置 → 资料与隐私 → 拍一拍 里设置全局文案。"}
        </p>
        {error && <div className="form-error">{error}</div>}
        {hint && (
          <p className="settings-poke-hint" data-testid="poke-override-hint">
            <Icon name="check" size={14} />
            {hint}
          </p>
        )}
        <div className="settings-poke-actions">
          <button
            type="button"
            className="ghost-btn"
            data-testid="poke-override-save"
            onClick={() => void save(draft)}
            disabled={busy || !draft.trim()}
          >
            <Icon name="check" size={15} />
            {busy ? "保存中…" : "保存"}
          </button>
          <button
            type="button"
            className="ghost-btn"
            data-testid="poke-override-reset"
            onClick={() => void save("")}
            disabled={busy || !savedSuffix}
          >
            恢复默认
          </button>
        </div>
      </div>
    </Modal>
  );
}
