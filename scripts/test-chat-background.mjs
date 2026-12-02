#!/usr/bin/env node
/**
 * 泡泡 · 聊天背景（按人 / 所有聊天 / 自定义图片）端到端回归（verifier 维护）
 *
 * 严格对应 dsh-scratchpad/chat-background/DESIGN_CONTRACT.md §5 的 12 条验证契约：
 *   1. 登录 → 打开普通聊天 → 头部「聊天背景」按钮存在 → 打开面板（默认作用域=当前会话）
 *   2. 选「雾」→ .chat 有 data-chatbg="mist"，.message-scroll 背景透明，面板预览与聊天区一致
 *   3. 切到另一个聊天 → 没有 data-chatbg（不同人不同背景）
 *   4. 回第一个聊天 →「把这套背景用到所有聊天」→ 另一个聊天也出现 data-chatbg（所有人同一个背景）
 *   5. 上传 fixture 图 → 当前聊天 data-chatbg="image"、--cb-wall-image 是 url("data:image/…")、localStorage 有图片记录
 *   6. 刷新页面 → 全部设置还在（localStorage 持久化）
 *   7. 「取消 / ESC」不保存改动；「跟随默认 / 恢复跟随主题」回落正确
 *   8. 无覆盖时 .chat 没有 data-chatbg，和改版前（干净上下文）主题一致
 *   9. 390×844：面板不横向溢出、聊天区背景生效（手机入口走「更多」菜单）
 *  10. 8 套主题里抽 glass 浅/深、default 浅/深、paper、midnight 截图
 *  11. 对比度：日期 / 状态 / 头部副标题文字 ≥4.5:1（含自定义图最坏情况，按真实渲染像素采样）
 *  12. 既有功能不回归：发消息、气泡样式、主题切换、会话列表
 *
 * 安全 / 隔离：
 *   - 默认在 8806 端口自己起服务（端口被占用时自动 8807–8815；永远不碰 8787/8788/8803）；
 *   - mktemp 下全新 DB（演示账号由服务端种子自动生成），不碰 .data/ 与线上库；
 *   - 启动前把 dist 复制成 /tmp 冻结快照，服务 STATIC_DIR 指向快照，
 *     避免并行会话重建 dist 造成 404 / 版本混合；跑完 kill 自己起的服务（只 kill 自己的 child pid）。
 *
 * 用法（仓库根目录）：
 *   export PATH=/Users/zhangbixiademacbook/.dsh/dsh-runtimes/dsh-next-primary-runtime/dependencies/node/bin:$PATH
 *   export PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers"
 *   node scripts/test-chat-background.mjs                 # PREFIX=after，截图落 verify/shots/
 *   PREFIX=baseline node scripts/test-chat-background.mjs # 基线
 *   BASE_URL=http://127.0.0.1:8803 node scripts/test-chat-background.mjs  # 复用已有服务（跳过自起服务/快照）
 *
 * 环境变量：
 *   PORT        自起服务端口，默认 8806（禁止 8787/8788/8803）
 *   STATIC_DIR  被冻结的 dist 目录，默认 <仓库>/dist
 *   BASE_URL    已有服务地址；提供后跳过冻结快照与自起服务
 *   OUT_DIR     截图目录，默认 dsh-scratchpad/chat-background/verify/shots
 *   LOG_DIR     日志目录，默认 dsh-scratchpad/chat-background/verify/logs
 *   JSON_OUT    JSON 结果路径，默认 dsh-scratchpad/chat-background/verify/e2e-<PREFIX>.json
 *   PREFIX      截图 / JSON 前缀，默认 after（基线用 baseline）
 *   HEADED=1    显示浏览器窗口
 *   KEEP_TEMP=1 保留 /tmp 快照与服务日志（排错用）
 *
 * 退出码：0 = 全部通过；1 = 有失败。
 */
import { chromium } from "playwright";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { connect } from "node:net";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SCRATCH = path.join(ROOT, "dsh-scratchpad", "chat-background");
const OUT_DIR = path.resolve(process.env.OUT_DIR ?? path.join(SCRATCH, "verify", "shots"));
const LOG_DIR = path.resolve(process.env.LOG_DIR ?? path.join(SCRATCH, "verify", "logs"));
const PREFIX = process.env.PREFIX ?? "after";
const PORT = Number(process.env.PORT ?? 8806);
const STATIC_DIR = path.resolve(process.env.STATIC_DIR ?? path.join(ROOT, "dist"));
const BASE_URL_ENV = process.env.BASE_URL ? process.env.BASE_URL.replace(/\/+$/, "") : null;
const HEADLESS = process.env.HEADED !== "1";
const KEEP_TEMP = process.env.KEEP_TEMP === "1";
const JSON_OUT = path.resolve(process.env.JSON_OUT ?? path.join(SCRATCH, "verify", `e2e-${PREFIX}.json`));
const PROTECTED_PORTS = new Set([8787, 8788, 8803]);
const MIN_CONTRAST = 4.5;

/**
 * 自定义背景图 fixture：320×200 PNG（白/亮黄 → 品红 → 深蓝 → 近黑渐变 + 高对比色块），
 * 内联 base64，不依赖任何外部文件；专门用来压「自定义图最坏情况」的文字对比度。
 */
