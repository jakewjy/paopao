#!/usr/bin/env python3
"""生成 4 套「高级感」泡泡图标候选，并输出可直接替换的全套尺寸。

候选不是最终发布状态：确认后把对应目录里的文件覆盖到
app/public/ 与 build/ 即可，构建脚本会自动刷新图标内容版本号。
"""
from __future__ import annotations

import importlib.util
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "icon-candidates"
RENDER = 2048
SCALE = RENDER / 1024

# 候选配置：名字、背景渐变、光晕、两颗泡泡、尾巴/阴影。
CANDIDATES = [
    {
        "key": "A-obsidian",
        "name": "深空 · 双泡",
        "desc": "深海军蓝 + 珍珠白 + 珊瑚玫瑰，冷调克制",
        "bg": [(0.0, "#121B33"), (0.5, "#0B1428"), (1.0, "#050A16")],
        "glows": [(0.74, 0.20, 0.58, "#3E88F8", 0.30)],
        "large": ("#FFFFFF", "#DCE6F5"),
        "small": ("#FFB3C1", "#D9466A"),
        "shadow": ("#02060F", 0.48),
    },
    {
        "key": "B-champagne",
        "name": "香槟 · 双泡",
        "desc": "奶油香槟 + 玫瑰金，暖调轻奢",
        "bg": [(0.0, "#FBF7F0"), (0.55, "#F1E7D8"), (1.0, "#E3D3BC")],
        "glows": [(0.22, 0.16, 0.55, "#FFFFFF", 0.42)],
        "large": ("#FFFFFF", "#F0E5D5"),
        "small": ("#F6D9A8", "#B8865A"),
        "shadow": ("#6B4A2A", 0.24),
    },
    {
        "key": "C-aurora",
        "name": "极光 · 双泡",
        "desc": "靛蓝极光 + 冰蓝紫，科技感精致",
        "bg": [(0.0, "#0D1938"), (0.5, "#123A5A"), (1.0, "#0B2338")],
        "glows": [
            (0.18, 0.20, 0.52, "#3EE0C0", 0.26),
            (0.82, 0.28, 0.48, "#B06BFF", 0.24),
        ],
        "large": ("#F2FBFF", "#CFE3F2"),
        "small": ("#A8E6FF", "#7B6CFF"),
        "shadow": ("#04101F", 0.42),
    },
    {
        "key": "D-jade",
        "name": "墨玉 · 双泡",
        "desc": "墨绿 + 羊脂白 + 玉色，安静高级",
        "bg": [(0.0, "#0C1A16"), (0.5, "#102A24"), (1.0, "#081512")],
        "glows": [(0.76, 0.24, 0.52, "#57D6A0", 0.24)],
        "large": ("#FFFDF7", "#E8E4D8"),
        "small": ("#8FE8C2", "#1F9E73"),
        "shadow": ("#03100C", 0.44),
    },
]


def rgb(value: str) -> tuple[int, int, int]:
    value = value.lstrip("#")
    return tuple(int(value[i : i + 2], 16) for i in (0, 2, 4))


def gradient(size: int, stops: list[tuple[float, str]]) -> np.ndarray:
    out = np.zeros((size, size, 3), dtype=np.float32)
    ys = np.linspace(0, 1, size)
    for channel in range(3):
        values = [rgb(color)[channel] for _, color in stops]
        positions = [pos for pos, _ in stops]
        out[:, :, channel] = np.interp(ys, positions, values)[:, None]
    return out


def add_glow(arr: np.ndarray, cx: float, cy: float, radius: float, color: str, strength: float) -> None:
    h, w = arr.shape[:2]
    yy, xx = np.mgrid[0:h, 0:w]
    px, py = cx * w, cy * h
    dist = np.sqrt((xx - px) ** 2 + (yy - py) ** 2) / (radius * w)
    alpha = (np.clip(1 - dist, 0, 1) ** 2 * strength)[..., None]
    tint = np.array(rgb(color), dtype=np.float32)
    arr[:] = arr * (1 - alpha) + tint * alpha


def circle_gradient(size: int, c1: str, c2: str) -> np.ndarray:
    """从左上高光到右下暗部的球形渐变。"""
    yy, xx = np.mgrid[0:size, 0:size]
    cx = cy = size / 2
    dist = np.sqrt((xx - cx) ** 2 + (yy - cy) ** 2) / (size / 2)
    t = np.clip(dist * 0.85 + (xx / size) * 0.15, 0, 1)[..., None]
    a, b = np.array(rgb(c1), np.float32), np.array(rgb(c2), np.float32)
    return a * (1 - t) + b * t


