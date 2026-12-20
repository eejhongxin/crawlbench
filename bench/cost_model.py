"""Amortized costs for a workload, ignoring trial allowances and plan minimums."""

from math import isfinite
from typing import Any


def _rates(provider: dict, avg_tokens: float | None) -> tuple[float, float, float]:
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
    avg_tokens_per_page: float | None = None,
    success_rate: float = 1.0,
    retry_multiplier: float = 1.0,
    llm_input_usd_per_1m: float = 0.0,
    median_tokens_per_page: float | None = None,
    mean_tokens_per_page: float | None = None,
) -> dict[str, Any]:
    """Price attempted pages, normalizing effective CPM to successes.

    Give each workload share in percent or as a fraction. Success rate is 0..1.
    Effective cost and multiplier are undefined without any successful pages.
    """
    if type(monthly_pages) is not int or monthly_pages < 0:
        raise ValueError("monthly_pages must be a non-negative integer")
    if avg_tokens_per_page is not None and (not isfinite(avg_tokens_per_page) or avg_tokens_per_page < 0):
        raise ValueError("Invalid token count")
    if not isfinite(retry_multiplier) or retry_multiplier < 1:
        raise ValueError("retry_multiplier must be finite and at least 1")
    if not isfinite(llm_input_usd_per_1m) or llm_input_usd_per_1m < 0:
        raise ValueError("llm_input_usd_per_1m must be finite and non-negative")
    for token_count in (median_tokens_per_page, mean_tokens_per_page):
        if token_count is not None and (not isfinite(token_count) or token_count < 0):
            raise ValueError("Invalid downstream LLM token count")
    if not 0 <= success_rate <= 1:
        raise ValueError("success_rate must be between 0 and 1")
    js_pct = js_pct / 100 if js_pct > 1 else js_pct
    stealth_pct = stealth_pct / 100 if stealth_pct > 1 else stealth_pct
    if not (js_pct >= 0 and stealth_pct >= 0 and js_pct + stealth_pct <= 1):
        raise ValueError("Invalid workload shares")
    base = provider["cost_per_1k_pages_usd"]["advertised_base"]
    static, js, stealth = _rates(provider, avg_tokens_per_page)
    billable = monthly_pages * retry_multiplier * (
        1 if provider["charges_on_http_error"] else success_rate
    ) / 1000
    breakdown = {
        "static_usd": billable * (1 - (js_pct + stealth_pct)) * static,
        "js_usd": billable * js_pct * js,
        "stealth_usd": billable * stealth_pct * stealth,
    }
    total = sum(breakdown.values())
    successes = monthly_pages * success_rate
    effective = 1000 * total / successes if successes else None
    extraction_monthly = round(total, 6)
    effective_per_1k = round(effective, 6) if successes else None

    def llm_cost(tokens: float | None) -> tuple[float | None, float | None, float | None, float | None]:
        if llm_input_usd_per_1m == 0:
            return 0.0, 0.0, extraction_monthly, effective_per_1k
        if tokens is None:
            return None, None, None, None
        per_1k = tokens * retry_multiplier * llm_input_usd_per_1m / 1000
        monthly = successes / 1000 * per_1k
        total_per_1k = effective + per_1k if successes else None
        return (
            round(monthly, 6),
            round(per_1k, 6),
            round(total + monthly, 6),
            round(total_per_1k, 6) if total_per_1k is not None else None,
        )

    typical_monthly, typical_per_1k, total_typical_monthly, total_typical_per_1k = llm_cost(
        median_tokens_per_page
    )
    worst_monthly, worst_per_1k, total_worst_monthly, total_worst_per_1k = llm_cost(
        mean_tokens_per_page
    )
    return {
        "monthly_pages": monthly_pages,
        "js_pct": round(js_pct * 100, 6),
        "stealth_pct": round(stealth_pct * 100, 6),
        "success_rate_assumption": success_rate,
        "monthly_cost_usd": extraction_monthly,
        "effective_cost_per_1k_usd": effective_per_1k,
        "advertised_cost_per_1k_usd": base,
        "effective_multiplier": round(effective / base, 6) if successes else None,
        "breakdown": {key: round(value, 6) for key, value in breakdown.items()},
        "retry_multiplier": retry_multiplier,
        "llm_input_usd_per_1m": llm_input_usd_per_1m,
        "llm_typical_monthly_usd": typical_monthly,
        "llm_typical_per_1k_usd": typical_per_1k,
        "llm_worst_monthly_usd": worst_monthly,
        "llm_worst_per_1k_usd": worst_per_1k,
        "total_typical_monthly_usd": total_typical_monthly,
        "total_typical_per_1k_usd": total_typical_per_1k,
        "total_worst_monthly_usd": total_worst_monthly,
        "total_worst_per_1k_usd": total_worst_per_1k,
    }


def calculate_cost_per_correct_answer(
    extraction_cost_per_1k_usd: float,
    fact_pass_rate: float | None,
    llm_cost_per_1k_usd: float | None = 0.0,
) -> float | None:
    """Return cost per 1,000 factually correct answers, or None when unknown."""
    if fact_pass_rate is None or fact_pass_rate == 0 or llm_cost_per_1k_usd is None:
        return None
    if not isfinite(fact_pass_rate) or not 0 < fact_pass_rate <= 1:
        raise ValueError("fact_pass_rate must be between 0 and 1")
    if not isfinite(extraction_cost_per_1k_usd) or extraction_cost_per_1k_usd < 0:
        raise ValueError("extraction_cost_per_1k_usd must be finite and non-negative")
    if not isfinite(llm_cost_per_1k_usd) or llm_cost_per_1k_usd < 0:
        raise ValueError("llm_cost_per_1k_usd must be finite and non-negative")
    return round((extraction_cost_per_1k_usd + llm_cost_per_1k_usd) / fact_pass_rate, 6)


def pricing_benchmark(provider: dict, avg_tokens: float | None = None) -> dict:
    """Keep the mix and assumed success rate comparable across all providers."""
    tokens = round(avg_tokens) if avg_tokens is not None else None
    workload = calculate_provider_workload_cost(provider, 100_000, 30, 10, tokens)
    # Preserve the established serialized pricing_benchmark schema exactly.
    legacy_keys = (
        "monthly_pages", "js_pct", "stealth_pct", "success_rate_assumption",
        "monthly_cost_usd", "effective_cost_per_1k_usd", "advertised_cost_per_1k_usd",
        "effective_multiplier", "breakdown",
    )
    return {key: workload[key] for key in legacy_keys}
