import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { isPrivateAddress, pinnedGet } from "./safeFetch.ts";

/**
 * 链接卡片预览。
 *
 * 只抓取公开 http/https 页面，并做了 SSRF 防护：
 * - 只允许 80/443 端口；
 * - 拒绝 localhost、内网域名和私有 IP（含 IPv6）；
 * - 每次跳转都重新校验，最多 3 次；
 * - 连接层 DNS 钉扎：连接只会落到校验时确认过的公网 IP，防 DNS rebinding；
 * - 限制响应体大小和超时。
 *
 * 注意：正式上线仍建议把抓取放到独立沙箱/代理服务里，并加出口白名单。
 */

export type LinkPreview = {
  url: string;
  title: string;
  description?: string;
  site: string;
  thumbRemoteUrl?: string;
};

export type LinkThumbnail = {
  mime: string;
  buffer: Buffer;
};

export interface LinkPreviewProvider {
  preview(url: string): Promise<LinkPreview>;
  fetchThumb(url: string): Promise<LinkThumbnail | null>;
}

const MAX_HTML_BYTES = 512 * 1024;
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 4000;
const MAX_REDIRECTS = 3;
const CACHE_TTL = 10 * 60 * 1000;

export { isPrivateAddress };

/** 同步的 URL 形状校验（不做 DNS），方便单元测试。 */
export function isSafeHttpUrl(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return false;
  if (url.username || url.password) return false;
  const defaultPort = url.protocol === "https:" ? "443" : "80";
  if (url.port && url.port !== defaultPort) return false;
  const host = url.hostname.toLowerCase();
  if (!host) return false;
  if (isIP(host)) return !isPrivateAddress(host);
  if (host === "localhost" || host.endsWith(".localhost")) return false;
  if (host.endsWith(".local") || host.endsWith(".internal") || host.endsWith(".lan")) {
    return false;
  }
  return host.includes(".");
}

async function assertPublicUrl(url: URL): Promise<void> {
  if (!isSafeHttpUrl(url.toString())) {
    throw new Error("只支持公开的 http/https 链接");
  }
  const host = url.hostname;
  if (isIP(host)) return;
  let addresses: Array<{ address: string }>;
  try {
    addresses = await lookup(host, { all: true, verbatim: true });
  } catch {
    throw new Error("链接域名解析失败");
  }
  if (!addresses.length) throw new Error("链接域名解析失败");
  if (addresses.some((item) => isPrivateAddress(item.address))) {
    throw new Error("不支持访问内网地址");
  }
}

type PinnedResponse = {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: Buffer;
};

async function fetchPublic(
  rawUrl: string,
  maxBytes: number,
): Promise<{ response: PinnedResponse; finalUrl: URL }> {
  let current = new URL(rawUrl);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    await assertPublicUrl(current);
    let response: PinnedResponse;
    try {
      // 连接层 DNS 钉扎：见 safeFetch.ts。跳转每一跳都重新校验 + 重新钉扎。
      const result = await pinnedGet(current, {
        maxBytes,
        timeoutMs: FETCH_TIMEOUT_MS,
        headers: {
          "User-Agent":
            "Mozilla/5.0 (compatible; PaopaoLinkPreview/1.0; +https://paopao.local)",
          Accept: "text/html,application/xhtml+xml,image/*;q=0.8,*/*;q=0.5",
        },
      });
      response = {
        status: result.status,
        headers: result.headers as Record<string, string | string[] | undefined>,
        body: result.body,
      };
    } catch {
      throw new Error("链接打开失败，请检查地址");
    }
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.location;
      const nextLocation = Array.isArray(location) ? location[0] : location;
      if (!nextLocation) throw new Error("链接跳转地址无效");
      const next = new URL(nextLocation, current);
      if (!isSafeHttpUrl(next.toString())) throw new Error("链接跳转到了不支持的地址");
      current = next;
      continue;
    }
    if (response.status < 200 || response.status >= 300) {
      throw new Error(`链接返回 ${response.status}`);
    }
    return { response, finalUrl: current };
  }
  throw new Error("链接跳转次数过多");
}

function decodeEntities(value: string): string {
  return value
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'");
}

