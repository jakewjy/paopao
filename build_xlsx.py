#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Build the MVP backlog / schedule / budget / compliance workbook."""

from pathlib import Path

from openpyxl import Workbook
from openpyxl.formatting.rule import FormulaRule
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.worksheet.datavalidation import DataValidation

ROOT = Path(__file__).resolve().parent
OUT = ROOT / "02_MVP功能与预算.xlsx"

NAVY = "1F2A44"
ACCENT = "C2185B"
LIGHT = "F5F6F8"
BAND = "F7F8FA"
BORDER = "D9DCE3"
WHITE = "FFFFFF"

thin = Side(style="thin", color=BORDER)
BORDER_ALL = Border(left=thin, right=thin, top=thin, bottom=thin)

TITLE_FONT = Font(name="微软雅黑", size=16, bold=True, color=WHITE)
SUB_FONT = Font(name="微软雅黑", size=9, color="D1D5DB")
HEAD_FONT = Font(name="微软雅黑", size=9.5, bold=True, color=WHITE)
BODY_FONT = Font(name="微软雅黑", size=9, color="1F2937")
BOLD_FONT = Font(name="微软雅黑", size=9, bold=True, color="1F2937")
SMALL_FONT = Font(name="微软雅黑", size=8.5, color="6B7280")

HEAD_FILL = PatternFill("solid", fgColor=NAVY)
TITLE_FILL = PatternFill("solid", fgColor=NAVY)
BAND_FILL = PatternFill("solid", fgColor=BAND)
ACCENT_FILL = PatternFill("solid", fgColor="FDF2F6")

CENTER = Alignment(horizontal="center", vertical="center", wrap_text=True)
LEFT = Alignment(horizontal="left", vertical="center", wrap_text=True)
LEFT_TOP = Alignment(horizontal="left", vertical="top", wrap_text=True)


def title_block(ws, title, subtitle, ncols):
    ws.merge_cells(start_row=1, start_column=1, end_row=1, end_column=ncols)
    c = ws.cell(row=1, column=1, value=title)
    c.font = TITLE_FONT
    c.alignment = Alignment(horizontal="left", vertical="center", indent=1)
    for col in range(1, ncols + 1):
        ws.cell(row=1, column=col).fill = TITLE_FILL
    ws.row_dimensions[1].height = 34

    ws.merge_cells(start_row=2, start_column=1, end_row=2, end_column=ncols)
    c = ws.cell(row=2, column=1, value=subtitle)
    c.font = SUB_FONT
    c.alignment = Alignment(horizontal="left", vertical="center", indent=1)
    for col in range(1, ncols + 1):
        ws.cell(row=2, column=col).fill = TITLE_FILL
    ws.row_dimensions[2].height = 20

    ws.row_dimensions[3].height = 8


def header_row(ws, row, headers):
    for i, h in enumerate(headers, start=1):
        c = ws.cell(row=row, column=i, value=h)
        c.font = HEAD_FONT
        c.fill = HEAD_FILL
        c.alignment = CENTER
        c.border = BORDER_ALL
    ws.row_dimensions[row].height = 28


def widths(ws, mapping):
    for col, w in mapping.items():
        ws.column_dimensions[col].width = w


def add_band(ws, row, ncols, fill=BAND_FILL):
    for i in range(1, ncols + 1):
        ws.cell(row=row, column=i).fill = fill


def style_body(ws, first_row, last_row, ncols, center_cols=()):
    for r in range(first_row, last_row + 1):
        for c in range(1, ncols + 1):
            cell = ws.cell(row=r, column=c)
            cell.font = BODY_FONT
            cell.border = BORDER_ALL
            cell.alignment = CENTER if c in center_cols else LEFT_TOP
        ws.row_dimensions[r].height = 30


def page_setup(ws, ncols):
    ws.page_setup.orientation = "landscape"
    ws.page_setup.fitToWidth = 1
    ws.page_setup.fitToHeight = 0
    ws.sheet_properties.pageSetUpPr.fitToPage = True
    ws.print_title_rows = "4:4"
    ws.sheet_view.showGridLines = False


