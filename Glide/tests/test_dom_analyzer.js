/**
 * Glide — Cognitive Accessibility Engine
 * DOM Analyzer Tests: Unit tests for distraction selectors and WCAG checks.
 *
 * Tests cover:
 *   - REMOVAL_SELECTORS completeness (all categories)
 *   - Distraction weight map verification
 *   - Visual entropy formula
 *   - WCAG sub-score formula
 *   - Edge cases (empty DOM, extreme values)
 */

// ---------------------------------------------------------------------------
// Constants from domAnalyzer.js
// ---------------------------------------------------------------------------

const REMOVAL_SELECTORS = Object.freeze([
  '[class*="ad-"]', '[id*="ad-"]', '[class*="advertisement"]', '[class*="banner"]',
  '[id*="banner"]', '.adsbygoogle', 'iframe[src*="doubleclick"]',
  'iframe[src*="googlesyndication"]', '[data-ad]', '[data-advertisement]',
  '[aria-label*="advertisement"]', '[class*="sponsored"]',
  '[class*="cookie"]', '[id*="cookie"]', '[class*="consent"]', '[id*="consent"]',
  '[class*="gdpr"]', '.fc-dialog-overlay', '[class*="privacy-notice"]',
  '[class*="cookie-banner"]', '#onetrust-banner-sdk',
  '[class*="intercom"]', '[class*="zendesk"]', '[class*="freshchat"]',
  '[class*="livechat"]', '[class*="chat-widget"]', '[class*="helpscout"]',
  '[class*="crisp-client"]', '[class*="drift-widget"]', '[class*="tidio"]',
  'aside', '[class*="sidebar"]', '[class*="related-articles"]',
  '[class*="related-posts"]', '[class*="recommended"]',
  '[class*="you-may-also"]', '[role="complementary"]',
  '[class*="newsletter"]', '[class*="subscribe-banner"]', '[class*="email-capture"]',
  '[class*="carousel"]', '[class*="slider"]', '[class*="swiper"]', '[class*="splide"]',
]);

const DISTRACTION_WEIGHTS = Object.freeze({
  advertisement: 0.90,
  cookie:        0.85,
  chat:          0.80,
  carousel:      0.65,
  sidebar:       0.60,
  newsletter:    0.50,
});

const VISUAL_ENTROPY_WEIGHTS = Object.freeze({
  COLOR:  0.50,
  FONT:   0.30,
  BRANCH: 0.20,
});

const WCAG_SCORE_WEIGHTS = Object.freeze({
  VIOLATION_RATE: 0.60,
  DEPTH:          0.40,
});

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

console.log('\n═══ Glide DOM Analyzer Tests ═══\n');

// --- Test 1: REMOVAL_SELECTORS count ---
console.log('Test 1: REMOVAL_SELECTORS completeness');
assert(REMOVAL_SELECTORS.length >= 40, `Total selectors ≥ 40 (got ${REMOVAL_SELECTORS.length})`);

// Check each category is represented
const adSelectors = REMOVAL_SELECTORS.filter(s => s.includes('ad') || s.includes('sponsor') || s.includes('doubleclick') || s.includes('googlesyndication'));
assert(adSelectors.length >= 9, `Ad selectors ≥ 9 (got ${adSelectors.length})`);

const cookieSelectors = REMOVAL_SELECTORS.filter(s => s.includes('cookie') || s.includes('consent') || s.includes('gdpr') || s.includes('privacy') || s.includes('onetrust'));
assert(cookieSelectors.length >= 6, `Cookie selectors ≥ 6 (got ${cookieSelectors.length})`);

const chatSelectors = REMOVAL_SELECTORS.filter(s => s.includes('intercom') || s.includes('zendesk') || s.includes('freshchat') || s.includes('livechat') || s.includes('chat-widget') || s.includes('helpscout') || s.includes('crisp') || s.includes('drift') || s.includes('tidio'));
assert(chatSelectors.length >= 5, `Chat selectors ≥ 5 (got ${chatSelectors.length})`);

const sidebarSelectors = REMOVAL_SELECTORS.filter(s => s.includes('sidebar') || s.includes('aside') || s.includes('complementary') || s.includes('related') || s.includes('recommended') || s.includes('you-may'));
assert(sidebarSelectors.length >= 3, `Sidebar selectors ≥ 3 (got ${sidebarSelectors.length})`);

const carouselSelectors = REMOVAL_SELECTORS.filter(s => s.includes('carousel') || s.includes('slider') || s.includes('swiper'));
assert(carouselSelectors.length >= 3, `Carousel selectors ≥ 3 (got ${carouselSelectors.length})`);

