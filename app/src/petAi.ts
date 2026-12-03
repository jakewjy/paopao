/**
 * 3D 桌宠接 AI：把 pet-widget.js 的 customResponder 挂到 /api/ai/pet/chat。
 *
 * 分工：
 * - 本地命令（几点 / 换皮肤 / 跳一下…）由桌宠自己处理，零延迟、断网也能用；
 * - 没命中命令的闲聊才来这里，服务端用平台免费接口回一句短的，偶尔反问；
 * - 请求失败一律返回 null，让桌宠回落到本地兜底话术，不把错误弹给用户。
 */
import { ApiError, request } from "./api.ts";

type PetTurn = { role: "user" | "assistant"; content: string };

type PetResponderResult = { text: string; action?: string; open?: boolean } | null;

type Pet3dApi = {
  setResponder: (fn: (text: string) => Promise<PetResponderResult>) => void;
  readonly current?: { slug: string; name: string };
};

declare global {
  interface Window {
    PAOPAO_PET3D?: Pet3dApi;
  }
}

/** 服务端最多吃 8 条历史，这里多发一条也会被截掉，不如本地就裁好。 */
const HISTORY_LIMIT = 8;

function makeResponder(api: Pet3dApi) {
  let slug = "";
  let history: PetTurn[] = [];

  return async (text: string): Promise<PetResponderResult> => {
    const current = api.current;
    const nextSlug = current?.slug ?? "";
    // 换皮肤就换了个角色，旧对话不要串味。
    if (nextSlug !== slug) {
      slug = nextSlug;
      history = [];
    }
    const trimmed = String(text ?? "").trim();
    if (!trimmed) return null;

    try {
      const result = await request<{ reply?: string }>("/api/ai/pet/chat", {
        method: "POST",
        body: JSON.stringify({
          text: trimmed,
          history,
          character: { slug: nextSlug },
        }),
        timeoutMs: 26_000,
      });
      const reply = String(result?.reply ?? "").trim();
      if (!reply) return null;
      const next: PetTurn[] = [
        ...history,
        { role: "user", content: trimmed },
        { role: "assistant", content: reply },
      ];
      history = next.slice(-HISTORY_LIMIT);
      return { text: reply };
    } catch (error) {
      if (error instanceof ApiError) {
        if (error.status === 429) {
          return { text: "聊得有点快，让我喘口气，一分钟后再来～" };
        }
        // 401（没登录）/ 503（免费接口都在忙）：静默降级成本地回复。
      }
      return null;
    }
  };
}

/**
 * 桌宠脚本是独立 <script>，可能比主包晚执行；这里轮询等它就绪再挂钩子。
 * 只挂一次，重复调用无副作用。
 */
export function initPetAi(): void {
  let installed = false;
  const install = () => {
    const api = window.PAOPAO_PET3D;
    if (!api || typeof api.setResponder !== "function") return false;
    api.setResponder(makeResponder(api));
    installed = true;
    return true;
  };
  if (install()) return;
  let tries = 0;
  const timer = window.setInterval(() => {
    tries += 1;
    if (installed || install() || tries >= 60) window.clearInterval(timer);
  }, 500);
}
