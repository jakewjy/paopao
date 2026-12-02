#!/usr/bin/env python3
"""从 `build/icon-source.svg` 生成「泡泡」的全套应用图标。

一份源文件，四处落点：

| 输出 | 用途 |
|---|---|
| `app/public/icons/icon-192.png` / `icon-512.png` | PWA manifest（`purpose: any`），安卓 / Mac / Windows 装成桌面图标 |
| `app/public/icons/icon-maskable-512.png` | 安卓自适应图标（`purpose: maskable`），内容留在中间安全区 |
| `app/public/icons/apple-touch-icon-180.png` | iOS「添加到主屏幕」，不能带透明角 |
| `app/public/icons/favicon-32.png` / `favicon-64.png` + `app/public/favicon.ico` | 浏览器标签页 / 任务栏（带透明圆角） |
| `build/icon-1024.png` + `build/icon.iconset/` + `build/icon.icns` | macOS 原生壳（Electron）的 Dock / 启动台图标 |

设计源是 `build/icon-source.svg`（全出血 1024×1024）。SVG 改动后第一次跑本脚本会
调用 `scripts/render-icon.mjs`（Playwright + Chromium）重新光栅化，之后都用
`build/icon-render-2048.png` 做降采样，不再依赖浏览器。

macOS 图标和 PWA 图标的处理不一样：
- PWA / iOS / 安卓：系统会自己裁圆角，所以必须**全出血**，导出时不带透明角；
- macOS：系统不裁，圆角和投影要自己画进图里，并且要留出和系统 App 一样的边距
  （1024 画布上内容 824、四周各 100），否则在程序坞里会显得比别的图标大一圈。

用法（改完图标只需要这一条）：

    python3 scripts/build-icons.py

依赖：Pillow + numpy；改 SVG 时需要 node + Playwright 浏览器；
生成 `.icns` 需要 macOS 自带的 `iconutil`（没有就只生成 iconset 并提示）。
"""

from __future__ import annotations

import shutil
import subprocess
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
SVG = ROOT / "build" / "icon-source.svg"
RENDER = ROOT / "build" / "icon-render-2048.png"
MAC_MASTER = ROOT / "build" / "icon-1024.png"
ICONSET = ROOT / "build" / "icon.iconset"
ICNS = ROOT / "build" / "icon.icns"
PWA_DIR = ROOT / "app" / "public" / "icons"
PUBLIC_DIR = ROOT / "app" / "public"

# macOS 图标网格：1024 画布，内容 824，四周留 100（和系统 App 一致）。
MAC_CANVAS = 1024
MAC_CONTENT = 824
MAC_RADIUS = 185
MAC_SHADOW = {"dy": 10, "blur": 16, "opacity": 0.32}

# PWA：manifest 必备 192 / 512；安卓自适应用 512；iOS 主屏用 180。
PWA_SIZES = {
    "icon-192.png": 192,
    "icon-512.png": 512,
    "icon-maskable-512.png": 512,
    "apple-touch-icon-180.png": 180,
}

# 浏览器 favicon：圆角 + 透明通道，和旧的两张保持同样处理。
FAVICON_SIZES = {"favicon-32.png": 32, "favicon-64.png": 64}
FAVICON_RADIUS_RATIO = 0.225
FAVICON_ICO_SIZES = [(16, 16), (32, 32), (48, 48)]

# iconset 里 Apple 要求的文件名 → 像素尺寸（@2x 与 1x 会用到同一个尺寸）。
ICONSET_ENTRIES = {
    "icon_16x16.png": 16,
    "icon_16x16@2x.png": 32,
    "icon_32x32.png": 32,
    "icon_32x32@2x.png": 64,
    "icon_128x128.png": 128,
    "icon_128x128@2x.png": 256,
    "icon_256x256.png": 256,
    "icon_256x256@2x.png": 512,
    "icon_512x512.png": 512,
    "icon_512x512@2x.png": 1024,
}

NODE_FALLBACKS = [
    Path.home() / ".dsh/dsh-runtimes/dsh-next-primary-runtime/dependencies/node/bin/node",
]


def find_node() -> str | None:
    node = shutil.which("node")
    if node:
        return node
    for candidate in NODE_FALLBACKS:
        if candidate.exists():
            return str(candidate)
    return None


def ensure_render(force: bool = False) -> Image.Image:
    """确保 build/icon-render-2048.png 比 SVG 新，然后读入。"""
    if not SVG.exists():
        raise SystemExit(f"找不到图标源文件：{SVG}")

    needs_render = (
        force
        or not RENDER.exists()
        or SVG.stat().st_mtime > RENDER.stat().st_mtime
    )
    if needs_render:
        node = find_node()
        if not node:
            raise SystemExit(
                "SVG 比渲染图新，需要 Node + Playwright 重新渲染。\n"
                "请先安装 Node，或设置 PATH 后重跑；也可以直接提供 build/icon-render-2048.png。"
            )
        print("· SVG 有改动，重新渲染 build/icon-render-2048.png …")
        subprocess.run([node, str(ROOT / "scripts/render-icon.mjs")], cwd=ROOT, check=True)

    image = Image.open(RENDER)
    if image.size[0] < 1024:
        raise SystemExit(f"渲染图太小：{image.size}，至少需要 1024×1024")
    return image.convert("RGB")


