import assert from "node:assert/strict";
import test from "node:test";
import {
  DEVICE_BREAKPOINTS,
  classifyDevice,
  type DeviceEnvironment,
} from "../../shared/device.ts";

const MAC_CHROME =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
const MAC_SAFARI =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.1 Safari/605.1.15";
const IPHONE_SAFARI =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.1 Mobile/15E148 Safari/604.1";
const IPAD_SAFARI =
  "Mozilla/5.0 (iPad; CPU OS 17_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.1 Mobile/15E148 Safari/604.1";
const ANDROID_PHONE =
  "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36";
const ANDROID_TABLET =
  "Mozilla/5.0 (Linux; Android 14; SM-X710) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
const ELECTRON =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) paopao/0.1.0 Chrome/124.0.0.0 Electron/45.2.3 Safari/537.36";
const WECHAT =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 MicroMessenger/8.0.49(0x18003128) NetType/WIFI Language/zh_CN";

function env(patch: Partial<DeviceEnvironment> = {}): DeviceEnvironment {
  return {
    userAgent: MAC_CHROME,
    width: 1440,
    height: 900,
    dpr: 2,
    maxTouchPoints: 0,
    coarsePointer: false,
    finePointer: true,
    hover: true,
    ...patch,
  };
}

function iphone(patch: Partial<DeviceEnvironment> = {}): DeviceEnvironment {
  return env({
    userAgent: IPHONE_SAFARI,
    width: 390,
    height: 844,
    dpr: 3,
    maxTouchPoints: 5,
    coarsePointer: true,
    finePointer: false,
    hover: false,
    ...patch,
  });
}

function ipad(patch: Partial<DeviceEnvironment> = {}): DeviceEnvironment {
  return env({
    userAgent: IPAD_SAFARI,
    width: 768,
    height: 1024,
    dpr: 2,
    maxTouchPoints: 5,
    coarsePointer: true,
    finePointer: false,
    hover: false,
    ...patch,
  });
}

test("desktop browser is a mouse device with two panes", () => {
  const device = classifyDevice(env());
  assert.equal(device.kind, "desktop");
  assert.equal(device.platform, "macos");
  assert.equal(device.input, "pointer");
  assert.equal(device.band, "desktop");
  assert.equal(device.twoPane, true);
});

test("iPhone portrait stays single pane and compact", () => {
  const device = classifyDevice(iphone());
  assert.equal(device.kind, "phone");
  assert.equal(device.platform, "ios");
  assert.equal(device.input, "touch");
  assert.equal(device.band, "compact");
  assert.equal(device.orientation, "portrait");
  assert.equal(device.twoPane, false);
  assert.equal(device.label, "iPhone · Safari");
  assert.equal(device.platformLabel, "iOS");
});

test("iPhone landscape stays single pane even at 844 / 932 wide", () => {
  const small = classifyDevice(iphone({ width: 844, height: 390 }));
  assert.equal(small.orientation, "landscape");
  assert.equal(small.compactLandscape, true);
  assert.equal(small.twoPane, false);

  const large = classifyDevice(iphone({ width: 932, height: 430 }));
  assert.equal(large.compactLandscape, true);
  assert.equal(large.twoPane, false);
});

test("iPadOS desktop UA is recognised as an iPad tablet", () => {
  const device = classifyDevice(
    env({
      userAgent: MAC_SAFARI,
      width: 1024,
      height: 768,
      maxTouchPoints: 5,
      coarsePointer: true,
      finePointer: false,
      hover: false,
    }),
  );
  assert.equal(device.platform, "ios");
  assert.equal(device.kind, "tablet");
  assert.equal(device.model, "iPad");
  assert.equal(device.platformLabel, "iPadOS");
  assert.equal(device.label, "iPad · Safari");
  assert.equal(device.twoPane, true);
});

