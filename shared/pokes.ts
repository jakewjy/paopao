/**
 * 拍一拍（参考微信）前后端共用规则。
 *
 * 交互：进入单聊后，双击好友头像 → 好友头像抖一下，聊天里出现一条
 * 「“我” 拍了拍 “好友”」的居中灰字消息；对方同步看到，并收到轻提示 / 震动。
 *
 * 为什么在服务端落一条正式消息（type = "poke"），而不是纯前端动画：
 * - 刷新 / 换设备后历史里还看得到，会话列表最后一条也能显示「[拍一拍]」；
 * - 未读、实时推送、消息序号（seq）、清空记录这些现有链路全部免费复用；
 * - 对方不在线时也能收到系统通知。
 *
 * 正文用 JSON 存（和 call / gift / poll 的类型一个路数），并带一份双方昵称快照：
 * 以后改昵称 / 设置备注时，历史拍一拍不跟着变，和微信一致。
 */

/**
 * 双击判定窗口：两次点击间隔不超过这个值算一次双击（超过就按两次单击处理）。
 *
 * 用 450ms 而不是浏览器原生 dblclick 的 300ms：真实用户（尤其触控 / 触控板 / 年纪大一点的用户）
 * 双击间隔经常在 300–450ms，300ms 会把「双击」误判成两次单击（先开预览、第二击又把预览关掉，
 * 看起来就是「双击没反应」）。450ms 同时决定单击打开头像预览前的等待时间；
 * 450ms 内的第二击会取消预览并触发拍一拍，超过就按单击处理。
 */
export const POKE_DOUBLE_TAP_MS = 450;

/** 同一个账号两次拍一拍之间的最小间隔；服务端最终校验，客户端只做防抖。 */
export const POKE_COOLDOWN_MS = 2000;

/** 会话列表 / 引用 / 转发等摘要里统一用这个占位文案。 */
export const POKE_PREVIEW_TEXT = "[拍一拍]";

/** 服务端冷却期拒绝文案（429）。 */
export const POKE_COOLDOWN_MESSAGE = "拍得太快啦，歇一下再拍";

/** 只能拍单聊里的真人好友或群成员：AI 助手 / 文件传输助手不允许。 */
export const POKE_UNSUPPORTED_MESSAGE = "只能拍好友哦";

/** 群聊里双击自己的头像「拍自己」时，文案里的被拍者标签（不带引号）。 */
export const POKE_SELF_LABEL = "自己";

/** 群聊里拍一拍必须说明拍谁（body 缺 toUserId）。 */
export const POKE_TARGET_REQUIRED_MESSAGE = "请说明要拍谁";

/** 群聊里 toUserId 不是本群成员。 */
export const POKE_TARGET_NOT_MEMBER_MESSAGE = "只能拍群里的成员哦";

/**
 * 自定义「拍一拍内容」（参考微信「拍一拍后缀」）最多多少字。
 *
 * 微信的设置项叫「朋友拍了拍我的 ____」：用户填「肩膀」，别人拍他时显示
 * 「“A” 拍了拍 “B” 的肩膀」；这里把 ____ 这段叫后缀，默认空 = 原来的「拍了拍你」。
 * 按 Unicode 码点计数，一个汉字 / emoji 都算 1 个。
 */
export const POKE_SUFFIX_MAX = 16;

/** 拍一拍后缀的输入提示（设置页 placeholder / 说明文案共用）。 */
export const POKE_SUFFIX_PLACEHOLDER = "例如：小脑袋、肩膀";

/**
 * 好友专属拍一拍文案（第四轮）：被拍者给「某一位好友」单独设置的文案，
 * 该好友拍他时优先于全局后缀。设置入口在单聊「⋯」菜单 → 拍一拍文案。
 */
export type PokeOverride = {
  /** 拍人者（被设置的那位好友）的用户 id。 */
  peerUserId: string;
  /** 这位好友拍我时显示的后缀；空字符串不会出现在列表里（保存空 = 删除）。 */
  suffix: string;
};

/** 好友专属文案的目标不是真人好友（AI 助手 / 文件传输助手 / 自己 / 不存在）。 */
export const POKE_OVERRIDE_PEER_MESSAGE = "只能给好友设置拍一拍文案";

/**
 * 被拍且自己还没有任何自定义文案时，轻提示（toast）尾部追加的设置引导。
 * 只加在应用内轻提示上，系统通知正文保持干净；设置过全局或任一好友专属后不再提示。
 */
export const POKE_SETTINGS_TOAST_HINT = " · 拍一拍文案可在 设置 → 拍一拍 自定义";