wb = Workbook()

# ---------------------------------------------------------------- 功能清单
ws = wb.active
ws.title = "功能清单"
title_block(
    ws,
    "MVP 功能清单与工作量",
    "范围：1.0 上架版 + 1.1/1.2 迭代；人天为估算，末尾单列项目管理与联调缓冲",
    8,
)
headers = ["序号", "模块", "功能", "模式", "优先级", "版本", "人天", "说明"]
header_row(ws, 4, headers)

features = [
    ("账号", "手机号验证码 / 一键登录", "正常", "P0", "1.0", 8, "含风控与频繁登录限制"),
    ("账号", "资料 / 头像 / 二维码名片", "正常", "P0", "1.0", 6, "头像裁剪、CDN"),
    ("账号", "设备管理 / 登录风控", "正常", "P0", "1.0", 8, "异地提醒、踢下线"),
    ("好友", "搜索 / 申请 / 验证", "正常", "P0", "1.0", 10, "手机号、ID、二维码"),
    ("好友", "备注 / 标签 / 星标", "正常", "P0", "1.0", 6, ""),
    ("好友", "黑名单 / 举报", "正常", "P0", "1.0", 6, "与安全模块共用"),
    ("好友", "通讯录匹配（授权）", "正常", "P1", "1.0", 5, "必须单独授权，可拒绝"),
    ("单聊", "文本 / emoji / 粘贴", "正常", "P0", "1.0", 10, "含链接识别"),
    ("单聊", "图片 / 视频 / 文件", "正常", "P0", "1.0", 16, "压缩、断点、进度"),
    ("单聊", "语音消息", "正常", "P0", "1.0", 8, "60 秒、转文字（P1）"),
    ("单聊", "位置 / 名片", "正常", "P1", "1.0", 6, "位置需授权"),
    ("单聊", "引用 / 转发 / 多选", "正常", "P0", "1.0", 10, ""),
    ("单聊", "撤回 / 删除", "正常", "P0", "1.0", 6, "2 分钟撤回"),
    ("单聊", "搜索 / 草稿 / 置顶 / 免打扰", "正常", "P0", "1.0", 12, "本地全文索引"),
    ("单聊", "消息漫游 / 多端同步", "正常", "P0", "1.0", 14, "7 天免费，会员延长"),
    ("群聊", "创建 / 公告 / @", "正常", "P0", "1.0", 14, "500 人上限"),
    ("群聊", "成员管理 / 退群 / 群名片", "正常", "P0", "1.0", 10, ""),
    ("群聊", "免打扰 / 置顶 / 未读", "正常", "P0", "1.0", 6, ""),
    ("通话", "1v1 语音", "正常", "P0", "1.0", 10, "TRTC"),
    ("通话", "1v1 视频", "正常", "P0", "1.0", 16, "前后置、切换"),
    ("通话", "CallKit / 通话记录", "正常", "P0", "1.0", 10, "VoIP Push 合规"),
    ("通话", "美颜 / 弱网 / 切换", "正常", "P1", "1.0", 10, "720p/360p 自适应"),
    ("动态", "发布图文 / 视频 / 可见范围", "正常", "P1", "1.1", 18, "轻动态，不做完整朋友圈"),
    ("动态", "点赞 / 评论 / 举报", "正常", "P1", "1.1", 10, ""),
    ("支付", "收款码展示", "正常", "P1", "1.0", 3, "仅图片，不识别、不代收"),
    ("支付", "账单 / AA 记账", "正常", "P1", "1.1", 8, "不产生资金流"),
    ("支付", "IAP 会员 / 主题", "正常", "P0", "1.1", 14, "StoreKit 2 + 服务端验证"),
    ("支付", "订单 / 对账 / 退款", "正常", "P0", "1.1", 10, "IAP 账单核对"),
    ("情侣", "绑定 / 解绑 / 冷静期", "情侣", "P0", "1.0", 12, "邀请码、双向确认"),
    ("情侣", "已读回执", "情侣", "P0", "1.0", 16, "last_read_seq、多端同步"),
    ("情侣", "输入中 / 在线状态", "情侣", "P0", "1.0", 6, "可关闭"),
    ("情侣", "情侣空间 / 主题 / 气泡", "情侣", "P0", "1.0", 14, "设计资源另计"),
    ("情侣", "纪念日 / 提醒", "情侣", "P1", "1.0", 6, ""),
    ("情侣", "强提醒 / 专属铃声", "情侣", "P0", "1.0", 6, "免打扰例外"),
    ("情侣", "共同相册", "情侣", "P1", "1.1", 14, "私有读、加密存储"),
    ("情侣", "恋爱日记", "情侣", "P1", "1.1", 8, ""),
    ("情侣", "位置共享", "情侣", "P2", "1.2", 10, "单独授权、随时关闭"),
    ("情侣", "情侣任务 / 心动值", "情侣", "P2", "1.2", 10, "不做付费抽奖"),
    ("安全", "举报 / 审核 / 处置", "正常", "P0", "1.0", 14, "24h 响应"),
    ("安全", "账号注销 / 数据导出", "正常", "P0", "1.0", 8, "15 天冷静期"),
    ("安全", "青少年模式", "正常", "P0", "1.0", 8, "一键切换、支付限制"),
    ("安全", "隐私政策 / 权限管理", "正常", "P0", "1.0", 6, "单独同意、用时申请"),
    ("安全", "内容审核接入", "正常", "P0", "1.0", 10, "文本/图片/语音/视频"),
    ("基础", "推送 / 离线 / 角标", "正常", "P0", "1.0", 12, "APNs + 厂商通道"),
    ("基础", "长连接 / 心跳 / 重连", "正常", "P0", "1.0", 10, "弱网补偿"),
    ("基础", "数据埋点 / 监控", "正常", "P0", "1.0", 8, "留存、漏斗、告警"),
    ("基础", "后台管理", "正常", "P0", "1.0", 16, "用户/内容/订单/审核"),
    ("设计", "设计系统 / 核心页面", "正常", "P0", "1.0", 30, "含情侣主题规范"),
    ("设计", "情侣主题 / 商店素材", "情侣", "P1", "1.1", 12, ""),
    ("测试", "功能 / 兼容 / 弱网", "正常", "P0", "1.0", 40, "iOS/Android 主流机型"),
    ("测试", "审核回归 / 提审", "正常", "P0", "1.0", 10, "含录屏与账号准备"),
    ("合规", "备案 / 等保 / 资质", "正常", "P0", "1.0", 20, "与开发并行"),
    ("项目", "需求 / 项目管理", "正常", "P0", "1.0", 30, "26 周"),
    ("项目", "联调 / 发布 / 缓冲", "正常", "P0", "1.0", 120, "约 20% 缓冲"),
]

