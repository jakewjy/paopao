import { useEffect, useMemo } from "react";
import type { CallState } from "../types.ts";
import type { GroupCallState } from "./useGroupCall.ts";
import {
  initCallAlerts,
  startIncomingAlert,
  startRingbackAlert,
  stopIncomingAlert,
  stopRingbackAlert,
  updateCallAlertSettings,
  type IncomingCallAlert,
} from "../callAlerts.ts";

type Params = {
  /** 1:1 通话状态（useCall）。 */
  direct: CallState | null;
  /** 群通话状态（useGroupCall）。 */
  group: GroupCallState | null;
  /** 设置里的「通话提醒」开关。 */
  enabled: boolean;
  /** 桌面版息屏/锁屏时是否点亮屏幕。 */
  wakeScreen: boolean;
};

/**
 * 把 1:1 / 群通话的状态变化翻译成「通话提醒」模块的指令：
 * - 有人打进来（incoming）→ 响铃 + 后台系统通知 + 标题闪烁；
 * - 自己打出去（calling/ringing）→ 回铃音；
 * - 接听/拒接/挂断/超时/其他设备接听 → 立刻停铃、撤通知、恢复标题。
 *
 * 只订阅状态，不碰通话本身；通话组件不需要知道铃声怎么实现。
 */
export function useCallAlerts({ direct, group, enabled, wakeScreen }: Params) {
  // 提醒模块是单例：App 生命周期内只初始化一次，退出登录时清理。
  useEffect(() => initCallAlerts(), []);

  useEffect(() => {
    updateCallAlertSettings({ enabled, wakeScreen });
  }, [enabled, wakeScreen]);

  const incoming = useMemo<IncomingCallAlert | null>(() => {
    if (direct?.status === "incoming" && direct.id) {
      return {
        kind: "direct",
        callId: direct.id,
        conversationId: direct.conversationId,
        type: direct.type,
        title: direct.peer.name,
      };
    }
    if (group?.status === "incoming" && group.id) {
      return {
        kind: "group",
        callId: group.id,
        conversationId: group.conversationId,
        type: group.type,
        title: group.groupName,
        initiator: group.initiator.name,
      };
    }
    return null;
  }, [direct, group]);

  useEffect(() => {
    if (incoming) startIncomingAlert(incoming);
    else stopIncomingAlert();
  }, [incoming]);

  const outgoingRinging = Boolean(
    (direct &&
      direct.direction === "outgoing" &&
      (direct.status === "calling" || direct.status === "ringing")) ||
      (group && group.direction === "outgoing" && group.status === "ringing"),
  );

  useEffect(() => {
    if (outgoingRinging) startRingbackAlert();
    else stopRingbackAlert();
  }, [outgoingRinging]);
}
