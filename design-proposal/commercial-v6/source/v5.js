const ICONS = {
  message: '<path d="M21 11.5a8.4 8.4 0 0 1-12.1 7.5L3 20.5l1.5-5.8A8.5 8.5 0 1 1 21 11.5Z"/>',
  contacts: '<circle cx="9" cy="8" r="3.4"/><path d="M2.7 20a6.3 6.3 0 0 1 12.6 0"/><path d="M17 8.4a3 3 0 0 1 0 5.6M18.3 19a5.4 5.4 0 0 0-3.3-4.7"/>',
  discover: '<circle cx="12" cy="12" r="8.7"/><path d="m15.7 8.3-2 5.4-5.4 2 2-5.4 5.4-2Z"/>',
  user: '<circle cx="12" cy="8" r="3.7"/><path d="M4.5 21a7.5 7.5 0 0 1 15 0"/>',
  search: '<circle cx="10.8" cy="10.8" r="6.7"/><path d="m16 16 4.4 4.4"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  phone: '<path d="M7 3h3l2 5-2.2 1.3a14 14 0 0 0 4.9 4.9L16 12l5 2v3a2 2 0 0 1-2.2 2A17.5 17.5 0 0 1 5 3.2 2 2 0 0 1 7 3Z"/>',
  video: '<rect x="3" y="6" width="12" height="12" rx="2.5"/><path d="m15 10 6-3v10l-6-3"/>',
  more: '<circle cx="5" cy="12" r=".8"/><circle cx="12" cy="12" r=".8"/><circle cx="19" cy="12" r=".8"/>',
  sparkle: '<path d="m12 3 1.35 4.15L17.5 8.5l-4.15 1.35L12 14l-1.35-4.15L6.5 8.5l4.15-1.35L12 3Z"/><path d="m19 15 .65 2.1L21.7 17.8l-2.05.65L19 20.6l-.65-2.15-2.05-.65 2.05-.7L19 15ZM5 15l.55 1.7L7.3 17.4l-1.75.55L5 19.7l-.55-1.75L2.7 17.4l1.75-.7L5 15Z"/>',
  pin: '<path d="M12 17v5M8 3h8l-1 6 3 3v2H6v-2l3-3-1-6Z"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v8.5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z"/>',
  arrowUp: '<path d="M12 20V5M6 11l6-6 6 6"/>',
  chevron: '<path d="m9 18 6-6-6-6"/>',
  cloud: '<path d="M7 18.5a4.5 4.5 0 0 1-.6-8.96A6 6 0 0 1 18 10.5a4 4 0 0 1 0 8H7Z"/>',
  shield: '<path d="M12 3 20 6v5.7c0 4.6-3.1 7.9-8 9.3-4.9-1.4-8-4.7-8-9.3V6l8-3Z"/><path d="m9 12 2 2 4-4"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1-2.8 2.8-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.6v.2h-4V21a1.7 1.7 0 0 0-1-1.6 1.7 1.7 0 0 0-1.9.3l-.1.1L4.2 17l.1-.1a1.7 1.7 0 0 0 .3-1.9A1.7 1.7 0 0 0 3 14H2.8v-4H3a1.7 1.7 0 0 0 1.6-1 1.7 1.7 0 0 0-.3-1.9L4.2 7 7 4.2l.1.1A1.7 1.7 0 0 0 9 4.6a1.7 1.7 0 0 0 1-1.6V2.8h4V3a1.7 1.7 0 0 0 1 1.6 1.7 1.7 0 0 0 1.9-.3l.1-.1L19.8 7l-.1.1a1.7 1.7 0 0 0-.3 1.9 1.7 1.7 0 0 0 1.6 1h.2v4H21a1.7 1.7 0 0 0-1.6 1Z"/>',
  help: '<circle cx="12" cy="12" r="8.7"/><path d="M9.6 9a2.4 2.4 0 1 1 4 1.7c-.8.6-1.6 1.2-1.6 2.3M12 17h.01"/>',
  lock: '<rect x="4.5" y="10" width="15" height="10.5" rx="2.5"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>',
  image: '<rect x="3" y="4" width="18" height="16" rx="2.5"/><circle cx="8.5" cy="9.5" r="1.4"/><path d="m21 16-4.5-4.5L7 21"/>'
};
function icon(name, cls = '') { return `<svg class="ico ${cls}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name] || ''}</svg>`; }
function mark(size = 30) {
  return `<svg class="brand-mark" width="${size}" height="${size}" viewBox="0 0 32 32" aria-hidden="true"><rect x="0.5" y="0.5" width="31" height="31" rx="9" fill="currentColor"/><path d="M7.8 10.6C7.8 8.7 9.3 7.2 11.2 7.2h9.1c1.9 0 3.4 1.5 3.4 3.4v4.8c0 1.9-1.5 3.4-3.4 3.4h-5.7l-4.2 3.1c-.7.5-1.7 0-1.7-.9v-2.5a3.3 3.3 0 0 1-1-2.4v-5.5Z" fill="var(--panel)"/><circle cx="12.5" cy="12.8" r="1.1" fill="currentColor"/><circle cx="17.5" cy="12.8" r="1.1" fill="currentColor"/></svg>`;
}
const FILES = {
  lin: 'man-lin.jpg', su: 'woman-man.jpg', chen: 'man-chen.jpg', man: 'woman-gu.jpg', gu: 'woman-su.jpg'
};
function realAvatar(key, size = 40) {
  return `<img class="photo-avatar" style="width:${size}px;height:${size}px" src="../assets/photos/${FILES[key]}" alt="">`;
}
function groupAvatar() {
  return `<span class="group-avatar"><img src="../assets/photos/${FILES.lin}" alt=""><img src="../assets/photos/${FILES.su}" alt=""><img src="../assets/photos/${FILES.chen}" alt=""><img src="../assets/photos/${FILES.man}" alt=""></span>`;
}
function fileAvatar() {
  return `<span class="file-avatar">${icon('folder')}</span>`;
}
function railNav(active = '消息') {
  const items = [['消息','message'],['联系人','contacts'],['发现','discover'],['我','user']];
  return `<nav class="nav">${items.map(([label, ico]) => `<span class="nav-item ${label === active ? 'active' : ''}">${icon(ico)}<span>${label}</span></span>`).join('')}</nav>`;
}
const convs = [
  { key:'su', name:'苏晚', preview:'好，等你。', time:'15:01', active:true, online:true, pinned:true },
  { key:'chen', name:'陈默', preview:'可以，老地方。', time:'昨天' },
  { group:true, name:'周末小分队', preview:'周六早上九点，老地方集合。', time:'昨天' },
  { key:'man', name:'小满', preview:'照片 · 周末去这里？', time:'周一', unread:true },
  { key:'gu', name:'顾南', preview:'文件已经发你邮箱了', time:'周日' },
  { file:true, name:'文件传输助手', preview:'暂无文件', time:'周日' }
];
function convList(mobile = false) {
  return convs.map(c => {
    const av = c.group ? groupAvatar() : c.file ? fileAvatar() : realAvatar(c.key, mobile ? 42 : 40);
    return `<div class="${mobile ? 'm-conv' : 'conv'} ${c.active ? 'active' : ''}">
      ${av}
      <div class="${mobile ? 'm-copy' : 'conv-copy'}">
        <div class="${mobile ? 'm-name' : 'conv-line'}">
          <span class="${mobile ? '' : 'conv-name'}">${c.name}</span>${c.pinned ? `<span class="conv-pin">${icon('pin')}</span>` : ''}
          ${mobile ? '' : `<span class="conv-time">${c.time}</span>`}
        </div>
        <div class="${mobile ? 'm-preview' : 'conv-preview'}">${c.preview}</div>
      </div>
      ${mobile ? `<span class="m-time">${c.time}</span>` : ''}
      ${c.unread ? `<span class="unread-dot ${mobile ? 'm-badge' : ''}"></span>` : ''}
    </div>`;
  }).join('');
}
function day(text) { return `<div class="day">${text}</div>`; }
function meta(text, read = false) { return `<div class="msg-meta">${text}${read ? ' <span class="read">已读</span>' : ''}</div>`; }
const CAFE = `../assets/photos/cafe.jpg`;
function chatMessages(mobile = false) {
  return `${day('昨天 22:14')}
    <div class="msg other">${realAvatar('su', 28)}<div class="msg-body"><div class="bubble">到家了吗？</div>${meta('22:14')}</div></div>
    <div class="msg me"><div class="msg-body"><div class="bubble">到了，明天见。</div>${meta('22:15', true)}</div></div>
    ${day('今天 14:00')}
    <div class="msg other">${realAvatar('su', 28)}<div class="msg-body"><div class="bubble">下班了吗？我在楼下等你。</div>${meta('14:02')}</div></div>
    <div class="msg me"><div class="msg-body"><div class="bubble">刚出电梯。</div>${meta('14:03', true)}</div></div>
    <div class="msg me"><div class="msg-body"><div class="photo-bubble"><img src="${CAFE}" alt=""></div>${meta('14:04', true)}</div></div>
    <div class="msg other">${realAvatar('su', 28)}<div class="msg-body"><div class="bubble">给你点了热拿铁。</div>${meta('14:06')}</div></div>
    <div class="msg other">${realAvatar('su', 28)}<div class="msg-body"><div class="bubble voice"><span class="voice-bars"><i style="height:5px"></i><i style="height:12px"></i><i style="height:8px"></i><i style="height:15px"></i><i style="height:7px"></i><i style="height:10px"></i></span><span>0:08</span></div>${meta('14:08')}</div></div>
    <div class="msg me"><div class="msg-body"><div class="bubble">收到。</div>${meta('14:09', true)}</div></div>`;
}

