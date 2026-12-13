import type { APIRoute } from 'astro';
import { getAllComparisonPairs, getBenchmarkSnapshot, money } from '../lib/bench-data.ts';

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
  const lineItems = data.providers.map(p => {
    const status = p.result.measurement_status === 'live_measured' ? 'live measured' : 'pricing audited; live run pending';
    return `- ${p.name} (${status}): blended ${money(p.result.pricing_benchmark.effective_cost_per_1k_usd, 3)}/1k, advertised ${money(p.cost_per_1k_pages_usd.advertised_base, 3)}/1k.`;
  });
  const text = `# CrawlBench\n\n> Reproducible web-to-Markdown provider measurements and audited hidden-cost estimates.\n\nBenchmark snapshot: ${data.generatedAt ?? 'Pending'}\nPricing verified: ${data.pricingVerifiedAt}\nDataset: ${data.items.length} public URLs. Live measurement status: ${live.length} providers measured, ${pending.length} awaiting live runs.\n\n## Key findings\n\n- ${crawl4ai.name}: ${crawl4ai.result.success_rate}% pass rate and ${crawl4ai.result.structure_fidelity} structure fidelity.\n- ${jina.name}: ${jina.result.p50_ms} ms P50 latency, ${jina.result.cleanliness_score} cleanliness. Output tokens per page averaged ${jina.result.avg_tokens} with a median of ${jina.result.median_tokens}.\n- Maximum listed stealth multipliers include ScrapingBee ${maxMultiplier('scrapingbee')}x, Scrapfly ${maxMultiplier('scrapfly')}x, and Apify ${maxMultiplier('apify')}x. Firecrawl and Bright Data have flat ${flatRequestMultiplier('firecrawl')}x and ${flatRequestMultiplier('brightdata')}x request rates in this model.\n\n## Provider estimates\n\n${lineItems.join('\n')}\n\n## Pages\n\n- Leaderboard: ${origin}/\n- Cost calculator: ${origin}/#calculator\n- Comparisons: ${origin}/compare/ (${getAllComparisonPairs().length} static matchups)\n- Scenarios: ${origin}/scenarios/\n- Methodology and dataset: ${origin}/methodology/\n- Provider profiles: ${data.providers.map(p => `${origin}/providers/${p.slug}/`).join(', ')}\n- Full structured digest: ${origin}/llms-full.txt\n- Sitemap: ${origin}/sitemap.xml\n\nLive metrics are shown only for executed providers. Pricing estimates are not live performance results. Affiliate compensation does not affect scoring.\n`;
  return new Response(text, { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
};