/** 拍一拍消息正文（JSON）。 */
export type PokeMessageContent = {
  /** 被拍的用户 id（单聊里的另一个人）。 */
  toUserId: string;
  /** 被拍的人当时的昵称快照（服务端通知、旧数据兜底用）。 */
  toName: string;
  /** 拍的人当时的昵称快照。 */
  fromName: string;
  /**
   * 被拍的人当时的自定义后缀快照（微信「拍一拍后缀」）：空 / 没有 = 默认文案。
   * 存快照而不是每次读用户设置：以后改后缀，历史拍到的那句不跟着变。
   */
  toSuffix?: string;
};

/** 把拍一拍正文拼成 JSON；字段顺序固定，方便测试和日志对比。 */
export function buildPokeMessageContent(input: {
  toUserId: string;
  toName: string;
  fromName: string;
  toSuffix?: string;
}): string {
  const suffix = sanitizePokeSuffix(input.toSuffix);
  return JSON.stringify({
    toUserId: input.toUserId,
    toName: input.toName,
    fromName: input.fromName,
    ...(suffix ? { toSuffix: suffix } : {}),
  });
}

/** 解析拍一拍正文；坏数据返回 null（客户端降级成「拍了拍」文案）。 */
export function parsePokeMessageContent(
  content: string,
): PokeMessageContent | null {
  try {
    const parsed = JSON.parse(content) as Partial<PokeMessageContent> | null;
    if (!parsed || typeof parsed !== "object") return null;
    const toUserId = typeof parsed.toUserId === "string" ? parsed.toUserId : "";
    if (!toUserId) return null;
    const toSuffix =
      typeof parsed.toSuffix === "string" ? parsed.toSuffix.trim() : "";
    return {
      toUserId,
      toName: typeof parsed.toName === "string" ? parsed.toName : "",
      fromName: typeof parsed.fromName === "string" ? parsed.fromName : "",
      ...(toSuffix ? { toSuffix } : {}),
    };
  } catch {
    return null;
  }
}

/**
 * 规范化用户输入的拍一拍后缀：
 * - 去控制字符 / 换行、连续空白压成一个空格、首尾 trim；
 * - 去掉用户可能顺手打上的前缀「的」（文案会自动补「的」，避免出现「的的」）；
 * - 不在这里截断长度，长度校验由调用方按 POKE_SUFFIX_MAX 决定（设置页会提示，服务端最终拒绝）。
 */
export function sanitizePokeSuffix(raw: unknown): string {
  if (typeof raw !== "string") return "";
  let text = raw
    // 控制字符（含换行 / 制表）当空格处理，再压缩空白。
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (text.startsWith("的")) text = text.slice(1).trim();
  return text;
}

/** 按 Unicode 码点计算后缀字数（和输入框 maxLength / 服务端校验同一口径）。 */
export function pokeSuffixLength(raw: unknown): number {
  return Array.from(sanitizePokeSuffix(raw)).length;
}

/**
 * 聊天里展示的微信式文案：两个名字各自带中文引号，中间是「拍了拍」。
 * 昵称缺失时用「对方」兜底，保证不会出现空引号。
 *
 * 有自定义后缀时按微信口径接在「的」后面：
 * 「“A” 拍了拍 “B” 的小脑袋」；后缀为空时保持原来的「“A” 拍了拍 “B”」。
 */
export function formatPokeText(
  fromName: string,
  toName: string,
  toSuffix?: string,
): string {
  const base = `“${fromName.trim() || "对方"}” 拍了拍 “${toName.trim() || "对方"}”`;
  const suffix = sanitizePokeSuffix(toSuffix);
  return suffix ? `${base} 的${suffix}` : base;
}

/**
 * 群聊里「拍自己」的文案：被拍者位置固定显示「自己」（不带引号）。
 * 有后缀时同样接在「的」后面：「“A” 拍了拍 自己 的小脑袋」。
 */
export function formatSelfPokeText(fromName: string, toSuffix?: string): string {
  const base = `“${fromName.trim() || "对方"}” 拍了拍 ${POKE_SELF_LABEL}`;
  const suffix = sanitizePokeSuffix(toSuffix);
  return suffix ? `${base} 的${suffix}` : base;
}

/**
 * 通知 / 提醒 / 轻提示文案：被拍的人看到「“A” 拍了拍你」，
 * 其他人（多端同步的拍人者自己的其它设备）看到完整文案。
 *
 * 会话列表不用这个，固定显示 [拍一拍]。
 */
export function formatPokeNotice(
  content: PokeMessageContent | null,
  viewerId: string,
  fallbackFromName = "好友",
): string {
  if (!content) return "拍了拍你";
  if (content.toUserId === viewerId) {
    const suffix = sanitizePokeSuffix(content.toSuffix);
    return suffix
      ? `“${content.fromName || fallbackFromName}” 拍了拍你的${suffix}`
      : `“${content.fromName || fallbackFromName}” 拍了拍你`;
  }
  return formatPokeText(content.fromName, content.toName, content.toSuffix);
}
