import type { UserMood } from "../../shared/moods.ts";
import type { FestivalTuning } from "../../shared/festivals.ts";
import type { MomentMusic, MusicSong } from "../../shared/music.ts";
import type { PollState } from "../../shared/polls.ts";
import type {
  Announcement,
  AnnouncementAudience,
  Reminder,
  ReminderCenterCounts,
} from "../../shared/reminders.ts";
import type {
  CoupleBindReward,
  CustomRelationshipMode,
  CustomRelationshipSnapshot,
  RelationshipMode,
} from "../../shared/relationships.ts";
import type {
  RelationshipArchive,
  RelationshipHandoverSnapshot,
} from "../../shared/relationshipHandover.ts";
import type { StickerSettings } from "../../shared/stickers.ts";

export type {
  Announcement,
  AnnouncementAudience,
  CustomRelationshipMode,
  CustomRelationshipSnapshot,
  MomentMusic,
  MusicSong,
  PollState,
  Reminder,
  ReminderCenterCounts,
  StickerSettings,
};

/**
 * 当前心情。结构定义在 shared/moods.ts，前后端共用。
 * 服务端只返回未过期的心情，客户端也会在到期时自动隐藏。
 */
export type {
  MoodBadge,
  MoodHistory,
  MoodHistoryDay,
  MoodHistoryStats,
  MoodKey,
  MoodTone,
  UserMood,
} from "../../shared/moods.ts";

export type User = {
  id: string;
  phone: string;
  name: string;
  avatarColor: string;
  avatarUrl?: string;
  bio: string;
  /**
   * 自定义「拍一拍」后缀（微信式「朋友拍了拍我的____」）：空 / 没有 = 默认文案。
   * 只在本人接口（/api/me、bootstrap）里用于设置回显，别人看到的是消息正文里的快照。
   */
  pokeSuffix?: string;
  /** 是否已设置登录密码；老账号可能仍用演示验证码。 */
  hasPassword: boolean;
  /** 内容审核员：可以进入审核中心。 */
  isAdmin?: boolean;
  /**
   * 「泡泡 AI 助手」系统账号（固定 id `u_ai_assistant`）。
   *
   * 它也是一个用户，但和普通用户不同：不能登录、不能进群 / 通话 / 绑定关系，
   * 每个用户只和它有一条单聊。前端据此把它渲染成侧栏特殊行、聊天页 AI 模式，
   * 群聊 / 文件传输助手里不要用这个字段。契约见 shared/aiUser.ts。
   */
  isAi?: boolean;
  /** 当前心情；没有设置或已经过期时没有这个字段。 */
  mood?: UserMood;
  /**
   * 我给这个用户设置的备注名。备注只对我可见：有备注时 name 已经是备注名，
   * 对方自己的昵称放在 nickname 里。
   */
  remark?: string;
  /** 对方自己的昵称；只有我设置了备注时才会返回。 */
  nickname?: string;
  /**
   * 是否已经看过「注册后第一屏」。
   * 新注册账号为 false，服务端标记后为 true；老账号默认 true。
   */
  onboardingSeen?: boolean;
};

/** 密保问题：找回密码时回答的那套问题（只有题干，答案永远不下发）。 */
export type SecurityQuestionMode = "preset" | "custom";

export type SecurityQuestion = {
  id: string;
  source: SecurityQuestionMode;
  prompt: string;
  /** 预设模式下来自题库的 id；自定义问题没有。 */
  presetId?: string;
};

export type PresetSecurityQuestion = {
  id: string;
  prompt: string;
};

export type SecurityLimits = {
  minCustom: number;
  minPreset: number;
  max: number;
};

/**
 * 头像只需要这几个字段。附近的人不是好友，没有手机号等账号字段，
 * 也可以直接复用 Avatar 和心情标签。
 *
 * bio / nickname / remark 是可选的：点了头像之后的大图预览会顺手展示签名，
 * 但群聊、附近的人等场景不一定拿得到这两个字段，所以不强制。
 */
