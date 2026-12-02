import { chromium } from "playwright";
const browser = await chromium.launch({
  headless: true,
  args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"],
});
const context = await browser.newContext({ permissions: ["camera", "microphone"] });
const page = await context.newPage();
await page.goto("http://192.168.11.87:8787", { waitUntil: "networkidle" });
const info = await page.evaluate(() => ({
  secure: window.isSecureContext,
  mediaDevices: Boolean(navigator.mediaDevices),
  getUserMedia: Boolean(navigator.mediaDevices?.getUserMedia),
  rtc: typeof RTCPeerConnection,
}));
console.log(JSON.stringify(info, null, 2));
await browser.close();
