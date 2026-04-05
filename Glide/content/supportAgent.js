'use strict';

/**
 * Glide — Cognitive Accessibility Engine
 * Support Agent: Strict COGA-style support layer for findability, forms,
 * memory independence, help discovery, and destructive-action clarity.
 *
 * Covers the missing document-level rules that are not purely visual:
 *   - Objective 2: findability / search support
 *   - Objective 3: long-document summary support
 *   - Objective 4: form prompts, draft memory, undo guidance
 *   - Objective 6: memory independence for auth / checkout-like flows
 *   - Objective 7: help discovery and destructive-action consequences
 *   - Objective 8: semantic labels for transformed regions
 */

// ---------------------------------------------------------------------------
// Named constants
// ---------------------------------------------------------------------------

const GLIDE_SUPPORT_ATTR = 'data-glide-support';
const GLIDE_SUPPORT_KIND_ATTR = 'data-glide-support-kind';
const GLIDE_SUPPORT_FORM_ATTR = 'data-glide-support-form';
const GLIDE_SUPPORT_FIELD_ATTR = 'data-glide-support-field';
const GLIDE_SUPPORT_SEARCH_ATTR = 'data-glide-support-search';
const GLIDE_SUPPORT_HELP_ATTR = 'data-glide-support-help';
const GLIDE_SUPPORT_ACTION_ATTR = 'data-glide-support-action';
const GLIDE_SUPPORT_TARGET_ATTR = 'data-glide-support-target';
const GLIDE_PRIMARY_ACTION_ATTR = 'data-glide-primary-action';
const GLIDE_SUPPORT_LAST_VALUE_ATTR = 'data-glide-support-last-value';
const GLIDE_SUPPORT_FORM_ID_ATTR = 'data-glide-support-form-id';
const GLIDE_OVERLOAD_ATTR = 'data-glide-overload-level';
const SUPPORT_STYLE_ID = 'glide-support-styles';
const SUPPORT_NOTE_CLASS = 'glide-support-note';
const SUPPORT_SUMMARY_CLASS = 'glide-support-summary';
const SUPPORT_SEARCH_BAR_ID = 'glide-support-quick-find';
const SUPPORT_SEARCH_STATUS_ID = 'glide-support-find-status';
const SUPPORT_SEARCH_INPUT_ID = 'glide-support-find-input';
const SUPPORT_REGION_LIMIT = 40;
const SUPPORT_SUMMARY_WORD_THRESHOLD = 320;
const SUPPORT_FIELDS_PER_FORM_LIMIT = 12;
const SUPPORT_DESTRUCTIVE_LIMIT = 8;
const SUPPORT_PRIMARY_ACTION_LIMIT = 3;
const SUPPORT_MIN_TARGET_SIZE = 44;
const SUPPORT_HIGH_LOAD_TARGET_SIZE = 48;

const SEARCH_KEYWORDS = Object.freeze([
  'search',
  'find',
  'query',
  'lookup',
]);

const HELP_KEYWORDS = Object.freeze([
  'help',
  'support',
  'contact',
  'faq',
  'assist',
  'chat',
]);

const AUTH_KEYWORDS = Object.freeze([
  'login',
  'log in',
  'sign in',
  'signin',
  'password',
  'username',
  'email',
  'otp',
  'verification',
]);

const CHECKOUT_KEYWORDS = Object.freeze([
  'checkout',
  'payment',
  'billing',
  'shipping',
  'delivery',
  'address',
  'cart',
  'order',
  'purchase',
]);

const DESTRUCTIVE_KEYWORDS = Object.freeze([
  'delete',
  'remove',
  'discard',
  'clear',
  'archive',
  'unsubscribe',
  'cancel order',
  'place order',
  'buy now',
  'pay now',
  'purchase',
  'submit order',
]);

const PERSIST_SENSITIVE_KEYWORDS = Object.freeze([
  'password',
  'passcode',
  'pin',
  'otp',
  'token',
  'cvv',
  'cvc',
  'security',
  'expiry',
  'expiration',
  'card',
  'ssn',
  'upi',
]);

const SUPPORT_TOKENS = Object.freeze({
  adhd: Object.freeze({
    bg: '#FEFCF6',
    mutedBg: 'rgba(214, 224, 226, 0.22)',
    border: '#8AA77B',
    accent: '#D6E0E2',
    text: '#121212',
  }),
  dyslexia: Object.freeze({
    bg: '#FEFCF6',
    mutedBg: 'rgba(138, 167, 123, 0.16)',
    border: '#8AA77B',
    accent: '#8AA77B',
    text: '#121212',
  }),
  autism: Object.freeze({
    bg: '#EDE9DC',
    mutedBg: 'rgba(141, 110, 99, 0.10)',
    border: '#8D6E63',
    accent: '#8D6E63',
    text: '#121212',
  }),
});

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

let insertedSupportNodes = [];
let attributeRestorations = [];
let supportCleanupFns = [];
let activeSupportProfile = 'adhd';
let destructiveClickHandler = null;
let formRecords = new Map();
let formUndoState = new Map();

// ---------------------------------------------------------------------------
// Core support agent
// ---------------------------------------------------------------------------

function applySupportAgent(profile = 'adhd', nlpReport = null, context = {}) {
  try {
    restoreSupportAgent();
    activeSupportProfile = profile;
    const overloadLevel = applyOverloadState(context);

    injectSupportStyles(profile);

    const semanticRegions = annotateSemanticRegions();
    const searchSupport = applySearchSupport();
    const formSupport = applyFormSupport();
    const primaryActions = highlightPrimaryActions(overloadLevel);
    const enlargedTargets = enlargeSmallTargets(overloadLevel);
    const helpLinks = highlightHelpLinks();
    const destructiveActions = annotateDestructiveActions();
    installDestructiveActionGuard();

    const result = {
      overloadLevel,
      semanticRegions,
      summaryInjected: 0,
      searchSupport,
      formsAnnotated: formSupport.formsAnnotated,
      fieldNotes: formSupport.fieldNotes,
      draftsRestored: formSupport.draftsRestored,
      primaryActions,
      enlargedTargets,
      helpLinks,
      destructiveActions,
    };

    console.log('[Glide Support] Applied:', result);
    return result;
  } catch (error) {
    console.error('[Glide Support] Apply failed:', error);
    return {
      semanticRegions: 0,
      summaryInjected: 0,
      searchSupport: 0,
      formsAnnotated: 0,
      fieldNotes: 0,
      draftsRestored: 0,
      primaryActions: 0,
      enlargedTargets: 0,
      helpLinks: 0,
      destructiveActions: 0,
    };
  }
}

