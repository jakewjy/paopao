# 泡泡 · 送礼特效（每件礼物一套专属动画）

> 需求原话：「送礼物时加入特效，每一个礼物应该有不一样的特效；贵的礼物送出的礼物应该更加华丽一点；你每一个的设计应该都不一样。」

状态：**已实现（2026-11-13）**。
唯一规格来源：`app/src/giftEffectSpec.ts`（档位 / 时长 / 粒子配方 / 旁白）+
`shared/gifts.ts`（礼物目录）。
组件：`app/src/components/GiftEffect.tsx`（浮层 / 舞台 DOM / 卡片）。
视觉：`app/src/giftEffect.css`（十套舞台造型与动画）。
粒子：`app/src/giftEffectCanvas.ts`（十套 canvas 配方）。
验收：`scripts/test-gift-effects.mjs`（10 件逐件预览 + 截图，`shots/gift-effects/`）。

---

## 一、一句话说清

送出礼物的那一刻，全屏播放**这件礼物自己的**特效：
小雏菊是花瓣一片片绽开、花粉飘走（2.1 秒，轻轻的）；
永恒之约是八道光柱 + 双层光环 + 钻戒旋转 + 金色光点雨 + 1314 刻字（5.4 秒，铺满整屏）。
**每件礼物的舞台结构、动画路径、粒子形状、配色都各自独立**，没有一套动画被复用到两件礼物上；
价格越高，时长、粒子密度、遮罩浓度、舞台尺寸、层数（光柱 / 光环）一起递增——「贵得更华丽」是量化保证，不是感觉。

---

## 二、四档华丽度（价格即档位）

| 档位 | 名字 | 角标提示 | 礼物 | 时长 | 遮罩 | 光柱 | 舞台倍率 | 粒子数（density 后） |
|---|---|---|---:|---:|---:|---:|---:|---:|
| 1 | 小惊喜 | 轻轻的，一小会儿 | 小雏菊 10 / 星星糖 20 / 热奶茶 30 | 2.1–2.5s | 0.70–0.74 | ✗ | 1.26 | 17 / 37 / 15 |
| 2 | 用心 | 有来有回的小仪式 | 玫瑰 50 / 生日蛋糕 88 | 3.0–3.4s | 0.78–0.80 | ✗ | 1.30 | 42 / 74 |
| 3 | 盛大 | 光柱与花瓣一起铺开 | 烟花 128 / 心意礼盒 188 / 抱抱熊 288 | 3.8–4.2s | 0.82–0.86 | ✓ | 1.32 | 173 / 58 / 35 |
| 4 | 史诗 | 整屏为你亮起来 | 泡泡城堡 520 / 永恒之约 1314 | 4.8–5.4s | 0.86–0.90 | ✓ | 1.36 | 360 / 414 |

- 档位由 `giftTierOfPrice()` 兜底换算（<50→1，<128→2，<520→3，其余 4），以后加礼物忘了登记也不会「没特效」。
- 粒子密度 `density` 0.65 → 1.8，实际粒子数被压到 450 颗以内（手机不卡）；每一档的粒子配方形状 / 运动 / 配色完全不同（花瓣、星糖、热气、螺旋花瓣、翻面纸屑、礼花弹、贝塞尔爱心、柔光球、金蓝星屑、金色光雨）。
- 遮罩浓度 0.70 → 0.90 把送礼物弹窗压成暗色背景（「影院感」），演出才是主角；烟花与城堡自带不透明夜空，遮罩更深也不会吃掉画面。
- 舞台倍率只作用于「居中摆件」类特效；烟花 / 城堡本身铺满整屏，固定 1 倍，否则天际线与山丘会被推出可视区。
- 角标文案出现在礼物卡片右上角与特效卡片左上角；选中礼物后弹窗里还有一行
  「档位 · 特效名 · 华丽在哪」，让用户在**买之前**就知道这件礼物的特效有多隆重。

---

## 三、十件礼物，十套设计

