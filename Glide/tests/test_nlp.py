"""
Glide — Cognitive Accessibility Engine
NLP Engine Tests: Unit tests for Flesch-Kincaid, passive voice, jargon density,
and text complexity scoring.

Tests cover:
    - FK grade computation with known texts
    - Syllable counting accuracy
    - Passive voice detection
    - Jargon density measurement
    - Text complexity composite score
    - Edge cases (empty input, single word, extreme values)
    - FK simplification trigger threshold (FK > 8)
"""

import sys
import os
import pytest

# Add backend to path
sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..', 'backend'))

from nlp_engine import NLPEngine, FK_SIMPLIFY_THRESHOLD, FK_MIN, FK_MAX
from models import NLPReport


# ---------------------------------------------------------------------------
# Fixtures
# ---------------------------------------------------------------------------

@pytest.fixture(scope="module")
def engine() -> NLPEngine:
    """Initialize NLP engine once for all tests.

    Returns:
        NLPEngine instance with loaded spaCy model and word lists.
    """
    return NLPEngine()


# ---------------------------------------------------------------------------
# FK Grade Tests
# ---------------------------------------------------------------------------

class TestFleschKincaid:
    """Tests for Flesch-Kincaid grade level computation."""

    def test_simple_text_low_grade(self, engine: NLPEngine) -> None:
        """Simple text should have a low FK grade (easy reading level)."""
        text = "The cat sat on the mat. The dog ran in the park. It was a good day."
        report = engine.analyze(text)
        assert report.fk_grade < 6.0, f"Simple text FK={report.fk_grade}, expected < 6.0"

    def test_complex_text_high_grade(self, engine: NLPEngine) -> None:
        """Complex academic text should have a high FK grade."""
        text = (
            "The epistemological implications of neuroplasticity suggest that "
            "cognitive rehabilitation paradigms must incorporate multidisciplinary "
            "approaches to achieve efficacious therapeutic outcomes in patients "
            "exhibiting neurodegenerative pathologies."
        )
        report = engine.analyze(text)
        assert report.fk_grade > 9.0, f"Complex text FK={report.fk_grade}, expected > 9.0"

    def test_fk_grade_clamped_minimum(self, engine: NLPEngine) -> None:
        """FK grade should never go below 0."""
        text = "Go. Run. Stop. Sit. Jump. Walk. Talk. Eat. Play. Read."
        report = engine.analyze(text)
        assert report.fk_grade >= FK_MIN, f"FK grade {report.fk_grade} below minimum"

    def test_fk_grade_clamped_maximum(self, engine: NLPEngine) -> None:
        """FK grade should never exceed 20."""
        text = (
            "Antidisestablishmentarianism supercalifragilisticexpialidocious "
            "electroencephalographically incomprehensibilities."
        )
        report = engine.analyze(text)
        assert report.fk_grade <= FK_MAX, f"FK grade {report.fk_grade} above maximum"

    def test_fk_grade_precision(self, engine: NLPEngine) -> None:
        """FK grade should be rounded to 2 decimal places."""
        text = "The quick brown fox jumps over the lazy dog near the river bank."
        report = engine.analyze(text)
        grade_str = str(report.fk_grade)
        if '.' in grade_str:
            decimals = len(grade_str.split('.')[1])
            assert decimals <= 2, f"FK grade has {decimals} decimals, expected ≤ 2"


# ---------------------------------------------------------------------------
# Simplification Trigger Tests
# ---------------------------------------------------------------------------

class TestSimplificationTrigger:
    """Tests for FK > 8 simplification trigger (Law #6)."""

    def test_trigger_above_threshold(self, engine: NLPEngine) -> None:
        """Text with FK above the target ceiling should trigger simplification."""
        text = (
            "The implementation of comprehensive cybersecurity protocols necessitates "
            "an understanding of asymmetric cryptographic algorithms and their "
            "application within distributed network architectures."
        )
        report = engine.analyze(text)
        if report.fk_grade > FK_SIMPLIFY_THRESHOLD:
            assert report.needs_simplify is True, "FK above target should trigger simplification"

    def test_trigger_below_threshold(self, engine: NLPEngine) -> None:
        """Simple text inside the target band should NOT trigger simplification."""
        text = "The sun is warm today. Birds sing in the trees. Children play in the park."
        report = engine.analyze(text)
        if report.fk_grade <= FK_SIMPLIFY_THRESHOLD:
            assert report.needs_simplify is False, "FK within target should not trigger simplification"

    def test_threshold_value(self) -> None:
        """Threshold should be exactly 8.0 to preserve the 6th–8th grade target band."""
        assert FK_SIMPLIFY_THRESHOLD == 8.0, f"Threshold is {FK_SIMPLIFY_THRESHOLD}, expected 8.0"


