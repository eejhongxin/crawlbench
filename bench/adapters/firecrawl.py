"""Firecrawl scrape API."""

import json
import os
from urllib.request import Request

from ..models import DatasetItem
from .base import HTTPAdapter, HTTPResponse, json_post


class FirecrawlAdapter(HTTPAdapter):
    slug = "firecrawl"
    env_vars = ("FIRECRAWL_API_KEY",)

    def build_request(self, item: DatasetItem) -> Request:
        return json_post("https://api.firecrawl.dev/v1/scrape", os.environ["FIRECRAWL_API_KEY"],
                         {"url": item.url, "formats": ["markdown"]})

    def extract(self, response: HTTPResponse) -> tuple[str, int]:
        payload = json.loads(response.body)
        data = payload["data"] if payload.get("success", True) else {}
        return data["markdown"], data.get("metadata", {}).get("statusCode", response.status)
