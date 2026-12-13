"""Bright Data Web Unlocker API."""

import os
from urllib.request import Request

from ..models import DatasetItem
from .base import HTTPAdapter, json_post


class BrightDataAdapter(HTTPAdapter):
    slug = "brightdata"
    env_vars = ("BRIGHTDATA_API_KEY", "BRIGHTDATA_ZONE")

    def build_request(self, item: DatasetItem) -> Request:
        return json_post("https://api.brightdata.com/request", os.environ["BRIGHTDATA_API_KEY"], {
            "zone": os.environ["BRIGHTDATA_ZONE"], "url": item.url,
            "format": "raw", "data_format": "markdown",
        })
