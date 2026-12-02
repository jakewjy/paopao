#!/usr/bin/env python3
"""参考 2026 主流通信图标语言后的混合设计：圆润方形 + 渐变 + 清晰气泡剪影。"""
from __future__ import annotations

import importlib.util
from pathlib import Path

import numpy as np
from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "icon-candidates-research"
S = 2048
K = S / 1024
FONT = "/System/Library/Fonts/STHeiti Medium.ttc"

spec = importlib.util.spec_from_file_location("icon_v5c", ROOT / "scripts" / "generate-icon-candidates-v5.py")
v5 = importlib.util.module_from_spec(spec)
assert spec.loader is not None
spec.loader.exec_module(v5)
base, load_build_icons = v5.base, v5.load_build_icons


def rounded_rect_mask(size: int, box: tuple[float, float, float, float], radius: float) -> Image.Image:
    mask = Image.new("L", (size, size), 0)
    ImageDraw.Draw(mask).rounded_rectangle(
        tuple(int(v * K) for v in box), radius=int(radius * K), fill=255
    )
    return mask


def bubble_mask(size: int, box: tuple[float, float, float, float], radius: float, tail: bool = True) -> Image.Image:
    """圆角对话气泡：主体圆角矩形 + 左下小尾巴。"""
    mask = Image.new("L", (size, size), 0)
    d = ImageDraw.Draw(mask)
    d.rounded_rectangle(tuple(int(v * K) for v in box), radius=int(radius * K), fill=255)
    if tail:
        x0, y0, x1, y1 = box
        d.polygon([
            (int((x0 + 110) * K), int((y1 - 10) * K)),
            (int((x0 + 60) * K), int((y1 + 115) * K)),
            (int((x0 + 245) * K), int((y1 - 5) * K)),
        ], fill=255)
    return mask


def gradient_patch(size: tuple[int, int], c1: tuple[int, int, int], c2: tuple[int, int, int], diagonal: bool = False) -> Image.Image:
    w, h = size
    yy, xx = np.mgrid[0:h, 0:w]
    t = ((xx / max(1, w) + yy / max(1, h)) / 2) if diagonal else yy / max(1, h)
    arr = np.zeros((h, w, 3), dtype=np.float32)
    for ch in range(3):
        arr[:, :, ch] = c1[ch] * (1 - t) + c2[ch] * t
    return Image.fromarray(np.clip(arr, 0, 255).astype("uint8"), "RGB")


def paste_shadow(im: Image.Image, mask: Image.Image, opacity: float = 0.4) -> None:
    sh = Image.new("RGBA", im.size, (0, 0, 0, 0))
    solid = Image.new("RGBA", im.size, (0, 0, 0, 255))
    solid.putalpha(mask)
    sh.paste(solid, (0, 0))
    sh = sh.filter(ImageFilter.GaussianBlur(26 * K))
    sh.putalpha(sh.getchannel("A").point(lambda v: int(v * opacity)))
    im.paste(sh, (0, 0), sh)


def gradient_squircle() -> Image.Image:
    """Google 式圆润方形 + 渐变底 + 纯白气泡。"""
    im = Image.new("RGBA", (S, S), (10, 14, 28, 255))
    bg_mask = rounded_rect_mask(S, (0, 0, 1024, 1024), 250)
    bg_patch = gradient_patch((S, S), (46, 118, 236), (92, 62, 210), diagonal=True)
    im.paste(bg_patch, (0, 0), bg_mask)

    mask = bubble_mask(S, (210, 270, 820, 700), 190)
    paste_shadow(im, mask, 0.42)
    patch = gradient_patch((S, S), (255, 255, 255), (232, 240, 252))
    im.paste(patch, (0, 0), mask)
    # 一颗小蓝点，像一条未读消息
    d = ImageDraw.Draw(im, "RGBA")
    d.ellipse((650 * K, 430 * K, 710 * K, 490 * K), fill=(46, 118, 236, 220))
    return im.convert("RGB")


