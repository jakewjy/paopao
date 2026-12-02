/**
 * 拍一拍（参考微信）的服务端实现：`sendPoke` 是唯一写入口。
 *
 * 设计要点（见 POKE_SPEC.md §3 / §4）：
 * - 不新增表 / 列：复用 `messages`，`type = 'poke'`，`sender_id` = 拍的人；
 *   正文是 `shared/pokes.ts` 的 PokeMessageContent JSON（双方昵称快照）；
 * - 走和其它消息一样的 seq 分配、会话 lastMessage、未读、广播、离线推送链路，
 *   唯一区别是客户端按 `type === "poke"` 渲染成居中文案、不能撤回 / 编辑 / 转发；
 * - 单聊：拍对方（忽略调用方传的 target，兼容第一轮「无 body」调用），被对方拉黑 403；
 * - 群聊：必须说明拍谁（targetUserId），可以是群里任一成员、也可以是自己；群聊不做单向拉黑校验。
 *   AI 助手 / 文件传输助手（kind = assistant）仍然 400。
 * - 冷却按「同一 sender 最近一条 poke 的 created_at」查库判断，不依赖进程内存，
 *   重启后仍然生效；检查放在 `BEGIN IMMEDIATE` 事务里，避免并发双击绕过冷却。
 * - 禁言和发消息同一口径：被管理员禁言（且不是管理员）时 403，文案复用 `muteError`。
 */
import { randomUUID } from "node:crypto";
import { isAiAssistantUserId } from "../../shared/aiUser.ts";
import {
  POKE_COOLDOWN_MESSAGE,
  POKE_COOLDOWN_MS,
  POKE_TARGET_NOT_MEMBER_MESSAGE,
  POKE_TARGET_REQUIRED_MESSAGE,
  POKE_UNSUPPORTED_MESSAGE,
  buildPokeMessageContent,
} from "../../shared/pokes.ts";
import {
  getConversation,
  getPeer,
  getPokeSuffixFor,
  getUserById,
  getUserMute,
  hasBlocked,
  isAdminUser,
  isMember,
  muteError,
  type DB,
} from "./db.ts";
import { AppError } from "./errors.ts";
import type { Message } from "./types.ts";

/**
 * 同一账号全局 2 秒冷却内不能再拍（服务端最终校验，客户端只做防抖）。
 * 按「同 sender 最近一条 poke 的 created_at」判断：不依赖内存，重启后仍生效。
 */
function assertPokeCooldown(db: DB, fromUserId: string, now: number): void {
  const last = db
    .prepare(
      `SELECT created_at FROM messages
       WHERE sender_id = ? AND type = 'poke'
       ORDER BY created_at DESC LIMIT 1`,
    )
    .get(fromUserId) as { created_at: number } | undefined;
  if (!last) return;
  const elapsed = now - Number(last.created_at);
  if (elapsed < POKE_COOLDOWN_MS) throw new AppError(429, POKE_COOLDOWN_MESSAGE);
}

/**
 * 算出这次拍一拍的被拍者（id + 昵称快照）。
 * - 单聊：固定拍对方，忽略 targetUserId（第一轮无 body 调用照旧可用）；
 * - 群聊：targetUserId 必填，必须是本群成员（可以等于自己 = 拍自己）；
 * - 其它（文件传输助手等）：不能拍。
 */
