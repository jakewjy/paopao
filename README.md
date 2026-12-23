# 🫧 Paopao — AI Chat + Desktop Pet + Mini Games

> **一个带有 AI 桌面宠物的即时聊天社交平台** · AI Chat App with Interactive Desktop Pet & Mini Games

[![online](https://img.shields.io/badge/online-🟢-green.svg)](https://paopao0515.com)
[![node](https://img.shields.io/badge/node-≥22.18-blue.svg)](https://nodejs.org/)
[![react](https://img.shields.io/badge/react-19-61dafb.svg)](https://react.dev/)
[![pwa](https://img.shields.io/badge/PWA-ready-5a5af5.svg)](https://paopao0515.com)
[![devices](https://img.shields.io/badge/devices-20+-0a84ff.svg)](https://paopao0515.com)

---

### 🌐 Try it now → [paopao0515.com](https://paopao0515.com) · Free to register · No install needed

**直接在浏览器打开就是 App**——手机"添加到主屏幕" → 独立应用模式，桌面用 Electron 包起来，跨设备数据实时同步。

---

## Why Paopao? — 一句话

普通 IM 只有聊天，**Paopao 让 AI 活在你的屏幕上**。而且它是"打开即用"的纯网页——手机、平板、桌面、甚至智能手表/车机/折叠屏/鸿蒙药丸屏/visionOS Vision Pro，同一个 URL，自适应到底。

✅ **跨设备零安装** · ✅ **灵动岛网页版** · ✅ **AI 桌宠** · ✅ **迷你游戏** · ✅ **全平台自适应**

---

## ✨ Features

### 🌐 Cross-Device · 跨设备
- **所有浏览器**：Chrome / Safari / Edge / Firefox / 微信内置 / QQ 浏览器 / 三星浏览器 / ArkWeb / Electron
- **所有操作系统**：iOS / Android / HarmonyOS / macOS / Windows / Linux / ChromeOS / visionOS / watchOS / WearOS / Tizen
- **所有设备形态**：手机 / 平板 / 桌面 / 智能手表 / 车机 (CarPlay/Android Auto) / TV 机顶盒 / 游戏机 (Steam Deck/Switch/ROG Ally) / 折叠屏外展开 / visionOS Vision Pro
- **跨设备互动**：设置页实时显示"有几台设备正在用 Paopao"，同一账号多端在线一目了然

### 🏝️ Dynamic Island · 灵动岛网页版
- 在独立应用模式（PWA standalone）+ 刘海/挖孔/灵动岛设备上自动启用
- 收起态：120px 药丸 · 绿色=在线 · 蓝色=连接中 · 红色=新消息
- 展开态：340px 大药丸 · 头像+消息预览+✓已读/✕忽略按钮 · 5 秒后自动折叠
- 兼容：iOS 14 Pro+ 灵动岛 / iPhone 传统刘海 / 安卓挖孔 / 鸿蒙 Mate 药丸屏
- 普通浏览器不显示（浏览器自己有通知中心，不冲突）

### 💬 Real-time Messaging
- 私有聊天支持图片、表情、定位、视频
- 已读回执、撤回、转发、AI 自动回复
- 手动标为未读（多端同步），参考 Telegram / 微信；不倒退阅读水位
- Toast 三态提示：默认 / 成功绿 / 错误红 / 警告橙

### 🐾 AI Desktop Pet
- 可拖拽桌宠贴在页面边缘
- 消息气泡通知、代你回复消息
- **11+ 角色皮肤**——设置页"外观与聊天"里切换

### 🎮 Mini Games
- 内置浏览器小游戏 · 支持在线对战
- 动态定价：热门游戏稍贵，冷门游戏固定 1 币

### 🎨 Apple-grade UI · 苹果级 UI
- **macOS Settings 双栏侧边栏**（宽屏 ≥1024px）：220px 彩色图标 sidebar + 右侧 Grouped Inset 卡片，滚动高亮自动同步
- **iOS Settings 单栏**（窄屏 <1024px）：吸顶搜索 + 0.5px hairline 分隔 + iOS UISwitch 开关
- **全键盘弹起适配**：100dvh + visualViewport + safe-area-inset-top/bottom 四重补偿，iOS Safari / Chrome / 鸿蒙弹键盘都不炸
- **44px 强制热区**（触屏设备所有按钮 min 44×44）
- **深色模式 / 高对比度 / 减少动画** 系统设置自动响应

### 🎨 Customization
- 浅色 / 深色主题（跟随系统）
- 聊天气泡皮肤 + 背景图
- 字体大小可调（小 / 默认 / 大）
- 桌宠皮肤管理：隐藏 / 恢复 / 删除

---

## 🧱 Tech Stack

| Layer | Tech |
|---|---|
| Frontend | React 19 + TypeScript + Vite |
| Backend | Node.js + ESM native .ts |
| Database | SQLite |
| Reverse Proxy | Caddy (auto HTTPS) |
| Deploy | systemd + VPS |
| PWA | Service Worker + Push API + Web Notifications |
| Desktop | Electron |

---

## 🚀 Run locally

```bash
# 1. Clone
git clone https://github.com/jakewjy/paopao.git
cd paopao

# 2. Install
npm install          # or pnpm install

# 3. Run dev (frontend + backend together)
npm run dev

# 4. Open http://localhost:8788
```

### Build for production

```bash
npm run build        # frontend build + TS type check
npm start            # run production server
```

---

## 📁 Structure

```
paopao/
├── app/
│   ├── src/         # React + TSX frontend
│   │   ├── components/DynamicIsland.tsx  # 灵动岛网页版
│   │   ├── ux10-settings.css             # 苹果级设置页
│   │   ├── dynamic-island.css            # 灵动岛样式
│   │   ├── cross-browser.css             # 全浏览器兼容层
│   │   └── niche-platforms.css           # 手表/TV/车机/折叠屏微调
│   └── public/      # static assets + manifest.webmanifest + sw.js
├── server/
│   └── src/         # Node.js API + WebSocket 实时消息 + /api/devices 跨设备查询
├── shared/          # shared TS modules (game rules, models)
├── scripts/         # build / deploy / auto-push.sh
├── electron/        # desktop wrapper
└── package.json
```

---

## 🛠️ For Developers

### 全自动同步（推荐）

```bash
# 一次性装好，以后每次 git commit 完自动 push + 部署 + 验线上版本
bash scripts/auto-push.sh install-hook
```

**队友 clone 完仓库后也跑同样这一行**，就全自动了。

自动脚本会：
1. 加锁（避免多个 AI 同时 commit 覆盖）
2. push 到 GitHub
3. 跑 `vps-push.sh` 部署到 VPS
4. 验线上 `/api/version` build id 和本地一致

### 手动一键

```bash
bash scripts/sync-all.sh --msg "what you changed"
```

Save → pull from GitHub → merge → push → build → deploy.

See [AGENTS.md](./AGENTS.md) for collaboration rules.

---

## 🏗️ Architecture

```
Any Device · Any Browser
  │
  ▼
Caddy (80/443)  ← HTTPS auto-renew, security headers, black-translucent 状态栏
  │
  ▼
Paopao Node.js (systemd, :8787, localhost only)
  │
  ├── API routes (chat, coins, /api/devices 跨设备在线数)
  ├── WebSocket 实时消息 (多端同步)
  ├── Static files (dist/)
  └── SQLite database
```

---

## 🔒 Security

- `.data/` and `.env` in `.gitignore` — **never committed**
- VPS keys / SSH private keys stay local only
- Paopao binds `127.0.0.1` — not directly reachable from outside
- Caddy blocks `.git`, `.env`, `/debug`, `/swagger`, `/metrics`
- UFW firewall (default DROP) + Fail2Ban

---

## 📜 License

Proprietary. Contact the owner for commercial inquiries.

---

### SEO / 推荐关键词
`AI chat app`, `desktop pet`, `动态岛网页版`, `灵动岛`, `cross-device web app`, `PWA`, `instant messaging`, `即时聊天`, `AI桌宠`, `聊天应用`, `mini games online`, `社交应用`, `React chat`, `Node.js IM`, `browser game platform`, `鸿蒙适配`, `visionOS app`, `carplay web app`
