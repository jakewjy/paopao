/**
 * 登录设备在界面上的显示信息。
 *
 * 目标：让用户一眼认出「这是我哪台设备」，同时**不把服务端的技术细节**
 * （完整 UA、完整 IP、内部 id）暴露给任何第三方视角。
 *
 * - 标签只在登录时算一次并落库，列表接口直接返回，避免每次请求都解析 UA；
 * - IP 只存完整值用于排查，**回给前端时打码**（保留省份段），
 *   这样截图发给别人也不会泄露自己的出口 IP。
 */
import type { IncomingMessage } from "node:http";

/** 从 User-Agent 推一个短标签，推不出来就退成「未知设备」。 */
export function deviceLabelFromUserAgent(ua: string | undefined): string {
  const agent = (ua ?? "").trim();
  if (!agent) return "未知设备";

  const os = detectOs(agent);
  const browser = detectBrowser(agent);
  if (os && browser) return `${os} · ${browser}`;
  if (os) return os;
  if (browser) return browser;
  return "未知设备";
}

function detectOs(ua: string): string {
  if (/iPhone/i.test(ua)) return "iPhone";
  if (/iPad/i.test(ua)) return "iPad";
  if (/Android/i.test(ua)) {
    // 安卓平板一般没有 Mobile 标记；细分一下方便用户区分手机与平板。
    return /Mobile/i.test(ua) ? "Android 手机" : "Android 平板";
  }
  if (/Macintosh|Mac OS X/i.test(ua)) return "Mac";
  if (/Windows/i.test(ua)) return "Windows";
  if (/CrOS/i.test(ua)) return "Chromebook";
  if (/Linux/i.test(ua)) return "Linux";
  return "";
}

function detectBrowser(ua: string): string {
  // 顺序有讲究：Edge / Opera / Chrome 的 UA 里都带 Safari / Chrome 字样。
  if (/Edg\//i.test(ua)) return "Edge";
  if (/OPR\/|Opera/i.test(ua)) return "Opera";
  if (/MicroMessenger/i.test(ua)) return "微信";
  if (/Firefox|FxiOS/i.test(ua)) return "Firefox";
  if (/Chrome|CriOS/i.test(ua)) return "Chrome";
  if (/Safari/i.test(ua)) return "Safari";
  return "";
}

/**
 * 客户端可以自己起个名字（比如桌面版报「Mac 桌面版」）。这里做长度与字符清洗，
 * 只用于展示，不参与任何鉴权判断。
 */
export function sanitizeDeviceLabel(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 40);
}

/**
 * 回给前端的 IP：只留前两段（IPv4）/ 前两组（IPv6），其余用 * 打码。
 * 例：<YOUR_SERVER_IP> → 43.165.*.*；2001:db8:1:2::1 → 2001:db8:*:*
 */
export function maskIp(ip: string | undefined): string {
  const raw = (ip ?? "").trim();
  if (!raw) return "";
  // IPv4-mapped IPv6（::ffff:127.0.0.1）按 IPv4 处理，否则会打成「ffff:127.0.0.1:*」。
  const value = raw.replace(/^::ffff:/i, "");
  if (value.includes(":")) {
    const parts = value.split(":").filter(Boolean);
    if (parts.length <= 2) return `${parts.join(":")}:*`;
    return `${parts.slice(0, 2).join(":")}:*:*`;
  }
  const parts = value.split(".");
  if (parts.length !== 4) return "*";
  return `${parts[0]}.${parts[1]}.*.*`;
}

/** 取请求来源 IP：信任反代注入的 x-forwarded-for 尾段，其它情况用 socket 地址。 */
export function requestIp(req: IncomingMessage): string {
  const forwarded = req.headers["x-forwarded-for"];
  const raw = Array.isArray(forwarded) ? forwarded[forwarded.length - 1] : forwarded;
  if (typeof raw === "string" && raw.trim()) {
    const parts = raw.split(",").map((part) => part.trim()).filter(Boolean);
    if (parts.length) return parts[parts.length - 1]!;
  }
  const socket = req.socket?.remoteAddress ?? "";
  // ::ffff:127.0.0.1 → 127.0.0.1
  return socket.replace(/^::ffff:/, "");
}
