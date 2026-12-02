#!/usr/bin/env python3
"""更多样式，但每款都能被认出是「泡泡」：统一保留名称或 P 泡符号。"""
from __future__ import annotations

import importlib.util
from pathlib import Path

import numpy as np
from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "icon-candidates-identifiable"
S = 2048
K = S / 1024
FONT = "/System/Library/Fonts/STHeiti Medium.ttc"

spec_r = importlib.util.spec_from_file_location("icons_research", ROOT / "scripts" / "generate-research-icons.py")
r = importlib.util.module_from_spec(spec_r)
assert spec_r.loader is not None
spec_r.loader.exec_module(r)
rounded_rect_mask, bubble_mask, gradient_patch, paste_shadow = (
    r.rounded_rect_mask, r.bubble_mask, r.gradient_patch, r.paste_shadow,
)
load_build_icons = r.load_build_icons

spec_w = importlib.util.spec_from_file_location("icons_wordmark", ROOT / "scripts" / "generate-wordmark-icons.py")
w = importlib.util.module_from_spec(spec_w)
assert spec_w.loader is not None
spec_w.loader.exec_module(w)
gradient_text = w.gradient_text


def canvas(top: tuple[int, int, int], bottom: tuple[int, int, int], diagonal: bool = True) -> Image.Image:
    im = Image.new("RGBA", (S, S), top + (255,))
    mask = rounded_rect_mask(S, (0, 0, 1024, 1024), 250)
    im.paste(gradient_patch((S, S), top, bottom, diagonal=diagonal), (0, 0), mask)
    return im


def gradient_with_word() -> Image.Image:
    im = canvas((46, 118, 236), (92, 62, 210))
    mask = bubble_mask(S, (190, 255, 840, 690), 190)
    paste_shadow(im, mask, 0.42)
    im.paste(gradient_patch((S, S), (255, 255, 255), (232, 240, 252)), (0, 0), mask)
    gradient_text(im, "泡泡", (512, 455), 190, (46, 118, 236), (92, 62, 210), diagonal=True)
    return im.convert("RGB")


def split_with_word() -> Image.Image:
    im = canvas((12, 20, 44), (24, 12, 46))
    mask = bubble_mask(S, (190, 255, 840, 690), 185)
    paste_shadow(im, mask, 0.5)
    left = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    ImageDraw.Draw(left).rectangle((0, 0, S, S), fill=(90, 225, 255, 255))
    right = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    ImageDraw.Draw(right).polygon([(0, S), (S, 0), (S, S)], fill=(255, 105, 175, 255))
    split = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    split.paste(left, (0, 0), mask)
    split.paste(right, (0, 0), ImageChops.multiply(mask, right.getchannel("A")))
    im.paste(split, (0, 0), mask)
    gradient_text(im, "泡泡", (512, 455), 185, (255, 255, 255), (255, 255, 255), glow=0.2)
    return im.convert("RGB")


def p_badge() -> Image.Image:
    im = canvas((255, 250, 242), (245, 226, 238), diagonal=False)
    # 大 P
    font = ImageFont.truetype(FONT, int(700 * K))
    probe = ImageDraw.Draw(im)
    bbox = probe.textbbox((0, 0), "P", font=font)
    w0, h0 = bbox[2] - bbox[0], bbox[3] - bbox[1]
    x = 470 * K - w0 / 2 - bbox[0]
    y = 470 * K - h0 / 2 - bbox[1]
    mask = Image.new("L", im.size, 0)
    ImageDraw.Draw(mask).text((x, y), "P", font=font, fill=255)
    im.paste(Image.new("RGBA", im.size, (34, 38, 52, 255)), (0, 0), mask)
    # P 的负形做成蓝泡
    cx, cy, r = 555 * K, 350 * K, 108 * K
    hole = Image.new("L", im.size, 0)
    ImageDraw.Draw(hole).ellipse((cx - r, cy - r, cx + r, cy + r), fill=255)
    im.paste(Image.new("RGBA", im.size, (245, 226, 238, 255)), (0, 0), hole)
    yy, xx = np.mgrid[0 : int(r * 2), 0 : int(r * 2)]
    t = (np.sqrt((xx - r) ** 2 + (yy - r) ** 2) / r)[..., None]
    a, b = np.array((200, 236, 255), np.float32), np.array((70, 140, 220), np.float32)
    patch = Image.fromarray(np.clip(a * (1 - t) + b * t, 0, 255).astype("uint8"), "RGB")
    pm = Image.new("L", patch.size, 0)
    ImageDraw.Draw(pm).ellipse((0, 0, patch.width - 1, patch.height - 1), fill=255)
    im.paste(patch, (int(cx - r), int(cy - r)), pm)
    gradient_text(im, "泡泡", (520, 830), 140, (46, 118, 236), (200, 62, 150), glow=0.15)
    return im.convert("RGB")


