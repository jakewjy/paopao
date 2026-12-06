# 🫧 Paopao — AI Chat + Desktop Pet + Mini Games

> **一个带有 AI 桌面宠物的即时聊天社交平台** · AI Chat App with Interactive Desktop Pet & Mini Games

[![online](https://img.shields.io/badge/online-🟢-green.svg)](https://paopao0515.com)
[![node](https://img.shields.io/badge/node-≥22.18-blue.svg)](https://nodejs.org/)
[![react](https://img.shields.io/badge/react-19-61dafb.svg)](https://react.dev/)

---

### 🌐 Try it now → [paopao0515.com](https://paopao0515.com) · Free to register

---

## Why Paopao? — 一句话

普通 IM 只有聊天，**Paopao 让 AI 活在你的屏幕上**：可拖拽的桌面宠物、消息气泡通知、自动陪聊，还有内置小游戏一起玩。

✅ **即时通讯** · ✅ **AI 桌宠** · ✅ **迷你游戏** · ✅ **社交礼物** · ✅ **主题皮肤**

---

## ✨ Features

### 💬 Real-time Messaging
- Private chat with images, emoji, location, video
- Read receipts, recall, forward
- Optional AI auto-reply

### 🐾 AI Desktop Pet
- Draggable pet lives on your page edge
- Shows notification bubbles, replies messages for you
- **11+ character skins** — click "Change Skin" in settings to switch

### 🎮 Mini Games
- Built-in browser games with online play
- Dynamic pricing: popular games cost a bit more, unpopular ones = 1 coin

### 💝 Social
- Hearts, pokes, gift sending
- Familiarity / Intimacy levels
- Relationship modes

### 🎨 Customization
- Light / Dark theme
- Chat bubble skins + backgrounds

---

## 🧱 Tech Stack

| Layer | Tech |
|---|---|
| Frontend | React 19 + TypeScript + Vite |
| Backend | Node.js + ESM native .ts |
| Database | SQLite |
| Reverse Proxy | Caddy (auto HTTPS) |
| Deploy | systemd + VPS |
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
│   └── public/      # static assets
├── server/
│   ├── src/         # Node.js API
│   └── test/        # backend tests
├── shared/          # shared TS modules (game rules, models)
├── scripts/         # build / deploy scripts
├── electron/        # desktop wrapper
└── package.json
```

---

## 🛠️ For Developers

One command to sync + deploy:

```bash
bash scripts/sync-all.sh --msg "what you changed"
```

Auto: save → pull from GitHub → merge → push → build → deploy.

See [AGENTS.md](./AGENTS.md) for collaboration rules.

---

## 🏗️ Architecture

```
Browser
  │
  ▼
Caddy (80/443)  ← HTTPS auto-renew, security headers
  │
  ▼
Paopao Node.js (systemd, :8787, localhost only)
  │
  ├── API routes
  ├── Static files (dist-release/)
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
`AI chat app`, `desktop pet`, `即时聊天`, `AI桌宠`, `聊天应用`, `mini games online`, `社交应用`, `React chat`, `Node.js IM`, `instant messaging`, `AI companion`, `online chat with AI`, `browser game platform`
