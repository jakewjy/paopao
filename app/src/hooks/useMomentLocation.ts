import { useCallback, useEffect, useRef, useState } from "react";
import {
  checkGeolocationSupport,
  LocateError,
  requestCoordinates,
  resolveLocation,
} from "../geolocation.ts";

/**
 * 「发朋友圈」里的位置输入 + 自动定位状态。
 *
 * 行为约定：
 * - 每次打开发布框自动定位一次；用户已经写/改过位置时不再覆盖；
 * - 点「重新定位」才强制覆盖；
 * - 定位失败不清空用户内容，只给一行可操作的提示；
 * - 关闭弹窗或用户开始编辑后，迟到的定位结果直接丢弃。
 */

export type MomentLocationStatus = "idle" | "locating" | "located" | "failed";

export type MomentLocationController = {
  value: string;
  status: MomentLocationStatus;
  hint: string | null;
  /** 当前文本来自自动定位（用户改过就变 false）。 */
  automatic: boolean;
  /** 失败后重试可能有用；权限/环境问题不显示「重试」。 */
  retryable: boolean;
  setValue: (next: string) => void;
  clear: () => void;
  locate: (options?: { force?: boolean }) => void;
  reset: () => void;
};

type Options = {
  /** 发布框是否打开；关闭时取消在途定位。 */
  active: boolean;
  maxLength: number;
};

export function useMomentLocation({
  active,
  maxLength,
}: Options): MomentLocationController {
  const [value, setValueState] = useState("");
  const [status, setStatus] = useState<MomentLocationStatus>("idle");
  const [hint, setHint] = useState<string | null>(null);
  const [automatic, setAutomatic] = useState(false);
  const [retryable, setRetryable] = useState(false);
  const valueRef = useRef("");
  const editedRef = useRef(false);
  const locatingRef = useRef(false);
  const requestRef = useRef(0);
  const activeRef = useRef(active);
  activeRef.current = active;

  const applyValue = useCallback((next: string) => {
    const trimmed = [...next].slice(0, maxLength).join("");
    valueRef.current = trimmed;
    setValueState(trimmed);
  }, [maxLength]);

  const reset = useCallback(() => {
    requestRef.current += 1;
    locatingRef.current = false;
    editedRef.current = false;
    valueRef.current = "";
    setValueState("");
    setStatus("idle");
    setHint(null);
    setAutomatic(false);
    setRetryable(false);
  }, []);

  /** 用户手动输入：改过之后自动定位不再覆盖。 */
  const setValue = useCallback(
    (next: string) => {
      editedRef.current = true;
      // 正在定位时用户开始输入，说明他不想等了，迟到的结果不要盖回来。
      requestRef.current += 1;
      locatingRef.current = false;
      applyValue(next);
      setStatus("idle");
      setHint(null);
      setAutomatic(false);
      setRetryable(false);
    },
    [applyValue],
  );

  const clear = useCallback(() => {
    editedRef.current = true;
    requestRef.current += 1;
    locatingRef.current = false;
    applyValue("");
    setStatus("idle");
    setHint(null);
    setAutomatic(false);
    setRetryable(false);
  }, [applyValue]);

  const locate = useCallback(
    async (options?: { force?: boolean }) => {
      if (!activeRef.current || locatingRef.current) return;
      // 自动定位只在位置还是空的时候写；用户填过就不打扰。
      if (!options?.force && (editedRef.current || valueRef.current.trim())) {
        return;
      }
      const support = checkGeolocationSupport();
      if (!support.ok) {
        setStatus("failed");
        setHint(support.message);
        setAutomatic(false);
        setRetryable(false);
        return;
      }

      const token = requestRef.current + 1;
      requestRef.current = token;
      locatingRef.current = true;
      setStatus("locating");
      setHint("正在获取你的位置…");
      setAutomatic(false);
      setRetryable(false);
      try {
        const coordinates = await requestCoordinates();
        if (requestRef.current !== token || !activeRef.current) return;
        setHint("正在识别地点…");
        const resolved = await resolveLocation(coordinates);
        if (requestRef.current !== token || !activeRef.current) return;
        applyValue(resolved.label);
        setStatus("located");
        setAutomatic(Boolean(resolved.place));
        setHint(
          resolved.place
            ? "已自动定位，可修改或清除"
            : "没能识别地点名称，已填入坐标，可手动修改",
        );
        setRetryable(!resolved.place);
      } catch (error) {
        if (requestRef.current !== token || !activeRef.current) return;
        const failure =
          error instanceof LocateError
            ? error
            : new LocateError("unavailable", "定位失败，请手动填写所在位置");
        setStatus("failed");
        setHint(failure.message);
        setAutomatic(false);
        setRetryable(
          failure.reason === "timeout" || failure.reason === "unavailable",
        );
      } finally {
        if (requestRef.current === token) locatingRef.current = false;
      }
    },
    [applyValue],
  );

  useEffect(() => {
    if (!active) {
      // 关闭弹窗：作废在途请求，避免关掉后还往输入框里写。
      requestRef.current += 1;
      locatingRef.current = false;
      return;
    }
    reset();
    // 等弹窗动画结束再问系统权限，权限提示框不会和弹窗同时弹。
    const timer = window.setTimeout(() => void locate(), 320);
    return () => {
      window.clearTimeout(timer);
      requestRef.current += 1;
      locatingRef.current = false;
    };
  }, [active, locate, reset]);

  return {
    value,
    status,
    hint,
    automatic,
    retryable,
    setValue,
    clear,
    locate: (options) => void locate(options),
    reset,
  };
}
