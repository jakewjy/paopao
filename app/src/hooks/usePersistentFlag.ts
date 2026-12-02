import { useCallback, useEffect, useState } from "react";

const PREFIX = "paopao:";

/**
 * 界面上的“开/关”偏好（侧栏、信息栏折叠等）。
 *
 * 和通知偏好一样只存在本机：换设备时按默认展开，避免在小屏上突然丢失导航。
 * localStorage 在隐私模式/被禁用时会抛错，所以读写都要兜底。
 */
export function readPersistentFlag(key: string, fallback = false): boolean {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    if (raw === "1") return true;
    if (raw === "0") return false;
  } catch {
    // 读不到就按默认值来。
  }
  return fallback;
}

export function writePersistentFlag(key: string, value: boolean): void {
  try {
    localStorage.setItem(PREFIX + key, value ? "1" : "0");
  } catch {
    // 存储不可用时只在本次会话里生效。
  }
}

export function usePersistentFlag(key: string, fallback = false) {
  const [value, setValue] = useState(() => readPersistentFlag(key, fallback));

  useEffect(() => {
    writePersistentFlag(key, value);
  }, [key, value]);

  const toggle = useCallback(() => setValue((previous) => !previous), []);

  return [value, toggle, setValue] as const;
}
