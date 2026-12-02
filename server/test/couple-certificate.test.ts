/**
 * 情侣证书 / 恋爱天数卡 · shared 纯函数单测
 *
 * 契约：dsh-scratchpad/couple-certificate-contract.md
 *   - §11.1 必须逐条覆盖：编号稳定性 / 格式 / 双方一致、days 兜底、日期格式化、
 *     anniversary 解析、文件名 sanitize、eligibility、文案 key、variant 尺寸；
 *   - §2 数据推导、§4.1 冻结接口、§5 文案、§5.4 文件名、§6.1 逻辑尺寸。
 *
 * 设计原则（独立验收，不迁就实现）：
 *   - 断言里的期望值尽量直接来自契约文本（例如文件名 / 文案逐字、尺寸 1200×800），
 *     而不是 import 实现里的常量再自证；
 *   - 契约只写了「函数（日期用 formatCertificateDateCn）」而没有钉死实参形态的
 *     文案（panelHint / sentToast / certificateStatement / boundDateLabel），
 *     用 resolveCopyFunction 兼容「函数（参数形态未冻结）」与「字符串」两种合法实现；
 *   - 编号长度不足 8 时契约只要求「确定性折叠补足 + 稳定 + 合法格式」，不猜折叠算法。
 *
 * 运行：node --test server/test/couple-certificate.test.ts
 * 说明：本文件只测 shared 纯函数，不启动服务、不碰数据库，可在实现文件出现后独立跑。
 */
import assert from "node:assert/strict";
import test from "node:test";
import {
  COUPLE_CERTIFICATE_COPY,
  COUPLE_CERTIFICATE_VARIANTS,
  coupleCertificateAnniversaryText,
  coupleCertificateBoundDate,
  coupleCertificateDays,
  coupleCertificateFileName,
  coupleCertificateSerial,
  coupleCertificateVariant,
  formatCertificateDateCn,
  formatCertificateDateDot,
  isCoupleCertificateEligible,
} from "../../shared/coupleCertificate.ts";

/* ══════════════════════════ 契约常量（写死，不从实现抄） ══════════════════════════ */

/** 契约 §2：PP-XXXX-XXXX，前半后段都是大写十六进制。 */
const SERIAL_PATTERN = /^PP-[0-9A-F]{4}-[0-9A-F]{4}$/;

/** 契约 §5.4：证书 / 天数卡文件名前缀。 */
const CERTIFICATE_PREFIX = "泡泡情侣证书";
const DAYS_PREFIX = "泡泡恋爱天数卡";

/** 契约 §5.4：不能出现在文件名里的字符（空格 / 换行也会被替换）。 */
const ILLEGAL_FILE_NAME_CHARS = ['/', "\\", ":", "*", "?", '"', "<", ">", "|"];
const ILLEGAL_FILE_NAME_PATTERN = /[\\/:*?"<>|\s]/;

/** 用本地正午避免任何时区边界歧义：契约样例 2026-11-12。 */
const NOON = new Date(2026, 10, 12, 12, 0, 0).getTime();

/** 演示账号那一对的关系（苏晚），bindingId 用服务端真实形态 `b_` + uuid。 */
const SEED_BINDING_ID = "b_5f3a91c2-7d4e-4a1b-9c8d-2e6f0a1b3c4d";

/** 覆盖所有字段的关系状态；用例按需覆盖。 */
function relationship(
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    active: true,
    mode: "couple",
    bindingId: SEED_BINDING_ID,
    since: NOON,
    days: 365,
    anniversary: "2026-11-12",
    theme: "rose",
    partner: { id: "u_suwan", name: "苏晚" },
    ...overrides,
  };
}

/** 契约 §2：取 bindingId 的字母数字字符 → 大写 → 最后 8 位 → PP-XXXX-XXXX。 */
function contractSerialSeed(bindingId: string): string {
  return bindingId.replace(/[^0-9A-Za-z]/g, "").toUpperCase();
}
function contractSerial(bindingId: string): string {
  const seed = contractSerialSeed(bindingId);
  return `PP-${seed.slice(-8, -4)}-${seed.slice(-4)}`;
}

