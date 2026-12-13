import asyncio
import os
import types
import unittest
from unittest.mock import AsyncMock, patch

import bench.adapters.crawl4ai_adapter as crawl
from bench.adapters.base import BudgetExhausted
from bench.models import DatasetItem


ITEM = DatasetItem("js", "https://example.test", "Example", "js_spa", True, False, False, 1, ["hello", "world", "example"], "easy", "")


class Crawl4AITests(unittest.IsolatedAsyncioTestCase):
    async def test_concurrent_fetches_share_one_crawler_and_follow_redirects(self):
        with patch.object(crawl, "AsyncWebCrawler") as factory, \
                patch.object(crawl, "BrowserConfig"), patch.object(crawl, "ProxyConfig"), \
                patch.object(crawl, "CrawlerRunConfig"):
            browser = factory.return_value
            crawler = browser.__aenter__.return_value
            crawler.arun = AsyncMock(return_value=types.SimpleNamespace(
                success=True, status_code=301, markdown="hello world example",
            ))
            adapter = crawl.Crawl4AIAdapter(max_requests=2)
            async with adapter:
                browser.__aenter__.assert_awaited_once()
                results = await asyncio.gather(adapter.fetch(ITEM), adapter.fetch(ITEM))
                with self.assertRaises(BudgetExhausted):
                    await adapter.fetch(ITEM)
                browser.__aexit__.assert_not_awaited()
            factory.assert_called_once()
            browser.__aexit__.assert_awaited_once()
            self.assertEqual(crawler.arun.await_count, 2)
            self.assertEqual(adapter.requests_made, 2)
            for result in results:
                self.assertTrue(result.ok)
                self.assertEqual(result.status_code, 200)

    async def test_standalone_fetches_manage_and_close_their_own_crawlers(self):
        with patch.object(crawl, "AsyncWebCrawler") as factory, \
                patch.object(crawl, "BrowserConfig"), patch.object(crawl, "ProxyConfig"), \
                patch.object(crawl, "CrawlerRunConfig"):
            crawler = factory.return_value.__aenter__.return_value
            crawler.arun = AsyncMock(side_effect=[
                types.SimpleNamespace(success=False, status_code=301, markdown="error"),
                types.SimpleNamespace(success=True, status_code=302, markdown="   "),
            ])
            adapter = crawl.Crawl4AIAdapter()
            failed = await adapter.fetch(ITEM)
            empty = await adapter.fetch(ITEM)
            self.assertEqual((failed.ok, failed.status_code), (False, 301))
            self.assertEqual((empty.ok, empty.status_code), (False, 302))
            self.assertEqual(factory.call_count, 2)
            self.assertEqual(factory.return_value.__aexit__.await_count, 2)

    async def test_real_adapter_uses_proxy_and_delayed_js_config(self):
        captured = {}

        class FakeCrawler:
            def __init__(self, config):
                captured["browser"] = config

            async def __aenter__(self):
                return self

            async def __aexit__(self, *args):
                return None

            async def arun(self, url, config):
                captured["url"] = url
                captured["run"] = config
                return types.SimpleNamespace(
                    success=True, status_code=200, error_message=None,
                    markdown=types.SimpleNamespace(fit_markdown="# Example\nhello world example"),
                )

        with patch.object(crawl, "AsyncWebCrawler", FakeCrawler), \
                patch.object(crawl, "ProxyConfig", side_effect=lambda **kwargs: ("proxy", kwargs)), \
                patch.object(crawl, "BrowserConfig", side_effect=lambda **kwargs: kwargs), \
                patch.object(crawl, "CrawlerRunConfig", side_effect=lambda **kwargs: kwargs), \
                patch.dict(os.environ, {"HTTPS_PROXY": "http://proxy.test:8080"}):
            adapter = crawl.Crawl4AIAdapter()
            result = await adapter.fetch(ITEM, timeout_s=7)
        self.assertTrue(result.ok)
        self.assertEqual(captured["browser"]["headless"], True)
        self.assertEqual(captured["browser"]["proxy_config"], ("proxy", {"server": "http://proxy.test:8080"}))
        self.assertEqual(captured["run"]["wait_until"], "networkidle")
        self.assertEqual(captured["run"]["delay_before_return_html"], 2.5)
        self.assertEqual(captured["run"]["page_timeout"], 7000)
        self.assertEqual(captured["run"]["check_robots_txt"], True)
        self.assertEqual(captured["url"], ITEM.url)

    async def test_missing_crawl4ai_has_requested_diagnostic(self):
        with patch.object(crawl, "AsyncWebCrawler", None):
            with self.assertRaisesRegex(RuntimeError, "Crawl4AI not installed — run inside \\.venv"):
                await crawl.Crawl4AIAdapter().fetch(ITEM)


if __name__ == "__main__":
    unittest.main()
