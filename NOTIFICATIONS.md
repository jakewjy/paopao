# 泡泡 · 后台与锁屏消息提醒

桌面版（`release/泡泡.app`）现在会在用户使用其他软件、最小化窗口、甚至关闭窗口之后，继续用 macOS 通知中心提醒新消息；锁屏和息屏时也会出现在锁屏界面上。

手机 / iPad / 浏览器版同样有消息提醒：页面开着时走浏览器通知（单栏布局返回会话列表后也算「不在看这个会话」，照常提醒），
页面关掉 / 锁屏 / 切到别的 App 时由**离线提醒（Web Push）**把来电和新消息推成系统通知，点通知直接回到对应会话。
iOS / iPadOS 需要先用 Safari「添加到主屏幕」、从主屏幕图标打开并允许通知（iOS 16.4+）；完整矩阵见下方「手机 / iPad」与「离线提醒」。

> 提醒中心（新功能上线 / 纪念日 / 自定义提醒 / 特别关心）复用本文的同一条通知链路，
> 完整说明见 [REMINDERS.md](REMINDERS.md)。特别关心的通知会带「⭐ 特别关心」副标题，
> 桌面版用 macOS 的 Glass 提示音；提醒到点则使用「⏰ 泡泡提醒」标题。

## 用起来是什么样

| 场景 | 行为 |
|---|---|
| 正在看这个会话 | 不打扰 |
| 正在看别的会话 / 用的是其他软件 | 屏幕右上角弹出系统通知，标题是对方昵称，正文是消息内容 |
| 群聊 | 标题是群名，副标题是发消息的群成员，正文是内容 |
| 关闭窗口 / 最小化 / ⌘H | 应用留在 Dock 里继续收消息，照常弹通知；点 Dock 图标恢复窗口 |
| 点击通知 | 自动切到泡泡并打开对应会话 |
| Dock 图标 | 显示所有窗口的未读消息总数，读完自动清空 |
| 锁屏 / 息屏 | 通知进入 macOS 通知中心并显示在锁屏上；屏幕熄灭时会先点亮屏幕（可在设置里关闭） |
| 图片 / 语音 / 文件 / 表情 | 显示「［图片］」「［语音］」「［文件］xxx」「［表情］」 |
| 自定义提示音 | 选中自己添加的声音时，新消息到达在页面里播放这段声音，系统通知同步静音避免双响；播放失败（自动播放被拦 / 文件被删 / 格式解不了）退回系统提示音。声音只存本机，见 [MESSAGE_SOUND_SPEC.md](MESSAGE_SOUND_SPEC.md) |
| 单个会话开了免打扰 | 不弹通知、不响提示音；会话列表显示小红点，Dock 角标不计入（单聊的「特别关心」可覆盖免打扰） |
| 来电（1:1 语音 / 视频、群语音 / 群视频） | 响铃；页面不在前台时额外弹系统通知、闪标签页标题，点通知回到泡泡接听；和消息提醒互相独立，见 [CALL_ALERTS_SPEC.md](CALL_ALERTS_SPEC.md) |
| 页面 / App 已关闭后的来电（开启「离线来电提醒」时） | 浏览器 Web Push 推一条系统来电通知（「📞 苏晚 来电」），点通知打开泡泡接听；是否可用取决于部署与推送配置。不开启时靠「上线后补送来电」兜底，见 [CALL_OFFLINE_SPEC.md](CALL_OFFLINE_SPEC.md) |

### 手机 / iPad 上的消息提醒

2026-11-12 修复（用户反馈：「好友给自己发信息，但手机 / iPad 收不到消息提醒」）。三个根因分别修在
`app/src/App.tsx`（单栏布局的「正在看会话」判定）、`app/src/notifications.ts` + `app/public/sw.js`
（浏览器不支持 `new Notification()` 时改走 Service Worker）、`server/src/push.ts` + `server/src/realtime.ts`
（新增离线消息 Web Push）。行为：

