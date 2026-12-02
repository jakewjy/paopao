# 自建表情包与表情设置（参考微信）

> 2026-11-11 实现。用户不再只能一张一张地创建单个表情，而是可以从相册一次导入多张图片、
> 拼成自己的表情包，并像微信「表情包管理」一样改名、换封面、排序、批量整理和设置面板偏好。

## 目标

- 用户可以「自己添加自己的表情包」：一次选多张图片，命名后成为一个表情包，出现在聊天表情面板。
- 表情包可以管理：改名字、换封面、删除、调整在面板里的顺序。
- 单个表情可以批量整理：加入某个表情包、移出表情包、批量删除；也可以继续从相册添加。
- 表情设置参考微信，并跟随账号同步：
  - 显示最近使用的表情
  - 发送表情后自动收起表情面板
  - 我的表情包排在官方表情包前面
- 保留已有能力：表情工坊、网络表情搜索、内置表情包（2026-11-11 从 5 套 × 16 张扩到 20 套 × 50 张 = 1000 张，见 `shared/stickerCatalog/`）、表情消息鉴权和最近使用记录。

## 数据模型

`server/src/db.ts`：

```sql
-- 用户自建表情包
CREATE TABLE sticker_packs (
  id TEXT PRIMARY KEY,           -- spk_<uuid>
  owner_id TEXT NOT NULL,        -- 只属于一个账号
  name TEXT NOT NULL,            -- 1–20 个码点
  sort_order INTEGER NOT NULL,   -- 面板里的顺序，0 开始
  cover_sticker_id TEXT,         -- 可为空，空时客户端回退到第一张
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

-- 每账号一份面板偏好
CREATE TABLE sticker_settings (
  user_id TEXT PRIMARY KEY,
  show_recent INTEGER NOT NULL DEFAULT 1,
  auto_close_after_send INTEGER NOT NULL DEFAULT 1,
  packs_first INTEGER NOT NULL DEFAULT 1,
  updated_at INTEGER NOT NULL
);

-- stickers 新增一列
ALTER TABLE stickers ADD COLUMN pack_id TEXT;
```

旧库升级由 `openDb()` 中的 `ensureColumn()` 完成；`pack_id` 的索引在加列之后创建，
避免历史数据库在 `CREATE INDEX` 阶段启动失败。表情包删除时，包里的 `stickers` 行一并删除，
图片文件由 HTTP 层清理；历史消息保留 `stickerId`，和删除单个表情一样显示「表情已失效」。

## 接口

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/sticker-packs` | 我的表情包，按 `sort_order` 排 |
| POST | `/api/sticker-packs` | `{ name }` 新建，上限 20 个 |
| PATCH | `/api/sticker-packs/:id` | `{ name?, coverStickerId? }`，封面必须属于该包 |
| PUT | `/api/sticker-packs/order` | `{ ids: string[] }`，必须恰好包含我的全部表情包 |
| DELETE | `/api/sticker-packs/:id` | 删除包和包内表情，返回文件清理所需的表情 id |
| GET | `/api/sticker-settings` | 读取面板偏好 |
| PATCH | `/api/sticker-settings` | 布尔字段局部更新 |
| POST | `/api/stickers?name=&packId=` | 上传 PNG/WebP/JPEG；`packId` 可选 |
| PATCH | `/api/stickers/:id` | `{ packId: string \| null, name? }`，移入/移出表情包 |
| DELETE | `/api/stickers/:id` | 删除单个表情；若是封面，自动回退到下一张 |

约束：

- 单账号最多 500 个自定义表情（单张 + 包内合计）、50 个表情包、每个包最多 200 张。
  （2026-11-11 调整：原为 100 / 20 / 60；表情包数量、每包张数、自定义表情总数一起放大。）
- 单张上传 2MB，客户端会先把相册图片居中裁成 512×512、重新编码为静态 PNG 再上传。
- 所有表情包/表情接口只允许操作本人数据；他人的表情包统一返回 404，他人的表情返回 403。
- 表情文件鉴权规则沿用 `canViewSticker`：本人，或该表情已经发进其所在会话的成员可读。

## 前端

新增组件：

- `app/src/components/StickerManager.tsx`：表情包管理弹窗。
  - 首页：我的表情包网格、新建入口、排序模式、单个表情批量操作。
  - 新建：包名、多图选择/拖拽、点图选封面、上传进度。
  - 表情包详情：改名、换封面、添加表情、批量移出/删除。
  - 设置：三个开关 + 存储用量 + 快捷入口。
- `app/src/stickerAssets.ts`：鉴权图片的共享 objectURL 缓存 + 4 路并发加载 Hook，选择器和管理器共用。
- `app/src/stickerUpload.ts`：相册图片校验、居中裁切、512 PNG 编码。

选择器 `StickerPicker.tsx`：

- 头部新增「管理」齿轮，打开 `StickerManager`。
- 表情包 chip 先按「我的表情包排前面」设置排序，再显示内置表情包。
- 自建包 chip 显示封面和数量；点开直接发送包内表情。
- 「我的」只显示未归包的单个表情；「添加」chip 直达新建表情包。
- 「最近」chip 受设置控制；发送后是否收起面板也读取设置。

`ChatView` 每次打开选择器/管理器时并行拉取表情、表情包和设置（`Promise.allSettled`），
单个接口失败不会让整个面板不可用。管理器自行拉取最新数据，变更后通知 ChatView 刷新。

## 测试

服务端：

```bash
node --test server/test/sticker-packs.test.ts
```

覆盖：建包/改名/换封面/排序/删除、封面回退、单个表情移入移出、跨账号 404/403、
名称与封面校验、20 个包上限、设置的默认值/持久化/参数校验/账号隔离、文件在删包后失效。

浏览器：

```bash
PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" \
  BASE_URL=http://127.0.0.1:8790 node scripts/test-sticker-packs.mjs
```

覆盖：从相册建 3 张的包 → 详情补 1 张 → 换封面 → 添加单个表情并批量移入包 →
关闭「发送后收起」→ 从自建包发送且面板保持打开 → 重新开启后自动收起 →
API 数据一致 → 390px 手机端管理器/新建页无横向溢出。截图在 `shots/sticker-packs-*.png`。

回归：`scripts/test-stickers.mjs` 继续覆盖内置表情、表情工坊、自定义表情发送和手机端。

## 已知限制

- 没有微信那种云端表情包商店/链接导入；「添加」只支持本机相册。
- 相册导入和表情工坊一样导出静态 PNG，不支持动图。
- 排序目前是左右箭头（桌面/手机一致），没有拖拽；包内表情暂不支持自定义排序。
- 删除表情包不回收历史消息引用，旧消息显示「表情已失效」。
- 表情包名称和图片属于用户生成内容；正式上线需要接入图片内容审核、版权审核和未成年人保护。
