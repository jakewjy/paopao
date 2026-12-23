# 泡泡 · 商业化界面提案 v1

> 状态：**待选方向**（2026-12-23）
> 只生成方向稿和效果图，尚未改动产品代码。
> 建议先打开 [`index.html`](index.html)，再看 [`assets/compare.png`](assets/compare.png) 做三版对比。

## 三版方向

| 方向 | 一句话 | 适合 | 主要风险 |
|---|---|---|---|
| **A · Clear 清透效率** | 微信式低学习成本，最稳的商业化底座 | 先上线、先验证留存与付费 | 视觉记忆点相对弱 |
| **B · Noir 夜航会员** | 深色高级感，把会员和主题卖出溢价 | 会员 / 主题先行 | 深色优先，需要补浅色与可读性验证 |
| **C · Duo 双人星球** | 情侣关系是第一主角 | 情侣场景、双人会员 | 普通朋友用户可能觉得偏甜 |

**建议：A 作为默认主骨架**；B 作为付费主题或会员视觉；C 的关系卡片作为情侣模式模块。这样不必一次推翻主框架。

## 文件

- [`index.html`](index.html)：完整提案（界面方向、功能路线、会员模型、信任与合规、落地顺序）
- [`assets/compare.png`](assets/compare.png)：三版方向对比图（1800×1300）
- `assets/A-desktop.png` / `A-home.png` / `A-chat.png` / `A-profile.png`：A 方向桌面与手机首页 / 聊天 / 我的
- `assets/B-desktop.png` / `B-home.png` / `B-chat.png` / `B-profile.png`：B 方向桌面与手机首页 / 聊天 / 我的
- `assets/C-desktop.png` / `C-home.png` / `C-chat.png` / `C-profile.png`：C 方向桌面与手机首页 / 聊天 / 我的
- `assets/current-chat.png`：当前版本基线（本地 2026-12-23 构建）
- [`source/mockup.html`](source/mockup.html)：三版 UI 的 HTML/CSS 源文件，支持 `?concept=A|B|C&screen=desktop|home|chat|profile`
- [`source/compare.html`](source/compare.html)：对比图源文件
- [`COMMERCIAL_READINESS.md`](COMMERCIAL_READINESS.md)：商业化上线闸门清单（手机号验证、法律文本、未成年人、审核、支付与客服）

## 这一轮已经明确的共性改造

1. 手机端 8 个底部入口 → 4 个主 Tab（消息 / 通讯录 / 发现 / 我）；桌面端使用可读的左侧导航。
2. AI 与 3D 桌宠默认不遮挡聊天；AI 作为「帮写 / 摘要 / 搜索 / 提醒」的能力出现，桌宠变成可选的陪伴模式。
3. 情侣模式的关系资产上屏：在一起天数、纪念日、共同日历、共享相册、年度报告。
4. 会员：云空间 / 主题 / AI 额度 / 宠物皮肤 / 双人席位；先验证价值，再接真实支付。
5. 信任中心：双向已读授权、隐私设置、举报拉黑、设备管理、数据导出、注销、客服。
6. 增长：注册前邀请 + 首日三任务，先做留存，再谈付费。
7. 运营：审核工作台、订单/退款、客服工单、关键漏斗和留存看板。

## 设计边界

- 借鉴微信的**信息架构和减法**，不复制微信的绿色皮肤、支付、红包、品牌标识或官方文案。
- 里面的价格（¥18 / ¥28 / 年费等）是提案占位，不是上线承诺；需要用户测试、财务模型与法务确认。
- 「好友互赠泡泡币 / 余额流转」在真实上线前必须法务确认；提案建议不做钱包、红包和用户间转账，虚拟礼物只做不可提现的消费权益。
- 上线前需完成 ICP / APP 备案、隐私政策、用户协议、未成年人保护、内容审核与支付资质确认；以实际法务与平台审核为准。

## 重新生成效果图

源文件不依赖构建工具，直接用浏览器打开，或本地静态服务器：

```bash
cd design-proposal/commercial-v2
python3 -m http.server 8090
# http://127.0.0.1:8090/index.html
# http://127.0.0.1:8090/source/mockup.html?concept=A&screen=desktop
```

截图规则：桌面 1440×900，手机 390×844 @2x，对比图 1800×1300。源文件中部分线性图标基于 Feather Icons（MIT），在提案里作占位使用。
