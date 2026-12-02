#!/usr/bin/env python3
"""第五组：保留霓虹质感，但重做构图 —— 双环 / 波纹 / 分色 / 光束。"""
from __future__ import annotations

import importlib.util
import math
from pathlib import Path

import numpy as np
from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "icon-candidates-v5"
S = 2048
K = S / 1024

spec4 = importlib.util.spec_from_file_location("icon_v4", ROOT / "scripts" / "generate-icon-candidates-v4.py")
v4 = importlib.util.module_from_spec(spec4)
assert spec4.loader is not None
spec4.loader.exec_module(v4)
base, ball, sparkle, stars, tilted_ring = v4.base, v4.ball, v4.sparkle, v4.stars, v4.tilted_ring
load_build_icons = v4.load_build_icons


def neon_stroke(im: Image.Image, box: tuple[float, float, float, float], color: tuple[int, int, int], width: int, glow: float = 0.9) -> None:
    """带光晕的霓虹描边。"""
    layer = Image.new("RGBA", im.size, (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    b = tuple(int(v * K) for v in box)
    d.ellipse(b, outline=color + (255,), width=int(width * K))
    halo = layer.filter(ImageFilter.GaussianBlur(18 * K))
    halo.putalpha(halo.getchannel("A").point(lambda v: int(v * glow)))
    im.paste(halo, (0, 0), halo)
    im.paste(layer, (0, 0), layer)


def glow_dot(im: Image.Image, cx: float, cy: float, r: float, color: tuple[int, int, int]) -> None:
    layer = Image.new("RGBA", im.size, (0, 0, 0, 0))
    ImageDraw.Draw(layer).ellipse(
        ((cx - r) * K, (cy - r) * K, (cx + r) * K, (cy + r) * K), fill=color + (255,)
    )
    halo = layer.filter(ImageFilter.GaussianBlur(26 * K))
    halo.putalpha(halo.getchannel("A").point(lambda v: int(v * 0.8)))
    im.paste(halo, (0, 0), halo)
    im.paste(layer, (0, 0), layer)


def double_rings() -> Image.Image:
    im = base(
        [(0, "#070A18"), (0.55, "#0D1430"), (1, "#050712")],
        [(0.3, 0.3, 0.45, "#00D9FF", 0.16), (0.75, 0.7, 0.45, "#FF3D9A", 0.16)],
    )
    # 两个交叠的霓虹环，取代实心圆泡
    neon_stroke(im, (205, 340, 675, 810), (0, 224, 255), 22, 0.95)
    neon_stroke(im, (425, 185, 895, 655), (255, 61, 154), 22, 0.95)
    glow_dot(im, 420, 575, 86, (175, 245, 255))
    glow_dot(im, 690, 410, 70, (255, 175, 215))
    stars(im, [(170, 230, 10), (870, 760, 9)])
    return im.convert("RGB")


def ripples() -> Image.Image:
    im = base(
        [(0, "#08101F"), (0.55, "#0E2038"), (1, "#050A14")],
        [(0.4, 0.5, 0.5, "#3FE0FF", 0.14)],
    )
    for cx, cy, color in [
        (410, 580, (80, 220, 255)),
        (700, 390, (255, 120, 190)),
    ]:
        for i, r in enumerate([110, 190, 270]):
            alpha = 150 - i * 38
            layer = Image.new("RGBA", im.size, (0, 0, 0, 0))
            ImageDraw.Draw(layer).ellipse(
                ((cx - r) * K, (cy - r) * K, (cx + r) * K, (cy + r) * K),
                outline=color + (alpha,), width=int((8 - i) * K),
            )
            layer = layer.filter(ImageFilter.GaussianBlur(6 * K))
            im.paste(layer, (0, 0), layer)
    glow_dot(im, 410, 580, 92, (220, 250, 255))
    glow_dot(im, 700, 390, 78, (255, 190, 225))
    stars(im, [(190, 230, 9), (860, 730, 9)])
    return im.convert("RGB")


def split_bubble() -> Image.Image:
    im = base(
        [(0, "#0B0E1E"), (0.55, "#111A36"), (1, "#060814")],
        [(0.25, 0.25, 0.45, "#00E5FF", 0.16), (0.8, 0.75, 0.45, "#FF3D9A", 0.16)],
    )
    cx, cy, r = 470 * K, 540 * K, 250 * K
    # 斜向分色大泡
    mask = Image.new("L", im.size, 0)
    ImageDraw.Draw(mask).ellipse((cx - r, cy - r, cx + r, cy + r), fill=255)
    left = Image.new("RGBA", im.size, (0, 0, 0, 0))
    ImageDraw.Draw(left).rectangle((cx - r, cy - r, cx + r, cy + r), fill=(120, 240, 255, 255))
    right = Image.new("RGBA", im.size, (0, 0, 0, 0))
    ImageDraw.Draw(right).polygon(
        [(cx - r, cy + r), (cx + r, cy - r), (cx + r, cy + r)], fill=(255, 90, 170, 255)
    )
    split = Image.new("RGBA", im.size, (0, 0, 0, 0))
    split.paste(left, (0, 0), mask)
    right_mask = ImageChops.multiply(mask, right.getchannel("A"))
    split.paste(right, (0, 0), right_mask)
    halo = split.filter(ImageFilter.GaussianBlur(30 * K))
    halo.putalpha(halo.getchannel("A").point(lambda v: int(v * 0.45)))
    im.paste(halo, (0, 0), halo)
    im.paste(split, (0, 0), mask)
    neon_stroke(im, (cx - r, cy - r, cx + r, cy + r), (255, 255, 255), 5, 0.35)
    # 小泡压在右上，像另一个人
    ball(im, 710 * K, 365 * K, 132 * K, "#FFF0F8", "#E7A7C8", (0, 0, 0, 0.42))
    stars(im, [(180, 260, 9), (870, 720, 9)])
    return im.convert("RGB")


def light_beam() -> Image.Image:
    im = base(
        [(0, "#07101C"), (0.55, "#0E1B33"), (1, "#050912")],
        [(0.5, 0.5, 0.5, "#7B8CFF", 0.14)],
    )
    # 两点之间一束渐变光，象征连接
    beam = Image.new("RGBA", im.size, (0, 0, 0, 0))
    bd = ImageDraw.Draw(beam)
    bd.line((395 * K, 595 * K, 690 * K, 385 * K), fill=(255, 255, 255, 220), width=int(26 * K))
    for i in range(8):
        t = i / 7
        x = (395 + (690 - 395) * t) * K
        y = (595 + (385 - 595) * t) * K
        c = (int(0 + 255 * t), int(220 - 80 * t), int(255 - 60 * t), 200)
        bd.ellipse((x - 16 * K, y - 16 * K, x + 16 * K, y + 16 * K), fill=c)
    beam = beam.filter(ImageFilter.GaussianBlur(12 * K))
    im.paste(beam, (0, 0), beam)
    glow_dot(im, 400, 590, 108, (120, 235, 255))
    glow_dot(im, 690, 385, 92, (255, 150, 205))
    stars(im, [(190, 240, 10), (860, 720, 9), (280, 800, 8)])
    return im.convert("RGB")


ITEMS = [
    ("S-double-rings", "双环霓虹", "两枚交叠光环，完全跳出圆泡构图", double_rings),
    ("T-ripples", "波纹霓虹", "双泡扩散涟漪，动态感最强", ripples),
    ("U-split", "分色霓虹", "一颗泡切成青粉两半，寓意两个人", split_bubble),
    ("V-beam", "光束霓虹", "两泡之间一束光，连接感明确", light_beam),
]


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    bi = load_build_icons()
    previews = []
    for key, name, desc, fn in ITEMS:
        dest = OUT / key
        (dest / "icons").mkdir(parents=True, exist_ok=True)
        flat = fn()
        flat.save(dest / "icon-render-2048.png", optimize=True)
        bi.PWA_DIR = dest / "icons"
        bi.PUBLIC_DIR = dest
        bi.write_pwa_icons(flat)
        bi.write_favicons(flat)
        previews.append((name, desc, flat.resize((512, 512), Image.LANCZOS)))
        print(f"✓ {key}: {name} -> {dest}")

    cell_w, cell_h = 560, 640
    sheet = Image.new("RGB", (cell_w * 4, cell_h), (245, 245, 247))
    font_path = Path("/System/Library/Fonts/STHeiti Medium.ttc")
    font = ImageFont.truetype(str(font_path), 28) if font_path.exists() else ImageFont.load_default()
    small = ImageFont.truetype(str(font_path), 18) if font_path.exists() else ImageFont.load_default()
    d = ImageDraw.Draw(sheet)
    for i, (name, desc, img) in enumerate(previews):
        x = i * cell_w
        sheet.paste(img, (x + (cell_w - 512) // 2, 24))
        d.text((x + 24, 552), f"{'STUV'[i]}  {name}", font=font, fill=(28, 28, 32))
        d.text((x + 24, 592), desc, font=small, fill=(96, 96, 104))
    sheet.save(OUT / "preview-contact-sheet.png", optimize=True)
    print(f"✓ 预览: {OUT / 'preview-contact-sheet.png'}")


if __name__ == "__main__":
    main()
