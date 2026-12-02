#!/usr/bin/env python3
"""无文字、但能一眼读成“聊天/泡泡”的图标：P 泡符号 + 对话气泡。"""
from __future__ import annotations

import importlib.util
from pathlib import Path

import numpy as np
from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "icon-candidates-no-text"
S = 2048
K = S / 1024
FONT = "/System/Library/Fonts/STHeiti Medium.ttc"

spec = importlib.util.spec_from_file_location("icons_ident", ROOT / "scripts" / "generate-identifiable-icons.py")
src = importlib.util.module_from_spec(spec)
assert spec.loader is not None
spec.loader.exec_module(src)
canvas, rounded_rect_mask, bubble_mask, gradient_patch, paste_shadow = (
    src.canvas, src.rounded_rect_mask, src.bubble_mask, src.gradient_patch, src.paste_shadow,
)
load_build_icons = src.load_build_icons


def letter_p_with_bubble(im: Image.Image, center: tuple[float, float], size: float, color: tuple[int, int, int], bubble: tuple[int, int, int]) -> None:
    font = ImageFont.truetype(FONT, int(size * K))
    probe = ImageDraw.Draw(im)
    bbox = probe.textbbox((0, 0), "P", font=font)
    w, h = bbox[2] - bbox[0], bbox[3] - bbox[1]
    x = center[0] * K - w / 2 - bbox[0]
    y = center[1] * K - h / 2 - bbox[1]
    mask = Image.new("L", im.size, 0)
    ImageDraw.Draw(mask).text((x, y), "P", font=font, fill=255)
    im.paste(Image.new("RGBA", im.size, color + (255,)), (0, 0), mask)

    cx, cy = center[0] * K + w * 0.13, center[1] * K - h * 0.16
    r = size * K * 0.155
    hole = Image.new("L", im.size, 0)
    ImageDraw.Draw(hole).ellipse((cx - r, cy - r, cx + r, cy + r), fill=255)
    im.paste(Image.new("RGBA", im.size, (255, 255, 255, 0)), (0, 0), hole)
    yy, xx = np.mgrid[0 : int(r * 2), 0 : int(r * 2)]
    t = (np.sqrt((xx - r) ** 2 + (yy - r) ** 2) / r)[..., None]
    a, b = np.array(bubble, np.float32), np.array(bubble, np.float32) * 0.7
    patch = Image.fromarray(np.clip(a * (1 - t) + b * t, 0, 255).astype("uint8"), "RGB")
    pm = Image.new("L", patch.size, 0)
    ImageDraw.Draw(pm).ellipse((0, 0, patch.width - 1, patch.height - 1), fill=255)
    im.paste(patch, (int(cx - r), int(cy - r)), pm)


def navy_p() -> Image.Image:
    im = canvas((14, 26, 54), (8, 14, 32))
    letter_p_with_bubble(im, (512, 540), 720, (255, 252, 244), (110, 190, 255))
    return im.convert("RGB")


def champagne_p() -> Image.Image:
    im = canvas((255, 248, 238), (246, 222, 232), diagonal=False)
    letter_p_with_bubble(im, (512, 540), 720, (44, 40, 52), (228, 122, 158))
    return im.convert("RGB")


def neon_p() -> Image.Image:
    im = canvas((10, 12, 26), (24, 10, 38))
    letter_p_with_bubble(im, (512, 540), 720, (32, 232, 255), (255, 90, 170))
    return im.convert("RGB")


