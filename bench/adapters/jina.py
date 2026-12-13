"""Jina Reader with serialized anonymous requests and one budgeted retry."""

import asyncio
import os
import time
from urllib.request import Request

from ..models import DatasetItem, FetchResult
from .base import HTTPAdapter, HTTPResponse


class JinaAdapter(HTTPAdapter):
    slug = "jina"

    def is_configured(self) -> bool:
        # Reader supports anonymous access at its published 20 RPM limit.
        return True

    def __init__(self, max_requests: int = 25) -> None:
        super().__init__(max_requests)
        self._lock = asyncio.Lock()
        self._next_request = 0.0

    def build_request(self, item: DatasetItem) -> Request:
        headers = {"Accept": "text/markdown"}
        if key := os.getenv("JINA_API_KEY", "").strip():
            headers["Authorization"] = f"Bearer {key}"
        return Request(f"https://r.jina.ai/{item.url}", headers=headers)

    async def fetch(self, item: DatasetItem, timeout_s: float = 45.0) -> FetchResult:
        if os.getenv("JINA_API_KEY", "").strip():
            return await super().fetch(item, timeout_s)
        async with self._lock:
            delay = self._next_request - time.monotonic()
            if delay > 0:
                await asyncio.sleep(delay)
            return await super().fetch(item, timeout_s)

    async def send(self, request: Request, timeout_s: float) -> HTTPResponse:
        self._next_request = time.monotonic() + 3.2
        response = await super().send(request, timeout_s)
        if response.status == 429 and self.requests_made < self.max_requests:
            await asyncio.sleep(max(3.2, response.header_number("Retry-After") or 6.4))
            self._next_request = time.monotonic() + 3.2
            return await super().send(request, timeout_s)
        return response
