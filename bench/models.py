"""Shared input, measurement, and public report schemas."""

from dataclasses import dataclass, field
from pathlib import Path
import re
from typing import Any

DATA_DIR = Path(__file__).resolve().parents[1] / "data"
CATEGORIES = ("static_docs", "complex_tables", "code_heavy", "js_spa", "longform_multilingual")


@dataclass(slots=True)
class FactCheck:
    id: str
    question: str
    accepted_patterns: tuple[str, ...]

    def __post_init__(self) -> None:
        self.accepted_patterns = tuple(self.accepted_patterns)


@dataclass(slots=True)
class DatasetItem:
    id: str
    url: str
    title: str
    category: str
    requires_js: bool
    expected_has_table: bool
    expected_has_code: bool
    expected_min_words: int
    expected_keywords: list[str]
    difficulty: str
    notes: str
    expected_facts: tuple[FactCheck, ...] = ()

    def __post_init__(self) -> None:
        self.expected_facts = tuple(
            fact if isinstance(fact, FactCheck) else FactCheck(**fact)
            for fact in self.expected_facts
        )


@dataclass(slots=True)
class FetchResult:
    provider: str
    url: str
    markdown: str = ""
    status_code: int = 0
    latency_ms: float = 0.0
    ok: bool = False
    error: str | None = None
    credits_used: float | None = None

    @property
    def word_count(self) -> int:
        return len(re.findall(
            r"[A-Za-z0-9]+(?:['’\-][A-Za-z0-9]+)*|[\u3400-\u9fff\uf900-\ufaff\u3040-\u30ff\uac00-\ud7af]",
            self.markdown,
        ))


@dataclass(slots=True)
class PageScore:
    item_id: str
    category: str
    status_code: int
    passed: bool
    failure_reason: str | None
    latency_ms: float
    word_count: int
    md_tokens: int
    raw_html_tokens: int | None
    token_savings_pct: float | None
    cleanliness_score: float
    structure_fidelity: float
    table_fidelity: float | None
    code_fidelity: float | None
    keyword_hit_ratio: float
    missing_keywords: list[str]
    credits_used: float | None
    fact_hit_ratio: float | None = None
    fact_passed: bool | None = None
    missing_facts: list[str] = field(default_factory=list)


@dataclass(slots=True)
class ProviderRunSummary:
    slug: str
    measurement_status: str
    pricing_benchmark: dict[str, Any]
    run_at: str | None = None
    pages_tested: int = 0
    requests_made: int = 0
    success_rate: float | None = None
    p50_ms: float | None = None
    p95_ms: float | None = None
    mean_ms: float | None = None
    avg_tokens: float | None = None
    median_tokens: float | None = None
    token_savings_pct: float | None = None
    cleanliness_score: float | None = None
    structure_fidelity: float | None = None
    table_fidelity: float | None = None
    code_fidelity: float | None = None
    category_success_rate: dict[str, float | None] | None = None
    fact_pass_rate: float | None = None
    page_results: list[PageScore] = field(default_factory=list)


@dataclass(slots=True)
class BenchmarkReport:
    schema_version: str
    generated_at: str | None
    dataset_items: int
    pricing_verified_at: str
    providers: list[dict[str, Any]]
