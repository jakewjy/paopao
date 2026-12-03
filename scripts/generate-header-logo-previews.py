#!/usr/bin/env python3
"""生成侧栏顶部品牌 Logo 的候选预览（不修改项目代码）。"""
from __future__ import annotations

import math
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "header-logo-previews"
OUT.mkdir(parents=True, exist_ok=True)
FONT = "/System/Library/Fonts/STHeiti Medium.ttc"
S = 256  # 每个 logo 的高分辨率画布


def grad(size, c1, c2, diagonal=True):
    yy, xx = np.mgrid[0:size, 0:size]
    t = (xx / size + yy / size) / 2 if diagonal else yy / size
    arr = np.zeros((size, size, 3), np.float32)
    for ch in range(3):
        arr[:, :, ch] = c1[ch] * (1 - t) + c2[ch] * t
    return Image.fromarray(np.clip(arr, 0, 255).astype("uint8"), "RGB")


def rounded_mask(size, radius):
    m = Image.new("L", (size, size), 0)
    ImageDraw.Draw(m).rounded_rectangle((0, 0, size - 1, size - 1), radius=radius, fill=255)
    return m


def bubble_mask(size, box, radius, tail=True):
    m = Image.new("L", (size, size), 0)
    d = ImageDraw.Draw(m)
    d.rounded_rectangle(tuple(int(v) for v in box), radius=radius, fill=255)
    if tail:
        x0, y0, x1, y1 = box
        d.polygon([(int(x0 + 0.28 * size), int(y1 - 4)),
                   (int(x0 + 0.16 * size), int(y1 + 0.20 * size)),
                   (int(x0 + 0.52 * size), int(y1 - 2))], fill=255)
    return m


def finish(im):
    return im.convert("RGBA")


def option_a():
    im = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    m = rounded_mask(S, 58)
    im.paste(grad(S, (46, 118, 236), (130, 70, 210)), (0, 0), m)
    bm = bubble_mask(S, (52, 74, 210, 168), 42)
    im.paste(Image.new("RGBA", (S, S), (255, 255, 255, 255)), (0, 0), bm)
    d = ImageDraw.Draw(im)
    d.ellipse((100, 104, 126, 130), fill=(90, 225, 255, 255))
    d.ellipse((142, 104, 168, 130), fill=(255, 105, 175, 255))
    return finish(im)


def option_b():
    im = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    d.ellipse((16, 16, 240, 240), fill=(52, 130, 245, 255))
    d.ellipse((58, 52, 130, 124), fill=(255, 255, 255, 235))
    d.ellipse((132, 112, 204, 184), fill=(255, 170, 195, 245))
    return finish(im)


def option_c():
    im = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    d.ellipse((20, 56, 176, 212), outline=(70, 220, 255, 255), width=14)
    d.ellipse((92, 20, 236, 164), outline=(255, 95, 170, 255), width=14)
    d.ellipse((112, 104, 148, 140), fill=(255, 255, 255, 255))
    return finish(im)


def option_d():
    im = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    m = rounded_mask(S, 58)
    im.paste(Image.new("RGBA", (S, S), (22, 26, 40, 255)), (0, 0), m)
    font = ImageFont.truetype(FONT, 200)
    mask = Image.new("L", (S, S), 0)
    ImageDraw.Draw(mask).text((50, 18), "P", font=font, fill=255)
    im.paste(Image.new("RGBA", (S, S), (255, 255, 255, 255)), (0, 0), mask)
    hole = Image.new("L", (S, S), 0)
    ImageDraw.Draw(hole).ellipse((132, 58, 196, 122), fill=255)
    im.paste(Image.new("RGBA", (S, S), (22, 26, 40, 255)), (0, 0), hole)
    d = ImageDraw.Draw(im)
    d.ellipse((136, 62, 192, 118), fill=(120, 200, 255, 255))
    return finish(im)


def option_e():
    im = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    m = rounded_mask(S, 58)
    im.paste(grad(S, (255, 236, 242), (235, 205, 220), diagonal=False), (0, 0), m)
    bm = bubble_mask(S, (48, 70, 214, 170), 46)
    im.paste(Image.new("RGBA", (S, S), (255, 255, 255, 255)), (0, 0), bm)
    d = ImageDraw.Draw(im)
    d.ellipse((96, 102, 124, 130), fill=(214, 72, 110, 255))
    d.ellipse((140, 102, 168, 130), fill=(92, 145, 235, 255))
    return finish(im)


def option_f():
    im = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    d.ellipse((18, 18, 238, 238), fill=(52, 126, 240, 255))
    # 心形
    h = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    hd = ImageDraw.Draw(h)
    hd.ellipse((86, 92, 140, 146), fill=(255, 122, 160, 255))
    hd.ellipse((128, 92, 182, 146), fill=(255, 122, 160, 255))
    hd.polygon([(86, 120), (182, 120), (134, 182)], fill=(255, 122, 160, 255))
    h = h.filter(ImageFilter.GaussianBlur(1))
    im.alpha_composite(h)
    return finish(im)


OPTIONS = [
    ("A", "同步主屏图标", "蓝紫方底 + 白气泡两点（推荐）", option_a),
    ("B", "双泡极简", "蓝泡 + 粉泡，柔和圆润", option_b),
    ("C", "交叠光环", "青粉两环，现代感", option_c),
    ("D", "P 泡", "字母 P 负形是泡", option_d),
    ("E", "暖色胶囊", "浅底白泡 + 玫红蓝点", option_e),
    ("F", "心泡升级", "保留蓝泡红心但更干净", option_f),
]


def draw_card(base: Image.Image, x: int, y: int, letter: str, name: str, desc: str, logo_fn):
    scale = 2
    card = Image.new("RGB", (560 * scale, 170 * scale), (34, 34, 40))
    d = ImageDraw.Draw(card)
    # header mock
    d.rounded_rectangle((16 * scale, 14 * scale, 544 * scale, 92 * scale), radius=12 * scale, fill=(48, 48, 56))
    logo = logo_fn().resize((30 * scale, 30 * scale), Image.LANCZOS)
    card.paste(logo, (34 * scale, 45 * scale), logo)
    font = ImageFont.truetype(FONT, 22 * scale)
    d.text((76 * scale, 44 * scale), "Paopao", font=font, fill=(245, 245, 247))
    # bell + users simple
    d.ellipse((470 * scale, 42 * scale, 494 * scale, 66 * scale), fill=(0, 122, 255, 255))
    d.text((478 * scale, 46 * scale), "5", font=ImageFont.truetype(FONT, 12 * scale), fill=(255, 255, 255))
    d.arc((506 * scale, 42 * scale, 528 * scale, 66 * scale), 200, 340, fill=(210, 210, 215), width=2 * scale)
    # labels
    d.text((22 * scale, 112 * scale), f"{letter}  {name}", font=ImageFont.truetype(FONT, 18 * scale), fill=(245, 245, 247))
    d.text((22 * scale, 140 * scale), desc, font=ImageFont.truetype(FONT, 14 * scale), fill=(165, 165, 175))
    card = card.resize((560, 170), Image.LANCZOS)
    base.paste(card, (x, y))


def main():
    sheet = Image.new("RGB", (1120, 510), (245, 245, 247))
    for i, (letter, name, desc, fn) in enumerate(OPTIONS):
        x = (i % 2) * 560
        y = (i // 2) * 170
        draw_card(sheet, x, y, letter, name, desc, fn)
    path = OUT / "header-logo-options.png"
    sheet.save(path, optimize=True)
    print(path)


if __name__ == "__main__":
    main()
