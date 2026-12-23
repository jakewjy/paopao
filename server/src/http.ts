import { randomUUID } from "node:crypto";
import {
  createReadStream,
  existsSync,
  mkdirSync,
  readFileSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import path from "node:path";
import {
  brotliCompress as brotliCompressCb,
  constants as zlibConstants,
  gzip as gzipCb,
} from "node:zlib";
import {
  MESSAGE_BATCH_MAX,
  SCHEDULE_TICK_MS,
} from "../../shared/messages.ts";
import { sanitizeMoodNote } from "../../shared/moods.ts";
import {
  isRelationshipMode,
  type RelationshipMode,
} from "../../shared/relationships.ts";
import {
  HANDOVER_COPY,
  isHandoverReason,
} from "../../shared/relationshipHandover.ts";
import {
  MAX_ACCOUNT_MEDIA_BYTES,
  MAX_FILE_BYTES,
  MAX_FILE_SIZE_LABEL,
  SIGNED_DOWNLOAD_TTL_MS,
  UPLOAD_CHUNK_SIZE,
} from "../../shared/fileTransfer.ts";
import { STICKER_LIMITS } from "../../shared/stickers.ts";
import { MUSIC_LIMITS } from "../../shared/music.ts";
import { stripImageMetadataBytes } from "../../shared/imageMetadata.ts";
import {
  deviceLabelFromUserAgent,
  maskIp,
  requestIp,
  sanitizeDeviceLabel,
} from "./deviceInfo.ts";
import {
  MINIAPPS_LEADERBOARD_LIMIT,
  findMiniGame,
  type MiniGameRecordInput,
} from "../../shared/miniapps.ts";
import {
  AVATAR_NAME_MAX,
  COIN_ADMIN_GIFT_REASON,
  COIN_FRIEND_GIFT_REASON,
  COIN_GIFT_PAGE_SIZE,
  COIN_NAME_MAX,
  COIN_PET_COSMETIC_REASON,
  COIN_TX_PAGE_SIZE,
  coinReasonLabel,
  isCoinClientEvent,
  normalizeCoinCustomName,
  normalizeCoinGiftAmount,
  normalizeCoinGiftNote,
  validateCoinCustomName,
  validateCoinGiftAmount,
  validateCoinGiftNote,
} from "../../shared/coins.ts";
import {
  NEARBY_DEFAULT_RADIUS,
  isValidLatLng,
  isNearbyRadius,
  type LatLng,
} from "../../shared/nearby.ts";
import {
  ADMIN_INTIMACY_PAGE_SIZE,
  ADMIN_INTIMACY_PER_MINUTE,
  GIFT_SEND_PER_MINUTE,
} from "../../shared/gifts.ts";
import {
  beijingDayStart,
  festivalClaimRef,
  festivalTaskRef,
  festivalTuningProblem,
  type FestivalTuning,
} from "../../shared/festivals.ts";
import { getAdminUserStats } from "./adminStats.ts";
import {
  countAdminUsers,
  getAdminUserView,
  searchAdminUsers,
  temporaryPassword,
} from "./adminUsers.ts";
import { listAdminGroupMessages, listAdminGroups } from "./adminGroups.ts";
import { listAdminFestivals } from "./adminFestivals.ts";
import {
  signMediaDownloadToken,
  signToken,
  tokenFromRequest,
  verifyMediaDownloadToken,
  verifyTokenDetails,
} from "./auth.ts";
import { getRtcConfig } from "./rtc.ts";
import {
  addGroupMembers,
  addMomentComment,
  addReaction,
  cancelScheduledMessage,
  closePoll,
  createPollMessage,
  createScheduledMessage,
  deleteMessagesForMe,
  editMessage,
  flushDueScheduledMessages,
  forwardChatRecord,
  forwardMessages,
  getMessageById,
  listFavoriteMessages,
  listMessageEdits,
  listScheduledMessages,
  removeReaction,
  searchMessages,
  toggleFavoriteMessage,
  unvotePoll,
  votePoll,
  approveMoment,
  attachTranscripts,
  bindWithCode,
  type RelationshipUnbindReason,
  blockUser,
  canViewMoment,
  canViewSticker,
  checkInCoins,
  clearConversationHistory,
  clearUserMood,
  countModerationQueue,
  countPackStickers,
  countStickerPacks,
  countStickers,
  createAnnouncement,
  createCustomRelationshipMode,
  createGroup,
  createInvite,
  createMedia,
  createMessage,
  createMiniGameRecordCharged,
  countUnreadSystemMessages,
  evaluateMiniGameAchievements,
  listSystemMessages,
  markAllSystemMessagesRead,
  readCoinBalance,
  createMoment,
  createMomentGroup,
  createMomentMedia,
  createReminder,
  createRelationshipHandoverInvite,
  createSticker,
  createStickerPack,
  createUser,
  createUploadSession,
  deleteAccount,
  deleteCustomRelationshipMode,
  deleteMoment,
  deleteMomentAsAdmin,
  deleteMomentComment,
  deleteMomentGroup,
  deleteMomentMediaUpload,
  deletePushSubscriptionByEndpoint,
  deleteReminder,
  deleteRelationshipArchive,
  deleteStickerPack,
  deleteStickerRow,
  deleteUploadSession,
  findMessageByMediaId,
  getAvatarPath,
  getAdminUserCoinBalance,
  getBootstrap,
  getBindingById,
  awardCoins,
  getCoinSummary,
  getConversation,
  getConversationSummary,
  getCoupleState,
  getGroupInfo,
  getMedia,
  getMessages,
  getMessagesAfter,
  MESSAGE_PAGE_MAX,
  getMiniGameLeaderboard,
  getMiniGameOverview,
  getMiniGameReviewOverview,
  getMiniGameSocial,
  listMiniGameRecommendations,
  miniGameReviewInvite,
  upsertMiniGameReview,
  getMiniGameStats,
  getMiniGameTrialOverview,
  prepareMiniGameTrialClaim,
  getMomentAsAdmin,
  getMomentForUser,
  getMomentMedia,
  getMomentReviewRequired,
  getMomentSettings,
  getMomentsSummary,
  getNearbySettings,
  getPasswordHash,
  getPetCosmeticsState,
  getRelationshipState,
  getReminderCenter,
  getTranscript,
  getUploadSession,
  getOrCreateDirectConversation,
  getSticker,
  getStickerPack,
  getStickerSettings,
  getUserByPhone,
  bumpUserSessionEpoch,
  getUserById,
  clearUserMute,
  currentFestival,
  setFestivalTuning,
  getUserDisabled,
  setUserMuted,
  getUserSessionEpoch,
  createUserSession,
  getUserSession,
  isUserSessionActive,
  listUserSessions,
  touchUserSession,
  revokeUserSession,
  revokeUserSessionGroup,
  revokeOtherSessionGroups,
  listUserSessionGroups,
  hideConversationForUser,
  unhideConversationForUser,
  getUserMood,
  getUserMoodHistory,
  giftCoins,
  getGiftFriendDetail,
  getGiftSummary,
  giftStatsForUser,
  giftBadgesForUsers,
  giftFriendSnapshot,
  getAdminIntimacyPair,
  adjustAdminIntimacy,
  listAdminIntimacyAdjustments,
  sendGift,
  greetNearbyPerson,
  heartbeatCoins,
  isAdminUser,
  adminBroadcastMessage,
  hasBlocked,
  isMember,
  joinGroupAsAdmin,
  joinGroupByCode,
  leaveGroup,
  listConversations,
  listAdminCoinGifts,
  listCustomRelationshipModes,
  listMediaByOwner,
  listUploadChunks,
  listMomentGroups,
  listMomentMediaByOwner,
  listMomentViewerIds,
  listMoments,
  listMusicSongs,
  listBlockedUsers,
  listCoinTransactions,
  listModerationQueue,
  listNearbyPeople,
  listStickerPacks,
  listStickers,
  listRelationshipStates,
  listRelationshipArchives,
  listStickersByOwner,
  listUserMoments,
  logModerationBlock,
  markAllAnnouncementsRead,
  reorderStickerPacks,
  markAnnouncementRead,
  markMomentsSeen,
  markOnboardingSeen,
  markRead,
  markConversationUnread,
  markUploadCompleted,
  markReminderFired,
  MOMENT_LIMITS,
  openDb,
  peekHandoverCode,
  pruneOrphanMomentMedia,
  recallMessage,
  rejectMoment,
  renameGroup,
  report,
  reportAiAssistantUsage,
  reportMiniGameUsage,
  resolveReport,
  saveTranscript,
  savePetLook,
  ACTIVE_UPLOAD_WINDOW_MS,
  sumAccountStorageBytes,
  sumActiveUploadRemainingBytes,
  searchUserByPhone,
  setConversationMuted,
  setConversationPinned,
  setConversationPriority,
  setCoinNames,
  setFriendRemark,
  setMomentReviewRequired,
  setUserAvatar,
  setUserMood,
  setUserDisabled,
  setUserTesterOverride,
  setUserPassword,
  updateSticker,
  updateStickerPack,
  updateStickerSettings,
  toggleMomentLike,
  toPublicUser,
  unbind,
  unbindAllRelationships,
  unblockUser,
  unlockPetCosmetic,
  unlockMiniGame,
  updateMomentGroup,
  updateMomentSettings,
  updateNearbySettings,
  updateCustomRelationshipMode,
  updateRelationshipSettings,
  updateReminder,
  updateUserProfile,
  setUserPokeSuffix,
  getUserPokeOverrides,
  setUserPokeOverride,
  upsertPushSubscription,
  upsertUploadChunk,
} from "./db.ts";
import { getHotNews } from "./news.ts";
import type { DB } from "./db.ts";
import { AppError } from "./errors.ts";
import { isDemoCodeEnabled } from "./demoCode.ts";
import {
  broadcastCoinsSafe,
  broadcastCoinsSpent,
  grantCoinsSafe,
} from "./coins.ts";
import { grantCoupleBindReward } from "./coupleRewards.ts";
import {
  getLoveReport,
  getLoveSpace,
  saveLoveCheckin,
  startLoveQuiz,
  submitLoveQuizAnswers,
} from "./love.ts";
import { getPushPublicKey, isPushEnabled, sendTestPush } from "./push.ts";
import { sendPoke } from "./pokes.ts";
import { isAiAssistantUserId } from "../../shared/aiUser.ts";
import { POKE_OVERRIDE_PEER_MESSAGE } from "../../shared/pokes.ts";
import { handleAiRequest } from "./ai/routes.ts";
import { getAiUserStatus } from "./ai/userEngine.ts";
import { hasUsableAi } from "./ai/userConfig.ts";
import type { CompleteForUser } from "./ai/service.ts";
import {
  MEDIA_DIR_MODE,
  MEDIA_FILE_MODE,
  assertDiskSpaceForUpload,
  mergeChunksToMedia,
  removeUploadDir,
  sanitizeUploadName,
  startUploadCleanup,
  streamFile,
  uploadChunkPath,
  uploadTempDir,
  writeChunkToFile,
} from "./uploads.ts";
import {
  hashPasswordAsync,
  passwordProblem,
  verifyPasswordAsync,
} from "./password.ts";
import {
  PRESET_QUESTIONS,
  SECURITY_MAX_QUESTIONS,
  SECURITY_MIN_CUSTOM,
  SECURITY_MIN_PRESET,
  getSecurityMode,
  listSecurityQuestions,
  parseSecuritySet,
  saveSecuritySet,
  verifySecurityAnswers,
} from "./securityQuestions.ts";
import {
  consumeRecoveryCode,
  issueRecoveryCode,
  revokeRecoveryCodes,
} from "./recoveryCodes.ts";
import { AsrError, createAsr, type AsrService } from "./asr/index.ts";
import { parseWav } from "./asr/wav.ts";
import { ASR_DEFAULTS } from "./asr/types.ts";
import { moderateMedia, moderateText } from "./moderation.ts";
import {
  addAnonReply,
  anonWallStats,
  createAnonNote,
  getAnonNote,
  hideOwnAnonNote,
  listAnonNotes,
  pickAnonNote,
  reportAnonNote,
  toggleAnonLike,
} from "./anonymousWall.ts";
import { getDemoTrack } from "./demoMusic.ts";
import {
  createLinkPreview,
  isSafeHttpUrl,
  type LinkPreviewProvider,
} from "./linkPreview.ts";
import { resolvePublicAddresses } from "./safeFetch.ts";
import {
  createGeoProvider,
  isValidCoordinate,
  type GeoProvider,
} from "./geo.ts";
import { Realtime } from "./realtime.ts";
import {
  createStickerSearch,
  isBlockedStickerQuery,
  normalizeStickerQuery,
  type StickerSearchProvider,
} from "./stickerSearch.ts";
import type {
  RelationshipState,
  StickerPackRecord,
  StickerRecord,
} from "./types.ts";

type Options = {
  dbPath: string;
  staticDir?: string;
  mediaDir?: string;
  /** 项目根目录，用于定位原生语音识别组件；默认 process.cwd() */
  rootDir?: string;
  /** 测试用：直接注入语音识别服务 */
  asr?: AsrService;
  /** 测试用：直接注入网络表情搜索服务 */
  stickerSearch?: StickerSearchProvider;
  /** 测试用：直接注入链接预览服务（避免测试访问外网） */
  linkPreview?: LinkPreviewProvider;
  /** 测试用：直接注入坐标反查服务（避免测试访问外网） */
  geo?: GeoProvider;
  /**
   * 测试用：注入「当前时间」。只有恋爱空间接口用到（打卡跨天 / 报告最近 30 天），
   * 生产路径不传，走 Date.now()。其余接口的时间口径保持原样，避免影响现有行为。
   */
  now?: () => number;
  /**
   * 测试用：注入「泡泡 AI 助手」闲聊用的模型调用（默认走真实 AI）。
   * 生产路径不传，不影响现有 AI 行为。
   */
  aiUserComplete?: CompleteForUser;
  /** 测试用：覆盖固定验证码开关；生产默认关闭。 */
  demoCodeEnabled?: boolean;
};

type App = {
  server: Server;
  db: DB;
  realtime: Realtime;
  asr: AsrService;
};

const MAX_BODY = 1024 * 1024;
const MAX_MEDIA = 60 * 1024 * 1024;
const MAX_AVATAR = 10 * 1024 * 1024;

const STICKER_MIME_EXT: Record<string, string> = {
  "image/png": "png",
  "image/webp": "webp",
  "image/jpeg": "jpg",
};

/** Search stickers may be animated GIFs, unlike canvas-generated uploads. */
const IMPORT_STICKER_EXT: Record<string, string> = {
  ...STICKER_MIME_EXT,
  "image/gif": "gif",
};

const MIME_EXT: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
  "audio/webm": "webm",
  "audio/ogg": "ogg",
  "audio/mp4": "m4a",
  "audio/mpeg": "mp3",
  "audio/wav": "wav",
};

/** 常见扩展名 → Content-Type；未知扩展名回退 application/octet-stream。 */
const FILE_MIME: Record<string, string> = {
  pdf: "application/pdf",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ppt: "application/vnd.ms-powerpoint",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  wps: "application/vnd.kingsoft.wps",
  et: "application/vnd.kingsoft.et",
  dps: "application/vnd.kingsoft.dps",
  pages: "application/vnd.apple.pages",
  numbers: "application/vnd.apple.numbers",
  key: "application/vnd.apple.keynote",
  odt: "application/vnd.oasis.opendocument.text",
  ods: "application/vnd.oasis.opendocument.spreadsheet",
  odp: "application/vnd.oasis.opendocument.presentation",
  rtf: "application/rtf",
  ofd: "application/ofd",
  epub: "application/epub+zip",
  mobi: "application/x-mobipocket-ebook",
  azw3: "application/vnd.amazon.ebook",
  txt: "text/plain",
  md: "text/markdown",
  markdown: "text/markdown",
  csv: "text/csv",
  tsv: "text/tab-separated-values",
  json: "application/json",
  xml: "application/xml",
  yaml: "text/yaml",
  yml: "text/yaml",
  log: "text/plain",
  ini: "text/plain",
  conf: "text/plain",
  zip: "application/zip",
  rar: "application/vnd.rar",
  "7z": "application/x-7z-compressed",
  tar: "application/x-tar",
  gz: "application/gzip",
  tgz: "application/gzip",
  bz2: "application/x-bzip2",
  xz: "application/x-xz",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  m4a: "audio/mp4",
  aac: "audio/aac",
  flac: "audio/flac",
  ogg: "audio/ogg",
  opus: "audio/opus",
  amr: "audio/amr",
  mp4: "video/mp4",
  mov: "video/quicktime",
  m4v: "video/x-m4v",
  avi: "video/x-msvideo",
  mkv: "video/x-matroska",
  webm: "video/webm",
  mpg: "video/mpeg",
  mpeg: "video/mpeg",
  "3gp": "video/3gpp",
  heic: "image/heic",
  heif: "image/heif",
  bmp: "image/bmp",
  tiff: "image/tiff",
  tif: "image/tiff",
  ico: "image/x-icon",
  svg: "image/svg+xml",
  js: "text/javascript",
  mjs: "text/javascript",
  jsx: "text/javascript",
  ts: "text/typescript",
  tsx: "text/typescript",
  py: "text/x-python",
  java: "text/x-java-source",
  c: "text/x-c",
  cpp: "text/x-c++",
  h: "text/x-c",
  hpp: "text/x-c++",
  go: "text/x-go",
  rs: "text/x-rust",
  php: "text/plain",
  rb: "text/x-ruby",
  swift: "text/x-swift",
  kt: "text/x-kotlin",
  kts: "text/x-kotlin",
  sql: "application/sql",
  html: "text/html",
  htm: "text/html",
  css: "text/css",
  scss: "text/x-scss",
  sh: "application/x-sh",
  apk: "application/vnd.android.package-archive",
  jar: "application/java-archive",
  // 可执行文件与安装包：以前这些是被拦截的，现在照样收；给上真实 Content-Type
  // 能让 Windows / macOS 下载后直接认出文件类型（Content-Disposition 仍是 attachment）。
  exe: "application/vnd.microsoft.portable-executable",
  msi: "application/x-msi",
  msix: "application/msix",
  appx: "application/appx",
  msp: "application/x-msi",
  dll: "application/vnd.microsoft.portable-executable",
  sys: "application/octet-stream",
  scr: "application/vnd.microsoft.portable-executable",
  bat: "text/plain",
  cmd: "text/plain",
  ps1: "text/plain",
  psm1: "text/plain",
  psd1: "text/plain",
  vbs: "text/plain",
  reg: "text/plain",
  dmg: "application/x-apple-diskimage",
  pkg: "application/vnd.apple.installer+xml",
  mpkg: "application/vnd.apple.installer+xml",
  deb: "application/vnd.debian.binary-package",
  rpm: "application/x-rpm",
  appimage: "application/x-executable",
  snap: "application/vnd.snap",
  flatpak: "application/vnd.flatpak",
  ipa: "application/octet-stream",
  aab: "application/octet-stream",
  crx: "application/x-chrome-extension",
  xpi: "application/x-xpinstall",
  whl: "application/zip",
  // 冷门但常被当文件传的格式
  avif: "image/avif",
  jxl: "image/jxl",
  m4b: "audio/mp4",
  aiff: "audio/aiff",
  mid: "audio/midi",
  midi: "audio/midi",
  wma: "audio/x-ms-wma",
  flv: "video/x-flv",
  wmv: "video/x-ms-wmv",
  djvu: "image/vnd.djvu",
  chm: "application/vnd.ms-htmlhelp",
  xps: "application/oxps",
  psd: "image/vnd.adobe.photoshop",
  ai: "application/postscript",
  sketch: "application/octet-stream",
  fig: "application/octet-stream",
  blend: "application/x-blender",
  obj: "model/obj",
  stl: "model/stl",
  "3mf": "model/3mf",
  glb: "model/gltf-binary",
  gltf: "model/gltf+json",
  "7zz": "application/x-7z-compressed",
  lz4: "application/x-lz4",
  zst: "application/zstd",
  iso: "application/x-iso9660-image",
  img: "application/octet-stream",
  vmdk: "application/octet-stream",
  sqlite: "application/vnd.sqlite3",
  db: "application/vnd.sqlite3",
  plist: "application/x-plist",
};

/** 朋友圈视频上传支持这三种容器；时长由客户端读取，服务端做上限校验。 */
const MOMENT_VIDEO_EXT: Record<string, string> = {
  "video/mp4": "mp4",
  "video/quicktime": "mov",
  "video/webm": "webm",
};

function looksLikeVideo(mime: string, buffer: Buffer): boolean {
  if (buffer.length < 12) return false;
  if (mime === "video/mp4" || mime === "video/quicktime") {
    return buffer.subarray(4, 8).toString() === "ftyp";
  }
  if (mime === "video/webm") {
    return buffer.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]));
  }
  return false;
}

function safeVideoDuration(value: number): boolean {
  return Number.isFinite(value) && value > 0 && value <= MOMENT_LIMITS.videoMaxDuration + 5;
}

/**
 * 从文件名里取小写扩展名。
 *
 * 上限 32 而不是常见的 3~12：冷门格式的扩展名可以很长（例如 `.xcodeproj`、
 * `.msixbundle`、`.tar.lz4`、`.sublime-workspace`），截断就会退化成
 * `application/octet-stream` + 落盘 `.bin`，大文件下载时文件名也跟着变形。
 * 只允许字母/数字/`_`/`-`，避免扩展名里混进路径分隔符。
 */
function fileExtensionOf(name: string): string {
  const match = /\.([a-z0-9_-]{1,32})$/i.exec(name.trim());
  return match ? match[1].toLowerCase() : "";
}

function normalizeMime(value: string | undefined): string {
  return (value ?? "").split(";")[0].trim().toLowerCase();
}

function looksLikeMime(mime: string, buffer: Buffer): boolean {
  if (buffer.length < 12) return false;
  if (mime === "image/jpeg") return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  if (mime === "image/png") return buffer.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  if (mime === "image/gif") return buffer.subarray(0, 4).toString() === "GIF8";
  if (mime === "image/webp") {
    return buffer.subarray(0, 4).toString() === "RIFF" && buffer.subarray(8, 12).toString() === "WEBP";
  }
  if (mime === "audio/webm") return buffer.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]));
  if (mime === "audio/ogg") return buffer.subarray(0, 4).toString() === "OggS";
  if (mime === "audio/mp4") return buffer.subarray(4, 8).toString() === "ftyp";
  if (mime === "audio/wav") {
    return buffer.subarray(0, 4).toString() === "RIFF" && buffer.subarray(8, 12).toString() === "WAVE";
  }
  if (mime === "audio/mpeg") {
    return buffer.subarray(0, 3).toString() === "ID3" || (buffer[0] === 0xff && (buffer[1] & 0xe0) === 0xe0);
  }
  return false;
}

function json(
  res: ServerResponse,
  status: number,
  body: unknown,
  headers?: Record<string, string>,
): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Content-Length": Buffer.byteLength(payload),
    ...headers,
  });
  res.end(payload);
}

function errorJson(res: ServerResponse, error: unknown): void {
  if (error instanceof AppError) {
    json(res, error.status, { error: error.message });
    return;
  }
  if (error instanceof AsrError) {
    json(res, error.status, { error: error.message, code: error.code });
    return;
  }
  console.error(error);
  json(res, 500, { error: "服务器开小差了，请稍后再试" });
}

function stickerJson(sticker: StickerRecord): {
  id: string;
  name: string;
  url: string;
  createdAt: number;
  packId: string | null;
} {
  return {
    id: sticker.id,
    name: sticker.name,
    url: `/api/stickers/${encodeURIComponent(sticker.id)}/file`,
    createdAt: sticker.createdAt,
    packId: sticker.packId ?? null,
  };
}

function stickerPackJson(pack: StickerPackRecord): {
  id: string;
  name: string;
  coverStickerId: string | null;
  sortOrder: number;
  createdAt: number;
  updatedAt: number;
} {
  return {
    id: pack.id,
    name: pack.name,
    coverStickerId: pack.coverStickerId,
    sortOrder: pack.sortOrder,
    createdAt: pack.createdAt,
    updatedAt: pack.updatedAt,
  };
}

/** Validate and trim a user-facing pack name using code points, not UTF-16. */
function normalizeStickerPackName(raw: unknown): string {
  const name = [...String(raw ?? "").replace(/\s+/g, " ").trim()]
    .slice(0, STICKER_LIMITS.packNameMax)
    .join("");
  if (!name) throw new AppError(400, "表情包名称不能为空");
  return name;
}

async function readBody(req: IncomingMessage): Promise<any> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(new AppError(413, "请求体过大"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (!chunks.length) {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        // `null`/字符串/数字也是合法 JSON，但接口一律按对象取字段；
        // 统一成 {}，让后续校验返回 400，而不是在 `body.phone` 上抛 500。
        resolve(parsed && typeof parsed === "object" ? parsed : {});
      } catch {
        reject(new AppError(400, "请求格式不正确"));
      }
    });
    req.on("error", reject);
  });
}

// 浏览器推送订阅的参数上限：endpoint 是推送服务分配的地址，两个密钥都是 base64url。
const PUSH_ENDPOINT_MAX = 2048;
const PUSH_P256DH_MAX = 256;
const PUSH_AUTH_MAX = 128;

/**
 * 校验 POST /api/push/subscribe 的 body，返回可直接落库的订阅。
 * endpoint 必须是 https：http 端点浏览器根本不会签发，收下来只会让服务端
 * 白发明文请求；密钥做长度 + base64url 字符集校验，挡住随手拼的假订阅。
 */
/** 日志脱敏：管理员操作日志里不写完整手机号（同机用户 / 日志外发时都能看到）。 */
function maskPhone(phone: unknown): string {
  const value = String(phone ?? "");
  return /^1\d{10}$/.test(value) ? `${value.slice(0, 3)}****${value.slice(-4)}` : value;
}

function parsePushSubscription(body: any): {
  endpoint: string;
  keys: { p256dh: string; auth: string };
} {
  const endpoint = typeof body?.endpoint === "string" ? body.endpoint.trim() : "";
  const keys = body?.keys && typeof body.keys === "object" ? body.keys : {};
  const p256dh = typeof keys.p256dh === "string" ? keys.p256dh.trim() : "";
  const auth = typeof keys.auth === "string" ? keys.auth.trim() : "";
  if (!endpoint) throw new AppError(400, "缺少推送订阅地址");
  if (endpoint.length > PUSH_ENDPOINT_MAX) {
    throw new AppError(400, "推送订阅地址过长");
  }
  let parsed: URL;
  try {
    parsed = new URL(endpoint);
  } catch {
    throw new AppError(400, "推送订阅地址格式不正确");
  }
  if (parsed.protocol !== "https:") {
    throw new AppError(400, "推送订阅地址必须是 https");
  }
  // 2026-11-30 加固：只允许 443，且解析后必须是公网地址 ——
  // 否则订阅端点可以指向任意 HTTPS 地址，服务端发推送时就变成了替人打内网的跳板。
  if (parsed.port && parsed.port !== "443") {
    throw new AppError(400, "推送订阅地址端口不正确");
  }
  if (!p256dh || !auth) throw new AppError(400, "推送订阅密钥不完整");
  if (p256dh.length > PUSH_P256DH_MAX || auth.length > PUSH_AUTH_MAX) {
    throw new AppError(400, "推送订阅密钥格式不正确");
  }
  if (!/^[A-Za-z0-9_-]+$/.test(p256dh) || !/^[A-Za-z0-9_-]+$/.test(auth)) {
    throw new AppError(400, "推送订阅密钥格式不正确");
  }
  return { endpoint, keys: { p256dh, auth } };
}

/**
 * 订阅前的完整校验：在 parsePushSubscription 的基础上，把端点域名解析一遍，
 * 解析失败或解析出内网地址一律拒绝（fail closed），挡住「把服务器当 SSRF 跳板」。
 */
type PushEndpointValidator = (hostname: string) => Promise<void>;
let pushEndpointValidator: PushEndpointValidator = async (hostname) => {
  await resolvePublicAddresses(hostname);
};

/** 测试钩子：离线测试里替换掉真实 DNS 校验（push.test.ts 用假域名做订阅夹具）。 */
export function __setPushEndpointValidatorForTests(
  validator: PushEndpointValidator | null,
): void {
  pushEndpointValidator =
    validator ?? (async (hostname) => {
      await resolvePublicAddresses(hostname);
    });
}

async function validatePushEndpoint(body: any): Promise<{
  endpoint: string;
  keys: { p256dh: string; auth: string };
}> {
  const subscription = parsePushSubscription(body);
  const parsed = new URL(subscription.endpoint);
  try {
    await pushEndpointValidator(parsed.hostname);
  } catch {
    throw new AppError(400, "推送订阅地址不可用");
  }
  return subscription;
}

async function readRawBody(
  req: IncomingMessage,
  maxBytes: number,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new AppError(413, "文件过大"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

/**
 * Reads a binary body up to `maxBytes`. Unlike readRawBody, an oversized
 * request is drained instead of destroying the socket, so the client still
 * receives a readable 413 instead of a bare network error.
 */
async function readLimitedBody(
  req: IncomingMessage,
  maxBytes: number,
  errorMessage: string,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    let size = 0;
    let tooLarge = false;
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (tooLarge) return;
      if (size > maxBytes) {
        tooLarge = true;
        chunks.length = 0;
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (tooLarge) reject(new AppError(413, errorMessage));
      else resolve(Buffer.concat(chunks));
    });
    req.on("error", reject);
  });
}

function contentType(file: string): string {
  const ext = path.extname(file).toLowerCase();
  switch (ext) {
    case ".html":
      return "text/html; charset=utf-8";
    case ".js":
      return "text/javascript; charset=utf-8";
    case ".css":
      return "text/css; charset=utf-8";
    case ".json":
      return "application/json; charset=utf-8";
    // robots.txt / sitemap.xml 这类爬虫文件要给正确的 text/* 类型；
    // 回成 application/octet-stream 有些爬虫会直接当二进制跳过。
    case ".txt":
      return "text/plain; charset=utf-8";
    case ".xml":
      return "application/xml; charset=utf-8";
    // PWA 安装清单：浏览器只认 application/manifest+json（或 application/json），
    // 落到 application/octet-stream 会直接判定「manifest 无效」，安装入口就不出现。
    case ".webmanifest":
      return "application/manifest+json; charset=utf-8";
    case ".svg":
      return "image/svg+xml";
    case ".png":
      return "image/png";
    case ".jpg":
    case ".jpeg":
      return "image/jpeg";
    case ".webp":
      return "image/webp";
    case ".ico":
      return "image/x-icon";
    case ".woff2":
      return "font/woff2";
    default:
      return "application/octet-stream";
  }
}

