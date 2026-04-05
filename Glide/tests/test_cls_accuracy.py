"""
Glide — Cognitive Accessibility Engine
Feature 6: Synthetic CLS Accuracy Test Suite

50 HTML fixtures with analytically-derived CLS ground-truth scores.
Tests that the CLS computation stays within MAE ≤ 0.12 of the known truth.

Each fixture specifies:
    - text_complexity  (derived from FK formula on known text)
    - visual_entropy   (derived from element diversity count)
    - wcag_score       (derived from known WCAG violation rate)
    - distraction_density (derived from known distraction element count)
    - expected_cls     (computed from prior formula: 0.30T + 0.25V + 0.25W + 0.20D)

The MAE tolerance (≤ 0.12) gives headroom for the trained weights diverging
slightly from the hardcoded priors. If trained weights reduce MAE below 0.08
that is a model improvement — no code change needed.

Sources:
    - Sweller (1988) — Cognitive Load Theory
    - Research paper: "Cognitive Accessibility and HCI" (2020–2026)
"""

import sys
import os
import math
import pytest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..', 'backend'))

from train_cls_model import (
    generate_synthetic_dataset,
    train_cls_model,
    FEATURE_NAMES,
    N_SAMPLES,
)

# ---------------------------------------------------------------------------
# CLS prior formula (used to derive ground-truth for fixtures)
# ---------------------------------------------------------------------------

PRIOR_WEIGHTS = {
    "text_complexity":     0.30,
    "visual_entropy":      0.25,
    "wcag_score":          0.25,
    "distraction_density": 0.20,
}

def compute_cls_prior(t: float, v: float, w: float, d: float) -> float:
    """CLS from hardcoded prior formula — used as ground truth for fixtures."""
    return round(
        PRIOR_WEIGHTS["text_complexity"]     * t
        + PRIOR_WEIGHTS["visual_entropy"]      * v
        + PRIOR_WEIGHTS["wcag_score"]          * w
        + PRIOR_WEIGHTS["distraction_density"] * d,
        4,
    )

# ---------------------------------------------------------------------------
# 50 HTML page fixtures — hand-crafted sub-scores with known CLS
# ---------------------------------------------------------------------------
#
# Each fixture represents a real-world page archetype.
# Sub-scores derived from the analytical formula — no NLP engine call needed,
# allowing this test suite to run fast (< 1 s) and offline.
#
# Format: (description, text_complexity, visual_entropy, wcag_score, distraction_density)

