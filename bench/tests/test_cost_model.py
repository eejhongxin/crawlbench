import json
import unittest
from pathlib import Path

from bench.cost_model import (
    calculate_cost_per_correct_answer,
    calculate_provider_workload_cost,
    pricing_benchmark,
)


PROVIDERS = json.loads((Path(__file__).parents[2] / "data/providers.json").read_text())["providers"]


def provider(slug):
    return next(p for p in PROVIDERS if p["slug"] == slug)


class CostModelTests(unittest.TestCase):
    def test_catalog_base_rates(self):
        expected = {
            "firecrawl": (0.99, 0.99, 0.99),
            "apify": (0.20, 2.00, 4.50),
            "scrapingbee": (0.099, 0.495, 7.425),
            "brightdata": (1.50, 1.50, 1.50),
            "jina": (0.225, 0.225, 0.225),
            "tavily": (1.333333, 2.666667, 2.666667),
            "scrapfly": (0.10, 0.60, 3.00),
            "crawl4ai": (0.06, 0.30, 2.50),
        }
        for slug, rates in expected.items():
            result = calculate_provider_workload_cost(provider(slug), 1000, 0, 0)
            self.assertAlmostEqual(result["breakdown"]["static_usd"], rates[0], places=3, msg=slug)
            result = calculate_provider_workload_cost(provider(slug), 1000, 1, 0)
            self.assertAlmostEqual(result["breakdown"]["js_usd"], rates[1], places=3, msg=slug)
            result = calculate_provider_workload_cost(provider(slug), 1000, 0, 1)
            self.assertAlmostEqual(result["breakdown"]["stealth_usd"], rates[2], places=3, msg=slug)

    def test_jina_measured_tokens_override_assumption(self):
        result = calculate_provider_workload_cost(provider("jina"), 1000, 0, 0, avg_tokens_per_page=10000)
        self.assertAlmostEqual(result["effective_cost_per_1k_usd"], 0.5)

    def test_success_only_billing_does_not_charge_failed_pages(self):
        result = calculate_provider_workload_cost(provider("brightdata"), 1000, 0, 0, success_rate=0.5)
        self.assertAlmostEqual(result["monthly_cost_usd"], 0.75)
        self.assertAlmostEqual(result["effective_cost_per_1k_usd"], 1.5)

    def test_error_billing_does_charge_failed_pages(self):
        result = calculate_provider_workload_cost(provider("firecrawl"), 1000, 0, 0, success_rate=0.5)
        self.assertAlmostEqual(result["monthly_cost_usd"], 0.99)
        self.assertAlmostEqual(result["effective_cost_per_1k_usd"], 1.98)

    def test_jina_median_and_mean_downstream_llm_costs(self):
        result = calculate_provider_workload_cost(
            provider("jina"), 100_000, 0, 0,
            llm_input_usd_per_1m=2.5,
            median_tokens_per_page=5_594,
            mean_tokens_per_page=64_854.95,
        )
        self.assertEqual(result["llm_typical_per_1k_usd"], 13.985)
        self.assertEqual(result["llm_worst_per_1k_usd"], 162.137375)
        self.assertEqual(result["llm_typical_monthly_usd"], 1398.5)
        self.assertEqual(result["llm_worst_monthly_usd"], 16213.7375)
        self.assertAlmostEqual(
            result["llm_worst_per_1k_usd"] / result["llm_typical_per_1k_usd"],
            64_854.95 / 5_594,
        )

    def test_awaiting_provider_tokens_remain_unknown_when_llm_cost_is_enabled(self):
        result = calculate_provider_workload_cost(
            provider("brightdata"), 10_000, 0, 0,
            llm_input_usd_per_1m=2.5,
        )
        self.assertEqual(result["monthly_cost_usd"], 15)
        for key in (
            "llm_typical_monthly_usd", "llm_typical_per_1k_usd",
            "llm_worst_monthly_usd", "llm_worst_per_1k_usd",
            "total_typical_monthly_usd", "total_typical_per_1k_usd",
            "total_worst_monthly_usd", "total_worst_per_1k_usd",
        ):
            self.assertIsNone(result[key], key)

    def test_retry_multiplier_scales_error_billed_and_success_only_costs(self):
        for slug in ("firecrawl", "brightdata"):
            with self.subTest(slug=slug):
                base = calculate_provider_workload_cost(
                    provider(slug), 10_000, 0.3, 0.1, success_rate=0.75
                )
                retried = calculate_provider_workload_cost(
                    provider(slug), 10_000, 0.3, 0.1, success_rate=0.75,
                    retry_multiplier=1.5,
                )
                self.assertEqual(retried["monthly_cost_usd"], round(base["monthly_cost_usd"] * 1.5, 6))
                self.assertEqual(
                    retried["effective_cost_per_1k_usd"],
                    round(base["effective_cost_per_1k_usd"] * 1.5, 6),
                )
                self.assertEqual(retried["retry_multiplier"], 1.5)

    def test_retries_also_scale_downstream_reads_per_delivered_page(self):
        result = calculate_provider_workload_cost(
            provider("jina"), 1_000, 0, 0, success_rate=0.5,
            retry_multiplier=1.5, llm_input_usd_per_1m=2,
            median_tokens_per_page=1_000, mean_tokens_per_page=2_000,
        )
        self.assertEqual(result["llm_typical_per_1k_usd"], 3)
        self.assertEqual(result["llm_worst_per_1k_usd"], 6)
        self.assertEqual(result["llm_typical_monthly_usd"], 1.5)
        self.assertEqual(result["total_typical_per_1k_usd"], round(
            result["effective_cost_per_1k_usd"] + 3, 6
        ))

    def test_zero_llm_price_preserves_extraction_totals(self):
        result = calculate_provider_workload_cost(
            provider("brightdata"), 10_000, 0, 0, retry_multiplier=1.5,
        )
        self.assertEqual(result["llm_typical_per_1k_usd"], 0)
        self.assertEqual(result["llm_worst_monthly_usd"], 0)
        self.assertEqual(result["total_typical_monthly_usd"], result["monthly_cost_usd"])
        self.assertEqual(result["total_worst_per_1k_usd"], result["effective_cost_per_1k_usd"])

    def test_cost_per_correct_answer_and_unknown_rate(self):
        self.assertEqual(calculate_cost_per_correct_answer(10, 0.5, 2), 24)
        self.assertEqual(calculate_cost_per_correct_answer(10, 1), 10)
        self.assertIsNone(calculate_cost_per_correct_answer(10, 0.0, 2))
        self.assertIsNone(calculate_cost_per_correct_answer(10, None, 2))
        self.assertIsNone(calculate_cost_per_correct_answer(10, 0.5, None))
        with self.assertRaises(ValueError):
            calculate_cost_per_correct_answer(10, 1.1)

    def test_invalid_optional_cost_assumptions_are_rejected(self):
        for kwargs in (
            {"retry_multiplier": 0.9},
            {"retry_multiplier": float("inf")},
            {"llm_input_usd_per_1m": -0.1},
            {"llm_input_usd_per_1m": float("nan")},
            {"median_tokens_per_page": -1},
            {"mean_tokens_per_page": float("inf")},
        ):
            with self.subTest(kwargs=kwargs), self.assertRaises(ValueError):
                calculate_provider_workload_cost(provider("jina"), 1000, 0, 0, **kwargs)

    def test_pricing_benchmark_serialized_shape_is_unchanged(self):
        result = pricing_benchmark(provider("jina"))
        self.assertEqual(set(result), {
            "monthly_pages", "js_pct", "stealth_pct", "success_rate_assumption",
            "monthly_cost_usd", "effective_cost_per_1k_usd", "advertised_cost_per_1k_usd",
            "effective_multiplier", "breakdown",
        })


if __name__ == "__main__":
    unittest.main()
