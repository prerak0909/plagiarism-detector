'use strict';

/**
 * Glide — Cognitive Accessibility Engine
 * Background Service Worker: Message routing between content scripts and popup.
 *
 * Handles:
 *   - NLP analysis requests (forwarded to backend)
 *   - Profile activation messages
 *   - History save/load via chrome.storage
 *   - Report export
 *   - Health checks
 *
 * Chrome Extension Manifest V3 — service worker architecture.
 */

// ---------------------------------------------------------------------------
// Named constants
// ---------------------------------------------------------------------------

/**
 * Backend API base URLs to try in order.
 * @type {ReadonlyArray<string>}
 */
const BACKEND_URLS = Object.freeze([
  'http://127.0.0.1:8000',
  'http://localhost:8000',
]);

/**
 * Request timeout for backend calls (milliseconds).
 * @type {number}
 */
const REQUEST_TIMEOUT_MS = 30000;

/**
 * Maximum history entries stored per domain.
 * @type {number}
 */
const MAX_HISTORY_PER_DOMAIN = 50;

/**
 * Maximum total history entries.
 * @type {number}
 */
const MAX_HISTORY_TOTAL = 500;

/**
 * Chrome storage key for transformation history.
 * @type {string}
 */
const HISTORY_STORAGE_KEY = 'glide_history';

/**
 * Chrome storage key for user settings.
 * @type {string}
 */
const SETTINGS_STORAGE_KEY = 'glide_settings';

/**
 * Valid cognitive profiles that can be persisted for a domain.
 * @type {ReadonlyArray<string>}
 */
const VALID_PROFILES = Object.freeze(['adhd', 'dyslexia', 'autism']);

/**
 * Full ordered content-script stack for cold injection/recovery.
 * Keep in sync with manifest.json.
 * @type {ReadonlyArray<string>}
 */
const CONTENT_SCRIPT_FILES = Object.freeze([
  'content/domAnalyzer.js',
  'content/clsCalculator.js',
  'content/layoutAgent.js',
  'content/imageAgent.js',
  'content/textAgent.js',
  'content/visualAgent.js',
  'content/supportAgent.js',
  'content/missionAgent.js',
  'content/heatmapAgent.js',
  'content/badgeAgent.js',
  'content/focusAgent.js',
  'content/guardianAgent.js',
  'content/tooltipAgent.js',
  'content/ttsAgent.js',
  'content/coachAgent.js',
  'content/sidebarAgent.js',
  'content/dwellAgent.js',
  'content/content.js',
]);

/**
 * Map agent globals to their backing content-script files.
 * Used for targeted self-healing when only part of the stack is missing.
 * @type {Readonly<Object<string, string>>}
 */
const AGENT_FILE_MAP = Object.freeze({
  GlideDOMAnalyzer: 'content/domAnalyzer.js',
  GlideCLSCalculator: 'content/clsCalculator.js',
  GlideLayoutAgent: 'content/layoutAgent.js',
  GlideImageAgent: 'content/imageAgent.js',
  GlideTextAgent: 'content/textAgent.js',
  GlideVisualAgent: 'content/visualAgent.js',
  GlideSupportAgent: 'content/supportAgent.js',
  GlideMissionAgent: 'content/missionAgent.js',
  GlideHeatmapAgent: 'content/heatmapAgent.js',
  GlideBadgeAgent: 'content/badgeAgent.js',
  GlideFocusAgent: 'content/focusAgent.js',
  GlideGuardianAgent: 'content/guardianAgent.js',
  GlideTooltipAgent: 'content/tooltipAgent.js',
  GlideTTSAgent: 'content/ttsAgent.js',
  GlideCoachAgent: 'content/coachAgent.js',
  GlideSidebarAgent: 'content/sidebarAgent.js',
  GlideDwellAgent: 'content/dwellAgent.js',
});

/**
 * Last backend URL that responded successfully.
 * @type {string}
 */
let activeBackendUrl = BACKEND_URLS[0];


// ---------------------------------------------------------------------------
// Message handler
// ---------------------------------------------------------------------------

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  handleMessage(message, sender, sendResponse);
  return true; // Keep message channel open for async responses
});


