"""Apify Website Content Crawler, restricted to one start URL."""

import json
import os
from urllib.request import Request

from ..models import DatasetItem
from .base import HTTPAdapter, HTTPResponse, json_post


class ApifyAdapter(HTTPAdapter):
    slug = "apify"
    env_vars = ("APIFY_API_TOKEN",)

    def build_request(self, item: DatasetItem) -> Request:
        url = "https://api.apify.com/v2/acts/apify~website-content-crawler/run-sync-get-dataset-items"
        return json_post(url, os.environ["APIFY_API_TOKEN"], {
            "startUrls": [{"url": item.url}],
            "crawlerType": "playwright:adaptive" if item.requires_js else "cheerio",
            "maxCrawlDepth": 0,
            "maxCrawlPages": 1,
            "maxRequestRetries": 0,
            "saveMarkdown": True,
        })

    async def fetch(self, item: DatasetItem, timeout_s: float = 90.0):
        return await super().fetch(item, max(timeout_s, 90.0))

    def extract(self, response: HTTPResponse) -> tuple[str, int]:
        row = json.loads(response.body)[0]
        status = row.get("crawl", {}).get("httpStatusCode", row.get("statusCode", response.status))
        return row["markdown"], status
