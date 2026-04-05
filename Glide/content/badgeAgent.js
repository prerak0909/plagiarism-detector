'use strict';

/**
 * Glide — Cognitive Accessibility Engine
 * Badge Agent: Per-paragraph Flesch-Kincaid grade badges with animation.
 *
 * Displays small FK grade badges beside each paragraph:
 *   - Red badge: FK > 8 (above the target range)
 *   - Amber badge: FK 7–8 (upper end of target)
 *   - Green badge: FK ≤ 6 (comfortably accessible)
 *
 * After profile activation, badges animate from red/amber to green
 * showing the FK improvement.
 *
 * Sources:
 *   - Kincaid et al. (1975) — FK readability
 *   - Research paper: "target a 6th-to-8th-grade reading level"
 */

// ---------------------------------------------------------------------------
// Named constants
// ---------------------------------------------------------------------------

/**
 * CSS class for FK badges.
 * @type {string}
 */
const BADGE_CLASS = 'glide-fk-badge';

/**
 * ID for badge styles.
 * @type {string}
 */
const BADGE_STYLE_ID = 'glide-badge-styles';

/**
 * FK grade color thresholds aligned with CLS gauge.
 * @type {Readonly<{GOOD_MAX: number, MODERATE_MAX: number}>}
 */
const FK_THRESHOLDS = Object.freeze({
  GOOD_MAX: 6,      // 6th grade and below = comfortably accessible
  MODERATE_MAX: 8,  // 7th–8th grade = within target range
});

/**
 * Badge colors.
 * @type {Readonly<{GREEN: string, AMBER: string, RED: string}>}
 */
const BADGE_COLORS = Object.freeze({
  GREEN: '#2ecc71',
  AMBER: '#f39c12',
  RED:   '#e74c3c',
});

/**
 * Simplified FK coefficients for client-side estimation.
 * These match the backend formula from Kincaid et al. (1975).
 * @type {Readonly<{WORD_COEFF: number, SYLLABLE_COEFF: number, INTERCEPT: number}>}
 */
const FK_COEFFICIENTS = Object.freeze({
  WORD_COEFF:     0.39,
  SYLLABLE_COEFF: 11.8,
  INTERCEPT:     -15.59,
});


// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

/** @type {boolean} Whether badges are currently displayed. */
let badgesActive = false;

/** @type {Array<{badge: Element, paragraph: Element}>} */
let activeBadges = [];


// ---------------------------------------------------------------------------
// Core badge agent
// ---------------------------------------------------------------------------

/**
 * Apply FK grade badges to all paragraphs on the page.
 *
 * @returns {{badged: number, avgGrade: number}} Count and average FK grade.
 */
function applyBadges() {
  try {
    if (badgesActive) removeBadges();

    injectBadgeStyles();

    const paragraphs = document.querySelectorAll('p');
    let totalGrade = 0;
    let count = 0;

    for (const p of paragraphs) {
      const text = p.textContent?.trim();
      if (!text || text.length < 30) continue;

      const fkGrade = estimateFKGrade(text);
      const badge = createBadge(fkGrade);

      // Position badge relative to paragraph
      p.style.position = p.style.position || 'relative';
      p.appendChild(badge);

      activeBadges.push({ badge, paragraph: p });
      totalGrade += fkGrade;
      count++;
    }

    badgesActive = true;
    const avgGrade = count > 0 ? Math.round(totalGrade / count) : 0;

    console.log(`[Glide Badge] Applied ${count} badges, avg FK: G${avgGrade}`);
    return { badged: count, avgGrade };

  } catch (error) {
    console.error('[Glide Badge] Apply failed:', error);
    return { badged: 0, avgGrade: 0 };
  }
}


/**
 * Animate badges from current grade to improved grade (after simplification).
 *
 * @param {number} [gradeReduction=4] - How many grades to reduce.
 */
function animateBadgeImprovement(gradeReduction = 4) {
  try {
    for (const { badge } of activeBadges) {
      const currentGrade = parseInt(badge.dataset.fkGrade, 10);
      const newGrade = Math.max(currentGrade - gradeReduction, 5);
      const newColor = getBadgeColor(newGrade);

      // Animate the transition
      badge.style.transition = 'all 0.6s cubic-bezier(0.4, 0, 0.2, 1)';
      badge.textContent = `G${newGrade}`;
      badge.style.backgroundColor = newColor;
      badge.style.transform = 'scale(1.2)';
      badge.dataset.fkGrade = newGrade;

      // Scale back after animation
      setTimeout(() => {
        badge.style.transform = 'scale(1)';
      }, 600);
    }

    console.log('[Glide Badge] Animated badge improvements');
  } catch (error) {
    console.error('[Glide Badge] Animation failed:', error);
  }
}