| 场景（手机 / iPad / 浏览器） | 行为 |
|---|---|
| 停在会话列表、正看着某个会话 | 不打扰 |
| 停在会话列表，刚打开的会话来了新消息 | 照常弹通知 + 会话列表出现未读数字（以前会误判成「正在看」而静默） |
| 看别的会话 / 切到别的 App / 浏览器标签页在后台 | 弹系统通知；点通知回到对应会话 |
| 锁屏 / App 被系统挂起 / 页面关闭（浏览器进程还在，且已开「离线提醒」） | 服务端 Web Push 推一条「发送者昵称：内容」；群聊标题是群名、第二行是发送人；点通知打开对应会话 |
| iPhone / iPad（iOS 16.4+） | 必须先用 Safari「添加到主屏幕」，**从主屏幕图标打开**并允许通知；Safari 普通标签页收不到离线推送 |
| Android Chrome / iPadOS Chrome 等 | 页面内通知走 Service Worker `showNotification()`（Android Chrome 不支持 `new Notification()` 构造器），离线消息走 Web Push |
| 会话免打扰 | 页面通知和离线推送都不发（特别关心可覆盖） |
| 群聊 | 通知标题是群名，第二行是发消息的群成员，正文是内容 |

> 手机 / iPad 的离线消息推送按「用户」判定：同一账号只要还有**一个**活跃连接（例如电脑浏览器开着、没离开），
> 就不推离线通知，避免多设备重复提醒；手机锁屏但电脑在线时，手机不会收到推送（作为已知限制记录在下方）。

### 重要：macOS 有两个全局开关

系统通知能不能**出现在锁屏上**，不只取决于泡泡，还取决于「系统设置 → 通知」底部的两个开关：

- **在屏幕锁定时显示通知**
- **在显示器睡眠时显示通知**

如果它们没开，通知仍然会进入通知中心，但不会出现在锁屏上。

泡泡会读取（只读，不修改）这两个开关的状态：

- 登录后在右下角提示一次「提醒设置需要注意：锁屏通知被系统关闭…」；
- 「设置 → 消息提醒」里显示三个状态胶囊：系统通知 / 锁屏提醒 / 息屏提醒，异常时显示橙色警告；
- 点「打开系统通知设置」直接跳到 macOS 通知面板，把开关打开即可。

### 会话免打扰

单聊和群聊都可以在聊天头部「⋯ → 消息免打扰」里单独开启，支持 1 小时 / 8 小时 / 1 天 / 永久。
免打扰是**个人设置**：消息照常接收、未读照常累计，只是不弹系统通知、不响提示音，
会话列表用小红点代替数字，Dock 角标不计入；对方和其他群成员完全无感。

限时免打扰到期后会自动恢复提醒，不需要手动关。实现细节、接口和测试见
[CHAT_MUTE_SPEC.md](CHAT_MUTE_SPEC.md)。

单聊可以另外开启「特别关心」：只影响自己的提醒，免打扰也照常弹通知、带专属提示音，
未读汇总在提醒中心，对方和其他群成员无感。见 [REMINDERS.md](REMINDERS.md)。

> 2026-11-10 本机检测结果：系统通知权限已允许，息屏通知已开启，**锁屏通知是关闭的**（`dndDisplayLock = false`）。也就是说，在这台机器上要给泡泡打开「在屏幕锁定时显示通知」，锁屏提醒才会出现。

### 来电提醒（通话）

1:1 语音 / 视频通话和被邀请的群语音 / 群视频会响铃；页面不在前台时（切到别的标签页、其他软件、窗口失焦，
或桌面版窗口隐藏 / 最小化），再叠加系统通知和标签页标题闪烁，点通知直接回到泡泡接听：

| 场景 | 行为 |
|---|---|
| 正在看页面 | 只响铃 + 页面内来电界面；不弹通知、不闪标题 |
| 页面在后台 | 响铃 + 系统通知（标题「📞 苏晚 来电」/「📞 产品组：视频通话」）+ 标题闪烁；回到页面后通知和闪烁自动收掉 |
| macOS 桌面版 | 通知进系统通知中心，来电单独分组；Dock 图标弹跳，点通知恢复窗口并显示来电；窗口隐藏时铃声照常播 |
| 接听 / 拒绝 / 挂断 / 超时 | 立即停铃，撤掉通知和标题闪烁，停止 Dock 弹跳 |
| 同一账号多标签页 | 只有主标签页响铃和弹通知，不会每页都响；任意标签页在前台时不重复弹通知 |
| 设置 | 设置 →「消息提醒」→「通话提醒」开关，默认开启，和「消息提醒」总开关互不影响 |