/**
 * 契约对部分文案只写了「函数」，没冻结参数是日期字符串还是时间戳。
 * 这里按候选实参依次尝试，返回第一个非空字符串结果；失败返回空串，
 * 让上层的「非空 + 语义片段」断言给出明确失败信息。
 */
function resolveCopyFunction(
  value: unknown,
  candidateArgs: unknown[][],
): string {
  if (typeof value === "function") {
    for (const args of candidateArgs) {
      try {
        const result = (value as (...inner: unknown[]) => unknown)(...args);
        if (typeof result === "string" && result.trim()) return result;
      } catch {
        // 换下一组候选实参。
      }
    }
    return "";
  }
  return typeof value === "string" ? value : "";
}

/* ══════════════════════════ 1. 证书编号（§2 / §11.1-1） ══════════════════════════ */

test("编号：同一 bindingId 永远同一编号，且符合 PP-XXXX-XXXX 格式", () => {
  const first = coupleCertificateSerial(relationship({ bindingId: SEED_BINDING_ID }));
  const second = coupleCertificateSerial(
    relationship({ bindingId: SEED_BINDING_ID }),
  );
  assert.equal(typeof first, "string");
  assert.match(first, SERIAL_PATTERN, `编号格式应为 PP-XXXX-XXXX，实际 ${first}`);
  assert.equal(second, first, "同一 bindingId 两次调用必须是同一个编号");
  assert.equal(
    coupleCertificateSerial(
      relationship({ bindingId: SEED_BINDING_ID.toUpperCase() }),
    ),
    first,
    "bindingId 大小写不影响编号（字母数字转大写）",
  );
});

test("编号：按契约从 bindingId 的字母数字取最后 8 位推导", () => {
  const cases = [
    SEED_BINDING_ID,
    "b_00000000-1111-2222-3333-444455556666",
    "b_1234-5678-9abc-def0",
    "AB12cd34", // 恰好 8 位字母数字
  ];
  for (const bindingId of cases) {
    const expected = contractSerial(bindingId);
    const actual = coupleCertificateSerial(relationship({ bindingId }));
    assert.match(actual, SERIAL_PATTERN);
    assert.equal(
      actual,
      expected,
      `bindingId=${bindingId} 的编号应为 ${expected}（取字母数字 / 大写 / 最后 8 位）`,
    );
  }
});

test("编号：不同 bindingId 得到不同编号", () => {
  const a = coupleCertificateSerial(
    relationship({ bindingId: "b_aaaaaaaa-0000-4000-8000-000000000001" }),
  );
  const b = coupleCertificateSerial(
    relationship({ bindingId: "b_bbbbbbbb-0000-4000-8000-000000000002" }),
  );
  assert.match(a, SERIAL_PATTERN);
  assert.match(b, SERIAL_PATTERN);
  assert.notEqual(a, b, "不同 bindingId 的编号不能相同");
});

test("编号：双方读同一段关系得到同一个编号（与本人是谁、昵称无关）", () => {
  const seed = SEED_BINDING_ID;
  const mine = relationship({
    bindingId: seed,
    partner: { id: "u_lin", name: "林一" },
    theme: "rose",
    days: 1,
  });
  const partners = relationship({
    bindingId: seed,
    partner: { id: "u_su", name: "苏晚" },
    theme: "ink",
    days: 1,
    anniversary: null,
  });
  assert.equal(
    coupleCertificateSerial(mine),
    coupleCertificateSerial(partners),
    "同一 bindingId 下任一方拿到的编号必须一致",
  );
  // 名字 / 天数 / 主题 / 纪念日都不参与编号。
  assert.equal(
    coupleCertificateSerial({ bindingId: seed }),
    coupleCertificateSerial({
      bindingId: seed,
      mode: "couple",
      days: 99999,
      partner: { id: "other", name: "另一个名字" },
    }),
    "编号只由 bindingId 决定（长度 ≥ 8 时）",
  );
});

