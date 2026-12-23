# Paopao · Quiet Study（round 02）

> 用户反馈：上一版「不够高级、感觉好土」。这一轮先回到「少，但更好」。
> 状态：**待选色调**。只更新了视觉方案，尚未改产品代码。

## 结论

默认推荐 **Silver / 静白**：冷灰、墨黑、黑白摄影，保留微信式的清晰层级，但去掉热闹。
**Graphite / 墨夜** 作为夜间主题；**Linen / 素笺** 作为可选暖色主题。三者共用同一套结构，只换纸张。

## 这一轮改了什么

- 删除聊天右侧的会员销售栏；聊天只做聊天。
- 删除金卡、渐变、彩色阴影、彩色胶囊、彩虹头像、营销式大卡。
- 去掉默认常驻的 3D 桌宠遮挡；AI 变成输入框里的一个小星标，用户需要时才出现。
- 从 8 个底部入口收成 4 个：消息 / 联系人 / 发现 / 我。
- 桌面：左侧导航 → 会话 → 聊天，不再有抢注意力的右栏。
- 用真实摄影（黑白 / 暖色）替代渐变和插画装饰。
- 只保留一种强调色（墨黑 / 暖白），红色只做未读提醒。
- 会员只出现在「我」：一张安静的黑色（或暖白）卡片，不卖金边，也不在聊天里催付。
- 关系信息回到聊天标题和「我」；不在页面上堆关系卡片。
- 功能没有删：关系、AI、会员、文件、通话、隐私入口都保留，只是重新排位。

## 文件

- [`index.html`](index.html)：可切换三种色调的完整提案
- [`assets/compare.png`](assets/compare.png)：三色调对比图（1800×1300）
- `assets/silver-{desktop,home,chat,profile}.png`：Silver 桌面 / 手机首页 / 手机聊天 / 手机我的
- `assets/graphite-{desktop,home,chat,profile}.png`：Graphite 同上
- `assets/linen-{desktop,home,chat,profile}.png`：Linen 同上
- [`source/mockup.html`](source/mockup.html)：效果图源文件，支持 `?tone=silver|graphite|linen&screen=desktop|home|chat|profile`
- [`source/compare.html`](source/compare.html)：对比图源文件
- [`assets/photos/`](assets/photos)：Unsplash 占位摄影

## 设计 token（供后续实现）

| | Silver | Graphite | Linen |
|---|---|---|---|
| 背景 | `#F4F4F2` | `#080809` | `#EEE9DF` |
| 面板 | `#FFFFFF` | `#0E0E10` | `#FCF9F2` |
| 主文字 | `#151515` | `#F2F2EE` | `#211D17` |
| 次文字 | `#7B7B78` | `#8B8B87` | `#82796B` |
| 我的气泡 | `#191919` | `#DDDDD6`（暖白） | `#221E18` |
| 线 | `#E5E5E1` | `#242427` | `#E2D8C9` |
| 强调 | 墨黑 | 银白 | 墨色 |
| 摄影 | 黑白 | 黑白 | 暖灰 / 低饱和 |

- 字体：正文 SF Pro / PingFang SC；Linen 仅大标题使用 Songti SC。
- 字号：桌面标题 28，手机标题 31，消息 12.5 / 手机 12，元信息 8–10，行高 1.58。
- 线条：1px 发丝线，几乎不使用投影。
- 圆角：气泡 15，卡片 16，输入框 12，头像全圆。
- 图标：1.45px 线性图标，尽量少用填充。
- 相片：人物头像统一低饱和 / 黑白；聊天瀑布保留一张暖色生活照片。
- 交互状态：active 只用极浅的 `--selected`，不使用彩色底；focus 建议 1px 黑色描边 + 外圈 2px 透明间隔。

## 与上一版的关系

上一版的 A / B / C 和商业化审计已存档在 [`../commercial-v2/`](../commercial-v2/)。这一轮**只重做视觉体系**，保留旧三版共用的产品底层（4 Tab、关系空间、AI、会员、隐私，以及 4 栏 → 3 栏的重新排位）。
如果要点旧提案：[上一版](../commercial-v2/index.html) · [商业化闸门清单](../commercial-v2/COMMERCIAL_READINESS.md)

## 摄影来源

Unsplash 占位素材（仅用于概念图，上线前请确认授权并替换成产品自有素材）：

- `woman-man` — https://images.unsplash.com/photo-1524504388940-b1c1722653e1
- `man-lin` — https://images.unsplash.com/photo-1500648767791-00dcc994a43e
- `man-chen` — https://images.unsplash.com/photo-1506794778202-cad84cf45f1d
- `woman-gu` — https://images.unsplash.com/photo-1534528741775-53994a69daeb
- `woman-su` — https://images.unsplash.com/photo-1494790108377-be9c29b29330
- `cafe` — https://images.unsplash.com/photo-1509042239860-f550ce710b93

## 重新生成

```bash
cd design-proposal/commercial-v3
python3 -m http.server 8091
# http://127.0.0.1:8091/index.html
# http://127.0.0.1:8091/source/mockup.html?tone=silver&screen=desktop
```

截图：桌面 1440×900；手机 390×844 @2x；对比图 1800×1300。
