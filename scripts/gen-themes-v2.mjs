/**
 * gen-themes-v2.mjs — 一次性生成脚本
 * 把 24 款灰调高级主题落地为：
 *   1) app/src/themes.ts（注册表）
 *   2) app/src/themes.css（token + 缩略图 + 聊天区 + 造型）
 * 并打印 index.html 的 splash 调色板片段 + brandLogo.css 主题色片段，供后续替换。
 *
 * 设计：中性底 + 单一克制强调色（Chrome 思路），去纹理、去重渐变，统一明度。
 * 运行：node scripts/gen-themes-v2.mjs
 */
import { writeFileSync, readFileSync } from "node:fs";

/* ---------------- 数据：24 款主题（6 色 + 深色 6 色 + 元信息） ---------------- */
const THEMES = [
  { id:"mist", label:"云雾", hint:"灰调蓝", tone:"adaptive",
    c:{paper:"#f1f3f4",surface:"#ffffff",ink:"#202124",accent:"#4a6a96",muted:"#5f6368",couple:"#d6355c"},
    d:{paper:"#202124",surface:"#292a2d",ink:"#e8eaed",accent:"#8ba3c2",muted:"#9aa0a6",couple:"#f08ba0"} },
  { id:"pearl", label:"珍珠", hint:"暖白灰褐", tone:"adaptive",
    c:{paper:"#f5f3ef",surface:"#fdfcf9",ink:"#29251f",accent:"#8a7a62",muted:"#7a7367",couple:"#b5856f"},
    d:{paper:"#1a1813",surface:"#232119",ink:"#ece9e1",accent:"#b8a689",muted:"#9a9488",couple:"#d69079"} },
  { id:"oat", label:"燕麦", hint:"燕麦暖米", tone:"adaptive",
    c:{paper:"#f1ede4",surface:"#faf8f1",ink:"#2b2720",accent:"#7d6f56",muted:"#7d7465",couple:"#a87a62"},
    d:{paper:"#1a1710",surface:"#23201a",ink:"#ece8de",accent:"#b09a78",muted:"#9a9386",couple:"#c98a72"} },
  { id:"stone", label:"岩灰", hint:"冷灰蓝灰", tone:"adaptive",
    c:{paper:"#eef0f2",surface:"#fafafb",ink:"#232529",accent:"#56616c",muted:"#63676d",couple:"#a0726c"},
    d:{paper:"#17181a",surface:"#212326",ink:"#e8e9ea",accent:"#8b98a6",muted:"#8f949a",couple:"#c98a7c"} },
  { id:"fog", label:"雾灰", hint:"雾灰青蓝", tone:"adaptive",
    c:{paper:"#eceff3",surface:"#f7fafc",ink:"#22272e",accent:"#4a6673",muted:"#5f6b78",couple:"#9b6b7e"},
    d:{paper:"#14171b",surface:"#1e2227",ink:"#e6ebf0",accent:"#6f8fa0",muted:"#8b98a4",couple:"#c98a97"} },
  { id:"graphite", label:"石墨", hint:"石墨蓝灰", tone:"dark",
    c:{paper:"#1b1b1e",surface:"#26262a",ink:"#ededef",accent:"#8fa5c0",muted:"#9a9aa0",couple:"#d98a9e"},
    d:null },
  { id:"mistblue", label:"雾蓝", hint:"雾霾蓝", tone:"adaptive",
    c:{paper:"#ebf0f6",surface:"#f7fbfe",ink:"#1f2b3a",accent:"#456a8c",muted:"#5c6b7e",couple:"#a2647c"},
    d:{paper:"#141a22",surface:"#1e2630",ink:"#e6edf5",accent:"#6f90b0",muted:"#8b98a8",couple:"#d08a9c"} },
  { id:"indigo", label:"黛蓝", hint:"深靛蓝", tone:"adaptive",
    c:{paper:"#edf0f6",surface:"#fafbfe",ink:"#23283a",accent:"#3c4a72",muted:"#5c6278",couple:"#a05f7a"},
    d:{paper:"#151827",surface:"#1f2333",ink:"#e8eaf5",accent:"#8793bd",muted:"#8f95b0",couple:"#d08a9c"} },
  { id:"deepsea", label:"深海", hint:"深海青", tone:"dark",
    c:{paper:"#0c1a20",surface:"#15282f",ink:"#dae6ea",accent:"#4c8294",muted:"#7e949d",couple:"#d08a9c"},
    d:null },
  { id:"navy", label:"藏蓝", hint:"藏青蓝", tone:"dark",
    c:{paper:"#0f1523",surface:"#19202f",ink:"#e6eaf3",accent:"#667fa6",muted:"#8a93a8",couple:"#d08a9c"},
    d:null },
  { id:"celadon", label:"青瓷", hint:"青瓷绿", tone:"adaptive",
    c:{paper:"#ecf1ec",surface:"#f9fcf9",ink:"#222a25",accent:"#4f7b5f",muted:"#5f6e65",couple:"#a5697c"},
    d:{paper:"#131a15",surface:"#1c251f",ink:"#e2eae4",accent:"#6fa488",muted:"#84948a",couple:"#d08a9c"} },
  { id:"moss", label:"苔绿", hint:"苔藓绿", tone:"adaptive",
    c:{paper:"#eff0e4",surface:"#fafbf2",ink:"#272a1f",accent:"#6b7b3a",muted:"#6a6e5a",couple:"#a5697c"},
    d:{paper:"#17180f",surface:"#212318",ink:"#e8e9dd",accent:"#97a85c",muted:"#92957e",couple:"#d08a9c"} },
  { id:"sage", label:"鼠尾草", hint:"鼠尾草绿", tone:"adaptive",
    c:{paper:"#e9f1eb",surface:"#f9fcf9",ink:"#202b24",accent:"#3f7d63",muted:"#5f6f66",couple:"#a5697c"},
    d:{paper:"#101a14",surface:"#19241d",ink:"#e2ebe5",accent:"#6aa689",muted:"#85948b",couple:"#d08a9c"} },
  { id:"forest", label:"森林", hint:"森林绿", tone:"dark",
    c:{paper:"#0e1a14",surface:"#15241c",ink:"#dee8e2",accent:"#5ba17d",muted:"#7e9186",couple:"#d08a9c"},
    d:null },
  { id:"sandstone", label:"砂岩", hint:"砂岩暖", tone:"adaptive",
    c:{paper:"#f2ece2",surface:"#fbf8f0",ink:"#2a2520",accent:"#9a7b52",muted:"#786e5f",couple:"#a5697c"},
    d:{paper:"#191611",surface:"#232018",ink:"#ebe6dc",accent:"#c1a277",muted:"#999184",couple:"#d08a9c"} },
  { id:"dune", label:"沙丘", hint:"沙丘驼", tone:"adaptive",
    c:{paper:"#f3ecdf",surface:"#fbf7ee",ink:"#2c251f",accent:"#af8059",muted:"#7a6d5c",couple:"#a45e72"},
    d:{paper:"#1a150f",surface:"#242018",ink:"#ece5da",accent:"#d1a172",muted:"#9a8f7e",couple:"#d08a9c"} },
  { id:"honey", label:"蜜糖", hint:"蜜糖金", tone:"adaptive",
    c:{paper:"#f4eee1",surface:"#fbf7ed",ink:"#2b241c",accent:"#b7893c",muted:"#7c6f58",couple:"#a45e72"},
    d:{paper:"#191510",surface:"#23201a",ink:"#ece6d9",accent:"#d4a455",muted:"#9b8e76",couple:"#d08a9c"} },
  { id:"terracotta", label:"陶土", hint:"陶土红", tone:"adaptive",
    c:{paper:"#f3ebe4",surface:"#fbf6f1",ink:"#2c2420",accent:"#af6a4a",muted:"#7c6a60",couple:"#a04f62"},
    d:{paper:"#1a1410",surface:"#241d17",ink:"#ece3dc",accent:"#d18a66",muted:"#9a8b80",couple:"#c97883"} },
  { id:"rose", label:"玫瑰", hint:"玫瑰灰", tone:"adaptive",
    c:{paper:"#f3ebee",surface:"#fcf7f9",ink:"#2c2227",accent:"#b05670",muted:"#7a6470",couple:"#a03a56"},
    d:{paper:"#1a1317",surface:"#241b20",ink:"#eee1e6",accent:"#d17895",muted:"#9a8590",couple:"#c55f7a"} },
  { id:"lavender", label:"薰衣草", hint:"薰衣草紫", tone:"adaptive",
    c:{paper:"#efeef5",surface:"#faf8fd",ink:"#262230",accent:"#7a6aae",muted:"#6c647c",couple:"#a05f7a"},
    d:{paper:"#17151e",surface:"#211e2a",ink:"#eae7f2",accent:"#9d8cd0",muted:"#938ba6",couple:"#d08a9c"} },
  { id:"mauve", label:"灰紫", hint:"灰紫", tone:"adaptive",
    c:{paper:"#efe9f0",surface:"#faf6fb",ink:"#29222c",accent:"#8a5f7e",muted:"#756a7a",couple:"#a84e6a"},
    d:{paper:"#18141a",surface:"#221d25",ink:"#ece6ec",accent:"#b0819a",muted:"#978b9a",couple:"#d06a86"} },
  { id:"midnight", label:"午夜", hint:"星夜蓝", tone:"dark",
    c:{paper:"#0d1117",surface:"#161b22",ink:"#e6edf3",accent:"#6d8fb5",muted:"#8b949e",couple:"#ff7a9c"},
    d:null },
  { id:"ink", label:"墨色", hint:"墨蓝黑", tone:"dark",
    c:{paper:"#121316",surface:"#1b1c20",ink:"#eceaea",accent:"#9bb0e8",muted:"#98969a",couple:"#d08a9c"},
    d:null },
  { id:"obsidian", label:"曜石", hint:"曜石金", tone:"dark",
    c:{paper:"#141210",surface:"#1e1b18",ink:"#eee8e0",accent:"#c99a6a",muted:"#99928a",couple:"#d08a9c"},
    d:null },
];