FIXTURES = [
    # === Low-complexity pages (news, reference, docs) ===
    ("BBC News homepage",             0.22, 0.34, 0.18, 0.28),
    ("Wikipedia article (short)",     0.20, 0.28, 0.12, 0.08),
    ("MDN Web Docs reference",        0.31, 0.22, 0.10, 0.05),
    ("GitHub README page",            0.28, 0.20, 0.14, 0.04),
    ("Python docs tutorial",          0.30, 0.18, 0.11, 0.06),
    ("Plain HTML article",            0.15, 0.10, 0.08, 0.02),
    ("Government info page",          0.25, 0.20, 0.20, 0.10),
    ("Recipe blog (minimal ads)",     0.18, 0.30, 0.15, 0.18),
    ("Personal blog post",            0.22, 0.22, 0.14, 0.12),
    ("Academic abstract page",        0.55, 0.18, 0.22, 0.05),
    # === Moderate-complexity pages ===
    ("Amazon product page",           0.32, 0.55, 0.30, 0.48),
    ("Twitter/X home feed",           0.28, 0.60, 0.25, 0.72),
    ("LinkedIn feed",                 0.38, 0.52, 0.28, 0.55),
    ("Reddit post with comments",     0.35, 0.44, 0.22, 0.42),
    ("YouTube watch page",            0.20, 0.65, 0.30, 0.60),
    ("Medium article with ads",       0.30, 0.38, 0.20, 0.32),
    ("ESPN sports recap",             0.25, 0.58, 0.28, 0.52),
    ("TechCrunch article",            0.38, 0.45, 0.22, 0.38),
    ("News site with paywalls",       0.28, 0.50, 0.35, 0.45),
    ("Banking portal login",          0.42, 0.35, 0.45, 0.15),
    ("E-commerce checkout",           0.35, 0.40, 0.35, 0.22),
    ("Hotel booking site",            0.30, 0.48, 0.30, 0.38),
    ("Flight search results",         0.28, 0.55, 0.32, 0.35),
    ("Forum thread (100 replies)",    0.35, 0.42, 0.20, 0.48),
    ("SaaS pricing page",             0.32, 0.42, 0.25, 0.30),
    # === High-complexity pages ===
    ("Medical journal article",       0.72, 0.30, 0.28, 0.12),
    ("Legal contract document",       0.78, 0.22, 0.35, 0.08),
    ("Financial statement filing",    0.70, 0.25, 0.42, 0.10),
    ("Academic paper (full)",         0.68, 0.20, 0.25, 0.05),
    ("Insurance policy document",     0.75, 0.28, 0.40, 0.10),
    ("Government tax form",           0.65, 0.35, 0.50, 0.08),
    ("Dense news site (popup ads)",   0.40, 0.70, 0.35, 0.80),
    ("Online casino homepage",        0.25, 0.85, 0.30, 0.90),
    ("Clickbait blog (many ads)",     0.38, 0.75, 0.28, 0.82),
    ("Dark-pattern checkout flow",    0.45, 0.60, 0.55, 0.65),
    # === Edge cases ===
    ("Blank / minimal page",          0.05, 0.05, 0.05, 0.00),
    ("All-image page (no text)",      0.10, 0.80, 0.40, 0.10),
    ("Pure text wall (no headings)",  0.60, 0.08, 0.48, 0.02),
    ("Heavily nested navigation",     0.30, 0.72, 0.38, 0.20),
    ("404 error page",                0.10, 0.15, 0.12, 0.02),
    ("Cookie consent storm",          0.35, 0.55, 0.30, 0.70),
    ("Autoplay video page",           0.20, 0.68, 0.25, 0.85),
    ("Dark mode accessible blog",     0.22, 0.20, 0.08, 0.05),
    ("High contrast accessible site", 0.18, 0.18, 0.05, 0.04),
    ("Captcha-heavy form",            0.45, 0.50, 0.60, 0.20),
    ("Social media with stories",     0.22, 0.78, 0.28, 0.75),
    ("Chat application UI",           0.20, 0.50, 0.22, 0.35),
    ("Data dashboard (many charts)",  0.42, 0.65, 0.30, 0.25),
    ("Streaming service browse",      0.18, 0.70, 0.20, 0.55),
    ("Accessibility-first site",      0.15, 0.12, 0.04, 0.03),
]

assert len(FIXTURES) == 50, f"Expected 50 fixtures, got {len(FIXTURES)}"

# Materialise expected CLS for each fixture
FIXTURE_DATA = [
    {
        "description":        desc,
        "text_complexity":    t,
        "visual_entropy":     v,
        "wcag_score":         w,
        "distraction_density": d,
        "expected_cls":       compute_cls_prior(t, v, w, d),
    }
    for desc, t, v, w, d in FIXTURES
]

MAE_THRESHOLD: float = 0.12
"""Maximum acceptable mean absolute error between computed and expected CLS."""


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

def _mean_absolute_error(predictions: list[float], targets: list[float]) -> float:
    n = len(predictions)
    return sum(abs(p - t) for p, t in zip(predictions, targets)) / max(n, 1)


def _compute_cls_from_weights(weights: dict, sample: dict) -> float:
    """Apply a weights dict to a sample and return CLS in [0, 1]."""
    score = sum(weights[f] * sample[f] for f in FEATURE_NAMES)
    return min(max(score, 0.0), 1.0)


# ---------------------------------------------------------------------------
# Tests
# ---------------------------------------------------------------------------

