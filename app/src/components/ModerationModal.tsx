import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import {
  adminBroadcast,
  adminClearUserMood,
  adminIssueRecoveryCode,
  adminOpenChat,
  adminResetUserPassword,
  adminSetUserDisabled,
  adminSetUserMuted,
  adminSetUserTester,
  adminUnbindCouple,
  adminUpdateUserProfile,
  approveMoment,
  fetchAdminStats,
  fetchAdminUsers,
  fetchModerationQueue,
  rejectMoment,
  resolveModerationReport,
  updateReviewRequired,
} from "../api.ts";
import type {
  AdminPasswordReset,
  AdminRecoveryCode,
  AdminUser,
  AdminUserStats,
  ModerationQueue,
} from "../types.ts";
import { avatarTint } from "../avatarTint.ts";
import { useConfirm } from "../confirm";
import { formatRelative } from "../utils.ts";
import { AdminCoinGift } from "./AdminCoinGift";
import { AdminIntimacy } from "./AdminIntimacy";
import { AdminFestivalsPanel } from "./AdminFestivalsPanel";
import { AdminGroupsPanel } from "./AdminGroupsPanel";
import { AdminStats } from "./AdminStats";
import { Avatar } from "./Avatar";
import { Icon, type IconName } from "./Icon";
import { Modal } from "./Modal";
import { MomentMediaThumbs } from "./MomentCard";

type Props = {
  open: boolean;
  /**
   * "page" = 管理员主工作台（整页，左侧是功能导航）；
   * "modal" = 旧弹窗形态（保留给「快速审核」等入口）。
   */
  variant?: "modal" | "page";
  /** 每次审核队列变化时 App 递增，用来触发刷新。 */
  version: number;
  onClose: () => void;
  onUpdated: () => void;
  onNotice: (text: string) => void;
  /** 管理员点「发消息」时把主界面切到那个会话。 */
  onOpenChat: (conversationId: string) => void;
};

type Tab =
  | "pending"
  | "reports"
  | "stats"
  | "users"
  | "groups"
  | "festivals"
  | "gift"
  | "intimacy";

/**
 * 工作台左侧导航：顺序与旧弹窗的 tab 完全一致（待审核 → 举报 → 用户统计 →
 * 用户管理 → 群聊 → 节日 → 送币 → 亲密度），管理员可以按顺序找。
 */
const ADMIN_TAB_ITEMS: ReadonlyArray<{
  id: Tab;
  label: string;
  hint: string;
  icon: IconName;
}> = [
  { id: "pending", label: "待审核", hint: "通过或下架动态", icon: "clock" },
  { id: "reports", label: "举报", hint: "处置举报的动态与评论", icon: "flag" },
  { id: "stats", label: "用户统计", hint: "加入人数与 30 天趋势", icon: "users" },
  { id: "users", label: "用户管理", hint: "搜索、密码与封禁", icon: "user" },
  { id: "groups", label: "群聊", hint: "群聊与群成员", icon: "message" },
  { id: "festivals", label: "节日", hint: "活动开关与奖励", icon: "calendar" },
  { id: "gift", label: "送币", hint: "系统发放泡泡币", icon: "gift" },
  { id: "intimacy", label: "亲密度", hint: "恢复或增加亲密度", icon: "bondHeart" },
];

/**
 * 接口超过 12 秒就当作失败。发布重启 / 隧道抖动时 fetch 可能一直挂着不返回，
 * 界面就会永远停在「正在统计…」；超时后显示失败态，面板再自动重试。
 */
const REQUEST_TIMEOUT = 12_000;

/** 举报队列里的消息预览：非文本只给类型标签，原文不展开。 */
const REPORT_MESSAGE_LABEL: Record<string, string> = {
  image: "[图片]",
  voice: "[语音]",
  file: "[文件]",
  sticker: "[表情]",
  call: "[通话记录]",
  poll: "[群投票]",
  system: "[系统消息]",
};
function withTimeout<T>(promise: Promise<T>, ms = REQUEST_TIMEOUT): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      reject(new Error("服务器 12 秒没有响应（可能在重启），面板会自动重试"));
    }, ms);
    promise.then(
      (value) => {
        window.clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        window.clearTimeout(timer);
        reject(error);
      },
    );
  });
}

/**
 * 审核中心：待审核的动态 + 举报处置。
 * 只有 isAdmin 的账号能打开，服务端也会再做一次权限校验。
 */