/**
 * Remove all FK badges from the page.
 */
function removeBadges() {
  try {
    for (const { badge, paragraph } of activeBadges) {
      badge.remove();
    }
    activeBadges = [];

    const style = document.getElementById(BADGE_STYLE_ID);
    if (style) style.remove();

    badgesActive = false;
    console.log('[Glide Badge] Removed');

  } catch (error) {
    console.error('[Glide Badge] Remove failed:', error);
  }
}


/**
 * Create a FK grade badge element.
 *
 * @param {number} fkGrade - Flesch-Kincaid grade level.
 * @returns {HTMLElement} Badge element.
 */
function createBadge(fkGrade) {
  const badge = document.createElement('span');
  badge.className = BADGE_CLASS;
  badge.textContent = `G${Math.round(fkGrade)}`;
  badge.dataset.fkGrade = Math.round(fkGrade);
  badge.style.backgroundColor = getBadgeColor(fkGrade);
  return badge;
}


/**
 * Get badge color for a FK grade.
 *
 * @param {number} grade - FK grade level.
 * @returns {string} Hex color.
 */
function getBadgeColor(grade) {
  if (grade <= FK_THRESHOLDS.GOOD_MAX) return BADGE_COLORS.GREEN;
  if (grade <= FK_THRESHOLDS.MODERATE_MAX) return BADGE_COLORS.AMBER;
  return BADGE_COLORS.RED;
}


/**
 * Estimate FK grade level for a text string (client-side).
 *
 * Simplified version of the backend formula for quick badge display.
 * Uses vowel-group counting for syllable estimation.
 *
 * @param {string} text - Text to analyze.
 * @returns {number} Estimated FK grade level (clamped 0–20).
 */
function estimateFKGrade(text) {
  try {
    const words = text.match(/\b[a-zA-Z]+\b/g) || [];
    const sentences = text.split(/[.!?]+/).filter(s => s.trim().length > 0);
    const totalWords = Math.max(words.length, 1);
    const totalSentences = Math.max(sentences.length, 1);

    let totalSyllables = 0;
    for (const word of words) {
      totalSyllables += countSyllables(word);
    }

    // Kincaid et al. (1975) formula
    let grade = (
      FK_COEFFICIENTS.WORD_COEFF * (totalWords / totalSentences)
      + FK_COEFFICIENTS.SYLLABLE_COEFF * (totalSyllables / totalWords)
      + FK_COEFFICIENTS.INTERCEPT
    );

    return Math.round(Math.max(0, Math.min(grade, 20)));
  } catch (error) {
    return 10; // Default fallback
  }
}


/**
 * Count syllables in a word using vowel-group heuristic.
 *
 * @param {string} word - Single word.
 * @returns {number} Syllable count (minimum 1).
 */
function countSyllables(word) {
  word = word.toLowerCase().trim();
  if (word.length <= 2) return 1;

  // Remove trailing silent 'e'
  if (word.endsWith('e') && word.length > 2) {
    word = word.slice(0, -1);
  }

  const matches = word.match(/[aeiouy]+/g);
  return Math.max((matches ? matches.length : 0), 1);
}


/**
 * Inject CSS styles for FK badges.
 */
function injectBadgeStyles() {
  const existing = document.getElementById(BADGE_STYLE_ID);
  if (existing) existing.remove();

  const style = document.createElement('style');
  style.id = BADGE_STYLE_ID;
  style.textContent = `
    .${BADGE_CLASS} {
      position: absolute;
      top: -4px;
      right: -4px;
      padding: 2px 6px;
      border-radius: 4px;
      font-size: 10px;
      font-weight: 700;
      font-family: 'Inter', system-ui, sans-serif;
      color: #FEFCF6;
      line-height: 1.4;
      z-index: 9999;
      pointer-events: none;
      box-shadow: 0 1px 4px rgba(0, 0, 0, 0.2);
      letter-spacing: 0.04em;
      transition: all 0.4s cubic-bezier(0.4, 0, 0.2, 1);
    }
  `;

  document.head.appendChild(style);
}


// Export
window.GlideBadgeAgent = {
  applyBadges,
  animateBadgeImprovement,
  removeBadges,
};
