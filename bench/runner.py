"""Command-line benchmark runner and deterministic pricing initializer."""

from __future__ import annotations

import argparse
import asyncio
import json
import os
import statistics
import sys
from datetime import date, datetime, timezone
from pathlib import Path
from typing import Any

from .adapters.base import BudgetExhausted
from .adapters.registry import all_slugs, get_adapter
from .cost_model import calculate_provider_workload_cost, pricing_benchmark
from .models import CATEGORIES, DatasetItem, PageScore
from .scoring import fetch_raw_html_baseline, score_page

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"
LIVE_FIELDS = (
    "run_at", "pages_tested", "requests_made", "success_rate", "p50_ms", "p95_ms", "mean_ms",
    "avg_tokens", "median_tokens", "token_savings_pct", "cleanliness_score", "structure_fidelity",
    "table_fidelity", "code_fidelity", "category_success_rate", "page_results",
)


def read_catalog() -> tuple[list[dict[str, Any]], list[DatasetItem]]:
    providers = json.loads((DATA / "providers.json").read_text(encoding="utf-8"))["providers"]
    raw_items = json.loads((DATA / "dataset.json").read_text(encoding="utf-8"))["items"]
    return providers, [DatasetItem(**item) for item in raw_items]


def _pending_status(slug: str, configured: bool) -> str:
    # Jina is anonymous-capable and Crawl4AI is an optional local baseline.
    # Both remain explicitly pending until the orchestrator performs a live run.
    return "awaiting_live_run" if slug in {"jina", "crawl4ai"} or configured else "awaiting_api_key"


def _pending_entry(provider: dict[str, Any], configured: bool = False) -> dict[str, Any]:
    entry = {"slug": provider["slug"], "name": provider["name"], "measurement_status": _pending_status(provider["slug"], configured)}
    entry.update({key: None for key in LIVE_FIELDS if key != "page_results"})
    entry["page_results"] = []
    entry["pricing_benchmark"] = pricing_benchmark(provider)
    return entry