| # | 礼物 | 档位 | 舞台结构（DOM 元素各不相同） | 动效叙事 | 粒子配方 |
|---|---|---|---|---|---|
| 1 | 🌼 小雏菊 | 1 | 花茎 + 2 片叶 + 8 片花瓣的圆盘花 + 花心 + 4 颗花粉 | 花瓣每 38ms 依次张开 → 花心亮起 → 花头轻轻摇摆 → 花粉斜飘散去 | `petal` 17 颗水滴花瓣慢速斜落 |
| 2 | 🍬 星星糖 | 1 | 糖果主体 + 高光 + 左右两片燕尾糖纸 + 6 颗星形碎光 | 糖果从上方掉进去、回弹两下 → 糖纸向两侧「拧开」→ 碎星径向弹开 | `candy` 37 颗星形糖粒弹跳 + 撞边回弹 |
| 3 | 🧋 热奶茶 | 1 | 梯形杯身 + 杯盖 + 斜吸管 + 杯壁高光 + 5 颗珍珠 + 3 道热气 + 杯底投影 | 杯子落下 → 5 颗珍珠从上方依次掉进杯底 → 热气袅袅上升、越升越淡 | `steam` 15 团软边热气上升 |
| 4 | 🌹 玫瑰 | 2 | 花茎 + 侧叶 + 7 片花瓣（51.4° 均分，奇偶两层包心）+ 花心光点 | 花茎抽长 → 花瓣从内到外一层层打开（每片 62ms 错峰）→ 花心暖光亮起 | `rosepetal` 42 颗螺旋飘落 + 心形碎屑 |
| 5 | 🎂 生日蛋糕 | 2 | 托盘 + 撒彩针的蛋糕体 + 奶油裱花 + 3 根蜡烛 + 3 簇火苗 + 地面光圈 | 蛋糕从下方升起、落定回弹 → 蜡烛依次长出 → 火苗逐根点亮并持续轻晃 → 地面光圈外扩 | `confetti` 74 片翻面纸屑 + 金色火星 |
| 6 | 🎆 烟花 | 3 | 夜空渐变 + 9 栋高低不同的城市天际线 + 3 发火箭 + 3 圈爆点光环 | 夜空压下 → 天际线升起 → 三发火箭先后升空，在不同高度炸开（CSS 画硬边爆环，canvas 画真实礼花） | `firework` 4 发礼花弹 + 169 颗拖尾爆裂粒子 |
| 7 | 💝 心意礼盒 | 3 | 盒身（含盒口暗部）+ 十字缎带 + 带蝴蝶结的盒盖 + 5 颗盒内爱心 + 4 颗散心 | 礼盒弹入 → 盒盖带着蝴蝶结翻起弹开 → 爱心从盒里涌出、越飞越小，画面两侧另有散心缓慢上浮 | `heartburst` 58 颗贝塞尔爱心喷泉 |
| 8 | 🧸 抱抱熊 | 3 | 熊头（耳朵 / 眼睛 / 口鼻 / 鼻子）+ 身体 + 两条手臂 + 两只脚 + 领结 + 4 个气泡 | 小熊从下方蹦上来、落地回弹 → 歪头 → 右手一直挥（760ms 周期）→ 身体轻微呼吸起伏 | `bubble` 35 颗柔光气泡 + 迷你爱心 |
| 9 | 🏰 泡泡城堡 | 4 | 夜空 + 7 颗星 + 地平线山丘 + 3 座塔（塔身 / 尖顶 / 旗帜）+ 城墙（城垛 / 城门 / 5 扇窗） | 夜空 → 星星闪烁 → 山丘升起 → 三座塔与城墙从山丘后升起 → 5 扇窗依次亮起 → 旗帜持续摆动 | `castle` 223 颗金色星屑上升 + 137 点蓝紫微光 |
| 10 | 💍 永恒之约 | 4 | 8 道光柱 + 双层金色光环 + 外戒圈（conic 金属高光 / mask 挖空）+ 内戒圈 + 切割钻石 + 十字闪光 + 「1314」刻字 | 光柱依次射出 → 光环外扩淡去 → 戒圈开始反向旋转 → 钻石亮起 → 十字闪光 → 最后刻出 1314 | `goldrain` 290 条金色光雨 + 124 颗钻石闪光 |

