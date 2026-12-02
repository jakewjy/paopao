import { useEffect, useState } from "react";
import {
  MAX_ACCOUNTS,
  SESSION_CHANGED,
  activateSavedAccount,
  forgetAccount,
  goToLoginForAccount,
  listAccounts,
  type SavedAccount,
} from "../accounts.ts";
import { Avatar } from "./Avatar";
import { useConfirm } from "../confirm";
import { Icon } from "./Icon";
import { Modal } from "./Modal";

type Props = {
  open: boolean;
  /** 当前活跃账号 id：列表里显示「当前」并禁止点它自己切换。 */
  currentUserId: string;
  onClose: () => void;
  onNotice: (text: string) => void;
};

/**
 * 「切换账号」弹窗（设置页 / ⌘K 搜索面板进入）。
 *
 * 行为契约见 ACCOUNT_SWITCH_SPEC.md §4.3：
 * - 点本机还保存着登录状态的账号 → 校验 token 后直接切换，不用密码；
 * - 点「需密码」的账号 → 回到登录页并预填手机号；
 * - 「添加账号」保留当前账号的登录状态，回登录页再登一个；
 * - 移除只删本机记录（二次确认），不注销服务端账号；当前账号不提供移除。
 */
export function AccountSwitchModal({
  open,
  currentUserId,
  onClose,
  onNotice,
}: Props) {
  // D-03：移除本机账号登录记录走应用内确认框。
  const confirm = useConfirm();
  const [accounts, setAccounts] = useState<SavedAccount[]>(() =>
    listAccounts(),
  );
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setAccounts(listAccounts());
    setBusyId(null);
    setError(null);
  }, [open]);

  // 账号列表可能在别处被改（比如另一层弹窗登录、其它标签页移除）：打开时同步刷新。
  useEffect(() => {
    if (!open) return;
    const refresh = () => setAccounts(listAccounts());
    window.addEventListener(SESSION_CHANGED, refresh);
    return () => window.removeEventListener(SESSION_CHANGED, refresh);
  }, [open]);

  const switchTo = async (account: SavedAccount) => {
    if (account.id === currentUserId || busyId) return;
    if (!account.token) {
      goToLoginForAccount({
        phone: account.phone,
        hint: "这个账号需要输入密码登录",
        reason: "switch-account",
      });
      return;
    }
    setBusyId(account.id);
    setError(null);
    try {
      const result = await activateSavedAccount(account.id);
      if (result === "ok") {
        // 切换成功后 Root 会重挂载整个聊天主界面，这个弹窗随 App 一起卸载。
        return;
      }
      setAccounts(listAccounts());
      if (result === "expired") {
        goToLoginForAccount({
          phone: account.phone,
          hint: "登录状态已过期，请输入密码重新登录",
          reason: "expired",
        });
      } else if (result === "needs-login") {
        goToLoginForAccount({
          phone: account.phone,
          hint: "这个账号需要输入密码登录",
          reason: "switch-account",
        });
      } else {
        setError("这个账号已经不在本机了，请重新登录");
      }
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "切换失败，请重试",
      );
    } finally {
      setBusyId(null);
    }
  };

  const addAccount = () => {
    // 当前账号的 token 已经留在列表里，回到登录页后可以一键切回。
    goToLoginForAccount({
      phone: null,
      hint: "当前账号的登录状态已保留，登录另一个账号后可以随时切回",
      reason: "add-account",
    });
  };

  const remove = async (account: SavedAccount) => {
    if (account.id === currentUserId) return;
    const confirmed = await confirm({
      title: `从本机移除「${account.name}」的登录记录？`,
      description: "只移除这台设备记住的登录状态，不会注销服务端账号。",
      confirmText: "移除",
      danger: true,
    });
    if (!confirmed) return;
    forgetAccount(account.id);
    setAccounts(listAccounts());
    setError(null);
    onNotice(`已从本机移除「${account.name}」`);
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="切换账号"
      subtitle={`本机最多记住 ${MAX_ACCOUNTS} 个登录过的账号。切换后会话、未读和朋友圈都是新账号的。`}
      width="sm"
    >
      <div data-testid="account-switch-modal">
        <div className="account-list">
          {accounts.map((account) => {
            const isCurrent = account.id === currentUserId;
            const state = isCurrent
              ? "current"
              : account.token
                ? "ready"
                : "needs-login";
            const switching = busyId === account.id;
            return (
              <div
                key={account.id}
                className={`account-row${isCurrent ? " is-current" : ""}`}
              >
                <button
                  type="button"
                  className="account-main"
                  data-testid="account-row"
                  data-account-id={account.id}
                  data-state={state}
                  disabled={isCurrent || busyId !== null}
                  aria-label={
                    isCurrent
                      ? `${account.name}（当前账号）`
                      : account.token
                        ? `切换到${account.name}`
                        : `用${account.name}的手机号登录`
                  }
                  onClick={() => void switchTo(account)}
                >
                  <Avatar
                    user={{
                      id: account.id,
                      name: account.name,
                      avatarColor: account.avatarColor,
                      avatarUrl: account.avatarUrl,
                    }}
                    size={38}
                    showMood={false}
                    focusable={false}
                  />
                  <span className="account-meta">
                    <b>{account.name}</b>
                    <small>{account.phone}</small>
                  </span>
                  {isCurrent ? (
                    <span className="account-current" data-testid="account-current">
                      当前
                    </span>
                  ) : (
                    <span className="account-state">
                      {switching
                        ? "切换中…"
                        : account.token
                          ? "一键进入"
                          : "需密码"}
                    </span>
                  )}
                </button>
                {!isCurrent && (
                  <button
                    type="button"
                    className="account-remove"
                    data-testid="account-remove"
                    aria-label={`从本机移除${account.name}`}
                    onClick={() => remove(account)}
                  >
                    移除
                  </button>
                )}
              </div>
            );
          })}
        </div>

        {error && (
          <div className="form-error" role="alert" data-testid="account-error">
            {error}
          </div>
        )}

        <p className="account-tip">
          切换账号不需要重新输密码：本机保存着这些账号的登录状态。
          公共电脑上请先「退出登录」再移除账号；token 有效期为 30 天，改密后旧登录状态会立即失效。
        </p>

        <div className="account-actions">
          <button
            type="button"
            className="primary-btn"
            data-testid="account-add"
            onClick={addAccount}
            disabled={busyId !== null}
          >
            <Icon name="userPlus" size={16} />
            添加账号
          </button>
          <button type="button" className="ghost-btn" onClick={onClose}>
            关闭
          </button>
        </div>
      </div>
    </Modal>
  );
}
