/**
 * 坐标 → 可读地点名（反查）。
 *
 * 朋友圈的「自动定位」分两步：浏览器/桌面端拿经纬度，服务端把经纬度换成
 * 地点名（例如「杭州市 · 西湖区」）。这里默认用 BigDataCloud 的公开反查
 * 接口（无需申请 key），配置 AMAP_KEY 后优先走高德 Web 服务，POI/道路名更准。
 *
 * 放在服务端代理而不是浏览器直连，有三个原因：
 * - 第三方 key 不下发到页面；
 * - 同一坐标可以缓存，反复打开发布框不用重复请求；
 * - 统一超时和失败兜底，网络不好时最多等几秒，不会拖住发布流程。
 *
 * 只返回地点文本，不落库经纬度；动态表仍然只保存 `location` 字符串。
 */

export type GeoSource = "amap" | "bigdatacloud";

export type GeoPlace = {
  label: string;
  city?: string;
  district?: string;
  country?: string;
  source: GeoSource;
};

export interface GeoProvider {
  reverse(latitude: number, longitude: number): Promise<GeoPlace>;
}

export class GeoError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GeoError";
  }
}

type FetchLike = (
  input: string,
  init?: { headers?: Record<string, string>; signal?: AbortSignal },
) => Promise<Response>;

const REQUEST_TIMEOUT_MS = 4500;
const CACHE_TTL_MS = 10 * 60 * 1000;
const CACHE_MAX = 400;
/** BigDataCloud 支持 zh-Hans，能避免「黃浦區」这类繁体回字。 */
const BIGDATACLOUD_URL = "https://api.bigdatacloud.net/data/reverse-geocode-client";
const AMAP_REGEO_URL = "https://restapi.amap.com/v3/geocode/regeo";

function cleanText(value: unknown): string {
  if (typeof value !== "string" && typeof value !== "number") return "";
  return String(value).replace(/\s+/g, " ").trim();
}

/** 省/市/区可能互相包含（「上海市」+「上海市黄浦区」），只保留信息量大的那个。 */
function joinPlace(first: string, second: string, separator = " · "): string {
  const a = cleanText(first);
  const b = cleanText(second);
  if (!a) return b;
  if (!b || a === b) return a;
  if (b.includes(a)) return b;
  if (a.includes(b)) return a;
  return `${a}${separator}${b}`;
}

async function fetchJson(
  fetchImpl: FetchLike,
  url: string,
  signal: AbortSignal,
): Promise<any> {
  let response: Response;
  try {
    response = await fetchImpl(url, {
      signal,
      headers: {
        Accept: "application/json",
        "User-Agent": "Paopao/0.1 (moments auto location)",
      },
    });
  } catch {
    throw new GeoError("定位服务暂时连不上");
  }
  if (!response.ok) {
    throw new GeoError(`定位服务返回 ${response.status}`);
  }
  try {
    return await response.json();
  } catch {
    throw new GeoError("定位服务返回格式不正确");
  }
}

async function reverseWithAmap(
  fetchImpl: FetchLike,
  key: string,
  latitude: number,
  longitude: number,
  signal: AbortSignal,
): Promise<GeoPlace> {
  const url = new URL(AMAP_REGEO_URL);
  url.searchParams.set("key", key);
  // 高德要求「经度,纬度」的顺序。
  url.searchParams.set("location", `${longitude.toFixed(6)},${latitude.toFixed(6)}`);
  url.searchParams.set("extensions", "base");
  url.searchParams.set("radius", "1000");
  url.searchParams.set("output", "JSON");
  const data = await fetchJson(fetchImpl, url.toString(), signal);
  if (String(data?.status ?? "") !== "1") {
    throw new GeoError(cleanText(data?.info) || "高德反查失败");
  }
  const regeocode = data?.regeocode ?? {};
  const component = regeocode?.addressComponent ?? {};
  const city = cleanText(component.city) || cleanText(component.province);
  const district = cleanText(component.district);
  // formatted_address 通常带街道/POI，比省市区更接近微信的「所在位置」。
  const label =
    cleanText(regeocode?.formatted_address) ||
    joinPlace(city, district) ||
    cleanText(component.province);
  if (!label) throw new GeoError("高德没有返回地点");
  return {
    label,
    city: city || undefined,
    district: district || undefined,
    country: cleanText(component.country) || undefined,
    source: "amap",
  };
}

async function reverseWithBigDataCloud(
  fetchImpl: FetchLike,
  latitude: number,
  longitude: number,
  signal: AbortSignal,
): Promise<GeoPlace> {
  const url = new URL(BIGDATACLOUD_URL);
  url.searchParams.set("latitude", String(latitude));
  url.searchParams.set("longitude", String(longitude));
  url.searchParams.set("localityLanguage", "zh-Hans");
  const data = await fetchJson(fetchImpl, url.toString(), signal);
  const city = cleanText(data?.city) || cleanText(data?.principalSubdivision);
  const district = cleanText(data?.locality);
  const country = cleanText(data?.countryName);
  const label = joinPlace(city, district) || country;
  if (!label) throw new GeoError("没有解析出地点");
  return {
    label,
    city: city || undefined,
    district: district || undefined,
    country: country || undefined,
    source: "bigdatacloud",
  };
}

export function isValidCoordinate(latitude: number, longitude: number): boolean {
  return (
    Number.isFinite(latitude) &&
    Number.isFinite(longitude) &&
    Math.abs(latitude) <= 90 &&
    Math.abs(longitude) <= 180
  );
}

export function createGeoProvider(options: {
  /** 高德 Web 服务 key；不配置时只走免费接口。 */
  amapKey?: string;
  fetchImpl?: FetchLike;
  timeoutMs?: number;
} = {}): GeoProvider {
  const fetchImpl: FetchLike = options.fetchImpl ?? fetch;
  const amapKey = (options.amapKey ?? process.env.AMAP_KEY ?? "").trim();
  const timeoutMs = options.timeoutMs ?? REQUEST_TIMEOUT_MS;
  const cache = new Map<string, { at: number; place: GeoPlace }>();

  const remember = (key: string, place: GeoPlace): GeoPlace => {
    cache.set(key, { at: Date.now(), place });
    if (cache.size > CACHE_MAX) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) cache.delete(oldest);
    }
    return place;
  };

  const withTimeout = async <T>(
    run: (signal: AbortSignal) => Promise<T>,
  ): Promise<T> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await run(controller.signal);
    } finally {
      clearTimeout(timer);
    }
  };

  return {
    async reverse(latitude, longitude) {
      if (!isValidCoordinate(latitude, longitude)) {
        throw new GeoError("坐标不正确");
      }
      // 约 100 米一个缓存格：同一栋楼/同一个街区复用结果。
      const key = `${latitude.toFixed(3)},${longitude.toFixed(3)}`;
      const hit = cache.get(key);
      if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.place;
      if (hit) cache.delete(key);

      let lastError: unknown = null;
      if (amapKey) {
        try {
          const place = await withTimeout((signal) =>
            reverseWithAmap(fetchImpl, amapKey, latitude, longitude, signal),
          );
          return remember(key, place);
        } catch (error) {
          // key 失效、额度用完或网络抖动时，继续用免费接口兜底。
          lastError = error;
        }
      }
      try {
        const place = await withTimeout((signal) =>
          reverseWithBigDataCloud(fetchImpl, latitude, longitude, signal),
        );
        return remember(key, place);
      } catch (error) {
        lastError = error;
      }
      throw lastError instanceof GeoError
        ? lastError
        : new GeoError("暂时无法识别这个位置");
    },
  };
}
