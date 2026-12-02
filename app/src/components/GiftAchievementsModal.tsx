import { useEffect, useState } from "react";
import { fetchGiftAchievements } from "../api";
import {
  giftAchievements,
  markAchievementsSeen,
  type GiftAchievement,
} from "../giftAchievements";
import type { GiftUserStats } from "../../../shared/gifts.ts";
import { GIFT_ACHIEVEMENT_EMOJI_FALLBACK } from "../giftAchievements";
import { Modal } from "./Modal";

/**
 * 「我的礼物成就」：送出 / 收到的礼物份数 → 六个成就（1 / 10 / 50）。
 * 入口在送礼物弹窗里；打开时会把已解锁的成就标记为「已提示」，
 * 之后新解锁的成就会在送礼 / 收礼后用轻提示告诉用户。
 */
export function GiftAchievementsModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const [stats, setStats] = useState<GiftUserStats | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    setLoading(true);
    setError(null);
    fetchGiftAchievements()
      .then((value) => {
        if (!alive) return;
        setStats(value);
        markAchievementsSeen(
          giftAchievements(value)
            .filter((item) => item.unlocked)
            .map((item) => item.id),
        );
      })
      .catch((err: unknown) => {
        if (!alive) return;
        setError(err instanceof Error ? err.message : "成就加载失败，稍后再试");
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [open]);

  const achievements: GiftAchievement[] = giftAchievements(stats);

  return (
    <Modal
      open={open}
      title="我的礼物成就"
      subtitle="送礼和被惦记都会留下痕迹"
      width="md"
      onClose={onClose}
    >
      <div className="gift-achievements" data-testid="gift-achievements">
        {loading && !stats ? (
          <p className="gift-achievements-hint">正在数你的心意…</p>
        ) : error ? (
          <p className="gift-achievements-hint" role="alert">
            {error}
          </p>
        ) : (
          <>
            <div className="gift-achievements-summary">
              <span>
                送出 <b>{stats?.sent ?? 0}</b> 份
              </span>
              <span>
                收到 <b>{stats?.received ?? 0}</b> 份
              </span>
              <span>
                已解锁{" "}
                <b>{achievements.filter((item) => item.unlocked).length}</b> /{" "}
                {achievements.length}
              </span>
            </div>
            <ul className="gift-achievements-list">
              {achievements.map((item) => {
                const percent = Math.min(
                  100,
                  Math.round((item.current / item.goal) * 100),
                );
                return (
                  <li
                    key={item.id}
                    className={`gift-achievement${item.unlocked ? " is-unlocked" : ""}`}
                    data-testid={`achievement-${item.id}`}
                  >
                    <span className="gift-achievement-badge" aria-hidden="true">
                      {item.unlocked ? item.emoji : GIFT_ACHIEVEMENT_EMOJI_FALLBACK}
                    </span>
                    <span className="gift-achievement-body">
                      <b>{item.title}</b>
                      <small>{item.hint}</small>
                      <span className="gift-achievement-track">
                        <i style={{ width: `${percent}%` }} />
                      </span>
                    </span>
                    <span className="gift-achievement-count">
                      {Math.min(item.current, item.goal)}/{item.goal}
                    </span>
                  </li>
                );
              })}
            </ul>
            <p className="gift-achievements-hint">
              收到的礼物会在头像旁边留下一个小徽章；送出的每一份都算数，不用急着解锁。
            </p>
          </>
        )}
      </div>
    </Modal>
  );
}
