(function missionAgentModule() {
  'use strict';

  /**
   * Glide — Cognitive Accessibility Engine
   * Mission Agent: task-aware guidance layered on top of the active profile.
   *
   * Mission Mode should feel like a guided path, not a single highlight:
   *   1. understand the user's task
   *   2. rank likely controls and form fields
   *   3. highlight the current target and likely next steps
   *   4. refresh the path after each interaction
   */

  const MISSION_STYLE_ID = 'glide-mission-styles';
  const MISSION_HUD_ID = 'glide-mission-hud';
  const MISSION_PRIMARY_ATTR = 'data-glide-mission-primary';
  const MISSION_SECONDARY_ATTR = 'data-glide-mission-secondary';
  const MISSION_REGION_ATTR = 'data-glide-mission-region';
  const MISSION_DIM_ATTR = 'data-glide-mission-dim';

  const MAX_CANDIDATES = 16;
  const MAX_VISION_CANDIDATES = 10;
  const MAX_PATH_STEPS = 4;
  const MAX_SECONDARY = 2;
  const MAX_DIMMED = 10;
  const MAX_ANNOTATED_SCREENSHOT_WIDTH = 1280;
  const REFRESH_DELAY_MS = 700;
  const REFRESH_COOLDOWN_MS = 900;
  const INTERACTION_REFRESH_WINDOW_MS = 4500;
  const VIEWPORT_FOCUS_PADDING_PX = 96;
  const AI_PLAN_CACHE_TTL_MS = 30000;
  const AI_FALLBACK_CACHE_TTL_MS = 8000;
  const AI_COOLDOWN_MS = 15000;
  const UPLOAD_STRONG_ACTION_RE = /\b(file upload|upload file|upload|attach|browse|select file|select files|choose file|choose files|new|add|create|import)\b/;
  const UPLOAD_CONTEXT_ONLY_RE = /\b(file|files|document|documents|assignment|pdf|resume)\b/;
  const UPLOAD_NOISE_RE = /\b(suggested|recent|view more|view all|list|grid|layout|sort|filter|details|thumbnail|thumbnails)\b/;
  const GENERIC_VIEW_TOGGLE_RE = /\b(list|grid|layout|sort|filter|details|thumbnail|thumbnails)\b/;
  const YOUTUBE_UPLOAD_ACTION_RE = /\b(create|upload|upload video|upload videos|new video|studio)\b/;
  const YOUTUBE_CONTENT_CARD_SELECTOR = [
    'ytd-rich-item-renderer',
    'ytd-video-renderer',
    'ytd-grid-video-renderer',
    'ytd-compact-video-renderer',
    'ytd-playlist-renderer',
    'ytd-reel-item-renderer',
    'ytd-rich-grid-media',
  ].join(', ');
  const COLLECTION_CONTAINER_SELECTOR = [
    '[role="list"]',
    '[role="grid"]',
    '[role="feed"]',
    '[role="table"]',
    '[role="tree"]',
    'ul',
    'ol',
    'tbody',
    '[class*="list"]',
    '[class*="List"]',
    '[class*="grid"]',
    '[class*="Grid"]',
    '[class*="feed"]',
    '[class*="Feed"]',
    '[class*="results"]',
    '[class*="Results"]',
    '[class*="cards"]',
    '[class*="Cards"]',
    '[class*="carousel"]',
    '[class*="Carousel"]',
  ].join(', ');
  const COMMAND_CONTEXT_SELECTOR = [
    '[role="toolbar"]',
    '[class*="toolbar"]',
    '[class*="Toolbar"]',
    '[role="dialog"]',
    'dialog',
    '[class*="menu"]',
    '[class*="Menu"]',
    '[class*="actions"]',
    '[class*="Actions"]',
    '[class*="controls"]',
    '[class*="Controls"]',
    '[class*="command"]',
    '[class*="Command"]',
    'header',
  ].join(', ');
  const ACTION_COMMAND_RE = /\b(upload|attach|browse|choose|select|add|create|new|compose|start|submit|continue|next|save|done|confirm|apply|checkout|pay|purchase|buy|order|download|export|share|invite|send|search|find|filter|login|log in|sign in|sign up|open|view|details|launch|play|watch|resume|edit|rename|change|manage|delete|remove|trash|settings|menu|options|more)\b/;
  const ACTION_HREF_RE = /\/(upload|new|create|compose|share|download|export|edit|settings|checkout|cart|billing|payment|signin|login|account|watch|play)\b/;
  const CONTENT_STATUS_RE = /\b(recommended|suggested|recent|history|watch later|new content available|views?|likes?|comments?|subscribers?|followers?|minutes?|hours?|days?|weeks?|months?|ago)\b/;

  const STOP_WORDS = new Set([
    'a', 'an', 'and', 'any', 'at', 'by', 'for', 'from', 'i', 'in', 'is', 'it',
    'me', 'my', 'of', 'on', 'or', 'please', 'show', 'site', 'that', 'the',
    'this', 'to', 'want', 'with',
  ]);

  const CANDIDATE_SELECTOR = [
    'button',
    'a[href]',
    'li',
    'summary',
    'input',
    'textarea',
    'select',
    '[role="button"]',
    '[role="link"]',
    '[role="tab"]',
    '[role="menuitem"]',
    '[role="option"]',
    '[role="gridcell"]',
    '[role="row"]',
    '[role="treeitem"]',
    '[role="listitem"]',
  ].join(', ');

  const FIELD_SELECTOR = [
    'input:not([type="hidden"]):not([type="submit"]):not([type="button"]):not([type="reset"]):not([type="image"])',
    'textarea',
    'select',
  ].join(', ');

  const REGION_SELECTOR = [
    'form',
    '[role="form"]',
    '[role="dialog"]',
    '[role="main"]',
    'main',
    'section',
    'article',
    'aside',
    'nav',
    '[role="region"]',
    '[data-glide-boundary="group"]',
    '[class*="panel"]',
    '[class*="Panel"]',
    '[class*="modal"]',
    '[class*="Modal"]',
    '[class*="sidebar"]',
    '[class*="Sidebar"]',
    '[class*="toolbar"]',
    '[class*="Toolbar"]',
  ].join(', ');

  const PROFILE_TOKENS = Object.freeze({
    adhd: Object.freeze({
      accent: '#4f70ff',
      soft: 'rgba(79, 112, 255, 0.15)',
      bg: 'rgba(8, 8, 12, 0.95)',
      text: '#f8f8fb',
    }),
    dyslexia: Object.freeze({
      accent: '#10b981',
      soft: 'rgba(16, 185, 129, 0.15)',
      bg: 'rgba(8, 8, 12, 0.95)',
      text: '#f8f8fb',
    }),
    autism: Object.freeze({
      accent: '#9b6dff',
      soft: 'rgba(155, 109, 255, 0.15)',
      bg: 'rgba(8, 8, 12, 0.95)',
      text: '#f8f8fb',
    }),
  });

  const SITE_RULES = Object.freeze([
    Object.freeze({ host: 'drive.google.com', name: 'Google Drive', type: 'cloud_storage' }),
    Object.freeze({ host: 'docs.google.com', name: 'Google Docs', type: 'document_editor' }),
    Object.freeze({ host: 'mail.google.com', name: 'Gmail', type: 'email' }),
    Object.freeze({ host: 'classroom.google.com', name: 'Google Classroom', type: 'classroom' }),
    Object.freeze({ host: 'youtube.com', name: 'YouTube', type: 'video_platform' }),
    Object.freeze({ host: 'amazon.', name: 'Amazon', type: 'shopping' }),
    Object.freeze({ host: 'flipkart.', name: 'Flipkart', type: 'shopping' }),
    Object.freeze({ host: 'github.com', name: 'GitHub', type: 'developer_platform' }),
    Object.freeze({ host: 'leetcode.com', name: 'LeetCode', type: 'coding_platform' }),
    Object.freeze({ host: 'codeforces.com', name: 'Codeforces', type: 'coding_platform' }),
  ]);

  const INTENT_CONFIG = Object.freeze([
    Object.freeze({
      name: 'upload',
      patterns: ['upload', 'attach', 'assignment', 'document', 'file', 'pdf', 'resume'],
      controlHints: ['upload', 'attach', 'browse', 'new', 'add', 'create', 'submit'],
      regionHints: ['upload', 'assignment', 'document'],
    }),
    Object.freeze({
      name: 'search',
      patterns: ['search', 'find', 'locate', 'look', 'filter', 'open latest'],
      controlHints: ['search', 'find', 'filter', 'open', 'recent', 'view'],
      regionHints: ['search', 'find', 'results', 'filters'],
    }),
    Object.freeze({
      name: 'pay',
      patterns: ['pay', 'bill', 'checkout', 'purchase', 'buy', 'order'],
      controlHints: ['pay', 'checkout', 'billing', 'continue', 'place order', 'purchase'],
      regionHints: ['payment', 'billing', 'checkout', 'order'],
    }),
    Object.freeze({
      name: 'watch',
      patterns: ['watch', 'play', 'video', 'lecture', 'course'],
      controlHints: ['play', 'watch', 'video', 'resume', 'continue'],
      regionHints: ['player', 'video', 'watch', 'lecture'],
    }),
    Object.freeze({
      name: 'login',
      patterns: ['login', 'log in', 'sign in', 'signin', 'account'],
      controlHints: ['sign in', 'log in', 'continue', 'next', 'account'],
      regionHints: ['login', 'sign in', 'account', 'password', 'email'],
    }),
    Object.freeze({
      name: 'download',
      patterns: ['download', 'export', 'save', 'copy'],
      controlHints: ['download', 'export', 'save', 'copy'],
      regionHints: ['download', 'export', 'save'],
    }),
    Object.freeze({
      name: 'share',
      patterns: ['share', 'send', 'invite'],
      controlHints: ['share', 'send', 'invite'],
      regionHints: ['share', 'invite'],
    }),
    Object.freeze({
      name: 'create',
      patterns: ['create', 'new', 'add', 'make', 'compose', 'start'],
      controlHints: ['new', 'add', 'create', 'compose', 'start', 'plus'],
      regionHints: ['new', 'create', 'compose'],
    }),
    Object.freeze({
      name: 'open',
      patterns: ['open', 'view', 'read', 'launch', 'details', 'enter'],
      controlHints: ['open', 'view', 'details', 'continue', 'launch'],
      regionHints: ['files', 'results', 'documents', 'items', 'list', 'grid'],
    }),
    Object.freeze({
      name: 'edit',
      patterns: ['edit', 'rename', 'update', 'change', 'modify', 'manage'],
      controlHints: ['edit', 'rename', 'change', 'update', 'manage'],
      regionHints: ['details', 'settings', 'profile', 'document'],
    }),
    Object.freeze({
      name: 'delete',
      patterns: ['delete', 'remove', 'trash', 'discard'],
      controlHints: ['delete', 'remove', 'trash', 'discard'],
      regionHints: ['trash', 'remove', 'delete'],
    }),
    Object.freeze({
      name: 'fill',
      patterns: ['fill', 'form', 'apply', 'submit', 'enter'],
      controlHints: ['continue', 'next', 'submit', 'apply', 'save'],
      regionHints: ['form', 'application', 'details'],
    }),
  ]);

  let activeMissionState = null;
  let missionCleanupFns = [];
  let refreshTimer = null;
  const missionPlanCache = new Map();
  let aiPlanCooldownUntil = 0;
  let refreshInFlight = false;

  async function applyMissionAgent(mission, profile = 'adhd') {
    const previousState = activeMissionState;
    restoreMissionAgent();

    const normalizedMission = normalizeText(mission);
    if (!normalizedMission) {
      return { active: false, error: 'Enter a task for Mission Mode.' };
    }

    const siteContext = detectSiteContext();
    const parsedMission = parseMission(normalizedMission, siteContext);
    const candidates = collectCandidates(parsedMission);
    if (candidates.length === 0) {
      return { active: false, error: 'Glide could not find a clear path on this page.' };
    }

    const visualContext = await buildMissionVisualContext(parsedMission, candidates, profile);
    const aiPlan = await requestAIMissionPlan(parsedMission, visualContext, profile);
    const aiPrimary = aiPlan?.used_ai
      ? findCandidateById(candidates, aiPlan?.selected_ids?.[0])
      : null;
    const primary = isSeedMissionCandidate(aiPrimary, parsedMission) ? aiPrimary : candidates[0];
    const provisionalRegion = findMissionRegion(primary.element);
    const path = buildMissionPath(parsedMission, provisionalRegion, candidates, aiPlan, primary);
    const current = path[0] || primary;
    const region = findMissionRegion(current.element);
    const nextSteps = path.slice(1, 1 + MAX_SECONDARY);
    const localGuidance = buildMissionGuidance(path, parsedMission, siteContext);
    const usingAIGuidance = Boolean(aiPlan?.used_ai);
    const nextStepHint = usingAIGuidance
      ? (aiPlan?.next_step || localGuidance.nextStepHint)
      : localGuidance.nextStepHint;

    injectMissionStyles(profile);
    markMissionElement(current.element, MISSION_PRIMARY_ATTR);

    const dimmedCount = dimAroundMission(region, current.element);
    if (shouldFocusMissionTarget(current.element, previousState?.currentElement || null)) {
      focusMissionTarget(current.element);
    }

    const hudRefs = mountMissionHud(profile, normalizedMission, current, path.length, nextStepHint, aiPlan?.used_ai ? (aiPlan?.confidence || 0) : 0);
    installMissionProgressWatchers(current, region);

    activeMissionState = {
      active: true,
      mission: normalizedMission,
      profile,
      intent: parsedMission.primaryIntent,
      siteName: usingAIGuidance ? (aiPlan?.site_name || siteContext.siteName) : siteContext.siteName,
      siteType: usingAIGuidance ? (aiPlan?.site_type || siteContext.siteType) : siteContext.siteType,
      pageTitle: siteContext.pageTitle,
      taskSummary: usingAIGuidance
        ? (aiPlan?.task_summary || localGuidance.taskSummary || buildFallbackTaskSummary(parsedMission, siteContext))
        : (localGuidance.taskSummary || aiPlan?.task_summary || buildFallbackTaskSummary(parsedMission, siteContext)),
      pageAnalysis: usingAIGuidance ? (aiPlan?.page_analysis || siteContext.pageSummary) : siteContext.pageSummary,
      regionLabel: getRegionLabel(region),
      dimmedCount,
      candidateCount: candidates.length,
      usedAi: Boolean(aiPlan?.used_ai),
      totalSteps: path.length,
      currentStepIndex: 1,
      currentStepLabel: current.label || 'Highlighted target',
      currentStepDescriptor: current.descriptor,
      currentElement: current.element,
      pathLabels: path.map((step) => step.label || 'Next step'),
      nextLabels: nextSteps.map((step) => step.label || 'Next step'),
      nextStepHint,
      reasoning: usingAIGuidance
        ? (aiPlan?.reasoning || localGuidance.reasoning)
        : localGuidance.reasoning,
      lastInteractionAt: previousState?.lastInteractionAt || Date.now(),
      lastRefreshAt: previousState?.lastRefreshAt || 0,
      hudRefs,
    };

    updateMissionHud();
    return getMissionStatus();
  }

  function restoreMissionAgent() {
    if (refreshTimer) {
      clearTimeout(refreshTimer);
      refreshTimer = null;
    }

    for (const cleanup of missionCleanupFns.splice(0)) {
      try {
        cleanup();
      } catch (_) {
        // Ignore cleanup errors
      }
    }

    document.getElementById(MISSION_STYLE_ID)?.remove();
    document.getElementById(MISSION_HUD_ID)?.remove();

    clearMissionAttr(MISSION_PRIMARY_ATTR);
    clearMissionAttr(MISSION_SECONDARY_ATTR);
    clearMissionAttr(MISSION_REGION_ATTR);
    clearMissionAttr(MISSION_DIM_ATTR);

    activeMissionState = null;
  }

  function getMissionStatus() {
    if (!activeMissionState) {
      return { active: false };
    }

    return {
      active: true,
      mission: activeMissionState.mission,
      profile: activeMissionState.profile,
      intent: activeMissionState.intent,
      siteName: activeMissionState.siteName,
      siteType: activeMissionState.siteType,
      pageTitle: activeMissionState.pageTitle,
      taskSummary: activeMissionState.taskSummary,
      pageAnalysis: activeMissionState.pageAnalysis,
      regionLabel: activeMissionState.regionLabel,
      dimmedCount: activeMissionState.dimmedCount,
      candidateCount: activeMissionState.candidateCount,
      usedAi: Boolean(activeMissionState.usedAi),
      totalSteps: activeMissionState.totalSteps,
      currentStepIndex: activeMissionState.currentStepIndex,
      currentStepLabel: activeMissionState.currentStepLabel,
      currentStepDescriptor: activeMissionState.currentStepDescriptor,
      pathLabels: [...activeMissionState.pathLabels],
      nextLabels: [...activeMissionState.nextLabels],
      nextStepHint: activeMissionState.nextStepHint,
      reasoning: activeMissionState.reasoning,
    };
  }

  function clearMissionAttr(attribute) {
    document.querySelectorAll(`[${attribute}]`).forEach((element) => {
      element.removeAttribute(attribute);
    });
  }

  function injectMissionStyles(profile) {
    const existing = document.getElementById(MISSION_STYLE_ID);
    if (existing) existing.remove();

    const tokens = PROFILE_TOKENS[profile] || PROFILE_TOKENS.adhd;
    const style = document.createElement('style');
    style.id = MISSION_STYLE_ID;
    style.textContent = `
      @keyframes glide-pulse {
        /* Opacity 1.0 → 0.6 → 1.0 on the outline, no position change.
           The ring stays geometrically still — only its presence pulses.
           This matches the senior judge spec: "no position change." */
        0%, 100% { outline-color: ${tokens.accent}; }
        50%       { outline-color: ${tokens.soft}; }
      }

      [${MISSION_PRIMARY_ATTR}="true"] {
        position: relative !important;
        z-index: 2147482000 !important;
        outline: 2px solid ${tokens.accent} !important;
        outline-offset: 3px !important;
        border-radius: 12px !important;
        scroll-margin-top: 80px !important;
        animation: glide-pulse 1.5s ease-in-out 2 !important;
      }

      [${MISSION_DIM_ATTR}="true"] {
        opacity: 0.72 !important;
        transition: opacity 0.2s ease !important;
      }

      #${MISSION_HUD_ID} {
        position: fixed !important;
        bottom: 24px !important;
        left: 50% !important;
        transform: translateX(-50%) !important;
        z-index: 2147483200 !important;
        width: min(440px, calc(100vw - 32px)) !important;
        border-radius: 20px !important;
        background: var(--glide-hud-bg, rgba(8, 8, 12, 0.94)) !important;
        color: #f8f8fb !important;
        box-shadow: 0 12px 48px rgba(0, 0, 0, 0.5) !important;
        backdrop-filter: blur(16px) !important;
        border: 1px solid rgba(255, 255, 255, 0.08) !important;
        font-family: -apple-system, BlinkMacSystemFont, 'Inter', sans-serif !important;
        line-height: 1.5 !important;
        overflow: hidden !important;
      }

      #${MISSION_HUD_ID} .glide-mission-bar {
        display: flex !important;
        align-items: center !important;
        gap: 14px !important;
        min-height: 56px !important;
        padding: 0 16px 0 20px !important;
      }

      #${MISSION_HUD_ID} .glide-mission-bar-icon {
        width: 8px !important;
        height: 8px !important;
        background: ${tokens.accent} !important;
        border-radius: 50% !important;
        flex-shrink: 0 !important;
        box-shadow: 0 0 10px ${tokens.soft} !important;
      }

      #${MISSION_HUD_ID} .glide-mission-bar-label {
        flex: 1 !important;
        font-size: 13px !important;
        font-weight: 600 !important;
        color: #f8f8fb !important;
      }

      #${MISSION_HUD_ID} .glide-mission-bar-step {
        font-size: 10px !important;
        font-weight: 800 !important;
        text-transform: uppercase !important;
        letter-spacing: 0.05em !important;
        color: ${tokens.accent} !important;
        background: ${tokens.soft} !important;
        padding: 4px 10px !important;
        border-radius: 99px !important;
        flex-shrink: 0 !important;
      }

      #${MISSION_HUD_ID} .glide-mission-btn {
        border: 1px solid rgba(255, 255, 255, 0.1) !important;
        background: rgba(255, 255, 255, 0.05) !important;
        color: #f8f8fb !important;
        border-radius: 10px !important;
        padding: 8px 16px !important;
        cursor: pointer !important;
        font-size: 11px !important;
        font-weight: 700 !important;
        transition: all 0.2s ease !important;
      }

      #${MISSION_HUD_ID} .glide-mission-btn:hover {
        background: rgba(255, 255, 255, 0.1) !important;
        border-color: rgba(255, 255, 255, 0.2) !important;
      }

      #${MISSION_HUD_ID} .glide-mission-confidence {
        font-size: 9px !important;
        font-weight: 800 !important;
        color: #9494a5 !important;
        text-transform: uppercase !important;
        letter-spacing: 0.05em !important;
      }
        padding: 2px 6px !important;
        flex-shrink: 0 !important;
        letter-spacing: 0.03em !important;
      }
    `;

    document.head.appendChild(style);
  }

  function parseMission(mission, siteContext = null) {
    const lowered = mission.toLowerCase();
    const rawKeywords = lowered
      .split(/[^a-z0-9]+/)
      .map((token) => token.trim())
      .filter((token) => token.length > 1 && !STOP_WORDS.has(token));

    const intents = INTENT_CONFIG
      .map((intent) => ({
        ...intent,
        matchScore: getIntentMatchScore(intent, lowered, rawKeywords),
      }))
      .filter((intent) => intent.matchScore > 0)
      .sort((left, right) => right.matchScore - left.matchScore);

    const primaryIntentConfig = intents[0] || null;
    const actionTerms = primaryIntentConfig
      ? uniqueTerms([
        ...primaryIntentConfig.patterns,
        ...primaryIntentConfig.controlHints,
      ])
      : [];
    const actionTokens = new Set(actionTerms.flatMap(splitTerms));
    const objectTerms = rawKeywords.filter((keyword) => !actionTokens.has(keyword));
    const keywords = uniqueTerms([
      ...rawKeywords,
      ...actionTerms,
      ...(primaryIntentConfig?.regionHints || []),
      ...objectTerms,
    ]);

    return {
      mission: lowered,
      keywords,
      rawKeywords,
      actionTerms,
      objectTerms,
      intents,
      primaryIntent: primaryIntentConfig?.name || 'general',
      domain: window.location.hostname,
      siteContext: siteContext || detectSiteContext(),
    };
  }

  function detectSiteContext() {
    const host = window.location.hostname.toLowerCase();
    const pageTitle = normalizeText(document.title).slice(0, 120);
    const matchedRule = SITE_RULES.find((rule) => host.includes(rule.host));
    const siteName = matchedRule?.name || inferSiteName(host, pageTitle);
    const siteType = matchedRule?.type || inferSiteType(host);
    const visibleSections = collectVisibleSections();
    const topControls = collectPrimaryControls();
    const pageSignals = collectPageSignals();
    const pageSummaryParts = [];

    if (visibleSections.length) {
      pageSummaryParts.push(`Visible sections: ${visibleSections.join(', ')}`);
    }
    if (topControls.length) {
      pageSummaryParts.push(`Primary controls: ${topControls.join(', ')}`);
    }
    if (pageSignals.length) {
      pageSummaryParts.push(`Page signals: ${pageSignals.join(', ')}`);
    }

    return {
      host,
      siteName,
      siteType,
      pageTitle,
      visibleSections,
      topControls,
      pageSignals,
      pageSummary: pageSummaryParts.join('. ').slice(0, 420),
    };
  }

  function inferSiteName(host, pageTitle) {
    const titleBits = String(pageTitle || '')
      .split(/[-|]/)
      .map((part) => normalizeText(part))
      .filter(Boolean);

    if (titleBits.length) {
      return titleBits[0].slice(0, 60);
    }

    const hostBits = host.replace(/^www\./, '').split('.');
    return hostBits[0]
      ? hostBits[0].replace(/[-_]/g, ' ').replace(/\b\w/g, (match) => match.toUpperCase())
      : 'This website';
  }

  function inferSiteType(host) {
    if (/drive|dropbox|onedrive|box\.com/.test(host)) return 'cloud_storage';
    if (/youtube|vimeo|coursera|udemy/.test(host) || document.querySelector('video')) return 'video_platform';
    if (/docs|notion|confluence/.test(host)) return 'document_editor';
    if (/mail|outlook/.test(host)) return 'email';
    if (/amazon|flipkart|ebay|walmart|myntra/.test(host)) return 'shopping';
    if (/github|gitlab|leetcode|codeforces/.test(host)) return 'developer_platform';
    if (document.querySelector('form input, form textarea, form select')) return 'form_workflow';
    return 'general_web';
  }

  function collectVisibleSections() {
    const labels = [];
    const seen = new Set();
    const sectionSelector = [
      'main h1',
      'main h2',
      'main h3',
      '[role="main"] h1',
      '[role="main"] h2',
      '[role="main"] h3',
      'main summary',
      '[role="dialog"] h1',
      '[role="dialog"] h2',
      '[role="dialog"] summary',
    ].join(', ');

    document.querySelectorAll(sectionSelector).forEach((element) => {
      if (!isMissionVisible(element)) return;
      const label = normalizeText(element.textContent || '').slice(0, 48);
      if (!label || label.length < 3 || seen.has(label)) return;
      seen.add(label);
      labels.push(label);
    });

    if (labels.length === 0) {
      document.querySelectorAll(REGION_SELECTOR).forEach((region) => {
        if (!isMissionVisible(region)) return;
        const label = getRegionLabel(region);
        if (!label || label.length < 3 || seen.has(label)) return;
        seen.add(label);
        labels.push(label);
      });
    }

    return labels.slice(0, 6);
  }

  function collectPrimaryControls() {
    const seen = new Set();
    return Array.from(document.querySelectorAll('button, [role="button"], a[href], summary'))
      .filter(isMissionVisible)
      .map((element) => buildCandidateMeta(element))
      .filter((meta) => isActionCandidate(meta))
      .filter((meta) => !meta.isContentCard)
      .sort((left, right) => getCommandPriority(right) - getCommandPriority(left))
      .map((meta) => meta.label.slice(0, 40))
      .filter((label) => {
        if (!label || label.length < 2 || seen.has(label)) return false;
        seen.add(label);
        return true;
      })
      .slice(0, 6);
  }

  function collectPageSignals() {
    const signals = [];
    const main = document.querySelector('main, [role="main"]');
    const forms = document.querySelectorAll('form, [role="form"]').length;
    const dialogs = document.querySelectorAll('dialog, [role="dialog"]').length;
    const videos = document.querySelectorAll('video').length;
    const grids = document.querySelectorAll('[role="grid"], [role="table"], [class*="grid"], [class*="Grid"]').length;

    if (main) signals.push('main content detected');
    if (forms > 0) signals.push(`${forms} form area${forms === 1 ? '' : 's'}`);
    if (dialogs > 0) signals.push(`${dialogs} dialog/menu area${dialogs === 1 ? '' : 's'}`);
    if (videos > 0) signals.push(`${videos} video player${videos === 1 ? '' : 's'}`);
    if (grids > 0) signals.push(`${Math.min(grids, 4)} grid/list area${grids === 1 ? '' : 's'}`);

    return signals.slice(0, 4);
  }

  function buildFallbackTaskSummary(parsedMission, siteContext) {
    const objectText = parsedMission.objectTerms.slice(0, 3).join(' ');
    const taskLabel = parsedMission.primaryIntent === 'general'
      ? normalizeText(parsedMission.mission)
      : `${parsedMission.primaryIntent}${objectText ? ` ${objectText}` : ''}`;
    return taskLabel.trim();
  }

  function getIntentMatchScore(intent, mission, keywords) {
    let score = 0;

    intent.patterns.forEach((pattern) => {
      if (mission.includes(pattern)) score += pattern.includes(' ') ? 7 : 5;
      if (keywords.includes(pattern)) score += 4;
    });

    intent.controlHints.forEach((hint) => {
      if (mission.includes(hint)) score += hint.includes(' ') ? 4 : 2;
    });

    return score;
  }

  function uniqueTerms(terms) {
    return [...new Set((terms || []).filter(Boolean))];
  }

  function splitTerms(text) {
    return String(text || '')
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .map((token) => token.trim())
      .filter(Boolean);
  }

  function countTermMatches(text, terms) {
    return uniqueTerms(terms).reduce((count, term) => {
      return count + (text.includes(term) ? 1 : 0);
    }, 0);
  }

  function collectCandidates(parsedMission) {
    const allScored = [];
    const seen = new Set();

    document.querySelectorAll(CANDIDATE_SELECTOR).forEach((element) => {
      if (!isMissionVisible(element)) return;
      if (element.closest(`#${MISSION_HUD_ID}, [data-glide-support="true"]`)) return;

      const meta = buildCandidateMeta(element);
      if (!meta.label && !meta.descriptor) return;

      const key = `${meta.tag}:${meta.label}:${meta.descriptor}`;
      if (seen.has(key)) return;

      const score = scoreCandidate(meta, parsedMission);
      seen.add(key);
      allScored.push({ ...meta, score });
    });

    // Primary pass: candidates with score > 0 (clear relevance signal)
    let candidates = allScored.filter((c) => c.score > 0);

    // Fallback pass: if nothing scored positively, include any interactive
    // element scoring above -20 (avoids completely irrelevant/disabled items).
    // This covers content-heavy pages (Wikipedia, docs) where all links are
    // navigation and score slightly negative due to the nav-item deduction.
    if (candidates.length === 0) {
      candidates = allScored
        .filter((c) => c.score > -20 && (c.isCommandLike || c.isFormField || c.tag === 'a'))
        .sort((a, b) => b.score - a.score)
        .slice(0, MAX_CANDIDATES);
    }

    return candidates
      .sort((left, right) => right.score - left.score)
      .map((candidate, index) => ({
        ...candidate,
        id: candidate.id || `candidate_${index + 1}`,
      }))
      .slice(0, MAX_CANDIDATES);
  }

  async function requestAIMissionPlan(parsedMission, visualContext, profile) {
    try {
      const siteContext = parsedMission.siteContext || detectSiteContext();
      const missionCandidates = Array.isArray(visualContext?.aiCandidates) && visualContext.aiCandidates.length > 0
        ? visualContext.aiCandidates
        : [];
      const cacheKey = buildMissionPlanCacheKey(parsedMission, missionCandidates, profile, siteContext);
      const cached = getCachedMissionPlan(cacheKey);
      if (cached) {
        return cached;
      }

      if (Date.now() < aiPlanCooldownUntil) {
        return null;
      }

      const response = await sendRuntimeMessage({
        type: 'MISSION_PLAN',
        mission: parsedMission.mission,
        profile,
        domain: parsedMission.domain,
        url: window.location.href,
        site_name: siteContext.siteName,
        site_type: siteContext.siteType,
        page_title: siteContext.pageTitle,
        page_summary: siteContext.pageSummary,
        visible_sections: siteContext.visibleSections,
        top_controls: siteContext.topControls,
        page_signals: siteContext.pageSignals,
        viewport_width: visualContext?.viewportWidth || window.innerWidth,
        viewport_height: visualContext?.viewportHeight || window.innerHeight,
        annotated_screenshot: visualContext?.annotatedScreenshot || '',
        candidates: missionCandidates.slice(0, 12).map(serializeMissionCandidate),
      });

      if (!response?.success || !response.result) {
        aiPlanCooldownUntil = Date.now() + AI_COOLDOWN_MS;
        return null;
      }

      const result = response.result;
      cacheMissionPlan(
        cacheKey,
        result,
        result.used_ai ? AI_PLAN_CACHE_TTL_MS : AI_FALLBACK_CACHE_TTL_MS
      );

      return result;
    } catch (_) {
      aiPlanCooldownUntil = Date.now() + AI_COOLDOWN_MS;
      return null;
    }
  }

  function buildMissionPlanCacheKey(parsedMission, candidates, profile, siteContext) {
    const candidateSignature = candidates
      .slice(0, 8)
      .map((candidate) => `${candidate.id}:${candidate.label}:${candidate.descriptor.slice(0, 40)}`)
      .join('|');

    return [
      profile,
      parsedMission.primaryIntent,
      parsedMission.mission,
      siteContext.host,
      siteContext.pageTitle,
      candidateSignature,
    ].join('::');
  }

  function getCachedMissionPlan(cacheKey) {
    const entry = missionPlanCache.get(cacheKey);
    if (!entry) return null;
    if (entry.expiresAt <= Date.now()) {
      missionPlanCache.delete(cacheKey);
      return null;
    }
    return entry.result;
  }

  function cacheMissionPlan(cacheKey, result, ttlMs) {
    missionPlanCache.set(cacheKey, {
      result,
      expiresAt: Date.now() + ttlMs,
    });
  }

  function serializeMissionCandidate(candidate) {
    return {
      id: candidate.id,
      vision_index: candidate.visionIndex || 0,
      label: candidate.label,
      descriptor: candidate.descriptor,
      href: candidate.href || '',
      tag: candidate.tag,
      role: candidate.role,
      type: candidate.type,
      center_x: roundRatio(candidate.centerX),
      center_y: roundRatio(candidate.centerY),
      width_ratio: roundRatio(candidate.widthRatio),
      height_ratio: roundRatio(candidate.heightRatio),
      is_action: isActionCandidate(candidate),
      is_selectable: isSelectableCandidate(candidate),
      is_form_field: Boolean(candidate.isFormField),
      is_command_like: Boolean(candidate.isCommandLike),
      is_toolbar_item: Boolean(candidate.isToolbarItem),
      is_dialog_item: Boolean(candidate.isDialogItem),
      is_header_item: Boolean(candidate.isHeaderItem),
      is_repeated_item: Boolean(candidate.isRepeatedItem),
      is_content_card: Boolean(candidate.isContentCard),
    };
  }

  async function buildMissionVisualContext(parsedMission, candidates, profile) {
    const aiCandidates = buildVisionCandidateList(parsedMission, candidates);
    if (aiCandidates.length === 0) {
      return {
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
        annotatedScreenshot: '',
        aiCandidates: [],
      };
    }

    const screenshotDataUrl = await captureMissionScreenshot();
    const annotatedScreenshot = screenshotDataUrl
      ? await createAnnotatedMissionScreenshot(screenshotDataUrl, aiCandidates, profile)
      : '';

    return {
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
      annotatedScreenshot,
      aiCandidates,
    };
  }

  function buildVisionCandidateList(parsedMission, candidates) {
    const viewportCandidates = candidates.filter((candidate) => isCandidateInViewport(candidate));
    const workingCandidates = viewportCandidates.length > 0
      ? viewportCandidates
      : candidates.slice(0, MAX_VISION_CANDIDATES);
    const selected = [];
    const seen = new Set();
    const pushCandidates = (items, limit) => {
      let remaining = Math.max(limit, 0);
      items.forEach((candidate) => {
        if (selected.length >= MAX_VISION_CANDIDATES || remaining <= 0) return;
        if (!candidate || seen.has(candidate.element)) return;
        seen.add(candidate.element);
        selected.push(candidate);
        remaining -= 1;
      });
    };

    const allowedViewportCandidates = workingCandidates.filter((candidate) => !shouldSkipPathCandidate(candidate, parsedMission));
    const commandCandidates = allowedViewportCandidates.filter((candidate) =>
      isActionCandidate(candidate) || candidate.isCommandLike
    );
    const fieldCandidates = allowedViewportCandidates.filter((candidate) => isFieldCandidate(candidate));
    const selectableCandidates = allowedViewportCandidates.filter((candidate) =>
      isSelectableCandidate(candidate) || candidate.isContentCard
    );
    const objectMatches = allowedViewportCandidates.filter((candidate) =>
      matchesMissionObject(candidate, parsedMission)
    );

    if (['upload', 'create', 'share', 'download'].includes(parsedMission.primaryIntent)) {
      pushCandidates(objectMatches.filter((candidate) => candidate.isCommandLike || isActionCandidate(candidate)), 3);
      pushCandidates(commandCandidates.filter((candidate) => candidate.isCommandLike), 4);
      pushCandidates(fieldCandidates, 2);
    } else if (parsedMission.primaryIntent === 'search') {
      pushCandidates(fieldCandidates.filter((candidate) => candidate.type === 'search'), 2);
      pushCandidates(commandCandidates.filter((candidate) => /search|find|filter/.test(candidate.descriptor)), 3);
      pushCandidates(objectMatches, 2);
    } else if (parsedMission.primaryIntent === 'login') {
      pushCandidates(fieldCandidates.filter((candidate) => /email|user|password|phone/.test(candidate.descriptor)), 3);
      pushCandidates(commandCandidates.filter((candidate) => /sign in|log in|login|continue|next/.test(candidate.descriptor)), 2);
    } else if (parsedMission.primaryIntent === 'pay') {
      pushCandidates(fieldCandidates.filter((candidate) => /card|payment|billing|address|zip|postal|amount/.test(candidate.descriptor)), 4);
      pushCandidates(commandCandidates.filter((candidate) => /pay|checkout|continue|order|purchase/.test(candidate.descriptor)), 2);
    } else if (parsedMission.primaryIntent === 'fill') {
      pushCandidates(fieldCandidates, 5);
      pushCandidates(commandCandidates.filter((candidate) => /continue|next|submit|save|apply/.test(candidate.descriptor)), 2);
    } else if (['open', 'watch', 'edit', 'delete'].includes(parsedMission.primaryIntent)) {
      pushCandidates(objectMatches, 4);
      pushCandidates(selectableCandidates, 3);
      pushCandidates(commandCandidates, 2);
    } else {
      pushCandidates(commandCandidates, 4);
      pushCandidates(fieldCandidates, 2);
      pushCandidates(objectMatches, 2);
      pushCandidates(selectableCandidates, 2);
    }

    pushCandidates(allowedViewportCandidates, MAX_VISION_CANDIDATES);

    return selected
      .slice(0, MAX_VISION_CANDIDATES)
      .map((candidate, index) => enrichVisionCandidate(candidate, index + 1));
  }

  function enrichVisionCandidate(candidate, visionIndex) {
    const rect = candidate.rect || candidate.element.getBoundingClientRect();
    const viewportWidth = Math.max(window.innerWidth, 1);
    const viewportHeight = Math.max(window.innerHeight, 1);
    const centerX = clampNumber((rect.left + (rect.width / 2)) / viewportWidth, 0, 1);
    const centerY = clampNumber((rect.top + (rect.height / 2)) / viewportHeight, 0, 1);
    return {
      ...candidate,
      rect,
      visionIndex,
      centerX,
      centerY,
      widthRatio: clampNumber(rect.width / viewportWidth, 0, 1),
      heightRatio: clampNumber(rect.height / viewportHeight, 0, 1),
    };
  }

  function isCandidateInViewport(candidate) {
    if (!candidate?.rect) return false;
    const { rect } = candidate;
    return rect.width >= 16
      && rect.height >= 16
      && rect.bottom >= 0
      && rect.right >= 0
      && rect.top <= window.innerHeight
      && rect.left <= window.innerWidth;
  }

  async function captureMissionScreenshot() {
    const response = await sendRuntimeMessage({ type: 'CAPTURE_VISIBLE_TAB' });
    return response?.success ? response.screenshotDataUrl || '' : '';
  }

  async function createAnnotatedMissionScreenshot(screenshotDataUrl, visionCandidates, profile) {
    if (!screenshotDataUrl || !Array.isArray(visionCandidates) || visionCandidates.length === 0) {
      return '';
    }

    try {
      const image = await loadImageFromDataUrl(screenshotDataUrl);
      const widthScale = Math.min(1, MAX_ANNOTATED_SCREENSHOT_WIDTH / Math.max(image.naturalWidth || image.width || 1, 1));
      const canvasWidth = Math.max(1, Math.round((image.naturalWidth || image.width) * widthScale));
      const canvasHeight = Math.max(1, Math.round((image.naturalHeight || image.height) * widthScale));
      const canvas = document.createElement('canvas');
      canvas.width = canvasWidth;
      canvas.height = canvasHeight;
      const context = canvas.getContext('2d');
      if (!context) return '';

      const tokens = PROFILE_TOKENS[profile] || PROFILE_TOKENS.adhd;
      const scaleX = canvasWidth / Math.max(window.innerWidth, 1);
      const scaleY = canvasHeight / Math.max(window.innerHeight, 1);

      context.drawImage(image, 0, 0, canvasWidth, canvasHeight);

      visionCandidates.forEach((candidate) => {
        drawMissionAnnotation(context, candidate, tokens, scaleX, scaleY);
      });

      return canvas.toDataURL('image/jpeg', 0.82);
    } catch (_) {
      return '';
    }
  }

  function drawMissionAnnotation(context, candidate, tokens, scaleX, scaleY) {
    const rect = candidate.rect;
    const x = clampNumber(rect.left * scaleX, 0, context.canvas.width - 1);
    const y = clampNumber(rect.top * scaleY, 0, context.canvas.height - 1);
    const width = clampNumber(rect.width * scaleX, 22, context.canvas.width - x);
    const height = clampNumber(rect.height * scaleY, 18, context.canvas.height - y);
    const badgeSize = Math.max(22, Math.min(34, Math.round(Math.min(width, height) * 0.7)));
    const badgeX = clampNumber(x + 10, 12, context.canvas.width - badgeSize - 6);
    const badgeY = clampNumber(y + 10, 12, context.canvas.height - badgeSize - 6);

    context.save();
    context.lineWidth = 4;
    context.strokeStyle = tokens.accent;
    context.fillStyle = 'rgba(255, 255, 255, 0.18)';
    context.beginPath();
    context.roundRect(x, y, width, height, 12);
    context.fill();
    context.stroke();

    context.fillStyle = tokens.accent;
    context.beginPath();
    context.roundRect(badgeX, badgeY, badgeSize, badgeSize, 999);
    context.fill();

    context.fillStyle = '#ffffff';
    context.font = `700 ${Math.max(14, Math.round(badgeSize * 0.5))}px sans-serif`;
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillText(String(candidate.visionIndex), badgeX + (badgeSize / 2), badgeY + (badgeSize / 2) + 1);
    context.restore();
  }

  function loadImageFromDataUrl(dataUrl) {
    return new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = reject;
      image.src = dataUrl;
    });
  }

  function roundRatio(value) {
    return Math.round((Number(value) || 0) * 1000) / 1000;
  }

  function clampNumber(value, min, max) {
    return Math.min(Math.max(value, min), max);
  }

  function findCandidateById(candidates, candidateId) {
    if (!candidateId) return null;
    return (candidates || []).find((candidate) => candidate.id === candidateId) || null;
  }

  function buildCandidateMeta(element) {
    const rect = element.getBoundingClientRect();
    const tag = element.tagName.toLowerCase();
    const type = (element.getAttribute('type') || tag).toLowerCase();
    const role = (element.getAttribute('role') || '').toLowerCase();
    const href = element.getAttribute('href') || '';
    const label = extractLabel(element);
    const region = findMissionRegion(element);
    const datasetText = normalizeText(Object.values(element.dataset || {}).join(' '));
    const contextText = collectAncestorLabels(element);
    const descriptor = normalizeText([
      label,
      getRegionLabel(region),
      element.getAttribute('aria-label'),
      element.getAttribute('aria-description'),
      element.getAttribute('aria-roledescription'),
      element.getAttribute('aria-controls'),
      element.getAttribute('title'),
      element.getAttribute('placeholder'),
      element.getAttribute('name'),
      element.getAttribute('id'),
      element.getAttribute('value'),
      element.getAttribute('href'),
      element.getAttribute('data-tooltip'),
      datasetText,
      typeof element.className === 'string' ? element.className : '',
      contextText,
      nearestHeadingText(element),
    ].join(' ')).toLowerCase();
    const isToolbarItem = Boolean(element.closest('[role="toolbar"], [class*="toolbar"], [class*="Toolbar"]'));
    const isDialogItem = Boolean(element.closest('[role="dialog"], dialog, [class*="menu"], [class*="Menu"], [class*="modal"], [class*="Modal"]'));
    const isNavItem = Boolean(element.closest('nav, [role="navigation"], [class*="sidebar"], [class*="Sidebar"]'));
    const isHeaderItem = Boolean(element.closest('header, [id*="masthead"], [class*="masthead"], [class*="topbar"], [id*="header"]'));
    const isMenuTrigger = element.getAttribute('aria-haspopup') === 'true'
      || Boolean(element.getAttribute('aria-haspopup'));
    const isRepeatedItem = isRepeatedCollectionItem(element);
    const isFormField = ['input', 'textarea', 'select'].includes(tag);
    const isCommandLike = isCommandLikeElement({
      element,
      tag,
      type,
      role,
      href,
      label,
      descriptor,
      isToolbarItem,
      isDialogItem,
      isNavItem,
      isHeaderItem,
      isMenuTrigger,
      isRepeatedItem,
      isFormField,
    });
    const isContentCard = isContentCardElement(element, href, label, descriptor, isRepeatedItem, isCommandLike);

    return {
      element,
      tag,
      type,
      role,
      href,
      label,
      descriptor,
      rect,
      isToolbarItem,
      isDialogItem,
      isNavItem,
      isHeaderItem,
      isMenuTrigger,
      isRepeatedItem,
      isFormField,
      isCommandLike,
      isSelectable: isSelectableElement(element, role, tag, type),
      isContentCard,
    };
  }

  function scoreCandidate(meta, parsedMission) {
    let score = 0;
    const label = meta.label.toLowerCase();
    const descriptor = meta.descriptor.toLowerCase();
    const combined = `${label} ${descriptor}`.trim();
    const commandFirstIntent = ['upload', 'search', 'pay', 'login', 'download', 'share', 'create', 'fill'].includes(parsedMission.primaryIntent);
    const mixedIntent = ['edit', 'delete'].includes(parsedMission.primaryIntent);

    if (label === parsedMission.mission) {
      score += 22;
    } else if (label.includes(parsedMission.mission)) {
      score += 14;
    } else if (descriptor.includes(parsedMission.mission)) {
      score += 8;
    }

    score += countTermMatches(label, parsedMission.actionTerms) * 8;
    score += countTermMatches(descriptor, parsedMission.actionTerms) * 4;
    score += countTermMatches(label, parsedMission.objectTerms) * 5;
    score += countTermMatches(descriptor, parsedMission.objectTerms) * 3;

    parsedMission.keywords.forEach((keyword) => {
      if (label.includes(keyword)) {
        score += 6;
      } else if (descriptor.includes(keyword)) {
        score += 2;
      }
    });

    parsedMission.intents.forEach((intent) => {
      intent.controlHints.forEach((hint) => {
        if (label.includes(hint)) {
          score += 8;
        } else if (descriptor.includes(hint)) {
          score += 4;
        }
      });

      intent.regionHints.forEach((hint) => {
        if (descriptor.includes(hint)) {
          score += 3;
        }
      });

      if (intent.name === 'upload' && meta.type === 'file') score += 18;
      if (intent.name === 'search' && meta.type === 'search') score += 18;
      if (intent.name === 'login' && ['password', 'email'].includes(meta.type)) score += 14;
      if (intent.name === 'pay' && /card|billing|payment|address|zip|postal/.test(descriptor)) score += 10;
      if (intent.name === 'watch' && /play|watch|video/.test(descriptor)) score += 12;
      if (intent.name === 'download' && /download|export|save/.test(descriptor)) score += 12;
    });

    if (matchesActionAndObject(meta, parsedMission)) score += 10;
    if (parsedMission.objectTerms.length > 0 && parsedMission.objectTerms.every((term) => combined.includes(term))) score += 8;
    if (parsedMission.rawKeywords.length > 0 && parsedMission.rawKeywords.every((term) => combined.includes(term))) score += 10;

    score += getIntentSpecificScore(meta, parsedMission);
    score += getDomainSpecificScore(meta, parsedMission);

    if (meta.isCommandLike) score += commandFirstIntent ? 12 : 5;
    if (meta.isRepeatedItem && !meta.isCommandLike) score -= commandFirstIntent ? 16 : 8;
    if ((meta.tag === 'a' || meta.role === 'link') && !meta.isCommandLike) {
      score -= commandFirstIntent ? 12 : 4;
    }
    if (meta.isFormField && ['login', 'pay', 'fill', 'search', 'upload'].includes(parsedMission.primaryIntent)) score += 6;
    if (isActionCandidate(meta)) score += 2;
    if (meta.isSelectable && ['open', 'edit', 'delete'].includes(parsedMission.primaryIntent)) score += 6;
    if (meta.isToolbarItem) score += ['upload', 'create', 'share', 'download'].includes(parsedMission.primaryIntent) ? 6 : 2;
    if (meta.isDialogItem) score += ['upload', 'share', 'delete', 'edit', 'pay', 'login'].includes(parsedMission.primaryIntent) ? 6 : 2;
    if (meta.isMenuTrigger && ['upload', 'create', 'share', 'download', 'edit', 'delete'].includes(parsedMission.primaryIntent)) score += 8;
    if (meta.isHeaderItem && ['upload', 'create', 'share', 'download'].includes(parsedMission.primaryIntent)) score += 4;
    if (meta.element.closest('main, [role="main"], form, [role="dialog"]')) score += 2;
    if (meta.isNavItem && score < 16 && !['search'].includes(parsedMission.primaryIntent)) score -= 8;
    if (meta.isContentCard && !['watch', 'open'].includes(parsedMission.primaryIntent)) {
      score -= mixedIntent ? 10 : 22;
    }
    if (meta.element.closest('header, nav') && score < 12) score -= 6;
    if (meta.label.length > 80) score -= 2;
    if (meta.rect.width < 28 || meta.rect.height < 24) score -= 3;
    if (meta.element.disabled) score -= 20;

    return score;
  }

  function buildMissionPath(parsedMission, region, candidates, aiPlan = null, primaryCandidate = null) {
    const scopeToRegion = shouldScopeMissionRegion(region, parsedMission, primaryCandidate);
    const regionCandidates = candidates.filter((candidate) =>
      !scopeToRegion || !region || region.contains(candidate.element) || candidate.element === region
    );

    const fieldSteps = collectFieldSteps(region || document.body, parsedMission);
    const actionSteps = regionCandidates.filter(isActionCandidate);
    const interactiveSteps = regionCandidates.filter((candidate) =>
      isActionCandidate(candidate) || isSelectableCandidate(candidate)
    );
    const path = [];
    const seededCandidateIds = aiPlan?.used_ai ? (aiPlan.selected_ids || []) : [];
    pushTopSteps(path, seededCandidateIds
      .map((candidateId) => findCandidateById(regionCandidates, candidateId) || findCandidateById(candidates, candidateId))
      .filter((candidate) => isSeedMissionCandidate(candidate, parsedMission))
      .filter((candidate) => !shouldSkipPathCandidate(candidate, parsedMission))
      .filter(Boolean), MAX_PATH_STEPS, false);

    if (parsedMission.primaryIntent === 'login') {
      pushTopSteps(path, fieldSteps.filter((step) => /email|user|password/.test(step.descriptor)), 2, true);
      pushTopSteps(path, actionSteps, 1, false);
    } else if (parsedMission.primaryIntent === 'search') {
      pushTopSteps(path, fieldSteps.filter((step) => step.type === 'search' || /search|find|filter/.test(step.descriptor)), 1, true);
      pushTopSteps(path, actionSteps, 2, false);
    } else if (parsedMission.primaryIntent === 'upload') {
      pushTopSteps(path, actionSteps.filter(isYouTubeUploadAction), 2, false);
      pushTopSteps(path, actionSteps.filter(isStrongUploadAction), 2, false);
      pushTopSteps(path, fieldSteps.filter((step) => step.type === 'file' || /title|name|assignment|document|file/.test(step.descriptor)), 2, true);
      pushTopSteps(path, actionSteps.filter((step) => !isUploadNoise(step)), 1, false);
    } else if (parsedMission.primaryIntent === 'create') {
      pushTopSteps(path, actionSteps.filter((step) => /new|add|create|compose|start/.test(step.descriptor)), 2, false);
      pushTopSteps(path, fieldSteps, 1, true);
      pushTopSteps(path, actionSteps.filter((step) => /create|save|done|submit|continue/.test(step.descriptor)), 1, false);
    } else if (parsedMission.primaryIntent === 'open') {
      pushTopSteps(path, interactiveSteps.filter((step) => matchesMissionObject(step, parsedMission) || /open|view|details|continue|launch/.test(step.descriptor)), 3, false);
    } else if (parsedMission.primaryIntent === 'edit') {
      pushTopSteps(path, interactiveSteps.filter((step) => matchesMissionObject(step, parsedMission)), 1, false);
      pushTopSteps(path, actionSteps.filter((step) => /edit|rename|change|update|manage/.test(step.descriptor)), 2, false);
      pushTopSteps(path, fieldSteps, 1, true);
    } else if (parsedMission.primaryIntent === 'delete') {
      pushTopSteps(path, interactiveSteps.filter((step) => matchesMissionObject(step, parsedMission)), 1, false);
      pushTopSteps(path, actionSteps.filter((step) => /delete|remove|trash|discard/.test(step.descriptor)), 2, false);
    } else if (parsedMission.primaryIntent === 'pay') {
      pushTopSteps(path, fieldSteps.filter((step) => /address|billing|payment|card|zip|postal|cvv|amount/.test(step.descriptor)), 3, true);
      pushTopSteps(path, actionSteps, 1, false);
    } else if (parsedMission.primaryIntent === 'watch') {
      pushTopSteps(path, actionSteps.filter((step) => /play|watch|resume|video/.test(step.descriptor)), 2, false);
    } else if (parsedMission.primaryIntent === 'download') {
      pushTopSteps(path, actionSteps.filter((step) => /download|export|save|copy/.test(step.descriptor)), 2, false);
    } else if (parsedMission.primaryIntent === 'share') {
      pushTopSteps(path, actionSteps.filter((step) => /share|send|invite/.test(step.descriptor)), 2, false);
    } else if (parsedMission.primaryIntent === 'fill') {
      pushTopSteps(path, fieldSteps, 3, true);
      pushTopSteps(path, actionSteps.filter((step) => /continue|next|submit|apply|save/.test(step.descriptor)), 1, false);
    } else {
      pushTopSteps(path, interactiveSteps.filter((step) => matchesMissionObject(step, parsedMission)), 2, false);
      pushTopSteps(path, fieldSteps, 2, true);
      pushTopSteps(path, actionSteps, 2, false);
    }

    const fallbackSteps = ['open', 'watch', 'edit', 'delete'].includes(parsedMission.primaryIntent)
      ? regionCandidates.filter((candidate) =>
        !shouldSkipPathCandidate(candidate, parsedMission)
        && (isActionCandidate(candidate) || isSelectableCandidate(candidate))
      )
      : regionCandidates.filter((candidate) =>
        !shouldSkipPathCandidate(candidate, parsedMission)
        && (isActionCandidate(candidate) || isFieldCandidate(candidate))
      );

    pushTopSteps(path, fallbackSteps, MAX_PATH_STEPS, false);

    return path.slice(0, MAX_PATH_STEPS);
  }

  function collectFieldSteps(scope, parsedMission) {
    const fields = Array.from(scope.querySelectorAll(FIELD_SELECTOR))
      .filter(isMissionVisible)
      .map((element) => {
        const meta = buildCandidateMeta(element);
        let score = scoreCandidate(meta, parsedMission);
        const descriptor = meta.descriptor;

        if (parsedMission.primaryIntent === 'login' && /email|user|password/.test(descriptor)) score += 10;
        if (parsedMission.primaryIntent === 'search' && (meta.type === 'search' || /search|find|filter/.test(descriptor))) score += 10;
        if (parsedMission.primaryIntent === 'upload' && (meta.type === 'file' || /title|assignment|document|file/.test(descriptor))) score += 8;
        if (parsedMission.primaryIntent === 'pay' && /address|billing|payment|card|zip|postal|cvv|amount/.test(descriptor)) score += 8;
        if (parsedMission.primaryIntent === 'fill') score += 4;

        return { ...meta, score };
      })
      .filter((meta) => meta.score > 0);

    const topFields = fields
      .sort((left, right) => right.score - left.score)
      .slice(0, MAX_PATH_STEPS);

    return sortByDomOrder(topFields);
  }

  function pushTopSteps(path, candidates, limit, preferDomOrder) {
    if (!Array.isArray(candidates) || candidates.length === 0) return;

    const selected = candidates
      .filter((candidate) => !path.some((step) => step.element === candidate.element))
      .slice(0, limit);

    const ordered = preferDomOrder ? sortByDomOrder(selected) : selected;
    ordered.forEach((candidate) => {
      if (path.length < MAX_PATH_STEPS) {
        path.push(candidate);
      }
    });
  }

  function sortByDomOrder(candidates) {
    return [...candidates].sort((left, right) => {
      if (left.element === right.element) return 0;
      const position = left.element.compareDocumentPosition(right.element);
      if (position & Node.DOCUMENT_POSITION_FOLLOWING) return -1;
      if (position & Node.DOCUMENT_POSITION_PRECEDING) return 1;
      return 0;
    });
  }

  function isActionCandidate(candidate) {
    if (!candidate) return false;
    if (candidate.isFormField && ['submit', 'button', 'search'].includes(candidate.type)) return true;
    if (candidate.tag === 'button' || candidate.tag === 'summary') return true;
    if (['button', 'menuitem'].includes(candidate.role)) return true;
    if (candidate.role === 'tab') {
      return Boolean(candidate.isToolbarItem || candidate.isDialogItem || candidate.isHeaderItem);
    }
    return ((candidate.tag === 'a' || candidate.role === 'link') && Boolean(candidate.isCommandLike))
      || ['submit', 'button'].includes(candidate.type);
  }

  function isSelectableCandidate(candidate) {
    return Boolean(candidate?.isSelectable)
      || ['gridcell', 'row', 'treeitem', 'listitem', 'option'].includes(candidate?.role);
  }

  function isSelectableElement(element, role, tag, type) {
    return ['gridcell', 'row', 'treeitem', 'listitem', 'option'].includes(role)
      || (tag === 'li' && normalizeText(element.textContent || '').length > 0)
      || (tag === 'a' && normalizeText(element.textContent || '').length > 0)
      || (tag === 'input' && !['hidden', 'submit', 'button', 'reset', 'image'].includes(type));
  }

  function isFieldCandidate(candidate) {
    return Boolean(candidate?.isFormField)
      || ['input', 'textarea', 'select'].includes(candidate?.tag)
      || ['search', 'email', 'password', 'file'].includes(candidate?.type);
  }

  function getCommandPriority(meta) {
    let score = 0;
    if (meta.isCommandLike) score += 20;
    if (meta.isToolbarItem) score += 8;
    if (meta.isDialogItem) score += 7;
    if (meta.isHeaderItem) score += 4;
    if (meta.isMenuTrigger) score += 5;
    if (meta.isNavItem && !meta.isCommandLike) score -= 10;
    if (meta.isRepeatedItem && !meta.isCommandLike) score -= 12;
    if (meta.isContentCard) score -= 18;
    if (meta.rect.width < 28 || meta.rect.height < 24) score -= 4;
    return score;
  }

  function isSeedMissionCandidate(candidate, parsedMission) {
    if (!candidate || shouldSkipPathCandidate(candidate, parsedMission)) return false;
    const intent = parsedMission?.primaryIntent || 'general';

    if (['upload', 'create', 'share', 'download'].includes(intent)) {
      return isActionCandidate(candidate)
        && (candidate.isCommandLike || isStrongUploadAction(candidate));
    }

    if (intent === 'search') {
      return isFieldCandidate(candidate)
        || (isActionCandidate(candidate) && /search|find|filter/.test(candidate.descriptor));
    }

    if (intent === 'login') {
      return isFieldCandidate(candidate)
        || (isActionCandidate(candidate) && /sign in|log in|login|continue|next|account/.test(candidate.descriptor));
    }

    if (intent === 'pay') {
      return isFieldCandidate(candidate)
        || (isActionCandidate(candidate) && /pay|checkout|billing|purchase|order|continue/.test(candidate.descriptor));
    }

    if (intent === 'fill') {
      return isFieldCandidate(candidate) || isActionCandidate(candidate);
    }

    if (['open', 'watch'].includes(intent)) {
      return isSelectableCandidate(candidate) || isActionCandidate(candidate);
    }

    if (['edit', 'delete'].includes(intent)) {
      return matchesMissionObject(candidate, parsedMission)
        || isActionCandidate(candidate)
        || isSelectableCandidate(candidate);
    }

    return isActionCandidate(candidate) || isSelectableCandidate(candidate);
  }

  function matchesActionAndObject(meta, parsedMission) {
    if (!parsedMission.actionTerms.length || !parsedMission.objectTerms.length) return false;
    const combined = `${meta.label} ${meta.descriptor}`.toLowerCase();
    return parsedMission.actionTerms.some((term) => combined.includes(term))
      && parsedMission.objectTerms.some((term) => combined.includes(term));
  }

  function matchesMissionObject(meta, parsedMission) {
    if (!parsedMission.objectTerms.length) return false;
    const combined = `${meta.label} ${meta.descriptor}`.toLowerCase();
    return parsedMission.objectTerms.some((term) => combined.includes(term));
  }

  function collectAncestorLabels(element) {
    const labels = [];
    let current = element.parentElement;
    let depth = 0;

    while (current && depth < 3) {
      const text = normalizeText(
        current.getAttribute('aria-label')
        || current.getAttribute('title')
        || current.getAttribute('data-tooltip')
        || current.getAttribute('id')
        || current.className
      );
      if (text) labels.push(text);
      current = current.parentElement;
      depth += 1;
    }

    return labels.join(' ');
  }

  function getIntentSpecificScore(meta, parsedMission) {
    let score = 0;

    if (parsedMission.primaryIntent === 'upload') {
      if (isStrongUploadAction(meta)) score += 22;
      if (isYouTubeUploadAction(meta)) score += 18;
      if (meta.type === 'file') score += 10;
      if (isUploadContextOnly(meta)) score -= 12;
      if (isUploadNoise(meta)) score -= 24;
      if (meta.tag === 'summary' && !isStrongUploadAction(meta)) score -= 10;
    }

    if (parsedMission.primaryIntent === 'download' && isGenericViewToggle(meta)) {
      score -= 8;
    }

    if (parsedMission.primaryIntent === 'search' && isGenericViewToggle(meta) && !/filter|search|find/.test(meta.descriptor)) {
      score -= 6;
    }

    if (parsedMission.primaryIntent === 'create' && /new|add|create|compose|start/.test(meta.descriptor)) {
      score += 14;
    }

    if (parsedMission.primaryIntent === 'open' && (matchesMissionObject(meta, parsedMission) || meta.isSelectable)) {
      score += 10;
    }

    if (parsedMission.primaryIntent === 'edit' && /edit|rename|change|update|manage/.test(meta.descriptor)) {
      score += 14;
    }

    if (parsedMission.primaryIntent === 'delete' && /delete|remove|trash|discard/.test(meta.descriptor)) {
      score += 14;
    }

    return score;
  }

  function getDomainSpecificScore(meta, parsedMission) {
    const host = parsedMission.domain || window.location.hostname;
    const siteType = parsedMission.siteContext?.siteType || '';
    const combined = `${meta.label} ${meta.descriptor}`.toLowerCase();
    let score = 0;

    if (siteType === 'cloud_storage') {
      if (['upload', 'create'].includes(parsedMission.primaryIntent)) {
        if (meta.isToolbarItem || meta.isMenuTrigger) score += 8;
        if (/\bnew\b/.test(combined)) score += 10;
      }
      if (['open', 'edit', 'delete'].includes(parsedMission.primaryIntent) && meta.isSelectable) {
        score += 8;
      }
    }

    if (siteType === 'video_platform' && parsedMission.primaryIntent === 'watch') {
      if (/play|watch|resume|continue/.test(combined)) score += 14;
      if (meta.isNavItem && !/watch|play|resume/.test(combined)) score -= 8;
    }

    if (siteType === 'video_platform' && ['upload', 'create'].includes(parsedMission.primaryIntent)) {
      if (isYouTubeUploadAction(meta)) score += 26;
      if (meta.isHeaderItem || meta.isMenuTrigger || meta.isDialogItem) score += 10;
      if (meta.isContentCard) score -= 30;
      if (/watch later|history|subscriptions|shorts|home/.test(combined) && !isYouTubeUploadAction(meta)) score -= 10;
    }

    if (siteType === 'shopping' && ['pay', 'download'].includes(parsedMission.primaryIntent)) {
      if (/cart|checkout|buy|place order|billing|payment/.test(combined)) score += 12;
    }

    if (host.includes('drive.google.com')) {
      if (['upload', 'create'].includes(parsedMission.primaryIntent)) {
        if (/\bnew\b/.test(combined) && meta.isToolbarItem) score += 18;
        if (/\b(file upload|folder upload|upload)\b/.test(combined) && (meta.isDialogItem || isActionCandidate(meta))) score += 20;
        if (/\b(suggested files?|view more|list|grid)\b/.test(combined)) score -= 24;
      }

      if (['open', 'edit', 'delete'].includes(parsedMission.primaryIntent) && meta.isSelectable && matchesMissionObject(meta, parsedMission)) {
        score += 12;
      }
    }

    return score;
  }

  function isStrongUploadAction(meta) {
    const combined = `${meta.label} ${meta.descriptor}`.toLowerCase();
    if (meta.type === 'file') return true;
    if (!meta.isCommandLike && !isActionCandidate(meta)) return false;
    if (UPLOAD_NOISE_RE.test(combined)) return false;
    return UPLOAD_STRONG_ACTION_RE.test(combined);
  }

  function isYouTubeUploadAction(meta) {
    const combined = `${meta.label} ${meta.descriptor}`.toLowerCase();
    if (!/youtube\.com/.test(window.location.hostname)) return false;
    if (!isActionCandidate(meta)) return false;
    return YOUTUBE_UPLOAD_ACTION_RE.test(combined)
      && !isYouTubeContentCard(meta);
  }

  function isUploadContextOnly(meta) {
    const combined = `${meta.label} ${meta.descriptor}`.toLowerCase();
    return UPLOAD_CONTEXT_ONLY_RE.test(combined) && !isStrongUploadAction(meta);
  }

  function isUploadNoise(meta) {
    const combined = `${meta.label} ${meta.descriptor}`.toLowerCase();
    return UPLOAD_NOISE_RE.test(combined) || isGenericViewToggle(meta);
  }

  function isGenericViewToggle(meta) {
    const combined = `${meta.label} ${meta.descriptor}`.toLowerCase();
    return GENERIC_VIEW_TOGGLE_RE.test(combined);
  }

  function shouldScopeMissionRegion(region, parsedMission, primaryCandidate) {
    if (!region || region === document.body || region === document.documentElement) {
      return false;
    }

    if (primaryCandidate?.isContentCard && parsedMission.primaryIntent !== 'watch') {
      return false;
    }

    const rect = region.getBoundingClientRect();
    if (rect.width < 260 || rect.height < 120) {
      return false;
    }

    const siteType = parsedMission?.siteContext?.siteType || '';
    if (
      ['upload', 'create', 'search', 'share', 'download'].includes(parsedMission.primaryIntent)
      && ['cloud_storage', 'video_platform', 'document_editor'].includes(siteType)
    ) {
      return false;
    }

    return true;
  }

  function shouldSkipPathCandidate(candidate, parsedMission) {
    if (!candidate) return true;
    const siteType = parsedMission?.siteContext?.siteType || '';
    const intent = parsedMission?.primaryIntent || 'general';
    if (siteType === 'video_platform'
      && ['upload', 'create'].includes(intent)
      && isYouTubeContentCard(candidate)) {
      return true;
    }
    if (candidate.isContentCard && ['upload', 'create', 'share', 'download', 'search', 'login', 'pay', 'fill'].includes(intent)) {
      return true;
    }
    if (candidate.isRepeatedItem && !candidate.isCommandLike && ['upload', 'create', 'share', 'download', 'search', 'login', 'pay'].includes(intent)) {
      return true;
    }
    if (isGenericViewToggle(candidate) && ['upload', 'create', 'pay', 'download'].includes(intent)) {
      return true;
    }
    return false;
  }

  function buildMissionGuidance(path, parsedMission, siteContext) {
    const current = path[0];
    const next = path[1];
    const currentLabel = current?.label || 'the highlighted control';
    const nextLabel = next?.label || '';
    const siteType = siteContext?.siteType || '';
    const taskSummary = buildNaturalTaskSummary(parsedMission, siteContext);

    if (parsedMission.primaryIntent === 'upload' && siteType === 'video_platform') {
      if (/upload videos?|new video/.test(currentLabel.toLowerCase())) {
        return {
          taskSummary,
          nextStepHint: `Click ${currentLabel}.`,
          reasoning: 'The upload action is already visible, so Glide is pointing to the direct upload step.',
        };
      }
      if (/create/.test(currentLabel.toLowerCase()) && nextLabel) {
        return {
          taskSummary,
          nextStepHint: `Click ${currentLabel}, then choose ${nextLabel}.`,
          reasoning: 'YouTube upload starts from the Create menu, then moves to the upload action.',
        };
      }
    }

    if (parsedMission.primaryIntent === 'upload' && siteType === 'cloud_storage') {
      if (/file upload|folder upload|upload/.test(currentLabel.toLowerCase())) {
        return {
          taskSummary,
          nextStepHint: `Click ${currentLabel}.`,
          reasoning: 'The upload option is already visible, so Glide is taking you straight to it.',
        };
      }
      if (/\bnew\b/.test(currentLabel.toLowerCase()) && nextLabel) {
        return {
          taskSummary,
          nextStepHint: `Click ${currentLabel}, then choose ${nextLabel}.`,
          reasoning: 'Cloud storage upload usually starts from the New menu, then the upload action.',
        };
      }
    }

    if (parsedMission.primaryIntent === 'search') {
      return {
        taskSummary,
        nextStepHint: nextLabel
          ? `Start with ${currentLabel}, then use ${nextLabel}.`
          : `Start with ${currentLabel}.`,
        reasoning: 'Search tasks work best by focusing first on the visible search entry point.',
      };
    }

    if (parsedMission.primaryIntent === 'login') {
      return {
        taskSummary,
        nextStepHint: nextLabel
          ? `Complete ${currentLabel}, then move to ${nextLabel}.`
          : `Start with ${currentLabel}.`,
        reasoning: 'Login tasks are guided field by field before the submit action.',
      };
    }

    if (parsedMission.primaryIntent === 'watch') {
      return {
        taskSummary,
        nextStepHint: `Use ${currentLabel} to begin the video.`,
        reasoning: 'Video watching tasks should begin at the player or play control, not at navigation links.',
      };
    }

    return {
      taskSummary,
      nextStepHint: nextLabel
        ? `Start with ${currentLabel}, then continue to ${nextLabel}.`
        : `Start with ${currentLabel}.`,
      reasoning: 'Glide ranked the visible steps from the current page state and highlighted the safest starting point.',
    };
  }

  function buildNaturalTaskSummary(parsedMission, siteContext) {
    const objectText = parsedMission.objectTerms.slice(0, 4).join(' ');
    const baseSite = siteContext?.siteName || 'this website';

    if (parsedMission.primaryIntent === 'general') {
      return `The user wants to ${normalizeText(parsedMission.mission)} on ${baseSite}.`;
    }

    if (objectText) {
      return `The user wants to ${parsedMission.primaryIntent} ${objectText} on ${baseSite}.`;
    }

    return `The user wants to ${parsedMission.primaryIntent} on ${baseSite}.`;
  }

  function isContentCardElement(element, href, label, descriptor = '', isRepeatedItem = false, isCommandLike = false) {
    if (!element) return false;
    if (element.closest(YOUTUBE_CONTENT_CARD_SELECTOR)) return true;
    const normalizedHref = String(href || '').toLowerCase();
    const combined = `${normalizeText(label)} ${normalizeText(element.getAttribute('aria-label') || '')} ${normalizeText(descriptor)}`.toLowerCase();
    if (/youtube\.com/.test(window.location.hostname)) {
      if (/\/watch\?|\/shorts\/|\/playlist\?/.test(normalizedHref)) return true;
      if (element.closest('ytd-thumbnail, ytd-thumbnail-overlay-time-status-renderer, ytd-thumbnail-overlay-resume-playback-renderer')) return true;
      if (/new content available|watch later|live|views/.test(combined)) return true;
    }
    if (isCommandLike) return false;
    if (element.closest('article, [role="article"]')) return true;
    if (isRepeatedItem && (CONTENT_STATUS_RE.test(combined) || normalizedHref.length > 0)) return true;
    return false;
  }

  function isCommandLikeElement(meta) {
    if (!meta) return false;
    if (meta.isFormField && ['submit', 'button', 'search', 'file'].includes(meta.type)) return true;
    if (meta.tag === 'button' || meta.tag === 'summary') return true;
    if (['button', 'menuitem'].includes(meta.role)) return true;

    const combined = `${meta.label} ${meta.descriptor}`.toLowerCase();
    if (ACTION_COMMAND_RE.test(combined)) return true;
    if (hasCommandHref(meta.href)) return true;
    if (meta.isMenuTrigger) return true;
    if ((meta.isToolbarItem || meta.isDialogItem || meta.isHeaderItem) && !meta.isRepeatedItem) {
      if (meta.tag === 'a' || meta.role === 'link' || meta.role === 'tab') return true;
    }

    return false;
  }

  function hasCommandHref(href) {
    const normalizedHref = String(href || '').toLowerCase();
    if (!normalizedHref) return false;
    if (normalizedHref === '#' || normalizedHref.startsWith('javascript:')) return true;
    return ACTION_HREF_RE.test(normalizedHref);
  }

  function isRepeatedCollectionItem(element) {
    if (!element?.parentElement) return false;
    const collectionRoot = element.closest(COLLECTION_CONTAINER_SELECTOR);
    if (collectionRoot && countVisibleCollectionChildren(collectionRoot, element) >= 3) {
      return true;
    }

    const siblings = Array.from(element.parentElement.children).filter((child) => {
      return child.nodeType === Node.ELEMENT_NODE && isMissionVisible(child);
    });

    if (siblings.length < 3) return false;
    const role = element.getAttribute('role');
    const similarCount = siblings.filter((sibling) => {
      if (sibling === element) return true;
      if (sibling.tagName === element.tagName) return true;
      if (role && sibling.getAttribute('role') === role) return true;
      return hasSharedClassToken(sibling, element);
    }).length;

    return similarCount >= 3;
  }

  function countVisibleCollectionChildren(collectionRoot, element) {
    const children = Array.from(collectionRoot.children).filter((child) => {
      if (child.nodeType !== Node.ELEMENT_NODE || !isMissionVisible(child)) return false;
      return child === element
        || child.contains(element)
        || element.contains(child)
        || hasSharedClassToken(child, element)
        || child.tagName === element.tagName;
    });
    return children.length;
  }

  function hasSharedClassToken(left, right) {
    const leftTokens = String(left?.className || '').split(/\s+/).filter(Boolean);
    const rightTokens = new Set(String(right?.className || '').split(/\s+/).filter(Boolean));
    return leftTokens.some((token) => rightTokens.has(token));
  }

  function isYouTubeContentCard(meta) {
    return Boolean(meta?.isContentCard);
  }

  function findMissionRegion(element) {
    if (!element) return null;
    const region = element.closest(REGION_SELECTOR);
    if (!region || region === document.body || region === document.documentElement) {
      return element;
    }
    return region;
  }

  function dimAroundMission(region, currentElement) {
    const dimCandidates = [];
    const pivot = region && region.parentElement && region.parentElement.children.length <= MAX_DIMMED + 4
      ? region.parentElement
      : document.body;

    Array.from(pivot.children).forEach((child) => {
      if (!isMissionVisible(child)) return;
      if (child.id === MISSION_HUD_ID) return;
      if (child.contains(currentElement) || currentElement.contains(child)) return;
      if (region && (child === region || child.contains(region) || region.contains(child))) return;
      if (child.matches('script, style, link')) return;
      dimCandidates.push(child);
    });

    dimCandidates.slice(0, MAX_DIMMED).forEach((element) => {
      markMissionElement(element, MISSION_DIM_ATTR);
    });

    return Math.min(dimCandidates.length, MAX_DIMMED);
  }

  function markMissionElement(element, attribute) {
    if (element) {
      element.setAttribute(attribute, 'true');
    }
  }

  function focusMissionTarget(element) {
    if (!element?.isConnected) return;

    element.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'auto' });
    if (['input', 'textarea', 'select'].includes(element.tagName.toLowerCase())) {
      element.focus({ preventScroll: true });
    }
  }

  function shouldFocusMissionTarget(element, previousElement) {
    if (!element?.isConnected) return false;

    const rect = element.getBoundingClientRect();
    const fullyVisible = rect.top >= VIEWPORT_FOCUS_PADDING_PX
      && rect.bottom <= (window.innerHeight - 24)
      && rect.left >= 0
      && rect.right <= window.innerWidth;

    if (previousElement === element && fullyVisible) {
      return false;
    }

    return !fullyVisible || previousElement !== element;
  }

  function mountMissionHud(profile, currentMission, currentStep, totalSteps, instructionText, aiConfidence) {
    const existing = document.getElementById(MISSION_HUD_ID);
    if (existing) existing.remove();

    const hud = document.createElement('section');
    hud.id = MISSION_HUD_ID;
    hud.setAttribute('role', 'status');
    hud.setAttribute('aria-live', 'polite');

    const bar = document.createElement('div');
    bar.className = 'glide-mission-bar';

    const barIcon = document.createElement('div');
    barIcon.className = 'glide-mission-bar-icon';
    bar.appendChild(barIcon);

    const barLabel = document.createElement('span');
    barLabel.className = 'glide-mission-bar-label';
    barLabel.textContent = instructionText || currentStep.label || currentMission;
    bar.appendChild(barLabel);

    const barStep = document.createElement('span');
    barStep.className = 'glide-mission-bar-step';
    barStep.textContent = `Step 1/${totalSteps}`;
    bar.appendChild(barStep);

    // AI confidence badge — shown when AI returned a plan with measurable confidence
    if (typeof aiConfidence === 'number' && aiConfidence > 0) {
      const confBadge = document.createElement('span');
      confBadge.className = 'glide-mission-confidence';
      confBadge.textContent = `AI ${Math.round(aiConfidence * 100)}%`;
      confBadge.title = 'AI confidence in this task path';
      bar.appendChild(confBadge);
    }

    const refreshButton = document.createElement('button');
    refreshButton.type = 'button';
    refreshButton.className = 'glide-mission-btn';
    refreshButton.textContent = 'Done';
    const doneHandler = () => {
      restoreMissionAgent();
      try {
        chrome.runtime.sendMessage({ type: 'MISSION_RESET' });
      } catch (_) {
        // Popup may be closed.
      }
    };
    refreshButton.addEventListener('click', doneHandler);
    bar.appendChild(refreshButton);
    hud.appendChild(bar);
    document.body.appendChild(hud);

    missionCleanupFns.push(() => refreshButton.removeEventListener('click', doneHandler));

    return { hud, bar, barLabel, barStep };
  }

  function updateMissionHud() {
    if (!activeMissionState?.hudRefs) return;
    const { barLabel, barStep } = activeMissionState.hudRefs;

    if (barLabel) {
      barLabel.textContent = activeMissionState.nextStepHint
        || activeMissionState.currentStepLabel
        || activeMissionState.mission;
    }
    if (barStep) {
      barStep.textContent = `Step ${activeMissionState.currentStepIndex || 1}/${activeMissionState.totalSteps}`;
    }
  }

  function formatSiteType(siteType) {
    return String(siteType || '')
      .replace(/_/g, ' ')
      .replace(/\b\w/g, (match) => match.toUpperCase());
  }

  function buildMissionContextLine(missionState) {
    if (!missionState) return '';
    const siteLabel = missionState.siteName
      ? `Website: ${missionState.siteName}${missionState.siteType ? ` (${formatSiteType(missionState.siteType)})` : ''}`
      : '';
    const taskLabel = missionState.taskSummary
      ? `Task: ${stripSiteName(missionState.taskSummary, missionState.siteName)}`
      : '';
    return [siteLabel, taskLabel].filter(Boolean).join(' ');
  }

  function stripSiteName(text, siteName) {
    const source = String(text || '').trim();
    const site = String(siteName || '').trim();
    if (!source || !site) return source;
    const pattern = new RegExp(`^${escapeRegExp(site)}\\s*[:\\-·]\\s*`, 'i');
    return source.replace(pattern, '');
  }

  function escapeRegExp(text) {
    return String(text || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function installMissionProgressWatchers(currentStep, region) {
    const stepElement = currentStep?.element;
    if (!stepElement) return;

    const schedule = (immediate = false) => {
      recordMissionInteraction();
      scheduleMissionRefresh(immediate);
    };

    const clickHandler = (event) => {
      if (event.target.closest(`#${MISSION_HUD_ID}`)) return;
      schedule(false);
    };

    const changeHandler = () => schedule(false);
    const blurHandler = () => schedule(false);
    const keydownHandler = (event) => {
      if (event.key === 'Enter' || event.key === 'Tab') {
        schedule(false);
      }
    };

    stepElement.addEventListener('click', clickHandler, true);
    stepElement.addEventListener('change', changeHandler);
    stepElement.addEventListener('blur', blurHandler, true);
    stepElement.addEventListener('keydown', keydownHandler);

    missionCleanupFns.push(() => stepElement.removeEventListener('click', clickHandler, true));
    missionCleanupFns.push(() => stepElement.removeEventListener('change', changeHandler));
    missionCleanupFns.push(() => stepElement.removeEventListener('blur', blurHandler, true));
    missionCleanupFns.push(() => stepElement.removeEventListener('keydown', keydownHandler));

    const observerScope = region && region !== stepElement ? region : document.body;
    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        if (mutation.type !== 'childList') continue;
        const meaningfulChange = Array.from(mutation.addedNodes).some((node) => {
          return node.nodeType === Node.ELEMENT_NODE
            && node.id !== MISSION_HUD_ID
            && node.id !== MISSION_STYLE_ID;
        });
        const recentInteraction = (Date.now() - (activeMissionState?.lastInteractionAt || 0)) <= INTERACTION_REFRESH_WINDOW_MS;
        const stepInvalid = !stepElement.isConnected || !isMissionVisible(stepElement);
        if (meaningfulChange && (recentInteraction || stepInvalid)) {
          scheduleMissionRefresh(false);
          break;
        }
      }
    });

    observer.observe(observerScope, {
      childList: true,
      subtree: true,
    });
    missionCleanupFns.push(() => observer.disconnect());
  }

  function scheduleMissionRefresh(immediate = false) {
    if (!activeMissionState) return;
    if (refreshInFlight) return;

    const now = Date.now();
    if (!immediate && (now - (activeMissionState.lastRefreshAt || 0)) < REFRESH_COOLDOWN_MS) {
      return;
    }

    if (refreshTimer) {
      clearTimeout(refreshTimer);
    }

    refreshTimer = window.setTimeout(async () => {
      refreshTimer = null;
      if (!activeMissionState) return;
      refreshInFlight = true;
      activeMissionState.lastRefreshAt = Date.now();
      try {
        const mission = await applyMissionAgent(activeMissionState.mission, activeMissionState.profile);
        try {
          chrome.runtime.sendMessage({ type: 'MISSION_COMPLETE', mission });
        } catch (_) {
          // Popup may be closed.
        }
      } finally {
        refreshInFlight = false;
      }
    }, immediate ? 100 : REFRESH_DELAY_MS);
  }

  function recordMissionInteraction() {
    if (!activeMissionState) return;
    activeMissionState.lastInteractionAt = Date.now();
  }

  function sendRuntimeMessage(message) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(message, (response) => {
          if (chrome.runtime.lastError) {
            resolve({ success: false, error: chrome.runtime.lastError.message });
          } else {
            resolve(response || { success: false });
          }
        });
      } catch (error) {
        resolve({ success: false, error: error.message });
      }
    });
  }

  function extractLabel(element) {
    const tag = element.tagName.toLowerCase();
    const text = normalizeText(
      element.getAttribute('aria-label')
      || element.getAttribute('title')
      || element.getAttribute('placeholder')
      || element.getAttribute('value')
      || element.textContent
      || nearestHeadingText(element)
    );

    if (tag === 'input' && !text) {
      return normalizeText(element.getAttribute('name') || element.getAttribute('id') || '');
    }

    return text.slice(0, 120);
  }

  function nearestHeadingText(element) {
    const region = element.closest(REGION_SELECTOR);
    const heading = region?.querySelector?.('h1, h2, h3, h4, legend');
    return normalizeText(heading?.textContent || '');
  }

  function getRegionLabel(region) {
    if (!region) return '';
    return normalizeText(
      region.getAttribute('aria-label')
      || nearestHeadingText(region)
      || region.getAttribute('role')
      || region.getAttribute('id')
    ).slice(0, 100);
  }

  function normalizeText(text) {
    return String(text || '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function isMissionVisible(element) {
    if (!element || !element.isConnected) return false;
    if (element.closest('script, style, noscript, template')) return false;

    const style = window.getComputedStyle(element);
    if (
      style.display === 'none'
      || style.visibility === 'hidden'
      || style.opacity === '0'
      || element.getAttribute('aria-hidden') === 'true'
    ) {
      return false;
    }

    const rect = element.getBoundingClientRect();
    return rect.width >= 16 && rect.height >= 16;
  }

  window.GlideMissionAgent = {
    applyMissionAgent,
    restoreMissionAgent,
    getMissionStatus,
  };
})();
