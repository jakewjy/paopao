# 语音转文字 · 实现契约

状态：本轮迭代的实施规范。服务端、桌面端、客户端按本文档实现，避免两端接口不一致。

## 目标

把语音消息变成可读文字，并支持“说话代替打字”：

1. **语音消息转文字**：任意一条语音消息可以直接看到文字（类似微信的「转文字」），
   转写结果存在服务端，会话双方都能看到，刷新/换设备也不丢。
2. **语音输入**：说话 → 转成文字 → 进输入框，用户改完再发，不产生语音消息。
3. **可插拔识别引擎**：macOS 用系统 Speech.framework 离线识别（免密钥）；
   其它平台或想用云服务时，配置一个 OpenAI 兼容的 `/audio/transcriptions` 接口即可。
4. **自动识别语言**：中英混用的聊天里，用错语言会直接听成乱码（中文识别器把英文听成汉字，反之亦然）。
   默认对一个语言列表各识别一遍，再按置信度选最优；用户也可以在设置里手动指定识别语言。

## 规则

- 只有 `type = voice` 的消息可以转文字。
- 音频输入统一为 **16kHz 单声道 16-bit PCM WAV**，由浏览器解码原始录音（webm/opus、m4a、aac…）后重采样得到。
  服务端不依赖 ffmpeg：Chrome 录 WebM、Safari 录 MP4/AAC，Node 侧没有通用解码器，交给浏览器最稳。
- 单段音频上限 **12 MB / 120 秒**（语音消息本身仍限制 60 秒）。
- 同一 `mediaId` 只保留一份转写结果；重复请求默认返回缓存（`force=1` 可强制重转）。
  但如果显式指定了另一种识别语言（缓存里是 `zh-CN`、这次请求 `en-US`），会重新识别并覆盖缓存，
  用于修正“英文语音当初被中文识别器识别成乱码”的历史消息；`lang=auto` 时接受缓存。
- 自动语言检测：`lang=auto`（默认）时本机引擎依次用 `ASR_LANGS` 里的语言识别，
  按“置信度 + 文字特征”挑最优（中文识别器给出的纯英文文本、英文识别器给出的汉字文本会被扣分）。
  **提前结束**：第一种语言（默认中文）置信度 ≥ `ASR_EARLY_CONFIDENCE`（默认 0.85）就直接采用，
  不再尝试其它语言——中文语音约 0.4 秒返回；英文语音会多跑一轮（用中文识别器听英文置信度通常只有
  0.2–0.4），总耗时约 1.5–2 秒。云端引擎在 `auto` 时不传语言，交给服务商自己判断。
- 识别结果为空（没有人声）→ HTTP 422 + `code=asr_no_speech`，不写库，客户端提示“没有听清”。
- 频率限制：单用户 60 秒内最多 20 次，全局最多 2 个并发识别；超出返回 429。
- 自己发出的语音默认**自动转一次**（`ASR_AUTO=0` 可关），对方打开聊天就能直接读；
  对方转写过的语音，自己这边通过 WebSocket 实时看到结果。
- 转写不参与已读回执、不改变消息 seq，也不影响消息发送逻辑。

## 引擎与配置

`ASR_ENGINE`：

| 值 | 说明 |
|---|---|
| `auto`（默认） | 配了 `ASR_API_KEY`+`ASR_API_URL` 走云端，否则 macOS 走本机 Speech.framework，再不行则关闭 |
| `native` / `macos` | 强制本机 macOS 识别（离线） |
| `cloud` / `openai` | 强制云端（OpenAI 兼容接口） |
| `none` / `off` | 关闭，接口返回 501，前端隐藏入口 |

| 环境变量 | 默认 | 说明 |
|---|---|---|
| `ASR_LANG` | `zh-CN` | 默认识别语言（请求没带 `lang` 时使用） |
| `ASR_LANGS` | `zh-CN,en-US` | 自动检测时尝试的语言，逗号分隔，最多 3 个；第一个是兜底 |
| `ASR_PUNCTUATION` | `1` | 让识别结果带标点（`0` 关闭） |
| `ASR_EARLY_CONFIDENCE` | `0.85` | 自动检测时，第一种语言达到该置信度就不再尝试其它语言 |
| `ASR_AUTO` | `1` | 自己发的语音是否自动转写 |
| `ASR_TIMEOUT_MS` | `30000` | 单次识别超时 |
| `ASR_API_URL` | 空 | 云端转写地址，如 `https://api.openai.com/v1/audio/transcriptions` |
| `ASR_API_KEY` | 空 | 云端密钥（只放服务端环境变量） |
| `ASR_MODEL` | `whisper-1` | 云端模型名 |
| `ASR_ALLOW_NETWORK` | `0` | 本机识别是否允许回退到苹果联网识别 |
| `ASR_NATIVE_BIN` | 空 | 指定原生识别二进制路径（一般不用） |

macOS 离线识别组件：

