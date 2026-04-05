'use strict';

/**
 * Glide — Cognitive Accessibility Engine
 * Tooltip Agent: Jargon hover tooltips implementing COGA Objective 7.
 *
 * Finds jargon words identified by the NLP engine and wraps them
 * with hover tooltips showing plain-English definitions.
 *
 * Sources:
 *   - W3C COGA Objective 7 — provide help and support
 *   - Research paper: jargon explanation for cognitive accessibility
 */

// ---------------------------------------------------------------------------
// Named constants
// ---------------------------------------------------------------------------

/**
 * CSS class for jargon-highlighted words.
 * @type {string}
 */
const TOOLTIP_WORD_CLASS = 'glide-jargon-word';

/**
 * CSS class for tooltip popups.
 * @type {string}
 */
const TOOLTIP_POPUP_CLASS = 'glide-jargon-tooltip';

/**
 * ID for tooltip styles.
 * @type {string}
 */
const TOOLTIP_STYLE_ID = 'glide-tooltip-styles';

/**
 * Simple jargon-to-plain-English dictionary.
 * A subset for demonstration; the full lexicon would be loaded from backend.
 * @type {Readonly<Object<string, string>>}
 */
const JARGON_DEFINITIONS = Object.freeze({
  // Medical
  acute: 'sudden and severe',
  chronic: 'long-lasting',
  diagnosis: 'finding out what illness a person has',
  prognosis: 'likely outcome of an illness',
  symptom: 'sign of illness',
  benign: 'not harmful or cancerous',
  malignant: 'harmful or cancerous',
  inflammation: 'swelling and redness',
  hypertension: 'high blood pressure',
  cardiovascular: 'relating to the heart and blood vessels',
  therapeutic: 'relating to treatment',
  anesthesia: 'medicine that stops pain during surgery',
  antibody: 'protein that fights infection',
  pathogen: 'germ that causes disease',
  hemorrhage: 'heavy bleeding',
  trauma: 'serious injury',
  syndrome: 'group of symptoms that occur together',

  // Legal
  adjudicate: 'to make a legal decision',
  affidavit: 'written statement sworn to be true',
  allegation: 'claim that someone did something wrong',
  arbitration: 'settling a dispute outside of court',
  compliance: 'following rules or laws',
  jurisdiction: 'area where a court has authority',
  liability: 'legal responsibility',
  litigation: 'the process of taking legal action',
  negligence: 'failure to take proper care',
  plaintiff: 'person who brings a case to court',
  statute: 'written law',
  verdict: 'decision by a jury or judge',
  indictment: 'formal charge of a crime',
  subpoena: 'order to appear in court',

  // Technology
  algorithm: 'step-by-step instructions for solving a problem',
  api: 'way for programs to talk to each other',
  authentication: 'proving who you are',
  bandwidth: 'how much data can be sent at once',
  cache: 'stored copy of data for quick access',
  configuration: 'settings for how something works',
  database: 'organized collection of information',
  deployment: 'making software available to use',
  encryption: 'scrambling data to keep it secret',
  framework: 'basic structure used to build something',
  infrastructure: 'basic systems needed to run something',
  latency: 'delay or wait time',
  middleware: 'software that connects different programs',
  optimization: 'making something work better or faster',
  protocol: 'set of rules for how data is sent',
  repository: 'storage place for code or data',
  scalability: 'ability to handle more work',
  vulnerability: 'weakness that could be exploited',
});


// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

/** @type {boolean} Whether tooltips are active. */
let tooltipsActive = false;

/** @type {Array<{original: Text, wrapper: Element}>} Wrapped text nodes for undo. */
let wrappedNodes = [];


// ---------------------------------------------------------------------------
// Core tooltip agent
// ---------------------------------------------------------------------------

/**
 * Apply jargon tooltips to the page, with AI-generated definitions for
 * NLP-detected words that are not in the static dictionary.
 *
 * Finds jargon words in visible text and wraps them with tooltip elements.
 * COGA Objective 7 — provide help and support.
 *
 * @param {Array<string>} jargonWords - List of jargon words from NLP report.
 * @param {string} [profile] - Active cognitive profile for AI definition tuning.
 * @returns {Promise<{wrapped: number}>} Number of words wrapped with tooltips.
 */
