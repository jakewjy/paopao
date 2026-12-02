#!/usr/bin/env python3
"""第四组：再给 6 个方向 —— 极光糖 / 复古徽章 / 液态霓虹 / 镭射 / 夜灯 / 手绘。"""
from __future__ import annotations

import importlib.util
import math
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "icon-candidates-v4"
S = 2048
K = S / 1024

spec3 = importlib.util.spec_from_file_location("icon_v3", ROOT / "scripts" / "generate-icon-candidates-v3.py")
v3 = importlib.util.module_from_spec(spec3)
assert spec3.loader is not None
spec3.loader.exec_module(v3)
base, ball, sparkle, stars, tilted_ring = v3.base, v3.ball, v3.sparkle, v3.stars, v3.tilted_ring
rgb, circle_gradient = v3.v2.rgb, v3.v2.circle_gradient
load_build_icons = v3.load_build_icons


def blob_points(cx: float, cy: float, r: float, wobble: float, phase: float = 0.0, n: int = 40) -> list[tuple[float, float]]:
    pts = []
    for i in range(n):
        a = 2 * math.pi * i / n
        k = 1 + wobble * math.sin(3 * a + phase) + wobble * 0.5 * math.cos(5 * a - phase)
        pts.append((cx + math.cos(a) * r * k, cy + math.sin(a) * r * k))
    return pts


def paste_blob(im: Image.Image, pts: list[tuple[float, float]], c1: str, c2: str, bounds: tuple[float, float, float, float]) -> None:
    x0, y0, x1, y1 = bounds
    w, h = int((x1 - x0) * K), int((y1 - y0) * K)
    patch = Image.fromarray(circle_gradient(max(w, h), c1, c2).astype("uint8"), "RGB").resize((w, h), Image.LANCZOS)
    mask = Image.new("L", im.size, 0)
    ImageDraw.Draw(mask).polygon([(p[0] * K, p[1] * K) for p in pts], fill=255)
    mask = mask.crop((int(x0 * K), int(y0 * K), int(x0 * K) + w, int(y0 * K) + h))
    im.paste(patch, (int(x0 * K), int(y0 * K)), mask)


def aurora_candy() -> Image.Image:
    im = base(
        [(0, "#1B2A6B"), (0.5, "#5B3FA8"), (1, "#1D7A8C")],
        [(0.2, 0.18, 0.5, "#7DE2FF", 0.2), (0.8, 0.75, 0.45, "#FF7BC8", 0.18)],
    )
    tilted_ring(im, 450, 545, 320, 230, (255, 255, 255, 70), 22, 3)
    ball(im, 430 * K, 560 * K, 224 * K, "#F2FFFF", "#A8DCEC", (0, 0, 0, 0.42))
    ball(im, 700 * K, 380 * K, 142 * K, "#FFD1E8", "#D95C9C", (0, 0, 0, 0.42))
    stars(im, [(190, 260, 10), (850, 700, 9), (820, 180, 7)])
    return im.convert("RGB")


def retro_badge() -> Image.Image:
    im = base(
        [(0, "#F8EDD4"), (0.55, "#F0DFBC"), (1, "#E2CBA1")],
        [(0.5, 0.45, 0.6, "#FFF8E8", 0.3)],
    )
    # 放射阳光
    rays = Image.new("RGBA", im.size, (0, 0, 0, 0))
    rd = ImageDraw.Draw(rays)
    for i in range(24):
        a = 2 * math.pi * i / 24
        if i % 2:
            continue
        x0, y0 = 512 * K, 512 * K
        r = 700 * K
        rd.polygon([
            (x0, y0),
            (x0 + math.cos(a - 0.045) * r, y0 + math.sin(a - 0.045) * r),
            (x0 + math.cos(a + 0.045) * r, y0 + math.sin(a + 0.045) * r),
        ], fill=(196, 150, 84, 34))
    im.paste(rays, (0, 0), rays)
    tilted_ring(im, 512, 512, 400, 400, (120, 78, 48, 130), 0, 5)
    ball(im, 430 * K, 560 * K, 224 * K, "#FFF9EE", "#E7D2B0", (110, 80, 60, 0.24))
    ball(im, 700 * K, 380 * K, 142 * K, "#D9534F", "#9E2B2B", (90, 50, 40, 0.3))
    stars(im, [(180, 220, 10), (860, 760, 10)])
    return im.convert("RGB")


def fluid_neon() -> Image.Image:
    im = base(
        [(0, "#080B1B"), (0.55, "#101A3A"), (1, "#060916")],
        [(0.3, 0.3, 0.5, "#00D9FF", 0.16), (0.75, 0.7, 0.45, "#B04CFF", 0.16)],
    )
    big = blob_points(430, 560, 232, 0.055, 0.4)
    paste_blob(im, big, "#B8F7FF", "#4A8FE8", (180, 310, 680, 810))
    small = blob_points(700, 380, 150, 0.06, 1.2)
    paste_blob(im, small, "#FFB8E8", "#A83FD4", (530, 210, 870, 550))
    stars(im, [(200, 260, 9), (860, 720, 10)])
    return im.convert("RGB")


