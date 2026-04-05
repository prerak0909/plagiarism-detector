'use strict';

/**
 * Glide — Cognitive Accessibility Engine
 * Image Agent: 7-rule image decision tree for cognitive accessibility.
 *
 * Rules (exact priority order from spec):
 *   Rule 1: img.alt === '' or null                    → 'REMOVE'
 *   Rule 2: inside <figure> with <figcaption>         → 'KEEP'    (Law #7)
 *   Rule 3: alt contains semantic keyword             → 'KEEP'
 *   Rule 4: in header/nav + alt/src contains 'logo'  → 'KEEP'    (Law #8 — ASD identity anchor)
 *   Rule 5: NOT in header + alt/src contains 'logo'  → 'REMOVE'
 *   Rule 6: width > 600px AND no <figure> parent     → 'REMOVE'
 *   Rule 7: profile === 'autism' (remaining)          → 'DESATURATE' (saturate(0.4))
 *   Default:                                          → 'KEEP'
 *
 * Sources:
 *   - Research paper p.2 — ASD identity anchor (header logo)
 *   - Research paper Technical Specification Matrix — saturate(0.4) for ASD
 *   - W3C WCAG 2.2 — alt text requirements
 */

// ---------------------------------------------------------------------------
// Named constants
// ---------------------------------------------------------------------------

/**
 * Data attribute marking images processed by Glide.
 * @type {string}
 */
const GLIDE_IMAGE_ATTR = 'data-glide-image-action';

/**
 * Data attribute marking kept images — spec requirement.
 * @type {string}
 */
const GLIDE_KEEP_ATTR = 'data-cogniflow-keep';

/**
 * Maximum image width before removal (Rule 6).
 * @type {number}
 */
const MAX_IMAGE_WIDTH = 600;

/**
 * Desaturation filter value for autism profile (Rule 7).
 * Source: Research paper — low-stimulus for ASD.
 * @type {string}
 */
const ASD_DESATURATE_FILTER = 'saturate(0.4)'; /* research paper — low-stimulus for ASD */

/**
 * Semantic keywords that indicate informational images (Rule 3).
 * @type {ReadonlyArray<string>}
 */
const SEMANTIC_KEYWORDS = Object.freeze([
  'diagram', 'chart', 'graph', 'figure', 'table', 'map',
  'step', 'process', 'flow', 'illustration',
  'screenshot', 'example', 'formula', 'equation',
]);

/**
 * Logo-related keywords for identity anchor detection (Rule 4/5).
 * @type {ReadonlyArray<string>}
 */
const LOGO_KEYWORDS = Object.freeze(['logo', 'brand', 'icon']);

/**
 * Possible action outcomes for each image.
 * @type {Readonly<{KEEP: string, REMOVE: string, DESATURATE: string}>}
 */
const IMAGE_ACTIONS = Object.freeze({
  KEEP:       'KEEP',
  REMOVE:     'REMOVE',
  DESATURATE: 'DESATURATE',
});

/**
 * Link/path hints that usually indicate video navigation content.
 * @type {ReadonlyArray<string>}
 */
const VIDEO_LINK_HINTS = Object.freeze([
  '/watch',
  '/shorts/',
  '/live/',
  '/video/',
  '/videos/',
  '/clip/',
  '/embed/',
  'youtu.be/',
  'vimeo.com/',
  'dailymotion.com/',
]);

/**
 * Class/id hints that usually indicate thumbnails or poster images.
 * @type {ReadonlyArray<string>}
 */
const THUMBNAIL_HINTS = Object.freeze([
  'thumbnail',
  'thumb',
  'poster',
  'preview',
  'video-preview',
  'ytd-thumbnail',
]);


// ---------------------------------------------------------------------------
// State tracking
// ---------------------------------------------------------------------------

/** @type {Array<{img: HTMLImageElement, originalDisplay: string, originalFilter: string}>} */
let processedImages = [];

/** @type {Array<HTMLImageElement>} Images queued for AI alt-text generation. */
let altTextQueue = [];


// ---------------------------------------------------------------------------
// Core image agent
// ---------------------------------------------------------------------------

/**
 * Apply the image decision tree to all images on the page.
 *
 * Processes every <img> element through the 7-rule priority tree,
 * then applies the determined action (keep, remove, or desaturate).
 *
 * @param {string} profile - Active cognitive profile: 'adhd', 'dyslexia', or 'autism'.
 * @returns {{kept: number, removed: number, desaturated: number}} Action counts.
 */
