// Orchestration layer. The popup is short-lived, so every long-running job and
// every piece of persisted state lives here.
//
// Service workers are torn down between events; this file re-runs top to bottom
// on every wake-up, so keep it free of state that must survive.

importScripts('../utils/export.js', 'product-scraper.js', 'mcp-bridge.js');

const HISTORY_LIMIT = 50;
const BATCH_DELAY_MS = 1200;

let isScrapePaused = false;
let isScrapeCancelled = false;

// MV3 suspends the worker after ~30s idle. While a long job runs, the popup may
// close (taking its keepalive message port with it), so ping a chrome API under
// that window to hold the worker open until the job finishes.
// ponytail: getPlatformInfo poll, replace if Chrome ships a supported long-task API.
let keepAliveTimer = null;
function startKeepAlive() {
  if (keepAliveTimer) return;
  keepAliveTimer = setInterval(() => chrome.runtime.getPlatformInfo(), 20000);
}
function stopKeepAlive() {
  clearInterval(keepAliveTimer);
  keepAliveTimer = null;
}

const SCRIPTS = {
  helpers: ['utils/dom-helpers.js'],
  extract: ['utils/dom-helpers.js', 'libs/html-to-markdown.js', 'content/extractor.js'],
  select: [
    'utils/dom-helpers.js',
    'utils/pattern-matcher.js',
    'content/highlighter.js',
    'content/smart-select.js',
  ],
  scroll: ['utils/dom-helpers.js', 'content/auto-scroll.js'],
};

const DEFAULT_SETTINGS = {
  options: {
    text: true, links: true, images: true, tables: true, metadata: true,
    structuredData: false, forms: false, media: false, autoScroll: false,
  },
  exportFormat: 'json',
  autoScrollWaitMs: 1500,
  batchDelayMs: BATCH_DELAY_MS,
  concurrency: 3,
  respectRobots: true,
  // Off until the user explicitly turns it on: it opens a local socket that
  // lets another program drive the browser.
  mcpEnabled: false,
  mcpPort: 8900,
};

// ---------------------------------------------------------------- messaging

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const handler = handlers[message.type];
  if (!handler) return false;
  // Returning true keeps the port open for the async reply.
  handler(message, sender)
    .then(sendResponse)
    .catch((error) => sendResponse({ error: error.message }));
  return true;
});

const handlers = {
  async EXTRACT({ mode, options }) {
    const tab = await getActiveTab();
    if (mode === 'smart-select') {
      await startSmartSelect(tab.id);
      return { started: true };
    }
    const data = await extractTab(tab.id, options);
    await recordExtraction(data);
    return { data };
  },

  // Sent from the page by smart-select.js after the user confirms; the popup is
  // already closed at that point, so nothing is awaiting a reply.
  async SMART_SELECT_RESULT({ data }) {
    await recordExtraction(data);
    await notify('Selection extracted', `${data.rows.length} rows from ${safeHostname(data.url)}`);
    return { ok: true };
  },

  async CANCEL_SMART_SELECT() {
    const tab = await getActiveTab();
    await run(tab.id, () => window.__uws?.smartSelect?.disable());
    return { ok: true };
  },

  async DOWNLOAD({ format, data }) {
    const { url, filename } = buildDownload(data, format);
    const id = await chrome.downloads.download({ url, filename, saveAs: false });
    return { id };
  },

  async GET_HISTORY() {
    const { history = [] } = await chrome.storage.local.get('history');
    return { history };
  },

  async CLEAR_HISTORY() {
    await chrome.storage.local.set({ history: [] });
    await updateBadge();
    return { ok: true };
  },

  async GET_SETTINGS() {
    return { settings: await getSettings() };
  },

  async SAVE_SETTINGS({ settings }) {
    const previous = await getSettings();
    const merged = { ...previous, ...settings };
    await chrome.storage.local.set({ settings: merged });

    if (merged.mcpEnabled !== previous.mcpEnabled || merged.mcpPort !== previous.mcpPort) {
      disconnectBridge();
      if (merged.mcpEnabled) await connectBridge();
    }
    return { ok: true };
  },

  async BRIDGE_STATUS() {
    return { connected: bridgeSocket?.readyState === WebSocket.OPEN };
  },

  async BATCH_EXTRACT({ urls, options }) {
    startKeepAlive();
    try {
      return { data: await batchExtract(urls, options) };
    } finally {
      stopKeepAlive();
    }
  },

  // Products: listing → detail pages → one folder per product on disk.
  async PRODUCT_SCRAPE({ options, limit, selectedCategories }) {
    isScrapeCancelled = false;
    isScrapePaused = false;
    startKeepAlive();
    try {
      const data = await scrapeProducts({ options, limit, selectedCategories });
      await recordExtraction(data);
      return { data };
    } finally {
      stopKeepAlive();
    }
  },

  async DETECT_CATEGORIES() {
    const tab = await getActiveTab();
    await inject(tab.id, PRODUCT_SCRIPTS);
    const categories = await run(tab.id, () => window.__uws.products.detectCategories());
    return { categories: categories || [] };
  },

  async OPEN_RESULTS() {
    await chrome.tabs.create({ url: chrome.runtime.getURL('results/results.html') });
    return { ok: true };
  },

  async FOLLOW_PAGINATION({ maxPages, options }) {
    const tab = await getActiveTab();
    startKeepAlive();
    try {
      return { data: await followPagination(tab, maxPages ?? 5, options) };
    } finally {
      stopKeepAlive();
    }
  },

  async PAUSE_SCRAPE() {
    isScrapePaused = true;
    return { ok: true };
  },

  async RESUME_SCRAPE() {
    isScrapePaused = false;
    return { ok: true };
  },

  async CANCEL_SCRAPE() {
    isScrapeCancelled = true;
    isScrapePaused = false;
    return { ok: true };
  },

  async GET_PAUSE_STATE() {
    return { isPaused: isScrapePaused, isCancelled: isScrapeCancelled };
  },
};

