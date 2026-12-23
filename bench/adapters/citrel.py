"""Citrel Reader, keyless or with a key, in its JSON form so failed reads are reported as failures."""

import json
import os
from urllib.parse import urlencode
from urllib.request import Request

from ..models import DatasetItem
from .base import HTTPAdapter, HTTPResponse


class CitrelAdapter(HTTPAdapter):
    slug = "citrel"

    def is_configured(self) -> bool:
        # Works without a key: 20 units a day per network (a browser-rendered page uses 2).
        return True

    def build_request(self, item: DatasetItem) -> Request:
        headers = {"Accept": "application/json", "User-Agent": "CrawlBench"}
        if key := os.getenv("CITREL_API_KEY", "").strip():
            headers["Authorization"] = f"Bearer {key}"
        query = urlencode({"url": item.url, "format": "json"})
        return Request(f"https://reader.citrel.ai/r?{query}", headers=headers)

    def extract(self, response: HTTPResponse) -> tuple[str, int]:
        # The API answers HTTP 200 with ok=false when a page is blocked or empty.
        payload = json.loads(response.body)
        if not payload.get("ok"):
            return "", response.status
        return payload["markdown"], response.status