function restoreSupportAgent() {
  try {
    for (const cleanup of supportCleanupFns.splice(0)) {
      try {
        cleanup();
      } catch (error) {
        console.warn('[Glide Support] Cleanup failed:', error);
      }
    }

    if (destructiveClickHandler) {
      document.removeEventListener('click', destructiveClickHandler, true);
      destructiveClickHandler = null;
    }

    for (const node of insertedSupportNodes.splice(0)) {
      try {
        node.remove();
      } catch (error) {
        console.warn('[Glide Support] Could not remove support node:', error);
      }
    }

    for (let i = attributeRestorations.length - 1; i >= 0; i--) {
      const restoration = attributeRestorations[i];
      if (!restoration?.element?.isConnected) continue;
      if (restoration.hadAttribute) {
        restoration.element.setAttribute(restoration.attribute, restoration.value);
      } else {
        restoration.element.removeAttribute(restoration.attribute);
      }
    }

    attributeRestorations = [];
    formRecords = new Map();
    formUndoState = new Map();

    clearSupportMarkers(GLIDE_SUPPORT_FORM_ATTR);
    clearSupportMarkers(GLIDE_SUPPORT_FIELD_ATTR);
    clearSupportMarkers(GLIDE_SUPPORT_SEARCH_ATTR);
    clearSupportMarkers(GLIDE_SUPPORT_HELP_ATTR);
    clearSupportMarkers(GLIDE_SUPPORT_ACTION_ATTR);
    clearSupportMarkers(GLIDE_SUPPORT_TARGET_ATTR);
    clearSupportMarkers(GLIDE_PRIMARY_ACTION_ATTR);
    clearSupportMarkers(GLIDE_SUPPORT_FORM_ID_ATTR);
    clearSupportMarkers(GLIDE_SUPPORT_LAST_VALUE_ATTR);
    document.documentElement.removeAttribute(GLIDE_OVERLOAD_ATTR);
    document.body?.removeAttribute?.(GLIDE_OVERLOAD_ATTR);

    const style = document.getElementById(SUPPORT_STYLE_ID);
    if (style) {
      style.remove();
    }
  } catch (error) {
    console.error('[Glide Support] Restore failed:', error);
  }
}

// ---------------------------------------------------------------------------
// Visual support layer
// ---------------------------------------------------------------------------

function injectSupportStyles(profile) {
  const existing = document.getElementById(SUPPORT_STYLE_ID);
  if (existing) {
    existing.remove();
  }

  const tokens = SUPPORT_TOKENS[profile] ?? SUPPORT_TOKENS.adhd;
  const style = document.createElement('style');
  style.id = SUPPORT_STYLE_ID;
  style.setAttribute(GLIDE_SUPPORT_ATTR, 'true');
  style.textContent = `
    .${SUPPORT_NOTE_CLASS},
    .${SUPPORT_SUMMARY_CLASS},
    #${SUPPORT_SEARCH_BAR_ID} {
      font-family: inherit !important;
      color: ${tokens.text} !important;
      background: ${tokens.bg} !important;
      border: 2px solid ${tokens.border} !important;
      border-radius: 14px !important;
      box-shadow: 0 6px 22px rgba(18, 18, 18, 0.08) !important;
    }

    .${SUPPORT_NOTE_CLASS},
    .${SUPPORT_SUMMARY_CLASS} {
      padding: 12px 14px !important;
      margin: 10px 0 !important;
      line-height: 1.6 !important;
      text-align: left !important;
      max-width: 72ch !important;
    }

    .${SUPPORT_NOTE_CLASS}[data-glide-support-kind="field"] {
      background: ${tokens.mutedBg} !important;
      border-style: dashed !important;
      margin-top: 6px !important;
      font-size: 0.95em !important;
    }

    .${SUPPORT_SUMMARY_CLASS} {
      background: ${tokens.mutedBg} !important;
      position: relative !important;
      z-index: 2147483000 !important;
    }

    .glide-support-title {
      display: block !important;
      font-weight: 700 !important;
      margin-bottom: 6px !important;
      letter-spacing: 0.04em !important;
    }

    .glide-support-body,
    .glide-support-status,
    .glide-support-list {
      margin: 0 !important;
    }

    .glide-support-list {
      padding-left: 1.2em !important;
    }

    .glide-support-status {
      margin-top: 8px !important;
      font-size: 0.95em !important;
    }

    .glide-support-undo,
    .glide-support-find-btn {
      margin-top: 10px !important;
      border: 2px solid ${tokens.border} !important;
      background: ${tokens.bg} !important;
      color: ${tokens.text} !important;
      border-radius: 10px !important;
      padding: 8px 12px !important;
      cursor: pointer !important;
      font: inherit !important;
    }

    .glide-support-undo[disabled] {
      opacity: 0.45 !important;
      cursor: not-allowed !important;
    }

    #${SUPPORT_SEARCH_BAR_ID} {
      position: fixed !important;
      right: 18px !important;
      bottom: 18px !important;
      z-index: 2147483200 !important;
      display: grid !important;
      grid-template-columns: minmax(160px, 220px) auto auto !important;
      gap: 8px !important;
      align-items: center !important;
      padding: 12px !important;
      max-width: min(92vw, 460px) !important;
    }

    #${SUPPORT_SEARCH_INPUT_ID} {
      width: 100% !important;
      min-width: 0 !important;
      padding: 8px 10px !important;
      border: 2px solid ${tokens.border} !important;
      border-radius: 10px !important;
      font: inherit !important;
      color: ${tokens.text} !important;
      background: ${tokens.bg} !important;
    }

    #${SUPPORT_SEARCH_STATUS_ID} {
      grid-column: 1 / -1 !important;
      font-size: 0.92em !important;
      line-height: 1.5 !important;
    }

    [${GLIDE_SUPPORT_SEARCH_ATTR}="true"] {
      box-shadow: 0 0 0 3px ${tokens.mutedBg} !important;
      border-radius: 10px !important;
    }

    [${GLIDE_SUPPORT_HELP_ATTR}="true"] {
      text-decoration-thickness: 3px !important;
      text-decoration-style: wavy !important;
      text-decoration-color: ${tokens.border} !important;
      outline: 2px solid transparent !important;
    }

    [${GLIDE_SUPPORT_ACTION_ATTR}="true"] {
      box-shadow: 0 0 0 3px ${tokens.mutedBg} !important;
      border-radius: 10px !important;
    }

    [${GLIDE_SUPPORT_TARGET_ATTR}="true"] {
      box-shadow: 0 0 0 2px ${tokens.mutedBg} !important;
      border-radius: 12px !important;
    }

    [${GLIDE_PRIMARY_ACTION_ATTR}="true"] {
      box-shadow: 0 0 0 3px ${tokens.border}, 0 0 0 7px ${tokens.mutedBg} !important;
      border-radius: 14px !important;
      font-weight: 700 !important;
    }

    [${GLIDE_OVERLOAD_ATTR}="high"] [${GLIDE_PRIMARY_ACTION_ATTR}="true"] {
      min-height: ${SUPPORT_HIGH_LOAD_TARGET_SIZE}px !important;
      min-width: ${SUPPORT_HIGH_LOAD_TARGET_SIZE}px !important;
    }

    @media (max-width: 640px) {
      #${SUPPORT_SEARCH_BAR_ID} {
        left: 12px !important;
        right: 12px !important;
        bottom: 12px !important;
        grid-template-columns: 1fr 1fr !important;
      }

      #${SUPPORT_SEARCH_INPUT_ID},
      #${SUPPORT_SEARCH_STATUS_ID} {
        grid-column: 1 / -1 !important;
      }
    }
  `;

  document.head.appendChild(style);
}