test("iPad portrait is a tablet with two panes (>= 700)", () => {
  const device = classifyDevice(ipad());
  assert.equal(device.kind, "tablet");
  assert.equal(device.band, "tablet");
  // 2026-11-13 三端 UX 十条 · I-01：iPad 竖屏 768/810/820 也走左右双栏
  // （iPadOS 上 Messages / Mail 在竖屏同样是列表 + 详情）。
  assert.equal(device.twoPane, true);
  assert.equal(device.platformLabel, "iPadOS");
});

test("iPad split view narrower than 700 stays single pane", () => {
  const device = classifyDevice(ipad({ width: 678, height: 834 }));
  assert.equal(device.kind, "tablet");
  assert.equal(device.twoPane, false);
});

test("iPad mini portrait at 768 also gets two panes", () => {
  const device = classifyDevice(ipad({ width: 768, height: 1024 }));
  assert.equal(device.kind, "tablet");
  assert.equal(device.twoPane, true);
});

test("Android phone and tablet are told apart by the Mobile token", () => {
  const phone = classifyDevice(
    env({
      userAgent: ANDROID_PHONE,
      width: 360,
      height: 740,
      maxTouchPoints: 5,
      coarsePointer: true,
      finePointer: false,
      hover: false,
    }),
  );
  assert.equal(phone.platform, "android");
  assert.equal(phone.kind, "phone");
  assert.equal(phone.model, "Pixel 7");
  assert.equal(phone.osVersion, "14");

  const tablet = classifyDevice(
    env({
      userAgent: ANDROID_TABLET,
      width: 800,
      height: 1280,
      maxTouchPoints: 5,
      coarsePointer: true,
      finePointer: false,
      hover: false,
    }),
  );
  assert.equal(tablet.kind, "tablet");
  assert.equal(tablet.band, "tablet");
});

test("a narrow desktop window switches to single pane without becoming a phone", () => {
  const device = classifyDevice(env({ width: 800, height: 900 }));
  assert.equal(device.kind, "desktop");
  assert.equal(device.band, "tablet");
  assert.equal(device.twoPane, false);
});

test("a wide but very short desktop window keeps two panes", () => {
  const device = classifyDevice(env({ width: 1440, height: 500 }));
  assert.equal(device.kind, "desktop");
  assert.equal(device.compactLandscape, true);
  assert.equal(device.twoPane, true);
});

test("viewport bands match the CSS breakpoints", () => {
  const cases: Array<[number, string]> = [
    [DEVICE_BREAKPOINTS.compact, "compact"],
    [DEVICE_BREAKPOINTS.compact + 1, "phone"],
    [DEVICE_BREAKPOINTS.phone, "phone"],
    [DEVICE_BREAKPOINTS.phone + 1, "tablet"],
    [DEVICE_BREAKPOINTS.tablet, "tablet"],
    [DEVICE_BREAKPOINTS.tablet + 1, "laptop"],
    [DEVICE_BREAKPOINTS.laptop, "laptop"],
    [DEVICE_BREAKPOINTS.laptop + 1, "desktop"],
  ];
  for (const [width, band] of cases) {
    assert.equal(
      classifyDevice(env({ width, height: 900 })).band,
      band,
      `${width}px`,
    );
  }
});

test("the soft keyboard is only considered open on touch devices", () => {
  const phone = classifyDevice(iphone({ keyboardInset: 320, viewportHeight: 524 }));
  assert.equal(phone.keyboardInset, 320);
  assert.equal(phone.keyboardOpen, true);

  const shortInset = classifyDevice(iphone({ keyboardInset: 80 }));
  assert.equal(shortInset.keyboardOpen, false);

  const desktop = classifyDevice(env({ keyboardInset: 320 }));
  assert.equal(desktop.keyboardOpen, false);
});

