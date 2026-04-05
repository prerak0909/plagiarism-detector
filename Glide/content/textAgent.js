'use strict';

/**
 * Glide — Cognitive Accessibility Engine
 * Text Agent: Selective LLM text simplification with toggle support.
 *
 * Law #6: Gemini API called ONLY when FK grade is above the 8th-grade target.
 * Only modifies text content of paragraphs, headings, and list items.
 * Stores original text for toggle functionality.
 *
 * Sources:
 *   - W3C COGA Objective 3 — Clear Language
 *   - Research paper: "target a 6th-to-8th-grade reading level"
 */

// ---------------------------------------------------------------------------
// Named constants
// ---------------------------------------------------------------------------

/**
 * Data attribute storing original text for toggle/restore.
 * @type {string}
 */
const GLIDE_ORIGINAL_TEXT_ATTR = 'data-glide-original-text';

/**
 * Data attribute marking simplified elements.
 * @type {string}
 */
const GLIDE_SIMPLIFIED_ATTR = 'data-glide-simplified';

/**
 * Minimum text length for simplification (characters).
 * @type {number}
 */
const MIN_SIMPLIFY_LENGTH = 30;

/**
 * Maximum text length per simplification request (characters).
 * @type {number}
 */
const MAX_SIMPLIFY_LENGTH = 2000;

/**
 * Maximum number of page blocks to simplify per activation.
 * Focuses AI work on the highest-impact text regions for speed and cost.
 * @type {number}
 */
const MAX_SIMPLIFY_TARGETS = 6;

/**
 * Number of simplification requests to run in parallel.
 * @type {number}
 */
const SIMPLIFY_CONCURRENCY = 2;

/**
 * CSS selectors for text-containing elements to simplify.
 * @type {string}
 */
const TEXT_ELEMENT_SELECTOR = 'p, h1, h2, h3, h4, h5, h6, li, blockquote, td, th, dd, dt';

// ---------------------------------------------------------------------------
// State tracking
// ---------------------------------------------------------------------------

/** @type {boolean} Whether simplified text is currently showing. */
let isSimplified = false;

/** @type {number} Count of elements simplified in current session. */
let simplifiedCount = 0;

/** @type {Map<string, Object>} Cached simplification responses for repeated blocks. */
const simplificationCache = new Map();


// ---------------------------------------------------------------------------
// Core text agent
// ---------------------------------------------------------------------------

/**
 * Apply text simplification to page content.
 *
 * Only simplifies text when the NLP report indicates the content is above the target range.
 * Sends text to the backend /simplify endpoint which calls Gemini API.
 *
 * @param {Object|null} nlpReport - NLP report from backend analysis.
 * @param {string} [profile='adhd'] - Active cognitive profile.
 * @returns {Promise<{
 *   simplified: number,
 *   skipped: number,
 *   errors: number,
 *   selected: number,
 *   candidateCount: number,
 *   aiUsed: boolean,
 *   cacheHits: number,
 *   redactionCount: number,
 *   avgOriginalFk: number|null,
 *   avgSimplifiedFk: number|null,
 *   improvement: number
 * }>}
 *   Aggregate simplification telemetry for the current page.
 */
