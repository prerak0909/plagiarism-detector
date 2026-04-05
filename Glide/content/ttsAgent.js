'use strict';

/**
 * Glide — Cognitive Accessibility Engine
 * TTS Agent: Text-to-speech with word-level highlighting.
 *
 * Uses the Web SpeechSynthesis API to read page content aloud
 * while highlighting each word as it's spoken.
 *
 * Sources:
 *   - W3C COGA Objective 4 — help users navigate
 *   - Research paper: multi-modal content delivery
 */

// ---------------------------------------------------------------------------
// Named constants
// ---------------------------------------------------------------------------

/**
 * CSS class for the currently spoken word highlight.
 * @type {string}
 */
const TTS_HIGHLIGHT_CLASS = 'glide-tts-highlight';

/**
 * CSS class for the currently reading paragraph.
 * @type {string}
 */
const TTS_ACTIVE_PARA_CLASS = 'glide-tts-active-paragraph';

/**
 * ID for TTS styles.
 * @type {string}
 */
const TTS_STYLE_ID = 'glide-tts-styles';

/**
 * Speech rate (0.5 = slow, 1.0 = normal, 2.0 = fast).
 * Slightly slower for accessibility.
 * @type {number}
 */
const SPEECH_RATE = 0.9;

/**
 * Speech pitch.
 * @type {number}
 */
const SPEECH_PITCH = 1.0;


// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

/** @type {boolean} Whether TTS is currently active. */
let ttsActive = false;

/** @type {SpeechSynthesisUtterance|null} Current utterance. */
let currentUtterance = null;

/** @type {Array<Element>} Paragraphs to read through. */
let readQueue = [];

/** @type {number} Current index in the read queue. */
let currentIndex = 0;

/** @type {Element|null} Currently speaking word element. */
let currentWordElement = null;


// ---------------------------------------------------------------------------
// Core TTS agent
// ---------------------------------------------------------------------------

/**
 * Start reading the page content aloud with word highlighting.
 *
 * Reads paragraphs sequentially, highlighting each word as it's spoken.
 */
function startReading() {
  try {
    if (!('speechSynthesis' in window)) {
      console.warn('[Glide TTS] SpeechSynthesis not supported');
      return;
    }

    if (ttsActive) {
      stopReading();
    }

    injectTTSStyles();

    // Build read queue from visible paragraphs
    readQueue = Array.from(document.querySelectorAll('p, h1, h2, h3, h4, h5, h6'))
      .filter(el => {
        const text = el.textContent?.trim();
        if (!text || text.length < 10) return false;

        const style = window.getComputedStyle(el);
        if (style.display === 'none' || style.visibility === 'hidden') return false;

        return true;
      });

    if (readQueue.length === 0) {
      console.log('[Glide TTS] No readable content found');
      return;
    }

    currentIndex = 0;
    ttsActive = true;

    console.log(`[Glide TTS] Starting — ${readQueue.length} elements to read`);
    readNext();

  } catch (error) {
    console.error('[Glide TTS] Start failed:', error);
  }
}


/**
 * Stop reading and remove all highlights.
 */
function stopReading() {
  try {
    window.speechSynthesis?.cancel();

    // Remove highlights
    removeHighlights();

    // Remove styles
    const style = document.getElementById(TTS_STYLE_ID);
    if (style) style.remove();

    currentUtterance = null;
    readQueue = [];
    currentIndex = 0;
    ttsActive = false;
    currentWordElement = null;

    console.log('[Glide TTS] Stopped');

  } catch (error) {
    console.error('[Glide TTS] Stop failed:', error);
  }
}


/**
 * Pause or resume reading.
 *
 * @returns {boolean} True if now playing, false if paused.
 */
function togglePause() {
  try {
    if (!ttsActive) return false;

    if (window.speechSynthesis.paused) {
      window.speechSynthesis.resume();
      return true;
    } else {
      window.speechSynthesis.pause();
      return false;
    }
  } catch (error) {
    console.error('[Glide TTS] Toggle pause failed:', error);
    return false;
  }
}


/**
 * Read the next element in the queue.
 */