test("编号：bindingId 缺失 / 空串时仍稳定，且格式合法", () => {
  const missing = relationship({ bindingId: undefined });
  const first = coupleCertificateSerial(missing);
  const second = coupleCertificateSerial(relationship({ bindingId: null }));
  const third = coupleCertificateSerial(relationship({ bindingId: "" }));
  assert.match(first, SERIAL_PATTERN, `缺失 bindingId 时编号格式必须合法，实际 ${first}`);
  assert.equal(first, second, "bindingId undefined / null 应得到同一个稳定编号");
  assert.equal(first, third, "bindingId 空串也应得到同一个稳定编号");
  // 重复调用稳定（同输入同输出）。
  assert.equal(coupleCertificateSerial(missing), first);
  // 短 bindingId 也要稳定 + 格式合法。
  const shortA = coupleCertificateSerial(relationship({ bindingId: "b_1" }));
  const shortB = coupleCertificateSerial(relationship({ bindingId: "b_1" }));
  assert.match(shortA, SERIAL_PATTERN, `短 bindingId 也要输出合法格式，实际 ${shortA}`);
  assert.equal(shortA, shortB, "短 bindingId 的折叠结果必须稳定");
  // 不同伴侣 / 不同开始时间 → 折叠种子不同，编号应有区分度。
  const otherPartner = coupleCertificateSerial(
    relationship({ bindingId: undefined, partner: { id: "u_other", name: "别人" } }),
  );
  assert.match(otherPartner, SERIAL_PATTERN);
  assert.notEqual(
    first,
    otherPartner,
    "bindingId 缺失时应由 since + partner.id 折叠补足，不同伴侣应得到不同编号",
  );
});

/* ══════════════════════════ 2. 天数（§2 / §11.1-2） ══════════════════════════ */

test("天数：days 有值时原样返回", () => {
  assert.equal(coupleCertificateDays(relationship({ days: 365 })), 365);
  assert.equal(coupleCertificateDays(relationship({ days: 1 })), 1);
  assert.equal(coupleCertificateDays(relationship({ days: 2 })), 2);
  assert.equal(coupleCertificateDays(relationship({ days: 10000 })), 10000);
});

test("天数：缺失 / null / 0 / 负数一律兜底为 1", () => {
  assert.equal(coupleCertificateDays(relationship({ days: undefined })), 1);
  assert.equal(coupleCertificateDays(relationship({ days: null })), 1);
  assert.equal(coupleCertificateDays({}), 1);
  assert.equal(coupleCertificateDays(relationship({ days: 0 })), 1);
  assert.equal(coupleCertificateDays(relationship({ days: -1 })), 1);
  assert.equal(coupleCertificateDays(relationship({ days: -365 })), 1);
});

/* ══════════════════════════ 3. 日期格式化 / 绑定日期 / 纪念日（§11.1-3） ══════════════════════════ */

test("日期格式化：CN 与 DOT 与契约样例逐字一致", () => {
  assert.equal(formatCertificateDateCn(NOON), "2026 年 11 月 12 日");
  assert.equal(formatCertificateDateDot(NOON), "2026.11.12");
});

test("日期格式化：个位数月 / 日不丢数字（拒绝 0 月 0 日之类的错位）", () => {
  const jan5 = new Date(2026, 0, 5, 12, 0, 0).getTime();
  assert.match(
    formatCertificateDateCn(jan5),
    /^2026 年 0?1 月 0?5 日$/,
    `个位数日期 CN 格式异常：${formatCertificateDateCn(jan5)}`,
  );
  assert.match(
    formatCertificateDateDot(jan5),
    /^2026\.0?1\.0?5$/,
    `个位数日期 DOT 格式异常：${formatCertificateDateDot(jan5)}`,
  );
});

test("绑定日期：since 有值用 since；缺失用 now 兜底", () => {
  const fromSince = coupleCertificateBoundDate(relationship({ since: NOON }));
  assert.ok(fromSince instanceof Date, "绑定日期必须是 Date");
  assert.equal(fromSince.getTime(), NOON, "since 有值时绑定日期 = since");

  const fallbackNow = new Date(2027, 2, 8, 9, 30, 0).getTime();
  const fallback = coupleCertificateBoundDate(
    relationship({ since: undefined }),
    fallbackNow,
  );
  assert.ok(fallback instanceof Date);
  assert.equal(fallback.getTime(), fallbackNow, "since 缺失时用 now 兜底");
});

