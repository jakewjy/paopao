# 自定义新消息提示音

状态：**已实现（2026-11-11）**。用户要求：「加入可以自己添加提示音功能。」——用在新消息提醒，声音从本机选音频文件。

代码位置：客户端 `app/src/messageSounds.ts`（音效库 IndexedDB、解码 / 试听 / 播放）、
`app/src/components/MessageSoundModal.tsx`（「提示音声音」面板）、`app/src/messageSound.css`（面板样式）、
`app/src/main.tsx`（引入样式）、`app/src/notifications.ts`（`NotifyPrefs.customSoundId`、通知静音判定）、
`app/src/App.tsx`（初始化 / 预加载 / 消息到达时播放）、`app/src/components/SettingsModal.tsx`（设置入口行）。
测试：`scripts/test-message-sounds.mjs`（`pnpm test:message-sounds`）。

## 1. 目标

- 新消息提示音可以换成自己本机上的声音：从手机 / 电脑选一段音频，加进「我的提示音」列表
- 音频只存在本机（IndexedDB），不上传服务器、不占账号空间，换设备不同步
- 选中自定义声音后，新消息到达时播放它；同一时刻系统通知保持安静，避免「自定义声音 + 系统提示音」双响
- 播放不了（自动播放被拦、文件被删、格式解不了）时退回系统提示音，不漏提醒
- 仍受「消息提醒」「提示音」开关和会话免打扰约束；「特别关心」照旧覆盖免打扰，只是改用自定义声音

## 2. 入口与设置面板

设置 → 消息提醒 →「提示音」开关下面新增一行 **提示音声音**：

| 当前选择 | 这一行显示 | 按钮 |
|---|---|---|
| 系统默认 | 「系统默认提示音；可以换成自己从本机选的音频」 | 更换 |
| 自定义声音 | 「自定义：xxx.mp3」（「提示音」关闭时后缀「（提示音已关闭）」） | 更换 |

点「更换」打开「提示音声音」面板（`MessageSoundModal`），标题「提示音声音」，
副标题「从本机选一段音频，新消息到达时用它提醒；只保存在这台设备，不上传服务器。」，分三部分：

1. **系统默认**：列表第一项（「使用系统 / 桌面版自带的提示音，不用自己的音频」），选中即回到原来的系统提示音；
2. **我的提示音**：标题带数量 `x / 6`，每项显示名称、「大小 · 时长（秒）」、试听 / 停止、删除（垃圾桶图标），
   当前选中的用选中圆点和「正在使用这个提示音」标示；
3. **从本机添加音频**：按钮触发隐藏的 file input
   （`accept="audio/*,.mp3,.wav,.m4a,.aac,.ogg,.oga,.opus,.flac,.webm"`，有些系统 `file.type` 为空时按扩展名兜底）。
   添加成功后自动选中新声音并提示「已添加提示音：xxx」；到达 6 个上限后按钮禁用。

面板底部有「完成」按钮和说明「换设备需要重新添加；提示音不影响对方」；列表下方常驻提示
「支持 mp3 / wav / m4a / ogg 等，单个不超过 2.0MB、时长不超过 30 秒，最多 6 个；播放一次最长 10 秒。音量取决于音频文件本身。」

交互补充：

- 试听只播放这一条（再点变「停止」，播放中不改变当前选择），播不出时提示「这次没能播放，点一下页面再试」；
- 点某一项即「选用」，立即生效并写回 localStorage；删除当前正在使用的声音会自动回落到系统默认，
  删除其它声音不影响当前选择，删除成功提示「已删除提示音：xxx」；
- 打开面板时如果发现当前选中的声音已不在列表（被删 / 本机数据被清），会自动回落系统默认；
  但浏览器不支持本地存储（无痕模式）时不自动清选择，避免误伤；
- 关闭面板不丢已保存的选择；校验失败时在面板里显示具体原因，不写入 IndexedDB。

