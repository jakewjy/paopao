"""把录屏抽出来的 PNG 帧合成一张 GIF（生日特效预览用）。

Usage:
    python3 scripts/build-birthday-gif.py <frames_dir> <out.gif> [width] [fps] [colors]

只依赖 Pillow；由 scripts/gif-birthday-cake.mjs 调用，也可以单独跑。
"""
import glob
import os
import sys

from PIL import Image

frames_dir = sys.argv[1]
out_path = sys.argv[2]
width = int(sys.argv[3]) if len(sys.argv) > 3 else 640
fps = int(sys.argv[4]) if len(sys.argv) > 4 else 8
colors = int(sys.argv[5]) if len(sys.argv) > 5 else 80

paths = sorted(glob.glob(os.path.join(frames_dir, "frame-*.png")))
if not paths:
    raise SystemExit(f"没有找到帧文件：{frames_dir}/frame-*.png")

frames = []
for index, path in enumerate(paths):
    image = Image.open(path).convert("RGB")
    if image.width > width:
        height = round(image.height * width / image.width)
        image = image.resize((width, height), Image.LANCZOS)
    # 统一色数，逐帧自适应调色板；暗底 + 高光的画面 80 色已经够用，
    # 再多只会让 GIF 体积翻倍（预览页本身是更清晰的那份）。
    frames.append(
        image.quantize(colors=colors, method=Image.MEDIANCUT, dither=Image.FLOYDSTEINBERG)
    )

duration = max(20, round(1000 / fps))
frames[0].save(
    out_path,
    save_all=True,
    append_images=frames[1:],
    duration=duration,
    loop=0,
    optimize=True,
    disposal=2,
)

size_kb = os.path.getsize(out_path) / 1024
print(f"gif: {out_path}  frames={len(frames)}  {frames[0].width}x{frames[0].height}  {size_kb:.0f}KB")
