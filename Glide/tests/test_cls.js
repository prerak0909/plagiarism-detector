/**
 * Glide — Cognitive Accessibility Engine
 * CLS Calculator Tests: Unit tests for Cognitive Load Score formula.
 *
 * Tests cover:
 *   - Happy path with realistic DOM/NLP reports
 *   - Edge cases (zero values, null inputs, extreme values)
 *   - CLS weight verification
 *   - Gauge color thresholds
 *   - Improvement computation
 */

// ---------------------------------------------------------------------------
// Mock setup — simulate the CLS Calculator module
// ---------------------------------------------------------------------------

const CLS_WEIGHTS = Object.freeze({
  TEXT_COMPLEXITY:     0.30,
  VISUAL_ENTROPY:     0.25,
  WCAG_SCORE:         0.25,
  DISTRACTION_DENSITY: 0.20,
});

const CLS_THRESHOLDS = Object.freeze({
  GREEN_MAX: 0.30,
  AMBER_MAX: 0.60,
});

const CLS_COLORS = Object.freeze({
  GREEN: '#2ecc71',
  AMBER: '#f39c12',
  RED:   '#e74c3c',
});

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

function getScoreColor(score) {
  if (score <= CLS_THRESHOLDS.GREEN_MAX) return CLS_COLORS.GREEN;
  if (score <= CLS_THRESHOLDS.AMBER_MAX) return CLS_COLORS.AMBER;
  return CLS_COLORS.RED;
}

function getScoreLabel(score) {
  if (score <= CLS_THRESHOLDS.GREEN_MAX) return 'Good';
  if (score <= CLS_THRESHOLDS.AMBER_MAX) return 'Moderate';
  return 'Poor';
}

function computeCLS(domReport, nlpReport) {
  try {
    const textComplexity = nlpReport?.text_complexity ?? 0.5;
    const visualEntropy = domReport?.visualEntropy ?? 0.5;
    const wcagScore = domReport?.wcagScore ?? 0.5;
    const distractionDensity = domReport?.distractionDensity ?? 0.0;

    const clampedText = clamp(textComplexity, 0.0, 1.0);
    const clampedVisual = clamp(visualEntropy, 0.0, 1.0);
    const clampedWCAG = clamp(wcagScore, 0.0, 1.0);
    const clampedDistraction = clamp(distractionDensity, 0.0, 1.0);

    const score = Math.round((
      CLS_WEIGHTS.TEXT_COMPLEXITY * clampedText
      + CLS_WEIGHTS.VISUAL_ENTROPY * clampedVisual
      + CLS_WEIGHTS.WCAG_SCORE * clampedWCAG
      + CLS_WEIGHTS.DISTRACTION_DENSITY * clampedDistraction
    ) * 1000) / 1000;

    const clampedScore = clamp(score, 0.0, 1.0);

    return {
      score: clampedScore,
      subScores: {
        textComplexity: Math.round(clampedText * 1000) / 1000,
        visualEntropy: Math.round(clampedVisual * 1000) / 1000,
        wcagScore: Math.round(clampedWCAG * 1000) / 1000,
        distractionDensity: Math.round(clampedDistraction * 1000) / 1000,
      },
      color: getScoreColor(clampedScore),
      label: getScoreLabel(clampedScore),
    };
  } catch (error) {
    return { score: 0.5, subScores: {}, color: CLS_COLORS.AMBER, label: 'Moderate' };
  }
}

function computeImprovement(before, after) {
  if (before <= 0) return 0;
  return Math.round(((before - after) / before) * 1000) / 10;
}

// ---------------------------------------------------------------------------
// Test runner
// ---------------------------------------------------------------------------

let passed = 0;
let failed = 0;

function assert(condition, testName) {
  if (condition) {
    console.log(`  ✓ ${testName}`);
    passed++;
  } else {
    console.error(`  ✗ ${testName}`);
    failed++;
  }
}

