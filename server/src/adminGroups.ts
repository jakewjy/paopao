import type { DB } from "./db.ts";

/**
 * 管理员「群聊」页签的只读视图。
 *
 * 和普通用户看会话不同，这里不走成员校验：管理员可以列出服务器上的全部群、
 * 直接读群消息，用来处理举报和同学之间的纠纷。不改任何数据，只读。
 */
export type AdminGroupSummary = {
  id: string;
  name: string;
  avatarColor: string;
  memberCount: number;
  messageCount: number;
  createdAt: number;
  lastMessageAt: number | null;
  ownerName: string | null;
  /** 当前管理员自己是否已经是群成员（决定按钮显示「加入」还是「进入」）。 */
  joined: boolean;
};

export type AdminGroupMessageView = {
  id: string;
  seq: number;
  senderId: string;
  senderName: string;
  senderColor: string;
  type: string;
  content: string;
  createdAt: number;
  recalledAt: number | null;
};

const GROUP_NAME_FALLBACK = "群聊";
const DELETED_USER = "已注销用户";
const DEFAULT_LIMIT = 40;
const MAX_LIMIT = 100;

function summaryOf(row: any): AdminGroupSummary {
  return {
    id: String(row.id),
    name: String(row.name ?? "").trim() || GROUP_NAME_FALLBACK,
    avatarColor: String(row.avatar_color ?? "#0A84FF"),
    memberCount: Number(row.member_count ?? 0),
    messageCount: Number(row.message_count ?? 0),
    createdAt: Number(row.created_at ?? 0),
    lastMessageAt:
      row.last_message_at == null ? null : Number(row.last_message_at),
    ownerName: row.owner_name == null ? null : String(row.owner_name),
    joined: Boolean(row.joined),
  };
}

export function listAdminGroups(db: DB, viewerId: string): AdminGroupSummary[] {
  const rows = db
    .prepare(
      `SELECT c.id, c.name, c.avatar_color, c.created_at,
              (SELECT COUNT(*) FROM conversation_members cm
                WHERE cm.conversation_id = c.id) AS member_count,
              (SELECT COUNT(*) FROM messages m
                WHERE m.conversation_id = c.id) AS message_count,
              (SELECT MAX(m.created_at) FROM messages m
                WHERE m.conversation_id = c.id) AS last_message_at,
              (SELECT u.name FROM users u WHERE u.id = c.owner_id) AS owner_name,
              (SELECT COUNT(*) FROM conversation_members jm
                WHERE jm.conversation_id = c.id AND jm.user_id = ?) AS joined
       FROM conversations c
       WHERE c.kind = 'group'`,
    )
    .all(viewerId) as unknown as any[];
  // 最近有消息的群排前面；从没说过话的按建群时间排。
  return rows
    .map(summaryOf)
    .sort(
      (a, b) =>
        (b.lastMessageAt ?? b.createdAt) - (a.lastMessageAt ?? a.createdAt),
    );
}

export function getAdminGroup(
  db: DB,
  conversationId: string,
  viewerId: string,
): AdminGroupSummary | null {
  const row = db
    .prepare(
      `SELECT c.id, c.name, c.avatar_color, c.created_at,
              (SELECT COUNT(*) FROM conversation_members cm
                WHERE cm.conversation_id = c.id) AS member_count,
              (SELECT COUNT(*) FROM messages m
                WHERE m.conversation_id = c.id) AS message_count,
              (SELECT MAX(m.created_at) FROM messages m
                WHERE m.conversation_id = c.id) AS last_message_at,
              (SELECT u.name FROM users u WHERE u.id = c.owner_id) AS owner_name,
              (SELECT COUNT(*) FROM conversation_members jm
                WHERE jm.conversation_id = c.id AND jm.user_id = ?) AS joined
       FROM conversations c
       WHERE c.id = ? AND c.kind = 'group'`,
    )
    .get(viewerId, conversationId) as any;
  return row ? summaryOf(row) : null;
}

/**
 * 倒序取一页群消息（和客户端翻历史一样用 seq 游标），返回时再正序。
 * 撤回过的消息保留占位：content 已被清空，recalledAt 有值。
 */
export function listAdminGroupMessages(
  db: DB,
  conversationId: string,
  viewerId: string,
  beforeSeq?: number | null,
  limit = DEFAULT_LIMIT,
): { group: AdminGroupSummary; messages: AdminGroupMessageView[]; hasMore: boolean } {
  const group = getAdminGroup(db, conversationId, viewerId);
  if (!group) throw new Error("group-not-found");
  const size = Math.min(
    Math.max(Math.floor(Number.isFinite(limit) ? limit : DEFAULT_LIMIT), 1),
    MAX_LIMIT,
  );
  const cursor = Number.isFinite(beforeSeq as number) ? Number(beforeSeq) : null;
  const rows = db
    .prepare(
      `SELECT m.id, m.seq, m.sender_id, m.type, m.content, m.created_at, m.recalled_at,
              u.name AS sender_name, u.avatar_color AS sender_color
       FROM messages m
       LEFT JOIN users u ON u.id = m.sender_id
       WHERE m.conversation_id = ? AND (? IS NULL OR m.seq < ?)
       ORDER BY m.seq DESC
       LIMIT ?`,
    )
    .all(conversationId, cursor, cursor, size + 1) as unknown as any[];

  const hasMore = rows.length > size;
  const page = (hasMore ? rows.slice(0, size) : rows).reverse();
  return {
    group,
    hasMore,
    messages: page.map((row) => ({
      id: String(row.id),
      seq: Number(row.seq),
      senderId: String(row.sender_id),
      senderName: String(row.sender_name ?? DELETED_USER),
      senderColor: String(row.sender_color ?? "#94A3B8"),
      type: String(row.type ?? "text"),
      content: String(row.content ?? ""),
      createdAt: Number(row.created_at),
      recalledAt: row.recalled_at == null ? null : Number(row.recalled_at),
    })),
  };
}
