import { readFileSync, readdirSync } from 'node:fs';
import { calculateProviderWorkloadCost, presets, type Mix, type Pricing } from './cost-model.ts';

const providersFile = new URL('../../../data/providers.json', import.meta.url);
const datasetFile = new URL('../../../data/dataset.json', import.meta.url);
const resultsFile = new URL('../../../data/results.json', import.meta.url);
const sampleRoot = new URL('../../../data/samples/', import.meta.url);

type JsonRecord = Record<string, any>;
export interface DatasetItem extends JsonRecord {
  id: string; url: string; title: string; category: string; requires_js: boolean;
}
interface CatalogProvider extends Pricing, JsonRecord {
  slug: string; name: string; website_url: string; category: string;
  free_tier: string; hidden_cost_note: string; env_vars: string[];
}
interface ProviderResult extends JsonRecord {
  slug: string; measurement_status: string;
}
export interface MergedProvider extends Pricing, JsonRecord {
  slug: string; name: string; measurement_status: string; website_url: string;
  pricing: CatalogProvider; result: JsonRecord;
}
export interface Pair { slugA: string; slugB: string; pairSlug: string; a: MergedProvider; b: MergedProvider }

const providerCatalog: CatalogProvider[] = JSON.parse(readFileSync(providersFile, 'utf8')).providers;
const dataset: DatasetItem[] = JSON.parse(readFileSync(datasetFile, 'utf8')).items;
const resultData: JsonRecord = JSON.parse(readFileSync(resultsFile, 'utf8'));
const results: ProviderResult[] = resultData.providers;
const resultBySlug = new Map<string, ProviderResult>(results.map((entry: ProviderResult) => [entry.slug, entry]));
const providers: MergedProvider[] = providerCatalog.map((pricing: CatalogProvider) => {
  const result = resultBySlug.get(pricing.slug);
  if (!result) throw new Error(`No benchmark result record exists for provider ${pricing.slug}`);
  return { ...pricing, pricing, result, ...result, measurement_status: result.measurement_status };
});

export interface SampleDiff {
  item: DatasetItem; jina: string; crawl4ai: string;
  observation: string;
}
const sampleNames = readdirSync(new URL('crawl4ai/', sampleRoot))
  .filter(name => name.endsWith('.md'))
  .filter(name => {
    try { return readdirSync(new URL('jina/', sampleRoot)).includes(name); }
    catch { return false; }
  })
  .sort();
const sampleDiffs: SampleDiff[] = sampleNames.map((filename: string) => {
  const id = filename.slice(0, -3);
  const item = dataset.find(entry => entry.id === id);
  if (!item) return null;
  const jina = readFileSync(new URL(`jina/${filename}`, sampleRoot), 'utf8');
  const crawl4ai = readFileSync(new URL(`crawl4ai/${filename}`, sampleRoot), 'utf8');
  const observation = id === 'python-asyncio'
    ? 'Jina starts with concise topic-focused text. Crawl4AI preserves documentation navigation alongside the reference content.'
    : id === 'wiki-browsers'
      ? 'Both captures retain the comparison content. Inspect the original excerpts to compare navigation noise and table structure.'
      : id === 'toscrape-js'
        ? 'Both captures include rendered quotes. Jina omits some author text in this excerpt, while Crawl4AI keeps visible quote and tag details.'
        : 'The real excerpts show differing page structure and navigation retention. No sample content has been synthesized.';
  return { item, jina, crawl4ai, observation };
}).filter(Boolean) as SampleDiff[];
const crawlOnlySamples = sampleNames.filter((filename: string) =>
  !readdirSync(new URL('jina/', sampleRoot)).includes(filename),
).map((filename: string) => {
  const id = filename.slice(0, -3);
  const item = dataset.find(entry => entry.id === id);
  if (!item) return null;
  return { item, markdown: readFileSync(new URL(`crawl4ai/${filename}`, sampleRoot), 'utf8') };
}).filter(Boolean) as { item: DatasetItem; markdown: string }[];

