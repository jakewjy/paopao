/**
 * /api/ai/* 路由：只做参数校验、限流与分发，具体提示词与上下文在 service.ts。
 * 单独成文件，http.ts 里只留一行分发，减少和主接口文件的耦合。
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import type { DB } from "../db.ts";
import { isMember } from "../db.ts";
import type { Realtime } from "../realtime.ts";
import { grantCoinsSafe } from "../coins.ts";
import { AppError } from "../errors.ts";
import {
  AI_ASSISTANT_AVATAR_COLOR,
  AI_ASSISTANT_BIO,
  AI_ASSISTANT_NAME,
  AI_ASSISTANT_USER_ID,
  aiUsageResetAt,
} from "../../../shared/aiUser.ts";
import { AiError, complete, type ProviderConfig } from "./client.ts";
import { getAiUserStatus, getUserLocalModel, setUserLocalModel } from "./userEngine.ts";
import {
  clearUserAiConfig,
  ensureUserAiSchema,
  getUserAiConfig,
  getUserAiConfigPublic,
  hasUsableAi,
  resolveAiProvider,
  saveUserAiConfig,
  validateApiKey,
  validateEndpoint,
  type AiProvider,
} from "./userConfig.ts";
import {
  composeMessages,
  ensureAiSchema,
  getAutoReplySettings,
  getLeaveStatus,
  getTakeoverUntil,
  setTakeover,
  listAiReplyMessageIds,
  saveAutoReplySettings,
  saveLeaveStatus,
  translateText,
  answerPetQuestion,
  answerPetChat,
  type ComposeMode,
} from "./service.ts";
import { normalizeTranslateTarget } from "../../../shared/aiTranslate.ts";

type Handler = (
  res: ServerResponse,
  status: number,
  body: unknown,
) => void;

type Context = {
  req: IncomingMessage;
  res: ServerResponse;
  url: URL;
  userId: string;
  db: DB;
  realtime: Realtime;
  readBody: (req: IncomingMessage) => Promise<any>;
  json: Handler;
};

/** 简单内存限流：每个用户每分钟最多 12 次 AI 帮写，防止误触连点把额度烧光。 */
const composeHits = new Map<string, number[]>();

function allowCompose(userId: string): boolean {
  const now = Date.now();
  const windowStart = now - 60_000;
  const hits = (composeHits.get(userId) ?? []).filter((at) => at > windowStart);
  if (hits.length >= 12) {
    composeHits.set(userId, hits);
    return false;
  }
  hits.push(now);
  composeHits.set(userId, hits);
  return true;
}

const COMPOSE_MODES: ComposeMode[] = ["reply", "polish", "shorten", "translate"];

/** 「测试连接」也要限流：每用户每分钟最多 6 次，避免拿它当免费接口刷。 */
const testHits = new Map<string, number[]>();
function allowTest(userId: string): boolean {
  const now = Date.now();
  const windowStart = now - 60_000;
  const hits = (testHits.get(userId) ?? []).filter((at) => at > windowStart);
  if (hits.length >= 6) {
    testHits.set(userId, hits);
    return false;
  }
  hits.push(now);
  testHits.set(userId, hits);
  return true;
}

/** 消息翻译限流：每用户每分钟最多 30 次（自动翻译可能连翻几条，比帮写放宽）。 */
const translateHits = new Map<string, number[]>();
function allowTranslate(userId: string): boolean {
  const now = Date.now();
  const windowStart = now - 60_000;
  const hits = (translateHits.get(userId) ?? []).filter((at) => at > windowStart);
  if (hits.length >= 30) {
    translateHits.set(userId, hits);
    return false;
  }
  hits.push(now);
  translateHits.set(userId, hits);
  return true;
}

/** 宠物问答限流：每用户每分钟最多 20 次（闲聊式，比翻译再放宽一点）。 */
const petAskHits = new Map<string, number[]>();
function allowPetAsk(userId: string): boolean {
  const now = Date.now();
  const windowStart = now - 60_000;
  const hits = (petAskHits.get(userId) ?? []).filter((at) => at > windowStart);
  if (hits.length >= 20) {
    petAskHits.set(userId, hits);
    return false;
  }
  hits.push(now);
  petAskHits.set(userId, hits);
  return true;
}