- 源码 `server/asr/macos/speech_transcribe.m`（Objective-C + Speech.framework）。
- 构建：`pnpm asr:build`（等价 `node scripts/build-asr-native.mjs`），产物 `build/asr/speech-transcribe`；
  `--check` 会用 `say` 合成中文语音做端到端自检。
- 开发时如果没构建，服务端第一次转写会用 `clang` 按需编译一份到 `<数据目录>/asr/`（仅 macOS）。
- 桌面版打包（`scripts/build-desktop.mjs`）会把二进制和源码一起放进 `Resources/app/build/asr/`、`Resources/app/server/asr/macos/`，
  `Info.plist` 写入 `NSSpeechRecognitionUsageDescription`。
- 首次使用若系统未授权，错误码 `asr_unauthorized`，提示去「系统设置 → 隐私与安全性 → 语音识别」。

## 接口

### `POST /api/media/:id/transcribe`

转写并持久化一条语音消息。鉴权：必须是该媒体所属会话的成员。

- Body：WAV 二进制（`Content-Type: audio/wav`）。
- Query：`lang`（可选：`auto` 自动判断 / `zh-CN` / `en-US`…；默认走自动）、`force=1`（可选，忽略缓存）。
- 成功 `200`：

  ```json
  {"transcript":{"mediaId":"media_xxx","text":"Can we meet at seven tonight?","lang":"en-US","engine":"macos-native","durationMs":1234,"updatedAt":1794286256568},
   "confidence":0.844,
   "alternatives":[{"lang":"zh-CN","text":"看闺蜜的seven tonight","confidence":0.445,"durationMs":900},
                   {"lang":"en-US","text":"Can we meet at seven tonight?","confidence":0.844,"durationMs":412}]}
  ```

  命中缓存时附带 `"cached": true`；`confidence`/`alternatives` 只在真正识别时返回，便于排查语种判断。
- 失败：`400` 音频不合法 · `403` 不在会话里 · `404` 媒体不存在 · `413` 音频过大 ·
  `422` 没有语音（`code=asr_no_speech`）· `429` 太频繁 · `501` 环境不支持（`code=asr_unavailable`）·
  `504` 识别超时。

### `GET /api/media/:id/transcript`

读取已有转写（可能为 `null`）。用于单独刷新，不触发识别。

```json
{"transcript":{"mediaId":"media_xxx","text":"…","lang":"zh-CN","engine":"macos-native","durationMs":1234,"updatedAt":1794286256568}}
```

### `POST /api/asr/transcribe`

语音输入：只转写，**不落库**。

- Body / Query 同上（无 `force`）。
- 成功 `200`：`{"text":"你好呀，我在路上","lang":"zh-CN","engine":"macos-native","durationMs":900}`

## 实时事件

转写成功后广播给会话内所有人（含发起方）：

```json
{"type":"message:transcript","conversationId":"c_xxx","transcript":{ … }}
```

客户端按 `transcript.mediaId` 找到对应语音消息并展示；历史消息通过
`GET /api/conversations/:id/messages` 里的 `message.transcript` 携带。

## 数据

```sql
CREATE TABLE IF NOT EXISTS media_transcripts (
  media_id TEXT PRIMARY KEY,
  text TEXT NOT NULL,
  lang TEXT NOT NULL DEFAULT 'zh-CN',
  engine TEXT NOT NULL,
  duration_ms INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (media_id) REFERENCES media(id) ON DELETE CASCADE
);
```

- 转写以 `media_id` 为主键，天然幂等；注销账号/删媒体时随 `media` 级联删除。
- 消息表结构不变，客户端读仍走 `content` 里的 `mediaId`。

## 能力开关

`GET /api/bootstrap` 增加：

```json
{"features":{"asr":{"enabled":true,"engine":"native","engineName":"macos-native","lang":"zh-CN","autoLang":true,"languages":["zh-CN","en-US"],"auto":true}}}
```

`enabled=false` 时客户端隐藏「转文字」按钮、禁用「语音输入」，`reason` 用于提示文案。
`languages` 用于设置面板里的语言选择（自动 / 中文 / English），选择结果存在浏览器 `localStorage`，
作为每次转写请求的 `lang` 参数；默认 `auto`。

## 客户端交互

- 语音气泡：「转文字」→「正在转文字…」→ 文字卡片（显示识别引擎与识别出的语言）+「重新识别」。
  换语言后可点「重新识别」强制重跑并覆盖缓存。
- 设置 → 语音转文字：显示引擎类型（本机离线 / 云端）、是否自动转写、识别语言选择。
- 语音输入使用同一语言设置。

## 上架前必须补

- 云端识别要走境内合规服务（腾讯云/阿里云），密钥放服务端 KMS，不要下发到客户端。
- 转写文本属于内容审核范围：接入敏感词/审核服务后再展示（《产品与开发计划》语音审核一节）。
- 生产环境改为服务端直接从对象存储解音频（ffmpeg 转 16k wav），不依赖客户端转码；
  客户端方案只解决 MVP 跨浏览器/跨容器的问题。
- 计费、审计日志、用户可关闭转写、以及“不转写敏感会话”的隐私开关。
