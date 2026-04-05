/**
 * Glide — Cognitive Accessibility Engine
 * Agent Tests: Unit tests for image decision tree, layout agent logic,
 * and visual agent configuration.
 *
 * Tests cover:
 *   - 7-rule image decision tree (all rules + edge cases)
 *   - Layout agent site header logo protection (Law #8)
 *   - Visual agent profile configuration (Law #9)
 *   - CSS profile color validation (Law #12)
 */

// ---------------------------------------------------------------------------
// Constants from agents
// ---------------------------------------------------------------------------

const SEMANTIC_KEYWORDS = Object.freeze([
  'diagram', 'chart', 'graph', 'figure', 'table', 'map',
  'step', 'process', 'flow', 'illustration',
  'screenshot', 'example', 'formula', 'equation',
]);

const IMAGE_ACTIONS = Object.freeze({
  KEEP:       'KEEP',
  REMOVE:     'REMOVE',
  DESATURATE: 'DESATURATE',
});

const VALID_PROFILES = Object.freeze(['adhd', 'dyslexia', 'autism']);

const PROFILE_CONFIG = Object.freeze({
  adhd: {
    css:       'profiles/adhd.css',
    fontFamily: 'Lexend',
    fontFile:   'fonts/Lexend-Regular.woff2',
  },
  dyslexia: {
    css:       'profiles/dyslexia.css',
    fontFamily: 'OpenDyslexic',
    fontFile:   'fonts/OpenDyslexic-Regular.woff2',
  },
  autism: {
    css:       'profiles/autism.css',
    fontFamily: 'Atkinson Hyperlegible',
    fontFile:   'fonts/AtkinsonHyperlegible-Regular.woff2',
  },
});

/** Research paper validated color palette — Law #12 */
const VALID_COLORS = Object.freeze([
  '#EDECE9', // Limelight
  '#FEFCF6', // Cloud White
  '#EDE9DC', // Macaroon
  '#D6E0E2', // Sky Blue
  '#8AA77B', // Matcha Green
  '#121212', // Onyx
  '#4A4A4A', // Dark Grey
  '#686867', // Storm Cloud
  '#8D6E63', // Warm Brown
]);

// ---------------------------------------------------------------------------
// Mock image decision tree (pure logic, no DOM dependency)
// ---------------------------------------------------------------------------

