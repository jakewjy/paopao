/**
 * PWA 图标缓存回归：换图标后，手机 / 浏览器必须能拿到新图标。
 *
 * 背景（2026-11-12）：应用图标从旧「心泡」换成「双泡」后，iPhone 主屏幕
 * 仍然是旧图标。根因是图标 / manifest 的 URL 固定不变，而服务端又给它们
 * `max-age=86400, stale-while-revalidate=604800` —— 浏览器和 iOS 的图标缓存
 * 一直命中旧字节。修复分两层，这个脚本两层都验：
 *
 *   1. 构建：`dist/index.html` 的 favicon / apple-touch-icon、manifest 的
 *      icons、sw.js 的通知 icon 都带 `?v=<图标内容哈希>`；图标字节一变，
 *      版本号必须跟着变（换 URL 才能打破 iOS / 浏览器的图标缓存）。
 *   2. 服务端：带 ?v= 的图标给 `immutable` 长缓存；不带版本号的图标和
 *      manifest 给 `no-cache`，每次回源校验，不会再用旧图标。
 *
 * 运行（先构建，或在已有的 dist/ 上跑）：
 *   node scripts/test-pwa-icons.mjs
 *   BUILD_OUT=.cache/xxx node scripts/test-pwa-icons.mjs
 */
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import {
  ICON_FILES,
  ICON_VERSION_TOKEN,
  computePwaIconVersion,
} from "./pwa-icon-version.mjs";

const root = process.cwd();
const outdir = path.resolve(root, process.env.BUILD_OUT ?? "dist");
const failures = [];
const checks = [];

function check(condition, message) {
  checks.push(message);
  if (!condition) failures.push(message);
}

function sha256(buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}

function readDist(relative) {
  return readFileSync(path.join(outdir, relative));
}

const sourceIcon = (name) =>
  readFileSync(path.join(root, "app/public/icons", name));
const sourceFavicon = readFileSync(path.join(root, "app/public/favicon.ico"));