export type AvatarUser = Pick<
  User,
  "id" | "name" | "avatarColor" | "avatarUrl" | "mood"
> & {
  bio?: string;
  /** 对方自己的昵称；只有设置了备注时才有。 */
  nickname?: string;
  /** 我给对方设置的备注名。 */
  remark?: string;
};

export type MessageType =
  | "text"
  | "image"
  | "voice"
  | "file"
  | "sticker"
  | "system"
  /** 通话结束后服务端写入的通话记录，content 是 CallRecord JSON。 */
  | "call"
  /** 群投票：content 只存 { pollId }，题目与票数在 poll 上。 */
  | "poll"
  /** 转聊天记录（合并转发）：content 是 ChatRecordContent JSON，见 shared/chatRecords.ts。 */
  | "chat_record"
  /** 好友礼物：content 是 GiftMessageContent JSON，见 shared/gifts.ts。 */
  | "gift"
  /** 拍一拍：content 是 PokeMessageContent JSON，见 shared/pokes.ts。 */
  | "poke";

// 好友礼物与亲密度：目录 / 规则 / 纯函数 / 数据结构都在 shared/gifts.ts，
// 客户端统一从这里转出，避免各处手写一份（契约见
// dsh-scratchpad/gift-intimacy-contract.md §四）。
import type { GiftSendResult } from "../../shared/gifts.ts";

export type {
  AdminIntimacyAdjustInput,
  AdminIntimacyAdjustment,
  AdminIntimacyAdjustResult,
  AdminIntimacyHistory,
  AdminIntimacyMode,
  AdminIntimacyPair,
  AdminIntimacyUser,
  GiftChatMessage,
  GiftDefinition,
  GiftFriendDetail,
  GiftFriendIntimacy,
  GiftMessageContent,
  GiftRecord,
  GiftSendInput,
  GiftSendResult,
  GiftSummary,
  IntimacyUpdatedEvent,
} from "../../shared/gifts.ts";

/**
 * POST /api/gifts/send 的响应（客户端版）：服务端返回的 `message` 是已落库的
 * 礼物消息，客户端拿到的是完整 `Message`，直接按 id 去重插进对应会话。
 */
export type GiftSendResponse = Omit<GiftSendResult, "message"> & {
  message: Message;
};

export type StickerKind = "builtin" | "custom";

/** Reference carried inside a sticker message content JSON. */
export type StickerRef = {
  kind: StickerKind;
  stickerId: string;
};

/** A user-created sticker stored on the server. */
export type CustomSticker = {
  id: string;
  name: string;
  url: string;
  createdAt: number;
  /** null / undefined 表示「单个表情」；否则属于这个自建表情包。 */
  packId?: string | null;
};

/** A user-created sticker pack (WeChat-style 我的表情包). */
export type CustomStickerPack = {
  id: string;
  name: string;
  coverStickerId: string | null;
  sortOrder: number;
  createdAt: number;
  updatedAt: number;
};

/** One result from the online sticker search (demo: public web image search). */
export type StickerSearchHit = {
  id: string;
  title: string;
  thumbUrl: string;
  source?: string;
  width?: number;
  height?: number;
};

export type ConversationKind = "direct" | "group" | "assistant";

/** 语音消息的转写结果；按 mediaId 在服务端唯一。 */
export type MessageTranscript = {
  mediaId: string;
  text: string;
  lang: string;
  engine: string;
  durationMs?: number;
  updatedAt?: number;
};

