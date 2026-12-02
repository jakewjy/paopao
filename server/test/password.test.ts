import assert from "node:assert/strict";
import test from "node:test";
import {
  hashPassword,
  passwordProblem,
  verifyPassword,
} from "../src/password.ts";

test("password hashes are salted and verify only the right password", () => {
  const first = hashPassword("paopao-123");
  const second = hashPassword("paopao-123");
  assert.notEqual(first, second, "同一密码两次哈希应因随机盐而不同");
  assert.equal(first.includes("paopao-123"), false, "哈希里不能出现明文");
  assert.equal(verifyPassword("paopao-123", first), true);
  assert.equal(verifyPassword("paopao-124", first), false);
  assert.equal(verifyPassword("paopao-123", second), true);
});

test("malformed or tampered hashes fail closed", () => {
  for (const stored of [
    "",
    "plain-text",
    "scrypt$16384$8$1$bad",
    "scrypt$0$0$0$bad$bad",
    "scrypt$16384$8$1$not-base64$not-base64",
    "argon2id$whatever",
  ]) {
    assert.equal(verifyPassword("paopao-123", stored), false, stored);
  }
});

test("password policy requires 6-32 non-space characters", () => {
  assert.equal(passwordProblem("12345"), "密码至少 6 位");
  assert.equal(passwordProblem("      "), "密码不能包含空格");
  assert.equal(passwordProblem("a".repeat(33)), "密码最多 32 位");
  assert.equal(passwordProblem("123456"), null);
  assert.equal(passwordProblem("泡泡密码2026"), null);
  assert.equal(passwordProblem("a".repeat(32)), null);
});
