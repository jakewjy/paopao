import { chromium } from "playwright";

const BASE = "http://127.0.0.1:8787/";
const SHOTS = "shots";

const browser = await chromium.launch({ headless: true });
const errors = [];

async function openMoments({ viewport, dark = false, path }) {
  const context = await browser.newContext({
    viewport,
    deviceScaleFactor: 2,
  });
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(`console.error: ${message.text()}`);
  });
  if (dark) {
    await page.addInitScript(() =>
      localStorage.setItem("paopao-appearance", "dark"),
    );
  }
  await page.goto(BASE, { waitUntil: "networkidle" });
  await page.locator(".demo-account").first().click();
  await page.waitForSelector(".app-shell");
  await page.waitForTimeout(700);
  await page.getByRole("button", { name: /打开朋友圈/ }).click();
  await page.waitForTimeout(900);
  await page.screenshot({ path: `${SHOTS}/${path}` });
  await context.close();
}

await openMoments({
  viewport: { width: 1440, height: 960 },
  path: "agent-moments-desktop.png",
});

await openMoments({
  viewport: { width: 1440, height: 960 },
  dark: true,
  path: "agent-moments-dark.png",
});

await openMoments({
  viewport: { width: 390, height: 844 },
  path: "agent-moments-mobile.png",
});

await openMoments({
  viewport: { width: 390, height: 844 },
  dark: true,
  path: "agent-moments-mobile-dark.png",
});

await browser.close();

if (errors.length) {
  console.error("BROWSER ERRORS:");
  for (const line of errors) console.error(line);
  process.exitCode = 1;
} else {
  console.log("No console/page errors.");
}
