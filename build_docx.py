#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Build a polished DOCX from the plan Markdown."""

import re
import sys
from pathlib import Path

from docx import Document
from docx.enum.section import WD_SECTION
from docx.enum.table import WD_ALIGN_VERTICAL, WD_TABLE_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH, WD_LINE_SPACING, WD_TAB_ALIGNMENT
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Cm, Pt, RGBColor

ROOT = Path(__file__).resolve().parent
SRC = ROOT / "01_产品与开发计划.md"
OUT = ROOT / "01_产品与开发计划.docx"

NAVY = RGBColor(0x1F, 0x2A, 0x44)
ACCENT = RGBColor(0xC2, 0x18, 0x5B)
GRAY = RGBColor(0x6B, 0x72, 0x80)
LIGHT_GRAY = RGBColor(0x9C, 0xA3, 0xAF)
WHITE = RGBColor(0xFF, 0xFF, 0xFF)
CODE = RGBColor(0x8A, 0x3F, 0x1F)

BODY_FONT = "微软雅黑"
LATIN_FONT = "Helvetica Neue"
MONO_FONT = "Consolas"

CONTENT_W = 16.6  # cm


def set_cell_shading(cell, hex_fill):
    tc_pr = cell._tc.get_or_add_tcPr()
    shd = OxmlElement("w:shd")
    shd.set(qn("w:val"), "clear")
    shd.set(qn("w:color"), "auto")
    shd.set(qn("w:fill"), hex_fill)
    tc_pr.insert_element_before(
        shd, "w:noWrap", "w:tcMar", "w:textDirection", "w:tcFitText",
        "w:vAlign", "w:hideMark",
    )


def set_cell_margins(cell, top=70, left=90, bottom=70, right=90):
    tc_pr = cell._tc.get_or_add_tcPr()
    tc_mar = OxmlElement("w:tcMar")
    for side, val in (("top", top), ("left", left), ("bottom", bottom), ("right", right)):
        el = OxmlElement(f"w:{side}")
        el.set(qn("w:w"), str(val))
        el.set(qn("w:type"), "dxa")
        tc_mar.append(el)
    tc_pr.insert_element_before(
        tc_mar, "w:textDirection", "w:tcFitText", "w:vAlign", "w:hideMark",
    )


def set_table_width(table, width_cm=CONTENT_W):
    tbl_pr = table._tbl.tblPr
    tbl_w = tbl_pr.find(qn("w:tblW"))
    if tbl_w is None:
        tbl_w = OxmlElement("w:tblW")
        tbl_pr.insert(0, tbl_w)
    tbl_w.set(qn("w:type"), "dxa")
    tbl_w.set(qn("w:w"), str(int(width_cm * 567)))


def set_table_borders(table, color="D9DCE3", size=4):
    tbl_pr = table._tbl.tblPr
    borders = OxmlElement("w:tblBorders")
    for edge in ("top", "left", "bottom", "right", "insideH", "insideV"):
        el = OxmlElement(f"w:{edge}")
        el.set(qn("w:val"), "single")
        el.set(qn("w:sz"), str(size))
        el.set(qn("w:space"), "0")
        el.set(qn("w:color"), color)
        borders.append(el)
    tbl_pr.insert_element_before(
        borders,
        "w:shd", "w:tblLayout", "w:tblCellMar", "w:tblLook",
        "w:tblCaption", "w:tblDescription", "w:tblPrChange",
    )


def set_repeat_header(row):
    tr_pr = row._tr.get_or_add_trPr()
    tbl_header = OxmlElement("w:tblHeader")
    tbl_header.set(qn("w:val"), "true")
    tr_pr.append(tbl_header)


def set_cant_split(row):
    tr_pr = row._tr.get_or_add_trPr()
    cant = OxmlElement("w:cantSplit")
    tr_pr.append(cant)


def set_run_font(run, size=None, bold=None, color=None, font=BODY_FONT, mono=False):
    if mono:
        run.font.name = MONO_FONT
        run._element.get_or_add_rPr().rFonts.set(qn("w:eastAsia"), MONO_FONT)
    else:
        run.font.name = LATIN_FONT
        run._element.get_or_add_rPr().rFonts.set(qn("w:eastAsia"), font)
    if size is not None:
        run.font.size = Pt(size)
    if bold is not None:
        run.font.bold = bold
    if color is not None:
        run.font.color.rgb = color


