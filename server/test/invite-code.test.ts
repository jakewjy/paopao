import assert from "node:assert/strict";
import { test } from "node:test";

import {
  INVITE_CODE_LENGTH,
  extractCodeFromText,
  sanitizeCodeInput,
} from "../../shared/inviteCode.ts";

test("sanitizeCodeInput：大写、去掉空格 / 分隔符、截到 6 位", () => {
  assert.equal(INVITE_CODE_LENGTH, 6);
  assert.equal(sanitizeCodeInput(" ab23cd "), "AB23CD");
  assert.equal(sanitizeCodeInput("ab-23 cd34"), "AB23CD");
  assert.equal(sanitizeCodeInput("ＡＢ２"), "");
  assert.equal(sanitizeCodeInput("ABCDEFGH"), "ABCDEF");
});

test("extractCodeFromText：从整段微信邀请语里抠出码", () => {
  assert.equal(
    extractCodeFromText(
      "我在泡泡里给你留了一个位置——邀请码：GH34JK（24 小时内有效）",
    ),
    "GH34JK",
  );
  assert.equal(
    extractCodeFromText("邀请码：AB23CD（24 小时内有效）"),
    "AB23CD",
  );
  assert.equal(
    extractCodeFromText("对方生成情侣邀请码后把码发给你：XY99Z8"),
    "XY99Z8",
  );
});

test("extractCodeFromText：纯码 / 带空格 / 小写都能拿到", () => {
  assert.equal(extractCodeFromText("AB23CD"), "AB23CD");
  assert.equal(extractCodeFromText("  ab23cd  "), "AB23CD");
  assert.equal(extractCodeFromText("gh 34 jk"), "GH34JK");
});

test("extractCodeFromText：多段命中时优先字母 + 数字混合的那段", () => {
  // ABCDEF 也是合法码段（都是码表里的字母），但真正的码通常字母 + 数字混合。
  assert.equal(extractCodeFromText("ABCDEF GH34JK"), "GH34JK");
});

test("extractCodeFromText：没有码时返回空串（不硬塞汉字）", () => {
  assert.equal(extractCodeFromText(""), "");
  assert.equal(extractCodeFromText("我在泡泡里给你留了一个位置"), "");
  assert.equal(extractCodeFromText("“”（）——"), "");
});

test("extractCodeFromText：码表里不存在的 I/O/0/1 不会被当成码", () => {
  // 「2024 年」里的 0 不在码表里，不会误命中 6 位；真正的码在后面。
  assert.equal(extractCodeFromText("2024 年的邀请码是 AB23CD"), "AB23CD");
});
