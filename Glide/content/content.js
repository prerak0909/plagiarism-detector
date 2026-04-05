'use strict';

/**
 * Glide — Cognitive Accessibility Engine
 * Content Script Orchestrator: Full pipeline execution and message handling.
 *
 * Pipeline sequence:
 *   AUTO on page load:
 *     1. domReport = analyzeDOMGraph()
 *     2. pageText = extractPageText()
 *     3. Send {type:'ANALYZE', text: pageText} to background.js
 *     4. nlpReport = await receiveFromBackground()
 *     5. clsBefore = computeCLS(domReport, nlpReport)
 *     6. Send {type:'CLS_READY', clsBefore, subScores} to popup
 *
 *   ON PROFILE ACTIVATION from popup:
 *     7.  t0 = performance.now()
 *     8.  applyLayoutAgent(profile)
 *     9.  applyImageAgent(profile)
 *     10. applyVisualAgent(profile)
 *     11. if nlpReport.needs_simplify: await applyTextAgent()
 *     12. domReportAfter = analyzeDOMGraph()
 *     13. nlpReportAfter = analyze transformed page text
 *     14. clsAfter = computeCLS(domReportAfter, nlpReportAfter)
 *     14. latency = Math.round(performance.now() - t0)
 *     15. logToHistory(...)
 *     16. startGuardian(profile)
 *     17. Send {type:'TRANSFORM_COMPLETE', ...} to popup
 */

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

/** @type {Object|null} Current DOM analysis report. */
let currentDOMReport = null;

/** @type {Object|null} Current NLP analysis report from backend. */
let currentNLPReport = null;

/** @type {Object|null} NLP report after Glide transforms are applied. */
let currentNLPAfterReport = null;

/** @type {Object|null} CLS result before transformation. */
let clsBeforeResult = null;

/** @type {Object|null} CLS result after transformation. */
let clsAfterResult = null;

/** @type {string|null} Currently active profile. */
let activeGlideProfile = null;

/** @type {boolean} Whether the page has been transformed. */
let isTransformed = false;

/** @type {boolean} Whether the backend is online. */
let backendOnline = false;

/** @type {Object|null} Latest transform telemetry for popup/history surfaces. */
let lastTransformMeta = null;

/** @type {boolean} Guards against overlapping initialization runs. */
let isInitializing = false;

/** @type {boolean} Prevents repeated CLS weight bootstrap attempts. */
let clsWeightsBootstrapped = false;

/** @type {boolean} Ensures route-change monitoring is installed only once. */
let navigationMonitorStarted = false;

/** @type {string} Last observed URL for same-document navigation detection. */
let lastObservedUrl = window.location.href;

/** @type {number|null} Debounce timer for route-change refreshes. */
let navigationRefreshTimer = null;

/** @type {number|null} Auto-dismiss timer for the premium transform recap. */
let transformSummaryTimer = null;

/** @type {Readonly<string>} */
const TRANSFORM_SUMMARY_STYLE_ID = 'glide-transform-summary-style';

/** @type {Readonly<string>} */
const TRANSFORM_SUMMARY_ID = 'glide-transform-summary';

const TRANSFORM_SUMMARY_TOKENS = Object.freeze({
  adhd: Object.freeze({
    accent: '#6BA8E5',
    accentSoft: 'rgba(107, 168, 229, 0.16)',
    title: 'ADHD Mode Applied',
    subtitle: 'Reduced visual pull and clarified the path forward.',
    defaults: Object.freeze([
      'Muted visual distractions and reduced motion.',
      'Opened more breathing room for scanning.',
      'Kept primary actions and content anchors clear.',
    ]),
  }),
  dyslexia: Object.freeze({
    accent: '#8AA77B',
    accentSoft: 'rgba(138, 167, 123, 0.16)',
    title: 'Dyslexia Mode Applied',
    subtitle: 'Made reading zones steadier without breaking the site.',
    defaults: Object.freeze([
      'Applied reading-friendly typography in content zones.',
      'Increased spacing for easier line tracking.',
      'Preserved native controls and recognizable UI.',
    ]),
  }),
  autism: Object.freeze({
    accent: '#B89B7A',
    accentSoft: 'rgba(184, 155, 122, 0.16)',
    title: 'Autism Mode Applied',
    subtitle: 'Lowered visual intensity and kept structure predictable.',
    defaults: Object.freeze([
      'Reduced motion and softened sensory noise.',
      'Clarified boundaries without moving the layout.',
      'Kept navigation and core controls stable.',
    ]),
  }),
});

/**
 * Delay before re-analyzing a same-document navigation.
 * Gives SPAs time to finish rendering the next view.
 * @type {number}
 */
const NAVIGATION_REFRESH_DELAY_MS = 900;

/**
 * Agent globals required for Glide's core analysis and transformation pipeline.
 * @type {ReadonlyArray<{name: string, methods: ReadonlyArray<string>, core: boolean}>}
 */
const AGENT_REQUIREMENTS = Object.freeze([
  { name: 'GlideDOMAnalyzer', methods: Object.freeze(['analyzeDOMGraph', 'extractPageText']), core: true },
  { name: 'GlideCLSCalculator', methods: Object.freeze(['computeCLS']), core: true },
  { name: 'GlideLayoutAgent', methods: Object.freeze(['applyLayoutAgent', 'restoreLayout']), core: true },
  { name: 'GlideImageAgent', methods: Object.freeze(['applyImageAgent', 'restoreImages']), core: true },
  { name: 'GlideTextAgent', methods: Object.freeze(['applyTextAgent', 'restoreText']), core: true },
  { name: 'GlideVisualAgent', methods: Object.freeze(['applyVisualAgent', 'removeProfileCSS']), core: true },
  { name: 'GlideSupportAgent', methods: Object.freeze(['applySupportAgent', 'restoreSupportAgent']), core: true },
  { name: 'GlideMissionAgent', methods: Object.freeze(['applyMissionAgent', 'restoreMissionAgent', 'getMissionStatus']), core: false },
  { name: 'GlideHeatmapAgent', methods: Object.freeze(['applyHeatmap', 'removeHeatmap']), core: false },
  { name: 'GlideBadgeAgent', methods: Object.freeze(['applyBadges', 'removeBadges']), core: false },
  { name: 'GlideFocusAgent', methods: Object.freeze(['enableFocusMode', 'disableFocusMode']), core: false },
  { name: 'GlideGuardianAgent', methods: Object.freeze(['startGuardian', 'stopGuardian']), core: false },
  { name: 'GlideTooltipAgent', methods: Object.freeze(['applyTooltips', 'removeTooltips']), core: false },
  { name: 'GlideTTSAgent', methods: Object.freeze(['startReading', 'stopReading']), core: false },
]);


