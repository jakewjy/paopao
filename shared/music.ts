/**
 * 泡泡朋友圈「音乐卡片」的共享定义。
 *
 * 合规边界（见 MUSIC_SPEC.md）：
 * - 这里只有歌名 / 歌手 / 专辑 / 时长这类事实性元数据，不存放歌词、第三方封面或任何音频；
 * - `previewUrl` 只允许指向泡泡自己的演示音源或已获授权的音源；正式歌曲一律跳官方平台；
 * - 不接入、不破解 QQ 音乐 / 网易云音乐的会员接口。
 */

export type MusicSource = "qq" | "netease" | "demo";

/** 一首歌在朋友圈里需要的全部信息（也是发布时写进动态快照的结构）。 */
export type MusicSong = {
  id: string;
  title: string;
  artist: string;
  album?: string;
  source: MusicSource;
  /** 官方平台的搜索/播放页；演示音源没有。 */
  externalUrl?: string;
  /** 站内可播的授权音源；只有演示音源或已授权曲目才有。 */
  previewUrl?: string;
  /**
   * 正版专辑封面：授权后由版权方提供（其 CDN）或自托管到 /api/music/cover/。
   * 没有这个字段时，客户端按 coverSeed 生成程序化封面。
   */
  coverUrl?: string;
  /** 封面来源 / 授权说明（审计与展示用，例如「授权方：XX 音乐」）。 */
  coverCredit?: string;
  /** 没有授权封面时用来生成程序化封面的种子。 */
  coverSeed: string;
  durationMs?: number;
  /**
   * 演示用平台封面：QQ 音乐公开 CDN 的 300×300 专辑封面地址（热链，不下载）。
   * 仅作原型/内测占位，**没有授权**；上线前必须换成 coverUrl（授权素材）或关闭。
   */
  coverImageUrl?: string;
  /**
   * QQ 音乐公开分享页里的数字 songid（不是 songmid）。
   * 有它就在听歌面板嵌入 QQ 音乐官方外链播放器：封面和播放都由官方渲染，
   * 泡泡不复制封面图片。拿不到 id 的歌曲回退成「去官方平台听」。
   */
  qqSongId?: number;
};

/** 服务端快照与客户端展示共用；字段和 MusicSong 完全一致。 */
export type MomentMusic = MusicSong;

export const MUSIC_SOURCE_LABEL: Record<MusicSource, string> = {
  qq: "QQ音乐",
  netease: "网易云音乐",
  demo: "泡泡演示",
};

export const MUSIC_LIMITS = {
  /** 一次搜索最多返回多少首。 */
  maxResults: 120,
  /** 搜索词最大长度；再长直接截断。 */
  maxQuery: 30,
} as const;

/** 演示音源地址：服务端在内存里合成，不落盘、不涉及第三方版权。 */
export const MUSIC_DEMO_TRACKS = {
  summer: { path: "/api/music/demo/summer.wav", title: "夏日气泡" },
  night: { path: "/api/music/demo/night.wav", title: "晚风信号" },
  dawn: { path: "/api/music/demo/dawn.wav", title: "清晨回声" },
} as const;

function qqSearch(title: string, artist: string): string {
  return `https://y.qq.com/n/ryqq/search?w=${encodeURIComponent(
    `${title} ${artist}`,
  )}`;
}

function neteaseSearch(title: string, artist: string): string {
  return `https://music.163.com/#/search/m/?s=${encodeURIComponent(
    `${title} ${artist}`,
  )}&type=1`;
}

function song(
  id: string,
  title: string,
  artist: string,
  album: string,
  source: Exclude<MusicSource, "demo">,
  coverSeed: string,
  durationMs: number,
): MusicSong {
  return {
    id,
    title,
    artist,
    album,
    source,
    externalUrl:
      source === "qq" ? qqSearch(title, artist) : neteaseSearch(title, artist),
    coverSeed,
    durationMs,
  };
}

