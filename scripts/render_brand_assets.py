"""Regenerate the social card and ICO with .venv/bin/python, Chromium and Pillow."""

import io
import json
from pathlib import Path
from urllib.parse import urlsplit

from PIL import Image
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
PUBLIC = ROOT / "site/public"


def card_html(logo: str) -> str:
    results = json.loads((ROOT / "data/results.json").read_text())
    providers = json.loads((ROOT / "data/providers.json").read_text())["providers"]
    live = [p for p in results["providers"] if p["measurement_status"] == "live_measured"]
    multipliers = [p["multipliers"][key] for p in providers for key in ("js_render", "stealth_antibot")]
    largest = max(
        (row for p in live for row in p["page_results"] if row["passed"]),
        key=lambda row: row["md_tokens"],
    )
    items = json.loads((ROOT / "data/dataset.json").read_text())["items"]
    url = next(item["url"] for item in items if item["id"] == largest["item_id"])
    domain = urlsplit(url).hostname.removeprefix("www.")
    return f"""<!doctype html><meta charset="utf-8">
<style>
  * {{ box-sizing:border-box }}
  body {{ background:#0b1324; color:white; margin:0; padding:48px 62px;
          font:600 22px 'Noto Sans',sans-serif }}
  header {{ display:flex; align-items:center; gap:13px }}
  header svg {{ width:54px; margin-left:-6px }}
  strong {{ font:bold 36px 'Noto Sans Display',sans-serif; letter-spacing:-1.7px }}
  b {{ color:#67e8f9 }}
  code {{ border:1px solid #354b68; border-radius:8px; padding:7px 13px;
          color:#d7e6fa; font:19px 'DejaVu Sans Mono',monospace; margin-left:6px }}
  aside {{ display:flex; align-items:center; gap:11px; margin-left:auto; font-size:19px; color:#cbd9ec }}
  aside::before {{ content:''; width:10px; height:10px; border-radius:50%; background:#5eead4 }}
  h1 {{ font:bold 80px/1.055 'Noto Sans Display',sans-serif; letter-spacing:-3.7px; margin:42px 0 21px }}
  p {{ margin:0; color:#cedcef; font-size:25px; font-weight:500; letter-spacing:-.45px }}
  .art {{ position:absolute; top:104px; right:36px; width:320px }}
  footer {{ position:absolute; bottom:51px; left:62px; right:62px; display:grid;
            grid-template-columns:1fr 1.16fr 1fr; gap:18px }}
  article {{ background:#121f35; border:1px solid #344863; border-radius:16px;
             padding:21px 23px 24px; font-size:19px; color:#dce8f9; white-space:nowrap }}
  section {{ color:#67e8f9; font:bold 52px 'Noto Sans Display',sans-serif; letter-spacing:-2px;
             display:flex; align-items:center; justify-content:space-between; margin-bottom:6px }}
  small {{ font:16px 'DejaVu Sans Mono',monospace; letter-spacing:0; color:#a8c1df }}
</style>
<header>{logo}<strong>Crawl<b>Bench</b></strong><code>crawlbench.dev</code><aside>MIT Open Source</aside></header>
<h1>Know the real cost<br>of <b>web extraction.</b></h1>
<p>{results['dataset_items']}-URL Web-to-Markdown API Benchmark &amp; Hidden-Cost Calculator</p>
<svg class="art" viewBox="0 0 320 300" fill="none" stroke-linejoin="round">
  <defs>
    <pattern id="dots" width="16" height="16" patternUnits="userSpaceOnUse">
      <circle cx="8" cy="8" r="1.2" fill="#29405c"/>
    </pattern>
    <g id="sheet" stroke-width="2">
      <path d="M52 0 160 -56 268 0 160 56Z" fill="#133452"/>
      <path d="M52 0v13l108 56 108-56V0L160 56Z" fill="#10243e"/>
      <path d="M160 56v13"/>
    </g>
  </defs>
  <rect width="320" height="300" fill="url(#dots)"/>
  <path d="M52 104v102m216-102v102M160 33v241" stroke="#42869e" stroke-dasharray="4 5"/>
  <use href="#sheet" y="192" stroke="#287796"/>
  <use href="#sheet" y="147" stroke="#2fb9d5"/>
  <use href="#sheet" y="102" stroke="#67e8f9"/>
  <path d="M109 99l54-28M125 107l56-29M140 115l55-28M156 123l36-19"
        transform="translate(0 6)" stroke="#9af4ff" stroke-width="5" stroke-linecap="round"/>
</svg>
<footer>
  <article><section>{len(live)} / {len(providers)}</section>Providers Measured Live</article>
  <article><section>{min(multipliers):g}x – {max(multipliers):g}x</section>Audited JS / Stealth Multipliers</article>
  <article><section>{largest['md_tokens'] // 1000}k <small>{domain}</small></section>Token Outlier Caught</article>
</footer>"""


def main() -> None:
    logo = (PUBLIC / "favicon.svg").read_text()
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        page = browser.new_page(viewport={"width": 1200, "height": 630})
        page.set_content(card_html(logo))
        card = page.screenshot()
        if len(card) >= 120 * 1024:
            raise ValueError("Social card exceeds the 120 KiB budget")
        page.set_viewport_size({"width": 256, "height": 256})
        page.set_content(f"<style>body{{margin:0}}</style>{logo}")
        icon = Image.open(io.BytesIO(page.screenshot(omit_background=True)))
        icon.save(PUBLIC / "favicon.ico", sizes=[(16, 16), (32, 32)])
        (PUBLIC / "og-card.png").write_bytes(card)
        browser.close()


if __name__ == "__main__":
    main()
