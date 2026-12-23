import type { MomentMusic } from "../../shared/music.ts";
import type { UserMood } from "../../shared/moods.ts";
import type { PollState } from "../../shared/polls.ts";
import type {
  CustomRelationshipMode,
  CustomRelationshipSnapshot,
  RelationshipMode,
} from "../../shared/relationships.ts";
import type {
  RelationshipArchive,
  RelationshipHandoverSnapshot,
} from "../../shared/relationshipHandover.ts";
import type {
  Announcement,
  Reminder,
  ReminderCenterCounts,
} from "../../shared/reminders.ts";

export type { Announcement, MomentMusic, PollState, Reminder, ReminderCenterCounts };
/** 用户自建的关系模板；结构定义在 shared/relationships.ts，前后端共用。 */
export type { CustomRelationshipMode } from "../../shared/relationships.ts";

/**
 * 用户的当前心情。结构定义在 shared/moods.ts，服务端和客户端共用：
 * 只有未过期的心情才会出现在 User 上，到期后服务端不再返回，
 * 客户端也会在自己的定时器里把它从头像下方移除。
 */
export type {
  MoodBadge,
  MoodHistory,
  MoodHistoryDay,
  MoodHistoryStats,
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
   * 自定义「拍一拍」后缀（微信式「朋友拍了拍我的____」）：空 = 默认文案。
   * 只在本人接口里用于设置回显；别人看到的是拍一拍消息正文里的快照。
   */
  pokeSuffix?: string;
  /** 是否已设置登录密码（老账号可能还在用演示验证码）。 */
  hasPassword: boolean;
  /**
   * 是否已经看过「注册后第一屏」（onboarding）。
   * 新注册账号为 false；老账号、以及本人调用 markOnboardingSeen 之后为 true。
   * 只有本人接口（注册 / 登录 / /api/me / bootstrap）需要这个字段。
   */
  onboardingSeen: boolean;
  /** 内容审核员：可以进入审核中心处理待审内容和举报。 */
  isAdmin?: boolean;
  /**
   * 系统 AI 账号（「泡泡 AI 助手」）。不能登录 / 注册 / 被搜索 / 进群 / 通话 / 绑定关系；
   * 前端据此把会话渲染成侧栏特殊行。普通用户没有这个字段（或为 false）。
   */
  isAi?: boolean;
  /** 当前心情；没有设置或已经过期时没有这个字段。 */
  mood?: UserMood;
  /**
   * 当前查看者给这个用户设置的备注名。备注只对设置者可见：
   * 有备注时 name 已经是备注名，用户自己的昵称放在 nickname 里。
   */
  remark?: string;
  /** 用户自己的昵称；只有设置了备注时才会返回。 */
  nickname?: string;
};

export type MessageType =
  | "text"
  | "image"
  | "voice"
  | "file"
  | "sticker"
  | "system"
  /** 通话结束后由服务端写入的通话记录，content 是 CallRecord JSON。 */
  | "call"
  /** 群投票：content 只存 { pollId }，题目与票数在 polls 表。 */
  | "poll"
  /** 转聊天记录（合并转发）：content 是 ChatRecordContent JSON，见 shared/chatRecords.ts。 */
  | "chat_record"
  /** 好友礼物：content 是 GiftMessageContent JSON，见 shared/gifts.ts；只由 sendGift 写入。 */
  | "gift"
  /** 拍一拍：content 是 PokeMessageContent JSON，见 shared/pokes.ts；只由 sendPoke 写入。 */
  | "poke";

export type ConversationKind = "direct" | "group" | "assistant";

/** 被引用消息的元信息：读的时候一次性挂到 Message.replyTo 上。 */
export type MessageReplyRef = {
  messageId: string;
  senderId: string;
  /** 引用时的消息类型，客户端据此决定展示文字还是「[图片]」。 */
  type: MessageType;
  /** 引用时的正文快照（原消息事后被撤回也不变）。 */
  preview: string;
  /** 原消息现在是否已被撤回/删除，客户端据此显示「引用内容已删除」。 */
  recalled?: boolean;
};