// ---------- 1. 构建产物：图标 URL 必须带内容版本号 ----------
if (!existsSync(path.join(outdir, "index.html"))) {
  failures.push(`找不到 ${outdir}/index.html —— 先运行 node scripts/build.mjs`);
} else {
  const version = await computePwaIconVersion(root);
  check(/^[0-9a-f]{10}$/.test(version), `图标版本号格式不对：${version}`);

  const html = readDist("index.html").toString("utf8");
  check(!html.includes(ICON_VERSION_TOKEN), "index.html 里还残留图标版本占位符");
  check(
    html.includes(`/icons/favicon-32.png?v=${version}`),
    `index.html 的 favicon 没带图标版本号（应含 ?v=${version}）`,
  );
  check(
    html.includes(`/icons/apple-touch-icon-180.png?v=${version}`),
    `index.html 的 apple-touch-icon 没带图标版本号（应含 ?v=${version}）`,
  );
  check(html.includes('rel="manifest"'), "index.html 缺少 manifest link");

  // manifest：所有图标都带版本号，尺寸 / purpose 不变，指向的文件真的存在。
  const manifest = JSON.parse(readDist("manifest.webmanifest").toString("utf8"));
  const icons = manifest.icons ?? [];
  check(icons.length >= 3, `manifest 图标数量不对：${icons.length}`);
  const sizes = icons.map((icon) => icon.sizes);
  check(sizes.includes("192x192"), "manifest 缺少 192×192 图标");
  check(sizes.includes("512x512"), "manifest 缺少 512×512 图标");
  check(
    icons.some((icon) => icon.purpose === "maskable"),
    "manifest 缺少 maskable 图标",
  );
  for (const icon of icons) {
    check(
      typeof icon.src === "string" && icon.src.endsWith(`?v=${version}`),
      `manifest 图标 ${icon.src} 没带图标版本号（应含 ?v=${version}）`,
    );
    const file = path.join(outdir, String(icon.src).split("?")[0].replace(/^\//, ""));
    check(existsSync(file), `manifest 图标文件不存在：${icon.src}`);
  }

  // 图标字节必须就是 app/public 里那一份（防止部署了旧 dist）。
  check(
    sha256(readDist("icons/icon-192.png")) === sha256(sourceIcon("icon-192.png")),
    "dist 的 icon-192 和 app/public 不一致（dist 过期，重跑构建）",
  );
  check(
    sha256(readDist("icons/icon-512.png")) === sha256(sourceIcon("icon-512.png")),
    "dist 的 icon-512 和 app/public 不一致（dist 过期，重跑构建）",
  );
  check(
    sha256(readDist("icons/icon-maskable-512.png")) ===
      sha256(sourceIcon("icon-maskable-512.png")),
    "dist 的 maskable-512 和 app/public 不一致（dist 过期，重跑构建）",
  );
  check(
    sha256(readDist("icons/apple-touch-icon-180.png")) ===
      sha256(sourceIcon("apple-touch-icon-180.png")),
    "dist 的 apple-touch-icon-180 和 app/public 不一致（dist 过期，重跑构建）",
  );
  check(
    sha256(readDist("favicon.ico")) === sha256(sourceFavicon),
    "dist 的 favicon.ico 和 app/public 不一致（dist 过期，重跑构建）",
  );

  // sw.js：推送通知里的图标也要换 URL，不能继续指向旧图标。
  const sw = readDist("sw.js").toString("utf8");
  check(!sw.includes(ICON_VERSION_TOKEN), "sw.js 里还残留图标版本占位符");
  check(
    sw.includes(`icon-192.png?v=${version}`),
    `sw.js 通知 icon 没带图标版本号（应含 ?v=${version}）`,
  );
  check(
    sw.includes(`favicon-32.png?v=${version}`),
    `sw.js 通知 badge 没带图标版本号（应含 ?v=${version}）`,
  );

  // 哈希清单覆盖检查：新增图标 / 新增引用时忘了登记到 ICON_FILES，会让「换图
  // 但 URL 不变」的原始事故悄悄复发（独立验证指出 Lead 脚本原本查不出这类缺口）。
  const referenced = new Set();
  for (const match of html.matchAll(
    /(?:href|src)="(\/icons\/[^"?]+\.(?:png|ico))(?:\?[^"]*)?"/g,
  )) {
    referenced.add(match[1].slice(1));
  }
  for (const icon of icons) {
    if (typeof icon.src === "string") {
      referenced.add(icon.src.split("?")[0].replace(/^\//, ""));
    }
  }
  for (const match of sw.matchAll(/\/icons\/[^"'?\s]+\.(?:png|ico)/g)) {
    referenced.add(match[0].slice(1));
  }
  for (const relative of referenced) {
    check(
      ICON_FILES.includes(relative),
      `构建引用了 ${relative}，但它不在 scripts/pwa-icon-version.mjs 的 ICON_FILES 里：换这张图不会换 URL`,
    );
  }
  for (const file of readdirSync(path.join(root, "app/public/icons"))) {
    if (!file.endsWith(".png")) continue;
    check(
      ICON_FILES.includes(`icons/${file}`),
      `app/public/icons/${file} 不在 ICON_FILES 里：换这张图不会换 URL`,
    );
  }

  // 核心不变量：图标字节变了，版本号必须变（否则 URL 不变，缓存层继续用旧图标）。
  const tmpRoot = mkdtempSync(path.join(os.tmpdir(), "paopao-icon-version-"));
  try {
    const tmpPublic = path.join(tmpRoot, "app", "public");
    mkdirSync(path.join(tmpPublic, "icons"), { recursive: true });
    for (const name of [
      "icon-192.png",
      "icon-512.png",
      "icon-maskable-512.png",
      "apple-touch-icon-180.png",
      "favicon-32.png",
      "favicon-64.png",
    ]) {
      copyFileSync(
        path.join(root, "app/public/icons", name),
        path.join(tmpPublic, "icons", name),
      );
    }
    copyFileSync(
      path.join(root, "app/public/favicon.ico"),
      path.join(tmpPublic, "favicon.ico"),
    );
    const before = await computePwaIconVersion(tmpRoot);
    check(before === version, `临时目录算出的版本号与 dist 不一致：${before} != ${version}`);
    // 模拟「换图标」：改掉一张图的一个像素（不重新生成，只验证哈希会变）。
    const target = path.join(tmpPublic, "icons", "apple-touch-icon-180.png");
    const bytes = readFileSync(target);
    bytes[bytes.length - 1] ^= 0xff;
    writeFileSync(target, bytes);
    const after = await computePwaIconVersion(tmpRoot);
    check(
      after !== before,
      "图标字节变了但版本号没变：换图标后手机端会继续显示旧图标",
    );
    check(after !== version, "独立目录的版本号也应该和正式图标不一样");
  } finally {
    rmSync(tmpRoot, { recursive: true, force: true });
  }

  // ---------- 2. 服务端：版本化长缓存 / 未版本化必须回源 ----------
  let nextPort = 18991;
  const freePort = () =>
    new Promise((resolve, reject) => {
      const probe = createServer();
      probe.once("error", () => resolve(nextPort++));
      probe.listen(0, "127.0.0.1", () => {
        const address = probe.address();
        const port = typeof address === "object" && address ? address.port : nextPort++;
        probe.close(() => resolve(port));
      });
    });

  const workDir = mkdtempSync(path.join(os.tmpdir(), "paopao-icon-e2e-"));
  const port = await freePort();
  const server = spawn(process.execPath, [path.join(root, "server/src/index.ts")], {
    cwd: root,
    env: {
      ...process.env,
      PORT: String(port),
      HOST: "127.0.0.1",
      DB_PATH: path.join(workDir, "test.db"),
      STATIC_DIR: outdir,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let serverLog = "";
  server.stdout.on("data", (chunk) => (serverLog += chunk.toString()));
  server.stderr.on("data", (chunk) => (serverLog += chunk.toString()));
  const base = `http://127.0.0.1:${port}`;
  try {
    let healthy = false;
    const deadline = Date.now() + 20_000;
    while (Date.now() < deadline) {
      try {
        const response = await fetch(`${base}/api/health`, {
          signal: AbortSignal.timeout(700),
        });
        if (response.ok) {
          healthy = true;
          break;
        }
      } catch {
        // 还在启动
      }
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    check(healthy, `测试服务端没起来：${serverLog.slice(-2000)}`);

    if (healthy) {
      // 2.1 带版本号的图标：immutable 长缓存，字节是当前这一版。
      const versioned = await fetch(`${base}/icons/apple-touch-icon-180.png?v=${version}`);
      check(versioned.status === 200, `版本化图标状态码 ${versioned.status}`);
      check(
        (versioned.headers.get("cache-control") ?? "").includes("immutable"),
        `版本化图标应为 immutable 长缓存，实际 ${versioned.headers.get("cache-control")}`,
      );
      check(
        sha256(Buffer.from(await versioned.arrayBuffer())) ===
          sha256(sourceIcon("apple-touch-icon-180.png")),
        "版本化 apple-touch-icon 的字节不是当前图标",
      );

      // 2.2 不带版本号的图标：必须 no-cache（每次回源），不能给一天 / 一周的缓存。
      const plain = await fetch(`${base}/icons/icon-192.png`);
      const plainCache = plain.headers.get("cache-control") ?? "";
      check(plain.status === 200, `未版本化图标状态码 ${plain.status}`);
      check(
        plainCache === "no-cache",
        `未版本化图标必须 no-cache（否则换了图标手机端看不到），实际 ${plainCache}`,
      );

      // 2.3 manifest 也必须 no-cache：它本身固定 URL，一天缓存会让新图标地址晚一天生效。
      const manifestResponse = await fetch(`${base}/manifest.webmanifest`);
      check(
        (manifestResponse.headers.get("cache-control") ?? "") === "no-cache",
        `manifest 必须 no-cache，实际 ${manifestResponse.headers.get("cache-control")}`,
      );
      check(
        (manifestResponse.headers.get("content-type") ?? "").startsWith(
          "application/manifest+json",
        ),
        `manifest Content-Type 不对：${manifestResponse.headers.get("content-type")}`,
      );

      // 2.4 主页 HTML 里的图标地址也已版本化。
      const page = await fetch(`${base}/`);
      check(page.status === 200, `首页状态码 ${page.status}`);
      const pageHtml = await page.text();
      check(
        pageHtml.includes(`apple-touch-icon-180.png?v=${version}`),
        "线上首页的 apple-touch-icon 没带图标版本号",
      );
    }
  } finally {
    server.kill("SIGTERM");
    await new Promise((resolve) => {
      if (server.exitCode !== null) return resolve();
      const timer = setTimeout(() => {
        server.kill("SIGKILL");
        resolve();
      }, 4000);
      server.once("exit", () => {
        clearTimeout(timer);
        resolve();
      });
    });
    rmSync(workDir, { recursive: true, force: true });
  }
}

console.log(
  JSON.stringify(
    {
      checks: checks.length,
      failures,
      dist: path.relative(root, outdir) || ".",
    },
    null,
    2,
  ),
);
if (failures.length > 0) {
  console.error(`\n✗ PWA 图标缓存回归失败：${failures.length} 项`);
  process.exit(1);
}
console.log("\n✓ PWA 图标缓存回归通过");
