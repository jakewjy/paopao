import { chromium } from "playwright";
const base="http://127.0.0.1:8787";
const b=await chromium.launch({headless:true});
const p=await (await b.newContext({viewport:{width:1340,height:1080}})).newPage();
await p.goto(base,{waitUntil:"networkidle"});
await p.waitForTimeout(500);
await p.getByRole("button",{name:/林一/}).first().click();
await p.waitForSelector(".app-shell");
await p.getByRole("button",{name:"发现",exact:true}).first().click();
await p.waitForTimeout(300);
await p.getByRole("button",{name:"打开小程序"}).first().click();
await p.waitForSelector('[data-testid="miniapps-hub"]');
await p.waitForTimeout(1200);
const t=await p.evaluate(()=>{
  const els=[...document.querySelectorAll("body *")];
  return els.filter(e=>{const r=e.getBoundingClientRect();return r.width>100&&r.width<260&&r.top>460&&r.top<560&&r.left>820;}).map(e=>({tag:e.tagName,cls:e.className?.toString().slice(0,60),txt:e.textContent?.slice(0,60)})).slice(0,10);
});
console.log(JSON.stringify(t,null,1));
await b.close();