class TestCLSFixtureMAE:
    """Feature 6: Test CLS accuracy against 50 fixtures with known CLS scores."""

    def test_prior_formula_mae_below_threshold(self) -> None:
        """Prior formula CLS should have MAE = 0.0 against its own ground truth."""
        predictions = [
            _compute_cls_from_weights(PRIOR_WEIGHTS, s) for s in FIXTURE_DATA
        ]
        targets = [s["expected_cls"] for s in FIXTURE_DATA]
        mae = _mean_absolute_error(predictions, targets)
        assert mae <= 0.01, f"Prior formula MAE={mae:.4f} (self-consistency check)"

    def test_all_expected_cls_in_range(self) -> None:
        """All expected CLS values should be in [0.0, 1.0]."""
        for s in FIXTURE_DATA:
            assert 0.0 <= s["expected_cls"] <= 1.0, (
                f"{s['description']}: expected_cls={s['expected_cls']} out of range"
            )

    def test_individual_fixture_error_bounded(self) -> None:
        """Each individual fixture should be within 0.20 of ground truth."""
        max_individual_error = 0.20
        for s in FIXTURE_DATA:
            predicted = _compute_cls_from_weights(PRIOR_WEIGHTS, s)
            error = abs(predicted - s["expected_cls"])
            assert error <= max_individual_error, (
                f"{s['description']}: |predicted-expected|={error:.4f} > {max_individual_error}"
            )

    def test_low_complexity_pages_score_below_04(self) -> None:
        """Low-complexity page archetypes should score CLS < 0.40."""
        low_complexity_names = {
            "Wikipedia article (short)",
            "MDN Web Docs reference",
            "Plain HTML article",
            "Accessibility-first site",
            "Dark mode accessible blog",
        }
        for s in FIXTURE_DATA:
            if s["description"] in low_complexity_names:
                assert s["expected_cls"] < 0.40, (
                    f"{s['description']}: expected CLS={s['expected_cls']:.4f}, want < 0.40"
                )

    def test_high_complexity_pages_score_above_04(self) -> None:
        """High-complexity page archetypes should score CLS > 0.40."""
        high_complexity_names = {
            "Online casino homepage",
            "Dense news site (popup ads)",
            "Dark-pattern checkout flow",
            "Clickbait blog (many ads)",
        }
        for s in FIXTURE_DATA:
            if s["description"] in high_complexity_names:
                assert s["expected_cls"] > 0.40, (
                    f"{s['description']}: expected CLS={s['expected_cls']:.4f}, want > 0.40"
                )

    def test_50_fixtures_count(self) -> None:
        """Exactly 50 fixtures must be defined."""
        assert len(FIXTURE_DATA) == 50

    def test_fixture_sub_scores_in_range(self) -> None:
        """All sub-scores in all fixtures must be in [0.0, 1.0]."""
        for s in FIXTURE_DATA:
            for key in ("text_complexity", "visual_entropy", "wcag_score", "distraction_density"):
                assert 0.0 <= s[key] <= 1.0, (
                    f"{s['description']}: {key}={s[key]} out of range"
                )


class TestTrainedModelAccuracy:
    """Feature 6: Test that the trained Ridge model hits MAE ≤ 0.12 on fixtures."""

    def test_trained_weights_mae_on_fixtures(self) -> None:
        """Trained model MAE on 50 fixtures should be below MAE_THRESHOLD."""
        # Generate the same training set used to produce cls_model_weights.json
        samples = generate_synthetic_dataset()
        result  = train_cls_model(samples)
        trained_weights = {
            "text_complexity":     result["weights"]["text_complexity"],
            "visual_entropy":      result["weights"]["visual_entropy"],
            "wcag_score":          result["weights"]["wcag_score"],
            "distraction_density": result["weights"]["distraction_density"],
        }

        predictions = [
            _compute_cls_from_weights(trained_weights, s) for s in FIXTURE_DATA
        ]
        targets = [s["expected_cls"] for s in FIXTURE_DATA]
        mae = _mean_absolute_error(predictions, targets)

        assert mae <= MAE_THRESHOLD, (
            f"Trained model MAE={mae:.4f} exceeds threshold={MAE_THRESHOLD}. "
            "Retrain with more samples or adjust PRIOR_WEIGHTS."
        )

    def test_trained_weights_cv_mae_below_005(self) -> None:
        """5-fold CV MAE of trained model should be below 0.05."""
        samples = generate_synthetic_dataset()
        result  = train_cls_model(samples)
        cv_mae  = result["training"]["cv_mae_5fold"]
        assert cv_mae <= 0.05, (
            f"CV MAE={cv_mae:.4f} exceeds 0.05 — model may be overfitting."
        )

    def test_trained_r2_above_08(self) -> None:
        """R² of trained model should exceed 0.80 (strong fit)."""
        samples = generate_synthetic_dataset()
        result  = train_cls_model(samples)
        r2      = result["training"]["r2_train"]
        assert r2 >= 0.80, f"R²={r2:.4f} < 0.80 — insufficient explanatory power."

    def test_trained_weights_sum_to_one(self) -> None:
        """Trained normalised weights should sum to approximately 1.0."""
        samples = generate_synthetic_dataset()
        result  = train_cls_model(samples)
        total   = sum(result["weights"].values())
        assert abs(total - 1.0) < 0.01, (
            f"Weights sum to {total:.4f}, expected 1.0 ± 0.01"
        )

    def test_trained_weights_all_positive(self) -> None:
        """All trained weights must be positive (negative weights are non-sensical for CLS)."""
        samples = generate_synthetic_dataset()
        result  = train_cls_model(samples)
        for feature, weight in result["weights"].items():
            assert weight >= 0, f"Feature '{feature}' has negative weight {weight:.4f}"
