// 本地沙盒：与生产同拓扑（Caddy 反代 = 请求带 X-Forwarded-For 且 TCP 来源为回环）的最小环境。
// 只监听 127.0.0.1:18787，用 /tmp 临时库，绝不碰 .data 与 8787/VPS。
import { mkdtempSync, mkdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createApp } from "../server/src/http.ts";

const tmp = mkdtempSync(path.join(os.tmpdir(), "paopao-sandbox-"));
const dbPath = path.join(tmp, "sandbox.db");
const staticDir = path.join(tmp, "static");
mkdirSync(staticDir, { recursive: true });
const app = createApp({ dbPath, staticDir });
app.server.listen(18787, "127.0.0.1", () => {
  console.log(`SANDBOX_READY port=18787 db=${dbPath}`);
});
