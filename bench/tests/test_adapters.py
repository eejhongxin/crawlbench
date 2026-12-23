import asyncio
import json
import os
import unittest
from unittest.mock import AsyncMock, patch
from urllib.parse import parse_qs, urlparse
from urllib.request import Request

from bench.adapters.apify import ApifyAdapter
from bench.adapters.brightdata import BrightDataAdapter
from bench.adapters.citrel import CitrelAdapter
from bench.adapters.firecrawl import FirecrawlAdapter
from bench.adapters.jina import JinaAdapter
from bench.adapters.scrapfly import ScrapflyAdapter
from bench.adapters.scrapingbee import ScrapingBeeAdapter
from bench.adapters.tavily import TavilyAdapter
from bench.adapters.base import BudgetExhausted, HTTPResponse
from bench.models import DatasetItem


ITEM = DatasetItem("id", "https://example.test/page", "T", "static_docs", False, False, False, 1, ["text"], "easy", "")


async def fake_send(self, request: Request, timeout_s: float):
    self.seen_request = request
    if self.slug == "firecrawl":
        body = json.dumps({"success": True, "data": {"markdown": "text"}}).encode()
        return HTTPResponse(200, {}, body)
    if self.slug == "apify":
        return HTTPResponse(200, {}, json.dumps([{"markdown": "text", "statusCode": 200}]).encode())
    if self.slug == "tavily":
        return HTTPResponse(200, {}, json.dumps({"results": [{"raw_content": "text"}]}).encode())
    if self.slug == "scrapfly":
        return HTTPResponse(200, {"X-Scrapfly-Api-Cost": "6"}, json.dumps({"result": {"content": "text", "status_code": 200}}).encode())
    if self.slug == "scrapingbee":
        return HTTPResponse(200, {"Spb-cost": "5"}, b"text")
    if self.slug == "brightdata":
        return HTTPResponse(200, {}, b"text")
    if self.slug == "jina":
        return HTTPResponse(200, {}, b"text")
    raise AssertionError(self.slug)


