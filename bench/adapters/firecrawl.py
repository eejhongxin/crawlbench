"""Firecrawl v2 scrape API with budgeted 429 retry handling."""

import asyncio
import json
import os
from urllib.request import Request

from ..models import DatasetItem
from .base import HTTPAdapter, HTTPResponse, json_post


class FirecrawlAdapter(HTTPAdapter):
    slug = "firecrawl"
    env_vars = ("FIRECRAWL_API_KEY",)

    def build_request(self, item: DatasetItem) -> Request:
        return json_post("https://api.firecrawl.dev/v2/scrape", os.environ["FIRECRAWL_API_KEY"],
                         {"url": item.url, "formats": ["markdown"]})

    async def send(self, request: Request, timeout_s: float) -> HTTPResponse:
        response = await super().send(request, timeout_s)
        attempts = 0
        while response.status == 429 and attempts < 2 and self.requests_made < self.max_requests:
            attempts += 1
            delay = min(65.0, max(12.0, response.header_number("Retry-After") or (15.0 * attempts)))
            await asyncio.sleep(delay)
            response = await super().send(request, timeout_s)
        return response

    def extract(self, response: HTTPResponse) -> tuple[str, int]:
        payload = json.loads(response.body)
        data = payload["data"] if payload.get("success", True) else {}
        return data["markdown"], data.get("metadata", {}).get("statusCode", response.status)
