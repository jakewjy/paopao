/**
 * 浏览器里的轻量 xlsx 预览：用 jszip 解开 OOXML，读 workbook / sharedStrings /
 * styles / worksheet，再生成可以直接排成 <table> 的行列数据。
 *
 * 目标不是做完整 Excel：公式不重算（只显示缓存值）、条件格式/图表/透视表不渲染；
 * 但共享字符串、内联字符串、数字/百分比/日期格式、合并单元格、列宽行高、多个
 * 工作表、字体/填充色这些「打开就能看懂」的部分都尽量还原。
 *
 * 数据量有硬上限：手机上把几万行 DOM 一次排出来会卡死，超出后显示提示并保留
 * 下载入口。真正的完整内容仍然通过「下载」拿原文件。
 */

import JSZip from "jszip";

export type XlsxCellStyle = {
  bold: boolean;
  italic: boolean;
  color: string;
  background?: string;
  fontSize: number;
  align?: "left" | "center" | "right";
  wrap: boolean;
  numFmtId: number;
  formatCode?: string;
};

export type XlsxCell = {
  text: string;
  title?: string;
  styleId: number;
  rowSpan?: number;
  colSpan?: number;
  /** 被合并单元格盖住的位置，不再渲染 <td>。 */
  covered?: boolean;
};

export type XlsxSheet = {
  name: string;
  rows: Array<Array<XlsxCell | null>>;
  styles: XlsxCellStyle[];
  colWidths: number[];
  rowHeights: number[];
  truncated: boolean;
  totalRows: number;
  totalCols: number;
};

export type XlsxPreview = {
  sheets: XlsxSheet[];
  date1904: boolean;
};

export class XlsxPreviewError extends Error {}

/** 一次最多排这么多行 / 列 / 单元格，超出显示提示。 */
export const XLSX_MAX_ROWS = 600;
export const XLSX_MAX_COLS = 60;
export const XLSX_MAX_CELLS = 30000;

/** 单个 XML 解压后的上限：防止 zip 炸弹把浏览器内存打满。 */
const MAX_XML_BYTES = 40 * 1024 * 1024;

const DEFAULT_STYLE: XlsxCellStyle = {
  bold: false,
  italic: false,
  color: "#1f2937",
  fontSize: 12,
  wrap: true,
  numFmtId: 0,
};

const DATE_FORMAT_IDS = new Set([
  14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36,
  45, 46, 47, 50, 51, 52, 53, 54, 55, 56, 57, 58,
]);

/** 主题色顺序：lt1, dk1, lt2, dk2, accent1..6, hlink, folHlink。 */
const DEFAULT_THEME = [
  "#ffffff",
  "#000000",
  "#e7e6e6",
  "#44546a",
  "#4472c4",
  "#ed7d31",
  "#a5a5a5",
  "#ffc000",
  "#5b9bd5",
  "#70ad47",
  "#0563c1",
  "#954f72",
];

/** Excel 内置数字格式。自定义格式在 styles.xml 的 <numFmts> 里另存。 */
const BUILTIN_FORMATS: Record<number, string> = {
  0: "General",
  1: "0",
  2: "0.00",
  3: "#,##0",
  4: "#,##0.00",
  9: "0%",
  10: "0.00%",
  11: "0.00E+00",
  12: "# ?/?",
  13: "# ??/??",
  14: "mm-dd-yy",
  15: "d-mmm-yy",
  16: "d-mmm",
  17: "mmm-yy",
  18: "h:mm AM/PM",
  19: "h:mm:ss AM/PM",
  20: "h:mm",
  21: "h:mm:ss",
  22: "m/d/yy h:mm",
  37: "#,##0 ;(#,##0)",
  38: "#,##0 ;[Red](#,##0)",
  39: "#,##0.00;(#,##0.00)",
  40: "#,##0.00;[Red](#,##0.00)",
  45: "mm:ss",
  46: "[h]:mm:ss",
  47: "mmss.0",
  48: "##0.0E+0",
  49: "@",
};