export type Message = {
  id: string;
  conversationId: string;
  seq: number;
  senderId: string;
  type: MessageType;
  content: string;
  createdAt: number;
  clientMsgId?: string;
  pending?: boolean;
  failed?: boolean;
  /**
   * 本地发送失败的原因（只出现在本机乐观消息上，服务端不下发）。
   * blocked = 被对方拉黑，消息没有发出、也不会投递给对方。
   */
  failedReason?: "blocked";
  /** 客户端本地标记：这条消息断线时只进了发送队列，还没有真正写进 socket。 */
  queued?: boolean;
  /**
   * 撤回时间。有值时原消息内容已经清空，客户端只显示「撤回一条消息」；
   * 发送后 5 分钟内本人可以撤回。
   */
  recalledAt?: number;
  /** 语音消息携带已有的转写结果（对方转过或自己发过时由服务端带回）。 */
  transcript?: MessageTranscript | null;
  /** P1：引用回复的目标消息快照。 */
  replyTo?: MessageReplyRef | null;
  /** P1：表情回应聚合，已按数量降序。 */
  reactions?: MessageReaction[];
  /** P1：最后一次编辑时间；有值就在气泡上标「已编辑」。 */
  editedAt?: number;
  /** P1：编辑次数。 */
  editCount?: number;
  /** P1：投票消息附带的完整投票状态。 */
  poll?: PollState | null;
  /** P1：当前用户是否收藏了这条消息。 */
  favorited?: boolean;
};

/** 被引用消息的元信息。 */
export type MessageReplyRef = {
  messageId: string;
  senderId: string;
  type: MessageType;
  preview: string;
  /** 原消息现在是否已被撤回/删除。 */
  recalled?: boolean;
};

/** 一条消息上某个 emoji 的聚合结果。 */
export type MessageReaction = {
  emoji: string;
  count: number;
  /** 当前查看者是否点过。 */
  mine: boolean;
  userIds: string[];
};

/** 一条编辑历史。 */
export type MessageEditRecord = {
  id: string;
  messageId: string;
  oldContent: string;
  editedBy: string;
  editedAt: number;
};

/** 一条还没发出去的定时消息。 */
export type ScheduledMessage = {
  id: string;
  conversationId: string;
  userId: string;
  type: MessageType;
  content: string;
  replyToId?: string | null;
  clientMsgId?: string | null;
  sendAt: number;
  status: "pending" | "sent" | "cancelled";
  messageId?: string | null;
  createdAt: number;
};

/** 全局搜索结果。 */
export type MessageSearchHit = {
  message: Message;
  conversationId: string;
  conversationTitle: string;
  conversationKind: ConversationKind;
  snippet: string;
};

/** 收藏列表里的一条。 */
export type FavoriteMessage = {
  message: Message;
  conversationId: string;
  conversationTitle: string;
  conversationKind: ConversationKind;
  savedAt: number;
};

/**
 * 一段关系的完整状态（情侣 / 兄弟 / 闺蜜 / 家人共用）。
 * `active` 为 false 时没有任何其它字段。
 */
export type RelationshipState = {
  active: boolean;
  /** 关系模式；active 时一定有。 */
  mode?: RelationshipMode;
  bindingId?: string;
  partner?: User;
  /** 关系开始时间（毫秒时间戳，一般是绑定时间或纪念日当天零点）。 */
  since?: number;
  /** 从 since 算起第几天；面板 hero 和纪念日提醒都用它。 */
  days?: number;
  /** 已读回执是否开启（只有绑定关系之间才可见）。 */
  readReceipts?: boolean;
  /** 当前模式下的配色 id，见 shared/relationships.ts。 */
  theme?: string;
  /** 纪念日 / 结拜日 / 相识日 / 家庭日，YYYY-MM-DD。 */
  anniversary?: string;
  /** 绑定时间（毫秒）；情侣新手任务用它判断 7 天窗口与「第一条消息」。 */
  boundAt?: number;
  /** userId -> 情侣昵称（只包含设置过的用户）。 */
  nicknames?: Record<string, string>;
  /** 纪念日是否被用户确认 / 修改过。 */
  anniversaryConfirmed?: boolean;
  /**
   * 自建关系（`c_` 开头的模式 id）的绑定快照：双方都按这同一份名称 / 图标 /
   * 颜色渲染，即使发起人后来删掉模板也不影响。内置模式没有这个字段。
   */
  custom?: CustomRelationshipSnapshot;
  /**
   * 这段关系是由「承接」产生的历史快照（承接自哪种模式、旧关系第几天）。
   * 面板据此显示「承接自情侣关系 · 第 N 天接着走」，不依赖已删除的档案行。
   */
  handover?: RelationshipHandoverSnapshot;
};

