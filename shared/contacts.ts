/**
 * 通讯录相关的共用限制：好友备注和群名称。
 * 服务端校验和客户端输入框共用同一份上限，避免两边对不上。
 */

/** 好友备注最多 20 个字（按 Unicode 码点计，emoji 算一个）。 */
export const FRIEND_REMARK_MAX = 20;

/** 群名称最多 30 个字，创建群聊和修改群名称共用。 */
export const GROUP_NAME_MAX = 30;

/** 去掉换行、制表符和首尾空白；空字符串表示「没有备注 / 恢复昵称」。 */
export function normalizeRemark(value: unknown): string {
  return String(value ?? "")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
}

/** 群名称只保留一行：换行和连续空白压成一个空格。 */
export function normalizeGroupName(value: unknown): string {
  return String(value ?? "")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
}

/** 按 Unicode 码点计算长度，避免 emoji 被算成两个字符。 */
export function textLength(value: string): number {
  return Array.from(value).length;
}