def holographic() -> Image.Image:
    im = base(
        [(0, "#141820"), (0.55, "#1E2634"), (1, "#0C1018")],
        [(0.7, 0.25, 0.5, "#8AD9FF", 0.14)],
    )
    # 镭射大泡：多色渐变补丁
    cx, cy, r = 430 * K, 560 * K, 226 * K
    yy, xx = np.mgrid[0 : int(r * 2), 0 : int(r * 2)]
    t = (xx + yy) / (4 * r)
    palette = np.array([
        np.interp(t, [0, 0.33, 0.66, 1], [c]) for c in [254, 190, 150]
    ]) if False else None
    arr = np.zeros((int(r * 2), int(r * 2), 3), dtype=np.float32)
    stops = [(255, 245, 250), (180, 226, 255), (255, 205, 225), (200, 255, 235)]
    for ch in range(3):
        arr[:, :, ch] = np.interp(t, [0, 0.33, 0.66, 1], [s[ch] for s in stops])
    patch = Image.fromarray(np.clip(arr, 0, 255).astype("uint8"), "RGB")
    mask = Image.new("L", patch.size, 0)
    ImageDraw.Draw(mask).ellipse((0, 0, patch.width - 1, patch.height - 1), fill=255)
    im.paste(patch, (int(cx - r), int(cy - r)), mask)
    ball(im, 700 * K, 380 * K, 142 * K, "#F2F4F8", "#AEBBD0", (0, 0, 0, 0.4))
    d = ImageDraw.Draw(im, "RGBA")
    d.arc((cx - r, cy - r, cx + r, cy + r), 205, 285, fill=(255, 255, 255, 150), width=int(8 * K))
    stars(im, [(200, 300, 8), (860, 700, 8)])
    return im.convert("RGB")


def lantern() -> Image.Image:
    im = base(
        [(0, "#0D1428"), (0.55, "#101B36"), (1, "#070B18")],
        [(0.45, 0.55, 0.55, "#FFB85C", 0.22)],
    )
    glow = Image.new("RGBA", im.size, (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    gd.ellipse((230 * K, 360 * K, 650 * K, 780 * K), fill=(255, 196, 110, 90))
    gd.ellipse((555 * K, 230 * K, 850 * K, 525 * K), fill=(255, 150, 110, 80))
    glow = glow.filter(ImageFilter.GaussianBlur(70 * K))
    im.paste(glow, (0, 0), glow)
    ball(im, 430 * K, 560 * K, 224 * K, "#FFF4D6", "#E8B877", (0, 0, 0, 0.45))
    ball(im, 700 * K, 380 * K, 140 * K, "#FFD2B0", "#E4805A", (0, 0, 0, 0.42))
    stars(im, [(180, 220, 9), (860, 720, 9)])
    return im.convert("RGB")


def doodle() -> Image.Image:
    im = base(
        [(0, "#FBF7F0"), (0.55, "#F4EFE6"), (1, "#EAE3D7")],
        [(0.3, 0.2, 0.5, "#FFFFFF", 0.35)],
    )
    for cx, cy, r, fill in [
        (430, 560, 226, (255, 232, 238)),
        (700, 380, 144, (206, 238, 224)),
    ]:
        layer = Image.new("RGBA", im.size, (0, 0, 0, 0))
        ld = ImageDraw.Draw(layer)
        pts = blob_points(cx, cy, r, 0.018, 1.1)
        ld.polygon([(p[0] * K, p[1] * K) for p in pts], fill=fill + (255,), outline=(60, 52, 48, 225), width=int(5 * K))
        for offset in [-5, 5]:
            pts2 = blob_points(cx + offset * 0.3, cy, r + offset, 0.018, 1.1 + offset)
            ld.line([(p[0] * K, p[1] * K) for p in pts2] + [(pts2[0][0] * K, pts2[0][1] * K)], fill=(60, 52, 48, 70), width=int(3 * K), joint="curve")
        im.paste(layer, (0, 0), layer)
    d = ImageDraw.Draw(im, "RGBA")
    sparkle(d, 190, 260, 11, (230, 150, 90, 190))
    sparkle(d, 860, 720, 10, (110, 160, 150, 190))
    return im.convert("RGB")


ITEMS = [
    ("M-aurora-candy", "极光糖 · 双泡", "极光背景 + 双色泡泡，梦幻亮眼", aurora_candy),
    ("N-retro-badge", "复古徽章 · 双泡", "放射阳光 + 金边，复古精致", retro_badge),
    ("O-fluid-neon", "液态霓虹 · 双泡", "不规则液态 + 青紫霓虹，先锋", fluid_neon),
    ("P-holographic", "镭射 · 双泡", "全息渐变大泡 + 银小泡，未来感", holographic),
    ("Q-lantern", "夜灯 · 双泡", "暖光晕 + 纸灯质感，温柔有趣", lantern),
    ("R-doodle", "手绘 · 双泡", "轻微抖动线稿 + 粉绿填色，文艺", doodle),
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
        previews.append((name, desc, flat.resize((420, 420), Image.LANCZOS)))
        print(f"✓ {key}: {name} -> {dest}")

    cols, cell_w, cell_h = 3, 480, 560
    rows = 2
    sheet = Image.new("RGB", (cell_w * cols, cell_h * rows), (245, 245, 247))
    font_path = Path("/System/Library/Fonts/STHeiti Medium.ttc")
    font = ImageFont.truetype(str(font_path), 26) if font_path.exists() else ImageFont.load_default()
    small = ImageFont.truetype(str(font_path), 17) if font_path.exists() else ImageFont.load_default()
    d = ImageDraw.Draw(sheet)
    for i, (name, desc, img) in enumerate(previews):
        col, row = i % cols, i // cols
        x, y = col * cell_w, row * cell_h
        sheet.paste(img, (x + (cell_w - 420) // 2, y + 16))
        d.text((x + 20, y + 452), f"{'MNOPQR'[i]}  {name}", font=font, fill=(28, 28, 32))
        d.text((x + 20, y + 492), desc, font=small, fill=(96, 96, 104))
    sheet.save(OUT / "preview-contact-sheet.png", optimize=True)
    print(f"✓ 预览: {OUT / 'preview-contact-sheet.png'}")


if __name__ == "__main__":
    main()