/**
 * 旧名字：兼容朋友圈、设置页等还按「情侣」语义调用 RelationshipState 的组件。
 * 新代码请用 RelationshipState；接口返回的字段名 `couple` 也仍然沿用旧名。
 */
export type CoupleState = RelationshipState;

export type Conversation = {
  id: string;
  kind: ConversationKind;
  peer: User;
  lastMessage: Message | null;
  unreadCount: number;
  lastReadSeq: number;
  peerReadSeq: number;
  /** 是否和对方有绑定关系（任意模式）。 */
  isPartner: boolean;
  /** 和对方的那段关系；没有绑定时是 { active: false }。字段名沿用旧名 couple。 */
  couple: RelationshipState;
  memberCount: number;
  members?: User[];
  ownerId?: string;
  /** 当前用户是否开启了消息免打扰（限时免打扰到期后按未开启处理）。 */
  muted: boolean;
  /** 限时免打扰的结束时间；永久免打扰时没有这个字段。 */
  muteUntil?: number;
  /** 特别关心：免打扰也提醒，带专属提示音。 */
  priority: boolean;
  /** 是否把这个会话置顶（只影响自己的列表；文件传输助手恒为 false）。 */
  pinned: boolean;
  /** 手动标为未读：只影响自己的列表，打开会话后清除；不倒退阅读水位。 */
  markedUnread: boolean;
  /**
   * 本人清空聊天记录的水位：seq 小于等于它的消息对本人不可见。
   * 换设备 / 多窗口时用它判断「另一端清空了」，从而清掉本地缓存。
   */
  clearedSeq: number;
  /**
   * 单向拉黑：我是否拉黑了对方。拉黑后我仍然可以发消息（对方能收到），
   * 但对方无法回复。只有单聊会有这个字段；群聊 / AI 会话不适用。
   */
  blockedByMe?: boolean;
  /**
   * 单向拉黑：对方是否拉黑了我。被拉黑后我不能发消息、只能看历史，
   * 会话仍保留在列表里。只有单聊会有这个字段。
   */
  blockedByPeer?: boolean;
};

/** 提醒中心「特别关心」一栏里的一行。 */
export type PriorityConversation = {
  conversationId: string;
  peer: User;
  kind: ConversationKind;
  unreadCount: number;
  lastMessage: Message | null;
};

/** 提醒中心接口返回的整包数据。 */
export type ReminderCenterData = {
  announcements: Announcement[];
  reminders: Reminder[];
  priority: PriorityConversation[];
  counts: ReminderCenterCounts;
  anniversary: {
    active: boolean;
    date?: string;
    nextAt?: number;
    days?: number;
    partnerName?: string;
    reminderId?: string;
  };
};

export type MediaUpload = {
  id: string;
  mime: string;
  size: number;
  /** Original file name, only present for file uploads. */
  name?: string;
  createdAt: number;
};

/** 已在聊天框里待确认、准备发送的照片。 */
export type OutgoingPhoto = {
  id: string;
  file: File;
  width?: number;
  height?: number;
};

/** 一批照片上传/发送的结果，id 对应 OutgoingPhoto.id。 */
export type PhotoSendResult = {
  sent: string[];
  failed: Array<{ id: string; message: string }>;
};

/** 已在聊天框里待确认、准备发送的普通文件（不含照片）。 */
export type OutgoingFile = {
  id: string;
  file: File;
  name: string;
};

/** 一批文件上传/发送的结果，id 对应 OutgoingFile.id。 */
export type FileSendResult = {
  sent: string[];
  failed: Array<{ id: string; message: string }>;
};

