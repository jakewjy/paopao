import assert from "node:assert/strict";
import test from "node:test";
import {
  buildInstallGuide,
  installHint,
  installTarget,
  type InstallGuideInput,
} from "../../app/src/installGuide.ts";
import type { BrowserKind, PlatformKind } from "../../shared/device.ts";

function guide(patch: Partial<InstallGuideInput>) {
  return buildInstallGuide({
    platform: "macos",
    browser: "chrome",
    wechat: false,
    inapp: false,
    ...patch,
  });
}

test("安装落点按平台区分：安卓手机桌面 / iOS 主屏幕 / Mac 程序坞", () => {
  assert.equal(installTarget("android"), "手机桌面");
  assert.equal(installTarget("harmony"), "手机桌面");
  assert.equal(installTarget("ios"), "主屏幕");
  assert.equal(installTarget("macos"), "程序坞");
  assert.equal(installTarget("windows"), "桌面");
  assert.equal(installTarget("linux"), "桌面");
  assert.equal(installTarget("unknown"), "桌面");
  assert.match(installHint("ios"), /主屏幕/);
  assert.match(installHint("android"), /桌面/);
});

test("iPhone Safari：指引是「分享 → 添加到主屏幕」", () => {
  const result = guide({ platform: "ios", browser: "safari" });
  assert.equal(result.target, "主屏幕");
  assert.equal(result.needsBrowser, false);
  assert.equal(result.unsupported, false);
  assert.equal(result.steps.length, 4);
  assert.match(result.steps.join("\n"), /分享/);
  assert.match(result.steps.join("\n"), /添加到主屏幕/);
});

test("iPad 也按 iOS 处理", () => {
  const result = guide({ platform: "ios", browser: "safari" });
  assert.equal(result.target, "主屏幕");
});

test("安卓 Chrome：指引是「⋮ → 安装应用 / 添加到主屏幕」并说明图标落在手机桌面", () => {
  const result = guide({ platform: "android", browser: "chrome" });
  assert.equal(result.target, "手机桌面");
  assert.equal(result.unsupported, false);
  assert.match(result.steps.join("\n"), /⋮/);
  assert.match(result.steps.join("\n"), /安装应用|添加到主屏幕/);
  assert.match(result.steps.join("\n"), /手机桌面/);
});

test("安卓 Samsung Internet 菜单按钮是 ≡", () => {
  const result = guide({ platform: "android", browser: "samsung" });
  assert.match(result.steps[0], /≡/);
});

test("安卓 Firefox 仍可添加到主屏幕，不算不支持", () => {
  const result = guide({ platform: "android", browser: "firefox" });
  assert.equal(result.unsupported, false);
  assert.match(result.steps.join("\n"), /添加到主屏幕/);
});

test("微信 / 内置浏览器：先「在浏览器打开」，再按系统浏览器安装", () => {
  const wechat = guide({ platform: "ios", browser: "wechat", wechat: true });
  assert.equal(wechat.needsBrowser, true);
  assert.match(wechat.steps[0], /在浏览器打开/);
  assert.match(wechat.hint, /微信|内置浏览器/);

  const inapp = guide({ platform: "android", browser: "inapp", inapp: true });
  assert.equal(inapp.needsBrowser, true);
  assert.match(inapp.steps[0], /在浏览器打开/);
});

test("Mac Safari：指引是「文件 → 添加到程序坞」", () => {
  const result = guide({ platform: "macos", browser: "safari" });
  assert.equal(result.target, "程序坞");
  assert.match(result.steps.join("\n"), /文件/);
  assert.match(result.steps.join("\n"), /添加到程序坞/);
});

test("Mac Chrome / Edge：指引是地址栏安装图标或浏览器菜单", () => {
  const chrome = guide({ platform: "macos", browser: "chrome" });
  assert.match(chrome.steps.join("\n"), /安装图标/);
  assert.match(chrome.steps.join("\n"), /启动台/);

  const edge = guide({ platform: "macos", browser: "edge" });
  assert.match(edge.steps.join("\n"), /安装此站点为应用/);
});

test("Windows Edge / Chrome：装好后桌面和开始菜单都有图标", () => {
  const edge = guide({ platform: "windows", browser: "edge" });
  assert.match(edge.steps.join("\n"), /开始菜单/);
  const chrome = guide({ platform: "windows", browser: "chrome" });
  assert.match(chrome.steps.join("\n"), /开始菜单/);
});

test("桌面 Firefox 不支持安装，指引换成 Chrome / Edge / Safari", () => {
  const result = guide({ platform: "macos", browser: "firefox" });
  assert.equal(result.unsupported, true);
  assert.match(result.hint, /Chrome|Safari/);
  assert.match(result.steps.join("\n"), /Chrome/);
});

test("未知平台给出通用兜底指引，不会出现空步骤", () => {
  const result = guide({ platform: "unknown", browser: "unknown" });
  assert.equal(result.unsupported, true);
  assert.equal(result.steps.length, 3);
  assert.ok(result.hint.length > 0);
});

test("所有平台 × 浏览器组合都有可展示的文案和至少两步", () => {
  const platforms: PlatformKind[] = [
    "ios",
    "android",
    "harmony",
    "macos",
    "windows",
    "linux",
    "chromeos",
    "unknown",
  ];
  const browsers: BrowserKind[] = [
    "safari",
    "chrome",
    "edge",
    "firefox",
    "opera",
    "samsung",
    "wechat",
    "inapp",
    "webkit",
    "unknown",
  ];
  for (const platform of platforms) {
    for (const browser of browsers) {
      const result = buildInstallGuide({
        platform,
        browser,
        wechat: browser === "wechat",
        inapp: browser === "inapp",
      });
      assert.ok(result.target.length > 0, `${platform}/${browser} 缺少落点`);
      assert.ok(result.hint.length > 0, `${platform}/${browser} 缺少说明`);
      assert.ok(result.steps.length >= 2, `${platform}/${browser} 步骤太少`);
      assert.ok(
        result.steps.every((step) => step.trim().length > 0),
        `${platform}/${browser} 有空步骤`,
      );
    }
  }
});
