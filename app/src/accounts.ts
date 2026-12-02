import {
  ApiError,
  clearToken,
  fetchUserWithToken,
  getToken,
  setToken,
} from "./api.ts";
import type { User } from "./types.ts";

/**
 * 本机「最近登录的账号」。
 *
 * 设计边界（详见 ACCOUNT_SWITCH_SPEC.md）：
 * - 账号列表只存本机，服务端没有「登录设备 / 账号列表」接口；
 * - 一条记录 = 资料快照 + 可选的会话 token。token 为 null 表示「需要重新输密码」；
 * - 最多记 MAX_ACCOUNTS 个，超了替换最久没用过的那个（不删当前账号）；
 * - localStorage 读写全部兜底：隐私模式 / 配额满时退化成「不记忆账号」，不影响登录。
 */

export const ACCOUNTS_STORAGE_KEY = "paopao_accounts";
export const MAX_ACCOUNTS = 6;
/** 账号 / 会话在本机发生变化时广播；Root 用它把 token 同步给整个应用。 */
export const SESSION_CHANGED = "paopao:session-changed";

export type SavedAccount = {
  id: string;
  phone: string;
  name: string;
  avatarColor: string;
  avatarUrl?: string;
  /** 本机保存的会话 token；null = 已退出登录 / 失效，需要重新输密码。 */
  token: string | null;
  savedAt: number;
  lastUsedAt: number;
};

type StoredAccounts = {
  version: 1;
  accounts: SavedAccount[];
};

/** 去登录页时要带回登录页的提示（内存传递，只在同一次页面生命周期内有效）。 */
export type PendingLogin = {
  /** 需要预填的手机号；null = 不预填（「添加账号」只回到登录页）。 */
  phone: string | null;
  /** 登录页上方提示条文案。 */
  hint: string;
  reason: "add-account" | "switch-account" | "expired";
};

let pendingLogin: PendingLogin | null = null;

function now(): number {
  return Date.now();
}

function normalize(value: unknown): SavedAccount | null {
  if (!value || typeof value !== "object") return null;
  const item = value as Record<string, unknown>;
  if (typeof item.id !== "string" || !item.id) return null;
  if (typeof item.phone !== "string" || !item.phone) return null;
  const created = typeof item.savedAt === "number" && item.savedAt > 0 ? item.savedAt : now();
  const used = typeof item.lastUsedAt === "number" && item.lastUsedAt > 0 ? item.lastUsedAt : created;
  return {
    id: item.id,
    phone: item.phone,
    name:
      typeof item.name === "string" && item.name.trim()
        ? item.name
        : item.phone,
    avatarColor:
      typeof item.avatarColor === "string" && item.avatarColor
        ? item.avatarColor
        : "#4b5563",
    avatarUrl:
      typeof item.avatarUrl === "string" && item.avatarUrl
        ? item.avatarUrl
        : undefined,
    token: typeof item.token === "string" && item.token ? item.token : null,
    savedAt: created,
    lastUsedAt: used,
  };
}

