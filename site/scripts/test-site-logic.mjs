import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { calculateProviderWorkloadCost, presets, roundEven } from '../src/lib/cost-model.ts';
import { getAllComparisonPairs } from '../src/lib/bench-data.ts';
import { getProviderCta } from '../src/lib/monetization.ts';

const distRoot = fileURLToPath(new URL('../dist/', import.meta.url));
const catalog = JSON.parse(readFileSync(new URL('../../data/providers.json', import.meta.url), 'utf8'));
const results = JSON.parse(readFileSync(new URL('../../data/results.json', import.meta.url), 'utf8'));
const resultBySlug = new Map(results.providers.map(result => [result.slug, result]));
const providerBySlug = new Map(catalog.providers.map(provider => [provider.slug, provider]));
const origin = new URL(process.env.SITE_URL || 'https://crawlbench.pages.dev').origin;
const firecrawlPromo = '10% off first purchase via partner link';
const closeTo = (actual, expected, label) => {
  if (expected === null) return assert.equal(actual, null, label);
  assert.ok(Number.isFinite(actual), `${label} should be finite`);
  assert.ok(Math.abs(actual - expected) <= 1e-4, `${label}: expected ${expected}, received ${actual}`);
};
const flatRates = provider => [
  provider.cost_per_1k_pages_usd.static,
  provider.cost_per_1k_pages_usd.js_render,
  provider.cost_per_1k_pages_usd.stealth_antibot,
];

test('direct provider links never carry a discount or sponsored attribution', () => {
  for (const provider of catalog.providers) {
    const key = `PUBLIC_AFFILIATE_${provider.slug.toUpperCase()}_URL`;
    for (const value of [undefined, '', '  ', ` ${provider.website_url} `]) {
      const cta = getProviderCta(provider, { [key]: value });
      assert.equal(cta.href, provider.website_url);
      assert.equal(cta.isAffiliate, false);
      assert.doesNotMatch(cta.rel, /\bsponsored\b/);
      assert.ok(!Object.hasOwn(cta, 'promoNote'), provider.slug);
    }
  }
});

test('only an active Firecrawl partner link carries the first-purchase offer', () => {
  const affiliates = ['firecrawl', 'apify', 'scrapingbee', 'brightdata'];
  const env = Object.fromEntries(affiliates.map(slug => [
    `PUBLIC_AFFILIATE_${slug.toUpperCase()}_URL`, ` https://example.test/${slug} `,
  ]));
  for (const provider of catalog.providers) {
    const cta = getProviderCta(provider, env);
    const active = affiliates.includes(provider.slug);
    assert.equal(cta.isAffiliate, active);
    assert.equal(cta.href, active ? `https://example.test/${provider.slug}` : provider.website_url);
    assert.equal(cta.rel.includes('sponsored'), active);
    if (provider.slug === 'firecrawl') assert.equal(cta.promoNote, firecrawlPromo);
    else assert.ok(!Object.hasOwn(cta, 'promoNote'), provider.slug);
  }
});

test('workload cost matches every recorded Python pricing benchmark', () => {
  assert.equal(catalog.providers.length, 8);
  assert.equal(results.providers.length, 8);

  for (const provider of catalog.providers) {
    const recorded = resultBySlug.get(provider.slug);
    assert.ok(recorded, `missing results row for ${provider.slug}`);
    const benchmark = recorded.pricing_benchmark;
    const calculated = calculateProviderWorkloadCost(
      provider,
      benchmark.monthly_pages,
      benchmark.js_pct / 100,
      benchmark.stealth_pct / 100,
      recorded.avg_tokens == null ? undefined : roundEven(recorded.avg_tokens),
      benchmark.success_rate_assumption,
    );

    closeTo(calculated.monthly_cost_usd, benchmark.monthly_cost_usd, `${provider.slug} monthly cost`);
    closeTo(calculated.effective_cost_per_1k_usd, benchmark.effective_cost_per_1k_usd, `${provider.slug} effective cost`);
    closeTo(calculated.effective_multiplier, benchmark.effective_multiplier, `${provider.slug} effective multiplier`);
  }
});

