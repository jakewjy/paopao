import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { generateRequestDetails, generateVAPIDKeys, sendNotification } from "web-push";
import {
  giftMessageSummary,
  parseGiftMessageContent,
} from "../../shared/gifts.ts";
import { formatPokeNotice, parsePokeMessageContent } from "../../shared/pokes.ts";
import {
  deletePushSubscriptionById,
  deletePushSubscriptionByEndpoint,
  listPushSubscriptions,
  upsertPushSubscription,
  type DB,
} from "./db.ts";
import type { Message, User } from "./types.ts";

/**
 * Web Push：用户关掉页面 / App 进后台时，用电系统通知把来电和新消息推过去。
 *
 * 设计原则：
 * - 推送只是「锦上添花」：VAPID 配置、订阅、发送任何一步失败都只打日志，
 *   绝不把异常抛进通话 / 消息主流程（realtime.ts 的 invite、broadcastMessage）；
 * - 浏览器 / 推送服务随时可能注销订阅，发送返回 404/410 时直接删除该条，
 *   下次不会再对着废订阅发；
 * - VAPID 密钥优先读环境变量，没配就首次使用时生成并持久化到
 *   `.data/push.json`（0600）。密钥必须稳定：换一次私钥，已经订阅的浏览器
 *   全部收不到推送，只能重新订阅。
 */

/** 浏览器 pushManager.subscribe() 返回的订阅（前端会去掉 expirationTime 再上报）。 */
export type PushSubscriptionInput = {
  endpoint: string;
  keys: { p256dh: string; auth: string };
};

/** 推送保留时长（秒）：来电短、未接来电长、消息 1 小时、测试最短。 */
export const PUSH_TTL_CALL = 120;
export const PUSH_TTL_MISSED = 600;
/** 消息推送保留时长：1 小时，过时就不值得再弹。 */
export const PUSH_TTL_MESSAGE = 3600;
export const PUSH_TTL_TEST = 60;

const DEFAULT_VAPID_SUBJECT = "mailto:paopao@paopao.app";
const PUSH_TIMEOUT_MS = 10_000;

type VapidConfig = {
  publicKey: string;
  privateKey: string;
  subject: string;
};

/** 一次推送实际要发的内容（加密前）。 */
type PushDelivery = {
  endpoint: string;
  keys: { p256dh: string; auth: string };
  payload: string;
  ttl: number;
};

let config: VapidConfig | null = null;
let configLoaded = false;

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function envValue(name: string): string {
  return (process.env[name] ?? "").trim();
}

function configFilePath(): string {
  return process.env.PUSH_CONFIG_FILE
    ? path.resolve(process.env.PUSH_CONFIG_FILE)
    : path.join(process.cwd(), ".data", "push.json");
}

function readConfigFile(): VapidConfig | null {
  const file = configFilePath();
  try {
    if (!existsSync(file)) return null;
    const parsed = JSON.parse(readFileSync(file, "utf8")) as Partial<VapidConfig>;
    const publicKey = typeof parsed?.publicKey === "string" ? parsed.publicKey.trim() : "";
    const privateKey =
      typeof parsed?.privateKey === "string" ? parsed.privateKey.trim() : "";
    const subject =
      typeof parsed?.subject === "string" && parsed.subject.trim()
        ? parsed.subject.trim()
        : DEFAULT_VAPID_SUBJECT;
    if (!publicKey || !privateKey) {
      console.error(`[push] ${file} 里的 VAPID 密钥不完整，将重新生成`);
      return null;
    }
    return { publicKey, privateKey, subject };
  } catch (error) {
    console.error(`[push] 读取 VAPID 配置失败（${file}）：`, errorMessage(error));
    return null;
  }
}

function writeConfigFile(value: VapidConfig): void {
  const file = configFilePath();
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  try {
    // writeFileSync 的 mode 只在新建文件时生效；老文件也收紧到 0600。
    chmodSync(file, 0o600);
  } catch {
    // 某些文件系统（Windows / 网络盘）不支持 chmod，忽略即可。
  }
}

