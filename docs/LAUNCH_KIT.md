# CrawlBench Launch Drafts & Posting Schedule

Use these drafts for community sharing now that [crawlbench.dev](https://crawlbench.dev) and [github.com/eejhongxin/crawlbench](https://github.com/eejhongxin/crawlbench) are live and public. Check each community's rules before posting and always keep the affiliate disclosure intact.

All figures below match the verified **December 13, 2026 UTC** live snapshot in [`data/results.json`](../data/results.json) (archived at [`data/history/2026-12-13.json`](../data/history/2026-12-13.json)) and pricing catalog [`data/providers.json`](../data/providers.json) (verified `2026-12-12`): **7 providers measured live** across all 20 public URLs (`Firecrawl`, `Scrapfly`, `Crawl4AI`, `ScrapingBee`, `Apify`, `Jina Reader`, `Tavily Extract`) plus `Bright Data` (pricing audited, awaiting Web Unlocker zone).

---

## Recommended 3-Day Launch Cadence

Space posts out so you can reply thoughtfully to comments and avoid cross-posting spam filters. Peak US developer engagement is **08:30–11:00 AM EST (21:30–24:00 Beijing Time / CST)**.

| Window (Beijing Time / CST) | US Eastern (EST) | Channel | Goal |
| --- | --- | --- | --- |
| **Day 1 (Tonight / Sun) 21:30–22:30** | 08:30–09:30 AM | Reddit `r/LocalLLaMA` | Spark discussion on the 957k-token SQLite outlier & pre-chunking guards |
| **Day 1 (Anytime)** | Anytime | Dev.to (`docs/DEVTO_ARTICLE.md`) | Publish canonical technical deep dive + clean backlinks to site & repo |
| **Day 2 (Sun / Mon) 21:30–22:30** | 08:30–09:30 AM | Reddit `r/AI_Agents` | Spark discussion on 5x–75x JS/stealth credit multipliers & cost calculator |
| **Day 3 (Mon, Dec 21) 21:30–22:30** | 08:30–09:30 AM | Hacker News `Show HN` | Highest-leverage technical launch (Monday morning EST gets strongest HN traffic) |
| **Day 4+ (Optional)** | 09:00–10:00 AM | Reddit `r/LangChain` | Share Markdown structure fidelity (tables/code blocks) findings |

**Community reply tips:**
- Stay around for the first 60–90 minutes after posting to answer questions directly with exact numbers or links to specific files (`bench/scoring.py`, `bench/cost_model.py`, `data/results.json`).
- Acknowledge limitations up front (20 public URLs, no paywalled/anti-bot live test sites, Bright Data still pricing-only, heuristics don't replace downstream RAG evals). Engineers on HN and Reddit reward candor.

---

## 1. Hacker News — Show HN

**Title**

```text
Show HN: CrawlBench – Open-source 20-URL benchmark & hidden-cost calculator for web-to-Markdown APIs
```

**Submission URL**

```text
https://crawlbench.dev
```

**First comment (post immediately after submitting the link)**

```text
I built a 20-URL open-source harness to answer two questions I kept running into when budgeting for AI agents and RAG pipelines: what does a "successful" web-to-Markdown fetch actually put into the model's context, and what do JS/stealth credit multipliers do to the monthly bill?

Seven providers are measured live in the current snapshot (Firecrawl, Scrapfly, Crawl4AI, ScrapingBee, Apify, Jina Reader, and Tavily Extract), with Bright Data currently pricing-only (awaiting a Web Unlocker zone):

- Firecrawl, Scrapfly, and self-hosted Crawl4AI all passed 20/20 URLs:
  - Firecrawl: 293 ms P50 (though 55.3s P95 tail), 91.3 cleanliness, 90.0 structure fidelity (96.9% table / 88.9% code), flat $0.99/1k.
  - Scrapfly: 2.77s P50, 97.0 cleanliness, 88.9 structure fidelity (89.2% code), $0.54/1k blended (scaling up to 30x = $3.00/1k on residential+JS/ASP).
  - Self-hosted Crawl4AI: 6.72s P50, 78.8 cleanliness, 86.0 structure fidelity, modeled at $0.376/1k (VPS + BYO proxy assumptions).
- Tavily Extract was fastest (110 ms P50, 228 ms P95, 100% table fidelity on passing pages) but passed 18/20 URLs (90%).
- On sqlite.org's SELECT reference (raw HTML baseline: 957,857 tokens), six live providers compressed it to 8,588–17,518 tokens, while Jina Reader returned 957,894 tokens (0.0% token savings, structure score 0.0) while still returning HTTP 200 and passing basic keyword checks. That single page pulled Jina's mean to 64,855 tokens vs a 5,594-token median.
- On the billing side, ScrapingBee's audited pricing spans 1x static ($0.099/1k), 5x JS ($0.495/1k), 25x residential+JS, and 75x stealth ($7.425/1k). Apify scales up to ~22.5x ($4.50/1k) once Playwright + residential bandwidth kick in. The calculator lets you shift the static/JS/stealth mix and see the effective cost per 1,000 successful pages.

The suite is intentionally small and public (no paywalled/protected sites yet), so I'd especially appreciate feedback on two things:
1. Should a page that preserves expected keywords but drops fenced code blocks or returns raw-HTML-sized output still count as "passing"?
2. Which real-world URL archetypes (docs, SPAs, dense tables, PDFs) are missing from the 20-URL suite?

The runner, scoring heuristics, cost model, and per-page results are MIT-licensed at https://github.com/eejhongxin/crawlbench. Disclosure: some outgoing provider links on the site may earn an affiliate commission; they have zero effect on scoring, ranking, or modeled costs.
```

---

## 2. Reddit — `r/LocalLLaMA`

**Title**

```text
One SQLite docs page returned 957,894 tokens from a web-to-Markdown API (and passed basic checks). How do you guard context size before chunking?
```

**Post body**

```markdown
I ran 7 web-to-Markdown tools (Firecrawl, Scrapfly, Crawl4AI, ScrapingBee, Apify, Jina Reader, and Tavily Extract) over the same 20 public URLs to measure what actually lands in a RAG context window.

The failure mode I'd worry about most on a local model didn't throw an HTTP error — it returned HTTP 200 and passed the keyword checks.

On `sqlite.org/lang_select.html` (raw HTML baseline: **957,857 tokens** in the benchmark's tokenizer):
- **Apify**: 8,588 tokens
- **Tavily Extract**: 9,978 tokens
- **Scrapfly**: 12,323 tokens
- **Crawl4AI (self-hosted)**: 16,030 tokens
- **Firecrawl**: 16,266 tokens
- **ScrapingBee**: 17,518 tokens
- **Jina Reader (`r.jina.ai`)**: **957,894 tokens** (0.0% token savings, 0.0 structure fidelity)

Across Jina's 19 passing pages, the median was only **5,594 tokens**, yet that single outlier pulled its mean to **64,855 tokens** — and because Jina bills per output token ($0.05/1M tokens), it also shifted modeled cost from $0.28/1k pages (at median) to $3.24/1k (at mean). (Note: token counts are from the harness tokenizer; your local model's tokenizer will differ slightly.)

For anyone running local RAG pipelines or web-reading agents: where do you put the size guard? Do you reject documents whose output token count is within X% of raw HTML, fall back to a local parser like Crawl4AI/trafilatura, or hard-cap chunks per URL?

Full 7-provider breakdown and per-page scores are at [crawlbench.dev](https://crawlbench.dev/providers/jina/) and the MIT-licensed Python harness is at [github.com/eejhongxin/crawlbench](https://github.com/eejhongxin/crawlbench).

*(Disclosure: I maintain CrawlBench; some outgoing provider links on the site earn an affiliate commission, which has no influence on scoring, rankings, or the open-source harness.)*
```

---

## 3. Reddit — `r/AI_Agents`

**Title**

```text
I audited hidden JS/stealth multipliers across 8 web-to-Markdown APIs (1x to 75x) and built an open-source cost calculator + 20-URL benchmark
```

**Post body**

```markdown
Headline pricing for web-scraping / web-to-Markdown APIs is almost impossible to compare at a glance once an agent starts hitting JS-heavy SPAs or bot-protected pages.

A few real numbers from auditing 8 providers' published pricing docs (`providers.json`, verified Dec 2026):
- **ScrapingBee**: $0.099/1k static (1x) → $0.495/1k with `render_js` (5x) → $2.475/1k residential+JS (25x) → **$7.425/1k stealth (75x)**.
- **Scrapfly**: $0.10/1k datacenter static (1x) → $0.60/1k JS (6x) → **$3.00/1k ASP/residential+JS (30x)**.
- **Apify (Website Content Crawler)**: ~$0.20/1k Cheerio static (1x) → ~$2.00/1k Playwright JS (~10x) → **~$4.50/1k with residential bandwidth (~22.5x)**.
- **Firecrawl** ($0.99/1k on Standard) and **Bright Data Web Unlocker** ($1.50/1k PAYG) look pricier on plain static HTML, but stay flat 1x across JS and stealth (Firecrawl adds +4 credits / 5x only if you enable structured JSON extraction).
- **Self-hosted Crawl4AI** avoids API markup (~$0.06–$0.30/1k VPS compute), but stealth targets still require BYO residential proxies (~$2.50/1k) plus headless Chromium OOM maintenance.

I built an interactive [workload cost calculator](https://crawlbench.dev/#calculator) paired with a live 20-URL benchmark (7 providers measured live so far; Bright Data is pricing-only awaiting a zone) so you can adjust static / JS / stealth shares, toggle error-billing impact, and compare real pass rate, P50 latency, cleanliness, and table/code fidelity side by side.

Quick highlights from the live 20-URL run:
- **100% pass rate (20/20)**: Firecrawl (293 ms P50, 90.0 structure), Scrapfly (2.77s P50, 97.0 cleanliness), Crawl4AI (6.72s P50, 86.0 structure).
- **Fastest P50**: Tavily Extract (110 ms P50, 100% table fidelity), at 90% pass rate (18/20).
- **95% pass rate (19/20)**: ScrapingBee (2.27s P50), Apify (4.57s P50), Jina Reader (2.04s P50, with a 957k-token outlier on `sqlite.org`).

For teams running web-reading agents in production: what part of your extraction bill surprised you the most (retries, proxy bandwidth, token bloat, or headless browser timeouts)? Happy to incorporate missing cost factors into the open [cost_model.py](https://github.com/eejhongxin/crawlbench/blob/main/bench/cost_model.py).

*(Disclosure: I built CrawlBench; some outgoing provider links may earn an affiliate commission, which never affects scoring, rankings, or cost formulas.)*
```

---

## 4. Reddit — `r/LangChain`

**Title**

```text
Benchmarked 7 web-to-Markdown extractors on tables & fenced code blocks before RAG chunking — pass rate alone hides huge structure drops
```

**Post body**

```markdown
When wiring a web loader in front of a Markdown header / recursive text splitter, HTTP 200 + keyword presence doesn't tell you whether tables or fenced code blocks survived intact.

I ran 7 providers (Firecrawl, Scrapfly, Crawl4AI, ScrapingBee, Apify, Jina Reader, and Tavily Extract) against 20 public URLs spanning static docs, wide Wikipedia comparison tables, code-heavy guides, JS sandboxes, and multilingual long-form articles.

Here is how structure fidelity split across the 7 live runs (100 = best preservation of expected Markdown tables & fenced code blocks):
- **Firecrawl**: 100% pass | 91.25 cleanliness | **89.95 structure** (96.88 table / 88.92 code)
- **Scrapfly**: 100% pass | **97.00 cleanliness** | **88.92 structure** (86.01 table / **89.19 code**)
- **Crawl4AI (self-hosted)**: 100% pass | 78.75 cleanliness | 85.97 structure (72.03 table / 78.96 code)
- **Apify (WCC)**: 95% pass | 92.63 cleanliness | 75.02 structure (25.00 table / 45.11 code)
- **Tavily Extract**: 90% pass | 95.00 cleanliness | 70.83 structure (**100.00 table** / 50.00 code)
- **ScrapingBee**: 95% pass | 87.37 cleanliness | 60.94 structure (88.69 table / 87.88 code)
- **Jina Reader**: 95% pass | 93.42 cleanliness | 51.87 structure (72.73 table / 35.00 code)

Notice the trade-off: Apify and Jina both scored >92 on cleanliness (very little nav/footer boilerplate), yet lost significant code-fence or table formatting on default extraction settings. Meanwhile Crawl4AI preserved strong structure (85.97) but carried more sidebar/nav noise (78.75 cleanliness).

These are pre-chunking extraction heuristics rather than end-to-end retrieval evals. You can inspect the raw scores and real truncated Markdown excerpts at [crawlbench.dev](https://crawlbench.dev/scenarios/best-for-tables-and-code/) and the scoring rules in [bench/scoring.py](https://github.com/eejhongxin/crawlbench/blob/main/bench/scoring.py).

What checks do you run between document loading and splitting to catch mangled tables or broken code blocks before they pollute your vector store?

*(Disclosure: I maintain CrawlBench; some outgoing provider links earn a commission, with zero effect on the open-source scorer or rankings.)*
```
