/**
 * 服务端出网抓取的安全基础设施：公网 IP 判定 + DNS 钉扎抓取。
 *
 * 为什么要有 DNS 钉扎（2026-11-30 红队审计新增）：
 * 链接预览 / 表情搜索等服务端会替用户访问外网 URL。以前是「先校验域名解析结果
 * 全是公网地址 → 再用 fetch 抓取」，但 fetch 内部会重新解析一次域名，攻击者可以用
 * DNS rebinding（第一次解析给公网 IP、第二次给 169.254.169.254 / 127.0.0.1）让服务器
 * 抓到内网 / 云元数据。这里用自定义 `lookup` 把连接钉死在「已校验过的公网 IP」上，
 * TLS 仍按域名校验证书（SNI 不变），两全其美。
 *
 * 只支持 GET；跳转由调用方手动处理（每一跳重新校验 + 重新钉扎）。
 */
import { lookup } from "node:dns/promises";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import type { IncomingMessage } from "node:http";
import { isIP } from "node:net";

export function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split(".").map(Number);
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part))) return true;
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a >= 224) return true;
  return false;
}

export function isPrivateIpv6(ip: string): boolean {
  const value = ip.toLowerCase();
  if (value === "::1" || value === "::") return true;
  if (value.startsWith("fc") || value.startsWith("fd")) return true;
  if (
    value.startsWith("fe8") ||
    value.startsWith("fe9") ||
    value.startsWith("fea") ||
    value.startsWith("feb")
  ) {
    return true;
  }
  // IPv4-mapped ::ffff:127.0.0.1
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(value);
  if (mapped) return isPrivateIpv4(mapped[1]);
  // 多播 / 未指定之外的 IPv6 特殊段：文档地址段 2001:db8::/32 也一并拒绝。
  if (value.startsWith("ff")) return true;
  if (value.startsWith("2001:db8")) return true;
  return false;
}

export function isPrivateAddress(ip: string): boolean {
  const version = isIP(ip);
  if (version === 4) return isPrivateIpv4(ip);
  if (version === 6) return isPrivateIpv6(ip);
  return true;
}

/**
 * 解析 host 并校验所有地址都是公网；返回可用 IP 列表（IP 字面量直接校验后返回）。
 * 解析失败 / 出现内网地址一律抛错（fail closed）。
 */
export async function resolvePublicAddresses(host: string): Promise<string[]> {
  if (isIP(host)) {
    if (isPrivateAddress(host)) throw new Error("不支持访问内网地址");
    return [host];
  }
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
  return addresses.map((item) => item.address);
}

export type PinnedFetchResult = {
  status: number;
  headers: IncomingMessage["headers"];
  body: Buffer;
};

export type PinnedFetchOptions = {
  maxBytes: number;
  timeoutMs: number;
  headers?: Record<string, string>;
};

/**
 * 单跳 GET：连接层的 DNS lookup 被替换成「只返回已经校验过的公网 IP」，
 * 因此无论攻击者之后如何改 DNS 记录，这次连接都只会落到校验时确认的公网地址。
 * 响应体超过 maxBytes 直接断开并报错；超时同样报错。
 */
export function pinnedGet(
  url: URL,
  options: PinnedFetchOptions,
): Promise<PinnedFetchResult> {
  return new Promise<PinnedFetchResult>((resolve, reject) => {
    let settled = false;
    const fail = (error: Error): void => {
      if (settled) return;
      settled = true;
      reject(error);
    };

    const requester = url.protocol === "https:" ? httpsRequest : httpRequest;
    const req = requester(
      url,
      {
        method: "GET",
        headers: options.headers ?? {},
        lookup: (hostname, _options, callback) => {
          resolvePublicAddresses(hostname).then(
            (addresses) =>
              callback(
                null,
                addresses.map((address) => ({
                  address,
                  family: isIP(address) as 4 | 6,
                })),
              ),
            (error: Error) => callback(error, []),
          );
        },
      },
      (res: IncomingMessage) => {
        if (settled) {
          res.destroy();
          return;
        }
        const status = res.statusCode ?? 0;
        const chunks: Buffer[] = [];
        let size = 0;
        let tooLarge = false;
        res.on("data", (chunk: Buffer) => {
          if (settled) return;
          size += chunk.length;
          if (size > options.maxBytes) {
            tooLarge = true;
            res.destroy();
            return;
          }
          chunks.push(Buffer.from(chunk));
        });
        res.on("end", () => {
          if (settled) return;
          if (tooLarge) {
            fail(new Error("内容过大"));
            return;
          }
          settled = true;
          resolve({ status, headers: res.headers, body: Buffer.concat(chunks) });
        });
        res.on("error", fail);
      },
    );
    req.setTimeout(options.timeoutMs, () => {
      req.destroy(new Error("抓取超时"));
    });
    req.on("error", (error: Error) => fail(error));
    req.end();
  });
}
