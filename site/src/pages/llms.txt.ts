import type { APIRoute } from 'astro';
import { getBenchmarkSnapshot, money } from '../lib/bench-data.ts';

export const prerender = true;
export const GET: APIRoute = ({ site }) => {
  const data = getBenchmarkSnapshot();
  const origin = site?.toString().replace(/\/$/, '') ?? 'https://crawlbench.pages.dev';
  const live = data.providers.filter(p => p.result.measurement_status === 'live_measured');
  const pending = data.providers.filter(p => p.result.measurement_status !== 'live_measured');
  const bySlug = (slug: string) => data.providers.find(provider => provider.slug === slug)!;
  const maxMultiplier = (slug: string) => Math.max(...Object.values(bySlug(slug).multipliers).filter(value => typeof value === 'number'));
  const flatRequestMultiplier = (slug: string) => {
    const provider = bySlug(slug);
    const base = provider.cost_per_1k_pages_usd.advertised_base;
    return Math.max(provider.cost_per_1k_pages_usd.static, provider.cost_per_1k_pages_usd.js_render, provider.cost_per_1k_pages_usd.stealth_antibot) / base;
  };
  const jina = bySlug('jina');
  const crawl4ai = bySlug('crawl4ai');
  const providerLinks = data.providers.map(p => {
    const status = p.result.measurement_status === 'live_measured' ? 'live measured' : 'pricing audited; live run pending';
    return `- [${p.name}](${origin}/providers/${p.slug}/): ${status}; blended ${money(p.result.pricing_benchmark.effective_cost_per_1k_usd, 3)}/1k and advertised ${money(p.cost_per_1k_pages_usd.advertised_base, 3)}/1k.`;
  });
  const text = `# CrawlBench\n\n> CrawlBench publishes a reproducible 20-URL web-to-Markdown benchmark, live measurements for providers actually run, and an audited hidden-cost model for eight providers.\n\nSnapshot: ${data.generatedAt ?? 'Pending'}; pricing verified: ${data.pricingVerifiedAt}. Live status: ${live.length} providers measured and ${pending.length} awaiting live runs.\n\n## Pages\n\n- [Leaderboard](${origin}/): Browse measured results and audited pricing for eight web-to-Markdown providers.\n- [Cost calculator](${origin}/#calculator): Model extraction, retry, and downstream LLM reading costs from published plan rates.\n- [Provider comparisons](${origin}/compare/): Review the static pairwise comparisons.\n- [Workload scenarios](${origin}/scenarios/): Compare modeled costs across documented workload mixes.\n- [Methodology and dataset](${origin}/methodology/): Read the scoring method and inspect the 20-URL benchmark dataset.\n\n## Providers\n\n${providerLinks.join('\n')}\n\n## Machine-Readable Data\n\n- [Full benchmark digest](${origin}/llms-full.txt): Read the extended Markdown snapshot and selected comparisons.\n- [Benchmark results and provider catalog](${origin}/results.json): Fetch the source-derived structured benchmark results and audited provider pricing catalog.\n- [Agentic Resource Discovery manifest](${origin}/.well-known/ard.json): Discover the CrawlBench benchmark artifact and representative queries.\n- [XML sitemap](${origin}/sitemap.xml): Find the published HTML routes.\n\n## Findings\n\n- ${crawl4ai.name}: ${crawl4ai.result.success_rate}% pass rate and ${crawl4ai.result.structure_fidelity} structure fidelity.\n- ${jina.name}: ${jina.result.p50_ms} ms P50 latency and ${jina.result.cleanliness_score} cleanliness. Output tokens per page averaged ${jina.result.avg_tokens} with a median of ${jina.result.median_tokens}.\n- Maximum listed stealth multipliers include ScrapingBee ${maxMultiplier('scrapingbee')}x, Scrapfly ${maxMultiplier('scrapfly')}x, and Apify ${maxMultiplier('apify')}x. Firecrawl and Bright Data have flat ${flatRequestMultiplier('firecrawl')}x request rates in this model.\n\nLive metrics are shown only for executed providers. Pricing estimates are not live performance results. Affiliate compensation does not affect scoring.\n`;
  return new Response(text, { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
};
