#!/usr/bin/env python3
"""抓取「网络表情搜索 · 热梗精选图库」的候选图并生成可上线图库。

流程（三步，中间留人工审图）：
  python3 scripts/harvest_sticker_library.py fetch     # 按热搜词抓候选图
  python3 scripts/harvest_sticker_library.py sheets    # 生成审图联系表（sheets/*.png）
  #   人工查看联系表，把不合格的候选 id 写进 .data/sticker-search-library/rejects.txt
  python3 scripts/harvest_sticker_library.py finalize  # 生成 full/ thumb/ library.json

数据落在 .data/sticker-search-library/（不进 dist，本机演示口径）：
  candidates/  原始候选图
  sheets/      审图联系表
  full/        上线用原图（长边 ≤480，GIF 保留动图）
  thumb/       搜索网格缩略图（240px JPEG）
  library.json 服务端搜索索引

只用于演示：图片来自公开图片搜索，正式上线需换成有授权的表情服务并接入内容审核。
"""
import hashlib
import io
import json
import os
import re
import shutil
import subprocess
import sys
import time
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / ".data" / "sticker-search-library"
CAND = OUT / "candidates"
SHEETS = OUT / "sheets"
FULL = OUT / "full"
THUMB = OUT / "thumb"
LIBRARY_JSON = OUT / "library.json"
CANDIDATES_JSON = OUT / "candidates.json"
REJECTS_TXT = OUT / "rejects.txt"

UA = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)
BING_REFERER = "https://cn.bing.com/"
DOUTULA_REFERER = "https://www.doutula.com/"
MAX_DOWNLOAD_BYTES = 4 * 1024 * 1024
MAX_PER_KEYWORD = 5
MAX_CANDIDATES_PER_KEYWORD = 8
HOT_MAX_RANK = 2


def node_bin() -> str:
    env = os.environ.get("NODE_BIN", "").strip()
    if env and os.path.exists(env):
        return env
    for candidate in (
        shutil.which("node"),
        os.path.expanduser(
            "~/.dsh/dsh-runtimes/dsh-next-primary-runtime/dependencies/node/bin/node"
        ),
    ):
        if candidate and os.path.exists(candidate):
            return candidate
    raise SystemExit("找不到 node，可用 NODE_BIN=... 指定")


def load_hints() -> list[dict]:
    code = (
        "import('./shared/stickerSearchHints.ts').then("
        "m => process.stdout.write(JSON.stringify(m.STICKER_SEARCH_HINTS)))"
    )
    raw = subprocess.run(
        [node_bin(), "--input-type=module", "-e", code],
        cwd=ROOT,
        capture_output=True,
        text=True,
        check=True,
    ).stdout
    return json.loads(raw)


def http_get(url: str, referer: str, timeout: float = 12.0) -> bytes:
    request = urllib.request.Request(
        url,
        headers={
            "User-Agent": UA,
            "Referer": referer,
            "Accept": "text/html,application/xhtml+xml,image/avif,image/webp,image/png,image/jpeg,*/*;q=0.8",
            "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
        },
    )
    with urllib.request.urlopen(request, timeout=timeout) as response:
        data = response.read(MAX_DOWNLOAD_BYTES + 1)
        if len(data) > MAX_DOWNLOAD_BYTES:
            raise ValueError("图片太大")
        return data


def decode_entities(text: str) -> str:
    return (
        text.replace("&quot;", '"')
        .replace("&#34;", '"')
        .replace("&#39;", "'")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&amp;", "&")
    )


def clean_title(text: str) -> str:
    text = re.sub(r"<[^>]+>", "", decode_entities(text or ""))
    text = re.sub(r"\s+", " ", text).strip()
    return text[:40]