def add_paragraph_border(paragraph, edge="bottom", color="C2185B", size=12, space=4):
    p_pr = paragraph._p.get_or_add_pPr()
    p_bdr = p_pr.find(qn("w:pBdr"))
    if p_bdr is None:
        p_bdr = OxmlElement("w:pBdr")
        p_pr.insert_element_before(
            p_bdr,
            "w:shd", "w:tabs", "w:suppressAutoHyphens", "w:kinsoku", "w:wordWrap",
            "w:overflowPunct", "w:topLinePunct", "w:autoSpaceDE", "w:autoSpaceDN",
            "w:bidi", "w:adjustRightInd", "w:snapToGrid", "w:spacing", "w:ind",
            "w:contextualSpacing", "w:mirrorIndents", "w:suppressOverlap", "w:jc",
            "w:textDirection", "w:textAlignment", "w:textboxTightWrap",
            "w:outlineLvl", "w:divId", "w:cnfStyle", "w:rPr", "w:sectPr",
            "w:pPrChange",
        )
    el = OxmlElement(f"w:{edge}")
    el.set(qn("w:val"), "single")
    el.set(qn("w:sz"), str(size))
    el.set(qn("w:space"), str(space))
    el.set(qn("w:color"), color)
    p_bdr.append(el)


def add_paragraph_shading(paragraph, hex_fill):
    p_pr = paragraph._p.get_or_add_pPr()
    shd = OxmlElement("w:shd")
    shd.set(qn("w:val"), "clear")
    shd.set(qn("w:color"), "auto")
    shd.set(qn("w:fill"), hex_fill)
    p_pr.insert_element_before(
        shd,
        "w:tabs", "w:suppressAutoHyphens", "w:kinsoku", "w:wordWrap",
        "w:overflowPunct", "w:topLinePunct", "w:autoSpaceDE", "w:autoSpaceDN",
        "w:bidi", "w:adjustRightInd", "w:snapToGrid", "w:spacing", "w:ind",
        "w:contextualSpacing", "w:mirrorIndents", "w:suppressOverlap", "w:jc",
        "w:textDirection", "w:textAlignment", "w:textboxTightWrap",
        "w:outlineLvl", "w:divId", "w:cnfStyle", "w:rPr", "w:sectPr",
        "w:pPrChange",
    )


def add_page_field(paragraph):
    run = paragraph.add_run()
    fld_begin = OxmlElement("w:fldChar")
    fld_begin.set(qn("w:fldCharType"), "begin")
    instr = OxmlElement("w:instrText")
    instr.set(qn("xml:space"), "preserve")
    instr.text = " PAGE "
    fld_sep = OxmlElement("w:fldChar")
    fld_sep.set(qn("w:fldCharType"), "separate")
    t = OxmlElement("w:t")
    t.text = "1"
    fld_end = OxmlElement("w:fldChar")
    fld_end.set(qn("w:fldCharType"), "end")
    run._r.append(fld_begin)
    run._r.append(instr)
    run._r.append(fld_sep)
    run._r.append(t)
    run._r.append(fld_end)
    set_run_font(run, 8.5, False, LIGHT_GRAY)


INLINE_RE = re.compile(r"(\*\*.+?\*\*|`[^`]+`)")


def add_inline_runs(paragraph, text, size=10.5, color=NAVY, bold=False):
    for part in INLINE_RE.split(text):
        if not part:
            continue
        if part.startswith("**") and part.endswith("**") and len(part) > 4:
            run = paragraph.add_run(part[2:-2])
            set_run_font(run, size, True, color)
        elif part.startswith("`") and part.endswith("`") and len(part) > 2:
            run = paragraph.add_run(part[1:-1])
            set_run_font(run, size - 1, False, CODE, mono=True)
        else:
            run = paragraph.add_run(part)
            set_run_font(run, size, bold, color)


def add_body_paragraph(doc, text):
    p = doc.add_paragraph()
    pf = p.paragraph_format
    pf.space_before = Pt(0)
    pf.space_after = Pt(7)
    pf.line_spacing = 1.55
    pf.alignment = WD_ALIGN_PARAGRAPH.JUSTIFY
    add_inline_runs(p, text)
    return p


def add_bullet(doc, text):
    p = doc.add_paragraph()
    pf = p.paragraph_format
    pf.left_indent = Cm(0.65)
    pf.first_line_indent = Cm(-0.45)
    pf.space_before = Pt(0)
    pf.space_after = Pt(4)
    pf.line_spacing = 1.5
    pf.alignment = WD_ALIGN_PARAGRAPH.JUSTIFY
    dot = p.add_run("•  ")
    set_run_font(dot, 10.5, True, ACCENT)
    add_inline_runs(p, text)
    return p