function resolveConfig(): VapidConfig | null {
  const envPublic = envValue("VAPID_PUBLIC_KEY");
  const envPrivate = envValue("VAPID_PRIVATE_KEY");
  const envSubject = envValue("VAPID_SUBJECT");

  // 1. 环境变量优先：生产环境由部署脚本注入，不落盘。
  if (envPublic && envPrivate) {
    return {
      publicKey: envPublic,
      privateKey: envPrivate,
      subject: envSubject || DEFAULT_VAPID_SUBJECT,
    };
  }
  if (envPublic || envPrivate) {
    console.error(
      "[push] VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY 必须成对配置，本次改用本地密钥文件",
    );
  }

  // 2. 本地密钥文件（默认 .data/push.json）。
  const fromFile = readConfigFile();
  if (fromFile) {
    return { ...fromFile, subject: envSubject || fromFile.subject };
  }

  // 3. 首次使用：生成一对 VAPID 密钥并持久化，重启后复用同一把公钥。
  try {
    const keys = generateVAPIDKeys();
    const value: VapidConfig = {
      publicKey: keys.publicKey,
      privateKey: keys.privateKey,
      subject: envSubject || DEFAULT_VAPID_SUBJECT,
    };
    try {
      writeConfigFile(value);
    } catch (error) {
      // 写不进去也不影响本次运行（只是重启后公钥会变、旧订阅失效）。
      console.error(
        `[push] VAPID 密钥写入失败（${configFilePath()}），本次运行仍可使用：`,
        errorMessage(error),
      );
    }
    return value;
  } catch (error) {
    console.error("[push] 生成 VAPID 密钥失败：", errorMessage(error));
    return null;
  }
}

/** 懒加载：第一次真正用到推送时才初始化，避免拖慢服务启动。 */
function loadConfig(): VapidConfig | null {
  if (configLoaded) return config;
  configLoaded = true;
  try {
    config = resolveConfig();
    if (!config) {
      console.error("[push] Web Push 未启用：VAPID 配置初始化失败");
    } else {
      console.log(`[push] Web Push 已就绪（VAPID 公钥 ${config.publicKey.slice(0, 12)}…）`);
    }
  } catch (error) {
    console.error("[push] Web Push 初始化失败：", errorMessage(error));
    config = null;
  }
  return config;
}

/** 推送能力是否可用（VAPID 配置是否就绪）；初始化失败返回 false，不影响其它功能。 */
export function isPushEnabled(): boolean {
  return loadConfig() !== null;
}

/** 浏览器 pushManager.subscribe() 用的 VAPID 公钥（base64url）；不可用时返回 null。 */
export function getPushPublicKey(): string | null {
  return loadConfig()?.publicKey ?? null;
}

/** 保存/刷新当前登录用户的订阅（同 endpoint 换账号时改归属）。 */
export function savePushSubscription(
  db: DB,
  userId: string,
  sub: PushSubscriptionInput,
): void {
  upsertPushSubscription(db, userId, sub);
}

/** 删除当前登录用户自己的某条订阅；endpoint 不属于该用户时不删。 */
export function removePushSubscription(
  db: DB,
  userId: string,
  endpoint: string,
): void {
  const target = endpoint.trim();
  if (!target) return;
  const owned = listPushSubscriptions(db, userId).some(
    (item) => item.endpoint === target,
  );
  if (owned) deletePushSubscriptionByEndpoint(db, target);
}

/**
 * 这个用户当前有没有可用的推送订阅。
 *
 * 主叫在对方离线时用这个值告诉用户「对方能不能收到离线提醒」，
 * 没有订阅时不要把「已发送来电提醒」说成一定会响。
 */
export function userHasPushSubscription(db: DB, userId: string): boolean {
  try {
    return listPushSubscriptions(db, userId).length > 0;
  } catch {
    // 查询失败按「没有订阅」处理，只影响一句提示文案。
    return false;
  }
}

// ── 发送 ────────────────────────────────────────────────────

/**
 * 真正的发送实现：web-push 负责 VAPID JWT + aes128gcm 加密。
 * 测试里通过 __setPushTransportForTests 换掉，避免真的请求外网。
 */
