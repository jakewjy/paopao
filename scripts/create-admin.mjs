#!/usr/bin/env node
/**
 * 创建一个只有你知道密码的管理员（审核员）账号。
 *
 * 为什么要单独用脚本：管理员能看举报队列、处置动态，权限比普通账号大。
 * 账号不能通过注册接口自己变成管理员，也不应该复用演示账号的固定验证码
 * 123456 —— 这里直接写数据库：
 *
 *   - 密码用 CSPRNG 生成 24 位，只存 scrypt 加盐哈希，不落明文；
 *   - 设置密码后，该账号的「验证码登录」通道自动关闭（服务端逻辑）；
 *   - 账号不出现在登录页演示卡片、附近的人、手机号搜索里；
 *   - 公网只能用「手机号 + 密码」登录，密码错了会被登录限流。
 *
 * 用法：
 *   node scripts/create-admin.mjs --phone 19900000001 --name 管理员
 *   node scripts/create-admin.mjs --phone 19900000001 --rotate     # 重置成新的随机密码
 *   node scripts/create-admin.mjs --phone 19900000001 -p 自己的强密码
 *   node scripts/create-admin.mjs --list                            # 只列出现有管理员
 *   node scripts/create-admin.mjs --phone ... --db .data/paopao.db
 *
 * 默认数据库 .data/paopao.db（可用 DB_PATH 或 --db 指定）。不需要重启服务。
 * 新密码只打印一次，并写入 .data/admin-credentials.txt（权限 600）。
 */
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import {
  createUser,
  getUserByPhone,
  openDb,
  resolveLegacyDbPath,
  setUserPassword,
} from "../server/src/db.ts";
import {
  hashPassword,
  passwordProblem,
  verifyPassword,
} from "../server/src/password.ts";

const usage = `用法：
  node scripts/create-admin.mjs --phone <手机号> --name <昵称> [--password <密码>] [--rotate] [--db <路径>]
  node scripts/create-admin.mjs --list [--db <路径>]

示例：
  node scripts/create-admin.mjs --phone 19900000001 --name 管理员
  node scripts/create-admin.mjs --phone 19900000001 --name 管理员 --rotate
  node scripts/create-admin.mjs --list

说明：
  - 不传 --password 会生成 24 位随机密码，只显示一次；
  - 已存在且已设密码的管理员默认不改动，加 --rotate 才会重置；
  - 普通用户要变成管理员需要显式加 --promote；
  - 演示账号（13800000001-04 / 13900000001-28）禁止提升为管理员。`;

const DEMO_PHONE =
  /^(?:1380000000[1-4]|139000000(?:0[1-9]|1\d|2[0-8]))$/;

function parseArgs(argv) {
  const dataDir = path.join(process.cwd(), ".data");
  const options = {
    db:
      process.env.DB_PATH ??
      resolveLegacyDbPath(
        path.join(dataDir, "paopao.db"),
        path.join(dataDir, "shuangban.db"),
      ),
    phone: "",
    name: "管理员",
    password: null,
    rotate: false,
    promote: false,
    list: false,
    help: false,
  };
  const positional = [];
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--help" || arg === "-h") options.help = true;
    else if (arg === "--list" || arg === "-l") options.list = true;
    else if (arg === "--rotate") options.rotate = true;
    else if (arg === "--promote") options.promote = true;
    else if (arg === "--db") options.db = argv[++index] ?? "";
    else if (arg.startsWith("--db=")) options.db = arg.slice("--db=".length);
    else if (arg === "--phone") options.phone = (argv[++index] ?? "").trim();
    else if (arg.startsWith("--phone=")) options.phone = arg.slice("--phone=".length).trim();
    else if (arg === "--name") options.name = (argv[++index] ?? "").trim();
    else if (arg.startsWith("--name=")) options.name = arg.slice("--name=".length).trim();
    else if (arg === "--password" || arg === "-p") options.password = argv[++index] ?? "";
    else if (arg.startsWith("--password=")) options.password = arg.slice("--password=".length);
    else if (arg.startsWith("-")) {
      console.error(`未知参数：${arg}\n`);
      console.error(usage);
      process.exit(2);
    } else {
      positional.push(arg);
    }
  }
  if (!options.phone && positional[0]) options.phone = positional[0].trim();
  return options;
}