test("纪念日解析：合法 YYYY-MM-DD → “每年 M 月 D 日”", () => {
  assert.equal(
    coupleCertificateAnniversaryText(relationship({ anniversary: "2026-11-12" })),
    "每年 11 月 12 日",
  );
  assert.match(
    coupleCertificateAnniversaryText(relationship({ anniversary: "2026-01-05" })) ?? "",
    /^每年 0?1 月 0?5 日$/,
    "个位数纪念日应正常解析",
  );
});

test("纪念日解析：缺失 / 空 / 非法一律 null（不能画出一个假纪念日）", () => {
  const invalid = [
    undefined,
    null,
    "",
    "   ",
    "abc",
    "2026/11/12",
    "2026-13-01", // 月份非法
    "2026-11-32", // 日非法
    "20261112",
  ];
  for (const anniversary of invalid) {
    assert.equal(
      coupleCertificateAnniversaryText(
        relationship({ anniversary: anniversary as string | null | undefined }),
      ),
      null,
      `anniversary=${JSON.stringify(anniversary)} 应返回 null`,
    );
  }
});

/* ══════════════════════════ 4. 文件名（§5.4 / §11.1-4） ══════════════════════════ */

test("文件名：两种变体前缀 + 名字×名字 + 点日期 .png，与契约样例逐字一致", () => {
  const certificate = coupleCertificateFileName("certificate", "林一", "苏晚", NOON);
  const days = coupleCertificateFileName("days", "林一", "苏晚", NOON);
  assert.equal(certificate, "泡泡情侣证书-林一×苏晚-2026-11-12.png");
  assert.equal(days, "泡泡恋爱天数卡-林一×苏晚-2026-11-12.png");
  assert.ok(certificate.startsWith(`${CERTIFICATE_PREFIX}-`));
  assert.ok(days.startsWith(`${DAYS_PREFIX}-`));
  assert.ok(certificate.endsWith(".png") && days.endsWith(".png"));
  assert.ok(!certificate.includes(".") || /^泡泡情侣证书-[^.]+-\d{4}-\d{2}-\d{2}\.png$/.test(certificate));
});

test("文件名：非法文件名字符 / 空格 / 换行替换为 -，不残留任何非法字符", () => {
  for (const illegal of ILLEGAL_FILE_NAME_CHARS) {
    const me = `林${illegal}一`;
    const name = coupleCertificateFileName("certificate", me, "苏晚", NOON);
    assert.match(
      name,
      /^泡泡情侣证书-林-+一×苏晚-/,
      `名字里的 ${JSON.stringify(illegal)} 应替换为 -，实际文件名 ${name}`,
    );
    assert.doesNotMatch(name, ILLEGAL_FILE_NAME_PATTERN, `文件名残留非法字符：${name}`);
  }
  for (const whitespace of [" ", "\n", "\t", "\r\n"]) {
    const name = coupleCertificateFileName(
      "certificate",
      `林${whitespace}一`,
      `苏${whitespace}晚`,
      NOON,
    );
    assert.match(
      name,
      /^泡泡情侣证书-林-+一×苏-+晚-/,
      `空白 ${JSON.stringify(whitespace)} 应替换为 -：${name}`,
    );
    assert.doesNotMatch(name, ILLEGAL_FILE_NAME_PATTERN, `文件名残留空白：${name}`);
  }
  // 组合场景：多个非法字符 + 空格 + 换行同时出现。
  const messy = coupleCertificateFileName(
    "days",
    'A/B\\C:D*E?F"G<H>I|J K\nL',
    "苏 晚",
    NOON,
  );
  assert.doesNotMatch(messy, ILLEGAL_FILE_NAME_PATTERN, `组合非法字符未清理干净：${messy}`);
  assert.ok(messy.startsWith(`${DAYS_PREFIX}-`), `前缀丢失：${messy}`);
});