total_days = 0
for idx, row in enumerate(features, start=1):
    module, feature, mode, priority, version, days, note = row
    total_days += days
    ws.append([idx, module, feature, mode, priority, version, days, note])

last = 4 + len(features)
style_body(ws, 5, last, 8, center_cols=(1, 4, 5, 6, 7))
for r in range(5, last + 1):
    if (r - 5) % 2 == 1:
        add_band(ws, r, 8)

# total row
total_row = last + 1
ws.cell(row=total_row, column=1, value="合计")
ws.merge_cells(start_row=total_row, start_column=1, end_row=total_row, end_column=6)
c = ws.cell(row=total_row, column=1)
c.font = BOLD_FONT
c.alignment = Alignment(horizontal="right", vertical="center")
c.fill = ACCENT_FILL
c.border = BORDER_ALL
for col in range(2, 9):
    cell = ws.cell(row=total_row, column=col)
    cell.fill = ACCENT_FILL
    cell.border = BORDER_ALL
c = ws.cell(row=total_row, column=7, value=f"=SUM(G5:G{last})")
c.font = Font(name="微软雅黑", size=10, bold=True, color=ACCENT)
c.alignment = CENTER
c = ws.cell(row=total_row, column=8, value=f"约 {total_days} 人天（含 120 人天联调缓冲）；约为 9.5 人 × 110 天的 69%")
c.font = SMALL_FONT
c.alignment = LEFT
ws.row_dimensions[total_row].height = 26