// ---------------------------------------------------------------------------
// Auto-initialization on page load
// ---------------------------------------------------------------------------

(async function initGlide() {
  startNavigationMonitor();
  await initializeGlide();
})();


/**
 * Analyze the current page and optionally auto-apply the stored site profile.
 *
 * @param {{autoApplyStoredProfile?: boolean}} [options] - Initialization options.
 * @returns {Promise<void>}
 */
async function initializeGlide(options = {}) {
  if (isInitializing) return;
  isInitializing = true;

  const { autoApplyStoredProfile = true } = options;

  try {
    console.log('[Glide] Initializing cognitive accessibility analysis...');

    // Wait for DOM to be fully ready
    if (document.readyState !== 'complete') {
      await new Promise(resolve => {
        window.addEventListener('load', resolve, { once: true });
      });
    }

    // Small delay to let all DOM elements render
    await sleep(500);

    // Load the trained CLS weights once so live scoring matches Glide's claims.
    await bootstrapCLSWeights();

    // Step 1: Analyze DOM graph
    currentDOMReport = window.GlideDOMAnalyzer.analyzeDOMGraph();
    console.log(`[Glide] DOM analyzed: ${currentDOMReport.totalElements} elements, ` +
      `${currentDOMReport.distractionCount} distractions`);

    // Step 2: Extract page text
    const pageText = window.GlideDOMAnalyzer.extractPageText();

    // Step 3-4: Send text to backend for NLP analysis
    currentNLPReport = null;
    currentNLPAfterReport = null;
    if (pageText.length > 0) {
      try {
        const response = await sendToBackground({
          type: 'ANALYZE',
          text: pageText,
        });

        if (response?.success) {
          currentNLPReport = response.nlpReport;
          backendOnline = !response.offline;
          console.log(`[Glide] NLP report received: FK=${currentNLPReport.fk_grade}, ` +
            `needs_simplify=${currentNLPReport.needs_simplify}`);
        } else {
          currentNLPReport = response?.nlpReport || null;
          backendOnline = false;
          console.log('[Glide] Backend offline — using DOM-only analysis');
        }
      } catch (error) {
        console.warn('[Glide] Backend communication failed:', error);
        backendOnline = false;
        currentNLPReport = null;
      }
    }

    // Step 5: Compute CLS before transformation
    clsBeforeResult = window.GlideCLSCalculator.computeCLS(currentDOMReport, currentNLPReport);
    clsAfterResult = null;
    console.log(`[Glide] CLS Before: ${clsBeforeResult.score} (${clsBeforeResult.label})`);

    // Step 6: Notify popup that CLS is ready
    sendToRuntime({
      type: 'CLS_READY',
      clsBefore: clsBeforeResult.score,
      subScores: clsBeforeResult.subScores,
      color: clsBeforeResult.color,
      label: clsBeforeResult.label,
      backendOnline,
      fkGrade: currentNLPReport?.fk_grade ?? 0,
      fkGradeBefore: currentNLPReport?.fk_grade ?? 0,
      fkGradeAfter: null,
      needsSimplify: currentNLPReport?.needs_simplify ?? false,
      distractionCount: currentDOMReport.distractionCount,
      totalElements: currentDOMReport.totalElements,
    });

    if (autoApplyStoredProfile) {
      await autoApplyStoredProfileForDomain();
    } else {
      console.log('[Glide] Ready — waiting for profile activation');
    }

  } catch (error) {
    console.error('[Glide] Initialization failed:', error);
  } finally {
    isInitializing = false;
  }
}


// ---------------------------------------------------------------------------
// Message handler from popup/background
// ---------------------------------------------------------------------------

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  handleContentMessage(message, sender, sendResponse);
  return true;
});


/**
 * Handle messages from popup and background.
 *
 * @param {Object} message - Incoming message with type field.
 * @param {chrome.runtime.MessageSender} sender - Sender info.
 * @param {Function} sendResponse - Response callback.
 */
async function handleContentMessage(message, sender, sendResponse) {
  try {
    switch (message.type) {
      case 'ACTIVATE_PROFILE':
        await handleActivateProfile(message.profile, sendResponse);
        break;

      case 'RESET':
        await handleReset(sendResponse);
        break;

      case 'GET_STATUS':
        handleGetStatus(sendResponse);
        break;

      case 'ACTIVATE_MISSION':
        await handleActivateMission(message.mission, sendResponse);
        break;

      case 'CLEAR_MISSION':
        handleClearMission(sendResponse);
        break;

      case 'TOGGLE_HEATMAP':
        handleToggleHeatmap(message.enabled, sendResponse);
        break;

      case 'TOGGLE_FOCUS':
        handleToggleFocus(message.enabled, sendResponse);
        break;

      case 'TOGGLE_TTS':
        handleToggleTTS(message.enabled, sendResponse);
        break;

      case 'TOGGLE_TOOLTIPS':
        handleToggleTooltips(message.enabled, sendResponse);
        break;

      case 'TOGGLE_GUARDIAN':
        handleToggleGuardian(message.enabled, sendResponse);
        break;

      case 'GET_GUARDIAN_COUNT':
        sendResponse({
          success: true,
          blockedCount: window.GlideGuardianAgent?.getBlockedCount?.() ?? 0,
          active: window.GlideGuardianAgent?.isGuardianActive?.() ?? false,
        });
        break;

      case 'TOGGLE_BADGES':
        handleToggleBadges(message.enabled, sendResponse);
        break;

      case 'PREVIEW_ORIGINAL':
        handlePreviewOriginal(message.enabled, sendResponse);
        break;

      default:
        sendResponse({ error: `Unknown message type: ${message.type}` });
    }
  } catch (error) {
    console.error(`[Glide] Error handling ${message.type}:`, error);
    sendResponse({ error: error.message });
  }
}


/**
 * Auto-apply the stored profile for the current domain, if one exists.
 *
 * @returns {Promise<void>}
 */