async function applyTextAgent(nlpReport, profile = 'adhd') {
  try {
    // Law #6: Only simplify when the text is above the target range
    if (!nlpReport?.needs_simplify) {
      console.log('[Glide Text] FK grade within target range — skipping simplification');
      return emptyTextResult();
    }

    const elements = document.querySelectorAll(TEXT_ELEMENT_SELECTOR);
    let simplified = 0;
    let skipped = 0;
    let errors = 0;
    let cacheHits = 0;
    let redactionCount = 0;
    let totalOriginalFk = 0;
    let totalSimplifiedFk = 0;
    let scoredResponses = 0;
    let aiUsed = false;

    const candidates = [];
    for (const el of elements) {
      // Skip already-simplified elements
      if (el.hasAttribute(GLIDE_SIMPLIFIED_ATTR)) {
        skipped++;
        continue;
      }

      const text = el.textContent?.trim();
      if (!text || text.length < MIN_SIMPLIFY_LENGTH) {
        skipped++;
        continue;
      }

      // Skip elements inside script/style/code blocks
      if (el.closest('script, style, code, pre, textarea, input')) {
        skipped++;
        continue;
      }

      candidates.push({
        element: el,
        originalText: text,
        truncatedText: text.substring(0, MAX_SIMPLIFY_LENGTH),
        score: scoreSimplificationTarget(el, text),
      });
    }

    const selected = candidates
      .sort((a, b) => b.score - a.score)
      .slice(0, MAX_SIMPLIFY_TARGETS);

    skipped += Math.max(candidates.length - selected.length, 0);

    for (let i = 0; i < selected.length; i += SIMPLIFY_CONCURRENCY) {
      const chunk = selected.slice(i, i + SIMPLIFY_CONCURRENCY);
      const chunkResults = await Promise.all(
        chunk.map(async ({ element, originalText, truncatedText }) => {
          try {
            const result = await simplifyText(truncatedText, profile);
            return { element, originalText, truncatedText, result, error: null };
          } catch (error) {
            return { element, originalText, truncatedText, result: null, error };
          }
        })
      );

      for (const { element, originalText, truncatedText, result, error } of chunkResults) {
        if (error || !result) {
          console.warn('[Glide Text] Element simplification failed:', error);
          errors++;
          continue;
        }

        if (result.fromCache) cacheHits++;
        if (result.redactionCount) redactionCount += result.redactionCount;
        if (result.wasSimplified) aiUsed = true;

        if (
          Number.isFinite(result.originalFkGrade)
          && Number.isFinite(result.simplifiedFkGrade)
          && result.originalFkGrade > 0
        ) {
          totalOriginalFk += result.originalFkGrade;
          totalSimplifiedFk += result.simplifiedFkGrade;
          scoredResponses++;
        }

        if (result.simplifiedText && result.simplifiedText !== truncatedText) {
          element.setAttribute(GLIDE_ORIGINAL_TEXT_ATTR, originalText);
          element.setAttribute(GLIDE_SIMPLIFIED_ATTR, 'true');
          element.textContent = result.simplifiedText;
          simplified++;
        } else {
          skipped++;
        }
      }
    }

    simplifiedCount = simplified;
    isSimplified = simplified > 0;

    const avgOriginalFk = scoredResponses > 0
      ? Math.round((totalOriginalFk / scoredResponses) * 10) / 10
      : null;
    const avgSimplifiedFk = scoredResponses > 0
      ? Math.round((totalSimplifiedFk / scoredResponses) * 10) / 10
      : null;
    const improvement = (
      avgOriginalFk !== null
      && avgSimplifiedFk !== null
      && avgOriginalFk > 0
    )
      ? Math.round(((avgOriginalFk - avgSimplifiedFk) / avgOriginalFk) * 1000) / 10
      : 0;

    console.log(
      `[Glide Text] Simplified ${simplified}/${selected.length} priority blocks ` +
      `(${candidates.length} candidates, ${cacheHits} cache hits, ${redactionCount} redactions)`
    );

    return {
      simplified,
      skipped,
      errors,
      selected: selected.length,
      candidateCount: candidates.length,
      aiUsed,
      cacheHits,
      redactionCount,
      avgOriginalFk,
      avgSimplifiedFk,
      improvement,
    };

  } catch (error) {
    console.error('[Glide Text] Agent failed:', error);
    return emptyTextResult();
  }
}


/**
 * Send text to the backend for cloud AI simplification.
 *
 * @param {string} text - Text to simplify.
 * @param {string} [profile='adhd'] - Active cognitive profile.
 * @returns {Promise<{
 *   simplifiedText: string,
 *   originalFkGrade: number,
 *   simplifiedFkGrade: number,
 *   improvement: number,
 *   wasSimplified: boolean,
 *   redactionCount: number,
 *   fromCache: boolean
 * }>} Simplification result metadata.
 */
async function simplifyText(text, profile = 'adhd') {
  const cacheKey = `${profile}::${text}`;
  const cached = simplificationCache.get(cacheKey);
  if (cached) {
    return { ...cached, fromCache: true };
  }

  try {
    const response = await sendToBackground({
      type: 'SIMPLIFY',
      text,
      profile,
    });

    if (!response?.success) {
      console.warn('[Glide Text] Simplification request failed');
      return buildFallbackSimplification(text);
    }

    const result = {
      simplifiedText: response.result?.simplified_text || text,
      originalFkGrade: response.result?.original_fk_grade ?? 0,
      simplifiedFkGrade: response.result?.simplified_fk_grade ?? 0,
      improvement: response.result?.improvement ?? 0,
      wasSimplified: response.result?.was_simplified ?? false,
      redactionCount: response.result?.redaction_count ?? 0,
      fromCache: false,
    };

    simplificationCache.set(cacheKey, { ...result, fromCache: false });
    return result;

  } catch (error) {
    console.warn('[Glide Text] Simplification request failed:', error);
    return buildFallbackSimplification(text);
  }
}


/**
 * Toggle between simplified and original text.
 *
 * @returns {boolean} True if now showing simplified text, false if showing original.
 */
function toggleSimplifiedText() {
  try {
    const simplifiedElements = document.querySelectorAll(`[${GLIDE_SIMPLIFIED_ATTR}]`);

    if (isSimplified) {
      // Show original text
      for (const el of simplifiedElements) {
        const originalText = el.getAttribute(GLIDE_ORIGINAL_TEXT_ATTR);
        if (originalText) {
          el.dataset.glideSimplifiedText = el.textContent;
          el.textContent = originalText;
        }
      }
      isSimplified = false;
    } else {
      // Show simplified text
      for (const el of simplifiedElements) {
        const simplifiedText = el.dataset.glideSimplifiedText;
        if (simplifiedText) {
          el.textContent = simplifiedText;
        }
      }
      isSimplified = true;
    }

    return isSimplified;

  } catch (error) {
    console.error('[Glide Text] Toggle failed:', error);
    return isSimplified;
  }
}