let transport: (delivery: PushDelivery) => Promise<void> = async (delivery) => {
  const current = loadConfig();
  if (!current) throw new Error("Web Push 未配置");
  await sendNotification(
    { endpoint: delivery.endpoint, keys: delivery.keys },
    delivery.payload,
    {
      TTL: delivery.ttl,
      timeout: PUSH_TIMEOUT_MS,
      vapidDetails: {
        subject: current.subject,
        publicKey: current.publicKey,
        privateKey: current.privateKey,
      },
    },
  );
};

function pushStatusOf(error: unknown): number | null {
  const status = (error as { statusCode?: unknown } | null | undefined)?.statusCode;
  return typeof status === "number" ? status : null;
}

/**
 * 给一个用户的所有订阅发同一条 payload，返回成功条数。
 * 单个订阅失败不影响其它订阅；404/410 表示订阅已注销，顺手删掉。
 */
async function deliverToUser(
  db: DB,
  userId: string,
  payload: Record<string, unknown>,
  ttl: number,
): Promise<number> {
  if (!loadConfig()) return 0;
  let subscriptions;
  try {
    subscriptions = listPushSubscriptions(db, userId);
  } catch (error) {
    console.error("[push] 读取推送订阅失败：", errorMessage(error));
    return 0;
  }
  if (!subscriptions.length) return 0;

  const body = JSON.stringify(payload);
  let sent = 0;
  await Promise.all(
    subscriptions.map(async (subscription) => {
      try {
        await transport({
          endpoint: subscription.endpoint,
          keys: { p256dh: subscription.p256dh, auth: subscription.authKey },
          payload: body,
          ttl,
        });
        sent += 1;
      } catch (error) {
        const status = pushStatusOf(error);
        if (status === 404 || status === 410) {
          try {
            deletePushSubscriptionById(db, subscription.id);
          } catch (deleteError) {
            console.error("[push] 删除失效订阅失败：", errorMessage(deleteError));
          }
          return;
        }
        console.error(
          `[push] 推送失败（${status ?? "网络错误"}）：`,
          errorMessage(error),
        );
      }
    }),
  );
  return sent;
}

/** fire-and-forget 任务集合：只为测试收尾用，正常流程不 await。 */
const pendingTasks = new Set<Promise<void>>();

function queueDelivery(
  db: DB,
  userId: string,
  payload: Record<string, unknown>,
  ttl: number,
  label: string,
): void {
  const task = deliverToUser(db, userId, payload, ttl)
    .then(() => undefined)
    .catch((error) => {
      // 兜底：deliverToUser 基本不会抛，但推送绝不能让通话主流程报错。
      console.error(`[push] ${label}推送异常：`, errorMessage(error));
    });
  pendingTasks.add(task);
  void task.finally(() => {
    pendingTasks.delete(task);
  });
}

function callTypeLabel(callType: "audio" | "video"): string {
  return callType === "video" ? "视频" : "语音";
}

/**
 * 来电推送（fire-and-forget）。在线用户也会推：多设备/页面在后台时
 * 系统通知比 WebSocket 更可靠；点开 App 后有窗口直接接听。
 */
export function notifyCallPush(
  db: DB,
  opts: {
    toUserId: string;
    fromUser: User;
    callType: "audio" | "video";
    conversationId: string;
    callId?: string;
    groupName?: string;
  },
): void {
  try {
    const label = callTypeLabel(opts.callType);
    const groupName = opts.groupName?.trim();
    const title = groupName
      ? `${groupName} 群${label}通话`
      : `📞 ${opts.fromUser.name} 来电`;
    const body = groupName
      ? `邀请你加入群${label}通话 · 点击打开泡泡接听`
      : `邀请你${label}通话 · 点击打开泡泡接听`;
    const callId = opts.callId || opts.conversationId;
    queueDelivery(
      db,
      opts.toUserId,
      {
        kind: "call",
        title,
        body,
        callId,
        conversationId: opts.conversationId,
        callType: opts.callType,
        tag: `paopao-call-${callId}`,
      },
      PUSH_TTL_CALL,
      "来电",
    );
  } catch (error) {
    console.error("[push] 组装来电推送失败：", errorMessage(error));
  }
}