/**
 * Route incoming messages to appropriate handlers.
 *
 * @param {Object} message - The message object with a 'type' field.
 * @param {chrome.runtime.MessageSender} sender - Message sender info.
 * @param {Function} sendResponse - Callback to send response.
 */
async function handleMessage(message, sender, sendResponse) {
  try {
    switch (message.type) {
      case 'ANALYZE':
        await handleAnalyze(message, sendResponse);
        break;

      case 'SIMPLIFY':
        await handleSimplify(message, sendResponse);
        break;

      case 'CAPTURE_VISIBLE_TAB':
        await handleCaptureVisibleTab(sender, sendResponse);
        break;

      case 'MISSION_PLAN':
        await handleMissionPlan(message, sendResponse);
        break;

      case 'HEALTH_CHECK':
        await handleHealthCheck(sendResponse);
        break;

      case 'GET_CLS_WEIGHTS':
        await handleGetCLSWeights(sendResponse);
        break;

      case 'SAVE_HISTORY':
        await handleSaveHistory(message, sendResponse);
        break;

      case 'LOAD_HISTORY':
        await handleLoadHistory(sendResponse);
        break;

      case 'EXPORT_REPORT':
        await handleExportReport(message, sendResponse);
        break;

      case 'GET_IMPACT_METRICS':
        await handleGetImpactMetrics(sendResponse);
        break;

      case 'GET_SETTINGS':
        await handleGetSettings(sendResponse);
        break;

      case 'SAVE_SETTINGS':
        await handleSaveSettings(message, sendResponse);
        break;

      case 'GET_DOMAIN_PROFILE':
        await handleGetDomainProfile(message, sendResponse);
        break;

      case 'SAVE_DOMAIN_PROFILE':
        await handleSaveDomainProfile(message, sendResponse);
        break;

      case 'CLEAR_DOMAIN_PROFILE':
        await handleClearDomainProfile(message, sendResponse);
        break;

      case 'ENSURE_CONTENT_SCRIPTS':
        await handleEnsureContentScripts(message, sender, sendResponse);
        break;

      case 'VISION_ALT_TEXT':
        await handleVisionAltText(message, sendResponse);
        break;

      case 'JARGON_EXPLAIN':
        await handleJargonExplain(message, sendResponse);
        break;

      case 'SUMMARIZE_PAGE':
        await handleSummarizePage(message, sendResponse);
        break;

      case 'SAVE_FEEDBACK':
        await handleSaveFeedback(message, sendResponse);
        break;

      case 'LOAD_FEEDBACK':
        await handleLoadFeedback(message, sendResponse);
        break;

      default:
        sendResponse({ error: `Unknown message type: ${message.type}` });
    }
  } catch (error) {
    console.error(`[Glide BG] Error handling ${message.type}:`, error);
    sendResponse({ error: error.message });
  }
}


// ---------------------------------------------------------------------------
// Backend communication handlers
// ---------------------------------------------------------------------------

/**
 * Send text to backend for NLP analysis.
 *
 * @param {Object} message - Message containing text to analyze.
 * @param {Function} sendResponse - Response callback.
 */
async function handleAnalyze(message, sendResponse) {
  try {
    const response = await fetchBackend('/analyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: message.text }),
    });

    if (!response.ok) {
      throw new Error(`Backend returned ${response.status}`);
    }

    const nlpReport = await response.json();
    sendResponse({ success: true, nlpReport });

  } catch (error) {
    console.warn('[Glide BG] NLP analysis failed — returning offline fallback:', error);
    // Law #11: Safe fallback — return reasonable defaults
    sendResponse({
      success: false,
      nlpReport: {
        fk_grade: 0,
        text_complexity: 0.5,
        passive_pct: 0,
        jargon_density: 0,
        jargon_words: [],
        word_count: 0,
        sentence_count: 1,
        syllable_count: 0,
        needs_simplify: false,
      },
      offline: true,
    });
  }
}


/**
 * Send text to backend for cloud AI simplification.
 *
 * @param {Object} message - Message containing text and profile.
 * @param {Function} sendResponse - Response callback.
 */