// ---------------------------------------------------------------- extraction

async function extractTab(tabId, options = {}) {
  if (options.autoScroll) {
    await inject(tabId, SCRIPTS.scroll);
    const { autoScrollWaitMs } = await getSettings();
    await run(tabId, (waitMs) => window.__uws.autoScroll.autoScrollToBottom({ waitMs }), [autoScrollWaitMs]);
  }

  await inject(tabId, SCRIPTS.extract);
  const data = await run(tabId, (opts) => window.__uws.extractor.extractFullPage(opts), [options]);
  if (!data) throw new Error('Extraction returned nothing — the page may have blocked injection');
  return data;
}

async function startSmartSelect(tabId) {
  await inject(tabId, SCRIPTS.select);
  await run(tabId, () => window.__uws.smartSelect.enable());
}

// Sequential on purpose: parallel tabs would hammer the target site and blow
// past any rate limit it has.
async function batchExtract(urls, options = {}) {
  const settings = await getSettings();
  const results = [];
  const errors = [];

  for (const [index, url] of urls.entries()) {
    await progress({ done: index, total: urls.length, url });

    if (settings.respectRobots && !(await isAllowedByRobots(url))) {
      errors.push({ url, error: 'Disallowed by robots.txt' });
      continue;
    }

    let tab;
    try {
      tab = await chrome.tabs.create({ url, active: false });
      await waitForTabLoad(tab.id);
      results.push(await extractTab(tab.id, options));
    } catch (error) {
      errors.push({ url, error: error.message });
    } finally {
      if (tab) await chrome.tabs.remove(tab.id).catch(() => {});
    }

    await wait(settings.batchDelayMs);
  }

  const merged = mergeResults(results, errors);
  await recordExtraction(merged);
  await progress({ done: urls.length, total: urls.length, finished: true });
  await notify('Batch finished', `${results.length}/${urls.length} pages extracted`);
  return merged;
}