> 十套配方在 `giftEffectCanvas.ts` 里各自实现了形状（水滴花瓣 / 五角星 / 半透明球 / 螺旋花瓣 / 翻转纸片 / 礼花弹 / 贝塞尔心 / 柔光球 / 星屑 / 光线雨）、
> 运动（慢飘 / 弹跳 / 上升 / 螺旋 / 自由落体 / 喷泉 / 上浮阻尼 / 从下往上飘 / 下落）和调色，
> 共用同一条时间轴与绘制管线，但**没有一处动画被复用两次**。

---

## 四、交互与可达性

| 场景 | 行为 |
|---|---|
| 送出成功 | `App.handleGiftSent` 立刻 `setGiftEffect(...)`：浮层压在送礼物弹窗之上、全局 toast（z-index 100）之下（z-index 99），播完自动卸载；弹窗保持打开、表单清空祝福语，可以接着送 |
| 连送同一件礼物 | 每次换一个新的 `key`（时间戳），特效重新播放，不会因为「同一件礼物」被吞掉 |
| 「预览特效」 | 弹窗底部 `✦ 预览特效`（选中礼物后出现）：走同一条特效通道，`preview=true`，不扣币、不写记录、不发请求；卡片文案是「特效预览」，不伪装成已送达 |
| 跳过 | 点浮层任意位置 / 点「跳过」/ 按 Esc 都立即结束（跳过按钮 44×26，手机 32px 高） |
| 减少动效 | 系统 `prefers-reduced-motion` 或组件 `is-reduced`：不画 canvas、不跑舞台位移动画，只留 1.2 秒静态构图 + 卡片（构图就是动画结束时的样子，不是空屏）；CSS 里所有被动画的元素「自然状态 = 演出结束造型」，关掉动画仍是完整画面 |
| 屏幕尺寸 | ≤720px：舞台 0.78–0.9 倍、卡片贴底并留 `safe-area-inset-bottom`；≤640px 高：再缩一档并隐藏旁白行，不遮挡跳过按钮 |
| 浅色 / 深色 | 特效是「影院感」演出，刻意固定暗底 + 礼物主色晕染，两套主题下都成立；弹窗里的档位角标 / 说明条则完全走语义 token（`--surface / --line / --ink / --muted`），跟随主题与毛玻璃 |
| 无障碍 | 浮层 `role="presentation"`，卡片 `role="status" aria-live="polite"`（读屏播报礼物名 / 旁白 / 亲密度）；舞台与画布 `aria-hidden` |

---

## 五、技术实现

### 5.1 数据流

```
GiftBoxModal「送出」
  → POST /api/gifts/send（服务端权威扣币 + 亲密度 + 写礼物消息）
  → App.handleGiftSent(result)
       ├─ 更新余额 / 亲密度 / 插入礼物消息（原有逻辑）
       └─ setGiftEffect({ key, giftId, toName, note, intimacy, preview:false })
  → <GiftEffect request> 挂载
       ├─ giftEffectSpec(giftId) → tier / duration / particle / density / scrim / line
       ├─ <GiftStage giftId>  → 十套舞台 DOM 之一
       └─ mountGiftCanvas(canvas, {kind, density, accent, tint, duration})
  → duration 到点 → is-leaving → duration + 460ms → onDone() → setGiftEffect(null)
```

### 5.2 分层