test('all workload presets produce finite, non-negative bills for all providers', () => {
  assert.equal(presets.length, 4);
  const expectedPresets = [
    ['docs-rag', 15, 5],
    ['balanced-agent', 30, 10],
    ['heavy-spa', 70, 10],
    ['antibot-ecom', 30, 60],
  ];
  assert.deepEqual(presets.map(({ slug, jsPct, stealthPct }) => [slug, jsPct, stealthPct]), expectedPresets);

  for (const preset of presets) {
    assert.ok(preset.jsPct >= 0 && preset.stealthPct >= 0 && preset.jsPct + preset.stealthPct <= 100);
    for (const provider of catalog.providers) {
      const cost = calculateProviderWorkloadCost(provider, 100_000, preset.jsPct / 100, preset.stealthPct / 100);
      for (const value of [
        cost.monthly_cost_usd,
        cost.effective_cost_per_1k_usd,
        cost.effective_multiplier,
        cost.breakdown.static_usd,
        cost.breakdown.js_usd,
        cost.breakdown.stealth_usd,
      ]) {
        assert.ok(Number.isFinite(value) && value >= 0, `${provider.slug}/${preset.slug} returned invalid cost ${value}`);
      }
    }
  }
});

test('catalog multiplier edge cases and HTTP-error billing match the Python model', () => {
  for (const slug of ['scrapingbee', 'scrapfly']) {
    const provider = providerBySlug.get(slug);
    const result = calculateProviderWorkloadCost(provider, 1_000, 0, 1);
    const expected = slug === 'scrapingbee' ? 75 : 30;
    closeTo(result.effective_multiplier, expected, `${slug} stealth multiplier`);
  }

  for (const slug of ['firecrawl', 'brightdata']) {
    const provider = providerBySlug.get(slug);
    for (const [label, jsPct, stealthPct] of [['static', 0, 0], ['JavaScript', 1, 0], ['stealth', 0, 1]]) {
      const result = calculateProviderWorkloadCost(provider, 1_000, jsPct, stealthPct);
      closeTo(result.effective_multiplier, 1, `${slug} ${label} multiplier`);
    }
    closeTo(flatRates(provider)[0], flatRates(provider)[1], `${slug} static/JavaScript rate`);
    closeTo(flatRates(provider)[0], flatRates(provider)[2], `${slug} static/stealth rate`);
  }

  const base = providerBySlug.get('scrapingbee');
  const billedErrors = { ...base, charges_on_http_error: true };
  const successfulOnly = { ...base, charges_on_http_error: false };
  const charged = calculateProviderWorkloadCost(billedErrors, 10_000, 0.3, 0.1, undefined, 0.75);
  const notCharged = calculateProviderWorkloadCost(successfulOnly, 10_000, 0.3, 0.1, undefined, 0.75);
  const allSuccesses = calculateProviderWorkloadCost(successfulOnly, 10_000, 0.3, 0.1, undefined, 1);
  closeTo(charged.monthly_cost_usd, allSuccesses.monthly_cost_usd, 'HTTP errors billed');
  closeTo(notCharged.monthly_cost_usd, allSuccesses.monthly_cost_usd * 0.75, 'HTTP errors excluded from billing');
  closeTo(notCharged.effective_cost_per_1k_usd, allSuccesses.effective_cost_per_1k_usd, 'effective CPM when failed requests are not billed');
  closeTo(charged.effective_cost_per_1k_usd, allSuccesses.effective_cost_per_1k_usd / 0.75, 'effective CPM when failed requests are billed');
});

test('all 28 comparison pairs are unique, deterministic, and alphabetical', () => {
  const pairs = getAllComparisonPairs();
  assert.equal(pairs.length, 28);
  assert.equal(new Set(pairs.map(pair => pair.pairSlug)).size, 28);
  assert.deepEqual(
    pairs.map(pair => pair.pairSlug),
    [...pairs.map(pair => pair.pairSlug)].sort((a, b) => {
      const [aLeft, aRight] = a.split('-vs-');
      const [bLeft, bRight] = b.split('-vs-');
      return aLeft.localeCompare(bLeft) || aRight.localeCompare(bRight);
    }),
  );
  for (const pair of pairs) assert.ok(pair.slugA < pair.slugB, pair.pairSlug);
});

const postBuild = {
  skip: !existsSync(distRoot) && 'Run npm run build to enable post-build static checks',
};

