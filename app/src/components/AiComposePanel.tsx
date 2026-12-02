/**
 * AI 帮写面板：停在输入框上方的一层工具条。
 *
 * 交互原则（和效果预览一致）：
 * - 只把结果写回输入框草稿，不直接发送；
 * - 模型读的是当前会话最近的文本消息；
 * - 失败时给出可重试的错误，不假装成功。
 */
import { useEffect, useRef, useState } from "react";
import { Icon } from "./Icon";
import {
  aiCompose,
  type AiCandidate,
  type AiComposeMode,
  type AiComposeResult,
} from "../ai.ts";

type Props = {
  conversationId: string;
  peerName: string;
  draft: string;
  onFill: (text: string) => void;
  onClose: () => void;
  onNotice: (text: string) => void;
};

type PanelState = "tools" | "loading" | "replies" | "polish";

const TOOLS: Array<{
  mode: AiComposeMode;
  label: string;
  hint: string;
  icon: "message" | "brush" | "minus" | "globe";
}> = [
  { mode: "reply", label: "帮我回复", hint: "读上下文，给 3 条候选", icon: "message" },
  { mode: "polish", label: "润色一下", hint: "更自然，不做作", icon: "brush" },
  { mode: "shorten", label: "换成更短", hint: "压成一句话", icon: "minus" },
  { mode: "translate", label: "翻译成英文", hint: "保留语气", icon: "globe" },
];

const MODE_TITLE: Record<AiComposeMode, string> = {
  reply: "帮我回复",
  polish: "润色一下",
  shorten: "换成更短",
  translate: "翻译成英文",
};

const LOADING_TEXT: Record<AiComposeMode, string> = {
  reply: "正在读你和",
  polish: "正在润色输入框里的草稿…",
  shorten: "正在把草稿压短…",
  translate: "正在翻译成英文…",
};

