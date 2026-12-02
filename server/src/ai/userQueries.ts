/**
 * 「泡泡 AI 助手」能帮用户查的 13 条只读查询（未读 / 提醒 / 最近 / 联系人 / 群聊 /
 * 心情 / 公告 / 资料 / 搜索 / 附近 / 在线 / 时间 / 帮助）。
 *
 * 设计边界：
 * - 只查**本人**的数据，手机号一律打码，附近只给人数、不给位置；
 * - 结果由服务端确定性地生成（即时、不烧模型、可测试），只有闲聊才调模型；
 * - 不在这里做命令识别 / 额度判断，那些在 userEngine.ts。
 */
import type { DB } from "../db.ts";
import {
  getNearbySettings,
  getUserById,
  getUserMood,
  listAnnouncements,
  listConversations,
  listNearbyPeople,
  listReminders,
  searchMessages,
} from "../db.ts";
import {
  formatAiQuotaText,
  type AiUserCommandId,
  type AiUserQuota,
} from "../../../shared/aiUser.ts";
import { NEARBY_DEFAULT_RADIUS } from "../../../shared/nearby.ts";
import { formatReminderDistance } from "../../../shared/reminders.ts";
import type { Message } from "../types.ts";

/** 一次查询的结果：标题 + 若干行（引擎拼成一条 AI 消息发回去）。 */
export type AiUserQueryResult = {
  title: string;
  lines: string[];
};

/** 查询能用到但没有落库的运行时信息（在线状态 / 当前额度）。 */
export type AiUserQueryContext = {
  isOnline?: (userId: string) => boolean;
  /** 「帮助」里展示今天的额度；不传就不显示具体数字。 */
  quota?: AiUserQuota;
  now?: number;
};

const WEEKDAYS = ["星期日", "星期一", "星期二", "星期三", "星期四", "星期五", "星期六"];

function truncateChars(text: string, max: number): string {
  const chars = Array.from(String(text ?? ""));
  if (chars.length <= max) return chars.join("");
  // 省略号也算进上限里：返回长度始终 ≤ max。
  return `${chars.slice(0, Math.max(1, max - 1)).join("")}…`;
}

function oneLine(text: string): string {
  return String(text ?? "").replace(/\s+/g, " ").trim();
}

/** 手机号打码：138****0001。对非手机号（例如占位 phone）原样返回空串。 */
function maskPhone(phone: string): string {
  const value = String(phone ?? "").trim();
  if (!/^1[3-9]\d{9}$/.test(value)) return "未绑定";
  return `${value.slice(0, 3)}****${value.slice(-4)}`;
}

/** 查询结果里出现的任何 11 位手机号都打码，避免聊天摘要把别人手机号带出来。 */
function maskPhoneNumbers(text: string): string {
  return String(text ?? "").replace(/(?<!\d)(1[3-9]\d{9})(?!\d)/g, (match) => {
    return `${match.slice(0, 3)}****${match.slice(-4)}`;
  });
}

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

function formatDateTime(timestamp: number, now = Date.now()): string {
  const date = new Date(timestamp);
  const time = `${pad(date.getHours())}:${pad(date.getMinutes())}`;
  // 同一年不重复写年份，读起来更像聊天。
  if (date.getFullYear() === new Date(now).getFullYear()) {
    return `${date.getMonth() + 1}月${date.getDate()}日 ${time}`;
  }
  return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日 ${time}`;
}

function formatDate(timestamp: number): string {
  const date = new Date(timestamp);
  return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日`;
}

/** 一条消息压成查询结果里的一行摘要；媒体消息用可读占位。 */
function messagePreview(message: Message): string {
  switch (message.type) {
    case "text":
      return truncateChars(oneLine(message.content), 28);
    case "image":
      return "[图片]";
    case "voice":
      return "[语音]";
    case "file":
      return "[文件]";
    case "sticker":
      return "[表情]";
    case "poll":
      return "[投票]";
    case "call":
      return "[通话]";
    case "chat_record":
      return "[聊天记录]";
    case "poke":
      // 拍一拍正文是 JSON，查询摘要不能把原始 JSON 念给用户听。
      return "[拍一拍]";
    default:
      return "[消息]";
  }
}

/**
 * 查询结果里的发送者名字：本人显示「我」，单聊显示对方昵称，群聊查发送者昵称。
 * 只用于展示，不暴露任何联系方式。
 */