def add_numbered(doc, number, text):
    p = doc.add_paragraph()
    pf = p.paragraph_format
    pf.left_indent = Cm(0.8)
    pf.first_line_indent = Cm(-0.8)
    pf.space_before = Pt(0)
    pf.space_after = Pt(4)
    pf.line_spacing = 1.5
    pf.alignment = WD_ALIGN_PARAGRAPH.JUSTIFY
    num = p.add_run(f"{number:02d}  ")
    set_run_font(num, 10, True, ACCENT)
    add_inline_runs(p, text)
    return p


def add_quote(doc, text):
    p = doc.add_paragraph()
    pf = p.paragraph_format
    pf.left_indent = Cm(0.5)
    pf.right_indent = Cm(0.3)
    pf.space_before = Pt(6)
    pf.space_after = Pt(8)
    pf.line_spacing = 1.45
    add_paragraph_shading(p, "FDF2F6")
    add_paragraph_border(p, "left", "C2185B", 18, 8)
    add_inline_runs(p, text, size=9.5, color=GRAY)
    return p


def add_code_block(doc, lines):
    for i, line in enumerate(lines):
        p = doc.add_paragraph()
        pf = p.paragraph_format
        pf.left_indent = Cm(0.45)
        pf.right_indent = Cm(0.3)
        pf.space_before = Pt(4 if i == 0 else 0)
        pf.space_after = Pt(0)
        pf.line_spacing = 1.0
        add_paragraph_shading(p, "F4F5F7")
        run = p.add_run(line if line else " ")
        set_run_font(run, 8, False, RGBColor(0x37, 0x41, 0x51), mono=True)
    spacer = doc.add_paragraph()
    spacer.paragraph_format.space_after = Pt(2)
    spacer.paragraph_format.line_spacing = 0.6


def add_table(doc, rows):
    if not rows:
        return
    ncols = max(len(r) for r in rows)
    rows = [r + [""] * (ncols - len(r)) for r in rows]
    table = doc.add_table(rows=len(rows), cols=ncols)
    table.alignment = WD_TABLE_ALIGNMENT.CENTER
    table.autofit = False
    table.allow_autofit = False
    set_table_width(table)
    set_table_borders(table)

    if ncols == 2:
        widths = [4.4, 12.2]
    elif ncols == 3:
        widths = [4.0, 6.6, 6.0]
    elif ncols == 4:
        widths = [3.5, 4.5, 4.5, 4.1]
    elif ncols == 5:
        widths = [2.6, 3.5, 3.5, 3.5, 3.5]
    else:
        widths = [CONTENT_W / ncols] * ncols

    for r_idx, row_data in enumerate(rows):
        row = table.rows[r_idx]
        set_cant_split(row)
        if r_idx == 0:
            set_repeat_header(row)
        for c_idx, cell_text in enumerate(row_data):
            cell = row.cells[c_idx]
            cell.width = Cm(widths[c_idx])
            cell.vertical_alignment = WD_ALIGN_VERTICAL.CENTER if r_idx == 0 else WD_ALIGN_VERTICAL.TOP
            set_cell_margins(cell)
            p = cell.paragraphs[0]
            pf = p.paragraph_format
            pf.space_before = Pt(0)
            pf.space_after = Pt(0)
            pf.line_spacing = 1.18
            if r_idx == 0:
                set_cell_shading(cell, "1F2A44")
                add_inline_runs(p, cell_text, size=8.5, color=WHITE, bold=True)
            else:
                if r_idx % 2 == 0:
                    set_cell_shading(cell, "F7F8FA")
                add_inline_runs(p, cell_text, size=8.3, color=RGBColor(0x2B, 0x33, 0x42))

    # column widths on the grid as well
    tbl_grid = table._tbl.tblGrid
    for i, grid_col in enumerate(tbl_grid.gridCol_lst):
        grid_col.set(qn("w:w"), str(int(widths[i] * 567)))

    spacer = doc.add_paragraph()
    spacer.paragraph_format.space_after = Pt(2)
    spacer.paragraph_format.line_spacing = 0.7


def parse_table(lines, start):
    rows = []
    i = start
    while i < len(lines) and lines[i].strip().startswith("|"):
        raw = lines[i].strip().strip("|")
        cells = [c.strip() for c in raw.split("|")]
        if not all(re.fullmatch(r":?-{2,}:?", c) for c in cells):
            rows.append(cells)
        i += 1
    return rows, i


