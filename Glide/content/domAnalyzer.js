'use strict';

/**
 * Glide — Cognitive Accessibility Engine
 * DOM Analyzer: BFS DOM graph traversal for cognitive load sub-score computation.
 *
 * Computes:
 *   - Visual entropy (color diversity, font diversity, DOM depth)
 *   - WCAG violation rate (font size, line height, text alignment, animations)
 *   - Distraction density (ads, modals, chat widgets, carousels)
 *   - Page text extraction for NLP analysis
 *
 * Sources:
 *   - Sweller (1988) — Cognitive Load Theory (extraneous load)
 *   - WCAG 2.2 SC 1.4.4 — minimum font size 16px
 *   - Dyslexia Scotland 2026 — line-height minimum 1.5, never justify
 *   - COGA Objective 5 — no non-essential animations
 *   - Research paper: "Cognitive Accessibility and HCI" (2020–2026)
 */

// ---------------------------------------------------------------------------
// Named constants — Law #4: zero magic numbers
// ---------------------------------------------------------------------------

/**
 * All distraction selectors in one named constant — Law #5.
 * Each selector has a weight comment for CLS heatmap coloring.
 * @type {ReadonlyArray<string>}
 */
const REMOVAL_SELECTORS = Object.freeze([
  // Advertisements — weight 0.90
  '[class*="ad-"]', '[id*="ad-"]', '[class*="advertisement"]', '[class*="banner"]',
  '[id*="banner"]', '.adsbygoogle', 'iframe[src*="doubleclick"]',
  'iframe[src*="googlesyndication"]', '[data-ad]', '[data-advertisement]',
  '[aria-label*="advertisement"]', '[class*="sponsored"]',

  // Cookie/consent — weight 0.85
  '[class*="cookie"]', '[id*="cookie"]', '[class*="consent"]', '[id*="consent"]',
  '[class*="gdpr"]', '.fc-dialog-overlay', '[class*="privacy-notice"]',
  '[class*="cookie-banner"]', '#onetrust-banner-sdk',

  // Chat widgets — weight 0.80
  '[class*="intercom"]', '[class*="zendesk"]', '[class*="freshchat"]',
  '[class*="livechat"]', '[class*="chat-widget"]', '[class*="helpscout"]',
  '[class*="crisp-client"]', '[class*="drift-widget"]', '[class*="tidio"]',

  // Sidebars — weight 0.60
  'aside', '[class*="sidebar"]', '[class*="related-articles"]',
  '[class*="related-posts"]', '[class*="recommended"]',
  '[class*="you-may-also"]', '[role="complementary"]',

  // Newsletter — weight 0.50
  '[class*="newsletter"]', '[class*="subscribe-banner"]', '[class*="email-capture"]',

  // Carousels — weight 0.65
  '[class*="carousel"]', '[class*="slider"]', '[class*="swiper"]', '[class*="splide"]',
]);

/**
 * Distraction weight map for heatmap coloring by category.
 * @type {Readonly<Object<string, number>>}
 */
const DISTRACTION_WEIGHTS = Object.freeze({
  advertisement: 0.90,
  cookie:        0.85,
  chat:          0.80,
  carousel:      0.65,
  sidebar:       0.60,
  newsletter:    0.50,
});

/**
 * WCAG minimum font size in pixels — WCAG 2.2 SC 1.4.4.
 * @type {number}
 */
const WCAG_MIN_FONT_SIZE = 16;

/**
 * Minimum line-height ratio — Research paper minimum, Dyslexia Scotland 2026.
 * @type {number}
 */
const MIN_LINE_HEIGHT_RATIO = 1.5;

/**
 * Minimum character count for extracted text to be sent to NLP.
 * @type {number}
 */
const MIN_TEXT_LENGTH = 50;

/**
 * Maximum BFS depth before stopping traversal (performance safety).
 * @type {number}
 */
const MAX_BFS_DEPTH = 50;

/**
 * Visual entropy sub-score weights.
 * visualEntropy = 0.50 × colorEntropy + 0.30 × fontEntropy + 0.20 × branchFactor
 * @type {Readonly<{COLOR: number, FONT: number, BRANCH: number}>}
 */
const VISUAL_ENTROPY_WEIGHTS = Object.freeze({
  COLOR:  0.50,
  FONT:   0.30,
  BRANCH: 0.20,
});

/**
 * WCAG sub-score weights.
 * wcagScore = 0.60 × wcagViolationRate + 0.40 × depth
 * @type {Readonly<{VIOLATION_RATE: number, DEPTH: number}>}
 */
const WCAG_SCORE_WEIGHTS = Object.freeze({
  VIOLATION_RATE: 0.60,
  DEPTH:          0.40,
});

