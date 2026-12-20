"""Validate CrawlBench catalogs and measured or pending result snapshots."""

from __future__ import annotations

import json
import math
import sys
from datetime import datetime
from pathlib import Path
from typing import Any

try:
    from .cost_model import calculate_provider_workload_cost
except ImportError:  # Support `python3 bench/validate_data.py` as well as `-m`.
    from cost_model import calculate_provider_workload_cost

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"
EXPECTED_CATEGORIES = {"static_docs", "complex_tables", "code_heavy", "js_spa", "longform_multilingual"}
EXPECTED_SLUGS = {"firecrawl", "apify", "scrapingbee", "brightdata", "jina", "tavily", "scrapfly", "crawl4ai"}
PENDING_STATUSES = {"awaiting_live_run", "awaiting_api_key"}
LIVE_METRICS = (
    "success_rate", "p50_ms", "p95_ms", "mean_ms", "avg_tokens", "median_tokens", "token_savings_pct",
    "cleanliness_score", "structure_fidelity", "table_fidelity", "code_fidelity",
    "requests_made", "category_success_rate",
)


def _finite(value: Any) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value)


def _read(path: Path) -> dict[str, Any]:
    with path.open(encoding="utf-8") as stream:
        return json.load(stream)


def _check_providers(catalog: dict[str, Any]) -> None:
    assert catalog.get("schema_version") == "1.0"
    assert catalog.get("pricing_verified_at") == "2026-12-12"
    providers = catalog.get("providers")
    assert isinstance(providers, list) and len(providers) == 8
    slugs = {provider.get("slug") for provider in providers}
    assert slugs == EXPECTED_SLUGS
    for provider in providers:
        assert provider.get("website_url", "").startswith("https://")
        assert provider.get("pricing_url", "").startswith("https://")
        assert provider.get("docs_url", "").startswith("https://")
        assert provider.get("billing_model") in {
            "credit_per_page", "credit_multiplier", "flat_cpm", "compute_unit",
            "output_tokens", "credit_per_batch", "self_hosted_infra",
        }
        for number in _numbers(provider):
            assert number >= 0 and math.isfinite(number), f"invalid provider number {number}"


def _numbers(value: Any):
    if isinstance(value, bool):
        return
    if isinstance(value, (int, float)):
        yield value
    elif isinstance(value, dict):
        for child in value.values():
            yield from _numbers(child)
    elif isinstance(value, list):
        for child in value:
            yield from _numbers(child)


def _check_dataset(dataset: dict[str, Any]) -> None:
    items = dataset.get("items")
    assert isinstance(items, list) and len(items) == 20
    ids = [item.get("id") for item in items]
    urls = [item.get("url") for item in items]
    assert len(set(ids)) == 20 and len(set(urls)) == 20
    assert {item.get("category") for item in items} == EXPECTED_CATEGORIES
    for category in EXPECTED_CATEGORIES:
        assert sum(item.get("category") == category for item in items) == 4
    required = {
        "id", "url", "title", "category", "requires_js", "expected_has_table",
        "expected_has_code", "expected_min_words", "expected_keywords", "difficulty", "notes",
    }
    for item in items:
        assert required <= set(item)
        assert isinstance(item["expected_keywords"], list) and 3 <= len(item["expected_keywords"]) <= 5
        assert isinstance(item["expected_min_words"], int) and item["expected_min_words"] > 0
        if "expected_facts" in item:
            facts = item["expected_facts"]
            assert isinstance(facts, list)
            fact_ids = []
            for fact in facts:
                assert isinstance(fact, dict)
                assert isinstance(fact.get("id"), str) and fact["id"].strip()
                assert isinstance(fact.get("question"), str) and fact["question"].strip()
                patterns = fact.get("accepted_patterns")
                assert isinstance(patterns, list) and patterns
                assert all(isinstance(pattern, str) and pattern for pattern in patterns)
                fact_ids.append(fact["id"])
            assert len(set(fact_ids)) == len(fact_ids)


def _check_pricing(entry: dict[str, Any], provider: dict[str, Any]) -> None:
    pricing = entry.get("pricing_benchmark")
    assert isinstance(pricing, dict)
    for number in _numbers(pricing):
        assert number >= 0 and math.isfinite(number), f"invalid pricing number {number}"
    for key in ("monthly_cost_usd", "effective_cost_per_1k_usd", "advertised_cost_per_1k_usd"):
        assert key in pricing
        assert pricing[key] is None or _finite(pricing[key])
    expected = calculate_provider_workload_cost(
        provider,
        pricing["monthly_pages"],
        pricing["js_pct"],
        pricing["stealth_pct"],
        round(entry["avg_tokens"]) if entry.get("avg_tokens") is not None else None,
        pricing["success_rate_assumption"],
    )
    for key in ("monthly_cost_usd", "effective_cost_per_1k_usd", "advertised_cost_per_1k_usd", "effective_multiplier"):
        actual = pricing[key]
        calculated = expected[key]
        assert actual is None and calculated is None or (
            _finite(actual) and _finite(calculated) and math.isclose(actual, calculated, rel_tol=1e-6, abs_tol=1e-6)
        ), f"incorrect pricing calculation for {entry['slug']}: {key}"
    for key, calculated in expected["breakdown"].items():
        assert math.isclose(pricing["breakdown"][key], calculated, rel_tol=1e-6, abs_tol=1e-6)


