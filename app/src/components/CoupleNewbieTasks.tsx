import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  COUPLE_NICKNAME_MAX,
  COUPLE_NEWBIE_TASK_COPY,
  coupleNewbieTaskProgress,
  coupleNicknameOf,
  isValidCoupleNickname,
  normalizeCoupleNickname,
} from "../../../shared/relationships.ts";
import { updateRelationship } from "../api.ts";
import type { Message, RelationshipState, User } from "../types.ts";
import { Icon } from "./Icon";
import { Modal } from "./Modal";

type Props = {
  me: User;
  /** 当前单聊会话里的那段关系（conversation.couple）。 */
  relationship: RelationshipState;
  /** 当前会话已加载的消息（用来判断「发第一条消息」）。 */
  messages: Message[];
  /** 对方显示名（备注名优先，由 ChatView 传 conversation.peer.name）。 */
  partnerName: string;
  onNotice: (text: string) => void;
  /** 「发第一条消息」：让 ChatView 聚焦输入框。 */
  onFocusComposer: () => void;
};

/** 「知道啦」的本地已读 key：一段绑定一条；解绑 / 换绑后 key 自然失效。 */
function doneKeyOf(meId: string, bindingId: string | undefined): string {
  return `paopao:couple-tasks-done:${meId}:${bindingId ?? ""}`;
}

