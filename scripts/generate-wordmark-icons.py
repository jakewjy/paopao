#!/usr/bin/env python3
"""以软件名「泡泡」为主题的字形图标：泡字 / 叠字 / P² / 印章。"""
from __future__ import annotations

import importlib.util
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "icon-candidates-wordmark"
S = 2048
K = S / 1024
FONT = "/System/Library/Fonts/STHeiti Medium.ttc"

spec5 = importlib.util.spec_from_file_location("icon_v5", ROOT / "scripts" / "generate-icon-candidates-v5.py")
v5 = importlib.util.module_from_spec(spec5)
assert spec5.loader is not None
spec5.loader.exec_module(v5)
base, sparkle, stars, neon_stroke = v5.base, v5.sparkle, v5.stars, v5.neon_stroke
load_build_icons = v5.load_build_icons


def gradient_text(
    im: Image.Image,
    text: str,
    center: tuple[float, float],
    size: float,
    c1: tuple[int, int, int],
    c2: tuple[int, int, int],
    diagonal: bool = False,
    glow: float = 0.0,
) -> None:
    font = ImageFont.truetype(FONT, int(size * K))
    probe = ImageDraw.Draw(im)
    bbox = probe.textbbox((0, 0), text, font=font)
    w, h = bbox[2] - bbox[0], bbox[3] - bbox[1]
    x = center[0] * K - w / 2 - bbox[0]
    y = center[1] * K - h / 2 - bbox[1]

    mask_full = Image.new("L", im.size, 0)
    ImageDraw.Draw(mask_full).text((x, y), text, font=font, fill=255)
    box = (int(x + bbox[0]), int(y + bbox[1]), int(x + bbox[2]), int(y + bbox[3]))
    mask = mask_full.crop(box)

    yy, xx = np.mgrid[0 : box[3] - box[1], 0 : box[2] - box[0]]
    t = ((xx / max(1, box[2] - box[0])) + (yy / max(1, box[3] - box[1]))) / 2 if diagonal else yy / max(1, box[3] - box[1])
    arr = np.zeros((mask.height, mask.width, 3), dtype=np.float32)
    for ch in range(3):
        arr[:, :, ch] = c1[ch] * (1 - t) + c2[ch] * t
    patch = Image.fromarray(np.clip(arr, 0, 255).astype("uint8"), "RGB")

    layer = Image.new("RGBA", im.size, (0, 0, 0, 0))
    layer.paste(patch, (box[0], box[1]), mask)
    if glow:
        halo = layer.filter(ImageFilter.GaussianBlur(24 * K))
        halo.putalpha(halo.getchannel("A").point(lambda v: int(v * glow)))
        im.paste(halo, (0, 0), halo)
    im.paste(layer, (0, 0), layer)


def char_bubble() -> Image.Image:
    """巨大的「泡」字，三点水用小气泡点亮。"""
    im = base(
        [(0, "#0A1A38"), (0.55, "#0B2445"), (1, "#05122A")],
        [(0.78, 0.22, 0.5, "#3E88F8", 0.2)],
    )
    gradient_text(im, "泡", (520, 520), 760, (255, 255, 255), (120, 210, 255), glow=0.35)
    # 三点水：三颗小气泡，让「泡」字名副其实
    for cx, cy, r in [(268, 380, 30), (248, 510, 27), (268, 640, 30)]:
        glow_dot = Image.new("RGBA", im.size, (0, 0, 0, 0))
        ImageDraw.Draw(glow_dot).ellipse(((cx - r) * K, (cy - r) * K, (cx + r) * K, (cy + r) * K), fill=(180, 240, 255, 255))
        halo = glow_dot.filter(ImageFilter.GaussianBlur(20 * K))
        halo.putalpha(halo.getchannel("A").point(lambda v: int(v * 0.6)))
        im.paste(halo, (0, 0), halo)
        im.paste(glow_dot, (0, 0), glow_dot)
    stars(im, [(860, 760, 10)])
    return im.convert("RGB")


