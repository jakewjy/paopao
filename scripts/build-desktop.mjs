import { build } from "esbuild";
import {
  cpSync,
  existsSync,
  mkdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import process from "node:process";

const root = process.cwd();
const appDir = path.join(root, "electron-app");

console.log("1/5 building web assets");
execFileSync(process.execPath, [path.join(root, "scripts/build.mjs")], {
  cwd: root,
  stdio: "inherit",
});

console.log("2/5 building native speech helper");
// 桌面版靠 macOS Speech.framework 做离线语音转文字；编不出来也继续打包，
// 运行时服务端还有一次“首次使用按需编译”的兜底。
let hasNativeAsr = false;
try {
  execFileSync(
    process.execPath,
    [path.join(root, "scripts/build-asr-native.mjs")],
    { cwd: root, stdio: "inherit" },
  );
  hasNativeAsr = existsSync(path.join(root, "build/asr/speech-transcribe"));
} catch (error) {
  console.warn(
    "原生语音识别组件编译失败，桌面版将无法离线转文字：",
    error instanceof Error ? error.message : error,
  );
}

console.log("3/5 staging Electron app");
rmSync(appDir, { recursive: true, force: true });
mkdirSync(appDir, { recursive: true });
cpSync(path.join(root, "dist"), path.join(appDir, "dist"), { recursive: true });
if (hasNativeAsr) {
  cpSync(path.join(root, "build/asr"), path.join(appDir, "build/asr"), {
    recursive: true,
  });
  // 把源码也带上：目标机器如果二进制架构不匹配，还能按需重新编译。
  mkdirSync(path.join(appDir, "server/asr/macos"), { recursive: true });
  cpSync(
    path.join(root, "server/asr/macos/speech_transcribe.m"),
    path.join(appDir, "server/asr/macos/speech_transcribe.m"),
  );
}

writeFileSync(
  path.join(appDir, "package.json"),
  JSON.stringify(
    {
      name: "paopao-desktop",
      productName: "泡泡",
      version: "0.1.0",
      description: "泡泡 · 两个人的秘密基地",
      main: "main.cjs",
    },
    null,
    2,
  ),
);

console.log("4/5 bundling Electron main");
await build({
  entryPoints: [path.join(root, "electron/main.ts")],
  bundle: true,
  platform: "node",
  format: "cjs",
  target: ["node24"],
  external: ["electron"],
  outfile: path.join(appDir, "main.cjs"),
  logLevel: "info",
});

console.log("5/5 bundling Electron preload");
await build({
  entryPoints: [path.join(root, "electron/preload.ts")],
  bundle: true,
  platform: "node",
  format: "cjs",
  target: ["node24"],
  external: ["electron"],
  outfile: path.join(appDir, "preload.cjs"),
  logLevel: "info",
});

console.log(`desktop app staged at ${appDir}`);
