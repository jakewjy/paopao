import { useCallback, useEffect, useRef, useState } from "react";
import {
  ANON_DEMO_NOTES,
  ANON_MOODS,
  ANON_NOTE_MAX,
  ANON_REPLY_MAX,
  anonDaysLeft,
  anonMoodMeta,
  anonRelativeTime,
  randomAnonymousAlias,
  type AnonymousMood,
  type AnonymousNote,
  type AnonymousNoteDetail,
  type AnonymousStats,
} from "../../../shared/anonymousWall.ts";
import * as wall from "../anonymousWall.ts";
import type { ChatSocket, ServerEvent } from "../ws.ts";
import type { AnonScope } from "../anonymousWall.ts";
import { Icon } from "./Icon";
import { Modal } from "./Modal";

type Props = {
  getSocket: () => ChatSocket | null;
  onClose: () => void;
  onNotice: (text: string) => void;
};

const ALIAS_KEY = "paopao_anon_alias";

function readAlias(): string {
  try {
    const saved = localStorage.getItem(ALIAS_KEY);
    if (saved) return saved;
  } catch {
    // 隐私模式下 localStorage 可能不可用，退回到随机马甲。
  }
  const alias = randomAnonymousAlias();
  try {
    localStorage.setItem(ALIAS_KEY, alias);
  } catch {
    // 忽略写入失败。
  }
  return alias;
}

function moodClass(mood: AnonymousMood): string {
  return `anon-mood-${mood}`;
}

