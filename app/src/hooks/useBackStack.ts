/**
 * React 绑定层：把 App / Modal 的「当前有哪些层打开」同步到 navHistory 的返回栈。
 *
 * 两种用法：
 * 1. `useBackStack([{ id, active, close }])` —— App 用，一次性注册所有 App state
 *    驱动的层（整页视图 / 单栏聊天 / 搜索面板 / 关系抽屉 / 情侣证书）。
 *    这些层的顺序 = 数组顺序（越靠后越靠上），同一帧内打开时按顺序压栈。
 * 2. `useNavLayer(active, close)` —— Modal 用，一个弹窗一层。
 *
 * 关键点：close 必须永远调用「最新一次 render 的闭包」，否则会拿到过期 state
 * （比如 moments 里又点开了某人的个人朋友圈，返回要回信息流而不是关掉整页）。
 */
import { useEffect, useRef } from "react";
import {
  installNavHistory,
  pushNavLayer,
  releaseNavLayer,
  type NavLayerHandle,
} from "../navHistory.ts";

export type BackLayerSpec = {
  /** 稳定 id，跨 render 不变。 */
  id: string;
  /** 这一层当前是否打开。 */
  active: boolean;
  /** 关掉这一层（幂等：重复调用不应出错）。 */
  close: () => void;
};

/**
 * 把 `specs` 里 active 的层同步到返回栈。
 *
 * 为什么用 diff 而不是「每次 render 全量 push」：返回栈要一条 history 记录对应
 * 一层，全量重建会让「打开弹窗 → 输入 → 重渲染」把历史刷爆，主动关闭时也会
 * 连 back() 好几次。
 */
export function useBackStack(specs: BackLayerSpec[]): void {
  const handlesRef = useRef(new Map<string, NavLayerHandle>());
  const closeRef = useRef(new Map<string, () => void>());
  closeRef.current = new Map(specs.map((spec) => [spec.id, spec.close]));
  // 只依赖「哪些层开着」：close 闭包通过 ref 取最新，不触发历史重建。
  const signature = specs.map((spec) => `${spec.id}:${spec.active ? 1 : 0}`).join("|");

  useEffect(() => {
    installNavHistory();
  }, []);

  useEffect(() => {
    const handles = handlesRef.current;
    // 先释放本次不再活跃的层。倒序释放：栈是 LIFO，先摘上层的，历史回收顺序才对。
    for (let index = specs.length - 1; index >= 0; index -= 1) {
      const spec = specs[index];
      if (spec.active) continue;
      const handle = handles.get(spec.id);
      if (handle) {
        handles.delete(spec.id);
        releaseNavLayer(handle);
      }
    }
    // 再压入本次新打开的层，顺序与 specs 一致（靠后的在上）。
    for (const spec of specs) {
      if (!spec.active || handles.has(spec.id)) continue;
      const id = spec.id;
      const handle = pushNavLayer(() => closeRef.current.get(id)?.(), id);
      if (handle) handles.set(id, handle);
    }
    // `specs` 每帧都是新数组，不能进依赖；signature 覆盖 active 变化，close 由 ref 兜住。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature]);

  // 卸载（退出登录 / 切账号导致 App 重新挂载）时把还开着的层摘掉，别把历史留给下一个界面。
  useEffect(() => {
    const handles = handlesRef.current;
    return () => {
      for (const handle of handles.values()) releaseNavLayer(handle);
      handles.clear();
    };
  }, []);
}

/**
 * 单个层的注册（Modal 用）。`close` 同样走 ref，避免过期闭包。
 * 重复 open/close（同一个弹窗反复打开）不会重复 push：effect 只在 active 翻转时跑。
 */
export function useNavLayer(active: boolean, close: () => void, id = "layer"): void {
  const closeRef = useRef(close);
  closeRef.current = close;
  const handleRef = useRef<NavLayerHandle | null>(null);

  useEffect(() => {
    installNavHistory();
  }, []);

  useEffect(() => {
    if (!active) return;
    handleRef.current = pushNavLayer(() => closeRef.current(), id);
    return () => {
      const handle = handleRef.current;
      handleRef.current = null;
      releaseNavLayer(handle);
    };
  }, [active, id]);
}
