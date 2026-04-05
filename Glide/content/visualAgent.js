'use strict';

/**
 * Glide — Cognitive Accessibility Engine
 * Visual Agent: CSS profile injection and @font-face registration.
 *
 * Law #9: Each CSS profile is a SEPARATE file. Never inline profiles.
 * Law #1: Every CSS value has a research citation comment.
 *
 * Injects profile CSS from /profiles/{adhd,dyslexia,autism}.css
 * and registers custom @font-face declarations for profile fonts.
 *
 * Sources:
 *   - FontMART DIS '22 — Lexend for ADHD
 *   - Stony Brook 2024 — OpenDyslexic for dyslexia
 *   - Braille Institute 2019 — Atkinson Hyperlegible for autism
 *   - Research paper: validated color palette and typography specs
 */

// ---------------------------------------------------------------------------
// Named constants
// ---------------------------------------------------------------------------

/**
 * ID for the injected <link> element containing profile CSS.
 * @type {string}
 */
const PROFILE_LINK_ID = 'glide-profile-css';

/**
 * ID for the injected <style> element containing @font-face rules.
 * @type {string}
 */
const FONT_STYLE_ID = 'glide-font-faces';
const STRUCTURE_STYLE_ID = 'glide-structure-normalizer';

/**
 * Data attribute used to tag visible groups/items that need clearer boundaries.
 * @type {string}
 */
const BOUNDARY_ATTR = 'data-glide-boundary';

/**
 * Data attribute used to add spacing to grid/flex layouts once boundaries are tagged.
 * @type {string}
 */
const BOUNDARY_LAYOUT_ATTR = 'data-glide-boundary-layout';

/**
 * Map of cognitive profiles to their CSS filenames and font information.
 * @type {Readonly<Object<string, {css: string, fontFamily: string, fontFile: string}>>}
 */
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

/**
 * Valid profile names.
 * @type {ReadonlyArray<string>}
 */
const VALID_PROFILES = Object.freeze(['adhd', 'dyslexia', 'autism']);

/**
 * Semantic containers that should read as distinct groups.
 * `aside` removed — on dense app pages (YouTube, Drive) asides are navigation
 * chrome, not readable content zones. Keeping article/section/dialog/tabpanel
 * which are clear reading-context boundaries.
 * @type {ReadonlyArray<string>}
 */
const BOUNDARY_GROUP_SELECTORS = Object.freeze([
  'section',
  'article',
  '[role="region"]',
  '[role="dialog"]',
  '[role="tabpanel"]',
]);

/**
 * Explicit item-level surfaces that should stay visually separated.
 * Uses only semantic ARIA roles — class-name substring matchers were removed
 * because they box thousands of elements on dense app pages (e.g. Google Drive,
 * YouTube), making the page look like a debug overlay rather than a calm reading surface.
 * @type {ReadonlyArray<string>}
 */
const BOUNDARY_ITEM_SELECTORS = Object.freeze([
  '[role="listitem"]',
  '[role="row"]',
  '[role="treeitem"]',
  '[role="article"]',
]);

/**
 * Layout containers whose direct children are likely distinct cards/rows.
 * Uses only semantic ARIA roles — class-name matchers were removed to avoid
 * tagging hundreds of generic grid/list wrappers on dense app pages.
 * @type {ReadonlyArray<string>}
 */
const BOUNDARY_LAYOUT_SELECTORS = Object.freeze([
  '[role="list"]',
  '[role="grid"]',
  '[role="tree"]',
  '[role="feed"]',
  '[role="rowgroup"]',
]);

/**
 * Compact application chrome that should not receive card-style boundaries.
 * @type {ReadonlyArray<string>}
 */
const COMPACT_UI_SELECTORS = Object.freeze([
  'nav',
  'aside',
  'form',
  'header',
  '[role="navigation"]',
  '[role="toolbar"]',
  '[role="tablist"]',
  '[role="menu"]',
  '[role="search"]',
  'button',
  'summary',
  'input',
  'select',
  'textarea',
  '[role="button"]',
  '[role="tab"]',
  '[role="menuitem"]',
  '[class*="chip"]',
  '[class*="Chip"]',
  '[class*="pill"]',
  '[class*="Pill"]',
  '[class*="filter"]',
  '[class*="Filter"]',
  '[class*="nav"]',
  '[class*="Nav"]',
  '[class*="menu"]',
  '[class*="Menu"]',
  '[class*="sidebar"]',
  '[class*="Sidebar"]',
  '[class*="rail"]',
  '[class*="Rail"]',
  '[class*="toolbar"]',
  '[class*="Toolbar"]',
  '[class*="search"]',
  '[class*="Search"]',
]);

