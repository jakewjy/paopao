// 标定脚本：dump 参数表 + 指定参数值截图
// 用法: node _l2d-cal.mjs dump           → 输出 5 个模型参数表
//       node _l2d-cal.mjs shot slug p=ParamArmLA:1 out.png  → 截图
import { chromium } from "playwright";
import { writeFileSync, readFileSync } from "node:fs";
import { globSync } from "node:fs";

const exe = process.env.HOME + "/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing";
const mode = process.argv[2];
const slugs = ["hiyori", "haru", "chitose", "epsilon", "miara"];

const browser = await chromium.launch({
  executablePath: exe,
  headless: true,
  args: ["--enable-unsafe-swiftshader", "--use-angle=swiftshader", "--disable-gpu-sandbox"],
});
const page = await (await browser.newContext({ viewport: { width: 320, height: 440 } })).newPage();
page.on("pageerror", (e) => console.error("[pageerror]", String(e).slice(0, 160)));

async function open(query) {
  await page.goto(`http://127.0.0.1:8788/paopao-avatar/_cal.html${query}`, { waitUntil: "networkidle" });
  await page.waitForFunction("window.__ready === true", { timeout: 30000 });
  await page.waitForTimeout(400);
}

if (mode === "dump") {
  const modelDirs = { hiyori: "hiyori", haru: "haru", chitose: "chitose", epsilon: "epsilon", miara: "miara" };
  for (const [slug, dir] of Object.entries(modelDirs)) {
    const cdi = JSON.parse(readFileSync(new URL(`../app/public/paopao-avatar/live2d/${dir}/${slug === "hiyori" ? "hiyori_free_t08.cdi3.json" : slug === "epsilon" ? "Epsilon_free.cdi3.json" : slug === "miara" ? "miara_pro_t03.cdi3.json" : `${slug}.cdi3.json`}`, import.meta.url), "utf8"));
    const ids = cdi.Parameters.map((p) => p.Id);
    await open(`?slug=${slug}&nomotion=1`);
    const params = await page.evaluate((ids) => {
      const c = window.__m.internalModel.coreModel;
      return ids.map((id) => {
        const i = c.getParameterIndex(id);
        return i < 0 ? { id, missing: true } : { id, min: c.getParameterMinimumValue(i), max: c.getParameterMaximumValue(i), def: c.getParameterDefaultValue(i), cur: c.getParameterValueByIndex(i) };
      });
    }, ids);
    writeFileSync(`/tmp/l2dcal/params-${slug}.json`, JSON.stringify(params, null, 1));
    const arm = params.filter((p) => !p.missing && /arm|hand|shoulder/i.test(p.id));
    console.log(`== ${slug} (${params.length} 参数) 手臂类:`);
    arm.forEach((p) => console.log(`  ${p.id} [${p.min}..${p.max}] def=${p.def} cur=${p.cur}`));
  }
} else if (mode === "shot") {
  const [, , , slug, pv, out] = process.argv;
  await open(`?slug=${slug}&nomotion=1&p=${pv}`);
  await page.screenshot({ path: out });
  console.log("OK", out);
}
await browser.close();
