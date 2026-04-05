'use strict';

/**
 * Glide — Cognitive Accessibility Engine
 * Layout Agent: Distraction removal, GIF pause, video mute, and layout cleanup.
 *
 * Uses REMOVAL_SELECTORS from domAnalyzer.js to identify and remove
 * cognitive load distractors from the page.
 *
 * Sources:
 *   - COGA Objective 5 — reduce distractions
 *   - Research paper: "Cognitive Accessibility and HCI" (2020–2026)
 *   - DSM-5 ASD sensory criteria — animation removal
 */

// ---------------------------------------------------------------------------
// Named constants
// ---------------------------------------------------------------------------

/**
 * Data attribute marking elements removed by Glide.
 * @type {string}
 */
const GLIDE_REMOVED_ATTR = 'data-glide-removed';

/**
 * Data attribute storing original display value for restoration.
 * @type {string}
 */
const GLIDE_ORIGINAL_DISPLAY_ATTR = 'data-glide-original-display';

/**
 * Data attribute marking GIFs paused by Glide.
 * @type {string}
 */
const GLIDE_GIF_PAUSED_ATTR = 'data-glide-gif-paused';

/**
 * Data attribute marking videos muted by Glide.
 * @type {string}
 */
const GLIDE_VIDEO_MUTED_ATTR = 'data-glide-video-muted';

/**
 * Platforms where video is the primary product, not a distraction.
 * @type {ReadonlyArray<string>}
 */
const MEDIA_FIRST_HOSTS = Object.freeze([
  'youtube.com',
  'youtu.be',
  'vimeo.com',
  'dailymotion.com',
  'twitch.tv',
]);

/**
 * Heuristic keywords for media player containers.
 * @type {ReadonlyArray<string>}
 */
const PRIMARY_MEDIA_KEYWORDS = Object.freeze([
  'player',
  'video-player',
  'movie_player',
  'html5-video-player',
  'ytd-player',
  'watch-flexy',
  'player-container',
  'media-player',
  'reel-player',
  'ytp',
]);


// ---------------------------------------------------------------------------
// State tracking
// ---------------------------------------------------------------------------

/** @type {Array<Element>} Elements removed in current session for undo. */
let removedElements = [];

/** @type {Array<{img: HTMLImageElement, originalSrc: string}>} Paused GIFs for undo. */
let pausedGifs = [];

/** @type {Array<HTMLVideoElement>} Muted videos for undo. */
let mutedVideos = [];


// ---------------------------------------------------------------------------
// Core layout agent
// ---------------------------------------------------------------------------

/**
 * Apply the layout agent to remove distractions from the page.
 *
 * Performs three operations:
 * 1. Remove distraction elements (ads, banners, chat widgets, etc.)
 * 2. Pause animated GIFs (COGA Obj 5 — reduce animation)
 * 3. Mute/pause autoplay videos
 *
 * @param {string} profile - Active cognitive profile: 'adhd', 'dyslexia', or 'autism'.
 * @returns {{removed: number, gifsPaused: number, videosMuted: number}} Operation counts.
 */
function applyLayoutAgent(profile) {
  try {
    const removed = removeDistractions(profile);
    const gifsPaused = pauseGifs();
    const videosMuted = muteVideos();

    console.log(
      `[Glide Layout] Profile: ${profile} | Removed: ${removed} | ` +
      `GIFs paused: ${gifsPaused} | Videos muted: ${videosMuted}`
    );

    return { removed, gifsPaused, videosMuted };

  } catch (error) {
    console.error('[Glide Layout] Agent failed:', error);
    return { removed: 0, gifsPaused: 0, videosMuted: 0 };
  }
}


/**
 * Remove distraction elements from the page using REMOVAL_SELECTORS.
 *
 * Elements are hidden (display: none) rather than removed from the DOM
 * to allow restoration. Original display values are stored as data attributes.
 *
 * @param {string} profile - Active cognitive profile.
 * @returns {number} Number of elements removed.
 */
function removeDistractions(profile) {
  let count = 0;
  const selectors = window.GlideDOMAnalyzer?.REMOVAL_SELECTORS ?? [];

  try {
    for (const selector of selectors) {
      try {
        const elements = document.querySelectorAll(selector);
        for (const el of elements) {
          // Skip if already removed by Glide
          if (el.hasAttribute(GLIDE_REMOVED_ATTR)) continue;

          // Skip site header logo — Law #8: ASD identity anchor
          if (isSiteHeaderLogo(el)) continue;

          // Do not hide the platform's core media experience
          if (containsEssentialMedia(el)) continue;

          // Store original display for restoration
          const originalDisplay = window.getComputedStyle(el).display;
          el.setAttribute(GLIDE_ORIGINAL_DISPLAY_ATTR, originalDisplay);
          el.setAttribute(GLIDE_REMOVED_ATTR, 'true');

          // Hide element
          el.style.setProperty('display', 'none', 'important');
          removedElements.push(el);
          count++;
        }
      } catch (selectorError) {
        // Invalid selector — skip silently
        console.warn(`[Glide Layout] Invalid selector: ${selector}`);
      }
    }
  } catch (error) {
    console.error('[Glide Layout] Distraction removal failed:', error);
  }

  return count;
}