async function autoApplyStoredProfileForDomain() {
  try {
    const response = await sendToBackground({
      type: 'GET_DOMAIN_PROFILE',
      domain: window.location.hostname,
    });

    const savedProfile = response?.success && response?.autoApply !== false
      ? response.profile
      : null;

    if (!savedProfile || isTransformed) {
      console.log('[Glide] Ready — waiting for profile activation');
      return;
    }

    console.log(`[Glide] Auto-applying saved ${savedProfile} profile for this domain`);
    await handleActivateProfile(savedProfile, null, { persistSelection: false, source: 'auto' });
  } catch (error) {
    console.warn('[Glide] Could not auto-apply saved profile:', error);
    console.log('[Glide] Ready — waiting for profile activation');
  }
}


/**
 * Install lightweight monitoring for same-document navigation in SPAs.
 *
 * @returns {void}
 */
function startNavigationMonitor() {
  if (navigationMonitorStarted) return;
  navigationMonitorStarted = true;

  const handlePotentialNavigation = () => {
    const nextUrl = window.location.href;
    if (nextUrl === lastObservedUrl) return;
    lastObservedUrl = nextUrl;

    if (navigationRefreshTimer) {
      clearTimeout(navigationRefreshTimer);
    }

    navigationRefreshTimer = window.setTimeout(async () => {
      await refreshForNavigation(nextUrl);
    }, NAVIGATION_REFRESH_DELAY_MS);
  };

  const originalPushState = history.pushState.bind(history);
  history.pushState = function glidePushState(...args) {
    const result = originalPushState(...args);
    handlePotentialNavigation();
    return result;
  };

  const originalReplaceState = history.replaceState.bind(history);
  history.replaceState = function glideReplaceState(...args) {
    const result = originalReplaceState(...args);
    handlePotentialNavigation();
    return result;
  };

  window.addEventListener('popstate', handlePotentialNavigation);
  window.addEventListener('hashchange', handlePotentialNavigation);
}


/**
 * Re-run analysis and auto-apply for SPA route changes.
 *
 * @param {string} url - The new page URL.
 * @returns {Promise<void>}
 */
async function refreshForNavigation(url) {
  try {
    if (isInitializing) return;

    console.log(`[Glide] Navigation detected — refreshing analysis for ${url}`);
    resetAll();
    currentDOMReport = null;
    currentNLPReport = null;
    currentNLPAfterReport = null;
    clsBeforeResult = null;
    clsAfterResult = null;
    await initializeGlide({ autoApplyStoredProfile: true });
  } catch (error) {
    console.warn('[Glide] Navigation refresh failed:', error);
  }
}


// ---------------------------------------------------------------------------
// Profile activation — Steps 7-17
// ---------------------------------------------------------------------------

/**
 * Activate a cognitive accessibility profile.
 * Executes the full transformation pipeline from the spec.
 *
 * @param {string} profile - Profile name: 'adhd', 'dyslexia', or 'autism'.
 * @param {Function|null} sendResponse - Response callback.
 * @param {{persistSelection?: boolean, source?: string}} [options] - Activation options.
 */
