# CrawlBench (`ai-web-bench-geo`) — Engineering & Agent Operating Charter

This repository powers **CrawlBench** (`https://crawlbench.dev` placeholder), a 100% open-source, reproducible third-party benchmark and hidden-cost GEO comparison site for AI Agent Web-to-Markdown APIs (Firecrawl, Apify, ScrapingBee, Bright Data, Jina Reader, Tavily, Scrapfly, and self-hosted Crawl4AI).

## Architecture & Directory Map
- `data/providers.json` — Single source of truth for verified provider pricing, plans, hidden JS/proxy/stealth credit multipliers, and affiliate config placeholders.
- `data/dataset.json` — Public, robots-friendly 20-URL benchmark suite spanning static docs, complex tables, code-heavy docs, JS/SPA sandboxes, and longform/multilingual pages.
- `data/results.json` — Latest structured benchmark results (live-measured providers + transparent `awaiting_api_key` status for unconfigured commercial keys).
- `data/history/` — Dated benchmark snapshots (`YYYY-MM-DD.json`) for longitudinal trend tracking.
- `data/samples/` — Truncated real Markdown output excerpts captured during live runs for side-by-side output quality diffs.
- `bench/` — Python 3.12 async benchmark engine, plugin adapters (`bench/adapters/`), deterministic 5-metric scoring (`bench/scoring.py`), cost model (`bench/cost_model.py`), validator (`bench/validate_data.py`), and `unittest` suite (`bench/tests/`).
- `site/` — Astro 5 pure static GEO-optimized web app (`output: 'static'`) targeting Cloudflare Pages (`$0/mo` hosting).
- `tasks/` — Roadmap (`ROADMAP.md`), scoped Codex work orders (`TASK-xxx.md`), and execution summaries (`tasks/logs/`).
- `scripts/` — Server automation helpers (`run-codex-task.sh`).
- `.github/workflows/` — Weekly automated benchmark refresh & deploy workflows.

## Non-Negotiable Engineering Rules (For All Agents)
1. **Zero Hallucinated Benchmark or Pricing Data**:
   - NEVER fabricate live latency, success rate, token count, fidelity score, or Markdown sample excerpts for any provider that was not actually executed against live URLs.
   - Any commercial provider without a live API key configured MUST be marked `measurement_status: "awaiting_api_key"` in `data/results.json` with `null` live metric fields — while still participating truthfully in the published-pricing & hidden-multiplier calculator using verified `data/providers.json`.
   - Every pricing tier and credit multiplier in `data/providers.json` MUST reflect verified official vendor docs with `pricing_verified_at` and source URLs.
2. **Budget Safety & Legal Crawling Only**:
   - Every adapter MUST respect `--max-requests-per-provider` budget caps so accidental runs never burn paid quotas.
   - Only crawl public, legally accessible, robots-friendly documentation pages and open scraping sandboxes (`quotes.toscrape.com`, `books.toscrape.com`, `scrapethissite.com`, Wikipedia, Python/MDN/Rust/Go/Astro official docs, etc.). Never target paywalled, authenticated, or CAPTCHA-gated sites.
3. **GEO-First Pure Static HTML**:
   - All leaderboard tables, `A vs B` comparison matrices, Answer-First 80-word lead verdicts, `/llms.txt`, `robots.txt`, `sitemap.xml`, and `Dataset`/`FAQPage` JSON-LD MUST render as pure static HTML at build time — never gated behind client-side JS fetch.
   - Explicitly allow `OAI-SearchBot`, `PerplexityBot`, `ClaudeBot`, `GPTBot`, and `Google-Extended` in `robots.txt`.
4. **Mandatory Verification Before Finishing Any Task**:
   - Run `python3 -m unittest discover -s bench/tests -v` (must exit 0).
   - Run `python3 bench/validate_data.py` (must exit 0).
   - Once `site/` exists, run `cd site && npm test && npm run build` (must exit 0 with zero TS/Astro errors).
5. **Git & Deployment Boundary**:
   - Do **NOT** run `git push`, restart unrelated `systemd` services.
   - Leave changes cleanly on disk so the orchestrating reviewer (Antigravity) can inspect `git diff`, verify live results, and commit/release.
   - Never commit `.env` files, real API keys, `.venv/`, or `node_modules/`.
