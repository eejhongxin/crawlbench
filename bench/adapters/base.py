"""Bounded provider calls and a shared, proxy-aware standard-library transport."""

import asyncio
import json
import math
import os
import time
import urllib.error
import urllib.request
from abc import ABC, abstractmethod
from dataclasses import dataclass
from http.client import HTTPException
from typing import Self

from ..models import DatasetItem, FetchResult


class BudgetExhausted(RuntimeError):
    """No request was made. Do not count this as a measured page."""


class BaseAdapter(ABC):
    slug: str
    env_vars: tuple[str, ...] = ()

    def __init__(self, max_requests: int = 25) -> None:
        self.max_requests = max_requests
        self.requests_made = 0

    @property
    def requires_api_key(self) -> bool:
        return bool(self.env_vars)

    def is_configured(self) -> bool:
        return all(os.getenv(var, "").strip() for var in self.env_vars)

    def reserve_request(self) -> None:
        # Runs on the event loop without an await between the check and debit.
        if self.requests_made >= self.max_requests:
            raise BudgetExhausted(f"{self.slug} request budget exhausted")
        self.requests_made += 1

    async def __aenter__(self) -> Self:
        return self

    async def __aexit__(self, *exc) -> None:
        pass

    @abstractmethod
    async def fetch(self, item: DatasetItem, timeout_s: float = 45.0) -> FetchResult:
        """Fetch a single benchmark target."""


@dataclass(slots=True)
class HTTPResponse:
    status: int
    headers: dict[str, str]
    body: bytes

    def header_number(self, name: str) -> float | None:
        for key, value in self.headers.items():
            if key.lower() == name.lower():
                try:
                    number = float(value)
                    return number if math.isfinite(number) and number >= 0 else None
                except ValueError:
                    return None
        return None


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    # A second API request would bypass accounting and could forward credentials.
    def redirect_request(self, *args):
        return None


def _request_sync(request: urllib.request.Request, timeout_s: float) -> HTTPResponse:
    # build_opener retains urllib's default environment proxy handler.
    opener = urllib.request.build_opener(_NoRedirect())
    try:
        with opener.open(request, timeout=timeout_s) as response:
            return HTTPResponse(response.status, dict(response.headers.items()), response.read())
    except urllib.error.HTTPError as error:
        with error:
            return HTTPResponse(error.code, dict(error.headers or {}), b"")


async def async_http_request(request: urllib.request.Request, timeout_s: float) -> HTTPResponse:
    return await asyncio.to_thread(_request_sync, request, timeout_s)


def json_post(url: str, token: str, payload: dict) -> urllib.request.Request:
    headers = {"Authorization": f"Bearer {token}", "Content-Type": "application/json"}
    return urllib.request.Request(url, json.dumps(payload).encode(), headers, method="POST")


class HTTPAdapter(BaseAdapter):
    cost_header: str | None = None

    @abstractmethod
    def build_request(self, item: DatasetItem) -> urllib.request.Request:
        """Build an API request for one URL."""

    def extract(self, response: HTTPResponse) -> tuple[str, int]:
        return response.body.decode("utf-8", errors="replace"), response.status

    async def send(self, request: urllib.request.Request, timeout_s: float) -> HTTPResponse:
        self.reserve_request()
        return await async_http_request(request, timeout_s)

    async def fetch(self, item: DatasetItem, timeout_s: float = 45.0) -> FetchResult:
        if not self.is_configured():
            raise RuntimeError(f"Missing configuration for {self.slug}")
        request = self.build_request(item)
        started = time.perf_counter()
        result = FetchResult(self.slug, item.url)
        try:
            response = await self.send(request, timeout_s)
            result.status_code = response.status
            if self.cost_header:
                result.credits_used = response.header_number(self.cost_header)
            if 200 <= response.status < 300:
                markdown, status = self.extract(response)
                result.status_code = int(status)
                if isinstance(markdown, str) and markdown.strip():
                    result.markdown = markdown
                    result.ok = 200 <= result.status_code < 300
                else:
                    result.error = "Empty Markdown response"
            else:
                result.error = "API request failed"
        except (OSError, HTTPException, ValueError, TypeError, KeyError, IndexError, AttributeError) as exc:
            # Exception text, URLs and vendor response bodies may contain API keys.
            result.error = f"Provider request or decoding failed ({type(exc).__name__})"
        result.latency_ms = (time.perf_counter() - started) * 1000
        return result
