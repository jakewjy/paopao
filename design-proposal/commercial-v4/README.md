# Paopao · Soft Systems（round 03）

> 针对反馈「画面还可以，但有点用力过猛；颜色不要太死板，也不要太花哨」。
> 状态：**待选颜色方向**。本轮仍是视觉与交互提案，未改产品代码。

## 三个颜色世界

| 方向 | 感觉 | 适合 | 交互气质 |
|---|---|---|---|
| **Moss / 苔** | 苔绿、燕麦、奶白；安静但不冷 | 首发默认（推荐） | **Breathe**：柔和入场、AI 聚焦、轻量呼吸 |
| **Apricot / 杏** | 杏色、奶油、可可；暖但不烫 | 更亲近、更情侣向 | **Pop**：轻微弹性、触感反馈、温暖表情 |
| **Tide / 潮** | 雾蓝、海盐、奶油；清透、松弛 | 更贴近现有品牌蓝 | **Glide**：滑动导航、轻层叠、呼吸背景 |

这一轮不再做黑白/金卡/渐变徽章那种「用力」的高级感。颜色用低饱和的自然色，彩度主要来自摄影和消息气泡；背景只带很轻的雾气，不做持续动画。

## 相比上轮的变化

- 所有主题从纯黑白变成「一个主色 + 一个暖色微光」。
- 头像和聊天里的照片恢复自然色，不再全黑白。
- 桌面和手机都使用柔和的背景渐变与浮起的底部导航。
- 会员卡从黑色/金色高对比卡片换成浅色渐变卡片；更轻，不压过聊天。
- 输入框、发送按钮、选中行、AI 星标都有主题色，但不做满屏渐变。
- 主题色可在「我 → 外观」切换；手机底部导航是半透明悬浮条。
- 大标题改为中等字重，去掉仿杂志式衬线。

功能没有变少：关系、AI、会员、文件、通话、隐私入口还在，只是回到合适的位置。

## 交互语言

这些参考的是 Apple Design Awards 里**交互类作品的行为**，不是复刻视觉：

- **Focus（借鉴 Mela）**：点输入框旁的星标时，消息降低对比度；建议从底部轻推上来，只给 3 个选项，点击空白/再点星标回到原处。
- **Next step（借鉴 Crouton）**：当前下一步始终在手边，不藏进多层菜单。
- **Gesture（借鉴 iA Writer）**：左滑回列表、右滑看资料；长按消息才出现表情与回复；手势有阻尼，取消不误触。
- **Sensory feedback（借鉴 CapWords / Denim）**：发送后 280ms 落定；表情选中轻弹 1 次；可选震动/轻音，默认不响，系统减少动态效果时全部降级。
- **Direct manipulation（借鉴 Rytmos）**：操作跟着手指/指针走，不做突然跳转。
- **Colour curation（借鉴 Lumy）**：每种气质只控制 3–4 个主色，颜色不靠饱和度抢注意力。
- **Delight（借鉴 CapWords / Denim）**：一次只留一个值得记住的反馈，不做全屏烟花、闪屏和无限循环。

具体运动参数建议：发送 280ms spring；AI 面板 320ms；导航指示 220ms；表单聚焦 200ms；表情 160ms。所有动画支持 `prefers-reduced-motion`，不提供无限闪烁、抖动。

## 参考链接

- [Apple Design Awards 2025](https://developer.apple.com/design/awards/2025/)：Interaction（iA Writer、Mela、Taobao），Delight（CapWords、Lumy、Denim）
- [Apple Design Awards 2024](https://developer.apple.com/design/awards/2024/)：Interaction（Crouton、Rytmos），Delight（Bears Gratitude、NYT Games）
- [Apple Human Interface Guidelines](https://developer.apple.com/design/human-interface-guidelines/)

## 文件

- [`index.html`](index.html)：可切换三种颜色、查看完整效果与交互说明
- [`assets/compare.png`](assets/compare.png)：三套颜色对比（1800×1320）
- `assets/{moss,apricot,tide}-{desktop,home,chat,profile}.png`：每套 4 张效果图
- [`source/mockup.html`](source/mockup.html)：效果图源文件，`?tone=moss|apricot|tide&screen=desktop|home|chat|profile`
- [`source/compare.html`](source/compare.html)：对比图源文件
- [`assets/photos/`](assets/photos)：Unsplash 占位摄影

## 颜色 token

| | Moss | Apricot | Tide |
|---|---|---|---|
| 页面底色 | `#EEEFE6` | `#F8F0E6` | `#EFF4F5` |
| 面板 | `#FFFDF7` | `#FFFDFA` | `#FCFEFF` |
| 主色 | `#4F7358` | `#B05A3E` | `#3F7188` |
| 我的气泡 | `#557A5E` | `#B05A3E` | `#406F85` |
| 选中行 | `#E8EFE1` | `#FBE7D8` | `#E4F0F3` |
| 会员渐变 | `#DDE8D5 → #FAF3E3` | `#F5D2BC → #FFF8EF` | `#D7E7EB → #F8FCFC` |
| 暖色点缀 | `#D4A45D` | `#C99A52` | `#DAB77B` |

## 摄影

Unsplash 占位素材（仅用于概念图；上线前确认授权并替换为产品自有素材）：

- `woman-man` — https://images.unsplash.com/photo-1524504388940-b1c1722653e1
- `man-lin` — https://images.unsplash.com/photo-1500648767791-00dcc994a43e
- `man-chen` — https://images.unsplash.com/photo-1506794778202-cad84cf45f1d
- `woman-gu` — https://images.unsplash.com/photo-1534528741775-53994a69daeb
- `woman-su` — https://images.unsplash.com/photo-1494790108377-be9c29b29330
- `cafe` — https://images.unsplash.com/photo-1509042239860-f550ce710b93

## 生成方式

```bash
cd design-proposal/commercial-v4
python3 -m http.server 8092
# http://127.0.0.1:8092/index.html
# http://127.0.0.1:8092/source/mockup.html?tone=moss&screen=desktop
```

截图：桌面 1440×900；手机 390×844 @2x；对比图 1800×1320。
