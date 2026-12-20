"""Markdown quality and validity scoring, with cached raw HTML baselines."""

from __future__ import annotations

import json
import re
import threading
import urllib.request
from pathlib import Path

from .models import DatasetItem, FactCheck, FetchResult, PageScore

_CACHE_PATH = Path(__file__).with_name(".cache") / "raw_html.json"
_BOT_PATTERNS = re.compile(
    r"captcha|verify you are human|access denied|unusual traffic|checking your browser|"
    r"cloudflare ray id|enable javascript and cookies to continue",
    re.IGNORECASE,
)
_STRICT_INTERSTITIAL = re.compile(
    r"just a moment\.\.\.|attention required!\s*\|\s*cloudflare|checking your browser before accessing|"
    r"verify you are human|enable javascript and cookies to continue",
    re.IGNORECASE,
)
_LEAK_PATTERNS = re.compile(r"<(?:div|script|style|iframe)\b", re.IGNORECASE)
_BOILERPLATE = re.compile(r"Cookie Preferences|Skip to main content|All rights reserved", re.I)
_TABLE_SEPARATOR = re.compile(r"^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?\s*$")
_CACHE_LOCK = threading.RLock()


def estimate_tokens(text: str) -> int:
    """Estimate tokens, optionally using tiktoken when installed."""
    try:
        import tiktoken  # type: ignore[import-not-found]
    except ImportError:
        # ASCII words approximate one token per four characters. CJK scripts
        # commonly tokenize near character granularity, so count those directly.
        ascii_chars = sum(ord(char) < 128 for char in text)
        cjk_chars = sum(
            0x3400 <= ord(char) <= 0x9FFF
            or 0xF900 <= ord(char) <= 0xFAFF
            or 0x3040 <= ord(char) <= 0x30FF
            or 0xAC00 <= ord(char) <= 0xD7AF
            for char in text
        )
        return max(1, round(ascii_chars / 4 + cjk_chars + (len(text) - ascii_chars - cjk_chars) / 2)) if text else 0
    return len(tiktoken.get_encoding("cl100k_base").encode(text, disallowed_special=()))


def fetch_raw_html_baseline(url: str, timeout_s: float = 20.0) -> tuple[int, int]:
    """Fetch raw HTML once per URL and cache byte/token counts."""
    with _CACHE_LOCK:
        try:
            cache = json.loads(_CACHE_PATH.read_text(encoding="utf-8"))
            if url in cache:
                return int(cache[url][0]), int(cache[url][1])
        except (OSError, ValueError, TypeError, IndexError):
            cache = {}
        request = urllib.request.Request(
            url,
            headers={"User-Agent": "Mozilla/5.0 (compatible; CrawlBench/0.1)"},
        )
        with urllib.request.urlopen(request, timeout=timeout_s) as response:
            payload = response.read()
            charset = response.headers.get_content_charset() or "utf-8"
        result = (len(payload), estimate_tokens(payload.decode(charset, errors="replace")))
        cache[url] = list(result)
        _CACHE_PATH.parent.mkdir(parents=True, exist_ok=True)
        temporary = _CACHE_PATH.with_suffix(".tmp")
        temporary.write_text(json.dumps(cache, sort_keys=True), encoding="utf-8")
        temporary.replace(_CACHE_PATH)
        return result


def _table_fidelity(text: str) -> float:
    lines = text.splitlines()
    separators = [i for i, line in enumerate(lines) if _TABLE_SEPARATOR.match(line)]
    if not separators:
        return 0.0
    good = 0
    for index in separators:
        separator_cols = len(lines[index].strip().strip("|").split("|"))
        before, after = (lines[index - 1] if index else ""), (
            lines[index + 1] if index + 1 < len(lines) else ""
        )
        if "|" in before and "|" in after:
            if len(before.strip().strip("|").split("|")) == separator_cols == len(after.strip().strip("|").split("|")):
                good += 1
    leakage = len(re.findall(r"</?(?:table|tr|td|th)\b", text, re.I))
    return max(0.0, 100 * good / len(separators) - min(50, leakage * 5))


def _code_fidelity(text: str) -> float:
    blocks = re.findall(r"```[^\n]*\n(.*?)```", text, re.S)
    if not blocks:
        return 0.0
    return sum(
        50 + 25 * any(line.startswith(("    ", "\t")) for line in block.splitlines())
        + 25 * (not re.search(r"&(?:lt|gt);", block, re.I))
        for block in blocks
    ) / len(blocks)