function applyImageAgent(profile) {
  try {
    const images = document.querySelectorAll('img');
    let kept = 0;
    let removed = 0;
    let desaturated = 0;
    altTextQueue = [];

    for (const img of images) {
      // Skip already-processed images
      if (img.hasAttribute(GLIDE_IMAGE_ATTR)) continue;

      const action = decideImageAction(img, profile);
      const originalDisplay = window.getComputedStyle(img).display;
      const originalFilter = img.style.filter || '';

      img.setAttribute(GLIDE_IMAGE_ATTR, action);

      switch (action) {
        case IMAGE_ACTIONS.REMOVE: {
          // Queue images removed due to missing alt (Rule 1) for AI alt-text
          const hasAlt = img.hasAttribute('alt');
          const altText = img.getAttribute('alt');
          const missingAlt = !hasAlt || altText === null || altText.trim() === '';
          const src = img.getAttribute('src') || '';
          if (missingAlt && src && !src.startsWith('data:') && src.startsWith('http')) {
            altTextQueue.push({ img, originalDisplay });
          } else {
            img.style.setProperty('display', 'none', 'important');
            injectShowImageButton(img);
          }
          processedImages.push({ img, originalDisplay, originalFilter });
          removed++;
          break;
        }

        case IMAGE_ACTIONS.DESATURATE:
          img.style.setProperty('filter', ASD_DESATURATE_FILTER, 'important');
          img.dataset.cogniflowKeep = 'true';
          processedImages.push({ img, originalDisplay, originalFilter });
          desaturated++;
          break;

        case IMAGE_ACTIONS.KEEP:
        default:
          img.dataset.cogniflowKeep = 'true';
          kept++;
          break;
      }
    }

    console.log(
      `[Glide Image] Profile: ${profile} | Kept: ${kept} | ` +
      `Removed: ${removed} | Desaturated: ${desaturated} | AI queue: ${altTextQueue.length}`
    );

    // Fire async AI alt-text for queued images (non-blocking)
    if (altTextQueue.length > 0) {
      requestAIAltTextBatch(altTextQueue.slice(0, 6), profile);
    }

    return { kept, removed, desaturated };

  } catch (error) {
    console.error('[Glide Image] Agent failed:', error);
    return { kept: 0, removed: 0, desaturated: 0 };
  }
}


/**
 * Request AI-generated alt text for a batch of images with missing alt attributes.
 * Injects a visible caption below each image and shows the image at reduced opacity.
 *
 * @param {Array<{img: HTMLImageElement, originalDisplay: string}>} batch
 * @param {string} profile - Active cognitive profile.
 */
async function requestAIAltTextBatch(batch, profile) {
  for (const { img } of batch) {
    try {
      const src = img.getAttribute('src') || '';
      if (!src || !img.isConnected) continue;

      // Show image with a "captioning…" placeholder while we wait
      img.style.setProperty('display', 'block', 'important');
      img.style.setProperty('opacity', '0.6', 'important');
      img.style.setProperty('max-width', '100%', 'important');

      const caption = document.createElement('figcaption');
      caption.setAttribute('data-glide-ai-caption', 'pending');
      caption.style.cssText = 'font-size:11px;color:#888;font-style:italic;margin:2px 0 8px;';
      caption.textContent = 'Describing image…';
      img.insertAdjacentElement('afterend', caption);

      const context = img.getAttribute('title') || img.closest('figure')?.querySelector('figcaption')?.textContent || '';

      const response = await chrome.runtime.sendMessage({
        type: 'VISION_ALT_TEXT',
        image_url: src,
        context: context.trim().slice(0, 200),
        profile,
      });

      if (response?.success && response.result?.alt_text && response.result.alt_text !== 'Image') {
        const { alt_text, confidence } = response.result;
        img.setAttribute('alt', alt_text);
        img.style.setProperty('opacity', '1', 'important');
        caption.setAttribute('data-glide-ai-caption', 'done');
        caption.style.cssText = 'font-size:11px;color:#5a7a5a;font-weight:600;margin:2px 0 8px;background:rgba(138,167,123,0.12);padding:3px 7px;border-radius:4px;display:inline-block;';
        caption.textContent = `AI caption (${Math.round((confidence || 0) * 100)}%): ${alt_text}`;
      } else {
        // AI returned nothing useful — hide and offer reveal button
        img.style.setProperty('display', 'none', 'important');
        caption.remove();
        injectShowImageButton(img);
      }
    } catch (err) {
      // Hide on error but always offer reveal
      try {
        img.style.setProperty('display', 'none', 'important');
        injectShowImageButton(img);
      } catch (_) {}
    }
  }
}


