import { useEffect, useRef, useState, type CSSProperties } from "react";
import type {
  Conversation,
  CustomRelationshipMode,
  InviteCode,
  RelationshipState,
  User,
} from "../types.ts";
import {
  CUSTOM_RELATIONSHIP_LIMIT,
  RELATIONSHIP_MODES,
  customRelationshipDefinitionFromMode,
  relationshipDefinitionFor,
  relationshipDefinitionOf,
  relationshipTheme,
  type RelationshipMode,
  type RelationshipModeIcon,
} from "../../../shared/relationships.ts";
import {
  INVITE_CODE_LENGTH,
  readInviteCode,
} from "../../../shared/inviteCode.ts";
import { AI_ASSISTANT_NAME } from "../../../shared/aiUser.ts";
import { COUPLE_CERTIFICATE_COPY } from "../../../shared/coupleCertificate.ts";
import {
  LOVE_SPACE_NAME,
  LOVE_SPACE_TAGLINE,
} from "../../../shared/love.ts";
import {
  DEFAULT_HANDOVER_REASON,
  HANDOVER_REASONS,
  handoverReasonSpec,
  type RelationshipArchive,
  type RelationshipHandoverReason,
} from "../../../shared/relationshipHandover.ts";
import { useMagnetic } from "../hooks/useTiltGlare.ts";
import { useDevice } from "../hooks/useDevice";
import { revealEditingField } from "../device.ts";
import { formatMoodRemaining } from "../utils.ts";
import { AiAvatar } from "./AiAvatar";
import { Avatar } from "./Avatar";
import { CustomRelationshipModal } from "./CustomRelationshipModal";
import { Icon, type IconName } from "./Icon";
import { MoodTag, useActiveMood } from "./MoodChip";
import { RelationshipHandoverCard } from "./RelationshipHandoverCard";
import { RollingNumber } from "./RollingNumber";
import { InviteCodeField } from "./InviteCodeField";
import { InviteQRCode } from "./InviteQRCode";
import { ScanCodeModal } from "./ScanCodeModal";

type Props = {
  conversation: Conversation | null;
  me: User;
  /** 当前用户全部生效关系（内置 + 自建），按内置 → 自建排序。 */
  relationships: RelationshipState[];
  /** 当前用户的关系档案（bootstrap 下发；解除后的关系默认保留 30 天）。 */
  archives: RelationshipArchive[];
  /** 当前用户创建的自建关系模板（最多 6 个，按创建时间排序）。 */
  customModes: CustomRelationshipMode[];
  online: boolean;
  /** 生成指定模式（内置 / 自建）的邀请码。 */
  onCreateInvite: (mode: RelationshipMode) => Promise<InviteCode>;
  /** 输入邀请码绑定，模式由邀请码决定。 */
  onBind: (code: string) => Promise<RelationshipState>;
  /** 解除指定模式的关系；`reason` 只有情侣模式会传（4 张原因卡）。 */
  onUnbind: (
    mode: RelationshipMode,
    reason?: RelationshipHandoverReason,
  ) => Promise<void>;
  /** 档案 / 关系变化后重新拉 bootstrap（承接成功、删除档案之后用）。 */
  onArchivesChanged: () => Promise<unknown>;
  /** 修改指定模式关系的设置。 */
  onUpdate: (
    mode: RelationshipMode,
    patch: Partial<Pick<RelationshipState, "readReceipts" | "theme" | "anniversary">>,
  ) => Promise<void>;
  /** 新建自建关系模板。 */
  onCreateCustomMode: (input: {
    label: string;
    icon: RelationshipModeIcon;
    color: string;
  }) => Promise<CustomRelationshipMode>;
  /** 修改自建关系模板（使用中的模板服务端会拒绝）。 */
  onUpdateCustomMode: (
    id: string,
    input: { label?: string; icon?: RelationshipModeIcon; color?: string },
  ) => Promise<CustomRelationshipMode>;
  /** 删除自建关系模板（使用中的模板服务端会拒绝）。 */
  onDeleteCustomMode: (id: string) => Promise<void>;
  onNotice: (text: string) => void;
  /** 已有关系里点一个人：跳到和他的聊天。 */
  onOpenRelationship: (partnerId: string) => void;
  /**
   * 打开「情侣证书 / 恋爱天数卡」弹层。只有情侣模式、已绑定时面板才显示入口；
   * 其它关系模式（兄弟 / 闺蜜 / 家人 / 自建）不出现，避免把「情侣证书」塞给兄弟。
   */
  onOpenCertificate?: (relationship: RelationshipState) => void;
  /**
   * 打开「恋爱空间」整页。只有情侣模式、已绑定时面板才显示入口卡；
   * 兄弟 / 闺蜜 / 家人 / 自建关系不出现（恋爱空间只对情侣开放）。
   */
  onOpenLoveSpace?: () => void;
  /** 关系空间「发个抱抱」：给当前单聊对象发一句预设关心语。 */
  onCarePeer?: (peerId: string) => void;
  onClose?: () => void;
  onOpenGroup?: () => void;
  collapsed?: boolean;
  onToggleCollapsed?: () => void;
};

/** 一张模式卡需要的展示数据：内置模板 / 自建模板共用。 */
type ModeCardModel = {
  id: RelationshipMode;
  label: string;
  hint: string;
  icon: RelationshipModeIcon;
  accent: string;
  accent2: string;
  custom: boolean;
  customLabel: string;
};

/**
 * 通用「关系空间」右侧面板。
 *
 * 三种形态：
 * 1. 群聊：沿用旧的情侣面板的群信息面板；
 * 2. 文件传输助手：一张说明卡（助手不参与关系绑定）+ 已有关系列表；
 * 3. 单聊：已经绑定 → 绑定视图；没有绑定 → 关系模式选择 / 邀请 / 输入邀请码。
 *
 * 所有模式文案、图标、颜色、主题都来自 shared/relationships.ts，这里不写死
 * 任何一种模式的中文文案。内置四种模式 + 用户自建模式共用同一套模式卡：
 * 自建模式卡右上角的铅笔按钮打开 CustomRelationshipModal，可以改名 / 换图标 / 换颜色。
 *
 * 根节点把当前模式的 `--mode-accent` / `--mode-soft` / `--mode-accent-2` 写成行内变量，
 * relationship.css 负责剩下的视觉。
 */