widths(ws, {"A": 6, "B": 9, "C": 30, "D": 7, "E": 8, "F": 8, "G": 7, "H": 38})
ws.freeze_panes = "A5"
ws.auto_filter.ref = f"A4:H{last}"
page_setup(ws, 8)

# conditional formatting for priority
red_fill = PatternFill("solid", fgColor="FDE2E1")
amber_fill = PatternFill("solid", fgColor="FEF3C7")
gray_fill = PatternFill("solid", fgColor="E5E7EB")
ws.conditional_formatting.add(
    f"E5:E{last}", FormulaRule(formula=['$E5="P0"'], fill=red_fill)
)
ws.conditional_formatting.add(
    f"E5:E{last}", FormulaRule(formula=['$E5="P1"'], fill=amber_fill)
)
ws.conditional_formatting.add(
    f"E5:E{last}", FormulaRule(formula=['$E5="P2"'], fill=gray_fill)
)

# ---------------------------------------------------------------- 排期
ws = wb.create_sheet("排期")
title_block(ws, "26 周交付排期", "关键路径：资质与审核；开发可并行，资质不能。周次为相对周，W0 即项目启动周。", 8)
header_row(ws, 4, ["阶段", "周次", "开始周", "结束周", "里程碑", "交付物", "负责", "状态"])

schedule = [
    ("阶段 0 立项与资质", "W0–W4", 0, 4, "M1 资质受理", "决策纪要、公司/商标、备案回执、原型", "创始人/产品/合规", "未开始"),
    ("阶段 1 设计与技术验证", "W2–W6", 2, 6, "M2 Demo 可跑", "设计系统、IM/TRTC/IAP/CallKit spike", "设计/技术", "未开始"),
    ("阶段 2 核心 IM", "W5–W14", 5, 14, "M3 功能冻结", "账号、好友、单聊、群聊、离线、多端", "客户端/后端", "未开始"),
    ("阶段 3 通话与推送", "W10–W16", 10, 16, "M4 通话可用", "1v1 音视频、CallKit、厂商推送", "客户端/后端", "未开始"),
    ("阶段 4 情侣模式", "W12–W18", 12, 18, "M5 情侣完整", "绑定、已读、空间、纪念日、强提醒", "客户端/后端/设计", "未开始"),
    ("阶段 5 支付与会员", "W14–W20", 14, 20, "M6 变现闭环", "IAP、账单、收款码、对账", "后端/客户端", "未开始"),
    ("阶段 6 合规与内测", "W16–W23", 16, 23, "M7 内测通过", "举报、注销、青少年、隐私、TestFlight", "合规/测试", "未开始"),
    ("阶段 7 提审与上架", "W21–W26", 21, 26, "M8 上架", "提审、整改、上架、发布", "产品/iOS", "未开始"),
]
for row in schedule:
    ws.append(row)
last = 4 + len(schedule)
style_body(ws, 5, last, 8, center_cols=(2, 3, 4, 8))
for r in range(5, last + 1):
    if (r - 5) % 2 == 1:
        add_band(ws, r, 8)
widths(ws, {"A": 26, "B": 10, "C": 8, "D": 8, "E": 16, "F": 46, "G": 18, "H": 10})
ws.freeze_panes = "A5"
ws.auto_filter.ref = f"A4:H{last}"
page_setup(ws, 8)
dv = DataValidation(type="list", formula1='"未开始,进行中,已完成,阻塞"', allow_blank=True)
ws.add_data_validation(dv)
dv.add(f"H5:H{last}")

