import type { APIRoute } from 'astro';
import { getBenchmarkSnapshot, metric, money, shortName } from '../lib/bench-data.ts';

export const prerender = true;
export const GET: APIRoute = ({ site }) => {
  const data = getBenchmarkSnapshot();
  const origin = site?.origin ?? 'https://crawlbench.dev';
  const live = data.providers.filter(p => p.result.measurement_status === 'live_measured');
  const fastest = Math.min(...live.map(p => p.result.p50_ms).filter(Number.isFinite));
  const stealth = (slug: string) => data.providers.find(p => p.slug === slug)!.multipliers.stealth_antibot;
  const providerLinks = data.providers.map(p => {
    const status = p.result.measurement_status === 'live_measured' ? 'live measured' : 'pricing audited, live run pending';
    return `- [${p.name}](${origin}/providers/${p.slug}/) — ${status}. Blended ${money(p.result.pricing_benchmark.effective_cost_per_1k_usd, 3)}/1k and advertised ${money(p.cost_per_1k_pages_usd.advertised_base, 3)}/1k.`;
  });
  const findings = live.map(p => {
    const r = p.result;
    const rate = `${money(r.pricing_benchmark.effective_cost_per_1k_usd, 3)}/1k`;
    const facts = [`${r.success_rate}% pass`];
    if (p.slug === 'jina') {
      facts.push(`${r.median_tokens.toLocaleString('en-US')} median tokens vs ${r.avg_tokens.toLocaleString('en-US')} mean`);
      const sqlite = r.page_results.find((row: { item_id: string; passed: boolean }) =>
        row.item_id === 'sqlite-select' && row.passed);
      if (sqlite) facts.push(`including a ${sqlite.md_tokens.toLocaleString('en-US')}-token SQLite SELECT page`);
    } else {
      facts.push(`${metric(r.p50_ms, ' ms')} P50 latency${r.p50_ms === fastest ? ' (fastest measured)' : ''}`);
      if (p.slug === 'tavily' && Number.isFinite(r.table_fidelity)) facts.push(`${r.table_fidelity}% table fidelity`);
      if (p.slug === 'scrapfly') facts.push(`${metric(r.cleanliness_score)} cleanliness`);
      facts.push(`${metric(r.structure_fidelity)} structure fidelity`);
      if (p.slug === 'firecrawl') facts.push(`flat ${money(p.cost_per_1k_pages_usd.static, 3)}/1k for standard extraction`);
      else if (p.slug === 'crawl4ai') facts.push(`${rate} self-hosted baseline`);
      else facts.push(`${rate} blended`);
      if (p.slug === 'scrapfly') facts.push(`up to ${p.multipliers.stealth_antibot}x for stealth`);
    }
    return `- ${shortName(p)} — ${facts.join(', ')}.`;
  });
  const text = `# CrawlBench

> CrawlBench publishes a reproducible ${data.datasetItems}-URL Web-to-Markdown benchmark and an audited hidden-cost model for ${data.providers.length} providers.

Snapshot generated ${data.generatedAt ?? 'Pending'}. Pricing verified ${data.pricingVerifiedAt}. ${live.length} providers measured live and ${data.providers.length - live.length} awaiting live runs.

## Findings

${findings.join('\n')}
- Maximum listed stealth multipliers reach ScrapingBee ${stealth('scrapingbee')}x, Scrapfly ${stealth('scrapfly')}x and Apify ${stealth('apify')}x. Static, JS and stealth rates stay flat for Firecrawl (${stealth('firecrawl')}x) and Bright Data (${stealth('brightdata')}x).
- The [interactive calculator](${origin}/#calculator) models downstream LLM input costs ($/1M tokens) using median vs mean Markdown token counts. Adjust the retry factor to include repeated extraction attempts and LLM reads.

Live metrics cover executed providers only. Costs are estimates from published rates. Affiliate compensation does not affect scoring.

## Pages

- [Leaderboard](${origin}/) — Compare measured results and audited pricing.
- [Cost calculator](${origin}/#calculator) — Model monthly costs for your page mix.
- [Provider comparisons](${origin}/compare/) — Review head-to-head comparisons.
- [Workload scenarios](${origin}/scenarios/) — Compare modeled costs across workload mixes.
- [Methodology and dataset](${origin}/methodology/) — Read the scoring method and inspect the public URLs.

## Providers

${providerLinks.join('\n')}

## Machine-Readable Data

- [Full benchmark digest](${origin}/llms-full.txt) — Read the extended Markdown snapshot and selected comparisons.
- [Benchmark results and provider catalog](${origin}/results.json) — Fetch the recorded results and audited pricing catalog.
- [Agentic Resource Discovery manifest](${origin}/.well-known/ard.json) — Discover the benchmark artifact and representative queries.
- [XML sitemap](${origin}/sitemap.xml) — Find the published HTML routes.
`;
  return new Response(text, { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
};