def paste_circle(base: Image.Image, center: tuple[float, float], radius: float, colors: tuple[str, str], shadow: tuple[str, float]) -> None:
    cx, cy = center
    r = radius
    # 阴影
    shadow_layer = Image.new("RGBA", base.size, (0, 0, 0, 0))
    sd = ImageDraw.Draw(shadow_layer)
    sd.ellipse((cx - r, cy - r + 16 * SCALE, cx + r, cy + r + 16 * SCALE), fill=(0, 0, 0, 255))
    shadow_layer = shadow_layer.filter(ImageFilter.GaussianBlur(22 * SCALE))
    alpha = shadow_layer.getchannel("A").point(lambda v: int(v * shadow[1] * (rgb(shadow[0])[0] / 255)))
    shadow_layer.putalpha(alpha)
    base.paste(shadow_layer, (0, 0), shadow_layer)

    # 球形填充
    patch = Image.fromarray(circle_gradient(int(r * 2), *colors).astype("uint8"), "RGB")
    mask = Image.new("L", patch.size, 0)
    ImageDraw.Draw(mask).ellipse((0, 0, patch.width - 1, patch.height - 1), fill=255)
    base.paste(patch, (int(cx - r), int(cy - r)), mask)

    # 边缘高光 + 左上柔光
    draw = ImageDraw.Draw(base, "RGBA")
    draw.ellipse((cx - r, cy - r, cx + r, cy + r), outline=(255, 255, 255, 70), width=max(2, int(3 * SCALE)))
    hl = Image.new("RGBA", base.size, (0, 0, 0, 0))
    hd = ImageDraw.Draw(hl)
    hr = r * 0.22
    hcx, hcy = cx - r * 0.34, cy - r * 0.35
    hd.ellipse((hcx - hr, hcy - hr, hcx + hr, hcy + hr), fill=(255, 255, 255, 95))
    hl = hl.filter(ImageFilter.GaussianBlur(12 * SCALE))
    base.paste(hl, (0, 0), hl)


def render_candidate(cfg: dict) -> Image.Image:
    arr = gradient(RENDER, cfg["bg"])
    for cx, cy, radius, color, strength in cfg["glows"]:
        add_glow(arr, cx, cy, radius, color, strength)
    image = Image.fromarray(np.clip(arr, 0, 255).astype("uint8"), "RGB").convert("RGBA")

    # 坐标沿用「双泡」规格，放大到 2048 渲染保证小尺寸干净。
    large = (420 * SCALE, 560 * SCALE)
    small = (690 * SCALE, 390 * SCALE)
    large_r, small_r = 228 * SCALE, 158 * SCALE

    # 小泡在大泡身后
    paste_circle(image, small, small_r, cfg["small"], cfg["shadow"])
    paste_circle(image, large, large_r, cfg["large"], cfg["shadow"])

    # 大泡尾巴：用二次贝塞尔取点，避免尖三角的廉价感。
    tail = Image.new("RGBA", image.size, (0, 0, 0, 0))
    td = ImageDraw.Draw(tail)
    cx, cy, r = large[0], large[1], large_r
    a = (cx - r * 0.70, cy + r * 0.45)
    b = (cx - r * 0.92, cy + r * 1.07)
    c = (cx - r * 0.28, cy + r * 0.88)
    points = []
    for i in range(25):
        t = i / 24
        x = (1 - t) ** 2 * a[0] + 2 * (1 - t) * t * b[0] + t**2 * c[0]
        y = (1 - t) ** 2 * a[1] + 2 * (1 - t) * t * b[1] + t**2 * c[1]
        points.append((x, y))
    td.polygon(points, fill=rgb(cfg["large"][1]) + (255,))
    tail = tail.filter(ImageFilter.GaussianBlur(1.2 * SCALE))
    image.paste(tail, (0, 0), tail)
    return image.convert("RGB")


def load_build_icons():
    spec = importlib.util.spec_from_file_location("paopao_build_icons", ROOT / "scripts" / "build-icons.py")
    module = importlib.util.module_from_spec(spec)
    assert spec.loader is not None
    spec.loader.exec_module(module)
    return module


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    bi = load_build_icons()
    previews: list[tuple[str, str, Image.Image]] = []
    for cfg in CANDIDATES:
        dest = OUT / cfg["key"]
        (dest / "icons").mkdir(parents=True, exist_ok=True)
        flat = render_candidate(cfg)
        flat.save(dest / "icon-render-2048.png", optimize=True)

        bi.PWA_DIR = dest / "icons"
        bi.PUBLIC_DIR = dest
        bi.write_pwa_icons(flat)
        bi.write_favicons(flat)

        previews.append((cfg["name"], cfg["desc"], flat.resize((512, 512), Image.LANCZOS)))
        print(f"✓ {cfg['key']}: {cfg['name']} -> {dest}")

    # 联系表：4 个候选的 512 预览 + 名称 + 说明。
    cell_w, cell_h = 560, 640
    sheet = Image.new("RGB", (cell_w * 4, cell_h), (245, 245, 247))
    font_path = Path("/System/Library/Fonts/STHeiti Medium.ttc")
    font = ImageFont.truetype(str(font_path), 28) if font_path.exists() else ImageFont.load_default()
    small_font = ImageFont.truetype(str(font_path), 18) if font_path.exists() else ImageFont.load_default()
    draw = ImageDraw.Draw(sheet)
    for index, (name, desc, image) in enumerate(previews):
        x = index * cell_w
        sheet.paste(image, (x + (cell_w - 512) // 2, 24))
        draw.text((x + 24, 552), f"{'ABCD'[index]}  {name}", font=font, fill=(28, 28, 32))
        draw.text((x + 24, 592), desc, font=small_font, fill=(96, 96, 104))
    sheet.save(OUT / "preview-contact-sheet.png", optimize=True)
    print(f"✓ 预览联系表: {OUT / 'preview-contact-sheet.png'}")


if __name__ == "__main__":
    main()
