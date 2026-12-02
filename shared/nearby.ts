/**
 * 附近的人：前后端共用的范围选项、演示地点、距离计算和公开资料结构。
 *
 * 这里刻意只放「能给别人看」的字段。经纬度只存在于 users 表和服务端计算里，
 * 列表接口只下发圆整过的距离，避免把陌生人的精确位置暴露给任何人。
 */

import type { UserMood } from "./moods.ts";

export type LatLng = {
  lat: number;
  lng: number;
};

/** 可选的查看范围，单位米。 */
export const NEARBY_RADII = [1000, 3000, 5000, 10000] as const;
export type NearbyRadius = (typeof NEARBY_RADII)[number];
export const NEARBY_DEFAULT_RADIUS: NearbyRadius = 5000;

/** 一次最多返回多少人；先按距离排序再截断。 */
export const NEARBY_MAX_RESULTS = 60;

/** 地点标签最长字数；真实反查结果可能很长，截断后再落库。 */
export const NEARBY_LABEL_MAX = 24;

/**
 * 演示地点：桌面版没有系统定位、或者演示者不在北京时，用来快速体验。
 *
 * 按城市分组，每个城市给 6 个常用商圈。坐标取商圈中心点，只用于演示
 * 距离排序和范围筛选；正式环境仍然优先使用系统定位。
 */
export type NearbyArea = {
  id: string;
  cityId: string;
  /** 商圈名，例如「望京」。 */
  label: string;
  /** 更具体的地标，例如「望京 SOHO」。 */
  detail: string;
  lat: number;
  lng: number;
};

export type NearbyCity = {
  id: string;
  /** 城市名，例如「北京」。 */
  name: string;
  areas: readonly NearbyArea[];
};

export const NEARBY_CITIES: readonly NearbyCity[] = [
  {
    id: "beijing",
    name: "北京",
    areas: [
      { id: "wangjing", cityId: "beijing", label: "望京", detail: "望京 SOHO", lat: 39.9968, lng: 116.4815 },
      { id: "sanlitun", cityId: "beijing", label: "三里屯", detail: "太古里", lat: 39.9337, lng: 116.4551 },
      { id: "guomao", cityId: "beijing", label: "国贸", detail: "国贸商城", lat: 39.9087, lng: 116.4611 },
      { id: "zhongguancun", cityId: "beijing", label: "中关村", detail: "中关村广场", lat: 39.9838, lng: 116.3163 },
      { id: "wudaokou", cityId: "beijing", label: "五道口", detail: "五道口购物中心", lat: 39.9929, lng: 116.3377 },
      { id: "chaoyangpark", cityId: "beijing", label: "朝阳公园", detail: "朝阳公园南门", lat: 39.9436, lng: 116.4789 },
    ],
  },
  {
    id: "shanghai",
    name: "上海",
    areas: [
      { id: "lujiazui", cityId: "shanghai", label: "陆家嘴", detail: "东方明珠", lat: 31.2397, lng: 121.4998 },
      { id: "renminguangchang", cityId: "shanghai", label: "人民广场", detail: "南京西路", lat: 31.2304, lng: 121.4737 },
      { id: "jingansi", cityId: "shanghai", label: "静安寺", detail: "静安公园", lat: 31.223, lng: 121.4453 },
      { id: "xujiahui", cityId: "shanghai", label: "徐家汇", detail: "美罗城", lat: 31.194, lng: 121.437 },
      { id: "xintiandi", cityId: "shanghai", label: "新天地", detail: "石库门", lat: 31.2196, lng: 121.475 },
      { id: "wujiaochang", cityId: "shanghai", label: "五角场", detail: "大学路", lat: 31.3008, lng: 121.514 },
    ],
  },
  {
    id: "guangzhou",
    name: "广州",
    areas: [
      { id: "zhujiangxincheng", cityId: "guangzhou", label: "珠江新城", detail: "花城广场", lat: 23.1195, lng: 113.3245 },
      { id: "tianhecheng", cityId: "guangzhou", label: "天河城", detail: "体育西路", lat: 23.1325, lng: 113.3275 },
      { id: "beijinglu", cityId: "guangzhou", label: "北京路", detail: "北京路步行街", lat: 23.125, lng: 113.27 },
      { id: "kecun", cityId: "guangzhou", label: "客村", detail: "TIT 创意园", lat: 23.096, lng: 113.321 },
      { id: "pazhou", cityId: "guangzhou", label: "琶洲", detail: "琶洲会展中心", lat: 23.098, lng: 113.366 },
      { id: "baiyundong", cityId: "guangzhou", label: "白云公园", detail: "白云山南门", lat: 23.183, lng: 113.27 },
    ],
  },
  {
    id: "shenzhen",
    name: "深圳",
    areas: [
      { id: "futiancbd", cityId: "shenzhen", label: "福田 CBD", detail: "市民中心", lat: 22.541, lng: 114.058 },
      { id: "huaqiangbei", cityId: "shenzhen", label: "华强北", detail: "华强北步行街", lat: 22.547, lng: 114.087 },
      { id: "chegongmiao", cityId: "shenzhen", label: "车公庙", detail: "泰然九路", lat: 22.536, lng: 114.025 },
      { id: "nanshan", cityId: "shenzhen", label: "南山科技园", detail: "科技园地铁站", lat: 22.54, lng: 113.95 },
      { id: "houhai", cityId: "shenzhen", label: "后海", detail: "深圳湾公园", lat: 22.518, lng: 113.935 },
      { id: "dongmen", cityId: "shenzhen", label: "罗湖东门", detail: "东门老街", lat: 22.548, lng: 114.117 },
    ],
  },
  {
    id: "hangzhou",
    name: "杭州",
    areas: [
      { id: "wulin", cityId: "hangzhou", label: "武林广场", detail: "西湖文化广场", lat: 30.274, lng: 120.163 },
      { id: "xihu", cityId: "hangzhou", label: "西湖", detail: "湖滨步行街", lat: 30.246, lng: 120.15 },
      { id: "qianjiang", cityId: "hangzhou", label: "钱江新城", detail: "城市阳台", lat: 30.246, lng: 120.21 },
      { id: "binjiang", cityId: "hangzhou", label: "滨江", detail: "星光大道", lat: 30.208, lng: 120.21 },
      { id: "weilai", cityId: "hangzhou", label: "未来科技城", detail: "梦想小镇", lat: 30.283, lng: 120.01 },
      { id: "xiaoshan", cityId: "hangzhou", label: "萧山", detail: "湘湖", lat: 30.183, lng: 120.264 },
    ],
  },
  {
    id: "chengdu",
    name: "成都",
    areas: [
      { id: "chunxilu", cityId: "chengdu", label: "春熙路", detail: "太古里", lat: 30.657, lng: 104.081 },
      { id: "kuanzhai", cityId: "chengdu", label: "宽窄巷子", detail: "人民公园", lat: 30.67, lng: 104.054 },
      { id: "jianshelu", cityId: "chengdu", label: "建设路", detail: "建设路小吃街", lat: 30.673, lng: 104.117 },
      { id: "jiuyanqiao", cityId: "chengdu", label: "九眼桥", detail: "锦江河畔", lat: 30.643, lng: 104.087 },
      { id: "tianfusan", cityId: "chengdu", label: "天府三街", detail: "软件园", lat: 30.546, lng: 104.066 },
      { id: "xiongmao", cityId: "chengdu", label: "熊猫基地", detail: "熊猫大道", lat: 30.733, lng: 104.145 },
    ],
  },
];