function statusbar() {
  return `<div class="statusbar"><span>15:26</span><div class="status-icons"><span class="signal"><i></i><i></i><i></i><i></i><i></i></span><svg width="16" height="12" viewBox="0 0 16 12" fill="none"><path d="M1 4.5a10.7 10.7 0 0 1 14 0M3.3 7a7 7 0 0 1 9.4 0M5.7 9.5a3.5 3.5 0 0 1 4.6 0" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><circle cx="8" cy="11" r=".7" fill="currentColor"/></svg><span class="battery"><i></i></span></div></div>`;
}
function mobileHome() {
  return `<div class="phone">
    ${statusbar()}
    <header class="m-head"><h1 class="m-title">消息<small>3</small></h1><span class="icon-btn">${icon('search')}</span><span class="icon-btn">${icon('plus')}</span>${realAvatar('lin', 29)}</header>
    <div class="m-search">${icon('search')} 搜索</div>
    <div class="m-ai"><span class="ai-mark">${icon('sparkle')}</span><div class="ai-copy"><span class="ai-name">泡泡 AI</span><span class="ai-sub">帮你整理今天</span></div></div>
    <div class="m-scroll">${convList(true)}</div>
    <nav class="bottom-nav">
      <span class="tab active">${icon('message')}<span>消息</span><i class="dot"></i></span>
      <span class="tab">${icon('contacts')}<span>联系人</span></span>
      <span class="tab">${icon('discover')}<span>发现</span></span>
      <span class="tab">${icon('user')}<span>我</span></span>
    </nav><span class="homebar"></span>
  </div>`;
}
function mobileChat() {
  return `<div class="phone m-chat">
    ${statusbar()}
    <header class="m-chat-head"><span class="m-back">${icon('chevron')}</span>${realAvatar('su', 30)}<div class="m-chat-name"><b>苏晚</b><span><i class="online"></i> 在线 <em>· 第 583 天</em></span></div><span class="icon-btn">${icon('phone')}</span><span class="icon-btn">${icon('more')}</span></header>
    <div class="m-chat-body">${chatMessages(true)}</div>
    <div class="composer-wrap"><div class="composer">${icon('plus')}<span class="composer-field">写点什么…</span><span class="spark">${icon('sparkle')}</span><span class="send">${icon('arrowUp')}</span></div></div>
    <span class="homebar"></span>
  </div>`;
}