function resolvePokeTarget(
  db: DB,
  conversation: { kind: "direct" | "group" | "assistant" },
  conversationId: string,
  fromUserId: string,
  targetUserId: string | null | undefined,
): { toUserId: string; toName: string; toSuffix: string } {
  if (conversation.kind === "group") {
    const target = typeof targetUserId === "string" ? targetUserId.trim() : "";
    if (!target) throw new AppError(400, POKE_TARGET_REQUIRED_MESSAGE);
    if (!isMember(db, conversationId, target)) {
      throw new AppError(400, POKE_TARGET_NOT_MEMBER_MESSAGE);
    }
    const targetUser = getUserById(db, target);
    if (!targetUser) throw new AppError(400, POKE_TARGET_NOT_MEMBER_MESSAGE);
    // 群聊用成员自己的昵称（群成员列表口径；备注优先只用于单聊 peer）。
    // 被拍者文案口径：好友专属 > 全局后缀 > 默认（微信式「朋友拍了拍我的____」），
    // 一起存进消息快照，之后修改不影响历史。
    return {
      toUserId: targetUser.id,
      toName: targetUser.name,
      toSuffix: getPokeSuffixFor(db, targetUser.id, fromUserId),
    };
  }
  if (conversation.kind === "direct") {
    // getPeer 自带「只有单聊支持」的判断，并附带「我给他设置的备注」作为展示名。
    const peer = getPeer(db, conversationId, fromUserId);
    // AI 助手也放在 direct 会话里（users.is_ai = 1），一样不能拍。
    if (peer.isAi || isAiAssistantUserId(peer.id)) {
      throw new AppError(400, POKE_UNSUPPORTED_MESSAGE);
    }
    // 微信式单向拉黑：只有「对方拉黑了我」才拦，文案和发消息完全一致；群聊不受影响。
    if (hasBlocked(db, peer.id, fromUserId)) {
      throw new AppError(403, "对方已将你拉黑，消息无法发送");
    }
    return {
      toUserId: peer.id,
      toName: peer.name,
      // 好友专属 > 全局后缀 > 默认（空）。
      toSuffix: getPokeSuffixFor(db, peer.id, fromUserId),
    };
  }
  // 文件传输助手（kind = assistant）等：不是真人会话，不能拍。
  throw new AppError(400, POKE_UNSUPPORTED_MESSAGE);
}

/**
 * 拍一拍：校验会话 / 成员 / 禁言 / 目标（单聊对方、群成员或自己）/ 拉黑 / 冷却，
 * 然后落一条 poke 消息。
 *
 * @param targetUserId 群聊必填：要拍谁（群里任一成员，可以是自己）；单聊忽略。
 * @param now 可注入的当前时间（测试用）；消息 created_at 与冷却判断都用它，
 *            保证「传入 now + POKE_COOLDOWN_MS 之后可以继续拍」可测。
 */
export function sendPoke(
  db: DB,
  conversationId: string,
  fromUserId: string,
  targetUserId?: string | null,
  now = Date.now(),
): Message {
  const conversation = getConversation(db, conversationId);
  if (!conversation) throw new AppError(404, "会话不存在");
  if (!isMember(db, conversationId, fromUserId)) {
    throw new AppError(403, "你不在这个会话里");
  }
  // 禁言拦截和 createMessage 同一个口径：拍一拍也是落库的消息，被禁言账号不能靠它继续骚扰。
  // 管理员账号不会被禁言，这里再兜一层（和 createMessage 一致，避免误操作关住审核员）。
  if (!isAdminUser(db, fromUserId)) {
    const mute = getUserMute(db, fromUserId);
    if (mute.muted) throw muteError(mute);
  }
  const fromUser = getUserById(db, fromUserId);
  if (!fromUser) throw new AppError(404, "用户不存在");

  const { toUserId, toName, toSuffix } = resolvePokeTarget(
    db,
    conversation,
    conversationId,
    fromUserId,
    targetUserId,
  );
  const content = buildPokeMessageContent({
    toUserId,
    toName,
    fromName: fromUser.name,
    // 被拍者的自定义后缀快照；空 = 默认文案（老消息没有这个字段也照常渲染）。
    toSuffix,
  });
  const id = `m_${randomUUID()}`;
  const clientMsgId = `poke_${randomUUID()}`;

  // 和 createSystemMessage 一样的「事务内分配 seq」写法：BEGIN IMMEDIATE 先拿写锁，
  // 并发拍（双击 / 多端同时点）不会撞唯一索引，冷却检查也不会被并发绕过。
  db.exec("BEGIN IMMEDIATE");
  try {
    assertPokeCooldown(db, fromUserId, now);
    const seqRow = db
      .prepare(
        "SELECT COALESCE(MAX(seq), 0) + 1 AS seq FROM messages WHERE conversation_id = ?",
      )
      .get(conversationId) as any;
    const seq = Number(seqRow.seq);
    db.prepare(
      `INSERT INTO messages
       (id, conversation_id, seq, sender_id, type, content, client_msg_id, created_at)
       VALUES (?, ?, ?, ?, 'poke', ?, ?, ?)`,
    ).run(id, conversationId, seq, fromUserId, content, clientMsgId, now);
    db.exec("COMMIT");
    return {
      id,
      conversationId,
      seq,
      senderId: fromUserId,
      type: "poke",
      content,
      createdAt: now,
      clientMsgId,
    };
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
