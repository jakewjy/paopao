#!/usr/bin/env python3
"""第三组：有趣但不幼稚 —— 星轨 / 霓虹 / 马卡龙 / 眨眼。"""
from __future__ import annotations

import importlib.util
import math
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "icon-candidates-v3"
S = 2048
K = S / 1024

spec2 = importlib.util.spec_from_file_location("icon_v2", ROOT / "scripts" / "generate-icon-candidates-v2.py")
v2 = importlib.util.module_from_spec(spec2)
assert spec2.loader is not None
spec2.loader.exec_module(v2)
base, ball, tail = v2.base, v2.ball, v2.tail
load_build_icons = v2.load_build_icons


def sparkle(draw: ImageDraw.ImageDraw, x: float, y: float, r: float, color=(255, 255, 255, 200)) -> None:
    x, y, r = x * K, y * K, r * K
    draw.line((x - r, y, x + r, y), fill=color, width=max(2, int(3 * K)))
    draw.line((x, y - r, x, y + r), fill=color, width=max(2, int(3 * K)))
    draw.ellipse((x - r * 0.28, y - r * 0.28, x + r * 0.28, y + r * 0.28), fill=color)


def stars(im: Image.Image, entries: list[tuple[float, float, float]]) -> None:
    d = ImageDraw.Draw(im, "RGBA")
    for x, y, r in entries:
        sparkle(d, x, y, r, (255, 245, 220, 190))


def tilted_ring(im: Image.Image, cx: float, cy: float, rx: float, ry: float, color: tuple[int, int, int, int], angle: float, width: int = 3) -> None:
    layer = Image.new("RGBA", im.size, (0, 0, 0, 0))
    ImageDraw.Draw(layer).ellipse(
        (cx * K - rx * K, cy * K - ry * K, cx * K + rx * K, cy * K + ry * K),
        outline=color, width=int(width * K),
    )
    layer = layer.rotate(angle, resample=Image.Resampling.BICUBIC, center=(cx * K, cy * K))
    im.paste(layer, (0, 0), layer)


def starplanet() -> Image.Image:
    im = base(
        [(0, "#241B4A"), (0.55, "#131032"), (1, "#08071A")],
        [(0.72, 0.26, 0.5, "#8E7BFF", 0.2)],
    )
    d = ImageDraw.Draw(im, "RGBA")
    for x, y, r in [(150, 180, 2), (850, 250, 2), (250, 780, 3), (900, 760, 2), (560, 130, 2)]:
        d.ellipse((x * K - r * K, y * K - r * K, x * K + r * K, y * K + r * K), fill=(255, 255, 255, 160))
    stars(im, [(200, 380, 12), (860, 600, 9)])
    tilted_ring(im, 430, 560, 330, 120, (240, 200, 130, 150), -22)
    ball(im, 430 * K, 560 * K, 224 * K, "#FFFFFF", "#D9D7F2", (0, 0, 0, 0.5))
    ball(im, 705 * K, 370 * K, 138 * K, "#FFD6A8", "#D9764F", (0, 0, 0, 0.45))
    return im.convert("RGB")


def neon() -> Image.Image:
    im = base(
        [(0, "#0A0E1C"), (0.55, "#111B35"), (1, "#070A16")],
        [(0.25, 0.25, 0.45, "#00E5FF", 0.18), (0.78, 0.72, 0.45, "#FF3D9A", 0.18)],
    )
    tilted_ring(im, 470, 540, 300, 250, (0, 229, 255, 90), 18, 4)
    tilted_ring(im, 470, 540, 350, 210, (255, 61, 154, 80), -30, 3)
    ball(im, 430 * K, 560 * K, 220 * K, "#E8FDFF", "#9FD8EC", (0, 0, 0, 0.5))
    ball(im, 700 * K, 380 * K, 142 * K, "#FFC2E2", "#E44B96", (0, 0, 0, 0.45))
    stars(im, [(190, 300, 11), (860, 700, 10)])
    return im.convert("RGB")


def macaron() -> Image.Image:
    im = base(
        [(0, "#FFF0F6"), (0.55, "#F3EAFE"), (1, "#E4F1FF")],
        [(0.25, 0.2, 0.5, "#FFFFFF", 0.45)],
    )
    ball(im, 430 * K, 560 * K, 226 * K, "#FFFFFF", "#F7DCE8", (150, 90, 120, 0.2))
    ball(im, 700 * K, 380 * K, 144 * K, "#C9F5E4", "#65C9A8", (120, 90, 120, 0.2))
    # 糖粒
    d = ImageDraw.Draw(im, "RGBA")
    for x, y, r, c in [(210, 300, 10, (255, 168, 190, 170)), (830, 680, 9, (140, 210, 255, 170)), (280, 820, 8, (255, 206, 120, 170))]:
        sparkle(d, x, y, r, c)
    return im.convert("RGB")


def wink() -> Image.Image:
    im = base(
        [(0, "#0C2B33"), (0.55, "#123F47"), (1, "#071C21")],
        [(0.75, 0.25, 0.5, "#FFB08A", 0.14)],
    )
    ball(im, 430 * K, 560 * K, 226 * K, "#FFFDF6", "#E4DCCB", (0, 0, 0, 0.48))
    ball(im, 700 * K, 380 * K, 142 * K, "#FFD3C2", "#E07A63", (0, 0, 0, 0.45))
    # 大泡：一只睁眼 + 微笑；小泡：眨眼线
    d = ImageDraw.Draw(im, "RGBA")
    ink = (58, 44, 52, 200)
    d.ellipse((370 * K, 515 * K, 388 * K, 533 * K), fill=ink)
    d.ellipse((455 * K, 515 * K, 473 * K, 533 * K), fill=ink)
    d.arc((390 * K, 545 * K, 455 * K, 600 * K), 15, 165, fill=ink, width=int(5 * K))
    d.arc((665 * K, 370 * K, 735 * K, 405 * K), 10, 170, fill=(120, 60, 60, 190), width=int(5 * K))
    stars(im, [(230, 300, 10), (860, 700, 9)])
    return im.convert("RGB")


ITEMS = [
    ("I-starplanet", "星轨 · 双泡", "星球环 + 星点，浪漫有趣", starplanet),
    ("J-neon", "霓虹 · 双泡", "青粉霓虹光环，潮流活泼", neon),
    ("K-macaron", "马卡龙 · 双泡", "糖果渐变 + 糖粒，轻盈可爱", macaron),
    ("L-wink", "眨眼 · 双泡", "一个微笑一个眨眼，有性格", wink),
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
        d.text((x + 24, 552), f"{'IJKL'[i]}  {name}", font=font, fill=(28, 28, 32))
        d.text((x + 24, 592), desc, font=small, fill=(96, 96, 104))
    sheet.save(OUT / "preview-contact-sheet.png", optimize=True)
    print(f"✓ 预览: {OUT / 'preview-contact-sheet.png'}")


if __name__ == "__main__":
    main()
