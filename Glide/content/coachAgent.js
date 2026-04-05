'use strict';

/**
 * Glide — Cognitive Accessibility Engine
 * Reading Coach Agent: Identifies the 3 most complex sentences on the page,
 * simplifies them via AI, and replaces them inline with hover-to-reveal original.
 *
 * Sources:
 *   - W3C COGA Objective 3 — Clear Language
 *   - Research paper: "target a 6th-to-8th-grade reading level"
 */

const COACH_ATTR = 'data-glide-coach';
const COACH_STYLE_ID = 'glide-coach-styles';
const MAX_COACH_SENTENCES = 3;
const MIN_SENTENCE_WORDS = 12;

let coachActive = false;
let coachElements = [];


/**
 * Find and simplify the top N most complex sentences on the page.
 * Replaces each inline; original text visible on hover.
 *
 * @param {string} profile - Active cognitive profile.
 * @param {Array<{text: string, score: number}>} sentenceScores - From NLP report.
 * @returns {Promise<{simplified: number}>}
 */
async function applyCoachAgent(profile, sentenceScores = []) {
  if (coachActive) removeCoachAgent();
  injectCoachStyles();

  try {
    // Collect candidate <p> elements from main content zones
    const paragraphs = Array.from(document.querySelectorAll(
      ':is(main, [role="main"], article, section, [data-glide-boundary="group"]) p'
    )).filter(p => {
      const text = p.textContent?.trim() || '';
      return text.split(/\s+/).length >= MIN_SENTENCE_WORDS && !p.hasAttribute(COACH_ATTR);
    });

    if (paragraphs.length === 0) return { simplified: 0 };

    // Score paragraphs by complexity using sentence_scores lookup if available
    const scoreMap = new Map();
    for (const item of (sentenceScores || [])) {
      if (item?.text) scoreMap.set(item.text.trim().slice(0, 80), item.score || 0);
    }

    const scored = paragraphs.map(p => {
      const text = p.textContent?.trim() || '';
      const key = text.slice(0, 80);
      const score = scoreMap.get(key) ?? estimateComplexity(text);
      return { p, text, score };
    });

    // Pick top 3 most complex
    const targets = scored
      .sort((a, b) => b.score - a.score)
      .slice(0, MAX_COACH_SENTENCES);

    let simplified = 0;

    for (const { p, text } of targets) {
      try {
        const response = await chrome.runtime.sendMessage({
          type: 'SIMPLIFY',
          text: text.slice(0, 1500),
          profile,
        });

        const result = response?.result;
        if (!result?.was_simplified || !result.simplified_text) continue;

        // Mark original, replace with simplified
        p.setAttribute(COACH_ATTR, 'true');
        p.setAttribute('data-glide-coach-original', text);
        p.setAttribute('data-glide-coach-simplified', result.simplified_text);

        const wrapper = document.createElement('span');
        wrapper.className = 'glide-coach-simplified';
        wrapper.textContent = result.simplified_text;
        wrapper.setAttribute('title', 'AI simplified — hover to see original');

        p.textContent = '';
        p.appendChild(wrapper);

        // Add grade improvement badge
        const badge = document.createElement('span');
        badge.className = 'glide-coach-badge';
        const improvement = result.original_fk_grade - result.simplified_fk_grade;
        badge.textContent = improvement > 0
          ? `AI simplified Grade ${Math.round(result.original_fk_grade)} to ${Math.round(result.simplified_fk_grade)}`
          : 'AI simplified';
        p.appendChild(badge);

        coachElements.push(p);
        simplified++;
      } catch (_) {
        // Skip this paragraph on error
      }
    }

    coachActive = simplified > 0;
    console.log(`[Glide Coach] Simplified ${simplified} complex sentences`);
    return { simplified };

  } catch (error) {
    console.error('[Glide Coach] Failed:', error);
    return { simplified: 0 };
  }
}


/**
 * Estimate text complexity by average word length + sentence length.
 * Simple proxy for FK grade when backend scores are unavailable.
 *
 * @param {string} text
 * @returns {number} Estimated complexity score (0–1).
 */
function estimateComplexity(text) {
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length === 0) return 0;
  const avgWordLen = words.reduce((sum, w) => sum + w.replace(/[^a-z]/gi, '').length, 0) / words.length;
  const sentenceCount = (text.match(/[.!?]+/g) || []).length || 1;
  const avgSentenceLen = words.length / sentenceCount;
  // FK-like proxy: longer words and longer sentences = more complex
  return Math.min(1, (avgWordLen * 0.12 + avgSentenceLen * 0.018));
}


/**
 * Restore all coach-modified paragraphs.
 */
function removeCoachAgent() {
  for (const p of coachElements) {
    try {
      const original = p.getAttribute('data-glide-coach-original');
      if (original) p.textContent = original;
      p.removeAttribute(COACH_ATTR);
      p.removeAttribute('data-glide-coach-original');
      p.removeAttribute('data-glide-coach-simplified');
    } catch (_) {}
  }
  coachElements = [];

  // Also clean up any untracked elements
  document.querySelectorAll(`[${COACH_ATTR}]`).forEach(p => {
    const original = p.getAttribute('data-glide-coach-original');
    if (original) p.textContent = original;
    p.removeAttribute(COACH_ATTR);
    p.removeAttribute('data-glide-coach-original');
    p.removeAttribute('data-glide-coach-simplified');
  });

  document.getElementById(COACH_STYLE_ID)?.remove();
  coachActive = false;
}


/**
 * Inject styles for the coach overlay.
 */
function injectCoachStyles() {
  document.getElementById(COACH_STYLE_ID)?.remove();
  const style = document.createElement('style');
  style.id = COACH_STYLE_ID;
  style.textContent = `
    .glide-coach-simplified {
      background: rgba(79, 112, 255, 0.04) !important;
      border-bottom: 1px solid rgba(79, 112, 255, 0.2) !important;
      border-radius: 2px !important;
      cursor: help !important;
      transition: all 0.2s ease !important;
    }

    .glide-coach-simplified:hover {
      background: rgba(79, 112, 255, 0.08) !important;
    }

    [data-glide-coach="true"] {
      position: relative !important;
    }

    .glide-coach-badge {
      display: inline-block !important;
      font-size: 10px !important;
      font-family: inherit !important;
      font-weight: 600 !important;
      color: #9494a5 !important;
      background: rgba(255, 255, 255, 0.03) !important;
      border: 1px solid rgba(255, 255, 255, 0.08) !important;
      backdrop-filter: blur(8px) !important;
      border-radius: 4px !important;
      padding: 2px 8px !important;
      margin-left: 10px !important;
      vertical-align: middle !important;
      white-space: nowrap !important;
      box-shadow: 0 4px 12px rgba(0, 0, 0, 0.2) !important;
    }
  `;
  document.head.appendChild(style);
}


window.GlideCoachAgent = {
  applyCoachAgent,
  removeCoachAgent,
};