铃声用 Web Audio 程序合成（不加载音频文件）：单聊是两声「叮咚」（约 2.8 秒一轮），群通话是更明亮的琶音（约 3 秒一轮），
自己呼出时是低音量回铃音（450Hz，约 3.2 秒一声）。铃声正常播放时来电系统通知静音（避免两个声音叠在一起）；
浏览器自动播放被拦、铃声没响时通知不静音，用系统提示音兜底。完整设计、后台送达矩阵和已知限制见 [CALL_ALERTS_SPEC.md](CALL_ALERTS_SPEC.md)。

### 离线提醒（Web Push：来电 + 新消息）

页面 / App 已经关闭、手机锁屏或被系统挂起时，只靠页面内提醒是收不到消息的。开启「离线提醒」后，
服务端会通过浏览器的推送服务（Web Push）把**来电和新消息**推成系统通知，点通知打开泡泡并进入对应会话。
下面的行为是设计约定；**是否可用取决于部署与浏览器 / 服务端推送配置（VAPID 密钥、HTTPS、浏览器支持），
不代表所有环境都可用**：

| 场景 | 行为 |
|---|---|
| 页面已关闭 / 锁屏 / 切走，且浏览器托管着推送 | **新消息**：标题是发送者昵称（群聊是群名），正文是消息内容（图片 / 语音 / 文件 / 表情等显示「［图片］」等摘要），同一会话同 tag 替换不刷屏；**来电**：标题「📞 苏晚 来电」/「📞 产品组：视频通话」，正文「…点击打开泡泡接听」，通知常驻到用户处理（`requireInteraction`） |
| 点通知 | 打开（或切回）泡泡窗口并进入对应会话；页面已经开着时先聚焦窗口再切会话；来电还在响铃期内时直接显示接听界面 |
| 收件人正在用泡泡（在线且没离开） | 不推离线通知，由页面内提醒负责，避免同一条消息响两次 |
| 会话免打扰 | 不推；单聊「特别关心」可覆盖免打扰照常推 |
| 单向拉黑 | 收件人拉黑发送者时收不到这条消息的推送（和消息本身一致） |
| 响铃期内没看到 | 超时后记一条未接来电；如果被叫全程离线、一次都没收到过响铃，服务端再补一条「未接来电」通知 |
| 没开 / 浏览器不支持 | 不影响页面内提醒和来电响铃；对方打开 App / 断线重连后服务端会补送状态，仍可接听 / 读到消息 |
| 桌面 Electron 版 | 已内置系统通知（窗口隐藏/关闭时仍提醒），不需要也不显示这个开关 |

怎么开：**设置 →「消息提醒」→「离线提醒」** 右侧开关（浏览器里才能开）：

- 打开时申请浏览器通知权限 + 订阅 Web Push 并上报服务端；权限被拒、浏览器不支持时会给明确提示；
- 同一行还有「发送测试推送」，用来确认系统通知链路是否正常（标题「泡泡推送测试」，正文「离线提醒已开启（来电 + 新消息）」）；
- 开关状态按浏览器/设备保存；换设备需要重新开；
- **iPhone / iPad**：先用 Safari 打开 `https://paopao0515.com` → 分享 →「添加到主屏幕」，再从主屏幕图标打开泡泡，
  在设置里开启「离线提醒」并允许通知（iOS 16.4+）。设置面板在检测到「尚未添加到主屏幕」时会直接显示这段引导并禁用开关。

已知限制：

- **浏览器完全退出、电脑关机或睡眠时收不到**：Web Push 仍需要浏览器进程接收推送，只是不要求泡泡页面开着；
  真正的「关机也能收到」要靠 APNs / FCM / CallKit 等原生能力。
- **iOS 需要 PWA**：iOS 16.4+ 且必须「添加到主屏幕」后以 PWA 打开才支持 Web Push，Safari 普通标签页收不到离线推送。
- **多设备按用户维度判定**：同账号只要还有任一连接在线且未离开（例如电脑网页开着），手机锁屏时也不会收到离线推送；
  这是为了避免同一条消息在多台设备上重复响。要做到「按设备」提醒，需要客户端上报「设备 → 推送订阅」的对应关系，当前数据模型做不到。
