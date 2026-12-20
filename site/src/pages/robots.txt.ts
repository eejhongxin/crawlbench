import type { APIRoute } from 'astro';

export const prerender = true;

export const GET: APIRoute = ({ site }) => {
  const origin = site?.toString().replace(/\/$/, '') ?? 'https://crawlbench.dev';
  const agents = ['*', 'OAI-SearchBot', 'ChatGPT-User', 'GPTBot', 'PerplexityBot', 'ClaudeBot', 'Google-Extended', 'Applebot-Extended', 'Bingbot'];
  const rules = agents.map(agent => `User-agent: ${agent}\nAllow: /`).join('\n\n');
  return new Response(`${rules}\n\nSitemap: ${origin}/sitemap.xml\nAgentmap: ${origin}/.well-known/ard.json\n`, {
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
};
