/**
 * 「安装到桌面 / 主屏幕」入口。
 *
 * - 登录页（variant="auth"）：登录卡片底部的一行快捷入口，没装过的人一眼能看到；
 * - 设置页（variant="settings"）：账号与设置里的「安装到桌面 / 手机」一行。
 *
 * 点击行为取决于浏览器：
 * - 支持 beforeinstallprompt（Chrome / Edge / Samsung Internet）→ 直接弹系统安装框；
 * - 不支持（Safari、iOS、微信内置浏览器、桌面 Firefox）→ 弹出分步指引。
 * 已经装过（独立窗口运行 / 本机装过 / 本次会话刚装好）时按钮变成「已安装」。
 */
import {
  Suspense,
  lazy,
  useState,
  useSyncExternalStore,
} from "react";
import { useDevice } from "../hooks/useDevice";
import {
  getInstallState,
  promptInstall,
  subscribeInstall,
} from "../install.ts";
import { buildInstallGuide } from "../installGuide.ts";
import { Icon } from "./Icon";

const InstallGuideModal = lazy(() => import("./InstallGuide"));

type Props = {
  variant: "auth" | "settings";
  /** 设置页里装好后用 toast 说一声；登录页靠按钮状态变化反馈即可。 */
  onNotice?: (text: string) => void;
};

function useInstallState() {
  return useSyncExternalStore(subscribeInstall, getInstallState, getInstallState);
}

export function InstallShortcut({ variant, onNotice }: Props) {
  const device = useDevice();
  const install = useInstallState();
  const [guideOpen, setGuideOpen] = useState(false);

  // Electron 桌面版本身就是装好的 App，不需要「安装网页」。
  if (device.electron) return null;

  const guide = buildInstallGuide({
    platform: device.platform,
    browser: device.browser,
    wechat: device.wechat || device.browser === "wechat",
    inapp: device.browser === "inapp",
  });
  // 浏览器又给出安装事件，说明之前装过但已经卸载了：以「可安装」为准。
  const installed =
    device.runtime === "standalone" ||
    (install.installed && !install.promptReady);

  const start = async (): Promise<void> => {
    if (installed) return;
    const outcome = await promptInstall();
    if (outcome === "accepted") {
      onNotice?.(`已加入${guide.target}，下次点Paopao 图标直接打开`);
      return;
    }
    // 用户主动取消系统安装框时不打扰，也不算失败。
    if (outcome === "dismissed") return;
    setGuideOpen(true);
  };

  const modal = guideOpen ? (
    <Suspense fallback={null}>
      <InstallGuideModal
        open={guideOpen}
        guide={guide}
        deviceLabel={device.label}
        onClose={() => setGuideOpen(false)}
      />
    </Suspense>
  ) : null;

  if (variant === "settings") {
    return (
      <>
        <section className="settings-group install-settings" data-testid="install-settings">
          <div className="settings-row">
            <span className="settings-icon">
              <Icon name={installed ? "check" : "download"} size={17} />
            </span>
            <div>
              <b>安装到{guide.target}</b>
              <small>
                {installed
                  ? `已安装，可从${guide.target}的Paopao 图标直接打开`
                  : `${guide.hint}${install.promptReady ? "" : " · 按步骤操作"}`}
              </small>
            </div>
            <button
              type="button"
              className="ghost-btn compact"
              onClick={() => void start()}
              disabled={installed}
              data-testid="install-entry"
              data-prompt-ready={install.promptReady ? "true" : "false"}
              aria-label={installed ? `已安装到${guide.target}` : `安装到${guide.target}`}
            >
              {installed ? "已安装" : install.promptReady ? "一键安装" : "安装"}
            </button>
          </div>
        </section>
        {modal}
      </>
    );
  }

  return (
    <>
      <div className="auth-install">
        <button
          type="button"
          className={`install-shortcut${installed ? " installed" : ""}`}
          onClick={() => void start()}
          disabled={installed}
          data-testid="install-entry"
          data-prompt-ready={install.promptReady ? "true" : "false"}
          aria-label={installed ? `已安装到${guide.target}` : `安装到${guide.target}`}
        >
          <span className="install-shortcut-icon" aria-hidden="true">
            <Icon name={installed ? "check" : "download"} size={16} />
          </span>
          <span className="install-shortcut-copy">
            <b>{installed ? `已安装到${guide.target}` : `安装到${guide.target}`}</b>
            <small>
              {installed
                ? `从${guide.target}的Paopao 图标直接打开`
                : guide.hint}
            </small>
          </span>
          {!installed && (
            <Icon name="chevronRight" size={15} className="install-shortcut-arrow" />
          )}
        </button>
      </div>
      {modal}
    </>
  );
}