def bing_search(query: str) -> list[dict]:
    url = (
        "https://cn.bing.com/images/async?q="
        + urllib.parse.quote(query)
        + "&first=1&count=30&mkt=zh-CN&adlt=strict&form=IRFLTR"
    )
    html = http_get(url, BING_REFERER).decode("utf-8", "ignore")
    hits = []
    for match in re.finditer(r'class="iusc"[^>]*\bm="([^"]+)"', html):
        try:
            data = json.loads(decode_entities(match.group(1)))
        except Exception:
            continue
        image_url = str(data.get("murl") or "")
        if not re.match(r"^https?://", image_url, re.I):
            continue
        hits.append(
            {
                "title": clean_title(str(data.get("t") or data.get("desc") or query)),
                "imageUrl": image_url,
                "source": "bing",
                "referer": BING_REFERER,
            }
        )
        if len(hits) >= 36:
            break
    return hits


def doutula_search(query: str) -> list[dict]:
    url = f"https://www.doutula.com/search?keyword={urllib.parse.quote(query)}"
    html = http_get(url, DOUTULA_REFERER).decode("utf-8", "ignore")
    hits = []
    for match in re.finditer(r'<img[^>]*data-original="([^"]+)"[^>]*>', html):
        image_url = decode_entities(match.group(1))
        if not re.match(r"^https?://", image_url, re.I):
            continue
        tail = html[match.end() : match.end() + 700]
        title_match = re.search(r"<p[^>]*>([\s\S]*?)</p>", tail)
        hits.append(
            {
                "title": clean_title(title_match.group(1) if title_match else query),
                "imageUrl": image_url,
                "source": "doutula",
                "referer": DOUTULA_REFERER,
            }
        )
        if len(hits) >= 36:
            break
    return hits


def sniff_mime(data: bytes) -> str | None:
    if len(data) < 12:
        return None
    if data[:3] == b"\xff\xd8\xff":
        return "image/jpeg"
    if data[:4] == b"\x89PNG":
        return "image/png"
    if data[:4] == b"GIF8":
        return "image/gif"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    return None


EXT_BY_MIME = {
    "image/jpeg": ".jpg",
    "image/png": ".png",
    "image/gif": ".gif",
    "image/webp": ".webp",
}


def dhash(im: Image.Image) -> int:
    small = im.convert("L").resize((9, 8), Image.LANCZOS)
    pixels = list(small.getdata())
    bits = 0
    for row in range(8):
        for col in range(8):
            left = pixels[row * 9 + col]
            right = pixels[row * 9 + col + 1]
            bits = (bits << 1) | (1 if left > right else 0)
    return bits


def hamming(a: int, b: int) -> int:
    return bin(a ^ b).count("1")