export function AiComposePanel({
  conversationId,
  peerName,
  draft,
  onFill,
  onClose,
  onNotice,
}: Props) {
  const [state, setState] = useState<PanelState>("tools");
  const [mode, setMode] = useState<AiComposeMode>("reply");
  const [result, setResult] = useState<AiComposeResult | null>(null);
  const [error, setError] = useState("");
  const aliveRef = useRef(true);
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  // Esc 关面板：KEYBOARD_SPEC 的分层 Esc 里，输入框上方的 AI 帮写是当前最上层，
  // 先关它，不应该把 Esc 继续交给「清空输入框 / 返回会话列表」。
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    };
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("keydown", onKey, true);
    };
  }, [onClose]);

  const run = async (nextMode: AiComposeMode) => {
    setMode(nextMode);
    setError("");
    setState("loading");
    try {
      const next = await aiCompose(conversationId, nextMode, draft);
      if (!aliveRef.current) return;
      setResult(next);
      setState(nextMode === "reply" ? "replies" : "polish");
    } catch (caught) {
      if (!aliveRef.current) return;
      setState("tools");
      setError(caught instanceof Error ? caught.message : "AI 暂时用不了，稍后再试");
    }
  };

  const fill = (text: string) => {
    const value = text.trim();
    if (!value) return;
    onFill(value);
    onNotice("已填入输入框，发送前可以继续改");
  };

  const backToTools = () => {
    setState("tools");
    setError("");
  };

  return (
    <div
      className="ai-compose-panel"
      data-testid="ai-compose-panel"
      data-state={state}
      role="dialog"
      aria-label="AI 帮写"
      ref={panelRef}
    >
      <div className="ai-compose-head">
        <span className="ai-compose-mark" aria-hidden="true">
          <Icon name="spark" size={14} />
        </span>
        <div className="ai-compose-title">
          <b>AI 帮写</b>
          <small>基于你和{peerName}最近的消息 · 结果只填进输入框</small>
        </div>
        <button
          type="button"
          className="ai-compose-x"
          aria-label="收起 AI 帮写"
          title="收起 AI 帮写"
          onClick={onClose}
        >
          <Icon name="close" size={13} />
        </button>
      </div>

      <div className="ai-compose-body">
        {state === "tools" && (
          <>
            <div className="ai-compose-tools">
              {TOOLS.map((tool) => (
                <button
                  key={tool.mode}
                  type="button"
                  className="ai-tool"
                  data-mode={tool.mode}
                  onClick={() => void run(tool.mode)}
                >
                  <span className="ai-tool-icon">
                    <Icon name={tool.icon} size={14} />
                  </span>
                  <span className="ai-tool-text">
                    <b>{tool.label}</b>
                    <small>{tool.hint}</small>
                  </span>
                </button>
              ))}
            </div>
            {error && (
              <p className="ai-compose-error" role="alert" data-testid="ai-compose-error">
                {error}
              </p>
            )}
            <div className="ai-compose-foot">
              <span className="ai-compose-privacy">
                <Icon name="lock" size={11} /> 只读这段聊天；内容会发给 AI 服务商；不会自动发送
              </span>
              <span className="ai-compose-demo">AI 生成内容可能不准确</span>
            </div>
          </>
        )}

        {state === "loading" && (
          <>
            <div className="ai-compose-loading">
              <span className="ai-compose-pulse" aria-hidden="true" />
              <div>
                <b>
                  {LOADING_TEXT[mode]}
                  {mode === "reply" ? `${peerName}的聊天…` : ""}
                </b>
                <small>通常几秒，最多 40 秒</small>
              </div>
            </div>
            <div className="ai-compose-skel" aria-hidden="true">
              <i style={{ width: "86%" }} />
              <i style={{ width: "58%" }} />
            </div>
          </>
        )}

        {state === "replies" && result && (
          <>
            <div className="ai-compose-subhead">
              <button
                type="button"
                className="ai-compose-back"
                onClick={backToTools}
                aria-label="返回"
                title="返回"
              >
                <Icon name="back" size={12} />
              </button>
              <b>帮我回复</b>
              <small>点一条填入输入框</small>
            </div>
            <div className="ai-compose-candidates">
              {(result.candidates ?? []).map((candidate: AiCandidate, index) => (
                <button
                  key={`${candidate.tone}-${index}`}
                  type="button"
                  className="ai-candidate"
                  onClick={() => fill(candidate.text)}
                >
                  <span className="ai-candidate-tone">{candidate.tone}</span>
                  <span className="ai-candidate-text">{candidate.text}</span>
                </button>
              ))}
            </div>
            <div className="ai-compose-foot">
              <button
                type="button"
                className="ai-compose-again"
                onClick={() => void run("reply")}
              >
                换一批
              </button>
              <span className="ai-compose-privacy">
                <Icon name="lock" size={11} />
                {result.contextCount} 条上下文 · 不会自动发送
              </span>
            </div>
          </>
        )}

        {state === "polish" && result && (
          <>
            <div className="ai-compose-subhead">
              <button
                type="button"
                className="ai-compose-back"
                onClick={backToTools}
                aria-label="返回"
                title="返回"
              >
                <Icon name="back" size={12} />
              </button>
              <b>{MODE_TITLE[mode]}</b>
              <small>意思不变，更自然</small>
            </div>
            <div className="ai-compose-diff">
              <div className="ai-diff-original">
                <span className="ai-diff-label">输入框里的原文</span>
                <p>{result.original ?? draft}</p>
              </div>
              <div className="ai-diff-result">
                <span className="ai-diff-label">
                  {mode === "translate" ? "英文版" : mode === "shorten" ? "更短" : "润色后"}
                </span>
                <p>{result.text}</p>
              </div>
            </div>
            <div className="ai-compose-foot ai-compose-foot-end">
              <button
                type="button"
                className="ai-compose-again"
                onClick={() => void run(mode)}
              >
                换一个
              </button>
              <button
                type="button"
                className="ai-compose-apply"
                onClick={() => fill(result.text ?? "")}
              >
                填入输入框
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