/**
 * QQ 音乐官方外链播放器地址：官方提供的嵌入组件（封面/播放均由平台提供）。
 * https://i.y.qq.com/n2/m/outchain/player/index.html?songid=<数字 id>&songtype=0
 */
export function qqOfficialPlayerUrl(songId: number): string {
  return `https://i.y.qq.com/n2/m/outchain/player/index.html?songid=${songId}&songtype=0`;
}

/**
 * 封面演示开关：true = 用平台公开 CDN 的封面热链做占位（内测/原型）；
 * false = 回退到程序化封面。上线前必须确认授权或设为 false。
 */
export const MUSIC_USE_PLATFORM_COVERS = true;

/**
 * 通过 QQ 音乐公开搜索结果核对过的数字 songid。
 * 只放确认过「歌名 + 歌手 + 专辑」对得上的；拿不准的宁可空着（回退到跳转链接）。
 */
const QQ_SONG_IDS: Record<string, number> = {
  song_qq_qingtian: 97773,
  song_ne_foam: 1530858,
  song_qq_fujisan: 260678,
  song_qq_juejiang: 4932451,
  song_qq_jiangnan: 9063002,
  song_ne_actor: 102636799,
  song_ne_shaonian: 218224537,
  song_ne_dayu: 106484214,
  song_qq_ruyuan: 326584182,
  song_ne_xiaoban: 107762070,
  song_qq_chengdu: 108963136,
  song_ne_yunyan: 204586755,
  song_qq_qilixiang: 102065756,
  song_qq_daoxiang: 449205,
  song_ne_pingfan: 7072290,
  song_ne_qifengle: 293700875,
  song_qq_guangnian: 200255722,
  song_qq_houlai: 4830150,
  song_qq_turan: 447807,
  song_ne_aiqing: 1313992,
  song_ne_gaogenxie: 624649,
  song_ne_suiyue: 105561551,
  song_qq_timian: 212606735,
  song_ne_banma: 5002692,
  song_ne_dongxiaojie: 5002691,
  song_ne_chunfeng: 107710806,
  song_ne_shanhai: 106230681,
  song_ne_mohe: 268686156,
  song_qq_guyongzhe: 331839675,
  song_qq_zheshijie: 309058164,
  song_extra_01: 718477,
  song_extra_02: 410316,
  song_extra_03: 102065750,
  song_extra_04: 107192078,
  song_extra_05: 97744,
  song_extra_06: 4830342,
  song_extra_07: 1313993,
  song_extra_08: 1251166,
  song_extra_09: 1313988,
  song_extra_10: 5063375,
  song_extra_11: 101014,
  song_extra_12: 330621486,
  song_extra_13: 215540451,
  song_extra_14: 104913384,
  song_extra_15: 5199848,
  song_extra_16: 4830286,
  song_extra_17: 4830288,
  song_extra_18: 5106429,
  song_extra_19: 107192538,
  song_extra_20: 5016169,
  song_extra_21: 5016168,
  song_extra_22: 640566299,
  song_extra_23: 126711573,
  song_extra_24: 9103820,
  song_extra_25: 1255742,
  song_extra_26: 273032704,
  song_extra_27: 105038610,
  song_extra_28: 4830766,
  song_extra_29: 101813361,
  song_extra_30: 102296985,
  song_extra_31: 102068222,
  song_extra_32: 2480942,
  song_extra_33: 5002687,
  song_extra_34: 4962658,
  song_extra_35: 105648715,
  song_extra_36: 8151482,
  song_extra_37: 4602,
  song_extra_38: 4830107,
  song_extra_39: 105876234,
  song_extra_40: 8145,
  song_extra_41: 4830164,
  song_extra_42: 104838718,
  song_extra_43: 1121156,
  song_extra_44: 4966546,
  song_extra_45: 125799316,
  song_extra_46: 100378,
  song_extra_47: 102204563,
  song_extra_48: 213212911,
  song_extra_49: 102677326,
  song_extra_50: 200380820,
  song_extra_51: 618107,
  song_extra_52: 4702389,
  song_extra_53: 1007827,
  song_extra_54: 228849602,
  song_extra_55: 639141,
  song_extra_56: 2156514,
  song_extra_57: 200369396,
  song_extra_58: 399932627,
  song_extra_59: 726295,
  song_extra_60: 256080895,
};

