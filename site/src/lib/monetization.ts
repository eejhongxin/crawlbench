import type { MergedProvider } from './bench-data.ts';

export const analyticsToken = import.meta.env?.PUBLIC_CF_ANALYTICS_TOKEN?.trim() ?? '';
export const affiliateDisclosure = 'We may earn a commission through some provider links. This never affects scores or rankings.';
const affiliateVariables: Record<string, string> = {
  firecrawl: 'PUBLIC_AFFILIATE_FIRECRAWL_URL',
  apify: 'PUBLIC_AFFILIATE_APIFY_URL',
  scrapingbee: 'PUBLIC_AFFILIATE_SCRAPINGBEE_URL',
  brightdata: 'PUBLIC_AFFILIATE_BRIGHTDATA_URL',
};

export function getProviderCta(provider: MergedProvider, env: Partial<ImportMetaEnv> = import.meta.env ?? {}) {
  const href = env[affiliateVariables[provider.slug]]?.trim() || provider.website_url;
  const isAffiliate = href !== provider.website_url;
  return {
    href,
    isAffiliate,
    rel: isAffiliate ? 'sponsored noopener noreferrer' : 'noopener noreferrer',
    label: `Visit ${provider.name} website`,
    ...(isAffiliate && provider.slug === 'firecrawl'
      ? { promoNote: '10% off first purchase' }
      : {}),
  };
}
