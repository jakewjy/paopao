/** 启动/加载全屏提示：登录页之后、聊天主界面之前，以及懒加载主包时使用。 */
export function BootScreen() {
  return (
    <div className="boot-screen">
      <span className="brand-mark large" aria-hidden="true">
        <i />
        <i />
      </span>
      <h1>paoapo</h1>
      <p>正在连接你们的聊天…</p>
      <span className="boot-dots">
        <i />
        <i />
        <i />
      </span>
    </div>
  );
}