/**
 * Minimum visible size for a group or item to deserve a boundary.
 * @type {Readonly<{GROUP_WIDTH: number, GROUP_HEIGHT: number, ITEM_WIDTH: number, ITEM_HEIGHT: number, MAX_CHILDREN: number, REFRESH_DELAY_MS: number}>}
 */
const BOUNDARY_LIMITS = Object.freeze({
  GROUP_WIDTH: 180,
  GROUP_HEIGHT: 56,
  ITEM_WIDTH: 96,
  ITEM_HEIGHT: 36,
  MAX_CHILDREN: 60,
  REFRESH_DELAY_MS: 140,
});


// ---------------------------------------------------------------------------
// State tracking
// ---------------------------------------------------------------------------

/** @type {string|null} Currently active profile name. */
let activeProfile = null;

/** @type {MutationObserver|null} Watches dynamic pages so new blocks get boundaries too. */
let boundaryObserver = null;

/** @type {number|null} Debounce timer for boundary refreshes. */
let boundaryRefreshTimer = null;


// ---------------------------------------------------------------------------
// Core visual agent
// ---------------------------------------------------------------------------

/**
 * Apply a cognitive accessibility CSS profile to the page.
 *
 * Injects @font-face declarations and links the profile CSS file.
 * Law #9: CSS loaded from separate files, never inlined.
 *
 * @param {string} profile - Profile name: 'adhd', 'dyslexia', or 'autism'.
 * @returns {boolean} True if the profile was successfully applied.
 */
function applyVisualAgent(profile) {
  try {
    if (!VALID_PROFILES.includes(profile)) {
      console.error(`[Glide Visual] Invalid profile: ${profile}`);
      return false;
    }

    // Remove any existing profile first
    removeProfileCSS();

    const config = PROFILE_CONFIG[profile];

    // Step 1: Inject @font-face declarations
    injectFontFace(config.fontFamily, config.fontFile);

    // Step 2: Inject profile CSS via <link> element
    injectProfileCSS(config.css);

    // Step 3: Inject shared structural normalizer so transformed pages stay readable
    injectStructureNormalizer();

    // Step 4: Rebuild structural boundaries so cards/sections stay distinct
    installBoundaryEnhancer();

    activeProfile = profile;

    console.log(`[Glide Visual] Applied ${profile} profile`);
    return true;

  } catch (error) {
    console.error(`[Glide Visual] Failed to apply ${profile} profile:`, error);
    return false;
  }
}


/**
 * Inject @font-face declaration for the profile's custom font.
 *
 * @param {string} fontFamily - CSS font-family name.
 * @param {string} fontFile - Relative path to the .woff2 font file.
 */
function injectFontFace(fontFamily, fontFile) {
  try {
    // Remove existing font-face style
    const existing = document.getElementById(FONT_STYLE_ID);
    if (existing) existing.remove();

    const fontUrl = chrome.runtime.getURL(fontFile);

    const style = document.createElement('style');
    style.id = FONT_STYLE_ID;
    style.textContent = `
      @font-face {
        font-family: '${fontFamily}';
        src: url('${fontUrl}') format('woff2');
        font-weight: 400;
        font-style: normal;
        font-display: swap;
      }
    `;

    document.head.appendChild(style);
    console.log(`[Glide Visual] Registered @font-face: ${fontFamily}`);

  } catch (error) {
    console.error(`[Glide Visual] Font injection failed:`, error);
  }
}


/**
 * Inject the profile CSS file via a <link> element.
 *
 * Law #9: Each CSS profile is a SEPARATE file — /profiles/{profile}.css
 *
 * @param {string} cssPath - Relative path to the profile CSS file.
 */
function injectProfileCSS(cssPath) {
  try {
    // Remove existing profile CSS
    const existing = document.getElementById(PROFILE_LINK_ID);
    if (existing) existing.remove();

    const cssUrl = chrome.runtime.getURL(cssPath);

    const link = document.createElement('link');
    link.id = PROFILE_LINK_ID;
    link.rel = 'stylesheet';
    link.type = 'text/css';
    link.href = cssUrl;

    document.head.appendChild(link);
    console.log(`[Glide Visual] Injected profile CSS: ${cssPath}`);

  } catch (error) {
    console.error(`[Glide Visual] CSS injection failed:`, error);
  }
}


/**
 * Remove the currently active profile CSS and font declarations.
 *
 * @returns {boolean} True if a profile was successfully removed.
 */