const FIXTURE_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAUAAAADICAIAAAAWZq/8AAAayUlEQVR42u2dX+wtVXXH1+x70gdrqAJqTf+AqAgaTfqgMSQQGixBufdSqya2SU1MbIzxHyCYhjRp0gdemvSBNCmxUG2uUDX1wdSooRYKFYm2MSaC7YNFQETbpqX8Ef+0PasP55w5e2b27L9r773WzN4P+uOeOTP7nDNr9lprfz9rdYgIuAVAQATAkD+24W/Z/RF3ucMbi0014XL7E2CHWwDscAuIHSDgtkME3Hbzrx7+sT/M/Zbdq+O39IcZTwjYeZ95esKO9tP5ThWh/153/7W/1PFfDu8+XLM/ErvdTWA8Eoenhf3V3EeOJuB/pPahJ1O1Hjk8bQcKEGE8PG/Wybt87++4y03eGGBXUVM1DO/LDf9N/4ng8Df0P/jg1dF7D28By1u6yeUGh8HwutqrhumbpwrDEwLxp/Od6vHzHb+V4xejHQvd8EgA3B+JpiOHE+wQACffKJqOBABt7v2R/U3WTac6mACYpjpzpGkCgIrOwCDWwITYs/dUTSaU154Pd0GiPUdOdfzdA2Sx570RwtBa+ut73fHQH2w7cv+Njk97uOvcRx5OO/kRht+NfuR0AsPP2H8HoyMVPwMDmgWzkj0fTklsJGF3fFV7Hk+VxJ4B9OVxeh8DGNbnWdvIsz6DaX0Gy/rsciV81mfVHGBiex493vdrFCd7Bk72DF6fDk0eKc56pBDnkUatz6B/H9P1GS3rs7crYVyfdwer5gATXm5oD6MXZ+15HGFi0QjT5AAXtGefUL83wuFjBzJ4pKHr89TkTFP1W5+7sPV5NwHVHGCqUF//eT0yRh33jBETez46z5UzRuP12ZzcQtNUI9Znc6g/napqDjCZK5EpA4yM7Tl/aMAqY+SR3IpYn82uBLininoMvBIHOFdoMMicLC8D7OdK0Nvz/KIXnDHqCDJG/VZt7OYT2l2JiFBfrcwBxhz2PHCeOWeMAuwZyO05ONTvPwRJxgiSMkbG9Rnqrc/9VFVzgAnsOTZjxDgD3JHbc1ioD/PajBoZI+AqDlHNAU6055mAVnwGmGgzOT7U99zRyZcx8hCHYHVxiGoOcMrl5tcZ8RngmuIQzXk2LnoJHin6Z4w8xCFQXRyimgMcHRogwrIzwHXEIQBuDXB8xghSMkYMxSFq5Q5wYqjPNgPMShwSZs+MM0YMxSFqPQsmrT27necozWChjBFbsdeBWMifMYrZ0ckuDumCXQm1Xjww4XLpznPDAw32PHGeMWPGKGZ9xrLrs89U1ZodYLa4Lys8cOW4bxlxSHSor9bpADPHfVnhgRxwX6iH+2KYeLO0OEQ1PFA87isQDxxP1YX7YlncF+rhvqFTVQ0PJMd9Gx4YGuoHZoyyr8+CxCGq4YH+U/XEfVllgNnhgVNXYgb3ZZgxYigO2dR3gH/uJrCP527ikBsPxH1BJO5bPjQY4r5QsUBcWXEIVai/qbNgbj4K/uN5Nx///tGNQnDfhgfS1spZKe7rdCU2pR3gzY2QMn7+jwEAnr2+Gu4L8gvE8RF7EeK+QIj7MhGHeK3Pm0IZ4BMfAcLx/D/Z//H0hwrsdVmc5yVkgMvggblxX4oCcRLFIaqER3riesg0zrqlRC5t0RngOpWAiDNGNAXiuIpDbKH+Jm8G+MR1kHuc9acAAE+9jyHuKyADXE8cIjFjVEkcYlufVcYdnQLW249f+LMce11Fcd/1iEMMzrOMjBFDcYjKhQeqa6HweMGt9HtdDQ/MjPuyKhAnURyyyaK+Km+9exv+GDz5HipXwrRg1ikQd/adt4P00QGcSHg7av8LcObEDSvBfZ2uBGFzs8Mba1nvbrzwNn64b2rGqA2T7yege2CBUJ+6uZn6cP0f9+y/SFRHk+O+qRmjNqbrsZDugblDfUW5ZcrBevc2/PEkdTQzPLBZ7PiHLNM9UEIteEW2ZcrHenfjnL+UivsanrdtTH+5/N0DgVAckqeyFyBRczP1IY6/8zlnSHDf6hngNkwun4zugRnFIWDmgePsmXe+Iw33rY8HtjE14QwF4orgvmTikN3XoAi2TLk5z/o49w4i3LcmHtjGJAaWi/sSiUMO94pK3TLl6Tzr40V/BQS4b1U8sI2Zm5It7ptXHNI/kpCguZmQXUNggfvG4YHNYs3px05A90B6cchxo+QopUwoKCXvqS0H9wXQpP9tDB/JFboHIhdxCB7rIaigLZaJbONaGT/3iz9DgvvWwomavZrWjfLdA6G+OORwIx7mhCpJfSVLewepuG81PLANk5ADJHQPpBSHHBfg/SvWfWCnPUtZfnfjJZ8tjfvS4YFtWIUc5XHfeuIQ7X17J5ioAI2w9EcJ3JewQFwbc5RnHdy3hjgE+lV3cDUVr76SSLDQ4L5QGPdtw5mIXngteC171TvPez94meorv+W3Fh4YUSCujVEMvLZa8PrFNSc6urlZvjp1+cYvfi7aec5TUCpE7NWGIQYW0D2QYH0eO8+gnyC6uZlsGFxW98A2ZkIfAd0DU8Uh887z7lmjwB/3FbqBZHg8SSsQ14YtnGPdPTBdHAKIaHKed0ep2AI0Yn94w/4t9wJxzV6nMENJnKhaLXgY+fWHBw32esrehY5vniLfeebfDbQN4xpSCieqiPtOnOfxHFXUBhKKx1hEdQ9sFjuTp1lyLXidWNCcZ+id591BKrIZkuAVmBIPLGTPbViEHIusBQ/mHavD5mcfCHvFwAu6iWR2A20DJlWmpXQPTMR9hymrcVFdLQZObYYkdAUW0j2wjcltKqV7YIQ4ZOI848R5Pj4xopubLWH/QUr3wEcv/wBuu/1h2w4QcHuY3hYQO9yC9dXDmbfHf+wPM77q9ZbDN7EdyIMPBx4/fX/XTo7szz0OGjyOFNI9MFgcoj8BjqY2cp7hYMaowqxU+j4wdq17IE1o0J91EQXi8nUPDFufwWSlM84zaDRSuJryZzeLM97/e/QULqZ7IFauHLKoAnGEuC8Q4779ojx1ng80EuJK1JSM8EBZ3UCnUy3b3RcE4b6J4hAc4756BktLRR997YTmZtI3H1bTDZQ4NCje3VdO90B63BfmM1h9UbuIhLPIRHRJ3Je/OISouy9BxmjZ3QO9xCFH59lMLMBAwXnMYA1ppFA15U//SJD1/u93TxXHfXmLQ+JC/QwZo2V3D/QUh8zhvrroSqca+gmmNTcTtfwuJwOc1Z4toYHmPIsvEFeqe2Ai7quLrvT1uI+G05qb/eQPRVjv/zx8WnDGyC4OKVYJyNETUF6BOBG4r8V53v1zbHMzDXASlb5igQdWEnulhQZLKhBXDveFRNzX4jzvzhTb3Axl+c9LyQDXEof0S8ICCsQVrQWPibivxXmG/QqMPvj+vBn/+A+4+8//enohGeBa4pCJ8yy9QByLWvDghfvqG0t9FkJfl9ObmyE8dxNn611OBriWOGRJBeLYiEM8cd/h8wp0894dktjcDJirspaTAa4lDjk2xZNfII6POMQb9x2mrAbH7G7WtOZmvek+9/sMrfdn3znNFA/MIQ7JYc/+BVyFFIirIA7p7LVyHLjvUQs9cJ6Peum05mb6Hz/6KM/QlyEemKt2NHVoIC1jBKzEId64r4/zjPrGkp6tTmhuNj3y2Rs4hb4ND0yzZ9NNJC5jhPXEITbcN9h5NuwJjxp8JzY3Oxzw7PUcZBsND+SP+4II3JdWHNLHsuiL+1qc5931UpqbzSS3nrmOieiq4YHFcV+WBeKYiEOicF+L82yPgdPs+ZkPcyAWGh5YHPflVyCOlTjEE/f1c553h6oA9VWQPT/9wfLWu6gMcC1xSE7cd8HdAx2hfhDui5qV4kC3AQYaKUJ9ZVdH9wc89f5y1vvIqYVlgOuIQzLgvjULxJUVh+TAfQ8/6Mh5Pi7dm0j1lWey+qn3ASK84Nacla5Ojh6JDQ+MD/WXVCBuEbjvYBE21ZqNbm4WYs///d5c1vvYyYYHLhb3BULct14t+DTcd5qgBj2ORtwk17Lzs+cnf2//xwtvJxBIfv/qvmRxwwMXi/vy7x7oDPXTnWdTRWh9mpsk9ZVNHT3zlv96NwDC2Z+ItN0fXL0r793wwGy4r/wCcZzEIYm47zSDNdh8AnMMTKGOttvzf77r+C/n3uEw2h+eHsQPiykQxxT3FV4gjo84hAL3dW4+beITVFT2/B+/7XcSNHf3bXhgYqhPjftWzxixEId4475gxX2dm08qVq2Rc32e89Wx4YEZQgPhBeJ4ikP8iQW04r7O+FkRGRgAyWby/JEmJ1B2BpiFOGQO903KGC25e2Bh3Ne5+aQyLph09qx/Z8vKAFcVh1hwX94ZI9a14ElxX+fmkyrnAKfYc+semCHUl9s9kHMt+OhaOehwnnGy+YS9kCO7A5xiz0N7aHggUahfAvfl1z0wd6if4DwP94TRM35WBRzgFHt2Oc8ND4wKDUhxX0ndA7OG+iPcFwhwX+fmkyoX0MaJQ1aAB5a2Z2zdAzOE+lPcFwlwX2etWVUuoA3ffJrP+iwKD5SI+66ne2BAqJ8B93XGz4p4waSzZ5fVNTywJu5bp0BcxxP3xRjcF7xwX2f8rDKoNYjsueGB5KF+fdx3ibXg44gF9MJ9nfGzyucAR9IONueZYwaYThySP9RPyxjBCrsHeia3nM5zLO7rjJ9VsYDWP1k97zwvIgNcS+wVifuuvXtgIO5rdZ79cF+YBwmn8bOqlaCas2cfYqHhgcGhPinuu5bugc5QPw/uG7T5pHI4wIn23PBA+tCgdQ/MIw7Ji/viwME2bj4pcgc4hXYwBXUND0wODShw37V1D4zGfYEU9x0/AiabTyp3QOufrI7AfSVlgGuJQxJwX97dA2nFm0iF+yIp7jt5BIyXblU4QUWL+/ItEMcN95XQPbDhvhG1ZhWhA8wd9y1WII6POORwPyyhQByfWvAFcV9n/KyoHOAUdXQh3LdExgiAQhxCjfviMgrEsRCHlMV9nfGzyhTQhiW3GGSAxeOB1LivjO6BXWlxSDbc18d5NsTPqkyCamm4L/9a8Gbcd3HdA6GsOCQj7uvjPBseASrdAeaA+64aDwzAfVv3wIRQvwbu69x8UjXUV+NLNTyQCe6LsnFfrID7esiVU3Bf5+aTYoD7NjywPO4LDfcNnqpRcYF5cV9n/FykuZkL911AgTgu4hBf3FdGgTguteDr4b7G+BkmDb6z44F23Hd5GeA6lYDScN+Vdg/MivtCKu7r3HxSVdRXSbhvwwPz4L5r7B6YBffVslOzzjNZ/Kzk4b4ND6TDfVv3wAy478RK9Y8YiPs642eVOeFcGvddCx6Yjvu27oEScF/n5hNVc7OAzeSGB9bFfaFegTiUVgueRK7swH3TNp+ompshCe67ajywFO6LDfcNwX0xN+6LNtzXufmkWOG+DQ8MDvUXi/tWFYewwX2dm0+qXPOUhgfmcCWWVCCOjTiED+7r3HxSZZqnZMF9kVM30CrikHDcl2+BOD7iELDIlUvjvvtnxLx4k7S52UyyekG4LydxSBTuy7lAXInugWG4L1bHfWfFm4ez5mxuZsd9Gx5YCvddT/dA4bivbfNp/Ag4fNBN7uYps7hvwwNTQv0Q3Jd7gTg+teBDcN9/+eszYB2vOPm2DJtPw0cAwiZr85Ro3LfhgbbQoOG+OUJ9D9z3nz/9CfAe3/n8Z/u/L7jqmky1Zjd51VcrxAMb7iuxFrwL9/32pz4OCePhL30OAC648lQo7uvcfNowxn1l4oHMcN/WPTAF933oztuBbjx819/s/jj/irdQbT6pTM1T2OK+kvBACtyXc4E4LuKQGWKB1nr18cjffYFq82mTq3lKwwPJQ31v3FdGgTgK3JdAHGIiFh664zbIPB65+4sAcN7lVyZuPimojvuyygCzEofE4r4L6h4IBcQhI+e5gPX249G/v8tJLNjFm/TNzdaD+xYNDVy473q6B1KG+hPn+aE7/hzKjsfu/dsU8aaibZ5SGfeFhdaC98B9C2eMBOO+x6uPnecHi1vv3obv+3J0rVlF3jyl4YH0of6SCsRVrwXfmXHfBz9Zx3p343tfuTuu1qwiVF+5nWfRGeBa4pBg3Ld1DwzGfeta7248fv89EeJNxQj35ZwBrrWZ7If7tu6BKbjvg5/8GPAYj3/13tBas4qsecrSM8CccV8ZBeLYiEP0bBAf692N7z9wXxD5pCBBrVER912FOMSK+worEMcS933wDC/r3dvw1/7Bv1xWSHMzO+7b8EDaSkAu3FdcgTgWteDHuC/f4VlrlqK5GcMMMAoVe3WLxn2hei14zs6zPp74+v3zzvOAu/BpbgbLxn05ikOIcd8VdA8MxH15Os/6+ME/PTDjPA/KZakU9VUu3HdleOB8rZzWPZDOlRjpFCQMn1qzEc3N8uO+q8IDXbVyWvdAglAfxgXiQMoY1ZrFca3Z+OZmTHDfpYlD5hc9eQXiWIlDtPdxkG34jB9+42u2clm4K6kT1TzFhvsuIAOcQRzytvtOg8DxgctuKY/7YhbcVy8QB4JWYHu5LBWpvlp0BjhHaCB0iK8FP6mVU4tYiBv/9s1/tJfLUnVx3xXhgXJNuIg4pBjuK+8HsJbLUnVx3/XggVLNl784JAT3lflL2MplhTU3K437LgkPFOxCy6wFDzMF4gT+BpZas8HNzRoeGBcaiDVg5uIQX9x39/8P3XmbuJ/g37/1DUutWZUR9214oCWjLygEkygOmevuK/uXMNSaVRlx34YHaq/KjYHzije77LivoceCRNudqTXr3dys4YGJ9ix5G0lWLXhbgTjJqy+Yas0qJrhvuQJxRcUh8ldgZt0D07r7LsN5HiDBquG+hSoByV2B+XQPTO3uK3gFhplyWfaidr64b8MDnfYMou8dIbXgndWVZTtCpnJZigT3bXig256lJrHk1IL36e4rOYsFJkGlosN9Gx5om6psIQeH7oFhuO/cHS83BjbXmlV0uG/DA61Tleu7leseSIH7jnsaDLrpCo+BDbVmlRv3bXgghT1Ll1KKwX2N6KxEkHDiQYOp1qxy475rxwOJQn2hQyTuq/vUgzv+orf/rrhf4JxXvcbgSgxopKmT1/BA6lBf9ApcrXtgOO6ryQyHELxkGmnqSvQfUtHivqwywKzEIdJj4LK14DEe9x1msMZlHGXaL+ilsHDwkFIN9y0RGoDoFbhs90DwFofALKNjzmBp6VtpNOG4HuXBjFHNS28aHkjZ3VduDIxQo3ugUxwCM7gvWu94wFe99XcEff1nX3jxXEXoUYNvk/Pc8ECSUF+yiI9zLXgLowN69TeDdy9v/TW5EsOidqHOM7TugT6hgXAiWBju69HSHhEvvOadYpbfeVdi94rKhPuuonug05UYNCgTDTMgo1rwZucZJ84zgqmlvSSHyO1K9FLKhgdm7u4LgovaFewe6CEOGd3NFpkhGmAH1AvEyfCg512JfQxcH/eViAc6p9rnUzqQLqMv1j0wHfd13vG78cpT7+DuP7/yIh9XQhlxX2h4YGKoP0HhJSexSnUPTMd9J8Xfpnd8v1694uTbmVuvjyuhRBaI4y/2MjiE0oUcmbsHUuC+qGV69LfibHVluc7zfvJqyRngWuKQIyUzqdUkkAcu0T2QCvc93vG6RHqUyD2e5+Vv+S3mzvO8K9E3+F4THli+u69wnl8c7oumlvYw0Usf4+eXv/k3OTvPTldCrQoPLBDqz93xok2YCPeF7LivuaU96gKmafx8wVXXMLLeEFdi3+C74YFkoYH5jt9rjMTGwJCxe2A47gvoZnQsLe2N8fMFV57iIdsIcyUAQDU8MC40MBILFo2R5Bg4b/fAUNw3xXm2bD697DdOMtA8B7sSquGBVKG+fQ9Tdl3oTN0DE3FfNOK+Ac7z6AFy/puurmm9Ua6EanggzVRdGmDhQo4M3QPz4L6hzvMoY3T+FW8u/P2ec+HFgH41Cca8EQCCanggCe7rtYcptLXltI8RUffAPLiv4453bj6d9+tXFbTeV4/hRxyzGVOQUH+QbRoemBoaAPhpjATHwIJwX+0H1aw0cPPpvMuvRITH7r0rc6UrlyuBbldCNTwwNTTw0xiJrolF3D0wO+5rXoRDN59+9bI35bLei17j5Uroc55xJTYS8cDS9oweuK9LYyRfyEHWPTA37mtvaR+0+fQrl16xexY8fv896V/muRe/9jhDf1cCbK7EZhkZ4Oq4r1NjJNiEWeC+Pne8gViYjZ8DM0a/fMnlgPj4A/fGfYkvevXrkNyVQNjFwA0PjA0NQjTAoldgBrivzx0/RyzMPwJwvLdszxj90hsv7Xewnvj6/fav7sWv/TWjeJPMlQAExE3DAyNdCYBADbBwIYco3Dds80m/lvfm00tff4m2EX34Y7xBbd5/Ru/KIU5XQjU8MCY0mHa+dmmMFtDgWxbuG7z55JExcpFPkfvPKa6EanhgTKgfrgEWLOTIhfsCFe4b4zz7Z4yyiTeTXYldg++GB1Lgvk4NsGAhRy7cF6lwX5xx82kyRlPxZgL5ROpKHLTQIKJAHBOx1wzu69FSQLSQQyruS5sxAiQgn6Iqh8y6EkpqBrgMHuiN+9qUvfLrQmfFfU13PCXuS5gxGswHycSbFtzX6UookRngMnhgIO5r1wCD/LrQmXBf1K0Ls+C+VBkjL/EmnSsBHq6EWhzum00cYsV9nRojyTTSEnDfQOc5IX4u60qohgd6hgaJGiO5hd3juweS4L51MkbJ8bMxrZ3BlVANDyTBfX01RkJhhgiciAr3RUrcNzFj5LX5pF8LNUfd5krEx8+q4YEkuK9zfZYNM0ThRDxx35SMUeTm09DBNrkS8fGzEpQBriP28sV9Heuz5CQWMe4LhLhvtoxRXvEmnSuhxGSAeeO+zvUZxDb4DsaJ/GrBM88YQabNp6krkSTe7Au7NzwwDfd1rs+SY+CwUB+dm0+QJ2OEMjefIL5yyHEfuOGBibive30WXpUyEfdFAtzXlTFKwH15iTdDXImNgAxwLXFIeksB7ba++Q1n+tNvjy/1J8HtQB68/xxeRwJgh1vdkPyPPLy0HV9leqQn7gvZcF+fjFFSgThe4k30Em+qZeO+8aHBAPdFQg0wli8QV6p7oNeRtTJGWGbzKb94c/ggUw0PJMF94zTAxQrElegeOL8+w0JwX5/Np/zx8/AhpUz39MrwwKkrkd5SwEcDXKZAXBmcyIr7ImfcV9Dmk6lyyP8DYktU9mHanSoAAAAASUVORK5CYII=";