/**
 * 批量发送照片/文件时的进度与取消。
 *
 * 上传可能因为隧道/弱网卡住几十秒，待发送区需要能显示进度、
 * 也能让用户点「取消发送」中止整批上传，而不是一直停在「发送中…」。
 */
export type BatchSendOptions = {
  /** 用户取消发送时中止所有在途上传。 */
  signal?: AbortSignal;
  /** 整批上传进度：各文件已传字节之和 / 总字节数。 */
  onProgress?: (progress: { loaded: number; total: number }) => void;
};

export type GroupInfo = {
  id: string;
  name: string;
  ownerId: string | null;
  inviteCode: string;
  createdAt: number;
  members: User[];
};

/** 服务端语音转文字能力，客户端据此决定是否显示入口。 */
export type AsrFeature = {
  enabled: boolean;
  /** native | cloud | none */
  engine: string;
  /** 引擎标识，例如 macos-native */
  engineName?: string;
  /** 默认识别语言 */
  lang: string;
  /** 可识别的语言列表（用于设置里的语言选择） */
  languages?: string[];
  /** 是否支持自动判断语言 */
  autoLang?: boolean;
  /** 发出的语音是否自动转文字 */
  auto: boolean;
  reason?: string;
};

export type MomentMediaKind = "image" | "video";

/** 朋友圈媒体：图片或视频；url 需要带 Bearer token 取 Blob 后展示。 */
export type MomentMedia = {
  id: string;
  kind: MomentMediaKind;
  mime: string;
  size: number;
  width?: number;
  height?: number;
  /** 视频时长（秒）。 */
  duration?: number;
  url: string;
  posterUrl?: string;
};

export type MomentLink = {
  url: string;
  title: string;
  description?: string;
  site: string;
  thumbUrl?: string;
};

/** 被回复的评论：回复只做一层，记下目标评论和被回复人。 */
export type MomentCommentReplyTarget = {
  commentId: string;
  author: User;
};

export type MomentComment = {
  id: string;
  author: User;
  content: string;
  createdAt: number;
  /** 回复某条评论时的目标；普通评论没有这个字段。 */
  replyTo?: MomentCommentReplyTarget;
};

export type MomentStatus = "published" | "pending" | "rejected";
export type MomentVisibility = "all" | "include" | "exclude";

/**
 * 一条朋友圈动态。点赞人列表由服务端按查看者过滤：
 * 只包含自己和互相关注好友的点赞（动态作者 / 管理员看全量），
 * 是否已赞由客户端用 likedBy.some(user => user.id === me.id) 判断。
 */
export type Moment = {
  id: string;
  author: User;
  content: string;
  location?: string;
  createdAt: number;
  media: MomentMedia[];
  link?: MomentLink;
  /** 音乐卡片：服务端发布时写入的曲库快照；没有就是普通动态。 */
  music?: MomentMusic;
  status: MomentStatus;
  visibility: MomentVisibility;
  /** 公开到广场：所有注册用户都能看到。 */
  isPublic: boolean;
  audienceCount?: number;
  reviewReason?: string;
  likedBy: User[];
  comments: MomentComment[];
};

export type MomentHistoryVisibility = "all" | "3d" | "1m" | "6m";

/** 朋友圈信息流：只看好友 / 全站广场。 */
export type MomentFeedScope = "friends" | "all";

/**
 * 从好友头像进入「TA 的朋友圈」时，当前查看者和作者的关系。
 * self = 自己；friend = 有单聊关系；stranger = 只能看公开到广场的动态。
 */
export type MomentProfileRelation = "self" | "friend" | "stranger";

export type MomentSettings = {
  visibility: MomentHistoryVisibility;
  feedScope: MomentFeedScope;
};

/** 作者自建的好友分组。 */
export type MomentGroup = {
  id: string;
  name: string;
  members: User[];
  createdAt: number;
};