/**
 * 静态资源压缩：登录页要下载的 JS/CSS 未压缩约 580KB；
 * brotli 后约 110KB、gzip 后约 130KB —— 手机弱网下这是首屏快慢的关键。
 *
 * 优先读构建时写好的 `.br` / `.gz`（零 CPU 开销）；文件被 watch 重建后
 * 预压缩版本过期，就在运行期压缩一次并缓存，保证不会发出旧内容。
 */
type StaticCompressed = {
  key: string;
  br: Buffer | null;
  gzip: Buffer | null;
};

const STATIC_COMPRESS_CACHE_MAX = 24;
const staticCompressedCache = new Map<string, StaticCompressed>();

function brotliAsync(source: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    brotliCompressCb(
      source,
      {
        params: {
          [zlibConstants.BROTLI_PARAM_QUALITY]: 9,
          [zlibConstants.BROTLI_PARAM_SIZE_HINT]: source.length,
        },
      },
      (error, result) => {
        if (error) reject(error);
        else resolve(result);
      },
    );
  });
}

function gzipAsync(source: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    gzipCb(source, { level: 9 }, (error, result) => {
      if (error) reject(error);
      else resolve(result);
    });
  });
}

/** 读 Accept-Encoding 里某个编码的 q 值；没写 q 视为 1，没出现返回 -1。 */
function encodingQuality(header: string, coding: string): number {
  let found = -1;
  for (const part of header.split(",")) {
    const pieces = part.trim().toLowerCase().split(";");
    const name = pieces[0]?.trim();
    if (!name || name !== coding) continue;
    let quality = 1;
    for (const param of pieces.slice(1)) {
      const match = param.trim().match(/^q\s*=\s*([0-9.]+)$/);
      if (!match) continue;
      const parsed = Number(match[1]);
      quality = Number.isFinite(parsed) ? Math.min(Math.max(parsed, 0), 1) : 0;
    }
    found = quality;
  }
  return found;
}

function acceptsEncoding(
  header: string | undefined,
  coding: "br" | "gzip",
): boolean {
  if (!header) return false;
  const quality = encodingQuality(header, coding);
  if (quality >= 0) return quality > 0;
  // `Accept-Encoding: *` 表示除显式 q=0 的编码外都接受。
  return encodingQuality(header, "*") > 0;
}

function isCompressibleType(type: string): boolean {
  return /^(?:text\/|application\/(?:javascript|json|xml)|image\/svg\+xml)/.test(
    type,
  );
}

async function compressedStatic(
  target: string,
  sourceStat: { mtimeMs: number; size: number },
  encoding: "br" | "gzip",
): Promise<{ buffer: Buffer } | null> {
  const variant = `${target}.${encoding}`;
  try {
    const variantStat = statSync(variant);
    if (
      variantStat.isFile() &&
      variantStat.size > 0 &&
      variantStat.size < sourceStat.size &&
      variantStat.mtimeMs >= sourceStat.mtimeMs
    ) {
      return { buffer: await readFile(variant) };
    }
  } catch {
    // 没有预压缩文件（或 watch 刚重建过），走下面的运行期压缩。
  }

  const key = `${sourceStat.mtimeMs}:${sourceStat.size}`;
  const cached = staticCompressedCache.get(target);
  if (cached?.key === key) {
    const buffer = encoding === "br" ? cached.br : cached.gzip;
    return buffer ? { buffer } : null;
  }

  try {
    const source = await readFile(target);
    const [brotli, gzip] = await Promise.all([
      brotliAsync(source),
      gzipAsync(source),
    ]);
    const entry: StaticCompressed = {
      key,
      br: brotli.length < source.length ? brotli : null,
      gzip: gzip.length < source.length ? gzip : null,
    };
    staticCompressedCache.set(target, entry);
    while (staticCompressedCache.size > STATIC_COMPRESS_CACHE_MAX) {
      const oldest = staticCompressedCache.keys().next().value;
      if (!oldest) break;
      staticCompressedCache.delete(oldest);
    }
    const buffer = encoding === "br" ? entry.br : entry.gzip;
    return buffer ? { buffer } : null;
  } catch {
    return null;
  }
}

async function serveStatic(
  req: IncomingMessage,
  res: ServerResponse,
  staticDir: string,
  pathname: string,
): Promise<boolean> {
  // AI 助手 3D 角色页（/paopao-avatar/）要被同源 iframe 嵌入：只放宽这一棵路径的
  // 防嵌套策略，App 其它页面仍然 X-Frame-Options: DENY / frame-ancestors 'none'。
  if (pathname.startsWith("/paopao-avatar/")) {
    res.removeHeader("X-Frame-Options");
    res.setHeader("X-Frame-Options", "SAMEORIGIN");
    res.setHeader(
      "Content-Security-Policy",
      "frame-ancestors 'self'; base-uri 'self'; form-action 'self'",
    );
  }
  const index = path.join(staticDir, "index.html");
  if (!existsSync(index)) return false;

  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Bad path");
    return true;
  }

  const root = path.resolve(staticDir);
  const relative = decoded === "/" ? "index.html" : decoded.replace(/^\/+/, "");
  const candidate = path.resolve(root, relative);
  const insideRoot =
    candidate === root || candidate.startsWith(`${root}${path.sep}`);
  const isFile =
    insideRoot && existsSync(candidate) && statSync(candidate).isFile();

  // 部署会换掉 chunk-<hash> 文件名。旧页面在部署瞬间仍会请求上一版的资源，
  // 以前这里会回退成 index.html（200 + HTML），浏览器把 HTML 当 ES module
  // 执行失败，页面卡在「聊天主界面没有加载成功」。assets/ 和 icons/ 下缺失的
  // 文件必须 404，前端才能走明确的重试 / 刷新；真正的页面导航（无扩展名的
  // 路径）才回退到 index.html。
  let target: string;
  if (isFile) {
    target = candidate;
  } else if (
    /^(?:assets|icons)\//.test(relative) ||
    // 带扩展名的静态文件缺失时不能回退成 index.html：浏览器 / 爬虫会把 HTML
    // 当成 ico / txt / xml 解析（favicon 报错、robots.txt 变成网页）。
    // 真正的页面导航（无扩展名的路径）才回退到 SPA 入口。
    /\.[A-Za-z0-9]{1,10}$/.test(relative)
  ) {
    res.writeHead(404, {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
    });
    res.end("Not found");
    return true;
  } else {
    target = path.join(root, "index.html");
  }

  let stat;
  try {
    stat = statSync(target);
  } catch {
    return false;
  }

  // ?v= 版本号 / chunk-<hash> 都是内容寻址的：内容变了 URL 就变，
  // 可以放心长期缓存；没版本号的入口文件仍然 no-cache。
  //
  // 图标和 manifest 也必须走 no-cache：它们的路径固定（/icons/*.png、
  // /manifest.webmanifest），换图标时文件名不变。2026-11-12 把图标换成
  // 「双泡」后 iPhone 主屏幕还是旧「心泡」，根因之一就是这里给它们发了
  // max-age=86400 + stale-while-revalidate=604800 —— 客户端一天内根本不会
  // 回源，回源后也还可能继续吃 7 天 stale。现在构建会给图标 URL 注入
  // ?v=<内容哈希>（scripts/pwa-icon-version.mjs），带版本号的仍 immutable 长缓存；
  // 没带版本号的一律每次校验，避免以后再出现「换了但用户看不到」。
  //
  // 注意 ?v= 只对「内容寻址」的 assets/ 与 icons/ 生效：以前是「任何静态文件
  // 带 ?v= 就 immutable」，万一有人给 /sw.js 这种可变文件加了 ?v=，它就会
  // 一年不更新、连收都收不回来。可变文件（sw.js、manifest、favicon.ico…）
  // 就算带 ?v= 也仍然 no-cache。
  const versioned =
    /(?:^|\/)chunk-[A-Za-z0-9]+\./.test(relative) ||
    (/[?&]v=/.test(req.url ?? "") && /^(?:assets|icons)\//.test(relative));

  const type = contentType(target);
  const isHtml = target.endsWith("index.html");
  const cacheControl = isHtml
    ? // 入口 HTML 给 CDN 一个很短的 s-maxage：Cloudflare 后台用 Cache Rule
      // 把 / 设为可缓存（Edge TTL 30s）后，边缘就能直接回 HTML 壳，不用每次
      // 跨洋回源；浏览器端 max-age=0，每次仍会校验。没配 Cache Rule 时，
      // 行为和原来的 no-store 一样——每次拿最新版本号。
      "public, max-age=0, s-maxage=30, stale-while-revalidate=60"
    : versioned
      ? "public, max-age=31536000, immutable"
      : "no-cache";

  // 没版本号的文件用 ETag / Last-Modified 支持条件请求（304），
  // 部署后第一次回源之后，热缓存回访就不用再传一遍内容。
  const etag = `"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`;
  const lastModified = new Date(
    Math.floor(stat.mtimeMs / 1000) * 1000,
  ).toUTCString();

  const headers: Record<string, string | number> = {
    "Content-Type": type,
    "Cache-Control": cacheControl,
    "ETag": etag,
    "Last-Modified": lastModified,
    // 同一个 URL 会因为 Accept-Encoding 返回不同字节，代理缓存必须分开存。
    "Vary": "Origin, Accept-Encoding",
  };

  const ifNoneMatch = req.headers["if-none-match"];
  const ifModifiedSince = req.headers["if-modified-since"];
  const etagMatched =
    typeof ifNoneMatch === "string" &&
    ifNoneMatch.split(",").some((tag) => {
      const value = tag.trim();
      return value === "*" || value === etag || value === `W/${etag}`;
    });
  const modifiedSince =
    !etagMatched &&
    typeof ifModifiedSince === "string" &&
    Number.isFinite(Date.parse(ifModifiedSince)) &&
    Math.floor(stat.mtimeMs / 1000) * 1000 <= Date.parse(ifModifiedSince);
  if (etagMatched || modifiedSince) {
    res.writeHead(304, headers);
    res.end();
    return true;
  }

  const acceptEncoding = req.headers["accept-encoding"];
  const encoding =
    isCompressibleType(type) && stat.size >= 1024
      ? acceptsEncoding(acceptEncoding, "br")
        ? "br"
        : acceptsEncoding(acceptEncoding, "gzip")
          ? "gzip"
          : null
      : null;

  const compressed = encoding
    ? await compressedStatic(target, stat, encoding)
    : null;

  if (encoding && compressed) {
    headers["Content-Encoding"] = encoding;
    headers["Content-Length"] = compressed.buffer.length;
    res.writeHead(200, headers);
    if (req.method === "HEAD") {
      res.end();
      return true;
    }
    res.end(compressed.buffer);
    return true;
  }

  // 客户端不支持压缩，或压缩后没有变小：发原文件。
  headers["Content-Length"] = stat.size;
  res.writeHead(200, headers);
  if (req.method === "HEAD") {
    res.end();
    return true;
  }
  createReadStream(target).pipe(res);
  return true;
}

type BuildInfo = { id: string; builtAt?: string };

let buildInfoCache: { key: string; value: BuildInfo | null } | null = null;

/**
 * 读取构建时写下的 dist/build.json（版本号 + 构建时间）。
 * 用 mtime 做缓存，重建后不用重启服务端就能拿到新版本号。
 */
function readBuildInfo(staticDir: string): BuildInfo | null {
  const file = path.join(staticDir, "build.json");
  try {
    const stat = statSync(file);
    const key = `${stat.mtimeMs}:${stat.size}`;
    if (buildInfoCache?.key === key) return buildInfoCache.value;
    const parsed = JSON.parse(readFileSync(file, "utf8")) as BuildInfo;
    const value = typeof parsed.id === "string" && parsed.id ? parsed : null;
    buildInfoCache = { key, value };
    return value;
  } catch {
    return null;
  }
}

function serveAvatar(
  req: IncomingMessage,
  res: ServerResponse,
  db: DB,
  userId: string,
): void {
  const filePath = getAvatarPath(db, userId);
  if (!filePath || !existsSync(filePath)) {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Avatar not found");
    return;
  }
  const stat = statSync(filePath);
  res.writeHead(200, {
    "Content-Type": contentType(filePath),
    "Content-Length": stat.size,
    "Cache-Control": "public, max-age=3600",
  });
  if (req.method === "HEAD") {
    res.end();
    return;
  }
  createReadStream(filePath).pipe(res);
}

type RateLimiter = (key: string, limit: number, windowMs: number) => boolean;

/** 登录和「修改密码」共用同一份失败计数，避免从改密接口绕过登录限流。 */
type PasswordGuard = {
  blocked: (phone: string) => boolean;
  record: (phone: string) => void;
  clear: (phone: string) => void;
};

/**
 * 没设置密码的演示账号 / 老账号在开发（或显式 PAOPAO_DEMO_CODE=1）环境
 * 仍可用固定验证码 123456 登录；生产默认关闭，见 demoCode.ts。
 */
const DEMO_CODE = "123456";

/**
 * 审核员账号的验证码入口只允许服务器本机。
 * 公网隧道（Cloudflare 会带 cf-connecting-ip / cf-ray）和局域网设备都拿不到审核权限，
 * 避免任何人点一下演示卡片就成为管理员。
 *
 * 2026-11-30 修复（严重）：VPS 上 Caddy 把所有公网请求反代到 127.0.0.1:8787，
 * TCP 来源恒为回环地址、灰云直连也没有 CF 头，之前这里会把整个公网当成「本机」，
 * 导致 /api/auth/reset 与审核账号验证码登录从公网可访问。Caddy 反代时总会注入
 * X-Forwarded-For（客户端伪造的值会被覆盖 / 追加到前段，不可信），因此以
 * 「存在 X-Forwarded-For」作为经过公网代理的可靠信号。
 */
function isLocalRequest(req: IncomingMessage): boolean {
  if (req.headers["cf-connecting-ip"] || req.headers["cf-ray"]) return false;
  if (req.headers["x-forwarded-for"]) return false;
  const address = req.socket.remoteAddress ?? "";
  return (
    address === "127.0.0.1" ||
    address === "::1" ||
    address === "::ffff:127.0.0.1"
  );
}

/**
 * 访客 IP：公网经 Cloudflare 隧道时用 `cf-connecting-ip`（Cloudflare 会覆盖客户端
 * 自己带的同名头，无法伪造）；经 Caddy 反代时用 `X-Forwarded-For` 的尾段（Caddy
 * 追加的是直连客户端的真实 IP，客户端自己塞的假值只出现在前段，取尾段不可伪造）。
 * 直接连到回环地址的请求（本机开发、测试、桌面版）没有这些头，返回 null 表示
 * 「可信本机，不参与 IP 限流」。局域网开发模式（HOST=0.0.0.0）退回 TCP 来源地址。
 *
 * 2026-11-30 修复（高）：VPS 上所有公网请求的 TCP 来源都是 127.0.0.1，
 * 之前一律返回 null → 生产环境按 IP 的限流全部失效。
 */
function clientIpOf(req: IncomingMessage): string | null {
  const header = req.headers["cf-connecting-ip"];
  const value = Array.isArray(header) ? header[0] : header;
  if (value && value.trim()) return value.trim();
  const xff = req.headers["x-forwarded-for"];
  const xffValue = Array.isArray(xff) ? xff[xff.length - 1] : xff;
  if (typeof xffValue === "string" && xffValue.trim()) {
    const parts = xffValue.split(",");
    const last = parts[parts.length - 1]?.trim() ?? "";
    if (last) {
      if (
        last === "127.0.0.1" ||
        last === "::1" ||
        last === "::ffff:127.0.0.1"
      ) {
        // 服务器本机浏览器经域名回访（Caddy 看到的也是本机）→ 可信本机，不限流。
        return null;
      }
      return last;
    }
  }
  const address = req.socket.remoteAddress ?? "";
  if (
    address === "127.0.0.1" ||
    address === "::1" ||
    address === "::ffff:127.0.0.1"
  ) {
    return null;
  }
  return address || null;
}

/**
 * 按访客 IP 的滑动窗口限流。返回 true 表示这次请求应该被 429 拒绝。
 * 本机 / 测试请求（clientIpOf === null）永远放行，避免自动化回归互相踩。
 */
function ipRateLimited(
  req: IncomingMessage,
  allowRate: RateLimiter,
  scope: string,
  limit: number,
  windowMs: number,
): boolean {
  const ip = clientIpOf(req);
  if (!ip) return false;
  return !allowRate(`ip:${scope}:${ip}`, limit, windowMs);
}
/** 同一手机号连续输错密码的上限，避免被暴力尝试。 */
const PASSWORD_FAILURE_LIMIT = 8;
const PASSWORD_FAILURE_WINDOW = 10 * 60 * 1000;

/** 登录提示：永久封禁说清楚，临时封禁带上自动解封时间。 */
function banMessage(state: { until: number | null; reason: string }): string {
  const deadline = state.until
    ? `，${new Date(state.until).toLocaleString("zh-CN", { hour12: false })} 自动解封`
    : "（永久，需管理员手动解封）";
  return state.reason
    ? `账号已被管理员封禁${deadline}；原因：${state.reason}`
    : `账号已被管理员封禁${deadline}`;
}

/**
 * 登录成功时签发 token：同时落一条设备会话，token 里带上 sid。
 *
 * 为什么要多这一层：token 是无状态的 HMAC，30 天有效。手机丢了只能改密码，
 * 而改密码会把 iPad、桌面版一起踢掉。有了 sid，用户可以「只下线那一台」，
 * 其余设备不受影响 —— 这既是多设备体验，也是安全底线。
 *
 * 老 token（没有 sid）继续可用，鉴权时按 epoch 老规矩处理，
 * 升级不会把所有人踢下线；但下一次登录就会拿到带 sid 的新 token。
 */
function issueSessionToken(
  db: DB,
  req: IncomingMessage,
  userId: string,
  deviceName?: unknown,
): string {
  const userAgent = req.headers["user-agent"] ?? "";
  const ip = requestIp(req);
  // 这里不主动下线同设备的旧会话：同一台 Mac 开两个标签页不该互相踢。
  // 「列表里看着乱」的问题交给 listUserSessionGroups 按设备分组解决。
  const session = createUserSession(db, {
    userId,
    label: sanitizeDeviceLabel(deviceName) || deviceLabelFromUserAgent(userAgent),
    userAgent,
    ip,
  });
  return signToken(userId, getUserSessionEpoch(db, userId), session.id);
}

/**
 * 每 5 分钟最多写一次 last_seen_at。
 * 每个 API 请求都 UPDATE 一次 SQLite 没必要，而「最近活跃」精度到分钟足够用。
 */
const sessionTouchCache = new Map<string, number>();
const SESSION_TOUCH_INTERVAL_MS = 5 * 60 * 1000;

function touchSessionThrottled(db: DB, sessionId: string, now = Date.now()): void {
  if (!sessionId) return;
  const last = sessionTouchCache.get(sessionId) ?? 0;
  if (now - last < SESSION_TOUCH_INTERVAL_MS) return;
  sessionTouchCache.set(sessionId, now);
  // 表大了以后 Map 会一直涨，顺手清掉过期项（只留最近一小时活跃的）。
  if (sessionTouchCache.size > 512) {
    for (const [id, at] of sessionTouchCache) {
      if (now - at > 60 * 60 * 1000) sessionTouchCache.delete(id);
    }
  }
  try {
    touchUserSession(db, sessionId, now);
  } catch {
    // 记录活跃时间失败不该影响正常请求。
  }
}

/** 设备会话对外的样子：不打码的只有标签和时间，IP 打码，UA 不返回。 */
function userSessionJson(
  record: {
    id: string;
    label: string;
    ip: string;
    createdAt: number;
    lastSeenAt: number;
    /** 这一组里合并了几条登录（同机多标签页）。 */
    sessions?: number;
  },
  currentSessionId: string,
) {
  return {
    id: record.id,
    label: record.label || "未知设备",
    ip: maskIp(record.ip),
    createdAt: record.createdAt,
    lastSeenAt: record.lastSeenAt,
    sessions: record.sessions ?? 1,
    revoked: false,
    current: record.id === currentSessionId,
  };
}



/** Tiny in-memory sliding-window limiter, enough for a single-process demo. */
function createRateLimiter(): RateLimiter {
  const buckets = new Map<string, number[]>();
  return (key, limit, windowMs) => {
    const now = Date.now();
    const kept = (buckets.get(key) ?? []).filter((time) => now - time < windowMs);
    if (kept.length >= limit) {
      buckets.set(key, kept);
      return false;
    }
    kept.push(now);
    buckets.set(key, kept);
    if (buckets.size > 5000) {
      for (const [bucketKey, times] of buckets) {
        if (!times.some((time) => now - time < windowMs)) buckets.delete(bucketKey);
      }
    }
    return true;
  };
}

