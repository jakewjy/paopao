import { useEffect, useMemo, useRef, useState } from "react";
import type { MiniGameDefinition, MiniGameId } from "../../../../shared/miniapps.ts";
import {
  MINI_GAME_DESCRIBE_EXAMPLES,
  describeMiniGames,
  miniGameById,
  type MiniGameSearchHit,
} from "../../../../shared/gameSearch.ts";
import { Icon } from "../Icon.tsx";
import { Modal } from "../Modal.tsx";
import { MiniGameCover } from "./MiniGameArt.tsx";
import "./describe-game-search.css";

/**
 * 「描述找游戏」弹窗：用户不用记游戏名，说一句话（"想和朋友联机下棋"）
 * 就能被识别成具体的小游戏。识别逻辑在 shared/gameSearch.ts，纯本地、即时出结果。
 */
export function DescribeGameSearch({
  open,
  onClose,
  onOpenGame,
  allowedIds,
}: {
  open: boolean;
  onClose: () => void;
  onOpenGame: (gameId: MiniGameId) => void;
  /** 当前设备可玩的游戏（手机端不含「仅电脑」的麻将）。 */
  allowedIds?: readonly MiniGameId[];
}) {
  const [text, setText] = useState("");
  /** 输入防抖后的文本：键盘输入时不要每敲一个字都重排结果。 */
  const [settled, setSettled] = useState("");
  const areaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => setSettled(text.trim()), 160);
    return () => window.clearTimeout(timer);
  }, [open, text]);

  // 重新打开时把焦点放回输入框；Modal 自己的焦点管理会先跑，这里补一帧。
  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => areaRef.current?.focus(), 60);
    return () => window.clearTimeout(timer);
  }, [open]);

  const suggestions = useMemo(() => {
    const list: Array<{ hit: MiniGameSearchHit; game: MiniGameDefinition }> = [];
    for (const hit of describeMiniGames(settled, { limit: 6, allowedIds })) {
      const game = miniGameById(hit.gameId);
      if (game) list.push({ hit, game });
    }
    return list;
  }, [settled, allowedIds]);

  const usedText = settled.length > 0;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="描述找游戏"
      subtitle="说一句你想玩什么样的，我来猜是哪一款"
      width="md"
      footer={
        <button className="primary-btn" onClick={onClose}>
          知道了
        </button>
      }
    >
      <div className="mini-describe" data-testid="mini-describe">
        <label className="mini-describe-field">
          <span className="mini-describe-label">你想玩什么样的？</span>
          <textarea
            ref={areaRef}
            data-testid="mini-describe-input"
            className="mini-describe-input"
            value={text}
            rows={3}
            maxLength={120}
            placeholder="例如：想和朋友一起联机下棋、一个人解压的消除游戏、几分钟一局的怀旧小游戏…"
            aria-label="描述你想玩的游戏"
            onChange={(event) => setText(event.target.value)}
          />
        </label>

        <div className="mini-describe-examples" aria-label="试试这些说法">
          {MINI_GAME_DESCRIBE_EXAMPLES.map((example, index) => (
            <button
              key={example}
              className="mini-describe-example"
              data-testid={`mini-describe-example-${index}`}
              onClick={() => setText(example)}
              type="button"
            >
              {example}
            </button>
          ))}
        </div>

        {usedText && suggestions.length === 0 ? (
          <div className="mini-describe-empty" data-testid="mini-describe-empty">
            <b>这句还没太听懂…</b>
            <p>
              换个说法试试：说说「几个人玩」「想联机还是自己玩」「是下棋、消除、画画还是打怪」，
              或者直接点上面的示例。也可以回搜索框输入游戏名字。
            </p>
          </div>
        ) : null}

        {suggestions.length > 0 ? (
          <div className="mini-describe-results" data-testid="mini-describe-results">
            <header className="mini-describe-head">
              <b>我猜你想玩</b>
              <small>{suggestions.length} 款</small>
            </header>
            {suggestions.map(({ hit, game }) => (
              <button
                key={game.id}
                className="mini-describe-hit"
                data-testid={`mini-describe-hit-${game.id}`}
                onClick={() => onOpenGame(game.id)}
                type="button"
              >
                <span className="mini-describe-cover">
                  <MiniGameCover game={game} size="mini" />
                </span>
                <span className="mini-describe-main">
                  <span className="mini-describe-name">
                    <b>{game.name}</b>
                    <em>{game.en}</em>
                  </span>
                  <span className="mini-describe-tagline">{game.tagline}</span>
                  <span className="mini-describe-reasons">
                    因为：
                    {hit.reasons.map((reason) => (
                      <i key={reason}>{reason}</i>
                    ))}
                  </span>
                </span>
                <span className="mini-describe-play" aria-hidden="true">
                  <Icon name="play" size={14} />
                </span>
              </button>
            ))}
          </div>
        ) : null}

        {!usedText ? (
          <p className="mini-describe-tip">
            随便说说就行，比如「不想动脑、几分钟一局」「能和朋友一起玩的热闹局」；说得越具体，猜得越准。
          </p>
        ) : null}
      </div>
    </Modal>
  );
}