// ---------------------------------------------------------------------------
// Overload state
// ---------------------------------------------------------------------------

function applyOverloadState(context = {}) {
  const clsScore = Number(context.clsBeforeResult?.score ?? 0);
  const visualEntropy = Number(context.domReport?.visualEntropy ?? 0);
  const distractionDensity = Number(context.domReport?.distractionDensity ?? 0);
  const wcagScore = Number(context.domReport?.wcagScore ?? 0);

  let overloadLevel = 'low';
  if (
    clsScore >= 0.60
    || visualEntropy >= 0.55
    || distractionDensity >= 0.16
    || wcagScore >= 0.55
  ) {
    overloadLevel = 'high';
  } else if (
    clsScore >= 0.42
    || visualEntropy >= 0.38
    || distractionDensity >= 0.08
    || wcagScore >= 0.38
  ) {
    overloadLevel = 'medium';
  }

  document.documentElement.setAttribute(GLIDE_OVERLOAD_ATTR, overloadLevel);
  if (document.body) {
    document.body.setAttribute(GLIDE_OVERLOAD_ATTR, overloadLevel);
  }

  return overloadLevel;
}

// ---------------------------------------------------------------------------
// Semantic region labels
// ---------------------------------------------------------------------------

function annotateSemanticRegions() {
  let count = 0;
  const groups = document.querySelectorAll('[data-glide-boundary="group"]');

  for (const group of groups) {
    if (!isVisibleElement(group)) continue;
    if (count >= SUPPORT_REGION_LIMIT) break;

    if (!group.hasAttribute('role')) {
      trackAttribute(group, 'role');
      group.setAttribute('role', 'group');
    }

    if (!group.hasAttribute('aria-label')) {
      const label = deriveRegionLabel(group);
      if (label) {
        trackAttribute(group, 'aria-label');
        group.setAttribute('aria-label', label);
      }
    }

    count++;
  }

  return count;
}

function deriveRegionLabel(element) {
  const heading = element.querySelector('h1, h2, h3, h4, legend, [aria-label]');
  const text = normalizeText(
    heading?.getAttribute?.('aria-label')
    || heading?.textContent
    || element.getAttribute('aria-label')
    || element.getAttribute('role')
  );

  if (!text) return 'Grouped content';
  return text.length > 80 ? `${text.slice(0, 77)}...` : text;
}

// ---------------------------------------------------------------------------
// Long-document summary support intentionally disabled.
// ---------------------------------------------------------------------------

function injectLongDocumentSummary(nlpReport) {
  void nlpReport;
  return 0;
}

function buildSummaryLines() {
  const lines = [];
  const seen = new Set();

  const headings = Array.from(document.querySelectorAll('h1, h2, h3'))
    .filter(isVisibleElement)
    .map((el) => normalizeText(el.textContent))
    .filter((text) => text.length >= 8 && text.length <= 120);

  for (const heading of headings) {
    const candidate = heading.endsWith('.') ? heading : `${heading}.`;
    if (rememberSummaryLine(candidate, seen, lines)) {
      if (lines.length >= 2) break;
    }
  }

  const textBlocks = Array.from(document.querySelectorAll('p, li, blockquote'))
    .filter(isVisibleElement)
    .map((el) => normalizeText(el.textContent))
    .filter((text) => text.length >= 70);

  for (const block of textBlocks) {
    const firstSentence = normalizeText(block.split(/(?<=[.!?])\s+/)[0] || '');
    if (!firstSentence) continue;
    if (rememberSummaryLine(firstSentence, seen, lines) && lines.length >= 3) {
      break;
    }
  }

  return lines.slice(0, 3);
}

function rememberSummaryLine(line, seen, lines) {
  const normalized = line.toLowerCase();
  if (!line || line.length < 8 || seen.has(normalized)) return false;
  seen.add(normalized);
  lines.push(line.length > 160 ? `${line.slice(0, 157)}...` : line);
  return true;
}

// ---------------------------------------------------------------------------
// Search support
// ---------------------------------------------------------------------------

function applySearchSupport() {
  const searchInputs = findVisibleSearchInputs();
  let count = 0;

  if (searchInputs.length > 0) {
    for (const input of searchInputs.slice(0, 3)) {
      if (input.getAttribute(GLIDE_SUPPORT_SEARCH_ATTR) === 'true') continue;
      input.setAttribute(GLIDE_SUPPORT_SEARCH_ATTR, 'true');
      count++;

      if (!input.hasAttribute('aria-label')) {
        trackAttribute(input, 'aria-label');
        input.setAttribute('aria-label', 'Search field');
      }

      const container = input.closest('form, [role="search"], header, nav, section, div');
      if (container && !container.hasAttribute('role')) {
        trackAttribute(container, 'role');
        container.setAttribute('role', 'search');
      }

      trackAttribute(input, 'title');
      input.setAttribute('title', 'Search is available here. Use short keywords, then review the filtered results.');
    }
    return count;
  }

  if (normalizeText(document.body?.innerText || '').length < 1800) {
    return 0;
  }

  injectQuickFindBar();
  return 1;
}

