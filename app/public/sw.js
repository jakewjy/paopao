/**
 * 泡泡的 Service Worker：PWA 安装条件 + 离线提醒的 Web Push 通知。
 *
 * 浏览器（Chrome / Edge / Samsung Internet）判断一个网站能不能安装时，除了
 * manifest 之外还要求注册过带 fetch 处理器的 Service Worker。泡泡是实时聊天，
 * 页面、接口和 WebSocket 都必须拿最新内容，所以这里故意不做任何缓存：
 * fetch 监听器是空的，请求照常走网络，不会出现「装了却看到旧版本」的问题。
 * 页面更新仍然走 index.html 的 ?v= 和 /api/version 版本提示。
 *
 * push 是「离线提醒」：用户关掉页面 / App、锁屏或 PWA 被系统挂起后，服务端通过
 * 浏览器推送服务把**来电**和**新消息**送到这里，由系统弹出通知；点通知回到泡泡
 * 对应的会话。推送 payload 由 server/src/push.ts 组装：
 *   来电：{ kind: "call" | "missed-call", title, body, tag, callId?,
 *           conversationId?, callType? }
 *   消息：{ kind: "message", title, subtitle?, body, conversationId,
 *           tag: "paopao-<conversationId>", url: "/?c=<id>", silent }
 *   测试：{ kind: "test", title, body, tag }
 * 页面里的兜底通知（iOS / Android 不支持 new Notification() 时）也会通过
 * ServiceWorkerRegistration.showNotification() 走到本文件的 notificationclick。
 *
 * 通知里的 icon / badge 也带 ?v= 图标版本占位：构建时替换成图标内容哈希
 * （见 scripts/pwa-icon-version.mjs），换图标后通知不会继续显示旧图标。
 * 注意：占位符只能出现在下面两个 URL 里，不要写进注释（否则「缺占位就构建失败」
 * 的保护网会被注释绕过）。
 */

const DEFAULT_NOTIFICATION = {
  title: "泡泡",
  body: "有新的提醒，点击打开泡泡查看",
  icon: "/icons/icon-192.png?v=__PAOPAO_ICON_VERSION__",
  badge: "/icons/favicon-32.png?v=__PAOPAO_ICON_VERSION__",
};

self.addEventListener("install", () => {
  // 新版本直接接管，不等待旧页面全部关闭。
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  // 清掉旧版本 Service Worker 可能留下的缓存，避免升级后页面被旧资源卡住。
  event.waitUntil(
    (async () => {
      if (typeof caches === "undefined") return;
      const names = await caches.keys();
      await Promise.all(names.map((name) => caches.delete(name)));
      await self.clients.claim();
    })(),
  );
});

// 空处理器：浏览器默认行为不受影响（不拦截、不缓存），只为满足可安装条件。
self.addEventListener("fetch", () => {});

/**
 * 收到服务端推送：显示系统通知。
 * 解析失败也必须 showNotification —— 浏览器对「收到 push 却不显示通知」的
 * 站点会警告甚至撤销推送权限，所以兜底一条「泡泡」通知。
 */
self.addEventListener("push", (event) => {
  event.waitUntil(
    (async () => {
      let payload = null;
      try {
        payload = event.data ? event.data.json() : null;
      } catch {
        payload = null;
      }
      const data = payload && typeof payload === "object" ? payload : {};
      const kind = typeof data.kind === "string" ? data.kind : "message";
      const title =
        typeof data.title === "string" && data.title.trim()
          ? data.title
          : DEFAULT_NOTIFICATION.title;
      const body =
        typeof data.body === "string" && data.body.trim()
          ? data.body
          : DEFAULT_NOTIFICATION.body;
      const tag = typeof data.tag === "string" && data.tag ? data.tag : "paopao";
      const url = typeof data.url === "string" && data.url ? data.url : "/";
      const isCall = kind === "call";
      // 离线消息提醒：不常驻、不重新响铃；是否静音跟随服务端 payload
      // （例如收件人关掉了声音）。来电/未接/测试的既有行为保持不变。
      const isMessage = kind === "message";
      // 群消息的标题是群名，发送者昵称在 subtitle 里；和页面内 webNotify 一样
      // 拼成「发送者 \n 内容」两行，不然群消息只看得到内容看不到是谁发的。
      const subtitle =
        isMessage && typeof data.subtitle === "string" && data.subtitle.trim()
          ? data.subtitle.trim()
          : "";
      const messageBody = subtitle ? `${subtitle}\n${body}` : body;
      const options = {
        body: messageBody,
        tag,
        // 同一通来电用同一个 tag：后到的推送替换前一条，通知中心不会堆一列。
        icon: DEFAULT_NOTIFICATION.icon,
        badge: DEFAULT_NOTIFICATION.badge,
        // 来电不能自动消失：锁屏/离开电脑时也要一直等用户处理。
        // 消息通知不需要常驻，用户划走/处理掉就该消失。
        requireInteraction: isCall,
        // 同一通来电的后续推送要重新响铃/振动，而不是安静地替换旧通知。
        renotify: isCall,
        // 来电/未接/测试显式要求出声（系统通知默认音）；消息通知跟随 payload。
        silent: isMessage ? Boolean(data.silent) : false,
        // Android 上系统声音被静音时至少振动；不支持的平台会忽略。
        vibrate: isCall ? [400, 180, 400, 180, 700] : undefined,
        timestamp: Date.now(),
        // 保留服务端给的 conversationId / url 等字段，notificationclick 用它们路由。
        data: { ...data, url },
      };
      try {
        await self.registration.showNotification(title, options);
      } catch (error) {
        // 个别浏览器对某些 options 字段挑剔，退回最小配置，别把这次推送丢掉。
        await self.registration.showNotification(title, {
          body: messageBody,
          tag,
          data: { url },
        });
      }
    })(),
  );
});

/**
 * 点通知：优先聚焦已经打开的泡泡窗口并把要打开的会话转发给页面；
 * 没有打开的窗口时，按服务端给的 url（`/?c=<会话 id>`）新开一个，
 * 页面启动后会自己打开对应会话（见 App.tsx 的冷启动处理）。
 * 来电通知的 url 缺省为首页：打开泡泡后服务端会补送来电界面，行为保持不变。
 */
self.addEventListener("notificationclick", (event) => {
  const notification = event.notification;
  notification.close();
  const data = notification.data && typeof notification.data === "object" ? notification.data : {};
  const conversationId =
    typeof data.conversationId === "string" ? data.conversationId : "";
  const targetUrl =
    typeof data.url === "string" && data.url ? data.url : "/";
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({
        type: "window",
        includeUncontrolled: true,
      });
      for (const client of windows) {
        // 只聚焦同源窗口（理论上不会有别的，但多一层保险）。
        if (!client.url.startsWith(self.location.origin)) continue;
        try {
          await client.focus();
        } catch {
          // 窗口已被系统回收，继续找下一个。
          continue;
        }
        // 页面侧监听 navigator.serviceWorker 的 message 事件，打开对应会话。
        // 没有 conversationId 的通知（例如测试推送）只聚焦窗口。
        if (conversationId) {
          client.postMessage({
            type: "paopao:open-conversation",
            conversationId,
            url: targetUrl,
          });
        }
        return;
      }
      await self.clients.openWindow(targetUrl);
    })(),
  );
});
