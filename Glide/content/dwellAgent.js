'use strict';

/**
 * Glide — Cognitive Accessibility Engine
 * Dwell Agent: Monitors cursor hover time on paragraphs.
 *
 * If the user hovers over the same paragraph 3+ times (re-visits),
 * the paragraph is automatically simplified via AI — indicating the user
 * is re-reading because the content is hard to understand.
 *
 * This is a novel, zero-extra-cost AI signal: the cursor IS the proxy
 * for comprehension difficulty.
 *
 * Sources:
 *   - W3C COGA Objective 3 — Clear Language
 *   - Research paper: cursor dwell as reading comprehension proxy
 */

const DWELL_ATTR = 'data-glide-dwell';
const DWELL_STYLE_ID = 'glide-dwell-styles';
const DWELL_HOVER_THRESHOLD = 3;   // re-hovers before auto-simplify
const DWELL_MIN_MS = 800;          // minimum time on paragraph to count as a hover

let dwellActive = false;
let dwellProfile = 'adhd';

/** @type {Map<Element, {count: number, enterTime: number, simplified: boolean}>} */
const dwellMap = new Map();

let dwellEnterTimer = null;
let dwellCurrentEl = null;


/**
 * Start monitoring paragraph hover dwell time.
 *
 * @param {string} profile - Active cognitive profile.
 */
function applyDwellAgent(profile) {
  if (dwellActive) removeDwellAgent();
  dwellProfile = profile;
  dwellActive = true;
  injectDwellStyles();

  document.addEventListener('mouseover', handleDwellOver, { passive: true });
  document.addEventListener('mouseout',  handleDwellOut,  { passive: true });

  console.log('[Glide Dwell] Monitoring paragraph hover — 3 re-reads triggers AI simplify');
}


/**
 * Stop dwell monitoring and clean up.
 */
function removeDwellAgent() {
  document.removeEventListener('mouseover', handleDwellOver);
  document.removeEventListener('mouseout',  handleDwellOut);

  if (dwellEnterTimer) { clearTimeout(dwellEnterTimer); dwellEnterTimer = null; }

  // Remove dwell indicators
  document.querySelectorAll(`[${DWELL_ATTR}]`).forEach(el => {
    el.removeAttribute(DWELL_ATTR);
    el.style.removeProperty('--glide-dwell-progress');
  });
  dwellMap.clear();
  dwellCurrentEl = null;
  dwellActive = false;
  document.getElementById(DWELL_STYLE_ID)?.remove();
}


function handleDwellOver(event) {
  const p = event.target?.closest('p');
  if (!p || p === dwellCurrentEl) return;

  // Don't track already-simplified paragraphs
  const state = dwellMap.get(p) || { count: 0, enterTime: 0, simplified: false };
  if (state.simplified) return;

  dwellCurrentEl = p;

  // Start timer — only count if the user stays for DWELL_MIN_MS
  if (dwellEnterTimer) clearTimeout(dwellEnterTimer);
  dwellEnterTimer = setTimeout(() => {
    const s = dwellMap.get(p) || { count: 0, simplified: false };
    if (s.simplified) return;

    s.count++;
    dwellMap.set(p, s);

    // Update visual indicator
    p.setAttribute(DWELL_ATTR, String(s.count));

    if (s.count >= DWELL_HOVER_THRESHOLD) {
      // Auto-simplify
      s.simplified = true; // prevent double-firing
      dwellMap.set(p, s);
      simplifyDwellParagraph(p);
    }
  }, DWELL_MIN_MS);
}


function handleDwellOut(event) {
  if (event.target?.closest('p') !== dwellCurrentEl) return;
  if (dwellEnterTimer) { clearTimeout(dwellEnterTimer); dwellEnterTimer = null; }
  dwellCurrentEl = null;
}


/**
 * Send paragraph to AI for simplification and replace inline.
 *
 * @param {HTMLParagraphElement} p
 */
