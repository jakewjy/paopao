import type {
  MiniGameDefinition,
  MiniGameRecordInput,
  MiniGameSocial,
  MiniGameStat,
} from "../../../../shared/miniapps.ts";
import type { User } from "../../types.ts";
import type { ServerEvent } from "../../ws.ts";

/** 所有小游戏组件共用的入口参数。 */
export type MiniGameProps = {
  me: User;
  game: MiniGameDefinition;
  /** 当前难度；棋类只有 classic。 */
  variant: string;
  /** 服务端汇总的个人战绩，用来显示历史最好成绩。 */
  stat: MiniGameStat | null;
  /** 好友等级、搭档等级和最近对手；OnlineLobby / 对局条用来显示 Lv。 */
  social: MiniGameSocial | null;
  onVariantChange: (variant: string) => void;
  /** 单人游戏结束时上报一局；联机结果由服务端落库。 */
  onResult: (input: MiniGameRecordInput) => void;
  onNotice: (text: string) => void;
  /** 联机对局结束后刷新个人战绩与排行榜。 */
  onOnlineFinished: () => void;
  /** 派对房间用：收起游戏回到小程序大厅，但不退出房间。 */
  onBackToHub?: () => void;
  sendEvent: (event: ServerEvent) => void;
  /** 联机对局进行中拦截「返回」，避免误触直接判负。 */
  registerLeaveGuard: (guard: (() => boolean) | null) => void;
  /** 从好友邀请进来时，自动用房间码加入。 */
  autoJoinCode: string | null;
  onAutoJoinConsumed: () => void;
  /** 从好友等级卡「邀战」进来时，自动建房并邀请该好友。 */
  autoInviteUserId: string | null;
  onAutoInviteConsumed: () => void;
};