export type MomentsSummary = {
  /** 上次打开朋友圈之后，好友发布的新动态数量（不含自己的动态）。 */
  unseenCount: number;
  /** 允许朋友查看朋友圈的时间范围。 */
  visibility: MomentHistoryVisibility;
  /** 下次打开朋友圈时默认显示好友动态还是广场。 */
  feedScope: MomentFeedScope;
  /** 只有管理员会拿到。 */
  moderation?: {
    pendingCount: number;
    reportCount: number;
    reviewRequired: boolean;
  };
};

export type ReportTargetType = "moment" | "moment_comment" | "user" | "message";

export type ModerationReport = {
  id: string;
  reporter: User;
  targetType: ReportTargetType;
  targetId: string;
  reason: string;
  createdAt: number;
  status: "open" | "handled";
  moment?: Moment | null;
  /** 被举报的消息（targetType = message 时）。 */
  message?: ReportedMessage | null;
};

/** 被举报消息的快照：管理员在举报队列里直接看到内容。 */
export type ReportedMessage = {
  id: string;
  conversationId: string;
  conversationName: string;
  conversationKind: "direct" | "group" | "other";
  senderId: string;
  senderName: string;
  type: MessageType;
  content: string;
  createdAt: number;
  recalledAt?: number | null;
};

export type ModerationQueueItem = {
  id: string;
  moment: Moment;
  createdAt: number;
};

export type ModerationQueue = {
  pending: ModerationQueueItem[];
  reports: ModerationReport[];
  reviewRequired: boolean;
};

/** 管理员用户管理里的一行（含完整手机号，只有管理员能拿到）。 */
export type AdminUser = {
  id: string;
  name: string;
  phone: string;
  avatarColor: string;
  bio: string;
  createdAt: number;
  isAdmin: boolean;
  hasPassword: boolean;
  online: boolean;
  demo: boolean;
  disabled: boolean;
  disabledReason: string;
  /** 临时封禁的解除时间；null = 永久封禁（或当前没有封禁）。 */
  disabledUntil: number | null;
  /** 账号身份：测试员账号不计入「加入人数」统计。 */
  tester: boolean;
  /** 身份覆盖：null = 按测试号段自动识别，true / false = 管理员手动指定。 */
  testerOverride: boolean | null;
  /** 被禁言：能登录、能看历史，但不能发消息。 */
  muted: boolean;
  mutedUntil: number | null;
  mutedReason: string;
  partnerName: string | null;
  hasMood: boolean;
};

/** 管理员重置密码的结果：临时密码只返回这一次。 */
export type AdminPasswordReset = {
  user: AdminUser;
  password: string;
  temporary: boolean;
};

/** 管理员生成的一次性恢复码：明文只返回这一次，24 小时内有效、只能用一次。 */
export type AdminRecoveryCode = {
  user: AdminUser;
  code: string;
  expiresAt: number;
};

/** 管理员用户列表的一页（全量浏览时带 offset 翻页）。 */
export type AdminUserPage = {
  users: AdminUser[];
  /** 匹配总数（不受这一页的 limit 影响）。 */
  total: number;
};

/** 管理员「群聊」页签里的一行。 */
export type AdminGroup = {
  id: string;
  name: string;
  avatarColor: string;
  memberCount: number;
  messageCount: number;
  createdAt: number;
  lastMessageAt: number | null;
  ownerName: string | null;
  /** 当前管理员是不是这个群的成员。 */
  joined: boolean;
};

/** 管理员可调参数的节日（审核中心 → 节日）。 */
export type AdminFestivalRow = {
  id: string;
  name: string;
  emoji: string;
  description: string;
  effect: string;
  defaults: FestivalTuning;
  tuning: FestivalTuning | null;
  effective: FestivalTuning;
  total: number;
  active: boolean;
  window: { start: string; end: string } | null;
};

/** 管理员只读查看的群消息（带发送者昵称，不依赖成员身份）。 */
export type AdminGroupMessage = {
  id: string;
  seq: number;
  senderId: string;
  senderName: string;
  senderColor: string;
  type: MessageType;
  content: string;
  createdAt: number;
  recalledAt: number | null;
};