async function handleSimplify(message, sendResponse) {
  try {
    const response = await fetchBackend('/simplify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text: message.text,
        profile: message.profile || 'adhd',
        force: Boolean(message.force),
      }),
    });

    if (!response.ok) {
      throw new Error(`Backend returned ${response.status}`);
    }

    const result = await response.json();
    sendResponse({ success: true, result });

  } catch (error) {
    console.warn('[Glide BG] Simplification failed:', error);
    sendResponse({
      success: false,
      result: {
        original_text: message.text,
        simplified_text: message.text,
        original_fk_grade: 0,
        simplified_fk_grade: 0,
        improvement: 0,
        was_simplified: false,
        redaction_count: 0,
      },
      offline: true,
    });
  }
}


/**
 * Capture the currently visible tab as a compressed screenshot for Mission Mode.
 *
 * @param {chrome.runtime.MessageSender} sender - Message sender info.
 * @param {Function} sendResponse - Response callback.
 */
async function handleCaptureVisibleTab(sender, sendResponse) {
  try {
    const windowId = sender?.tab?.windowId ?? chrome.windows.WINDOW_ID_CURRENT;
    const dataUrl = await chrome.tabs.captureVisibleTab(windowId, {
      format: 'jpeg',
      quality: 55,
    });

    sendResponse({
      success: true,
      screenshotDataUrl: dataUrl,
    });
  } catch (error) {
    console.warn('[Glide BG] Visible tab capture failed:', error);
    sendResponse({
      success: false,
      error: error.message,
    });
  }
}


/**
 * Send mission planning candidates to the backend for AI-assisted ranking.
 *
 * @param {Object} message - Message containing mission context and candidates.
 * @param {Function} sendResponse - Response callback.
 */
async function handleMissionPlan(message, sendResponse) {
  try {
    const response = await fetchBackend('/mission/plan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mission: message.mission || '',
        profile: message.profile || 'adhd',
        domain: message.domain || '',
        url: message.url || '',
        site_name: message.site_name || '',
        site_type: message.site_type || '',
        page_title: message.page_title || '',
        page_summary: message.page_summary || '',
        visible_sections: Array.isArray(message.visible_sections) ? message.visible_sections : [],
        top_controls: Array.isArray(message.top_controls) ? message.top_controls : [],
        page_signals: Array.isArray(message.page_signals) ? message.page_signals : [],
        viewport_width: Number.isFinite(message.viewport_width) ? message.viewport_width : 0,
        viewport_height: Number.isFinite(message.viewport_height) ? message.viewport_height : 0,
        annotated_screenshot: message.annotated_screenshot || '',
        candidates: Array.isArray(message.candidates) ? message.candidates : [],
      }),
    });

    if (!response.ok) {
      throw new Error(`Backend returned ${response.status}`);
    }

    const result = await response.json();
    sendResponse({ success: true, result });

  } catch (error) {
    console.warn('[Glide BG] Mission planning failed:', error);
    sendResponse({
      success: false,
      result: {
        intent: 'general',
        site_name: message.site_name || '',
        site_type: message.site_type || '',
        task_summary: message.mission || '',
        page_analysis: message.page_summary || '',
        selected_indices: [],
        selected_ids: [],
        confidence: 0,
        next_step: '',
        reasoning: '',
        used_ai: false,
      },
      offline: true,
    });
  }
}


/**
 * Check backend health.
 *
 * @param {Function} sendResponse - Response callback.
 */
async function handleHealthCheck(sendResponse) {
  try {
    const response = await fetchBackend('/health', {
      method: 'GET',
    });

    if (!response.ok) {
      throw new Error(`Backend returned ${response.status}`);
    }

    const health = await response.json();
    sendResponse({ success: true, health, online: true });

  } catch (error) {
    sendResponse({ success: false, online: false, error: error.message });
  }
}

/**
 * Fetch the trained CLS weights from the backend so the extension can use
 * the same calibrated model it advertises in the docs and popup.
 *
 * @param {Function} sendResponse - Response callback.
 */
async function handleGetCLSWeights(sendResponse) {
  try {
    const response = await fetchBackend('/weights', {
      method: 'GET',
    });

    if (!response.ok) {
      throw new Error(`Backend returned ${response.status}`);
    }

    const payload = await response.json();
    sendResponse({
      success: true,
      weights: payload?.weights || null,
      backendUrl: activeBackendUrl,
    });
  } catch (error) {
    console.warn('[Glide BG] CLS weights unavailable:', error);
    sendResponse({ success: false, error: error.message });
  }
}


