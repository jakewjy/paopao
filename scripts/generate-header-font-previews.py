#!/usr/bin/env python3
"""A 款顶栏 Logo：换字体 + 换配色的多版预览。"""
from __future__ import annotations

from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "header-logo-previews"
OUT.mkdir(parents=True, exist_ok=True)
ZH_FONT = "/System/Library/Fonts/STHeiti Medium.ttc"

FONTS = {
    "Helvetica Neue": "/System/Library/Fonts/HelveticaNeue.ttc",
    "Avenir Next": "/System/Library/Fonts/Avenir Next.ttc",
    "SF Pro": "/System/Library/Fonts/SFNS.ttf",
    "Optima": "/System/Library/Fonts/Optima.ttc",
    "Palatino": "/System/Library/Fonts/Palatino.ttc",
    "Avenir Condensed": "/System/Library/Fonts/Avenir Next Condensed.ttc",
}

VARIANTS = [
    ("G", "蓝紫 → 青蓝", "Helvetica Neue", (46, 118, 236), (46, 190, 236), (90, 225, 255), (255, 105, 175), 0),
    ("H", "薄荷绿", "Avenir Next", (30, 150, 140), (60, 200, 160), (180, 255, 230), (255, 145, 175), 0),
    ("I", "玫瑰珊瑚", "SF Pro", (196, 62, 105), (232, 110, 120), (255, 190, 205), (120, 190, 255), 0),
    ("J", "暖橙", "Optima", (196, 110, 40), (230, 160, 60), (255, 220, 160), (255, 130, 145), 0),
    ("K", "石墨银", "Palatino", (70, 76, 92), (120, 128, 146), (215, 220, 232), (255, 140, 165), 0),
    ("L", "深靛蓝", "Avenir Condensed", (32, 52, 130), (70, 95, 200), (140, 210, 255), (255, 110, 170), 2),
]


def grad(size, c1, c2):
    yy, xx = np.mgrid[0:size, 0:size]
    t = (xx / size + yy / size) / 2
    arr = np.zeros((size, size, 3), np.float32)
    for ch in range(3):
        arr[:, :, ch] = c1[ch] * (1 - t) + c2[ch] * t
    return Image.fromarray(np.clip(arr, 0, 255).astype("uint8"), "RGB")


def logo(c1, c2, d1, d2):
    S = 256
    im = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    m = Image.new("L", (S, S), 0)
    ImageDraw.Draw(m).rounded_rectangle((0, 0, S - 1, S - 1), radius=58, fill=255)
    im.paste(grad(S, c1, c2), (0, 0), m)

    bm = Image.new("L", (S, S), 0)
    bd = ImageDraw.Draw(bm)
    bd.rounded_rectangle((52, 74, 210, 168), radius=42, fill=255)
    bd.polygon([(124, 164), (96, 214), (166, 166)], fill=255)
    im.paste(Image.new("RGBA", (S, S), (255, 255, 255, 255)), (0, 0), bm)
    d = ImageDraw.Draw(im)
    d.ellipse((100, 104, 126, 130), fill=d1 + (255,))
    d.ellipse((142, 104, 168, 130), fill=d2 + (255,))
    return im.resize((30, 30), Image.LANCZOS)


def draw_card(base, x, y, letter, color_name, font_name, c1, c2, d1, d2, font_index):
    scale = 2
    card = Image.new("RGB", (560 * scale, 170 * scale), (34, 34, 40))
    d = ImageDraw.Draw(card)
    d.rounded_rectangle((16 * scale, 14 * scale, 544 * scale, 92 * scale), radius=12 * scale, fill=(48, 48, 56))
    lg = logo(c1, c2, d1, d2).resize((30 * scale, 30 * scale), Image.LANCZOS)
    card.paste(lg, (34 * scale, 45 * scale), lg)
    font = ImageFont.truetype(FONTS[font_name], 22 * scale, index=font_index)
    d.text((76 * scale, 42 * scale), "Paopao", font=font, fill=(245, 245, 247))
    d.ellipse((470 * scale, 42 * scale, 494 * scale, 66 * scale), fill=(0, 122, 255))
    d.text((478 * scale, 46 * scale), "5", font=ImageFont.truetype(FONTS["Helvetica Neue"], 12 * scale), fill=(255, 255, 255))
    d.arc((506 * scale, 42 * scale, 528 * scale, 66 * scale), 200, 340, fill=(210, 210, 215), width=2 * scale)
    d.text((22 * scale, 112 * scale), f"{letter}  {color_name}", font=ImageFont.truetype(ZH_FONT, 18 * scale), fill=(245, 245, 247))
    d.text((22 * scale, 140 * scale), f"字体：{font_name}", font=ImageFont.truetype(ZH_FONT, 14 * scale), fill=(165, 165, 175))
    card = card.resize((560, 170), Image.LANCZOS)
    base.paste(card, (x, y))


def main():
    sheet = Image.new("RGB", (1120, 510), (245, 245, 247))
    for i, v in enumerate(VARIANTS):
        letter, color_name, font_name, c1, c2, d1, d2, idx = v
        draw_card(sheet, (i % 2) * 560, (i // 2) * 170, letter, color_name, font_name, c1, c2, d1, d2, idx)
    path = OUT / "header-logo-font-color-options.png"
    sheet.save(path, optimize=True)
    print(path)


if __name__ == "__main__":
    main()
