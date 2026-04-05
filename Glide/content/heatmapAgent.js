'use strict';

/**
 * Glide — Cognitive Accessibility Engine
 * Heatmap Agent: Color-codes DOM elements by distraction weight for visual analysis.
 *
 * Creates a semi-transparent overlay on distraction elements:
 *   - Red (0.90): Advertisements
 *   - Orange-red (0.85): Cookie/consent banners
 *   - Orange (0.80): Chat widgets
 *   - Yellow-orange (0.65): Carousels
 *   - Yellow (0.60): Sidebars
 *   - Light yellow (0.50): Newsletter popups
 *
 * Sources:
 *   - Sweller (1988) — extraneous cognitive load visualization
 *   - Research paper: distraction weight assignments
 */

// ---------------------------------------------------------------------------
// Named constants
// ---------------------------------------------------------------------------

/**
 * CSS class applied to heatmap-highlighted elements.
 * @type {string}
 */
const HEATMAP_CLASS = 'glide-heatmap-highlight';

/**
 * ID for the heatmap style element.
 * @type {string}
 */
const HEATMAP_STYLE_ID = 'glide-heatmap-styles';

/**
 * Heatmap color mapping by weight range.
 * Maps distraction weight (0.0–1.0) to RGBA overlay color.
 * @type {ReadonlyArray<{min: number, max: number, color: string, label: string}>}
 */
const HEATMAP_COLORS = Object.freeze([
  { min: 0.85, max: 1.00, color: 'rgba(231, 76, 60, 0.35)',  label: 'Critical — Ads/Cookie' },
  { min: 0.75, max: 0.85, color: 'rgba(230, 126, 34, 0.30)', label: 'High — Chat widgets' },
  { min: 0.60, max: 0.75, color: 'rgba(241, 196, 15, 0.25)', label: 'Medium — Carousels/Sidebars' },
  { min: 0.40, max: 0.60, color: 'rgba(243, 156, 18, 0.20)', label: 'Low — Newsletter' },
  { min: 0.00, max: 0.40, color: 'rgba(46, 204, 113, 0.15)', label: 'Minimal' },
]);

/**
 * Heatmap legend position.
 * @type {string}
 */
const HEATMAP_LEGEND_ID = 'glide-heatmap-legend';


// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

/** @type {boolean} Whether heatmap is currently active. */
let heatmapActive = false;

/** @type {Array<Element>} Elements with heatmap overlay applied. */
let highlightedElements = [];


// ---------------------------------------------------------------------------
// Core heatmap agent
// ---------------------------------------------------------------------------

/**
 * Apply the distraction heatmap overlay to the page.
 *
 * Colors each distraction element based on its weight category.
 * Also injects a small legend overlay.
 *
 * @returns {{highlighted: number}} Number of elements highlighted.
 */
function applyHeatmap() {
  try {
    if (heatmapActive) {
      removeHeatmap();
    }

    // Inject heatmap CSS
    injectHeatmapStyles();

    // Get distraction elements from DOM analyzer
    const distractionElements = window.GlideDOMAnalyzer?.findDistractionElements?.() ?? [];

    for (const { element, weight, category } of distractionElements) {
      try {
        const color = getHeatmapColor(weight);

        // Apply overlay
        element.classList.add(HEATMAP_CLASS);
        element.style.setProperty('--glide-heatmap-color', color);
        element.setAttribute('data-glide-heatmap-weight', weight.toFixed(2));
        element.setAttribute('data-glide-heatmap-category', category);

        // Add tooltip label
        element.setAttribute('title', `Glide: ${category} (weight: ${weight.toFixed(2)})`);

        highlightedElements.push(element);
      } catch (elError) {
        console.warn('[Glide Heatmap] Element highlight failed:', elError);
      }
    }

    // Show legend
    showHeatmapLegend();

    heatmapActive = true;

    console.log(`[Glide Heatmap] Highlighted ${highlightedElements.length} distraction zones`);
    return { highlighted: highlightedElements.length };

  } catch (error) {
    console.error('[Glide Heatmap] Apply failed:', error);
    return { highlighted: 0 };
  }
}


/**
 * Remove the heatmap overlay from all elements.
 */
