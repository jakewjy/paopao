import { useEffect, useMemo, useState } from "react";
import type {
  Announcement,
  Reminder,
  ReminderCenterData,
  User,
} from "../types.ts";
import {
  formatReminderDistance,
  isReminderDue,
  isReminderFired,
} from "../../../shared/reminders.ts";
import { formatRelative } from "../utils.ts";
import { Avatar } from "./Avatar";
import { Icon } from "./Icon";
import { Modal } from "./Modal";

type Props = {
  open: boolean;
  data: ReminderCenterData | null;
  me: User;
  onClose: () => void;
  onMarkRead: (announcementId: string) => Promise<void>;
  onMarkAllRead: () => Promise<void>;
  onPublish: (input: {
    version: string;
    title: string;
    items: string[];
  }) => Promise<void>;
  onCreateReminder: (input: {
    title: string;
    note: string;
    kind: Reminder["kind"];
    repeat: Reminder["repeat"];
    dueAt: number;
  }) => Promise<void>;
  onUpdateReminder: (
    reminderId: string,
    patch: {
      title: string;
      note: string;
      kind: Reminder["kind"];
      repeat: Reminder["repeat"];
      dueAt: number;
    },
  ) => Promise<void>;
  onDeleteReminder: (reminderId: string) => Promise<void>;
  onOpenConversation: (conversationId: string) => void;
  onNotice: (message: string) => void;
};

type TabKey = "updates" | "reminders" | "priority";

function formatWhen(timestamp: number): string {
  const date = new Date(timestamp);
  const now = new Date();
  const options: Intl.DateTimeFormatOptions =
    date.getFullYear() === now.getFullYear()
      ? { month: "long", day: "numeric", hour: "2-digit", minute: "2-digit" }
      : {
          year: "numeric",
          month: "long",
          day: "numeric",
          hour: "2-digit",
          minute: "2-digit",
        };
  return new Intl.DateTimeFormat("zh-CN", options).format(date);
}

function toLocalInput(timestamp: number): string {
  const date = new Date(timestamp);
  const shifted = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return shifted.toISOString().slice(0, 16);
}

function defaultReminderTime(): number {
  const date = new Date();
  date.setDate(date.getDate() + 1);
  date.setHours(9, 0, 0, 0);
  return date.getTime();
}

function statusOf(reminder: Reminder): {
  label: string;
  tone: "due" | "done" | "off" | "upcoming";
} {
  if (!reminder.enabled) return { label: "已关闭", tone: "off" };
  if (isReminderDue(reminder)) return { label: "待提醒", tone: "due" };
  if (reminder.repeat !== "yearly" && isReminderFired(reminder)) {
    return { label: "已提醒", tone: "done" };
  }
  return {
    label: formatReminderDistance(reminder.nextAt),
    tone: "upcoming",
  };
}