def _score_facts(
    markdown: str,
    expected_facts: tuple[FactCheck, ...],
) -> tuple[float | None, bool | None, list[str]]:
    """Check explicit fact patterns without changing the existing page-pass gate."""
    if not expected_facts:
        return None, None, []
    folded_markdown = markdown.casefold()
    missing: list[str] = []
    for fact in expected_facts:
        matched = False
        for pattern in fact.accepted_patterns:
            if not pattern:
                continue
            if pattern.casefold() in folded_markdown:
                matched = True
                break
            try:
                if re.search(pattern, markdown, flags=re.IGNORECASE):
                    matched = True
                    break
            except re.error:
                # A string that is not valid regular-expression syntax can
                # still be used as an exact, case-insensitive literal.
                continue
        if not matched:
            missing.append(fact.id)
    hit_ratio = round((len(expected_facts) - len(missing)) / len(expected_facts), 4)
    return hit_ratio, not missing, missing


def score_page(item: DatasetItem, result: FetchResult, raw_html_tokens: int | None) -> PageScore:
    markdown = result.markdown or ""
    words = result.word_count
    hits = {keyword.casefold() for keyword in item.expected_keywords if keyword.casefold() in markdown.casefold()}
    ratio = len(hits) / len(item.expected_keywords) if item.expected_keywords else 1.0
    failures: list[str] = []
    if not result.ok:
        failures.append(result.error or "provider reported failure")
    if not 200 <= result.status_code < 300:
        failures.append(f"HTTP status {result.status_code}")
    if words < item.expected_min_words:
        failures.append(f"word count {words} below minimum {item.expected_min_words}")
    if ratio < 0.6:
        failures.append(f"keyword hit ratio {ratio:.2f} below 0.60")
    if _STRICT_INTERSTITIAL.search(markdown[:800]) or (
        (words < 400 or ratio < 0.6) and _BOT_PATTERNS.search(markdown)
    ):
        failures.append("bot-block interstitial detected")

    md_tokens = estimate_tokens(markdown)
    savings = None
    if raw_html_tokens and raw_html_tokens > 0:
        savings = round(max(0.0, min(99.9, (1 - md_tokens / raw_html_tokens) * 100)), 2)

    cleanliness = 100.0
    cleanliness -= min(45, len(_LEAK_PATTERNS.findall(markdown)) * 12)
    cleanliness -= min(30, len(_BOILERPLATE.findall(markdown)) * 10)
    link_count = len(re.findall(r"\[[^]]+\]\([^)]+\)", markdown))
    if words:
        link_density = link_count / words
        if link_density > 0.15:
            cleanliness -= min(25, (link_density - 0.15) * 100)
    cleanliness -= min(20, len(re.findall(r"\n(?:[ \t]*\n){2,}", markdown)) * 5)
    cleanliness = round(max(0.0, min(100.0, cleanliness)), 2)

    table = _table_fidelity(markdown) if item.expected_has_table else None
    code = _code_fidelity(markdown) if item.expected_has_code else None
    heading_count = len(re.findall(r"(?m)^#{1,6}\s+\S", markdown))
    heading_score = 100.0 if heading_count >= 2 else (85.0 if heading_count == 1 else 0.0)
    components = [heading_score]
    if table is not None:
        components.append(table)
    if code is not None:
        components.append(code)
    fact_hit_ratio, fact_passed, missing_facts = _score_facts(markdown, item.expected_facts)
    return PageScore(
        item_id=item.id,
        category=item.category,
        status_code=result.status_code,
        passed=not failures,
        failure_reason="; ".join(failures) or None,
        latency_ms=result.latency_ms,
        word_count=words,
        md_tokens=md_tokens,
        raw_html_tokens=raw_html_tokens,
        token_savings_pct=savings,
        cleanliness_score=cleanliness,
        structure_fidelity=round(sum(components) / len(components), 2),
        table_fidelity=table,
        code_fidelity=code,
        keyword_hit_ratio=round(ratio, 4),
        missing_keywords=[word for word in item.expected_keywords if word.casefold() not in hits],
        credits_used=result.credits_used,
        fact_hit_ratio=fact_hit_ratio,
        fact_passed=fact_passed,
        missing_facts=missing_facts,
    )