/** 生成 24 位强密码：去掉 0/O/1/l/I 等易混字符，方便在手机上输入。 */
function strongPassword(length = 24) {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
  const classes = [
    "ABCDEFGHJKLMNPQRSTUVWXYZ",
    "abcdefghijkmnopqrstuvwxyz",
    "23456789",
  ];
  const chars = classes.map(
    (group) => group[randomBytes(1)[0] % group.length],
  );
  while (chars.length < length) {
    chars.push(alphabet[randomBytes(1)[0] % alphabet.length]);
  }
  // 打乱，避免固定「大写+小写+数字」的前三位。
  for (let i = chars.length - 1; i > 0; i -= 1) {
    const j = randomBytes(1)[0] % (i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join("");
}

function writeCredentialsFile(dbPath, phone, password) {
  const file = path.join(process.cwd(), ".data", "admin-credentials.txt");
  const content = [
    "泡泡管理员账号（请妥善保管，不要提交到仓库或发给别人）",
    `生成时间：${new Date().toISOString()}`,
    `数据库：${dbPath}`,
    `手机号：${phone}`,
    `密码：${password}`,
    "",
    "登录后建议在「设置 → 登录密码」改成自己保存的强密码；",
    "改完密码后请更新或删除本文件。",
    "",
  ].join("\n");
  writeFileSync(file, content, { mode: 0o600 });
  try {
    chmodSync(file, 0o600);
  } catch {
    // 某些文件系统不支持 chmod，忽略。
  }
  return file;
}

function listAdmins(db) {
  const rows = db
    .prepare(
      "SELECT phone, name, password_hash FROM users WHERE is_admin = 1 ORDER BY created_at",
    )
    .all();
  if (!rows.length) {
    console.log("当前没有管理员账号。");
    return;
  }
  console.log(`共 ${rows.length} 个管理员：`);
  for (const row of rows) {
    console.log(
      `  ${row.phone}  ${row.name}  ${row.password_hash ? "已设密码" : "未设密码（只能本机验证码登录）"}`,
    );
  }
}

const options = parseArgs(process.argv.slice(2));

if (options.help) {
  console.log(usage);
  process.exit(0);
}

if (!existsSync(options.db)) {
  console.error(`数据库不存在：${options.db}`);
  console.error("先启动一次服务，或用 --db 指向正确的数据库文件。");
  process.exit(1);
}

const db = openDb(options.db);

try {
  if (options.list) {
    listAdmins(db);
  } else {
    createAdmin(db);
  }
} finally {
  db.close();
}

function createAdmin(db) {
  const phone = options.phone;
  if (!/^1[3-9]\d{9}$/.test(phone)) {
    console.error(`手机号格式不对：${phone || "(空)"}`);
    process.exitCode = 2;
    return;
  }
  if (DEMO_PHONE.test(phone)) {
    console.error(
      `拒绝把演示账号 ${phone} 提升为管理员：演示账号的密码/验证码是公开的。`,
    );
    console.error("换一个只有你知道的手机号。");
    process.exitCode = 2;
    return;
  }
  const name = options.name || "管理员";
  if (name.length < 1 || name.length > 20) {
    console.error("昵称需要 1-20 个字。");
    process.exitCode = 2;
    return;
  }

  const existing = getUserByPhone(db, phone);
  if (existing && !existing.isAdmin && !options.promote) {
    console.error(
      `手机号 ${phone} 已经是一个普通账号（${existing.name}）。`,
    );
    console.error(
      "如果确实要把它提升为管理员，请加 --promote；否则换一个新手机号。",
    );
    process.exitCode = 1;
    return;
  }
  if (existing?.isAdmin && existing.hasPassword && !options.rotate && !options.password) {
    console.error(
      `${phone} 已经是管理员且设置过密码，本次未改动。`,
    );
    console.error("要重置成新的随机密码，请加 --rotate。");
    process.exitCode = 1;
    return;
  }

  const password = options.password || strongPassword();
  const problem = passwordProblem(password);
  if (problem) {
    console.error(`密码不合规：${problem}`);
    process.exitCode = 2;
    return;
  }

  const hash = hashPassword(password);
  if (!verifyPassword(password, hash)) {
    console.error("密码哈希自检失败，已中止。");
    process.exitCode = 1;
    return;
  }

  let user = existing;
  let action = "更新";
  if (!user) {
    user = createUser(db, phone, name, hash);
    action = "创建";
  } else {
    setUserPassword(db, user.id, hash);
  }
  db.prepare("UPDATE users SET is_admin = 1 WHERE id = ?").run(user.id);

  const row = db
    .prepare("SELECT is_admin, password_hash, name FROM users WHERE id = ?")
    .get(user.id);
  if (!row?.is_admin || !row.password_hash) {
    console.error("写入数据库后校验失败，请检查数据库权限。");
    process.exitCode = 1;
    return;
  }

  const file = writeCredentialsFile(options.db, phone, password);
  console.log(`\n✅ 管理员账号已${action}（${name}）`);
  console.log(`   手机号：${phone}`);
  console.log(`   密码：${password}`);
  console.log(`   凭证文件：${file}（权限 600，请勿外传）`);
  console.log("");
  console.log("正在运行的服务不用重启；公网登录用「手机号 + 密码」，");
  console.log("设置密码后固定验证码 123456 对这个账号已失效。");
  console.log("建议登录后在「设置 → 登录密码」改成你自己保存的强密码。");
}
