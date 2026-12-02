# 把泡泡搬到 paopao0515.com

> 状态：**实名认证已通过**（2026-11-10 下午，控制台显示「正常」）→ 注册局 `clientHold` 已解除、NS 已委派。
> **但阿里云 DNS 里一条解析记录都没有**，所以 `paopao0515.com` 目前仍然打不开。下一步：迁到 Cloudflare。

## 当前状态

| 项目 | 状态 |
|---|---|
| 域名 `paopao0515.com` | ✅ 已注册，到期 2027-11-10 |
| 注册商 | 阿里云（HiChina） |
| 域名状态 | ✅ 注册局 `ok`（2026-11-10 16:56 实测），`clientHold` / `serverHold` 均已解除 |
| 解析记录 | ❌ **空的** —— apex 返回 `NOERROR` + 0 答案，`www` 返回 `NXDOMAIN`，浏览器打不开 |
| NS | `dns29.hichina.com` / `dns30.hichina.com`（阿里云默认，待换成 Cloudflare） |
| 本地服务 | ✅ `http://127.0.0.1:8787` |
| 临时隧道 | ✅ 仍在跑，同学可以继续用 |

> **已解决**：`serverHold` 是**注册局级别**的冻结，那个状态下改不了 NS、改不了解析、也转移不了域名，阿里云后台那个「修改 DNS 服务器」点了也不会生效。2026-11-10 实名认证通过后已自动解除。
>
> **现在的卡点换人了**：域名解冻了，但阿里云默认 DNS 里一条记录都没有（apex 空回答）。这**不影响**下面第 2、3 步 —— NS 一旦改到 Cloudflare 并配上记录，立刻就能用。

---

## 第 1 步：实名认证（只有你能做，约 5 分钟）

1. 打开 [阿里云域名控制台](https://dc.console.aliyun.com/next/index#/domain/list/all-domain)
2. 找到 `paopao0515.com` → 右侧操作列点 **实名认证**
3. 上传**身份证正面 + 反面**，做一次人脸识别
4. 提交后等审核，一般 **几分钟到 2 小时** 通过

通过后回去看一眼，域名状态会从「暂停解析」变成「正常」。可以用这条命令自查：

```bash
whois paopao0515.com | grep -i status
```

看到只剩 `clientTransferProhibited` 之类、**没有 `clientHold` / `serverHold`** 就说明解冻了。

---

## 第 2 步：把域名加进 Cloudflare

1. 没有账号先注册：[dash.cloudflare.com/sign-up](https://dash.cloudflare.com/sign-up)，**邮箱一定要点验证链接**
2. 登录后点 **Add a site** → 输入 `paopao0515.com` → 选 **Free** 计划
3. 它会扫描现有 DNS 记录，扫不到东西，直接 **Continue**
4. 最后它会给你**两个 NS 地址**，长这样：
   ```
   xxxx.ns.cloudflare.com
   yyyy.ns.cloudflare.com
   ```
   **把这两个抄下来**，下一步要用

---

## 第 3 步：去阿里云改 NS

1. [域名控制台](https://dc.console.aliyun.com/next/index#/domain/list/all-domain) → 点 `paopao0515.com` → **DNS 修改 / 修改 DNS 服务器**
2. 把默认的两个 `dns29/30.hichina.com` 删掉，填 Cloudflare 给的那两个
3. 保存

改完回 Cloudflare 点 **Check nameservers**，等它变绿（通常 5–30 分钟，最长 24 小时）。状态变成 **Active** 才能继续。

自查：

```bash
dig +short NS paopao0515.com
```

出现 `.ns.cloudflare.com` 就是生效了。

---

## 第 4 步：建隧道并绑定域名（我来跑）

域名 Active 之后，在项目目录执行：

```bash
bash scripts/setup-domain.sh
```

脚本会依次做：检查本地服务 → 浏览器授权登录 Cloudflare → 创建隧道 `paopao` → 绑定 `paopao0515.com` 和 `www.paopao0515.com` → 写配置 → 启动。

成功之后地址就固定成：

```
https://paopao0515.com
```

**这个地址不会再变。** 重启 Mac、断网重连、换 Wi-Fi 都还是它。

> 中间会弹一次浏览器让你授权，那一步必须你本人点（我没法替你登录你的 Cloudflare 账号）。其余步骤脚本全包。

---

## 之后的日常操作

```bash
# 已经改成 supervisor 守护，一条命令起全套（API + 隧道）
nohup bash scripts/paopao-supervisor.sh >> logs/supervisor.log 2>&1 &

bash scripts/paopao-status.sh         # 看状态
bash scripts/deploy.sh                # 发布新版本（构建 + 重启 API）
```

注意端口变了：**公网生产在 8787**（`.data/paopao.db`），
`pnpm dev` / `pnpm lan` 改到 **8788**（`.data/dev.db`），不会再顶掉公网那份。
细节和故障排查见 [OPERATIONS.md](OPERATIONS.md)。

想开机自启（可选，需要 sudo）：

```bash
sudo ./.tools/cloudflared --config ~/.cloudflared/config.yml service install
```

---

## 常见问题

**Q：改 NS 会影响什么？**
A：阿里云的解析就废了（本来也没配记录），域名的一切解析交给 Cloudflare。域名本身还在阿里云，续费还是去阿里云。

**Q：需要备案吗？**
A：不需要。你没有大陆服务器，服务跑在你自己 Mac 上，走 Cloudflare 隧道出去，不涉及 ICP 备案。

**Q：续费多少钱、什么时候？**
A：2027-11-10 到期。阿里云 `.com` 续费约 ¥75–90/年。**记得去开自动续费**，忘了会被释放然后被人抢注。

**Q：Cloudflare 这一堆要钱吗？**
A：不要。DNS 免费、SSL 免费、隧道免费（每账号 1000 条），免费计划就够。

**Q：`.com` 换成 Cloudflare 的 NS，国内访问会不会变慢？**
A：会绕去 Cloudflare 海外节点，比国内 CDN 慢一些，但做聊天演示完全够用。