/** 一条消息上某个 emoji 的聚合结果。 */
export type MessageReaction = {
  emoji: string;
  count: number;
  /** 当前查看者是否点过这个 emoji。 */
  mine: boolean;
  /** 点名用户；匿名场景或超过上限时为空数组。 */
  userIds: string[];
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
  /**
   * 撤回时间。撤回后 content 被清空，只保留这条墓碑消息；
   * 发送后 5 分钟内本人可以撤回。
   */
  recalledAt?: number;
  /** 语音消息的转写结果（有则带上，客户端直接展示）。 */
  transcript?: MediaTranscript | null;
  /** P1：引用回复的目标消息快照。 */
  replyTo?: MessageReplyRef | null;
  /** P1：表情回应聚合，按数量降序。 */
  reactions?: MessageReaction[];
  /** P1：最后一次编辑时间；有值就在气泡上标「已编辑」。 */
  editedAt?: number;
  /** P1：编辑次数，用于历史入口的文案。 */
  editCount?: number;
  /** P1：投票消息附带的完整投票状态。 */
  poll?: PollState | null;
  /** P1：当前用户是否收藏了这条消息。 */
  favorited?: boolean;
};


/** 一条语音消息的转写结果，按 mediaId 唯一。 */
export type MediaTranscript = {
  mediaId: string;
  text: string;
  lang: string;
  engine: string;
  durationMs?: number;
  updatedAt?: number;
};

/**
 * 一段关系的完整状态（情侣 / 兄弟 / 闺蜜 / 家人共用）。
 * `active` 为 false 时没有任何其它字段，只有 `mode` 说明问的是哪种模式。
 */
export type RelationshipState = {
  active: boolean;
  /** 关系模式；active 时一定有。老数据缺失时按 couple 兜底。 */
  mode?: RelationshipMode;
  bindingId?: string;
  partner?: User;
  /** 关系开始时间（毫秒时间戳，一般是绑定时间或纪念日当天零点）。 */
  since?: number;
  /** 从 since 算起第几天。 */
  days?: number;
  /** 已读回执是否开启；默认值见 shared/relationships.ts 的 readReceiptsDefault。 */
  readReceipts?: boolean;
  /** 当前模式下的配色 id，见 shared/relationships.ts 的 themes。 */
  theme?: string;
  /** 纪念日 / 结拜日 / 相识日 / 家庭日，YYYY-MM-DD。 */
  anniversary?: string;
  /** 绑定时间（毫秒）；情侣新手任务用它判断 7 天窗口与「第一条消息」。 */
  boundAt?: number;
  /**
   * userId -> 情侣昵称（只包含设置过的用户）；只在情侣模式下出现。
   * 是对称映射：双方收到同一个对象，都能按 userId 解读「我的 / TA 的」。
   */
  nicknames?: Record<string, string>;
  /** 纪念日是否被用户确认 / 修改过；绑定默认写入的日期不算确认（任务第②步）。 */
  anniversaryConfirmed?: boolean;
  /** 自建关系的绑定快照（绑定时从发起人的模板复制）；内置模式没有这个字段。 */
  custom?: CustomRelationshipSnapshot;
  /**
   * 承接快照：这段关系是由一段旧关系承接来的（分手接回 / 结婚转家人 / 换机）。
   * 有值时客户端显示「承接自情侣关系 · 第 N 天接着走」；旧档案删掉也不影响。
   */
  handover?: RelationshipHandoverSnapshot;
};

/**
 * 旧名字：朋友圈、设置页等仍按「情侣」语义使用这段状态。
 * 接口里 `{ couple }` 字段名也沿用旧名，新代码请用 RelationshipState。
 */
export type CoupleState = RelationshipState;

export type ConversationSummary = {
  id: string;
  kind: ConversationKind;
  peer: User;
  lastMessage: Message | null;
  unreadCount: number;
  lastReadSeq: number;
  /** 本人清空聊天记录的水位：seq <= clearedSeq 的消息对本人不可见；0 表示没清空过。 */
  clearedSeq: number;
  peerReadSeq: number;
  /** 当前用户是否和对方有绑定关系（任意模式：情侣 / 兄弟 / 闺蜜 / 家人）。 */
  isPartner: boolean;
  /**
   * 微信式单向拉黑：当前用户是否拉黑了对方。
   * 仅单聊会话且确实拉黑时为 true（不带 false）；此时本人仍可发消息，对方不能。
   */
  blockedByMe?: boolean;
  /** 微信式单向拉黑：对方是否拉黑了当前用户；被拉黑者不能发消息，但会话保留、可读可搜。 */
  blockedByPeer?: boolean;
  /** 和对方的那段关系；没有绑定关系时是 { active: false }。字段名沿用旧名 couple。 */
  couple: RelationshipState;
  memberCount: number;
  members?: User[];
  ownerId?: string;
  /** 当前用户是否对这个会话开启了消息免打扰（过期后服务端会算作 false）。 */
  muted: boolean;
  /** 限时免打扰的结束时间；永久免打扰时没有这个字段。 */
  muteUntil?: number;
  /** 特别关心：消息免打扰也照常提醒，并带专属提示音。 */
  priority: boolean;
  /** 当前用户是否把这个会话置顶；文件传输助手恒为 false（它永远列在最上面）。 */
  pinned: boolean;
  /** 手动标为未读：只影响自己的会话列表，打开会话后清除；不改阅读水位。 */
  markedUnread: boolean;
};