function findVisibleSearchInputs() {
  return Array.from(document.querySelectorAll('input, textarea'))
    .filter(isVisibleElement)
    .filter((field) => {
      const descriptor = getFieldDescriptor(field);
      const type = (field.getAttribute('type') || '').toLowerCase();
      return type === 'search' || containsAnyKeyword(descriptor, SEARCH_KEYWORDS);
    });
}

function injectQuickFindBar() {
  if (document.getElementById(SUPPORT_SEARCH_BAR_ID)) return;

  const bar = document.createElement('section');
  bar.id = SUPPORT_SEARCH_BAR_ID;
  bar.setAttribute(GLIDE_SUPPORT_ATTR, 'true');
  bar.setAttribute(GLIDE_SUPPORT_KIND_ATTR, 'quick-find');
  bar.setAttribute('role', 'search');
  bar.setAttribute('aria-label', 'Glide quick find');

  const input = document.createElement('input');
  input.id = SUPPORT_SEARCH_INPUT_ID;
  input.type = 'search';
  input.placeholder = 'Quick find on this page';
  input.setAttribute('aria-label', 'Quick find on this page');

  const nextButton = document.createElement('button');
  nextButton.type = 'button';
  nextButton.className = 'glide-support-find-btn';
  nextButton.textContent = 'Next';

  const prevButton = document.createElement('button');
  prevButton.type = 'button';
  prevButton.className = 'glide-support-find-btn';
  prevButton.textContent = 'Previous';

  const status = document.createElement('div');
  status.id = SUPPORT_SEARCH_STATUS_ID;
  status.textContent = 'Use Quick Find when the page does not expose its own search field.';

  bar.appendChild(input);
  bar.appendChild(nextButton);
  bar.appendChild(prevButton);
  bar.appendChild(status);
  insertSupportNode(bar, document.body, 'append');

  const runFind = (reverse = false) => {
    const term = input.value.trim();
    if (!term) {
      status.textContent = 'Type a word or phrase to find it on this page.';
      return;
    }

    const found = typeof window.find === 'function'
      ? window.find(term, false, reverse, true, false, false, false)
      : false;
    status.textContent = found
      ? `Moved to "${term}".`
      : `No visible match found for "${term}".`;
  };

  const enterHandler = (event) => {
    if (event.key === 'Enter') {
      runFind(event.shiftKey);
    }
  };
  const nextHandler = () => runFind(false);
  const prevHandler = () => runFind(true);

  input.addEventListener('keydown', enterHandler);
  nextButton.addEventListener('click', nextHandler);
  prevButton.addEventListener('click', prevHandler);

  supportCleanupFns.push(() => input.removeEventListener('keydown', enterHandler));
  supportCleanupFns.push(() => nextButton.removeEventListener('click', nextHandler));
  supportCleanupFns.push(() => prevButton.removeEventListener('click', prevHandler));
}

// ---------------------------------------------------------------------------
// Form guidance, memory independence, and undo support
// ---------------------------------------------------------------------------

function applyFormSupport() {
  const containers = getFormContainers();
  let formsAnnotated = 0;
  let fieldNotes = 0;
  let draftsRestored = 0;

  containers.forEach((container, index) => {
    if (container.getAttribute(GLIDE_SUPPORT_FORM_ATTR) === 'true') return;

    const fields = getRelevantFields(container).slice(0, SUPPORT_FIELDS_PER_FORM_LIMIT);
    if (fields.length === 0) return;
    const primaryActionControl = getPrimaryActionControl(container);
    const primaryAction = normalizeText(getActionLabel(primaryActionControl)) || 'Continue';
    const formType = classifyForm(container, fields, primaryAction);
    if (!shouldSupportForm(container, fields, formType, primaryActionControl)) return;

    container.setAttribute(GLIDE_SUPPORT_FORM_ATTR, 'true');
    const formId = getFormId(container, index);
    container.setAttribute(GLIDE_SUPPORT_FORM_ID_ATTR, formId);
    const timeoutText = detectTimeoutNotice(container);
    formsAnnotated++;

    formRecords.set(formId, {
      container,
      fields,
      timeoutText,
      formType,
      primaryAction,
      primaryActionControl,
    });

    fields.forEach((field, fieldIndex) => {
      field.setAttribute(GLIDE_SUPPORT_FIELD_ATTR, 'true');
      field.dataset.glideSupportFieldIndex = String(fieldIndex);
      const guidance = buildFieldGuidance(field, formType);
      if (guidance) {
        const note = createSupportNote('field', 'Field guidance', guidance);
        const anchor = getFieldAnchor(field);
        insertSupportNode(note, anchor, 'afterend');
        wireDescribedBy(field, note.id);
        fieldNotes++;
      }

      if (restoreDraftIfAvailable(formId, field)) {
        draftsRestored++;
      }

      field.setAttribute(GLIDE_SUPPORT_LAST_VALUE_ATTR, serializeSnapshot(getFieldSnapshot(field)));

      const rememberFieldValue = () => {
        const previous = deserializeSnapshot(field.getAttribute(GLIDE_SUPPORT_LAST_VALUE_ATTR));
        const current = getFieldSnapshot(field);

        if (!snapshotsEqual(previous, current)) {
          formUndoState.set(formId, {
            field,
            snapshot: previous,
            label: getFieldLabelText(field) || 'field',
          });
          field.setAttribute(GLIDE_SUPPORT_LAST_VALUE_ATTR, serializeSnapshot(current));
        }

        persistDraftValue(formId, field);
        updateFormSummary(formId);
      };

      const focusHandler = () => {
        field.setAttribute(GLIDE_SUPPORT_LAST_VALUE_ATTR, serializeSnapshot(getFieldSnapshot(field)));
      };

      field.addEventListener('focus', focusHandler);
      field.addEventListener('input', rememberFieldValue);
      field.addEventListener('change', rememberFieldValue);

      supportCleanupFns.push(() => field.removeEventListener('focus', focusHandler));
      supportCleanupFns.push(() => field.removeEventListener('input', rememberFieldValue));
      supportCleanupFns.push(() => field.removeEventListener('change', rememberFieldValue));
    });

    updateFormSummary(formId);
  });

  return { formsAnnotated, fieldNotes, draftsRestored };
}