def seal_word() -> Image.Image:
    im = canvas((14, 28, 30), (8, 18, 22))
    ring = Image.new("RGBA", im.size, (0, 0, 0, 0))
    ImageDraw.Draw(ring).ellipse((160 * K, 160 * K, 864 * K, 864 * K), outline=(216, 180, 122, 190), width=int(7 * K))
    im.paste(ring, (0, 0), ring)
    gradient_text(im, "泡", (512, 385), 360, (255, 246, 224), (225, 190, 128), glow=0.3)
    gradient_text(im, "泡", (512, 665), 360, (255, 246, 224), (225, 190, 128), glow=0.3)
    return im.convert("RGB")


def neon_sign() -> Image.Image:
    im = canvas((12, 8, 30), (28, 12, 48))
    neon = Image.new("RGBA", im.size, (0, 0, 0, 0))
    ImageDraw.Draw(neon).rounded_rectangle(
        (170 * K, 250 * K, 854 * K, 730 * K), radius=int(190 * K),
        outline=(255, 80, 170, 200), width=int(10 * K),
    )
    halo = neon.filter(ImageFilter.GaussianBlur(20 * K))
    halo.putalpha(halo.getchannel("A").point(lambda v: int(v * 0.8)))
    im.paste(halo, (0, 0), halo)
    im.paste(neon, (0, 0), neon)
    gradient_text(im, "泡泡", (512, 490), 300, (255, 210, 235), (140, 230, 255), glow=0.4)
    return im.convert("RGB")


def paper_outline() -> Image.Image:
    im = canvas((250, 247, 240), (236, 230, 218), diagonal=False)
    mask = bubble_mask(S, (190, 255, 840, 690), 190)
    inner = bubble_mask(S, (214, 279, 816, 666), 168)
    outline = ImageChops.subtract(mask, inner)
    edge = Image.new("RGBA", im.size, (38, 42, 52, 255))
    edge.putalpha(outline)
    im.paste(edge, (0, 0), edge)
    gradient_text(im, "泡泡", (512, 455), 190, (38, 42, 52), (38, 42, 52))
    d = ImageDraw.Draw(im, "RGBA")
    d.ellipse((690 * K, 520 * K, 748 * K, 578 * K), fill=(214, 70, 105, 230))
    return im.convert("RGB")


def glass_word() -> Image.Image:
    im = canvas((80, 190, 220), (110, 90, 200))
    mask = bubble_mask(S, (190, 255, 840, 690), 190)
    paste_shadow(im, mask, 0.35)
    glass = gradient_patch((S, S), (255, 255, 255), (225, 240, 255), diagonal=True)
    glass.putalpha(220)
    im.paste(glass, (0, 0), mask)
    gradient_text(im, "泡泡", (512, 455), 190, (60, 120, 200), (150, 70, 180), glow=0.2)
    return im.convert("RGB")


def bold_char() -> Image.Image:
    im = canvas((255, 236, 242), (255, 214, 226), diagonal=False)
    gradient_text(im, "泡", (490, 520), 620, (194, 42, 92), (120, 30, 70), glow=0.25)
    # 三点水仍然用气泡点，强化“泡泡”语义
    d = ImageDraw.Draw(im, "RGBA")
    for cx, cy, r in [(250, 360, 26), (232, 510, 24), (250, 660, 26)]:
        d.ellipse(((cx - r) * K, (cy - r) * K, (cx + r) * K, (cy + r) * K), fill=(255, 255, 255, 230))
    return im.convert("RGB")


ITEMS = [
    ("AI-gradient-word", "渐变信使·字", "行业渐变气泡里直接写「泡泡」", gradient_with_word),
    ("AJ-split-word", "双色对话·字", "青粉气泡里写「泡泡」，一眼认出", split_with_word),
    ("AK-p-badge", "P 泡徽章", "大 P 负形是泡，下方标注「泡泡」", p_badge),
    ("AL-seal", "泡泡印章", "金环双「泡」，极简高级", seal_word),
    ("AM-neon", "霓虹招牌", "霓虹描边 +「泡泡」，辨识度强", neon_sign),
    ("AN-paper", "纸感线描", "浅底黑线气泡 +「泡泡」", paper_outline),
    ("AO-glass", "玻璃气泡", "玻璃质感气泡 +「泡泡」", glass_word),
    ("AP-bold-char", "大字泡", "一个大「泡」字 + 三点水气泡", bold_char),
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

    cols, cell_w, cell_h = 4, 480, 560
    sheet = Image.new("RGB", (cell_w * cols, cell_h * 2), (245, 245, 247))
    font = ImageFont.truetype(FONT, 26)
    small = ImageFont.truetype(FONT, 17)
    d = ImageDraw.Draw(sheet)
    for i, (name, desc, img) in enumerate(previews):
        col, row = i % cols, i // cols
        x, y = col * cell_w, row * cell_h
        sheet.paste(img, (x + (cell_w - 420) // 2, y + 16))
        d.text((x + 20, y + 452), f"{'IJKLMNOP'[i]}  {name}", font=font, fill=(28, 28, 32))
        d.text((x + 20, y + 492), desc, font=small, fill=(96, 96, 104))
    sheet.save(OUT / "preview-contact-sheet.png", optimize=True)
    print(f"✓ 预览: {OUT / 'preview-contact-sheet.png'}")


if __name__ == "__main__":
    main()
