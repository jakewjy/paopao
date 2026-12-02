import {
  useEffect,
  useState,
  type ChangeEvent,
  type ClipboardEvent as ReactClipboardEvent,
  type CSSProperties,
} from "react";
import type { RelationshipState, User } from "../types.ts";
import {
  isBuiltinRelationshipMode,
  relationshipDefinitionFor,
  relationshipDefinitionOf,
} from "../../../shared/relationships.ts";
import {
  HANDOVER_CODE_LENGTH,
  HANDOVER_COPY,
  handoverReasonSpec,
  type RelationshipArchive,
  type RelationshipHandoverInvite,
} from "../../../shared/relationshipHandover.ts";
import {
  extractCodeFromText,
  sanitizeCodeInput,
} from "../../../shared/inviteCode.ts";
import {
  createRelationshipHandoverInvite,
  deleteRelationshipArchive,
} from "../api.ts";
import { Icon } from "./Icon";

type Props = {
  /** 当前会话对方；群聊 / 文件传输助手 / AI 时不渲染。 */
  peer: User | null;
  /** 当前用户和对方的生效关系（没有则 undefined）。 */
  relationship?: RelationshipState;
  /** bootstrap 下发的全部档案；组件自己按 peer 过滤（取 endedAt 最新一条）。 */
  archives: RelationshipArchive[];
  /** 把承接码交给现有绑定入口（服务端自动识别承接码）。 */
  onBind: (code: string) => Promise<RelationshipState>;
  /** 档案 / 关系变化后重新拉 bootstrap（App 传 refreshBootstrap）。 */
  onArchivesChanged: () => Promise<void>;
  onNotice: (text: string) => void;
};

/**
 * 档案已经被承接成的新关系叫什么：优先用档案自己的模式快照（接回原关系），
 * 其次用内置模式的短名；目标模式是别人自建的关系时没有模板可查，退回通用文案。
 */
function handedOverToLabel(archive: RelationshipArchive): string | undefined {
  const target = archive.handedOverToMode;
  if (!target) return undefined;
  if (target === archive.mode) {
    return relationshipDefinitionOf({
      mode: archive.mode,
      custom: archive.custom,
    }).shortLabel;
  }
  if (isBuiltinRelationshipMode(target)) {
    return relationshipDefinitionFor(target).shortLabel;
  }
  return undefined;
}

/** 承接码展示块：大号等宽码 + 复制 + 有效期。生成成功后复用。 */
function HandoverCodeBlock({
  code,
  onCopy,
}: {
  code: string;
  onCopy: (value: string) => void;
}) {
  return (
    <div className="relationship-handover-code-block">
      <div className="relationship-handover-code-row">
        <span className="relationship-handover-code" data-testid="handover-code">
          {code}
        </span>
        <button
          type="button"
          className="ghost-btn small relationship-handover-copy"
          data-testid="handover-copy"
          onClick={() => onCopy(code)}
        >
          <Icon name="copy" size={13} />
          复制
        </button>
      </div>
      <span className="relationship-handover-code-expire">
        <Icon name="clock" size={11} />
        {HANDOVER_COPY.codeExpireHint}
      </span>
    </div>
  );
}

/**
 * 「关系承接」卡（契约 §5.4，渲染逻辑 1-7 条）：
 *
 * 1. 档案按 peer 过滤（服务端已按 endedAt 倒序），`showArchive = !relationship && archive`；
 * 2. 生效关系带 handover 快照 → 「承接自 X 关系」badge + 时间线；
 * 3. 生效情侣关系 → 结婚承接卡（生成 24h 承接码，转家人模式）；
 * 4. 生效关系（任意模式）→ 承接码输入行，复用 App 的绑定入口；
 * 5. 无生效关系 + 档案 → 档案卡（原因 chip / 天数 / 起止 / 倒计时 / 删除二次确认）；
 * 6. 档案卡下方常驻正常模式说明（换机原因追加换机说明）；
 * 7. 无生效关系且无档案 → 不渲染。
 *
 * 所有中文文案都来自 `shared/relationshipHandover.ts`，这里不写第二份。
 */
