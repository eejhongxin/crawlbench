"""Amortized costs for a workload, ignoring trial allowances and plan minimums."""

from math import isfinite
from typing import Any


def _rates(provider: dict, avg_tokens: int | None) -> tuple[float, float, float]:
    """Return static, JS and stealth rates per thousand billable pages."""
    plan = provider["reference_plan"]
    model = provider["billing_model"]
    multipliers = provider["multipliers"]
    match model:
        case "credit_multiplier" | "credit_per_page":
            base = plan["unit_price_per_1k_credits_usd"]
        case "flat_cpm":
            base = plan["unit_price_per_1k_requests_usd"]
        case "compute_unit":
            # The reference Cheerio workload uses one CU per thousand URLs.
            base = plan["unit_price_per_cu_usd"]
        case "output_tokens":
            tokens = plan["assumed_avg_tokens_per_page"] if avg_tokens is None else avg_tokens
            base = tokens * plan["unit_price_per_1m_tokens_usd"] / 1000
        case "credit_per_batch":
            # Full five-URL batches. Avoid compounding the rounded per-credit quote.
            base = 200 * plan["monthly_usd"] / plan["included_credits"]
        case "self_hosted_infra":
            # The proxy rate is quoted directly. Its displayed 41.67x is rounded.
            js = 1000 * plan["monthly_usd"] / plan["assumed_monthly_js_capacity"]
            return js / multipliers["js_render"], js, provider["cost_per_1k_pages_usd"]["stealth_antibot"]
        case _:
            raise ValueError(f"Unknown billing model {model}")
    return base * multipliers["static"], base * multipliers["js_render"], base * multipliers["stealth_antibot"]


def calculate_provider_workload_cost(
    provider: dict,
    monthly_pages: int,
    js_pct: float,
    stealth_pct: float,
    avg_tokens_per_page: int | None = None,
    success_rate: float = 1.0,
) -> dict[str, Any]:
    """Price attempted pages, normalizing effective CPM to successes.

    Give each workload share in percent or as a fraction. Success rate is 0..1.
    Effective cost and multiplier are undefined without any successful pages.
    """
    if type(monthly_pages) is not int or monthly_pages < 0:
        raise ValueError("monthly_pages must be a non-negative integer")
    if avg_tokens_per_page is not None and (not isfinite(avg_tokens_per_page) or avg_tokens_per_page < 0):
        raise ValueError("Invalid token count")
    if not 0 <= success_rate <= 1:
        raise ValueError("success_rate must be between 0 and 1")
    js_pct = js_pct / 100 if js_pct > 1 else js_pct
    stealth_pct = stealth_pct / 100 if stealth_pct > 1 else stealth_pct
    if not (js_pct >= 0 and stealth_pct >= 0 and js_pct + stealth_pct <= 1):
        raise ValueError("Invalid workload shares")
    base = provider["cost_per_1k_pages_usd"]["advertised_base"]
    static, js, stealth = _rates(provider, avg_tokens_per_page)
    billable = monthly_pages * (1 if provider["charges_on_http_error"] else success_rate) / 1000
    breakdown = {
        "static_usd": billable * (1 - (js_pct + stealth_pct)) * static,
        "js_usd": billable * js_pct * js,
        "stealth_usd": billable * stealth_pct * stealth,
    }
    total = sum(breakdown.values())
    successes = monthly_pages * success_rate
    effective = 1000 * total / successes if successes else None
    return {
        "monthly_pages": monthly_pages,
        "js_pct": round(js_pct * 100, 6),
        "stealth_pct": round(stealth_pct * 100, 6),
        "success_rate_assumption": success_rate,
        "monthly_cost_usd": round(total, 6),
        "effective_cost_per_1k_usd": round(effective, 6) if successes else None,
        "advertised_cost_per_1k_usd": base,
        "effective_multiplier": round(effective / base, 6) if successes else None,
        "breakdown": {key: round(value, 6) for key, value in breakdown.items()},
    }


def pricing_benchmark(provider: dict, avg_tokens: float | None = None) -> dict:
    """Keep the mix and assumed success rate comparable across all providers."""
    tokens = round(avg_tokens) if avg_tokens is not None else None
    return calculate_provider_workload_cost(provider, 100_000, 30, 10, tokens)
