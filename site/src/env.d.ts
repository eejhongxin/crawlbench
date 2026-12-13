/// <reference types="astro/client" />

// The offline toolchain omits @types/node. Only these build-time operations are used.
declare module 'node:fs' {
  export function readFileSync(path: URL, encoding: 'utf8'): string;
  export function readdirSync(path: URL): string[];
}

interface ImportMetaEnv {
  readonly PUBLIC_CF_ANALYTICS_TOKEN?: string;
  readonly PUBLIC_AFFILIATE_FIRECRAWL_URL?: string;
  readonly PUBLIC_AFFILIATE_APIFY_URL?: string;
  readonly PUBLIC_AFFILIATE_SCRAPINGBEE_URL?: string;
  readonly PUBLIC_AFFILIATE_BRIGHTDATA_URL?: string;
}