export type MomentMediaKind = "image" | "video";

/** 朋友圈媒体：图片或视频。视频带 posterUrl，url 需要带 Bearer token 取 Blob。 */
export type MomentMedia = {
  id: string;
  kind: MomentMediaKind;
  mime: string;
  size: number;
  width?: number;
  height?: number;
  /** 视频时长（秒），图片没有这个字段。 */
  duration?: number;
  url: string;
  posterUrl?: string;
};

/** 链接卡片：服务端在发布时抓取并保存，客户端只读。 */
export type MomentLink = {
  url: string;
  title: string;
  description?: string;
  site: string;
  thumbUrl?: string;
};

/** 回复某条评论时的目标：被回复评论的 id 和被回复人（名称实时取 users，备注也生效）。 */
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
/** 单条动态的可见范围：全部好友 / 只给选中的人 / 不给选中的人。 */
export type MomentVisibility = "all" | "include" | "exclude";

/**
 * 朋友圈动态。点赞人列表由服务端按查看者过滤：只包含查看者自己和互相关注好友的点赞
 * （动态作者 / 管理员看全量），客户端按「点赞人里有没有我」判断是否已赞。
 */
export type Moment = {
  id: string;
  author: User;
  content: string;
  location?: string;
  createdAt: number;
  media: MomentMedia[];
  link?: MomentLink;
  /** 音乐卡片：发布时的曲库快照；没有就是普通动态。 */
  music?: MomentMusic;
  status: MomentStatus;
  visibility: MomentVisibility;
  /** 是否公开到广场：所有注册用户都能在「广场」里看到。 */
  isPublic: boolean;
  /** 部分可见 / 不给谁看时，选中的好友数量（作者自己看得到）。 */
  audienceCount?: number;
  /** 审核未通过时给作者看的原因。 */
  reviewReason?: string;
  likedBy: User[];
  comments: MomentComment[];
};

/** 允许朋友查看朋友圈的时间范围。 */
export type MomentHistoryVisibility = "all" | "3d" | "1m" | "6m";

/** 朋友圈信息流范围：只看好友 / 全站广场。 */
export type MomentFeedScope = "friends" | "all";

/**
 * 从头像进入「TA 的朋友圈」时，当前查看者和作者的关系。
 * self = 自己；friend = 有单聊关系；stranger = 只能看公开到广场的动态。
 */
export type MomentProfileRelation = "self" | "friend" | "stranger";

export type MomentSettings = {
  visibility: MomentHistoryVisibility;
  /** 下次打开朋友圈时默认显示「好友动态」还是「广场」。 */
  feedScope: MomentFeedScope;
};

/** 作者自建的好友分组，发布动态时用来快速选择可见对象。 */
export type MomentGroup = {
  id: string;
  name: string;
  members: User[];
  createdAt: number;
};

export type MomentsSummary = {
  /** 上次打开朋友圈之后，好友发布的、我能看到的新动态数量（不含自己的动态）。 */
  unseenCount: number;
  visibility: MomentHistoryVisibility;
  feedScope: MomentFeedScope;
  /** 只有管理员会拿到。 */
  moderation?: {
    pendingCount: number;
    reportCount: number;
    reviewRequired: boolean;
  };
};

export type ReportTargetType = "moment" | "moment_comment" | "user" | "message";

/** 被举报消息的快照：管理员在举报队列里直接看到内容，不用再进群翻。 */
export type ReportedMessage = {
  id: string;
  conversationId: string;
  /** 群聊名；单聊时是「与某某的单聊」。 */
  conversationName: string;
  conversationKind: "direct" | "group" | "other";
  senderId: string;
  senderName: string;
  type: MessageType;
  content: string;
  createdAt: number;
  recalledAt?: number | null;
};

