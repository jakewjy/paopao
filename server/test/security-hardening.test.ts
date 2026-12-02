/**
 * 公网安全加固回归（2026-11-11）：
 *
 * 1. 生产实例用随机 APP_SECRET 时，用源码里的旧默认密钥伪造的 token 必须 401；
 * 2. 生产环境缺 APP_SECRET 时进程直接拒绝启动（fail closed）；
 * 3. 基础安全响应头（防 iframe、HSTS、Permissions-Policy、nosniff）；
 * 4. 带 cf-connecting-ip 的公网请求按 IP 限流，本机回环请求不参与限流。
 *
 * 全部用临时 DB / 临时目录 / 随机端口，不碰 .data、不碰 8787。
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createApp } from "../src/http.ts";

const ROOT = path.resolve(import.meta.dirname, "../..");
const TEST_SECRET = `test-secret-${"a1B2".repeat(12)}`; // 48 字符，满足生产长度要求
const DEFAULT_SECRET = "dev-only-change-me";

function forgeToken(userId: string, secret: string): string {
  const encode = (value: string): string =>
    Buffer.from(value, "utf8").toString("base64url");
  const payload = encode(
    JSON.stringify({ sub: userId, exp: Date.now() + 60 * 60 * 1000, epoch: 0 }),
  );
  const signature = createHmac("sha256", secret)
    .update(payload)
    .digest("base64url");
  return `${payload}.${signature}`;
}

/** 起一个子进程里的真实 HTTP 服务（用生产密钥），返回 base 地址和关闭函数。 */
async function startChildServer(): Promise<{ base: string; close: () => void }> {
  const tmp = mkdtempSync(path.join(os.tmpdir(), "paopao-security-"));
  const dbPath = path.join(tmp, "security.db");
  const staticDir = path.join(tmp, "static");
  mkdirSync(staticDir, { recursive: true });
  const entry = path.join(tmp, "entry.mjs");
  writeFileSync(
    entry,
    [
      `import { createApp } from ${JSON.stringify(path.join(ROOT, "server/src/http.ts"))};`,
      `const app = createApp({ dbPath: process.env.DB_PATH, staticDir: process.env.STATIC_DIR });`,
      `app.server.listen(0, "127.0.0.1", () => {`,
      `  const address = app.server.address();`,
      `  console.log("PORT:" + address.port);`,
      `});`,
      `process.on("SIGTERM", () => process.exit(0));`,
    ].join("\n"),
  );

  const child = spawn(process.execPath, [entry], {
    cwd: ROOT,
    env: {
      ...process.env,
      APP_SECRET: TEST_SECRET,
      DB_PATH: dbPath,
      STATIC_DIR: staticDir,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });

  const port = await new Promise<number>((resolve, reject) => {
    let output = "";
    const timer = setTimeout(() => reject(new Error(`子进程没起来: ${output}`)), 15000);
    child.stdout.on("data", (chunk: Buffer) => {
      output += chunk.toString();
      const match = /PORT:(\d+)/.exec(output);
      if (match) {
        clearTimeout(timer);
        resolve(Number(match[1]));
      }
    });
    child.stderr.on("data", (chunk: Buffer) => {
      output += chunk.toString();
    });
    child.on("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`子进程提前退出 code=${code}: ${output}`));
    });
  });

  const close = (): void => {
    child.kill("SIGTERM");
    rmSync(tmp, { recursive: true, force: true });
  };
  return { base: `http://127.0.0.1:${port}`, close };
}

