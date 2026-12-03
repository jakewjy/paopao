/**
 * 大文件分片上传 / 签名下载 / Range / 账号配额的接口测试。
 *
 * 全部用临时 DB + 临时 mediaDir，不碰 .data 和 8787 上的实例。
 * 12MB 文件按 5MB/5MB/2MB 三片验证完整链路；其余场景用更小的文件保持测试速度。
 */
import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createApp } from "../src/http.ts";
import {
  MAX_ACCOUNT_MEDIA_BYTES,
  MAX_FILE_BYTES,
  UPLOAD_CHUNK_SIZE,
  UPLOAD_SESSION_TTL_MS,
} from "../../shared/fileTransfer.ts";
import { cleanupExpiredUploads } from "../src/uploads.ts";
import {
  MEDIA_DISK_RESERVE_BYTES,
  assertDiskSpaceForUpload,
  freeDiskBytes,
} from "../src/diskSpace.ts";
import { ACTIVE_UPLOAD_WINDOW_MS, getMedia, setUserDisabled } from "../src/db.ts";

let app: ReturnType<typeof createApp>;
let base = "";
let tmp = "";
let mediaDir = "";

const TEST_PASSWORD = "test-pass-123";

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
  if (response.status === 403) {
    const passwordLogin = await fetch(`${base}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ phone, password: TEST_PASSWORD }),
    });
    assert.equal(passwordLogin.status, 200);
    return passwordLogin.json() as Promise<{ token: string; user: any }>;
  }
  assert.equal(response.status, 200);
  return response.json() as Promise<{ token: string; user: any }>;
}

function authHeaders(token: string): Record<string, string> {
  return { Authorization: `Bearer ${token}` };
}

async function getJson(token: string, pathname: string): Promise<any> {
  const response = await fetch(`${base}${pathname}`, {
    headers: authHeaders(token),
  });
  return response.json();
}

/** 当前账号的「文件传输助手」会话（bootstrap 会顺带补建）。 */
async function assistantConversation(token: string): Promise<any> {
  const bootstrap = await getJson(token, "/api/bootstrap");
  return bootstrap.conversations.find(
    (conversation: any) => conversation.kind === "assistant",
  );
}

async function getRaw(token: string, pathname: string): Promise<Response> {
  return fetch(`${base}${pathname}`, { headers: authHeaders(token) });
}

async function postRaw(
  token: string,
  pathname: string,
  body: unknown,
): Promise<Response> {
  return fetch(`${base}${pathname}`, {
    method: "POST",
    headers: {
      ...authHeaders(token),
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
}

async function postJson(
  token: string,
  pathname: string,
  body: unknown,
): Promise<any> {
  return (await postRaw(token, pathname, body)).json();
}

/** 确定性字节内容，方便校验合并后的每个字节。 */
function makeBytes(seed: number, size: number): Buffer<ArrayBuffer> {
  const buffer = Buffer.alloc(size);
  for (let i = 0; i < size; i += 1) {
    buffer[i] = (seed * 37 + i * 13) & 0xff;
  }
  return buffer;
}

async function initUpload(
  token: string,
  input: {
    conversationId: string;
    name: string;
    size: number;
    mime?: string;
  },
): Promise<Response> {
  return postRaw(token, "/api/uploads", input);
}

async function putChunk(
  token: string,
  uploadId: string,
  index: number,
  body: Buffer<ArrayBuffer>,
): Promise<Response> {
  return fetch(`${base}/api/uploads/${uploadId}/chunks/${index}`, {
    method: "PUT",
    headers: {
      ...authHeaders(token),
      "Content-Type": "application/octet-stream",
    },
    body,
  });
}

/** 走原单请求上传路径创建一条媒体（≤MAX_MEDIA），返回 media 对象。 */
async function uploadInline(
  token: string,
  conversationId: string,
  name: string,
  body: Buffer<ArrayBuffer>,
  mime = "application/octet-stream",
): Promise<any> {
  const response = await fetch(
    `${base}/api/conversations/${conversationId}/media?name=${encodeURIComponent(name)}`,
    {
      method: "POST",
      headers: { ...authHeaders(token), "Content-Type": mime },
      body,
    },
  );
  assert.equal(response.status, 200);
  return ((await response.json()) as any).media;
}

test.before(async () => {
  tmp = mkdtempSync(path.join(os.tmpdir(), "paopao-uploads-"));
  mediaDir = path.join(tmp, "media");
  app = createApp({ dbPath: path.join(tmp, "test.db"), mediaDir });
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

test("chunked upload: init, three chunks, status and complete", async () => {
  const a = await login("13800000001");
  const size = 12 * 1024 * 1024;
  const lastSize = size - UPLOAD_CHUNK_SIZE * 2;
  const payloads = [
    makeBytes(1, UPLOAD_CHUNK_SIZE),
    makeBytes(2, UPLOAD_CHUNK_SIZE),
    makeBytes(3, lastSize),
  ];
  assert.equal(payloads.reduce((sum, item) => sum + item.length, 0), size);

  const initResponse = await initUpload(a.token, {
    conversationId: "c_lin_su",
    name: "季度资料.zip",
    size,
    mime: "application/zip",
  });
  assert.equal(initResponse.status, 200);
  const init = (await initResponse.json()) as any;
  assert.equal(init.upload.chunkSize, UPLOAD_CHUNK_SIZE);
  assert.equal(init.upload.size, size);
  assert.equal(init.upload.name, "季度资料.zip");
  assert.equal(init.upload.mime, "application/zip");
  assert.deepEqual(init.upload.received, []);
  const uploadId = init.upload.id;

  for (let index = 0; index < payloads.length; index += 1) {
    const response = await putChunk(a.token, uploadId, index, payloads[index]);
    assert.equal(response.status, 200);
    const body = (await response.json()) as any;
    assert.equal(body.uploadId, uploadId);
    assert.deepEqual(
      body.received,
      Array.from({ length: index + 1 }, (_, position) => position),
    );
  }

  const status = await getJson(a.token, `/api/uploads/${uploadId}`);
  assert.deepEqual(status.upload.received, [0, 1, 2]);
  assert.equal(status.upload.completed, false);

  const completeResponse = await postRaw(
    a.token,
    `/api/uploads/${uploadId}/complete`,
    {},
  );
  assert.equal(completeResponse.status, 200);
  const media = ((await completeResponse.json()) as any).media;
  assert.equal(media.size, size);
  assert.equal(media.mime, "application/zip");
  assert.equal(media.name, "季度资料.zip");

  // 合并后的字节和上传内容完全一致。
  const download = await getRaw(a.token, `/api/media/${media.id}`);
  assert.equal(download.status, 200);
  const downloaded = Buffer.from(await download.arrayBuffer());
  assert.equal(downloaded.length, size);
  assert.equal(downloaded.equals(Buffer.concat(payloads)), true);

  // 完成后的状态可查询，临时分片目录已删。
  const done = await getJson(a.token, `/api/uploads/${uploadId}`);
  assert.equal(done.upload.completed, true);
  assert.equal(done.upload.mediaId, media.id);
  assert.deepEqual(done.upload.received, [0, 1, 2]);
  assert.equal(existsSync(path.join(mediaDir, "uploads", uploadId)), false);

  // 分片上传出来的媒体可以当普通文件消息发送。
  const message = await postJson(
    a.token,
    "/api/conversations/c_lin_su/messages",
    {
      type: "file",
      content: JSON.stringify({ mediaId: media.id, name: "季度资料.zip" }),
      clientMsgId: "chunked-upload-msg-1",
    },
  );
  assert.equal(message.message.type, "file");
});

test("chunk validation: wrong index, wrong size, missing chunk, repeated PUT", async () => {
  const a = await login("13800000001");
  const size = 6 * 1024 * 1024;
  const first = makeBytes(11, UPLOAD_CHUNK_SIZE);
  const second = makeBytes(12, size - UPLOAD_CHUNK_SIZE);
  const init = (await (
    await initUpload(a.token, {
      conversationId: "c_lin_su",
      name: "分片校验.bin",
      size,
    })
  ).json()) as any;
  const uploadId = init.upload.id;

  // index 越界（总片数 2）。
  const outOfRange = await putChunk(
    a.token,
    uploadId,
    2,
    makeBytes(13, 1024),
  );
  assert.equal(outOfRange.status, 400);

  // 分片大小不对：第一片应该是 5MB，只发 1KB。
  const wrongSize = await putChunk(a.token, uploadId, 0, makeBytes(14, 1024));
  assert.equal(wrongSize.status, 400);
  assert.match(((await wrongSize.json()) as any).error, /分片大小不正确/);

  // 缺一片时不能 complete。
  assert.equal((await putChunk(a.token, uploadId, 0, first)).status, 200);
  const missing = await postRaw(a.token, `/api/uploads/${uploadId}/complete`, {});
  assert.equal(missing.status, 400);
  assert.match(((await missing.json()) as any).error, /分片不完整/);

  // 重复 PUT 同一个分片幂等（覆盖旧文件，received 不重复）。
  const repeated = await putChunk(a.token, uploadId, 0, first);
  assert.equal(repeated.status, 200);
  assert.deepEqual(((await repeated.json()) as any).received, [0]);

  // 补齐后 complete 成功。
  assert.equal((await putChunk(a.token, uploadId, 1, second)).status, 200);
  const complete = await postRaw(
    a.token,
    `/api/uploads/${uploadId}/complete`,
    {},
  );
  assert.equal(complete.status, 200);

  // 重复 complete 返回同一个 media（网络重试幂等）。
  const again = await postRaw(a.token, `/api/uploads/${uploadId}/complete`, {});
  assert.equal(again.status, 200);
  const firstMedia = ((await complete.json()) as any).media;
  const secondMedia = ((await again.json()) as any).media;
  assert.equal(secondMedia.id, firstMedia.id);
  assert.equal(secondMedia.size, size);
});

test("upload limits: over 200MB and empty names are rejected, any format is allowed", async () => {
  const a = await login("13800000001");

  // 普通会话（c_lin_su 是单聊）仍然受 200MB 限制；助手在下面的用例里单独验证。
  const tooLarge = await initUpload(a.token, {
    conversationId: "c_lin_su",
    name: "超大文件.zip",
    size: MAX_FILE_BYTES + 1,
  });
  assert.equal(tooLarge.status, 400);
  assert.match(((await tooLarge.json()) as any).error, /文件不能超过 200MB/);

  // 任何扩展名（含可执行文件 / 安装包 / 冷门格式 / 没有扩展名）都放行。
  // 产品策略是「什么格式都能传」，安全靠下载时的 attachment + nosniff，不靠白名单。
  for (const name of [
    "病毒.exe",
    "安装包.dmg",
    "脚本.ps1",
    "启动器.bat",
    "奇怪格式.xyzzy",
    "README 没有扩展名",
  ]) {
    const allowed = await initUpload(a.token, {
      conversationId: "c_lin_su",
      name,
      size: 1024,
    });
    assert.equal(allowed.status, 200, `${name} 不应该被扩展名拦截`);
    const upload = ((await allowed.json()) as any).upload;
    assert.equal(
      (
        await fetch(`${base}/api/uploads/${upload.id}`, {
          method: "DELETE",
          headers: authHeaders(a.token),
        })
      ).status,
      200,
    );
  }

  const emptyName = await initUpload(a.token, {
    conversationId: "c_lin_su",
    name: "   ",
    size: 1024,
  });
  assert.equal(emptyName.status, 400);

  const zeroSize = await initUpload(a.token, {
    conversationId: "c_lin_su",
    name: "空文件.txt",
    size: 0,
  });
  assert.equal(zeroSize.status, 400);
});

test("file transfer assistant: no single-file cap and no account quota", async () => {
  const a = await login("13800000001");
  const assistant = await assistantConversation(a.token);
  assert.ok(assistant, "林一应该有文件传输助手会话");

  // 1) 超过普通会话 200MB 上限的文件：助手放行（磁盘放得下就允许）。
  const hugeSize = MAX_FILE_BYTES + 1;
  const initResponse = await initUpload(a.token, {
    conversationId: assistant.id,
    name: "超过 200MB 也没关系.bin",
    size: hugeSize,
  });
  assert.equal(initResponse.status, 200);
  const upload = ((await initResponse.json()) as any).upload;
  assert.equal(upload.size, hugeSize);
  assert.equal(upload.chunkSize, UPLOAD_CHUNK_SIZE);
  assert.equal(
    (
      await fetch(`${base}/api/uploads/${upload.id}`, {
        method: "DELETE",
        headers: authHeaders(a.token),
      })
    ).status,
    200,
  );

  // 2) 不设上限，但 size 仍必须是安全整数（超过 2^53 会丢精度、写出错误大小）。
  const unsafe = await initUpload(a.token, {
    conversationId: assistant.id,
    name: "精度溢出.bin",
    size: Number.MAX_SAFE_INTEGER + 1,
  });
  assert.equal(unsafe.status, 400);
  assert.match(((await unsafe.json()) as any).error, /文件大小不正确/);

  // 3) 助手的媒体不计入 5GB 账号配额：
  //    给陈默的助手会话插一条 5GB-1MB 的媒体行，普通单聊仍能初始化小文件，
  //    助手自己也能继续初始化大文件。
  const c = await login("13800000003");
  const chenAssistant = await assistantConversation(c.token);
  const fillId = "media_assistant_quota_fill";
  app.db
    .prepare(
      `INSERT INTO media
       (id, owner_id, conversation_id, mime, size, file_path, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      fillId,
      "u_chen",
      chenAssistant.id,
      "application/octet-stream",
      MAX_ACCOUNT_MEDIA_BYTES - 1024 * 1024,
      path.join(mediaDir, "assistant-quota-fill.bin"),
      Date.now(),
    );
  try {
    const normal = await initUpload(c.token, {
      conversationId: "c_chen_lin",
      name: "普通会话小文件.txt",
      size: 1024,
    });
    assert.equal(normal.status, 200);
    const normalUpload = ((await normal.json()) as any).upload;
    assert.equal(
      (
        await fetch(`${base}/api/uploads/${normalUpload.id}`, {
          method: "DELETE",
          headers: authHeaders(c.token),
        })
      ).status,
      200,
    );

    const assistantAgain = await initUpload(c.token, {
      conversationId: chenAssistant.id,
      name: "助手大文件.bin",
      size: 300 * 1024 * 1024,
    });
    assert.equal(assistantAgain.status, 200);
    const assistantUpload = ((await assistantAgain.json()) as any).upload;
    await fetch(`${base}/api/uploads/${assistantUpload.id}`, {
      method: "DELETE",
      headers: authHeaders(c.token),
    });
  } finally {
    app.db.prepare("DELETE FROM media WHERE id = ?").run(fillId);
  }
});

