#!/usr/bin/env node
/**
 * 功能开发完成后的「发布更新提醒」命令。
 *
 * 每次新功能开发完、回归通过后跑一次，所有在线用户会立刻收到一条
 * 系统提醒，提醒中心也会留下记录；不在线的用户下次打开铃铛能看到。
 *
 * 用法：
 *   node scripts/announce-feature.mjs \
 *     --version 0.4.0 \
 *     --title "提醒中心上线" \
 *     --item "侧栏铃铛汇聚更新与提醒" \
 *     --item "特别关心支持免打扰例外"
 *
 * 也可以从一份发布说明里读条目（以 - 或 * 开头的行，其余非空行也算）：
 *   node scripts/announce-feature.mjs --version 0.4.0 --title "提醒中心上线" \
 *     --file docs/release-0.4.0.md
 *
 * 默认连本机 http://127.0.0.1:8787，用审核员演示账号（13800000004 + 验证码
 * 123456）登录；正式环境用 --phone/--password 或环境变量：
 *   PAOPAO_BASE_URL、PAOPAO_ADMIN_PHONE、PAOPAO_ADMIN_PASSWORD、
 *   PAOPAO_ADMIN_CODE、PAOPAO_TOKEN
 */
import { readFileSync } from "node:fs";

const args = process.argv.slice(2);

function usage() {
  console.log(`功能开发完成后的更新提醒

用法：
  node scripts/announce-feature.mjs --version 0.4.0 --title "提醒中心上线" \\
    --item "第一条更新" --item "第二条更新"

选项：
  --version <版本号>     必填，例如 0.4.0
  --title <标题>         必填，一句话说明这次更新
  --item <更新内容>      可重复 1-8 次；每次一条
  --file <文件>          从文件读取条目（- / * 开头的行，或每个非空行）
  --base <地址>          服务地址，默认 http://127.0.0.1:8787
  --phone <手机号>       审核员手机号，默认 13800000004
  --password <密码>      审核员密码；没设密码的演示账号用 --code
  --code <验证码>        演示验证码，默认 123456（仅本机可用）
  --token <登录令牌>     已有 token 时直接使用，跳过登录
  --dry-run              只打印将要发布的内容，不发请求
  --help                 显示这段说明

环境变量：PAOPAO_BASE_URL / PAOPAO_ADMIN_PHONE / PAOPAO_ADMIN_PASSWORD /
         PAOPAO_ADMIN_CODE / PAOPAO_TOKEN`);
}

function takeValue(name) {
  const index = args.indexOf(name);
  if (index < 0) return undefined;
  const value = args[index + 1];
  if (!value || value.startsWith("--")) {
    throw new Error(`${name} 后面缺少值`);
  }
  return value;
}

function takeValues(name) {
  const values = [];
  for (let index = 0; index < args.length; index += 1) {
    if (args[index] !== name) continue;
    const value = args[index + 1];
    if (!value || value.startsWith("--")) {
      throw new Error(`${name} 后面缺少值`);
    }
    values.push(value);
  }
  return values;
}

function parseFile(path) {
  const text = readFileSync(path, "utf8");
  return text
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*(?:[-*]|\d+[.)])\s+/, "").trim())
    .filter((line) => line && !line.startsWith("#"));
}

async function login(base, phone, password, code) {
  const body = password ? { phone, password } : { phone, code };
  const response = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(
      `登录失败（${response.status}）：${data.error ?? "请检查手机号/密码"}`,
    );
  }
  return data.token;
}

async function main() {
  if (args.includes("--help") || args.includes("-h")) {
    usage();
    return;
  }

  const version = takeValue("--version") ?? "";
  const title = takeValue("--title") ?? "";
  const file = takeValue("--file");
  const items = [...takeValues("--item")];
  if (file) items.push(...parseFile(file));
  const base = (
    takeValue("--base") ??
    process.env.PAOPAO_BASE_URL ??
    "http://127.0.0.1:8787"
  ).replace(/\/+$/, "");
  const phone =
    takeValue("--phone") ?? process.env.PAOPAO_ADMIN_PHONE ?? "13800000004";
  const password =
    takeValue("--password") ?? process.env.PAOPAO_ADMIN_PASSWORD ?? "";
  const code =
    takeValue("--code") ?? process.env.PAOPAO_ADMIN_CODE ?? (password ? "" : "123456");
  const dryRun = args.includes("--dry-run");

  if (!version.trim() || !title.trim() || items.length === 0) {
    usage();
    throw new Error("需要 --version、--title 和至少一条 --item（或 --file）");
  }
  if (items.length > 8) {
    throw new Error("更新内容最多 8 条，挑最重要的写");
  }

  const payload = { version: version.trim(), title: title.trim(), items };
  if (dryRun) {
    console.log("（dry-run，不会真的发布）");
    console.log(JSON.stringify(payload, null, 2));
    return;
  }

  let token = takeValue("--token") ?? process.env.PAOPAO_TOKEN ?? "";
  if (!token) {
    token = await login(base, phone, password, code);
  }

  const response = await fetch(`${base}/api/announcements`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(
      `发布失败（${response.status}）：${data.error ?? "请确认账号有审核员权限"}`,
    );
  }

  console.log(`已发布 v${data.announcement.version}：${data.announcement.title}`);
  for (const item of data.announcement.items) console.log(`  · ${item}`);
  console.log(
    `公告 id：${data.announcement.id}；在线用户已实时收到提醒，其他人下次打开提醒中心可见。`,
  );
}

main().catch((error) => {
  console.error(`\n${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
