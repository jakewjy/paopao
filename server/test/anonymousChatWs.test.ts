import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { WebSocket } from "ws";
import { createApp } from "../src/http.ts";

type Frame = Record<string, any>;

function waitFor(
  ws: WebSocket,
  predicate: (frame: Frame) => boolean,
  timeoutMs = 5000,
): Promise<Frame> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error("等待 WS 事件超时"));
    }, timeoutMs);
    const onMessage = (raw: Buffer) => {
      let frame: Frame;
      try {
        frame = JSON.parse(raw.toString());
      } catch {
        return;
      }
      if (predicate(frame)) {
        cleanup();
        resolve(frame);
      }
    };
    const cleanup = () => {
      clearTimeout(timer);
      ws.off("message", onMessage);
    };
    ws.on("message", onMessage);
  });
}

test("匿名聊天走真实 WebSocket：两人匹配后只转发昵称和文本", async () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), "paopao-anon-ws-"));
  const app = createApp({
    dbPath: path.join(tmp, "test.db"),
    staticDir: path.join(tmp, "static"),
  });
  await new Promise<void>((resolve) => app.server.listen(0, "127.0.0.1", resolve));
  const port = (app.server.address() as AddressInfo).port;
  const base = `http://127.0.0.1:${port}`;

  const sockets: WebSocket[] = [];
  try {
    const tokens: string[] = [];
    for (const [index, name] of ["匿名甲", "匿名乙"].entries()) {
      const response = await fetch(`${base}/api/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          phone: `1380013${String(index).padStart(4, "0")}`,
          name,
          password: "test-pass-123",
        }),
      });
      assert.equal(response.status, 200);
      const data = (await response.json()) as { token: string };
      tokens.push(data.token);
    }

    for (const token of tokens) {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?token=${encodeURIComponent(token)}`);
      sockets.push(ws);
      await waitFor(ws, (frame) => frame.type === "ready");
    }

    const waiting = waitFor(sockets[0]!, (frame) => frame.type === "anon:waiting");
    sockets[0]!.send(JSON.stringify({ type: "anon:find" }));
    assert.equal((await waiting).type, "anon:waiting");

    const matchedA = waitFor(sockets[0]!, (frame) => frame.type === "anon:matched");
    const matchedB = waitFor(sockets[1]!, (frame) => frame.type === "anon:matched");
    sockets[1]!.send(JSON.stringify({ type: "anon:find" }));
    const [frameA, frameB] = await Promise.all([matchedA, matchedB]);
    assert.equal(frameA.roomId, frameB.roomId);
    assert.equal(frameA.peerAlias, frameB.selfAlias);
    assert.equal(frameB.peerAlias, frameA.selfAlias);

    const incoming = waitFor(sockets[1]!, (frame) => frame.type === "anon:message");
    sockets[0]!.send(JSON.stringify({ type: "anon:send", text: "嗨，陌生人" }));
    const message = await incoming;
    assert.equal(message.text, "嗨，陌生人");
    assert.equal(message.alias, frameA.selfAlias);
    assert.ok(!JSON.stringify(message).includes(tokens[0]!));
    assert.ok(!JSON.stringify(message).includes("userId"));

    const left = waitFor(sockets[1]!, (frame) => frame.type === "anon:partner-left");
    sockets[0]!.send(JSON.stringify({ type: "anon:stop" }));
    assert.equal((await left).type, "anon:partner-left");
  } finally {
    for (const ws of sockets) ws.close();
    await new Promise<void>((resolve) => app.server.close(() => resolve()));
    app.realtime.close();
    app.db.close();
    rmSync(tmp, { recursive: true, force: true });
  }
});