/**
 * Check if an element is a site header logo (ASD identity anchor).
 *
 * Law #8: Site header logo is ALWAYS kept.
 * ASD identity anchor — removing it disorients autistic users (research paper p.2).
 *
 * @param {Element} element - The element to check.
 * @returns {boolean} True if the element is or contains a site header logo.
 */
function isSiteHeaderLogo(element) {
  try {
    // Check if element is inside a header or nav
    const isInHeader = element.closest('header') !== null
      || element.closest('nav') !== null
      || element.closest('[role="banner"]') !== null;

    if (!isInHeader) return false;

    // Check if element is or contains a logo image
    const logoIndicators = ['logo', 'brand', 'site-logo', 'navbar-brand'];

    // Check element itself
    const elClass = (element.className || '').toString().toLowerCase();
    const elId = (element.id || '').toLowerCase();
    const elAlt = (element.getAttribute('alt') || '').toLowerCase();
    const elSrc = (element.getAttribute('src') || '').toLowerCase();

    for (const indicator of logoIndicators) {
      if (elClass.includes(indicator) || elId.includes(indicator) ||
          elAlt.includes(indicator) || elSrc.includes(indicator)) {
        return true;
      }
    }

    // Check child images
    const images = element.querySelectorAll('img');
    for (const img of images) {
      const alt = (img.getAttribute('alt') || '').toLowerCase();
      const src = (img.getAttribute('src') || '').toLowerCase();
      for (const indicator of logoIndicators) {
        if (alt.includes(indicator) || src.includes(indicator)) {
          return true;
        }
      }
    }

    return false;
  } catch (error) {
    return false;
  }
}


/**
 * Pause all animated GIFs on the page.
 *
 * Replaces GIF src with a canvas-rendered static frame.
 * COGA Objective 5 — reduce non-essential animations.
 *
 * @returns {number} Number of GIFs paused.
 */
function pauseGifs() {
  let count = 0;

  try {
    const images = document.querySelectorAll('img[src$=".gif"], img[src*=".gif?"]');

    for (const img of images) {
      if (img.hasAttribute(GLIDE_GIF_PAUSED_ATTR)) continue;

      try {
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth || img.width || 100;
        canvas.height = img.naturalHeight || img.height || 100;

        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          const staticSrc = canvas.toDataURL('image/png');

          const originalSrc = img.src;
          img.setAttribute(GLIDE_GIF_PAUSED_ATTR, originalSrc);
          img.src = staticSrc;

          pausedGifs.push({ img, originalSrc });
          count++;
        }
      } catch (gifError) {
        // Cross-origin images can't be drawn to canvas — skip
        console.warn('[Glide Layout] Could not pause GIF:', gifError);
      }
    }
  } catch (error) {
    console.error('[Glide Layout] GIF pause failed:', error);
  }

  return count;
}


/**
 * Mute and pause all autoplay videos on the page.
 *
 * COGA Objective 5 — reduce non-essential media distractions.
 *
 * @returns {number} Number of videos muted.
 */
function muteVideos() {
  let count = 0;

  try {
    const videos = document.querySelectorAll('video');

    for (const video of videos) {
      if (video.hasAttribute(GLIDE_VIDEO_MUTED_ATTR)) continue;
      if (isEssentialMediaElement(video)) continue;

      try {
        video.setAttribute(GLIDE_VIDEO_MUTED_ATTR, 'true');
        video.muted = true;
        video.pause();
        video.removeAttribute('autoplay');
        mutedVideos.push(video);
        count++;
      } catch (videoError) {
        console.warn('[Glide Layout] Could not mute video:', videoError);
      }
    }

    // Also handle iframes with video content (YouTube, Vimeo, etc.)
    const iframes = document.querySelectorAll(
      'iframe[src*="youtube"], iframe[src*="vimeo"], iframe[src*="dailymotion"]'
    );
    for (const iframe of iframes) {
      if (iframe.hasAttribute(GLIDE_REMOVED_ATTR)) continue;
      if (isEssentialMediaElement(iframe)) continue;

      const originalDisplay = window.getComputedStyle(iframe).display;
      iframe.setAttribute(GLIDE_ORIGINAL_DISPLAY_ATTR, originalDisplay);
      iframe.setAttribute(GLIDE_REMOVED_ATTR, 'true');
      iframe.style.setProperty('display', 'none', 'important');
      removedElements.push(iframe);
      count++;
    }
  } catch (error) {
    console.error('[Glide Layout] Video mute failed:', error);
  }

  return count;
}