/** QQ 没有专辑 mid 时，用网易云公开 CDN 的封面兜底。 */
const NETEASE_COVER_URLS: Record<string, string> = {
  song_qq_xiaochou:
    "https://p2.music.126.net/vmCcDvD1H04e9gm97xsCqg==/109951163350929740.jpg",
  song_extra_22:
    "https://p2.music.126.net/vmCcDvD1H04e9gm97xsCqg==/109951163350929740.jpg",
  song_extra_23:
    "https://p2.music.126.net/vmCcDvD1H04e9gm97xsCqg==/109951163350929740.jpg",
  song_extra_45:
    "https://p2.music.126.net/Yu--DIhsQSoei6XQTrSUNA==/109951163200168756.jpg",
};

/** 与上面 songid 对应的专辑 mid，用来拼公开 CDN 的 300×300 封面地址。 */
const QQ_ALBUM_MIDS: Record<string, string> = {
  song_qq_qingtian: "000MkMni19ClKG",
  song_ne_foam: "002YFufr4bXZyI",
  song_qq_fujisan: "004Z85XP1c25b7",
  song_qq_juejiang: "002plCgA0zOyYF",
  song_qq_jiangnan: "000y5gq7449K9I",
  song_ne_actor: "003y8dsH2wBHlo",
  song_ne_shaonian: "004QnEHc3zjC7J",
  song_ne_dayu: "004Y7V4s3ug4cC",
  song_qq_ruyuan: "004Kbn3m2HV9Y3",
  song_ne_xiaoban: "004fAhFe0fdHYF",
  song_qq_chengdu: "000jE4g74VS43p",
  song_ne_yunyan: "004NFJ230yX0Nz",
  song_qq_qilixiang: "003DFRzD192KKD",
  song_qq_daoxiang: "002Neh8l0uciQZ",
  song_ne_pingfan: "002aRnZM0garaC",
  song_ne_qifengle: "002u9Brw2zqK6N",
  song_qq_guangnian: "001mTkmb4GJlh4",
  song_qq_houlai: "0017zqT34WuQwa",
  song_qq_turan: "0020I7sO0ayXhN",
  song_ne_aiqing: "003yQidc3s7P65",
  song_ne_gaogenxie: "002dOge41xlS8x",
  song_ne_suiyue: "000VCYiV3kOy1E",
  song_qq_timian: "001qYTzY2oyDyZ",
  song_ne_banma: "002VeS6r4L5fLZ",
  song_ne_dongxiaojie: "002VeS6r4L5fLZ",
  song_ne_chunfeng: "004Pr20l0ALlST",
  song_ne_shanhai: "0012smzU0w03JD",
  song_ne_mohe: "003JbcCj0BKtoz",
  song_qq_guyongzhe: "001uaPM93kxk1R",
  song_qq_zheshijie: "001fN0ks2oUDvX",
  song_extra_01: "0024bjiL2aocxT",
  song_extra_02: "002eFUFm2XYZ7z",
  song_extra_03: "003DFRzD192KKD",
  song_extra_04: "003RMaRI1iFoYd",
  song_extra_05: "000I5jJB3blWeN",
  song_extra_06: "000GDz8k03UOaI",
  song_extra_07: "003yQidc3s7P65",
  song_extra_08: "003J6fvc0bVJon",
  song_extra_09: "003yQidc3s7P65",
  song_extra_10: "001gqOnU3DTg2S",
  song_extra_11: "002aaUOS24kcwh",
  song_extra_12: "0033R2xQ2I0Uyf",
  song_extra_13: "003cKIKZ1J4Yyu",
  song_extra_14: "003c616O2Zlswm",
  song_extra_15: "0042miPf28nzum",
  song_extra_16: "003PIMo40rxcAn",
  song_extra_17: "003PIMo40rxcAn",
  song_extra_18: "000QgFcm0v8WaF",
  song_extra_19: "000dcZ9I1nzO62",
  song_extra_20: "004AhJHV3slLjN",
  song_extra_21: "004AhJHV3slLjN",
  song_extra_24: "0036eU2A4VBjo2",
  song_extra_25: "001gn7g54ZEIKb",
  song_extra_26: "000pVkCf3KsUQ9",
  song_extra_27: "002zEnlo3PTrlX",
  song_extra_28: "001HUiKw0QsiUb",
  song_extra_29: "0035f8nw11cjkf",
  song_extra_30: "002KSDg90IaScI",
  song_extra_31: "004GArUe26PXvZ",
  song_extra_32: "001sKd2l0dVkXa",
  song_extra_33: "002VeS6r4L5fLZ",
  song_extra_34: "003pvlsM2k3kE3",
  song_extra_35: "00311rbq3WqEaq",
  song_extra_36: "004PDB6S0DGTmZ",
  song_extra_37: "002mpuXH1P7UuJ",
  song_extra_38: "004gSiLx0vA4zH",
  song_extra_39: "004Jb90N04Uazg",
  song_extra_40: "002ehzTm0TxXC2",
  song_extra_41: "001DEgPu1004bl",
  song_extra_42: "0040aH1l3ykBRh",
  song_extra_43: "000D1ceU2ibOvS",
  song_extra_44: "002PjDkE14OUkV",
  song_extra_46: "003DMiXN1Tc7FK",
  song_extra_47: "001JqgRv0mRHEQ",
  song_extra_48: "001XtPF21kfMXb",
  song_extra_49: "0044dYsD2Y0lfN",
  song_extra_50: "0011IIJE3XYf9L",
  song_extra_51: "001JooFP2Yu9RI",
  song_extra_52: "001n8QT30kOhTD",
  song_extra_53: "003GDQSA1c4k5T",
  song_extra_54: "0010UePb4dyfoi",
  song_extra_55: "002Q1XUj3HBAzw",
  song_extra_56: "00287BmJ0OwPaA",
  song_extra_57: "001uSQEE2WdFLN",
  song_extra_58: "000dzJq61Doyrl",
  song_extra_59: "001J363q1UXyed",
  song_extra_60: "004ZFMF50m1Jg1",
};