test("disk guard keeps 512MB headroom and merge only needs one chunk", () => {
  const free = freeDiskBytes(mediaDir);
  assert.ok(free !== null, "测试机应该能读到磁盘可用空间");
  assert.ok(
    free! > MEDIA_DISK_RESERVE_BYTES + 2 * UPLOAD_CHUNK_SIZE,
    `测试机磁盘太小：${free}`,
  );
  // 多个测试文件是并行跑的，别的用例会同时写 / 删临时文件，系统可用空间会在这条
  // 用例读数与断言之间变化。所以「刚好放下」留 64MB 并发余量，而「放不下」取一个
  // 远超边界的值 —— 边界逻辑本身仍然被这两条断言夹住。
  const fits = free! - MEDIA_DISK_RESERVE_BYTES - 64 * 1024 * 1024;
  assert.doesNotThrow(() => assertDiskSpaceForUpload(mediaDir, fits));
  assert.throws(
    () => assertDiskSpaceForUpload(mediaDir, free! + MEDIA_DISK_RESERVE_BYTES),
    /服务器磁盘空间不足/,
  );
  // 合并只多占一个分片：即使可用空间刚好等于留白，也允许完成合并。
  assert.doesNotThrow(() =>
    assertDiskSpaceForUpload(mediaDir, UPLOAD_CHUNK_SIZE, { reserveBytes: 0 }),
  );
});

