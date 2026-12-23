import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import {
  calculateCostPerCorrectAnswer,
  calculateProviderWorkloadCost,
  presets,
  roundEven,
} from '../src/lib/cost-model.ts';
import { getAllComparisonPairs, shortName } from '../src/lib/bench-data.ts';
import { affiliateDisclosure, getProviderCta } from '../src/lib/monetization.ts';

const distRoot = fileURLToPath(new URL('../dist/', import.meta.url));
const projectRoot = fileURLToPath(new URL('../../', import.meta.url));
const catalog = JSON.parse(readFileSync(new URL('../../data/providers.json', import.meta.url), 'utf8'));
const results = JSON.parse(readFileSync(new URL('../../data/results.json', import.meta.url), 'utf8'));
const resultBySlug = new Map(results.providers.map(result => [result.slug, result]));
const providerBySlug = new Map(catalog.providers.map(provider => [provider.slug, provider]));
const origin = new URL(process.env.SITE_URL || 'https://crawlbench.dev').origin;
const indexNowKey = 'c7b4e91a8f3d4206b5e1a9d04c8f2371';
const scenarioSlugs = ['cheapest-js-rendering', 'best-for-tables-and-code', 'anti-bot-stealth-cost', 'self-hosted-vs-managed'];
const python = process.platform === 'win32' ? 'python' : 'python3';
const firecrawlPromo = '10% off first purchase';
const disclosure = 'We may earn a commission through some provider links. This never affects scores or rankings.';
const obsoleteLinkLabels = /Paid\s+link|Partner(?:\s+link)?\s*↗|via partner link|cta-partner/i;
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
  const result = spawnSync(python, ['-c', code, JSON.stringify(payload)], {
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
      assert.equal(cta.rel, 'noopener noreferrer');
      assert.equal(cta.label, `Visit ${provider.name} website`);
      assert.ok(!Object.hasOwn(cta, 'promoNote'), provider.slug);
    }
  }
});