/* ---------------- 颜色工具 ---------------- */
function hexToRgb(h){ h=h.replace('#',''); if(h.length===3)h=h.split('').map(c=>c+c).join(''); const n=parseInt(h,16); return {r:(n>>16)&255,g:(n>>8)&255,b:n&255}; }
function rgbToHex({r,g,b}){ const c=v=>Math.max(0,Math.min(255,Math.round(v))).toString(16).padStart(2,'0'); return '#'+c(r)+c(g)+c(b); }
function mix(a,b,t){ const A=hexToRgb(a),B=hexToRgb(b); return rgbToHex({r:A.r+(B.r-A.r)*t,g:A.g+(B.g-A.g)*t,b:A.b+(B.b-A.b)*t}); }
function lighten(h,t){ return mix(h,'#ffffff',t); }
function darken(h,t){ return mix(h,'#000000',t); }
function alpha(h,a){ const {r,g,b}=hexToRgb(h); return `rgba(${r}, ${g}, ${b}, ${a})`; }

/* ---------------- 派生 ---------------- */
function deriveLight(c){
  const lineBase = mix(c.ink, c.surface, 0.6);
  return {
    '--paper': c.paper,
    '--surface': c.surface,
    '--surface-2': mix(c.surface, c.paper, 0.55),
    '--cream': mix(c.paper, c.surface, 0.45),
    '--ink': c.ink,
    '--ink-soft': mix(c.ink, c.surface, 0.28),
    '--muted': c.muted,
    '--muted-2': mix(c.muted, c.surface, 0.4),
    '--line': alpha(lineBase, 0.16),
    '--line-strong': alpha(lineBase, 0.28),
    '--hairline': alpha(lineBase, 0.11),
    '--fill-1': alpha(lineBase, 0.06),
    '--fill-2': alpha(lineBase, 0.09),
    '--fill-3': alpha(lineBase, 0.14),
    '--fill-4': alpha(lineBase, 0.20),
    '--material-bar': alpha(c.surface, 0.90),
    '--material-panel': alpha(c.surface, 0.84),
    '--material-thick': alpha(c.surface, 0.96),
    '--material-overlay': alpha(darken(c.ink, 0.25), 0.30),
    '--blue': c.accent,
    '--blue-hover': lighten(c.accent, 0.08),
    '--blue-press': darken(c.accent, 0.08),
    '--blue-soft': alpha(c.accent, 0.10),
    '--blue-soft-2': alpha(c.accent, 0.16),
    '--accent': 'var(--blue)',
    '--accent-2': lighten(c.accent, 0.18),
    '--accent-soft': 'var(--blue-soft)',
    '--rose': 'var(--blue)',
    '--rose-soft': 'var(--blue-hover)',
    '--couple': c.couple,
    '--couple-2': lighten(c.couple, 0.12),
    '--couple-soft': alpha(c.couple, 0.10),
    '--shadow-xs': `0 1px 2px ${alpha(c.ink, 0.05)}`,
    '--shadow-sm': `0 1px 2px ${alpha(c.ink, 0.05)}, 0 4px 12px ${alpha(c.ink, 0.06)}`,
    '--shadow-md': `0 2px 6px ${alpha(c.ink, 0.06)}, 0 12px 32px ${alpha(c.ink, 0.09)}`,
    '--shadow-lg': `0 8px 24px ${alpha(c.ink, 0.09)}, 0 30px 70px ${alpha(c.ink, 0.14)}`,
    '--shadow': 'var(--shadow-lg)',
    '--theme-wall': `radial-gradient(60% 50% at 18% 8%, rgba(255,255,255,0.85), transparent 70%), linear-gradient(160deg, ${c.surface} 0%, ${c.paper} 100%)`,
    '--theme-shell': c.surface,
    '--theme-shell-border': alpha(lineBase, 0.28),
    '--theme-shell-shadow': `0 24px 60px ${alpha(c.ink, 0.14)}, 0 2px 6px ${alpha(c.ink, 0.05)}`,
    '--theme-ring': alpha(lineBase, 0.18),
  };
}