test("文件名：超长名字截断到 12 字符（不溢出、不丢日期与扩展名）", () => {
  const longMe = "一二三四五六七八九十甲乙丙丁"; // 16 个字
  const longPartner = "子丑寅卯辰巳午未申酉戌亥"; // 12 个字
  const truncatedMe = Array.from(longMe).slice(0, 12).join("");
  const truncatedPartner = Array.from(longPartner).slice(0, 12).join("");
  const name = coupleCertificateFileName("certificate", longMe, longPartner, NOON);
  assert.equal(
    name,
    `泡泡情侣证书-${truncatedMe}×${truncatedPartner}-2026-11-12.png`,
    `超长名字应各截断到 12 字符：${name}`,
  );
  assert.ok(!name.includes("丙丁"), "第 13 个字之后必须被截断");
  assert.ok(name.endsWith("-2026-11-12.png"));
});

test("文件名：日期用 DOT 格式并把点换成 -（文件名里不能出现 2026.11.12）", () => {
  const name = coupleCertificateFileName("certificate", "林一", "苏晚", NOON);
  assert.ok(name.includes("2026-11-12"), `文件名日期应为 2026-11-12：${name}`);
  assert.ok(!name.includes("2026.11.12"), "文件名日期不能保留点号");
});

/* ══════════════════════════ 5. eligibility（§4.1 / §11.1-5） ══════════════════════════ */

test("eligibility：active + couple + partner → true", () => {
  assert.equal(isCoupleCertificateEligible(relationship()), true);
  assert.equal(
    isCoupleCertificateEligible({
      active: true,
      mode: "couple",
      partner: { id: "u_1", name: "另一半" },
    }),
    true,
    "只要求 active / couple / partner 三个条件",
  );
});

test("eligibility：非情侣模式（兄弟 / 闺蜜 / 家人 / 自建关系）→ false", () => {
  for (const mode of ["bro", "bestie", "family", "c_0123456789abcdef"]) {
    assert.equal(
      isCoupleCertificateEligible(relationship({ mode })),
      false,
      `mode=${mode} 不能生成情侣证书`,
    );
  }
});

test("eligibility：没有 partner → false", () => {
  assert.equal(
    isCoupleCertificateEligible(relationship({ partner: undefined })),
    false,
  );
  assert.equal(
    isCoupleCertificateEligible(relationship({ partner: null })),
    false,
  );
});

test("eligibility：未 active / 缺失 / 空对象 → false", () => {
  assert.equal(isCoupleCertificateEligible(relationship({ active: false })), false);
  assert.equal(isCoupleCertificateEligible({ mode: "couple" }), false);
  assert.equal(isCoupleCertificateEligible({}), false);
  assert.equal(isCoupleCertificateEligible(null), false);
  assert.equal(isCoupleCertificateEligible(undefined), false);
  assert.equal(isCoupleCertificateEligible(relationship({ mode: undefined })), false);
  assert.equal(isCoupleCertificateEligible(relationship({ mode: null })), false);
});

/* ══════════════════════════ 6. 文案（§5 / §11.1-6） ══════════════════════════ */

const copy = COUPLE_CERTIFICATE_COPY as unknown as Record<string, unknown>;
const tabs = (copy.tabs ?? {}) as Record<string, unknown>;