async function handleActivateProfile(profile, sendResponse, options = {}) {
  try {
    console.log(`[Glide] Activating ${profile} profile...`);
    const { persistSelection = true, source = 'manual' } = options;
    ensureAgentsReady(true);

    // If already transformed, reset first
    if (isTransformed) {
      resetAll();
    }

    // Step 7: Start timer
    const t0 = performance.now();
    const clsBeforeForProfile = window.GlideCLSCalculator.computeCLS(
      currentDOMReport,
      currentNLPReport,
      profile
    );

    // Step 8: Apply layout agent — remove distractions
    const layoutResult = window.GlideLayoutAgent.applyLayoutAgent(profile);
    console.log(`[Glide] Layout: removed ${layoutResult.removed} distractions`);

    // Step 9: Apply image agent — 7-rule decision tree
    const imageResult = window.GlideImageAgent.applyImageAgent(profile);
    console.log(`[Glide] Images: kept=${imageResult.kept}, removed=${imageResult.removed}, ` +
      `desaturated=${imageResult.desaturated}`);

    // Step 10: Wait for layout-agent DOM changes to settle before injecting CSS
    // profile and running the boundary enhancer. Without this pause the boundary
    // scanner runs on a partially-removed DOM and mis-tags transitional nodes.
    await sleep(500);

    // Step 10b: Apply visual agent — inject CSS profile
    const visualSuccess = window.GlideVisualAgent.applyVisualAgent(profile);
    console.log(`[Glide] Visual: ${visualSuccess ? 'applied' : 'failed'}`);

    // Step 11: Text simplification (only if FK is above the 8th-grade target)
    let textResult = {
      simplified: 0,
      skipped: 0,
      errors: 0,
      aiUsed: false,
      selected: 0,
      candidateCount: 0,
      cacheHits: 0,
      redactionCount: 0,
    };
    if (currentNLPReport?.needs_simplify && backendOnline) {
      textResult = await window.GlideTextAgent.applyTextAgent(currentNLPReport, profile);
      console.log(`[Glide] Text: simplified ${textResult.simplified} elements`);
    } else {
      console.log('[Glide] Text: skipped (already within target range or backend offline)');
    }

    // Step 11b: Support agent — form guidance, summaries, search/findability, memory aids
    const supportResult = window.GlideSupportAgent.applySupportAgent(profile, currentNLPReport, {
      clsBeforeResult: clsBeforeForProfile,
      domReport: currentDOMReport,
      nlpReport: currentNLPReport,
    });
    console.log(
      `[Glide] Support: forms=${supportResult.formsAnnotated}, search=${supportResult.searchSupport}, ` +
      `primary=${supportResult.primaryActions}, targets=${supportResult.enlargedTargets}, ` +
      `help=${supportResult.helpLinks}, destructive=${supportResult.destructiveActions}`
    );

    // Step 12: Re-analyze DOM after transformation
    const domReportAfter = window.GlideDOMAnalyzer.analyzeDOMGraph();

    // Step 13: Re-analyze page text after transformation for truthful "after" metrics
    currentNLPAfterReport = await analyzeCurrentPageNLP(currentNLPReport);
    const effectiveNLPAfter = currentNLPAfterReport || currentNLPReport;
    clsBeforeResult = clsBeforeForProfile;
    clsAfterResult = window.GlideCLSCalculator.computeCLS(domReportAfter, effectiveNLPAfter, profile);

    // Step 14: Calculate latency
    const latency = Math.round(performance.now() - t0);

    const fkGradeBefore = currentNLPReport?.fk_grade ?? 0;
    const fkGradeAfter = effectiveNLPAfter?.fk_grade ?? fkGradeBefore;
    const textComplexityBefore = currentNLPReport?.text_complexity ?? 0;
    const textComplexityAfter = effectiveNLPAfter?.text_complexity ?? textComplexityBefore;
    const readingGain = Math.round((fkGradeBefore - fkGradeAfter) * 10) / 10;

    lastTransformMeta = {
      profile,
      aiUsed: Boolean(textResult.aiUsed),
      textSimplified: textResult.simplified ?? 0,
      selectedBlocks: textResult.selected ?? 0,
      candidateBlocks: textResult.candidateCount ?? 0,
      cacheHits: textResult.cacheHits ?? 0,
      redactionCount: textResult.redactionCount ?? 0,
      distractionsRemoved: layoutResult.removed,
      fkGradeBefore,
      fkGradeAfter,
      textComplexityBefore,
      textComplexityAfter,
      readingGain,
      backendOnline,
      needsSimplify: currentNLPReport?.needs_simplify ?? false,
      activationSource: source,
      supportResult,
    };

    // Step 15: Log to history
    const domain = window.location.hostname;
    logToHistory({
      domain,
      url: window.location.href,
      clsBefore: clsBeforeResult?.score ?? 0,
      clsAfter: clsAfterResult.score,
      profile,
      latency,
      fkGrade: fkGradeBefore,
      fkGradeBefore,
      fkGradeAfter,
      textImprovement: readingGain,
      aiUsed: lastTransformMeta.aiUsed,
      textSimplified: lastTransformMeta.textSimplified,
      redactionCount: lastTransformMeta.redactionCount,
      cacheHits: lastTransformMeta.cacheHits,
      textComplexityBefore,
      textComplexityAfter,
    });

    // Step 16: Start guardian agent if available
    if (window.GlideGuardianAgent?.startGuardian) {
      window.GlideGuardianAgent.startGuardian(profile);
    }

    // Step 16b: Apply Reading Coach — async, non-blocking (top 3 complex sentences)
    if (window.GlideCoachAgent?.applyCoachAgent) {
      const sentenceScores = currentNLPReport?.sentence_scores ?? [];
      window.GlideCoachAgent.applyCoachAgent(profile, sentenceScores).catch(() => {});
    }

    // Step 16c: Inject Semantic Summary Sidebar — async, non-blocking
    if (window.GlideSidebarAgent?.applySidebarAgent) {
      const pageText = extractPageText?.() ?? document.body?.innerText ?? '';
      window.GlideSidebarAgent.applySidebarAgent(profile, pageText).catch(() => {});
    }

    // Step 16d: Start Dwell Agent — monitors re-reads for auto-simplify
    if (window.GlideDwellAgent?.applyDwellAgent) {
      window.GlideDwellAgent.applyDwellAgent(profile);
    }

    // Update state
    activeGlideProfile = profile;
    isTransformed = true;

    if (persistSelection) {
      await saveDomainProfilePreference(profile);
    }

    const improvement = window.GlideCLSCalculator.computeImprovement(
      clsBeforeResult?.score ?? 0,
      clsAfterResult.score
    );

    // Step 17: Send transform complete to popup
    const result = {
      type: 'TRANSFORM_COMPLETE',
      clsBefore: clsBeforeResult?.score ?? 0,
      clsAfter: clsAfterResult.score,
      subScoresBefore: clsBeforeResult?.subScores ?? {},
      subScoresAfter: clsAfterResult.subScores,
      colorBefore: clsBeforeResult?.color ?? '#e74c3c',
      colorAfter: clsAfterResult.color,
      latency,
      improvement,
      profile,
      fkGrade: fkGradeBefore,
      fkGradeBefore,
      fkGradeAfter,
      needsSimplify: currentNLPReport?.needs_simplify ?? false,
      textSimplified: textResult.simplified,
      aiUsed: lastTransformMeta.aiUsed,
      selectedBlocks: lastTransformMeta.selectedBlocks,
      candidateBlocks: lastTransformMeta.candidateBlocks,
      cacheHits: lastTransformMeta.cacheHits,
      redactionCount: lastTransformMeta.redactionCount,
      textComplexityBefore,
      textComplexityAfter,
      readingGain,
      distractionsRemoved: layoutResult.removed,
      backendOnline,
      activationSource: source,
      supportResult,
      lastTransformMeta,
    };

    sendToRuntime(result);
    if (source === 'manual') {
      showTransformSummary(profile, {
        layoutResult,
        imageResult,
        textResult,
        supportResult,
        improvement,
        latency,
        fkGradeBefore,
        fkGradeAfter,
        readingGain,
      });
    }
    if (typeof sendResponse === 'function') {
      sendResponse({ success: true, ...result });
    }

    console.log(
      `[Glide] ✓ ${profile} profile applied — CLS: ${clsBeforeResult?.score ?? 0} → ` +
      `${clsAfterResult.score} (${improvement}% improvement) in ${latency}ms`
    );

  } catch (error) {
    console.error(`[Glide] Profile activation failed:`, error);
    const missingAgents = getMissingAgents(true);
    if (typeof sendResponse === 'function') {
      sendResponse({
        success: false,
        error: error.message,
        missingAgents: missingAgents.length > 0 ? missingAgents : undefined,
      });
    }
  }
}


// ---------------------------------------------------------------------------
// Reset handler
// ---------------------------------------------------------------------------

/**
 * Reset the page to its original state.
 *
 * @param {Function} sendResponse - Response callback.
 */
async function handleReset(sendResponse) {
  try {
    resetAll();
    await clearDomainProfilePreference();

    sendToRuntime({
      type: 'RESET_COMPLETE',
      clsBefore: clsBeforeResult?.score ?? 0,
      subScores: clsBeforeResult?.subScores ?? {},
    });

    sendResponse({ success: true });
    console.log('[Glide] Page reset to original');

  } catch (error) {
    console.error('[Glide] Reset failed:', error);
    sendResponse({ success: false, error: error.message });
  }
}


