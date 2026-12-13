# CrawlBench launch drafts

Use these after the [site](https://crawlbench.dev) and [repository](https://github.com/eejhongxin/crawlbench) are public. Open both while signed out. Check each community's posting rules and keep the disclosure with the post.

The figures below describe the [launch snapshot](../data/history/2026-12-13.json), updated December 13, 2026 UTC (7 providers measured live: Firecrawl, Scrapfly, Apify, ScrapingBee, Jina Reader, Tavily Extract, and Crawl4AI; Bright Data pricing-only). The [provider catalog](../data/providers.json) supplies the pricing assumptions. If [results.json](../data/results.json) has moved on, keep the historical framing or update the figures together.

## Show HN

**Title**

Show HN: CrawlBench – Open-source 20-URL benchmark & hidden-cost calculator for web-to-Markdown APIs

**Submission URL**

https://crawlbench.dev

**First comment**

I built a 20-URL open-source harness to answer two questions I kept running into when budgeting for AI agents: what does a successful fetch actually put into the model's context, and what do JS/stealth credit multipliers do to the monthly bill?

Seven providers are measured live in the current run (Firecrawl, Scrapfly, Crawl4AI, ScrapingBee, Apify, Jina Reader, and Tavily Extract), with Bright Data currently pricing-only:

- Firecrawl, Scrapfly, and self-hosted Crawl4AI all passed 20/20 URLs (Firecrawl: 293 ms P50, 90.0 structure fidelity at flat $0.99/1k; Scrapfly: 97.0 cleanliness, 88.9 structure fidelity at $0.54/1k blended; Crawl4AI: 6.72s P50, 86.0 structure fidelity at modeled $0.376/1k).
- Tavily Extract was fastest (110 ms P50, 95.0 cleanliness, 100% table fidelity) but passed 90% of the suite.
- On sqlite.org's SELECT reference, Jina Reader returned 957,894 tokens against a raw HTML baseline of 957,857 (0.0% token savings, pulling its mean to 64,855 vs 5,594 median), while Crawl4AI returned 16,030 tokens.
- On the billing side, ScrapingBee's audited pricing scales from 1x static ($0.099/1k) to 5x JS and 75x stealth ($7.425/1k), and Scrapfly scales up to 30x ($3.00/1k) on residential+JS/ASP. The calculator lets you adjust the static/JS/stealth mix and see the real bill.

The dataset is small, so I'd especially like feedback on the scoring heuristics—should a page that preserves expected keywords but drops fenced code blocks or tables still count as passing?

The runner, scoring code, and per-page results are at https://github.com/eejhongxin/crawlbench. Some outgoing provider links may earn a commission; they don't affect scoring or rankings.

## Reddit

### r/LocalLLaMA

**Title**

One SQLite page returned 957,894 tokens to a Markdown reader. How do you limit input before chunking?

**Post**

I ran Jina Reader and self-hosted Crawl4AI over the same 20 public URLs. The input I'd worry about most on a local model passed the extraction checks.

On the SQLite SELECT reference, the raw HTML measured 957,857 tokens. Jina's output measured 957,894 and Crawl4AI's measured 16,030. Across Jina's passing pages, the median was 5,594 tokens and the mean was 64,854.95. These are the benchmark's token counts. Your model's tokenizer can give different values.

I put the [per-page scores](https://crawlbench.dev/providers/jina/) and [Python harness](https://github.com/eejhongxin/crawlbench) online. I'm curious where people put a size check in a local RAG pipeline. Do you reject documents close to raw HTML size, re-extract them, or cap the number of chunks per source?

I maintain CrawlBench. Some provider links may earn a commission, which has no effect on the scores.

### r/AI_Agents

**Title**

I built a calculator for the gap between advertised request prices and an agent's page mix

**Post**

The ScrapingBee entry in my pricing audit lists $0.099 per 1,000 static pages, $0.495 for JavaScript and $7.425 for stealth. Those are 1x, 5x and 75x on the same reference plan. A single price per request left me guessing what my agent would spend.

I built [CrawlBench's calculator](https://crawlbench.dev/#calculator) so you can change the shares of static, browser-rendered and stealth pages. It also accounts for whether a provider bills HTTP errors. The launch snapshot includes measured pass rates for Crawl4AI (100%) and Jina Reader (95%). Six providers, including ScrapingBee, have pricing only. Their modeled costs assume full success.

Which part of your extraction bill is hardest to estimate in advance? I'd like to know what to add to the [open cost model](https://github.com/eejhongxin/crawlbench/blob/main/bench/cost_model.py).

I built the site and may earn a commission on provider links. Those links don't change the model or ranking.

### r/LangChain

**Title**

How do you check Markdown quality between a document loader and a text splitter?

**Post**

I wrote a small benchmark for the extraction step in a RAG pipeline. It checks public documentation, tables, code, JavaScript pages and multilingual text. I wanted to catch pages that contain the expected keywords but lose the structure a splitter needs.

The launch run gave Jina Reader 93.42 for cleanliness and 51.87 for structure fidelity. Crawl4AI scored 78.75 and 85.97 respectively. On the SQLite SELECT reference, Jina passed with a structure score of 0.0. These are extraction heuristics. I haven't measured retrieval accuracy downstream.

You can compare [captured Markdown excerpts](https://crawlbench.dev/) and inspect the [scorer](https://github.com/eejhongxin/crawlbench/blob/main/bench/scoring.py). What would you test after splitting a table or fenced code block to tell whether its context survived?

I maintain the project. Some outbound provider links may pay a commission. The scorer has no affiliate inputs.

## Dev.to

**Working title**

How a 957,894-token page passed my web-to-Markdown benchmark

**Intro**

The SQLite SELECT page came back with a successful HTTP response and enough expected text to pass my checks. Then I looked at the size. Jina Reader produced 957,894 tokens on a page whose raw HTML measured 957,857. Crawl4AI returned 16,030. I went back to the per-page results to see how a single document could pull Jina's mean to 64,854.95 tokens when its median was 5,594.

In this walkthrough I'll reproduce the comparison using [CrawlBench](https://github.com/eejhongxin/crawlbench), trace the pass decision through the Python scorer and show where output size enters the cost model. I maintain the project and may earn a commission on links to providers. The measurements and costs are independent of those links.

**Outline**

1. Start with the [20 public URLs](https://github.com/eejhongxin/crawlbench/blob/main/data/dataset.json). Explain the expected keywords, minimum length and structure checks on `sqlite-select`.
2. Run `jina,crawl4ai` using the README's request cap. Walk through how the raw HTML baseline is cached and why the tokenizer matters.
3. Read the [archived records](https://github.com/eejhongxin/crawlbench/blob/main/data/history/2026-12-13.json). Compare pass, token savings, cleanliness and structure. Explain what would be needed to confirm a raw-HTML fallback.
4. Switch the [calculator](https://crawlbench.dev/#calculator) between median and mean output. Contrast token billing with ScrapingBee's 5x JavaScript and 75x stealth rates. Label those rates as catalog inputs.
5. Close with the limits of a small dataset, the six pending API keys and a proposed follow-up measuring retrieval after chunking.
