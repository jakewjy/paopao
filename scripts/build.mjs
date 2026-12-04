import { build, context } from "esbuild";
import { cp, mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { promisify } from "node:util";
import {
  brotliCompress as brotliCompressCb,
  constants as zlibConstants,
  gzip as gzipCb,
} from "node:zlib";
import {
  ICON_VERSION_TOKEN,
  computePwaIconVersion,
} from "./pwa-icon-version.mjs";

const brotliCompress = promisify(brotliCompressCb);
const gzipCompress = promisify(gzipCb);

const root = process.cwd();
// 默认仍然输出到 dist/；并行开发时用 BUILD_OUT 指到各自的预览目录，互不覆盖。
const outdir = path.resolve(root, process.env.BUILD_OUT ?? "dist");
const assets = path.join(outdir, "assets");
const watch = process.argv.includes("--watch");
const production = !watch;

/**
 * 每次构建生成一个新的版本号：
 * - 写进 index.html 的 `?v=`，让以前缓存过 app.js 的浏览器换一个新 URL 重新拉取；
 * - 编译进客户端（__BUILD_ID__），和 /api/version 对比后提示用户刷新，
 *   解决「页面开着不动、一直跑旧代码」的问题。
 */
const buildId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

/** 只有文本资源值得压缩；图片/字体本身已经是压缩格式。 */
const COMPRESSIBLE = /\.(?:js|css|html|json|svg|txt|map)$/i;

/**
 * 构建时预压缩：登录页首屏 JS/CSS 约 580KB，Brotli 后约 110KB、Gzip 后约 130KB。
 * 手机网络下这是登录页从「一直转圈」到「秒开」的关键。
 * 预压缩放在磁盘上，服务端静态响应直接读 `.br` / `.gz`，不占每次请求的 CPU。
 */
async function writeCompressed(filePath, source) {
  const [brotli, gzip] = await Promise.all([
    brotliCompress(source, {
      params: {
        [zlibConstants.BROTLI_PARAM_QUALITY]: production ? 11 : 6,
        [zlibConstants.BROTLI_PARAM_SIZE_HINT]: source.length,
      },
    }),
    gzipCompress(source, { level: production ? 9 : 6 }),
  ]);
  // 太小的文件压完反而更大，跳过即可，服务端会自动回退到原文件。
  if (brotli.length < source.length) {
    await writeFile(`${filePath}.br`, brotli);
  }
  if (gzip.length < source.length) {
    await writeFile(`${filePath}.gz`, gzip);
  }
}

/** 压缩 dist/assets 下新增或改动过的文件；已是最新的跳过，watch 重建更快。 */
async function precompressAssets() {
  let entries;
  try {
    entries = await readdir(assets, { withFileTypes: true });
  } catch {
    return;
  }
  await Promise.all(
    entries
      .filter((entry) => entry.isFile() && COMPRESSIBLE.test(entry.name))
      .map(async (entry) => {
        const filePath = path.join(assets, entry.name);
        try {
          const [sourceStat, brStat, gzStat] = await Promise.all([
            stat(filePath),
            stat(`${filePath}.br`).catch(() => null),
            stat(`${filePath}.gz`).catch(() => null),
          ]);
          if (
            brStat &&
            gzStat &&
            brStat.mtimeMs >= sourceStat.mtimeMs &&
            gzStat.mtimeMs >= sourceStat.mtimeMs
          ) {
            return;
          }
          await writeCompressed(filePath, await readFile(filePath));
        } catch (error) {
          console.warn(`跳过压缩 ${entry.name}: ${error.message}`);
        }
      }),
  );
}

/**
 * 首屏依赖的共享 chunk 用 `<link rel="modulepreload">` 提前拉。
 *
 * 入口 app.js 是 ESM，它静态 import 的几个共享 chunk 要等 app.js 下载并解析完
 * 才开始请求；跨境链路上这一个 RTT 就是 0.5–0.9s。构建时从产物里读出这些
 * import，写进 index.html 的 preload 提示，浏览器就会和 app.js 并行下载。
 */
async function modulePreloads() {
  try {
    const entry = await readFile(path.join(assets, "app.js"), "utf8");
    const names = new Set();
    for (const match of entry.matchAll(/from\s*"(\.\/[^"]+\.js)"/g)) {
      names.add(match[1]);
    }
    for (const match of entry.matchAll(/import\s*"(\.\/[^"]+\.js)"/g)) {
      names.add(match[1]);
    }
    return [...names].map((name) => `/assets/${name.slice(2)}`);
  } catch {
    // watch 模式下第一次写 HTML 时产物可能还没生成，就当没有 preload。
    return [];
  }
}

