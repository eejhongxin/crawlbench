"""Submit CrawlBench's built sitemap as one IndexNow batch."""

import argparse
from http.client import HTTPException
import json
from pathlib import Path
import sys
from urllib.parse import urlsplit
from urllib.request import Request, urlopen
from xml.etree import ElementTree

DIST = Path(__file__).resolve().parents[1] / "site/dist"
HOST = "crawlbench.dev"
KEY = "c7b4e91a8f3d4206b5e1a9d04c8f2371"  # Public domain verification file.
ENDPOINT = "https://api.indexnow.org/indexnow"


def build_payload(dist: Path) -> dict:
    sitemap = ElementTree.parse(dist / "sitemap.xml")
    urls = [(loc.text or "").strip() for loc in sitemap.iterfind(".//{*}loc")]
    if not 1 <= len(urls) <= 10_000:
        raise ValueError(f"Expected 1 to 10,000 sitemap URLs, found {len(urls)}")
    for url in urls:
        parts = urlsplit(url)
        if parts.scheme != "https" or parts.netloc != HOST:
            raise ValueError(f"Unexpected sitemap origin for {url!r}")
    if (dist / f"{KEY}.txt").read_bytes() != f"{KEY}\n".encode():
        raise ValueError("Built IndexNow verification file does not match its name")
    return {
        "host": HOST,
        "key": KEY,
        "keyLocation": f"https://{HOST}/{KEY}.txt",
        "urlList": urls,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dry-run", action="store_true", help="Print all URLs without submitting")
    parser.add_argument("--strict", action="store_true", help="Fail on HTTP or network errors")
    args = parser.parse_args()
    payload = build_payload(DIST)
    urls = payload["urlList"]
    if args.dry_run:
        print(f"IndexNow dry run — {len(urls)} URLs")
        print(*urls, sep="\n")
        return 0

    request = Request(
        ENDPOINT,
        data=json.dumps(payload).encode(),
        headers={"Content-Type": "application/json; charset=utf-8"},
        method="POST",
    )
    try:
        with urlopen(request, timeout=15) as response:
            print(f"IndexNow returned HTTP {response.status} for {len(urls)} URLs")
    except (OSError, HTTPException) as error:
        print(f"IndexNow submission failed: {error}", file=sys.stderr)
        return 1 if args.strict else 0
    return 0


if __name__ == "__main__":
    sys.exit(main())
