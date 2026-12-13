import type { APIRoute } from 'astro';
import { getAllComparisonPairs, getBenchmarkSnapshot, getScenarios, displayDate } from '../lib/bench-data.ts';
export const prerender = true;
function xml(value: string) { return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&apos;'); }
export const GET: APIRoute = ({ site }) => {
  const base = site ?? 'https://crawlbench.pages.dev';
  const data = getBenchmarkSnapshot();
  const lastmod = displayDate(data.generatedAt, data.pricingVerifiedAt);
  const routes = [
    '/', '/compare/', ...getAllComparisonPairs().map(pair => `/compare/${pair.pairSlug}/`),
    ...data.providers.map(provider => `/providers/${provider.slug}/`),
    '/scenarios/', ...getScenarios().map(scenario => `/scenarios/${scenario.slug}/`), '/methodology/',
  ];
  const entries = routes.map(path => `  <url><loc>${xml(new URL(path, base).toString())}</loc><lastmod>${lastmod}</lastmod></url>`).join('\n');
  const body = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries}\n</urlset>\n`;
  return new Response(body, { headers: { 'Content-Type': 'application/xml; charset=utf-8' } });
};
