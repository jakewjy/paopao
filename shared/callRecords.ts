/**
 * 通话记录：前后端共用。
 *
 * 通话结束后服务端往会话里写一条 `type: "call"` 的消息，content 是这段 JSON。
 * 客户端用同一个解析器渲染，避免两边对状态文案和字段名理解不一致。
 */

export type CallRecordType = "audio" | "video";

export type CallRecordStatus =
  /** 接通后正常挂断。 */
  | "answered"
  /** 响铃到超时，双方都没接。 */
  | "missed"
  /** 对方点了拒绝。 */
  | "rejected"
  /** 被叫正在通话/呼叫中，客户端自动拒接（不是主动拒绝）。 */
  | "busy"
  /** 双方都点了接听，但媒体/ICE 一直没连通（通话实际没接通）。 */
  | "failed"
  /** 呼叫方在接通前取消。 */
  | "cancelled"
  /** 接通后因为掉线/断网中断。 */
  | "interrupted";

export type CallRecord = {
  callType: CallRecordType;
  status: CallRecordStatus;
  /** 接通时长（秒）；未接通为 0。 */
  duration: number;
  /** 群通话记录（单聊不填）。 */
  group?: boolean;
  /** 群通话参与人数，含发起人（单聊不填）。 */
  participants?: number;
};

export const CALL_RECORD_STATUSES: readonly CallRecordStatus[] = [
  "answered",
  "missed",
  "rejected",
  "busy",
  "failed",
  "cancelled",
  "interrupted",
];

const MAX_DURATION_SECONDS = 24 * 60 * 60;

/** 解析消息 content；脏数据返回 null，界面回退到普通「通话记录」。 */
export function parseCallRecord(raw: string): CallRecord | null {
  let data: any;
  try {
    data = JSON.parse(String(raw ?? ""));
  } catch {
    return null;
  }
  if (!data || typeof data !== "object") return null;
  if (data.callType !== "audio" && data.callType !== "video") return null;
  if (!CALL_RECORD_STATUSES.includes(data.status)) return null;
  const duration = Number(data.duration);
  if (!Number.isFinite(duration) || duration < 0) return null;
  const group = data.group === true;
  const participants = Number(data.participants);
  return {
    callType: data.callType,
    status: data.status,
    duration: Math.min(MAX_DURATION_SECONDS, Math.floor(duration)),
    ...(group
      ? {
          group: true,
          participants:
            Number.isFinite(participants) && participants > 0
              ? Math.min(200, Math.floor(participants))
              : 1,
        }
      : {}),
  };
}