/** 未接来电推送（fire-and-forget）：响铃超时且被叫全程离线时发。 */
export function notifyMissedCallPush(
  db: DB,
  opts: {
    toUserId: string;
    fromUser: User;
    callType: "audio" | "video";
    conversationId: string;
    groupName?: string;
  },
): void {
  try {
    const label = callTypeLabel(opts.callType);
    const groupName = opts.groupName?.trim();
    const title = groupName
      ? `未接来电 · ${groupName}`
      : `未接来电 · ${opts.fromUser.name}`;
    const body = groupName
      ? `群${label}通话 · 点击打开泡泡回拨`
      : `${label}通话 · 点击打开泡泡回拨`;
    queueDelivery(
      db,
      opts.toUserId,
      {
        kind: "missed-call",
        title,
        body,
        conversationId: opts.conversationId,
        callType: opts.callType,
        tag: `paopao-missed-${opts.conversationId}`,
      },
      PUSH_TTL_MISSED,
      "未接来电",
    );
  } catch (error) {
    console.error("[push] 组装未接来电推送失败：", errorMessage(error));
  }
}

/** 推送正文最多 140 字符：系统通知栏放不下更多。 */
const MESSAGE_BODY_MAX = 140;

/**
 * 一条消息压成一行推送摘要：文字取原文，媒体类型用 [图片] 这类占位。
 *
 * `toUserId` 是这条推送的收件人：拍一拍区分视角——被拍的人看到
 * 「“A” 拍了拍你」，其它视角（例如以后拍一拍进了群聊）看到完整文案
 * 「“A” 拍了拍 “B”」。
 */
function messagePushBody(message: Message, toUserId = ""): string {
  const oneLine = (text: string): string => {
    const chars = Array.from(text.replace(/\s+/g, " ").trim());
    if (chars.length <= MESSAGE_BODY_MAX) return chars.join("");
    // 截断后总长（含省略号）仍不超过 140。
    return `${chars.slice(0, MESSAGE_BODY_MAX - 1).join("")}…`;
  };
  switch (message.type) {
    case "image":
      return "[图片]";
    case "voice":
      return "[语音]";
    case "sticker":
      return "[表情]";
    case "file": {
      try {
        const parsed = JSON.parse(message.content) as { name?: unknown };
        const name = typeof parsed?.name === "string" ? parsed.name.trim() : "";
        return oneLine(name ? `[文件]${name}` : "[文件]");
      } catch {
        return "[文件]";
      }
    }
    case "poll":
      return "[投票]";
    case "chat_record":
      return "[聊天记录]";
    case "gift": {
      const gift = parseGiftMessageContent(message.content);
      // 有附赠时用共享摘要（「[礼物] 玫瑰 · 附赠 520 泡泡币」）；
      // 没有附赠时保持历史文案「[礼物]玫瑰」逐字不变（旧记录 / 旧客户端兼容）。
      if (gift && gift.coinAmount > 0) return oneLine(giftMessageSummary(gift));
      return oneLine(gift ? `[礼物]${gift.giftName}` : "[礼物]");
    }
    case "poke": {
      // 正文是 PokeMessageContent JSON：被拍者看到「“A” 拍了拍你」，
      // 其它收件人看到「“A” 拍了拍 “B”」；坏数据降级成「拍了拍你」。
      return oneLine(formatPokeNotice(parsePokeMessageContent(message.content), toUserId));
    }
    case "call":
      return "[通话]";
    default:
      return oneLine(message.content);
  }
}

/**
 * 离线消息推送（fire-and-forget）：收件人锁屏 / 切后台 / 离线时，把新消息用
 * 系统通知推过去；点通知回到对应会话（url = /?c=<conversationId>）。
 *
 * 拉黑、AI 账号、在线且活跃、免打扰这些过滤在 realtime.ts 组装收件人时做；
 * 这里只兜一层「免打扰且不是特别关心」，并保证组装 / 发送的失败只打日志，
 * 绝不抛进消息主流程。
 */