function removeProfileCSS() {
  try {
    const link = document.getElementById(PROFILE_LINK_ID);
    if (link) link.remove();

    const fontStyle = document.getElementById(FONT_STYLE_ID);
    if (fontStyle) fontStyle.remove();

    const structureStyle = document.getElementById(STRUCTURE_STYLE_ID);
    if (structureStyle) structureStyle.remove();

    teardownBoundaryEnhancer();
    clearBoundaryHints();

    const previousProfile = activeProfile;
    activeProfile = null;

    if (previousProfile) {
      console.log(`[Glide Visual] Removed ${previousProfile} profile CSS`);
      return true;
    }
    return false;

  } catch (error) {
    console.error('[Glide Visual] CSS removal failed:', error);
    return false;
  }
}

/**
 * Inject shared structure rules that keep transformed layouts separated,
 * expanded, and non-overlapping across all profiles.
 */
function injectStructureNormalizer() {
  try {
    const existing = document.getElementById(STRUCTURE_STYLE_ID);
    if (existing) existing.remove();

    const style = document.createElement('style');
    style.id = STRUCTURE_STYLE_ID;
    style.textContent = `
      [${BOUNDARY_ATTR}] {
        box-sizing: border-box !important;
        min-width: 0 !important;
        max-width: 100% !important;
        isolation: isolate !important;
        background-clip: padding-box !important;
      }

      [${BOUNDARY_ATTR}="group"] {
        padding: clamp(0.3rem, 0.55vw, 0.6rem) !important;
        margin-block: 0.25rem !important;
      }

      [${BOUNDARY_ATTR}="group"] > :first-child {
        margin-top: 0 !important;
      }

      [${BOUNDARY_ATTR}="group"] > :last-child {
        margin-bottom: 0 !important;
      }

      [${BOUNDARY_ATTR}="item"] {
        min-width: 0 !important;
        max-width: 100% !important;
      }

      [${BOUNDARY_LAYOUT_ATTR}="true"] {
        row-gap: 0.75rem !important;
        column-gap: 0.75rem !important;
        align-items: stretch !important;
      }

      [${BOUNDARY_LAYOUT_ATTR}="true"] > * {
        min-width: 0 !important;
      }

      [${BOUNDARY_ATTR}] :is(h1, h2, h3, h4, h5, h6, p, li, small, strong, em, b, label) {
        max-width: 100% !important;
        white-space: normal !important;
        overflow-wrap: break-word !important;
        word-break: normal !important;
        text-overflow: clip !important;
      }

      [${BOUNDARY_ATTR}] :is(button, summary, [role="button"], [role="tab"], [role="menuitem"], [role="option"]) {
        max-width: 100% !important;
        white-space: nowrap !important;
        overflow-wrap: normal !important;
        word-break: normal !important;
        text-overflow: ellipsis !important;
      }

      [${BOUNDARY_ATTR}] :is(img, video, iframe, canvas, svg) {
        max-width: 100% !important;
        height: auto !important;
        object-fit: contain !important;
      }
    `;

    document.head.appendChild(style);
  } catch (error) {
    console.warn('[Glide Visual] Structure normalizer injection failed:', error);
  }
}


/**
 * Get the currently active profile name.
 *
 * @returns {string|null} Active profile name, or null if none active.
 */
function getActiveProfile() {
  return activeProfile;
}


/**
 * Check if a profile is currently active.
 *
 * @param {string} profile - Profile name to check.
 * @returns {boolean} True if the specified profile is active.
 */
function isProfileActive(profile) {
  return activeProfile === profile;
}

/**
 * Start boundary detection and keep it fresh on dynamic pages.
 */
function installBoundaryEnhancer() {
  try {
    teardownBoundaryEnhancer();
    refreshBoundaryHints();

    boundaryObserver = new MutationObserver(() => {
      scheduleBoundaryRefresh();
    });

    boundaryObserver.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['class', 'role', 'aria-hidden', 'hidden'],
    });
  } catch (error) {
    console.warn('[Glide Visual] Boundary enhancer setup failed:', error);
  }
}

/**
 * Stop boundary observation.
 */
function teardownBoundaryEnhancer() {
  if (boundaryRefreshTimer) {
    window.clearTimeout(boundaryRefreshTimer);
    boundaryRefreshTimer = null;
  }

  if (boundaryObserver) {
    boundaryObserver.disconnect();
    boundaryObserver = null;
  }
}

/**
 * Debounce repeated boundary refreshes on SPA-heavy pages.
 */
function scheduleBoundaryRefresh() {
  if (boundaryRefreshTimer) {
    window.clearTimeout(boundaryRefreshTimer);
  }

  boundaryRefreshTimer = window.setTimeout(() => {
    boundaryRefreshTimer = null;
    refreshBoundaryHints();
  }, BOUNDARY_LIMITS.REFRESH_DELAY_MS);
}