| 层 | 文件 | 职责 |
|---|---|---|
| 规格 | `app/src/giftEffectSpec.ts` | 档位表 `GIFT_EFFECT_TIER`、10 件礼物的 `GIFT_EFFECT_SPECS`、`giftEffectSpec()` 兜底、`giftTierOfPrice()` |
| 组件 | `app/src/components/GiftEffect.tsx` | 浮层生命周期（定时器 / Esc / 跳过）、卡片、十套舞台 DOM |
| 样式 | `app/src/giftEffect.css` | 骨架四层（backdrop → rays → canvas → stage → card）、十套舞台造型与关键帧、响应式、减少动效 |
| 粒子 | `app/src/giftEffectCanvas.ts` | `mountGiftCanvas()` 返回清理函数；DPR≤2、ResizeObserver、`visibilitychange` 暂停 |
| 入口 | `app/src/App.tsx` | `giftEffect` 状态 + `previewGiftEffect` / `handleGiftEffectDone` |
| 弹窗 | `app/src/components/GiftBoxModal.tsx` | 礼物卡片 `data-tier` + 档位角标、选中后的特效说明条、`gift-effect-preview` 按钮 |

### 5.3 冻结的 DOM 契约（测试依赖，勿改名）

| 选择器 / 属性 | 含义 |
|---|---|
| `[data-testid="gift-effect"]` | 特效浮层根节点 |
| `data-gift-id` / `data-tier` / `data-preview` / `data-reduced` | 当前礼物 / 档位 / 是否预览 / 是否减少动效 |
| `[data-testid="gift-effect-canvas"]` | 粒子画布（减少动效时不渲染） |
| `[data-testid="gift-effect-stage"]` | 舞台容器（内含 `[data-testid="gift-effect-<giftId>"]`） |
| `[data-testid="gift-effect-card"]` | 卡片（礼物名 / 旁白 / 祝福语 / 亲密度 / 收礼人） |
| `[data-testid="gift-effect-note"]` | 祝福语（有才渲染） |
| `[data-testid="gift-effect-skip"]` | 跳过按钮 |
| `[data-testid="gift-item"][data-tier]` | 礼物卡片的档位（1–4） |
| `[data-testid="gift-effect-preview"]` | 弹窗里的「✦ 预览特效」 |
| `[data-testid="gift-effect-hint"]` | 选中礼物后的档位说明条 |

### 5.4 怎么再加一件礼物

1. `shared/gifts.ts` 的 `GIFT_CATALOG` 追加一件（id / 价格 / emoji / accent / tint）；
2. `app/src/giftEffectSpec.ts` 的 `GIFT_EFFECT_SPECS` 登记它的 tier / duration / particle / density / scrim / title / line；
3. `app/src/components/GiftEffect.tsx` 的 `<GiftStage>` 加一个 case（专属 DOM），
   `app/src/giftEffect.css` 补它的造型与关键帧；`giftEffectCanvas.ts` 按需加新配方。
   漏掉第 3 步也不会崩——`fx-generic` 兜底会放纸屑 + 大 emoji；开发期 `giftEffectSpec.ts` 的
   自检会在控制台警告「登记表和礼物目录不一致」。

---

## 六、验收

`scripts/test-gift-effects.mjs`（独立端口 18948 / 独立 DB / 自带构建目录，跑完自动清理）：

1. 林一登录 → 和苏晚单聊 → 审核员 API 充 3000 币 → `chat-gift-button` 打开礼物弹窗；
2. **10 件礼物逐件预览**：礼物格子 `data-tier` 与规格一致 → 点「预览特效」→ 浮层
   `data-gift-id` / `data-tier` / `data-preview="true"` / canvas 存在 → 700ms 截图
   `shots/gift-effects/10-fx-01-daisy.png` … `10-fx-10-promise.png` → 跳过 → 浮层 3s 内消失；
   同时断言**没有发出送礼请求**、余额 / 亲密度 / 消息都不变（预览不花币）；
3. **真送一件小雏菊**（祝福语「谢谢你的花」）：`data-preview="false"`、卡片含「苏晚」「亲密度 +2」、
   祝福语上卡、自然演完 → 聊天里出现 `gift-message[data-gift-id="daisy"]`、余额 −10；
