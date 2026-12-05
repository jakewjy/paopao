# 通话 v2：1080p + 摄像头能力测试 · 2026-12-04

## 和 v1 的关系

- v1 包：`call-fixes-2026-12-04.tar.gz`，已交给另一台设备合并；内容是 720p 通话修复。
- **v2 包（本包）**：在 v1 基础上把 1:1 视频默认档改成 **1080p**，并新增摄像头能力测试页。
- 如果 v1 还没合并：直接用 v2 的 `videoQuality.ts` 等文件合并，不要先合 v1 再合 v2。
- 如果 v1 已经合并：以 v1 合并后的源码为准，只把 v2 的 1080p 改动叠加进去（`videoQuality.ts` 的档位、
  `scripts/test-call-quality.mjs` 的断言、`app/public/quality-test.html`）。

## v2 改动

1. `app/src/videoQuality.ts`
   - 1:1 桌面：1920×1080@30，4.5 Mbps，`maintain-resolution`；
   - 1:1 手机：1920×1080@30，4 Mbps，`maintain-resolution`；
   - 低端机：1920×1080@20，2.5 Mbps，保持 1080p；
   - 3G/省流：1920×1080@15，1.5 Mbps，保持 1080p；
   - 群通话仍 640×360（mesh 上行限制），屏幕共享仍 1920×1080。
2. `app/public/quality-test.html`
   - 手机打开 `/quality-test.html`，点「开始测试」；
   - 依次试 1080p30 / 1080p24 / 1080p60 / 720p60 / 720p30；
   - 显示实际采集分辨率、实际 fps、能力上限，可一键复制 JSON。
3. 测试/脚本同步更新：`server/test/video-quality.test.ts`、`scripts/test-call-quality.mjs`。

## 本地隔离验证（未碰线上）

用独立端口 + 独立 DB + 本地 TURN，两路真实 PeerConnection：

| 指标 | 结果 |
|---|---|
| 采集 | 1920×1080@30（fake 1080p 摄像头） |
| 发送参数 | maxBitrate=4,000,000 / maxFramerate=30 / maintain-resolution |
| `scaleResolutionDownBy` | 1（不二次压缩） |
| 远端 video | 1920×1080 |
| 手机端通话控件 | `backdrop-filter: none` |
| 质量回归 | `test-call-quality.mjs` 22/22 |
| 1:1 回归 | `test-call.mjs` 46/46 |

注意：无头 Chromium 是软件编码，1080p 只有约 9fps；默认 fake 摄像头是 1080p@20fps。
真机硬件 H.264 编码通常能到 30fps，但必须用 `/quality-test.html` 在每台手机上实测，
不要用无头浏览器的 fps 代表真机。

## 验证步骤

合并后重新构建、部署，然后：

1. 手机打开 `https://paopao0515.com/quality-test.html`，点「开始测试」，把 JSON 发回；
2. 两台不同网络手机打视频，看远端画面是否 1920×1080；
3. `getStats` 里 `frameWidth/Height=1920×1080`，`qualityLimitationReason` 不应长期是 `cpu`；
4. 如果某台手机 1080p30 实测 fps 低于 20，建议把该机型降到 1080p24/20（仍保持 1080p）；
5. TURN 已放行并验证：TCP/UDP 3478、UDP 49160-49200。

## 线上状态（2026-12-04 12:00 更新）

- 另一台设备已在 11:59 部署 v1 合并构建 **`mx8gfqkd-ekocqx`**（包含 720p 修复）；
- v2 1080p **尚未合并上线**；
- 我们的 720p 构建：`/srv/paopao/dist-release-ours-mx8fdx2k`；
- 我们的 1080p 构建：`/srv/paopao/dist-release-ours-1080p-mx8gimh7`（`mx8gimh7-or18p4`）；
- v1 部署前备份：`/srv/paopao/dist-release.bak-20261204-113031`。

合并 v2 后请先备份当前 `mx8gfqkd-ekocqx`，再部署；部署后 `/quality-test.html` 应该可访问。