/**
 * Recompute boundary hints from the current visible DOM.
 */
function refreshBoundaryHints() {
  clearBoundaryHints();
  annotateBoundaryGroups();
  annotateBoundaryItems();
  annotateLayoutChildren();
}

/**
 * Remove all Glide-added boundary attributes.
 */
function clearBoundaryHints() {
  document.querySelectorAll(`[${BOUNDARY_ATTR}], [${BOUNDARY_LAYOUT_ATTR}]`).forEach((element) => {
    element.removeAttribute(BOUNDARY_ATTR);
    element.removeAttribute(BOUNDARY_LAYOUT_ATTR);
  });
}

/**
 * Mark semantic groups like sections, navs, and panels.
 */
function annotateBoundaryGroups() {
  const seen = new WeakSet();

  for (const selector of BOUNDARY_GROUP_SELECTORS) {
    document.querySelectorAll(selector).forEach((element) => {
      if (seen.has(element)) return;
      if (!isBoundaryCandidate(element, 'group')) return;

      markBoundary(element, 'group');
      seen.add(element);
    });
  }
}

/**
 * Mark explicit card/listitem-like surfaces.
 */
function annotateBoundaryItems() {
  const seen = new WeakSet();

  for (const selector of BOUNDARY_ITEM_SELECTORS) {
    document.querySelectorAll(selector).forEach((element) => {
      if (seen.has(element)) return;
      if (!isBoundaryCandidate(element, 'item')) return;
      if (hasItemBoundaryAncestor(element)) return;

      markBoundary(element, 'item');
      seen.add(element);
    });
  }
}

/**
 * Detect card-like children inside grid/flex/list containers, even when sites
 * use anonymous divs instead of semantic roles.
 */
function annotateLayoutChildren() {
  const seen = new WeakSet();

  for (const selector of BOUNDARY_LAYOUT_SELECTORS) {
    document.querySelectorAll(selector).forEach((container) => {
      if (!isBoundaryCandidate(container, 'group')) return;
      if (container.closest('header, nav, [role="navigation"], [role="toolbar"], [role="tablist"]')) return;

      const style = window.getComputedStyle(container);
      const usesLayout = isBoundaryLayoutContainer(container, style);
      const directChildren = Array.from(container.children)
        .filter((child) => isBoundaryCandidate(child, 'item'));

      if (!usesLayout || directChildren.length < 2 || directChildren.length > BOUNDARY_LIMITS.MAX_CHILDREN) {
        return;
      }

      container.setAttribute(BOUNDARY_LAYOUT_ATTR, 'true');

      directChildren.forEach((child) => {
        if (seen.has(child)) return;
        if (hasItemBoundaryAncestor(child)) return;

        markBoundary(child, 'item');
        seen.add(child);
      });
    });
  }
}

/**
 * Decide whether an element is a visible candidate for group/item boundaries.
 *
 * @param {Element} element - DOM element to inspect.
 * @param {'group'|'item'} type - Boundary role.
 * @returns {boolean} True when the element is visually significant.
 */
function isBoundaryCandidate(element, type) {
  if (!element || element.nodeType !== Node.ELEMENT_NODE) return false;
  if (element === document.body || element === document.documentElement) return false;
  if (element.hasAttribute('data-glide-removed') || element.hasAttribute('data-glide-guardian-blocked')) {
    return false;
  }

  if (window.GlideDOMAnalyzer?.isElementVisibleForAnalysis) {
    if (!window.GlideDOMAnalyzer.isElementVisibleForAnalysis(element)) return false;
  } else {
    const fallbackStyle = window.getComputedStyle(element);
    if (fallbackStyle.display === 'none' || fallbackStyle.visibility === 'hidden') return false;
  }

  const style = window.getComputedStyle(element);
  if (style.display === 'inline' || style.display === 'contents') return false;

  const rect = element.getBoundingClientRect();
  const minWidth = type === 'group' ? BOUNDARY_LIMITS.GROUP_WIDTH : BOUNDARY_LIMITS.ITEM_WIDTH;
  const minHeight = type === 'group' ? BOUNDARY_LIMITS.GROUP_HEIGHT : BOUNDARY_LIMITS.ITEM_HEIGHT;

  if (rect.width < minWidth || rect.height < minHeight) return false;
  if (rect.bottom < 0 || rect.right < 0) return false;
  if (type === 'group' && (isCompactUiSurface(element) || isControlHeavyContainer(element)) && !looksLikeContentSection(element, rect)) {
    return false;
  }
  if (type === 'item' && (isCompactUiSurface(element) || isControlHeavyContainer(element)) && !looksLikeCardSurface(element, rect)) {
    return false;
  }

  return true;
}

