import { useEffect, useRef, useState, type FormEvent, type RefObject } from "react";
import { ACCOUNTS_STORAGE_KEY, SESSION_CHANGED, activateSavedAccount, listAccounts, takePendingLogin, type SavedAccount } from "../accounts.ts";
import { getSecurityQuestions, TOKEN_STORAGE_KEY } from "../api.ts";
import { avatarTint } from "../avatarTint.ts";
import type { SecurityQuestion } from "../types.ts";
import { AppearanceToggle } from "./AppearanceControl";
import { Icon } from "./Icon";
import { InstallShortcut } from "./InstallShortcut";
import { PaopaoLogo } from "./PaopaoLogo";

type Props = {
  onLogin: (phone: string, password: string) => Promise<void>;
  onCodeLogin: (phone: string, code: string) => Promise<void>;
  onRegister: (phone: string, password: string, name: string) => Promise<void>;
  onReset: (phone: string, code: string, password: string) => Promise<void>;
  onResetWithSecurity: (
    phone: string,
    answers: Array<{ id: string; answer: string }>,
    password: string,
  ) => Promise<void>;
  onResetWithRecovery: (
    phone: string,
    code: string,
    password: string,
  ) => Promise<void>;
  onClearError: () => void;
  busy: boolean;
  error: string | null;
};

type Mode = "login" | "register" | "reset";

const demoAccounts = [
  { phone: "13800000001", name: "林一", color: "#C2185B", label: "男方视角" },
  { phone: "13800000002", name: "苏晚", color: "#1F2A44", label: "女方视角" },
  { phone: "13800000003", name: "陈默", color: "#0F766E", label: "普通好友" },
  {
    phone: "13800000004",
    name: "Paopao 审核",
    color: "#6D28D9",
    label: "审核员视角",
    localOnly: true,
  },
];

/** 审核员演示卡只在本机显示，避免公网/局域网用户一键拿到审核权限。 */
const isLocalPage = ["127.0.0.1", "localhost", "::1"].includes(
  window.location.hostname,
);
const visibleDemoAccounts = demoAccounts.filter(
  (account) => !account.localOnly || isLocalPage,
);

/**
 * 演示账号卡片默认不再出现在登录页 —— 公网访客只看得到Paopao 的 logo。
 * 需要一键进入时只有两个内部入口（普通访客看不到）：
 *   1. 地址栏加 `?demo=1`：本机给自己 / 给朋友演示时用；
 *   2. Playwright 等自动化浏览器（`navigator.webdriver`）：回归脚本沿用旧入口，
 *      不用逐个改脚本里的点击。
 * 注意：演示账号本身并没有被删 —— 用「用验证码登录」输入 123456 仍然可以进入，
 * 只是登录页不再把 4 个账号直接摆出来。
 */
const showDemoCards = (() => {
  try {
    if (
      new URLSearchParams(window.location.search).get("demo") === "1"
    ) {
      return true;
    }
    return navigator.webdriver === true;
  } catch {
    return false;
  }
})();

const LAST_PHONE_KEY = "paopao_last_phone";

/** 手机浏览器上重新输手机号很烦；记住上次登录的号码，只需要补密码。 */
function readLastPhone(): string {
  try {
    return (localStorage.getItem(LAST_PHONE_KEY) ?? "").replace(/\D/g, "").slice(0, 11);
  } catch {
    return "";
  }
}

function rememberPhone(value: string): void {
  try {
    localStorage.setItem(LAST_PHONE_KEY, value);
  } catch {
    // localStorage 不可用时忽略，不影响登录。
  }
}

function passwordProblem(value: string): string | null {
  if (value.length < 6) return "密码至少 6 位";
  if (value.length > 32) return "密码最多 32 位";
  if (/\s/.test(value)) return "密码不能包含空格";
  return null;
}

/**
 * 恢复码是管理员发的一次性码：展示为 XXXXX-XXXXX，
 * 字符集去掉了 0/O/1/I/L 等容易看错的字符。
 */
const RECOVERY_CODE_PATTERN = /^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{10}$/;

function normalizeRecoveryCode(value: string): string {
  return value.replace(/[\s-]/g, "").toUpperCase();
}

