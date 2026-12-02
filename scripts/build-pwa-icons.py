#!/usr/bin/env python3
"""兼容入口：PWA 图标生成已合并到 `scripts/build-icons.py`。

以前这里只做「把 macOS 圆角图标补成全出血方形，再导出 192 / 512 / maskable / apple-touch」。
现在全平台图标（PWA + macOS icns）都从 `build/icon-source.svg` 一次生成，
这里保留旧命令，避免文档、脚本或记忆里的 `python3 scripts/build-pwa-icons.py` 失效。

    python3 scripts/build-pwa-icons.py
    # 等价于
    python3 scripts/build-icons.py
"""

from __future__ import annotations

import subprocess
import sys
from pathlib import Path

if __name__ == "__main__":
    target = Path(__file__).resolve().with_name("build-icons.py")
    raise SystemExit(subprocess.call([sys.executable, str(target), *sys.argv[1:]]))