def two_dots() -> Image.Image:
    """更圆润版：背景更圆，气泡接近胶囊，尾巴用贝塞尔收尖。"""
    im = Image.new("RGBA", (S, S), (46, 118, 236, 255))
    bg_mask = rounded_rect_mask(S, (0, 0, 1024, 1024), 300)
    im.paste(gradient_patch((S, S), (46, 118, 236), (92, 62, 210), diagonal=True), (0, 0), bg_mask)

    box = (185, 270, 855, 680)
    mask = bubble_mask(S, box, 205, tail=False)
    # 平滑尾巴：从主体左下缘圆弧上取点，再收到一个圆润的尖。
    dmask = ImageDraw.Draw(mask)
    x0, y0, x1, y1 = box
    a = ((x0 + 130) * K, (y1 - 22) * K)
    b = ((x0 + 78) * K, (y1 + 118) * K)
    c = ((x0 + 272) * K, (y1 - 8) * K)
    points = []
    for i in range(31):
        t = i / 30
        points.append((
            (1 - t) ** 2 * a[0] + 2 * (1 - t) * t * b[0] + t**2 * c[0],
            (1 - t) ** 2 * a[1] + 2 * (1 - t) * t * b[1] + t**2 * c[1],
        ))
    dmask.polygon(points, fill=255)

    paste_shadow(im, mask, 0.4)
    im.paste(gradient_patch((S, S), (255, 255, 255), (235, 242, 252)), (0, 0), mask)

    d = ImageDraw.Draw(im, "RGBA")
    for cx, cy, r, color in [
        (385, 468, 44, (90, 225, 255, 255)),
        (595, 468, 44, (255, 105, 175, 255)),
    ]:
        dot = Image.new("RGBA", im.size, (0, 0, 0, 0))
        ImageDraw.Draw(dot).ellipse(((cx - r) * K, (cy - r) * K, (cx + r) * K, (cy + r) * K), fill=color)
        halo = dot.filter(ImageFilter.GaussianBlur(16 * K))
        halo.putalpha(halo.getchannel("A").point(lambda v: int(v * 0.35)))
        im.paste(halo, (0, 0), halo)
        im.paste(dot, (0, 0), dot)
    return im.convert("RGB")


def heart_bubble() -> Image.Image:
    im = canvas((255, 238, 244), (250, 208, 222), diagonal=False)
    mask = bubble_mask(S, (190, 255, 840, 690), 190)
    paste_shadow(im, mask, 0.3)
    im.paste(gradient_patch((S, S), (255, 145, 170), (210, 62, 105), diagonal=True), (0, 0), mask)
    # 白色心形负形
    heart = Image.new("L", im.size, 0)
    hd = ImageDraw.Draw(heart)
    hd.ellipse((390 * K, 390 * K, 510 * K, 510 * K), fill=255)
    hd.ellipse((505 * K, 390 * K, 625 * K, 510 * K), fill=255)
    hd.polygon([(390 * K, 465 * K), (625 * K, 465 * K), (508 * K, 600 * K)], fill=255)
    im.paste(Image.new("RGBA", im.size, (255, 255, 255, 235)), (0, 0), heart)
    return im.convert("RGB")


def ring_dot() -> Image.Image:
    im = canvas((16, 24, 32), (8, 14, 20))
    outer = Image.new("RGBA", im.size, (0, 0, 0, 0))
    ImageDraw.Draw(outer).ellipse((200 * K, 200 * K, 824 * K, 824 * K), outline=(240, 240, 245, 230), width=int(26 * K))
    halo = outer.filter(ImageFilter.GaussianBlur(24 * K))
    halo.putalpha(halo.getchannel("A").point(lambda v: int(v * 0.5)))
    im.paste(halo, (0, 0), halo)
    im.paste(outer, (0, 0), outer)
    d = ImageDraw.Draw(im, "RGBA")
    d.ellipse((430 * K, 430 * K, 594 * K, 594 * K), fill=(255, 110, 160, 255))
    return im.convert("RGB")


ITEMS = [
    ("AQ-navy-p", "深蓝 P 泡", "奶油 P + 蓝泡负形，品牌符号", navy_p),
    ("AR-champagne-p", "香槟 P 泡", "深色 P + 玫瑰泡，轻奢", champagne_p),
    ("AS-neon-p", "霓虹 P 泡", "青色 P + 粉泡，潮流", neon_p),
    ("AT-two-dots", "双人对话", "白气泡里两颗点，代表两个人", two_dots),
    ("AU-heart", "心形气泡", "气泡里一颗心，情侣感直接", heart_bubble),
    ("AV-ring", "环与点", "一个环一颗点，极简符号", ring_dot),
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
    sheet = Image.new("RGB", (cell_w * cols, cell_h * 2), (245, 245, 247))
    font = ImageFont.truetype(FONT, 26)
    small = ImageFont.truetype(FONT, 17)
    d = ImageDraw.Draw(sheet)
    for i, (name, desc, img) in enumerate(previews):
        col, row = i % cols, i // cols
        x, y = col * cell_w, row * cell_h
        sheet.paste(img, (x + (cell_w - 420) // 2, y + 16))
        d.text((x + 20, y + 452), f"{'QRSTUV'[i]}  {name}", font=font, fill=(28, 28, 32))
        d.text((x + 20, y + 492), desc, font=small, fill=(96, 96, 104))
    sheet.save(OUT / "preview-contact-sheet.png", optimize=True)
    print(f"✓ 预览: {OUT / 'preview-contact-sheet.png'}")


if __name__ == "__main__":
    main()