function deriveDark(d){
  return {
    '--paper': d.paper,
    '--surface': d.surface,
    '--surface-2': mix(d.surface, d.paper, 0.45),
    '--cream': mix(d.paper, d.surface, 0.5),
    '--ink': d.ink,
    '--ink-soft': mix(d.ink, d.paper, 0.22),
    '--muted': alpha(d.ink, 0.62),
    '--muted-2': alpha(d.ink, 0.42),
    '--line': alpha('#ffffff', 0.14),
    '--line-strong': alpha('#ffffff', 0.24),
    '--hairline': alpha('#ffffff', 0.11),
    '--fill-1': alpha('#ffffff', 0.05),
    '--fill-2': alpha('#ffffff', 0.08),
    '--fill-3': alpha('#ffffff', 0.13),
    '--fill-4': alpha('#ffffff', 0.20),
    '--material-bar': alpha(d.surface, 0.64),
    '--material-panel': alpha(d.surface, 0.58),
    '--material-thick': alpha(d.surface, 0.84),
    '--material-overlay': alpha('#000000', 0.54),
    '--blue': d.accent,
    '--blue-hover': lighten(d.accent, 0.08),
    '--blue-press': darken(d.accent, 0.08),
    '--blue-soft': alpha(d.accent, 0.18),
    '--blue-soft-2': alpha(d.accent, 0.26),
    '--accent': 'var(--blue)',
    '--accent-2': lighten(d.accent, 0.16),
    '--accent-soft': 'var(--blue-soft)',
    '--rose': 'var(--blue)',
    '--rose-soft': 'var(--blue-hover)',
    '--couple': d.couple,
    '--couple-2': lighten(d.couple, 0.12),
    '--couple-bubble': darken(d.couple, 0.14),
    '--couple-soft': alpha(d.couple, 0.16),
    '--shadow-xs': '0 1px 2px rgba(0,0,0,0.4)',
    '--shadow-sm': '0 1px 2px rgba(0,0,0,0.4), 0 4px 12px rgba(0,0,0,0.4)',
    '--shadow-md': '0 2px 6px rgba(0,0,0,0.45), 0 12px 32px rgba(0,0,0,0.5)',
    '--shadow-lg': '0 8px 24px rgba(0,0,0,0.5), 0 32px 80px rgba(0,0,0,0.6)',
    '--shadow': 'var(--shadow-lg)',
    '--theme-wall': `radial-gradient(60% 50% at 18% 8%, ${alpha(d.accent, 0.14)}, transparent 70%), linear-gradient(160deg, ${d.surface} 0%, ${d.paper} 100%)`,
    '--theme-shell': mix(d.surface, d.paper, 0.35),
    '--theme-shell-border': alpha('#ffffff', 0.14),
    '--theme-shell-shadow': '0 30px 70px rgba(0,0,0,0.55), 0 2px 8px rgba(0,0,0,0.4)',
    '--theme-ring': alpha('#ffffff', 0.14),
  };
}