test("文案：契约 §5 冻结的固定文案逐字一致", () => {
  const exact: Record<string, string> = {
    panelTitle: "我们的情侣证书",
    panelAction: "查看证书",
    onboardingTitle: "你们的情侣证书已生成",
    onboardingHint: "把第 1 天存下来，以后每一年都能重新领取",
    onboardingAction: "查看我们的证书",
    modalTitle: "我们的情侣证书",
    modalSubtitle: "绑定成功那一刻，它就只属于你们",
    save: "保存图片",
    saveBusy: "保存中…",
    send: "发给 TA",
    sendBusy: "发送中…",
    savedToast: "证书已保存到本地",
    saveFailed: "保存失败，请重试",
    sendFailed: "发送失败，请再试一次",
    privacyNote: "只有你们两个人能看到 · 不会公开到朋友圈或广场",
    privacyShort: "只属于你们两个人",
    closeLabel: "关闭证书",
    renderFailed: "证书加载失败，点这里重试",
    brandMark: "泡泡 PAOPAO",
    brandFooter: "泡泡 · 只属于你们两个人的空间",
    certificateTitle: "情侣证书",
    certificateSubtitle: "CERTIFICATE OF LOVE",
    certificateWish: "愿你们的每一天，都值得被记住",
    daysCardTitle: "恋爱天数卡",
    daysCardSubtitle: "LOVE DAYS",
    daysCardQuote: "每一天，都算数",
    boundPrefix: "在一起第",
    daysUnit: "天",
    serialLabel: "证书编号",
    daysSerialLabel: "卡号",
    issueLabel: "颁发于",
    anniversaryLabel: "纪念日",
    sealText: "泡泡",
    sealSubText: "PAOPAO",
  };
  for (const [key, expected] of Object.entries(exact)) {
    assert.equal(
      copy[key],
      expected,
      `COUPLE_CERTIFICATE_COPY.${key} 必须逐字等于「${expected}」`,
    );
  }
  assert.equal(tabs.certificate, "情侣证书", "tabs.certificate 文案");
  assert.equal(tabs.days, "恋爱天数卡", "tabs.days 文案");
});

test("文案：所有必填 key 存在且非空（弹层 / 入口 / Canvas 内文案）", () => {
  const requiredTop = [
    "panelTitle",
    "panelHint",
    "panelAction",
    "onboardingTitle",
    "onboardingHint",
    "onboardingAction",
    "modalTitle",
    "modalSubtitle",
    "save",
    "saveBusy",
    "send",
    "sendBusy",
    "savedToast",
    "saveFailed",
    "sendFailed",
    "sentToast",
    "privacyNote",
    "privacyShort",
    "closeLabel",
    "renderFailed",
    "brandMark",
    "brandFooter",
    "certificateTitle",
    "certificateSubtitle",
    "certificateStatement",
    "certificateWish",
    "daysCardTitle",
    "daysCardSubtitle",
    "daysCardQuote",
    "boundPrefix",
    "daysUnit",
    "serialLabel",
    "daysSerialLabel",
    "issueLabel",
    "anniversaryLabel",
    "boundDateLabel",
    "sealText",
    "sealSubText",
  ];
  for (const key of requiredTop) {
    assert.ok(key in copy, `缺少文案 key：${key}`);
    const value = copy[key];
    assert.ok(
      (typeof value === "string" && value.trim().length > 0) ||
        typeof value === "function",
      `文案 key ${key} 不能为空（实际 ${JSON.stringify(value)}）`,
    );
  }
  assert.ok("certificate" in tabs && "days" in tabs, "缺少 tabs.certificate / tabs.days");
});

test("文案：隐私说明必须明确「不会公开」", () => {
  assert.equal(typeof copy.privacyNote, "string");
  assert.ok(
    (copy.privacyNote as string).includes("不会公开"),
    `privacyNote 必须包含「不会公开」：${copy.privacyNote}`,
  );
  assert.ok(
    (copy.privacyNote as string).includes("朋友圈") &&
      (copy.privacyNote as string).includes("广场"),
    "privacyNote 必须点明不会公开到朋友圈 / 广场",
  );
});