test('only an active Firecrawl affiliate link carries the first-purchase offer', () => {
  const affiliates = ['firecrawl', 'apify', 'scrapingbee', 'brightdata'];
  const env = Object.fromEntries(affiliates.map(slug => [
    `PUBLIC_AFFILIATE_${slug.toUpperCase()}_URL`, ` https://example.test/${slug} `,
  ]));
  for (const provider of catalog.providers) {
    const cta = getProviderCta(provider, env);
    const active = affiliates.includes(provider.slug);
    assert.equal(cta.isAffiliate, active);
    assert.equal(cta.href, active ? `https://example.test/${provider.slug}` : provider.website_url);
    assert.equal(cta.rel, active ? 'sponsored noopener noreferrer' : 'noopener noreferrer');
    assert.equal(cta.label, `Visit ${provider.name} website`);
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
    ['#475569', '#ffffff', 'leaderboard and calculator disclosures on white'],
    ['#475569', '#ecfdf5', 'muted text on winner green'],
    ['#475569', '#fef3c7', 'muted text on amber'],
    ['#475569', '#f8fafc', 'scenario and comparison disclosures on page background'],
    ['#e2e8f0', '#102039', 'provider CTA disclosure'],
    ['#0e7490', '#ffffff', 'accent text on white'],
    ['#0e7490', '#ecfdf5', 'accent text on winner green'],
    ['#0e7490', '#fef3c7', 'accent text on amber'],
    ['#0e7490', '#f8fafc', 'accent text on page background'],
    ['#526176', '#f1f5f9', 'table headings'],
    ['#5b6d82', '#ffffff', 'provider details links'],
    ['#1e3a5f', '#f1f5f9', 'provider website pill'],
    ['#0f2744', '#e2edf7', 'provider pill hover'],
    ['#1e3a5f', '#ffffff', 'calculator site link'],
    ['#1e3a5f', '#ecfdf5', 'calculator site link on winner row'],
    ['#047857', '#ffffff', 'comparison promo note'],
    ['#a7f3d0', '#102039', 'provider promo note'],
    ['#92400e', '#fef3c7', 'mid multiplier pill'],
    ['#92400e', '#ffffff', 'mid multiplier on white'],
    ['#92400e', '#ecfdf5', 'mid multiplier on winner row'],
    ['#047857', '#d1fae5', 'flat multiplier pill'],
    ['#047857', '#ecfdf5', 'winner pill and promo tag'],
    ['#be123c', '#ffe4e6', 'high multiplier pill'],
    ['#166534', '#dcfce7', 'live status pill'],
    ['#854d0e', '#fef3c7', 'pending status pill'],
    ['#91a1b8', '#0b1324', 'header brand caption'],
    ['#d0d8e6', '#0b1324', 'header navigation'],
    ['#b7c4d6', '#0b1324', 'footer copy'],
    ['#c4d3e4', '#0b1324', 'footer links'],
    ['#67e8f9', '#0b1324', 'dark-surface accent text'],
    ['#e2e8f0', '#101827', 'methodology reproduction commands'],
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
  const pythonCorrect = spawnSync(python, ['-c', pythonCorrectCode], {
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

test('social artwork, two icon sizes and public IndexNow verification file ship intact', postBuild, () => {
  for (const asset of ['favicon.svg', 'favicon.ico', 'og-card.png', `${indexNowKey}.txt`]) {
    assert.deepEqual(readFileSync(`${distRoot}/${asset}`), readFileSync(new URL(`../public/${asset}`, import.meta.url)), asset);
  }
  const svg = readFileSync(`${distRoot}/favicon.svg`, 'utf8');
  assert.match(svg, /rx="7" fill="#0b1324"/);
  assert.equal(svg.match(/stroke="#67e8f9"/g)?.length, 2);
  assert.match(svg, /stroke="#ffffff"/);
  const ico = readFileSync(`${distRoot}/favicon.ico`);
  assert.deepEqual([...ico.subarray(0, 6)], [0, 0, 1, 0, 2, 0]);
  assert.deepEqual([6, 22].map(offset => [ico[offset], ico[offset + 1]]), [[16, 16], [32, 32]]);
  const png = readFileSync(`${distRoot}/og-card.png`);
  assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  assert.equal(png.toString('ascii', 12, 16), 'IHDR');
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1200, 630]);
  assert.ok(png.length < 120 * 1024, `og-card.png is ${png.length} bytes`);
  assert.equal(readFileSync(`${distRoot}/${indexNowKey}.txt`, 'utf8'), `${indexNowKey}\n`);
});

test('llms.txt findings track the measured snapshot and audited stealth rates', postBuild, () => {
  const findings = readFileSync(`${distRoot}/llms.txt`, 'utf8').split('## Findings\n')[1]?.split('\n## ')[0];
  assert.ok(findings);
  const measured = results.providers.filter(r => r.measurement_status === 'live_measured');
  const fastest = Math.min(...measured.map(r => r.p50_ms).filter(Number.isFinite));
  for (const result of results.providers) {
    const name = shortName(providerBySlug.get(result.slug));
    const line = findings.split('\n').find(text => text.startsWith(`- ${name} — `));
    if (result.measurement_status !== 'live_measured') {
      assert.equal(line, undefined, name);
      continue;
    }
    assert.ok(line?.includes(`${result.success_rate}% pass`), name);
    if (result.slug === 'jina') {
      assert.ok(line.includes(`${result.median_tokens.toLocaleString('en-US')} median tokens`));
      assert.ok(line.includes(`${result.avg_tokens.toLocaleString('en-US')} mean`));
      const sqlite = result.page_results.find(row => row.item_id === 'sqlite-select' && row.passed);
      if (sqlite) assert.ok(line.includes(`${sqlite.md_tokens.toLocaleString('en-US')}-token SQLite SELECT`));
      continue;
    }
    assert.ok(line.includes(`${result.p50_ms.toFixed(2)} ms P50`), name);
    assert.equal(line.includes('fastest measured'), result.p50_ms === fastest, name);
    assert.ok(line.includes(`${result.structure_fidelity.toFixed(2)} structure fidelity`), name);
    const cost = result.slug === 'firecrawl' ? providerBySlug.get(result.slug).cost_per_1k_pages_usd.static
      : result.pricing_benchmark.effective_cost_per_1k_usd;
    assert.ok(line.includes(`$${cost.toFixed(3)}/1k`), name);
    if (result.slug === 'scrapfly') assert.ok(line.includes(`${result.cleanliness_score.toFixed(2)} cleanliness`));
    if (result.slug === 'tavily' && Number.isFinite(result.table_fidelity)) assert.ok(line.includes(`${result.table_fidelity}% table fidelity`));
  }
  for (const slug of ['scrapingbee', 'scrapfly', 'apify', 'brightdata', 'firecrawl']) {
    const provider = providerBySlug.get(slug);
    assert.ok(findings.replaceAll(/[()]/g, '').includes(`${shortName(provider)} ${provider.multipliers.stealth_antibot}x`), slug);
  }
  for (const term of ['$/1M tokens', 'median vs mean', 'retry factor']) assert.ok(findings.includes(term), term);
});

test('robots, crawler digests and Pages headers match the production build', postBuild, () => {
  const robots = readFileSync(`${distRoot}/robots.txt`, 'utf8').trim().split(/\n\n+/);
  const agents = ['*', 'OAI-SearchBot', 'ChatGPT-User', 'GPTBot', 'PerplexityBot', 'ClaudeBot', 'Google-Extended', 'Applebot-Extended', 'Bingbot'];
  assert.deepEqual(robots, [
    ...agents.map(agent => `User-agent: ${agent}\nAllow: /`),
    `Sitemap: ${origin}/sitemap.xml\nAgentmap: ${origin}/.well-known/ard.json`,
  ]);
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
  assert.ok(headers.includes('/*\n  X-Content-Type-Options: nosniff\n  Referrer-Policy: strict-origin-when-cross-origin\n  X-Frame-Options: SAMEORIGIN\n  Cross-Origin-Opener-Policy: same-origin\n  Permissions-Policy: camera=(), microphone=(), geolocation=()'));
  assert.ok(headers.includes('/_astro/*\n  Cache-Control: public, max-age=31536000, immutable'));
  for (const path of ['/favicon.svg', '/favicon.ico', '/og-card.png']) {
    assert.ok(headers.includes(`${path}\n  Cache-Control: public, max-age=86400`), path);
  }
  for (const path of ['/llms.txt', '/llms-full.txt', '/sitemap.xml', '/robots.txt', `/${indexNowKey}.txt`]) {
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

// Astro escapes text nodes and attribute values differently, including &amp; vs &#38;.
const decodeHtml = text => text.replace(/&(?:amp|#38);/g, '&').replaceAll('&quot;', '"').replaceAll('&#39;', "'");
const attr = (tag, name) => decodeHtml(tag.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1] ?? '');

function checkMetadata(html, path) {
  const head = html.split('</head>')[0];
  const title = decodeHtml(head.match(/<title>(.*?)<\/title>/)?.[1] ?? '');
  const meta = Object.fromEntries([...head.matchAll(/<meta\b[^>]*>/g)].map(([tag]) =>
    [attr(tag, 'name') || attr(tag, 'property'), attr(tag, 'content')]));
  const description = meta.description ?? '';
  const [min, max] = path.startsWith('scenarios/') ? [100, 155]
    : path.startsWith('providers/') ? [115, 160]
    : path.includes('-vs-') ? [110, 160] : [85, 160];
  assert.ok(title.length >= 25 && title.length <= 65, `${path} title (${title.length}): ${title}`);
  assert.ok(description.length >= min && description.length <= max, `${path} description (${description.length}): ${description}`);
  assert.doesNotMatch(meta.robots ?? '', /noindex/i, path);
  assert.match(head, /<link rel="icon" type="image\/svg\+xml" href="\/favicon\.svg"/, path);
  assert.match(head, /<link rel="icon" href="\/favicon\.ico" sizes="32x32"/, path);
  for (const network of ['og', 'twitter']) {
    assert.equal(meta[`${network}:title`], title, path);
    assert.equal(meta[`${network}:description`], description, path);
    assert.equal(meta[`${network}:image`], `${origin}/og-card.png`, path);
  }
  assert.equal(meta['og:image:width'], '1200', path);
  assert.equal(meta['og:image:height'], '630', path);
  assert.equal(meta['og:image:alt'], `CrawlBench — Open-source ${results.dataset_items}-URL Web-to-Markdown API benchmark and hidden-cost calculator`, path);
  assert.equal(meta['twitter:card'], 'summary_large_image', path);
}

test('built disclosure intros and footnotes use normal type and meet WCAG AA contrast', postBuild, () => {
  assert.equal(affiliateDisclosure, disclosure);
  for (const [path, notes] of [
    ['index.html', [['.section-heading p', 'body'], ['.calc-intro p', '.panel'], ['.table-foot', '.panel'], ['.calc-disclosure', '.panel']]],
    [`scenarios/${scenarioSlugs[0]}/index.html`, [['.section-heading p', 'body'], ['.table-note', 'body']]],
    [`compare/${getAllComparisonPairs()[0].pairSlug}/index.html`, [['.cta-disclosure', 'body']]],
    ['providers/firecrawl/index.html', [['.cta-disclosure', '.provider-cta']]],
  ]) {
    const html = readFileSync(`${distRoot}/${path}`, 'utf8');
    const css = [...html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map(match => match[1]).join('\n')
      .replace(/\[data-astro-cid-[\w-]+\]/g, '');
    function declarations(selector) {
      const rules = [...css.matchAll(new RegExp(`${selector.replace('.', '\\.')}\\s*\\{([^}]*)\\}`, 'g'))];
      return Object.fromEntries(rules.flatMap(match => match[1].split(';'))
        .filter(Boolean).map(decl => decl.split(':').map(value => value.trim())));
    }
    for (const [selector, surface] of notes) {
      const styles = declarations(selector);
      const label = `${path} ${selector}`;
      const size = Number(styles['font-size']?.match(/^([\d.]+)rem$/)?.[1]);
      const intro = selector.endsWith(' p');
      assert.ok(intro ? size >= 0.8 : size >= 0.72 && size <= 0.75, `${label} font size`);
      assert.match(styles['font-weight'] ?? 'normal', /^(normal|400)$/, label);
      assert.equal(styles.opacity ?? '1', '1', label);
      assert.match(styles.color, /^#[a-f\d]{6}$/i, label);
      const rule = declarations(surface);
      const background = rule['background-color'] ?? rule.background;
      assert.match(background, /^#[a-f\d]{6}$|^#fff$/i, `${path} ${surface}`);
      const ratio = contrastRatio(styles.color, background === '#fff' ? '#ffffff' : background);
      assert.ok(ratio >= 4.5, `${label} on ${background}: ${ratio.toFixed(2)}:1`);
    }
  }
});

function checkAttribution(link, cta) {
  assert.equal(attr(link, 'rel'), cta.isAffiliate ? 'sponsored noopener noreferrer' : 'noopener noreferrer');
  assert.doesNotMatch(link, /aria-describedby/);
}

test('provider tables have plain disclosures above and below, and accessible website links', postBuild, () => {
  const home = readFileSync(`${distRoot}/index.html`, 'utf8');
  const tables = [
    ['leaderboard', home.match(/<section\b[^>]*id="leaderboard"[\s\S]*?<\/section>/)?.[0]],
    ['calculator', home.match(/<section\b[^>]*id="calculator"[\s\S]*?<\/section>/)?.[0]],
    ...scenarioSlugs.map(slug => {
      const html = readFileSync(`${distRoot}/scenarios/${slug}/index.html`, 'utf8');
      return [slug, html.match(/<section\b[^>]*>[\s\S]*?<\/section>/g)?.find(section => section.includes('<table'))];
    }),
  ];
  const details = new Set();
  for (const [name, table] of tables) {
    assert.ok(table, `${name} table section`);
    const calc = name === 'calculator';
    const beforeTable = table.slice(0, table.indexOf('<table'));
    const heading = calc ? 'calc-intro' : 'section-heading';
    const intro = beforeTable.match(new RegExp(`<div class="${heading}"[^>]*>.*?<h2\\b[^>]*>.*?</h2>\\s*<p\\b[^>]*>([^<]*)</p>`, 's'));
    assert.ok(intro?.[1].trim().endsWith(disclosure), `${name} plain disclosure before the table`);
    assert.equal(beforeTable.split(disclosure).length, 2, `${name} one intro disclosure`);
    if (calc) assert.ok(beforeTable.indexOf(disclosure) < beforeTable.indexOf('class="preset-row"'));
    const labels = new Set();
    const rows = [...table.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/g)].filter(([row]) => row.includes('<td'));
    assert.equal(rows.length, catalog.providers.length, name);
    const noteClass = calc ? 'calc-disclosure' : name === 'leaderboard' ? 'table-foot' : 'table-note';
    const note = table.match(/<\/table>\s*<\/div>\s*<p\b([^>]*)>([\s\S]*?)<\/p>/);
    assert.equal(attr(note?.[1] ?? '', 'class'), noteClass, name);
    assert.doesNotMatch(note[2], /<(?:strong|b|br)\b|Compensation never affects/i, name);
    assert.equal(note[2].split(disclosure).length, 2, `${name} one disclosure`);
    assert.ok(note[2].trim().endsWith(` ${disclosure}`), `${name} ends with the plain inline disclosure`);
    for (const [row] of rows) {
      const cells = [...row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/g)];
      const cell = cells[scenarioSlugs.includes(name) ? 1 : 0][1];
      const slug = cell.match(/href="\/providers\/([^/]+)\/"/)?.[1];
      const provider = providerBySlug.get(slug);
      assert.ok(provider, `${name} missing internal provider link`);
      const cta = getProviderCta(provider, process.env);
      const links = [...cell.matchAll(/<a\b[^>]*>([\s\S]*?)<\/a>/g)];
      const external = links.filter(([a]) => attr(a, 'class').split(' ').includes(calc ? 'calc-cta' : 'cta-pill'));
      assert.equal(external.length, 1, `${name}/${slug}`);
      const [[link, text]] = external;
      assert.equal(attr(link, 'href'), cta.href, `${name}/${slug}`);
      checkAttribution(link, cta);
      assert.equal(attr(link, 'class'), calc ? 'calc-cta' : 'cta-pill cta-direct');
      assert.equal(text.trim(), calc ? 'Site ↗' : 'Website ↗');
      assert.doesNotMatch(link, /aria-labelledby/);
      const label = attr(link, 'aria-label');
      assert.equal(label, `${provider.name} ${calc ? 'site' : 'website'}`);
      labels.add(label);
      const promo = cell.match(/<span class="promo-tag"[^>]*>(.*?)<\/span>/)?.[1];
      assert.equal(promo, calc ? undefined : cta.promoNote, `${name}/${slug} promo`);
      if (name === 'leaderboard') {
        const detailLinks = links.filter(([, text]) => text.trim() === 'Details →');
        assert.equal(detailLinks.length, 1, slug);
        const [[detail]] = detailLinks;
        assert.equal(attr(detail, 'href'), `/providers/${slug}/`);
        assert.equal(attr(detail, 'aria-label'), `View ${provider.name} benchmark details`);
        details.add(attr(detail, 'aria-label'));
      }
    }
    assert.equal(labels.size, catalog.providers.length, `${name} accessible provider names`);
  }
  assert.equal(details.size, catalog.providers.length, 'unique Details labels');
});

test('comparison and provider CTAs keep neutral labels, attribution and nearby disclosures', postBuild, () => {
  function checkCard(card, provider) {
    const cta = getProviderCta(provider, process.env);
    const [link, text] = card.match(/<a\b[^>]*>(.*?)<\/a>/) ?? [];
    assert.ok(link, provider.slug);
    assert.equal(attr(link, 'href'), cta.href);
    checkAttribution(link, cta);
    assert.equal(decodeHtml(text), `Visit ${provider.name} website ↗`);
    assert.equal(card.match(/<small class="promo-note"[^>]*>(.*?)<\/small>/)?.[1], cta.promoNote);
  }
  for (const provider of catalog.providers) {
    const html = readFileSync(`${distRoot}/providers/${provider.slug}/index.html`, 'utf8');
    const card = html.match(/<div class="provider-cta"[^>]*>[\s\S]*?<\/div>\s*<a\b[^>]*>[^<]*<\/a>\s*<\/div>/)?.[0] ?? '';
    assert.match(card, /<span class="eyebrow"[^>]*>Provider website<\/span>/);
    assert.equal(card.match(/<small class="cta-disclosure"[^>]*>(.*?)<\/small>/)?.[1], disclosure);
    checkCard(card, provider);
  }
  for (const { pairSlug, a, b } of getAllComparisonPairs()) {
    const html = readFileSync(`${distRoot}/compare/${pairSlug}/index.html`, 'utf8');
    const grid = html.match(/<section class="cta-grid"[^>]*>([\s\S]*?)<\/section>\s*<p class="cta-disclosure"[^>]*>(.*?)<\/p>/);
    assert.equal(grid?.[2], disclosure, pairSlug);
    const cards = grid[1].match(/<article\b[^>]*>[\s\S]*?<\/article>/g);
    assert.equal(cards.length, 2, pairSlug);
    checkCard(cards[0], a);
    checkCard(cards[1], b);
  }
});

test('calculator ranks live totals per 1k successes and switches back to monthly bills', postBuild, () => {
  const html = readFileSync(`${distRoot}/index.html`, 'utf8');
  const script = html.match(/<script[^>]*id="cb-calc-data"[^>]*>(.*?)<\/script>\s*<script[^>]*>([\s\S]*?)<\/script>/);
  // Run the shipped renderer with its actual inputs and only the DOM methods it uses.
  const element = () => ({
    children: [], dataset: {},
    setAttribute(name, value) { this[name] = value; },
    append(...nodes) { this.children.push(...nodes); },
    replaceChildren(...nodes) { this.children = nodes; },
    addEventListener() {},
  });
  const nodes = {};
  const getElementById = id => nodes[id] ??= element();
  for (const [input] of html.matchAll(/<input\b[^>]*>/g)) {
    const value = attr(input, 'value');
    Object.assign(getElementById(attr(input, 'id')), { value, defaultValue: value });
  }
  getElementById('cb-calc-data').textContent = script[1];
  const body = getElementById('cb-calc-rows');
  Object.defineProperty(body, 'textContent', { set() { this.replaceChildren(); } });
  const buttons = [...html.matchAll(/<button\b[^>]*data-llm-price="([^"]+)"[^>]*>/g)].map(([, llmPrice]) => ({
    ...element(), dataset: { llmPrice }, addEventListener(event, fn) { this[event] = fn; },
  }));
  const querySelectorAll = selector => selector === '[data-llm-price]' ? buttons : [];
  runInNewContext(script[2], { document: { getElementById, createElement: element, querySelectorAll } });
  for (const price of ['2.50', '0']) {
    buttons.find(button => button.dataset.llmPrice === price).click();
    const llm = price !== '0';
    const rows = body.children;
    assert.doesNotMatch(JSON.stringify(rows), obsoleteLinkLabels, `calculator rows at ${price}`);
    const slugs = rows.map(row => row.dataset.providerRow);
    assert.equal(rows.length, catalog.providers.length);
    const totals = rows.map(row => row.children[llm ? 5 : 1].textContent);
    if (llm) {
      assert.equal(slugs.at(-1), 'brightdata');
      assert.equal(totals.pop(), '—');
      if (results.generated_at.startsWith('2026-12-21')) {
        assert.deepEqual(slugs.slice(2, 4), ['scrapingbee', 'jina']);
        assert.equal(totals[slugs.indexOf('scrapingbee')], '$22.22');
        assert.equal(totals[slugs.indexOf('jina')], '$22.89');
      }
    }
    const costs = totals.map(text => Number(text.slice(1)));
    assert.ok(costs.every((cost, i) => !i || cost >= costs[i - 1]), `${price}: ${totals}`);
    rows.forEach((row, i) => {
      const provider = providerBySlug.get(slugs[i]);
      const cta = getProviderCta(provider, process.env);
      const cell = row.children[0].children;
      const pill = cell.find(node => node.className === 'winner-pill');
      assert.equal(row.className === 'winner-row', i === 0);
      assert.equal(pill?.textContent, i ? undefined : llm ? 'Lowest total' : 'Lowest bill');
      const links = cell.filter(node => node.className === 'calc-cta');
      assert.equal(links.length, 1);
      const [link] = links;
      assert.equal(link.textContent, 'Site ↗');
      assert.equal(link['aria-label'], `${provider.name} site`);
      assert.equal(link['aria-labelledby'], undefined);
      assert.equal(link.href, cta.href);
      assert.equal(link.rel, cta.isAffiliate ? 'sponsored noopener noreferrer' : 'noopener noreferrer');
      assert.equal(link['aria-describedby'], undefined);
    });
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
    'results.json',
    '.well-known/ard.json',
  ];
  for (const relativePath of requiredFiles) {
    assert.ok(existsSync(`${distRoot}/${relativePath}`), `missing dist/${relativePath}`);
  }

  const pairSlugs = getAllComparisonPairs().map(pair => pair.pairSlug);
  const providerSlugs = catalog.providers.map(provider => provider.slug);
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
  assert.equal(htmlRoutes.length, 44);
  assert.equal([...sitemap.matchAll(/<loc>/g)].length, htmlRoutes.length);
  const firecrawl = getProviderCta(providerBySlug.get('firecrawl'), process.env);
  for (const relativePath of htmlRoutes) {
    const html = readFileSync(`${distRoot}/${relativePath}`, 'utf8');
    const url = `${origin}/${relativePath.replace(/index\.html$/, '')}`;
    assert.ok(sitemap.includes(`<loc>${url}</loc>`), `sitemap missing ${url}`);
    assert.ok(html.includes(`rel="canonical" href="${url}"`), `incorrect canonical in ${relativePath}`);
    assert.ok(html.includes('href="https://github.com/eejhongxin/crawlbench"'), relativePath);
    checkMetadata(html, relativePath);
    const isScenario = scenarioSlugs.some(slug => relativePath === `scenarios/${slug}/index.html`);
    const showsFirecrawl = relativePath === 'index.html' || relativePath.includes('firecrawl') || isScenario;
    if (isScenario) {
      const verdict = html.match(/<section\b[^>]*class="answer-first"[\s\S]*?<p\b[^>]*>(.*?)<\/p>/)?.[1];
      const count = verdict?.trim().split(/\s+/).length ?? 0;
      assert.ok(count >= 60 && count <= 80, `${relativePath} answer-first verdict has ${count} words`);
    }
    assert.equal(html.split(firecrawlPromo).length - 1, Number(showsFirecrawl && firecrawl.isAffiliate), relativePath);
    assert.equal(html.includes('data-cf-beacon='), Boolean(process.env.PUBLIC_CF_ANALYTICS_TOKEN?.trim()), relativePath);
    assert.doesNotMatch(html, /\b(?:NaN|undefined|null)\b/i, `${relativePath} contains a leaked placeholder`);
    assert.match(html, /<table\b/i, `${relativePath} must contain its static data table`);
    assert.match(html, /application\/ld\+json/i, `${relativePath} must contain static JSON-LD`);
    const jsonLdBlocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)]
      .map(match => JSON.parse(match[1]));
    const datasetSchemas = jsonLdBlocks.filter(block => block['@type'] === 'Dataset');
    assert.ok(jsonLdBlocks.some(block => block['@type'] === 'FAQPage' && block.mainEntity?.length), `${relativePath} FAQPage`);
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
  assert.match(homeCss, /\.calc-table-wrap(?:\[[^\]]+\])?\s+td a\.calc-cta\s*\{[^}]*display:block/, 'dynamic CTAs have their own line');
  assert.doesNotMatch(homeCss, /\[rel[^\]]*sponsored/i, 'sponsorship must not affect CTA styling');
  assert.match(readFileSync(`${distRoot}/robots.txt`, 'utf8'), new RegExp(`Agentmap: ${origin.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/\\.well-known/ard\\.json`));
  const calculatorData = JSON.parse(home.match(/<script type="application\/json" id="cb-calc-data">([\s\S]*?)<\/script>/)?.[1] ?? '{}');
  assert.equal(calculatorData.providers.length, catalog.providers.length);
  for (const provider of catalog.providers) {
    const config = calculatorData.providers.find(p => p.slug === provider.slug);
    const cta = getProviderCta(provider, process.env);
    assert.equal(config.label, provider.name);
    assert.equal(config.ctaHref, cta.href);
    assert.equal(config.ctaRel, cta.rel);
  }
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
  for (const path of [...allHtmlFiles, '404.html']) {
    const source = readFileSync(`${distRoot}/${path}`, 'utf8');
    assert.doesNotMatch(source, obsoleteLinkLabels, path);
    assert.doesNotMatch(source, /NaN|undefined|null/, `${path} leaked placeholder`);
    assert.doesNotMatch(source, /<link\b[^>]*href="[^"]*\/_astro\/[^"]+\.css\b/i, `${path} external CSS`);
  }
  const notFound = readFileSync(`${distRoot}/404.html`, 'utf8');
  assert.match(notFound, /name="robots"\s+content="noindex"/i, '404.html must carry noindex');
  assert.match(notFound, /<link rel="ard" href="\/\.well-known\/ard\.json"/, '404 layout includes ARD discovery');
  assert.doesNotMatch(home, /\/providers\/\$\{/, 'homepage script must not expose literal template URL /providers/${...} to crawlers');
});
