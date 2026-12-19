# CrawlBench

[Explore the benchmark](https://crawlbench.dev) · [Cost calculator](https://crawlbench.dev/#calculator) · [Methodology](https://crawlbench.dev/methodology/) · [Source](https://github.com/eejhongxin/crawlbench)

CrawlBench is an open-source benchmark for web-to-Markdown tools used by AI agents. Run the same 20 public URLs through different providers, inspect the Markdown, and estimate the cost per 1,000 successful pages.

Two things can break a page budget. First, a JavaScript or stealth request can cost **5x–75x** the advertised static rate. ScrapingBee's audited rates span $0.099 per 1,000 static pages to $7.425 for stealth. Second, a page can pass extraction and still return enough tokens to overwhelm an agent's context window. The SQLite result below is an example.

## Launch snapshot

The [archived run](data/history/2026-12-13.json) was updated on **December 13, 2026 UTC** with **7 providers measured live** across all 20 public URLs (only Bright Data awaits a Web Unlocker zone). The [pricing catalog](data/providers.json) records the vendor audit date and links to each vendor's sources. See [results.json](data/results.json) for the latest run and per-URL scores.

| Provider | Evidence | Pass | P50 (ms) | Cleanliness | Structure fidelity | Median tokens | Mean tokens | Modeled USD / 1k successful pages |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Firecrawl | Live measured | 100% | 293.19 | 91.25 | 89.95 | 7,545.5 | 18,428.15 | $0.99 |
| Scrapfly | Live measured | 100% | 2,774.02 | 97.00 | 88.92 | 10,480 | 23,106.80 | $0.54 |
| Crawl4AI | Live measured | 100% | 6,718.11 | 78.75 | 85.97 | 10,870.5 | 24,283.85 | $0.376 |
| ScrapingBee | Live measured | 95% | 2,274.48 | 87.37 | 60.94 | 7,705 | 19,685.95 | $0.9504 |
| Apify | Live measured | 95% | 4,572.35 | 92.63 | 75.02 | 6,772 | 12,255.37 | $1.231579 |
| Jina Reader | Live measured | 95% | 2,043.68 | 93.42 | 51.87 | 5,594 | 64,854.95 | $3.24275 |
| Tavily Extract | Live measured | 90% | 109.98 | 95.00 | 70.83 | 8,603 | 10,369.33 | $1.866667 |
| Bright Data | Pricing Audited · API Key Pending | — | — | — | — | — | — | $1.5 |

**Why the mean matters.** Jina Reader passed 19 of 20 pages with a 2.04s P50. Its median output was 5,594 tokens and its mean rounded to 64,855. On [SQLite's SELECT reference](https://www.sqlite.org/lang_select.html), Jina returned **957,894 tokens** against a raw HTML baseline of **957,857**. That looks like a raw-HTML fallback. The counts establish 0.0% token savings, while the cause remains uncertain. Crawl4AI returned 16,030 tokens on the same page. Inspect `sqlite-select` in the archived run.

**How to read the table.** Pass rate covers all attempts. Latency, quality and token summaries here use passing pages. A dash means no measurement was made. Bright Data currently has `measurement_status: "awaiting_api_key"` and null live metrics. A small public dataset cannot predict performance on every site.

**How to read the costs.** The [model](bench/cost_model.py) prices 100,000 attempted pages per month at 60% static, 30% JavaScript and 10% stealth. It accounts for HTTP-error billing, uses observed success rates where available and assumes full success for pricing-only rows. Jina's estimate uses the rounded mean output size. The calculator also lets you try the median. Crawl4AI includes estimated server and proxy costs. Plan minimums, free credits, discounts and downstream LLM inference are excluded.

## Reproduce in three steps

Use Python 3.12, a current Node.js 22 release with native TypeScript support, and npm. To inspect the published snapshot without making any benchmark requests, clone the repository and skip step 2.

### 1. Clone the repository

```bash
git clone https://github.com/eejhongxin/crawlbench.git
cd crawlbench
```

### 2. Run the public dataset

This step contacts the public URLs and writes local results, samples and a dated snapshot. Jina supports anonymous access and Crawl4AI runs locally. Results can vary with page edits, network conditions and hardware.

```bash
python3.12 -m venv .venv
source .venv/bin/activate
python -m pip install -r bench/requirements.txt
python -m playwright install chromium-headless-shell --with-deps
CRAWL4AI_NO_CLOUD_NOTICE=1 python -m bench.runner \
  --providers jina,crawl4ai --limit 20 --max-requests-per-provider 25 \
  --merge --save-samples --save-history --output data/results.json
python bench/validate_data.py
```

`--limit` bounds the number of dataset URLs per provider. `--max-requests-per-provider` also counts retries. `--merge` preserves earlier measurements for providers outside the run. Check `run_at` and `pages_tested` on each row when comparing partial runs.

### 3. Build and check the static site

```bash
cd site
npm ci --no-audit --no-fund
npm run build
npm test
```

`npm run build` runs `astro build` and writes `site/dist/`. Run `npm run preview` from `site/` to browse it locally. From the repository root, `./deploy.sh` repeats the Python checks, build and site tests using installed dependencies and the data on disk.

## Optional API keys

From the repository root, copy [`.env.example`](.env.example) to `.env` and fill in only the credentials you intend to use. Keep it local. The runner reads exported environment variables, so load your own file in Bash before a run.

```bash
set -a
source .env
set +a
python -m bench.runner --providers all-configured --limit 1 \
  --max-requests-per-provider 1 --no-save-history --output /tmp/crawlbench-check.json
```

This small check can consume credits for **every configured provider**. Select a single slug to narrow it. Check free balances and spending limits before increasing the request cap. Bright Data requires both `BRIGHTDATA_API_KEY` and `BRIGHTDATA_ZONE`.

## Repository map

| Path | What to inspect |
| --- | --- |
| [data/dataset.json](data/dataset.json) | Public docs, complex tables, code, JavaScript sandboxes and multilingual long-form pages |
| [data/providers.json](data/providers.json) | Source URLs, reference plans, billing rules and multipliers |
| [data/results.json](data/results.json), [history](data/history/), [samples](data/samples/) | Latest measurements, dated runs and truncated real output |
| [bench/](bench/) | Python adapters, request budgets, scoring, cost model, validation and tests |
| [site/](site/) | Astro static pages, comparisons, calculator, crawler files and Pages headers |
| [.github/workflows/](.github/workflows/) | Pull request checks and Monday 03:00 UTC refreshes on `main` |
| [docs/](docs/) | [Deployment and affiliate setup](docs/AFFILIATE_PLAYBOOK.md) and [launch drafts](docs/LAUNCH_KIT.md) |

Cloudflare Pages builds from `site/` and publishes `dist/`. `SITE_URL` defaults to `https://crawlbench.dev`. Set it to your production origin when moving domains. The weekly workflow validates the refreshed data and tests the static build before syncing changed results to `main`.

## Disclosure and license

Some provider links may earn CrawlBench a commission. Partner URLs are optional, marked `rel="sponsored noopener noreferrer"` when enabled, and have no influence on scoring, ranking or modeled costs. The source code is available under the [MIT License](LICENSE). Third-party Markdown excerpts belong to their respective authors.
