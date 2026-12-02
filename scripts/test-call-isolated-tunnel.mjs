import { chromium } from "playwright";

const browser = await chromium.launch({
  headless: true,
  args: [
    "--use-fake-ui-for-media-stream",
    "--use-fake-device-for-media-stream",
  ],
});
const errors = [];

async function makePage(phone) {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 860 },
    permissions: ["camera", "microphone"],
  });
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(`pageerror ${phone}: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(`console ${phone}: ${message.text()}`);
  });
  await page.goto("https://office-points-budget-meters.trycloudflare.com/", { waitUntil: "networkidle" });
  await page.locator('input[inputmode="tel"]').fill(phone);
  await page.locator('input[inputmode="numeric"]').fill("123456");
  await page.getByRole("button", { name: /进入泡泡/ }).click();
  await page.waitForSelector(".app-shell", { timeout: 15000 });
  await page.waitForTimeout(700);
  return page;
}

const a = await makePage("13800000001");
const b = await makePage("13800000002");
await a.locator(".conversation").filter({ has: a.locator(".conversation-name", { hasText: "苏晚" }) }).first().click();
await a.waitForTimeout(500);

await a.getByRole("button", { name: "视频通话" }).click();
await a.waitForTimeout(1200);
console.log("A chat:", await a.locator(".chat-name").textContent().catch(() => null));
console.log("B chat:", await b.locator(".chat-name").textContent().catch(() => null));
console.log("A overlay:", await a.locator(".call-overlay").count());
console.log("A toast:", await a.locator(".toast").textContent().catch(() => null));
console.log("B ws:", await b.locator(".connection").textContent().catch(() => null));
await a.screenshot({ path: "shots/12a-call-debug.png" });
await b.waitForSelector(".call-overlay", { timeout: 8000 });
await b.waitForTimeout(400);
await b.screenshot({ path: "shots/12-call-incoming.png" });

await b.getByRole("button", { name: "接听" }).click();
await a.waitForTimeout(6000);
console.log("A call text:", (await a.locator(".call-overlay").textContent().catch(() => ""))?.slice(0, 200));
console.log("B call text:", (await b.locator(".call-overlay").textContent().catch(() => ""))?.slice(0, 200));
console.log("A toast2:", await a.locator(".toast").textContent().catch(() => null));
console.log("B toast2:", await b.locator(".toast").textContent().catch(() => null));
await a.screenshot({ path: "shots/12b-call-debug-active.png" });
await b.screenshot({ path: "shots/12c-call-debug-active-b.png" });
await a.waitForSelector(".call-overlay.active", { timeout: 12000 });
await b.waitForSelector(".call-overlay.active", { timeout: 12000 });
await a.waitForTimeout(700);
const box = await a.evaluate(() => {
  const pick = (selector) => {
    const el = document.querySelector(selector);
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    return {
      rect: { x: rect.x, y: rect.y, w: rect.width, h: rect.height },
      display: cs.display,
      position: cs.position,
      flex: cs.flex,
      z: cs.zIndex,
      height: cs.height,
    };
  };
  return {
    overlay: pick(".call-overlay"),
    head: pick(".call-head"),
    stage: pick(".call-stage"),
    controls: pick(".call-controls"),
    remote: pick(".call-remote"),
    local: pick(".call-local"),
  };
});
console.log(JSON.stringify(box, null, 2));
await a.screenshot({ path: "shots/13-call-active.png" });

const controls = await a.locator(".call-controls .call-control").count();
await a.getByRole("button", { name: "挂断" }).click();
await a.waitForTimeout(600);

console.log(JSON.stringify({ controls, errors }, null, 2));
await browser.close();
