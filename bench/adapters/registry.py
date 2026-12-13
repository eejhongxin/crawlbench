"""Stable adapter registry."""

from .apify import ApifyAdapter
from .brightdata import BrightDataAdapter
from .crawl4ai_adapter import Crawl4AIAdapter
from .firecrawl import FirecrawlAdapter
from .jina import JinaAdapter
from .scrapfly import ScrapflyAdapter
from .scrapingbee import ScrapingBeeAdapter
from .tavily import TavilyAdapter

_ADAPTERS = {
    "firecrawl": FirecrawlAdapter,
    "apify": ApifyAdapter,
    "scrapingbee": ScrapingBeeAdapter,
    "brightdata": BrightDataAdapter,
    "jina": JinaAdapter,
    "tavily": TavilyAdapter,
    "scrapfly": ScrapflyAdapter,
    "crawl4ai": Crawl4AIAdapter,
}


def get_adapter(slug: str, max_requests: int = 25):
    try:
        return _ADAPTERS[slug](max_requests=max_requests)
    except KeyError as exc:
        raise ValueError(f"Unknown provider {slug!r}. Expected one of {', '.join(_ADAPTERS)}") from exc


def all_slugs() -> list[str]:
    return list(_ADAPTERS)