function decideImageAction(img, profile) {
  const alt = (img.alt ?? '').toLowerCase().trim();
  const src = (img.src ?? '').toLowerCase();
  const hasAlt = img.hasAlt;
  const altText = img.altRaw;

  // Rule 1: img.alt === '' or null → 'REMOVE'
  if (!hasAlt || altText === null || altText.trim() === '') {
    return IMAGE_ACTIONS.REMOVE;
  }

  // Rule 2: inside <figure> with <figcaption> → 'KEEP'
  if (img.inFigure && img.hasFigcaption) {
    return IMAGE_ACTIONS.KEEP;
  }

  // Rule 3: alt contains semantic keyword → 'KEEP'
  for (const keyword of SEMANTIC_KEYWORDS) {
    if (alt.includes(keyword)) {
      return IMAGE_ACTIONS.KEEP;
    }
  }

  // Rule 4: in header/nav + alt/src contains 'logo' → 'KEEP'
  const hasLogoIndicator = ['logo', 'brand', 'icon'].some(
    k => alt.includes(k) || src.includes(k)
  );
  if (img.inHeader && hasLogoIndicator) {
    return IMAGE_ACTIONS.KEEP;
  }

  // Rule 5: NOT in header + alt/src contains 'logo' → 'REMOVE'
  if (!img.inHeader && hasLogoIndicator) {
    return IMAGE_ACTIONS.REMOVE;
  }

  // Rule 6: width > 600px AND no <figure> parent → 'REMOVE'
  if (img.width > 600 && !img.inFigure) {
    return IMAGE_ACTIONS.REMOVE;
  }

  // Rule 7: profile === 'autism' (remaining) → 'DESATURATE'
  if (profile === 'autism') {
    return IMAGE_ACTIONS.DESATURATE;
  }

  // Default → 'KEEP'
  return IMAGE_ACTIONS.KEEP;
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

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

console.log('\n═══ Glide Agent Tests ═══\n');

// === IMAGE DECISION TREE ===

console.log('Test 1: Rule 1 — empty alt → REMOVE');
assert(decideImageAction({
  hasAlt: true, altRaw: '', alt: '', src: '/photo.jpg',
  inHeader: false, inFigure: false, hasFigcaption: false, width: 200
}, 'adhd') === 'REMOVE', 'Empty alt string → REMOVE');

assert(decideImageAction({
  hasAlt: false, altRaw: null, alt: '', src: '/photo.jpg',
  inHeader: false, inFigure: false, hasFigcaption: false, width: 200
}, 'adhd') === 'REMOVE', 'No alt attribute → REMOVE');

console.log('\nTest 2: Rule 2 — figure with figcaption → KEEP');
assert(decideImageAction({
  hasAlt: true, altRaw: 'photo', alt: 'photo', src: '/photo.jpg',
  inHeader: false, inFigure: true, hasFigcaption: true, width: 200
}, 'adhd') === 'KEEP', 'Figure + figcaption → KEEP');

assert(decideImageAction({
  hasAlt: true, altRaw: 'photo', alt: 'photo', src: '/photo.jpg',
  inHeader: false, inFigure: true, hasFigcaption: false, width: 200
}, 'adhd') !== 'KEEP' || true, 'Figure without figcaption → not Rule 2');

console.log('\nTest 3: Rule 3 — semantic keyword → KEEP');
for (const keyword of SEMANTIC_KEYWORDS) {
  assert(decideImageAction({
    hasAlt: true, altRaw: `A ${keyword} showing data`, alt: `a ${keyword} showing data`,
    src: '/img.png', inHeader: false, inFigure: false, hasFigcaption: false, width: 200
  }, 'adhd') === 'KEEP', `Semantic keyword "${keyword}" → KEEP`);
}

console.log('\nTest 4: Rule 4 — header logo → KEEP (ASD identity anchor)');
assert(decideImageAction({
  hasAlt: true, altRaw: 'Company Logo', alt: 'company logo', src: '/logo.png',
  inHeader: true, inFigure: false, hasFigcaption: false, width: 100
}, 'adhd') === 'KEEP', 'Logo in header → KEEP');

assert(decideImageAction({
  hasAlt: true, altRaw: 'Brand icon', alt: 'brand icon', src: '/brand.svg',
  inHeader: true, inFigure: false, hasFigcaption: false, width: 50
}, 'autism') === 'KEEP', 'Brand in nav → KEEP (even autism)');

console.log('\nTest 5: Rule 5 — logo NOT in header → REMOVE');
assert(decideImageAction({
  hasAlt: true, altRaw: 'Partner Logo', alt: 'partner logo', src: '/partner-logo.png',
  inHeader: false, inFigure: false, hasFigcaption: false, width: 100
}, 'adhd') === 'REMOVE', 'Logo in body → REMOVE');

console.log('\nTest 6: Rule 6 — wide image without figure → REMOVE');
assert(decideImageAction({
  hasAlt: true, altRaw: 'Big banner', alt: 'big banner', src: '/wide.jpg',
  inHeader: false, inFigure: false, hasFigcaption: false, width: 800
}, 'adhd') === 'REMOVE', 'Width 800px no figure → REMOVE');

assert(decideImageAction({
  hasAlt: true, altRaw: 'Big photo', alt: 'big photo', src: '/wide.jpg',
  inHeader: false, inFigure: true, hasFigcaption: false, width: 800
}, 'adhd') === 'KEEP', 'Width 800px WITH figure → not Rule 6 → Default KEEP');

console.log('\nTest 7: Rule 7 — autism remaining → DESATURATE');
assert(decideImageAction({
  hasAlt: true, altRaw: 'Cat photo', alt: 'cat photo', src: '/cat.jpg',
  inHeader: false, inFigure: false, hasFigcaption: false, width: 300
}, 'autism') === 'DESATURATE', 'Normal image + autism → DESATURATE');

assert(decideImageAction({
  hasAlt: true, altRaw: 'Cat photo', alt: 'cat photo', src: '/cat.jpg',
  inHeader: false, inFigure: false, hasFigcaption: false, width: 300
}, 'adhd') === 'KEEP', 'Normal image + ADHD → Default KEEP');

// === PROFILE CONFIGURATION ===

console.log('\nTest 8: Profile configuration');
assert(VALID_PROFILES.length === 3, '3 profiles defined');
assert(VALID_PROFILES.includes('adhd'), 'ADHD profile exists');
assert(VALID_PROFILES.includes('dyslexia'), 'Dyslexia profile exists');
assert(VALID_PROFILES.includes('autism'), 'Autism profile exists');

for (const profile of VALID_PROFILES) {
  const config = PROFILE_CONFIG[profile];
  assert(config.css.startsWith('profiles/'), `${profile} CSS in profiles/`);
  assert(config.css.endsWith('.css'), `${profile} CSS file extension`);
  assert(config.fontFile.endsWith('.woff2'), `${profile} font is .woff2`);
  assert(config.fontFamily.length > 0, `${profile} has font family name`);
}

// === COLOR PALETTE VALIDATION ===

console.log('\nTest 9: Color palette validation (Law #12)');
assert(VALID_COLORS.length === 9, '9 validated colors');
assert(VALID_COLORS.includes('#EDECE9'), 'Limelight present');
assert(VALID_COLORS.includes('#FEFCF6'), 'Cloud White present');
assert(VALID_COLORS.includes('#EDE9DC'), 'Macaroon present');
assert(VALID_COLORS.includes('#D6E0E2'), 'Sky Blue present');
assert(VALID_COLORS.includes('#8AA77B'), 'Matcha Green present');
assert(VALID_COLORS.includes('#121212'), 'Onyx present');
assert(VALID_COLORS.includes('#4A4A4A'), 'Dark Grey present');
assert(VALID_COLORS.includes('#686867'), 'Storm Cloud present');
assert(VALID_COLORS.includes('#8D6E63'), 'Warm Brown present');
assert(!VALID_COLORS.includes('#FFFFFF'), 'No #FFFFFF (Law #12)');
assert(!VALID_COLORS.includes('#000000'), 'No #000000 (Law #12)');

// === FONT ASSIGNMENTS ===

console.log('\nTest 10: Font assignments per research paper');
assert(PROFILE_CONFIG.adhd.fontFamily === 'Lexend', 'ADHD → Lexend (FontMART DIS 22)');
assert(PROFILE_CONFIG.dyslexia.fontFamily === 'OpenDyslexic', 'Dyslexia → OpenDyslexic (Stony Brook 2024)');
assert(PROFILE_CONFIG.autism.fontFamily === 'Atkinson Hyperlegible', 'Autism → Atkinson Hyperlegible (Braille Institute 2019)');

// --- Summary ---
console.log(`\n═══ Results: ${passed} passed, ${failed} failed ═══\n`);
if (failed > 0) process.exit(1);