test("iOS keyboard pans the visual viewport: offsetTop is carried into the snapshot", () => {
  // iOS Safari 弹键盘时可视视口会下移约键盘高度的一部分（这里用 262 模拟），
  // 高度和 offsetTop 要一起进快照，CSS 才能把 App 平移回可视视口。
  const shifted = classifyDevice(
    iphone({ viewportHeight: 524, keyboardInset: 320, viewportOffsetTop: 262 }),
  );
  assert.equal(shifted.keyboardOpen, true);
  assert.equal(shifted.viewportHeight, 524);
  assert.equal(shifted.viewportOffsetTop, 262);
  assert.equal(shifted.viewportOffsetLeft, 0);
  assert.equal(shifted.viewportScale, 1);

  // 没有平移 / 老浏览器没有 visualViewport 时默认 0，桌面端绝不能拿到位移。
  const normal = classifyDevice(iphone({ viewportHeight: 844 }));
  assert.equal(normal.viewportOffsetTop, 0);
  assert.equal(normal.viewportOffsetLeft, 0);
  const desktop = classifyDevice(env());
  assert.equal(desktop.viewportOffsetTop, 0);

  // 负数 / 小数 / 非法缩放都要收敛，避免 NaN 写进 CSS 变量。
  const dirty = classifyDevice(
    iphone({
      viewportOffsetTop: -12.6,
      viewportOffsetLeft: 3.4,
      viewportScale: Number.NaN,
    }),
  );
  assert.equal(dirty.viewportOffsetTop, 0);
  assert.equal(dirty.viewportOffsetLeft, 3);
  assert.equal(dirty.viewportScale, 1);

  const fractional = classifyDevice(
    iphone({ viewportOffsetTop: 259.6, viewportOffsetLeft: -8 }),
  );
  assert.equal(fractional.viewportOffsetTop, 260);
  assert.equal(fractional.viewportOffsetLeft, 0);
});

test("Electron, WeChat and standalone runtimes are distinguished", () => {
  const electron = classifyDevice(
    env({ userAgent: ELECTRON, desktopBridge: true }),
  );
  assert.equal(electron.runtime, "electron");
  assert.equal(electron.browser, "electron");
  assert.equal(electron.label, "Mac · 桌面客户端");

  const wechat = classifyDevice(iphone({ userAgent: WECHAT }));
  assert.equal(wechat.runtime, "wechat");
  assert.equal(wechat.browser, "wechat");
  assert.equal(wechat.label, "iPhone · 微信");

  const standalone = classifyDevice(iphone({ standaloneDisplay: true }));
  assert.equal(standalone.runtime, "standalone");
  assert.equal(standalone.standalone, true);

  const wechatStandalone = classifyDevice(
    iphone({ userAgent: WECHAT, standaloneDisplay: true }),
  );
  assert.equal(wechatStandalone.runtime, "wechat");
  assert.equal(wechatStandalone.standalone, false);
});

test("low performance tier only applies to weak touch devices", () => {
  const weakPhone = classifyDevice(
    iphone({ deviceMemory: 2, hardwareConcurrency: 4 }),
  );
  assert.equal(weakPhone.performance, "low");

  const fastPhone = classifyDevice(
    iphone({ deviceMemory: 8, hardwareConcurrency: 6 }),
  );
  assert.equal(fastPhone.performance, "standard");

  const weakDesktop = classifyDevice(
    env({ deviceMemory: 2, hardwareConcurrency: 2 }),
  );
  assert.equal(weakDesktop.performance, "standard");
});

test("safe area insets are carried into the snapshot", () => {
  const device = classifyDevice(
    iphone({
      safeArea: { top: 47, right: 0, bottom: 34, left: 0 },
    }),
  );
  assert.deepEqual(device.safeArea, {
    top: 47,
    right: 0,
    bottom: 34,
    left: 0,
  });
});

test("summary is readable for the settings page", () => {
  const device = classifyDevice(iphone());
  assert.equal(device.summary, "iOS 17.1 · 390 × 844 @3x · 触屏 · 竖屏 · 单栏");
});