test('robots, crawler digests and Pages headers match the production build', postBuild, () => {
  const robots = readFileSync(`${distRoot}/robots.txt`, 'utf8').trim().split(/\n\n+/);
  const agents = ['*', 'OAI-SearchBot', 'GPTBot', 'PerplexityBot', 'ClaudeBot', 'Google-Extended'];
  assert.deepEqual(robots.sort(), [
    ...agents.map(agent => `User-agent: ${agent}\nAllow: /`),
    `Sitemap: ${origin}/sitemap.xml`,
  ].sort());
  for (const file of ['llms.txt', 'llms-full.txt']) {
    const digest = readFileSync(`${distRoot}/${file}`, 'utf8');
    assert.ok(digest.includes(`${origin}/sitemap.xml`), file);
    assert.ok(digest.includes(`${origin}/methodology/`), file);
    assert.doesNotMatch(digest, /\b(?:NaN|undefined|null)\b/i, file);
  }

  const headers = readFileSync(`${distRoot}/_headers`, 'utf8').trim().split(/\n\n+/);
  assert.ok(headers.includes('/*\n  X-Content-Type-Options: nosniff\n  Referrer-Policy: strict-origin-when-cross-origin\n  X-Frame-Options: SAMEORIGIN'));
  assert.ok(headers.includes('/_astro/*\n  Cache-Control: public, max-age=31536000, immutable'));
  for (const path of ['/llms.txt', '/llms-full.txt', '/sitemap.xml', '/robots.txt']) {
    assert.ok(headers.includes(`${path}\n  Cache-Control: public, max-age=300`), path);
  }
});

