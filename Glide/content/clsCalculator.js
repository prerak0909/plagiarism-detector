'use strict';

/**
 * Glide — Cognitive Accessibility Engine
 * CLS Calculator: Cognitive Load Score formula implementation.
 *
 * CLS = w_T×T + w_V×V + w_W×W + w_D×D
 * Range: 0.0 (perfectly accessible) to 1.0 (maximally inaccessible)
 *
 * Feature 1: Weights are dynamically fetched from /weights (Ridge regression,
 *            N=200, MAE=0.035, R²=0.854), falling back to theory-grounded priors.
 * Feature 5: Per-profile adaptive distraction threshold — ADHD and autism
 *            profiles assign higher weight to distraction_density (evidence from
 *            Sweller 1988; Baddeley 2000 working memory model).
 *
 * Sources:
 *   - Sweller (1988) — Cognitive Load Theory
 *   - Baddeley (2000) — Working memory and executive function
 *   - Research paper: "Cognitive Accessibility and HCI" (2020–2026)
 */

// ---------------------------------------------------------------------------
// Named constants — Law #4: zero magic numbers
// ---------------------------------------------------------------------------

/**
 * Theory-grounded prior weights (used offline / before /weights responds).
 * @type {Readonly<{TEXT_COMPLEXITY: number, VISUAL_ENTROPY: number, WCAG_SCORE: number, DISTRACTION_DENSITY: number}>}
 */
const CLS_PRIOR_WEIGHTS = Object.freeze({
  TEXT_COMPLEXITY:     0.30,  // Intrinsic load — Sweller CLT (1988)
  VISUAL_ENTROPY:     0.25,  // Extraneous load: visual noise
  WCAG_SCORE:         0.25,  // Extraneous load: accessibility barriers
  DISTRACTION_DENSITY: 0.20, // Extraneous load: attention hijacks
});

/**
 * Feature 5: Per-profile weight multiplier matrices.
 *
 * Evidence basis:
 *   ADHD    — Executive function deficit → distractions are +60% more costly
 *             (Baddeley 2000; Castellanos & Tannock 2002)
 *   Dyslexia — Text complexity is the dominant load factor (+30%)
 *             (Snowling 2000 phonological decoding)
 *   Autism   — Sensory overload from visual entropy (+40%) and distractions (+40%)
 *             (Grandin 2006; Marco et al. 2011)
 *
 * Multipliers are applied to the base (trained or prior) weights, then
 * re-normalised to sum to 1.0 so the CLS remains on the [0,1] scale.
 *
 * @type {Readonly<Object>}
 */
const PROFILE_WEIGHT_MULTIPLIERS = Object.freeze({
  adhd: Object.freeze({
    TEXT_COMPLEXITY:     1.0,
    VISUAL_ENTROPY:     0.9,
    WCAG_SCORE:         0.8,
    DISTRACTION_DENSITY: 1.6,  // ADHD — distractions hit hardest
  }),
  dyslexia: Object.freeze({
    TEXT_COMPLEXITY:     1.3,  // Dyslexia — text complexity is the bottleneck
    VISUAL_ENTROPY:     1.0,
    WCAG_SCORE:         1.1,
    DISTRACTION_DENSITY: 0.9,
  }),
  autism: Object.freeze({
    TEXT_COMPLEXITY:     1.0,
    VISUAL_ENTROPY:     1.4,  // Autism — visual noise causes sensory overload
    WCAG_SCORE:         1.1,
    DISTRACTION_DENSITY: 1.4,  // Autism — unpredictable stimuli are highly aversive
  }),
  general: Object.freeze({
    TEXT_COMPLEXITY:     1.0,
    VISUAL_ENTROPY:     1.0,
    WCAG_SCORE:         1.0,
    DISTRACTION_DENSITY: 1.0,
  }),
});

/**
 * CLS gauge color thresholds.
 * @type {Readonly<{GREEN_MAX: number, AMBER_MAX: number}>}
 */
const CLS_THRESHOLDS = Object.freeze({
  GREEN_MAX: 0.30,
  AMBER_MAX: 0.60,
});

/**
 * CLS gauge colors.
 * @type {Readonly<{GREEN: string, AMBER: string, RED: string}>}
 */
const CLS_COLORS = Object.freeze({
  GREEN: '#2ecc71',
  AMBER: '#f39c12',
  RED:   '#e74c3c',
});

// ---------------------------------------------------------------------------
// Trained weights cache — populated by fetchTrainedWeights()
// ---------------------------------------------------------------------------

/**
 * Trained CLS weights fetched from /weights endpoint.
 * Keys match CLS_PRIOR_WEIGHTS (SCREAMING_SNAKE_CASE).
 * @type {Object|null}
 */
let _trainedWeights = null;

/**
 * Normalize backend weight payloads into Glide's internal key format and cache.
 *
 * @param {Object|null|undefined} weights - Backend weight payload.
 * @returns {boolean} True when a usable weight set was cached.
 */