- 服务端重启会丢掉内存里还在响铃的呼叫，推送和补送都会失效（与原有通话行为一致）；消息推送在消息落库后立即发出，不受影响。
- 推送只是兜底：系统勿扰、通知权限、浏览器后台限制都会影响最终是否弹出。
- **离线推送是否出声由系统通知设置决定**：服务端固定 `silent:false`（默认提示音），浏览器里的「提示音」开关只影响页面内提醒；关掉系统通知声音需要到系统设置 / 通知中心里改。

设计、协议字段、VAPID 配置与测试见 [CALL_OFFLINE_SPEC.md](CALL_OFFLINE_SPEC.md)（来电部分）；消息推送另见下文「实现方式」。

## 在设置里调整

设置 → **消息提醒**：

- **消息提醒**：总开关。关闭后不弹系统通知，也不点亮屏幕；Dock 角标仍会更新。
- **通话提醒**：来电响铃；页面在后台 / 窗口隐藏时弹系统通知、闪标签页标题，点通知回到泡泡接听。默认开启，和上面的「消息提醒」总开关互相独立（关掉消息提醒也不影响来电响铃）。详见 [CALL_ALERTS_SPEC.md](CALL_ALERTS_SPEC.md)。
- **离线提醒**：浏览器 Web Push，页面关闭 / 锁屏后由推送服务投递系统通知——**来电 + 新消息**都在内，点通知打开泡泡并进入对应会话；需要浏览器通知权限，桌面版不需要开。是否可用取决于部署与浏览器 / 服务端推送配置，见上方「离线提醒（Web Push：来电 + 新消息）」与 [CALL_OFFLINE_SPEC.md](CALL_OFFLINE_SPEC.md)。
- **提示音**：新消息到达时播放系统提示音。
- **提示音声音**：「提示音」开关下面一行，显示当前是「系统默认提示音」还是「自定义：xxx.mp3」，点「更换」打开「提示音声音」面板：系统默认 / 我的提示音 / 从本机添加音频（最多 6 个、单个 ≤2MB / ≤30 秒、总 ≤10MB，单次最长播 10 秒）。音频只存本机 IndexedDB（`paopao-message-sounds`），选择存 `paopao:notification-prefs.customSoundId`；选中后新消息播放自定义声音、系统通知静音避免双响，播放失败退回系统提示音。详见 [MESSAGE_SOUND_SPEC.md](MESSAGE_SOUND_SPEC.md)。
- **息屏 / 锁屏也提醒**：屏幕熄灭或锁屏时用 `caffeinate -u` 点亮屏幕，让通知直接显示在锁屏上（只在超过 1 分钟没操作或锁屏时触发，不会影响正在用电脑的人）。
- **通知自检**：发一条测试通知，确认系统权限和锁屏显示正常；失败时显示具体原因。
- **打开系统通知设置**：跳到 macOS 通知面板。

设置保存在浏览器 localStorage（`paopao:notification-prefs`），`⌘N` 新建的第二个账号窗口各自独立。

## 实现方式

```text
消息到达 (WebSocket)
  → React 判断要不要提醒（窗口在前台且正看着这个会话？
      自己在别的设备发的？系统消息？总开关关闭？这个会话开了免打扰？）
       · “窗口在前台”由主进程的 BrowserWindow.isFocused()/isVisible() 决定，
         不依赖 macOS 上并不可靠的 document.hasFocus()
  → preload 桥 ipcRenderer.invoke("paopao:notification:show")
  → Electron 主进程 new Notification({ id, title, subtitle, body, sound })
       · 同一会话用同一个 id：新消息替换旧通知，不刷屏
       · 持有 Notification 对象引用：Electron 对象被回收时会把通知从通知中心删掉
       · 屏幕锁屏/长时间无输入时执行 caffeinate -u -t 1 点亮屏幕
  → macOS UNUserNotificationCenter → 通知中心 / 锁屏
```

相关代码：

普通浏览器 / 手机 / iPad（没有 Electron 主进程）：

