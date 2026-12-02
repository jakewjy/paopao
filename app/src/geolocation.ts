import { reverseGeocode } from "./api.ts";
import type { GeoPlace } from "./types.ts";

/**
 * 朋友圈自动定位：浏览器拿经纬度，服务端换成地点名。
 *
 * 这里不缓存坐标，也不把经纬度写进 localStorage；发出去的只有最终的地点
 * 文本。定位失败时退回坐标文本，用户仍然可以手动改或清空。
 */

export type Coordinates = {
  latitude: number;
  longitude: number;
  accuracy: number;
};

export type LocateFailureReason =
  | "unsupported"
  | "insecure"
  | "denied"
  | "unavailable"
  | "timeout";

export class LocateError extends Error {
  reason: LocateFailureReason;

  constructor(reason: LocateFailureReason, message: string) {
    super(message);
    this.name = "LocateError";
    this.reason = reason;
  }
}

const POSITION_TIMEOUT_MS = 12_000;

export type GeolocationSupport =
  | { ok: true }
  | { ok: false; reason: "unsupported" | "insecure"; message: string };

/** 先判断环境：HTTP 局域网地址下浏览器会直接禁用定位，提前说清楚比一直转圈好。 */
export function checkGeolocationSupport(): GeolocationSupport {
  if (typeof navigator === "undefined" || !navigator.geolocation) {
    return {
      ok: false,
      reason: "unsupported",
      message: "当前环境不支持自动定位，请手动填写所在位置",
    };
  }
  if (typeof window !== "undefined" && window.isSecureContext === false) {
    return {
      ok: false,
      reason: "insecure",
      message:
        "当前是 HTTP 地址，浏览器不允许定位；用桌面版或 HTTPS 打开后可自动定位，也可以手动填写",
    };
  }
  return { ok: true };
}

function mapPositionError(error: GeolocationPositionError): LocateError {
  if (error.code === error.PERMISSION_DENIED) {
    return new LocateError(
      "denied",
      "定位权限未开启，请在系统设置里允许定位，或手动填写所在位置",
    );
  }
  if (error.code === error.POSITION_UNAVAILABLE) {
    return new LocateError(
      "unavailable",
      "暂时获取不到位置，请检查网络后重试，或手动填写",
    );
  }
  return new LocateError("timeout", "定位超时，请重试或手动填写");
}

export function requestCoordinates(): Promise<Coordinates> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (action: () => void) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      action();
    };
    const timer = window.setTimeout(
      () =>
        finish(() =>
          reject(new LocateError("timeout", "定位超时，请重试或手动填写")),
        ),
      POSITION_TIMEOUT_MS + 800,
    );
    try {
      navigator.geolocation.getCurrentPosition(
        (position) =>
          finish(() =>
            resolve({
              latitude: position.coords.latitude,
              longitude: position.coords.longitude,
              accuracy: position.coords.accuracy,
            }),
          ),
        (error) => finish(() => reject(mapPositionError(error))),
        {
          // 朋友圈位置只需要到街区/区县，不用高精度；
          // 允许复用 1 分钟内的缓存位置，打开弹窗时更快。
          enableHighAccuracy: false,
          timeout: POSITION_TIMEOUT_MS,
          maximumAge: 60_000,
        },
      );
    } catch {
      finish(() =>
        reject(
          new LocateError("unavailable", "当前环境无法使用定位，请手动填写"),
        ),
      );
    }
  });
}

export function formatCoordinates({ latitude, longitude }: Coordinates): string {
  return `${latitude.toFixed(4)}, ${longitude.toFixed(4)}`;
}

export type ResolvedLocation = {
  label: string;
  /** 反查服务不可用、只能退回坐标文本时为 null。 */
  place: GeoPlace | null;
};

export async function resolveLocation(
  coordinates: Coordinates,
): Promise<ResolvedLocation> {
  try {
    const place = await reverseGeocode(
      coordinates.latitude,
      coordinates.longitude,
    );
    const label = place.label.trim();
    if (!label) throw new Error("empty label");
    return { label, place };
  } catch {
    return { label: formatCoordinates(coordinates), place: null };
  }
}
