import assert from "node:assert/strict";
import test from "node:test";
import { AnonymousChatService } from "../src/anonymousChat.ts";

type Payload = { type: string; [key: string]: unknown };

function harness() {
  const inbox = new Map<string, Payload[]>();
  const service = new AnonymousChatService((userId, payload) => {
    const list = inbox.get(userId) ?? [];
    list.push(payload);
    inbox.set(userId, list);
  });
  const events = (userId: string) => inbox.get(userId) ?? [];
  const last = (userId: string) => events(userId).at(-1);
  return { service, events, last };
}

test("匿名匹配：两人排队后互连，只交换随机昵称，消息不暴露 userId", () => {
  const { service, last } = harness();
  service.find("u1");
  assert.equal(last("u1")?.type, "anon:waiting");

  service.find("u2");
  for (const id of ["u1", "u2"]) {
    assert.equal(last(id)?.type, "anon:matched");
    assert.equal(last(id)?.roomId, last("u1")?.roomId);
    assert.ok(last(id)?.peerAlias);
    assert.ok(!JSON.stringify(last(id)).includes("userId"));
  }

  service.sendMessage("u1", "  你好呀  ");
  const delivered = last("u2");
  assert.equal(delivered?.type, "anon:message");
  assert.equal(delivered?.text, "你好呀");
  assert.equal(delivered?.alias, last("u1")?.selfAlias);
  assert.ok(!JSON.stringify(delivered).includes("u1"));
  assert.equal(service.snapshot().rooms.length, 1);
});

test("换一个：对方收到离开提示，发起人重新排队，旧房间销毁", () => {
  const { service, last } = harness();
  service.find("u1");
  service.find("u2");
  const oldRoom = last("u1")?.roomId;

  service.next("u1");
  assert.equal(last("u2")?.type, "anon:partner-left");
  assert.equal(last("u2")?.roomId, oldRoom);
  assert.equal(last("u1")?.type, "anon:waiting");
  assert.equal(service.snapshot().rooms.length, 0);
  assert.deepEqual(service.snapshot().waiting, ["u1"]);
});

test("结束：对方收到离开提示，自己回到初始态", () => {
  const { service, last } = harness();
  service.find("u1");
  service.find("u2");
  service.stop("u1");
  assert.equal(last("u2")?.type, "anon:partner-left");
  assert.equal(last("u1")?.type, "anon:stopped");
  assert.equal(service.snapshot().rooms.length, 0);
  assert.deepEqual(service.snapshot().waiting, []);
});

test("限流与敏感词：每分钟 10 条，超限/违规只回错误不转发", () => {
  const { service, events, last } = harness();
  service.find("u1");
  service.find("u2");
  const before = events("u2").length;

  for (let i = 0; i < 10; i += 1) service.sendMessage("u1", `第 ${i} 句`);
  assert.equal(events("u2").length - before, 10);

  service.sendMessage("u1", "第 11 句");
  assert.equal(last("u1")?.type, "anon:error");
  assert.equal(events("u2").length - before, 10);

  const { service: svc2, last: last2 } = harness();
  svc2.find("u3");
  svc2.find("u4");
  svc2.sendMessage("u3", "加微信聊");
  assert.equal(last2("u3")?.type, "anon:error");
  assert.equal(last2("u4")?.type, "anon:matched");
});