export function RelationshipHandoverCard({
  peer,
  relationship,
  archives,
  onBind,
  onArchivesChanged,
  onNotice,
}: Props) {
  const [code, setCode] = useState("");
  const [acceptBusy, setAcceptBusy] = useState(false);
  const [marriageBusy, setMarriageBusy] = useState(false);
  const [marriageInvite, setMarriageInvite] =
    useState<RelationshipHandoverInvite | null>(null);
  const [restoreBusy, setRestoreBusy] = useState(false);
  const [restoreInvite, setRestoreInvite] =
    useState<RelationshipHandoverInvite | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);

  // 只有 active 的关系才算「生效关系」；面板正常传进来的都是 active。
  const active = relationship?.active ? relationship : undefined;
  const archive = peer
    ? archives.find((item) => item.partner?.id === peer.id)
    : undefined;
  const reasonSpec = archive ? handoverReasonSpec(archive.reason) : null;
  const activeDef = active ? relationshipDefinitionOf(active) : null;
  const archiveDef = archive
    ? relationshipDefinitionOf({ mode: archive.mode, custom: archive.custom })
    : null;
  const accentDef = activeDef ?? archiveDef;

  // 换会话 / 换绑定 / 换档案：上一段生成的承接码、输入框和删除确认全部作废。
  useEffect(() => {
    setCode("");
    setMarriageInvite(null);
    setRestoreInvite(null);
    setDeleteOpen(false);
  }, [peer?.id, active?.bindingId, archive?.id]);

  const noticeError = (error: unknown) => {
    onNotice(
      error instanceof Error
        ? error.message
        : HANDOVER_COPY.errors.handoverNotFound,
    );
  };

  const copyCode = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      onNotice(HANDOVER_COPY.codeCopyDone);
    } catch {
      // 和邀请码同一个兜底策略：剪贴板不可用时把码念给用户自己复制。
      onNotice(`承接码：${value}`);
    }
  };

  /** 结婚承接：生效中的情侣关系 → 家人模式（24h 承接码）。 */
  const generateMarriageCode = async () => {
    if (!active?.bindingId) {
      onNotice(HANDOVER_COPY.errors.handoverNotFound);
      return;
    }
    setMarriageBusy(true);
    try {
      const invite = await createRelationshipHandoverInvite(
        active.bindingId,
        "family",
      );
      setMarriageInvite(invite);
      onNotice(HANDOVER_COPY.marriageGenerated);
    } catch (error) {
      noticeError(error);
    } finally {
      setMarriageBusy(false);
    }
  };

  /** 输入承接码：服务端先查普通邀请码、再查承接码，绑定入口不需要分叉。 */
  const acceptCode = async () => {
    const value = code.trim().toUpperCase();
    if (value.length < HANDOVER_CODE_LENGTH) return;
    setAcceptBusy(true);
    try {
      await onBind(value);
      setCode("");
      await onArchivesChanged();
      onNotice(HANDOVER_COPY.acceptDone);
    } catch (error) {
      noticeError(error);
    } finally {
      setAcceptBusy(false);
    }
  };

  /** 承接码输入：组词中不改写（会把中文输入法候选拆坏），组词结束再规范。 */
  const handleCodeChange = (event: ChangeEvent<HTMLInputElement>) => {
    const value = event.target.value;
    const composing = (event.nativeEvent as InputEvent).isComposing === true;
    setCode(
      composing
        ? value.toUpperCase().slice(0, HANDOVER_CODE_LENGTH)
        : sanitizeCodeInput(value),
    );
  };

  /**
   * 粘贴整段承接语时自己把 6 位码抠出来：输入框 maxLength=6，交给浏览器先截断
   * 只会留下「我在 paoapo 里给」这种前缀，用户以为承接码没粘进去。
   */
  const handleCodePaste = (event: ReactClipboardEvent<HTMLInputElement>) => {
    const text = event.clipboardData?.getData("text") ?? "";
    const extracted = extractCodeFromText(text);
    if (!extracted) return;
    event.preventDefault();
    setCode(extracted);
  };

  /**
   * 档案卡主按钮：结婚原因 + 情侣档案 → 转家人模式；其它原因 → 接回原关系。
   * 服务端会自动识别承接码，这里只负责生成。
   */
  const generateRestoreCode = async () => {
    if (!archive) return;
    const toMode =
      archive.reason === "marriage" && archive.mode === "couple"
        ? "family"
        : archive.mode;
    setRestoreBusy(true);
    try {
      const invite = await createRelationshipHandoverInvite(archive.id, toMode);
      setRestoreInvite(invite);
    } catch (error) {
      noticeError(error);
    } finally {
      setRestoreBusy(false);
    }
  };

  const removeArchive = async () => {
    if (!archive) return;
    setDeleteBusy(true);
    try {
      await deleteRelationshipArchive(archive.id);
      setDeleteOpen(false);
      await onArchivesChanged();
      onNotice(HANDOVER_COPY.deleteDone);
    } catch (error) {
      noticeError(error);
    } finally {
      setDeleteBusy(false);
    }
  };

  if (!peer || peer.isAi) return null;
  if (!active && !archive) return null;

  const accentStyle = accentDef
    ? ({
        "--mode-accent": accentDef.accent,
        "--mode-accent-2":
          accentDef.themes[0]?.accent2 ?? accentDef.accent,
        "--mode-soft": accentDef.softAccent,
      } as CSSProperties)
    : undefined;

  return (
    <div
      className="relationship-handover-card"
      data-testid="relationship-handover-card"
      data-mode={active ? active.mode : archive?.mode}
      style={accentStyle}
    >
      {active ? (
        <section className="panel-card relationship-handover-panel">
          <div className="panel-card-title">
            <span className="panel-icon">
              <Icon name="refresh" size={16} />
            </span>
            <div>
              <b>{HANDOVER_COPY.cardTitle}</b>
              <small>{HANDOVER_COPY.cardHint}</small>
            </div>
          </div>

          {active.handover ? (
            <div className="relationship-handover-badge" data-testid="handover-badge">
              <span className="relationship-handover-badge-pill">
                <Icon name="refresh" size={11} />
                {HANDOVER_COPY.badge(active.handover.fromModeLabel)}
              </span>
              <small className="relationship-handover-timeline">
                {HANDOVER_COPY.timeline(
                  active.handover.fromModeLabel,
                  active.handover.days,
                )}
              </small>
            </div>
          ) : null}

          {active.mode === "couple" ? (
            <div className="relationship-handover-section relationship-handover-marriage">
              <b className="relationship-handover-section-title">
                {HANDOVER_COPY.marriageTitle}
              </b>
              <p className="relationship-handover-note">
                {HANDOVER_COPY.marriageNote}
              </p>
              {marriageInvite ? (
                <>
                  <HandoverCodeBlock
                    code={marriageInvite.code}
                    onCopy={copyCode}
                  />
                  <p className="relationship-handover-hint">
                    {HANDOVER_COPY.marriageCodeHint}
                  </p>
                </>
              ) : (
                <button
                  type="button"
                  className="primary-btn full relationship-handover-action"
                  data-testid="handover-marriage-btn"
                  disabled={marriageBusy || !active.bindingId}
                  onClick={() => void generateMarriageCode()}
                >
                  <Icon name="bondHeart" size={14} />
                  {marriageBusy
                    ? HANDOVER_COPY.marriageGenerateBusy
                    : HANDOVER_COPY.marriageGenerate}
                </button>
              )}
            </div>
          ) : null}

          <div className="relationship-handover-section relationship-handover-accept">
            <b className="relationship-handover-section-title">
              {HANDOVER_COPY.acceptTitle}
            </b>
            <p className="relationship-handover-note">
              {HANDOVER_COPY.acceptHint}
            </p>
            <div className="bind-row">
              <input
                className="code-input"
                data-testid="handover-input"
                value={code}
                maxLength={HANDOVER_CODE_LENGTH}
                placeholder={HANDOVER_COPY.acceptPlaceholder}
                aria-label={HANDOVER_COPY.acceptPlaceholder}
                onChange={handleCodeChange}
                onPaste={handleCodePaste}
              />
              <button
                type="button"
                className="primary-btn"
                data-testid="handover-accept-btn"
                disabled={acceptBusy || code.trim().length < HANDOVER_CODE_LENGTH}
                onClick={() => void acceptCode()}
              >
                {acceptBusy
                  ? HANDOVER_COPY.acceptBusy
                  : HANDOVER_COPY.acceptButton}
              </button>
            </div>
          </div>
        </section>
      ) : null}

      {!active && archive && reasonSpec ? (
        <>
          <section
            className="panel-card relationship-archive-card"
            data-testid="relationship-archive-card"
            data-reason={archive.reason}
            data-handed-over={archive.handedOver ? "true" : "false"}
          >
            <div className="panel-card-title">
              <span className="panel-icon">
                <Icon name="clock" size={16} />
              </span>
              <div>
                <b>{HANDOVER_COPY.archiveTitle}</b>
                <small>{HANDOVER_COPY.archiveHint}</small>
              </div>
            </div>

            <div className="relationship-archive-head">
              <span className="relationship-archive-reason" data-testid="archive-reason">
                {reasonSpec.archiveChip}
              </span>
              <span className="relationship-archive-days" data-testid="archive-days">
                {HANDOVER_COPY.archiveDays(archive.days)}
              </span>
            </div>

            <div className="relationship-archive-meta">
              <span data-testid="archive-range">
                <Icon name="calendar" size={11} />
                {HANDOVER_COPY.archiveRange(archive.startDate, archive.endDate)}
              </span>
              <span data-testid="archive-countdown">
                <Icon name="clock" size={11} />
                {HANDOVER_COPY.archiveCountdown(archive.daysLeft)}
              </span>
            </div>

            <p className="relationship-handover-note relationship-archive-note">
              {reasonSpec.archiveNote}
            </p>

            {archive.handedOver ? (
              <div
                className="relationship-archive-handed"
                data-testid="archive-handed-over"
              >
                <span className="relationship-handover-badge-pill">
                  <Icon name="check" size={11} />
                  {HANDOVER_COPY.handedOverBadge}
                </span>
                <small>
                  {(() => {
                    const label = handedOverToLabel(archive);
                    return label
                      ? HANDOVER_COPY.archiveHandedOverTo(label)
                      : HANDOVER_COPY.archiveHandedOver;
                  })()}
                </small>
              </div>
            ) : restoreInvite ? (
              <>
                <HandoverCodeBlock code={restoreInvite.code} onCopy={copyCode} />
                <p className="relationship-handover-hint">
                  {HANDOVER_COPY.restoreCodeHint}
                </p>
              </>
            ) : (
              <button
                type="button"
                className="primary-btn full relationship-handover-action"
                data-testid="archive-restore-btn"
                disabled={restoreBusy}
                onClick={() => void generateRestoreCode()}
              >
                <Icon name="refresh" size={14} />
                {restoreBusy
                  ? HANDOVER_COPY.marriageGenerateBusy
                  : reasonSpec.archiveAction}
              </button>
            )}

            {deleteOpen ? (
              <div className="confirm-box relationship-archive-delete">
                <p>{HANDOVER_COPY.deleteConfirm}</p>
                <div>
                  <button
                    type="button"
                    className="ghost-btn"
                    data-testid="archive-delete-cancel"
                    disabled={deleteBusy}
                    onClick={() => setDeleteOpen(false)}
                  >
                    {HANDOVER_COPY.deleteCancel}
                  </button>
                  <button
                    type="button"
                    className="danger-btn"
                    data-testid="archive-delete-confirm"
                    disabled={deleteBusy}
                    onClick={() => void removeArchive()}
                  >
                    {deleteBusy
                      ? `${HANDOVER_COPY.deleteLabel}…`
                      : HANDOVER_COPY.deleteConfirmButton}
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                className="ghost-btn small relationship-handover-delete-btn"
                data-testid="archive-delete-btn"
                onClick={() => setDeleteOpen(true)}
              >
                <Icon name="trash" size={12} />
                {HANDOVER_COPY.deleteLabel}
              </button>
            )}
          </section>

          <section className="panel-card quiet relationship-handover-normal">
            <div className="panel-card-title">
              <span className="panel-icon">
                <Icon name="shield" size={16} />
              </span>
              <div>
                <b>{HANDOVER_COPY.normalTitle}</b>
                <small>{HANDOVER_COPY.cardHint}</small>
              </div>
            </div>
            <p className="panel-note">{HANDOVER_COPY.normalNote}</p>
            {archive.reason === "device" ? (
              <p className="panel-note">{HANDOVER_COPY.deviceNote}</p>
            ) : null}
          </section>
        </>
      ) : null}
    </div>
  );
}