/**
 * Maximum unique colors before entropy is 1.0.
 * @type {number}
 */
const MAX_COLOR_DIVERSITY = 20;

/**
 * Maximum unique font families before entropy is 1.0.
 * @type {number}
 */
const MAX_FONT_DIVERSITY = 8;

/**
 * Maximum normalized DOM depth.
 * @type {number}
 */
const MAX_DEPTH_NORM = 30;

/**
 * Maximum average branch factor.
 * @type {number}
 */
const MAX_BRANCH_FACTOR = 15;

/**
 * Tags and states that should be ignored by cognitive load analysis because
 * they are not part of the user-visible experience.
 * @type {ReadonlySet<string>}
 */
const ANALYSIS_SKIP_TAGS = new Set(['script', 'style', 'noscript', 'svg', 'math', 'template']);

/**
 * Data attribute marking elements removed by Glide layout agent.
 * @type {string}
 */
const ANALYZER_GLIDE_REMOVED_ATTR = 'data-glide-removed';

/**
 * Data attribute marking elements blocked by Glide guardian agent.
 * @type {string}
 */
const ANALYZER_GLIDE_GUARDIAN_BLOCKED_ATTR = 'data-glide-guardian-blocked';

/**
 * Data attribute marking Glide-injected support regions. These helpers improve
 * usability, but should not distort the measured page score or extracted text.
 * @type {string}
 */
const ANALYZER_GLIDE_SUPPORT_ATTR = 'data-glide-support';


// ---------------------------------------------------------------------------
// DOM Report structure
// ---------------------------------------------------------------------------

/**
 * @typedef {Object} DOMReport
 * @property {number} totalElements - Total number of DOM elements traversed.
 * @property {number} maxDepth - Maximum DOM depth encountered.
 * @property {number} avgBranchFactor - Average number of children per element.
 * @property {number} uniqueColors - Number of unique CSS colors found.
 * @property {number} uniqueFonts - Number of unique font families found.
 * @property {number} wcagViolations - Count of WCAG accessibility violations.
 * @property {number} wcagViolationRate - Violations per element (0.0–1.0).
 * @property {number} distractionCount - Number of distraction elements found.
 * @property {number} distractionDensity - Distractions per element (0.0–1.0).
 * @property {number} visualEntropy - Composite visual entropy score (0.0–1.0).
 * @property {number} wcagScore - Composite WCAG sub-score (0.0–1.0).
 * @property {Array<{element: Element, weight: number, category: string}>} distractionElements - Distraction elements with metadata.
 * @property {string} pageText - Extracted visible page text.
 */


// ---------------------------------------------------------------------------
// Core analysis function
// ---------------------------------------------------------------------------

/**
 * Perform BFS DOM graph traversal and compute cognitive load sub-scores.
 *
 * Traverses the entire visible DOM using breadth-first search, collecting:
 * - Visual metrics (colors, fonts, depth, branching)
 * - WCAG violations (font size, line height, text alignment, animations)
 * - Distraction elements (ads, modals, chat widgets, carousels, sidebars)
 * - Visible page text for NLP analysis
 *
 * @returns {DOMReport} Full DOM analysis report for CLS computation.
 */