function readNext() {
  try {
    if (!ttsActive || currentIndex >= readQueue.length) {
      // Finished reading all content
      stopReading();
      return;
    }

    const element = readQueue[currentIndex];
    const text = element.textContent?.trim();

    if (!text) {
      currentIndex++;
      readNext();
      return;
    }

    // Highlight current paragraph
    removeHighlights();
    element.classList.add(TTS_ACTIVE_PARA_CLASS);

    // Scroll into view smoothly
    element.scrollIntoView({ behavior: 'smooth', block: 'center' });

    // Create utterance
    currentUtterance = new SpeechSynthesisUtterance(text);
    currentUtterance.rate = SPEECH_RATE;
    currentUtterance.pitch = SPEECH_PITCH;
    currentUtterance.lang = 'en-US';

    // Word boundary handler for word-level highlighting
    currentUtterance.onboundary = (event) => {
      if (event.name === 'word') {
        highlightWord(element, event.charIndex, event.charLength || 0);
      }
    };

    // Move to next element when done
    currentUtterance.onend = () => {
      currentIndex++;
      readNext();
    };

    // Handle errors
    currentUtterance.onerror = (event) => {
      if (event.error !== 'canceled') {
        console.warn('[Glide TTS] Utterance error:', event.error);
      }
      currentIndex++;
      if (ttsActive) readNext();
    };

    window.speechSynthesis.speak(currentUtterance);

  } catch (error) {
    console.error('[Glide TTS] Read next failed:', error);
    currentIndex++;
    if (ttsActive) readNext();
  }
}


/**
 * Highlight a specific word within an element using a floating overlay.
 *
 * Uses the Range API + getBoundingClientRect to position a fixed-position
 * highlight div over the exact word being spoken. This avoids DOM mutation
 * and works with all element types.
 *
 * @param {Element} element - The element containing the text.
 * @param {number} charIndex - Character index of the word start.
 * @param {number} charLength - Length of the word.
 */
function highlightWord(element, charIndex, charLength) {
  try {
    // Remove previous word highlight overlay
    const prev = document.getElementById('glide-tts-word-hl');
    if (prev) prev.remove();

    if (!charLength) return;

    // Walk text nodes inside the element to find the node at charIndex
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    let charCount = 0;
    let node;

    while ((node = walker.nextNode())) {
      const nodeLen = node.length;
      if (charCount + nodeLen > charIndex) {
        // This text node contains the target word
        const startOffset = charIndex - charCount;
        const endOffset = Math.min(startOffset + charLength, nodeLen);

        const range = document.createRange();
        range.setStart(node, startOffset);
        range.setEnd(node, endOffset);

        const rect = range.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) return;

        // Create a fixed-position highlight overlay (no DOM mutation)
        const hl = document.createElement('div');
        hl.id = 'glide-tts-word-hl';
        hl.style.cssText = [
          'position:fixed',
          `top:${rect.top - 2}px`,
          `left:${rect.left - 2}px`,
          `width:${rect.width + 4}px`,
          `height:${rect.height + 4}px`,
          'background:rgba(138,167,123,0.45)',
          'border-radius:3px',
          'pointer-events:none',
          'z-index:2147483647',
          'transition:left 0.06s ease,top 0.06s ease,width 0.06s ease',
          'box-shadow:0 0 0 1px rgba(138,167,123,0.6)',
        ].join(';');
        document.body.appendChild(hl);
        return;
      }
      charCount += nodeLen;
    }
  } catch (error) {
    // Non-critical — continue reading
  }
}


/**
 * Remove all TTS highlights.
 */
function removeHighlights() {
  try {
    const activeParas = document.querySelectorAll(`.${TTS_ACTIVE_PARA_CLASS}`);
    for (const el of activeParas) {
      el.classList.remove(TTS_ACTIVE_PARA_CLASS);
    }

    // Remove word highlight overlay
    const wordHl = document.getElementById('glide-tts-word-hl');
    if (wordHl) wordHl.remove();
  } catch (error) {
    // Non-critical
  }
}


/**
 * Inject CSS styles for TTS highlighting.
 */
function injectTTSStyles() {
  const existing = document.getElementById(TTS_STYLE_ID);
  if (existing) existing.remove();

  const style = document.createElement('style');
  style.id = TTS_STYLE_ID;
  style.textContent = `
    .${TTS_ACTIVE_PARA_CLASS} {
      background-color: rgba(214, 224, 226, 0.2) !important; /* Sky Blue subtle */
      border-left: 4px solid #D6E0E2 !important; /* Sky Blue — research paper */
      padding-left: 12px !important;
      transition: all 0.3s ease !important;
      border-radius: 4px !important;
    }

    .${TTS_HIGHLIGHT_CLASS} {
      background-color: rgba(138, 167, 123, 0.4) !important; /* Matcha Green */
      border-radius: 2px !important;
      padding: 1px 2px !important;
    }
  `;

  document.head.appendChild(style);
}


/**
 * Check if TTS is currently active.
 *
 * @returns {boolean} True if reading.
 */
function isTTSActive() {
  return ttsActive;
}


// Export
window.GlideTTSAgent = {
  startReading,
  stopReading,
  togglePause,
  isTTSActive,
};