/**
 * Reset all transformations.
 */
function resetAll() {
  clearTransformSummary();
  window.GlideLayoutAgent?.restoreLayout?.();
  window.GlideImageAgent?.restoreImages?.();
  window.GlideVisualAgent?.removeProfileCSS?.();
  window.GlideSupportAgent?.restoreSupportAgent?.();
  window.GlideMissionAgent?.restoreMissionAgent?.();
  window.GlideTextAgent?.restoreText?.();
  window.GlideHeatmapAgent?.removeHeatmap?.();
  window.GlideFocusAgent?.disableFocusMode?.();
  window.GlideTTSAgent?.stopReading?.();
  window.GlideTooltipAgent?.removeTooltips?.();
  window.GlideGuardianAgent?.stopGuardian?.();
  window.GlideBadgeAgent?.removeBadges?.();
  window.GlideCoachAgent?.removeCoachAgent?.();
  window.GlideSidebarAgent?.removeSidebarAgent?.();
  window.GlideDwellAgent?.removeDwellAgent?.();

  activeGlideProfile = null;
  isTransformed = false;
  clsAfterResult = null;
  currentNLPAfterReport = null;
  lastTransformMeta = null;
}


// ---------------------------------------------------------------------------
// Status handler
// ---------------------------------------------------------------------------

/**
 * Return current page status to popup.
 *
 * @param {Function} sendResponse - Response callback.
 */
function handleGetStatus(sendResponse) {
  const missingAgents = getMissingAgents(false);
  sendResponse({
    success: true,
    agentsReady: missingAgents.length === 0,
    analysisReady: Boolean(clsBeforeResult),
    missingAgents,
    isTransformed,
    activeProfile: activeGlideProfile,
    backendOnline,
    clsBefore: clsBeforeResult?.score ?? null,
    clsAfter: clsAfterResult?.score ?? null,
    subScoresBefore: clsBeforeResult?.subScores ?? {},
    subScoresAfter: clsAfterResult?.subScores ?? null,
    colorBefore: clsBeforeResult?.color ?? '#f39c12',
    colorAfter: clsAfterResult?.color ?? null,
    fkGrade: currentNLPReport?.fk_grade ?? null,
    fkGradeBefore: currentNLPReport?.fk_grade ?? null,
    fkGradeAfter: currentNLPAfterReport?.fk_grade ?? null,
    needsSimplify: currentNLPReport?.needs_simplify ?? false,
    distractionCount: currentDOMReport?.distractionCount ?? 0,
    lastTransformMeta,
    mission: window.GlideMissionAgent?.getMissionStatus?.() ?? { active: false },
  });
}

/**
 * Activate Mission Mode on the already-transformed page.
 *
 * @param {string} mission - Natural-language task from the popup.
 * @param {Function} sendResponse - Response callback.
 */
async function handleActivateMission(mission, sendResponse) {
  try {
    if (!isTransformed || !activeGlideProfile) {
      sendResponse({
        success: false,
        error: 'Apply a profile first, then start Mission Mode.',
      });
      return;
    }

    const result = await window.GlideMissionAgent?.applyMissionAgent?.(mission, activeGlideProfile);
    if (!result?.active) {
      sendResponse({
        success: false,
        error: result?.error || 'Mission Mode could not guide this page.',
      });
      return;
    }

    sendToRuntime({
      type: 'MISSION_COMPLETE',
      mission: result,
    });

    sendResponse({
      success: true,
      mission: result,
    });
  } catch (error) {
    sendResponse({ success: false, error: error.message });
  }
}

/**
 * Clear Mission Mode highlights from the page.
 *
 * @param {Function} sendResponse - Response callback.
 */
function handleClearMission(sendResponse) {
  try {
    window.GlideMissionAgent?.restoreMissionAgent?.();
    sendToRuntime({ type: 'MISSION_RESET' });
    sendResponse({ success: true });
  } catch (error) {
    sendResponse({ success: false, error: error.message });
  }
}


/**
 * List any missing or partially-registered Glide agents.
 *
 * @param {boolean} [coreOnly=false] - Restrict to core pipeline agents.
 * @returns {string[]} Missing agent global names.
 */
function getMissingAgents(coreOnly = false) {
  return AGENT_REQUIREMENTS
    .filter((requirement) => !coreOnly || requirement.core)
    .filter((requirement) => {
      const agent = window[requirement.name];
      if (!agent) return true;
      return requirement.methods.some((method) => typeof agent[method] !== 'function');
    })
    .map((requirement) => requirement.name);
}

/**
 * Throw a clear error when the content-script stack is incomplete.
 *
 * @param {boolean} [coreOnly=false] - Restrict to core pipeline agents.
 */
function ensureAgentsReady(coreOnly = false) {
  const missingAgents = getMissingAgents(coreOnly);
  if (missingAgents.length > 0) {
    throw new Error(`Missing agents: ${missingAgents.join(', ')}`);
  }
}


// ---------------------------------------------------------------------------
// Phase 2 handlers
// ---------------------------------------------------------------------------

/**
 * Toggle heatmap overlay.
 *
 * @param {boolean} enabled - Whether to enable heatmap.
 * @param {Function} sendResponse - Response callback.
 */
function handleToggleHeatmap(enabled, sendResponse) {
  try {
    if (enabled) {
      window.GlideHeatmapAgent?.applyHeatmap?.();
    } else {
      window.GlideHeatmapAgent?.removeHeatmap?.();
    }
    sendResponse({ success: true, enabled });
  } catch (error) {
    sendResponse({ success: false, error: error.message });
  }
}

/**
 * Toggle focus/spotlight reading mode.
 *
 * @param {boolean} enabled - Whether to enable focus mode.
 * @param {Function} sendResponse - Response callback.
 */
function handleToggleFocus(enabled, sendResponse) {
  try {
    if (enabled) {
      window.GlideFocusAgent?.enableFocusMode?.();
    } else {
      window.GlideFocusAgent?.disableFocusMode?.();
    }
    sendResponse({ success: true, enabled });
  } catch (error) {
    sendResponse({ success: false, error: error.message });
  }
}

/**
 * Toggle text-to-speech.
 *
 * @param {boolean} enabled - Whether to enable TTS.
 * @param {Function} sendResponse - Response callback.
 */