function senderNameOf(
  db: DB,
  userId: string,
  conversationTitle: string,
  conversationKind: string,
  message: Message,
): string {
  if (message.senderId === userId) return "我";
  if (conversationKind === "group") {
    return getUserById(db, message.senderId)?.name ?? "群成员";
  }
  return conversationTitle;
}

function noData(title: string, line: string): AiUserQueryResult {
  return { title, lines: [line] };
}

function resolveAiUserQuery(
  db: DB,
  userId: string,
  command: AiUserCommandId,
  arg: string,
  context: AiUserQueryContext,
): AiUserQueryResult {
  const now = context.now ?? Date.now();
  switch (command) {
    case "unread": {
      const unread = listConversations(db, userId)
        // AI 会话自己的未读不算「谁找过你」；用户不想看的时候也不需要它提醒。
        .filter((item) => item.unreadCount > 0 && !item.peer.isAi)
        .sort(
          (a, b) =>
            (b.lastMessage?.createdAt ?? 0) - (a.lastMessage?.createdAt ?? 0),
        )
        .slice(0, 8);
      if (unread.length === 0) return noData("未读消息", "现在没有未读消息，挺清净的。");
      return {
        title: "未读消息",
        lines: unread.map((item) => {
          const preview = item.lastMessage
            ? `（最新：${messagePreview(item.lastMessage)}）`
            : "";
          return `· ${item.peer.name}：${item.unreadCount} 条${preview}`;
        }),
      };
    }

    case "reminders": {
      const reminders = listReminders(db, userId)
        .filter((item) => item.enabled)
        .slice(0, 8);
      if (reminders.length === 0) {
        return noData("我的提醒", "现在没有待办的提醒，可以安心摸鱼。");
      }
      return {
        title: "我的提醒",
        lines: reminders.map(
          (item) => `· ${item.title}（${formatReminderDistance(item.nextAt, now)}）`,
        ),
      };
    }

    case "recent": {
      const recent = listConversations(db, userId)
        .filter((item) => item.lastMessage && !item.peer.isAi)
        .sort(
          (a, b) =>
            (b.lastMessage?.createdAt ?? 0) - (a.lastMessage?.createdAt ?? 0),
        )
        .slice(0, 5);
      if (recent.length === 0) return noData("最近消息", "最近还没有聊天消息。");
      return {
        title: "最近消息",
        lines: recent.map((item) => {
          const sender = senderNameOf(
            db,
            userId,
            item.peer.name,
            item.kind,
            item.lastMessage!,
          );
          return `· [${item.peer.name}] ${sender}：${messagePreview(item.lastMessage!)}`;
        }),
      };
    }

    case "contacts": {
      const contacts = listConversations(db, userId)
        .filter((item) => item.kind === "direct" && !item.peer.isAi)
        .sort((a, b) => {
          const at = a.lastMessage?.createdAt ?? 0;
          const bt = b.lastMessage?.createdAt ?? 0;
          return bt - at;
        });
      if (contacts.length === 0) {
        return noData("联系人", "你还没有单聊好友，可以去「通讯录」加一个。");
      }
      const names = contacts.slice(0, 12).map((item) => `· ${item.peer.name}`);
      return {
        title: "联系人",
        lines: [
          `共 ${contacts.length} 位联系人：`,
          ...names,
          ...(contacts.length > names.length
            ? [`· 还有 ${contacts.length - names.length} 位…`]
            : []),
        ],
      };
    }

    case "groups": {
      const groups = listConversations(db, userId)
        .filter((item) => item.kind === "group")
        .sort((a, b) => {
          const at = a.lastMessage?.createdAt ?? 0;
          const bt = b.lastMessage?.createdAt ?? 0;
          return bt - at;
        });
      if (groups.length === 0) return noData("群聊", "你还没有加入任何群聊。");
      const lines = groups
        .slice(0, 12)
        .map((item) => `· ${item.peer.name}（${item.memberCount} 人）`);
      return {
        title: "群聊",
        lines: [
          `共加入了 ${groups.length} 个群：`,
          ...lines,
          ...(groups.length > lines.length
            ? [`· 还有 ${groups.length - lines.length} 个群…`]
            : []),
        ],
      };
    }

    case "mood": {
      const mood = getUserMood(db, userId);
      if (!mood) {
        return noData("我的心情", "还没设置今天的心情，可以点自己的头像去选一个。");
      }
      return {
        title: "我的心情",
        lines: [
          `现在的心情：${mood.emoji ? `${mood.emoji} ` : ""}${mood.label}`,
          ...(mood.note ? [`配文：「${mood.note}」`] : []),
          `设置时间：${formatDateTime(mood.setAt, now)}`,
        ],
      };
    }

    case "announcements": {
      const announcements = listAnnouncements(db, userId, false, 3);
      if (announcements.length === 0) return noData("公告", "最近没有新公告。");
      return {
        title: "公告",
        lines: announcements.map(
          (item) => `· ${item.title}（${formatDate(item.publishedAt)}）`,
        ),
      };
    }

    case "profile": {
      const me = getUserById(db, userId);
      if (!me) return noData("我的资料", "用户不存在。");
      // User 类型不带加入时间；只读自己这一行，避免为展示多改公共接口。
      const createdAt = Number(
        (
          db.prepare("SELECT created_at FROM users WHERE id = ?").get(userId) as any
        )?.created_at ?? 0,
      );
      return {
        title: "我的资料",
        lines: [
          `昵称：${me.name}`,
          `签名：${me.bio || "还没写签名"}`,
          `手机号：${maskPhone(me.phone)}`,
          ...(createdAt ? [`加入时间：${formatDate(createdAt)}`] : []),
        ],
      };
    }

    case "search": {
      const keyword = String(arg ?? "").trim();
      if (!keyword) {
        return noData(
          "搜索聊天记录",
          "想搜什么？发「/搜索 关键词」，比如「/搜索 火锅」。",
        );
      }
      // 排除 AI 助手会话本身：否则搜「/搜索 打球」会命中自己刚发的那条命令，
      // 而且 AI 聊天记录不算用户想找的「聊天记录」。
      const aiConversationId = listConversations(db, userId).find(
        (item) => item.peer.isAi,
      )?.id;
      const hits = searchMessages(db, userId, keyword, { limit: 8 })
        .filter((hit) => hit.conversationId !== aiConversationId)
        .slice(0, 5);
      if (hits.length === 0) {
        return noData("搜索聊天记录", `没在自己的聊天记录里搜到「${keyword}」。`);
      }
      return {
        title: "搜索聊天记录",
        lines: hits.map((hit) => {
          const sender = senderNameOf(
            db,
            userId,
            hit.conversationTitle,
            hit.conversationKind,
            hit.message,
          );
          return `· [${hit.conversationTitle}] ${sender}：${truncateChars(oneLine(hit.snippet), 40)}`;
        }),
      };
    }

    case "nearby": {
      const settings = getNearbySettings(db, userId);
      if (!settings.visible || settings.lat == null || settings.lng == null) {
        return noData(
          "附近",
          "你还没在「附近的人」里公开位置，打开位置可见后我才能告诉你附近有多少人。",
        );
      }
      const people = listNearbyPeople(
        db,
        userId,
        { lat: settings.lat, lng: settings.lng },
        NEARBY_DEFAULT_RADIUS,
        context.isOnline,
      );
      // 只给人数：不列人、不给距离和位置，避免 AI 成为「查附近是谁」的工具。
      return {
        title: "附近",
        lines: [
          people.length > 0
            ? `附近 ${NEARBY_DEFAULT_RADIUS / 1000} 公里内有 ${people.length} 个人公开了位置。`
            : `附近 ${NEARBY_DEFAULT_RADIUS / 1000} 公里内暂时没有别人公开位置。`,
        ],
      };
    }

    case "online": {
      const contacts = listConversations(db, userId).filter(
        (item) => item.kind === "direct" && !item.peer.isAi,
      );
      const online = contacts.filter((item) => context.isOnline?.(item.peer.id));
      if (online.length === 0) return noData("谁在线", "你的好友现在都不在线。");
      const names = online.slice(0, 12).map((item) => `· ${item.peer.name}`);
      return {
        title: "谁在线",
        lines: [
          `共 ${online.length} 位好友在线：`,
          ...names,
          ...(online.length > names.length
            ? [`· 还有 ${online.length - names.length} 位…`]
            : []),
        ],
      };
    }

    case "time": {
      const date = new Date(now);
      return {
        title: "时间",
        lines: [
          `今天是 ${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日 ${WEEKDAYS[date.getDay()]}，` +
            `现在是 ${pad(date.getHours())}:${pad(date.getMinutes())}（服务器本地时间）。`,
        ],
      };
    }

    case "help":
    default: {
      const quotaLine = context.quota
        ? `今天的额度：${formatAiQuotaText(context.quota)}，每天 0 点重置。`
        : "普通用户每天有聊天和查询额度，管理员不限量，每天 0 点重置。";
      return {
        title: "帮助",
        lines: [
          "我能帮你查自己的数据：未读消息、提醒、最近消息、联系人、群聊、心情、公告、我的资料、聊天记录搜索、附近人数、谁在线和时间。",
          "斜杠命令和自然语言都行，例如「/未读」「我有什么没读的消息」「/搜索 火锅」。",
          quotaLine,
          "我只看得到你自己的数据：不能查别人的手机号 / 聊天记录 / 位置，也不能替你发消息、改资料或删数据。",
        ],
      };
    }
  }
}