export function notifyMessagePush(
  db: DB,
  opts: {
    /** 收件人（会话成员，非发送者）。 */
    toUserId: string;
    fromUser: User;
    message: Message;
    /** 群聊名；单聊不传。 */
    groupName?: string;
    /** 收件人对该会话的免打扰状态（server 端从 conversation_members 查询后传入）。 */
    muted: boolean;
    /** 特别关心：免打扰也推。 */
    priority: boolean;
  },
): void {
  try {
    // 免打扰且不是特别关心：页面内已经静音，系统推送也不打扰。
    if (opts.muted && !opts.priority) return;
    const isGroup = opts.groupName !== undefined;
    const groupName = opts.groupName?.trim();
    const conversationId = opts.message.conversationId;
    queueDelivery(
      db,
      opts.toUserId,
      {
        kind: "message",
        title: isGroup ? groupName || "群聊" : opts.fromUser.name,
        // 群消息把发送者放在副标题；单聊标题已经是发送者昵称，不需要。
        ...(isGroup ? { subtitle: opts.fromUser.name } : {}),
        // 收件人 id 用于选择视角（拍一拍：被拍者看到「拍了拍你」）。
        body: messagePushBody(opts.message, opts.toUserId),
        conversationId,
        // 同一会话同 tag：后到的消息替换前一条通知，不刷屏。
        // tag 与页面内浏览器通知（notifications.ts 的 `paopao-<会话 id>`）保持一致：
        // 桌面标签页隐藏 >3 分钟（away=true）但 JS 仍在运行时，页面会自己先弹一条
        // `new Notification`，服务端同时也会推这条离线通知；同 tag 让后到的那条
        // 直接替换前一条，通知中心不会出现两条重复提醒。
        tag: `paopao-${conversationId}`,
        url: `/?c=${encodeURIComponent(conversationId)}`,
        silent: false,
      },
      PUSH_TTL_MESSAGE,
      "消息",
    );
  } catch (error) {
    console.error("[push] 组装消息推送失败：", errorMessage(error));
  }
}

/** 设置面板「发送测试推送」：返回成功条数（没订阅 / 未启用都返回 0）。 */
export async function sendTestPush(db: DB, userId: string): Promise<number> {
  try {
    return await deliverToUser(
      db,
      userId,
      {
        kind: "test",
        title: "泡泡推送测试",
        // 推送现在同时覆盖离线来电和新消息，测试文案把两件事都说清楚。
        body: "离线提醒已开启（来电 + 新消息）",
        tag: "paopao-test",
      },
      PUSH_TTL_TEST,
    );
  } catch (error) {
    console.error("[push] 测试推送失败：", errorMessage(error));
    return 0;
  }
}

// ── 仅供测试的钩子（生产代码不要调用）───────────────────────

/** 替换发送实现；传 null 恢复成真实的 web-push 发送。 */
export function __setPushTransportForTests(
  fn: ((delivery: PushDelivery) => Promise<void>) | null,
): void {
  transport =
    fn ??
    (async (delivery) => {
      const current = loadConfig();
      if (!current) throw new Error("Web Push 未配置");
      await sendNotification(
        { endpoint: delivery.endpoint, keys: delivery.keys },
        delivery.payload,
        {
          TTL: delivery.ttl,
          timeout: PUSH_TIMEOUT_MS,
          vapidDetails: {
            subject: current.subject,
            publicKey: current.publicKey,
            privateKey: current.privateKey,
          },
        },
      );
    });
}

/** 等所有 fire-and-forget 推送任务结束（测试断言用）。 */
export async function __flushPushForTests(): Promise<void> {
  while (pendingTasks.size > 0) {
    await Promise.allSettled([...pendingTasks]);
  }
}

/** 清掉进程内缓存的 VAPID 配置，模拟「服务重启」（测试用）。 */
export function __resetPushConfigForTests(): void {
  config = null;
  configLoaded = false;
}

/**
 * 用当前 VAPID 配置构造一次真实的加密推送请求（不发网络请求，测试用）。
 * 用来验证公钥/私钥可用、payload 能加密、请求头里有 VAPID 授权与 TTL。
 */
export function __buildPushRequestForTests(
  sub: PushSubscriptionInput,
  payload: string,
  ttl: number,
): ReturnType<typeof generateRequestDetails> {
  const current = loadConfig();
  if (!current) throw new Error("Web Push 未配置");
  return generateRequestDetails(
    { endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth } },
    payload,
    {
      TTL: ttl,
      vapidDetails: {
        subject: current.subject,
        publicKey: current.publicKey,
        privateKey: current.privateKey,
      },
    },
  );
}
