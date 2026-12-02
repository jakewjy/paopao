const EXTRA = [
  ["夜曲", "周杰伦", "十一月的萧邦"],
  ["青花瓷", "周杰伦", "我很忙"],
  ["搁浅", "周杰伦", "七里香"],
  ["告白气球", "周杰伦", "周杰伦的床边故事"],
  ["简单爱", "周杰伦", "范特西"],
  ["十年", "陈奕迅", "黑白灰"],
  ["好久不见", "陈奕迅", "认了吧"],
  ["浮夸", "陈奕迅", "U87"],
  ["淘汰", "陈奕迅", "认了吧"],
  ["修炼爱情", "林俊杰", "因你而在"],
  ["曹操", "林俊杰", "曹操"],
  ["可惜没如果", "林俊杰", "新地球"],
  ["倒数", "邓紫棋", "摩天动物园"],
  ["来自天堂的魔鬼", "邓紫棋", "新的心跳"],
  ["温柔", "五月天", "爱情万岁"],
  ["知足", "五月天", "知足"],
  ["恋爱ing", "五月天", "为爱而生"],
  ["丑八怪", "薛之谦", "意外"],
  ["刚刚好", "薛之谦", "初学者"],
  ["模特", "李荣浩", "模特"],
  ["李白", "李荣浩", "模特"],
  ["像我这样的人", "毛不易", "平凡的一天"],
  ["平凡的一天", "毛不易", "平凡的一天"],
  ["匆匆那年", "王菲", "匆匆那年"],
  ["红豆", "王菲", "唱游"],
  ["天下", "张杰", "明天过后"],
  ["逆战", "张杰", "逆战"],
  ["有点甜", "汪苏泷", "万有引力"],
  ["素颜", "许嵩", "寻雾启示"],
  ["有何不可", "许嵩", "自定义"],
  ["奇妙能力歌", "陈粒", "如也"],
  ["南方姑娘", "赵雷", "赵小雷"],
  ["安和桥", "宋冬野", "安和桥北"],
  ["山丘", "李宗盛", "山丘"],
  ["吻别", "张学友", "吻别"],
  ["忘情水", "刘德华", "忘情水"],
  ["朋友", "周华健", "朋友"],
  ["心太软", "任贤齐", "心太软"],
  ["爱如潮水", "张信哲", "心事"],
  ["遇见", "孙燕姿", "The Moment"],
  ["勇气", "梁静茹", "勇气"],
  ["小幸运", "田馥甄", "我的少女时代 电影原声带"],
  ["唯一", "王力宏", "唯一"],
  ["普通朋友", "陶喆", "I'm OK"],
  ["日不落", "蔡依林", "特务J"],
  ["隐形的翅膀", "张韶涵", "潘朵拉"],
  ["至少还有你", "林忆莲", "林忆莲's"],
  ["慢慢喜欢你", "莫文蔚", "我们在中场相遇"],
  ["年轮", "张碧晨", "花千骨 电视剧原声带"],
  ["凉凉", "杨宗纬", "三生三世十里桃花 电视剧原声带"],
  ["春天里", "汪峰", "信仰在空中飘扬"],
  ["那些花儿", "朴树", "我去2000年"],
  ["蓝莲花", "许巍", "时光·漫步"],
  ["绿色", "陈雪凝", "绿色"],
  ["Love Story", "Taylor Swift", "Fearless"],
  ["Yellow", "Coldplay", "Parachutes"],
  ["Shape of You", "Ed Sheeran", "÷ (Divide)"],
  ["Rolling in the Deep", "Adele", "21"],
  ["Just the Way You Are", "Bruno Mars", "Doo-Wops & Hooligans"],
  ["Blinding Lights", "The Weeknd", "After Hours"],
];

const norm = (text) => String(text ?? "").replace(/[（(].*?[)）]/g, "").replace(/\s+/g, "").toLowerCase();
const bad = /live|伴奏|remix|dj版|翻唱|cover|试听|片段|铃声|0\.8x|降调|升调/i;

async function lookup([title, artist, album], index) {
  const url = `https://c.y.qq.com/soso/fcgi-bin/client_search_cp?format=json&w=${encodeURIComponent(`${title} ${artist}`)}&p=1&n=10`;
  const res = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0", Referer: "https://y.qq.com/" } });
  const data = await res.json();
  const list = data?.data?.song?.list ?? [];
  const t = norm(title), a = norm(artist), al = norm(album);
  let best = null;
  for (const item of list) {
    const name = norm(item.songname ?? "");
    const singers = (item.singer ?? []).map((s) => norm(s.name ?? "")).join(",");
    const albumName = norm(item.albumname ?? "");
    let score = 0;
    if (name === t) score += 5;
    else if (name.includes(t)) score += 2;
    if (singers.includes(a)) score += 4;
    if (al && albumName === al) score += 2;
    if (bad.test(item.songname ?? "")) score -= 4;
    if (!item.albumid) score -= 1;
    if (!best || score > best.score) best = { score, item };
  }
  if (!best || best.score < 7) {
    return { id: `song_extra_${String(index + 1).padStart(2, "0")}`, title, artist, album, failed: true, candidate: best ? { score: best.score, name: best.item.songname, singer: (best.item.singer ?? []).map((s) => s.name).join("/"), album: best.item.albumname, albummid: best.item.albummid, songid: best.item.songid } : null };
  }
  const item = best.item;
  return {
    id: `song_extra_${String(index + 1).padStart(2, "0")}`,
    title,
    artist,
    album,
    qqSongId: item.songid,
    albummid: item.albummid,
    qqAlbum: item.albumname,
    durationMs: Math.round(Number(item.interval ?? 0) * 1000),
    score: best.score,
  };
}

const out = [];
for (let i = 0; i < EXTRA.length; i += 1) {
  try { out.push(await lookup(EXTRA[i], i)); } catch (error) { out.push({ id: `song_extra_${String(i + 1).padStart(2, "0")}`, title: EXTRA[i][0], artist: EXTRA[i][1], album: EXTRA[i][2], failed: true, error: error.message }); }
}
console.log(JSON.stringify(out, null, 2));