function recoveryCodeProblem(value: string): string | null {
  return RECOVERY_CODE_PATTERN.test(normalizeRecoveryCode(value))
    ? null
    : "请输入管理员给你的 10 位恢复码";
}

/** 带「显示 / 隐藏」的密码输入框，注册、登录、找回密码共用同一套样式。 */
function PasswordField({
  label,
  name,
  value,
  onChange,
  placeholder,
  autoComplete,
  enterKeyHint = "go",
  visible,
  onToggleVisible,
  inputRef,
}: {
  label: string;
  name: string;
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  autoComplete: string;
  enterKeyHint?: "next" | "go";
  visible: boolean;
  onToggleVisible: () => void;
  /** 登录页从「最近登录」预填手机号后，需要把光标放到密码框。 */
  inputRef?: RefObject<HTMLInputElement | null>;
}) {
  return (
    <label className="field">
      <span>{label}</span>
      <div className="input-shell">
        <Icon name="lock" size={16} />
        <input
          ref={inputRef}
          name={name}
          value={value}
          onChange={(event) => onChange(event.target.value.slice(0, 32))}
          type={visible ? "text" : "password"}
          placeholder={placeholder}
          autoComplete={autoComplete}
          enterKeyHint={enterKeyHint}
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          maxLength={32}
        />
        <button type="button" className="code-hint" onClick={onToggleVisible}>
          {visible ? "隐藏" : "显示"}
        </button>
      </div>
    </label>
  );
}

/** 验证码输入框；演示环境点「获取验证码」直接填入固定验证码。 */
function CodeField({
  value,
  onChange,
  onFill,
}: {
  value: string;
  onChange: (value: string) => void;
  onFill: () => void;
}) {
  return (
    <label className="field">
      <span>验证码</span>
      <div className="input-shell">
        <Icon name="lock" size={16} />
        <input
          name="code"
          value={value}
          onChange={(event) => onChange(event.target.value.replace(/\D/g, "").slice(0, 6))}
          placeholder="6 位验证码"
          inputMode="numeric"
          autoComplete="one-time-code"
          enterKeyHint="go"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
        />
        <button type="button" className="code-hint" onClick={onFill}>
          获取验证码
        </button>
      </div>
    </label>
  );
}

