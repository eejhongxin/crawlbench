import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from bench.models import PageScore
from bench.runner import DATA, _aggregate, _score_dict, initialize_results, main as runner_main
from bench.validate_data import validate


class RunnerTests(unittest.TestCase):
    @staticmethod
    def make_score(item_id, passed, latency_ms, md_tokens, token_savings_pct):
        return PageScore(
            item_id=item_id, category="static_docs", status_code=200 if passed else 500, passed=passed,
            failure_reason=None if passed else "provider error", latency_ms=latency_ms,
            word_count=100 if passed else 0, md_tokens=md_tokens, raw_html_tokens=None,
            token_savings_pct=token_savings_pct, cleanliness_score=90 if passed else 0,
            structure_fidelity=80 if passed else 0, table_fidelity=None, code_fidelity=None,
            keyword_hit_ratio=1.0 if passed else 0, missing_keywords=[], credits_used=None,
        )

    def test_live_aggregation_produces_validator_compatible_record(self):
        providers = json.loads((DATA / "providers.json").read_text())["providers"]
        dataset = json.loads((DATA / "dataset.json").read_text())["items"]
        provider = next(value for value in providers if value["slug"] == "jina")
        item = dataset[0]
        score = PageScore(
            item_id=item["id"], category=item["category"], status_code=200, passed=True,
            failure_reason=None, latency_ms=1.25, word_count=item["expected_min_words"],
            md_tokens=100, raw_html_tokens=200, token_savings_pct=50,
            cleanliness_score=95, structure_fidelity=75, table_fidelity=None,
            code_fidelity=80 if item["expected_has_code"] else None,
            keyword_hit_ratio=1.0, missing_keywords=[], credits_used=None,
        )
        live = _aggregate("jina", provider, [score], requests=1)
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / "results.json"
            report = initialize_results(output)
            report["providers"] = [
                live if entry["slug"] == "jina" else entry for entry in report["providers"]
            ]
            output.write_text(json.dumps(report))
            validate(results_path=output)
            for field, invalid_value in (("median_tokens", 0), ("name", "")):
                invalid_report = dict(report)
                invalid_report["providers"] = [
                    dict(entry, **{field: invalid_value}) if entry["slug"] == "jina" else entry
                    for entry in report["providers"]
                ]
                output.write_text(json.dumps(invalid_report))
                with self.subTest(field=field), self.assertRaises(AssertionError):
                    validate(results_path=output)
        self.assertEqual(live["pages_tested"], 1)
        self.assertEqual(live["success_rate"], 100)
        self.assertEqual(set(live["category_success_rate"]), {
            "static_docs", "complex_tables", "code_heavy", "js_spa", "longform_multilingual",
        })
        self.assertEqual(live["name"], provider["name"])
        self.assertEqual(live["median_tokens"], 100)
        self.assertIsNone(live["fact_pass_rate"])
        self.assertNotIn("fact_hit_ratio", live["page_results"][0])
        self.assertEqual(live["pricing_benchmark"]["success_rate_assumption"], 1)
        self.assertEqual(live["pricing_benchmark"]["monthly_cost_usd"], 0.5)

    def test_passed_pages_drive_quality_and_latency_aggregates(self):
        provider = next(
            row for row in json.loads((DATA / "providers.json").read_text())["providers"]
            if row["slug"] == "jina"
        )
        scores = [
            self.make_score("passed-a", True, 100, 100, 80),
            self.make_score("passed-b", True, 300, 300, 60),
            self.make_score("passed-c", True, 500, 957000, 40),
            self.make_score("failed-empty", False, 10000, 0, 0),
        ]
        live = _aggregate("jina", provider, scores, requests=4)
        self.assertEqual(live["name"], provider["name"])
        self.assertEqual(live["avg_tokens"], 319133.33)
        self.assertEqual(live["median_tokens"], 300)
        self.assertEqual(live["p50_ms"], 300)
        self.assertEqual(live["p95_ms"], 480)
        self.assertEqual(live["mean_ms"], 300)
        self.assertEqual(live["token_savings_pct"], 60)
        self.assertEqual(live["pricing_benchmark"]["monthly_cost_usd"], 1196.74875)

    def test_all_failed_pages_are_used_as_aggregation_fallback(self):
        provider = next(
            row for row in json.loads((DATA / "providers.json").read_text())["providers"]
            if row["slug"] == "jina"
        )
        live = _aggregate("jina", provider, [self.make_score("failed", False, 100, 12, 0)], requests=1)
        self.assertEqual(live["avg_tokens"], 12)
        self.assertEqual(live["median_tokens"], 12)
        self.assertEqual(live["mean_ms"], 100)

    def test_optional_fact_pass_rate_aggregates_only_scored_fact_pages(self):
        passing = self.make_score("fact-pass", True, 100, 100, 50)
        passing.fact_hit_ratio = 1
        passing.fact_passed = True
        failing = self.make_score("fact-fail", True, 150, 100, 50)
        failing.fact_hit_ratio = 0.5
        failing.fact_passed = False
        failing.missing_facts = ["required-cell"]
        legacy = self.make_score("legacy", True, 175, 100, 50)
        pages = [_score_dict(score) for score in (passing, failing, legacy)]
        self.assertEqual(pages[0]["fact_hit_ratio"], 1)
        self.assertEqual(pages[1]["missing_facts"], ["required-cell"])
        self.assertNotIn("fact_passed", pages[2])

        provider = next(
            row for row in json.loads((DATA / "providers.json").read_text())["providers"]
            if row["slug"] == "jina"
        )
        live = _aggregate("jina", provider, [passing, failing, legacy], requests=3)
        self.assertEqual(live["fact_pass_rate"], 0.5)

        no_facts = _aggregate("jina", provider, [legacy], requests=1)
        self.assertIsNone(no_facts["fact_pass_rate"])

    def test_merge_preserves_previous_live_snapshot_on_total_outage(self):
        providers = json.loads((DATA / "providers.json").read_text())["providers"]
        dataset = json.loads((DATA / "dataset.json").read_text())["items"]
        provider = next(row for row in providers if row["slug"] == "scrapfly")
        item = dataset[0]
        previous_live = _aggregate("scrapfly", provider, [
            PageScore(
                item_id=item["id"], category=item["category"], status_code=200, passed=True,
                failure_reason=None, latency_ms=250.0, word_count=item["expected_min_words"],
                md_tokens=500, raw_html_tokens=1000, token_savings_pct=50.0,
                cleanliness_score=96.0, structure_fidelity=88.0, table_fidelity=None,
                code_fidelity=90.0 if item["expected_has_code"] else None,
                keyword_hit_ratio=1.0, missing_keywords=[], credits_used=1.0,
            )
        ], requests=1)
        outage_entry = _aggregate("scrapfly", provider, [
            self.make_score(item["id"], False, 150.0, 0, 0)
        ], requests=1)

        class FakeAdapter:
            def is_configured(self):
                return True

        async def fake_run_provider(prov, items, args):
            return outage_entry

        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / "results.json"
            report = initialize_results(output)
            report["providers"] = [
                previous_live if entry["slug"] == "scrapfly" else entry
                for entry in report["providers"]
            ]
            output.write_text(json.dumps(report), encoding="utf-8")
            with patch("bench.runner.get_adapter", return_value=FakeAdapter()), \
                    patch("bench.runner.run_provider", side_effect=fake_run_provider):
                rc = runner_main([
                    "--providers", "scrapfly", "--limit", "1", "--merge",
                    "--no-save-history", "--output", str(output),
                ])
            self.assertEqual(rc, 0)
            validate(results_path=output)
            updated = json.loads(output.read_text(encoding="utf-8"))
            sf = next(entry for entry in updated["providers"] if entry["slug"] == "scrapfly")
            self.assertEqual(sf["success_rate"], 100.0)
            self.assertEqual(sf["avg_tokens"], 500)


if __name__ == "__main__":
    unittest.main()
