import { useEffect, useState, type CSSProperties } from "react";
import {
  CUSTOM_RELATIONSHIP_LABEL_MAX,
  CUSTOM_RELATIONSHIP_LIMIT,
  RELATIONSHIP_COLOR_OPTIONS,
  RELATIONSHIP_ICON_OPTIONS,
  RESERVED_RELATIONSHIP_LABELS,
  isValidCustomRelationshipLabel,
  mixRelationshipColor,
  normalizeCustomRelationshipLabel,
  type CustomRelationshipMode,
  type RelationshipModeIcon,
} from "../../../shared/relationships.ts";
import * as api from "../api.ts";
import { Icon } from "./Icon";
import { Modal } from "./Modal";

type Props = {
  open: boolean;
  onClose: () => void;
  /** 编辑某个模板；缺省 = 新建。 */
  editing?: CustomRelationshipMode | null;
  customModes: CustomRelationshipMode[];
  onCreate: (input: {
    label: string;
    icon: RelationshipModeIcon;
    color: string;
  }) => Promise<CustomRelationshipMode>;
  onUpdate: (
    id: string,
    input: { label?: string; icon?: RelationshipModeIcon; color?: string },
  ) => Promise<CustomRelationshipMode>;
  onDelete: (id: string) => Promise<void>;
  onNotice: (text: string) => void;
};

const DEFAULT_ICON: RelationshipModeIcon = RELATIONSHIP_ICON_OPTIONS[0].id;
const DEFAULT_COLOR = RELATIONSHIP_COLOR_OPTIONS[0].color;

/* ---------- 保存按钮配色：保证白字对比度 ≥ 4.5 ----------
   12 个候选色里有几个偏亮（琥珀 / 麦金 / 晴空），直接拿它当按钮底色白字看不清。
   这里按 WCAG 相对亮度把颜色往墨色混，直到白字对比度 ≥ 5.2（给渐变亮端留余量）。 */

function channelLuminance(channel: number): number {
  const value = channel / 255;
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

function relativeLuminance(hex: string): number {
  const match = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!match) return 1;
  const int = Number.parseInt(match[1], 16);
  return (
    0.2126 * channelLuminance((int >> 16) & 255) +
    0.7152 * channelLuminance((int >> 8) & 255) +
    0.0722 * channelLuminance(int & 255)
  );
}

/** 白字在这个底色上的对比度。 */
function whiteContrast(hex: string): number {
  return 1.05 / (relativeLuminance(hex) + 0.05);
}

/** 保存按钮底色：品牌色往墨色压暗，浅色主题下白字也能看清。 */
function saveButtonColor(color: string): string {
  for (let t = 0.1; t <= 0.75; t += 0.05) {
    const candidate = mixRelationshipColor(color, "#1D1D1F", t);
    if (whiteContrast(candidate) >= 5.2) return candidate;
  }
  return mixRelationshipColor(color, "#1D1D1F", 0.75);
}

/** 名称校验：文案和服务端 §2.3 的 400 文案保持一致，用户在哪边看到都一样。 */
function labelErrorText(
  value: string,
  customModes: CustomRelationshipMode[],
  editingId?: string,
): string | null {
  const length = Array.from(value).length;
  if (
    !isValidCustomRelationshipLabel(value) ||
    length < 1 ||
    length > CUSTOM_RELATIONSHIP_LABEL_MAX
  ) {
    return "关系名称要 1-6 个字";
  }
  if (RESERVED_RELATIONSHIP_LABELS.includes(value)) {
    return "这个名称是内置关系，换一个吧";
  }
  const lowered = value.toLowerCase();
  if (
    customModes.some(
      (mode) => mode.id !== editingId && mode.label.toLowerCase() === lowered,
    )
  ) {
    return "这个名称已经有了";
  }
  return null;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : "操作没有成功";
}

/**
 * 自建关系弹窗：名字 + 图标 + 颜色，实时预览。
 *
 * 面板里点「添加关系」打开（新建），点自建关系卡上的编辑按钮打开（编辑）；
 * 已经有模板时，新建视图下方列出来，可以继续改 / 删。模板被某段绑定使用时，
 * 服务端不允许改 / 删，这里的按钮也提前置灰（打开弹窗时拉一次关系列表判断）。
 * 所有可选图标 / 颜色 / 校验都来自 shared/relationships.ts，这里不写死。
 */