export function createApp(options: Options): App {
  const db = openDb(options.dbPath);
  const allowDemoCode = options.demoCodeEnabled ?? isDemoCodeEnabled();
  const realtime = new Realtime(db, {
    completeForUser: options.aiUserComplete,
  });
  const asr =
    options.asr ??
    createAsr({
      rootDir: options.rootDir ?? process.cwd(),
      workDir: path.join(path.dirname(path.resolve(options.dbPath)), "asr"),
    });
  const stickerSearch = options.stickerSearch ?? createStickerSearch();
  const linkPreview = options.linkPreview ?? createLinkPreview();
  const geo = options.geo ?? createGeoProvider();
  const allowRate = createRateLimiter();
  // 恋爱空间的时间可注入（测试用）；其它接口仍各自用 Date.now()。
  const now = options.now ?? Date.now;
  const passwordFailures = new Map<string, number[]>();
  const passwordLoginBlocked = (phone: string): boolean => {
    const now = Date.now();
    const times = (passwordFailures.get(phone) ?? []).filter(
      (time) => now - time < PASSWORD_FAILURE_WINDOW,
    );
    passwordFailures.set(phone, times);
    return times.length >= PASSWORD_FAILURE_LIMIT;
  };
  const recordPasswordFailure = (phone: string): void => {
    const now = Date.now();
    const times = (passwordFailures.get(phone) ?? []).filter(
      (time) => now - time < PASSWORD_FAILURE_WINDOW,
    );
    times.push(now);
    passwordFailures.set(phone, times);
    if (passwordFailures.size > 2000) {
      for (const [key, value] of passwordFailures) {
        if (!value.some((time) => now - time < PASSWORD_FAILURE_WINDOW)) {
          passwordFailures.delete(key);
        }
      }
    }
  };
  const clearPasswordFailures = (phone: string): void => {
    passwordFailures.delete(phone);
  };
  const passwordGuard: PasswordGuard = {
    blocked: passwordLoginBlocked,
    record: recordPasswordFailure,
    clear: clearPasswordFailures,
  };
  const staticDir = options.staticDir ? path.resolve(options.staticDir) : null;
  const mediaDir = options.mediaDir
    ? path.resolve(options.mediaDir)
    : path.join(path.dirname(path.resolve(options.dbPath)), "media");
  // 媒体树一律 0700：同一台机器上的其它系统账号进不来、列不出、读不到聊天资料。
  mkdirSync(mediaDir, { recursive: true, mode: MEDIA_DIR_MODE });
  mkdirSync(path.join(mediaDir, "avatars"), {
    recursive: true,
    mode: MEDIA_DIR_MODE,
  });
  mkdirSync(path.join(mediaDir, "stickers"), {
    recursive: true,
    mode: MEDIA_DIR_MODE,
  });
  mkdirSync(path.join(mediaDir, "music-covers"), {
    recursive: true,
    mode: MEDIA_DIR_MODE,
  });
  // 大文件分片上传的临时分片根目录（每个会话一个子目录，见 uploads.ts）。
  mkdirSync(path.join(mediaDir, "uploads"), {
    recursive: true,
    mode: MEDIA_DIR_MODE,
  });

  const server = createServer(async (req, res) => {
    res.setHeader("Access-Control-Allow-Origin", req.headers.origin ?? "*");
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    // 基础安全响应头：禁止被别的页面套 iframe（防点击劫持），限制 base/form 去向，
    // 摄像头 / 麦克风 / 定位只允许本页面用。CSP 只写不会挡脚本/样式的指令，
    // 避免误伤内联启动脚本和现有前端打包产物。
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader(
      "Content-Security-Policy",
      "frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
    );
    res.setHeader(
      "Permissions-Policy",
      "camera=(self), microphone=(self), geolocation=(self), display-capture=(self)",
    );
    // 只在 HTTPS 下生效，HTTP 下浏览器会忽略；公网都走隧道 HTTPS。
    res.setHeader(
      "Strict-Transport-Security",
      "max-age=31536000; includeSubDomains",
    );

    if (req.method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }

    const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
    const pathname = url.pathname;

    try {
      if (pathname === "/api/health" && req.method === "GET") {
        json(res, 200, { ok: true, now: Date.now() });
        return;
      }

      // 前端用它判断自己跑的是不是最新构建；不需要登录。
      if (pathname === "/api/version" && req.method === "GET") {
        json(res, 200, (staticDir && readBuildInfo(staticDir)) ?? { id: null });
        return;
      }

      // 桌宠新闻推送：公开接口，不需要登录（桌宠定时调，拿 RSS 热点）
      if (pathname === "/api/news" && req.method === "GET") {
        json(res, 200, await getHotNews());
        return;
      }

      // 正版专辑封面（授权后由运营脚本导入/自托管）：<img> 带不了 Bearer token 所以公开。
      // 只允许固定扩展名和字符集，路径由白名单正则限制在 media/music-covers 下。
      const musicCoverMatch = pathname.match(
        /^\/api\/music\/cover\/([a-zA-Z0-9_-]+\.(?:jpg|jpeg|png|webp))$/,
      );
      if (musicCoverMatch && (req.method === "GET" || req.method === "HEAD")) {
        const fileName = musicCoverMatch[1];
        const coverPath = path.join(mediaDir, "music-covers", fileName);
        if (!existsSync(coverPath)) {
          json(res, 404, { error: "封面不存在" });
          return;
        }
        const ext = fileName.slice(fileName.lastIndexOf(".") + 1).toLowerCase();
        const mime =
          ext === "png"
            ? "image/png"
            : ext === "webp"
              ? "image/webp"
              : "image/jpeg";
        const coverStat = statSync(coverPath);
        res.writeHead(200, {
          "Content-Type": mime,
          "Content-Length": coverStat.size,
          "Cache-Control": "public, max-age=86400",
        });
        if (req.method === "HEAD") {
          res.end();
          return;
        }
        createReadStream(coverPath).pipe(res);
        return;
      }

      // 音乐卡片的演示音源：进程内合成，`<audio>` 标签带不了 Bearer token 所以公开。
      // 只允许 summer / night 两个固定变体，不读文件、不读数据库，没有 SSRF/目录穿越面。
      const demoMusicMatch = pathname.match(
        /^\/api\/music\/demo\/(summer|night|dawn)\.wav$/,
      );
      if (demoMusicMatch && (req.method === "GET" || req.method === "HEAD")) {
        const audio = getDemoTrack(demoMusicMatch[1]);
        if (!audio) {
          json(res, 404, { error: "音源不存在" });
          return;
        }
        const size = audio.length;
        const range = req.headers.range;
        let start = 0;
        let end = size - 1;
        let status = 200;
        if (typeof range === "string" && range.startsWith("bytes=")) {
          const [rawStart, rawEnd] = range.slice(6).split("-", 2);
          if (rawStart || rawEnd) {
            if (rawStart) start = Number(rawStart);
            if (rawEnd) end = Math.min(Number(rawEnd), size - 1);
            if (!rawStart && rawEnd) start = Math.max(0, size - Number(rawEnd));
            if (
              !Number.isFinite(start) ||
              !Number.isFinite(end) ||
              start < 0 ||
              start >= size ||
              end < start
            ) {
              res.writeHead(416, { "Content-Range": `bytes */${size}` });
              res.end();
              return;
            }
            status = 206;
          }
        }
        const chunk = audio.subarray(start, end + 1);
        res.writeHead(status, {
          "Content-Type": "audio/wav",
          "Content-Length": chunk.length,
          "Cache-Control": "public, max-age=86400",
          "Content-Disposition": "inline",
          "Accept-Ranges": "bytes",
          ...(status === 206
            ? { "Content-Range": `bytes ${start}-${end}/${size}` }
            : {}),
        });
        if (req.method === "HEAD") {
          res.end();
          return;
        }
        res.end(chunk);
        return;
      }

      if (pathname === "/api/auth/register" && req.method === "POST") {
        // 同一 IP 每小时最多注册 40 个账号：一个班 / 一个 NAT 够用，
        // 但脚本批量注册会被挡住（每个账号还能再占 5GB 媒体配额）。
        if (ipRateLimited(req, allowRate, "register", 40, 60 * 60_000)) {
          throw new AppError(429, "注册太频繁，请一小时后再试");
        }
        const body = await readBody(req);
        const phone = String(body.phone ?? "").trim();
        const name = String(body.name ?? "").trim();
        const password = typeof body.password === "string" ? body.password : "";
        if (!/^1[3-9]\d{9}$/.test(phone)) {
          throw new AppError(400, "请输入正确的手机号");
        }
        if (name.length < 1 || name.length > 20) {
          throw new AppError(400, "昵称需要 1-20 个字");
        }
        const problem = passwordProblem(password);
        if (problem) throw new AppError(400, problem);
        const phoneOwner = getUserByPhone(db, phone);
        // AI 助手是系统账号：不参与注册（占位 phone 本来也不是合法手机号）。
        if (phoneOwner?.isAi) throw new AppError(403, "这个账号不能注册");
        if (phoneOwner) {
          throw new AppError(409, "这个手机号已经注册，请直接登录");
        }
        // 异步 scrypt：哈希期间不阻塞其他用户的请求。
        // 算完再查一次手机号，避免并发注册在「查重」和「写入」之间插队。
        const passwordHash = await hashPasswordAsync(password);
        if (getUserByPhone(db, phone)) {
          throw new AppError(409, "这个手机号已经注册，请直接登录");
        }
        const user = createUser(db, phone, name, passwordHash);
        // 新用户不继承「历史新功能公告」的未读：注册前已经发布的更新对他不是待办，
        // 否则一注册就顶 3 个红点（提醒中心的角标语义是「需要你看的更新/提醒」）。
        markAllAnnouncementsRead(db, user.id);
        json(res, 200, {
          token: issueSessionToken(db, req, user.id),
          user,
        });
        return;
      }

      if (pathname === "/api/auth/login" && req.method === "POST") {
        // IP 维度兜底：手机号维度的密码失败计数已有 8 次 / 10 分钟，
        // 这里再加一层，防止用大量手机号做撞库 / 批量尝试演示验证码。
        if (ipRateLimited(req, allowRate, "login", 120, 10 * 60_000)) {
          throw new AppError(429, "登录尝试太频繁，请 10 分钟后再试");
        }
        const body = await readBody(req);
        const phone = String(body.phone ?? "").trim();
        const password = typeof body.password === "string" ? body.password : "";
        const code = String(body.code ?? "").trim();
        if (!/^1[3-9]\d{9}$/.test(phone)) {
          throw new AppError(400, "请输入正确的手机号");
        }
        if (password) {
          if (passwordLoginBlocked(phone)) {
            throw new AppError(429, "密码尝试次数过多，请 10 分钟后再试");
          }
          const user = getUserByPhone(db, phone);
          // AI 助手是系统账号：没有密码、也不能登录（占位 phone 也不满足手机号格式）。
          if (user?.isAi) throw new AppError(403, "AI 助手账号不能登录");
          const hash = user ? getPasswordHash(db, user.id) : null;
          const passwordOk = await verifyPasswordAsync(password, hash);
          // 异步校验期间密码可能刚好被重置：再读一次，避免旧密码在改密后还能登录。
          if (
            !user ||
            !hash ||
            !passwordOk ||
            getPasswordHash(db, user.id) !== hash
          ) {
            recordPasswordFailure(phone);
            throw new AppError(401, "手机号或密码不正确");
          }
          const disabled = getUserDisabled(db, user.id);
          if (disabled.disabled) {
            throw new AppError(403, banMessage(disabled));
          }
          clearPasswordFailures(phone);
          json(res, 200, {
            token: issueSessionToken(db, req, user.id),
            user,
          });
          return;
        }
        if (code) {
          // P0 修复：生产环境固定验证码通道默认关闭。之前只判断 isAdmin，
          // 任何猜到手机号的人都能用 123456 登录 35 个无密码账号。
          if (!allowDemoCode) {
            throw new AppError(
              403,
              "演示验证码已关闭，请用密码登录；忘记密码可通过密保问题或联系管理员获取恢复码",
            );
          }
          if (code !== DEMO_CODE) {
            throw new AppError(401, "验证码不正确（演示环境为 123456）");
          }
          const user = getUserByPhone(db, phone);
          if (!user) {
            throw new AppError(404, "这个手机号还没有注册，请先注册");
          }
          // 验证码通道同样拒绝 AI 系统账号。
          if (user.isAi) throw new AppError(403, "AI 助手账号不能登录");
          // 一旦账号设置了自己的密码，验证码通道就关闭（演示账号也一样），
          // 否则「设置密码」对演示账号没有实际保护作用。
          if (user.hasPassword) {
            throw new AppError(403, "这个账号已经设置密码，请用密码登录");
          }
          if (user.isAdmin && !isLocalRequest(req)) {
            throw new AppError(403, "审核账号只能在服务器本机登录");
          }
          const disabled = getUserDisabled(db, user.id);
          if (disabled.disabled) {
            throw new AppError(403, banMessage(disabled));
          }
          json(res, 200, {
            token: issueSessionToken(db, req, user.id),
            user,
          });
          return;
        }
        throw new AppError(400, "请输入密码或验证码");
      }

      // 密保问题：手机号 → 这个人设置的问题（只有题干，没有答案）。
      // 公网也能调，但按手机号限流，避免被拿来批量探测账号。
      if (pathname === "/api/auth/security/questions" && req.method === "GET") {
        const phone = String(url.searchParams.get("phone") ?? "").trim();
        if (!/^1[3-9]\d{9}$/.test(phone)) {
          throw new AppError(400, "请输入正确的手机号");
        }
        if (!allowRate(`security-questions:${phone}`, 30, 10 * 60_000)) {
          throw new AppError(429, "查询太频繁，请 10 分钟后再试");
        }
        if (
          ipRateLimited(req, allowRate, "security-questions", 120, 10 * 60_000)
        ) {
          throw new AppError(429, "查询太频繁，请 10 分钟后再试");
        }
        const user = getUserByPhone(db, phone);
        const questions = user ? listSecurityQuestions(db, user.id) : [];
        json(res, 200, {
          mode: questions.length ? getSecurityMode(db, user!.id) : null,
          questions,
        });
        return;
      }

      // 忘记密码：手机号 + 验证码换一个新密码，成功后直接登录。
      //
      // 演示环境没有短信，验证码固定 123456，所以这条「无需旧密码」的通道
      // 只对服务器本机开放 —— 否则任何拿到公网地址的人都能用 123456 改动
      // 别人的密码，进而看到对方的聊天和情侣空间。公网/局域网访客一律 403，
      // 由管理员在服务器上执行 scripts/reset-password.mjs 重置。
      if (pathname === "/api/auth/reset" && req.method === "POST") {
        if (!allowDemoCode) {
          throw new AppError(
            403,
            "演示验证码已关闭，请通过密保问题或联系管理员重置密码",
          );
        }
        const body = await readBody(req);
        if (!isLocalRequest(req)) {
          throw new AppError(
            403,
            "演示环境没有短信服务，只有在服务器本机（127.0.0.1 / localhost）打开的页面能自助重置密码；公网访客请联系管理员在服务器上重置",
          );
        }
        // 本机判断只看 TCP 来源，别的网页也能从你浏览器里 POST 到 127.0.0.1；
        // 真正的泡泡页面都是同源请求（Origin 与 Host 一致），跨站请求直接挡掉。
        const origin = req.headers.origin;
        if (origin) {
          let originHost = "";
          try {
            originHost = new URL(origin).host;
          } catch {
            originHost = "";
          }
          if (!originHost || originHost !== (req.headers.host ?? "")) {
            throw new AppError(403, "只允许在泡泡页面里重置密码");
          }
        }
        const phone = String(body.phone ?? "").trim();
        const code = String(body.code ?? "").trim();
        const password = typeof body.password === "string" ? body.password : "";
        if (!/^1[3-9]\d{9}$/.test(phone)) {
          throw new AppError(400, "请输入正确的手机号");
        }
        // 本机也可能误点多次，按手机号限流，避免脚本把别人的密码刷掉。
        if (!allowRate(`auth-reset:${phone}`, 5, 10 * 60_000)) {
          throw new AppError(429, "重置太频繁，请 10 分钟后再试");
        }
        if (code !== DEMO_CODE) {
          throw new AppError(401, "验证码不正确（演示环境为 123456）");
        }
        const problem = passwordProblem(password);
        if (problem) throw new AppError(400, problem);
        const user = getUserByPhone(db, phone);
        if (!user) {
          throw new AppError(404, "这个手机号还没有注册，请先注册");
        }
        // AI 助手账号不参与任何登录 / 重置密码流程。
        if (user.isAi) throw new AppError(403, "AI 助手账号不能重置密码");
        // 2026-11-30 加固：管理员账号也不能走演示验证码通道重置（哪怕在本机），
        // 统一走 scripts/reset-password.mjs / 审核中心，避免管理员密码被悄悄换掉。
        if (user.isAdmin) {
          throw new AppError(403, "管理员账号请用服务器上的重置脚本重置密码");
        }
        setUserPassword(db, user.id, await hashPasswordAsync(password));
        // 改密后旧恢复码不再有效，避免管理员之前发出去的码被二次利用。
        revokeRecoveryCodes(db, user.id);
        clearPasswordFailures(phone);
        // 重置密码同样换一代会话：旧 token / 旧设备立即失效（和密保重置一致）。
        const epoch = bumpUserSessionEpoch(db, user.id);
        console.log(
          `[auth] ${phone.slice(0, 3)}****${phone.slice(-4)} 在服务器本机重置了登录密码`,
        );
        json(res, 200, {
          token: issueSessionToken(db, req, user.id),
          user: getUserById(db, user.id),
        });
        return;
      }

      // 忘记密码（密保问题）：公网可用，每道题都答对才换新密码。
      // 这是「用户自助重置」的正式通道；演示验证码那条仍然只限服务器本机。
      if (pathname === "/api/auth/security/reset" && req.method === "POST") {
        const body = await readBody(req);
        const phone = String(body.phone ?? "").trim();
        const password = typeof body.password === "string" ? body.password : "";
        if (!/^1[3-9]\d{9}$/.test(phone)) {
          throw new AppError(400, "请输入正确的手机号");
        }
        // 错误答案也占额度：10 分钟最多 5 次，避免把密保问题当密码字典刷。
        if (!allowRate(`security-reset:${phone}`, 5, 10 * 60_000)) {
          throw new AppError(429, "密保验证太频繁，请 10 分钟后再试");
        }
        if (ipRateLimited(req, allowRate, "security-reset", 30, 10 * 60_000)) {
          throw new AppError(429, "密保验证太频繁，请 10 分钟后再试");
        }
        const problem = passwordProblem(password);
        if (problem) throw new AppError(400, problem);
        const user = getUserByPhone(db, phone);
        if (!user) {
          throw new AppError(404, "这个手机号还没有注册，请先注册");
        }
        // AI 助手账号不参与任何登录 / 重置密码流程。
        if (user.isAi) throw new AppError(403, "AI 助手账号不能重置密码");
        const result = await verifySecurityAnswers(db, user.id, body.answers);
        if (result.expected === 0) {
          throw new AppError(
            400,
            "这个手机号还没有设置密保问题，请用验证码或联系管理员重置",
          );
        }
        if (!result.ok) {
          console.log(
            `[auth] ${phone.slice(0, 3)}****${phone.slice(-4)} 密保问题答案不正确`,
          );
          throw new AppError(401, "密保问题答案不正确，再想想当时的答案");
        }
        setUserPassword(db, user.id, await hashPasswordAsync(password));
        revokeRecoveryCodes(db, user.id);
        clearPasswordFailures(phone);
        // 换密码同时让旧会话失效：别人手里的 token 立即作废。
        const epoch = bumpUserSessionEpoch(db, user.id);
        console.log(
          `[auth] ${phone.slice(0, 3)}****${phone.slice(-4)} 通过密保问题重置了登录密码`,
        );
        json(res, 200, {
          token: issueSessionToken(db, req, user.id),
          user: getUserById(db, user.id),
        });
        return;
      }

      // 忘记密码（一次性恢复码）：管理员在审核中心生成，公网可用。
      //
      // 这是给「没有密保问题」的老账号补的自助通道：生产库里 2026-11-11 之前
      // 注册的账号一个密保问题都没有，而演示验证码只对本机开放，公网老用户
      // 之前只能等管理员改临时密码。恢复码 24 小时、一次性、只存哈希；
      // 错误答案同样占限流额度，避免被拿来爆破。
      if (pathname === "/api/auth/recovery/reset" && req.method === "POST") {
        const body = await readBody(req);
        const phone = String(body.phone ?? "").trim();
        const code = String(body.code ?? "").trim();
        const password = typeof body.password === "string" ? body.password : "";
        if (!/^1[3-9]\d{9}$/.test(phone)) {
          throw new AppError(400, "请输入正确的手机号");
        }
        if (!allowRate(`recovery-reset:${phone}`, 5, 10 * 60_000)) {
          throw new AppError(429, "恢复码验证太频繁，请 10 分钟后再试");
        }
        if (
          ipRateLimited(req, allowRate, "recovery-reset", 30, 10 * 60_000)
        ) {
          throw new AppError(429, "恢复码验证太频繁，请 10 分钟后再试");
        }
        const problem = passwordProblem(password);
        if (problem) throw new AppError(400, problem);
        const user = getUserByPhone(db, phone);
        if (!user) {
          throw new AppError(404, "这个手机号还没有注册，请先注册");
        }
        // AI 助手账号、被封禁账号不参与找回；封禁文案和登录保持一致。
        if (user.isAi) throw new AppError(403, "AI 助手账号不能重置密码");
        const disabled = getUserDisabled(db, user.id);
        if (disabled.disabled) {
          throw new AppError(403, banMessage(disabled));
        }
        if (!(await consumeRecoveryCode(db, user.id, code))) {
          throw new AppError(
            401,
            "恢复码不正确或已过期，请向管理员重新获取",
          );
        }
        setUserPassword(db, user.id, await hashPasswordAsync(password));
        // 核销这一条之后，把可能同时存在的其他有效码也作废。
        revokeRecoveryCodes(db, user.id);
        clearPasswordFailures(phone);
        // 和另外两条重置通道一致：换密码就换一代会话，旧 token 立即失效。
        const epoch = bumpUserSessionEpoch(db, user.id);
        console.log(
          `[auth] ${phone.slice(0, 3)}****${phone.slice(-4)} 通过一次性恢复码重置了登录密码`,
        );
        json(res, 200, {
          token: issueSessionToken(db, req, user.id),
          user: getUserById(db, user.id),
        });
        return;
      }

      const avatarMatch = pathname.match(/^\/api\/avatars\/([^/]+)$/);
      if (avatarMatch && (req.method === "GET" || req.method === "HEAD")) {
        serveAvatar(req, res, db, decodeURIComponent(avatarMatch[1]));
        return;
      }

      const searchThumbMatch = pathname.match(
        /^\/api\/sticker-search\/thumb\/([^/]+)$/,
      );
      if (searchThumbMatch && (req.method === "GET" || req.method === "HEAD")) {
        // Thumbnail URLs are opaque, short-lived ids returned by an
        // authenticated search; the `<img>` tag cannot carry a Bearer token, so
        // this one endpoint is public (like avatar files).
        // 同时接受 `<id>` 和 `<id>.jpg`：生成端已统一带 .jpg（Cloudflare 免费版
        // 只按静态扩展名缓存，没后缀的 URL 永远回源隧道）；旧的无后缀 URL 继续可用。
        const thumbId = decodeURIComponent(searchThumbMatch[1]).replace(
          /\.jpg$/i,
          "",
        );
        const image = await stickerSearch.getThumb(thumbId);
        if (!image) throw new AppError(404, "表情图片不存在或已过期");
        // 图库缩略图是本地文件、内容稳定，给长缓存 + immutable，让 CF 边缘和浏览器
        // 都长期命中；在线缩略图来自第三方、id 会过期，但也值得缓存一天。
        const cacheControl = thumbId.startsWith("lk_")
          ? "public, max-age=604800, immutable"
          : "public, max-age=86400";
        res.writeHead(200, {
          "Content-Type": image.mime,
          "Content-Length": image.buffer.length,
          "Cache-Control": cacheControl,
          "Content-Disposition": "inline",
        });
        if (req.method === "HEAD") {
          res.end();
          return;
        }
        res.end(image.buffer);
        return;
      }

      // 大文件下载短链：浏览器原生下载/`<a>` 带不了 Bearer，所以这条路由必须放在
      // 统一 Bearer 鉴权之前，只凭 HMAC 签名 token 鉴权（token 里含 mediaId/name/exp）。
      const signedMediaMatch = pathname.match(
        /^\/api\/media\/([^/]+)\/signed$/,
      );
      if (
        signedMediaMatch &&
        (req.method === "GET" || req.method === "HEAD")
      ) {
        const payload = verifyMediaDownloadToken(
          url.searchParams.get("token"),
        );
        const mediaId = decodeURIComponent(signedMediaMatch[1]);
        if (!payload || payload.mediaId !== mediaId) {
          throw new AppError(401, "下载链接无效或已过期");
        }
        const media = getMedia(db, mediaId);
        if (!media || !existsSync(media.path)) {
          throw new AppError(404, "文件不存在");
        }
        // 签发者被封禁（或被删号）后，之前发出去的链接也一并失效：
        // 资料安全上「封号」必须等于「断掉它手上所有还能下载的入口」。
        if (payload.ownerId && getUserDisabled(db, payload.ownerId).disabled) {
          throw new AppError(401, "下载链接无效或已过期");
        }
        // 签名链接短时有效，缓存策略也收紧；Range 由 streamFile 统一处理。
        await streamFile(req, res, media.path, media.mime, {
          name: payload.name || undefined,
          cacheControl: "private, max-age=0, must-revalidate",
        });
        return;
      }

      if (pathname.startsWith("/api/")) {
        const details = verifyTokenDetails(tokenFromRequest(req));
        const authUser = details ? getUserById(db, details.userId) : null;
        if (
          !details ||
          !authUser ||
          getUserDisabled(db, details.userId).disabled ||
          details.sessionEpoch !== getUserSessionEpoch(db, details.userId)
        ) {
          throw new AppError(401, "登录已失效，请重新登录");
        }
        // 设备会话：被「下线这台设备」之后立即失效。老 token 没有 sid 时跳过这一步
        // （升级兼容），下一次登录就会拿到带 sid 的新 token。
        if (
          details.sessionId &&
          !isUserSessionActive(db, details.sessionId, details.userId)
        ) {
          throw new AppError(401, "这台设备已退出登录，请重新登录");
        }
        touchSessionThrottled(db, details.sessionId);
        await handleApi(
          req,
          res,
          url,
          details.userId,
          db,
          realtime,
          mediaDir,
          asr,
          stickerSearch,
          linkPreview,
          geo,
          allowRate,
          passwordGuard,
          now,
          details.sessionId,
        );
        return;
      }

      if ((req.method === "GET" || req.method === "HEAD") && staticDir) {
        if (await serveStatic(req, res, staticDir, pathname)) return;
      }

      json(res, 404, { error: "Not found" });
    } catch (error) {
      errorJson(res, error);
    }
  });

  realtime.attach(server);

  // 定时发送：每 15 秒扫一次到点的消息，发出去并广播。
  // unref 掉定时器，这样测试进程跑完能自己退出，不会挂在这里。
  const scheduleTimer = setInterval(() => {
    try {
      for (const { message } of flushDueScheduledMessages(db)) {
        realtime.broadcastMessage(message);
        realtime.broadcastScheduledUpdated(message.senderId, message.conversationId);
      }
    } catch {
      // 单次失败不影响下一轮；下一 tick 会重新捞到还没发出去的记录。
    }
  }, SCHEDULE_TICK_MS);
  scheduleTimer.unref?.();
  server.on("close", () => clearInterval(scheduleTimer));

  // 大文件分片上传：启动先清一次过期临时分片，之后每 15 分钟一次（unref，不挂住测试进程）。
  const uploadCleanupTimer = startUploadCleanup(db, mediaDir);
  server.on("close", () => clearInterval(uploadCleanupTimer));

  return { server, db, realtime, asr };
}

function broadcastLastSystemMessage(
  userId: string,
  partnerId: string,
  db: DB,
  realtime: Realtime,
): void {
  const conversation = listConversations(db, userId).find(
    (item) => item.peer.id === partnerId,
  );
  if (conversation?.lastMessage?.type === "system") {
    realtime.broadcastSystemMessage(conversation.lastMessage);
  }
}

/**
 * 承接成功后的实时副作用（契约 §4.5）：
 * - 来源 active（结婚承接）先广播旧关系解除 `{active:false, mode:fromMode}`，
 *   客户端把情侣空间切回正常模式；
 * - 新关系 `couple:updated` 广播给新双方；
 * - 关系档案变化 `relationship-archives:updated` 广播给新双方 + 旧来源双方。
 */
function broadcastHandoverAccepted(
  db: DB,
  realtime: Realtime,
  relationship: RelationshipState,
  userId: string,
  oldSource: any | null,
): void {
  const handover = relationship.handover;
  if (!handover) return;
  // oldSource 必须是承接**之前**读到的行（承接后来源 active 已被置为 unbound）。
  if (oldSource && String(oldSource.status) === "active") {
    realtime.broadcastCouple(
      [String(oldSource.user_low), String(oldSource.user_high)],
      { active: false, mode: handover.fromMode },
    );
  }
  if (relationship.partner) {
    realtime.broadcastCouple([userId, relationship.partner.id], relationship);
    broadcastLastSystemMessage(userId, relationship.partner.id, db, realtime);
  }
  const userIds = new Set<string>([userId]);
  if (relationship.partner?.id) userIds.add(relationship.partner.id);
  if (oldSource) {
    userIds.add(String(oldSource.user_low));
    userIds.add(String(oldSource.user_high));
  }
  realtime.broadcastRelationshipArchivesUpdated([...userIds]);
}