## 3. 声音规格与限制

| 项 | 规则 | 说明 |
|---|---|---|
| 单文件大小 | ≤ 2MB | 提示音不需要长音频，小文件解码快、占空间少 |
| 时长 | ≤ 30 秒 | 添加时读取音频元数据校验 |
| 数量 | 最多 6 个 | 我的提示音列表上限 |
| 总大小 | ≤ 10MB | 本机存储配额保护 |
| 单次播放 | 最长 10 秒，超出部分淡出 | 新消息提示音不该响太久 |
| 存储位置 | IndexedDB，库名 `paopao-message-sounds` | 只在本机，不上传服务端 |
| 选择记录 | localStorage `paopao:notification-prefs.customSoundId`，`null` = 系统默认 | 刷新 / 重开浏览器保持 |
| 跨设备 | 不同步 | 每台设备各自添加、各自选择 |
| 支持格式 | `audio/*` + mp3 / wav / m4a / aac / ogg / oga / opus / flac / webm 扩展名兜底 | 能否真正播放取决于浏览器解码能力，flac、opus 等不一定所有浏览器都能解 |
| 名称 | 取文件名（去路径、合并空白、超过 48 字符截断） | 中文文件名原样保留 |

校验失败时给明确提示，不写入 IndexedDB：

- 非音频 / 空文件：「请选择音频文件（mp3 / wav / m4a / ogg 等）」「这个文件是空的，换一个音频吧」；
- 超大小：「提示音不能超过 2.0MB（当前 x.xMB）」；
- 超时长：「提示音最长 30 秒（当前 x 秒）」；
- 超数量：「最多保存 6 个提示音，先删掉一个再添加」；
- 超总量：「自定义提示音总大小超过 10MB，先删掉几个再添加」；
- 解不了：「浏览器无法解码这个音频，请换 mp3 / wav / m4a / ogg」；
- 存不下：「当前浏览器不支持保存自定义提示音（无痕模式或禁用了本地存储）」「本机存储空间不足，删掉几个提示音再试」。

## 4. 什么时候响、怎么和系统通知配合

触发条件沿用新消息提醒的判定（`shouldNotifyMessage`）：正在看这个会话、自己发的、系统消息、会话免打扰、
「消息提醒」总开关关闭时都不提醒，自定义声音自然也不播。

| 场景 | 行为 |
|---|---|
| 系统默认 | 和原来一样：新消息到达弹通知，由系统通知播放提示音 |
| 选中自定义声音 + 「提示音」开启 | 新消息到达 → 页面里用 Web Audio 播放一次自定义声音 → 同时通知设为静音（`silent: true`），避免双声 |
| 自定义声音播放失败 | 自动播放被拦 / 音频上下文不可用 / 声音已被删 / 格式解不了 → 本次不静音通知，用系统提示音兜底 |
| 「提示音」关掉 | 不播自定义声音，系统通知也保持静音（尊重「不响提示音」的设置） |
| 会话免打扰 | 不提醒、不播；「特别关心」覆盖免打扰照常提醒，播放的仍是自定义声音 |
| 「特别关心」会话 | 原来桌面版专属的 Glass 提示音让位给自定义声音，通知副标题仍带「⭐ 特别关心」 |
| 页面在后台（标签页未聚焦但页面还活着） | 自定义声音仍会在页面里播放；系统通知同步弹出 |
| 提醒中心 / 新功能公告 | 不播自定义声音，仍用原来的系统提醒音，只影响「新消息通知」 |

实现要点：

- 进 App 时初始化音效库（`initMessageSounds`，在第一次 `pointerdown` / `keydown` / `touchstart` 时解锁 AudioContext）；
- 选择变化时 `preloadMessageSound(customSoundId)` 提前把音频解码进内存缓存，消息到达时同步起播，不现场解码；
- 消息到达且判定为「该提醒」后，`App.tsx` 先调 `playMessageSound(customSoundId, prefs.sound)`：
  返回 true 才把通知组装成静音——通知的 `silent = !prefs.sound || customSoundPlaying`；
