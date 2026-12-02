import { useCallback, useEffect, useRef, useState } from "react";
import {
  NEARBY_CITIES,
  NEARBY_DEFAULT_RADIUS,
  NEARBY_RADII,
  findNearbyCity,
  formatDistance,
  nearestNearbyCity,
  type LatLng,
  type NearbyArea,
  type NearbyPerson,
  type NearbyRadius,
  type NearbySettings,
} from "../../../shared/nearby.ts";
import * as api from "../api.ts";
import {
  checkGeolocationSupport,
  requestCoordinates,
  resolveLocation,
} from "../geolocation.ts";
import { formatRelative } from "../utils.ts";
import type { Conversation, User } from "../types.ts";
import { Avatar } from "./Avatar";
import { Icon } from "./Icon";
import { Modal } from "./Modal";
import { UserMoodTag } from "./MoodChip";

type Props = {
  me: User;
  onClose: () => void;
  onOpenChat: (conversation: Conversation) => void;
  onNotice: (text: string) => void;
};

function hasCenter(settings: NearbySettings | null): settings is NearbySettings & {
  lat: number;
  lng: number;
} {
  return (
    settings !== null &&
    settings.lat !== undefined &&
    settings.lng !== undefined
  );
}

function centerOf(settings: NearbySettings): LatLng {
  return { lat: settings.lat as number, lng: settings.lng as number };
}

function radiusLabel(radius: NearbyRadius): string {
  return radius < 1000 ? `${radius}m` : `${radius / 1000}km`;
}

function NearbySkeleton() {
  return (
    <div className="nearby-person nearby-skeleton" aria-hidden="true">
      <span className="skeleton-avatar" />
      <div className="nearby-person-main">
        <span className="skeleton-line short" />
        <span className="skeleton-line" />
        <span className="skeleton-line medium" />
      </div>
    </div>
  );
}

