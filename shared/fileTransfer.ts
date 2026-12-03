/**
 * 文件传输助手（给自己的会话）与文件发送限制的前后端共享契约。
 *
 * 为什么放在 shared/：上传说明里标注的「最大多少 MB / 一次最多几个 / 支持哪些格式」
 * 必须和客户端拦截、服务端兜底校验用同一份数字，三处各写一份迟早会漂移。
 * 客户端只做提示与首次拦截，服务端仍然独立校验大小、账号配额与磁盘余量。
 */

/** 会话展示名。服务端建会话、客户端侧栏/聊天头都用这一份。 */
export const FILE_TRANSFER_ASSISTANT_NAME = "文件传输助手";
/** 侧栏没有消息时的说明文案。 */
export const FILE_TRANSFER_ASSISTANT_BIO = "给自己发文件，换设备继续下载";
/** 头像底色（Apple 系统色里的青绿色，和普通好友的圆形头像区分开）。 */
export const FILE_TRANSFER_ASSISTANT_COLOR = "#30b0c7";
/**
 * 会话在 conversations.direct_key 里的前缀。一个用户只会有一个助手会话，
 * 用 `assistant:<userId>` 保证唯一，和单聊的 direct_key 互不冲突。
 */
export const ASSISTANT_DIRECT_KEY_PREFIX = "assistant:";

/**
 * **普通会话**的单个文件上限：200 MB（图片仍是 20 MB，语音仍是 60 秒，见 FILE_MESSAGES_SPEC）。
 *
 * 文件传输助手（只属于自己的会话）是例外：它不设单文件上限，只受服务器磁盘剩余空间
 * 约束。判断某个会话的上限请用 `maxFileBytesForConversation(kind)`，不要直接拿这个
 * 常量去拦助手会话的文件。
 */
export const MAX_FILE_BYTES = 200 * 1024 * 1024;
/** 普通会话上传说明里展示的「200MB」文案。 */
export const MAX_FILE_SIZE_LABEL = "200MB";
/** 文件传输助手不设单文件上限时，说明卡/聊天头部展示的文案。 */
export const UNLIMITED_FILE_SIZE_LABEL = "不限大小";
/** 说明卡里对「不设上限」的补充：上限只来自真实磁盘空间，不是产品限制。 */
export const ASSISTANT_FILE_SIZE_NOTE = "只受服务器磁盘剩余空间限制";
/** 一次文件选择最多处理多少个；和一次最多 9 张照片保持一致。 */
export const MAX_FILES_PER_PICK = 9;

/** 会话类别（direct / group / assistant）。shared 不依赖两端各自的 types.ts。 */
export type FileLimitConversationKind = "direct" | "group" | "assistant" | string;

/**
 * 某个会话的单文件上限（字节）。
 *
 * 文件传输助手不设上限：返回 Number.MAX_SAFE_INTEGER，表示「产品层面不拦，能传多大
 * 由磁盘决定」。普通单聊/群聊仍是 MAX_FILE_BYTES。
 */
export function maxFileBytesForConversation(
  kind: FileLimitConversationKind,
): number {
  return kind === "assistant" ? Number.MAX_SAFE_INTEGER : MAX_FILE_BYTES;
}

/** 某个会话上传说明里该展示的上限文案：助手「不限大小」，其它「200MB」。 */
export function fileSizeLimitLabelForConversation(
  kind: FileLimitConversationKind,
): string {
  return kind === "assistant" ? UNLIMITED_FILE_SIZE_LABEL : MAX_FILE_SIZE_LABEL;
}

/**
 * 客户端首次拦截与服务端兜底共用的大小判断。
 * 助手会话不做上限判断（但仍要求 size 是有限非负数）。
 */
export function isFileSizeAllowedForConversation(
  kind: FileLimitConversationKind,
  size: number,
): boolean {
  if (!Number.isFinite(size) || size < 0) return false;
  return kind === "assistant" || size <= MAX_FILE_BYTES;
}

/* ───────────── 大文件分片上传（200MB 需要） ───────────── */

/** 每个分片的大小；5MB 远低于 Cloudflare 单请求 100MB 上限，失败重传成本也低。 */
export const UPLOAD_CHUNK_SIZE = 5 * 1024 * 1024;
/** 同时上传几个分片。 */
export const UPLOAD_CHUNK_CONCURRENCY = 3;
/**
 * 超过这个大小才走分片；小文件仍走原来的单请求上传，保持老链路不回归。
 * 注意：服务端单请求仍受 `MAX_MEDIA`（60MB）限制，所以这个阈值必须小于它。
 */
export const CHUNKED_UPLOAD_THRESHOLD = 30 * 1024 * 1024;
/** 未完成的上传会话保留多久；过期后服务端清理临时分片。 */
export const UPLOAD_SESSION_TTL_MS = 24 * 60 * 60 * 1000;
/** 大文件下载短链有效期：浏览器原生下载在有效期内开始即可。 */
export const SIGNED_DOWNLOAD_TTL_MS = 10 * 60 * 1000;
/** 大于这个体积的下载不再整包进内存（Blob），改用短时签名链接交给浏览器原生下载。 */
export const DIRECT_DOWNLOAD_THRESHOLD = 50 * 1024 * 1024;
/**
 * 单账号聊天媒体总占用上限（普通会话 + 朋友圈），避免文件把本机磁盘塞满。
 *
 * 文件传输助手的媒体**不计入**这个配额：它不设单文件上限，只受服务器磁盘剩余空间
 * 约束（见 `ASSISTANT_FILE_SIZE_NOTE`）。否则给助手传一个大文件就会把普通聊天也卡死。
 */
