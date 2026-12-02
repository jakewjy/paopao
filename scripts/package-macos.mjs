import { cpSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import process from "node:process";

const root = process.cwd();
const electronAppDir = path.join(root, "electron-app");
const releaseDir = path.join(root, "release");
const appPath = path.join(releaseDir, "泡泡.app");
const electronBundle = path.join(
  root,
  "node_modules/electron/dist/Electron.app",
);

function run(command, args) {
  execFileSync(command, args, { cwd: root, stdio: "inherit" });
}

if (!existsSync(path.join(electronAppDir, "main.cjs"))) {
  throw new Error("先运行 node scripts/build-desktop.mjs");
}
if (!existsSync(electronBundle)) {
  throw new Error("没有找到 Electron.app，请先安装/解压 Electron");
}

console.log("1/4 复制 Electron.app");
rmSync(releaseDir, { recursive: true, force: true });
mkdirSync(releaseDir, { recursive: true });
run("ditto", [electronBundle, appPath]);

const resources = path.join(appPath, "Contents/Resources");
const defaultAppAsar = path.join(resources, "default_app.asar");
if (existsSync(defaultAppAsar)) rmSync(defaultAppAsar);

console.log("2/4 写入应用资源");
const appResources = path.join(resources, "app");
cpSync(electronAppDir, appResources, { recursive: true });
cpSync(path.join(root, "build/icon.icns"), path.join(resources, "icon.icns"));

const plist = path.join(appPath, "Contents/Info.plist");
const setString = (key, value) =>
  run("plutil", ["-replace", key, "-string", value, plist]);
run("plutil", ["-replace", "CFBundleExecutable", "-string", "Electron", plist]);
setString("CFBundleDisplayName", "泡泡");
setString("CFBundleName", "泡泡");
setString("CFBundleIdentifier", "com.paopao.desktop");
setString("CFBundleShortVersionString", "0.1.0");
setString("CFBundleVersion", "1");
setString("CFBundleIconFile", "icon.icns");
setString("NSCameraUsageDescription", "泡泡需要使用摄像头进行视频通话");
setString("NSMicrophoneUsageDescription", "泡泡需要使用麦克风进行语音通话和语音消息");
setString("NSPhotoLibraryUsageDescription", "泡泡需要访问照片来发送图片和设置头像");
setString(
  "NSLocationWhenInUseUsageDescription",
  "泡泡需要获取你的位置，在发朋友圈时自动填写所在位置",
);
// 旧版 macOS 读的 key；保留一份，避免老系统直接拒绝定位。
setString(
  "NSLocationUsageDescription",
  "泡泡需要获取你的位置，在发朋友圈时自动填写所在位置",
);
setString(
  "NSSpeechRecognitionUsageDescription",
  "泡泡需要语音识别来把语音消息转成文字",
);
run("plutil", ["-replace", "NSHighResolutionCapable", "-bool", "true", plist]);

console.log("3/4 ad-hoc 签名");
try {
  run("codesign", ["--force", "--deep", "--sign", "-", appPath]);
} catch {
  console.warn("ad-hoc 签名失败，继续生成 DMG（本机运行通常仍可）");
}

console.log("4/4 生成 zip");
const zipPath = path.join(releaseDir, "泡泡-0.1.0-arm64-mac.zip");
run("ditto", [
  "-c",
  "-k",
  "--sequesterRsrc",
  "--keepParent",
  appPath,
  zipPath,
]);

console.log(`done: ${appPath}`);
console.log(`done: ${zipPath}`);
