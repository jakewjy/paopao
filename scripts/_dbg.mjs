import { chromium } from "playwright";
const b = await chromium.launch({headless:true});
const p = await (await b.newContext({viewport:{width:1440,height:1000}})).newPage();
await p.goto("http://127.0.0.1:8787/", {waitUntil:"networkidle"});
await p.waitForTimeout(1500);
await p.screenshot({path:"shots/_dbg-login.png"});
const names = await p.locator("button").evaluateAll(els=>els.map(e=>e.innerText.trim()).filter(Boolean).slice(0,25));
console.log(JSON.stringify(names));
await b.close();