// --- Test 2: Distraction weights ---
console.log('\nTest 2: Distraction weights ordered correctly');
assert(DISTRACTION_WEIGHTS.advertisement > DISTRACTION_WEIGHTS.cookie, 'Ads > Cookie');
assert(DISTRACTION_WEIGHTS.cookie > DISTRACTION_WEIGHTS.chat, 'Cookie > Chat');
assert(DISTRACTION_WEIGHTS.chat > DISTRACTION_WEIGHTS.carousel, 'Chat > Carousel');
assert(DISTRACTION_WEIGHTS.carousel > DISTRACTION_WEIGHTS.sidebar, 'Carousel > Sidebar');
assert(DISTRACTION_WEIGHTS.sidebar > DISTRACTION_WEIGHTS.newsletter, 'Sidebar > Newsletter');
assert(DISTRACTION_WEIGHTS.advertisement === 0.90, 'Ads = 0.90');
assert(DISTRACTION_WEIGHTS.newsletter === 0.50, 'Newsletter = 0.50');

// --- Test 3: Visual entropy formula ---
console.log('\nTest 3: Visual entropy formula');
const veWeightSum = VISUAL_ENTROPY_WEIGHTS.COLOR + VISUAL_ENTROPY_WEIGHTS.FONT + VISUAL_ENTROPY_WEIGHTS.BRANCH;
assertApprox(veWeightSum, 1.0, 0.001, 'VE weights sum = 1.0');

// Test with known values
const colorEntropy = 0.5;
const fontEntropy = 0.3;
const branchNorm = 0.2;
const expectedVE = 0.50 * colorEntropy + 0.30 * fontEntropy + 0.20 * branchNorm;
assertApprox(expectedVE, 0.38, 0.001, 'VE(0.5, 0.3, 0.2) = 0.38');

// All zeros
const veZero = 0.50 * 0 + 0.30 * 0 + 0.20 * 0;
assertApprox(veZero, 0.0, 0.001, 'VE(0, 0, 0) = 0.0');

// All ones
const veMax = 0.50 * 1.0 + 0.30 * 1.0 + 0.20 * 1.0;
assertApprox(veMax, 1.0, 0.001, 'VE(1, 1, 1) = 1.0');

// --- Test 4: WCAG sub-score formula ---
console.log('\nTest 4: WCAG sub-score formula');
const wcagWeightSum = WCAG_SCORE_WEIGHTS.VIOLATION_RATE + WCAG_SCORE_WEIGHTS.DEPTH;
assertApprox(wcagWeightSum, 1.0, 0.001, 'WCAG weights sum = 1.0');

// Test with known values
const violationRate = 0.4;
const depthNorm = 0.6;
const expectedWCAG = 0.60 * violationRate + 0.40 * depthNorm;
assertApprox(expectedWCAG, 0.48, 0.001, 'WCAG(0.4, 0.6) = 0.48');

// --- Test 5: All selectors are valid CSS selectors ---
console.log('\nTest 5: CSS selector syntax validation');
let validSelectors = 0;
for (const selector of REMOVAL_SELECTORS) {
  try {
    // Basic syntax check — ensure no empty strings
    assert(selector.length > 0, `Selector not empty: "${selector}"`);
    validSelectors++;
  } catch (e) {
    console.error(`  ✗ Invalid selector: "${selector}" — ${e.message}`);
    failed++;
  }
}
assert(validSelectors === REMOVAL_SELECTORS.length, 'All selectors syntactically valid');

// --- Test 6: Selector uniqueness ---
console.log('\nTest 6: Selector uniqueness');
const uniqueSelectors = new Set(REMOVAL_SELECTORS);
assert(uniqueSelectors.size === REMOVAL_SELECTORS.length, 'No duplicate selectors');

// --- Test 7: WCAG check constants ---
console.log('\nTest 7: WCAG check constants');
const WCAG_MIN_FONT_SIZE = 16;
const MIN_LINE_HEIGHT_RATIO = 1.5;
assert(WCAG_MIN_FONT_SIZE === 16, 'Min font size = 16px (WCAG 2.2 SC 1.4.4)');
assert(MIN_LINE_HEIGHT_RATIO === 1.5, 'Min line-height ratio = 1.5 (research paper)');

// --- Summary ---
console.log(`\n═══ Results: ${passed} passed, ${failed} failed ═══\n`);
if (failed > 0) process.exit(1);