/** 匿名留言墙：异步留言 + 飘屏上墙 + 回声回复，不依赖双方同时在线。 */
export function AnonymousWallView({ getSocket, onClose, onNotice }: Props) {
  const [alias, setAlias] = useState(readAlias);
  const [draft, setDraft] = useState("");
  const [mood, setMood] = useState<AnonymousMood>("heart");
  const [scope, setScope] = useState<AnonScope>("all");
  const [moodFilter, setMoodFilter] = useState<AnonymousMood | "">("");
  const [notes, setNotes] = useState<AnonymousNote[]>([]);
  const [stats, setStats] = useState<AnonymousStats>({ notes: 0, replies: 0, voices: 0 });
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [detail, setDetail] = useState<AnonymousNoteDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [replyDraft, setReplyDraft] = useState("");
  const [replying, setReplying] = useState(false);
  const [picking, setPicking] = useState(false);

  const noticeRef = useRef(onNotice);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  noticeRef.current = onNotice;

  const refresh = useCallback(async () => {
    try {
      const data = await wall.loadAnonNotes({ scope, mood: moodFilter, limit: 100 });
      setNotes(data.notes);
      setStats(data.stats);
    } catch (error) {
      noticeRef.current(error instanceof Error ? error.message : "留言墙加载失败");
    } finally {
      setLoading(false);
    }
  }, [scope, moodFilter]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // 新留言 / 回声 / 共鸣通过现有 WebSocket 旁路推送，其他设备立刻刷新。
  useEffect(() => {
    let off: (() => void) | null = null;
    const attach = () => {
      const socket = getSocket();
      if (!socket) return false;
      off = socket.addListener((event: ServerEvent) => {
        if (event.type !== "anon-wall:changed") return;
        void refresh();
        if (detail) {
          void wall
            .loadAnonNote(detail.id)
            .then((data) => setDetail(data.note))
            .catch(() => undefined);
        }
      });
      return true;
    };
    if (attach()) return () => off?.();
    const timer = window.setInterval(() => {
      if (attach()) window.clearInterval(timer);
    }, 1000);
    return () => {
      window.clearInterval(timer);
      off?.();
    };
  }, [getSocket, refresh, detail]);

  const openDetail = async (id: string) => {
    setDetailLoading(true);
    setReplyDraft("");
    try {
      const data = await wall.loadAnonNote(id);
      setDetail(data.note);
    } catch (error) {
      noticeRef.current(error instanceof Error ? error.message : "留言已经漂走了");
    } finally {
      setDetailLoading(false);
    }
  };

  const submit = async () => {
    const text = draft.trim();
    if (!text || sending) return;
    setSending(true);
    try {
      await wall.postAnonNote({ text, mood, alias });
      setDraft("");
      setScope("all");
      setMoodFilter("");
      await refresh();
      noticeRef.current("留言已飘上墙，等一个回声 🌊");
    } catch (error) {
      noticeRef.current(error instanceof Error ? error.message : "留言失败");
    } finally {
      setSending(false);
    }
  };

  const submitReply = async () => {
    const text = replyDraft.trim();
    if (!text || !detail || replying) return;
    setReplying(true);
    try {
      await wall.postAnonReply(detail.id, { text, alias });
      setReplyDraft("");
      const data = await wall.loadAnonNote(detail.id);
      setDetail(data.note);
      await refresh();
      noticeRef.current("回声已送到，对方回来就能看到");
    } catch (error) {
      noticeRef.current(error instanceof Error ? error.message : "回复失败");
    } finally {
      setReplying(false);
    }
  };

  const like = async (note: AnonymousNote) => {
    try {
      const result = await wall.postAnonLike(note.id);
      setNotes((prev) =>
        prev.map((item) =>
          item.id === note.id
            ? { ...item, liked: result.liked, likeCount: result.likeCount }
            : item,
        ),
      );
      setDetail((prev) =>
        prev?.id === note.id
          ? { ...prev, liked: result.liked, likeCount: result.likeCount }
          : prev,
      );
    } catch (error) {
      noticeRef.current(error instanceof Error ? error.message : "操作失败");
    }
  };

  const pick = async () => {
    if (picking) return;
    setPicking(true);
    try {
      const data = await wall.pickAnonNote();
      if (data.note) await openDetail(data.note.id);
      else noticeRef.current("暂时没有可捞的留言，你可以先写一条");
    } catch (error) {
      noticeRef.current(error instanceof Error ? error.message : "捞留言失败");
    } finally {
      setPicking(false);
    }
  };

  const removeNote = async (note: AnonymousNote) => {
    if (!note.mine || !window.confirm("撤回这条留言？回声也会一起消失。")) return;
    try {
      await wall.deleteAnonNote(note.id);
      setDetail(null);
      await refresh();
      noticeRef.current("留言已撤回");
    } catch (error) {
      noticeRef.current(error instanceof Error ? error.message : "撤回失败");
    }
  };

  const report = async (note: AnonymousNote) => {
    const reason = window.prompt("举报原因（例如广告 / 骚扰 / 不合适内容）");
    if (!reason) return;
    try {
      await wall.reportAnonNote(note.id, reason);
      noticeRef.current("已提交举报，谢谢帮忙维护留言墙");
    } catch (error) {
      noticeRef.current(error instanceof Error ? error.message : "举报失败");
    }
  };

  const rerollAlias = () => {
    const next = randomAnonymousAlias();
    setAlias(next);
    try {
      localStorage.setItem(ALIAS_KEY, next);
    } catch {
      // 忽略写入失败。
    }
    noticeRef.current(`新马甲：${next}`);
  };

  // 空墙时让示例留言也上屏（明确标注「演示」），否则飘屏区是一块死空白，
  // 新用户看不出这个功能是干什么的。
  const driftItems: { id: string; mood: AnonymousMood; text: string; demo: boolean }[] =
    notes.length > 0
      ? notes.slice(0, 10).map((note) => ({
          id: note.id,
          mood: note.mood,
          text: note.text,
          demo: false,
        }))
      : ANON_DEMO_NOTES.map((item, index) => ({
          id: `demo-${index}`,
          mood: item.mood,
          text: item.text,
          demo: true,
        }));
  const showDemo = !loading && notes.length === 0;

  return (
    <Modal
      open
      title="匿名留言墙"
      subtitle="写一句话飘上墙，等一个陌生人的回声"
      onClose={onClose}
      width="xl"
    >
      <div className="anon-wall">
        {/* 飘屏舞台：最新留言像微信上墙一样从右往左飘过 */}
        <section className="anon-stage" aria-label="飘屏留言">
          <div className="anon-stage-glow" aria-hidden="true" />
          <div className="anon-stage-head">
            <span className="anon-stage-tag">
              <Icon name="spark" size={13} />
              正在飘屏
            </span>
            <div className="anon-stage-buttons">
              <button className="anon-stage-invite" onClick={() => {
                const text = "泡泡匿名留言墙：写一句话飘上墙，等一个陌生人的回声。来留一句：https://paopao0515.com";
                void navigator.clipboard?.writeText(text).then(
                  () => noticeRef.current("邀请文案已复制，发给朋友就能来留言"),
                  () => noticeRef.current("复制失败，请手动复制：https://paopao0515.com"),
                );
              }}>
                <Icon name="link" size={14} />
                邀请好友
              </button>
              <button className="anon-stage-pick" onClick={pick} disabled={picking}>
                <Icon name="shuffle" size={14} />
                {picking ? "捞一条…" : "捞一条"}
              </button>
            </div>
          </div>
          <div className="anon-drift">
            {driftItems.map((item, index) => (
              <button
                key={item.id}
                className={`anon-drift-item ${moodClass(item.mood)}${item.demo ? " demo" : ""}`}
                style={{
                  animationDuration: `${18 + (index % 4) * 4}s`,
                  animationDelay: `-${(index * 3.1) % 18}s`,
                  top: `${26 + (index % 3) * 20}%`,
                }}
                onClick={() => {
                  if (item.demo) {
                    composerRef.current?.focus();
                    noticeRef.current("这是演示留言；写下第一句就能收到真实回声");
                    return;
                  }
                  void openDetail(item.id);
                }}
                title={item.demo ? `演示：${item.text}` : item.text}
              >
                <span>{anonMoodMeta(item.mood).emoji}</span>
                <span className="anon-drift-text">{item.text}</span>
                {item.demo && <span className="anon-drift-demo">演示</span>}
              </button>
            ))}
          </div>
          <div className="anon-stage-foot">
            <span>{stats.notes} 张留言</span>
            <i />
            <span>{stats.replies} 条回声</span>
            <i />
            <span>{stats.voices} 个声音</span>
          </div>
        </section>

        {/* 留言输入 */}
        <section className="anon-compose">
          <div className="anon-compose-top">
            <span className="anon-alias-chip" title="点「换一个」可以换马甲">
              <Icon name="shield" size={14} />
              马甲 · {alias}
            </span>
            <button className="anon-reroll" onClick={rerollAlias}>
              <Icon name="refresh" size={14} />
              换一个
            </button>
          </div>
          <div className="anon-moods" role="group" aria-label="留言情绪">
            {ANON_MOODS.map((item) => (
              <button
                key={item.id}
                className={`anon-mood-chip ${moodClass(item.id)}${mood === item.id ? " active" : ""}`}
                onClick={() => setMood(item.id)}
                title={item.hint}
              >
                <span>{item.emoji}</span>
                {item.label}
              </button>
            ))}
          </div>
          <div className="anon-compose-input">
            <textarea
              ref={composerRef}
              value={draft}
              onChange={(event) => setDraft(event.target.value.slice(0, ANON_NOTE_MAX))}
              placeholder="此刻想说点什么？匿名写下来，不必解释太多…"
              rows={3}
              onKeyDown={(event) => {
                if (
                  event.key === "Enter" &&
                  (event.metaKey || event.ctrlKey) &&
                  !event.nativeEvent.isComposing
                ) {
                  event.preventDefault();
                  void submit();
                }
              }}
            />
            <div className="anon-compose-actions">
              <span className="anon-counter">{[draft].map((text) => [...text].length)[0]}/{ANON_NOTE_MAX} · ⌘Enter 发送</span>
              <button
                className="anon-send"
                onClick={() => void submit()}
                disabled={!draft.trim() || sending}
              >
                <Icon name="send" size={16} />
                {sending ? "飘上去…" : "飘上墙"}
              </button>
            </div>
          </div>
          <p className="anon-privacy">
            <Icon name="lock" size={12} />
            只显示随机马甲，不显示你的昵称和头像；7 天自动下架，有人回应会多留一天。
          </p>
        </section>

        {/* 留言列表 */}
        <section className="anon-list-head">
          <div className="anon-tabs" role="tablist" aria-label="留言筛选">
            {(
              [
                ["all", "全部留言"],
                ["answered", "有回声"],
                ["mine", "我的留言"],
              ] as [AnonScope, string][]
            ).map(([value, label]) => (
              <button
                key={value}
                role="tab"
                aria-selected={scope === value}
                className={scope === value ? "active" : ""}
                onClick={() => setScope(value)}
              >
                {label}
              </button>
            ))}
          </div>
          <select
            className="anon-mood-select"
            value={moodFilter}
            onChange={(event) => setMoodFilter(event.target.value as AnonymousMood | "")}
            aria-label="按情绪筛选"
          >
            <option value="">所有情绪</option>
            {ANON_MOODS.map((item) => (
              <option key={item.id} value={item.id}>
                {item.emoji} {item.label}
              </option>
            ))}
          </select>
        </section>

        <section className="anon-notes">
          {loading && <div className="anon-loading">正在捞留言…</div>}
          {showDemo && (
            <>
              <div className="anon-demo-hint">
                <Icon name="spark" size={14} />
                还没有真实留言。下面是演示样例，不占墙、也不会收到回声。
              </div>
              <div className="anon-note-grid">
                {ANON_DEMO_NOTES.map((item, index) => (
                  <div className={`anon-note demo ${moodClass(item.mood)}`} key={`demo-${index}`}>
                    <div className="anon-note-head">
                      <span className="anon-note-mood">
                        {anonMoodMeta(item.mood).emoji} {anonMoodMeta(item.mood).label}
                      </span>
                      <span className="anon-demo-badge">演示</span>
                    </div>
                    <p className="anon-note-text">{item.text}</p>
                    <div className="anon-note-foot">
                      <span>{item.alias}</span>
                      <span>示例</span>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
          {!loading && notes.length > 0 && (
            <div className="anon-note-grid">
              {notes.map((note) => (
                <article className={`anon-note ${moodClass(note.mood)}`} key={note.id}>
                  <div className="anon-note-head">
                    <span className="anon-note-mood">
                      {anonMoodMeta(note.mood).emoji} {anonMoodMeta(note.mood).label}
                    </span>
                    <span className="anon-note-time">
                      {anonRelativeTime(note.createdAt)} · 剩 {anonDaysLeft(note.expiresAt)} 天
                    </span>
                  </div>
                  <button className="anon-note-body" onClick={() => void openDetail(note.id)}>
                    {note.text}
                  </button>
                  <div className="anon-note-meta">
                    <Icon name="shield" size={12} />
                    {note.alias}
                    {note.mine && <span className="anon-mine-tag">我的</span>}
                  </div>
                  <div className="anon-note-actions">
                    <button onClick={() => void openDetail(note.id)}>
                      <Icon name="message" size={14} />
                      回声 {note.replyCount}
                    </button>
                    <button
                      className={note.liked ? "liked" : ""}
                      onClick={() => void like(note)}
                      aria-label={note.liked ? "取消共鸣" : "共鸣"}
                    >
                      <Icon name="heartFilled" size={14} />
                      {note.likeCount}
                    </button>
                    {note.mine ? (
                      <button onClick={() => void removeNote(note)}>
                        <Icon name="trash" size={14} />
                        撤回
                      </button>
                    ) : (
                      <button onClick={() => void report(note)}>
                        <Icon name="flag" size={14} />
                        举报
                      </button>
                    )}
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* 留言详情：回声列表 + 回复框，像微信上墙点开气泡看后台留言 */}
      <Modal
        open={Boolean(detail || detailLoading)}
        title="留言详情"
        subtitle={detail ? `${detail.alias} · ${anonRelativeTime(detail.createdAt)}` : undefined}
        onClose={() => setDetail(null)}
        width="md"
      >
        {detailLoading && <div className="anon-loading">正在打开留言…</div>}
        {detail && (
          <div className={`anon-detail ${moodClass(detail.mood)}`}>
            <div className="anon-detail-note">
              <span className="anon-note-mood">
                {anonMoodMeta(detail.mood).emoji} {anonMoodMeta(detail.mood).label}
              </span>
              <p>{detail.text}</p>
              <div className="anon-note-meta">
                <Icon name="shield" size={12} />
                {detail.alias} · 剩 {anonDaysLeft(detail.expiresAt)} 天
                {detail.mine && <span className="anon-mine-tag">我的留言</span>}
              </div>
              <div className="anon-detail-actions">
                <button
                  className={detail.liked ? "liked" : ""}
                  onClick={() => void like(detail)}
                >
                  <Icon name="heartFilled" size={14} />
                  共鸣 {detail.likeCount}
                </button>
                {detail.mine ? (
                  <button onClick={() => void removeNote(detail)}>
                    <Icon name="trash" size={14} />
                    撤回
                  </button>
                ) : (
                  <button onClick={() => void report(detail)}>
                    <Icon name="flag" size={14} />
                    举报
                  </button>
                )}
              </div>
            </div>

            <div className="anon-replies">
              <h4>
                回声 <span>{detail.replies.length}</span>
              </h4>
              {detail.replies.length === 0 && (
                <p className="anon-replies-empty">还没有人回应，写下第一句回声吧。</p>
              )}
              {detail.replies.map((reply) => (
                <div className={`anon-reply${reply.mine ? " mine" : ""}`} key={reply.id}>
                  <div className="anon-reply-head">
                    <Icon name="shield" size={12} />
                    {reply.alias}
                    <time>{anonRelativeTime(reply.createdAt)}</time>
                  </div>
                  <p>{reply.text}</p>
                </div>
              ))}
            </div>

            <div className="anon-reply-compose">
              <textarea
                value={replyDraft}
                onChange={(event) => setReplyDraft(event.target.value.slice(0, ANON_REPLY_MAX))}
                placeholder="回一句悄悄话…"
                rows={2}
                onKeyDown={(event) => {
                  if (
                    event.key === "Enter" &&
                    !event.shiftKey &&
                    !event.nativeEvent.isComposing
                  ) {
                    event.preventDefault();
                    void submitReply();
                  }
                }}
              />
              <div className="anon-reply-compose-foot">
                <span>以 {alias} 回复</span>
                <button onClick={() => void submitReply()} disabled={!replyDraft.trim() || replying}>
                  <Icon name="send" size={15} />
                  {replying ? "发送中…" : "送回声"}
                </button>
              </div>
            </div>
          </div>
        )}
      </Modal>
    </Modal>
  );
}