function assertApprox(actual, expected, tolerance, testName) {
  const diff = Math.abs(actual - expected);
  if (diff <= tolerance) {
    console.log(`  ✓ ${testName} (${actual} ≈ ${expected})`);
    passed++;
  } else {
    console.error(`  ✗ ${testName} (${actual} ≠ ${expected}, diff=${diff})`);
    failed++;
  }
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

console.log('\n═══ Glide CLS Calculator Tests ═══\n');

// --- Test 1: Weight sum equals 1.0 ---
console.log('Test 1: CLS weights sum to 1.0');
const weightSum = CLS_WEIGHTS.TEXT_COMPLEXITY + CLS_WEIGHTS.VISUAL_ENTROPY
  + CLS_WEIGHTS.WCAG_SCORE + CLS_WEIGHTS.DISTRACTION_DENSITY;
assertApprox(weightSum, 1.0, 0.001, 'Weights sum = 1.0');

// --- Test 2: Perfect score (all zeros) ---
console.log('\nTest 2: Perfect accessibility (all zeros)');
const perfectDOM = { visualEntropy: 0, wcagScore: 0, distractionDensity: 0 };
const perfectNLP = { text_complexity: 0 };
const perfectResult = computeCLS(perfectDOM, perfectNLP);
assertApprox(perfectResult.score, 0.0, 0.001, 'Score = 0.0');
assert(perfectResult.color === CLS_COLORS.GREEN, 'Color = green');
assert(perfectResult.label === 'Good', 'Label = Good');

// --- Test 3: Worst score (all ones) ---
console.log('\nTest 3: Maximum inaccessibility (all ones)');
const worstDOM = { visualEntropy: 1.0, wcagScore: 1.0, distractionDensity: 1.0 };
const worstNLP = { text_complexity: 1.0 };
const worstResult = computeCLS(worstDOM, worstNLP);
assertApprox(worstResult.score, 1.0, 0.001, 'Score = 1.0');
assert(worstResult.color === CLS_COLORS.RED, 'Color = red');
assert(worstResult.label === 'Poor', 'Label = Poor');

// --- Test 4: Realistic Reddit-like page ---
console.log('\nTest 4: Realistic Reddit-like page');
const redditDOM = { visualEntropy: 0.72, wcagScore: 0.61, distractionDensity: 0.90 };
const redditNLP = { text_complexity: 0.68 };
const redditResult = computeCLS(redditDOM, redditNLP);
// CLS = 0.30*0.68 + 0.25*0.72 + 0.25*0.61 + 0.20*0.90
// CLS = 0.204 + 0.18 + 0.1525 + 0.18 = 0.7165 → 0.717
assertApprox(redditResult.score, 0.717, 0.01, 'Reddit CLS ≈ 0.717');
assert(redditResult.color === CLS_COLORS.RED, 'Reddit = red zone');

// --- Test 5: After transformation ---
console.log('\nTest 5: After Glide transformation');
const afterDOM = { visualEntropy: 0.25, wcagScore: 0.15, distractionDensity: 0.05 };
const afterNLP = { text_complexity: 0.30 };
const afterResult = computeCLS(afterDOM, afterNLP);
assert(afterResult.score < 0.3, 'After CLS < 0.3 (green zone)');
assert(afterResult.color === CLS_COLORS.GREEN, 'After = green');

// --- Test 6: Null NLP report (offline mode) ---
console.log('\nTest 6: Null NLP report (offline mode)');
const offlineResult = computeCLS(redditDOM, null);
assert(offlineResult.score > 0, 'Offline CLS > 0 (uses fallback)');
assert(offlineResult.subScores.textComplexity === 0.5, 'Default text_complexity = 0.5');

// --- Test 7: Null DOM report ---
console.log('\nTest 7: Null DOM report');
const nullDOMResult = computeCLS(null, redditNLP);
assert(nullDOMResult.score > 0, 'Null DOM CLS > 0');

// --- Test 8: Both null ---
console.log('\nTest 8: Both reports null');
const bothNullResult = computeCLS(null, null);
assertApprox(bothNullResult.score, 0.4, 0.01, 'Both null → 0.4 (midpoint fallback)');

// --- Test 9: Clamping out-of-range values ---
console.log('\nTest 9: Clamping out-of-range values');
const overflowDOM = { visualEntropy: 5.0, wcagScore: -1.0, distractionDensity: 2.0 };
const overflowNLP = { text_complexity: 999 };
const overflowResult = computeCLS(overflowDOM, overflowNLP);
assert(overflowResult.score >= 0.0, 'Clamped score ≥ 0.0');
assert(overflowResult.score <= 1.0, 'Clamped score ≤ 1.0');

// --- Test 10: Improvement computation ---
console.log('\nTest 10: Improvement computation');
assertApprox(computeImprovement(0.80, 0.40), 50.0, 0.1, '0.80 → 0.40 = 50% improvement');
assertApprox(computeImprovement(0.74, 0.37), 50.0, 0.1, '0.74 → 0.37 = 50% improvement');
assertApprox(computeImprovement(1.0, 0.0), 100.0, 0.1, '1.0 → 0.0 = 100% improvement');
assertApprox(computeImprovement(0.0, 0.5), 0, 0.1, '0.0 before = 0% (safe divide)');

// --- Test 11: Color thresholds ---
console.log('\nTest 11: Color thresholds');
assert(getScoreColor(0.0) === CLS_COLORS.GREEN, '0.0 = green');
assert(getScoreColor(0.29) === CLS_COLORS.GREEN, '0.29 = green');
assert(getScoreColor(0.30) === CLS_COLORS.GREEN, '0.30 = green (boundary)');
assert(getScoreColor(0.31) === CLS_COLORS.AMBER, '0.31 = amber');
assert(getScoreColor(0.59) === CLS_COLORS.AMBER, '0.59 = amber');
assert(getScoreColor(0.60) === CLS_COLORS.AMBER, '0.60 = amber (boundary)');
assert(getScoreColor(0.61) === CLS_COLORS.RED, '0.61 = red');
assert(getScoreColor(1.0) === CLS_COLORS.RED, '1.0 = red');

// --- Test 12: Sub-score precision ---
console.log('\nTest 12: Sub-score precision (3 decimal places)');
const precisionDOM = { visualEntropy: 0.333, wcagScore: 0.667, distractionDensity: 0.111 };
const precisionNLP = { text_complexity: 0.444 };
const precisionResult = computeCLS(precisionDOM, precisionNLP);
assert(String(precisionResult.subScores.textComplexity).split('.')[1]?.length <= 3, 'TC ≤ 3 decimals');
assert(String(precisionResult.subScores.visualEntropy).split('.')[1]?.length <= 3, 'VE ≤ 3 decimals');

// --- Summary ---
console.log(`\n═══ Results: ${passed} passed, ${failed} failed ═══\n`);
if (failed > 0) process.exit(1);