// ---------------------------------------------------------------------------
// History handlers
// ---------------------------------------------------------------------------

/**
 * Save a transformation record to history.
 *
 * @param {Object} message - Message containing history entry data.
 * @param {Function} sendResponse - Response callback.
 */
async function handleSaveHistory(message, sendResponse) {
  try {
    const entry = {
      domain: message.domain || 'unknown',
      url: message.url || message.domain || 'unknown',
      clsBefore: message.clsBefore ?? 0,
      clsAfter: message.clsAfter ?? 0,
      profile: message.profile || 'none',
      latency: message.latency ?? 0,
      fkGrade: message.fkGrade ?? 0,
      fkGradeBefore: message.fkGradeBefore ?? message.fkGrade ?? 0,
      fkGradeAfter: message.fkGradeAfter ?? message.fkGrade ?? 0,
      textImprovement: message.textImprovement ?? 0,
      aiUsed: Boolean(message.aiUsed),
      textSimplified: message.textSimplified ?? 0,
      redactionCount: message.redactionCount ?? 0,
      cacheHits: message.cacheHits ?? 0,
      textComplexityBefore: message.textComplexityBefore ?? 0,
      textComplexityAfter: message.textComplexityAfter ?? 0,
      timestamp: new Date().toISOString(),
      improvement: message.clsBefore > 0
        ? Math.round(((message.clsBefore - message.clsAfter) / message.clsBefore) * 100)
        : 0,
    };

    const result = await chrome.storage.local.get(HISTORY_STORAGE_KEY);
    let history = result[HISTORY_STORAGE_KEY] || [];

    history.unshift(entry);

    // Trim to max entries
    if (history.length > MAX_HISTORY_TOTAL) {
      history = history.slice(0, MAX_HISTORY_TOTAL);
    }

    await chrome.storage.local.set({ [HISTORY_STORAGE_KEY]: history });

    sendResponse({ success: true, entryCount: history.length });

  } catch (error) {
    console.error('[Glide BG] Save history failed:', error);
    sendResponse({ success: false, error: error.message });
  }
}


/**
 * Load transformation history.
 *
 * @param {Function} sendResponse - Response callback.
 */
async function handleLoadHistory(sendResponse) {
  try {
    const result = await chrome.storage.local.get(HISTORY_STORAGE_KEY);
    const history = result[HISTORY_STORAGE_KEY] || [];
    sendResponse({ success: true, history });

  } catch (error) {
    console.error('[Glide BG] Load history failed:', error);
    sendResponse({ success: false, history: [], error: error.message });
  }
}


/**
 * Export a report from transformation data.
 *
 * @param {Object} message - Message containing report data.
 * @param {Function} sendResponse - Response callback.
 */
async function handleExportReport(message, sendResponse) {
  try {
    const result = await chrome.storage.local.get(HISTORY_STORAGE_KEY);
    const history = result[HISTORY_STORAGE_KEY] || [];

    // Generate CSV
    const csvHeader = [
      'Domain',
      'URL',
      'CLS Before',
      'CLS After',
      'Improvement %',
      'Profile',
      'FK Before',
      'FK After',
      'Grade Reduction',
      'AI Used',
      'Blocks Simplified',
      'Redactions',
      'Cache Hits',
      'Text Complexity Before',
      'Text Complexity After',
      'Latency (ms)',
      'Timestamp',
    ].join(',') + '\n';
    const csvRows = history.map((entry) => [
      entry.domain,
      entry.url,
      entry.clsBefore,
      entry.clsAfter,
      entry.improvement,
      entry.profile,
      entry.fkGradeBefore ?? entry.fkGrade,
      entry.fkGradeAfter ?? entry.fkGrade,
      entry.textImprovement ?? 0,
      entry.aiUsed ? 'yes' : 'no',
      entry.textSimplified ?? 0,
      entry.redactionCount ?? 0,
      entry.cacheHits ?? 0,
      entry.textComplexityBefore ?? 0,
      entry.textComplexityAfter ?? 0,
      entry.latency,
      entry.timestamp,
    ].map(csvEscape).join(',')).join('\n');

    const csvContent = csvHeader + csvRows;

    sendResponse({ success: true, csv: csvContent, entryCount: history.length });

  } catch (error) {
    console.error('[Glide BG] Export report failed:', error);
    sendResponse({ success: false, error: error.message });
  }
}