def _check_pending(entry: dict[str, Any], provider: dict[str, Any]) -> None:
    for key in LIVE_METRICS:
        assert key in entry and entry[key] is None, f"pending provider must have null {key}"
    assert entry.get("page_results") == []
    assert entry.get("pages_tested") is None
    assert entry.get("run_at") is None
    _check_pricing(entry, provider)


def _check_live(entry: dict[str, Any], provider: dict[str, Any], dataset_ids: set[str]) -> None:
    assert isinstance(entry.get("run_at"), str)
    timestamp = datetime.fromisoformat(entry["run_at"].replace("Z", "+00:00"))
    assert timestamp.tzinfo is not None
    assert isinstance(entry.get("pages_tested"), int) and entry["pages_tested"] > 0
    pages = entry.get("page_results")
    assert isinstance(pages, list) and len(pages) == entry["pages_tested"]
    page_ids = [page.get("item_id") for page in pages if isinstance(page, dict)]
    assert len(page_ids) == len(pages) and len(set(page_ids)) == len(page_ids)
    assert set(page_ids) <= dataset_ids
    slug = entry["slug"]
    for key in ("success_rate", "token_savings_pct", "cleanliness_score", "structure_fidelity"):
        assert _finite(entry.get(key)) and 0 <= entry[key] <= 100, f"{slug}: invalid {key}={entry.get(key)}"
    for key in ("p50_ms", "p95_ms", "mean_ms", "avg_tokens", "median_tokens"):
        assert _finite(entry.get(key)) and entry[key] > 0, f"{slug}: invalid {key}={entry.get(key)}"
    for key in ("table_fidelity", "code_fidelity"):
        assert entry.get(key) is None or (_finite(entry[key]) and 0 <= entry[key] <= 100)
    for page in pages:
        assert isinstance(page, dict) and isinstance(page.get("item_id"), str)
        assert _finite(page.get("latency_ms")) and page["latency_ms"] >= 0
        assert _finite(page.get("md_tokens")) and page["md_tokens"] >= 0
        assert isinstance(page.get("passed"), bool)
        for key in ("cleanliness_score", "structure_fidelity"):
            assert _finite(page.get(key)) and 0 <= page[key] <= 100
        assert _finite(page.get("keyword_hit_ratio")) and 0 <= page["keyword_hit_ratio"] <= 1
        for key in ("table_fidelity", "code_fidelity"):
            assert page.get(key) is None or (_finite(page[key]) and 0 <= page[key] <= 100)
        if "fact_hit_ratio" in page:
            value = page["fact_hit_ratio"]
            assert value is None or (_finite(value) and 0 <= value <= 1)
        if "fact_passed" in page:
            assert page["fact_passed"] is None or isinstance(page["fact_passed"], bool)
        if "missing_facts" in page:
            assert isinstance(page["missing_facts"], list)
            assert all(isinstance(fact_id, str) for fact_id in page["missing_facts"])
    category_rates = entry.get("category_success_rate")
    assert isinstance(category_rates, dict) and set(category_rates) == EXPECTED_CATEGORIES
    for rate in category_rates.values():
        assert rate is None or (_finite(rate) and 0 <= rate <= 100)
    measured_rate = sum(page["passed"] for page in pages) * 100 / len(pages)
    assert math.isclose(entry["success_rate"], measured_rate, abs_tol=0.02)
    if "fact_pass_rate" in entry:
        value = entry["fact_pass_rate"]
        assert value is None or (_finite(value) and 0 <= value <= 1)
    _check_pricing(entry, provider)
    assert math.isclose(
        entry["pricing_benchmark"]["success_rate_assumption"], entry["success_rate"] / 100, abs_tol=1e-6
    )


def _check_all_numbers(value: Any) -> None:
    if isinstance(value, bool):
        return
    if isinstance(value, (int, float)):
        assert math.isfinite(value), f"non-finite numeric value {value}"
        assert value >= 0, f"negative numeric value {value}"
    elif isinstance(value, dict):
        for child in value.values():
            _check_all_numbers(child)
    elif isinstance(value, list):
        for child in value:
            _check_all_numbers(child)


def validate(
    providers_path: Path = DATA / "providers.json",
    dataset_path: Path = DATA / "dataset.json",
    results_path: Path = DATA / "results.json",
) -> None:
    catalog = _read(providers_path)
    dataset = _read(dataset_path)
    results = _read(results_path)
    _check_all_numbers(results)
    _check_providers(catalog)
    _check_dataset(dataset)
    dataset_ids = {item["id"] for item in dataset["items"]}
    assert results.get("schema_version") == "1.0"
    assert results.get("dataset_items") == 20
    entries = results.get("providers")
    assert isinstance(entries, list) and {entry.get("slug") for entry in entries} == EXPECTED_SLUGS
    assert len(entries) == 8
    by_slug = {provider["slug"]: provider for provider in catalog["providers"]}
    for entry in entries:
        assert entry["slug"] in by_slug
        assert isinstance(entry.get("name"), str) and entry["name"].strip(), f"invalid name for {entry['slug']}"
        status = entry.get("measurement_status")
        assert status in PENDING_STATUSES | {"live_measured"}
        if status in PENDING_STATUSES:
            _check_pending(entry, by_slug[entry["slug"]])
        else:
            _check_live(entry, by_slug[entry["slug"]], dataset_ids)


def main() -> int:
    try:
        validate()
    except (AssertionError, KeyError, TypeError, ValueError, json.JSONDecodeError) as exc:
        print(f"validation failed: {exc}", file=sys.stderr)
        return 1
    print("CrawlBench data validation passed")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