4. 390×844 手机：城堡 / 永恒之约预览截图、不横向溢出、跳过后仍能操作；
5. 深色模式：永恒之约预览截图；
6. 全程 0 pageerror、0 非预期 console.error；`e2e-summary.json` 逐件记录档位 / 时长 / 截图 / 断言。

> 为什么用「预览」跑 10 件：`GIFT_DAILY_CAP = 300`，一天送不出全部 10 件（亲密度合计 529），
> 而每件礼物的特效必须都能被看到和回归，预览通道正好也服务用户「先看再送」。

---

## 七、明确不做的事

- **不新增付费点**：特效是礼物的附加值，礼物价格与亲密度规则不变；预览不扣币、不计次。
- **不做服务端特效下发**：特效是纯客户端视觉，服务端只存 `giftId`，历史礼物消息回放也按同一个 id 找特效。
- **收礼方不自动弹全屏**：收到礼物仍然是聊天里的礼物卡片 + 轻提示（避免打断对方正在做的事）；
  收礼方想回看可以打开礼物弹窗（后续若要做「回播」，复用同一条 `GiftEffect` 通道即可）。
- **音效（2026-11-30 起提供）**：演出开始（预览 / 真送都响）播放与档位对应的合成音效
  `gift-1..4`（咻+叮 → 琶音 → 琶音+纸屑 → 五音号角+低频膨胀，见 `app/src/effectSounds.ts` 与
  MESSAGE_SOUND_SPEC §9）；受「提示音」开关控制、共用同一个 AudioContext、失败静默。
- **不新增付费点**：特效是礼物的附加值，礼物价格与亲密度规则不变；预览不扣币、不计次。
- **不引入第三方动画库**：canvas + CSS 关键帧，保持首屏体积与离线可用。

---

## 八、动效语言 2.0（2026-11-30 打磨，与全部互动特效一起重做）

契约（§二 / §三 / giftEffectSpec.ts 的 key / duration / particle kind / density / scrim）全部未动，
只升级**视觉质感**，见 design-proposal/effects-v2/DESIGN.md §C：

- **粒子**：全部改为「径向渐变柔光精灵 + 白核」，按颜色预渲染 64×64 贴图缓存，每帧只 `drawImage`；
  实心圆画法全部删除。`shadowBlur` 按每帧粒子量开阶梯配额（≤90 全开 / ≤180 ½ / ≤300 ⅓ / >300 ¼，
  blur ≤16px），`html[data-perf="low"]` 下全关，60fps 预算不变。
- **配色**：每件礼物收敛到 ≤2 纯色相 + 白 / 金（--fx-pink / --fx-gold / --fx-cyan / --fx-blue / --fx-violet），
  CSS 舞台同步去彩虹混色。
- **光柱（tier 3/4 rays）**：硬切角实心扇形 → 软边渐变光束（8°→15° 处 28% 主色 → 22° 透明，
  每 30° 一道），tier3 层透明度 0.5 / tier4 0.72，旋转 18s→24s；永恒之约 8 道光束同理软边化。
- **backdrop**：晕染浓度下调约 20%（CSS 内用 calc 折算，规格表 scrim 数值不动）。
- **卡片**：入场 480ms `var(--fx-spring)` 落定、统一 300ms `var(--fx-exit)` 退场淡出、圆角 26px、
  描边减淡、去卡纸勾边。
- 所有私造缓动值换成 `app/src/effects.css` 的 `--fx-*` token；新增低性能档循环动效静止降级。

### 氛围层（2026-11-30 追加）

- 每个礼物浮层新增 `.gift-fx-ambient`：**漂浮光斑**（tier 1→4 共 9/12/15/18 颗，颜色取礼物主色
  `--fx-accent` 的径向柔光，7–17s 缓慢上浮循环）+ **呼吸光晕**（主色 20% 混白的径向渐变，4.6s 起伏）
  + **暗角**（径向压暗四周，注意力收到中间）。