export function ReminderCenter({
  open,
  data,
  me,
  onClose,
  onMarkRead,
  onMarkAllRead,
  onPublish,
  onCreateReminder,
  onUpdateReminder,
  onDeleteReminder,
  onOpenConversation,
  onNotice,
}: Props) {
  const [tab, setTab] = useState<TabKey>("updates");
  const [busy, setBusy] = useState(false);
  const [publishOpen, setPublishOpen] = useState(false);
  const [version, setVersion] = useState("");
  const [publishTitle, setPublishTitle] = useState("");
  const [publishItems, setPublishItems] = useState("");
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [kind, setKind] = useState<Reminder["kind"]>("custom");
  const [title, setTitle] = useState("");
  const [note, setNote] = useState("");
  const [when, setWhen] = useState(() => toLocalInput(defaultReminderTime()));
  const [yearly, setYearly] = useState(false);

  useEffect(() => {
    if (!open) return;
    setTab("updates");
    setBusy(false);
    setPublishOpen(false);
    setFormOpen(false);
    setEditingId(null);
    setTitle("");
    setNote("");
    setKind("custom");
    setYearly(false);
    setWhen(toLocalInput(defaultReminderTime()));
  }, [open]);

  const counts = data?.counts;
  const announcements = data?.announcements ?? [];
  const reminders = data?.reminders ?? [];
  const priority = data?.priority ?? [];
  const anniversary = data?.anniversary;
  // 刚创建/删除纪念日提醒时，本地的 reminders 比整包 anniversary 字段更新。
  const anniversaryReminderId =
    reminders.find((reminder) => reminder.kind === "anniversary" && reminder.enabled)
      ?.id ?? anniversary?.reminderId;

  const dueCount = useMemo(
    () => reminders.filter((reminder) => isReminderDue(reminder)).length,
    [reminders],
  );

  const run = async (task: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    try {
      await task();
    } catch (error) {
      onNotice(error instanceof Error ? error.message : "操作失败，请稍后再试");
    } finally {
      setBusy(false);
    }
  };

  const openCreateForm = () => {
    setEditingId(null);
    setKind("custom");
    setTitle("");
    setNote("");
    setYearly(false);
    setWhen(toLocalInput(defaultReminderTime()));
    setFormOpen(true);
  };

  const openEditForm = (reminder: Reminder) => {
    setEditingId(reminder.id);
    setKind(reminder.kind);
    setTitle(reminder.title);
    setNote(reminder.note);
    setYearly(reminder.repeat === "yearly");
    setWhen(toLocalInput(reminder.nextAt));
    setFormOpen(true);
  };

  const submitReminder = () =>
    run(async () => {
      const dueAt = new Date(when).getTime();
      if (!Number.isFinite(dueAt)) {
        throw new Error("请选择提醒时间");
      }
      if (!title.trim()) {
        throw new Error("给这条提醒起个名字吧");
      }
      const input = {
        title: title.trim(),
        note: note.trim(),
        kind,
        repeat: (yearly ? "yearly" : "none") as Reminder["repeat"],
        dueAt,
      };
      if (editingId) {
        await onUpdateReminder(editingId, input);
        onNotice("提醒已更新");
      } else {
        await onCreateReminder(input);
        onNotice(
          yearly
            ? "每年提醒已创建，到点会用系统通知提醒你"
            : "提醒已创建，到点会用系统通知提醒你",
        );
      }
      setFormOpen(false);
      setEditingId(null);
    });

  const toggleAnniversaryReminder = () =>
    run(async () => {
      if (anniversaryReminderId) {
        await onDeleteReminder(anniversaryReminderId);
        onNotice("已关闭纪念日提醒");
        return;
      }
      if (!anniversary?.nextAt) {
        throw new Error("先在情侣空间里设置纪念日");
      }
      await onCreateReminder({
        title: `${anniversary.partnerName ?? "我们"}的纪念日`,
        note: anniversary.date
          ? `每年 ${anniversary.date.slice(5, 7)} 月 ${anniversary.date.slice(8, 10)} 日，记得说点什么。`
          : "纪念日到了，记得说点什么。",
        kind: "anniversary",
        repeat: "yearly",
        dueAt: anniversary.nextAt,
      });
      onNotice("纪念日提醒已开启，每年当天 09:00 提醒你");
    });

  const submitPublish = () =>
    run(async () => {
      const items = publishItems
        .split("\n")
        .map((item) => item.trim())
        .filter(Boolean);
      if (!version.trim() || !publishTitle.trim() || items.length === 0) {
        throw new Error("版本号、标题和至少一条更新内容都要填");
      }
      await onPublish({
        version: version.trim(),
        title: publishTitle.trim(),
        items,
      });
      setVersion("");
      setPublishTitle("");
      setPublishItems("");
      setPublishOpen(false);
      onNotice("更新已发布，所有在线用户会收到提醒");
    });

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="提醒中心"
      subtitle="新功能上线、纪念日和特别关心，都在这里"
      width="lg"
    >
      <div className="reminder-center">
        <div className="reminder-tabs" role="tablist" aria-label="提醒中心分类">
          <button
            role="tab"
            aria-selected={tab === "updates"}
            className={`reminder-tab${tab === "updates" ? " active" : ""}`}
            onClick={() => setTab("updates")}
          >
            <Icon name="spark" size={16} />
            更新
            {counts && counts.updates > 0 && (
              <span className="reminder-tab-badge">{counts.updates}</span>
            )}
          </button>
          <button
            role="tab"
            aria-selected={tab === "reminders"}
            className={`reminder-tab${tab === "reminders" ? " active" : ""}`}
            onClick={() => setTab("reminders")}
          >
            <Icon name="clock" size={16} />
            我的提醒
            {dueCount > 0 && <span className="reminder-tab-badge">{dueCount}</span>}
          </button>
          <button
            role="tab"
            aria-selected={tab === "priority"}
            className={`reminder-tab${tab === "priority" ? " active" : ""}`}
            onClick={() => setTab("priority")}
          >
            <Icon name="star" size={16} />
            特别关心
            {counts && counts.priority > 0 && (
              <span className="reminder-tab-badge">{counts.priority}</span>
            )}
          </button>
        </div>

        {tab === "updates" && (
          <div className="reminder-pane">
            <div className="reminder-pane-head">
              <div>
                <b>新功能上线提醒</b>
                <small>
                  每次上线新功能，Paopao 都会在这里留一条记录。
                  {me.isAdmin ? "内部更新只有管理员能看到。" : ""}
                </small>
              </div>
              <div className="reminder-pane-actions">
                <button
                  className="ghost-btn"
                  onClick={() => void run(onMarkAllRead)}
                  disabled={busy || !announcements.some((item) => !item.read)}
                >
                  全部标为已读
                </button>
                {me.isAdmin && (
                  <button
                    className="ghost-btn"
                    onClick={() => setPublishOpen((previous) => !previous)}
                  >
                    {publishOpen ? "收起发布" : "发布更新"}
                  </button>
                )}
              </div>
            </div>

            {me.isAdmin && publishOpen && (
              <section className="reminder-publish">
                <div className="reminder-publish-row">
                  <label>
                    版本号
                    <input
                      value={version}
                      onChange={(event) => setVersion(event.target.value)}
                      placeholder="0.4.0"
                      maxLength={24}
                    />
                  </label>
                  <label className="grow">
                    标题
                    <input
                      value={publishTitle}
                      onChange={(event) => setPublishTitle(event.target.value)}
                      placeholder="这次更新值得说一句"
                      maxLength={60}
                    />
                  </label>
                </div>
                <label>
                  更新内容（一行一条，最多 8 条）
                  <textarea
                    value={publishItems}
                    onChange={(event) => setPublishItems(event.target.value)}
                    rows={3}
                    placeholder={"提醒中心上线\n特别关心支持免打扰例外"}
                  />
                </label>
                <div className="reminder-publish-actions">
                  <button
                    className="primary-btn"
                    onClick={() => void submitPublish()}
                    disabled={busy}
                  >
                    发布并提醒所有人
                  </button>
                  <small>发布后会实时推给在线用户，并写入提醒中心。</small>
                </div>
              </section>
            )}

            {announcements.length === 0 ? (
              <div className="reminder-empty">
                <Icon name="spark" size={22} />
                <p>还没有更新记录</p>
                <small>新功能上线后，会在这里出现一条提醒。</small>
              </div>
            ) : (
              <div className="announcement-list">
                {announcements.map((announcement: Announcement) => (
                  <article
                    key={announcement.id}
                    className={`announcement-card${announcement.read ? "" : " unread"}`}
                    role={announcement.read ? undefined : "button"}
                    tabIndex={announcement.read ? undefined : 0}
                    onClick={() => {
                      if (announcement.read || busy) return;
                      void run(() => onMarkRead(announcement.id));
                    }}
                    onKeyDown={(event) => {
                      if (announcement.read || busy) return;
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        void run(() => onMarkRead(announcement.id));
                      }
                    }}
                  >
                    <header>
                      <span
                        className={
                          announcement.audience === "internal"
                            ? "reminder-chip internal"
                            : "announcement-version"
                        }
                      >
                        {announcement.audience === "internal"
                          ? "内部"
                          : `v${announcement.version}`}
                      </span>
                      <span className="announcement-time">
                        {formatRelative(announcement.publishedAt)}
                      </span>
                      {!announcement.read && <span className="announcement-dot" />}
                    </header>
                    <h3>{announcement.title}</h3>
                    <ul>
                      {announcement.items.map((item, index) => (
                        <li key={`${announcement.id}-${index}`}>{item}</li>
                      ))}
                    </ul>
                  </article>
                ))}
              </div>
            )}
          </div>
        )}

        {tab === "reminders" && (
          <div className="reminder-pane">
            {anniversary?.active && (
              <section className="anniversary-card">
                <div className="anniversary-orb" aria-hidden="true">
                  <Icon name="heart" size={20} />
                </div>
                <div className="anniversary-copy">
                  <b>
                    {anniversary.partnerName
                      ? `和${anniversary.partnerName}的纪念日`
                      : "纪念日"}
                    {anniversary.date ? ` · 每年 ${anniversary.date.slice(5, 7)} 月 ${anniversary.date.slice(8, 10)} 日` : ""}
                  </b>
                  <small>
                    {anniversary.days
                      ? `在一起第 ${anniversary.days} 天`
                      : "已经绑定情侣空间"}
                    {anniversary.nextAt
                      ? ` · 下次 ${formatWhen(anniversary.nextAt)}`
                      : ""}
                  </small>
                </div>
                <button
                  className={anniversaryReminderId ? "ghost-btn" : "primary-btn compact"}
                  onClick={() => void toggleAnniversaryReminder()}
                  disabled={busy}
                >
                  {anniversaryReminderId ? "关闭提醒" : "开启每年提醒"}
                </button>
              </section>
            )}

            <div className="reminder-pane-head">
              <div>
                <b>我的提醒</b>
                <small>纪念日、生日、或者任何不想忘的事，到点用系统通知提醒你。</small>
              </div>
              <button
                className={`${formOpen ? "ghost-btn" : "primary-btn"} compact`}
                onClick={formOpen ? () => setFormOpen(false) : openCreateForm}
                disabled={busy}
              >
                {formOpen ? "取消" : "新建提醒"}
              </button>
            </div>

            {formOpen && (
              <section className="reminder-form">
                <label>
                  提醒什么
                  <input
                    value={title}
                    onChange={(event) => setTitle(event.target.value)}
                    placeholder="比如：给苏晚买周年礼物"
                    maxLength={60}
                  />
                </label>
                <div className="reminder-form-row">
                  <label>
                    时间
                    <input
                      type="datetime-local"
                      value={when}
                      onChange={(event) => setWhen(event.target.value)}
                    />
                  </label>
                  <label className="reminder-check">
                    <input
                      type="checkbox"
                      checked={yearly}
                      onChange={(event) => setYearly(event.target.checked)}
                    />
                    <span>
                      每年重复
                      <small>适合纪念日、生日</small>
                    </span>
                  </label>
                </div>
                <label>
                  备注（可选）
                  <textarea
                    value={note}
                    onChange={(event) => setNote(event.target.value)}
                    rows={2}
                    maxLength={200}
                    placeholder="到点弹通知时会一起显示"
                  />
                </label>
                <div className="reminder-form-actions">
                  <button
                    className="primary-btn"
                    onClick={() => void submitReminder()}
                    disabled={busy}
                  >
                    {editingId ? "保存修改" : "创建提醒"}
                  </button>
                  <small>提醒只在Paopao 运行时弹出；桌面版可显示在锁屏上。</small>
                </div>
              </section>
            )}

            {reminders.length === 0 ? (
              <div className="reminder-empty">
                <Icon name="clock" size={22} />
                <p>还没有提醒</p>
                <small>新建一条，或者从上面的纪念日一键开启。</small>
              </div>
            ) : (
              <div className="reminder-list">
                {reminders.map((reminder) => {
                  const status = statusOf(reminder);
                  return (
                    <article
                      key={reminder.id}
                      className={`reminder-row${status.tone === "done" ? " done" : ""}`}
                    >
                      <div className={`reminder-row-icon ${status.tone}`}>
                        <Icon
                          name={
                            reminder.kind === "anniversary"
                              ? "heart"
                              : reminder.kind === "birthday"
                                ? "spark"
                                : "clock"
                          }
                          size={17}
                        />
                      </div>
                      <div className="reminder-row-main">
                        <div className="reminder-row-title">
                          <b>{reminder.title}</b>
                          <span className={`reminder-status ${status.tone}`}>
                            {status.label}
                          </span>
                          {reminder.repeat === "yearly" && (
                            <span className="reminder-chip">每年</span>
                          )}
                          {!reminder.enabled && (
                            <span className="reminder-chip off">已关闭</span>
                          )}
                        </div>
                        <small>
                          {formatWhen(reminder.nextAt)}
                          {reminder.note ? ` · ${reminder.note}` : ""}
                        </small>
                      </div>
                      <div className="reminder-row-actions">
                        <button
                          className="icon-btn soft"
                          title="编辑提醒"
                          aria-label="编辑提醒"
                          onClick={() => openEditForm(reminder)}
                          disabled={busy}
                        >
                          <Icon name="settings" size={16} />
                        </button>
                        <button
                          className="icon-btn soft danger"
                          title="删除提醒"
                          aria-label="删除提醒"
                          onClick={() =>
                            void run(async () => {
                              await onDeleteReminder(reminder.id);
                              onNotice("提醒已删除");
                            })
                          }
                          disabled={busy}
                        >
                          <Icon name="trash" size={16} />
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {tab === "priority" && (
          <div className="reminder-pane">
            <section className="priority-intro">
              <Icon name="star" size={18} />
              <div>
                <b>特别关心</b>
                <small>
                  对某个人打开特别关心后，就算这个会话开着免打扰，消息也会提醒你，
                  并带专属提示音。在聊天头部「⋯ → 消息设置」里开启。
                </small>
              </div>
            </section>

            {priority.length === 0 ? (
              <div className="reminder-empty">
                <Icon name="bell" size={22} />
                <p>还没有特别关心的人</p>
                <small>打开一个单聊，在会话设置里点亮「特别关心」。</small>
              </div>
            ) : (
              <div className="priority-list">
                {priority.map((item) => (
                  <button
                    key={item.conversationId}
                    className="priority-row"
                    onClick={() => {
                      onOpenConversation(item.conversationId);
                      onClose();
                    }}
                  >
                    <Avatar user={item.peer} size={42} />
                    <span className="priority-copy">
                      <b>
                        {item.peer.name}
                        <Icon name="star" size={12} />
                      </b>
                      <small>
                        {item.unreadCount > 0
                          ? `${item.unreadCount} 条消息还没读`
                          : "没有未读消息"}
                      </small>
                    </span>
                    <span
                      className={`priority-badge${item.unreadCount > 0 ? " has" : ""}`}
                    >
                      {item.unreadCount > 0
                        ? item.unreadCount > 99
                          ? "99+"
                          : item.unreadCount
                        : "已读"}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        <p className="reminder-footnote">
          提醒通过系统通知发送；可以在「设置 → 消息提醒」里调整总开关、提示音和锁屏提醒。
          {counts && counts.total > 0
            ? ` 还有 ${counts.total} 条未读。`
            : " 没有未读提醒。"}
        </p>
      </div>
    </Modal>
  );
}
