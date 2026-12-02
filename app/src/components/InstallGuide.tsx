/**
 * 安装步骤弹窗：浏览器没有给「一键安装」时，告诉用户去哪个菜单点。
 *
 * 单独拆成懒加载组件：登录页首屏只需要一个安装按钮，弹窗和 Modal 的代码
 * 等用户真的点开时再下载，别拖慢弱网下的首屏。
 */
import { Icon } from "./Icon";
import { Modal } from "./Modal";
import type { InstallGuide as Guide } from "../installGuide";

type Props = {
  open: boolean;
  guide: Guide;
  /** 「iPhone · Safari」这类设备名，让用户确认自己看的是对的指引。 */
  deviceLabel: string;
  onClose: () => void;
};

export default function InstallGuideModal({
  open,
  guide,
  deviceLabel,
  onClose,
}: Props) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`安装到${guide.target}`}
      subtitle={`${deviceLabel} 不会自动安装，按下面 ${guide.steps.length} 步操作。`}
      width="sm"
      footer={
        <button className="primary-btn full" onClick={onClose}>
          知道了
        </button>
      }
    >
      <div className="install-guide" data-testid="install-guide">
        <ol className="install-guide-steps">
          {guide.steps.map((step, index) => (
            <li key={step} data-testid="install-guide-step">
              <span className="install-step-index" aria-hidden="true">
                {index + 1}
              </span>
              <span>{step}</span>
            </li>
          ))}
        </ol>
        <p className="install-guide-note">
          <Icon name="download" size={14} />
          装在{guide.target}上的paoapo 仍是网页版：登录状态、聊天记录和浏览器里完全一样；
          不想要了把图标删掉即可，不影响网页继续使用。
        </p>
        <p className="install-guide-note">
          <Icon name="spark" size={14} />
          如果浏览器地址栏右侧出现了安装图标，点它也能直接安装。
        </p>
        {guide.unsupported && (
          <p className="install-guide-note warn">
            当前浏览器不支持安装，换 Chrome、Edge 或 Safari 打开 paoapo就能装。
          </p>
        )}
      </div>
    </Modal>
  );
}