// Walks rel="next" / "Next" links from the current tab, extracting as it goes.
async function followPagination(tab, maxPages, options = {}) {
  const results = [];
  const errors = [];
  const seen = new Set();
  let currentTabId = tab.id;
  let url = tab.url;

  for (let page = 0; page < maxPages && url && !seen.has(url); page += 1) {
    seen.add(url);
    await progress({ done: page, total: maxPages, url });

    try {
      results.push(await extractTab(currentTabId, options));
    } catch (error) {
      errors.push({ url, error: error.message });
      break;
    }

    await inject(currentTabId, SCRIPTS.scroll);
    const next = await run(currentTabId, () => window.__uws.autoScroll.findNextPageUrl());
    if (!next || seen.has(next)) break;

    url = next;
    await chrome.tabs.update(currentTabId, { url });
    await waitForTabLoad(currentTabId);
    await wait((await getSettings()).batchDelayMs);
  }

  const merged = mergeResults(results, errors);
  await recordExtraction(merged);
  await progress({ done: results.length, total: results.length, finished: true });
  return merged;
}

function mergeResults(results, errors) {
  return {
    url: results[0]?.url ?? null,
    extractedAt: new Date().toISOString(),
    mode: 'batch',
    pages: results,
    errors,
    // Flattened rows make the CSV export work on a batch without special-casing.
    rows: results.flatMap((r, page) =>
      (r.rows ?? r.tables?.[0]?.rows ?? []).map((row) => ({ page, sourceUrl: r.url, ...row }))
    ),
    stats: {
      pages: results.length,
      failed: errors.length,
      totalLinks: results.reduce((sum, r) => sum + (r.stats?.totalLinks ?? 0), 0),
      totalImages: results.reduce((sum, r) => sum + (r.stats?.totalImages ?? 0), 0),
    },
  };
}

// ---------------------------------------------------------------- tab helpers

async function getActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab) throw new Error('No active tab');
  assertScriptable(tab.url);
  return tab;
}

function assertScriptable(url = '') {
  if (/^(chrome|edge|about|chrome-extension|devtools|view-source):/.test(url)) {
    throw new Error('Cannot extract from browser internal pages');
  }
  if (/^https:\/\/chromewebstore\.google\.com/.test(url)) {
    throw new Error('Cannot extract from the Chrome Web Store');
  }
}

function waitForTabLoad(tabId, timeoutMs = 30000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      chrome.tabs.onUpdated.removeListener(listener);
      // A slow tab is still worth extracting — resolve rather than fail.
      resolve();
    }, timeoutMs);

    function listener(id, info) {
      if (id !== tabId || info.status !== 'complete') return;
      clearTimeout(timer);
      chrome.tabs.onUpdated.removeListener(listener);
      resolve();
    }
    chrome.tabs.onUpdated.addListener(listener);
  });
}

function inject(tabId, files) {
  return chrome.scripting.executeScript({ target: { tabId }, files });
}

async function run(tabId, func, args = []) {
  const [{ result }] = await chrome.scripting.executeScript({ target: { tabId }, func, args });
  return result;
}

// ---------------------------------------------------------------- robots.txt

const robotsCache = new Map();

async function isAllowedByRobots(url) {
  try {
    const { origin, pathname } = new URL(url);
    if (!robotsCache.has(origin)) {
      const response = await fetch(`${origin}/robots.txt`);
      robotsCache.set(origin, response.ok ? await response.text() : '');
    }
    return !isDisallowed(robotsCache.get(origin), pathname);
  } catch {
    // No robots.txt, or it could not be fetched — nothing to obey.
    return true;
  }
}

// Only the `User-agent: *` group is considered; that is the group that applies
// to an extension acting on the user's behalf.
function isDisallowed(robotsTxt, pathname) {
  let inStarGroup = false;
  const rules = [];

  for (const raw of robotsTxt.split('\n')) {
    const line = raw.split('#')[0].trim();
    const [field, ...rest] = line.split(':');
    const value = rest.join(':').trim();
    if (!value && !/^user-agent$/i.test(field)) continue;

    if (/^user-agent$/i.test(field)) {
      inStarGroup = value === '*';
    } else if (inStarGroup && /^(dis)?allow$/i.test(field)) {
      rules.push({ allow: /^allow$/i.test(field), path: value });
    }
  }

  // Longest matching rule wins, and Allow beats Disallow at equal length.
  const match = rules
    .filter((rule) => rule.path && pathname.startsWith(rule.path))
    .sort((a, b) => b.path.length - a.path.length || Number(b.allow) - Number(a.allow))[0];

  return match ? !match.allow : false;
}

// ---------------------------------------------------------------- persistence

