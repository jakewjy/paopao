/**
 * 别人发来的 .docx 不能直接信。
 *
 * docx-preview 的做法是把解压出来的 OOXML 逐节点翻译成真实 DOM 写进容器，
 * 文档里写的超链接、外链图片、嵌入对象都会原样变成可交互节点。于是正常排版
 * 之外还跟着两类风险：
 *
 *  - `javascript:` 链接：在预览里点一下，脚本就跑在本应用域名下，能读走
 *    localStorage 里的登录态，等于把账号交出去。
 *  - 外链图片 / 远程背景图：文档一打开就去对方服务器拉图，把「谁、什么时间、
 *    从哪个 IP 看过这份文档」告诉了发件人。
 *
 * 这里把这几个出口统一掐掉，只保留排版本身需要的东西。
 */
export function sanitizeDocxDom(container: HTMLElement): void {
  // 脚本 / 框架 / 插件类节点整棵删掉，连同里面的内容。
  for (const node of container.querySelectorAll(
    "script, iframe, frame, object, embed, link, meta, base, form",
  )) {
    node.remove();
  }

  for (const el of container.querySelectorAll<HTMLElement>("*")) {
    for (const attr of [...el.attributes]) {
      const name = attr.name.toLowerCase();

      // 内联事件处理器（onclick / onload / onerror …）全部移除。
      if (name.startsWith("on")) {
        el.removeAttribute(attr.name);
        continue;
      }

      const value = attr.value.trim();

      if (name === "href") {
        if (/^#/.test(value)) continue; // 文档内部锚点，安全
        if (/^https?:\/\//i.test(value)) {
          // 外部网页链接保留，但要新窗口打开且不带 referrer / opener。
          el.setAttribute("target", "_blank");
          el.setAttribute("rel", "noopener noreferrer nofollow");
          continue;
        }
        el.removeAttribute(attr.name); // javascript: / data: / file: …
        continue;
      }

      if (name === "src" || name === "xlink:href" || name === "poster") {
        // 只加载已经内联进文档的资源；远程 src 一律不加载。
        if (/^(data:image\/|blob:)/i.test(value)) continue;
        el.removeAttribute(attr.name);
        continue;
      }

      if (name === "style" && /url\(\s*['"]?(?!data:|blob:)/i.test(value)) {
        // 远程背景图同样会泄露访问行为，整条内联样式去掉。
        el.removeAttribute("style");
      }
    }
  }
}
