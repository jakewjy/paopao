// 临时工具：给候选 VRM 模型拍正面照（用途仅限本次选型，可随时删除）
const { chromium } = require('playwright');

(async () => {
  const [, , url, out] = process.argv;
  const exe = process.env.HOME + '/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing';
  const browser = await chromium.launch({
    executablePath: exe,
    headless: true,
    args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--disable-gpu-sandbox'],
  });
  const page = await browser.newPage({ viewport: { width: 640, height: 840 } });
  page.on('console', msg => { if (msg.text().includes('CALIB') || msg.type() === 'error') console.error('[console]', msg.text().slice(0, 200)); });
  page.on('pageerror', err => console.error('[pageerror]', String(err).slice(0, 200)));
  await page.goto(url, { waitUntil: 'networkidle', timeout: 60000 });
  try {
    await page.waitForFunction('window.__done === true', { timeout: 30000 });
    const bbox = await page.evaluate('JSON.stringify(window.__bbox)');
    console.log('BBOX', bbox);
    const data = await page.evaluate('window.__data');
    if (data && data.startsWith('data:image')) {
      require('fs').writeFileSync(out, Buffer.from(data.split(',')[1], 'base64'));
      console.log('CANVAS_OK', out);
      await browser.close();
      return;
    }
  } catch (e) {
    const fail = await page.evaluate('window.__fail || "timeout"');
    console.error('RENDER_FAIL', fail);
  }
  await page.waitForTimeout(400);
  await page.screenshot({ path: out });
  await browser.close();
  console.log('SHOT_OK', out);
})();
