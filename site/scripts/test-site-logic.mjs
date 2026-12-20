import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import {
  calculateCostPerCorrectAnswer,
  calculateProviderWorkloadCost,
  presets,
  roundEven,
} from '../src/lib/cost-model.ts';
import { getAllComparisonPairs } from '../src/lib/bench-data.ts';
import { getProviderCta } from '../src/lib/monetization.ts';

const distRoot = fileURLToPath(new URL('../dist/', import.meta.url));
const projectRoot = fileURLToPath(new URL('../../', import.meta.url));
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
const relativeLuminance = hex => {
  const channels = hex.match(/[a-f\d]{2}/gi).map(channel => parseInt(channel, 16) / 255)
    .map(channel => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
};
const contrastRatio = (foreground, background) => {
  const foregroundLuminance = relativeLuminance(foreground);
  const backgroundLuminance = relativeLuminance(background);
  return (Math.max(foregroundLuminance, backgroundLuminance) + 0.05)
    / (Math.min(foregroundLuminance, backgroundLuminance) + 0.05);
};
const flatRates = provider => [
  provider.cost_per_1k_pages_usd.static,
  provider.cost_per_1k_pages_usd.js_render,
  provider.cost_per_1k_pages_usd.stealth_antibot,
];
const pythonCost = (provider, args) => {
  const payload = { provider, ...args };
  const code = [
    'import json, sys',
    'from bench.cost_model import calculate_provider_workload_cost',
    'p = json.loads(sys.argv[1])',
    'c = calculate_provider_workload_cost(',
    '    p["provider"], p["monthly_pages"], p["js_pct"], p["stealth_pct"],',
    '    p.get("avg_tokens_per_page"), p.get("success_rate", 1),',
    '    p.get("retry_multiplier", 1), p.get("llm_input_usd_per_1m", 0),',
    '    p.get("median_tokens_per_page"), p.get("mean_tokens_per_page"),',
    ')',
    'print(json.dumps(c))',
  ].join('\n');
  const result = spawnSync('python3', ['-c', code, JSON.stringify(payload)], {
    cwd: projectRoot,
    encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stderr || 'Python cost model failed');
  return JSON.parse(result.stdout);
};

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

test('fixed text and surface color pairs meet WCAG 2.1 AA contrast', () => {
  const pairs = [
    ['#475569', '#ffffff', 'muted text on white'],
    ['#475569', '#ecfdf5', 'muted text on winner green'],
    ['#475569', '#fef3c7', 'muted text on amber'],
    ['#475569', '#f8fafc', 'muted text on page background'],
    ['#0e7490', '#ffffff', 'accent text on white'],
    ['#0e7490', '#ecfdf5', 'accent text on winner green'],
    ['#0e7490', '#fef3c7', 'accent text on amber'],
    ['#0e7490', '#f8fafc', 'accent text on page background'],
    ['#526176', '#f1f5f9', 'table headings'],
    ['#5b6d82', '#ffffff', 'provider details links'],
    ['#92400e', '#fef3c7', 'mid multiplier pill'],
    ['#92400e', '#ffffff', 'mid multiplier on white'],
    ['#92400e', '#ecfdf5', 'mid multiplier on winner row'],
    ['#047857', '#d1fae5', 'flat multiplier pill'],
    ['#047857', '#ecfdf5', 'winner pill'],
    ['#be123c', '#ffe4e6', 'high multiplier pill'],
    ['#166534', '#dcfce7', 'live status pill'],
    ['#854d0e', '#fef3c7', 'pending status pill'],
    ['#91a1b8', '#0b1324', 'header brand caption'],
    ['#d0d8e6', '#0b1324', 'header navigation'],
    ['#b7c4d6', '#0b1324', 'footer copy'],
    ['#c4d3e4', '#0b1324', 'footer links'],
    ['#67e8f9', '#0b1324', 'dark-surface accent text'],
    ['#ffffff', '#0e7490', 'primary CTA'],
    ['#ffffff', '#155e75', 'primary CTA hover'],
    ['#ffffff', '#164e63', 'selected text'],
    ['#0b1324', '#67e8f9', 'provider CTA text'],
  ];
  for (const [foreground, background, label] of pairs) {
    const ratio = contrastRatio(foreground, background);
    assert.ok(ratio >= 4.5, `${label}: ${foreground} on ${background} is ${ratio.toFixed(2)}:1`);
  }
});

test('Python and TypeScript match for median, mean, retry, and correct-answer cost', () => {
  const jina = providerBySlug.get('jina');
  const args = {
    monthly_pages: 100_000,
    js_pct: 0.3,
    stealth_pct: 0.1,
    success_rate: 0.85,
    retry_multiplier: 1.5,
    llm_input_usd_per_1m: 2.5,
    median_tokens_per_page: 5_594,
    mean_tokens_per_page: 64_854.95,
  };
  const tsCost = calculateProviderWorkloadCost(
    jina, args.monthly_pages, args.js_pct, args.stealth_pct, undefined,
    args.success_rate, args.retry_multiplier, args.llm_input_usd_per_1m,
    args.median_tokens_per_page, args.mean_tokens_per_page,
  );
  const pyCost = pythonCost(jina, args);
  for (const key of [
    'monthly_cost_usd', 'effective_cost_per_1k_usd', 'llm_typical_per_1k_usd',
    'llm_worst_per_1k_usd', 'llm_typical_monthly_usd', 'llm_worst_monthly_usd',
    'total_typical_monthly_usd', 'total_typical_per_1k_usd',
    'total_worst_monthly_usd', 'total_worst_per_1k_usd',
  ]) assert.equal(tsCost[key], pyCost[key], `Python / TypeScript ${key}`);
  closeTo(tsCost.llm_typical_per_1k_usd, 20.9775, 'Jina retry-adjusted median read cost');
  closeTo(tsCost.llm_worst_per_1k_usd, 243.206063, 'Jina retry-adjusted mean read cost');

  const correctCost = calculateCostPerCorrectAnswer(12, 0.5, 3);
  assert.equal(correctCost, 30);
  assert.equal(calculateCostPerCorrectAnswer(12, 0), null);
  assert.equal(calculateCostPerCorrectAnswer(12, undefined), null);
  assert.equal(calculateCostPerCorrectAnswer(12, 0.5, null), null);
  const pythonCorrectCode = [
    'from bench.cost_model import calculate_cost_per_correct_answer',
    'print(calculate_cost_per_correct_answer(12, 0.5, 3))',
  ].join('\n');
  const pythonCorrect = spawnSync('python3', ['-c', pythonCorrectCode], {
    cwd: projectRoot,
    encoding: 'utf8',
  });
  assert.equal(pythonCorrect.status, 0, pythonCorrect.stderr);
  assert.equal(Number(pythonCorrect.stdout.trim()), correctCost);
});

test('Bright Data without live tokens keeps downstream LLM and total costs unknown', () => {
  const brightData = providerBySlug.get('brightdata');
  const cost = calculateProviderWorkloadCost(
    brightData, 10_000, 0, 0, undefined, 1, 1.5, 2.5,
  );
  assert.ok(cost.monthly_cost_usd > 0);
  for (const key of [
    'llm_typical_monthly_usd', 'llm_typical_per_1k_usd',
    'llm_worst_monthly_usd', 'llm_worst_per_1k_usd',
    'total_typical_monthly_usd', 'total_typical_per_1k_usd',
    'total_worst_monthly_usd', 'total_worst_per_1k_usd',
  ]) assert.equal(cost[key], null, `Bright Data ${key}`);
  const pyCost = pythonCost(brightData, {
    monthly_pages: 10_000,
    js_pct: 0,
    stealth_pct: 0,
    retry_multiplier: 1.5,
    llm_input_usd_per_1m: 2.5,
  });
  assert.equal(pyCost.llm_typical_per_1k_usd, null);
  assert.equal(pyCost.total_typical_monthly_usd, null);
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
    `Sitemap: ${origin}/sitemap.xml\nAgentmap: ${origin}/.well-known/ard.json`,
  ].sort());
  for (const file of ['llms.txt', 'llms-full.txt']) {
    const digest = readFileSync(`${distRoot}/${file}`, 'utf8');
    assert.ok(digest.startsWith('# CrawlBench'), `${file} starts with the CrawlBench H1`);
    assert.match(digest, /\[[^\]]+\]\(https:\/\/[^)\s]+\)/, `${file} contains standard Markdown links`);
    assert.ok(digest.includes(`${origin}/sitemap.xml`), file);
    assert.ok(digest.includes(`${origin}/methodology/`), file);
    assert.doesNotMatch(digest, /\b(?:NaN|undefined|null)\b/i, file);
  }
  const llms = readFileSync(`${distRoot}/llms.txt`, 'utf8');
  for (const path of [
    '/', '/#calculator', '/compare/', '/scenarios/', '/methodology/',
    ...catalog.providers.map(provider => `/providers/${provider.slug}/`),
    '/llms-full.txt', '/results.json', '/.well-known/ard.json', '/sitemap.xml',
  ]) assert.ok(llms.includes(`(${origin}${path})`), `llms.txt missing Markdown link to ${path}`);

  const headers = readFileSync(`${distRoot}/_headers`, 'utf8').trim().split(/\n\n+/);
  assert.ok(headers.includes('/*\n  X-Content-Type-Options: nosniff\n  Referrer-Policy: strict-origin-when-cross-origin\n  X-Frame-Options: SAMEORIGIN'));
  assert.ok(headers.includes('/_astro/*\n  Cache-Control: public, max-age=31536000, immutable'));
  for (const path of ['/llms.txt', '/llms-full.txt', '/sitemap.xml', '/robots.txt']) {
    assert.ok(headers.includes(`${path}\n  Cache-Control: public, max-age=300`), path);
  }
  for (const path of ['/.well-known/ard.json', '/results.json']) {
    assert.ok(headers.includes(`${path}\n  Content-Type: application/json; charset=utf-8\n  Cache-Control: public, max-age=300`), path);
  }

  const ard = JSON.parse(readFileSync(`${distRoot}/.well-known/ard.json`, 'utf8'));
  assert.equal(ard.specVersion, '1.0');
  assert.equal(ard.host?.displayName, 'CrawlBench');
  assert.equal(ard.host?.identifier, 'did:web:crawlbench.dev');
  assert.equal(ard.host?.documentationUrl, 'https://crawlbench.dev/llms.txt');
  assert.equal(ard.entries?.length, 1);
  const [entry] = ard.entries;
  assert.ok(entry.identifier.startsWith('urn:air:'));
  assert.equal(Object.hasOwn(entry, 'url') !== Object.hasOwn(entry, 'data'), true, 'ARD entry uses exactly one of url or data');
  assert.ok(Array.isArray(entry.representativeQueries));
  assert.ok(entry.representativeQueries.length >= 2 && entry.representativeQueries.length <= 5);
  const publicResults = JSON.parse(readFileSync(`${distRoot}/results.json`, 'utf8'));
  assert.deepEqual(publicResults.benchmark_results, results, 'public results are emitted from data/results.json');
  assert.deepEqual(publicResults.provider_catalog, catalog, 'public provider catalog is emitted from data/providers.json');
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
    'results.json',
    '.well-known/ard.json',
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
  assert.match(home, /id="cb-llm-price"/);
  assert.match(home, /id="cb-retry-factor"/);
  assert.match(home, /<link rel="ard" href="\/\.well-known\/ard\.json"/);
  assert.doesNotMatch(home, /\b(?:NaN|undefined|null)\b/i);
  assert.doesNotMatch(home, /\/providers\/\$\{/);
  assert.match(home, /<style\b[^>]*>[\s\S]*?<\/style>/i, 'homepage contains inlined CSS');
  assert.doesNotMatch(home, /<link\b(?=[^>]*\bhref="[^"]*\/_astro\/[^"]+\.css(?:\?[^"]*)?")(?=[^>]*\brel="[^"]*stylesheet")[^>]*>/i, 'homepage has no external render-blocking Astro stylesheet');
  const homeCss = [...home.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map(match => match[1]).join('\n');
  assert.match(homeCss, /\.calc-table-wrap(?:\[[^\]]+\])?\s+\.winner-pill\s*\{/, 'dynamic winner pill keeps its calculator style');
  assert.match(homeCss, /\.calc-table-wrap(?:\[[^\]]+\])?\s+\.winner-row\s*\{/, 'dynamic winner row keeps its calculator style');
  const providerCtas = [...home.matchAll(/<a\b[^>]*class="[^"]*\bcta-pill\b[^"]*"[^>]*>(?:Website|Partner link)\s+↗<\/a>/gi)];
  assert.ok(providerCtas.length > 0, 'homepage has provider website CTA pills');
  const providerCtaLabels = providerCtas.map(([anchor]) => anchor.match(/\baria-label="([^"]+)"/)?.[1]);
  assert.ok(providerCtaLabels.every(Boolean), 'each provider CTA has an explicit accessible name');
  assert.equal(new Set(providerCtaLabels).size, providerCtaLabels.length, 'provider CTA accessible names are unique');
  const websiteCtaLabels = providerCtas
    .filter(([anchor]) => anchor.includes('>Website ↗</a>'))
    .map(([anchor]) => anchor.match(/\baria-label="([^"]+)"/)?.[1]);
  assert.ok(websiteCtaLabels.length >= 4, 'the leaderboard has at least four Website CTAs');
  assert.equal(new Set(websiteCtaLabels).size, websiteCtaLabels.length, 'Website CTA labels distinguish each provider');
  for (const [anchor] of providerCtas) {
    const label = anchor.match(/\baria-label="([^"]+)"/)?.[1] ?? '';
    assert.equal(label.endsWith(anchor.includes('>Partner link ↗</a>') ? 'partner website' : 'official website'), true);
  }
  assert.match(readFileSync(`${distRoot}/robots.txt`, 'utf8'), new RegExp(`Agentmap: ${origin.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/\\.well-known/ard\\.json`));
  const calculatorData = JSON.parse(home.match(/<script type="application\/json" id="cb-calc-data">([\s\S]*?)<\/script>/)?.[1] ?? '{}');
  const brightDataConfig = calculatorData.providers.find(provider => provider.slug === 'brightdata');
  assert.ok(brightDataConfig);
  assert.equal(Object.hasOwn(brightDataConfig, 'medianTokens'), false);
  assert.equal(Object.hasOwn(brightDataConfig, 'meanTokens'), false);
  for (const result of results.providers.filter(provider => provider.measurement_status === 'live_measured')) {
    const config = calculatorData.providers.find(provider => provider.slug === result.slug);
    assert.ok(config, `missing calculator config for ${result.slug}`);
    assert.equal(config.medianTokens, result.median_tokens, `${result.slug} median token input`);
    assert.equal(config.meanTokens, result.avg_tokens, `${result.slug} mean token input`);
  }
  const defaultHeader = home.match(/<thead\b[^>]*id="cb-calc-head"[^>]*>[\s\S]*?<tr\b[^>]*>([\s\S]*?)<\/tr>/)?.[1] ?? '';
  assert.equal([...defaultHeader.matchAll(/<th\b/g)].length, 7, 'default extraction table keeps seven columns');
  assert.match(home, /data-llm-price="0" aria-pressed="true"/);
  assert.match(home, /data-retry-factor="1" aria-pressed="true"/);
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
  const notFound = readFileSync(`${distRoot}/404.html`, 'utf8');
  assert.match(notFound, /name="robots"\s+content="noindex"/i, '404.html must carry noindex');
  assert.match(notFound, /<link rel="ard" href="\/\.well-known\/ard\.json"/, '404 layout includes ARD discovery');
  assert.doesNotMatch(home, /\/providers\/\$\{/, 'homepage script must not expose literal template URL /providers/${...} to crawlers');
});