export function ModerationModal({
  open,
  variant = "modal",
  version,
  onClose,
  onUpdated,
  onNotice,
  onOpenChat,
}: Props) {
  // D-03：审核中心 6 处危险操作统一走应用内确认框。
  const confirm = useConfirm();
  const [queue, setQueue] = useState<ModerationQueue | null>(null);
  const [stats, setStats] = useState<AdminUserStats | null>(null);
  const [loading, setLoading] = useState(false);
  const [statsLoading, setStatsLoading] = useState(false);
  const [tab, setTab] = useState<Tab>("pending");
  const [busyId, setBusyId] = useState<string | null>(null);
  /** 点右上角刷新时重建群聊 / 节日面板（它们自己管列表状态）。 */
  const [groupsVersion, setGroupsVersion] = useState(0);
  const [festivalsVersion, setFestivalsVersion] = useState(0);
  /** 送币面板同理：递增这个版本号让它重新拉「最近送出」。 */
  const [giftVersion, setGiftVersion] = useState(0);
  /** 亲密度面板同理：递增这个版本号让它重新拉「最近调整」。 */
  const [intimacyVersion, setIntimacyVersion] = useState(0);

  // 用户管理
  const [users, setUsers] = useState<AdminUser[] | null>(null);
  const [usersTotal, setUsersTotal] = useState(0);
  const [usersLoading, setUsersLoading] = useState(false);
  const [usersLoadingMore, setUsersLoadingMore] = useState(false);
  const [usersAt, setUsersAt] = useState(0);
  /** 轮询用：不依赖闭包里的 users，避免「加载更多」之后被 15 秒轮询打回第一页。 */
  const usersRef = useRef<AdminUser[] | null>(null);
  const [userQuery, setUserQuery] = useState("");
  const [appliedQuery, setAppliedQuery] = useState("");
  /** 上一次真正提交给服务端的搜索词：轮询刷新时沿用它，不会把搜索结果冲掉。 */
  const appliedQueryRef = useRef("");
  const [busyUserId, setBusyUserId] = useState<string | null>(null);
  const [editingUser, setEditingUser] = useState<AdminUser | null>(null);
  // 禁言：0 = 永久
  const [muteTarget, setMuteTarget] = useState<AdminUser | null>(null);
  const [muteMinutes, setMuteMinutes] = useState(1440);
  const [muteReason, setMuteReason] = useState("");
  // 封禁：0 = 永久
  const [banTarget, setBanTarget] = useState<AdminUser | null>(null);
  const [banMinutes, setBanMinutes] = useState(10080);
  const [banReason, setBanReason] = useState("");
  const [editName, setEditName] = useState("");
  const [editBio, setEditBio] = useState("");
  const [resetResult, setResetResult] = useState<AdminPasswordReset | null>(null);
  const [copied, setCopied] = useState(false);
  /** 管理员生成的一次性恢复码：明文只显示这一次，关闭卡片后只能重新生成。 */
  const [recoveryResult, setRecoveryResult] = useState<AdminRecoveryCode | null>(
    null,
  );
  const [recoveryCopied, setRecoveryCopied] = useState(false);
  // 群发官方私信：展开一个小面板，写给所有用户的同一条消息。
  const [broadcastOpen, setBroadcastOpen] = useState(false);
  const [broadcastContent, setBroadcastContent] = useState("");
  const [broadcastBusy, setBroadcastBusy] = useState(false);
  const [broadcastResult, setBroadcastResult] = useState<{
    sent: number;
    skipped: number;
  } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const next = await withTimeout(fetchModerationQueue());
      setQueue(next);
    } catch (error) {
      onNotice(error instanceof Error ? error.message : "审核队列加载失败");
    } finally {
      setLoading(false);
    }
  }, [onNotice]);

  const loadStats = useCallback(async () => {
    setStatsLoading(true);
    try {
      setStats(await withTimeout(fetchAdminStats()));
    } catch (error) {
      // 发布 / 隧道抖动时请求会一直挂着：以前界面就永远停在「正在统计…」。
      // 超时后落到「加载失败」，面板每 15 秒自动重试，恢复后自己回来。
      onNotice(error instanceof Error ? error.message : "用户统计加载失败");
    } finally {
      setStatsLoading(false);
    }
  }, [onNotice]);

  // 只在「打开面板」时重置视图状态；数据版本变化时不要重置，否则处置一条举报后
  // version+1 会把 tab 切回「待审核」，正在处理的举报队列就丢了。
  useEffect(() => {
    if (!open) return;
    setTab("pending");
    setStats(null);
    setUsers(null);
    usersRef.current = null;
    setUserQuery("");
    appliedQueryRef.current = "";
    setAppliedQuery("");
    setEditingUser(null);
    setResetResult(null);
    setCopied(false);
  }, [open]);

  // 打开/版本变化时刷新数据（不碰 tab 与筛选状态）。
  useEffect(() => {
    if (!open) return;
    void load();
  }, [open, version, load]);

  // 每次切到统计页都重新取数：面板常常一开就是几十分钟，只在第一次打开时取数会一直
  // 停在旧快照上——新注册的人要等手动点右上角刷新才出现。
  useEffect(() => {
    if (open && tab === "stats") void loadStats();
  }, [open, tab, loadStats]);

  const loadUsers = useCallback(
    async (
      query = appliedQueryRef.current,
      options: { append?: boolean; offset?: number } = {},
    ) => {
      appliedQueryRef.current = query;
      if (options.append) setUsersLoadingMore(true);
      else {
        setUsersLoading(true);
        setAppliedQuery(query);
      }
      try {
        const page = await withTimeout(
          fetchAdminUsers(query, {
            offset: options.append ? options.offset ?? 0 : 0,
          }),
        );
        const next = options.append
          ? [...(usersRef.current ?? []), ...page.users]
          : page.users;
        usersRef.current = next;
        setUsers(next);
        setUsersTotal(page.total);
        setUsersAt(Date.now());
      } catch (error) {
        onNotice(error instanceof Error ? error.message : "用户列表加载失败");
      } finally {
        setUsersLoading(false);
        setUsersLoadingMore(false);
      }
    },
    [onNotice],
  );

  // 用户列表同理：切回来（或者面板一直开着）都要能看到刚注册的人。
  useEffect(() => {
    if (open && tab === "users") void loadUsers(appliedQueryRef.current);
  }, [open, tab, loadUsers]);

  // 管理员经常把面板开在旁边等新用户：停留在统计 / 用户管理页时每 15 秒自动刷新一次，
  // 切回前台也立刻刷新，保证「刚加入的人」自己冒出来，不用记着点刷新。
  useEffect(() => {
    if (!open || (tab !== "stats" && tab !== "users")) return;
    const tick = () => {
      if (document.visibilityState !== "visible") return;
      if (tab === "stats") void loadStats();
      // 已经点过「加载更多」时不轮询，免得把列表打回第一页；手动刷新按钮仍在。
      else if ((usersRef.current?.length ?? 0) <= 20) {
        void loadUsers(appliedQueryRef.current);
      }
    };
    const timer = window.setInterval(tick, 15_000);
    document.addEventListener("visibilitychange", tick);
    window.addEventListener("focus", tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
      window.removeEventListener("focus", tick);
    };
  }, [open, tab, loadStats, loadUsers]);

  const pendingCount = queue?.pending.length ?? 0;
  const reportCount = queue?.reports.length ?? 0;

  // 刷新逻辑 / 禁用态 / 无障碍文案原先写死在弹窗顶部的刷新按钮里；
  // 整页工作台的表头也要用同一套，抽出来避免两份实现漂移。
  const refreshCurrentTab = () => {
    if (tab === "stats") void loadStats();
    else if (tab === "users") void loadUsers(userQuery);
    else if (tab === "groups") setGroupsVersion((value) => value + 1);
    else if (tab === "festivals") setFestivalsVersion((value) => value + 1);
    else if (tab === "gift") setGiftVersion((value) => value + 1);
    else if (tab === "intimacy") setIntimacyVersion((value) => value + 1);
    else void load();
  };
  const refreshingCurrentTab =
    tab === "stats"
      ? statsLoading
      : tab === "users"
        ? usersLoading
        : tab === "gift"
          ? false
          : tab === "intimacy"
            ? false
            : loading;
  const refreshLabel =
    tab === "stats"
      ? "刷新用户统计"
      : tab === "users"
        ? "刷新用户列表"
        : tab === "gift"
          ? "刷新送币记录"
          : tab === "intimacy"
            ? "刷新亲密度记录"
            : "刷新审核队列";
  const activeTabInfo =
    ADMIN_TAB_ITEMS.find((item) => item.id === tab) ?? ADMIN_TAB_ITEMS[0];

  const approve = async (momentId: string) => {
    setBusyId(momentId);
    try {
      await approveMoment(momentId);
      onNotice("已通过审核，好友现在可以看到这条动态");
      await load();
      onUpdated();
    } catch (error) {
      onNotice(error instanceof Error ? error.message : "审核操作失败");
    } finally {
      setBusyId(null);
    }
  };

  const reject = async (momentId: string) => {
    const reason = window.prompt(
      "下架原因（会展示给作者，可留空）",
      "内容未通过审核",
    );
    if (reason === null) return;
    setBusyId(momentId);
    try {
      await rejectMoment(momentId, reason.trim());
      onNotice("已下架这条动态");
      await load();
      onUpdated();
    } catch (error) {
      onNotice(error instanceof Error ? error.message : "审核操作失败");
    } finally {
      setBusyId(null);
    }
  };

  const resolve = async (
    reportId: string,
    action: "remove" | "ignore",
    label: string,
  ) => {
    if (
      action === "remove" &&
      !(await confirm({
        title: `确定${label}？`,
        description: "内容会立即从好友的朋友圈消失，删除后无法恢复。",
        confirmText: "删除",
        danger: true,
      }))
    ) {
      return;
    }
    setBusyId(reportId);
    try {
      await resolveModerationReport(reportId, action);
      onNotice(action === "remove" ? "已删除内容并关闭举报" : "已忽略这条举报");
      await load();
      onUpdated();
    } catch (error) {
      onNotice(error instanceof Error ? error.message : "举报处理失败");
    } finally {
      setBusyId(null);
    }
  };

  const toggleReview = async () => {
    if (!queue) return;
    try {
      const saved = await updateReviewRequired(!queue.reviewRequired);
      setQueue((previous) =>
        previous ? { ...previous, reviewRequired: saved } : previous,
      );
      onNotice(saved ? "已开启先审后发" : "已关闭先审后发");
      onUpdated();
    } catch (error) {
      onNotice(error instanceof Error ? error.message : "设置失败");
    }
  };

  const resetUserPassword = async (user: AdminUser) => {
    const demoWarning = user.demo
      ? "\n\n注意：这是演示账号，重置密码后它就不能再用验证码 123456 登录了。"
      : "";
    const confirmed = await confirm({
      title: `重置「${user.name}」的密码？`,
      description: `旧密码立即失效，已登录的设备会被强制下线。${demoWarning}`,
      confirmText: "重置密码",
      danger: true,
    });
    if (!confirmed) return;
    setBusyUserId(user.id);
    try {
      const result = await adminResetUserPassword(user.id);
      setResetResult(result);
      setCopied(false);
      setUsers((previous) =>
        previous
          ? previous.map((item) => (item.id === user.id ? result.user : item))
          : previous,
      );
      onNotice(`已重置 ${user.name} 的密码`);
    } catch (error) {
      onNotice(error instanceof Error ? error.message : "重置密码失败");
    } finally {
      setBusyUserId(null);
    }
  };

  /**
   * 给普通用户生成一次性恢复码：老账号没设密保问题、又进不了设置页时，
   * 用户可以在忘记密码页自己用这个码换新密码（管理员不知道最终密码）。
   */
  const issueRecoveryCode = async (user: AdminUser) => {
    const demoWarning = user.demo
      ? "\n\n注意：这是演示账号，用户用这个码设置密码后就不能再用验证码 123456 登录了。"
      : "";
    const confirmed = await confirm({
      title: `给「${user.name}」生成一次性恢复码？`,
      description: `旧恢复码会作废，新码只显示一次，24 小时内有效。${demoWarning}`,
      confirmText: "生成恢复码",
      danger: false,
    });
    if (!confirmed) return;
    setBusyUserId(user.id);
    try {
      const result = await adminIssueRecoveryCode(user.id);
      setRecoveryResult(result);
      setRecoveryCopied(false);
      setUsers((previous) =>
        previous
          ? previous.map((item) => (item.id === user.id ? result.user : item))
          : previous,
      );
      onNotice(`已给「${user.name}」生成一次性恢复码`);
    } catch (error) {
      onNotice(error instanceof Error ? error.message : "生成恢复码失败");
    } finally {
      setBusyUserId(null);
    }
  };

  const startEdit = (user: AdminUser) => {
    setBanTarget(null);
    setEditingUser(user);
    setEditName(user.name);
    setEditBio(user.bio);
  };

  const submitMute = async () => {
    if (!muteTarget) return;
    setBusyUserId(muteTarget.id);
    try {
      const updated = await adminSetUserMuted(muteTarget.id, true, {
        // 0 / 不传 = 永久
        minutes: muteMinutes > 0 ? muteMinutes : undefined,
        reason: muteReason.trim() || undefined,
      });
      setUsers((previous) =>
        previous
          ? previous.map((item) => (item.id === updated.id ? updated : item))
          : previous,
      );
      setMuteTarget(null);
      setMuteReason("");
      onNotice(
        updated.mutedUntil
          ? `已禁言「${updated.name}」至 ${new Date(updated.mutedUntil).toLocaleString("zh-CN", { hour12: false })}`
          : `已永久禁言「${updated.name}」`,
      );
    } catch (error) {
      onNotice(error instanceof Error ? error.message : "禁言失败");
    } finally {
      setBusyUserId(null);
    }
  };

  const unmute = async (user: AdminUser) => {
    if (
      !(await confirm({
        title: `解除「${user.name}」的禁言？`,
        description: "解除后该用户可以重新发言。",
        confirmText: "解除禁言",
        danger: false,
      }))
    ) {
      return;
    }
    setBusyUserId(user.id);
    try {
      const updated = await adminSetUserMuted(user.id, false);
      setUsers((previous) =>
        previous
          ? previous.map((item) => (item.id === updated.id ? updated : item))
          : previous,
      );
      onNotice(`已解除「${updated.name}」的禁言`);
    } catch (error) {
      onNotice(error instanceof Error ? error.message : "解除禁言失败");
    } finally {
      setBusyUserId(null);
    }
  };

  /** 管理员直接和用户开聊：建好单聊会话，然后让主界面切过去。 */
  const startChat = async (user: AdminUser) => {
    setBusyUserId(user.id);
    try {
      const result = await adminOpenChat(user.id);
      onNotice(`已打开和「${user.name}」的会话`);
      onOpenChat(result.conversationId);
    } catch (error) {
      onNotice(error instanceof Error ? error.message : "打开会话失败");
    } finally {
      setBusyUserId(null);
    }
  };

  /** 群发官方私信：给所有未封禁用户各发一条与管理员的单聊，用户可直接回复。 */
  const sendBroadcast = async (event: FormEvent) => {
    event.preventDefault();
    const content = broadcastContent.trim();
    if (!content || broadcastBusy) return;
    const preview = content.length > 40 ? `${content.slice(0, 40)}…` : content;
    if (
      !(await confirm({
        title: "群发给所有用户？",
        description: `会给所有未封禁用户各发一条与你的单聊：「${preview}」。用户可以直接回复，你会在会话列表里逐个处理。`,
        confirmText: "发送",
        danger: false,
      }))
    ) {
      return;
    }
    setBroadcastBusy(true);
    try {
      const result = await adminBroadcast(content);
      setBroadcastResult(result);
      setBroadcastContent("");
      onNotice(
        `官方消息已群发给 ${result.sent} 个用户${result.skipped ? `，跳过 ${result.skipped} 个` : ""}`,
      );
    } catch (error) {
      onNotice(error instanceof Error ? error.message : "群发失败");
    } finally {
      setBroadcastBusy(false);
    }
  };

  const saveProfile = async (event: FormEvent) => {
    event.preventDefault();
    if (!editingUser) return;
    setBusyUserId(editingUser.id);
    try {
      const updated = await adminUpdateUserProfile(
        editingUser.id,
        editName,
        editBio,
      );
      setUsers((previous) =>
        previous
          ? previous.map((item) => (item.id === updated.id ? updated : item))
          : previous,
      );
      setEditingUser(null);
      onNotice("资料已更新");
    } catch (error) {
      onNotice(error instanceof Error ? error.message : "资料更新失败");
    } finally {
      setBusyUserId(null);
    }
  };

  const copyPassword = async () => {
    if (!resetResult) return;
    try {
      await navigator.clipboard.writeText(resetResult.password);
      setCopied(true);
    } catch {
      onNotice("复制失败，请手动选中密码复制");
    }
  };

  /** 恢复码和临时密码分开记复制状态，免得一个复制成功另一个也显示「已复制」。 */
  const copyRecoveryCode = async () => {
    if (!recoveryResult) return;
    try {
      await navigator.clipboard.writeText(recoveryResult.code);
      setRecoveryCopied(true);
    } catch {
      onNotice("复制失败，请手动选中恢复码复制");
    }
  };

  const startBan = (user: AdminUser) => {
    setEditingUser(null);
    setMuteTarget(null);
    setBanMinutes(10080);
    setBanReason("");
    setBanTarget(user);
  };

  const submitBan = async () => {
    if (!banTarget) return;
    setBusyUserId(banTarget.id);
    try {
      const updated = await adminSetUserDisabled(banTarget.id, true, {
        // 0 / 不传 = 永久
        minutes: banMinutes > 0 ? banMinutes : undefined,
        reason: banReason.trim() || undefined,
      });
      setUsers((previous) =>
        previous
          ? previous.map((item) => (item.id === updated.id ? updated : item))
          : previous,
      );
      setBanTarget(null);
      setBanReason("");
      onNotice(
        updated.disabledUntil
          ? `已封禁「${updated.name}」至 ${new Date(updated.disabledUntil).toLocaleString("zh-CN", { hour12: false })}`
          : `已永久封禁「${updated.name}」`,
      );
    } catch (error) {
      onNotice(error instanceof Error ? error.message : "封禁失败");
    } finally {
      setBusyUserId(null);
    }
  };

  const unban = async (user: AdminUser) => {
    if (
      !(await confirm({
        title: `确定解封「${user.name}」？`,
        description: "解封后该用户可以重新登录并使用 Paopao。",
        confirmText: "解封",
        danger: false,
      }))
    ) {
      return;
    }
    setBusyUserId(user.id);
    try {
      const updated = await adminSetUserDisabled(user.id, false);
      setUsers((previous) =>
        previous
          ? previous.map((item) => (item.id === updated.id ? updated : item))
          : previous,
      );
      onNotice(`${user.name} 已解封`);
    } catch (error) {
      onNotice(error instanceof Error ? error.message : "操作失败");
    } finally {
      setBusyUserId(null);
    }
  };

  /** 真人 / 测试员身份：auto = 按测试号段自动识别。 */
  const changeIdentity = async (user: AdminUser, value: string) => {
    const tester = value === "auto" ? null : value === "tester";
    if (user.testerOverride === tester) return;
    setBusyUserId(user.id);
    try {
      const updated = await adminSetUserTester(user.id, tester);
      setUsers((previous) =>
        previous
          ? previous.map((item) => (item.id === updated.id ? updated : item))
          : previous,
      );
      onNotice(
        updated.testerOverride === null
          ? `「${updated.name}」身份恢复自动识别：${updated.tester ? "测试员" : "真人"}`
          : `「${updated.name}」已标为${updated.tester ? "测试员" : "真人"}`,
      );
    } catch (error) {
      onNotice(error instanceof Error ? error.message : "身份修改失败");
    } finally {
      setBusyUserId(null);
    }
  };

  const unbindUserCouple = async (user: AdminUser) => {
    if (
      !(await confirm({
        title: `解除「${user.name}」${user.partnerName ? `和「${user.partnerName}」` : ""}的关系绑定？`,
        description:
          "该用户所有模式的关系都会解除，双方都会收到系统消息。",
        confirmText: "解除绑定",
        danger: true,
      }))
    ) {
      return;
    }
    setBusyUserId(user.id);
    try {
      const updated = await adminUnbindCouple(user.id);
      setUsers((previous) =>
        previous
          ? previous.map((item) => (item.id === updated.id ? updated : item))
          : previous,
      );
      onNotice("关系绑定已解除");
    } catch (error) {
      onNotice(error instanceof Error ? error.message : "解除绑定失败");
    } finally {
      setBusyUserId(null);
    }
  };

  const clearUserMoodAction = async (user: AdminUser) => {
    if (
      !(await confirm({
        title: `清除「${user.name}」当前的心情？`,
        description: "清除后对方头像旁的心情和配文会立即消失。",
        confirmText: "清除",
        danger: true,
      }))
    ) {
      return;
    }
    setBusyUserId(user.id);
    try {
      const updated = await adminClearUserMood(user.id);
      setUsers((previous) =>
        previous
          ? previous.map((item) => (item.id === updated.id ? updated : item))
          : previous,
      );
      onNotice("心情已清除");
    } catch (error) {
      onNotice(error instanceof Error ? error.message : "清除心情失败");
    } finally {
      setBusyUserId(null);
    }
  };

  const moderationBody = (
    <div className={`moderation${variant === "page" ? " moderation-page" : ""}`}>
      {variant === "modal" && (
        <div className="moderation-topbar">
          <div className="moment-settings-tabs moderation-tabs">
            <button
              className={tab === "pending" ? "active" : ""}
              onClick={() => setTab("pending")}
            >
              <Icon name="clock" size={14} />
              待审核
              {pendingCount > 0 ? <span className="tab-badge">{pendingCount}</span> : null}
            </button>
            <button
              className={tab === "reports" ? "active" : ""}
              onClick={() => setTab("reports")}
            >
              <Icon name="flag" size={14} />
              举报
              {reportCount > 0 ? <span className="tab-badge">{reportCount}</span> : null}
            </button>
            <button
              className={tab === "stats" ? "active" : ""}
              onClick={() => setTab("stats")}
            >
              <Icon name="users" size={14} />
              用户统计
            </button>
            <button
              className={tab === "users" ? "active" : ""}
              onClick={() => setTab("users")}
            >
              <Icon name="settings" size={14} />
              用户管理
            </button>
            <button
              className={tab === "groups" ? "active" : ""}
              onClick={() => setTab("groups")}
            >
              <Icon name="users" size={14} />
              群聊
            </button>
            <button
              className={tab === "festivals" ? "active" : ""}
              onClick={() => setTab("festivals")}
            >
              <Icon name="spark" size={14} />
              节日
            </button>
            <button
              className={tab === "gift" ? "active" : ""}
              onClick={() => setTab("gift")}
              data-testid="moderation-tab-gift"
            >
              <Icon name="spark" size={14} />
              送币
            </button>
            <button
              className={tab === "intimacy" ? "active" : ""}
              onClick={() => setTab("intimacy")}
              data-testid="moderation-tab-intimacy"
            >
              <Icon name="bondHeart" size={14} />
              亲密度
            </button>
          </div>
          <button
            className="icon-btn soft"
            onClick={refreshCurrentTab}
            disabled={refreshingCurrentTab}
            aria-label={refreshLabel}
            title="刷新"
          >
            <Icon name="refresh" size={16} />
          </button>
        </div>
      )}

        {tab !== "stats" &&
          tab !== "users" &&
          tab !== "groups" &&
          tab !== "gift" &&
          tab !== "intimacy" &&
          tab !== "festivals" && (
          <div className="moderation-review-toggle">
            <span>
              先审后发
              <small>开启后图片/视频动态需审核通过后才对好友可见</small>
            </span>
            <button
              className={`moment-switch${queue?.reviewRequired ? " on" : ""}`}
              onClick={() => void toggleReview()}
              aria-label="先审后发"
              aria-pressed={Boolean(queue?.reviewRequired)}
              disabled={!queue}
            >
              <i />
            </button>
          </div>
        )}

        {loading && !queue ? (
          <p className="muted small">正在读取审核队列…</p>
        ) : null}

        {tab === "pending" && (
          <div className="moderation-list">
            {queue && queue.pending.length === 0 && (
              <div className="moderation-empty">
                <Icon name="shield" size={22} />
                <p>没有待审核的动态</p>
                <small>开启“先审后发”后，新发的图片/视频动态会出现在这里。</small>
              </div>
            )}
            {queue?.pending.map((item) => (
              <div className="moderation-card" key={item.id}>
                <div className="moderation-card-head">
                  <Avatar user={item.moment.author} size={32} />
                  <div>
                    <b>{item.moment.author.name}</b>
                    <small>{formatRelative(item.moment.createdAt)} · 待审核</small>
                  </div>
                </div>
                {item.moment.content ? (
                  <p className="moderation-text">{item.moment.content}</p>
                ) : null}
                <MomentMediaThumbs moment={item.moment} size={64} />
                {item.moment.link ? (
                  <div className="moderation-link">
                    <Icon name="link" size={13} />
                    {item.moment.link.title} · {item.moment.link.site}
                  </div>
                ) : null}
                {item.moment.location ? (
                  <div className="moderation-link">
                    <Icon name="mapPin" size={13} />
                    {item.moment.location}
                  </div>
                ) : null}
                <div className="moderation-card-actions">
                  <button
                    className="ghost-btn small"
                    onClick={() => void reject(item.moment.id)}
                    disabled={busyId === item.id}
                  >
                    <Icon name="close" size={13} />
                    下架
                  </button>
                  <button
                    className="primary-btn"
                    style={{ minHeight: 32, padding: "0 14px", fontSize: 10.5 }}
                    onClick={() => void approve(item.moment.id)}
                    disabled={busyId === item.id}
                  >
                    <Icon name="check" size={14} />
                    通过
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {tab === "reports" && (
          <div className="moderation-list">
            {queue && queue.reports.length === 0 && (
              <div className="moderation-empty">
                <Icon name="flag" size={22} />
                <p>没有待处理举报</p>
                <small>用户在动态或评论上举报后，会出现在这里。</small>
              </div>
            )}
            {queue?.reports.map((report) => (
              <div className="moderation-card" key={report.id}>
                <div className="moderation-card-head">
                  <Avatar user={report.reporter} size={32} />
                  <div>
                    <b>{report.reporter.name} 举报</b>
                    <small>
                      {formatRelative(report.createdAt)} ·{" "}
                      {report.targetType === "moment"
                        ? "动态"
                        : report.targetType === "moment_comment"
                          ? "评论"
                          : report.targetType === "message"
                            ? "消息"
                            : "用户"}
                    </small>
                  </div>
                </div>
                <p className="moderation-reason">举报原因：{report.reason}</p>
                {report.message ? (
                  <div className="moderation-target">
                    <span>
                      被举报消息 · {report.message.conversationName} ·{" "}
                      {report.message.senderName}
                    </span>
                    <p className="moderation-text">
                      {report.message.recalledAt
                        ? "（消息已撤回，内容已清空）"
                        : report.message.type === "text"
                          ? report.message.content
                          : (REPORT_MESSAGE_LABEL[report.message.type] ??
                            `[${report.message.type}]`)}
                    </p>
                  </div>
                ) : null}
                {report.moment ? (
                  <div className="moderation-target">
                    <span>
                      被举报动态 · {report.moment.author.name}
                    </span>
                    {report.moment.content ? (
                      <p className="moderation-text">{report.moment.content}</p>
                    ) : null}
                    <MomentMediaThumbs moment={report.moment} size={56} />
                  </div>
                ) : report.message ? null : (
                  <p className="muted small">原内容已不存在或不是朋友圈内容。</p>
                )}
                <div className="moderation-card-actions">
                  <button
                    className="ghost-btn small"
                    onClick={() => void resolve(report.id, "ignore", "忽略这条举报")}
                    disabled={busyId === report.id}
                  >
                    忽略
                  </button>
                  {report.targetType === "moment" ||
                  report.targetType === "moment_comment" ? (
                    <button
                      className="primary-btn danger-btn"
                      style={{ minHeight: 32, padding: "0 14px", fontSize: 10.5 }}
                      onClick={() =>
                        void resolve(report.id, "remove", "删除被举报内容")
                      }
                      disabled={busyId === report.id}
                    >
                      <Icon name="trash" size={14} />
                      删除内容
                    </button>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        )}

        {tab === "stats" && (
          <AdminStats
            stats={stats}
            loading={statsLoading}
            onRetry={() => void loadStats()}
          />
        )}

        {tab === "groups" && (
          <AdminGroupsPanel
            key={groupsVersion}
            active={open && tab === "groups"}
            onNotice={onNotice}
            onOpenChat={onOpenChat}
          />
        )}

        {tab === "festivals" && (
          <AdminFestivalsPanel
            key={festivalsVersion}
            active={open && tab === "festivals"}
            onNotice={onNotice}
          />
        )}

        {tab === "gift" && (
          <AdminCoinGift
            active={open && tab === "gift"}
            version={giftVersion}
            onNotice={onNotice}
          />
        )}

        {tab === "intimacy" && (
          <AdminIntimacy
            active={open && tab === "intimacy"}
            version={intimacyVersion}
            onNotice={onNotice}
          />
        )}

        {tab === "users" && (
          <div className="admin-users" data-testid="admin-users">
            <form
              className="admin-users-search"
              onSubmit={(event) => {
                event.preventDefault();
                void loadUsers(userQuery);
              }}
            >
              <input
                name="admin-user-search"
                value={userQuery}
                onChange={(event) => setUserQuery(event.target.value)}
                placeholder="手机号精确搜索，或昵称模糊搜索"
                aria-label="搜索用户"
              />
              <button type="submit" className="primary-btn" disabled={usersLoading}>
                <Icon name="search" size={14} />
                搜索
              </button>
            </form>

            {broadcastOpen ? (
              <form
                className="admin-users-edit"
                onSubmit={sendBroadcast}
                data-testid="admin-broadcast"
              >
                <b>群发官方消息</b>
                <label>
                  消息内容
                  <textarea
                    value={broadcastContent}
                    onChange={(event) => setBroadcastContent(event.target.value)}
                    placeholder="例如：系统出现故障，我们正在修复，稍后恢复。"
                    rows={3}
                    disabled={broadcastBusy}
                  />
                </label>
                <small>
                  给所有未封禁用户各发一条与你的单聊；用户可以直接回复，
                  你会在会话列表里逐个处理。
                </small>
                <div className="admin-users-edit-actions">
                  <button
                    type="button"
                    className="ghost-btn"
                    onClick={() => {
                      setBroadcastOpen(false);
                      setBroadcastResult(null);
                    }}
                    disabled={broadcastBusy}
                  >
                    取消
                  </button>
                  <button
                    type="submit"
                    className="primary-btn"
                    disabled={broadcastBusy || !broadcastContent.trim()}
                  >
                    <Icon name="send" size={13} />
                    {broadcastBusy ? "发送中…" : "发送给所有用户"}
                  </button>
                </div>
                {broadcastResult ? (
                  <small>
                    上次群发：成功 {broadcastResult.sent} 人
                    {broadcastResult.skipped
                      ? `，跳过 ${broadcastResult.skipped} 人`
                      : ""}
                    。
                  </small>
                ) : null}
              </form>
            ) : (
              <button
                type="button"
                className="ghost-btn"
                onClick={() => setBroadcastOpen(true)}
                data-testid="admin-broadcast-toggle"
              >
                <Icon name="send" size={13} />
                群发官方消息
              </button>
            )}

            {resetResult ? (
              <div className="admin-users-password" data-testid="admin-password-result">
                <div>
                  已重置 <b>{resetResult.user.name}</b> 的密码
                  {resetResult.temporary ? "（随机临时密码）" : "（指定的新密码）"}
                </div>
                <code>{resetResult.password}</code>
                <div className="admin-users-password-actions">
                  <button
                    type="button"
                    className="primary-btn"
                    onClick={() => void copyPassword()}
                  >
                    <Icon name="copy" size={13} />
                    {copied ? "已复制" : "复制密码"}
                  </button>
                  <button
                    type="button"
                    className="ghost-btn"
                    onClick={() => setResetResult(null)}
                  >
                    关闭
                  </button>
                </div>
                <small>
                  只显示这一次；旧密码和旧登录态已经失效，请把新密码转告对方。
                </small>
              </div>
            ) : null}

            {recoveryResult ? (
              <div
                className="admin-users-password"
                data-testid="admin-recovery-code-result"
              >
                <div>
                  已给 <b>{recoveryResult.user.name}</b> 生成一次性恢复码
                </div>
                <code style={{ fontSize: 18, letterSpacing: "0.08em" }}>
                  {recoveryResult.code}
                </code>
                <div className="admin-users-password-actions">
                  <button
                    type="button"
                    className="primary-btn"
                    onClick={() => void copyRecoveryCode()}
                  >
                    <Icon name="copy" size={13} />
                    {recoveryCopied ? "已复制" : "复制恢复码"}
                  </button>
                  <button
                    type="button"
                    className="ghost-btn"
                    onClick={() => setRecoveryResult(null)}
                  >
                    关闭
                  </button>
                </div>
                <small>
                  到期时间：
                  {new Date(recoveryResult.expiresAt).toLocaleString("zh-CN", {
                    hour12: false,
                  })}
                </small>
                <small>
                  只显示这一次；请发给对方，让对方在登录页「忘记密码 →
                  恢复码」里输入。旧恢复码已作废。
                </small>
              </div>
            ) : null}

            {editingUser ? (
              <form className="admin-users-edit" onSubmit={saveProfile}>
                <b>编辑「{editingUser.name}」的资料</b>
                <label>
                  昵称
                  <input
                    value={editName}
                    onChange={(event) => setEditName(event.target.value)}
                    maxLength={20}
                    placeholder="1-20 个字"
                  />
                </label>
                <label>
                  签名
                  <input
                    value={editBio}
                    onChange={(event) => setEditBio(event.target.value)}
                    maxLength={60}
                    placeholder="60 个字以内"
                  />
                </label>
                <div className="admin-users-edit-actions">
                  <button
                    type="button"
                    className="ghost-btn"
                    onClick={() => setEditingUser(null)}
                    disabled={busyUserId === editingUser.id}
                  >
                    取消
                  </button>
                  <button
                    type="submit"
                    className="primary-btn"
                    disabled={busyUserId === editingUser.id}
                  >
                    {busyUserId === editingUser.id ? "保存中…" : "保存"}
                  </button>
                </div>
              </form>
            ) : null}

            {muteTarget ? (
              <form
                className="admin-users-edit"
                onSubmit={(event) => {
                  event.preventDefault();
                  void submitMute();
                }}
              >
                <b>禁言「{muteTarget.name}」</b>
                <label>
                  时长
                  <select
                    value={muteMinutes}
                    onChange={(event) => setMuteMinutes(Number(event.target.value))}
                  >
                    <option value={60}>1 小时</option>
                    <option value={1440}>1 天</option>
                    <option value={10080}>7 天</option>
                    <option value={0}>永久（手动解除）</option>
                  </select>
                </label>
                <label>
                  原因（对方发消息时会看到，可留空）
                  <input
                    value={muteReason}
                    onChange={(event) => setMuteReason(event.target.value)}
                    maxLength={80}
                    placeholder="例如：刷屏、骂人"
                  />
                </label>
                <small className="muted">
                  禁言只拦发消息：对方还能登录、看历史、收消息；到期自动解除。
                </small>
                <div className="admin-users-edit-actions">
                  <button
                    type="button"
                    className="ghost-btn"
                    onClick={() => setMuteTarget(null)}
                    disabled={busyUserId === muteTarget.id}
                  >
                    取消
                  </button>
                  <button
                    type="submit"
                    className="primary-btn danger-btn"
                    disabled={busyUserId === muteTarget.id}
                  >
                    {busyUserId === muteTarget.id ? "处理中…" : "确定禁言"}
                  </button>
                </div>
              </form>
            ) : null}

            {banTarget ? (
              <form
                className="admin-users-edit"
                onSubmit={(event) => {
                  event.preventDefault();
                  void submitBan();
                }}
              >
                <b>封禁「{banTarget.name}」</b>
                <label>
                  时长
                  <select
                    value={banMinutes}
                    onChange={(event) => setBanMinutes(Number(event.target.value))}
                  >
                    <option value={60}>1 小时</option>
                    <option value={1440}>1 天</option>
                    <option value={10080}>1 周</option>
                    <option value={43200}>1 个月（30 天）</option>
                    <option value={0}>永久（手动解封）</option>
                  </select>
                </label>
                <label>
                  原因（对方登录时会看到，可留空）
                  <input
                    value={banReason}
                    onChange={(event) => setBanReason(event.target.value)}
                    maxLength={80}
                    placeholder="例如：发布违规内容"
                  />
                </label>
                <small className="muted">
                  封禁后对方会被强制下线、旧登录立即失效；到期自动解封，解封后可以正常登录。
                </small>
                <div className="admin-users-edit-actions">
                  <button
                    type="button"
                    className="ghost-btn"
                    onClick={() => setBanTarget(null)}
                    disabled={busyUserId === banTarget.id}
                  >
                    取消
                  </button>
                  <button
                    type="submit"
                    className="primary-btn danger-btn"
                    disabled={busyUserId === banTarget.id}
                  >
                    {busyUserId === banTarget.id ? "处理中…" : "确定封禁"}
                  </button>
                </div>
              </form>
            ) : null}

            {usersLoading && !users ? (
              <p className="muted small">正在读取用户…</p>
            ) : null}

            {users === null && !usersLoading ? (
              <div className="moderation-empty">
                <Icon name="users" size={22} />
                <p>用户列表加载失败</p>
                <small>服务器可能正在重启，面板每 15 秒自动重试一次。</small>
                <button
                  className="ghost-btn small"
                  onClick={() => void loadUsers(appliedQueryRef.current)}
                >
                  <Icon name="refresh" size={13} />
                  立即重试
                </button>
              </div>
            ) : null}

            {users && users.length === 0 && !usersLoading ? (
              <div className="moderation-empty">
                <Icon name="users" size={22} />
                <p>没有找到用户</p>
                <small>手机号需要完整 11 位；昵称支持模糊搜索。</small>
              </div>
            ) : null}

            {users && users.length > 0 ? (
              <p className="muted small admin-users-meta" data-testid="admin-users-meta">
                {appliedQuery
                  ? `匹配 ${usersTotal} 个 · 已加载 ${users.length} 个`
                  : `共 ${usersTotal} 个账号 · 已加载 ${users.length} 个`}
                {usersAt
                  ? ` · 更新于 ${new Date(usersAt).toLocaleTimeString("zh-CN", { hour12: false })}`
                  : ""}
              </p>
            ) : null}

            <div className="admin-users-list">
              {users?.map((user) => (
                <div className="admin-users-row" key={user.id}>
                  <span
                    className="admin-users-avatar"
                    data-tint={avatarTint(user.avatarColor)}
                  >
                    {user.name.slice(0, 1)}
                  </span>
                  <div className="admin-users-main">
                    <b>
                      {user.name}
                      {user.isAdmin ? (
                        <i className="admin-users-tag admin">管理员</i>
                      ) : null}
                      {user.demo ? (
                        <i className="admin-users-tag demo">演示</i>
                      ) : user.isAdmin ? null : (
                        <i
                          className={`admin-users-tag ${user.tester ? "tester" : "real"}`}
                          title={
                            user.testerOverride === null
                              ? "按测试号段自动识别，可在右侧「身份」里改成真人"
                              : "管理员手动标记"
                          }
                        >
                          {user.tester ? "测试员" : "真人"}
                          {user.testerOverride === null && user.tester
                            ? " · 自动"
                            : ""}
                        </i>
                      )}
                      {user.disabled ? (
                        <i className="admin-users-tag disabled">已封禁</i>
                      ) : null}
                      {user.muted ? (
                        <i className="admin-users-tag muted">已禁言</i>
                      ) : null}
                      {user.online ? (
                        <i className="admin-users-tag online">在线</i>
                      ) : null}
                      <i className="admin-users-tag">
                        {user.hasPassword ? "已设密码" : "验证码登录"}
                      </i>
                      {user.partnerName ? (
                        <i className="admin-users-tag">
                          关系 · {user.partnerName}
                        </i>
                      ) : null}
                      {user.hasMood ? (
                        <i className="admin-users-tag">有心情</i>
                      ) : null}
                    </b>
                    <small>
                      {user.phone} · {formatRelative(user.createdAt)}加入
                    </small>
                    <small
                      className={`admin-users-bio${user.disabled || user.muted ? " admin-users-status" : ""}`}
                    >
                      {user.disabled
                        ? `封禁${
                            user.disabledUntil
                              ? `至 ${new Date(user.disabledUntil).toLocaleString("zh-CN", { hour12: false })}`
                              : "（永久）"
                          }${user.disabledReason ? ` · ${user.disabledReason}` : ""}`
                        : user.muted
                          ? `禁言${user.mutedUntil ? `至 ${new Date(user.mutedUntil).toLocaleString("zh-CN", { hour12: false })}` : "（永久）"}${user.mutedReason ? ` · ${user.mutedReason}` : ""}`
                          : user.bio || "（没有签名）"}
                    </small>
                  </div>
                  <div className="admin-users-actions">
                    {user.isAdmin ? (
                      <span className="muted small">
                        管理员账号请用服务器脚本管理
                      </span>
                    ) : (
                      <>
                        {user.demo ? null : (
                          <label
                            className="admin-users-identity"
                            title="真人 / 测试员：测试员账号不计入「加入人数」统计"
                          >
                            身份
                            <select
                              value={
                                user.testerOverride === null
                                  ? "auto"
                                  : user.testerOverride
                                    ? "tester"
                                    : "real"
                              }
                              onChange={(event) =>
                                void changeIdentity(user, event.target.value)
                              }
                              disabled={busyUserId === user.id}
                            >
                              <option value="auto">
                                自动（{user.tester ? "测试员" : "真人"}）
                              </option>
                              <option value="real">真人</option>
                              <option value="tester">测试员</option>
                            </select>
                          </label>
                        )}
                        <button
                          type="button"
                          onClick={() => void startChat(user)}
                          disabled={busyUserId === user.id}
                        >
                          <Icon name="message" size={12} />
                          发消息
                        </button>
                        <button
                          type="button"
                          className="danger"
                          onClick={() => void resetUserPassword(user)}
                          disabled={busyUserId === user.id}
                        >
                          重置密码
                        </button>
                        <button
                          type="button"
                          data-testid="admin-issue-recovery-code"
                          onClick={() => void issueRecoveryCode(user)}
                          disabled={busyUserId === user.id}
                        >
                          生成恢复码
                        </button>
                        <button
                          type="button"
                          onClick={() => startEdit(user)}
                          disabled={busyUserId === user.id}
                        >
                          编辑资料
                        </button>
                        <button
                          type="button"
                          className={user.muted ? "" : "danger"}
                          onClick={() => {
                            if (user.muted) {
                              void unmute(user);
                              return;
                            }
                            setMuteMinutes(1440);
                            setMuteReason("");
                            setBanTarget(null);
                            setMuteTarget(user);
                          }}
                          disabled={busyUserId === user.id}
                        >
                          {user.muted ? "解除禁言" : "禁言"}
                        </button>
                        <button
                          type="button"
                          className={user.disabled ? "" : "danger"}
                          onClick={() => {
                            if (user.disabled) {
                              void unban(user);
                              return;
                            }
                            startBan(user);
                          }}
                          disabled={busyUserId === user.id}
                        >
                          {user.disabled ? "解封" : "封禁"}
                        </button>
                        {user.partnerName ? (
                          <button
                            type="button"
                            className="danger"
                            onClick={() => void unbindUserCouple(user)}
                            disabled={busyUserId === user.id}
                          >
                            解除关系
                          </button>
                        ) : null}
                        {user.hasMood ? (
                          <button
                            type="button"
                            onClick={() => void clearUserMoodAction(user)}
                            disabled={busyUserId === user.id}
                          >
                            清除心情
                          </button>
                        ) : null}
                      </>
                    )}
                  </div>
                </div>
              ))}
            </div>

            {users && users.length < usersTotal ? (
              <button
                type="button"
                className="ghost-btn admin-users-more"
                onClick={() =>
                  void loadUsers(appliedQueryRef.current, {
                    append: true,
                    offset: users.length,
                  })
                }
                disabled={usersLoadingMore}
              >
                {usersLoadingMore
                  ? "加载中…"
                  : `加载更多（还有 ${usersTotal - users.length} 个）`}
              </button>
            ) : null}
          </div>
        )}
    </div>
  );

  if (variant === "page") {
    return (
      <main className="admin-workbench" data-testid="admin-workbench">
        <header className="admin-workbench-head">
          <button
            type="button"
            className="admin-workbench-back"
            onClick={onClose}
            aria-label="返回聊天"
            title="返回聊天"
          >
            <Icon name="back" size={17} />
            <span>返回聊天</span>
          </button>
          <div className="admin-workbench-title">
            <span className="admin-workbench-eyebrow">ADMIN CONSOLE</span>
            <h1>审核工作台</h1>
            <p>审核员视角 · 待审核、举报、用户与亲密度管理</p>
          </div>
          <div className="admin-workbench-actions">
            <button
              type="button"
              className={`admin-kpi${tab === "pending" ? " active" : ""}`}
              onClick={() => setTab("pending")}
              aria-label={`待审核 ${pendingCount} 条，点击查看`}
              title="待审核"
            >
              <b>{pendingCount}</b>
              <span>待审核</span>
            </button>
            <button
              type="button"
              className={`admin-kpi danger${tab === "reports" ? " active" : ""}`}
              onClick={() => setTab("reports")}
              aria-label={`举报 ${reportCount} 条，点击查看`}
              title="举报"
            >
              <b>{reportCount}</b>
              <span>举报</span>
            </button>
            <button
              type="button"
              className="icon-btn soft admin-workbench-refresh"
              onClick={refreshCurrentTab}
              disabled={refreshingCurrentTab}
              aria-label={refreshLabel}
              title={refreshLabel}
            >
              <Icon name="refresh" size={16} />
            </button>
          </div>
        </header>

        <div className="admin-workbench-body">
          <nav className="admin-workbench-nav" aria-label="审核功能">
            {ADMIN_TAB_ITEMS.map((item) => {
              const count =
                item.id === "pending"
                  ? pendingCount
                  : item.id === "reports"
                    ? reportCount
                    : 0;
              return (
                <button
                  key={item.id}
                  type="button"
                  className={`admin-nav-item${tab === item.id ? " active" : ""}`}
                  onClick={() => setTab(item.id)}
                  aria-current={tab === item.id ? "page" : undefined}
                  data-testid={`admin-nav-${item.id}`}
                >
                  <span className="admin-nav-icon" aria-hidden="true">
                    <Icon name={item.icon} size={16} />
                  </span>
                  <span className="admin-nav-text">
                    <b>{item.label}</b>
                    <small>{item.hint}</small>
                  </span>
                  {count > 0 ? (
                    <span
                      className={`admin-nav-count${item.id === "reports" ? " danger" : ""}`}
                    >
                      {count > 99 ? "99+" : count}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </nav>

          <section
            className="admin-workbench-content"
            aria-label={activeTabInfo.label}
          >
            <div className="admin-workbench-content-inner">
              <header className="admin-content-head">
                <div>
                  <h2>{activeTabInfo.label}</h2>
                  <p>{activeTabInfo.hint}</p>
                </div>
              </header>
              {moderationBody}
            </div>
          </section>
        </div>
      </main>
    );
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="审核中心"
      subtitle="加入人数、用户管理与审核处置"
      width="lg"
    >
      {moderationBody}
    </Modal>
  );
}
