import json
import tempfile
import unittest
from pathlib import Path

from bench.runner import initialize_results, main
from bench.validate_data import validate


class ValidationTests(unittest.TestCase):
    def test_pricing_initialization_and_validation(self):
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / "results.json"
            self.assertEqual(main(["--init-pricing-only", "--output", str(output)]), 0)
            validate(results_path=output)

    def test_hallucinated_pending_metrics_are_rejected(self):
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / "results.json"
            initialize_results(output)
            data = json.loads(output.read_text())
            data["providers"][0]["measurement_status"] = "awaiting_api_key"
            data["providers"][0]["success_rate"] = 99
            output.write_text(json.dumps(data))
            with self.assertRaises(AssertionError):
                validate(results_path=output)

    def test_optional_fact_metrics_are_validated_without_changing_legacy_data(self):
        source = Path(__file__).parents[2] / "data/results.json"
        report = json.loads(source.read_text(encoding="utf-8"))
        live = next(row for row in report["providers"] if row["measurement_status"] == "live_measured")
        live["fact_pass_rate"] = 0.5
        live["page_results"][0].update({
            "fact_hit_ratio": 0.5,
            "fact_passed": False,
            "missing_facts": ["expected-price"],
        })
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / "results.json"
            output.write_text(json.dumps(report), encoding="utf-8")
            validate(results_path=output)

            live["fact_pass_rate"] = 1.1
            output.write_text(json.dumps(report), encoding="utf-8")
            with self.assertRaises(AssertionError):
                validate(results_path=output)


if __name__ == "__main__":
    unittest.main()
