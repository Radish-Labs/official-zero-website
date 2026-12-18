"""Verify the live ZERO revision and routes without submitting a real order."""
import json
import re
import sys
import time
from urllib.parse import urlencode
from urllib.request import Request, urlopen
from uuid import uuid4
from pathlib import Path
from xml.etree import ElementTree as ET

ORIGIN = "https://zerofoods.id"
REVISION = sys.argv[1]
if not re.fullmatch(r"[a-f0-9]{40}", REVISION):
    sys.exit("Expected a full Git commit SHA")


def fetch(path):
    req = Request(
        f"{ORIGIN}{path}?{urlencode({'zero_verify': uuid4().hex[:12]})}",
        headers={"Cache-Control": "no-cache", "User-Agent": "ZERO-Release-Check/1.0"},
    )
    with urlopen(req, timeout=12) as response:
        if response.status != 200 or not response.url.startswith(f"{ORIGIN}/"):
            raise ValueError(f"Unexpected response for {path}")
        return response.read().decode("utf-8")


def check():
    if json.loads(fetch("/zero-release.json")).get("revision") != REVISION:
        raise ValueError("Live build has a different revision")
    for path in ("/", "/zero-syrup/", "/zero-drops/", "/catalog/", "/articles/", "/zero-social/"):
        body = fetch(path)
        if not re.search(r'<link\s+rel="canonical"\s+href="' + re.escape(ORIGIN + path) + r'"', body):
            raise ValueError(f"Missing production canonical for {path}")
        # Guard against an app fallback or an empty, client-only article shell.
        if path == "/articles/" and ("Latest stories" not in body or not re.search(r'href="/articles/[^/]+/[^/]+/"', body)):
            raise ValueError("Articles did not render server-side")
    sitemap = fetch("/sitemap-articles.xml")
    if "<urlset" not in sitemap or "https://zerofoods.id/articles/" not in sitemap:
        raise ValueError("The dynamic articles sitemap is not working")
    videos = json.loads((Path(__file__).resolve().parent.parent / "data" / "zero-videos.json").read_text())["videos"]
    expected = {f'{ORIGIN}/videos/{v["id"]}/' for v in videos}
    if f"{ORIGIN}/sitemap-videos.xml" not in fetch("/sitemap.xml"):
        raise ValueError("The sitemap index does not reference the video sitemap")
    video_sitemap = fetch("/sitemap-videos.xml")
    root = ET.fromstring(video_sitemap)
    listed = [x.text for x in root.findall("./{*}url/{*}loc")]
    if set(listed) != expected or len(listed) != len(expected):
        raise ValueError("The live video sitemap does not match the released catalog")
    for video in (videos[0], videos[-1]):
        path = f'/videos/{video["id"]}/'
        html = fetch(path)
        if f'rel="canonical" href="{ORIGIN}{path}"' not in html or f'youtube-nocookie.com/embed/{video["id"]}' not in html:
            raise ValueError(f"Incomplete watch page at {path}")


for attempt in range(6):
    try:
        check()
        print("ZERO live revision, product pages and server-rendered articles verified.")
        break
    except (OSError, ValueError, ET.ParseError) as exc:
        if attempt == 5:
            sys.exit(f"Production verification failed: {exc}")
        time.sleep(10)
