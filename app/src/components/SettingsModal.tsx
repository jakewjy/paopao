import { useEffect, useRef, useState } from "react";
import {
  changePassword,
  deleteAccount,
  fetchSecurityQuestions,
  listBlockedUsers,
  savePokeSuffix,
  saveSecurityQuestions,
  unblockUser,
  updateProfile,
  uploadAvatar,
} from "../api.ts";
import { getAsrFeature, getAsrLang, languageLabel, setAsrLang } from "../asr.ts";
import {
  getTranslateAuto,
  getTranslateTarget,
  setTranslateAuto,
  setTranslateTarget,
  translateTargetLabel,
} from "../translate.ts";
import { TRANSLATE_TARGET_OPTIONS } from "../../../shared/aiTranslate.ts";
import {
  getNotificationState,
  isDesktopApp,
  notificationPermission,
  openNotificationSystemSettings,
  requestWebNotificationPermission,
  sendTestNotification,
  type NotifyPrefs,
  type NotifyState,
} from "../notifications.ts";
import {
  disablePush,
  enablePush,
  getPushState,
  pushNeedsHomeScreenInstall,
  pushUnsupportedReason,
  sendTestPush,
  type PushState,
} from "../push.ts";
import type {
  CoinSummary,
  PresetSecurityQuestion,
  SecurityLimits,
  SecurityQuestion,
  SecurityQuestionMode,
  User,
} from "../types.ts";
import { formatMoodRemaining } from "../utils.ts";
import {
  POKE_SUFFIX_MAX,
  POKE_SUFFIX_PLACEHOLDER,
} from "../../../shared/pokes.ts";
import {
  getStoredFamiliarScale,
  setFamiliarScale,
  subscribeFamiliarScale,
  type FamiliarScale,
} from "../familiarScale.ts";
import { AppearanceControl, useAppearance } from "./AppearanceControl";
import { ThemeControl, useTheme } from "./ThemeControl";
import { bubbleSkinLabel, useBubbleStyle } from "../bubbleStyle";
import {
  chatBackgroundImageUrl,
  chatBackgroundLabel,
  useChatBackground,
} from "../chatBackground";
import { THEMES } from "../themes";
import { deviceDiagnostics } from "../device.ts";
import { useDevice } from "../hooks/useDevice";
import { Avatar } from "./Avatar";
import { Icon } from "./Icon";
import { LoginDevicesPanel } from "./LoginDevicesPanel";
import { InstallShortcut } from "./InstallShortcut";
import { MessageSoundModal } from "./MessageSoundModal";
import { listMessageSounds } from "../messageSounds.ts";
import { formatCombo, isComposingEvent } from "../shortcuts.ts";
import { Modal } from "./Modal";
import { useActiveMood } from "./MoodChip";
import { listAccounts } from "../accounts.ts";
import { BUILD_ID } from "../version.ts";

type Props = {
  open: boolean;
  me: User;
  onClose: () => void;
  onLogout: () => void;
  onDeleted: () => void;
  onNotice: (text: string) => void;
  onProfileUpdated: (user: User) => void;
  onOpenMood: () => void;
  onOpenNearby: () => void;
  /** 打开「聊天样式」面板。 */
  onOpenChatStyle: () => void;
  /** 打开「聊天背景」面板（所有聊天的默认背景）。 */
  onOpenChatBackground: () => void;
  /** 打开键盘快捷键帮助面板。 */
  onOpenShortcuts: () => void;
  /** 打开「切换账号」弹窗（多账号切换）。 */
  onOpenAccountSwitch: () => void;
  /** 黑名单变更（解除拉黑成功）后通知 App 重新拉 bootstrap，聊天页横幅 / 输入锁定才能跟着更新。 */
  onBlockedChanged: () => void;
  /** 打开桌面宠物「小泡泡」的设置卡（入口交给宠物自己处理，隐藏时先显形）。 */
  onOpenPetSettings: () => void;
  /** 金币总览：余额 / 币名 / 形象名；null = 还没加载出来。 */
  coinSummary: CoinSummary | null;
  /** 打开金币中心（签到、任务、命名、明细都在那边）。 */
  onOpenCoinCenter: () => void;
  /** 打开小程序里的游戏商店（用金币解锁付费游戏）。 */
  onOpenCoinShop: () => void;
  notifyPrefs: NotifyPrefs;
  onNotifyPrefsChange: (patch: Partial<NotifyPrefs>) => void;
  /** 好友专属拍一拍文案的条数（设置页摘要用；App 登录后拉取）。 */
  pokeOverrideCount?: number;
  /**
   * 改密 / 设置密码成功后的新会话 token。
   * 服务端会把旧 token 全部作废（其它设备立即掉线），同时给当前设备签发新 token；
   * App 必须写回本地，否则当前设备也会被踢回登录页。
   */
  onSessionToken?: (token: string, user: User) => void;
};

/**
 * 极速接通（方案 B 预连接）的本地开关 key。
 * useCall.ts 读同一个 key：值是 "safe" → 安全模式（接听前不交换候选）；
 * 没有这个 key（或其它值）→ 默认的预连接模式。
 */
const CALL_MODE_KEY = "paopao:call-mode";

/** 默认开启；只有显式存了 "safe" 才是关闭。 */
function readFastCallMode(): boolean {
  try {
    return window.localStorage.getItem(CALL_MODE_KEY) !== "safe";
  } catch {
    // 隐私模式下读不到 localStorage，按默认开启处理。
    return true;
  }
}

/**
 * L-03：设置搜索的同义词表。
 *
 * 用户通常按「想做什么」搜索（通知 / 密码 / 注销…），但开关文案未必带这个词
 * （比如通知相关的开关叫「消息提醒」、注销的按钮叫「退出登录」）。这里把常见
 * 意图词扩成一组界面里真实出现的词，搜索时它们任一命中都算这组匹配；
 * 多个关键词之间仍然是 AND（都要各自命中）。
 */
const SETTINGS_SEARCH_ALIASES: Record<string, string[]> = {
  通知: ["提醒", "推送", "铃声", "震动", "消息"],
  提醒: ["通知", "推送", "消息"],
  消息: ["通知", "提醒", "免打扰"],
  密码: ["登录", "验证码", "密保"],
  登录: ["密码", "账号", "验证码"],
  账号: ["登录", "切换", "退出", "注销"],
  主题: ["外观", "深色", "浅色", "皮肤", "背景"],
  外观: ["主题", "深色", "浅色", "皮肤"],
  深色: ["外观", "主题"],
  浅色: ["外观", "主题"],
  注销: ["删除", "退出登录", "退出"],
  删除: ["注销", "清除"],
  退出: ["注销", "切换账号"],
  隐私: ["附近", "位置", "已读", "黑名单", "拉黑"],
  附近: ["位置", "定位", "隐私"],
  黑名单: ["拉黑", "屏蔽"],
  设备: ["屏幕", "分辨率", "安装", "本机"],
  安装: ["程序坞", "桌面", "设备"],
  键盘: ["快捷键", "ctrl", "⌘"],
  快捷键: ["键盘", "ctrl", "⌘"],
  语音: ["转文字", "识别", "麦克风"],
  翻译: ["语言", "译文", "英文", "中译", "英译", "自动"],
  金币: ["泡泡币", "形象", "余额"],
  宠物: ["小泡泡", "悬浮", "3D", "桌宠", "骷髅", "小骸"],
  关系: ["情侣", "恋爱", "绑定"],
  朋友圈: ["动态", "分组", "提醒"],
  已读: ["回执", "隐私"],
};

/** L-03：把搜索词展开成同义词组；空搜索返回 []（= 不筛选）。 */
function settingsSearchGroups(query: string): string[][] {
  return query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => [...new Set([word, ...(SETTINGS_SEARCH_ALIASES[word] ?? [])])]);
}

/** L-03：一处设置（整组文本 + 额外关键词）是否命中所有搜索词。 */
function settingsTextMatches(text: string, groups: string[][]): boolean {
  if (groups.length === 0) return true;
  const haystack = text.toLowerCase();
  return groups.every((variants) =>
    variants.some((variant) => haystack.includes(variant.toLowerCase())),
  );
}

function squareAvatar(file: File): Promise<Blob> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      const side = Math.min(image.naturalWidth, image.naturalHeight);
      const sx = (image.naturalWidth - side) / 2;
      const sy = (image.naturalHeight - side) / 2;
      const size = 512;
      const canvas = document.createElement("canvas");
      canvas.width = size;
      canvas.height = size;
      const context = canvas.getContext("2d");
      if (!context) {
        URL.revokeObjectURL(url);
        resolve(file);
        return;
      }
      context.fillStyle = "#f2f2f7";
      context.fillRect(0, 0, size, size);
      context.drawImage(image, sx, sy, side, side, 0, 0, size, size);
      canvas.toBlob(
        (blob) => {
          URL.revokeObjectURL(url);
          resolve(blob ?? file);
        },
        "image/jpeg",
        0.9,
      );
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(file);
    };
    image.src = url;
  });
}

