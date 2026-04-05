'use strict';

/**
 * Glide — Cognitive Accessibility Engine
 * Focus Agent: Spotlight reading mode that dims all content except
 * the paragraph being read.
 *
 * Reduces visual distraction by applying a dim overlay to the entire page
 * and spotlighting (un-dimming) the paragraph currently under the cursor.
 *
 * Sources:
 *   - Cognitive Load Theory (Sweller 1988) — reduce extraneous load
 *   - Research paper: focus-based reading assistance
 */

// ---------------------------------------------------------------------------
// Named constants
// ---------------------------------------------------------------------------

/**
 * ID for the focus mode overlay.
 * @type {string}
 */
const FOCUS_OVERLAY_ID = 'glide-focus-overlay';

/**
 * ID for focus mode styles.
 * @type {string}
 */
const FOCUS_STYLE_ID = 'glide-focus-styles';

/**
 * CSS class for the currently focused (spotlighted) element.
 * @type {string}
 */
const FOCUS_SPOTLIGHT_CLASS = 'glide-focus-spotlight';

/**
 * CSS class for dimmed elements.
 * @type {string}
 */
const FOCUS_DIM_CLASS = 'glide-focus-dim';

/**
 * Dim opacity for non-focused elements.
 * @type {number}
 */
const DIM_OPACITY = 0.42;

/**
 * CSS selector for focusable text elements.
 * @type {string}
 */
const FOCUSABLE_SELECTOR = 'p, h1, h2, h3, h4, h5, h6, li, blockquote, pre, td';


// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

/** @type {boolean} Whether focus mode is active. */
let focusActive = false;

/** @type {Element|null} Currently spotlighted element. */
let spotlightedElement = null;

/** @type {Function|null} Stored mouseover handler for cleanup. */
let mouseoverHandler = null;


// ---------------------------------------------------------------------------
// Core focus agent
// ---------------------------------------------------------------------------

/**
 * Enable spotlight reading mode.
 *
 * Dims all text elements and spotlights the one under the cursor.
 * Uses mouseover event delegation for performance.
 */
function enableFocusMode() {
  try {
    if (focusActive) return;

    injectFocusStyles();

    // Dim all focusable elements
    const elements = document.querySelectorAll(FOCUSABLE_SELECTOR);
    for (const el of elements) {
      el.classList.add(FOCUS_DIM_CLASS);
    }

    // Set up mouseover handler with event delegation on body
    mouseoverHandler = (event) => {
      const target = event.target?.closest(FOCUSABLE_SELECTOR);

      // Remove spotlight from previous element
      if (spotlightedElement && spotlightedElement !== target) {
        spotlightedElement.classList.remove(FOCUS_SPOTLIGHT_CLASS);
        spotlightedElement.classList.add(FOCUS_DIM_CLASS);
      }

      // Spotlight the hovered element
      if (target) {
        target.classList.remove(FOCUS_DIM_CLASS);
        target.classList.add(FOCUS_SPOTLIGHT_CLASS);
        spotlightedElement = target;
      }
    };

    document.body.addEventListener('mouseover', mouseoverHandler);

    focusActive = true;
    console.log('[Glide Focus] Spotlight reading mode enabled');

  } catch (error) {
    console.error('[Glide Focus] Enable failed:', error);
  }
}


/**
 * Disable spotlight reading mode.
 *
 * Removes all dim and spotlight classes, restoring original visibility.
 */
function disableFocusMode() {
  try {
    // Remove event listener
    if (mouseoverHandler) {
      document.body.removeEventListener('mouseover', mouseoverHandler);
      mouseoverHandler = null;
    }

    // Remove all focus classes
    const dimmed = document.querySelectorAll(`.${FOCUS_DIM_CLASS}`);
    for (const el of dimmed) {
      el.classList.remove(FOCUS_DIM_CLASS);
    }

    const spotlighted = document.querySelectorAll(`.${FOCUS_SPOTLIGHT_CLASS}`);
    for (const el of spotlighted) {
      el.classList.remove(FOCUS_SPOTLIGHT_CLASS);
    }

    // Remove styles
    const style = document.getElementById(FOCUS_STYLE_ID);
    if (style) style.remove();

    spotlightedElement = null;
    focusActive = false;
    console.log('[Glide Focus] Spotlight reading mode disabled');

  } catch (error) {
    console.error('[Glide Focus] Disable failed:', error);
  }
}


/**
 * Inject CSS styles for focus mode.
 */
function injectFocusStyles() {
  const existing = document.getElementById(FOCUS_STYLE_ID);
  if (existing) existing.remove();

  const style = document.createElement('style');
  style.id = FOCUS_STYLE_ID;
  style.textContent = `
    .${FOCUS_DIM_CLASS} {
      opacity: ${DIM_OPACITY} !important;
      transition: opacity 0.3s cubic-bezier(0.4, 0, 0.2, 1) !important;
      filter: none !important;
    }

    .${FOCUS_SPOTLIGHT_CLASS} {
      opacity: 1 !important;
      filter: none !important;
      position: relative !important;
      z-index: 100 !important;
      transition: opacity 0.3s cubic-bezier(0.4, 0, 0.2, 1) !important;
      box-shadow: inset 0 -0.45em 0 rgba(214, 224, 226, 0.2) !important; /* quiet reading lane cue */
      border-radius: 6px !important;
    }
  `;

  document.head.appendChild(style);
}


// Export
window.GlideFocusAgent = {
  enableFocusMode,
  disableFocusMode,
};
