'use strict';

/**
 * Glide — Cognitive Accessibility Engine
 * Guardian Agent: MutationObserver-based dynamic distraction blocker.
 *
 * Monitors the DOM for dynamically injected distraction elements
 * (ads that reload, popups, modals, etc.) and blocks them in real-time.
 * Shows a running counter of blocked elements.
 *
 * Sources:
 *   - COGA Objective 5 — prevent new distractions
 *   - Research paper: dynamic content management
 */

// ---------------------------------------------------------------------------
// Named constants
// ---------------------------------------------------------------------------

/**
 * Data attribute marking elements blocked by guardian.
 * @type {string}
 */
const GUARDIAN_BLOCKED_ATTR = 'data-glide-guardian-blocked';

/**
 * Maximum subtree depth to observe.
 * @type {number}
 */
const MAX_OBSERVE_DEPTH = 8;


// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

/** @type {MutationObserver|null} Active mutation observer. */
let observer = null;

/** @type {number} Total elements blocked by guardian. */
let blockedCount = 0;

/** @type {string|null} Active profile for guardian decisions. */
let guardianProfile = null;

/** @type {boolean} Whether guardian is active. */
let guardianActive = false;


// ---------------------------------------------------------------------------
// Core guardian agent
// ---------------------------------------------------------------------------

/**
 * Start the guardian agent to monitor for dynamic distractions.
 *
 * Uses MutationObserver to watch for new DOM nodes that match
 * distraction selectors, automatically hiding them.
 *
 * @param {string} profile - Active cognitive profile.
 * @returns {{active: boolean}} Whether guardian started successfully.
 */
function startGuardian(profile) {
  try {
    if (guardianActive) {
      stopGuardian();
    }

    guardianProfile = profile;
    blockedCount = 0;

    const selectors = window.GlideDOMAnalyzer?.REMOVAL_SELECTORS ?? [];

    observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        if (mutation.type === 'childList') {
          for (const node of mutation.addedNodes) {
            if (node.nodeType !== Node.ELEMENT_NODE) continue;

            // Check the added node itself
            checkAndBlock(node, selectors);

            // Check descendants of the added node
            if (node.querySelectorAll) {
              try {
                for (const selector of selectors) {
                  try {
                    const matches = node.querySelectorAll(selector);
                    for (const match of matches) {
                      blockElement(match);
                    }
                  } catch (e) {
                    // Invalid selector — skip
                  }
                }
              } catch (e) {
                // querySelectorAll not available
              }
            }
          }
        }

        // Also check attribute changes that might reveal hidden ads
        if (mutation.type === 'attributes') {
          const target = mutation.target;
          if (target.nodeType === Node.ELEMENT_NODE) {
            checkAndBlock(target, selectors);
          }
        }
      }
    });

    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['class', 'id', 'style', 'data-ad', 'data-advertisement'],
    });

    guardianActive = true;
    console.log(`[Glide Guardian] Started — monitoring for dynamic distractions`);

    return { active: true };

  } catch (error) {
    console.error('[Glide Guardian] Start failed:', error);
    return { active: false };
  }
}


/**
 * Stop the guardian agent.
 */
function stopGuardian() {
  try {
    if (observer) {
      observer.disconnect();
      observer = null;
    }

    guardianActive = false;
    guardianProfile = null;
    console.log(`[Glide Guardian] Stopped — blocked ${blockedCount} elements total`);

  } catch (error) {
    console.error('[Glide Guardian] Stop failed:', error);
  }
}


/**
 * Check if an element matches any distraction selector and block it.
 *
 * @param {Element} element - Element to check.
 * @param {Array<string>} selectors - Distraction selectors.
 */
function checkAndBlock(element, selectors) {
  try {
    // Skip if already blocked
    if (element.hasAttribute(GUARDIAN_BLOCKED_ATTR)) return;

    // Skip site header logos — Law #8
    if (window.GlideLayoutAgent?.isSiteHeaderLogo?.(element)) return;

    for (const selector of selectors) {
      try {
        if (element.matches(selector)) {
          blockElement(element);
          return;
        }
      } catch (e) {
        // Invalid selector — skip
      }
    }
  } catch (error) {
    // Element may not support matches — skip
  }
}


/**
 * Block (hide) a single distraction element.
 *
 * @param {Element} element - Element to block.
 */
function blockElement(element) {
  try {
    if (element.hasAttribute(GUARDIAN_BLOCKED_ATTR)) return;

    // Skip header logos
    if (window.GlideLayoutAgent?.isSiteHeaderLogo?.(element)) return;

    element.style.setProperty('display', 'none', 'important');
    element.setAttribute(GUARDIAN_BLOCKED_ATTR, 'true');
    blockedCount++;

    console.log(`[Glide Guardian] Blocked: ${element.tagName}.${element.className} (#${blockedCount})`);

    // Notify popup of updated count
    try {
      chrome.runtime.sendMessage({
        type: 'GUARDIAN_UPDATE',
        blockedCount,
      }).catch(() => {}); // Popup may not be open
    } catch (e) {
      // Ignore
    }

  } catch (error) {
    console.warn('[Glide Guardian] Block failed:', error);
  }
}


/**
 * Get the current blocked element count.
 *
 * @returns {number} Number of blocked elements.
 */
function getBlockedCount() {
  return blockedCount;
}


/**
 * Check if guardian is currently active.
 *
 * @returns {boolean} True if guardian is monitoring.
 */
function isGuardianActive() {
  return guardianActive;
}


// Export
window.GlideGuardianAgent = {
  startGuardian,
  stopGuardian,
  getBlockedCount,
  isGuardianActive,
};
