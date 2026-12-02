/**
 * 键盘快捷键帮助面板（⌘ / 或 ?）。
 *
 * 内容直接来自 `app/src/shortcuts.ts` 的 SHORTCUTS，标题按「全局 / 会话列表 /
 * 输入与发送 / 搜索面板 / 弹窗与浮层」分组；改了快捷键只需要改注册表，
 * 帮助面板和设置页入口不会各说各的。
 */
import {
  SHORTCUT_GROUP_TITLES,
  SHORTCUTS,
  comboChips,
  isMacPlatform,
  type ShortcutScope,
} from "../shortcuts.ts";
import { Modal } from "./Modal";

type Props = {
  open: boolean;
  onClose: () => void;
};

export function ShortcutHelp({ open, onClose }: Props) {
  const mac = isMacPlatform();
  return (
    <Modal
      open={open}
      title="键盘快捷键"
      subtitle="不用鼠标也能聊完一整天"
      width="lg"
      onClose={onClose}
      footer={
        <div className="shortcut-foot">
          <span className="shortcut-foot-note">
            {mac ? "Windows / Linux 上把 ⌘ 换成 Ctrl" : "macOS 上对应组合使用 ⌘"}
          </span>
          <button className="primary-btn" type="button" onClick={onClose}>
            知道了
          </button>
        </div>
      }
    >
      <div className="shortcut-help" data-testid="shortcut-help">
        <div className="shortcut-basics" data-testid="shortcut-basics">
          <p>
            <b>新手先记两个就够：</b>
            {mac ? "⌘K" : "Ctrl K"} 搜索会话、好友、聊天记录或功能，<b>Esc</b>{" "}
            退回上一层。
          </p>
          <p>
            所有功能也都能用鼠标点，不用背快捷键；输入框里打字时只响应带
            {mac ? " ⌘ " : " Ctrl "}的组合，输入法选词中不会误触。
          </p>
        </div>
        <div className="shortcut-groups">
        {/*
          两列不是按顺序平分，而是按条目数配平（左 11 条、右 11 条），
          这样最常见的「全局」和「输入与发送」在左，「会话列表 / 搜索面板 / 弹窗」在右，
          一屏就能看完，不用滚。
        */}
        {(
          [
            ["global", "composer"],
            ["sidebar", "palette", "dialog"],
          ] as ShortcutScope[][]
        ).map((columnScopes, columnIndex) => (
          <div className="shortcut-column" key={columnIndex}>
            {columnScopes.map((scope) => {
              const items = SHORTCUTS.filter((shortcut) => shortcut.scope === scope);
              if (items.length === 0) return null;
              return (
                <section className="shortcut-group" key={scope}>
                  <h3>{SHORTCUT_GROUP_TITLES[scope]}</h3>
                  <div className="shortcut-rows">
                {items.map((shortcut) => (
                  <div
                    className="shortcut-row"
                    data-testid="shortcut-row"
                    data-scope={shortcut.scope}
                    key={`${shortcut.scope}-${shortcut.combo}-${shortcut.label}`}
                  >
                    <span className="shortcut-label">
                      {shortcut.label}
                      {shortcut.note && (
                        <small className="shortcut-note">{shortcut.note}</small>
                      )}
                    </span>
                    <span className="shortcut-keys">
                      {[shortcut.combo, ...(shortcut.alternates ?? [])].map(
                        (combo, comboIndex) => (
                          <span className="shortcut-combo" key={combo}>
                            {comboIndex > 0 && (
                              <span className="shortcut-or" aria-label="或">
                                或
                              </span>
                            )}
                            {comboChips(combo).map((text, index) => (
                              <kbd key={`${combo}-${index}`}>{text}</kbd>
                            ))}
                          </span>
                        ),
                      )}
                    </span>
                  </div>
                ))}
              </div>
                </section>
              );
            })}
          </div>
        ))}
        </div>
        <p className="shortcut-tip">
          会话列表里按 Tab 把焦点移到会话行，再用 ↑ / ↓ 选择、回车打开。
        </p>
      </div>
    </Modal>
  );
}
