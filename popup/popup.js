// Popup controller — collects options, asks the service worker to run an
// extraction, renders the preview, and triggers exports.
//
// The popup can be closed at any moment (smart select requires it), so the last
// result always lives in chrome.storage — never only in this page.

const state = {
  mode: 'full-page',
  previewFormat: 'json',
  result: null,
};

const els = {
  modeButtons: document.querySelectorAll('.mode-btn'),
  panels: document.querySelectorAll('[data-panel]'),
  options: document.querySelectorAll('.options input'),
  extractBtn: document.getElementById('extract-btn'),
  batchUrls: document.getElementById('batch-urls'),
  batchRobots: document.getElementById('batch-robots'),
  progress: document.getElementById('progress'),
  progressFill: document.getElementById('progress-fill'),
  progressLabel: document.getElementById('progress-label'),
  pauseBtn: document.getElementById('pause-btn'),
  tabs: document.querySelectorAll('.tab'),
  preview: document.getElementById('preview-output'),
  exportButtons: document.querySelectorAll('.export-btn'),
  copyBtn: document.getElementById('copy-btn'),
  historyList: document.getElementById('history-list'),
  clearHistory: document.getElementById('clear-history'),
  settingsBtn: document.getElementById('settings-btn'),
  openResults: document.getElementById('open-results'),
  prodDetail: document.getElementById('prod-detail'),
  prodImages: document.getElementById('prod-images'),
  prodScroll: document.getElementById('prod-scroll'),
  prodLimit: document.getElementById('prod-limit'),
};

const EXTRACT_LABELS = {
  'full-page': '🚀 Extract Current Page',
  'smart-select': '🎯 Pick an Element',
  products: '🛍 Scrape All Products',
  batch: '🗂 Extract All URLs',
};

function readOptions() {
  const options = {};
  els.options.forEach((input) => { options[input.name] = input.checked; });
  return options;
}

function send(type, payload = {}) {
  return chrome.runtime.sendMessage({ type, ...payload });
}

function setMode(mode) {
  state.mode = mode;
  els.modeButtons.forEach((b) => b.classList.toggle('is-active', b.dataset.mode === mode));
  els.panels.forEach((p) => { p.hidden = p.dataset.panel !== mode; });
  els.extractBtn.textContent = EXTRACT_LABELS[mode];
  
  if (mode === 'products') {
    els.pauseBtn.hidden = false;
  } else {
    els.pauseBtn.hidden = true;
  }
}

function renderPreview() {
  els.preview.textContent = state.result
    ? formatOutput(state.result, state.previewFormat) || '(empty for this format)'
    : 'No data yet.';
}

function renderHistory(entries = []) {
  els.historyList.replaceChildren();
  for (const entry of entries) {
    const li = document.createElement('li');
    const label = document.createElement('span');
    label.className = 'label';
    label.textContent = entry.title || entry.url;
    label.title = entry.url;
    const time = document.createElement('span');
    time.className = 'time';
    time.textContent = relativeTime(entry.extractedAt);
    li.append(label, time);
    els.historyList.append(li);
  }
}

function relativeTime(iso) {
  const diffMin = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (diffMin < 1) return 'just now';
  if (diffMin < 60) return `${diffMin} min ago`;
  const diffHr = Math.round(diffMin / 60);
  if (diffHr < 24) return `${diffHr} hr ago`;
  return `${Math.round(diffHr / 24)} d ago`;
}

function busy(isBusy, label) {
  els.extractBtn.disabled = isBusy;
  els.extractBtn.textContent = isBusy ? (label ?? '⏳ Extracting…') : EXTRACT_LABELS[state.mode];
}