/**
 * 登录成功后要用的「聊天主包」是动态 import 的，它自己还有几个静态依赖 chunk。
 * 这些依赖要等主包下载并解析完才发请求 —— 在跨境链路上又白等一个 RTT。
 * 构建时把它们找出来，用低优先级 modulepreload 提前放进模块表（5~10KB），
 * 点「进入泡泡」时直接命中，不再多一跳。
 */
async function chatDependencyPreloads() {
  try {
    const entry = await readFile(path.join(assets, "app.js"), "utf8");
    const dynamicImports = [
      ...entry.matchAll(/import\("(\.\/chunk-[^"]+\.js)"\)/g),
    ].map((match) => match[1]);
    const hrefs = new Set();
    for (const name of dynamicImports) {
      const file = path.join(assets, name.slice(2));
      const fileStat = await stat(file);
      // 只挑聊天主包这种大 chunk；小 chunk 不值得和登录页首屏抢带宽。
      if (fileStat.size < 300 * 1024) continue;
      const chunk = await readFile(file, "utf8");
      for (const match of chunk.matchAll(/from\s*"(\.\/[^"]+\.js)"/g)) {
        hrefs.add(`/assets/${match[1].slice(2)}`);
      }
    }
    return [...hrefs];
  } catch {
    return [];
  }
}

/**
 * app/public/ 是原样搬到站点根目录的静态文件：PWA 的 manifest、Service Worker、
 * 主屏幕图标。它们不需要经过 esbuild，也不能被版本号改名（/sw.js 必须固定路径），
 * 所以单独复制；build --watch 每次重建都同步一遍，改 manifest 不用重启。
 */
