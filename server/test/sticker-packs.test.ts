import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createApp } from "../src/http.ts";
import { STICKER_LIMITS } from "../../shared/stickers.ts";

let app: ReturnType<typeof createApp>;
let base = "";
let tmp = "";

const TEST_PASSWORD = "test-pass-123";
const TEST_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2nWQAAAAASUVORK5CYII=",
  "base64",
);

async function login(phone: string): Promise<{ token: string; user: any }> {
  const response = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone, code: "123456" }),
  });
  if (response.status === 404) {
    const registered = await fetch(`${base}/api/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        phone,
        name: `测试 ${phone.slice(-4)}`,
        password: TEST_PASSWORD,
      }),
    });
    assert.equal(registered.status, 200);
    return registered.json() as Promise<{ token: string; user: any }>;
  }
  assert.equal(response.status, 200);
  return response.json() as Promise<{ token: string; user: any }>;
}

async function get(token: string, pathname: string): Promise<any> {
  const response = await fetch(`${base}${pathname}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  return response.json();
}

async function post(
  token: string,
  pathname: string,
  body: unknown,
): Promise<Response> {
  return fetch(`${base}${pathname}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
}

async function patch(
  token: string,
  pathname: string,
  body: unknown,
): Promise<Response> {
  return fetch(`${base}${pathname}`, {
    method: "PATCH",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
}

async function uploadSticker(
  token: string,
  options: { packId?: string; name?: string },
): Promise<Response> {
  const query = new URLSearchParams();
  if (options.name) query.set("name", options.name);
  if (options.packId) query.set("packId", options.packId);
  return fetch(`${base}/api/stickers?${query.toString()}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "image/png",
    },
    body: TEST_PNG,
  });
}

test.before(async () => {
  tmp = mkdtempSync(path.join(os.tmpdir(), "paopao-sticker-packs-"));
  app = createApp({ dbPath: path.join(tmp, "test.db") });
  await new Promise<void>((resolve) =>
    app.server.listen(0, "127.0.0.1", resolve),
  );
  const address = app.server.address() as AddressInfo;
  base = `http://127.0.0.1:${address.port}`;
});

test.after(async () => {
  app.realtime.close();
  await new Promise<void>((resolve) => app.server.close(() => resolve()));
  app.db.close();
  rmSync(tmp, { recursive: true, force: true });
});

