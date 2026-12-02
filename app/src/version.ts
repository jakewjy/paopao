/**
 * 前端构建版本号，由 scripts/build.mjs 通过 esbuild define 注入。
 * 开发/未注入时退化成 "dev"（此时不会触发更新提示）。
 */
declare const __BUILD_ID__: string;

export const BUILD_ID: string =
  typeof __BUILD_ID__ === "string" && __BUILD_ID__ ? __BUILD_ID__ : "dev";

/**
 * 向服务端询问当前部署的版本号。失败时返回 null（例如离线或旧服务端），
 * 调用方应当把它当成「暂时判断不了」，不要提示更新。
 */
export async function fetchServerBuildId(): Promise<string | null> {
  try {
    const response = await fetch("/api/version", { cache: "no-store" });
    if (!response.ok) return null;
    const data = (await response.json()) as { id?: unknown };
    return typeof data.id === "string" && data.id ? data.id : null;
  } catch {
    return null;
  }
}