/**
 * Check whether the current site is primarily built around video/media browsing.
 *
 * @returns {boolean} True when media should be preserved by default.
 */
function isMediaFirstSite() {
  const hostname = window.location.hostname.toLowerCase();
  return MEDIA_FIRST_HOSTS.some(host => hostname === host || hostname.endsWith(`.${host}`));
}


/**
 * Determine whether an element is the main media player or its container.
 *
 * @param {Element} element - Candidate element.
 * @returns {boolean} True when the element is essential media content.
 */
function isEssentialMediaElement(element) {
  try {
    if (!element) return false;

    const tagName = element.tagName?.toLowerCase();
    const isVideoLike = tagName === 'video'
      || (tagName === 'iframe' && isEmbeddedVideo(element))
      || hasPrimaryMediaSignals(element);

    if (!isVideoLike) return false;

    if (isMediaFirstSite()) return true;

    const rect = element.getBoundingClientRect();
    const largeEnough = rect.width >= 420 && rect.height >= 220;
    const inMainContent = element.closest('main, article, [role="main"], .main, #main') !== null;

    return largeEnough && inMainContent;
  } catch (error) {
    return false;
  }
}


/**
 * Check whether a container holds essential media that should not be hidden.
 *
 * @param {Element} element - Candidate container.
 * @returns {boolean} True if it contains a core player or navigation thumbnail.
 */
function containsEssentialMedia(element) {
  try {
    if (isEssentialMediaElement(element)) return true;

    const descendants = element.querySelectorAll('video, iframe, img');
    for (const descendant of descendants) {
      if (isEssentialMediaElement(descendant)) return true;
      if (window.GlideImageAgent?.isEssentialVideoThumbnail?.(descendant)) return true;
    }
  } catch (error) {
    return false;
  }

  return false;
}


/**
 * Check whether an iframe is clearly an embedded video frame.
 *
 * @param {Element} element - Candidate iframe.
 * @returns {boolean} True if the iframe source points to video content.
 */
function isEmbeddedVideo(element) {
  const src = (element.getAttribute('src') || '').toLowerCase();
  return src.includes('youtube')
    || src.includes('youtu.be')
    || src.includes('vimeo')
    || src.includes('dailymotion')
    || src.includes('/embed/');
}


/**
 * Inspect an element and its ancestors for media-player signals.
 *
 * @param {Element} element - Candidate element.
 * @returns {boolean} True if it looks like a video player surface.
 */
function hasPrimaryMediaSignals(element) {
  const chain = [element, element.parentElement, element.closest('[id], [class]')].filter(Boolean);

  return chain.some((node) => {
    const className = (node.className || '').toString().toLowerCase();
    const id = (node.id || '').toLowerCase();
    return PRIMARY_MEDIA_KEYWORDS.some(
      keyword => className.includes(keyword) || id.includes(keyword)
    );
  });
}


/**
 * Restore all changes made by the layout agent.
 *
 * Re-shows hidden elements, restores GIF animations, and unmutes videos.
 *
 * @returns {{restored: number, gifsRestored: number, videosRestored: number}} Counts.
 */
function restoreLayout() {
  let restored = 0;
  let gifsRestored = 0;
  let videosRestored = 0;

  try {
    // Restore hidden elements
    for (const el of removedElements) {
      try {
        const originalDisplay = el.getAttribute(GLIDE_ORIGINAL_DISPLAY_ATTR);
        el.style.display = originalDisplay || '';
        el.removeAttribute(GLIDE_REMOVED_ATTR);
        el.removeAttribute(GLIDE_ORIGINAL_DISPLAY_ATTR);
        restored++;
      } catch (err) {
        console.warn('[Glide Layout] Could not restore element:', err);
      }
    }
    removedElements = [];

    // Restore GIFs
    for (const { img, originalSrc } of pausedGifs) {
      try {
        img.src = originalSrc;
        img.removeAttribute(GLIDE_GIF_PAUSED_ATTR);
        gifsRestored++;
      } catch (err) {
        console.warn('[Glide Layout] Could not restore GIF:', err);
      }
    }
    pausedGifs = [];

    // Restore videos
    for (const video of mutedVideos) {
      try {
        video.muted = false;
        video.removeAttribute(GLIDE_VIDEO_MUTED_ATTR);
        videosRestored++;
      } catch (err) {
        console.warn('[Glide Layout] Could not restore video:', err);
      }
    }
    mutedVideos = [];

  } catch (error) {
    console.error('[Glide Layout] Restore failed:', error);
  }

  return { restored, gifsRestored, videosRestored };
}


// Export for use by other content scripts
window.GlideLayoutAgent = {
  applyLayoutAgent,
  restoreLayout,
  removeDistractions,
  pauseGifs,
  muteVideos,
  isSiteHeaderLogo,
  isEssentialMediaElement,
  containsEssentialMedia,
};
