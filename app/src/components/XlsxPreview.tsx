import { useEffect, useRef, useState } from "react";
import {
  columnLabel,
  parseXlsx,
  XlsxPreviewError,
  type XlsxCell,
  type XlsxPreview as XlsxData,
  type XlsxSheet,
} from "../xlsx.ts";
import { PreviewFallback } from "./FilePreviewFallback";

type State =
  | { status: "loading" }
  | { status: "ready"; data: XlsxData }
  | { status: "error"; message: string };

/** 单元格内容：行高由 <tr> 固定，文字超出后省略，title 里能看全文。 */
function SheetCell({
  cell,
  sheet,
  column,
  row,
}: {
  cell: XlsxCell | null;
  sheet: XlsxSheet;
  column: number;
  row: number;
}) {
  if (cell?.covered) return null;
  const style = sheet.styles[cell?.styleId ?? 0] ?? sheet.styles[0];
  const text = cell?.text ?? "";
  return (
    <td
      className={`xlsx-cell${style.wrap ? " wrap" : ""}`}
      colSpan={cell?.colSpan}
      rowSpan={cell?.rowSpan}
      style={{
        width: sheet.colWidths[column],
        minWidth: sheet.colWidths[column],
        height: sheet.rowHeights[row],
        background: style?.background,
        color: style?.color,
        fontWeight: style?.bold ? 600 : undefined,
        fontStyle: style?.italic ? "italic" : undefined,
        fontSize: style?.fontSize,
        textAlign: style?.align,
      }}
      title={cell?.title}
    >
      <span className="xlsx-cell-text">{text || "\u00a0"}</span>
    </td>
  );
}

function SheetTable({ sheet }: { sheet: XlsxSheet }) {
  const columnCount = sheet.colWidths.length;
  const rowCount = sheet.rows.length;
  if (columnCount === 0 || rowCount === 0) {
    return <div className="xlsx-empty">这个工作表是空的</div>;
  }
  const width = sheet.colWidths.reduce((total, value) => total + value, 44);

  return (
    <table
      className="xlsx-sheet"
      style={{ width }}
      aria-label={`工作表 ${sheet.name}`}
    >
      <colgroup>
        <col style={{ width: 44 }} />
        {sheet.colWidths.map((value, index) => (
          <col key={index} style={{ width: value }} />
        ))}
      </colgroup>
      <thead>
        <tr>
          <th className="xlsx-corner" scope="col" aria-label="行列标题" />
          {sheet.colWidths.map((_, index) => (
            <th key={index} className="xlsx-col-head" scope="col">
              {columnLabel(index)}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {sheet.rows.map((cells, rowIndex) => (
          <tr key={rowIndex} style={{ height: sheet.rowHeights[rowIndex] }}>
            <th className="xlsx-row-head" scope="row">
              {rowIndex + 1}
            </th>
            {Array.from({ length: columnCount }, (_, columnIndex) => (
              <SheetCell
                key={columnIndex}
                cell={cells[columnIndex] ?? null}
                sheet={sheet}
                column={columnIndex}
                row={rowIndex}
              />
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/**
 * xlsx / xlsm 预览：jszip 解包 → 解析工作簿 → 排成可横向滚动的表格。
 * 多个工作表在底部以 tab 切换，和微信 / Excel 的查看方式一致。
 */
export function XlsxPreview({
  blob,
  name,
  onDownload,
}: {
  blob: Blob;
  name: string;
  onDownload: () => void;
}) {
  const [state, setState] = useState<State>({ status: "loading" });
  const [active, setActive] = useState(0);
  const scrollRef = useRef<HTMLDivElement>(null);
  const extension = /\.([A-Za-z0-9]+)$/.exec(name)?.[1]?.slice(0, 4).toUpperCase() || "XLSX";

  useEffect(() => {
    let alive = true;
    setState({ status: "loading" });
    setActive(0);
    parseXlsx(blob)
      .then((data) => {
        if (alive) setState({ status: "ready", data });
      })
      .catch((error: unknown) => {
        if (!alive) return;
        setState({
          status: "error",
          message:
            error instanceof XlsxPreviewError
              ? error.message
              : "表格解析失败，下载后用 Excel / WPS 打开。",
        });
      });
    return () => {
      alive = false;
    };
  }, [blob]);

  if (state.status === "loading") {
    return (
      <div className="file-preview-loading" data-testid="file-preview-xlsx-loading">
        <i className="file-preview-spinner" aria-hidden="true" />
        正在读取表格…
      </div>
    );
  }

  if (state.status === "error") {
    return (
      <PreviewFallback
        badge={extension}
        category="sheet"
        title="这个表格打不开"
        description={state.message}
        testId="file-preview-xlsx-error"
        onDownload={onDownload}
      />
    );
  }

  const sheets = state.data.sheets;
  const sheet = sheets[Math.min(active, sheets.length - 1)] ?? sheets[0];
  if (!sheet) {
    return (
      <PreviewFallback
        badge={extension}
        category="sheet"
        title="这个表格是空的"
        description="工作簿里没有可见的工作表，下载后查看。"
        testId="file-preview-xlsx-error"
        onDownload={onDownload}
      />
    );
  }

  const truncatedNote = sheet.truncated
    ? `仅显示前 ${sheet.rows.length} 行 · ${sheet.colWidths.length} 列（原表 ${sheet.totalRows} 行 · ${sheet.totalCols} 列）`
    : "";

  return (
    <div className="xlsx-preview" data-testid="file-preview-xlsx">
      <div className="xlsx-scroll" ref={scrollRef} data-testid="xlsx-scroll">
        <SheetTable sheet={sheet} />
      </div>
      <div className="xlsx-tabs" role="tablist" aria-label="工作表">
        {sheets.map((item, index) => (
          <button
            key={`${item.name}-${index}`}
            type="button"
            role="tab"
            aria-selected={index === active}
            className={`xlsx-tab${index === active ? " active" : ""}`}
            data-testid={`xlsx-tab-${index}`}
            title={item.name}
            onClick={() => {
              setActive(index);
              scrollRef.current?.scrollTo({ top: 0, left: 0 });
            }}
          >
            {item.name}
          </button>
        ))}
        {truncatedNote && (
          <span className="xlsx-status" data-testid="xlsx-truncated">
            {truncatedNote}
          </span>
        )}
      </div>
    </div>
  );
}