def add_heading(doc, text, level, page_break=False):
    p = doc.add_paragraph(style=f"Heading {level}")
    pf = p.paragraph_format
    pf.keep_with_next = True
    if level == 1:
        pf.page_break_before = page_break
        pf.space_before = Pt(0)
        pf.space_after = Pt(12)
        pf.line_spacing = 1.1
        add_paragraph_border(p, "bottom", "D9DCE3", 6, 6)
        run = p.add_run(text)
        set_run_font(run, 19, True, NAVY)
    elif level == 2:
        pf.space_before = Pt(14)
        pf.space_after = Pt(6)
        pf.line_spacing = 1.2
        run = p.add_run(text)
        set_run_font(run, 13.5, True, NAVY)
    else:
        pf.space_before = Pt(10)
        pf.space_after = Pt(4)
        pf.line_spacing = 1.2
        run = p.add_run(text)
        set_run_font(run, 11.5, True, ACCENT)
    return p


def cover(doc):
    for _ in range(3):
        p = doc.add_paragraph()
        p.paragraph_format.space_after = Pt(0)

    label = doc.add_paragraph()
    label.paragraph_format.space_after = Pt(10)
    r = label.add_run("PRODUCT  &  DELIVERY  PLAN")
    set_run_font(r, 9, True, ACCENT)

    title = doc.add_paragraph()
    title.paragraph_format.space_after = Pt(2)
    r = title.add_run("双模式聊天软件")
    set_run_font(r, 34, True, NAVY)

    subtitle = doc.add_paragraph()
    subtitle.paragraph_format.space_after = Pt(16)
    r = subtitle.add_run("产品与开发计划")
    set_run_font(r, 22, True, ACCENT)

    rule = doc.add_paragraph()
    rule.paragraph_format.space_after = Pt(14)
    add_paragraph_border(rule, "bottom", "C2185B", 24, 1)

    desc = doc.add_paragraph()
    desc.paragraph_format.space_after = Pt(34)
    r = desc.add_run("正常模式 × 情侣模式  ·  iOS / Android  ·  中国区 App Store")
    set_run_font(r, 10.5, False, GRAY)

    meta = [
        ("版本", "v0.1（讨论稿）"),
        ("日期", "2026 年 11 月 10 日"),
        ("范围", "中国区首发；不含海外合规与多语言"),
        ("结论", "26 周 / 9–10 人 / 170–260 万元"),
    ]
    table = doc.add_table(rows=len(meta), cols=2)
    table.autofit = False
    table.allow_autofit = False
    set_table_width(table, 14.5)
    for i, w in enumerate((3.0, 11.5)):
        table._tbl.tblGrid.gridCol_lst[i].set(qn("w:w"), str(int(w * 567)))
    for i, (k, v) in enumerate(meta):
        row = table.rows[i]
        set_cant_split(row)
        c0, c1 = row.cells
        c0.width = Cm(3.0)
        c1.width = Cm(11.5)
        p0 = c0.paragraphs[0]
        p0.paragraph_format.space_after = Pt(6)
        r0 = p0.add_run(k)
        set_run_font(r0, 9, True, LIGHT_GRAY)
        p1 = c1.paragraphs[0]
        p1.paragraph_format.space_after = Pt(6)
        r1 = p1.add_run(v)
        set_run_font(r1, 10, False, NAVY)

    for _ in range(5):
        p = doc.add_paragraph()
        p.paragraph_format.space_after = Pt(0)

    note = doc.add_paragraph()
    r = note.add_run("内部资料 · 请勿外传")
    set_run_font(r, 8.5, False, LIGHT_GRAY)
    doc.add_page_break()


def toc(doc, headings):
    p = doc.add_paragraph()
    p.paragraph_format.space_before = Pt(0)
    p.paragraph_format.space_after = Pt(4)
    r = p.add_run("目录")
    set_run_font(r, 22, True, NAVY)

    sub = doc.add_paragraph()
    sub.paragraph_format.space_after = Pt(18)
    r = sub.add_run("CONTENTS")
    set_run_font(r, 8.5, True, ACCENT)

    for h in headings:
        line = doc.add_paragraph()
        line.paragraph_format.space_before = Pt(2)
        line.paragraph_format.space_after = Pt(2)
        line.paragraph_format.line_spacing = 1.5
        add_inline_runs(line, h, size=10.5, color=NAVY)

    note = doc.add_paragraph()
    note.paragraph_format.space_before = Pt(24)
    note.paragraph_format.line_spacing = 1.45
    add_paragraph_border(note, "top", "E5E7EB", 4, 10)
    add_inline_runs(
        note,
        "说明：本文是产品、技术、合规三线的执行计划，不构成法律意见。支付、电信业务、未成年人保护的最终方案，请由持牌机构与执业律师复核；苹果审核口径以提审当日生效的 App Review Guidelines 为准。",
        size=8.5,
        color=GRAY,
    )
    doc.add_page_break()


