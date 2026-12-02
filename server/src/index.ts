import { createHash } from "node:crypto";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { createApp } from "./http.ts";
import { resolveLegacyDbPath } from "./db.ts";

const appSecret = process.env.APP_SECRET ?? "";
// 生产环境必须显式配置会话签名密钥：auth.ts 里的默认值是公开源码里的字符串，
// 知道它的人可以给任意用户（包括管理员）伪造登录 token。
if (process.env.NODE_ENV === "production") {
  if (appSecret.length < 32 || appSecret === "dev-only-change-me") {
    console.error(
      "✗ 生产环境必须设置 APP_SECRET（至少 32 字符的随机串）。\n" +
        "  scripts/paopao-server.sh 会自动生成并复用 .data/app-secret（权限 600）；\n" +
        '  手动启动请先 export APP_SECRET="$(openssl rand -base64 48)"。',
    );
    process.exit(1);
  }
}

const port = Number(process.env.PORT ?? 8787);
const host = process.env.HOST ?? "127.0.0.1";
const dataDir = path.join(process.cwd(), ".data");
const dbPath =
  process.env.DB_PATH ??
  resolveLegacyDbPath(
    path.join(dataDir, "paopao.db"),
    path.join(dataDir, "shuangban.db"),
  );
const staticDir =
  process.env.STATIC_DIR ?? path.join(process.cwd(), "dist");

const app = createApp({ dbPath, staticDir });

function lanAddresses(): string[] {
  const addresses: string[] = [];
  for (const interfaces of Object.values(os.networkInterfaces())) {
    for (const address of interfaces ?? []) {
      if (address.family === "IPv4" && !address.internal) {
        addresses.push(address.address);
      }
    }
  }
  return addresses;
}

app.server.listen(port, host, () => {
  const localHost = host === "0.0.0.0" || host === "::" ? "127.0.0.1" : host;
  console.log(`泡泡 API  http://${localHost}:${port}`);
  if (host === "0.0.0.0" || host === "::") {
    for (const address of lanAddresses()) {
      console.log(`局域网    http://${address}:${port}`);
    }
    console.log("提示：同学需要连接同一个 Wi-Fi；首次启动如弹防火墙提示请允许。");
  }
  console.log(`数据库    ${dbPath}`);
  if (process.env.NODE_ENV === "production") {
    console.log(`静态页面  ${staticDir}`);
  }
  if (appSecret) {
    const fingerprint = createHash("sha256")
      .update(appSecret)
      .digest("hex")
      .slice(0, 8);
    console.log(`会话密钥  已配置（指纹 ${fingerprint}，不含密钥本身）`);
  } else {
    console.log("会话密钥  开发默认值，仅限本机；生产环境会拒绝启动");
  }
});

function shutdown(): void {
  app.realtime.close();
  app.server.close(() => {
    app.db.close();
    process.exit(0);
  });
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