function readRaw(): SavedAccount[] {
  try {
    const raw = localStorage.getItem(ACCOUNTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    const list = Array.isArray(parsed)
      ? parsed
      : (parsed as { accounts?: unknown })?.accounts;
    if (!Array.isArray(list)) return [];
    const seen = new Set<string>();
    const accounts: SavedAccount[] = [];
    for (const value of list) {
      const account = normalize(value);
      if (!account || seen.has(account.id)) continue;
      seen.add(account.id);
      accounts.push(account);
    }
    return accounts;
  } catch {
    return [];
  }
}

function write(accounts: SavedAccount[]): void {
  try {
    const payload: StoredAccounts = { version: 1, accounts };
    localStorage.setItem(ACCOUNTS_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // 隐私模式 / 配额满：这次不记忆账号，但登录、切换的当前会话仍然可用。
  }
}

/** 账号列表，最近用过的在前。每次调用都重新读 localStorage，跨标签页看到最新值。 */
export function listAccounts(): SavedAccount[] {
  return readRaw().sort((left, right) => right.lastUsedAt - left.lastUsedAt);
}

/** 当前活跃账号（token 等于本机 paopao_token 的那条）；没有返回 null。 */
export function currentAccount(): SavedAccount | null {
  const token = getToken();
  if (!token) return null;
  return readRaw().find((account) => account.token === token) ?? null;
}

export function getAccount(accountId: string): SavedAccount | null {
  return readRaw().find((account) => account.id === accountId) ?? null;
}

function applyProfile(account: SavedAccount, user: User): void {
  account.phone = user.phone;
  account.name = user.name;
  account.avatarColor = user.avatarColor;
  account.avatarUrl = user.avatarUrl;
}

/** 按 lastUsedAt 从旧到新裁掉多余账号；keepId 永远保留。 */
function trim(accounts: SavedAccount[], keepId: string): void {
  if (accounts.length <= MAX_ACCOUNTS) return;
  const keep = new Set<string>([keepId]);
  const others = accounts
    .filter((account) => account.id !== keepId)
    .sort((left, right) => right.lastUsedAt - left.lastUsedAt);
  for (const account of others.slice(0, MAX_ACCOUNTS - 1)) keep.add(account.id);
  for (let index = accounts.length - 1; index >= 0; index -= 1) {
    if (!keep.has(accounts[index].id)) accounts.splice(index, 1);
  }
}

function upsert(
  accounts: SavedAccount[],
  user: User,
  token: string | null,
  touch: boolean,
): SavedAccount {
  let account = accounts.find((item) => item.id === user.id);
  if (!account) {
    // 同一手机号换了新 user id（注销后重新注册）：旧记录不要再留着，否则出现两行同号账号。
    const stale = accounts.findIndex(
      (item) => item.phone === user.phone && item.id !== user.id,
    );
    if (stale >= 0) accounts.splice(stale, 1);
    account = {
      id: user.id,
      phone: user.phone,
      name: user.name,
      avatarColor: user.avatarColor,
      avatarUrl: user.avatarUrl,
      token,
      savedAt: now(),
      lastUsedAt: now(),
    };
    accounts.push(account);
    return account;
  }
  applyProfile(account, user);
  account.token = token;
  if (touch) account.lastUsedAt = now();
  return account;
}

/**
 * 登录成功后记住这个账号（密码 / 验证码 / 注册 / 重置密码四条链路都走这里）。
 * 同一个账号再次登录只覆盖 token，不产生重复行。
 */
export function rememberAuth(result: { token: string; user: User }): void {
  const accounts = readRaw();
  const account = upsert(accounts, result.user, result.token, true);
  trim(accounts, account.id);
  write(accounts);
}

/**
 * 应用 bootstrap 成功后调用：把当前账号补进列表（老版本用户升级后自动出现），
 * 并用服务端最新资料刷新昵称 / 头像。没有活跃 token 时什么都不做。
 */
export function rememberCurrentSession(user: User): void {
  const token = getToken();
  if (!token) return;
  const accounts = readRaw();
  // 同一账号可能在列表里有旧 token（比如别处登录拿到新 token）：以当前活跃 token 为准。
  const account = upsert(accounts, user, token, true);
  trim(accounts, account.id);
  write(accounts);
}

/** 改昵称 / 换头像后同步列表里的资料快照（不影响 token）。 */
export function refreshAccountProfile(user: User): void {
  const accounts = readRaw();
  let changed = false;
  for (const account of accounts) {
    if (account.id !== user.id) continue;
    applyProfile(account, user);
    changed = true;
  }
  if (changed) write(accounts);
}

function markTokenInvalid(accountId: string): void {
  const accounts = readRaw();
  const account = accounts.find((item) => item.id === accountId);
  if (!account || account.token === null) return;
  account.token = null;
  write(accounts);
}

export type ActivateResult = "ok" | "expired" | "needs-login" | "missing";

/**
 * 切到本机记住的某个账号：
 * 1. 用保存的 token 打一次 GET /api/me（不读写当前活跃 token，失败也不会踢掉现在的人）；
 * 2. 有效就写回活跃 token，密码 / 验证码都不用再输；
 * 3. 401 / 403 视为登录状态失效：清掉该条的 token 并返回 expired。
 *
 * 返回 ok 之后调用方通常会随 Root 重挂载 App 一起卸载，不需要再更新 UI。
 */
export async function activateSavedAccount(
  accountId: string,
): Promise<ActivateResult> {
  const snapshot = readRaw();
  const saved = snapshot.find((account) => account.id === accountId);
  if (!saved) return "missing";
  if (!saved.token) return "needs-login";
  const token = saved.token;

  let user: User;
  try {
    const data = await fetchUserWithToken(token);
    user = data.user;
  } catch (error) {
    if (error instanceof ApiError && (error.status === 401 || error.status === 403)) {
      markTokenInvalid(accountId);
      return "expired";
    }
    throw error;
  }
  // token 里的用户和列表记录对不上（本机记录被改过）：当作失效处理，绝不切错人。
  if (!user || user.id !== accountId) {
    markTokenInvalid(accountId);
    return "expired";
  }

  // 校验期间列表可能被别的标签页改过：重新读一遍再写，避免覆盖并发修改。
  const accounts = readRaw();
  const account = accounts.find((item) => item.id === accountId);
  if (!account || account.token !== token) return "missing";
  applyProfile(account, user);
  account.lastUsedAt = now();
  trim(accounts, account.id);
  write(accounts);
  setToken(token);
  announceSessionChanged();
  return "ok";
}

/** 退出登录：保留资料、清掉本机保存的会话 token（下次要重新输密码）。 */
export function signOutAccount(accountId: string | null | undefined): void {
  if (!accountId) return;
  markTokenInvalid(accountId);
}

/** 注销 / 手动移除：把账号从本机列表里彻底删掉（不影响服务端账号）。 */
export function forgetAccount(accountId: string): void {
  const accounts = readRaw();
  const next = accounts.filter((account) => account.id !== accountId);
  if (next.length !== accounts.length) write(next);
}

export function announceSessionChanged(): void {
  try {
    window.dispatchEvent(new Event(SESSION_CHANGED));
  } catch {
    // 极端环境下 window 不可用：本标签页的状态更新由调用方负责。
  }
}

export function setPendingLogin(request: PendingLogin): void {
  pendingLogin = request;
}

/** 登录页挂载时消费一次；消费后就清空，避免刷新 / 切换模式时反复提示。 */
export function takePendingLogin(): PendingLogin | null {
  const request = pendingLogin;
  pendingLogin = null;
  return request;
}

/**
 * 去登录页：保留当前账号的登录状态（token 仍在账号列表里，可一键切回），
 * 只清掉「活跃 token」，然后让 Root 换成登录页。
 *
 * 用途：添加账号、切到需要重新登录的账号、登录状态过期。
 */
export function goToLoginForAccount(request: PendingLogin): void {
  setPendingLogin(request);
  clearToken();
  announceSessionChanged();
}