/**
 * 内置演示曲库：只有元数据。
 * 顺序就是推荐列表顺序；正式曲库可以换成数据库导入/B2B 接口，前端不用改。
 */
const BASE_CATALOG: MusicSong[] = [
  song("song_qq_qingtian", "晴天", "周杰伦", "叶惠美", "qq", "sunny", 269000),
  song("song_ne_foam", "泡沫", "邓紫棋", "Xposed", "netease", "ocean", 259000),
  song("song_qq_fujisan", "富士山下", "陈奕迅", "What's Going On…?", "qq", "dusk", 259000),
  song("song_qq_juejiang", "倔强", "五月天", "神的孩子都在跳舞", "qq", "ember", 261000),
  song("song_qq_jiangnan", "江南", "林俊杰", "第二天堂", "qq", "mint", 271000),
  song("song_ne_actor", "演员", "薛之谦", "绅士", "netease", "ink", 261000),
  song("song_ne_shaonian", "年少有为", "李荣浩", "耳朵", "netease", "sand", 279000),
  song("song_qq_xiaochou", "消愁", "毛不易", "平凡的一天", "qq", "plum", 260000),
  song("song_ne_dayu", "大鱼", "周深", "大鱼", "netease", "deepsea", 313000),
  song("song_qq_ruyuan", "如愿", "王菲", "如愿", "qq", "rose", 264000),
  song("song_ne_xiaoban", "小半", "陈粒", "小梦大半", "netease", "berry", 272000),
  song("song_qq_chengdu", "成都", "赵雷", "无法长大", "qq", "forest", 328000),
  song("song_ne_yunyan", "云烟成雨", "房东的猫", "云烟成雨", "netease", "cloud", 270000),
  song("song_qq_qilixiang", "七里香", "周杰伦", "七里香", "qq", "breeze", 299000),
  song("song_qq_daoxiang", "稻香", "周杰伦", "魔杰座", "qq", "harvest", 223000),
  song("song_ne_pingfan", "平凡之路", "朴树", "猎户星座", "netease", "highway", 302000),
  song("song_ne_qifengle", "起风了", "买辣椒也用券", "起风了", "netease", "gale", 325000),
  song("song_qq_guangnian", "光年之外", "邓紫棋", "光年之外", "qq", "nebula", 235000),
  song("song_qq_houlai", "后来", "刘若英", "我等你", "qq", "memory", 341000),
  song("song_qq_turan", "突然好想你", "五月天", "后青春期的诗", "qq", "thunder", 353000),
  song("song_ne_aiqing", "爱情转移", "陈奕迅", "认了吧", "netease", "transfer", 259000),
  song("song_ne_gaogenxie", "红色高跟鞋", "蔡健雅", "若你碰到他", "netease", "heels", 201000),
  song("song_qq_timian", "体面", "于文文", "前任3：再见前任", "qq", "dignity", 282000),
  song("song_ne_suiyue", "岁月神偷", "金玟岐", "完美世界", "netease", "thief", 237000),
  song("song_ne_banma", "斑马斑马", "宋冬野", "安和桥北", "netease", "zebra", 276000),
  song("song_ne_dongxiaojie", "董小姐", "宋冬野", "安和桥北", "netease", "missdong", 304000),
  song("song_ne_chunfeng", "春风十里", "鹿先森乐队", "春风十里", "netease", "spring", 355000),
  song("song_ne_shanhai", "山海", "草东没有派对", "丑奴儿", "netease", "mountainsea", 235000),
  song("song_ne_mohe", "漠河舞厅", "柳爽", "漠河舞厅", "netease", "mohe", 290000),
  song("song_qq_guyongzhe", "孤勇者", "陈奕迅", "孤勇者", "qq", "hero", 256000),
  song("song_qq_zheshijie", "这世界那么多人", "莫文蔚", "这世界那么多人", "qq", "crowd", 285000),
  song("song_extra_01", "\u591c\u66f2", "\u5468\u6770\u4f26", "\u5341\u4e00\u6708\u7684\u8427\u90a6", "qq", "extra01", 226000),
  song("song_extra_02", "\u9752\u82b1\u74f7", "\u5468\u6770\u4f26", "\u6211\u5f88\u5fd9", "qq", "extra02", 239000),
  song("song_extra_03", "\u6401\u6d45", "\u5468\u6770\u4f26", "\u4e03\u91cc\u9999", "qq", "extra03", 240000),
  song("song_extra_04", "\u544a\u767d\u6c14\u7403", "\u5468\u6770\u4f26", "\u5468\u6770\u4f26\u7684\u5e8a\u8fb9\u6545\u4e8b", "qq", "extra04", 215000),
  song("song_extra_05", "\u7b80\u5355\u7231", "\u5468\u6770\u4f26", "\u8303\u7279\u897f", "netease", "extra05", 271000),
  song("song_extra_06", "\u5341\u5e74", "\u9648\u5955\u8fc5", "\u9ed1\u767d\u7070", "qq", "extra06", 205000),
  song("song_extra_07", "\u597d\u4e45\u4e0d\u89c1", "\u9648\u5955\u8fc5", "\u8ba4\u4e86\u5427", "qq", "extra07", 250000),
  song("song_extra_08", "\u6d6e\u5938", "\u9648\u5955\u8fc5", "U87", "qq", "extra08", 283000),
  song("song_extra_09", "\u6dd8\u6c70", "\u9648\u5955\u8fc5", "\u8ba4\u4e86\u5427", "qq", "extra09", 285000),
  song("song_extra_10", "\u4fee\u70bc\u7231\u60c5", "\u6797\u4fca\u6770", "\u56e0\u4f60\u800c\u5728", "netease", "extra10", 287000),
  song("song_extra_11", "\u66f9\u64cd", "\u6797\u4fca\u6770", "\u66f9\u64cd", "qq", "extra11", 242000),
  song("song_extra_12", "\u53ef\u60dc\u6ca1\u5982\u679c", "\u6797\u4fca\u6770", "\u65b0\u5730\u7403", "qq", "extra12", 298000),
  song("song_extra_13", "\u5012\u6570", "\u9093\u7d2b\u68cb", "\u6469\u5929\u52a8\u7269\u56ed", "qq", "extra13", 229000),
  song("song_extra_14", "\u6765\u81ea\u5929\u5802\u7684\u9b54\u9b3c", "\u9093\u7d2b\u68cb", "\u65b0\u7684\u5fc3\u8df3", "qq", "extra14", 245000),
  song("song_extra_15", "\u6e29\u67d4", "\u4e94\u6708\u5929", "\u7231\u60c5\u4e07\u5c81", "netease", "extra15", 269000),
  song("song_extra_16", "\u77e5\u8db3", "\u4e94\u6708\u5929", "\u77e5\u8db3", "qq", "extra16", 256000),
  song("song_extra_17", "\u604b\u7231ing", "\u4e94\u6708\u5929", "\u4e3a\u7231\u800c\u751f", "qq", "extra17", 169000),
  song("song_extra_18", "\u4e11\u516b\u602a", "\u859b\u4e4b\u8c26", "\u610f\u5916", "qq", "extra18", 248000),
  song("song_extra_19", "\u521a\u521a\u597d", "\u859b\u4e4b\u8c26", "\u521d\u5b66\u8005", "qq", "extra19", 250000),
  song("song_extra_20", "\u6a21\u7279", "\u674e\u8363\u6d69", "\u6a21\u7279", "netease", "extra20", 306000),
  song("song_extra_21", "\u674e\u767d", "\u674e\u8363\u6d69", "\u6a21\u7279", "qq", "extra21", 273000),
  song("song_extra_22", "\u50cf\u6211\u8fd9\u6837\u7684\u4eba", "\u6bdb\u4e0d\u6613", "\u5e73\u51e1\u7684\u4e00\u5929", "qq", "extra22", 170000),
  song("song_extra_23", "\u5e73\u51e1\u7684\u4e00\u5929", "\u6bdb\u4e0d\u6613", "\u5e73\u51e1\u7684\u4e00\u5929", "qq", "extra23", 260000),
  song("song_extra_24", "\u5306\u5306\u90a3\u5e74", "\u738b\u83f2", "\u5306\u5306\u90a3\u5e74", "qq", "extra24", 240000),
  song("song_extra_25", "\u7ea2\u8c46", "\u738b\u83f2", "\u5531\u6e38", "netease", "extra25", 256000),
  song("song_extra_26", "\u5929\u4e0b", "\u5f20\u6770", "\u660e\u5929\u8fc7\u540e", "qq", "extra26", 221000),
  song("song_extra_27", "\u9006\u6218", "\u5f20\u6770", "\u9006\u6218", "qq", "extra27", 231000),
  song("song_extra_28", "\u6709\u70b9\u751c", "\u6c6a\u82cf\u6cf7", "\u4e07\u6709\u5f15\u529b", "qq", "extra28", 235000),
  song("song_extra_29", "\u7d20\u989c", "\u8bb8\u5d69", "\u5bfb\u96fe\u542f\u793a", "qq", "extra29", 238000),
  song("song_extra_30", "\u6709\u4f55\u4e0d\u53ef", "\u8bb8\u5d69", "\u81ea\u5b9a\u4e49", "netease", "extra30", 241000),
  song("song_extra_31", "\u5947\u5999\u80fd\u529b\u6b4c", "\u9648\u7c92", "\u5982\u4e5f", "qq", "extra31", 253000),
  song("song_extra_32", "\u5357\u65b9\u59d1\u5a18", "\u8d75\u96f7", "\u8d75\u5c0f\u96f7", "qq", "extra32", 332000),
  song("song_extra_33", "\u5b89\u548c\u6865", "\u5b8b\u51ac\u91ce", "\u5b89\u548c\u6865\u5317", "qq", "extra33", 251000),
  song("song_extra_34", "\u5c71\u4e18", "\u674e\u5b97\u76db", "\u5c71\u4e18", "qq", "extra34", 405000),
  song("song_extra_35", "\u543b\u522b", "\u5f20\u5b66\u53cb", "\u543b\u522b", "netease", "extra35", 302000),
  song("song_extra_36", "\u5fd8\u60c5\u6c34", "\u5218\u5fb7\u534e", "\u5fd8\u60c5\u6c34", "qq", "extra36", 266000),
  song("song_extra_37", "\u670b\u53cb", "\u5468\u534e\u5065", "\u670b\u53cb", "qq", "extra37", 312000),
  song("song_extra_38", "\u5fc3\u592a\u8f6f", "\u4efb\u8d24\u9f50", "\u5fc3\u592a\u8f6f", "qq", "extra38", 350000),
  song("song_extra_39", "\u7231\u5982\u6f6e\u6c34", "\u5f20\u4fe1\u54f2", "\u5fc3\u4e8b", "qq", "extra39", 274000),
  song("song_extra_40", "\u9047\u89c1", "\u5b59\u71d5\u59ff", "The Moment", "netease", "extra40", 210000),
  song("song_extra_41", "\u52c7\u6c14", "\u6881\u9759\u8339", "\u52c7\u6c14", "qq", "extra41", 239000),
  song("song_extra_42", "\u5c0f\u5e78\u8fd0", "\u7530\u99a5\u7504", "\u6211\u7684\u5c11\u5973\u65f6\u4ee3 \u7535\u5f71\u539f\u58f0\u5e26", "qq", "extra42", 263000),
  song("song_extra_43", "\u552f\u4e00", "\u738b\u529b\u5b8f", "\u552f\u4e00", "qq", "extra43", 262000),
  song("song_extra_44", "\u666e\u901a\u670b\u53cb", "\u9676\u5586", "I'm OK", "qq", "extra44", 255000),
  song("song_extra_45", "\u65e5\u4e0d\u843d", "\u8521\u4f9d\u6797", "\u7279\u52a1J", "netease", "extra45", 213000),
  song("song_extra_46", "\u9690\u5f62\u7684\u7fc5\u8180", "\u5f20\u97f6\u6db5", "\u6f58\u6735\u62c9", "qq", "extra46", 224000),
  song("song_extra_47", "\u81f3\u5c11\u8fd8\u6709\u4f60", "\u6797\u5fc6\u83b2", "\u6797\u5fc6\u83b2's", "qq", "extra47", 274000),
  song("song_extra_48", "\u6162\u6162\u559c\u6b22\u4f60", "\u83ab\u6587\u851a", "\u6211\u4eec\u5728\u4e2d\u573a\u76f8\u9047", "qq", "extra48", 220000),
  song("song_extra_49", "\u5e74\u8f6e", "\u5f20\u78a7\u6668", "\u82b1\u5343\u9aa8 \u7535\u89c6\u5267\u539f\u58f0\u5e26", "qq", "extra49", 274000),
  song("song_extra_50", "\u51c9\u51c9", "\u6768\u5b97\u7eac", "\u4e09\u751f\u4e09\u4e16\u5341\u91cc\u6843\u82b1 \u7535\u89c6\u5267\u539f\u58f0\u5e26", "netease", "extra50", 333000),
  song("song_extra_51", "\u6625\u5929\u91cc", "\u6c6a\u5cf0", "\u4fe1\u4ef0\u5728\u7a7a\u4e2d\u98d8\u626c", "qq", "extra51", 279000),
  song("song_extra_52", "\u90a3\u4e9b\u82b1\u513f", "\u6734\u6811", "\u6211\u53bb2000\u5e74", "qq", "extra52", 295000),
  song("song_extra_53", "\u84dd\u83b2\u82b1", "\u8bb8\u5dcd", "\u65f6\u5149\u00b7\u6f2b\u6b65", "qq", "extra53", 270000),
  song("song_extra_54", "\u7eff\u8272", "\u9648\u96ea\u51dd", "\u7eff\u8272", "qq", "extra54", 269000),
  song("song_extra_55", "Love Story", "Taylor Swift", "Fearless", "netease", "extra55", 236000),
  song("song_extra_56", "Yellow", "Coldplay", "Parachutes", "qq", "extra56", 266000),
  song("song_extra_57", "Shape of You", "Ed Sheeran", "\u00f7 (Divide)", "qq", "extra57", 233000),
  song("song_extra_58", "Rolling in the Deep", "Adele", "21", "qq", "extra58", 229000),
  song("song_extra_59", "Just the Way You Are", "Bruno Mars", "Doo-Wops & Hooligans", "qq", "extra59", 220000),
  song("song_extra_60", "Blinding Lights", "The Weeknd", "After Hours", "netease", "extra60", 200000),
  {
    id: "song_demo_summer",
    title: "夏日气泡（演示音源）",
    artist: "泡泡实验室",
    album: "演示专辑",
    source: "demo",
    previewUrl: MUSIC_DEMO_TRACKS.summer.path,
    coverSeed: "bubble",
    durationMs: 19_900,
  },
  {
    id: "song_demo_night",
    title: "晚风信号（演示音源）",
    artist: "泡泡实验室",
    album: "演示专辑",
    source: "demo",
    previewUrl: MUSIC_DEMO_TRACKS.night.path,
    coverSeed: "night",
    durationMs: 26_700,
  },
  {
    id: "song_demo_dawn",
    title: "清晨回声（演示音源）",
    artist: "泡泡实验室",
    album: "演示专辑",
    source: "demo",
    previewUrl: MUSIC_DEMO_TRACKS.dawn.path,
    coverSeed: "dawn",
    durationMs: 22_300,
  },
];

/** 给内置曲目挂上核对过的 QQ 官方播放器 id 和演示封面地址。 */
export const MUSIC_CATALOG: MusicSong[] = BASE_CATALOG.map((song) => {
  const patch: Partial<MusicSong> = {};
  if (QQ_SONG_IDS[song.id]) patch.qqSongId = QQ_SONG_IDS[song.id];
  if (MUSIC_USE_PLATFORM_COVERS) {
    if (QQ_ALBUM_MIDS[song.id]) {
      patch.coverImageUrl = `https://y.gtimg.cn/music/photo_new/T002R300x300M000${QQ_ALBUM_MIDS[song.id]}.jpg`;
    } else if (NETEASE_COVER_URLS[song.id]) {
      patch.coverImageUrl = NETEASE_COVER_URLS[song.id];
    }
  }
  return Object.keys(patch).length ? { ...song, ...patch } : song;
});

/** 按 id 找内置曲目（服务端种子和测试会用到）。 */
export function findMusicSong(id: string): MusicSong | undefined {
  return MUSIC_CATALOG.find((item) => item.id === id);
}
