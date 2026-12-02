import { useSyncExternalStore } from "react";
import { getDeviceSnapshot, subscribeDevice } from "../device.ts";

/**
 * 订阅设备识别结果。视口、横竖屏、触控方式、软键盘状态变化时组件会重渲染。
 *
 * 识别本身在 `device.ts` 里做，这里只是 React 绑定；不要在组件里再写
 * `window.innerWidth >= 920` 或第二份 `matchMedia`。
 */
export function useDevice() {
  return useSyncExternalStore(
    subscribeDevice,
    getDeviceSnapshot,
    getDeviceSnapshot,
  );
}