/**
 * Aggregate impact metrics from stored transformation history.
 *
 * @param {Function} sendResponse - Response callback.
 */
async function handleGetImpactMetrics(sendResponse) {
  try {
    const result = await chrome.storage.local.get(HISTORY_STORAGE_KEY);
    const history = result[HISTORY_STORAGE_KEY] || [];

    const totalSessions = history.length;
    const totalPages = new Set(
      history.map(entry => entry.url || entry.domain || 'unknown')
    ).size;

    const avgImprovement = totalSessions > 0
      ? Math.round(
        history.reduce((sum, entry) => sum + (entry.improvement || 0), 0) / totalSessions
      )
      : 0;
    const aiSessions = history.filter(entry => entry.aiUsed).length;
    const gradeReductionSamples = history.filter(entry =>
      Number.isFinite(entry.fkGradeBefore)
      && Number.isFinite(entry.fkGradeAfter)
      && entry.fkGradeBefore > 0
    );
    const avgReadingGain = gradeReductionSamples.length > 0
      ? Math.round(
        (gradeReductionSamples.reduce(
          (sum, entry) => sum + ((entry.fkGradeBefore || 0) - (entry.fkGradeAfter || 0)),
          0
        ) / gradeReductionSamples.length) * 10
      ) / 10
      : 0;

    const profileCounts = history.reduce((counts, entry) => {
      const profile = entry.profile || 'none';
      counts[profile] = (counts[profile] || 0) + 1;
      return counts;
    }, {});

    const topProfileEntry = Object.entries(profileCounts)
      .filter(([profile]) => profile !== 'none')
      .sort((a, b) => b[1] - a[1])[0];

    sendResponse({
      success: true,
      metrics: {
        totalPages,
        totalSessions,
        avgImprovement,
        aiSessions,
        avgReadingGain,
        topProfile: topProfileEntry?.[0] || null,
      },
    });

  } catch (error) {
    console.error('[Glide BG] Impact metrics failed:', error);
    sendResponse({
      success: false,
      metrics: {
        totalPages: 0,
        totalSessions: 0,
        avgImprovement: 0,
        aiSessions: 0,
        avgReadingGain: 0,
        topProfile: null,
      },
      error: error.message,
    });
  }
}


// ---------------------------------------------------------------------------
// Settings handlers
// ---------------------------------------------------------------------------

/**
 * Get user settings from storage.
 *
 * @param {Function} sendResponse - Response callback.
 */
async function handleGetSettings(sendResponse) {
  try {
    const settings = await loadSettings();
    sendResponse({ success: true, settings });

  } catch (error) {
    sendResponse({ success: false, settings: {}, error: error.message });
  }
}


/**
 * Save user settings to storage.
 *
 * @param {Object} message - Message containing settings to save.
 * @param {Function} sendResponse - Response callback.
 */
async function handleSaveSettings(message, sendResponse) {
  try {
    const nextSettings = normalizeSettings(message.settings || {});
    await chrome.storage.local.set({ [SETTINGS_STORAGE_KEY]: nextSettings });
    sendResponse({ success: true });

  } catch (error) {
    sendResponse({ success: false, error: error.message });
  }
}


/**
 * Load the persisted profile for a specific domain.
 *
 * @param {Object} message - Request containing the domain hostname.
 * @param {Function} sendResponse - Response callback.
 */
async function handleGetDomainProfile(message, sendResponse) {
  try {
    const domain = normalizeDomain(message.domain);
    if (!domain) {
      sendResponse({ success: true, profile: null });
      return;
    }

    const settings = await loadSettings();
    sendResponse({
      success: true,
      profile: settings.domainProfiles?.[domain] || null,
      autoApply: settings.autoApply !== false,
    });
  } catch (error) {
    sendResponse({ success: false, profile: null, error: error.message });
  }
}