export type AdminGroupPage = {
  group: AdminGroup | null;
  messages: AdminGroupMessage[];
  hasMore: boolean;
};

/** 管理员看的加入人数统计；演示种子账号不计入 totalUsers。 */
export type AdminUserStats = {
  /** 真人用户（不含演示种子账号和测试员账号）。 */
  totalUsers: number;
  /** 测试员账号数量（不含演示种子账号）。 */
  testerUsers: number;
  demoUsers: number;
  today: number;
  yesterday: number;
  last7Days: number;
  previous7Days: number;
  last30Days: number;
  activeUsers7d: number;
  messages7d: number;
  passwordless: number;
  peakDay: { date: string; label: string; count: number } | null;
  onlineNow: number;
  onlineTotal: number;
  withPassword: number;
  admins: number;
  groups: number;
  daily: Array<{ date: string; label: string; count: number }>;
  recent: AdminStatsUser[];
  /** 最近加入的测试员账号（同样是打码手机号）。 */
  recentTesters: AdminStatsUser[];
  generatedAt: number;
};

/** 用户统计里「最近加入」的一行。 */
export type AdminStatsUser = {
  id: string;
  name: string;
  phone: string;
  avatarColor: string;
  createdAt: number;
  isAdmin: boolean;
  online: boolean;
  tester: boolean;
};

/** 链接预览结果（发布前预览用）。 */
export type LinkPreview = {
  url: string;
  title: string;
  description?: string;
  site: string;
  thumbRemoteUrl?: string;
};

/** 服务端把经纬度反查出来的地点；只有 label 会跟着动态发布。 */
export type GeoPlace = {
  label: string;
  city?: string;
  district?: string;
  country?: string;
  source: "amap" | "bigdatacloud";
};

export type Bootstrap = {
  me: User;
  conversations: Conversation[];
  /**
   * 当前用户所有生效的关系（每种模式最多 1 段，所以最多 4 段）。
   * `couple` 是其中情侣模式那一段，保留旧字段名给朋友圈 / 设置页用。
   */
  relationships: RelationshipState[];
  couple: CoupleState;
  /** 当前用户创建的自建关系模板（最多 6 种，按创建时间排序）。 */
  customModes: CustomRelationshipMode[];
  /**
   * 关系档案（解除后的关系，默认保留 30 天；按解除时间倒序）。
   * 老服务端没有这个字段，客户端兜底成空数组。
   */
  archives?: RelationshipArchive[];
  /**
   * 列表里「不显示」的会话 id（服务端存，多设备一致）。
   * 老服务端没有这个字段：为 undefined 时客户端沿用本机 localStorage 的旧行为。
   */
  hiddenConversationIds?: string[];
  onlineUserIds: string[];
  moments?: MomentsSummary;
  features?: {
    asr: AsrFeature;
  };
};

export type InviteCode = {
  code: string;
  expiresAt: number;
  /** 这张邀请码绑定的是哪种关系；对方输入后沿用这个模式。 */
  mode: RelationshipMode;
};

/** 绑定接口返回：关系状态 + 本次绑定奖励（情侣模式且首次绑定才有）。 */
export type BindRelationshipResult = {
  relationship: RelationshipState;
  reward?: CoupleBindReward;
};

export type CallType = "audio" | "video";

export type CallStatus =
  | "calling"
  | "ringing"
  | "incoming"
  | "connecting"
  | "active"
  | "ended"
  | "failed";

export type CallState = {
  id?: string;
  status: CallStatus;
  conversationId: string;
  peer: User;
  direction: "outgoing" | "incoming";
  type: CallType;
  startedAt?: number;
  error?: string;
  /**
   * 主叫侧：发起时对方是否离线（服务端 call:ringing.peerOffline）。
   * 离线来电会保留更久，界面显示「对方不在线，已发送来电提醒」。
   */
  peerOffline?: boolean;
  /**
   * 主叫侧：对方离线时是否真的能收到离线来电推送（`call:ringing.peerCanReceivePush`）。
   * false 表示对方没开「离线提醒」，界面不要承诺「已经提醒到对方」。
   */
  peerCanReceivePush?: boolean;
};

