import { chromium } from "playwright";
const BASE = "http://127.0.0.1:8831";
const res = await fetch(`${BASE}/api/auth/login`, {method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({phone:"13800009999",password:"abc12345"})});
const data = await res.json();
const token = data.token, userId = data.user.id;
const browser = await chromium.launch({headless:true});
const ctx = await browser.newContext({viewport:{width:1280,height:800}});
const page = await ctx.newPage();
await page.addInitScript(({t,uid})=>{localStorage.setItem("paopao_token",t);localStorage.setItem(`paopao-ai-pet-v1:${uid}`,JSON.stringify({v:1,hidden:false,size:"m",skin:"bubble",quietUntil:0,chatter:false,gender:"female",roam:false,pos:null}));},{t:token,uid:userId});
await page.goto(BASE,{waitUntil:"domcontentloaded"});
await page.waitForSelector(".app-shell", {timeout:20000});
const skip = page.locator(".onboarding-btn-secondary").first();
if (await skip.count()) { await skip.click(); await page.waitForTimeout(1200); }
const info = await page.evaluate(() => {
  const g = (sel) => {
    const el = document.querySelector(sel);
    if (!el) return null;
    const s = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    return { display: s.display, position: s.position, w: r.width, h: r.height, left: r.left, top: r.top, opacity: s.opacity, visibility: s.visibility };
  };
  const hit = document.querySelector(".ai-pet-hit");
  const svg = hit?.querySelector("svg");
  return {
    root: g(".ai-pet"),
    anchor: g(".ai-pet-anchor"),
    hit: g(".ai-pet-hit"),
    ghost: g(".ai-pet-ghost"),
    svg: svg ? { w: svg.getBoundingClientRect().width, h: svg.getBoundingClientRect().height, attrW: svg.getAttribute("width"), attrH: svg.getAttribute("height") } : null,
    hitChildren: hit ? hit.childElementCount : null,
    hitHTML: hit ? hit.innerHTML.slice(0, 200) : null,
  };
});
console.log(JSON.stringify(info, null, 2));
await browser.close();