function analyzeDOMGraph() {
  try {
    const colors = new Set();
    const fonts = new Set();
    let totalElements = 0;
    let maxDepth = 0;
    let totalChildren = 0;
    let wcagViolations = 0;
    const textParts = [];

    // BFS traversal
    const queue = [{ element: document.body, depth: 0 }];

    while (queue.length > 0) {
      const { element, depth } = queue.shift();

      if (!element || depth > MAX_BFS_DEPTH) continue;
      if (element.nodeType !== Node.ELEMENT_NODE) continue;

      const style = window.getComputedStyle(element);
      if (!isElementVisibleForAnalysis(element, style)) continue;

      totalElements++;
      maxDepth = Math.max(maxDepth, depth);

      const children = element.children;
      totalChildren += children.length;

      // Color diversity
      const color = style.color;
      const bgColor = style.backgroundColor;
      if (color) colors.add(color);
      if (bgColor && bgColor !== 'rgba(0, 0, 0, 0)' && bgColor !== 'transparent') {
        colors.add(bgColor);
      }

      // Font diversity
      const fontFamily = style.fontFamily;
      if (fontFamily) fonts.add(fontFamily.split(',')[0].trim().toLowerCase());

      // --- WCAG Checks — implement all 4 ---
      const fontSize = parseFloat(style.fontSize);
      const lineHeight = parseFloat(style.lineHeight);

      // WCAG 2.2 SC 1.4.4 — minimum font size 16px
      if (fontSize < WCAG_MIN_FONT_SIZE) wcagViolations++;

      // Research paper minimum — line-height ratio ≥ 1.5
      if (lineHeight && fontSize && (lineHeight / fontSize) < MIN_LINE_HEIGHT_RATIO) {
        wcagViolations++;
      }

      // Dyslexia Scotland 2026 — never justify text
      if (style.textAlign === 'justify') wcagViolations++;

      // COGA Objective 5 — no non-essential animations
      if (style.animationName && style.animationName !== 'none') wcagViolations++;

      // --- Extract visible text ---
      for (const child of element.childNodes) {
        if (child.nodeType === Node.TEXT_NODE) {
          const text = child.textContent?.trim();
          if (text && text.length > 1) {
            textParts.push(text);
          }
        }
      }

      // Enqueue children for BFS
      for (const child of children) {
        queue.push({ element: child, depth: depth + 1 });
      }
    }

    // --- Find distraction elements ---
    const distractionElements = findDistractionElements();
    const distractionCount = distractionElements.length;

    // --- Compute derived metrics ---
    const safeTotal = Math.max(totalElements, 1);
    const avgBranchFactor = totalElements > 0
      ? Math.round((totalChildren / totalElements) * 100) / 100
      : 0;

    const wcagViolationRate = Math.min(wcagViolations / safeTotal, 1.0);
    const distractionDensity = Math.min(distractionCount / safeTotal, 1.0);

    // Visual entropy sub-score
    // visualEntropy = 0.50 × colorEntropy + 0.30 × fontEntropy + 0.20 × branchFactor
    const colorEntropy = Math.min(colors.size / MAX_COLOR_DIVERSITY, 1.0);
    const fontEntropy = Math.min(fonts.size / MAX_FONT_DIVERSITY, 1.0);
    const branchFactorNorm = Math.min(avgBranchFactor / MAX_BRANCH_FACTOR, 1.0);

    const visualEntropy = Math.round((
      VISUAL_ENTROPY_WEIGHTS.COLOR * colorEntropy
      + VISUAL_ENTROPY_WEIGHTS.FONT * fontEntropy
      + VISUAL_ENTROPY_WEIGHTS.BRANCH * branchFactorNorm
    ) * 1000) / 1000;

    // WCAG sub-score
    // wcagScore = 0.60 × wcagViolationRate + 0.40 × depth
    const depthNorm = Math.min(maxDepth / MAX_DEPTH_NORM, 1.0);
    const wcagScore = Math.round((
      WCAG_SCORE_WEIGHTS.VIOLATION_RATE * wcagViolationRate
      + WCAG_SCORE_WEIGHTS.DEPTH * depthNorm
    ) * 1000) / 1000;

    // Concatenate page text
    const pageText = textParts.join(' ').substring(0, 10000);

    return {
      totalElements,
      maxDepth,
      avgBranchFactor,
      uniqueColors: colors.size,
      uniqueFonts: fonts.size,
      wcagViolations,
      wcagViolationRate: Math.round(wcagViolationRate * 1000) / 1000,
      distractionCount,
      distractionDensity: Math.round(distractionDensity * 1000) / 1000,
      visualEntropy,
      wcagScore,
      distractionElements,
      pageText: pageText.length >= MIN_TEXT_LENGTH ? pageText : '',
    };

  } catch (error) {
    // Law #11: Error handling — safe fallback
    console.error('[Glide] DOM analysis failed:', error);
    return {
      totalElements: 0,
      maxDepth: 0,
      avgBranchFactor: 0,
      uniqueColors: 0,
      uniqueFonts: 0,
      wcagViolations: 0,
      wcagViolationRate: 0,
      distractionCount: 0,
      distractionDensity: 0,
      visualEntropy: 0,
      wcagScore: 0,
      distractionElements: [],
      pageText: '',
    };
  }
}


/**
 * Find all distraction elements on the page using REMOVAL_SELECTORS.
 *
 * Each matched element is tagged with its distraction category and weight
 * for use by the heatmap and layout agents.
 *
 * @returns {Array<{element: Element, weight: number, category: string}>}
 *   Array of distraction elements with metadata.
 */
function findDistractionElements() {
  const results = [];
  const seen = new WeakSet();

  try {
    for (const selector of REMOVAL_SELECTORS) {
      try {
        const elements = document.querySelectorAll(selector);
        for (const el of elements) {
          if (seen.has(el)) continue;
          if (!isElementVisibleForAnalysis(el)) continue;
          seen.add(el);

          const category = categorizeSelector(selector);
          results.push({
            element: el,
            weight: DISTRACTION_WEIGHTS[category] ?? 0.50,
            category,
          });
        }
      } catch (selectorError) {
        // Invalid selector — skip silently
        console.warn(`[Glide] Invalid selector: ${selector}`, selectorError);
      }
    }
  } catch (error) {
    console.error('[Glide] Distraction detection failed:', error);
  }

  return results;
}