def fetch_candidates() -> None:
    hints = load_hints()
    for directory in (CAND, SHEETS, FULL, THUMB):
        if directory.exists():
            shutil.rmtree(directory)
        directory.mkdir(parents=True, exist_ok=True)
    candidates: list[dict] = []
    seen_sha: set[str] = set()
    seen_hash: list[int] = []
    counter = 0
    for hint_index, hint in enumerate(hints):
        keyword = hint["keyword"]
        aliases = hint.get("aliases") or []
        classic = bool(hint.get("classic"))
        raw: list[dict] = []
        if classic:
            try:
                raw = doutula_search(keyword)
            except Exception as error:  # noqa: BLE001 - 老站慢/挂了就只用图片搜索
                print(f"  ! {keyword} 抖图啦失败：{error}")
        try:
            raw = raw + bing_search(f"{keyword} 表情包")
        except Exception as error:  # noqa: BLE001
            print(f"  ! {keyword} 图片搜索失败：{error}")
        kept = 0
        for item in raw:
            if kept >= MAX_CANDIDATES_PER_KEYWORD:
                break
            try:
                data = http_get(item["imageUrl"], item["referer"])
            except Exception:
                continue
            mime = sniff_mime(data)
            if mime not in EXT_BY_MIME:
                continue
            sha = hashlib.sha256(data).hexdigest()
            if sha in seen_sha:
                continue
            try:
                image = Image.open(io.BytesIO(data))
                image.load()
            except Exception:
                continue
            width, height = image.size
            if min(width, height) < 180 or max(width, height) > 2000:
                continue
            ratio = width / height
            if ratio < 0.55 or ratio > 1.8:
                continue
            if mime == "image/gif" and len(data) > 1_200_000:
                continue
            fingerprint = dhash(image)
            if any(hamming(fingerprint, other) <= 5 for other in seen_hash):
                continue
            counter += 1
            candidate_id = f"c{counter:04d}"
            path = CAND / f"{candidate_id}{EXT_BY_MIME[mime]}"
            path.write_bytes(data)
            candidates.append(
                {
                    "id": candidate_id,
                    "keyword": keyword,
                    "aliases": aliases,
                    "title": item["title"] or keyword,
                    "source": item["source"],
                    "imageUrl": item["imageUrl"],
                    "referer": item["referer"],
                    "file": path.name,
                    "mime": mime,
                    "width": width,
                    "height": height,
                    "bytes": len(data),
                }
            )
            seen_sha.add(sha)
            seen_hash.append(fingerprint)
            kept += 1
        print(f"[{hint_index + 1}/{len(hints)}] {keyword}: 候选 {kept} 张")
    CANDIDATES_JSON.write_text(
        json.dumps({"generatedAt": datetime.now(timezone.utc).isoformat(), "candidates": candidates},
                   ensure_ascii=False, indent=2),
        encoding="utf-8",
    )
    print(f"\n✓ 共 {len(candidates)} 张候选，写入 {CANDIDATES_JSON}")


def load_candidates() -> list[dict]:
    if not CANDIDATES_JSON.exists():
        raise SystemExit("没有 candidates.json，先跑 fetch")
    return json.loads(CANDIDATES_JSON.read_text(encoding="utf-8"))["candidates"]


def font(size: int) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    for path in (
        "/System/Library/Fonts/PingFang.ttc",
        "/System/Library/Fonts/STHeiti Medium.ttc",
    ):
        if os.path.exists(path):
            try:
                return ImageFont.truetype(path, size)
            except Exception:
                pass
    return ImageFont.load_default()