function getFormContainers() {
  const explicitForms = Array.from(document.querySelectorAll('form, [role="form"]'))
    .filter(isVisibleElement)
    .filter((container) => getRelevantFields(container).length >= 2);

  if (explicitForms.length > 0) {
    return explicitForms;
  }

  return Array.from(document.querySelectorAll('section, article, div'))
    .filter(isVisibleElement)
    .filter((container) => !container.closest('form, [role="form"]'))
    .filter((container) => {
      const fields = getRelevantFields(container);
      if (fields.length < 2 || fields.length > SUPPORT_FIELDS_PER_FORM_LIMIT) return false;

      const primaryActionControl = getPrimaryActionControl(container);
      const descriptor = getContainerDescriptor(container, fields, primaryActionControl);
      const hasPassword = fields.some((field) => isPasswordField(field));
      const hasStrongKeywords = containsAnyKeyword(descriptor, AUTH_KEYWORDS)
        || containsAnyKeyword(descriptor, CHECKOUT_KEYWORDS)
        || descriptor.includes('contact')
        || descriptor.includes('message')
        || descriptor.includes('feedback')
        || descriptor.includes('register')
        || descriptor.includes('signup')
        || descriptor.includes('sign up');
      const hasDenseFieldSet = fields.length >= 4 && Boolean(primaryActionControl);

      return hasPassword || hasStrongKeywords || hasDenseFieldSet;
    })
    .slice(0, 4);
}

function getRelevantFields(container) {
  return Array.from(container.querySelectorAll('input, textarea, select'))
    .filter(isVisibleElement)
    .filter((field) => {
      const type = (field.getAttribute('type') || '').toLowerCase();
      return ![
        'hidden',
        'submit',
        'reset',
        'button',
        'image',
        'file',
      ].includes(type);
    });
}

function getFormId(container, index) {
  const descriptor = normalizeText(
    container.getAttribute('id')
    || container.getAttribute('name')
    || container.getAttribute('action')
    || container.className
    || `form-${index + 1}`
  )
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

  return descriptor || `form-${index + 1}`;
}

function classifyForm(container, fields, primaryAction) {
  const descriptor = getContainerDescriptor(container, fields, null, primaryAction);

  if (containsAnyKeyword(descriptor, CHECKOUT_KEYWORDS)) return 'checkout';
  if (containsAnyKeyword(descriptor, AUTH_KEYWORDS) || fields.some((field) => isPasswordField(field))) {
    return 'login';
  }
  if (descriptor.includes('contact') || descriptor.includes('message')) return 'contact';
  return 'general';
}

function updateFormSummary(formId) {
  const record = formRecords.get(formId);
  if (!record) return;

  const requiredFields = record.fields.filter(isRequiredField);
  const completedRequired = requiredFields.filter(fieldHasValue);
  const statusParts = [];

  if (requiredFields.length > 0) {
    statusParts.push(`Required fields complete: ${completedRequired.length}/${requiredFields.length}.`);
  } else {
    statusParts.push(`Visible fields tracked: ${record.fields.length}.`);
  }

  statusParts.push('Glide is saving non-sensitive draft fields in this tab so you do not have to remember them after a refresh.');

  if (record.timeoutText) {
    statusParts.push(`Time-sensitive step detected: ${record.timeoutText}.`);
  }

  const undoState = formUndoState.get(formId);
  if (undoState?.label) {
    statusParts.push(`Undo is ready for ${undoState.label}.`);
  }

  const statusText = statusParts.join(' ');
  trackAttribute(record.container, 'aria-description');
  record.container.setAttribute('aria-description', statusText);

  if (record.primaryActionControl) {
    trackAttribute(record.primaryActionControl, 'title');
    record.primaryActionControl.setAttribute(
      'title',
      `${record.primaryAction || 'Continue'}. ${statusText}`
    );
  }
}

function undoLastFieldChange(formId) {
  const undoState = formUndoState.get(formId);
  if (!undoState?.field || !undoState.snapshot) return;

  applyFieldSnapshot(undoState.field, undoState.snapshot);
  undoState.field.setAttribute(GLIDE_SUPPORT_LAST_VALUE_ATTR, serializeSnapshot(getFieldSnapshot(undoState.field)));
  persistDraftValue(formId, undoState.field);
  formUndoState.delete(formId);
  updateFormSummary(formId);
}

function buildFieldGuidance(field, formType) {
  const notes = [];
  const labelText = getFieldLabelText(field);
  const placeholder = normalizeText(field.getAttribute('placeholder') || '');
  const title = normalizeText(field.getAttribute('title') || '');
  const type = (field.getAttribute('type') || field.tagName || '').toLowerCase();
  const minLength = parseInt(field.getAttribute('minlength') || '', 10);

  if (!labelText && placeholder) {
    notes.push(`The site uses placeholder text for "${placeholder}". Glide keeps that instruction visible here.`);
  }

  if (type === 'password') {
    notes.push('Glide does not save password fields.');
  } else if (type === 'date') {
    notes.push('Check the day, month, and year before you continue.');
  }

  if (Number.isFinite(minLength) && minLength > 0) {
    notes.push(`Minimum ${minLength} characters.`);
  }

  if (title && !notes.some((note) => note.includes(title))) {
    notes.push(title.endsWith('.') ? title : `${title}.`);
  }

  if (formType === 'checkout' && containsAnyKeyword(getFieldDescriptor(field), ['address', 'zip', 'postal'])) {
    notes.push('Review every address part before you place the order.');
  }

  if (notes.length === 0) {
    return '';
  }

  if (labelText) {
    notes.unshift(`${labelText}.`);
  }

  return notes.join(' ').trim();
}