const INDEXED_COLORS = [
  "#000000",
  "#ffffff",
  "#ff0000",
  "#00ff00",
  "#0000ff",
  "#ffff00",
  "#ff00ff",
  "#00ffff",
  "#000000",
  "#ffffff",
  "#ff0000",
  "#00ff00",
  "#0000ff",
  "#ffff00",
  "#ff00ff",
  "#00ffff",
  "#800000",
  "#008000",
  "#000080",
  "#808000",
  "#800080",
  "#008080",
  "#c0c0c0",
  "#808080",
];

type RawCell = {
  text: string;
  isText: boolean;
  styleId: number;
  formula?: string;
};

type ParsedStyles = {
  list: XlsxCellStyle[];
};

type ZipReader = {
  text: (path: string) => Promise<string | null>;
  exists: (path: string) => boolean;
};

function tags(parent: Document | Element, name: string): Element[] {
  return Array.from(parent.getElementsByTagNameNS("*", name));
}

function children(parent: Element, name: string): Element[] {
  return Array.from(parent.children).filter((element) => element.localName === name);
}

function first(parent: Document | Element, name: string): Element | undefined {
  return tags(parent, name)[0];
}

function attr(element: Element | undefined, name: string): string | undefined {
  if (!element) return undefined;
  return element.getAttribute(name) ?? undefined;
}

function relationshipId(element: Element): string | undefined {
  return (
    element.getAttributeNS(
      "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
      "id",
    ) ?? element.getAttribute("r:id") ?? undefined
  );
}

function parseXml(text: string, label: string): Document {
  const doc = new DOMParser().parseFromString(text, "application/xml");
  if (tags(doc, "parsererror").length > 0) {
    throw new XlsxPreviewError(`${label} XML 解析失败`);
  }
  return doc;
}

function normalizePath(path: string): string {
  const parts: string[] = [];
  for (const segment of path.replace(/\\/g, "/").split("/")) {
    if (!segment || segment === ".") continue;
    if (segment === "..") parts.pop();
    else parts.push(segment);
  }
  return parts.join("/");
}

function resolveTarget(base: string, target: string): string {
  if (target.startsWith("/")) return normalizePath(target);
  return normalizePath(`${base}/${target}`);
}

function makeReader(zip: JSZip): ZipReader {
  const lower = new Map<string, string>();
  for (const name of Object.keys(zip.files)) lower.set(name.toLowerCase(), name);
  const lookup = (path: string) => {
    const key = normalizePath(path);
    const actual = zip.file(key) ?? zip.file(lower.get(key.toLowerCase()) ?? "");
    return actual ?? null;
  };
  return {
    exists: (path) => lookup(path) !== null,
    text: async (path) => {
      const file = lookup(path);
      if (!file) return null;
      const size = (
        file as unknown as { _data?: { uncompressedSize?: number } }
      )._data?.uncompressedSize;
      if (typeof size === "number" && size > MAX_XML_BYTES) {
        throw new XlsxPreviewError("表格解压后过大，下载后用 Excel / WPS 打开。");
      }
      return file.async("string");
    },
  };
}

/** 富文本 <si>/<is>：把 <r> 里的 <t> 拼起来，忽略 <rPh> 注音。 */
function richText(element: Element): string {
  let out = "";
  const visit = (node: Element) => {
    for (const child of Array.from(node.children)) {
      const name = child.localName;
      if (name === "t") out += child.textContent ?? "";
      else if (name === "r") visit(child);
      else if (name === "rPh") continue;
    }
  };
  visit(element);
  return out;
}

