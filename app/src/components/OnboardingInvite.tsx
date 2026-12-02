import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { bindRelationshipWithReward, createInvite, updateRelationship } from "../api.ts";
import type { CoupleBindReward } from "../../../shared/relationships.ts";
import {
  INVITE_CODE_LENGTH,
  sanitizeCodeInput,
} from "../../../shared/inviteCode.ts";
import { useDevice } from "../hooks/useDevice";
import { revealEditingField } from "../device.ts";
import { COUPLE_CERTIFICATE_COPY } from "../../../shared/coupleCertificate.ts";
import type { InviteCode, RelationshipState, User } from "../types.ts";
import { Avatar } from "./Avatar";
import { Icon } from "./Icon";
import { InviteCodeField } from "./InviteCodeField";

/** 首屏展示用的奖励金额；真正到账数字以服务端 reward.coins 为准。 */
const REWARD_COINS = 15;

/** 首屏结束的两种结果：跳过（进入正常模式）或绑定成功。 */
export type OnboardingFinish = {
  skipped: boolean;
  relationship?: RelationshipState;
  reward?: CoupleBindReward;
};

type Props = {
  me: User;
  /** 从消息页邀请卡再次打开时传 true：右上角显示「关闭」，点击直接 onDismiss。 */
  revisiting?: boolean;
  /** 跳过 / 关闭：由 App 负责标记已看 + 关闭。 */
  onDismiss: () => void;
  /** 绑定成功：由 App 负责标记已看、刷新 bootstrap、关闭。 */
  onFinish: (result: OnboardingFinish) => void;
  /**
   * 打开「情侣证书」弹层。绑定成功那一刻证书就生成了，这里只是入口；
   * 弹层由 App 渲染（z-index 高于首屏，关闭后仍停在本成功页）。
   */
  onOpenCertificate?: (relationship: RelationshipState) => void;
  /**
   * 证书弹层是否开着。开着时首屏让出 Esc / Tab 键盘处理：
   * 否则按 Esc 会同时触发「关闭证书」和首屏 `handleFinish`（直接结束成功页）。
   */
  certificateOpen?: boolean;
  onNotice?: (text: string) => void;
};

type Step = "invite" | "wait" | "enter" | "success";

/** 「输入邀请码」页的返回目标：从首屏或等待页进来，返回时回到原处。 */
type EnterBack = "invite" | "wait";

/** 复制文本：优先 Clipboard API，失败时回落到 textarea + execCommand。 */
async function copyText(value: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value);
      return true;
    }
  } catch {
    // 非安全上下文 / 权限被拒：继续走 textarea 回落。
  }
  try {
    const textarea = document.createElement("textarea");
    textarea.value = value;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.top = "-1000px";
    textarea.style.left = "0";
    textarea.style.opacity = "0";
    document.body.appendChild(textarea);
    textarea.select();
    textarea.setSelectionRange(0, value.length);
    const ok = document.execCommand("copy");
    textarea.remove();
    return ok;
  } catch {
    return false;
  }
}

function errorText(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}


/** 邀请语：保持产品文案一致，不出现「邀请好友 / 分享得奖励」。 */
function buildInviteMessage(code: string): string {
  return [
    "我在 Paopao 里给你留了一个位置——只属于你们两个人的空间。",
    `邀请码：${code}（24 小时内有效）`,
    "注册 Paopao后输入邀请码，就能和我绑定。绑定成功我们各得 15 泡泡币 + 限定情侣主题。",
  ].join("\n");
}