function hydrateTrainedWeights(weights) {
  if (!weights || typeof weights !== 'object') return false;

  _trainedWeights = Object.freeze({
    TEXT_COMPLEXITY:     weights.text_complexity     ?? CLS_PRIOR_WEIGHTS.TEXT_COMPLEXITY,
    VISUAL_ENTROPY:      weights.visual_entropy      ?? CLS_PRIOR_WEIGHTS.VISUAL_ENTROPY,
    WCAG_SCORE:          weights.wcag_score          ?? CLS_PRIOR_WEIGHTS.WCAG_SCORE,
    DISTRACTION_DENSITY: weights.distraction_density ?? CLS_PRIOR_WEIGHTS.DISTRACTION_DENSITY,
  });
  console.log('[Glide CLS] Loaded trained weights:', _trainedWeights);
  return true;
}

/**
 * Fetch trained CLS weights from backend and cache them.
 * Called once on extension load; resolves immediately on subsequent calls.
 *
 * @param {string} [backendUrl='http://localhost:8000'] Backend base URL.
 * @returns {Promise<void>}
 */
async function fetchTrainedWeights(backendUrl = 'http://localhost:8000') {
  try {
    const resp = await fetch(`${backendUrl}/weights`, {
      method: 'GET',
      signal: AbortSignal.timeout(5000),
    });
    if (!resp.ok) return;
    const data = await resp.json();
    if (data.weights) {
      hydrateTrainedWeights(data.weights);
    }
  } catch (_) {
    // Offline — stay on priors; no warning needed
  }
}

// ---------------------------------------------------------------------------
// Profile-adaptive weight computation — Feature 5
// ---------------------------------------------------------------------------

/**
 * Compute effective CLS weights for a given profile.
 *
 * Applies per-profile multipliers to the trained (or prior) base weights,
 * then renormalises so the four weights sum to 1.0.
 *
 * @param {string} [profile='general'] Active cognitive profile.
 * @returns {Object} Effective weights object with the four weight keys.
 */
function getProfileWeights(profile = 'general') {
  const base = _trainedWeights ?? CLS_PRIOR_WEIGHTS;
  const multipliers = PROFILE_WEIGHT_MULTIPLIERS[profile] ?? PROFILE_WEIGHT_MULTIPLIERS.general;

  const raw = {
    TEXT_COMPLEXITY:     base.TEXT_COMPLEXITY     * multipliers.TEXT_COMPLEXITY,
    VISUAL_ENTROPY:     base.VISUAL_ENTROPY      * multipliers.VISUAL_ENTROPY,
    WCAG_SCORE:         base.WCAG_SCORE          * multipliers.WCAG_SCORE,
    DISTRACTION_DENSITY: base.DISTRACTION_DENSITY * multipliers.DISTRACTION_DENSITY,
  };

  // Renormalise so weights sum to 1.0
  const total = raw.TEXT_COMPLEXITY + raw.VISUAL_ENTROPY + raw.WCAG_SCORE + raw.DISTRACTION_DENSITY;
  if (total <= 0) return CLS_PRIOR_WEIGHTS;

  return Object.freeze({
    TEXT_COMPLEXITY:     raw.TEXT_COMPLEXITY     / total,
    VISUAL_ENTROPY:     raw.VISUAL_ENTROPY      / total,
    WCAG_SCORE:         raw.WCAG_SCORE          / total,
    DISTRACTION_DENSITY: raw.DISTRACTION_DENSITY / total,
  });
}

// ---------------------------------------------------------------------------
// CLS Result structure
// ---------------------------------------------------------------------------

/**
 * @typedef {Object} CLSResult
 * @property {number} score - Composite CLS score (0.0–1.0).
 * @property {Object} subScores - Individual sub-scores.
 * @property {number} subScores.textComplexity - Text complexity sub-score (0.0–1.0).
 * @property {number} subScores.visualEntropy - Visual entropy sub-score (0.0–1.0).
 * @property {number} subScores.wcagScore - WCAG compliance sub-score (0.0–1.0).
 * @property {number} subScores.distractionDensity - Distraction density sub-score (0.0–1.0).
 * @property {string} color - Hex color for gauge display.
 * @property {string} label - Human-readable label (Good/Moderate/Poor).
 * @property {Object} weights - Effective weights used for this computation.
 * @property {string} profile - Profile used for weight calibration.
 */


// ---------------------------------------------------------------------------
// Core CLS computation
// ---------------------------------------------------------------------------

/**
 * Compute the Cognitive Load Score from DOM and NLP reports.
 *
 * CLS = w_T×T + w_V×V + w_W×W + w_D×D
 *
 * Weights are profile-adaptive (Feature 5) and data-driven (Feature 1).
 *
 * Sub-score derivation:
 *   - textComplexity:     from backend nlpReport.text_complexity
 *   - visualEntropy:      0.50 × colorEntropy + 0.30 × fontEntropy + 0.20 × branchFactor
 *   - wcagScore:          0.60 × wcagViolationRate + 0.40 × depth
 *   - distractionDensity: domReport.distractionDensity
 *
 * @param {Object} domReport - DOM analysis report from domAnalyzer.js.
 * @param {Object|null} nlpReport - NLP analysis report from backend, or null.
 * @param {string} [profile='general'] - Active cognitive profile.
 * @returns {CLSResult} Complete CLS result with score, sub-scores, color, label, and weights.
 */