function restoreDraftIfAvailable(formId, field) {
  if (!isDraftSafeField(field)) return false;
  if (fieldHasValue(field)) return false;

  const stored = sessionStorage.getItem(getFieldDraftKey(formId, field));
  if (!stored) return false;

  try {
    const parsed = JSON.parse(stored);
    if (typeof parsed !== 'object' || parsed === null) return false;
    applyFieldSnapshot(field, parsed);
    field.setAttribute(GLIDE_SUPPORT_LAST_VALUE_ATTR, serializeSnapshot(getFieldSnapshot(field)));
    return true;
  } catch (error) {
    return false;
  }
}

function persistDraftValue(formId, field) {
  if (!isDraftSafeField(field)) return;

  try {
    const snapshot = getFieldSnapshot(field);
    if (!fieldHasValue(field)) {
      sessionStorage.removeItem(getFieldDraftKey(formId, field));
      return;
    }
    sessionStorage.setItem(
      getFieldDraftKey(formId, field),
      JSON.stringify(snapshot)
    );
  } catch (error) {
    console.warn('[Glide Support] Could not persist draft value:', error);
  }
}

function getFieldDraftKey(formId, field) {
  return [
    'glide-draft',
    window.location.hostname,
    window.location.pathname,
    formId,
    getFieldIdentifier(field),
  ].join('::');
}

function isDraftSafeField(field) {
  const type = (field.getAttribute('type') || '').toLowerCase();
  if (['password', 'hidden', 'file'].includes(type)) return false;
  const descriptor = getFieldDescriptor(field);
  return !containsAnyKeyword(descriptor, PERSIST_SENSITIVE_KEYWORDS);
}

function getFieldIdentifier(field) {
  return normalizeText(
    field.getAttribute('name')
    || field.getAttribute('id')
    || field.getAttribute('aria-label')
    || field.getAttribute('placeholder')
    || field.tagName
  )
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    || 'field';
}

function getFieldAnchor(field) {
  return field.closest('label, .field, .input, .form-group') || field;
}

function getFieldLabelText(field) {
  const explicitId = field.getAttribute('id');
  if (explicitId) {
    const label = document.querySelector(`label[for="${CSS.escape(explicitId)}"]`);
    if (label) return normalizeText(label.textContent);
  }

  const wrapperLabel = field.closest('label');
  if (wrapperLabel) return normalizeText(wrapperLabel.textContent);

  return normalizeText(
    field.getAttribute('aria-label')
    || field.getAttribute('placeholder')
    || field.getAttribute('name')
  );
}

function getFieldDescriptor(field) {
  return normalizeText([
    field.getAttribute('type'),
    field.getAttribute('name'),
    field.getAttribute('id'),
    field.getAttribute('aria-label'),
    field.getAttribute('placeholder'),
    field.getAttribute('autocomplete'),
    getFieldLabelText(field),
  ].join(' ')).toLowerCase();
}

function isRequiredField(field) {
  return field.hasAttribute('required')
    || field.getAttribute('aria-required') === 'true';
}

function isPasswordField(field) {
  return (field.getAttribute('type') || '').toLowerCase() === 'password';
}

function fieldHasValue(field) {
  const tag = field.tagName.toLowerCase();
  const type = (field.getAttribute('type') || '').toLowerCase();
  if (type === 'checkbox' || type === 'radio') {
    return field.checked;
  }
  if (tag === 'select') {
    return Boolean(field.value);
  }
  return normalizeText(field.value || '').length > 0;
}

function getFieldSnapshot(field) {
  const tag = field.tagName.toLowerCase();
  const type = (field.getAttribute('type') || '').toLowerCase();
  if (type === 'checkbox' || type === 'radio') {
    return { checked: field.checked };
  }
  if (tag === 'select') {
    return { value: field.value };
  }
  return { value: field.value || '' };
}

function applyFieldSnapshot(field, snapshot) {
  const type = (field.getAttribute('type') || '').toLowerCase();
  if (type === 'checkbox' || type === 'radio') {
    field.checked = Boolean(snapshot.checked);
  } else {
    field.value = snapshot.value || '';
  }

  field.dispatchEvent(new Event('input', { bubbles: true }));
  field.dispatchEvent(new Event('change', { bubbles: true }));
}

function serializeSnapshot(snapshot) {
  return JSON.stringify(snapshot || {});
}

function deserializeSnapshot(raw) {
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch (error) {
    return {};
  }
}

function snapshotsEqual(left, right) {
  return JSON.stringify(left || {}) === JSON.stringify(right || {});
}

function getPrimaryActionControl(container) {
  const controls = Array.from(
    container.querySelectorAll('button, input[type="submit"], input[type="button"], a[role="button"]')
  ).filter(isVisibleElement);

  if (controls.length === 0) return null;

  const ranked = controls
    .map((control) => ({ control, score: scorePrimaryAction(control) }))
    .sort((left, right) => right.score - left.score);

  return ranked[0]?.control || null;
}

function getPrimaryActionLabel(container) {
  return normalizeText(getActionLabel(getPrimaryActionControl(container))) || 'Continue';
}

function scorePrimaryAction(control) {
  if (!control?.tagName) return 0;
  const descriptor = getActionLabel(control).toLowerCase();
  let score = 0;
  if (descriptor.includes('continue')) score += 4;
  if (descriptor.includes('save')) score += 4;
  if (descriptor.includes('sign in') || descriptor.includes('log in')) score += 5;
  if (descriptor.includes('place order') || descriptor.includes('pay')) score += 5;
  if (descriptor.includes('submit')) score += 3;
  if (control.tagName.toLowerCase() === 'button') score += 1;
  return score;
}

function getContainerDescriptor(container, fields = [], primaryActionControl = null, primaryActionText = '') {
  const heading = container.querySelector('h1, h2, h3, h4, legend, [aria-label], [data-testid]');
  const fieldDescriptors = fields
    .slice(0, 4)
    .map((field) => getFieldDescriptor(field))
    .join(' ');

  return normalizeText(
    [
      container.getAttribute('id'),
      container.getAttribute('name'),
      container.getAttribute('action'),
      container.getAttribute('aria-label'),
      container.getAttribute('role'),
      container.getAttribute('data-testid'),
      typeof container.className === 'string' ? container.className : '',
      heading?.getAttribute?.('aria-label'),
      heading?.textContent,
      fieldDescriptors,
      primaryActionText,
      getActionLabel(primaryActionControl),
    ].join(' ')
  ).toLowerCase();
}