test("生产密钥生效后：旧默认密钥伪造的 token 被拒，新密钥签发的 token 可用", async () => {
  const { base, close } = await startChildServer();
  try {
    // 先注册一个账号，拿到 user.id；注册接口不参与本机 IP 限流。
    const registered = await fetch(`${base}/api/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        phone: "13812340001",
        name: "安全回归",
        password: "test-pass-123",
      }),
    });
    assert.equal(registered.status, 200);
    const body = (await registered.json()) as { user: { id: string } };
    assert.ok(body.user.id);

    // 攻击者只知道源码里的默认密钥 —— 必须 401。
    const forged = await fetch(`${base}/api/me`, {
      headers: {
        Authorization: `Bearer ${forgeToken(body.user.id, DEFAULT_SECRET)}`,
      },
    });
    assert.equal(forged.status, 401);
    const forgedBody = (await forged.json()) as { error: string };
    assert.match(forgedBody.error, /登录已失效/);

    // 真正持有 APP_SECRET 的人签发的 token 仍然正常（签名算法没被改坏）。
    const legit = await fetch(`${base}/api/me`, {
      headers: {
        Authorization: `Bearer ${forgeToken(body.user.id, TEST_SECRET)}`,
      },
    });
    assert.equal(legit.status, 200);
    const me = (await legit.json()) as { user: { id: string; name: string } };
    assert.equal(me.user.id, body.user.id);
    assert.equal(me.user.name, "安全回归");
  } finally {
    close();
  }
});

test("生产环境没有 APP_SECRET 时拒绝启动（fail closed）", () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), "paopao-security-nosecret-"));
  try {
    const result = spawnSync(process.execPath, ["server/src/index.ts"], {
      cwd: ROOT,
      env: {
        ...process.env,
        NODE_ENV: "production",
        PORT: "18999",
        DB_PATH: path.join(tmp, "no-secret.db"),
        STATIC_DIR: tmp,
        APP_SECRET: "",
      },
      encoding: "utf8",
      timeout: 15000,
    });
    assert.notEqual(result.status, 0);
    assert.match(`${result.stderr}${result.stdout}`, /APP_SECRET/);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("Caddy 反代信号（x-forwarded-for）：本机专属通道对公网关闭，限流按 XFF 尾段生效", async () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), "paopao-security-xff-"));
  const app = createApp({
    dbPath: path.join(tmp, "xff.db"),
    staticDir: path.join(tmp, "static"),
  });
  mkdirSync(path.join(tmp, "static"), { recursive: true });
  await new Promise<void>((resolve) => app.server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;

  try {
    // 注册一个普通用户。
    const registered = await fetch(`${base}/api/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        phone: "13812340077",
        name: "反代回归",
        password: "test-pass-123",
      }),
    });
    assert.equal(registered.status, 200);

    // 2026-11-30 回归：VPS 上 Caddy 把公网请求反代到 127.0.0.1，但总会注入
    // X-Forwarded-For。带这个头的请求必须被视为「公网」：
    // 1) 演示验证码重置密码 → 403（否则任何人都能用 123456 接管任意账号）；
    const remoteReset = await fetch(`${base}/api/auth/reset`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-forwarded-for": "203.0.113.9",
      },
      body: JSON.stringify({
        phone: "13812340077",
        code: "123456",
        password: "hacked-pass-1",
      }),
    });
    assert.equal(remoteReset.status, 403);

    // 2) 审核账号验证码登录 → 403（否则任何人在公网点一下就能成为管理员）。
    const remoteAdminLogin = await fetch(`${base}/api/auth/login`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-forwarded-for": "203.0.113.9",
      },
      body: JSON.stringify({ phone: "13800000004", code: "123456" }),
    });
    assert.equal(remoteAdminLogin.status, 403);

    // 3) 管理员账号即使在本机直连也不能走演示验证码重置（统一走重置脚本）。
    const localAdminReset = await fetch(`${base}/api/auth/reset`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        phone: "13800000004",
        code: "123456",
        password: "hacked-pass-1",
      }),
    });
    assert.equal(localAdminReset.status, 403);

    // 4) 客户端伪造 XFF 前段无效：Caddy 追加的尾段才是计费 IP。
    const spoofedXff = "6.6.6.6, 203.0.113.88";
    let limited = 0;
    let firstLimitedAt = -1;
    for (let index = 0; index < 130; index += 1) {
      const phone = `1381000${String(index).padStart(4, "0")}`;
      const response = await fetch(
        `${base}/api/auth/security/questions?phone=${phone}`,
        { headers: { "x-forwarded-for": spoofedXff } },
      );
      if (response.status === 429) {
        limited += 1;
        if (firstLimitedAt < 0) firstLimitedAt = index;
      } else {
        assert.equal(response.status, 200);
      }
    }
    assert.ok(limited > 0, "经反代的公网请求应该触发按 IP 限流");
    assert.ok(
      firstLimitedAt >= 120,
      `前 120 次应该放行，实际第一次 429 在 #${firstLimitedAt}`,
    );

    // 尾段相同的请求共用同一个 IP 桶（伪造前段换不了身份）。
    const sameTail = await fetch(
      `${base}/api/auth/security/questions?phone=13812340078`,
      { headers: { "x-forwarded-for": "9.9.9.9, 203.0.113.88" } },
    );
    assert.equal(sameTail.status, 429);

    // 尾段不同 = 不同 IP，不受影响。
    const otherTail = await fetch(
      `${base}/api/auth/security/questions?phone=13812340079`,
      { headers: { "x-forwarded-for": "198.51.100.7" } },
    );
    assert.equal(otherTail.status, 200);
  } finally {
    app.realtime.close();
    await new Promise<void>((resolve) => app.server.close(() => resolve()));
    app.db.close();
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("safeFetch：内网地址判定与公网解析校验（DNS 钉扎前置）", async () => {
  const { isPrivateAddress, resolvePublicAddresses } = await import(
    "../src/safeFetch.ts"
  );
  const privateV4 = [
    "127.0.0.1", "10.0.0.1", "172.16.0.1", "172.31.255.255",
    "192.168.1.1", "169.254.169.254", "100.64.0.1", "100.127.255.255",
    "198.18.0.1", "198.19.255.255", "0.0.0.0", "224.0.0.1", "255.255.255.255",
  ];
  for (const ip of privateV4) {
    assert.equal(isPrivateAddress(ip), true, `应为内网：${ip}`);
  }
  const publicV4 = [
    "8.8.8.8", "1.1.1.1", "172.32.0.1", "172.15.255.255",
    "100.63.255.255", "100.128.0.1", "198.17.0.1", "198.20.0.1", "223.255.255.255",
  ];
  for (const ip of publicV4) {
    assert.equal(isPrivateAddress(ip), false, `应为公网：${ip}`);
  }
  assert.equal(isPrivateAddress("::1"), true);
  assert.equal(isPrivateAddress("fe80::1"), true);
  assert.equal(isPrivateAddress("fc00::1"), true);
  assert.equal(isPrivateAddress("fd00::1"), true);
  assert.equal(isPrivateAddress("::ffff:127.0.0.1"), true);
  assert.equal(isPrivateAddress("::ffff:10.0.0.1"), true);
  assert.equal(isPrivateAddress("2001:db8::1"), true);
  assert.equal(isPrivateAddress("ff02::1"), true);
  assert.equal(isPrivateAddress("2606:4700:4700::1111"), false);
  assert.equal(isPrivateAddress("not-an-ip"), true, "非法输入应 fail closed");

  const pub = await resolvePublicAddresses("example.com");
  assert.ok(pub.length > 0, "公网域名应解析出地址");
  assert.ok(pub.every((ip) => !isPrivateAddress(ip)), "公网域名不应含内网地址");
  await assert.rejects(
    () => resolvePublicAddresses("localhost"),
    /内网/,
    "解析到内网的域名必须被拒",
  );
});

test("Web Push 订阅端点 SSRF 防护：内网/非法端口被拒，公网域名放行", async () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), "paopao-security-push-"));
  const app = createApp({
    dbPath: path.join(tmp, "push.db"),
    staticDir: path.join(tmp, "static"),
  });
  mkdirSync(path.join(tmp, "static"), { recursive: true });
  await new Promise<void>((resolve) => app.server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;

  try {
    const registered = await fetch(`${base}/api/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        phone: "13812340099",
        name: "推送防护",
        password: "test-pass-123",
      }),
    });
    assert.equal(registered.status, 200);
    const token = ((await registered.json()) as { token: string }).token;

    const subscribe = async (endpoint: string): Promise<number> => {
      const response = await fetch(`${base}/api/push/subscribe`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          endpoint,
          keys: { p256dh: "B".repeat(87), auth: "A".repeat(22) },
        }),
      });
      return response.status;
    };

    assert.equal(await subscribe("http://example.com/push"), 400, "必须 https");
    assert.equal(
      await subscribe("https://example.com:8443/push"),
      400,
      "只允许 443",
    );
    assert.equal(
      await subscribe("https://127.0.0.1/push"),
      400,
      "回环地址必须被拒",
    );
    assert.equal(
      await subscribe("https://localhost/push"),
      400,
      "解析到内网的域名必须被拒",
    );
    assert.equal(
      await subscribe("https://169.254.169.254/latest/meta-data/"),
      400,
      "云元数据地址必须被拒",
    );
    assert.equal(
      await subscribe("https://example.com/push"),
      200,
      "公网推送端点应放行",
    );
  } finally {
    app.realtime.close();
    await new Promise<void>((resolve) => app.server.close(() => resolve()));
    app.db.close();
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("基础安全响应头 + 公网 IP 限流 + 本机回环豁免", async () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), "paopao-security-headers-"));
  const app = createApp({
    dbPath: path.join(tmp, "headers.db"),
    staticDir: path.join(tmp, "static"),
  });
  mkdirSync(path.join(tmp, "static"), { recursive: true });
  await new Promise<void>((resolve) => app.server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;

  try {
    const health = await fetch(`${base}/api/health`);
    assert.equal(health.status, 200);
    assert.equal(health.headers.get("x-frame-options"), "DENY");
    assert.equal(health.headers.get("x-content-type-options"), "nosniff");
    assert.match(
      health.headers.get("content-security-policy") ?? "",
      /frame-ancestors 'none'/,
    );
    assert.match(health.headers.get("permissions-policy") ?? "", /microphone=\(self\)/);
    assert.match(
      health.headers.get("strict-transport-security") ?? "",
      /max-age=\d+/,
    );

    // 模拟公网（Cloudflare 会带 cf-connecting-ip）：同一 IP 超过 120 次/10 分钟被 429。
    const publicIp = "203.0.113.99";
    let limited = 0;
    let firstLimitedAt = -1;
    for (let index = 0; index < 130; index += 1) {
      const phone = `1380000${String(index).padStart(4, "0")}`;
      const response = await fetch(
        `${base}/api/auth/security/questions?phone=${phone}`,
        { headers: { "cf-connecting-ip": publicIp } },
      );
      if (response.status === 429) {
        limited += 1;
        if (firstLimitedAt < 0) firstLimitedAt = index;
      } else {
        assert.equal(response.status, 200);
      }
    }
    assert.ok(limited > 0, "同一公网 IP 的批量请求应该触发 429");
    assert.ok(
      firstLimitedAt >= 120,
      `前 120 次应该放行，实际第一次 429 在 #${firstLimitedAt}`,
    );

    // 换一个 IP 不受影响（限流按 IP 分开计数）。
    const otherIp = await fetch(
      `${base}/api/auth/security/questions?phone=13812340002`,
      { headers: { "cf-connecting-ip": "198.51.100.7" } },
    );
    assert.equal(otherIp.status, 200);

    // 本机回环（开发 / 测试 / 桌面版）不参与 IP 限流。
    for (let index = 0; index < 130; index += 1) {
      const phone = `1390000${String(index).padStart(4, "0")}`;
      const response = await fetch(
        `${base}/api/auth/security/questions?phone=${phone}`,
      );
      assert.equal(response.status, 200);
    }
  } finally {
    app.realtime.close();
    await new Promise<void>((resolve) => app.server.close(() => resolve()));
    app.db.close();
    rmSync(tmp, { recursive: true, force: true });
  }
});
