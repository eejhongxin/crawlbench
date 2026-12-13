import json
import unittest
from pathlib import Path

from bench.cost_model import calculate_provider_workload_cost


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


if __name__ == "__main__":
    unittest.main()