function attributeOf(tag: string, name: string): string | null {
  const match = new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, "i").exec(tag);
  if (!match) return null;
  return decodeEntities(match[2] ?? match[3] ?? "");
}

function parseHtml(html: string, baseUrl: URL): Omit<LinkPreview, "url"> {
  const meta = new Map<string, string>();
  for (const tag of html.match(/<meta\b[^>]*>/gi) ?? []) {
    const key = (attributeOf(tag, "property") ?? attributeOf(tag, "name") ?? "").toLowerCase();
    const content = attributeOf(tag, "content");
    if (key && content && !meta.has(key)) meta.set(key, content.trim());
  }
  const titleTag = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  const title =
    meta.get("og:title") ||
    meta.get("twitter:title") ||
    (titleTag ? decodeEntities(titleTag[1]).trim() : "") ||
    baseUrl.hostname;
  const description = meta.get("og:description") || meta.get("description") || undefined;
  const site = meta.get("og:site_name") || baseUrl.hostname;
  const imageRaw = meta.get("og:image") || meta.get("twitter:image");
  let thumbRemoteUrl: string | undefined;
  if (imageRaw) {
    try {
      const resolved = new URL(imageRaw, baseUrl);
      if (isSafeHttpUrl(resolved.toString())) thumbRemoteUrl = resolved.toString();
    } catch {
      // 相对地址也解析不了就放弃缩略图。
    }
  }
  return {
    title: [...title].slice(0, 120).join("") || baseUrl.hostname,
    description: description
      ? [...description].slice(0, 200).join("")
      : undefined,
    site: [...site].slice(0, 60).join(""),
    thumbRemoteUrl,
  };
}

function looksLikeImage(mime: string, buffer: Buffer): boolean {
  if (buffer.length < 12) return false;
  if (mime === "image/jpeg") return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  if (mime === "image/png") return buffer.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  if (mime === "image/gif") return buffer.subarray(0, 4).toString() === "GIF8";
  if (mime === "image/webp") {
    return buffer.subarray(0, 4).toString() === "RIFF" && buffer.subarray(8, 12).toString() === "WEBP";
  }
  return false;
}

export function createLinkPreview(): LinkPreviewProvider {
  const cache = new Map<string, { at: number; preview: LinkPreview }>();

  async function preview(raw: string): Promise<LinkPreview> {
    const url = new URL(raw.trim());
    const key = url.toString();
    const cached = cache.get(key);
    if (cached && Date.now() - cached.at < CACHE_TTL) return cached.preview;
    if (!isSafeHttpUrl(key)) throw new Error("只支持公开的 http/https 链接");

    const { response, finalUrl } = await fetchPublic(key, MAX_HTML_BYTES);
    const rawContentType = response.headers["content-type"];
    const contentType = Array.isArray(rawContentType)
      ? rawContentType[0]
      : (rawContentType ?? "");
    if (!/text\/html|application\/xhtml/i.test(contentType)) {
      throw new Error("这个链接不是网页，无法生成卡片");
    }
    const html = response.body.toString("utf8");
    const parsed = parseHtml(html, finalUrl);
    const result: LinkPreview = { url: finalUrl.toString(), ...parsed };
    cache.set(key, { at: Date.now(), preview: result });
    if (cache.size > 500) {
      const oldest = [...cache.entries()].sort((a, b) => a[1].at - b[1].at)[0];
      if (oldest) cache.delete(oldest[0]);
    }
    return result;
  }

  async function fetchThumb(raw: string): Promise<LinkThumbnail | null> {
    if (!isSafeHttpUrl(raw)) return null;
    try {
      const { response } = await fetchPublic(raw, MAX_IMAGE_BYTES);
      const rawContentType = response.headers["content-type"];
      const contentType = Array.isArray(rawContentType)
        ? rawContentType[0]
        : (rawContentType ?? "");
      const mime = (contentType).split(";")[0].trim().toLowerCase();
      if (!["image/jpeg", "image/png", "image/gif", "image/webp"].includes(mime)) {
        return null;
      }
      if (!looksLikeImage(mime, response.body)) return null;
      return { mime, buffer: response.body };
    } catch {
      return null;
    }
  }

  return { preview, fetchThumb };
}