def initialize_results(output: Path) -> dict[str, Any]:
    providers, items = read_catalog()
    result = {
        "schema_version": "1.0", "generated_at": None, "pricing_verified_at": "2026-12-12",
        "dataset_items": len(items), "dataset_verification": {
            "live_reachability_checked": False, "keyword_matches_checked": False,
            "note": "Offline initialization. Live URL, keyword, and browser checks remain pending.",
        },
        "providers": [_pending_entry(provider, get_adapter(provider["slug"]).is_configured()) for provider in providers],
        "run_config": {"mode": "pricing_only", "monthly_pages": 100000, "js_pct": 30, "stealth_pct": 10},
    }
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(result, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    return result


def _score_dict(score: PageScore) -> dict[str, Any]:
    data = {
        "item_id": score.item_id, "category": score.category, "status_code": score.status_code,
        "passed": score.passed, "failure_reason": score.failure_reason, "latency_ms": round(score.latency_ms, 2),
        "word_count": score.word_count, "md_tokens": score.md_tokens, "raw_html_tokens": score.raw_html_tokens,
        "token_savings_pct": score.token_savings_pct, "cleanliness_score": score.cleanliness_score,
        "structure_fidelity": score.structure_fidelity, "table_fidelity": score.table_fidelity,
        "code_fidelity": score.code_fidelity, "keyword_hit_ratio": score.keyword_hit_ratio,
        "missing_keywords": score.missing_keywords, "credits_used": score.credits_used,
    }
    if score.fact_passed is not None:
        data.update({
            "fact_hit_ratio": score.fact_hit_ratio,
            "fact_passed": score.fact_passed,
            "missing_facts": score.missing_facts,
        })
    return data


def _aggregate(slug: str, provider: dict[str, Any], scores: list[PageScore], requests: int) -> dict[str, Any]:
    passed_scores = [score for score in scores if score.passed] or scores
    latencies = [score.latency_ms for score in passed_scores]
    md_tokens_list = [score.md_tokens for score in passed_scores]
    avg_tokens = round(statistics.mean(md_tokens_list), 2) if md_tokens_list else None

    def average(attr: str) -> float | None:
        values = [value for score in passed_scores if (value := getattr(score, attr)) is not None]
        return round(statistics.mean(values), 2) if values else None

    category_rates: dict[str, float | None] = {}
    for category in CATEGORIES:
        category_scores = [score for score in scores if score.category == category]
        category_rates[category] = (
            round(sum(score.passed for score in category_scores) / len(category_scores) * 100, 2)
            if category_scores else None
        )
    measured_success_rate = round(sum(score.passed for score in scores) / max(1, len(scores)) * 100, 2)
    pricing_full = calculate_provider_workload_cost(
        provider, 100_000, 30, 10,
        round(avg_tokens) if avg_tokens is not None else None,
        measured_success_rate / 100,
    )
    pricing = {
        key: pricing_full[key] for key in (
            "monthly_pages", "js_pct", "stealth_pct", "success_rate_assumption",
            "monthly_cost_usd", "effective_cost_per_1k_usd", "advertised_cost_per_1k_usd",
            "effective_multiplier", "breakdown",
        )
    }
    fact_results = [score.fact_passed for score in scores if score.fact_passed is not None]
    return {
        "slug": slug, "name": provider["name"], "measurement_status": "live_measured",
        "run_at": datetime.now(timezone.utc).isoformat(),
        "pages_tested": len(scores), "requests_made": requests,
        "success_rate": measured_success_rate,
        "p50_ms": round(statistics.median(latencies), 2) if latencies else None,
        "p95_ms": round(statistics.quantiles(latencies, n=20, method="inclusive")[18], 2) if len(latencies) > 1 else (round(latencies[0], 2) if latencies else None),
        "mean_ms": round(statistics.mean(latencies), 2) if latencies else None,
        "avg_tokens": avg_tokens,
        "median_tokens": round(statistics.median(md_tokens_list), 2) if md_tokens_list else None,
        "token_savings_pct": average("token_savings_pct"),
        "cleanliness_score": average("cleanliness_score"),
        "structure_fidelity": average("structure_fidelity"),
        "table_fidelity": average("table_fidelity"),
        "code_fidelity": average("code_fidelity"),
        "category_success_rate": category_rates, "page_results": [_score_dict(score) for score in scores],
        "fact_pass_rate": (
            round(sum(fact_results) / len(fact_results), 4) if fact_results else None
        ),
        "pricing_benchmark": pricing,
    }


def _dataset_verification(entries: list[dict[str, Any]], items: list[DatasetItem]) -> dict[str, Any]:
    observations: dict[str, list[dict[str, Any]]] = {}
    for entry in entries:
        if entry.get("measurement_status") != "live_measured":
            continue
        for result in entry.get("page_results", []):
            observations.setdefault(result["item_id"], []).append(result)
    ids = {item.id for item in items}
    checked_ids = ids & set(observations)
    reachable_ids = {
        item_id for item_id, rows in observations.items()
        if any(200 <= row.get("status_code", 0) < 300 for row in rows)
    }
    keyword_checked_ids = {
        item_id for item_id, rows in observations.items()
        if any(isinstance(row.get("keyword_hit_ratio"), (int, float)) for row in rows)
    }
    keyword_passed_ids = {
        item_id for item_id, rows in observations.items()
        if any(row.get("keyword_hit_ratio", 0) >= 0.6 for row in rows)
    }
    return {
        "live_reachability_checked": reachable_ids >= ids,
        "keyword_matches_checked": keyword_checked_ids >= ids,
        "keyword_match_threshold_passed_for_all_urls": keyword_passed_ids >= ids,
        "urls_with_live_observations": sorted(checked_ids),
        "urls_observed_http_2xx": sorted(reachable_ids & ids),
        "urls_passing_keyword_threshold": sorted(keyword_passed_ids & ids),
        "unchecked_urls": sorted(ids - checked_ids),
        "note": "Status and keyword checks use live provider page responses. Offline pricing initialization makes no reachability claims.",
    }


async def run_provider(provider: dict[str, Any], items: list[DatasetItem], args: argparse.Namespace) -> dict[str, Any]:
    adapter = get_adapter(provider["slug"], args.max_requests_per_provider)
    if not adapter.is_configured():
        if provider["slug"] == "crawl4ai":
            print("Crawl4AI not installed — run inside .venv", file=sys.stderr)
        return _pending_entry(provider, False)
    selected = items[:min(args.limit, args.max_requests_per_provider)]
    sem = asyncio.Semaphore(1 if provider["slug"] == "jina" and not os.getenv("JINA_API_KEY") else args.concurrency)

    async def one(item: DatasetItem) -> PageScore | None:
        async with sem:
            try:
                result = await adapter.fetch(item)
            except BudgetExhausted:
                return None
            if args.save_samples and result.markdown:
                representative_ids = {
                    "static_docs": "python-asyncio",
                    "complex_tables": "wiki-browsers",
                    "code_heavy": "go-effective",
                    "js_spa": "toscrape-js",
                    "longform_multilingual": "pg-superlinear",
                }
                if item.id == representative_ids.get(item.category):
                    sample_path = DATA / "samples" / provider["slug"] / f"{item.id}.md"
                    sample_path.parent.mkdir(parents=True, exist_ok=True)
                    excerpt = result.markdown[:1500]
                    if len(result.markdown) > 1500:
                        excerpt += "\n\n[truncated]"
                    sample_path.write_text(excerpt + "\n", encoding="utf-8")
            raw_tokens = None
            # Raw baseline is explicitly best-effort. Offline environments simply score without it.
            try:
                _, raw_tokens = await asyncio.to_thread(fetch_raw_html_baseline, item.url)
            except Exception:
                pass
            return score_page(item, result, raw_tokens)

    async with adapter:
        results = await asyncio.gather(*(one(item) for item in selected))
    scores = [score for score in results if score is not None]
    if not scores:
        return _pending_entry(provider, configured=True)
    return _aggregate(provider["slug"], provider, scores, adapter.requests_made)


def _is_total_outage(entry: dict[str, Any]) -> bool:
    """Detect suspended keys, exhausted quotas, or full outages (0 passing pages / 0 tokens)."""
    if entry.get("measurement_status") != "live_measured":
        return False
    return (
        (entry.get("success_rate") or 0) <= 0
        or (entry.get("avg_tokens") or 0) <= 0
        or (entry.get("median_tokens") or 0) <= 0
    )


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--providers", default="all-configured")
    parser.add_argument("--limit", type=int, default=20)
    parser.add_argument("--max-requests-per-provider", type=int, default=25)
    parser.add_argument("--concurrency", type=int, default=2)
    parser.add_argument("--output", type=Path, default=DATA / "results.json")
    parser.add_argument("--save-history", action=argparse.BooleanOptionalAction, default=True)
    parser.add_argument("--save-samples", action=argparse.BooleanOptionalAction, default=False)
    parser.add_argument("--merge", action="store_true")
    parser.add_argument("--init-pricing-only", action="store_true")
    args = parser.parse_args(argv)
    if args.limit < 1 or args.max_requests_per_provider < 1 or args.concurrency < 1:
        parser.error("--limit, --max-requests-per-provider, and --concurrency must be positive")
    if args.init_pricing_only:
        initialize_results(args.output)
        return 0
    providers, items = read_catalog()
    selected = all_slugs() if args.providers == "all-configured" else [slug.strip() for slug in args.providers.split(",") if slug.strip()]
    unknown = set(selected) - {provider["slug"] for provider in providers}
    if unknown:
        parser.error(f"Unknown provider(s): {', '.join(sorted(unknown))}")
    previous = json.loads(args.output.read_text(encoding="utf-8")) if args.merge and args.output.exists() else None
    existing = {entry["slug"]: entry for entry in previous.get("providers", [])} if previous else {}
    entries = []
    for provider in providers:
        slug = provider["slug"]
        has_prev_live = slug in existing and existing[slug].get("measurement_status") == "live_measured"
        if slug in selected:
            adapter = get_adapter(slug)
            if args.merge and has_prev_live and not adapter.is_configured():
                entries.append(existing[slug])
            else:
                fresh = asyncio.run(run_provider(provider, items, args))
                if _is_total_outage(fresh):
                    if args.merge and has_prev_live:
                        print(
                            f"WARNING: {slug} returned 0 passing pages (key/quota/outage); preserving previous live_measured snapshot.",
                            file=sys.stderr,
                        )
                        entries.append(existing[slug])
                    else:
                        print(
                            f"WARNING: {slug} returned 0 passing pages (key/quota/outage); recording pending status.",
                            file=sys.stderr,
                        )
                        entries.append(_pending_entry(provider, configured=True))
                else:
                    if fresh.get("measurement_status") == "live_measured":
                        print(
                            f"[runner] {slug}: {fresh['success_rate']}% pass, p50={fresh['p50_ms']}ms, "
                            f"clean={fresh['cleanliness_score']}, struct={fresh['structure_fidelity']}",
                        )
                    entries.append(fresh)
        elif has_prev_live:
            entries.append(existing[slug])
        else:
            entries.append(_pending_entry(provider, get_adapter(slug).is_configured()))
    output = {
        "schema_version": "1.0", "generated_at": datetime.now(timezone.utc).isoformat(),
        "pricing_verified_at": "2026-12-12", "dataset_items": len(items),
        "dataset_verification": _dataset_verification(entries, items),
        "providers": entries, "run_config": vars(args),
    }
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(output, indent=2, ensure_ascii=False, default=str) + "\n", encoding="utf-8")
    if args.save_history:
        history = DATA / "history" / f"{date.today().isoformat()}.json"
        history.parent.mkdir(parents=True, exist_ok=True)
        history.write_text(json.dumps(output, indent=2, ensure_ascii=False, default=str) + "\n", encoding="utf-8")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