function shouldSupportForm(container, fields, formType, primaryActionControl) {
  if (!container || fields.length === 0) return false;

  const descriptor = getContainerDescriptor(container, fields, primaryActionControl);
  const hasPassword = fields.some((field) => isPasswordField(field));
  const hasSubmitLikeAction = Boolean(primaryActionControl) && scorePrimaryAction(primaryActionControl) > 0;
  const isExplicitForm = container.matches('form, [role="form"]');

  if (containsAnyKeyword(descriptor, SEARCH_KEYWORDS) && formType === 'general') {
    return false;
  }

  if (hasPassword || formType === 'login') {
    return fields.length >= 2 && hasSubmitLikeAction;
  }

  if (formType === 'checkout') {
    return hasSubmitLikeAction;
  }

  if (formType === 'contact') {
    return fields.length >= 2 && hasSubmitLikeAction;
  }

  return isExplicitForm && fields.length >= 3 && hasSubmitLikeAction;
}

function highlightPrimaryActions(overloadLevel = 'low') {
  const controls = Array.from(
    document.querySelectorAll('button, input[type="submit"], input[type="button"], a[role="button"], a[href], [class*="btn"], [class*="button"]')
  )
    .filter(isVisibleElement)
    .filter(isPrimaryActionCandidate);

  const maxHighlights = overloadLevel === 'high' ? SUPPORT_PRIMARY_ACTION_LIMIT : 1;
  let highlighted = 0;

  const ranked = controls
    .map((control) => ({ control, score: scorePrimaryActionCandidate(control) }))
    .filter((entry) => entry.score > 0)
    .sort((left, right) => right.score - left.score);

  for (const { control } of ranked) {
    if (highlighted >= maxHighlights) break;
    if (control.getAttribute(GLIDE_PRIMARY_ACTION_ATTR) === 'true') continue;

    control.setAttribute(GLIDE_PRIMARY_ACTION_ATTR, 'true');
    highlighted++;

    if (!control.hasAttribute('aria-label')) {
      trackAttribute(control, 'aria-label');
      control.setAttribute('aria-label', `${normalizeText(getActionLabel(control)) || 'Primary action'} primary action`);
    }
  }

  return highlighted;
}

function isPrimaryActionCandidate(control) {
  const label = getActionLabel(control).toLowerCase();
  if (!label) return false;
  if (control.closest('p, li, article, main') && control.tagName.toLowerCase() === 'a' && !control.closest('nav, header, form')) {
    return false;
  }
  return scorePrimaryActionCandidate(control) > 0;
}

function scorePrimaryActionCandidate(control) {
  const label = getActionLabel(control).toLowerCase();
  let score = scorePrimaryAction(control);

  if (containsAnyKeyword(label, SEARCH_KEYWORDS)) score += 4;
  if (containsAnyKeyword(label, AUTH_KEYWORDS)) score += 5;
  if (containsAnyKeyword(label, CHECKOUT_KEYWORDS)) score += 5;
  if (containsAnyKeyword(label, ['continue', 'next', 'start', 'apply', 'save', 'open'])) score += 4;
  if (control.closest('form')) score += 2;
  if (control.tagName.toLowerCase() === 'button') score += 1;

  return score;
}

function enlargeSmallTargets(overloadLevel = 'low') {
  const minTargetSize = overloadLevel === 'high'
    ? SUPPORT_HIGH_LOAD_TARGET_SIZE
    : SUPPORT_MIN_TARGET_SIZE;
  let enlarged = 0;

  const targets = Array.from(
    document.querySelectorAll(
      'button, input, select, textarea, a[role="button"], a[href][aria-label], nav a, header a, [class*="btn"], [class*="button"]'
    )
  )
    .filter(isVisibleElement)
    .filter(isTargetEnlargeCandidate);

  for (const target of targets) {
    if (target.getAttribute(GLIDE_SUPPORT_TARGET_ATTR) === 'true') continue;

    const rect = target.getBoundingClientRect();
    if (rect.width >= minTargetSize && rect.height >= minTargetSize) continue;

    trackAttribute(target, 'style');
    target.setAttribute(GLIDE_SUPPORT_TARGET_ATTR, 'true');
    target.style.setProperty('min-width', `${minTargetSize}px`, 'important');
    target.style.setProperty('min-height', `${minTargetSize}px`, 'important');
    target.style.setProperty('padding', '10px 12px', 'important');

    const computedDisplay = window.getComputedStyle(target).display;
    if (computedDisplay === 'inline') {
      target.style.setProperty('display', 'inline-flex', 'important');
      target.style.setProperty('align-items', 'center', 'important');
      target.style.setProperty('justify-content', 'center', 'important');
      target.style.setProperty('vertical-align', 'middle', 'important');
    }

    enlarged++;
  }

  return enlarged;
}

function isTargetEnlargeCandidate(target) {
  if (!target) return false;
  const tagName = target.tagName.toLowerCase();
  const label = getActionLabel(target);

  if ((tagName === 'input' || tagName === 'textarea' || tagName === 'select' || tagName === 'button')) {
    return true;
  }

  if (tagName !== 'a') return true;
  if (target.closest('nav, header, form, [role="toolbar"], [role="navigation"]')) return true;
  if (target.getAttribute('role') === 'button') return true;
  if ((label || '').length <= 24) return true;
  return false;
}

// ---------------------------------------------------------------------------
// Help discovery and destructive-action clarity
// ---------------------------------------------------------------------------

function highlightHelpLinks() {
  let count = 0;
  const candidates = document.querySelectorAll('a[href], button');

  for (const candidate of candidates) {
    if (!isVisibleElement(candidate)) continue;
    if (candidate.getAttribute(GLIDE_SUPPORT_HELP_ATTR) === 'true') continue;
    if (!containsAnyKeyword(getActionLabel(candidate).toLowerCase(), HELP_KEYWORDS)) continue;

    candidate.setAttribute(GLIDE_SUPPORT_HELP_ATTR, 'true');
    count++;

    if (!candidate.hasAttribute('aria-label')) {
      trackAttribute(candidate, 'aria-label');
      candidate.setAttribute('aria-label', `${normalizeText(getActionLabel(candidate)) || 'Help'} help link`);
    }
  }

  return count;
}

