import { chromium } from 'playwright';
import fs from 'node:fs';

const BASE = 'http://127.0.0.1:8021';
const OUT = '/tmp/niche-shots';
fs.mkdirSync(OUT, { recursive: true });

const targets = [
  ['launcher', '/试玩启动.html'],
  ['adarkroom', '/adarkroom/index.html'],
  ['candybox2', '/CandyBox2/index.html'],
  ['sandspiel', '/sandspiel/index.html'],
  ['progress-knight', '/progress-knight/index.html'],
  ['antimatter', '/AntimatterDimensionsSourceCode/public/index.html'],
];

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
const report = [];

for (const [name, path] of targets) {
  const errors = [];
  const onConsole = (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 160)); };
  const onFail = (r) => errors.push(`REQ FAIL ${r.status?.()} ${r.url().slice(0, 120)}`);
  page.on('console', onConsole);
  page.on('requestfailed', onFail);
  page.on('response', (r) => { if (r.status() >= 400) errors.push(`HTTP ${r.status()} ${r.url().slice(0, 120)}`); });

  try {
    await page.goto(BASE + encodeURI(path), { waitUntil: 'load', timeout: 25000 });
    await page.waitForTimeout(3500);
    const info = await page.evaluate(() => ({
      title: document.title,
      textLen: (document.body.innerText || '').replace(/\s+/g, '').length,
      canvas: document.querySelectorAll('canvas').length,
      bodyBg: getComputedStyle(document.body).backgroundColor,
    }));
    await page.screenshot({ path: `${OUT}/${name}.png` });
    report.push({ name, ...info, errors: [...new Set(errors)].slice(0, 6) });
  } catch (e) {
    report.push({ name, error: String(e).slice(0, 200), errors: [...new Set(errors)].slice(0, 6) });
  }
  page.off('console', onConsole);
  page.off('requestfailed', onFail);
}

await browser.close();
console.log(JSON.stringify(report, null, 2));