def downsample(image: Image.Image, size: int) -> Image.Image:
    return image.resize((size, size), Image.LANCZOS)


def macos_master(flat: Image.Image) -> Image.Image:
    """全出血方形 → macOS 风格：824 圆角内容 + 内建柔和投影，画布 1024 透明。"""
    canvas = Image.new("RGBA", (MAC_CANVAS, MAC_CANVAS), (0, 0, 0, 0))

    # 4 倍超采样画圆角遮罩，再缩回来，得到干净的抗锯齿边缘。
    scale = 4
    mask_hi = Image.new("L", (MAC_CONTENT * scale, MAC_CONTENT * scale), 0)
    ImageDraw.Draw(mask_hi).rounded_rectangle(
        (0, 0, MAC_CONTENT * scale - 1, MAC_CONTENT * scale - 1),
        radius=MAC_RADIUS * scale,
        fill=255,
    )
    mask = mask_hi.resize((MAC_CONTENT, MAC_CONTENT), Image.LANCZOS)

    content = downsample(flat, MAC_CONTENT).convert("RGBA")
    content.putalpha(mask)
    offset = (MAC_CANVAS - MAC_CONTENT) // 2

    # 系统 App 的 icns 里都自带一层柔和投影，不加的话在程序坞里会显得「贴平」。
    shadow_mask = Image.new("L", (MAC_CANVAS, MAC_CANVAS), 0)
    shadow_mask.paste(mask, (offset, offset + MAC_SHADOW["dy"]))
    shadow_mask = shadow_mask.filter(ImageFilter.GaussianBlur(MAC_SHADOW["blur"]))
    shadow = Image.new("RGBA", (MAC_CANVAS, MAC_CANVAS), (0, 0, 0, 0))
    shadow.putalpha(
        shadow_mask.point(lambda value: int(value * MAC_SHADOW["opacity"]))
    )

    canvas.alpha_composite(shadow)
    canvas.alpha_composite(content, (offset, offset))
    return canvas


def write_pwa_icons(flat: Image.Image) -> list[tuple[str, int]]:
    PWA_DIR.mkdir(parents=True, exist_ok=True)
    written: list[tuple[str, int]] = []
    for name, size in PWA_SIZES.items():
        # 全出血、不带透明通道：iOS / 安卓 / 桌面安装时由系统裁形状。
        downsample(flat, size).convert("RGB").save(PWA_DIR / name, optimize=True)
        written.append((f"app/public/icons/{name}", size))
    return written


def rounded_mask(size: int, radius_ratio: float = FAVICON_RADIUS_RATIO) -> Image.Image:
    """4 倍超采样画圆角遮罩，得到干净的透明角。"""
    scale = 4
    mask_hi = Image.new("L", (size * scale, size * scale), 0)
    ImageDraw.Draw(mask_hi).rounded_rectangle(
        (0, 0, size * scale - 1, size * scale - 1),
        radius=int(size * radius_ratio * scale),
        fill=255,
    )
    return mask_hi.resize((size, size), Image.LANCZOS)


def write_favicons(flat: Image.Image) -> list[tuple[str, int]]:
    written: list[tuple[str, int]] = []
    for name, size in FAVICON_SIZES.items():
        image = downsample(flat, size).convert("RGBA")
        image.putalpha(rounded_mask(size))
        image.save(PWA_DIR / name, optimize=True)
        written.append((f"app/public/icons/{name}", size))

    ico = downsample(flat, 48).convert("RGBA")
    ico.putalpha(rounded_mask(48))
    ico.save(PUBLIC_DIR / "favicon.ico", format="ICO", sizes=FAVICON_ICO_SIZES)
    written.append(("app/public/favicon.ico", 48))
    return written


def write_macos_icons(master: Image.Image) -> tuple[list[tuple[str, int]], bool]:
    master.save(MAC_MASTER)

    if ICONSET.exists():
        shutil.rmtree(ICONSET)
    ICONSET.mkdir(parents=True)
    written: list[tuple[str, int]] = []
    for name, size in ICONSET_ENTRIES.items():
        resized = master if size == MAC_CANVAS else master.resize((size, size), Image.LANCZOS)
        path = ICONSET / name
        resized.save(path, optimize=True)
        written.append((f"build/icon.iconset/{name}", size))

    has_iconutil = shutil.which("iconutil") is not None
    if has_iconutil:
        subprocess.run(
            ["iconutil", "-c", "icns", str(ICONSET), "-o", str(ICNS)],
            check=True,
        )
    return written, has_iconutil


def main() -> int:
    flat = ensure_render()

    written = write_pwa_icons(flat)
    favicon_written = write_favicons(flat)
    master = macos_master(flat)
    mac_written, has_iconutil = write_macos_icons(master)

    for path, size in written + favicon_written + mac_written:
        print(f"✓ {path:<44} {size}×{size}")
    print(f"✓ build/icon-1024.png{'':<30} 1024×1024（macOS 圆角 + 投影）")
    if has_iconutil:
        print(f"✓ build/icon.icns{'':<34} macOS / Electron 图标")
    else:
        print("⚠ 没有找到 iconutil，只生成了 build/icon.iconset/；"
              "在 macOS 上重跑可生成 icon.icns")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