/**
 * 执行一条查询。结果统一做一次手机号打码，保证任何入口都不会把手机号原样带出去。
 */
export function runAiUserQuery(
  db: DB,
  userId: string,
  command: AiUserCommandId,
  arg: string,
  context: AiUserQueryContext = {},
): AiUserQueryResult {
  const result = resolveAiUserQuery(db, userId, command, String(arg ?? ""), context);
  return {
    title: result.title,
    lines: result.lines.map((line) => maskPhoneNumbers(String(line ?? ""))),
  };
}

/** 查询结果的最大长度（远小于单条消息 5000 字上限；按 Unicode 码点算）。 */
const AI_USER_QUERY_REPLY_MAX = 1800;

/**
 * 把书面标点洗成真人聊天的习惯（§6.8.3）：
 * - `；` / `、` / `——` → `，`；去掉 `（）` `《》` 引号 / 省略号；
 * - 合并连续重复标点，去掉行尾的逗号 / 句号；
 * - 保留 `，：！？`。
 */
function cleanHumanPunctuation(text: string): string {
  let value = String(text ?? "").trim();
  value = value.replace(/[—–]{1,2}/g, "，");
  value = value.replace(/[；;]/g, "，");
  value = value.replace(/、/g, "，");
  // 括号 / 引号 / 书名号 / 方括号替换成空格再合并，而不是直接删：
  // 直接删会把「12:00（服务器本地时间）」「例如「/未读」」粘成一串。
  value = value.replace(/[（）()「」『』“”‘’"'【】\[\]《》〈〉]/g, " ");
  value = value.replace(/…+|\.{3,}/g, "");
  // 合并连续空白（含全角空格），再去掉标点前的空格 / 行首行尾空格。
  value = value.replace(/[ \t\u3000]+/g, " ");
  value = value.replace(/ +([，：！？。])/g, "$1");
  value = value.replace(/([，。！？：])\1+/g, "$1");
  // 先合并空白再 trim 再收尾：括号替换成空格后行尾可能变成「了。 」，
  // 如果直接用 `。+$` 匹配不到，trim 之后句号又会冒出来。
  value = value.trim().replace(/[。.\s]+$/g, "").trim();
  value = value.replace(/[，,]+$/g, "");
  return value.trim();
}

/**
 * 查询结果拼成一条「像人说话」的纯文本消息（§6.8.3）：
 *
 * ```
 * 未读消息
 * 苏晚：2 条
 * 周末小分队：1 条
 * ```
 *
 * - 标题单独一行、不加粗；`· ` 条目去掉前缀、一条一行，标题 / 条目之间用单换行；
 * - 标点清洗成口语习惯（不用分号 / 顿号 / 破折号 / 括号 / 引号 / 书名号 / 省略号，行尾不留句号）；
 * - 手机号打码在 runAiUserQuery 里已经做完（顺序不变），总长仍 ≤ 1800 字。
 */
export function formatAiUserQueryReply(result: AiUserQueryResult): string {
  const title = cleanHumanPunctuation(String(result.title ?? "")) || "查询结果";
  const source =
    result.lines.length > 0 ? result.lines : ["暂时没有可显示的内容。"];
  const lines: string[] = [];
  for (const raw of source) {
    // `· ` 只是查询内部的条目前缀，对用户输出时去掉。
    const line = cleanHumanPunctuation(String(raw ?? "").replace(/^·+\s*/, ""));
    if (line) lines.push(line);
  }
  const body = lines.join("\n");
  return truncateChars(body ? `${title}\n${body}` : title, AI_USER_QUERY_REPLY_MAX);
}
