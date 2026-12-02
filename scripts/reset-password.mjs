#!/usr/bin/env node
/**
 * 忘记密码 · 管理员在服务器上重置登录密码。
 *
 * 演示环境没有短信，登录页的「忘记密码」只对服务器本机（127.0.0.1 / localhost）
 * 开放自助重置。公网 / 局域网的用户忘了密码时，由管理员在服务器上跑这个脚本：
 *
 *   node scripts/reset-password.mjs 13800000005                  # 生成随机临时密码
 *   node scripts/reset-password.mjs 13800000005 -p 新的密码        # 指定新密码
 *   node scripts/reset-password.mjs --list                       # 看看有哪些账号
 *   node scripts/reset-password.mjs 13800000005 --db .data/paopao.db
 *
 * 直接改数据库里的 password_hash（scrypt 加盐哈希），不需要重启正在跑的服务；
 * 重置后旧密码立刻失效，验证码通道对已设密码的账号保持关闭。
 */
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import {
  getUserByPhone,
  openDb,
  resolveLegacyDbPath,
  setUserPassword,
} from "../server/src/db.ts";
import { hashPassword, passwordProblem } from "../server/src/password.ts";

const usage = `用法：
  node scripts/reset-password.mjs <手机号> [--password <新密码>] [--db <数据库路径>]
  node scripts/reset-password.mjs --list [--db <数据库路径>]

示例：
  node scripts/reset-password.mjs 13800000005
  node scripts/reset-password.mjs 13800000005 --password paopao-2026
  node scripts/reset-password.mjs --list

不带 --password 时会生成一个随机临时密码，让对方登录后到「设置 → 登录密码」
自己改掉。默认数据库是 .data/paopao.db（也可以用 DB_PATH 环境变量指定）。`;

function parseArgs(argv) {
  const dataDir = path.join(process.cwd(), ".data");
  const options = {
    db:
      process.env.DB_PATH ??
      resolveLegacyDbPath(
        path.join(dataDir, "paopao.db"),
        path.join(dataDir, "shuangban.db"),
      ),
    password: null,
    list: false,
    help: false,
    phone: "",
  };
  const positional = [];
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--help" || arg === "-h") options.help = true;
    else if (arg === "--list" || arg === "-l") options.list = true;
    else if (arg === "--db") options.db = argv[++index] ?? "";
    else if (arg.startsWith("--db=")) options.db = arg.slice("--db=".length);
    else if (arg === "--password" || arg === "-p") {
      options.password = argv[++index] ?? "";
    } else if (arg.startsWith("--password=")) {
      options.password = arg.slice("--password=".length);
    } else if (arg.startsWith("-")) {
      console.error(`未知参数：${arg}\n`);
      console.error(usage);
      process.exit(2);
    } else {
      positional.push(arg);
    }
  }
  options.phone = (positional[0] ?? "").trim();
  return options;
}

/** 生成一个足够随机、也方便口头念的临时密码（去掉 0/o/1/l/i 这类易混字符）。 */
function temporaryPassword() {
  const alphabet = "abcdefghjkmnpqrstuvwxyz23456789";
  const bytes = randomBytes(8);
  let tail = "";
  for (const byte of bytes) tail += alphabet[byte % alphabet.length];
  return `paopao-${tail}`;
}

function printAccounts(db) {
  const rows = db
    .prepare(
      "SELECT phone, name, password_hash, is_admin FROM users ORDER BY created_at",
    )
    .all();
  console.log(`共 ${rows.length} 个账号（数据库：${options.db}）\n`);
  for (const row of rows) {
    const tags = [
      row.password_hash ? "已设密码" : "仅验证码",
      row.is_admin ? "审核员" : "",
    ].filter(Boolean);
    console.log(`  ${row.phone}  ${row.name}  ${tags.join(" · ")}`);
  }
}

const options = parseArgs(process.argv.slice(2));

if (options.help) {
  console.log(usage);
  process.exit(0);
}

if (!options.list && !options.phone) {
  console.error(usage);
  process.exit(2);
}

if (!existsSync(options.db)) {
  console.error(`数据库不存在：${options.db}`);
  console.error("用 --db 指定正确的数据库文件（服务启动日志里会打印「数据库 …」）。");
  process.exit(1);
}

let db;
try {
  db = openDb(options.db);
} catch (error) {
  console.error(`打不开数据库：${error instanceof Error ? error.message : error}`);
  console.error(`路径：${options.db}`);
  console.error("确认服务已经启动过一次、或者用 --db 指向正确的数据库文件。");
  process.exit(1);
}

try {
  if (options.list) {
    printAccounts(db);
  } else {
    runReset(db);
  }
} finally {
  db.close();
}

function runReset(db) {
  if (!/^1[3-9]\d{9}$/.test(options.phone)) {
    console.error(`手机号格式不对：${options.phone}`);
    process.exitCode = 2;
    return;
  }

  const user = getUserByPhone(db, options.phone);
  if (!user) {
    console.error(`没有找到手机号 ${options.phone} 的账号。`);
    console.error(
      "可以先跑 `node scripts/reset-password.mjs --list` 看一眼已注册的账号。",
    );
    process.exitCode = 1;
    return;
  }

  const password = options.password || temporaryPassword();
  const problem = passwordProblem(password);
  if (problem) {
    console.error(`新密码不合规：${problem}`);
    process.exitCode = 2;
    return;
  }

  setUserPassword(db, user.id, hashPassword(password));

  console.log(`已重置 ${user.phone}（${user.name}）的登录密码。`);
  console.log(`新密码：${password}`);
  if (options.password) {
    console.log("这是你指定的密码，旧密码已经失效，请转告对方。");
  } else {
    console.log(
      "这是随机临时密码，请转告对方，并让对方登录后在「设置 → 登录密码」改成自己的密码。",
    );
  }
  console.log(
    "正在运行的服务不用重启：密码存在数据库里，下一次登录立即生效。",
  );
}
