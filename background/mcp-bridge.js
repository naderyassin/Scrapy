// WebSocket bridge to the local MCP server (mcp/server.js).
//
// Off by default. When enabled in Settings, the service worker keeps a socket
// open to 127.0.0.1 and executes the commands the MCP server relays from
// Claude. Every command runs through the same code paths the popup uses.
//
// Loaded by service-worker.js via importScripts, so it shares that scope.

const BRIDGE_DEFAULT_PORT = 8900;
const BRIDGE_RETRY_MS = 5000;
const BRIDGE_KEEPALIVE_MS = 20000;

let bridgeSocket = null;
let bridgeRetry = null;
let bridgeKeepalive = null;

async function connectBridge() {
  const { mcpEnabled, mcpPort } = await getSettings();
  if (!mcpEnabled) return;
  if (bridgeSocket && bridgeSocket.readyState <= WebSocket.OPEN) return;

  const port = mcpPort ?? BRIDGE_DEFAULT_PORT;
  const socket = new WebSocket(`ws://127.0.0.1:${port}`);
  bridgeSocket = socket;

  socket.addEventListener('open', () => {
    setBridgeBadge(true);
    // MV3 suspends an idle service worker after ~30s; a periodic ping keeps
    // this one alive for as long as the bridge is meant to be connected.
    bridgeKeepalive = setInterval(() => {
      if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ ping: true }));
    }, BRIDGE_KEEPALIVE_MS);
  });

  socket.addEventListener('message', async (event) => {
    let request;
    try {
      request = JSON.parse(event.data);
    } catch {
      return;
    }
    if (request.ping) return;

    try {
      const result = await runBridgeCommand(request.command, request.params ?? {});
      socket.send(JSON.stringify({ id: request.id, result }));
    } catch (error) {
      socket.send(JSON.stringify({ id: request.id, error: error.message }));
    }
  });

  socket.addEventListener('close', () => {
    setBridgeBadge(false);
    clearInterval(bridgeKeepalive);
    if (bridgeSocket === socket) bridgeSocket = null;
    scheduleBridgeRetry();
  });

  socket.addEventListener('error', () => socket.close());
}

function scheduleBridgeRetry() {
  clearTimeout(bridgeRetry);
  bridgeRetry = setTimeout(() => {
    getSettings().then(({ mcpEnabled }) => { if (mcpEnabled) connectBridge(); });
  }, BRIDGE_RETRY_MS);
}

function disconnectBridge() {
  clearTimeout(bridgeRetry);
  clearInterval(bridgeKeepalive);
  bridgeSocket?.close();
  bridgeSocket = null;
  setBridgeBadge(false);
}

function setBridgeBadge(connected) {
  chrome.action.setBadgeBackgroundColor({ color: connected ? '#16a34a' : '#0e7490' });
  chrome.action.setTitle({
    title: connected ? 'Ultimate Web Scraper — MCP connected' : 'Ultimate Web Scraper',
  });
}

// ---------------------------------------------------------------- commands

async function runBridgeCommand(command, params) {
  switch (command) {
    case 'get_status': return bridgeStatus();
    case 'extract_page': return bridgeExtractPage(params);
    case 'scrape_products': return bridgeScrapeProducts(params);
    case 'extract_elements': return bridgeExtractElements(params);
    case 'suggest_selector': return bridgeSuggestSelector(params);
    case 'export_results': return bridgeExport(params);
    default: throw new Error(`Unknown command: ${command}`);
  }
}

// Commands may name a URL or default to whatever the user is looking at. A tab
// we opened ourselves gets closed again; the user's own tab never does.
async function withTab(url, handler) {
  if (!url) {
    const tab = await getActiveTab();
    return handler(tab.id);
  }

  assertScriptable(url);
  const tab = await chrome.tabs.create({ url, active: false });
  try {
    await waitForTabLoad(tab.id);
    return await handler(tab.id);
  } finally {
    await chrome.tabs.remove(tab.id).catch(() => {});
  }
}

async function bridgeExtractPage({ url, options = {} }) {
  const data = await withTab(url, (tabId) => extractTab(tabId, { metadata: true, text: true, links: true, images: true, tables: true, ...options }));
  await recordExtraction(data);
  return data;
}

async function bridgeScrapeProducts({ url, limit, options }) {
  // scrapeProducts() works on the active tab, so a URL has to become one first.
  if (url) {
    assertScriptable(url);
    const tab = await chrome.tabs.create({ url, active: true });
    await waitForTabLoad(tab.id);
  }
  const data = await scrapeProducts({ options, limit });
  await recordExtraction(data);
  return data;
}