async function copyPublic() {
  try {
    await cp(path.join(root, "app/public"), outdir, { recursive: true, force: true });
    // miara 的 4096 原始贴图已被 2048 缩图取代（model3.json 只引用 .2048），
    // 不进产物：单张 13MB，纯浪费流量。
    await rm(path.join(outdir, "paopao-avatar/live2d/miara/miara_pro_t03.4096"), { recursive: true, force: true });
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}

/**
 * 校验模板里真实的图标 URL 都带 `?v=<占位>`。
 *
 * 不能只检查 `source.includes(占位符)`：注释里出现同样的字样也会让守卫失效。
 * 2026-11-12 的独立验证就复现过「只删真实 URL 的占位、保留注释占位 → 构建仍成功、
 * 产物退回固定 URL」——那等于原事故（手机端永远是旧图标）静默复发。
 */
function assertTemplateVersioned(name, source) {
  if (name === "manifest.webmanifest") {
    let manifest;
    try {
      manifest = JSON.parse(source);
    } catch (error) {
      throw new Error(`manifest.webmanifest 不是合法 JSON：${error.message}`);
    }
    const icons = Array.isArray(manifest.icons) ? manifest.icons : [];
    if (icons.length === 0) {
      throw new Error("manifest.webmanifest 没有 icons：PWA 安装后会没有图标");
    }
    for (const icon of icons) {
      if (
        typeof icon.src !== "string" ||
        !icon.src.endsWith(`?v=${ICON_VERSION_TOKEN}`)
      ) {
        throw new Error(
          `manifest.webmanifest 的图标 ${icon.src ?? "(缺 src)"} 没带版本占位：换图标后 URL 不变，手机端会继续用旧图标`,
        );
      }
    }
    return;
  }
  if (name === "sw.js") {
    for (const required of [
      "icon-192.png",
      "favicon-32.png",
    ]) {
      if (!source.includes(`${required}?v=${ICON_VERSION_TOKEN}`)) {
        throw new Error(
          `sw.js 的 ${required} 没带版本占位：推送通知会一直显示旧图标`,
        );
      }
    }
  }
}

/**
 * 把图标内容版本号注入到 manifest / sw.js 的固定 URL 上。
 *
 * 图标文件名固定（/icons/icon-192.png），换图时 URL 不变，浏览器 / iOS 主屏幕 /
 * CDN 都会继续用旧字节。这里把 `?v=<内容哈希>` 写进 manifest 的 icons、sw.js
 * 推送通知的 icon / badge —— 图一变 URL 就变，缓存层才会重新取。
 * index.html 里的 favicon / apple-touch-icon 在 writeHtml 里用同一个版本号注入。
 *
 * 模板缺占位符时直接让构建失败：宁可构建报错，也不要在换图标后悄悄给旧 URL。
 */
async function injectIconVersion() {
  const version = await computePwaIconVersion(root);
  for (const name of ["manifest.webmanifest", "sw.js"]) {
    const file = path.join(outdir, name);
    let source;
    try {
      source = await readFile(file, "utf8");
    } catch {
      continue;
    }
    assertTemplateVersioned(name, source);
    const stamped = source.split(ICON_VERSION_TOKEN).join(version);
    if (stamped === source) {
      // 已经注入过（watch 增量重建 / 重复调用）就跳过。
      continue;
    }
    await writeFile(file, stamped);
    if (COMPRESSIBLE.test(name)) {
      // 预压缩文件是上一版字节的压缩结果，必须一起重建，否则服务端会优先发旧 .br / .gz。
      await rm(`${file}.br`, { force: true });
      await rm(`${file}.gz`, { force: true });
      await writeCompressed(file, Buffer.from(stamped));
    }
  }
  return version;
}

const precompressPlugin = {
  name: "precompress",
  setup(build) {
    build.onEnd(async (result) => {
      if (result.errors.length > 0) return;
      await copyPublic();
      await injectIconVersion();
      await precompressAssets();
      // watch 模式下也要重写 index.html：否则改完图标（或其它源码）后
      // manifest / sw.js 已是新版本号，HTML 里的 favicon / apple-touch-icon
      // 还停在旧的 —— 之前 writeHtml 只在 watch 启动时跑过一次。
      if (watch) await writeHtml();
    });
  },
};

// 只改了样式/组件、想原地重打一次时，SKIP_CLEAN=1 可跳过清空 dist
// （否则每次都要重删 70+ 个产物体，在受限环境里会被批量删除保护拦下）。
if (!process.env.SKIP_CLEAN) await rm(outdir, { recursive: true, force: true });
await mkdir(assets, { recursive: true });

const options = {
  entryPoints: [path.join(root, "app/src/main.tsx")],
  bundle: true,
  outdir: assets,
  entryNames: "app",
  assetNames: "[name]-[hash]",
  chunkNames: "chunk-[hash]",
  format: "esm",
  // 按需拆包：文件预览（jszip + docx-preview 约 170KB）这类只有打开时才用的
  // 依赖不要塞进首屏，手机登录/首屏能少下载一大截。
  splitting: true,
  target: ["es2020"],
  jsx: "automatic",
  minify: production,
  sourcemap: production ? false : "inline",
  define: {
    "process.env.NODE_ENV": JSON.stringify(production ? "production" : "development"),
    __BUILD_ID__: JSON.stringify(buildId),
  },
  loader: {
    ".png": "file",
    ".jpg": "file",
    ".jpeg": "file",
    ".webp": "file",
    ".svg": "file",
    ".woff2": "file",
  },
  logLevel: "info",
  plugins: [precompressPlugin],
};

async function writeHtml() {
  const source = await readFile(path.join(root, "app/index.html"), "utf8");
  if (
    !source.includes("<!-- app:styles -->") ||
    !source.includes("<!-- app:preloads -->") ||
    !source.includes("<!-- app:script -->")
  ) {
    throw new Error(
      "app/index.html 缺少 <!-- app:styles --> / <!-- app:preloads --> / <!-- app:script --> 占位",
    );
  }
  // 必须检查真实的 href，而不是「文件里出现过占位符」：注释里写同样的字样会让
  // 守卫失效（独立验证复现过：只删真实 URL 的占位、保留注释占位，构建仍成功）。
  const versionedHrefs = [
    `/icons/favicon-32.png?v=${ICON_VERSION_TOKEN}`,
    `/icons/apple-touch-icon-180.png?v=${ICON_VERSION_TOKEN}`,
  ];
  if (!versionedHrefs.every((href) => source.includes(href))) {
    throw new Error(
      `app/index.html 的 favicon / apple-touch-icon 没带 ${ICON_VERSION_TOKEN} 版本占位：换图标后 URL 不变，手机主屏幕会一直是旧图标`,
    );
  }
  const preloads = await modulePreloads();
  const chatDeps = (await chatDependencyPreloads()).filter(
    (href) => !preloads.includes(href),
  );
  const preloadTags = [
    ...preloads.map((href) => `    <link rel="modulepreload" href="${href}" />`),
    ...chatDeps.map(
      (href) =>
        `    <link rel="modulepreload" fetchpriority="low" href="${href}" />`,
    ),
  ].join("\n");

  // 登录页首屏真正用到的 CSS（约 25KB 原始，见 scripts/extract-critical-css.mjs）
  // 直接内联：首访不用等 88KB br 的 app.css 就能把登录页画对。
  // 完整 app.css 改成低优先级后台加载，登录之后的聊天界面仍然由它接管；
  // app.css 变了要重新跑一次 `node scripts/extract-critical-css.mjs`。
  let criticalCss = "";
  try {
    criticalCss = await readFile(
      path.join(root, "app/src/critical-login.css"),
      "utf8",
    );
  } catch {
    // 还没生成过就退化成「首访也阻塞拉 app.css」的旧行为。
  }
  criticalCss = criticalCss
    .replace(/^\/\*[\s\S]*?\*\//, "")
    .replace(/<\/style/gi, "<\\/style")
    .trim();
  const criticalTag = criticalCss
    ? `    <style data-critical="login">${criticalCss}</style>`
    : "";

  // 首屏完全不请求 app.css：登录页由上面的内联关键 CSS 负责，88KB br 的完整
  // 样式等 load 之后再用 JS 注入（那时首屏已经可交互，样式表和聊天主包在后台
  // 并行下载，不再与登录页的 JS 抢首屏带宽）。聊天界面由完整 app.css 接管；
  // 不支持 JS 时用 noscript 兜底。
  const cssHref = `/assets/app.css?v=${buildId}`;
  const stylesheet = [
    criticalTag,
    "    <script>",
    "      (function () {",
    `        var href = ${JSON.stringify(cssHref)};`,
    "        var done = false;",
    "        function loadCss() {",
    "          if (done) return;",
    "          done = true;",
    '          var link = document.createElement("link");',
    '          link.rel = "stylesheet";',
    "          link.href = href;",
    "          document.head.appendChild(link);",
    "        }",
    "        // 登录页首屏由内联关键 CSS 负责，完整样式等 load 之后再下载，避免和",
    "        // 登录页的 JS 抢首屏带宽；用户先动手（点输入框/演示账号）就提前开始。",
    '        if (document.readyState === "complete") loadCss();',
    '        else window.addEventListener("load", loadCss, { once: true });',
    '        window.addEventListener("pointerdown", loadCss, { once: true, passive: true });',
    '        window.addEventListener("keydown", loadCss, { once: true });',
    "      })();",
    "    </script>",
    `    <noscript><link rel="stylesheet" href="${cssHref}" /></noscript>`,
  ]
    .filter(Boolean)
    .join("\n");
  const iconVersion = await computePwaIconVersion(root);
  const html = source
    .replace("<!-- app:styles -->", stylesheet)
    .replace("<!-- app:preloads -->", preloadTags)
    .replace(
      "<!-- app:script -->",
      `<script type="module" src="/assets/app.js?v=${buildId}"></script>\n    <meta name="app-build" content="${buildId}" />`,
    )
    // favicon / apple-touch-icon 的 URL 带上图标内容版本号：换图标 = 换 URL，
    // 浏览器和 iOS 主屏幕才会重新取（细节见 scripts/pwa-icon-version.mjs）。
    .split(ICON_VERSION_TOKEN)
    .join(iconVersion);
  await writeFile(path.join(outdir, "index.html"), html);
  await writeCompressed(path.join(outdir, "index.html"), Buffer.from(html));
  // 服务端读取这个文件回答 /api/version；页面里的 __BUILD_ID__ 和它不一致时提示刷新。
  await writeFile(
    path.join(outdir, "build.json"),
    `${JSON.stringify({ id: buildId, builtAt: new Date().toISOString() }, null, 2)}\n`,
  );
}

if (watch) {
  const ctx = await context(options);
  await ctx.watch();
  await writeHtml();
  console.log("web watching → http://127.0.0.1:8787");
} else {
  await build(options);
  await writeHtml();
  console.log(`web built → ${path.relative(root, outdir) || "."}/`);
}