/**
 * Restore all text to original content.
 *
 * @returns {number} Number of elements restored.
 */
function restoreText() {
  let restored = 0;

  try {
    const simplifiedElements = document.querySelectorAll(`[${GLIDE_SIMPLIFIED_ATTR}]`);

    for (const el of simplifiedElements) {
      const originalText = el.getAttribute(GLIDE_ORIGINAL_TEXT_ATTR);
      if (originalText) {
        el.textContent = originalText;
        restored++;
      }
      el.removeAttribute(GLIDE_ORIGINAL_TEXT_ATTR);
      el.removeAttribute(GLIDE_SIMPLIFIED_ATTR);
      delete el.dataset.glideSimplifiedText;
    }

    isSimplified = false;
    simplifiedCount = 0;

  } catch (error) {
    console.error('[Glide Text] Restore failed:', error);
  }

  return restored;
}


/**
 * Score a text block for simplification priority.
 * Visible, longer, denser blocks are the best AI targets.
 *
 * @param {Element} element - DOM element containing text.
 * @param {string} text - Visible text content.
 * @returns {number} Priority score.
 */
function scoreSimplificationTarget(element, text) {
  const wordCount = text.split(/\s+/).filter(Boolean).length;
  const sentenceCount = Math.max(
    text.split(/[.!?]+/).filter(Boolean).length,
    1
  );
  const avgSentenceLength = wordCount / sentenceCount;
  const textLengthScore = Math.min(text.length / 600, 1);
  const sentenceScore = Math.min(avgSentenceLength / 20, 1);
  const viewportBonus = isElementInViewport(element) ? 0.25 : 0;

  const tagName = element.tagName?.toLowerCase();
  const tagBonus = ['h1', 'h2', 'h3'].includes(tagName)
    ? 0.15
    : ['p', 'li', 'blockquote'].includes(tagName)
      ? 0.08
      : 0.04;

  return textLengthScore * 0.45 + sentenceScore * 0.35 + viewportBonus + tagBonus;
}


/**
 * Check whether an element is currently in or near the viewport.
 *
 * @param {Element} element - Element to inspect.
 * @returns {boolean} True when the element is likely visible to the reader now.
 */
function isElementInViewport(element) {
  const rect = element.getBoundingClientRect();
  const viewportHeight = window.innerHeight || document.documentElement.clientHeight || 0;
  return rect.bottom >= -80 && rect.top <= viewportHeight + 160;
}


/**
 * Empty aggregate result for safe fallbacks.
 *
 * @returns {Object} Default text-agent result.
 */
function emptyTextResult() {
  return {
    simplified: 0,
    skipped: 0,
    errors: 0,
    selected: 0,
    candidateCount: 0,
    aiUsed: false,
    cacheHits: 0,
    redactionCount: 0,
    avgOriginalFk: null,
    avgSimplifiedFk: null,
    improvement: 0,
  };
}


/**
 * Fallback response shape when the backend call fails.
 *
 * @param {string} text - Original text.
 * @returns {Object} Non-destructive simplification result.
 */
function buildFallbackSimplification(text) {
  return {
    simplifiedText: text,
    originalFkGrade: 0,
    simplifiedFkGrade: 0,
    improvement: 0,
    wasSimplified: false,
    redactionCount: 0,
    fromCache: false,
  };
}


/**
 * Check if the backend NLP service is available.
 *
 * @returns {Promise<boolean>} True if backend is reachable.
 */
async function isBackendAvailable() {
  try {
    const response = await sendToBackground({ type: 'HEALTH_CHECK' });
    return Boolean(response?.online);

  } catch (error) {
    return false;
  }
}

/**
 * Send a message to the background service worker and await response.
 *
 * @param {Object} message - Message to send.
 * @returns {Promise<Object>} Response from background.
 */
function sendToBackground(message) {
  return new Promise((resolve) => {
    try {
      chrome.runtime.sendMessage(message, (response) => {
        if (chrome.runtime.lastError) {
          console.warn('[Glide Text] sendMessage error:', chrome.runtime.lastError);
          resolve({ success: false });
        } else {
          resolve(response || { success: false });
        }
      });
    } catch (error) {
      console.warn('[Glide Text] sendMessage failed:', error);
      resolve({ success: false });
    }
  });
}


// Export for use by other content scripts
window.GlideTextAgent = {
  applyTextAgent,
  simplifyText,
  toggleSimplifiedText,
  restoreText,
  isBackendAvailable,
};
