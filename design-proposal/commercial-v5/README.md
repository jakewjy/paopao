# Paopao · UI Systems（round 04）

> 针对反馈：「重点不在颜色，重点在 UI 画面；参考的时候优先软件界面、配色和主题。」
> 上一轮的问题：三套方案本质上是同一界面换色。这一轮先固定一套 **Daylight** 主题，再设计三套不同的信息结构。
> 状态：**待选界面结构**。本轮仍为设计提案，未改产品代码。

## 三套界面

| 方向 | 结构 | 参考软件 | 适合 |
|---|---|---|---|
| **Stream / 消息** | 顶栏 + 会话列表 + 对话（两栏） | WeChat、Apple Messages、Telegram Desktop | 上线默认；最稳、学习成本最低 |
| **Spaces / 空间** | 空间栏 + 房间 + 对话 + 关系上下文（四层） | Discord、Slack、Craft | 把情侣空间、群组、相册、纪念日装进同一套关系结构 |
| **Focus / 专注** | 极简 rail + 最近联系人切换 + 单会话卡片 | iA Writer、Mela、Apple Messages 的专注感 | 品牌体验、高级模式、一次只处理一件事 |

### 这一轮改变了什么

- **Stream**：把上一版的左侧 icon rail 拿掉，改为顶栏主导航；全局位置从左边移到上边，会话列表保留。
- **Spaces**：引入「空间—房间—对话—上下文」四级结构。右侧是关系工具，不是会员销售栏。
- **Focus**：撤掉常驻收件箱，当前会话成为舞台；通过最近联系人切换，全部会话需要时再展开。
- 三套共享同一套 **Daylight** 色彩和主题。颜色不再是变量，结构才是。

## Daylight 主题

| Token | 色值 |
|---|---|
| 背景 | `#F3F0E8` |
| 面板 | `#FFFDF8` |
| 主文字 | `#20252C` |
| 次文字 | `#6D7479` |
| 主色 / 导航 | `#334E70` |
| 主色浅底 | `#DFE7F2` |
| 我的气泡 | `#3B587B` |
| 暖色点缀 | `#C99663` |
| 错误 / 红点 | `#C25B54` |

下一轮若选定界面结构，再决定是否套用上一轮的 Moss / Apricot / Tide，或继续用 Daylight。

## 界面参考与交互参考

参考的是**软件界面结构**，不是海报或豆瓣电影截图：

- **WeChat / Apple Messages / Telegram Desktop**：消息列表与对话并存、会话头部、输入区。用于 Stream。
- **Discord / Slack / Craft**：空间与会话分层、上下文面板、成员与共享内容。用于 Spaces。
- **iA Writer / Mela / Apple Messages**：当前内容优先、其他信息退后、需要时展开。用于 Focus。

交互原则参考：

- [Apple Design Awards 2025](https://developer.apple.com/design/awards/2025/)：Interaction（iA Writer、Mela、Taobao）；Delight（CapWords、Lumy、Denim）。
- [Apple Design Awards 2024](https://developer.apple.com/design/awards/2024/)：Interaction（Crouton、Rytmos）；Delight（Bears Gratitude、NYT Games）。
- [Apple Human Interface Guidelines](https://developer.apple.com/design/human-interface-guidelines/)：导航层级、触控热区、减少动态效果、可访问性。

只取结构、层级、焦点与直接操作的方法，不复制任何产品的品牌、图标、插画或具体界面。

## 文件

- [`index.html`](index.html)：三套界面的可切换提案
- [`assets/compare.png`](assets/compare.png)：三套界面对比（1800×1320）
- [`assets/stream-desktop.png`](assets/stream-desktop.png)、[`assets/stream-chat.png`](assets/stream-chat.png)
- [`assets/spaces-desktop.png`](assets/spaces-desktop.png)、[`assets/spaces-home.png`](assets/spaces-home.png)
- [`assets/focus-desktop.png`](assets/focus-desktop.png)、[`assets/focus-chat.png`](assets/focus-chat.png)
- [`source/stream.html`](source/stream.html)：Stream 源文件
- [`source/spaces.html`](source/spaces.html)：Spaces 源文件
- [`source/focus.html`](source/focus.html)：Focus 源文件
- [`source/v5.css`](source/v5.css)、[`source/v5.js`](source/v5.js)：共享主题、组件与数据
- [`source/compare.html`](source/compare.html)：对比图源文件
- [`assets/photos/`](assets/photos)：Unsplash 占位摄影

## 生成方式

```bash
cd design-proposal/commercial-v5
python3 -m http.server 8093
# http://127.0.0.1:8093/index.html
# http://127.0.0.1:8093/source/stream.html
# http://127.0.0.1:8093/source/spaces.html
# http://127.0.0.1:8093/source/focus.html
```

截图：桌面 1440×900；手机 390×844 @2x；对比图 1800×1320。

## 状态

- 本轮只做到界面结构，不含产品代码实现。每套展示桌面完整结构 + 手机代表场景；Focus 的手机图是「专注会话」状态，不是全部功能入口。
- 选定 **Stream / Spaces / Focus** 后：补齐该方向的所有状态（首页、搜索、设置、会员、空状态、错误状态），再进入产品代码。
- 摄影为 Unsplash 占位素材，上线前需确认授权并替换。
