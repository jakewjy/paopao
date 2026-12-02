/**
 * PWA / 主屏幕图标的「内容版本号」。
 *
 * 为什么需要：图标、favicon、manifest 的 URL 一直是固定的
 * （/icons/icon-192.png、/icons/apple-touch-icon-180.png、/manifest.webmanifest）。
 * 换图标时这些文件的内容变了、URL 没变，而浏览器、iOS 主屏幕、CDN 都是按 URL
 * 缓存的 —— 结果就是「桌面版换了，手机端还是旧图标」（2026-11-12 换「双泡」后
 * iPhone 主屏幕仍是旧「心泡」，就是这个原因）。
 *
 * 做法：构建时把这几张图的字节算一个短哈希，注入到 /icons/*.png 与 manifest
 * 里的 URL 上（?v=<hash>）。图变了 → 哈希变 → URL 变 → 所有缓存层当新资源重取；
 * 图没变 → URL 不变 → 继续吃长缓存。服务端对带 ?v= 的资源给 immutable。
 *
 * 这里只负责「算版本号」；注入在 scripts/build.mjs 里做（index.html / manifest / sw.js）。
 */
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";

/** 构建时替换进模板的占位符（manifest / index.html / sw.js 共用）。 */
export const ICON_VERSION_TOKEN = "__PAOPAO_ICON_VERSION__";

/**
 * 参与版本号的文件，全部相对于 `app/public/`。
 * 顺序固定（按文件名排序）保证同样的字节永远算出同样的版本号。
 * 新增图标落点时**必须**加到这里（scripts/test-pwa-icons.mjs 会核对
 * `app/public/icons/` 下的每个文件都在清单里），否则换图不会换 URL。
 */
export const ICON_FILES = [
  "favicon.ico",
  "icons/apple-touch-icon-180.png",
  "icons/favicon-32.png",
  "icons/favicon-64.png",
  "icons/icon-192.png",
  "icons/icon-512.png",
  "icons/icon-maskable-512.png",
];

/**
 * 计算图标内容版本号（10 位十六进制）。
 *
 * @param {string} [root] 项目根目录，默认当前工作目录。
 * @param {string} [publicDir] 公共静态目录，默认 `<root>/app/public`（测试可传临时目录）。
 * @returns {Promise<string>}
 */
export async function computePwaIconVersion(root = process.cwd(), publicDir) {
  const dir = publicDir ?? path.join(root, "app", "public");
  const hash = createHash("sha256");
  for (const relative of ICON_FILES) {
    hash.update(relative);
    hash.update(await readFile(path.join(dir, relative)));
  }
  return hash.digest("hex").slice(0, 10);
}
