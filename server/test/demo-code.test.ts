/**
 * P0 回归：固定验证码 123456 在生产必须关闭。
 *
 * 之前只限制管理员账号，任何知道手机号的人都能登录无密码账号。
 * 这里用临时 DB / 随机端口分别验证「生产关闭」与「开发显式开启」两种行为。
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createUser } from "../src/db.ts";
import { createApp } from "../src/http.ts";

async function withServer(
  demoCodeEnabled: boolean,
  run: (base: string) => Promise<void>,
): Promise<void> {
  const tmp = mkdtempSync(path.join(os.tmpdir(), "paopao-demo-code-"));
  const app = createApp({
    dbPath: path.join(tmp, "test.db"),
    demoCodeEnabled,
  });
  createUser(app.db, "13800000001", "无密码用户");
  await new Promise<void>((resolve) => app.server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
  try {
    await run(base);
  } finally {
    app.realtime.close();
    await new Promise<void>((resolve) => app.server.close(() => resolve()));
    app.db.close();
    rmSync(tmp, { recursive: true, force: true });
  }
}

test("固定验证码关闭时，无密码账号不能用 123456 登录", async () => {
  await withServer(false, async (base) => {
    const login = await fetch(`${base}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ phone: "13800000001", code: "123456" }),
    });
    assert.equal(login.status, 403);
    const body = (await login.json()) as any;
    assert.match(body.error, /演示验证码已关闭/);

    const reset = await fetch(`${base}/api/auth/reset`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        phone: "13800000001",
        code: "123456",
        password: "new-pass-123",
      }),
    });
    assert.equal(reset.status, 403);
  });
});

test("固定验证码显式开启时，开发环境仍可用 123456 登录", async () => {
  await withServer(true, async (base) => {
    const login = await fetch(`${base}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ phone: "13800000001", code: "123456" }),
    });
    assert.equal(login.status, 200);
    const body = (await login.json()) as any;
    assert.ok(body.token);
  });
});
