/**
 * 预览页面的打包脚本：只服务「氧惢生日快乐」聊天特效的看片，
 * 产物在 preview/birthday-cake/dist/（preview.js + preview.css）。
 *
 * 预览页直接 import 真实组件（app/src/components/BirthdayCake.tsx）和
 * 真实样式（app/src/birthdayCake.css），不做第二套复刻实现，
 * 保证「预览里看到的」就是「聊天里会播放的」。
 *
 * Usage（仓库根目录）：
 *   node scripts/build-birthday-preview.mjs
 */
import { build } from "esbuild";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";

const root = process.cwd();
const entry = path.join(root, "preview/birthday-cake/preview.tsx");
const outdir = path.join(root, "preview/birthday-cake/dist");
const htmlPath = path.join(root, "preview/birthday-cake/index.html");

await build({
  entryPoints: [entry],
  outdir,
  absWorkingDir: root,
  bundle: true,
  format: "esm",
  platform: "browser",
  target: "es2022",
  jsx: "automatic",
  minify: false,
  sourcemap: false,
  loader: { ".css": "css" },
  define: { "process.env.NODE_ENV": '"production"' },
  logLevel: "info",
});

/**
 * 再生成一份「双击就能看」的单文件版本：JS / CSS 全部内联进 HTML，
 * 避开 file:// 下 ES module 的跨域限制，不需要起本地服务器。
 * 内容仍然是上面这份真实组件构建产物，不是第二套实现。
 */
const [html, js, css] = await Promise.all([
  readFile(htmlPath, "utf8"),
  readFile(path.join(outdir, "preview.js"), "utf8"),
  readFile(path.join(outdir, "preview.css"), "utf8"),
]);
// 内联脚本里不能出现 </script>（包括字符串里），按打包器惯例转义斜杠。
const safeJs = js.replace(/<\/script/gi, "<\\/script");
// 注意：替换值必须用函数形式，否则 JS 里的 `$&` / `$'` 会被 String.replace
// 当成「插入匹配内容」的特殊占位符（React 压缩代码里正好有 `$&`）。
const standalone = html
  .replace(
    '<link rel="stylesheet" href="./dist/preview.css" />',
    () => `<style>\n${css}\n</style>`,
  )
  .replace(
    '<script type="module" src="./dist/preview.js"></script>',
    () => `<script type="module">\n${safeJs}\n</script>`,
  );
await writeFile(path.join(root, "preview/birthday-cake/preview.html"), standalone);

console.log("birthday preview built →", path.relative(root, outdir));
console.log(
  "standalone preview →",
  path.relative(root, path.join(root, "preview/birthday-cake/preview.html")),
);
