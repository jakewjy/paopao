# 通话中继（TURN）配置

## 为什么要 TURN

WebRTC 默认尝试 P2P 直连。但手机热点、运营商 CGNAT、部分公司网络是**对称 NAT**：
同一台机器访问不同 STUN 服务器，会被映射成不同的公网端口，双方打洞基本不可能成功。
表现就是通话一直停在「正在接通」，最后超时。

TURN 是一台中继服务器：双方都主动连它，由它转发音视频，任何网络都能通。代价是
多一跳延迟、走服务器流量。

> 实测本项目所在网络：同一个 UDP socket 访问 `stun.miwifi.com` / `stun.l.google.com` /
> `stun.cloudflare.com`，映射出的公网端口分别是 `3473` / `17314` / `56134` —— 典型的
> 对称 NAT；同一网络下 `stun.qq.com` 还会超时。

> ## 当前线上状态（2026-11-11）
>
> `paopao0515.com` **还没有配置 TURN**：`/api/rtc-config` 返回 `relay:false, source:"stun"`。
> 表现：同一 Wi-Fi 内可以正常通话，手机流量 / 对称 NAT / 跨网络会一直「正在接通」，30 秒后失败。
> 在 Cloudflare 后台创建 TURN Key 后，把 `keyId` / `apiToken` 填进根目录 `rtc.config.json`（不用重启服务），
> 再运行 `node scripts/check-rtc.mjs` 自检（会真实收集 relay 候选，通过即代表跨网络可用）。

## 方案一：Cloudflare TURN（推荐，已有 Cloudflare 账号）

1. 打开 [Cloudflare Dashboard → Realtime → TURN](https://dash.cloudflare.com/?to=/:account/calls)
2. 创建一个 **TURN Key**，记下 **Key ID** 和它的 **API Token**（Token 只在创建时显示一次）
3. 在项目根目录新建 `rtc.config.json`（已在 `.gitignore` 里）：

   ```json
   {
     "cloudflareTurn": {
       "keyId": "你的 Key ID",
       "apiToken": "你的 API Token"
     }
   }
   ```

4. 不用重启服务端：配置文件按 mtime 读取，下一次 `/api/rtc-config` 就会生成短期凭证。
   客户端每 10 分钟刷新一次；已经打开的通话页面刷新一次即可。

服务端调用的是 Cloudflare 官方接口
`POST https://rtc.live.cloudflare.com/v1/turn/keys/{keyId}/credentials/generate-ice-servers`，
返回的 `iceServers` 直接下发给浏览器，API Token 不会出现在前端。

## 方案二：任意静态 TURN（自建 coturn / Metered 等）

```json
{
  "turn": {
    "urls": [
      "turn:turn.example.com:3478?transport=udp",
      "turn:turn.example.com:3478?transport=tcp",
      "turns:turn.example.com:5349?transport=tcp"
    ],
    "username": "用户名",
    "credential": "密码"
  }
}
```

也可以完全用环境变量（优先级高于配置文件）：

```bash
CLOUDFLARE_TURN_KEY_ID=... CLOUDFLARE_TURN_API_TOKEN=... node server/src/index.ts
# 或
TURN_URLS="turn:turn.example.com:3478?transport=udp,turns:turn.example.com:5349?transport=tcp" \
TURN_USERNAME=... TURN_CREDENTIAL=... node server/src/index.ts
```

另外支持 `RTC_CONFIG_FILE=/path/to/rtc.config.json` 指定配置文件位置。

## 验证

```bash
# 登录后拿 token，再请求（需要登录态）
curl -s http://127.0.0.1:8787/api/rtc-config -H "Authorization: Bearer <token>" | python3 -m json.tool
```

返回里应该出现：

```json
{
  "iceServers": [
    { "urls": ["stun:stun.cloudflare.com:3478", "..."] },
    { "urls": ["turn:turn.cloudflare.com:3478?transport=udp", "..."], "username": "...", "credential": "..." }
  ],
  "relay": true,
  "source": "cloudflare"
}
```

`relay: true` 说明中继已生效；通话时「正在接通」超过 8 秒会提示「正在通过中继连接…」。

## 注意

- Cloudflare API Token 只放在服务端（`rtc.config.json` 或环境变量），不要提交、不要下发到浏览器。
- TURN 会消耗服务器流量；Cloudflare 免费额度/计费以控制台为准。
- 没有 TURN 时，同 Wi-Fi / 同一 NAT 内仍然可以直连，只是跨网络（尤其对称 NAT）连不上。
- 本项目仍然建议正式上线换成腾讯云 TRTC（国内）或自建 coturn/SFU。
