import { randomBytes, randomInt, randomUUID } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, renameSync, unlinkSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  MOOD_DURATION_MS,
  MOOD_HISTORY_DAYS,
  MOOD_HISTORY_MAX_DAYS,
  MOOD_NOTE_MAX,
  countMoodChars,
  findMood,
  moodBadge,
  sanitizeMoodNote,
  type MoodBadge,
  type MoodDefinition,
  type MoodHistory,
  type MoodHistoryDay,
} from "../../shared/moods.ts";
import {
  ASSISTANT_DIRECT_KEY_PREFIX,
  FILE_TRANSFER_ASSISTANT_BIO,
  FILE_TRANSFER_ASSISTANT_COLOR,
  FILE_TRANSFER_ASSISTANT_NAME,
  MAX_FILE_BYTES,
  MAX_FILE_SIZE_LABEL,
  UPLOAD_SESSION_TTL_MS,
} from "../../shared/fileTransfer.ts";
import {
  DISK_FULL_MESSAGE,
  assertDiskSpaceForUpload,
  isNoSpaceError,
} from "./diskSpace.ts";
import {
  CHAT_RECORD_ENTRIES_MAX,
  parseChatRecordContent,
  type ChatRecordEntry,
  type ChatRecordEntryType,
  type ChatRecordSourceKind,
} from "../../shared/chatRecords.ts";
import type { CallRecord } from "../../shared/callRecords.ts";
import {
  AI_ASSISTANT_AVATAR_COLOR,
  AI_ASSISTANT_BIO,
  AI_ASSISTANT_NAME,
  AI_ASSISTANT_PHONE,
  AI_ASSISTANT_USER_ID,
  isAiAssistantUserId,
} from "../../shared/aiUser.ts";
import {
  NEARBY_GREETING,
  NEARBY_LABEL_MAX,
  NEARBY_MAX_RESULTS,
  haversineMeters,
  isValidLatLng,
  roundCoordinate,
  roundDistanceMeters,
  type LatLng,
  type NearbyPerson,
  type NearbySettings,
} from "../../shared/nearby.ts";
import {
  DEFAULT_STICKER_SETTINGS,
  STICKER_LIMITS,
  findBuiltInSticker,
  type StickerSettings,
} from "../../shared/stickers.ts";
import {
  MUSIC_CATALOG,
  MUSIC_LIMITS,
  type MomentMusic,
  type MusicSource,
  type MusicSong,
} from "../../shared/music.ts";
import {
  FRIEND_REMARK_MAX,
  GROUP_NAME_MAX,
  normalizeGroupName,
  normalizeRemark,
  textLength,
} from "../../shared/contacts.ts";
import {
  MESSAGE_BATCH_MAX,
  MESSAGE_EDIT_WINDOW_MS,
  MESSAGE_FORWARD_TARGETS_MAX,
  MESSAGE_RECALL_WINDOW_MS,
  MESSAGE_TEXT_MAX,
  REACTION_KINDS_MAX,
  REACTION_NAMES_MAX,
  SCHEDULE_MAX_AHEAD_MS,
  SCHEDULE_MIN_AHEAD_MS,
  SCHEDULE_PENDING_MAX,
  canEditMessage,
  countMessageChars,
  isEditableMessageType,
  isForwardableMessageType,
  isRecallableMessageType,
  normalizeReactionEmoji,
  truncateMessageText,
} from "../../shared/messages.ts";
import {
  POLL_ACTIVE_MAX,
  POLL_OPTIONS_MAX,
  POLL_OPTIONS_MIN,
  normalizePollOptions,
  normalizePollQuestion,
  type PollOption,
  type PollOptionResult,
  type PollState,
} from "../../shared/polls.ts";
import {
  POKE_PREVIEW_TEXT,
  POKE_SUFFIX_MAX,
  pokeSuffixLength,
  sanitizePokeSuffix,
  type PokeOverride,
} from "../../shared/pokes.ts";
import {
  AVATAR_NAME_MAX,
  COIN_AI_ASSISTANT_GOAL_SECONDS,
  COIN_EARN_RULES,
  COIN_FRIEND_GIFT_REASON,
  COIN_HEARTBEAT_INTERVAL_MS,
  COIN_HEARTBEAT_MIN_GAP_MS,
  COIN_MAX_BALANCE,
  COIN_MINI_GAME_HOUR_GOAL_SECONDS,
  COIN_MINI_GAME_HOUR_MAX_PER_DAY,
  COIN_NAME_MAX,
  COIN_NEW_USER_GIFT,
  COIN_PET_COSMETIC_REASON,
  COIN_PREMIUM_GAMES,
  COIN_TX_PAGE_SIZE,
  COIN_ADMIN_GIFT_REASON,
  COIN_GIFT_MAX,
  COIN_GIFT_MIN,
  COIN_GIFT_PAGE_SIZE,
  avatarNameOrDefault,
  coinCheckinReward,
  coinDayKey,
  coinDayStart,
  coinNameOrDefault,
  coinPremiumGame,
  coinReasonLabel,
  coinRule,
  normalizeCoinCustomName,
  normalizeCoinGiftNote,
  previousCoinDay,
  type AdminUserCoinInfo,
  type CoinAiAssistantUsageResult,
  type CoinCheckinResult,
  type CoinConfigResult,
  type CoinEarnRule,
  type CoinGiftHistory,
  type CoinGiftRecord,
  type CoinGiftResult,
  type CoinHeartbeatResult,
  type CoinMiniGameUsageResult,
  type CoinPremiumGameState,
  type CoinSummary,
  type CoinTaskProgress,
  type CoinTransaction,
  type CoinTransactionsPage,
  type CoinUnlockResult,
} from "../../shared/coins.ts";
import {
  PET_COSMETIC_CATALOG,
  PET_COSMETIC_SLOTS,
  findPetCosmeticItem,
  isFreePetCosmetic,
  normalizeCustomDesigns,
  normalizePetLook,
  type PetCosmeticItem,
  type PetCosmeticsSnapshot,
  type PetLook,
} from "../../shared/petCosmetics.ts";
import {
  activeFestival,
  beijingDayStart,
  festivalClaimRef,
  festivalTaskRef,
  type ActiveFestival,
  type FestivalTuning,
} from "../../shared/festivals.ts";
import {
  ADMIN_INTIMACY_MAX,
  ADMIN_INTIMACY_PAGE_SIZE,
  GIFT_COIN_DAILY_CAP,
  GIFT_COIN_MAX,
  GIFT_COIN_MIN,
  GIFT_DAILY_CAP,
  GIFT_HISTORY_PAGE_SIZE,
  GIFT_RECENT_MAX,
  INTIMACY_MAX_TOTAL,
  giftById,
  giftDayKey,
  giftEmojiOf,
  giftNameOf,
  giftPairKey,
  intimacyStatus,
  normalizeAdminIntimacyAmount,
  normalizeAdminIntimacyNote,
  normalizeGiftCoinAmount,
  normalizeGiftNote,
  validateAdminIntimacyAmount,
  validateAdminIntimacyMode,
  validateAdminIntimacyNote,
  validateGiftCoinAmount,
  validateGiftNote,
  type AdminIntimacyAdjustResult,
  type AdminIntimacyAdjustment,
  type AdminIntimacyHistory,
  type AdminIntimacyMode,
  type AdminIntimacyPair,
  type AdminIntimacyUser,
  type GiftFriendDetail,
  type GiftFriendIntimacy,
  type GiftMessageContent,
  type GiftRecord,
  type GiftSummary,
} from "../../shared/gifts.ts";
import {
  MINIAPPS_LEADERBOARD_LIMIT,
  MINIAPPS_MAX_DURATION_MS,
  MINIAPPS_MAX_SCORE,
  MINIAPPS_RECENT_LIMIT,
  MINI_GAME_ACHIEVEMENTS,
  MINI_GAME_REVIEW_MAX_COMMENT,  MINI_GAME_REVIEW_MAX_STARS,
  MINI_GAME_REVIEW_MIN_STARS,
  MINI_GAME_REVIEW_PAGE_LIMIT,
  MINI_GAME_REVIEW_REASK_AFTER_PLAYS,
  MINI_GAME_TRIAL_TASKS,
  MINI_GAMES,
  findMiniGame,
  findMiniGameAchievement,
  findMiniGameTrialTask,
  isMiniGameMode,
  isMiniGameResult,
  miniGameLaunchInfo,
  miniGamePartnerLevel,
  miniGamePlayerLevel,
  miniGamePlayPrice,
  miniGamePlayPriceTier,
  miniGameRecommendScore,
  miniGameReviewPrompt,
  miniGameVariant,
  type MiniGameAchievementDef,
  type MiniGameAchievementState,
  type MiniGameFriendSummary,
  type MiniGameId,
  type MiniGameLaunchInfo,
  type MiniGameLeaderboard,
  type MiniGameLeaderboardEntry,
  type MiniGameLeaderboardScope,
  type MiniGameLevel,
  type MiniGameOverview,
  type MiniGamePairStats,
  type MiniGamePlayPrice,
  type MiniGamePlayer,
  type MiniGameRatingSummary,
  type MiniGameRecommendations,
  type MiniGameRecommendation,
  type MiniGameRecord,
  type MiniGameRecordInput,
  type MiniGameReview,
  type MiniGameReviewOverview,
  type MiniGameReviewPrompt,
  type MiniGameSocial,
  type MiniGameStat,
  type MiniGameTrendStat,
  type MiniGameTrialGame,
  type MiniGameTrialOverview,
  type MiniGameTrialTask,
  type MiniGameTrialTaskState,
  type MiniGameVariantStat,
  type MiniGameDefinition,
  type SystemMessage,
  type SystemMessageKind,
  type SystemMessagesPage,
} from "../../shared/miniapps.ts";
import {
  ANNOUNCEMENT_ITEM_MAX,
  ANNOUNCEMENT_ITEMS_MAX,
  ANNOUNCEMENT_TITLE_MAX,
  ANNOUNCEMENT_VERSION_MAX,
  REMINDER_MAX_AHEAD_MS,
  REMINDER_NOTE_MAX,
  REMINDER_PAST_GRACE_MS,
  REMINDER_TITLE_MAX,
  computeNextAt,
  isReminderDue,
  nextAnniversaryAt,
  type Announcement,
  type AnnouncementAudience,
  type Reminder,
  type ReminderKind,
  type ReminderRepeat,
} from "../../shared/reminders.ts";
import { AppError } from "./errors.ts";
import { moderateText } from "./moderation.ts";
import { NEARBY_DEMO_PEOPLE } from "./nearbySeed.ts";
import {
  COUPLE_NICKNAME_MAX,
  CUSTOM_RELATIONSHIP_LIMIT,
  RELATIONSHIP_MODE_MAP,
  RESERVED_RELATIONSHIP_LABELS,
  customRelationshipDefinition,
  customRelationshipDefinitionFromMode,
  isBuiltinRelationshipMode,
  isCustomRelationshipMode,
  isRelationshipMode,
  isRelationshipModeColor,
  isRelationshipModeIcon,
  isRelationshipThemeAllowed,
  isValidCoupleNickname,
  isValidCustomRelationshipLabel,
  normalizeCoupleNickname,
  normalizeCustomRelationshipLabel,
  normalizeRelationshipColor,
  normalizeRelationshipIcon,
  relationshipModeRank,
  relationshipTheme,
  type CustomRelationshipMode,
  type CustomRelationshipSnapshot,
  type RelationshipMode,
  type RelationshipModeDefinition,
} from "../../shared/relationships.ts";
import {
  ARCHIVE_TTL_MS,
  HANDOVER_CODE_LENGTH,
  HANDOVER_CODE_TTL_MS,
  HANDOVER_COPY,
  archiveDaysLeft,
  archiveExpiresAt,
  formatHandoverDate,
  handoverDays,
  handoverReason,
  handoverSystemMessage,
  handoverSystemMessageDone,
  isArchiveExpired,
  isHandoverReason,
  parseHandoverDate,
  type RelationshipArchive,
  type RelationshipHandoverInvite,
  type RelationshipHandoverReason,
  type RelationshipHandoverSnapshot,
} from "../../shared/relationshipHandover.ts";
import type {
  Bootstrap,
  ConversationKind,
  ConversationSummary,
  CoupleState,
  FavoriteMessage,
  InviteCode,
  MediaRecord,
  MediaTranscript,
  Message,
  MessageEditRecord,
  MessageReplyRef,
  MessageSearchHit,
  MessageType,
  ModerationQueue,
  ModerationReport,
  ReportedMessage,
  Moment,
  MomentComment,
  MomentCommentReplyTarget,
  MomentGroup,
  MomentFeedScope,
  MomentHistoryVisibility,
  MomentLink,
  MomentMedia,
  MomentProfileRelation,
  MomentSettings,
  MomentStatus,
  MomentsSummary,
  MomentVisibility,
  PriorityConversation,
  ReminderCenter,
  RelationshipState,
  ScheduledMessage,
  GroupInfo,
  StickerPackRecord,
  StickerRecord,
  User,
  UserMood,
} from "./types.ts";

export type DB = DatabaseSync;

/**
 * 解除关系的原因：用户四选一（分手 / 结婚 / 换机 / 其他）+ 两个只能由服务端
 * 内部传的原因（管理员强制解除 / 拉黑自动解除）。HTTP 只接受前四个。
 */
export type RelationshipUnbindReason =
  | RelationshipHandoverReason
  | "admin"
  | "blocked";

const DAY = 24 * 60 * 60 * 1000;
const INVITE_TTL = DAY;
const REBIND_COOLDOWN = 7 * DAY;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  phone TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  avatar_color TEXT NOT NULL,
  avatar_url TEXT,
  avatar_path TEXT,
  bio TEXT NOT NULL DEFAULT '',
  password_hash TEXT,
  password_updated_at INTEGER,
  mood TEXT,
  mood_set_at INTEGER,
  mood_expires_at INTEGER,
  nearby_visible INTEGER NOT NULL DEFAULT 0,
  nearby_lat REAL,
  nearby_lng REAL,
  nearby_label TEXT,
  nearby_updated_at INTEGER,
  created_at INTEGER NOT NULL
);

-- 心情历史：每次设置/更换心情都追加一行，供心情日历与连续记录使用。
-- 取消心情只清 users 上的当前心情，不删历史（日历是私人记录）。
CREATE TABLE IF NOT EXISTS mood_history (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  mood TEXT NOT NULL,
  note TEXT,
  set_at INTEGER NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_mood_history_user
  ON mood_history(user_id, set_at DESC);

CREATE TABLE IF NOT EXISTS conversations (
  id TEXT PRIMARY KEY,
  direct_key TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL DEFAULT 'direct',
  name TEXT,
  avatar_color TEXT,
  owner_id TEXT,
  invite_code TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS conversation_members (
  conversation_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  last_read_seq INTEGER NOT NULL DEFAULT 0,
  role TEXT NOT NULL DEFAULT 'member',
  muted INTEGER NOT NULL DEFAULT 0,
  muted_until INTEGER,
  pinned INTEGER NOT NULL DEFAULT 0,
  marked_unread INTEGER NOT NULL DEFAULT 0,
  joined_at INTEGER NOT NULL,
  PRIMARY KEY (conversation_id, user_id),
  FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS user_remarks (
  owner_id TEXT NOT NULL,
  target_id TEXT NOT NULL,
  remark TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (owner_id, target_id),
  FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (target_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  sender_id TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'text',
  content TEXT NOT NULL,
  client_msg_id TEXT,
  created_at INTEGER NOT NULL,
  recalled_at INTEGER,
  UNIQUE (conversation_id, seq),
  FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_messages_client
  ON messages(sender_id, client_msg_id) WHERE client_msg_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_messages_conv_seq
  ON messages(conversation_id, seq);

CREATE TABLE IF NOT EXISTS couple_bindings (
  id TEXT PRIMARY KEY,
  user_low TEXT NOT NULL,
  user_high TEXT NOT NULL,
  status TEXT NOT NULL,
  mode TEXT NOT NULL DEFAULT 'couple',
  initiated_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  bound_at INTEGER,
  unbound_at INTEGER,
  FOREIGN KEY (user_low) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (user_high) REFERENCES users(id) ON DELETE CASCADE
);

-- 每模式每用户最多一条 active 的唯一索引不写在 SCHEMA 里：
-- 老库的 couple_bindings 没有 mode 列，必须等 openDb 的 ensureColumn 补列后再建。
CREATE TABLE IF NOT EXISTS couple_settings (
  binding_id TEXT PRIMARY KEY,
  read_receipts INTEGER NOT NULL DEFAULT 1,
  theme TEXT NOT NULL DEFAULT 'rose',
  anniversary TEXT,
  -- 情侣新手任务：双方各一个只在这段关系里显示的昵称（user_low / user_high 各一列）。
  nickname_low TEXT,
  nickname_high TEXT,
  -- 纪念日被用户确认 / 修改的时间；绑定默认写入的日期不写，任务第②步靠它判断。
  anniversary_set_at INTEGER,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (binding_id) REFERENCES couple_bindings(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS invite_codes (
  code TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at INTEGER,
  mode TEXT NOT NULL DEFAULT 'couple',
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

-- 关系承接码（和普通邀请码分开，互不作废）：
-- 解除关系后任一方可以用关系档案生成一张 24 小时有效的承接码，对方 / 换号后的
-- 新账号输入后建立新关系，并沿用旧关系的开始时间与已走天数（天数接着走）。
-- 承接码的消耗 / 失效都在服务端事务里完成；来源绑定 id 不设 FK，
-- 档案被删后旧承接码只会「无效」，不会影响已经生成的新关系（新关系读绑定行快照列）。
CREATE TABLE IF NOT EXISTS relationship_handover_codes (
  code TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,            -- 生成者
  from_binding_id TEXT NOT NULL,    -- 来源绑定（active 或 unbound）
  from_mode TEXT NOT NULL,
  to_mode TEXT NOT NULL,
  reason TEXT NOT NULL,             -- marriage / breakup / device / other
  expires_at INTEGER NOT NULL,
  used_at INTEGER,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_handover_codes_user
  ON relationship_handover_codes(user_id, used_at);

-- 用户自建的关系模板（名字 + 图标 + 颜色）：模式 id 形如 c_<uuid>。
-- 绑定时把 label / icon / color 快照进 couple_bindings，删模板不影响已绑定的关系。
CREATE TABLE IF NOT EXISTS relationship_modes (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  label TEXT NOT NULL,
  icon TEXT NOT NULL,
  color TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_relationship_modes_user_label
  ON relationship_modes(user_id, label COLLATE NOCASE);

CREATE TABLE IF NOT EXISTS blocks (
  user_id TEXT NOT NULL,
  blocked_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, blocked_id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (blocked_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS media (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  conversation_id TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  file_path TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS media_transcripts (
  media_id TEXT PRIMARY KEY,
  text TEXT NOT NULL,
  lang TEXT NOT NULL DEFAULT 'zh-CN',
  engine TEXT NOT NULL,
  duration_ms INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (media_id) REFERENCES media(id) ON DELETE CASCADE
);

-- 大文件分片上传会话：>30MB 的文件分片写盘，complete 后再合并成一条 media。
-- 行保留到 complete 之后（重复 complete 幂等返回同一个 media），过期的 open 会话被定时清理。
CREATE TABLE IF NOT EXISTS upload_sessions (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  conversation_id TEXT NOT NULL,
  name TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  chunk_size INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'open',
  media_id TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_upload_sessions_owner
  ON upload_sessions(owner_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_upload_sessions_cleanup
  ON upload_sessions(status, updated_at);

CREATE TABLE IF NOT EXISTS upload_chunks (
  upload_id TEXT NOT NULL,
  chunk_index INTEGER NOT NULL,
  size INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (upload_id, chunk_index),
  FOREIGN KEY (upload_id) REFERENCES upload_sessions(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS reports (
  id TEXT PRIMARY KEY,
  reporter_id TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  reason TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (reporter_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS stickers (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  file_path TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  pack_id TEXT
);

CREATE INDEX IF NOT EXISTS idx_stickers_owner_created
  ON stickers(owner_id, created_at DESC);

-- 用户自建表情包：名称、顺序、封面都由用户决定（参考微信「表情包管理」）。
CREATE TABLE IF NOT EXISTS sticker_packs (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  cover_sticker_id TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sticker_packs_owner_order
  ON sticker_packs(owner_id, sort_order ASC, created_at ASC);

-- 表情面板偏好：最近使用、发送后收起、我的表情包是否排在前面。
CREATE TABLE IF NOT EXISTS sticker_settings (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  show_recent INTEGER NOT NULL DEFAULT 1,
  auto_close_after_send INTEGER NOT NULL DEFAULT 1,
  packs_first INTEGER NOT NULL DEFAULT 1,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS moments (
  id TEXT PRIMARY KEY,
  author_id TEXT NOT NULL,
  content TEXT NOT NULL DEFAULT '',
  location TEXT,
  is_public INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (author_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_moments_created
  ON moments(created_at DESC, id DESC);

CREATE TABLE IF NOT EXISTS moment_media (
  id TEXT PRIMARY KEY,
  moment_id TEXT,
  owner_id TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  width INTEGER,
  height INTEGER,
  file_path TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (moment_id) REFERENCES moments(id) ON DELETE CASCADE,
  FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_moment_media_moment
  ON moment_media(moment_id, created_at);

CREATE TABLE IF NOT EXISTS moment_likes (
  moment_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (moment_id, user_id),
  FOREIGN KEY (moment_id) REFERENCES moments(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS moment_comments (
  id TEXT PRIMARY KEY,
  moment_id TEXT NOT NULL,
  author_id TEXT NOT NULL,
  content TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  -- 回复某条评论时的目标；普通评论为 NULL。
  -- 故意不加外键：被回复的评论删除后回复要保留（展示退化成还有名字的「回复 B」）。
  reply_to_comment_id TEXT,
  -- 被回复的人 id 快照；名称展示时实时查 users，被回复人注销后查不到就退化成普通评论。
  reply_to_user_id TEXT,
  FOREIGN KEY (moment_id) REFERENCES moments(id) ON DELETE CASCADE,
  FOREIGN KEY (author_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_moment_comments_moment
  ON moment_comments(moment_id, created_at);

CREATE TABLE IF NOT EXISTS moment_seen (
  user_id TEXT PRIMARY KEY,
  seen_at INTEGER NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS moment_audience (
  moment_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  PRIMARY KEY (moment_id, user_id),
  FOREIGN KEY (moment_id) REFERENCES moments(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS moment_groups (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  name TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_moment_groups_owner
  ON moment_groups(owner_id, created_at ASC);

CREATE TABLE IF NOT EXISTS moment_group_members (
  group_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  PRIMARY KEY (group_id, user_id),
  FOREIGN KEY (group_id) REFERENCES moment_groups(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS moment_settings (
  user_id TEXT PRIMARY KEY,
  visibility TEXT NOT NULL DEFAULT 'all',
  feed_scope TEXT NOT NULL DEFAULT 'friends',
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

-- 朋友圈音乐卡片的曲库：只存元数据，不存歌词/封面图/音频。
-- 正式音源要么跳官方平台，要么由 B2B 授权后把地址写进 preview_url。
CREATE TABLE IF NOT EXISTS music_songs (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  artist TEXT NOT NULL,
  album TEXT,
  source TEXT NOT NULL,
  external_url TEXT,
  preview_url TEXT,
  cover_url TEXT,
  cover_credit TEXT,
  cover_image_url TEXT,
  qq_song_id INTEGER,
  cover_seed TEXT NOT NULL,
  duration_ms INTEGER,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_music_songs_sort
  ON music_songs(sort_order ASC, title ASC);

CREATE TABLE IF NOT EXISTS moderation_items (
  id TEXT PRIMARY KEY,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  status TEXT NOT NULL,
  reason TEXT,
  snippet TEXT,
  created_at INTEGER NOT NULL,
  reviewed_at INTEGER,
  reviewer_id TEXT,
  FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_moderation_status
  ON moderation_items(status, created_at);

CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

-- 新功能上线提醒：管理员发布，所有用户各有一份已读状态。
CREATE TABLE IF NOT EXISTS announcements (
  id TEXT PRIMARY KEY,
  version TEXT NOT NULL,
  title TEXT NOT NULL,
  items TEXT NOT NULL,
  audience TEXT NOT NULL DEFAULT 'all',
  created_by TEXT,
  published_at INTEGER NOT NULL,
  FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_announcements_published
  ON announcements(published_at DESC);

-- 小程序：一局一条记录。单人游戏存分数/用时，联机棋类存胜负与对手。
-- 排行榜按游戏 + 难度聚合，不单独维护一张会写坏的汇总表。
CREATE TABLE IF NOT EXISTS mini_game_records (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  game_id TEXT NOT NULL,
  variant TEXT NOT NULL DEFAULT '',
  mode TEXT NOT NULL,
  result TEXT NOT NULL,
  score INTEGER NOT NULL DEFAULT 0,
  duration_ms INTEGER,
  detail TEXT,
  /** 联机对手；用于搭档等级、最近对手和好友榜。 */
  opponent_id TEXT,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_mini_game_records_game
  ON mini_game_records(game_id, variant, mode, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_mini_game_records_user
  ON mini_game_records(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS announcement_reads (
  announcement_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  read_at INTEGER NOT NULL,
  PRIMARY KEY (announcement_id, user_id),
  FOREIGN KEY (announcement_id) REFERENCES announcements(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

-- 纪念日 / 生日 / 自定义提醒；due_at 是锚点，年复一年的提醒按它顺延。
CREATE TABLE IF NOT EXISTS reminders (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  title TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL DEFAULT 'custom',
  repeat TEXT NOT NULL DEFAULT 'none',
  due_at INTEGER NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  last_fired_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_reminders_user_due
  ON reminders(user_id, due_at);

-- ── P1：表情回应 ───────────────────────────────────────────────
-- 一个人对一条消息可以点多个不同的 emoji，但同一个 emoji 只能点一次，
-- 所以主键是 (message_id, user_id, emoji)。取消 = 删行。
CREATE TABLE IF NOT EXISTS message_reactions (
  message_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  emoji TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (message_id, user_id, emoji),
  FOREIGN KEY (message_id) REFERENCES messages(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_message_reactions_message
  ON message_reactions(message_id);

-- ── P1：消息编辑历史 ─────────────────────────────────────────
-- 编辑不覆盖原内容：旧正文留在这里，消息行只保留最新正文 + edited_at。
CREATE TABLE IF NOT EXISTS message_edits (
  id TEXT PRIMARY KEY,
  message_id TEXT NOT NULL,
  old_content TEXT NOT NULL,
  edited_by TEXT NOT NULL,
  edited_at INTEGER NOT NULL,
  FOREIGN KEY (message_id) REFERENCES messages(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_message_edits_message
  ON message_edits(message_id, edited_at);

-- ── P1：收藏 ─────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS message_favorites (
  user_id TEXT NOT NULL,
  message_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, message_id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (message_id) REFERENCES messages(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_message_favorites_user
  ON message_favorites(user_id, created_at DESC);

-- ── 会话在列表里「不显示」（多设备同步） ──────────────────────
-- 以前这个状态只存在浏览器 localStorage：手机把聊天设为不显示，桌面版还挂着，
-- 换台设备登录又全回来了。现在落到服务端，跟着账号走。
-- 语义和微信一致：只影响本人视图、不动聊天记录；会话来了新消息就自动恢复显示。
CREATE TABLE IF NOT EXISTS conversation_hidden (
  user_id TEXT NOT NULL,
  conversation_id TEXT NOT NULL,
  hidden_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, conversation_id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_conversation_hidden_conv
  ON conversation_hidden(conversation_id);

-- ── P1：仅自己删除 ───────────────────────────────────────────
-- 只影响本人视图；别人的聊天记录和未读数不受影响。
CREATE TABLE IF NOT EXISTS message_deletions (
  message_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  deleted_at INTEGER NOT NULL,
  PRIMARY KEY (message_id, user_id),
  FOREIGN KEY (message_id) REFERENCES messages(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

-- ── P1：定时发送 ─────────────────────────────────────────────
-- 服务端按 send_at 轮询；到点后走和普通消息完全相同的 createMessage，
-- 这样 seq、幂等、广播、未读都不需要第二套逻辑。
CREATE TABLE IF NOT EXISTS scheduled_messages (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'text',
  content TEXT NOT NULL,
  reply_to_id TEXT,
  client_msg_id TEXT,
  send_at INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  message_id TEXT,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_scheduled_due
  ON scheduled_messages(status, send_at);

CREATE INDEX IF NOT EXISTS idx_scheduled_owner
  ON scheduled_messages(conversation_id, user_id, status);

-- ── P1：群投票 ───────────────────────────────────────────────
-- options 是 JSON 数组 [{ id, text }]，顺序即展示顺序。
-- 投票消息本身是 messages 表里 type='poll' 的一条消息，content 只存 { pollId }。
CREATE TABLE IF NOT EXISTS polls (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL,
  creator_id TEXT NOT NULL,
  question TEXT NOT NULL,
  options TEXT NOT NULL,
  multi INTEGER NOT NULL DEFAULT 0,
  anonymous INTEGER NOT NULL DEFAULT 0,
  closed_at INTEGER,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE,
  FOREIGN KEY (creator_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS poll_votes (
  poll_id TEXT NOT NULL,
  option_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (poll_id, option_id, user_id),
  FOREIGN KEY (poll_id) REFERENCES polls(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_poll_votes_poll
  ON poll_votes(poll_id);

-- ── 密保问题（找回密码的辅助验证）───────────────────────────
-- 每个用户一套：source='preset' 时 preset_id 指向系统题库（至少 3 道）；
-- source='custom' 时 prompt 是用户自己写的问题（至少 1 道）。
-- 答案只存 scrypt 哈希（scrypt$N$r$p$salt$hash），明文不落库、不返回给客户端。
CREATE TABLE IF NOT EXISTS user_security_questions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  position INTEGER NOT NULL,
  source TEXT NOT NULL,
  preset_id TEXT,
  prompt TEXT NOT NULL,
  answer_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_security_user_position
  ON user_security_questions(user_id, position);

-- ── 一次性恢复码（管理员发给老账号的找回密码凭据）────────────
-- 2026-11-11 之前注册的老账号没有密保问题，公网「忘记密码」两条路都不通；
-- 管理员在审核中心生成 10 位恢复码（24 小时、一次性、只存 scrypt 哈希），
-- 用户在登录页「忘记密码 → 恢复码」里自己换新密码。明文只在生成响应里出现一次。
CREATE TABLE IF NOT EXISTS password_recovery_codes (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  created_by TEXT,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at INTEGER,
  revoked_at INTEGER,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_recovery_codes_user
  ON password_recovery_codes(user_id, created_at DESC);

-- ── Web Push：离线提醒（来电 + 新消息） ─────────────────────
-- 每个浏览器/设备一条订阅。endpoint 是推送服务分配的唯一地址，全局唯一；
-- 同一个浏览器换账号登录时只更新 user_id，避免把来电推给上一个账号。
CREATE TABLE IF NOT EXISTS push_subscriptions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth_key TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user
  ON push_subscriptions(user_id);

-- ── 登录设备（多设备会话） ─────────────────────────────────
-- 每台设备一次登录 = 一行；token 里带 sid，鉴权时按行校验。
-- 这样「手机丢了」只下线那一台，不用改密码把 iPad / 桌面版一起踢掉。
-- revoked_at 非空即失效；不物理删除，留着方便排查「上一次登录来自哪里」。
CREATE TABLE IF NOT EXISTS user_sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  label TEXT NOT NULL DEFAULT '',          -- 人类可读设备名，如「iPhone · Safari」
  user_agent TEXT NOT NULL DEFAULT '',
  ip TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  revoked_at INTEGER,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_user_sessions_user
  ON user_sessions(user_id, last_seen_at DESC);

-- ── 金币（泡泡币）账本 ──────────────────────────────────────
-- 币只能靠站内行为获得、只能买小程序付费游戏：没有充值 / 转赠 / 提现。
-- 余额、流水、每日汇总在同一个事务里更新，余额永不为负（见 awardCoins / spendCoins）。
CREATE TABLE IF NOT EXISTS coin_accounts (
  user_id TEXT PRIMARY KEY,
  balance INTEGER NOT NULL DEFAULT 0,
  lifetime_earned INTEGER NOT NULL DEFAULT 0,
  lifetime_spent INTEGER NOT NULL DEFAULT 0,
  coin_name TEXT NOT NULL DEFAULT '',      -- '' = 用默认名「泡泡币」
  avatar_name TEXT NOT NULL DEFAULT '',    -- '' = 用默认名「小泡泡」
  last_checkin_day TEXT,                   -- 北京时间 YYYY-MM-DD
  checkin_streak INTEGER NOT NULL DEFAULT 0,
  last_heartbeat_at INTEGER,
  last_online_award_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS coin_transactions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  amount INTEGER NOT NULL,                 -- 正赚负花
  balance_after INTEGER NOT NULL,
  reason TEXT NOT NULL,
  detail TEXT,
  ref TEXT,                                -- 去重键，如 gift、checkin:2026-11-12、game_unlock:sudoku
  created_at INTEGER NOT NULL
);

-- 同一个唯一引用（新手礼 / 当天签到 / 某款游戏解锁）只能记一笔：
-- 多端并发点签到、重复请求解锁都不会重复加/扣。
CREATE UNIQUE INDEX IF NOT EXISTS idx_coin_tx_ref
  ON coin_transactions(user_id, ref) WHERE ref IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_coin_tx_user
  ON coin_transactions(user_id, created_at DESC);

-- 节日福利的可调参数：管理员在审核中心改「每天多少币 / 开几天 / 任务」，
-- 没改过的节日不在表里，直接回落 shared/festivals.ts 的默认值。
CREATE TABLE IF NOT EXISTS festival_settings (
  festival_id TEXT PRIMARY KEY,
  reward INTEGER NOT NULL,
  days INTEGER NOT NULL,
  task_goal INTEGER NOT NULL,
  task_bonus INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  updated_by TEXT
);

-- 每日汇总：按「北京时间自然日 + 原因」封顶，同时给金币中心渲染任务进度。
CREATE TABLE IF NOT EXISTS coin_daily (
  user_id TEXT NOT NULL,
  day TEXT NOT NULL,                       -- 北京时间 YYYY-MM-DD
  reason TEXT NOT NULL,
  earned INTEGER NOT NULL DEFAULT 0,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, day, reason)
);

-- 付费小程序解锁：一次性买断、永久可玩；price=0 表示老数据兼容自动补的（有战绩但没解锁）。
CREATE TABLE IF NOT EXISTS game_unlocks (
  user_id TEXT NOT NULL,
  game_id TEXT NOT NULL,
  price INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, game_id)
);

-- ── 游戏成就（按局收费 / 成就系统，2026-12-03）──────────────
-- 每人每项成就只有一行；解锁即写表，发币走 coin_transactions 的
-- ref='achv:<成就id>' 幂等去重，本表只做「已解锁 + 时间」的事实记录。
CREATE TABLE IF NOT EXISTS mini_game_achievements (
  user_id TEXT NOT NULL,
  achievement_id TEXT NOT NULL,
  unlocked_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, achievement_id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

-- ── 系统消息（服务端主动写的个人通知）───────────────────────
-- kind: achievement = 我的游戏成就；shop = 小游戏商店提醒（新游上架 / 价格降档）。
-- ref 用于幂等：同一条系统消息（商店降价 / 新游上架）只给同一用户写一次。
CREATE TABLE IF NOT EXISTS system_messages (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  ref TEXT,
  created_at INTEGER NOT NULL,
  read_at INTEGER,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_system_messages_user
  ON system_messages(user_id, created_at DESC);

-- ── 泡泡衣橱（AI_PET_SPEC.md §二十一）────────────────────────
-- 付费装扮的永久拥有记录；免费商品不写解锁记录，owned = 免费目录 ∪ 本表。
CREATE TABLE IF NOT EXISTS pet_cosmetic_unlocks (
  user_id TEXT NOT NULL,
  item_id TEXT NOT NULL,
  price INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, item_id)
);

-- 当前穿戴 + 「我的设计」：每人一行，JSON 结构与 shared/petCosmetics.ts 对齐。
-- 读取时统一走 normalizePetLook / normalizeCustomDesigns，坏数据回退默认。
CREATE TABLE IF NOT EXISTS pet_look (
  user_id TEXT PRIMARY KEY,
  look_json TEXT NOT NULL,
  custom_json TEXT NOT NULL DEFAULT '[]',
  updated_at INTEGER NOT NULL
);

-- ── 审核员送币（系统发放，不扣审核员自己的余额）────────────
-- 每笔都留审计：谁、送给谁、多少、备注、时间；收币人明细里再写一条
-- reason='admin_gift'。普通用户之间仍然不能转赠，见 COIN_GIFT_SPEC.md。
CREATE TABLE IF NOT EXISTS coin_gifts (
  id TEXT PRIMARY KEY,
  from_user_id TEXT NOT NULL,
  to_user_id TEXT NOT NULL,
  amount INTEGER NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  FOREIGN KEY (from_user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (to_user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_coin_gifts_created
  ON coin_gifts(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_coin_gifts_to
  ON coin_gifts(to_user_id, created_at DESC);

-- ── 好友礼物（互赠记录；每件礼物一条，收礼人明细不写 coin_transactions）──
-- 契约：dsh-scratchpad/gift-intimacy-contract.md §3.1 / shared/gifts.ts。
-- 只有好友之间能互送；送礼人按礼物目录扣泡泡币，收礼人不加币、不进流水。
CREATE TABLE IF NOT EXISTS gifts (
  id TEXT PRIMARY KEY,
  pair_key TEXT NOT NULL,
  from_user_id TEXT NOT NULL,
  to_user_id TEXT NOT NULL,
  gift_id TEXT NOT NULL,
  price INTEGER NOT NULL,
  intimacy INTEGER NOT NULL,
  coin_amount INTEGER NOT NULL DEFAULT 0,
  note TEXT NOT NULL DEFAULT '',
  conversation_id TEXT NOT NULL,
  message_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (from_user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (to_user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_gifts_pair ON gifts(pair_key, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_gifts_from ON gifts(from_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_gifts_to ON gifts(to_user_id, created_at DESC);

-- ── 一对好友的累计亲密度（pair_key = 两个 user id 排序后拼 ":"）──
-- 双向累计：A→B 和 B→A 加在同一个数上；只增不减、不过期。
CREATE TABLE IF NOT EXISTS gift_intimacy (
  pair_key TEXT PRIMARY KEY,
  user_a TEXT NOT NULL,
  user_b TEXT NOT NULL,
  total INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (user_a) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (user_b) REFERENCES users(id) ON DELETE CASCADE
);

-- ── 每对好友每天的亲密度累计（北京时间自然日；每天上限靠它）──
CREATE TABLE IF NOT EXISTS gift_intimacy_daily (
  pair_key TEXT NOT NULL,
  day TEXT NOT NULL,
  gained INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (pair_key, day),
  FOREIGN KEY (pair_key) REFERENCES gift_intimacy(pair_key) ON DELETE CASCADE
);

-- ── 审核员调整亲密度（恢复 / 增加，系统操作，ADMIN_INTIMACY_SPEC.md）──
-- 每笔都留审计：谁调的、哪两个人、方式、数值、前后累计、备注、时间；
-- 不产生礼物、不扣币、不写礼物消息，也不占礼物每日亲密度上限（GIFT_DAILY_CAP）。
CREATE TABLE IF NOT EXISTS intimacy_adjustments (
  id TEXT PRIMARY KEY,
  admin_user_id TEXT NOT NULL,
  pair_key TEXT NOT NULL,
  user_a TEXT NOT NULL,
  user_b TEXT NOT NULL,
  mode TEXT NOT NULL,                -- 'add'（增加）| 'restore'（恢复）
  amount INTEGER NOT NULL,           -- add = 实际增加；restore = 恢复到的累计值
  before_total INTEGER NOT NULL,
  after_total INTEGER NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  FOREIGN KEY (admin_user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (user_a) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (user_b) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_intimacy_adjustments_created
  ON intimacy_adjustments(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_intimacy_adjustments_pair
  ON intimacy_adjustments(pair_key, created_at DESC);

-- ── 「泡泡 AI 助手」使用时长（每天累计 1 小时 → +10 币）────────
-- 客户端在 AI 助手会话可见时每 30 秒上报一次，服务端按两次上报的时间差累计秒数：
-- last_ping_at 只用来算「这次上报离上次多久」，离开会话 / 切后台的时间差会被
-- 服务端封顶（见 reportAiAssistantUsage），不能靠一次上报刷满 1 小时。
CREATE TABLE IF NOT EXISTS ai_assistant_usage (
  user_id TEXT NOT NULL,
  day TEXT NOT NULL,                       -- 北京时间 YYYY-MM-DD（和金币一致）
  seconds INTEGER NOT NULL DEFAULT 0,
  last_ping_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, day)
);

-- ── 「小程序里玩小游戏」使用时长（每满 1 小时 → +10 币，每天最多 3 小时）──
-- 客户端打开小游戏、页面可见时每 30 秒上报一次，服务端按两次上报的时间差累计秒数：
-- last_ping_at 只用来算「这次上报离上次多久」，离开小游戏 / 切后台的时间差会被
-- 服务端封顶（见 reportMiniGameUsage），不能靠一次上报刷满 1 小时。
-- seconds 单日封顶 maxHours × goalSeconds（默认 3 × 3600），每满 goalSeconds 发一次币。
-- 小程序口碑：一人一款游戏只保留一条（可反复更新），全站公开可见，跟好友关系无关。
CREATE TABLE IF NOT EXISTS mini_game_reviews (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  game_id TEXT NOT NULL,
  stars INTEGER NOT NULL,
  comment TEXT NOT NULL DEFAULT '',
  plays_at_review INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (user_id, game_id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_mini_game_reviews_game
  ON mini_game_reviews(game_id, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_mini_game_reviews_recent
  ON mini_game_reviews(updated_at DESC);

-- 评价邀请的节流状态：记「上次弹窗时间 / 弹过几次」，避免每局结束都追问。
CREATE TABLE IF NOT EXISTS mini_game_review_prompts (
  user_id TEXT NOT NULL,
  game_id TEXT NOT NULL,
  last_prompted_at INTEGER NOT NULL,
  prompt_count INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (user_id, game_id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS mini_game_usage (
  user_id TEXT NOT NULL,
  day TEXT NOT NULL,                       -- 北京时间 YYYY-MM-DD（和金币一致）
  seconds INTEGER NOT NULL DEFAULT 0,
  last_ping_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, day)
);

-- ── 恋爱空间（情侣专属：报告 / 默契测试 / 纪念日海报 / 异地恋打卡）──
-- 数据可见性 = 当前生效的 mode = couple 绑定；解绑后数据保留但页面不可达，
-- 重新绑定同一对人也挂在新 binding 上，历史不会串（见 LOVE_SPACE_SPEC.md §4）。

-- 默契测试一轮：题目 id 快照，绑定解绑后仍可读历史（但页面不可达）。
CREATE TABLE IF NOT EXISTS love_quiz_rounds (
  id TEXT PRIMARY KEY,
  binding_id TEXT NOT NULL,
  round_index INTEGER NOT NULL,        -- 第几轮，从 1 开始
  question_ids TEXT NOT NULL,          -- JSON array，来自 loveQuizQuestionIdsForRound
  started_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  finished_at INTEGER,
  FOREIGN KEY (binding_id) REFERENCES couple_bindings(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_love_quiz_rounds_binding
  ON love_quiz_rounds(binding_id, created_at DESC);

-- 每人每轮一条答案；双方都提交后写 finished_at。
CREATE TABLE IF NOT EXISTS love_quiz_answers (
  round_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  answers TEXT NOT NULL,               -- JSON [{questionId, optionId}]
  submitted_at INTEGER NOT NULL,
  PRIMARY KEY (round_id, user_id),
  FOREIGN KEY (round_id) REFERENCES love_quiz_rounds(id) ON DELETE CASCADE
);

-- 异地恋打卡：每人每天一条（当天可改），mood 存 id，展示时从 shared 映射。
CREATE TABLE IF NOT EXISTS love_checkins (
  binding_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  day TEXT NOT NULL,                   -- 北京时间 YYYY-MM-DD
  mood_id TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  city TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (binding_id, user_id, day),
  FOREIGN KEY (binding_id) REFERENCES couple_bindings(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_love_checkins_binding_day
  ON love_checkins(binding_id, day);

-- 匿名留言墙：留言 / 回声都落库，异步互动，不要求双方同时在线。
-- author_key 是 userId 的单向摘要，服务端也不保存真实身份；前端只看到随机马甲。
CREATE TABLE IF NOT EXISTS anon_notes (
  id TEXT PRIMARY KEY,
  author_key TEXT NOT NULL,
  alias TEXT NOT NULL,
  mood TEXT NOT NULL,
  text TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  reply_count INTEGER NOT NULL DEFAULT 0,
  like_count INTEGER NOT NULL DEFAULT 0,
  hidden INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS anon_replies (
  id TEXT PRIMARY KEY,
  note_id TEXT NOT NULL,
  author_key TEXT NOT NULL,
  alias TEXT NOT NULL,
  text TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  hidden INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS anon_likes (
  note_id TEXT NOT NULL,
  author_key TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (note_id, author_key)
);

CREATE INDEX IF NOT EXISTS idx_anon_notes_created ON anon_notes(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_anon_replies_note ON anon_replies(note_id, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_anon_replies_author ON anon_replies(author_key);
`;

// 头像底色跟随 Apple 系统色，白色首字母在每种颜色上都够清晰。
const AVATAR_COLORS = [
  "#FF2D55",
  "#5E5CE6",
  "#30B0C7",
  "#FF9F0A",
  "#AF52DE",
  "#FF375F",
  "#0A84FF",
  "#30D158",
];

function ensureColumn(
  db: DB,
  table: string,
  column: string,
  definition: string,
): void {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as any[];
  if (!rows.some((row) => row.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

/**
 * 系统账号「泡泡 AI 助手」：所有用户共用同一个 users 行（id 固定、is_ai = 1）。
 *
 * - 启动时幂等补齐：行被误删、或老库还没有这一行，下次启动会补回来；
 * - 不能登录 / 注册 / 被按手机号搜到 / 进群 / 通话 / 绑定关系，见各处守卫；
 * - 不做成「伪用户」而是真的进 users 表，才能复用现有单聊、未读、拉黑、撤回等能力。
 */
function seedAiUserIfMissing(db: DB): void {
  try {
    db.prepare(
      `INSERT INTO users
       (id, phone, name, avatar_color, bio, is_ai, created_at)
       VALUES (?, ?, ?, ?, ?, 1, ?)
       ON CONFLICT(id) DO UPDATE SET
         is_ai = 1,
         phone = excluded.phone,
         name = excluded.name,
         avatar_color = excluded.avatar_color,
         bio = excluded.bio`,
    ).run(
      AI_ASSISTANT_USER_ID,
      AI_ASSISTANT_PHONE,
      AI_ASSISTANT_NAME,
      AI_ASSISTANT_AVATAR_COLOR,
      AI_ASSISTANT_BIO,
      Date.now(),
    );
  } catch {
    // 异常老库里 phone 被别的行占用时，至少保证 is_ai 标记还在，不阻塞启动。
    try {
      db.prepare("UPDATE users SET is_ai = 1 WHERE id = ?").run(AI_ASSISTANT_USER_ID);
    } catch {
      // 启动阶段的防御性补齐失败不影响其它功能。
    }
  }
}

/**
 * 软件改名前（双伴）的数据库文件名是 shuangban.db。
 * 首次启动时把旧库文件（连同 WAL/SHM）迁移到新文件名，保留已有聊天记录；
 * 迁移失败则继续用旧库，保证服务仍能启动。
 */
export function resolveLegacyDbPath(
  dbPath: string,
  legacyPath: string,
): string {
  if (dbPath === legacyPath || existsSync(dbPath) || !existsSync(legacyPath)) {
    return dbPath;
  }
  try {
    mkdirSync(path.dirname(dbPath), { recursive: true });
    renameSync(legacyPath, dbPath);
    for (const suffix of ["-wal", "-shm"]) {
      const from = legacyPath + suffix;
      if (existsSync(from)) renameSync(from, dbPath + suffix);
    }
    return dbPath;
  } catch {
    return legacyPath;
  }
}

export function openDb(dbPath: string): DB {
  if (dbPath !== ":memory:") {
    mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec(SCHEMA);
  ensureColumn(db, "users", "avatar_url", "TEXT");
  ensureColumn(db, "users", "avatar_path", "TEXT");
  ensureColumn(db, "users", "password_hash", "TEXT");
  ensureColumn(db, "users", "password_updated_at", "INTEGER");
  ensureColumn(db, "users", "session_epoch", "INTEGER NOT NULL DEFAULT 0");
  ensureColumn(db, "users", "disabled_at", "INTEGER");
  ensureColumn(db, "users", "disabled_reason", "TEXT");
  // 临时封禁：disabled_until 为 NULL 表示永久，到期后按时间懒解除。
  ensureColumn(db, "users", "disabled_until", "INTEGER");
  // 账号身份：NULL = 按测试号段自动识别；0 = 真人；1 = 测试员。
  ensureColumn(db, "users", "tester_override", "INTEGER");
  // 禁言：muted_until 为 NULL 表示永久，到期后按时间懒解除。
  ensureColumn(db, "users", "muted_at", "INTEGER");
  ensureColumn(db, "users", "muted_until", "INTEGER");
  ensureColumn(db, "users", "muted_reason", "TEXT");
  ensureColumn(db, "users", "mood", "TEXT");
  ensureColumn(db, "users", "mood_set_at", "INTEGER");
  ensureColumn(db, "users", "mood_expires_at", "INTEGER");
  // 自定义「拍一拍」后缀（微信式「朋友拍了拍我的____」）；空 = 默认文案。
  ensureColumn(db, "users", "poke_suffix", "TEXT NOT NULL DEFAULT ''");
  // 好友专属拍一拍文案（第四轮）：(被拍者, 拍人者) → 后缀，优先于全局 poke_suffix。
  db.exec(`CREATE TABLE IF NOT EXISTS poke_overrides (
    user_id TEXT NOT NULL,
    peer_user_id TEXT NOT NULL,
    suffix TEXT NOT NULL DEFAULT '',
    updated_at INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (user_id, peer_user_id)
  )`);
  // 心情 2.0：可选的一句话配文；老库自动补列，老数据没有配文。
  ensureColumn(db, "users", "mood_note", "TEXT");
  ensureColumn(db, "users", "nearby_visible", "INTEGER NOT NULL DEFAULT 0");
  ensureColumn(db, "users", "nearby_lat", "REAL");
  ensureColumn(db, "users", "nearby_lng", "REAL");
  ensureColumn(db, "users", "nearby_label", "TEXT");
  ensureColumn(db, "users", "nearby_updated_at", "INTEGER");
  ensureColumn(db, "conversations", "kind", "TEXT NOT NULL DEFAULT 'direct'");
  ensureColumn(db, "conversations", "name", "TEXT");
  ensureColumn(db, "conversations", "avatar_color", "TEXT");
  ensureColumn(db, "conversations", "owner_id", "TEXT");
  ensureColumn(db, "conversations", "invite_code", "TEXT");
  ensureColumn(db, "conversation_members", "role", "TEXT NOT NULL DEFAULT 'member'");
  ensureColumn(db, "conversation_members", "muted", "INTEGER NOT NULL DEFAULT 0");
  ensureColumn(db, "conversation_members", "muted_until", "INTEGER");
  ensureColumn(db, "conversation_members", "marked_unread", "INTEGER NOT NULL DEFAULT 0");
  ensureColumn(db, "conversation_members", "priority", "INTEGER NOT NULL DEFAULT 0");
  // 会话置顶：个人设置，只影响自己的会话列表；老库自动补列，默认未置顶。
  ensureColumn(db, "conversation_members", "pinned", "INTEGER NOT NULL DEFAULT 0");
  // 清空聊天记录水位：seq <= cleared_seq 的消息对本人不可见；老库自动补列，默认没清空过。
  ensureColumn(db, "conversation_members", "cleared_seq", "INTEGER NOT NULL DEFAULT 0");
  ensureColumn(db, "messages", "recalled_at", "INTEGER");
  // P1：引用回复的目标消息 + 发送当时的正文快照（原消息事后被撤回/删除也还能看到引用）。
  ensureColumn(db, "messages", "reply_to_id", "TEXT");
  ensureColumn(db, "messages", "reply_snapshot", "TEXT");
  // P1：编辑时间与编辑次数；正文本身直接覆盖，历史在 message_edits。
  ensureColumn(db, "messages", "edited_at", "INTEGER");
  ensureColumn(db, "messages", "edit_count", "INTEGER NOT NULL DEFAULT 0");
  // 送礼附赠泡泡币：老库的 gifts 行默认 0（= 没有附赠，行为与升级前完全一致）。
  ensureColumn(db, "gifts", "coin_amount", "INTEGER NOT NULL DEFAULT 0");
  ensureColumn(db, "users", "is_admin", "INTEGER NOT NULL DEFAULT 0");
  // 系统 AI 账号标记：0 = 普通用户，1 = 「泡泡 AI 助手」（不能登录 / 进群 / 通话 / 绑定关系）。
  ensureColumn(db, "users", "is_ai", "INTEGER NOT NULL DEFAULT 0");
  // 「注册后第一屏」是否已看过：老账号默认 1（True），注册时 createUser 显式写 0。
  ensureColumn(db, "users", "onboarding_seen", "INTEGER NOT NULL DEFAULT 1");
  ensureColumn(db, "stickers", "pack_id", "TEXT");
  db.exec(
    "CREATE INDEX IF NOT EXISTS idx_stickers_pack ON stickers(pack_id, created_at ASC);",
  );
  ensureColumn(db, "moments", "visibility", "TEXT NOT NULL DEFAULT 'all'");
  ensureColumn(db, "moments", "is_public", "INTEGER NOT NULL DEFAULT 0");
  ensureColumn(db, "moments", "status", "TEXT NOT NULL DEFAULT 'published'");
  ensureColumn(db, "moments", "link_url", "TEXT");
  ensureColumn(db, "moments", "link_title", "TEXT");
  ensureColumn(db, "moments", "link_description", "TEXT");
  ensureColumn(db, "moments", "link_site", "TEXT");
  ensureColumn(db, "moments", "review_reason", "TEXT");
  ensureColumn(db, "moments", "video_poster_id", "TEXT");
  // 音乐卡片：发布时对曲库行做 JSON 快照，之后曲库变动不影响历史动态。
  ensureColumn(db, "moments", "music_json", "TEXT");
  // 正版封面：授权后由运营脚本写入，曲库种子不会覆盖已有值。
  ensureColumn(db, "music_songs", "cover_url", "TEXT");
  ensureColumn(db, "music_songs", "cover_credit", "TEXT");
  ensureColumn(db, "music_songs", "cover_image_url", "TEXT");
  ensureColumn(db, "music_songs", "qq_song_id", "INTEGER");
  ensureColumn(db, "moment_media", "kind", "TEXT NOT NULL DEFAULT 'image'");
  ensureColumn(db, "moment_media", "duration_ms", "INTEGER");
  ensureColumn(db, "moment_media", "poster_media_id", "TEXT");
  // 朋友圈评论直接回复：老库自动补列（NULL = 普通评论），不写迁移脚本。
  ensureColumn(db, "moment_comments", "reply_to_comment_id", "TEXT");
  ensureColumn(db, "moment_comments", "reply_to_user_id", "TEXT");
  ensureColumn(db, "moment_settings", "feed_scope", "TEXT NOT NULL DEFAULT 'friends'");
  ensureColumn(db, "reports", "status", "TEXT NOT NULL DEFAULT 'open'");
  ensureColumn(db, "reports", "handled_at", "INTEGER");
  ensureColumn(db, "reports", "handler_id", "TEXT");
  ensureColumn(db, "reports", "action", "TEXT");
  ensureColumn(db, "mini_game_records", "opponent_id", "TEXT");
  // 关系模式：老库的绑定 / 邀请码默认都是情侣模式；同一用户每种模式最多一条 active。
  // 老库没有 mode 列，所以旧的「每人一条」唯一索引必须先删掉，再按 (user, mode) 重建。
  ensureColumn(db, "couple_bindings", "mode", "TEXT NOT NULL DEFAULT 'couple'");
  ensureColumn(db, "invite_codes", "mode", "TEXT NOT NULL DEFAULT 'couple'");
  // 自建关系快照：绑定时从创建者的 relationship_modes 模板复制一份，双方读同一份；
  // 解绑后保留（归档历史仍可读），老库自动补列。
  ensureColumn(db, "couple_bindings", "custom_label", "TEXT");
  ensureColumn(db, "couple_bindings", "custom_icon", "TEXT");
  ensureColumn(db, "couple_bindings", "custom_color", "TEXT");
  // 关系承接：解除原因 + 承接来源快照（老库自动补列，历史 unbound 行 unbid_reason 为空
  // 按 other 展示；快照列不设 FK，档案删除后新关系仍能渲染「承接自…」）。
  ensureColumn(db, "couple_bindings", "unbind_reason", "TEXT");
  ensureColumn(db, "couple_bindings", "handover_from_id", "TEXT");
  ensureColumn(db, "couple_bindings", "handover_from_mode", "TEXT");
  ensureColumn(db, "couple_bindings", "handover_from_label", "TEXT");
  ensureColumn(db, "couple_bindings", "handover_reason", "TEXT");
  ensureColumn(db, "couple_bindings", "handover_from_since", "INTEGER");
  ensureColumn(db, "couple_bindings", "handover_from_days", "INTEGER");
  // 情侣新手 3 步任务：双方各一个情侣昵称 + 纪念日被用户确认 / 修改的时间。
  // 绑定默认纪念日仍照旧写入 anniversary，但 anniversary_set_at 保持 NULL（不算确认）。
  ensureColumn(db, "couple_settings", "nickname_low", "TEXT");
  ensureColumn(db, "couple_settings", "nickname_high", "TEXT");
  ensureColumn(db, "couple_settings", "anniversary_set_at", "INTEGER");
  db.exec("DROP INDEX IF EXISTS idx_couple_low_active; DROP INDEX IF EXISTS idx_couple_high_active;");
  db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_couple_low_mode_active
      ON couple_bindings(user_low, mode) WHERE status = 'active';
    CREATE UNIQUE INDEX IF NOT EXISTS idx_couple_high_mode_active
      ON couple_bindings(user_high, mode) WHERE status = 'active';
  `);
  seedIfEmpty(db);
  // AI 系统账号：所有库都补一行（不参与「会话数 = N」这类断言，bootstrap 不建会话）。
  seedAiUserIfMissing(db);
  seedAdminIfMissing(db);
  seedNearbyIfMissing(db);
  seedMusicCatalogIfNeeded(db);
  seedMomentsIfEmpty(db);
  seedAnnouncementsIfEmpty(db);
  seedMiniGamesIfEmpty(db);
  seedMiniGameSocialIfMissing(db);
  // 老数据兼容：升级前已经在付费游戏上有战绩的账号补一条 price=0 的解锁记录，
  // 不会出现「有战绩但进不去 / 被收费」的体验断层。放在所有种子之后执行。
  backfillCoinGameUnlocks(db);
  return db;
}

function mapMood(row: any, now = Date.now()): UserMood | null {
  const definition = findMood(row.mood);
  if (!definition) return null;
  const setAt = Number(row.mood_set_at ?? 0);
  const expiresAt = Number(row.mood_expires_at ?? 0);
  // 过期的心情不返回：持久化行可以留着，接口和界面统一当作“没有心情”。
  if (!Number.isFinite(expiresAt) || expiresAt <= now) return null;
  // 配文和心情同生命周期：过期后连配文一起消失，避免界面显示“没心情但还有一句话”。
  const note = sanitizeMoodNote(row.mood_note);
  return {
    ...moodBadge(definition),
    ...(note ? { note } : {}),
    setAt,
    expiresAt,
  };
}

function mapUser(row: any): User {
  const mood = mapMood(row);
  return {
    id: row.id,
    phone: row.phone,
    name: row.name,
    avatarColor: row.avatar_color,
    avatarUrl: row.avatar_url ?? undefined,
    bio: row.bio ?? "",
    // 只有按整行查（SELECT *）的用户才带这个字段；空字符串表示没设置自定义后缀。
    pokeSuffix: String(row.poke_suffix ?? ""),
    hasPassword: Boolean(row.password_hash),
    // 老库由 ensureColumn 补列且默认 1，所以老账号 / 系统账号都会是 true。
    onboardingSeen: Boolean(row.onboarding_seen),
    isAdmin: Boolean(row.is_admin),
    // 只有 AI 系统账号带这个字段；普通用户的返回结构和以前保持一致。
    ...(Number(row.is_ai) === 1 ? { isAi: true } : {}),
    ...(mood ? { mood } : {}),
  };
}

/**
 * 给「别人」看的 User：去掉手机号、是否已设密码、是否管理员这些只属于本人的字段。
 *
 * 只有这些场景保留完整 User：本人接口（/api/me、登录/注册/改资料）、
 * 管理员自己的后台接口（有脱敏规则）、以及用户主动输入手机号的按号搜索。
 * 会话 peer、群成员、朋友圈作者/点赞人/评论者、关系对象都走这个序列化，
 * 否则「附近的人」之类刻意脱敏的入口会被别的接口绕过去（SEC-01）。
 *
 * isAi 会随展开保留：前端要靠会话 peer.isAi 把 AI 会话渲染成侧栏特殊行。
 */
export function toPublicUser(user: User): User {
  // pokeSuffix 只给本人设置页回显用；别人看到的是拍一拍消息里的快照，不在用户资料里泄露。
  const { pokeSuffix: _pokeSuffix, ...rest } = user;
  return { ...rest, phone: "", hasPassword: false, isAdmin: false };
}

function mapPublicUser(row: any): User {
  return toPublicUser(mapUser(row));
}

// ---------- 好友备注 ----------

/**
 * 读「我」给所有好友设置的备注。会话列表、群成员、朋友圈共用一份，
 * 避免每展示一个人就查一次库。
 */
function listRemarks(db: DB, ownerId: string): Map<string, string> {
  const rows = db
    .prepare("SELECT target_id, remark FROM user_remarks WHERE owner_id = ?")
    .all(ownerId) as any[];
  return new Map(
    rows.map((row) => [String(row.target_id), String(row.remark)]),
  );
}

function getRemark(db: DB, ownerId: string, targetId: string): string | null {
  if (ownerId === targetId) return null;
  const row = db
    .prepare(
      "SELECT remark FROM user_remarks WHERE owner_id = ? AND target_id = ?",
    )
    .get(ownerId, targetId) as any;
  const remark = row?.remark ? String(row.remark) : "";
  return remark || null;
}

/**
 * 把备注套到展示名上：有备注时 name 直接用备注名，nickname 保留对方自己的昵称。
 * 只改变返回给设置者的数据，不会改 users.name，也不会影响对方和其他人。
 */
function withRemark(user: User, remark: string | null | undefined): User {
  if (!remark) return user;
  return { ...user, name: remark, remark, nickname: user.name };
}

function applyRemarks(user: User, remarks: Map<string, string>): User {
  if (!remarks.size) return user;
  return withRemark(user, remarks.get(user.id));
}

function mapMessage(row: any): Message {
  const recalledAt =
    row.recalled_at == null ? undefined : Number(row.recalled_at);
  const editedAt = row.edited_at == null ? undefined : Number(row.edited_at);
  const editCount = Number(row.edit_count ?? 0);
  const replyTo = parseReplySnapshot(row.reply_snapshot);
  return {
    id: row.id,
    conversationId: row.conversation_id,
    seq: Number(row.seq),
    senderId: row.sender_id,
    type: row.type,
    // 撤回后原内容不再下发；持久化行里也已在撤回时清空。
    content: recalledAt ? "" : row.content,
    createdAt: Number(row.created_at),
    clientMsgId: row.client_msg_id ?? undefined,
    ...(recalledAt ? { recalledAt } : {}),
    ...(replyTo ? { replyTo } : {}),
    ...(editedAt ? { editedAt } : {}),
    ...(editCount > 0 ? { editCount } : {}),
  };
}

/** 引用快照是发送那一刻写进 messages.reply_snapshot 的 JSON。 */
function parseReplySnapshot(raw: unknown): MessageReplyRef | null {
  if (typeof raw !== "string" || !raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<MessageReplyRef>;
    if (!parsed?.messageId) return null;
    return {
      messageId: String(parsed.messageId),
      senderId: String(parsed.senderId ?? ""),
      type: (parsed.type ?? "text") as MessageType,
      preview: String(parsed.preview ?? ""),
    };
  } catch {
    return null;
  }
}

function randomCode(): string {
  // 邀请码是「持有即可绑定关系 / 入群」的 bearer token，不能用可预测的 Math.random。
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "";
  for (let i = 0; i < 6; i += 1) {
    code += alphabet[randomInt(alphabet.length)];
  }
  return code;
}

/** 承接码：和邀请码同一套 6 位大写字母表（§ shared/relationshipHandover.ts）。 */
function randomHandoverCode(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "";
  for (let i = 0; i < HANDOVER_CODE_LENGTH; i += 1) {
    code += alphabet[randomInt(alphabet.length)];
  }
  return code;
}

function directKey(a: string, b: string): string {
  return [a, b].sort().join(":");
}

function daysSince(timestamp: number | null | undefined): number {
  if (!timestamp) return 0;
  return Math.max(1, Math.floor((Date.now() - timestamp) / DAY) + 1);
}

export function getUserById(db: DB, id: string): User | null {
  const row = db.prepare("SELECT * FROM users WHERE id = ?").get(id) as any;
  return row ? mapUser(row) : null;
}

export function getUserByPhone(db: DB, phone: string): User | null {
  const row = db.prepare("SELECT * FROM users WHERE phone = ?").get(phone) as any;
  return row ? mapUser(row) : null;
}

/** 当前心情；没有设置或已经过期时返回 null。 */
export function getUserMood(db: DB, userId: string): UserMood | null {
  const row = db
    .prepare(
      "SELECT mood, mood_note, mood_set_at, mood_expires_at FROM users WHERE id = ?",
    )
    .get(userId) as any;
  return row ? mapMood(row) : null;
}

/**
 * 设置或更换心情（心情 2.0）。
 *
 * 同一时间只保留一个心情：已经有心情时再次设置就是“重新设置”，
 * 新的 12 小时从这次操作开始计算，不会和旧心情并存。
 * 每次设置都追加一条 mood_history，供心情日历 / 连续记录使用；
 * 配文跟着心情一起保存，长度按 Unicode 字符数校验（口径在 shared/moods.ts）。
 * 内容审核不放在这里：接口层用 moderateText 审完再落库。
 */
export function setUserMood(
  db: DB,
  userId: string,
  moodKey: unknown,
  note = "",
  now = Date.now(),
): UserMood {
  const definition = findMood(moodKey);
  if (!definition) throw new AppError(400, "请选择一种心情");
  const cleanNote = sanitizeMoodNote(note);
  if (countMoodChars(cleanNote) > MOOD_NOTE_MAX) {
    throw new AppError(400, `心情配文最多 ${MOOD_NOTE_MAX} 个字`);
  }
  const user = getUserById(db, userId);
  if (!user) throw new AppError(401, "用户不存在");
  const expiresAt = now + MOOD_DURATION_MS;
  db.prepare(
    `UPDATE users
     SET mood = ?, mood_note = ?, mood_set_at = ?, mood_expires_at = ?
     WHERE id = ?`,
  ).run(definition.key, cleanNote || null, now, expiresAt, userId);
  db.prepare(
    `INSERT INTO mood_history (id, user_id, mood, note, set_at)
     VALUES (?, ?, ?, ?, ?)`,
  ).run(randomUUID(), userId, definition.key, cleanNote || null, now);
  return {
    ...moodBadge(definition),
    ...(cleanNote ? { note: cleanNote } : {}),
    setAt: now,
    expiresAt,
  };
}

/** 主动取消心情：清空当前心情和配文，好友刷新后立刻看不到；历史保留。 */
export function clearUserMood(db: DB, userId: string): void {
  db.prepare(
    `UPDATE users
     SET mood = NULL, mood_note = NULL, mood_set_at = NULL, mood_expires_at = NULL
     WHERE id = ?`,
  ).run(userId);
}

// ---------- 心情历史 ----------

/** 服务器本地日历日（YYYY-MM-DD）；心情日历按本地时区切天。 */
function moodDayKey(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/** 今天（或前后 offset 天）的本地零点。 */
function moodDayStart(date: Date, offset = 0): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + offset);
}

type MoodHistoryEntry = {
  definition: MoodDefinition;
  note: string;
  setAt: number;
};

/**
 * 心情历史 + 汇总统计（心情日历）。
 *
 * - days：最近 days 个本地自然日，从早到晚，最后一天是今天，长度恰好等于窗口天数；
 *   每天取当天最后一次设置的心情，未知 key 当没记录；
 * - streak：全量历史里连续有记录的天数。今天还没记录时从昨天往前算，
 *   这样早上打开不会立刻归零；今天和昨天都没有就是 0；
 * - topMood：窗口内按“每天最后一次心情”统计出现天数最多的心情，
 *   并列时取最近出现的那一个。
 */
export function getUserMoodHistory(
  db: DB,
  userId: string,
  days = MOOD_HISTORY_DAYS,
  now = Date.now(),
): MoodHistory {
  const requested = Number(days);
  const windowDays = Number.isFinite(requested)
    ? Math.min(MOOD_HISTORY_MAX_DAYS, Math.max(1, Math.trunc(requested)))
    : MOOD_HISTORY_DAYS;
  const today = new Date(now);
  const windowDaysList: MoodHistoryDay[] = [];
  const windowDayKeys: string[] = [];
  for (let offset = windowDays - 1; offset >= 0; offset -= 1) {
    const day = moodDayStart(today, -offset);
    const key = moodDayKey(day);
    windowDayKeys.push(key);
    // 先占位，下面按记录填充，保证 days 长度恰好是窗口天数。
    windowDaysList.push({ day: key, mood: null, note: null, setAt: null });
  }
  const indexByDay = new Map(windowDayKeys.map((key, index) => [key, index]));
  const entries: Array<MoodHistoryEntry | null> = new Array(windowDays).fill(
    null,
  );

  // 全量读一次：窗口内按天取最后一次；连续记录要跨窗口，所以不能只查窗口内。
  const rows = db
    .prepare(
      `SELECT mood, note, set_at
       FROM mood_history
       WHERE user_id = ?
       ORDER BY set_at ASC, rowid ASC`,
    )
    .all(userId) as any[];
  const recordedDayKeys = new Set<string>();
  for (const row of rows) {
    const definition = findMood(row.mood);
    if (!definition) continue;
    const setAt = Number(row.set_at);
    if (!Number.isFinite(setAt)) continue;
    const dayKey = moodDayKey(new Date(setAt));
    recordedDayKeys.add(dayKey);
    const index = indexByDay.get(dayKey);
    if (index === undefined) continue;
    const previous = entries[index];
    // 同一天多次设置只显示最后一次。
    if (previous && previous.setAt > setAt) continue;
    entries[index] = {
      definition,
      note: sanitizeMoodNote(row.note),
      setAt,
    };
  }

  let recordedDays = 0;
  for (let index = 0; index < windowDays; index += 1) {
    const entry = entries[index];
    if (!entry) continue;
    recordedDays += 1;
    windowDaysList[index] = {
      day: windowDayKeys[index],
      mood: moodBadge(entry.definition),
      note: entry.note || null,
      setAt: entry.setAt,
    };
  }

  // 连续记录：今天没记录就从昨天开始数；今天和昨天都没有就是 0。
  let streak = 0;
  let cursor = moodDayStart(today, 0);
  if (!recordedDayKeys.has(moodDayKey(cursor))) cursor = moodDayStart(today, -1);
  while (recordedDayKeys.has(moodDayKey(cursor))) {
    streak += 1;
    cursor = moodDayStart(cursor, -1);
  }

  // 最常出现心情：窗口内每天最后一次心情里出现天数最多的一个，并列取最近出现的。
  const counts = new Map<
    string,
    { entry: MoodHistoryEntry; count: number; latest: number }
  >();
  for (const entry of entries) {
    if (!entry) continue;
    const current = counts.get(entry.definition.key);
    if (current) {
      current.count += 1;
      current.latest = Math.max(current.latest, entry.setAt);
    } else {
      counts.set(entry.definition.key, {
        entry,
        count: 1,
        latest: entry.setAt,
      });
    }
  }
  let top: { entry: MoodHistoryEntry; count: number; latest: number } | null =
    null;
  for (const candidate of counts.values()) {
    if (
      !top ||
      candidate.count > top.count ||
      (candidate.count === top.count && candidate.latest > top.latest)
    ) {
      top = candidate;
    }
  }

  return {
    days: windowDaysList,
    stats: {
      windowDays,
      recordedDays,
      streak,
      topMood: top ? { ...moodBadge(top.entry.definition), count: top.count } : null,
    },
  };
}

// ---------- 附近的人 ----------

function mapNearbySettings(row: any): NearbySettings {
  const lat = row?.nearby_lat == null ? null : Number(row.nearby_lat);
  const lng = row?.nearby_lng == null ? null : Number(row.nearby_lng);
  const hasLocation = Number.isFinite(lat) && Number.isFinite(lng);
  return {
    // 没有坐标的“可见”是无效状态，接口统一按不可见处理。
    visible: Boolean(row?.nearby_visible) && hasLocation,
    ...(hasLocation ? { lat: lat as number, lng: lng as number } : {}),
    ...(row?.nearby_label ? { label: String(row.nearby_label) } : {}),
    ...(row?.nearby_updated_at
      ? { updatedAt: Number(row.nearby_updated_at) }
      : {}),
  };
}

export function getNearbySettings(db: DB, userId: string): NearbySettings {
  const row = db
    .prepare(
      `SELECT nearby_visible, nearby_lat, nearby_lng, nearby_label,
              nearby_updated_at
       FROM users WHERE id = ?`,
    )
    .get(userId) as any;
  if (!row) throw new AppError(401, "用户不存在");
  return mapNearbySettings(row);
}

/**
 * 更新自己的附近设置。坐标和可见开关可以分开传：
 * 先选地点（此时还不出现在列表里），再决定要不要公开。
 */
export function updateNearbySettings(
  db: DB,
  userId: string,
  input: {
    visible?: unknown;
    lat?: unknown;
    lng?: unknown;
    label?: unknown;
  },
): NearbySettings {
  const row = db.prepare("SELECT * FROM users WHERE id = ?").get(userId) as any;
  if (!row) throw new AppError(401, "用户不存在");

  let lat: number | null =
    row.nearby_lat == null ? null : Number(row.nearby_lat);
  let lng: number | null =
    row.nearby_lng == null ? null : Number(row.nearby_lng);
  let label: string = row.nearby_label ? String(row.nearby_label) : "";
  let updatedAt: number | null =
    row.nearby_updated_at == null ? null : Number(row.nearby_updated_at);
  let visible = Boolean(row.nearby_visible);

  const hasLat = input.lat !== undefined;
  const hasLng = input.lng !== undefined;
  if (hasLat || hasLng) {
    if (!isValidLatLng(input.lat, input.lng)) {
      throw new AppError(400, "位置坐标不正确");
    }
    // 存到约 11 米精度即可：够算距离，又不至于把楼栋写进库里。
    lat = roundCoordinate(Number(input.lat));
    lng = roundCoordinate(Number(input.lng));
    const nextLabel =
      typeof input.label === "string"
        ? input.label.replace(/\s+/g, " ").trim().slice(0, NEARBY_LABEL_MAX)
        : "";
    label = nextLabel || "当前位置";
    updatedAt = Date.now();
  } else if (input.label !== undefined && typeof input.label === "string") {
    label =
      input.label.replace(/\s+/g, " ").trim().slice(0, NEARBY_LABEL_MAX) ||
      label;
  }

  if (input.visible !== undefined) {
    if (typeof input.visible !== "boolean") {
      throw new AppError(400, "可见状态不正确");
    }
    visible = input.visible;
  }

  if (visible && (lat === null || lng === null)) {
    throw new AppError(400, "请先选择一个位置，再出现在附近的人里");
  }

  db.prepare(
    `UPDATE users
     SET nearby_visible = ?, nearby_lat = ?, nearby_lng = ?,
         nearby_label = ?, nearby_updated_at = ?
     WHERE id = ?`,
  ).run(
    visible ? 1 : 0,
    lat,
    lng,
    label || null,
    updatedAt,
    userId,
  );

  return mapNearbySettings({
    nearby_visible: visible ? 1 : 0,
    nearby_lat: lat,
    nearby_lng: lng,
    nearby_label: label || null,
    nearby_updated_at: updatedAt,
  });
}

/**
 * 附近的人列表。
 *
 * - 只查明确公开、并且有坐标的账号；
 * - 排除自己、管理员，以及任一方向拉黑的人；
 * - 距离在服务端圆整，客户端永远拿不到别人的经纬度；
 * - 单聊里已经有会话的人标记为 isFriend，按钮显示「发消息」。
 */
export function listNearbyPeople(
  db: DB,
  viewerId: string,
  center: LatLng,
  radiusMeters: number,
  isOnline: (userId: string) => boolean = () => false,
): NearbyPerson[] {
  const blockedRows = db
    .prepare(
      `SELECT CASE WHEN user_id = ? THEN blocked_id ELSE user_id END AS id
       FROM blocks WHERE user_id = ? OR blocked_id = ?`,
    )
    .all(viewerId, viewerId, viewerId) as any[];
  const blocked = new Set(blockedRows.map((item) => String(item.id)));

  const friendRows = db
    .prepare(
      `SELECT DISTINCT cm2.user_id AS id
       FROM conversations c
       JOIN conversation_members cm1
         ON cm1.conversation_id = c.id AND cm1.user_id = ?
       JOIN conversation_members cm2
         ON cm2.conversation_id = c.id AND cm2.user_id <> ?
       WHERE c.kind = 'direct'`,
    )
    .all(viewerId, viewerId) as any[];
  const friends = new Set(friendRows.map((item) => String(item.id)));

  const rows = db
    .prepare(
      `SELECT * FROM users
       WHERE id <> ? AND is_admin = 0 AND is_ai = 0 AND nearby_visible = 1
         AND nearby_lat IS NOT NULL AND nearby_lng IS NOT NULL`,
    )
    .all(viewerId) as any[];

  const people: NearbyPerson[] = [];
  for (const row of rows) {
    if (blocked.has(row.id)) continue;
    const lat = Number(row.nearby_lat);
    const lng = Number(row.nearby_lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    const distance = haversineMeters(center, { lat, lng });
    if (!Number.isFinite(distance) || distance > radiusMeters) continue;
    // 心情只给好友看（和 MOOD_SPEC 一致）：附近的人大多是陌生人，
    // 不能因为一次定位就把「疲惫 / 想哭」这类状态泄露出去。
    const mood = friends.has(row.id) ? mapMood(row) : null;
    people.push({
      id: row.id,
      name: row.name,
      avatarColor: row.avatar_color,
      ...(row.avatar_url ? { avatarUrl: row.avatar_url } : {}),
      bio: row.bio ?? "",
      ...(mood ? { mood } : {}),
      distanceMeters: roundDistanceMeters(distance),
      isFriend: friends.has(row.id),
      online: isOnline(row.id),
      sharedAt: Number(row.nearby_updated_at ?? 0),
      // 种子账号（u_nearby_*）是演示数据，不会回消息；标出来避免被当成真人。
      ...(/^u_nearby_/.test(String(row.id)) ? { demo: true } : {}),
    });
  }

  people.sort(
    (a, b) =>
      a.distanceMeters - b.distanceMeters || b.sharedAt - a.sharedAt,
  );
  return people.slice(0, NEARBY_MAX_RESULTS);
}

/**
 * 给附近的人打招呼：有会话就直接打开，没有会话才写入一条招呼语。
 * 返回 greeted=false 表示“已有聊天记录，这次没有重复发送”。
 */
export function greetNearbyPerson(
  db: DB,
  viewerId: string,
  targetId: string,
): {
  conversationId: string;
  greeted: boolean;
  message: Message | null;
} {
  if (viewerId === targetId) {
    throw new AppError(400, "不能和自己打招呼");
  }
  const target = getUserById(db, targetId);
  if (!target) throw new AppError(404, "这个人已经不在附近了");
  const row = db
    .prepare(
      `SELECT nearby_visible, nearby_lat, nearby_lng
       FROM users WHERE id = ?`,
    )
    .get(targetId) as any;
  const isVisible =
    Boolean(row?.nearby_visible) &&
    row?.nearby_lat != null &&
    row?.nearby_lng != null;
  if (!isVisible || target.isAdmin || target.isAi) {
    throw new AppError(404, "这个人已经不在附近了");
  }
  if (isBlockedBetween(db, viewerId, targetId)) {
    throw new AppError(403, "你们之间暂时无法打招呼");
  }

  const key = directKey(viewerId, targetId);
  const existing = db
    .prepare("SELECT id FROM conversations WHERE direct_key = ?")
    .get(key) as any;
  const conversationId =
    existing?.id ?? getOrCreateDirectConversation(db, viewerId, targetId);

  const count = db
    .prepare("SELECT COUNT(*) AS n FROM messages WHERE conversation_id = ?")
    .get(conversationId) as any;
  if (Number(count.n) > 0) {
    return { conversationId, greeted: false, message: null };
  }

  const message = createMessage(
    db,
    conversationId,
    viewerId,
    NEARBY_GREETING,
    `nearby-${randomUUID()}`,
  );
  return { conversationId, greeted: true, message };
}

export function createUser(
  db: DB,
  phone: string,
  name?: string,
  passwordHash?: string | null,
): User {
  const existing = getUserByPhone(db, phone);
  if (existing) return existing;
  const id = `u_${randomUUID()}`;
  const display =
    name?.trim() ||
    `新朋友 ${phone.slice(-4)}`;
  const color = AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)];
  db.prepare(
    "INSERT INTO users (id, phone, name, avatar_color, bio, password_hash, password_updated_at, onboarding_seen, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)",
  ).run(
    id,
    phone,
    display,
    color,
    "",
    passwordHash ?? null,
    passwordHash ? Date.now() : null,
    Date.now(),
  );
  return getUserById(db, id)!;
}

/** 只给登录校验用，绝不把哈希放进 API 响应。 */
export function getPasswordHash(db: DB, userId: string): string | null {
  const row = db
    .prepare("SELECT password_hash FROM users WHERE id = ?")
    .get(userId) as any;
  return row?.password_hash ?? null;
}

export function setUserPassword(db: DB, userId: string, hash: string): void {
  db.prepare(
    "UPDATE users SET password_hash = ?, password_updated_at = ? WHERE id = ?",
  ).run(hash, Date.now(), userId);
}

/**
 * 会话版本号：管理员重置密码时 +1，旧 token（version 不匹配）立即失效。
 * 老 token 没有这个字段时按 0 处理，数据库默认也是 0，所以升级不会踢人。
 */
export function getUserSessionEpoch(db: DB, userId: string): number {
  const row = db
    .prepare("SELECT session_epoch FROM users WHERE id = ?")
    .get(userId) as any;
  return Number(row?.session_epoch ?? 0);
}

/* ══════════════════ 登录设备（多设备会话） ══════════════════ */

export type UserSessionRecord = {
  id: string;
  userId: string;
  label: string;
  userAgent: string;
  ip: string;
  createdAt: number;
  lastSeenAt: number;
  revokedAt: number | null;
};

function mapUserSession(row: any): UserSessionRecord {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    label: String(row.label ?? ""),
    userAgent: String(row.user_agent ?? ""),
    ip: String(row.ip ?? ""),
    createdAt: Number(row.created_at),
    lastSeenAt: Number(row.last_seen_at),
    revokedAt: row.revoked_at == null ? null : Number(row.revoked_at),
  };
}

/** 新建设备会话，返回这次登录的 sid（会写进 token）。 */
export function createUserSession(
  db: DB,
  input: {
    userId: string;
    label?: string;
    userAgent?: string;
    ip?: string;
    now?: number;
  },
): UserSessionRecord {
  const now = input.now ?? Date.now();
  const record: UserSessionRecord = {
    id: `sess_${randomUUID()}`,
    userId: input.userId,
    label: (input.label ?? "").slice(0, 60),
    userAgent: (input.userAgent ?? "").slice(0, 300),
    ip: (input.ip ?? "").slice(0, 64),
    createdAt: now,
    lastSeenAt: now,
    revokedAt: null,
  };
  db.prepare(
    `INSERT INTO user_sessions (id, user_id, label, user_agent, ip, created_at, last_seen_at, revoked_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, NULL)`,
  ).run(
    record.id,
    record.userId,
    record.label,
    record.userAgent,
    record.ip,
    record.createdAt,
    record.lastSeenAt,
  );
  return record;
}

export function getUserSession(db: DB, sessionId: string): UserSessionRecord | null {
  const row = db
    .prepare("SELECT * FROM user_sessions WHERE id = ?")
    .get(sessionId) as any;
  return row ? mapUserSession(row) : null;
}

/** 会话是否还能用：存在、属于这个用户、没被下线。 */
export function isUserSessionActive(
  db: DB,
  sessionId: string,
  userId: string,
): boolean {
  const row = db
    .prepare(
      "SELECT 1 AS ok FROM user_sessions WHERE id = ? AND user_id = ? AND revoked_at IS NULL",
    )
    .get(sessionId, userId) as any;
  return Boolean(row?.ok);
}

/**
 * 同一台设备的多条登录合成一组。
 *
 * 为什么需要：同一个人在同一台 Mac 上开两个标签页、或清过缓存又登录，
 * 会产生多条「Mac · Chrome」——UA 和 IP 一模一样，用户根本分不清哪条是哪条。
 * 列表里按「设备」展示、下线时把这一组一起下线，才符合直觉。
 *
 * 判据只看「标签 + IP」：换网络会分成两组，但那本来就可能是两次不同的登录，
 * 让用户自己判断更安全（不替用户合并可能来自别处的会话）。
 */
export type UserSessionGroup = {
  /** 组里最新那条的 id，前端拿它来下线整组。 */
  id: string;
  label: string;
  ip: string;
  createdAt: number;
  lastSeenAt: number;
  /** 组里有几条实际会话（多半是 1；同机多标签时会 > 1）。 */
  sessions: number;
  /** 这一组里是否有当前设备。 */
  current: boolean;
};

export function listUserSessionGroups(
  db: DB,
  userId: string,
  currentSessionId = "",
): UserSessionGroup[] {
  const groups = new Map<string, UserSessionGroup>();
  for (const record of listUserSessions(db, userId)) {
    if (record.revokedAt != null) continue;
    const key = `${record.label}|${record.ip}`;
    const existing = groups.get(key);
    if (!existing) {
      groups.set(key, {
        id: record.id,
        label: record.label,
        ip: record.ip,
        createdAt: record.createdAt,
        lastSeenAt: record.lastSeenAt,
        sessions: 1,
        current: record.id === currentSessionId,
      });
      continue;
    }
    existing.sessions += 1;
    existing.current = existing.current || record.id === currentSessionId;
    // 组内取「最早创建 + 最近活跃」：界面上显示成一台一直存在的设备。
    existing.createdAt = Math.min(existing.createdAt, record.createdAt);
    existing.lastSeenAt = Math.max(existing.lastSeenAt, record.lastSeenAt);
    if (record.id === currentSessionId) existing.id = record.id;
  }
  return [...groups.values()].sort((a, b) => b.lastSeenAt - a.lastSeenAt);
}

/**
 * 下线「这台设备」：把同组（同标签 + 同 IP）的活跃会话一起下线。
 * 只关一条的话，同一台机器上的另一个标签页还能继续收消息，用户会以为没生效。
 */
export function revokeUserSessionGroup(
  db: DB,
  sampleSessionId: string,
  userId: string,
  /** 发起这次操作的设备会话 id：用来判断「是不是把自己也下线了」。 */
  currentSessionId = "",
  now = Date.now(),
): { revoked: number; current: boolean } {
  const sample = getUserSession(db, sampleSessionId);
  if (!sample || sample.userId !== userId) return { revoked: 0, current: false };
  const rows = db
    .prepare(
      `SELECT id FROM user_sessions
       WHERE user_id = ? AND revoked_at IS NULL AND label = ? AND ip = ?`,
    )
    .all(userId, sample.label, sample.ip) as any[];
  const ids = rows.map((row) => String(row.id));
  const result = db
    .prepare(
      `UPDATE user_sessions SET revoked_at = ?
       WHERE user_id = ? AND revoked_at IS NULL AND label = ? AND ip = ?`,
    )
    .run(now, userId, sample.label, sample.ip);
  return {
    revoked: Number(result.changes ?? 0),
    // 只有「当前设备也在这一组里」才算把自己下线了。
    current: Boolean(currentSessionId) && ids.includes(currentSessionId),
  };
}

/** 我的设备列表：被下线的也返回（前端可以只在展开时显示），按最近活跃排序。 */
export function listUserSessions(db: DB, userId: string): UserSessionRecord[] {
  const rows = db
    .prepare(
      "SELECT * FROM user_sessions WHERE user_id = ? ORDER BY revoked_at IS NOT NULL, last_seen_at DESC",
    )
    .all(userId) as any[];
  return rows.map(mapUserSession);
}

/**
 * 记录「这台设备还活着」。每个请求都写一次 SQLite 太浪费，所以由调用方节流
 * （见 http.ts 的 TOUCH_INTERVAL_MS）；这里只负责写。
 */
export function touchUserSession(
  db: DB,
  sessionId: string,
  now = Date.now(),
): void {
  db.prepare("UPDATE user_sessions SET last_seen_at = ? WHERE id = ?").run(
    now,
    sessionId,
  );
}

/** 下线一台设备；只能下线自己的。返回是否真的改动了。 */
export function revokeUserSession(
  db: DB,
  sessionId: string,
  userId: string,
  now = Date.now(),
): boolean {
  const result = db
    .prepare(
      "UPDATE user_sessions SET revoked_at = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL",
    )
    .run(now, sessionId, userId);
  return Number(result.changes ?? 0) > 0;
}

/** 一键下线其它设备，保留当前这台；返回下线了几台。 */
export function revokeOtherUserSessions(
  db: DB,
  userId: string,
  keepSessionId: string,
  now = Date.now(),
): number {
  const result = db
    .prepare(
      "UPDATE user_sessions SET revoked_at = ? WHERE user_id = ? AND id <> ? AND revoked_at IS NULL",
    )
    .run(now, userId, keepSessionId);
  return Number(result.changes ?? 0);
}

/**
 * 一键下线「其它设备」：保留当前这台所在的整组（同机多标签页都留着），
 * 其它的全下线。返回下线了几条。
 */
export function revokeOtherSessionGroups(
  db: DB,
  userId: string,
  currentSessionId: string,
  now = Date.now(),
): number {
  const current = getUserSession(db, currentSessionId);
  if (!current) return 0;
  const result = db
    .prepare(
      `UPDATE user_sessions SET revoked_at = ?
       WHERE user_id = ? AND revoked_at IS NULL
         AND NOT (label = ? AND ip = ?)`,
    )
    .run(now, userId, current.label, current.ip);
  return Number(result.changes ?? 0);
}

/** 清理太老的已下线记录，避免表无限增长（默认保留 90 天）。 */
export function pruneRevokedUserSessions(
  db: DB,
  before = Date.now() - 90 * 24 * 60 * 60 * 1000,
): number {
  const result = db
    .prepare(
      "DELETE FROM user_sessions WHERE revoked_at IS NOT NULL AND revoked_at < ?",
    )
    .run(before);
  return Number(result.changes ?? 0);
}


export type UserDisableState = {
  disabled: boolean;
  /** 解除时间；null 表示永久封禁。 */
  until: number | null;
  reason: string;
};

/**
 * 账号是否被管理员封禁；登录、HTTP 和 WebSocket 鉴权都会检查。
 * 临时封禁到期后按时间懒解除（和禁言一致，不写库）：到期后就能正常登录。
 */
export function getUserDisabled(
  db: DB,
  userId: string,
): UserDisableState {
  const row = db
    .prepare(
      "SELECT disabled_at, disabled_until, disabled_reason FROM users WHERE id = ?",
    )
    .get(userId) as any;
  if (!row?.disabled_at) return { disabled: false, until: null, reason: "" };
  const until = row.disabled_until == null ? null : Number(row.disabled_until);
  if (until !== null && until <= Date.now()) {
    return { disabled: false, until: null, reason: "" };
  }
  return {
    disabled: true,
    until,
    reason: String(row.disabled_reason ?? ""),
  };
}

/** 封禁 / 改期：until 为 null 表示永久。 */
export function setUserDisabled(
  db: DB,
  userId: string,
  disabled: boolean,
  reason = "",
  until: number | null = null,
): void {
  db.prepare(
    "UPDATE users SET disabled_at = ?, disabled_until = ?, disabled_reason = ? WHERE id = ?",
  ).run(
    disabled ? Date.now() : null,
    disabled ? until : null,
    disabled ? reason.trim().slice(0, 80) : null,
    userId,
  );
}

/** 账号身份覆盖：null = 恢复自动识别，true = 测试员，false = 真人。 */
export function setUserTesterOverride(
  db: DB,
  userId: string,
  override: boolean | null,
): void {
  db.prepare("UPDATE users SET tester_override = ? WHERE id = ?").run(
    override === null ? null : override ? 1 : 0,
    userId,
  );
}

export type UserMuteState = {
  muted: boolean;
  /** 解除时间；null 表示永久（直到管理员手动解除）。 */
  until: number | null;
  reason: string;
};

/**
 * 是否被管理员禁言。到期按时间懒解除（不写库），
 * 和封禁不同：禁言只拦「发消息」，登录、看历史、收消息都不受影响。
 */
export function getUserMute(db: DB, userId: string): UserMuteState {
  const row = db
    .prepare("SELECT muted_at, muted_until, muted_reason FROM users WHERE id = ?")
    .get(userId) as any;
  if (!row?.muted_at) return { muted: false, until: null, reason: "" };
  const until = row.muted_until == null ? null : Number(row.muted_until);
  if (until !== null && until <= Date.now()) {
    return { muted: false, until: null, reason: "" };
  }
  return { muted: true, until, reason: String(row.muted_reason ?? "") };
}

/** 禁言 / 改期：mutedUntil 为 null 表示永久。 */
export function setUserMuted(
  db: DB,
  userId: string,
  mutedUntil: number | null,
  reason = "",
): void {
  db.prepare(
    "UPDATE users SET muted_at = ?, muted_until = ?, muted_reason = ? WHERE id = ?",
  ).run(Date.now(), mutedUntil, reason.trim().slice(0, 80), userId);
}

export function clearUserMute(db: DB, userId: string): void {
  db.prepare(
    "UPDATE users SET muted_at = NULL, muted_until = NULL, muted_reason = NULL WHERE id = ?",
  ).run(userId);
}

/**
 * 被禁言时发消息返回 403，文案里带上解除时间和原因。
 * 导出给 `sendPoke` 复用：拍一拍也是落库的消息，禁言口径必须和发消息完全一致。
 */
export function muteError(state: UserMuteState): AppError {
  const deadline = state.until
    ? `，${new Date(state.until).toLocaleString("zh-CN", { hour12: false })} 自动解除`
    : "（永久，需管理员解除）";
  const reason = state.reason ? `；原因：${state.reason}` : "";
  return new AppError(403, `你已被管理员禁言${deadline}${reason}`);
}

export function bumpUserSessionEpoch(db: DB, userId: string): number {
  db.prepare(
    "UPDATE users SET session_epoch = COALESCE(session_epoch, 0) + 1 WHERE id = ?",
  ).run(userId);
  return getUserSessionEpoch(db, userId);
}

export function updateUserProfile(
  db: DB,
  userId: string,
  name: string,
  bio: string,
): User {
  const cleanName = name.trim();
  const cleanBio = bio.trim();
  if (!cleanName) throw new AppError(400, "昵称不能为空");
  if (cleanName.length > 20) throw new AppError(400, "昵称不能超过 20 个字");
  if (cleanBio.length > 60) throw new AppError(400, "签名不能超过 60 个字");
  const user = getUserById(db, userId);
  if (!user) throw new AppError(401, "用户不存在");
  db.prepare("UPDATE users SET name = ?, bio = ? WHERE id = ?").run(
    cleanName,
    cleanBio,
    userId,
  );
  return { ...user, name: cleanName, bio: cleanBio };
}

/**
 * 保存「拍一拍」自定义后缀（微信式「朋友拍了拍我的____」）。
 *
 * - null / undefined / 空字符串 = 恢复默认（拍我时还是「拍了拍你」）；
 * - 换行 / 控制字符 / 连续空白在 sanitizePokeSuffix 里统一清洗，前缀「的」自动去掉；
 * - 最终长度按 Unicode 码点限制在 POKE_SUFFIX_MAX，超了 400（设置页输入框也会提前拦住）。
 */
export function setUserPokeSuffix(
  db: DB,
  userId: string,
  raw: unknown,
): User {
  const suffix = sanitizePokeSuffix(raw);
  if (pokeSuffixLength(suffix) > POKE_SUFFIX_MAX) {
    throw new AppError(400, `拍一拍内容最多 ${POKE_SUFFIX_MAX} 个字`);
  }
  const user = getUserById(db, userId);
  if (!user) throw new AppError(401, "用户不存在");
  db.prepare("UPDATE users SET poke_suffix = ? WHERE id = ?").run(suffix, userId);
  return { ...user, pokeSuffix: suffix };
}

/**
 * 读某个用户的自定义「拍一拍」后缀（拍一拍写消息时取快照用）。
 * 用户不存在 / 没设置都返回空字符串；与「别人看不到用户资料里的后缀」的序列化互不影响。
 */
export function getUserPokeSuffix(db: DB, userId: string): string {
  const row = db
    .prepare("SELECT poke_suffix FROM users WHERE id = ?")
    .get(userId) as any;
  return String(row?.poke_suffix ?? "");
}

/**
 * 好友专属拍一拍文案（第四轮）：列出我给哪些好友单独设了文案（按更新时间倒序）。
 */
export function getUserPokeOverrides(db: DB, userId: string): PokeOverride[] {
  const rows = db
    .prepare(
      `SELECT peer_user_id, suffix FROM poke_overrides
       WHERE user_id = ? ORDER BY updated_at DESC, peer_user_id ASC`,
    )
    .all(userId) as Array<{ peer_user_id: string; suffix: string }>;
  return rows.map((row) => ({
    peerUserId: row.peer_user_id,
    suffix: String(row.suffix ?? ""),
  }));
}

/**
 * 保存 / 删除我对某位好友的专属拍一拍文案。
 * 清洗和长度校验与全局后缀同一口径；空字符串 = 删除这条专属文案（回到全局 / 默认）。
 * 返回我当前完整的专属列表（按更新时间倒序），供客户端直接回显。
 */
export function setUserPokeOverride(
  db: DB,
  userId: string,
  peerUserId: string,
  raw: unknown,
): PokeOverride[] {
  const suffix = sanitizePokeSuffix(raw);
  if (pokeSuffixLength(suffix) > POKE_SUFFIX_MAX) {
    throw new AppError(400, `拍一拍内容最多 ${POKE_SUFFIX_MAX} 个字`);
  }
  if (!suffix) {
    db.prepare(
      "DELETE FROM poke_overrides WHERE user_id = ? AND peer_user_id = ?",
    ).run(userId, peerUserId);
  } else {
    db.prepare(
      `INSERT INTO poke_overrides (user_id, peer_user_id, suffix, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(user_id, peer_user_id)
       DO UPDATE SET suffix = excluded.suffix, updated_at = excluded.updated_at`,
    ).run(userId, peerUserId, suffix, Date.now());
  }
  return getUserPokeOverrides(db, userId);
}

/**
 * 拍一拍写消息时取被拍者后缀的最终口径：好友专属 > 全局 > 默认（空）。
 * @param userId 被拍的人；@param fromUserId 拍的人。
 */
export function getPokeSuffixFor(
  db: DB,
  userId: string,
  fromUserId: string,
): string {
  const row = db
    .prepare(
      "SELECT suffix FROM poke_overrides WHERE user_id = ? AND peer_user_id = ?",
    )
    .get(userId, fromUserId) as { suffix: string } | undefined;
  if (row?.suffix) return String(row.suffix);
  return getUserPokeSuffix(db, userId);
}

export function setUserAvatar(
  db: DB,
  userId: string,
  avatarUrl: string,
  avatarPath: string,
): User {
  const user = getUserById(db, userId);
  if (!user) throw new AppError(401, "用户不存在");
  db.prepare(
    "UPDATE users SET avatar_url = ?, avatar_path = ? WHERE id = ?",
  ).run(avatarUrl, avatarPath, userId);
  return { ...user, avatarUrl };
}

export function getAvatarPath(db: DB, userId: string): string | null {
  const row = db
    .prepare("SELECT avatar_path FROM users WHERE id = ?")
    .get(userId) as any;
  return row?.avatar_path ?? null;
}

/**
 * 标记「注册后第一屏」已看过（幂等，只动本人这一行）。
 *
 * 注册时 createUser 写 0、老账号迁移默认 1；客户端在首屏完成后调用一次，
 * 换设备 / 重新登录都不会再弹。返回最新的完整本人 User（和 /api/me 一致）。
 */
export function markOnboardingSeen(db: DB, userId: string): User | null {
  db.prepare("UPDATE users SET onboarding_seen = 1 WHERE id = ?").run(userId);
  return getUserById(db, userId);
}

export function isMember(db: DB, conversationId: string, userId: string): boolean {
  const row = db
    .prepare(
      "SELECT 1 AS ok FROM conversation_members WHERE conversation_id = ? AND user_id = ?",
    )
    .get(conversationId, userId) as any;
  return Boolean(row?.ok);
}

export function getMemberIds(db: DB, conversationId: string): string[] {
  const rows = db
    .prepare("SELECT user_id FROM conversation_members WHERE conversation_id = ?")
    .all(conversationId) as any[];
  return rows.map((row) => row.user_id);
}

/**
 * 一个会话成员的「提醒设置」（只读）：免打扰 / 特别关心。
 * muted 已经按「限时免打扰是否到期」折算过，和历史会话列表的口径一致。
 */
export type ConversationMemberPushInfo = {
  userId: string;
  /** 当前是否处于免打扰（限时免打扰到期后自动算 false）。 */
  muted: boolean;
  /** 限时免打扰的结束时间；永久免打扰或没开时为空。 */
  mutedUntil: number | null;
  /** 特别关心：免打扰也照常提醒。 */
  priority: boolean;
  /** 收件人是 AI 账号：AI 不订阅推送，直接跳过。 */
  isAi: boolean;
  /** 这个成员是否拉黑了 senderId（单向拉黑：拉黑者不该再被这条消息打扰）。 */
  blockedSender: boolean;
};

function pushInfoFromRow(row: any, now: number): ConversationMemberPushInfo {
  const mutedUntil = row.muted_until == null ? null : Number(row.muted_until);
  const muted = Boolean(row.muted) && (mutedUntil === null || mutedUntil > now);
  return {
    userId: row.user_id,
    muted,
    mutedUntil: muted ? mutedUntil : null,
    priority: Boolean(row.priority),
    isAi: Number(row.is_ai) === 1,
    blockedSender: Number(row.blocked_sender) === 1,
  };
}

/**
 * 消息推送用的收件人设置：一次查出会话里所有成员的免打扰 / 特别关心 / AI 标记
 * 以及「是否拉黑了发送者」，避免群消息逐成员 N+1 查询（见 CONTRACT §3.2）。
 *
 * 只读，不改任何数据；发送者本人也会返回，由调用方排除。
 */
export function listConversationPushMembers(
  db: DB,
  conversationId: string,
  senderId: string,
): ConversationMemberPushInfo[] {
  const rows = db
    .prepare(
      `SELECT cm.user_id, cm.muted, cm.muted_until, cm.priority,
              u.is_ai,
              CASE WHEN b.user_id IS NULL THEN 0 ELSE 1 END AS blocked_sender
       FROM conversation_members cm
       LEFT JOIN users u ON u.id = cm.user_id
       LEFT JOIN blocks b ON b.user_id = cm.user_id AND b.blocked_id = ?
       WHERE cm.conversation_id = ?`,
    )
    .all(senderId, conversationId) as any[];
  const now = Date.now();
  return rows.map((row) => pushInfoFromRow(row, now));
}

export type ConversationRow = {
  id: string;
  direct_key: string;
  kind: ConversationKind;
  name: string | null;
  avatar_color: string | null;
  owner_id: string | null;
  invite_code: string | null;
  created_at: number;
};

export function getConversation(db: DB, conversationId: string): ConversationRow | null {
  const row = db
    .prepare("SELECT * FROM conversations WHERE id = ?")
    .get(conversationId) as any;
  if (!row) return null;
  return {
    id: row.id,
    direct_key: row.direct_key,
    kind:
      row.kind === "group"
        ? "group"
        : row.kind === "assistant"
          ? "assistant"
          : "direct",
    name: row.name ?? null,
    avatar_color: row.avatar_color ?? null,
    owner_id: row.owner_id ?? null,
    invite_code: row.invite_code ?? null,
    created_at: Number(row.created_at),
  };
}

export function getConversationMembers(
  db: DB,
  conversationId: string,
  viewerId?: string,
): User[] {
  const rows = db
    .prepare(
      `SELECT u.* FROM conversation_members cm
       JOIN users u ON u.id = cm.user_id
       WHERE cm.conversation_id = ?
       ORDER BY CASE WHEN cm.role = 'owner' THEN 0 ELSE 1 END, cm.joined_at ASC`,
    )
    .all(conversationId) as any[];
  // 群成员是「别人」：不能把手机号/是否设密/是否管理员带出去。
  const users = rows.map(mapPublicUser);
  // 群成员列表也要按「当前查看者的备注」显示，和会话列表保持一致。
  if (!viewerId) return users;
  const remarks = listRemarks(db, viewerId);
  return users.map((user) => applyRemarks(user, remarks));
}

export function getMemberRole(
  db: DB,
  conversationId: string,
  userId: string,
): string | null {
  const row = db
    .prepare(
      "SELECT role FROM conversation_members WHERE conversation_id = ? AND user_id = ?",
    )
    .get(conversationId, userId) as any;
  return row?.role ?? null;
}

export function getPeer(db: DB, conversationId: string, userId: string): User {
  const conversation = getConversation(db, conversationId);
  if (!conversation || conversation.kind !== "direct") {
    throw new AppError(400, "只有单聊支持此操作");
  }
  const row = db
    .prepare(
      `SELECT u.* FROM conversation_members cm
       JOIN users u ON u.id = cm.user_id
       WHERE cm.conversation_id = ? AND cm.user_id <> ?
       LIMIT 1`,
    )
    .get(conversationId, userId) as any;
  if (!row) throw new AppError(404, "会话不存在");
  const user = mapPublicUser(row);
  return withRemark(user, getRemark(db, userId, user.id));
}

export function listPeerIds(db: DB, userId: string): string[] {
  const rows = db
    .prepare(
      `SELECT DISTINCT cm2.user_id AS id
       FROM conversation_members cm1
       JOIN conversation_members cm2
         ON cm1.conversation_id = cm2.conversation_id
       WHERE cm1.user_id = ? AND cm2.user_id <> ?`,
    )
    .all(userId, userId) as any[];
  return rows.map((row) => row.id);
}

export function getOrCreateDirectConversation(db: DB, a: string, b: string): string {
  if (a === b) throw new AppError(400, "不能和自己建立会话");
  const key = directKey(a, b);
  const existing = db
    .prepare("SELECT id FROM conversations WHERE direct_key = ?")
    .get(key) as any;
  if (existing) return existing.id;

  const id = `c_${randomUUID()}`;
  const now = Date.now();
  try {
    db.exec("BEGIN IMMEDIATE");
    db.prepare(
      "INSERT INTO conversations (id, direct_key, created_at) VALUES (?, ?, ?)",
    ).run(id, key, now);
    for (const userId of [a, b]) {
      db.prepare(
        "INSERT INTO conversation_members (conversation_id, user_id, last_read_seq, joined_at) VALUES (?, ?, 0, ?)",
      ).run(id, userId, now);
    }
    db.exec("COMMIT");
    return id;
  } catch (error) {
    db.exec("ROLLBACK");
    const raced = db
      .prepare("SELECT id FROM conversations WHERE direct_key = ?")
      .get(key) as any;
    if (raced) return raced.id;
    throw error;
  }
}

/**
 * 「文件传输助手」会话：每个用户一个，只属于自己的单成员会话。
 *
 * 老账号没有这行数据，所以 listConversations 会在进循环前调一次这里懒创建，
 * 不用写迁移脚本。和单聊一样用 direct_key 保证唯一，并发插入时按 direct_key 兜底。
 */
export function getOrCreateAssistantConversation(db: DB, userId: string): string {
  const key = `${ASSISTANT_DIRECT_KEY_PREFIX}${userId}`;
  const existing = db
    .prepare("SELECT id FROM conversations WHERE direct_key = ?")
    .get(key) as any;
  if (existing) return existing.id;

  const id = `c_${randomUUID()}`;
  const now = Date.now();
  try {
    db.exec("BEGIN IMMEDIATE");
    db.prepare(
      `INSERT INTO conversations
       (id, direct_key, kind, name, created_at)
       VALUES (?, ?, 'assistant', ?, ?)`,
    ).run(id, key, FILE_TRANSFER_ASSISTANT_NAME, now);
    db.prepare(
      `INSERT INTO conversation_members
       (conversation_id, user_id, last_read_seq, role, joined_at)
       VALUES (?, ?, 0, 'owner', ?)`,
    ).run(id, userId, now);
    db.exec("COMMIT");
    return id;
  } catch (error) {
    db.exec("ROLLBACK");
    const raced = db
      .prepare("SELECT id FROM conversations WHERE direct_key = ?")
      .get(key) as any;
    if (raced) return raced.id;
    throw error;
  }
}

/**
 * 「泡泡 AI 助手」账号（固定 id + is_ai = 1）。和普通用户同一张表，方便复用单聊能力。
 * 不返回给未登录 / 外部接口；目前只在服务端内部使用。
 */
export function getAiAssistantUser(db: DB): User | null {
  const row = db
    .prepare("SELECT * FROM users WHERE id = ? AND is_ai = 1")
    .get(AI_ASSISTANT_USER_ID) as any;
  return row ? mapUser(row) : null;
}

/**
 * 「泡泡 AI 助手」和某个用户的单聊会话：首次拉 `/api/ai/user/status` 时懒创建。
 *
 * 和文件传输助手一样用 direct_key 保证唯一，重复调用 / 并发插入都返回同一个会话。
 * bootstrap 不调用这里（现有测试断言「会话数 = N」，AI 会话不能因为环境里有密钥就冒出来）。
 */
export function getOrCreateAiAssistantConversation(db: DB, userId: string): string {
  if (isAiAssistantUserId(userId)) {
    throw new AppError(400, "AI 助手不能和自己聊天");
  }
  const aiUser = getAiAssistantUser(db);
  if (!aiUser) {
    // 老库/异常库里 AI 行被删了：补一次，保证会话另一端的 users 行存在。
    seedAiUserIfMissing(db);
    if (!getAiAssistantUser(db)) {
      throw new AppError(500, "AI 助手账号不存在");
    }
  }
  return getOrCreateDirectConversation(db, userId, AI_ASSISTANT_USER_ID);
}

function getLastMessage(
  db: DB,
  conversationId: string,
  clearedSeq: number,
): Message | null {
  // 会话列表预览也要尊重本人的清空水位：清空后预览变空，但不影响其他成员。
  const row = db
    .prepare(
      "SELECT * FROM messages WHERE conversation_id = ? AND seq > ? ORDER BY seq DESC LIMIT 1",
    )
    .get(conversationId, clearedSeq) as any;
  return row ? mapMessage(row) : null;
}

/** 不合法 mode 一律 400；HTTP 层和直接调用 db 函数的测试都走同一套校验。 */
function requireRelationshipMode(mode: unknown): RelationshipMode {
  if (!isRelationshipMode(mode)) throw new AppError(400, "未知的关系模式");
  return mode;
}

/** 绑定行里的 mode：非空字符串原样返回（内置 id 或 c_<uuid>），空值按情侣兜底。 */
function bindingModeOf(row: any): RelationshipMode {
  const mode = row?.mode;
  return typeof mode === "string" && mode.length > 0 ? mode : "couple";
}

/** 老库可能有空字符串 mode；查询时按情侣模式归一，自建 id 原样保留。 */
const BINDING_MODE_SQL = `COALESCE(NULLIF(mode, ''), 'couple')`;

/** 绑定行里的自建关系快照；内置模式 / 快照缺失返回 null。 */
function customSnapshotOf(row: any): CustomRelationshipSnapshot | null {
  const label =
    typeof row?.custom_label === "string" ? row.custom_label.trim() : "";
  if (!label) return null;
  return {
    label,
    icon: normalizeRelationshipIcon(row.custom_icon),
    color: normalizeRelationshipColor(row.custom_color),
  };
}

/**
 * 由绑定行取展示定义：内置走 registry，自建用绑定快照；
 * 快照缺失（异常老数据 / 模板早已被清理）时回落到情侣，保证界面永远能渲染。
 */
function relationshipDefinitionOfBinding(row: any): RelationshipModeDefinition {
  const mode = bindingModeOf(row);
  if (isBuiltinRelationshipMode(mode)) return RELATIONSHIP_MODE_MAP[mode];
  const snapshot = customSnapshotOf(row);
  return snapshot
    ? customRelationshipDefinition(mode, snapshot)
    : RELATIONSHIP_MODE_MAP.couple;
}

/** 自建关系模板行 → 接口 / shared 类型。 */
function mapCustomRelationshipMode(row: any): CustomRelationshipMode {
  return {
    id: String(row.id),
    label: String(row.label),
    icon: normalizeRelationshipIcon(row.icon),
    color: normalizeRelationshipColor(row.color),
  };
}

/** 我创建的全部自建关系模板，按创建时间排序（面板展示顺序）。 */
export function listCustomRelationshipModes(
  db: DB,
  userId: string,
): CustomRelationshipMode[] {
  const rows = db
    .prepare(
      "SELECT * FROM relationship_modes WHERE user_id = ? ORDER BY created_at ASC, id ASC",
    )
    .all(userId) as any[];
  return rows.map(mapCustomRelationshipMode);
}

export function getCustomRelationshipMode(
  db: DB,
  userId: string,
  id: string,
): CustomRelationshipMode | null {
  const row = db
    .prepare("SELECT * FROM relationship_modes WHERE id = ? AND user_id = ?")
    .get(String(id), userId) as any;
  return row ? mapCustomRelationshipMode(row) : null;
}

/** 绑定逻辑用：这个用户有没有这个模式的自建模板（`c_` 形状才查库）。 */
export function getCustomRelationshipModeForUser(
  db: DB,
  userId: string,
  mode: string,
): CustomRelationshipMode | null {
  if (!isCustomRelationshipMode(mode)) return null;
  return getCustomRelationshipMode(db, userId, mode);
}

/** 同一用户的重名检查（忽略大小写，更新时排除自己）。 */
function customRelationshipLabelTaken(
  db: DB,
  userId: string,
  label: string,
  excludeId?: string,
): boolean {
  const row = db
    .prepare(
      `SELECT 1 AS ok FROM relationship_modes
       WHERE user_id = ? AND label = ? COLLATE NOCASE
         AND (? IS NULL OR id <> ?)
       LIMIT 1`,
    )
    .get(userId, label, excludeId ?? null, excludeId ?? null) as any;
  return Boolean(row);
}

/** 这个模式是否正被一段 active 关系使用（改 / 删自建模板前的保护）。 */
function hasActiveBindingForMode(
  db: DB,
  userId: string,
  mode: string,
): boolean {
  const row = db
    .prepare(
      `SELECT 1 AS ok FROM couple_bindings
       WHERE status = 'active' AND (user_low = ? OR user_high = ?)
         AND ${BINDING_MODE_SQL} = ?
       LIMIT 1`,
    )
    .get(userId, userId, mode) as any;
  return Boolean(row);
}

/** 名称校验（顺序固定）：长度 → 内置重名 → 同一用户重名。 */
function validateCustomRelationshipLabel(
  db: DB,
  userId: string,
  label: string,
  excludeId?: string,
): void {
  if (!isValidCustomRelationshipLabel(label)) {
    throw new AppError(400, "关系名称要 1-6 个字");
  }
  if (RESERVED_RELATIONSHIP_LABELS.includes(label)) {
    throw new AppError(400, "这个名称是内置关系，换一个吧");
  }
  if (customRelationshipLabelTaken(db, userId, label, excludeId)) {
    throw new AppError(400, "这个名称已经有了");
  }
}

function validateCustomRelationshipIcon(icon: unknown): void {
  if (!isRelationshipModeIcon(icon)) throw new AppError(400, "没有这个图标");
}

function validateCustomRelationshipColor(color: unknown): void {
  if (!isRelationshipModeColor(color)) throw new AppError(400, "没有这个颜色");
}

export function createCustomRelationshipMode(
  db: DB,
  userId: string,
  input: { label: string; icon: string; color: string },
): CustomRelationshipMode {
  const label = normalizeCustomRelationshipLabel(input.label);
  validateCustomRelationshipLabel(db, userId, label);
  validateCustomRelationshipIcon(input.icon);
  validateCustomRelationshipColor(input.color);
  const countRow = db
    .prepare("SELECT COUNT(*) AS n FROM relationship_modes WHERE user_id = ?")
    .get(userId) as any;
  if (Number(countRow?.n ?? 0) >= CUSTOM_RELATIONSHIP_LIMIT) {
    throw new AppError(400, "最多只能创建 6 种自定义关系");
  }
  const icon = normalizeRelationshipIcon(input.icon);
  const color = normalizeRelationshipColor(input.color);
  const now = Date.now();
  const id = `c_${randomUUID()}`;
  try {
    db.prepare(
      `INSERT INTO relationship_modes
       (id, user_id, label, icon, color, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(id, userId, label, icon, color, now, now);
  } catch (error) {
    // 并发下唯一索引兜底：同一用户重名仍然报同一句文案。
    if (error instanceof Error && /UNIQUE/i.test(error.message)) {
      throw new AppError(400, "这个名称已经有了");
    }
    throw error;
  }
  return { id, label, icon, color };
}

export function updateCustomRelationshipMode(
  db: DB,
  userId: string,
  id: string,
  input: { label?: string; icon?: string; color?: string },
): CustomRelationshipMode {
  const current = getCustomRelationshipMode(db, userId, id);
  if (!current) throw new AppError(404, "没有找到这个关系模式");
  const label =
    input.label === undefined
      ? current.label
      : normalizeCustomRelationshipLabel(input.label);
  validateCustomRelationshipLabel(db, userId, label, current.id);
  if (input.icon !== undefined) validateCustomRelationshipIcon(input.icon);
  if (input.color !== undefined) validateCustomRelationshipColor(input.color);
  if (hasActiveBindingForMode(db, userId, current.id)) {
    throw new AppError(400, "这段关系正在使用中，先解除再修改");
  }
  const icon =
    input.icon === undefined
      ? current.icon
      : normalizeRelationshipIcon(input.icon);
  const color =
    input.color === undefined
      ? current.color
      : normalizeRelationshipColor(input.color);
  try {
    db.prepare(
      `UPDATE relationship_modes
       SET label = ?, icon = ?, color = ?, updated_at = ?
       WHERE id = ? AND user_id = ?`,
    ).run(label, icon, color, Date.now(), current.id, userId);
  } catch (error) {
    if (error instanceof Error && /UNIQUE/i.test(error.message)) {
      throw new AppError(400, "这个名称已经有了");
    }
    throw error;
  }
  return { id: current.id, label, icon, color };
}

export function deleteCustomRelationshipMode(
  db: DB,
  userId: string,
  id: string,
): void {
  const current = getCustomRelationshipMode(db, userId, id);
  if (!current) throw new AppError(404, "没有找到这个关系模式");
  if (hasActiveBindingForMode(db, userId, current.id)) {
    throw new AppError(400, "这段关系正在使用中，先解除再删除");
  }
  db.exec("BEGIN IMMEDIATE");
  try {
    db.prepare(
      "DELETE FROM relationship_modes WHERE id = ? AND user_id = ?",
    ).run(current.id, userId);
    // 删模板时作废还没用掉的邀请码，避免对方输码后绑到一个已经不存在的模式。
    db.prepare(
      "DELETE FROM invite_codes WHERE user_id = ? AND mode = ? AND used_at IS NULL",
    ).run(userId, current.id);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

/** 某个用户全部 active 的绑定行（每一种模式最多一条），按绑定时间排序。 */
export function listActiveBindings(db: DB, userId: string): any[] {
  return db
    .prepare(
      `SELECT * FROM couple_bindings
       WHERE status = 'active' AND (user_low = ? OR user_high = ?)
       ORDER BY created_at ASC, id ASC`,
    )
    .all(userId, userId) as any[];
}

/** 只查指定模式的 active 绑定行；不是这一段关系就返回 null。 */
export function getActiveBinding(
  db: DB,
  userId: string,
  mode: RelationshipMode,
): any | null {
  const row = db
    .prepare(
      `SELECT * FROM couple_bindings
       WHERE status = 'active' AND (user_low = ? OR user_high = ?)
         AND ${BINDING_MODE_SQL} = ?
       LIMIT 1`,
    )
    .get(userId, userId, mode) as any;
  return row ?? null;
}

/**
 * 某个用户视角下某个模式的展示定义：已绑定优先用绑定快照（双方一致），
 * 否则用自己创建的模板，再否则回落情侣（只会用在错误文案里）。
 */
function relationshipDefinitionForUserMode(
  db: DB,
  userId: string,
  mode: RelationshipMode,
): RelationshipModeDefinition {
  if (isBuiltinRelationshipMode(mode)) return RELATIONSHIP_MODE_MAP[mode];
  const binding = getActiveBinding(db, userId, mode);
  if (binding) return relationshipDefinitionOfBinding(binding);
  const template = getCustomRelationshipModeForUser(db, userId, mode);
  return template
    ? customRelationshipDefinitionFromMode(template)
    : RELATIONSHIP_MODE_MAP.couple;
}

/**
 * 读某个用户指定模式的关系状态。
 * 无绑定 → `{ active: false, mode }`；有 → 带上对方（含备注）、天数、已读回执、主题、纪念日。
 * 自建关系额外带 `custom` 快照：双方按发起人绑定时保存的那一份渲染。
 */
export function getRelationshipState(
  db: DB,
  userId: string,
  mode: RelationshipMode,
): RelationshipState {
  const askedMode = isRelationshipMode(mode) ? mode : "couple";
  const binding = getActiveBinding(db, userId, askedMode);
  if (!binding) return { active: false, mode: askedMode };
  // 以绑定行里的 mode 为准（老行按 couple 兜底）。
  const actualMode = bindingModeOf(binding);
  const definition = relationshipDefinitionOfBinding(binding);
  const custom = isCustomRelationshipMode(actualMode)
    ? customSnapshotOf(binding)
    : null;
  const partnerId =
    binding.user_low === userId ? binding.user_high : binding.user_low;
  const partner = getUserById(db, partnerId);
  if (!partner) return { active: false, mode: askedMode };
  const settings = db
    .prepare("SELECT * FROM couple_settings WHERE binding_id = ?")
    .get(binding.id) as any;
  const anniversaryTs = settings?.anniversary
    ? Date.parse(`${settings.anniversary}T00:00:00+08:00`)
    : Number.NaN;
  const anchor = Number.isFinite(anniversaryTs)
    ? anniversaryTs
    : binding.bound_at ?? binding.created_at;
  const state: RelationshipState = {
    active: true,
    mode: actualMode,
    bindingId: binding.id,
    partner: withRemark(toPublicUser(partner), getRemark(db, userId, partner.id)),
    since: anchor,
    days: daysSince(anchor),
    readReceipts:
      settings?.read_receipts == null
        ? definition.readReceiptsDefault
        : Boolean(settings.read_receipts),
    theme: relationshipTheme(definition, settings?.theme).id,
    anniversary: settings?.anniversary ?? undefined,
    // 新手 3 步任务的数据来源：绑定时间 + 纪念日是否被用户确认过。
    // boundAt 取绑定时间（老绑定行没有 bound_at 时回落 created_at）。
    boundAt: Number(binding.bound_at ?? binding.created_at ?? 0),
    anniversaryConfirmed: settings?.anniversary_set_at != null,
  };
  // 情侣昵称是 userId -> 昵称的对称映射：双端收到同一个对象都能正确解读。
  // 只有情侣模式才有这个字段；只放设置过的用户，一个都没设置时整个字段不出现。
  if (actualMode === "couple") {
    const nicknames: Record<string, string> = {};
    const lowNickname = normalizeCoupleNickname(settings?.nickname_low);
    if (lowNickname) nicknames[String(binding.user_low)] = lowNickname;
    const highNickname = normalizeCoupleNickname(settings?.nickname_high);
    if (highNickname) nicknames[String(binding.user_high)] = highNickname;
    if (Object.keys(nicknames).length > 0) state.nicknames = nicknames;
  }
  // 承接产生的新关系：带旧关系快照，客户端渲染「承接自情侣关系 · 第 N 天接着走」。
  // 快照存在绑定行上（不依赖档案行），旧档案删掉也还能显示。
  if (typeof binding.handover_from_mode === "string" && binding.handover_from_id) {
    const fromMode = binding.handover_from_mode as RelationshipMode;
    const handover: RelationshipHandoverSnapshot = {
      fromBindingId: String(binding.handover_from_id),
      fromMode,
      fromModeLabel: handoverModeLabel(fromMode, binding.handover_from_label),
      reason: handoverReason(binding.handover_reason),
      since: Number(binding.handover_from_since ?? anchor),
      days: Number(binding.handover_from_days ?? state.days ?? 1),
    };
    state.handover = handover;
  }
  if (custom) state.custom = custom;
  return state;
}

/** 当前用户全部生效的关系：内置按固定顺序，自建按创建时间排在内置之后。 */
export function listRelationshipStates(
  db: DB,
  userId: string,
): RelationshipState[] {
  const bindings = listActiveBindings(db, userId)
    .map((row) => ({ row, mode: bindingModeOf(row) }))
    .sort((a, b) => {
      const byRank =
        relationshipModeRank(a.mode) - relationshipModeRank(b.mode);
      if (byRank) return byRank;
      return (
        Number(a.row.created_at ?? 0) - Number(b.row.created_at ?? 0) ||
        String(a.row.id).localeCompare(String(b.row.id))
      );
    });
  return bindings
    .map(({ mode }) => getRelationshipState(db, userId, mode))
    .filter((state) => state.active);
}

/** 情侣模式的关系状态（旧函数名，供朋友圈 / 提醒中心 / 旧接口继续使用）。 */
export function getCoupleState(db: DB, userId: string): CoupleState {
  return getRelationshipState(db, userId, "couple");
}

/* ══════════════════ 关系承接：档案 / 承接码（契约 §2 / §4.7） ══════════════════ */

/**
 * 承接快照 / 系统消息里的旧模式短名：优先用绑定行里存的名字快照
 * （自建关系模板被删也还能显示），内置模式取 registry，异常兜底「关系」。
 */
function handoverModeLabel(mode: RelationshipMode, label?: unknown): string {
  const snapshot = typeof label === "string" ? label.trim() : "";
  if (snapshot) return snapshot;
  if (isBuiltinRelationshipMode(mode)) {
    return RELATIONSHIP_MODE_MAP[mode].shortLabel;
  }
  return "关系";
}

/** 关系锚点：纪念日优先，否则绑定时间（老行回落创建时间）。 */
function anchorOfBinding(settings: any, row: any): number {
  const anniversary =
    typeof settings?.anniversary === "string" ? settings.anniversary : "";
  const parsed = parseHandoverDate(anniversary);
  if (parsed != null) return parsed;
  const boundAt = Number(row?.bound_at ?? row?.created_at ?? 0);
  return Number.isFinite(boundAt) ? boundAt : 0;
}

/** 一行 unbound 绑定 → 关系档案（按查看者视角：对方名字走本人备注）。 */
function mapRelationshipArchive(
  db: DB,
  viewerId: string,
  row: any,
  handedOverTo: Map<string, RelationshipMode>,
): RelationshipArchive {
  const mode = bindingModeOf(row);
  const definition = relationshipDefinitionOfBinding(row);
  const custom = isCustomRelationshipMode(mode) ? customSnapshotOf(row) : null;
  const partnerId =
    row.user_low === viewerId ? String(row.user_high) : String(row.user_low);
  const partnerRow = partnerId ? getUserById(db, partnerId) : null;
  let partner: RelationshipArchive["partner"] = null;
  if (partnerRow) {
    const shown = withRemark(
      toPublicUser(partnerRow),
      getRemark(db, viewerId, partnerId),
    );
    partner = {
      id: shown.id,
      name: shown.name,
      avatarColor: shown.avatarColor,
      ...(shown.avatarUrl ? { avatarUrl: shown.avatarUrl } : {}),
      ...(shown.remark ? { remark: shown.remark } : {}),
      ...(shown.nickname ? { nickname: shown.nickname } : {}),
    };
  }
  const settings = db
    .prepare("SELECT * FROM couple_settings WHERE binding_id = ?")
    .get(row.id) as any;
  const anchor = anchorOfBinding(settings, row);
  const endedAt = Number(row.unbound_at ?? 0) || Number(row.created_at ?? 0);
  const handedOverToMode = handedOverTo.get(String(row.id));
  const anniversary =
    typeof settings?.anniversary === "string" && settings.anniversary
      ? settings.anniversary
      : undefined;
  return {
    id: String(row.id),
    mode,
    ...(custom ? { custom } : {}),
    partner,
    since: anchor,
    days: handoverDays(anchor, endedAt),
    startDate: formatHandoverDate(anchor),
    endedAt,
    endDate: formatHandoverDate(endedAt),
    expiresAt: archiveExpiresAt(endedAt),
    daysLeft: archiveDaysLeft(endedAt),
    reason: handoverReason(row.unbind_reason),
    theme: relationshipTheme(definition, settings?.theme).id,
    ...(anniversary ? { anniversary } : {}),
    readReceipts:
      settings?.read_receipts == null
        ? definition.readReceiptsDefault
        : Boolean(settings.read_receipts),
    handedOver: handedOverToMode != null,
    ...(handedOverToMode != null ? { handedOverToMode } : {}),
  };
}

/** 某个绑定行全量读取（承接生成 / 接受 / 广播定位来源用）。 */
export function getBindingById(db: DB, bindingId: string): any | null {
  if (!bindingId) return null;
  const row = db
    .prepare("SELECT * FROM couple_bindings WHERE id = ?")
    .get(bindingId) as any;
  return row ?? null;
}

/**
 * 当前用户的关系档案列表（按解除时间倒序）。
 *
 * 契约 §2：档案 = unbound 的 couple_bindings + couple_settings，不新建表；
 * 每次列表顺手清理「解除超过 30 天」的 unbound 行（含历史行；settings 由 FK 级联删除）。
 * 被拉黑自动解除（unbind_reason='blocked'）的档案双方都不下发。
 */
export function listRelationshipArchives(
  db: DB,
  userId: string,
): RelationshipArchive[] {
  const now = Date.now();
  db.prepare(
    `DELETE FROM couple_bindings
     WHERE status = 'unbound' AND unbound_at IS NOT NULL AND unbound_at < ?`,
  ).run(now - ARCHIVE_TTL_MS);
  const rows = db
    .prepare(
      `SELECT * FROM couple_bindings
       WHERE status = 'unbound' AND (user_low = ? OR user_high = ?)
         AND COALESCE(unbind_reason, '') <> 'blocked'
       ORDER BY unbound_at DESC, created_at DESC`,
    )
    .all(userId, userId) as any[];
  // 被承接过的档案：用新绑定行上的 handover_from_id 反查（档案可删，快照仍在新关系上）。
  const handedOverTo = new Map<string, RelationshipMode>();
  if (rows.length > 0) {
    const placeholders = rows.map(() => "?").join(", ");
    const children = db
      .prepare(
        `SELECT handover_from_id, mode FROM couple_bindings
         WHERE handover_from_id IN (${placeholders})
         ORDER BY created_at DESC, id DESC`,
      )
      .all(...rows.map((row) => String(row.id))) as any[];
    for (const child of children) {
      const fromId = String(child.handover_from_id);
      if (!handedOverTo.has(fromId)) {
        handedOverTo.set(fromId, bindingModeOf(child));
      }
    }
  }
  return rows
    .map((row) => mapRelationshipArchive(db, userId, row, handedOverTo))
    .filter((archive) => archive.endedAt > 0 && !isArchiveExpired(archive.endedAt, now));
}

/**
 * 删除一段关系档案：任一方可删，删除后双方都看不到。
 * 不是成员 / 已删 / 已过期 / 被拉黑的档案 → null（HTTP 层转 404）。
 */
export function deleteRelationshipArchive(
  db: DB,
  userId: string,
  archiveId: string,
): { partnerId: string; mode: RelationshipMode } | null {
  const row = getBindingById(db, archiveId);
  if (!row) return null;
  if (String(row.status) !== "unbound") return null;
  if (row.user_low !== userId && row.user_high !== userId) return null;
  if (String(row.unbind_reason ?? "") === "blocked") return null;
  const endedAt = Number(row.unbound_at ?? row.created_at ?? 0);
  if (!endedAt || isArchiveExpired(endedAt)) return null;
  const partnerId =
    row.user_low === userId ? String(row.user_high) : String(row.user_low);
  db.prepare("DELETE FROM couple_bindings WHERE id = ?").run(String(row.id));
  return { partnerId, mode: bindingModeOf(row) };
}

export function getConversationSummary(
  db: DB,
  userId: string,
  conversationId: string,
): ConversationSummary | null {
  const all = listConversations(db, userId);
  return all.find((conversation) => conversation.id === conversationId) ?? null;
}

/**
 * 对方的已读回执是否应该让我看见（服务端隐私闸门）。
 *
 * 契约见 RELATIONSHIP_MODES_SPEC.md §「已读回执」：
 * - 只有双方有一段生效的关系绑定（情侣 / 兄弟 / 闺蜜 / 家人 / 自定义）时才谈得上回执；
 * - 这段关系里 `readReceipts=false` 时「任何一方关闭，双方都看不到」；
 * - 普通单聊（没有绑定）和群聊按产品契约不展示对方阅读进度。
 *
 * 以前只在客户端隐藏「已读」，服务端照样把 peerReadSeq / conversation:read 广播出去，
 * 打开 devtools 就能看到对方关闭回执后的阅读行为，等于隐私契约只在 UI 层成立。
 */
export function areReadReceiptsVisible(
  db: DB,
  conversationId: string,
  viewerId: string,
): boolean {
  const conversation = getConversation(db, conversationId);
  if (!conversation || conversation.kind !== "direct") return false;
  const peer = getPeer(db, conversationId, viewerId);
  if (!peer) return false;
  return listRelationshipStates(db, viewerId).some(
    (state) => state.active && state.partner?.id === peer.id && state.readReceipts === true,
  );
}

export function listConversations(db: DB, userId: string): ConversationSummary[] {
  // 老账号第一次拉会话列表时补建「文件传输助手」，不用迁移脚本。
  getOrCreateAssistantConversation(db, userId);
  const rows = db
    .prepare(
      `SELECT c.*, cm.last_read_seq, cm.cleared_seq, cm.muted, cm.muted_until,
              cm.priority, cm.pinned, cm.marked_unread
       FROM conversations c
       JOIN conversation_members cm
         ON cm.conversation_id = c.id AND cm.user_id = ?`,
    )
    .all(userId) as any[];

  const now = Date.now();
  // 和对方的那段关系（任意模式）；一个用户最多 4 段，每个 partner 至多一段。
  const byPartner = new Map(
    listRelationshipStates(db, userId).map((state) => [state.partner!.id, state]),
  );
  const remarks = listRemarks(db, userId);
  // 微信式单向拉黑：双方会话都保留在列表里，summary 上标出拉黑方向。
  const blockedByMe = new Set(
    (db.prepare("SELECT blocked_id FROM blocks WHERE user_id = ?").all(userId) as any[]).map(
      (row) => row.blocked_id,
    ),
  );
  const blockedByPeer = new Set(
    (db.prepare("SELECT user_id FROM blocks WHERE blocked_id = ?").all(userId) as any[]).map(
      (row) => row.user_id,
    ),
  );
  const items: ConversationSummary[] = [];

  for (const row of rows) {
    const kind: ConversationKind =
      row.kind === "group"
        ? "group"
        : row.kind === "assistant"
          ? "assistant"
          : "direct";
    // 本人清空聊天记录的水位：消息、预览、未读都要从这里往上算。
    const clearedSeq = Number(row.cleared_seq ?? 0);
    const lastMessage = getLastMessage(db, row.id, clearedSeq);
    // 清空后未读必须归零；历史上 last_read_seq 可能落后于 cleared_seq，取两者较大值。
    const unreadAfterSeq = Math.max(Number(row.last_read_seq ?? 0), clearedSeq);
    // 拍一拍的未读只属于被拍的人：群里旁观者只是信息流多一行，不该冒出红点。
    // json_valid 兜底坏数据（`.data` 手工改过 / 旧格式），避免一条坏 poke 把会话列表查询打挂。
    const unreadRow = db
      .prepare(
        `SELECT COUNT(*) AS n FROM messages m
         WHERE m.conversation_id = ?
           AND m.seq > ?
           AND m.sender_id <> ?
           AND m.type <> 'system'
           AND (m.type <> 'poke'
                OR COALESCE(
                     CASE WHEN json_valid(m.content)
                          THEN json_extract(m.content, '$.toUserId') END,
                     '') = ?)`,
      )
      .get(row.id, unreadAfterSeq, userId, userId) as any;
    const markedUnread = Boolean(row.marked_unread);
    const unreadCount = Math.max(Number(unreadRow?.n ?? 0), markedUnread && lastMessage ? 1 : 0);
    const lastReadSeq = Number(row.last_read_seq ?? 0);
    const muteUntilRaw = row.muted_until == null ? null : Number(row.muted_until);
    const muted =
      Boolean(row.muted) && (muteUntilRaw === null || muteUntilRaw > now);
    const muteUntil = muted && muteUntilRaw ? muteUntilRaw : undefined;

    if (kind === "assistant") {
      // 合成一个「文件和自己的会话」peer：助手不是真实用户，不入 users 表。
      items.push({
        id: row.id,
        kind: "assistant",
        peer: {
          id: `${ASSISTANT_DIRECT_KEY_PREFIX}${userId}`,
          phone: "",
          name: FILE_TRANSFER_ASSISTANT_NAME,
          avatarColor: FILE_TRANSFER_ASSISTANT_COLOR,
          bio: FILE_TRANSFER_ASSISTANT_BIO,
          hasPassword: false,
          onboardingSeen: true,
        },
        lastMessage,
        unreadCount,
        lastReadSeq,
        clearedSeq,
        peerReadSeq: 0,
        isPartner: false,
        couple: { active: false },
        memberCount: 1,
        muted,
        ...(muteUntil ? { muteUntil } : {}),
        // 助手会话没有「特别关心」入口，固定 false（免打扰字段沿用成员行）。
        priority: false,
        // 文件传输助手永远列在最上面，不参与置顶，固定 false。
        pinned: false,
        markedUnread: false,
      });
      continue;
    }

    if (kind === "direct") {
      const peerRow = db
        .prepare(
          `SELECT u.* FROM conversation_members cm
           JOIN users u ON u.id = cm.user_id
           WHERE cm.conversation_id = ? AND cm.user_id <> ?
           LIMIT 1`,
        )
        .get(row.id, userId) as any;
      if (!peerRow) continue;
      // 单向拉黑下会话保留；唯一例外是 AI 账号：拉黑它后仍然隐藏这段会话，
      // 保持「拉黑 AI 后 AI 会话不再出现」的旧行为。
      if (Number(peerRow.is_ai) === 1 && blockedByMe.has(peerRow.id)) continue;
      const peerReadRow = db
        .prepare(
          "SELECT last_read_seq FROM conversation_members WHERE conversation_id = ? AND user_id = ?",
        )
        .get(row.id, peerRow.id) as any;
      const relationship = byPartner.get(peerRow.id) ?? { active: false };
      const isPartner = relationship.active;
      // 已读回执的服务端闸门：没有绑定关系 / 关系里关掉回执时，不把对方的阅读进度下发。
      const receiptsVisible = isPartner && relationship.readReceipts === true;
      items.push({
        id: row.id,
        kind,
        peer: applyRemarks(mapPublicUser(peerRow), remarks),
        lastMessage,
        unreadCount,
        lastReadSeq,
        clearedSeq,
        peerReadSeq: receiptsVisible ? Number(peerReadRow?.last_read_seq ?? 0) : 0,
        isPartner,
        // 只有真的拉黑过才带这两个字段（仅 true 时出现，客户端据此显示横幅）。
        ...(blockedByMe.has(peerRow.id) ? { blockedByMe: true } : {}),
        ...(blockedByPeer.has(peerRow.id) ? { blockedByPeer: true } : {}),
        couple: relationship,
        memberCount: 2,
        muted,
        markedUnread,
        ...(muteUntil ? { muteUntil } : {}),
        priority: Boolean(row.priority),
        pinned: Boolean(row.pinned),
      });
      continue;
    }

    const members = getConversationMembers(db, row.id, userId);
    if (members.length === 0) continue;
    const name = row.name?.trim() || "群聊";
    items.push({
      id: row.id,
      kind: "group",
      peer: {
        id: `group:${row.id}`,
        phone: "",
        name,
        avatarColor: row.avatar_color || "#5E5CE6",
        bio: `${members.length} 位成员`,
        hasPassword: false,
        onboardingSeen: true,
      },
      lastMessage,
      unreadCount,
      lastReadSeq,
      clearedSeq,
      peerReadSeq: 0,
      isPartner: false,
      couple: { active: false },
      memberCount: members.length,
      members,
      ownerId: row.owner_id ?? undefined,
      muted,
      ...(muteUntil ? { muteUntil } : {}),
      priority: Boolean(row.priority),
      pinned: Boolean(row.pinned),
      markedUnread,
    });
  }

  return items.sort((a, b) => {
    // 文件传输助手永远第一，其余按「置顶组 → 普通组」排，组内最后一条消息时间倒序。
    if (a.kind === "assistant") return b.kind === "assistant" ? 0 : -1;
    if (b.kind === "assistant") return 1;
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    const at = a.lastMessage?.createdAt ?? 0;
    const bt = b.lastMessage?.createdAt ?? 0;
    return bt - at;
  });
}

/**
 * 设置会话免打扰。muteUntil 为空表示永久免打扰；传时间戳表示限时免打扰，
 * 到期后 listConversations 会把它当作未开启。只影响自己的提醒，不影响对方。
 */
export function setConversationMuted(
  db: DB,
  conversationId: string,
  userId: string,
  muted: unknown,
  muteUntil: unknown,
): ConversationSummary {
  if (!isMember(db, conversationId, userId)) {
    throw new AppError(403, "你不在这个会话里");
  }
  const wantMuted = Boolean(muted);
  const now = Date.now();
  let until: number | null = null;
  if (wantMuted && muteUntil !== undefined && muteUntil !== null) {
    const timestamp = Number(muteUntil);
    if (!Number.isFinite(timestamp) || timestamp <= now) {
      throw new AppError(400, "免打扰结束时间不正确");
    }
    if (timestamp > now + 30 * DAY) {
      throw new AppError(400, "免打扰时间最长 30 天");
    }
    until = Math.floor(timestamp);
  }
  db.prepare(
    `UPDATE conversation_members
     SET muted = ?, muted_until = ?
     WHERE conversation_id = ? AND user_id = ?`,
  ).run(wantMuted ? 1 : 0, wantMuted ? until : null, conversationId, userId);
  const summary = getConversationSummary(db, userId, conversationId);
  if (!summary) throw new AppError(404, "会话不存在");
  return summary;
}

/**
 * 特别关心：只对单聊开放。开启后，这个会话即使开了免打扰，
 * 新消息仍然会弹系统通知并带专属提示音。
 */
export function setConversationPriority(
  db: DB,
  conversationId: string,
  userId: string,
  priority: unknown,
): ConversationSummary {
  if (!isMember(db, conversationId, userId)) {
    throw new AppError(403, "你不在这个会话里");
  }
  const conversation = getConversation(db, conversationId);
  if (!conversation) throw new AppError(404, "会话不存在");
  if (conversation.kind === "group") {
    throw new AppError(400, "特别关心只能用在单聊上");
  }
  db.prepare(
    `UPDATE conversation_members SET priority = ?
     WHERE conversation_id = ? AND user_id = ?`,
  ).run(priority ? 1 : 0, conversationId, userId);
  const summary = getConversationSummary(db, userId, conversationId);
  if (!summary) throw new AppError(404, "会话不存在");
  return summary;
}

/**
 * 置顶 / 取消置顶。只改自己的会话列表，对方和群成员无感。
 * 文件传输助手本来就固定在最上面，不允许置顶，返回 400。
 */
export function setConversationPinned(
  db: DB,
  conversationId: string,
  userId: string,
  pinned: unknown,
): ConversationSummary {
  if (!isMember(db, conversationId, userId)) {
    throw new AppError(403, "你不在这个会话里");
  }
  const conversation = getConversation(db, conversationId);
  if (!conversation) throw new AppError(404, "会话不存在");
  if (conversation.kind === "assistant") {
    throw new AppError(400, "文件传输助手固定在最上面，不用置顶");
  }
  db.prepare(
    `UPDATE conversation_members SET pinned = ?
     WHERE conversation_id = ? AND user_id = ?`,
  ).run(pinned ? 1 : 0, conversationId, userId);
  const summary = getConversationSummary(db, userId, conversationId);
  if (!summary) throw new AppError(404, "会话不存在");
  return summary;
}

/**
 * 设置单聊好友的备注名。备注是「我给这个好友起的名字」，只对自己可见：
 * 对方收不到通知，也看不到备注；换设备登录会同步。传空字符串恢复昵称。
 */
export function setFriendRemark(
  db: DB,
  conversationId: string,
  userId: string,
  rawRemark: unknown,
): ConversationSummary {
  if (!isMember(db, conversationId, userId)) {
    throw new AppError(403, "你不在这个会话里");
  }
  const conversation = getConversation(db, conversationId);
  if (!conversation) throw new AppError(404, "会话不存在");
  if (conversation.kind !== "direct") {
    throw new AppError(400, "只有单聊可以设置好友备注");
  }
  const peer = getPeer(db, conversationId, userId);
  const remark = normalizeRemark(rawRemark);
  if (textLength(remark) > FRIEND_REMARK_MAX) {
    throw new AppError(400, `备注最多 ${FRIEND_REMARK_MAX} 个字`);
  }
  if (!remark) {
    db.prepare(
      "DELETE FROM user_remarks WHERE owner_id = ? AND target_id = ?",
    ).run(userId, peer.id);
  } else {
    db.prepare(
      `INSERT INTO user_remarks (owner_id, target_id, remark, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(owner_id, target_id) DO UPDATE
       SET remark = excluded.remark, updated_at = excluded.updated_at`,
    ).run(userId, peer.id, remark, Date.now());
  }
  const summary = getConversationSummary(db, userId, conversationId);
  if (!summary) throw new AppError(404, "会话不存在");
  return summary;
}

// ---------- 提醒中心 ----------

function charLength(value: string): number {
  return Array.from(value).length;
}

function mapAnnouncement(row: any): Announcement {
  let items: string[] = [];
  try {
    const parsed = JSON.parse(row.items);
    if (Array.isArray(parsed)) {
      items = parsed.filter((item): item is string => typeof item === "string");
    }
  } catch {
    items = [];
  }
  return {
    id: row.id,
    version: row.version,
    title: row.title,
    items,
    // 老数据没有 audience 列值，按「所有人可见」处理。
    audience: row.audience === "internal" ? "internal" : "all",
    publishedAt: Number(row.published_at),
    read: row.read_at != null,
    ...(row.read_at != null ? { readAt: Number(row.read_at) } : {}),
  };
}

/**
 * 提醒中心的公告列表：管理员能看到全部（含内部更新），
 * 普通用户只能看到 audience='all' 的公告。
 */
export function listAnnouncements(
  db: DB,
  userId: string,
  viewerIsAdmin = false,
  limit = 30,
): Announcement[] {
  const rows = db
    .prepare(
      `SELECT a.*, r.read_at
       FROM announcements a
       LEFT JOIN announcement_reads r
         ON r.announcement_id = a.id AND r.user_id = ?
       WHERE a.audience = 'all' OR ? = 1
       ORDER BY a.published_at DESC, a.id DESC
       LIMIT ?`,
    )
    .all(userId, viewerIsAdmin ? 1 : 0, limit) as any[];
  return rows.map(mapAnnouncement);
}

export function countUnreadAnnouncements(db: DB, userId: string): number {
  const row = db
    .prepare(
      `SELECT COUNT(*) AS n FROM announcements a
       WHERE NOT EXISTS (
         SELECT 1 FROM announcement_reads r
         WHERE r.announcement_id = a.id AND r.user_id = ?
       )`,
    )
    .get(userId) as any;
  return Number(row?.n ?? 0);
}

export function createAnnouncement(
  db: DB,
  adminId: string,
  input: { version?: unknown; title?: unknown; items?: unknown; audience?: unknown },
): Announcement {
  if (!isAdminUser(db, adminId)) {
    throw new AppError(403, "只有审核员可以发布更新");
  }
  const version = String(input.version ?? "").trim();
  const title = String(input.title ?? "").trim();
  const rawItems = Array.isArray(input.items) ? input.items : [];
  const items = rawItems
    .map((item) => String(item ?? "").trim())
    .filter(Boolean);
  const rawAudience = input.audience == null ? "all" : String(input.audience).trim();
  const audience: AnnouncementAudience = rawAudience === "" ? "all" : rawAudience as AnnouncementAudience;
  if (audience !== "all" && audience !== "internal") {
    throw new AppError(400, "公告受众不正确");
  }
  if (!version || charLength(version) > ANNOUNCEMENT_VERSION_MAX) {
    throw new AppError(400, `版本号需要 1-${ANNOUNCEMENT_VERSION_MAX} 个字`);
  }
  if (!title || charLength(title) > ANNOUNCEMENT_TITLE_MAX) {
    throw new AppError(400, `标题需要 1-${ANNOUNCEMENT_TITLE_MAX} 个字`);
  }
  if (items.length < 1 || items.length > ANNOUNCEMENT_ITEMS_MAX) {
    throw new AppError(400, `更新内容需要 1-${ANNOUNCEMENT_ITEMS_MAX} 条`);
  }
  if (items.some((item) => charLength(item) > ANNOUNCEMENT_ITEM_MAX)) {
    throw new AppError(400, `每条更新最多 ${ANNOUNCEMENT_ITEM_MAX} 个字`);
  }
  const id = `ann_${randomUUID()}`;
  const now = Date.now();
  db.prepare(
    `INSERT INTO announcements
     (id, version, title, items, audience, created_by, published_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(id, version, title, JSON.stringify(items), audience, adminId, now);
  // 公开公告给发布者自己记已读，避免下次打开铃铛被自己的更新提醒；
  // 内部更新相反，要让管理员自己看到未读红点。
  if (audience === "all") {
    db.prepare(
      `INSERT INTO announcement_reads (announcement_id, user_id, read_at)
       VALUES (?, ?, ?)`,
    ).run(id, adminId, now);
  }
  return {
    id,
    version,
    title,
    items,
    audience,
    publishedAt: now,
    read: audience === "all",
  };
}

export function markAnnouncementRead(
  db: DB,
  userId: string,
  announcementId: string,
): Announcement | null {
  const row = db
    .prepare("SELECT * FROM announcements WHERE id = ?")
    .get(announcementId) as any;
  if (!row) throw new AppError(404, "这条更新不存在");
  const viewerIsAdmin = isAdminUser(db, userId);
  // 内部更新对普通用户不存在，不能通过 id 猜着去标已读。
  if (row.audience === "internal" && !viewerIsAdmin) {
    throw new AppError(404, "这条更新不存在");
  }
  db.prepare(
    `INSERT INTO announcement_reads (announcement_id, user_id, read_at)
     VALUES (?, ?, ?)
     ON CONFLICT(announcement_id, user_id) DO UPDATE SET read_at = excluded.read_at`,
  ).run(announcementId, userId, Date.now());
  const updated = listAnnouncements(db, userId, viewerIsAdmin, 200).find(
    (item) => item.id === announcementId,
  );
  return updated ?? null;
}

export function markAllAnnouncementsRead(db: DB, userId: string): number {
  const now = Date.now();
  // 普通用户只把看得到的公告标为已读，内部更新不写它的已读记录。
  const rows = db
    .prepare(
      "SELECT id FROM announcements WHERE audience = 'all' OR ? = 1",
    )
    .all(isAdminUser(db, userId) ? 1 : 0) as any[];
  const insert = db.prepare(
    `INSERT INTO announcement_reads (announcement_id, user_id, read_at)
     VALUES (?, ?, ?)
     ON CONFLICT(announcement_id, user_id) DO UPDATE SET read_at = excluded.read_at`,
  );
  let marked = 0;
  const existing = new Set(
    (
      db
        .prepare("SELECT announcement_id FROM announcement_reads WHERE user_id = ?")
        .all(userId) as any[]
    ).map((row) => row.announcement_id),
  );
  for (const row of rows) {
    insert.run(row.id, userId, now);
    if (!existing.has(row.id)) marked += 1;
  }
  return marked;
}

// ── Web Push 订阅 ────────────────────────────────────────────

/** 一条浏览器/设备推送订阅；auth_key 存的是订阅里的 auth 密钥（避开 SQL 关键字）。 */
export type PushSubscriptionRecord = {
  id: string;
  userId: string;
  endpoint: string;
  p256dh: string;
  authKey: string;
  createdAt: number;
  updatedAt: number;
};

function mapPushSubscription(row: any): PushSubscriptionRecord {
  return {
    id: row.id,
    userId: row.user_id,
    endpoint: row.endpoint,
    p256dh: row.p256dh,
    authKey: row.auth_key,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

export function listPushSubscriptions(
  db: DB,
  userId: string,
): PushSubscriptionRecord[] {
  const rows = db
    .prepare(
      "SELECT * FROM push_subscriptions WHERE user_id = ? ORDER BY created_at ASC",
    )
    .all(userId) as any[];
  return rows.map(mapPushSubscription);
}

/**
 * 保存（或刷新）一条订阅。同一个 endpoint 再次订阅时只更新密钥和归属用户：
 * 浏览器换账号登录后，来电要推到当前登录的账号上。
 */
export function upsertPushSubscription(
  db: DB,
  userId: string,
  sub: { endpoint: string; keys: { p256dh: string; auth: string } },
): void {
  const endpoint = sub.endpoint.trim();
  const p256dh = sub.keys.p256dh.trim();
  const authKey = sub.keys.auth.trim();
  if (!endpoint || !p256dh || !authKey) {
    throw new AppError(400, "推送订阅信息不完整");
  }
  const now = Date.now();
  const existing = db
    .prepare("SELECT id FROM push_subscriptions WHERE endpoint = ?")
    .get(endpoint) as any;
  if (existing) {
    db.prepare(
      `UPDATE push_subscriptions
          SET user_id = ?, p256dh = ?, auth_key = ?, updated_at = ?
        WHERE id = ?`,
    ).run(userId, p256dh, authKey, now, existing.id);
    return;
  }
  db.prepare(
    `INSERT INTO push_subscriptions
       (id, user_id, endpoint, p256dh, auth_key, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(`push_${randomUUID()}`, userId, endpoint, p256dh, authKey, now, now);
}

export function deletePushSubscriptionByEndpoint(
  db: DB,
  endpoint: string,
  userId?: string,
): number {
  // 传 userId 时只允许注销自己的订阅（HTTP 路由必须传）。
  // 不传 user 是给服务端内部清理用的（例如推送服务返回 410 已失效）。
  const result = userId
    ? db
        .prepare("DELETE FROM push_subscriptions WHERE endpoint = ? AND user_id = ?")
        .run(endpoint.trim(), userId)
    : db.prepare("DELETE FROM push_subscriptions WHERE endpoint = ?").run(endpoint.trim());
  return Number(result.changes ?? 0);
}

export function deletePushSubscriptionById(db: DB, id: string): void {
  db.prepare("DELETE FROM push_subscriptions WHERE id = ?").run(id);
}

function mapReminder(row: any, now = Date.now()): Reminder {
  const repeat: ReminderRepeat = row.repeat === "yearly" ? "yearly" : "none";
  const dueAt = Number(row.due_at);
  const lastFiredAt = row.last_fired_at == null ? undefined : Number(row.last_fired_at);
  return {
    id: row.id,
    title: row.title,
    note: row.note ?? "",
    kind: (row.kind === "anniversary" || row.kind === "birthday"
      ? row.kind
      : "custom") as ReminderKind,
    repeat,
    dueAt,
    nextAt: computeNextAt({ dueAt, repeat, lastFiredAt, now }),
    ...(lastFiredAt ? { lastFiredAt } : {}),
    enabled: Boolean(row.enabled),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

export function listReminders(db: DB, userId: string): Reminder[] {
  const now = Date.now();
  const rows = db
    .prepare("SELECT * FROM reminders WHERE user_id = ? ORDER BY due_at ASC")
    .all(userId) as any[];
  return rows
    .map((row) => mapReminder(row, now))
    .sort((a, b) => a.nextAt - b.nextAt);
}

function getReminderRow(db: DB, userId: string, reminderId: string): any {
  const row = db
    .prepare("SELECT * FROM reminders WHERE id = ? AND user_id = ?")
    .get(reminderId, userId) as any;
  if (!row) throw new AppError(404, "提醒不存在");
  return row;
}

function normalizeReminderInput(input: {
  title?: unknown;
  note?: unknown;
  kind?: unknown;
  repeat?: unknown;
  dueAt?: unknown;
}): {
  title: string;
  note: string;
  kind: ReminderKind;
  repeat: ReminderRepeat;
  dueAt: number;
} {
  const title = String(input.title ?? "").trim();
  const note = String(input.note ?? "").trim();
  const kind: ReminderKind =
    input.kind === "anniversary" || input.kind === "birthday"
      ? input.kind
      : "custom";
  const repeat: ReminderRepeat = input.repeat === "yearly" ? "yearly" : "none";
  const dueAt = Number(input.dueAt ?? NaN);
  if (!title || charLength(title) > REMINDER_TITLE_MAX) {
    throw new AppError(400, `提醒标题需要 1-${REMINDER_TITLE_MAX} 个字`);
  }
  if (charLength(note) > REMINDER_NOTE_MAX) {
    throw new AppError(400, `备注最多 ${REMINDER_NOTE_MAX} 个字`);
  }
  if (!Number.isFinite(dueAt)) {
    throw new AppError(400, "提醒时间不正确");
  }
  const now = Date.now();
  if (dueAt < now - REMINDER_PAST_GRACE_MS) {
    throw new AppError(400, "提醒时间不能是过去");
  }
  if (dueAt > now + REMINDER_MAX_AHEAD_MS) {
    throw new AppError(400, "提醒时间最多设到 10 年后");
  }
  return { title, note, kind, repeat, dueAt: Math.floor(dueAt) };
}

export function createReminder(
  db: DB,
  userId: string,
  input: {
    title?: unknown;
    note?: unknown;
    kind?: unknown;
    repeat?: unknown;
    dueAt?: unknown;
  },
): Reminder {
  const normalized = normalizeReminderInput(input);
  const now = Date.now();
  const id = `rem_${randomUUID()}`;
  db.prepare(
    `INSERT INTO reminders
     (id, user_id, title, note, kind, repeat, due_at, enabled, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
  ).run(
    id,
    userId,
    normalized.title,
    normalized.note,
    normalized.kind,
    normalized.repeat,
    normalized.dueAt,
    now,
    now,
  );
  return mapReminder(getReminderRow(db, userId, id), now);
}

export function updateReminder(
  db: DB,
  userId: string,
  reminderId: string,
  input: {
    title?: unknown;
    note?: unknown;
    kind?: unknown;
    repeat?: unknown;
    dueAt?: unknown;
    enabled?: unknown;
  },
): Reminder {
  const existing = getReminderRow(db, userId, reminderId);
  const normalized = normalizeReminderInput({
    title: input.title ?? existing.title,
    note: input.note ?? existing.note,
    kind: input.kind ?? existing.kind,
    repeat: input.repeat ?? existing.repeat,
    dueAt: input.dueAt ?? existing.due_at,
  });
  const enabled =
    input.enabled === undefined ? Boolean(existing.enabled) : Boolean(input.enabled);
  const timeChanged =
    normalized.dueAt !== Number(existing.due_at) ||
    normalized.repeat !== existing.repeat;
  db.prepare(
    `UPDATE reminders
     SET title = ?, note = ?, kind = ?, repeat = ?, due_at = ?, enabled = ?,
         last_fired_at = ?, updated_at = ?
     WHERE id = ? AND user_id = ?`,
  ).run(
    normalized.title,
    normalized.note,
    normalized.kind,
    normalized.repeat,
    normalized.dueAt,
    enabled ? 1 : 0,
    timeChanged ? null : existing.last_fired_at,
    Date.now(),
    reminderId,
    userId,
  );
  return mapReminder(getReminderRow(db, userId, reminderId));
}

export function deleteReminder(
  db: DB,
  userId: string,
  reminderId: string,
): { ok: true } {
  getReminderRow(db, userId, reminderId);
  db.prepare("DELETE FROM reminders WHERE id = ? AND user_id = ?").run(
    reminderId,
    userId,
  );
  return { ok: true };
}

/**
 * 客户端弹出系统通知后回报一次，避免多个窗口/多次轮询重复提醒。
 * occurrence 必须等于服务端算出的 nextAt，防止旧页面把顺延后的提醒重复标记。
 */
export function markReminderFired(
  db: DB,
  userId: string,
  reminderId: string,
  occurrence: unknown,
): Reminder {
  const row = getReminderRow(db, userId, reminderId);
  const now = Date.now();
  const current = mapReminder(row, now);
  const at = Number(occurrence);
  if (!Number.isFinite(at)) throw new AppError(400, "提醒时间不正确");
  if (current.lastFiredAt && current.lastFiredAt >= current.nextAt) {
    return current;
  }
  if (Math.abs(at - current.nextAt) > 2000) {
    throw new AppError(400, "提醒已经更新，请刷新后再试");
  }
  if (current.nextAt > now + 2000) {
    throw new AppError(400, "还没到提醒时间");
  }
  db.prepare(
    "UPDATE reminders SET last_fired_at = ?, updated_at = ? WHERE id = ? AND user_id = ?",
  ).run(current.nextAt, now, reminderId, userId);
  return mapReminder(getReminderRow(db, userId, reminderId), now);
}

export function getReminderCenter(db: DB, userId: string): ReminderCenter {
  const now = Date.now();
  // 内部更新只有管理员能看到；普通用户的更新计数也不能包含它们。
  const announcements = listAnnouncements(db, userId, isAdminUser(db, userId), 30);
  const reminders = listReminders(db, userId);
  const conversations = listConversations(db, userId);
  const priority: PriorityConversation[] = conversations
    .filter((conversation) => conversation.priority)
    .map((conversation) => ({
      conversationId: conversation.id,
      peer: conversation.peer,
      kind: conversation.kind,
      unreadCount: conversation.unreadCount,
      lastMessage: conversation.lastMessage,
    }));
  const updates = announcements.filter((announcement) => !announcement.read).length;
  const due = reminders.filter((reminder) => isReminderDue(reminder, now)).length;
  const priorityUnread = priority.reduce(
    (sum, item) => sum + item.unreadCount,
    0,
  );
  const couple = getCoupleState(db, userId);
  const anniversaryReminder = reminders.find(
    (reminder) => reminder.kind === "anniversary" && reminder.enabled,
  );
  const anniversaryDate = couple.active ? couple.anniversary : undefined;
  const nextAt = anniversaryDate
    ? nextAnniversaryAt(anniversaryDate, now) ?? undefined
    : undefined;
  return {
    announcements,
    reminders,
    priority,
    counts: {
      updates,
      reminders: due,
      priority: priorityUnread,
      total: updates + due + priorityUnread,
    },
    anniversary: {
      active: Boolean(couple.active && anniversaryDate),
      ...(anniversaryDate ? { date: anniversaryDate } : {}),
      ...(nextAt ? { nextAt } : {}),
      ...(couple.days ? { days: couple.days } : {}),
      ...(couple.partner?.name ? { partnerName: couple.partner.name } : {}),
      ...(anniversaryReminder ? { reminderId: anniversaryReminder.id } : {}),
    },
  };
}


export function getBootstrap(db: DB, userId: string): Bootstrap {
  const me = getUserById(db, userId);
  if (!me) throw new AppError(401, "用户不存在");
  return {
    me,
    conversations: listConversations(db, userId),
    relationships: listRelationshipStates(db, userId),
    couple: getCoupleState(db, userId),
    customModes: listCustomRelationshipModes(db, userId),
    // 换机 / 新设备登录自动恢复的载体：关系档案跟着账号走，随 bootstrap 下发。
    archives: listRelationshipArchives(db, userId),
    // 「不显示」的会话也跟着账号走，多设备一致。
    hiddenConversationIds: listHiddenConversationIds(db, userId),
    onlineUserIds: [],
  };
}

/**
 * 读消息前的统一校验：会话存在、是成员。
 * 拉黑不再影响读取：微信式单向拉黑下双方会话保留、历史可读可搜，
 * 只是被拉黑者不能再发消息（发送侧的校验在 createMessage 里）。
 */
function assertConversationReadable(
  db: DB,
  conversationId: string,
  userId: string,
): void {
  const conversation = getConversation(db, conversationId);
  if (!conversation) throw new AppError(404, "会话不存在");
  if (!isMember(db, conversationId, userId)) {
    throw new AppError(403, "你不在这个会话里");
  }
}

/** 客户端一次最多拉 100 条；聊天记录向上翻页时按这个上限循环。 */
export const MESSAGE_PAGE_MAX = 100;

/** 读某个成员本人的清空水位（cleared_seq）；不是成员或没清空过都按 0 处理。 */
function memberClearedSeq(
  db: DB,
  conversationId: string,
  userId: string,
): number {
  const row = db
    .prepare(
      "SELECT cleared_seq FROM conversation_members WHERE conversation_id = ? AND user_id = ?",
    )
    .get(conversationId, userId) as any;
  return Number(row?.cleared_seq ?? 0);
}

/**
 * 读最近一页消息（按 seq 升序返回）。
 * 带 before 游标时取这个 seq 之前的一页，用于聊天记录向上翻页；
 * hasMore 表示游标更早的位置还有消息。
 */
export function getMessages(
  db: DB,
  conversationId: string,
  userId: string,
  before?: number,
  limit = MESSAGE_PAGE_MAX,
): { messages: Message[]; hasMore: boolean } {
  assertConversationReadable(db, conversationId, userId);
  // 清空聊天记录只清自己的视图：本人对 seq <= cleared_seq 的消息不可见。
  const clearedSeq = memberClearedSeq(db, conversationId, userId);
  const size = Number.isFinite(limit)
    ? Math.min(Math.max(Math.floor(limit), 1), MESSAGE_PAGE_MAX)
    : MESSAGE_PAGE_MAX;
  const cursor = Number.isFinite(before) ? before : undefined;
  // 多取一条判断「前面还有没有」；多出来的那条不返回，避免客户端误判。
  // 「仅自己删除」的消息在 SQL 层就排除掉，未读数用的是 seq 差值，不受影响。
  const rows = (
    cursor
      ? db
          .prepare(
            `SELECT * FROM messages
             WHERE conversation_id = ? AND seq < ? AND seq > ?
               AND id NOT IN (SELECT message_id FROM message_deletions WHERE user_id = ?)
             ORDER BY seq DESC LIMIT ?`,
          )
          .all(conversationId, cursor, clearedSeq, userId, size + 1)
      : db
          .prepare(
            `SELECT * FROM messages
             WHERE conversation_id = ? AND seq > ?
               AND id NOT IN (SELECT message_id FROM message_deletions WHERE user_id = ?)
             ORDER BY seq DESC LIMIT ?`,
          )
          .all(conversationId, clearedSeq, userId, size + 1)
  ) as any[];
  const hasMore = rows.length > size;
  const page = hasMore ? rows.slice(0, size) : rows;
  return {
    messages: hydrateMessages(db, conversationId, userId, page.reverse().map(mapMessage)),
    hasMore,
  };
}

/**
 * 断线重连补拉：取 seq 大于游标的消息，按 seq 升序返回。
 * 和 getMessages 共用成员鉴权；上限同样 100 条，客户端循环拉到没有更多为止。
 */
export function getMessagesAfter(
  db: DB,
  conversationId: string,
  userId: string,
  afterSeq: number,
  limit = 100,
): Message[] {
  assertConversationReadable(db, conversationId, userId);
  const size = Number.isFinite(limit)
    ? Math.min(Math.max(Math.floor(limit), 1), 100)
    : 100;
  // 断线重连补拉不能把本人清空过的消息再补回来：游标至少从清空水位开始。
  const requested = Number.isFinite(afterSeq) ? Math.max(0, Math.floor(afterSeq)) : 0;
  const cursor = Math.max(requested, memberClearedSeq(db, conversationId, userId));
  const rows = db
    .prepare(
      `SELECT * FROM messages
       WHERE conversation_id = ? AND seq > ?
         AND id NOT IN (SELECT message_id FROM message_deletions WHERE user_id = ?)
       ORDER BY seq ASC LIMIT ?`,
    )
    .all(conversationId, cursor, userId, size) as any[];
  return hydrateMessages(db, conversationId, userId, rows.map(mapMessage));
}

export function getMessageById(
  db: DB,
  messageId: string,
  viewerId: string,
): Message | null {
  const row = db
    .prepare("SELECT * FROM messages WHERE id = ?")
    .get(messageId) as any;
  if (!row) return null;
  return hydrateMessages(db, row.conversation_id, viewerId, [mapMessage(row)])[0] ?? null;
}

/* ══════════════════ P1：消息读取聚合（引用 / 回应 / 编辑 / 收藏 / 投票） ══════════════════ */

/** 引用条里正文最多留多少字，太长就用省略号收掉。 */
const REPLY_PREVIEW_MAX = 90;

/** 把一条消息的正文压成「引用条」能显示的一行摘要。 */
export function replyPreviewOf(type: MessageType, content: string): string {
  const oneLine = content.replace(/\s+/g, " ").trim();
  switch (type) {
    case "image":
      return "[图片]";
    case "voice":
      return "[语音]";
    case "file": {
      const name = parseFileContentName(content);
      return name ? `[文件] ${name}` : "[文件]";
    }
    case "sticker":
      return "[表情]";
    case "poll":
      return "[投票]";
    case "call":
      return "[通话]";
    case "chat_record":
      return "[聊天记录]";
    case "gift":
      return "[礼物]";
    case "poke":
      // 拍一拍不是文本消息：引用 / 搜索 / 通知摘要统一显示 [拍一拍]。
      return POKE_PREVIEW_TEXT;
    case "system":
      return "[系统消息]";
    default:
      return Array.from(oneLine).slice(0, REPLY_PREVIEW_MAX).join("");
  }
}

function parseFileContentName(content: string): string | null {
  try {
    const parsed = JSON.parse(content) as { name?: unknown };
    return typeof parsed?.name === "string" ? parsed.name : null;
  } catch {
    return null;
  }
}

export function parsePollId(content: string): string | null {
  try {
    const parsed = JSON.parse(content) as { pollId?: unknown };
    return typeof parsed?.pollId === "string" ? parsed.pollId : null;
  } catch {
    return null;
  }
}

/**
 * 给一页消息统一补上引用、表情回应、编辑标记、收藏状态和投票数据。
 * 全部用「一次查询取整页」的批量方式，消息再多也只有固定几条 SQL。
 */
export function hydrateMessages(
  db: DB,
  conversationId: string,
  viewerId: string,
  messages: Message[],
): Message[] {
  if (!messages.length) return messages;
  const withTranscripts = attachTranscripts(db, messages);
  const ids = withTranscripts.map((message) => message.id);
  const placeholders = ids.map(() => "?").join(",");

  // 引用：把被引用消息当前是否已撤回查出来。
  const replyIds = [
    ...new Set(
      withTranscripts
        .map((message) => message.replyTo?.messageId)
        .filter((id): id is string => Boolean(id)),
    ),
  ];
  const recalledReplyIds = new Set<string>();
  if (replyIds.length) {
    const rows = db
      .prepare(
        `SELECT id FROM messages
         WHERE recalled_at IS NOT NULL AND id IN (${replyIds.map(() => "?").join(",")})`,
      )
      .all(...replyIds) as any[];
    for (const row of rows) recalledReplyIds.add(row.id);
  }

  // 表情回应：一次取整页。
  const reactionRows = db
    .prepare(
      `SELECT message_id, user_id, emoji FROM message_reactions
       WHERE message_id IN (${placeholders})
       ORDER BY created_at ASC`,
    )
    .all(...ids) as any[];
  const reactionsByMessage = new Map<string, Map<string, string[]>>();
  for (const row of reactionRows) {
    let byEmoji = reactionsByMessage.get(row.message_id);
    if (!byEmoji) {
      byEmoji = new Map();
      reactionsByMessage.set(row.message_id, byEmoji);
    }
    const list = byEmoji.get(row.emoji) ?? [];
    list.push(row.user_id);
    byEmoji.set(row.emoji, list);
  }

  // 收藏：只看当前用户。
  const favoriteRows = db
    .prepare(
      `SELECT message_id FROM message_favorites
       WHERE user_id = ? AND message_id IN (${placeholders})`,
    )
    .all(viewerId, ...ids) as any[];
  const favorites = new Set<string>(favoriteRows.map((row) => row.message_id));

  // 投票：一条消息一个投票。
  const pollIds = new Map<string, string>();
  for (const message of withTranscripts) {
    if (message.type !== "poll") continue;
    const pollId = parsePollId(message.content);
    if (pollId) pollIds.set(message.id, pollId);
  }
  const pollStates = new Map<string, PollState>();
  for (const [messageId, pollId] of pollIds) {
    const state = getPollState(db, pollId, viewerId, conversationId);
    if (state) pollStates.set(messageId, state);
  }

  return withTranscripts.map((message) => {
    const next: Message = { ...message };
    if (next.replyTo && recalledReplyIds.has(next.replyTo.messageId)) {
      next.replyTo = { ...next.replyTo, recalled: true, preview: "" };
    }
    const byEmoji = reactionsByMessage.get(message.id);
    if (byEmoji?.size) {
      next.reactions = [...byEmoji.entries()]
        .map(([emoji, userIds]) => ({
          emoji,
          count: userIds.length,
          mine: userIds.includes(viewerId),
          userIds: userIds.slice(0, REACTION_NAMES_MAX),
        }))
        .sort((a, b) => b.count - a.count || a.emoji.localeCompare(b.emoji));
    }
    if (favorites.has(message.id)) next.favorited = true;
    const poll = pollStates.get(message.id);
    if (poll) next.poll = poll;
    return next;
  });
}

/* ══════════════════ P1：投票状态 ══════════════════ */

/** 读取一个投票的完整状态（含票数、我投了哪些）。投票不存在返回 null。 */
export function getPollState(
  db: DB,
  pollId: string,
  viewerId: string,
  conversationId?: string,
): PollState | null {
  const row = db.prepare("SELECT * FROM polls WHERE id = ?").get(pollId) as any;
  if (!row) return null;
  if (conversationId && row.conversation_id !== conversationId) return null;
  if (!isMember(db, row.conversation_id, viewerId)) return null;

  let options: PollOption[] = [];
  try {
    options = JSON.parse(row.options) as PollOption[];
  } catch {
    options = [];
  }
  const multi = Boolean(row.multi);
  const anonymous = Boolean(row.anonymous);

  const voteRows = db
    .prepare("SELECT option_id, user_id FROM poll_votes WHERE poll_id = ?")
    .all(pollId) as any[];
  const namesById = new Map<string, string>();
  if (voteRows.length && !anonymous) {
    const userIds = [...new Set(voteRows.map((vote) => vote.user_id))];
    const users = db
      .prepare(
        `SELECT id, name FROM users WHERE id IN (${userIds.map(() => "?").join(",")})`,
      )
      .all(...userIds) as any[];
    for (const user of users) namesById.set(user.id, user.name);
  }

  const myOptionIds = voteRows
    .filter((vote) => vote.user_id === viewerId)
    .map((vote) => vote.option_id);

  const result: PollOptionResult[] = options.map((option) => {
    const voters = voteRows.filter((vote) => vote.option_id === option.id);
    return {
      id: option.id,
      text: option.text,
      votes: voters.length,
      mine: voters.some((vote) => vote.user_id === viewerId),
      voters: voters.map((vote) => namesById.get(vote.user_id) ?? "成员"),
    };
  });

  return {
    id: row.id,
    conversationId: row.conversation_id,
    creatorId: row.creator_id,
    question: row.question,
    options: result,
    multi,
    anonymous,
    ...(row.closed_at ? { closedAt: Number(row.closed_at) } : {}),
    createdAt: Number(row.created_at),
    voterCount: new Set(voteRows.map((vote) => vote.user_id)).size,
    totalVotes: voteRows.length,
    myOptionIds,
  };
}

/** 建投票；调用方负责把返回的 pollId 当成一条 poll 消息发出去。 */
export function createPoll(
  db: DB,
  conversationId: string,
  creatorId: string,
  input: { question: unknown; options: unknown; multi?: unknown; anonymous?: unknown },
): PollState {
  assertConversationReadable(db, conversationId, creatorId);
  const question = normalizePollQuestion(input.question);
  if (!question) throw new AppError(400, "投票题目不能为空");
  const options = normalizePollOptions(input.options);
  if (!options) {
    throw new AppError(400, `投票选项需要 ${POLL_OPTIONS_MIN}～${POLL_OPTIONS_MAX} 个且不能重复`);
  }
  const activeRow = db
    .prepare(
      "SELECT COUNT(*) AS n FROM polls WHERE conversation_id = ? AND closed_at IS NULL",
    )
    .get(conversationId) as any;
  if (Number(activeRow?.n ?? 0) >= POLL_ACTIVE_MAX) {
    throw new AppError(400, "这个会话进行中的投票太多了，先关掉几个");
  }
  const id = `p_${randomUUID()}`;
  const now = Date.now();
  db.prepare(
    `INSERT INTO polls
     (id, conversation_id, creator_id, question, options, multi, anonymous, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    conversationId,
    creatorId,
    question,
    JSON.stringify(options),
    input.multi ? 1 : 0,
    input.anonymous ? 1 : 0,
    now,
  );
  return getPollState(db, id, creatorId)!;
}

/**
 * 投票/改票。
 * - 单选：投一个选项会顶掉之前的选项；
 * - 多选：每个选项独立开关；
 * - 已关闭的投票不能再投。
 */
export function votePoll(
  db: DB,
  messageId: string,
  userId: string,
  optionIds: string[],
): PollState {
  const row = db
    .prepare("SELECT * FROM messages WHERE id = ? AND type = 'poll'")
    .get(messageId) as any;
  if (!row) throw new AppError(404, "投票不存在");
  const conversationId = row.conversation_id as string;
  if (!isMember(db, conversationId, userId)) {
    throw new AppError(403, "你不在这个会话里");
  }
  const pollId = parsePollId(row.content);
  if (!pollId) throw new AppError(404, "投票不存在");
  const poll = db.prepare("SELECT * FROM polls WHERE id = ?").get(pollId) as any;
  if (!poll) throw new AppError(404, "投票不存在");
  if (poll.closed_at) throw new AppError(400, "投票已经结束");

  const options = JSON.parse(poll.options) as PollOption[];
  const allowed = new Set(options.map((option) => option.id));
  const requested = [...new Set(optionIds.map((id) => String(id)))].filter((id) =>
    allowed.has(id),
  );
  if (!requested.length) throw new AppError(400, "请选择一个选项");
  const multi = Boolean(poll.multi);
  if (!multi && requested.length > 1) {
    throw new AppError(400, "这个投票只能选一个");
  }

  const now = Date.now();
  db.exec("BEGIN IMMEDIATE");
  try {
    if (!multi) {
      // 单选：先清空这个人在本投票下的所有票，再写新的，等于「改票」。
      db.prepare("DELETE FROM poll_votes WHERE poll_id = ? AND user_id = ?").run(
        pollId,
        userId,
      );
    }
    const insert = db.prepare(
      "INSERT OR IGNORE INTO poll_votes (poll_id, option_id, user_id, created_at) VALUES (?, ?, ?, ?)",
    );
    for (const optionId of requested) insert.run(pollId, optionId, userId, now);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  return getPollState(db, pollId, userId)!;
}

/** 撤销自己在某个选项上的票（多选里取消勾选）。 */
export function unvotePoll(
  db: DB,
  messageId: string,
  userId: string,
  optionId: string,
): PollState {
  const row = db
    .prepare("SELECT * FROM messages WHERE id = ? AND type = 'poll'")
    .get(messageId) as any;
  if (!row) throw new AppError(404, "投票不存在");
  const conversationId = row.conversation_id as string;
  if (!isMember(db, conversationId, userId)) {
    throw new AppError(403, "你不在这个会话里");
  }
  const pollId = parsePollId(row.content);
  if (!pollId) throw new AppError(404, "投票不存在");
  const poll = db.prepare("SELECT * FROM polls WHERE id = ?").get(pollId) as any;
  if (!poll) throw new AppError(404, "投票不存在");
  if (poll.closed_at) throw new AppError(400, "投票已经结束");
  db.prepare(
    "DELETE FROM poll_votes WHERE poll_id = ? AND option_id = ? AND user_id = ?",
  ).run(pollId, String(optionId), userId);
  return getPollState(db, pollId, userId)!;
}

/** 结束投票：发起人或群主可以提前结束。 */
export function closePoll(
  db: DB,
  messageId: string,
  userId: string,
): PollState {
  const row = db
    .prepare("SELECT * FROM messages WHERE id = ? AND type = 'poll'")
    .get(messageId) as any;
  if (!row) throw new AppError(404, "投票不存在");
  const conversationId = row.conversation_id as string;
  if (!isMember(db, conversationId, userId)) {
    throw new AppError(403, "你不在这个会话里");
  }
  const pollId = parsePollId(row.content);
  if (!pollId) throw new AppError(404, "投票不存在");
  const poll = db.prepare("SELECT * FROM polls WHERE id = ?").get(pollId) as any;
  if (!poll) throw new AppError(404, "投票不存在");
  if (poll.closed_at) return getPollState(db, pollId, userId)!;
  const isOwner = poll.creator_id === userId;
  const memberRow = db
    .prepare(
      "SELECT role FROM conversation_members WHERE conversation_id = ? AND user_id = ?",
    )
    .get(conversationId, userId) as any;
  if (!isOwner && memberRow?.role !== "owner") {
    throw new AppError(403, "只有发起人或群主可以结束投票");
  }
  db.prepare("UPDATE polls SET closed_at = ? WHERE id = ?").run(Date.now(), pollId);
  return getPollState(db, pollId, userId)!;
}

/**
 * 双向判断：a 和 b 之间是否存在任意方向的拉黑。
 * 朋友圈可见性、附近的人、关系绑定、打招呼仍然用它做双向隐藏；
 * 单聊收发 / 通话 / 回应 / 编辑改用下面的 hasBlocked 做单向判断。
 */
export function isBlockedBetween(db: DB, a: string, b: string): boolean {
  const row = db
    .prepare(
      `SELECT 1 AS ok FROM blocks
       WHERE (user_id = ? AND blocked_id = ?)
          OR (user_id = ? AND blocked_id = ?)
       LIMIT 1`,
    )
    .get(a, b, b, a) as any;
  return Boolean(row?.ok);
}

/**
 * 单向判断：userId 是否拉黑了 targetId。
 * 微信式拉黑只拦「被拉黑者 → 拉黑者」这个方向：
 * 拉黑者仍然可以给对方发消息、通话，被拉黑者不能。
 */
export function hasBlocked(db: DB, userId: string, targetId: string): boolean {
  if (!userId || !targetId) return false;
  const row = db
    .prepare(
      "SELECT 1 AS ok FROM blocks WHERE user_id = ? AND blocked_id = ? LIMIT 1",
    )
    .get(userId, targetId) as any;
  return Boolean(row?.ok);
}

export function getMedia(db: DB, mediaId: string): MediaRecord | null {
  const row = db
    .prepare("SELECT * FROM media WHERE id = ?")
    .get(mediaId) as any;
  if (!row) return null;
  return {
    id: row.id,
    ownerId: row.owner_id,
    conversationId: row.conversation_id,
    mime: row.mime,
    size: Number(row.size),
    path: row.file_path,
    createdAt: Number(row.created_at),
  };
}

export function createMedia(
  db: DB,
  ownerId: string,
  conversationId: string,
  mime: string,
  size: number,
  filePath: string,
  /** 指定 id（转发复制媒体时文件名已经按这个 id 生成，避免再随机一个新的）。 */
  id: string = `media_${randomUUID()}`,
): MediaRecord {
  const createdAt = Date.now();
  db.prepare(
    `INSERT INTO media
     (id, owner_id, conversation_id, mime, size, file_path, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(id, ownerId, conversationId, mime, size, filePath, createdAt);
  return { id, ownerId, conversationId, mime, size, path: filePath, createdAt };
}

export function listMediaByOwner(db: DB, ownerId: string): MediaRecord[] {
  const rows = db
    .prepare("SELECT * FROM media WHERE owner_id = ?")
    .all(ownerId) as any[];
  return rows.map((row) => ({
    id: row.id,
    ownerId: row.owner_id,
    conversationId: row.conversation_id,
    mime: row.mime,
    size: Number(row.size),
    path: row.file_path,
    createdAt: Number(row.created_at),
  }));
}

// ---------- 大文件分片上传 ----------

export type UploadSessionRecord = {
  id: string;
  ownerId: string;
  conversationId: string;
  /** 已清洗的文件名（只用于展示和下载，不参与路径拼接）。 */
  name: string;
  mime: string;
  size: number;
  chunkSize: number;
  status: "open" | "completed";
  mediaId: string | null;
  createdAt: number;
  updatedAt: number;
};

export type UploadChunkRecord = {
  index: number;
  size: number;
  createdAt: number;
};

function mapUploadSession(row: any): UploadSessionRecord {
  return {
    id: String(row.id),
    ownerId: String(row.owner_id),
    conversationId: String(row.conversation_id),
    name: String(row.name),
    mime: String(row.mime),
    size: Number(row.size),
    chunkSize: Number(row.chunk_size),
    status: row.status === "completed" ? "completed" : "open",
    mediaId: row.media_id == null ? null : String(row.media_id),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

export function createUploadSession(
  db: DB,
  input: {
    ownerId: string;
    conversationId: string;
    name: string;
    mime: string;
    size: number;
    chunkSize: number;
  },
): UploadSessionRecord {
  const id = `up_${randomUUID()}`;
  const now = Date.now();
  db.prepare(
    `INSERT INTO upload_sessions
       (id, owner_id, conversation_id, name, mime, size, chunk_size,
        status, media_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'open', NULL, ?, ?)`,
  ).run(
    id,
    input.ownerId,
    input.conversationId,
    input.name,
    input.mime,
    input.size,
    input.chunkSize,
    now,
    now,
  );
  return {
    id,
    ownerId: input.ownerId,
    conversationId: input.conversationId,
    name: input.name,
    mime: input.mime,
    size: input.size,
    chunkSize: input.chunkSize,
    status: "open",
    mediaId: null,
    createdAt: now,
    updatedAt: now,
  };
}

export function getUploadSession(
  db: DB,
  uploadId: string,
): UploadSessionRecord | null {
  const row = db
    .prepare("SELECT * FROM upload_sessions WHERE id = ?")
    .get(uploadId) as any;
  return row ? mapUploadSession(row) : null;
}

/** 已收到的分片（按 index 升序）；complete 时用它校验是否齐全。 */
export function listUploadChunks(db: DB, uploadId: string): UploadChunkRecord[] {
  const rows = db
    .prepare(
      `SELECT chunk_index, size, created_at FROM upload_chunks
       WHERE upload_id = ? ORDER BY chunk_index ASC`,
    )
    .all(uploadId) as any[];
  return rows.map((row) => ({
    index: Number(row.chunk_index),
    size: Number(row.size),
    createdAt: Number(row.created_at),
  }));
}

/** 重复 PUT 同一个分片时覆盖旧记录（幂等），同时刷新会话的 updated_at 续期。 */
export function upsertUploadChunk(
  db: DB,
  uploadId: string,
  index: number,
  size: number,
): void {
  const now = Date.now();
  db.prepare(
    `INSERT INTO upload_chunks (upload_id, chunk_index, size, created_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(upload_id, chunk_index) DO UPDATE SET
       size = excluded.size,
       created_at = excluded.created_at`,
  ).run(uploadId, index, size, now);
  db.prepare("UPDATE upload_sessions SET updated_at = ? WHERE id = ?").run(
    now,
    uploadId,
  );
}

/**
 * 标记完成。返回 false 表示这个会话已经被别的请求先标记过了
 * （并发 complete 时后到的一方据此回退，避免重复创建 media）。
 */
export function markUploadCompleted(
  db: DB,
  uploadId: string,
  mediaId: string,
): boolean {
  const result = db
    .prepare(
      `UPDATE upload_sessions
       SET status = 'completed', media_id = ?, updated_at = ?
       WHERE id = ? AND status = 'open'`,
    )
    .run(mediaId, Date.now(), uploadId);
  return Number(result.changes) > 0;
}

export function deleteUploadSession(db: DB, uploadId: string): void {
  db.prepare("DELETE FROM upload_sessions WHERE id = ?").run(uploadId);
}

/**
 * 账号已占用的聊天媒体总字节数（兼容旧调用；新代码请用 sumAccountStorageBytes）。
 * 注意：这里包含文件传输助手的媒体，不用于配额判断。
 */
export function sumMediaBytesByOwner(db: DB, ownerId: string): number {
  const row = db
    .prepare("SELECT COALESCE(SUM(size), 0) AS total FROM media WHERE owner_id = ?")
    .get(ownerId) as any;
  return Number(row?.total ?? 0);
}

/**
 * 账号已占用的配额字节：普通会话聊天媒体 + 朋友圈媒体 + 还没 complete 的分片上传会话。
 *
 * 文件传输助手的媒体不计入配额：它不设单文件上限，只受服务器磁盘剩余空间约束
 * （见 shared/fileTransfer.ts 的 MAX_ACCOUNT_MEDIA_BYTES 注释）。用 LEFT JOIN 兼容
 * 老库里 conversations.kind 为空的行，按普通会话计入。
 *
 * 以前配额只在「分片 init」按 media 行算，于是可以连开多个大文件的在途会话把 5GB
 * 配额瞬间放大到 6GB+；单请求媒体和朋友圈媒体则完全绕过配额（LOG-04）。
 */
export function sumAccountStorageBytes(db: DB, ownerId: string): number {
  const media = db
    .prepare(
      `SELECT COALESCE(SUM(m.size), 0) AS total
       FROM media m
       LEFT JOIN conversations c ON c.id = m.conversation_id
       WHERE m.owner_id = ? AND COALESCE(c.kind, 'direct') != 'assistant'`,
    )
    .get(ownerId) as any;
  const moments = db
    .prepare(
      "SELECT COALESCE(SUM(size), 0) AS total FROM moment_media WHERE owner_id = ?",
    )
    .get(ownerId) as any;
  const pending = db
    .prepare(
      `SELECT COALESCE(SUM(s.size), 0) AS total
       FROM upload_sessions s
       LEFT JOIN conversations c ON c.id = s.conversation_id
       WHERE s.owner_id = ? AND s.status = 'open'
         AND COALESCE(c.kind, 'direct') != 'assistant'`,
    )
    .get(ownerId) as any;
  return (
    Number(media?.total ?? 0) +
    Number(moments?.total ?? 0) +
    Number(pending?.total ?? 0)
  );
}

/**
 * 最近还在活动的未完成上传会话，按「还剩多少字节要写」求和。
 *
 * 为什么要算 remaining 而不是直接 SUM(size)：已写入的分片已经占在磁盘上，
 * 用 full size 会重复计算，把本来还放得下的后续上传误拒。这里用 size − 已上传
 * 分片之和，正好等于这些会话未来还要占用的空间。
 *
 * 只看最近 ACTIVE_UPLOAD_WINDOW_MS 内更新过的会话：页面刷新/关闭后客户端拿不回
 * File，会话不会再写入；超过窗口就不该继续挡住新上传（真被 API 恢复时，分片路由
 * 还有逐片磁盘检查兜底）。
 */
export const ACTIVE_UPLOAD_WINDOW_MS = 10 * 60 * 1000;

export function sumActiveUploadRemainingBytes(
  db: DB,
  activeSince: number,
): number {
  const row = db
    .prepare(
      `SELECT COALESCE(SUM(MAX(s.size - COALESCE(u.uploaded, 0), 0)), 0) AS total
       FROM upload_sessions s
       LEFT JOIN (
         SELECT upload_id, COALESCE(SUM(size), 0) AS uploaded
         FROM upload_chunks
         GROUP BY upload_id
       ) u ON u.upload_id = s.id
       WHERE s.status = 'open' AND s.updated_at >= ?`,
    )
    .get(activeSince) as any;
  return Number(row?.total ?? 0);
}

/**
 * 清理过期未完成的分片上传会话，返回被删掉的 upload id 列表；
 * 数据库不负责删临时文件，调用方（uploads.ts）按 id 删 `<mediaDir>/uploads/<id>`。
 */
export function cleanupExpiredUploadSessions(db: DB, now: number): string[] {
  const cutoff = now - UPLOAD_SESSION_TTL_MS;
  const rows = db
    .prepare(
      `SELECT id FROM upload_sessions
       WHERE status = 'open' AND updated_at < ?`,
    )
    .all(cutoff) as any[];
  const ids = rows.map((row) => String(row.id));
  if (!ids.length) return [];
  const placeholders = ids.map(() => "?").join(", ");
  db.prepare(`DELETE FROM upload_sessions WHERE id IN (${placeholders})`).run(
    ...ids,
  );
  return ids;
}

export function getTranscript(db: DB, mediaId: string): MediaTranscript | null {
  const row = db
    .prepare("SELECT * FROM media_transcripts WHERE media_id = ?")
    .get(mediaId) as any;
  return row ? mapTranscript(row) : null;
}

function mapTranscript(row: any): MediaTranscript {
  return {
    mediaId: row.media_id,
    text: String(row.text ?? ""),
    lang: String(row.lang ?? "zh-CN"),
    engine: String(row.engine ?? ""),
    durationMs: row.duration_ms == null ? undefined : Number(row.duration_ms),
    updatedAt: Number(row.updated_at),
  };
}

/** 写/覆盖一条语音转写结果（同一 mediaId 只保留最新一份）。 */
export function saveTranscript(
  db: DB,
  input: {
    mediaId: string;
    text: string;
    lang: string;
    engine: string;
    durationMs?: number;
  },
): MediaTranscript {
  const now = Date.now();
  db.prepare(
    `INSERT INTO media_transcripts
       (media_id, text, lang, engine, duration_ms, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(media_id) DO UPDATE SET
       text = excluded.text,
       lang = excluded.lang,
       engine = excluded.engine,
       duration_ms = excluded.duration_ms,
       updated_at = excluded.updated_at`,
  ).run(
    input.mediaId,
    input.text,
    input.lang,
    input.engine,
    input.durationMs ?? null,
    now,
    now,
  );
  return {
    mediaId: input.mediaId,
    text: input.text,
    lang: input.lang,
    engine: input.engine,
    durationMs: input.durationMs,
    updatedAt: now,
  };
}

export function getTranscriptsForMediaIds(
  db: DB,
  mediaIds: string[],
): Map<string, MediaTranscript> {
  const map = new Map<string, MediaTranscript>();
  const ids = [...new Set(mediaIds)].filter(Boolean);
  if (!ids.length) return map;
  const placeholders = ids.map(() => "?").join(", ");
  const rows = db
    .prepare(
      `SELECT * FROM media_transcripts WHERE media_id IN (${placeholders})`,
    )
    .all(...ids) as any[];
  for (const row of rows) {
    const transcript = mapTranscript(row);
    map.set(transcript.mediaId, transcript);
  }
  return map;
}

function mediaIdOfMessage(message: Message): string | null {
  if (message.type !== "voice") return null;
  try {
    const parsed = JSON.parse(message.content) as { mediaId?: unknown };
    return typeof parsed?.mediaId === "string" ? parsed.mediaId : null;
  } catch {
    return null;
  }
}

/**
 * 给一批消息补上语音转写结果。
 * 只有语音消息可能有转写；一次查询把整页消息的转写都取出来，避免 N+1。
 */
export function attachTranscripts(db: DB, messages: Message[]): Message[] {
  const pairs: Array<{ message: Message; mediaId: string }> = [];
  for (const message of messages) {
    const mediaId = mediaIdOfMessage(message);
    if (mediaId) pairs.push({ message, mediaId });
  }
  if (!pairs.length) return messages;
  const transcripts = getTranscriptsForMediaIds(
    db,
    pairs.map((pair) => pair.mediaId),
  );
  if (!transcripts.size) return messages;
  return messages.map((message) => {
    const mediaId = mediaIdOfMessage(message);
    if (!mediaId) return message;
    const transcript = transcripts.get(mediaId);
    return transcript ? { ...message, transcript } : message;
  });
}

/** 找到某条媒体所属的语音消息，用于广播转写结果。 */
export function findMessageByMediaId(
  db: DB,
  conversationId: string,
  mediaId: string,
): Message | null {
  const row = db
    .prepare(
      `SELECT * FROM messages
       WHERE conversation_id = ? AND type = 'voice' AND instr(content, ?) > 0
       ORDER BY seq DESC LIMIT 1`,
    )
    .get(conversationId, mediaId) as any;
  return row ? mapMessage(row) : null;
}

function mapSticker(row: any): StickerRecord {
  return {
    id: row.id,
    ownerId: row.owner_id,
    name: row.name,
    mime: row.mime,
    size: Number(row.size),
    path: row.file_path,
    createdAt: Number(row.created_at),
    packId: row.pack_id ?? null,
  };
}

function mapStickerPack(row: any): StickerPackRecord {
  return {
    id: String(row.id),
    ownerId: String(row.owner_id),
    name: String(row.name),
    sortOrder: Number(row.sort_order ?? 0),
    coverStickerId: row.cover_sticker_id ? String(row.cover_sticker_id) : null,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

export function createSticker(
  db: DB,
  ownerId: string,
  name: string,
  mime: string,
  size: number,
  filePath: string,
  id = `stk_${randomUUID()}`,
  packId: string | null = null,
): StickerRecord {
  const createdAt = Date.now();
  db.prepare(
    `INSERT INTO stickers
     (id, owner_id, name, mime, size, file_path, created_at, pack_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(id, ownerId, name, mime, size, filePath, createdAt, packId);
  return {
    id,
    ownerId,
    name,
    mime,
    size,
    path: filePath,
    createdAt,
    packId,
  };
}

export function listStickers(db: DB, ownerId: string): StickerRecord[] {
  const rows = db
    .prepare(
      `SELECT * FROM stickers
       WHERE owner_id = ?
       ORDER BY created_at DESC, rowid DESC`,
    )
    .all(ownerId) as any[];
  return rows.map(mapSticker);
}

/** Used when an account is deleted: the DB rows cascade, files need cleanup. */
export function listStickersByOwner(db: DB, ownerId: string): StickerRecord[] {
  return listStickers(db, ownerId);
}

export function getSticker(db: DB, stickerId: string): StickerRecord | null {
  const row = db
    .prepare("SELECT * FROM stickers WHERE id = ?")
    .get(stickerId) as any;
  return row ? mapSticker(row) : null;
}

export function countStickers(db: DB, ownerId: string): number {
  const row = db
    .prepare("SELECT COUNT(*) AS n FROM stickers WHERE owner_id = ?")
    .get(ownerId) as any;
  return Number(row?.n ?? 0);
}

export function countStickerPacks(db: DB, ownerId: string): number {
  const row = db
    .prepare("SELECT COUNT(*) AS n FROM sticker_packs WHERE owner_id = ?")
    .get(ownerId) as any;
  return Number(row?.n ?? 0);
}

export function listPackStickers(
  db: DB,
  ownerId: string,
  packId: string,
): StickerRecord[] {
  const rows = db
    .prepare(
      `SELECT * FROM stickers
       WHERE owner_id = ? AND pack_id = ?
       ORDER BY created_at ASC, rowid ASC`,
    )
    .all(ownerId, packId) as any[];
  return rows.map(mapSticker);
}

export function countPackStickers(
  db: DB,
  ownerId: string,
  packId: string,
): number {
  const row = db
    .prepare(
      "SELECT COUNT(*) AS n FROM stickers WHERE owner_id = ? AND pack_id = ?",
    )
    .get(ownerId, packId) as any;
  return Number(row?.n ?? 0);
}

export function createStickerPack(
  db: DB,
  ownerId: string,
  name: string,
): StickerPackRecord {
  const id = `spk_${randomUUID()}`;
  const now = Date.now();
  const orderRow = db
    .prepare(
      "SELECT COALESCE(MAX(sort_order), -1) + 1 AS next FROM sticker_packs WHERE owner_id = ?",
    )
    .get(ownerId) as any;
  db.prepare(
    `INSERT INTO sticker_packs
     (id, owner_id, name, sort_order, cover_sticker_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, NULL, ?, ?)`,
  ).run(id, ownerId, name, Number(orderRow?.next ?? 0), now, now);
  return {
    id,
    ownerId,
    name,
    sortOrder: Number(orderRow?.next ?? 0),
    coverStickerId: null,
    createdAt: now,
    updatedAt: now,
  };
}

export function listStickerPacks(db: DB, ownerId: string): StickerPackRecord[] {
  const rows = db
    .prepare(
      `SELECT * FROM sticker_packs
       WHERE owner_id = ?
       ORDER BY sort_order ASC, created_at ASC, rowid ASC`,
    )
    .all(ownerId) as any[];
  return rows.map(mapStickerPack);
}

export function getStickerPack(
  db: DB,
  packId: string,
  ownerId?: string,
): StickerPackRecord | null {
  const row = ownerId
    ? (db
        .prepare(
          "SELECT * FROM sticker_packs WHERE id = ? AND owner_id = ?",
        )
        .get(packId, ownerId) as any)
    : (db
        .prepare("SELECT * FROM sticker_packs WHERE id = ?")
        .get(packId) as any);
  return row ? mapStickerPack(row) : null;
}

export function updateStickerPack(
  db: DB,
  packId: string,
  ownerId: string,
  patch: {
    name?: string;
    coverStickerId?: string | null;
    sortOrder?: number;
  },
): StickerPackRecord {
  const pack = getStickerPack(db, packId, ownerId);
  if (!pack) throw new AppError(404, "表情包不存在");
  let coverStickerId = pack.coverStickerId;
  if (patch.coverStickerId !== undefined) {
    coverStickerId = patch.coverStickerId;
    if (coverStickerId) {
      const cover = getSticker(db, coverStickerId);
      if (!cover || cover.ownerId !== ownerId || cover.packId !== packId) {
        throw new AppError(400, "封面表情不属于这个表情包");
      }
    }
  }
  db.prepare(
    `UPDATE sticker_packs
     SET name = ?, cover_sticker_id = ?, sort_order = ?, updated_at = ?
     WHERE id = ? AND owner_id = ?`,
  ).run(
    patch.name ?? pack.name,
    coverStickerId,
    patch.sortOrder ?? pack.sortOrder,
    Date.now(),
    packId,
    ownerId,
  );
  return getStickerPack(db, packId, ownerId)!;
}

export function reorderStickerPacks(
  db: DB,
  ownerId: string,
  orderedIds: string[],
): StickerPackRecord[] {
  const current = listStickerPacks(db, ownerId);
  const currentIds = current.map((pack) => pack.id);
  const ids = orderedIds.map((id) => String(id));
  const unique = new Set(ids);
  const valid =
    ids.length === currentIds.length &&
    unique.size === ids.length &&
    ids.every((id) => currentIds.includes(id));
  if (!valid) throw new AppError(400, "表情包顺序不正确，请刷新后重试");
  const now = Date.now();
  const update = db.prepare(
    `UPDATE sticker_packs SET sort_order = ?, updated_at = ?
     WHERE id = ? AND owner_id = ?`,
  );
  db.exec("BEGIN IMMEDIATE");
  try {
    ids.forEach((id, index) => update.run(index, now, id, ownerId));
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  return listStickerPacks(db, ownerId);
}

/**
 * Delete a pack and every sticker inside it. The HTTP layer removes the image
 * files using the returned records. Historical messages keep their references,
 * exactly like deleting a single custom sticker today.
 */
export function deleteStickerPack(
  db: DB,
  packId: string,
  ownerId: string,
): { pack: StickerPackRecord; stickers: StickerRecord[] } {
  const pack = getStickerPack(db, packId, ownerId);
  if (!pack) throw new AppError(404, "表情包不存在");
  const stickers = listPackStickers(db, ownerId, packId);
  db.exec("BEGIN IMMEDIATE");
  try {
    db.prepare("DELETE FROM stickers WHERE owner_id = ? AND pack_id = ?").run(
      ownerId,
      packId,
    );
    db.prepare("DELETE FROM sticker_packs WHERE id = ? AND owner_id = ?").run(
      packId,
      ownerId,
    );
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  return { pack, stickers };
}

function repairPackCover(db: DB, ownerId: string, packId: string): void {
  const pack = getStickerPack(db, packId, ownerId);
  if (!pack || !pack.coverStickerId) return;
  const stillThere = getSticker(db, pack.coverStickerId);
  if (stillThere && stillThere.packId === packId) return;
  const next = listPackStickers(db, ownerId, packId)[0];
  db.prepare(
    "UPDATE sticker_packs SET cover_sticker_id = ?, updated_at = ? WHERE id = ?",
  ).run(next?.id ?? null, Date.now(), packId);
}

export function updateSticker(
  db: DB,
  stickerId: string,
  ownerId: string,
  patch: { name?: string; packId?: string | null },
): StickerRecord {
  const sticker = getSticker(db, stickerId);
  if (!sticker) throw new AppError(404, "表情不存在");
  if (sticker.ownerId !== ownerId) throw new AppError(403, "只能管理自己的表情");

  let nextPackId = sticker.packId || null;
  if (patch.packId !== undefined) {
    nextPackId = patch.packId || null;
    if (nextPackId) {
      const pack = getStickerPack(db, nextPackId, ownerId);
      if (!pack) throw new AppError(404, "表情包不存在");
      if (nextPackId !== sticker.packId) {
        if (
          countPackStickers(db, ownerId, nextPackId) >=
          STICKER_LIMITS.maxPackStickers
        ) {
          throw new AppError(
            400,
            `每个表情包最多 ${STICKER_LIMITS.maxPackStickers} 个表情`,
          );
        }
      }
    }
  }

  db.prepare(
    "UPDATE stickers SET name = ?, pack_id = ? WHERE id = ? AND owner_id = ?",
  ).run(patch.name ?? sticker.name, nextPackId, stickerId, ownerId);

  if (sticker.packId && sticker.packId !== nextPackId) {
    repairPackCover(db, ownerId, sticker.packId);
  }
  return getSticker(db, stickerId)!;
}

export function deleteStickerRow(
  db: DB,
  stickerId: string,
  ownerId: string,
): StickerRecord {
  const sticker = getSticker(db, stickerId);
  if (!sticker) throw new AppError(404, "表情不存在");
  if (sticker.ownerId !== ownerId) throw new AppError(403, "只能删除自己的表情");
  db.prepare("DELETE FROM stickers WHERE id = ? AND owner_id = ?").run(
    stickerId,
    ownerId,
  );
  if (sticker.packId) repairPackCover(db, ownerId, sticker.packId);
  return sticker;
}

export function getStickerSettings(
  db: DB,
  userId: string,
): StickerSettings {
  const row = db
    .prepare("SELECT * FROM sticker_settings WHERE user_id = ?")
    .get(userId) as any;
  if (!row) return { ...DEFAULT_STICKER_SETTINGS };
  return {
    showRecent: Boolean(row.show_recent),
    autoCloseAfterSend: Boolean(row.auto_close_after_send),
    packsFirst: Boolean(row.packs_first),
  };
}

export function updateStickerSettings(
  db: DB,
  userId: string,
  patch: Partial<StickerSettings>,
): StickerSettings {
  const current = getStickerSettings(db, userId);
  const next: StickerSettings = {
    showRecent: patch.showRecent ?? current.showRecent,
    autoCloseAfterSend:
      patch.autoCloseAfterSend ?? current.autoCloseAfterSend,
    packsFirst: patch.packsFirst ?? current.packsFirst,
  };
  db.prepare(
    `INSERT INTO sticker_settings
     (user_id, show_recent, auto_close_after_send, packs_first, updated_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET
       show_recent = excluded.show_recent,
       auto_close_after_send = excluded.auto_close_after_send,
       packs_first = excluded.packs_first,
       updated_at = excluded.updated_at`,
  ).run(
    userId,
    next.showRecent ? 1 : 0,
    next.autoCloseAfterSend ? 1 : 0,
    next.packsFirst ? 1 : 0,
    Date.now(),
  );
  return next;
}

/**
 * A sticker can be viewed by its owner, or by anyone in a conversation the
 * sticker was already sent to (the sticker message content carries the id).
 */
export function canViewSticker(
  db: DB,
  stickerId: string,
  userId: string,
): boolean {
  const sticker = getSticker(db, stickerId);
  if (!sticker) return false;
  if (sticker.ownerId === userId) return true;
  const row = db
    .prepare(
      `SELECT 1 AS ok FROM messages m
       JOIN conversation_members cm ON cm.conversation_id = m.conversation_id
       WHERE m.type = 'sticker'
         AND m.content LIKE ?
         AND cm.user_id = ?
       LIMIT 1`,
    )
    .get(`%"stickerId":"${stickerId}"%`, userId) as any;
  return Boolean(row?.ok);
}

function normalizeMessageContent(
  db: DB,
  conversationId: string,
  senderId: string,
  type: MessageType,
  raw: string,
): string {
  if (type === "text") {
    const text = raw.trim();
    if (!text) throw new AppError(400, "消息不能为空");
    // 按码点计数（emoji 算 1 个字），和输入框里的计数保持一致。
    if (countMessageChars(text) > MESSAGE_TEXT_MAX) {
      throw new AppError(400, `消息不能超过 ${MESSAGE_TEXT_MAX} 字`);
    }
    return text;
  }

  if (type === "sticker") {
    let parsed: any;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new AppError(400, "表情消息格式不正确");
    }
    const kind = String(parsed?.kind ?? "").trim();
    const stickerId = String(parsed?.stickerId ?? "").trim();
    if ((kind !== "builtin" && kind !== "custom") || !stickerId) {
      throw new AppError(400, "表情消息格式不正确");
    }
    if (kind === "builtin") {
      if (!findBuiltInSticker(stickerId)) {
        throw new AppError(400, "表情不存在");
      }
    } else if (!getSticker(db, stickerId)) {
      throw new AppError(400, "表情不存在");
    }
    return JSON.stringify({ kind, stickerId });
  }

  if (type === "chat_record") {
    // 合并转发：结构交给 shared 统一解析（脏数据返回 null），
    // 图片 / 语音 / 文件 entry 必须引用「本会话里、由转发者自己上传」的媒体，
    // 否则伪造一条记录就能把别人的私密媒体读进目标会话。
    const record = parseChatRecordContent(raw);
    if (!record || !record.entries.length) {
      throw new AppError(400, "聊天记录格式不正确");
    }
    const entries: ChatRecordEntry[] = [];
    for (const entry of record.entries) {
      if (
        entry.type !== "image" &&
        entry.type !== "voice" &&
        entry.type !== "file"
      ) {
        entries.push(entry);
        continue;
      }
      let entryContent: any;
      try {
        entryContent = JSON.parse(entry.content);
      } catch {
        throw new AppError(400, "聊天记录格式不正确");
      }
      const entryMediaId = String(entryContent?.mediaId ?? "");
      const entryMedia = getMedia(db, entryMediaId);
      if (
        !entryMedia ||
        entryMedia.ownerId !== senderId ||
        entryMedia.conversationId !== conversationId
      ) {
        throw new AppError(400, "媒体文件不存在或不属于当前会话");
      }
      if (entry.type === "image" && !entryMedia.mime.startsWith("image/")) {
        throw new AppError(400, "这不是图片文件");
      }
      if (entry.type === "voice" && !entryMedia.mime.startsWith("audio/")) {
        throw new AppError(400, "这不是语音文件");
      }
      entries.push({
        ...entry,
        content: JSON.stringify({ ...entryContent, mediaId: entryMediaId }),
      });
    }
    return JSON.stringify({
      title: record.title,
      sourceKind: record.sourceKind,
      entries,
    });
  }

  let parsed: any;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new AppError(400, "媒体消息格式不正确");
  }
  const mediaId = String(parsed?.mediaId ?? "");
  const media = getMedia(db, mediaId);
  if (
    !media ||
    media.ownerId !== senderId ||
    media.conversationId !== conversationId
  ) {
    throw new AppError(400, "媒体文件不存在或不属于当前会话");
  }
  if (type === "image" && !media.mime.startsWith("image/")) {
    throw new AppError(400, "这不是图片文件");
  }
  if (type === "voice" && !media.mime.startsWith("audio/")) {
    throw new AppError(400, "这不是语音文件");
  }

  const content: Record<string, unknown> = {
    mediaId,
    mime: media.mime,
    size: media.size,
  };
  if (type === "image") {
    const width = Number(parsed?.width);
    const height = Number(parsed?.height);
    if (Number.isFinite(width) && width > 0 && width < 20000) {
      content.width = Math.round(width);
    }
    if (Number.isFinite(height) && height > 0 && height < 20000) {
      content.height = Math.round(height);
    }
  }
  if (type === "voice") {
    const duration = Number(parsed?.duration);
    if (!Number.isFinite(duration) || duration <= 0 || duration > 300) {
      throw new AppError(400, "语音时长不正确");
    }
    content.duration = Math.round(duration * 10) / 10;
  }
  if (type === "file") {
    const name = String(parsed?.name ?? "")
      // 文件名只用于展示和下载，去掉控制字符与路径分隔符，避免接收端存成本地路径。
      .replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_")
      .trim()
      .slice(0, 120);
    if (!name) throw new AppError(400, "文件名不能为空");
    content.name = name;
  }
  return JSON.stringify(content);
}

export function createMessage(
  db: DB,
  conversationId: string,
  senderId: string,
  content: string,
  clientMsgId?: string,
  type: MessageType = "text",
  options: { replyToId?: string | null } = {},
): Message {
  const conversation = getConversation(db, conversationId);
  if (!conversation) throw new AppError(404, "会话不存在");
  if (!isMember(db, conversationId, senderId)) {
    throw new AppError(403, "你不在这个会话里");
  }
  // 禁言在这个唯一入口拦：HTTP 发消息、WebSocket、转发、群投票、定时消息都走这里。
  // 管理员账号不会被禁言，这里再兜一层，避免误操作把审核员自己关进小黑屋。
  if (!isAdminUser(db, senderId)) {
    const mute = getUserMute(db, senderId);
    if (mute.muted) throw muteError(mute);
  }
  if (
    type !== "text" &&
    type !== "image" &&
    type !== "voice" &&
    type !== "sticker" &&
    type !== "file" &&
    // 客户端 HTTP / WS 入口只放行上面几种；chat_record 只由 forwardChatRecord 内部写入。
    type !== "chat_record"
  ) {
    throw new AppError(400, "不支持的消息类型");
  }
  if (conversation.kind === "direct") {
    const peer = getPeer(db, conversationId, senderId);
    // 微信式单向拉黑：只有「对方拉黑了我」才拦；我拉黑了对方仍然可以发。
    if (hasBlocked(db, peer.id, senderId)) {
      throw new AppError(403, "对方已将你拉黑，消息无法发送");
    }
  }

  const normalized = normalizeMessageContent(
    db,
    conversationId,
    senderId,
    type,
    content,
  );
  const replySnapshot = resolveReplySnapshot(db, conversationId, options.replyToId);
  const cid = clientMsgId?.trim() || randomUUID();
  const existing = db
    .prepare("SELECT * FROM messages WHERE sender_id = ? AND client_msg_id = ?")
    .get(senderId, cid) as any;
  if (existing) return mapMessage(existing);

  const id = `m_${randomUUID()}`;
  const now = Date.now();

  db.exec("BEGIN IMMEDIATE");
  try {
    const seqRow = db
      .prepare(
        "SELECT COALESCE(MAX(seq), 0) + 1 AS seq FROM messages WHERE conversation_id = ?",
      )
      .get(conversationId) as any;
    const seq = Number(seqRow.seq);
    db.prepare(
      `INSERT INTO messages
       (id, conversation_id, seq, sender_id, type, content, client_msg_id,
        reply_to_id, reply_snapshot, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      conversationId,
      seq,
      senderId,
      type,
      normalized,
      cid,
      replySnapshot?.messageId ?? null,
      replySnapshot ? JSON.stringify(replySnapshot) : null,
      now,
    );
    // 有新消息 → 会话重新出现在所有人的列表里（微信同款语义）。
    // 放在同一个事务里：不会出现「消息算成功但列表还藏着」的中间态。
    db.prepare("DELETE FROM conversation_hidden WHERE conversation_id = ?").run(
      conversationId,
    );
    db.exec("COMMIT");
    return {
      id,
      conversationId,
      seq,
      senderId,
      type,
      content: normalized,
      createdAt: now,
      clientMsgId: cid,
      ...(replySnapshot ? { replyTo: replySnapshot } : {}),
    };
  } catch (error) {
    db.exec("ROLLBACK");
    const raced = db
      .prepare("SELECT * FROM messages WHERE sender_id = ? AND client_msg_id = ?")
      .get(senderId, cid) as any;
    if (raced) return mapMessage(raced);
    throw error;
  }
}

/**
 * 管理员群发官方私信：给所有未封禁的真人用户各建（或复用）一条与管理员的单聊，
 * 写入同一条文本消息。用户可以直接回复，管理员在自己的会话列表里逐个处理问题。
 *
 * 单个用户失败（比如对方拉黑了管理员）只跳过该用户，不中断整批。
 * 客户端去重 id 每人独立生成，保证重试时不会因为 sender+client_msg_id 唯一约束
 * 把第二批用户的消息吞掉。
 */
export function adminBroadcastMessage(
  db: DB,
  adminId: string,
  content: string,
): { sent: number; skipped: number; messages: Message[] } {
  const text = content.trim();
  if (!text) throw new AppError(400, "消息内容不能为空");
  if (countMessageChars(text) > MESSAGE_TEXT_MAX) {
    throw new AppError(400, `消息不能超过 ${MESSAGE_TEXT_MAX} 字`);
  }
  // 未封禁 = 从未封禁过，或封禁已到期（disabled_until 非空且已过期）。
  const rows = db
    .prepare(
      `SELECT id FROM users
       WHERE id <> ? AND is_admin = 0 AND is_ai = 0
         AND (disabled_at IS NULL
              OR (disabled_until IS NOT NULL AND disabled_until <= ?))`,
    )
    .all(adminId, Date.now()) as any[];
  let sent = 0;
  let skipped = 0;
  const messages: Message[] = [];
  for (const row of rows) {
    try {
      // 对方拉黑了管理员：先跳过，不要留下一个空会话。
      if (hasBlocked(db, row.id, adminId)) {
        skipped += 1;
        continue;
      }
      const conversationId = getOrCreateDirectConversation(db, adminId, row.id);
      const message = createMessage(
        db,
        conversationId,
        adminId,
        text,
        `bc_${randomUUID()}`,
      );
      messages.push(message);
      sent += 1;
    } catch {
      skipped += 1;
    }
  }
  return { sent, skipped, messages };
}

/**
 * 引用回复：把被引用消息压成一份快照存进新消息。
 * 必须同会话，否则就是越权读取别的会话的内容。
 */
function resolveReplySnapshot(
  db: DB,
  conversationId: string,
  replyToId: string | null | undefined,
): MessageReplyRef | null {
  const targetId = String(replyToId ?? "").trim();
  if (!targetId) return null;
  const row = db.prepare("SELECT * FROM messages WHERE id = ?").get(targetId) as any;
  if (!row) throw new AppError(404, "被引用的消息不存在");
  if (row.conversation_id !== conversationId) {
    throw new AppError(400, "只能引用同一个会话里的消息");
  }
  const recalled = row.recalled_at != null;
  return {
    messageId: row.id,
    senderId: row.sender_id,
    type: row.type as MessageType,
    preview: recalled ? "" : replyPreviewOf(row.type as MessageType, row.content),
  };
}

/**
 * 从媒体消息 content 里取出 mediaId；非媒体消息返回 null。
 * 撤回时要顺手删掉图片/语音/文件，避免旧链接还能访问原内容。
 */
function mediaIdInMessageContent(type: string, content: string): string | null {
  if (type !== "image" && type !== "voice" && type !== "file") return null;
  try {
    const parsed = JSON.parse(content) as { mediaId?: unknown };
    return typeof parsed?.mediaId === "string" ? parsed.mediaId : null;
  } catch {
    return null;
  }
}

/**
 * 撤回自己发送的消息（发送后 5 分钟内）。
 * - 以服务端时间校验窗口，防止修改本地时钟；
 * - 撤回后清空正文并记录 recalled_at，历史记录里保留一条「撤回一条消息」；
 * - 图片/语音/文件同时删除媒体记录和磁盘文件，旧链接立即失效。
 * 重复撤回同一条消息是幂等的，返回当前墓碑消息。
 */
export function recallMessage(
  db: DB,
  messageId: string,
  userId: string,
  now = Date.now(),
): Message {
  const row = db
    .prepare("SELECT * FROM messages WHERE id = ?")
    .get(messageId) as any;
  if (!row) throw new AppError(404, "消息不存在");
  const message = mapMessage(row);
  if (!isMember(db, message.conversationId, userId)) {
    throw new AppError(403, "你不在这个会话里");
  }
  if (message.senderId !== userId) {
    throw new AppError(403, "只能撤回自己发送的消息");
  }
  if (message.recalledAt) return message;
  if (!isRecallableMessageType(message.type)) {
    throw new AppError(400, "这条消息不能撤回");
  }
  if (now - message.createdAt > MESSAGE_RECALL_WINDOW_MS) {
    throw new AppError(400, "超过 5 分钟的消息不能撤回");
  }

  const mediaId = mediaIdInMessageContent(message.type, row.content);
  // 先取到文件路径：事务里删除 media 行后就查不到了。
  const media = mediaId ? getMedia(db, mediaId) : null;
  db.exec("BEGIN IMMEDIATE");
  try {
    db.prepare(
      "UPDATE messages SET content = '', recalled_at = ? WHERE id = ? AND recalled_at IS NULL",
    ).run(now, messageId);
    if (mediaId) {
      db.prepare("DELETE FROM media WHERE id = ?").run(mediaId);
    }
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }

  if (media) {
    try {
      if (existsSync(media.path)) unlinkSync(media.path);
    } catch {
      // 媒体行已删除，文件删除失败只会留下一个无法通过接口访问的孤儿文件。
    }
  }
  return { ...message, content: "", recalledAt: now };
}

/* ══════════════════ P1：表情回应 ══════════════════ */

function loadReactionTarget(db: DB, messageId: string, userId: string): any {
  const row = db.prepare("SELECT * FROM messages WHERE id = ?").get(messageId) as any;
  if (!row) throw new AppError(404, "消息不存在");
  if (!isMember(db, row.conversation_id, userId)) {
    throw new AppError(403, "你不在这个会话里");
  }
  // 微信式单向拉黑：被拉黑者不能回应消息（读取历史不受影响）。
  const conversation = getConversation(db, row.conversation_id);
  if (conversation?.kind === "direct") {
    const peer = getPeer(db, row.conversation_id, userId);
    if (hasBlocked(db, peer.id, userId)) {
      throw new AppError(403, "对方已将你拉黑，无法回应消息");
    }
  }
  if (row.recalled_at) throw new AppError(400, "已撤回的消息不能回应");
  return row;
}

/** 给消息加一个 emoji 回应。重复点同一个 emoji 是幂等的。 */
export function addReaction(
  db: DB,
  messageId: string,
  userId: string,
  emojiInput: unknown,
): Message {
  const row = loadReactionTarget(db, messageId, userId);
  const emoji = normalizeReactionEmoji(String(emojiInput ?? ""));
  if (!emoji) throw new AppError(400, "表情不能为空");
  const kinds = db
    .prepare("SELECT COUNT(DISTINCT emoji) AS n FROM message_reactions WHERE message_id = ?")
    .get(messageId) as any;
  if (Number(kinds?.n ?? 0) >= REACTION_KINDS_MAX) {
    const already = db
      .prepare(
        "SELECT 1 AS ok FROM message_reactions WHERE message_id = ? AND emoji = ? LIMIT 1",
      )
      .get(messageId, emoji) as any;
    if (!already) {
      throw new AppError(400, `一条消息最多 ${REACTION_KINDS_MAX} 种回应`);
    }
  }
  db.prepare(
    `INSERT OR IGNORE INTO message_reactions (message_id, user_id, emoji, created_at)
     VALUES (?, ?, ?, ?)`,
  ).run(messageId, userId, emoji, Date.now());
  return hydrateMessages(db, row.conversation_id, userId, [mapMessage(row)])[0];
}

/** 取消自己点过的某个 emoji；没点过也不报错。 */
export function removeReaction(
  db: DB,
  messageId: string,
  userId: string,
  emojiInput: unknown,
): Message {
  const row = loadReactionTarget(db, messageId, userId);
  const emoji = normalizeReactionEmoji(String(emojiInput ?? ""));
  if (!emoji) throw new AppError(400, "表情不能为空");
  db.prepare(
    "DELETE FROM message_reactions WHERE message_id = ? AND user_id = ? AND emoji = ?",
  ).run(messageId, userId, emoji);
  return hydrateMessages(db, row.conversation_id, userId, [mapMessage(row)])[0];
}

/* ══════════════════ P1：消息编辑 ══════════════════ */

/**
 * 编辑自己发过的文字消息。
 * - 只允许 15 分钟内（MESSAGE_EDIT_WINDOW_MS），服务端时间校验；
 * - 原文写进 message_edits，正文覆盖为新的，edited_at / edit_count 更新；
 * - 撤回、删除、非本人一律拒绝。
 */
export function editMessage(
  db: DB,
  messageId: string,
  userId: string,
  nextContent: unknown,
): Message {
  const row = db.prepare("SELECT * FROM messages WHERE id = ?").get(messageId) as any;
  if (!row) throw new AppError(404, "消息不存在");
  const conversationId = row.conversation_id as string;
  if (!isMember(db, conversationId, userId)) {
    throw new AppError(403, "你不在这个会话里");
  }
  // 微信式单向拉黑：被拉黑者不能编辑消息（撤回不拦，见 recallMessage）。
  const conversation = getConversation(db, conversationId);
  if (conversation?.kind === "direct") {
    const peer = getPeer(db, conversationId, userId);
    if (hasBlocked(db, peer.id, userId)) {
      throw new AppError(403, "对方已将你拉黑，无法编辑消息");
    }
  }
  if (row.sender_id !== userId) {
    throw new AppError(403, "只能编辑自己发送的消息");
  }
  if (row.recalled_at) throw new AppError(400, "已撤回的消息不能编辑");
  if (!isEditableMessageType(row.type)) {
    throw new AppError(400, "这条消息不能编辑");
  }
  const content = truncateMessageText(String(nextContent ?? "").trim());
  if (!content) throw new AppError(400, "消息不能为空");
  if (content === row.content) {
    return hydrateMessages(db, conversationId, userId, [mapMessage(row)])[0];
  }
  if (!canEditMessage(
    {
      type: row.type,
      senderId: row.sender_id,
      createdAt: Number(row.created_at),
      recalledAt: row.recalled_at ?? undefined,
    },
    userId,
  )) {
    throw new AppError(400, "超过 15 分钟的消息不能编辑");
  }

  const now = Date.now();
  db.exec("BEGIN IMMEDIATE");
  try {
    db.prepare(
      "INSERT INTO message_edits (id, message_id, old_content, edited_by, edited_at) VALUES (?, ?, ?, ?, ?)",
    ).run(`e_${randomUUID()}`, messageId, row.content, userId, now);
    db.prepare(
      "UPDATE messages SET content = ?, edited_at = ?, edit_count = edit_count + 1 WHERE id = ?",
    ).run(content, now, messageId);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  const updated = db.prepare("SELECT * FROM messages WHERE id = ?").get(messageId) as any;
  return hydrateMessages(db, conversationId, userId, [mapMessage(updated)])[0];
}

/** 一条消息的编辑历史，按时间正序。 */
export function listMessageEdits(
  db: DB,
  messageId: string,
  userId: string,
): MessageEditRecord[] {
  const row = db.prepare("SELECT * FROM messages WHERE id = ?").get(messageId) as any;
  if (!row) throw new AppError(404, "消息不存在");
  if (!isMember(db, row.conversation_id, userId)) {
    throw new AppError(403, "你不在这个会话里");
  }
  const rows = db
    .prepare("SELECT * FROM message_edits WHERE message_id = ? ORDER BY edited_at ASC")
    .all(messageId) as any[];
  return rows.map((item) => ({
    id: item.id,
    messageId: item.message_id,
    oldContent: item.old_content,
    editedBy: item.edited_by,
    editedAt: Number(item.edited_at),
  }));
}

/* ══════════════════ P1：仅自己删除 ══════════════════ */

/**
 * 从「我」的聊天记录里移除若干条消息。只写 message_deletions，
 * 不删 messages 行——别人的记录、未读数、seq 都不受影响。
 */
export function deleteMessagesForMe(
  db: DB,
  conversationId: string,
  userId: string,
  messageIds: string[],
): { deleted: number } {
  assertConversationReadable(db, conversationId, userId);
  const ids = messageIds
    .map((id) => String(id))
    .filter(Boolean)
    .slice(0, MESSAGE_BATCH_MAX);
  if (!ids.length) throw new AppError(400, "没有选择要删除的消息");
  const placeholders = ids.map(() => "?").join(",");
  const owned = db
    .prepare(
      `SELECT id FROM messages WHERE conversation_id = ? AND id IN (${placeholders})`,
    )
    .all(conversationId, ...ids) as any[];
  const now = Date.now();
  const insert = db.prepare(
    "INSERT OR IGNORE INTO message_deletions (message_id, user_id, deleted_at) VALUES (?, ?, ?)",
  );
  db.exec("BEGIN IMMEDIATE");
  try {
    for (const row of owned) insert.run(row.id, userId, now);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  return { deleted: owned.length };
}

/* ══════════════════ P1：收藏 ══════════════════ */

export function toggleFavoriteMessage(
  db: DB,
  messageId: string,
  userId: string,
): { favorited: boolean } {
  const row = db.prepare("SELECT * FROM messages WHERE id = ?").get(messageId) as any;
  if (!row) throw new AppError(404, "消息不存在");
  if (!isMember(db, row.conversation_id, userId)) {
    throw new AppError(403, "你不在这个会话里");
  }
  if (row.recalled_at) throw new AppError(400, "已撤回的消息不能收藏");
  const existing = db
    .prepare("SELECT 1 AS ok FROM message_favorites WHERE user_id = ? AND message_id = ?")
    .get(userId, messageId) as any;
  if (existing) {
    db.prepare("DELETE FROM message_favorites WHERE user_id = ? AND message_id = ?").run(
      userId,
      messageId,
    );
    return { favorited: false };
  }
  db.prepare(
    "INSERT INTO message_favorites (user_id, message_id, created_at) VALUES (?, ?, ?)",
  ).run(userId, messageId, Date.now());
  return { favorited: true };
}

/** 会话标题的统一定义：单聊取对方昵称（含我的备注），群聊取群名。 */
function conversationTitleFor(
  db: DB,
  conversationId: string,
  viewerId: string,
): { title: string; kind: ConversationKind } {
  const conversation = getConversation(db, conversationId);
  if (!conversation) return { title: "会话", kind: "direct" };
  if (conversation.kind === "group") {
    return { title: conversation.name ?? "群聊", kind: "group" };
  }
  if (conversation.kind === "assistant") {
    // 文件传输助手不是真实用户，getPeer 会抛「只有单聊支持此操作」，
    // 这里必须单独处理，否则在助手会话里搜到消息会让整个搜索接口 400。
    return { title: FILE_TRANSFER_ASSISTANT_NAME, kind: "assistant" };
  }
  const peer = getPeer(db, conversationId, viewerId);
  const remark = db
    .prepare("SELECT remark FROM user_remarks WHERE owner_id = ? AND target_id = ?")
    .get(viewerId, peer.id) as any;
  return { title: remark?.remark || peer.name, kind: "direct" };
}

export function listFavoriteMessages(
  db: DB,
  userId: string,
  limit = 100,
): FavoriteMessage[] {
  const size = Math.min(Math.max(Math.floor(limit) || 50, 1), 200);
  const rows = db
    .prepare(
      `SELECT m.*, f.created_at AS saved_at
       FROM message_favorites f
       JOIN messages m ON m.id = f.message_id
       WHERE f.user_id = ?
       ORDER BY f.created_at DESC
       LIMIT ?`,
    )
    .all(userId, size) as any[];
  if (!rows.length) return [];
  // 收藏是跨会话的，按会话分组后再统一做一次聚合，避免每条消息一条 SQL。
  const byConversation = new Map<string, any[]>();
  for (const row of rows) {
    const list = byConversation.get(row.conversation_id) ?? [];
    list.push(row);
    byConversation.set(row.conversation_id, list);
  }
  const hydrated = new Map<string, Message>();
  for (const [conversationId, list] of byConversation) {
    if (!isMember(db, conversationId, userId)) continue;
    for (const message of hydrateMessages(
      db,
      conversationId,
      userId,
      list.map(mapMessage),
    )) {
      hydrated.set(message.id, message);
    }
  }
  return rows
    .filter((row) => hydrated.has(row.id))
    .map((row) => {
      const { title, kind } = conversationTitleFor(db, row.conversation_id, userId);
      return {
        message: hydrated.get(row.id)!,
        conversationId: row.conversation_id as string,
        conversationTitle: title,
        conversationKind: kind,
        savedAt: Number(row.saved_at),
      };
    });
}

/* ══════════════════ P1：转发 ══════════════════ */

/**
 * 转发图片 / 语音 / 文件：把媒体文件复制一份给转发人，作为一条新的 media 记录。
 *
 * 以前直接复用原 mediaId，但「媒体不属于当前会话」的校验会直接 400，导致所有
 * 媒体消息都转发不了；就算放行，原消息撤回 / 原作者注销时会把 media 行和文件删掉，
 * 转发出去的副本也会跟着破图。复制一份是最简单且不依赖引用计数的做法。
 */
function cloneForwardedMediaContent(
  db: DB,
  row: any,
  userId: string,
  targetConversationId: string,
  mediaDir?: string,
): string {
  let parsed: any;
  try {
    parsed = JSON.parse(String(row.content ?? ""));
  } catch {
    throw new AppError(400, "媒体消息格式不正确");
  }
  const sourceMedia = getMedia(db, String(parsed?.mediaId ?? ""));
  if (!sourceMedia || sourceMedia.conversationId !== row.conversation_id) {
    throw new AppError(400, "原消息的媒体文件不存在，无法转发");
  }
  if (!mediaDir) {
    // 没有媒体目录（单测直接调 db 层）时退化成只改 mediaId 之外的引用，交给调用方处理。
    throw new AppError(500, "服务器缺少媒体目录，暂时无法转发媒体消息");
  }
  if (!existsSync(sourceMedia.path)) {
    throw new AppError(400, "原消息的媒体文件已被删除，无法转发");
  }
  // 普通会话仍只接收 ≤200MB 的文件：助手里的超大文件可以留在助手，但不能通过
  // 「转发」绕开普通会话的大小上限。转发到助手会话则不受此限制。
  const targetConversation = getConversation(db, targetConversationId);
  if (
    targetConversation?.kind !== "assistant" &&
    sourceMedia.size > MAX_FILE_BYTES
  ) {
    throw new AppError(400, `文件不能超过 ${MAX_FILE_SIZE_LABEL}`);
  }
  // 转发会复制一份实体文件；磁盘不够时先拒绝，别等 copyFileSync 写到一半报 500。
  assertDiskSpaceForUpload(
    mediaDir,
    sourceMedia.size +
      sumActiveUploadRemainingBytes(db, Date.now() - ACTIVE_UPLOAD_WINDOW_MS),
  );
  const mediaId = `media_${randomUUID()}`;
  const extension = path.extname(sourceMedia.path);
  const filePath = path.join(mediaDir, `${mediaId}${extension}`);
  try {
    copyFileSync(sourceMedia.path, filePath);
  } catch (error) {
    try {
      unlinkSync(filePath);
    } catch {
      // 复制失败时尽量清掉半截文件；清不掉也不影响把错误返回给客户端。
    }
    if (isNoSpaceError(error)) throw new AppError(400, DISK_FULL_MESSAGE);
    throw error;
  }
  try {
    createMedia(
      db,
      userId,
      targetConversationId,
      sourceMedia.mime,
      sourceMedia.size,
      filePath,
      mediaId,
    );
  } catch (error) {
    try {
      unlinkSync(filePath);
    } catch {
      // 复制出来的临时文件清理失败不影响主流程错误。
    }
    throw error;
  }
  return JSON.stringify({ ...parsed, mediaId });
}

/**
 * 把一批消息转发到一个或多个会话。
 * 不复制 attachments 行：图片/语音/文件复用原 mediaId，接收方本来就能按 id 取媒体。
 * 召回过的消息不能转发（内容已经清空，转了只会得到空壳）。
 */
export function forwardMessages(
  db: DB,
  sourceConversationId: string,
  userId: string,
  messageIds: string[],
  targetConversationIds: string[],
  /** 媒体文件根目录；图片 / 语音 / 文件转发时要把原文件复制一份到目标会话。 */
  mediaDir?: string,
): Message[] {
  assertConversationReadable(db, sourceConversationId, userId);
  const ids = [...new Set(messageIds.map((id) => String(id)))].slice(0, MESSAGE_BATCH_MAX);
  if (!ids.length) throw new AppError(400, "没有选择要转发的消息");
  const targets = [...new Set(targetConversationIds.map((id) => String(id)))].slice(
    0,
    MESSAGE_FORWARD_TARGETS_MAX,
  );
  if (!targets.length) throw new AppError(400, "请选择转发目标");

  const placeholders = ids.map(() => "?").join(",");
  const rows = db
    .prepare(
      `SELECT * FROM messages WHERE conversation_id = ? AND id IN (${placeholders})
       ORDER BY seq ASC`,
    )
    .all(sourceConversationId, ...ids) as any[];
  if (!rows.length) throw new AppError(404, "要转发的消息不存在");
  for (const row of rows) {
    if (row.recalled_at) throw new AppError(400, "已撤回的消息不能转发");
    if (!isForwardableMessageType(row.type)) {
      throw new AppError(400, "这类消息不能转发");
    }
  }

  const created: Message[] = [];
  for (const target of targets) {
    if (!isMember(db, target, userId)) {
      throw new AppError(403, "你不在目标会话里");
    }
    const conversation = getConversation(db, target);
    if (conversation?.kind === "direct") {
      const peer = getPeer(db, target, userId);
      // 单向拉黑：目标对方拉黑了我才拒绝；我拉黑了对方仍然可以转发过去。
      if (hasBlocked(db, peer.id, userId)) {
        throw new AppError(403, "对方已将你拉黑，无法转发给 TA");
      }
    }
    for (const row of rows) {
      const content =
        row.type === "image" || row.type === "voice" || row.type === "file"
          ? cloneForwardedMediaContent(
              db,
              row,
              userId,
              target,
              mediaDir,
            )
          : row.content;
      created.push(
        createMessage(
          db,
          target,
          userId,
          content,
          undefined,
          row.type as MessageType,
        ),
      );
    }
  }
  return created;
}

/* ══════════════════ P1：转聊天记录（合并转发） ══════════════════ */

/** 记录条目里发送者头像色的兜底值：用户行被删（注销）时仍能渲染中性色头像。 */
const CHAT_RECORD_AVATAR_FALLBACK = "#94A3B8";

type ChatRecordSenderProfile = { name: string; avatarColor: string };

/**
 * 转发者视角的发送者展示名快照：
 * - 单聊：自己用 users.name，对方优先用「我」设置的备注名；
 * - 群聊：一律 users.name（群昵称没有可靠来源，契约要求用 users.name）；
 * - 文件传输助手：助手不在 users 表，非本人发送者只可能是助手本身。
 */
function chatRecordSenderProfiles(
  db: DB,
  conversation: ConversationRow,
  userId: string,
  senderIds: string[],
): Map<string, ChatRecordSenderProfile> {
  const profiles = new Map<string, ChatRecordSenderProfile>();
  const selectUser = db.prepare(
    "SELECT name, avatar_color FROM users WHERE id = ?",
  );
  const selectRemark = db.prepare(
    "SELECT remark FROM user_remarks WHERE owner_id = ? AND target_id = ?",
  );
  for (const senderId of [...new Set(senderIds)]) {
    if (conversation.kind === "assistant" && senderId !== userId) {
      profiles.set(senderId, {
        name: FILE_TRANSFER_ASSISTANT_NAME,
        avatarColor: FILE_TRANSFER_ASSISTANT_COLOR,
      });
      continue;
    }
    const row = selectUser.get(senderId) as any;
    const ownName = String(row?.name ?? "").trim() || "未知成员";
    const avatarColor =
      String(row?.avatar_color ?? "").trim() || CHAT_RECORD_AVATAR_FALLBACK;
    if (conversation.kind === "direct" && senderId !== userId) {
      const remark = selectRemark.get(userId, senderId) as any;
      const remarkName = String(remark?.remark ?? "").trim();
      profiles.set(senderId, { name: remarkName || ownName, avatarColor });
      continue;
    }
    profiles.set(senderId, { name: ownName, avatarColor });
  }
  return profiles;
}

/** 记录卡片标题：`A和B的聊天记录` / `群名的聊天记录` / `文件传输助手的聊天记录`。 */
function chatRecordTitleFor(
  db: DB,
  conversation: ConversationRow,
  userId: string,
): string {
  if (conversation.kind === "assistant") {
    return `${FILE_TRANSFER_ASSISTANT_NAME}的聊天记录`;
  }
  if (conversation.kind === "group") {
    return `${conversation.name ?? "群聊"}的聊天记录`;
  }
  const me = db.prepare("SELECT name FROM users WHERE id = ?").get(userId) as any;
  const myName = String(me?.name ?? "").trim() || "我";
  // getPeer 已经把「我」给对方的备注名套到 name 上。
  const peer = getPeer(db, conversation.id, userId);
  return `${myName}和${peer.name}的聊天记录`;
}

/**
 * 把一段聊天打包成一条 `type: "chat_record"` 消息转发到一个或多个会话。
 *
 * 和普通转发不同：记录是快照——发送者名字 / 头像色 / 类型 / 正文 / 时间都固化进
 * content，图片 / 语音 / 文件按目标会话各复制一份媒体，原消息事后撤回也不影响记录。
 */
export function forwardChatRecord(
  db: DB,
  sourceConversationId: string,
  userId: string,
  messageIds: string[],
  targetConversationIds: string[],
  /** 媒体文件根目录；图片 / 语音 / 文件要复制一份到目标会话。 */
  mediaDir?: string,
): Message[] {
  assertConversationReadable(db, sourceConversationId, userId);
  const ids = [...new Set(messageIds.map((id) => String(id)))].slice(
    0,
    CHAT_RECORD_ENTRIES_MAX,
  );
  if (!ids.length) throw new AppError(400, "请选择要转发的消息");
  const targets = [...new Set(targetConversationIds.map((id) => String(id)))].slice(
    0,
    MESSAGE_FORWARD_TARGETS_MAX,
  );
  if (!targets.length) throw new AppError(400, "请选择转发目标");

  const placeholders = ids.map(() => "?").join(",");
  const rows = db
    .prepare(
      `SELECT * FROM messages WHERE conversation_id = ? AND id IN (${placeholders})
       ORDER BY seq ASC`,
    )
    .all(sourceConversationId, ...ids) as any[];
  // 有一条不存在就整体 404：不能让客户端以为选中的消息都进了记录。
  if (rows.length !== ids.length) {
    throw new AppError(404, "要转发的消息不存在");
  }
  for (const row of rows) {
    if (row.recalled_at) {
      throw new AppError(400, "已撤回的消息不能转成聊天记录");
    }
    if (!isForwardableMessageType(row.type)) {
      throw new AppError(400, "这类消息不能转成聊天记录");
    }
  }

  const sourceConversation = getConversation(db, sourceConversationId);
  if (!sourceConversation) throw new AppError(404, "会话不存在");
  const sourceKind: ChatRecordSourceKind =
    sourceConversation.kind === "group"
      ? "group"
      : sourceConversation.kind === "assistant"
        ? "assistant"
        : "direct";
  const title = chatRecordTitleFor(db, sourceConversation, userId);
  const profiles = chatRecordSenderProfiles(
    db,
    sourceConversation,
    userId,
    rows.map((row) => String(row.sender_id)),
  );

  const created: Message[] = [];
  for (const target of targets) {
    if (!isMember(db, target, userId)) {
      throw new AppError(403, "你不在目标会话里");
    }
    const targetConversation = getConversation(db, target);
    if (targetConversation?.kind === "direct") {
      const peer = getPeer(db, target, userId);
      // 单向拉黑：目标对方拉黑了我才拒绝；我拉黑了对方仍然可以转成聊天记录发过去。
      if (hasBlocked(db, peer.id, userId)) {
        throw new AppError(403, "对方已将你拉黑，无法转发给 TA");
      }
    }
    // 每个目标会话各复制一份媒体：记录里的媒体必须属于「转发者 + 目标会话」，
    // 才能通过 createMessage 的 chat_record 媒体校验。
    const entries: ChatRecordEntry[] = rows.map((row) => {
      const profile = profiles.get(String(row.sender_id)) ?? {
        name: "未知成员",
        avatarColor: CHAT_RECORD_AVATAR_FALLBACK,
      };
      const content =
        row.type === "image" || row.type === "voice" || row.type === "file"
          ? cloneForwardedMediaContent(
              db,
              { content: row.content, conversation_id: sourceConversationId },
              userId,
              target,
              mediaDir,
            )
          : String(row.content ?? "");
      return {
        senderId: String(row.sender_id),
        senderName: profile.name,
        senderAvatarColor: profile.avatarColor,
        type: row.type as ChatRecordEntryType,
        content,
        createdAt: Number(row.created_at),
        sourceMessageId: String(row.id),
      };
    });
    created.push(
      createMessage(
        db,
        target,
        userId,
        JSON.stringify({ title, sourceKind, entries }),
        undefined,
        "chat_record",
      ),
    );
  }
  return created;
}

/* ══════════════════ P1：群投票消息 ══════════════════ */

/**
 * 建投票并发一条 type='poll' 的消息。
 * 投票行和消息行分两步写：先建 poll 拿到 id，再作为消息正文发出去。
 * 第二步失败会把 poll 删掉，避免留下一条没人看得见的孤儿投票。
 */
export function createPollMessage(
  db: DB,
  conversationId: string,
  creatorId: string,
  input: {
    question: unknown;
    options: unknown;
    multi?: unknown;
    anonymous?: unknown;
    clientMsgId?: string;
  },
): { message: Message; poll: PollState } {
  const conversation = getConversation(db, conversationId);
  if (!conversation) throw new AppError(404, "会话不存在");
  if (conversation.kind !== "group") {
    throw new AppError(400, "投票只在群聊里可用");
  }
  const poll = createPoll(db, conversationId, creatorId, input);
  try {
    const message = createMessage(
      db,
      conversationId,
      creatorId,
      JSON.stringify({ pollId: poll.id }),
      input.clientMsgId,
      "text",
    );
    // createMessage 会把类型写成 text；这里补一条 UPDATE 改成 poll。
    db.prepare("UPDATE messages SET type = 'poll' WHERE id = ?").run(message.id);
    const row = db.prepare("SELECT * FROM messages WHERE id = ?").get(message.id) as any;
    const hydrated = hydrateMessages(db, conversationId, creatorId, [mapMessage(row)])[0];
    return { message: hydrated, poll: getPollState(db, poll.id, creatorId)! };
  } catch (error) {
    db.prepare("DELETE FROM polls WHERE id = ?").run(poll.id);
    throw error;
  }
}

/* ══════════════════ P1：定时发送 ══════════════════ */

function mapScheduled(row: any): ScheduledMessage {
  return {
    id: row.id,
    conversationId: row.conversation_id,
    userId: row.user_id,
    type: row.type,
    content: row.content,
    replyToId: row.reply_to_id ?? null,
    sendAt: Number(row.send_at),
    status: row.status,
    messageId: row.message_id ?? null,
    createdAt: Number(row.created_at),
  };
}

export function createScheduledMessage(
  db: DB,
  conversationId: string,
  userId: string,
  input: {
    content: unknown;
    sendAt: unknown;
    replyToId?: unknown;
    clientMsgId?: unknown;
  },
): ScheduledMessage {
  assertConversationReadable(db, conversationId, userId);
  const content = truncateMessageText(String(input.content ?? "").trim());
  if (!content) throw new AppError(400, "定时消息不能为空");
  const sendAt = Number(input.sendAt);
  if (!Number.isFinite(sendAt)) throw new AppError(400, "发送时间不合法");
  const now = Date.now();
  if (sendAt < now + SCHEDULE_MIN_AHEAD_MS) {
    throw new AppError(400, "定时发送至少要 1 分钟以后");
  }
  if (sendAt > now + SCHEDULE_MAX_AHEAD_MS) {
    throw new AppError(400, "最多只能定时 30 天以内");
  }
  const pending = db
    .prepare(
      "SELECT COUNT(*) AS n FROM scheduled_messages WHERE conversation_id = ? AND user_id = ? AND status = 'pending'",
    )
    .get(conversationId, userId) as any;
  if (Number(pending?.n ?? 0) >= SCHEDULE_PENDING_MAX) {
    throw new AppError(400, `一个会话最多排 ${SCHEDULE_PENDING_MAX} 条定时消息`);
  }
  const replyToId = input.replyToId ? String(input.replyToId) : null;
  if (replyToId) resolveReplySnapshot(db, conversationId, replyToId);
  const id = `s_${randomUUID()}`;
  db.prepare(
    `INSERT INTO scheduled_messages
     (id, conversation_id, user_id, type, content, reply_to_id, client_msg_id, send_at, status, created_at)
     VALUES (?, ?, ?, 'text', ?, ?, ?, ?, 'pending', ?)`,
  ).run(
    id,
    conversationId,
    userId,
    content,
    replyToId,
    input.clientMsgId ? String(input.clientMsgId) : null,
    Math.floor(sendAt),
    now,
  );
  return mapScheduled(
    db.prepare("SELECT * FROM scheduled_messages WHERE id = ?").get(id) as any,
  );
}

export function listScheduledMessages(
  db: DB,
  conversationId: string,
  userId: string,
): ScheduledMessage[] {
  if (!isMember(db, conversationId, userId)) {
    throw new AppError(403, "你不在这个会话里");
  }
  const rows = db
    .prepare(
      "SELECT * FROM scheduled_messages WHERE conversation_id = ? AND user_id = ? AND status = 'pending' ORDER BY send_at ASC",
    )
    .all(conversationId, userId) as any[];
  return rows.map(mapScheduled);
}

export function cancelScheduledMessage(
  db: DB,
  scheduledId: string,
  userId: string,
): ScheduledMessage {
  const row = db
    .prepare("SELECT * FROM scheduled_messages WHERE id = ?")
    .get(scheduledId) as any;
  if (!row) throw new AppError(404, "定时消息不存在");
  if (row.user_id !== userId) throw new AppError(403, "只能取消自己的定时消息");
  if (row.status === "pending") {
    db.prepare("UPDATE scheduled_messages SET status = 'cancelled' WHERE id = ?").run(
      scheduledId,
    );
  }
  return mapScheduled(
    db.prepare("SELECT * FROM scheduled_messages WHERE id = ?").get(scheduledId) as any,
  );
}

/**
 * 到点就发：把 status='pending' 且 send_at <= now 的记录逐条转成真实消息。
 * 返回真正发出去的消息，调用方负责广播。
 */
export function flushDueScheduledMessages(
  db: DB,
  now = Date.now(),
): Array<{ message: Message; scheduled: ScheduledMessage }> {
  const rows = db
    .prepare(
      "SELECT * FROM scheduled_messages WHERE status = 'pending' AND send_at <= ? ORDER BY send_at ASC LIMIT 50",
    )
    .all(now) as any[];
  const sent: Array<{ message: Message; scheduled: ScheduledMessage }> = [];
  for (const row of rows) {
    const scheduled = mapScheduled(row);
    try {
      const message = createMessage(
        db,
        scheduled.conversationId,
        scheduled.userId,
        scheduled.content,
        scheduled.clientMsgId ?? undefined,
        "text",
        { replyToId: scheduled.replyToId },
      );
      db.prepare(
        "UPDATE scheduled_messages SET status = 'sent', message_id = ? WHERE id = ?",
      ).run(message.id, scheduled.id);
      sent.push({ message, scheduled: { ...scheduled, status: "sent", messageId: message.id } });
    } catch {
      // 会话被删、被拉黑等情况：标记成 cancelled，别让它每分钟重试一次。
      db.prepare(
        "UPDATE scheduled_messages SET status = 'cancelled' WHERE id = ?",
      ).run(scheduled.id);
    }
  }
  return sent;
}

/* ══════════════════ P1：消息搜索 ══════════════════ */

/** 搜索结果里一句话最多留多少字作为 snippet。 */
const SEARCH_SNIPPET_MAX = 120;

/**
 * 在当前用户所有会话里搜正文。
 * 只搜纯文本（媒体、通话、系统消息没有可搜的字），用 LIKE 而不是 FTS5：
 * 中文没有空格，FTS5 的分词反而更差，而 LIKE 在这个数据量下足够快。
 */
export function searchMessages(
  db: DB,
  userId: string,
  query: string,
  options: { conversationId?: string; limit?: number } = {},
): MessageSearchHit[] {
  const keyword = String(query ?? "").trim();
  if (keyword.length < 1) throw new AppError(400, "请输入搜索关键词");
  const limit = Math.min(Math.max(Math.floor(options.limit ?? 30) || 30, 1), 100);
  const mine = db
    .prepare("SELECT conversation_id FROM conversation_members WHERE user_id = ?")
    .all(userId) as any[];
  const conversationIds = mine.map((row) => row.conversation_id as string);
  if (!conversationIds.length) return [];
  const scoped = options.conversationId
    ? conversationIds.filter((id) => id === options.conversationId)
    : conversationIds;
  if (!scoped.length) return [];

  // 读取权限即搜索权限：单向拉黑下双方会话和聊天记录都保留、都还能读，
  // 这里不再按拉黑关系过滤；能搜到的范围只由「自己是不是会话成员」决定。
  const escaped = keyword.replace(/[%_\\]/g, (char) => `\\${char}`);
  const placeholders = scoped.map(() => "?").join(",");
  const rows = db
    .prepare(
      `SELECT * FROM messages
       WHERE conversation_id IN (${placeholders})
         AND recalled_at IS NULL
         AND type IN ('text', 'file', 'image', 'voice', 'sticker', 'poll', 'gift')
         AND id NOT IN (SELECT message_id FROM message_deletions WHERE user_id = ?)
         AND seq > COALESCE((
           SELECT cleared_seq FROM conversation_members cm
           WHERE cm.conversation_id = messages.conversation_id AND cm.user_id = ?
         ), 0)
         AND content LIKE ? ESCAPE '\\'
       ORDER BY created_at DESC
       LIMIT ?`,
    )
    .all(...scoped, userId, userId, `%${escaped}%`, limit) as any[];

  const byConversation = new Map<string, any[]>();
  for (const row of rows) {
    const list = byConversation.get(row.conversation_id) ?? [];
    list.push(row);
    byConversation.set(row.conversation_id, list);
  }
  const hydrated = new Map<string, Message>();
  for (const [conversationId, list] of byConversation) {
    for (const message of hydrateMessages(
      db,
      conversationId,
      userId,
      list.map(mapMessage),
    )) {
      hydrated.set(message.id, message);
    }
  }

  return rows
    .filter((row) => hydrated.has(row.id))
    .map((row) => {
      const { title, kind } = conversationTitleFor(db, row.conversation_id, userId);
      const message = hydrated.get(row.id)!;
      return {
        message,
        conversationId: row.conversation_id as string,
        conversationTitle: title,
        conversationKind: kind,
        snippet: buildSearchSnippet(message, keyword),
      };
    });
}

/** 截一段带关键词上下文的摘要。图片/文件/语音按类型给一个可读的占位描述。 */
function buildSearchSnippet(message: Message, keyword: string): string {
  if (message.type !== "text" && message.type !== "poll") {
    return replyPreviewOf(message.type, message.content);
  }
  if (message.type === "poll") return "[投票]";
  const text = message.content;
  const index = text.toLowerCase().indexOf(keyword.toLowerCase());
  if (index < 0) return Array.from(text).slice(0, SEARCH_SNIPPET_MAX).join("");
  const start = Math.max(0, index - 40);
  const end = Math.min(text.length, index + keyword.length + 60);
  const piece = text.slice(start, end);
  return `${start > 0 ? "…" : ""}${piece}${end < text.length ? "…" : ""}`;
}

export function createSystemMessage(
  db: DB,
  conversationId: string,
  content: string,
): Message {
  const id = `m_${randomUUID()}`;
  const now = Date.now();
  db.exec("BEGIN IMMEDIATE");
  try {
    const seqRow = db
      .prepare(
        "SELECT COALESCE(MAX(seq), 0) + 1 AS seq FROM messages WHERE conversation_id = ?",
      )
      .get(conversationId) as any;
    const seq = Number(seqRow.seq);
    db.prepare(
      `INSERT INTO messages
       (id, conversation_id, seq, sender_id, type, content, client_msg_id, created_at)
       VALUES (?, ?, ?, 'system', 'system', ?, ?, ?)`,
    ).run(id, conversationId, seq, content, `sys_${randomUUID()}`, now);
    db.exec("COMMIT");
    return {
      id,
      conversationId,
      seq,
      senderId: "system",
      type: "system",
      content,
      createdAt: now,
    };
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

/**
 * 通话结束后写进会话的通话记录。sender 固定为发起方，方便客户端区分
 * “你发起 / 对方发起”；content 是 shared/callRecords.ts 里的 CallRecord JSON。
 */
export function createCallMessage(
  db: DB,
  conversationId: string,
  callerId: string,
  record: CallRecord,
): Message {
  const conversation = getConversation(db, conversationId);
  if (!conversation) throw new AppError(404, "会话不存在");
  if (!isMember(db, conversationId, callerId)) {
    throw new AppError(403, "你不在这个会话里");
  }
  const content = JSON.stringify({
    callType: record.callType,
    status: record.status,
    duration: Math.max(0, Math.floor(record.duration)),
    ...(record.group
      ? {
          group: true,
          participants: Math.max(1, Math.floor(record.participants ?? 1)),
        }
      : {}),
  });
  const id = `m_${randomUUID()}`;
  const now = Date.now();
  db.exec("BEGIN IMMEDIATE");
  try {
    const seqRow = db
      .prepare(
        "SELECT COALESCE(MAX(seq), 0) + 1 AS seq FROM messages WHERE conversation_id = ?",
      )
      .get(conversationId) as any;
    const seq = Number(seqRow.seq);
    db.prepare(
      `INSERT INTO messages
       (id, conversation_id, seq, sender_id, type, content, client_msg_id, created_at)
       VALUES (?, ?, ?, ?, 'call', ?, ?, ?)`,
    ).run(id, conversationId, seq, callerId, content, `call_${randomUUID()}`, now);
    db.exec("COMMIT");
    return {
      id,
      conversationId,
      seq,
      senderId: callerId,
      type: "call",
      content,
      createdAt: now,
    };
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

export function markRead(
  db: DB,
  conversationId: string,
  userId: string,
  seq: number,
): { seq: number; changed: boolean } {
  if (!isMember(db, conversationId, userId)) {
    throw new AppError(403, "你不在这个会话里");
  }
  const maxRow = db
    .prepare(
      "SELECT COALESCE(MAX(seq), 0) AS seq FROM messages WHERE conversation_id = ?",
    )
    .get(conversationId) as any;
  const maxSeq = Number(maxRow.seq);
  const requested = Number.isFinite(seq) ? Math.floor(seq) : 0;
  const target = Math.min(Math.max(requested, 0), maxSeq);
  const currentRow = db
    .prepare(
      "SELECT last_read_seq, marked_unread FROM conversation_members WHERE conversation_id = ? AND user_id = ?",
    )
    .get(conversationId, userId) as any;
  const current = Number(currentRow?.last_read_seq ?? 0);
  const marked = Boolean(currentRow?.marked_unread);
  if (target <= current && !marked) return { seq: current, changed: false };
  // marked_unread 是「我看着已读但想稍后处理」的独立标记；结束查看时无论阅读水位
  // 是否前进都要清掉它，否则用户重新打开会话仍会看到 1 条假未读。
  db.prepare(
    "UPDATE conversation_members SET last_read_seq = MAX(last_read_seq, ?), marked_unread = 0 WHERE conversation_id = ? AND user_id = ?",
  ).run(target, conversationId, userId);
  // 只清掉 marked_unread 时也视作 changed：让同账号其它设备收到已读广播、
  // 把「标为未读」的标记一起清掉；对端看到的是同一个已读水位，不会倒退。
  return { seq: Math.max(current, target), changed: target > current || marked };
}

/**
 * 标为未读：只影响自己的会话列表，不动 last_read_seq，也不影响对方的已读回执。
 * 用单独的 marked_unread 列，而不是把阅读水位倒退，避免把已读回执改成未读。
 * 打开会话时 markRead 会清掉这个标记。
 */
export function markConversationUnread(
  db: DB,
  conversationId: string,
  userId: string,
): ConversationSummary {
  if (!isMember(db, conversationId, userId)) {
    throw new AppError(403, "你不在这个会话里");
  }
  const conversation = getConversation(db, conversationId);
  if (!conversation) throw new AppError(404, "会话不存在");
  if (conversation.kind === "assistant") {
    throw new AppError(400, "文件传输助手不需要标为未读");
  }
  const clearedRow = db
    .prepare(
      "SELECT cleared_seq FROM conversation_members WHERE conversation_id = ? AND user_id = ?",
    )
    .get(conversationId, userId) as any;
  const last = getLastMessage(db, conversationId, Number(clearedRow?.cleared_seq ?? 0));
  if (!last) throw new AppError(400, "没有可标为未读的消息");
  db.prepare(
    "UPDATE conversation_members SET marked_unread = 1 WHERE conversation_id = ? AND user_id = ?",
  ).run(conversationId, userId);
  const summary = getConversationSummary(db, userId, conversationId);
  if (!summary) throw new AppError(404, "会话不存在");
  return summary;
}

/* ══════════════════ 会话「不显示」（多设备同步） ══════════════════ */

/**
 * 把会话从我自己的列表里藏起来（不清记录、不退群、不影响对方）。
 * 状态存服务端，所以手机藏了、桌面也跟着藏；换设备登录也一致。
 */
export function hideConversationForUser(
  db: DB,
  conversationId: string,
  userId: string,
  now = Date.now(),
): void {
  if (!getConversation(db, conversationId)) {
    throw new AppError(404, "会话不存在");
  }
  if (!isMember(db, conversationId, userId)) {
    throw new AppError(403, "你不在这个会话里");
  }
  db.prepare(
    `INSERT INTO conversation_hidden (user_id, conversation_id, hidden_at)
     VALUES (?, ?, ?)
     ON CONFLICT(user_id, conversation_id) DO UPDATE SET hidden_at = excluded.hidden_at`,
  ).run(userId, conversationId, now);
}

export function unhideConversationForUser(
  db: DB,
  conversationId: string,
  userId: string,
): void {
  db.prepare(
    "DELETE FROM conversation_hidden WHERE user_id = ? AND conversation_id = ?",
  ).run(userId, conversationId);
}

/** 我的隐藏会话 id 列表（bootstrap 下发，客户端据此过滤列表）。 */
export function listHiddenConversationIds(db: DB, userId: string): string[] {
  const rows = db
    .prepare(
      "SELECT conversation_id FROM conversation_hidden WHERE user_id = ? ORDER BY hidden_at DESC",
    )
    .all(userId) as any[];
  return rows.map((row) => String(row.conversation_id));
}

/**
 * 会话来了新消息：把所有人的隐藏标记清掉（微信式「有新消息会重新出现」）。
 * 只按 conversation_id 一条 DELETE，命中索引；表平时几乎是空的，开销可忽略。
 */
export function clearHiddenForConversation(
  db: DB,
  conversationId: string,
): void {
  db.prepare("DELETE FROM conversation_hidden WHERE conversation_id = ?").run(
    conversationId,
  );
}

/**
 * 清空聊天记录（只清自己的视图，消息本身保留给其他成员）。
 *
 * 把本人的 cleared_seq 水位推到当前最大 seq，读消息 / 列表预览 / 未读都会从这之后算；
 * 顺手把 last_read_seq 也抬到水位，保证未读清零。清空之后的新消息 seq 更大，照常可见。
 * 整个写操作放在一个事务里，避免和并发发消息交错导致水位算错。
 */
export function clearConversationHistory(
  db: DB,
  conversationId: string,
  userId: string,
): { cleared: number; clearedSeq: number } {
  if (!getConversation(db, conversationId)) {
    throw new AppError(404, "会话不存在");
  }
  if (!isMember(db, conversationId, userId)) {
    throw new AppError(403, "你不在这个会话里");
  }
  db.exec("BEGIN IMMEDIATE");
  try {
    const maxRow = db
      .prepare(
        "SELECT COALESCE(MAX(seq), 0) AS seq FROM messages WHERE conversation_id = ?",
      )
      .get(conversationId) as any;
    const maxSeq = Number(maxRow?.seq ?? 0);
    const memberRow = db
      .prepare(
        "SELECT cleared_seq FROM conversation_members WHERE conversation_id = ? AND user_id = ?",
      )
      .get(conversationId, userId) as any;
    const prevCleared = Number(memberRow?.cleared_seq ?? 0);
    // 只统计这次真正新清掉的条数（含自己发的、系统消息、通话记录等所有行）。
    const clearedRow = db
      .prepare(
        `SELECT COUNT(*) AS n FROM messages
         WHERE conversation_id = ? AND seq > ? AND seq <= ?`,
      )
      .get(conversationId, prevCleared, maxSeq) as any;
    const cleared = Number(clearedRow?.n ?? 0);
    const nextCleared = Math.max(maxSeq, prevCleared);
    // SQLite 的标量 MAX(a, b)：last_read_seq 只增不减，对方未读 / 已读回执不受影响。
    db.prepare(
      `UPDATE conversation_members
       SET cleared_seq = ?, last_read_seq = MAX(last_read_seq, ?), marked_unread = 0
       WHERE conversation_id = ? AND user_id = ?`,
    ).run(nextCleared, nextCleared, conversationId, userId);
    db.exec("COMMIT");
    return { cleared, clearedSeq: nextCleared };
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

/** 自建模式必须能在这个用户名下找到模板，否则按「未知的关系模式」拒绝。 */
function customDefinitionOfOwnMode(
  db: DB,
  userId: string,
  mode: string,
): RelationshipModeDefinition {
  const template = getCustomRelationshipModeForUser(db, userId, mode);
  if (!template) throw new AppError(400, "未知的关系模式");
  return customRelationshipDefinitionFromMode(template);
}

export function createInvite(
  db: DB,
  userId: string,
  mode: RelationshipMode,
): InviteCode {
  // AI 助手是系统账号：不绑定关系，也不生成邀请码（否则别人能通过邀请码和 AI 绑定）。
  if (isAiAssistantUserId(userId)) {
    throw new AppError(400, "AI 助手不能绑定关系");
  }
  const activeMode = requireRelationshipMode(mode);
  // 内置模式直接取 registry；自建模式必须是该用户创建的模式。
  const definition: RelationshipModeDefinition = isBuiltinRelationshipMode(
    activeMode,
  )
    ? RELATIONSHIP_MODE_MAP[activeMode]
    : customDefinitionOfOwnMode(db, userId, activeMode);
  if (getActiveBinding(db, userId, activeMode)) {
    throw new AppError(400, `你已经有一段${definition.shortLabel}关系了`);
  }
  // 旧行为：再次生成邀请码时作废自己所有还没用掉的邀请码（不论模式）。
  db.prepare("DELETE FROM invite_codes WHERE user_id = ? AND used_at IS NULL").run(
    userId,
  );
  let code = randomCode();
  for (let i = 0; i < 5; i += 1) {
    const exists = db
      .prepare("SELECT 1 AS ok FROM invite_codes WHERE code = ?")
      .get(code) as any;
    if (!exists) break;
    code = randomCode();
  }
  const expiresAt = Date.now() + INVITE_TTL;
  db.prepare(
    "INSERT INTO invite_codes (code, user_id, expires_at, mode) VALUES (?, ?, ?, ?)",
  ).run(code, userId, expiresAt, activeMode);
  return { code, expiresAt, mode: activeMode };
}

export function bindWithCode(
  db: DB,
  userId: string,
  codeInput: string,
): RelationshipState {
  // AI 助手不参与任何绑定关系（「和 AI 绑定」统一 400）。
  if (isAiAssistantUserId(userId)) {
    throw new AppError(400, "AI 助手不能绑定关系");
  }
  const code = codeInput.trim().toUpperCase();
  const invite = db
    .prepare(
      "SELECT * FROM invite_codes WHERE code = ? AND used_at IS NULL AND expires_at > ?",
    )
    .get(code, Date.now()) as any;
  // 契约 §4.5：先走普通邀请码（原逻辑一字不改），查不到再尝试关系承接码；
  // 两边都没命中仍抛原有「邀请码无效或已过期」。
  if (!invite) {
    const handedOver = acceptHandoverCode(db, userId, code);
    if (handedOver) return handedOver;
    throw new AppError(400, "邀请码无效或已过期");
  }
  // 绑定模式由邀请码决定：老邀请码没有 mode（或空值）按情侣兜底。
  const mode = bindingModeOf(invite);
  // 自建模式按邀请创建者的模板解析，绑定时把模板快照进绑定行；
  // 模板已被删（邀请码理论上同时作废，这里兜底）→ 400。
  let definition: RelationshipModeDefinition;
  let customSnapshot: CustomRelationshipSnapshot | null = null;
  if (isBuiltinRelationshipMode(mode)) {
    definition = RELATIONSHIP_MODE_MAP[mode];
  } else {
    const template = getCustomRelationshipModeForUser(db, invite.user_id, mode);
    if (!template) throw new AppError(400, "这个关系模式已经被删除了");
    definition = customRelationshipDefinitionFromMode(template);
    customSnapshot = {
      label: template.label,
      icon: template.icon,
      color: template.color,
    };
  }
  const inviter = getUserById(db, invite.user_id);
  const me = getUserById(db, userId);
  if (!inviter || !me) throw new AppError(404, "用户不存在");
  // 老库里如果残留着 AI 创建的邀请码，也不能绑定成功。
  if (inviter.isAi || me.isAi) {
    throw new AppError(400, "AI 助手不能绑定关系");
  }
  if (inviter.id === userId) throw new AppError(400, "不能和自己绑定");
  if (isBlockedBetween(db, userId, inviter.id)) {
    throw new AppError(400, "你们之间暂时无法绑定");
  }
  // 每种模式各 1 段；情侣模式沿用旧文案。
  if (getActiveBinding(db, userId, mode)) {
    throw new AppError(
      400,
      mode === "couple"
        ? "你已绑定情侣关系"
        : `你已经有一段${definition.shortLabel}关系了`,
    );
  }
  if (getActiveBinding(db, inviter.id, mode)) {
    throw new AppError(
      400,
      mode === "couple"
        ? "对方已绑定情侣关系"
        : `对方已经有一段${definition.shortLabel}关系了`,
    );
  }

  const pair = [inviter.id, userId].sort();
  // 同一个人之间只能有一段关系（任意模式），想换模式必须先解除。
  const existing = db
    .prepare(
      `SELECT * FROM couple_bindings
       WHERE user_low = ? AND user_high = ? AND status = 'active'
       LIMIT 1`,
    )
    .get(pair[0], pair[1]) as any;
  if (existing) {
    const existingDefinition = relationshipDefinitionOfBinding(existing);
    throw new AppError(
      400,
      `你们已经是${existingDefinition.shortLabel}关系了，先解除再换一种关系`,
    );
  }
  // 冷却按「同一对人 + 同一模式」算：换一种模式可以马上绑（如果两人之间已无关系）。
  const recentUnbind = db
    .prepare(
      `SELECT unbound_at FROM couple_bindings
       WHERE user_low = ? AND user_high = ? AND ${BINDING_MODE_SQL} = ?
         AND status = 'unbound'
         AND unbound_at > ?
       ORDER BY unbound_at DESC LIMIT 1`,
    )
    .get(pair[0], pair[1], mode, Date.now() - REBIND_COOLDOWN) as any;
  if (recentUnbind) {
    throw new AppError(400, "解除绑定后 7 天内不能和同一人重新绑定");
  }

  const conversationId = getOrCreateDirectConversation(db, inviter.id, userId);
  const bindingId = `b_${randomUUID()}`;
  const now = Date.now();
  db.exec("BEGIN IMMEDIATE");
  try {
    db.prepare("UPDATE invite_codes SET used_at = ? WHERE code = ?").run(now, code);
    db.prepare(
      `INSERT INTO couple_bindings
       (id, user_low, user_high, status, mode, custom_label, custom_icon,
        custom_color, initiated_by, created_at, bound_at)
       VALUES (?, ?, ?, 'active', ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      bindingId,
      [inviter.id, userId].sort()[0],
      [inviter.id, userId].sort()[1],
      mode,
      customSnapshot?.label ?? null,
      customSnapshot?.icon ?? null,
      customSnapshot?.color ?? null,
      inviter.id,
      now,
      now,
    );
    db.prepare(
      `INSERT INTO couple_settings
       (binding_id, read_receipts, theme, anniversary, updated_at)
       VALUES (?, ?, ?, ?, ?)`,
    ).run(
      bindingId,
      definition.readReceiptsDefault ? 1 : 0,
      definition.themes[0].id,
      // 默认纪念日 = 绑定当天的「北京时间日期」，必须和 getRelationshipState /
      // 恋爱空间 / 金币打卡的 loveDayKey / coinDayKey 口径一致。
      // 旧实现用 new Date(now).toISOString().slice(0,10)（UTC 日期）：在北京时间
      // 00:00–08:00 之间绑定会写成前一天，导致「在一起第 1 天」显示成第 2 天、
      // 恋爱报告里的纪念日比今天早一天。
      coinDayKey(now),
      now,
    );
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }

  const system = createSystemMessage(
    db,
    conversationId,
    `${me.name} 和 ${inviter.name} ${definition.systemBind}`,
  );
  void system;
  return getRelationshipState(db, userId, mode);
}

/** 解除原因归一：缺省 → other；未知值 400；admin / blocked 只允许服务端内部传。 */
function normalizeUnbindReason(reason?: RelationshipUnbindReason): RelationshipUnbindReason {
  if (reason === undefined || reason === null) return "other";
  if (reason === "admin" || reason === "blocked" || isHandoverReason(reason)) {
    return reason;
  }
  throw new AppError(400, HANDOVER_COPY.errors.unknownReason);
}

/**
 * 解除一段关系（契约 §4.1 / §4.7）。
 *
 * - 绑定行保留并归档：`status='unbound'` + `unbind_reason` + `unbound_at`；
 * - 系统消息按原因生成（handoverSystemMessage）；管理员强制解除 / 拉黑自动解除
 *   沿用旧文案（definition.systemUnbind），保持旧客户端行为不变；
 * - 返回刚归档的档案（当前用户视角），HTTP 层直接下发给客户端。
 */
export function unbind(
  db: DB,
  userId: string,
  mode: RelationshipMode,
  reason?: RelationshipUnbindReason,
): {
  conversationId: string;
  message: Message;
  mode: RelationshipMode;
  reason: RelationshipUnbindReason;
  archive: RelationshipArchive;
} {
  const unbindReason = normalizeUnbindReason(reason);
  const activeMode = requireRelationshipMode(mode);
  const binding = getActiveBinding(db, userId, activeMode);
  if (!binding) {
    // 没绑定时只能从模板 / registry 取 shortLabel 拼错误文案。
    const definition = relationshipDefinitionForUserMode(
      db,
      userId,
      activeMode,
    );
    throw new AppError(
      400,
      activeMode === "couple"
        ? "你还没有绑定情侣关系"
        : `你还没有绑定${definition.shortLabel}关系`,
    );
  }
  // 已绑定：定义以绑定快照为准，自建关系解绑文案 / 系统消息都沿用绑定时的名字。
  const definition = relationshipDefinitionOfBinding(binding);
  const partnerId =
    binding.user_low === userId ? binding.user_high : binding.user_low;
  const conversationId = getOrCreateDirectConversation(db, userId, partnerId);
  const now = Date.now();
  db.prepare(
    "UPDATE couple_bindings SET status = 'unbound', unbound_at = ?, unbind_reason = ? WHERE id = ?",
  ).run(now, unbindReason, binding.id);
  // 用户选的四种原因用承接文案（分手 / 结婚 / 换机 / 其他各一句）；
  // 管理员强制解除 / 拉黑自动解除是内部动作，保留旧的「情侣绑定已解除」文案。
  const internal = unbindReason === "admin" || unbindReason === "blocked";
  const content = internal
    ? definition.systemUnbind
    : handoverSystemMessage(handoverReason(unbindReason), definition.shortLabel);
  const message = createSystemMessage(db, conversationId, content);
  const archive = mapRelationshipArchive(
    db,
    userId,
    { ...binding, status: "unbound", unbound_at: now, unbind_reason: unbindReason },
    new Map(),
  );
  return {
    conversationId,
    message,
    mode: activeMode,
    reason: unbindReason,
    archive,
  };
}

/**
 * 生成一张关系承接码（契约 §4.4 / §4.7）。
 *
 * - 来源可以是**生效中**的关系（只允许情侣 → 家人，reason 强制 marriage），
 *   也可以是**已归档**的关系（toMode 合法即可，含「接回原关系」）；
 * - 生成时校验双方在目标模式都没有 active 关系；同一生成者再次生成会作废
 *   自己所有未使用的承接码（普通邀请码不受影响）；
 * - 本接口只生成码，不改变任何关系状态。
 */
export function createRelationshipHandoverInvite(
  db: DB,
  userId: string,
  fromBindingId: string,
  toMode: RelationshipMode,
): RelationshipHandoverInvite {
  if (isAiAssistantUserId(userId)) {
    throw new AppError(400, HANDOVER_COPY.errors.handoverAi);
  }
  const source = getBindingById(db, String(fromBindingId ?? ""));
  if (!source) throw new AppError(400, HANDOVER_COPY.errors.handoverNotFound);
  if (source.user_low !== userId && source.user_high !== userId) {
    throw new AppError(400, HANDOVER_COPY.errors.handoverNotFound);
  }
  const partnerId =
    source.user_low === userId ? String(source.user_high) : String(source.user_low);
  const partner = getUserById(db, partnerId);
  if (!partner) throw new AppError(400, HANDOVER_COPY.errors.handoverNotFound);
  if (partner.isAi) throw new AppError(400, HANDOVER_COPY.errors.handoverAi);

  const targetMode = requireRelationshipMode(toMode);
  const fromMode = bindingModeOf(source);
  const status = String(source.status);
  let definition: RelationshipModeDefinition;
  let reason: RelationshipHandoverReason;
  if (status === "active") {
    // 生效中的关系只允许「情侣 → 家人」（结婚承接），reason 强制 marriage。
    if (targetMode === fromMode) {
      throw new AppError(400, HANDOVER_COPY.errors.handoverSameMode);
    }
    if (fromMode !== "couple" || targetMode !== "family") {
      throw new AppError(400, HANDOVER_COPY.errors.handoverOnlyCouple);
    }
    definition = RELATIONSHIP_MODE_MAP.family;
    reason = "marriage";
  } else if (status === "unbound") {
    // 被拉黑的档案双方都看不到，等同于没有这段可承接的关系。
    if (String(source.unbind_reason ?? "") === "blocked") {
      throw new AppError(400, HANDOVER_COPY.errors.handoverNotFound);
    }
    const unboundAt = Number(source.unbound_at ?? source.created_at ?? 0);
    if (!unboundAt || isArchiveExpired(unboundAt)) {
      throw new AppError(400, HANDOVER_COPY.errors.handoverNotFound);
    }
    // 目标模式：内置模式或生成者自己的自建模板（模板被删 → 未知的关系模式）。
    definition = isBuiltinRelationshipMode(targetMode)
      ? RELATIONSHIP_MODE_MAP[targetMode]
      : customDefinitionOfOwnMode(db, userId, targetMode);
    reason = handoverReason(source.unbind_reason);
  } else {
    throw new AppError(400, HANDOVER_COPY.errors.handoverNotFound);
  }

  // 契约 §4.4：生成时校验双方在目标模式都没有 active 关系。
  if (getActiveBinding(db, userId, targetMode)) {
    throw new AppError(
      400,
      HANDOVER_COPY.errors.handoverModeTakenSelf(definition.shortLabel),
    );
  }
  if (getActiveBinding(db, partnerId, targetMode)) {
    throw new AppError(
      400,
      HANDOVER_COPY.errors.handoverModeTakenPeer(definition.shortLabel),
    );
  }

  // 同一生成者再次生成：作废自己所有未使用的承接码（不动普通邀请码）。
  db.prepare(
    "DELETE FROM relationship_handover_codes WHERE user_id = ? AND used_at IS NULL",
  ).run(userId);
  const now = Date.now();
  let code = randomHandoverCode();
  for (let i = 0; i < 5; i += 1) {
    const exists = db
      .prepare("SELECT 1 AS ok FROM relationship_handover_codes WHERE code = ?")
      .get(code) as any;
    if (!exists) break;
    code = randomHandoverCode();
  }
  const expiresAt = now + HANDOVER_CODE_TTL_MS;
  db.prepare(
    `INSERT INTO relationship_handover_codes
     (code, user_id, from_binding_id, from_mode, to_mode, reason, expires_at, used_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?)`,
  ).run(
    code,
    userId,
    String(source.id),
    fromMode,
    targetMode,
    reason,
    expiresAt,
    now,
  );
  return { code, expiresAt, mode: targetMode, fromMode, reason };
}

/**
 * http 广播用：只读窥探承接码（不消费），返回来源绑定 id；普通邀请码 / 不存在返回 null。
 * 承接成功后的「旧来源双方」广播需要它在 bindWithCode 消费之前拿到来源。
 */
export function peekHandoverCode(
  db: DB,
  code: string,
): { fromBindingId: string } | null {
  const normalized = String(code ?? "").trim().toUpperCase();
  if (!normalized) return null;
  const row = db
    .prepare("SELECT from_binding_id FROM relationship_handover_codes WHERE code = ?")
    .get(normalized) as any;
  return row ? { fromBindingId: String(row.from_binding_id) } : null;
}

/**
 * 接受一张关系承接码（契约 §2 / §4.5 / §4.7），成功返回新关系状态，未命中返回 null。
 *
 * - 普通邀请码 / 不存在的码 → null（由 bindWithCode 抛原有「邀请码无效或已过期」）；
 * - 承接码存在但已用 / 已过期 → 400「承接码无效或已过期」；
 * - 来源 active（结婚承接）：同一事务里先把旧关系置 unbound（reason=marriage）、
 *   插入新绑定、写 settings、消费承接码；接受方必须是来源的另一方；
 * - 来源 unbound（接回 / 换新账号）：接受方可以是任意用户（除生成者本人），
 *   且不能和生成者已经有一段 active 关系；
 * - 承接码接受**不受 7 天冷却限制**；主题 / 纪念日 / 已读默认值按契约 §2「承接后的数据」。
 */
export function acceptHandoverCode(
  db: DB,
  userId: string,
  codeInput: string,
): RelationshipState | null {
  if (isAiAssistantUserId(userId)) {
    throw new AppError(400, HANDOVER_COPY.errors.handoverAi);
  }
  const code = String(codeInput ?? "").trim().toUpperCase();
  if (!code) return null;
  const row = db
    .prepare("SELECT * FROM relationship_handover_codes WHERE code = ?")
    .get(code) as any;
  if (!row) return null;
  const invalid = () => new AppError(400, HANDOVER_COPY.errors.handoverCodeInvalid);
  const now = Date.now();
  if (row.used_at != null || Number(row.expires_at) <= now) throw invalid();
  const source = getBindingById(db, String(row.from_binding_id));
  if (!source) throw invalid();
  const generatorId = String(row.user_id);
  const sourceLow = String(source.user_low);
  const sourceHigh = String(source.user_high);
  if (generatorId !== sourceLow && generatorId !== sourceHigh) throw invalid();
  const status = String(source.status);
  if (status !== "active" && status !== "unbound") throw invalid();

  const me = getUserById(db, userId);
  if (!me) throw new AppError(401, "用户不存在");
  if (me.isAi) throw new AppError(400, HANDOVER_COPY.errors.handoverAi);
  const generator = getUserById(db, generatorId);
  if (!generator) throw invalid();
  if (generator.isAi) throw new AppError(400, HANDOVER_COPY.errors.handoverAi);
  // 生成者自己不能承接自己的码（同账号另一台设备也一样）。
  if (userId === generatorId) {
    throw new AppError(400, HANDOVER_COPY.errors.handoverSelf);
  }

  const fromMode = (typeof row.from_mode === "string" && row.from_mode
    ? row.from_mode
    : bindingModeOf(source)) as RelationshipMode;
  let peerId: string;
  if (status === "active") {
    // 结婚承接：接受方必须是来源的另一方（同两个人换一种模式）。
    if (userId !== sourceLow && userId !== sourceHigh) throw invalid();
    if (fromMode !== "couple" || String(row.to_mode) !== "family") throw invalid();
    peerId = userId === sourceLow ? sourceHigh : sourceLow;
  } else {
    // 接回 / 换新账号：接受方任意，生成者就是另一侧的「未变的一方」。
    peerId = generatorId;
  }
  if (isBlockedBetween(db, userId, peerId)) {
    throw new AppError(400, HANDOVER_COPY.errors.handoverBlocked);
  }

  const targetMode = requireRelationshipMode(row.to_mode);
  let definition: RelationshipModeDefinition;
  let customSnapshot: CustomRelationshipSnapshot | null = null;
  if (isBuiltinRelationshipMode(targetMode)) {
    definition = RELATIONSHIP_MODE_MAP[targetMode];
  } else {
    const template = getCustomRelationshipModeForUser(db, generatorId, targetMode);
    if (!template) throw new AppError(400, "这个关系模式已经被删除了");
    definition = customRelationshipDefinitionFromMode(template);
    customSnapshot = {
      label: template.label,
      icon: template.icon,
      color: template.color,
    };
  }

  if (status === "unbound") {
    // 契约 §2「同一对人」：换新账号承接时，不能和生成者已经有一段 active 关系。
    const pair = [userId, peerId].sort();
    const existing = db
      .prepare(
        `SELECT * FROM couple_bindings
         WHERE user_low = ? AND user_high = ? AND status = 'active'
         LIMIT 1`,
      )
      .get(pair[0], pair[1]) as any;
    if (existing) {
      const existingDefinition = relationshipDefinitionOfBinding(existing);
      throw new AppError(
        400,
        `你们已经是${existingDefinition.shortLabel}关系了，先解除再换一种关系`,
      );
    }
  }
  if (getActiveBinding(db, userId, targetMode)) {
    throw new AppError(
      400,
      HANDOVER_COPY.errors.handoverModeTakenSelf(definition.shortLabel),
    );
  }
  if (getActiveBinding(db, peerId, targetMode)) {
    throw new AppError(
      400,
      HANDOVER_COPY.errors.handoverModeTakenPeer(definition.shortLabel),
    );
  }

  // ── 承接后的数据（契约 §2）：锚点 / 天数 / 主题 / 已读默认值 ──
  const oldSettings = db
    .prepare("SELECT * FROM couple_settings WHERE binding_id = ?")
    .get(String(source.id)) as any;
  const oldAnchor = anchorOfBinding(oldSettings, source);
  const oldDays = handoverDays(oldAnchor, now);
  const oldLabel = handoverModeLabel(fromMode, customSnapshotOf(source)?.label);
  const oldTheme =
    typeof oldSettings?.theme === "string" ? oldSettings.theme : "";
  const theme =
    oldTheme && isRelationshipThemeAllowed(definition, oldTheme)
      ? relationshipTheme(definition, oldTheme).id
      : definition.themes[0].id;
  const anniversary =
    typeof oldSettings?.anniversary === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(oldSettings.anniversary)
      ? oldSettings.anniversary
      : formatHandoverDate(oldAnchor);
  const anniversarySetAt =
    oldSettings?.anniversary_set_at == null
      ? null
      : Number(oldSettings.anniversary_set_at);
  const bindingId = `b_${randomUUID()}`;
  const [pairLow, pairHigh] = [userId, peerId].sort();
  db.exec("BEGIN IMMEDIATE");
  try {
    // 并发兜底：事务里再确认一次承接码没被消费。
    const fresh = db
      .prepare("SELECT used_at FROM relationship_handover_codes WHERE code = ?")
      .get(code) as any;
    if (fresh?.used_at != null) throw invalid();
    if (status === "active") {
      // 结婚承接：旧情侣关系先归档（reason=marriage），再插新家人关系。
      db.prepare(
        `UPDATE couple_bindings
         SET status = 'unbound', unbound_at = ?, unbind_reason = 'marriage'
         WHERE id = ? AND status = 'active'`,
      ).run(now, String(source.id));
    }
    db.prepare(
      `INSERT INTO couple_bindings
       (id, user_low, user_high, status, mode, custom_label, custom_icon,
        custom_color, initiated_by, created_at, bound_at, handover_from_id,
        handover_from_mode, handover_from_label, handover_reason,
        handover_from_since, handover_from_days)
       VALUES (?, ?, ?, 'active', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      bindingId,
      pairLow,
      pairHigh,
      targetMode,
      customSnapshot?.label ?? null,
      customSnapshot?.icon ?? null,
      customSnapshot?.color ?? null,
      generatorId,
      now,
      now,
      String(source.id),
      fromMode,
      oldLabel,
      handoverReason(row.reason),
      oldAnchor,
      oldDays,
    );
    db.prepare(
      `INSERT INTO couple_settings
       (binding_id, read_receipts, theme, anniversary, anniversary_set_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(
      bindingId,
      definition.readReceiptsDefault ? 1 : 0,
      theme,
      anniversary,
      anniversarySetAt,
      now,
    );
    db.prepare("UPDATE relationship_handover_codes SET used_at = ? WHERE code = ?").run(
      now,
      code,
    );
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }

  // 《承接成功》系统消息写在新的两人会话里（http 层随后广播 message:new）。
  createSystemMessage(
    db,
    getOrCreateDirectConversation(db, userId, peerId),
    handoverSystemMessageDone(oldLabel, definition.shortLabel, oldDays),
  );
  return getRelationshipState(db, userId, targetMode);
}

export function updateRelationshipSettings(
  db: DB,
  userId: string,
  mode: RelationshipMode,
  patch: {
    readReceipts?: boolean;
    theme?: string;
    anniversary?: string | null;
    /** 情侣昵称：string 设置 / null 或空串清除 / 未传保持（仅情侣模式）。 */
    nickname?: string | null;
  },
): RelationshipState {
  const activeMode = requireRelationshipMode(mode);
  const binding = getActiveBinding(db, userId, activeMode);
  if (!binding) {
    const definition = relationshipDefinitionForUserMode(
      db,
      userId,
      activeMode,
    );
    throw new AppError(
      400,
      activeMode === "couple"
        ? "你还没有绑定情侣关系"
        : `你还没有绑定${definition.shortLabel}关系`,
    );
  }
  // 情侣昵称只属于情侣模式：兄弟 / 闺蜜 / 家人 / 自建关系没有这一步任务。
  // 未传 nickname 时不校验，改主题 / 已读 / 纪念日不受影响。
  if (patch.nickname !== undefined && activeMode !== "couple") {
    throw new AppError(400, "只有情侣空间可以设置情侣昵称");
  }
  // 已绑定：主题 / 已读默认值以绑定快照对应的定义为准。
  const definition = relationshipDefinitionOfBinding(binding);
  const current = db
    .prepare("SELECT * FROM couple_settings WHERE binding_id = ?")
    .get(binding.id) as any;
  const readReceipts =
    typeof patch.readReceipts === "boolean"
      ? patch.readReceipts
        ? 1
        : 0
      : Number(
          current?.read_receipts ??
            (definition.readReceiptsDefault ? 1 : 0),
        );
  // 主题按模式校验：未知 / 不属于该模式的主题保持原值（沿用旧行为）。
  const theme =
    typeof patch.theme === "string" &&
    isRelationshipThemeAllowed(definition, patch.theme)
      ? patch.theme
      : relationshipTheme(definition, current?.theme).id;
  const anniversary =
    patch.anniversary === null
      ? null
      : typeof patch.anniversary === "string" &&
          /^\d{4}-\d{2}-\d{2}$/.test(patch.anniversary)
        ? patch.anniversary
        : current?.anniversary ?? null;
  // anniversary_set_at 只在用户主动给合法日期 / 主动清空时变化：
  // 绑定默认日期、非法字符串、其它设置都不碰它（任务第②步仍算未完成）。
  const anniversarySetAt =
    patch.anniversary === null
      ? null
      : typeof patch.anniversary === "string" &&
          /^\d{4}-\d{2}-\d{2}$/.test(patch.anniversary)
        ? Date.now()
        : current?.anniversary_set_at == null
          ? null
          : Number(current.anniversary_set_at);
  // 昵称两列：未传时读 current 保留，改主题 / 已读 / 纪念日不会把昵称抹掉。
  let nicknameLow =
    typeof current?.nickname_low === "string" ? current.nickname_low : null;
  let nicknameHigh =
    typeof current?.nickname_high === "string" ? current.nickname_high : null;
  if (patch.nickname !== undefined) {
    // normalizeCoupleNickname 会把 null / "" / 全空白折叠成 ""，表示清除我自己那一列。
    const normalized = normalizeCoupleNickname(patch.nickname);
    if (normalized && !isValidCoupleNickname(normalized)) {
      throw new AppError(400, `情侣昵称最多 ${COUPLE_NICKNAME_MAX} 个字`);
    }
    const nextNickname = normalized || null;
    // 一人一列：user_low 写 nickname_low，另一方写 nickname_high。
    if (binding.user_low === userId) {
      nicknameLow = nextNickname;
    } else {
      nicknameHigh = nextNickname;
    }
  }

  db.prepare(
    `INSERT INTO couple_settings
     (binding_id, read_receipts, theme, anniversary, nickname_low,
      nickname_high, anniversary_set_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(binding_id) DO UPDATE SET
       read_receipts = excluded.read_receipts,
       theme = excluded.theme,
       anniversary = excluded.anniversary,
       nickname_low = excluded.nickname_low,
       nickname_high = excluded.nickname_high,
       anniversary_set_at = excluded.anniversary_set_at,
       updated_at = excluded.updated_at`,
  ).run(
    binding.id,
    readReceipts,
    theme,
    anniversary,
    nicknameLow,
    nicknameHigh,
    anniversarySetAt,
    Date.now(),
  );

  return getRelationshipState(db, userId, activeMode);
}

/** 旧接口兼容包装：只操作情侣模式。 */
export function updateCoupleSettings(
  db: DB,
  userId: string,
  patch: {
    readReceipts?: boolean;
    theme?: string;
    anniversary?: string | null;
    nickname?: string | null;
  },
): CoupleState {
  return updateRelationshipSettings(db, userId, "couple", patch);
}

/**
 * 管理员强制解除：把这个用户的每一段 active 关系都解除，返回解除明细
 * （带 partnerId，HTTP 层逐条广播 couple:updated + 系统消息）。
 * 原因固定 "admin"（档案可见、按 other 展示；系统消息沿用旧文案）。
 */
export function unbindAllRelationships(
  db: DB,
  userId: string,
): Array<{
  conversationId: string;
  message: Message;
  mode: RelationshipMode;
  partnerId: string;
  archive: RelationshipArchive;
}> {
  const results: Array<{
    conversationId: string;
    message: Message;
    mode: RelationshipMode;
    partnerId: string;
    archive: RelationshipArchive;
  }> = [];
  for (const binding of listActiveBindings(db, userId)) {
    const partnerId =
      binding.user_low === userId ? binding.user_high : binding.user_low;
    const result = unbind(db, userId, bindingModeOf(binding), "admin");
    results.push({ ...result, partnerId });
  }
  return results;
}

export function createGroup(
  db: DB,
  ownerId: string,
  rawName: string,
  memberIds: string[],
): ConversationSummary {
  const name = normalizeGroupName(rawName);
  if (!name) throw new AppError(400, "群名称不能为空");
  if (textLength(name) > GROUP_NAME_MAX) {
    throw new AppError(400, `群名称不能超过 ${GROUP_NAME_MAX} 个字`);
  }
  const owner = getUserById(db, ownerId);
  if (!owner) throw new AppError(401, "用户不存在");

  // AI 助手是系统账号：任何群（含邀请码入群）都不能有它。
  if (memberIds.some((id) => isAiAssistantUserId(id))) {
    throw new AppError(400, "AI 助手不能加入群聊");
  }
  const unique = [...new Set(memberIds.filter((id) => id && id !== ownerId))];
  const members = unique
    .map((id) => getUserById(db, id))
    .filter((user): user is User => Boolean(user));
  if (members.length === 0) throw new AppError(400, "至少邀请一位成员");
  if (members.length + 1 > 200) throw new AppError(400, "群成员不能超过 200 人");

  const id = `c_${randomUUID()}`;
  const now = Date.now();
  const color = AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)];
  const inviteCode = uniqueGroupCode(db);

  db.exec("BEGIN IMMEDIATE");
  try {
    db.prepare(
      `INSERT INTO conversations
       (id, direct_key, kind, name, avatar_color, owner_id, invite_code, created_at)
       VALUES (?, ?, 'group', ?, ?, ?, ?, ?)`,
    ).run(id, `group:${id}`, name, color, ownerId, inviteCode, now);
    db.prepare(
      `INSERT INTO conversation_members
       (conversation_id, user_id, last_read_seq, role, joined_at)
       VALUES (?, ?, 0, 'owner', ?)`,
    ).run(id, ownerId, now);
    for (const member of members) {
      db.prepare(
        `INSERT INTO conversation_members
         (conversation_id, user_id, last_read_seq, role, joined_at)
         VALUES (?, ?, 0, 'member', ?)`,
      ).run(id, member.id, now);
    }
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }

  createSystemMessage(db, id, `${owner.name} 创建了群聊“${name}”`);
  const summary = getConversationSummary(db, ownerId, id);
  if (!summary) throw new AppError(500, "群聊创建失败");
  return summary;
}

const GROUP_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function randomGroupCode(): string {
  const bytes = randomBytes(6);
  return [...bytes]
    .map((byte) => GROUP_CODE_ALPHABET[byte % GROUP_CODE_ALPHABET.length])
    .join("");
}

export function uniqueGroupCode(db: DB): string {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const code = randomGroupCode();
    const exists = db
      .prepare("SELECT 1 FROM conversations WHERE invite_code = ?")
      .get(code);
    if (!exists) return code;
  }
  throw new AppError(500, "生成群邀请码失败，请重试");
}

export function ensureGroupInviteCode(db: DB, groupId: string): string {
  const row = db
    .prepare("SELECT invite_code FROM conversations WHERE id = ?")
    .get(groupId) as { invite_code?: string | null } | undefined;
  if (row?.invite_code) return row.invite_code;
  const code = uniqueGroupCode(db);
  db.prepare("UPDATE conversations SET invite_code = ? WHERE id = ?").run(
    code,
    groupId,
  );
  return code;
}

export function getGroupInfo(
  db: DB,
  groupId: string,
  userId: string,
): GroupInfo {
  const conversation = getConversation(db, groupId);
  if (!conversation || conversation.kind !== "group") {
    throw new AppError(404, "群聊不存在");
  }
  if (!isMember(db, groupId, userId)) throw new AppError(403, "你不在这个群里");
  return {
    id: conversation.id,
    name: conversation.name || "群聊",
    ownerId: conversation.owner_id,
    inviteCode: ensureGroupInviteCode(db, groupId),
    createdAt: conversation.created_at,
    members: getConversationMembers(db, groupId, userId),
  };
}

/**
 * 修改群名称：只有群主可以改。改成和原来一样时不写系统消息，
 * 返回的 group 会立刻带上新名字，其他成员通过实时广播刷新。
 */
export function renameGroup(
  db: DB,
  groupId: string,
  actorId: string,
  rawName: string,
): {
  group: GroupInfo;
  message: Message | null;
  memberIds: string[];
  changed: boolean;
} {
  const conversation = getConversation(db, groupId);
  if (!conversation || conversation.kind !== "group") {
    throw new AppError(404, "群聊不存在");
  }
  if (!isMember(db, groupId, actorId)) {
    throw new AppError(403, "你不在这个群里");
  }
  if (getMemberRole(db, groupId, actorId) !== "owner") {
    throw new AppError(403, "只有群主可以修改群名称");
  }
  const name = normalizeGroupName(rawName);
  if (!name) throw new AppError(400, "群名称不能为空");
  if (textLength(name) > GROUP_NAME_MAX) {
    throw new AppError(400, `群名称不能超过 ${GROUP_NAME_MAX} 个字`);
  }
  const previous = conversation.name?.trim() || "群聊";
  const changed = name !== previous;
  if (changed) {
    db.prepare("UPDATE conversations SET name = ? WHERE id = ?").run(
      name,
      groupId,
    );
  }
  const actor = getUserById(db, actorId);
  const message = changed
    ? createSystemMessage(
        db,
        groupId,
        `${actor?.name ?? "群主"} 修改群名为“${name}”`,
      )
    : null;
  return {
    group: getGroupInfo(db, groupId, actorId),
    message,
    memberIds: getMemberIds(db, groupId),
    changed,
  };
}

export function joinGroupByCode(
  db: DB,
  userId: string,
  rawCode: string,
): {
  conversation: ConversationSummary;
  message: Message | null;
  remainingIds: string[];
} {
  const code = rawCode.trim().toUpperCase();
  if (!/^[A-Z0-9]{4,12}$/.test(code)) {
    throw new AppError(400, "请输入正确的群邀请码");
  }
  const row = db
    .prepare(
      "SELECT * FROM conversations WHERE kind = 'group' AND invite_code = ?",
    )
    .get(code) as any;
  if (!row) throw new AppError(404, "邀请码无效或已失效");
  const groupId = String(row.id);
  if (isMember(db, groupId, userId)) {
    const conversation = getConversationSummary(db, userId, groupId);
    if (!conversation) throw new AppError(404, "群聊不存在");
    return { conversation, message: null, remainingIds: getMemberIds(db, groupId) };
  }
  const existingIds = getMemberIds(db, groupId);
  if (existingIds.length >= 50) {
    throw new AppError(400, "群成员已满 200 人");
  }
  const user = getUserById(db, userId);
  if (!user) throw new AppError(401, "用户不存在");
  db.prepare(
    `INSERT OR IGNORE INTO conversation_members
     (conversation_id, user_id, last_read_seq, role, joined_at)
     VALUES (?, ?, 0, 'member', ?)`,
  ).run(groupId, userId, Date.now());
  const message = createSystemMessage(
    db,
    groupId,
    `${user.name} 通过邀请码加入群聊`,
  );
  const conversation = getConversationSummary(db, userId, groupId);
  if (!conversation) throw new AppError(500, "加入群聊失败");
  return { conversation, message, remainingIds: getMemberIds(db, groupId) };
}

/**
 * 管理员从审核中心「加入群聊」：不用邀请码、不用群主同意，以普通成员身份进群。
 * last_read_seq 直接对齐到当前最新一条，进群不会被几百条历史消息刷成未读。
 */
export function joinGroupAsAdmin(
  db: DB,
  groupId: string,
  adminId: string,
): {
  conversation: ConversationSummary;
  message: Message | null;
  remainingIds: string[];
  alreadyMember: boolean;
} {
  const conversation = getConversation(db, groupId);
  if (!conversation || conversation.kind !== "group") {
    throw new AppError(404, "群聊不存在");
  }
  const existingIds = getMemberIds(db, groupId);
  const current = getConversationSummary(db, adminId, groupId);
  if (isMember(db, groupId, adminId)) {
    if (!current) throw new AppError(404, "群聊不存在");
    return { conversation: current, message: null, remainingIds: existingIds, alreadyMember: true };
  }
  if (existingIds.length >= 200) {
    throw new AppError(400, "群成员已满 200 人");
  }
  const admin = getUserById(db, adminId);
  if (!admin) throw new AppError(401, "用户不存在");
  const maxRow = db
    .prepare("SELECT COALESCE(MAX(seq), 0) AS seq FROM messages WHERE conversation_id = ?")
    .get(groupId) as any;
  db.prepare(
    `INSERT OR IGNORE INTO conversation_members
     (conversation_id, user_id, last_read_seq, role, joined_at)
     VALUES (?, ?, ?, 'member', ?)`,
  ).run(groupId, adminId, Number(maxRow?.seq ?? 0), Date.now());
  const message = createSystemMessage(db, groupId, `${admin.name} 加入了群聊`);
  // 自己刚进群的系统消息不算未读，否则会话列表上会挂一个红点。
  db.prepare(
    "UPDATE conversation_members SET last_read_seq = ? WHERE conversation_id = ? AND user_id = ?",
  ).run(message.seq, groupId, adminId);
  const summary = getConversationSummary(db, adminId, groupId);
  if (!summary) throw new AppError(500, "加入群聊失败");
  return {
    conversation: summary,
    message,
    remainingIds: getMemberIds(db, groupId),
    alreadyMember: false,
  };
}

export function addGroupMembers(
  db: DB,
  groupId: string,
  actorId: string,
  userIds: string[],
): { message: Message; remainingIds: string[] } {
  const conversation = getConversation(db, groupId);
  if (!conversation || conversation.kind !== "group") {
    throw new AppError(404, "群聊不存在");
  }
  if (getMemberRole(db, groupId, actorId) !== "owner") {
    throw new AppError(403, "只有群主可以邀请成员");
  }
  // AI 助手不能进群（任何入群路径共用这个守卫）。
  if (userIds.some((id) => isAiAssistantUserId(id))) {
    throw new AppError(400, "AI 助手不能加入群聊");
  }
  const existingIds = new Set(getMemberIds(db, groupId));
  const candidates = [...new Set(userIds)]
    .filter((id) => !existingIds.has(id))
    .map((id) => getUserById(db, id))
    .filter((user): user is User => Boolean(user));
  if (candidates.length === 0) throw new AppError(400, "没有可邀请的成员");
  if (existingIds.size + candidates.length > 200) {
    throw new AppError(400, "群成员不能超过 200 人");
  }
  const actor = getUserById(db, actorId);
  if (!actor) throw new AppError(401, "用户不存在");
  const now = Date.now();
  db.exec("BEGIN IMMEDIATE");
  try {
    for (const member of candidates) {
      db.prepare(
        `INSERT OR IGNORE INTO conversation_members
         (conversation_id, user_id, last_read_seq, role, joined_at)
         VALUES (?, ?, 0, 'member', ?)`,
      ).run(groupId, member.id, now);
    }
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  const names = candidates.map((member) => member.name).join("、");
  const message = createSystemMessage(db, groupId, `${actor.name} 邀请 ${names} 加入群聊`);
  return { message, remainingIds: getMemberIds(db, groupId) };
}

export function leaveGroup(
  db: DB,
  groupId: string,
  userId: string,
): { message: Message | null; remainingIds: string[]; deleted: boolean } {
  const conversation = getConversation(db, groupId);
  if (!conversation || conversation.kind !== "group") {
    throw new AppError(404, "群聊不存在");
  }
  if (!isMember(db, groupId, userId)) throw new AppError(403, "你不在这个群里");
  const user = getUserById(db, userId);
  const wasOwner =
    conversation.owner_id === userId || getMemberRole(db, groupId, userId) === "owner";

  db.prepare(
    "DELETE FROM conversation_members WHERE conversation_id = ? AND user_id = ?",
  ).run(groupId, userId);
  const remaining = db
    .prepare(
      `SELECT user_id FROM conversation_members
       WHERE conversation_id = ?
       ORDER BY joined_at ASC, rowid ASC LIMIT 1`,
    )
    .get(groupId) as any;

  if (!remaining) {
    db.prepare("DELETE FROM conversations WHERE id = ?").run(groupId);
    return { message: null, remainingIds: [], deleted: true };
  }

  if (wasOwner) {
    db.prepare(
      "UPDATE conversations SET owner_id = ? WHERE id = ?",
    ).run(remaining.user_id, groupId);
    db.prepare(
      "UPDATE conversation_members SET role = 'owner' WHERE conversation_id = ? AND user_id = ?",
    ).run(groupId, remaining.user_id);
  }

  const message = createSystemMessage(
    db,
    groupId,
    `${user?.name ?? "一位成员"} 退出了群聊`,
  );
  return { message, remainingIds: getMemberIds(db, groupId), deleted: false };
}

export function searchUserByPhone(db: DB, phone: string): User | null {
  const user = getUserByPhone(db, phone);
  // AI 账号的手机号是占位符（ai-assistant）：按号搜索永远搜不到它。
  return user?.isAi ? null : user;
}

/** 我拉黑的人（只有本人能看到；用于设置里的黑名单列表与解除拉黑）。 */
export function listBlockedUsers(db: DB, userId: string): User[] {
  const rows = db
    .prepare(
      `SELECT u.* FROM blocks b
       JOIN users u ON u.id = b.blocked_id
       WHERE b.user_id = ?
       ORDER BY b.created_at DESC`,
    )
    .all(userId) as any[];
  return rows.map(mapPublicUser);
}

/** 解除拉黑；返回 false 表示本来就没拉黑这个人。 */
export function unblockUser(
  db: DB,
  userId: string,
  blockedId: string,
): boolean {
  const result = db
    .prepare("DELETE FROM blocks WHERE user_id = ? AND blocked_id = ?")
    .run(userId, blockedId);
  return Number(result.changes) > 0;
}

export function blockUser(db: DB, userId: string, blockedId: string): void {
  if (userId === blockedId) throw new AppError(400, "不能屏蔽自己");
  if (!getUserById(db, blockedId)) throw new AppError(404, "用户不存在");
  db.prepare(
    "INSERT OR IGNORE INTO blocks (user_id, blocked_id, created_at) VALUES (?, ?, ?)",
  ).run(userId, blockedId, Date.now());
}

export function report(
  db: DB,
  reporterId: string,
  targetType: string,
  targetId: string,
  reason: string,
): void {
  const text = reason.trim();
  if (!text) throw new AppError(400, "请填写举报原因");
  if ([...text].length > 200) throw new AppError(400, "举报原因不能超过 200 个字");
  if (!["user", "message", "moment", "moment_comment"].includes(targetType)) {
    throw new AppError(400, "不支持的举报类型");
  }
  if (targetType === "moment") {
    const row = getMomentRow(db, targetId);
    if (!row) throw new AppError(404, "动态不存在或已删除");
    if (row.author_id === reporterId) throw new AppError(400, "不能举报自己的动态");
    if (!canViewMoment(db, targetId, reporterId)) {
      throw new AppError(403, "你无权举报这条动态");
    }
  }
  if (targetType === "moment_comment") {
    const comment = db
      .prepare("SELECT * FROM moment_comments WHERE id = ?")
      .get(targetId) as any;
    if (!comment) throw new AppError(404, "评论不存在或已删除");
    if (comment.author_id === reporterId) throw new AppError(400, "不能举报自己的评论");
    if (!canViewMoment(db, comment.moment_id, reporterId)) {
      throw new AppError(403, "你无权举报这条评论");
    }
  }
  if (targetType === "user") {
    if (!getUserById(db, targetId)) throw new AppError(404, "用户不存在");
    if (targetId === reporterId) throw new AppError(400, "不能举报自己");
  }
  const duplicate = db
    .prepare(
      "SELECT 1 AS ok FROM reports WHERE reporter_id = ? AND target_type = ? AND target_id = ? AND status = 'open'",
    )
    .get(reporterId, targetType, targetId) as any;
  if (duplicate?.ok) throw new AppError(409, "这条内容你已经举报过了，我们会尽快处理");
  db.prepare(
    `INSERT INTO reports (id, reporter_id, target_type, target_id, reason, status, created_at)
     VALUES (?, ?, ?, ?, ?, 'open', ?)`,
  ).run(`r_${randomUUID()}`, reporterId, targetType, targetId, text, Date.now());
}

/** 朋友圈的产品约束；前端展示字数/张数上限时复用同一组数字。 */
export const MOMENT_LIMITS = {
  maxImages: 9,
  maxText: 500,
  maxLocation: 30,
  maxComment: 200,
  imageMaxBytes: 20 * 1024 * 1024,
  videoMaxBytes: 50 * 1024 * 1024,
  videoMaxDuration: 60,
  maxGroups: 20,
  maxGroupMembers: 50,
  /** 单条动态最多选择多少个好友作为可见/不可见对象。 */
  maxAudience: 200,
  /** 上传后一直没发布的内容，超过这个时间在下次发布时清理。 */
  orphanTtl: DAY,
} as const;

const HISTORY_WINDOW_MS: Record<MomentHistoryVisibility, number> = {
  all: 0,
  "3d": 3 * DAY,
  "1m": 30 * DAY,
  "6m": 183 * DAY,
};

export function isMomentHistoryVisibility(
  value: unknown,
): value is MomentHistoryVisibility {
  return (
    typeof value === "string" &&
    Object.prototype.hasOwnProperty.call(HISTORY_WINDOW_MS, value)
  );
}

export type MomentMediaRecord = {
  id: string;
  momentId: string | null;
  ownerId: string;
  kind: "image" | "video" | "poster" | "link_thumb";
  mime: string;
  size: number;
  width?: number;
  height?: number;
  durationMs?: number;
  posterMediaId?: string | null;
  path: string;
  createdAt: number;
};

type MomentRow = {
  id: string;
  author_id: string;
  content: string;
  location: string | null;
  created_at: number;
  visibility: MomentVisibility;
  is_public: boolean;
  status: MomentStatus;
  link_url: string | null;
  link_title: string | null;
  link_description: string | null;
  link_site: string | null;
  review_reason: string | null;
  video_poster_id: string | null;
  music: MomentMusic | null;
};

function momentMediaUrl(mediaId: string): string {
  return `/api/moments/media/${encodeURIComponent(mediaId)}/file`;
}

function mapMomentMedia(row: any): MomentMediaRecord {
  return {
    id: row.id,
    momentId: row.moment_id ?? null,
    ownerId: row.owner_id,
    kind: row.kind === "video" || row.kind === "poster" || row.kind === "link_thumb"
      ? row.kind
      : "image",
    mime: row.mime,
    size: Number(row.size),
    width: row.width == null ? undefined : Number(row.width),
    height: row.height == null ? undefined : Number(row.height),
    durationMs: row.duration_ms == null ? undefined : Number(row.duration_ms),
    posterMediaId: row.poster_media_id ?? null,
    path: row.file_path,
    createdAt: Number(row.created_at),
  };
}

function mapMomentRow(row: any): MomentRow {
  return {
    id: String(row.id),
    author_id: String(row.author_id),
    content: String(row.content ?? ""),
    location: row.location ?? null,
    created_at: Number(row.created_at),
    visibility:
      row.visibility === "include" || row.visibility === "exclude"
        ? row.visibility
        : "all",
    is_public: Boolean(row.is_public),
    status:
      row.status === "pending" || row.status === "rejected"
        ? row.status
        : "published",
    link_url: row.link_url ?? null,
    link_title: row.link_title ?? null,
    link_description: row.link_description ?? null,
    link_site: row.link_site ?? null,
    review_reason: row.review_reason ?? null,
    video_poster_id: row.video_poster_id ?? null,
    music: parseMomentMusic(row.music_json),
  };
}

function mapMusicSource(value: unknown): MusicSource {
  return value === "netease" || value === "demo" ? value : "qq";
}

function mapMusicSong(row: any): MusicSong {
  return {
    id: String(row.id),
    title: String(row.title ?? ""),
    artist: String(row.artist ?? ""),
    album: row.album ?? undefined,
    source: mapMusicSource(row.source),
    externalUrl: row.external_url ?? undefined,
    previewUrl: row.preview_url ?? undefined,
    coverUrl: row.cover_url ?? undefined,
    coverCredit: row.cover_credit ?? undefined,
    coverImageUrl: row.cover_image_url ?? undefined,
    qqSongId: row.qq_song_id == null ? undefined : Number(row.qq_song_id),
    coverSeed: String(row.cover_seed ?? "default"),
    durationMs: row.duration_ms == null ? undefined : Number(row.duration_ms),
  };
}

/** 解析动态里的音乐快照；旧库/脏数据按“没有音乐卡片”处理，不影响整条动态。 */
function parseMomentMusic(raw: unknown): MomentMusic | null {
  if (typeof raw !== "string" || !raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<MomentMusic> | null;
    if (!value || typeof value !== "object") return null;
    if (
      typeof value.id !== "string" ||
      typeof value.title !== "string" ||
      typeof value.artist !== "string"
    ) {
      return null;
    }
    return {
      id: value.id,
      title: value.title,
      artist: value.artist,
      album: typeof value.album === "string" ? value.album : undefined,
      source: mapMusicSource(value.source),
      externalUrl:
        typeof value.externalUrl === "string" ? value.externalUrl : undefined,
      previewUrl:
        typeof value.previewUrl === "string" ? value.previewUrl : undefined,
      coverUrl:
        typeof value.coverUrl === "string" ? value.coverUrl : undefined,
      coverCredit:
        typeof value.coverCredit === "string" ? value.coverCredit : undefined,
      coverImageUrl:
        typeof value.coverImageUrl === "string"
          ? value.coverImageUrl
          : undefined,
      qqSongId:
        typeof value.qqSongId === "number" && Number.isFinite(value.qqSongId)
          ? value.qqSongId
          : undefined,
      coverSeed:
        typeof value.coverSeed === "string" && value.coverSeed
          ? value.coverSeed
          : "default",
      durationMs:
        typeof value.durationMs === "number" && Number.isFinite(value.durationMs)
          ? value.durationMs
          : undefined,
    };
  } catch {
    return null;
  }
}

/**
 * 曲库种子：内置演示曲目每次启动都补齐/更新（改 shared/music.ts 就能生效），
 * 不删除运营后加进来的行。
 */
function seedMusicCatalogIfNeeded(db: DB): void {
  const now = Date.now();
  const statement = db.prepare(
    `INSERT INTO music_songs
       (id, title, artist, album, source, external_url, preview_url,
        cover_url, cover_credit, cover_image_url, qq_song_id,
        cover_seed, duration_ms, sort_order, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       title = excluded.title,
       artist = excluded.artist,
       album = excluded.album,
       source = excluded.source,
       external_url = excluded.external_url,
       preview_url = excluded.preview_url,
       cover_image_url = excluded.cover_image_url,
       qq_song_id = excluded.qq_song_id,
       cover_seed = excluded.cover_seed,
       duration_ms = excluded.duration_ms,
       sort_order = excluded.sort_order`,
  );
  MUSIC_CATALOG.forEach((song, index) => {
    statement.run(
      song.id,
      song.title,
      song.artist,
      song.album ?? null,
      song.source,
      song.externalUrl ?? null,
      song.previewUrl ?? null,
      song.coverImageUrl ?? null,
      song.qqSongId ?? null,
      song.coverSeed,
      song.durationMs ?? null,
      index,
      now,
    );
  });
}

/** 朋友圈发布框的曲库搜索：歌名、歌手、专辑；q 为空返回推荐列表。 */
export function listMusicSongs(
  db: DB,
  query = "",
  limit: number = MUSIC_LIMITS.maxResults,
): MusicSong[] {
  const rawLimit = Number(limit);
  const size = Math.min(
    Math.max(Number.isFinite(rawLimit) ? Math.floor(rawLimit) : MUSIC_LIMITS.maxResults, 1),
    MUSIC_LIMITS.maxResults,
  );
  const keyword = String(query ?? "").trim().slice(0, MUSIC_LIMITS.maxQuery);
  let rows: any[];
  if (keyword) {
    // 用户输入里的 % / _ / \ 按普通字符匹配，避免变成通配符。
    const escaped = keyword.replace(/[\\%_]/g, (match) => `\\${match}`);
    const pattern = `%${escaped}%`;
    rows = db
      .prepare(
        `SELECT * FROM music_songs
         WHERE title LIKE ? ESCAPE '\\'
            OR artist LIKE ? ESCAPE '\\'
            OR album LIKE ? ESCAPE '\\'
         ORDER BY sort_order ASC, title ASC
         LIMIT ?`,
      )
      .all(pattern, pattern, pattern, size) as any[];
  } else {
    rows = db
      .prepare("SELECT * FROM music_songs ORDER BY sort_order ASC, title ASC LIMIT ?")
      .all(size) as any[];
  }
  return rows.map(mapMusicSong);
}

/** 发布时按 id 取曲库行；找不到返回 null（接口层转成 400）。 */
export function getMusicSong(db: DB, songId: string): MusicSong | null {
  const row = db.prepare("SELECT * FROM music_songs WHERE id = ?").get(songId) as any;
  return row ? mapMusicSong(row) : null;
}

/**
 * 好友 = 和我有单聊会话的人。只有互相是好友（且没有拉黑）才能看到对方的朋友圈，
 * 群成员关系不算好友，避免“进一个群就看到所有人照片”。
 */
export function listFriendIds(db: DB, userId: string): string[] {
  const rows = db
    .prepare(
      `SELECT DISTINCT cm2.user_id AS id
       FROM conversation_members cm1
       JOIN conversations c
         ON c.id = cm1.conversation_id AND c.kind = 'direct'
       JOIN conversation_members cm2
         ON cm2.conversation_id = cm1.conversation_id
       WHERE cm1.user_id = ? AND cm2.user_id <> ?`,
    )
    .all(userId, userId) as any[];
  const blocked = new Set(
    (
      db
        .prepare(
          `SELECT blocked_id AS id FROM blocks WHERE user_id = ?
           UNION
           SELECT user_id AS id FROM blocks WHERE blocked_id = ?`,
        )
        .all(userId, userId) as any[]
    ).map((row) => row.id),
  );
  return rows.map((row) => String(row.id)).filter((id) => !blocked.has(id));
}

function hasDirectConversation(db: DB, a: string, b: string): boolean {
  const row = db
    .prepare("SELECT 1 AS ok FROM conversations WHERE direct_key = ?")
    .get(directKey(a, b)) as any;
  return Boolean(row?.ok);
}

export function listAdminIds(db: DB): string[] {
  const rows = db
    .prepare("SELECT id FROM users WHERE is_admin = 1")
    .all() as any[];
  return rows.map((row) => String(row.id));
}

function listAllUserIds(db: DB): string[] {
  const rows = db.prepare("SELECT id FROM users").all() as any[];
  return rows.map((row) => String(row.id));
}

export function isAdminUser(db: DB, userId: string): boolean {
  const row = db
    .prepare("SELECT is_admin FROM users WHERE id = ?")
    .get(userId) as any;
  return Boolean(row?.is_admin);
}

function getMomentRow(db: DB, momentId: string): MomentRow | null {
  const row = db
    .prepare("SELECT * FROM moments WHERE id = ?")
    .get(momentId) as any;
  return row ? mapMomentRow(row) : null;
}

function listMomentAudience(db: DB, momentId: string): string[] {
  const rows = db
    .prepare("SELECT user_id FROM moment_audience WHERE moment_id = ?")
    .all(momentId) as any[];
  return rows.map((row) => String(row.user_id));
}

function historyCutoff(visibility: MomentHistoryVisibility): number {
  const ms = HISTORY_WINDOW_MS[visibility] ?? 0;
  return ms ? Date.now() - ms : 0;
}

function postVisibleTo(
  db: DB,
  row: MomentRow,
  viewerId: string,
  authorVisibility: MomentHistoryVisibility,
  audience?: Set<string>,
): boolean {
  if (row.status !== "published") return false;
  if (isBlockedBetween(db, row.author_id, viewerId)) return false;
  if (!hasDirectConversation(db, row.author_id, viewerId)) return false;
  const cutoff = historyCutoff(authorVisibility);
  if (cutoff && row.created_at < cutoff) return false;
  if (row.visibility === "all") return true;
  const members = audience ?? new Set(listMomentAudience(db, row.id));
  if (row.visibility === "include") return members.has(viewerId);
  return !members.has(viewerId);
}

export function canViewMoment(
  db: DB,
  momentId: string,
  userId: string,
): boolean {
  const row = getMomentRow(db, momentId);
  if (!row) return false;
  // 作者和审核员可以看未发布/未通过的内容（审核中心、自己的“审核中”标记）。
  if (row.author_id === userId) return true;
  if (isAdminUser(db, userId)) return true;
  // 公开到广场的动态：所有注册用户都能看，拉黑关系除外。
  // 作者后来把朋友圈设为「三天/一个月/半年可见」时，过期的公开动态也一并隐藏。
  if (row.is_public) {
    if (row.status !== "published") return false;
    if (isBlockedBetween(db, row.author_id, userId)) return false;
    const cutoff = historyCutoff(getMomentSettings(db, row.author_id).visibility);
    return !cutoff || row.created_at >= cutoff;
  }
  return postVisibleTo(db, row, userId, getMomentSettings(db, row.author_id).visibility);
}

/**
 * WebSocket 广播对象：作者 + 当前能看到这条动态的好友。
 * 公开到广场的动态会推给所有注册用户（客户端按自己所在的好友/广场信息流过滤）；
 * 待审核内容只推给作者。
 */
export function listMomentViewerIds(db: DB, momentId: string): string[] {
  const row = getMomentRow(db, momentId);
  if (!row) return [];
  if (row.status !== "published") return [row.author_id];
  const authorVisibility = getMomentSettings(db, row.author_id).visibility;
  const audience = new Set(listMomentAudience(db, row.id));
  const ids = new Set<string>([row.author_id]);
  for (const friendId of listFriendIds(db, row.author_id)) {
    if (postVisibleTo(db, row, friendId, authorVisibility, audience)) {
      ids.add(friendId);
    }
  }
  if (row.is_public) {
    for (const userId of listAllUserIds(db)) {
      if (!isBlockedBetween(db, row.author_id, userId)) ids.add(userId);
    }
  }
  return [...ids];
}

/** 动态可见范围（朋友圈设置里的“允许朋友查看的范围”）。 */
export function getMomentSettings(db: DB, userId: string): MomentSettings {
  const row = db
    .prepare("SELECT visibility, feed_scope FROM moment_settings WHERE user_id = ?")
    .get(userId) as any;
  return {
    visibility: isMomentHistoryVisibility(row?.visibility)
      ? row.visibility
      : "all",
    feedScope: isMomentFeedScope(row?.feed_scope) ? row.feed_scope : "friends",
  };
}

export function isMomentFeedScope(value: unknown): value is MomentFeedScope {
  return value === "friends" || value === "all";
}

/** 更新朋友圈设置；只传需要修改的字段，另一个保持原值。 */
export function updateMomentSettings(
  db: DB,
  userId: string,
  patch: { visibility?: unknown; feedScope?: unknown },
): MomentSettings {
  if (patch.visibility === undefined && patch.feedScope === undefined) {
    throw new AppError(400, "没有需要保存的朋友圈设置");
  }
  const current = getMomentSettings(db, userId);
  let visibility = current.visibility;
  let feedScope = current.feedScope;
  if (patch.visibility !== undefined) {
    if (!isMomentHistoryVisibility(patch.visibility)) {
      throw new AppError(400, "不支持的朋友圈可见范围");
    }
    visibility = patch.visibility;
  }
  if (patch.feedScope !== undefined) {
    if (!isMomentFeedScope(patch.feedScope)) {
      throw new AppError(400, "不支持的朋友圈信息流范围");
    }
    feedScope = patch.feedScope;
  }
  db.prepare(
    `INSERT INTO moment_settings (user_id, visibility, feed_scope, updated_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET
       visibility = excluded.visibility,
       feed_scope = excluded.feed_scope,
       updated_at = excluded.updated_at`,
  ).run(userId, visibility, feedScope, Date.now());
  return { visibility, feedScope };
}

// ---------- 可见分组 ----------

function mapMomentGroup(db: DB, row: any): MomentGroup {
  const members = db
    .prepare(
      `SELECT u.* FROM moment_group_members gm
       JOIN users u ON u.id = gm.user_id
       WHERE gm.group_id = ?
       ORDER BY u.name ASC`,
    )
    .all(row.id) as any[];
  return {
    id: String(row.id),
    name: String(row.name),
    createdAt: Number(row.created_at),
    members: members.map(mapPublicUser),
  };
}

export function listMomentGroups(db: DB, ownerId: string): MomentGroup[] {
  const rows = db
    .prepare(
      "SELECT * FROM moment_groups WHERE owner_id = ? ORDER BY created_at ASC, rowid ASC",
    )
    .all(ownerId) as any[];
  return rows.map((row) => mapMomentGroup(db, row));
}

function validateMomentGroupInput(
  db: DB,
  ownerId: string,
  rawName: string,
  memberIds: string[],
): { name: string; members: string[] } {
  const name = String(rawName ?? "").trim();
  if (!name) throw new AppError(400, "分组名称不能为空");
  if ([...name].length > 20) throw new AppError(400, "分组名称不能超过 20 个字");
  assertTextAllowed(db, ownerId, "group", name, `分组名：${name.slice(0, 60)}`);
  const friends = new Set(listFriendIds(db, ownerId));
  const members = [...new Set(memberIds.filter(Boolean))];
  if (members.length === 0) throw new AppError(400, "至少选择一位好友");
  if (members.length > MOMENT_LIMITS.maxGroupMembers) {
    throw new AppError(400, `一个分组最多 ${MOMENT_LIMITS.maxGroupMembers} 位好友`);
  }
  for (const memberId of members) {
    if (!friends.has(memberId)) throw new AppError(400, "分组里只能添加好友");
  }
  return { name, members };
}

export function createMomentGroup(
  db: DB,
  ownerId: string,
  rawName: string,
  memberIds: string[],
): MomentGroup {
  const count = db
    .prepare("SELECT COUNT(*) AS n FROM moment_groups WHERE owner_id = ?")
    .get(ownerId) as any;
  if (Number(count?.n ?? 0) >= MOMENT_LIMITS.maxGroups) {
    throw new AppError(400, `最多创建 ${MOMENT_LIMITS.maxGroups} 个分组`);
  }
  const { name, members } = validateMomentGroupInput(
    db,
    ownerId,
    rawName,
    memberIds,
  );
  const id = `mg_${randomUUID()}`;
  const now = Date.now();
  db.exec("BEGIN IMMEDIATE");
  try {
    db.prepare(
      "INSERT INTO moment_groups (id, owner_id, name, created_at) VALUES (?, ?, ?, ?)",
    ).run(id, ownerId, name, now);
    for (const memberId of members) {
      db.prepare(
        "INSERT INTO moment_group_members (group_id, user_id) VALUES (?, ?)",
      ).run(id, memberId);
    }
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  return mapMomentGroup(db, { id, name, created_at: now });
}

export function updateMomentGroup(
  db: DB,
  groupId: string,
  ownerId: string,
  rawName: string,
  memberIds: string[],
): MomentGroup {
  const row = db
    .prepare("SELECT * FROM moment_groups WHERE id = ?")
    .get(groupId) as any;
  if (!row) throw new AppError(404, "分组不存在");
  if (row.owner_id !== ownerId) throw new AppError(403, "只能修改自己的分组");
  const { name, members } = validateMomentGroupInput(
    db,
    ownerId,
    rawName,
    memberIds,
  );
  db.exec("BEGIN IMMEDIATE");
  try {
    db.prepare("UPDATE moment_groups SET name = ? WHERE id = ?").run(name, groupId);
    db.prepare("DELETE FROM moment_group_members WHERE group_id = ?").run(groupId);
    for (const memberId of members) {
      db.prepare(
        "INSERT INTO moment_group_members (group_id, user_id) VALUES (?, ?)",
      ).run(groupId, memberId);
    }
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  return mapMomentGroup(db, { id: groupId, name, created_at: row.created_at });
}

export function deleteMomentGroup(
  db: DB,
  groupId: string,
  ownerId: string,
): void {
  const row = db
    .prepare("SELECT owner_id FROM moment_groups WHERE id = ?")
    .get(groupId) as any;
  if (!row) throw new AppError(404, "分组不存在");
  if (row.owner_id !== ownerId) throw new AppError(403, "只能删除自己的分组");
  db.prepare("DELETE FROM moment_groups WHERE id = ?").run(groupId);
}

// ---------- 审核 ----------

function recordModerationItem(
  db: DB,
  input: {
    targetType: string;
    targetId: string;
    ownerId: string;
    status: "pending" | "approved" | "rejected" | "blocked";
    reason?: string;
    snippet?: string;
    reviewerId?: string;
  },
): string {
  const id = `mod_${randomUUID()}`;
  const now = Date.now();
  db.prepare(
    `INSERT INTO moderation_items
       (id, target_type, target_id, owner_id, status, reason, snippet, created_at, reviewed_at, reviewer_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    input.targetType,
    input.targetId,
    input.ownerId,
    input.status,
    input.reason ?? null,
    input.snippet ?? null,
    now,
    input.status === "pending" ? null : now,
    input.reviewerId ?? null,
  );
  return id;
}

/**
 * 文字审核：命中敏感词直接拦截，并把命中类别写进审核日志。
 * 只给用户返回“包含某类信息”的提示，不返回命中词，避免词库被试探。
 */
function assertTextAllowed(
  db: DB,
  ownerId: string,
  targetType: string,
  text: string,
  snippet: string,
): void {
  const result = moderateText(text);
  if (result.ok) return;
  recordModerationItem(db, {
    targetType,
    targetId: `blocked_${randomUUID()}`,
    ownerId,
    status: "blocked",
    reason: `${result.category ?? "违规"}：${result.matched ?? ""}`,
    snippet,
  });
  throw new AppError(422, result.reason ?? "内容未通过审核，请修改后再发布");
}

/** 媒体审核拦截时写一条日志（内容没有入库）。 */
export function logModerationBlock(
  db: DB,
  ownerId: string,
  targetType: string,
  reason: string,
  snippet: string,
): void {
  recordModerationItem(db, {
    targetType,
    targetId: `blocked_${randomUUID()}`,
    ownerId,
    status: "blocked",
    reason,
    snippet,
  });
}

export function getAppSetting(db: DB, key: string): string | null {
  const row = db
    .prepare("SELECT value FROM app_settings WHERE key = ?")
    .get(key) as any;
  return row?.value ?? null;
}

export function setAppSetting(db: DB, key: string, value: string): void {
  db.prepare(
    `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  ).run(key, value, Date.now());
}

/**
 * 是否开启“先审后发”：管理员在审核中心开关，环境变量 MOMENT_REVIEW_MODE=manual
 * 可作为演示部署的默认值。开启后图片/视频动态先进入待审核队列。
 */
export function getMomentReviewRequired(db: DB): boolean {
  const stored = getAppSetting(db, "moment_review_required");
  if (stored != null) return stored === "1";
  return process.env.MOMENT_REVIEW_MODE === "manual";
}

export function setMomentReviewRequired(db: DB, required: boolean): boolean {
  setAppSetting(db, "moment_review_required", required ? "1" : "0");
  return required;
}

export function countModerationQueue(db: DB): {
  pendingCount: number;
  reportCount: number;
} {
  const pending = db
    .prepare(
      "SELECT COUNT(*) AS n FROM moderation_items WHERE target_type = 'moment' AND status = 'pending'",
    )
    .get() as any;
  const reports = db
    .prepare("SELECT COUNT(*) AS n FROM reports WHERE status = 'open'")
    .get() as any;
  return {
    pendingCount: Number(pending?.n ?? 0),
    reportCount: Number(reports?.n ?? 0),
  };
}

/**
 * 批次补齐动态：作者、媒体、链接缩略图、点赞、评论、可见人数。
 * 传 viewerId 时，作者/点赞人/评论者都按查看者设置的备注显示；
 * 点赞名单还要按查看者过滤（只留自己和互相关注好友的点赞，作者 / 管理员看全量）。
 */
function hydrateMoments(
  db: DB,
  rows: MomentRow[],
  viewerId?: string,
): Moment[] {
  if (!rows.length) return [];
  const ids = rows.map((row) => row.id);
  const idPlaceholders = ids.map(() => "?").join(", ");
  const authorIds = [...new Set(rows.map((row) => row.author_id))];
  const authorPlaceholders = authorIds.map(() => "?").join(", ");
  const remarks = viewerId ? listRemarks(db, viewerId) : new Map<string, string>();
  const toUser = (row: any): User => applyRemarks(mapPublicUser(row), remarks);
  // 点赞可见性：普通查看者只看得到「自己 + 互相关注好友」的点赞；作者 / 管理员看全量，
  // 没有查看者上下文（审核后台）也看全量。好友定义与朋友圈可见范围一致（listFriendIds）。
  const viewerFriendIds =
    viewerId && !isAdminUser(db, viewerId)
      ? new Set(listFriendIds(db, viewerId))
      : null;

  const authorRows = db
    .prepare(`SELECT * FROM users WHERE id IN (${authorPlaceholders})`)
    .all(...authorIds) as any[];
  const authors = new Map<string, User>(
    authorRows.map((row) => [row.id, toUser(row)]),
  );

  const mediaRows = db
    .prepare(
      `SELECT * FROM moment_media
       WHERE moment_id IN (${idPlaceholders})
       ORDER BY created_at ASC, rowid ASC`,
    )
    .all(...ids) as any[];

  const likeRows = db
    .prepare(
      `SELECT ml.moment_id AS like_moment_id, u.*
       FROM moment_likes ml
       JOIN users u ON u.id = ml.user_id
       WHERE ml.moment_id IN (${idPlaceholders})
       ORDER BY ml.created_at ASC, u.name ASC`,
    )
    .all(...ids) as any[];

  const commentRows = db
    .prepare(
      `SELECT mc.id AS comment_id,
              mc.moment_id AS comment_moment_id,
              mc.content AS comment_content,
              mc.created_at AS comment_created_at,
              mc.author_id AS comment_author_id,
              mc.reply_to_comment_id AS reply_comment_id,
              mc.reply_to_user_id AS reply_user_id,
              u.*
       FROM moment_comments mc
       JOIN users u ON u.id = mc.author_id
       WHERE mc.moment_id IN (${idPlaceholders})
       ORDER BY mc.created_at ASC, mc.rowid ASC`,
    )
    .all(...ids) as any[];

  // 回复对象单独按 reply_to_user_id 批量查 users；被回复人注销后查不到，展示退化成普通评论。
  const replyUserIds = [
    ...new Set(
      commentRows
        .map((row) => (row.reply_user_id == null ? "" : String(row.reply_user_id)))
        .filter(Boolean),
    ),
  ];
  const replyUsers = new Map<string, User>();
  if (replyUserIds.length) {
    const replyRows = db
      .prepare(
        `SELECT * FROM users WHERE id IN (${replyUserIds.map(() => "?").join(", ")})`,
      )
      .all(...replyUserIds) as any[];
    for (const row of replyRows) replyUsers.set(String(row.id), toUser(row));
  }

  const audienceRows = db
    .prepare(
      `SELECT moment_id, COUNT(*) AS n FROM moment_audience
       WHERE moment_id IN (${idPlaceholders})
       GROUP BY moment_id`,
    )
    .all(...ids) as any[];
  const audienceCounts = new Map<string, number>(
    audienceRows.map((row) => [String(row.moment_id), Number(row.n)]),
  );

  const posters = new Map<string, MomentMediaRecord>();
  const linkThumbs = new Map<string, MomentMediaRecord>();
  const mediaItems = new Map<
    string,
    Array<
      | { kind: "image"; record: MomentMediaRecord }
      | { kind: "video"; record: MomentMediaRecord; posterId?: string | null }
    >
  >();
  for (const row of mediaRows) {
    const record = mapMomentMedia(row);
    if (!record.momentId) continue;
    if (record.kind === "poster") {
      posters.set(record.id, record);
      continue;
    }
    if (record.kind === "link_thumb") {
      linkThumbs.set(record.momentId, record);
      continue;
    }
    const list = mediaItems.get(record.momentId) ?? [];
    if (record.kind === "video") {
      list.push({
        kind: "video",
        record,
        posterId: record.posterMediaId,
      });
    } else {
      list.push({ kind: "image", record });
    }
    mediaItems.set(record.momentId, list);
  }

  const likes = new Map<string, User[]>();
  for (const row of likeRows) {
    const list = likes.get(row.like_moment_id) ?? [];
    list.push(toUser(row));
    likes.set(row.like_moment_id, list);
  }

  const comments = new Map<string, MomentComment[]>();
  for (const row of commentRows) {
    const momentId = String(row.comment_moment_id ?? "");
    if (!momentId) continue;
    const bucket = comments.get(momentId) ?? [];
    const replyCommentId =
      row.reply_comment_id == null ? "" : String(row.reply_comment_id);
    const replyAuthor = row.reply_user_id
      ? replyUsers.get(String(row.reply_user_id))
      : undefined;
    bucket.push({
      id: String(row.comment_id),
      author: toUser(row),
      content: String(row.comment_content ?? ""),
      createdAt: Number(row.comment_created_at),
      // 被回复评论已删除也保留 replyTo（名字还在）；只有被回复人查不到时才省略。
      ...(replyCommentId && replyAuthor
        ? { replyTo: { commentId: replyCommentId, author: replyAuthor } }
        : {}),
    });
    comments.set(momentId, bucket);
  }

  return rows.map((row) => {
    const allLikes = likes.get(row.id) ?? [];
    // 全量列表（作者 / 管理员 / 后台）原样返回；普通查看者过滤掉非好友的点赞。
    // 自己的点赞永远保留，客户端靠 likedBy 里有没有自己判断「已赞」。
    const visibleLikes =
      !viewerId || row.author_id === viewerId || viewerFriendIds === null
        ? allLikes
        : allLikes.filter(
            (user) => user.id === viewerId || viewerFriendIds.has(user.id),
          );
    const media: MomentMedia[] = [];
    for (const item of mediaItems.get(row.id) ?? []) {
      if (item.kind === "image") {
        media.push({
          id: item.record.id,
          kind: "image",
          mime: item.record.mime,
          size: item.record.size,
          width: item.record.width,
          height: item.record.height,
          url: momentMediaUrl(item.record.id),
        });
      } else {
        const posterId = row.video_poster_id ?? item.posterId ?? null;
        const poster = posterId ? posters.get(posterId) : undefined;
        media.push({
          id: item.record.id,
          kind: "video",
          mime: item.record.mime,
          size: item.record.size,
          width: item.record.width,
          height: item.record.height,
          duration: item.record.durationMs
            ? Math.round((item.record.durationMs / 1000) * 10) / 10
            : undefined,
          url: momentMediaUrl(item.record.id),
          posterUrl: poster ? momentMediaUrl(poster.id) : undefined,
        });
      }
    }
    const linkThumb = linkThumbs.get(row.id);
    const link: MomentLink | undefined = row.link_url
      ? {
          url: row.link_url,
          title: row.link_title || new URL(row.link_url).hostname,
          description: row.link_description ?? undefined,
          site: row.link_site || new URL(row.link_url).hostname,
          thumbUrl: linkThumb ? momentMediaUrl(linkThumb.id) : undefined,
        }
      : undefined;
    return {
      id: row.id,
      author:
        authors.get(row.author_id) ??
        ({
          id: row.author_id,
          phone: "",
          name: "已注销用户",
          avatarColor: "#94A3B8",
          bio: "",
          hasPassword: false,
          onboardingSeen: true,
          isAdmin: false,
        } satisfies User),
      content: row.content,
      location: row.location ?? undefined,
      createdAt: row.created_at,
      media,
      link,
      music: row.music ?? undefined,
      status: row.status,
      visibility: row.visibility,
      isPublic: row.is_public,
      audienceCount:
        row.visibility === "all"
          ? undefined
          : audienceCounts.get(row.id) ?? undefined,
      reviewReason: row.review_reason ?? undefined,
      likedBy: visibleLikes,
      comments: comments.get(row.id) ?? [],
    };
  });
}

/**
 * 实时事件里复用同一份 moment 时，按接收者过滤点赞名单：规则与 hydrateMoments 完全一致
 * ——普通用户只看得到自己和互相关注好友的点赞；作者 / 管理员看全量。
 * 没有变化时直接返回原对象，避免无意义的浅拷贝。
 */
export function filterMomentLikesForViewer(
  db: DB,
  moment: Moment,
  viewerId: string,
): Moment {
  if (!viewerId) return moment;
  if (moment.author.id === viewerId) return moment;
  if (isAdminUser(db, viewerId)) return moment;
  const friends = new Set(listFriendIds(db, viewerId));
  const likedBy = moment.likedBy.filter(
    (user) => user.id === viewerId || friends.has(user.id),
  );
  return likedBy.length === moment.likedBy.length
    ? moment
    : { ...moment, likedBy };
}

export type MomentPage = {
  moments: Moment[];
  hasMore: boolean;
};

function friendVisibilitySql(
  db: DB,
  userId: string,
  alias: string,
): { sql: string; params: Array<string | number> } {
  const friends = listFriendIds(db, userId);
  if (!friends.length) return { sql: "0", params: [] };
  const authorClauses: string[] = [];
  const params: Array<string | number> = [];
  for (const friendId of friends) {
    const cutoff = historyCutoff(getMomentSettings(db, friendId).visibility);
    if (!cutoff) {
      authorClauses.push(`${alias}.author_id = ?`);
      params.push(friendId);
    } else {
      authorClauses.push(`(${alias}.author_id = ? AND ${alias}.created_at >= ?)`);
      params.push(friendId, cutoff);
    }
  }
  const sql = `(
    (${authorClauses.join(" OR ")})
    AND ${alias}.status = 'published'
    AND (
      ${alias}.visibility = 'all'
      OR (${alias}.visibility = 'include' AND EXISTS (
        SELECT 1 FROM moment_audience ma
        WHERE ma.moment_id = ${alias}.id AND ma.user_id = ?
      ))
      OR (${alias}.visibility = 'exclude' AND NOT EXISTS (
        SELECT 1 FROM moment_audience ma
        WHERE ma.moment_id = ${alias}.id AND ma.user_id = ?
      ))
    )
  )`;
  params.push(userId, userId);
  return { sql, params };
}

export function listMoments(
  db: DB,
  userId: string,
  options: {
    before?: number;
    beforeId?: string;
    limit?: number;
    /** friends = 好友动态（默认）；all = 全站广场，只包含公开动态。 */
    scope?: MomentFeedScope;
  } = {},
): MomentPage {
  const friends = listFriendIds(db, userId);
  const size = Number.isFinite(options.limit)
    ? Math.min(Math.max(Math.floor(options.limit as number), 1), 30)
    : 20;
  if (options.scope === "all") {
    return listPublicMoments(db, userId, { ...options, limit: size });
  }
  const now = Date.now();
  const authorClauses: string[] = ["m.author_id = ?"];
  const params: Array<string | number> = [userId];
  for (const friendId of friends) {
    const cutoff = historyCutoff(getMomentSettings(db, friendId).visibility);
    if (!cutoff) {
      authorClauses.push("m.author_id = ?");
      params.push(friendId);
    } else {
      authorClauses.push("(m.author_id = ? AND m.created_at >= ?)");
      params.push(friendId, cutoff);
    }
  }
  let sql = `SELECT m.* FROM moments m
    WHERE (${authorClauses.join(" OR ")})
      AND (m.status = 'published' OR m.author_id = ?)
      AND (
        m.author_id = ?
        OR m.visibility = 'all'
        OR (m.visibility = 'include' AND EXISTS (
          SELECT 1 FROM moment_audience ma
          WHERE ma.moment_id = m.id AND ma.user_id = ?
        ))
        OR (m.visibility = 'exclude' AND NOT EXISTS (
          SELECT 1 FROM moment_audience ma
          WHERE ma.moment_id = m.id AND ma.user_id = ?
        ))
      )`;
  params.push(userId, userId, userId, userId);
  const before = options.before;
  const beforeId = options.beforeId;
  if (Number.isFinite(before)) {
    if (beforeId) {
      // 同一毫秒可能有多条动态，用 (created_at, id) 做稳定的游标。
      sql += " AND (m.created_at < ? OR (m.created_at = ? AND m.id < ?))";
      params.push(before as number, before as number, beforeId);
    } else {
      sql += " AND m.created_at < ?";
      params.push(before as number);
    }
  }
  sql += " ORDER BY m.created_at DESC, m.id DESC LIMIT ?";
  params.push(size + 1);
  const rows = db.prepare(sql).all(...params) as any[];
  const hasMore = rows.length > size;
  return {
    moments: hydrateMoments(db, rows.slice(0, size).map(mapMomentRow), userId),
    hasMore,
  };
}

export type MomentProfilePage = MomentPage & {
  relation: MomentProfileRelation;
};

/**
 * 某个用户的个人朋友圈（点好友头像 → 朋友圈）。
 *
 * - 自己：全部动态，包括审核中/未通过的内容，和「好友动态」里对自己的处理一致；
 * - 好友：受作者的「三天/一个月/半年可见」和部分可见/不给谁看名单约束；
 * - 非好友：只返回公开到广场的动态，和 canViewMoment 的公开规则一致。
 *
 * 互相拉黑时返回空列表；调用方把不存在的用户交给 404 处理。
 */
export function listUserMoments(
  db: DB,
  viewerId: string,
  authorId: string,
  options: { before?: number; beforeId?: string; limit?: number } = {},
): MomentProfilePage | null {
  const author = getUserById(db, authorId);
  if (!author) return null;
  const size = Number.isFinite(options.limit)
    ? Math.min(Math.max(Math.floor(options.limit as number), 1), 30)
    : 20;
  const isSelf = viewerId === authorId;
  const isFriend = !isSelf && hasDirectConversation(db, authorId, viewerId);
  const relation: MomentProfileRelation = isSelf
    ? "self"
    : isFriend
      ? "friend"
      : "stranger";
  if (!isSelf && isBlockedBetween(db, authorId, viewerId)) {
    return { moments: [], hasMore: false, relation: "stranger" };
  }

  let sql: string;
  const params: Array<string | number> = [];
  if (isSelf) {
    sql = "SELECT m.* FROM moments m WHERE m.author_id = ?";
    params.push(viewerId);
  } else if (isFriend) {
    const cutoff = historyCutoff(getMomentSettings(db, authorId).visibility);
    sql = `SELECT m.* FROM moments m
      WHERE m.author_id = ?
        AND m.status = 'published'
        ${cutoff ? "AND m.created_at >= ?" : ""}
        AND (
          m.visibility = 'all'
          OR (m.visibility = 'include' AND EXISTS (
            SELECT 1 FROM moment_audience ma
            WHERE ma.moment_id = m.id AND ma.user_id = ?
          ))
          OR (m.visibility = 'exclude' AND NOT EXISTS (
            SELECT 1 FROM moment_audience ma
            WHERE ma.moment_id = m.id AND ma.user_id = ?
          ))
        )`;
    params.push(authorId);
    if (cutoff) params.push(cutoff);
    params.push(viewerId, viewerId);
  } else {
    // 非好友只能看到公开到广场的内容；作者后来改成三天可见时，旧动态同样隐藏。
    const cutoff = historyCutoff(getMomentSettings(db, authorId).visibility);
    sql = `SELECT m.* FROM moments m
      WHERE m.author_id = ?
        AND m.status = 'published'
        AND m.is_public = 1
        ${cutoff ? "AND m.created_at >= ?" : ""}`;
    params.push(authorId);
    if (cutoff) params.push(cutoff);
  }

  const before = options.before;
  const beforeId = options.beforeId;
  if (Number.isFinite(before)) {
    if (beforeId) {
      sql += " AND (m.created_at < ? OR (m.created_at = ? AND m.id < ?))";
      params.push(before as number, before as number, beforeId);
    } else {
      sql += " AND m.created_at < ?";
      params.push(before as number);
    }
  }
  sql += " ORDER BY m.created_at DESC, m.id DESC LIMIT ?";
  params.push(size + 1);
  const rows = db.prepare(sql).all(...params) as any[];
  const hasMore = rows.length > size;
  return {
    moments: hydrateMoments(db, rows.slice(0, size).map(mapMomentRow), viewerId),
    hasMore,
    relation,
  };
}

/**
 * 广场信息流：所有注册用户公开到广场的动态，按时间倒序。
 * 同样套用作者的「三天可见 / 一个月 / 半年」设置，避免公开动态绕过历史可见范围。
 * 互相拉黑的人不出现在彼此的广场里。
 */
function listPublicMoments(
  db: DB,
  userId: string,
  options: { before?: number; beforeId?: string; limit: number },
): MomentPage {
  const params: Array<string | number> = [userId, userId];
  const now = Date.now();
  let sql = `SELECT m.* FROM moments m
    WHERE m.status = 'published'
      AND m.is_public = 1
      AND NOT EXISTS (
        SELECT 1 FROM blocks b
        WHERE (b.user_id = ? AND b.blocked_id = m.author_id)
           OR (b.user_id = m.author_id AND b.blocked_id = ?)
      )
      AND m.created_at >= COALESCE((
        SELECT CASE ms.visibility
          WHEN '3d' THEN ?
          WHEN '1m' THEN ?
          WHEN '6m' THEN ?
          ELSE 0 END
        FROM moment_settings ms WHERE ms.user_id = m.author_id
      ), 0)`;
  params.push(
    now - HISTORY_WINDOW_MS["3d"],
    now - HISTORY_WINDOW_MS["1m"],
    now - HISTORY_WINDOW_MS["6m"],
  );
  const before = options.before;
  const beforeId = options.beforeId;
  if (Number.isFinite(before)) {
    if (beforeId) {
      sql += " AND (m.created_at < ? OR (m.created_at = ? AND m.id < ?))";
      params.push(before as number, before as number, beforeId);
    } else {
      sql += " AND m.created_at < ?";
      params.push(before as number);
    }
  }
  sql += " ORDER BY m.created_at DESC, m.id DESC LIMIT ?";
  params.push(options.limit + 1);
  const rows = db.prepare(sql).all(...params) as any[];
  const hasMore = rows.length > options.limit;
  return {
    moments: hydrateMoments(db, rows.slice(0, options.limit).map(mapMomentRow), userId),
    hasMore,
  };
}

export function getMomentForUser(
  db: DB,
  momentId: string,
  userId: string,
): Moment | null {
  const row = getMomentRow(db, momentId);
  if (!row) return null;
  if (!canViewMoment(db, momentId, userId)) {
    throw new AppError(403, "这条动态仅对作者的好友可见");
  }
  return hydrateMoments(db, [row], userId)[0] ?? null;
}

/**
 * 实时广播 / 审核中心用：不带查看者视角的全量快照（点赞、评论名单完整），
 * 不检查好友和可见范围，由调用方自行鉴权。实时事件再按每个接收者过滤点赞。
 */
export function getMomentBroadcastSnapshot(
  db: DB,
  momentId: string,
): Moment | null {
  const row = getMomentRow(db, momentId);
  return row ? hydrateMoments(db, [row])[0] ?? null : null;
}

/** 审核中心用：不检查好友和可见范围，由调用方确认管理员身份。 */
export function getMomentAsAdmin(db: DB, momentId: string): Moment | null {
  return getMomentBroadcastSnapshot(db, momentId);
}

export function getMomentMedia(
  db: DB,
  mediaId: string,
): MomentMediaRecord | null {
  const row = db
    .prepare("SELECT * FROM moment_media WHERE id = ?")
    .get(mediaId) as any;
  return row ? mapMomentMedia(row) : null;
}

export function listMomentMediaByOwner(
  db: DB,
  ownerId: string,
): MomentMediaRecord[] {
  const rows = db
    .prepare("SELECT * FROM moment_media WHERE owner_id = ?")
    .all(ownerId) as any[];
  return rows.map(mapMomentMedia);
}

export function createMomentMedia(
  db: DB,
  ownerId: string,
  input: {
    mime: string;
    size: number;
    width?: number;
    height?: number;
    durationMs?: number;
    kind?: MomentMediaRecord["kind"];
    filePath: string;
    id?: string;
  },
): MomentMediaRecord {
  const id = input.id ?? `mimg_${randomUUID()}`;
  const createdAt = Date.now();
  const kind = input.kind ?? "image";
  db.prepare(
    `INSERT INTO moment_media
       (id, moment_id, owner_id, kind, mime, size, width, height, duration_ms, file_path, created_at)
     VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    ownerId,
    kind,
    input.mime,
    input.size,
    input.width ?? null,
    input.height ?? null,
    input.durationMs ?? null,
    input.filePath,
    createdAt,
  );
  return {
    id,
    momentId: null,
    ownerId,
    kind,
    mime: input.mime,
    size: input.size,
    width: input.width,
    height: input.height,
    durationMs: input.durationMs,
    path: input.filePath,
    createdAt,
  };
}

/** 发布前删掉刚上传但不要了的图片/视频（只能删自己未发布的媒体）。 */
export function deleteMomentMediaUpload(
  db: DB,
  mediaId: string,
  ownerId: string,
): MomentMediaRecord {
  const media = getMomentMedia(db, mediaId);
  if (!media) throw new AppError(404, "媒体不存在");
  if (media.ownerId !== ownerId) throw new AppError(403, "不能删除别人的媒体");
  if (media.momentId) throw new AppError(400, "已发布的媒体不能这样删除");
  db.prepare("DELETE FROM moment_media WHERE id = ?").run(mediaId);
  return media;
}

/** 清理一直没发布的内容，避免用户反复选图后占满磁盘。 */
export function pruneOrphanMomentMedia(
  db: DB,
  olderThan: number,
): MomentMediaRecord[] {
  const rows = db
    .prepare(
      "SELECT * FROM moment_media WHERE moment_id IS NULL AND created_at < ?",
    )
    .all(olderThan) as any[];
  const records = rows.map(mapMomentMedia);
  if (records.length) {
    const placeholders = records.map(() => "?").join(", ");
    db.prepare(
      `DELETE FROM moment_media WHERE id IN (${placeholders})`,
    ).run(...records.map((record) => record.id));
  }
  return records;
}

function assertAttachableMedia(
  db: DB,
  ownerId: string,
  mediaId: string,
  expected: "image" | "video",
): MomentMediaRecord {
  const media = getMomentMedia(db, mediaId);
  if (!media) throw new AppError(400, "媒体不存在或已过期，请重新选择");
  if (media.ownerId !== ownerId) throw new AppError(400, "不能使用别人的媒体");
  if (media.momentId) throw new AppError(400, "这个媒体已经发过动态了");
  if (expected === "image" && (!media.mime.startsWith("image/") || media.kind === "video")) {
    throw new AppError(400, "这里只能放图片");
  }
  if (expected === "video" && !media.mime.startsWith("video/")) {
    throw new AppError(400, "这里只能放视频");
  }
  return media;
}

function resolveAudience(
  db: DB,
  authorId: string,
  visibility: MomentVisibility,
  rawIds: string[],
): string[] {
  if (visibility === "all") return [];
  const ids = [...new Set(rawIds.filter(Boolean))];
  if (ids.length === 0) {
    throw new AppError(400, "请选择可见或不可见的好友");
  }
  if (ids.length > MOMENT_LIMITS.maxAudience) {
    throw new AppError(400, `最多选择 ${MOMENT_LIMITS.maxAudience} 位好友`);
  }
  const friends = new Set(listFriendIds(db, authorId));
  for (const id of ids) {
    if (!friends.has(id)) throw new AppError(400, "只能选择好友");
  }
  return ids;
}

export type CreateMomentInput = {
  content: string;
  location?: string;
  mediaIds?: string[];
  video?: {
    mediaId: string;
    posterId?: string;
    duration?: number;
  };
  link?: {
    url: string;
    title: string;
    description?: string;
    site: string;
    thumbMediaId?: string;
    thumbPath?: string;
    thumbMime?: string;
    thumbSize?: number;
  };
  visibility?: MomentVisibility;
  audienceIds?: string[];
  /** 是否公开到广场（所有注册用户可见），只能和 visibility=all 一起用。 */
  isPublic?: boolean;
  /** 曲库里的歌曲 id；服务端按它做快照，客户端不能直接传标题/链接。 */
  musicSongId?: string;
};

export function createMoment(
  db: DB,
  authorId: string,
  input: CreateMomentInput,
): Moment {
  const content = String(input.content ?? "").trim();
  const location = String(input.location ?? "").trim();
  const imageIds = [...new Set((input.mediaIds ?? []).filter(Boolean))];
  const videoInput = input.video;
  if ([...content].length > MOMENT_LIMITS.maxText) {
    throw new AppError(400, `动态最多 ${MOMENT_LIMITS.maxText} 个字`);
  }
  if ([...location].length > MOMENT_LIMITS.maxLocation) {
    throw new AppError(400, `位置最多 ${MOMENT_LIMITS.maxLocation} 个字`);
  }
  if (imageIds.length > MOMENT_LIMITS.maxImages) {
    throw new AppError(400, `一条动态最多 ${MOMENT_LIMITS.maxImages} 张图片`);
  }
  if (imageIds.length > 0 && videoInput) {
    throw new AppError(400, "图片和视频不能同时发布");
  }
  if (input.link && (imageIds.length > 0 || videoInput)) {
    throw new AppError(400, "链接卡片不能和图片、视频同时发布");
  }
  // 音乐卡片和图片/视频/链接一样，是「一条动态的主内容」，一次只能有一种。
  const music =
    typeof input.musicSongId === "string" && input.musicSongId.trim()
      ? getMusicSong(db, input.musicSongId.trim())
      : null;
  if (input.musicSongId && !music) {
    throw new AppError(400, "这首歌不在曲库里");
  }
  if (music && (imageIds.length > 0 || videoInput || input.link)) {
    throw new AppError(400, "音乐卡片不能和图片、视频、链接同时发布");
  }
  if (!content && imageIds.length === 0 && !videoInput && !input.link && !music) {
    throw new AppError(400, "写点什么，或者选一张图片、一段视频、一首歌");
  }
  const author = getUserById(db, authorId);
  if (!author) throw new AppError(401, "用户不存在");
  assertTextAllowed(
    db,
    authorId,
    "moment",
    content,
    `动态：${content.slice(0, 120)}`,
  );

  const images = imageIds.map((mediaId) =>
    assertAttachableMedia(db, authorId, mediaId, "image"),
  );
  const video = videoInput
    ? assertAttachableMedia(db, authorId, videoInput.mediaId, "video")
    : null;
  const poster = videoInput?.posterId
    ? assertAttachableMedia(db, authorId, videoInput.posterId, "image")
    : null;
  if (video) {
    const duration = Number(videoInput?.duration ?? 0);
    if (!Number.isFinite(duration) || duration <= 0 || duration > MOMENT_LIMITS.videoMaxDuration + 5) {
      throw new AppError(400, "视频时长不正确");
    }
  }
  const linkThumb = input.link?.thumbMediaId
    ? assertAttachableMedia(db, authorId, input.link.thumbMediaId, "image")
    : null;

  const visibility: MomentVisibility =
    input.visibility === "include" || input.visibility === "exclude"
      ? input.visibility
      : "all";
  const isPublic = Boolean(input.isPublic);
  if (isPublic && visibility !== "all") {
    throw new AppError(400, "公开到广场的动态不能同时设置部分好友可见或不给谁看");
  }
  const audience = resolveAudience(
    db,
    authorId,
    visibility,
    input.audienceIds ?? [],
  );

  const hasMedia = images.length > 0 || Boolean(video);
  const reviewRequired = hasMedia && getMomentReviewRequired(db);
  const status: MomentStatus = reviewRequired ? "pending" : "published";

  const id = `moment_${randomUUID()}`;
  const now = Date.now();
  db.exec("BEGIN IMMEDIATE");
  try {
    db.prepare(
      `INSERT INTO moments
        (id, author_id, content, location, is_public, created_at, visibility, status,
         link_url, link_title, link_description, link_site, video_poster_id, music_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      authorId,
      content,
      location || null,
      isPublic ? 1 : 0,
      now,
      visibility,
      status,
      input.link?.url ?? null,
      input.link?.title ?? null,
      input.link?.description ?? null,
      input.link?.site ?? null,
      null,
      music ? JSON.stringify(music) : null,
    );
    for (const media of images) {
      db.prepare(
        "UPDATE moment_media SET moment_id = ?, kind = 'image' WHERE id = ?",
      ).run(id, media.id);
    }
    if (video) {
      db.prepare(
        `UPDATE moment_media
         SET moment_id = ?, kind = 'video', duration_ms = ?, poster_media_id = ?
         WHERE id = ?`,
      ).run(
        id,
        Math.round(Number(videoInput?.duration ?? 0) * 1000),
        poster?.id ?? null,
        video.id,
      );
      if (poster) {
        db.prepare(
          "UPDATE moment_media SET moment_id = ?, kind = 'poster' WHERE id = ?",
        ).run(id, poster.id);
        db.prepare("UPDATE moments SET video_poster_id = ? WHERE id = ?").run(
          poster.id,
          id,
        );
      }
    }
    if (linkThumb) {
      db.prepare(
        "UPDATE moment_media SET moment_id = ?, kind = 'link_thumb' WHERE id = ?",
      ).run(id, linkThumb.id);
    }
    for (const userId of audience) {
      db.prepare(
        "INSERT OR IGNORE INTO moment_audience (moment_id, user_id) VALUES (?, ?)",
      ).run(id, userId);
    }
    if (status === "pending") {
      recordModerationItem(db, {
        targetType: "moment",
        targetId: id,
        ownerId: authorId,
        status: "pending",
        snippet: content.slice(0, 120) || (video ? "视频动态" : "图片动态"),
      });
    }
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  const moment = getMomentForUser(db, id, authorId);
  if (!moment) throw new AppError(500, "发布动态失败");
  return moment;
}

export function deleteMoment(
  db: DB,
  momentId: string,
  userId: string,
): { moment: Moment; media: MomentMediaRecord[] } {
  const row = getMomentRow(db, momentId);
  if (!row) throw new AppError(404, "动态不存在或已删除");
  if (row.author_id !== userId) throw new AppError(403, "只能删除自己的动态");
  return deleteMomentAsAdmin(db, momentId);
}

/** 管理员/作者删除动态：返回动态和需要清理的文件。 */
export function deleteMomentAsAdmin(
  db: DB,
  momentId: string,
): { moment: Moment; media: MomentMediaRecord[] } {
  const row = getMomentRow(db, momentId);
  if (!row) throw new AppError(404, "动态不存在或已删除");
  const mediaRows = db
    .prepare("SELECT * FROM moment_media WHERE moment_id = ?")
    .all(momentId) as any[];
  const media = mediaRows.map(mapMomentMedia);
  const moment = hydrateMoments(db, [row])[0];
  // 点赞、评论、图片行和可见范围随外键级联删除；文件由调用方清理。
  db.prepare("DELETE FROM moments WHERE id = ?").run(momentId);
  return { moment, media };
}

export function toggleMomentLike(
  db: DB,
  momentId: string,
  userId: string,
): { moment: Moment; liked: boolean } {
  const row = getMomentRow(db, momentId);
  if (!row) throw new AppError(404, "动态不存在或已删除");
  if (!canViewMoment(db, momentId, userId)) {
    throw new AppError(403, "这条动态仅对作者的好友可见");
  }
  if (row.status !== "published") {
    throw new AppError(400, "这条动态还在审核中");
  }
  const existing = db
    .prepare("SELECT 1 AS ok FROM moment_likes WHERE moment_id = ? AND user_id = ?")
    .get(momentId, userId) as any;
  if (existing?.ok) {
    db.prepare("DELETE FROM moment_likes WHERE moment_id = ? AND user_id = ?").run(
      momentId,
      userId,
    );
  } else {
    db.prepare(
      "INSERT INTO moment_likes (moment_id, user_id, created_at) VALUES (?, ?, ?)",
    ).run(momentId, userId, Date.now());
  }
  const moment = hydrateMoments(db, [row], userId)[0];
  return { moment, liked: !existing?.ok };
}

/**
 * 回复目标：commentId + 被回复人的最新资料（套用查看者的好友备注）。
 * 被回复人查不到（注销账号）时返回 undefined，这条评论退化成普通评论；
 * 被回复的评论本身已删除也照样返回，展示只需要 reply_to_user_id。
 */
function buildMomentCommentReply(
  db: DB,
  replyCommentId: unknown,
  replyUserId: unknown,
  viewerId?: string,
): MomentCommentReplyTarget | undefined {
  const commentId = replyCommentId == null ? "" : String(replyCommentId);
  const userId = replyUserId == null ? "" : String(replyUserId);
  if (!commentId || !userId) return undefined;
  const row = db.prepare("SELECT * FROM users WHERE id = ?").get(userId) as any;
  if (!row) return undefined;
  const remarks = viewerId
    ? listRemarks(db, viewerId)
    : new Map<string, string>();
  return { commentId, author: applyRemarks(mapPublicUser(row), remarks) };
}

export function addMomentComment(
  db: DB,
  momentId: string,
  userId: string,
  rawContent: string,
  replyToCommentId?: string | null,
): { moment: Moment; comment: MomentComment } {
  const row = getMomentRow(db, momentId);
  if (!row) throw new AppError(404, "动态不存在或已删除");
  if (!canViewMoment(db, momentId, userId)) {
    throw new AppError(403, "这条动态仅对作者的好友可见");
  }
  if (row.status !== "published") {
    throw new AppError(400, "这条动态还在审核中");
  }
  const content = String(rawContent ?? "").trim();
  if (!content) throw new AppError(400, "评论不能为空");
  if ([...content].length > MOMENT_LIMITS.maxComment) {
    throw new AppError(400, `评论最多 ${MOMENT_LIMITS.maxComment} 个字`);
  }
  // 空 / 不传 = 普通评论；传了就必须是这条动态下的评论（被回复的评论可以已删，但回复时不行）。
  const replyCommentId = String(replyToCommentId ?? "").trim();
  let replyToUserId = "";
  if (replyCommentId) {
    const target = db
      .prepare(
        "SELECT author_id FROM moment_comments WHERE id = ? AND moment_id = ?",
      )
      .get(replyCommentId, momentId) as any;
    if (!target) throw new AppError(400, "回复的评论不存在或已删除");
    replyToUserId = String(target.author_id ?? "");
  }
  assertTextAllowed(db, userId, "comment", content, `评论：${content.slice(0, 80)}`);
  const author = getUserById(db, userId);
  if (!author) throw new AppError(401, "用户不存在");
  const commentId = `mcmt_${randomUUID()}`;
  const createdAt = Date.now();
  db.prepare(
    `INSERT INTO moment_comments
       (id, moment_id, author_id, content, created_at, reply_to_comment_id, reply_to_user_id)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    commentId,
    momentId,
    userId,
    content,
    createdAt,
    replyCommentId || null,
    replyToUserId || null,
  );
  const moment = hydrateMoments(db, [row], userId)[0];
  const replyTo = buildMomentCommentReply(
    db,
    replyCommentId,
    replyToUserId,
    userId,
  );
  return {
    moment,
    comment: {
      id: commentId,
      author,
      content,
      createdAt,
      ...(replyTo ? { replyTo } : {}),
    },
  };
}

export function deleteMomentComment(
  db: DB,
  momentId: string,
  commentId: string,
  userId: string,
): { moment: Moment; comment: MomentComment } {
  const row = getMomentRow(db, momentId);
  if (!row) throw new AppError(404, "动态不存在或已删除");
  if (!canViewMoment(db, momentId, userId)) {
    throw new AppError(403, "这条动态仅对作者的好友可见");
  }
  const commentRow = db
    .prepare(
      `SELECT mc.id AS comment_id,
              mc.moment_id AS comment_moment_id,
              mc.content AS comment_content,
              mc.created_at AS comment_created_at,
              mc.author_id AS comment_author_id,
              mc.reply_to_comment_id AS reply_comment_id,
              mc.reply_to_user_id AS reply_user_id,
              u.*
       FROM moment_comments mc
       JOIN users u ON u.id = mc.author_id
       WHERE mc.id = ? AND mc.moment_id = ?`,
    )
    .get(commentId, momentId) as any;
  if (!commentRow) throw new AppError(404, "评论不存在或已删除");
  // 评论作者可以删自己的评论；动态作者可以删自己动态下任何评论。
  if (commentRow.comment_author_id !== userId && row.author_id !== userId) {
    throw new AppError(403, "不能删除别人的评论");
  }
  // 先取 deleted 评论的 replyTo：删掉之后这条行就查不到了。
  const replyTo = buildMomentCommentReply(
    db,
    commentRow.reply_comment_id,
    commentRow.reply_user_id,
    userId,
  );
  db.prepare("DELETE FROM moment_comments WHERE id = ?").run(commentId);
  return {
    moment: hydrateMoments(db, [row], userId)[0],
    comment: {
      id: String(commentRow.comment_id),
      author: mapPublicUser(commentRow),
      content: String(commentRow.comment_content ?? ""),
      createdAt: Number(commentRow.comment_created_at ?? 0),
      ...(replyTo ? { replyTo } : {}),
    },
  };
}

export function markMomentsSeen(db: DB, userId: string, at = Date.now()): number {
  const row = db
    .prepare("SELECT seen_at FROM moment_seen WHERE user_id = ?")
    .get(userId) as any;
  const current = Number(row?.seen_at ?? 0);
  const next = Math.max(current, at);
  db.prepare(
    `INSERT INTO moment_seen (user_id, seen_at) VALUES (?, ?)
     ON CONFLICT(user_id) DO UPDATE SET seen_at = excluded.seen_at`,
  ).run(userId, next);
  return next;
}

export function getMomentsSummary(db: DB, userId: string): MomentsSummary {
  const row = db
    .prepare("SELECT seen_at FROM moment_seen WHERE user_id = ?")
    .get(userId) as any;
  const seenAt = Number(row?.seen_at ?? 0);
  const filter = friendVisibilitySql(db, userId, "m");
  let unseenCount = 0;
  if (filter.sql !== "0") {
    const params = [...filter.params, seenAt];
    const countRow = db
      .prepare(
        `SELECT COUNT(*) AS n FROM moments m WHERE ${filter.sql} AND m.created_at > ?`,
      )
      .get(...params) as any;
    unseenCount = Number(countRow?.n ?? 0);
  }
  const settings = getMomentSettings(db, userId);
  const summary: MomentsSummary = {
    unseenCount,
    visibility: settings.visibility,
    feedScope: settings.feedScope,
  };
  if (isAdminUser(db, userId)) {
    summary.moderation = {
      ...countModerationQueue(db),
      reviewRequired: getMomentReviewRequired(db),
    };
  }
  return summary;
}

// ---------- 审核中心 / 举报处置 ----------

export function approveMoment(
  db: DB,
  momentId: string,
  reviewerId: string,
): Moment {
  const row = getMomentRow(db, momentId);
  if (!row) throw new AppError(404, "动态不存在或已删除");
  if (row.status !== "pending") throw new AppError(400, "这条动态不在待审核状态");
  db.exec("BEGIN IMMEDIATE");
  try {
    db.prepare(
      "UPDATE moments SET status = 'published', review_reason = NULL WHERE id = ?",
    ).run(momentId);
    db.prepare(
      `UPDATE moderation_items
       SET status = 'approved', reviewed_at = ?, reviewer_id = ?
       WHERE target_type = 'moment' AND target_id = ? AND status = 'pending'`,
    ).run(Date.now(), reviewerId, momentId);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  const moment = getMomentAsAdmin(db, momentId);
  if (!moment) throw new AppError(500, "审核状态更新失败");
  return moment;
}

export function rejectMoment(
  db: DB,
  momentId: string,
  reviewerId: string,
  reason: string,
): Moment {
  const row = getMomentRow(db, momentId);
  if (!row) throw new AppError(404, "动态不存在或已删除");
  if (row.status === "rejected") throw new AppError(400, "这条动态已经被下架");
  const text = reason.trim() || "内容未通过审核";
  db.exec("BEGIN IMMEDIATE");
  try {
    db.prepare(
      "UPDATE moments SET status = 'rejected', review_reason = ? WHERE id = ?",
    ).run(text, momentId);
    db.prepare(
      `UPDATE moderation_items
       SET status = 'rejected', reason = ?, reviewed_at = ?, reviewer_id = ?
       WHERE target_type = 'moment' AND target_id = ? AND status = 'pending'`,
    ).run(text, Date.now(), reviewerId, momentId);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  const moment = getMomentAsAdmin(db, momentId);
  if (!moment) throw new AppError(500, "审核状态更新失败");
  return moment;
}

function getReportRow(db: DB, reportId: string): any | null {
  return (
    (db
      .prepare(
        `SELECT r.id AS report_id, r.reporter_id, r.target_type, r.target_id,
                r.reason, r.created_at, r.status, r.handled_at, r.handler_id, r.action,
                u.*
         FROM reports r
         JOIN users u ON u.id = r.reporter_id
         WHERE r.id = ?`,
      )
      .get(reportId) as any) ?? null
  );
}

/** 举报队列里展示被举报消息的原文：直接查，不要求管理员是会话成员。 */
function getReportedMessage(db: DB, messageId: string): ReportedMessage | null {
  const row = db
    .prepare(
      `SELECT m.id, m.conversation_id, m.sender_id, m.type, m.content,
              m.created_at, m.recalled_at,
              u.name AS sender_name,
              c.kind AS conversation_kind, c.name AS conversation_name
       FROM messages m
       LEFT JOIN users u ON u.id = m.sender_id
       LEFT JOIN conversations c ON c.id = m.conversation_id
       WHERE m.id = ?`,
    )
    .get(messageId) as any;
  if (!row) return null;
  const kind: ReportedMessage["conversationKind"] =
    row.conversation_kind === "group"
      ? "group"
      : row.conversation_kind === "direct"
        ? "direct"
        : "other";
  const senderName = String(row.sender_name ?? "已注销用户");
  return {
    id: String(row.id),
    conversationId: String(row.conversation_id),
    conversationName:
      kind === "group"
        ? String(row.conversation_name ?? "").trim() || "群聊"
        : "单聊",
    conversationKind: kind,
    senderId: String(row.sender_id),
    senderName,
    type: row.type,
    content: String(row.content ?? ""),
    createdAt: Number(row.created_at),
    recalledAt: row.recalled_at == null ? null : Number(row.recalled_at),
  };
}

function mapReport(db: DB, row: any): ModerationReport {
  const report: ModerationReport = {
    id: String(row.report_id),
    reporter: mapUser(row),
    targetType: row.target_type,
    targetId: String(row.target_id),
    reason: String(row.reason),
    // 举报时间必须取 reports.created_at：JOIN users 的 u.* 里也有一个 created_at
    // （举报人注册时间），直接用 row.created_at 会被它覆盖成「10月12日」。
    createdAt: Number(row.report_created_at ?? row.created_at),
    status: row.status === "handled" ? "handled" : "open",
    moment: null,
  };
  if (row.target_type === "moment") {
    report.moment = getMomentAsAdmin(db, String(row.target_id));
  } else if (row.target_type === "moment_comment") {
    const comment = db
      .prepare("SELECT moment_id FROM moment_comments WHERE id = ?")
      .get(String(row.target_id)) as any;
    report.moment = comment ? getMomentAsAdmin(db, comment.moment_id) : null;
  } else if (row.target_type === "message") {
    report.message = getReportedMessage(db, String(row.target_id));
  }
  return report;
}

export function listOpenReports(db: DB): ModerationReport[] {
  const rows = db
    .prepare(
      `SELECT r.id AS report_id, r.reporter_id, r.target_type, r.target_id,
              r.reason, r.created_at AS report_created_at, r.status, r.handled_at, r.handler_id, r.action,
              u.*
       FROM reports r
       JOIN users u ON u.id = r.reporter_id
       WHERE r.status = 'open'
       ORDER BY r.created_at ASC
       LIMIT 50`,
    )
    .all() as any[];
  return rows.map((row) => mapReport(db, row));
}

export function listModerationQueue(db: DB): ModerationQueue {
  const pendingRows = db
    .prepare(
      `SELECT m.* FROM moments m
       WHERE m.status = 'pending'
       ORDER BY m.created_at ASC
       LIMIT 50`,
    )
    .all() as any[];
  return {
    pending: pendingRows.map(mapMomentRow).map((row) => ({
      id: row.id,
      createdAt: row.created_at,
      moment: hydrateMoments(db, [row])[0],
    })),
    reports: listOpenReports(db),
    reviewRequired: getMomentReviewRequired(db),
  };
}

/** 举报处置：remove 删除被举报的动态/评论，ignore 只关闭举报。 */
export function resolveReport(
  db: DB,
  reportId: string,
  action: "remove" | "ignore",
  handlerId: string,
): {
  report: ModerationReport;
  removedMomentId?: string;
  removedMoment?: Moment;
  viewerIds: string[];
  media: MomentMediaRecord[];
  moment?: Moment;
} {
  const row = getReportRow(db, reportId);
  if (!row) throw new AppError(404, "举报不存在");
  if (row.status === "handled") throw new AppError(400, "这条举报已经处理过了");
  let removedMomentId: string | undefined;
  let removedMoment: Moment | undefined;
  let viewerIds: string[] = [];
  let updatedMoment: Moment | undefined;
  let media: MomentMediaRecord[] = [];
  if (action === "remove") {
    if (row.target_type === "moment") {
      // 先取可见人和动态快照，删除之后就拿不到了。
      viewerIds = listMomentViewerIds(db, String(row.target_id));
      const result = deleteMomentAsAdmin(db, String(row.target_id));
      removedMomentId = result.moment.id;
      removedMoment = result.moment;
      media = result.media;
    } else if (row.target_type === "moment_comment") {
      const comment = db
        .prepare("SELECT moment_id FROM moment_comments WHERE id = ?")
        .get(String(row.target_id)) as any;
      if (comment) {
        db.prepare("DELETE FROM moment_comments WHERE id = ?").run(
          String(row.target_id),
        );
        updatedMoment = getMomentAsAdmin(db, String(comment.moment_id)) ?? undefined;
      }
    } else {
      throw new AppError(400, "这种举报暂不支持直接删除内容");
    }
  }
  db.prepare(
    "UPDATE reports SET status = 'handled', handled_at = ?, handler_id = ?, action = ? WHERE id = ?",
  ).run(Date.now(), handlerId, action, reportId);
  const updated = getReportRow(db, reportId);
  return {
    report: updated
      ? mapReport(db, updated)
      : ({
          id: reportId,
          reporter: getUserById(db, row.reporter_id) ?? {
            id: row.reporter_id,
            phone: "",
            name: "用户",
            avatarColor: "#94A3B8",
            bio: "",
            hasPassword: false,
            onboardingSeen: true,
            isAdmin: false,
          },
          targetType: row.target_type,
          targetId: String(row.target_id),
          reason: String(row.reason),
          createdAt: Number(row.created_at),
          status: "handled",
          moment: null,
        } as ModerationReport),
    removedMomentId,
    removedMoment,
    viewerIds,
    media,
    moment: updatedMoment,
  };
}

export function deleteAccount(db: DB, userId: string): void {
  db.exec("BEGIN IMMEDIATE");
  try {
    // 群主注销前先把所有权转给最早加入的其他成员；否则 conversations.owner_id
    // 指向一个已删除的用户，群里再没人能改名 / 加人，群永久不可管理（LOG-02）。
    const ownedGroups = db
      .prepare(
        "SELECT id FROM conversations WHERE kind = 'group' AND owner_id = ?",
      )
      .all(userId) as any[];
    for (const group of ownedGroups) {
      const next = db
        .prepare(
          `SELECT user_id FROM conversation_members
           WHERE conversation_id = ? AND user_id <> ?
           ORDER BY joined_at ASC, rowid ASC LIMIT 1`,
        )
        .get(group.id, userId) as any;
      if (!next?.user_id) continue;
      db.prepare("UPDATE conversations SET owner_id = ? WHERE id = ?").run(
        next.user_id,
        group.id,
      );
      db.prepare(
        "UPDATE conversation_members SET role = 'owner' WHERE conversation_id = ? AND user_id = ?",
      ).run(group.id, next.user_id);
    }

    db.prepare("DELETE FROM messages WHERE sender_id = ?").run(userId);
    db.prepare("DELETE FROM users WHERE id = ?").run(userId);
    // A direct conversation with only one remaining member is unusable; remove
    // it and let the message foreign key cascade clean up the rest.
    db.prepare(
      `DELETE FROM conversations WHERE id IN (
         SELECT conversation_id FROM conversation_members
         GROUP BY conversation_id HAVING COUNT(*) < 2
       )`,
    ).run();
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

// ---------- 小程序：战绩、个人统计与排行榜 ----------

function mapMiniGameRecord(row: any): MiniGameRecord {
  return {
    id: String(row.id),
    gameId: row.game_id,
    variant: String(row.variant ?? ""),
    mode: row.mode,
    result: row.result,
    score: Number(row.score ?? 0),
    durationMs:
      row.duration_ms === null || row.duration_ms === undefined
        ? null
        : Number(row.duration_ms),
    detail: row.detail ?? null,
    createdAt: Number(row.created_at),
  };
}

/**
 * 按局收费（2026-12-03）：算出这局该扣多少币。
 * 返回 0 = 不收费（历史买断用户 / 新游免费试玩期 / 无人玩时的 1 币也会收费，见下）。
 * 价格档位见 shared/miniapps.ts 的 MINI_GAME_PLAY_PRICE_TIERS，
 * 实时按「近 7 天玩过这款游戏的不同玩家数」分档，无定时任务。
 */
function miniGamePlayFee(
  db: DB,
  userId: string,
  game: MiniGameDefinition,
  now: number,
): number {
  // 历史买断：曾经花币解锁过的游戏对本人永久免费（grandfathered）。
  const owned = db
    .prepare("SELECT 1 FROM game_unlocks WHERE user_id = ? AND game_id = ?")
    .get(userId, game.id);
  if (owned) return 0;
  // 新游上架前 3 天限免：试玩期结束才恢复按局收费。
  const launch = miniGameLaunchInfo(game, miniGameNow());
  if (launch?.freeTrial) return 0;
  const row = db
    .prepare(
      `SELECT COUNT(DISTINCT user_id) AS players FROM mini_game_records
       WHERE game_id = ? AND created_at >= ?`,
    )
    .get(game.id, now - 7 * DAY) as any;
  return miniGamePlayPrice(Number(row?.players ?? 0));
}

/**
 * 写一局战绩。游戏、难度、模式、结果都由服务端白名单校验；
 * 分数上限和时长上限防止客户端传一个离谱的数字把榜占满。
 * 本函数本身不扣费；按局收费由 createMiniGameRecordCharged 包装完成
 * （收费与战绩写入同一事务）。
 */
export function createMiniGameRecord(
  db: DB,
  userId: string,
  input: MiniGameRecordInput,
  /** 联机对局由服务端写入对手；HTTP 上报接口不允许客户端指定。 */
  opponentId?: string | null,
): MiniGameRecord {
  const game = findMiniGame(String(input.gameId ?? ""));
  if (!game) throw new AppError(400, "这个小程序不存在");
  const variant = miniGameVariant(game, input.variant ?? null).id;
  if (!isMiniGameMode(String(input.mode ?? ""))) {
    throw new AppError(400, "对局模式不正确");
  }
  const mode = input.mode;
  if (mode === "online" && !game.online) {
    throw new AppError(400, "这个游戏不支持联机");
  }
  if (game.online && mode === "solo") {
    throw new AppError(400, "棋类游戏请选择人机、双人或联机");
  }
  if (!game.online && mode !== "solo") {
    throw new AppError(400, "这个游戏只能单人玩");
  }
  if (!isMiniGameResult(String(input.result ?? ""))) {
    throw new AppError(400, "对局结果不正确");
  }
  const result = input.result;

  let score = Number(input.score ?? 0);
  if (!Number.isFinite(score)) score = 0;
  score = Math.max(0, Math.min(MINIAPPS_MAX_SCORE, Math.round(score)));
  if (game.leaderboard.metric === "wins") {
    // 棋类榜单只关心胜负；分数由服务端按胜平负折算，客户端说了不算。
    score = result === "win" ? 3 : result === "draw" ? 1 : 0;
  } else if (game.leaderboard.metric === "time") {
    score = 0;
  }

  const durationValue = Number(input.durationMs ?? 0);
  const durationMs = Number.isFinite(durationValue) && durationValue > 0
    ? Math.min(MINIAPPS_MAX_DURATION_MS, Math.round(durationValue))
    : null;

  const detail = String(input.detail ?? "")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .trim()
    .slice(0, 120);

  const id = randomUUID();
  const createdAt = Date.now();
  const opponent =
    mode === "online" &&
    opponentId &&
    opponentId !== userId &&
    getUserById(db, opponentId)
      ? opponentId
      : null;
  db.prepare(
    `INSERT INTO mini_game_records
       (id, user_id, game_id, variant, mode, result, score, duration_ms, detail, opponent_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    userId,
    game.id,
    variant,
    mode,
    result,
    score,
    durationMs,
    detail || null,
    opponent,
    createdAt,
  );
  return {
    id,
    gameId: game.id,
    variant,
    mode,
    result,
    score,
    durationMs,
    detail: detail || null,
    createdAt,
  };
}

/**
 * 按局收费（事务内版本，不自己开事务）：写一局战绩时扣掉对应档位的泡泡币。
 * 返回 0 = 本局免费（历史买断用户 / 新游限免期）；余额不够抛 402。
 */
function chargeMiniGamePlayInTx(
  db: DB,
  userId: string,
  game: MiniGameDefinition,
  now: number,
): number {
  const fee = miniGamePlayFee(db, userId, game, now);
  if (fee <= 0) return 0;
  const account = ensureCoinAccountInTx(db, userId, now);
  if (account.balance < fee) {
    throw new AppError(
      402,
      `玩一局《${game.name}》需要 ${fee} 币，余额只剩 ${account.balance} 币，去赚一点再来`,
    );
  }
  const balanceAfter = account.balance - fee;
  db.prepare(
    `UPDATE coin_accounts
       SET balance = ?, lifetime_spent = lifetime_spent + ?, updated_at = ?
     WHERE user_id = ?`,
  ).run(balanceAfter, fee, now, userId);
  db.prepare(
    `INSERT INTO coin_transactions
     (id, user_id, amount, balance_after, reason, detail, ref, created_at)
     VALUES (?, ?, ?, ?, 'game_play', ?, NULL, ?)`,
  ).run(
    `ctx_${randomUUID()}`,
    userId,
    -fee,
    balanceAfter,
    `玩一局《${game.name}》`,
    now,
  );
  return fee;
}

/**
 * 按局收费版战绩写入（2026-12-03）：收费 + createMiniGameRecord 同一事务，
 * 余额不够直接 402，战绩不落库；落库失败也不会白扣币。
 * 单机上报、联机房间、派对房间三条写战绩路径都走这里。
 */
export function createMiniGameRecordCharged(
  db: DB,
  userId: string,
  input: MiniGameRecordInput,
  /** 联机对局由服务端写入对手；HTTP 上报接口不允许客户端指定。 */
  opponentId?: string | null,
): MiniGameRecord {
  const game = findMiniGame(String(input.gameId ?? ""));
  if (!game) throw new AppError(400, "这个小程序不存在");
  const now = Date.now();
  // 保存点可以嵌套在联机/派对房间已有的事务里，不依赖不同 Node 版本的
  // DatabaseSync 事务属性；成功只释放本保存点，失败只回滚本函数的写入。
  db.exec("SAVEPOINT mini_game_charge");
  try {
    const charged = chargeMiniGamePlayInTx(db, userId, game, now);
    const record = createMiniGameRecord(db, userId, input, opponentId);
    db.exec("RELEASE SAVEPOINT mini_game_charge");
    return { ...record, ...(charged > 0 ? { charged } : {}) };
  } catch (error) {
    db.exec("ROLLBACK TO SAVEPOINT mini_game_charge");
    db.exec("RELEASE SAVEPOINT mini_game_charge");
    throw error;
  }
}

/** 当前金币余额（按局扣费后广播用）；没有账户按 0 处理。 */
export function readCoinBalance(db: DB, userId: string): number {
  const row = db
    .prepare("SELECT balance FROM coin_accounts WHERE user_id = ?")
    .get(userId) as any;
  return Number(row?.balance ?? 0);
}

function emptyVariantStat(variant: string): MiniGameVariantStat {
  return {
    variant,
    plays: 0,
    wins: 0,
    losses: 0,
    draws: 0,
    bestScore: null,
    bestDurationMs: null,
    lastPlayedAt: null,
  };
}

/** 当前用户在每个游戏、每个难度下的战绩。 */
export function getMiniGameStats(db: DB, userId: string): MiniGameStat[] {
  const rows = db
    .prepare(
      `SELECT game_id, variant,
              COUNT(*) AS plays,
              SUM(CASE WHEN result = 'win' THEN 1 ELSE 0 END) AS wins,
              SUM(CASE WHEN result = 'loss' THEN 1 ELSE 0 END) AS losses,
              SUM(CASE WHEN result = 'draw' THEN 1 ELSE 0 END) AS draws,
              MAX(CASE WHEN score > 0 THEN score END) AS best_score,
              MIN(CASE WHEN result IN ('win', 'complete') AND duration_ms IS NOT NULL
                       THEN duration_ms END) AS best_duration,
              MAX(created_at) AS last_played
       FROM mini_game_records
       WHERE user_id = ?
       GROUP BY game_id, variant`,
    )
    .all(userId) as any[];

  const grouped = new Map<string, MiniGameStat>();
  for (const row of rows) {
    const game = findMiniGame(String(row.game_id));
    if (!game) continue;
    const variantStat: MiniGameVariantStat = {
      variant: String(row.variant ?? game.defaultVariant),
      plays: Number(row.plays ?? 0),
      wins: Number(row.wins ?? 0),
      losses: Number(row.losses ?? 0),
      draws: Number(row.draws ?? 0),
      bestScore:
        row.best_score === null || row.best_score === undefined
          ? null
          : Number(row.best_score),
      bestDurationMs:
        row.best_duration === null || row.best_duration === undefined
          ? null
          : Number(row.best_duration),
      lastPlayedAt:
        row.last_played === null || row.last_played === undefined
          ? null
          : Number(row.last_played),
    };
    let stat = grouped.get(game.id);
    if (!stat) {
      stat = { ...emptyVariantStat(game.defaultVariant), gameId: game.id, variants: [] };
      grouped.set(game.id, stat);
    }
    stat.variants.push(variantStat);
    stat.plays += variantStat.plays;
    stat.wins += variantStat.wins;
    stat.losses += variantStat.losses;
    stat.draws += variantStat.draws;
    if (
      variantStat.bestScore !== null &&
      (stat.bestScore === null || variantStat.bestScore > stat.bestScore)
    ) {
      stat.bestScore = variantStat.bestScore;
    }
    if (
      variantStat.bestDurationMs !== null &&
      (stat.bestDurationMs === null ||
        variantStat.bestDurationMs < stat.bestDurationMs)
    ) {
      stat.bestDurationMs = variantStat.bestDurationMs;
    }
    if (
      variantStat.lastPlayedAt !== null &&
      (stat.lastPlayedAt === null || variantStat.lastPlayedAt > stat.lastPlayedAt)
    ) {
      stat.lastPlayedAt = variantStat.lastPlayedAt;
    }
  }

  for (const stat of grouped.values()) {
    const game = findMiniGame(stat.gameId);
    if (!game) continue;
    const order = new Map(game.variants.map((variant, index) => [variant.id, index]));
    stat.variants.sort(
      (a, b) => (order.get(a.variant) ?? 99) - (order.get(b.variant) ?? 99),
    );
  }
  return [...grouped.values()];
}

export function listMiniGameRecords(
  db: DB,
  userId: string,
  limit = MINIAPPS_RECENT_LIMIT,
): MiniGameRecord[] {
  const rows = db
    .prepare(
      `SELECT * FROM mini_game_records
       WHERE user_id = ?
       ORDER BY created_at DESC
       LIMIT ?`,
    )
    .all(userId, Math.max(1, Math.min(50, limit))) as any[];
  return rows.map(mapMiniGameRecord);
}

/** 最近 7 天每个游戏的局数，首页卡片上的热度。 */
export function getMiniGamePopularity(db: DB): Record<string, number> {
  const since = miniGameNow() - 7 * DAY;
  const rows = db
    .prepare(
      `SELECT game_id, COUNT(*) AS plays
       FROM mini_game_records
       WHERE created_at >= ?
       GROUP BY game_id`,
    )
    .all(since) as any[];
  const result: Record<string, number> = {};
  for (const row of rows) result[String(row.game_id)] = Number(row.plays ?? 0);
  return result;
}

export function getMiniGameTotals(db: DB): {
  players: number;
  matches: number;
} {
  const row = db
    .prepare(
      `SELECT COUNT(DISTINCT user_id) AS players, COUNT(*) AS matches
       FROM mini_game_records`,
    )
    .get() as any;
  return {
    players: Number(row?.players ?? 0),
    matches: Number(row?.matches ?? 0),
  };
}

/**
 * 新游窗口的「现在」。生产用系统时间；测试 / 演示可用 MINIAPP_NOW_MS
 * 固定到一个时间点，避免「上架 3 天限免」的用例过几天就自然失效。
 */
export function miniGameNow(): number {
  const raw = Number(process.env.MINIAPP_NOW_MS);
  return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : Date.now();
}

/**
 * 最近 7 天热度榜：完成局数 / 不同玩家数 / 平均每局时长。
 * 首页的「本周最火」和游戏页的「全站热度」共用这一份数据。
 */
export function getMiniGameTrending(
  db: DB,
  now = Date.now(),
  windowMs = 7 * DAY,
): MiniGameTrendStat[] {
  const since = now - windowMs;
  const rows = db
    .prepare(
      `SELECT game_id,
              COUNT(*) AS plays,
              COUNT(DISTINCT user_id) AS players,
              AVG(CASE WHEN duration_ms IS NOT NULL AND duration_ms > 0
                       THEN duration_ms END) AS average_duration
       FROM mini_game_records
       WHERE created_at >= ?
       GROUP BY game_id`,
    )
    .all(since) as any[];
  const stats: MiniGameTrendStat[] = [];
  for (const row of rows) {
    const game = findMiniGame(String(row.game_id));
    if (!game) continue;
    const average = Number(row.average_duration);
    stats.push({
      gameId: game.id,
      plays: Number(row.plays ?? 0),
      players: Number(row.players ?? 0),
      averageDurationMs:
        Number.isFinite(average) && average > 0 ? Math.round(average) : null,
    });
  }
  stats.sort(
    (a, b) =>
      b.plays - a.plays ||
      b.players - a.players ||
      a.gameId.localeCompare(b.gameId),
  );
  return stats;
}

/** 新游试玩奖励的去重 ref：同一款游戏同一档任务永久只发一次。 */
function miniGameTrialRef(gameId: string, taskId: string): string {
  return `newgame:${gameId}:${taskId}`;
}

/**
 * 新游上架榜 + 我的试玩任务进度。
 *
 * 统计口径：
 * - 榜上的「局数 / 人数 / 平均时长」只算上架之后的记录，不受上架前老数据干扰；
 * - 我的任务进度同样只算上架之后的完成局数；
 * - 是否已领取看 coin_transactions 里的 `newgame:<gameId>:<taskId>` 唯一 ref。
 */
export function getMiniGameTrialOverview(
  db: DB,
  userId: string,
  now = miniGameNow(),
): MiniGameTrialOverview {
  const launchEntries: Array<{
    game: MiniGameDefinition;
    launch: MiniGameLaunchInfo;
  }> = [];
  for (const game of MINI_GAMES) {
    const launch = miniGameLaunchInfo(game, now);
    if (launch?.isNew) launchEntries.push({ game, launch });
  }
  if (!launchEntries.length) {
    return {
      games: [],
      now,
      totalClaimableReward: 0,
      totalClaimedReward: 0,
    };
  }

  const claimedRows = db
    .prepare(
      `SELECT ref FROM coin_transactions
       WHERE user_id = ? AND reason = 'new_game_trial' AND ref IS NOT NULL`,
    )
    .all(userId) as any[];
  const claimedRefs = new Set(
    claimedRows.map((row) => String(row.ref ?? "")).filter(Boolean),
  );

  const games: MiniGameTrialGame[] = [];
  for (const { game, launch } of launchEntries) {
    const statsRow = db
      .prepare(
        `SELECT COUNT(*) AS plays,
                COUNT(DISTINCT user_id) AS players,
                AVG(CASE WHEN duration_ms IS NOT NULL AND duration_ms > 0
                         THEN duration_ms END) AS average_duration
         FROM mini_game_records
         WHERE game_id = ? AND created_at >= ?`,
      )
      .get(game.id, launch.launchedAt) as any;
    const mineRow = db
      .prepare(
        `SELECT COUNT(*) AS plays FROM mini_game_records
         WHERE user_id = ? AND game_id = ? AND created_at >= ?`,
      )
      .get(userId, game.id, launch.launchedAt) as any;
    const myPlays = Number(mineRow?.plays ?? 0);
    const tasks: MiniGameTrialTaskState[] = MINI_GAME_TRIAL_TASKS.map((task) => {
      const claimed = claimedRefs.has(miniGameTrialRef(game.id, task.id));
      const completed = myPlays >= task.target;
      return {
        ...task,
        progress: Math.min(myPlays, task.target),
        completed,
        claimed,
        claimable: completed && !claimed && launch.isNew,
      };
    });
    const average = Number(statsRow?.average_duration);
    games.push({
      gameId: game.id,
      rank: 0,
      launchedAt: launch.launchedAt,
      freeTrialEndsAt: launch.freeTrialEndsAt,
      newWindowEndsAt: launch.newWindowEndsAt,
      isNew: launch.isNew,
      freeTrial: launch.freeTrial,
      freeTrialRemainingMs: launch.freeTrialRemainingMs,
      newRemainingMs: launch.newRemainingMs,
      plays: Number(statsRow?.plays ?? 0),
      players: Number(statsRow?.players ?? 0),
      averageDurationMs:
        Number.isFinite(average) && average > 0 ? Math.round(average) : null,
      myPlays,
      tasks,
      claimedReward: tasks
        .filter((task) => task.claimed)
        .reduce((sum, task) => sum + task.reward, 0),
      claimableReward: tasks
        .filter((task) => task.claimable)
        .reduce((sum, task) => sum + task.reward, 0),
    });
  }

  // 排名口径：试玩人数优先，其次局数，再按上架先后；同分时更早上架的靠前。
  games.sort(
    (a, b) =>
      b.players - a.players ||
      b.plays - a.plays ||
      a.launchedAt - b.launchedAt,
  );
  games.forEach((game, index) => {
    game.rank = index + 1;
  });

  return {
    games,
    now,
    totalClaimableReward: games.reduce((sum, game) => sum + game.claimableReward, 0),
    totalClaimedReward: games.reduce((sum, game) => sum + game.claimedReward, 0),
  };
}

/**
 * 领奖前的服务端校验：新游窗口、任务存在、进度够、没领过。
 * 校验通过后由 HTTP 层调用 grantCoinsSafe 发币（带 ref 去重 + WebSocket 广播）。
 */
export function prepareMiniGameTrialClaim(
  db: DB,
  userId: string,
  gameId: string,
  taskId: string,
  now = miniGameNow(),
): {
  game: MiniGameDefinition;
  task: MiniGameTrialTask;
  ref: string;
  reward: number;
} {
  const game = findMiniGame(String(gameId ?? ""));
  if (!game) throw new AppError(404, "这个小程序不存在");
  const launch = miniGameLaunchInfo(game, now);
  if (!launch?.isNew) {
    throw new AppError(400, "这款新游的试玩任务已经结束了");
  }
  const task = findMiniGameTrialTask(String(taskId ?? ""));
  if (!task) throw new AppError(400, "试玩任务不存在");
  const mineRow = db
    .prepare(
      `SELECT COUNT(*) AS plays FROM mini_game_records
       WHERE user_id = ? AND game_id = ? AND created_at >= ?`,
    )
    .get(userId, game.id, launch.launchedAt) as any;
  const myPlays = Number(mineRow?.plays ?? 0);
  if (myPlays < task.target) {
    throw new AppError(
      400,
      `还差 ${task.target - myPlays} 局才能领取「${task.label}」`,
    );
  }
  const ref = miniGameTrialRef(game.id, task.id);
  const claimed = db
    .prepare("SELECT 1 FROM coin_transactions WHERE user_id = ? AND ref = ?")
    .get(userId, ref);
  if (claimed) throw new AppError(409, "这个试玩奖励已经领过了");
  return { game, task, ref, reward: task.reward };
}

/* -------------------------------------------------------------------------- */
/* 系统消息：服务端主动写的个人通知（成就 / 商店提醒），用户只读               */
/* -------------------------------------------------------------------------- */

const SYSTEM_MESSAGE_ID_PREFIX = "sysmsg_";

/**
 * 写一条系统消息（通知中心用，区别于聊天会话的 createSystemMessage）；
 * ref 相同的消息对同一用户只写一次（幂等）。
 * 返回写入的消息；重复时返回 null。
 */
export function createSystemNotice(
  db: DB,
  userId: string,
  input: { kind: SystemMessageKind; title: string; body?: string; ref?: string | null },
  now = Date.now(),
): SystemMessage | null {
  const ref = input.ref ?? null;
  if (ref) {
    const exists = db
      .prepare("SELECT 1 FROM system_messages WHERE user_id = ? AND ref = ?")
      .get(userId, ref);
    if (exists) return null;
  }
  const id = `${SYSTEM_MESSAGE_ID_PREFIX}${randomUUID()}`;
  db.prepare(
    `INSERT INTO system_messages (id, user_id, kind, title, body, ref, created_at, read_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, NULL)`,
  ).run(id, userId, input.kind, input.title, input.body ?? "", ref, now);
  return {
    id,
    kind: input.kind,
    title: input.title,
    body: input.body ?? "",
    createdAt: now,
    readAt: null,
  };
}

/** 系统消息列表（新→旧）+ 未读数；客户端拉取用。 */
export function listSystemMessages(
  db: DB,
  userId: string,
  limit = 50,
): SystemMessagesPage {
  const safeLimit = Math.max(1, Math.min(100, Math.floor(limit)));
  const rows = db
    .prepare(
      `SELECT id, kind, title, body, created_at, read_at
       FROM system_messages WHERE user_id = ?
       ORDER BY created_at DESC, id DESC LIMIT ?`,
    )
    .all(userId, safeLimit) as any[];
  const unreadRow = db
    .prepare(
      "SELECT COUNT(*) AS n FROM system_messages WHERE user_id = ? AND read_at IS NULL",
    )
    .get(userId) as any;
  return {
    messages: rows.map((row) => ({
      id: String(row.id),
      kind: row.kind === "shop" ? "shop" : "achievement",
      title: String(row.title ?? ""),
      body: String(row.body ?? ""),
      createdAt: Number(row.created_at ?? 0),
      readAt: row.read_at == null ? null : Number(row.read_at),
    })),
    unread: Number(unreadRow?.n ?? 0),
  };
}

/** 全部标记已读；返回刚标记的条数。 */
export function markAllSystemMessagesRead(db: DB, userId: string, now = Date.now()): number {
  const result = db
    .prepare(
      "UPDATE system_messages SET read_at = ? WHERE user_id = ? AND read_at IS NULL",
    )
    .run(now, userId);
  return Number(result?.changes ?? 0);
}

export function countUnreadSystemMessages(db: DB, userId: string): number {
  const row = db
    .prepare(
      "SELECT COUNT(*) AS n FROM system_messages WHERE user_id = ? AND read_at IS NULL",
    )
    .get(userId) as any;
  return Number(row?.n ?? 0);
}

/* -------------------------------------------------------------------------- */
/* 游戏成就：达成即写表 + 系统消息（发币由调用方按 reward 走 grantCoinsSafe）  */
/* -------------------------------------------------------------------------- */

/** 成就发币的幂等 ref：同一成就永久只发一次。 */
function miniGameAchievementRef(achievementId: string): string {
  return `achv:${achievementId}`;
}

/** 我八项成就的当前状态（总览下发用）。 */
export function getMiniGameAchievementStates(
  db: DB,
  userId: string,
): MiniGameAchievementState[] {
  const rows = db
    .prepare(
      "SELECT achievement_id, unlocked_at FROM mini_game_achievements WHERE user_id = ?",
    )
    .all(userId) as any[];
  const unlockedAt = new Map<string, number>();
  for (const row of rows) {
    unlockedAt.set(String(row.achievement_id), Number(row.unlocked_at ?? 0));
  }
  return MINI_GAME_ACHIEVEMENTS.map((def) => ({
    ...def,
    unlocked: unlockedAt.has(def.id),
    unlockedAt: unlockedAt.get(def.id) ?? null,
  }));
}

/**
 * 一局结束后的成就判定（写战绩后调用）：
 * 返回「这次刚解锁」的成就列表；调用方负责按 reward 发币
 * （grantCoinsSafe，ref=achv:<id> 幂等）。发币失败不影响成就事实。
 */
export function evaluateMiniGameAchievements(
  db: DB,
  userId: string,
  gameId: string,
  now = Date.now(),
): MiniGameAchievementDef[] {
  const totalsRow = db
    .prepare(
      `SELECT COUNT(*) AS plays, COUNT(DISTINCT game_id) AS variety
       FROM mini_game_records WHERE user_id = ?`,
    )
    .get(userId) as any;
  const totalPlays = Number(totalsRow?.plays ?? 0);
  const variety = Number(totalsRow?.variety ?? 0);
  const ownedRows = db
    .prepare("SELECT achievement_id FROM mini_game_achievements WHERE user_id = ?")
    .all(userId) as any[];
  const owned = new Set(ownedRows.map((row) => String(row.achievement_id)));

  const unlocked: MiniGameAchievementDef[] = [];
  const markUnlocked = (def: MiniGameAchievementDef): boolean => {
    if (owned.has(def.id)) return false;
    db.prepare(
      `INSERT OR IGNORE INTO mini_game_achievements (user_id, achievement_id, unlocked_at)
       VALUES (?, ?, ?)`,
    ).run(userId, def.id, now);
    owned.add(def.id);
    unlocked.push(def);
    return true;
  };

  // 局数 / 品类阈值型成就（first_play 是 1 局特例，一并在这里判）。
  for (const def of MINI_GAME_ACHIEVEMENTS) {
    if (def.id === "first_play") {
      if (totalPlays >= 1) markUnlocked(def);
    } else if (def.id.startsWith("plays_")) {
      const target = Number(def.id.slice("plays_".length));
      if (Number.isFinite(target) && totalPlays >= target) markUnlocked(def);
    } else if (def.id.startsWith("variety_")) {
      const target = Number(def.id.slice("variety_".length));
      if (Number.isFinite(target) && variety >= target) markUnlocked(def);
    }
  }

  // top3：这局所属游戏 + 难度的全站榜前 3 里有我（榜单本身按 metric 排好序）。
  if (!owned.has("top3")) {
    const game = findMiniGame(String(gameId ?? ""));
    if (game) {
      const variantRows = db
        .prepare(
          `SELECT DISTINCT variant FROM mini_game_records
           WHERE user_id = ? AND game_id = ?`,
        )
        .all(userId, game.id) as any[];
      for (const variantRow of variantRows) {
        const rows = readLeaderboardRows(
          db,
          game.id,
          String(variantRow.variant ?? ""),
          game.leaderboard.metric,
        );
        // 榜上至少 3 人才算「登上领奖台」：人少的时候谁玩谁第一，没有含金量。
        if (rows.length < 3) continue;
        if (rows.slice(0, 3).some((row) => String(row.user_id) === userId)) {
          const def = findMiniGameAchievement("top3");
          if (def) markUnlocked(def);
          break;
        }
      }
    }
  }

  // 成就系统消息：一条成就一条，ref 幂等防重复打扰。
  for (const def of unlocked) {
    createSystemNotice(
      db,
      userId,
      {
        kind: "achievement",
        title: `解锁成就「${def.label}」 ${def.icon}`,
        body: `${def.description}，奖励 ${def.reward} 泡泡币已到账。`,
        ref: miniGameAchievementRef(def.id),
      },
      now,
    );
  }
  return unlocked;
}

/* -------------------------------------------------------------------------- */
/* 按局定价：当前每局价格表 + 商店主动提醒                                     */
/* -------------------------------------------------------------------------- */

/** 每款游戏当前的每局价格（按近 7 天热度实时分档，无定时任务）。 */
export function getMiniGamePlayPrices(
  db: DB,
  now = miniGameNow(),
): MiniGamePlayPrice[] {
  const trending = getMiniGameTrending(db, now);
  const playersMap = new Map(
    trending.map((stat) => [stat.gameId as string, stat.players]),
  );
  return MINI_GAMES.map((game) => {
    const players = playersMap.get(game.id) ?? 0;
    const tier = miniGamePlayPriceTier(players);
    return {
      gameId: game.id,
      price: tier.price,
      players,
      tierLabel: tier.label,
    };
  });
}

const MINI_GAME_PRICE_SNAPSHOT_KEY = "mini_game_play_price_snapshot";

type MiniGamePriceSnapshot = {
  /** 上次见到的每局价格（键是 gameId）。 */
  prices: Record<string, number>;
  /** 已经发过「新游上架」提醒的游戏。 */
  announced: string[];
};

function readMiniGamePriceSnapshot(db: DB): MiniGamePriceSnapshot | null {
  const raw = getAppSetting(db, MINI_GAME_PRICE_SNAPSHOT_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<MiniGamePriceSnapshot>;
    if (!parsed || typeof parsed !== "object") return null;
    return {
      prices:
        parsed.prices && typeof parsed.prices === "object"
          ? parsed.prices
          : {},
      announced: Array.isArray(parsed.announced)
        ? parsed.announced.map(String)
        : [],
    };
  } catch {
    return null;
  }
}

/**
 * 小游戏商店主动提醒（总览被拉取时顺带同步，写快照 + ref 幂等，不会重复打扰）：
 * - 某款游戏价格降档 → 全员消息「降价啦」（降到 1 币单独文案）；
 * - 新游上架（launchedAt 14 天内且没提醒过）→ 全员消息。
 * 首次运行只写快照不发消息，避免上线瞬间刷屏。
 */
export function syncMiniGameShopMessages(db: DB, now = Date.now()): void {
  const prices = getMiniGamePlayPrices(db, now);
  const current = new Map(
    prices.map((item) => [item.gameId as string, item.price]),
  );
  const snapshot = readMiniGamePriceSnapshot(db);
  const firstRun = snapshot === null;
  const prevPrices = snapshot?.prices ?? {};
  const announced = new Set(snapshot?.announced ?? []);

  const dayKey = coinDayKey(now);

  db.exec("BEGIN IMMEDIATE");
  try {
    const userIds = (
      db.prepare("SELECT id FROM users").all() as any[]
    ).map((row) => String(row.id));

    if (!firstRun) {
      for (const [gameId, price] of current) {
        const prev = Number(prevPrices[gameId]);
        if (!Number.isFinite(prev) || price >= prev) continue;
        const game = findMiniGame(gameId);
        if (!game) continue;
        const ref = `shop:drop:${gameId}:${price}:${dayKey}`;
        const title =
          price === 1
            ? `《${game.name}》降温啦，现在 1 币/局 🎈`
            : `《${game.name}》降价啦，现在 ${price} 币/局 🎈`;
        const body =
          price === 1
            ? "最近没什么人玩，趁价格冷门赶紧来试试。"
            : `最近玩的人变少了，价格从 ${prev} 币降到了 ${price} 币。`;
        for (const userId of userIds) {
          createSystemNotice(
            db,
            userId,
            { kind: "shop", title, body, ref },
            now,
          );
        }
      }
    }

    // 新游上架提醒：只提醒「上架 14 天内且从没提醒过」的游戏。
    for (const game of MINI_GAMES) {
      if (announced.has(game.id)) continue;
      const launch = miniGameLaunchInfo(game, miniGameNow());
      if (!launch?.isNew) continue;
      announced.add(game.id);
      if (firstRun) continue; // 首跑只补快照，不发历史消息
      const ref = `newgame:${game.id}`;
      for (const userId of userIds) {
        createSystemNotice(
          db,
          userId,
          {
            kind: "shop",
            title: `新游上架《${game.name}》${game.badge ? ` · ${game.badge}` : ""}`,
            body: game.tagline,
            ref,
          },
          now,
        );
      }
    }

    const pricesJson: Record<string, number> = { ...prevPrices };
    for (const [gameId, price] of current) pricesJson[gameId] = price;
    setAppSetting(
      db,
      MINI_GAME_PRICE_SNAPSHOT_KEY,
      JSON.stringify({ prices: pricesJson, announced: [...announced] }),
    );
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

export function getMiniGameOverview(db: DB, userId: string): MiniGameOverview {
  const now = miniGameNow();
  // 商店主动提醒：顺带同步价格快照 / 新游提醒（幂等，失败不影响总览）。
  try {
    syncMiniGameShopMessages(db, Date.now());
  } catch (error) {
    console.warn("[miniapps] 同步商店提醒失败（不影响总览）", error);
  }
  return {
    stats: getMiniGameStats(db, userId),
    recent: listMiniGameRecords(db, userId, MINIAPPS_RECENT_LIMIT),
    popular: getMiniGamePopularity(db),
    trending: getMiniGameTrending(db, now),
    trial: getMiniGameTrialOverview(db, userId, now),
    ratings: getMiniGameRatingMap(db),
    playPrices: getMiniGamePlayPrices(db, now),
    achievements: getMiniGameAchievementStates(db, userId),
    totals: { ...getMiniGameTotals(db), queued: 0 },
    live: 0,
  };
}

type LeaderboardRow = {
  user_id: string;
  name: string;
  avatar_color: string;
  avatar_url: string | null;
  value: number;
  wins: number | null;
  draws: number | null;
  losses: number | null;
  achieved_at: number | null;
};

function readLeaderboardRows(
  db: DB,
  gameId: string,
  variant: string,
  metric: "time" | "score" | "wins",
): LeaderboardRow[] {
  if (metric === "wins") {
    return db
      .prepare(
        `SELECT r.user_id, u.name, u.avatar_color, u.avatar_url,
                SUM(CASE WHEN r.result = 'win' THEN 1 ELSE 0 END) AS value,
                SUM(CASE WHEN r.result = 'win' THEN 1 ELSE 0 END) AS wins,
                SUM(CASE WHEN r.result = 'draw' THEN 1 ELSE 0 END) AS draws,
                SUM(CASE WHEN r.result = 'loss' THEN 1 ELSE 0 END) AS losses,
                MAX(r.created_at) AS achieved_at
         FROM mini_game_records r
         JOIN users u ON u.id = r.user_id
         WHERE r.game_id = ? AND r.variant = ? AND r.mode = 'online'
         GROUP BY r.user_id
         HAVING wins > 0
         ORDER BY wins DESC, draws DESC, losses ASC, achieved_at ASC
         LIMIT 1000`,
      )
      .all(gameId, variant) as any[];
  }

  if (metric === "time") {
    return db
      .prepare(
        `SELECT b.user_id, u.name, u.avatar_color, u.avatar_url,
                b.value, b.achieved_at
         FROM (
           SELECT r.user_id, r.duration_ms AS value, MAX(r.created_at) AS achieved_at
           FROM mini_game_records r
           JOIN (
             SELECT user_id, MIN(duration_ms) AS best
             FROM mini_game_records
             WHERE game_id = ? AND variant = ?
               AND result IN ('win', 'complete') AND duration_ms IS NOT NULL
             GROUP BY user_id
           ) m ON m.user_id = r.user_id AND m.best = r.duration_ms
           WHERE r.game_id = ? AND r.variant = ? AND r.result IN ('win', 'complete')
           GROUP BY r.user_id
         ) b
         JOIN users u ON u.id = b.user_id
         ORDER BY b.value ASC, b.achieved_at ASC
         LIMIT 1000`,
      )
      .all(gameId, variant, gameId, variant) as any[];
  }

  return db
    .prepare(
      `SELECT b.user_id, u.name, u.avatar_color, u.avatar_url,
              b.value, b.achieved_at
       FROM (
         SELECT r.user_id, r.score AS value, MAX(r.created_at) AS achieved_at
         FROM mini_game_records r
         JOIN (
           SELECT user_id, MAX(score) AS best
           FROM mini_game_records
           WHERE game_id = ? AND variant = ? AND score > 0
           GROUP BY user_id
         ) m ON m.user_id = r.user_id AND m.best = r.score
         WHERE r.game_id = ? AND r.variant = ? AND r.score > 0
         GROUP BY r.user_id
       ) b
       JOIN users u ON u.id = b.user_id
       ORDER BY b.value DESC, b.achieved_at ASC
       LIMIT 1000`,
    )
    .all(gameId, variant, gameId, variant) as any[];
}

type MiniGameActivity = {
  plays: number;
  wins: number;
  onlineWins: number;
  distinctGames: number;
};

function miniGameActivityOf(db: DB, userId: string): MiniGameActivity {
  const row = db
    .prepare(
      `SELECT COUNT(*) AS plays,
              SUM(CASE WHEN result = 'win' THEN 1 ELSE 0 END) AS wins,
              SUM(CASE WHEN result = 'win' AND mode = 'online' THEN 1 ELSE 0 END) AS online_wins,
              COUNT(DISTINCT game_id) AS distinct_games
       FROM mini_game_records
       WHERE user_id = ?`,
    )
    .get(userId) as any;
  return {
    plays: Number(row?.plays ?? 0),
    wins: Number(row?.wins ?? 0),
    onlineWins: Number(row?.online_wins ?? 0),
    distinctGames: Number(row?.distinct_games ?? 0),
  };
}

/** 批量算玩家等级，排行榜每行都要显示 Lv。 */
function miniGameLevelsForUsers(
  db: DB,
  userIds: string[],
): Map<string, MiniGameLevel> {
  const unique = [...new Set(userIds.filter(Boolean))];
  const levels = new Map<string, MiniGameLevel>();
  if (!unique.length) return levels;
  const placeholders = unique.map(() => "?").join(", ");
  const rows = db
    .prepare(
      `SELECT user_id,
              COUNT(*) AS plays,
              SUM(CASE WHEN result = 'win' THEN 1 ELSE 0 END) AS wins,
              SUM(CASE WHEN result = 'win' AND mode = 'online' THEN 1 ELSE 0 END) AS online_wins,
              COUNT(DISTINCT game_id) AS distinct_games
       FROM mini_game_records
       WHERE user_id IN (${placeholders})
       GROUP BY user_id`,
    )
    .all(...unique) as any[];
  const byUser = new Map<string, any>(
    rows.map((row) => [String(row.user_id), row]),
  );
  for (const userId of unique) {
    const row = byUser.get(userId);
    levels.set(
      userId,
      miniGamePlayerLevel({
        plays: Number(row?.plays ?? 0),
        wins: Number(row?.wins ?? 0),
        onlineWins: Number(row?.online_wins ?? 0),
        distinctGames: Number(row?.distinct_games ?? 0),
      }),
    );
  }
  return levels;
}

function miniGamePairStats(
  db: DB,
  userId: string,
  friendId: string,
): MiniGamePairStats {
  const row = db
    .prepare(
      `SELECT COUNT(*) AS matches,
              SUM(CASE WHEN result = 'win' THEN 1 ELSE 0 END) AS wins,
              SUM(CASE WHEN result = 'loss' THEN 1 ELSE 0 END) AS losses,
              SUM(CASE WHEN result = 'draw' THEN 1 ELSE 0 END) AS draws,
              COUNT(DISTINCT game_id) AS distinct_games,
              MAX(created_at) AS last_played
       FROM mini_game_records
       WHERE user_id = ? AND opponent_id = ? AND mode = 'online'`,
    )
    .get(userId, friendId) as any;
  const favorite = db
    .prepare(
      `SELECT game_id, COUNT(*) AS n
       FROM mini_game_records
       WHERE user_id = ? AND opponent_id = ? AND mode = 'online'
       GROUP BY game_id
       ORDER BY n DESC, MAX(created_at) DESC
       LIMIT 1`,
    )
    .get(userId, friendId) as any;
  return {
    matches: Number(row?.matches ?? 0),
    wins: Number(row?.wins ?? 0),
    losses: Number(row?.losses ?? 0),
    draws: Number(row?.draws ?? 0),
    distinctGames: Number(row?.distinct_games ?? 0),
    lastPlayedAt:
      row?.last_played === null || row?.last_played === undefined
        ? null
        : Number(row.last_played),
    favoriteGameId:
      favorite && findMiniGame(String(favorite.game_id))
        ? (String(favorite.game_id) as MiniGameId)
        : null,
  };
}

function toMiniGamePlayer(user: User): MiniGamePlayer {
  return {
    id: user.id,
    name: user.name,
    avatarColor: user.avatarColor,
    avatarUrl: user.avatarUrl,
  };
}

function miniGameFriendSummary(
  db: DB,
  userId: string,
  friendId: string,
  online: boolean,
): MiniGameFriendSummary | null {
  const user = getUserById(db, friendId);
  if (!user) return null;
  const activity = miniGameActivityOf(db, friendId);
  const pair = miniGamePairStats(db, userId, friendId);
  return {
    user: toMiniGamePlayer(user),
    online,
    level: miniGamePlayerLevel(activity),
    partnerLevel: miniGamePartnerLevel({
      matches: pair.matches,
      wins: pair.wins,
      distinctGames: pair.distinctGames,
    }),
    pair,
  };
}

/**
 * 好友等级/搭档等级/最近对手。首页的「好友」区和联机大厅共用这个结果。
 * online 由 HTTP 层注入（DB 层不关心 WebSocket 连接状态）。
 */
export function getMiniGameSocial(
  db: DB,
  userId: string,
  isOnline: (friendId: string) => boolean,
): MiniGameSocial {
  const activity = miniGameActivityOf(db, userId);
  const friendIds = listFriendIds(db, userId);
  const friends: MiniGameFriendSummary[] = [];
  for (const friendId of friendIds) {
    const summary = miniGameFriendSummary(
      db,
      userId,
      friendId,
      isOnline(friendId),
    );
    if (summary) friends.push(summary);
  }
  friends.sort((a, b) => {
    if (a.online !== b.online) return a.online ? -1 : 1;
    if (a.pair.matches !== b.pair.matches) return b.pair.matches - a.pair.matches;
    if (a.partnerLevel.level !== b.partnerLevel.level) {
      return b.partnerLevel.level - a.partnerLevel.level;
    }
    return b.level.level - a.level.level;
  });

  const recentRows = db
    .prepare(
      `SELECT opponent_id, MAX(created_at) AS last_played
       FROM mini_game_records
       WHERE user_id = ? AND opponent_id IS NOT NULL
       GROUP BY opponent_id
       ORDER BY last_played DESC
       LIMIT 8`,
    )
    .all(userId) as any[];
  const recentOpponents: MiniGameFriendSummary[] = [];
  for (const row of recentRows) {
    const opponentId = String(row.opponent_id ?? "");
    if (!opponentId || opponentId === userId) continue;
    const summary = miniGameFriendSummary(
      db,
      userId,
      opponentId,
      isOnline(opponentId),
    );
    if (summary) recentOpponents.push(summary);
  }

  return {
    me: {
      level: miniGamePlayerLevel(activity),
      plays: activity.plays,
      wins: activity.wins,
      onlineWins: activity.onlineWins,
      distinctGames: activity.distinctGames,
    },
    friends,
    recentOpponents,
    totals: {
      friends: friends.length,
      onlineFriends: friends.filter((friend) => friend.online).length,
    },
  };
}

export function getMiniGameLeaderboard(
  db: DB,
  userId: string,
  gameId: string,
  variantInput?: string | null,
  limit = MINIAPPS_LEADERBOARD_LIMIT,
  scope: MiniGameLeaderboardScope = "all",
): MiniGameLeaderboard {
  const game = findMiniGame(gameId);
  if (!game) throw new AppError(404, "这个小程序不存在");
  const variant = miniGameVariant(game, variantInput ?? null).id;
  const metric = game.leaderboard.metric;
  const friendScope = scope === "friends";
  const allowed = friendScope
    ? new Set([...listFriendIds(db, userId), userId])
    : null;
  const rows = readLeaderboardRows(db, game.id, variant, metric).filter(
    (row) => !allowed || allowed.has(String(row.user_id)),
  );
  const size = Math.max(1, Math.min(50, limit));
  const displayRows = rows.slice(0, size);
  const meIndex = rows.findIndex((row) => String(row.user_id) === userId);
  const meRow = meIndex >= 0 ? rows[meIndex] : null;
  const levelIds = displayRows.map((row) => String(row.user_id));
  if (meRow) levelIds.push(String(meRow.user_id));
  const levels = miniGameLevelsForUsers(db, levelIds);

  const toEntry = (row: LeaderboardRow, rank: number): MiniGameLeaderboardEntry => {
    const entryUserId = String(row.user_id);
    return {
      rank,
      userId: entryUserId,
      name: String(row.name),
      avatarColor: String(row.avatar_color),
      avatarUrl: row.avatar_url ?? undefined,
      level: levels.get(entryUserId)?.level ?? 1,
      value: Number(row.value ?? 0),
      wins: row.wins === null || row.wins === undefined ? null : Number(row.wins),
      draws:
        row.draws === null || row.draws === undefined ? null : Number(row.draws),
      losses:
        row.losses === null || row.losses === undefined ? null : Number(row.losses),
      achievedAt:
        row.achieved_at === null || row.achieved_at === undefined
          ? null
          : Number(row.achieved_at),
      me: entryUserId === userId,
    };
  };

  return {
    gameId: game.id,
    variant,
    metric,
    scope,
    entries: displayRows.map((row, index) => toEntry(row, index + 1)),
    me: meRow ? toEntry(meRow, meIndex + 1) : null,
  };
}

// ---------- 小程序口碑：评分 / 评价 / 推荐 ----------

function mapMiniGameReview(row: any, viewerId: string): MiniGameReview {
  return {
    id: String(row.id),
    gameId: row.game_id,
    user: {
      id: String(row.user_id),
      name: String(row.name ?? "泡泡用户"),
      avatarColor: String(row.avatar_color ?? "#94a3b8"),
      avatarUrl: row.avatar_url ?? undefined,
    },
    stars: Number(row.stars ?? 0),
    comment: String(row.comment ?? ""),
    playsAtReview: Number(row.plays_at_review ?? 0),
    mine: String(row.user_id) === viewerId,
    createdAt: Number(row.created_at ?? 0),
    updatedAt: Number(row.updated_at ?? row.created_at ?? 0),
  };
}

/** 该玩家这款游戏的累计局数。 */
export function countMiniGamePlays(
  db: DB,
  userId: string,
  gameId: string,
): number {
  const row = db
    .prepare(
      `SELECT COUNT(*) AS plays FROM mini_game_records
       WHERE user_id = ? AND game_id = ?`,
    )
    .get(userId, gameId) as any;
  return Number(row?.plays ?? 0);
}

/**
 * 连续局数：从最近一局往前数，连续都是这款游戏的有多少局。
 * 中间玩过别的游戏就断掉。取最近 40 条足够覆盖阈值（3）。
 */
export function miniGameStreak(
  db: DB,
  userId: string,
  gameId: string,
): number {
  const rows = db
    .prepare(
      `SELECT game_id FROM mini_game_records
       WHERE user_id = ?
       ORDER BY created_at DESC
       LIMIT 40`,
    )
    .all(userId) as any[];
  let streak = 0;
  for (const row of rows) {
    if (String(row.game_id) !== gameId) break;
    streak += 1;
  }
  return streak;
}

function miniGameRatingSummaryOf(
  db: DB,
  gameId: string,
): MiniGameRatingSummary {
  const row = db
    .prepare(
      `SELECT COUNT(*) AS count,
              COALESCE(SUM(stars), 0) AS sum,
              SUM(CASE WHEN stars = 1 THEN 1 ELSE 0 END) AS s1,
              SUM(CASE WHEN stars = 2 THEN 1 ELSE 0 END) AS s2,
              SUM(CASE WHEN stars = 3 THEN 1 ELSE 0 END) AS s3,
              SUM(CASE WHEN stars = 4 THEN 1 ELSE 0 END) AS s4,
              SUM(CASE WHEN stars = 5 THEN 1 ELSE 0 END) AS s5
       FROM mini_game_reviews WHERE game_id = ?`,
    )
    .get(gameId) as any;
  const count = Number(row?.count ?? 0);
  const sum = Number(row?.sum ?? 0);
  const four = Number(row?.s4 ?? 0);
  const five = Number(row?.s5 ?? 0);
  return {
    gameId: gameId as MiniGameId,
    count,
    average: count ? Math.round((sum / count) * 10) / 10 : 0,
    recommend: miniGameRecommendScore(sum, count),
    positiveRate: count ? Math.round(((four + five) / count) * 100) / 100 : 0,
    distribution: [
      Number(row?.s1 ?? 0),
      Number(row?.s2 ?? 0),
      Number(row?.s3 ?? 0),
      Number(row?.s4 ?? 0),
      Number(row?.s5 ?? 0),
    ],
  };
}

/** 单个游戏的评分聚合；没有任何评价时返回全 0（前端据此显示「还没人评」）。 */
export function getMiniGameRatingSummary(
  db: DB,
  gameId: string,
): MiniGameRatingSummary {
  return miniGameRatingSummaryOf(db, gameId);
}

/** 首页卡片用：一次把所有有过评价的游戏聚合出来，避免 N+1。 */
export function getMiniGameRatingMap(
  db: DB,
): Record<string, MiniGameRatingSummary> {
  const rows = db
    .prepare(
      `SELECT game_id, COUNT(*) AS count, COALESCE(SUM(stars), 0) AS sum,
              SUM(CASE WHEN stars = 1 THEN 1 ELSE 0 END) AS s1,
              SUM(CASE WHEN stars = 2 THEN 1 ELSE 0 END) AS s2,
              SUM(CASE WHEN stars = 3 THEN 1 ELSE 0 END) AS s3,
              SUM(CASE WHEN stars = 4 THEN 1 ELSE 0 END) AS s4,
              SUM(CASE WHEN stars = 5 THEN 1 ELSE 0 END) AS s5
       FROM mini_game_reviews GROUP BY game_id`,
    )
    .all() as any[];
  const map: Record<string, MiniGameRatingSummary> = {};
  for (const row of rows) {
    const count = Number(row.count ?? 0);
    const sum = Number(row.sum ?? 0);
    const four = Number(row.s4 ?? 0);
    const five = Number(row.s5 ?? 0);
    map[String(row.game_id)] = {
      gameId: String(row.game_id) as MiniGameId,
      count,
      average: count ? Math.round((sum / count) * 10) / 10 : 0,
      recommend: miniGameRecommendScore(sum, count),
      positiveRate: count ? Math.round(((four + five) / count) * 100) / 100 : 0,
      distribution: [
        Number(row.s1 ?? 0),
        Number(row.s2 ?? 0),
        Number(row.s3 ?? 0),
        Number(row.s4 ?? 0),
        Number(row.s5 ?? 0),
      ],
    };
  }
  return map;
}

/**
 * 写 / 改一条游戏评价：同一个人对同一款游戏只保留一条（UNIQUE 约束），
 * 重复提交走 UPDATE，并把当时玩了多少局一起存下来 —— 之后用来判断
 * 「评过之后又玩了很多局，可以再邀请一次更新评价」。
 */
export function upsertMiniGameReview(
  db: DB,
  userId: string,
  gameIdInput: string,
  starsInput: number,
  commentInput: string,
): MiniGameReview {
  const game = findMiniGame(String(gameIdInput ?? ""));
  if (!game) throw new AppError(400, "这个小程序不存在");
  const stars = Math.round(Number(starsInput));
  if (
    !Number.isFinite(stars) ||
    stars < MINI_GAME_REVIEW_MIN_STARS ||
    stars > MINI_GAME_REVIEW_MAX_STARS
  ) {
    throw new AppError(400, "请先打分（1~5 颗星）");
  }
  const comment = String(commentInput ?? "")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .trim()
    .slice(0, MINI_GAME_REVIEW_MAX_COMMENT);
  if (comment) assertTextAllowed(db, userId, "mini_review", comment, comment);

  const now = Date.now();
  const plays = countMiniGamePlays(db, userId, game.id);
  const existing = db
    .prepare("SELECT id, created_at FROM mini_game_reviews WHERE user_id = ? AND game_id = ?")
    .get(userId, game.id) as any;
  if (existing) {
    db.prepare(
      `UPDATE mini_game_reviews
          SET stars = ?, comment = ?, plays_at_review = ?, updated_at = ?
        WHERE user_id = ? AND game_id = ?`,
    ).run(stars, comment, plays, now, userId, game.id);
  } else {
    db.prepare(
      `INSERT INTO mini_game_reviews
         (id, user_id, game_id, stars, comment, plays_at_review, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(randomUUID(), userId, game.id, stars, comment, plays, now, now);
  }
  // 一旦评过，这款游戏的邀请配额用满，不再主动打扰。
  db.prepare(
    `INSERT INTO mini_game_review_prompts (user_id, game_id, last_prompted_at, prompt_count)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(user_id, game_id) DO UPDATE SET
       last_prompted_at = excluded.last_prompted_at,
       prompt_count = MAX(prompt_count, excluded.prompt_count)`,
  ).run(userId, game.id, now, 99);
  const review = getMyMiniGameReview(db, userId, game.id);
  if (!review) throw new AppError(500, "评价保存失败，请重试");
  return review;
}

export function getMyMiniGameReview(
  db: DB,
  userId: string,
  gameId: string,
): MiniGameReview | null {
  const row = db
    .prepare(
      `SELECT r.*, u.name, u.avatar_color, u.avatar_url
       FROM mini_game_reviews r JOIN users u ON u.id = r.user_id
       WHERE r.user_id = ? AND r.game_id = ?`,
    )
    .get(userId, gameId) as any;
  return row ? mapMiniGameReview(row, userId) : null;
}

/** 某个游戏的评价列表：全站公开，新写的排前面。 */
export function listMiniGameReviews(
  db: DB,
  gameId: string,
  viewerId: string,
  limit = MINI_GAME_REVIEW_PAGE_LIMIT,
): MiniGameReview[] {
  const rows = db
    .prepare(
      `SELECT r.*, u.name, u.avatar_color, u.avatar_url
       FROM mini_game_reviews r JOIN users u ON u.id = r.user_id
       WHERE r.game_id = ?
       ORDER BY r.updated_at DESC
       LIMIT ?`,
    )
    .all(gameId, Math.max(1, Math.min(MINI_GAME_REVIEW_PAGE_LIMIT * 2, limit))) as any[];
  return rows.map((row) => mapMiniGameReview(row, viewerId));
}

export function getMiniGameReviewOverview(
  db: DB,
  userId: string,
  gameIdInput: string,
): MiniGameReviewOverview {
  const game = findMiniGame(String(gameIdInput ?? ""));
  if (!game) throw new AppError(404, "这个小程序不存在");
  const mine = getMyMiniGameReview(db, userId, game.id);
  const plays = countMiniGamePlays(db, userId, game.id);
  return {
    summary: miniGameRatingSummaryOf(db, game.id),
    reviews: listMiniGameReviews(db, game.id, userId),
    mine,
    reaskAfterPlays: mine
      ? Math.max(
          0,
          Math.min(
            MINI_GAME_REVIEW_REASK_AFTER_PLAYS,
            (mine.playsAtReview ?? 0) + MINI_GAME_REVIEW_REASK_AFTER_PLAYS - plays,
          ),
        ) || null
      : null,
  };
}

/**
 * 全站推荐流：按贝叶斯推荐值排序，只收 4 星以上的游戏，每条带一条最新高星短评。
 * 这是「不看好坏只看分数」之外的口碑位 —— 分数接近时，评价条数多的排前面。
 */
export function listMiniGameRecommendations(
  db: DB,
  viewerId: string,
  limit = 8,
): MiniGameRecommendations {
  const map = getMiniGameRatingMap(db);
  const items: MiniGameRecommendation[] = [];
  const entries = Object.values(map)
    .filter((summary) => summary.count > 0 && summary.average >= 4)
    .sort(
      (a, b) =>
        b.recommend - a.recommend ||
        b.count - a.count ||
        (a.gameId < b.gameId ? -1 : 1),
    )
    .slice(0, Math.max(1, Math.min(20, limit)));

  for (const summary of entries) {
    const game = findMiniGame(String(summary.gameId));
    if (!game) continue;
    const row = db
      .prepare(
        `SELECT r.*, u.name, u.avatar_color, u.avatar_url
         FROM mini_game_reviews r JOIN users u ON u.id = r.user_id
         WHERE r.game_id = ? AND r.stars >= 4 AND TRIM(r.comment) <> ''
         ORDER BY r.updated_at DESC LIMIT 1`,
      )
      .get(summary.gameId) as any;
    items.push({
      game: {
        id: game.id,
        name: game.name,
        en: game.en,
        tagline: game.tagline,
      },
      summary,
      topReview: row ? mapMiniGameReview(row, viewerId) : null,
    });
  }

  const total = db
    .prepare("SELECT COUNT(*) AS c FROM mini_game_reviews")
    .get() as any;
  return { items, totalReviews: Number(total?.c ?? 0) };
}

/**
 * 每局结束后调用：判断要不要邀请评价。
 * 命中就顺手把「已邀请」记下来（无论玩家最终有没有写），避免下局又弹。
 */
export function miniGameReviewInvite(
  db: DB,
  userId: string,
  gameIdInput: string,
): MiniGameReviewPrompt | null {
  const game = findMiniGame(String(gameIdInput ?? ""));
  if (!game) return null;
  const plays = countMiniGamePlays(db, userId, game.id);
  const streak = miniGameStreak(db, userId, game.id);
  const mine = getMyMiniGameReview(db, userId, game.id);
  const state = db
    .prepare(
      "SELECT last_prompted_at, prompt_count FROM mini_game_review_prompts WHERE user_id = ? AND game_id = ?",
    )
    .get(userId, game.id) as any;
  const reason = miniGameReviewPrompt({
    plays,
    streak,
    playsAtReview: mine?.playsAtReview ?? null,
    lastPromptedAt:
      state?.last_prompted_at === undefined || state?.last_prompted_at === null
        ? null
        : Number(state.last_prompted_at),
    promptCount: Number(state?.prompt_count ?? 0),
    now: Date.now(),
  });
  if (!reason) return null;

  db.prepare(
    `INSERT INTO mini_game_review_prompts (user_id, game_id, last_prompted_at, prompt_count)
     VALUES (?, ?, ?, 1)
     ON CONFLICT(user_id, game_id) DO UPDATE SET
       last_prompted_at = excluded.last_prompted_at,
       prompt_count = MIN(98, prompt_count + 1)`,
  ).run(userId, game.id, Date.now());

  return {
    gameId: game.id,
    reason,
    plays,
    streak,
    myReview: mine,
  };
}

/**
 * 演示用的审核员账号。只在演示种子账号存在时创建，避免真实部署被自动塞一个管理员。
 */
function seedAdminIfMissing(db: DB): void {
  const existing = db
    .prepare("SELECT id, is_admin FROM users WHERE id = 'u_admin' OR phone = '13800000004'")
    .get() as any;
  if (existing) {
    if (!existing.is_admin) {
      db.prepare("UPDATE users SET is_admin = 1 WHERE id = ?").run(existing.id);
    }
    return;
  }
  const demo = getUserById(db, "u_lin");
  if (!demo) return;
  db.prepare(
    `INSERT INTO users (id, phone, name, avatar_color, bio, is_admin, created_at)
     VALUES ('u_admin', '13800000004', '泡泡审核', '#6D28D9', '内容审核与举报处置演示账号。', 1, ?)`,
  ).run(Date.now());
}

function seedNearbyIfMissing(db: DB): void {
  // 只在演示账号存在时补附近的人，避免真实部署被塞进一堆假用户。
  const demo = getUserById(db, "u_lin");
  if (!demo) return;

  const now = Date.now();
  const minute = 60 * 1000;
  // 三个演示账号默认在望京，登录后马上能看到彼此和下面的演示用户。
  // 只补还没有坐标的账号：用户自己改过位置或关掉可见后，重启不会被覆盖。
  const demoLocations: Array<[string, number, number, string, number]> = [
    ["u_lin", 39.9964, 116.4808, "望京", now - 6 * minute],
    ["u_su", 39.9972, 116.4759, "望京", now - 12 * minute],
    ["u_chen", 39.9895, 116.4835, "望京", now - 45 * minute],
  ];
  for (const [id, lat, lng, label, updatedAt] of demoLocations) {
    db.prepare(
      `UPDATE users
       SET nearby_visible = 1, nearby_lat = ?, nearby_lng = ?,
           nearby_label = ?, nearby_updated_at = ?
       WHERE id = ? AND nearby_lat IS NULL`,
    ).run(lat, lng, label, updatedAt, id);
  }

  // 附近演示账号：北京 8 个，另外五个城市各 4 个，只在首次启动/旧库补齐时插入。
  for (const person of NEARBY_DEMO_PEOPLE) {
    const existing = db
      .prepare("SELECT id FROM users WHERE id = ? OR phone = ?")
      .get(person.id, person.phone) as any;
    if (existing) continue;
    const setAt = person.mood ? now - 2 * 60 * minute : null;
    db.prepare(
      `INSERT INTO users
       (id, phone, name, avatar_color, bio, mood, mood_set_at, mood_expires_at,
        nearby_visible, nearby_lat, nearby_lng, nearby_label,
        nearby_updated_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?)`,
    ).run(
      person.id,
      person.phone,
      person.name,
      person.color,
      person.bio,
      person.mood ?? null,
      setAt,
      setAt == null ? null : setAt + MOOD_DURATION_MS,
      person.lat,
      person.lng,
      person.label,
      now - person.minutesAgo * minute,
      now - 7 * 24 * 60 * minute,
    );
  }
}

function seedMomentsIfEmpty(db: DB): void {
  const count = db.prepare("SELECT COUNT(*) AS n FROM moments").get() as any;
  if (Number(count.n) > 0) return;
  const lin = getUserById(db, "u_lin");
  const su = getUserById(db, "u_su");
  const chen = getUserById(db, "u_chen");
  // 只给演示账号补内容；真实账号（自助注册）保持空朋友圈。
  if (!lin || !su || !chen) return;

  const now = Date.now();
  const hour = 60 * 60 * 1000;
  const day = 24 * hour;
  const posts: Array<[string, string, string, string | null, number]> = [
    [
      "moment_seed_1",
      su.id,
      "下班路上看到一家新开的小馆，暖黄色的灯，很像我们会喜欢的地方。",
      "望京 · 阜安西路",
      now - 3 * day,
    ],
    [
      "moment_seed_2",
      chen.id,
      "球场三缺一，这周末谁来？",
      "朝阳公园 · 东门",
      now - 26 * hour,
    ],
    [
      "moment_seed_3",
      lin.id,
      "山顶比想象中冷，云海值得。\n下次带你一起。",
      null,
      now - 20 * hour,
    ],
    ["moment_seed_4", su.id, "今天的晚风是玫瑰味的。", null, now - 5 * hour],
  ];
  for (const [id, authorId, content, location, createdAt] of posts) {
    db.prepare(
      `INSERT INTO moments (id, author_id, content, location, created_at)
       VALUES (?, ?, ?, ?, ?)`,
    ).run(id, authorId, content, location, createdAt);
  }

  const likes: Array<[string, string, number]> = [
    ["moment_seed_1", lin.id, now - 3 * day + hour],
    ["moment_seed_4", lin.id, now - 4 * hour],
    ["moment_seed_4", chen.id, now - 3 * hour],
  ];
  for (const [momentId, userId, createdAt] of likes) {
    db.prepare(
      `INSERT OR IGNORE INTO moment_likes (moment_id, user_id, created_at)
       VALUES (?, ?, ?)`,
    ).run(momentId, userId, createdAt);
  }

  const comments: Array<[string, string, string, string, number]> = [
    ["mcmt_seed_1", "moment_seed_1", lin.id, "下次一起去，我请客。", now - 3 * day + hour],
    ["mcmt_seed_2", "moment_seed_1", su.id, "说好了，不许反悔。", now - 3 * day + 2 * hour],
    ["mcmt_seed_3", "moment_seed_3", su.id, "记得带外套。", now - 19 * hour],
    ["mcmt_seed_4", "moment_seed_4", chen.id, "这家店我知道，路口左转就是。", now - 4 * hour],
  ];
  for (const [id, momentId, authorId, content, createdAt] of comments) {
    db.prepare(
      `INSERT INTO moment_comments (id, moment_id, author_id, content, created_at)
       VALUES (?, ?, ?, ?, ?)`,
    ).run(id, momentId, authorId, content, createdAt);
  }

  // 演示账号上次看朋友圈是 6 小时前，所以 5 小时前那条会显示“有 1 条新动态”。
  for (const user of [lin, su, chen]) {
    db.prepare(
      "INSERT OR IGNORE INTO moment_seen (user_id, seen_at) VALUES (?, ?)",
    ).run(user.id, now - 6 * hour);
  }
}

function seedAnnouncementsIfEmpty(db: DB): void {
  const count = db.prepare("SELECT COUNT(*) AS n FROM announcements").get() as any;
  if (Number(count.n) > 0) return;
  const admin = getUserById(db, "u_admin") ?? getUserById(db, "u_lin");
  if (!admin) return;

  const hour = 60 * 60 * 1000;
  const day = 24 * hour;
  const now = Date.now();
  const posts: Array<{
    id: string;
    version: string;
    title: string;
    items: string[];
    ago: number;
  }> = [
    {
      id: "ann_seed_3",
      version: "0.3.0",
      title: "提醒中心上线",
      items: [
        "侧栏铃铛会亮红点，点开就能看到这次更新了什么",
        "纪念日、生日和自定义事项都能设提醒，到点用系统通知提醒你",
        "特别关心的人：消息免打扰也照常提醒，并带专属提示音",
      ],
      ago: hour,
    },
    {
      id: "ann_seed_2",
      version: "0.2.0",
      title: "朋友圈、附近的人与心情",
      items: [
        "朋友圈支持视频、链接卡片、可见分组、三天可见和公开广场",
        "附近的人按距离找到同城的人，可以打招呼或关闭可见",
        "心情 12 小时内展示在头像下方，到期自动消失",
        "单聊和群聊都能单独开免打扰，到期自动恢复",
      ],
      ago: day,
    },
    {
      id: "ann_seed_1",
      version: "0.1.0",
      title: "桌面与锁屏提醒",
      items: [
        "切到其他软件、关闭窗口后仍然提醒新消息",
        "通知进入 macOS 通知中心，锁屏和息屏也能看到",
        "Dock 图标显示未读总数，点击通知直达会话",
      ],
      ago: 7 * day,
    },
  ];
  for (const post of posts) {
    db.prepare(
      `INSERT INTO announcements
       (id, version, title, items, audience, created_by, published_at)
       VALUES (?, ?, ?, ?, 'all', ?, ?)`,
    ).run(
      post.id,
      post.version,
      post.title,
      JSON.stringify(post.items),
      admin.id,
      now - post.ago,
    );
  }
}

/**
 * 演示用战绩：让排行榜和「最近在玩」在第一次打开时就不是空的。
 * 只写演示账号，真实用户仍然从零开始；表里已有记录时整段跳过。
 */
function seedMiniGamesIfEmpty(db: DB): void {
  const count = db
    .prepare("SELECT COUNT(*) AS n FROM mini_game_records")
    .get() as any;
  if (Number(count?.n ?? 0) > 0) return;

  const byPhone = new Map<string, { id: string; name: string }>();
  for (const phone of [
    "13800000001",
    "13800000002",
    "13800000003",
    "13900000001",
    "13900000002",
    "13900000003",
    "13900000005",
    "13900000006",
    "13900000007",
  ]) {
    const row = db
      .prepare("SELECT id, name FROM users WHERE phone = ?")
      .get(phone) as any;
    if (row) byPhone.set(phone, { id: String(row.id), name: String(row.name) });
  }
  if (byPhone.size === 0) return;

  const now = Date.now();
  const minute = 60 * 1000;
  const hour = 60 * minute;
  const day = 24 * hour;
  let seq = 0;

  db.exec("BEGIN IMMEDIATE");
  try {
    const insert = db.prepare(
      `INSERT INTO mini_game_records
         (id, user_id, game_id, variant, mode, result, score, duration_ms, detail, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const add = (
      phone: string,
      gameId: string,
      variant: string,
      mode: string,
      result: string,
      score: number,
      durationMs: number | null,
      detail: string | null,
      ago: number,
    ): void => {
      const user = byPhone.get(phone);
      if (!user) return;
      seq += 1;
      insert.run(
        `mgr_seed_${seq}`,
        user.id,
        gameId,
        variant,
        mode,
        result,
        score,
        durationMs,
        detail,
        now - ago,
      );
    };

    // 扫雷按用时排行，记录里必须带上 result=complete 和真实用时。
    const minesweeper: Array<[string, string, number, number]> = [
      ["13900000003", "easy", 28700, 2 * hour],
      ["13900000001", "easy", 33400, 6 * hour],
      ["13800000002", "easy", 36800, 12 * hour],
      ["13800000001", "easy", 41200, 2 * day],
      ["13900000002", "easy", 49100, 3 * day],
      ["13800000003", "easy", 57500, 5 * day],
      ["13900000005", "easy", 62200, 8 * day],
      ["13900000001", "normal", 86500, 1 * day],
      ["13800000001", "normal", 94100, 26 * hour],
      ["13800000002", "normal", 102300, 4 * day],
      ["13900000003", "normal", 119800, 7 * day],
      ["13900000003", "hard", 186400, 3 * day],
      ["13900000001", "hard", 205100, 9 * day],
    ];
    for (const [phone, variant, duration, ago] of minesweeper) {
      add(phone, "minesweeper", variant, "solo", "complete", 0, duration, null, ago);
    }

    const scores: Array<[string, string, string, number, number, number]> = [
      // [手机号, 游戏, 难度, 分数, 用时, 多久以前]
      ["13900000002", "2048", "classic", 15320, 14 * minute, 4 * hour],
      ["13800000002", "2048", "classic", 12032, 11 * minute, 20 * hour],
      ["13900000001", "2048", "classic", 9800, 9 * minute, 2 * day],
      ["13800000001", "2048", "classic", 8124, 7 * minute, 5 * day],
      ["13900000003", "2048", "classic", 7040, 6 * minute, 6 * day],
      ["13800000003", "2048", "classic", 6400, 8 * minute, 9 * day],
      ["13900000005", "memory", "normal", 7320, 42000, 3 * hour],
      ["13800000002", "memory", "normal", 6980, 46000, 16 * hour],
      ["13800000001", "memory", "normal", 6240, 51000, 1 * day],
      ["13900000002", "memory", "normal", 6110, 55000, 3 * day],
      ["13800000003", "memory", "normal", 5830, 61000, 7 * day],
      ["13900000006", "slide", "easy", 4010, 71000, 5 * hour],
      ["13900000001", "slide", "easy", 3720, 84000, 1 * day],
      ["13800000001", "slide", "easy", 3560, 92000, 3 * day],
      ["13800000002", "slide", "easy", 3480, 98000, 4 * day],
    ];
    for (const [phone, gameId, variant, score, duration, ago] of scores) {
      add(phone, gameId, variant, "solo", "complete", score, duration, null, ago);
    }

    // 联机棋类：按胜场排行，保留真实的胜平负组合。
    const gomoku: Array<[string, string, number, number]> = [
      ["13900000003", "win", 5, 3],
      ["13900000001", "win", 4, 4],
      ["13800000002", "win", 3, 5],
      ["13800000001", "win", 2, 2],
      ["13800000001", "loss", 2, 5],
      ["13900000002", "win", 2, 6],
      ["13800000003", "win", 1, 4],
      ["13900000005", "win", 1, 5],
    ];
    for (const [phone, kind, count, dayOffset] of gomoku) {
      for (let index = 0; index < count; index += 1) {
        add(
          phone,
          "gomoku",
          "classic",
          "online",
          kind,
          kind === "win" ? 3 : 0,
          4 * minute + index * 97_000,
          null,
          dayOffset * day + index * 3 * hour,
        );
      }
    }

    const chess: Array<[string, string, number, number]> = [
      ["13900000001", "win", 4, 2],
      ["13800000001", "win", 3, 3],
      ["13900000003", "win", 2, 5],
      ["13800000002", "win", 2, 6],
      ["13800000003", "win", 1, 8],
      ["13800000001", "loss", 2, 4],
      ["13900000003", "loss", 3, 6],
      ["13900000001", "loss", 1, 7],
    ];
    for (const [phone, kind, count, dayOffset] of chess) {
      for (let index = 0; index < count; index += 1) {
        add(
          phone,
          "chess",
          "classic",
          "online",
          kind,
          kind === "win" ? 3 : 0,
          6 * minute + index * 133_000,
          null,
          dayOffset * day + index * 5 * hour,
        );
      }
    }

    // 最近在玩：给林一补几局很近的记录，首页「继续玩」才有内容。
    add("13800000001", "gomoku", "classic", "online", "win", 3, 5 * minute, "联机对战", 2 * hour);
    add("13800000001", "minesweeper", "normal", "solo", "complete", 0, 94100, null, 26 * hour);
    add("13800000001", "chess", "classic", "online", "loss", 0, 8 * minute, "联机对战", 3 * day);

    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

/**
 * 给演示账号补几场「双方都有记录」的联机对局，让第一次打开就能看到好友等级、
 * 搭档等级和好友榜。真实联机结果由 MiniGameService 写入，不依赖这里。
 */
function seedMiniGameSocialIfMissing(db: DB): void {
  const existing = db
    .prepare(
      "SELECT COUNT(*) AS n FROM mini_game_records WHERE opponent_id IS NOT NULL",
    )
    .get() as any;
  if (Number(existing?.n ?? 0) > 0) return;

  const byPhone = new Map<string, { id: string }>();
  for (const phone of [
    "13800000001",
    "13800000002",
    "13800000003",
  ]) {
    const row = db
      .prepare("SELECT id FROM users WHERE phone = ?")
      .get(phone) as any;
    if (row) byPhone.set(phone, { id: String(row.id) });
  }
  if (byPhone.size < 2) return;

  const now = Date.now();
  const minute = 60 * 1000;
  const hour = 60 * minute;
  const day = 24 * hour;
  let seq = 0;
  const insert = db.prepare(
    `INSERT INTO mini_game_records
       (id, user_id, game_id, variant, mode, result, score, duration_ms, detail, opponent_id, created_at)
     VALUES (?, ?, ?, ?, 'online', ?, ?, ?, ?, ?, ?)`,
  );

  db.exec("BEGIN IMMEDIATE");
  try {
    const addPair = (
      phoneA: string,
      phoneB: string,
      gameId: string,
      winner: "a" | "b" | "draw",
      ago: number,
    ): void => {
      const a = byPhone.get(phoneA);
      const b = byPhone.get(phoneB);
      if (!a || !b) return;
      const resultA =
        winner === "a" ? "win" : winner === "b" ? "loss" : "draw";
      const resultB =
        winner === "b" ? "win" : winner === "a" ? "loss" : "draw";
      const scoreA = winner === "a" ? 3 : winner === "draw" ? 1 : 0;
      const scoreB = winner === "b" ? 3 : winner === "draw" ? 1 : 0;
      const duration = 3 * minute + (seq % 5) * minute;
      const createdAt = now - ago;
      seq += 1;
      insert.run(
        `mgr_pair_${seq}`,
        a.id,
        gameId,
        "classic",
        resultA,
        scoreA,
        duration,
        "联机对战",
        b.id,
        createdAt,
      );
      seq += 1;
      insert.run(
        `mgr_pair_${seq}`,
        b.id,
        gameId,
        "classic",
        resultB,
        scoreB,
        duration,
        "联机对战",
        a.id,
        createdAt,
      );
    };

    addPair("13800000001", "13800000002", "gomoku", "a", 2 * hour);
    addPair("13800000001", "13800000002", "gomoku", "b", 1 * day);
    addPair("13800000001", "13800000002", "chess", "a", 3 * day);
    addPair("13800000001", "13800000002", "tictactoe", "a", 5 * hour);
    addPair("13800000001", "13800000002", "connect4", "b", 2 * day);
    addPair("13800000003", "13800000001", "gomoku", "b", 6 * hour);
    addPair("13800000002", "13800000003", "reversi", "a", 4 * day);
    addPair("13800000001", "13800000002", "jungle", "a", 8 * hour);
    addPair("13800000002", "13800000001", "pong", "b", 9 * hour);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

function seedIfEmpty(db: DB): void {
  const count = db.prepare("SELECT COUNT(*) AS n FROM users").get() as any;
  if (Number(count.n) > 0) return;

  const now = Date.now();
  const hour = 60 * 60 * 1000;
  const day = 24 * hour;
  const users = [
    ["u_lin", "13800000001", "林一", "#FF2D55", "今天也想你。"],
    ["u_su", "13800000002", "苏晚", "#5E5CE6", "在听歌，也在等你。"],
    ["u_chen", "13800000003", "陈默", "#30B0C7", "周末球场见。"],
  ];
  for (const [id, phone, name, color, bio] of users) {
    db.prepare(
      "INSERT INTO users (id, phone, name, avatar_color, bio, created_at) VALUES (?, ?, ?, ?, ?, ?)",
    ).run(id, phone, name, color, bio, now - 30 * day);
  }

  const coupleConv = "c_lin_su";
  const friendConv = "c_chen_lin";
  const groupConv = "c_weekend";
  db.prepare(
    "INSERT INTO conversations (id, direct_key, created_at) VALUES (?, ?, ?)",
  ).run(coupleConv, directKey("u_lin", "u_su"), now - 200 * day);
  db.prepare(
    "INSERT INTO conversations (id, direct_key, created_at) VALUES (?, ?, ?)",
  ).run(friendConv, directKey("u_chen", "u_lin"), now - 5 * day);
  db.prepare(
    `INSERT INTO conversations
     (id, direct_key, kind, name, avatar_color, owner_id, invite_code, created_at)
     VALUES (?, ?, 'group', ?, ?, ?, ?, ?)`,
  ).run(groupConv, `group:${groupConv}`, "周末小分队", "#B45309", "u_lin", "CLASS1", now - 10 * day);

  const members: Array<[string, string, number]> = [
    [coupleConv, "u_lin", 4],
    [coupleConv, "u_su", 2],
    [friendConv, "u_lin", 2],
    [friendConv, "u_chen", 2],
  ];
  for (const [conversationId, userId, lastRead] of members) {
    db.prepare(
      `INSERT INTO conversation_members
       (conversation_id, user_id, last_read_seq, role, joined_at)
       VALUES (?, ?, ?, 'member', ?)`,
    ).run(conversationId, userId, lastRead, now - 200 * day);
  }
  const groupMembers: Array<[string, number, string]> = [
    ["u_lin", 3, "owner"],
    ["u_su", 2, "member"],
    ["u_chen", 1, "member"],
  ];
  for (const [userId, lastRead, role] of groupMembers) {
    db.prepare(
      `INSERT INTO conversation_members
       (conversation_id, user_id, last_read_seq, role, joined_at)
       VALUES (?, ?, ?, ?, ?)`,
    ).run(groupConv, userId, lastRead, role, now - 10 * day);
  }

  const messages: Array<[string, number, string, string, number]> = [
    [coupleConv, 1, "u_lin", "晚晚，今天下班一起吃饭吗？", now - 3 * hour],
    [coupleConv, 2, "u_su", "好呀，我想吃那家小馆。", now - 3 * hour + 60_000],
    [coupleConv, 3, "u_lin", "那我订位，七点见。", now - 2 * hour],
    [coupleConv, 4, "u_su", "好，等你。", now - 2 * hour + 40_000],
    [friendConv, 1, "u_chen", "周末打球？", now - day],
    [friendConv, 2, "u_lin", "可以，老地方。", now - day + 5 * 60_000],
    [groupConv, 1, "u_chen", "周末去爬山吗？", now - 2 * day],
    [groupConv, 2, "u_su", "可以呀，天气不错。", now - 2 * day + 5 * 60_000],
    [groupConv, 3, "u_lin", "周六早上九点，老地方集合。", now - day],
  ];
  for (const [conversationId, seq, senderId, content, createdAt] of messages) {
    db.prepare(
      `INSERT INTO messages
       (id, conversation_id, seq, sender_id, type, content, client_msg_id, created_at)
       VALUES (?, ?, ?, ?, 'text', ?, ?, ?)`,
    ).run(
      `seed_${conversationId}_${seq}`,
      conversationId,
      seq,
      senderId,
      content,
      `seed_${conversationId}_${seq}`,
      createdAt,
    );
  }

  const boundAt = Date.parse("2025-05-20T20:00:00+08:00");
  db.prepare(
    `INSERT INTO couple_bindings
     (id, user_low, user_high, status, initiated_by, created_at, bound_at)
     VALUES ('b_lin_su', 'u_lin', 'u_su', 'active', 'u_lin', ?, ?)`,
  ).run(boundAt, boundAt);
  db.prepare(
    `INSERT INTO couple_settings
     (binding_id, read_receipts, theme, anniversary, updated_at)
     VALUES ('b_lin_su', 1, 'rose', '2025-05-20', ?)`,
  ).run(now);
}

/* -------------------------------------------------------------------------- */
/* 金币（泡泡币）账本                                                          */
/* -------------------------------------------------------------------------- */

/**
 * 金币系统所有写入都走这里：
 * - 账户懒创建 + 新手礼（同一事务，ref='gift' 保证只发一次）；
 * - 每笔赚币按 shared/coins.ts 的 COIN_EARN_RULES 每日封顶，ref 唯一去重；
 * - 余额 / 流水 / 每日汇总 / 解锁记录在同一个 BEGIN IMMEDIATE 事务里更新，
 *   余额永不为负，多端并发也不会重复加/扣。
 */

/** 新手礼只发一次的唯一引用键。 */
const COIN_GIFT_REF = "gift";
/** 「及时回复好友」的判定窗口：对方最后一条消息 5 分钟内回复才算。 */
const COIN_QUICK_REPLY_WINDOW_MS = 5 * 60 * 1000;

type CoinAccount = {
  userId: string;
  balance: number;
  lifetimeEarned: number;
  lifetimeSpent: number;
  coinName: string;
  avatarName: string;
  lastCheckinDay: string | null;
  checkinStreak: number;
  lastHeartbeatAt: number | null;
  lastOnlineAwardAt: number | null;
  createdAt: number;
  updatedAt: number;
};

/** awardCoins 的结果；原因不在规则表里时返回 null。 */
export type CoinAwardResult = {
  awarded: boolean;
  /** 本次实际到账的币数（封顶 / 去重时可能小于规则值或 0）。 */
  amount: number;
  balance: number;
  reason: string;
  rule: CoinEarnRule;
};

export type CoinSpendOptions = {
  /** 要花的币数（正整数）。 */
  amount: number;
  /** 明细里的原因（目前只有 game_unlock）。 */
  reason: string;
  detail?: string;
  /** 唯一引用；重复提交同一 ref 不会再扣一次。 */
  ref?: string;
  now?: number;
};

export type CoinSpendResult = {
  spent: boolean;
  balance: number;
  /** ref 已存在（同一次消费重复提交），本次没有再次扣币。 */
  duplicate: boolean;
};

function mapCoinAccount(row: any): CoinAccount {
  return {
    userId: String(row.user_id),
    balance: Number(row.balance ?? 0),
    lifetimeEarned: Number(row.lifetime_earned ?? 0),
    lifetimeSpent: Number(row.lifetime_spent ?? 0),
    coinName: String(row.coin_name ?? ""),
    avatarName: String(row.avatar_name ?? ""),
    lastCheckinDay: row.last_checkin_day == null ? null : String(row.last_checkin_day),
    checkinStreak: Number(row.checkin_streak ?? 0),
    lastHeartbeatAt:
      row.last_heartbeat_at == null ? null : Number(row.last_heartbeat_at),
    lastOnlineAwardAt:
      row.last_online_award_at == null ? null : Number(row.last_online_award_at),
    createdAt: Number(row.created_at ?? 0),
    updatedAt: Number(row.updated_at ?? 0),
  };
}

function readCoinAccountRow(db: DB, userId: string): CoinAccount | null {
  const row = db
    .prepare("SELECT * FROM coin_accounts WHERE user_id = ?")
    .get(userId) as any;
  return row ? mapCoinAccount(row) : null;
}

function readCoinDaily(
  db: DB,
  userId: string,
  day: string,
  reason: string,
): { earned: number; count: number } {
  const row = db
    .prepare(
      "SELECT earned, count FROM coin_daily WHERE user_id = ? AND day = ? AND reason = ?",
    )
    .get(userId, day, reason) as any;
  return { earned: Number(row?.earned ?? 0), count: Number(row?.count ?? 0) };
}

/** 每日汇总 +1：earned 累加金额，count 累加触发次数。 */
function upsertCoinDailyInTx(
  db: DB,
  userId: string,
  day: string,
  reason: string,
  amount: number,
): void {
  db.prepare(
    `INSERT INTO coin_daily (user_id, day, reason, earned, count)
     VALUES (?, ?, ?, ?, 1)
     ON CONFLICT(user_id, day, reason) DO UPDATE SET
       earned = coin_daily.earned + excluded.earned,
       count = coin_daily.count + excluded.count`,
  ).run(userId, day, reason, amount);
}

/**
 * 懒创建金币账户。首次创建时在同一个事务里发新手礼：
 * balance/lifetime_earned 直接带上 50，并写一条 ref='gift' 明细。
 * 必须在已开启的事务里调用；返回最新账户行。
 */
function ensureCoinAccountInTx(db: DB, userId: string, now: number): CoinAccount {
  const created = db
    .prepare(
      `INSERT OR IGNORE INTO coin_accounts
       (user_id, balance, lifetime_earned, lifetime_spent, coin_name, avatar_name,
        last_checkin_day, checkin_streak, last_heartbeat_at, last_online_award_at,
        created_at, updated_at)
       VALUES (?, ?, ?, 0, '', '', NULL, 0, NULL, NULL, ?, ?)`,
    )
    .run(userId, COIN_NEW_USER_GIFT, COIN_NEW_USER_GIFT, now, now);
  if (Number(created.changes) > 0) {
    db.prepare(
      `INSERT INTO coin_transactions
       (id, user_id, amount, balance_after, reason, detail, ref, created_at)
       VALUES (?, ?, ?, ?, 'new_user_gift', ?, ?, ?)`,
    ).run(
      `ctx_${randomUUID()}`,
      userId,
      COIN_NEW_USER_GIFT,
      COIN_NEW_USER_GIFT,
      "第一次见面礼",
      COIN_GIFT_REF,
      now,
    );
    upsertCoinDailyInTx(db, userId, coinDayKey(now), "new_user_gift", COIN_NEW_USER_GIFT);
  }
  const account = readCoinAccountRow(db, userId);
  if (!account) {
    // 理论上只有磁盘故障才会走到这里；抛错让整个事务回滚。
    throw new Error("金币账户创建失败");
  }
  return account;
}

/**
 * 发币并写账（事务内）：按规则每日封顶 + ref 去重 + 余额上限，返回实际到账金额。
 * 新手礼这种 onceEver 规则会自动用 ref='gift' 去重，跨天也不会重复发。
 */
function awardCoinsInTx(
  db: DB,
  userId: string,
  rule: CoinEarnRule,
  options: { amount?: number; detail?: string; ref?: string },
  now: number,
): CoinAwardResult {
  const account = ensureCoinAccountInTx(db, userId, now);
  const ref = options.ref ?? (rule.onceEver ? COIN_GIFT_REF : undefined);
  if (ref) {
    const existing = db
      .prepare("SELECT 1 FROM coin_transactions WHERE user_id = ? AND ref = ?")
      .get(userId, ref);
    if (existing) {
      return { awarded: false, amount: 0, balance: account.balance, reason: rule.id, rule };
    }
  }
  const day = coinDayKey(now);
  const daily = readCoinDaily(db, userId, day, rule.id);
  const requestedRaw = options.amount === undefined ? rule.amount : Number(options.amount);
  const requested = Number.isFinite(requestedRaw)
    ? Math.max(0, Math.floor(requestedRaw))
    : 0;
  let amount = 0;
  // 每天一次的任务（如换主题 / 签到类）当天已经用过就不再发。
  if (requested > 0 && !(rule.oncePerDay && daily.count > 0)) {
    const remainingToday = Math.max(0, rule.dailyCap - daily.earned);
    const remainingBalance = Math.max(0, COIN_MAX_BALANCE - account.balance);
    amount = Math.min(requested, remainingToday, remainingBalance);
  }
  if (amount <= 0) {
    return { awarded: false, amount: 0, balance: account.balance, reason: rule.id, rule };
  }
  const balance = account.balance + amount;
  db.prepare(
    `UPDATE coin_accounts
       SET balance = ?, lifetime_earned = lifetime_earned + ?, updated_at = ?
     WHERE user_id = ?`,
  ).run(balance, amount, now, userId);
  db.prepare(
    `INSERT INTO coin_transactions
     (id, user_id, amount, balance_after, reason, detail, ref, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    `ctx_${randomUUID()}`,
    userId,
    amount,
    balance,
    rule.id,
    options.detail ?? null,
    ref ?? null,
    now,
  );
  upsertCoinDailyInTx(db, userId, day, rule.id, amount);
  return { awarded: true, amount, balance, reason: rule.id, rule };
}

/** 懒创建金币账户（带新手礼）。 */
export function getOrCreateCoinAccount(
  db: DB,
  userId: string,
  now = Date.now(),
): CoinAccount {
  db.exec("BEGIN IMMEDIATE");
  try {
    const account = ensureCoinAccountInTx(db, userId, now);
    db.exec("COMMIT");
    return account;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

/**
 * 按规则发币：每日上限 + 唯一引用去重 + 原子事务。
 * 返回是否发放、实际到账金额、最新余额与命中的规则；未知原因返回 null。
 */
export function awardCoins(
  db: DB,
  userId: string,
  reason: string,
  options: { amount?: number; detail?: string; ref?: string; now?: number } = {},
): CoinAwardResult | null {
  const rule = coinRule(reason);
  if (!rule) return null;
  const now = Number.isFinite(options.now) ? Number(options.now) : Date.now();
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = awardCoinsInTx(db, userId, rule, options, now);
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

/** 花币（事务内）：先校验 ref 去重与余额，余额不足抛 402，余额永不为负。 */
function spendCoinsInTx(
  db: DB,
  userId: string,
  options: CoinSpendOptions,
  now: number,
): CoinSpendResult {
  const account = ensureCoinAccountInTx(db, userId, now);
  const raw = Number(options.amount);
  const amount = Number.isFinite(raw) ? Math.floor(raw) : 0;
  if (amount <= 0) throw new AppError(400, "消费金额不正确");
  if (options.ref) {
    const existing = db
      .prepare("SELECT 1 FROM coin_transactions WHERE user_id = ? AND ref = ?")
      .get(userId, options.ref);
    if (existing) {
      return { spent: false, balance: account.balance, duplicate: true };
    }
  }
  const short = amount - account.balance;
  if (short > 0) throw new AppError(402, `还差 ${short} 币，去赚一点再来`);
  const balance = account.balance - amount;
  db.prepare(
    `UPDATE coin_accounts
       SET balance = ?, lifetime_spent = lifetime_spent + ?, updated_at = ?
     WHERE user_id = ?`,
  ).run(balance, amount, now, userId);
  db.prepare(
    `INSERT INTO coin_transactions
     (id, user_id, amount, balance_after, reason, detail, ref, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    `ctx_${randomUUID()}`,
    userId,
    -amount,
    balance,
    options.reason,
    options.detail ?? null,
    options.ref ?? null,
    now,
  );
  return { spent: true, balance, duplicate: false };
}

/** 花币：余额不足 402；同一个 ref 重复提交只扣一次。 */
export function spendCoins(
  db: DB,
  userId: string,
  options: CoinSpendOptions,
): CoinSpendResult {
  const now = Number.isFinite(options.now) ? Number(options.now) : Date.now();
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = spendCoinsInTx(db, userId, options, now);
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

/* -------------------------------------------------------------------------- */
/* 审核员送币（系统发放，不扣送币人自己的余额）                                  */
/* -------------------------------------------------------------------------- */

/** coin_gifts 审计行（不直接返回给客户端，接口层转成 CoinGiftRecord）。 */
type CoinGiftAuditRow = {
  id: string;
  from_user_id: string;
  from_name: string | null;
  to_user_id: string;
  to_name: string | null;
  amount: number;
  note: string | null;
  created_at: number;
};

function mapCoinGiftRow(row: CoinGiftAuditRow): CoinGiftRecord {
  return {
    id: String(row.id),
    fromUserId: String(row.from_user_id),
    fromName: String(row.from_name ?? ""),
    toUserId: String(row.to_user_id),
    toName: String(row.to_name ?? ""),
    amount: Number(row.amount ?? 0),
    note: String(row.note ?? ""),
    createdAt: Number(row.created_at ?? 0),
  };
}

/**
 * 审核员送币：**系统发放**，审核员自己的余额不变（这是审核权限，不是转账）。
 *
 * 事务内完成：校验收币人 →（必要时懒创建收币账户，和打开金币中心一样带新手礼）→
 * 余额上限校验 → 收币人加币 + 写一条 `admin_gift` 明细 → 写 `coin_gifts` 审计记录。
 * **不写 coin_daily**：送币不是任务收入，不占每日上限，也不出现在「今日任务」里。
 */
export function giftCoins(
  db: DB,
  fromUserId: string,
  toUserId: string,
  amount: number,
  note: string,
  now = Date.now(),
): CoinGiftResult {
  const cleanAmount = Number(amount);
  if (
    !Number.isInteger(cleanAmount) ||
    cleanAmount < COIN_GIFT_MIN ||
    cleanAmount > COIN_GIFT_MAX
  ) {
    throw new AppError(
      400,
      `一次送币数量需在 ${COIN_GIFT_MIN}–${COIN_GIFT_MAX} 币之间`,
    );
  }
  const cleanNote = normalizeCoinGiftNote(note);
  db.exec("BEGIN IMMEDIATE");
  try {
    const sender = db
      .prepare("SELECT id, name FROM users WHERE id = ? AND is_ai = 0")
      .get(fromUserId) as any;
    if (!sender) throw new AppError(401, "用户不存在");
    // 系统 AI 账号不是真人，不能收币（也避免给演示助手刷余额）。
    const target = db
      .prepare("SELECT id, name FROM users WHERE id = ? AND is_ai = 0")
      .get(toUserId) as any;
    if (!target) throw new AppError(404, "用户不存在");

    const account = ensureCoinAccountInTx(db, toUserId, now);
    const remaining = COIN_MAX_BALANCE - account.balance;
    if (cleanAmount > remaining) {
      throw new AppError(400, "对方金币余额已达上限，无法继续赠送");
    }
    const balance = account.balance + cleanAmount;
    const fromName = String(sender.name ?? "");
    const toName = String(target.name ?? "");
    // 明细里写清楚是谁送的、备注是什么；对方金币中心据此显示「审核员赠送」。
    const detail = cleanNote
      ? `来自审核员「${fromName}」：${cleanNote}`
      : `来自审核员「${fromName}」`;
    const giftId = `cg_${randomUUID()}`;
    db.prepare(
      `UPDATE coin_accounts
         SET balance = ?, lifetime_earned = lifetime_earned + ?, updated_at = ?
       WHERE user_id = ?`,
    ).run(balance, cleanAmount, now, toUserId);
    db.prepare(
      `INSERT INTO coin_transactions
       (id, user_id, amount, balance_after, reason, detail, ref, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      `ctx_${randomUUID()}`,
      toUserId,
      cleanAmount,
      balance,
      COIN_ADMIN_GIFT_REASON,
      detail,
      `admin_gift:${giftId}`,
      now,
    );
    db.prepare(
      `INSERT INTO coin_gifts
       (id, from_user_id, to_user_id, amount, note, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(giftId, fromUserId, toUserId, cleanAmount, cleanNote, now);
    db.exec("COMMIT");
    return {
      gift: {
        id: giftId,
        fromUserId,
        fromName,
        toUserId,
        toName,
        amount: cleanAmount,
        note: cleanNote,
        createdAt: now,
      },
      balance,
      coinName: coinNameOrDefault(account.coinName),
    };
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

/**
 * 审核中心「最近送出」：按时间倒序（同一毫秒按 id 倒序），before 是上一页游标。
 * 只给审核员用，含送币人 / 收币人昵称。
 */
export function listAdminCoinGifts(
  db: DB,
  options: { limit?: number; before?: number } = {},
): CoinGiftHistory {
  const rawLimit = Number(options.limit ?? COIN_GIFT_PAGE_SIZE);
  const limit = Number.isFinite(rawLimit)
    ? Math.max(1, Math.min(50, Math.floor(rawLimit)))
    : COIN_GIFT_PAGE_SIZE;
  const beforeRaw = Number(options.before);
  const before =
    Number.isFinite(beforeRaw) && beforeRaw > 0 ? Math.floor(beforeRaw) : null;
  const select = `SELECT g.id, g.from_user_id, f.name AS from_name,
                         g.to_user_id, t.name AS to_name,
                         g.amount, g.note, g.created_at
                    FROM coin_gifts g
                    LEFT JOIN users f ON f.id = g.from_user_id
                    LEFT JOIN users t ON t.id = g.to_user_id`;
  const rows = (
    before === null
      ? db
          .prepare(
            `${select} ORDER BY g.created_at DESC, g.id DESC LIMIT ?`,
          )
          .all(limit)
      : db
          .prepare(
            `${select} WHERE g.created_at < ?
             ORDER BY g.created_at DESC, g.id DESC LIMIT ?`,
          )
          .all(before, limit)
  ) as unknown as CoinGiftAuditRow[];
  const gifts = rows.map(mapCoinGiftRow);
  const nextBefore =
    gifts.length === limit ? gifts[gifts.length - 1].createdAt : undefined;
  return {
    gifts,
    ...(nextBefore === undefined ? {} : { before: nextBefore }),
  };
}

/**
 * 送币面板里展示「对方当前余额」。
 *
 * 故意**不创建**金币账户：只是看一眼余额就触发新手礼 50 会打乱金币中心语义；
 * 没开通过账户时按 0 余额 / 默认币名返回。用户不存在（或 AI 账号）返回 null。
 */
export function getAdminUserCoinBalance(
  db: DB,
  userId: string,
): AdminUserCoinInfo | null {
  const row = db
    .prepare("SELECT id FROM users WHERE id = ? AND is_ai = 0")
    .get(String(userId ?? "")) as any;
  if (!row) return null;
  const account = readCoinAccountRow(db, String(row.id));
  return {
    userId: String(row.id),
    balance: account?.balance ?? 0,
    coinName: coinNameOrDefault(account?.coinName ?? ""),
  };
}

/** 花钱解锁付费小程序：服务端校验价格 / 重复 / 余额，与解锁记录同一事务。 */
export function unlockMiniGame(
  db: DB,
  userId: string,
  gameId: string,
  now = Date.now(),
): Omit<CoinUnlockResult, "summary"> {
  const game = coinPremiumGame(String(gameId ?? ""));
  if (!game) {
    // 目录里真实存在但不是付费游戏 → 400「不需要购买」；完全不存在 → 404。
    if (findMiniGame(String(gameId ?? ""))) {
      throw new AppError(400, "这是免费游戏，不需要解锁，直接开玩吧");
    }
    throw new AppError(404, "这个小程序不存在");
  }
  const name = findMiniGame(game.gameId)?.name ?? "这个小程序";
  db.exec("BEGIN IMMEDIATE");
  try {
    const account = ensureCoinAccountInTx(db, userId, now);
    const owned = db
      .prepare("SELECT 1 FROM game_unlocks WHERE user_id = ? AND game_id = ?")
      .get(userId, game.gameId);
    if (owned) {
      throw new AppError(409, `《${name}》已经解锁过了，直接开玩吧`);
    }
    const short = game.price - account.balance;
    if (short > 0) {
      throw new AppError(402, `《${name}》还差 ${short} 币，去赚一点再来`);
    }
    const balance = account.balance - game.price;
    db.prepare(
      `UPDATE coin_accounts
         SET balance = ?, lifetime_spent = lifetime_spent + ?, updated_at = ?
       WHERE user_id = ?`,
    ).run(balance, game.price, now, userId);
    db.prepare(
      `INSERT INTO coin_transactions
       (id, user_id, amount, balance_after, reason, detail, ref, created_at)
       VALUES (?, ?, ?, ?, 'game_unlock', ?, ?, ?)`,
    ).run(
      `ctx_${randomUUID()}`,
      userId,
      -game.price,
      balance,
      `解锁《${name}》`,
      `game_unlock:${game.gameId}`,
      now,
    );
    db.prepare(
      `INSERT OR IGNORE INTO game_unlocks (user_id, game_id, price, created_at)
       VALUES (?, ?, ?, ?)`,
    ).run(userId, game.gameId, game.price, now);
    db.exec("COMMIT");
    return { gameId: game.gameId, price: game.price, owned: true, balance };
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

export function isMiniGameUnlocked(
  db: DB,
  userId: string,
  gameId: string,
): boolean {
  const row = db
    .prepare("SELECT 1 FROM game_unlocks WHERE user_id = ? AND game_id = ?")
    .get(userId, String(gameId ?? ""));
  return Boolean(row);
}

export function listUnlockedGameIds(db: DB, userId: string): string[] {
  const rows = db
    .prepare("SELECT game_id FROM game_unlocks WHERE user_id = ?")
    .all(userId) as any[];
  return rows.map((row) => String(row.game_id));
}

/* -------------------------------------------------------------------------- */
/* 泡泡衣橱（AI_PET_SPEC.md §二十一）                                           */
/* -------------------------------------------------------------------------- */

/** 衣橱完整状态：目录 + 拥有 + 当前穿戴 + 我的设计。 */
export type PetCosmeticsState = PetCosmeticsSnapshot & {
  /**
   * 免费目录商品是否全部拥有。
   * 契约里免费装扮不写解锁记录、始终算已拥有，所以正常恒为 true；
   * 客户端可据此确认「入门装扮已可用」，也为将来免费商品改成需领取留扩展位。
   */
  allFreeOwned: boolean;
};

/** 解锁一件付费装扮的结果（state 是扣款后的最新衣橱状态）。 */
export type PetCosmeticUnlockResult = {
  itemId: string;
  price: number;
  balance: number;
  /** 解锁后的完整拥有列表（免费 ∪ 已解锁），客户端直接替换本地 owned。 */
  owned: string[];
  state: PetCosmeticsState;
};

function readPetUnlockedIds(db: DB, userId: string): Set<string> {
  const rows = db
    .prepare("SELECT item_id FROM pet_cosmetic_unlocks WHERE user_id = ?")
    .all(userId) as any[];
  return new Set(rows.map((row) => String(row.item_id)));
}

function parsePetJsonColumn(raw: unknown): unknown {
  if (typeof raw !== "string" || !raw.trim()) return null;
  try {
    return JSON.parse(raw);
  } catch {
    // 坏 JSON 一律当没保存过：Look 回退默认、设计回退空列表。
    return null;
  }
}

/** 免费 ∪ 已解锁；按目录顺序返回，客户端可直接渲染。 */
function readPetOwnedIds(db: DB, userId: string): string[] {
  const unlocked = readPetUnlockedIds(db, userId);
  return PET_COSMETIC_CATALOG.filter(
    (item) => isFreePetCosmetic(item) || unlocked.has(item.id),
  ).map((item) => item.id);
}

/** 六个槽位都必须还是目录里的合法商品，且免费或已拥有。 */
function petLookIsOwned(look: PetLook, owned: Set<string>): boolean {
  return PET_COSMETIC_SLOTS.every((slot) => {
    const item = findPetCosmeticItem(look[slot]);
    return Boolean(
      item &&
        item.slot === slot &&
        (isFreePetCosmetic(item) || owned.has(item.id)),
    );
  });
}

function assertPetLookOwned(look: PetLook, owned: Set<string>): void {
  for (const slot of PET_COSMETIC_SLOTS) {
    const item = findPetCosmeticItem(look[slot]);
    if (!item || item.slot !== slot) {
      // normalizePetLook 之后理论上不会发生；防御目录/数据不一致。
      throw new AppError(400, "装扮数据不合法，请刷新后重试");
    }
    if (!isFreePetCosmetic(item) && !owned.has(item.id)) {
      throw new AppError(403, `「${item.name}」还没解锁，先去商城解锁`);
    }
  }
}

/**
 * 读取衣橱状态。
 * - owned = 免费目录 ∪ 解锁记录；
 * - look = 已保存且合法（结构 + 所有权）否则默认；
 * - customDesigns = normalizeCustomDesigns（坏项丢弃、最多 8 套、名称 1–20 字）。
 */
export function getPetCosmeticsState(
  db: DB,
  userId: string,
): PetCosmeticsState {
  const owned = readPetOwnedIds(db, userId);
  const ownedSet = new Set(owned);
  const row = db
    .prepare("SELECT look_json, custom_json FROM pet_look WHERE user_id = ?")
    .get(userId) as any;
  const storedLook = normalizePetLook(parsePetJsonColumn(row?.look_json));
  // 老数据 / 手工改库可能留下「已保存但没拥有」的穿搭：整身回退默认，
  // 避免出现绕过商城直接穿付费装扮。
  const look = petLookIsOwned(storedLook, ownedSet)
    ? storedLook
    : normalizePetLook(null);
  const customDesigns = normalizeCustomDesigns(
    parsePetJsonColumn(row?.custom_json),
  );
  const catalog: PetCosmeticItem[] = PET_COSMETIC_CATALOG.map((item) => ({
    ...item,
  }));
  const allFreeOwned = PET_COSMETIC_CATALOG.filter(isFreePetCosmetic).every(
    (item) => ownedSet.has(item.id),
  );
  return { catalog, owned, look, customDesigns, allFreeOwned };
}

/**
 * 用泡泡币解锁一件装扮（一次买断、永久拥有）。
 * 价格只认服务端目录；扣币、写流水、写解锁记录在同一个事务里。
 * 错误：404 不存在 / 400 免费 / 409 已拥有 / 402 余额不足。
 */
export function unlockPetCosmetic(
  db: DB,
  userId: string,
  itemId: string,
  now = Date.now(),
): PetCosmeticUnlockResult {
  const item = findPetCosmeticItem(String(itemId ?? ""));
  if (!item) throw new AppError(404, "这个装扮不存在");
  if (isFreePetCosmetic(item)) {
    throw new AppError(400, "这是免费装扮，直接穿上就好");
  }
  db.exec("BEGIN IMMEDIATE");
  try {
    const account = ensureCoinAccountInTx(db, userId, now);
    const owned = db
      .prepare(
        "SELECT 1 FROM pet_cosmetic_unlocks WHERE user_id = ? AND item_id = ?",
      )
      .get(userId, item.id);
    if (owned) {
      throw new AppError(409, `「${item.name}」已经拥有了，直接穿上吧`);
    }
    const short = item.price - account.balance;
    if (short > 0) {
      throw new AppError(402, `「${item.name}」还差 ${short} 币，去赚一点再来`);
    }
    const balance = account.balance - item.price;
    db.prepare(
      `UPDATE coin_accounts
         SET balance = ?, lifetime_spent = lifetime_spent + ?, updated_at = ?
       WHERE user_id = ?`,
    ).run(balance, item.price, now, userId);
    db.prepare(
      `INSERT INTO coin_transactions
       (id, user_id, amount, balance_after, reason, detail, ref, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      `ctx_${randomUUID()}`,
      userId,
      -item.price,
      balance,
      COIN_PET_COSMETIC_REASON,
      `泡泡衣橱 · ${item.name}`,
      `pet_cosmetic:${item.id}`,
      now,
    );
    db.prepare(
      `INSERT INTO pet_cosmetic_unlocks (user_id, item_id, price, created_at)
       VALUES (?, ?, ?, ?)`,
    ).run(userId, item.id, item.price, now);
    const state = getPetCosmeticsState(db, userId);
    db.exec("COMMIT");
    return {
      itemId: item.id,
      price: item.price,
      balance,
      owned: state.owned,
      state,
    };
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

/**
 * 保存当前穿戴与「我的设计」。
 * 先 normalize（坏项 / 非法颜色 / 超长名称都会被清洗），再逐槽位校验所有权：
 * 免费或已拥有才能穿；自定义设计里的 look 同样校验。未拥有返回 403。
 */
export function savePetLook(
  db: DB,
  userId: string,
  lookInput: unknown,
  customDesignsInput: unknown,
  now = Date.now(),
): PetCosmeticsState {
  const look = normalizePetLook(lookInput);
  const customDesigns = normalizeCustomDesigns(customDesignsInput);
  const owned = new Set(readPetOwnedIds(db, userId));
  assertPetLookOwned(look, owned);
  for (const design of customDesigns) {
    assertPetLookOwned(design.look, owned);
  }
  db.prepare(
    `INSERT INTO pet_look (user_id, look_json, custom_json, updated_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET
       look_json = excluded.look_json,
       custom_json = excluded.custom_json,
       updated_at = excluded.updated_at`,
  ).run(
    userId,
    JSON.stringify(look),
    JSON.stringify(customDesigns),
    now,
  );
  return getPetCosmeticsState(db, userId);
}

/** 北京时间「今天」的滚动状态；连续签到中断时 streak 归零（不显示旧连签）。 */
function coinCheckinState(
  account: CoinAccount,
  now: number,
): CoinSummary["checkin"] {
  const day = coinDayKey(now);
  const previousDay = previousCoinDay(day);
  const checkedInToday = account.lastCheckinDay === day;
  const streakAlive = checkedInToday || account.lastCheckinDay === previousDay;
  const streakDays = streakAlive ? account.checkinStreak : 0;
  const todayReward = checkedInToday
    ? coinCheckinReward(account.checkinStreak)
    : coinCheckinReward(streakDays + 1);
  // 「明天再来 +X」：按今天签到之后连续天数再多一天的奖励算。
  const nextReward = checkedInToday
    ? coinCheckinReward(account.checkinStreak + 1)
    : coinCheckinReward(streakDays + 2);
  return { checkedInToday, streakDays, todayReward, nextReward };
}

/** 管理员调过的节日参数；没调的节日不在结果里。 */
export function getFestivalTunings(db: DB): Record<string, FestivalTuning> {
  const rows = db
    .prepare(
      "SELECT festival_id, reward, days, task_goal, task_bonus FROM festival_settings",
    )
    .all() as any[];
  const map: Record<string, FestivalTuning> = {};
  for (const row of rows) {
    map[String(row.festival_id)] = {
      reward: Number(row.reward),
      days: Number(row.days),
      taskGoal: Number(row.task_goal),
      taskBonus: Number(row.task_bonus),
    };
  }
  return map;
}

/** 保存或恢复默认（tuning = null 时删掉覆盖，回到 shared/festivals.ts 的值）。 */
export function setFestivalTuning(
  db: DB,
  festivalId: string,
  tuning: FestivalTuning | null,
  updatedBy: string,
): void {
  if (!tuning) {
    db.prepare("DELETE FROM festival_settings WHERE festival_id = ?").run(festivalId);
    return;
  }
  db.prepare(
    `INSERT INTO festival_settings
       (festival_id, reward, days, task_goal, task_bonus, updated_at, updated_by)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(festival_id) DO UPDATE SET
       reward = excluded.reward,
       days = excluded.days,
       task_goal = excluded.task_goal,
       task_bonus = excluded.task_bonus,
       updated_at = excluded.updated_at,
       updated_by = excluded.updated_by`,
  ).run(
    festivalId,
    tuning.reward,
    tuning.days,
    tuning.taskGoal,
    tuning.taskBonus,
    Date.now(),
    updatedBy,
  );
}

/**
 * 当前进行中的节日：带上管理员调的参数，并支持 PAOPAO_FESTIVAL 预览开关。
 * 领取和展示都走这里，避免「看到的天数 / 金额」和「能领到的」对不上。
 */
export function currentFestival(db: DB, now = Date.now()): ActiveFestival | null {
  const forced = process.env.PAOPAO_FESTIVAL?.trim() || null;
  return activeFestival(now, forced, getFestivalTunings(db));
}

/**
 * 金币中心里的节日状态：今天有没有节日、福利领没领、任务做到哪。
 *
 * 领取状态不另存表：金币明细里 ref = `festival:<节日>:<北京时间日期>` 的那笔
 * 就是「今天领过」，和 awardCoins 的去重是同一套，永远不会对不上。
 */
function coinFestivalState(
  db: DB,
  userId: string,
  now: number,
): CoinSummary["festival"] {
  const active: ActiveFestival | null = currentFestival(db, now);
  if (!active) return null;
  const hasAward = (ref: string) =>
    Boolean(
      db
        .prepare("SELECT 1 FROM coin_transactions WHERE user_id = ? AND ref = ?")
        .get(userId, ref),
    );
  const dayStart = beijingDayStart(active.dayKey);
  const row = db
    .prepare(
      `SELECT COUNT(*) AS n FROM messages
       WHERE sender_id = ? AND created_at >= ? AND type NOT IN ('system', 'call')`,
    )
    .get(userId, dayStart) as any;
  const progress = Math.min(
    Math.max(Number(row?.n ?? 0), 0),
    active.task.goalMessages,
  );
  return {
    id: active.id,
    name: active.name,
    emoji: active.emoji,
    description: active.description,
    reward: active.reward,
    effect: active.effect,
    dayKey: active.dayKey,
    dayIndex: active.dayIndex,
    totalDays: active.totalDays,
    claimed: hasAward(festivalClaimRef(active)),
    task: {
      goal: active.task.goalMessages,
      bonus: active.task.bonus,
      progress,
      claimed: hasAward(festivalTaskRef(active)),
    },
  };
}

/** 组装 GET /api/coins/summary 的完整响应（会懒创建账户并可能发新手礼）。 */
export function getCoinSummary(
  db: DB,
  userId: string,
  now = Date.now(),
): CoinSummary {
  const account = getOrCreateCoinAccount(db, userId, now);
  const day = coinDayKey(now);
  const dailyRows = db
    .prepare("SELECT reason, earned, count FROM coin_daily WHERE user_id = ? AND day = ?")
    .all(userId, day) as any[];
  const daily = new Map<string, { earned: number; count: number }>();
  for (const row of dailyRows) {
    daily.set(String(row.reason), {
      earned: Number(row.earned ?? 0),
      count: Number(row.count ?? 0),
    });
  }
  // 「今日赚币」= 今天的任务收入；一次性新手礼不算「今天赚的」。
  const todayRow = db
    .prepare(
      `SELECT COALESCE(SUM(earned), 0) AS total FROM coin_daily
       WHERE user_id = ? AND day = ? AND reason <> 'new_user_gift'`,
    )
    .get(userId, day) as any;
  const todayEarned = Number(todayRow?.total ?? 0);
  const giftRow = db
    .prepare("SELECT 1 FROM coin_transactions WHERE user_id = ? AND ref = ?")
    .get(userId, COIN_GIFT_REF);
  const newUserGiftClaimed = Boolean(giftRow);
  const checkin = coinCheckinState(account, now);
  // 时长类任务（AI 助手用满 1 小时）的今日进度：按秒存、按秒显示，客户端自己折算分钟。
  const aiAssistantGoalSeconds = coinAiAssistantGoalSeconds();
  const aiAssistantSecondsToday = Math.min(
    readAiAssistantUsageSeconds(db, userId, now),
    aiAssistantGoalSeconds,
  );
  // 时长类任务（小程序玩满 1 小时）的今日进度：接口响应和金币中心都展示「当前这一小时」
  // 的进度（0–goalSeconds），口径与 reportMiniGameUsage 的 secondsThisHour 一致。
  const miniGameGoalSeconds = coinMiniGameHourGoalSeconds();
  const miniGameSecondsToday = readMiniGameUsageSeconds(db, userId, now);

  const rules: CoinTaskProgress[] = COIN_EARN_RULES
    // 节日福利 / 任务不在日常任务列表里出现，金币中心单独有节日卡片。
    .filter((rule) => !rule.hidden)
    .map((rule) => {
    const used = daily.get(rule.id) ?? { earned: 0, count: 0 };
    let amount = rule.amount;
    let earnedToday = used.earned;
    let countToday = used.count;
    let available: boolean;
    let complete: boolean;
    let usedToday: boolean;
    if (rule.id === "new_user_gift") {
      // 一次性任务：领过就永远是「已完成」，不受日期影响。
      earnedToday = newUserGiftClaimed ? COIN_NEW_USER_GIFT : 0;
      countToday = newUserGiftClaimed ? 1 : 0;
      usedToday = newUserGiftClaimed;
      available = !newUserGiftClaimed;
      complete = newUserGiftClaimed;
    } else if (rule.id === "daily_checkin") {
      amount = checkin.todayReward;
      usedToday = checkin.checkedInToday;
      available = !checkin.checkedInToday;
      complete = checkin.checkedInToday;
    } else if (rule.id === "mini_game_hour") {
      // 可重复的时长任务：每天最多 maxHours 次（默认 3 次 = 30 币）。coin_daily 的
      // count 就是「今天已经领到几小时」，完成态 / 可领状态都按这个上限算（与接口返回的
      // complete 同口径；测试可用 MINI_GAME_HOUR_MAX_HOURS 调小上限）。
      usedToday = false;
      complete =
        used.count >= coinMiniGameHourMaxHours() || used.earned >= rule.dailyCap;
      available = !complete && used.earned < rule.dailyCap;
    } else {
      // usedToday 的契约（shared/coins.ts）：只有「每天一次」的任务才用它表示
      // 「今天这次已经用掉了」。群聊 / 朋友圈 / 小游戏这类可重复任务在没到上限时
      // 不能被判成 usedToday，否则金币中心第一次触发就会打勾 + 降饱和显示「已完成」。
      usedToday = Boolean(rule.oncePerDay) && used.count > 0;
      available =
        used.earned < rule.dailyCap && !(Boolean(rule.oncePerDay) && used.count > 0);
      complete =
        used.earned >= rule.dailyCap ||
        (Boolean(rule.oncePerDay) && used.count > 0);
    }
    return {
      id: rule.id,
      label: rule.label,
      description: rule.description,
      amount,
      dailyCap: rule.dailyCap,
      group: rule.group,
      icon: rule.icon,
      earnedToday,
      countToday,
      available,
      complete,
      usedToday,
      // 只有这两条是时长任务：进度按累计秒数展示，避免只显示 0/10 币。
      // AI 助手每天 1 次，进度 = 今天累计秒数；小程序每小时 1 次，进度 = 当前这一小时
      // 的秒数（已领满时取余为 0，前端靠 complete 显示 100%）。
      ...(rule.id === "ai_assistant_hour"
        ? {
            progressSeconds: aiAssistantSecondsToday,
            goalSeconds: aiAssistantGoalSeconds,
          }
        : rule.id === "mini_game_hour"
          ? {
              progressSeconds: complete
                ? 0
                : miniGameSecondsToday % miniGameGoalSeconds,
              goalSeconds: miniGameGoalSeconds,
            }
          : {}),
    };
  });

  const unlockRows = db
    .prepare("SELECT game_id, price FROM game_unlocks WHERE user_id = ?")
    .all(userId) as any[];
  const unlockedPrice = new Map<string, number>();
  for (const row of unlockRows) {
    unlockedPrice.set(String(row.game_id), Number(row.price ?? 0));
  }
  const premiumGames: CoinPremiumGameState[] = COIN_PREMIUM_GAMES.map((game) => {
    const owned = unlockedPrice.has(game.gameId);
    const price = unlockedPrice.get(game.gameId);
    // 新游上架前 3 天：未购买也能玩，试玩结束后恢复原价。
    const gameDefinition = findMiniGame(game.gameId);
    const launch = gameDefinition ? miniGameLaunchInfo(gameDefinition, miniGameNow()) : null;
    return {
      gameId: game.gameId,
      price: game.price,
      owned,
      freeTrial: Boolean(launch?.freeTrial),
      freeTrialEndsAt: launch?.freeTrialEndsAt ?? null,
      // price=0 是升级时的老数据兼容解锁（有战绩但没买过）。
      ...(owned && price === 0 ? { grandfathered: true } : {}),
    };
  });

  return {
    balance: account.balance,
    lifetimeEarned: account.lifetimeEarned,
    lifetimeSpent: account.lifetimeSpent,
    todayEarned,
    coinName: coinNameOrDefault(account.coinName),
    avatarName: avatarNameOrDefault(account.avatarName),
    customCoinName: account.coinName,
    customAvatarName: account.avatarName,
    defaultCoinName: coinNameOrDefault(""),
    defaultAvatarName: avatarNameOrDefault(""),
    coinNameMax: COIN_NAME_MAX,
    avatarNameMax: AVATAR_NAME_MAX,
    checkin,
    newUserGift: { amount: COIN_NEW_USER_GIFT, claimed: newUserGiftClaimed },
    rules,
    premiumGames,
    festival: coinFestivalState(db, userId, now),
    generatedAt: now,
  };
}

/** 金币明细分页：按时间倒序，before 作游标取更早一页。 */
export function listCoinTransactions(
  db: DB,
  userId: string,
  options: { limit?: number; before?: number } = {},
): CoinTransactionsPage {
  const rawLimit = Number(options.limit ?? COIN_TX_PAGE_SIZE);
  const limit = Number.isFinite(rawLimit)
    ? Math.max(1, Math.min(50, Math.floor(rawLimit)))
    : COIN_TX_PAGE_SIZE;
  const beforeRaw = Number(options.before);
  const before = Number.isFinite(beforeRaw) ? Math.floor(beforeRaw) : null;
  const rows = (
    before === null
      ? db
          .prepare(
            `SELECT * FROM coin_transactions WHERE user_id = ?
             ORDER BY created_at DESC, id DESC LIMIT ?`,
          )
          .all(userId, limit)
      : db
          .prepare(
            `SELECT * FROM coin_transactions WHERE user_id = ? AND created_at < ?
             ORDER BY created_at DESC, id DESC LIMIT ?`,
          )
          .all(userId, before, limit)
  ) as any[];
  const items: CoinTransaction[] = rows.map((row) => ({
    id: String(row.id),
    amount: Number(row.amount ?? 0),
    balanceAfter: Number(row.balance_after ?? 0),
    reason: String(row.reason ?? ""),
    label: coinReasonLabel(String(row.reason ?? "")),
    ...(row.detail == null ? {} : { detail: String(row.detail) }),
    createdAt: Number(row.created_at ?? 0),
  }));
  // 刚好取满一页才可能还有更早的数据；空字符串 / 非法 before 直接当第一页。
  const nextBefore =
    items.length === limit ? items[items.length - 1].createdAt : undefined;
  return {
    items,
    ...(nextBefore === undefined ? {} : { before: nextBefore }),
  };
}

/** 保存自定义币名 / 形象名（'' = 恢复默认）；只动传进来的字段。 */
export function setCoinNames(
  db: DB,
  userId: string,
  patch: { coinName?: string; avatarName?: string },
  now = Date.now(),
): CoinConfigResult {
  db.exec("BEGIN IMMEDIATE");
  try {
    ensureCoinAccountInTx(db, userId, now);
    const sets: string[] = [];
    const args: Array<string | number> = [];
    if (patch.coinName !== undefined) {
      sets.push("coin_name = ?");
      args.push(normalizeCoinCustomName(patch.coinName, COIN_NAME_MAX));
    }
    if (patch.avatarName !== undefined) {
      sets.push("avatar_name = ?");
      args.push(normalizeCoinCustomName(patch.avatarName, AVATAR_NAME_MAX));
    }
    if (sets.length) {
      sets.push("updated_at = ?");
      args.push(now, userId);
      db.prepare(
        `UPDATE coin_accounts SET ${sets.join(", ")} WHERE user_id = ?`,
      ).run(...args);
    }
    const account = readCoinAccountRow(db, userId);
    if (!account) throw new Error("金币账户创建失败");
    db.exec("COMMIT");
    return {
      coinName: coinNameOrDefault(account.coinName),
      avatarName: avatarNameOrDefault(account.avatarName),
      customCoinName: account.coinName,
      customAvatarName: account.avatarName,
    };
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

/**
 * 每日签到：按北京时间自然日，连续签到每天多 +2（最多 +10）。
 * 当天重复签到抛 409（带明天能拿多少），并发重复请求由 ref='checkin:<day>' 兜底。
 */
export function checkInCoins(
  db: DB,
  userId: string,
  now = Date.now(),
): Omit<CoinCheckinResult, "summary"> {
  const day = coinDayKey(now);
  db.exec("BEGIN IMMEDIATE");
  try {
    const account = ensureCoinAccountInTx(db, userId, now);
    if (account.lastCheckinDay === day) {
      const tomorrow = coinCheckinReward(account.checkinStreak + 1);
      throw new AppError(409, `今天已经签过到了，明天再来（明天 +${tomorrow}）`);
    }
    const streakDays =
      account.lastCheckinDay === previousCoinDay(day)
        ? account.checkinStreak + 1
        : 1;
    const amount = Math.min(
      coinCheckinReward(streakDays),
      Math.max(0, COIN_MAX_BALANCE - account.balance),
    );
    const balance = account.balance + amount;
    db.prepare(
      `UPDATE coin_accounts
         SET balance = ?, lifetime_earned = lifetime_earned + ?,
             last_checkin_day = ?, checkin_streak = ?, updated_at = ?
       WHERE user_id = ?`,
    ).run(balance, amount, day, streakDays, now, userId);
    if (amount > 0) {
      db.prepare(
        `INSERT INTO coin_transactions
         (id, user_id, amount, balance_after, reason, detail, ref, created_at)
         VALUES (?, ?, ?, ?, 'daily_checkin', ?, ?, ?)`,
      ).run(
        `ctx_${randomUUID()}`,
        userId,
        amount,
        balance,
        `连续签到 ${streakDays} 天`,
        `checkin:${day}`,
        now,
      );
      upsertCoinDailyInTx(db, userId, day, "daily_checkin", amount);
    }
    db.exec("COMMIT");
    return { awarded: amount > 0, amount, streakDays, balance };
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

/** 心跳间隔（测试可用环境变量调小，端到端不用真等 10 分钟）。 */
function coinHeartbeatIntervalMs(): number {
  const raw = Number(process.env.COIN_HEARTBEAT_INTERVAL_MS);
  // 允许显式设为 0（端到端测试想「每次心跳都发」时用），未设置才回默认 10 分钟。
  return Number.isFinite(raw) && raw >= 0
    ? Math.floor(raw)
    : COIN_HEARTBEAT_INTERVAL_MS;
}

function coinHeartbeatMinGapMs(): number {
  const raw = Number(process.env.COIN_HEARTBEAT_MIN_GAP_MS);
  // 允许显式设为 0（测试环境去掉最小间隔），未设置才回默认 60s。
  return Number.isFinite(raw) && raw >= 0
    ? Math.floor(raw)
    : COIN_HEARTBEAT_MIN_GAP_MS;
}

/**
 * 在线心跳：两次心跳至少间隔 minGap；每满 interval 发一次 online_minutes 奖励。
 *
 * 第一次心跳只建立基线（记 last_online_award_at），不直接发币，
 * 这样「每在线 10 分钟 +2」才是真的按在线时长累计，而不是一开页面就白给。
 */
export function heartbeatCoins(
  db: DB,
  userId: string,
  now = Date.now(),
): CoinHeartbeatResult {
  const intervalMs = coinHeartbeatIntervalMs();
  const minGapMs = coinHeartbeatMinGapMs();
  const day = coinDayKey(now);
  db.exec("BEGIN IMMEDIATE");
  try {
    const account = ensureCoinAccountInTx(db, userId, now);
    if (
      account.lastHeartbeatAt != null &&
      now - account.lastHeartbeatAt < minGapMs
    ) {
      db.exec("COMMIT");
      return {
        awarded: false,
        amount: 0,
        balance: account.balance,
        countToday: readCoinDaily(db, userId, day, "online_minutes").count,
      };
    }
    db.prepare(
      "UPDATE coin_accounts SET last_heartbeat_at = ?, updated_at = ? WHERE user_id = ?",
    ).run(now, now, userId);

    let awarded = false;
    let amount = 0;
    let balance = account.balance;
    if (account.lastOnlineAwardAt == null) {
      // 第一拍建立基线：从这一刻开始累计在线时长。
      db.prepare(
        "UPDATE coin_accounts SET last_online_award_at = ? WHERE user_id = ?",
      ).run(now, userId);
    } else if (now - account.lastOnlineAwardAt >= intervalMs) {
      const rule = coinRule("online_minutes");
      if (rule) {
        const daily = readCoinDaily(db, userId, day, "online_minutes");
        amount = Math.min(
          rule.amount,
          Math.max(0, rule.dailyCap - daily.earned),
          Math.max(0, COIN_MAX_BALANCE - account.balance),
        );
        if (amount > 0) {
          balance = account.balance + amount;
          db.prepare(
            `UPDATE coin_accounts
               SET balance = ?, lifetime_earned = lifetime_earned + ?,
                   last_online_award_at = ?, updated_at = ?
             WHERE user_id = ?`,
          ).run(balance, amount, now, now, userId);
          db.prepare(
            `INSERT INTO coin_transactions
             (id, user_id, amount, balance_after, reason, detail, ref, created_at)
             VALUES (?, ?, ?, ?, 'online_minutes', ?, NULL, ?)`,
          ).run(
            `ctx_${randomUUID()}`,
            userId,
            amount,
            balance,
            "在线满 10 分钟",
            now,
          );
          upsertCoinDailyInTx(db, userId, day, "online_minutes", amount);
          awarded = true;
        }
      }
    }
    const countToday = readCoinDaily(db, userId, day, "online_minutes").count;
    db.exec("COMMIT");
    return { awarded, amount, balance, countToday };
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

/**
 * 「泡泡 AI 助手」使用时长奖励的目标秒数（默认 1 小时）。
 * 只给测试 / 演示用：环境变量 AI_ASSISTANT_HOUR_GOAL_SECONDS 可以把它调小。
 */
function coinAiAssistantGoalSeconds(): number {
  const raw = Number(process.env.AI_ASSISTANT_HOUR_GOAL_SECONDS);
  return Number.isFinite(raw) && raw >= 1
    ? Math.floor(raw)
    : COIN_AI_ASSISTANT_GOAL_SECONDS;
}

/**
 * 两次上报之间最多按这么久计入使用时长（默认 60 秒）。
 * 客户端每 30 秒上报一次，留一点网络抖动余量；离开会话 / 切后台的时间不会被算进去。
 */
function coinAiAssistantPingCapMs(): number {
  const raw = Number(process.env.AI_ASSISTANT_PING_CAP_MS);
  return Number.isFinite(raw) && raw >= 0 ? Math.floor(raw) : 60_000;
}

/** 今天累计使用「泡泡 AI 助手」的秒数（没有记录算 0）。金币中心进度用。 */
export function readAiAssistantUsageSeconds(
  db: DB,
  userId: string,
  now = Date.now(),
): number {
  const row = db
    .prepare("SELECT seconds FROM ai_assistant_usage WHERE user_id = ? AND day = ?")
    .get(userId, coinDayKey(now)) as any;
  return Math.max(0, Number(row?.seconds ?? 0));
}

/**
 * 上报一次「正在使用泡泡 AI 助手」，并按今天的累计时长决定发不发 10 币。
 *
 * 时长口径（COIN_SPEC.md §4.5 / AI_ASSISTANT_HOUR_COIN_SPEC.md）：
 * - 只有**这个用户和 AI 助手的那条单聊**才算，随便传别的会话 id 会 400；
 * - 累计秒数 = 两次上报的时间差（封顶 ping cap，默认 60 秒），由服务端算，
 *   客户端只上报「我在用它」；离开会话 / 切后台的时间不会被累计；
 * - `resume: true`（刚进会话 / 页面刚变可见）只重置基线，不把离开的这段时间算进去；
 * - 每个北京时间自然日重置；满 1 小时发 10 币，每天只发一次（rule.oncePerDay + 每日封顶兜底）。
 */
export function reportAiAssistantUsage(
  db: DB,
  userId: string,
  conversationId: string,
  options: { resume?: boolean; now?: number } = {},
): CoinAiAssistantUsageResult {
  const now = options.now ?? Date.now();
  // 会话归属校验放在事务外：不存在 / 不是 AI 会话直接 400，不写任何数据。
  const expectedConversationId = getOrCreateAiAssistantConversation(db, userId);
  if (conversationId !== expectedConversationId) {
    throw new AppError(400, "这不是你的泡泡 AI 助手会话");
  }
  const goalSeconds = coinAiAssistantGoalSeconds();
  const pingCapMs = coinAiAssistantPingCapMs();
  const day = coinDayKey(now);
  db.exec("BEGIN IMMEDIATE");
  try {
    const account = ensureCoinAccountInTx(db, userId, now);
    const row = db
      .prepare(
        "SELECT seconds, last_ping_at FROM ai_assistant_usage WHERE user_id = ? AND day = ?",
      )
      .get(userId, day) as any;
    const previousSeconds = Math.max(0, Number(row?.seconds ?? 0));
    const lastPingAt = row?.last_ping_at == null ? null : Number(row.last_ping_at);
    const deltaMs =
      !options.resume && lastPingAt != null && Number.isFinite(lastPingAt)
        ? Math.max(0, Math.min(now - lastPingAt, pingCapMs))
        : 0;
    const seconds = Math.min(
      goalSeconds,
      previousSeconds + Math.floor(deltaMs / 1000),
    );
    db.prepare(
      `INSERT INTO ai_assistant_usage
         (user_id, day, seconds, last_ping_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id, day) DO UPDATE SET
         seconds = excluded.seconds,
         last_ping_at = excluded.last_ping_at,
         updated_at = excluded.updated_at`,
    ).run(userId, day, seconds, now, now, now);

    let awarded = false;
    let amount = 0;
    let balance = account.balance;
    // 今天已经领过就短路：达成目标后客户端还会继续上报（只是页面还开着），
    // 没必要每一拍都再跑一遍发币事务 / 读每日汇总。
    let complete = readCoinDaily(db, userId, day, "ai_assistant_hour").count > 0;
    if (!complete && seconds >= goalSeconds) {
      const rule = coinRule("ai_assistant_hour");
      if (rule) {
        const result = awardCoinsInTx(
          db,
          userId,
          rule,
          {
            detail: `累计使用泡泡 AI 助手满 ${Math.max(1, Math.round(goalSeconds / 60))} 分钟`,
          },
          now,
        );
        awarded = result.awarded;
        amount = result.amount;
        balance = result.balance;
        if (awarded) complete = true;
      }
    }
    db.exec("COMMIT");
    return {
      awarded,
      amount,
      balance,
      secondsToday: seconds,
      goalSeconds,
      complete,
    };
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

/**
 * 「小程序里玩小游戏」每满 1 小时的目标秒数（默认 1 小时）。
 * 只给测试 / 演示用：环境变量 MINI_GAME_HOUR_GOAL_SECONDS 可以把它调小。
 */
function coinMiniGameHourGoalSeconds(): number {
  const raw = Number(process.env.MINI_GAME_HOUR_GOAL_SECONDS);
  return Number.isFinite(raw) && raw >= 1
    ? Math.floor(raw)
    : COIN_MINI_GAME_HOUR_GOAL_SECONDS;
}

/**
 * 每天最多领几次「小程序玩满 1 小时」奖励（默认 3 次 = 30 币）。
 * 只给测试 / 演示用：环境变量 MINI_GAME_HOUR_MAX_HOURS 可以调小；
 * 并且用 shared/coins.ts 规则的 dailyCap / amount 兜底，不会超过规则允许的次数。
 */
function coinMiniGameHourMaxHours(): number {
  const rule = coinRule("mini_game_hour");
  const capByRule = rule
    ? Math.max(1, Math.floor(rule.dailyCap / Math.max(1, rule.amount)))
    : COIN_MINI_GAME_HOUR_MAX_PER_DAY;
  const fallback = Math.min(COIN_MINI_GAME_HOUR_MAX_PER_DAY, capByRule);
  const raw = Number(process.env.MINI_GAME_HOUR_MAX_HOURS);
  const wanted = Number.isFinite(raw) && raw >= 1 ? Math.floor(raw) : fallback;
  return Math.max(1, Math.min(wanted, capByRule));
}

/**
 * 两次上报之间最多按这么久计入「在玩小游戏」的时长（默认 60 秒）。
 * 客户端每 30 秒上报一次，留一点网络抖动余量；离开小游戏 / 切后台的时间不会被算进去。
 */
function coinMiniGamePingCapMs(): number {
  const raw = Number(process.env.MINI_GAME_PING_CAP_MS);
  return Number.isFinite(raw) && raw >= 0 ? Math.floor(raw) : 60_000;
}

/** 今天累计玩小游戏的秒数（没有记录算 0）。金币中心进度用。 */
export function readMiniGameUsageSeconds(
  db: DB,
  userId: string,
  now = Date.now(),
): number {
  const row = db
    .prepare("SELECT seconds FROM mini_game_usage WHERE user_id = ? AND day = ?")
    .get(userId, coinDayKey(now)) as any;
  return Math.max(0, Number(row?.seconds ?? 0));
}

/**
 * 上报一次「正在小程序里玩小游戏」，并按今天的累计时长决定发不发奖励。
 *
 * 时长口径（shared/coins.ts / COIN_SPEC.md）：
 * - gameId 必须是 shared/miniapps.ts 里存在的小游戏，随便传会 400；
 * - 累计秒数 = 两次上报的时间差（封顶 ping cap，默认 60 秒），由服务端算，
 *   客户端只上报「我在玩」；离开小游戏 / 切后台的时间不会被累计；
 * - `resume: true`（刚打开小游戏 / 页面刚变可见）只重置基线，不把离开的这段时间算进去；
 * - 每个北京时间自然日重置；每满 goalSeconds 发一次（默认 1 小时 +10 币），
 *   每天最多 maxHours 次（默认 3 次 = 30 币），已领小时数记在
 *   coin_daily(reason='mini_game_hour').count；一次上报可以补发多个整点（测试调小目标时）。
 */
export function reportMiniGameUsage(
  db: DB,
  userId: string,
  gameId: string,
  options: { resume?: boolean; now?: number } = {},
): CoinMiniGameUsageResult {
  const now = options.now ?? Date.now();
  // 游戏校验放在事务外：不存在直接 400，不写任何数据。
  if (!findMiniGame(gameId)) {
    throw new AppError(400, "这不是一个小游戏");
  }
  const goalSeconds = coinMiniGameHourGoalSeconds();
  const maxHours = coinMiniGameHourMaxHours();
  const pingCapMs = coinMiniGamePingCapMs();
  const day = coinDayKey(now);
  db.exec("BEGIN IMMEDIATE");
  try {
    const account = ensureCoinAccountInTx(db, userId, now);
    const row = db
      .prepare(
        "SELECT seconds, last_ping_at FROM mini_game_usage WHERE user_id = ? AND day = ?",
      )
      .get(userId, day) as any;
    const previousSeconds = Math.max(0, Number(row?.seconds ?? 0));
    const lastPingAt = row?.last_ping_at == null ? null : Number(row.last_ping_at);
    const deltaMs =
      !options.resume && lastPingAt != null && Number.isFinite(lastPingAt)
        ? Math.max(0, Math.min(now - lastPingAt, pingCapMs))
        : 0;
    // 单日累计封顶 maxHours × goalSeconds（默认 3 小时 = 10800 秒）。
    const seconds = Math.min(
      maxHours * goalSeconds,
      previousSeconds + Math.floor(deltaMs / 1000),
    );
    db.prepare(
      `INSERT INTO mini_game_usage
         (user_id, day, seconds, last_ping_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id, day) DO UPDATE SET
         seconds = excluded.seconds,
         last_ping_at = excluded.last_ping_at,
         updated_at = excluded.updated_at`,
    ).run(userId, day, seconds, now, now, now);

    // 今天已经领到几小时：coin_daily 的 count 就是成功发币的次数（每满 1 小时一次）。
    let hoursToday = Math.min(
      maxHours,
      readCoinDaily(db, userId, day, "mini_game_hour").count,
    );
    const reachedHours = Math.min(maxHours, Math.floor(seconds / goalSeconds));
    let awarded = false;
    let amount = 0;
    let balance = account.balance;
    const rule = coinRule("mini_game_hour");
    if (rule) {
      while (hoursToday < reachedHours) {
        const result = awardCoinsInTx(
          db,
          userId,
          rule,
          {
            detail: `在小程序玩小游戏满 ${Math.max(1, Math.round(goalSeconds / 60))} 分钟`,
          },
          now,
        );
        balance = result.balance;
        // 发不出来（余额上限 / 每日封顶）就别再试，下次上报再补。
        if (!result.awarded) break;
        awarded = true;
        amount += result.amount;
        hoursToday += 1;
      }
    }
    const complete = hoursToday >= maxHours;
    db.exec("COMMIT");
    return {
      awarded,
      amount,
      balance,
      secondsToday: seconds,
      // 当前这一小时已累计的秒数（0–goalSeconds）。已领满时 seconds 封顶在
      // maxHours × goalSeconds，取余自然是 0；金币中心 summary 同一口径，
      // 进度条按 100% 展示由前端靠 complete 判断。
      secondsThisHour: complete ? 0 : seconds % goalSeconds,
      goalSeconds,
      hoursToday,
      maxHoursToday: maxHours,
      complete,
    };
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

/**
 * 「及时回复好友」判定：这条刚发出的消息，是不是 5 分钟内回复了对方最后一条消息。
 * 是则返回对方那条消息的 id（用作唯一 ref，同一条消息重复回复只算一次），否则 null。
 */
export function quickReplyReferenceForMessage(
  db: DB,
  message: Message,
  now = Date.now(),
  windowMs = COIN_QUICK_REPLY_WINDOW_MS,
): string | null {
  const row = db
    .prepare(
      `SELECT id, sender_id, created_at FROM messages
       WHERE conversation_id = ? AND seq < ? AND recalled_at IS NULL
       ORDER BY seq DESC LIMIT 1`,
    )
    .get(message.conversationId, Number(message.seq)) as any;
  if (!row) return null;
  // 上一条是自己发的（连续发消息）不算「回复对方」。
  if (String(row.sender_id) === message.senderId) return null;
  const createdAt = Number(row.created_at ?? 0);
  if (!Number.isFinite(createdAt) || now - createdAt > windowMs) return null;
  return String(row.id);
}

/**
 * 老数据兼容：升级前已经在付费小程序上有战绩、但没有解锁记录的账号，
 * 自动补一条 price=0 的解锁记录（展示时算「已拥有」，不收费）。
 * 幂等：每次启动都能安全重跑。
 */
function backfillCoinGameUnlocks(db: DB): void {
  try {
    if (!COIN_PREMIUM_GAMES.length) return;
    const now = Date.now();
    // 只把「付费墙之前」的战绩算作老数据。新游免费试玩期内的战绩不能顺手变成
    // 永久免费解锁，否则试玩 3 天就白嫖了。
    const rows: Array<{ userId: string; gameId: string }> = [];
    for (const game of COIN_PREMIUM_GAMES) {
      const definition = findMiniGame(game.gameId);
      const launch = definition ? miniGameLaunchInfo(definition, miniGameNow()) : null;
      const records = launch
        ? (db
            .prepare(
              `SELECT DISTINCT user_id FROM mini_game_records
               WHERE game_id = ? AND created_at < ?`,
            )
            .all(game.gameId, launch.launchedAt) as any[])
        : (db
            .prepare(
              `SELECT DISTINCT user_id FROM mini_game_records WHERE game_id = ?`,
            )
            .all(game.gameId) as any[]);
      for (const row of records) {
        rows.push({ userId: String(row.user_id), gameId: game.gameId });
      }
    }
    if (!rows.length) return;
    const insert = db.prepare(
      `INSERT OR IGNORE INTO game_unlocks (user_id, game_id, price, created_at)
       VALUES (?, ?, 0, ?)`,
    );
    db.exec("BEGIN IMMEDIATE");
    try {
      for (const row of rows) {
        insert.run(row.userId, row.gameId, now);
      }
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  } catch (error) {
    // 兼容迁移失败不能阻塞服务启动；下次启动会再试一次。
    console.warn("[coins] 老数据解锁兼容迁移失败", error);
  }
}

/* -------------------------------------------------------------------------- */
/* 好友礼物与亲密度（GIFT_INTIMACY_SPEC.md / dsh-scratchpad/gift-intimacy-contract.md §3） */
/* -------------------------------------------------------------------------- */

/**
 * 好友之间互赠礼物 + 亲密度。规则全部 import 自 shared/gifts.ts，服务端不自带第二份。
 *
 * 只有在 `gifts` / `gift_intimacy` / `gift_intimacy_daily` 三张表上写数据：
 * - 送礼人按礼物目录扣泡泡币（coin_transactions.reason = "gift_send"）；
 * - 收礼人不加币、不写流水、不占每日任务上限；
 * - 一对好友的亲密度双向累计（A→B 与 B→A 加在同一个数上），每天最多 GIFT_DAILY_CAP。
 */
const GIFT_SEND_REASON = "gift_send";

/** gifts 表行；读的时候 LEFT JOIN users 带上双方昵称（备注在映射时按查看者再套）。 */
type GiftRow = {
  id: string;
  pair_key: string;
  from_user_id: string;
  to_user_id: string;
  gift_id: string;
  price: number;
  intimacy: number;
  coin_amount: number;
  note: string | null;
  conversation_id: string;
  message_id: string;
  created_at: number;
  from_name: string | null;
  to_name: string | null;
};

/** 记录里附带的双方昵称（gifts 不带昵称，读时 JOIN users）。 */
const GIFT_SELECT = `SELECT g.id, g.pair_key, g.from_user_id, g.to_user_id,
                            g.gift_id, g.price, g.intimacy, g.coin_amount, g.note,
                            g.conversation_id, g.message_id, g.created_at,
                            f.name AS from_name, t.name AS to_name
                       FROM gifts g
                       LEFT JOIN users f ON f.id = g.from_user_id
                       LEFT JOIN users t ON t.id = g.to_user_id`;

/** 一对好友的累计亲密度；没有记录按 0（第一次送礼才会建行）。 */
function readGiftIntimacyTotal(db: DB, pairKey: string): number {
  const row = db
    .prepare("SELECT total FROM gift_intimacy WHERE pair_key = ?")
    .get(pairKey) as any;
  return Math.max(0, Number(row?.total ?? 0));
}

/** 一对好友在某个北京时间自然日已经增加的亲密度。 */
function readGiftDailyGained(db: DB, pairKey: string, day: string): number {
  const row = db
    .prepare(
      "SELECT gained FROM gift_intimacy_daily WHERE pair_key = ? AND day = ?",
    )
    .get(pairKey, day) as any;
  return Math.max(0, Number(row?.gained ?? 0));
}

/** 某个用户从 since（含）起已送出的附赠泡泡币合计（北京时间自然日上限用）。 */
function readGiftCoinSentSince(db: DB, userId: string, since: number): number {
  const row = db
    .prepare(
      `SELECT COALESCE(SUM(coin_amount), 0) AS total
         FROM gifts
        WHERE from_user_id = ? AND coin_amount > 0 AND created_at >= ?`,
    )
    .get(userId, since) as any;
  return Math.max(0, Number(row?.total ?? 0));
}

/** 某个用户从 since（含）起已收到的附赠泡泡币合计（北京时间自然日上限用）。 */
function readGiftCoinReceivedSince(
  db: DB,
  userId: string,
  since: number,
): number {
  const row = db
    .prepare(
      `SELECT COALESCE(SUM(coin_amount), 0) AS total
         FROM gifts
        WHERE to_user_id = ? AND coin_amount > 0 AND created_at >= ?`,
    )
    .get(userId, since) as any;
  return Math.max(0, Number(row?.total ?? 0));
}

/**
 * gifts 行 → GiftRecord。direction 相对 viewerId；
 * 对方的名字按 viewerId 的备注显示（备注只对设置者可见，和会话列表口径一致）。
 */
function giftRecordOf(db: DB, viewerId: string, row: GiftRow): GiftRecord {
  const giftId = String(row.gift_id ?? "");
  const fromUserId = String(row.from_user_id ?? "");
  const toUserId = String(row.to_user_id ?? "");
  const direction: "sent" | "received" =
    fromUserId === viewerId ? "sent" : "received";
  const otherId = direction === "sent" ? toUserId : fromUserId;
  const remark = getRemark(db, viewerId, otherId);
  const fromName =
    fromUserId === viewerId
      ? String(row.from_name ?? "")
      : remark ?? String(row.from_name ?? "");
  const toName =
    toUserId === viewerId
      ? String(row.to_name ?? "")
      : remark ?? String(row.to_name ?? "");
  return {
    id: String(row.id ?? ""),
    giftId,
    giftName: giftNameOf(giftId),
    emoji: giftEmojiOf(giftId),
    price: Math.max(0, Number(row.price ?? 0)),
    intimacy: Math.max(0, Number(row.intimacy ?? 0)),
    coinAmount: Math.max(0, Number(row.coin_amount ?? 0)),
    note: String(row.note ?? ""),
    fromUserId,
    fromName,
    toUserId,
    toName,
    direction,
    createdAt: Number(row.created_at ?? 0),
  };
}

/**
 * 一对好友的亲密度快照（已按 viewerId 套备注）。
 * friendId 不存在 / 是 AI / 不是好友（没有单聊会话或有拉黑）时返回 null。
 */
export function giftFriendSnapshot(
  db: DB,
  viewerId: string,
  friendId: string,
  now = Date.now(),
): GiftFriendIntimacy | null {
  const targetId = typeof friendId === "string" ? friendId.trim() : "";
  if (!targetId || targetId === viewerId) return null;
  const row = db
    .prepare(
      "SELECT id, name, avatar_color, avatar_url, is_ai FROM users WHERE id = ?",
    )
    .get(targetId) as any;
  if (!row) return null;
  // 系统 AI 账号不是真人：不能收礼物，也不进礼物面板的好友列表。
  if (Number(row.is_ai) === 1) return null;
  if (!hasDirectConversation(db, viewerId, targetId)) return null;
  if (isBlockedBetween(db, viewerId, targetId)) return null;

  const pairKey = giftPairKey(viewerId, targetId);
  const total = readGiftIntimacyTotal(db, pairKey);
  const todayGained = readGiftDailyGained(db, pairKey, giftDayKey(now));
  const status = intimacyStatus(total);
  const remark = getRemark(db, viewerId, targetId);
  const snapshot: GiftFriendIntimacy = {
    userId: targetId,
    name: remark ?? String(row.name ?? ""),
    avatarColor: String(row.avatar_color ?? ""),
    total,
    level: status.level,
    levelName: status.levelName,
    levelIcon: status.levelIcon,
    currentLevelAt: status.currentLevelAt,
    nextLevelAt: status.nextLevelAt,
    remaining: status.remaining,
    progress: status.progress,
    todayGained,
    todayRemaining: Math.max(0, GIFT_DAILY_CAP - todayGained),
    dailyCap: GIFT_DAILY_CAP,
  };
  if (row.avatar_url) snapshot.avatarUrl = String(row.avatar_url);
  if (remark) snapshot.remark = remark;
  return snapshot;
}

/* -------------------------------------------------------------------------- */
/* 审核员调整亲密度（ADMIN_INTIMACY_SPEC.md / shared/gifts.ts）                   */
/* -------------------------------------------------------------------------- */

/** 审核员视角的轻量用户（含完整手机号；只有 requireAdmin 的接口会用到）。 */
function readAdminIntimacyUser(db: DB, userId: string): AdminIntimacyUser {
  const row = db
    .prepare(
      "SELECT id, name, phone, avatar_color, avatar_url, is_admin, is_ai FROM users WHERE id = ?",
    )
    .get(userId) as any;
  // 系统 AI 账号不是真人，没有「两个人的亲密度」这回事；和用户管理口径一致按不存在处理。
  if (!row || Number(row.is_ai) === 1) throw new AppError(404, "用户不存在");
  const user: AdminIntimacyUser = {
    id: String(row.id),
    name: String(row.name ?? ""),
    phone: String(row.phone ?? ""),
    avatarColor: String(row.avatar_color ?? "#0A84FF"),
    isAdmin: Boolean(row.is_admin),
  };
  if (row.avatar_url) user.avatarUrl = String(row.avatar_url);
  return user;
}

/** 校验 / 去空白两个 user id：必须都填，且不能是同一个人。 */
function normalizeAdminIntimacyPairIds(
  userAId: unknown,
  userBId: unknown,
): { userAId: string; userBId: string } {
  const a = typeof userAId === "string" ? userAId.trim() : "";
  const b = typeof userBId === "string" ? userBId.trim() : "";
  if (!a || !b) throw new AppError(400, "请选择两个人");
  if (a === b) throw new AppError(400, "不能选择同一个人");
  return { userAId: a, userBId: b };
}

/** 两个人按 user id 排序，保证 pairKey / 审计 / 展示顺序稳定（和 giftPairKey 同口径）。 */
function sortAdminIntimacyUsers(
  a: AdminIntimacyUser,
  b: AdminIntimacyUser,
): [AdminIntimacyUser, AdminIntimacyUser] {
  return a.id < b.id ? [a, b] : [b, a];
}

/**
 * GET /api/admin/intimacy/pair：审核员看任意两个人的当前亲密度。
 * 和礼物面板不同，这里**不要求是好友**（恢复亲密度时对方可能已经删了好友 / 被拉黑）。
 */
export function getAdminIntimacyPair(
  db: DB,
  userAId: unknown,
  userBId: unknown,
  now = Date.now(),
): AdminIntimacyPair {
  const ids = normalizeAdminIntimacyPairIds(userAId, userBId);
  const [userA, userB] = sortAdminIntimacyUsers(
    readAdminIntimacyUser(db, ids.userAId),
    readAdminIntimacyUser(db, ids.userBId),
  );
  const pairKey = giftPairKey(userA.id, userB.id);
  const total = readGiftIntimacyTotal(db, pairKey);
  const status = intimacyStatus(total);
  const blocked = isBlockedBetween(db, userA.id, userB.id);
  return {
    pairKey,
    userA,
    userB,
    total,
    level: status.level,
    levelName: status.levelName,
    levelIcon: status.levelIcon,
    currentLevelAt: status.currentLevelAt,
    nextLevelAt: status.nextLevelAt,
    remaining: status.remaining,
    progress: status.progress,
    todayGained: readGiftDailyGained(db, pairKey, giftDayKey(now)),
    dailyCap: GIFT_DAILY_CAP,
    friend: !blocked && hasDirectConversation(db, userA.id, userB.id),
    blocked,
    maxTotal: ADMIN_INTIMACY_MAX,
  };
}

/** intimacy_adjustments 表行（接口层直接转 AdminIntimacyAdjustment）。 */
type AdminIntimacyAdjustmentRow = {
  id: string;
  admin_user_id: string;
  admin_name: string | null;
  pair_key: string;
  user_a: string;
  user_a_name: string | null;
  user_b: string;
  user_b_name: string | null;
  mode: string;
  amount: number;
  before_total: number;
  after_total: number;
  note: string | null;
  created_at: number;
};

function mapAdminIntimacyAdjustmentRow(
  row: AdminIntimacyAdjustmentRow,
): AdminIntimacyAdjustment {
  return {
    id: String(row.id),
    adminUserId: String(row.admin_user_id),
    adminName: String(row.admin_name ?? ""),
    pairKey: String(row.pair_key),
    userAId: String(row.user_a),
    userAName: String(row.user_a_name ?? ""),
    userBId: String(row.user_b),
    userBName: String(row.user_b_name ?? ""),
    mode: row.mode === "restore" ? "restore" : "add",
    amount: Math.max(0, Number(row.amount ?? 0)),
    beforeTotal: Math.max(0, Number(row.before_total ?? 0)),
    afterTotal: Math.max(0, Number(row.after_total ?? 0)),
    note: String(row.note ?? ""),
    createdAt: Number(row.created_at ?? 0),
  };
}

/**
 * POST /api/admin/intimacy：审核员给任意两个人「增加」或「恢复」亲密度。
 *
 * 事务内只写 `gift_intimacy`（upsert）和审计表 `intimacy_adjustments`：
 * - 不产生礼物、不扣 / 不送泡泡币、不写礼物消息，也不占礼物每日亲密度上限（GIFT_DAILY_CAP）；
 * - add 在原累计值上增加，封顶 ADMIN_INTIMACY_MAX（实际增加量写进审计）；
 * - restore 直接覆盖成目标值（可升可降），用于找回被误清 / 改坏的数据；
 * - 目标值没变化（restore 到当前值 / add 到已封顶）会 400，不写无意义审计。
 */
export function adjustAdminIntimacy(
  db: DB,
  adminUserId: string,
  userAId: unknown,
  userBId: unknown,
  mode: unknown,
  rawAmount: unknown,
  rawNote: unknown,
  now = Date.now(),
): AdminIntimacyAdjustResult {
  const modeError = validateAdminIntimacyMode(mode);
  if (modeError) throw new AppError(400, modeError);
  const safeMode = mode as AdminIntimacyMode;
  const ids = normalizeAdminIntimacyPairIds(userAId, userBId);
  // 顺序：方式 → 两个人（存在 / 不同 / 非 AI）→ 数值 → 备注。
  const [userA, userB] = sortAdminIntimacyUsers(
    readAdminIntimacyUser(db, ids.userAId),
    readAdminIntimacyUser(db, ids.userBId),
  );
  const amountError = validateAdminIntimacyAmount(safeMode, rawAmount);
  if (amountError) throw new AppError(400, amountError);
  const noteError = validateAdminIntimacyNote(rawNote);
  if (noteError) throw new AppError(400, noteError);
  const requested = normalizeAdminIntimacyAmount(rawAmount);
  const note = normalizeAdminIntimacyNote(rawNote);

  const admin = db
    .prepare("SELECT id, name FROM users WHERE id = ?")
    .get(adminUserId) as any;
  if (!admin) throw new AppError(401, "用户不存在");
  const adminName = String(admin.name ?? "");

  const pairKey = giftPairKey(userA.id, userB.id);
  const ts = Number.isFinite(now) ? Number(now) : Date.now();
  const adjustmentId = `ia_${randomUUID()}`;
  let beforeTotal = 0;
  let afterTotal = 0;
  let amount = 0;

  db.exec("BEGIN IMMEDIATE");
  try {
    // 事务内读一次：两个审核员同时调同一对用户时，后一笔基于前一笔的结果再算。
    beforeTotal = readGiftIntimacyTotal(db, pairKey);
    if (safeMode === "add") {
      if (beforeTotal >= ADMIN_INTIMACY_MAX) {
        throw new AppError(400, "这对用户的亲密度已达上限，无法继续增加");
      }
      afterTotal = Math.min(beforeTotal + requested, ADMIN_INTIMACY_MAX);
      amount = afterTotal - beforeTotal;
    } else {
      if (requested === beforeTotal) {
        throw new AppError(
          400,
          `这对用户的亲密度已经是 ${beforeTotal} 了，不需要恢复`,
        );
      }
      afterTotal = requested;
      amount = requested;
    }

    const existing = db
      .prepare("SELECT pair_key FROM gift_intimacy WHERE pair_key = ?")
      .get(pairKey) as any;
    if (existing) {
      db.prepare(
        "UPDATE gift_intimacy SET total = ?, updated_at = ? WHERE pair_key = ?",
      ).run(afterTotal, ts, pairKey);
    } else if (afterTotal > 0) {
      db.prepare(
        `INSERT INTO gift_intimacy
         (pair_key, user_a, user_b, total, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      ).run(pairKey, userA.id, userB.id, afterTotal, ts, ts);
    }

    db.prepare(
      `INSERT INTO intimacy_adjustments
       (id, admin_user_id, pair_key, user_a, user_b, mode, amount,
        before_total, after_total, note, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      adjustmentId,
      adminUserId,
      pairKey,
      userA.id,
      userB.id,
      safeMode,
      amount,
      beforeTotal,
      afterTotal,
      note,
      ts,
    );
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }

  return {
    // 提交后重新读一次：今日已增加 / 好友状态等都在这里统一算。
    pair: getAdminIntimacyPair(db, userA.id, userB.id, ts),
    adjustment: {
      id: adjustmentId,
      adminUserId,
      adminName,
      pairKey,
      userAId: userA.id,
      userAName: userA.name,
      userBId: userB.id,
      userBName: userB.name,
      mode: safeMode,
      amount,
      beforeTotal,
      afterTotal,
      note,
      createdAt: ts,
    },
  };
}

/**
 * GET /api/admin/intimacy/adjustments：审核中心「最近调整」（按时间倒序，before 游标翻页）。
 * 含审核员 / 双方昵称；用户被删后 LEFT JOIN 回退成空名字，审计行本身保留。
 */
export function listAdminIntimacyAdjustments(
  db: DB,
  options: { limit?: number; before?: number } = {},
): AdminIntimacyHistory {
  const rawLimit = Number(options.limit ?? ADMIN_INTIMACY_PAGE_SIZE);
  const limit = Number.isFinite(rawLimit)
    ? Math.max(1, Math.min(50, Math.floor(rawLimit)))
    : ADMIN_INTIMACY_PAGE_SIZE;
  const beforeRaw = Number(options.before);
  const before =
    Number.isFinite(beforeRaw) && beforeRaw > 0 ? Math.floor(beforeRaw) : null;
  const select = `SELECT ia.id, ia.admin_user_id, ad.name AS admin_name,
                         ia.pair_key, ia.user_a, ua.name AS user_a_name,
                         ia.user_b, ub.name AS user_b_name,
                         ia.mode, ia.amount, ia.before_total, ia.after_total,
                         ia.note, ia.created_at
                    FROM intimacy_adjustments ia
                    LEFT JOIN users ad ON ad.id = ia.admin_user_id
                    LEFT JOIN users ua ON ua.id = ia.user_a
                    LEFT JOIN users ub ON ub.id = ia.user_b`;
  const rows = (
    before === null
      ? db
          .prepare(`${select} ORDER BY ia.created_at DESC, ia.id DESC LIMIT ?`)
          .all(limit)
      : db
          .prepare(
            `${select} WHERE ia.created_at < ?
             ORDER BY ia.created_at DESC, ia.id DESC LIMIT ?`,
          )
          .all(before, limit)
  ) as unknown as AdminIntimacyAdjustmentRow[];
  const adjustments = rows.map(mapAdminIntimacyAdjustmentRow);
  const nextBefore =
    adjustments.length === limit
      ? adjustments[adjustments.length - 1].createdAt
      : undefined;
  return {
    adjustments,
    ...(nextBefore === undefined ? {} : { before: nextBefore }),
  };
}

/** GET /api/gifts/summary：我的余额 + 全部好友亲密度 + 最近礼物 + 收送总数。 */
export function getGiftSummary(
  db: DB,
  userId: string,
  now = Date.now(),
): GiftSummary {
  // 礼物面板和金币中心同口径：首次打开任一入口都会懒创建金币账户并发 50 新手礼，
  // 所以从没开过金币账户的人打开礼物面板也显示 50 余额（懒创建的正常副作用）。
  // getOrCreateCoinAccount 自带 BEGIN IMMEDIATE；getGiftSummary 只在 HTTP 路由里
  // 调用、不在任何事务里，因此安全（sendGift 的事务内绝不调它）。
  const account = getOrCreateCoinAccount(db, userId, now);
  const friends = listFriendIds(db, userId)
    .filter((friendId) => {
      const row = db
        .prepare("SELECT is_ai FROM users WHERE id = ?")
        .get(friendId) as any;
      return Boolean(row) && Number(row.is_ai) === 0;
    })
    .map((friendId) => giftFriendSnapshot(db, userId, friendId, now))
    .filter((friend): friend is GiftFriendIntimacy => friend !== null)
    .sort(
      (a, b) =>
        b.total - a.total ||
        (a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0),
    );

  const recent = (
    db
      .prepare(
        `${GIFT_SELECT}
          WHERE g.from_user_id = ? OR g.to_user_id = ?
          ORDER BY g.created_at DESC, g.id DESC
          LIMIT ?`,
      )
      .all(userId, userId, GIFT_RECENT_MAX) as unknown as GiftRow[]
  ).map((row) => giftRecordOf(db, userId, row));

  const countRow = db
    .prepare(
      `SELECT SUM(CASE WHEN from_user_id = ? THEN 1 ELSE 0 END) AS sent,
              SUM(CASE WHEN to_user_id = ? THEN 1 ELSE 0 END) AS received
         FROM gifts`,
    )
    .get(userId, userId) as any;

  // 今天（北京时间自然日）已经附赠出去的泡泡币合计；只统计 coin_amount > 0 的礼物。
  const sentCoinRow = db
    .prepare(
      `SELECT COALESCE(SUM(coin_amount), 0) AS total
         FROM gifts
        WHERE from_user_id = ? AND coin_amount > 0 AND created_at >= ?`,
    )
    .get(userId, coinDayStart(now)) as any;
  const coinSentToday = Math.max(0, Number(sentCoinRow?.total ?? 0));

  return {
    coinName: coinNameOrDefault(account?.coinName ?? ""),
    balance: account?.balance ?? 0,
    dailyCap: GIFT_DAILY_CAP,
    friends,
    recent,
    sentCount: Number(countRow?.sent ?? 0),
    receivedCount: Number(countRow?.received ?? 0),
    coinGiftMin: GIFT_COIN_MIN,
    coinGiftMax: GIFT_COIN_MAX,
    coinGiftDailyCap: GIFT_COIN_DAILY_CAP,
    coinSentToday,
    coinSentRemaining: Math.max(0, GIFT_COIN_DAILY_CAP - coinSentToday),
  };
}

/** GET /api/gifts/friends/:userId：和某个好友的亲密度 + 最近 10 件礼物（双向合并）。 */
export function getGiftFriendDetail(
  db: DB,
  userId: string,
  friendId: string,
  now = Date.now(),
): GiftFriendDetail {
  const friend = giftFriendSnapshot(db, userId, friendId, now);
  if (!friend) throw new AppError(400, "只能查看好友的亲密度");
  const rows = db
    .prepare(
      `${GIFT_SELECT}
        WHERE g.pair_key = ?
        ORDER BY g.created_at DESC, g.id DESC
        LIMIT ?`,
    )
    .all(giftPairKey(userId, friend.userId), GIFT_HISTORY_PAGE_SIZE) as unknown as GiftRow[];
  return {
    friend,
    records: rows.map((row) => giftRecordOf(db, userId, row)),
  };
}

/** sendGift 的返回值（HTTP 层拼 GiftSendResult 用）。 */
export type GiftSendOutcome = {
  /** 这条礼物记录（direction 固定 sent）。 */
  record: GiftRecord;
  /** 已写入单聊的 type:"gift" 消息。 */
  message: Message;
  /** 送出后这对好友的累计亲密度。 */
  total: number;
  /** 送出后「今天」在这对好友上累计增加的亲密度。 */
  todayGained: number;
  /** 送出后送礼人的余额。 */
  balance: number;
  /** 送礼人的金币名称。 */
  coinName: string;
  /** 本次实际附赠给收礼人的泡泡币；0 = 没有附赠。 */
  coinAmount: number;
  /**
   * 附赠后收礼人的余额；没有附赠 / 收礼人账户没动时 null。
   * 仅供 HTTP 层广播 coins:updated，不返回给客户端（契约 §4.2）。
   */
  recipientBalance: number | null;
};

/**
 * 送礼（唯一写入口，整笔在**一个** BEGIN IMMEDIATE 事务里）。
 *
 * 事务外完成全部校验（顺序见契约 §4.3 表格 1–10）+ getOrCreateDirectConversation；
 * 事务内只做：二次亲密度校验 → 附赠每日送出 / 收到上限 → 私有 spendCoinsInTx 扣礼物价
 * → 附赠转账（懒创建收礼人账户 + 双方 UPDATE + 两条 reason="friend_gift" 流水）
 * → INSERT gifts → upsert 亲密度 → 内联 INSERT 礼物消息。
 *
 * 第 7 个参数是**原始**附赠金额（选填，0 / 缺省 = 不附赠）：保留原始类型交给
 * shared.validateGiftCoinAmount 出文案，校验通过后再 normalize 成整数。老调用只传
 * 前 6 个参数，行为与引入附赠前完全一致。
 *
 * 关键约束：**事务里绝对不能调** createMessage / getOrCreateDirectConversation /
 * getCoinSummary / 导出的 spendCoins / awardCoins（它们各自 BEGIN IMMEDIATE，
 * 套在事务里会抛 "cannot start a transaction within a transaction"）。
 */
/**
 * 礼物成就 / 头像徽章用的只读统计（2026-11-30）。
 *
 * - 只聚合 `gifts` 表，不写库、不影响金币与亲密度；
 * - 徽章口径 = 该用户「收到最多」的那件礼物 + 次数（并列时取最近收到的更高优先级）。
 */
export function giftStatsForUser(db: DB, userId: string): {
  sent: number;
  received: number;
  topReceived: Array<{ giftId: string; count: number }>;
} {
  const sent =
    (db.prepare("SELECT COUNT(*) AS n FROM gifts WHERE from_user_id = ?").get(userId) as
      | { n: number }
      | undefined)?.n ?? 0;
  const received =
    (db.prepare("SELECT COUNT(*) AS n FROM gifts WHERE to_user_id = ?").get(userId) as
      | { n: number }
      | undefined)?.n ?? 0;
  const top = db
    .prepare(
      `SELECT gift_id AS giftId, COUNT(*) AS count
         FROM gifts WHERE to_user_id = ?
        GROUP BY gift_id
        ORDER BY count DESC, MAX(created_at) DESC
        LIMIT 3`,
    )
    .all(userId) as Array<{ giftId: string; count: number }>;
  return { sent, received, topReceived: top };
}

/** 批量取「收到最多的礼物」徽章：头像旁边显示别人送了他什么。 */
export function giftBadgesForUsers(
  db: DB,
  userIds: string[],
): Record<string, { count: number; giftId: string }> {
  const result: Record<string, { count: number; giftId: string }> = {};
  for (const id of userIds) {
    const row = db
      .prepare(
        `SELECT gift_id AS giftId, COUNT(*) AS count
           FROM gifts WHERE to_user_id = ?
          GROUP BY gift_id
          ORDER BY count DESC, MAX(created_at) DESC
          LIMIT 1`,
      )
      .get(id) as { giftId: string; count: number } | undefined;
    if (row) result[id] = { count: row.count, giftId: row.giftId };
  }
  return result;
}

export function sendGift(
  db: DB,
  fromUserId: string,
  toUserId: string,
  giftId: string,
  note: string,
  now = Date.now(),
  coinAmount: unknown = 0,
): GiftSendOutcome {
  const ts = Number.isFinite(now) ? Number(now) : Date.now();
  const targetId = typeof toUserId === "string" ? toUserId.trim() : "";

  // 1. 收礼人必填。
  if (!targetId) throw new AppError(400, "请选择要送礼物的好友");
  // 2. 礼物必须在目录里（服务端权威，价格 / 亲密度不信任客户端）。
  const gift = giftById(typeof giftId === "string" ? giftId.trim() : "");
  if (!gift) throw new AppError(400, "这个礼物不存在");
  // 3. 不能送给自己。
  if (targetId === fromUserId) throw new AppError(400, "不能给自己送礼物");
  // 4. 目标用户必须存在。
  const target = db
    .prepare("SELECT id, name, avatar_color, is_ai FROM users WHERE id = ?")
    .get(targetId) as any;
  if (!target) throw new AppError(404, "用户不存在");
  // 5. 系统 AI 账号不是真人，不能收礼物。
  if (Number(target.is_ai) === 1) {
    throw new AppError(400, "不能给 AI 助手送礼物");
  }
  // 6. 好友 = 有单聊会话（群成员不算好友）。
  if (!hasDirectConversation(db, fromUserId, targetId)) {
    throw new AppError(400, "只能给好友送礼物");
  }
  // 7. 双方都不能拉黑（双向判断：任意方向拉黑都不能互送）。
  if (isBlockedBetween(db, fromUserId, targetId)) {
    throw new AppError(403, "你们之间暂时无法互送礼物");
  }
  // 8. 祝福语（选填，≤30 字；清洗后存库）。
  const noteError = validateGiftNote(note);
  if (noteError) throw new AppError(400, noteError);
  const cleanNote = normalizeGiftNote(note);

  // 9. 附赠泡泡币（选填；1–GIFT_COIN_MAX 的整数，空 / 0 = 不附赠）。
  //    文案全部来自共享校验函数（契约 §五）；位置在祝福语之后、亲密度日上限之前。
  const coinError = validateGiftCoinAmount(coinAmount);
  if (coinError) throw new AppError(400, coinError);
  const giftCoin = normalizeGiftCoinAmount(coinAmount);

  // 10. 每对好友每天最多加 GIFT_DAILY_CAP 点亲密度：今天加满后不能再送。
  const pairKey = giftPairKey(fromUserId, targetId);
  const day = giftDayKey(ts);
  const gainedToday = readGiftDailyGained(db, pairKey, day);
  const remainingToday = Math.max(0, GIFT_DAILY_CAP - gainedToday);
  if (gift.intimacy > remainingToday) {
    if (remainingToday <= 0) {
      throw new AppError(400, "今天和 TA 的亲密度已经加满了，明天再送吧");
    }
    throw new AppError(
      400,
      `今天还能增加 ${remainingToday} 点亲密度，换一件小一点的礼物吧`,
    );
  }

  // 事务外把会话 / 备注 / 昵称全部查好（这些函数不能进事务）。
  const conversationId = getOrCreateDirectConversation(
    db,
    fromUserId,
    targetId,
  );
  const sender = db
    .prepare("SELECT name FROM users WHERE id = ?")
    .get(fromUserId) as any;
  const fromName = String(sender?.name ?? "");
  const toDisplayName =
    getRemark(db, fromUserId, targetId) ?? String(target.name ?? "");

  const giftRowId = `gift_${randomUUID()}`;
  const messageId = `m_${randomUUID()}`;
  const clientMsgId = `gift_${randomUUID()}`;
  const [userA, userB] = [fromUserId, targetId].sort();

  db.exec("BEGIN IMMEDIATE");
  try {
    // ── 并发兜底（事务内二次校验）────────────────────────────────────────
    // 事务外已经按 §3.3 第 9 条校验过一次（顺序 / 文案保持不变）；但两个并发送礼
    // 请求可能都通过了事务外校验，接着先后进入事务。这里在扣币前用纯 SQL 再读一次
    // 当日累计，保证任何时刻一对好友每天都不会超过 GIFT_DAILY_CAP。
    // （同一模块私有读函数，不嵌套事务；sendGift 仍在唯一一个 BEGIN IMMEDIATE 里。）
    const gainedInTx = readGiftDailyGained(db, pairKey, day);
    const remainingInTx = Math.max(0, GIFT_DAILY_CAP - gainedInTx);
    if (gift.intimacy > remainingInTx) {
      if (remainingInTx <= 0) {
        throw new AppError(400, "今天和 TA 的亲密度已经加满了，明天再送吧");
      }
      throw new AppError(
        400,
        `今天还能增加 ${remainingInTx} 点亲密度，换一件小一点的礼物吧`,
      );
    }

    // ── 附赠每日上限（契约 §4.4 第 2 步，先送出、后收到）────────────────────
    // 直接汇总 gifts.coin_amount（北京时间自然日），不写 / 不读 coin_daily
    // （附赠是好友互赠，不算任务收入，也不占今日赚币上限）。
    if (giftCoin > 0) {
      const coinDayAt = coinDayStart(ts);
      const coinSentToday = readGiftCoinSentSince(db, fromUserId, coinDayAt);
      if (coinSentToday + giftCoin > GIFT_COIN_DAILY_CAP) {
        throw new AppError(
          400,
          `今天最多赠送 ${GIFT_COIN_DAILY_CAP} 泡泡币，明天再来吧`,
        );
      }
      const coinReceivedToday = readGiftCoinReceivedSince(db, targetId, coinDayAt);
      if (coinReceivedToday + giftCoin > GIFT_COIN_DAILY_CAP) {
        throw new AppError(400, "对方今天收到的泡泡币已达上限，明天再送吧");
      }
    }

    // ── 1) 扣礼物价（进系统）：余额校验 402 / lifetime_spent / coin_transactions
    //     都在 spendCoinsInTx 里。
    ensureCoinAccountInTx(db, fromUserId, ts);
    const spent = spendCoinsInTx(
      db,
      fromUserId,
      {
        amount: gift.price,
        reason: GIFT_SEND_REASON,
        detail: `送出礼物「${gift.name}」给 ${toDisplayName}`,
        ref: `gift:${giftRowId}`,
      },
      ts,
    );
    let balance = spent.balance;
    let recipientBalance: number | null = null;

    // ── 2) 附赠转账：送礼人 → 收礼人（真实转账，和礼物价同一个事务，失败整笔回滚）
    if (giftCoin > 0) {
      // 收礼人账户懒创建（带 50 新手礼；事务回滚则账户和新手礼流水一起消失）。
      const receiverAccount = ensureCoinAccountInTx(db, targetId, ts);
      if (giftCoin > COIN_MAX_BALANCE - receiverAccount.balance) {
        throw new AppError(400, "对方金币余额已达上限，无法继续赠送");
      }
      // 扣完礼物价后余额不够附赠：N = 附赠 − 扣完礼物价后的余额（契约 §4.3 第 16 条）。
      const short = giftCoin - balance;
      if (short > 0) throw new AppError(402, `还差 ${short} 币，去赚一点再来`);

      balance -= giftCoin;
      db.prepare(
        `UPDATE coin_accounts
           SET balance = ?, lifetime_spent = lifetime_spent + ?, updated_at = ?
         WHERE user_id = ?`,
      ).run(balance, giftCoin, ts, fromUserId);
      db.prepare(
        `INSERT INTO coin_transactions
         (id, user_id, amount, balance_after, reason, detail, ref, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        `ctx_${randomUUID()}`,
        fromUserId,
        -giftCoin,
        balance,
        COIN_FRIEND_GIFT_REASON,
        `送礼附赠「${gift.name}」给 ${toDisplayName}`,
        `friend_gift:${giftRowId}`,
        ts,
      );

      recipientBalance = receiverAccount.balance + giftCoin;
      db.prepare(
        `UPDATE coin_accounts
           SET balance = ?, lifetime_earned = lifetime_earned + ?, updated_at = ?
         WHERE user_id = ?`,
      ).run(recipientBalance, giftCoin, ts, targetId);
      db.prepare(
        `INSERT INTO coin_transactions
         (id, user_id, amount, balance_after, reason, detail, ref, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        `ctx_${randomUUID()}`,
        targetId,
        giftCoin,
        recipientBalance,
        COIN_FRIEND_GIFT_REASON,
        `来自好友「${fromName}」的礼物附赠`,
        `friend_gift:${giftRowId}:received`,
        ts,
      );
    }

    const account = readCoinAccountRow(db, fromUserId);
    const coinName = coinNameOrDefault(account?.coinName ?? "");

    // ── 3) 礼物记录（message_id 先生成，省去回填）。
    db.prepare(
      `INSERT INTO gifts
       (id, pair_key, from_user_id, to_user_id, gift_id, price, intimacy,
        coin_amount, note, conversation_id, message_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      giftRowId,
      pairKey,
      fromUserId,
      targetId,
      gift.id,
      gift.price,
      gift.intimacy,
      giftCoin,
      cleanNote,
      conversationId,
      messageId,
      ts,
    );

    // ── 4) 亲密度累计：双向共用一个数，只增不减，封顶 INTIMACY_MAX_TOTAL。
    const existing = db
      .prepare("SELECT total FROM gift_intimacy WHERE pair_key = ?")
      .get(pairKey) as any;
    const total = Math.min(
      Math.max(0, Number(existing?.total ?? 0)) + gift.intimacy,
      INTIMACY_MAX_TOTAL,
    );
    if (existing) {
      db.prepare(
        "UPDATE gift_intimacy SET total = ?, updated_at = ? WHERE pair_key = ?",
      ).run(total, ts, pairKey);
    } else {
      db.prepare(
        `INSERT INTO gift_intimacy
         (pair_key, user_a, user_b, total, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      ).run(pairKey, userA, userB, total, ts, ts);
    }

    // ── 5) 当日累计（每日上限的依据）。
    db.prepare(
      `INSERT INTO gift_intimacy_daily (pair_key, day, gained, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(pair_key, day) DO UPDATE SET
         gained = gift_intimacy_daily.gained + excluded.gained,
         updated_at = excluded.updated_at`,
    ).run(pairKey, day, gift.intimacy, ts);

    // ── 6) 内联写礼物消息（照 createCallMessage：seq 自增 + 直接 INSERT；
    //     不能调 createMessage —— 它自己会 BEGIN IMMEDIATE）。
    const status = intimacyStatus(total);
    const content: GiftMessageContent = {
      giftId: gift.id,
      giftName: gift.name,
      emoji: gift.emoji,
      price: gift.price,
      intimacy: gift.intimacy,
      coinAmount: giftCoin,
      note: cleanNote,
      total,
      level: status.level,
      levelName: status.levelName,
      levelIcon: status.levelIcon,
    };
    const contentJson = JSON.stringify(content);
    const seqRow = db
      .prepare(
        "SELECT COALESCE(MAX(seq), 0) + 1 AS seq FROM messages WHERE conversation_id = ?",
      )
      .get(conversationId) as any;
    const seq = Number(seqRow.seq);
    db.prepare(
      `INSERT INTO messages
       (id, conversation_id, seq, sender_id, type, content, client_msg_id, created_at)
       VALUES (?, ?, ?, ?, 'gift', ?, ?, ?)`,
    ).run(
      messageId,
      conversationId,
      seq,
      fromUserId,
      contentJson,
      clientMsgId,
      ts,
    );

    db.exec("COMMIT");

    const record: GiftRecord = {
      id: giftRowId,
      giftId: gift.id,
      giftName: gift.name,
      emoji: gift.emoji,
      price: gift.price,
      intimacy: gift.intimacy,
      coinAmount: giftCoin,
      note: cleanNote,
      fromUserId,
      fromName,
      toUserId: targetId,
      toName: toDisplayName,
      direction: "sent",
      createdAt: ts,
    };
    const message: Message = {
      id: messageId,
      conversationId,
      seq,
      senderId: fromUserId,
      type: "gift",
      content: contentJson,
      createdAt: ts,
      clientMsgId,
    };
    return {
      record,
      message,
      total,
      todayGained: gainedToday + gift.intimacy,
      balance,
      coinName,
      coinAmount: giftCoin,
      recipientBalance,
    };
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