def split_bubble() -> Image.Image:
    """圆润方形深底 + 青粉分色气泡，保留通信剪影。"""
    im = Image.new("RGBA", (S, S), (8, 12, 26, 255))
    bg_mask = rounded_rect_mask(S, (0, 0, 1024, 1024), 250)
    im.paste(gradient_patch((S, S), (12, 20, 44), (24, 12, 46), diagonal=True), (0, 0), bg_mask)

    mask = bubble_mask(S, (200, 270, 830, 700), 185)
    paste_shadow(im, mask, 0.5)
    left = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    ImageDraw.Draw(left).rectangle((0, 0, S, S), fill=(90, 225, 255, 255))
    right = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    ImageDraw.Draw(right).polygon([(0, S), (S, 0), (S, S)], fill=(255, 105, 175, 255))
    split = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    split.paste(left, (0, 0), mask)
    split.paste(right, (0, 0), ImageChops.multiply(mask, right.getchannel("A")))
    im.paste(split, (0, 0), mask)
    return im.convert("RGB")


def soft_bubble() -> Image.Image:
    """暖色渐变方底 + 玫瑰气泡，情侣感但克制。"""
    im = Image.new("RGBA", (S, S), (250, 244, 236, 255))
    bg_mask = rounded_rect_mask(S, (0, 0, 1024, 1024), 250)
    im.paste(gradient_patch((S, S), (255, 246, 238), (250, 214, 220), diagonal=True), (0, 0), bg_mask)
    mask = bubble_mask(S, (205, 265, 825, 705), 190)
    paste_shadow(im, mask, 0.28)
    im.paste(gradient_patch((S, S), (255, 143, 162), (210, 62, 100), diagonal=True), (0, 0), mask)
    d = ImageDraw.Draw(im, "RGBA")
    d.arc((330 * K, 360 * K, 700 * K, 610 * K), 200, 320, fill=(255, 255, 255, 150), width=int(12 * K))
    return im.convert("RGB")


def outline_bubble() -> Image.Image:
    """浅底 + 深色描边气泡 + 一个强调点，最克制。"""
    im = Image.new("RGBA", (S, S), (245, 243, 238, 255))
    mask = bubble_mask(S, (200, 265, 830, 705), 190)
    layer = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    solid = Image.new("RGBA", (S, S), (32, 36, 46, 255))
    solid.putalpha(mask)
    layer.paste(solid, (0, 0))
    # 描边 = 外圈减内圈
    inner = bubble_mask(S, (224, 289, 806, 681), 168)
    outline = ImageChops.subtract(mask, inner)
    edge = Image.new("RGBA", (S, S), (32, 36, 46, 255))
    edge.putalpha(outline)
    im.paste(edge, (0, 0), edge)
    d = ImageDraw.Draw(im, "RGBA")
    d.ellipse((640 * K, 430 * K, 706 * K, 496 * K), fill=(214, 70, 105, 255))
    return im.convert("RGB")


ITEMS = [
    ("AE-gradient", "渐变信使", "圆润方形 + 渐变 + 白气泡（行业主流做法）", gradient_squircle),
    ("AF-split", "双色对话", "圆润方底 + 青粉分色气泡", split_bubble),
    ("AG-warm", "暖泡", "暖色渐变 + 玫瑰气泡，情侣感克制", soft_bubble),
    ("AH-outline", "线描气泡", "浅底深色描边 + 强调点，极简", outline_bubble),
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
        d.text((x + 24, 552), f"{'EFGH'[i]}  {name}", font=font, fill=(28, 28, 32))
        d.text((x + 24, 592), desc, font=small, fill=(96, 96, 104))
    sheet.save(OUT / "preview-contact-sheet.png", optimize=True)
    print(f"✓ 预览: {OUT / 'preview-contact-sheet.png'}")


if __name__ == "__main__":
    main()
