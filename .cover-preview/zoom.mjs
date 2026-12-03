import { chromium } from "playwright";
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1400, height: 1600 }, deviceScaleFactor: 3 });
await page.goto("file://" + process.cwd() + "/.cover-preview/index.html");
await page.waitForTimeout(400);
for (const id of ["minesweeper","chess","checkers","klondike","lightsout","fruitninja","mahjong","luckyslots","werewolf","blackjack"]) {
  await page.locator(`figure[data-id="${id}"] .mini-cover`).screenshot({ path: `.cover-preview/zoom-${id}.png` });
}
await browser.close();
console.log("done");
