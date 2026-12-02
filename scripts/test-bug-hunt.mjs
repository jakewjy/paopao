import { chromium } from "playwright";

const base = "http://127.0.0.1:18888";
const browser = await chromium.launch({
  headless: true,
  args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"],
});
const errors = [];
const results = {};

function watch(page, label) {
  page.on("pageerror", (error) => errors.push(`${label} pageerror: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(`${label} console: ${message.text()}`);
  });
}

async function newPage() {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 960 },
    permissions: ["camera", "microphone"],
  });
  const page = await context.newPage();
  await page.goto(base, { waitUntil: "networkidle" });
  return page;
}

async function login(page, phone, label) {
  watch(page, label);
  await page.locator('input[inputmode="tel"]').fill(phone);
  await page.locator('input[inputmode="numeric"]').fill("123456");
  await page.getByRole("button", { name: /进入泡泡/ }).click();
  await page.waitForSelector(".app-shell", { timeout: 15000 });
  await page.waitForTimeout(600);
}

// 1. Self registration
const newcomer = await newPage();
watch(newcomer, "newcomer");
await newcomer.getByRole("button", { name: "注册新账号" }).click();
await newcomer.locator(".auth-form input").first().fill("测试同学甲");
await newcomer.locator('input[inputmode="tel"]').fill("13900000111");
await newcomer.locator('input[inputmode="numeric"]').fill("123456");
await newcomer.getByRole("button", { name: /注册并进入/ }).click();
await newcomer.waitForSelector(".app-shell");
await newcomer.waitForTimeout(700);
results.registerName = await newcomer.locator(".me-button b").textContent();
results.emptyJoinButton = await newcomer.getByRole("button", { name: /加入群聊/ }).count();

// 2. Join seeded group by code
await newcomer.getByRole("button", { name: /加入群聊/ }).click();
await newcomer.waitForSelector(".join-group");
await newcomer.locator(".join-group .code-input").fill("CLASS1");
await newcomer.getByRole("button", { name: "加入", exact: true }).click();
await newcomer.waitForSelector(".chat-name");
await newcomer.waitForTimeout(500);
results.joinedGroup = await newcomer.locator(".chat-name").textContent();
results.joinedMembers = (await newcomer.locator(".chat-sub").textContent()) ?? "";

// 3. Host sees newcomer and can send a large photo
const host = await newPage();
await login(host, "13800000001", "host");
await host.locator(".conversation").filter({ has: host.locator(".conversation-name", { hasText: "苏晚" }) }).first().click();
await host.waitForTimeout(500);
results.imagesBefore = await host.locator(".image-message").count();
await host.locator('input[type="file"]').last().setInputFiles("/tmp/large-photo.png");
await host.waitForTimeout(4000);
results.imagesAfter = await host.locator(".image-message").count();
results.imageToast = await host.locator(".toast").textContent().catch(() => null);

// 4. Voice on localhost HTTPS-equivalent secure context
const voiceButton = host.getByRole("button", { name: "发送语音" });
await voiceButton.click();
await host.waitForTimeout(1400);
results.recordingBanner = await host.locator(".recording-banner").count();
await host.getByRole("button", { name: "结束录音并发送" }).click();
await host.waitForTimeout(3000);
results.voicesAfter = await host.locator(".voice-message").count();
results.voiceToast = await host.locator(".toast").textContent().catch(() => null);

// 5. 1:1 video call A/B
const b = await newPage();
await login(b, "13800000002", "peer");
await host.getByRole("button", { name: "视频通话" }).click();
await b.waitForSelector(".call-overlay", { timeout: 8000 });
await b.getByRole("button", { name: "接听" }).click();
await host.waitForSelector(".call-overlay.active", { timeout: 15000 });
await b.waitForSelector(".call-overlay.active", { timeout: 15000 });
results.callActive = true;
results.callControls = await host.locator(".call-controls .call-control").count();
await host.getByRole("button", { name: "挂断" }).click();
await host.waitForTimeout(500);

await host.screenshot({ path: "shots/35-bug-hunt-host.png" });
await newcomer.screenshot({ path: "shots/36-bug-hunt-newcomer.png" });

// 6. Newcomer group info shows invite code
await newcomer.locator(".conversation", { hasText: "周末小分队" }).click();
await newcomer.waitForTimeout(400);
await newcomer.getByRole("button", { name: "查看群信息" }).click();
await newcomer.waitForSelector(".group-invite-card");
results.inviteCode = await newcomer.locator(".group-invite-card b").textContent();
await newcomer.screenshot({ path: "shots/37-bug-hunt-invite.png" });

console.log(JSON.stringify({ results, errors }, null, 2));
await browser.close();