/**
 * Categorize a CSS selector into a distraction type.
 *
 * @param {string} selector - The CSS selector to categorize.
 * @returns {string} Category name: advertisement, cookie, chat, carousel, sidebar, or newsletter.
 */
function categorizeSelector(selector) {
  const s = selector.toLowerCase();
  if (s.includes('ad') || s.includes('sponsor') || s.includes('doubleclick') || s.includes('googlesyndication')) {
    return 'advertisement';
  }
  if (s.includes('cookie') || s.includes('consent') || s.includes('gdpr') || s.includes('privacy') || s.includes('onetrust')) {
    return 'cookie';
  }
  if (s.includes('intercom') || s.includes('zendesk') || s.includes('freshchat') ||
      s.includes('livechat') || s.includes('chat-widget') || s.includes('helpscout') ||
      s.includes('crisp') || s.includes('drift') || s.includes('tidio')) {
    return 'chat';
  }
  if (s.includes('carousel') || s.includes('slider') || s.includes('swiper') || s.includes('splide')) {
    return 'carousel';
  }
  if (s.includes('aside') || s.includes('sidebar') || s.includes('related') ||
      s.includes('recommended') || s.includes('you-may-also') || s.includes('complementary')) {
    return 'sidebar';
  }
  if (s.includes('newsletter') || s.includes('subscribe') || s.includes('email-capture')) {
    return 'newsletter';
  }
  return 'advertisement';
}

/**
 * Decide whether an element should contribute to cognitive load analysis.
 *
 * Hidden nodes and Glide-suppressed nodes should not affect the "after"
 * score, because users cannot perceive them anymore.
 *
 * @param {Element|null} element - Element to evaluate.
 * @param {CSSStyleDeclaration|null} [style=null] - Precomputed style, if available.
 * @returns {boolean} True when the element is materially visible to the user.
 */
function isElementVisibleForAnalysis(element, style = null) {
  if (!element || element.nodeType !== Node.ELEMENT_NODE) return false;

  const tag = element.tagName?.toLowerCase();
  if (ANALYSIS_SKIP_TAGS.has(tag)) return false;
  if (element.hidden) return false;
  if (element.getAttribute('aria-hidden') === 'true') return false;
  if (element.hasAttribute(ANALYZER_GLIDE_REMOVED_ATTR)) return false;
  if (element.hasAttribute(ANALYZER_GLIDE_GUARDIAN_BLOCKED_ATTR)) return false;
  if (element.hasAttribute(ANALYZER_GLIDE_SUPPORT_ATTR)) return false;

  const computedStyle = style ?? window.getComputedStyle(element);
  if (!computedStyle) return false;

  if (computedStyle.display === 'none') return false;
  if (computedStyle.visibility === 'hidden') return false;
  if (computedStyle.contentVisibility === 'hidden') return false;
  if (computedStyle.opacity === '0') return false;

  return true;
}


/**
 * Extract visible page text for NLP analysis.
 * Only returns text if it meets the MIN_TEXT_LENGTH threshold.
 *
 * @returns {string} Visible page text (max 10,000 characters), or empty string if below threshold.
 */
function extractPageText() {
  try {
    const walker = document.createTreeWalker(
      document.body,
      NodeFilter.SHOW_TEXT,
      {
        acceptNode(node) {
          const parent = node.parentElement;
          if (!parent) return NodeFilter.FILTER_REJECT;

          const style = window.getComputedStyle(parent);
          if (!isElementVisibleForAnalysis(parent, style)) {
            return NodeFilter.FILTER_REJECT;
          }

          const text = node.textContent?.trim();
          if (!text || text.length < 2) return NodeFilter.FILTER_REJECT;

          return NodeFilter.FILTER_ACCEPT;
        },
      }
    );

    const parts = [];
    let node;
    while ((node = walker.nextNode())) {
      parts.push(node.textContent.trim());
    }

    const fullText = parts.join(' ').replace(/\s+/g, ' ').trim().substring(0, 10000);
    return fullText.length >= MIN_TEXT_LENGTH ? fullText : '';

  } catch (error) {
    console.error('[Glide] Text extraction failed:', error);
    return '';
  }
}


// Export for use by other content scripts
// Using window namespace since Chrome content scripts share a page context
window.GlideDOMAnalyzer = {
  analyzeDOMGraph,
  findDistractionElements,
  extractPageText,
  isElementVisibleForAnalysis,
  REMOVAL_SELECTORS,
  DISTRACTION_WEIGHTS,
};