export function SettingsModal({
  open,
  me,
  onClose,
  onLogout,
  onDeleted,
  onNotice,
  onProfileUpdated,
  onOpenMood,
  onOpenNearby,
  onOpenShortcuts,
  onOpenChatStyle,
  onOpenChatBackground,
  onOpenAccountSwitch,
  onBlockedChanged,
  onOpenPetSettings,
  coinSummary,
  onOpenCoinCenter,
  onOpenCoinShop,
  notifyPrefs,
  onNotifyPrefsChange,
  pokeOverrideCount,
  onSessionToken,
}: Props) {  const device = useDevice();
  const deviceIcon =
    device.kind === "phone"
      ? "smartphone"
      : device.kind === "tablet"
        ? "tablet"
        : "monitor";
  const [appearance] = useAppearance();
  /** 跨设备互动：当前账号的在线设备数（从服务端 /api/devices 拿） */
  const [deviceCount, setDeviceCount] = useState<number | null>(null);
  useEffect(() => {
    if (!open) return;
    let mounted = true;
    fetch("/api/devices", { credentials: "include" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!mounted) return;
        setDeviceCount(data?.count ?? null);
      })
      .catch(() => {
        if (mounted) setDeviceCount(null);
      });
    // 每 15 秒刷新一次（多设备互动的基础）
    const t = window.setInterval(() => {
      fetch("/api/devices", { credentials: "include" })
        .then((r) => r.ok ? r.json() : null)
        .then((data) => {
          if (!mounted) return;
          setDeviceCount(data?.count ?? null);
        })
        .catch(() => { /* 静默忽略 */ });
    }, 15_000);
    return () => {
      mounted = false;
      window.clearInterval(t);
    };
  }, [open]);
  // 关怀 / 大字号：先把状态种到 <html data-familiar-size>，CSS 覆盖层跟着切换；
  // 选择写进 localStorage，刷新 / 重开桌面版都保留。
  const [familiarScale, setFamiliarScaleState] = useState<FamiliarScale>(
    () => getStoredFamiliarScale(),
  );
  const chooseFamiliarScale = (next: FamiliarScale) => {
    setFamiliarScale(next);
    setFamiliarScaleState(next);
  };
  // 另一个标签页改了字号：分段控件的选中态跟着更新（storage 事件由 familiarScale 分发）。
  useEffect(
    () => subscribeFamiliarScale(() => setFamiliarScaleState(getStoredFamiliarScale())),
    [],
  );
  const appearanceIcon =
    appearance === "dark" ? "moon" : appearance === "light" ? "sun" : "monitor";
  const theme = useTheme();
  const themeDef = THEMES.find((item) => item.id === theme) ?? THEMES[0];
  const bubbleStyle = useBubbleStyle();
  const chatBackground = useChatBackground();
  const chatBackgroundThumb = chatBackgroundImageUrl(chatBackground, chatBackground.global);
  const chatBackgroundName = chatBackgroundLabel(chatBackground, chatBackground.global);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState(me.name);
  const [bio, setBio] = useState(me.bio);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [profileBusy, setProfileBusy] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);
  // 拍一拍自定义内容（被拍后缀，微信式「朋友拍了拍我的____」）。
  const [pokeSuffixOpen, setPokeSuffixOpen] = useState(false);
  const [pokeSuffixDraft, setPokeSuffixDraft] = useState(me.pokeSuffix ?? "");
  const [pokeSuffixBusy, setPokeSuffixBusy] = useState(false);
  const [pokeSuffixError, setPokeSuffixError] = useState<string | null>(null);
  const [pokeSuffixHint, setPokeSuffixHint] = useState<string | null>(null);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [passwordHint, setPasswordHint] = useState<string | null>(null);
  // 密保问题：每位用户可以设自己那一套，预设题至少 3 道、自己出题至少 1 道。
  // 黑名单：以前拉黑后没有任何解除入口，等于永久拉黑；这里补列表与「解除」。
  const [blockedUsers, setBlockedUsers] = useState<User[]>([]);
  const [blockedOpen, setBlockedOpen] = useState(false);
  const [blockedLoading, setBlockedLoading] = useState(false);
  const [blockedError, setBlockedError] = useState<string | null>(null);
  const [securityOpen, setSecurityOpen] = useState(false);
  const [securityLoading, setSecurityLoading] = useState(false);
  const [securitySaving, setSecuritySaving] = useState(false);
  const [securityError, setSecurityError] = useState<string | null>(null);
  const [securityHint, setSecurityHint] = useState<string | null>(null);
  const [securityMode, setSecurityMode] = useState<SecurityQuestionMode>("preset");
  const [securityExisting, setSecurityExisting] = useState<SecurityQuestion[]>([]);
  const [securityPresets, setSecurityPresets] = useState<PresetSecurityQuestion[]>([]);
  const [securityLimits, setSecurityLimits] = useState<SecurityLimits | null>(null);
  const [presetAnswers, setPresetAnswers] = useState<Record<string, string>>({});
  const [customRows, setCustomRows] = useState<Array<{ prompt: string; answer: string }>>([
    { prompt: "", answer: "" },
  ]);
  const [notifyBusy, setNotifyBusy] = useState(false);
  const [notifyHint, setNotifyHint] = useState<string | null>(null);
  // 自定义新消息提示音：面板开关 + 当前选中提示音的显示名（文件存在 IndexedDB）。
  const [soundPickerOpen, setSoundPickerOpen] = useState(false);
  const [messageSoundName, setMessageSoundName] = useState<string | null>(null);
  const [systemStatus, setSystemStatus] = useState<NotifyState | null>(null);
  const [asrLang, setAsrLangState] = useState(getAsrLang);
  const asrFeature = getAsrFeature();
  const chooseAsrLang = (lang: string) => {
    setAsrLang(lang);
    setAsrLangState(lang);
  };
  const [translateTarget, setTranslateTargetState] = useState(getTranslateTarget);
  const [translateAuto, setTranslateAutoState] = useState(getTranslateAuto);
  const chooseTranslateTarget = (target: string) => {
    setTranslateTarget(target as Parameters<typeof setTranslateTarget>[0]);
    setTranslateTargetState(target as Parameters<typeof setTranslateTarget>[0]);
    window.dispatchEvent(new CustomEvent("paopao:translate-settings-changed"));
  };
  const toggleTranslateAuto = (enabled: boolean) => {
    setTranslateAuto(enabled);
    setTranslateAutoState(enabled);
    window.dispatchEvent(new CustomEvent("paopao:translate-settings-changed"));
  };
  const [webPermission, setWebPermission] = useState<string>(() =>
    isDesktopApp() ? "granted" : notificationPermission(),
  );
  // 离线提醒（Web Push）：浏览器推送订阅状态 + 开关/测试按钮的进行中状态。
  const [pushState, setPushState] = useState<PushState>({
    supported: false,
    permission: "unsupported",
    subscribed: false,
    enabled: false,
  });
  const [pushBusy, setPushBusy] = useState(false);
  const [pushTestBusy, setPushTestBusy] = useState(false);
  const [pushHint, setPushHint] = useState<string | null>(null);
  // 极速接通（方案 B 预连接）开关：默认开；localStorage 里 "safe" 表示关闭。
  const [fastCall, setFastCall] = useState<boolean>(readFastCallMode);
  const [fastCallHint, setFastCallHint] = useState<string | null>(null);
  const avatarInputRef = useRef<HTMLInputElement>(null);
  // ---- L-03：设置分组标题 + 搜索 + 回到顶部 ----
  // 只在现有 JSX 上插入搜索框/小标题/浮标，不重排设置组、不改任何开关的行为；
  // 过滤用 hidden 属性切显隐（先算命中再切，避免 innerText 拿不到被隐藏节点的文字）。
  const [settingsFilter, setSettingsFilter] = useState("");
  const [settingsMatchCount, setSettingsMatchCount] = useState(0);
  const [settingsBackTopVisible, setSettingsBackTopVisible] = useState(false);
  const settingsSearchRef = useRef<HTMLDivElement>(null);
  const settingsSearchInputRef = useRef<HTMLInputElement>(null);
  const settingsBodyRef = useRef<HTMLElement | null>(null);
  /** .settings-main 容器：真正的 section-title / settings-group 直接父容器 */
  const settingsMainRef = useRef<HTMLElement | null>(null);
  /** sidebar 当前高亮哪个 section（滚动时同步、点击导航时切换） */
  const [settingsActiveSection, setSettingsActiveSection] = useState<string>("profile");
  /** pin 住某个 section 只显示它的内容（macOS Settings 交互模式）；null = 全部显示 */
  const [settingsPinnedSection, setSettingsPinnedSection] = useState<string | null>(null);
  /** 点击 sidebar 后平滑滚动时抑制 scroll-spy（避免滚动过程中高亮乱跳） */
  const settingsScrollSpying = useRef(true);
  /** 点了「回到顶部」后在滚动结束前别因为 scrollTop 还大于一屏又把按钮弹回来。 */
  const settingsBackTopPending = useRef(false);
  const myMood = useActiveMood(me.mood);

  const desktopApp = isDesktopApp();

  useEffect(() => {
    // Reset on both close and open so a previous confirmation never flashes
    // back when the modal is opened again.
    setConfirmDelete(false);
    setError(null);
    setBusy(false);
    setAvatarBusy(false);
    setProfileBusy(false);
    setNotifyBusy(false);
    setNotifyHint(null);
    setSoundPickerOpen(false);
    // L-03：每次打开设置都回到「无搜索、顶部」的状态，残留的过滤/浮标不跨次出现。
    setSettingsFilter("");
    setSettingsMatchCount(0);
    setSettingsBackTopVisible(false);
    settingsBackTopPending.current = false;
    // L-04：每次打开设置都回到「无 pin 高亮、无 section 过滤」状态。
    setSettingsPinnedSection(null);
    setSettingsActiveSection("profile");
    setPushBusy(false);
    setPushTestBusy(false);
    setPushHint(null);
    setFastCall(readFastCallMode());
    setFastCallHint(null);
    setSystemStatus(null);
    setWebPermission(desktopApp ? "granted" : notificationPermission());
    if (desktopApp) {
      void getNotificationState()
        .then((state) => setSystemStatus(state))
        .catch(() => undefined);
    }
    setName(me.name);
    setBio(me.bio);
    setProfileError(null);
    setPokeSuffixOpen(false);
    setPokeSuffixDraft(me.pokeSuffix ?? "");
    setPokeSuffixBusy(false);
    setPokeSuffixError(null);
    setPokeSuffixHint(null);
    setPasswordOpen(false);
    setCurrentPassword("");
    setNewPassword("");
    setConfirmPassword("");
    setPasswordBusy(false);
    setPasswordError(null);
    setPasswordHint(null);
    // Only re-initialize when the modal opens, not when an avatar upload
    // updates `me` while the user is editing the form.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // L-03：按搜索词过滤现有设置组。
  // 只切 hidden、不删节点也不重排，所以清空搜索后页面结构 100% 恢复原样；
  // 分组标题本身也参与搜索（搜「外观」能直接命中「外观与聊天」分区，整组展开）。
  useEffect(() => {
    if (!open) return;
    const body = settingsSearchRef.current?.closest<HTMLElement>(".modal-body") ?? null;
    settingsBodyRef.current = body;
    const main = body?.querySelector<HTMLElement>(".settings-main") ?? null;
    settingsMainRef.current = main;
    if (!body || !main) return;
    const items = [
      ...main.querySelectorAll<HTMLElement>(
        ":scope > .settings-group, :scope > .settings-profile, :scope > .settings-edit, " +
          ":scope > .settings-actions",
      ),
    ];
    // 脚注 / 安装卡是「说明与推荐」，不算一项设置：有搜索词时一律收起。
    const extras = [
      ...main.querySelectorAll<HTMLElement>(
        ":scope > .settings-footnote, :scope > [data-settings-aux]",
      ),
    ];
    const titles = [
      ...main.querySelectorAll<HTMLElement>(":scope > .settings-section-title"),
    ];
    const groups = settingsSearchGroups(settingsFilter);
    const active = groups.length > 0;
    // 先把所有命中算完再切 hidden：元素一旦隐藏，innerText 会拿不到排版文本。
    const hits = items.map((item) =>
      settingsTextMatches(
        `${item.innerText || ""} ${item.dataset.settingsKeywords ?? ""}`,
        groups,
      ),
    );
    // 1) 先算每个分组标题自己是否命中（标题文字 + data-settings-section 关键词）
    const titleHits = new Map<Element, boolean>();
    titles.forEach((title) => {
      const titleText =
        `${title.innerText || ""} ${title.dataset.settingsSection ?? ""}`.toLowerCase();
      titleHits.set(title, settingsTextMatches(titleText, groups));
    });
    // 2) 再算每个 item 所在分组的标题是否命中（标题命中则整组显示）
    const itemsWithTitle = items.map((item) => {
      // 向上找最近的 section-title（它在 item 之前的兄弟节点链上）
      let prev: Element | null = item.previousElementSibling;
      let title: Element | null = null;
      while (prev) {
        if (prev.classList?.contains("settings-section-title")) {
          title = prev;
          break;
        }
        prev = prev.previousElementSibling;
      }
      return { item, title };
    });
    // 最终命中：自身命中 或 所在分组标题命中
    const finalHits = itemsWithTitle.map(({ item, title }, index) => {
      const selfHit = hits[index];
      const titleHit = title ? titleHits.get(title) ?? false : false;
      return selfHit || titleHit;
    });
    items.forEach((item, index) => {
      item.hidden = active && !finalHits[index];
    });
    extras.forEach((item) => {
      item.hidden = active;
    });
    const isFilterableItem = (element: Element) =>
      element.matches(
        ".settings-group, .settings-profile, .settings-edit, .settings-actions",
      );
    titles.forEach((title) => {
      // 如果标题自己命中了 → 整个 section 显示
      const titleSelfHit = titleHits.get(title) ?? false;
      let sibling = title.nextElementSibling;
      let hasVisibleSibling = false;
      while (sibling && !sibling.classList.contains("settings-section-title")) {
        if (isFilterableItem(sibling) && !(sibling as HTMLElement).hidden) {
          hasVisibleSibling = true;
          break;
        }
        sibling = sibling.nextElementSibling;
      }
      title.hidden = active && !titleSelfHit && !hasVisibleSibling;
    });
    setSettingsMatchCount(active ? finalHits.filter(Boolean).length : 0);
    if (active && body.scrollTop > 0) body.scrollTop = 0;
  }, [settingsFilter, open]);

  // L-04：section pin 过滤（macOS Settings 交互）。
  // 点侧边栏某项 → 右侧只显示该 section，隐藏其余 section。
  // 搜索框优先：有搜索词时 pin 自动失效，搜索清空后恢复。
  useEffect(() => {
    const body = settingsBodyRef.current;
    const main = settingsMainRef.current;
    if (!body || !main || !open) return;

    const items = [
      ...main.querySelectorAll<HTMLElement>(
        ":scope > .settings-group, :scope > .settings-profile, :scope > .settings-edit, :scope > .settings-actions",
      ),
    ];
    const titles = [
      ...main.querySelectorAll<HTMLElement>(":scope > .settings-section-title"),
    ];
    const extras = [
      ...main.querySelectorAll<HTMLElement>(
        ":scope > .settings-footnote, :scope > [data-settings-aux]",
      ),
    ];

    // 搜索优先：有搜索词时 pin 不接管 DOM，先把之前 pin 隐藏的全部恢复，让搜索过滤从头接管。
    if (settingsFilter.trim()) {
      items.forEach((el) => (el.hidden = false));
      titles.forEach((el) => (el.hidden = false));
      extras.forEach((el) => (el.hidden = false));
      return;
    }

    const pinned = settingsPinnedSection;

    if (!pinned) {
      // 无 pin：全部显示
      items.forEach((el) => (el.hidden = false));
      titles.forEach((el) => (el.hidden = false));
      extras.forEach((el) => (el.hidden = false));
      return;
    }

    // 遍历 items，根据前面最近的 section-title 判定归属
    items.forEach((item) => {
      let prev: Element | null = item.previousElementSibling;
      let ownerSection: string | null = null;
      while (prev) {
        if (prev.classList?.contains("settings-section-title")) {
          ownerSection = (prev as HTMLElement).dataset.settingsSection ?? null;
          break;
        }
        prev = prev.previousElementSibling;
      }
      // about 卡片（settings-about-row）之前会先经过 "about" section-title
      item.hidden = ownerSection !== pinned;
    });

    titles.forEach((title) => {
      const sec = title.dataset.settingsSection;
      title.hidden = sec !== pinned;
    });

    extras.forEach((el) => {
      // footnote 属于 section，但 aux-item（InstallShortcut）不算任何 section，也隐藏
      el.hidden = true;
    });
  }, [settingsPinnedSection, settingsFilter, open]);

  // L-04b：搜索清空时自动取消 pin（恢复全部 section）。
  // 有搜索词 → 搜索优先，pin 被覆盖；清空搜索 → 不再处于搜索模式，
  // 此时不应该继续停留在 pin 状态（pin 的目的就是帮用户"筛一个分类"，
  // 已经搜过了=用户想"重新看全部"，符合 macOS Settings 的直觉）。
  const prevFilterRef = useRef<string>("");
  useEffect(() => {
    if (!open) return;
    const prev = prevFilterRef.current;
    prevFilterRef.current = settingsFilter;
    // 从有值 → 空（用户清空搜索）
    if (prev.trim() && !settingsFilter.trim() && settingsPinnedSection) {
      setSettingsPinnedSection(null);
    }
  }, [settingsFilter, settingsPinnedSection, open]);

  // L-04c：全局 Esc 拦截。
  // Modal.tsx 会把 Esc 直接关掉整个弹窗，但 macOS 风格下：
  // Esc 先取消当前 pin / 清空搜索，再按一次才关闭。
  useEffect(() => {
    if (!open) return;
    const handler = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (isComposingEvent(event)) return; // 输入法组词
      // 有搜索词 → 清空搜索（搜索框自己的 onKeyDown 也会处理，但兜底一下）
      if (settingsFilter.trim()) {
        // 只清空搜索、不关 pin；搜索框 onKeyDown 会处理
        return;
      }
      if (settingsPinnedSection) {
        event.preventDefault();
        event.stopPropagation();
        setSettingsPinnedSection(null);
      }
    };
    window.addEventListener("keydown", handler, true); // capture 阶段抢在 Modal 之前
    return () => window.removeEventListener("keydown", handler, true);
  }, [open, settingsPinnedSection, settingsFilter]);

  // L-03：滚动容器是 Modal 的 .modal-body（不改 Modal.tsx，用 closest 找）；
  // 滚过一屏才露「回到顶部」浮标，回到顶部或重新打开时自动收起。
  useEffect(() => {
    if (!open) return;
    const body = settingsSearchRef.current?.closest<HTMLElement>(".modal-body") ?? null;
    settingsBodyRef.current = body;
    settingsMainRef.current = body?.querySelector<HTMLElement>(".settings-main") ?? null;
    if (!body) return;
    const update = () => {
      if (settingsBackTopPending.current) {
        if (body.scrollTop <= 1) settingsBackTopPending.current = false;
        setSettingsBackTopVisible(false);
        return;
      }
      setSettingsBackTopVisible(body.scrollTop > body.clientHeight);
    };
    update();
    body.addEventListener("scroll", update, { passive: true });
    return () => body.removeEventListener("scroll", update);
  }, [open]);

  const backToSettingsTop = () => {
    const body = settingsBodyRef.current;
    if (!body) return;
    settingsBackTopPending.current = true;
    setSettingsBackTopVisible(false);
    body.scrollTo({ top: 0, behavior: "smooth" });
  };

  /** 滚动时自动高亮 sidebar 对应的 section（IntersectionObserver 太复杂，用手动计算即可） */
  useEffect(() => {
    if (!open) return;
    const body = settingsSearchRef.current?.closest<HTMLElement>(".modal-body") ?? null;
    settingsBodyRef.current = body;
    settingsMainRef.current = body?.querySelector<HTMLElement>(".settings-main") ?? null;
    if (!body) return;
    const titles = [
      ...body.querySelectorAll<HTMLElement>(".settings-section-title"),
    ];
    const updateActive = () => {
      if (!settingsScrollSpying.current) return;
      const scrollTop = body.scrollTop;
      // 把每个 title 的 top 和 scrollTop 对比，找最近的那个
      let current = titles[0];
      let minDist = Infinity;
      for (const title of titles) {
        if (title.hidden) continue;
        const rect = title.getBoundingClientRect();
        const bodyRect = body.getBoundingClientRect();
        const top = rect.top - bodyRect.top + scrollTop;
        // 减去一个阈值：让 section-title 滚到视口顶部附近就高亮
        const dist = Math.abs(top - scrollTop - 40);
        if (dist < minDist) {
          minDist = dist;
          current = title;
        }
      }
      if (current) {
        const sectionId = current.dataset.settingsSection ?? "";
        if (sectionId) setSettingsActiveSection(sectionId);
      }
    };
    updateActive();
    body.addEventListener("scroll", updateActive, { passive: true });
    window.addEventListener("resize", updateActive);
    return () => {
      body.removeEventListener("scroll", updateActive);
      window.removeEventListener("resize", updateActive);
    };
  }, [open]);

  /** 点 sidebar 导航 → 切换 pin（macOS 风格）。
   *  - 当前未 pin → pin 该 section，右侧只显示它
   *  - 当前 pin 的就是这个 → 取消 pin，恢复全部
   *  - 当前 pin 的是另一个 → 切换到新的
   *  - 无 pin 时才做平滑滚动（滚动定位到 section 位置）
   *  - 有 pin 时直接切 DOM 隐藏，瞬间显示（目标 section 会出现在顶部）
   */
  const jumpToSection = (sectionId: string) => {
    const body = settingsBodyRef.current;
    if (!body) return;

    setSettingsActiveSection(sectionId);

    // ---- pin 模式切换 ----
    if (settingsPinnedSection === sectionId) {
      // 再点一次已 pin 的 → 取消 pin，恢复全部
      setSettingsPinnedSection(null);
      return;
    }
    // 有搜索词时不 pin（搜索优先）
    if (settingsFilter.trim()) {
      // 只做平滑滚动定位
      let target: HTMLElement | null = body.querySelector<HTMLElement>(
        `.settings-section-title[data-settings-section="${sectionId}"]`,
      );
      if (!target && sectionId === "about") {
        target = body.querySelector<HTMLElement>(".settings-about-row");
      }
      if (!target) return;
      const bodyRect = body.getBoundingClientRect();
      const targetRect = target.getBoundingClientRect();
      const targetTop =
        body.scrollTop + targetRect.top - bodyRect.top - 8;
      settingsScrollSpying.current = false;
      body.scrollTo({ top: Math.max(0, targetTop), behavior: "smooth" });
      window.setTimeout(() => {
        settingsScrollSpying.current = true;
      }, 500);
      return;
    }

    // 正常 pin：切 section + 滚到顶部
    setSettingsPinnedSection(sectionId);
    body.scrollTop = 0;
  };

  const clearSettingsSearch = () => {
    setSettingsFilter("");
    settingsSearchInputRef.current?.focus({ preventScroll: true });
  };

  // 打开设置页 / 换了提示音后，从 IndexedDB 里把当前选择的名字取出来显示。
  useEffect(() => {
    if (!open) return;
    const activeId = notifyPrefs.customSoundId;
    if (!activeId) {
      setMessageSoundName(null);
      return;
    }
    let cancelled = false;
    void listMessageSounds()
      .then((list) => {
        if (cancelled) return;
        setMessageSoundName(list.find((item) => item.id === activeId)?.name ?? null);
      })
      .catch(() => {
        if (!cancelled) setMessageSoundName(null);
      });
    return () => {
      cancelled = true;
    };
  }, [open, notifyPrefs.customSoundId]);

  // 打开设置页时刷新离线推送状态：浏览器可能已经清理过订阅，开关要显示真实状态。
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void getPushState()
      .then((state) => {
        if (!cancelled) setPushState(state);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [open]);

  // 打开设置页时拉一次黑名单（失败只影响这一块）。
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setBlockedLoading(true);
    setBlockedError(null);
    listBlockedUsers()
      .then((users) => {
        if (!cancelled) setBlockedUsers(users);
      })
      .catch(() => {
        if (!cancelled) setBlockedUsers([]);
      })
      .finally(() => {
        if (!cancelled) setBlockedLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open]);

  // 打开设置页时拉一次密保问题：题干可以改，答案永远不会下发，
  // 所以这里只回填「选了哪些题」，答案框留空，保存时重新填。
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setSecurityLoading(true);
    setSecurityError(null);
    setSecurityHint(null);
    void fetchSecurityQuestions()
      .then((data) => {
        if (cancelled) return;
        setSecurityExisting(data.questions);
        setSecurityPresets(data.presets);
        setSecurityLimits(data.limits);
        setSecurityMode(data.mode ?? "preset");
        const preset: Record<string, string> = {};
        const custom: Array<{ prompt: string; answer: string }> = [];
        for (const question of data.questions) {
          if (question.presetId) preset[question.presetId] = "";
          else custom.push({ prompt: question.prompt, answer: "" });
        }
        setPresetAnswers(preset);
        setCustomRows(custom.length ? custom : [{ prompt: "", answer: "" }]);
      })
      .catch(() => {
        // 拿不到只影响密保这一块，密码、资料等照常可用。
      })
      .finally(() => {
        if (!cancelled) setSecurityLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open]);

  const togglePreset = (presetId: string) => {
    setPresetAnswers((prev) => {
      if (presetId in prev) {
        const next = { ...prev };
        delete next[presetId];
        return next;
      }
      return { ...prev, [presetId]: "" };
    });
  };

  const updateCustomRow = (
    index: number,
    patch: Partial<{ prompt: string; answer: string }>,
  ) => {
    setCustomRows((prev) =>
      prev.map((row, rowIndex) =>
        rowIndex === index ? { ...row, ...patch } : row,
      ),
    );
  };

  const addCustomRow = () => {
    setCustomRows((prev) =>
      prev.length >= (securityLimits?.max ?? 5)
        ? prev
        : [...prev, { prompt: "", answer: "" }],
    );
  };

  const removeCustomRow = (index: number) => {
    setCustomRows((prev) =>
      prev.length <= 1 ? prev : prev.filter((_, rowIndex) => rowIndex !== index),
    );
  };

  const saveSecurity = async () => {
    setSecurityError(null);
    setSecurityHint(null);
    const items =
      securityMode === "preset"
        ? securityPresets
            .filter((preset) => preset.id in presetAnswers)
            .map((preset) => ({
              presetId: preset.id,
              answer: (presetAnswers[preset.id] ?? "").trim(),
            }))
        : customRows.map((row) => ({
            prompt: row.prompt.trim(),
            answer: row.answer.trim(),
          }));
    const min =
      securityMode === "preset"
        ? (securityLimits?.minPreset ?? 3)
        : (securityLimits?.minCustom ?? 1);
    if (items.length < min) {
      setSecurityError(
        securityMode === "preset"
          ? `预设问题至少要选 ${min} 道`
          : `自己出题至少要有 ${min} 道`,
      );
      return;
    }
    if (items.some((item) => !item.answer)) {
      setSecurityError("每道题都要填写答案");
      return;
    }
    if (
      securityMode === "custom" &&
      items.some((item) => ("prompt" in item ? item.prompt.length < 2 : false))
    ) {
      setSecurityError("每个问题的题干至少 2 个字");
      return;
    }
    setSecuritySaving(true);
    try {
      const data = await saveSecurityQuestions({
        mode: securityMode,
        items,
      });
      setSecurityExisting(data.questions);
      setSecurityHint(
        `已保存 ${data.questions.length} 道题，忘记密码时可以自己重置（旧答案立即失效）`,
      );
      onNotice("密保问题已保存");
    } catch (saveError) {
      setSecurityError(
        saveError instanceof Error ? saveError.message : "密保问题保存失败",
      );
    } finally {
      setSecuritySaving(false);
    }
  };

  const testNotification = async () => {
    setNotifyBusy(true);
    setNotifyHint(null);
    const result = await sendTestNotification();
    setNotifyBusy(false);
    if (result.ok) {
      const hint = "测试通知已发送：请看看屏幕右上角或通知中心";
      setNotifyHint(hint);
      onNotice(hint);
    } else {
      const hint = result.error
        ? `测试通知失败：${result.error}`
        : "测试通知失败，请检查系统通知权限";
      setNotifyHint(hint);
      onNotice(hint);
    }
  };

  const enableWebNotifications = async () => {
    const granted = await requestWebNotificationPermission();
    setWebPermission(notificationPermission());
    const hint = granted
      ? "浏览器通知已允许"
      : "浏览器通知权限未开启，请在浏览器的网站设置里允许通知";
    setNotifyHint(hint);
    onNotice(hint);
  };

  /**
   * 通话提醒和消息提醒相互独立：关掉消息提醒也不该漏接电话。
   * 浏览器里打开开关本身就是用户手势，顺手申请一次通知权限，
   * 这样「页面不在前台时」才有系统通知可用。
   */
  const changeCallAlerts = async (next: boolean) => {
    onNotifyPrefsChange({ callAlerts: next });
    if (!next || desktopApp) return;
    if (notificationPermission() !== "default") return;
    const granted = await requestWebNotificationPermission();
    setWebPermission(notificationPermission());
    const hint = granted
      ? "通话提醒已开启：页面不在前台时会弹系统通知"
      : "浏览器通知权限未开启：页面在后台时只能响铃，看不到来电通知";
    setNotifyHint(hint);
    onNotice(hint);
  };

  /**
   * 离线提醒开关：开 = 申请通知权限 + 订阅 + 上报服务端；
   * 关 = 退订并删除服务端记录。必须在点击（用户手势）里调用才能弹授权框。
   * 开启后页面关闭 / 锁屏时，来电和新消息都会走系统推送通知。
   */
  const changeOfflinePush = async (next: boolean) => {
    if (desktopApp) return;
    setPushHint(null);
    setPushBusy(true);
    try {
      if (next) {
        const result = await enablePush();
        if (result.ok) {
          const hint =
            "已开启：页面关闭或锁屏后，来电和新消息都会用系统通知提醒；点通知回到 Paopao对应会话";
          setPushHint(hint);
          onNotice("离线提醒已开启");
        } else {
          const hint = result.error ?? "离线提醒开启失败，请稍后再试";
          setPushHint(hint);
          onNotice(hint);
        }
      } else {
        await disablePush();
        setPushHint("已关闭：页面关闭或锁屏后不再推送来电和新消息提醒");
        onNotice("已关闭离线提醒");
      }
    } finally {
      setPushBusy(false);
      setPushState(await getPushState());
    }
  };

  const testOfflinePush = async () => {
    setPushTestBusy(true);
    setPushHint(null);
    const result = await sendTestPush();
    setPushTestBusy(false);
    if (result.ok) {
      const hint = `测试推送已发送（${result.sent} 台设备）：请看看系统通知中心`;
      setPushHint(hint);
      onNotice(hint);
    } else {
      const hint = result.error
        ? `测试推送失败：${result.error}`
        : "测试推送失败，请先打开上面的「离线提醒」开关";
      setPushHint(hint);
      onNotice(hint);
    }
  };

  /**
   * 极速接通（方案 B 预连接）开关：
   * 开 → 删掉 "safe"（useCall 走默认的预连接模式）；
   * 关 → 写入 "safe"（安全模式：响铃阶段不提前交换候选/暴露网络地址）。
   * localStorage 在 next 呼叫时读取，所以提示「下次呼叫生效」。
   */
  const changeFastCall = (next: boolean) => {
    try {
      if (next) window.localStorage.removeItem(CALL_MODE_KEY);
      else window.localStorage.setItem(CALL_MODE_KEY, "safe");
    } catch {
      // 隐私模式写不进去：本次会话先按新值显示，下次打开会回到实际存储值。
    }
    setFastCall(next);
    const hint = next
      ? "极速接通已开启，下次呼叫生效"
      : "极速接通已关闭（安全模式），下次呼叫生效";
    setFastCallHint(hint);
    onNotice(hint);
  };

  const iosDevice = device.platform === "ios";
  const iosNeedsHomeScreen = iosDevice && !device.standalone;
  /**
   * 离线提醒（Web Push）的状态/提示文案：动作反馈优先，其次权限被拒，
   * 最后是开关说明。iPhone / iPad 需要先「添加到主屏幕」再用图标打开，
   * 未安装时给安装引导，不假装已支持。
   */
  const pushStatusText = (() => {
    if (desktopApp) {
      return "桌面版已内置系统通知：窗口关闭后仍会弹提醒，点通知回到 Paopao";
    }
    // iOS / iPadOS 的 Safari 标签页没有 Web Push 能力，先给安装引导。
    if (iosNeedsHomeScreen) {
      return "iPhone / iPad 需要先用 Safari「添加到主屏幕」，再从主屏幕图标打开 Paopao，才能开启离线提醒（iOS 16.4+）";
    }
    if (pushHint) return pushHint;
    if (!pushState.supported) return pushUnsupportedReason();
    if (pushState.enabled) {
      return iosDevice
        ? "已开启：页面关闭或锁屏后，来电和新消息都会用系统通知提醒；请始终从主屏幕图标打开 Paopao（Safari 标签页收不到离线推送）"
        : "已开启：页面关闭或锁屏后，来电和新消息都会用系统通知提醒；点通知回到 Paopao对应会话";
    }
    if (pushState.permission === "denied") {
      return "通知权限被拒绝：请在浏览器的网站设置里允许Paopao 通知，再打开开关";
    }
    return iosDevice
      ? "开启后页面关闭或锁屏也能收到来电和新消息提醒；需要从主屏幕图标打开 Paopao"
      : "开启后页面关闭或锁屏也能收到来电和新消息提醒；点通知回到 Paopao对应会话";
  })();

  const pickAvatar = async (file: File | undefined) => {
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      onNotice("请选择图片文件");
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      onNotice("头像不能超过 10MB");
      return;
    }
    setAvatarBusy(true);
    try {
      const square = await squareAvatar(file);
      const user = await uploadAvatar(square);
      onProfileUpdated(user);
      onNotice("头像已更新");
    } catch (err) {
      onNotice(err instanceof Error ? err.message : "头像上传失败");
    } finally {
      setAvatarBusy(false);
      if (avatarInputRef.current) avatarInputRef.current.value = "";
    }
  };

  const saveProfile = async () => {
    setProfileBusy(true);
    setProfileError(null);
    try {
      const user = await updateProfile(name, bio);
      onProfileUpdated(user);
      onNotice("资料已保存");
    } catch (err) {
      setProfileError(err instanceof Error ? err.message : "资料保存失败");
    } finally {
      setProfileBusy(false);
    }
  };

  /** 保存 / 恢复默认「拍一拍」自定义内容；空字符串 = 恢复默认。 */
  const saveMyPokeSuffix = async (value: string) => {
    setPokeSuffixBusy(true);
    setPokeSuffixError(null);
    setPokeSuffixHint(null);
    try {
      const user = await savePokeSuffix(value);
      onProfileUpdated(user);
      setPokeSuffixDraft(user.pokeSuffix ?? "");
      setPokeSuffixHint(
        user.pokeSuffix
          ? "已保存：好友拍你时会显示自定义内容"
          : "已恢复默认：好友拍你时显示「拍了拍你」",
      );
      onNotice(user.pokeSuffix ? "拍一拍内容已保存" : "已恢复默认拍一拍");
    } catch (err) {
      setPokeSuffixError(
        err instanceof Error ? err.message : "拍一拍内容保存失败",
      );
    } finally {
      setPokeSuffixBusy(false);
    }
  };

  const savePassword = async () => {
    setPasswordError(null);
    setPasswordHint(null);
    if (newPassword.length < 6) {
      setPasswordError("密码至少 6 位");
      return;
    }
    if (newPassword.length > 32) {
      setPasswordError("密码最多 32 位");
      return;
    }
    if (/\s/.test(newPassword)) {
      setPasswordError("密码不能包含空格");
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError("两次输入的新密码不一致");
      return;
    }
    setPasswordBusy(true);
    try {
      const data = await changePassword(
        me.hasPassword ? currentPassword : "",
        newPassword,
      );
      // 改密会让旧 token 全部失效：先把服务端给当前设备的新 token 写回本地，
      // 再更新资料，避免紧接着的接口 / WebSocket 用旧 token 被 401 踢下线。
      if (data.token) onSessionToken?.(data.token, data.user);
      onProfileUpdated(data.user);
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setPasswordHint(
        me.hasPassword ? "密码已更新，下次请用新密码登录" : "密码已设置，下次可用手机号 + 密码登录",
      );
      onNotice(me.hasPassword ? "登录密码已更新" : "登录密码已设置");
    } catch (err) {
      setPasswordError(
        err instanceof Error ? err.message : "密码保存失败",
      );
    } finally {
      setPasswordBusy(false);
    }
  };

  // 设置页显示的设备信息同时给「反馈问题时复制一段诊断信息」用。
  const copyDeviceInfo = async () => {
    const text = deviceDiagnostics(device);
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const area = document.createElement("textarea");
        area.value = text;
        area.style.position = "fixed";
        area.style.opacity = "0";
        document.body.appendChild(area);
        area.select();
        document.execCommand("copy");
        area.remove();
      }
      onNotice("本机设备信息已复制");
    } catch {
      onNotice("复制失败，可以截图反馈");
    }
  };

  const remove = async () => {
    setBusy(true);
    setError(null);
    try {
      await deleteAccount();
      onDeleted();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "注销失败");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="账号与设置"
      subtitle="这是演示版本，账号数据只保存在本机。"
      width="xl"
    >

      {/* 整个设置页的外层布局：宽屏是 sidebar + main 双栏，手机隐藏 sidebar 只剩 main。 */}
      <div className="settings-layout">

        {/* ============ 左侧 Sidebar（仅宽屏显示） ============ */}
        <nav
          className="settings-sidebar"
          aria-label="设置分类导航"
        >
          {/* Sidebar 里的搜索框（宽屏时搜索固定在侧栏顶部） */}
          <div className="settings-sidebar-head">
            <div className="settings-sidebar-title">Paopao 设置</div>
            <div className="settings-search-wrap" ref={settingsSearchRef}>
              <div className="settings-search-row">
                <Icon name="search" size={15} className="settings-search-icon" />
                <input
                  ref={settingsSearchInputRef}
                  type="search"
                  className="settings-search"
                  data-testid="settings-search"
                  placeholder="搜索设置"
                  aria-label="搜索设置"
                  autoComplete="off"
                  value={settingsFilter}
                  onChange={(event) => setSettingsFilter(event.currentTarget.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Escape") {
                      event.stopPropagation();
                      if (settingsFilter) {
                        setSettingsFilter("");
                      } else if (settingsPinnedSection) {
                        setSettingsPinnedSection(null);
                      }
                    }
                  }}
                />
                {settingsFilter && (
                  <button
                    type="button"
                    className="settings-search-clear"
                    aria-label="清空搜索"
                    onClick={clearSettingsSearch}
                  >
                    <Icon name="close" size={14} />
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Sidebar 导航项：6 个 section + 底部 About */}
          <div className="settings-sidebar-list">
            <button
              type="button"
              className={`settings-sidebar-item ${settingsActiveSection === "profile" ? "active" : ""}`}
              onClick={() => jumpToSection("profile")}
              data-sidebar-item="profile"
            >
              <span className="settings-sidebar-icon profile" aria-hidden="true">👤</span>
              <span className="settings-sidebar-label">资料与隐私</span>
            </button>
            <button
              type="button"
              className={`settings-sidebar-item ${settingsActiveSection === "appearance" ? "active" : ""}`}
              onClick={() => jumpToSection("appearance")}
              data-sidebar-item="appearance"
            >
              <span className="settings-sidebar-icon appearance" aria-hidden="true">🎨</span>
              <span className="settings-sidebar-label">外观与聊天</span>
            </button>
            <button
              type="button"
              className={`settings-sidebar-item ${settingsActiveSection === "account" ? "active" : ""}`}
              onClick={() => jumpToSection("account")}
              data-sidebar-item="account"
            >
              <span className="settings-sidebar-icon account" aria-hidden="true">🔐</span>
              <span className="settings-sidebar-label">账号与安全</span>
            </button>
            <button
              type="button"
              className={`settings-sidebar-item ${settingsActiveSection === "notify" ? "active" : ""}`}
              onClick={() => jumpToSection("notify")}
              data-sidebar-item="notify"
            >
              <span className="settings-sidebar-icon notify" aria-hidden="true">🔔</span>
              <span className="settings-sidebar-label">通知与声音</span>
            </button>
            <button
              type="button"
              className={`settings-sidebar-item ${settingsActiveSection === "device" ? "active" : ""}`}
              onClick={() => jumpToSection("device")}
              data-sidebar-item="device"
            >
              <span className="settings-sidebar-icon device" aria-hidden="true">📱</span>
              <span className="settings-sidebar-label">设备与隐私</span>
            </button>
            <button
              type="button"
              className={`settings-sidebar-item ${settingsActiveSection === "session" ? "active" : ""}`}
              onClick={() => jumpToSection("session")}
              data-sidebar-item="session"
            >
              <span className="settings-sidebar-icon session" aria-hidden="true">💾</span>
              <span className="settings-sidebar-label">切换与退出</span>
            </button>
            <div className="settings-sidebar-divider" />
            <button
              type="button"
              className={`settings-sidebar-item ${settingsActiveSection === "about" ? "active" : ""}`}
              onClick={() => jumpToSection("about")}
              data-sidebar-item="about"
            >
              <span className="settings-sidebar-icon about" aria-hidden="true">ℹ️</span>
              <span className="settings-sidebar-label">关于 Paopao</span>
            </button>
          </div>
        </nav>

        {/* ============ 右侧主内容区 ============ */}
        <div className="settings-main">

        {/* 搜索状态（手机上的窄屏才显示；宽屏侧栏顶部的搜索框已有这个） */}
        {settingsFilter.trim() && (
          <p
            className="settings-search-status"
            role="status"
            data-testid="settings-search-status"
          >
            {settingsMatchCount > 0
              ? `找到 ${settingsMatchCount} 组设置`
              : "没有找到设置项"}
          </p>
        )}

      {/* L-03 分区标题：按文件里的现有顺序切段，不重排任何设置组。 */}
      <h3
        className="settings-section-title"
        data-settings-section="profile"
        data-testid="settings-section-title"
      >
        资料与隐私
      </h3>

      <section className="settings-profile">
        <button
          type="button"
          className="avatar-edit"
          onClick={() => avatarInputRef.current?.click()}
          disabled={avatarBusy}
          title="更换头像"
        >
          <Avatar user={me} size={64} online />
          <span>{avatarBusy ? "上传中…" : "换头像"}</span>
        </button>
        <input
          ref={avatarInputRef}
          type="file"
          accept="image/*"
          hidden
          onChange={(event) => void pickAvatar(event.target.files?.[0])}
        />
        <div>
          <h3>{me.name}</h3>
          <p>{me.phone}</p>
          <span>{me.bio || "还没有写签名"}</span>
        </div>
      </section>

      {/* 拍一拍（第四轮起提到「资料与隐私」第一位：被拍文案是高频个性化设置）。 */}
      <section
        className="settings-group poke-settings"
        data-testid="settings-poke"
        data-settings-keywords="拍拍 后缀 专属文案 回应"
      >
        <div className="settings-row">
          <span className="settings-icon">
            <Icon name="spark" size={17} />
          </span>
          <div>
            <b>拍一拍</b>
            <small>
              {me.pokeSuffix
                ? `好友拍你时会显示「拍了拍你的${me.pokeSuffix}」`
                : "好友拍你时默认显示「拍了拍你」；可自定义全局内容，或给单个好友设专属文案"}
              {(pokeOverrideCount ?? 0) > 0 && (
                <span
                  data-testid="settings-poke-override-summary"
                  className="settings-poke-override-summary"
                >
                  {" "}已为 {pokeOverrideCount} 位好友设置专属文案（单聊「⋯」菜单 → 拍一拍文案）
                </span>
              )}
            </small>
          </div>
          <button
            className="ghost-btn compact"
            data-testid="settings-poke-toggle"
            onClick={() => {
              setPokeSuffixOpen((open) => !open);
              setPokeSuffixDraft(me.pokeSuffix ?? "");
              setPokeSuffixError(null);
              setPokeSuffixHint(null);
            }}
          >
            {pokeSuffixOpen ? "收起" : me.pokeSuffix ? "修改" : "设置"}
          </button>
        </div>
        {pokeSuffixOpen && (
          <div className="settings-edit settings-poke-form">
            <label className="field">
              <span>被拍时显示（最多 {POKE_SUFFIX_MAX} 个字）</span>
              <div className="input-shell">
                <input
                  data-testid="poke-suffix-input"
                  value={pokeSuffixDraft}
                  maxLength={POKE_SUFFIX_MAX}
                  placeholder={POKE_SUFFIX_PLACEHOLDER}
                  onChange={(event) => setPokeSuffixDraft(event.target.value)}
                />
              </div>
            </label>
            <p
              className="settings-poke-preview"
              data-testid="poke-suffix-preview"
            >
              好友拍你时会显示：
              {pokeSuffixDraft.trim()
                ? `“苏晚” 拍了拍你的${pokeSuffixDraft.trim()}`
                : "“苏晚” 拍了拍你"}
            </p>
            <p className="settings-poke-hint">
              单聊「⋯」菜单 → 拍一拍文案，还能给单个好友设专属文案（优先于全局内容）。
            </p>
            {pokeSuffixError && <div className="form-error">{pokeSuffixError}</div>}
            {pokeSuffixHint && <p className="settings-poke-hint">{pokeSuffixHint}</p>}
            <div className="settings-poke-actions">
              <button
                type="button"
                className="ghost-btn"
                data-testid="poke-suffix-save"
                onClick={() => void saveMyPokeSuffix(pokeSuffixDraft)}
                disabled={pokeSuffixBusy || !pokeSuffixDraft.trim()}
              >
                <Icon name="check" size={15} />
                {pokeSuffixBusy ? "保存中…" : "保存"}
              </button>
              <button
                type="button"
                className="ghost-btn"
                data-testid="poke-suffix-reset"
                onClick={() => void saveMyPokeSuffix("")}
                disabled={pokeSuffixBusy || !(me.pokeSuffix ?? "")}
              >
                恢复默认
              </button>
            </div>
          </div>
        )}
      </section>

      <section className="settings-group mood-settings">
        <div className="settings-row">
          <span className="settings-icon">
            <Icon name="spark" size={17} />
          </span>
          <div>
            <b>我的心情</b>
            <small>
              {myMood
                ? `${myMood.emoji} ${myMood.label}${
                    myMood.note ? ` · “${myMood.note}”` : ""
                  } · ${formatMoodRemaining(myMood.expiresAt)}`
                : "还没有设置。设置后会显示在手机「我」页头像下方和桌面侧栏「心情」入口；好友在会话列表、聊天头部和头像大图预览也能看到"}
            </small>
          </div>
          <button
            className="ghost-btn compact"
            onClick={onOpenMood}
            aria-label={myMood ? "更换心情" : "设置心情"}
          >
            {myMood ? "更换" : "设置"}
          </button>
        </div>
      </section>

      <section className="settings-group">
        <div className="settings-row">
          <span className="settings-icon">
            <Icon name="mapPin" size={17} />
          </span>
          <div>
            <b>附近的人</b>
            <small>选择位置后发现附近的人；默认不会公开自己的位置</small>
          </div>
          <button
            className="ghost-btn compact"
            onClick={onOpenNearby}
            aria-label="打开附近的人"
          >
            打开
          </button>
        </div>
      </section>

      <h3
        className="settings-section-title"
        data-settings-section="appearance"
        data-testid="settings-section-title"
      >
        外观与聊天
      </h3>

      <section className="settings-group appearance-settings">
        <div className="settings-row">
          <span className="settings-icon">
            <Icon name={appearanceIcon} size={17} />
          </span>
          <div>
            <b>外观</b>
            <small>
              {appearance === "system"
                ? "跟随系统深浅色，切换系统外观时自动同步"
                : appearance === "dark"
                  ? "始终使用深色外观"
                  : "始终使用浅色外观"}
            </small>
          </div>
        </div>
        <div className="appearance-control-row">
          <AppearanceControl />
        </div>

        <div className="settings-row">
          <span className="settings-icon">
            <Icon name="sliders" size={17} />
          </span>
          <div>
            <b>字体大小</b>
            <small>
              {familiarScale === "large"
                ? "大字号（关怀模式）：聊天正文 22px、行高 1.7，会话列表 / 气泡 / 按钮一起放大；朋友圈等页面保持标准字号"
                : "标准：聊天正文 17px，一屏显示更多会话"}
            </small>
          </div>
        </div>
        <div className="appearance-control-row">
          <div
            className="segmented appearance-segmented"
            role="radiogroup"
            aria-label="字体大小"
          >
            <button
              type="button"
              role="radio"
              aria-checked={familiarScale === "standard"}
              className={`segmented-item${familiarScale === "standard" ? " active" : ""}`}
              onClick={() => chooseFamiliarScale("standard")}
            >
              标准
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={familiarScale === "large"}
              className={`segmented-item${familiarScale === "large" ? " active" : ""}`}
              onClick={() => chooseFamiliarScale("large")}
            >
              大字号（关怀模式）
            </button>
          </div>
        </div>
      </section>

      <section className="settings-group theme-settings">
        {/* 聊天背景是最高优先级的视觉层：用户自己选的背景压过下面任何主题。 */}
        <div className="settings-row chat-background-settings-row" data-testid="settings-chat-background">
          <span
            className={`cb-wall settings-chatbg-thumb${chatBackground.global ? "" : " cb-wall-theme"}`}
            data-chatbg={
              chatBackground.global?.kind === "preset"
                ? chatBackground.global.preset
                : chatBackground.global?.kind === "image"
                  ? "image"
                  : undefined
            }
            style={chatBackgroundThumb ? { backgroundImage: `url("${chatBackgroundThumb}")` } : undefined}
            aria-hidden="true"
          />
          <div>
            <b>聊天背景</b>
            <small>
              当前：{chatBackgroundName} · 最高优先级，压过所有主题
            </small>
          </div>
          <button
            type="button"
            className="ghost-btn compact"
            data-testid="settings-open-chat-background"
            onClick={onOpenChatBackground}
            aria-label="设置聊天背景"
          >
            设置
          </button>
        </div>
        <div className="settings-row">
          <span className="settings-icon">
            <Icon name="spark" size={17} />
          </span>
          <div>
            <b>主题</b>
            <small>
              {themeDef.id === "default"
                ? "当前：默认纯色 Apple 界面；共 8 套主题可切换"
                : `当前：${themeDef.label} · ${themeDef.hint}${
                    themeDef.tone === "dark" ? "（固定深色）" : "（跟随深浅色）"
                  }`}
            </small>
          </div>
        </div>
        <div className="appearance-control-row">
          <ThemeControl />
        </div>
      </section>

      <section className="settings-group chat-style-settings">
        <div className="settings-row">
          <span className="settings-icon">
            <Icon name="brush" size={17} />
          </span>
          <div>
            <b>聊天样式</b>
            <small>
              当前：{bubbleSkinLabel(bubbleStyle.skin)} · 只影响你发出的气泡
            </small>
          </div>
        </div>
        <div className="appearance-control-row">
          <button type="button" className="ghost-btn full" onClick={onOpenChatStyle}>
            <Icon name="brush" size={15} />
            自定义气泡与聊天背景
          </button>
        </div>
      </section>

      <section className="settings-group pet-settings pet2d-settings" data-testid="settings-pet">
        <div className="settings-row">
          <span className="settings-icon">
            <Icon name="star" size={17} />
          </span>
          <div>
            <b>桌面宠物</b>
            <small>
              小泡泡常驻在所有页面：几点 / 谁找我 / 帮我回复；可拖动、可隐藏
            </small>
          </div>
        </div>
        <div className="appearance-control-row">
          <button type="button" className="ghost-btn full" onClick={onOpenPetSettings}>
            <Icon name="star" size={15} />
            打开小泡泡的设置
          </button>
        </div>
      </section>

      <section className="settings-group pet3d-settings" data-testid="settings-pet3d">
        <div className="settings-row">
          <span className="settings-icon">
            <Icon name="star" size={17} />
          </span>
          <div>
            <b>3D 桌宠</b>
            <small>
              小骸、奶油双马尾等 11 个角色皮肤 · 默认开启，所有人可见；可换装、拖动、对话
            </small>
          </div>
        </div>
        <div className="appearance-control-row">
          <button
            type="button"
            className="ghost-btn full"
            onClick={() => {
              onClose();
              window.dispatchEvent(new CustomEvent("paopao:pet3d-skins"));
            }}
          >
            <Icon name="star" size={15} />
            换皮肤 / 角色
          </button>
        </div>
        <div className="appearance-control-row">
          <button
            type="button"
            className="ghost-btn full"
            onClick={() => window.dispatchEvent(new CustomEvent("paopao:pet3d-toggle"))}
          >
            <Icon name="star" size={15} />
            显示 / 隐藏 3D 桌宠
          </button>
        </div>
      </section>

      {/*
        金币与虚拟形象：设置页只做「展示 + 入口」，命名 / 签到 / 任务 / 明细
        全部在金币中心完成，避免两处都能改名导致状态不一致。
      */}
      <section
        className="settings-group coin-settings"
        data-testid="settings-coins"
        aria-label="金币与虚拟形象"
      >
        <div className="settings-row">
          <span className="settings-icon coin-settings-icon" aria-hidden="true">
            🫧
          </span>
          <div>
            <b>金币与虚拟形象</b>
            <small>
              {coinSummary ? (
                <span className="coin-settings-summary">
                  <span className="coin-settings-balance">
                    {coinSummary.balance.toLocaleString("zh-CN")}
                  </span>
                  <span>{coinSummary.coinName}可用</span>
                  <span aria-hidden="true"> · </span>
                  <span>形象名「{coinSummary.avatarName}」</span>
                </span>
              ) : (
                "金币数据暂时没加载出来，打开金币中心会自动重试"
              )}
            </small>
          </div>
        </div>
        <div className="coin-settings-actions">
          <button
            type="button"
            className="ghost-btn"
            data-testid="settings-open-coin-center"
            onClick={onOpenCoinCenter}
          >
            <Icon name="spark" size={15} />
            打开金币中心
          </button>
          <button
            type="button"
            className="ghost-btn"
            data-testid="settings-open-coin-shop"
            onClick={onOpenCoinShop}
          >
            <Icon name="gamepad" size={15} />
            去小程序商店
          </button>
        </div>
      </section>

      <section className="settings-group keyboard-settings" data-testid="settings-shortcuts">
        <div className="settings-row">
          <span className="settings-icon">
            <Icon name="spark" size={17} />
          </span>
          <div>
            <b>键盘快捷键</b>
            <small>
              {formatCombo("mod+k")} 搜索 · {formatCombo("mod+b")} 折叠侧栏 ·{" "}
              {formatCombo("mod+/")} 查看全部
            </small>
          </div>
        </div>
        <div className="appearance-control-row">
          <button type="button" className="ghost-btn full" onClick={onOpenShortcuts}>
            <Icon name="spark" size={15} />
            查看全部快捷键
          </button>
        </div>
      </section>

      {asrFeature?.enabled && (
        <section className="settings-group asr-settings">
          <div className="settings-row">
            <span className="settings-icon">
              <Icon name="textMic" size={17} />
            </span>
            <div>
              <b>语音转文字</b>
              <small>
                {asrFeature.engine === "native"
                  ? "本机离线识别，语音不出这台设备"
                  : "云端识别"}
                {" · "}
                {asrFeature.auto ? "发出的语音会自动转成文字" : "需要手动点「转文字」"}
              </small>
            </div>
            <span className="settings-value">{languageLabel(asrLang)}</span>
          </div>
          <div className="settings-row asr-lang-row">
            <div>
              <b>识别语言</b>
              <small>中英混说用「自动」；纯英文语音选 English 会明显更准</small>
            </div>
          </div>
          <div className="asr-lang-options" data-testid="asr-lang-options">
            <button
              type="button"
              className={`ghost-btn small asr-lang-option${asrLang === "auto" ? " active" : ""}`}
              onClick={() => chooseAsrLang("auto")}
            >
              自动
            </button>
            {(asrFeature.languages ?? []).map((code) => (
              <button
                key={code}
                type="button"
                className={`ghost-btn small asr-lang-option${asrLang === code ? " active" : ""}`}
                onClick={() => chooseAsrLang(code)}
              >
                {languageLabel(code)}
              </button>
            ))}
          </div>
        </section>
      )}

      <section
        className="settings-group translate-settings"
        data-testid="translate-settings"
        data-settings-keywords="翻译 语言 译文 英文 中译 英译"
      >
        <div className="settings-row">
          <span className="settings-icon">
            <Icon name="globe" size={17} />
          </span>
          <div>
            <b>消息翻译</b>
            <small>长按消息点「翻译」，把不同语言翻成你能读的语言</small>
          </div>
          <span className="settings-value">{translateTargetLabel(translateTarget)}</span>
        </div>
        <div className="settings-row asr-lang-row">
          <div>
            <b>目标语言</b>
            <small>「自动」= 中文消息翻英文、其它语言翻中文</small>
          </div>
        </div>
        <div className="asr-lang-options" data-testid="translate-target-options">
          {TRANSLATE_TARGET_OPTIONS.map((option) => (
            <button
              key={option.id}
              type="button"
              className={`ghost-btn small asr-lang-option${
                translateTarget === option.id ? " active" : ""
              }`}
              onClick={() => chooseTranslateTarget(option.id)}
            >
              {option.label}
            </button>
          ))}
        </div>
        <div className="settings-row">
          <div>
            <b>自动翻译外语消息</b>
            <small>收到不是你能读的语言时，自动在气泡下方显示译文</small>
          </div>
          <label className="switch" title="开启/关闭自动翻译">
            <input
              type="checkbox"
              checked={translateAuto}
              onChange={(event) => toggleTranslateAuto(event.target.checked)}
            />
            <span />
          </label>
        </div>
      </section>

      <h3
        className="settings-section-title"
        data-settings-section="account"
        data-testid="settings-section-title"
      >
        账号与安全
      </h3>

      <section className="settings-edit">
        <label className="field">
          <span>昵称</span>
          <div className="input-shell">
            <input
              value={name}
              onChange={(event) => setName(event.target.value.slice(0, 20))}
              maxLength={20}
              placeholder="你的昵称"
            />
          </div>
        </label>
        <label className="field">
          <span>签名</span>
          <div className="input-shell">
            <input
              value={bio}
              onChange={(event) => setBio(event.target.value.slice(0, 60))}
              maxLength={60}
              placeholder="一句话介绍自己"
            />
          </div>
        </label>
        {profileError && <div className="form-error">{profileError}</div>}
        <button
          className="ghost-btn full"
          onClick={() => void saveProfile()}
          disabled={profileBusy || !name.trim()}
        >
          <Icon name="check" size={15} />
          {profileBusy ? "保存中…" : "保存资料"}
        </button>
      </section>

      <section className="settings-group">
        <div className="settings-row">
          <span className="settings-icon">
            <Icon name="lock" size={17} />
          </span>
          <div>
            <b>{me.hasPassword ? "登录密码" : "设置登录密码"}</b>
            <small>
              {me.hasPassword
                ? "已设置 · 手机号 + 密码登录，修改后立即生效"
                : "当前用演示验证码登录，设置后可以用自己的密码登录"}
            </small>
            {me.hasPassword && (
              <small>
                忘记当前密码：先在「密保问题」里设一套，或退出后用管理员发的恢复码重置。
              </small>
            )}
          </div>
          <button
            className="ghost-btn compact"
            onClick={() => {
              setPasswordOpen((open) => !open);
              setPasswordError(null);
              setPasswordHint(null);
            }}
          >
            {passwordOpen ? "收起" : me.hasPassword ? "修改" : "设置"}
          </button>
        </div>
        {passwordOpen && (
          <div className="settings-edit settings-password-form">
            {me.hasPassword && (
              <label className="field">
                <span>当前密码</span>
                <div className="input-shell">
                  <input
                    type="password"
                    value={currentPassword}
                    onChange={(event) => setCurrentPassword(event.target.value)}
                    placeholder="输入当前密码"
                    autoComplete="current-password"
                  />
                </div>
              </label>
            )}
            <label className="field">
              <span>新密码</span>
              <div className="input-shell">
                <input
                  type="password"
                  value={newPassword}
                  onChange={(event) =>
                    setNewPassword(event.target.value.slice(0, 32))
                  }
                  placeholder="至少 6 位，不能有空格"
                  autoComplete="new-password"
                  maxLength={32}
                />
              </div>
            </label>
            <label className="field">
              <span>确认新密码</span>
              <div className="input-shell">
                <input
                  type="password"
                  value={confirmPassword}
                  onChange={(event) =>
                    setConfirmPassword(event.target.value.slice(0, 32))
                  }
                  placeholder="再输入一次"
                  autoComplete="new-password"
                  maxLength={32}
                />
              </div>
            </label>
            {passwordError && <div className="form-error">{passwordError}</div>}
            {passwordHint && (
              <p className="settings-password-hint">{passwordHint}</p>
            )}
            <button
              className="ghost-btn full"
              onClick={() => void savePassword()}
              disabled={passwordBusy || !newPassword}
            >
              <Icon name="check" size={15} />
              {passwordBusy
                ? "保存中…"
                : me.hasPassword
                  ? "更新密码"
                  : "设置密码"}
            </button>
          </div>
        )}
      </section>

      <LoginDevicesPanel onNotice={onNotice} onLoggedOut={onLogout} />

      <section className="settings-group security-settings">
        <div className="settings-row">
          <span className="settings-icon">
            <Icon name="shield" size={17} />
          </span>
          <div>
            <b>密保问题</b>
            <small>
              {securityExisting.length
                ? `${securityExisting[0]?.source === "preset" ? "预设" : "自定义"} ${securityExisting.length} 道 · 忘记密码时可以自己重置`
                : "未设置 · 忘记密码时可向管理员要一次性恢复码"}
            </small>
          </div>
          <button
            className="ghost-btn compact"
            onClick={() => {
              setSecurityError(null);
              setSecurityHint(null);
              setSecurityOpen((value) => !value);
            }}
          >
            {securityOpen ? "收起" : securityExisting.length ? "修改" : "设置"}
          </button>
        </div>
        {securityOpen && (
          <div className="settings-edit security-editor">
            {securityLoading ? (
              <p className="security-note">正在读取密保问题…</p>
            ) : (
              <>
                <div className="security-modes" role="tablist" aria-label="密保问题模式">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={securityMode === "preset"}
                    className={securityMode === "preset" ? "active" : ""}
                    onClick={() => {
                      setSecurityMode("preset");
                      setSecurityError(null);
                    }}
                  >
                    用预设问题（至少 3 道）
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={securityMode === "custom"}
                    className={securityMode === "custom" ? "active" : ""}
                    onClick={() => {
                      setSecurityMode("custom");
                      setSecurityError(null);
                    }}
                  >
                    自己出题（至少 1 道）
                  </button>
                </div>

                {securityMode === "preset" ? (
                  <div className="security-presets">
                    {securityPresets.map((preset) => {
                      const checked = preset.id in presetAnswers;
                      return (
                        <div
                          className={`security-preset${checked ? " checked" : ""}`}
                          key={preset.id}
                        >
                          <label className="security-check">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => togglePreset(preset.id)}
                            />
                            <span>{preset.prompt}</span>
                          </label>
                          {checked && (
                            <input
                              className="security-answer"
                              value={presetAnswers[preset.id] ?? ""}
                              onChange={(event) =>
                                setPresetAnswers((prev) => ({
                                  ...prev,
                                  [preset.id]: event.target.value.slice(0, 64),
                                }))
                              }
                              placeholder="你的答案"
                              maxLength={64}
                              autoComplete="off"
                            />
                          )}
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="security-custom">
                    {customRows.map((row, index) => (
                      <div className="security-custom-row" key={index}>
                        <input
                          value={row.prompt}
                          onChange={(event) =>
                            updateCustomRow(index, {
                              prompt: event.target.value.slice(0, 40),
                            })
                          }
                          placeholder={`问题 ${index + 1}，例如：我小学同桌叫什么？`}
                          maxLength={40}
                        />
                        <input
                          value={row.answer}
                          onChange={(event) =>
                            updateCustomRow(index, {
                              answer: event.target.value.slice(0, 64),
                            })
                          }
                          placeholder="答案"
                          maxLength={64}
                          autoComplete="off"
                        />
                        {customRows.length > 1 && (
                          <button
                            type="button"
                            className="security-remove"
                            title="删除这道题"
                            onClick={() => removeCustomRow(index)}
                          >
                            <Icon name="close" size={14} />
                          </button>
                        )}
                      </div>
                    ))}
                    {customRows.length < (securityLimits?.max ?? 5) && (
                      <button
                        type="button"
                        className="ghost-btn compact"
                        onClick={addCustomRow}
                      >
                        <Icon name="plus" size={14} />
                        再加一道
                      </button>
                    )}
                  </div>
                )}

                {securityError && <div className="form-error">{securityError}</div>}
                {securityHint && (
                  <p className="settings-password-hint">{securityHint}</p>
                )}
                <button
                  className="ghost-btn full"
                  onClick={() => void saveSecurity()}
                  disabled={securitySaving}
                >
                  <Icon name="check" size={15} />
                  {securitySaving ? "保存中…" : "保存密保问题"}
                </button>
                <p className="security-note">
                  答案只保存哈希，管理员也看不到；忘记密码时每道题都要答对，连续答错 5 次会锁定 10 分钟。
                </p>
              </>
            )}
          </div>
        )}
      </section>

      <h3
        className="settings-section-title"
        data-settings-section="notify"
        data-testid="settings-section-title"
      >
        通知与提醒
      </h3>

      <section className="settings-group notify-settings">
        <div className="settings-row">
          <span className="settings-icon">
            <Icon name="bell" size={17} />
          </span>
          <div>
            <b>消息提醒</b>
            <small>
              {desktopApp
                ? "切到其他软件时用系统通知提醒，点击通知直接打开会话"
                : "浏览器通知：只在本页面不在前台时提醒"}
            </small>
          </div>
          <label className="switch" title="开启/关闭消息提醒">
            <input
              type="checkbox"
              checked={notifyPrefs.enabled}
              onChange={(event) =>
                onNotifyPrefsChange({ enabled: event.target.checked })
              }
            />
            <span />
          </label>
        </div>
        <div className={`settings-row${notifyPrefs.enabled ? "" : " disabled"}`}>
          <span className="settings-icon">
            <Icon name="spark" size={17} />
          </span>
          <div>
            <b>提示音</b>
            <small>新消息到达时播放系统提示音</small>
          </div>
          <label className="switch" title="开启/关闭提示音">
            <input
              type="checkbox"
              checked={notifyPrefs.sound}
              disabled={!notifyPrefs.enabled}
              onChange={(event) =>
                onNotifyPrefsChange({ sound: event.target.checked })
              }
            />
            <span />
          </label>
        </div>
        <div className="settings-row">
          <span className="settings-icon">
            <Icon name="music" size={17} />
          </span>
          <div>
            <b>提示音声音</b>
            <small>
              {notifyPrefs.customSoundId
                ? `自定义：${messageSoundName ?? "我的提示音"}${
                    notifyPrefs.sound ? "" : "（提示音已关闭）"
                  }`
                : "系统默认提示音；可以换成自己从本机选的音频"}
            </small>
          </div>
          <button
            type="button"
            className="ghost-btn compact"
            onClick={() => setSoundPickerOpen(true)}
          >
            更换
          </button>
        </div>
        <div className="settings-row">
          <span className="settings-icon">
            <Icon name="phone" size={17} />
          </span>
          <div>
            <b>通话提醒</b>
            <small>
              {notifyPrefs.callAlerts
                ? desktopApp
                  ? "来电响铃；窗口在后台时弹系统通知，点通知回到 Paopao接听"
                  : "来电响铃；页面不在前台时弹系统通知，点通知回到 Paopao接听"
                : "已关闭：来电不响铃、不弹通知，只在页面内显示来电界面"}
            </small>
          </div>
          <label className="switch" title="开启/关闭来电铃声和后台来电提醒">
            <input
              type="checkbox"
              checked={notifyPrefs.callAlerts}
              onChange={(event) => void changeCallAlerts(event.target.checked)}
            />
            <span />
          </label>
        </div>
        {/*
          离线提醒（Web Push）：页面关闭 / 锁屏后来电 + 新消息都提醒。
          桌面 Electron 有原生系统通知，不显示这个开关。
        */}
        {!desktopApp && (
          <div className="settings-row">
            <span className="settings-icon">
              <Icon name="globe" size={17} />
            </span>
            <div>
              <b>离线提醒</b>
              <small>{pushStatusText}</small>
            </div>
            <span className="settings-row-actions">
              {pushState.enabled && (
                <button
                  className="ghost-btn compact"
                  onClick={() => void testOfflinePush()}
                  disabled={pushTestBusy}
                >
                  {pushTestBusy ? "发送中…" : "发送测试推送"}
                </button>
              )}
              <label className="switch" title="开启/关闭离线提醒">
                <input
                  type="checkbox"
                  checked={pushState.enabled}
                  disabled={!pushState.supported || pushBusy}
                  onChange={(event) => void changeOfflinePush(event.target.checked)}
                />
                <span />
              </label>
            </span>
          </div>
        )}
        <div className={`settings-row${notifyPrefs.enabled ? "" : " disabled"}`}>
          <span className="settings-icon">
            <Icon name="lock" size={17} />
          </span>
          <div>
            <b>息屏 / 锁屏也提醒</b>
            <small>
              {desktopApp
                ? "屏幕熄灭时点亮屏幕，把消息直接显示在锁屏上"
                : "需要 macOS 桌面版才能点亮锁屏"}
            </small>
          </div>
          <label className="switch" title="息屏/锁屏时点亮屏幕">
            <input
              type="checkbox"
              checked={notifyPrefs.wakeScreen}
              disabled={!notifyPrefs.enabled || !desktopApp}
              onChange={(event) =>
                onNotifyPrefsChange({ wakeScreen: event.target.checked })
              }
            />
            <span />
          </label>
        </div>
        <div className="settings-row">
          <span className="settings-icon">
            <Icon name="checks" size={17} />
          </span>
          <div>
            <b>通知自检</b>
            <small>
              {notifyHint ??
                (desktopApp
                  ? "发一条测试通知，确认系统权限和锁屏显示正常"
                  : "发一条测试通知，确认浏览器已允许通知")}
            </small>
          </div>
          <span className="settings-row-actions">
            {!desktopApp && webPermission === "default" && (
              <button className="ghost-btn compact" onClick={() => void enableWebNotifications()}>
                允许通知
              </button>
            )}
            <button
              className="ghost-btn compact"
              onClick={() => void testNotification()}
              disabled={notifyBusy}
            >
              {notifyBusy ? "发送中…" : "发送测试"}
            </button>
          </span>
        </div>
        {desktopApp ? (
          <div className="notify-help">
            {systemStatus?.system && (
              <div className="notify-status">
                <span
                  className={`notify-pill ${
                    systemStatus.system.authorized === false ? "warn" : "ok"
                  }`}
                >
                  系统通知：
                  {systemStatus.system.authorized === false
                    ? "已关闭"
                    : systemStatus.system.authorized
                      ? "已允许"
                      : "未知"}
                </span>
                <span
                  className={`notify-pill ${
                    systemStatus.system.lockScreen === false ? "warn" : "ok"
                  }`}
                >
                  锁屏提醒：
                  {systemStatus.system.lockScreen === false
                    ? "系统已关闭"
                    : systemStatus.system.lockScreen
                      ? "已开启"
                      : "未知"}
                </span>
                <span
                  className={`notify-pill ${
                    systemStatus.system.displaySleep === false ? "warn" : "ok"
                  }`}
                >
                  息屏提醒：
                  {systemStatus.system.displaySleep === false
                    ? "系统已关闭"
                    : systemStatus.system.displaySleep
                      ? "已开启"
                      : "未知"}
                </span>
              </div>
            )}
            {systemStatus?.system?.lockScreen === false && (
              <p className="notify-warning">
                检测到系统关闭了「在屏幕锁定时显示通知」：锁屏时消息不会出现在锁屏上。打开系统通知设置，滚到底部把这一项打开即可。
              </p>
            )}
            {systemStatus?.system?.displaySleep === false && (
              <p className="notify-warning">
                系统关闭了「在显示器睡眠时显示通知」：息屏期间的通知不会显示。需要的话在系统通知设置底部打开。
              </p>
            )}
            <p>
              没看到通知时：打开「系统设置 → 通知 → Paopao」允许通知，并开启「在屏幕锁定时显示通知」和「在显示器睡眠时显示通知」。
            </p>
            <button
              className="ghost-btn compact"
              onClick={() => openNotificationSystemSettings()}
            >
              打开系统通知设置
            </button>
          </div>
        ) : (
          <div className="notify-help">
            <p>
              浏览器通知需要授权；macOS 锁屏提醒与后台运行时提醒请使用桌面版「泡泡.app」。
            </p>
            <button className="ghost-btn compact" onClick={() => void enableWebNotifications()}>
              允许浏览器通知
            </button>
          </div>
        )}
      </section>

      <h3
        className="settings-section-title"
        data-settings-section="device"
        data-testid="settings-section-title"
      >
        设备与隐私
      </h3>

      <section className="settings-group device-settings" data-testid="device-settings">
        <div className="settings-row">
          <span className="settings-icon">
            <Icon name={deviceIcon} size={17} />
          </span>
          <div>
            <b>本机设备</b>
            <small>
              {device.label} · {device.platformLabel}
              {device.osVersion ? ` ${device.osVersion}` : ""}
            </small>
          </div>
          <span className="settings-value">当前</span>
        </div>
        {/* 跨设备互动：显示当前账号有几台设备在线 */}
        <div className="settings-row" data-settings-keywords="在线 设备 多端 其他设备">
          <span className="settings-icon">
            <Icon name="smartphone" size={17} />
          </span>
          <div>
            <b>在线设备</b>
            <small>
              {deviceCount === null
                ? "加载中…"
                : deviceCount === 0
                  ? "暂无设备在线"
                  : deviceCount === 1
                    ? "只有这一台设备在线"
                    : `有 ${deviceCount} 台设备正在使用 Paopao`}
            </small>
          </div>
          <span className="settings-value">
            {deviceCount === null ? "…" : `${deviceCount}`}
          </span>
        </div>
        <div className="settings-row">
          <span className="settings-icon">
            <Icon name="expand" size={17} />
          </span>
          <div>
            <b>屏幕与布局</b>
            <small>
              {device.width} × {device.height}
              {device.dpr > 1 ? ` @${Number(device.dpr.toFixed(2))}x` : ""} ·{" "}
              {device.touch ? "触屏" : "鼠标/触控板"} ·{" "}
              {device.orientation === "portrait" ? "竖屏" : "横屏"} ·{" "}
              {device.twoPane ? "双栏" : "单栏"}
              {device.runtime === "web" ? "" : ` · ${device.runtimeLabel}`}
            </small>
          </div>
          <button
            className="ghost-btn compact"
            onClick={() => void copyDeviceInfo()}
            aria-label="复制本机设备信息"
          >
            复制
          </button>
        </div>
      </section>

      {/* 极速接通（方案 B 预连接）：默认开启；关闭后响铃阶段不提前握手（安全模式）。 */}
      <section className="settings-group">
        <div className="settings-row">
          <span className="settings-icon">
            <Icon name="spark" size={17} />
          </span>
          <div>
            <b>极速接通</b>
            <small>
              提前完成网络握手，接听后几乎立刻有声音；关闭后更省流量、响铃阶段不暴露网络地址（安全模式）
            </small>
            {fastCallHint && <small>{fastCallHint}</small>}
          </div>
          <label className="switch" title="开启/关闭极速接通">
            <input
              type="checkbox"
              checked={fastCall}
              onChange={(event) => changeFastCall(event.target.checked)}
            />
            <span />
          </label>
        </div>
      </section>

      <p className="settings-footnote device-footnote">
        同一账号可以在多台设备同时登录：消息、已读、免打扰和备注会实时同步；上面只是当前这台设备的识别结果。
      </p>

      {/* 安装到桌面 / 主屏幕：安卓、Mac、Windows 都能生成图标快捷方式。
          L-03：包一层 data-settings-aux，搜索「安装 / 程序坞」时能命中并跟着过滤。 */}
      <div className="settings-aux-item" data-settings-aux data-settings-keywords="安装 程序坞 桌面 主屏幕 快捷方式">
        <InstallShortcut variant="settings" onNotice={onNotice} />
      </div>

      <section className="settings-group">
        <div className="settings-row">
          <span className="settings-icon">
            <Icon name="checks" size={17} />
          </span>
          <div>
            <b>已读回执</b>
            <small>关系模式里可用，双方都可关闭</small>
          </div>
          <span className="settings-value">关系空间</span>
        </div>
        <div className="settings-row">
          <span className="settings-icon">
            <Icon name="shield" size={17} />
          </span>
          <div>
            <b>隐私与安全</b>
            <small>举报、黑名单、账号注销</small>
          </div>
          <span className="settings-value">已开启</span>
        </div>
        <div className="settings-row">
          <span className="settings-icon">
            <Icon name="shield" size={17} />
          </span>
          <div>
            <b>黑名单</b>
            <small>
              {blockedLoading
                ? "读取中…"
                : blockedUsers.length
                  ? `已拉黑 ${blockedUsers.length} 人 · 你仍可给对方发消息，对方无法给你发消息`
                  : "没有拉黑任何人"}
            </small>
          </div>
          {blockedUsers.length > 0 ? (
            <button
              className="ghost-btn compact"
              onClick={() => setBlockedOpen((value) => !value)}
            >
              {blockedOpen ? "收起" : "管理"}
            </button>
          ) : (
            <span className="settings-value muted">无</span>
          )}
        </div>
        {blockedOpen && blockedUsers.length > 0 && (
          <div className="settings-edit security-editor">
            {blockedUsers.map((user) => (
              <div className="settings-row" key={user.id} data-testid="blocked-user-row">
                <Avatar user={user} size={34} />
                <div>
                  <b>{user.name}</b>
                  <small>已拉黑 · 对方无法给你发消息</small>
                </div>
                <button
                  className="ghost-btn compact"
                  data-testid="unblock-user"
                  onClick={() => {
                    setBlockedError(null);
                    unblockUser(user.id)
                      .then(() => {
                        setBlockedUsers((previous) =>
                          previous.filter((item) => item.id !== user.id),
                        );
                        // 通知 App 重新拉 bootstrap：聊天页横幅 / 输入锁定要立刻解除。
                        onBlockedChanged();
                        onNotice(`已解除对 ${user.name} 的拉黑`);
                      })
                      .catch((error: unknown) => {
                        setBlockedError(
                          error instanceof Error ? error.message : "解除拉黑失败",
                        );
                      });
                  }}
                >
                  解除
                </button>
              </div>
            ))}
            {blockedError && <p className="form-error">{blockedError}</p>}
            <p className="security-note">
              解除拉黑后，对方可以重新给你发消息；被拉黑时自动解除的关系绑定不会恢复，需要重新绑定。
            </p>
          </div>
        )}
      </section>

      <section className="settings-group">
        {/* 备案号是运营/上架信息，不是终端用户需要处理的设置；只给管理员看，
            避免普通用户看到「待填」以为要自己填。 */}
        {me.isAdmin && (
          <div className="settings-row">
            <span className="settings-icon">
              <Icon name="lock" size={17} />
            </span>
            <div>
              <b>备案信息</b>
              <small>中国区上架前需填写 APP 备案号与 ICP 许可证号</small>
            </div>
            <span className="settings-value muted">待填</span>
          </div>
        )}
      </section>

      <h3
        className="settings-section-title"
        data-settings-section="about"
        data-testid="settings-section-title"
      >
        关于
      </h3>
      <section className="settings-group">
        <div className="settings-row settings-about-row">
          <span className="settings-icon settings-about-icon" aria-hidden="true">
            <span className="paopao-logo-mini" aria-hidden="true">🫧</span>
          </span>
          <div className="settings-about-info">
            <b>关于 Paopao</b>
            <small>
              跨设备网页 · 免安装 · 打开即用
            </small>
            <div className="settings-about-meta">
              <span className="settings-about-version">
                构建 {BUILD_ID === "dev" ? "开发版" : BUILD_ID.slice(0, 12)}
              </span>
              <a
                href="https://github.com/jakewjy/paopao"
                target="_blank"
                rel="noopener noreferrer"
                className="settings-about-link"
              >
                <Icon name="globe" size={12} />
                GitHub 源码
              </a>
            </div>
          </div>
        </div>
      </section>

      <h3
        className="settings-section-title"
        data-settings-section="session"
        data-testid="settings-section-title"
      >
        切换与退出
      </h3>

      <section className="settings-group account-switch-settings">
        <div className="settings-row">
          <span className="settings-icon">
            <Icon name="users" size={17} />
          </span>
          <div>
            <b>切换账号</b>
            <small>
              本机已记住 {open ? listAccounts().length : 0} 个账号 · 点一下换人，不用重新输密码
            </small>
          </div>
          <button
            type="button"
            className="ghost-btn compact"
            data-testid="settings-switch-account"
            onClick={onOpenAccountSwitch}
            aria-label="切换账号"
          >
            切换
          </button>
        </div>
      </section>

      <div className="settings-actions">
        <button
          className="ghost-btn"
          data-testid="settings-logout"
          onClick={() => {
            onLogout();
            onClose();
          }}
        >
          <Icon name="logout" size={16} />
          退出登录
        </button>
        {!confirmDelete ? (
          <button className="danger-ghost" onClick={() => setConfirmDelete(true)}>
            <Icon name="trash" size={16} />
            注销账号
          </button>
        ) : (
          <div className="confirm-box full">
            <p>
              注销会删除你的账号、你发出的消息和关系绑定，且不可恢复；
              和你单聊的人也会失去这段会话记录（包括他/她自己发的消息）。
              确定吗？
            </p>
            {error && <div className="form-error">{error}</div>}
            <div>
              <button className="ghost-btn" onClick={() => setConfirmDelete(false)}>
                取消
              </button>
              <button className="danger-btn" onClick={() => void remove()} disabled={busy}>
                {busy ? "注销中…" : "确认注销"}
              </button>
            </div>
          </div>
        )}
      </div>

      <p className="settings-footnote">
        「退出登录」会保留这个账号的资料，但本机不再保存登录状态，下次要重新输密码；
        公共电脑请退出登录。本机记住的账号可以在「切换账号」里管理——同时记住两个及以上账号时，
        才能单独移除其中某一个；只记住一个账号时只提供「添加账号」。
        正式上架前，这里还需要接入：手机号实名、隐私政策、用户协议、未成年人模式、内容审核与举报处置。
      </p>

      {/* L-03：滚过一屏后右下角出现「回到顶部」，点击平滑回顶后自动收起。 */}
      {settingsBackTopVisible && (
        <button
          type="button"
          className="settings-back-top"
          data-testid="settings-back-top"
          onClick={backToSettingsTop}
          aria-label="回到设置顶部"
          title="回到顶部"
        >
          <span aria-hidden="true">↑</span>
          回到顶部
        </button>
      )}

        {/* settings-main 和 settings-layout 关闭 */}
        </div>
      </div>

      <MessageSoundModal
        open={soundPickerOpen}
        onClose={() => setSoundPickerOpen(false)}
        activeId={notifyPrefs.customSoundId}
        onChange={(id) => onNotifyPrefsChange({ customSoundId: id })}
        onNotice={onNotice}
      />
    </Modal>
  );
}