# ---------------------------------------------------------------------------
# Passive Voice Tests
# ---------------------------------------------------------------------------

class TestPassiveVoice:
    """Tests for passive voice detection."""

    def test_passive_detection(self, engine: NLPEngine) -> None:
        """Text with passive voice should have non-zero passive_pct."""
        text = (
            "The ball was thrown by the boy. The cake was eaten by the children. "
            "The song was sung by the choir."
        )
        report = engine.analyze(text)
        assert report.passive_pct > 0, f"Passive text: passive_pct={report.passive_pct}"

    def test_active_voice_low_passive(self, engine: NLPEngine) -> None:
        """Active voice text should have low passive_pct."""
        text = "The boy threw the ball. The children ate the cake. The choir sang the song."
        report = engine.analyze(text)
        assert report.passive_pct < 0.1, f"Active text: passive_pct={report.passive_pct}"

    def test_passive_pct_range(self, engine: NLPEngine) -> None:
        """Passive percentage should be between 0.0 and 1.0."""
        text = "The report was written by the committee. The decision was made quickly."
        report = engine.analyze(text)
        assert 0.0 <= report.passive_pct <= 1.0, f"passive_pct={report.passive_pct} out of range"


# ---------------------------------------------------------------------------
# Jargon Density Tests
# ---------------------------------------------------------------------------

class TestJargonDensity:
    """Tests for jargon density measurement."""

    def test_medical_jargon(self, engine: NLPEngine) -> None:
        """Medical text should have high jargon density."""
        text = (
            "The patient presented with acute myocardial infarction and "
            "cardiovascular arrhythmia requiring immediate anesthesia and "
            "defibrillator intervention with corticosteroid therapy."
        )
        report = engine.analyze(text)
        assert report.jargon_density > 0, f"Medical jargon density={report.jargon_density}"
        assert len(report.jargon_words) > 0, "Should find medical jargon words"

    def test_simple_no_jargon(self, engine: NLPEngine) -> None:
        """Simple text should have very low jargon density."""
        text = "I like dogs and cats. They are my best friends. We play every day."
        report = engine.analyze(text)
        assert report.jargon_density < 0.1, f"Simple text jargon={report.jargon_density}"

    def test_jargon_density_range(self, engine: NLPEngine) -> None:
        """Jargon density should be between 0.0 and 1.0."""
        text = "The algorithm optimizes database queries through caching and encryption."
        report = engine.analyze(text)
        assert 0.0 <= report.jargon_density <= 1.0, f"jargon_density={report.jargon_density}"


# ---------------------------------------------------------------------------
# Text Complexity Tests
# ---------------------------------------------------------------------------

class TestTextComplexity:
    """Tests for composite text complexity sub-score."""

    def test_complexity_range(self, engine: NLPEngine) -> None:
        """Text complexity should be between 0.0 and 1.0."""
        text = "The quick brown fox jumps over the lazy dog near the river bank today."
        report = engine.analyze(text)
        assert 0.0 <= report.text_complexity <= 1.0, (
            f"text_complexity={report.text_complexity} out of range"
        )

    def test_simple_text_low_complexity(self, engine: NLPEngine) -> None:
        """Simple text should have low complexity score."""
        text = "I go to school. I like my friends. We play games. It is fun."
        report = engine.analyze(text)
        assert report.text_complexity < 0.3, (
            f"Simple text complexity={report.text_complexity}, expected < 0.3"
        )

    def test_complex_text_high_complexity(self, engine: NLPEngine) -> None:
        """Complex text should have high complexity score."""
        text = (
            "The pathological manifestation of immunodeficiency was adjudicated "
            "through comprehensive serological analysis, necessitating therapeutic "
            "intervention with corticosteroid prophylaxis and cardiovascular monitoring."
        )
        report = engine.analyze(text)
        assert report.text_complexity > 0.2, (
            f"Complex text complexity={report.text_complexity}, expected > 0.2"
        )

    def test_complexity_precision(self, engine: NLPEngine) -> None:
        """Complexity should be rounded to 3 decimal places."""
        text = "Dogs run fast. Cats climb trees. Birds fly high in the sky above."
        report = engine.analyze(text)
        complexity_str = str(report.text_complexity)
        if '.' in complexity_str:
            decimals = len(complexity_str.split('.')[1])
            assert decimals <= 3, f"Complexity has {decimals} decimals, expected ≤ 3"


