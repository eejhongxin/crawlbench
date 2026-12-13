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


if __name__ == "__main__":
    unittest.main()