export function OnboardingInvite({
  me,
  revisiting = false,
  onDismiss,
  onFinish,
  onOpenCertificate,
  certificateOpen = false,
  onNotice,
}: Props) {
  const [step, setStep] = useState<Step>("invite");
  const [invite, setInvite] = useState<InviteCode | null>(null);
  const [enterBack, setEnterBack] = useState<EnterBack>("invite");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState<null | "creating" | "binding">(null);
  const [error, setError] = useState<string | null>(null);
  const [bindResult, setBindResult] = useState<{
    relationship: RelationshipState;
    reward?: CoupleBindReward;
  } | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const panelRef = useRef<HTMLDivElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const codeInputRef = useRef<HTMLInputElement | null>(null);
  const toastTimer = useRef<number | null>(null);
  const revealTimers = useRef<number[]>([]);
  const device = useDevice();

  const notify = useCallback(
    (text: string) => {
      if (onNotice) {
        onNotice(text);
        return;
      }
      // 没有全局 toast 时用组件内浮层兜底，保证复制结果一定可见。
      setToast(text);
      if (toastTimer.current !== null) window.clearTimeout(toastTimer.current);
      toastTimer.current = window.setTimeout(() => setToast(null), 2400);
    },
    [onNotice],
  );

  useEffect(() => {
    return () => {
      if (toastTimer.current !== null) window.clearTimeout(toastTimer.current);
    };
  }, []);

  // 全屏首屏：锁住页面滚动，聚焦面板；Esc 关闭（绑定 / 生成请求进行中除外）。
  useEffect(() => {
    panelRef.current?.focus();
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, []);

  // 进入「输入邀请码」时把焦点放到输入框，键盘 / 屏幕阅读器都能直接开始输入。
  // 切换步骤时把内容区滚回顶部，避免上一屏滚到一半的位置带到下一屏。
  useEffect(() => {
    if (bodyRef.current) bodyRef.current.scrollTop = 0;
    if (step === "enter") codeInputRef.current?.focus();
  }, [step]);

  /**
   * 手机键盘态：iOS 不会替 fixed 全屏首屏滚动内容，邀请码输入框在键盘弹出后
   * 可能被盖住（看得见但长按不到，粘贴等于没地方落）。这里分几步把输入框滚到
   * 键盘上方；键盘动画分步改可视高度，所以 0/120/320/620ms 各滚一次。
   * clearance=76 给 iOS 原生的 ↑ ↓ ✓ 表单辅助浮条留位置。
   */
  const scheduleRevealCodeInput = useCallback((clearance = 12) => {
    for (const timer of revealTimers.current) window.clearTimeout(timer);
    revealTimers.current = [0, 120, 320, 620].map((delay) =>
      window.setTimeout(
        () => revealEditingField(codeInputRef.current, clearance),
        delay,
      ),
    );
  }, []);

  useEffect(() => {
    return () => {
      for (const timer of revealTimers.current) window.clearTimeout(timer);
    };
  }, []);

  useEffect(() => {
    if (!device.keyboardOpen || step !== "enter") return;
    if (document.activeElement !== codeInputRef.current) return;
    scheduleRevealCodeInput(76);
  }, [device.keyboardOpen, step, scheduleRevealCodeInput]);

  const goEnter = useCallback(
    (from: EnterBack) => {
      if (busy !== null) return;
      setEnterBack(from);
      setError(null);
      setStep("enter");
    },
    [busy],
  );

  const handleBack = useCallback(() => {
    if (busy !== null) return;
    setError(null);
    setStep(enterBack);
  }, [busy, enterBack]);

  const handleCreateInvite = async () => {
    if (busy !== null) return;
    setError(null);
    setBusy("creating");
    try {
      const created = await createInvite("couple");
      setInvite(created);
      setStep("wait");
    } catch (error_) {
      setError(errorText(error_, "邀请码生成失败，请稍后再试"));
    } finally {
      setBusy(null);
    }
  };

  const handleCopyInviteMessage = async () => {
    if (!invite) return;
    const ok = await copyText(buildInviteMessage(invite.code));
    notify(ok ? "邀请语已复制，去发给 TA 吧" : "复制失败，请长按邀请码手动复制");
  };

  const handleCopyCode = async () => {
    if (!invite) return;
    const ok = await copyText(invite.code);
    notify(ok ? "邀请码已复制" : "复制失败，请长按邀请码手动复制");
  };

  const handleBind = async () => {
    if (busy !== null) return;
    const clean = sanitizeCodeInput(code);
    if (clean.length < INVITE_CODE_LENGTH) {
      setError("请输入 6 位邀请码");
      return;
    }
    setError(null);
    setBusy("binding");
    try {
      const result = await bindRelationshipWithReward(clean);
      // 限定情侣主题是绑定奖励的一部分：best-effort 应用，失败不阻塞成功页。
      if (result.reward?.themeId) {
        try {
          await updateRelationship("couple", { theme: result.reward.themeId });
        } catch {
          // 主题应用失败不影响绑定结果，成功页照常展示。
        }
      }
      setBindResult({
        relationship: result.relationship,
        reward: result.reward,
      });
      setStep("success");
    } catch (error_) {
      setError(errorText(error_, "绑定失败，请检查邀请码后重试"));
    } finally {
      setBusy(null);
    }
  };

  const handleFinish = useCallback(() => {
    if (!bindResult) {
      onDismiss();
      return;
    }
    onFinish({
      skipped: false,
      relationship: bindResult.relationship,
      reward: bindResult.reward,
    });
  }, [bindResult, onDismiss, onFinish]);

  // Esc 关闭（请求进行中除外）；成功页按 Esc 视为「完成」，把绑定结果交给 App。
  // Tab 在首屏内部循环，避免焦点落到遮罩后面的主界面。
  // 证书弹层开着时首屏完全不处理键盘：Esc 只关弹层（回成功页），Tab 交给弹层自己循环。
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (certificateOpen) return;
      // 兜底：证书弹层刚打开的那一帧 prop 可能还没传到本 effect 的闭包里，
      // 直接看 DOM（弹层在 App 根部渲染），避免 Esc 同时结束成功页。
      if (document.querySelector('[data-testid="couple-certificate-modal"]')) return;
      if (event.key === "Escape") {
        if (busy !== null) return;
        event.preventDefault();
        if (step === "success") handleFinish();
        else onDismiss();
        return;
      }
      if (event.key !== "Tab") return;
      const panel = panelRef.current;
      if (!panel) return;
      const focusables = Array.from(
        panel.querySelectorAll<HTMLElement>(
          "button:not([disabled]), input:not([disabled])",
        ),
      );
      if (focusables.length === 0) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = document.activeElement;
      const inside = active instanceof Node && panel.contains(active);
      if (event.shiftKey) {
        if (!inside || active === first || active === panel) {
          event.preventDefault();
          last.focus();
        }
      } else if (!inside || active === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [busy, certificateOpen, handleFinish, onDismiss, step]);

  const relationship = bindResult?.relationship;
  const partner = relationship?.partner;
  const coins = bindResult?.reward?.coins ?? REWARD_COINS;
  const themeLabel = bindResult?.reward?.themeLabel;
  const boundDays =
    relationship?.days && relationship.days > 0 ? relationship.days : 1;

  let topbar: ReactNode;
  if (step === "invite" || step === "success") {
    topbar = (
      <>
        <span className="brand-lockup onboarding-brand" aria-hidden="true">
          <span className="brand-mark">
            <i />
            <i />
          </span>
          <span className="onboarding-brand-name">Paopao</span>
        </span>
        {step === "invite" ? (
          revisiting ? (
            <button
              type="button"
              className="onboarding-top-link is-quiet"
              onClick={onDismiss}
              disabled={busy !== null}
            >
              关闭
            </button>
          ) : (
            <button
              type="button"
              className="onboarding-top-link"
              onClick={() => goEnter("invite")}
              disabled={busy !== null}
            >
              我已有邀请码
            </button>
          )
        ) : (
          <button
            type="button"
            className="onboarding-top-link"
            onClick={handleFinish}
          >
            完成
          </button>
        )}
      </>
    );
  } else {
    topbar = (
      <>
        <button
          type="button"
          className="onboarding-back"
          aria-label={step === "enter" ? "返回上一步" : "返回邀请"}
          onClick={
            step === "enter"
              ? handleBack
              : () => {
                  if (busy !== null) return;
                  setError(null);
                  setStep("invite");
                }
          }
          disabled={busy !== null}
        >
          <Icon name="chevronLeft" size={20} />
        </button>
        <button
          type="button"
          className="onboarding-top-link is-quiet"
          onClick={onDismiss}
          disabled={busy !== null}
        >
          关闭
        </button>
      </>
    );
  }

  return (
    <div
      className="onboarding"
      role="dialog"
      aria-modal="true"
      aria-labelledby="onboarding-title"
      data-step={step}
    >
      <div
        className="onboarding-panel"
        ref={panelRef}
        tabIndex={-1}
        aria-describedby="onboarding-desc"
      >
        <header className="onboarding-topbar">{topbar}</header>

        <div className="onboarding-body" ref={bodyRef}>
          <div className="onboarding-screen" key={step}>
            {step === "invite" ? (
              <>
                <div className="onboarding-pair onboarding-pair-invite">
                  <span className="onboarding-face" aria-hidden="true">
                    <Avatar user={me} size={76} showMood={false} />
                  </span>
                  <span
                    className="onboarding-face onboarding-face-ghost"
                    aria-hidden="true"
                  >
                    <Icon name="user" size={26} />
                  </span>
                  <span className="onboarding-heart" aria-hidden="true">
                    <Icon name="heartFilled" size={14} />
                  </span>
                </div>

                <p className="onboarding-eyebrow">ONLY FOR TWO</p>
                <h2
                  className="onboarding-title is-center"
                  id="onboarding-title"
                >
                  只属于你们
                  <br />
                  两个人的空间
                </h2>
                <p className="onboarding-sub is-center" id="onboarding-desc">
                  邀请你的另一半，开启 Paopao 的情侣模式。绑定后，情侣空间、纪念日和专属主题，都只属于你们。
                </p>

                <section
                  className="onboarding-card onboarding-reward-card"
                  aria-label="绑定奖励"
                >
                  <div className="onboarding-card-head">
                    <span className="onboarding-tile onboarding-tile-rose">
                      <Icon name="heart" size={17} />
                    </span>
                    <div className="onboarding-card-heading">
                      <b>绑定即奖励</b>
                    </div>
                    <span className="onboarding-card-side">双方各得</span>
                  </div>
                  <div className="onboarding-rows">
                    <div className="onboarding-row">
                      <span className="onboarding-tile onboarding-tile-blue">
                        <span className="onboarding-tile-emoji" aria-hidden="true">
                          🫧
                        </span>
                      </span>
                      <div className="onboarding-row-text">
                        <b>{REWARD_COINS} 泡泡币</b>
                        <small>你们各得</small>
                      </div>
                      <span className="onboarding-row-side">
                        +{REWARD_COINS}
                      </span>
                    </div>
                    <div className="onboarding-row">
                      <span className="onboarding-tile onboarding-tile-rose">
                        <Icon name="spark" size={16} />
                      </span>
                      <div className="onboarding-row-text">
                        <b>限定情侣主题</b>
                        <small>绑定后解锁</small>
                      </div>
                      <span className="onboarding-row-side is-muted">限定</span>
                    </div>
                  </div>
                  <p className="onboarding-card-note">
                    <Icon name="lock" size={11} />
                    <span>
                      <b>绑定成功那一刻到账</b> · 注册不发放
                    </span>
                  </p>
                </section>

                <div className="onboarding-spacer" />

                <div className="onboarding-actions">
                  {error && (
                    <p className="onboarding-error" role="alert">
                      {error}
                    </p>
                  )}
                  <button
                    type="button"
                    className="onboarding-btn onboarding-btn-primary"
                    onClick={() => void handleCreateInvite()}
                    disabled={busy !== null}
                  >
                    {busy === "creating" ? (
                      "正在生成邀请码…"
                    ) : (
                      <>
                        邀请另一半
                        <Icon name="chevronRight" size={15} />
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    className="onboarding-btn onboarding-btn-secondary"
                    onClick={onDismiss}
                    disabled={busy !== null}
                  >
                    先进入正常模式
                  </button>
                  <p className="onboarding-skip-hint">
                    正常模式不需要绑定 · 随时可在「关系空间」再邀请
                  </p>
                </div>

                <p className="onboarding-footnote">
                  <Icon name="lock" size={11} />
                  邀请码 24 小时内有效 · 只有你们两个人能绑定
                </p>
              </>
            ) : null}

            {step === "wait" ? (
              <>
                <span className="onboarding-status">
                  <i aria-hidden="true" />
                  等待另一半绑定
                </span>

                <div className="onboarding-pair onboarding-pair-small">
                  <span className="onboarding-face" aria-hidden="true">
                    <Avatar user={me} size={52} showMood={false} />
                  </span>
                  <span
                    className="onboarding-face onboarding-face-ghost"
                    aria-hidden="true"
                  >
                    <Icon name="user" size={18} />
                  </span>
                  <span className="onboarding-heart" aria-hidden="true">
                    <Icon name="heartFilled" size={11} />
                  </span>
                </div>

                <h2
                  className="onboarding-title is-center"
                  id="onboarding-title"
                >
                  把邀请发给另一半
                </h2>
                <p
                  className="onboarding-sub is-center"
                  id="onboarding-desc"
                >
                  对方注册后输入邀请码，就能和你完成绑定。
                </p>

                <section
                  className="onboarding-code-card"
                  aria-label="你的情侣邀请码"
                >
                  <div className="onboarding-code-head">
                    <span>你的情侣邀请码</span>
                    <small>24 小时内有效</small>
                  </div>
                  {invite && (
                    <div
                      className="onboarding-code-value"
                      onClick={() => void handleCopyCode()}
                      title="点一下复制邀请码"
                      data-testid="onboarding-invite-code-value"
                    >
                      {Array.from(invite.code).map((char, index) =>
                        index >= INVITE_CODE_LENGTH - 2 ? (
                          <em key={`code-${index}`}>{char}</em>
                        ) : (
                          <span key={`code-${index}`}>{char}</span>
                        ),
                      )}
                    </div>
                  )}
                  <p className="onboarding-code-hint">
                    点一下邀请码可复制 · 发给另一半，TA 在 Paopao 里输入即可
                  </p>
                  <button
                    type="button"
                    className="onboarding-btn onboarding-btn-primary is-compact"
                    onClick={() => void handleCopyInviteMessage()}
                    disabled={!invite}
                  >
                    <Icon name="copy" size={14} />
                    复制邀请语，发给 TA
                  </button>
                  <div className="onboarding-btn-row">
                    <button
                      type="button"
                      className="onboarding-btn onboarding-btn-quiet"
                      onClick={() => void handleCopyCode()}
                      disabled={!invite}
                    >
                      复制邀请码
                    </button>
                  </div>
                </section>

                <section
                  className="onboarding-steps-card"
                  aria-label="绑定步骤"
                >
                  <p className="onboarding-steps-title">接下来</p>
                  <ol className="onboarding-steps">
                    <li className="onboarding-step">
                      <span className="onboarding-step-index">1</span>
                      <div>
                        <b>把邀请发给另一半</b>
                        <small>微信、短信都可以，邀请语只讲你们的空间</small>
                      </div>
                    </li>
                    <li className="onboarding-step">
                      <span className="onboarding-step-index">2</span>
                      <div>
                        <b>对方注册并输入邀请码</b>
                        <small>邀请码决定绑定的是情侣模式</small>
                      </div>
                    </li>
                    <li className="onboarding-step is-reward">
                      <span className="onboarding-step-index">
                        <Icon name="check" size={11} />
                      </span>
                      <div>
                        <b>绑定成功，双方各得奖励</b>
                        <small>15 泡泡币 + 限定情侣主题，同时到账</small>
                      </div>
                    </li>
                  </ol>
                </section>

                <div className="onboarding-spacer" />

                <button
                  type="button"
                  className="onboarding-link"
                  onClick={() => goEnter("wait")}
                >
                  我已有对方的邀请码
                </button>
                <p className="onboarding-footnote">
                  奖励在绑定成功后自动发放，注册不发放
                </p>
              </>
            ) : null}

            {step === "enter" ? (
              <>
                <p className="onboarding-eyebrow">ONE LAST STEP</p>
                <h2
                  className="onboarding-title is-center"
                  id="onboarding-title"
                >
                  输入对方的邀请码
                </h2>
                <p
                  className="onboarding-sub is-center"
                  id="onboarding-desc"
                >
                  对方生成情侣邀请码后，把 6 位码发给你；输入后即可完成绑定。
                </p>

                <section className="onboarding-enter-card">
                  <InviteCodeField
                    id="onboarding-invite-code"
                    inputRef={codeInputRef}
                    className="onboarding-code-input"
                    label="邀请码"
                    value={code}
                    onChange={(next) => {
                      setCode(next);
                      if (error) setError(null);
                    }}
                    onSubmit={() => void handleBind()}
                    onFocus={() => scheduleRevealCodeInput(12)}
                    placeholder="6 位邀请码"
                    ariaLabel="对方的邀请码"
                    disabled={busy === "binding"}
                    helper="从 TA 的邀请消息里整段粘贴也可以，会自动认出 6 位码"
                  />
                  {error && (
                    <p className="onboarding-error" role="alert">
                      {error}
                    </p>
                  )}
                  <button
                    type="button"
                    className="onboarding-btn onboarding-btn-primary"
                    onClick={() => void handleBind()}
                    disabled={busy !== null || code.length < INVITE_CODE_LENGTH}
                  >
                    {busy === "binding" ? "正在绑定…" : "绑定"}
                  </button>
                </section>

                {/* 手机上首屏中间原来是一大块空白：补一张「邀请码从哪来」的说明，
                    既是排版上的呼吸，也回答「为什么我粘的码不对」。 */}
                <div className="onboarding-enter-help">
                  <b>没有邀请码？</b>
                  <span>
                    让 TA 打开「关系空间」→ 选情侣模式 → 点「生成情侣邀请码」，
                    再把整段邀请语发给你。
                  </span>
                </div>

                <div className="onboarding-spacer" />

                <button
                  type="button"
                  className="onboarding-link"
                  onClick={handleBack}
                  disabled={busy === "binding"}
                >
                  返回上一步
                </button>
                <p className="onboarding-footnote">
                  <Icon name="lock" size={11} />
                  绑定需要双方确认 · 只有你们两个人能绑定
                </p>
              </>
            ) : null}

            {step === "success" && relationship ? (
              <>
                <div className="onboarding-pair onboarding-pair-success">
                  <span className="onboarding-face" aria-hidden="true">
                    <Avatar user={me} size={80} showMood={false} />
                  </span>
                  {partner ? (
                    <span className="onboarding-face" aria-hidden="true">
                      <Avatar user={partner} size={80} showMood={false} />
                    </span>
                  ) : (
                    <span
                      className="onboarding-face onboarding-face-ghost"
                      aria-hidden="true"
                    >
                      <Icon name="user" size={28} />
                    </span>
                  )}
                  <span className="onboarding-heart" aria-hidden="true">
                    <Icon name="heartFilled" size={14} />
                  </span>
                </div>

                <p className="onboarding-eyebrow">YOU&apos;RE BOUND</p>
                <h2
                  className="onboarding-title is-center"
                  id="onboarding-title"
                >
                  你们绑定了
                </h2>
                <p
                  className="onboarding-sub is-center"
                  id="onboarding-desc"
                >
                  从今天起，这里只属于你们两个人的空间。
                </p>

                <div className="onboarding-names">
                  <b>{me.name}</b>
                  <span aria-hidden="true">♥</span>
                  <b>{partner?.name ?? "另一半"}</b>
                  <i>今天 · 第 {boundDays} 天</i>
                </div>

                {/* 只有本次真的新发奖励才展示到账卡：解绑 7 天后重绑 / 发放失败时
                    服务端不返回 reward，不要谎报「双方各得」。 */}
                {bindResult?.reward ? (
                  <section
                    className="onboarding-card onboarding-reward-card is-success"
                    aria-label="绑定奖励"
                  >
                    <div className="onboarding-card-head">
                      <span className="onboarding-tile onboarding-tile-rose">
                        <Icon name="spark" size={17} />
                      </span>
                      <div className="onboarding-card-heading">
                        <b>绑定奖励已到账</b>
                      </div>
                      <span className="onboarding-card-side">双方各得</span>
                    </div>
                    <div className="onboarding-rows">
                      <div className="onboarding-row">
                        <span className="onboarding-tile onboarding-tile-blue">
                          <span className="onboarding-tile-emoji" aria-hidden="true">
                            🫧
                          </span>
                        </span>
                        <div className="onboarding-row-text">
                          <b>{coins} 泡泡币</b>
                          <small>已发到你们各自的钱包</small>
                        </div>
                        <span className="onboarding-row-side is-rose">×2</span>
                      </div>
                      <div className="onboarding-row">
                        <span className="onboarding-tile onboarding-tile-rose">
                          <Icon name="spark" size={16} />
                        </span>
                        <div className="onboarding-row-text">
                          <b>限定情侣主题</b>
                          <small>
                            {themeLabel
                              ? `「${themeLabel}」已解锁并应用到这段关系`
                              : "已解锁并应用到这段关系"}
                          </small>
                        </div>
                        <span className="onboarding-check">
                          <Icon name="check" size={12} />
                        </span>
                      </div>
                    </div>
                  </section>
                ) : null}

                {/* 绑定成功即生成情侣证书：这里只是入口，保存 / 发给 TA 在证书弹层里。
                    不公开：只属于两个人的空间，不会出现在朋友圈 / 广场。 */}
                {(bindResult?.relationship.mode ?? "couple") === "couple" &&
                onOpenCertificate ? (
                  <section
                    className="onboarding-card onboarding-certificate-card"
                    data-testid="onboarding-certificate-card"
                  >
                    <div className="onboarding-card-head">
                      <span className="onboarding-tile onboarding-tile-rose">
                        <Icon name="bondHeart" size={17} />
                      </span>
                      <div className="onboarding-card-heading">
                        <b>{COUPLE_CERTIFICATE_COPY.onboardingTitle}</b>
                      </div>
                    </div>
                    <p className="onboarding-certificate-note">
                      {COUPLE_CERTIFICATE_COPY.onboardingHint}
                    </p>
                    <button
                      type="button"
                      className="onboarding-btn onboarding-btn-secondary"
                      data-testid="onboarding-certificate-entry"
                      onClick={() => onOpenCertificate(bindResult.relationship)}
                    >
                      <Icon name="bondHeart" size={14} />
                      {COUPLE_CERTIFICATE_COPY.onboardingAction}
                    </button>
                  </section>
                ) : null}

                <div className="onboarding-spacer" />

                <div className="onboarding-actions">
                  <button
                    type="button"
                    className="onboarding-btn onboarding-btn-primary"
                    onClick={handleFinish}
                  >
                    进入你们的空间
                    <Icon name="chevronRight" size={15} />
                  </button>
                </div>

                <p className="onboarding-footnote">
                  <Icon name="check" size={11} />
                  {bindResult?.reward
                    ? "奖励已同时发放给你们两个人"
                    : "你们已经是情侣关系了"}
                </p>
              </>
            ) : null}
          </div>
        </div>
      </div>

      {toast ? (
        <div className="onboarding-toast" role="status">
          <Icon name="check" size={12} />
          {toast}
        </div>
      ) : null}
    </div>
  );
}
