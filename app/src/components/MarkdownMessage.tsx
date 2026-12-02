/**
 * AI 助手回复的 Markdown 安全渲染（AI_USER_ASSISTANT_SPEC.md §6.7）。
 *
 * 只服务「AI 助手发出的文本消息」：
 *  - 不引入 markdown 依赖、不用 dangerouslySetInnerHTML —— 自己把安全子集解析成 React 元素；
 *  - HTML / <script> / javascript: / data: 一律当纯文本，绝不生成可执行节点；
 *  - 支持：标题、粗体 / 斜体 / 删除线、行内代码、围栏代码块、列表（一层嵌套）、引用、
 *    分隔线、GFM 表格、http(s)/mailto 链接与裸链接、`![alt](url)`（不加载图片，显示为链接）。
 *
 * 复制 / 转发 / 搜索仍使用消息原始 Markdown 文本：本组件只影响显示。
 */
import { memo, useMemo, type ReactNode } from "react";

type Props = {
  /** 原始 Markdown 文本（消息 content，不改存储）。 */
  text: string;
  /** 追加 className：聊天里传 "message-text" 以复用气泡字号 / 时间戳布局。 */
  className?: string;
};

/** 只有 http/https/mailto 才生成 <a>；javascript: / data: / 其它协议一律不生成链接。 */
const SAFE_HREF = /^(?:https?:|mailto:)/i;

/** 渲染进 React 前再兜一层：去掉空白 / 控制字符混淆后必须仍是安全协议。 */
function sanitizeHref(raw: string): string | null {
  const value = String(raw ?? "").trim().replace(/^<|>$/g, "");
  if (!value) return null;
  const compact = value.replace(/[\u0000-\u0020\u00a0\u2028\u2029]+/g, "");
  return SAFE_HREF.test(compact) ? value : null;
}

/**
 * 裸链接末尾常见的标点不算 URL 的一部分。
 * 右括号要特殊处理：成对括号是 URL 的一部分（wiki 的 Foo_(bar)），
 * 只有多出来的落单 `)` 才当成句子标点去掉。
 */
function trimTrailingPunctuation(url: string): string {
  let value = url;
  while (/[.,;:!?，。；：！？、）\]}'"]$/.test(value)) {
    value = value.slice(0, -1);
  }
  while (value.endsWith(")")) {
    const open = (value.match(/\(/g) ?? []).length;
    const close = (value.match(/\)/g) ?? []).length;
    if (close <= open) break;
    value = value.slice(0, -1);
  }
  return value;
}

function renderAnchor(
  label: string,
  url: string,
  key: string,
): ReactNode {
  const href = sanitizeHref(url);
  // 不安全的链接（javascript: / data: …）只显示文字，绝不生成 <a>。
  if (!href) return <span key={key} className="md-link-text">{label || url}</span>;
  return (
    <a
      key={key}
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="md-link"
    >
      {label}
    </a>
  );
}

/** `![alt](url)`：不加载远程图片（防追踪 / IP 泄漏），显示成普通链接。 */
function renderImage(alt: string, url: string, key: string): ReactNode {
  const label = `图片：${alt || "未命名"}`;
  const href = sanitizeHref(url);
  if (!href) return <span key={key} className="md-image-text">{label}</span>;
  return (
    <a
      key={key}
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="md-image-link"
    >
      {label}
    </a>
  );
}

/**
 * 行内语法解析。返回 React 节点数组，所有文本节点都由 React 转义，
 * 所以 `<script>`、`<img onerror=…>` 这类内容只会原样显示成文字。
 */