class AdapterTests(unittest.TestCase):
    def setUp(self):
        self.env = patch.dict(os.environ, {
            "FIRECRAWL_API_KEY": "fc", "APIFY_API_TOKEN": "ap",
            "SCRAPINGBEE_API_KEY": "sb", "BRIGHTDATA_API_KEY": "bd",
            "BRIGHTDATA_ZONE": "zone", "TAVILY_API_KEY": "tv",
            "SCRAPFLY_API_KEY": "sf", "JINA_API_KEY": "jk",
        })
        self.env.start()

    def tearDown(self):
        self.env.stop()

    def test_all_api_adapters_parse_contracts(self):
        for adapter in [FirecrawlAdapter(), ApifyAdapter(), ScrapingBeeAdapter(), BrightDataAdapter(),
                        TavilyAdapter(), ScrapflyAdapter(), JinaAdapter()]:
            with patch.object(type(adapter), "send", new=fake_send):
                result = asyncio.run(adapter.fetch(ITEM))
            self.assertTrue(result.ok, adapter.slug)
            self.assertEqual(result.markdown, "text")
            if adapter.slug == "jina":
                self.assertEqual(adapter.seen_request.full_url, f"https://r.jina.ai/{ITEM.url}")
                self.assertEqual(adapter.seen_request.get_header("Accept"), "text/markdown")
                self.assertEqual(adapter.seen_request.get_header("Authorization"), "Bearer jk")
            if adapter.slug == "scrapingbee":
                self.assertEqual(result.credits_used, 5)
            if adapter.slug == "scrapfly":
                self.assertEqual(result.credits_used, 6)

    def test_payloads_and_endpoints(self):
        for adapter in [FirecrawlAdapter(), ApifyAdapter(), ScrapingBeeAdapter(), BrightDataAdapter(), TavilyAdapter(), ScrapflyAdapter()]:
            with patch.object(type(adapter), "send", new=fake_send):
                asyncio.run(adapter.fetch(ITEM))
            request = adapter.seen_request
            serialized = request.data.decode() if request.data else request.full_url
            self.assertIn("example.test", serialized)
            if adapter.slug == "firecrawl":
                self.assertEqual(request.full_url, "https://api.firecrawl.dev/v2/scrape")
                self.assertEqual(request.get_header("Authorization"), "Bearer fc")
                self.assertEqual(json.loads(request.data), {"url": ITEM.url, "formats": ["markdown"]})
            elif adapter.slug == "apify":
                self.assertEqual(request.full_url, "https://api.apify.com/v2/acts/apify~website-content-crawler/run-sync-get-dataset-items")
                self.assertEqual(request.get_header("Authorization"), "Bearer ap")
                self.assertEqual(json.loads(request.data)["crawlerType"], "cheerio")
            elif adapter.slug == "brightdata":
                self.assertEqual(request.full_url, "https://api.brightdata.com/request")
                self.assertEqual(json.loads(request.data), {
                    "zone": "zone", "url": ITEM.url, "format": "raw", "data_format": "markdown",
                })
            elif adapter.slug == "tavily":
                self.assertEqual(request.full_url, "https://api.tavily.com/extract")
                self.assertEqual(json.loads(request.data), {
                    "api_key": "tv", "urls": [ITEM.url], "extract_depth": "basic", "format": "markdown",
                })
            if adapter.slug == "scrapingbee":
                self.assertEqual(urlparse(request.full_url).scheme + "://" + urlparse(request.full_url).netloc,
                                 "https://app.scrapingbee.com")
                self.assertEqual(parse_qs(urlparse(request.full_url).query)["return_page_markdown"], ["true"])
                self.assertEqual(parse_qs(urlparse(request.full_url).query)["api_key"], ["sb"])
            if adapter.slug == "scrapfly":
                self.assertEqual(urlparse(request.full_url).scheme + "://" + urlparse(request.full_url).netloc,
                                 "https://api.scrapfly.io")
                self.assertEqual(parse_qs(urlparse(request.full_url).query)["format"], ["markdown"])

    def test_citrel_keyless_keyed_and_failed_reads(self):
        async def fetch(body: dict):
            adapter = CitrelAdapter()
            send = AsyncMock(return_value=HTTPResponse(200, {}, json.dumps(body).encode()))
            with patch.object(CitrelAdapter, "send", new=send):
                return await adapter.fetch(ITEM), send.call_args.args[0]

        with patch.dict(os.environ, {"CITREL_API_KEY": ""}):
            self.assertTrue(CitrelAdapter().is_configured())
            result, request = asyncio.run(fetch({"ok": True, "markdown": "text"}))
        self.assertTrue(result.ok)
        self.assertEqual(result.markdown, "text")
        self.assertEqual(request.full_url.split("?")[0], "https://reader.citrel.ai/r")
        self.assertEqual(parse_qs(urlparse(request.full_url).query), {"url": [ITEM.url], "format": ["json"]})
        self.assertIsNone(request.get_header("Authorization"))

        with patch.dict(os.environ, {"CITREL_API_KEY": "ck"}):
            result, request = asyncio.run(fetch({"ok": False, "blocked": {"reason": "bot_check"}}))
        self.assertFalse(result.ok)
        self.assertEqual(result.error, "Empty Markdown response")
        self.assertEqual(request.get_header("Authorization"), "Bearer ck")

    def test_request_budget_counts_each_attempt(self):
        async def run():
            adapter = FirecrawlAdapter(max_requests=1)
            with patch("bench.adapters.base.async_http_request", new=AsyncMock(return_value=HTTPResponse(
                200, {}, b'{"success": true, "data": {"markdown": "text"}}',
            ))):
                first = await adapter.fetch(ITEM)
                with self.assertRaises(BudgetExhausted):
                    await adapter.fetch(ITEM)
            return first, adapter.requests_made

        first, requests = asyncio.run(run())
        self.assertTrue(first.ok)
        self.assertEqual(requests, 1)

    def test_jina_429_retry_is_budgeted(self):
        async def run():
            adapter = JinaAdapter(max_requests=2)
            replies = iter([
                HTTPResponse(429, {}, b""),
                HTTPResponse(200, {}, b"text"),
            ])
            async def fake_http(request, timeout):
                return next(replies)
            with patch("bench.adapters.base.async_http_request", new=fake_http), \
                    patch("bench.adapters.jina.asyncio.sleep", new=AsyncMock()):
                result = await adapter.fetch(ITEM)
            return result, adapter.requests_made

        result, requests = asyncio.run(run())
        self.assertTrue(result.ok)
        self.assertEqual(requests, 2)


if __name__ == "__main__":
    unittest.main()
