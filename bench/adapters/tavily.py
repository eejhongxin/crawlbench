"""Tavily Extract API."""

import json
import os
from urllib.request import Request

from ..models import DatasetItem
from .base import HTTPAdapter, HTTPResponse


class TavilyAdapter(HTTPAdapter):
    slug = "tavily"
    env_vars = ("TAVILY_API_KEY",)

    def build_request(self, item: DatasetItem) -> Request:
        payload = {
            "api_key": os.environ["TAVILY_API_KEY"],
            "urls": [item.url],
            "extract_depth": "advanced" if item.requires_js or item.expected_has_table else "basic",
            "format": "markdown",
        }
        return Request(
            "https://api.tavily.com/extract",
            json.dumps(payload).encode(),
            {"Content-Type": "application/json"},
            method="POST",
        )

    def extract(self, response: HTTPResponse) -> tuple[str, int]:
        row = json.loads(response.body)["results"][0]
        return row["raw_content"], response.status