- 减少动效：光斑与光晕静止为静态布景；`html[data-perf="low"]` 同样静止。
- 验收：DOM 里 `[data-tier]` 决定光斑数量，`gift-fx-bokeh` / `gift-fx-bloom` 动画在跑（实测 18 颗 + 光晕 + 暗角）。

### 礼物成就与头像徽章（2026-11-30）

- 新增 `GET /api/gifts/achievements`（我的礼物统计：送出 / 收到份数 + 收到最多的 3 件）与
  `GET /api/gifts/badges?ids=...`（批量：某人收到最多的那件礼物 + 次数），均为只读聚合，
  不影响金币与亲密度。
- 客户端：
  - 送礼物弹窗底部新增「🏅 我的礼物成就」入口，面板列出 6 个成就（送出 / 收到各 1 / 10 / 50 档），
    带进度条与解锁状态；首次达成时轻提示「解锁礼物成就：…」（localStorage 记录已提示）。
  - 聊天头部对方头像下方显示礼物徽章（收到最多的礼物 emoji + 次数），
    新礼物消息到达时自动刷新；切会话重新拉取。
- 实现：`server/src/db.ts`（giftStatsForUser / giftBadgesForUsers）、`server/src/http.ts`、
  `shared/gifts.ts`、`app/src/giftAchievements.ts`、`app/src/components/GiftAchievementsModal.tsx`、
  `app/src/components/GiftBoxModal.tsx`、`app/src/components/ChatView.tsx`、`app/src/gift.css`。
- 验证：真实 App 实测送出礼物后徽章显示 🌼2、成就面板显示份数；`test-gift-effects.mjs` PASS。

### 特效播放位置（2026-11-30 用户反馈修订）

- **真送出**：特效在**聊天页面**里播放——浮层定位到聊天面板（`.gift-fx { position: absolute; inset: 0; z-index: 26 }`），
  不再全屏盖住整个 App；送出成功后礼物弹窗自动关闭，用户回到聊天页就能看到特效。
- **预览**：从送礼弹窗点「预览特效」时仍是全屏（`.gift-fx.is-preview { position: fixed; z-index: 99 }`），
  因为在弹窗里需要盖过弹窗才看得见。
- **礼物卡片标记**：聊天里的礼物卡片新增「✨ 特效」小标签（`data-testid="gift-message-effect"`），
  点一下在聊天页重播这件礼物的特效（不扣币、不计次）。
- 实现：`app/src/components/ChatView.tsx`（真送出渲染 + 卡片标记）、`app/src/App.tsx`
  （预览全屏渲染 / 送出后关弹窗 / 重播 handler）、`app/src/giftEffect.css`（定位切换）、`app/src/gift.css`（标记样式）。
- 验证：实测预览全屏 1440×900、真送出特效框与聊天面板完全重合（x=304, w=1078）、卡片标记重播成功；
  `test-gift-effects.mjs` PASS（10/10 礼物 + 手机/深色 + 17 张截图）。

### 停留时间（2026-11-30 用户要求「停留时间久一点」）

- 演出动画仍按 `spec.duration` 播完；结束后**卡片与压暗背景再停留 2600ms**，再走 300–460ms 退场，
  让「已送出给 TA · 亲密度 +N」看得清（实现：`GiftEffect.tsx` 的 `GIFT_EFFECT_LINGER_MS`）。
- 减少动效模式不额外停留（保持 1200ms 卡片淡入淡出）。
- 彩蛋特效同步放慢：炸弹 1.2s→1.9s、屎 1.5s→2.4s、炸屎 2.1s→3.2s、爱心 1.8s→2.7s、彩纸 1.6s→2.4s；
  并修掉「彩蛋 div 演完不卸载、屎团残留在聊天里」的问题（`ComicEffect` 到时长自动卸载）。
- 验证：小雏菊真送浮层停留 5308ms（≈2100+2600+退场）；炸弹 1903ms；`test-gift-effects.mjs` PASS。
