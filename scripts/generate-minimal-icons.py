#!/usr/bin/env python3
"""一组更形象、更高级、更简约的单符号图标：单泡 / P泡 / 月牙泡 / 线泡。"""
from __future__ import annotations

import importlib.util
from pathlib import Path

import numpy as np
from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "icon-candidates-minimal"
S = 2048
K = S / 1024
FONT = "/System/Library/Fonts/STHeiti Medium.ttc"

spec = importlib.util.spec_from_file_location("icon_v5b", ROOT / "scripts" / "generate-icon-candidates-v5.py")
v5 = importlib.util.module_from_spec(spec)
assert spec.loader is not None
spec.loader.exec_module(v5)
base, ball, tail, sparkle, stars, neon_stroke, glow_dot = (
    v5.base, v5.ball, v5.v4.v3.tail, v5.sparkle, v5.stars, v5.neon_stroke, v5.glow_dot,
)
load_build_icons = v5.load_build_icons


def single_pearl() -> Image.Image:
    """一颗珍珠泡：唯一的主体，深蓝底，极简。"""
    im = base(
        [(0, "#0B1730"), (0.55, "#0A1B38"), (1, "#050D1E")],
        [(0.7, 0.25, 0.45, "#3E88F8", 0.16)],
    )
    cx, cy, r = 500 * K, 555 * K, 285 * K
    # 阴影
    sh = Image.new("RGBA", im.size, (0, 0, 0, 0))
    ImageDraw.Draw(sh).ellipse((cx - r, cy - r + 22 * K, cx + r, cy + r + 22 * K), fill=(0, 0, 0, 255))
    sh = sh.filter(ImageFilter.GaussianBlur(30 * K))
    sh.putalpha(sh.getchannel("A").point(lambda v: int(v * 0.5)))
    im.paste(sh, (0, 0), sh)
    # 球形渐变
    yy, xx = np.mgrid[0 : int(r * 2), 0 : int(r * 2)]
    t = (np.sqrt((xx - r) ** 2 + (yy - r) ** 2) / r * 0.8 + xx / (2 * r) * 0.2)[..., None]
    a, b = np.array((255, 255, 255), np.float32), np.array((208, 223, 242), np.float32)
    patch = Image.fromarray(np.clip(a * (1 - t) + b * t, 0, 255).astype("uint8"), "RGB")
    mask = Image.new("L", patch.size, 0)
    ImageDraw.Draw(mask).ellipse((0, 0, patch.width - 1, patch.height - 1), fill=255)
    im.paste(patch, (int(cx - r), int(cy - r)), mask)
    # 一道柔和高光，不用圆点
    hl = Image.new("RGBA", im.size, (0, 0, 0, 0))
    ImageDraw.Draw(hl).arc(
        (cx - r * 0.82, cy - r * 0.82, cx + r * 0.5, cy + r * 0.2),
        120, 235, fill=(255, 255, 255, 190), width=int(16 * K),
    )
    hl = hl.filter(ImageFilter.GaussianBlur(14 * K))
    im.paste(hl, (0, 0), hl)
    stars(im, [(820, 250, 8)])
    return im.convert("RGB")


def p_bubble() -> Image.Image:
    """字母 P 的负形做成一颗泡：名字首字母 + 泡泡，极简品牌符号。"""
    im = base(
        [(0, "#101018"), (0.55, "#161622"), (1, "#0A0A10")],
        [(0.65, 0.3, 0.45, "#FF8FA2", 0.12)],
    )
    font = ImageFont.truetype(FONT, int(760 * K))
    probe = ImageDraw.Draw(im)
    bbox = probe.textbbox((0, 0), "P", font=font)
    w, h = bbox[2] - bbox[0], bbox[3] - bbox[1]
    x = 490 * K - w / 2 - bbox[0]
    y = 530 * K - h / 2 - bbox[1]
    mask = Image.new("L", im.size, 0)
    ImageDraw.Draw(mask).text((x, y), "P", font=font, fill=255)

    # P 字用奶油白，内部负形是一颗蓝泡
    cream = Image.new("RGBA", im.size, (255, 252, 244, 255))
    im.paste(cream, (0, 0), mask)

    # 用圆形渐变盖在 P 的负形区域（先抹掉该处白色，再放泡）
    cx, cy, r = 585 * K, 390 * K, 120 * K
    hole = Image.new("L", im.size, 0)
    ImageDraw.Draw(hole).ellipse((cx - r, cy - r, cx + r, cy + r), fill=255)
    dark = Image.new("RGBA", im.size, (16, 16, 24, 255))
    im.paste(dark, (0, 0), hole)
    ball(im, cx, cy, r - 6 * K, "#CDE9FF", "#6BA8E8", (0, 0, 0, 0.35))
    return im.convert("RGB")


