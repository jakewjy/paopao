#!/usr/bin/env python3
"""第二组更有创造性的图标候选：轨道 / 月相 / 切面 / 熔金。"""
from __future__ import annotations

import importlib.util
import math
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "icon-candidates-v2"
S = 2048
K = S / 1024

# 复用第一版的渐变 / 光晕 / 构建工具
spec = importlib.util.spec_from_file_location("icon_v1", ROOT / "scripts" / "generate-icon-candidates.py")
v1 = importlib.util.module_from_spec(spec)
assert spec.loader is not None
spec.loader.exec_module(v1)
rgb, gradient, add_glow, circle_gradient = v1.rgb, v1.gradient, v1.add_glow, v1.circle_gradient
load_build_icons = v1.load_build_icons


def base(bg: list[tuple[float, str]], glows: list[tuple]) -> Image.Image:
    arr = gradient(S, bg)
    for cx, cy, radius, color, strength in glows:
        add_glow(arr, cx, cy, radius, color, strength)
    return Image.fromarray(np.clip(arr, 0, 255).astype("uint8"), "RGB").convert("RGBA")


def ball(image: Image.Image, cx: float, cy: float, r: float, c1: str, c2: str, shadow=(0, 0, 0, 0.4)) -> None:
    """带柔光和阴影的球形泡。"""
    sh = Image.new("RGBA", image.size, (0, 0, 0, 0))
    ImageDraw.Draw(sh).ellipse((cx - r, cy - r + 18 * K, cx + r, cy + r + 18 * K), fill=(0, 0, 0, 255))
    sh = sh.filter(ImageFilter.GaussianBlur(24 * K))
    sh.putalpha(sh.getchannel("A").point(lambda v: int(v * shadow[3])))
    image.paste(sh, (0, 0), sh)

    patch = Image.fromarray(circle_gradient(int(r * 2), c1, c2).astype("uint8"), "RGB")
    mask = Image.new("L", patch.size, 0)
    ImageDraw.Draw(mask).ellipse((0, 0, patch.width - 1, patch.height - 1), fill=255)
    image.paste(patch, (int(cx - r), int(cy - r)), mask)

    hl = Image.new("RGBA", image.size, (0, 0, 0, 0))
    hd = ImageDraw.Draw(hl)
    hr = r * 0.2
    hx, hy = cx - r * 0.35, cy - r * 0.36
    hd.ellipse((hx - hr, hy - hr, hx + hr, hy + hr), fill=(255, 255, 255, 90))
    hl = hl.filter(ImageFilter.GaussianBlur(10 * K))
    image.paste(hl, (0, 0), hl)


