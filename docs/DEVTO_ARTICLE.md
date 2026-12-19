---
title: "I Benchmarked 7 Web-to-Markdown APIs on 20 Public URLs: One Page Returned 957,894 Tokens, and Hidden Multipliers Hit 75x"
published: true
description: "An open-source, reproducible benchmark of Firecrawl, Scrapfly, Crawl4AI, ScrapingBee, Apify, Jina Reader, and Tavily Extract measuring pass rate, latency, Markdown structure fidelity, token overhead, and JS/stealth billing multipliers."
tags: ai, llm, webscraping, python
canonical_url: https://crawlbench.dev/
---

When you connect an AI agent or RAG pipeline to the live web, two failure modes quietly blow up your budget long before anyone notices:

1. **Silent token bloat:** A page returns HTTP `200`, passes basic text checks, and dumps nearly a million tokens of raw HTML into your context window or embedding pipeline.
2. **Hidden credit multipliers:** A provider advertises `$0.099` per 1,000 pages, yet enabling JavaScript rendering (`5x`), residential proxies (`25x`), or stealth anti-bot mode (`75x`) multiplies the real monthly bill by an order of magnitude.

To measure both effects with reproducible code instead of marketing tables, I built **[CrawlBench](https://crawlbench.dev/)** — an MIT-licensed 20-URL Python benchmark harness and workload cost calculator covering 8 web-to-Markdown providers.

*Disclosure: I maintain CrawlBench. Some outgoing provider links on [crawlbench.dev](https://crawlbench.dev/) earn an affiliate commission; they have zero effect on the open-source benchmark harness, scoring formulas, or cost model.*

---

## The 20-URL Benchmark Suite

Every provider runs against the exact same 20 public URLs ([`data/dataset.json`](https://github.com/eejhongxin/crawlbench/blob/main/data/dataset.json)), split evenly into five categories (4 URLs each):

- **Static technical docs:** Python `asyncio`, MDN Fetch API, SQLite `SELECT`, FastAPI tutorial
- **Complex HTML tables:** Dense multi-column Wikipedia comparison tables (web browsers, programming languages, RDBMS, Linux distributions)
- **Code-heavy guides:** Effective Go, Rust Ownership, Astro Getting Started, React Learn
- **JavaScript-rendered pages:** Dynamic DOM / pagination / infinite scroll sandboxes
- **Long-form & multilingual:** Paul Graham essay plus Chinese and Japanese Wikipedia articles

Each response is scored deterministically in [`bench/scoring.py`](https://github.com/eejhongxin/crawlbench/blob/main/bench/scoring.py) on:
- **Pass rate:** HTTP 2xx + minimum word count + expected domain keyword hit ratio (`>= 0.60`)
- **Latency:** P50 and P95 response time (ms)
- **Cleanliness (0–100):** Penalizes leftover nav bars, cookie banners, footer boilerplate, and raw HTML tags
- **Structure fidelity (0–100):** Measures whether expected Markdown pipe tables (`table_fidelity`) and fenced code blocks (`code_fidelity`) survive conversion
- **Token savings (%):** Markdown tokens vs. the cached raw HTML baseline

---

## Live 7-Provider Results (December 13, 2026 UTC)

Seven providers are measured live across all 20 URLs in [`data/results.json`](https://github.com/eejhongxin/crawlbench/blob/main/data/results.json) (archived at [`data/history/2026-12-13.json`](https://github.com/eejhongxin/crawlbench/blob/main/data/history/2026-12-13.json)). Bright Data is currently pricing-only (`awaiting_api_key` pending a Web Unlocker zone), so its live metric columns remain blank.

| Provider | Pass | P50 (ms) | P95 (ms) | Cleanliness | Structure | Table | Code | Median tokens | Mean tokens | Blended / 1k* |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| **Firecrawl** | 100% | 293.19 | 55,303.44 | 91.25 | **89.95** | 96.88 | 88.92 | 7,545.5 | 18,428.15 | $0.990 |
| **Scrapfly** | 100% | 2,774.02 | 5,256.27 | **97.00** | 88.92 | 86.01 | **89.19** | 10,480.0 | 23,106.80 | $0.540 |
| **Crawl4AI** *(Self-Hosted)* | 100% | 6,718.11 | 14,777.96 | 78.75 | 85.97 | 72.03 | 78.96 | 10,870.5 | 24,283.85 | $0.376 |
| **ScrapingBee** | 95% | 2,274.48 | 11,920.20 | 87.37 | 60.94 | 88.69 | 87.88 | 7,705.0 | 19,685.95 | $0.950 |
| **Apify (WCC)** | 95% | 4,572.35 | 15,157.63 | 92.63 | 75.02 | 25.00 | 45.11 | 6,772.0 | 12,255.37 | $1.232 |
| **Jina Reader** | 95% | 2,043.68 | 6,456.94 | 93.42 | 51.87 | 72.73 | 35.00 | **5,594.0** | 64,854.95 | $3.243† |
| **Tavily Extract** | 90% | **109.98** | **227.92** | 95.00 | 70.83 | **100.00** | 50.00 | 8,603.0 | 10,369.33 | $1.867 |
| **Bright Data** *(Pricing only)* | — | — | — | — | — | — | — | — | — | $1.500 |

*\*Modeled effective USD per 1,000 successful pages on a balanced workload (100,000 attempted pages/month: 60% static, 30% JS-rendered, 10% stealth) using audited reference plans, HTTP-error billing rules, and observed pass rates where measured. Excludes free tiers, plan minimums, and downstream LLM inference.*  
*†Jina Reader bills strictly by output tokens ($0.05 / 1M tokens). Its modeled cost is **$3.243/1k** using the observed mean (64,855 tokens) vs. **$0.280/1k** using the median (5,594 tokens).*

---

## Finding 1: How One SQLite Page Returned 957,894 Tokens (and Passed)

The most surprising result in the entire dataset happened on [`sqlite.org/lang_select.html`](https://www.sqlite.org/lang_select.html) (`sqlite-select`), whose raw HTML baseline measured **957,857 tokens**:

| Provider | Output tokens on `sqlite-select` | Reduction vs. Raw HTML | Structure fidelity |
| --- | ---: | ---: | ---: |
| Apify (WCC) | 8,588 | 99.1% | 50.0 |
| Tavily Extract | 9,978 | 99.0% | 87.5 |
| Scrapfly | 12,323 | 98.7% | 87.5 |
| Crawl4AI | 16,030 | 98.3% | 87.5 |
| Firecrawl | 16,266 | 98.3% | 87.5 |
| ScrapingBee | 17,518 | 98.2% | 80.0 |
| **Jina Reader** | **957,894** | **0.0%** | **0.0** |

Six providers compressed the page by more than 98% down to 8.5k–17.5k tokens. Jina Reader returned **957,894 tokens** — slightly *more* than the raw HTML baseline — while returning HTTP `200` and containing every expected keyword (`SELECT`, `FROM`, `WHERE`).

Because the benchmark's pass gate checks HTTP status, minimum word count, and keyword presence, `sqlite-select` **passed**. Yet its `structure_fidelity` collapsed to `0.0`, and that single page dragged Jina's mean output from a very compact **5,594-token median** up to **64,854.95 tokens** (an 11.6x jump).

**Practical takeaway for RAG pipelines:** Never gate web ingestion solely on `status_code == 200` and minimum length. Add a sanity ceiling comparing extracted tokens against raw HTML size (or an absolute per-URL cap) before sending documents to your chunker, embedding model, or LLM context window.

---

## Finding 2: Cleanliness vs. Structure Fidelity Is a Real Trade-Off

If you feed Markdown into a header-aware or code-aware RAG splitter, look closely at both **cleanliness** (low boilerplate) and **structure fidelity** (intact pipe tables and fenced code blocks):

- **Firecrawl** (89.95 structure, 96.88 table, 88.92 code) and **Scrapfly** (88.92 structure, 97.00 cleanliness, 89.19 code) preserved tables and code blocks most consistently across all 20 URLs.
- **Tavily Extract** delivered the fastest median and tail latency in the suite (`109.98 ms` P50, `227.92 ms` P95) and hit `100.00` table fidelity on passing pages, though it missed 2 of 20 pages (`quotes-js-page2` and `books-toscrape-p1`).
- **Firecrawl's tail latency matters for synchronous agents:** while its median was `293.19 ms`, its P95 reached `55.3s` (`55,303 ms`). Always set explicit tool timeouts or run async queues.
- **Apify** (`92.63` cleanliness) and **Jina Reader** (`93.42` cleanliness) stripped navigation clutter very aggressively, but on default settings dropped far more table formatting (`25.00` for Apify) and fenced code blocks (`35.00` for Jina, `45.11` for Apify).
- **Crawl4AI** passed 20/20 locally with strong structure fidelity (`85.97`), trading slower headless browser speed (`6.72s` P50) and more retained sidebar/nav text (`78.75` cleanliness) for zero API markup.

You can compare provider pairs directly (for example, [Firecrawl vs. Scrapfly](https://crawlbench.dev/compare/firecrawl-vs-scrapfly/) or [Crawl4AI vs. Firecrawl](https://crawlbench.dev/compare/crawl4ai-vs-firecrawl/)) and inspect real truncated Markdown outputs on each provider page.

---

## Finding 3: Hidden Credit Multipliers Can Swing Your Bill by 75x

Many pricing pages highlight the cheapest static-HTML credit tier. Once your agent hits React/Next.js SPAs or Cloudflare-protected sites, credit multipliers dominate the real cost:

| Provider | Reference plan | Static / 1k | JS render / 1k | Stealth / anti-bot / 1k | Max multiplier | Bills on HTTP errors? |
| --- | --- | ---: | ---: | ---: | ---: | --- |
| **ScrapingBee** | Startup ($99 / 1M credits) | $0.099 | $0.495 *(5x)* | **$7.425** *(75x)* | **75x** | No |
| **Scrapfly** | Pro ($100 / 1M credits) | $0.100 | $0.600 *(6x)* | **$3.000** *(30x)* | **30x** | No |
| **Apify (WCC)** | Starter ($49 / 245 CU) | $0.200 | $2.000 *(10x)* | **$4.500** *(22.5x)* | **22.5x** | Yes |
| **Crawl4AI** *(Self-Hosted)* | $12/mo VPS + BYO proxy | $0.060 | $0.300 *(5x)* | **$2.500** *(41.67x)* | **41.67x** | Yes (compute) |
| **Tavily Extract** | Bootstrap ($100 / 15k credits) | $1.333 | $2.667 *(2x)* | $2.667 *(2x)* | **2x** | No |
| **Firecrawl** | Standard ($99 / 100k credits) | $0.990 | $0.990 *(1x)* | **$0.990** *(1x)* | **5x** *(JSON addon)* | Yes |
| **Bright Data** | Web Unlocker PAYG | $1.500 | $1.500 *(1x)* | **$1.500** *(1x)* | **1x** | No |
| **Jina Reader** | Prototype ($50 / 1B tokens) | $0.225* | $0.225* | $0.225* | **40x** *(OCR/VLM)* | No |

*\*Jina's base quote assumes 4,500 tokens/page at $0.05/1M tokens.*

Notice the crossover point:
- For **static-heavy documentation crawls**, ScrapingBee (`$0.099/1k`), Scrapfly (`$0.100/1k`), Jina (`~$0.28/1k` median), and self-hosted Crawl4AI (`$0.060/1k` compute) are dramatically cheaper than flat-rate APIs.
- For **JS + anti-bot stealth workloads**, flat-rate pricing like Firecrawl (`$0.99/1k`) and Bright Data (`$1.50/1k` PAYG) stays predictable, while 30x–75x credit multipliers quickly surpass them.

You can plug your own monthly page volume and static/JS/stealth mix into the interactive **[CrawlBench Cost Calculator](https://crawlbench.dev/#calculator)**.

---

## Reproduce It Yourself in 3 Commands

Everything — the Python runner, all 8 provider adapters, deterministic scorer, cost model, and historical JSON snapshots — is open source under MIT at **[github.com/eejhongxin/crawlbench](https://github.com/eejhongxin/crawlbench)**.

You can reproduce the zero-key baseline (`jina` anonymous + local `crawl4ai`) right now:

```bash
git clone https://github.com/eejhongxin/crawlbench.git
cd crawlbench
python3.12 -m venv .venv && source .venv/bin/activate
python -m pip install -r bench/requirements.txt
python -m playwright install chromium-headless-shell --with-deps

CRAWL4AI_NO_CLOUD_NOTICE=1 python -m bench.runner \
  --providers jina,crawl4ai --limit 20 --max-requests-per-provider 25 \
  --merge --save-samples --save-history --output data/results.json
python bench/validate_data.py
```

If you have API keys for Firecrawl, ScrapingBee, Apify, Tavily, Scrapfly, or Bright Data, export them (see `.env.example`) and run `--providers all-configured --limit 5` to test with a strict request cap before running the full 20 URLs.

---

## Limitations & What's Next

- **Small public corpus:** 20 public URLs cannot represent every site, auth wall, or anti-bot system (and Bright Data still needs a live Web Unlocker run).
- **Pre-chunking heuristics:** Cleanliness and structure fidelity measure Markdown quality, not downstream RAG answer accuracy.

I'd love feedback from anyone running web extraction in production:
1. Should raw-HTML-sized responses (like `sqlite-select` at 0% token savings) automatically fail extraction checks?
2. What real-world page types (PDFs, React docs, e-commerce tables, multi-page crawls) should go into v2 of the dataset?

- **Live Leaderboard & Cost Calculator:** [https://crawlbench.dev/](https://crawlbench.dev/)
- **Methodology & Scoring Spec:** [https://crawlbench.dev/methodology/](https://crawlbench.dev/methodology/)
- **GitHub Repository (MIT):** [https://github.com/eejhongxin/crawlbench](https://github.com/eejhongxin/crawlbench)