function rnTokens(d){
  return {
    '--rn-accent': d.accent,
    '--rn-accent-ink': lighten(d.accent, 0.15),
    '--rn-bubble-in': d.surface,
    '--rn-rail': d.paper,
    '--rn-rail-tint': alpha(d.couple, 0.09),
    '--rn-selected': alpha(d.accent, 0.16),
    '--rn-rose': d.couple,
  };
}

function emitTokenBlock(pairs){
  return Object.entries(pairs).map(([k,v]) => `  ${k}: ${v};`).join('\n');
}

/* ---------------- 生成 themes.css ---------------- */
const FIXED_DARK = THEMES.filter(t => t.tone === 'dark').map(t => t.id);

function genCss(){
  const parts = [];
  parts.push(`/* ============================================================
   themes.css · 多主题皮肤层（默认 / 毛玻璃之外的 24 套）
   ------------------------------------------------------------
   主题清单见 app/src/themes.ts；本文件只做视觉：
   - 每套主题以 :root[data-skin="<id>"] 覆盖主题级 token，
     apple.css / moments.css 等组件层会自动跟着变；
   - 背景墙 / 外壳走 --theme-* 自定义属性 + 第 0 节引擎；
   - 设计：中性底 + 单一克制强调色（Chrome 思路），简约高级。
   加载顺序：glass.css → themes.css → glass-pages.css → device.css。
   ============================================================ */

/* ============================================================
   0. 主题引擎：给非默认、非毛玻璃的主题统一套背景与外壳
   ============================================================ */

html[data-skin]:not([data-skin="glass"]) body {
  background: var(--theme-wall, var(--paper));
  background-attachment: fixed;
  background-color: var(--paper);
}
html[data-skin]:not([data-skin="glass"]) #root { position: relative; z-index: 1; }
html[data-skin]:not([data-skin="glass"]) body::before {
  content: ""; position: fixed; inset: 0; z-index: 0; pointer-events: none;
  background: var(--theme-overlay, none);
  opacity: var(--theme-overlay-opacity, 1);
}
html[data-skin]:not([data-skin="glass"]) .app-shell {
  background: var(--theme-shell, var(--surface));
  border: 1px solid var(--theme-shell-border, var(--line));
  box-shadow: var(--theme-shell-shadow, var(--shadow-lg));
}
html[data-skin]:not([data-skin="glass"]) .auth-shell { background: var(--theme-wall, var(--paper)); }
html[data-skin]:not([data-skin="glass"]) .boot-screen { background: transparent; }
html[data-skin]:not([data-skin="glass"]) .auth-brand::before,
html[data-skin]:not([data-skin="glass"]) .auth-brand::after { border-color: var(--theme-ring, var(--line)); }
html[data-skin]:not([data-skin="glass"]) .miniapps-view { background-image: none; }
`);

  // 每个主题的 token 块
  THEMES.forEach((t, idx) => {
    const sec = idx + 1;
    parts.push(`/* ============================================================
   ${sec}. ${t.label} ${t.id} · ${t.tone === 'dark' ? '固定深色' : '浅色/深色自适应'}
   ============================================================ */
`);
    if (t.tone === 'dark') {
      const d = t.c;
      const tokens = { ...deriveDark(d), ...rnTokens(d) };
      parts.push(`:root[data-skin="${t.id}"] {
  color-scheme: dark;
${emitTokenBlock(tokens)}
}
`);
    } else {
      const light = deriveLight(t.c);
      parts.push(`:root[data-skin="${t.id}"] {
  color-scheme: light;
${emitTokenBlock(light)}
}

@media (prefers-color-scheme: dark) {
  :root[data-skin="${t.id}"]:not([data-appearance="light"]) {
    color-scheme: dark;
${emitTokenBlock(deriveDark(t.d))}
  }
}

:root[data-skin="${t.id}"][data-appearance="dark"] {
  color-scheme: dark;
${emitTokenBlock(deriveDark(t.d))}
}
`);
    }
  });

  // 缩略图
  parts.push(`/* ============================================================
   缩略图：设置页主题图库的纯 CSS 迷你预览
   ============================================================ */
.theme-choices { grid-template-columns: repeat(auto-fill, minmax(118px, 1fr)); gap: 8px; }
.theme-choice { padding: 7px; gap: 6px; }
.theme-choice-preview { height: 38px; }
.theme-choice-label b { font-size: 12px; }
.theme-choice-label small { font-size: 10px; }

:is(${THEMES.map(t=>`.theme-choice-preview-${t.id}`).join(',\n  ')}) i {
  position: absolute; display: block; border-radius: 3px;
}
:is(${THEMES.map(t=>`.theme-choice-preview-${t.id}`).join(',\n  ')}) i:nth-child(1) { left: 4px; top: 5px; bottom: 5px; width: 14px; }
:is(${THEMES.map(t=>`.theme-choice-preview-${t.id}`).join(',\n  ')}) i:nth-child(2) { left: 23px; right: 6px; top: 8px; bottom: 17px; }
:is(${THEMES.map(t=>`.theme-choice-preview-${t.id}`).join(',\n  ')}) i:nth-child(3) { left: 23px; right: 32px; bottom: 6px; height: 7px; }
`);

  THEMES.forEach(t => {
    const base = t.tone === 'dark' ? t.c : t.c;
    const surf = t.tone === 'dark' ? base.surface : base.surface;
    const accent = base.accent;
    const side = mix(base.surface, base.paper, 0.4);
    const wall = t.tone === 'dark'
      ? `linear-gradient(160deg, ${lighten(base.surface, 0.06)}, ${base.paper})`
      : `linear-gradient(160deg, ${lighten(base.paper, 0.2)}, ${base.paper})`;
    const border = t.tone === 'dark' ? 'rgba(255,255,255,0.14)' : alpha(base.ink, 0.18);
    parts.push(`.theme-choice-preview-${t.id} { background: ${wall}; }
.theme-choice-preview-${t.id} i:nth-child(1) { background: ${side}; }
.theme-choice-preview-${t.id} i:nth-child(2) { background: ${surf}; box-shadow: 0 0 0 1px ${border}; }
.theme-choice-preview-${t.id} i:nth-child(3) { background: ${accent}; }
`);
  });

  // 聊天区底色
  parts.push(`/* ============================================================
   聊天区底色：每套主题的「主舞台」简洁渐变
   ============================================================ */
html[data-skin]:not([data-skin="glass"]) .composer-wrap { background: transparent; }
html[data-skin]:not([data-skin="glass"]) .file-transfer-card {
  background: var(--surface-2); border: 1px solid var(--line);
  box-shadow: var(--shadow-sm); color: var(--ink);
}
html[data-skin]:not([data-skin="glass"]) .chat-drop {
  background: color-mix(in srgb, var(--surface) 88%, transparent);
  border-color: color-mix(in srgb, var(--accent) 42%, transparent);
}
`);
  THEMES.forEach(t => {
    const light = t.tone === 'dark' ? t.c : t.c;
    const a = t.tone === 'dark' ? light.accent : light.accent;
    parts.push(`:root[data-skin="${t.id}"] .chat,
:root[data-skin="${t.id}"] .chat.empty-chat {
  background:
    radial-gradient(90% 60% at 88% -6%, ${alpha(a, 0.14)}, transparent 70%),
    linear-gradient(180deg, ${light.surface} 0%, ${light.paper} 100%);
}
`);
  });

  // 深色聊天区（adaptive 主题）
  parts.push(`@media (prefers-color-scheme: dark) {
${THEMES.filter(t=>t.tone!=='dark').map(t => `  :root[data-skin="${t.id}"]:not([data-appearance="light"]) .chat,
  :root[data-skin="${t.id}"]:not([data-appearance="light"]) .chat.empty-chat {
    background:
      radial-gradient(90% 60% at 88% -6%, ${alpha(t.d.accent, 0.16)}, transparent 70%),
      linear-gradient(180deg, ${t.d.surface} 0%, ${t.d.paper} 100%);
  }`).join('\n')}
}
`);
  parts.push(`${THEMES.filter(t=>t.tone!=='dark').map(t => `:root[data-skin="${t.id}"][data-appearance="dark"] .chat,
:root[data-skin="${t.id}"][data-appearance="dark"] .chat.empty-chat {
  background:
    radial-gradient(90% 60% at 88% -6%, ${alpha(t.d.accent, 0.16)}, transparent 70%),
    linear-gradient(180deg, ${t.d.surface} 0%, ${t.d.paper} 100%);
}`).join('\n')}
`);

  // 造型：选中/焦点环（通用）
  parts.push(`/* ============================================================
   造型：选中文字 / 焦点环跟随主题强调色
   ============================================================ */
html[data-skin] ::selection { background: color-mix(in srgb, var(--blue) 24%, transparent); }
html[data-skin] :focus-visible { outline-color: color-mix(in srgb, var(--blue) 55%, transparent); }

/* ============================================================
   情侣会话强调底：深色主题用更深的 --couple-bubble，保证白字对比度
   ============================================================ */
:root[data-skin]:not([data-skin="glass"]):not([data-skin="default"])
  .chat.is-relationship[data-mode="couple"]
  .message-row.own .message-bubble:not(.failed) {
  background: var(--couple-bubble, var(--couple));
}
:root[data-skin]:not([data-skin="glass"]):not([data-skin="default"])
  .chat.is-relationship[data-mode="couple"] .send-btn {
  background: var(--couple-bubble, var(--couple));
}
`);
  return parts.join('\n');
}

