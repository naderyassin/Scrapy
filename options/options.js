// Settings page. Reads and writes the same `settings` key the service worker
// and popup use, so there is a single source of truth for defaults.

const NUMBER_FIELDS = ['concurrency', 'autoScrollWaitMs', 'batchDelayMs', 'mcpPort'];

const els = {
  optionInputs: document.querySelectorAll('#option-grid input'),
  exportFormat: document.getElementById('exportFormat'),
  respectRobots: document.getElementById('respectRobots'),
  mcpEnabled: document.getElementById('mcpEnabled'),
  mcpStatus: document.getElementById('mcp-status'),
  save: document.getElementById('save'),
  saved: document.getElementById('saved'),
  clearHistory: document.getElementById('clear-history'),
  storageUsage: document.getElementById('storage-usage'),
  shortcutsLink: document.getElementById('shortcuts-link'),
};

async function load() {
  const { settings } = await chrome.runtime.sendMessage({ type: 'GET_SETTINGS' });

  els.optionInputs.forEach((input) => {
    input.checked = Boolean(settings.options?.[input.name]);
  });
  els.exportFormat.value = settings.exportFormat;
  els.respectRobots.checked = settings.respectRobots;
  els.mcpEnabled.checked = settings.mcpEnabled;
  NUMBER_FIELDS.forEach((id) => { document.getElementById(id).value = settings[id]; });

  showUsage();
  showBridgeStatus();
}

async function showBridgeStatus() {
  const { mcpEnabled } = collect();
  if (!mcpEnabled) {
    els.mcpStatus.textContent = 'off';
    return;
  }
  const { connected } = await chrome.runtime.sendMessage({ type: 'BRIDGE_STATUS' });
  els.mcpStatus.textContent = connected
    ? 'connected'
    : 'waiting for the server — is `node mcp/server.js` running?';
}

function collect() {
  const options = {};
  els.optionInputs.forEach((input) => { options[input.name] = input.checked; });

  const settings = {
    options,
    exportFormat: els.exportFormat.value,
    respectRobots: els.respectRobots.checked,
    mcpEnabled: els.mcpEnabled.checked,
  };
  NUMBER_FIELDS.forEach((id) => { settings[id] = Number(document.getElementById(id).value); });
  return settings;
}

async function showUsage() {
  const bytes = await chrome.storage.local.getBytesInUse(null);
  const { history = [] } = await chrome.storage.local.get('history');
  const kb = (bytes / 1024).toFixed(1);
  // chrome.storage.local is capped around 5MB, so surface the headroom.
  els.storageUsage.textContent = `${history.length} entries in history — ${kb} KB of ~5120 KB used.`;
}

els.save.addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ type: 'SAVE_SETTINGS', settings: collect() });
  els.saved.hidden = false;
  setTimeout(() => { els.saved.hidden = true; }, 1500);
  // The bridge connects or drops on save, so re-read it after a moment.
  setTimeout(showBridgeStatus, 800);
});

els.mcpEnabled.addEventListener('change', () => {
  els.mcpStatus.textContent = els.mcpEnabled.checked ? 'press Save to connect' : 'off';
});

els.clearHistory.addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ type: 'CLEAR_HISTORY' });
  showUsage();
});

// chrome:// URLs can't be opened from a link, only from the tabs API.
els.shortcutsLink.addEventListener('click', (event) => {
  event.preventDefault();
  chrome.tabs.create({ url: 'chrome://extensions/shortcuts' });
});

load();
