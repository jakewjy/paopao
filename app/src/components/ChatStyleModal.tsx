import { useEffect, useRef, useState } from "react";
import {
  BUBBLE_EFFECTS,
  BUBBLE_PALETTES,
  BUBBLE_RADII,
  BUBBLE_SKINS,
  resetBubbleStyle,
  setBubbleStyle,
  useBubbleStyle,
  type BubbleStyle,
} from "../bubbleStyle";
import {
  chatBackgroundImageUrl,
  chatBackgroundLabel,
  useChatBackground,
} from "../chatBackground";
import { Icon } from "./Icon";
import { Modal } from "./Modal";

type Props = {
  open: boolean;
  onClose: () => void;
  /** 打开「聊天背景」面板（所有聊天的默认背景 + 相册图片）。 */
  onOpenChatBackground: () => void;
};

function StylePreview({ sheen }: { sheen: boolean }) {
  return (
    <div className="bs-preview" data-testid="bubble-style-preview">
      <div className="bs-preview-chat">
        <div className="message-row other">
          <div className="message-stack">
            <div className="message-bubble">
              <span className="message-text">到家了跟我说一声。</span>
              <time>22:41</time>
            </div>
          </div>
        </div>

        <div className="message-row own">
          <div className="message-stack">
            <div className="message-bubble bubble-art">
              <span className="message-text">到了，刚洗完澡。</span>
              <time>22:45</time>
              {sheen && <span className="bubble-sheen" aria-hidden="true" />}
            </div>
          </div>
        </div>

        <div className="message-row other">
          <div className="message-stack">
            <div className="message-bubble">
              <span className="message-text">明天想吃什么？</span>
            </div>
          </div>
        </div>

        <div className="message-row own">
          <div className="message-stack">
            <div className="message-bubble bubble-art media-bubble">
              <div className="voice-message">
                <span className="voice-play">
                  <Icon name="play" size={13} />
                </span>
                <span className="voice-wave" aria-hidden="true">
                  {Array.from({ length: 14 }).map((_, index) => (
                    <i key={index} className={index < 6 ? "active" : undefined} />
                  ))}
                </span>
                <span className="voice-duration">8″</span>
              </div>
              {sheen && <span className="bubble-sheen" aria-hidden="true" />}
            </div>
            <span className="message-status read">
              <Icon name="checks" size={12} />
              已读
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}

export function ChatStyleModal({ open, onClose, onOpenChatBackground }: Props) {
  const chatBackground = useChatBackground();
  const globalBackgroundLabel = chatBackgroundLabel(chatBackground, chatBackground.global);
  const globalBackgroundImage = chatBackgroundImageUrl(chatBackground, chatBackground.global);
  const style = useBubbleStyle();
  const [original, setOriginal] = useState<BubbleStyle | null>(null);
  const wasOpen = useRef(false);

  // 每次打开时记下当前样式，点「取消」可以完整还原。
  useEffect(() => {
    if (open && !wasOpen.current) {
      setOriginal(style);
    }
    wasOpen.current = open;
    // 只在 open 变化时快照，不跟随 style 变化，否则取消会还原到最新一次点击。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const patch = (next: Partial<BubbleStyle>) => setBubbleStyle(next);

  const handleCancel = () => {
    if (original) setBubbleStyle(original);
    onClose();
  };

  const activeSkin =
    BUBBLE_SKINS.find((item) => item.id === style.skin) ?? BUBBLE_SKINS[0];
  const activePalette =
    BUBBLE_PALETTES.find((item) => item.id === style.palette) ?? BUBBLE_PALETTES[0];

  const hint =
    style.skin === "classic"
      ? "经典气泡跟随当前主题的强调色"
      : `${activeSkin.label} · ${activePalette.label}色板 · ${activeSkin.paletteHint}`;

  // 「随机一只」：在拟物装扮里抽一个（不重复当前这只），给选择困难症用。
  const randomSkin = () => {
    const pool = BUBBLE_SKINS.filter(
      (item) => item.id !== "classic" && item.id !== style.skin,
    );
    const pick = pool[Math.floor(Math.random() * pool.length)];
    if (pick) patch({ skin: pick.id });
  };

  return (
    <Modal
      open={open}
      title="聊天样式"
      subtitle="挑一只小动物或小物件当你的气泡；只改变你发出的消息，对方看到的还是默认样式。"
      width="xl"
      onClose={handleCancel}
      footer={
        <div className="bs-foot">
          <button type="button" className="ghost-btn bs-reset" onClick={resetBubbleStyle}>
            恢复默认
          </button>
          <span className="bs-foot-hint">{hint}</span>
          <button type="button" className="ghost-btn" onClick={handleCancel}>
            取消
          </button>
          <button type="button" className="primary-btn bs-done" onClick={onClose}>
            完成
          </button>
        </div>
      }
    >
      <div className="bs-layout">
        <aside className="bs-side">
          <div className="bs-side-label">
            <span className="bs-live" />
            实时预览 · 苏晚
          </div>
          <StylePreview
            key={`${style.skin}-${style.palette}`}
            sheen={style.effect === "sheen"}
          />
          <p className="bs-side-hint">{activeSkin.hint}</p>
          <p className="bs-side-note">
            气泡只影响你的这一侧。想让对方也看到，需要双方确认后由 1.1 版本开放。
          </p>
        </aside>

        <div className="bs-controls">
          <section className="bs-group">
            <h3>
              材质
              <small>{BUBBLE_SKINS.length - 1} 款拟物气泡 · 全部纯 CSS</small>
              <button
                type="button"
                className="bs-shuffle"
                onClick={randomSkin}
                title="随机换一只"
              >
                <Icon name="dice" size={11} />
                随机
              </button>
            </h3>
            <div className="bs-mats">
              {BUBBLE_SKINS.map((skin) => {
                const active = style.skin === skin.id;
                return (
                  <button
                    key={skin.id}
                    type="button"
                    className={`bs-mat${active ? " is-on" : ""}`}
                    aria-pressed={active}
                    aria-label={`${skin.label}：${skin.hint}。${skin.paletteHint}`}
                    title={`${skin.hint}｜${skin.paletteHint}`}
                    onClick={() => patch({ skin: skin.id })}
                  >
                    <span className="bs-mat-viz" data-skin={skin.id} aria-hidden="true">
                      <span className="bs-mat-fill" />
                    </span>
                    <b>{skin.label}</b>
                    {active ? (
                      <span className="bs-mat-check">
                        <Icon name="check" size={10} />
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>
          </section>

          <section className="bs-group">
            <h3>
              颜色
              <small>色板会跟着材质自动调明暗</small>
            </h3>
            <div className="bs-palettes">
              {BUBBLE_PALETTES.map((palette) => {
                const active = style.palette === palette.id;
                return (
                  <button
                    key={palette.id}
                    type="button"
                    className={`bs-pal${active ? " is-on" : ""}`}
                    style={{ background: palette.chip }}
                    aria-label={palette.label}
                    aria-pressed={active}
                    title={palette.hint ?? palette.label}
                    onClick={() => patch({ palette: palette.id })}
                  >
                    {active ? <Icon name="check" size={12} /> : null}
                  </button>
                );
              })}
              <span className="bs-pal-hint">{activeSkin.paletteHint}</span>
            </div>
          </section>

          <div className="bs-pair">
            <section className="bs-group">
              <h3>圆角</h3>
              <div className="bs-seg">
                {BUBBLE_RADII.map((radius) => {
                  const active = style.radius === radius.id;
                  return (
                    <button
                      key={radius.id}
                      type="button"
                      className={`bs-seg-item${active ? " is-on" : ""}`}
                      aria-pressed={active}
                      onClick={() => patch({ radius: radius.id })}
                    >
                      <i style={{ borderRadius: radius.size }} />
                      {radius.label}
                    </button>
                  );
                })}
              </div>
            </section>

            <section className="bs-group">
              <h3>
                光效
                <small>动态</small>
              </h3>
              <div className="bs-seg">
                {BUBBLE_EFFECTS.map((effect) => {
                  const active = style.effect === effect.id;
                  return (
                    <button
                      key={effect.id}
                      type="button"
                      className={`bs-seg-item${active ? " is-on" : ""}`}
                      aria-pressed={active}
                      title={effect.hint}
                      onClick={() => patch({ effect: effect.id })}
                    >
                      <i className="bs-seg-dot" />
                      {effect.label}
                    </button>
                  );
                })}
              </div>
            </section>
          </div>

          <section className="bs-group">
            <h3>
              聊天背景
              <small>所有聊天的默认背景；也可以只给某个人单独换</small>
            </h3>
            <button
              type="button"
              className="bs-bg-open"
              data-testid="open-chat-background"
              onClick={onOpenChatBackground}
            >
              <span
                className={`cb-wall bs-bg-open-thumb${
                  chatBackground.global ? "" : " cb-wall-theme"
                }`}
                data-chatbg={
                  chatBackground.global?.kind === "preset"
                    ? chatBackground.global.preset
                    : chatBackground.global?.kind === "image"
                      ? "image"
                      : undefined
                }
                style={
                  globalBackgroundImage
                    ? { backgroundImage: `url("${globalBackgroundImage}")` }
                    : undefined
                }
              />
              <span className="bs-bg-open-text">
                <b>所有聊天 · {globalBackgroundLabel}</b>
                <small>聊天页右上角的「背景」按钮可以只改当前这个人</small>
              </span>
              <Icon name="chevronRight" size={16} />
            </button>
          </section>
        </div>
      </div>
    </Modal>
  );
}