def build_sheets() -> None:
    candidates = load_candidates()
    SHEETS.mkdir(parents=True, exist_ok=True)
    for old in SHEETS.glob("*.png"):
        old.unlink()
    label_font = font(13)
    header_font = font(20)
    cell = 190
    cols, rows = 6, 4
    page_size = cols * rows
    for page_start in range(0, len(candidates), page_size):
        page_index = page_start // page_size + 1
        items = candidates[page_start : page_start + page_size]
        canvas = Image.new(
            "RGB", (cols * cell + 20, rows * (cell + 22) + 40), (248, 249, 251)
        )
        draw = ImageDraw.Draw(canvas)
        draw.text(
            (10, 8),
            f"第 {page_index} 页（{page_start + 1}–{page_start + len(items)}）",
            fill=(20, 24, 32),
            font=header_font,
        )
        for offset, item in enumerate(items):
            cx = 10 + (offset % cols) * cell
            cy = 40 + (offset // cols) * (cell + 22)
            try:
                image = Image.open(CAND / item["file"]).convert("RGB")
                image.thumbnail((cell - 14, cell - 14), Image.LANCZOS)
                tile = Image.new("RGB", (cell - 14, cell - 14), (255, 255, 255))
                tile.paste(
                    image,
                    ((cell - 14 - image.width) // 2, (cell - 14 - image.height) // 2),
                )
                canvas.paste(tile, (cx + 7, cy))
            except Exception:
                pass
            draw.text(
                (cx + 7, cy + cell - 16),
                f"{item['id']} · {item['keyword']}",
                fill=(90, 96, 108),
                font=label_font,
            )
        path = SHEETS / f"sheet-{page_index:02d}.png"
        canvas.save(path)
        print("sheet:", path.name, f"({len(items)} 张)")


def load_rejects() -> set[str]:
    if not REJECTS_TXT.exists():
        return set()
    ids = set()
    for line in REJECTS_TXT.read_text(encoding="utf-8").splitlines():
        line = line.split("#", 1)[0].strip()
        if line:
            ids.add(line)
    return ids


def normalize_image(item: dict) -> tuple[bytes, str, int, int] | None:
    """返回 (bytes, mime, width, height)；GIF 保留动图。"""
    raw = (CAND / item["file"]).read_bytes()
    if item["mime"] == "image/gif":
        if len(raw) > 1_200_000:
            return None
        image = Image.open(CAND / item["file"])
        return raw, "image/gif", image.width, image.height
    image = Image.open(CAND / item["file"])
    image.load()
    has_alpha = image.mode in ("RGBA", "LA", "P") and (
        image.mode != "P" or "transparency" in image.info
    )
    if has_alpha:
        image = image.convert("RGBA")
        mime = "image/png"
        suffix = "png"
    else:
        image = image.convert("RGB")
        mime = "image/jpeg"
        suffix = "jpg"
    image.thumbnail((480, 480), Image.LANCZOS)
    buffer = io.BytesIO()
    if suffix == "png":
        image.save(buffer, format="PNG", optimize=True)
    else:
        image.save(buffer, format="JPEG", quality=88, optimize=True)
    return buffer.getvalue(), mime, image.width, image.height


def finalize() -> None:
    candidates = load_candidates()
    hints = load_hints()
    rejects = load_rejects()
    hot_keywords = {hint["keyword"] for hint in hints[:20]}
    for directory in (FULL, THUMB):
        if directory.exists():
            shutil.rmtree(directory)
        directory.mkdir(parents=True, exist_ok=True)
    by_keyword: dict[str, list[dict]] = {}
    for candidate in candidates:
        if candidate["id"] in rejects:
            continue
        by_keyword.setdefault(candidate["keyword"], []).append(candidate)
    entries = []
    for hint in hints:
        keyword = hint["keyword"]
        items = by_keyword.get(keyword, [])[:MAX_PER_KEYWORD]
        for rank, item in enumerate(items, start=1):
            normalized = normalize_image(item)
            if not normalized:
                continue
            data, mime, width, height = normalized
            digest = hashlib.sha1(
                f"{item['imageUrl']}|{keyword}|{rank}".encode()
            ).hexdigest()[:12]
            entry_id = f"lk_{digest}"
            ext = EXT_BY_MIME[mime]
            full_name = f"{entry_id}{ext}"
            (FULL / full_name).write_bytes(data)
            thumb_image = Image.open(CAND / item["file"]).convert("RGB")
            thumb_image.thumbnail((240, 240), Image.LANCZOS)
            thumb_name = f"{entry_id}.jpg"
            thumb_image.save(THUMB / thumb_name, format="JPEG", quality=82, optimize=True)
            entries.append(
                {
                    "id": entry_id,
                    "title": f"{keyword}表情",
                    "keywords": [keyword, *(hint.get("aliases") or [])],
                    "source": "热梗图库",
                    "sourceUrl": item["imageUrl"],
                    "mime": mime,
                    "width": width,
                    "height": height,
                    "file": f"full/{full_name}",
                    "thumb": f"thumb/{thumb_name}",
                    "hot": keyword in hot_keywords and rank <= HOT_MAX_RANK,
                    "rank": rank,
                }
            )
    library = {
        "version": 1,
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "entries": entries,
    }
    LIBRARY_JSON.write_text(json.dumps(library, ensure_ascii=False, indent=2), encoding="utf-8")
    counts: dict[str, int] = {}
    for entry in entries:
        counts[entry["keywords"][0]] = counts.get(entry["keywords"][0], 0) + 1
    print(f"\n✓ 图库生成完成：{len(entries)} 张，{len(counts)} 个关键词")
    for keyword, count in counts.items():
        print(f"  {keyword}: {count}")
    print("library.json →", LIBRARY_JSON)


def fetch_missing() -> None:
    """只补关键：已有候选的关键词跳过，把新候选追加进 candidates.json。"""
    if not CANDIDATES_JSON.exists():
        raise SystemExit("没有 candidates.json，先跑 fetch")
    existing = json.loads(CANDIDATES_JSON.read_text(encoding="utf-8"))["candidates"]
    have = {item["keyword"] for item in existing}
    hints = [hint for hint in load_hints() if hint["keyword"] not in have]
    if not hints:
        print("所有关键词都已有候选图，无需补抓")
        return
    counter = max((int(item["id"][1:]) for item in existing), default=0)
    seen_sha = set()
    seen_hash: list[int] = []
    for item in existing:
        try:
            data = (CAND / item["file"]).read_bytes()
            seen_sha.add(hashlib.sha256(data).hexdigest())
            image = Image.open(CAND / item["file"])
            seen_hash.append(dhash(image))
        except Exception:
            continue
    added: list[dict] = []
    for hint in hints:
        keyword = hint["keyword"]
        classic = bool(hint.get("classic"))
        raw: list[dict] = []
        if classic:
            try:
                raw = doutula_search(keyword)
            except Exception as error:  # noqa: BLE001
                print(f"  ! {keyword} 抖图啦失败：{error}")
        try:
            raw = raw + bing_search(f"{keyword} 表情包")
        except Exception as error:  # noqa: BLE001
            print(f"  ! {keyword} 图片搜索失败：{error}")
        kept = 0
        for item in raw:
            if kept >= MAX_CANDIDATES_PER_KEYWORD:
                break
            try:
                data = http_get(item["imageUrl"], item["referer"])
            except Exception:
                continue
            mime = sniff_mime(data)
            if mime not in EXT_BY_MIME:
                continue
            sha = hashlib.sha256(data).hexdigest()
            if sha in seen_sha:
                continue
            try:
                image = Image.open(io.BytesIO(data))
                image.load()
            except Exception:
                continue
            width, height = image.size
            if min(width, height) < 180 or max(width, height) > 2000:
                continue
            if width / height < 0.55 or width / height > 1.8:
                continue
            if mime == "image/gif" and len(data) > 1_200_000:
                continue
            fingerprint = dhash(image)
            if any(hamming(fingerprint, other) <= 5 for other in seen_hash):
                continue
            counter += 1
            candidate_id = f"c{counter:04d}"
            path = CAND / f"{candidate_id}{EXT_BY_MIME[mime]}"
            path.write_bytes(data)
            added.append(
                {
                    "id": candidate_id,
                    "keyword": keyword,
                    "aliases": hint.get("aliases") or [],
                    "title": item["title"] or keyword,
                    "source": item["source"],
                    "imageUrl": item["imageUrl"],
                    "referer": item["referer"],
                    "file": path.name,
                    "mime": mime,
                    "width": width,
                    "height": height,
                    "bytes": len(data),
                }
            )
            seen_sha.add(sha)
            seen_hash.append(fingerprint)
            kept += 1
        print(f"{keyword}: 补 {kept} 张")
    all_items = existing + added
    CANDIDATES_JSON.write_text(
        json.dumps(
            {
                "generatedAt": datetime.now(timezone.utc).isoformat(),
                "candidates": all_items,
            },
            ensure_ascii=False,
            indent=2,
        ),
        encoding="utf-8",
    )
    print(f"\n✓ 新补 {len(added)} 张，共 {len(all_items)} 张候选")


def main() -> None:
    command = sys.argv[1] if len(sys.argv) > 1 else "fetch"
    OUT.mkdir(parents=True, exist_ok=True)
    if command == "fetch":
        fetch_candidates()
    elif command == "fetch-missing":
        fetch_missing()
    elif command == "sheets":
        build_sheets()
    elif command == "finalize":
        finalize()
    else:
        raise SystemExit(f"未知命令：{command}（fetch / sheets / finalize）")


if __name__ == "__main__":
    main()