function parseTheme(text: string | null): string[] {
  if (!text) return DEFAULT_THEME;
  try {
    const doc = parseXml(text, "主题");
    const scheme = first(doc, "clrScheme");
    if (!scheme) return DEFAULT_THEME;
    const names = [
      "lt1",
      "dk1",
      "lt2",
      "dk2",
      "accent1",
      "accent2",
      "accent3",
      "accent4",
      "accent5",
      "accent6",
      "hlink",
      "folHlink",
    ];
    const palette = [...DEFAULT_THEME];
    names.forEach((name, index) => {
      const node = children(scheme, name)[0];
      if (!node) return;
      const srgb = first(node, "srgbClr");
      const sys = first(node, "sysClr");
      const value =
        attr(srgb, "val")?.replace(/^#/, "") ??
        attr(sys, "lastClr")?.replace(/^#/, "");
      if (value && /^[0-9a-f]{6}$/i.test(value)) palette[index] = `#${value}`;
    });
    return palette;
  } catch {
    return DEFAULT_THEME;
  }
}

function applyTint(hex: string, tint: number): string {
  if (!Number.isFinite(tint) || tint === 0) return hex;
  const clean = hex.replace(/^#/, "");
  if (!/^[0-9a-f]{6}$/i.test(clean)) return hex;
  const channels = [0, 2, 4].map((offset) =>
    Number.parseInt(clean.slice(offset, offset + 2), 16),
  );
  return `#${channels
    .map((channel) => {
      const value =
        tint < 0
          ? Math.round(channel * (1 + tint))
          : Math.round(channel + (255 - channel) * tint);
      return Math.min(255, Math.max(0, value)).toString(16).padStart(2, "0");
    })
    .join("")}`;
}

function colorValue(
  element: Element | undefined,
  theme: string[],
): string | undefined {
  if (!element) return undefined;
  const rgb = attr(element, "rgb")?.replace(/^#/, "");
  if (rgb && /^[0-9a-f]{6,8}$/i.test(rgb)) return `#${rgb.slice(-6)}`;

  const themeIndex = Number(attr(element, "theme"));
  if (Number.isInteger(themeIndex) && themeIndex >= 0) {
    const base = theme[themeIndex] ?? DEFAULT_THEME[1];
    return applyTint(base, Number(attr(element, "tint") ?? 0));
  }

  const indexed = Number(attr(element, "indexed"));
  if (Number.isInteger(indexed) && INDEXED_COLORS[indexed]) {
    return INDEXED_COLORS[indexed];
  }
  if (attr(element, "auto") === "1") return "#000000";
  return undefined;
}

function parseFont(
  element: Element | undefined,
  theme: string[],
): Pick<XlsxCellStyle, "bold" | "italic" | "color" | "fontSize"> {
  if (!element) {
    return {
      bold: DEFAULT_STYLE.bold,
      italic: DEFAULT_STYLE.italic,
      color: DEFAULT_STYLE.color,
      fontSize: DEFAULT_STYLE.fontSize,
    };
  }
  const boldNode = children(element, "b")[0];
  const italicNode = children(element, "i")[0];
  const bold = Boolean(boldNode) && attr(boldNode, "val") !== "0";
  const italic = Boolean(italicNode) && attr(italicNode, "val") !== "0";
  const size = Number(attr(children(element, "sz")[0], "val"));
  const color = colorValue(children(element, "color")[0], theme);
  return {
    bold,
    italic,
    color: color ?? DEFAULT_STYLE.color,
    fontSize: Number.isFinite(size) && size > 0 ? Math.min(28, size * (4 / 3)) : DEFAULT_STYLE.fontSize,
  };
}

function parseFill(element: Element | undefined, theme: string[]): string | undefined {
  if (!element) return undefined;
  const pattern = children(element, "patternFill")[0] ?? first(element, "patternFill");
  if (!pattern) return undefined;
  const type = attr(pattern, "patternType");
  if (!type || type === "none" || type === "gray125") return undefined;
  return colorValue(children(pattern, "fgColor")[0] ?? first(pattern, "fgColor"), theme);
}

function parseStyles(text: string | null, theme: string[]): ParsedStyles {
  if (!text) return { list: [DEFAULT_STYLE] };
  try {
    const doc = parseXml(text, "样式表");
    const numFmts = new Map<number, string>();
    for (const node of tags(doc, "numFmt")) {
      const id = Number(attr(node, "numFmtId"));
      const code = attr(node, "formatCode");
      if (Number.isFinite(id) && code) numFmts.set(id, code);
    }

    const fontNodes = children(first(doc, "fonts") ?? doc.documentElement, "font");
    const fillNodes = children(first(doc, "fills") ?? doc.documentElement, "fill");
    const xfParent = first(doc, "cellXfs");
    const xfNodes = xfParent ? children(xfParent, "xf") : [];

    const list = xfNodes.map((xf) => {
      const font = fontNodes[Number(attr(xf, "fontId"))];
      const fill = fillNodes[Number(attr(xf, "fillId"))];
      const alignment = children(xf, "alignment")[0];
      const horizontal = attr(alignment, "horizontal");
      const numFmtId = Number(attr(xf, "numFmtId") ?? 0);
      const parsedFont = parseFont(font, theme);
      return {
        ...parsedFont,
        background: parseFill(fill, theme),
        align:
          horizontal === "center" || horizontal === "right" || horizontal === "left"
            ? horizontal
            : undefined,
        wrap: attr(alignment, "wrapText") !== "0",
        numFmtId,
        formatCode: numFmts.get(numFmtId) ?? BUILTIN_FORMATS[numFmtId],
      } satisfies XlsxCellStyle;
    });

    return { list: list.length > 0 ? list : [DEFAULT_STYLE] };
  } catch {
    return { list: [DEFAULT_STYLE] };
  }
}

function stripFormatLiterals(code: string): string {
  return code
    .replace(/"[^"]*"/g, "")
    .replace(/\[[^\]]*\]/g, "")
    .replace(/\\./g, "");
}

function decimalsFromFormat(code: string): number {
  const section = stripFormatLiterals(code).split(";")[0] ?? "";
  const dot = section.indexOf(".");
  if (dot < 0) return 0;
  let count = 0;
  for (let index = dot + 1; index < section.length; index += 1) {
    if (section[index] === "0" || section[index] === "#") count += 1;
    else break;
  }
  return Math.min(count, 6);
}

function isDateStyle(style: XlsxCellStyle): boolean {
  if (DATE_FORMAT_IDS.has(style.numFmtId)) return true;
  const code = style.formatCode ?? "";
  if (!code || code === "General") return false;
  const cleaned = stripFormatLiterals(code);
  if (cleaned.includes("%")) return false;
  if (/E[+-]0+/i.test(cleaned)) return false;
  return /(?:^|[^a-z])[ymdhs]/i.test(cleaned);
}

function formatDate(serial: number, code: string, date1904: boolean): string {
  const epoch = date1904
    ? Date.UTC(1904, 0, 1)
    : Date.UTC(1899, 11, 30);
  const date = new Date(epoch + Math.round(serial * 86400000));
  if (Number.isNaN(date.getTime())) return String(serial);

  const cleaned = stripFormatLiterals(code).toLowerCase();
  const hasDate = serial >= 1 || /[yd]/.test(cleaned);
  const hasTime = serial % 1 !== 0 || /[hs]/.test(cleaned);
  const withSeconds = /s/.test(cleaned);
  const parts: string[] = [];

  if (hasDate) {
    const year = date.getUTCFullYear();
    const month = String(date.getUTCMonth() + 1).padStart(2, "0");
    const day = String(date.getUTCDate()).padStart(2, "0");
    parts.push(cleaned.includes("/") ? `${year}/${month}/${day}` : `${year}-${month}-${day}`);
  }
  if (hasTime) {
    const hour = String(date.getUTCHours()).padStart(2, "0");
    const minute = String(date.getUTCMinutes()).padStart(2, "0");
    const second = String(date.getUTCSeconds()).padStart(2, "0");
    parts.push(withSeconds ? `${hour}:${minute}:${second}` : `${hour}:${minute}`);
  }
  return parts.join(" ") || String(serial);
}

function plainNumber(value: number, code: string, decimals: number): string {
  const grouping = /#,##|0,000/.test(code);
  return new Intl.NumberFormat("zh-CN", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
    useGrouping: grouping,
  }).format(value);
}

function formatNumeric(
  raw: string,
  style: XlsxCellStyle,
  date1904: boolean,
): string {
  const value = Number(raw);
  if (!Number.isFinite(value)) return raw;
  const code = style.formatCode ?? "";

  if (isDateStyle(style)) return formatDate(value, code, date1904);

  const cleaned = stripFormatLiterals(code);
  if (cleaned.includes("%")) {
    return `${plainNumber(value * 100, code, decimalsFromFormat(code))}%`;
  }
  if (/E[+-]0+/i.test(cleaned)) {
    const decimals = decimalsFromFormat(code);
    return value.toExponential(decimals).replace("e", "E");
  }
  if (!code || code === "General" || code === "@") {
    return String(Number(value.toPrecision(12)));
  }

  const decimals = decimalsFromFormat(code);
  const number = plainNumber(value, code, decimals);
  if (/[¥￥]/.test(cleaned)) return `¥${number}`;
  if (cleaned.includes("$")) return `$${number}`;
  if (cleaned.includes("€")) return `€${number}`;
  if (cleaned.includes("£")) return `£${number}`;
  return number;
}

function parseCellRef(ref: string): { row: number; column: number } | null {
  const match = /^\$?([A-Za-z]{1,3})\$?(\d+)$/.exec(ref.trim());
  if (!match) return null;
  let column = 0;
  for (const char of match[1].toUpperCase()) {
    column = column * 26 + (char.charCodeAt(0) - 64);
  }
  const row = Number(match[2]);
  if (!Number.isFinite(row) || !Number.isFinite(column)) return null;
  return { row, column };
}

function columnLabel(index: number): string {
  let label = "";
  let value = index + 1;
  while (value > 0) {
    const remainder = (value - 1) % 26;
    label = String.fromCharCode(65 + remainder) + label;
    value = Math.floor((value - 1) / 26);
  }
  return label;
}

async function parseSheet(
  reader: ZipReader,
  path: string,
  name: string,
  sharedStrings: string[],
  parsedStyles: ParsedStyles,
  date1904: boolean,
): Promise<XlsxSheet> {
  const xml = await reader.text(path);
  if (!xml) throw new XlsxPreviewError(`找不到工作表「${name}」`);
  const doc = parseXml(xml, `工作表「${name}」`);
  const styleList = parsedStyles.list;
  const rawRows = new Map<number, Map<number, RawCell>>();
  let maxRow = 0;
  let maxCol = 0;
  let nextRow = 0;

  for (const rowNode of tags(doc, "row")) {
    const rowNumber = Number(attr(rowNode, "r") ?? 0) || nextRow + 1;
    nextRow = rowNumber;
    if (rowNumber > maxRow) maxRow = rowNumber;
    let nextColumn = 0;

    for (const cellNode of children(rowNode, "c")) {
      const reference = parseCellRef(attr(cellNode, "r") ?? "");
      const column = reference?.column ?? nextColumn + 1;
      nextColumn = column;
      if (column > maxCol) maxCol = column;

      // 超出预览上限的单元格只用来计算总行列数，不进入内存。
      if (rowNumber > XLSX_MAX_ROWS || column > XLSX_MAX_COLS) continue;

      const type = attr(cellNode, "t") ?? "n";
      const valueNode = children(cellNode, "v")[0];
      const formulaNode = children(cellNode, "f")[0];
      const value = valueNode?.textContent ?? "";
      const formula = formulaNode?.textContent?.trim();
      let text = "";
      let isText = false;

      if (type === "s") {
        text = sharedStrings[Number(value)] ?? "";
        isText = true;
      } else if (type === "inlineStr") {
        const inline = children(cellNode, "is")[0];
        text = inline ? richText(inline) : "";
        isText = true;
      } else if (type === "str") {
        text = value;
        isText = true;
      } else if (type === "b") {
        text = value === "1" ? "TRUE" : "FALSE";
        isText = true;
      } else if (type === "e" || type === "d") {
        text = value;
        isText = true;
      } else {
        text = value;
      }

      if (!text && !formula) continue;
      const styleId = Number(attr(cellNode, "s") ?? 0);
      const row = rawRows.get(rowNumber) ?? new Map<number, RawCell>();
      row.set(column, {
        text,
        isText,
        styleId: Number.isFinite(styleId) ? styleId : 0,
        formula,
      });
      rawRows.set(rowNumber, row);
    }
  }

  // 合并单元格可能比单元格本身更靠右/靠下。
  const merges: Array<{
    startRow: number;
    startCol: number;
    endRow: number;
    endCol: number;
  }> = [];
  for (const mergeNode of tags(doc, "mergeCell")) {
    const ref = attr(mergeNode, "ref") ?? "";
    const [startRef, endRef] = ref.split(":");
    const start = parseCellRef(startRef);
    const end = parseCellRef(endRef ?? startRef);
    if (!start || !end) continue;
    maxRow = Math.max(maxRow, end.row);
    maxCol = Math.max(maxCol, end.column);
    merges.push({
      startRow: start.row,
      startCol: start.column,
      endRow: Math.max(start.row, end.row),
      endCol: Math.max(start.column, end.column),
    });
  }

  const totalRows = maxRow;
  const totalCols = maxCol;
  let renderRows = Math.min(totalRows, XLSX_MAX_ROWS);
  let renderCols = Math.min(totalCols, XLSX_MAX_COLS);
  if (renderRows * renderCols > XLSX_MAX_CELLS) {
    renderRows = Math.max(1, Math.floor(XLSX_MAX_CELLS / Math.max(1, renderCols)));
  }

  const rows: Array<Array<XlsxCell | null>> = Array.from(
    { length: renderRows },
    (_, rowIndex) => {
      const source = rawRows.get(rowIndex + 1);
      return Array.from({ length: renderCols }, (_, colIndex) => {
        const raw = source?.get(colIndex + 1);
        if (!raw) return null;
        const style = styleList[raw.styleId] ?? styleList[0] ?? DEFAULT_STYLE;
        // 公式没有缓存结果时 <v> 是空的：保留空白，不要把它当成数字 0。
        const text =
          raw.isText || raw.text === ""
            ? raw.text
            : formatNumeric(raw.text, style, date1904);
        return {
          text,
          title:
            raw.formula && !raw.text
              ? `公式：=${raw.formula}`
              : text.length > 36
                ? text
                : undefined,
          styleId: raw.styleId,
        };
      });
    },
  );

  for (const merge of merges) {
    if (merge.startRow > renderRows || merge.startCol > renderCols) continue;
    const row = rows[merge.startRow - 1];
    if (!row) continue;
    const startCol = merge.startCol - 1;
    const endRow = Math.min(merge.endRow, renderRows);
    const endCol = Math.min(merge.endCol, renderCols);
    const rowSpan = endRow - merge.startRow + 1;
    const colSpan = endCol - merge.startCol + 1;
    if (rowSpan < 1 || colSpan < 1) continue;

    const target =
      row[startCol] ??
      ({
        text: "",
        styleId: 0,
      } satisfies XlsxCell);
    row[startCol] = target;
    if (rowSpan > 1) target.rowSpan = rowSpan;
    if (colSpan > 1) target.colSpan = colSpan;

    for (let r = merge.startRow - 1; r < endRow; r += 1) {
      for (let c = startCol; c < endCol; c += 1) {
        if (r === merge.startRow - 1 && c === startCol) continue;
        const cell = rows[r]?.[c];
        if (cell) cell.covered = true;
        else if (rows[r]) {
          rows[r][c] = { text: "", styleId: 0, covered: true };
        }
      }
    }
  }

  // 列宽：OOXML 的 width 是「字符宽度」，乘以 7 再加一点内边距接近 Excel。
  const defaultColWidth = 78;
  const colWidths = Array.from({ length: renderCols }, () => defaultColWidth);
  for (const colNode of tags(doc, "col")) {
    const min = Number(attr(colNode, "min") ?? 0);
    const max = Number(attr(colNode, "max") ?? 0);
    const width = Number(attr(colNode, "width") ?? 0);
    if (!Number.isFinite(min) || !Number.isFinite(max) || !Number.isFinite(width)) {
      continue;
    }
    const px = Math.min(360, Math.max(42, Math.round(width * 7 + 7)));
    for (let index = min; index <= Math.min(max, renderCols); index += 1) {
      colWidths[index - 1] = px;
    }
  }

  const rowHeights = Array.from({ length: renderRows }, () => 22);
  for (const rowNode of tags(doc, "row")) {
    const rowNumber = Number(attr(rowNode, "r") ?? 0);
    const height = Number(attr(rowNode, "ht") ?? 0);
    if (
      Number.isFinite(rowNumber) &&
      rowNumber >= 1 &&
      rowNumber <= renderRows &&
      Number.isFinite(height) &&
      height > 0
    ) {
      rowHeights[rowNumber - 1] = Math.min(180, Math.max(18, Math.round(height * (4 / 3))));
    }
  }

  return {
    name,
    rows,
    styles: styleList,
    colWidths,
    rowHeights,
    truncated:
      totalRows > renderRows ||
      totalCols > renderCols ||
      rows.length * renderCols > XLSX_MAX_CELLS,
    totalRows,
    totalCols,
  };
}

/**
 * 解析一个 xlsx / xlsm Blob。失败时抛 XlsxPreviewError，界面会显示下载兜底。
 */
export async function parseXlsx(blob: Blob): Promise<XlsxPreview> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(blob);
  } catch {
    throw new XlsxPreviewError(
      "文件不是可解析的 xlsx（可能已加密、已损坏，或是改了扩展名的旧版表格）。",
    );
  }

  const reader = makeReader(zip);
  if (reader.exists("EncryptedPackage")) {
    throw new XlsxPreviewError("这个表格设置了打开密码，下载后用 Excel / WPS 打开。");
  }

  const workbookXml = await reader.text("xl/workbook.xml");
  if (!workbookXml) {
    throw new XlsxPreviewError("文件里没有找到工作簿，可能不是标准的 xlsx。");
  }
  const workbook = parseXml(workbookXml, "工作簿");
  const date1904 = /^(1|true)$/i.test(attr(first(workbook, "workbookPr"), "date1904") ?? "");

  const relationships = new Map<string, string>();
  const relXml = await reader.text("xl/_rels/workbook.xml.rels");
  if (relXml) {
    const relDoc = parseXml(relXml, "工作簿关系");
    for (const rel of tags(relDoc, "Relationship")) {
      const id = attr(rel, "Id");
      const target = attr(rel, "Target");
      if (id && target) relationships.set(id, target);
    }
  }

  const theme = parseTheme(await reader.text("xl/theme/theme1.xml"));
  const parsedStyles = parseStyles(await reader.text("xl/styles.xml"), theme);

  const sharedStrings: string[] = [];
  const sharedXml = await reader.text("xl/sharedStrings.xml");
  if (sharedXml) {
    const sharedDoc = parseXml(sharedXml, "共享字符串");
    for (const si of tags(sharedDoc, "si")) sharedStrings.push(richText(si));
  }

  const sheetNodes = tags(workbook, "sheet");
  const sheets: XlsxSheet[] = [];
  for (let index = 0; index < sheetNodes.length; index += 1) {
    const node = sheetNodes[index];
    if (attr(node, "state") === "hidden" || attr(node, "state") === "veryHidden") {
      continue;
    }
    const name = attr(node, "name")?.trim() || `工作表 ${index + 1}`;
    const relId = relationshipId(node);
    const target = relId ? relationships.get(relId) : undefined;
    const path = target
      ? resolveTarget("xl", target)
      : `xl/worksheets/sheet${index + 1}.xml`;
    sheets.push(
      await parseSheet(reader, path, name, sharedStrings, parsedStyles, date1904),
    );
  }

  if (sheets.length === 0) {
    throw new XlsxPreviewError("这个工作簿里没有可见的工作表。");
  }
  return { sheets, date1904 };
}

export { columnLabel };