/**
 * Persist the selected profile for a specific domain.
 *
 * @param {Object} message - Request containing domain and profile.
 * @param {Function} sendResponse - Response callback.
 */
async function handleSaveDomainProfile(message, sendResponse) {
  try {
    const domain = normalizeDomain(message.domain);
    const profile = normalizeProfile(message.profile);

    if (!domain || !profile) {
      sendResponse({ success: false, error: 'Valid domain and profile are required' });
      return;
    }

    const settings = await loadSettings();
    const nextSettings = {
      ...settings,
      autoApply: true,
      lastProfile: profile,
      domainProfiles: {
        ...settings.domainProfiles,
        [domain]: profile,
      },
    };

    await chrome.storage.local.set({ [SETTINGS_STORAGE_KEY]: nextSettings });
    sendResponse({ success: true, profile });
  } catch (error) {
    sendResponse({ success: false, error: error.message });
  }
}


/**
 * Clear the persisted profile for a specific domain.
 *
 * @param {Object} message - Request containing domain hostname.
 * @param {Function} sendResponse - Response callback.
 */
async function handleClearDomainProfile(message, sendResponse) {
  try {
    const domain = normalizeDomain(message.domain);
    if (!domain) {
      sendResponse({ success: true });
      return;
    }

    const settings = await loadSettings();
    const domainProfiles = { ...(settings.domainProfiles || {}) };
    delete domainProfiles[domain];

    await chrome.storage.local.set({
      [SETTINGS_STORAGE_KEY]: {
        ...settings,
        domainProfiles,
      },
    });

    sendResponse({ success: true });
  } catch (error) {
    sendResponse({ success: false, error: error.message });
  }
}


/**
 * Re-inject missing content scripts into the active page when the page agent
 * stack is stale or incomplete.
 *
 * @param {Object} message - Request containing tabId and optional missingAgents.
 * @param {chrome.runtime.MessageSender} sender - Message sender info.
 * @param {Function} sendResponse - Response callback.
 */
async function handleEnsureContentScripts(message, sender, sendResponse) {
  try {
    const tabId = Number.isInteger(message.tabId) ? message.tabId : sender.tab?.id;
    if (!Number.isInteger(tabId)) {
      sendResponse({ success: false, error: 'A valid tabId is required' });
      return;
    }

    const tab = await chrome.tabs.get(tabId);
    if (!canInjectIntoUrl(tab?.url || '')) {
      sendResponse({
        success: false,
        error: 'Glide cannot run on this browser page',
      });
      return;
    }

    const requestedAgents = Array.isArray(message.missingAgents) ? message.missingAgents : [];
    const files = requestedAgents.length > 0
      ? Array.from(new Set(
        requestedAgents
          .map(agent => AGENT_FILE_MAP[agent])
          .filter(Boolean)
      ))
      : [...CONTENT_SCRIPT_FILES];

    if (files.length === 0) {
      sendResponse({ success: true, injectedFiles: [] });
      return;
    }

    await chrome.scripting.executeScript({
      target: { tabId },
      files,
    });

    sendResponse({ success: true, injectedFiles: files });
  } catch (error) {
    console.error('[Glide BG] Content-script repair failed:', error);
    sendResponse({ success: false, error: error.message });
  }
}


// ---------------------------------------------------------------------------
// Utility
// ---------------------------------------------------------------------------

/**
 * Fetch with timeout support.
 *
 * @param {string} url - The URL to fetch.
 * @param {RequestInit} options - Fetch options.
 * @returns {Promise<Response>} The fetch response.
 * @throws {Error} If the request times out.
 */
async function fetchWithTimeout(url, options = {}) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(url, {
      ...options,
      signal: controller.signal,
    });
    clearTimeout(timeoutId);
    return response;
  } catch (error) {
    clearTimeout(timeoutId);
    if (error.name === 'AbortError') {
      throw new Error('Request timed out');
    }
    throw error;
  }
}

/**
 * Check whether Chrome allows script injection into the given URL.
 *
 * @param {string} url - Candidate tab URL.
 * @returns {boolean} True when the page is injectable.
 */
function canInjectIntoUrl(url) {
  return /^https?:\/\//i.test(url || '');
}