export function NearbyView({ me, onClose, onOpenChat, onNotice }: Props) {
  const [settings, setSettings] = useState<NearbySettings | null>(null);
  const [radius, setRadius] = useState<NearbyRadius>(NEARBY_DEFAULT_RADIUS);
  const [people, setPeople] = useState<NearbyPerson[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerCityId, setPickerCityId] = useState<string>(
    NEARBY_CITIES[0].id,
  );
  const [locating, setLocating] = useState(false);
  const [presetBusy, setPresetBusy] = useState<string | null>(null);
  const [locateError, setLocateError] = useState<string | null>(null);
  const [savingVisible, setSavingVisible] = useState(false);
  const [greetingId, setGreetingId] = useState<string | null>(null);
  const requestSeq = useRef(0);

  const loadPeople = useCallback(
    async (center: LatLng, nextRadius: NearbyRadius) => {
      const seq = ++requestSeq.current;
      setRefreshing(true);
      setError(null);
      try {
        const data = await api.fetchNearbyPeople({
          lat: center.lat,
          lng: center.lng,
          radius: nextRadius,
        });
        if (requestSeq.current !== seq) return;
        setPeople(data.people);
        setRadius(data.radius);
      } catch (err) {
        if (requestSeq.current !== seq) return;
        setError(err instanceof Error ? err.message : "附近的人加载失败");
      } finally {
        if (requestSeq.current === seq) setRefreshing(false);
      }
    },
    [],
  );

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const next = await api.fetchNearbySettings();
        if (!alive) return;
        setSettings(next);
        if (hasCenter(next)) {
          await loadPeople(centerOf(next), NEARBY_DEFAULT_RADIUS);
        }
      } catch (err) {
        if (alive) {
          setError(err instanceof Error ? err.message : "附近的人加载失败");
        }
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
      requestSeq.current += 1;
    };
  }, [loadPeople]);

  const applyLocation = async (lat: number, lng: number, label: string) => {
    const next = await api.updateNearbySettings({ lat, lng, label });
    setSettings(next);
    setPickerOpen(false);
    setLocateError(null);
    onNotice(`位置已更新为「${next.label ?? label}」`);
    if (hasCenter(next)) {
      await loadPeople(centerOf(next), radius);
    }
  };

  const openPicker = () => {
    const city = hasCenter(settings)
      ? nearestNearbyCity(settings.lat, settings.lng)
      : null;
    setPickerCityId(city?.id ?? NEARBY_CITIES[0].id);
    setLocateError(null);
    setPickerOpen(true);
  };

  const choosePreset = async (area: NearbyArea) => {
    if (locating || presetBusy) return;
    setPresetBusy(area.id);
    setLocateError(null);
    const city = findNearbyCity(area.cityId);
    const label = city ? `${city.name} · ${area.label}` : area.label;
    try {
      await applyLocation(area.lat, area.lng, label);
    } catch (err) {
      setLocateError(err instanceof Error ? err.message : "位置更新失败");
    } finally {
      setPresetBusy(null);
    }
  };

  const useDeviceLocation = async () => {
    if (locating) return;
    const support = checkGeolocationSupport();
    if (!support.ok) {
      setLocateError(support.message);
      return;
    }
    setLocating(true);
    setLocateError(null);
    try {
      const coords = await requestCoordinates();
      const resolved = await resolveLocation(coords);
      await applyLocation(coords.latitude, coords.longitude, resolved.label);
    } catch (err) {
      setLocateError(err instanceof Error ? err.message : "定位失败，请重试");
    } finally {
      setLocating(false);
    }
  };

  const changeRadius = (next: NearbyRadius) => {
    if (next === radius) return;
    setRadius(next);
    if (hasCenter(settings)) {
      void loadPeople(centerOf(settings), next);
    }
  };

  const refresh = async () => {
    try {
      const next = await api.fetchNearbySettings();
      setSettings(next);
      if (hasCenter(next)) {
        await loadPeople(centerOf(next), radius);
      } else {
        setPeople([]);
      }
    } catch (err) {
      onNotice(err instanceof Error ? err.message : "刷新失败");
    }
  };

  const toggleVisible = async () => {
    if (!settings) return;
    if (!settings.visible && !hasCenter(settings)) {
      openPicker();
      return;
    }
    setSavingVisible(true);
    try {
      const next = await api.updateNearbySettings({
        visible: !settings.visible,
      });
      setSettings(next);
      onNotice(
        next.visible
          ? "已出现在附近的人里，范围内的人可以看到你"
          : "已从附近的人中隐藏",
      );
    } catch (err) {
      onNotice(err instanceof Error ? err.message : "设置失败");
    } finally {
      setSavingVisible(false);
    }
  };

  const startChat = async (person: NearbyPerson) => {
    if (greetingId) return;
    setGreetingId(person.id);
    try {
      const result = await api.greetNearby(person.id);
      if (result.greeted) {
        onNotice(`已和 ${person.name} 打招呼`);
      }
      onOpenChat(result.conversation);
    } catch (err) {
      onNotice(err instanceof Error ? err.message : "打招呼失败");
      // 对方刚关闭了可见，列表里的这条已经失效，刷新一次避免反复点到。
      void refresh();
    } finally {
      setGreetingId(null);
    }
  };

  const center = hasCenter(settings) ? centerOf(settings) : null;
  const pickerCity =
    findNearbyCity(pickerCityId) ?? NEARBY_CITIES[0];
  const showOnboarding = !loading && settings !== null && !center;
  const showListSkeleton = loading || (refreshing && people.length === 0);

  return (
    <main className="nearby-view" data-testid="nearby-view">
      <header className="nearby-head">
        <button
          className="icon-btn soft nearby-back"
          onClick={onClose}
          aria-label="返回聊天"
          title="返回聊天"
        >
          <Icon name="back" size={18} />
        </button>
        <div className="nearby-head-title">
          <span className="eyebrow">DISCOVER</span>
          <h1>附近的人</h1>
        </div>
        <div className="nearby-head-actions">
          <span className="nearby-head-hint">
            <Icon name="shield" size={12} />
            距离为大致范围
          </span>
          <button
            className="icon-btn soft"
            onClick={() => void refresh()}
            disabled={loading || refreshing}
            aria-label="刷新附近的人"
            title="刷新"
          >
            <Icon name="refresh" size={18} />
          </button>
        </div>
      </header>

      <div className="nearby-scroll">
        {error && !loading ? (
          <div className="nearby-error">
            <Icon name="compass" size={26} />
            <b>暂时看不到附近的人</b>
            <p>{error}</p>
            <button className="ghost-btn" onClick={() => void refresh()}>
              <Icon name="refresh" size={15} />
              重试
            </button>
          </div>
        ) : null}

        {showOnboarding ? (
          <section className="nearby-onboarding">
            <span className="nearby-onboarding-icon">
              <Icon name="mapPin" size={30} />
            </span>
            <h2>先选一个位置</h2>
            <p>
              Paopao 用你的大致位置计算距离，找到身边的人。位置只保存在本机服务端，
              不会把经纬度展示给任何人，也可以随时关闭。
            </p>
            <div className="nearby-onboarding-actions">
              <button
                className="primary-btn"
                onClick={() => {
                  openPicker();
                  void useDeviceLocation();
                }}
              >
                <Icon name="compass" size={16} />
                使用我的位置
              </button>
              <button className="ghost-btn" onClick={openPicker}>
                选择城市与商圈
              </button>
            </div>
            <small>桌面版或没有定位权限时，可以用演示地点快速体验。</small>
          </section>
        ) : null}

        {center ? (
          <>
            <section className="nearby-location-card">
              <div className="nearby-location-main">
                <span className="nearby-location-pin">
                  <Icon name="mapPin" size={20} />
                </span>
                <div>
                  <span className="eyebrow">你的位置</span>
                  <b>{settings?.label || "已选择位置"}</b>
                  <small>
                    {settings?.updatedAt
                      ? `${formatRelative(settings.updatedAt)}更新`
                      : "刚刚更新"}
                    {" · 只用于计算距离"}
                  </small>
                </div>
                <button
                  className="ghost-btn compact"
                  data-testid="nearby-location-button"
                  onClick={openPicker}
                >
                  <Icon name="refresh" size={14} />
                  更换位置
                </button>
              </div>
              <div className="nearby-radius-row">
                <span className="nearby-radius-label">查看范围</span>
                <div className="nearby-radius-chips">
                  {NEARBY_RADII.map((item) => (
                    <button
                      key={item}
                      className={`nearby-radius-chip${
                        item === radius ? " active" : ""
                      }`}
                      data-testid={`nearby-radius-${item}`}
                      onClick={() => changeRadius(item)}
                      aria-pressed={item === radius}
                    >
                      {radiusLabel(item)}
                    </button>
                  ))}
                </div>
                <span className="nearby-count">
                  {refreshing ? "刷新中" : `${people.length} 人`}
                </span>
              </div>
            </section>

            <section
              className={`nearby-visibility${
                settings?.visible ? " visible" : ""
              }`}
            >
              <Avatar user={me} size={38} online={false} showMood={false} />
              <div className="nearby-visibility-text">
                <b>
                  {settings?.visible
                    ? "你正出现在附近的人里"
                    : "你还没有出现在附近的人里"}
                </b>
                <small>
                  {settings?.visible
                    ? "范围内的人能看到你的头像、距离和签名；随时可以隐藏"
                    : `开启后，${radiusLabel(radius)}内的人才能看到你`}
                </small>
              </div>
              <button
                className={`nearby-visible-btn${
                  settings?.visible ? " on" : ""
                }`}
                data-testid="nearby-visibility-toggle"
                onClick={() => void toggleVisible()}
                disabled={savingVisible}
              >
                {savingVisible
                  ? "保存中…"
                  : settings?.visible
                    ? "隐藏自己"
                    : "让附近的人看到我"}
              </button>
            </section>

            <div className="nearby-list" data-testid="nearby-list">
              {showListSkeleton ? (
                <>
                  <NearbySkeleton />
                  <NearbySkeleton />
                  <NearbySkeleton />
                </>
              ) : null}

              {!showListSkeleton && people.length === 0 ? (
                <div className="nearby-empty">
                  <span className="nearby-empty-icon">
                    <Icon name="compass" size={26} />
                  </span>
                  <b>{radiusLabel(radius)}内还没有人</b>
                  <p>
                    可以扩大查看范围，或者换一个更热闹的位置试试。
                  </p>
                  <div className="nearby-empty-actions">
                    {radius < 10000 ? (
                      <button
                        className="ghost-btn"
                        onClick={() => changeRadius(10000)}
                      >
                        扩大到 10km
                      </button>
                    ) : null}
                    <button className="ghost-btn" onClick={openPicker}>
                      换个位置
                    </button>
                  </div>
                </div>
              ) : null}

              {people.map((person) => (
                <article
                  className="nearby-person"
                  key={person.id}
                  data-testid="nearby-person"
                  data-user-id={person.id}
                >
                  <Avatar
                    user={person}
                    size={54}
                    online={person.online}
                    showMood={false}
                    viewable
                  />
                  <div className="nearby-person-main">
                    <div className="nearby-person-top">
                      <b>{person.name}</b>
                      {person.isFriend ? (
                        <span className="nearby-friend-chip">已认识</span>
                      ) : null}
                      {person.demo ? (
                        <span
                          className="nearby-demo-chip"
                          title="演示账号：用来演示附近的人，不会回复消息"
                        >
                          演示
                        </span>
                      ) : null}
                      <UserMoodTag mood={person.mood} />
                    </div>
                    <p>{person.bio || "这个人还没有写签名。"}</p>
                    <div className="nearby-person-meta">
                      <span className="nearby-distance">
                        <Icon name="mapPin" size={12} />
                        {formatDistance(person.distanceMeters)}
                      </span>
                      <span>
                        {person.demo
                          ? "演示数据 · 不会回复"
                          : person.online
                            ? "在线"
                            : person.sharedAt
                              ? `${formatRelative(person.sharedAt)}更新位置`
                              : "位置已更新"}
                      </span>
                    </div>
                  </div>
                  <button
                    className={`nearby-action${person.isFriend ? " friend" : ""}`}
                    data-testid="nearby-greet"
                    onClick={() => void startChat(person)}
                    disabled={greetingId === person.id}
                  >
                    <Icon
                      name={person.isFriend ? "message" : "spark"}
                      size={15}
                    />
                    {greetingId === person.id
                      ? "处理中"
                      : person.isFriend
                        ? "发消息"
                        : "打招呼"}
                  </button>
                </article>
              ))}
            </div>

            <p className="nearby-footnote">
              <Icon name="shield" size={13} />
              位置只用于计算大致距离，列表不会显示任何人的经纬度；关闭可见后立即隐藏。
            </p>
          </>
        ) : null}
      </div>

      <Modal
        open={pickerOpen}
        onClose={() => {
          if (locating) return;
          setPickerOpen(false);
          setLocateError(null);
        }}
        title="选择位置"
        subtitle="位置只用于计算附近的人，随时可以更换或隐藏自己。"
        width="md"
      >
        <button
          className="nearby-locate-btn"
          onClick={() => void useDeviceLocation()}
          disabled={locating}
          data-testid="nearby-use-device"
        >
          <span className="nearby-locate-icon">
            <Icon name="compass" size={20} />
          </span>
          <span>
            <b>{locating ? "正在定位…" : "使用我的位置"}</b>
            <small>
              {locating
                ? "正在获取坐标并识别地点名"
                : "浏览器或桌面版授权后自动定位"}
            </small>
          </span>
          <Icon name="chevronRight" size={16} />
        </button>

        {locateError ? (
          <div className="nearby-locate-error">{locateError}</div>
        ) : null}

        <div className="or-divider">
          <span>或者选择一个城市与商圈</span>
        </div>

        <div
          className="nearby-city-tabs"
          role="tablist"
          aria-label="选择城市"
        >
          {NEARBY_CITIES.map((city) => (
            <button
              key={city.id}
              type="button"
              role="tab"
              aria-selected={city.id === pickerCity.id}
              className={`nearby-city-tab${
                city.id === pickerCity.id ? " active" : ""
              }`}
              data-testid={`nearby-city-${city.id}`}
              onClick={() => setPickerCityId(city.id)}
            >
              {city.name}
            </button>
          ))}
        </div>

        <div className="nearby-city-caption">
          <b>{pickerCity.name}</b>
          <small>{pickerCity.areas.length} 个商圈</small>
        </div>

        <div className="nearby-preset-grid">
          {pickerCity.areas.map((area) => (
            <button
              key={area.id}
              className="nearby-preset"
              data-testid={`nearby-preset-${area.id}`}
              onClick={() => void choosePreset(area)}
              disabled={locating || Boolean(presetBusy)}
            >
              <b>{area.label}</b>
              <small>{area.detail}</small>
              {presetBusy === area.id ? (
                <span className="nearby-preset-busy">定位中…</span>
              ) : null}
            </button>
          ))}
        </div>

        <div className="modal-note">
          <Icon name="shield" size={15} />
          演示地点覆盖北京、上海、广州、深圳、杭州、成都；正式环境会优先使用系统定位。
        </div>
      </Modal>
    </main>
  );
}