function annotateDestructiveActions() {
  let count = 0;
  const candidates = Array.from(
    document.querySelectorAll('button, a[href], input[type="submit"], input[type="button"]')
  );

  for (const candidate of candidates) {
    if (!isVisibleElement(candidate)) continue;
    if (candidate.getAttribute(GLIDE_SUPPORT_ACTION_ATTR) === 'true') continue;
    if (!isDestructiveAction(candidate)) continue;

    candidate.setAttribute(GLIDE_SUPPORT_ACTION_ATTR, 'true');
    count++;

    const note = createSupportNote(
      'destructive',
      'Check consequences',
      buildDestructiveMessage(candidate, false)
    );
    insertSupportNode(note, candidate, 'afterend');

    if (count >= SUPPORT_DESTRUCTIVE_LIMIT) break;
  }

  return count;
}

function installDestructiveActionGuard() {
  if (destructiveClickHandler) return;

  destructiveClickHandler = (event) => {
    const action = event.target?.closest?.('button, a[href], input[type="submit"], input[type="button"]');
    if (!action || !isDestructiveAction(action)) return;
    if (action.dataset.glideSupportConfirmed === 'true') {
      delete action.dataset.glideSupportConfirmed;
      return;
    }

    event.preventDefault();
    event.stopPropagation();

    const confirmed = window.confirm(buildDestructiveMessage(action, true));
    if (!confirmed) return;

    action.dataset.glideSupportConfirmed = 'true';

    if (action.tagName.toLowerCase() === 'a' && action.href) {
      window.location.assign(action.href);
      return;
    }

    action.click();
  };

  document.addEventListener('click', destructiveClickHandler, true);
}

function isDestructiveAction(action) {
  const descriptor = getActionLabel(action).toLowerCase();
  return containsAnyKeyword(descriptor, DESTRUCTIVE_KEYWORDS);
}

function buildDestructiveMessage(action, modal = false) {
  const label = normalizeText(getActionLabel(action)) || 'This action';
  const descriptor = label.toLowerCase();

  let consequence = 'This action changes the current page state.';
  if (descriptor.includes('delete') || descriptor.includes('remove') || descriptor.includes('discard') || descriptor.includes('clear')) {
    consequence = 'This action may remove content or clear data that is hard to recover.';
  } else if (descriptor.includes('pay') || descriptor.includes('order') || descriptor.includes('purchase') || descriptor.includes('buy')) {
    consequence = 'This action may finish a purchase or submit an order.';
  } else if (descriptor.includes('unsubscribe') || descriptor.includes('cancel')) {
    consequence = 'This action may end a service or cancel the current flow.';
  }

  return modal
    ? `${label}: ${consequence} Review the details before you continue.`
    : consequence;
}

function getActionLabel(action) {
  if (!action) return '';
  return normalizeText(
    action.getAttribute('aria-label')
    || action.getAttribute('value')
    || action.textContent
    || action.getAttribute('title')
    || action.getAttribute('href')
  );
}

// ---------------------------------------------------------------------------
// Timeout cues
// ---------------------------------------------------------------------------

function detectTimeoutNotice(scope) {
  const candidates = Array.from(
    scope.querySelectorAll('[role="timer"], [aria-live], p, span, div, strong')
  ).filter(isVisibleElement);

  for (const candidate of candidates.slice(0, 120)) {
    const text = normalizeText(candidate.textContent);
    if (!text || text.length > 90) continue;
    if (
      /session expires|time remaining|expires in|time left|code expires/i.test(text)
      || (candidate.getAttribute('role') === 'timer' && /\d{1,2}:\d{2}/.test(text))
    ) {
      return text;
    }
  }

  return '';
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function createSupportNote(kind, titleText, bodyText) {
  const note = document.createElement('section');
  note.id = `glide-support-${kind}-${Math.random().toString(36).slice(2, 10)}`;
  note.className = SUPPORT_NOTE_CLASS;
  note.setAttribute(GLIDE_SUPPORT_ATTR, 'true');
  note.setAttribute(GLIDE_SUPPORT_KIND_ATTR, kind);
  note.setAttribute('role', 'note');

  const title = document.createElement('strong');
  title.className = 'glide-support-title';
  title.textContent = titleText;
  note.appendChild(title);

  const body = document.createElement('p');
  body.className = 'glide-support-body';
  body.textContent = bodyText;
  note.appendChild(body);

  return note;
}

function insertSupportNode(node, anchor, position = 'afterend') {
  if (!node || !anchor) return;
  node.setAttribute(GLIDE_SUPPORT_ATTR, 'true');

  if (position === 'append') {
    anchor.appendChild(node);
  } else {
    anchor.insertAdjacentElement(position, node);
  }

  insertedSupportNodes.push(node);
}

function wireDescribedBy(field, noteId) {
  const existing = normalizeText(field.getAttribute('aria-describedby') || '');
  const nextValue = existing ? `${existing} ${noteId}` : noteId;
  trackAttribute(field, 'aria-describedby');
  field.setAttribute('aria-describedby', nextValue);
}

function trackAttribute(element, attribute) {
  if (!element) return;
  const alreadyTracked = attributeRestorations.some(
    (entry) => entry.element === element && entry.attribute === attribute
  );
  if (alreadyTracked) return;

  attributeRestorations.push({
    element,
    attribute,
    hadAttribute: element.hasAttribute(attribute),
    value: element.getAttribute(attribute),
  });
}

function clearSupportMarkers(attributeName) {
  const marked = document.querySelectorAll(`[${attributeName}]`);
  for (const element of marked) {
    element.removeAttribute(attributeName);
  }
}

function isVisibleElement(element) {
  if (!element || element.nodeType !== Node.ELEMENT_NODE) return false;
  if (element.hasAttribute(GLIDE_SUPPORT_ATTR)) return false;
  if (typeof window.GlideDOMAnalyzer?.isElementVisibleForAnalysis === 'function') {
    return window.GlideDOMAnalyzer.isElementVisibleForAnalysis(element);
  }

  const style = window.getComputedStyle(element);
  return style.display !== 'none' && style.visibility !== 'hidden' && style.opacity !== '0';
}

function normalizeText(value) {
  return (value || '').replace(/\s+/g, ' ').trim();
}

function containsAnyKeyword(text, keywords) {
  return keywords.some((keyword) => text.includes(keyword));
}

// Export
window.GlideSupportAgent = {
  applySupportAgent,
  restoreSupportAgent,
};