# ---------------------------------------------------------------- 预算
ws = wb.create_sheet("预算")
title_block(ws, "预算估算（万元）", "区间 170–260 万元；本表取中位偏上，含 10% 预备金，不含市场推广与后续运营。", 5)
header_row(ws, 4, ["类别", "金额（万元）", "占比", "说明", "备注"])

budget = [
    ("人力", 165, "9.5 人 × 5.5 个月，含社保公积金", "最大项，可按外包/裁剪调整"),
    ("资质与法务", 15, "ICP 许可证、等保测评、软著、商标、协议", "周期长，钱不一定能加速"),
    ("云与第三方", 21, "服务器、带宽、COS/CDN、IM、TRTC、审核、短信", "建设期 6 个月"),
    ("设计与品牌", 8, "Logo、UI、商店素材、宣传物料", "可复用"),
    ("设备与杂项", 5, "测试机、开发者账号、差旅", "含 $99/年"),
]
for name, amount, desc, note in budget:
    ws.append([name, amount, None, desc, note])
first_budget = 5
last_budget = 4 + len(budget)
total_idx = last_budget + 3
for r in range(first_budget, last_budget + 1):
    ws.cell(row=r, column=3, value=f"=B{r}/$B${total_idx}")
style_body(ws, first_budget, last_budget, 5, center_cols=(2, 3))
for r in range(first_budget, last_budget + 1):
    ws.cell(row=r, column=2).number_format = "0.0"
    ws.cell(row=r, column=3).number_format = "0.0%"
    if (r - first_budget) % 2 == 1:
        add_band(ws, r, 5)

subtotal = last_budget + 1
ws.cell(row=subtotal, column=1, value="小计")
ws.cell(row=subtotal, column=2, value=f"=SUM(B{first_budget}:B{last_budget})")
ws.cell(row=subtotal, column=3, value=f"=B{subtotal}/B{total_idx}")
ws.cell(row=subtotal, column=4, value="不含预备金")
ws.cell(row=subtotal, column=5, value="")
for c in range(1, 6):
    cell = ws.cell(row=subtotal, column=c)
    cell.font = BOLD_FONT
    cell.fill = PatternFill("solid", fgColor="E5E7EB")
    cell.border = BORDER_ALL
    cell.alignment = CENTER if c in (2, 3) else LEFT
ws.cell(row=subtotal, column=2).number_format = "0.0"
ws.cell(row=subtotal, column=3).number_format = "0.0%"

contingency = subtotal + 1
ws.cell(row=contingency, column=1, value="预备金（10%）")
ws.cell(row=contingency, column=2, value=f"=ROUND(B{subtotal}*0.1,1)")
ws.cell(row=contingency, column=3, value=f"=B{contingency}/B{total_idx}")
ws.cell(row=contingency, column=4, value="需求变更、审核整改、延期")
for c in range(1, 6):
    cell = ws.cell(row=contingency, column=c)
    cell.font = BODY_FONT
    cell.border = BORDER_ALL
    cell.alignment = CENTER if c in (2, 3) else LEFT
ws.cell(row=contingency, column=2).number_format = "0.0"
ws.cell(row=contingency, column=3).number_format = "0.0%"

total = contingency + 1
ws.cell(row=total, column=1, value="合计")
ws.cell(row=total, column=2, value=f"=B{subtotal}+B{contingency}")
ws.cell(row=total, column=3, value="100%")
ws.cell(row=total, column=4, value="约 235 万元，落在 170–260 万元区间")
for c in range(1, 6):
    cell = ws.cell(row=total, column=c)
    cell.font = Font(name="微软雅黑", size=11, bold=True, color=ACCENT)
    cell.fill = ACCENT_FILL
    cell.border = BORDER_ALL
    cell.alignment = CENTER if c in (2, 3) else LEFT
ws.cell(row=total, column=2).number_format = "0.0"