def crescent_pearl() -> Image.Image:
    """单泡被切出月牙，极简高级。"""
    im = base(
        [(0, "#0B1A18"), (0.55, "#0F2622"), (1, "#061210")],
        [(0.7, 0.28, 0.45, "#57D6A0", 0.12)],
    )
    cx, cy, r = 500 * K, 555 * K, 280 * K
    # 阴影（完整圆）
    sh = Image.new("RGBA", im.size, (0, 0, 0, 0))
    ImageDraw.Draw(sh).ellipse((cx - r, cy - r + 20 * K, cx + r, cy + r + 20 * K), fill=(0, 0, 0, 255))
    sh = sh.filter(ImageFilter.GaussianBlur(26 * K))
    sh.putalpha(sh.getchannel("A").point(lambda v: int(v * 0.42)))
    im.paste(sh, (0, 0), sh)
    # 月牙 = 大圆减小圆，不留下深色第二个圆
    yy, xx = np.mgrid[0 : int(r * 2), 0 : int(r * 2)]
    t = (np.sqrt((xx - r) ** 2 + (yy - r) ** 2) / r)[..., None]
    a, b = np.array((250, 253, 248), np.float32), np.array((198, 218, 206), np.float32)
    patch = Image.fromarray(np.clip(a * (1 - t) + b * t, 0, 255).astype("uint8"), "RGB")
    big = Image.new("L", im.size, 0)
    ImageDraw.Draw(big).ellipse((cx - r, cy - r, cx + r, cy + r), fill=255)
    small = Image.new("L", im.size, 0)
    ImageDraw.Draw(small).ellipse(
        (cx + 55 * K, cy - 95 * K, cx + 55 * K + r * 1.8, cy - 95 * K + r * 1.8), fill=255
    )
    mask = ImageChops.subtract(big, small)
    im.paste(patch, (int(cx - r), int(cy - r)), mask.crop((int(cx - r), int(cy - r), int(cx + r), int(cy + r))))
    d = ImageDraw.Draw(im, "RGBA")
    d.arc((cx - r, cy - r, cx + r, cy + r), 110, 250, fill=(200, 235, 215, 130), width=int(5 * K))
    stars(im, [(830, 260, 8)])
    return im.convert("RGB")


def monoline() -> Image.Image:
    """一根线勾出的泡 + 一个点：最克制的标志。"""
    im = base(
        [(0, "#F7F4EE"), (0.55, "#F0ECE3"), (1, "#E6E0D4")],
        [(0.3, 0.2, 0.5, "#FFFFFF", 0.4)],
    )
    cx, cy, r = 500 * K, 550 * K, 260 * K
    neon_stroke(im, (500 - 260, 550 - 260, 500 + 260, 550 + 260), (42, 48, 58), 12, 0.15)
    # 内部一个小实心点，像一句话的核心
    glow_dot(im, 500, 550, 70, (194, 74, 98))
    # 细尾巴：一条短线
    d = ImageDraw.Draw(im, "RGBA")
    d.line((350 * K, 740 * K, 300 * K, 830 * K), fill=(42, 48, 58, 200), width=int(10 * K))
    return im.convert("RGB")


ITEMS = [
    ("AA-single-pearl", "单泡 · 珍珠", "一颗珍珠泡，最形象也最简洁", single_pearl),
    ("AB-p-bubble", "P 泡", "首字母 P 的负形就是泡，品牌符号", p_bubble),
    ("AC-crescent", "月牙泡", "单泡切出月牙，安静高级", crescent_pearl),
    ("AD-monoline", "线泡", "一根线一个点，极致克制", monoline),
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
    font = ImageFont.truetype(FONT, 28)
    small = ImageFont.truetype(FONT, 18)
    d = ImageDraw.Draw(sheet)
    for i, (name, desc, img) in enumerate(previews):
        x = i * cell_w
        sheet.paste(img, (x + (cell_w - 512) // 2, 24))
        d.text((x + 24, 552), f"{'ABCD'[i]}  {name}", font=font, fill=(28, 28, 32))
        d.text((x + 24, 592), desc, font=small, fill=(96, 96, 104))
    sheet.save(OUT / "preview-contact-sheet.png", optimize=True)
    print(f"✓ 预览: {OUT / 'preview-contact-sheet.png'}")


if __name__ == "__main__":
    main()
