'use strict';

/**
 * Glide — Cognitive Accessibility Engine
 * Sidebar Agent: Injects a floating 3-bullet AI page summary into the page.
 *
 * Purpose: "Here's what this page is about before you read it."
 * Especially useful for ADHD — reduces cognitive entry cost for dense pages.
 *
 * Sources:
 *   - W3C COGA Objective 4 — Support memory, language, and cognition
 */

const SIDEBAR_ID = 'glide-summary-sidebar';
const SIDEBAR_STYLE_ID = 'glide-sidebar-styles';

let sidebarActive = false;


/**
 * Request an AI page summary and inject a floating sidebar with 3 bullets.
 *
 * @param {string} profile - Active cognitive profile.
 * @param {string} pageText - Visible page text (first 4000 chars used).
 * @returns {Promise<{injected: boolean}>}
 */
async function applySidebarAgent(profile, pageText) {
  if (sidebarActive) removeSidebarAgent();
  if (!pageText || pageText.trim().length < 100) return { injected: false };

  injectSidebarStyles(profile);

  // Inject sidebar immediately with loading state
  const sidebar = document.createElement('aside');
  sidebar.id = SIDEBAR_ID;
  sidebar.setAttribute('role', 'complementary');
  sidebar.setAttribute('aria-label', 'AI page summary');

  const header = document.createElement('div');
  header.className = 'glide-sidebar-header';

  const title = document.createElement('span');
  title.className = 'glide-sidebar-title';
  title.textContent = 'Page Summary';
  header.appendChild(title);

  const badge = document.createElement('span');
  badge.className = 'glide-sidebar-ai-badge';
  badge.textContent = 'AI';
  header.appendChild(badge);

  const closeBtn = document.createElement('button');
  closeBtn.className = 'glide-sidebar-close';
  closeBtn.textContent = '×';
  closeBtn.setAttribute('aria-label', 'Close summary sidebar');
  closeBtn.addEventListener('click', removeSidebarAgent);
  header.appendChild(closeBtn);

  sidebar.appendChild(header);

  const list = document.createElement('ul');
  list.className = 'glide-sidebar-bullets';

  const loadingItem = document.createElement('li');
  loadingItem.className = 'glide-sidebar-loading';
  loadingItem.textContent = 'AI is reading this page…';
  list.appendChild(loadingItem);

  sidebar.appendChild(list);
  document.body.appendChild(sidebar);
  sidebarActive = true;

  try {
    const response = await chrome.runtime.sendMessage({
      type: 'SUMMARIZE_PAGE',
      text: pageText.slice(0, 4000),
      profile,
    });

    const bullets = response?.result?.bullets;
    const usedAI = response?.result?.used_ai;

    list.innerHTML = '';

    if (!bullets || bullets.length === 0) {
      const fallback = document.createElement('li');
      fallback.textContent = 'Summary unavailable for this page.';
      list.appendChild(fallback);
    } else {
      for (const bullet of bullets) {
        const li = document.createElement('li');
        li.textContent = bullet;
        list.appendChild(li);
      }
    }

    if (!usedAI) {
      badge.textContent = 'Auto';
      badge.classList.add('glide-sidebar-ai-badge--fallback');
    }

    return { injected: true };

  } catch (error) {
    list.innerHTML = '<li>Summary could not be loaded.</li>';
    console.warn('[Glide Sidebar] Summary failed:', error);
    return { injected: false };
  }
}


/**
 * Remove the summary sidebar from the page.
 */
function removeSidebarAgent() {
  document.getElementById(SIDEBAR_ID)?.remove();
  document.getElementById(SIDEBAR_STYLE_ID)?.remove();
  sidebarActive = false;
}


/**
 * Inject sidebar CSS — profile-aware accent colors.
 *
 * @param {string} profile
 */
function injectSidebarStyles(profile) {
  document.getElementById(SIDEBAR_STYLE_ID)?.remove();

  const accent = profile === 'autism'  ? '#8D6E63'
               : profile === 'dyslexia' ? '#8AA77B'
               : '#6BA8E5'; // adhd default

  const style = document.createElement('style');
  style.id = SIDEBAR_STYLE_ID;
  style.textContent = `
    #${SIDEBAR_ID} {
      position: fixed !important;
      top: 80px !important;
      right: 16px !important;
      width: 240px !important;
      z-index: 2147483100 !important;
      background: rgba(18, 18, 22, 0.90) !important;
      color: #F7F5EF !important;
      border-radius: 14px !important;
      box-shadow: 0 4px 24px rgba(0,0,0,0.35) !important;
      backdrop-filter: blur(10px) !important;
      font-family: system-ui, sans-serif !important;
      font-size: 12px !important;
      line-height: 1.5 !important;
      padding: 12px 14px !important;
      max-height: 60vh !important;
      overflow-y: auto !important;
    }

    .glide-sidebar-header {
      display: flex !important;
      align-items: center !important;
      gap: 6px !important;
      margin-bottom: 10px !important;
    }

    .glide-sidebar-title {
      font-size: 11px !important;
      font-weight: 700 !important;
      letter-spacing: 0.05em !important;
      flex: 1 !important;
      color: ${accent} !important;
      text-transform: uppercase !important;
    }

    .glide-sidebar-ai-badge {
      font-size: 9px !important;
      font-weight: 800 !important;
      background: ${accent} !important;
      color: #fff !important;
      border-radius: 4px !important;
      padding: 1px 5px !important;
      letter-spacing: 0.05em !important;
    }

    .glide-sidebar-ai-badge--fallback {
      background: rgba(255,255,255,0.2) !important;
      color: #ccc !important;
    }

    .glide-sidebar-close {
      background: none !important;
      border: none !important;
      color: rgba(255,255,255,0.4) !important;
      font-size: 16px !important;
      cursor: pointer !important;
      padding: 0 !important;
      line-height: 1 !important;
    }

    .glide-sidebar-close:hover { color: #fff !important; }

    .glide-sidebar-bullets {
      list-style: none !important;
      padding: 0 !important;
      margin: 0 !important;
    }

    .glide-sidebar-bullets li {
      padding: 5px 0 5px 14px !important;
      border-left: 2px solid ${accent} !important;
      margin-bottom: 6px !important;
      font-size: 11px !important;
      line-height: 1.5 !important;
      color: #E8E6E0 !important;
    }

    .glide-sidebar-loading {
      font-style: italic !important;
      color: rgba(255,255,255,0.5) !important;
      border-left-color: rgba(255,255,255,0.2) !important;
    }
  `;
  document.head.appendChild(style);
}


window.GlideSidebarAgent = {
  applySidebarAgent,
  removeSidebarAgent,
};