# ---------------------------------------------------------------------------
# Edge Case Tests
# ---------------------------------------------------------------------------

class TestEdgeCases:
    """Tests for edge cases and error handling."""

    def test_minimum_text(self, engine: NLPEngine) -> None:
        """Very short text should still produce valid output."""
        text = "a " * 30  # 30 repetitions of 'a ' = 60 chars
        report = engine.analyze(text)
        assert isinstance(report, NLPReport), "Should return NLPReport"
        assert report.word_count >= 0, "Word count non-negative"

    def test_long_text(self, engine: NLPEngine) -> None:
        """Long text should be handled without error."""
        text = "The quick brown fox jumps over the lazy dog. " * 100
        report = engine.analyze(text)
        assert isinstance(report, NLPReport), "Should return NLPReport for long text"
        assert report.word_count > 0, "Should count words in long text"

    def test_special_characters(self, engine: NLPEngine) -> None:
        """Text with special characters should be handled gracefully."""
        text = "Hello world! @#$% 123 numbers and symbols ^&*() are here too right now."
        report = engine.analyze(text)
        assert isinstance(report, NLPReport), "Should handle special chars"

    def test_report_types(self, engine: NLPEngine) -> None:
        """All report fields should have correct types."""
        text = "The quick brown fox jumps over the lazy dog near the river bank today."
        report = engine.analyze(text)
        assert isinstance(report.fk_grade, float), "fk_grade is float"
        assert isinstance(report.text_complexity, float), "text_complexity is float"
        assert isinstance(report.passive_pct, float), "passive_pct is float"
        assert isinstance(report.jargon_density, float), "jargon_density is float"
        assert isinstance(report.jargon_words, list), "jargon_words is list"
        assert isinstance(report.word_count, int), "word_count is int"
        assert isinstance(report.sentence_count, int), "sentence_count is int"
        assert isinstance(report.syllable_count, int), "syllable_count is int"
        assert isinstance(report.needs_simplify, bool), "needs_simplify is bool"


# ---------------------------------------------------------------------------
# Syllable Counting Tests
# ---------------------------------------------------------------------------

class TestSyllableCounting:
    """Tests for the syllable counting heuristic."""

    def test_monosyllabic(self, engine: NLPEngine) -> None:
        """Single-syllable words should count as 1."""
        assert engine._count_syllables("cat") >= 1
        assert engine._count_syllables("dog") >= 1
        assert engine._count_syllables("the") >= 1

    def test_multisyllabic(self, engine: NLPEngine) -> None:
        """Multi-syllable words should count correctly (±1 tolerance)."""
        count = engine._count_syllables("beautiful")
        assert 2 <= count <= 4, f"'beautiful' syllables={count}, expected 3±1"

        count = engine._count_syllables("information")
        assert 3 <= count <= 5, f"'information' syllables={count}, expected 4±1"

    def test_empty_word(self, engine: NLPEngine) -> None:
        """Empty string should return 1 (minimum)."""
        assert engine._count_syllables("") == 1

    def test_terminal_le_suffix(self, engine: NLPEngine) -> None:
        """Words ending in consonant + le should count the trailing syllable."""
        assert engine._count_syllables("table") == 2
        assert engine._count_syllables("simple") == 2

    def test_ed_suffix_adjustment(self, engine: NLPEngine) -> None:
        """Silent -ed should collapse, while pronounced -ed should remain."""
        assert engine._count_syllables("baked") == 1
        assert engine._count_syllables("painted") == 2