export const MAX_ACCOUNT_MEDIA_BYTES = 5 * 1024 * 1024 * 1024;
/** 上传说明卡里关于大文件的分片说明。 */
export const LARGE_FILE_UPLOAD_NOTE =
  "超过 30MB 的文件会自动分片上传，失败只重传一片，不用整包重来";


/**
 * 可执行文件 / 安装包 / 脚本启动器的扩展名。
 *
 * **这份清单不拦截任何文件**。产品策略是「任何格式都能传」：文件传输助手是自己的
 * 中转站，普通会话里拦 exe 也防不住真想传的人（压成一个 zip 就绕过了），只会让
 * 正常用户撞上一句说不清的「发不出去」。所以这里保留清单只用于两件事：
 *   1. 客户端给这类文件加一个「运行前确认来源」的提示（`EXECUTABLE_FILE_WARNING`），
 *      只提示、不阻断；
 *   2. 上传说明卡里列出它们，让用户知道这类文件也能发。
 *
 * 安全性由服务端保证，不靠扩展名：非图片/音频一律 `Content-Disposition: attachment`
 * + `X-Content-Type-Options: nosniff`（见 server/src/uploads.ts `streamFile`），
 * 所以传了 .html / .svg / .exe 也不会在浏览器里被当页面执行。
 */
export const EXECUTABLE_FILE_EXTENSIONS: ReadonlySet<string> = new Set([
  // Windows 可执行 / 安装包
  "exe",
  "msi",
  "msp",
  "msix",
  "msixbundle",
  "appx",
  "appxbundle",
  // Windows 脚本与启动器
  "bat",
  "cmd",
  "com",
  "scr",
  "pif",
  "cpl",
  "vbs",
  "vbe",
  "wsf",
  "wsh",
  "ps1",
  "psm1",
  "psd1",
  "reg",
  "lnk",
  "url",
  // 二进制库 / 驱动（传给自己留档时可以，但需要提醒）
  "dll",
  "sys",
  "drv",
  "ocx",
  // macOS
  "dmg",
  "pkg",
  "mpkg",
  "app",
  "command",
  // Linux / 移动端
  "deb",
  "rpm",
  "appimage",
  "snap",
  "flatpak",
  "apk",
  "aab",
  "ipa",
  // 通用脚本 / 可执行容器
  "sh",
  "bash",
  "zsh",
  "fish",
  "run",
  "jar",
  "crx",
  "xpi",
]);

/**
 * 小写扩展名是否属于「可执行文件 / 安装包」。
 * 只用于提示，不用于拦截；没有扩展名返回 false。
 */
export function isExecutableFileExtension(extension: string): boolean {
  return EXECUTABLE_FILE_EXTENSIONS.has(extension.trim().toLowerCase());
}

/** 发送可执行文件时的提示文案（只提示、不阻断）。 */
export const EXECUTABLE_FILE_WARNING =
  "可执行文件 / 安装包，运行前请确认来源可信";

export type FileFormatGroup = {
  /** 说明卡里的分组标题，例如「文档」。 */
  label: string;
  /** 分组下展示的格式标签，短、可直接渲染成 chip。 */
  items: string[];
};

/**
 * 上传说明卡里展示的支持格式清单（展示用）。
 * 真正放行规则是「**任何扩展名都允许**，未知扩展名按原文件下载」，
 * 所以这里不需要也不可能穷举；分组只挑用户最常问的格式。
 */
export const FILE_FORMAT_GROUPS: FileFormatGroup[] = [
  {
    label: "文档",
    items: ["PDF", "Word", "Excel", "PPT", "WPS", "Pages", "Numbers", "Keynote", "OFD", "EPUB", "TXT", "Markdown", "CSV"],
  },
  {
    label: "图片",
    items: ["JPG", "PNG", "WebP", "GIF", "HEIC", "BMP", "TIFF", "SVG"],
  },
  {
    label: "音视频",
    items: ["MP3", "WAV", "M4A", "FLAC", "MP4", "MOV", "MKV", "WebM"],
  },
  {
    label: "压缩包",
    items: ["ZIP", "RAR", "7Z", "TAR", "GZ"],
  },
  {
    label: "代码",
    items: ["JSON", "XML", "YAML", "JS", "TS", "Python", "Java", "Go", "SQL", "HTML", "CSS"],
  },
  {
    label: "程序与安装包",
    items: ["EXE", "MSI", "DMG", "PKG", "DEB", "RPM", "APK", "IPA", "APPIMAGE", "BAT", "PS1", "SH"],
  },
  {
    label: "其他",
    items: ["没用列出来的、冷门的、甚至没有扩展名的文件都能发，接收方按原文件名下载"],
  },
];

/** 说明卡底部的一句总口径：没有格式白名单，任何文件都能发。 */
export const ALL_FILE_FORMATS_LABEL =
  "任何格式都能发（含 exe / msi / dmg / pkg / bat / ps1 等可执行文件与安装包）";