export function AuthScreen({
  onLogin,
  onCodeLogin,
  onRegister,
  onReset,
  onResetWithSecurity,
  onResetWithRecovery,
  onClearError,
  busy,
  error,
}: Props) {
  const [mode, setMode] = useState<Mode>("login");
  const [loginMethod, setLoginMethod] = useState<"password" | "code">("password");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState(readLastPhone);
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [code, setCode] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  /** 找回密码的三种验证方式：默认为每个人自己的密保问题。 */
  const [resetMethod, setResetMethod] = useState<
    "security" | "recovery" | "code"
  >("security");
  /** 管理员发的一次性恢复码（恢复码通道专用）。 */
  const [recoveryCode, setRecoveryCode] = useState("");
  const [securityQuestions, setSecurityQuestions] = useState<SecurityQuestion[]>([]);
  const [securityAnswers, setSecurityAnswers] = useState<Record<string, string>>({});
  const [securityLookup, setSecurityLookup] = useState<
    "idle" | "loading" | "ready" | "missing"
  >("idle");
  /** 从「最近登录」预填账号后，光标要落到密码框上。 */
  const passwordRef = useRef<HTMLInputElement | null>(null);
  /** 本机登录过的账号；登录页最上方的一键进入列表。 */
  const [savedAccounts, setSavedAccounts] = useState<SavedAccount[]>(() =>
    listAccounts(),
  );
  /** 正在校验 token 的账号 id（行内显示「切换中…」）。 */
  const [switchingId, setSwitchingId] = useState<string | null>(null);
  /** 从应用里「添加账号 / 切换需密码账号 / 登录过期」带过来的提示。 */
  const [recentHint, setRecentHint] = useState<string | null>(null);

  /** 手机浏览器上预填账号后把光标放到密码框（等表单这一次渲染完成）。 */
  const focusPasswordSoon = () => {
    window.setTimeout(() => {
      const input = passwordRef.current;
      if (!input) return;
      input.focus();
      input.select();
    }, 60);
  };

  // 登录页只读本机账号列表：其它标签页登录 / 退出 / 移除账号后刷新。
  useEffect(() => {
    const refresh = () => setSavedAccounts(listAccounts());
    window.addEventListener(SESSION_CHANGED, refresh);
    const onStorage = (event: StorageEvent) => {
      if (
        !event.key ||
        event.key === ACCOUNTS_STORAGE_KEY ||
        event.key === TOKEN_STORAGE_KEY
      ) {
        refresh();
      }
    };
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(SESSION_CHANGED, refresh);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  // 从应用里点「添加账号 / 切到需密码的账号」过来时：预填手机号、切到密码登录、光标放密码框。
  useEffect(() => {
    const pending = takePendingLogin();
    if (!pending) return;
    setMode("login");
    setLoginMethod("password");
    if (pending.phone) {
      setPhone(pending.phone);
      rememberPhone(pending.phone);
    }
    setRecentHint(pending.hint);
    focusPasswordSoon();
    // 只在挂载时消费一次；takePendingLogin 消费后会清空。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const resetSecurityState = () => {
    setSecurityQuestions([]);
    setSecurityAnswers({});
    setSecurityLookup("idle");
  };

  const switchMode = (next: Mode) => {
    setMode(next);
    setLocalError(null);
    onClearError();
    setPassword("");
    setConfirmPassword("");
    setCode("");
    setRecoveryCode("");
    setShowPassword(false);
    setResetMethod("security");
    setRecentHint(null);
    resetSecurityState();
    // 演示账号 / 最近登录预填过手机号；如果一键进入失败（比如该账号已设密码），
    // 用户往往会切到注册页。演示号留在输入框里只会导致「这个手机号已经注册」。
    if (
      next === "register" &&
      demoAccounts.some((account) => account.phone === phone)
    ) {
      setPhone("");
    }
  };

  /** 点「需密码」的最近账号：手机号填好、切到密码登录、提示补一次密码。 */
  const prefillSavedAccount = (account: SavedAccount, hint: string) => {
    setMode("login");
    setLoginMethod("password");
    setPhone(account.phone);
    rememberPhone(account.phone);
    setPassword("");
    setShowPassword(false);
    setLocalError(null);
    onClearError();
    setRecentHint(hint);
    focusPasswordSoon();
  };

  /**
   * 点「最近登录」里的账号：
   * - 本机还保存着 token → 先校验（不碰当前活跃 token），有效就直接进入应用；
   * - 没有 token / 校验过期 → 回到密码登录并预填手机号、聚焦密码框。
   */
  const enterSavedAccount = async (account: SavedAccount) => {
    if (busy || switchingId) return;
    if (!account.token) {
      prefillSavedAccount(account, "这个账号需要输入密码登录");
      return;
    }
    setLocalError(null);
    onClearError();
    setRecentHint(null);
    setSwitchingId(account.id);
    try {
      const result = await activateSavedAccount(account.id);
      if (result === "ok") {
        // Root 收到 SESSION_CHANGED 后会换成聊天主界面，这里不用再收尾。
        return;
      }
      // 校验过程可能把本机 token 标成失效：刷新列表让状态标变成「需密码」。
      setSavedAccounts(listAccounts());
      if (result === "expired") {
        prefillSavedAccount(account, "登录状态已过期，请输入密码重新登录");
      } else if (result === "needs-login") {
        prefillSavedAccount(account, "这个账号需要输入密码登录");
      } else {
        setLocalError("这个账号已经不在本机了，请重新输入手机号");
      }
    } catch (error) {
      setLocalError(
        error instanceof Error ? error.message : "切换失败，请重试",
      );
    } finally {
      setSwitchingId(null);
    }
  };

  /** 按手机号取回密保问题；没有设置时给出下一步建议，不直接报错。 */  const lookupSecurity = async () => {
    const cleanPhone = phone.trim();
    if (!/^1[3-9]\d{9}$/.test(cleanPhone)) {
      setLocalError("请先输入正确的 11 位手机号");
      return;
    }
    setLocalError(null);
    setSecurityLookup("loading");
    try {
      const data = await getSecurityQuestions(cleanPhone);
      if (data.questions.length === 0) {
        setSecurityQuestions([]);
        setSecurityAnswers({});
        setSecurityLookup("missing");
        return;
      }
      setSecurityQuestions(data.questions);
      setSecurityAnswers(
        Object.fromEntries(data.questions.map((question) => [question.id, ""])),
      );
      setSecurityLookup("ready");
      rememberPhone(cleanPhone);
    } catch (lookupError) {
      setSecurityLookup("idle");
      setLocalError(
        lookupError instanceof Error ? lookupError.message : "查询密保问题失败",
      );
    }
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setLocalError(null);
    const cleanPhone = phone.trim();
    if (!cleanPhone) {
      setLocalError(
        mode === "register"
          ? "请填写 11 位手机号（还没有账号？上方点「注册新账号」即可）"
          : "请输入手机号；还没有账号请点上方「注册新账号」",
      );
      return;
    }
    if (!/^1[3-9]\d{9}$/.test(cleanPhone)) {
      setLocalError("请输入正确的 11 位手机号（1 开头，共 11 位）");
      return;
    }
    rememberPhone(cleanPhone);
    if (mode === "reset") {
      if (resetMethod === "security") {
        if (securityLookup !== "ready") {
          setLocalError("请先点「获取我的密保问题」");
          return;
        }
        if (
          securityQuestions.some(
            (question) => !(securityAnswers[question.id] ?? "").trim(),
          )
        ) {
          setLocalError("请把每一道密保问题都答完");
          return;
        }
        const securityProblem = passwordProblem(password);
        if (securityProblem) {
          setLocalError(securityProblem);
          return;
        }
        if (password !== confirmPassword) {
          setLocalError("两次输入的密码不一致");
          return;
        }
        void onResetWithSecurity(
          cleanPhone,
          securityQuestions.map((question) => ({
            id: question.id,
            answer: (securityAnswers[question.id] ?? "").trim(),
          })),
          password,
        );
        return;
      }
      if (resetMethod === "recovery") {
        // 先在本地校验恢复码格式（去掉空格和连字符后正好 10 位），格式不对不发请求。
        const recoveryProblem = recoveryCodeProblem(recoveryCode);
        if (recoveryProblem) {
          setLocalError(recoveryProblem);
          return;
        }
        const recoveryPasswordProblem = passwordProblem(password);
        if (recoveryPasswordProblem) {
          setLocalError(recoveryPasswordProblem);
          return;
        }
        if (password !== confirmPassword) {
          setLocalError("两次输入的密码不一致");
          return;
        }
        void onResetWithRecovery(
          cleanPhone,
          normalizeRecoveryCode(recoveryCode),
          password,
        );
        return;
      }
      if (!/^\d{6}$/.test(code.trim())) {
        setLocalError("请输入 6 位验证码");
        return;
      }
      const problem = passwordProblem(password);
      if (problem) {
        setLocalError(problem);
        return;
      }
      if (password !== confirmPassword) {
        setLocalError("两次输入的密码不一致");
        return;
      }
      void onReset(cleanPhone, code.trim(), password);
      return;
    }
    if (mode === "register") {
      if (name.trim().length < 1 || name.trim().length > 20) {
        setLocalError("昵称需要 1-20 个字");
        return;
      }
      const problem = passwordProblem(password);
      if (problem) {
        setLocalError(problem);
        return;
      }
      if (password !== confirmPassword) {
        setLocalError("两次输入的密码不一致");
        return;
      }
      void onRegister(cleanPhone, password, name.trim());
      return;
    }
    if (loginMethod === "code") {
      if (!code.trim()) {
        setLocalError("请输入验证码");
        return;
      }
      void onCodeLogin(cleanPhone, code.trim());
      return;
    }
    const problem = passwordProblem(password);
    if (problem) {
      setLocalError(problem);
      return;
    }
    void onLogin(cleanPhone, password);
  };

  return (
    <div className="auth-shell">
      <AppearanceToggle className="auth-appearance" />
      <section className="auth-brand">
        <div className="brand-lockup">
          <PaopaoLogo size={26} className="brand-lockup-logo" />
          <span className="brand-name">Paopao</span>
          <span className="brand-en">PAOPAO</span>
        </div>

        <div className="auth-copy">
          <span className="eyebrow light">A QUIETER WAY TO BE CLOSE</span>
          <h1>
            把已读，
            <br />
            变成默契。
          </h1>
          <p>
            正常模式，轻松聊天，不制造压力；
            <br />
            情侣模式，只属于你们两个人的空间。
          </p>
        </div>

        <ul className="auth-points">
          <li>
            <span className="point-icon">
              <Icon name="checks" size={17} />
            </span>
            已读回执只对彼此可见，双方都能随时关闭
          </li>
          <li>
            <span className="point-icon">
              <Icon name="heart" size={17} />
            </span>
            绑定之后，才有情侣空间、纪念日和专属主题
          </li>
          <li>
            <span className="point-icon">
              <Icon name="shield" size={17} />
            </span>
            正常模式不显示已读，熟人聊天更自在
          </li>
        </ul>

        <div className="auth-quote">
          <span>“</span>
          不是每一条消息都要立刻回复，
          <br />
          但我想知道，你看见了。
        </div>

        <div className="auth-footnote">
          个人开发者演示版 · 数据保存在本地 ·{" "}
          <a
            href="https://github.com/jakewjy/paopao"
            target="_blank"
            rel="noopener noreferrer"
            style={{ color: "inherit", textDecoration: "underline dotted" }}
          >
            GitHub 开源源码 ↗
          </a>
        </div>
      </section>

      <section className="auth-panel">
        <div className="auth-card">
          {/* 登录页品牌头图：Paopao 的 logo（原来这里是「演示账号 · 一键进入」）。
              公网访客只看得到这张头图，登录页不再把演示账号摆出来。 */}
          {mode !== "reset" && (
            <div className="auth-brandmark">
              <PaopaoLogo size={62} className="auth-brandmark-logo" />
              <span className="auth-brandmark-name">Paopao</span>
              <span className="auth-brandmark-en">PAOPAO</span>
              <span className="auth-brandmark-tag">一颗会陪你的泡泡。</span>
            </div>
          )}
          {/*
            最近登录：本机登录过的账号排在最上面，点一下就能切过去。
            样式完全复用下面的演示账号（.demo-*），登录页首屏关键 CSS 不用改，
            弱网首屏不会出现「先裸奔再变样式」的闪烁。
          */}
          {mode === "login" && savedAccounts.length > 0 && (
            <section
              className="recent-accounts"
              data-testid="recent-accounts"
              aria-label="最近登录的账号"
              style={{ marginBottom: 18 }}
            >
              <div className="demo-title">
                <span>最近登录</span>
                <i />
              </div>
              {recentHint && (
                <div className="auth-note" data-testid="recent-hint">
                  <Icon name="shield" size={14} />
                  <span>{recentHint}</span>
                </div>
              )}
              <div className="demo-list">
                {savedAccounts.map((account) => {
                  const ready = Boolean(account.token);
                  const switching = switchingId === account.id;
                  return (
                    <button
                      key={account.id}
                      type="button"
                      className="demo-account"
                      data-testid="recent-account"
                      data-account-id={account.id}
                      data-state={ready ? "ready" : "needs-login"}
                      disabled={busy || switchingId !== null}
                      onClick={() => void enterSavedAccount(account)}
                    >
                      <span
                        className="demo-avatar"
                        data-tint={avatarTint(account.avatarColor)}
                        aria-hidden="true"
                        style={
                          account.avatarUrl
                            ? {
                                backgroundImage: `url("${account.avatarUrl}")`,
                                backgroundSize: "cover",
                                backgroundPosition: "center",
                                color: "transparent",
                              }
                            : undefined
                        }
                      >
                        {account.name.slice(0, 1)}
                      </span>
                      <span className="demo-meta">
                        <b>{account.name}</b>
                        <small>{account.phone}</small>
                      </span>
                      <span className="demo-label">
                        {switching ? "切换中…" : ready ? "一键进入" : "需密码"}
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>
          )}
          {mode === "reset" ? (
            <button
              type="button"
              className="auth-back"
              onClick={() => switchMode("login")}
            >
              <Icon name="back" size={15} />
              返回登录
            </button>
          ) : (
            <div className="auth-tabs">
              <button
                type="button"
                className={mode === "login" ? "active" : ""}
                onClick={() => switchMode("login")}
              >
                登录
              </button>
              <button
                type="button"
                className={mode === "register" ? "active" : ""}
                onClick={() => switchMode("register")}
              >
                注册新账号
              </button>
            </div>
          )}
          <span className="eyebrow">
            {mode === "login"
              ? "WELCOME BACK"
              : mode === "register"
                ? "CREATE YOUR ACCOUNT"
                : "RESET YOUR PASSWORD"}
          </span>
          <h2>
            {mode === "login"
              ? "回到你们的聊天"
              : mode === "register"
                ? "设置你的登录密码"
                : "重新设置登录密码"}
          </h2>
          <p className="auth-sub">
            {mode === "reset" ? (
              resetMethod === "security" ? (
                <>
                  用手机号和密保问题确认身份，再设置一个新密码；问题由你设置，服务端只保存答案哈希。
                </>
              ) : resetMethod === "recovery" ? (
                <>
                  恢复码由站点管理员生成，用来换一个新密码；重置成功后直接进入应用。
                </>
              ) : (
                <>
                  演示验证码固定为 <b>123456</b>，这条通道只对服务器本机开放。
                </>
              )
            ) : mode === "register" ? (
              <>手机号就是账号，密码由你自己设置（至少 6 位）。</>
            ) : loginMethod === "code" ? (
              <>
                演示验证码固定为 <b>123456</b>，仅限演示账号或还没设置密码的旧账号。
              </>
            ) : (
              <>正式用户请用手机号和密码登录。</>
            )}
          </p>
          {mode === "reset" && resetMethod === "security" && (
            <div className="auth-note">
              <Icon name="shield" size={14} />
              <span>
                每道题都要答对；连续答错 5 次会锁定 10 分钟。老账号可能还没设置密保问题（以前不是必填）：
                找管理员要一个一次性恢复码，或登录后到设置里补一套。
              </span>
            </div>
          )}
          {mode === "reset" && resetMethod === "recovery" && (
            <div className="auth-note">
              <Icon name="shield" size={14} />
              <span>
                向站点管理员（群主）要一个一次性恢复码；24 小时内有效，只能用一次。
              </span>
            </div>
          )}
          {mode === "reset" && resetMethod === "code" && (
            <div className="auth-note">
              <Icon name="shield" size={14} />
              <span>
                演示环境没有短信：只有服务器本机（<code>127.0.0.1</code> /{" "}
                <code>localhost</code>）打开的页面能自助重置；公网访客请改用「恢复码」，
                向管理员要一个一次性恢复码。
              </span>
            </div>
          )}
          {!window.isSecureContext && (
            <div className="auth-insecure">
              <Icon name="lock" size={14} />
              当前是 HTTP 地址：语音、通话会被浏览器禁用；正式用户的密码也可能被同一网络的人截获，请改用 HTTPS 地址
            </div>
          )}

          <form onSubmit={submit} className="auth-form">
            {mode === "register" && (
              <label className="field">
                <span>昵称</span>
                <div className="input-shell">
                  <input
                    name="nickname"
                    value={name}
                    onChange={(event) => setName(event.target.value.slice(0, 20))}
                    placeholder="朋友怎么称呼你"
                    maxLength={20}
                    autoComplete="nickname"
                    enterKeyHint="next"
                    autoCapitalize="words"
                  />
                </div>
              </label>
            )}
            <label className="field">
              <span>手机号</span>
              <div className="input-shell">
                <span className="input-prefix">+86</span>
                <input
                  name="tel"
                  value={phone}
                  onChange={(event) => {
                    setPhone(event.target.value.replace(/\D/g, "").slice(0, 11));
                    // 换了手机号，之前查到的密保问题就不再对应当前账号了。
                    if (mode === "reset") resetSecurityState();
                  }}
                  placeholder="请输入手机号"
                  inputMode="tel"
                  autoComplete="tel"
                  enterKeyHint="next"
                  autoCapitalize="off"
                  autoCorrect="off"
                  spellCheck={false}
                />
              </div>
            </label>

            {mode === "reset" ? (
              <>
                <div
                  className="auth-segments"
                  role="tablist"
                  aria-label="找回密码的验证方式"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={resetMethod === "security"}
                    className={resetMethod === "security" ? "active" : ""}
                    onClick={() => {
                      setResetMethod("security");
                      setLocalError(null);
                      onClearError();
                    }}
                  >
                    密保问题
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={resetMethod === "recovery"}
                    className={resetMethod === "recovery" ? "active" : ""}
                    onClick={() => {
                      setResetMethod("recovery");
                      setLocalError(null);
                      onClearError();
                    }}
                  >
                    恢复码
                  </button>
                  {/* 演示验证码只在本机开放（服务端也拒绝公网请求），公网页面不渲染这个 tab。 */}
                  {isLocalPage && (
                    <button
                      type="button"
                      role="tab"
                      aria-selected={resetMethod === "code"}
                      className={resetMethod === "code" ? "active" : ""}
                      onClick={() => {
                        setResetMethod("code");
                        setLocalError(null);
                        onClearError();
                      }}
                    >
                      演示验证码
                    </button>
                  )}
                </div>
                {resetMethod === "security" ? (
                  securityLookup === "ready" ? (
                    securityQuestions.map((question, index) => (
                      <label className="field" key={question.id}>
                        <span>{`问题 ${index + 1}：${question.prompt}`}</span>
                        <div className="input-shell">
                          <Icon name="shield" size={16} />
                          <input
                            value={securityAnswers[question.id] ?? ""}
                            onChange={(event) => {
                              const value = event.target.value.slice(0, 64);
                              setSecurityAnswers((prev) => ({
                                ...prev,
                                [question.id]: value,
                              }));
                            }}
                            placeholder="当时的答案"
                            autoComplete="off"
                            autoCapitalize="off"
                            autoCorrect="off"
                            spellCheck={false}
                            maxLength={64}
                          />
                        </div>
                      </label>
                    ))
                  ) : (
                    <div className="auth-lookup">
                      <button
                        type="button"
                        className="ghost-btn full"
                        onClick={() => void lookupSecurity()}
                        disabled={securityLookup === "loading"}
                      >
                        <Icon name="search" size={15} />
                        {securityLookup === "loading"
                          ? "查询中…"
                          : "获取我的密保问题"}
                      </button>
                      {securityLookup === "missing" && (
                        <>
                          <p className="auth-lookup-hint">
                            这个手机号还没有密保问题（老账号常见）。找管理员要一个一次性恢复码，或登录后到设置里补一套。
                          </p>
                          <button
                            type="button"
                            className="ghost-btn full"
                            onClick={() => {
                              setResetMethod("recovery");
                              setLocalError(null);
                              onClearError();
                            }}
                          >
                            <Icon name="chevronRight" size={15} />
                            改用恢复码
                          </button>
                        </>
                      )}
                    </div>
                  )
                ) : resetMethod === "recovery" ? (
                  <label className="field">
                    <span>恢复码</span>
                    <div className="input-shell">
                      <Icon name="shield" size={16} />
                      <input
                        name="recovery-code"
                        value={recoveryCode}
                        onChange={(event) =>
                          setRecoveryCode(
                            event.target.value.toUpperCase().slice(0, 16),
                          )
                        }
                        placeholder="XXXXX-XXXXX"
                        autoComplete="off"
                        enterKeyHint="next"
                        autoCapitalize="characters"
                        autoCorrect="off"
                        spellCheck={false}
                        maxLength={16}
                      />
                    </div>
                  </label>
                ) : (
                  <CodeField
                    value={code}
                    onChange={setCode}
                    onFill={() => setCode("123456")}
                  />
                )}
                <PasswordField
                  label="新密码"
                  name="new-password"
                  enterKeyHint="next"
                  value={password}
                  onChange={setPassword}
                  placeholder="至少 6 位，不能有空格"
                  autoComplete="new-password"
                  visible={showPassword}
                  onToggleVisible={() => setShowPassword((value) => !value)}
                />
                <PasswordField
                  label="确认新密码"
                  name="confirm-password"
                  value={confirmPassword}
                  onChange={setConfirmPassword}
                  placeholder="再输入一次"
                  autoComplete="new-password"
                  visible={showPassword}
                  onToggleVisible={() => setShowPassword((value) => !value)}
                />
              </>
            ) : mode === "register" ? (
              <>
                <PasswordField
                  label="设置密码"
                  name="new-password"
                  enterKeyHint="next"
                  value={password}
                  onChange={setPassword}
                  placeholder="至少 6 位，不能有空格"
                  autoComplete="new-password"
                  visible={showPassword}
                  onToggleVisible={() => setShowPassword((value) => !value)}
                />
                <PasswordField
                  label="确认密码"
                  name="confirm-password"
                  value={confirmPassword}
                  onChange={setConfirmPassword}
                  placeholder="再输入一次"
                  autoComplete="new-password"
                  visible={showPassword}
                  onToggleVisible={() => setShowPassword((value) => !value)}
                />
              </>
            ) : loginMethod === "password" ? (
              <>
                <PasswordField
                  label="密码"
                  name="password"
                  value={password}
                  onChange={setPassword}
                  placeholder="请输入密码"
                  autoComplete="current-password"
                  visible={showPassword}
                  onToggleVisible={() => setShowPassword((value) => !value)}
                  inputRef={passwordRef}
                />
                <div className="auth-forgot">
                  <button type="button" onClick={() => switchMode("reset")}>
                    忘记密码？
                  </button>
                </div>
              </>
            ) : (
              <CodeField
                value={code}
                onChange={setCode}
                onFill={() => setCode("123456")}
              />
            )}

            {(localError || error) && (
              <div className="form-error" role="alert">
                {localError || error}
              </div>
            )}

            <button type="submit" className="primary-btn auth-submit" disabled={busy}>
              {busy
                ? "处理中…"
                : mode === "register"
                  ? "注册并进入"
                  : mode === "reset"
                    ? "重置并进入"
                    : "登录"}
              {!busy && <Icon name="chevronRight" size={18} />}
            </button>

            {mode === "login" && (
              <div className="auth-alt">
                <span>
                  {loginMethod === "password" ? "还没设置密码？" : "已经设置过密码？"}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setLoginMethod(
                      loginMethod === "password" ? "code" : "password",
                    );
                    setLocalError(null);
                    onClearError();
                  }}
                >
                  {loginMethod === "password" ? "用验证码登录" : "改用密码登录"}
                </button>
              </div>
            )}
          </form>

          {/* 演示账号一键进入：默认不渲染（公网访客只看得到上面的 logo 头图）。
              只有 `?demo=1` 或 Playwright 等自动化浏览器才出现，见 showDemoCards。 */}
          {mode === "login" && showDemoCards && (
            <div className="demo-block" data-testid="demo-block">
              <div className="demo-title">
                <span>演示账号 · 一键进入</span>
                <i />
              </div>
              <div className="demo-list">
                {visibleDemoAccounts.map((account) => (
                  <button
                    key={account.phone}
                    type="button"
                    className="demo-account"
                    disabled={busy}
                    onClick={() => {
                      switchMode("login");
                      setPhone(account.phone);
                      rememberPhone(account.phone);
                      void onCodeLogin(account.phone, "123456");
                    }}
                  >
                    <span
                      className="demo-avatar"
                      data-tint={avatarTint(account.color)}
                    >
                      {account.name.slice(0, 1)}
                    </span>
                    <span className="demo-meta">
                      <b>{account.name}</b>
                      <small>{account.phone}</small>
                    </span>
                    <span className="demo-label">{account.label}</span>
                  </button>
                ))}
              </div>
              <p className="demo-tip">
                演示账号默认不设密码，点一下直接进入；设过密码后请用密码登录。想体验已读回执：用两个不同的浏览器（或一个无痕窗口）分别进入「林一」和「苏晚」，在情侣聊天里发一条消息，再让另一个窗口点开聊天。
              </p>
            </div>
          )}

          {/* 把网页装成桌面 / 主屏幕图标：安卓和 Mac 都能装，iOS 需要 Safari 添加到主屏幕。 */}
          <InstallShortcut variant="auth" />
        </div>

        <p className="auth-legal">
          登录/注册即代表你同意《用户协议》与《隐私政策》。当前为演示环境，不采集真实个人信息。
        </p>
      </section>
    </div>
  );
}