function readDoneFlag(key: string): boolean {
  try {
    return window.localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}

function writeDoneFlag(key: string): void {
  try {
    window.localStorage.setItem(key, "1");
  } catch {
    /* 隐私模式 / 配额满时忽略：只是「知道啦」不持久化，下次刷新还会再看到一次。 */
  }
}

/**
 * 保存成功后先用接口返回的关系即时刷新卡片：按字段分别记「我刚保存的返回值」。
 *
 * 合并时只覆盖刚保存的那一个字段（而不是整份 {...relationship, ...override}）：
 * 服务端 `couple:updated` 广播可能带着对方刚设置的昵称 / 刚确认的纪念日回来，
 * 旧的整份 override 会把这些更新盖回去（例如我改完昵称后看不到 TA 的昵称）；
 * 两个字段分开记也避免「先保存昵称、后保存纪念日」把昵称的即时刷新冲掉。
 * 等 `relationship` 追上保存值后（见组件里的 effect）就丢掉对应字段，交还给服务端权威值。
 */
type SavedOverrides = {
  nickname?: RelationshipState;
  anniversary?: RelationshipState;
};

function withSavedOverrides(
  relationship: RelationshipState,
  overrides: SavedOverrides | null,
  meId: string,
): RelationshipState {
  if (!overrides) return relationship;
  let next = relationship;
  const nicknameOverride = overrides.nickname;
  if (nicknameOverride && nicknameOverride.bindingId === relationship.bindingId) {
    // 昵称是「一人一个」：只改我自己那一格，TA 的昵称始终听服务端最新值。
    const nicknames = { ...(relationship.nicknames ?? {}) };
    const mine = coupleNicknameOf(nicknameOverride, meId);
    if (mine) nicknames[meId] = mine;
    else delete nicknames[meId];
    next = { ...next, nicknames };
  }
  const anniversaryOverride = overrides.anniversary;
  if (
    anniversaryOverride &&
    anniversaryOverride.bindingId === relationship.bindingId
  ) {
    // 纪念日 + 「已确认」是同一份共享数据，必须一起覆盖，否则第②步会先闪回未完成。
    next = {
      ...next,
      anniversary: anniversaryOverride.anniversary,
      anniversaryConfirmed: anniversaryOverride.anniversaryConfirmed,
    };
  }
  return next;
}

/**
 * 情侣新手 3 步任务卡：改情侣昵称 → 设纪念日 → 发第一条消息。
 *
 * 卡片渲染在聊天头部（read-banner）之后、消息滚动区之前，始终可见、不打断已读 banner；
 * 进度判定统一走 shared/relationships.ts 的 coupleNewbieTaskProgress（前后端 / E2E 同一份规则），
 * 保存走 api.ts 的 updateRelationship，成功后用返回值即时刷新，最终由服务端广播同步。
 */
export function CoupleNewbieTasks({
  me,
  relationship,
  messages,
  partnerName,
  onNotice,
  onFocusComposer,
}: Props): ReactNode {
  const doneKey = doneKeyOf(me.id, relationship.bindingId);
  const [acked, setAcked] = useState(() => readDoneFlag(doneKey));
  const [collapsed, setCollapsed] = useState(false);
  const [overrides, setOverrides] = useState<SavedOverrides | null>(null);
  const [openModal, setOpenModal] = useState<"nickname" | "anniversary" | null>(
    null,
  );

  const [nicknameValue, setNicknameValue] = useState("");
  const [nicknameBusy, setNicknameBusy] = useState(false);
  const [nicknameError, setNicknameError] = useState<string | null>(null);
  const nicknameInputRef = useRef<HTMLInputElement>(null);

  const [anniversaryValue, setAnniversaryValue] = useState("");
  const [anniversaryBusy, setAnniversaryBusy] = useState(false);
  const [anniversaryError, setAnniversaryError] = useState<string | null>(null);

  // 换账号 / 解绑后换绑：卡片状态（收起 / 完成确认 / 本地 override）全部重置，
  // 否则会拿上一段关系的数据展示。relationship.bindingId 是这一段关系的身份。
  useEffect(() => {
    setAcked(readDoneFlag(doneKeyOf(me.id, relationship.bindingId)));
    setOverrides(null);
    setCollapsed(false);
    setOpenModal(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me.id, relationship.bindingId]);

  const effective = useMemo(
    () => withSavedOverrides(relationship, overrides, me.id),
    [relationship, overrides, me.id],
  );

  const progress = useMemo(
    () =>
      coupleNewbieTaskProgress({
        relationship: effective,
        meId: me.id,
        messages,
      }),
    [effective, me.id, messages],
  );

  // 服务端广播追上我刚保存的值后，丢掉对应字段的本地 override，之后一律以服务端为准
  // （否则对方后来改的昵称 / 纪念日会被我这份旧 override 盖住）。
  useEffect(() => {
    if (!overrides) return;
    const remaining: SavedOverrides = { ...overrides };
    let changed = false;
    const nicknameOverride = remaining.nickname;
    if (
      nicknameOverride &&
      coupleNicknameOf(relationship, me.id) ===
        coupleNicknameOf(nicknameOverride, me.id)
    ) {
      delete remaining.nickname;
      changed = true;
    }
    const anniversaryOverride = remaining.anniversary;
    if (
      anniversaryOverride &&
      relationship.anniversary === anniversaryOverride.anniversary &&
      relationship.anniversaryConfirmed === true
    ) {
      delete remaining.anniversary;
      changed = true;
    }
    if (changed) {
      setOverrides(
        remaining.nickname || remaining.anniversary ? remaining : null,
      );
    }
  }, [relationship, overrides, me.id]);

  if (!progress.newcomer) return null;
  if (progress.completed && acked) return null;

  const { doneCount, total, completed } = progress;
  const showCollapsed = collapsed && !completed;
  const myNickname = coupleNicknameOf(effective, me.id);
  const partnerId =
    relationship.partner?.id ??
    Object.keys(effective.nicknames ?? {}).find((id) => id !== me.id) ??
    "";
  const partnerNickname = coupleNicknameOf(effective, partnerId);

  const nicknameNormalized = normalizeCoupleNickname(nicknameValue);
  const nicknameLength = Array.from(nicknameNormalized).length;
  const nicknameTooLong =
    nicknameNormalized.length > 0 && !isValidCoupleNickname(nicknameNormalized);

  const openNicknameModal = () => {
    setNicknameValue(coupleNicknameOf(effective, me.id));
    setNicknameError(null);
    setNicknameBusy(false);
    setOpenModal("nickname");
  };

  const openAnniversaryModal = () => {
    setAnniversaryValue(effective.anniversary ?? "");
    setAnniversaryError(null);
    setAnniversaryBusy(false);
    setOpenModal("anniversary");
  };

  const closeNicknameModal = () => {
    if (nicknameBusy) return;
    setOpenModal(null);
    setNicknameError(null);
  };

  const closeAnniversaryModal = () => {
    if (anniversaryBusy) return;
    setOpenModal(null);
    setAnniversaryError(null);
  };

  const submitNickname = async () => {
    if (nicknameBusy) return;
    const normalized = normalizeCoupleNickname(nicknameValue);
    if (normalized && !isValidCoupleNickname(normalized)) {
      setNicknameError(`情侣昵称最多 ${COUPLE_NICKNAME_MAX} 个字`);
      return;
    }
    setNicknameBusy(true);
    setNicknameError(null);
    try {
      const saved = await updateRelationship("couple", {
        nickname: normalized || null,
      });
      setOverrides((current) => ({ ...current, nickname: saved }));
      setOpenModal(null);
      onNotice(
        normalized ? `已把情侣昵称改成「${normalized}」` : "已恢复默认昵称",
      );
    } catch (error) {
      setNicknameError(
        error instanceof Error ? error.message : "情侣昵称保存失败",
      );
    } finally {
      setNicknameBusy(false);
    }
  };

  const submitAnniversary = async () => {
    if (anniversaryBusy) return;
    const value = anniversaryValue.trim();
    if (!value) {
      setAnniversaryError("先选一个日期吧");
      return;
    }
    setAnniversaryBusy(true);
    setAnniversaryError(null);
    try {
      const saved = await updateRelationship("couple", {
        anniversary: value,
      });
      setOverrides((current) => ({ ...current, anniversary: saved }));
      setOpenModal(null);
      onNotice(`纪念日已设为 ${value}`);
    } catch (error) {
      setAnniversaryError(
        error instanceof Error ? error.message : "纪念日保存失败",
      );
    } finally {
      setAnniversaryBusy(false);
    }
  };

  const acknowledgeComplete = () => {
    writeDoneFlag(doneKey);
    setAcked(true);
  };

  const clickFirstMessage = (done: boolean) => {
    onFocusComposer();
    if (!done) onNotice("在输入框里发出你们空间的第一句话吧");
  };

  const expandedCard = (
    <section className="couple-tasks-card">
      <header className="couple-tasks-head">
        <div className="couple-tasks-head-row">
          <span className="couple-tasks-eyebrow">
            <Icon name="heart" size={10} />
            {COUPLE_NEWBIE_TASK_COPY.eyebrow}
          </span>
          <span className="couple-tasks-head-actions">
            <span
              className="couple-tasks-progress"
              data-testid="couple-tasks-progress"
            >
              {doneCount}/{total}
            </span>
            <button
              type="button"
              className="couple-tasks-icon-btn"
              data-testid="couple-tasks-collapse"
              aria-label="收起新手任务"
              title="收起新手任务"
              onClick={() => setCollapsed(true)}
            >
              <Icon name="chevronDown" size={15} />
            </button>
          </span>
        </div>
        <h3 className="couple-tasks-title">{COUPLE_NEWBIE_TASK_COPY.title}</h3>
        <p className="couple-tasks-subtitle">
          {COUPLE_NEWBIE_TASK_COPY.subtitle}
        </p>
      </header>

      <div className="couple-tasks-list">
        <button
          type="button"
          className={`couple-tasks-row${progress.nicknameDone ? " is-done" : ""}`}
          data-testid="couple-task-nickname"
          onClick={openNicknameModal}
        >
          <span className="couple-tasks-index" aria-hidden="true">
            {progress.nicknameDone ? <Icon name="check" size={12} /> : "1"}
          </span>
          <span className="couple-tasks-step-text">
            <span className="couple-tasks-step-title">
              {COUPLE_NEWBIE_TASK_COPY.steps.nickname.title}
            </span>
            <span className="couple-tasks-step-hint">
              {progress.nicknameDone
                ? `我的：${myNickname} · TA 的：${
                    partnerNickname || "TA 还没设置"
                  }`
                : COUPLE_NEWBIE_TASK_COPY.steps.nickname.hint}
            </span>
          </span>
          <span
            className="couple-tasks-step-action"
            data-testid="couple-task-state-nickname"
          >
            {progress.nicknameDone ? "修改" : "去设置"}
          </span>
        </button>

        <button
          type="button"
          className={`couple-tasks-row${
            progress.anniversaryDone ? " is-done" : ""
          }`}
          data-testid="couple-task-anniversary"
          onClick={openAnniversaryModal}
        >
          <span className="couple-tasks-index" aria-hidden="true">
            {progress.anniversaryDone ? <Icon name="check" size={12} /> : "2"}
          </span>
          <span className="couple-tasks-step-text">
            <span className="couple-tasks-step-title">
              {COUPLE_NEWBIE_TASK_COPY.steps.anniversary.title}
            </span>
            <span className="couple-tasks-step-hint">
              {COUPLE_NEWBIE_TASK_COPY.steps.anniversary.hint}
            </span>
            <span className="couple-tasks-step-meta">
              {progress.anniversaryDone
                ? `纪念日：${effective.anniversary ?? "未设置"}`
                : `当前：${effective.anniversary ?? "—"}（绑定默认）· 还没确认`}
            </span>
          </span>
          <span
            className="couple-tasks-step-action"
            data-testid="couple-task-state-anniversary"
          >
            {progress.anniversaryDone ? "修改" : "去设置"}
          </span>
        </button>

        <button
          type="button"
          className={`couple-tasks-row${
            progress.firstMessageDone ? " is-done" : ""
          }`}
          data-testid="couple-task-message"
          onClick={() => clickFirstMessage(progress.firstMessageDone)}
        >
          <span className="couple-tasks-index" aria-hidden="true">
            {progress.firstMessageDone ? <Icon name="check" size={12} /> : "3"}
          </span>
          <span className="couple-tasks-step-text">
            <span className="couple-tasks-step-title">
              {COUPLE_NEWBIE_TASK_COPY.steps.firstMessage.title}
            </span>
            <span className="couple-tasks-step-hint">
              {COUPLE_NEWBIE_TASK_COPY.steps.firstMessage.hint}
            </span>
          </span>
          <span
            className="couple-tasks-step-action"
            data-testid="couple-task-state-message"
          >
            {progress.firstMessageDone ? "已完成" : "去发送"}
          </span>
        </button>
      </div>
    </section>
  );

  const collapsedBar = (
    <div className="couple-tasks-bar">
      <Icon name="heart" size={12} />
      <span className="couple-tasks-bar-label">
        {COUPLE_NEWBIE_TASK_COPY.title} ·
      </span>
      <span
        className="couple-tasks-progress"
        data-testid="couple-tasks-progress"
      >
        {doneCount}/{total}
      </span>
      <button
        type="button"
        className="couple-tasks-expand-btn"
        data-testid="couple-tasks-expand"
        onClick={() => setCollapsed(false)}
      >
        展开
      </button>
    </div>
  );

  const completeCard = (
    <section
      className="couple-tasks-card couple-tasks-complete-card"
      data-testid="couple-tasks-complete"
    >
      <span className="couple-tasks-complete-icon">
        <Icon name="heartFilled" size={20} />
      </span>
      <h3>{COUPLE_NEWBIE_TASK_COPY.completedTitle}</h3>
      <p>{COUPLE_NEWBIE_TASK_COPY.completedSubtitle}</p>
      <span
        className="couple-tasks-progress couple-tasks-progress-inline"
        data-testid="couple-tasks-progress"
      >
        {doneCount}/{total}
      </span>
      <small>{COUPLE_NEWBIE_TASK_COPY.completedNote}</small>
      <button
        type="button"
        className="couple-tasks-ack"
        data-testid="couple-tasks-ack"
        onClick={acknowledgeComplete}
      >
        知道啦
      </button>
    </section>
  );

  const nicknameModal = (
    <Modal
      open={openModal === "nickname"}
      onClose={closeNicknameModal}
      title="情侣昵称"
      subtitle="起一个只在这段关系里显示的称呼，双方都能看到。"
      width="sm"
    >
      <div
        className="couple-nickname-modal"
        data-testid="couple-nickname-modal"
      >
        <label className="field">
          <span>我的情侣昵称</span>
          <div className={`input-shell${nicknameTooLong ? " invalid" : ""}`}>
            <Icon name="pencil" size={16} />
            <input
              ref={nicknameInputRef}
              value={nicknameValue}
              onChange={(event) => {
                setNicknameValue(event.target.value);
                setNicknameError(null);
              }}
              placeholder={`给 ${partnerName} 起个称呼`}
              aria-label="我的情侣昵称"
              data-testid="couple-nickname-input"
              onKeyDown={(event) => {
                if (event.key !== "Enter") return;
                // 输入法组词时 Enter 只是确认候选词，不能顺手提交。
                if (event.nativeEvent.isComposing) return;
                event.preventDefault();
                void submitNickname();
              }}
            />
            <em
              className={nicknameTooLong ? "field-counter over" : "field-counter"}
            >
              {nicknameLength}/{COUPLE_NICKNAME_MAX}
            </em>
          </div>
        </label>

        <div className="couple-nickname-partner">
          <span>TA 的情侣昵称</span>
          <b data-testid="couple-nickname-partner">
            {partnerNickname || "还没设置"}
          </b>
        </div>

        <div className="couple-nickname-quick">
          <button
            type="button"
            className="ghost-btn small"
            data-testid="couple-nickname-clear"
            disabled={nicknameBusy || !nicknameValue}
            onClick={() => {
              setNicknameValue("");
              setNicknameError(null);
              nicknameInputRef.current?.focus();
            }}
          >
            <Icon name="undo" size={13} />
            恢复默认昵称
          </button>
          <span>留空保存也会恢复默认昵称</span>
        </div>

        {nicknameTooLong && (
          <div className="form-error" role="alert">
            情侣昵称最多 {COUPLE_NICKNAME_MAX} 个字
          </div>
        )}
        {nicknameError && (
          <div className="form-error" role="alert">
            {nicknameError}
          </div>
        )}

        <div className="couple-tasks-modal-actions">
          <button
            type="button"
            className="ghost-btn"
            onClick={closeNicknameModal}
            disabled={nicknameBusy}
          >
            取消
          </button>
          <button
            type="button"
            className="primary-btn"
            data-testid="couple-nickname-save"
            onClick={() => void submitNickname()}
            disabled={nicknameBusy || nicknameTooLong}
          >
            {nicknameBusy ? "保存中…" : nicknameNormalized ? "保存" : "恢复默认"}
          </button>
        </div>
      </div>
    </Modal>
  );

  const anniversaryModal = (
    <Modal
      open={openModal === "anniversary"}
      onClose={closeAnniversaryModal}
      title={COUPLE_NEWBIE_TASK_COPY.steps.anniversary.title}
      subtitle="用来计算在一起的第几天；绑定后默认是今天，改成你们真正的纪念日吧。"
      width="sm"
    >
      <div
        className="couple-tasks-anniversary"
        data-testid="couple-anniversary-modal"
      >
        <label className="field">
          <span>纪念日</span>
          <input
            type="date"
            lang="zh-CN"
            className="date-input"
            data-testid="couple-anniversary-input"
            aria-label="纪念日"
            value={anniversaryValue}
            onChange={(event) => {
              setAnniversaryValue(event.target.value);
              setAnniversaryError(null);
            }}
          />
        </label>

        <p className="couple-tasks-hint">
          保存后双方都会看到这一天；之后随时可以在「关系空间」里修改。
        </p>

        {anniversaryError && (
          <div className="form-error" role="alert">
            {anniversaryError}
          </div>
        )}

        <div className="couple-tasks-modal-actions">
          <button
            type="button"
            className="ghost-btn"
            onClick={closeAnniversaryModal}
            disabled={anniversaryBusy}
          >
            取消
          </button>
          <button
            type="button"
            className="primary-btn"
            data-testid="couple-anniversary-save"
            onClick={() => void submitAnniversary()}
            disabled={anniversaryBusy || !anniversaryValue}
          >
            {anniversaryBusy ? "保存中…" : "保存"}
          </button>
        </div>
      </div>
    </Modal>
  );

  return (
    <div
      className={`couple-tasks${showCollapsed ? " is-collapsed" : ""}${
        completed ? " is-complete" : ""
      }`}
      data-testid="couple-newbie-tasks"
      data-done-count={doneCount}
      data-completed={completed ? "true" : "false"}
      data-collapsed={showCollapsed ? "true" : "false"}
    >
      {completed ? completeCard : showCollapsed ? collapsedBar : expandedCard}
      {nicknameModal}
      {anniversaryModal}
    </div>
  );
}