function handleToggleTTS(enabled, sendResponse) {
  try {
    if (enabled) {
      window.GlideTTSAgent?.startReading?.();
    } else {
      window.GlideTTSAgent?.stopReading?.();
    }
    sendResponse({ success: true, enabled });
  } catch (error) {
    sendResponse({ success: false, error: error.message });
  }
}

/**
 * Toggle jargon tooltips.
 *
 * @param {boolean} enabled - Whether to enable tooltips.
 * @param {Function} sendResponse - Response callback.
 */
function handleToggleTooltips(enabled, sendResponse) {
  try {
    if (enabled) {
      const tooltipReport = currentNLPAfterReport || currentNLPReport;
      window.GlideTooltipAgent?.applyTooltips?.(tooltipReport?.jargon_words ?? [], activeGlideProfile || 'adhd');
    } else {
      window.GlideTooltipAgent?.removeTooltips?.();
    }
    sendResponse({ success: true, enabled });
  } catch (error) {
    sendResponse({ success: false, error: error.message });
  }
}

/**
 * Toggle FK-grade badge overlays on paragraphs.
 *
 * @param {boolean} enabled - Whether to show badges.
 * @param {Function} sendResponse - Response callback.
 */
function handleToggleBadges(enabled, sendResponse) {
  try {
    if (enabled) {
      const result = window.GlideBadgeAgent?.applyBadges?.() ?? { badged: 0, avgGrade: 0 };
      sendResponse({ success: true, enabled, ...result });
    } else {
      window.GlideBadgeAgent?.removeBadges?.();
      sendResponse({ success: true, enabled });
    }
  } catch (error) {
    sendResponse({ success: false, error: error.message });
  }
}


/**
 * Toggle between Glide-transformed view and original page appearance.
 * Only toggles the CSS profile link — DOM removals remain in place.
 *
 * @param {boolean} showOriginal - True shows original styles, false re-applies Glide.
 * @param {Function} sendResponse - Response callback.
 */
function handlePreviewOriginal(showOriginal, sendResponse) {
  try {
    const profileLink = document.getElementById('glide-profile-css');
    if (profileLink) {
      profileLink.disabled = showOriginal;
    }
    sendResponse({ success: true, showOriginal });
  } catch (error) {
    sendResponse({ success: false, error: error.message });
  }
}


/**
 * Toggle guardian agent.
 *
 * @param {boolean} enabled - Whether to enable guardian.
 * @param {Function} sendResponse - Response callback.
 */
function handleToggleGuardian(enabled, sendResponse) {
  try {
    if (enabled && activeGlideProfile) {
      window.GlideGuardianAgent?.startGuardian?.(activeGlideProfile);
    } else {
      window.GlideGuardianAgent?.stopGuardian?.();
    }
    sendResponse({
      success: true,
      enabled,
      blockedCount: window.GlideGuardianAgent?.getBlockedCount?.() ?? 0,
    });
  } catch (error) {
    sendResponse({ success: false, error: error.message });
  }
}


// ---------------------------------------------------------------------------
// History logging
// ---------------------------------------------------------------------------

/**
 * Log a transformation to history via background script.
 *
 * @param {Object} entry - History entry data.
 */
function logToHistory(entry) {
  try {
    chrome.runtime.sendMessage({
      type: 'SAVE_HISTORY',
      ...entry,
    });
  } catch (error) {
    console.warn('[Glide] History logging failed:', error);
  }
}


/**
 * Persist the selected profile for the current domain.
 *
 * @param {string} profile - Active cognitive profile.
 * @returns {Promise<void>}
 */
async function saveDomainProfilePreference(profile) {
  try {
    await sendToBackground({
      type: 'SAVE_DOMAIN_PROFILE',
      domain: window.location.hostname,
      profile,
    });
  } catch (error) {
    console.warn('[Glide] Could not persist domain profile:', error);
  }
}


/**
 * Clear any persisted profile for the current domain.
 *
 * @returns {Promise<void>}
 */
async function clearDomainProfilePreference() {
  try {
    await sendToBackground({
      type: 'CLEAR_DOMAIN_PROFILE',
      domain: window.location.hostname,
    });
  } catch (error) {
    console.warn('[Glide] Could not clear domain profile:', error);
  }
}


/**
 * Re-run NLP analysis on the transformed page so the "after" score is real.
 *
 * @param {Object|null} fallbackReport - Report to use if re-analysis fails.
 * @returns {Promise<Object|null>} Updated NLP report for the current page state.
 */
async function analyzeCurrentPageNLP(fallbackReport) {
  if (!backendOnline) return fallbackReport;

  const transformedPageText = window.GlideDOMAnalyzer.extractPageText();
  if (!transformedPageText) return fallbackReport;

  try {
    const response = await sendToBackground({
      type: 'ANALYZE',
      text: transformedPageText,
    });

    if (response?.success) {
      return response.nlpReport;
    }
  } catch (error) {
    console.warn('[Glide] Post-transform NLP analysis failed:', error);
  }

  return fallbackReport;
}


// ---------------------------------------------------------------------------
// Premium transform recap
// ---------------------------------------------------------------------------

/**
 * Show a short-lived premium recap describing what Glide changed.
 *
 * @param {string} profile - Active profile name.
 * @param {Object} meta - Transform telemetry.
 */