async function bridgeExtractElements({ selector, url, options = {} }) {
  const data = await withTab(url, async (tabId) => {
    await inject(tabId, ['utils/dom-helpers.js', 'content/auto-scroll.js']);
    if (options.autoScroll) {
      await run(tabId, () => window.__uws.autoScroll.autoScrollToBottom({}));
    }
    await inject(tabId, ['content/product-extractor.js']);
    return run(tabId, (sel) => {
      const elements = [...document.querySelectorAll(sel)];
      if (!elements.length) throw new Error(`No elements matched ${sel}`);
      return {
        url: location.href,
        extractedAt: new Date().toISOString(),
        mode: 'smart-select',
        selector: sel,
        metadata: { title: document.title },
        rows: elements.map((el, index) => ({
          index,
          text: window.__uws.dom.textOf(el),
          html: el.innerHTML.slice(0, 4000),
          image: window.__uws.products.bestImageUrl(el.querySelector('img')),
          links: [...el.querySelectorAll('a[href]')]
            .map((a) => window.__uws.dom.absoluteUrl(a.getAttribute('href'))),
        })),
        stats: { totalRows: elements.length },
      };
    }, [selector]);
  });

  await recordExtraction(data);
  return data;
}

async function bridgeSuggestSelector({ url }) {
  return withTab(url, async (tabId) => {
    await inject(tabId, ['utils/dom-helpers.js', 'utils/pattern-matcher.js', 'content/product-extractor.js']);
    return run(tabId, () => {
      const candidates = window.__uws.products.findProducts();
      if (!candidates.length) return { selector: null, count: 0, sample: [] };

      const selector = window.__uws.patterns.generateSelector(candidates[0]);
      const matches = selector ? document.querySelectorAll(selector).length : candidates.length;
      return {
        url: location.href,
        selector,
        count: matches,
        sample: candidates.slice(0, 3).map((el) => window.__uws.dom.textOf(el).slice(0, 200)),
      };
    });
  });
}

async function bridgeExport({ format }) {
  const { lastResult } = await chrome.storage.local.get('lastResult');
  if (!lastResult) throw new Error('Nothing has been extracted yet');

  if (format === 'shopify') {
    const body = toShopifyCsv(lastResult);
    const filename = `scrape/shopify-products-${Date.now()}.csv`;
    await chrome.downloads.download({
      url: `data:text/csv;charset=utf-8,${encodeURIComponent(body)}`,
      filename,
    });
    return { filename, rows: body.split('\r\n').length - 1 };
  }

  const { url, filename } = buildDownload(lastResult, format);
  await chrome.downloads.download({ url, filename });
  return { filename };
}

async function bridgeStatus() {
  const { lastResult, history = [] } = await chrome.storage.local.get(['lastResult', 'history']);
  return {
    lastResult: lastResult && {
      url: lastResult.url,
      mode: lastResult.mode,
      extractedAt: lastResult.extractedAt,
      stats: lastResult.stats,
      folder: lastResult.folder ?? null,
    },
    historyCount: history.length,
  };
}

// Shopify's product-import CSV: one row per image, product fields on the first.
function toShopifyCsv(data) {
  const products = data.products ?? [];
  const headers = [
    'Handle', 'Title', 'Body (HTML)', 'Vendor', 'Type', 'Tags', 'Published',
    'Variant SKU', 'Variant Price', 'Image Src', 'Image Position', 'Image Alt Text',
  ];
  const lines = [headers.join(',')];

  for (const product of products) {
    const handle = String(product.name ?? '')
      .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
    const price = String(product.price ?? '').replace(/[^\d.]/g, '');
    const images = (product.images?.length ? product.images : [product.thumbnail])
      .map((image) => (typeof image === 'string' ? image : image?.url ?? image?.original))
      .filter(Boolean);

    images.forEach((src, i) => {
      const first = i === 0;
      lines.push([
        handle,
        first ? product.name : '',
        first ? product.description ?? '' : '',
        first ? product.brand ?? '' : '',
        first ? product.category ?? '' : '',
        '',
        first ? 'TRUE' : '',
        first ? product.sku ?? '' : '',
        first ? price : '',
        src,
        i + 1,
        first ? product.name : '',
      ].map(csvField).join(','));
    });
  }
  return `﻿${lines.join('\r\n')}`;
}

function csvField(value) {
  const str = String(value ?? '');
  const safe = /^[=+\-@]/.test(str) ? `'${str}` : str;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}