function computeCLS(domReport, nlpReport, profile = 'general') {
  try {
    const weights = getProfileWeights(profile);

    // --- Extract sub-scores ---
    const textComplexity     = nlpReport?.text_complexity     ?? 0.5;
    const visualEntropy      = domReport?.visualEntropy       ?? 0.5;
    const wcagScore          = domReport?.wcagScore           ?? 0.5;
    const distractionDensity = domReport?.distractionDensity  ?? 0.0;

    // --- Clamp all sub-scores to [0.0, 1.0] ---
    const clampedText        = clamp(textComplexity, 0.0, 1.0);
    const clampedVisual      = clamp(visualEntropy, 0.0, 1.0);
    const clampedWCAG        = clamp(wcagScore, 0.0, 1.0);
    const clampedDistraction = clamp(distractionDensity, 0.0, 1.0);

    // --- Profile-adaptive CLS Formula ---
    const score = Math.round((
      weights.TEXT_COMPLEXITY     * clampedText
      + weights.VISUAL_ENTROPY      * clampedVisual
      + weights.WCAG_SCORE          * clampedWCAG
      + weights.DISTRACTION_DENSITY * clampedDistraction
    ) * 1000) / 1000;

    const clampedScore = clamp(score, 0.0, 1.0);

    return {
      score: clampedScore,
      subScores: {
        textComplexity:    Math.round(clampedText        * 1000) / 1000,
        visualEntropy:     Math.round(clampedVisual      * 1000) / 1000,
        wcagScore:         Math.round(clampedWCAG        * 1000) / 1000,
        distractionDensity: Math.round(clampedDistraction * 1000) / 1000,
      },
      color:   getScoreColor(clampedScore),
      label:   getScoreLabel(clampedScore),
      weights: {
        textComplexity:    Math.round(weights.TEXT_COMPLEXITY     * 1000) / 1000,
        visualEntropy:     Math.round(weights.VISUAL_ENTROPY      * 1000) / 1000,
        wcagScore:         Math.round(weights.WCAG_SCORE          * 1000) / 1000,
        distractionDensity: Math.round(weights.DISTRACTION_DENSITY * 1000) / 1000,
      },
      profile,
    };

  } catch (error) {
    console.error('[Glide] CLS computation failed:', error);
    return {
      score: 0.5,
      subScores: {
        textComplexity: 0.5,
        visualEntropy:  0.5,
        wcagScore:      0.5,
        distractionDensity: 0.0,
      },
      color:   CLS_COLORS.AMBER,
      label:   'Moderate',
      weights: CLS_PRIOR_WEIGHTS,
      profile,
    };
  }
}


/**
 * Get the gauge color for a CLS score.
 *
 * @param {number} score - CLS score (0.0–1.0).
 * @returns {string} Hex color string.
 */
function getScoreColor(score) {
  if (score <= CLS_THRESHOLDS.GREEN_MAX) return CLS_COLORS.GREEN;
  if (score <= CLS_THRESHOLDS.AMBER_MAX) return CLS_COLORS.AMBER;
  return CLS_COLORS.RED;
}


/**
 * Get the human-readable label for a CLS score.
 *
 * @param {number} score - CLS score (0.0–1.0).
 * @returns {string} Label: 'Good', 'Moderate', or 'Poor'.
 */
function getScoreLabel(score) {
  if (score <= CLS_THRESHOLDS.GREEN_MAX) return 'Good';
  if (score <= CLS_THRESHOLDS.AMBER_MAX) return 'Moderate';
  return 'Poor';
}


/**
 * Compute the percentage improvement between two CLS scores.
 *
 * @param {number} before - CLS score before transformation.
 * @param {number} after - CLS score after transformation.
 * @returns {number} Percentage improvement (positive = better), rounded to 1 decimal.
 */
function computeImprovement(before, after) {
  if (before <= 0) return 0;
  return Math.round(((before - after) / before) * 1000) / 10;
}


/**
 * Clamp a value to a specified range.
 *
 * @param {number} value - The value to clamp.
 * @param {number} min - Minimum bound.
 * @param {number} max - Maximum bound.
 * @returns {number} Clamped value.
 */
function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}


// Export for use by other content scripts
window.GlideCLSCalculator = {
  computeCLS,
  computeImprovement,
  getScoreColor,
  getScoreLabel,
  getProfileWeights,
  fetchTrainedWeights,
  hydrateTrainedWeights,
  CLS_PRIOR_WEIGHTS,
  CLS_THRESHOLDS,
  CLS_COLORS,
  PROFILE_WEIGHT_MULTIPLIERS,
  // Legacy alias so callers that read CLS_WEIGHTS still work
  get CLS_WEIGHTS() { return _trainedWeights ?? CLS_PRIOR_WEIGHTS; },
};