const FIXTURE_FILE = {
  name: "chat-background-fixture.png",
  mimeType: "image/png",
  buffer: Buffer.from(FIXTURE_PNG_BASE64, "base64"),
};

/* ───────────────────────── 结果收集 ───────────────────────── */

const checks = [];
const failures = [];
const consoleErrors = [];
const screenshots = [];
const notes = [];
/** 需要写进 JSON 的实测证据（对比度采样等）。 */
const evidence = { contrast: [] };
let fatalError = null;

function check(id, ok, name, detail = "", severity = "major") {
  const entry = { id, name, ok: Boolean(ok), severity, detail: String(detail ?? "") };
  checks.push(entry);
  if (!entry.ok) failures.push(entry);
  const mark = entry.ok ? "✓" : "✗";
  console.log(`  ${mark} [${id}] ${name}${entry.ok || !detail ? "" : ` — ${detail}`}`);
  return entry.ok;
}

function note(text) {
  notes.push(text);
  console.log(`  · ${text}`);
}

/* ───────────────────────── 通用小工具 ───────────────────────── */

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const relative = (file) => path.relative(ROOT, file);

async function shot(page, name) {
  const file = path.join(OUT_DIR, `${PREFIX}-${name}`);
  await page.screenshot({ path: file, animations: "disabled" });
  screenshots.push(relative(file));
  return file;
}

async function readJson(file) {
  try {
    return JSON.parse(await readFile(file, "utf8"));
  } catch {
    return null;
  }
}

function normalizeImage(value) {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}

/** 解析 CSS 颜色字符串（rgb/rgba/color(srgb)/hex）。 */
function parseCssColor(text) {
  if (!text) return null;
  const value = String(text).trim().toLowerCase();
  if (value === "transparent" || value === "rgba(0, 0, 0, 0)") return { r: 0, g: 0, b: 0, a: 0 };
  let match = value.match(/^rgba?\(([^)]+)\)$/);
  if (match) {
    const parts = match[1].split(/[,\s/]+/).filter(Boolean).map(Number);
    if (parts.length >= 3 && parts.slice(0, 3).every((n) => Number.isFinite(n))) {
      return { r: parts[0], g: parts[1], b: parts[2], a: parts.length > 3 ? parts[3] : 1 };
    }
  }
  match = value.match(/^color\(srgb\s+([^)]+)\)$/);
  if (match) {
    const parts = match[1].split(/[\s/]+/).filter(Boolean).map(Number);
    if (parts.length >= 3 && parts.slice(0, 3).every((n) => Number.isFinite(n))) {
      return {
        r: parts[0] * 255,
        g: parts[1] * 255,
        b: parts[2] * 255,
        a: parts.length > 3 ? parts[3] : 1,
      };
    }
  }
  match = value.match(/^#([0-9a-f]{3,8})$/);
  if (match) {
    let digits = match[1];
    if (digits.length === 3 || digits.length === 4) {
      digits = digits.split("").map((c) => c + c).join("");
    }
    if (digits.length >= 6) {
      return {
        r: parseInt(digits.slice(0, 2), 16),
        g: parseInt(digits.slice(2, 4), 16),
        b: parseInt(digits.slice(4, 6), 16),
        a: digits.length >= 8 ? parseInt(digits.slice(6, 8), 16) / 255 : 1,
      };
    }
  }
  return null;
}

function channelLuminance(value) {
  const c = value / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function luminance(color) {
  if (!color) return null;
  return 0.2126 * channelLuminance(color.r) + 0.7152 * channelLuminance(color.g) + 0.0722 * channelLuminance(color.b);
}

function blend(foreground, background) {
  const alpha = Number.isFinite(foreground.a) ? foreground.a : 1;
  return {
    r: foreground.r * alpha + background.r * (1 - alpha),
    g: foreground.g * alpha + background.g * (1 - alpha),
    b: foreground.b * alpha + background.b * (1 - alpha),
    a: 1,
  };
}

function contrastRatio(foreground, background) {
  if (!foreground || !background) return null;
  const front = blend(foreground, background);
  const first = luminance(front);
  const second = luminance(background);
  if (first === null || second === null) return null;
  const light = Math.max(first, second);
  const dark = Math.min(first, second);
  return (light + 0.05) / (dark + 0.05);
}

function isLightColor(color) {
  const value = luminance(color);
  return value !== null && value > 0.42;
}

function isDarkColor(color) {
  const value = luminance(color);
  return value !== null && value < 0.22;
}

function alphaOf(color) {
  return color && Number.isFinite(color.a) ? color.a : 1;
}

/**
 * 壁纸是否真的替换了主题背景：把 chatState 里临时摘掉 data-chatbg 读到的
 * themeBaseline 和当前渲染值对比（背景图字符串变了，或背景色变了）。
 * 只比对「图片非 none」不够 —— paper 等主题本身就有 --theme-wall 背景图。
 */
function wallpaperApplied(state) {
  if (!state?.themeBaseline) return false;
  const currentImage = normalizeImage(state.chat?.backgroundImage);
  const baselineImage = normalizeImage(state.themeBaseline.chatBackgroundImage);
  if (currentImage !== baselineImage) return true;
  const current = state.chat?.background;
  const baseline = state.themeBaseline.chatBackgroundColor;
  if (!current || !baseline) return false;
  return (
    Math.abs(current.r - baseline.r) > 2 ||
    Math.abs(current.g - baseline.g) > 2 ||
    Math.abs(current.b - baseline.b) > 2 ||
    Math.abs(alphaOf(current) - alphaOf(baseline)) > 0.02
  );
}

/* ───────────────────────── 端口 / 冻结快照 / 服务 ───────────────────────── */

function portFree(port) {
  return new Promise((resolve) => {
    const socket = connect({ port, host: "127.0.0.1" });
    const done = (free) => {
      socket.destroy();
      resolve(free);
    };
    socket.setTimeout(700);
    socket.once("connect", () => done(false));
    socket.once("timeout", () => done(true));
    socket.once("error", () => done(true));
  });
}

async function pickPort(start) {
  for (let offset = 0; offset < 10; offset += 1) {
    const candidate = start + offset;
    if (PROTECTED_PORTS.has(candidate)) continue;
    if (await portFree(candidate)) return candidate;
  }
  throw new Error(`端口 ${start}–${start + 9} 都被占用，无法启动验收服务`);
}

/** 校验一份 dist 快照完整（index.html 引用的 /assets 都存在且非空）。 */
/** 读一份 dist 的指纹：build.json id + index.html 哈希 + assets 全部文件哈希（含文件名）。 */
async function distFingerprint(dir) {
  const build = await readJson(path.join(dir, "build.json"));
  const index = await readFile(path.join(dir, "index.html")).catch(() => null);
  if (!build?.id || !index) return null;
  const assetsDir = path.join(dir, "assets");
  const names = (await readdir(assetsDir).catch(() => [])).sort();
  if (names.length === 0) return null;
  const assetsHash = createHash("sha256");
  for (const name of names) {
    const content = await readFile(path.join(assetsDir, name)).catch(() => null);
    if (!content) continue;
    assetsHash.update(`${name}:${createHash("sha256").update(content).digest("hex")}\n`);
  }
  return {
    buildId: build.id,
    indexHash: createHash("sha256").update(index).digest("hex"),
    assetsHash: assetsHash.digest("hex"),
    assetCount: names.length,
  };
}

/**
 * 校验冻结快照「内部自洽」：index.html 引用的 /assets 都存在且非空，
 * 且 index.html 与某个 assets/*.js 都嵌入了 build.json 里的 build id。
 * 只查文件存在不够：并行会话仍在重建 dist 时，cp 可能拷到
 * 「index.html 是 A 构建、build.json 是 B 构建」的混合快照 ——
 * 那会让页面提示「发现新版本」，更糟的是可能验收了错误的 bundle。
 */
async function verifySnapshot(dir) {
  const problems = [];
  const html = await readFile(path.join(dir, "index.html"), "utf8").catch(() => null);
  if (!html) return { ok: false, problems: ["index.html 缺失"], buildId: null, jsCount: 0 };
  const build = await readJson(path.join(dir, "build.json"));
  const buildId = build?.id ?? null;
  if (!buildId) problems.push("build.json 无 id");
  else if (!html.includes(buildId)) problems.push(`index.html 未包含 build id（${buildId}）`);
  const refs = [...html.matchAll(/(?:href|src)="(\/assets\/[^"?]+)/g)].map((m) => m[1]);
  if (refs.length === 0) problems.push("index.html 未引用 /assets");
  for (const ref of refs) {
    const file = path.join(dir, ref.replace(/^\//, ""));
    const info = await readFile(file).catch(() => null);
    if (!info || info.length === 0) problems.push(`资源缺失或为空：${ref}`);
  }
  const assetsDir = path.join(dir, "assets");
  const names = await readdir(assetsDir).catch(() => []);
  const jsCount = names.filter((name) => name.endsWith(".js")).length;
  if (jsCount < 5) problems.push(`assets 下 js 数量异常：${jsCount}`);
  if (buildId) {
    let embedded = false;
    for (const name of names.filter((item) => item.endsWith(".js"))) {
      const text = await readFile(path.join(assetsDir, name), "utf8").catch(() => null);
      if (text && text.includes(buildId)) {
        embedded = true;
        break;
      }
    }
    if (!embedded) problems.push(`assets/*.js 没有嵌入 build id（${buildId}），疑似混合构建快照`);
  }
  return { ok: problems.length === 0, problems, buildId, jsCount };
}

/**
 * 把 dist 复制到 /tmp 快照并校验。复制前后再各取一次源 dist 指纹：
 * 指纹变化 = 复制期间别的会话重建了 dist，丢弃重试，最多 6 次。
 */
async function freezeDistSnapshot() {
  let last = null;
  for (let attempt = 1; attempt <= 6; attempt += 1) {
    const tempRoot = await mkdtemp(path.join(os.tmpdir(), "paopao-chatbg-e2e-"));
    const snapshot = path.join(tempRoot, "dist");
    const before = await distFingerprint(STATIC_DIR);
    if (!before) {
      last = "读不到 dist 指纹（index.html / build.json / assets 缺失）";
      await rm(tempRoot, { recursive: true, force: true });
      await sleep(800);
      continue;
    }
    try {
      await cp(STATIC_DIR, snapshot, { recursive: true });
    } catch (error) {
      last = `复制 dist 失败：${error.message}`;
      await rm(tempRoot, { recursive: true, force: true });
      await sleep(800);
      continue;
    }
    const after = await distFingerprint(STATIC_DIR);
    const frozen = await distFingerprint(snapshot);
    const integrity = await verifySnapshot(snapshot);
    const stable =
      Boolean(after) &&
      before.buildId === after.buildId &&
      before.indexHash === after.indexHash &&
      before.assetsHash === after.assetsHash;
    const identical =
      Boolean(frozen) &&
      frozen.buildId === before.buildId &&
      frozen.indexHash === before.indexHash &&
      frozen.assetsHash === before.assetsHash;
    if (stable && identical && integrity.ok) {
      return { tempRoot, snapshot, buildId: integrity.buildId, jsCount: integrity.jsCount, assetCount: before.assetCount };
    }
    last = !integrity.ok
      ? `快照不完整：${integrity.problems.join("; ")}`
      : !stable
        ? "dist 在复制期间被并发重建（指纹变化）"
        : "快照内容与源 dist 不一致（复制期间被改写）";
    note(`第 ${attempt} 次冻结 dist 快照失败（${last}），重试…`);
    await rm(tempRoot, { recursive: true, force: true });
    await sleep(900);
  }
  throw new Error(`冻结 dist 快照失败：${last ?? "未知原因"}`);
}

async function waitForVersion(baseUrl, timeoutMs, server) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (server.exited) throw new Error(`验收服务提前退出（code=${server.exited.code}）`);
    try {
      const response = await fetch(`${baseUrl}/api/version`, { signal: AbortSignal.timeout(1500) });
      if (response.ok) return await response.json();
    } catch {
      /* 还没起来 */
    }
    await sleep(250);
  }
  return null;
}

