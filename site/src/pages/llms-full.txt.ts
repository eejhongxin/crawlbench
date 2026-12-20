import type { APIRoute } from 'astro';
import { getAllComparisonPairs, getBenchmarkSnapshot, getDefaultWorkload, money, metric, providerCost } from '../lib/bench-data.ts';
import { balanced } from '../lib/cost-model.ts';

export const prerender = true;
export const GET: APIRoute = ({ site }) => {
  const data = getBenchmarkSnapshot();
  const origin = site?.toString().replace(/\/$/, '') ?? 'https://crawlbench.pages.dev';
  const providerLines = data.providers.map(p => {
    const live = p.result.measurement_status === 'live_measured';
    const maxMultiplier = Math.max(...Object.values(p.multipliers).filter(value => typeof value === 'number'));
    const metrics = live
      ? `pass=${metric(p.result.success_rate, '%')}; p50=${metric(p.result.p50_ms, ' ms')}; mean_tokens=${metric(p.result.avg_tokens)}; median_tokens=${metric(p.result.median_tokens)}; cleanliness=${metric(p.result.cleanliness_score)}; structure_fidelity=${metric(p.result.structure_fidelity)}`
      : 'live_metrics=pending_api_key';
    return `| ${p.name} | ${live ? 'live_measured' : 'awaiting_api_key'} | ${p.reference_plan.name} | ${money(p.cost_per_1k_pages_usd.advertised_base, 3)} | ${money(p.cost_per_1k_pages_usd.static, 3)} | ${money(p.cost_per_1k_pages_usd.js_render, 3)} | ${money(p.cost_per_1k_pages_usd.stealth_antibot, 3)} | ${money(p.result.pricing_benchmark.effective_cost_per_1k_usd, 3)} | ${maxMultiplier}x | ${metrics} |`;
  });
  const datasetLines = data.items.map(item => `- ${item.id} · ${item.category} · ${item.title} · ${item.requires_js ? 'JS required' : 'no JS requirement'} · [Source URL](${item.url})`);
  const comparisonSlugs = ['crawl4ai-vs-jina', 'apify-vs-firecrawl', 'brightdata-vs-scrapingbee', 'crawl4ai-vs-scrapfly', 'jina-vs-tavily'];
  const pairs = getAllComparisonPairs();
  const pages = getDefaultWorkload().monthlyPages;
  const comparisons = comparisonSlugs.flatMap(slug => {
    const pair = pairs.find(candidate => candidate.pairSlug === slug);
    if (!pair) return [];
    const costA = providerCost(pair.a, balanced, pages);
    const costB = providerCost(pair.b, balanced, pages);
    const liveEvidence = [pair.a, pair.b]
      .filter(provider => provider.result.measurement_status === 'live_measured')
      .map(provider => `${provider.name}: ${metric(provider.result.success_rate, '%')} pass, ${metric(provider.result.p50_ms, ' ms')} P50`)
      .join('; ');
    const evidence = liveEvidence ? ` Live evidence: ${liveEvidence}.` : ' Neither provider has live performance results.';
    return [`- [${pair.a.name} vs ${pair.b.name}](${origin}/compare/${pair.pairSlug}/): balanced effective rates are ${money(costA.effective_cost_per_1k_usd, 3)}/1k and ${money(costB.effective_cost_per_1k_usd, 3)}/1k, respectively. The comparison covers audited rates, hidden multipliers, and available run evidence.${evidence}`];
  });
  const text = `# CrawlBench full benchmark digest\n\n> A source-derived snapshot of benchmark measurements, audited provider pricing, the public dataset, and selected comparisons.\n\nSnapshot generated: ${data.generatedAt ?? 'Pending'}\nPricing verification date: ${data.pricingVerifiedAt}\nDataset count: ${data.items.length}\nMeasured live providers: ${data.providers.filter(p => p.result.measurement_status === 'live_measured').map(p => p.name).join(', ')}\nPending live provider keys: ${data.providers.filter(p => p.result.measurement_status !== 'live_measured').map(p => p.name).join(', ')}\n\n## Provider cost and measurement matrix\n\nCosts are catalog-derived estimates per 1,000 pages. Blended rate uses the benchmark's balanced 60% static, 30% JavaScript, 10% stealth mix and the recorded pricing benchmark. Pending live metrics are not imputed.\n\n| Provider | Measurement status | Reference plan | Advertised / 1k | Static / 1k | JS / 1k | Stealth / 1k | Blended / 1k | Max multiplier | Live metrics |\n|---|---|---|---:|---:|---:|---:|---:|---:|---|\n${providerLines.join('\n')}\n\n## Dataset URLs\n\n${datasetLines.join('\n')}\n\n## Selected comparisons\n\n${comparisons.join('\n')}\n\n## Pages\n\n- [Leaderboard](${origin}/): Browse the static benchmark leaderboard.\n- [Cost calculator](${origin}/#calculator): Estimate provider and downstream reading costs.\n- [Methodology](${origin}/methodology/): Review scoring, sources, and the public dataset.\n- [Scenarios](${origin}/scenarios/): Compare modeled workload configurations.\n- [Comparison directory](${origin}/compare/): Browse ${pairs.length} pair pages.\n- [Sitemap](${origin}/sitemap.xml): Find all published HTML routes.\n\n## Machine-Readable Data\n\n- [Benchmark results and provider catalog](${origin}/results.json): Fetch the source-derived JSON snapshot.\n- [Agentic Resource Discovery manifest](${origin}/.well-known/ard.json): Discover the benchmark artifact.\n\nAll performance metrics require an actual live run. Pending providers have pricing data only. The full scoring rules and source files are published with the open benchmark.\n`;
  return new Response(text, { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
};