def stacked_word() -> Image.Image:
    """「泡泡」两个字错位叠影，像霓虹招牌。"""
    im = base(
        [(0, "#170D2E"), (0.55, "#241247"), (1, "#0C0820")],
        [(0.28, 0.25, 0.5, "#FF4FA3", 0.18), (0.78, 0.72, 0.45, "#26D8FF", 0.16)],
    )
    gradient_text(im, "泡泡", (545, 545), 470, (255, 60, 160), (255, 60, 160), diagonal=True, glow=0.45)
    # 把粉色字整体当作阴影：用偏移再叠一层青色
    gradient_text(im, "泡泡", (480, 480), 470, (140, 245, 255), (140, 245, 255), diagonal=True, glow=0.3)
    gradient_text(im, "泡泡", (512, 512), 440, (255, 255, 255), (220, 235, 255), diagonal=True, glow=0.2)
    stars(im, [(180, 240, 9), (860, 740, 9)])
    return im.convert("RGB")


def p_squared() -> Image.Image:
    """P² + 小字「泡泡」，标准品牌符号。"""
    im = base(
        [(0, "#0B1220"), (0.55, "#111C30"), (1, "#060A14")],
        [(0.72, 0.25, 0.45, "#FF8FA2", 0.14)],
    )
    font = ImageFont.truetype(FONT, int(720 * K))
    probe = ImageDraw.Draw(im)
    bbox = probe.textbbox((0, 0), "P", font=font)
    w, h = bbox[2] - bbox[0], bbox[3] - bbox[1]
    x = 390 * K - w / 2 - bbox[0]
    y = 520 * K - h / 2 - bbox[1]
    mask = Image.new("L", im.size, 0)
    ImageDraw.Draw(mask).text((x, y), "P", font=font, fill=255)
    patch = Image.new("RGBA", im.size, (255, 255, 255, 255))
    halo = patch.copy()
    halo.putalpha(mask.filter(ImageFilter.GaussianBlur(26 * K)).point(lambda v: int(v * 0.35)))
    im.paste(halo, (0, 0), halo)
    layer = Image.new("RGBA", im.size, (255, 255, 255, 255))
    im.paste(layer, (0, 0), mask)
    # 上标 2：用霓虹粉
    gradient_text(im, "²", (720, 300), 300, (255, 180, 200), (235, 80, 125), glow=0.4)
    gradient_text(im, "泡泡", (560, 830), 150, (255, 220, 230), (255, 160, 185), glow=0.25)
    return im.convert("RGB")


def seal() -> Image.Image:
    """圆环印章里竖排「泡泡」，金色细线。"""
    im = base(
        [(0, "#101A1A"), (0.55, "#132828"), (1, "#080F10")],
        [(0.75, 0.25, 0.45, "#D8B47A", 0.16)],
    )
    neon_stroke(im, (130, 130, 894, 894), (216, 180, 122), 7, 0.4)
    gradient_text(im, "泡", (512, 390), 400, (255, 246, 224), (225, 190, 128), glow=0.25)
    gradient_text(im, "泡", (512, 660), 400, (255, 246, 224), (225, 190, 128), glow=0.25)
    d = ImageDraw.Draw(im, "RGBA")
    for x, y, r in [(300, 820, 12), (360, 840, 9), (420, 850, 7)]:
        d.ellipse(((x - r) * K, (y - r) * K, (x + r) * K, (y + r) * K), fill=(216, 180, 122, 180))
    return im.convert("RGB")


ITEMS = [
    ("W-char-bubble", "泡 · 字", "一个大「泡」字，三点水化成气泡", char_bubble),
    ("X-stacked", "叠字泡泡", "「泡泡」错位叠影，霓虹招牌感", stacked_word),
    ("Y-psquared", "P² 泡泡", "P 平方 + 中文名，品牌符号化", p_squared),
    ("Z-seal", "泡泡印章", "金环竖排字，克制高级", seal),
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
        d.text((x + 24, 552), f"{'WXYZ'[i]}  {name}", font=font, fill=(28, 28, 32))
        d.text((x + 24, 592), desc, font=small, fill=(96, 96, 104))
    sheet.save(OUT / "preview-contact-sheet.png", optimize=True)
    print(f"✓ 预览: {OUT / 'preview-contact-sheet.png'}")


if __name__ == "__main__":
    main()