function showTransformSummary(profile, meta) {
  clearTransformSummary();
  injectTransformSummaryStyles(profile);

  const tokens = TRANSFORM_SUMMARY_TOKENS[profile] || TRANSFORM_SUMMARY_TOKENS.adhd;
  const lines = buildTransformSummaryLines(profile, meta);
  const chips = buildTransformSummaryChips(meta);

  const card = document.createElement('section');
  card.id = TRANSFORM_SUMMARY_ID;
  card.setAttribute('role', 'status');
  card.setAttribute('aria-live', 'polite');

  const eyebrow = document.createElement('div');
  eyebrow.className = 'glide-transform-summary-eyebrow';
  eyebrow.textContent = 'Glide transformation';
  card.appendChild(eyebrow);

  const title = document.createElement('h2');
  title.className = 'glide-transform-summary-title';
  title.textContent = tokens.title;
  card.appendChild(title);

  const subtitle = document.createElement('p');
  subtitle.className = 'glide-transform-summary-subtitle';
  subtitle.textContent = tokens.subtitle;
  card.appendChild(subtitle);

  if (chips.length > 0) {
    const chipRow = document.createElement('div');
    chipRow.className = 'glide-transform-summary-chips';
    chips.forEach((chip) => {
      const chipEl = document.createElement('span');
      chipEl.className = 'glide-transform-summary-chip';
      chipEl.textContent = chip;
      chipRow.appendChild(chipEl);
    });
    card.appendChild(chipRow);
  }

  const list = document.createElement('ul');
  list.className = 'glide-transform-summary-list';
  lines.forEach((line) => {
    const item = document.createElement('li');
    item.textContent = line;
    list.appendChild(item);
  });
  card.appendChild(list);

  const dismiss = document.createElement('button');
  dismiss.type = 'button';
  dismiss.className = 'glide-transform-summary-dismiss';
  dismiss.setAttribute('aria-label', 'Dismiss Glide transformation summary');
  dismiss.textContent = 'Done';
  dismiss.addEventListener('click', clearTransformSummary, { once: true });
  card.appendChild(dismiss);

  document.body.appendChild(card);
  window.setTimeout(() => {
    card.classList.add('is-visible');
  }, 16);

  transformSummaryTimer = window.setTimeout(() => {
    clearTransformSummary();
  }, 6200);
}

/**
 * Remove the transient transform recap if present.
 */
function clearTransformSummary() {
  if (transformSummaryTimer) {
    clearTimeout(transformSummaryTimer);
    transformSummaryTimer = null;
  }

  document.getElementById(TRANSFORM_SUMMARY_ID)?.remove();
  document.getElementById(TRANSFORM_SUMMARY_STYLE_ID)?.remove();
}

/**
 * Inject luxury-glass styling for the transient transform recap.
 *
 * @param {string} profile - Active profile name.
 */
function injectTransformSummaryStyles(profile) {
  const existing = document.getElementById(TRANSFORM_SUMMARY_STYLE_ID);
  if (existing) existing.remove();

  const tokens = TRANSFORM_SUMMARY_TOKENS[profile] || TRANSFORM_SUMMARY_TOKENS.adhd;
  const style = document.createElement('style');
  style.id = TRANSFORM_SUMMARY_STYLE_ID;
  style.textContent = `
    #${TRANSFORM_SUMMARY_ID} {
      position: fixed !important;
      top: 20px !important;
      right: 20px !important;
      z-index: 2147483400 !important;
      width: min(390px, calc(100vw - 24px)) !important;
      padding: 18px 18px 16px !important;
      border-radius: 22px !important;
      border: 1px solid rgba(255, 255, 255, 0.14) !important;
      background:
        linear-gradient(180deg, rgba(255,255,255,0.12), rgba(255,255,255,0.04)),
        rgba(12, 15, 20, 0.82) !important;
      color: #F5F2EA !important;
      box-shadow: 0 18px 48px rgba(0, 0, 0, 0.28) !important;
      backdrop-filter: blur(18px) !important;
      -webkit-backdrop-filter: blur(18px) !important;
      transform: translateY(-10px) scale(0.98) !important;
      opacity: 0 !important;
      transition: opacity 180ms ease, transform 220ms ease !important;
      font-family: -apple-system, BlinkMacSystemFont, "SF Pro Display", "Segoe UI", sans-serif !important;
    }

    #${TRANSFORM_SUMMARY_ID}.is-visible {
      opacity: 1 !important;
      transform: translateY(0) scale(1) !important;
    }

    #${TRANSFORM_SUMMARY_ID}::before {
      content: "" !important;
      position: absolute !important;
      inset: 0 !important;
      border-radius: 22px !important;
      box-shadow: inset 0 0 0 1px ${tokens.accentSoft} !important;
      pointer-events: none !important;
    }

    #${TRANSFORM_SUMMARY_ID} .glide-transform-summary-eyebrow {
      font-size: 11px !important;
      letter-spacing: 0.16em !important;
      text-transform: uppercase !important;
      color: ${tokens.accent} !important;
      margin-bottom: 10px !important;
      font-weight: 700 !important;
    }

    #${TRANSFORM_SUMMARY_ID} .glide-transform-summary-title {
      margin: 0 36px 6px 0 !important;
      font-size: 21px !important;
      line-height: 1.15 !important;
      color: #FFFFFF !important;
      font-weight: 700 !important;
    }

    #${TRANSFORM_SUMMARY_ID} .glide-transform-summary-subtitle {
      margin: 0 0 12px !important;
      font-size: 13px !important;
      line-height: 1.5 !important;
      color: rgba(245, 242, 234, 0.82) !important;
    }

    #${TRANSFORM_SUMMARY_ID} .glide-transform-summary-chips {
      display: flex !important;
      flex-wrap: wrap !important;
      gap: 8px !important;
      margin-bottom: 12px !important;
    }

    #${TRANSFORM_SUMMARY_ID} .glide-transform-summary-chip {
      display: inline-flex !important;
      align-items: center !important;
      min-height: 28px !important;
      padding: 0 10px !important;
      border-radius: 999px !important;
      background: rgba(255, 255, 255, 0.08) !important;
      color: #FFFFFF !important;
      font-size: 12px !important;
      font-weight: 600 !important;
      box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.08) !important;
    }

    #${TRANSFORM_SUMMARY_ID} .glide-transform-summary-list {
      margin: 0 !important;
      padding-left: 1.15em !important;
      color: rgba(245, 242, 234, 0.95) !important;
      font-size: 13px !important;
      line-height: 1.55 !important;
    }

    #${TRANSFORM_SUMMARY_ID} .glide-transform-summary-list li {
      margin: 0 0 8px !important;
    }

    #${TRANSFORM_SUMMARY_ID} .glide-transform-summary-dismiss {
      margin-top: 10px !important;
      border: 0 !important;
      background: transparent !important;
      color: ${tokens.accent} !important;
      font: inherit !important;
      font-size: 12px !important;
      font-weight: 700 !important;
      letter-spacing: 0.08em !important;
      text-transform: uppercase !important;
      cursor: pointer !important;
      padding: 0 !important;
    }
  `;

  document.head.appendChild(style);
}

/**
 * Build short factual bullet points for the transform recap.
 *
 * @param {string} profile - Active profile name.
 * @param {Object} meta - Transform telemetry.
 * @returns {string[]} Recap lines.
 */