function removeHeatmap() {
  try {
    for (const el of highlightedElements) {
      el.classList.remove(HEATMAP_CLASS);
      el.style.removeProperty('--glide-heatmap-color');
      el.removeAttribute('data-glide-heatmap-weight');
      el.removeAttribute('data-glide-heatmap-category');
      el.removeAttribute('title');
    }
    highlightedElements = [];

    // Remove styles
    const style = document.getElementById(HEATMAP_STYLE_ID);
    if (style) style.remove();

    // Remove legend
    const legend = document.getElementById(HEATMAP_LEGEND_ID);
    if (legend) legend.remove();

    heatmapActive = false;
    console.log('[Glide Heatmap] Removed');

  } catch (error) {
    console.error('[Glide Heatmap] Remove failed:', error);
  }
}


/**
 * Inject CSS styles for heatmap overlays.
 */
function injectHeatmapStyles() {
  const existing = document.getElementById(HEATMAP_STYLE_ID);
  if (existing) existing.remove();

  const style = document.createElement('style');
  style.id = HEATMAP_STYLE_ID;
  style.textContent = `
    .${HEATMAP_CLASS} {
      position: relative !important;
      outline: 3px solid var(--glide-heatmap-color, rgba(231, 76, 60, 0.5)) !important;
      background-color: var(--glide-heatmap-color, rgba(231, 76, 60, 0.2)) !important;
      box-shadow: inset 0 0 0 2000px var(--glide-heatmap-color, rgba(231, 76, 60, 0.1)) !important;
      transition: outline-color 0.3s ease !important;
    }

    .${HEATMAP_CLASS}::after {
      content: attr(data-glide-heatmap-category) ' (' attr(data-glide-heatmap-weight) ')';
      position: absolute;
      top: 4px;
      right: 4px;
      background: rgba(18, 18, 18, 0.85);
      color: #FEFCF6;
      padding: 2px 8px;
      border-radius: 4px;
      font-size: 10px;
      font-family: 'Inter', system-ui, sans-serif;
      z-index: 10000;
      pointer-events: none;
      letter-spacing: 0.04em;
      text-transform: uppercase;
    }

    #${HEATMAP_LEGEND_ID} {
      position: fixed;
      bottom: 16px;
      right: 16px;
      background: rgba(18, 18, 18, 0.92);
      color: #FEFCF6;
      padding: 12px 16px;
      border-radius: 8px;
      font-family: 'Inter', system-ui, sans-serif;
      font-size: 11px;
      z-index: 99999;
      box-shadow: 0 4px 24px rgba(0, 0, 0, 0.3);
      backdrop-filter: blur(8px);
      border: 1px solid rgba(214, 224, 226, 0.15);
    }

    #${HEATMAP_LEGEND_ID} h3 {
      font-size: 12px;
      font-weight: 600;
      margin-bottom: 8px;
      color: #D6E0E2;
      letter-spacing: 0.06em;
    }

    .heatmap-legend-row {
      display: flex;
      align-items: center;
      gap: 8px;
      margin-bottom: 4px;
    }

    .heatmap-legend-swatch {
      width: 14px;
      height: 14px;
      border-radius: 3px;
      flex-shrink: 0;
    }

    .heatmap-legend-label {
      color: #e8e8e8;
      font-size: 10px;
    }
  `;

  document.head.appendChild(style);
}


/**
 * Show the heatmap legend overlay.
 */
function showHeatmapLegend() {
  const existing = document.getElementById(HEATMAP_LEGEND_ID);
  if (existing) existing.remove();

  const legend = document.createElement('div');
  legend.id = HEATMAP_LEGEND_ID;

  let html = '<h3>Glide Distraction Heatmap</h3>';

  for (const level of HEATMAP_COLORS) {
    html += `
      <div class="heatmap-legend-row">
        <div class="heatmap-legend-swatch" style="background: ${level.color};"></div>
        <span class="heatmap-legend-label">${level.label}</span>
      </div>
    `;
  }

  legend.innerHTML = html;
  document.body.appendChild(legend);
}


/**
 * Get heatmap overlay color for a given distraction weight.
 *
 * @param {number} weight - Distraction weight (0.0–1.0).
 * @returns {string} RGBA color string.
 */
function getHeatmapColor(weight) {
  for (const level of HEATMAP_COLORS) {
    if (weight >= level.min && weight <= level.max) {
      return level.color;
    }
  }
  return HEATMAP_COLORS[HEATMAP_COLORS.length - 1].color;
}


// Export
window.GlideHeatmapAgent = {
  applyHeatmap,
  removeHeatmap,
  HEATMAP_COLORS,
};
