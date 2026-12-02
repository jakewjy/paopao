import {
  useCallback,
  useEffect,
  useState,
  type ComponentType,
} from "react";
import * as api from "./api.ts";
import { SESSION_CHANGED, rememberAuth } from "./accounts.ts";
import { AuthScreen } from "./components/AuthScreen";
import { BootScreen } from "./components/BootScreen";
import { ConfirmProvider } from "./confirm.tsx";
import type { User } from "./types.ts";

/**
 * 登录页与聊天主包的拆包入口，同时是「当前会话」的唯一拥有者。
 *
 * 以前 main.tsx 直接 `import App`，浏览器打开登录页也要先下载整个聊天应用
 * （聊天、朋友圈、附近、文件预览……）。现在主包用动态 import 延后：
 * 未登录用户只下载登录页需要的 React + 表单，手机弱网下首屏体积约少 2/3；
 * 登录页加载完再在后台预取主包，真正点「进入泡泡」时不用等下载。
 *
 * 多账号切换：App 里点「切换账号」后只改本机 token，Root 监听
 * SESSION_CHANGED / storage 事件更新 token，并以 token 作为 App 的 key
 * 重新挂载主界面 —— 会话、未读、朋友圈、通话等状态全部按新账号重新
 * bootstrap，不会把上一个账号的数据留在界面上（也避免整页刷新）。
 */
type AuthResult = { token: string; user: User };

/** 省流量模式 / 2G 下不预取主包，避免用户还没登录就先花掉一百多 KB。 */
function prefetchAllowed(): boolean {
  const connection = (
    navigator as Navigator & {
      connection?: { saveData?: boolean; effectiveType?: string };
    }
  ).connection;
  if (!connection) return true;
  if (connection.saveData) return false;
  return !["slow-2g", "2g"].includes(connection.effectiveType ?? "");
}

let appPromise: Promise<typeof import("./App")> | null = null;

function loadApp(): Promise<typeof import("./App")> {
  appPromise ??= import("./App");
  return appPromise;
}

/** 后台预取主包；失败就清掉缓存，真正登录时 AppLoader 会再加载一次。 */
function prefetchApp(): void {
  if (!prefetchAllowed()) return;
  void loadApp().catch(() => {
    appPromise = null;
  });
}

/** 主包加载失败（断网、部署换了文件名）时给一个明确的出口，而不是一直转圈。 */
function ReloadScreen() {
  return (
    <div className="boot-screen">
      <span className="brand-mark large" aria-hidden="true">
        <i />
        <i />
      </span>
      <h1>paoapo</h1>
      <p className="boot-error-text">
        聊天主界面没有加载成功，可能是网络不稳定，或者页面刚好碰上版本更新。
      </p>
      <div className="boot-error-actions">
        <button
          className="primary-btn"
          onClick={() => window.location.reload()}
        >
          重新加载
        </button>
      </div>
    </div>
  );
}

/**
 * 负责把 App 主包加载进来。不用 React.lazy 是因为 lazy 会缓存失败的 Promise，
 * 部署换包后旧页面点登录会永远停在启动页；这里失败后可以重试 / 提示刷新。
 */
function AppLoader() {
  const [AppComponent, setAppComponent] = useState<ComponentType | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    loadApp()
      .then((module) => {
        if (alive) setAppComponent(() => module.default);
      })
      .catch(() => {
        appPromise = null;
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
    };
  }, []);

  if (failed) return <ReloadScreen />;
  if (!AppComponent) return <BootScreen />;
  return <AppComponent />;
}

export function Root() {
  const [token, setToken] = useState<string | null>(() => api.getToken());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // 会话唯一来源：账号切换 / 退出登录 / 其它标签页换了账号，都只改本机 token。
  // 这里跟着更新；App 以 token 为 key，token 一变就整体重挂载。
  useEffect(() => {
    const sync = () => setToken(api.getToken());
    window.addEventListener(SESSION_CHANGED, sync);
    const onStorage = (event: StorageEvent) => {
      if (!event.key || event.key === api.TOKEN_STORAGE_KEY) sync();
    };
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(SESSION_CHANGED, sync);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  // 登录页自己的 CSS/JS 下载完再预取主包，避免和首屏抢带宽；
  // 用户先动手（点输入框 / 点演示账号 / 按 Tab）就提前开始。
  useEffect(() => {
    if (token) return;
    let cancelled = false;
    let timer = 0;
    const start = () => {
      if (cancelled) return;
      window.clearTimeout(timer);
      prefetchApp();
    };
    if (document.readyState === "complete") {
      timer = window.setTimeout(start, 0);
    } else {
      window.addEventListener("load", start, { once: true });
    }
    window.addEventListener("pointerdown", start, { once: true, passive: true });
    window.addEventListener("keydown", start, { once: true });
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      window.removeEventListener("load", start);
      window.removeEventListener("pointerdown", start);
      window.removeEventListener("keydown", start);
    };
  }, [token]);

  const complete = useCallback((data: AuthResult) => {
    // 登录成功就立刻记到本机账号列表：即使主界面 bootstrap 失败，
    // 下次打开登录页也能看到这个账号并一键进入。
    rememberAuth(data);
    api.setToken(data.token);
    setError(null);
    setToken(data.token);
  }, []);

  const run = useCallback(
    async (action: () => Promise<AuthResult>, fallback: string) => {
      setBusy(true);
      setError(null);
      try {
        complete(await action());
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : fallback);
      } finally {
        setBusy(false);
      }
    },
    [complete],
  );

  const login = useCallback(
    (phone: string, password: string) =>
      run(() => api.login(phone, password), "登录失败"),
    [run],
  );

  const codeLogin = useCallback(
    (phone: string, code: string) =>
      run(() => api.loginWithCode(phone, code), "登录失败"),
    [run],
  );

  const register = useCallback(
    (phone: string, password: string, name: string) =>
      run(() => api.register(phone, password, name), "注册失败"),
    [run],
  );

  const reset = useCallback(
    (phone: string, code: string, password: string) =>
      run(() => api.resetPassword(phone, code, password), "重置失败"),
    [run],
  );

  const resetWithSecurity = useCallback(
    (
      phone: string,
      answers: Array<{ id: string; answer: string }>,
      password: string,
    ) =>
      run(
        () => api.resetPasswordWithSecurity(phone, answers, password),
        "重置失败",
      ),
    [run],
  );

  /** 忘记密码（管理员发的一次性恢复码）：成功后同样直接进入应用。 */
  const resetWithRecovery = useCallback(
    (phone: string, code: string, password: string) =>
      run(
        () => api.resetPasswordWithRecovery(phone, code, password),
        "重置失败",
      ),
    [run],
  );

  const clearError = useCallback(() => setError(null), []);

  // 应用内确认框（D-03）挂在最外层：登录页与主界面里的危险操作都能拿到同一个
  // ConfirmProvider，替换浏览器原生 confirm。
  if (token) {
    return (
      <ConfirmProvider>
        <AppLoader key={token} />
      </ConfirmProvider>
    );
  }

  return (
    <ConfirmProvider>
      <AuthScreen
        onLogin={login}
        onCodeLogin={codeLogin}
        onRegister={register}
        onReset={reset}
        onResetWithSecurity={resetWithSecurity}
        onResetWithRecovery={resetWithRecovery}
        onClearError={clearError}
        busy={busy}
        error={error}
      />
    </ConfirmProvider>
  );
}