export function RelationshipPanel({
  conversation,
  me,
  relationships,
  archives,
  customModes,
  online,
  onCreateInvite,
  onBind,
  onUnbind,
  onArchivesChanged,
  onUpdate,
  onCreateCustomMode,
  onUpdateCustomMode,
  onDeleteCustomMode,
  onNotice,
  onOpenRelationship,
  onOpenCertificate,
  onOpenLoveSpace,
  onCarePeer,
  onClose,
  onOpenGroup,
  collapsed = false,
  onToggleCollapsed,
}: Props) {
  const [invite, setInvite] = useState<InviteCode | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmUnbind, setConfirmUnbind] = useState(false);
  // 情侣模式解除时先选原因（顺序 = shared HANDOVER_REASONS，默认 breakup）。
  const [unbindReason, setUnbindReason] = useState<RelationshipHandoverReason>(
    DEFAULT_HANDOVER_REASON,
  );
  const [customModalOpen, setCustomModalOpen] = useState(false);
  /**
   * 未绑定视图的「先说明白」是否展开：手机默认收起（390 屏上这段说明自己占 148px），
   * 桌面保持展开。设备类型（useDevice）首帧就绪后同步一次，之后用户点按自己决定。
   */
  const [consentOpen, setConsentOpen] = useState(true);
  const [editingCustom, setEditingCustom] = useState<CustomRelationshipMode | null>(
    null,
  );
  /** 绑定卡的 Tab：输入邀请码 / 生成邀请码 */
  const [bindTab, setBindTab] = useState<"enter" | "create">("enter");
  const [scanOpen, setScanOpen] = useState(false);
  const heroRef = useMagnetic<HTMLElement>(9);
  const device = useDevice();
  const codeInputRef = useRef<HTMLInputElement | null>(null);
  // 键盘动画分几步改可视高度：分几次滚，最后一次才是终态（iOS 尤其明显）。
  const revealTimers = useRef<number[]>([]);
  // 只有抽屉形态传 onClose：桌面右栏 / 手机抽屉共用同一个面板组件。
  const drawerMode = Boolean(onClose);

  /**
   * 抽屉打开期间把右下角的「小泡泡」藏起来。
   *
   * 常驻宠物层 z-index 50 / 气泡 60，抽屉遮罩只有 45：手机上宠物正好悬在
   * 抽屉右下角，盖住「生成邀请码 / 输入邀请码 / 绑定」和输入框，点按和长按
   * 都被宠物层接走——用户看到的就是「邀请码点不到、粘不上」。关掉抽屉后
   * 宠物照常回来（CSS 里只做 opacity / visibility，不改布局）。
   */
  useEffect(() => {
    if (!drawerMode) return;
    document.body.classList.add("relationship-drawer-open");
    return () => document.body.classList.remove("relationship-drawer-open");
  }, [drawerMode]);

  useEffect(() => {
    setConsentOpen(device.kind !== "phone");
  }, [device.kind]);

  const isGroup = conversation?.kind === "group";
  const isAssistant = conversation?.kind === "assistant";
  const isDirect = conversation?.kind === "direct";
  // AI 助手单聊：右栏不显示关系绑定，改成一张「AI 助手」说明卡。
  const isAi = Boolean(isDirect && conversation?.peer.isAi);

  // 对方此刻的心情：只在单聊里取，12 小时到点后钩子自己会隐藏。
  const partnerMood = useActiveMood(
    conversation?.kind === "direct" ? conversation.peer.mood : null,
  );

  // 当前会话已经绑定的那段关系（群聊 / 助手不参与）。
  const boundRelationship =
    isDirect && conversation
      ? relationships.find((item) => item.partner?.id === conversation.peer.id)
      : undefined;
  const boundDef = boundRelationship
    ? relationshipDefinitionOf(boundRelationship)
    : null;
  const boundMode: RelationshipMode | null = boundDef ? boundDef.id : null;
  const boundThemeDef =
    boundDef && boundRelationship
      ? relationshipTheme(boundDef, boundRelationship.theme)
      : null;

  // 全部可用模式：内置四种 + 我创建的自建关系。模式卡顺序跟这个数组走。
  const customDefs = customModes.map((mode) =>
    customRelationshipDefinitionFromMode(mode),
  );
  const allDefs = [...RELATIONSHIP_MODES, ...customDefs];
  const allDefCount = allDefs.length;

  // 每种模式最多一段：把已有关系摊平成「模式 → 关系」，供模式卡禁用 / 选默认值。
  const occupiedByMode = new Map<RelationshipMode, RelationshipState>(
    relationships.map((item) => [item.mode ?? "couple", item]),
  );
  const allModesOccupied = allDefs.every((def) => occupiedByMode.has(def.id));
  const firstFreeMode: RelationshipMode =
    allDefs.find((def) => !occupiedByMode.has(def.id))?.id ?? "couple";

  // 关系 / 自建模板集合变化（绑定 / 解绑 / 新建 / 删除 / 实时同步）时：
  // 当前选中的模式还有效（仍存在、且没有被占用）就保留，否则回到第一个空闲模式。
  // 这样「新建自建关系」保存后不会被重置回兄弟 / 闺蜜，而是继续选中刚建的那个。
  const relationshipsKey = relationships
    .map(
      (item) =>
        `${item.mode ?? "couple"}:${item.bindingId ?? item.partner?.id ?? ""}`,
    )
    .join("|");
  const customModesKey = customModes.map((mode) => mode.id).join("|");
  const [selectedMode, setSelectedMode] = useState<RelationshipMode>(firstFreeMode);
  useEffect(() => {
    setSelectedMode((previous) => {
      const stillAvailable =
        allDefs.some((def) => def.id === previous) &&
        !occupiedByMode.has(previous);
      return stillAvailable ? previous : firstFreeMode;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [relationshipsKey, customModesKey]);

  const selectedDef = relationshipDefinitionFor(selectedMode, customModes);
  const currentDef = isGroup
    ? relationshipDefinitionOf({ mode: "couple" })
    : boundDef ?? selectedDef;
  const currentMode = currentDef.id;
  const currentTheme = relationshipTheme(currentDef, null);
  // 情侣模式解除确认框里当前选中的原因（默认 breakup）。
  const unbindReasonSpec = handoverReasonSpec(unbindReason);

  useEffect(() => {
    // 换会话 / 绑定状态 / 选中模式变化后，不能残留上一段的邀请码和错误。
    setInvite(null);
    setCode("");
    setError(null);
    setConfirmUnbind(false);
    setUnbindReason(DEFAULT_HANDOVER_REASON);
    setBindTab("enter");
    setScanOpen(false);
  }, [conversation?.id, boundRelationship?.bindingId, boundRelationship?.active, selectedMode]);

  /**
   * 手机抽屉是 fixed 层，iOS 弹键盘时不会替它滚动内部面板：邀请码输入框在面板最
   * 底部，键盘一弹就被盖住。这里分几次（键盘动画分步改可视高度）把输入框滚到
   * 键盘上方；`clearance` 键盘态传 76，给 iOS 原生 ↑↓✓ 浮条留位置。
   */
  const scheduleRevealCodeInput = (clearance = 12) => {
    for (const timer of revealTimers.current) window.clearTimeout(timer);
    revealTimers.current = [0, 120, 320, 620].map((delay) =>
      window.setTimeout(
        () => revealEditingField(codeInputRef.current, clearance),
        delay,
      ),
    );
  };

  useEffect(() => {
    return () => {
      for (const timer of revealTimers.current) window.clearTimeout(timer);
    };
  }, []);

  useEffect(() => {
    // 抽屉按键盘高度收口之后，再滚一次，输入框才真正落在键盘上方（而不是被裁掉）。
    if (!device.keyboardOpen) return;
    if (document.activeElement !== codeInputRef.current) return;
    scheduleRevealCodeInput(76);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [device.keyboardOpen]);

  const createInvite = async () => {
    setBusy(true);
    setError(null);
    try {
      const created = await onCreateInvite(selectedMode);
      setInvite(created);
    } catch (err) {
      setError(err instanceof Error ? err.message : "邀请码生成失败");
    } finally {
      setBusy(false);
    }
  };

  const bind = async () => {
    const parsed = readInviteCode(code);
    if (!parsed.code) return;
    setBusy(true);
    setError(null);
    try {
      await onBind(parsed.code);
      setCode("");
      setInvite(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "绑定失败");
    } finally {
      setBusy(false);
    }
  };

  const update = async (
    mode: RelationshipMode,
    patch: Partial<Pick<RelationshipState, "readReceipts" | "theme" | "anniversary">>,
  ) => {
    try {
      await onUpdate(mode, patch);
    } catch (err) {
      onNotice(err instanceof Error ? err.message : "设置没有保存成功");
    }
  };

  const unbind = async (
    mode: RelationshipMode,
    reason?: RelationshipHandoverReason,
  ) => {
    setBusy(true);
    try {
      await onUnbind(mode, reason);
      setConfirmUnbind(false);
    } catch (err) {
      onNotice(err instanceof Error ? err.message : "解除绑定失败");
    } finally {
      setBusy(false);
    }
  };

  const copyInvite = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      onNotice("邀请码已复制");
    } catch {
      onNotice(`邀请码：${value}`);
    }
  };

  const handleScanResult = (scannedCode: string) => {
    setScanOpen(false);
    setError(null);
    // 扫码结果可能带前后空格，readInviteCode 会自动清理
    const parsed = readInviteCode(scannedCode);
    if (!parsed.code) {
      setError("没有识别到有效的邀请码");
      return;
    }
    setCode(parsed.code);
    // 自动触发绑定
    void bindWithCode(parsed.code);
  };

  const bindWithCode = async (codeToBind: string) => {
    if (!codeToBind) return;
    setBusy(true);
    setError(null);
    try {
      await onBind(codeToBind);
      setCode("");
      setInvite(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "绑定失败");
    } finally {
      setBusy(false);
    }
  };

  /** 新建成功后直接选中新模式，用户下一步就能生成邀请码。 */
  const createCustomMode = async (input: {
    label: string;
    icon: RelationshipModeIcon;
    color: string;
  }) => {
    const created = await onCreateCustomMode(input);
    setSelectedMode(created.id);
    return created;
  };
  const updateCustomMode = async (
    id: string,
    input: { label?: string; icon?: RelationshipModeIcon; color?: string },
  ) => onUpdateCustomMode(id, input);
  const deleteCustomMode = async (id: string) => {
    await onDeleteCustomMode(id);
    if (selectedMode === id) setSelectedMode(firstFreeMode);
  };

  /** 承接卡要求 onArchivesChanged 返回 Promise<void>；App 传的是返回 bootstrap 的 refreshBootstrap。 */
  const refreshArchives = async () => {
    await onArchivesChanged();
  };

  const panelTitle = isGroup
    ? "群信息"
    : isAssistant
      ? "文件传输助手"
      : isAi
        ? AI_ASSISTANT_NAME
        : boundDef
        ? boundDef.spaceLabel
        : "关系模式";
  const panelEyebrow = isGroup
    ? "GROUP CHAT"
    : isAssistant
      ? "FILE TRANSFER"
      : isAi
        ? "AI ASSISTANT"
        : boundDef
        ? boundDef.eyebrow
        : "RELATIONSHIP MODES";
  const railMarkIcon: IconName = isGroup
    ? "users"
    : isAssistant
      ? "fileTransfer"
      : isAi
        ? "spark"
        : boundDef
        ? boundDef.icon
        : relationshipDefinitionOf({ mode: "couple" }).icon;

  const modeCards: ModeCardModel[] = allDefs.map((def) => ({
    id: def.id,
    label: def.label,
    hint: def.pickerHint,
    icon: def.icon,
    accent: def.accent,
    accent2: def.themes[0]?.accent2 ?? def.accent,
    custom: Boolean(def.custom),
    customLabel: def.shortLabel,
  }));

  // 已有关系列表：未绑定视图和文件传输助手视图共用。
  const existingRelationships =
    relationships.length > 0 ? (
      <section className="panel-card relationship-existing">
        <div className="panel-card-title">
          <span className="panel-icon">
            <Icon name="users" size={16} />
          </span>
          <div>
            <b>已有关系</b>
            <small>每种模式最多一段，点一下去聊天</small>
          </div>
        </div>
        <div className="relationship-mini-list">
          {relationships.map((item) => {
            const itemDef = relationshipDefinitionOf(item);
            const partnerName = item.partner?.name ?? "对方";
            return (
              <button
                key={`${item.mode ?? "couple"}-${item.partner?.id ?? item.bindingId ?? "relationship"}`}
                type="button"
                className="relationship-mini"
                data-mode={item.mode ?? "couple"}
                data-custom={itemDef.custom ? "true" : undefined}
                data-testid="relationship-mini"
                style={
                  {
                    "--mode-accent": itemDef.accent,
                    "--mode-accent-2": itemDef.themes[0]?.accent2 ?? itemDef.accent,
                  } as CSSProperties
                }
                onClick={() => {
                  if (item.partner) onOpenRelationship(item.partner.id);
                }}
              >
                <span className="relationship-mini-icon" aria-hidden="true">
                  <Icon name={itemDef.icon} size={16} />
                </span>
                <span className="relationship-mini-text">
                  <b>
                    {itemDef.shortLabel}
                    {itemDef.custom && <i className="relationship-mini-tag">自定义</i>}
                  </b>
                  <small>{partnerName}</small>
                </span>
                <span className="relationship-mini-days">第 {item.days ?? 1} 天</span>
                <span className="relationship-mini-arrow" aria-hidden="true">
                  <Icon name="chevronRight" size={14} />
                </span>
              </button>
            );
          })}
        </div>
      </section>
    ) : null;

  return (
    <aside
      className={`couple-panel relationship-panel${
        boundRelationship ? " active" : ""
      }${collapsed && onToggleCollapsed ? " collapsed" : ""}`}
      data-mode={currentMode}
      data-testid="relationship-panel"
      style={
        {
          "--mode-accent": currentDef.accent,
          "--mode-soft": currentDef.softAccent,
          "--mode-accent-2": currentTheme.accent2,
        } as CSSProperties
      }
    >
      {collapsed && onToggleCollapsed ? (
        <button
          className="panel-rail-expand"
          onClick={onToggleCollapsed}
          aria-label={`展开${panelTitle}`}
          title={`展开${panelTitle}`}
        >
          <span className="panel-rail-icon" aria-hidden="true">
            <Icon name="panelRight" size={17} />
          </span>
          <span className="panel-rail-title">{panelTitle}</span>
          <span className="panel-rail-mark" aria-hidden="true">
            <Icon name={railMarkIcon} size={13} />
          </span>
        </button>
      ) : (
        <div className="couple-panel-inner">
          <div className="couple-panel-head">
            <div>
              <span className="eyebrow">{panelEyebrow}</span>
              <h2>{panelTitle}</h2>
            </div>
            <div className="couple-panel-actions">
              {onToggleCollapsed && (
                <button
                  className="icon-btn soft"
                  onClick={onToggleCollapsed}
                  aria-label={`收起${panelTitle}`}
                  title={`收起${panelTitle}`}
                >
                  <Icon name="panelRight" size={18} />
                </button>
              )}
              {onClose && (
                <button className="icon-btn soft" onClick={onClose} aria-label="关闭">
                  <Icon name="close" size={18} />
                </button>
              )}
            </div>
          </div>

          {isGroup && conversation ? (
            <>
              <section className="couple-hero group-hero">
                <Avatar user={conversation.peer} size={64} viewable />
                <div className="couple-days">
                  <span className="days-number">{conversation.memberCount}</span>
                  <span className="days-label">位成员</span>
                </div>
                <p className="couple-since">群聊 · 不显示已读 · 支持群通话</p>
              </section>
              <section className="panel-card">
                <div className="panel-card-title">
                  <span className="panel-icon">
                    <Icon name="users" size={16} />
                  </span>
                  <div>
                    <b>{conversation.peer.name}</b>
                    <small>{conversation.memberCount} 位成员</small>
                  </div>
                </div>
                <p className="panel-note">
                  群聊保留完整的消息、图片和语音能力，但不会显示谁已读，也不做“已读压力”。
                </p>
                <button className="ghost-btn full group-info-btn" onClick={onOpenGroup}>
                  <Icon name="settings" size={14} />
                  查看群信息
                </button>
              </section>
              <section className="panel-card quiet">
                <div className="panel-card-title">
                  <span className="panel-icon">
                    <Icon name="shield" size={16} />
                  </span>
                  <div>
                    <b>群聊边界</b>
                    <small>先做熟人小群</small>
                  </div>
                </div>
                <p className="panel-note">
                  演示版最多 200 人，不做公开群、群广场和陌生人拉群。群主可以邀请成员，任何成员都可以退出。
                </p>
              </section>
            </>
          ) : isAssistant ? (
            <>
              <section className="panel-card assistant-relationship-note">
                <div className="panel-card-title">
                  <span className="panel-icon">
                    <Icon name="fileTransfer" size={16} />
                  </span>
                  <div>
                    <b>文件传输助手不参与关系绑定</b>
                    <small>它只属于你自己，消息和文件不会出现在任何关系空间里。</small>
                  </div>
                </div>
              </section>
              {existingRelationships}
            </>
          ) : isAi ? (
            <>
              <section className="panel-card assistant-relationship-note ai-user-panel-card">
                <div className="panel-card-title">
                  <span className="panel-icon ai-user-panel-mark">
                    <AiAvatar size={26} />
                  </span>
                  <div>
                    <b>{AI_ASSISTANT_NAME}</b>
                    <small>Paopao 里的 AI 用户 · 每天 0 点重置额度</small>
                  </div>
                </div>
                <p className="panel-note">
                  可以陪你聊天，也能帮你查自己的未读、提醒、最近消息、联系人、群聊、心情、公告和聊天记录。
                  聊天和查询共用每天的聊天额度，管理员不限量。
                </p>
              </section>
              <section className="panel-card quiet">
                <div className="panel-card-title">
                  <span className="panel-icon">
                    <Icon name="shield" size={16} />
                  </span>
                  <div>
                    <b>边界</b>
                    <small>只看得到你自己的数据</small>
                  </div>
                </div>
                <p className="panel-note">
                  AI 助手不会查询别人的信息，也不能代发消息、改资料或转账；不支持通话、拉群和关系绑定。
                </p>
              </section>
            </>
          ) : boundRelationship && boundDef && boundMode && conversation ? (
            <>
              <section className="couple-hero glow-module" ref={heroRef}>
                <div className="couple-avatars">
                  <Avatar user={me} size={56} online ring />
                  <span className="couple-heart">
                    <Icon name={boundDef.icon} size={16} />
                  </span>
                  <span className="couple-avatar-me">
                    <Avatar
                      user={conversation.peer}
                      size={56}
                      online={online}
                      ring
                      viewable
                    />
                  </span>
                </div>
                <div className="couple-names">
                  {me.name}
                  <em>与</em>
                  {conversation.peer.name}
                </div>
                <div className="couple-days">
                  <span className="days-number" data-testid="couple-days">
                    <RollingNumber value={boundRelationship.days ?? 1} />
                  </span>
                  <span className="days-unit">天</span>
                  <span className="days-label">
                    {boundDef.dayLabel(boundRelationship.days ?? 1)}
                  </span>
                </div>
                <p className="couple-since">
                  从 {boundRelationship.anniversary ?? "那一天"} 开始
                  <span>·</span>
                  {online ? "此刻在线" : "暂时不在线"}
                </p>
                {boundDef.custom && (
                  <span className="relationship-hero-tag">
                    <Icon name="pencil" size={10} />
                    自定义关系
                  </span>
                )}
              </section>

              {/* 关系承接（契约 §5.3）：hero 之后。情侣显示结婚承接卡 + 承接码输入；
                  有 handover 快照的显示「承接自…」badge；其它模式只有 badge / 输入。 */}
              <RelationshipHandoverCard
                peer={conversation.peer}
                relationship={boundRelationship}
                archives={archives}
                onBind={onBind}
                onArchivesChanged={refreshArchives}
                onNotice={onNotice}
              />

              {/* 情侣证书：只给情侣模式。绑定那一刻生成，可保存 / 直接发给 TA；
                  不会出现在朋友圈、广场或任何公开页面（文案里也写清楚）。 */}
              {boundMode === "couple" && onOpenCertificate ? (
                <section
                  className="panel-card cert-entry-card"
                  data-testid="couple-certificate-card"
                >
                  <div className="panel-card-title">
                    <span className="panel-icon">
                      <Icon name="bondHeart" size={16} />
                    </span>
                    <div>
                      <b>{COUPLE_CERTIFICATE_COPY.panelTitle}</b>
                      <small>
                        {COUPLE_CERTIFICATE_COPY.panelHint(
                          boundRelationship.days ?? 1,
                        )}
                      </small>
                    </div>
                  </div>
                  <button
                    type="button"
                    className="ghost-btn full"
                    data-testid="couple-certificate-entry"
                    onClick={() => onOpenCertificate(boundRelationship)}
                  >
                    <Icon name="spark" size={14} />
                    {COUPLE_CERTIFICATE_COPY.panelAction}
                  </button>
                </section>
              ) : null}

              {/* 恋爱空间：只给情侣模式（四个功能都只对情侣开放）。
                  入口卡放在证书卡之后、心情之前，点一下进整页视图。 */}
              {boundMode === "couple" && onOpenLoveSpace ? (
                <section
                  className="panel-card love-space-entry"
                  data-testid="love-panel-entry"
                  role="button"
                  tabIndex={0}
                  aria-label="进入恋爱空间"
                  onClick={onOpenLoveSpace}
                  onKeyDown={(event) => {
                    if (event.key !== "Enter" && event.key !== " ") return;
                    event.preventDefault();
                    onOpenLoveSpace();
                  }}
                >
                  <div className="panel-card-title">
                    <span className="panel-icon">
                      <Icon name="heartFilled" size={16} />
                    </span>
                    <div>
                      <b>{LOVE_SPACE_NAME}</b>
                      <small>{LOVE_SPACE_TAGLINE}</small>
                    </div>
                  </div>
                  <p className="panel-note">
                    恋爱报告 · 默契测试 · 纪念日海报 · 异地恋打卡
                  </p>
                  <button
                    type="button"
                    className="ghost-btn full"
                    data-testid="love-panel-entry-action"
                    onClick={(event) => {
                      // 整张卡也能点，按钮单独处理一次就够了，别触发两次。
                      event.stopPropagation();
                      onOpenLoveSpace();
                    }}
                  >
                    <Icon name="heartFilled" size={14} />
                    进入恋爱空间
                  </button>
                </section>
              ) : null}

              {/* 心情 2.0：TA 此刻的心情 + 一键「发个抱抱」。 */}
              <section className="panel-card couple-mood" data-testid="couple-mood">
                <div className="panel-card-title">
                  <span className="panel-icon">
                    <Icon name="heart" size={16} />
                  </span>
                  <div>
                    <b>TA 此刻的心情</b>
                    <small>心情会保留 12 小时</small>
                  </div>
                </div>
                {partnerMood ? (
                  <>
                    <div className="couple-mood-line">
                      <MoodTag mood={partnerMood} />
                      <span className="couple-mood-remaining">
                        {formatMoodRemaining(partnerMood.expiresAt)}
                      </span>
                    </div>
                    {partnerMood.note && (
                      <p className="couple-mood-note">“{partnerMood.note}”</p>
                    )}
                    <button
                      type="button"
                      className="ghost-btn full couple-mood-care"
                      data-testid="couple-mood-care"
                      onClick={() => onCarePeer?.(conversation.peer.id)}
                      aria-label={`给${conversation.peer.name}发个抱抱`}
                    >
                      <Icon name="heart" size={14} />
                      发个抱抱 🫂
                    </button>
                  </>
                ) : (
                  <>
                    <p className="panel-note">TA 还没有记录心情。</p>
                    <p className="couple-mood-hint">
                      TA 设置心情后这里会显示；现在也可以先发一句问候。
                    </p>
                  </>
                )}
              </section>

              <section className="panel-card">
                <div className="panel-card-title">
                  <span className="panel-icon">
                    <Icon name="checks" size={16} />
                  </span>
                  <div>
                    <b>已读回执</b>
                    <small>
                      {boundRelationship.readReceipts
                        ? boundDef.readReceiptsHint
                        : "已关闭：双方都看不到已读，对方不会收到关闭通知"}
                    </small>
                  </div>
                  <label className="switch">
                    <input
                      type="checkbox"
                      checked={Boolean(boundRelationship.readReceipts)}
                      onChange={(event) =>
                        void update(boundMode, { readReceipts: event.target.checked })
                      }
                    />
                    <span />
                  </label>
                </div>
                <p className="panel-note">{boundDef.readReceiptsNote}</p>
              </section>

              <section className="panel-card">
                <div className="panel-card-title">
                  <span className="panel-icon">
                    <Icon name="spark" size={16} />
                  </span>
                  <div>
                    <b>{boundDef.themeTitle}</b>
                    <small>{boundDef.themeHint}</small>
                  </div>
                </div>
                <div className="theme-row">
                  {boundDef.themes.map((theme) => (
                    <button
                      key={theme.id}
                      type="button"
                      className={`theme-swatch${
                        boundThemeDef?.id === theme.id ? " active" : ""
                      }`}
                      onClick={() => void update(boundMode, { theme: theme.id })}
                      style={{ "--swatch": theme.color } as CSSProperties}
                    >
                      <i />
                      <span>{theme.label}</span>
                    </button>
                  ))}
                </div>
              </section>

              <section className="panel-card">
                <div className="panel-card-title">
                  <span className="panel-icon">
                    <Icon name="calendar" size={16} />
                  </span>
                  <div>
                    <b>{boundDef.anniversaryLabel}</b>
                    <small>{boundDef.anniversaryHint}</small>
                  </div>
                </div>
                <input
                  type="date"
                  lang="zh-CN"
                  className="date-input"
                  aria-label={boundDef.anniversaryLabel}
                  value={boundRelationship.anniversary ?? ""}
                  onChange={(event) =>
                    void update(boundMode, { anniversary: event.target.value })
                  }
                />
              </section>

              <section className="panel-card quiet">
                <div className="panel-card-title">
                  <span className="panel-icon">
                    <Icon name="shield" size={16} />
                  </span>
                  <div>
                    <b>{boundDef.boundaryTitle}</b>
                    <small>{boundDef.boundaryHint}</small>
                  </div>
                </div>
                <p className="panel-note">{boundDef.boundaryNote}</p>
              </section>

              <div className="couple-quote">
                <Icon name="heart" size={11} />
                <p>{boundDef.startHint}</p>
              </div>

              {!confirmUnbind ? (
                <button
                  className="unbind-btn"
                  onClick={() => {
                    setUnbindReason(DEFAULT_HANDOVER_REASON);
                    setConfirmUnbind(true);
                  }}
                >
                  {boundDef.unbindLabel}
                </button>
              ) : boundMode === "couple" ? (
                // 情侣模式：先选解除原因（顺序 = HANDOVER_REASONS，默认分手），
                // 再确认；原因决定系统消息与档案上的下一步（结婚可转家人、换机可接回）。
                <div className="confirm-box relationship-handover-unbind">
                  <div
                    className="relationship-handover-reasons"
                    role="group"
                    aria-label="选择解除原因"
                  >
                    {HANDOVER_REASONS.map((reason) => {
                      const selected = unbindReason === reason.id;
                      return (
                        <button
                          key={reason.id}
                          type="button"
                          className={`relationship-handover-reason${
                            selected ? " selected" : ""
                          }`}
                          data-reason={reason.id}
                          data-testid={`handover-reason-${reason.id}`}
                          aria-pressed={selected}
                          onClick={() => setUnbindReason(reason.id)}
                        >
                          <span className="relationship-handover-reason-top">
                            <b>{reason.label}</b>
                            {selected && (
                              <span
                                className="relationship-handover-reason-check"
                                aria-hidden="true"
                              >
                                <Icon name="check" size={9} />
                              </span>
                            )}
                          </span>
                          <small>{reason.hint}</small>
                        </button>
                      );
                    })}
                  </div>
                  <p className="relationship-handover-confirm-title">
                    {unbindReasonSpec.confirmTitle}
                  </p>
                  <p>{unbindReasonSpec.confirmNote}</p>
                  <div>
                    <button
                      className="ghost-btn"
                      onClick={() => setConfirmUnbind(false)}
                    >
                      再想想
                    </button>
                    <button
                      className="danger-btn"
                      data-testid="handover-reason-confirm"
                      onClick={() => void unbind(boundMode, unbindReason)}
                      disabled={busy}
                    >
                      {busy ? "解除中…" : "确定解除"}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="confirm-box">
                  <p>{boundDef.unbindConfirm}</p>
                  <div>
                    <button
                      className="ghost-btn"
                      onClick={() => setConfirmUnbind(false)}
                    >
                      再想想
                    </button>
                    <button
                      className="danger-btn"
                      onClick={() => void unbind(boundMode)}
                      disabled={busy}
                    >
                      {busy ? "解除中…" : "确定解除"}
                    </button>
                  </div>
                </div>
              )}
            </>
          ) : (
            <>
              {/* 未绑定时的「先说明白」放在最上面：否则用户先看到某个模式的宣传语
                  （例如「是兄弟，就把后背交给你」），容易以为已经绑定/必须绑定。
                  手机抽屉里默认收成一行摘要（标题 + 「必须双方自愿」），点开才展开
                  整段说明：390px 屏上这段说明自己就占 148px，主操作会被挤到第二屏。 */}
              <section
                className={`panel-card quiet consent-card${
                  consentOpen ? " is-open" : ""
                }`}
                data-testid="relationship-consent"
              >
                <button
                  type="button"
                  className="consent-summary"
                  aria-expanded={consentOpen}
                  onClick={() => setConsentOpen((open) => !open)}
                >
                  <span className="panel-icon">
                    <Icon name="shield" size={16} />
                  </span>
                  <span className="consent-summary-text">
                    <b>先说明白</b>
                    <small>每一段关系都必须双方自愿</small>
                  </span>
                  <span className="consent-chevron" aria-hidden="true">
                    <Icon name="chevronDown" size={14} />
                  </span>
                </button>
                <p className="panel-note">
                  这一栏是<b>可选</b>的关系绑定：普通聊天不需要绑定，下面选中的模式只是「你想绑定哪种」，
                  不会自动生效；需要生成邀请码并让对方输入、双方同意后才会绑定。绑定后才会开启专属空间和已读回执，
                  随时可以解除。
                </p>
              </section>

              <section
                className="bind-hero"
                style={
                  {
                    "--mode-accent": selectedDef.accent,
                    "--mode-soft": selectedDef.softAccent,
                    "--mode-accent-2":
                      selectedDef.themes[0]?.accent2 ?? selectedDef.accent,
                  } as CSSProperties
                }
              >
                <span className="bind-orb">
                  <Icon name={selectedDef.icon} size={26} />
                </span>
                <h3>{selectedDef.tagline}</h3>
                <p>{selectedDef.description}</p>
                {selectedDef.custom && (
                  <span className="bind-hero-custom-tag">
                    <Icon name="pencil" size={10} />
                    自定义关系
                  </span>
                )}
              </section>

              <section className="panel-card mode-select-card">
                <div className="panel-card-title">
                  <span className="panel-icon">
                    <Icon name="grid" size={16} />
                  </span>
                  <div>
                    <b>选择关系模式</b>
                    <small>绑定后模式不可修改，想换需要先解除</small>
                  </div>
                </div>
                <div className="mode-picker" role="group" aria-label="选择关系模式">
                  {modeCards.map((card) => {
                    const occupied = occupiedByMode.get(card.id);
                    const selected = selectedMode === card.id;
                    const customMode = customModes.find(
                      (mode) => mode.id === card.id,
                    );
                    return (
                      <div
                        className="mode-card-wrap"
                        key={card.id}
                        data-mode={card.id}
                        data-custom={card.custom ? "true" : undefined}
                        style={
                          {
                            "--mode-accent": card.accent,
                            "--mode-accent-2": card.accent2,
                          } as CSSProperties
                        }
                      >
                        <button
                          type="button"
                          className={`mode-card${selected ? " selected" : ""}${
                            occupied ? " occupied" : ""
                          }${card.custom ? " custom" : ""}`}
                          data-mode={card.id}
                          data-custom={card.custom ? "true" : undefined}
                          data-testid={`mode-card-${card.id}`}
                          aria-pressed={selected}
                          disabled={Boolean(occupied)}
                          onClick={() => setSelectedMode(card.id)}
                        >
                          <span className="mode-card-top">
                            <span className="mode-card-icon" aria-hidden="true">
                              <Icon name={card.icon} size={17} />
                            </span>
                            {card.custom && (
                              <span className="mode-card-tag">自定义</span>
                            )}
                            {selected && (
                              <span className="mode-card-check" aria-hidden="true">
                                <Icon name="check" size={9} />
                              </span>
                            )}
                          </span>
                          <span className="mode-card-text">
                            <b>{card.label}</b>
                            <small>{card.hint}</small>
                          </span>
                          {occupied && (
                            <span className="mode-card-occupied">
                              已和{occupied.partner?.name ?? "对方"}绑定
                            </span>
                          )}
                        </button>
                        {customMode && (
                          <button
                            type="button"
                            className="mode-card-edit"
                            data-testid={`custom-mode-edit-card-${customMode.id}`}
                            title={
                              occupied
                                ? "这段关系正在使用中，先解除再修改"
                                : "编辑这个自定义关系"
                            }
                            aria-label="编辑自定义关系"
                            disabled={Boolean(occupied)}
                            onClick={(event) => {
                              event.stopPropagation();
                              setEditingCustom(customMode);
                              setCustomModalOpen(true);
                            }}
                          >
                            <Icon name="pencil" size={11} />
                          </button>
                        )}
                      </div>
                    );
                  })}
                  <button
                    type="button"
                    className="mode-add-card"
                    data-testid="mode-add-card"
                    disabled={customModes.length >= CUSTOM_RELATIONSHIP_LIMIT}
                    title={
                      customModes.length >= CUSTOM_RELATIONSHIP_LIMIT
                        ? `最多只能创建 ${CUSTOM_RELATIONSHIP_LIMIT} 种自定义关系`
                        : "添加一种你们自己的关系"
                    }
                    onClick={() => {
                      setEditingCustom(null);
                      setCustomModalOpen(true);
                    }}
                  >
                    <span className="mode-add-icon" aria-hidden="true">
                      <Icon name="plus" size={15} />
                    </span>
                    <span className="mode-add-text">
                      <b>添加关系</b>
                      <small>起个名字、选个图标</small>
                    </span>
                  </button>
                </div>
              </section>

              {/* 手机重排（2026-11-26）：「生成邀请码」和「输入邀请码」原本是两张卡 +
                  一条「或者」分隔线，在 390px 抽屉里要往下滚一屏多才看得到输入框，
                  键盘一弹还会跑到键盘下面。这里合并成一张「绑定这段关系」卡，紧跟模式
                  选择：上半是输入对方的码（手机端主场景），下半才是生成自己的码。 */}
              <section className="panel-card bind-card bind-card-v2" data-testid="bind-card">
                <div className="bind-tabs" role="tablist">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={bindTab === "enter"}
                    className={`bind-tab${bindTab === "enter" ? " active" : ""}`}
                    onClick={() => setBindTab("enter")}
                  >
                    <Icon name="link" size={14} />
                    <span>输入邀请码</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={bindTab === "create"}
                    className={`bind-tab${bindTab === "create" ? " active" : ""}`}
                    onClick={() => setBindTab("create")}
                  >
                    <Icon name="spark" size={14} />
                    <span>生成邀请码</span>
                  </button>
                </div>

                {allModesOccupied && (
                  <p className="panel-note">
                    {customModes.length === 0
                      ? "四种关系都已有归属，先解除一段才能继续绑定。"
                      : `${allDefCount} 种关系都已有归属，先解除一段才能继续绑定。`}
                  </p>
                )}

                {bindTab === "enter" && (
                  <div className="bind-tab-panel" data-testid="bind-enter">
                    <InviteCodeField
                      inputRef={codeInputRef}
                      className="code-input"
                      label="输入 TA 的邀请码"
                      value={code}
                      onChange={(next) => {
                        setCode(next);
                        if (error) setError(null);
                      }}
                      onSubmit={() => void bind()}
                      onFocus={() => scheduleRevealCodeInput(12)}
                      placeholder="6 位邀请码"
                      ariaLabel="对方的邀请码"
                      testId="relationship-code-input"
                      disabled={busy}
                      helper="整段邀请语也能粘，会自动认出 6 位码"
                    />

                    <div className="bind-actions-row">
                      <button
                        className="ghost-btn bind-scan-btn"
                        onClick={() => setScanOpen(true)}
                        aria-label="打开摄像头扫码"
                      >
                        <Icon name="camera" size={15} />
                        <span>扫一扫</span>
                      </button>
                      <button
                        className="primary-btn full bind-submit"
                        data-testid="relationship-bind-btn"
                        onClick={() => void bind()}
                        disabled={busy || code.length < INVITE_CODE_LENGTH}
                      >
                        {busy ? "绑定中…" : "确认绑定"}
                      </button>
                    </div>

                    <div className="bind-help-card">
                      <div className="bind-help-title">
                        <Icon name="spark" size={13} />
                        <span>怎么拿到邀请码？</span>
                      </div>
                      <ol className="bind-help-list">
                        <li>让 TA 打开泡泡 → 选「{selectedDef.shortLabel}」</li>
                        <li>TA 点「生成邀请码」→ 把码发你</li>
                        <li>或者面对面：TA 生成后亮出二维码，你这里点「扫一扫」</li>
                      </ol>
                    </div>
                  </div>
                )}

                {bindTab === "create" && (
                  <div className="bind-tab-panel" data-testid="bind-create">
                    {!invite ? (
                      <button
                        className="bind-create-cta"
                        onClick={() => void createInvite()}
                        disabled={busy || allModesOccupied}
                        data-testid="bind-create-cta"
                      >
                        <div className="bind-create-orb" aria-hidden="true">
                          <Icon name={selectedDef.icon} size={24} />
                        </div>
                        <div className="bind-create-text">
                          <b>{busy ? "正在生成…" : `生成${selectedDef.shortLabel}邀请码`}</b>
                          <small>生成后可以复制给 TA，或亮二维码让 TA 扫</small>
                        </div>
                        <Icon name="chevronRight" size={16} aria-hidden="true" />
                      </button>
                    ) : (
                      <div className="invite-ceremony" data-testid="invite-ceremony">
                        <div className="invite-ceremony-label">
                          这是你的邀请码
                        </div>
                        <div className="invite-ceremony-code">{invite.code}</div>

                        <InviteQRCode
                          code={invite.code}
                          accent={selectedDef.accent}
                          displayText={invite.code}
                        />

                        <div className="invite-ceremony-actions">
                          <button
                            className="primary-btn full"
                            onClick={() => void copyInvite(invite.code)}
                          >
                            <Icon name="copy" size={15} />
                            复制邀请码
                          </button>
                          <button
                            className="ghost-btn small"
                            onClick={() => {
                              setInvite(null);
                              createInvite();
                            }}
                            disabled={busy}
                          >
                            <Icon name="refresh" size={14} />
                            换一个
                          </button>
                        </div>

                        <div className="bind-help-card">
                          <div className="bind-help-title">
                            <Icon name="spark" size={13} />
                            <span>对方怎么绑定？</span>
                          </div>
                          <div className="bind-help-tabs">
                            <button className="bind-help-tab active">💬 远程发送</button>
                            <button className="bind-help-tab">📷 面对面扫码</button>
                          </div>
                          <p className="bind-help-body">
                            把邀请码或二维码发给 TA → TA 在自己的泡泡里选「{selectedDef.shortLabel}」→ 点「输入邀请码」填进去，就绑上了。24 小时内有效。
                          </p>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </section>

              {error && <div className="form-error">{error}</div>}

              <ScanCodeModal
                open={scanOpen}
                onResult={handleScanResult}
                onClose={() => setScanOpen(false)}
              />

              {existingRelationships}

              {/* 关系承接（契约 §5.3）：未绑定视图在「先说明白」之后。
                  只有档案时显示档案卡 + 正常模式说明；无档案时组件返回 null。 */}
              <RelationshipHandoverCard
                peer={conversation?.peer ?? null}
                archives={archives}
                onBind={onBind}
                onArchivesChanged={refreshArchives}
                onNotice={onNotice}
              />


            </>
          )}
        </div>
      )}

      <CustomRelationshipModal
        open={customModalOpen}
        onClose={() => {
          setCustomModalOpen(false);
          setEditingCustom(null);
        }}
        editing={editingCustom}
        customModes={customModes}
        onCreate={createCustomMode}
        onUpdate={updateCustomMode}
        onDelete={deleteCustomMode}
        onNotice={onNotice}
      />
    </aside>
  );
}