/** 3D 桌宠闲聊限流：每用户每分钟最多 15 句，防止被当成免费通用接口刷。 */
const petChatHits = new Map<string, number[]>();
function allowPetChat(userId: string): boolean {
  const now = Date.now();
  const windowStart = now - 60_000;
  const hits = (petChatHits.get(userId) ?? []).filter((at) => at > windowStart);
  if (hits.length >= 15) {
    petChatHits.set(userId, hits);
    return false;
  }
  hits.push(now);
  petChatHits.set(userId, hits);
  return true;
}

/** 把「用户当前生效的供应商」转成客户端可用的调用配置（测试/提示用）。 */
function providerOf(provider: AiProvider): ProviderConfig {
  return {
    apiKey: provider.apiKey,
    baseUrl: provider.baseUrl,
    model: provider.model,
    timeoutMs: provider.timeoutMs,
    free: provider.free,
  };
}

export async function handleAiRequest(context: Context): Promise<boolean> {
  const { req, res, url, userId, db, realtime, readBody, json } = context;
  const pathname = url.pathname;
  if (!pathname.startsWith("/api/ai/")) return false;
  const method = req.method ?? "GET";
  try {
    // AI 用户（「泡泡 AI 助手」）入口状态：登录后就能拉，AI 不可用时也返回 200 +
    // available:false（不能 503，否则前端拿不到「隐藏入口」的结论）。
    if (pathname === "/api/ai/user/status" && method === "GET") {
      try {
        json(res, 200, getAiUserStatus(db, userId));
      } catch {
        // 状态接口永远不 500：异常时按「入口不可用」降级。
        json(res, 200, {
          available: false,
          userId: AI_ASSISTANT_USER_ID,
          name: AI_ASSISTANT_NAME,
          avatarColor: AI_ASSISTANT_AVATAR_COLOR,
          bio: AI_ASSISTANT_BIO,
          conversationId: null,
          quota: {
            chat: { used: 0, limit: 0, remaining: 0, unlimited: false },
            query: { used: 0, limit: 0, remaining: 0, unlimited: false },
            resetAt: aiUsageResetAt(),
          },
          byok: false,
          isAdmin: false,
          local: { enabled: false, model: null },
        });
      }
      return true;
    }

    // 本地小模型：服务端只存「是否启用 + 模型名」，地址 / Key 永远留在用户浏览器。
    if (pathname === "/api/ai/user/local-mode" && method === "PUT") {
      const body = await readBody(req);
      if (typeof body.enabled !== "boolean") {
        throw new AppError(400, "enabled 需要布尔值");
      }
      const model = typeof body.model === "string" ? body.model.trim() : "";
      if (model && !/^[A-Za-z0-9._:/-]{1,80}$/.test(model)) {
        throw new AppError(400, "模型名不合法（只支持字母、数字和 . _ : / -）");
      }
      // 停用时 model 可留空（保留上次值）；启用时必须能确定一个模型名。
      if (body.enabled && !model && !getUserLocalModel(db, userId).model) {
        throw new AppError(400, "请填写本地模型名");
      }
      json(
        res,
        200,
        setUserLocalModel(db, userId, { enabled: body.enabled, model }),
      );
      return true;
    }

    // 浏览器直连本地模型推理完成后的回传口：只接受自己、仍在等待的 requestId。
    if (pathname === "/api/ai/user/local-reply" && method === "POST") {
      const body = await readBody(req);
      const requestId = String(body.requestId ?? "").trim();
      if (!requestId) throw new AppError(400, "缺少 requestId");
      // 设备明确报错（没配置本地模型 / 本地服务失败）：不消耗 requestId，
      // 服务端按「还有没有别的设备 / 要不要回落」决定，全部报错时立刻回落。
      const errorText = typeof body.error === "string" ? body.error.trim() : "";
      if (errorText) {
        const status = realtime.resolveLocalReply(userId, requestId, null);
        if (status === "not-owner") throw new AppError(404, "请求不存在");
        if (status === "not-found") throw new AppError(409, "请求已过期或已处理");
        json(res, 200, { ok: true });
        return true;
      }
      const text = typeof body.text === "string" ? body.text.trim() : "";
      if (!text) throw new AppError(400, "缺少回复内容");
      if (Array.from(text).length > 2000) {
        throw new AppError(400, "回复最多 2000 字");
      }
      const status = realtime.resolveLocalReply(userId, requestId, text);
      if (status === "not-owner") throw new AppError(404, "请求不存在");
      if (status === "not-found") throw new AppError(409, "请求已过期或已处理");
      json(res, 200, { ok: true });
      return true;
    }

    if (pathname === "/api/ai/status" && method === "GET") {
      ensureUserAiSchema(db);
      const own = getUserAiConfigPublic(db, userId);
      // 非 admin 即使平台配了付费 key 也不共享：available 要把「自己配了」算进去，
      // 还要算「免费公共端点池」兜底（getAiConfig 在没配 key 时会回落免费池）。
      const provider = resolveAiProvider(db, userId);
      const sharedAvailable = provider?.source === "shared" && provider.free !== true;
      json(res, 200, {
        available: provider !== null,
        sharedAvailable,
        provider: provider?.source === "own" ? "own" : sharedAvailable ? "shared" : "none",
        own,
      });
      return true;
    }

    // 自己的 API 配置：GET / PUT / DELETE / test 都不依赖平台 key。
    if (pathname === "/api/ai/config" && method === "GET") {
      ensureUserAiSchema(db);
      const provider = resolveAiProvider(db, userId);
      json(res, 200, {
        own: getUserAiConfigPublic(db, userId),
        sharedAvailable: provider?.source === "shared" && provider.free !== true,
        available: hasUsableAi(db, userId),
      });
      return true;
    }

    if (pathname === "/api/ai/config" && method === "PUT") {
      const body = await readBody(req);
      const endpoint = await validateEndpoint(
        String(body.baseUrl ?? ""),
        String(body.model ?? ""),
      );
      // 修改地址/模型时可以不重填 Key：留空就沿用已保存的那一份。
      const typedKey = typeof body.apiKey === "string" ? body.apiKey.trim() : "";
      const savedConfig = getUserAiConfig(db, userId);
      const apiKey = typedKey
        ? validateApiKey(typedKey)
        : savedConfig
          ? savedConfig.apiKey
          : validateApiKey("");
      const own = saveUserAiConfig(db, userId, {
        baseUrl: endpoint.baseUrl,
        model: endpoint.model,
        apiKey,
      });
      json(res, 200, { own, sharedAvailable: false, available: true });
      return true;
    }

    if (pathname === "/api/ai/config" && method === "DELETE") {
      clearUserAiConfig(db, userId);
      const provider = resolveAiProvider(db, userId);
      json(res, 200, {
        own: getUserAiConfigPublic(db, userId),
        sharedAvailable: provider?.source === "shared" && provider.free !== true,
        available: hasUsableAi(db, userId),
      });
      return true;
    }

    if (pathname === "/api/ai/config/test" && method === "POST") {
      const body = await readBody(req);
      if (!allowTest(userId)) throw new AppError(429, "测试太频繁了，歇一分钟再试");
      // 没填 key 就用已保存的那一份：方便「我只想确认保存的还能不能用」。
      const typedKey = typeof body.apiKey === "string" ? body.apiKey.trim() : "";
      let apiKey = typedKey;
      let baseUrl = String(body.baseUrl ?? "").trim();
      let model = String(body.model ?? "").trim();
      if (!apiKey || !baseUrl || !model) {
        const saved = getUserAiConfig(db, userId);
        if (!saved) throw new AppError(400, "请先填写 API Key、地址和模型名");
        apiKey = apiKey || saved.apiKey;
        baseUrl = baseUrl || saved.baseUrl;
        model = model || saved.model;
      }
      const endpoint = await validateEndpoint(baseUrl, model);
      const key = validateApiKey(apiKey);
      try {
        const reply = await complete(
          [
            { role: "system", content: "你是连通性测试助手。" },
            { role: "user", content: "只回复两个字：在的" },
          ],
          { maxTokens: 8, temperature: 0, timeoutMs: 20_000 },
          { apiKey: key, baseUrl: endpoint.baseUrl, model: endpoint.model },
        );
        json(res, 200, { ok: true, model: endpoint.model, sample: reply.slice(0, 40) });
      } catch (error) {
        const message =
          error instanceof AiError
            ? error.status === 504
              ? "连接超时：检查 API 地址和网络"
              : "连接失败：检查 API Key、模型名和接口地址"
            : "连接失败，请检查配置";
        json(res, 200, { ok: false, model: endpoint.model, error: message });
      }
      return true;
    }

    ensureAiSchema(db);

    if (pathname === "/api/ai/compose" && method === "POST") {
      // 帮写必须真的能调模型（自己的 Key，或平台额度允许兜底）；没接入就 503 引导去接。
      // 自动回复 / 接管等设置接口不在这里拦：它们要能打开、保存（BYOK 表单就在弹窗里）。
      if (!hasUsableAi(db, userId)) {
        json(res, 503, {
          error:
            "还没有可用的 AI：请先接入你自己的 API Key —— 打开「泡泡 AI 助手」会话，点右上角「接入自己的 API」（或单聊 ⋯ → AI 自动回复 →「我的 API」）。",
        });
        return true;
      }
      const body = await readBody(req);
      const conversationId = String(body.conversationId ?? "").trim();
      const mode = String(body.mode ?? "").trim() as ComposeMode;
      if (!conversationId) throw new AppError(400, "缺少会话 id");
      if (!COMPOSE_MODES.includes(mode)) throw new AppError(400, "不支持的 AI 动作");
      if (!isMember(db, conversationId, userId)) {
        throw new AppError(403, "你不在这个会话里");
      }
      if (!allowCompose(userId)) {
        throw new AppError(429, "AI 用得有点频繁，歇一分钟再试");
      }
      const draft = typeof body.draft === "string" ? body.draft : undefined;
      const result = await composeMessages(db, userId, conversationId, mode, draft);
      // AI 帮写 / 润色 / 翻译成功一次 +2 币（每天 1 次）；发放失败不影响 AI 结果。
      grantCoinsSafe(db, realtime, userId, "ai_compose", {
        detail: "用 AI 帮写了一次",
      });
      json(res, 200, result);
      return true;
    }

    if (pathname === "/api/ai/auto-reply" && method === "GET") {
      const conversationId = url.searchParams.get("conversationId") ?? "";
      if (!conversationId) throw new AppError(400, "缺少会话 id");
      if (!isMember(db, conversationId, userId)) {
        throw new AppError(403, "你不在这个会话里");
      }
      json(res, 200, {
        ...getAutoReplySettings(db, userId, conversationId),
        leaveStatus: getLeaveStatus(db, userId),
        takeoverUntil: getTakeoverUntil(db, userId, conversationId),
        available: true,
      });
      return true;
    }

    if (pathname === "/api/ai/auto-reply" && method === "PUT") {
      const body = await readBody(req);
      const conversationId = String(body.conversationId ?? "").trim();
      if (!conversationId) throw new AppError(400, "缺少会话 id");
      if (!isMember(db, conversationId, userId)) {
        throw new AppError(403, "你不在这个会话里");
      }
      const patch: {
        enabled?: boolean;
        tone?: string;
        fallback?: string;
        retort?: string;
        provoke?: boolean;
      } = {};
      if (typeof body.enabled === "boolean") patch.enabled = body.enabled;
      if (typeof body.tone === "string") patch.tone = body.tone;
      if (typeof body.fallback === "string") patch.fallback = body.fallback;
      if (typeof body.retort === "string") patch.retort = body.retort;
      if (typeof body.provoke === "boolean") patch.provoke = body.provoke;
      // 没能力还开启自动回复没有意义：直接提示去接 API。
      if (patch.enabled === true && !hasUsableAi(db, userId)) {
        throw new AppError(
          400,
          "请先接入你自己的 API Key：打开「泡泡 AI 助手」会话，点右上角「接入自己的 API」。",
        );
      }
      const settings = saveAutoReplySettings(db, userId, conversationId, patch as any);
      // 离开状态是「用户级」的，不跟会话绑定；一起带上来省一次请求。
      const leaveStatus =
        typeof body.leaveStatusText === "string"
          ? saveLeaveStatus(db, userId, body.leaveStatusText)
          : getLeaveStatus(db, userId);
      json(res, 200, { ...settings, leaveStatus, available: true });
      return true;
    }

    if (pathname === "/api/ai/takeover" && method === "POST") {
      const body = await readBody(req);
      const conversationId = String(body.conversationId ?? "").trim();
      if (!conversationId) throw new AppError(400, "缺少会话 id");
      if (!hasUsableAi(db, userId)) {
        throw new AppError(
          400,
          "请先接入你自己的 API Key：打开「泡泡 AI 助手」会话，点右上角「接入自己的 API」。",
        );
      }
      const minutes = body.minutes === null ? null : Number(body.minutes ?? 30);
      const until = setTakeover(
        db,
        userId,
        conversationId,
        Number.isFinite(minutes) ? Number(minutes) : 30,
      );
      // 默认顺手回击对方最近一条骂人消息，不用等对方再发。
      if (body.replyNow !== false) {
        realtime.aiAutoReply.retaliate(userId, conversationId);
      }
      json(res, 200, { takeoverUntil: until });
      return true;
    }

    if (pathname === "/api/ai/takeover" && method === "DELETE") {
      const conversationId = url.searchParams.get("conversationId") ?? "";
      if (!conversationId) throw new AppError(400, "缺少会话 id");
      setTakeover(db, userId, conversationId, null);
      json(res, 200, { takeoverUntil: 0 });
      return true;
    }

    if (pathname === "/api/ai/replies" && method === "GET") {
      const conversationId = url.searchParams.get("conversationId") ?? "";
      if (!conversationId) throw new AppError(400, "缺少会话 id");
      if (!isMember(db, conversationId, userId)) {
        throw new AppError(403, "你不在这个会话里");
      }
      json(res, 200, {
        messageIds: listAiReplyMessageIds(db, userId, conversationId),
      });
      return true;
    }

    // 消息翻译：把一段文字翻成目标语言（auto = 中文⇄其它）。不落库、不依赖会话。
    if (pathname === "/api/ai/message/translate" && method === "POST") {
      if (!allowTranslate(userId)) {
        throw new AppError(429, "翻译用得有点频繁，歇一分钟再试");
      }
      const body = await readBody(req);
      const text = String(body.text ?? "").trim();
      if (!text) throw new AppError(400, "没有可翻译的内容");
      if (Array.from(text).length > 5000) throw new AppError(400, "内容太长了");
      const target = normalizeTranslateTarget(body.target);
      // 没有可用 AI 时 translateText 里的 completeForUser 会抛 503，这里交给 catch 统一处理。
      const result = await translateText(db, userId, text, target);
      json(res, 200, result);
      return true;
    }

    // 3D 桌宠闲聊：本地命令没命中时，前端把整句转到这里，回一句短的、偶尔反问。
    if (pathname === "/api/ai/pet/chat" && method === "POST") {
      if (!allowPetChat(userId)) {
        throw new AppError(429, "聊得有点快，歇一分钟再聊");
      }
      const body = await readBody(req);
      const reply = await answerPetChat(db, userId, {
        text: typeof body.text === "string" ? body.text : "",
        history: Array.isArray(body.history)
          ? (body.history as Array<{ role: "user" | "assistant"; content: string }>)
          : undefined,
        character:
          body.character && typeof body.character === "object"
            ? { slug: String((body.character as { slug?: unknown }).slug ?? "") }
            : undefined,
      });
      json(res, 200, { reply });
      return true;
    }

    // 宠物精灵问答：文字 + 照片（base64 data URL）+ 文档（前端已提取文字）。
    if (pathname === "/api/ai/pet/ask" && method === "POST") {
      if (!allowPetAsk(userId)) {
        throw new AppError(429, "问得有点快，歇一分钟再问我吧");
      }
      const body = await readBody(req);
      const text = typeof body.text === "string" ? body.text : "";
      const image = typeof body.image === "string" ? body.image : undefined;
      const docName = typeof body.docName === "string" ? body.docName.trim() : undefined;
      const docText = typeof body.docText === "string" ? body.docText : undefined;
      const answer = await answerPetQuestion(db, userId, { text, image, docName, docText });
      json(res, 200, { answer });
      return true;
    }

    json(res, 404, { error: "接口不存在" });
    return true;
  } catch (error) {
    if (error instanceof AiError) {
      json(res, error.status, { error: error.message });
      return true;
    }
    throw error;
  }
}
