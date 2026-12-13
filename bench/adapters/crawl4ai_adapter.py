"""Genuine Crawl4AI adapter. It never falls back to urllib."""

from __future__ import annotations

import os
import time
from contextlib import nullcontext
from typing import Any, Self

from ..models import DatasetItem, FetchResult
from .base import BaseAdapter, BudgetExhausted

try:
    from crawl4ai import AsyncWebCrawler, BrowserConfig, CrawlerRunConfig, ProxyConfig
except ImportError:  # pragma: no cover - exercised in environments without the optional package
    AsyncWebCrawler = BrowserConfig = CrawlerRunConfig = ProxyConfig = None  # type: ignore[assignment,misc]


class Crawl4AIAdapter(BaseAdapter):
    slug = "crawl4ai"

    def __init__(self, max_requests: int = 25) -> None:
        super().__init__(max_requests)
        self._crawler_context: AsyncWebCrawler | None = None
        self._crawler: AsyncWebCrawler | None = None

    def is_configured(self) -> bool:
        return AsyncWebCrawler is not None

    def _new_crawler(self) -> AsyncWebCrawler:
        if not self.is_configured():
            raise RuntimeError("Crawl4AI not installed — run inside .venv")
        proxy_url = os.getenv("HTTPS_PROXY") or os.getenv("https_proxy") or os.getenv("HTTP_PROXY") or os.getenv("http_proxy")
        browser_kwargs: dict[str, Any] = {"headless": True, "verbose": False}
        if proxy_url:
            browser_kwargs["proxy_config"] = ProxyConfig(server=proxy_url)
        return AsyncWebCrawler(config=BrowserConfig(**browser_kwargs))

    async def __aenter__(self) -> Self:
        if self._crawler_context is not None:
            raise RuntimeError("Crawl4AI adapter is already in use")
        self._crawler_context = self._new_crawler()
        try:
            self._crawler = await self._crawler_context.__aenter__()
        except BaseException:
            self._crawler_context = None
            raise
        return self

    async def __aexit__(self, *exc) -> None:
        try:
            await self._crawler_context.__aexit__(*exc)
        finally:
            self._crawler = self._crawler_context = None

    async def fetch(self, item: DatasetItem, timeout_s: float = 45.0) -> FetchResult:
        if not self.is_configured():
            raise RuntimeError("Crawl4AI not installed — run inside .venv")
        started = time.perf_counter()
        self.reserve_request()
        run_config = CrawlerRunConfig(
            wait_until="networkidle",
            delay_before_return_html=2.5 if item.requires_js else 0.5,
            page_timeout=int(timeout_s * 1000),
            check_robots_txt=True,
        )
        try:
            # Only standalone calls own the browser lifetime.
            context = nullcontext(self._crawler) if self._crawler is not None else self._new_crawler()
            async with context as crawler:
                crawled = await crawler.arun(url=item.url, config=run_config)
            status = int(getattr(crawled, "status_code", 0) or 0)
            markdown_obj = getattr(crawled, "markdown", None)
            markdown = (
                getattr(markdown_obj, "fit_markdown", None)
                or getattr(markdown_obj, "raw_markdown", None)
                or (markdown_obj if isinstance(markdown_obj, str) else "")
            )
            extracted = bool(getattr(crawled, "success", False)) and bool(markdown.strip())
            if extracted and 300 <= status < 400:
                status = 200
            ok = extracted and 200 <= status < 300
            return FetchResult(
                self.slug, item.url, markdown, status, (time.perf_counter() - started) * 1000,
                ok, None if ok else (getattr(crawled, "error_message", None) or "Empty Crawl4AI Markdown"),
            )
        except BudgetExhausted:
            raise
        except Exception as exc:
            return FetchResult(self.slug, item.url, latency_ms=(time.perf_counter() - started) * 1000,
                               error=f"Crawl4AI failed ({type(exc).__name__})")