test('static output contains expected routes, tables, schemas, and no leaked placeholders', postBuild, () => {
  const requiredFiles = [
    'index.html',
    'compare/index.html',
    'methodology/index.html',
    'scenarios/index.html',
    'llms.txt',
    'llms-full.txt',
    'robots.txt',
    'sitemap.xml',
    '_headers',
  ];
  for (const relativePath of requiredFiles) {
    assert.ok(existsSync(`${distRoot}/${relativePath}`), `missing dist/${relativePath}`);
  }

  const pairSlugs = getAllComparisonPairs().map(pair => pair.pairSlug);
  const providerSlugs = catalog.providers.map(provider => provider.slug);
  const scenarioSlugs = ['cheapest-js-rendering', 'best-for-tables-and-code', 'anti-bot-stealth-cost', 'self-hosted-vs-managed'];
  const routeFiles = [
    ...pairSlugs.map(slug => `compare/${slug}/index.html`),
    ...providerSlugs.map(slug => `providers/${slug}/index.html`),
    ...scenarioSlugs.map(slug => `scenarios/${slug}/index.html`),
  ];
  for (const relativePath of routeFiles) {
    assert.ok(existsSync(`${distRoot}/${relativePath}`), `missing dist/${relativePath}`);
  }

  const htmlRoutes = [
    'index.html',
    'compare/index.html',
    'methodology/index.html',
    'scenarios/index.html',
    ...routeFiles,
  ];
  const sitemap = readFileSync(`${distRoot}/sitemap.xml`, 'utf8');
  assert.equal([...sitemap.matchAll(/<loc>/g)].length, htmlRoutes.length);
  const firecrawl = getProviderCta(providerBySlug.get('firecrawl'), process.env);
  for (const relativePath of htmlRoutes) {
    const html = readFileSync(`${distRoot}/${relativePath}`, 'utf8');
    const url = `${origin}/${relativePath.replace(/index\.html$/, '')}`;
    assert.ok(sitemap.includes(`<loc>${url}</loc>`), `sitemap missing ${url}`);
    assert.ok(html.includes(`rel="canonical" href="${url}"`), `incorrect canonical in ${relativePath}`);
    assert.ok(html.includes('href="https://github.com/eejhongxin/crawlbench"'), relativePath);
    const showsFirecrawl = relativePath === 'index.html' || relativePath.includes('firecrawl');
    assert.equal(html.includes(firecrawlPromo), showsFirecrawl && firecrawl.isAffiliate, relativePath);
    assert.equal(html.includes('data-cf-beacon='), Boolean(process.env.PUBLIC_CF_ANALYTICS_TOKEN?.trim()), relativePath);
    assert.doesNotMatch(html, /\b(?:NaN|undefined|null)\b/i, `${relativePath} contains a leaked placeholder`);
    assert.match(html, /<table\b/i, `${relativePath} must contain its static data table`);
    assert.match(html, /application\/ld\+json/i, `${relativePath} must contain static JSON-LD`);
    const jsonLdBlocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)]
      .map(match => JSON.parse(match[1]));
    const datasetSchemas = jsonLdBlocks.filter(block => block['@type'] === 'Dataset');
    assert.ok(datasetSchemas.length >= 1, `${relativePath} must contain a Dataset JSON-LD block`);
    for (const ds of datasetSchemas) {
      assert.ok(typeof ds.license === 'string' && ds.license.startsWith('https://'), `${relativePath} Dataset missing license`);
      assert.equal(ds.creator?.['@type'], 'Organization', `${relativePath} Dataset missing creator`);
      assert.ok(typeof ds.creator?.name === 'string' && ds.creator.name.length > 0, `${relativePath} Dataset missing creator.name`);
      assert.ok(Array.isArray(ds.distribution) && ds.distribution.length >= 1, `${relativePath} Dataset missing distribution`);
      for (const dist of ds.distribution) {
        assert.equal(dist['@type'], 'DataDownload', `${relativePath} distribution item must be DataDownload`);
        assert.ok(typeof dist.encodingFormat === 'string' && dist.encodingFormat.length > 0, `${relativePath} distribution missing encodingFormat`);
        assert.ok(typeof dist.contentUrl === 'string' && dist.contentUrl.startsWith('https://'), `${relativePath} distribution missing contentUrl`);
      }
    }
  }

  const home = readFileSync(`${distRoot}/index.html`, 'utf8');
  assert.match(home, /Dataset/);
  assert.match(home, /FAQPage/);
  const homeAnswer = home.match(/<section\b[^>]*class="answer-box"[\s\S]*?<p\b[^>]*>([\s\S]*?)<\/p>/)?.[1] ?? '';
  const homeAnswerText = homeAnswer.replace(/<[^>]*>/g, ' ').replace(/&amp;/g, '&').trim();
  const homeAnswerWords = homeAnswerText.split(/\s+/).filter(Boolean);
  assert.ok(homeAnswerWords.length >= 60 && homeAnswerWords.length <= 80, `homepage answer-first verdict has ${homeAnswerWords.length} words`);

  const directory = readFileSync(`${distRoot}/compare/index.html`, 'utf8');
  const matrixBody = directory.match(/<tbody\b[^>]*>([\s\S]*?)<\/tbody>/)?.[1] ?? '';
  assert.equal([...matrixBody.matchAll(/<tr\b/g)].length, 8, 'comparison directory matrix must have eight provider rows');
  const matrixPairSlugs = [...directory.matchAll(/href="\/compare\/([^"/]+)\/"/g)].map(match => match[1]);
  assert.equal(matrixPairSlugs.length, 56, 'each of the 28 comparisons must appear in both symmetric matrix cells');
  assert.equal(new Set(matrixPairSlugs).size, 28, 'comparison matrix must link all 28 unique pair pages');

  const compareFiles = pairSlugs.map(slug => readFileSync(`${distRoot}/compare/${slug}/index.html`, 'utf8'));
  for (const [index, html] of compareFiles.entries()) {
    assert.match(html, /FAQPage/);
    const answer = html.match(/<p\b[^>]*class="answer-first"[^>]*>([\s\S]*?)<\/p>/)?.[1]?.replace(/<[^>]*>/g, ' ') ?? '';
    const answerWords = answer.trim().split(/\s+/).filter(Boolean);
    assert.ok(answerWords.length >= 60 && answerWords.length <= 80, `${pairSlugs[index]} answer-first verdict has ${answerWords.length} words`);
  }

  const allHtmlFiles = readdirSync(distRoot, { recursive: true })
    .filter(relativePath => typeof relativePath === 'string' && relativePath.endsWith('.html') && relativePath !== '404.html');
  assert.equal(allHtmlFiles.length, 44, `expected 44 static HTML routes, found ${allHtmlFiles.length}`);
  assert.ok(existsSync(`${distRoot}/404.html`), 'missing dist/404.html to prevent Cloudflare Pages SPA 200 fallback');
  assert.match(readFileSync(`${distRoot}/404.html`, 'utf8'), /name="robots"\s+content="noindex"/i, '404.html must carry noindex');
  assert.doesNotMatch(home, /\/providers\/\$\{/, 'homepage script must not expose literal template URL /providers/${...} to crawlers');
});
