"""ScrapingBee Markdown API."""

import os
from urllib.parse import urlencode
from urllib.request import Request

from ..models import DatasetItem
from .base import HTTPAdapter


class ScrapingBeeAdapter(HTTPAdapter):
    slug = "scrapingbee"
    env_vars = ("SCRAPINGBEE_API_KEY",)
    cost_header = "Spb-cost"

    def build_request(self, item: DatasetItem) -> Request:
        params = urlencode({
            "api_key": os.environ["SCRAPINGBEE_API_KEY"], "url": item.url,
            "return_page_markdown": "true", "render_js": str(item.requires_js).lower(),
        })
        return Request(f"https://app.scrapingbee.com/api/v1/?{params}")