```text
消息到达 (WebSocket)
  → React 判断要不要提醒（和桌面版同一套规则）
       · 「正在看这个会话」在单栏布局（手机 / iPad 竖屏 / 窄窗口）还要求聊天页真的展开：
         从聊天页返回会话列表后 activeId 仍在，但 mobileChat=false → 算「没在看」，照常提醒、累计未读
       · 未读计数 / 已读上报（conversation:read）用同一个判断，避免消息被悄悄标成已读
  → showWebNotification()：优先 new Notification()
       · iOS / iPadOS Safari（含主屏幕 PWA）和 Android Chrome 不支持 Notification 构造器
         （抛 TypeError / Illegal constructor）→ 退回 ServiceWorkerRegistration.showNotification()
       · Service Worker 还没激活时等 ready（5 秒超时）；options 被挑剔时用最小配置重试一次
  → 点通知：sw.js notificationclick → 聚焦窗口 + postMessage({type:"paopao:open-conversation"})
       → App.tsx 打开对应会话；没有窗口时 openWindow("/?c=<会话 id>")，页面启动后按 c 参数打开并清掉参数

服务端离线旁路（页面关闭 / 锁屏时）：

```text
broadcastMessage(message)
  → pushMessageNotifications()（fire-and-forget，失败只打日志，不影响消息投递）
       · system / call 不推（来电另有 notifyCallPush）
       · 排除发送者本人、AI 账号、拉黑了发送者的成员
       · 在线且至少一个连接未 away → 不推（页面内提醒负责，避免重复）
       · 免打扰且不是特别关心 → 不推
  → notifyMessagePush() → Web Push（kind:"message", tag:"paopao-<会话 id>"（与页面内通知同 tag，同一条消息不会双弹）, url:"/?c=<会话 id>", TTL 1 小时）
  → sw.js push → 系统通知（消息不常驻、同一会话替换；来电保持 requireInteraction）
```


- `electron/main.ts`：通知投递、点击通知后聚焦窗口并打开会话、Dock 角标、锁屏检测、点亮屏幕、读取 macOS 通知设置、关闭窗口后驻留后台、向渲染进程广播窗口焦点状态；来电通知独立分组（`paopao-call`）+ Dock 弹跳 + `autoplayPolicy`。
- `electron/preload.ts`：`window.paopaoDesktop` 桥（notify / clear / setBadge / state / test / openSystemSettings / onOpenConversation）。
- `app/src/notifications.ts`：通知开关持久化、消息摘要、是否该提醒（含免打扰）、桌面/浏览器两条投递路径；来电通知 `notifyIncomingCall`（`kind: "call"`、铃声正常时静音 / 铃声没响时系统提示音兜底、可撤销）；`NotifyPrefs.customSoundId` 与「自定义声音播放时通知静音 / 播放失败回退系统提示音」。
- `app/src/notifications.ts` / `app/public/sw.js`：浏览器通知的 `showWebNotification()`——`new Notification()` 不可用时退回 `ServiceWorkerRegistration.showNotification()`（iOS / iPadOS Safari、Android Chrome 只能走这条路）；`sw.js` 同时处理离线来电 / 消息推送、`notificationclick` 聚焦窗口并把会话 id `postMessage` 回页面。
- `app/src/messageSounds.ts` / `app/src/components/MessageSoundModal.tsx`：自定义提示音的声音库（IndexedDB `paopao-message-sounds`、校验 / 解码 / 试听 / 播放）与设置面板。完整说明见 [MESSAGE_SOUND_SPEC.md](MESSAGE_SOUND_SPEC.md)。
- `app/src/callAlerts.ts` / `app/src/hooks/useCallAlerts.ts`：来电铃声（Web Audio 合成 + 20 秒前瞻调度）、后台系统通知与标题闪烁、多标签页选主（Web Locks）与活跃探测（BroadcastChannel）。完整说明见 [CALL_ALERTS_SPEC.md](CALL_ALERTS_SPEC.md)。
- `app/src/App.tsx`：消息事件里触发通知、未读角标、点击通知打开会话、退出时清理；接入通话提醒；消息到达时播放自定义提示音并决定通知是否静音。
- `app/src/components/SettingsModal.tsx`：消息提醒设置区（含「提示音声音」入口行）、系统状态胶囊、测试按钮。
- `server/src/push.ts` / `server/src/realtime.ts`：离线提醒的 Web Push 发送（来电 / 未接来电 / 消息）与 `broadcastMessage` 里的 `pushMessageNotifications()` 过滤逻辑；VAPID 配置、订阅存储和 404/410 清理与来电共用。
- `app/src/push.ts`：离线提醒开关的浏览器侧封装（权限申请、VAPID 订阅上报、iOS「添加到主屏幕」判定与引导文案）。

后台保持连接的做法：

- macOS 上点关闭只会隐藏窗口，不退出进程（真正退出用 ⌘Q / 菜单「退出泡泡」）；
- 隐藏窗口后 `backgroundThrottling: false`，并关闭 Chromium 的后台计时器/渲染降频，保证 WebSocket 及时处理；
- 通知和角标由主进程执行，窗口隐藏不影响。

## 验证

```bash
# 1) 逻辑回归（不会真的弹通知）
node scripts/test-notifications.mjs