async function applyTooltips(jargonWords = [], profile = 'adhd') {
  try {
    if (tooltipsActive) removeTooltips();

    injectTooltipStyles();

    // Find NLP jargon words NOT in the static dictionary — request AI definitions
    const aiDefinitions = {};
    const unknownJargon = jargonWords
      .map(w => w.toLowerCase())
      .filter(w => w.length > 3 && !JARGON_DEFINITIONS[w]);

    if (unknownJargon.length > 0) {
      try {
        const response = await chrome.runtime.sendMessage({
          type: 'JARGON_EXPLAIN',
          words: unknownJargon.slice(0, 15),
          profile,
          context: '',
        });
        if (response?.result?.definitions) {
          Object.assign(aiDefinitions, response.result.definitions);
        }
      } catch (_) {
        // Silently fall back to static dictionary only
      }
    }

    // Merged definitions: static dict + AI-generated
    const mergedDefinitions = { ...JARGON_DEFINITIONS, ...aiDefinitions };

    // Build search set from both NLP-detected jargon and our dictionary
    const searchWords = new Set([
      ...jargonWords.map(w => w.toLowerCase()),
      ...Object.keys(mergedDefinitions),
    ]);

    let wrapped = 0;

    // Walk text nodes
    const walker = document.createTreeWalker(
      document.body,
      NodeFilter.SHOW_TEXT,
      {
        acceptNode(node) {
          const parent = node.parentElement;
          if (!parent) return NodeFilter.FILTER_REJECT;

          const tag = parent.tagName?.toLowerCase();
          if (['script', 'style', 'noscript', 'code', 'pre', 'textarea', 'input'].includes(tag)) {
            return NodeFilter.FILTER_REJECT;
          }
          if (parent.classList?.contains(TOOLTIP_WORD_CLASS)) {
            return NodeFilter.FILTER_REJECT;
          }

          const text = node.textContent?.trim();
          if (!text || text.length < 3) return NodeFilter.FILTER_REJECT;

          return NodeFilter.FILTER_ACCEPT;
        },
      }
    );

    const textNodes = [];
    let node;
    while ((node = walker.nextNode())) {
      textNodes.push(node);
    }

    // Process text nodes (limit to first 200 for performance)
    const maxNodes = Math.min(textNodes.length, 200);

    for (let i = 0; i < maxNodes; i++) {
      const textNode = textNodes[i];
      const text = textNode.textContent;
      if (!text) continue;

      // Find jargon words in this text node
      const words = text.split(/(\s+)/);
      let hasJargon = false;

      for (const word of words) {
        const cleaned = word.toLowerCase().replace(/[^a-z]/g, '');
        if (searchWords.has(cleaned)) {
          hasJargon = true;
          break;
        }
      }

      if (!hasJargon) continue;

      // Replace text node with spans for jargon words
      const fragment = document.createDocumentFragment();

      for (const word of words) {
        const cleaned = word.toLowerCase().replace(/[^a-z]/g, '');

        if (searchWords.has(cleaned) && mergedDefinitions[cleaned]) {
          const span = document.createElement('span');
          span.className = TOOLTIP_WORD_CLASS;
          span.textContent = word;
          span.setAttribute('data-glide-definition', mergedDefinitions[cleaned]);
          // Mark AI-sourced definitions with a subtle badge
          if (aiDefinitions[cleaned]) span.setAttribute('data-glide-ai-def', 'true');
          span.setAttribute('tabindex', '0');
          span.setAttribute('role', 'term');
          span.setAttribute('aria-label', `${word}: ${JARGON_DEFINITIONS[cleaned]}`);
          fragment.appendChild(span);
          wrapped++;
        } else {
          fragment.appendChild(document.createTextNode(word));
        }
      }

      const parent = textNode.parentNode;
      if (parent) {
        wrappedNodes.push({ original: textNode, wrapper: fragment });
        parent.replaceChild(fragment, textNode);
      }
    }

    // Add hover event delegation
    document.body.addEventListener('mouseover', handleTooltipHover);
    document.body.addEventListener('mouseout', handleTooltipHide);

    tooltipsActive = true;
    console.log(`[Glide Tooltip] Wrapped ${wrapped} jargon words`);
    return { wrapped };

  } catch (error) {
    console.error('[Glide Tooltip] Apply failed:', error);
    return { wrapped: 0 };
  }
}


/**
 * Handle mouseover on jargon words — show tooltip.
 *
 * @param {MouseEvent} event - Mouse event.
 */