test("custom sticker packs support cover, rename, order and deletion", async () => {
  const a = await login("13910000001");

  const empty = await get(a.token, "/api/sticker-packs");
  assert.deepEqual(empty.packs, []);

  const created = await post(a.token, "/api/sticker-packs", {
    name: "  我的猫  ",
  });
  assert.equal(created.status, 200);
  const pack = ((await created.json()) as any).pack;
  assert.match(pack.id, /^spk_/);
  assert.equal(pack.name, "我的猫");
  assert.equal(pack.coverStickerId, null);
  assert.equal(pack.sortOrder, 0);

  const second = await post(a.token, "/api/sticker-packs", {
    name: "旅行",
  });
  assert.equal(second.status, 200);
  const secondPack = ((await second.json()) as any).pack;
  assert.equal(secondPack.sortOrder, 1);

  const reordered = await fetch(`${base}/api/sticker-packs/order`, {
    method: "PUT",
    headers: {
      Authorization: `Bearer ${a.token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ ids: [secondPack.id, pack.id] }),
  });
  assert.equal(reordered.status, 200);
  const reorderedPacks = ((await reordered.json()) as any).packs;
  assert.deepEqual(
    reorderedPacks.map((item: any) => item.name),
    ["旅行", "我的猫"],
  );

  const first = await uploadSticker(a.token, {
    packId: pack.id,
    name: "橘猫",
  });
  assert.equal(first.status, 200);
  const firstSticker = ((await first.json()) as any).sticker;
  assert.equal(firstSticker.packId, pack.id);

  const secondStickerResponse = await uploadSticker(a.token, {
    packId: pack.id,
    name: "黑猫",
  });
  assert.equal(secondStickerResponse.status, 200);
  const secondSticker = ((await secondStickerResponse.json()) as any).sticker;

  const listed = await get(a.token, "/api/stickers");
  assert.equal(listed.stickers.length, 2);
  assert.equal(
    listed.stickers.filter((sticker: any) => sticker.packId === pack.id).length,
    2,
  );

  const cover = await patch(a.token, `/api/sticker-packs/${pack.id}`, {
    coverStickerId: firstSticker.id,
  });
  assert.equal(cover.status, 200);
  assert.equal(
    ((await cover.json()) as any).pack.coverStickerId,
    firstSticker.id,
  );

  const renamed = await patch(a.token, `/api/sticker-packs/${pack.id}`, {
    name: "猫猫们",
  });
  assert.equal(renamed.status, 200);
  assert.equal(((await renamed.json()) as any).pack.name, "猫猫们");

  // 删除封面后，表情包自动回退到剩余的第一张，不会显示空白封面。
  const deletedCover = await fetch(
    `${base}/api/stickers/${firstSticker.id}`,
    {
      method: "DELETE",
      headers: { Authorization: `Bearer ${a.token}` },
    },
  );
  assert.equal(deletedCover.status, 200);
  const afterCoverDelete = await get(a.token, "/api/sticker-packs");
  assert.equal(
    afterCoverDelete.packs.find((item: any) => item.id === pack.id)
      .coverStickerId,
    secondSticker.id,
  );

  const removed = await fetch(`${base}/api/sticker-packs/${pack.id}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${a.token}` },
  });
  assert.equal(removed.status, 200);
  const removedBody = (await removed.json()) as any;
  assert.equal(removedBody.ok, true);
  assert.deepEqual(removedBody.removedStickerIds, [secondSticker.id]);
  assert.equal((await get(a.token, "/api/stickers")).stickers.length, 0);
  assert.equal((await get(a.token, "/api/sticker-packs")).packs.length, 1);

  const file = await fetch(`${base}${secondSticker.url}`, {
    headers: { Authorization: `Bearer ${a.token}` },
  });
  assert.equal(file.status, 404);
});

test("pack ownership is enforced and singles can move in and out", async () => {
  const a = await login("13910000011");
  const b = await login("13910000012");

  const packResponse = await post(a.token, "/api/sticker-packs", {
    name: "林一的收藏",
  });
  const pack = ((await packResponse.json()) as any).pack;

  const upload = await uploadSticker(a.token, {
    name: "单人表情",
    packId: pack.id,
  });
  assert.equal(upload.status, 200);
  const sticker = ((await upload.json()) as any).sticker;

  const strangerPacks = await get(b.token, "/api/sticker-packs");
  assert.deepEqual(strangerPacks.packs, []);

  const strangerUpload = await uploadSticker(b.token, {
    name: "偷传",
    packId: pack.id,
  });
  assert.equal(strangerUpload.status, 404);

  const strangerRename = await patch(
    b.token,
    `/api/sticker-packs/${pack.id}`,
    { name: "改名" },
  );
  assert.equal(strangerRename.status, 404);

  const strangerDeletePack = await fetch(
    `${base}/api/sticker-packs/${pack.id}`,
    {
      method: "DELETE",
      headers: { Authorization: `Bearer ${b.token}` },
    },
  );
  assert.equal(strangerDeletePack.status, 404);

  const strangerMove = await patch(b.token, `/api/stickers/${sticker.id}`, {
    packId: null,
  });
  assert.equal(strangerMove.status, 403);

  const moveOut = await patch(a.token, `/api/stickers/${sticker.id}`, {
    packId: null,
  });
  assert.equal(moveOut.status, 200);
  assert.equal(((await moveOut.json()) as any).sticker.packId, null);

  const moveIn = await patch(a.token, `/api/stickers/${sticker.id}`, {
    packId: pack.id,
  });
  assert.equal(moveIn.status, 200);
  assert.equal(((await moveIn.json()) as any).sticker.packId, pack.id);

  const invalidMove = await patch(a.token, `/api/stickers/${sticker.id}`, {
    packId: "spk_missing",
  });
  assert.equal(invalidMove.status, 404);
});

test("sticker settings are per-account and validated", async () => {
  const a = await login("13910000021");
  const b = await login("13910000022");

  const defaults = await get(a.token, "/api/sticker-settings");
  assert.deepEqual(defaults.settings, {
    showRecent: true,
    autoCloseAfterSend: true,
    packsFirst: true,
  });

  const changed = await patch(a.token, "/api/sticker-settings", {
    showRecent: false,
    autoCloseAfterSend: false,
    packsFirst: false,
  });
  assert.equal(changed.status, 200);
  assert.deepEqual(((await changed.json()) as any).settings, {
    showRecent: false,
    autoCloseAfterSend: false,
    packsFirst: false,
  });
  assert.deepEqual((await get(a.token, "/api/sticker-settings")).settings, {
    showRecent: false,
    autoCloseAfterSend: false,
    packsFirst: false,
  });

  const untouched = await get(b.token, "/api/sticker-settings");
  assert.equal(untouched.settings.showRecent, true);

  const invalid = await patch(a.token, "/api/sticker-settings", {
    showRecent: "no",
  });
  assert.equal(invalid.status, 400);

  const empty = await patch(a.token, "/api/sticker-settings", {});
  assert.equal(empty.status, 400);
});

test("pack name, cover and per-account limits are validated", async () => {
  const a = await login("13910000031");

  const emptyName = await post(a.token, "/api/sticker-packs", { name: "  " });
  assert.equal(emptyName.status, 400);

  const longName = await post(a.token, "/api/sticker-packs", {
    name: "很".repeat(30),
  });
  assert.equal(longName.status, 200);
  assert.equal(
    ((await longName.json()) as any).pack.name,
    "很".repeat(20),
  );

  const first = await post(a.token, "/api/sticker-packs", { name: "第一套" });
  const firstPack = ((await first.json()) as any).pack;
  const second = await post(a.token, "/api/sticker-packs", { name: "第二套" });
  const secondPack = ((await second.json()) as any).pack;
  const upload = await uploadSticker(a.token, {
    packId: firstPack.id,
    name: "封面",
  });
  const sticker = ((await upload.json()) as any).sticker;

  // 封面必须属于这个表情包。
  const wrongCover = await patch(
    a.token,
    `/api/sticker-packs/${secondPack.id}`,
    { coverStickerId: sticker.id },
  );
  assert.equal(wrongCover.status, 400);

  const invalidOrder = await fetch(`${base}/api/sticker-packs/order`, {
    method: "PUT",
    headers: {
      Authorization: `Bearer ${a.token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ ids: [firstPack.id] }),
  });
  assert.equal(invalidOrder.status, 400);

  // 已有 3 个表情包，补到上限后下一个被拒绝。
  let count = (await get(a.token, "/api/sticker-packs")).packs.length;
  while (count < STICKER_LIMITS.maxPacks) {
    const response = await post(a.token, "/api/sticker-packs", {
      name: `补充${count}`,
    });
    assert.equal(response.status, 200);
    count += 1;
  }
  const overLimit = await post(a.token, "/api/sticker-packs", {
    name: "超过上限的一个",
  });
  assert.equal(overLimit.status, 400);
  assert.match(
    ((await overLimit.json()) as any).error,
    new RegExp(`最多创建 ${STICKER_LIMITS.maxPacks} 个表情包`),
  );
});