/**
 * Check whether a container already behaves like a multi-item layout.
 *
 * @param {Element} container - Candidate layout container.
 * @param {CSSStyleDeclaration} style - Computed style for the container.
 * @returns {boolean} True when direct children should receive boundaries.
 */
function isBoundaryLayoutContainer(container, style) {
  const display = style.display;
  if (display === 'grid' || display === 'inline-grid' || display === 'flex' || display === 'inline-flex') {
    return true;
  }

  const role = container.getAttribute('role') || '';
  if (['list', 'grid', 'tree', 'feed', 'rowgroup'].includes(role)) {
    return true;
  }

  const identifier = `${container.className || ''} ${container.id || ''}`.toLowerCase();
  return ['grid', 'list', 'cards', 'tiles'].some((token) => identifier.includes(token));
}

/**
 * Detect tight toolbar/sidebar/filter chrome that should stay visually light.
 *
 * @param {Element} element - Candidate element.
 * @returns {boolean} True when the element is compact UI chrome.
 */
function isCompactUiSurface(element) {
  return COMPACT_UI_SELECTORS.some((selector) => element.matches(selector) || element.closest(selector));
}

/**
 * Detect containers that are mostly navigation, filters, or control clusters.
 *
 * @param {Element} element - Candidate element.
 * @returns {boolean} True when the element mostly contains compact controls.
 */
function isControlHeavyContainer(element) {
  const interactiveCount = element.querySelectorAll(
    'button, a, input, select, textarea, summary, [role="button"], [role="menuitem"], [role="tab"], [role="option"], [role="link"]'
  ).length;
  if (interactiveCount < 4) return false;

  const contentSignalCount = element.querySelectorAll(
    'p, article, [role="article"], img, video, canvas, svg, h1, h2, h3, h4, h5, h6'
  ).length;
  const textLength = (element.innerText || '').trim().length;

  return contentSignalCount === 0 && textLength < 260;
}

/**
 * Preserve group boundaries for larger content sections while skipping chrome.
 *
 * @param {Element} element - Candidate group element.
 * @param {DOMRect} rect - Bounding box.
 * @returns {boolean} True when the element behaves like a real content region.
 */
function looksLikeContentSection(element, rect) {
  const identifier = `${element.className || ''} ${element.id || ''}`.toLowerCase();
  if (['content', 'section', 'article', 'results', 'cards', 'tiles'].some((token) => identifier.includes(token))) {
    return true;
  }

  const contentSignalCount = element.querySelectorAll(
    'p, article, [role="article"], img, video, canvas, svg, h1, h2, h3, h4, h5, h6'
  ).length;

  return rect.width >= 260 && rect.height >= 120 && contentSignalCount >= 2;
}

/**
 * Preserve boundaries for true card/tile surfaces even inside app layouts.
 *
 * @param {Element} element - Candidate item.
 * @param {DOMRect} rect - Bounding box.
 * @returns {boolean} True when the element looks like a content card.
 */
function looksLikeCardSurface(element, rect) {
  const identifier = `${element.className || ''} ${element.id || ''}`.toLowerCase();
  if (['card', 'tile', 'panel', 'widget', 'module'].some((token) => identifier.includes(token))) {
    return true;
  }

  const role = element.getAttribute('role') || '';
  if (['row', 'listitem', 'treeitem', 'article'].includes(role)) {
    return true;
  }

  return rect.width >= 180 && rect.height >= 96;
}

/**
 * Avoid drawing nested item borders inside another already-marked item.
 *
 * @param {Element} element - Candidate item element.
 * @returns {boolean} True when an ancestor already has item treatment.
 */
function hasItemBoundaryAncestor(element) {
  return element.parentElement?.closest?.(`[${BOUNDARY_ATTR}="item"]`) !== null;
}

/**
 * Assign a boundary role to an element.
 *
 * @param {Element} element - Target DOM element.
 * @param {'group'|'item'} type - Boundary role.
 */
function markBoundary(element, type) {
  const current = element.getAttribute(BOUNDARY_ATTR);
  if (current === 'item') return;
  if (current === 'group' && type === 'group') return;

  element.setAttribute(BOUNDARY_ATTR, type);
}


// Export for use by other content scripts
window.GlideVisualAgent = {
  applyVisualAgent,
  removeProfileCSS,
  getActiveProfile,
  isProfileActive,
  refreshBoundaryHints,
  PROFILE_CONFIG,
  VALID_PROFILES,
};
