# 通话修复交接包 · 2026-12-04

## 线上现状

- 线上 `dist-release` 已恢复为另一台设备在 **11:10** 部署的构建 **`mx8eo4io-ixyarm`**；
  该构建包含本地源码没有的功能（六边形消消乐、下线其它所有设备、成语词典等），
  不能直接用本地构建覆盖。
- 本次通话修复的构建 **`mx8fdx2k-234h8o`** 保存在服务器：
  `/srv/paopao/dist-release-ours-mx8fdx2k`
  （回滚备份：`/srv/paopao/dist-release.bak-20261204-113031`）。
- TURN 云防火墙规则已放行并验证：TCP/UDP 3478、UDP 49160-49200。
  `scripts/check-turn-reach.mjs <YOUR_SERVER_IP> 3478` 与 `scripts/check-rtc.mjs`
  均通过，relay 候选可用。

## 需要合并的内容

请以**另一台设备的最新源码为准**，把下面这些文件和本次修复的 hunk 合并进去；
不要直接用本包里的整份文件覆盖，`useCall.ts` / `styles.css` 很可能已有对方的新改动。

新增：
- `app/src/videoQuality.ts`
- `scripts/test-call-quality.mjs`
- `scripts/check-turn-reach.mjs`
- `server/test/video-quality.test.ts`
- `server/test/rtc-policy.test.ts`

修改：
- `app/src/rtc.ts`：`ensureIceServersReady`、`resolveIceTransportPolicy`（无 TURN 时忽略残留 relay 开关）
- `app/src/hooks/useCall.ts`：建 PC 前等 ICE 配置；被叫 `role="answer"` 不预建 transceiver；屏幕共享保轨；relay 候选诊断
- `app/src/hooks/useGroupCall.ts`：群通话建 PC 前等 ICE 配置；sender 质量参数
- `app/src/components/CallOverlay.tsx` / `GroupCallOverlay.tsx`：`data-call` 标记
- `app/src/styles.css`：移动端通话关闭 backdrop-filter、暂停背景动画
- `scripts/check-rtc.mjs`：修复 TURN 列表打印时 `server is not defined`
- `BUGFIXES.md` / `TURN_SETUP.md`：本轮根因与验证记录

## 验证

- `node --experimental-strip-types --test server/test/*.test.ts`：652/652
- `scripts/test-call.mjs` 46/46、`test-group-call.mjs` 12/12、
  `test-screen-share.mjs` 35/35、`test-call-quality.mjs` 22/22
- 线上 TURN：`check-turn-reach` TCP/UDP 均通；`check-rtc` 收到 relay 候选；
  两路 `iceTransportPolicy=relay` 的 PeerConnection data channel 成功

合并后请重新构建，并确认线上 `/api/version`、`/api/rtc-config` 以及一通真实视频通话。