/**
 * Apply the 7-rule image decision tree to a single image.
 *
 * Rules are evaluated in exact priority order from the spec.
 *
 * @param {HTMLImageElement} img - The image element to evaluate.
 * @param {string} profile - Active cognitive profile.
 * @returns {string} Action: 'KEEP', 'REMOVE', or 'DESATURATE'.
 */
function decideImageAction(img, profile) {
  try {
    const alt = (img.getAttribute('alt') ?? '').toLowerCase().trim();
    const src = (img.getAttribute('src') ?? '').toLowerCase();
    const hasAlt = img.hasAttribute('alt');
    const altText = img.getAttribute('alt');

    // Preserve thumbnails that are the primary way users choose media.
    if (isEssentialVideoThumbnail(img)) {
      return profile === 'autism'
        ? IMAGE_ACTIONS.DESATURATE
        : IMAGE_ACTIONS.KEEP;
    }

    // --- Rule 1: img.alt === '' or null → 'REMOVE' ---
    // Decorative images with no alt text provide no semantic value
    if (!hasAlt || altText === null || altText.trim() === '') {
      return IMAGE_ACTIONS.REMOVE;
    }

    // --- Rule 2: inside <figure> with <figcaption> → 'KEEP' ---
    // Law #7: Images in <figure> with <figcaption> are ALWAYS kept
    const figureParent = img.closest('figure');
    if (figureParent) {
      const figcaption = figureParent.querySelector('figcaption');
      if (figcaption) {
        return IMAGE_ACTIONS.KEEP;
      }
    }

    // --- Rule 3: alt contains semantic keyword → 'KEEP' ---
    for (const keyword of SEMANTIC_KEYWORDS) {
      if (alt.includes(keyword)) {
        return IMAGE_ACTIONS.KEEP;
      }
    }

    // --- Rule 4: in header/nav + alt/src contains 'logo' → 'KEEP' ---
    // Law #8: ASD identity anchor — site header logo ALWAYS kept
    const isInHeader = img.closest('header') !== null
      || img.closest('nav') !== null
      || img.closest('[role="banner"]') !== null;

    const hasLogoIndicator = LOGO_KEYWORDS.some(
      keyword => alt.includes(keyword) || src.includes(keyword)
    );

    if (isInHeader && hasLogoIndicator) {
      return IMAGE_ACTIONS.KEEP;
    }

    // --- Rule 5: NOT in header + alt/src contains 'logo' → 'REMOVE' ---
    if (!isInHeader && hasLogoIndicator) {
      return IMAGE_ACTIONS.REMOVE;
    }

    // --- Rule 6: width > 600px AND no <figure> parent → 'REMOVE' ---
    const imgWidth = img.naturalWidth || img.width || img.offsetWidth || 0;
    if (imgWidth > MAX_IMAGE_WIDTH && !figureParent) {
      return IMAGE_ACTIONS.REMOVE;
    }

    // --- Rule 7: profile === 'autism' (remaining) → 'DESATURATE' ---
    // Research paper — saturate(0.4) for ASD low-stimulus
    if (profile === 'autism') {
      return IMAGE_ACTIONS.DESATURATE;
    }

    // --- Default: → 'KEEP' ---
    return IMAGE_ACTIONS.KEEP;

  } catch (error) {
    console.error('[Glide Image] Decision tree error:', error);
    return IMAGE_ACTIONS.KEEP;
  }
}


/**
 * Determine whether an image is a meaningful video thumbnail or poster frame.
 *
 * This prevents Glide from deleting the core navigation/content of media sites.
 *
 * @param {HTMLImageElement} img - Candidate image.
 * @returns {boolean} True if the image should always be preserved.
 */