/* ---------------- 生成 themes.ts ---------------- */
function genTs(){
  const ids = THEMES.map(t=>t.id);
  const union = ['default','glass',...ids].map(i=>`  | "${i}"`).join('\n');
  const rows = ['  { id: "default", label: "默认", hint: "Apple 纯色", tone: "adaptive" },',
    '  { id: "glass", label: "毛玻璃", hint: "中性磨砂", tone: "adaptive" },',
    ...THEMES.map(t=>`  { id: "${t.id}", label: "${t.label}", hint: "${t.hint}", tone: "${t.tone}" },`)];
  return `/**
 * 主题皮肤注册表（default + glass + 24 套灰调高级主题）。
 *
 * 这里是主题的「唯一事实」：UI 图库、设置页文案、验收脚本都从 THEMES 取。
 * CSS 侧的调色板在 themes.css，以 <html data-skin="<id>"> 为选择器，id 必须与本文件一致。
 */

export type ThemeId =
${union};

/** adaptive：浅色/深色各一套；dark：固定深色皮肤。 */
export type ThemeTone = "adaptive" | "dark";

export type ThemeDef = {
  id: ThemeId;
  label: string;
  hint: string;
  tone: ThemeTone;
};

export const THEMES: ThemeDef[] = [
${rows.join('\n')}
];

const THEME_IDS = new Set<string>(THEMES.map((theme) => theme.id));

export function isThemeId(value: unknown): value is ThemeId {
  return typeof value === "string" && THEME_IDS.has(value);
}

export function getThemeDef(id: ThemeId): ThemeDef {
  return THEMES.find((theme) => theme.id === id) ?? THEMES[0];
}
`;
}