test("init reserves space for other active uploads' remaining bytes", async () => {
  const a = await login("13800000001");
  const assistant = await assistantConversation(a.token);
  const free = freeDiskBytes(mediaDir);
  assert.ok(free !== null, "测试机应该能读到磁盘可用空间");
  const fakeId = "up_active_remaining_fixture";
  const now = Date.now();
  // 声明一个几乎吃满磁盘的「正在上传」会话（不写任何分片，只占统计）。
  const huge = free! - MEDIA_DISK_RESERVE_BYTES - 1024 * 1024;
  app.db
    .prepare(
      `INSERT INTO upload_sessions
       (id, owner_id, conversation_id, name, mime, size, chunk_size, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'open', ?, ?)`,
    )
    .run(
      fakeId,
      "u_lin",
      assistant.id,
      "正在上传的大文件.bin",
      "application/octet-stream",
      huge,
      UPLOAD_CHUNK_SIZE,
      now,
      now,
    );
  try {
    // 它还没写盘，但 init 已经把「剩余空间」算进去：再开 2MB 就超卖，直接拒绝。
    const denied = await initUpload(a.token, {
      conversationId: assistant.id,
      name: "并发第二个.bin",
      size: 2 * 1024 * 1024,
    });
    const deniedBody = (await denied.json()) as any;
    assert.equal(denied.status, 400, JSON.stringify(deniedBody));
    assert.match(deniedBody.error, /磁盘空间不足/);

    // 超过活动窗口（10 分钟没更新）的会话视为已放弃，不再挡住新上传。
    app.db
      .prepare("UPDATE upload_sessions SET updated_at = ? WHERE id = ?")
      .run(now - ACTIVE_UPLOAD_WINDOW_MS - 60_000, fakeId);
    const allowed = await initUpload(a.token, {
      conversationId: assistant.id,
      name: "放弃旧会话后的小文件.bin",
      size: 2 * 1024 * 1024,
    });
    const allowedBody = (await allowed.json()) as any;
    assert.equal(allowed.status, 200, JSON.stringify(allowedBody));
    await fetch(`${base}/api/uploads/${allowedBody.upload.id}`, {
      method: "DELETE",
      headers: authHeaders(a.token),
    });
  } finally {
    app.db.prepare("DELETE FROM upload_sessions WHERE id = ?").run(fakeId);
  }
});