async function handleApi(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  userId: string,
  db: DB,
  realtime: Realtime,
  mediaDir: string,
  asr: AsrService,
  stickerSearch: StickerSearchProvider,
  linkPreview: LinkPreviewProvider,
  geo: GeoProvider,
  allowRate: RateLimiter,
  passwordGuard: PasswordGuard,
  now: () => number,
  /** 当前请求所属的设备会话 id（老 token 为空字符串）。 */
  sessionId = "",
): Promise<void> {
  const pathname = url.pathname;
  const method = req.method ?? "GET";

  // AI 接口单独一个文件：密钥、提示词、限流、上下文都在 server/src/ai/，这里只做分发。
  if (pathname.startsWith("/api/ai/")) {
    await handleAiRequest({
      req,
      res,
      url,
      userId,
      db,
      realtime,
      readBody,
      json,
    });
    return;
  }

  // 通话用的 ICE 配置：STUN + 可选的 TURN 中继凭证（需要登录，避免被白嫖）。
  if (pathname === "/api/rtc-config" && method === "GET") {
    json(res, 200, await getRtcConfig());
    return;
  }

  // ---------- Web Push：离线提醒（来电 + 新消息） ----------
  // 设置里的「离线提醒」开关：取 VAPID 公钥 / 上报订阅 / 注销订阅 / 发测试推送。

  if (pathname === "/api/push/config" && method === "GET") {
    json(res, 200, { enabled: isPushEnabled(), publicKey: getPushPublicKey() });
    return;
  }

  if (pathname === "/api/push/subscribe" && method === "POST") {
    const body = await readBody(req);
    upsertPushSubscription(db, userId, await validatePushEndpoint(body));
    json(res, 200, { ok: true });
    return;
  }

  if (pathname === "/api/push/unsubscribe" && method === "POST") {
    const body = await readBody(req);
    const endpoint = typeof body?.endpoint === "string" ? body.endpoint.trim() : "";
    if (!endpoint) throw new AppError(400, "缺少推送订阅地址");
    // 只允许注销自己的订阅：以前按 endpoint 全库删除，任意登录用户都能把别人的
    // 离线来电/消息推送悄悄关掉（SEC-02）。
    const removed = deletePushSubscriptionByEndpoint(db, endpoint, userId);
    if (!removed) throw new AppError(404, "这个推送订阅不存在");
    json(res, 200, { ok: true });
    return;
  }

  if (pathname === "/api/push/test" && method === "POST") {
    // 和通知自检一样限个频，避免用户狂点、也避免把推送服务打烦。
    if (!allowRate(`push-test:${userId}`, 10, 60_000)) {
      throw new AppError(429, "发送太频繁了，休息一下再试");
    }
    const sent = await sendTestPush(db, userId);
    json(res, 200, { ok: true, sent });
    return;
  }

  if (pathname === "/api/me" && method === "GET") {
    json(res, 200, { user: getUserById(db, userId) });
    return;
  }

  /* ── 匿名留言墙（异步漂流；不要求同时在线） ───────────────── */

  if (pathname === "/api/anonymous/notes" && method === "GET") {
    const scopeRaw = String(url.searchParams.get("scope") ?? "all");
    const scope = scopeRaw === "mine" || scopeRaw === "answered" ? scopeRaw : "all";
    const moodRaw = String(url.searchParams.get("mood") ?? "");
    const mood = ["heart", "vent", "wish", "praise", "ask", "random"].includes(moodRaw)
      ? (moodRaw as "heart" | "vent" | "wish" | "praise" | "ask" | "random")
      : undefined;
    json(res, 200, {
      notes: listAnonNotes(db, userId, {
        scope,
        mood,
        limit: Number(url.searchParams.get("limit") ?? 80),
        before: Number(url.searchParams.get("before") ?? 0),
      }, now()),
      stats: anonWallStats(db, now()),
    });
    return;
  }

  if (pathname === "/api/anonymous/notes" && method === "POST") {
    if (!allowRate(`anon-note:${userId}`, 8, 60_000)) {
      throw new AppError(429, "留言太快啦，休息一下再写");
    }
    const body = await readBody(req);
    const note = createAnonNote(db, userId, body, now());
    realtime.broadcastAll({ type: "anon-wall:changed", reason: "note", noteId: note.id });
    json(res, 201, { note });
    return;
  }

  if (pathname === "/api/anonymous/notes/pick" && method === "GET") {
    const note = pickAnonNote(db, userId, now());
    json(res, 200, { note });
    return;
  }

  if (pathname === "/api/anonymous/stats" && method === "GET") {
    json(res, 200, { stats: anonWallStats(db, now()) });
    return;
  }

  const anonNoteMatch = pathname.match(/^\/api\/anonymous\/notes\/([^/]+)(?:\/(replies|like|report))?$/);
  if (anonNoteMatch) {
    const noteId = decodeURIComponent(anonNoteMatch[1]!);
    const action = anonNoteMatch[2] ?? "";

    if (!action && method === "GET") {
      const note = getAnonNote(db, userId, noteId, now());
      if (!note) throw new AppError(404, "这条留言已经漂走了");
      json(res, 200, { note });
      return;
    }

    if (action === "replies" && method === "POST") {
      if (!allowRate(`anon-reply:${userId}`, 20, 60_000)) {
        throw new AppError(429, "回声太快啦，歇一会儿");
      }
      const body = await readBody(req);
      const reply = addAnonReply(db, userId, noteId, body, now());
      realtime.broadcastAll({ type: "anon-wall:changed", reason: "reply", noteId });
      json(res, 201, { reply });
      return;
    }

    if (action === "like" && method === "POST") {
      if (!allowRate(`anon-like:${userId}`, 40, 60_000)) {
        throw new AppError(429, "点得太快啦");
      }
      const result = toggleAnonLike(db, userId, noteId, now());
      realtime.broadcastAll({ type: "anon-wall:changed", reason: "like", noteId });
      json(res, 200, result);
      return;
    }

    if (action === "report" && method === "POST") {
      if (!allowRate(`anon-report:${userId}`, 10, 60 * 60_000)) {
        throw new AppError(429, "举报太频繁了");
      }
      const body = await readBody(req).catch(() => ({}));
      reportAnonNote(db, userId, noteId, body?.reason ?? "");
      json(res, 200, { ok: true });
      return;
    }

    if (!action && method === "DELETE") {
      const ok = hideOwnAnonNote(db, userId, noteId);
      if (!ok) throw new AppError(404, "只能撤回自己的留言");
      realtime.broadcastAll({ type: "anon-wall:changed", reason: "delete", noteId });
      json(res, 200, { ok: true });
      return;
    }
  }

  /* ── 登录设备（多设备同步 + 单设备下线） ─────────────────── */

  if (pathname === "/api/sessions" && method === "GET") {
    // 按「设备」分组返回：同机多标签页只出现一行，下线时整组一起下线。
    const list = listUserSessionGroups(db, userId, sessionId).map((group) =>
      userSessionJson(group, sessionId),
    );
    json(res, 200, { sessions: list, currentSessionId: sessionId || null });
    return;
  }

  // 一键下线其它设备：换手机 / 怀疑被别人登录时用，保留当前这台。
  if (pathname === "/api/sessions/revoke-others" && method === "POST") {
    if (!allowRate(`revoke-sessions:${userId}`, 20, 60_000)) {
      throw new AppError(429, "操作太频繁，请稍后再试");
    }
    // 老 token 没有 sid 时无法「保留当前这台」，直接拒绝，避免把自己也踢掉。
    if (!sessionId || !isUserSessionActive(db, sessionId, userId)) {
      throw new AppError(400, "请先重新登录，再管理登录设备");
    }
    // 先把要断开的 sid 记下来：revoke 之后列表里还查得到，但顺序更清楚。
    // 保留「当前设备」整组（同机多标签页不该被自己的操作踢掉）。
    const keep = getUserSession(db, sessionId);
    const toDisconnect = listUserSessions(db, userId)
      .filter(
        (record) =>
          record.revokedAt == null &&
          record.id !== sessionId &&
          !(keep && record.label === keep.label && record.ip === keep.ip),
      )
      .map((record) => record.id);
    const revoked = revokeOtherSessionGroups(db, userId, sessionId);
    realtime.disconnectSession(userId, toDisconnect);
    json(res, 200, { ok: true, revoked });
    return;
  }

  const sessionMatch = pathname.match(/^\/api\/sessions\/([^/]+)$/);
  if (sessionMatch && method === "DELETE") {
    const targetId = decodeURIComponent(sessionMatch[1]);
    const target = getUserSession(db, targetId);
    // 别人的会话一律 404，不暴露「这个 id 存在但不属于你」。
    if (!target || target.userId !== userId) {
      throw new AppError(404, "设备不存在或已下线");
    }
    // 整组下线：同一台设备上的其它标签页也一起失效，否则用户会以为没生效。
    const result = revokeUserSessionGroup(db, targetId, userId, sessionId);
    const siblings = listUserSessions(db, userId)
      .filter(
        (record) =>
          record.revokedAt != null &&
          record.label === target.label &&
          record.ip === target.ip,
      )
      .map((record) => record.id);
    realtime.disconnectSession(userId, [targetId, ...siblings]);
    json(res, 200, {
      ok: true,
      revoked: result.revoked > 0,
      // 下线的是当前设备：前端据此直接回登录页，不用再等下一次 401。
      current: result.current,
    });
    return;
  }

  if (pathname === "/api/me" && method === "PATCH") {
    const body = await readBody(req);
    const user = updateUserProfile(
      db,
      userId,
      String(body.name ?? ""),
      String(body.bio ?? ""),
    );
    realtime.broadcastUserUpdated(userId);
    json(res, 200, { user });
    return;
  }

  // 自定义「拍一拍」后缀（微信式「朋友拍了拍我的____」）：只改自己的设置，
  // 不广播给好友；之后别人拍我时由 sendPoke 读这份设置写进消息快照。
  if (pathname === "/api/me/poke-suffix" && method === "PATCH") {
    if (!allowRate(`poke-suffix:${userId}`, 30, 60_000)) {
      throw new AppError(429, "改得太频繁了，休息一下再试");
    }
    const body = await readBody(req);
    if (body.suffix !== undefined && typeof body.suffix !== "string") {
      throw new AppError(400, "拍一拍内容格式不正确");
    }
    const user = setUserPokeSuffix(db, userId, body.suffix ?? "");
    json(res, 200, { user });
    return;
  }

  // 好友专属拍一拍文案（第四轮）：我给某位好友单独设的文案，只改自己的设置，
  // 不广播；sendPoke 按「好友专属 > 全局后缀 > 默认」写进消息快照。
  if (pathname === "/api/me/poke-overrides" && method === "GET") {
    json(res, 200, { overrides: getUserPokeOverrides(db, userId) });
    return;
  }
  const pokeOverrideMatch = pathname.match(/^\/api\/me\/poke-overrides\/([^/]+)$/);
  if (pokeOverrideMatch && method === "PUT") {
    if (!allowRate(`poke-overrides:${userId}`, 30, 60_000)) {
      throw new AppError(429, "改得太频繁了，休息一下再试");
    }
    const peerUserId = decodeURIComponent(pokeOverrideMatch[1]);
    const peer = getUserById(db, peerUserId);
    // 只能给真人好友设：排除自己 / 不存在 / AI 助手 / 文件传输助手（它们本来就不能拍）。
    if (
      !peer ||
      peer.id === userId ||
      peer.isAi ||
      isAiAssistantUserId(peerUserId)
    ) {
      throw new AppError(400, POKE_OVERRIDE_PEER_MESSAGE);
    }
    const body = await readBody(req);
    if (body.suffix !== undefined && typeof body.suffix !== "string") {
      throw new AppError(400, "拍一拍内容格式不正确");
    }
    const overrides = setUserPokeOverride(
      db,
      userId,
      peerUserId,
      body.suffix ?? "",
    );
    json(res, 200, { overrides });
    return;
  }

  // 「注册后第一屏」看完了：服务端持久化，换设备 / 重新登录不再弹。
  if (pathname === "/api/me/onboarding-seen" && method === "POST") {
    const user = markOnboardingSeen(db, userId);
    if (!user) throw new AppError(404, "用户不存在");
    json(res, 200, { user });
    return;
  }

  if (pathname === "/api/me/mood" && method === "GET") {
    json(res, 200, { mood: getUserMood(db, userId) });
    return;
  }

  // 心情日历：最近 days 个自然日 + 连续记录 / 最常出现心情（只给本人看）。
  if (pathname === "/api/me/mood/history" && method === "GET") {
    const rawDays = url.searchParams.get("days");
    // 解析失败 / 越界不报错，交给 db 层 clamp（默认 14 天，上限 60 天）。
    const days =
      rawDays === null || rawDays.trim() === "" ? undefined : Number(rawDays);
    json(res, 200, getUserMoodHistory(db, userId, days));
    return;
  }

  if (pathname === "/api/me/mood" && method === "PUT") {
    if (!allowRate(`mood:${userId}`, 30, 60_000)) {
      throw new AppError(429, "换心情太频繁了，休息一下再来");
    }
    const body = await readBody(req);
    // 配文可选：给了就必须是字符串，长度 / 内容审核都在落库前校验。
    if (body.note !== undefined && typeof body.note !== "string") {
      throw new AppError(400, "心情配文格式不正确");
    }
    const note = sanitizeMoodNote(body.note);
    if (note) {
      const scan = moderateText(note);
      if (!scan.ok) {
        throw new AppError(422, scan.reason ?? "心情配文没有通过内容审核");
      }
    }
    // 只接受 shared/moods.ts 里的 key；其它值一律 400（db 层统一校验）。
    setUserMood(db, userId, body.mood, note);
    realtime.broadcastMoodUpdated(userId);
    // 记录今天的心情 +2 币（每天 1 次）。
    grantCoinsSafe(db, realtime, userId, "mood_record", {
      detail: "记录了今天的心情",
    });
    const user = getUserById(db, userId)!;
    json(res, 200, { user, mood: user.mood ?? null });
    return;
  }

  if (pathname === "/api/me/mood" && method === "DELETE") {
    if (!allowRate(`mood:${userId}`, 30, 60_000)) {
      throw new AppError(429, "换心情太频繁了，休息一下再来");
    }
    clearUserMood(db, userId);
    realtime.broadcastMoodUpdated(userId);
    json(res, 200, { user: getUserById(db, userId), mood: null });
    return;
  }

  // ---------- 附近的人 ----------

  if (pathname === "/api/nearby/me" && method === "GET") {
    json(res, 200, { settings: getNearbySettings(db, userId) });
    return;
  }

  if (pathname === "/api/nearby/me" && method === "PUT") {
    if (!allowRate(`nearby-settings:${userId}`, 30, 60_000)) {
      throw new AppError(429, "更新位置太频繁了，稍后再试");
    }
    const body = await readBody(req);
    const settings = updateNearbySettings(db, userId, {
      visible: body.visible,
      lat: body.lat,
      lng: body.lng,
      label: body.label,
    });
    json(res, 200, { settings });
    return;
  }

  if (pathname === "/api/nearby" && method === "GET") {
    if (!allowRate(`nearby:${userId}`, 60, 60_000)) {
      throw new AppError(429, "查看得太频繁了，稍后再试");
    }
    const latParam = url.searchParams.get("lat");
    const lngParam = url.searchParams.get("lng");
    let center: LatLng;
    if (latParam !== null || lngParam !== null) {
      const lat = latParam === null ? NaN : Number(latParam);
      const lng = lngParam === null ? NaN : Number(lngParam);
      if (!isValidLatLng(lat, lng)) {
        throw new AppError(400, "位置坐标不正确");
      }
      center = { lat, lng };
    } else {
      // 不传坐标时用自己保存的位置，方便刷新页面后直接恢复。
      const settings = getNearbySettings(db, userId);
      if (settings.lat === undefined || settings.lng === undefined) {
        throw new AppError(400, "请先选择一个位置");
      }
      center = { lat: settings.lat, lng: settings.lng };
    }
    const radiusParam = url.searchParams.get("radius");
    const radius =
      radiusParam === null ? NEARBY_DEFAULT_RADIUS : Number(radiusParam);
    if (!isNearbyRadius(radius)) {
      throw new AppError(400, "查看范围不正确");
    }
    const people = listNearbyPeople(
      db,
      userId,
      center,
      radius,
      (id) => realtime.isOnline(id),
    );
    json(res, 200, { people, radius, total: people.length });
    return;
  }

  const nearbyGreetMatch = pathname.match(/^\/api\/nearby\/([^/]+)\/greet$/);
  if (nearbyGreetMatch && method === "POST") {
    if (!allowRate(`nearby-greet:${userId}`, 20, 60 * 60 * 1000)) {
      throw new AppError(429, "打招呼太频繁了，休息一下");
    }
    const targetId = decodeURIComponent(nearbyGreetMatch[1]);
    const result = greetNearbyPerson(db, userId, targetId);
    // 新会话的第一条招呼语也要实时到达对方；已有聊天记录不会重复发送。
    if (result.message) realtime.broadcastMessage(result.message);
    json(res, 200, {
      conversation: getConversationSummary(db, userId, result.conversationId),
      greeted: result.greeted,
    });
    return;
  }

  // ---------- 金币（泡泡币）：账户 / 签到 / 心跳 / 事件 / 明细 / 名称 ----------

  // 首次调用会懒创建金币账户并自动发新手礼（db 层保证只发一次）。
  if (pathname === "/api/coins/summary" && method === "GET") {
    json(res, 200, getCoinSummary(db, userId));
    return;
  }

  if (pathname === "/api/coins/check-in" && method === "POST") {
    if (!allowRate(`coin-checkin:${userId}`, 10, 60_000)) {
      throw new AppError(429, "签到太频繁了，明天再来吧");
    }
    // 请求体可以为空；连签 / 重复签到由 db 层按北京时间自然日判断。
    const result = checkInCoins(db, userId);
    if (result.awarded) {
      broadcastCoinsSafe(realtime, userId, {
        type: "coins:updated",
        balance: result.balance,
        delta: result.amount,
        reason: "daily_checkin",
        label: coinReasonLabel("daily_checkin"),
      });
    }
    json(res, 200, { ...result, summary: getCoinSummary(db, userId) });
    return;
  }

  // 节日福利 / 节日任务：只在节日期间、用户在线（带着登录态请求）时能领。
  // 幂等靠金币明细的 ref：同一节日同一天只会有一笔。
  if (pathname === "/api/coins/festival-claim" && method === "POST") {
    if (!allowRate(`coin-festival:${userId}`, 12, 60_000)) {
      throw new AppError(429, "点得太快了，过一会儿再试");
    }
    const body = await readBody(req).catch(() => ({}));
    const wantTask = Boolean(body.task);
    const active = currentFestival(db);
    if (!active) throw new AppError(400, "现在没有进行中的节日活动");
    const ref = wantTask ? festivalTaskRef(active) : festivalClaimRef(active);
    const existing = db
      .prepare("SELECT 1 FROM coin_transactions WHERE user_id = ? AND ref = ?")
      .get(userId, ref);
    if (existing) {
      throw new AppError(
        409,
        wantTask ? "今天的节日任务奖励已经领过了" : "今天的节日福利已经领过了",
      );
    }
    if (wantTask) {
      const row = db
        .prepare(
          `SELECT COUNT(*) AS n FROM messages
           WHERE sender_id = ? AND created_at >= ? AND type NOT IN ('system', 'call')`,
        )
        .get(userId, beijingDayStart(active.dayKey)) as any;
      const done = Number(row?.n ?? 0);
      if (done < active.task.goalMessages) {
        throw new AppError(
          400,
          `再发 ${active.task.goalMessages - done} 条消息就能领这个任务奖励了`,
        );
      }
    }
    const amount = wantTask ? active.task.bonus : active.reward;
    const reason = wantTask ? "festival_task" : "festival_welfare";
    const result = awardCoins(db, userId, reason, {
      amount,
      detail: wantTask
        ? `${active.name}任务奖励`
        : `${active.name}福利 · 第 ${active.dayIndex + 1} 天`,
      ref,
    });
    if (!result || !result.awarded) {
      throw new AppError(409, "这次没领上，稍后再试一次");
    }
    broadcastCoinsSafe(realtime, userId, {
      type: "coins:updated",
      balance: result.balance,
      delta: result.amount,
      reason: result.reason,
      label: coinReasonLabel(result.reason),
    });
    json(res, 200, {
      awarded: true,
      amount: result.amount,
      summary: getCoinSummary(db, userId),
    });
    return;
  }

  if (pathname === "/api/coins/heartbeat" && method === "POST") {
    // 客户端首屏一次、之后每 5 分钟一次；限流只挡误触/刷接口。
    if (!allowRate(`coin-heartbeat:${userId}`, 30, 60_000)) {
      throw new AppError(429, "心跳太频繁了，休息一下");
    }
    const result = heartbeatCoins(db, userId);
    if (result.awarded) {
      broadcastCoinsSafe(realtime, userId, {
        type: "coins:updated",
        balance: result.balance,
        delta: result.amount,
        reason: "online_minutes",
        label: coinReasonLabel("online_minutes"),
      });
    }
    json(res, 200, result);
    return;
  }

  // 跨设备互动：返回当前用户的在线设备数 + 当前设备的 sessionId。
  if (pathname === "/api/devices" && method === "GET") {
    const deviceCount = realtime.getDeviceCount(userId);
    json(res, 200, { count: deviceCount });
    return;
  }

  // 「泡泡 AI 助手」使用时长：AI 助手会话可见时客户端每 30 秒上报一次，
  // 服务端按时间差累计，满 1 小时发 10 币（每天 1 次）。
  if (pathname === "/api/coins/ai-assistant-usage" && method === "POST") {
    // 正常每 30 秒一拍（2 次/分钟）；限流只挡脚本狂刷，不挡真实使用。
    if (!allowRate(`coin-ai-usage:${userId}`, 20, 60_000)) {
      throw new AppError(429, "上报太频繁了，休息一下");
    }
    const body = await readBody(req);
    const conversationId = String(body.conversationId ?? "").trim();
    if (!conversationId) throw new AppError(400, "缺少会话 id");
    // 时长奖励门禁：AI 被 kill switch 关掉（AI_USER_CHAT_DAILY=0）时不能攒；
    // 另外必须真的能用 AI（有自己的 Key / 平台额度允许 / 启用了本地模型）——
    // BYOK-only 模式下光打开会话、发消息只会收到固定引导，不算「使用 AI 助手」。
    let aiAvailable = false;
    try {
      const status = getAiUserStatus(db, userId);
      aiAvailable =
        status.available &&
        (hasUsableAi(db, userId) || status.local?.enabled === true);
    } catch {
      aiAvailable = false;
    }
    if (!aiAvailable) throw new AppError(400, "泡泡 AI 助手当前不可用");
    const result = reportAiAssistantUsage(db, userId, conversationId, {
      resume: body.resume === true,
    });
    if (result.awarded) {
      broadcastCoinsSafe(realtime, userId, {
        type: "coins:updated",
        balance: result.balance,
        delta: result.amount,
        reason: "ai_assistant_hour",
        label: coinReasonLabel("ai_assistant_hour"),
      });
    }
    json(res, 200, result);
    return;
  }

  // 小程序里玩小游戏的使用时长：小游戏页可见时客户端每 30 秒上报一次，
  // 服务端按时间差累计，每满 1 小时发 10 币（每天最多 3 小时 = 30 币）。
  if (pathname === "/api/coins/minigame-usage" && method === "POST") {
    // 正常每 30 秒一拍（2 次/分钟）；限流只挡脚本狂刷，不挡真实使用。
    if (!allowRate(`coin-minigame-usage:${userId}`, 20, 60_000)) {
      throw new AppError(429, "上报太频繁了，休息一下");
    }
    const body = await readBody(req);
    const gameId = String(body.gameId ?? "").trim();
    if (!gameId) throw new AppError(400, "缺少游戏 id");
    const result = reportMiniGameUsage(db, userId, gameId, {
      resume: body.resume === true,
    });
    if (result.awarded) {
      broadcastCoinsSafe(realtime, userId, {
        type: "coins:updated",
        balance: result.balance,
        delta: result.amount,
        reason: "mini_game_hour",
        label: coinReasonLabel("mini_game_hour"),
      });
    }
    json(res, 200, result);
    return;
  }

  // 客户端白名单事件（目前只有 theme_switch）：服务端观察不到的功能使用。
  if (pathname === "/api/coins/events" && method === "POST") {
    if (!allowRate(`coin-events:${userId}`, 20, 60_000)) {
      throw new AppError(429, "操作太频繁了，休息一下");
    }
    const body = await readBody(req);
    if (!isCoinClientEvent(body.event)) {
      throw new AppError(400, "不支持的金币事件");
    }
    const event = body.event;
    const result = grantCoinsSafe(db, realtime, userId, event, {
      detail: "切换了主题 / 外观",
    });
    json(res, 200, {
      awarded: result?.awarded ?? false,
      amount: result?.amount ?? 0,
      balance: result?.balance ?? getCoinSummary(db, userId).balance,
      reason: event,
      label: coinReasonLabel(event),
    });
    return;
  }

  if (pathname === "/api/coins/transactions" && method === "GET") {
    if (!allowRate(`coin-tx:${userId}`, 60, 60_000)) {
      throw new AppError(429, "查看太频繁了，休息一下");
    }
    const limitRaw = Number(url.searchParams.get("limit") ?? COIN_TX_PAGE_SIZE);
    const beforeRaw = url.searchParams.get("before");
    const before = beforeRaw === null || beforeRaw.trim() === "" ? undefined : Number(beforeRaw);
    json(
      res,
      200,
      listCoinTransactions(db, userId, {
        limit: Number.isFinite(limitRaw) ? limitRaw : COIN_TX_PAGE_SIZE,
        before: before !== undefined && Number.isFinite(before) ? before : undefined,
      }),
    );
    return;
  }

  if (pathname === "/api/coins/config" && method === "PUT") {
    if (!allowRate(`coin-config:${userId}`, 20, 60_000)) {
      throw new AppError(429, "改名字太频繁了，休息一下");
    }
    const body = await readBody(req);
    // 长度按 Unicode 码点算；超长 / 只有空白 / 格式不对都返回 400。
    const coinError = validateCoinCustomName(body.coinName, COIN_NAME_MAX, "金币名字");
    if (coinError) throw new AppError(400, coinError);
    const avatarError = validateCoinCustomName(body.avatarName, AVATAR_NAME_MAX, "形象名字");
    if (avatarError) throw new AppError(400, avatarError);
    const patch: { coinName?: string; avatarName?: string } = {};
    if (body.coinName !== undefined) {
      patch.coinName = normalizeCoinCustomName(body.coinName, COIN_NAME_MAX);
      if (patch.coinName) {
        const scan = moderateText(patch.coinName);
        if (!scan.ok) {
          throw new AppError(422, scan.reason ?? "金币名字没有通过内容审核");
        }
      }
    }
    if (body.avatarName !== undefined) {
      patch.avatarName = normalizeCoinCustomName(body.avatarName, AVATAR_NAME_MAX);
      if (patch.avatarName) {
        const scan = moderateText(patch.avatarName);
        if (!scan.ok) {
          throw new AppError(422, scan.reason ?? "形象名字没有通过内容审核");
        }
      }
    }
    json(res, 200, setCoinNames(db, userId, patch));
    return;
  }

  // ---------- 泡泡衣橱：装扮目录 / 购买 / 穿戴保存（AI_PET_SPEC.md §二十一） ----------
  // 价格只认 shared/petCosmetics.ts 服务端目录；客户端只提交 itemId / look。

  if (pathname === "/api/pet/cosmetics" && method === "GET") {
    const state = getPetCosmeticsState(db, userId);
    json(res, 200, { ...state, summary: getCoinSummary(db, userId) });
    return;
  }

  if (pathname === "/api/pet/cosmetics/unlock" && method === "POST") {
    if (!allowRate(`pet-cosmetic-unlock:${userId}`, 20, 60_000)) {
      throw new AppError(429, "解锁太频繁了，休息一下");
    }
    const body = await readBody(req);
    const result = unlockPetCosmetic(db, userId, String(body.itemId ?? ""));
    broadcastCoinsSpent(
      realtime,
      userId,
      result.price,
      result.balance,
      COIN_PET_COSMETIC_REASON,
    );
    json(res, 200, {
      itemId: result.itemId,
      price: result.price,
      balance: result.balance,
      owned: result.owned,
      look: result.state.look,
      customDesigns: result.state.customDesigns,
      summary: getCoinSummary(db, userId),
    });
    return;
  }

  if (pathname === "/api/pet/cosmetics/look" && method === "PUT") {
    if (!allowRate(`pet-cosmetic-look:${userId}`, 30, 60_000)) {
      throw new AppError(429, "换装太频繁了，休息一下");
    }
    const body = await readBody(req);
    // 服务端 normalize + 所有权校验；未购买返回 403「先去商城解锁」。
    const state = savePetLook(db, userId, body.look, body.customDesigns);
    json(res, 200, { look: state.look, customDesigns: state.customDesigns });
    return;
  }

  // ---------- 好友礼物与亲密度（shared/gifts.ts / gift-intimacy-contract.md §3.4） ----------
  // 礼物用泡泡币支付，服务端权威扣费；只有好友之间能互送，一对好友每天最多 +GIFT_DAILY_CAP 亲密度。

  if (pathname === "/api/gifts/summary" && method === "GET") {
    json(res, 200, getGiftSummary(db, userId));
    return;
  }

  // 礼物成就 / 头像徽章（2026-11-30）：只读聚合，不改金币与亲密度。
  if (pathname === "/api/gifts/achievements" && method === "GET") {
    json(res, 200, giftStatsForUser(db, userId));
    return;
  }

  if (pathname === "/api/gifts/badges" && method === "GET") {
    const ids = (url.searchParams.get("ids") ?? "")
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean)
      .slice(0, 80);
    json(res, 200, giftBadgesForUsers(db, ids));
    return;
  }

  const giftFriendMatch = pathname.match(/^\/api\/gifts\/friends\/([^/]+)$/);
  if (giftFriendMatch && method === "GET") {
    const friendId = decodeURIComponent(giftFriendMatch[1]);
    // 非好友 / 用户不存在 / AI 账号由 db 层统一抛 400「只能查看好友的亲密度」。
    json(res, 200, getGiftFriendDetail(db, userId, friendId));
    return;
  }

  if (pathname === "/api/gifts/send" && method === "POST") {
    if (!allowRate(`gift-send:${userId}`, GIFT_SEND_PER_MINUTE, 60_000)) {
      throw new AppError(429, "送礼物太频繁了，休息一下");
    }
    const body = await readBody(req);
    // 校验顺序 / 文案全部在 db.sendGift 里按契约 §4.3 表格执行；
    // 第 7 个参数是**原始**附赠金额（由 db 层用共享校验函数出文案，HTTP 层不重复判断）。
    const result = sendGift(
      db,
      userId,
      body.toUserId,
      body.giftId,
      body.note,
      Date.now(),
      body.coinAmount,
    );
    // 送礼人：礼物价（系统消耗）+ 附赠（转给收礼人）合并成**一条** coins:updated。
    broadcastCoinsSafe(realtime, userId, {
      type: "coins:updated",
      balance: result.balance,
      delta: -(result.record.price + result.coinAmount),
      reason: "gift_send",
      label: "送出礼物",
    });
    // 收礼人：只有附赠 > 0 才有余额变化（客户端通用 toast 显示「好友互赠 +N 泡泡币」）。
    if (result.coinAmount > 0) {
      broadcastCoinsSafe(realtime, result.record.toUserId, {
        type: "coins:updated",
        balance: result.recipientBalance ?? 0,
        delta: result.coinAmount,
        reason: COIN_FRIEND_GIFT_REASON,
        label: coinReasonLabel(COIN_FRIEND_GIFT_REASON),
      });
    }
    // 礼物消息已经写库：双方聊天框即时出现礼物卡片。
    // 安全：AI 自动回复引擎 afterMessage 第一行就是「非 text 直接 return」，不会触发代回。
    realtime.broadcastMessage(result.message);
    // 亲密度：两个人各收到一份「按自己视角套备注」的快照。
    const fromView = giftFriendSnapshot(db, userId, result.record.toUserId)!;
    const toView = giftFriendSnapshot(db, result.record.toUserId, userId)!;
    realtime.broadcastToUsers([userId], {
      type: "intimacy:updated",
      friend: fromView,
      delta: result.record.intimacy,
      giftFromUserId: userId,
    });
    realtime.broadcastToUsers([result.record.toUserId], {
      type: "intimacy:updated",
      friend: toView,
      delta: result.record.intimacy,
      giftFromUserId: userId,
    });
    console.log(
      `[gifts] ${result.record.fromName} → ${result.record.toName} ${result.record.giftName} +${result.record.intimacy} 亲密度（累计 ${result.total}）`,
    );
    json(res, 201, {
      gift: { ...result.record, direction: "sent" },
      message: result.message,
      intimacy: fromView,
      balance: result.balance,
      coinName: result.coinName,
      coinAmount: result.coinAmount,
    });
    return;
  }

  // ---------- 小程序：战绩、排行与联机大厅 ----------

  if (pathname === "/api/miniapps/overview" && method === "GET") {
    const overview = getMiniGameOverview(db, userId);
    const lobby = realtime.miniGames.snapshot();
    overview.totals.queued = lobby.queued;
    overview.live = lobby.live;
    json(res, 200, { overview });
    return;
  }

  if (pathname === "/api/miniapps/records" && method === "POST") {
    const body = await readBody(req);
    const gameId = String(body.gameId ?? "");
    // 2026-12-03 起全部游戏按局收费：不再有「未解锁不能上报」的买断门槛，
    // 费用随战绩写入同一事务扣除（历史买断用户 / 新游限免免费），余额不够 402。
    const record = createMiniGameRecordCharged(db, userId, {
      gameId: gameId as MiniGameRecordInput["gameId"],
      variant: typeof body.variant === "string" ? body.variant : undefined,
      mode: String(body.mode ?? "solo") as MiniGameRecordInput["mode"],
      result: String(body.result ?? "complete") as MiniGameRecordInput["result"],
      score: body.score === undefined ? undefined : Number(body.score),
      durationMs:
        body.durationMs === undefined ? undefined : Number(body.durationMs),
      detail: typeof body.detail === "string" ? body.detail : undefined,
    });
    // 本局扣掉的币广播给本人所有设备（余额 / 明细即时刷新）。
    if ((record.charged ?? 0) > 0) {
      broadcastCoinsSpent(
        realtime,
        userId,
        record.charged ?? 0,
        readCoinBalance(db, userId),
        "game_play",
      );
    }
    // 完成一局小程序 +3 币（每天最多 5 局）；发放失败不影响战绩本身。
    const gameName = findMiniGame(gameId)?.name ?? "小程序";
    grantCoinsSafe(db, realtime, userId, "mini_game", {
      detail: `玩了一局${gameName}`,
    });
    // 成就判定：刚解锁的成就发币 + 系统消息（失败不影响战绩）。
    try {
      const newlyUnlocked = evaluateMiniGameAchievements(db, userId, gameId);
      for (const achievement of newlyUnlocked) {
        grantCoinsSafe(db, realtime, userId, "game_achievement", {
          amount: achievement.reward,
          ref: `achv:${achievement.id}`,
          detail: `成就「${achievement.label}」：${achievement.description}`,
        });
      }
    } catch (error) {
      console.warn("[miniapps] 成就判定失败（不影响战绩）", error);
    }
    // 口碑邀请：累计 5 局或连玩 3 局时，顺带告诉前端可以弹评价框了。
    // 判定与节流都在服务端，前端只管展示，避免各端自己算导致「怎么又弹」。
    const reviewPrompt = miniGameReviewInvite(db, userId, gameId);
    json(res, 201, {
      record,
      stats: getMiniGameStats(db, userId),
      reviewPrompt,
    });
    return;
  }

  // 游戏口碑：全站可见的评价（不按好友过滤），每个人都能评、能看。
  if (pathname === "/api/miniapps/reviews" && method === "GET") {
    const gameId = String(url.searchParams.get("gameId") ?? "");
    json(res, 200, {
      review: getMiniGameReviewOverview(db, userId, gameId),
    });
    return;
  }

  if (pathname === "/api/miniapps/reviews" && method === "POST") {
    if (!allowRate(`mini-review:${userId}`, 20, 60_000)) {
      throw new AppError(429, "评价提交太频繁了，歇一会儿");
    }
    const body = await readBody(req);
    const review = upsertMiniGameReview(
      db,
      userId,
      String(body.gameId ?? ""),
      Number(body.stars ?? 0),
      String(body.comment ?? ""),
    );
    json(res, 200, {
      review,
      summary: getMiniGameReviewOverview(db, userId, review.gameId).summary,
      recommendations: listMiniGameRecommendations(db, userId, 6),
    });
    return;
  }

  if (pathname === "/api/miniapps/recommendations" && method === "GET") {
    const requested = Number(url.searchParams.get("limit") ?? 8);
    const limit = Number.isFinite(requested)
      ? Math.max(1, Math.min(20, Math.floor(requested)))
      : 8;
    json(res, 200, {
      recommendations: listMiniGameRecommendations(db, userId, limit),
    });
    return;
  }

  if (pathname === "/api/miniapps/trial/claim" && method === "POST") {
    if (!allowRate(`minigame-trial:${userId}`, 60, 60_000)) {
      throw new AppError(429, "领奖励太频繁了，休息一下");
    }
    const body = await readBody(req);
    const claim = prepareMiniGameTrialClaim(
      db,
      userId,
      String(body.gameId ?? ""),
      String(body.taskId ?? ""),
    );
    // 统一走 grantCoinsSafe：ref 永久去重、每日上限、WebSocket 广播都在这里。
    const granted = grantCoinsSafe(db, realtime, userId, "new_game_trial", {
      amount: claim.reward,
      ref: claim.ref,
      detail: `试玩《${claim.game.name}》· ${claim.task.label}`,
    });
    if (!granted) {
      throw new AppError(500, "奖励发放失败，请稍后再试");
    }
    if (!granted.awarded) {
      // 并发重复领取 / 今日封顶：prepare 已经排除了普通重复，这里只可能是竞态。
      throw new AppError(409, "这个试玩奖励已经领过了");
    }
    json(res, 200, {
      gameId: claim.game.id,
      taskId: claim.task.id,
      awarded: true,
      amount: granted.amount,
      balance: granted.balance,
      summary: getCoinSummary(db, userId),
      trial: getMiniGameTrialOverview(db, userId),
    });
    return;
  }

  const miniAppUnlockMatch = pathname.match(/^\/api\/miniapps\/([^/]+)\/unlock$/);
  if (miniAppUnlockMatch && method === "POST") {
    if (!allowRate(`coin-unlock:${userId}`, 10, 60_000)) {
      throw new AppError(429, "解锁太频繁了，休息一下");
    }
    const gameId = decodeURIComponent(miniAppUnlockMatch[1]);
    // 服务端校验价格 / 重复 / 余额：404 / 400（游戏不存在或免费）/ 409 / 402。
    const result = unlockMiniGame(db, userId, gameId);
    broadcastCoinsSpent(realtime, userId, result.price, result.balance);
    json(res, 200, { ...result, summary: getCoinSummary(db, userId) });
    return;
  }

  if (pathname === "/api/miniapps/leaderboard" && method === "GET") {
    const gameId = String(url.searchParams.get("gameId") ?? "");
    const variant = url.searchParams.get("variant");
    const requested = Number(
      url.searchParams.get("limit") ?? MINIAPPS_LEADERBOARD_LIMIT,
    );
    const limit = Number.isFinite(requested)
      ? Math.max(1, Math.min(50, Math.floor(requested)))
      : MINIAPPS_LEADERBOARD_LIMIT;
    const scope =
      url.searchParams.get("scope") === "friends" ? "friends" : "all";
    json(res, 200, {
      leaderboard: getMiniGameLeaderboard(
        db,
        userId,
        gameId,
        variant,
        limit,
        scope,
      ),
    });
    return;
  }

  if (pathname === "/api/miniapps/social" && method === "GET") {
    json(res, 200, {
      social: getMiniGameSocial(db, userId, (friendId) =>
        realtime.isOnline(friendId),
      ),
    });
    return;
  }

  if (pathname === "/api/miniapps/lobby" && method === "GET") {
    json(res, 200, realtime.miniGames.snapshot());
    return;
  }

  // 密保问题：查看 / 覆盖保存自己那一套。
  // 规则统一由 parseSecuritySet 校验：自己出题 ≥1 道、预设题 ≥3 道、最多 5 道。
  if (pathname === "/api/security-questions" && method === "GET") {
    const questions = listSecurityQuestions(db, userId);
    json(res, 200, {
      mode: getSecurityMode(db, userId),
      questions,
      presets: PRESET_QUESTIONS,
      limits: {
        minCustom: SECURITY_MIN_CUSTOM,
        minPreset: SECURITY_MIN_PRESET,
        max: SECURITY_MAX_QUESTIONS,
      },
    });
    return;
  }

  if (pathname === "/api/security-questions" && method === "PUT") {
    if (!allowRate(`security-set:${userId}`, 10, 60 * 60_000)) {
      throw new AppError(429, "设置太频繁，请稍后再试");
    }
    const body = await readBody(req);
    const parsed = parseSecuritySet(body);
    const questions = await saveSecuritySet(db, userId, parsed);
    json(res, 200, { mode: parsed.mode, questions });
    return;
  }

  if (pathname === "/api/auth/password" && method === "POST") {
    const body = await readBody(req);
    const currentPassword =
      typeof body.currentPassword === "string" ? body.currentPassword : "";
    const newPassword =
      typeof body.newPassword === "string" ? body.newPassword : "";
    const problem = passwordProblem(newPassword);
    if (problem) throw new AppError(400, problem);
    const me = getUserById(db, userId);
    if (!me) throw new AppError(401, "用户不存在");
    const stored = getPasswordHash(db, userId);
    if (stored) {
      if (passwordGuard.blocked(me.phone)) {
        throw new AppError(429, "密码尝试次数过多，请 10 分钟后再试");
      }
      if (!(await verifyPasswordAsync(currentPassword, stored))) {
        passwordGuard.record(me.phone);
        throw new AppError(401, "当前密码不正确");
      }
      passwordGuard.clear(me.phone);
    }
    setUserPassword(db, userId, await hashPasswordAsync(newPassword));
    revokeRecoveryCodes(db, userId);
    // 改密让旧会话立即失效（SECURITY.md：改密 / 密保重置 / 管理员重置密码 / 封禁都会
    // 让旧 token 立即失效）。同时给当前设备签发新 token，避免自己在改密后被踢下线。
    const epoch = bumpUserSessionEpoch(db, userId);
    json(res, 200, {
      ok: true,
      user: getUserById(db, userId),
      token: issueSessionToken(db, req, userId),
    });
    return;
  }

  if (pathname === "/api/me/avatar" && method === "POST") {
    if (ipRateLimited(req, allowRate, "avatar", 120, 60 * 60_000)) {
      throw new AppError(429, "头像更新太频繁，请稍后再试");
    }
    const headerMime = normalizeMime(req.headers["content-type"]);
    const mime = MIME_EXT[headerMime];
    if (!mime || !headerMime.startsWith("image/")) {
      throw new AppError(400, "头像必须是图片");
    }
    const buffer = await readRawBody(req, MAX_AVATAR);
    if (!buffer.length) throw new AppError(400, "文件为空");
    if (!looksLikeMime(headerMime, buffer)) {
      throw new AppError(400, "文件内容与类型不一致");
    }
    const avatarDir = path.join(mediaDir, "avatars");
    mkdirSync(avatarDir, { recursive: true, mode: MEDIA_DIR_MODE });
    const filePath = path.join(avatarDir, `${userId}.${mime}`);
    const oldPath = getAvatarPath(db, userId);
    writeFileSync(filePath, buffer, { mode: MEDIA_FILE_MODE });
    try {
      const user = setUserAvatar(
        db,
        userId,
        `/api/avatars/${encodeURIComponent(userId)}?v=${Date.now()}`,
        filePath,
      );
      if (oldPath && oldPath !== filePath && existsSync(oldPath)) {
        try {
          unlinkSync(oldPath);
        } catch {
          // Best-effort cleanup of the previous avatar.
        }
      }
      realtime.broadcastUserUpdated(userId);
      json(res, 200, { user });
    } catch (error) {
      if (existsSync(filePath)) unlinkSync(filePath);
      throw error;
    }
    return;
  }

  if (pathname === "/api/bootstrap" && method === "GET") {
    const data = getBootstrap(db, userId);
    data.onlineUserIds = data.conversations
      .map((conversation) => conversation.peer.id)
      .filter((id) => realtime.isOnline(id));
    data.features = { asr: asr.status() };
    data.moments = getMomentsSummary(db, userId);
    json(res, 200, data);
    return;
  }

  if (pathname === "/api/conversations" && method === "GET") {
    json(res, 200, { conversations: listConversations(db, userId) });
    return;
  }

  if (pathname === "/api/conversations" && method === "POST") {
    const body = await readBody(req);
    const phone = String(body.phone ?? "").trim();
    if (!/^1[3-9]\d{9}$/.test(phone)) throw new AppError(400, "请输入正确的手机号");
    const peer = searchUserByPhone(db, phone);
    if (!peer) throw new AppError(404, "这个手机号还没有注册泡泡");
    if (peer.id === userId) throw new AppError(400, "不能和自己聊天");
    // 微信式单向拉黑：只有「对方拉黑了我」才不能发起聊天；我拉黑了对方照样能发。
    if (hasBlocked(db, peer.id, userId)) {
      throw new AppError(403, "对方已将你拉黑，无法发起聊天");
    }
    const conversationId = getOrCreateDirectConversation(db, userId, peer.id);
    const summary = getConversationSummary(db, userId, conversationId);
    json(res, 200, { conversation: summary });
    return;
  }

  const conversationSettingsMatch = pathname.match(
    /^\/api\/conversations\/([^/]+)\/settings$/,
  );
  if (conversationSettingsMatch && method === "PATCH") {
    const conversationId = decodeURIComponent(conversationSettingsMatch[1]);
    const body = await readBody(req);
    if (
      body.muted === undefined &&
      body.priority === undefined &&
      body.pinned === undefined
    ) {
      throw new AppError(400, "没有需要保存的设置");
    }
    let conversation = getConversationSummary(db, userId, conversationId);
    if (!conversation) throw new AppError(404, "会话不存在");
    if (body.priority !== undefined) {
      conversation = setConversationPriority(
        db,
        conversationId,
        userId,
        body.priority,
      );
    }
    // 置顶和免打扰都是个人设置，可同一次提交；每次都用返回的 conversation 继续。
    if (body.pinned !== undefined) {
      conversation = setConversationPinned(
        db,
        conversationId,
        userId,
        body.pinned,
      );
    }
    if (body.muted !== undefined) {
      conversation = setConversationMuted(
        db,
        conversationId,
        userId,
        body.muted,
        body.muteUntil,
      );
    }
    // 只通知自己的其他设备，不影响会话里的其他人（免打扰 / 置顶是个人设置）。
    realtime.broadcastConversationUpdated([userId]);
    json(res, 200, { conversation });
    return;
  }

  const conversationRemarkMatch = pathname.match(
    /^\/api\/conversations\/([^/]+)\/remark$/,
  );
  if (conversationRemarkMatch && method === "PATCH") {
    const conversationId = decodeURIComponent(conversationRemarkMatch[1]);
    const body = await readBody(req);
    const conversation = setFriendRemark(db, conversationId, userId, body.remark);
    // 备注只对设置者可见：只刷新自己的其他设备，不通知对方。
    realtime.broadcastConversationUpdated([userId]);
    json(res, 200, { conversation });
    return;
  }

  // ---------- 提醒中心：新功能公告 / 我的提醒 / 特别关心 ----------

  if (pathname === "/api/reminder-center" && method === "GET") {
    json(res, 200, { center: getReminderCenter(db, userId) });
    return;
  }

  if (pathname === "/api/announcements" && method === "POST") {
    if (!isAdminUser(db, userId)) {
      throw new AppError(403, "只有管理员可以发布公告");
    }
    const body = await readBody(req);
    const announcement = createAnnouncement(db, userId, {
      version: body.version,
      title: body.title,
      items: body.items,
      audience: body.audience,
    });
    // 内部更新只给管理员看，不实时推送给任何在线用户（包括管理员本人，
    // 下次打开提醒中心时能看到未读红点）。
    if (announcement.audience === "all") {
      realtime.broadcastAnnouncement(announcement, userId);
    }
    json(res, 200, { announcement });
    return;
  }

  if (pathname === "/api/announcements/read-all" && method === "POST") {
    const marked = markAllAnnouncementsRead(db, userId);
    json(res, 200, { marked, center: getReminderCenter(db, userId) });
    return;
  }

  // ---------- 系统消息：成就 / 商店提醒（服务端主动写，用户只读） ----------

  if (pathname === "/api/system-messages" && method === "GET") {
    const url = new URL(req.url ?? "", "http://localhost");
    const rawLimit = url.searchParams.get("limit");
    const limitRaw = rawLimit == null || rawLimit === "" ? NaN : Number(rawLimit);
    const page = listSystemMessages(
      db,
      userId,
      Number.isFinite(limitRaw) ? limitRaw : 50,
    );
    json(res, 200, page);
    return;
  }

  if (pathname === "/api/system-messages/read-all" && method === "POST") {
    const marked = markAllSystemMessagesRead(db, userId);
    json(res, 200, { marked, unread: countUnreadSystemMessages(db, userId) });
    return;
  }

  const announcementReadMatch = pathname.match(
    /^\/api\/announcements\/([^/]+)\/read$/,
  );
  if (announcementReadMatch && method === "POST") {
    const announcement = markAnnouncementRead(
      db,
      userId,
      decodeURIComponent(announcementReadMatch[1]),
    );
    json(res, 200, { announcement });
    return;
  }

  if (pathname === "/api/reminders" && method === "POST") {
    const body = await readBody(req);
    const reminder = createReminder(db, userId, body);
    // 新建一条提醒 +1 币（每天 1 次）。
    grantCoinsSafe(db, realtime, userId, "reminder_create", {
      detail: "新建了一条提醒",
    });
    json(res, 200, { reminder });
    return;
  }

  const reminderFiredMatch = pathname.match(/^\/api\/reminders\/([^/]+)\/fired$/);
  if (reminderFiredMatch && method === "POST") {
    const body = await readBody(req);
    const reminder = markReminderFired(
      db,
      userId,
      decodeURIComponent(reminderFiredMatch[1]),
      body.occurrence,
    );
    json(res, 200, { reminder });
    return;
  }

  const reminderMatch = pathname.match(/^\/api\/reminders\/([^/]+)$/);
  if (reminderMatch && method === "PATCH") {
    const body = await readBody(req);
    const reminder = updateReminder(
      db,
      userId,
      decodeURIComponent(reminderMatch[1]),
      body,
    );
    json(res, 200, { reminder });
    return;
  }

  if (reminderMatch && method === "DELETE") {
    const result = deleteReminder(
      db,
      userId,
      decodeURIComponent(reminderMatch[1]),
    );
    json(res, 200, result);
    return;
  }

  // ---------- 大文件分片上传（>30MB 客户端走这条路，绕开 Cloudflare 单请求上限） ----------

  if (pathname === "/api/uploads" && method === "POST") {
    // 大文件会话按 IP 限流：账号配额 5GB 仍在，这里挡的是批量建会话刷盘。
    if (ipRateLimited(req, allowRate, "upload-init", 600, 60 * 60_000)) {
      throw new AppError(429, "上传太频繁，请稍后再试");
    }
    const body = await readBody(req);
    const conversationId = String(body.conversationId ?? "").trim();
    const conversation = getConversation(db, conversationId);
    if (!conversation) throw new AppError(404, "会话不存在");
    if (!isMember(db, conversationId, userId)) {
      throw new AppError(403, "你不在这个会话里");
    }
    const name = sanitizeUploadName(String(body.name ?? ""));
    if (!name) throw new AppError(400, "文件名不能为空");
    const size = Number(body.size);
    if (!Number.isSafeInteger(size) || size < 1) {
      throw new AppError(400, "文件大小不正确");
    }
    // 文件传输助手不设单文件上限，只受磁盘剩余空间约束；普通会话仍是 200MB。
    const isAssistantConversation = conversation.kind === "assistant";
    if (!isAssistantConversation && size > MAX_FILE_BYTES) {
      throw new AppError(400, `文件不能超过 ${MAX_FILE_SIZE_LABEL}`);
    }
    // 磁盘是助手唯一的上限：除了本文件，还要给「最近还在上传、但还没写盘」的
    // 其它会话留出剩余空间，避免同时排队多个超大文件把磁盘未来空间全部超卖。
    assertDiskSpaceForUpload(
      mediaDir,
      size +
        sumActiveUploadRemainingBytes(
          db,
          Date.now() - ACTIVE_UPLOAD_WINDOW_MS,
        ),
    );
    // 任何扩展名都放行（含 exe / msi / dmg / pkg / bat / ps1）：产品策略是
    // 「什么格式都能传」，安全性靠下载时的 attachment + nosniff，不靠扩展名白名单。
    const ext = fileExtensionOf(name);
    const requestedMime = normalizeMime(
      typeof body.mime === "string" ? body.mime : "",
    );
    const mime = FILE_MIME[ext] || requestedMime || "application/octet-stream";
    // 账号配额：已落库的聊天/朋友圈媒体 + 其它还在途的分片会话一起算，
    // 避免连开多个大文件会话把配额瞬间放大（LOG-04）。
    // 文件传输助手不占配额（它的媒体也不计入 used），只受上面的磁盘检查约束。
    if (!isAssistantConversation) {
      const used = sumAccountStorageBytes(db, userId);
      if (used + size > MAX_ACCOUNT_MEDIA_BYTES) {
        throw new AppError(
          400,
          `账号文件空间不足（上限 ${MAX_ACCOUNT_MEDIA_BYTES / 1024 / 1024 / 1024}GB），请先清理聊天记录`,
        );
      }
    }
    const upload = createUploadSession(db, {
      ownerId: userId,
      conversationId,
      name,
      mime,
      size,
      chunkSize: UPLOAD_CHUNK_SIZE,
    });
    json(res, 200, {
      upload: {
        id: upload.id,
        chunkSize: upload.chunkSize,
        size: upload.size,
        name: upload.name,
        mime: upload.mime,
        received: [],
      },
    });
    return;
  }

  const uploadChunkMatch = pathname.match(
    /^\/api\/uploads\/([^/]+)\/chunks\/(\d+)$/,
  );
  if (uploadChunkMatch && method === "PUT") {
    const upload = getUploadSession(
      db,
      decodeURIComponent(uploadChunkMatch[1]),
    );
    if (!upload || upload.status !== "open") {
      throw new AppError(404, "上传会话不存在或已过期");
    }
    if (upload.ownerId !== userId) {
      throw new AppError(403, "你不在这个会话里");
    }
    const index = Number(uploadChunkMatch[2]);
    const total = Math.ceil(upload.size / upload.chunkSize);
    if (!Number.isInteger(index) || index < 0 || index >= total) {
      throw new AppError(400, "分片序号不正确");
    }
    const expected =
      index === total - 1
        ? upload.size - index * upload.chunkSize
        : upload.chunkSize;
    // 每片写盘前都确认磁盘还有「本片 + 512MB 留白」：init 之后别的上传/大文件
    // 可能已经把空间吃掉，只靠 init 一次性检查保不住这块留白。
    assertDiskSpaceForUpload(mediaDir, expected);
    const filePath = uploadChunkPath(mediaDir, upload.id, index);
    const received = await writeChunkToFile(req, filePath, expected);
    if (received !== expected) {
      // 少传/多传都不记录；删掉半截文件，客户端重传这一片即可。
      if (existsSync(filePath)) unlinkSync(filePath);
      throw new AppError(400, "分片大小不正确");
    }
    upsertUploadChunk(db, upload.id, index, received);
    json(res, 200, {
      uploadId: upload.id,
      received: listUploadChunks(db, upload.id).map((chunk) => chunk.index),
    });
    return;
  }

  const uploadGetMatch = pathname.match(/^\/api\/uploads\/([^/]+)$/);
  if (uploadGetMatch && method === "GET") {
    const upload = getUploadSession(db, decodeURIComponent(uploadGetMatch[1]));
    if (!upload) throw new AppError(404, "上传会话不存在或已过期");
    if (upload.ownerId !== userId) {
      throw new AppError(403, "你不在这个会话里");
    }
    json(res, 200, {
      upload: {
        id: upload.id,
        name: upload.name,
        size: upload.size,
        mime: upload.mime,
        chunkSize: upload.chunkSize,
        received: listUploadChunks(db, upload.id).map((chunk) => chunk.index),
        completed: upload.status === "completed",
        ...(upload.mediaId ? { mediaId: upload.mediaId } : {}),
      },
    });
    return;
  }

  const uploadCompleteMatch = pathname.match(
    /^\/api\/uploads\/([^/]+)\/complete$/,
  );
  if (uploadCompleteMatch && method === "POST") {
    const uploadId = decodeURIComponent(uploadCompleteMatch[1]);
    const upload = getUploadSession(db, uploadId);
    if (!upload) throw new AppError(404, "上传会话不存在或已过期");
    if (upload.ownerId !== userId) {
      throw new AppError(403, "你不在这个会话里");
    }
    // 重复 complete 幂等返回同一个 media（客户端网络超时重试会走到这里）。
    if (upload.status === "completed" && upload.mediaId) {
      const existing = getMedia(db, upload.mediaId);
      if (!existing) throw new AppError(404, "上传会话不存在或已过期");
      json(res, 200, {
        media: {
          id: existing.id,
          mime: existing.mime,
          size: existing.size,
          name: upload.name,
          createdAt: existing.createdAt,
        },
      });
      return;
    }
    const total = Math.ceil(upload.size / upload.chunkSize);
    const chunks = listUploadChunks(db, upload.id);
    const complete =
      chunks.length === total &&
      chunks.every((chunk, position) => {
        const expected =
          position === total - 1
            ? upload.size - position * upload.chunkSize
            : upload.chunkSize;
        return chunk.index === position && chunk.size === expected;
      });
    if (!complete) throw new AppError(400, "分片不完整，请重试");
    // complete 再核一次配额：init 之后可能又开了别的会话 / 传了朋友圈媒体。
    // 文件传输助手不占账号配额，跳过这一步。
    const uploadConversation = getConversation(db, upload.conversationId);
    if (
      uploadConversation?.kind !== "assistant" &&
      sumAccountStorageBytes(db, userId) > MAX_ACCOUNT_MEDIA_BYTES
    ) {
      throw new AppError(
        400,
        `账号文件空间不足（上限 ${MAX_ACCOUNT_MEDIA_BYTES / 1024 / 1024 / 1024}GB），请先清理聊天记录或朋友圈`,
      );
    }
    // 合并是逐片追加后立即删除，峰值只多一个分片；这里 reserveBytes:0，
    // 避免磁盘刚好剩 512MB 时被「再留一个 512MB」误拒。
    assertDiskSpaceForUpload(mediaDir, Math.min(upload.size, upload.chunkSize), {
      reserveBytes: 0,
    });
    const ext = fileExtensionOf(upload.name);
    const fileId = `media_${randomUUID()}`;
    const filePath = path.join(mediaDir, `${fileId}.${ext || "bin"}`);
    try {
      const size = await mergeChunksToMedia(
        uploadTempDir(mediaDir, upload.id),
        filePath,
        chunks,
      );
      if (size !== upload.size) {
        throw new AppError(400, "分片不完整，请重试");
      }
      // 合并是异步的：期间可能有并发的第二个 complete 先完成了，以数据库为准回退。
      const fresh = getUploadSession(db, upload.id);
      if (fresh?.status === "completed" && fresh.mediaId) {
        if (existsSync(filePath)) unlinkSync(filePath);
        const existing = getMedia(db, fresh.mediaId);
        if (!existing) throw new AppError(404, "上传会话不存在或已过期");
        json(res, 200, {
          media: {
            id: existing.id,
            mime: existing.mime,
            size: existing.size,
            name: upload.name,
            createdAt: existing.createdAt,
          },
        });
        return;
      }
      const record = createMedia(
        db,
        userId,
        upload.conversationId,
        upload.mime,
        size,
        filePath,
      );
      markUploadCompleted(db, upload.id, record.id);
      // 合并成功后临时分片就没用了；会话行保留，供重复 complete 幂等返回。
      removeUploadDir(mediaDir, upload.id);
      json(res, 200, {
        media: {
          id: record.id,
          mime: record.mime,
          size: record.size,
          name: upload.name,
          createdAt: record.createdAt,
        },
      });
    } catch (error) {
      if (existsSync(filePath)) unlinkSync(filePath);
      // 合并期间可能有并发的第二个 complete 先完成了（并删掉了临时分片），
      // 客户端重试/双端同时 complete 时回退成返回同一个 media。
      const fresh = getUploadSession(db, upload.id);
      if (fresh?.status === "completed" && fresh.mediaId) {
        const existing = getMedia(db, fresh.mediaId);
        if (existing) {
          json(res, 200, {
            media: {
              id: existing.id,
              mime: existing.mime,
              size: existing.size,
              name: upload.name,
              createdAt: existing.createdAt,
            },
          });
          return;
        }
      }
      throw error;
    }
    return;
  }

  const uploadDeleteMatch = pathname.match(/^\/api\/uploads\/([^/]+)$/);
  if (uploadDeleteMatch && method === "DELETE") {
    const upload = getUploadSession(
      db,
      decodeURIComponent(uploadDeleteMatch[1]),
    );
    if (!upload) throw new AppError(404, "上传会话不存在或已过期");
    if (upload.ownerId !== userId) {
      throw new AppError(403, "你不在这个会话里");
    }
    if (upload.status === "completed") {
      throw new AppError(400, "上传已完成，不能取消");
    }
    deleteUploadSession(db, upload.id);
    removeUploadDir(mediaDir, upload.id);
    json(res, 200, { ok: true });
    return;
  }

  const mediaUploadMatch = pathname.match(
    /^\/api\/conversations\/([^/]+)\/media$/,
  );
  if (mediaUploadMatch && method === "POST") {
    const conversationId = decodeURIComponent(mediaUploadMatch[1]);
    const conversation = getConversation(db, conversationId);
    if (!conversation) throw new AppError(404, "会话不存在");
    if (!isMember(db, conversationId, userId)) {
      throw new AppError(403, "你不在这个会话里");
    }
    const headerMime = normalizeMime(req.headers["content-type"]);
    const knownMime = MIME_EXT[headerMime] ? headerMime : "";
    const requestedName = (url.searchParams.get("name") ?? "").trim();
    const fileExt = requestedName ? fileExtensionOf(requestedName) : "";
    // 同上：不按扩展名拦截，任何格式都收（含可执行文件与安装包）。
    const isFile = !knownMime && Boolean(requestedName);
    if (!knownMime && !isFile) {
      throw new AppError(400, "不支持的文件类型");
    }
    const mime =
      knownMime || FILE_MIME[fileExt] || "application/octet-stream";
    let buffer = await readRawBody(req, MAX_MEDIA);
    if (!buffer.length) throw new AppError(400, "文件为空");
    // 单请求路径的兜底上限：普通会话仍是 200MB；文件传输助手不设上限。
    // 助手的大文件（>30MB）客户端会走分片，这条路径实际只处理 ≤MAX_MEDIA(60MB)。
    const isAssistantConversation = conversation.kind === "assistant";
    if (
      isFile &&
      !isAssistantConversation &&
      buffer.length > MAX_FILE_BYTES
    ) {
      throw new AppError(400, `文件不能超过 ${MAX_FILE_SIZE_LABEL}`);
    }
    assertDiskSpaceForUpload(
      mediaDir,
      buffer.length +
        sumActiveUploadRemainingBytes(
          db,
          Date.now() - ACTIVE_UPLOAD_WINDOW_MS,
        ),
    );
    if (knownMime && !looksLikeMime(knownMime, buffer)) {
      throw new AppError(400, "文件内容与类型不一致");
    }
    // 纵深防御：客户端上传前已经剥过 EXIF，但客户端可以被改、接口可以被直接调，
    // 所以服务端对 jpeg/png/webp 再剥一遍（只删元数据段，不动像素）。
    // 放在配额/落盘之前，后面记录的 size 自然是剥离后的大小。
    const stripped = stripImageMetadataBytes(buffer, mime);
    if (stripped) buffer = Buffer.from(stripped);
    // 单请求上传也要计入账号配额（助手不占配额）；以前这条路径完全不受 5GB 上限约束（LOG-04）。
    if (
      !isAssistantConversation &&
      sumAccountStorageBytes(db, userId) + buffer.length >
        MAX_ACCOUNT_MEDIA_BYTES
    ) {
      throw new AppError(
        400,
        `账号文件空间不足（上限 ${MAX_ACCOUNT_MEDIA_BYTES / 1024 / 1024 / 1024}GB），请先清理聊天记录或朋友圈`,
      );
    }
    const mediaId = `media_${randomUUID()}`;
    const extension = knownMime ? MIME_EXT[knownMime] : fileExt || "bin";
    const filePath = path.join(mediaDir, `${mediaId}.${extension}`);
    try {
      // 用异步写盘：多张照片并行上传时不要阻塞事件循环。
      await writeFile(filePath, buffer, { mode: MEDIA_FILE_MODE });
      const record = createMedia(
        db,
        userId,
        conversationId,
        mime,
        buffer.length,
        filePath,
      );
      json(res, 200, {
        media: {
          id: record.id,
          mime: record.mime,
          size: record.size,
          name: isFile
            ? requestedName.replace(/[\\/]/g, "_").slice(0, 120)
            : undefined,
          createdAt: record.createdAt,
        },
      });
    } catch (error) {
      if (existsSync(filePath)) unlinkSync(filePath);
      throw error;
    }
    return;
  }

  const transcriptGetMatch = pathname.match(
    /^\/api\/media\/([^/]+)\/transcript$/,
  );
  if (transcriptGetMatch && method === "GET") {
    const mediaId = decodeURIComponent(transcriptGetMatch[1]);
    const media = getMedia(db, mediaId);
    if (!media) throw new AppError(404, "文件不存在");
    if (!isMember(db, media.conversationId, userId)) {
      throw new AppError(403, "你不在这个会话里");
    }
    json(res, 200, { transcript: getTranscript(db, mediaId) });
    return;
  }

  const transcribeMatch = pathname.match(
    /^\/api\/media\/([^/]+)\/transcribe$/,
  );
  if (transcribeMatch && method === "POST") {
    const mediaId = decodeURIComponent(transcribeMatch[1]);
    const media = getMedia(db, mediaId);
    if (!media) throw new AppError(404, "文件不存在");
    if (!isMember(db, media.conversationId, userId)) {
      throw new AppError(403, "你不在这个会话里");
    }
    if (!media.mime.startsWith("audio/") && !media.mime.startsWith("video/")) {
      throw new AppError(400, "这条消息不是语音");
    }
    const force = url.searchParams.get("force") === "1";
    const requestedLang = (url.searchParams.get("lang") ?? "").trim();
    const autoLang =
      !requestedLang || requestedLang.toLowerCase() === "auto";
    if (!force) {
      const existing = getTranscript(db, mediaId);
      if (existing) {
        // 换了识别语言（例如之前用中文识别英文识别错了）就重新识别，
        // 否则直接复用缓存，避免同一条语音反复跑引擎。
        const sameLanguage =
          autoLang ||
          existing.lang.toLowerCase() === requestedLang.toLowerCase();
        if (sameLanguage) {
          json(res, 200, { transcript: existing, cached: true });
          return;
        }
      }
    }
    if (!asr.enabled) {
      throw new AsrError(
        501,
        "asr_unavailable",
        asr.status().reason ?? "当前环境不支持语音转文字",
      );
    }
    const audio = await readLimitedBody(
      req,
      ASR_DEFAULTS.maxBytes,
      "音频太大了，请缩短后再转文字",
    );
    parseWav(audio);
    const result = await asr.transcribe(userId, audio, {
      lang: url.searchParams.get("lang") ?? undefined,
    });
    const transcript = saveTranscript(db, {
      mediaId,
      text: result.text,
      lang: result.lang,
      engine: result.engine,
      durationMs: result.durationMs,
    });
    realtime.broadcastTranscript(media.conversationId, transcript);
    json(res, 200, {
      transcript,
      ...(result.confidence === undefined ? {} : { confidence: result.confidence }),
      ...(result.alternatives ? { alternatives: result.alternatives } : {}),
    });
    return;
  }

  if (pathname === "/api/asr/transcribe" && method === "POST") {
    if (!asr.enabled) {
      throw new AsrError(
        501,
        "asr_unavailable",
        asr.status().reason ?? "当前环境不支持语音转文字",
      );
    }
    const audio = await readLimitedBody(
      req,
      ASR_DEFAULTS.maxBytes,
      "音频太大了，请缩短后再转文字",
    );
    parseWav(audio);
    const result = await asr.transcribe(userId, audio, {
      lang: url.searchParams.get("lang") ?? undefined,
    });
    json(res, 200, result);
    return;
  }

  // 大文件浏览器原生下载：签发短时 HMAC 链接（公开路由在 Bearer 鉴权之前处理）。
  const mediaDownloadUrlMatch = pathname.match(
    /^\/api\/media\/([^/]+)\/download-url$/,
  );
  if (mediaDownloadUrlMatch && method === "POST") {
    const mediaId = decodeURIComponent(mediaDownloadUrlMatch[1]);
    const media = getMedia(db, mediaId);
    if (!media || !existsSync(media.path)) {
      throw new AppError(404, "文件不存在");
    }
    if (!isMember(db, media.conversationId, userId)) {
      throw new AppError(403, "你不在这个会话里");
    }
    const body = await readBody(req);
    const name = sanitizeUploadName(String(body.name ?? ""));
    // 把签发者写进签名：链接一旦离开这个账号、或账号随后被封禁，下载时能立刻掐掉。
    const token = signMediaDownloadToken(media.id, name || undefined, userId);
    json(res, 200, {
      url: `/api/media/${encodeURIComponent(media.id)}/signed?token=${encodeURIComponent(token)}`,
      expiresAt: Date.now() + SIGNED_DOWNLOAD_TTL_MS,
    });
    return;
  }

  const mediaGetMatch = pathname.match(/^\/api\/media\/([^/]+)$/);
  if (mediaGetMatch && (method === "GET" || method === "HEAD")) {
    const mediaId = decodeURIComponent(mediaGetMatch[1]);
    const media = getMedia(db, mediaId);
    if (!media) throw new AppError(404, "文件不存在");
    if (!isMember(db, media.conversationId, userId)) {
      throw new AppError(403, "你不在这个会话里");
    }
    if (!existsSync(media.path)) throw new AppError(404, "文件不存在");
    // 只有老路径（图片/语音消息）保持 inline；文件消息一律 attachment + nosniff，
    // 避免上传的 html/svg 等内容在鉴权接口里被浏览器当页面渲染。
    // Range/206/416/Accept-Ranges 由 streamFile 统一处理，大文件可断点续传。
    const inline = Boolean(MIME_EXT[media.mime]);
    const ext = path.extname(media.path).replace(/^\./, "");
    await streamFile(req, res, media.path, media.mime, {
      inline,
      name: inline ? undefined : `file${ext ? `.${ext}` : ""}`,
      // mediaId 对应的内容永不改变，可以让浏览器/客户端长期复用；
      // 私有缓存，仍要求带登录态才能拿到。
      cacheControl: "private, max-age=31536000, immutable",
    });
    return;
  }

  if (pathname === "/api/moments/media" && method === "POST") {
    if (!allowRate(`moment-media:${userId}`, 60, 5 * 60_000)) {
      throw new AppError(429, "上传太频繁了，请稍后再试");
    }
    const headerMime = normalizeMime(req.headers["content-type"]);
    const imageExt = headerMime.startsWith("image/") ? MIME_EXT[headerMime] : "";
    const videoExt = MOMENT_VIDEO_EXT[headerMime];
    const isVideo = Boolean(videoExt);
    if (!isVideo && !imageExt) {
      throw new AppError(400, "朋友圈支持 PNG/JPEG/WebP/GIF 图片或 MP4/MOV/WebM 视频");
    }
    const maxBytes = isVideo
      ? MOMENT_LIMITS.videoMaxBytes
      : MOMENT_LIMITS.imageMaxBytes;
    const buffer = await readLimitedBody(
      req,
      maxBytes,
      isVideo
        ? `视频不能超过 ${Math.round(MOMENT_LIMITS.videoMaxBytes / (1024 * 1024))}MB`
        : `单张图片不能超过 ${Math.round(MOMENT_LIMITS.imageMaxBytes / (1024 * 1024))}MB`,
    );
    if (!buffer.length) throw new AppError(400, "文件为空");
    if (isVideo ? !looksLikeVideo(headerMime, buffer) : !looksLikeMime(headerMime, buffer)) {
      throw new AppError(400, "文件内容与类型不一致");
    }
    const duration = Number(url.searchParams.get("duration"));
    if (isVideo && !safeVideoDuration(duration)) {
      throw new AppError(
        400,
        `视频时长需要在 ${MOMENT_LIMITS.videoMaxDuration} 秒以内`,
      );
    }
    // 图片/视频先过内容审核；未配置外部审核服务时会交给“先审后发”兜底。
    const scan = await moderateMedia({ buffer, mime: headerMime });
    if (!scan.ok) {
      logModerationBlock(
        db,
        userId,
        isVideo ? "moment_video" : "moment_image",
        scan.reason ?? "媒体未通过审核",
        `${headerMime} ${buffer.length}B`,
      );
      throw new AppError(422, scan.reason ?? "文件未通过内容审核");
    }
    // 朋友圈图片/视频同样计入账号存储配额（以前完全绕过）。
    if (
      sumAccountStorageBytes(db, userId) + buffer.length >
      MAX_ACCOUNT_MEDIA_BYTES
    ) {
      throw new AppError(
        400,
        `账号文件空间不足（上限 ${MAX_ACCOUNT_MEDIA_BYTES / 1024 / 1024 / 1024}GB），请先清理聊天记录或朋友圈`,
      );
    }
    // 朋友圈图片/视频也要先确认磁盘放得下；否则写盘时 ENOSPC 只会报 500。
    assertDiskSpaceForUpload(
      mediaDir,
      buffer.length +
        sumActiveUploadRemainingBytes(
          db,
          Date.now() - ACTIVE_UPLOAD_WINDOW_MS,
        ),
    );
    const width = Number(url.searchParams.get("width"));
    const height = Number(url.searchParams.get("height"));
    const momentDir = path.join(mediaDir, "moments");
    mkdirSync(momentDir, { recursive: true });
    const mediaId = `mimg_${randomUUID()}`;
    const ext = isVideo ? videoExt : imageExt;
    const filePath = path.join(momentDir, `${mediaId}.${ext}`);
    try {
      writeFileSync(filePath, buffer, { mode: MEDIA_FILE_MODE });
      const record = createMomentMedia(db, userId, {
        mime: headerMime,
        size: buffer.length,
        width:
          Number.isFinite(width) && width > 0 && width < 20000
            ? Math.round(width)
            : undefined,
        height:
          Number.isFinite(height) && height > 0 && height < 20000
            ? Math.round(height)
            : undefined,
        durationMs: isVideo ? Math.round(duration * 1000) : undefined,
        kind: isVideo ? "video" : "image",
        filePath,
        id: mediaId,
      });
      json(res, 200, {
        media: {
          id: record.id,
          kind: record.kind,
          mime: record.mime,
          size: record.size,
          width: record.width,
          height: record.height,
          duration: isVideo ? duration : undefined,
          url: `/api/moments/media/${encodeURIComponent(record.id)}/file`,
        },
      });
    } catch (error) {
      if (existsSync(filePath)) unlinkSync(filePath);
      throw error;
    }
    return;
  }

  const momentMediaFileMatch = pathname.match(
    /^\/api\/moments\/media\/([^/]+)\/file$/,
  );
  if (momentMediaFileMatch && (method === "GET" || method === "HEAD")) {
    const mediaId = decodeURIComponent(momentMediaFileMatch[1]);
    const media = getMomentMedia(db, mediaId);
    if (!media) throw new AppError(404, "媒体不存在");
    // 已发布的媒体跟随动态的可见范围；没发布的媒体只有上传者本人能看。
    const allowed = media.momentId
      ? canViewMoment(db, media.momentId, userId)
      : media.ownerId === userId;
    if (!allowed) throw new AppError(403, "无权查看这个媒体");
    if (!existsSync(media.path)) throw new AppError(404, "媒体不存在");
    const stat = statSync(media.path);
    res.writeHead(200, {
      "Content-Type": media.mime,
      "Content-Length": stat.size,
      "Cache-Control": "private, max-age=3600",
      "Content-Disposition": "inline",
      "X-Content-Type-Options": "nosniff",
      "Accept-Ranges": "none",
    });
    if (method === "HEAD") {
      res.end();
      return;
    }
    createReadStream(media.path).pipe(res);
    return;
  }

  const momentMediaDeleteMatch = pathname.match(/^\/api\/moments\/media\/([^/]+)$/);
  if (momentMediaDeleteMatch && method === "DELETE") {
    const media = deleteMomentMediaUpload(
      db,
      decodeURIComponent(momentMediaDeleteMatch[1]),
      userId,
    );
    try {
      if (existsSync(media.path)) unlinkSync(media.path);
    } catch {
      // Best-effort cleanup: a stale file must not block removing the upload.
    }
    json(res, 200, { ok: true });
    return;
  }

  if (pathname === "/api/moments/link-preview" && method === "POST") {
    if (!allowRate(`moment-link-preview:${userId}`, 20, 60_000)) {
      throw new AppError(429, "预览太频繁了，请稍后再试");
    }
    const body = await readBody(req);
    const rawUrl = String(body.url ?? "").trim();
    if (!isSafeHttpUrl(rawUrl)) {
      throw new AppError(400, "只支持公开的 http/https 链接");
    }
    try {
      const preview = await linkPreview.preview(rawUrl);
      json(res, 200, {
        preview: {
          url: preview.url,
          title: preview.title,
          description: preview.description,
          site: preview.site,
          thumbRemoteUrl: preview.thumbRemoteUrl,
        },
      });
    } catch (error) {
      throw new AppError(
        422,
        error instanceof Error ? error.message : "链接预览失败",
      );
    }
    return;
  }

  if (pathname === "/api/geo/reverse" && method === "GET") {
    // 「发朋友圈」每次打开最多自动请求一次；这里再兜一层限流，
    // 避免页面脚本拿着登录态刷第三方反查接口。
    if (!allowRate(`geo-reverse:${userId}`, 30, 60_000)) {
      throw new AppError(429, "定位太频繁了，稍等一下再试");
    }
    const latRaw = (url.searchParams.get("lat") ?? "").trim();
    const lngRaw = (url.searchParams.get("lng") ?? "").trim();
    const latitude = Number(latRaw);
    const longitude = Number(lngRaw);
    if (!latRaw || !lngRaw || !isValidCoordinate(latitude, longitude)) {
      throw new AppError(400, "坐标不正确");
    }
    try {
      const place = await geo.reverse(latitude, longitude);
      json(res, 200, { place });
    } catch {
      // 反查失败不影响发布：客户端会退回坐标文本，用户也可以手动填写。
      throw new AppError(422, "暂时无法识别这个位置，可手动填写");
    }
    return;
  }

  if (pathname === "/api/music/songs" && method === "GET") {
    const query = url.searchParams.get("q") ?? "";
    const limitRaw = Number(url.searchParams.get("limit") ?? MUSIC_LIMITS.maxResults);
    const songs = listMusicSongs(db, query, limitRaw);
    json(res, 200, {
      songs,
      query: query.trim().slice(0, MUSIC_LIMITS.maxQuery),
    });
    return;
  }

  if (pathname === "/api/moments" && method === "GET") {
    const beforeRaw = url.searchParams.get("before");
    const before = beforeRaw ? Number(beforeRaw) : undefined;
    const beforeId = url.searchParams.get("beforeId") ?? undefined;
    const limitRaw = Number(url.searchParams.get("limit") ?? 20);
    const scope = url.searchParams.get("scope") === "all" ? "all" : "friends";
    const page = listMoments(db, userId, {
      before: Number.isFinite(before) ? before : undefined,
      beforeId,
      limit: Number.isFinite(limitRaw) ? limitRaw : 20,
      scope,
    });
    json(res, 200, { ...page, scope });
    return;
  }

  if (pathname === "/api/moments" && method === "POST") {
    if (!allowRate(`moment-publish:${userId}`, 10, 60_000)) {
      throw new AppError(429, "发布太频繁了，稍等一下再发");
    }
    const body = await readBody(req);
    const content = String(body.content ?? "");
    const location = String(body.location ?? "");
    const mediaIds = Array.isArray(body.mediaIds)
      ? body.mediaIds.map((id: unknown) => String(id))
      : [];
    const visibility =
      body.visibility === "include" || body.visibility === "exclude"
        ? body.visibility
        : "all";
    const isPublic = Boolean(body.isPublic);
    const audienceIds = Array.isArray(body.audienceIds)
      ? body.audienceIds.map((id: unknown) => String(id))
      : [];
    const videoBody =
      body.video && typeof body.video === "object" ? body.video : null;
    const video = videoBody
      ? {
          mediaId: String(videoBody.mediaId ?? ""),
          posterId: videoBody.posterId ? String(videoBody.posterId) : undefined,
          duration: Number(videoBody.duration ?? 0),
        }
      : undefined;
    const musicSongId = String(body.musicSongId ?? "").trim();

    let link:
      | {
          url: string;
          title: string;
          description?: string;
          site: string;
          thumbMediaId?: string;
        }
      | undefined;
    let linkThumbPath: string | null = null;
    const linkUrlRaw = String(body.linkUrl ?? "").trim();
    if (linkUrlRaw) {
      if (linkUrlRaw.length > 2000) {
        throw new AppError(400, "链接太长了");
      }
      if (!isSafeHttpUrl(linkUrlRaw)) {
        throw new AppError(400, "链接必须是公开的 http/https 地址");
      }
      let preview: {
        url: string;
        title: string;
        description?: string;
        site: string;
        thumbRemoteUrl?: string;
      };
      try {
        preview = await linkPreview.preview(linkUrlRaw);
      } catch {
        // 抓取失败时退化成只有域名的卡片，不阻止用户发布。
        const host = new URL(linkUrlRaw).hostname;
        preview = { url: linkUrlRaw, title: host, site: host };
      }
      // 第三方页面的标题/摘要也算展示内容，命中敏感词时退回域名卡片。
      const host = new URL(preview.url).hostname;
      if (!moderateText(preview.title).ok) {
        preview.title = host;
        preview.description = undefined;
      } else if (preview.description && !moderateText(preview.description).ok) {
        preview.description = undefined;
      }
      let thumbMediaId: string | undefined;
      if (preview.thumbRemoteUrl) {
        const thumb = await linkPreview.fetchThumb(preview.thumbRemoteUrl);
        if (thumb) {
          const scan = await moderateMedia(thumb);
          if (scan.ok) {
            const momentDir = path.join(mediaDir, "moments");
            mkdirSync(momentDir, { recursive: true });
            const thumbId = `mimg_${randomUUID()}`;
            const ext = MIME_EXT[thumb.mime] ?? "jpg";
            const filePath = path.join(momentDir, `${thumbId}.${ext}`);
            try {
              writeFileSync(filePath, thumb.buffer, { mode: MEDIA_FILE_MODE });
              createMomentMedia(db, userId, {
                mime: thumb.mime,
                size: thumb.buffer.length,
                kind: "image",
                filePath,
                id: thumbId,
              });
              thumbMediaId = thumbId;
              linkThumbPath = filePath;
            } catch {
              if (existsSync(filePath)) unlinkSync(filePath);
            }
          }
        }
      }
      link = {
        url: preview.url,
        title: preview.title,
        description: preview.description,
        site: preview.site,
        thumbMediaId,
      };
    }

    let moment;
    try {
      moment = createMoment(db, userId, {
        content,
        location,
        mediaIds,
        video,
        link,
        visibility,
        audienceIds,
        isPublic,
        musicSongId: musicSongId || undefined,
      });
    } catch (error) {
      // 发布失败时把刚下载的链接缩略图清掉，避免留下孤儿文件。
      if (link?.thumbMediaId) {
        try {
          const media = getMomentMedia(db, link.thumbMediaId);
          deleteMomentMediaUpload(db, link.thumbMediaId, userId);
          if (media && existsSync(media.path)) unlinkSync(media.path);
        } catch {
          // Best-effort cleanup.
        }
      } else if (linkThumbPath && existsSync(linkThumbPath)) {
        try {
          unlinkSync(linkThumbPath);
        } catch {
          // Best-effort cleanup.
        }
      }
      throw error;
    }
    // 顺手清掉一直没发布的图片/视频（用户选了媒体又关掉发布框）。
    for (const orphan of pruneOrphanMomentMedia(
      db,
      Date.now() - MOMENT_LIMITS.orphanTtl,
    )) {
      try {
        if (existsSync(orphan.path)) unlinkSync(orphan.path);
      } catch {
        // Best-effort cleanup.
      }
    }
    // 发布朋友圈 +8（每天最多 2 条）；勾选公开到广场再 +4（每天最多 2 条）。
    // 发放走 grantCoinsSafe：金币出错不能让「朋友圈发布成功」变成失败。
    grantCoinsSafe(db, realtime, userId, "moment_post", {
      detail: "发布了一条朋友圈",
    });
    if (isPublic) {
      grantCoinsSafe(db, realtime, userId, "moment_public", {
        detail: "把朋友圈公开到了广场",
      });
    }
    if (moment.status === "published") {
      realtime.broadcastMoment(moment);
    } else {
      realtime.broadcastModerationUpdated();
    }
    json(res, 200, { moment });
    return;
  }

  if (pathname === "/api/moments/seen" && method === "POST") {
    const seenAt = markMomentsSeen(db, userId);
    json(res, 200, { seenAt, unseenCount: 0 });
    return;
  }

  if (pathname === "/api/moments/settings") {
    if (method === "GET") {
      json(res, 200, { settings: getMomentSettings(db, userId) });
      return;
    }
    if (method === "PATCH") {
      const body = await readBody(req);
      const settings = updateMomentSettings(db, userId, {
        visibility: body.visibility,
        feedScope:
          body.feedScope === undefined ? undefined : body.feedScope,
      });
      json(res, 200, { settings });
      return;
    }
  }

  if (pathname === "/api/moments/groups") {
    if (method === "GET") {
      json(res, 200, { groups: listMomentGroups(db, userId) });
      return;
    }
    if (method === "POST") {
      if (!allowRate(`moment-group:${userId}`, 30, 60_000)) {
        throw new AppError(429, "操作太频繁了，请稍后再试");
      }
      const body = await readBody(req);
      const memberIds = Array.isArray(body.memberIds)
        ? body.memberIds.map((id: unknown) => String(id))
        : [];
      const group = createMomentGroup(
        db,
        userId,
        String(body.name ?? ""),
        memberIds,
      );
      json(res, 200, { group });
      return;
    }
  }

  const momentGroupMatch = pathname.match(/^\/api\/moments\/groups\/([^/]+)$/);
  if (momentGroupMatch) {
    const groupId = decodeURIComponent(momentGroupMatch[1]);
    if (method === "PATCH") {
      const body = await readBody(req);
      const memberIds = Array.isArray(body.memberIds)
        ? body.memberIds.map((id: unknown) => String(id))
        : [];
      const group = updateMomentGroup(
        db,
        groupId,
        userId,
        String(body.name ?? ""),
        memberIds,
      );
      json(res, 200, { group });
      return;
    }
    if (method === "DELETE") {
      deleteMomentGroup(db, groupId, userId);
      json(res, 200, { ok: true });
      return;
    }
  }

  const requireAdmin = () => {
    if (!isAdminUser(db, userId)) {
      throw new AppError(403, "只有审核员可以访问审核中心");
    }
  };

  // 管理员看的「加入人数」统计：总数、今天/7 天/30 天新增、14 天趋势、最近加入。
  if (pathname === "/api/moderation/stats" && method === "GET") {
    requireAdmin();
    json(res, 200, {
      stats: getAdminUserStats(db, realtime.onlineUserIds()),
    });
    return;
  }

  // ---------- 管理员用户管理：查人、重置密码、改昵称/签名 ----------
  if (pathname === "/api/admin/users" && method === "GET") {
    requireAdmin();
    const query = url.searchParams.get("q") ?? url.searchParams.get("query") ?? "";
    const limit = Number(url.searchParams.get("limit") ?? 20);
    const offset = Number(url.searchParams.get("offset") ?? 0);
    json(res, 200, {
      users: searchAdminUsers(
        db,
        query,
        realtime.onlineUserIds(),
        Number.isFinite(limit) ? limit : 20,
        Number.isFinite(offset) ? offset : 0,
      ),
      total: countAdminUsers(db, query),
    });
    return;
  }

  // ---------- 审核中心 · 送币：给任意成员加泡泡币（系统发放，不扣自己余额） ----------
  // 契约见 COIN_GIFT_SPEC.md / shared/coins.ts：金额由审核员自己输入（1–999999），
  // 每笔写 coin_gifts 审计 + 收币人金币明细（reason=admin_gift），并实时推送余额。

  if (pathname === "/api/admin/coins/gifts" && method === "POST") {
    requireAdmin();
    if (!allowRate(`admin-gift:${userId}`, 60, 60_000)) {
      throw new AppError(429, "送币太频繁了，休息一下");
    }
    const body = await readBody(req);
    const toUserId =
      typeof body.toUserId === "string" ? body.toUserId.trim() : "";
    if (!toUserId) throw new AppError(400, "请选择要送币的成员");
    const amountError = validateCoinGiftAmount(body.amount);
    if (amountError) throw new AppError(400, amountError);
    const noteError = validateCoinGiftNote(body.note);
    if (noteError) throw new AppError(400, noteError);
    const amount = normalizeCoinGiftAmount(body.amount);
    const note = normalizeCoinGiftNote(body.note);
    const result = giftCoins(db, userId, toUserId, amount, note);
    // 收币人在线 / 同账号多端时立即看到余额变化和「审核员赠送 +N」提示。
    broadcastCoinsSafe(realtime, result.gift.toUserId, {
      type: "coins:updated",
      balance: result.balance,
      delta: amount,
      reason: COIN_ADMIN_GIFT_REASON,
      label: coinReasonLabel(COIN_ADMIN_GIFT_REASON),
    });
    console.log(
      `[admin] ${userId} 给 ${result.gift.toName}（${result.gift.toUserId}）送了 ${amount} 泡泡币${
        note ? `：${note}` : ""
      }`,
    );
    json(res, 201, result);
    return;
  }

  if (pathname === "/api/admin/coins/gifts" && method === "GET") {
    requireAdmin();
    const limitRaw = Number(
      url.searchParams.get("limit") ?? COIN_GIFT_PAGE_SIZE,
    );
    const beforeRaw = url.searchParams.get("before");
    const before =
      beforeRaw === null || beforeRaw.trim() === ""
        ? undefined
        : Number(beforeRaw);
    json(
      res,
      200,
      listAdminCoinGifts(db, {
        limit: Number.isFinite(limitRaw) ? limitRaw : COIN_GIFT_PAGE_SIZE,
        before:
          before !== undefined && Number.isFinite(before) ? before : undefined,
      }),
    );
    return;
  }

  // 送币面板选中成员后展示「当前余额」；只读，不会为了看余额提前发新手礼。
  const adminUserCoinsMatch = pathname.match(
    /^\/api\/admin\/users\/([^/]+)\/coins$/,
  );
  if (adminUserCoinsMatch && method === "GET") {
    requireAdmin();
    const targetId = decodeURIComponent(adminUserCoinsMatch[1]);
    const info = getAdminUserCoinBalance(db, targetId);
    if (!info) throw new AppError(404, "用户不存在");
    json(res, 200, info);
    return;
  }

  // ---------- 审核中心 · 亲密度：恢复 / 增加任意两个人的亲密度 ----------
  // 契约见 ADMIN_INTIMACY_SPEC.md / shared/gifts.ts：只有 is_admin 能调用；
  // 只改 gift_intimacy + 写 intimacy_adjustments 审计，不产生礼物 / 币 / 聊天消息，
  // 也不占礼物每日亲密度上限（GIFT_DAILY_CAP）。

  if (pathname === "/api/admin/intimacy/pair" && method === "GET") {
    requireAdmin();
    json(res, 200, {
      pair: getAdminIntimacyPair(
        db,
        url.searchParams.get("userA") ?? "",
        url.searchParams.get("userB") ?? "",
      ),
    });
    return;
  }

  if (pathname === "/api/admin/intimacy" && method === "POST") {
    requireAdmin();
    if (
      !allowRate(`admin-intimacy:${userId}`, ADMIN_INTIMACY_PER_MINUTE, 60_000)
    ) {
      throw new AppError(429, "调整亲密度太频繁了，休息一下");
    }
    const body = await readBody(req);
    const result = adjustAdminIntimacy(
      db,
      userId,
      body.userAId,
      body.userBId,
      body.mode,
      body.amount,
      body.note,
    );
    const delta = result.adjustment.afterTotal - result.adjustment.beforeTotal;
    // 两个人各收到一份「按自己视角套备注」的快照：正在聊天时徽章立即更新。
    // 不是好友（没有单聊 / 被拉黑）时不推：亲密度虽然保留，但界面上没有入口展示。
    for (const [viewerId, otherId] of [
      [result.pair.userA.id, result.pair.userB.id],
      [result.pair.userB.id, result.pair.userA.id],
    ] as const) {
      const view = giftFriendSnapshot(db, viewerId, otherId);
      if (!view) continue;
      realtime.broadcastToUsers([viewerId], {
        type: "intimacy:updated",
        friend: view,
        delta,
        giftFromUserId: userId,
        reason:
          result.adjustment.mode === "add" ? "admin_add" : "admin_restore",
      });
    }
    console.log(
      `[admin] ${result.adjustment.adminName} 把 ${result.pair.userA.name} 和 ${result.pair.userB.name} 的亲密度${
        result.adjustment.mode === "add"
          ? `增加 ${result.adjustment.amount}`
          : `恢复为 ${result.pair.total}`
      }（${result.adjustment.beforeTotal} → ${result.adjustment.afterTotal}）${
        result.adjustment.note ? `：${result.adjustment.note}` : ""
      }`,
    );
    json(res, 201, result);
    return;
  }

  if (pathname === "/api/admin/intimacy/adjustments" && method === "GET") {
    requireAdmin();
    const limitRaw = Number(
      url.searchParams.get("limit") ?? ADMIN_INTIMACY_PAGE_SIZE,
    );
    const beforeRaw = url.searchParams.get("before");
    const before =
      beforeRaw === null || beforeRaw.trim() === ""
        ? undefined
        : Number(beforeRaw);
    json(
      res,
      200,
      listAdminIntimacyAdjustments(db, {
        limit: Number.isFinite(limitRaw) ? limitRaw : ADMIN_INTIMACY_PAGE_SIZE,
        before:
          before !== undefined && Number.isFinite(before) ? before : undefined,
      }),
    );
    return;
  }

  // 「用户管理 → 发消息」：管理员直接和任意用户开一个单聊，不用先加好友。
  const adminChatMatch = pathname.match(/^\/api\/admin\/users\/([^/]+)\/chat$/);
  if (adminChatMatch && method === "POST") {
    requireAdmin();
    const targetId = decodeURIComponent(adminChatMatch[1]);
    const target = getAdminUserView(db, targetId, realtime.onlineUserIds());
    if (!target) throw new AppError(404, "用户不存在");
    if (target.id === userId) throw new AppError(400, "不能和自己发起会话");
    if (target.disabled) throw new AppError(400, "这个账号已被封禁");
    const conversationId = getOrCreateDirectConversation(db, userId, target.id);
    console.log(
      `[admin] ${userId} 打开与 ${target.id}（${maskPhone(target.phone)}）的会话`,
    );
    json(res, 200, { conversationId, user: target });
    return;
  }

  // 管理员群发官方私信：给所有未封禁用户各发一条与管理员的单聊消息，
  // 用户可直接回复，管理员在自己的会话列表里逐个处理问题。
  if (pathname === "/api/admin/broadcast" && method === "POST") {
    requireAdmin();
    if (!allowRate(`admin-broadcast:${userId}`, 3, 60_000)) {
      throw new AppError(429, "群发太频繁，一分钟内最多 3 次");
    }
    const body = await readBody(req);
    const result = adminBroadcastMessage(db, userId, String(body.content ?? ""));
    for (const message of result.messages) realtime.broadcastMessage(message);
    console.log(
      `[admin] ${userId} 群发官方消息：成功 ${result.sent}，跳过 ${result.skipped}`,
    );
    json(res, 200, { sent: result.sent, skipped: result.skipped });
    return;
  }

  // 管理员只读查看群聊：列表 + 每个群的消息（处理举报 / 纠纷时用）。
  if (pathname === "/api/admin/groups" && method === "GET") {
    requireAdmin();
    json(res, 200, { groups: listAdminGroups(db, userId) });
    return;
  }

  const adminGroupMessagesMatch = pathname.match(
    /^\/api\/admin\/groups\/([^/]+)\/messages$/,
  );
  if (adminGroupMessagesMatch && method === "GET") {
    requireAdmin();
    const groupId = decodeURIComponent(adminGroupMessagesMatch[1]);
    const beforeRaw = url.searchParams.get("before");
    const before =
      beforeRaw && Number.isFinite(Number(beforeRaw)) ? Number(beforeRaw) : null;
    const limitRaw = Number(url.searchParams.get("limit") ?? 40);
    let page;
    try {
      page = listAdminGroupMessages(
        db,
        groupId,
        userId,
        before,
        Number.isFinite(limitRaw) ? limitRaw : 40,
      );
    } catch (error) {
      if (error instanceof Error && error.message === "group-not-found") {
        throw new AppError(404, "群聊不存在");
      }
      throw error;
    }
    console.log(
      `[admin] ${userId} 查看了群 ${groupId} 的消息（seq<${before ?? "最新"}）`,
    );
    json(res, 200, page);
    return;
  }

  // 节日福利调参：每天多少币、开几天、任务条数与奖励；合计不能超过 66。
  if (pathname === "/api/admin/festivals" && method === "GET") {
    requireAdmin();
    json(res, 200, { festivals: listAdminFestivals(db) });
    return;
  }

  const adminFestivalMatch = pathname.match(/^\/api\/admin\/festivals\/([^/]+)$/);
  if (adminFestivalMatch && (method === "PUT" || method === "DELETE")) {
    requireAdmin();
    const festivalId = decodeURIComponent(adminFestivalMatch[1]);
    if (method === "DELETE") {
      setFestivalTuning(db, festivalId, null, userId);
      console.log(`[admin] ${userId} 把节日 ${festivalId} 恢复成默认参数`);
      json(res, 200, { ok: true, festivals: listAdminFestivals(db) });
      return;
    }
    const body = await readBody(req);
    const tuning: FestivalTuning = {
      reward: Number(body.reward),
      days: Number(body.days),
      taskGoal: Number(body.taskGoal),
      taskBonus: Number(body.taskBonus),
    };
    const problem = festivalTuningProblem(tuning);
    if (problem) throw new AppError(400, problem);
    setFestivalTuning(db, festivalId, tuning, userId);
    console.log(
      `[admin] ${userId} 调整了节日 ${festivalId}：每天 ${tuning.reward} 币 × ${tuning.days} 天，任务 ${tuning.taskGoal} 条 +${tuning.taskBonus}`,
    );
    json(res, 200, { ok: true, festivals: listAdminFestivals(db) });
    return;
  }

  // 管理员加入群聊：之后这个群会出现在自己的会话列表里，可以正常发言。
  const adminGroupJoinMatch = pathname.match(
    /^\/api\/admin\/groups\/([^/]+)\/join$/,
  );
  if (adminGroupJoinMatch && method === "POST") {
    requireAdmin();
    const groupId = decodeURIComponent(adminGroupJoinMatch[1]);
    const result = joinGroupAsAdmin(db, groupId, userId);
    if (result.message) {
      realtime.broadcastSystemMessage(result.message);
      realtime.broadcastConversationUpdated(result.remainingIds);
    }
    console.log(
      `[admin] ${userId} ${result.alreadyMember ? "本来就在群" : "加入了群"} ${groupId}`,
    );
    json(res, 200, {
      conversationId: groupId,
      alreadyMember: result.alreadyMember,
    });
    return;
  }

  const adminResetMatch = pathname.match(
    /^\/api\/admin\/users\/([^/]+)\/reset-password$/,
  );
  if (adminResetMatch && method === "POST") {
    requireAdmin();
    const targetId = decodeURIComponent(adminResetMatch[1]);
    const target = getAdminUserView(db, targetId, realtime.onlineUserIds());
    if (!target) throw new AppError(404, "用户不存在");
    if (target.isAdmin) {
      throw new AppError(403, "管理员账号请用服务器脚本重置密码");
    }
    const body = await readBody(req).catch(() => ({}));
    const requested =
      typeof body.password === "string" ? body.password.trim() : "";
    const password = requested || temporaryPassword();
    const problem = passwordProblem(password);
    if (problem) throw new AppError(400, problem);
    const hash = await hashPasswordAsync(password);
    setUserPassword(db, targetId, hash);
    revokeRecoveryCodes(db, targetId);
    // 旧 token 全部失效，并立刻踢掉在线连接。
    bumpUserSessionEpoch(db, targetId);
    realtime.disconnectUser(targetId);
    console.log(
      `[admin] ${userId} 重置了 ${targetId}（${maskPhone(target.phone)}）的密码${requested ? "（指定密码）" : "（随机临时密码）"}`,
    );
    json(res, 200, {
      user: getAdminUserView(db, targetId, realtime.onlineUserIds()),
      password,
      temporary: !requested,
    });
    return;
  }

  // 管理员生成一次性恢复码：给老账号 / 忘记密保答案的用户走公网自助重置。
  // 只显示这一次，明文不落库；签发时该账号未使用的旧码自动作废。
  const adminRecoveryCodeMatch = pathname.match(
    /^\/api\/admin\/users\/([^/]+)\/recovery-code$/,
  );
  if (adminRecoveryCodeMatch && method === "POST") {
    requireAdmin();
    const targetId = decodeURIComponent(adminRecoveryCodeMatch[1]);
    const target = getAdminUserView(db, targetId, realtime.onlineUserIds());
    if (!target) throw new AppError(404, "用户不存在");
    if (target.isAdmin) {
      throw new AppError(403, "管理员账号请用服务器脚本重置密码");
    }
    const issued = await issueRecoveryCode(db, targetId, { createdBy: userId });
    console.log(
      `[admin] ${userId} 给 ${targetId}（${maskPhone(target.phone)}）生成了恢复码（24 小时）`,
    );
    json(res, 200, {
      user: getAdminUserView(db, targetId, realtime.onlineUserIds()),
      code: issued.code,
      expiresAt: issued.expiresAt,
    });
    return;
  }

  const adminProfileMatch = pathname.match(
    /^\/api\/admin\/users\/([^/]+)\/profile$/,
  );
  if (adminProfileMatch && method === "PATCH") {
    requireAdmin();
    const targetId = decodeURIComponent(adminProfileMatch[1]);
    const target = getAdminUserView(db, targetId, realtime.onlineUserIds());
    if (!target) throw new AppError(404, "用户不存在");
    if (target.isAdmin) {
      throw new AppError(403, "管理员资料请用「设置」自己修改");
    }
    const body = await readBody(req);
    const user = updateUserProfile(
      db,
      targetId,
      String(body.name ?? ""),
      String(body.bio ?? ""),
    );
    realtime.broadcastUserUpdated(targetId);
    console.log(
      `[admin] ${userId} 修改了 ${targetId}（${maskPhone(target.phone)}）的资料：${user.name}`,
    );
    json(res, 200, {
      user: getAdminUserView(db, targetId, realtime.onlineUserIds()),
    });
    return;
  }

  const adminStatusMatch = pathname.match(
    /^\/api\/admin\/users\/([^/]+)\/status$/,
  );
  if (adminStatusMatch && method === "POST") {
    requireAdmin();
    const targetId = decodeURIComponent(adminStatusMatch[1]);
    const target = getAdminUserView(db, targetId, realtime.onlineUserIds());
    if (!target) throw new AppError(404, "用户不存在");
    if (target.isAdmin) throw new AppError(403, "不能封禁管理员账号");
    const body = await readBody(req);
    if (typeof body.disabled !== "boolean") {
      throw new AppError(400, "缺少禁用状态");
    }
    const reason = String(body.reason ?? "").trim().slice(0, 80);
    // 封禁时长按分钟传：不传 / 0 = 永久；最多 366 天，防止误操作封成了永久。
    const minutes = Number(body.minutes);
    const disabledUntil =
      body.disabled && Number.isFinite(minutes) && minutes > 0
        ? Date.now() + Math.min(Math.floor(minutes), 366 * 24 * 60) * 60_000
        : null;
    setUserDisabled(db, targetId, body.disabled, reason, disabledUntil);
    // 封禁/解封都换一代会话：旧 token 立即失效，封禁时再踢掉在线连接。
    bumpUserSessionEpoch(db, targetId);
    if (body.disabled) realtime.disconnectUser(targetId);
    const durationLabel = body.disabled
      ? disabledUntil
        ? `至 ${new Date(disabledUntil).toLocaleString("zh-CN", { hour12: false })}`
        : "（永久）"
      : "";
    console.log(
      `[admin] ${userId} ${body.disabled ? "封禁" : "解封"}了 ${targetId}（${maskPhone(target.phone)}）${durationLabel}${reason ? `：${reason}` : ""}`,
    );
    json(res, 200, {
      user: getAdminUserView(db, targetId, realtime.onlineUserIds()),
    });
    return;
  }

  // 账号身份：自动识别 / 真人 / 测试员。只影响统计口径，不改账号权限。
  const adminTesterMatch = pathname.match(
    /^\/api\/admin\/users\/([^/]+)\/tester$/,
  );
  if (adminTesterMatch && method === "POST") {
    requireAdmin();
    const targetId = decodeURIComponent(adminTesterMatch[1]);
    const target = getAdminUserView(db, targetId, realtime.onlineUserIds());
    if (!target) throw new AppError(404, "用户不存在");
    if (target.isAdmin) throw new AppError(403, "管理员账号不需要标测试员");
    const body = await readBody(req);
    const raw = body.tester;
    if (raw !== null && raw !== undefined && typeof raw !== "boolean") {
      throw new AppError(400, "身份标记必须是 true / false / null");
    }
    // null = 恢复自动识别；true = 测试员；false = 真人。
    const override = raw === null || raw === undefined ? null : raw;
    setUserTesterOverride(db, targetId, override);
    console.log(
      `[admin] ${userId} 把 ${targetId}（${maskPhone(target.phone)}）的账号身份设为 ${
        override === null ? "自动识别" : override ? "测试员" : "真人"
      }`,
    );
    json(res, 200, {
      user: getAdminUserView(db, targetId, realtime.onlineUserIds()),
    });
    return;
  }

  // 禁言：只拦发消息，能登录、能看历史、能收消息；到期自动解除。
  const adminMuteMatch = pathname.match(/^\/api\/admin\/users\/([^/]+)\/mute$/);
  if (adminMuteMatch && method === "POST") {
    requireAdmin();
    const targetId = decodeURIComponent(adminMuteMatch[1]);
    const target = getAdminUserView(db, targetId, realtime.onlineUserIds());
    if (!target) throw new AppError(404, "用户不存在");
    if (target.isAdmin) throw new AppError(403, "不能禁言管理员账号");
    const body = await readBody(req);
    if (typeof body.muted !== "boolean") {
      throw new AppError(400, "缺少禁言状态");
    }
    if (!body.muted) {
      clearUserMute(db, targetId);
      console.log(`[admin] ${userId} 解除了 ${targetId}（${maskPhone(target.phone)}）的禁言`);
      json(res, 200, {
        user: getAdminUserView(db, targetId, realtime.onlineUserIds()),
      });
      return;
    }
    const minutes = Number(body.minutes);
    // 不传分钟数 = 永久；传了按分钟算，最多 30 天。
    const mutedUntil =
      Number.isFinite(minutes) && minutes > 0
        ? Date.now() + Math.min(Math.floor(minutes), 43_200) * 60_000
        : null;
    const reason = String(body.reason ?? "").trim().slice(0, 80);
    setUserMuted(db, targetId, mutedUntil, reason);
    console.log(
      `[admin] ${userId} 禁言了 ${targetId}（${maskPhone(target.phone)}）${mutedUntil ? `至 ${new Date(mutedUntil).toLocaleString("zh-CN", { hour12: false })}` : "（永久）"}${reason ? `：${reason}` : ""}`,
    );
    json(res, 200, {
      user: getAdminUserView(db, targetId, realtime.onlineUserIds()),
    });
    return;
  }

  const adminUnbindMatch = pathname.match(
    /^\/api\/admin\/users\/([^/]+)\/unbind-couple$/,
  );
  if (adminUnbindMatch && method === "POST") {
    requireAdmin();
    const targetId = decodeURIComponent(adminUnbindMatch[1]);
    const target = getAdminUserView(db, targetId, realtime.onlineUserIds());
    if (!target) throw new AppError(404, "用户不存在");
    if (target.isAdmin) throw new AppError(403, "不能操作管理员账号");
    // 路径名保留 unbind-couple 兼容旧管理界面，但行为已升级成「解除全部关系」。
    const results = unbindAllRelationships(db, targetId);
    if (results.length === 0) {
      throw new AppError(400, "这个用户没有绑定关系");
    }
    const archiveUserIds = new Set<string>([targetId]);
    for (const result of results) {
      realtime.broadcastCouple([targetId, result.partnerId], {
        active: false,
        mode: result.mode,
      });
      realtime.broadcastSystemMessage(result.message);
      archiveUserIds.add(result.partnerId);
    }
    // 管理员强制解除同样会产生关系档案（reason=admin 按 other 展示）。
    realtime.broadcastRelationshipArchivesUpdated([...archiveUserIds]);
    console.log(
      `[admin] ${userId} 解除了 ${targetId}（${maskPhone(target.phone)}）的 ${results.length} 段关系`,
    );
    json(res, 200, {
      user: getAdminUserView(db, targetId, realtime.onlineUserIds()),
    });
    return;
  }

  const adminMoodMatch = pathname.match(
    /^\/api\/admin\/users\/([^/]+)\/clear-mood$/,
  );
  if (adminMoodMatch && method === "POST") {
    requireAdmin();
    const targetId = decodeURIComponent(adminMoodMatch[1]);
    const target = getAdminUserView(db, targetId, realtime.onlineUserIds());
    if (!target) throw new AppError(404, "用户不存在");
    if (target.isAdmin) throw new AppError(403, "不能操作管理员账号");
    clearUserMood(db, targetId);
    realtime.broadcastMoodUpdated(targetId);
    console.log(
      `[admin] ${userId} 清除了 ${targetId}（${maskPhone(target.phone)}）的心情`,
    );
    json(res, 200, {
      user: getAdminUserView(db, targetId, realtime.onlineUserIds()),
    });
    return;
  }

  if (pathname === "/api/moderation/queue" && method === "GET") {
    requireAdmin();
    json(res, 200, { queue: listModerationQueue(db) });
    return;
  }

  const moderationMomentMatch = pathname.match(
    /^\/api\/moderation\/moments\/([^/]+)\/(approve|reject)$/,
  );
  if (moderationMomentMatch && method === "POST") {
    requireAdmin();
    if (!allowRate(`moderation-action:${userId}`, 120, 60_000)) {
      throw new AppError(429, "操作太频繁了，请稍后再试");
    }
    const momentId = decodeURIComponent(moderationMomentMatch[1]);
    if (moderationMomentMatch[2] === "approve") {
      const moment = approveMoment(db, momentId, userId);
      realtime.broadcastMomentApproved(moment);
      json(res, 200, { moment });
      return;
    }
    const body = await readBody(req);
    const moment = rejectMoment(
      db,
      momentId,
      userId,
      String(body.reason ?? ""),
    );
    realtime.broadcastMomentModerated(moment, moment.reviewReason);
    realtime.broadcastModerationUpdated();
    json(res, 200, { moment });
    return;
  }

  const moderationReportMatch = pathname.match(
    /^\/api\/moderation\/reports\/([^/]+)\/resolve$/,
  );
  if (moderationReportMatch && method === "POST") {
    requireAdmin();
    const body = await readBody(req);
    const action = body.action === "remove" ? "remove" : "ignore";
    const result = resolveReport(
      db,
      decodeURIComponent(moderationReportMatch[1]),
      action,
      userId,
    );
    for (const item of result.media) {
      try {
        if (existsSync(item.path)) unlinkSync(item.path);
      } catch {
        // Best-effort cleanup.
      }
    }
    if (result.removedMomentId) {
      realtime.broadcastMomentDeleted(result.removedMomentId, result.viewerIds);
      if (result.removedMoment) {
        realtime.broadcastMomentModerated(
          result.removedMoment,
          "内容因举报被下架",
        );
      }
    }
    if (result.moment) {
      const adminUser = getUserById(db, userId);
      if (adminUser) {
        realtime.broadcastMomentUpdated(
          result.moment.id,
          "comment_deleted",
          adminUser,
        );
      }
    }
    realtime.broadcastModerationUpdated();
    json(res, 200, { report: result.report });
    return;
  }

  if (pathname === "/api/moderation/settings" && method === "PATCH") {
    requireAdmin();
    const body = await readBody(req);
    if (typeof body.reviewRequired !== "boolean") {
      throw new AppError(400, "请传入 reviewRequired");
    }
    const reviewRequired = setMomentReviewRequired(db, body.reviewRequired);
    realtime.broadcastModerationUpdated();
    json(res, 200, { reviewRequired });
    return;
  }

  // 点好友头像 → 「TA 的朋友圈」：按查看者和作者的关系返回可见动态。
  const userMomentsMatch = pathname.match(/^\/api\/users\/([^/]+)\/moments$/);
  if (userMomentsMatch && method === "GET") {
    const beforeRaw = url.searchParams.get("before");
    const before = beforeRaw ? Number(beforeRaw) : undefined;
    const beforeId = url.searchParams.get("beforeId") ?? undefined;
    const limitRaw = Number(url.searchParams.get("limit") ?? 20);
    const page = listUserMoments(db, userId, decodeURIComponent(userMomentsMatch[1]), {
      before: Number.isFinite(before) ? before : undefined,
      beforeId,
      limit: Number.isFinite(limitRaw) ? limitRaw : 20,
    });
    if (!page) throw new AppError(404, "用户不存在");
    json(res, 200, page);
    return;
  }

  const momentMatch = pathname.match(/^\/api\/moments\/([^/]+)$/);
  if (momentMatch && method === "GET") {
    const moment = getMomentForUser(
      db,
      decodeURIComponent(momentMatch[1]),
      userId,
    );
    if (!moment) throw new AppError(404, "动态不存在或已删除");
    json(res, 200, { moment });
    return;
  }

  if (momentMatch && method === "DELETE") {
    const momentId = decodeURIComponent(momentMatch[1]);
    // 删除前先算好这条动态推送过给谁，删除后就查不到受众了。
    const viewers = listMomentViewerIds(db, momentId);
    const { moment, media } = deleteMoment(db, momentId, userId);
    for (const item of media) {
      try {
        if (existsSync(item.path)) unlinkSync(item.path);
      } catch {
        // Best-effort cleanup.
      }
    }
    realtime.broadcastMomentDeleted(moment.id, viewers);
    json(res, 200, { ok: true });
    return;
  }

  const momentLikeMatch = pathname.match(/^\/api\/moments\/([^/]+)\/like$/);
  if (momentLikeMatch && method === "POST") {
    if (!allowRate(`moment-like:${userId}`, 60, 60_000)) {
      throw new AppError(429, "操作太频繁了，请稍后再试");
    }
    const result = toggleMomentLike(
      db,
      decodeURIComponent(momentLikeMatch[1]),
      userId,
    );
    const actor = getUserById(db, userId);
    if (actor) {
      realtime.broadcastMomentUpdated(
        result.moment.id,
        result.liked ? "like" : "unlike",
        actor,
      );
    }
    json(res, 200, { moment: result.moment, liked: result.liked });
    return;
  }

  const momentCommentsMatch = pathname.match(
    /^\/api\/moments\/([^/]+)\/comments$/,
  );
  if (momentCommentsMatch && method === "POST") {
    if (!allowRate(`moment-comment:${userId}`, 30, 60_000)) {
      throw new AppError(429, "评论太频繁了，请稍后再试");
    }
    const body = await readBody(req);
    const result = addMomentComment(
      db,
      decodeURIComponent(momentCommentsMatch[1]),
      userId,
      String(body.content ?? ""),
      // 可选：回复某条评论；不传 / 空串按普通评论处理。
      body.replyToCommentId == null
        ? undefined
        : String(body.replyToCommentId),
    );
    const actor = getUserById(db, userId);
    if (actor) {
      realtime.broadcastMomentUpdated(
        result.moment.id,
        "comment",
        actor,
        result.comment,
      );
    }
    json(res, 200, { moment: result.moment, comment: result.comment });
    return;
  }

  const momentCommentDeleteMatch = pathname.match(
    /^\/api\/moments\/([^/]+)\/comments\/([^/]+)$/,
  );
  if (momentCommentDeleteMatch && method === "DELETE") {
    const result = deleteMomentComment(
      db,
      decodeURIComponent(momentCommentDeleteMatch[1]),
      decodeURIComponent(momentCommentDeleteMatch[2]),
      userId,
    );
    const actor = getUserById(db, userId);
    if (actor) {
      realtime.broadcastMomentUpdated(
        result.moment.id,
        "comment_deleted",
        actor,
        result.comment,
      );
    }
    json(res, 200, { moment: result.moment });
    return;
  }

  if (pathname === "/api/sticker-packs" && method === "GET") {
    json(res, 200, {
      packs: listStickerPacks(db, userId).map(stickerPackJson),
    });
    return;
  }

  if (pathname === "/api/sticker-packs" && method === "POST") {
    if (countStickerPacks(db, userId) >= STICKER_LIMITS.maxPacks) {
      throw new AppError(
        400,
        `最多创建 ${STICKER_LIMITS.maxPacks} 个表情包，先删掉不用的再新建`,
      );
    }
    const body = await readBody(req);
    const name = normalizeStickerPackName(body.name);
    const pack = createStickerPack(db, userId, name);
    json(res, 200, { pack: stickerPackJson(pack) });
    return;
  }

  if (pathname === "/api/sticker-packs/order" && method === "PUT") {
    const body = await readBody(req);
    if (!Array.isArray(body.ids)) {
      throw new AppError(400, "表情包顺序不正确");
    }
    const packs = reorderStickerPacks(
      db,
      userId,
      body.ids.map((id: unknown) => String(id)),
    );
    json(res, 200, { packs: packs.map(stickerPackJson) });
    return;
  }

  const stickerPackMatch = pathname.match(
    /^\/api\/sticker-packs\/([^/]+)$/,
  );
  if (stickerPackMatch && method === "PATCH") {
    const packId = decodeURIComponent(stickerPackMatch[1]);
    const body = await readBody(req);
    const patch: {
      name?: string;
      coverStickerId?: string | null;
    } = {};
    if (body.name !== undefined) {
      patch.name = normalizeStickerPackName(body.name);
    }
    if (body.coverStickerId !== undefined) {
      if (
        body.coverStickerId !== null &&
        typeof body.coverStickerId !== "string"
      ) {
        throw new AppError(400, "封面参数不正确");
      }
      patch.coverStickerId = body.coverStickerId;
    }
    if (Object.keys(patch).length === 0) {
      throw new AppError(400, "没有要修改的内容");
    }
    const pack = updateStickerPack(db, packId, userId, patch);
    json(res, 200, { pack: stickerPackJson(pack) });
    return;
  }

  if (stickerPackMatch && method === "DELETE") {
    const packId = decodeURIComponent(stickerPackMatch[1]);
    const { stickers } = deleteStickerPack(db, packId, userId);
    for (const sticker of stickers) {
      try {
        if (existsSync(sticker.path)) unlinkSync(sticker.path);
      } catch {
        // Best-effort cleanup: a stale file must not block the delete.
      }
    }
    json(res, 200, {
      ok: true,
      removedCount: stickers.length,
      removedStickerIds: stickers.map((sticker) => sticker.id),
    });
    return;
  }

  if (pathname === "/api/sticker-settings" && method === "GET") {
    json(res, 200, { settings: getStickerSettings(db, userId) });
    return;
  }

  if (pathname === "/api/sticker-settings" && method === "PATCH") {
    const body = await readBody(req);
    const patch: {
      showRecent?: boolean;
      autoCloseAfterSend?: boolean;
      packsFirst?: boolean;
    } = {};
    for (const key of [
      "showRecent",
      "autoCloseAfterSend",
      "packsFirst",
    ] as const) {
      if (body[key] === undefined) continue;
      if (typeof body[key] !== "boolean") {
        throw new AppError(400, "表情设置参数不正确");
      }
      patch[key] = body[key];
    }
    if (Object.keys(patch).length === 0) {
      throw new AppError(400, "没有要修改的设置");
    }
    json(res, 200, {
      settings: updateStickerSettings(db, userId, patch),
    });
    return;
  }

  if (pathname === "/api/stickers" && method === "GET") {
    json(res, 200, { stickers: listStickers(db, userId).map(stickerJson) });
    return;
  }

  if (pathname === "/api/stickers" && method === "POST") {
    // Read (and drain) the body first so every validation failure still gets a
    // proper JSON response instead of a torn-down socket.
    const buffer = await readLimitedBody(
      req,
      STICKER_LIMITS.uploadMaxBytes,
      `表情图片不能超过 ${Math.round(STICKER_LIMITS.uploadMaxBytes / (1024 * 1024))}MB`,
    );
    if (!buffer.length) throw new AppError(400, "文件为空");
    const headerMime = normalizeMime(req.headers["content-type"]);
    const ext = STICKER_MIME_EXT[headerMime];
    if (!ext) {
      throw new AppError(400, "表情只支持 PNG、WebP 或 JPEG 图片");
    }
    if (!looksLikeMime(headerMime, buffer)) {
      throw new AppError(400, "文件内容与类型不一致");
    }
    if (countStickers(db, userId) >= STICKER_LIMITS.maxCustom) {
      throw new AppError(400, `自定义表情最多 ${STICKER_LIMITS.maxCustom} 个`);
    }
    const rawPackId = url.searchParams.get("packId");
    const packId = rawPackId ? rawPackId.trim() : null;
    if (packId) {
      const pack = getStickerPack(db, packId, userId);
      if (!pack) throw new AppError(404, "表情包不存在");
      if (
        countPackStickers(db, userId, packId) >=
        STICKER_LIMITS.maxPackStickers
      ) {
        throw new AppError(
          400,
          `每个表情包最多 ${STICKER_LIMITS.maxPackStickers} 个表情`,
        );
      }
    }
    const rawName = url.searchParams.get("name") ?? "";
    // Count code points, not UTF-16 units, so an emoji never gets cut in half.
    const name =
      [...rawName.trim()].slice(0, STICKER_LIMITS.nameMax).join("") ||
      "我的表情";
    const stickerDir = path.join(mediaDir, "stickers");
    mkdirSync(stickerDir, { recursive: true });
    const stickerId = `stk_${randomUUID()}`;
    const filePath = path.join(stickerDir, `${stickerId}.${ext}`);
    try {
      writeFileSync(filePath, buffer, { mode: MEDIA_FILE_MODE });
      const record = createSticker(
        db,
        userId,
        name,
        headerMime,
        buffer.length,
        filePath,
        stickerId,
        packId,
      );
      json(res, 200, { sticker: stickerJson(record) });
    } catch (error) {
      if (existsSync(filePath)) unlinkSync(filePath);
      throw error;
    }
    return;
  }

  // 本地热梗图库索引（客户端「本地图库快路径」用）：客户端把 entries 存在 IndexedDB /
  // localStorage，重启时带 ?since=<fingerprint> 再问一次，索引没变就只回 changed:false，
  // 这样图库变化能自动同步，没变化时也不必重新下发一百多条索引。
  if (pathname === "/api/sticker-library" && method === "GET") {
    const index = stickerSearch.getLibraryIndex?.() ?? null;
    const since = url.searchParams.get("since") ?? "";
    if (!index) {
      json(res, 200, { fingerprint: "", changed: true, entries: [] });
      return;
    }
    if (since === index.fingerprint) {
      json(res, 200, { fingerprint: index.fingerprint, changed: false });
      return;
    }
    json(res, 200, {
      fingerprint: index.fingerprint,
      changed: true,
      entries: index.entries,
    });
    return;
  }

  if (pathname === "/api/sticker-search" && method === "GET") {
    const query = normalizeStickerQuery(url.searchParams.get("q") ?? "");
    if (!query) throw new AppError(400, "请输入要搜索的表情关键词");
    if (isBlockedStickerQuery(query)) {
      throw new AppError(400, "这个关键词不能搜索，请换一个");
    }
    if (!allowRate(`sticker-search:${userId}`, 20, 60_000)) {
      throw new AppError(429, "搜索太频繁了，请稍后再试");
    }
    let results;
    try {
      results = await stickerSearch.search(query);
    } catch (error) {
      console.error("sticker search failed", error);
      throw new AppError(503, "网络表情搜索暂时不可用，请稍后再试");
    }
    // 结果里混着当前用户的图库/在线结果，不能进 CDN；但浏览器 60 秒内重开面板、
    // 重试同一个词时可以直接用本地缓存，不必再穿一次 1.5–6 秒的隧道。
    json(
      res,
      200,
      {
        query,
        results: results.map((hit) => ({
          id: hit.id,
          title: hit.title,
          thumbUrl: hit.thumbUrl,
          source: hit.source,
          ...(hit.width ? { width: hit.width } : {}),
          ...(hit.height ? { height: hit.height } : {}),
        })),
      },
      { "Cache-Control": "private, max-age=60" },
    );
    return;
  }

  if (pathname === "/api/sticker-search/import" && method === "POST") {
    if (!allowRate(`sticker-import:${userId}`, 20, 5 * 60_000)) {
      throw new AppError(429, "收藏太频繁了，请稍后再试");
    }
    const body = await readBody(req);
    const searchId = String(body.id ?? "").trim();
    if (!/^[a-z]{2}_[a-f0-9]{8,32}$/i.test(searchId)) {
      throw new AppError(400, "网络表情参数不正确");
    }
    if (countStickers(db, userId) >= STICKER_LIMITS.maxCustom) {
      throw new AppError(
        400,
        `我的表情最多 ${STICKER_LIMITS.maxCustom} 个，先删掉一些再收藏网络表情`,
      );
    }
    let image = null;
    try {
      image = await stickerSearch.getSticker(searchId);
    } catch (error) {
      console.error("sticker import failed", error);
    }
    if (!image) {
      throw new AppError(404, "这个网络表情已失效，请重新搜索");
    }
    const ext = IMPORT_STICKER_EXT[image.mime];
    if (!ext) throw new AppError(400, "这个网络表情格式不支持");
    const stickerDir = path.join(mediaDir, "stickers");
    mkdirSync(stickerDir, { recursive: true });
    const stickerId = `stk_${randomUUID()}`;
    const filePath = path.join(stickerDir, `${stickerId}.${ext}`);
    const name =
      [...(image.title.trim() || "网络表情")]
        .slice(0, STICKER_LIMITS.nameMax)
        .join("") || "网络表情";
    try {
      writeFileSync(filePath, image.buffer, { mode: MEDIA_FILE_MODE });
      const record = createSticker(
        db,
        userId,
        name,
        image.mime,
        image.buffer.length,
        filePath,
        stickerId,
      );
      json(res, 200, { sticker: stickerJson(record) });
    } catch (error) {
      if (existsSync(filePath)) unlinkSync(filePath);
      throw error;
    }
    return;
  }

  const stickerFileMatch = pathname.match(/^\/api\/stickers\/([^/]+)\/file$/);
  if (stickerFileMatch && (method === "GET" || method === "HEAD")) {
    const stickerId = decodeURIComponent(stickerFileMatch[1]);
    const sticker = getSticker(db, stickerId);
    if (!sticker) throw new AppError(404, "表情不存在");
    if (!canViewSticker(db, stickerId, userId)) {
      throw new AppError(403, "无权查看这个表情");
    }
    if (!existsSync(sticker.path)) throw new AppError(404, "表情不存在");
    const stat = statSync(sticker.path);
    res.writeHead(200, {
      "Content-Type": sticker.mime,
      "Content-Length": stat.size,
      "Cache-Control": "private, max-age=3600",
      "Content-Disposition": "inline",
    });
    if (method === "HEAD") {
      res.end();
      return;
    }
    createReadStream(sticker.path).pipe(res);
    return;
  }

  const stickerEditMatch = pathname.match(/^\/api\/stickers\/([^/]+)$/);
  if (stickerEditMatch && method === "PATCH") {
    const stickerId = decodeURIComponent(stickerEditMatch[1]);
    const body = await readBody(req);
    const patch: { name?: string; packId?: string | null } = {};
    if (body.name !== undefined) {
      const name = [...String(body.name ?? "").trim()]
        .slice(0, STICKER_LIMITS.nameMax)
        .join("");
      if (!name) throw new AppError(400, "表情名称不能为空");
      patch.name = name;
    }
    if (body.packId !== undefined) {
      if (body.packId !== null && typeof body.packId !== "string") {
        throw new AppError(400, "表情包参数不正确");
      }
      patch.packId = body.packId;
    }
    if (Object.keys(patch).length === 0) {
      throw new AppError(400, "没有要修改的内容");
    }
    const sticker = updateSticker(db, stickerId, userId, patch);
    json(res, 200, { sticker: stickerJson(sticker) });
    return;
  }

  const stickerDeleteMatch = pathname.match(/^\/api\/stickers\/([^/]+)$/);
  if (stickerDeleteMatch && method === "DELETE") {
    const sticker = deleteStickerRow(
      db,
      decodeURIComponent(stickerDeleteMatch[1]),
      userId,
    );
    try {
      if (existsSync(sticker.path)) unlinkSync(sticker.path);
    } catch {
      // Best-effort cleanup: a stale file must not block the delete.
    }
    json(res, 200, { ok: true });
    return;
  }

  if (pathname === "/api/groups" && method === "POST") {
    const body = await readBody(req);
    const memberIds = Array.isArray(body.memberIds)
      ? body.memberIds.map((id: unknown) => String(id))
      : [];
    const conversation = createGroup(
      db,
      userId,
      String(body.name ?? ""),
      memberIds,
    );
    if (conversation.lastMessage?.type === "system") {
      realtime.broadcastSystemMessage(conversation.lastMessage);
    }
    realtime.broadcastConversationUpdated(
      conversation.members?.map((member) => member.id) ?? [],
    );
    json(res, 200, { conversation });
    return;
  }

  if (pathname === "/api/groups/join" && method === "POST") {
    if (
      ipRateLimited(req, allowRate, "group-join", 60, 10 * 60_000) ||
      !allowRate(`group-join:${userId}`, 10, 60_000)
    ) {
      throw new AppError(429, "尝试加入太频繁了，请稍后再试");
    }
    const body = await readBody(req);
    const result = joinGroupByCode(db, userId, String(body.code ?? ""));
    if (result.message) {
      realtime.broadcastSystemMessage(result.message);
      realtime.broadcastConversationUpdated(result.remainingIds);
    }
    json(res, 200, { conversation: result.conversation });
    return;
  }

  const groupInfoMatch = pathname.match(/^\/api\/groups\/([^/]+)$/);
  if (groupInfoMatch && method === "GET") {
    const group = getGroupInfo(
      db,
      decodeURIComponent(groupInfoMatch[1]),
      userId,
    );
    json(res, 200, { group });
    return;
  }

  if (groupInfoMatch && method === "PATCH") {
    const body = await readBody(req);
    const result = renameGroup(
      db,
      decodeURIComponent(groupInfoMatch[1]),
      userId,
      body.name,
    );
    if (result.message) realtime.broadcastSystemMessage(result.message);
    realtime.broadcastConversationUpdated(result.memberIds);
    json(res, 200, { group: result.group, changed: result.changed });
    return;
  }

  const groupMembersMatch = pathname.match(
    /^\/api\/groups\/([^/]+)\/members$/,
  );
  if (groupMembersMatch && method === "POST") {
    const body = await readBody(req);
    const userIds = Array.isArray(body.userIds)
      ? body.userIds.map((id: unknown) => String(id))
      : [];
    const result = addGroupMembers(
      db,
      decodeURIComponent(groupMembersMatch[1]),
      userId,
      userIds,
    );
    realtime.broadcastSystemMessage(result.message);
    realtime.broadcastConversationUpdated(result.remainingIds);
    json(res, 200, { ok: true });
    return;
  }

  const groupLeaveMatch = pathname.match(
    /^\/api\/groups\/([^/]+)\/members\/me$/,
  );
  if (groupLeaveMatch && method === "DELETE") {
    const result = leaveGroup(
      db,
      decodeURIComponent(groupLeaveMatch[1]),
      userId,
    );
    if (result.message) {
      realtime.broadcastSystemMessage(result.message);
      realtime.broadcastConversationUpdated(result.remainingIds);
    }
    json(res, 200, { ok: true, deleted: result.deleted });
    return;
  }

  const messagesMatch = pathname.match(/^\/api\/conversations\/([^/]+)\/messages$/);
  if (messagesMatch && method === "GET") {
    const conversationId = decodeURIComponent(messagesMatch[1]);
    const before = url.searchParams.get("before");
    const afterSeq = url.searchParams.get("after_seq") ?? url.searchParams.get("after");
    const limit = Number(url.searchParams.get("limit") ?? MESSAGE_PAGE_MAX);
    // 断线重连补拉：按 last_seq 往后取，客户端自己按 client_msg_id 去重。
    if (afterSeq !== null) {
      const after = Number(afterSeq);
      if (!Number.isFinite(after) || after < 0) {
        throw new AppError(400, "after_seq 不合法");
      }
      const messages = getMessagesAfter(
        db,
        conversationId,
        userId,
        after,
        Number.isFinite(limit) ? limit : MESSAGE_PAGE_MAX,
      );
      json(res, 200, { messages });
      return;
    }
    // before 是向上翻页的游标，必须是合法的 seq；乱传时明确报错，不静默回退到最新页。
    let cursor: number | undefined;
    if (before !== null) {
      cursor = Number(before);
      if (!Number.isFinite(cursor) || cursor <= 0) {
        throw new AppError(400, "before 不合法");
      }
    }
    const page = getMessages(
      db,
      conversationId,
      userId,
      cursor,
      Number.isFinite(limit) ? limit : MESSAGE_PAGE_MAX,
    );
    json(res, 200, page);
    return;
  }

  if (messagesMatch && method === "POST") {
    const conversationId = decodeURIComponent(messagesMatch[1]);
    const body = await readBody(req);
    const message = createMessage(
      db,
      conversationId,
      userId,
      String(body.content ?? ""),
      body.clientMsgId ? String(body.clientMsgId) : undefined,
      body.type === "image" ||
        body.type === "voice" ||
        body.type === "sticker" ||
        body.type === "file"
        ? body.type
        : "text",
      { replyToId: body.replyToId ? String(body.replyToId) : undefined },
    );
    realtime.broadcastMessage(message);
    json(res, 200, { message });
    return;
  }

  /* ───────────── 拍一拍（双击好友 / 群成员头像） ───────────── */
  const pokesMatch = pathname.match(/^\/api\/conversations\/([^/]+)\/pokes$/);
  if (pokesMatch && method === "POST") {
    const conversationId = decodeURIComponent(pokesMatch[1]);
    // body `{ toUserId? }`：群聊必填（要拍谁），单聊忽略；空 body 兼容第一轮调用。
    const body = await readBody(req);
    // 沿用会话设置类接口的预检：会话不存在 / 不是成员都按 404 处理，不泄露会话数据。
    const conversation = getConversationSummary(db, userId, conversationId);
    if (!conversation) throw new AppError(404, "会话不存在");
    // sendPoke 是唯一写入口：单聊/群聊目标、拉黑、禁言、2 秒冷却都在里面校验。
    const message = sendPoke(
      db,
      conversationId,
      userId,
      typeof body.toUserId === "string" ? body.toUserId : undefined,
    );
    realtime.broadcastMessage(message);
    json(res, 200, { message });
    return;
  }

  const recallMatch = pathname.match(/^\/api\/messages\/([^/]+)\/recall$/);
  if (recallMatch && method === "POST") {
    const message = recallMessage(
      db,
      decodeURIComponent(recallMatch[1]),
      userId,
    );
    realtime.broadcastRecall(message);
    json(res, 200, { message });
    return;
  }

  /* ───────────── P1：表情回应 ───────────── */
  const reactionMatch = pathname.match(/^\/api\/messages\/([^/]+)\/reactions$/);
  if (reactionMatch && (method === "POST" || method === "DELETE")) {
    const messageId = decodeURIComponent(reactionMatch[1]);
    const body = method === "DELETE" ? {} : await readBody(req);
    const emoji =
      method === "DELETE"
        ? url.searchParams.get("emoji")
        : body.emoji;
    const message =
      method === "DELETE"
        ? removeReaction(db, messageId, userId, emoji)
        : addReaction(db, messageId, userId, emoji);
    realtime.broadcastReaction(
      message,
      userId,
      method === "DELETE" ? "remove" : "add",
    );
    json(res, 200, { message });
    return;
  }

  /* ───────────── P1：消息编辑 ───────────── */
  const editMatch = pathname.match(/^\/api\/messages\/([^/]+)\/edits$/);
  if (editMatch && method === "GET") {
    const edits = listMessageEdits(db, decodeURIComponent(editMatch[1]), userId);
    json(res, 200, { edits });
    return;
  }

  const messageMatch = pathname.match(/^\/api\/messages\/([^/]+)$/);
  if (messageMatch && method === "PATCH") {
    const body = await readBody(req);
    const message = editMessage(
      db,
      decodeURIComponent(messageMatch[1]),
      userId,
      body.content,
    );
    realtime.broadcastMessageUpdated(message);
    json(res, 200, { message });
    return;
  }

  /* ───────────── 清空聊天记录（只清自己的视图） ───────────── */
  const clearHistoryMatch = pathname.match(
    /^\/api\/conversations\/([^/]+)\/messages\/clear$/,
  );
  if (clearHistoryMatch && method === "POST") {
    const conversationId = decodeURIComponent(clearHistoryMatch[1]);
    // 清空没有参数，读掉 body 只是为了让 keep-alive 连接保持干净（空 body 返回 {}）。
    await readBody(req);
    const result = clearConversationHistory(db, conversationId, userId);
    const conversation = getConversationSummary(db, userId, conversationId);
    if (!conversation) throw new AppError(404, "会话不存在");
    // 只通知自己的其他设备同步清空视图，对方 / 其他成员的聊天记录和未读完全不变。
    realtime.broadcastConversationUpdated([userId]);
    json(res, 200, {
      cleared: result.cleared,
      clearedSeq: result.clearedSeq,
      conversation,
    });
    return;
  }

  /* ───────────── 会话「不显示」（跟账号走，多设备一致） ───────────── */
  const hideConversationMatch = pathname.match(
    /^\/api\/conversations\/([^/]+)\/hide$/,
  );
  if (hideConversationMatch && (method === "POST" || method === "DELETE")) {
    const conversationId = decodeURIComponent(hideConversationMatch[1]);
    if (method === "POST") {
      hideConversationForUser(db, conversationId, userId);
    } else {
      unhideConversationForUser(db, conversationId, userId);
    }
    // 只通知自己的其它设备：对方完全不受影响（不是退群、不是删记录）。
    realtime.broadcastConversationUpdated([userId]);
    json(res, 200, { ok: true, hidden: method === "POST" });
    return;
  }

  /* ───────────── P1：仅自己删除 ───────────── */
  const deleteForMeMatch = pathname.match(
    /^\/api\/conversations\/([^/]+)\/messages\/delete$/,
  );
  if (deleteForMeMatch && method === "POST") {
    const body = await readBody(req);
    const messageIds = Array.isArray(body.messageIds)
      ? body.messageIds.map((id: unknown) => String(id))
      : [];
    if (messageIds.length > MESSAGE_BATCH_MAX) {
      throw new AppError(400, `一次最多删除 ${MESSAGE_BATCH_MAX} 条`);
    }
    const result = deleteMessagesForMe(
      db,
      decodeURIComponent(deleteForMeMatch[1]),
      userId,
      messageIds,
    );
    json(res, 200, result);
    return;
  }

  /* ───────────── P1：转发 ───────────── */
  const forwardMatch = pathname.match(
    /^\/api\/conversations\/([^/]+)\/messages\/forward$/,
  );
  if (forwardMatch && method === "POST") {
    const body = await readBody(req);
    const messageIds = Array.isArray(body.messageIds)
      ? body.messageIds.map((id: unknown) => String(id))
      : [];
    const targets = Array.isArray(body.targetConversationIds)
      ? body.targetConversationIds.map((id: unknown) => String(id))
      : [];
    const created = forwardMessages(
      db,
      decodeURIComponent(forwardMatch[1]),
      userId,
      messageIds,
      targets,
      mediaDir,
    );
    for (const message of created) realtime.broadcastMessage(message);
    json(res, 200, { messages: created });
    return;
  }

  /* ───────────── P1：转聊天记录（合并转发） ───────────── */
  const forwardRecordMatch = pathname.match(
    /^\/api\/conversations\/([^/]+)\/messages\/forward-record$/,
  );
  if (forwardRecordMatch && method === "POST") {
    const body = await readBody(req);
    const messageIds = Array.isArray(body.messageIds)
      ? body.messageIds.map((id: unknown) => String(id))
      : [];
    const targets = Array.isArray(body.targetConversationIds)
      ? body.targetConversationIds.map((id: unknown) => String(id))
      : [];
    const created = forwardChatRecord(
      db,
      decodeURIComponent(forwardRecordMatch[1]),
      userId,
      messageIds,
      targets,
      mediaDir,
    );
    for (const message of created) realtime.broadcastMessage(message);
    json(res, 200, { messages: created });
    return;
  }

  /* ───────────── P1：收藏 ───────────── */
  const favoriteMatch = pathname.match(/^\/api\/messages\/([^/]+)\/favorite$/);
  if (favoriteMatch && method === "POST") {
    const result = toggleFavoriteMessage(
      db,
      decodeURIComponent(favoriteMatch[1]),
      userId,
    );
    json(res, 200, result);
    return;
  }

  if (pathname === "/api/favorites" && method === "GET") {
    const favorites = listFavoriteMessages(
      db,
      userId,
      Number(url.searchParams.get("limit") ?? 100),
    );
    json(res, 200, { favorites });
    return;
  }

  /* ───────────── P1：群投票 ───────────── */
  const pollCreateMatch = pathname.match(/^\/api\/conversations\/([^/]+)\/polls$/);
  if (pollCreateMatch && method === "POST") {
    const body = await readBody(req);
    const result = createPollMessage(
      db,
      decodeURIComponent(pollCreateMatch[1]),
      userId,
      {
        question: body.question,
        options: body.options,
        multi: body.multi,
        anonymous: body.anonymous,
        clientMsgId: body.clientMsgId ? String(body.clientMsgId) : undefined,
      },
    );
    realtime.broadcastMessage(result.message);
    json(res, 200, result);
    return;
  }

  const pollVoteMatch = pathname.match(/^\/api\/messages\/([^/]+)\/poll\/vote$/);
  if (pollVoteMatch && method === "POST") {
    const body = await readBody(req);
    const messageId = decodeURIComponent(pollVoteMatch[1]);
    const optionIds = Array.isArray(body.optionIds)
      ? body.optionIds.map((id: unknown) => String(id))
      : [String(body.optionId ?? "")];
    const poll = votePoll(db, messageId, userId, optionIds);
    const message = getMessageById(db, messageId, userId);
    realtime.broadcastPoll(poll.conversationId, messageId, poll);
    json(res, 200, { poll, message });
    return;
  }

  const pollUnvoteMatch = pathname.match(/^\/api\/messages\/([^/]+)\/poll\/unvote$/);
  if (pollUnvoteMatch && method === "POST") {
    const body = await readBody(req);
    const messageId = decodeURIComponent(pollUnvoteMatch[1]);
    const poll = unvotePoll(db, messageId, userId, String(body.optionId ?? ""));
    realtime.broadcastPoll(poll.conversationId, messageId, poll);
    json(res, 200, { poll, message: getMessageById(db, messageId, userId) });
    return;
  }

  const pollCloseMatch = pathname.match(/^\/api\/messages\/([^/]+)\/poll\/close$/);
  if (pollCloseMatch && method === "POST") {
    const messageId = decodeURIComponent(pollCloseMatch[1]);
    const poll = closePoll(db, messageId, userId);
    realtime.broadcastPoll(poll.conversationId, messageId, poll);
    json(res, 200, { poll, message: getMessageById(db, messageId, userId) });
    return;
  }

  /* ───────────── P1：定时发送 ───────────── */
  const scheduledListMatch = pathname.match(
    /^\/api\/conversations\/([^/]+)\/scheduled$/,
  );
  if (scheduledListMatch && method === "GET") {
    const scheduled = listScheduledMessages(
      db,
      decodeURIComponent(scheduledListMatch[1]),
      userId,
    );
    json(res, 200, { scheduled });
    return;
  }

  if (scheduledListMatch && method === "POST") {
    const body = await readBody(req);
    const scheduled = createScheduledMessage(
      db,
      decodeURIComponent(scheduledListMatch[1]),
      userId,
      {
        content: body.content,
        sendAt: body.sendAt,
        replyToId: body.replyToId,
        clientMsgId: body.clientMsgId,
      },
    );
    realtime.broadcastScheduledUpdated(userId, scheduled.conversationId);
    json(res, 200, { scheduled });
    return;
  }

  const scheduledMatch = pathname.match(/^\/api\/scheduled\/([^/]+)$/);
  if (scheduledMatch && method === "DELETE") {
    const scheduled = cancelScheduledMessage(
      db,
      decodeURIComponent(scheduledMatch[1]),
      userId,
    );
    realtime.broadcastScheduledUpdated(userId, scheduled.conversationId);
    json(res, 200, { scheduled });
    return;
  }

  /* ───────────── P1：消息搜索 ───────────── */
  if (pathname === "/api/search/messages" && method === "GET") {
    const hits = searchMessages(db, userId, url.searchParams.get("q") ?? "", {
      conversationId: url.searchParams.get("conversation_id") ?? undefined,
      limit: Number(url.searchParams.get("limit") ?? 30),
    });
    json(res, 200, { hits });
    return;
  }

  const readMatch = pathname.match(/^\/api\/conversations\/([^/]+)\/read$/);
  if (readMatch && method === "POST") {
    const conversationId = decodeURIComponent(readMatch[1]);
    const body = await readBody(req);
    const result = markRead(db, conversationId, userId, Number(body.seq ?? 0));
    if (result.changed) {
      realtime.broadcastRead(conversationId, userId, result.seq);
    }
    json(res, 200, { seq: result.seq });
    return;
  }

  const unreadMatch = pathname.match(/^\/api\/conversations\/([^/]+)\/unread$/);
  if (unreadMatch && method === "POST") {
    const conversationId = decodeURIComponent(unreadMatch[1]);
    const conversation = markConversationUnread(db, conversationId, userId);
    // 同一账号的其它窗口 / 设备立即同步；当前请求仍用返回的 summary 更新本窗口。
    realtime.sendToUser(userId, { type: "conversation:unread", conversationId });
    json(res, 200, { conversation });
    return;
  }

  /* ───────────── 关系模式（情侣 / 兄弟 / 闺蜜 / 家人） ───────────── */

  if (pathname === "/api/relationships" && method === "GET") {
    json(res, 200, {
      relationships: listRelationshipStates(db, userId),
      couple: getCoupleState(db, userId),
    });
    return;
  }

  /* ───────────── 自建关系模式（用户自己创建的名字 / 图标 / 颜色） ───────────── */

  if (pathname === "/api/relationship-modes" && method === "GET") {
    json(res, 200, { modes: listCustomRelationshipModes(db, userId) });
    return;
  }

  if (pathname === "/api/relationship-modes" && method === "POST") {
    const body = await readBody(req);
    const mode = createCustomRelationshipMode(db, userId, {
      label: body.label,
      icon: body.icon,
      color: body.color,
    });
    // 同账号其它窗口重新拉 bootstrap，拿到最新的 customModes。
    realtime.broadcastRelationshipModesUpdated(userId);
    json(res, 200, { mode });
    return;
  }

  const relationshipModeMatch = pathname.match(
    /^\/api\/relationship-modes\/([^/]+)$/,
  );
  if (relationshipModeMatch && method === "PATCH") {
    const body = await readBody(req);
    const mode = updateCustomRelationshipMode(
      db,
      userId,
      decodeURIComponent(relationshipModeMatch[1]),
      {
        ...(body.label === undefined ? {} : { label: body.label }),
        ...(body.icon === undefined ? {} : { icon: body.icon }),
        ...(body.color === undefined ? {} : { color: body.color }),
      },
    );
    realtime.broadcastRelationshipModesUpdated(userId);
    json(res, 200, { mode });
    return;
  }

  if (relationshipModeMatch && method === "DELETE") {
    deleteCustomRelationshipMode(
      db,
      userId,
      decodeURIComponent(relationshipModeMatch[1]),
    );
    realtime.broadcastRelationshipModesUpdated(userId);
    json(res, 200, { ok: true });
    return;
  }

  if (pathname === "/api/relationships/invite" && method === "POST") {
    const body = await readBody(req);
    // createInvite 内部校验 mode，非法值统一 400「未知的关系模式」。
    json(res, 200, createInvite(db, userId, body.mode));
    return;
  }

  if (pathname === "/api/relationships/bind" && method === "POST") {
    if (
      ipRateLimited(req, allowRate, "relationship-bind", 60, 10 * 60_000) ||
      !allowRate(`relationship-bind:${userId}`, 10, 60_000)
    ) {
      throw new AppError(429, "尝试绑定太频繁了，请稍后再试");
    }
    const body = await readBody(req);
    // 承接码：消费前先窥探来源绑定（快照），用于「旧来源双方」广播；普通邀请码为 null。
    const handoverPeek = peekHandoverCode(db, String(body.code ?? ""));
    const handoverSource = handoverPeek
      ? getBindingById(db, handoverPeek.fromBindingId)
      : null;
    const relationship = bindWithCode(db, userId, String(body.code ?? ""));
    // 情侣模式首次绑定：双方各 +15 币 + 限定主题（非情侣 / 已发过时 reward 不出现）。
    // 承接成情侣时 ref 按同一对去重，不会重复发币。
    const reward = grantCoupleBindReward(db, realtime, relationship, userId);
    if (relationship.handover) {
      broadcastHandoverAccepted(db, realtime, relationship, userId, handoverSource);
    } else if (relationship.partner) {
      realtime.broadcastCouple([userId, relationship.partner.id], relationship);
      broadcastLastSystemMessage(userId, relationship.partner.id, db, realtime);
    }
    json(res, 200, { relationship, ...(reward ? { reward } : {}) });
    return;
  }

  if (pathname === "/api/relationships/unbind" && method === "POST") {
    const body = await readBody(req);
    if (!isRelationshipMode(body.mode)) throw new AppError(400, "未知的关系模式");
    const mode: RelationshipMode = body.mode;
    // reason 可选（老客户端不传 → other）；内部原因 admin / blocked 不通过 HTTP。
    let reason: RelationshipUnbindReason = "other";
    if (body.reason !== undefined && body.reason !== null) {
      if (typeof body.reason !== "string" || !isHandoverReason(body.reason)) {
        throw new AppError(400, HANDOVER_COPY.errors.unknownReason);
      }
      reason = body.reason;
    }
    const before = getRelationshipState(db, userId, mode);
    const result = unbind(db, userId, mode, reason);
    if (before.partner) {
      realtime.broadcastCouple([userId, before.partner.id], {
        active: false,
        mode: result.mode,
      });
      realtime.broadcastSystemMessage(result.message);
      realtime.broadcastRelationshipArchivesUpdated([userId, before.partner.id]);
    }
    json(res, 200, {
      relationship: { active: false, mode: result.mode },
      archive: result.archive,
    });
    return;
  }

  /* ───────────── 关系档案 + 承接码（正常模式承接分手 / 结婚 / 换机） ───────────── */

  if (pathname === "/api/relationships/archives" && method === "GET") {
    json(res, 200, { archives: listRelationshipArchives(db, userId) });
    return;
  }

  const relationshipArchiveMatch = pathname.match(
    /^\/api\/relationships\/archives\/([^/]+)$/,
  );
  if (relationshipArchiveMatch && method === "DELETE") {
    const deleted = deleteRelationshipArchive(
      db,
      userId,
      decodeURIComponent(relationshipArchiveMatch[1]),
    );
    if (!deleted) {
      throw new AppError(404, HANDOVER_COPY.errors.archiveNotFound);
    }
    // 任一方删除后双方都看不到：实时通知双方重新拉 bootstrap。
    realtime.broadcastRelationshipArchivesUpdated([userId, deleted.partnerId]);
    json(res, 200, { ok: true });
    return;
  }

  if (pathname === "/api/relationships/handover/invite" && method === "POST") {
    const body = await readBody(req);
    const handover = createRelationshipHandoverInvite(
      db,
      userId,
      String(body.fromBindingId ?? ""),
      body.toMode,
    );
    json(res, 200, { handover });
    return;
  }

  if (pathname === "/api/relationships/settings" && method === "PATCH") {
    const body = await readBody(req);
    if (!isRelationshipMode(body.mode)) throw new AppError(400, "未知的关系模式");
    const relationship = updateRelationshipSettings(db, userId, body.mode, {
      readReceipts:
        typeof body.readReceipts === "boolean" ? body.readReceipts : undefined,
      theme: typeof body.theme === "string" ? body.theme : undefined,
      anniversary:
        body.anniversary === null
          ? null
          : typeof body.anniversary === "string"
            ? body.anniversary
            : undefined,
      // 情侣昵称：null → 清除；string → 设置；其它类型当作未传（不动昵称）。
      nickname:
        body.nickname === null
          ? null
          : typeof body.nickname === "string"
            ? body.nickname
            : undefined,
    });
    if (relationship.partner) {
      realtime.broadcastCouple([userId, relationship.partner.id], relationship);
    }
    json(res, 200, { relationship });
    return;
  }

  /* ───────────── 旧「情侣」接口：只操作情侣模式，响应字段名不变 ───────────── */

  if (pathname === "/api/couple" && method === "GET") {
    json(res, 200, { couple: getCoupleState(db, userId) });
    return;
  }

  if (pathname === "/api/couple/invite" && method === "POST") {
    json(res, 200, createInvite(db, userId, "couple"));
    return;
  }

  if (pathname === "/api/couple/bind" && method === "POST") {
    if (
      ipRateLimited(req, allowRate, "couple-bind", 60, 10 * 60_000) ||
      !allowRate(`couple-bind:${userId}`, 10, 60_000)
    ) {
      throw new AppError(429, "尝试绑定太频繁了，请稍后再试");
    }
    const body = await readBody(req);
    // 旧接口同样能吃承接码（服务端自动识别）；返回仍是 { couple } + handover 字段，
    // 旧客户端忽略 handover，新客户端从中拿承接快照。
    const handoverPeek = peekHandoverCode(db, String(body.code ?? ""));
    const handoverSource = handoverPeek
      ? getBindingById(db, handoverPeek.fromBindingId)
      : null;
    const couple = bindWithCode(db, userId, String(body.code ?? ""));
    // 旧接口字段名仍是 { couple }（兼容老客户端），只在本次新发奖励时追加 reward。
    const reward = grantCoupleBindReward(db, realtime, couple, userId);
    if (couple.handover) {
      broadcastHandoverAccepted(db, realtime, couple, userId, handoverSource);
    } else if (couple.partner) {
      realtime.broadcastCouple([userId, couple.partner.id], couple);
      broadcastLastSystemMessage(userId, couple.partner.id, db, realtime);
    }
    // 契约 §4.5：旧接口在承接成功时额外带顶层 handover 字段（旧客户端忽略）。
    json(res, 200, {
      couple,
      ...(reward ? { reward } : {}),
      ...(couple.handover ? { handover: couple.handover } : {}),
    });
    return;
  }

  if (pathname === "/api/couple/unbind" && method === "POST") {
    const before = getCoupleState(db, userId);
    // 旧接口行为不变：reason 固定 other，响应字段名仍是 { couple }（额外带 archive）。
    const result = unbind(db, userId, "couple", "other");
    if (before.partner) {
      realtime.broadcastCouple([userId, before.partner.id], {
        active: false,
        mode: "couple",
      });
      realtime.broadcastSystemMessage(result.message);
      realtime.broadcastRelationshipArchivesUpdated([userId, before.partner.id]);
    }
    json(res, 200, {
      couple: { active: false, mode: "couple" },
      archive: result.archive,
    });
    return;
  }

  if (pathname === "/api/couple/settings" && method === "PATCH") {
    const body = await readBody(req);
    const couple = updateRelationshipSettings(db, userId, "couple", {
      readReceipts:
        typeof body.readReceipts === "boolean" ? body.readReceipts : undefined,
      theme: typeof body.theme === "string" ? body.theme : undefined,
      anniversary:
        body.anniversary === null
          ? null
          : typeof body.anniversary === "string"
            ? body.anniversary
            : undefined,
      // 旧接口同样支持情侣昵称：null → 清除；string → 设置；其它类型当作未传。
      nickname:
        body.nickname === null
          ? null
          : typeof body.nickname === "string"
            ? body.nickname
            : undefined,
    });
    if (couple.partner) {
      realtime.broadcastCouple([userId, couple.partner.id], couple);
    }
    json(res, 200, { couple });
    return;
  }

  /* ───────────── 恋爱空间（只对生效中的情侣关系开放） ───────────── */
  // 数据 / 权限 / 口径都在 server/src/love.ts；这里只做路由、限频和广播接线。
  // 没有情侣关系：space 返回 available=false（200，客户端渲染锁定页），
  // 其它 4 个接口由 love.ts 抛 409 + LOVE_SPACE_REQUIRED_ERROR。

  if (pathname === "/api/love/space" && method === "GET") {
    json(res, 200, { space: getLoveSpace(db, userId, now()) });
    return;
  }

  if (pathname === "/api/love/report" && method === "GET") {
    if (!allowRate(`love-report:${userId}`, 30, 60_000)) {
      throw new AppError(429, "报告刷新太频繁了，歇一会儿再看");
    }
    // 只认 all / 30d；其它值按 all 处理（客户端只会发这两个）。
    const range = url.searchParams.get("range") === "30d" ? "30d" : "all";
    json(res, 200, { report: getLoveReport(db, userId, range, now()) });
    return;
  }

  if (pathname === "/api/love/quiz" && method === "POST") {
    if (!allowRate(`love-quiz-start:${userId}`, 10, 60_000)) {
      throw new AppError(429, "开始新的一轮太频繁了，先答完这一轮吧");
    }
    json(res, 200, {
      quiz: startLoveQuiz(db, userId, realtime, now()),
    });
    return;
  }

  const loveQuizAnswersMatch = pathname.match(
    /^\/api\/love\/quiz\/([^/]+)\/answers$/,
  );
  if (loveQuizAnswersMatch && method === "POST") {
    if (!allowRate(`love-quiz-answer:${userId}`, 20, 60_000)) {
      throw new AppError(429, "提交太频繁了，休息一下再试");
    }
    const body = await readBody(req);
    json(res, 200, {
      quiz: submitLoveQuizAnswers(
        db,
        userId,
        decodeURIComponent(loveQuizAnswersMatch[1]),
        body.answers,
        realtime,
        now(),
      ),
    });
    return;
  }

  if (pathname === "/api/love/checkin" && method === "POST") {
    if (!allowRate(`love-checkin:${userId}`, 30, 60_000)) {
      throw new AppError(429, "打卡太频繁了，明天再来吧");
    }
    const body = await readBody(req);
    json(res, 200, {
      checkin: saveLoveCheckin(
        db,
        userId,
        { moodId: body.moodId, note: body.note, city: body.city },
        realtime,
        now(),
      ),
    });
    return;
  }

  if (pathname === "/api/users/search" && method === "GET") {
    // 按手机号找人 = 可以判定某个手机号是否注册过；加限频，避免被拿来批量枚举（SEC-05）。
    if (!allowRate(`users-search:${userId}`, 20, 60_000)) {
      throw new AppError(429, "查找太频繁了，休息一下再试");
    }
    const phone = url.searchParams.get("phone")?.trim() ?? "";
    if (!/^1[3-9]\d{9}$/.test(phone)) throw new AppError(400, "请输入正确的手机号");
    const user = searchUserByPhone(db, phone);
    if (!user) throw new AppError(404, "没有找到这个用户");
    // 管理员账号默认不可被普通用户按手机号搜到，避免被当作攻击目标；
    // 管理员之间可以互相搜索，方便交接。
    if (user.isAdmin && !getUserById(db, userId)?.isAdmin) {
      throw new AppError(404, "没有找到这个用户");
    }
    // 手机号是调用者自己输入的，回显不算泄露；其余只属于本人的字段（心情、是否已设密码、
    // 是否管理员）都不下发。加好友只需要 id / 昵称 / 头像。
    const safeUser: any = { ...toPublicUser(user), phone };
    // 心情只给好友看；按手机号搜索到的陌生人不需要拿到这个字段。
    delete safeUser.mood;
    json(res, 200, { user: safeUser });
    return;
  }

  if (pathname === "/api/reports" && method === "POST") {
    const body = await readBody(req);
    report(
      db,
      userId,
      String(body.targetType ?? "user"),
      String(body.targetId ?? ""),
      String(body.reason ?? ""),
    );
    realtime.broadcastModerationUpdated();
    json(res, 200, { ok: true });
    return;
  }

  if (pathname === "/api/blocks" && method === "GET") {
    json(res, 200, { users: listBlockedUsers(db, userId) });
    return;
  }

  const unblockMatch = pathname.match(/^\/api\/blocks\/([^/]+)$/);
  if (unblockMatch && method === "DELETE") {
    const blockedId = decodeURIComponent(unblockMatch[1]);
    const removed = unblockUser(db, userId, blockedId);
    if (!removed) throw new AppError(404, "没有拉黑这个用户");
    // 单向拉黑下双方的会话都在列表里：通知双方刷新，横幅/发送权限即时恢复。
    realtime.broadcastConversationUpdated([userId, blockedId]);
    json(res, 200, { ok: true });
    return;
  }

  if (pathname === "/api/blocks" && method === "POST") {
    const body = await readBody(req);
    const targetId = String(body.userId ?? "");
    // 拉黑对方时，和这个人的所有模式关系都要解除，不能留下隐藏的 active 绑定。
    const relationships = listRelationshipStates(db, userId).filter(
      (state) => state.partner?.id === targetId,
    );
    blockUser(db, userId, targetId);
    for (const relationship of relationships) {
      if (!relationship.mode) continue;
      // 拉黑自动解除：reason=blocked，档案双方都不下发（契约 §2 归档规则）。
      const result = unbind(db, userId, relationship.mode, "blocked");
      realtime.broadcastCouple([userId, targetId], {
        active: false,
        mode: result.mode,
      });
      realtime.broadcastSystemMessage(result.message);
    }
    if (relationships.length > 0) {
      realtime.broadcastRelationshipArchivesUpdated([userId, targetId]);
    }
    // 单向拉黑下双方会话仍然保留：通知双方刷新，客户端据此展示拉黑横幅/发送权限。
    realtime.broadcastConversationUpdated([userId, targetId]);
    json(res, 200, { ok: true });
    return;
  }

  if (pathname === "/api/account" && method === "DELETE") {
    // Media rows are removed by the FK cascade; the files need explicit cleanup.
    for (const media of listMediaByOwner(db, userId)) {
      try {
        if (existsSync(media.path)) unlinkSync(media.path);
      } catch {
        // A stale file must not block account deletion.
      }
    }
    for (const sticker of listStickersByOwner(db, userId)) {
      try {
        if (existsSync(sticker.path)) unlinkSync(sticker.path);
      } catch {
        // A stale file must not block account deletion.
      }
    }
    for (const media of listMomentMediaByOwner(db, userId)) {
      try {
        if (existsSync(media.path)) unlinkSync(media.path);
      } catch {
        // A stale file must not block account deletion.
      }
    }
    const avatarPath = getAvatarPath(db, userId);
    if (avatarPath && existsSync(avatarPath)) {
      try {
        unlinkSync(avatarPath);
      } catch {
        // Best-effort cleanup.
      }
    }
    deleteAccount(db, userId);
    json(res, 200, { ok: true });
    return;
  }

  throw new AppError(404, "接口不存在");
}
