import unittest
from unittest.mock import patch

from bench.models import DatasetItem, FactCheck, FetchResult
from bench.scoring import estimate_tokens, score_page


def item(**overrides):
    values = {
        "id": "test", "url": "https://example.test", "title": "Test",
        "category": "static_docs", "requires_js": False, "expected_has_table": False,
        "expected_has_code": False, "expected_min_words": 3,
        "expected_keywords": ["alpha", "beta", "gamma"], "difficulty": "easy", "notes": "",
    }
    values.update(overrides)
    return DatasetItem(**values)


class ScoringTests(unittest.TestCase):
    def test_special_tokens_are_treated_as_text(self):
        text = "<|endoftext|> hello"
        self.assertGreater(estimate_tokens(text), 0)
        with patch.dict("sys.modules", {"tiktoken": None}):
            self.assertGreater(estimate_tokens(text), 0)

    def test_token_estimation_counts_cjk_deterministically_without_optional_package(self):
        with patch.dict("sys.modules", {"tiktoken": None}):
            self.assertGreaterEqual(estimate_tokens("你好世界"), 4)
            self.assertGreater(estimate_tokens("你好世界"), estimate_tokens("abcd"))

    def test_clean_markdown_passes_and_computes_savings(self):
        result = FetchResult("test", "https://example.test", "# Alpha\n\nalpha beta gamma words", 200, 12, True)
        score = score_page(item(), result, 100)
        self.assertTrue(score.passed)
        self.assertGreater(score.token_savings_pct, 0)
        self.assertEqual(score.cleanliness_score, 100)

    def test_heading_fidelity(self):
        for headings, expected in (("", 0), ("# Title\n", 85), ("# Title\n## Section\n", 100)):
            with self.subTest(headings=headings):
                result = FetchResult("x", "u", headings + "alpha beta gamma", 200, 1, True)
                self.assertEqual(score_page(item(), result, None).structure_fidelity, expected)

    def test_block_terms_in_long_documentation(self):
        text = "alpha beta gamma access denied captcha " + "example " * 594
        result = FetchResult("x", "u", text, 200, 1, True)
        self.assertEqual(result.word_count, 600)
        self.assertTrue(score_page(item(), result, None).passed)
        unrelated = item(expected_keywords=["alpha", "delta", "epsilon"])
        self.assertIn("bot-block interstitial detected", score_page(unrelated, result, None).failure_reason)

    def test_short_and_strict_interstitials_with_matching_keywords(self):
        short = "Access Denied alpha beta gamma " + "example " * 20
        long = "alpha beta gamma " + "example " * 600
        for text in (short, "Just a moment... " + long, "Attention Required! | Cloudflare " + long):
            with self.subTest(prefix=text[:30]):
                result = FetchResult("x", "u", text, 200, 1, True)
                score = score_page(item(), result, None)
                self.assertFalse(score.passed)
                self.assertEqual(score.failure_reason, "bot-block interstitial detected")
        late_mention = FetchResult("x", "u", long + "Just a moment...", 200, 1, True)
        self.assertTrue(score_page(item(), late_mention, None).passed)

    def test_table_fidelity_and_code_fidelity(self):
        table = "| A | B |\n| --- | --- |\n| 1 | 2 |\n# Heading"
        score = score_page(item(category="complex_tables", expected_has_table=True), FetchResult("x", "u", table + " alpha beta gamma", 200, 1, True), None)
        self.assertEqual(score.table_fidelity, 100)
        code = "# Heading\n```python\n    print('alpha')\n```\nalpha beta gamma"
        score = score_page(item(category="code_heavy", expected_has_code=True), FetchResult("x", "u", code, 200, 1, True), None)
        self.assertEqual(score.code_fidelity, 100)

    def test_bot_block_and_empty_js_are_failures(self):
        blocked = FetchResult("x", "u", "captcha verify you are human", 200, 1, True)
        self.assertFalse(score_page(item(expected_min_words=1, expected_keywords=["captcha"]), blocked, None).passed)
        empty = FetchResult("x", "u", "", 200, 1, True)
        self.assertFalse(score_page(item(), empty, None).passed)

    def test_html_leakage_and_boilerplate_are_penalized(self):
        text = "<div>Cookie Preferences</div>\n\n\n\nalpha beta gamma"
        score = score_page(item(), FetchResult("x", "u", text, 200, 1, True), None)
        self.assertLess(score.cleanliness_score, 100)

    def test_fact_checks_accept_case_insensitive_literal_and_regex_patterns(self):
        dataset_item = item(expected_facts=[
            {
                "id": "release-version",
                "question": "Which release is documented?",
                "accepted_patterns": [r"version\s+2\.4"],
            },
            {
                "id": "feature-flag",
                "question": "Which feature flag is enabled?",
                "accepted_patterns": ["Feature [Search]"],
            },
        ])
        self.assertIsInstance(dataset_item.expected_facts[0], FactCheck)
        result = FetchResult(
            "x", "u", "# Reference\nVersion 2.4\nFeature [Search]\nalpha beta gamma",
            200, 1, True,
        )
        score = score_page(dataset_item, result, None)
        self.assertTrue(score.passed)
        self.assertEqual(score.fact_hit_ratio, 1.0)
        self.assertTrue(score.fact_passed)
        self.assertEqual(score.missing_facts, [])

    def test_partial_fact_miss_does_not_change_existing_pass_gate(self):
        dataset_item = item(expected_facts=(
            FactCheck("present", "Present fact?", ("fact survived",)),
            FactCheck("missing", "Missing fact?", ("missing value 7",)),
        ))
        result = FetchResult("x", "u", "# Facts\nfact survived\nalpha beta gamma", 200, 1, True)
        score = score_page(dataset_item, result, None)
        self.assertTrue(score.passed)
        self.assertEqual(score.fact_hit_ratio, 0.5)
        self.assertFalse(score.fact_passed)
        self.assertEqual(score.missing_facts, ["missing"])

    def test_empty_fact_pattern_never_matches_every_document(self):
        dataset_item = item(expected_facts=(
            FactCheck("empty-pattern", "Which fact survived?", ("",)),
        ))
        result = FetchResult("x", "u", "# Facts\nalpha beta gamma", 200, 1, True)

        score = score_page(dataset_item, result, None)

        self.assertTrue(score.passed)
        self.assertEqual(score.fact_hit_ratio, 0.0)
        self.assertFalse(score.fact_passed)
        self.assertEqual(score.missing_facts, ["empty-pattern"])

    def test_empty_fact_checks_preserve_legacy_optional_values(self):
        result = FetchResult("x", "u", "# Title\nalpha beta gamma", 200, 1, True)
        score = score_page(item(), result, None)
        self.assertTrue(score.passed)
        self.assertIsNone(score.fact_hit_ratio)
        self.assertIsNone(score.fact_passed)
        self.assertEqual(score.missing_facts, [])


if __name__ == "__main__":
    unittest.main()