function renderInline(text: string, keyBase: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  let buffer = "";
  let index = 0;
  let seq = 0;

  const flush = () => {
    if (buffer) {
      nodes.push(buffer);
      buffer = "";
    }
  };
  const push = (node: ReactNode) => {
    flush();
    nodes.push(node);
  };

  while (index < text.length) {
    const rest = text.slice(index);
    let match: RegExpExecArray | null = null;

    // 1) 行内代码：优先吃掉，内部不再解析。
    if (rest[0] === "`") {
      match = /^`([^`\n]+)`/.exec(rest);
      if (match) {
        push(
          <code className="md-code" key={`${keyBase}-c${seq++}`}>
            {match[1]}
          </code>,
        );
        index += match[0].length;
        continue;
      }
    }

    // 2) 图片：![alt](url)
    if (rest.startsWith("![")) {
      // URL 允许一层成对括号：wiki 链接 / 图片文件名里常见 (bar) / (1)，
      // 不能遇到第一个右括号就截断（否则 href 坏掉、还会残留一个 `)`）。
      match =
        /^!\[([^\]\n]*)\]\(((?:[^()\s]|\([^()\s]*\))+)(?:\s+["'][^"']*["'])?\)/.exec(
          rest,
        );
      if (match) {
        push(renderImage(match[1], match[2], `${keyBase}-img${seq++}`));
        index += match[0].length;
        continue;
      }
    }

    // 3) 链接：[文字](url)
    if (rest[0] === "[") {
      // 注意不要把 `(` 排除在字符类外：`[^()\s]` 允许普通字符，`\(…\)` 放行一层括号。
      match =
        /^\[([^\]\n]*)\]\(((?:[^()\s]|\([^()\s]*\))+)(?:\s+["'][^"']*["'])?\)/.exec(
          rest,
        );
      if (match) {
        const key = `${keyBase}-a${seq++}`;
        const label = match[1] || match[2];
        const href = sanitizeHref(match[2]);
        if (!href) {
          push(
            <span className="md-link-text" key={key}>
              {label}
            </span>,
          );
        } else {
          push(
            <a
              className="md-link"
              key={key}
              href={href}
              target="_blank"
              rel="noopener noreferrer"
            >
              {renderInline(label, `${key}-l`)}
            </a>,
          );
        }
        index += match[0].length;
        continue;
      }
    }

    // 4) 粗体 **文字** / __文字__
    if (rest.startsWith("**") || rest.startsWith("__")) {
      match =
        rest.startsWith("**")
          ? /^\*\*([^*\n]+)\*\*/.exec(rest)
          : /^__([^_\n]+)__/.exec(rest);
      if (match) {
        push(
          <strong key={`${keyBase}-b${seq++}`}>
            {renderInline(match[1], `${keyBase}-b${seq}`)}
          </strong>,
        );
        index += match[0].length;
        continue;
      }
    }

    // 5) 删除线 ~~文字~~
    if (rest.startsWith("~~")) {
      match = /^~~([^~\n]+)~~/.exec(rest);
      if (match) {
        push(
          <del key={`${keyBase}-d${seq++}`}>
            {renderInline(match[1], `${keyBase}-d${seq}`)}
          </del>,
        );
        index += match[0].length;
        continue;
      }
    }

    // 6) 斜体 *文字* / _文字_
    if (rest[0] === "*" && !rest.startsWith("**")) {
      match = /^\*([^*\n]+)\*/.exec(rest);
      if (match) {
        push(
          <em key={`${keyBase}-e${seq++}`}>
            {renderInline(match[1], `${keyBase}-e${seq}`)}
          </em>,
        );
        index += match[0].length;
        continue;
      }
    }
    if (rest[0] === "_" && !rest.startsWith("__")) {
      match = /^_([^_\n]+)_/.exec(rest);
      if (match) {
        push(
          <em key={`${keyBase}-e${seq++}`}>
            {renderInline(match[1], `${keyBase}-e${seq}`)}
          </em>,
        );
        index += match[0].length;
        continue;
      }
    }

    // 7) 裸链接：http(s)://…
    if (rest.startsWith("http://") || rest.startsWith("https://")) {
      match = /^https?:\/\/[^\s<>"']+/.exec(rest);
      if (match) {
        const url = trimTrailingPunctuation(match[0]);
        if (url.length > 8) {
          push(renderAnchor(url, url, `${keyBase}-u${seq++}`));
          index += url.length;
          continue;
        }
      }
    }

    // 普通字符：原样累积（React 会自动转义 < > & 等）。
    buffer += rest[0];
    index += 1;
  }

  flush();
  return nodes;
}

/** 表格一行拆成单元格；去掉首尾竖线，空行返回 []。 */
function splitTableRow(line: string): string[] {
  const trimmed = line.trim();
  if (!trimmed) return [];
  const withoutEdges = trimmed.replace(/^\|/, "").replace(/\|$/, "");
  return withoutEdges.split("|").map((cell) => cell.trim());
}

const TABLE_SEPARATOR =
  /^\s*\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)+\|?\s*$/;

const LIST_LINE = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;

type ListItem = {
  ordered: boolean;
  content: string;
  children: ListItem[];
};

function renderListItems(items: ListItem[], nested: boolean): ReactNode {
  if (items.length === 0) return null;
  const ordered = items[0].ordered;
  const Tag = ordered ? "ol" : "ul";
  return (
    <Tag className={`md-list${nested ? " md-list-nested" : ""}`}>
      {items.map((item, index) => (
        <li key={`li-${index}`}>
          {renderInline(item.content, `li-${nested}-${index}`)}
          {item.children.length > 0
            ? renderListItems(item.children, true)
            : null}
        </li>
      ))}
    </Tag>
  );
}

/** 段落：块内单换行保留为 <br>（AI 回复里常见「一行一个要点」）。 */
function renderParagraph(lines: string[], key: string): ReactNode {
  const nodes: ReactNode[] = [];
  lines.forEach((line, index) => {
    if (index > 0) nodes.push(<br key={`${key}-br${index}`} />);
    nodes.push(
      <span key={`${key}-l${index}`}>{renderInline(line, `${key}-l${index}`)}</span>,
    );
  });
  return <p key={key}>{nodes}</p>;
}

function isFenceStart(line: string): boolean {
  return /^\s*```/.test(line);
}
function isHeadingStart(line: string): boolean {
  return /^#{1,6}\s+/.test(line);
}
function isHr(line: string): boolean {
  return /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line);
}
function isQuoteStart(line: string): boolean {
  return /^\s*>\s?/.test(line);
}
function isListStart(line: string): boolean {
  return LIST_LINE.test(line);
}
function isTableStart(lines: string[], index: number): boolean {
  const line = lines[index] ?? "";
  if (!line.includes("|")) return false;
  const next = lines[index + 1] ?? "";
  return TABLE_SEPARATOR.test(next);
}

