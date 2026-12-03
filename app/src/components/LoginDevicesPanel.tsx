/**
 * 「登录设备」面板：多设备同一账号的可见与可控入口。
 *
 * 两件事必须成立，否则「多设备」只是口号不是功能：
 * 1. 能看见：当前账号在哪些设备上登录着、哪台是本机、最近什么时候活跃；
 * 2. 能收回：丢手机 / 借别人电脑登录过，能只下线那一台，不影响自己手上的设备。
 *
 * 数据全部来自服务端（user_sessions 表），所以换设备打开看到的列表是一样的；
 * 服务端会把 IP 打码、不返回 User-Agent，前端拿不到也更不会不小心展示出去。
 */
import { useCallback, useEffect, useState } from "react";
import {
  listLoginSessions,
  revokeLoginSession,
  revokeOtherLoginSessions,
  type LoginSession,
} from "../api.ts";
import { Icon } from "./Icon";

type Props = {
  onNotice: (text: string) => void;
  /** 下线了当前这台设备：直接回登录页，而不是等下一次请求 401。 */
  onLoggedOut: () => void;
};

/** 相对时间：只求「大概多久前」，不追求精确到秒。 */
function relativeTime(at: number, now = Date.now()): string {
  const diff = Math.max(0, now - at);
  const minute = 60 * 1000;
  if (diff < minute) return "刚刚";
  if (diff < 60 * minute) return `${Math.floor(diff / minute)} 分钟前`;
  if (diff < 24 * 60 * minute) return `${Math.floor(diff / (60 * minute))} 小时前`;
  const days = Math.floor(diff / (24 * 60 * minute));
  if (days <= 7) return `${days} 天前`;
  return new Date(at).toLocaleDateString("zh-CN", {
    month: "numeric",
    day: "numeric",
  });
}

export function LoginDevicesPanel({ onNotice, onLoggedOut }: Props) {
  const [open, setOpen] = useState(false);
  const [sessions, setSessions] = useState<LoginSession[] | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [revokingOthers, setRevokingOthers] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const active = (sessions ?? []).filter((item) => !item.revoked);

  const load = useCallback(async () => {
    try {
      const result = await listLoginSessions();
      setSessions(result.sessions);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "读取登录设备失败");
    }
  }, []);

  // 打开面板时才拉：设置页一进来就请求一次没必要。
  useEffect(() => {
    if (!open) return;
    void load();
  }, [open, load]);

  const revoke = async (session: LoginSession) => {
    if (busyId) return;
    setBusyId(session.id);
    try {
      const result = await revokeLoginSession(session.id);
      if (result.current) {
        // 把自己下线了：清掉本地登录态，直接回登录页。
        onLoggedOut();
        return;
      }
      await load();
      onNotice(`已下线「${session.label}」`);
    } catch (err) {
      onNotice(err instanceof Error ? err.message : "下线失败，请稍后再试");
    } finally {
      setBusyId(null);
    }
  };

  const revokeOthers = async () => {
    if (revokingOthers) return;
    setRevokingOthers(true);
    try {
      const result = await revokeOtherLoginSessions();
      await load();
      onNotice(
        result.revoked > 0
          ? `已下线其它 ${result.revoked} 台设备`
          : "没有其它在线设备",
      );
    } catch (err) {
      onNotice(err instanceof Error ? err.message : "操作失败，请稍后再试");
    } finally {
      setRevokingOthers(false);
    }
  };

  const summary = (() => {
    if (!sessions) return "查看当前账号登录了哪些设备";
    if (active.length <= 1) return "只有本机在线";
    return `${active.length} 台设备在线`;
  })();

  return (
    <section className="settings-group login-devices">
      <div className="settings-row">
        <span className="settings-icon">
          <Icon name="smartphone" size={17} />
        </span>
        <div>
          <b>登录设备</b>
          <small>{summary}</small>
        </div>
        <button
          className="ghost-btn compact"
          onClick={() => setOpen((value) => !value)}
          aria-expanded={open}
        >
          {open ? "收起" : "管理"}
        </button>
      </div>

      {open && (
        <div className="login-devices-body">
          {error && <div className="form-error">{error}</div>}
          {!sessions && !error && (
            <p className="security-note">正在读取登录设备…</p>
          )}
          {sessions && active.length === 0 && (
            <p className="security-note">没有在线设备</p>
          )}
          {active.map((session) => (
            <div className="login-device" key={session.id}>
              <div className="login-device-text">
                <b>
                  {session.label}
                  {session.current && (
                    <span className="login-device-tag">本机</span>
                  )}
                </b>
                <small>
                  最近活跃 {relativeTime(session.lastSeenAt)}
                  {session.ip ? ` · ${session.ip}` : ""}
                </small>
              </div>
              <button
                className="ghost-btn compact"
                onClick={() => void revoke(session)}
                disabled={busyId === session.id}
              >
                {busyId === session.id
                  ? "下线中…"
                  : session.current
                    ? "退出本机"
                    : "下线"}
              </button>
            </div>
          ))}
          {active.length > 1 && (
            <button
              className="ghost-btn full login-devices-revoke-others"
              onClick={() => void revokeOthers()}
              disabled={revokingOthers}
            >
              <Icon name="shield" size={15} />
              {revokingOthers ? "处理中…" : "下线其它所有设备"}
            </button>
          )}
          <p className="security-note">
            下线后那台设备会立刻退出登录，聊天记录不会丢，重新登录就能接着看。
            IP 只展示前两段，用于你判断是不是自己。
          </p>
        </div>
      )}
    </section>
  );
}