// 金币：规则 / 价格 / 名称校验 / 接口类型都来自 shared/coins.ts，
// 客户端组件统一从这里转出，避免各处手写一份结构。
export type {
  AdminUserCoinInfo,
  CoinAiAssistantUsageResult,
  CoinCheckinResult,
  CoinCheckinState,
  CoinClientEventId,
  CoinClientEventResult,
  CoinConfigResult,
  CoinEarnRule,
  CoinGiftHistory,
  CoinGiftInput,
  CoinGiftRecord,
  CoinGiftResult,
  CoinHeartbeatResult,
  CoinPremiumGame,
  CoinPremiumGameState,
  CoinReasonId,
  CoinRuleGroup,
  CoinRuleGroupInfo,
  CoinSpendReasonId,
  CoinSummary,
  CoinTaskProgress,
  CoinTransaction,
  CoinTransactionsPage,
  CoinUnlockResult,
  CoinUpdatedEvent,
} from "../../shared/coins.ts";

// 小程序：目录、房间视图和战绩结构都来自 shared/miniapps.ts，
// 客户端只在这里统一转出，组件按需 import。
export type {
  MiniGameAchievementDef,
  MiniGameAchievementState,
  MiniGameCategory,
  MiniGameDefinition,
  MiniGameId,
  MiniGameFriendSummary,
  MiniGameInvite,
  MiniGameLaunchInfo,
  MiniGameLeaderboard,
  MiniGameLeaderboardEntry,
  MiniGameLeaderboardScope,
  MiniGameLevel,
  MiniGameLobbySnapshot,
  MiniGameMetric,
  MiniGameMode,
  MiniGameOverview,
  MiniGamePairStats,
  MiniGamePlayPrice,
  MiniGamePlayer,
  MiniGameRatingSummary,
  MiniGameRecommendation,
  MiniGameRecommendations,
  MiniGameReview,
  MiniGameReviewOverview,
  MiniGameReviewPrompt,
  MiniGameSocial,
  MiniGameRecord,
  MiniGameRecordInput,
  MiniGameResult,
  MiniGameRoomStatus,
  MiniGameRoomView,
  MiniGameSide,
  MiniGameStat,
  MiniGameTrendStat,
  MiniGameTrialClaimResult,
  MiniGameTrialGame,
  MiniGameTrialOverview,
  MiniGameTrialTask,
  MiniGameTrialTaskId,
  MiniGameTrialTaskState,
  MiniGameVariant,
  MiniGameVariantStat,
  OnlineMiniGameId,
  SystemMessage,
  SystemMessageKind,
  SystemMessagesPage,
} from "../../shared/miniapps.ts";

// 恋爱空间：类型全部来自 shared/love.ts，组件只从这里拿，避免各处手写一份结构。
// 纯函数（选题 / 计分 / 文案 / 城市 / 海报模板）直接用 shared/love.ts，不在这里转发。
export type {
  LoveAnniversary,
  LoveCheckin,
  LoveCheckinDay,
  LoveCheckinMood,
  LoveCheckinSummary,
  LoveCity,
  LoveEventKind,
  LoveMilestone,
  LovePartner,
  LovePosterTemplate,
  LovePosterTemplateId,
  LoveQuizAnswer,
  LoveQuizDetail,
  LoveQuizHistoryEntry,
  LoveQuizOption,
  LoveQuizOptionId,
  LoveQuizQuestion,
  LoveQuizResult,
  LoveQuizRound,
  LoveQuizSummary,
  LoveQuizTier,
  LoveReport,
  LoveReportEmoji,
  LoveReportKeyword,
  LoveReportPreview,
  LoveReportRange,
  LoveSpaceInfo,
  LoveSpaceState,
  LoveTabId,
  LoveUpdatedEvent,
} from "../../shared/love.ts";
