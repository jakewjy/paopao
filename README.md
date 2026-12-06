# 🫧 泡泡 (Paopao)

> 即时聊天 + AI 桌面宠物 + 迷你游戏 + 社交互动平台

[![online](https://img.shields.io/badge/online-🟢-green.svg)](https://paopao0515.com)
[![node](https://img.shields.io/badge/node-≥22.18-blue.svg)](https://nodejs.org/)
[![react](https://img.shields.io/badge/react-19-61dafb.svg)](https://react.dev/)

---

🌐 **在线体验**: https://paopao0515.com · 免费注册试用
🐙 **GitHub**: 本仓库

---

---

## ✨ 主要功能

### 💬 即时聊天
- 一对一私聊，支持图片、表情、位置、视频消息
- 消息已读/未读、撤回、转发
- AI 自动回复（可开关）

### 🐾 AI 桌面宠物
- 可拖拽的桌面小精灵常驻页面
- 显示通知气泡、帮你回复消息
- 11+ 个可切换角色皮肤（点击"换皮肤"按钮）

### 🎮 迷你游戏
- 内置多个小游戏，支持在线对战
- 动态定价：热门游戏稍高，冷门游戏 1 元币

### 💝 社交互动
- 爱心、戳一戳、赠送礼物
- 等级系统（熟悉度/亲密度）
- 关系模式切换

### 🎨 自定义外观
- 深色/浅色主题
- 聊天气泡皮肤
- 聊天气泡背景

---

## 🛠️ 技术栈

| 层 | 技术 |
|---|---|
| 前端 | React 19 + TypeScript |
| 后端 | Node.js + ESM (原生 .ts) |
| 构建 | Vite + esbuild |
| 包管理 | pnpm / npm |
| 部署 | Caddy 反代 + systemd + VPS |
| 桌面 | Electron |

---

## 🚀 本地运行

### 前置要求
- Node.js >= 22.18.0
- pnpm（推荐）或 npm

### 安装 & 启动

```bash
# 1. Clone
git clone https://github.com/jakewjy/jake.git
cd jake

# 2. 装依赖
pnpm install          # 或 npm install

# 3. 启动开发服务器
pnpm dev              # 同时跑前后端

# 4. 访问
# 前端: http://localhost:8788  (由后端静态托管 dist/)
# API:  http://localhost:8788/api/*
```

### 构建生产版本

```bash
pnpm build            # 前端构建 + TS 类型检查
pnpm start            # 跑生产 server
```

---

## 📁 项目结构

```
jake/
├── app/
│   ├── src/           # 前端 React + TSX 组件
│   │   ├── components/
│   │   ├── main.tsx
│   │   └── *.css
│   └── public/        # 静态资源
├── server/
│   ├── src/           # 后端 Node.js API
│   └── test/          # 后端测试
├── shared/            # 前后端共享的 TS 模块
├── scripts/           # 构建/部署/同步脚本
│   ├── sync-all.sh    # ⭐ 一键同步+部署
│   └── vps-push.sh    # 旧部署脚本
├── electron/          # 桌面版壳子
├── dist/              # 构建产物（自动生成）
├── AGENTS.md          # AI 协作规则
└── package.json
```

---

## 🛠️ 开发者协作

**改完代码只需要一行命令：**

```bash
bash scripts/sync-all.sh --msg "你改了啥"
```

自动完成：保存改动 → 拉 GitHub 最新 → 合并 → push → 构建 → 部署。

> 详细规则见 [AGENTS.md](./AGENTS.md)

---

## 🏗️ 架构概览

```
用户浏览器
    │
    ▼
  Caddy (80/443) ← HTTPS 证书自动续签
    │
    ▼
  paopao Node.js (systemd, 端口 8787)
    │
    ├── API 路由
    ├── 静态资源 (dist-release/)
    └── SQLite 数据库
```

---

## 🔒 安全说明

- `.data/` 和 `.env` 已加入 `.gitignore`，**永远不会被提交**
- VPS 密钥、SSH 私钥只存在本地
- 生产环境 VPS Host 请自行配置，不要从仓库泄露的 IP 猜服务器位置

---

## 📜 License

本项目暂未开源完整源码，版权归原作者所有。如需商业合作请联系项目 owner。