- 只有 AudioContext 处于 `running` 才算「真的响了」；`suspended`（自动播放被拦）时返回 false，
  本次走系统提示音兜底，并顺手 `resume()` 供下一次使用；
- 单次播放最长 10 秒：超过时在最后约 0.35 秒线性淡出并停止；同一条消息只播一次，
  连续多条消息时新的一条会打断上一条（单声源，不叠加多轨）；
- 缓存没有命中（刚选中还没来得及预解码、IndexedDB 读取失败）时本次返回 false 并后台补预载，
  该条消息用系统提示音兜底；
- 页面在后台（切标签页 / 窗口失焦 / 桌面版窗口收起）也能播：AudioContext 在用户手势里解锁后继续运行，
  桌面版还有主进程 `autoplayPolicy` 放行。

## 5. 持久化

- **IndexedDB**：库名 `paopao-message-sounds`（DB version 1），单个 object store `sounds`（keyPath `id`），
  记录 `{ id, name, mime, size, duration, createdAt, blob }`；列表按 `createdAt` 倒序（新添加的在前）；
  首次打开面板 / 初始化提醒时惰性打开库；删除声音时同步删库记录并清缓存。
- **localStorage**：`paopao:notification-prefs` 增加 `customSoundId`（string | null，缺省 / null = 系统默认），
  和 `enabled` / `sound` / `callAlerts` 等存在同一个对象里；选中 / 取消选择都立即写回。
- 刷新 / 重开浏览器后恢复：声音文件在 IndexedDB，选择在 localStorage；打开面板时发现选择的声音已不在列表，
  自动回落到系统默认（无痕模式 / 本地存储不可用时不自动清选择，避免误伤）。
- 无痕模式 / 浏览器禁止本地存储时 IndexedDB 不可用：面板提示「当前浏览器不支持保存自定义提示音（无痕模式或禁用了本地存储）」，
  仍可用系统默认提示音，不影响消息提醒本身。

## 6. 实现文件

| 文件 | 作用 |
|---|---|
| `app/src/messageSounds.ts` | 声音库与播放引擎：IndexedDB 读写（`paopao-message-sounds` / `sounds`）、文件校验（2MB / 30 秒 / 6 个 / 10MB）、解码与缓存、预载、单次播放（≤10 秒淡出）、试听 |
| `app/src/components/MessageSoundModal.tsx` | 「提示音声音」面板：系统默认 / 我的提示音列表 / 从本机添加，试听 / 停止、选用、删除、错误提示 |
| `app/src/messageSound.css` | 面板与入口行样式（跟随主题 token，桌面 / 手机适配） |
| `app/src/main.tsx` | 引入 `messageSound.css` |
| `app/src/notifications.ts` | `NotifyPrefs` 增加 `customSoundId`；自定义声音播放时把通知标成静音，播放失败回退系统提示音 |
| `app/src/App.tsx` | 初始化 / 预加载自定义声音；消息到达且满足提醒条件时播放一次 |
| `app/src/components/SettingsModal.tsx` | 「消息提醒」区的「提示音声音」入口行与当前选择展示 |
| `scripts/test-message-sounds.mjs` | Playwright 回归：面板、校验、添加 / 试听 / 选用 / 删除、播放与通知静音、刷新持久化 |

调用关系：

```text
设置「提示音声音」面板
  → 选文件 / 校验（≤2MB、≤30s、≤6 个、总 ≤10MB）→ 写入 IndexedDB（paopao-message-sounds）
  → 选用 → localStorage paopao:notification-prefs.customSoundId
新消息到达 → shouldNotifyMessage 判定为「该提醒」
  → App.tsx 调 playMessageSound(customSoundId, prefs.sound)（同步播放缓存好的 AudioBuffer，≤10s 淡出）
  → 通知组装 silent = !prefs.sound || customSoundPlaying（播放成功→静音；失败→系统提示音兜底）
```