def tail(image: Image.Image, cx: float, cy: float, r: float, color: str) -> None:
    layer = Image.new("RGBA", image.size, (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    a = (cx - r * 0.70, cy + r * 0.45)
    b = (cx - r * 0.92, cy + r * 1.06)
    c = (cx - r * 0.28, cy + r * 0.88)
    pts = []
    for i in range(25):
        t = i / 24
        pts.append((
            (1 - t) ** 2 * a[0] + 2 * (1 - t) * t * b[0] + t**2 * c[0],
            (1 - t) ** 2 * a[1] + 2 * (1 - t) * t * b[1] + t**2 * c[1],
        ))
    d.polygon(pts, fill=rgb(color) + (255,))
    layer = layer.filter(ImageFilter.GaussianBlur(1.2 * K))
    image.paste(layer, (0, 0), layer)


def orbit() -> Image.Image:
    im = base(
        [(0, "#11121A"), (0.55, "#0A0B12"), (1, "#05060A")],
        [(0.72, 0.24, 0.5, "#C8A96A", 0.16)],
    )
    # 轨道环：细金线，倾斜
    ring = Image.new("RGBA", im.size, (0, 0, 0, 0))
    rd = ImageDraw.Draw(ring)
    rr = 330 * K
    rd.ellipse((512 * K - rr, 512 * K - rr * 0.78, 512 * K + rr, 512 * K + rr * 0.78),
               outline=(214, 181, 110, 155), width=int(3 * K))
    ring = ring.rotate(-24, resample=Image.Resampling.BICUBIC, center=(512 * K, 512 * K))
    im.paste(ring, (0, 0), ring)
    ball(im, 430 * K, 560 * K, 224 * K, "#FFFFFF", "#D8DCE8", (0, 0, 0, 0.5))
    ball(im, 700 * K, 372 * K, 142 * K, "#FFD2A8", "#C9774B", (0, 0, 0, 0.45))
    # 星点
    d = ImageDraw.Draw(im, "RGBA")
    for x, y, s in [(190, 250, 3), (820, 620, 2), (300, 820, 2), (860, 180, 3)]:
        d.ellipse((x * K - s * K, y * K - s * K, x * K + s * K, y * K + s * K), fill=(255, 240, 210, 160))
    return im.convert("RGB")


def eclipse() -> Image.Image:
    im = base(
        [(0, "#101A34"), (0.55, "#0A1226"), (1, "#050A18")],
        [(0.7, 0.3, 0.5, "#F0C987", 0.18)],
    )
    cx, cy, r = 470 * K, 545 * K, 232 * K
    ball(im, cx, cy, r, "#FFFDF6", "#D9D4C8", (0, 0, 0, 0.48))
    # 用背景色圆切出月牙
    cut = Image.new("RGBA", im.size, (0, 0, 0, 0))
    ImageDraw.Draw(cut).ellipse((cx + 40 * K, cy - 130 * K, cx + 40 * K + r * 2, cy - 130 * K + r * 2),
                                fill=(10, 18, 38, 255))
    im.paste(cut, (0, 0), cut)
    tail(im, cx, cy, r, "#D9D4C8")
    ball(im, 700 * K, 350 * K, 122 * K, "#FFE3A8", "#C99A4E", (0, 0, 0, 0.42))
    d = ImageDraw.Draw(im, "RGBA")
    d.arc((cx - r, cy - r, cx + r, cy + r), 100, 250, fill=(240, 207, 135, 110), width=int(3 * K))
    return im.convert("RGB")


def facet() -> Image.Image:
    im = base(
        [(0, "#092024"), (0.55, "#0C2E32"), (1, "#051417")],
        [(0.25, 0.2, 0.5, "#5FE0D0", 0.16)],
    )
    # 多边形大泡 + 切面线
    cx, cy, r = 435 * K, 560 * K, 230 * K
    n = 11
    pts = []
    for i in range(n):
        angle = 2 * math.pi * i / n - math.pi / 2
        wobble = 1 + 0.035 * math.sin(i * 2.7)
        pts.append((cx + math.cos(angle) * r * wobble, cy + math.sin(angle) * r * wobble))
    sh = Image.new("RGBA", im.size, (0, 0, 0, 0))
    ImageDraw.Draw(sh).polygon(pts, fill=(0, 0, 0, 255))
    sh = sh.filter(ImageFilter.GaussianBlur(22 * K)).point(lambda v: int(v * 0.42))
    im.paste(sh, (0, 0), sh)
    patch = Image.fromarray(circle_gradient(int(r * 2), "#F2FFFB", "#BFD8D4").astype("uint8"), "RGB")
    mask = Image.new("L", patch.size, 0)
    ImageDraw.Draw(mask).polygon([(p[0] - cx + r, p[1] - cy + r) for p in pts], fill=255)
    im.paste(patch, (int(cx - r), int(cy - r)), mask)
    d = ImageDraw.Draw(im, "RGBA")
    for i in range(1, n - 1):
        d.line([pts[0], pts[i]], fill=(255, 255, 255, 34), width=int(2 * K))
    # 小泡：琥珀切面
    sx, sy, sr = 690 * K, 390 * K, 150 * K
    sp = Image.fromarray(circle_gradient(int(sr * 2), "#FFE1A8", "#C98A3E").astype("uint8"), "RGB")
    sm = Image.new("L", sp.size, 0)
    ImageDraw.Draw(sm).ellipse((0, 0, sp.width - 1, sp.height - 1), fill=255)
    im.paste(sp, (int(sx - sr), int(sy - sr)), sm)
    d = ImageDraw.Draw(im, "RGBA")
    d.line([(sx - sr * 0.5, sy + sr * 0.6), (sx + sr * 0.6, sy - sr * 0.4)], fill=(255, 255, 255, 50), width=int(2 * K))
    tail(im, cx, cy, r, "#BFD8D4")
    return im.convert("RGB")


def molten() -> Image.Image:
    im = base(
        [(0, "#1A120D"), (0.55, "#241610"), (1, "#100A08")],
        [(0.72, 0.26, 0.52, "#E0A35C", 0.20)],
    )
    # 有机液态大泡
    cx, cy, r = 430 * K, 560 * K, 232 * K
    pts = []
    for i in range(36):
        a = 2 * math.pi * i / 36
        wobble = 1 + 0.055 * math.sin(3 * a + 0.4) + 0.025 * math.cos(5 * a)
        pts.append((cx + math.cos(a) * r * wobble, cy + math.sin(a) * r * wobble))
    patch = Image.fromarray(circle_gradient(int(r * 2), "#FFF7E8", "#D8B48A").astype("uint8"), "RGB")
    mask = Image.new("L", patch.size, 0)
    ImageDraw.Draw(mask).polygon([(p[0] - cx + r, p[1] - cy + r) for p in pts], fill=255)
    im.paste(patch, (int(cx - r), int(cy - r)), mask)
    tail(im, cx, cy, r, "#D8B48A")
    ball(im, 700 * K, 385 * K, 148 * K, "#FFD6A0", "#B96A3C", (0, 0, 0, 0.45))
    # 金色流动高光
    glow = Image.new("RGBA", im.size, (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    gd.arc((cx - r * 0.9, cy - r * 0.9, cx + r * 0.9, cy + r * 0.9), 200, 300,
           fill=(255, 236, 200, 120), width=int(10 * K))
    glow = glow.filter(ImageFilter.GaussianBlur(8 * K))
    im.paste(glow, (0, 0), glow)
    return im.convert("RGB")


ITEMS = [
    ("E-orbit", "轨道 · 双泡", "黑金细环 + 珍珠泡，腕表级克制", orbit),
    ("F-eclipse", "月相 · 双泡", "月牙留白 + 暖金小泡，极简叙事", eclipse),
    ("G-facet", "切面 · 双泡", "低多边形切面 + 琥珀，先锋几何", facet),
    ("H-molten", "熔金 · 双泡", "液态有机轮廓 + 香槟金，柔奢", molten),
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
        d.text((x + 24, 552), f"{'EFGH'[i]}  {name}", font=font, fill=(28, 28, 32))
        d.text((x + 24, 592), desc, font=small, fill=(96, 96, 104))
    sheet.save(OUT / "preview-contact-sheet.png", optimize=True)
    print(f"✓ 预览: {OUT / 'preview-contact-sheet.png'}")


if __name__ == "__main__":
    main()