test("forwarding an over-200MB assistant file into a normal chat is rejected", async () => {
  const a = await login("13800000001");
  const assistant = await assistantConversation(a.token);
  const mediaId = "media_forward_limit_fixture";
  const messageId = "msg_forward_limit_fixture";
  const filePath = path.join(mediaDir, "forward-limit-fixture.bin");
  writeFileSync(filePath, "small fixture, size is declared as over 200MB");
  const now = Date.now();
  app.db
    .prepare(
      `INSERT INTO media (id, owner_id, conversation_id, mime, size, file_path, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      mediaId,
      "u_lin",
      assistant.id,
      "application/octet-stream",
      MAX_FILE_BYTES + 1,
      filePath,
      now,
    );
  const seqRow = app.db
    .prepare("SELECT COALESCE(MAX(seq), 0) AS seq FROM messages WHERE conversation_id = ?")
    .get(assistant.id) as any;
  app.db
    .prepare(
      `INSERT INTO messages (id, conversation_id, seq, sender_id, type, content, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      messageId,
      assistant.id,
      Number(seqRow.seq) + 1,
      "u_lin",
      "file",
      JSON.stringify({
        mediaId,
        name: "助手里的超大文件.bin",
        mime: "application/octet-stream",
        size: MAX_FILE_BYTES + 1,
      }),
      now,
    );
  try {
    // 普通单聊仍受 200MB 限制：不能靠「先传到助手再转发」绕过。
    const denied = await postRaw(
      a.token,
      `/api/conversations/${assistant.id}/messages/forward`,
      { messageIds: [messageId], targetConversationIds: ["c_lin_su"] },
    );
    const deniedBody = (await denied.json()) as any;
    assert.equal(denied.status, 400, JSON.stringify(deniedBody));
    assert.match(deniedBody.error, /文件不能超过 200MB/);
  } finally {
    app.db.prepare("DELETE FROM messages WHERE id = ?").run(messageId);
    app.db.prepare("DELETE FROM media WHERE id = ?").run(mediaId);
    rmSync(filePath, { force: true });
  }
});

test("uploads are private to their owner", async () => {
  const a = await login("13800000001");
  const b = await login("13800000002");
  const size = 6 * 1024 * 1024;
  const init = (await (
    await initUpload(a.token, {
      conversationId: "c_lin_su",
      name: "只属于林一.bin",
      size,
    })
  ).json()) as any;
  const uploadId = init.upload.id;
  const first = makeBytes(21, UPLOAD_CHUNK_SIZE);

  // 苏晚不是上传会话 owner：PUT / GET / complete 都 403。
  // 这里用极小 body：owner 校验在读 body 之前就返回 403。
  assert.equal(
    (await putChunk(b.token, uploadId, 0, Buffer.from("x"))).status,
    403,
  );
  assert.equal((await getRaw(b.token, `/api/uploads/${uploadId}`)).status, 403);
  assert.equal(
    (await postRaw(b.token, `/api/uploads/${uploadId}/complete`, {})).status,
    403,
  );

  // 苏晚对林一「不在同一会话」的媒体不能签下载链接
  // （c_lin_su 是林一和苏晚的情侣会话，苏晚本来就有权限；这里用林一和陈默的单聊）。
  const privateMedia = await uploadInline(
    a.token,
    "c_chen_lin",
    "只属于林一.txt",
    Buffer.from("private media fixture"),
    "text/plain",
  );
  const foreignDownload = await postRaw(
    b.token,
    `/api/media/${privateMedia.id}/download-url`,
    {},
  );
  assert.equal(foreignDownload.status, 403);
});

test("signed download url works without login and rejects tampering", async () => {
  const a = await login("13800000001");
  const payload = Buffer.from("paopao signed download fixture");
  const media = await uploadInline(
    a.token,
    "c_lin_su",
    "签名字节.txt",
    payload,
    "text/plain",
  );

  const created = await postRaw(
    a.token,
    `/api/media/${media.id}/download-url`,
    { name: "下载 报告.txt" },
  );
  assert.equal(created.status, 200);
  const signed = (await created.json()) as any;
  assert.match(signed.url, /^\/api\/media\/[^/]+\/signed\?token=/);
  assert.ok(signed.expiresAt > Date.now());

  // 不带 Authorization 也能下载，字节一致，附件头带原名。
  const download = await fetch(`${base}${signed.url}`);
  assert.equal(download.status, 200);
  assert.equal(download.headers.get("x-content-type-options"), "nosniff");
  const disposition = download.headers.get("content-disposition") ?? "";
  assert.match(disposition, /^attachment/);
  assert.match(disposition, /filename\*=UTF-8''/);
  // 资料外带防护：URL 里的 token 不会被 Referer 送出去；附件页跑不了脚本、不能被别的站当资源读。
  assert.equal(download.headers.get("referrer-policy"), "no-referrer");
  assert.equal(
    download.headers.get("cross-origin-resource-policy"),
    "same-origin",
  );
  assert.match(
    download.headers.get("content-security-policy") ?? "",
    /sandbox/,
  );
  assert.equal(download.headers.get("x-frame-options"), "DENY");
  assert.equal(Buffer.from(await download.arrayBuffer()).equals(payload), true);

  // HEAD 也有响应头（浏览器下载管理器会先探测）。
  const head = await fetch(`${base}${signed.url}`, { method: "HEAD" });
  assert.equal(head.status, 200);
  assert.equal(head.headers.get("accept-ranges"), "bytes");

  // 篡改签名 → 401。
  const tamperedUrl =
    signed.url.slice(0, -1) + (signed.url.endsWith("A") ? "B" : "A");
  const tampered = await fetch(`${base}${tamperedUrl}`);
  assert.equal(tampered.status, 401);

  // 拿另一条媒体的 token 去下载这条媒体 → 401（token 里绑定了 mediaId）。
  const otherMedia = await uploadInline(
    a.token,
    "c_lin_su",
    "另一个文件.txt",
    Buffer.from("other media"),
    "text/plain",
  );
  const otherSigned = (await (
    await postRaw(a.token, `/api/media/${otherMedia.id}/download-url`, {})
  ).json()) as any;
  const otherToken = new URL(`http://x${otherSigned.url}`).searchParams.get(
    "token",
  )!;
  const crossAccess = await fetch(
    `${base}/api/media/${media.id}/signed?token=${encodeURIComponent(otherToken)}`,
  );
  assert.equal(crossAccess.status, 401);
});

/**
 * 链接不能比账号活得久：签发后把账号封禁，同一分钟内的合法链接也必须立刻失效，
 * 否则「封号」只是把人从 App 里赶出去，他手上已经拿到的下载链接还能继续拉资料。
 */
test("封禁签发者后，之前发出去的签名下载链接立即失效", async () => {
  const a = await login("13800000002");
  const media = await uploadInline(
    a.token,
    "c_lin_su",
    "封号回收.txt",
    Buffer.from("should not leak after ban"),
    "text/plain",
  );
  const signed = (await (
    await postRaw(a.token, `/api/media/${media.id}/download-url`, {})
  ).json()) as any;

  const before = await fetch(`${base}${signed.url}`);
  assert.equal(before.status, 200);

  setUserDisabled(app.db, a.user.id, true, "测试封禁", null);

  const after = await fetch(`${base}${signed.url}`);
  assert.equal(after.status, 401);

  // 解封后链接恢复可用（链接本身没过期，只是被账号状态压住）。
  setUserDisabled(app.db, a.user.id, false);
  const revived = await fetch(`${base}${signed.url}`);
  assert.equal(revived.status, 200);
});

/**
 * 媒体落盘权限：目录 0700、文件 0600。
 * 同一台机器上的其它系统账号（或误开共享目录）不该能列出、读到聊天附件。
 */
test("媒体目录 0700、文件 0600", async () => {
  const a = await login("13800000001");
  const media = await uploadInline(
    a.token,
    "c_lin_su",
    "权限检查.txt",
    Buffer.from("perms"),
    "text/plain",
  );
  const stored = getMedia(app.db, media.id);
  assert.ok(stored, "媒体记录应存在");
  const fileMode = statSync(stored.path).mode & 0o777;
  assert.equal(fileMode, 0o600, `文件权限应为 0600，实际 ${fileMode.toString(8)}`);
  for (const dir of [mediaDir, path.join(mediaDir, "avatars")]) {
    if (!existsSync(dir)) continue;
    const mode = statSync(dir).mode & 0o777;
    assert.equal(mode, 0o700, `${dir} 权限应为 0700，实际 ${mode.toString(8)}`);
  }
});

test("Range requests return 206/416 on signed and authenticated downloads", async () => {
  const a = await login("13800000001");
  const payload = makeBytes(31, 1000);
  const media = await uploadInline(
    a.token,
    "c_lin_su",
    "range-fixture.bin",
    payload,
  );
  const signed = (await (
    await postRaw(a.token, `/api/media/${media.id}/download-url`, {})
  ).json()) as any;

  // 普通 GET 带 Accept-Ranges。
  const plain = await fetch(`${base}${signed.url}`);
  assert.equal(plain.status, 200);
  assert.equal(plain.headers.get("accept-ranges"), "bytes");
  assert.equal(plain.headers.get("content-length"), String(payload.length));

  const first = await fetch(`${base}${signed.url}`, {
    headers: { Range: "bytes=0-99" },
  });
  assert.equal(first.status, 206);
  assert.equal(first.headers.get("content-range"), `bytes 0-99/${payload.length}`);
  const firstBytes = Buffer.from(await first.arrayBuffer());
  assert.equal(firstBytes.length, 100);
  assert.equal(firstBytes.equals(payload.subarray(0, 100)), true);

  const rest = await fetch(`${base}${signed.url}`, {
    headers: { Range: "bytes=100-" },
  });
  assert.equal(rest.status, 206);
  assert.equal(
    rest.headers.get("content-range"),
    `bytes 100-${payload.length - 1}/${payload.length}`,
  );
  assert.equal(
    Buffer.from(await rest.arrayBuffer()).equals(payload.subarray(100)),
    true,
  );

  const tail = await fetch(`${base}${signed.url}`, {
    headers: { Range: "bytes=-50" },
  });
  assert.equal(tail.status, 206);
  assert.equal(
    tail.headers.get("content-range"),
    `bytes ${payload.length - 50}-${payload.length - 1}/${payload.length}`,
  );

  for (const range of ["bytes=999999-", "bytes=abc", "bytes=0-1,3-4"]) {
    const invalid = await fetch(`${base}${signed.url}`, {
      headers: { Range: range },
    });
    assert.equal(invalid.status, 416, `${range} 应该 416`);
    assert.equal(
      invalid.headers.get("content-range"),
      `bytes */${payload.length}`,
    );
  }

  // 原鉴权接口同样支持 Range（旧下载链路不回归）。
  const authedRange = await fetch(`${base}/api/media/${media.id}`, {
    headers: { ...authHeaders(a.token), Range: "bytes=0-9" },
  });
  assert.equal(authedRange.status, 206);
  assert.equal(authedRange.headers.get("content-range"), `bytes 0-9/${payload.length}`);
  assert.equal((await authedRange.arrayBuffer()).byteLength, 10);
});

test("account media quota blocks new upload sessions", async () => {
  const c = await login("13800000003");
  const fillId = "media_quota_fill";
  const now = Date.now();
  // 直接插一条接近 5GB 的 media 行（不落真实文件），把陈默的账号配额撑满。
  app.db
    .prepare(
      `INSERT INTO media
       (id, owner_id, conversation_id, mime, size, file_path, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      fillId,
      "u_chen",
      "c_chen_lin",
      "application/octet-stream",
      MAX_ACCOUNT_MEDIA_BYTES - 1024 * 1024,
      path.join(mediaDir, "quota-fill.bin"),
      now,
    );
  try {
    const denied = await initUpload(c.token, {
      conversationId: "c_chen_lin",
      name: "还差一点.bin",
      size: 2 * 1024 * 1024,
    });
    assert.equal(denied.status, 400);
    const deniedBody = (await denied.json()) as any;
    assert.match(deniedBody.error, /空间不足/);
    assert.match(deniedBody.error, /5GB/);
  } finally {
    app.db.prepare("DELETE FROM media WHERE id = ?").run(fillId);
  }
});

test("cancelling an upload deletes the session and temp files", async () => {
  const a = await login("13800000001");
  const size = 6 * 1024 * 1024;
  const init = (await (
    await initUpload(a.token, {
      conversationId: "c_lin_su",
      name: "取消上传.bin",
      size,
    })
  ).json()) as any;
  const uploadId = init.upload.id;
  assert.equal(
    (await putChunk(a.token, uploadId, 0, makeBytes(41, UPLOAD_CHUNK_SIZE)))
      .status,
    200,
  );
  assert.equal(existsSync(path.join(mediaDir, "uploads", uploadId)), true);

  const deleted = await fetch(`${base}/api/uploads/${uploadId}`, {
    method: "DELETE",
    headers: authHeaders(a.token),
  });
  assert.equal(deleted.status, 200);
  assert.deepEqual(await deleted.json(), { ok: true });
  assert.equal((await getRaw(a.token, `/api/uploads/${uploadId}`)).status, 404);
  assert.equal(existsSync(path.join(mediaDir, "uploads", uploadId)), false);
});

test("expired upload sessions are cleaned up with their temp directories", async () => {
  const a = await login("13800000001");
  const size = 6 * 1024 * 1024;
  const init = (await (
    await initUpload(a.token, {
      conversationId: "c_lin_su",
      name: "过期上传.bin",
      size,
    })
  ).json()) as any;
  const uploadId = init.upload.id;
  assert.equal(
    (await putChunk(a.token, uploadId, 0, makeBytes(51, UPLOAD_CHUNK_SIZE)))
      .status,
    200,
  );
  const tempDir = path.join(mediaDir, "uploads", uploadId);
  assert.equal(existsSync(tempDir), true);

  // 崩溃/账号注销留下的孤儿目录（没有会话行、超过 TTL）也应该被清掉。
  const orphanDir = path.join(mediaDir, "uploads", "up_orphan_deadbeef");
  mkdirSync(orphanDir, { recursive: true });
  writeFileSync(path.join(orphanDir, "0.part"), "orphan chunk");
  const oldSeconds = (Date.now() - UPLOAD_SESSION_TTL_MS - 120_000) / 1000;
  utimesSync(orphanDir, oldSeconds, oldSeconds);

  // 把 updated_at 改到 TTL 之前，模拟一天没动过的会话。
  app.db
    .prepare("UPDATE upload_sessions SET updated_at = ? WHERE id = ?")
    .run(Date.now() - UPLOAD_SESSION_TTL_MS - 60_000, uploadId);

  const cleaned = cleanupExpiredUploads(app.db, mediaDir);
  assert.ok(cleaned.includes(uploadId));
  assert.equal(existsSync(tempDir), false);
  assert.equal(existsSync(orphanDir), false);
  const row = app.db
    .prepare("SELECT COUNT(*) AS n FROM upload_sessions WHERE id = ?")
    .get(uploadId) as any;
  assert.equal(Number(row.n), 0);
  const chunkRows = app.db
    .prepare("SELECT COUNT(*) AS n FROM upload_chunks WHERE upload_id = ?")
    .get(uploadId) as any;
  assert.equal(Number(chunkRows.n), 0);
  // 已过期会话的接口统一返回 404 + 文案。
  const gone = await getRaw(a.token, `/api/uploads/${uploadId}`);
  assert.equal(gone.status, 404);
  assert.match(((await gone.json()) as any).error, /上传会话不存在或已过期/);

  // 未过期的会话不会被清掉。
  const fresh = (await (
    await initUpload(a.token, {
      conversationId: "c_lin_su",
      name: "还新鲜的.bin",
      size,
    })
  ).json()) as any;
  cleanupExpiredUploads(app.db, mediaDir);
  assert.equal(
    (await getRaw(a.token, `/api/uploads/${fresh.upload.id}`)).status,
    200,
  );
});