/**
 * 块级解析：按行扫描成安全的 React 元素。
 * 复杂 / 非子集语法一律降落成普通文本，绝不猜测生成 HTML。
 */
function parseMarkdown(source: string): ReactNode[] {
  const text = String(source ?? "").replace(/\r\n?/g, "\n");
  const lines = text.split("\n");
  const blocks: ReactNode[] = [];
  let index = 0;
  let blockSeq = 0;

  while (index < lines.length) {
    const line = lines[index];
    if (!line.trim()) {
      index += 1;
      continue;
    }

    // 围栏代码块 ```lang
    const fence = /^\s*```([A-Za-z0-9_+.#-]*)\s*$/.exec(line);
    if (fence) {
      const lang = fence[1];
      const codeLines: string[] = [];
      index += 1;
      while (index < lines.length && !/^\s*```\s*$/.test(lines[index])) {
        codeLines.push(lines[index]);
        index += 1;
      }
      if (index < lines.length) index += 1; // 吃掉结束围栏
      blocks.push(
        <pre className="md-pre" key={`pre-${blockSeq++}`}>
          <code className={lang ? `md-code-block language-${lang}` : "md-code-block"}>
            {codeLines.join("\n")}
          </code>
        </pre>,
      );
      continue;
    }

    // 标题 # ~ ######
    const heading = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (heading) {
      const level = heading[1].length;
      const Tag = `h${level}` as "h1" | "h2" | "h3" | "h4" | "h5" | "h6";
      blocks.push(
        <Tag className={`md-h md-h${level}`} key={`h-${blockSeq++}`}>
          {renderInline(heading[2], `h-${blockSeq}`)}
        </Tag>,
      );
      index += 1;
      continue;
    }

    // 分隔线 --- / *** / ___
    if (isHr(line)) {
      blocks.push(<hr className="md-hr" key={`hr-${blockSeq++}`} />);
      index += 1;
      continue;
    }

    // GFM 表格：表头 + |---| 分隔行
    if (isTableStart(lines, index)) {
      const header = splitTableRow(line);
      index += 2;
      const rows: string[][] = [];
      while (
        index < lines.length &&
        lines[index].trim() &&
        lines[index].includes("|")
      ) {
        rows.push(splitTableRow(lines[index]));
        index += 1;
      }
      const key = `table-${blockSeq++}`;
      blocks.push(
        <div className="md-table-wrap" key={key}>
          <table>
            <thead>
              <tr>
                {header.map((cell, cellIndex) => (
                  <th key={`th-${cellIndex}`}>
                    {renderInline(cell, `${key}-th${cellIndex}`)}
                  </th>
                ))}
              </tr>
            </thead>
            {rows.length > 0 && (
              <tbody>
                {rows.map((row, rowIndex) => (
                  <tr key={`tr-${rowIndex}`}>
                    {header.map((_, cellIndex) => (
                      <td key={`td-${cellIndex}`}>
                        {renderInline(
                          row[cellIndex] ?? "",
                          `${key}-td${rowIndex}-${cellIndex}`,
                        )}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            )}
          </table>
        </div>,
      );
      continue;
    }

    // 引用 > …
    if (isQuoteStart(line)) {
      const quoteLines: string[] = [];
      while (index < lines.length && isQuoteStart(lines[index])) {
        quoteLines.push(lines[index].replace(/^\s*>\s?/, ""));
        index += 1;
      }
      blocks.push(
        <blockquote className="md-quote" key={`q-${blockSeq++}`}>
          {quoteLines.map((quoteLine, quoteIndex) => (
            <span key={`ql-${quoteIndex}`}>
              {quoteIndex > 0 ? <br /> : null}
              {renderInline(quoteLine, `q-${blockSeq}-${quoteIndex}`)}
            </span>
          ))}
        </blockquote>,
      );
      continue;
    }

    // 列表：- / * / + / 1. ，支持再缩进一层
    if (isListStart(line)) {
      const roots: ListItem[] = [];
      let baseIndent: number | null = null;
      /** 顶层列表的编号类型：`- ` 和 `1. ` 混排时切成两个列表。 */
      let rootOrdered: boolean | null = null;
      while (index < lines.length) {
        const itemMatch = LIST_LINE.exec(lines[index]);
        if (!itemMatch) break;
        const indent = itemMatch[1].replace(/\t/g, "  ").length;
        if (baseIndent === null) baseIndent = indent;
        if (indent < baseIndent) break;
        const ordered = /^\d/.test(itemMatch[2]);
        const level = indent >= baseIndent + 2 ? 1 : 0;
        if (level === 0) {
          if (rootOrdered === null) rootOrdered = ordered;
          // 编号类型变了（例如无序列表结束、开始有序列表）：留给下一轮解析。
          else if (ordered !== rootOrdered) break;
        }
        const item: ListItem = {
          ordered,
          content: itemMatch[3],
          children: [],
        };
        if (level === 1 && roots.length > 0) {
          roots[roots.length - 1].children.push(item);
        } else {
          roots.push(item);
        }
        index += 1;
      }
      blocks.push(
        <div className="md-list-block" key={`list-${blockSeq++}`}>
          {renderListItems(roots, false)}
        </div>,
      );
      continue;
    }

    // 普通段落：收集到空行 / 下一个块级语法为止，段内单换行保留
    const paragraphLines: string[] = [];
    while (index < lines.length) {
      const current = lines[index];
      if (!current.trim()) break;
      if (paragraphLines.length > 0) {
        if (
          isFenceStart(current) ||
          isHeadingStart(current) ||
          isHr(current) ||
          isQuoteStart(current) ||
          isListStart(current) ||
          isTableStart(lines, index)
        ) {
          break;
        }
      }
      paragraphLines.push(current);
      index += 1;
    }
    if (paragraphLines.length === 0) {
      // 兜底：理论上不会走到这里，避免死循环。
      paragraphLines.push(line);
      index += 1;
    }
    blocks.push(renderParagraph(paragraphLines, `p-${blockSeq++}`));
  }

  return blocks;
}

/**
 * AI 助手回复的 Markdown 渲染器。
 * React.memo：消息内容不变时不重复解析；解析结果用 useMemo 缓存。
 */
export const MarkdownMessage = memo(function MarkdownMessage({
  text,
  className,
}: Props) {
  const blocks = useMemo(() => parseMarkdown(text), [text]);
  return (
    <div
      className={`ai-markdown${className ? ` ${className}` : ""}`}
      data-testid="ai-markdown"
    >
      {blocks}
    </div>
  );
});
