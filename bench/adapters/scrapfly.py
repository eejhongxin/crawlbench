"""Scrapfly Scrape API."""

import json
import os
from urllib.parse import urlencode
from urllib.request import Request

from ..models import DatasetItem
from .base import HTTPAdapter, HTTPResponse


class ScrapflyAdapter(HTTPAdapter):
    slug = "scrapfly"
    env_vars = ("SCRAPFLY_API_KEY",)
    cost_header = "X-Scrapfly-Api-Cost"

    def build_request(self, item: DatasetItem) -> Request:
        params = urlencode({
            "key": os.environ["SCRAPFLY_API_KEY"], "url": item.url,
            "format": "markdown", "render_js": str(item.requires_js).lower(),
        })
        return Request(f"https://api.scrapfly.io/scrape?{params}")

    def extract(self, response: HTTPResponse) -> tuple[str, int]:
        data = json.loads(response.body)["result"]
        if not data.get("success", True):
            raise ValueError("Scrape failed")
        return data.get("markdown") or data["content"], data.get("status_code", response.status)