/**
 * Fetch the backend, trying known loopback hosts until one responds.
 *
 * @param {string} path - Endpoint path beginning with '/'.
 * @param {RequestInit} options - Fetch options.
 * @returns {Promise<Response>} The first successful fetch response.
 */
async function fetchBackend(path, options = {}) {
  const orderedUrls = [
    activeBackendUrl,
    ...BACKEND_URLS.filter(url => url !== activeBackendUrl),
  ];
  let lastError = null;

  for (const baseUrl of orderedUrls) {
    try {
      const response = await fetchWithTimeout(`${baseUrl}${path}`, options);
      activeBackendUrl = baseUrl;
      return response;
    } catch (error) {
      lastError = error;
    }
  }

  throw lastError || new Error('Backend unavailable');
}

/**
 * Escape a value for CSV export.
 *
 * @param {unknown} value - Cell value.
 * @returns {string} CSV-safe string.
 */
function csvEscape(value) {
  const stringValue = String(value ?? '');
  if (/[",\n]/.test(stringValue)) {
    return `"${stringValue.replace(/"/g, '""')}"`;
  }
  return stringValue;
}


/**
 * Load normalized settings from storage.
 *
 * @returns {Promise<Object>} Persisted settings merged with defaults.
 */
async function loadSettings() {
  const result = await chrome.storage.local.get(SETTINGS_STORAGE_KEY);
  return normalizeSettings(result[SETTINGS_STORAGE_KEY] || {});
}


/**
 * Normalize stored settings so older installs gain new fields safely.
 *
 * @param {Object} settings - Raw settings object from storage.
 * @returns {Object} Normalized settings.
 */
function normalizeSettings(settings) {
  return {
    lastProfile: normalizeProfile(settings.lastProfile),
    autoApply: settings.autoApply !== false,
    backendUrl: settings.backendUrl || activeBackendUrl,
    domainProfiles: normalizeDomainProfiles(settings.domainProfiles),
  };
}


/**
 * Normalize a domain → profile map.
 *
 * @param {Object|undefined} domainProfiles - Raw persisted map.
 * @returns {Object<string, string>} Cleaned domain profile mapping.
 */
function normalizeDomainProfiles(domainProfiles) {
  const entries = Object.entries(domainProfiles || {});
  const normalized = {};

  for (const [domain, profile] of entries) {
    const cleanDomain = normalizeDomain(domain);
    const cleanProfile = normalizeProfile(profile);
    if (cleanDomain && cleanProfile) {
      normalized[cleanDomain] = cleanProfile;
    }
  }

  return normalized;
}


/**
 * Normalize a domain hostname.
 *
 * @param {unknown} domain - Candidate hostname.
 * @returns {string|null} Clean hostname or null.
 */
function normalizeDomain(domain) {
  if (typeof domain !== 'string') return null;
  const trimmed = domain.trim().toLowerCase();
  return trimmed || null;
}


/**
 * Normalize a profile name to a supported value.
 *
 * @param {unknown} profile - Candidate profile string.
 * @returns {string|null} Supported profile or null.
 */
function normalizeProfile(profile) {
  if (typeof profile !== 'string') return null;
  const normalized = profile.trim().toLowerCase();
  return VALID_PROFILES.includes(normalized) ? normalized : null;
}


// ---------------------------------------------------------------------------
// AI Vision Alt-Text handler
// ---------------------------------------------------------------------------

/**
 * Generate AI alt text for an image via the /vision/alttext backend endpoint.
 *
 * @param {Object} message - { image_url, context, profile }
 * @param {Function} sendResponse - Response callback.
 */
async function handleVisionAltText(message, sendResponse) {
  try {
    const response = await fetchBackend('/vision/alttext', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        image_url: message.image_url || '',
        context: message.context || '',
        profile: message.profile || 'adhd',
      }),
    });

    if (!response.ok) throw new Error(`Backend ${response.status}`);
    const result = await response.json();
    sendResponse({ success: true, result });

  } catch (error) {
    console.warn('[Glide BG] Vision alt-text failed:', error);
    sendResponse({ success: false, result: { alt_text: '', long_description: '', confidence: 0, source: 'fallback' } });
  }
}


// ---------------------------------------------------------------------------
// AI Jargon Explainer handler (Phase 3)
// ---------------------------------------------------------------------------