async function startServer(port, dbPath, staticDir, logFile) {
  const chunks = [];
  const child = spawn(process.execPath, [path.join(ROOT, "server/src/index.ts")], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(port),
      HOST: "127.0.0.1",
      DB_PATH: dbPath,
      STATIC_DIR: staticDir,
      NODE_ENV: "development",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const record = (chunk) => {
    chunks.push(chunk);
    if (chunks.length > 400) chunks.splice(0, chunks.length - 400);
  };
  child.stdout.on("data", record);
  child.stderr.on("data", record);
  const server = { child, exited: null, logFile, chunks };
  child.once("exit", (code, signal) => {
    server.exited = { code, signal };
  });
  const baseUrl = `http://127.0.0.1:${port}`;
  const version = await waitForVersion(baseUrl, 45000, server);
  if (!version) {
    throw new Error(`验收服务 ${port} 启动失败（45s 内 /api/version 未就绪）`);
  }
  const build = await readJson(path.join(staticDir, "build.json"));
  if (build?.id && version.id !== build.id) {
    throw new Error(`服务端 build id（${version.id}）与冻结快照（${build.id}）不一致`);
  }
  await writeFile(logFile, chunks.join(""));
  return { ...server, baseUrl, version };
}

async function stopServer(server) {
  if (!server?.child || server.exited) return;
  console.log(`→ 停止自己起的验收服务（pid=${server.child.pid}，端口见 ${relative(server.logFile)}）`);
  server.child.kill("SIGTERM");
  const deadline = Date.now() + 5000;
  while (!server.exited && Date.now() < deadline) await sleep(100);
  if (!server.exited) {
    server.child.kill("SIGKILL");
    await sleep(300);
  }
}

/* ───────────────────────── 页面 / 登录 / 会话 ───────────────────────── */

function trackPage(page, label) {
  page.on("pageerror", (error) => consoleErrors.push(`${label} pageerror: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(`${label} console: ${message.text()}`);
  });
}

async function login(page, name = "林一") {
  await page.goto(`${page.__baseUrl ?? ""}/`, { waitUntil: "networkidle", timeout: 45000 });
  if ((await page.locator(".app-shell").count()) === 0) {
    const demo = page.locator(".demo-account").filter({ hasText: name }).first();
    await demo.waitFor({ state: "visible", timeout: 25000 });
    await demo.click();
  }
  await page.waitForSelector(".app-shell", { timeout: 30000 });
  await page.waitForSelector(".conversation-list, .sidebar", { timeout: 25000 });
  await page.waitForTimeout(900);
}

async function openConversation(page, name) {
  const row = page
    .locator(".conversation")
    .filter({ has: page.locator(".conversation-name", { hasText: name }) })
    .first();
  await row.waitFor({ state: "visible", timeout: 20000 });
  await row.click();
  await page.waitForSelector('[data-testid="chat"]', { timeout: 20000 });
  await page.waitForSelector(".message-scroll", { timeout: 20000 });
  await page.waitForTimeout(650);
}

/**
 * 让演示账号「苏晚」把聊天标为已读：native.css 隐藏了「未读」状态文字，
 * 只有「已读」会真正渲染出 .message-status（否则状态对比度没有可测元素）。
 * 在同一个 DB 上打开一次苏晚的聊天即可，之后林一看到的最后一条自己消息就是「已读」。
 */
async function ensurePeerReadReceipts(browser, baseUrl) {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1,
    colorScheme: "light",
    locale: "zh-CN",
  });
  const page = await context.newPage();
  page.__baseUrl = baseUrl;
  trackPage(page, "read-receipts-helper");
  try {
    await login(page, "苏晚");
    const row = page
      .locator(".conversation")
      .filter({ has: page.locator(".conversation-name", { hasText: "林一" }) })
      .first();
    await row.waitFor({ state: "visible", timeout: 20000 });
    await row.click();
    await page.waitForSelector(".message-scroll", { timeout: 20000 });
    await page.waitForTimeout(1800);
  } finally {
    await context.close().catch(() => {});
  }
}

async function currentChat(page) {
  return page.evaluate(() => {
    const chat = document.querySelector('[data-testid="chat"]');
    const name = chat?.querySelector(".chat-name");
    return name ? name.textContent?.replace(/\s+/g, " ").trim() ?? "" : "";
  });
}

/* ───────────────────────── 聊天区 / 面板状态读取 ───────────────────────── */

async function chatState(page) {
  return page.evaluate(() => {
    const chat = document.querySelector('[data-testid="chat"]');
    if (!chat) return null;
    const canvas = document.createElement("canvas");
    canvas.width = 1;
    canvas.height = 1;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    const parse = (value) => {
      if (!value || value === "transparent") return { r: 0, g: 0, b: 0, a: 0 };
      context.clearRect(0, 0, 1, 1);
      context.fillStyle = "#010203";
      context.fillStyle = value;
      context.fillRect(0, 0, 1, 1);
      const data = context.getImageData(0, 0, 1, 1).data;
      return { r: data[0], g: data[1], b: data[2], a: data[3] / 255 };
    };
    const describe = (element) => {
      if (!element) return null;
      const style = getComputedStyle(element);
      return {
        text: (element.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 60),
        color: style.color,
        background: parse(style.backgroundColor),
        backgroundImage: style.backgroundImage,
        backdropFilter: style.backdropFilter,
        borderRadius: style.borderRadius,
      };
    };
    const button = document.querySelector('[data-testid="chat-background-button"]');
    /* 临时摘掉 data-chatbg / --cb-wall-image 读「主题原本」的聊天区背景，
       用来证明壁纸是替换而不是叠加主题背景；读完立即恢复，不影响页面状态。 */
    const themeBaseline = (() => {
      const hadChatbg = chat.getAttribute("data-chatbg");
      const hadInlineWall = chat.style.getPropertyValue("--cb-wall-image");
      if (hadChatbg !== null) chat.removeAttribute("data-chatbg");
      if (hadInlineWall) chat.style.removeProperty("--cb-wall-image");
      const scrollElement = chat.querySelector(".message-scroll");
      const snapshot = {
        chatBackgroundImage: getComputedStyle(chat).backgroundImage,
        chatBackgroundColor: parse(getComputedStyle(chat).backgroundColor),
        scrollBackgroundColor: scrollElement ? parse(getComputedStyle(scrollElement).backgroundColor) : null,
      };
      if (hadChatbg !== null) chat.setAttribute("data-chatbg", hadChatbg);
      if (hadInlineWall) chat.style.setProperty("--cb-wall-image", hadInlineWall);
      return snapshot;
    })();
    let storage = null;
    try {
      storage = JSON.parse(localStorage.getItem("paopao-chat-background") || "null");
    } catch {
      storage = "invalid";
    }
    return {
      dataChatbg: chat.getAttribute("data-chatbg"),
      dataMode: chat.getAttribute("data-mode"),
      inlineWall: chat.style.getPropertyValue("--cb-wall-image"),
      themeBaseline,
      buttonHasCustom: button ? button.classList.contains("has-custom") : null,
      chat: describe(chat),
      scroll: describe(chat.querySelector(".message-scroll")),
      head: describe(chat.querySelector(".chat-head")),
      composer: describe(chat.querySelector(".composer-wrap")),
      chatName: describe(chat.querySelector(".chat-name")),
      chatSub: describe(chat.querySelector(".chat-sub")),
      dateSeparator: describe(chat.querySelector(".date-separator")),
      status: describe(chat.querySelector(".message-status")),
      otherBubble: describe(chat.querySelector(".message-row.other .message-bubble")),
      ownBubble: describe(chat.querySelector(".message-row.own .message-bubble")),
      vars: {
        ink: getComputedStyle(chat).getPropertyValue("--ink").trim(),
        surface: getComputedStyle(chat).getPropertyValue("--surface").trim(),
        muted2: getComputedStyle(chat).getPropertyValue("--muted-2").trim(),
        accent: getComputedStyle(chat).getPropertyValue("--accent").trim(),
        cbWallImage: getComputedStyle(chat).getPropertyValue("--cb-wall-image").trim(),
      },
      storage,
      overflow: {
        docScrollWidth: document.documentElement.scrollWidth,
        docClientWidth: document.documentElement.clientWidth,
        innerWidth: window.innerWidth,
        chatScrollWidth: chat.scrollWidth,
        chatClientWidth: chat.clientWidth,
      },
      perf: document.documentElement.getAttribute("data-perf"),
      appearance: document.documentElement.getAttribute("data-appearance"),
      skin: document.documentElement.getAttribute("data-skin"),
    };
  });
}

async function modalState(page) {
  return page.evaluate(() => {
    const root = document.querySelector('[data-testid="chat-background-modal"]');
    if (!root || root.getClientRects().length === 0) return null;
    const query = (testId) => document.querySelector(`[data-testid="${testId}"]`);
    const canvas = document.createElement("canvas");
    canvas.width = 1;
    canvas.height = 1;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    const parse = (value) => {
      if (!value || value === "transparent") return { r: 0, g: 0, b: 0, a: 0 };
      context.clearRect(0, 0, 1, 1);
      context.fillStyle = "#010203";
      context.fillStyle = value;
      context.fillRect(0, 0, 1, 1);
      const data = context.getImageData(0, 0, 1, 1).data;
      return { r: data[0], g: data[1], b: data[2], a: data[3] / 255 };
    };
    const preview = query("cb-preview");
    const description = (element) => {
      if (!element) return null;
      const style = getComputedStyle(element);
      return {
        backgroundImage: style.backgroundImage,
        background: parse(style.backgroundColor),
        text: (element.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 400),
        rect: element.getBoundingClientRect().toJSON(),
      };
    };
    const cards = {};
    for (const id of ["theme", "mist", "sand", "mint", "blossom", "paper", "dusk", "night", "aurora"]) {
      const card = query(`cb-preset-${id}`);
      const wall = card ? card.querySelector(".cb-wall, .cb-wall-theme, .cb-wall-image") ?? card : null;
      cards[id] = card
        ? {
            exists: true,
            selected: card.classList.contains("is-on"),
            wallBackgroundImage: wall ? getComputedStyle(wall).backgroundImage : null,
            wallDataChatbg: wall?.getAttribute("data-chatbg") ?? null,
            rect: card.getBoundingClientRect().toJSON(),
          }
        : { exists: false };
    }
    const scopeCurrent = query("cb-scope-current");
    const scopeAll = query("cb-scope-all");
    const applyAll = query("cb-apply-all");
    const upload = query("cb-upload");
    const uploadThumb = upload?.querySelector(".cb-wall, .cb-wall-image");
    const rootRect = root.getBoundingClientRect();
    return {
      text: (root.textContent ?? "").replace(/\s+/g, " ").trim(),
      scopeCurrent: scopeCurrent
        ? {
            exists: true,
            selected: scopeCurrent.getAttribute("aria-selected"),
            text: (scopeCurrent.textContent ?? "").trim(),
          }
        : { exists: false },
      scopeAll: scopeAll
        ? {
            exists: true,
            selected: scopeAll.getAttribute("aria-selected"),
            text: (scopeAll.textContent ?? "").trim(),
          }
        : { exists: false },
      preview: preview
        ? {
            ...description(preview),
            dataChatbg: preview.getAttribute("data-chatbg"),
            inlineWall: preview.style.getPropertyValue("--cb-wall-image"),
            bubbleCount:
              preview.querySelectorAll(".cb-preview-bubble, .message-bubble").length,
          }
        : null,
      cards,
      has: {
        theme: Boolean(query("cb-preset-theme")),
        upload: Boolean(upload),
        uploadInput: Boolean(query("cb-upload-input")),
        applyAll: Boolean(applyAll),
        applyAllVisible: applyAll ? applyAll.getClientRects().length > 0 : false,
        reset: Boolean(query("cb-reset")),
        cancel: Boolean(query("cb-cancel")),
        done: Boolean(query("cb-done")),
      },
      uploadThumb: uploadThumb
        ? {
            backgroundImage: getComputedStyle(uploadThumb).backgroundImage,
          }
        : null,
      size: {
        docScrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
        rootScrollWidth: root.scrollWidth,
        rootClientWidth: root.clientWidth,
        rootRect: rootRect.toJSON(),
      },
    };
  });
}

async function readBgStorage(page) {
  return page.evaluate(() => {
    try {
      return JSON.parse(localStorage.getItem("paopao-chat-background") || "null");
    } catch {
      return "invalid";
    }
  });
}

/* ───────────────────────── 面板操作 ───────────────────────── */

async function waitForChatbg(page, value, timeout = 8000) {
  await page.waitForFunction(
    (expected) => {
      const chat = document.querySelector('[data-testid="chat"]');
      const actual = chat?.getAttribute("data-chatbg") ?? null;
      return expected === null ? actual === null : actual === expected;
    },
    value,
    { timeout },
  );
}

async function openChatBackground(page, { mobile = false } = {}) {
  if (mobile) {
    // 2026-11-13 M-05：手机「⋯」菜单改为底部 Action Sheet（[data-testid="chat-more-sheet"]）��
    await page.locator('[aria-label="更多"]').first().click();
    const sheet = page.locator('[data-testid="chat-more-sheet"]').first();
    await sheet.waitFor({ state: "visible", timeout: 8000 });
    const menuItem = sheet.locator('[data-testid="menu-chat-background"]');
    await menuItem.waitFor({ state: "visible", timeout: 8000 });
    await menuItem.first().click();
  } else {
    const button = page.locator('[data-testid="chat-background-button"]').first();
    await button.waitFor({ state: "visible", timeout: 8000 });
    await button.click();
  }
  await page.waitForSelector('[data-testid="chat-background-modal"]', { state: "visible", timeout: 10000 });
  await page.waitForTimeout(500);
}

async function closeChatBackground(page, action = "done") {
  const target = page.locator(`[data-testid="${action === "cancel" ? "cb-cancel" : "cb-done"}"]`).first();
  await target.waitFor({ state: "visible", timeout: 8000 });
  await target.click();
  const closed = await page
    .waitForSelector('[data-testid="chat-background-modal"]', { state: "detached", timeout: 6000 })
    .then(() => true)
    .catch(() => false);
  await page.waitForTimeout(400);
  return closed;
}

/* ───────────────────────── 真实渲染像素对比度 ───────────────────────── */

/**
 * 对比度采样：在目标文字元素附近取「背景点」→ 截图（CSS 像素 1:1）→ 浏览器解码 PNG
 * 取像素色 → 与 computed text color 算 WCAG 对比度，取所有采样点的最差值。
 * 这样渐变壁纸 / 自定义图片 / 头部 backdrop blur 都是按真实渲染结果算的。
 */
async function measureContrast(page, targets) {
  const info = await page.evaluate((items) => {
    const chat = document.querySelector('[data-testid="chat"]');
    if (!chat) return { error: "找不到 .chat" };
    const chatRect = chat.getBoundingClientRect();
    const viewport = { width: window.innerWidth, height: window.innerHeight };
    const insideChat = (x, y) =>
      x >= chatRect.left + 1 && x <= chatRect.right - 1 && y >= chatRect.top + 1 && y <= chatRect.bottom - 1;
    const describe = (element) => {
      const style = getComputedStyle(element);
      return { color: style.color, text: (element.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 40) };
    };
    return {
      targets: items.map((item) => {
        const element = document.querySelector(item.selector);
        if (!element || element.getClientRects().length === 0) {
          return { id: item.id, selector: item.selector, missing: true };
        }
        const rect = element.getBoundingClientRect();
        const centerX = rect.left + rect.width / 2;
        const centerY = rect.top + rect.height / 2;
        const rawPoints = [];
        if (item.inside) {
          rawPoints.push(
            [rect.left + 8, centerY],
            [rect.right - 8, centerY],
            [centerX, rect.top + 8],
            [centerX, rect.bottom - 8],
          );
        } else {
          for (const pad of item.pads ?? [14, 40, 90]) {
            rawPoints.push([rect.right + pad, centerY], [rect.left - pad, centerY]);
          }
          if (item.spread) {
            for (const ratio of [0.1, 0.25, 0.75, 0.9]) {
              rawPoints.push([rect.left + rect.width * ratio, centerY]);
            }
          }
          for (const point of item.extra ?? []) rawPoints.push(point);
        }
        const accepted = [];
        for (const [rawX, rawY] of rawPoints) {
          const x = Math.round(Math.min(viewport.width - 1, Math.max(1, rawX)));
          const y = Math.round(Math.min(viewport.height - 1, Math.max(1, rawY)));
          if (!insideChat(x, y)) continue;
          const hit = document.elementFromPoint(x, y);
          if (!hit) continue;
          if (item.inside) {
            const bubble = document.querySelector(item.selector);
            if (!(bubble && (hit === bubble || bubble.contains(hit)))) continue;
          } else if (!(hit === element || element.contains(hit) || hit.contains(element))) {
            if (hit.closest(".message-bubble, .avatar, img, svg, button, .chat-actions, .menu-wrap, .composer"))
              continue;
          }
          accepted.push([x, y]);
        }
        return { id: item.id, selector: item.selector, ...describe(element), points: accepted };
      }),
      chatRect: chatRect.toJSON(),
    };
  }, targets);
  if (info.error) return [{ error: info.error }];
  const request = [];
  info.targets.forEach((target, targetIndex) => {
    for (const [x, y] of target.points ?? []) request.push({ targetIndex, x, y });
  });
  let pixels = [];
  if (request.length > 0) {
    const buffer = await page.screenshot({ scale: "css", animations: "disabled", caret: "hide" });
    const dataUrl = `data:image/png;base64,${buffer.toString("base64")}`;
    pixels = await page.evaluate(
      async ({ dataUrl: source, request: points }) => {
        const image = new Image();
        image.src = source;
        await image.decode();
        const canvas = document.createElement("canvas");
        canvas.width = image.width;
        canvas.height = image.height;
        const context = canvas.getContext("2d", { willReadFrequently: true });
        context.drawImage(image, 0, 0);
        return points.map(({ targetIndex, x, y }) => {
          const data = context.getImageData(x, y, 1, 1).data;
          return { targetIndex, x, y, r: data[0], g: data[1], b: data[2], a: data[3] / 255 };
        });
      },
      { dataUrl, request },
    );
  }
  return info.targets.map((target, index) => {
    if (target.missing) return { id: target.id, selector: target.selector, missing: true, ok: false };
    const samples = pixels.filter((pixel) => pixel.targetIndex === index);
    if (samples.length === 0) {
      return { id: target.id, selector: target.selector, ok: false, skipped: true, reason: "没有可采样的背景点", text: target.text, color: target.color };
    }
    const foreground = parseCssColor(target.color);
    let worst = null;
    for (const sample of samples) {
      const background = { r: sample.r, g: sample.g, b: sample.b, a: 1 };
      const ratio = contrastRatio(foreground, background);
      if (worst === null || ratio < worst.ratio) {
        worst = { ratio, background, point: [sample.x, sample.y] };
      }
    }
    return {
      id: target.id,
      selector: target.selector,
      ok: worst.ratio >= MIN_CONTRAST,
      ratio: Math.round(worst.ratio * 100) / 100,
      minRatio: Math.round(worst.ratio * 100) / 100,
      foreground: target.color,
      background: `rgb(${Math.round(worst.background.r)}, ${Math.round(worst.background.g)}, ${Math.round(worst.background.b)})`,
      point: worst.point,
      sampleCount: samples.length,
      text: target.text,
    };
  });
}

/** 对一张聊天页跑 §5.11 的对比度审计（日期 / 状态 / 头部副标题 / 对方气泡）。 */
async function contrastAudit(page, label, severity = "major") {
  const results = await measureContrast(page, [
    { id: "date", selector: ".date-separator", spread: true, pads: [16] },
    { id: "status", selector: ".message-status", pads: [10, 24] },
    { id: "subtitle", selector: ".chat-sub", pads: [16, 48] },
    { id: "other-bubble", selector: ".message-row.other .message-bubble", inside: true },
  ]);
  const output = { label, results };
  for (const result of results) {
    const targetSeverity = result.id === "status" ? "minor" : severity;
    if (result.error) {
      check(`${label}-contrast-error`, false, `${label} 对比度采样失败`, result.error, "major");
      continue;
    }
    if (result.missing) {
      if (result.id === "status") {
        // 「未读」状态被 native.css 隐藏属于当前产品设计；没有可见状态文字时跳过该项（记录原因，不算失败）。
        note(`${label}：.message-status 未渲染（通常为「未读」被设计隐藏），跳过状态文字对比度`);
      } else {
        check(`${label}-contrast-${result.id}`, false, `${label} 对比度：找不到 ${result.selector}`, "", "minor");
      }
      continue;
    }
    if (result.skipped) {
      if (result.id === "status") {
        note(`${label}：.message-status 没有可用背景采样点，跳过状态文字对比度`);
      } else {
        check(`${label}-contrast-${result.id}`, false, `${label} 对比度：${result.selector} 无可用背景采样点`, result.reason ?? "", "minor");
      }
      continue;
    }
    check(
      `${label}-contrast-${result.id}`,
      result.ok,
      `${label} 对比度 ${result.selector} ≥ ${MIN_CONTRAST}:1`,
      `实测 ${result.ratio}:1（前景 ${result.foreground} / 背景 ${result.background}，${result.sampleCount} 个采样点）`,
      targetSeverity,
    );
  }
  output.statusMeasured = results.some((result) => result.id === "status" && !result.missing && !result.skipped);
  return output;
}

/* ───────────────────────── 主流程 ───────────────────────── */

const runState = {
  baseUrl: BASE_URL_ENV,
  buildId: null,
  startedAt: Date.now(),
  tempRoot: null,
  server: null,
};

async function main() {
  await mkdir(OUT_DIR, { recursive: true });
  await mkdir(LOG_DIR, { recursive: true });

  let browser = null;
  let baseUrl = runState.baseUrl;

  try {
    if (!baseUrl) {
      if (PROTECTED_PORTS.has(PORT)) throw new Error(`拒绝使用受保护端口 ${PORT}（禁止 8787/8788/8803）`);
      const frozen = await freezeDistSnapshot();
      runState.tempRoot = frozen.tempRoot;
      runState.buildId = frozen.buildId;
      note(`冻结 dist 快照：${relative(frozen.snapshot)}（build=${frozen.buildId}，js=${frozen.jsCount}）`);
      const port = await pickPort(PORT);
      if (port !== PORT) note(`端口 ${PORT} 被占用，改用 ${port}`);
      const dbPath = path.join(frozen.tempRoot, "db.sqlite");
      const logFile = path.join(frozen.tempRoot, "server.log");
      runState.server = await startServer(port, dbPath, frozen.snapshot, logFile);
      baseUrl = runState.server.baseUrl;
      runState.baseUrl = baseUrl;
      note(`验收服务：${baseUrl}（全新 DB ${relative(dbPath)}）`);
    } else {
      note(`复用已有服务：${baseUrl}（跳过冻结快照与自起服务）`);
    }

    browser = await chromium.launch({ headless: HEADLESS });
    /** 给 login() 用的当前 baseUrl。 */
    const newContextPage = async (context, label) => {
      const page = await context.newPage();
      page.__baseUrl = baseUrl;
      trackPage(page, label);
      return page;
    };

    /* ── §5.1 登录 → 打开普通聊天 → 头部按钮 → 面板默认作用域 ── */
    console.log("\n[1/12] 登录 → 打开普通聊天 → 打开聊天背景面板");
    const desktopContext = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 1,
      colorScheme: "light",
      locale: "zh-CN",
    });
    const page = await newContextPage(desktopContext, "desktop");
    await login(page);
    check("T01-login", (await page.locator(".app-shell").count()) === 1, "演示账号一键登录成功");
    await openConversation(page, "陈默");
    check("T01-chat-open", (await currentChat(page)).includes("陈默"), "打开普通聊天「陈默」");

    const before = await chatState(page);
    check("T01-no-bg-initially", before?.dataChatbg === null, "干净状态下 .chat 没有 data-chatbg（跟随主题）");
    check(
      "T01-header-button",
      await page.locator('[data-testid="chat-background-button"]').first().isVisible(),
      "聊天头部存在「聊天背景」按钮",
    );
    await shot(page, "01-chat-before.png");

    await openChatBackground(page);
    let modal = await modalState(page);
    check("T01-modal-open", Boolean(modal), "点击按钮后面板打开（chat-background-modal 可见）");
    check(
      "T01-scope-default-current",
      modal?.scopeCurrent?.exists && modal.scopeCurrent.selected === "true" && modal.scopeAll.selected === "false",
      "默认作用域 = 仅当前会话",
      `scope-current=${modal?.scopeCurrent?.selected} scope-all=${modal?.scopeAll?.selected}`,
    );
    check(
      "T01-scope-current-name",
      (modal?.scopeCurrent?.text ?? "").includes("陈默"),
      "作用范围按钮显示当前会话名",
      modal?.scopeCurrent?.text,
    );
    const presetIds = ["theme", "mist", "sand", "mint", "blossom", "paper", "dusk", "night", "aurora"];
    const missingCards = presetIds.filter((id) => !modal?.cards?.[id]?.exists);
    check("T01-cards", missingCards.length === 0, "面板有「跟随主题」+ 8 张预置壁纸 + 从相册选择", `缺少：${missingCards.join(",")}`);
    check("T01-upload", Boolean(modal?.has.upload) && Boolean(modal?.has.uploadInput), "「从相册选择」按钮与隐藏 file input 存在");
    check("T01-footer", Boolean(modal?.has.reset) && Boolean(modal?.has.cancel) && Boolean(modal?.has.done), "面板有跟随默认 / 取消 / 完成");
    check(
      "T01-preview-bubbles",
      (modal?.preview?.bubbleCount ?? 0) >= 3,
      "预览区有 3 条 mock 气泡",
      `实际 ${modal?.preview?.bubbleCount ?? 0}`,
    );
    await shot(page, "01-modal-open.png");
    await closeChatBackground(page, "cancel");
    check("T01-cancel-no-change", (await chatState(page))?.dataChatbg === null, "取消后面板关闭且没有写入背景");

    /* ── §5.2 选「雾」→ 生效 / message-scroll 透明 / 预览一致 ── */
    console.log("\n[2/12] 选「雾」→ 聊天区生效 + message-scroll 透明 + 预览一致");
    await openChatBackground(page);
    await page.locator('[data-testid="cb-preset-mist"]').first().click();
    await waitForChatbg(page, "mist");
    await page.waitForTimeout(500);
    let state = await chatState(page);
    check("T02-data-chatbg", state?.dataChatbg === "mist", ".chat 有 data-chatbg=mist");
    check(
      "T02-chat-background",
      wallpaperApplied(state) && normalizeImage(state?.chat?.backgroundImage) !== "none",
      "聊天区壁纸背景已生效（替换掉主题背景）",
      `background-image=${normalizeImage(state?.chat?.backgroundImage).slice(0, 90)} / 主题基线=${normalizeImage(state?.themeBaseline?.chatBackgroundImage).slice(0, 90)}`,
    );
    check(
      "T02-scroll-transparent",
      alphaOf(state?.scroll?.background) <= 0.02,
      ".message-scroll 背景透明（壁纸没有被吃掉）",
      `background-color alpha=${alphaOf(state?.scroll?.background)}`,
      "blocker",
    );
    check(
      "T02-head-translucent",
      alphaOf(state?.head?.background) > 0.02 && alphaOf(state?.head?.background) < 0.995,
      "聊天头部半透明",
      `alpha=${alphaOf(state?.head?.background)}`,
    );
    modal = await modalState(page);
    check("T02-preview-data-chatbg", modal?.preview?.dataChatbg === "mist", "面板预览 data-chatbg=mist");
    check(
      "T02-preview-parity",
      normalizeImage(modal?.preview?.backgroundImage) === normalizeImage(state?.chat?.backgroundImage) &&
        normalizeImage(state?.chat?.backgroundImage) !== "none",
      "面板预览与聊天区使用同一套壁纸背景",
      `preview=${normalizeImage(modal?.preview?.backgroundImage).slice(0, 120)} / chat=${normalizeImage(state?.chat?.backgroundImage).slice(0, 120)}`,
    );
    await shot(page, "02-mist-modal.png");
    const doneClosed = await closeChatBackground(page, "done");
    check("T02-done-closes", doneClosed, "「完成」关闭面板");
    state = await chatState(page);
    check("T02-persist-in-chat", state?.dataChatbg === "mist", "「完成」后聊天区仍是雾");
    const mistStorage = await readBgStorage(page);
    const conversationKeys = Object.keys(mistStorage?.conversations ?? {});
    check(
      "T02-storage-conversation",
      conversationKeys.length === 1 && mistStorage.conversations[conversationKeys[0]]?.preset === "mist",
      "localStorage 只给当前会话写了一条 mist 覆盖",
      JSON.stringify(mistStorage?.conversations ?? {}),
    );
    check("T02-button-custom", state?.buttonHasCustom === true, "头部按钮带 has-custom 标记");
    await shot(page, "02-mist-chat.png");

    /* ── §5.3 另一个聊天没有背景（不同人不同背景） ── */
    console.log("\n[3/12] 切到另一个聊天 → 不受影响");
    await openConversation(page, "苏晚");
    state = await chatState(page);
    check("T03-isolated", state?.dataChatbg === null, "另一个聊天没有 data-chatbg（不同人不同背景）");
    check("T03-no-wall-var", !state?.inlineWall, "另一个聊天没有 --cb-wall-image 内联变量");
    check("T03-button-not-custom", state?.buttonHasCustom === false, "另一个聊天的头部按钮没有 has-custom");
    check(
      "T03-scroll-theme-surface",
      alphaOf(state?.scroll?.background) > 0.5,
      "另一个聊天 message-scroll 仍是主题底色（没有被全局透明化）",
      `alpha=${alphaOf(state?.scroll?.background)}`,
    );
    await shot(page, "03-other-chat.png");

    /* ── §5.4 应用到所有聊天（所有人同一个背景） ── */
    console.log("\n[4/12] 把「雾」应用到所有聊天 → 另一个聊天也生效");
    await openConversation(page, "陈默");
    await openChatBackground(page);
    modal = await modalState(page);
    check("T04-reopen-shows-current", modal?.scopeCurrent?.selected === "true", "重新打开面板默认回到当前会话作用域");
    check("T04-current-label", (modal?.text ?? "").includes("雾"), "面板显示当前背景「雾」");
    await page.locator('[data-testid="cb-apply-all"]').first().click();
    await page.waitForTimeout(600);
    const toastText = (await page.locator(".toast").first().textContent().catch(() => "")) ?? "";
    check("T04-toast", toastText.includes("已应用到所有聊天"), "点击「把这套背景用到所有聊天」后有 toast 提示", toastText);
    modal = await modalState(page);
    check("T04-scope-switched", modal?.scopeAll?.selected === "true", "应用后面板作用域切到「所有聊天」");
    const allStorage = await readBgStorage(page);
    check(
      "T04-storage-global",
      allStorage?.global?.preset === "mist" && Object.keys(allStorage?.conversations ?? {}).length === 0,
      "localStorage：全局=mist，且清空所有单独设置",
      JSON.stringify({ global: allStorage?.global, conversations: Object.keys(allStorage?.conversations ?? {}) }),
    );
    await closeChatBackground(page, "done");
    await openConversation(page, "苏晚");
    await page.waitForTimeout(400);
    state = await chatState(page);
    check("T04-other-chat-applied", state?.dataChatbg === "mist", "另一个聊天也出现 data-chatbg=mist（所有人同一个背景）");
    await shot(page, "04-apply-all.png");

    /* ── §5.5 上传自定义图片 ── */
    console.log("\n[5/12] 从相册上传自定义背景图");
    await openConversation(page, "陈默");
    await openChatBackground(page);
    await page.locator('[data-testid="cb-upload-input"]').setInputFiles(FIXTURE_FILE);
    await waitForChatbg(page, "image", 20000);
    await page.waitForTimeout(800);
    state = await chatState(page);
    check("T05-data-image", state?.dataChatbg === "image", "当前聊天 data-chatbg=image");
    check(
      "T05-inline-wall-var",
      /^url\("data:image\/(png|jpeg|webp|gif)/.test(state?.inlineWall ?? ""),
      '--cb-wall-image 是 url("data:image/…")',
      (state?.inlineWall ?? "").slice(0, 60),
      "blocker",
    );
    check(
      "T05-computed-image",
      /url\("data:image\//.test(state?.chat?.backgroundImage ?? "") && wallpaperApplied(state),
      "聊天区 computed background-image 含自定义图片（替换掉主题背景）",
      normalizeImage(state?.chat?.backgroundImage).slice(0, 110),
    );
    modal = await modalState(page);
    check(
      "T05-preview-sync",
      modal?.preview?.dataChatbg === "image" && /url\("data:image\//.test(modal?.preview?.backgroundImage ?? ""),
      "面板预览同步显示自定义图片",
    );
    const imageStorage = await readBgStorage(page);
    const imageEntries = Object.entries(imageStorage?.images ?? {});
    check(
      "T05-storage-image",
      imageEntries.length === 1 && /^data:image\//.test(imageEntries[0]?.[1]?.url ?? ""),
      "localStorage 里能找到自定义图片记录",
      `images=${imageEntries.length}`,
    );
    const imageId = imageEntries[0]?.[0];
    const referencedChoices = [
      imageStorage?.global,
      ...Object.values(imageStorage?.conversations ?? {}),
    ].filter(Boolean);
    check(
      "T05-choice-references-image",
      referencedChoices.some((choice) => choice.kind === "image" && choice.imageId === imageId),
      "会话 / 全局选择引用了这张图片记录",
    );
    check("T05-global-kept", imageStorage?.global?.preset === "mist", "全局默认背景仍是雾（上传只改当前聊天）");
    await shot(page, "05-image-modal.png");
    await closeChatBackground(page, "done");
    await shot(page, "05-image-chat.png");
    await openConversation(page, "苏晚");
    check("T05-other-still-mist", (await chatState(page))?.dataChatbg === "mist", "另一个聊天仍是全局的雾（没被图片覆盖）");

    /* ── §5.6 刷新后保留 ── */
    console.log("\n[6/12] 刷新页面 → 设置还在");
    await page.reload({ waitUntil: "networkidle", timeout: 45000 });
    await page.waitForSelector(".app-shell", { timeout: 30000 });
    await page.waitForTimeout(1400);
    await openConversation(page, "陈默");
    state = await chatState(page);
    check(
      "T06-reload-conversation-image",
      state?.dataChatbg === "image" && /url\("data:image\//.test(state?.inlineWall ?? ""),
      "刷新后当前聊天的自定义图片还在（localStorage 持久化）",
    );
    await openConversation(page, "苏晚");
    check("T06-reload-global", (await chatState(page))?.dataChatbg === "mist", "刷新后全局默认背景「雾」还在");
    await openConversation(page, "陈默");
    await shot(page, "06-after-reload.png");

    /* ── §5.7 取消 / ESC 还原、跟随默认 / 恢复跟随主题 ── */
    console.log("\n[7/12] 取消 / ESC 不保存；跟随默认 / 恢复跟随主题回落");
    const originalStorage = JSON.stringify(await readBgStorage(page));
    await openChatBackground(page);
    await page.locator('[data-testid="cb-preset-dusk"]').first().click();
    await waitForChatbg(page, "dusk");
    check("T07-live-preview", (await chatState(page))?.dataChatbg === "dusk", "选择立即实时预览（未点完成也生效）");
    await closeChatBackground(page, "cancel");
    state = await chatState(page);
    check("T07-cancel-restore", state?.dataChatbg === "image", "取消还原到打开面板前的自定义图片");
    check(
      "T07-cancel-storage",
      JSON.stringify(await readBgStorage(page)) === originalStorage,
      "取消不写 localStorage",
    );
    await openChatBackground(page);
    await page.locator('[data-testid="cb-preset-mint"]').first().click();
    await waitForChatbg(page, "mint");
    await page.keyboard.press("Escape");
    await page.waitForTimeout(700);
    const escClosed = (await page.locator('[data-testid="chat-background-modal"]').count()) === 0;
    check("T07-esc-close", escClosed, "ESC 关闭面板");
    state = await chatState(page);
    check("T07-esc-restore", state?.dataChatbg === "image", "ESC 也完整还原到打开面板前");
    await openChatBackground(page);
    await page.locator('[data-testid="cb-reset"]').first().click();
    await page.waitForTimeout(400);
    state = await chatState(page);
    check("T07-follow-default-conversation", state?.dataChatbg === "mist", "会话「跟随默认」回落到全局的雾");
    await closeChatBackground(page, "done");
    const resetStorage = await readBgStorage(page);
    check(
      "T07-follow-default-storage",
      Object.keys(resetStorage?.conversations ?? {}).length === 0 && resetStorage?.global?.preset === "mist",
      "跟随默认删除会话覆盖、保留全局设置",
    );
    await openChatBackground(page);
    await page.locator('[data-testid="cb-scope-all"]').first().click();
    await page.waitForTimeout(250);
    await page.locator('[data-testid="cb-reset"]').first().click();
    await page.waitForTimeout(400);
    await closeChatBackground(page, "done");
    state = await chatState(page);
    check("T07-follow-theme", state?.dataChatbg === null, "全局「恢复跟随主题」后 .chat 没有 data-chatbg");
    const clearedStorage = await readBgStorage(page);
    check(
      "T07-follow-theme-storage",
      !clearedStorage?.global && Object.keys(clearedStorage?.conversations ?? {}).length === 0,
      "恢复跟随主题后 localStorage 无全局 / 会话覆盖",
    );
    await shot(page, "07-follow-theme.png");

    /* ── §5.8 无覆盖时与干净主题一致 ── */
    console.log("\n[8/12] 无覆盖时与「改版前」主题一致");
    const cleanContext = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 1,
      colorScheme: "light",
      locale: "zh-CN",
    });
    const cleanPage = await newContextPage(cleanContext, "clean-baseline");
    await login(cleanPage);
    await openConversation(cleanPage, "陈默");
    const cleanState = await chatState(cleanPage);
    await cleanContext.close();
    state = await chatState(page);
    const signature = (value) =>
      JSON.stringify({
        backgroundImage: normalizeImage(value?.chat?.backgroundImage),
        backgroundColor: normalizeImage(value?.chat?.background?.a),
        scrollBackground: normalizeImage(JSON.stringify(value?.scroll?.background)),
        scrollImage: normalizeImage(value?.scroll?.backgroundImage),
        ink: value?.vars?.ink,
      });
    check(
      "T08-theme-follow-pristine",
      signature(cleanState) === signature(state),
      "无覆盖时 .chat / .message-scroll 与干净上下文主题样式一致",
      `clean=${signature(cleanState)} / current=${signature(state)}`,
    );
    check(
      "T08-scroll-surface",
      alphaOf(state?.scroll?.background) > 0.5,
      "无覆盖时 message-scroll 恢复主题底色（没有被壁纸规则波及）",
      `alpha=${alphaOf(state?.scroll?.background)}`,
    );
    await shot(page, "08-theme-follow.png");

    /* ── §5.9 手机 390×844 ── */
    console.log("\n[9/12] 手机 390×844：面板入口 / 不溢出 / 背景生效");
    const mobileContext = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 3,
      isMobile: true,
      hasTouch: true,
      colorScheme: "light",
      locale: "zh-CN",
    });
    const mobilePage = await newContextPage(mobileContext, "mobile");
    await login(mobilePage);
    await openConversation(mobilePage, "陈默");
    state = await chatState(mobilePage);
    check(
      "T09-mobile-no-overflow-chat",
      state.overflow.docScrollWidth <= state.overflow.innerWidth + 1,
      "手机聊天页没有横向溢出",
      `scrollWidth=${state.overflow.docScrollWidth} / innerWidth=${state.overflow.innerWidth}`,
    );
    check(
      "T09-mobile-direct-button-hidden",
      !(await mobilePage.locator('[data-testid="chat-background-button"]').first().isVisible()),
      "≤919px 头部直达「聊天背景」按钮按设计隐藏",
      "engine 的移动端 CSS 会隐藏该按钮，入口改到「更多」菜单",
    );
    const moreButton = mobilePage.locator('[aria-label="更多"]').first();
    check("T09-mobile-more-button", await moreButton.isVisible(), "手机聊天头部有「更多」按钮");
    await openChatBackground(mobilePage, { mobile: true });
    modal = await modalState(mobilePage);
    check("T09-mobile-modal", Boolean(modal), "手机「更多 → 聊天背景」能打开面板");
    const t09Pill = await mobilePage
      .evaluate(() => Boolean(document.querySelector(".update-pill")))
      .catch(() => false);
    check(
      "T09-mobile-scope",
      Boolean(modal?.scopeCurrent?.exists && modal?.scopeAll?.exists),
      "手机从聊天页「⋯ → 聊天背景」进入时有作用范围切换（默认当前会话）",
      `scopeCurrent=${modal?.scopeCurrent?.exists} scopeAll=${modal?.scopeAll?.exists} selected=${modal?.scopeCurrent?.selected} updatePill=${t09Pill}`,
    );
    const mobileSize = modal?.size;
    check(
      "T09-mobile-no-overflow-panel",
      mobileSize &&
        mobileSize.docScrollWidth <= mobileSize.innerWidth + 1 &&
        mobileSize.rootScrollWidth <= mobileSize.rootClientWidth + 1 &&
        mobileSize.rootRect.right <= mobileSize.innerWidth + 1,
      "手机面板没有横向溢出",
      JSON.stringify(mobileSize),
    );
    await shot(mobilePage, "09-mobile-panel.png");
    await mobilePage.locator('[data-testid="cb-preset-mist"]').first().click();
    await waitForChatbg(mobilePage, "mist");
    await mobilePage.waitForTimeout(500);
    await closeChatBackground(mobilePage, "done");
    state = await chatState(mobilePage);
    check("T09-mobile-bg-applied", state?.dataChatbg === "mist", "手机端聊天区背景生效");
    check(
      "T09-mobile-scroll-transparent",
      alphaOf(state?.scroll?.background) <= 0.02,
      "手机端 message-scroll 透明",
      `alpha=${alphaOf(state?.scroll?.background)}`,
      "blocker",
    );
    check(
      "T09-mobile-no-overflow-after",
      state.overflow.docScrollWidth <= state.overflow.innerWidth + 1,
      "应用背景后手机仍然没有横向溢出",
    );
    await shot(mobilePage, "09-mobile-chat.png");
    await mobileContext.close();

    /* ── §5.10 主题抽样截图 ── */
    console.log("\n[10/12] 主题抽样：glass 浅/深、default 浅/深、paper、midnight");
    const themeSamples = [
      { name: "glass-light", appearance: "light", skin: "glass", preset: "mist" },
      { name: "glass-dark", appearance: "dark", skin: "glass", preset: "mist" },
      { name: "default-light", appearance: "light", skin: null, preset: "mist" },
      { name: "default-dark", appearance: "dark", skin: null, preset: "mist" },
      { name: "paper-light", appearance: "light", skin: "paper", preset: "mist" },
      { name: "midnight-dark", appearance: "dark", skin: "midnight", preset: "dusk" },
    ];
    for (const sample of themeSamples) {
      const context = await browser.newContext({
        viewport: { width: 1440, height: 900 },
        deviceScaleFactor: 1,
        colorScheme: sample.appearance,
        locale: "zh-CN",
      });
      await context.addInitScript((config) => {
        localStorage.setItem("paopao-appearance", config.appearance);
        if (config.skin) localStorage.setItem("paopao-theme", config.skin);
        else localStorage.removeItem("paopao-theme");
        localStorage.setItem(
          "paopao-chat-background",
          JSON.stringify({ global: { kind: "preset", preset: config.preset }, conversations: {}, images: {} }),
        );
      }, sample);
      const samplePage = await newContextPage(context, `theme-${sample.name}`);
      await login(samplePage);
      await openConversation(samplePage, "陈默");
      await samplePage.waitForTimeout(700);
      const sampleState = await chatState(samplePage);
      check(
        `T10-${sample.name}-data-chatbg`,
        sampleState?.dataChatbg === sample.preset,
        `${sample.name}：data-chatbg=${sample.preset}`,
        `实际 ${sampleState?.dataChatbg}`,
      );
      check(
        `T10-${sample.name}-background`,
        wallpaperApplied(sampleState),
        `${sample.name}：聊天区壁纸背景生效（替换主题背景）`,
        `background-image=${normalizeImage(sampleState?.chat?.backgroundImage).slice(0, 80)} / 主题基线=${normalizeImage(sampleState?.themeBaseline?.chatBackgroundImage).slice(0, 80)}`,
      );
      check(
        `T10-${sample.name}-scroll-transparent`,
        alphaOf(sampleState?.scroll?.background) <= 0.02,
        `${sample.name}：message-scroll 透明`,
        `alpha=${alphaOf(sampleState?.scroll?.background)}`,
        "blocker",
      );
      if (sample.preset === "dusk") {
        check(
          `T10-${sample.name}-dark-tokens`,
          isLightColor(parseCssColor(sampleState?.chat?.color)),
          `${sample.name}：深色壁纸下聊天区文字 token 转为浅色`,
          `color=${sampleState?.chat?.color}`,
        );
      }
      await shot(samplePage, `10-${sample.name}.png`);
      await context.close();
    }

    /* ── §5.11 对比度（含自定义图最坏情况） ── */
    console.log("\n[11/12] 对比度：日期 / 状态 / 副标题 ≥4.5:1（含自定义图）");
    const contrastConfigs = [
      { name: "default-light-mist", appearance: "light", skin: null, preset: "mist" },
      { name: "default-dark-mist", appearance: "dark", skin: null, preset: "mist" },
      { name: "glass-dark-mist", appearance: "dark", skin: "glass", preset: "mist" },
      { name: "midnight-dark-dusk", appearance: "dark", skin: "midnight", preset: "dusk" },
      { name: "default-light-image", appearance: "light", skin: null, image: true },
      { name: "default-dark-image", appearance: "dark", skin: null, image: true },
    ];
    const contrastReports = [];
    // 先让苏晚读一遍（制造「已读」状态），否则 native.css 会把「未读」状态隐藏，状态对比度无元素可测。
    await ensurePeerReadReceipts(browser, baseUrl);
    let statusContrastMeasured = 0;
    for (const config of contrastConfigs) {
      const context = await browser.newContext({
        viewport: { width: 1440, height: 900 },
        deviceScaleFactor: 1,
        colorScheme: config.appearance,
        locale: "zh-CN",
      });
      await context.addInitScript(
        ({ config: cfg, imageBase64 }) => {
          localStorage.setItem("paopao-appearance", cfg.appearance);
          if (cfg.skin) localStorage.setItem("paopao-theme", cfg.skin);
          else localStorage.removeItem("paopao-theme");
          if (cfg.image) {
            localStorage.setItem(
              "paopao-chat-background",
              JSON.stringify({
                global: { kind: "image", imageId: "img_fixture" },
                conversations: {},
                images: { img_fixture: { url: `data:image/png;base64,${imageBase64}`, addedAt: Date.now() } },
              }),
            );
          } else {
            localStorage.setItem(
              "paopao-chat-background",
              JSON.stringify({ global: { kind: "preset", preset: cfg.preset }, conversations: {}, images: {} }),
            );
          }
        },
        { config, imageBase64: FIXTURE_PNG_BASE64 },
      );
      const contrastPage = await newContextPage(context, `contrast-${config.name}`);
      await login(contrastPage);
      // 用情侣会话「苏晚」：对方开启已读回执后才有 .message-status（状态文字）可测。
      await openConversation(contrastPage, "苏晚");
      await contrastPage.waitForTimeout(900);
      const contrastState = await chatState(contrastPage);
      check(
        `T11-${config.name}-applied`,
        config.image ? contrastState?.dataChatbg === "image" : contrastState?.dataChatbg === config.preset,
        `${config.name}：背景已应用`,
        `实际 ${contrastState?.dataChatbg}`,
        "blocker",
      );
      const contrastReport = await contrastAudit(contrastPage, config.name, "major");
      if (contrastReport.statusMeasured) statusContrastMeasured += 1;
      contrastReports.push(contrastReport);
      evidence.contrast.push(contrastReport);
      await shot(contrastPage, `11-${config.name}.png`);
      await context.close();
    }
    check(
      "T11-status-coverage",
      statusContrastMeasured > 0,
      "状态文字（已读）对比度至少成功实测一次",
      `实测配置数=${statusContrastMeasured}/${contrastConfigs.length}（「未读」被产品设计隐藏时跳过）`,
      "major",
    );

    /* ── §5.12 既有功能不回归 ── */
    console.log("\n[12/12] 既有功能回归：主题 / 气泡样式 / 发消息 / 会话列表");
    await openConversation(page, "陈默");
    await page.locator(".me-button").first().click();
    await page.waitForSelector(".settings-group.theme-settings", { timeout: 12000 });
    const themeGroup = page.locator(".settings-group.theme-settings");
    check("T12-theme-group", (await themeGroup.count()) === 1, "设置里有主题分组");
    const themeCards = themeGroup.locator("button.theme-choice");
    check("T12-theme-cards", (await themeCards.count()) === 8, "主题分组有 8 套主题", `实际 ${await themeCards.count()}`);
    await themeCards.nth(1).click();
    await page.waitForTimeout(500);
    const skinAfter = await page.evaluate(() => document.documentElement.getAttribute("data-skin"));
    check("T12-theme-switch", Boolean(skinAfter), "点主题卡片能切换皮肤（html data-skin）", `data-skin=${skinAfter}`);
    await themeCards.first().click();
    await page.waitForTimeout(400);
    check(
      "T12-theme-reset",
      (await page.evaluate(() => document.documentElement.getAttribute("data-skin"))) === null,
      "切回默认主题成功",
    );
    await page.keyboard.press("Escape");
    await page.waitForTimeout(500);

    await page.locator('[aria-label="聊天样式"]').first().click();
    await page.waitForSelector(".bs-mat", { timeout: 10000 });
    check("T12-chat-style-open", true, "聊天样式面板能打开");
    const skinBefore = await page.evaluate(() => document.documentElement.getAttribute("data-bskin"));
    await page.locator(".bs-mat").filter({ hasText: "白瓷" }).first().click();
    await page.waitForTimeout(400);
    const bskin = await page.evaluate(() => document.documentElement.getAttribute("data-bskin"));
    check("T12-bubble-style", bskin === "porcelain", "气泡样式切换仍生效（html data-bskin）", `data-bskin=${bskin}`);
    await page.locator('[data-testid="open-chat-background"]').first().click();
    await page.waitForSelector('[data-testid="chat-background-modal"]', { state: "visible", timeout: 8000 });
    await page.waitForTimeout(400);
    check("T12-entry-row", true, "聊天样式里的聊天背景入口行能打开面板");
    const entryModal = await modalState(page);
    check(
      "T12-entry-no-scope",
      entryModal &&
        !entryModal.scopeCurrent?.exists &&
        !entryModal.scopeAll?.exists &&
        !entryModal.has.applyAll,
      "从「聊天样式 → 聊天背景」进入时没有作用范围切换 / 应用到所有（只编辑所有聊天）",
      JSON.stringify({
        scopeCurrent: entryModal?.scopeCurrent?.exists,
        scopeAll: entryModal?.scopeAll?.exists,
        applyAll: entryModal?.has?.applyAll,
      }),
    );
    check(
      "T12-entry-all-chats",
      (entryModal?.text ?? "").includes("所有聊天 · 预览") &&
        (entryModal?.text ?? "").includes("实时预览 · 所有聊天"),
      "从聊天样式进入时预览标题是「所有聊天」（不是某个会话）",
      (entryModal?.text ?? "").slice(0, 200),
    );
    // 等模态进入动画结束再截图（从聊天样式切过来时两个弹窗有交接动画）。
    await page
      .waitForFunction(
        () => {
          const modal = document.querySelector('[data-testid="chat-background-modal"]');
          if (!modal) return false;
          const card = modal.closest(".modal-card") ?? modal;
          const style = getComputedStyle(card);
          return Number.parseFloat(style.opacity) >= 0.99 && style.visibility !== "hidden";
        },
        null,
        { timeout: 5000 },
      )
      .catch(() => {});
    await page.waitForTimeout(500);
    await shot(page, "12-entry-all-chats.png");
    await closeChatBackground(page, "cancel");
    await page.locator('[aria-label="聊天样式"]').first().click();
    await page.waitForSelector(".bs-mat", { timeout: 10000 });
    await page.locator(".bs-reset").first().click();
    await page.waitForTimeout(500);
    const bskinReset = await page.evaluate(() => document.documentElement.getAttribute("data-bskin"));
    check(
      "T12-bubble-reset",
      bskinReset === skinBefore &&
        (await page.evaluate(() => localStorage.getItem("paopao-bubble-style"))) === null,
      "气泡样式恢复默认成功",
      `before=${skinBefore} after=${bskinReset}`,
    );
    await page.keyboard.press("Escape");
    await page.waitForTimeout(500);

    const beforeMessages = await page.locator(".message-row.own").count();
    await page.locator(".composer textarea").fill("聊天背景回归测试消息");
    await page.locator(".composer textarea").press("Enter");
    await page
      .waitForFunction((count) => document.querySelectorAll(".message-row.own").length > count, beforeMessages, {
        timeout: 12000,
      })
      .catch(() => {});
    await page.waitForTimeout(700);
    const afterMessages = await page.locator(".message-row.own").count();
    check("T12-send-message", afterMessages > beforeMessages, "发消息功能正常", `${beforeMessages} → ${afterMessages}`);
    const lastText = await page.locator(".message-row.own .message-text").last().textContent();
    check("T12-message-content", (lastText ?? "").includes("聊天背景回归测试消息"), "发出的消息内容正确", lastText ?? "");
    check("T12-conversation-list", (await page.locator(".conversation").count()) >= 3, "会话列表正常（≥3 个会话）");
    await openConversation(page, "苏晚");
    check("T12-switch-conversation", (await currentChat(page)).includes("苏晚"), "切换会话正常");
    await shot(page, "12-regression.png");

    await desktopContext.close();

    /* ── 汇总：0 console / pageerror + 快照版本一致性 ── */
    console.log("\n[汇总] 控制台错误 / 版本一致性");
    const updatePillVisible = await page
      .evaluate(() => Boolean(document.querySelector(".update-pill")))
      .catch(() => false);
    check(
      "T00-no-update-pill",
      !updatePillVisible,
      "页面没有「发现新版本」提示（bundle 内 BUILD_ID 与 /api/version 一致）",
      updatePillVisible
        ? "出现 .update-pill：bundle 与服务端 build id 不一致（通常是冻结快照混入了两个构建）"
        : "",
      "minor",
    );
    check(
      "T00-zero-console-errors",
      consoleErrors.length === 0,
      "全流程 0 console.error / 0 pageerror",
      consoleErrors.slice(0, 6).join(" | "),
      "blocker",
    );
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (runState.server) {
      await stopServer(runState.server).catch(() => {});
      const serverLog = path.join(LOG_DIR, `e2e-${PREFIX}-server.log`);
      await writeFile(serverLog, runState.server.chunks.join("")).catch(() => {});
      runState.server = null;
    }
    if (runState.tempRoot && !KEEP_TEMP) {
      await rm(runState.tempRoot, { recursive: true, force: true }).catch(() => {});
      runState.tempRoot = null;
    } else if (runState.tempRoot) {
      note(`保留临时目录：${runState.tempRoot}`);
    }
  }
}

/** 无论成功 / 失败都写一份 JSON，方便 Lead 直接看失败清单。 */
async function writeReport() {
  const finishedAt = Date.now();
  const summary = {
    total: checks.length,
    passed: checks.filter((item) => item.ok).length,
    failed: failures.length,
    blockers: failures.filter((item) => item.severity === "blocker").length,
    majors: failures.filter((item) => item.severity === "major").length,
    minors: failures.filter((item) => item.severity === "minor").length,
  };
  const report = {
    kind: "chat-background-e2e",
    ok: failures.length === 0 && !fatalError,
    prefix: PREFIX,
    baseUrl: runState.baseUrl,
    buildId: runState.buildId,
    startedAt: new Date(runState.startedAt).toISOString(),
    finishedAt: new Date(finishedAt).toISOString(),
    durationMs: finishedAt - runState.startedAt,
    summary,
    checks,
    failures,
    consoleErrors,
    screenshots,
    notes,
    evidence,
    fatalError: fatalError ? String(fatalError?.stack ?? fatalError) : null,
  };
  await mkdir(path.dirname(JSON_OUT), { recursive: true });
  await writeFile(JSON_OUT, `${JSON.stringify(report, null, 2)}\n`);
  console.log(
    `\nE2E 结果：${summary.passed}/${summary.total} 通过，失败 ${summary.failed} 项（blocker ${summary.blockers} / major ${summary.majors} / minor ${summary.minors}）`,
  );
  console.log(`JSON：${relative(JSON_OUT)}`);
  console.log(`截图：${relative(OUT_DIR)}/${PREFIX}-*.png（${screenshots.length} 张）`);
  if (failures.length > 0) {
    console.log("\n失败清单：");
    for (const failure of failures) {
      console.log(`  ✗ [${failure.severity}] ${failure.id} ${failure.name}${failure.detail ? ` — ${failure.detail}` : ""}`);
    }
  }
  return summary;
}

try {
  await main();
} catch (error) {
  fatalError = error;
  console.error("\n[chat-background-e2e] 脚本执行异常：", error);
}
const finalSummary = await writeReport();
process.exit(finalSummary.failed === 0 && !fatalError ? 0 : 1);