# 2) 设置面板回归（三个开关、持久化、关闭后不提醒）
node scripts/test-notification-settings.mjs

# 3) 真实投递（会真的弹 1 条测试通知 + 1 条消息通知）
node scripts/test-notification-delivery.mjs

# 4) 真实前后台切换（会启动 .app、切到 Finder 再切回）
node scripts/test-notification-background.mjs

# 5) 手机 / iPad 消息提醒回归（单栏未读 + 通知、iOS/Android SW 兜底、推送点击、?c= 冷启动）
node scripts/test-mobile-notifications.mjs     # 或 pnpm test:mobile-notifications

# 6) 服务端离线消息 Web Push 回归（假 transport，不访问外网）
node --test server/test/push.test.ts server/test/message-push.test.ts
```

`test-notifications.mjs` 覆盖：失焦提醒、正在看当前会话不提醒、看别的会话时提醒 + Dock 角标、读完清通知、点击通知打开会话、关闭窗口后仍能提醒。

免打扰的浏览器回归在 `scripts/test-dnd-square.mjs`（同时覆盖朋友圈好友/广场切换）：开启后不弹通知、
会话列表显示小红点而不显示数字、打开会话后小红点消失。

`test-notification-delivery.mjs` 通过 Electron 的 `Notification.getHistory()` 确认通知真的进入了 macOS 通知中心（锁屏提醒走的是同一条链路），同时用 `screencapture` 留一张截图（`shots/45-notification-banner.png`；系统横幅是否可见还取决于通知样式和专注模式，但通知中心记录不受影响）。

`test-notification-background.mjs` 不用 Playwright 的调试启动，而是以正常 GUI 方式启动 `泡泡.app`，再用 Finder 抢焦点，验证真实的 `isFocused()` 路径：前台看会话不提醒、切到 Finder 后提醒。它会恢复你测试前正在用的前台应用。

## 已知限制

- **桌面 Electron 版的消息没有远程推送**：应用完全退出、或 Mac 进入系统睡眠后网络断开，本地进程无法实时收到**消息**。唤醒后会刷新未读数和 Dock 角标；真正“关机也能收到”需要原生壳 + APNs（生产计划里已有）。**浏览器 / 手机 / iPad** 在开启「离线提醒」且有推送订阅时，页面关闭 / 锁屏后仍能收到**来电和新消息**的 Web Push 通知（浏览器进程需存活；iOS 需 PWA；多设备按用户维度判定，详见上方「离线提醒」）。
- 当前是 ad-hoc 签名。重新打包/替换 `泡泡.app` 会改变签名，macOS 偶尔会把它当成“新应用”重新询问通知权限；到「系统设置 → 通知 → 泡泡」允许一次即可。正式分发需要 Developer ID 签名和公证。
- 锁屏横幅是否显示由系统设置、专注模式（勿扰）和通知样式决定；泡泡负责把通知送进通知中心，不能绕过系统的勿扰。
- 群成员昵称依赖会话成员数据；极少数刚建群、成员信息未同步时会显示「群成员」。
- 浏览器版（`pnpm dev` 打开的 8787）只能使用 Web Notification API，无法点亮锁屏；锁屏能力只在 macOS 桌面版里。