test("文案：动态文案（函数 / 模板）能拼出契约要求的语义", () => {
  const dateCn = formatCertificateDateCn(NOON);
  const dateDot = formatCertificateDateDot(NOON);

  const panelHint = resolveCopyFunction(copy.panelHint, [
    [365],
    [365, "苏晚"],
    [String(365)],
  ]);
  assert.ok(panelHint.includes("365"), `panelHint 应拼进实际天数：${panelHint}`);
  assert.ok(panelHint.includes("可保存"), `panelHint 应包含「可保存」：${panelHint}`);

  const sentToast = resolveCopyFunction(copy.sentToast, [["苏晚"], ["苏晚", 1]]);
  assert.ok(sentToast.includes("已发给"), `sentToast 应包含「已发给」：${sentToast}`);
  assert.ok(sentToast.includes("苏晚"), `sentToast 应拼进伴侣名字：${sentToast}`);

  const statement = resolveCopyFunction(copy.certificateStatement, [
    [dateCn],
    [NOON],
    [dateCn, NOON],
  ]);
  assert.ok(
    statement.includes("在泡泡成为彼此的另一半"),
    `certificateStatement 应包含契约主语：${statement}`,
  );
  assert.ok(
    statement.includes("2026 年 11 月 12 日"),
    `certificateStatement 应拼进 formatCertificateDateCn 的日期：${statement}`,
  );

  const boundDateLabel = resolveCopyFunction(copy.boundDateLabel, [
    [dateDot],
    [NOON],
    [dateDot, NOON],
  ]);
  assert.ok(boundDateLabel.includes("开始"), `boundDateLabel 应包含「开始」：${boundDateLabel}`);
  assert.ok(
    boundDateLabel.includes(dateDot),
    `boundDateLabel 应拼进 formatCertificateDateDot 的日期：${boundDateLabel}`,
  );

  const anniversaryCopy = resolveCopyFunction(copy.anniversaryText ?? copy.anniversaryLabel, [
    ["2026-11-12"],
    [relationship()],
  ]);
  assert.ok(anniversaryCopy.length > 0, "anniversaryText 不能为空");
});

/* ══════════════════════════ 7. 变体尺寸（§6.1 / §11.1-7） ══════════════════════════ */

test("变体：正好两种，顺序为 certificate → days", () => {
  assert.ok(Array.isArray(COUPLE_CERTIFICATE_VARIANTS));
  assert.deepEqual(
    COUPLE_CERTIFICATE_VARIANTS.map((variant) => variant.id),
    ["certificate", "days"],
    "COUPLE_CERTIFICATE_VARIANTS 顺序应为 情侣证书 → 恋爱天数卡",
  );
});

test("变体：情侣证书 1200×800 / exportScale=2 / 文案与文件名前缀", () => {
  const spec = coupleCertificateVariant("certificate");
  assert.equal(spec.id, "certificate");
  assert.equal(spec.label, "情侣证书");
  assert.equal(spec.englishLabel, "CERTIFICATE OF LOVE");
  assert.equal(spec.width, 1200);
  assert.equal(spec.height, 800);
  assert.equal(spec.exportScale, 2);
  assert.equal(spec.width * spec.exportScale, 2400, "导出像素宽 = 1200 × 2");
  assert.equal(spec.height * spec.exportScale, 1600, "导出像素高 = 800 × 2");
  assert.equal(spec.fileNamePrefix, "泡泡情侣证书");
});

test("变体：恋爱天数卡 900×1200 / exportScale=2 / 文案与文件名前缀", () => {
  const spec = coupleCertificateVariant("days");
  assert.equal(spec.id, "days");
  assert.equal(spec.label, "恋爱天数卡");
  assert.equal(spec.englishLabel, "LOVE DAYS");
  assert.equal(spec.width, 900);
  assert.equal(spec.height, 1200);
  assert.equal(spec.exportScale, 2);
  assert.equal(spec.width * spec.exportScale, 1800, "导出像素宽 = 900 × 2");
  assert.equal(spec.height * spec.exportScale, 2400, "导出像素高 = 1200 × 2");
  assert.equal(spec.fileNamePrefix, "泡泡恋爱天数卡");
});

test("变体：coupleCertificateVariant 返回的规格与变体数组一致", () => {
  for (const spec of COUPLE_CERTIFICATE_VARIANTS) {
    const resolved = coupleCertificateVariant(spec.id);
    assert.equal(resolved.id, spec.id);
    assert.equal(resolved.width, spec.width);
    assert.equal(resolved.height, spec.height);
    assert.equal(resolved.exportScale, spec.exportScale);
    assert.equal(resolved.fileNamePrefix, spec.fileNamePrefix);
    assert.ok(spec.width > 0 && spec.height > 0, "逻辑尺寸必须为正数");
    assert.ok(spec.exportScale >= 1, "exportScale 必须 ≥ 1");
    assert.ok(spec.label.trim().length > 0, "变体 label 不能为空");
    assert.ok(spec.englishLabel.trim().length > 0, "变体 englishLabel 不能为空");
  }
});
