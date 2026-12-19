"""Downloads the app's fonts from Google Fonts into app/src/fonts so the app works offline.

Only the Latin and Tamil subsets are kept (the Japanese fonts ship hundreds of CJK chunks
we don't need). Re-run after changing FAMILIES:  python app/tools/fetch_fonts.py
"""
import pathlib
import re
import urllib.request

FAMILIES = (
    "family=Yuji+Syuku"
    "&family=Shippori+Mincho:wght@500;700"
    "&family=Zen+Kaku+Gothic+New:wght@400;500;700"
    "&family=Noto+Serif+Tamil:wght@500"
)
KEEP = {"latin", "latin-ext", "tamil"}
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36"

out = pathlib.Path(__file__).resolve().parents[1] / "src" / "fonts"
out.mkdir(parents=True, exist_ok=True)


def get(url):
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=30) as r:
        return r.read()


css = get(f"https://fonts.googleapis.com/css2?{FAMILIES}&display=swap").decode()
blocks = re.findall(r"/\*\s*([\w-]+)\s*\*/\s*(@font-face\s*{[^}]*})", css)
kept = []
total = 0
for subset, block in blocks:
    if subset not in KEEP:
        continue
    fam = re.search(r"font-family:\s*'([^']+)'", block).group(1)
    weight = re.search(r"font-weight:\s*(\d+)", block).group(1)
    url = re.search(r"url\((https://[^)]+\.woff2)\)", block).group(1)
    name = f"{fam.replace(' ', '')}-{weight}-{subset}.woff2"
    data = get(url)
    (out / name).write_bytes(data)
    total += len(data)
    kept.append(f"/* {subset} */\n" + block.replace(url, name))
(out / "fonts.css").write_text("\n".join(kept) + "\n", encoding="utf-8")
print(f"{len(kept)} font files, {total / 1024:.0f} KB -> {out}")