function handleTooltipHover(event) {
  const target = event.target;
  if (!target?.classList?.contains(TOOLTIP_WORD_CLASS)) return;

  // Remove any existing tooltip
  const existing = document.querySelector(`.${TOOLTIP_POPUP_CLASS}`);
  if (existing) existing.remove();

  const definition = target.getAttribute('data-glide-definition');
  if (!definition) return;

  const tooltip = document.createElement('div');
  tooltip.className = TOOLTIP_POPUP_CLASS;
  tooltip.textContent = definition;

  // Position tooltip above the word
  const rect = target.getBoundingClientRect();
  tooltip.style.top = `${rect.top + window.scrollY - 36}px`;
  tooltip.style.left = `${rect.left + window.scrollX + (rect.width / 2)}px`;

  document.body.appendChild(tooltip);
}


/**
 * Handle mouseout on jargon words — hide tooltip.
 *
 * @param {MouseEvent} event - Mouse event.
 */
function handleTooltipHide(event) {
  const target = event.target;
  if (!target?.classList?.contains(TOOLTIP_WORD_CLASS)) return;

  const tooltip = document.querySelector(`.${TOOLTIP_POPUP_CLASS}`);
  if (tooltip) tooltip.remove();
}


/**
 * Remove all tooltips from the page.
 */
function removeTooltips() {
  try {
    // Remove event listeners
    document.body.removeEventListener('mouseover', handleTooltipHover);
    document.body.removeEventListener('mouseout', handleTooltipHide);

    // Remove tooltip popups
    const tooltips = document.querySelectorAll(`.${TOOLTIP_POPUP_CLASS}`);
    for (const t of tooltips) t.remove();

    // Remove jargon word wrapping (can't fully undo text node replacement,
    // but we can remove the special styling)
    const jargonSpans = document.querySelectorAll(`.${TOOLTIP_WORD_CLASS}`);
    for (const span of jargonSpans) {
      span.classList.remove(TOOLTIP_WORD_CLASS);
      span.removeAttribute('data-glide-definition');
      span.removeAttribute('tabindex');
      span.removeAttribute('role');
      span.removeAttribute('aria-label');
    }

    wrappedNodes = [];

    // Remove styles
    const style = document.getElementById(TOOLTIP_STYLE_ID);
    if (style) style.remove();

    tooltipsActive = false;
    console.log('[Glide Tooltip] Removed');

  } catch (error) {
    console.error('[Glide Tooltip] Remove failed:', error);
  }
}


/**
 * Inject CSS styles for tooltips.
 */
function injectTooltipStyles() {
  const existing = document.getElementById(TOOLTIP_STYLE_ID);
  if (existing) existing.remove();

  const style = document.createElement('style');
  style.id = TOOLTIP_STYLE_ID;
  style.textContent = `
    .${TOOLTIP_WORD_CLASS} {
      border-bottom: 2px dotted #8AA77B !important; /* Matcha Green — research paper */
      cursor: help !important;
      position: relative !important;
      transition: background-color 0.2s ease !important;
    }

    .${TOOLTIP_WORD_CLASS}:hover {
      background-color: rgba(138, 167, 123, 0.15) !important; /* Matcha Green subtle */
    }

    .${TOOLTIP_POPUP_CLASS} {
      position: absolute;
      z-index: 99999;
      background: #121212; /* Onyx */
      color: #FEFCF6; /* Cloud White */
      padding: 6px 12px;
      border-radius: 6px;
      font-size: 12px;
      font-family: 'Inter', system-ui, sans-serif;
      line-height: 1.5;
      max-width: 250px;
      transform: translateX(-50%);
      box-shadow: 0 4px 16px rgba(0, 0, 0, 0.3);
      pointer-events: none;
      animation: glide-tooltip-fade 0.2s ease;
      white-space: normal;
      word-wrap: break-word;
    }

    .${TOOLTIP_POPUP_CLASS}::after {
      content: '';
      position: absolute;
      bottom: -6px;
      left: 50%;
      transform: translateX(-50%);
      border-left: 6px solid transparent;
      border-right: 6px solid transparent;
      border-top: 6px solid #121212;
    }

    @keyframes glide-tooltip-fade {
      from { opacity: 0; transform: translateX(-50%) translateY(4px); }
      to { opacity: 1; transform: translateX(-50%) translateY(0); }
    }
  `;

  document.head.appendChild(style);
}


// Export
window.GlideTooltipAgent = {
  applyTooltips,
  removeTooltips,
  JARGON_DEFINITIONS,
};