## 7. 测试

新增 Playwright 回归 `scripts/test-message-sounds.mjs`：

```bash
# Playwright 回归（自带独立服务：默认端口 18907 + 全新 SQLite 库 + dist 快照；需要 Playwright + Chromium）
PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" pnpm test:message-sounds

# 等价写法
PLAYWRIGHT_BROWSERS_PATH="$PWD/.playwright-browsers" node scripts/test-message-sounds.mjs
```

覆盖以下场景（以 `scripts/test-message-sounds.mjs` 实际断言为准）：

1. 入口与面板：设置 → 消息提醒 →「提示音」下面出现「提示音声音」行，默认显示系统默认；点「更换」打开面板，
   空态提示可见、系统默认项选中；
2. 添加：上传本机 WAV → 列表出现一行（名字 / 大小 / 时长）、自动选中、localStorage `customSoundId` 写入；
   关面板后设置行显示「自定义：…」；
3. 试听：点「试听」后 `AudioBufferSourceNode.start()` 被调用；点「停止」后不再新增播放；
4. 刷新持久化：设置行仍显示自定义、面板里行仍在（IndexedDB）、`customSoundId` 不变；
5. 后台播放与通知静音：窗口失焦收到新消息 → 自定义提示音真的开始播放（Web Audio 探针），
   系统通知桩新增一条且 `options.silent === true`；
6. 「提示音」关闭：不新增自定义播放，通知 `silent === true`；
7. 切回「系统默认」：不新增自定义播放，通知 `silent === false`（系统提示音兜底）；
8. 删除当前提示音：列表为空、设置行回「系统默认」、`customSoundId === null`；
9. 非法 / 超大文件校验：`.txt` 与 >2MB 的 `.wav` 显示错误且列表数量不变（不写入）；
10. 数量 / 时长 / 总量上限：连续 6 个短音频后可添加按钮禁用、第 7 个被拒；31.5 秒音频被时长上限拒绝；
    5 个约 2MB 大音频后第 6 个触发 10MB 总量上限；解码失败（伪 `.mp3`）提示格式不支持且不落库；
11. 手机 390×844：设置和面板不横向溢出（`scrollWidth <= innerWidth + 2`），关键按钮可点；
12. 全程 0 pageerror / 0 console error（过滤 favicon 404、Web Push 无痕模式提示等已知噪音）。

脚本运行产出截图：`shots/message-sounds-01-settings.png`、`message-sounds-02-panel.png`、
`message-sounds-03-preview-playing.png`、`message-sounds-04-background-notification.png`、
`message-sounds-05-upload-error.png`、`message-sounds-06-mobile-panel.png`、
`message-sounds-07-duration-limit.png`、`message-sounds-08-count-limit.png`、`message-sounds-09-total-size-limit.png`。

<!-- TEST-EVIDENCE:START -->
**正式 Playwright 回归（`scripts/test-message-sounds.mjs`，`pnpm test:message-sounds`）**：**60 / 60 通过**，
三次独立实跑：Lead **40.3s**、test-author **35.0s / 37.9s**（exit 0，连跑稳定）；浏览器 0 pageerror / 0 console error。
脚本自带独立服务（默认 18907 + 全新 SQLite 库）、dist 快照与源码新鲜度检查，不影响 8787 上正在运行的服务。

覆盖（60 条 check）：入口行 / 面板空态、上传合法 WAV 自动选中、试听（真实 `AudioBufferSourceNode.start()`）与停止、
刷新后 IndexedDB + localStorage 保持、后台（窗口失焦）收到新消息时自定义声音真实播放且通知 `silent === true`、
「提示音」关闭后不播且通知静音、切回系统默认通知 `silent === false`、删除当前声音回落系统默认、
`.txt` / >2MB / **31.5 秒时长上限 / 7 个数量上限 / 10MB 总量上限 / 解码失败** 校验、手机 390×844 无横向溢出。