/* ---------------- 生成 index.html splash 片段 ---------------- */
function genSplash(){
  const lines = THEMES.map(t => {
    if (t.tone === 'dark') {
      return `            ${t.id}: { dark: ["${t.c.paper}", "${t.c.ink}", "${t.c.accent}"] },`;
    }
    return `            ${t.id}: { light: ["${t.c.paper}", "${t.c.ink}", "${t.c.accent}"], dark: ["${t.d.paper}", "${t.d.ink}", "${t.d.accent}"] },`;
  });
  return lines.join('\n');
}

/* ---------------- 生成 brandLogo 片段 ---------------- */
function genBrandLogo(){
  const rows = [];
  THEMES.forEach(t => {
    const base = t.tone === 'dark' ? t.c : t.c;
    rows.push(`:root[data-skin="${t.id}"] {
  --brand-logo-a: ${darken(base.accent, 0.06)};
  --brand-logo-b: ${lighten(base.accent, 0.22)};
  --brand-dot-1: ${lighten(base.accent, 0.38)};
  --brand-dot-2: ${lighten(base.couple, 0.14)};
}`);
  });
  return rows.join('\n');
}

/* ---------------- 写文件 ---------------- */
writeFileSync('app/src/themes.ts', genTs(), 'utf8');
writeFileSync('app/src/themes.css', genCss(), 'utf8');
console.log('✓ 已写入 app/src/themes.ts 与 app/src/themes.css');