async function simplifyDwellParagraph(p) {
  const originalText = p.getAttribute('data-glide-dwell-original') || p.textContent?.trim() || '';
  if (!originalText || originalText.length < 30) return;

  p.setAttribute('data-glide-dwell-original', originalText);
  p.removeAttribute(DWELL_ATTR);

  // Show loading indicator
  const loader = document.createElement('span');
  loader.className = 'glide-dwell-loader';
  loader.textContent = ' simplifying…';
  p.appendChild(loader);

  try {
    const response = await chrome.runtime.sendMessage({
      type: 'SIMPLIFY',
      text: originalText.slice(0, 1500),
      profile: dwellProfile,
      force: true,  // Always simplify — re-reading 3× is the accessibility signal
    });

    loader.remove();
    const result = response?.result;

    if (!result?.was_simplified || !result.simplified_text) {
      showDwellFeedback(p, 'AI offline — try later');
      return;
    }

    // Don't show "simplified" if the text didn't actually change
    if (result.simplified_text.trim() === originalText.trim()) {
      showDwellFeedback(p, 'AI offline — try later');
      return;
    }

    // Replace text, keep original accessible on hover
    p.textContent = result.simplified_text;
    p.setAttribute(DWELL_ATTR, 'simplified');
    p.setAttribute('title', `Original: ${originalText.slice(0, 200)}`);

    const badge = document.createElement('span');
    badge.className = 'glide-dwell-badge';
    badge.textContent = 'Auto-simplified (hover for original)';
    p.appendChild(badge);

  } catch (err) {
    loader.remove();
    showDwellFeedback(p, 'AI offline — try later');
    console.warn('[Glide Dwell] Simplify failed:', err);
  }
}


/**
 * Show a brief auto-dismissing feedback label on the paragraph.
 *
 * @param {HTMLParagraphElement} p
 * @param {string} message
 */
function showDwellFeedback(p, message) {
  p.setAttribute(DWELL_ATTR, 'done');
  const feedback = document.createElement('span');
  feedback.className = 'glide-dwell-feedback';
  feedback.textContent = ` ${message}`;
  p.appendChild(feedback);
  setTimeout(() => {
    feedback.remove();
    p.removeAttribute(DWELL_ATTR);
    // Reset hover count so user can re-trigger if needed
    const state = dwellMap.get(p);
    if (state) { state.count = 0; state.simplified = false; dwellMap.set(p, state); }
  }, 3000);
}


function injectDwellStyles() {
  document.getElementById(DWELL_STYLE_ID)?.remove();
  const style = document.createElement('style');
  style.id = DWELL_STYLE_ID;
  style.textContent = `
    [data-glide-dwell="1"] { border-left: 2px solid rgba(79, 112, 255, 0.2) !important; padding-left: 10px !important; }
    [data-glide-dwell="2"] { border-left: 2px solid rgba(79, 112, 255, 0.4) !important; padding-left: 10px !important; }
    [data-glide-dwell="3"],
    [data-glide-dwell="simplified"] {
      border-left: 2px solid #4f70ff !important;
      padding-left: 10px !important;
      background: rgba(79, 112, 255, 0.03) !important;
      border-radius: 2px !important;
    }
    .glide-dwell-badge {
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
    .glide-dwell-loader {
      font-size: 10px !important;
      color: #646473 !important;
      font-weight: 600 !important;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      margin-left: 8px !important;
    }
    .glide-dwell-feedback {
      font-size: 10px !important;
      color: #10b981 !important;
      font-weight: 600 !important;
      opacity: 1 !important;
      transition: opacity 0.5s ease 2s !important;
    }
    .glide-dwell-feedback.glide-dwell-feedback--fade {
      opacity: 0 !important;
    }
  `;
  document.head.appendChild(style);
}


window.GlideDwellAgent = {
  applyDwellAgent,
  removeDwellAgent,
};
