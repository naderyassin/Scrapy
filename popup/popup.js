const state = {
  mode: 'full-page',
  previewFormat: 'json',
  result: null,
  categories: [],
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
  progressPct: document.getElementById('progress-pct'),
  currentProductName: document.getElementById('current-product-name'),
  currentCategoryName: document.getElementById('current-category-name'),
  extractedCount: document.getElementById('extracted-count'),
  remainingCount: document.getElementById('remaining-count'),
  pauseBtn: document.getElementById('pause-btn'),
  resumeBtn: document.getElementById('resume-btn'),
  cancelBtn: document.getElementById('cancel-btn'),
  errorCount: document.getElementById('error-count'),
  errorLogList: document.getElementById('error-log-list'),
  tabs: document.querySelectorAll('.tab'),
  preview: document.getElementById('preview-output'),
  exportButtons: document.querySelectorAll('.export-btn'),
  sheetsBtn: document.getElementById('sheets-btn'),
  copyBtn: document.getElementById('copy-btn'),
  historyList: document.getElementById('history-list'),
  clearHistory: document.getElementById('clear-history'),
  settingsBtn: document.getElementById('settings-btn'),
  openResults: document.getElementById('open-results'),
  prodDetail: document.getElementById('prod-detail'),
  prodJson: document.getElementById('prod-json'),
  prodCsv: document.getElementById('prod-csv'),
  prodImages: document.getElementById('prod-images'),
  prodScroll: document.getElementById('prod-scroll'),
  prodLimit: document.getElementById('prod-limit'),
  prodConcurrency: document.getElementById('prod-concurrency'),
  detectCatBtn: document.getElementById('detect-cat-btn'),
  categorySelection: document.getElementById('category-selection'),
  catSelectAll: document.getElementById('cat-select-all'),
  catCountBadge: document.getElementById('cat-count-badge'),
  categoryList: document.getElementById('category-list'),
};

const EXTRACT_LABELS = {
  'full-page': '🚀 Extract Current Page',
  'smart-select': '🎯 Pick an Element',
  products: '🛍 Scrape Products',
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

async function detectCategories() {
  els.detectCatBtn.textContent = '⏳ Scanning page for categories...';
  els.detectCatBtn.disabled = true;
  try {
    const res = await send('DETECT_CATEGORIES');
    state.categories = res.categories || [];
    renderCategories();
  } catch (err) {
    els.catCountBadge.textContent = 'Failed to detect';
  } finally {
    els.detectCatBtn.textContent = '🔍 Detect Categories on Page';
    els.detectCatBtn.disabled = false;
  }
}

function renderCategories() {
  els.categorySelection.hidden = false;
  els.catCountBadge.textContent = `${state.categories.length} found`;
  els.categoryList.replaceChildren();

  if (!state.categories.length) {
    const p = document.createElement('p');
    p.className = 'hint';
    p.textContent = 'No explicit category links found on this page. Extraction will use the current page scope.';
    els.categoryList.append(p);
    return;
  }

  state.categories.forEach((cat, i) => {
    const label = document.createElement('label');
    label.className = 'cat-item';
    
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.className = 'cat-cb';
    cb.checked = true;
    cb.dataset.index = i;
    
    const span = document.createElement('span');
    span.textContent = cat.name;

    label.append(cb, span);
    els.categoryList.append(label);
  });
}

function getSelectedCategories() {
  const cbs = els.categoryList.querySelectorAll('.cat-cb:checked');
  const selected = [];
  cbs.forEach((cb) => {
    const cat = state.categories[cb.dataset.index];
    if (cat) selected.push(cat);
  });
  return selected;
}

async function extract() {
  busy(true);
  try {
    const options = readOptions();
    let response;

    if (state.mode === 'products') {
      els.progress.hidden = false;
      els.pauseBtn.hidden = false;
      els.resumeBtn.hidden = true;
      const selectedCategories = getSelectedCategories();

      response = await send('PRODUCT_SCRAPE', {
        limit: Number(els.prodLimit.value) || 0,
        selectedCategories,
        options: {
          followDetail: els.prodDetail.checked,
          saveJson: els.prodJson?.checked !== false,
          saveCsv: els.prodCsv?.checked !== false,
          downloadImages: els.prodImages?.checked === true,
          autoScroll: els.prodScroll.checked,
          concurrency: Number(els.prodConcurrency.value) || 3,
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

    if (response?.started) {
      window.close();
      return;
    }

    state.result = response.data;
    renderPreview();
    loadHistory();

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
  els.progressPct.textContent = `${pct}%`;

  if (message.currentProduct) els.currentProductName.textContent = message.currentProduct;
  if (message.currentCategory) els.currentCategoryName.textContent = message.currentCategory;
  if (message.done !== undefined) els.extractedCount.textContent = message.done;
  if (message.remaining !== undefined) els.remainingCount.textContent = message.remaining;

  if (message.errors && message.errors.length) {
    els.errorCount.textContent = message.errors.length;
    els.errorLogList.replaceChildren();
    message.errors.forEach((err) => {
      const li = document.createElement('li');
      li.textContent = `[${err.time || ''}] ${err.name || err.url}: ${err.error}`;
      els.errorLogList.append(li);
    });
  }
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

els.options.forEach((input) => {
  input.addEventListener('change', () => send('SAVE_SETTINGS', { settings: { options: readOptions() } }));
});

els.modeButtons.forEach((btn) => btn.addEventListener('click', () => setMode(btn.dataset.mode)));

els.detectCatBtn?.addEventListener('click', detectCategories);

els.catSelectAll?.addEventListener('change', (e) => {
  const cbs = els.categoryList.querySelectorAll('.cat-cb');
  cbs.forEach((cb) => { cb.checked = e.target.checked; });
});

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

els.sheetsBtn?.addEventListener('click', async () => {
  if (!state.result) return;
  const tsv = formatOutput(state.result, 'googlesheets');
  await navigator.clipboard.writeText(tsv);
  send('DOWNLOAD', { format: 'csv', data: state.result });
  els.sheetsBtn.textContent = '✅ Copied TSV & CSV';
  setTimeout(() => { els.sheetsBtn.textContent = '📊 Google Sheets'; }, 1500);
});

els.copyBtn.addEventListener('click', async () => {
  if (!state.result) return;
  await navigator.clipboard.writeText(formatOutput(state.result, state.previewFormat));
  els.copyBtn.textContent = '✅ Copied';
  setTimeout(() => { els.copyBtn.textContent = '📋 Copy to Clipboard'; }, 1200);
});

els.pauseBtn?.addEventListener('click', () => {
  els.pauseBtn.hidden = true;
  els.resumeBtn.hidden = false;
  send('PAUSE_SCRAPE');
});

els.resumeBtn?.addEventListener('click', () => {
  els.resumeBtn.hidden = true;
  els.pauseBtn.hidden = false;
  send('RESUME_SCRAPE');
});

els.cancelBtn?.addEventListener('click', () => {
  send('CANCEL_SCRAPE');
  els.progress.hidden = true;
  busy(false);
});

els.clearHistory.addEventListener('click', async () => {
  await send('CLEAR_HISTORY');
  loadHistory();
});

els.openResults.addEventListener('click', () => send('OPEN_RESULTS'));
els.settingsBtn.addEventListener('click', () => chrome.runtime.openOptionsPage());
els.extractBtn.addEventListener('click', extract);

restore();
loadHistory();