/* 更新 index.html 的 splash 调色板 + 固定深色判断 */
{
  const html = readFileSync('app/index.html', 'utf8');
  const sStart = html.indexOf('var splashPalettes = {');
  const sEnd = html.indexOf('};', sStart) + 2;
  if (sStart === -1 || sEnd <= 1) { console.error('✗ index.html 未找到 splashPalettes'); process.exit(1); }
  const newSplash = 'var splashPalettes = {\n' +
    '            glass: { light: ["#e9ebef", "#1d1d1f", "#007aff"], dark: ["#08080d", "#f5f5f7", "#0a84ff"] },\n' +
    genSplash() + '\n          };';
  let html2 = html.slice(0, sStart) + newSplash + html.slice(sEnd);
  const before = html2;
  html2 = html2.replace('theme === "midnight" ? paletteSet.dark', '(!paletteSet.light) ? paletteSet.dark');
  html2 = html2.replace('theme === "midnight" ? "dark"', '(!paletteSet.light) ? "dark"');
  if (html2 === before) { console.error('✗ index.html 固定深色判断替换失败'); process.exit(1); }
  writeFileSync('app/index.html', html2, 'utf8');
  console.log('✓ 已更新 app/index.html（splash 调色板 + 固定深色判断）');
}

/* 更新 brandLogo.css 的主题色块 */
{
  const logo = readFileSync('app/src/brandLogo.css', 'utf8');
  const lStart = logo.indexOf(':root[data-skin="glass"]');
  const lEnd = logo.indexOf('#root .brand-mark,');
  if (lStart === -1 || lEnd === -1) { console.error('✗ brandLogo.css 锚点未找到'); process.exit(1); }
  const newLogo = ':root[data-skin="glass"] {\n' +
    '  --brand-logo-a: #0a84ff;\n  --brand-logo-b: #5e5ce6;\n  --brand-dot-1: #64d2ff;\n  --brand-dot-2: #ff9f0a;\n}\n\n' +
    genBrandLogo();
  writeFileSync('app/src/brandLogo.css', logo.slice(0, lStart) + newLogo + '\n' + logo.slice(lEnd), 'utf8');
  console.log('✓ 已更新 app/src/brandLogo.css 主题色块');
}

console.log(`\n--- 固定深色主题（7 款）：${FIXED_DARK.join(', ')} ---`);
