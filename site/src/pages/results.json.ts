import type { APIRoute } from 'astro';
import { readFileSync } from 'node:fs';

export const prerender = true;

const resultsFile = new URL('../../../data/results.json', import.meta.url);
const providersFile = new URL('../../../data/providers.json', import.meta.url);

export const GET: APIRoute = () => {
  const payload = {
    benchmark_results: JSON.parse(readFileSync(resultsFile, 'utf8')),
    provider_catalog: JSON.parse(readFileSync(providersFile, 'utf8')),
  };
  return new Response(`${JSON.stringify(payload, null, 2)}\n`, {
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
};