async function extract() {
  busy(true);
  try {
    const options = readOptions();
    let response;

    if (state.mode === 'products') {
      els.progress.hidden = false;
      response = await send('PRODUCT_SCRAPE', {
        limit: Number(els.prodLimit.value) || 0,
        options: {
          followDetail: els.prodDetail.checked,
          downloadImages: els.prodImages.checked,
          autoScroll: els.prodScroll.checked,
        },
      });
    } else if (state.mode === 'batch') {
      const urls = els.batchUrls.value.split('\n').map((u) => u.trim()).filter(Boolean);
      if (!urls.length) throw new Error('Add at least one URL');
      await send('SAVE_SETTINGS', { settings: { respectRobots: els.batchRobots.checked } });
      els.progress.hidden = false;
      response = await send('BATCH_EXTRACT', { urls, options });
    } else if (options.followPagination && state.mode === 'full-page') {
      els.progress.hidden = false;
      response = await send('FOLLOW_PAGINATION', { maxPages: 5, options });
    } else {
      response = await send('EXTRACT', { mode: state.mode, options });
    }

    if (response?.error) throw new Error(response.error);

    // Smart select hands control to the page; the popup closes and the result
    // arrives through storage on the next open.
    if (response?.started) {
      window.close();
      return;
    }

    state.result = response.data;
    renderPreview();
    loadHistory();

    // A catalog scrape produces far more than the 380px preview can show.
    if (state.mode === 'products') send('OPEN_RESULTS');
  } catch (error) {
    els.preview.textContent = `Error: ${error.message}`;
  } finally {
    els.progress.hidden = true;
    busy(false);
  }
}

chrome.runtime.onMessage.addListener((message) => {
  if (message.type !== 'PROGRESS') return;
  const pct = message.total ? Math.round((message.done / message.total) * 100) : 0;
  els.progress.hidden = false;
  els.progressFill.style.width = `${pct}%`;
  els.progressLabel.textContent = message.finished
    ? 'Done'
    : `${message.done}/${message.total} — ${new URL(message.url).hostname}`;
});

async function loadHistory() {
  const { history = [] } = await chrome.storage.local.get('history');
  renderHistory(history);
}

async function restore() {
  const { lastResult = null, settings = {} } = await chrome.storage.local.get(['lastResult', 'settings']);
  state.result = lastResult;
  if (settings.options) {
    els.options.forEach((input) => {
      if (input.name in settings.options) input.checked = settings.options[input.name];
    });
  }
  if (settings.respectRobots !== undefined) els.batchRobots.checked = settings.respectRobots;
  renderPreview();
}

// Option changes persist so the keyboard shortcut and context menu use the same
// set the user last picked in the popup.
els.options.forEach((input) => {
  input.addEventListener('change', () => send('SAVE_SETTINGS', { settings: { options: readOptions() } }));
});

els.modeButtons.forEach((btn) => btn.addEventListener('click', () => setMode(btn.dataset.mode)));

els.tabs.forEach((tab) => {
  tab.addEventListener('click', () => {
    els.tabs.forEach((t) => t.classList.toggle('is-active', t === tab));
    state.previewFormat = tab.dataset.format;
    renderPreview();
  });
});

els.exportButtons.forEach((btn) => {
  btn.addEventListener('click', () => {
    if (!state.result) return;
    send('DOWNLOAD', { format: btn.dataset.format, data: state.result });
  });
});

els.copyBtn.addEventListener('click', async () => {
  if (!state.result) return;
  await navigator.clipboard.writeText(formatOutput(state.result, state.previewFormat));
  els.copyBtn.textContent = '✅ Copied';
  setTimeout(() => { els.copyBtn.textContent = '📋 Copy to Clipboard'; }, 1200);
});

els.clearHistory.addEventListener('click', async () => {
  await send('CLEAR_HISTORY');
  loadHistory();
});

els.openResults.addEventListener('click', () => send('OPEN_RESULTS'));
els.settingsBtn.addEventListener('click', () => chrome.runtime.openOptionsPage());
els.extractBtn.addEventListener('click', extract);

let isPaused = false;
els.pauseBtn.addEventListener('click', () => {
  isPaused = !isPaused;
  els.pauseBtn.textContent = isPaused ? '▶' : '⏸';
  els.pauseBtn.title = isPaused ? 'Resume' : 'Pause';
  send(isPaused ? 'PAUSE_SCRAPE' : 'RESUME_SCRAPE');
});

// Init pause state
chrome.runtime.sendMessage({ type: 'GET_PAUSE_STATE' }).then((res) => {
  if (res && res.isPaused !== undefined) {
    isPaused = res.isPaused;
    els.pauseBtn.textContent = isPaused ? '▶' : '⏸';
    els.pauseBtn.title = isPaused ? 'Resume' : 'Pause';
  }
}).catch(() => {});

restore();
loadHistory();