export type ModerationReport = {
  id: string;
  reporter: User;
  targetType: ReportTargetType;
  targetId: string;
  reason: string;
  createdAt: number;
  status: "open" | "handled";
  /** 被举报的动态（targetType = moment / moment_comment 时）。 */
  moment?: Moment | null;
  /** 被举报的消息（targetType = message 时）。 */
  message?: ReportedMessage | null;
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

/** 提醒中心「特别关心」一栏里的一行。 */
export type PriorityConversation = {
  conversationId: string;
  peer: User;
  kind: ConversationKind;
  unreadCount: number;
  lastMessage: Message | null;
};

/** 提醒中心：新功能公告 + 我的提醒 + 特别关心未读。 */
export type ReminderCenter = {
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
    /** 已经为这段关系建了「每年纪念日提醒」时返回它的 id。 */
    reminderId?: string;
  };
};

/** 群信息：群聊名称、群主、邀请码和成员（成员名按当前查看者的备注显示）。 */
export type GroupInfo = {
  id: string;
  name: string;
  ownerId: string | null;
  inviteCode: string;
  createdAt: number;
  members: User[];
};

export type Bootstrap = {  me: User;
  conversations: ConversationSummary[];
  /** 当前用户所有生效的关系：每种模式最多 1 段，顺序 couple → bro → bestie → family。 */
  relationships: RelationshipState[];
  /** 情侣模式那一段，保留旧字段名给朋友圈 / 设置页 / 提醒中心用。 */
  couple: CoupleState;
  /** 当前用户创建的自建关系模板（最多 6 个，按创建时间排序）。 */
  customModes: CustomRelationshipMode[];
  /**
   * 关系档案：解除后保留 30 天的旧关系（换机 / 新设备登录自动恢复的载体）。
   * 只含当前用户是成员、未删、未过期、非拉黑的档案，按解除时间倒序。
   */
  archives: RelationshipArchive[];
  /** 列表里「不显示」的会话 id（服务端存，多设备一致）。 */
  hiddenConversationIds: string[];
  onlineUserIds: string[];
  moments?: MomentsSummary;
  /** 服务端能力开关；前端据此显示/隐藏语音转文字入口。 */
  features?: {
    asr: {
      enabled: boolean;
      engine: "native" | "cloud" | "none";
      engineName: string;
      lang: string;
      auto: boolean;
      reason?: string;
    };
  };
};

export type InviteCode = {
  code: string;
  expiresAt: number;
  /** 这张邀请码绑定的是哪种关系；对方输入后沿用这个模式。 */
  mode: RelationshipMode;
};

export type CallType = "audio" | "video";

export type MediaRecord = {
  id: string;
  ownerId: string;
  conversationId: string;
  mime: string;
  size: number;
  path: string;
  createdAt: number;
  /** Original file name for file messages; null/undefined for image/voice media. */
  name?: string | null;
};

/** A user-created sticker (uploaded image stored on disk). */
export type StickerRecord = {
  id: string;
  ownerId: string;
  name: string;
  mime: string;
  size: number;
  path: string;
  createdAt: number;
  /** Custom pack this sticker belongs to; null means a "单个表情". */
  packId?: string | null;
};

/** A user-created sticker pack. Built-in packs live in shared/stickers.ts. */
export type StickerPackRecord = {
  id: string;
  ownerId: string;
  name: string;
  sortOrder: number;
  coverStickerId: string | null;
  createdAt: number;
  updatedAt: number;
};

/* ───────────────────── P1：定时发送 / 搜索 / 收藏 ───────────────────── */

/** 一条还没发出去的定时消息。 */
export type ScheduledMessage = {
  id: string;
  conversationId: string;
  userId: string;
  type: MessageType;
  content: string;
  replyToId?: string | null;
  /** 定时消息也会带幂等键；到点后用同一个 clientMsgId 发出去。 */
  clientMsgId?: string | null;
  sendAt: number;
  status: "pending" | "sent" | "cancelled";
  messageId?: string | null;
  createdAt: number;
};

/** 一条编辑历史。 */
export type MessageEditRecord = {
  id: string;
  messageId: string;
  oldContent: string;
  editedBy: string;
  editedAt: number;
};

/** 全局搜索结果：带上会话信息，点一下就能跳过去。 */
export type MessageSearchHit = {
  message: Message;
  conversationId: string;
  /** 单聊是对方昵称/备注，群聊是群名。 */
  conversationTitle: string;
  conversationKind: ConversationKind;
  /** 命中的片段，前后各带一点上下文，客户端用来高亮。 */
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