Object.assign(ICONS, {
  heart: '<path d="M20.8 4.7a5.4 5.4 0 0 0-7.6 0L12 5.9l-1.2-1.2a5.4 5.4 0 1 0-7.6 7.6L12 21l8.8-8.7a5.4 5.4 0 0 0 0-7.6Z"/>',
  layers: '<path d="m12 3 9 5-9 5-9-5 9-5Z"/><path d="m3 12 9 5 9-5M3 16l9 5 9-5"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M8 3v4M16 3v4M3 10h18"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  users: '<circle cx="9" cy="8" r="3.4"/><path d="M2.7 20a6.3 6.3 0 0 1 12.6 0"/><path d="M17 8.4a3 3 0 0 1 0 5.6M18.3 19a5.4 5.4 0 0 0-3.3-4.7"/>',
  grid: '<rect x="4" y="4" width="6" height="6" rx="1.5"/><rect x="14" y="4" width="6" height="6" rx="1.5"/><rect x="4" y="14" width="6" height="6" rx="1.5"/><rect x="14" y="14" width="6" height="6" rx="1.5"/>',
  smile: '<circle cx="12" cy="12" r="8.7"/><path d="M8.4 14.4a4.5 4.5 0 0 0 7.2 0"/><circle cx="9" cy="10" r=".7" fill="currentColor"/><circle cx="15" cy="10" r=".7" fill="currentColor"/>',
  bell: '<path d="M6 9a6 6 0 0 1 12 0c0 6.3 2 6.6 2 8.2H4c0-1.6 2-1.9 2-8.2Z"/><path d="M10 21a2 2 0 0 0 4 0"/>'
});
function composerHTML(placeholder = '写点什么…') {
  return `<div class="composer">${icon('plus')}<span class="composer-field">${placeholder}</span><span class="spark">${icon('sparkle')}</span><span class="send">${icon('arrowUp')}</span></div>`;
}
function bottomNav(active = '消息') {
  const tabs = [['消息','message'], ['空间','layers'], ['发现','discover'], ['我','user']];
  return `<nav class="bottom-nav">${tabs.map(([label, ico]) => `<span class="tab ${label === active ? 'active' : ''}">${icon(ico)}<span>${label}</span>${label === '消息' ? '<i class="dot"></i>' : ''}</span>`).join('')}</nav>`;
}
