/**
 * 节日福利服务端测试（FESTIVAL_SPEC.md）。
 *
 * 覆盖：节日日历计算（春节第 N 天 / 单日节日 / 平时没有）、每天只能领一次、
 * 任务进度按「今天发的消息数」算、任务奖励同样幂等、没节日时领不了、
 * 以及「每个节日送出的泡泡币总额不超过 66」这条产品红线。
 *
 * 用 .data/festival-*.db 临时库 + 8827 端口（占用时回退随机端口），
 * 节日用 PAOPAO_FESTIVAL 环境变量强制开关。
 */
import assert from "node:assert/strict";
import { mkdirSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import path from "node:path";
import test from "node:test";
import { createApp } from "../src/http.ts";
import { FESTIVALS, activeFestival, beijingDayKey } from "../../shared/festivals.ts";

const TEST_PASSWORD = "festival-test-123";
const PORT = Number(process.env.FESTIVAL_TEST_PORT ?? 8827);
const workspaceRoot = path.resolve(import.meta.dirname, "../..");
const tmpDir = path.join(workspaceRoot, ".data");
mkdirSync(tmpDir, { recursive: true });
const TEST_DB = path.join(tmpDir, `festival-${process.pid}-${Date.now()}.db`);

let app: ReturnType<typeof createApp>;
let base = "";
let userSeq = 0;

async function login(phone: string): Promise<{ token: string; user: any }> {
  const response = await fetch(`${base}/api/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      phone,
      name: `节日测试 ${phone.slice(-4)}`,
      password: TEST_PASSWORD,
    }),
  });
  assert.equal(response.status, 200);
  return response.json() as Promise<{ token: string; user: any }>;
}

async function loginFresh(): Promise<{ token: string; user: any }> {
  userSeq += 1;
  const phone = `137${String(20_000_000 + userSeq).padStart(8, "0")}`;
  return login(phone);
}

async function api(
  token: string,
  method: string,
  pathname: string,
  body?: unknown,
): Promise<{ status: number; body: any }> {
  const response = await fetch(`${base}${pathname}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const raw = await response.text();
  let parsed: any = null;
  if (raw) {
    try {
      parsed = JSON.parse(raw);
    } catch {
      parsed = raw;
    }
  }
  return { status: response.status, body: parsed };
}

function withFestival<T>(id: string | null, run: () => Promise<T>): Promise<T> {
  if (id) process.env.PAOPAO_FESTIVAL = id;
  else delete process.env.PAOPAO_FESTIVAL;
  return run();
}

test.before(async () => {
  app = createApp({ dbPath: TEST_DB });
  try {
    await new Promise<void>((resolve) => app.server.listen(PORT, "127.0.0.1", () => resolve()));
  } catch {
    await new Promise<void>((resolve) => app.server.listen(0, "127.0.0.1", () => resolve()));
  }
  const address = app.server.address() as AddressInfo;
  base = `http://127.0.0.1:${address.port}`;
});

test.after(async () => {
  delete process.env.PAOPAO_FESTIVAL;
  app.realtime.close();
  await new Promise<void>((resolve) => app.server.close(() => resolve()));
  app.db.close();
  for (const suffix of ["", "-wal", "-shm"]) {
    rmSync(TEST_DB + suffix, { force: true });
  }
});

test("节日日历：春节第几天、单日节日、平时没有", () => {
  // 2027-02-07 是春节第 2 天（2027 除夕 2/5，初一 2/6）。
  const spring = activeFestival(Date.parse("2027-02-07T04:00:00Z"));
  assert.ok(spring);
  assert.equal(spring!.id, "spring");
  assert.equal(spring!.dayIndex, 1);
  assert.equal(spring!.totalDays, 7);

  // 万圣节只有一天。
  const halloween = activeFestival(Date.parse("2026-10-31T04:00:00Z"));
  assert.ok(halloween);
  assert.equal(halloween!.id, "halloween");
  assert.equal(halloween!.totalDays, 1);
  assert.equal(halloween!.dayIndex, 0);

  // 普通日子没有节日。
  assert.equal(activeFestival(Date.parse("2026-11-13T04:00:00Z")), null);

  // 北京时间 0 点边界：UTC 15:59 仍是前一天，16:00 才算新一天。
  assert.equal(beijingDayKey(Date.parse("2026-10-30T15:59:00Z")), "2026-10-30");
  assert.equal(beijingDayKey(Date.parse("2026-10-30T16:00:00Z")), "2026-10-31");
});

test("所有节日送出的泡泡币总额（福利 + 任务）不超过 66", () => {
  for (const festival of FESTIVALS) {
    const maxDays = Math.max(...festival.occurrences.map((item) => item.days));
    const total = festival.reward * maxDays + festival.task.bonus;
    assert.ok(
      total <= 66,
      `${festival.name} 最多发 ${total} 币，超过 66 的红线`,
    );
  }
});

test("节日福利：每天领一次，任务按今天发的消息数算，重复领 409", async () => {
  const { token, user } = await loginFresh();
  await withFestival("spring", async () => {
    const first = await api(token, "GET", "/api/coins/summary");
    assert.equal(first.status, 200);
    assert.equal(first.body.festival.id, "spring");
    assert.equal(first.body.festival.totalDays, 7);
    assert.equal(first.body.festival.reward, 8);
    assert.equal(first.body.festival.claimed, false);
    assert.equal(first.body.festival.task.progress, 0);

    // 领福利：到账 8，第二次 409。
    const claim = await api(token, "POST", "/api/coins/festival-claim", {});
    assert.equal(claim.status, 200);
    assert.equal(claim.body.amount, 8);
    assert.equal(claim.body.summary.festival.claimed, true);
    const again = await api(token, "POST", "/api/coins/festival-claim", {});
    assert.equal(again.status, 409);

    // 任务还没完成时领不了。
    const early = await api(token, "POST", "/api/coins/festival-claim", { task: true });
    assert.equal(early.status, 400);

    // 发 5 条消息（文件传输助手会话）把春节任务做完。
    const boot = await api(token, "GET", "/api/bootstrap");
    const assistant = boot.body.conversations.find(
      (item: any) => item.kind === "assistant",
    );
    assert.ok(assistant, "应该有文件传输助手会话");
    for (let index = 1; index <= 5; index += 1) {
      const sent = await api(
        token,
        "POST",
        `/api/conversations/${assistant.id}/messages`,
        { content: `春节快乐 ${index}`, clientMsgId: `fest-${user.id}-${index}` },
      );
      assert.equal(sent.status, 200);
    }

    const after = await api(token, "GET", "/api/coins/summary");
    assert.equal(after.body.festival.task.progress, 5);
    assert.equal(after.body.festival.task.claimed, false);

    const task = await api(token, "POST", "/api/coins/festival-claim", { task: true });
    assert.equal(task.status, 200);
    assert.equal(task.body.amount, 10);
    assert.equal(task.body.summary.festival.task.claimed, true);
    const taskAgain = await api(token, "POST", "/api/coins/festival-claim", {
      task: true,
    });
    assert.equal(taskAgain.status, 409);
  });
});

test("没有节日时领不了；单日节日只领一天", async () => {
  const { token } = await loginFresh();
  await withFestival(null, async () => {
    const summary = await api(token, "GET", "/api/coins/summary");
    assert.equal(summary.body.festival, null);
    const claim = await api(token, "POST", "/api/coins/festival-claim", {});
    assert.equal(claim.status, 400);
  });

  await withFestival("halloween", async () => {
    const summary = await api(token, "GET", "/api/coins/summary");
    assert.equal(summary.body.festival.id, "halloween");
    assert.equal(summary.body.festival.totalDays, 1);
    const claim = await api(token, "POST", "/api/coins/festival-claim", {});
    assert.equal(claim.status, 200);
    assert.equal(claim.body.amount, 15);
  });
});

test("管理员可以调节日参数，超过 66 会被挡，调完立即影响领取金额", async () => {
  // 造一个管理员账号（测试库里直接改 is_admin）。
  const adminLogin = await loginFresh();
  app.db
    .prepare("UPDATE users SET is_admin = 1 WHERE id = ?")
    .run(adminLogin.user.id);
  const normal = await loginFresh();

  // 普通用户不能看、不能改。
  const deniedGet = await api(normal.token, "GET", "/api/admin/festivals");
  assert.equal(deniedGet.status, 403);
  const deniedPut = await api(normal.token, "PUT", "/api/admin/festivals/spring", {
    reward: 5,
    days: 3,
    taskGoal: 2,
    taskBonus: 4,
  });
  assert.equal(deniedPut.status, 403);

  await withFestival("spring", async () => {
    const myLogin = await loginFresh();
    const list = await api(adminLogin.token, "GET", "/api/admin/festivals");
    assert.equal(list.status, 200);
    const spring = list.body.festivals.find((item: any) => item.id === "spring");
    assert.ok(spring);
    assert.equal(spring.effective.reward, 8);
    assert.equal(spring.effective.days, 7);

    // 超过 66：30 × 3 + 10 = 100 → 400。
    const over = await api(adminLogin.token, "PUT", "/api/admin/festivals/spring", {
      reward: 30,
      days: 3,
      taskGoal: 2,
      taskBonus: 10,
    });
    assert.equal(over.status, 400);
    assert.match(over.body.error, /66/);

    // 合法调参：每天 5 币 × 3 天，任务 2 条 +4。
    const saved = await api(adminLogin.token, "PUT", "/api/admin/festivals/spring", {
      reward: 5,
      days: 3,
      taskGoal: 2,
      taskBonus: 4,
    });
    assert.equal(saved.status, 200);
    const tuned = saved.body.festivals.find((item: any) => item.id === "spring");
    assert.equal(tuned.effective.reward, 5);
    assert.equal(tuned.effective.days, 3);
    assert.equal(tuned.total, 5 * 3 + 4);

    // 用户侧立即生效：卡片显示 5 币、3 天，领到的也是 5。
    const summary = await api(myLogin.token, "GET", "/api/coins/summary");
    assert.equal(summary.body.festival.reward, 5);
    assert.equal(summary.body.festival.totalDays, 3);
    assert.equal(summary.body.festival.task.goal, 2);
    assert.equal(summary.body.festival.task.bonus, 4);
    const claim = await api(myLogin.token, "POST", "/api/coins/festival-claim", {});
    assert.equal(claim.status, 200);
    assert.equal(claim.body.amount, 5);

    // 恢复默认：又回到 8 币 × 7 天。
    const reset = await api(adminLogin.token, "DELETE", "/api/admin/festivals/spring");
    assert.equal(reset.status, 200);
    const back = reset.body.festivals.find((item: any) => item.id === "spring");
    assert.equal(back.effective.reward, 8);
    assert.equal(back.effective.days, 7);
    assert.equal(back.tuning, null);
  });
});