widths(ws, {"A": 18, "B": 14, "C": 10, "D": 52, "E": 34})
ws.freeze_panes = "A5"
page_setup(ws, 5)

# ---------------------------------------------------------------- 合规
ws = wb.create_sheet("合规")
title_block(ws, "上架与合规清单", "中国区 App Store + 境内运营；周期为常见区间，实际以主管部门与代办反馈为准。", 7)
header_row(ws, 4, ["事项", "主管/机构", "前置条件", "预计周期", "负责", "状态", "备注"])

compliance = [
    ("营业执照", "市场监管局", "经营范围含互联网信息服务", "1–2 周", "创始人", "未开始", "公司主体是后面所有资质的前提"),
    ("域名 + ICP 备案", "工信部/接入商", "域名实名、服务器境内", "2–4 周", "运维", "未开始", "与 App 备案分开"),
    ("APP 备案", "工信部/接入商", "包名、公钥、隐私政策", "2–6 周", "合规", "未开始", "App Store Connect 需填写"),
    ("ICP 许可证（经营性）", "省通信管理局", "内资主体、注册资本 100 万（省内）/1000 万（跨省）、3 名社保", "2–6 个月", "法务/代办", "未开始", "会员收费前必须"),
    ("公安联网备案", "公安机关", "ICP 备案后 30 日内", "1–2 周", "运维", "未开始", ""),
    ("等保 2.0 定级备案 + 测评", "公安/测评机构", "系统定级、整改", "2–4 个月", "安全", "未开始", "按三级目标建设"),
    ("软件著作权", "版权中心", "源代码、说明书", "1–3 个月", "法务", "未开始", "部分省份备案会用到"),
    ("商标（9/38/42 类）", "商标局", "检索、申请书", "6–12 个月", "法务", "未开始", "至少先拿受理书"),
    ("微信开放平台 / 支付商户", "腾讯", "营业执照、对公账户", "2–6 周", "支付", "未开始", "登录 + 支付"),
    ("苹果开发者账号", "Apple", "公司主体、D-U-N-S", "1–3 周", "iOS", "未开始", "$99/年"),
    ("算法备案", "网信办", "如有推荐/排序", "2–4 个月", "合规", "未开始", "1.0 不做推荐可暂缓"),
]
for row in compliance:
    ws.append(row)
last = 4 + len(compliance)
style_body(ws, 5, last, 7, center_cols=(4, 6))
for r in range(5, last + 1):
    if (r - 5) % 2 == 1:
        add_band(ws, r, 7)
widths(ws, {"A": 26, "B": 20, "C": 34, "D": 12, "E": 14, "F": 10, "G": 34})
ws.freeze_panes = "A5"
ws.auto_filter.ref = f"A4:G{last}"
page_setup(ws, 7)
dv = DataValidation(type="list", formula1='"未开始,进行中,已完成,阻塞"', allow_blank=True)
ws.add_data_validation(dv)
dv.add(f"F5:F{last}")

# ---------------------------------------------------------------- 风险
ws = wb.create_sheet("风险")
title_block(ws, "风险登记册", "概率/影响为高、中、低；等级用于排序，不替代判断。", 7)
header_row(ws, 4, ["风险", "概率", "影响", "等级", "触发信号", "应对", "负责人"])