**独立验证（verifier，不改实现）**：独立探针 **23 / 23**（真实上传 WAV + 真实发消息 + 通知 silent 断言）、
边界探针 **10 / 10**、**Electron 桌面版端到端 13 / 13**（真实主进程：面板里上传并选中 WAV → 窗口 blur / hide →
后台消息时渲染进程 `AudioBufferSource` 真的 start、AudioContext `running`，主进程 dry-run 日志
`kind:"message"` / `silent:true` / `windowFocused:false`）；上一轮通话提醒回归 **67 / 67**（本次 `notifications.ts`
改动未破坏已有功能）；server 全量 **315 / 315**（验证时 311 / 311，并行会话新增用例后最终复跑 315 / 315）；构建 + app / server / electron 三套 tsc 全绿。

截图：`shots/message-sounds-01-settings.png`、`-02-panel.png`、`-03-preview-playing.png`、
`-04-background-notification.png`、`-05-upload-error.png`、`-06-mobile-panel.png`、`-07-duration-limit.png`、
`-08-count-limit.png`、`-09-total-size-limit.png`；独立验证另附 `shots/message-sounds-verify-electron-panel.png`、
`-electron-background.png`。

> 说明：无头 Playwright 听不到真实声音、也看不到系统通知中心；自定义音频以包裹 `AudioBufferSourceNode.start()`
> 的探针验证「真的开始播放」，通知以桩验证 `silent` 参数；真实系统 UI 由 Electron dry-run 与桌面版验证覆盖。
> 独立验证还发现「浏览器有 indexedDB 但 open 失败」时可能误清用户选择，已加 `messageSoundsStorageUsable()`
> （open 失败不计为「用户删除」），符合 §2 的边界语义；`>10s` 音频的 10 秒淡出截断目前只有代码级核对。
<!-- TEST-EVIDENCE:END -->

## 8. 已知限制

- **预载没完成时先不响自定义声音**：刚添加 / 刚选中后马上来消息，如果音频还没预解码完（缓存未命中），
  这一次会用系统提示音兜底，下一条消息恢复自定义声音；进 App 和切换选择时会主动预解码，正常使用中不会遇到。
- **浏览器自动播放策略**：页面加载后用户还没点过任何东西时，浏览器可能不允许音频上下文启动，自定义声音可能播不出；
  此时系统通知走「不静音」路径，用系统提示音兜底，点一下页面后恢复。
- **IndexedDB 不可用**：无痕模式 / 浏览器禁止本地存储 / 存储配额已满时无法保存自定义声音，面板会提示，
  只能用系统默认提示音；已保存的声音在清浏览器数据后丢失。
- **iOS / 手机浏览器切后台可能挂起音频**：页面在后台时自定义声音可能不播（系统通知仍在），
  与 Web Audio 的后台策略有关，桌面版和前台页面最可靠。
- **格式取决于浏览器**：mp3 / wav / m4a / ogg 常见可用，flac、opus 等不一定所有浏览器都能解码；
  解码失败会提示格式不支持并回退系统默认。
- **音量差异由文件本身决定**：每段音频响度不同，和系统提示音混在一起听感可能不一致，需要用户自己挑合适的文件。
- **版权由用户自负**：用户从本机添加的音频内容由用户自己负责，泡泡不上传、不审核、不提供任何音效版权授权。
- **只影响「新消息通知」**：提醒中心的纪念日 / 新功能公告 / 特别关心未读汇总仍用原来的系统提醒音，不播自定义声音。
- 自定义声音只存在当前浏览器 / 当前设备：换浏览器、换设备、清缓存都需要重新添加；选择记录跟随当前窗口的
  localStorage（与消息提醒其它设置一致，独立账号窗口各自保存）。

---

## 9. 特效音效（2026-11-30 动效语言 2.0 配套）