export function getBenchmarkSnapshot() {
  return {
    providers,
    items: dataset,
    datasetItems: resultData.dataset_items,
    generatedAt: resultData.generated_at,
    pricingVerifiedAt: resultData.pricing_verified_at ?? JSON.parse(readFileSync(providersFile, 'utf8')).pricing_verified_at,
    datasetVerification: resultData.dataset_verification,
    sampleDiffs,
  };
}
export function getProviderBySlug(slug: string) { return providers.find(p => p.slug === slug); }
export function getAllComparisonPairs(): Pair[] {
  const sorted = [...providers].sort((a, b) => a.slug.localeCompare(b.slug));
  const pairs: Pair[] = [];
  for (let i = 0; i < sorted.length; i++) for (let j = i + 1; j < sorted.length; j++) {
    const a = sorted[i], b = sorted[j];
    pairs.push({ slugA: a.slug, slugB: b.slug, pairSlug: `${a.slug}-vs-${b.slug}`, a, b });
  }
  return pairs;
}
export function getSampleDiffs() { return sampleDiffs; }
export function getCrawlOnlySamples() { return crawlOnlySamples; }
export function getProviderSamples(slug: string) {
  let filenames: string[];
  try { filenames = readdirSync(new URL(`${slug}/`, sampleRoot)); }
  catch { return []; }
  return filenames.filter((filename: string) => filename.endsWith('.md'))
    .sort().map((filename: string) => ({
      item: dataset.find(entry => entry.id === filename.slice(0, -3)),
      markdown: readFileSync(new URL(`${slug}/${filename}`, sampleRoot), 'utf8'),
    })).filter((sample): sample is { item: DatasetItem; markdown: string } => Boolean(sample.item));
}

export interface Scenario {
  slug: string; name: string; summary: string; mix: Mix; tradeoff: string;
  rows: { provider: MergedProvider; cost: ReturnType<typeof calculateProviderWorkloadCost> }[];
}
const scenarioDefs = [
  { slug: 'cheapest-js-rendering', name: 'Cheapest JS Rendering', summary: 'Price a JS-heavy workload to expose browser-rendering premiums.', mix: presets[2], tradeoff: 'A low modeled price does not establish browser quality. Live page results remain the benchmark evidence.' },
  { slug: 'best-for-tables-and-code', name: 'Best for Tables and Code', summary: 'Compare observed structure fidelity while modeling a balanced documentation workload.', mix: presets[1], tradeoff: 'Live structure fidelity varies by provider and page. Inspect table and code results alongside the aggregate score.' },
  { slug: 'anti-bot-stealth-cost', name: 'Anti-Bot Stealth Cost', summary: 'Compare provider charges when most pages need stealth proxies or anti-bot handling.', mix: presets[3], tradeoff: 'Published multipliers can dominate the bill. Actual access success is not inferred for providers awaiting a live key.' },
  { slug: 'self-hosted-vs-managed', name: 'Self-Hosted vs Managed', summary: 'Compare the modeled self-hosted baseline with managed APIs on a balanced mix.', mix: presets[1], tradeoff: 'Self-hosted pricing includes the catalog VPS and proxy assumptions. Operations, capacity, and maintenance are architectural trade-offs.' },
] as const;

export function getScenarios(): Scenario[] {
  return scenarioDefs.map(def => ({
    ...def,
    rows: providers.map(provider => ({
      provider,
      cost: calculateProviderWorkloadCost(provider, getDefaultWorkload().monthlyPages, def.mix.jsPct / 100, def.mix.stealthPct / 100,
        provider.slug === 'jina' ? provider.result.avg_tokens : undefined,
        provider.result.measurement_status === 'live_measured' ? provider.result.success_rate / 100 : 1),
    })).sort((a, b) => {
      if (def.slug === 'best-for-tables-and-code') {
        const aLive = a.provider.result.measurement_status === 'live_measured';
        const bLive = b.provider.result.measurement_status === 'live_measured';
        if (aLive !== bLive) return aLive ? -1 : 1;
        if (aLive && bLive) return b.provider.result.structure_fidelity - a.provider.result.structure_fidelity;
      }
      return (a.cost.effective_cost_per_1k_usd ?? Infinity) - (b.cost.effective_cost_per_1k_usd ?? Infinity);
    }),
  }));
}
export function getPricingProviders() {
  return providers.map(provider => {
    const live = provider.result.measurement_status === 'live_measured';
    const medianTokens = provider.result.median_tokens;
    const meanTokens = provider.result.avg_tokens;
    return {
      ...provider,
      label: provider.name,
      successRate: live ? provider.result.success_rate / 100 : 1,
      ...(live && typeof medianTokens === 'number' && Number.isFinite(medianTokens) ? { medianTokens } : {}),
      ...(live && typeof meanTokens === 'number' && Number.isFinite(meanTokens) ? { meanTokens } : {}),
    };
  });
}