def main():
    text = SRC.read_text(encoding="utf-8")
    lines = text.splitlines()
    body_start = next(i for i, l in enumerate(lines) if l.startswith("## 0."))
    body = lines[body_start:]

    headings = [l[3:].strip() for l in body if l.startswith("## ")]
    page_break_sections = {"1.", "4.", "6.", "7.", "8."}

    doc = Document()

    # page setup
    section = doc.sections[0]
    section.page_width = Cm(21)
    section.page_height = Cm(29.7)
    section.top_margin = Cm(2.3)
    section.bottom_margin = Cm(2.2)
    section.left_margin = Cm(2.2)
    section.right_margin = Cm(2.2)
    section.header_distance = Cm(1.2)
    section.footer_distance = Cm(1.0)
    section.different_first_page_header_footer = True

    # normal style
    normal = doc.styles["Normal"]
    normal.font.name = LATIN_FONT
    normal.font.size = Pt(10.5)
    normal.font.color.rgb = NAVY
    normal.element.rPr.rFonts.set(qn("w:eastAsia"), BODY_FONT)
    normal.paragraph_format.space_after = Pt(7)
    normal.paragraph_format.line_spacing = 1.55

    # heading styles base
    for i in (1, 2, 3):
        st = doc.styles[f"Heading {i}"]
        st.font.name = LATIN_FONT
        st.element.rPr.rFonts.set(qn("w:eastAsia"), BODY_FONT)
        st.font.color.rgb = NAVY
        st.font.bold = True

    # header
    header = section.header
    hp = header.paragraphs[0]
    hp.paragraph_format.tab_stops.add_tab_stop(Cm(CONTENT_W), WD_TAB_ALIGNMENT.RIGHT)
    hp.paragraph_format.space_after = Pt(4)
    add_paragraph_border(hp, "bottom", "E5E7EB", 4, 2)
    r = hp.add_run("双模式聊天软件 · 产品与开发计划")
    set_run_font(r, 8.5, False, LIGHT_GRAY)
    r = hp.add_run("\tv0.1")
    set_run_font(r, 8.5, False, LIGHT_GRAY)

    # footer
    footer = section.footer
    fp = footer.paragraphs[0]
    fp.paragraph_format.tab_stops.add_tab_stop(Cm(CONTENT_W), WD_TAB_ALIGNMENT.RIGHT)
    r = fp.add_run("内部资料 · 请勿外传")
    set_run_font(r, 8.5, False, LIGHT_GRAY)
    r = fp.add_run("\t")
    add_page_field(fp)

    cover(doc)
    toc(doc, headings)

    doc.core_properties.title = "双模式聊天软件：产品与开发计划"
    doc.core_properties.subject = "聊天软件产品、技术、合规与上架计划"
    doc.core_properties.author = "产品与研发团队"
    doc.core_properties.comments = "v0.1 讨论稿"

    i = 0
    while i < len(body):
        line = body[i]
        stripped = line.strip()

        if not stripped:
            i += 1
            continue

        if stripped.startswith("```"):
            i += 1
            code = []
            while i < len(body) and not body[i].strip().startswith("```"):
                code.append(body[i])
                i += 1
            add_code_block(doc, code)
            i += 1
            continue

        if stripped.startswith("|"):
            rows, i = parse_table(body, i)
            add_table(doc, rows)
            continue

        if stripped.startswith("#### "):
            add_heading(doc, stripped[5:], 3)
            i += 1
            continue

        if stripped.startswith("### "):
            add_heading(doc, stripped[4:], 2)
            i += 1
            continue

        if stripped.startswith("## "):
            h = stripped[3:].strip()
            num = h.split(" ", 1)[0]
            add_heading(doc, h, 1, page_break=num in page_break_sections)
            i += 1
            continue

        if stripped.startswith("> "):
            add_quote(doc, stripped[2:])
            i += 1
            continue

        m = re.match(r"^(\d+)\.\s+(.*)$", stripped)
        if m:
            add_numbered(doc, int(m.group(1)), m.group(2))
            i += 1
            continue

        if stripped.startswith("- "):
            add_bullet(doc, stripped[2:])
            i += 1
            continue

        add_body_paragraph(doc, stripped)
        i += 1

    doc.save(OUT)
    print(f"wrote {OUT} ({OUT.stat().st_size / 1024:.1f} KB)")
    print(f"headings: {len(headings)}, lines: {len(body)}")


if __name__ == "__main__":
    main()