用户诉求：「特效可以有音效，适合的。」——互动特效配上**合成音效**，全部在浏览器里用
Web Audio 振荡器 + 噪声实时合成（`app/src/effectSounds.ts`），**没有音频文件、零版权风险**。

| 触发 | 音效 | 听感 |
|---|---|---|
| 拍一拍（我拍对方，发送成功） | `poke` | 软泡泡「啵」+ 两颗星火高音（≈0.2s） |
| 被拍提醒（只有被拍者、页面可见时） | `poke-incoming` | C6-E6 两声小铃，柔和 |
| 表情贴纸发送 | `sticker` | 小气泡上浮的「啵」（90ms 节流，连发不吵） |
| 心情选择 | `mood` | E5→A5 轻轻两声（200ms 节流） |
| 送礼物（预览/真送都响） | `gift-1..4` | 按档位递进：咻+叮 → 琶音 → 琶音+纸屑 → 五音号角+低频膨胀 |
| 烟花（发送关键词） | `firework-launch` + `firework-burst`×4 | 「咻」+ 四声「砰」，和礼花弹升空节奏对齐 |
| 生日会演出开始 | `birthday` | C-E-G-C 柔和号角 + 轻长音垫底（≈1.4s） |

规则：

- **开关**：受「设置 → 消息提醒 → 提示音」开关控制（`loadNotifyPrefs().sound`），关掉提示音则所有特效音效静音；
  与自定义提示音**共用同一个 AudioContext**（`messageSounds.ts` 的 `getSharedAudioContext()`，
  避免 iOS 并发 AudioContext 上限）。
- **音量克制**：单音符峰值 ≤0.25、时长 ≤1.5s，是「叮 / 啵 / 咻」的提示感，不是铃声；
  高频触发（连发表情 / 连续心情）带每类 90–250ms 节流。
- **只在用户手势链路触发**：所有特效音效都由点按 / 发送动作引出，自动播放策略不会拦；
  上下文还没解锁时静默跳过（返回 false，不报错）。
- **被拍提醒只在页面可见时响**：后台时交给系统通知声音，避免两个声音叠在一起（与自定义提示音的
  「通知静音」口径一致）。
- **减少动态效果不关声音**（音效不是运动）；低性能档也不关（合成成本可忽略）。
- 所有失败路径静默返回 false，保证回归脚本「0 console.error」不变。

## 10. 相关文件

- 实现：`app/src/messageSounds.ts`、`app/src/components/MessageSoundModal.tsx`、`app/src/messageSound.css`、
  `app/src/main.tsx`、`app/src/notifications.ts`、`app/src/App.tsx`、`app/src/components/SettingsModal.tsx`
- 测试：`scripts/test-message-sounds.mjs`
- 文档：[APP_README.md](APP_README.md)（功能清单 / 测试 / 关键设计）、[NOTIFICATIONS.md](NOTIFICATIONS.md)（通知链路与设置）、
  [BUGFIXES.md](BUGFIXES.md)（本次需求与改动记录）、[CHAT_MUTE_SPEC.md](CHAT_MUTE_SPEC.md)（免打扰）、
  [REMINDERS.md](REMINDERS.md)（特别关心与提醒中心）

### 声音区分度（2026-11-30 第二轮）

每种特效的音色刻意做得不一样，闭眼也能分辨：
- 拍一拍 = 低音往上弹的「boing」；被拍 = 「叮—咚」双音铃；
- 贴纸 = 高音往下坠的「bloop」（和 boing 反着来）；
- 心情 = 带高八度泛音的「小铃铛」；
- 爱心 = 竖琴式四音上行；彩纸 = 纸炮「噗啦」+ 纸屑沙沙；
- 炸弹 = 下落哨音 + 落地「咚」+ 余震（动画感）；屎 = 「噗叽」+ 滑稽小「啾」；
- 炸屎 = 更大噗叽 + 闷响 + 苍蝇三连高频短音。