export function displayDate(value: unknown, fallback = 'Pending') {
  if (typeof value !== 'string' || !value) return fallback;
  const date = value.slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : fallback;
}
export function money(value: unknown, digits = 2): string {
  return typeof value === 'number' && Number.isFinite(value) ? `$${value.toFixed(digits)}` : '—';
}
export function metric(value: unknown, suffix = ''): string {
  return typeof value === 'number' && Number.isFinite(value) ? `${value.toFixed(2)}${suffix}` : '—';
}
export function prettyCategory(category: string) {
  return category.replaceAll('_', ' ').replace(/\b\w/g, c => c.toUpperCase());
}
export function slugLabel(provider: MergedProvider) { return provider.name; }
const shortNames: Record<string, string> = {
  firecrawl: 'Firecrawl',
  apify: 'Apify',
  scrapingbee: 'ScrapingBee',
  brightdata: 'Bright Data',
  jina: 'Jina Reader',
  tavily: 'Tavily Extract',
  scrapfly: 'Scrapfly',
  crawl4ai: 'Crawl4AI',
};
export function shortName(provider: Pick<MergedProvider, 'slug' | 'name'>) {
  return shortNames[provider.slug] ?? provider.name;
}

export function providerCost(provider: MergedProvider, mix: Mix, pages = getDefaultWorkload().monthlyPages) {
  return calculateProviderWorkloadCost(provider, pages, mix.jsPct / 100, mix.stealthPct / 100,
    provider.slug === 'jina' ? provider.result.avg_tokens : undefined,
    provider.result.measurement_status === 'live_measured' ? provider.result.success_rate / 100 : 1);
}

export function getDefaultWorkload() {
  const reference = results.find(entry => entry.pricing_benchmark)?.pricing_benchmark ?? {};
  const jina = resultBySlug.get('jina');
  return {
    monthlyPages: reference.monthly_pages,
    jsPct: reference.js_pct,
    stealthPct: reference.stealth_pct,
    medianTokens: jina?.median_tokens,
    meanTokens: jina?.avg_tokens,
    successRateAssumption: reference.success_rate_assumption,
  };
}

export function formatList(names: string[]) {
  if (names.length <= 1) return names[0] ?? '';
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names.slice(0, -1).join(', ')}, and ${names[names.length - 1]}`;
}

export function buildDatasetSchema(opts: {
  name: string;
  description: string;
  url: string;
  dateModified: string;
  variableMeasured: string[];
  site?: URL;
}) {
  const origin = (opts.site?.toString() ?? 'https://crawlbench.dev').replace(/\/$/, '');
  return {
    '@context': 'https://schema.org',
    '@type': 'Dataset',
    name: opts.name,
    description: opts.description,
    url: opts.url,
    license: 'https://opensource.org/licenses/MIT',
    isAccessibleForFree: true,
    creator: {
      '@type': 'Organization',
      name: 'CrawlBench',
      url: origin,
    },
    dateModified: opts.dateModified,
    variableMeasured: opts.variableMeasured,
    distribution: [
      {
        '@type': 'DataDownload',
        name: 'CrawlBench live benchmark results (JSON)',
        encodingFormat: 'application/json',
        contentUrl: 'https://raw.githubusercontent.com/eejhongxin/crawlbench/main/data/results.json',
      },
      {
        '@type': 'DataDownload',
        name: 'CrawlBench provider pricing catalog (JSON)',
        encodingFormat: 'application/json',
        contentUrl: 'https://raw.githubusercontent.com/eejhongxin/crawlbench/main/data/providers.json',
      },
      {
        '@type': 'DataDownload',
        name: 'CrawlBench 20-URL public dataset (JSON)',
        encodingFormat: 'application/json',
        contentUrl: 'https://raw.githubusercontent.com/eejhongxin/crawlbench/main/data/dataset.json',
      },
      {
        '@type': 'DataDownload',
        name: 'CrawlBench full Markdown digest (llms-full.txt)',
        encodingFormat: 'text/plain',
        contentUrl: `${origin}/llms-full.txt`,
      },
    ],
  };
}