function buildTransformSummaryLines(profile, meta) {
  const lines = [];
  const layoutRemoved = Number(meta?.layoutResult?.removed || 0);
  const imageRemoved = Number(meta?.imageResult?.removed || 0);
  const imageDesaturated = Number(meta?.imageResult?.desaturated || 0);
  const textSimplified = Number(meta?.textResult?.simplified || 0);
  const primaryActions = Number(meta?.supportResult?.primaryActions || 0);
  const enlargedTargets = Number(meta?.supportResult?.enlargedTargets || 0);
  const destructiveActions = Number(meta?.supportResult?.destructiveActions || 0);
  const searchSupport = Number(meta?.supportResult?.searchSupport || 0);

  if (layoutRemoved > 0) {
    lines.push(`Reduced ${layoutRemoved} distracting area${layoutRemoved === 1 ? '' : 's'} without removing core content.`);
  }
  if (textSimplified > 0) {
    lines.push(`Simplified ${textSimplified} dense text block${textSimplified === 1 ? '' : 's'} to make reading easier.`);
  }
  if (imageRemoved > 0 || imageDesaturated > 0) {
    const visualBits = [];
    if (imageRemoved > 0) visualBits.push(`${imageRemoved} low-value visual${imageRemoved === 1 ? '' : 's'} hidden`);
    if (imageDesaturated > 0) visualBits.push(`${imageDesaturated} image${imageDesaturated === 1 ? '' : 's'} softened`);
    lines.push(`${visualBits.join(' and ')} to calm the page without breaking meaning.`);
  }
  if (primaryActions > 0 || enlargedTargets > 0) {
    const actionBits = [];
    if (primaryActions > 0) actionBits.push(`${primaryActions} key action${primaryActions === 1 ? '' : 's'} clarified`);
    if (enlargedTargets > 0) actionBits.push(`${enlargedTargets} target${enlargedTargets === 1 ? '' : 's'} enlarged`);
    lines.push(`${actionBits.join(' and ')} for faster task flow.`);
  }
  if (searchSupport > 0 || destructiveActions > 0) {
    const supportBits = [];
    if (searchSupport > 0) supportBits.push('search help prepared');
    if (destructiveActions > 0) supportBits.push(`${destructiveActions} risky action${destructiveActions === 1 ? '' : 's'} flagged`);
    lines.push(`${supportBits.join(' and ')} to reduce avoidable mistakes.`);
  }
  if (meta?.readingGain > 0) {
    lines.push(`Reading difficulty eased by ${formatReadingGain(meta.readingGain)} grade${Math.abs(meta.readingGain) === 1 ? '' : 's'}.`);
  }

  const defaults = TRANSFORM_SUMMARY_TOKENS[profile]?.defaults || [];
  for (const line of defaults) {
    if (lines.length >= 4) break;
    lines.push(line);
  }

  return lines.slice(0, 4);
}

/**
 * Build small premium stat chips for the recap.
 *
 * @param {Object} meta - Transform telemetry.
 * @returns {string[]} Visible chip labels.
 */
function buildTransformSummaryChips(meta) {
  const chips = [];
  const improvement = Number(meta?.improvement || 0);
  const latency = Number(meta?.latency || 0);
  const layoutRemoved = Number(meta?.layoutResult?.removed || 0);
  const roundedImprovement = Math.round(improvement);

  if (Number.isFinite(improvement) && Math.abs(roundedImprovement) >= 1) {
    chips.push(`CLS ${roundedImprovement > 0 ? '-' : '+'}${Math.abs(roundedImprovement)}%`);
  } else {
    chips.push('Layout refined');
  }
  if (layoutRemoved > 0) {
    chips.push(`${layoutRemoved} distractions reduced`);
  }
  if (latency > 0) {
    chips.push(`${latency}ms`);
  }

  return chips.slice(0, 3);
}

/**
 * Format reading-gain values for human-facing copy.
 *
 * @param {number} value - Numeric reading delta.
 * @returns {string} Formatted number.
 */
function formatReadingGain(value) {
  const rounded = Math.round(Math.abs(Number(value || 0)) * 10) / 10;
  return rounded % 1 === 0 ? String(Math.trunc(rounded)) : String(rounded);
}


// ---------------------------------------------------------------------------
// Utility functions
// ---------------------------------------------------------------------------

/**
 * Send a message to the background service worker and await response.
 *
 * @param {Object} message - Message to send.
 * @returns {Promise<Object>} Response from background.
 */
function sendToBackground(message) {
  return new Promise((resolve) => {
    try {
      chrome.runtime.sendMessage(message, (response) => {
        if (chrome.runtime.lastError) {
          console.warn('[Glide] sendMessage error:', chrome.runtime.lastError);
          resolve({ success: false });
        } else {
          resolve(response || { success: false });
        }
      });
    } catch (error) {
      console.warn('[Glide] sendMessage failed:', error);
      resolve({ success: false });
    }
  });
}

/**
 * Send a message to the runtime (popup will receive it if open).
 *
 * @param {Object} message - Message to broadcast.
 */
function sendToRuntime(message) {
  try {
    chrome.runtime.sendMessage(message).catch(() => {
      // Popup may not be open — ignore
    });
  } catch (error) {
    // Popup not open — ignore silently
  }
}

/**
 * Sleep for a specified duration.
 *
 * @param {number} ms - Milliseconds to sleep.
 * @returns {Promise<void>}
 */
function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * Load trained CLS weights from the backend once per tab lifecycle.
 *
 * Uses the background worker as the transport so Glide benefits from the same
 * localhost/127.0.0.1 fallback logic as the NLP requests.
 *
 * @returns {Promise<void>}
 */
async function bootstrapCLSWeights() {
  if (clsWeightsBootstrapped) return;

  try {
    const response = await sendToBackground({ type: 'GET_CLS_WEIGHTS' });
    const weights = response?.weights;
    if (response?.success && weights) {
      window.GlideCLSCalculator.hydrateTrainedWeights?.(weights);
      clsWeightsBootstrapped = true;
      console.log('[Glide] Trained CLS weights ready');
      return;
    }
  } catch (error) {
    console.warn('[Glide] Could not fetch trained CLS weights:', error);
  }

  // Leave retries enabled so a backend that comes online later can still load.
  clsWeightsBootstrapped = false;
}