async function getSettings() {
  const { settings = {} } = await chrome.storage.local.get('settings');
  return { ...DEFAULT_SETTINGS, ...settings };
}

async function recordExtraction(data) {
  const { history = [] } = await chrome.storage.local.get('history');
  const entry = {
    url: data.url,
    title: data.metadata?.title ?? data.url,
    extractedAt: data.extractedAt,
    mode: data.mode,
    stats: data.stats,
  };
  // History holds summaries only; the full payload lives in lastResult and is
  // overwritten each run. Even so, a large catalog can exceed the quota, so a
  // failed write must not lose the run that just succeeded on disk.
  try {
    await chrome.storage.local.set({
      lastResult: data,
      history: [entry, ...history].slice(0, HISTORY_LIMIT),
    });
  } catch (error) {
    await chrome.storage.local.set({
      lastResult: trimForStorage(data),
      history: [entry, ...history].slice(0, HISTORY_LIMIT),
    });
  }
  await updateBadge();
}

// Drops the bulky, least-useful fields so the results table still has something
// to show after an oversized run. The complete data is already on disk.
function trimForStorage(data) {
  const trimmed = { ...data, truncated: true };
  delete trimmed.content;
  delete trimmed.pages;
  if (trimmed.products) {
    trimmed.products = trimmed.products.map(({ description, specs, ...rest }) => rest);
  }
  return trimmed;
}

// ---------------------------------------------------------------- export

function buildDownload(data, format) {
  const { mime, extension } = FORMATS[format] ?? FORMATS.json;
  const body = formatOutput(data, format);
  // Service workers have no URL.createObjectURL, so a data: URL it is.
  const url = `data:${mime};charset=utf-8,${encodeURIComponent(body)}`;
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
  return { url, filename: `scrape-${safeHostname(data.url)}-${stamp}.${extension}` };
}

const FORMATS = {
  json: { mime: 'application/json', extension: 'json' },
  csv: { mime: 'text/csv', extension: 'csv' },
  markdown: { mime: 'text/markdown', extension: 'md' },
  html: { mime: 'text/html', extension: 'html' },
};

function safeHostname(url) {
  try {
    return new URL(url).hostname.replace(/[^a-z0-9.-]/gi, '_');
  } catch {
    return 'page';
  }
}

// ---------------------------------------------------------------- UI surface

async function updateBadge() {
  const { history = [] } = await chrome.storage.local.get('history');
  await chrome.action.setBadgeText({ text: history.length ? String(history.length) : '' });
  await chrome.action.setBadgeBackgroundColor({ color: '#0e7490' });
}

// The popup may be closed; a failed send is expected and not an error.
function progress(payload) {
  return chrome.runtime.sendMessage({ type: 'PROGRESS', ...payload }).catch(() => {});
}

function notify(title, message) {
  return chrome.notifications?.create({
    type: 'basic',
    iconUrl: chrome.runtime.getURL('icons/icon-48.png'),
    title,
    message,
  });
}

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({
    id: 'extract-element',
    title: 'Extract this element',
    contexts: ['all'],
  });
  chrome.contextMenus.create({
    id: 'extract-page',
    title: 'Extract this page',
    contexts: ['page'],
  });
  updateBadge();
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  try {
    assertScriptable(tab.url);
    if (info.menuItemId === 'extract-element') {
      await startSmartSelect(tab.id);
    } else {
      const { options } = await getSettings();
      await recordExtraction(await extractTab(tab.id, options));
      await notify('Page extracted', safeHostname(tab.url));
    }
  } catch (error) {
    await notify('Extraction failed', error.message);
  }
});

chrome.commands.onCommand.addListener(async (command) => {
  if (command !== 'extract-page') return;
  try {
    const tab = await getActiveTab();
    const { options } = await getSettings();
    const data = await extractTab(tab.id, options);
    await recordExtraction(data);
    await notify('Page extracted', `${data.stats.totalLinks} links, ${data.stats.totalImages} images`);
  } catch (error) {
    await notify('Extraction failed', error.message);
  }
});

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Every service-worker wake-up re-runs this file, so this is also what
// reconnects the bridge after Chrome suspends the worker.
chrome.runtime.onStartup.addListener(connectBridge);
connectBridge();

if (chrome.sidePanel) {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
}