function isEssentialVideoThumbnail(img) {
  try {
    if (!img || img.tagName?.toLowerCase() !== 'img') return false;

    const link = img.closest('a[href]');
    const href = (link?.getAttribute('href') || '').toLowerCase();
    const src = (img.getAttribute('src') || '').toLowerCase();
    const className = (img.className || '').toString().toLowerCase();
    const id = (img.id || '').toLowerCase();
    const ariaLabel = (img.getAttribute('aria-label') || '').toLowerCase();
    const title = (img.getAttribute('title') || '').toLowerCase();

    const inVideoLink = VIDEO_LINK_HINTS.some(
      hint => href.includes(hint) || src.includes(hint)
    );

    if (inVideoLink) return true;

    const thumbnailSignals = THUMBNAIL_HINTS.some(
      hint => className.includes(hint) || id.includes(hint)
    );

    if (thumbnailSignals && link) return true;

    if (
      img.closest('ytd-thumbnail, ytd-rich-grid-media, ytd-compact-video-renderer, ytd-playlist-thumbnail')
    ) {
      return true;
    }

    const labelText = `${ariaLabel} ${title}`.trim();
    if (labelText.includes('thumbnail') || labelText.includes('preview')) {
      return true;
    }

    return false;
  } catch (error) {
    return false;
  }
}


/**
 * Inject a small "Show image" toggle button directly after a hidden image.
 * Clicking it reveals the image inline; clicking again hides it.
 *
 * @param {HTMLImageElement} img - The hidden image.
 */
function injectShowImageButton(img) {
  try {
    // Avoid injecting twice
    if (img.nextSibling?.dataset?.glideShowBtn) return;

    const btn = document.createElement('button');
    btn.dataset.glideShowBtn = 'true';
    btn.textContent = 'Show image';
    btn.style.cssText = [
      'display:inline-block',
      'margin:4px 0 8px',
      'padding:4px 12px',
      'font-size:10px',
      'font-weight:700',
      'text-transform:uppercase',
      'letter-spacing:0.05em',
      'color:#4f70ff',
      'background:rgba(79, 112, 255, 0.05)',
      'border:1px solid rgba(79, 112, 255, 0.2)',
      'border-radius:6px',
      'cursor:pointer',
      'font-family:inherit',
      'line-height:1.4',
      'transition:all 0.2s ease',
    ].join(';');

    let visible = false;
    btn.addEventListener('click', () => {
      visible = !visible;
      if (visible) {
        img.style.removeProperty('display');
        img.style.setProperty('max-width', '100%', 'important');
        img.style.setProperty('height', 'auto', 'important');
        btn.textContent = 'Hide image';
        btn.style.color = '#aaa';
        btn.style.borderColor = 'rgba(170,170,170,0.35)';
        btn.style.background = 'rgba(170,170,170,0.07)';
      } else {
        img.style.setProperty('display', 'none', 'important');
        img.style.removeProperty('max-width');
        img.style.removeProperty('height');
        btn.textContent = 'Show image';
        btn.style.color = '#6BA8E5';
        btn.style.borderColor = 'rgba(107,168,229,0.35)';
        btn.style.background = 'rgba(107,168,229,0.10)';
      }
    });

    img.insertAdjacentElement('afterend', btn);
  } catch (_) {}
}


/**
 * Restore all images to their original state.
 *
 * @returns {number} Number of images restored.
 */
function restoreImages() {
  let restored = 0;

  try {
    // Restore processed images
    for (const { img, originalDisplay, originalFilter } of processedImages) {
      try {
        img.style.display = originalDisplay || '';
        img.style.filter = originalFilter || '';
        img.removeAttribute(GLIDE_IMAGE_ATTR);
        delete img.dataset.cogniflowKeep;
        restored++;
      } catch (err) {
        console.warn('[Glide Image] Could not restore image:', err);
      }
    }
    processedImages = [];

    // Also clean up any images we didn't track but marked
    const allMarked = document.querySelectorAll(`[${GLIDE_IMAGE_ATTR}]`);
    for (const img of allMarked) {
      img.removeAttribute(GLIDE_IMAGE_ATTR);
      img.style.opacity = '';
      delete img.dataset.cogniflowKeep;
    }

    // Remove AI-generated captions
    const aiCaptions = document.querySelectorAll('[data-glide-ai-caption]');
    for (const cap of aiCaptions) cap.remove();

    // Remove "Show image" toggle buttons
    const showBtns = document.querySelectorAll('[data-glide-show-btn]');
    for (const btn of showBtns) btn.remove();

    altTextQueue = [];

  } catch (error) {
    console.error('[Glide Image] Restore failed:', error);
  }

  return restored;
}


// Export for use by other content scripts
window.GlideImageAgent = {
  applyImageAgent,
  decideImageAction,
  restoreImages,
  isEssentialVideoThumbnail,
  SEMANTIC_KEYWORDS,
  IMAGE_ACTIONS,
};