export function CustomRelationshipModal({
  open,
  onClose,
  editing = null,
  customModes,
  onCreate,
  onUpdate,
  onDelete,
  onNotice,
}: Props) {
  const [label, setLabel] = useState("");
  const [icon, setIcon] = useState<RelationshipModeIcon>(DEFAULT_ICON);
  const [color, setColor] = useState(DEFAULT_COLOR);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** 列表里点「编辑」选中的模板（优先于面板传进来的 editing prop）。 */
  const [localEditing, setLocalEditing] = useState<CustomRelationshipMode | null>(
    null,
  );
  /** 正在被某段关系使用的模板 id：这些不能改、不能删。 */
  const [inUseIds, setInUseIds] = useState<Set<string>>(() => new Set());

  // 打开 / 换编辑对象时重置表单，避免残留上一次输入。
  useEffect(() => {
    if (!open) return;
    setLocalEditing(null);
    setLabel(editing ? editing.label : "");
    setIcon(editing ? editing.icon : DEFAULT_ICON);
    setColor(editing ? editing.color : DEFAULT_COLOR);
    setError(null);
    setBusy(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editing?.id]);

  // 「使用中」以服务端为准：弹窗打开时同步一次关系列表（失败就交给服务端拦）。
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    api
      .fetchRelationships()
      .then((data) => {
        if (cancelled) return;
        setInUseIds(
          new Set(
            data.relationships
              .filter((item) => item.active && item.mode)
              .map((item) => String(item.mode)),
          ),
        );
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [open]);

  const normalized = normalizeCustomRelationshipLabel(label);
  const previewLabel = normalized || "自定义";
  const previewStyle = { "--crm-accent": color } as CSSProperties;
  // 保存按钮用压暗一档的当前主色，浅色主题下白字对比度也 ≥ 4.5；
  // 新建 / 编辑都用同一套，不回落到全局玫瑰色。
  const saveStyle = {
    "--crm-accent": color,
    "--crm-save-bg": saveButtonColor(color),
  } as CSSProperties;
  // 面板从模式卡铅笔进来时用 editing prop；弹窗列表里点「编辑」时用本地状态，
  // 两条入口都进入「保存修改」流程。
  const activeEditing = localEditing ?? editing;
  const isEditing = Boolean(activeEditing);
  const limitReached =
    !isEditing && customModes.length >= CUSTOM_RELATIONSHIP_LIMIT;
  // 名称不合法时直接禁用保存，避免用户点出错误再改（服务端仍会再校验一次）。
  const canSave = isValidCustomRelationshipLabel(normalized);

  const submit = async () => {
    if (busy) return;
    const value = normalized;
    const localError =
      labelErrorText(value, customModes, activeEditing?.id) ??
      (!isEditing && limitReached ? "最多只能创建 6 种自定义关系" : null);
    if (localError) {
      setError(localError);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      if (activeEditing) {
        await onUpdate(activeEditing.id, { label: value, icon, color });
      } else {
        await onCreate({ label: value, icon, color });
      }
      onNotice("关系已保存");
      onClose();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (mode: CustomRelationshipMode) => {
    if (busy || inUseIds.has(mode.id)) return;
    setBusy(true);
    setError(null);
    try {
      await onDelete(mode.id);
      onNotice("关系已删除");
      onClose();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={isEditing ? "编辑自定义关系" : "添加自定义关系"}
      subtitle="起个名字、挑个图标和颜色，绑定后两个人都看到这一套"
      width="md"
      footer={
        <div className="crm-foot">
          <button
            type="button"
            className="ghost-btn"
            data-testid="custom-mode-cancel"
            onClick={onClose}
            disabled={busy}
          >
            取消
          </button>
          <button
            type="button"
            className="primary-btn crm-save"
            data-testid="custom-mode-save"
            onClick={() => void submit()}
            disabled={busy || !canSave}
            style={saveStyle}
          >
            <Icon name="check" size={15} />
            {busy ? "保存中…" : isEditing ? "保存修改" : "保存"}
          </button>
        </div>
      }
    >
      <div className="crm-modal" data-testid="custom-mode-modal">
        {/* 预览：一张放大版的关系卡，名称 / 图标 / 颜色实时联动 */}
        <div className="crm-preview" data-testid="custom-mode-preview" style={previewStyle}>
          <span className="crm-preview-icon">
            <Icon name={icon} size={26} />
          </span>
          <div className="crm-preview-text">
            <strong>{previewLabel}模式</strong>
            <small>你们自己定义的关系</small>
          </div>
        </div>

        <label className="field crm-field">
          <span>关系名称</span>
          <div className={`crm-input-shell${error && normalized.length === 0 ? " invalid" : ""}`}>
            <Icon name="pencil" size={15} />
            <input
              data-testid="custom-mode-label"
              value={label}
              maxLength={CUSTOM_RELATIONSHIP_LABEL_MAX}
              placeholder="给这段关系起个名字"
              aria-label="关系名称"
              onChange={(event) => {
                // 实时清洗：去首尾空白、压缩全角空格，长度交给 maxLength + 校验。
                setLabel(normalizeCustomRelationshipLabel(event.target.value));
                setError(null);
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  void submit();
                }
              }}
            />
            <em className="crm-counter">
              {Array.from(normalized).length}/{CUSTOM_RELATIONSHIP_LABEL_MAX}
            </em>
          </div>
        </label>

        <div className="crm-section">
          <span className="crm-section-title">图标</span>
          <div className="crm-icon-grid" role="group" aria-label="选择图标">
            {RELATIONSHIP_ICON_OPTIONS.map((option) => (
              <button
                key={option.id}
                type="button"
                className={`crm-icon${icon === option.id ? " selected" : ""}`}
                data-testid={`custom-icon-${option.id}`}
                title={option.label}
                aria-label={option.label}
                aria-pressed={icon === option.id}
                style={previewStyle}
                onClick={() => {
                  setIcon(option.id);
                  setError(null);
                }}
              >
                <Icon name={option.id} size={17} />
              </button>
            ))}
          </div>
        </div>

        <div className="crm-section">
          <span className="crm-section-title">颜色</span>
          <div className="crm-color-row" role="group" aria-label="选择颜色">
            {RELATIONSHIP_COLOR_OPTIONS.map((option) => {
              const selected = color.toUpperCase() === option.color;
              return (
                <button
                  key={option.id}
                  type="button"
                  className={`crm-color${selected ? " selected" : ""}`}
                  data-testid={`custom-color-${option.id}`}
                  title={option.label}
                  aria-label={option.label}
                  aria-pressed={selected}
                  style={{ "--crm-swatch": option.color } as CSSProperties}
                  onClick={() => {
                    setColor(option.color);
                    setError(null);
                  }}
                >
                  {selected && <Icon name="check" size={12} />}
                </button>
              );
            })}
          </div>
        </div>

        {error && (
          <div className="form-error" data-testid="custom-mode-error" role="alert">
            {error}
          </div>
        )}

        {!isEditing && customModes.length > 0 && (
          <div className="crm-mode-list">
            <div className="crm-mode-list-head">
              <span>已有的自定义关系</span>
              <small>
                {customModes.length}/{CUSTOM_RELATIONSHIP_LIMIT}
              </small>
            </div>
            {customModes.map((mode) => {
              const inUse = inUseIds.has(mode.id);
              return (
                <div
                  className="crm-mode-row"
                  key={mode.id}
                  data-testid={`custom-mode-row-${mode.id}`}
                >
                  <span
                    className="crm-mode-row-icon"
                    style={{ "--crm-accent": mode.color } as CSSProperties}
                  >
                    <Icon name={mode.icon} size={14} />
                  </span>
                  <span className="crm-mode-row-label">{mode.label}</span>
                  <button
                    type="button"
                    className="crm-row-btn"
                    data-testid={`custom-mode-edit-${mode.id}`}
                    title={inUse ? "正在使用中" : "编辑"}
                    aria-label={inUse ? "正在使用中" : `编辑${mode.label}`}
                    disabled={busy || inUse}
                    onClick={() => {
                      setLabel(mode.label);
                      setIcon(mode.icon);
                      setColor(mode.color);
                      setLocalEditing(mode);
                      setError(null);
                    }}
                  >
                    编辑
                  </button>
                  <button
                    type="button"
                    className="crm-row-btn danger"
                    data-testid={`custom-mode-delete-${mode.id}`}
                    title={inUse ? "正在使用中" : "删除"}
                    aria-label={inUse ? "正在使用中" : `删除${mode.label}`}
                    disabled={busy || inUse}
                    onClick={() => void remove(mode)}
                  >
                    删除
                  </button>
                </div>
              );
            })}
            {limitReached && (
              <p className="crm-limit-hint">
                最多只能创建 {CUSTOM_RELATIONSHIP_LIMIT} 种自定义关系，删掉一个才能再加。
              </p>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}