risks = [
    ("支付合规（二清/资金池）", "高", "高", "致命", "设计出现“先收后付”", "1.0 不做资金业务；1.5 只与持牌机构合作", "创始人"),
    ("苹果 4.3 同质化", "中", "高", "高", "审核说与现有 App 相似", "差异化演示、录屏、申诉", "产品"),
    ("3.1.1 支付违规", "中", "高", "高", "审核指出外部支付", "全量 IAP，移除外链", "产品/iOS"),
    ("资质周期", "高", "高", "高", "许可证 2 个月无进展", "第 0 周启动，免费版先上", "合规"),
    ("内容违规/擦边", "中", "高", "致命", "举报量上升、审核警告", "机器+人工、年龄分级、封号", "运营"),
    ("情侣隐私争议", "中", "中", "中", "用户投诉“被监控”", "双向授权、可关闭、透明文案", "产品"),
    ("消息丢失/多端不一致", "中", "高", "高", "客诉、对账差异", "seq/ACK/幂等/补偿任务", "后端"),
    ("推送到达率低", "高", "中", "中", "Android 离线多", "厂商通道 + 长连接 + 兜底", "客户端"),
    ("成本超支", "中", "中", "中", "人力/云超预算 20%", "砍范围、SDK、分阶段", "创始人"),
    ("商标/名称侵权", "低", "高", "高", "律师函/审核 5.2.5", "提前检索、备用名", "法务"),
    ("未成年人合规", "中", "高", "高", "监管检查", "青少年模式、实名、支付限制", "合规"),
    ("数据泄露", "低", "高", "致命", "异常访问/拖库", "加密、权限、等保、演练", "安全"),
]
for row in risks:
    ws.append(row)
last = 4 + len(risks)
style_body(ws, 5, last, 7, center_cols=(2, 3, 4))
for r in range(5, last + 1):
    if (r - 5) % 2 == 1:
        add_band(ws, r, 7)
widths(ws, {"A": 28, "B": 7, "C": 7, "D": 8, "E": 30, "F": 46, "G": 12})
ws.freeze_panes = "A5"
ws.auto_filter.ref = f"A4:G{last}"
page_setup(ws, 7)
# risk level colors
ws.conditional_formatting.add(f"D5:D{last}", FormulaRule(formula=['$D5="致命"'], fill=PatternFill("solid", fgColor="F4C7C3")))
ws.conditional_formatting.add(f"D5:D{last}", FormulaRule(formula=['$D5="高"'], fill=PatternFill("solid", fgColor="FDE2E1")))
ws.conditional_formatting.add(f"D5:D{last}", FormulaRule(formula=['$D5="中"'], fill=PatternFill("solid", fgColor="FEF3C7")))
ws.conditional_formatting.add(f"D5:D{last}", FormulaRule(formula=['$D5="低"'], fill=PatternFill("solid", fgColor="E5E7EB")))

# ---------------------------------------------------------------- 决策
ws = wb.create_sheet("决策")
title_block(ws, "五个待拍板", "建议在第一次决策会上全部落纸；状态用于跟踪，不替代会议纪要。", 6)
header_row(ws, 4, ["编号", "决策", "选项", "建议", "状态", "影响"])
decisions = [
    ("D1", "平台范围", "iOS 先行 / iOS + Android 同步", "双端同步，iOS 先提审", "待定", "预算、网络效应"),
    ("D2", "客户端技术", "Flutter / SwiftUI + Kotlin 双原生", "Flutter + 原生模块", "待定", "人力结构、性能"),
    ("D3", "情侣模式收费", "免费 / 订阅", "免费，卖主题与云空间", "待定", "增长、IAP 合规"),
    ("D4", "支付范围", "IAP + 记账 / 接持牌机构", "1.0 前者，1.5 后者", "待定", "合规风险、周期"),
    ("D5", "目标市场", "中国区 / 出海", "先中国区", "待定", "资质、数据架构"),
]
for row in decisions:
    ws.append(row)
last = 4 + len(decisions)
style_body(ws, 5, last, 6, center_cols=(1, 5))
for r in range(5, last + 1):
    if (r - 5) % 2 == 1:
        add_band(ws, r, 6)
widths(ws, {"A": 7, "B": 16, "C": 34, "D": 34, "E": 10, "F": 26})
ws.freeze_panes = "A5"
page_setup(ws, 6)
dv = DataValidation(type="list", formula1='"待定,已定,已变更"', allow_blank=True)
ws.add_data_validation(dv)
dv.add(f"E5:E{last}")

wb.save(OUT)
print(f"wrote {OUT} ({OUT.stat().st_size / 1024:.1f} KB)")
print(f"features: {len(features)}, person-days: {total_days}")