/**
 * Get AI plain-English definitions for jargon words.
 *
 * @param {Object} message - { words: string[], profile, context }
 * @param {Function} sendResponse - Response callback.
 */
async function handleJargonExplain(message, sendResponse) {
  try {
    const response = await fetchBackend('/jargon', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        words: Array.isArray(message.words) ? message.words.slice(0, 20) : [],
        profile: message.profile || 'adhd',
        context: message.context || '',
      }),
    });

    if (!response.ok) throw new Error(`Backend ${response.status}`);
    const result = await response.json();
    sendResponse({ success: true, result });

  } catch (error) {
    console.warn('[Glide BG] Jargon explain failed:', error);
    sendResponse({ success: false, result: { definitions: {}, used_ai: false } });
  }
}


// ---------------------------------------------------------------------------
// Page summarization handler (Phase 3 — Semantic Summary Sidebar)
// ---------------------------------------------------------------------------

/**
 * Summarize page text into 3 bullets via the /simplify endpoint with a
 * summarization system prompt.
 *
 * @param {Object} message - { text, profile }
 * @param {Function} sendResponse - Response callback.
 */
async function handleSummarizePage(message, sendResponse) {
  try {
    const response = await fetchBackend('/summarize', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text: (message.text || '').slice(0, 4000),
        profile: message.profile || 'adhd',
      }),
    });

    if (!response.ok) throw new Error(`Backend ${response.status}`);
    const result = await response.json();
    sendResponse({ success: true, result });

  } catch (error) {
    console.warn('[Glide BG] Summarize failed:', error);
    sendResponse({ success: false, result: { bullets: [], used_ai: false } });
  }
}


// ---------------------------------------------------------------------------
// Per-domain feedback handlers (Phase 2 — Thumbs up/down)
// ---------------------------------------------------------------------------

const FEEDBACK_STORAGE_KEY = 'glide_feedback';

/**
 * Save thumbs up/down feedback for a domain+profile pair.
 *
 * @param {Object} message - { domain, profile, vote } where vote is 1 or -1.
 * @param {Function} sendResponse - Response callback.
 */
async function handleSaveFeedback(message, sendResponse) {
  try {
    const { domain, profile, vote } = message;
    if (!domain || !profile || ![-1, 1].includes(vote)) {
      sendResponse({ success: false, error: 'Invalid feedback payload' });
      return;
    }

    const stored = await chrome.storage.local.get(FEEDBACK_STORAGE_KEY);
    const feedback = stored[FEEDBACK_STORAGE_KEY] || {};
    const key = `${domain}:${profile}`;
    const prev = feedback[key] || { up: 0, down: 0 };

    if (vote === 1) {
      feedback[key] = { up: (prev.up || 0) + 1, down: prev.down || 0, lastVote: 'up', ts: Date.now() };
    } else {
      feedback[key] = { up: prev.up || 0, down: (prev.down || 0) + 1, lastVote: 'down', ts: Date.now() };
    }

    await chrome.storage.local.set({ [FEEDBACK_STORAGE_KEY]: feedback });
    sendResponse({ success: true });

  } catch (error) {
    console.error('[Glide BG] Save feedback error:', error);
    sendResponse({ success: false, error: error.message });
  }
}

/**
 * Load all stored feedback.
 *
 * @param {Function} sendResponse - Response callback.
 */
async function handleLoadFeedback(sendResponse) {
  try {
    const stored = await chrome.storage.local.get(FEEDBACK_STORAGE_KEY);
    sendResponse({ success: true, feedback: stored[FEEDBACK_STORAGE_KEY] || {} });
  } catch (error) {
    sendResponse({ success: false, feedback: {} });
  }
}


// ---------------------------------------------------------------------------
// Installation handler
// ---------------------------------------------------------------------------

chrome.runtime.onInstalled.addListener((details) => {
  console.log(`[Glide BG] Extension ${details.reason}: v${chrome.runtime.getManifest().version}`);

  if (details.reason === 'install') {
    // Initialize default settings
    chrome.storage.local.set({
      [SETTINGS_STORAGE_KEY]: normalizeSettings({}),
      [HISTORY_STORAGE_KEY]: [],
    });
  }
});