export function findNearbyCity(id: string): NearbyCity | null {
  return NEARBY_CITIES.find((city) => city.id === id) ?? null;
}

/**
 * 根据坐标猜一个演示城市，用来决定位置弹窗默认展开哪个城市。
 * 只认 80 公里内的城市；不在列表里的城市返回 null（界面回退到北京）。
 */
export function nearestNearbyCity(lat: number, lng: number): NearbyCity | null {
  let best: { city: NearbyCity; meters: number } | null = null;
  for (const city of NEARBY_CITIES) {
    for (const area of city.areas) {
      const meters = haversineMeters({ lat, lng }, { lat: area.lat, lng: area.lng });
      if (!best || meters < best.meters) best = { city, meters };
    }
  }
  return best && best.meters <= 80_000 ? best.city : null;
}

/** 附近列表里展示的心情；和 UserMood 同一套字段（附近只给好友看心情）。 */
export type NearbyMood = UserMood;

/**
 * 附近的人公开资料。
 *
 * 注意：这里没有 phone、hasPassword、经纬度。附近的人不是好友，
 * 手机号等账号信息不应该因为一次定位就泄露出去。
 */
export type NearbyPerson = {
  id: string;
  name: string;
  avatarColor: string;
  avatarUrl?: string;
  bio: string;
  mood?: NearbyMood;
  /** 已经圆整过的距离，单位米；不返回原始坐标。 */
  distanceMeters: number;
  /** 单聊里已经有会话：按钮显示「发消息」而不是「打招呼」。 */
  isFriend: boolean;
  /** 服务端当前是否保持 WebSocket 连接。 */
  online: boolean;
  /** 对方最后一次分享位置的时间。 */
  sharedAt: number;
  /**
   * 演示账号（种子数据）：不会真的回消息。UI 必须标出来，不能和真实用户混排。
   */
  demo?: boolean;
};

/** 自己的附近设置。visible 只有在已经有坐标时才可能为 true。 */
export type NearbySettings = {
  visible: boolean;
  lat?: number;
  lng?: number;
  label?: string;
  updatedAt?: number;
};

export function isNearbyRadius(value: unknown): value is NearbyRadius {
  return (
    typeof value === "number" &&
    (NEARBY_RADII as readonly number[]).includes(value)
  );
}

export function isValidLatLng(lat: unknown, lng: unknown): boolean {
  return (
    typeof lat === "number" &&
    typeof lng === "number" &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    Math.abs(lat) <= 90 &&
    Math.abs(lng) <= 180
  );
}

/** 约 11 米精度：够算距离，又不会把用户的楼栋存进库里。 */
export function roundCoordinate(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

/** 两点球面距离（米）。 */
export function haversineMeters(a: LatLng, b: LatLng): number {
  const earthRadius = 6_371_000;
  const toRadians = (degrees: number) => (degrees * Math.PI) / 180;
  const dLat = toRadians(b.lat - a.lat);
  const dLng = toRadians(b.lng - a.lng);
  const lat1 = toRadians(a.lat);
  const lat2 = toRadians(b.lat);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * earthRadius * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * 展示/下发用的距离：1 公里内按 10 米、1 公里外按 100 米取整。
 * 取整既保护位置隐私，也让界面上的数字不跳来跳去。
 */
export function roundDistanceMeters(meters: number): number {
  if (!Number.isFinite(meters) || meters < 0) return 0;
  if (meters < 1000) {
    return Math.max(10, Math.round(meters / 10) * 10);
  }
  return Math.round(meters / 100) * 100;
}

export function formatDistance(meters: number): string {
  const rounded = roundDistanceMeters(meters);
  if (rounded < 1000) return `${rounded}m`;
  const kilometers = rounded / 1000;
  return `${kilometers < 10 ? kilometers.toFixed(1) : Math.round(kilometers)}km`;
}

/** 打招呼时由服务端写入的第一条消息。 */
export const NEARBY_GREETING = "嗨，在附近看到你，打个招呼～";
