# 实施任务清单：按局收费 + 动态定价 + 成就 + 系统消息

> 对应规格：MINIAPP_PLAY_PRICING_SPEC.md ｜ 逐项完成后勾选

## 阶段 A：共享契约
- [x] A1 shared/miniapps.ts：定价档常量 + miniGamePlayPrice + MiniGamePlayPrice 类型
- [x] A2 shared/miniapps.ts：MINI_GAME_ACHIEVEMENTS 8 项 + MiniGameAchievementState 类型
- [x] A3 shared/miniapps.ts：MiniGameOverview 增 playPrices/achievements；MiniGameRecord 增 charged?
- [x] A4 shared/coins.ts：coinReasonLabel 增 game_play/game_achievement；COIN_EARN_RULES 增 game_achievement

## 阶段 B：服务端
- [x] B1 db.ts SCHEMA：mini_game_achievements + system_messages 两表 + 索引
- [x] B2 db.ts：getMiniGamePlayPrices（基于 getMiniGameTrending）
- [x] B3 db.ts：createMiniGameRecordCharged 包装（扣费 + 战绩同一事务，买断/限免跳过、402 余额不足、返回 charged）
- [x] B4 db.ts：evaluateMiniGameAchievements（解锁判定 + 发币 ref 去重 + 成就行 + 个人消息）
- [x] B5 db.ts：系统消息 CRUD（create/list/read-all/unread，ref 去重）
- [x] B6 db.ts：syncMiniGameShopMessages（价格档快照对比 + 新游上架提醒，首跑只写快照）
- [x] B7 db.ts：getMiniGameOverview 增 playPrices + achievements + 调商店提醒同步
- [x] B8 http.ts：POST records 删 premium 拦截 + charged 广播 + 成就评估；新端点 GET/POST system-messages
- [x] B9 miniGames.ts / partyGames.ts：战绩写入后追加成就评估（realtime=null）

## 阶段 C：前端
- [x] C1 types.ts / api.ts：类型同步 + fetchSystemMessages / markAllSystemMessagesRead
- [x] C2 MiniAppsView：卡片与游戏页价格标（X 币/局 / 已买断 / 限免）
- [x] C3 MiniAppsView：余额不足弹窗替代解锁弹窗；coins:updated 余额刷新确认
- [x] C4 MiniAppsView：消息铃铛 + 未读数 + 消息面板 + 全部已读
- [x] C5 MiniAppsView：成就面板（8 项网格）
- [x] C6 miniapps.css：价格标 / 铃铛 / 消息面板 / 成就面板样式

## 阶段 D：验证与发布
- [ ] D1 server/test/miniapps.test.ts 新增用例（定价/扣费/成就/消息）+ 全量测试非沙箱跑绿
- [x] D2 本地服务 smoke：完成一局扣币、系统消息出现、消息已读（以端到端测试套件替代，真实 HTTP 验证同一链路）
- [x] D3 git status 确认只追加不覆盖对方改动
- [x] D4 bash scripts/vps-push.sh 发布 + curl /api/version 对 id + 线上抽查价格标（mx8eo4io-ixyarm；/api/system-messages 已上线 401 未登录；全量 671/671 绿）
