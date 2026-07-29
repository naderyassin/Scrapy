// Full-tab results table. The popup is 380px wide, which is useless for a
// catalog of a few thousand rows — this page is where the data actually lands.
//
// Rows are paged in the DOM (250 at a time) so a 10k-row scrape stays responsive.

const PAGE_SIZE = 250;

const state = {
  data: null,
  rows: [],
  filtered: [],
  page: 0,
  sortKey: null,
  sortDir: 1,
  showThumbs: true,
};

const els = {
  heading: document.getElementById('heading'),
  source: document.getElementById('source'),
  stats: document.getElementById('stats'),
  search: document.getElementById('search'),
  thead: document.getElementById('thead'),
  tbody: document.getElementById('tbody'),
  empty: document.getElementById('empty'),
  count: document.getElementById('count'),
  prev: document.getElementById('prev'),
  next: document.getElementById('next'),
  pageLabel: document.getElementById('page-label'),
  exportBtn: document.getElementById('export-btn'),
  exportMenu: document.getElementById('export-menu'),
  thumbsToggle: document.getElementById('thumbs-toggle'),
};

const THUMB_KEYS = ['thumbnail', 'image', 'images', 'src'];
const HIDDEN_KEYS = new Set(['html', 'text', 'description', 'specs', 'breadcrumbs', 'failedImages']);

async function load() {
  const { lastResult } = await chrome.storage.local.get('lastResult');
  state.data = lastResult;

  if (!lastResult) {
    els.empty.hidden = false;
    return;
  }

  els.heading.textContent = lastResult.mode === 'products'
    ? 'Products'
    : lastResult.metadata?.title ?? 'Results';
  els.source.textContent = lastResult.folder
    ? `${lastResult.url} → Downloads/${lastResult.folder}`
    : lastResult.url ?? '';

  state.rows = buildRows(lastResult);
  renderStats();
  applyFilter();
}

// Products keep their full record for export, but the table shows a flat view.
function buildRows(data) {
  if (data.mode === 'products') {
    return (data.products ?? []).map((p) => ({
      image: imageUrl(p.images?.[0]) ?? p.thumbnail ?? null,
      name: p.name,
      price: p.price,
      currency: p.currency,
      brand: p.brand,
      category: p.category,
      sku: p.sku,
      images: p.images?.length ?? 0,
      saved: p.savedImages ?? 0,
      folder: p.folder,
      url: p.url,
    }));
  }
  if (data.rows?.length) return data.rows.map(flattenRow);
  if (data.tables?.[0]?.rows?.length) return data.tables[0].rows;
  if (data.pages?.length) return data.pages.map((p) => ({ url: p.url, title: p.metadata?.title, ...p.stats }));
  return [
    ...(data.links?.internal ?? []).map((l) => ({ type: 'internal', ...l })),
    ...(data.links?.external ?? []).map((l) => ({ type: 'external', ...l })),
  ];
}

// Gallery entries are { url, original }; listing-only scrapes leave plain
// strings behind.
function imageUrl(image) {
  if (!image) return null;
  return typeof image === 'string' ? image : image.url ?? image.original ?? null;
}

function flattenRow(row) {
  const { fields, links, images, ...rest } = row;
  return {
    ...rest,
    ...(fields ?? {}),
    image: images?.[0]?.src ?? null,
    links: links?.length ?? 0,
  };
}

function columns() {
  const keys = [...new Set(state.filtered.flatMap(Object.keys))].filter((k) => !HIDDEN_KEYS.has(k));
  if (!state.showThumbs) return keys.filter((k) => !THUMB_KEYS.includes(k) || k === 'images');
  return keys;
}

function renderStats() {
  const stats = state.data.stats ?? {};
  els.stats.replaceChildren(...Object.entries(stats).map(([key, value]) => {
    const div = document.createElement('div');
    div.className = 'stat';
    div.innerHTML = `<b></b>${escapeText(key)}`;
    div.querySelector('b').textContent = String(value);
    return div;
  }));
}

function applyFilter() {
  const query = els.search.value.trim().toLowerCase();
  state.filtered = query
    ? state.rows.filter((row) => JSON.stringify(row).toLowerCase().includes(query))
    : [...state.rows];

  if (state.sortKey) {
    state.filtered.sort((a, b) => compare(a[state.sortKey], b[state.sortKey]) * state.sortDir);
  }
  state.page = 0;
  render();
}

// Numbers (and prices like "$29.00") sort numerically; everything else by text.
function compare(a, b) {
  const na = numeric(a);
  const nb = numeric(b);
  if (na !== null && nb !== null) return na - nb;
  return String(a ?? '').localeCompare(String(b ?? ''), undefined, { numeric: true });
}

function numeric(value) {
  if (typeof value === 'number') return value;
  const match = String(value ?? '').match(/-?\d[\d,]*\.?\d*/);
  return match ? Number(match[0].replace(/,/g, '')) : null;
}

function render() {
  const cols = columns();
  const pageRows = state.filtered.slice(state.page * PAGE_SIZE, (state.page + 1) * PAGE_SIZE);

  els.empty.hidden = state.filtered.length > 0;

  const headRow = document.createElement('tr');
  for (const key of cols) {
    const th = document.createElement('th');
    th.textContent = key;
    if (state.sortKey === key) {
      const arrow = document.createElement('span');
      arrow.className = 'arrow';
      arrow.textContent = state.sortDir === 1 ? ' ▲' : ' ▼';
      th.append(arrow);
    }
    th.addEventListener('click', () => {
      state.sortDir = state.sortKey === key ? -state.sortDir : 1;
      state.sortKey = key;
      applyFilter();
    });
    headRow.append(th);
  }
  els.thead.replaceChildren(headRow);

  els.tbody.replaceChildren(...pageRows.map((row) => {
    const tr = document.createElement('tr');
    for (const key of cols) tr.append(cell(key, row[key]));
    return tr;
  }));

  els.count.textContent = `${state.filtered.length} rows`
    + (state.filtered.length !== state.rows.length ? ` (of ${state.rows.length})` : '');
  const pages = Math.max(1, Math.ceil(state.filtered.length / PAGE_SIZE));
  els.pageLabel.textContent = `${state.page + 1} / ${pages}`;
  els.prev.disabled = state.page === 0;
  els.next.disabled = state.page >= pages - 1;
}

function cell(key, value) {
  const td = document.createElement('td');

  if (state.showThumbs && THUMB_KEYS.includes(key) && typeof value === 'string' && /^https?:/.test(value)) {
    td.className = 'thumb';
    const img = document.createElement('img');
    img.src = value;
    img.loading = 'lazy';
    img.alt = '';
    td.append(img);
    return td;
  }

  if (typeof value === 'string' && /^https?:\/\//.test(value)) {
    const a = document.createElement('a');
    a.href = value;
    a.target = '_blank';
    a.rel = 'noreferrer';
    a.textContent = value.length > 60 ? `${value.slice(0, 60)}…` : value;
    td.append(a);
    return td;
  }

  td.textContent = value === null || value === undefined ? '' : String(value);
  td.title = td.textContent;
  return td;
}

// Shopify's product-import CSV: one row per product, fixed column names.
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
      .map(imageUrl)
      .filter(Boolean);

    images.forEach((src, i) => {
      // Shopify expects the product fields only on the first image row.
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

function exportAs(format) {
  const filtered = state.filtered.length !== state.rows.length;
  // Export what the user is looking at, not the untouched payload.
  const payload = filtered ? { ...state.data, rows: state.filtered } : state.data;

  if (format === 'shopify') {
    downloadText(toShopifyCsv(state.data), 'shopify-products.csv', 'text/csv');
    return;
  }
  if (format === 'clipboard') {
    navigator.clipboard.writeText(formatOutput(payload, 'json'));
    flash('Copied');
    return;
  }
  const ext = { csv: 'csv', json: 'json', markdown: 'md', html: 'html' }[format];
  const mime = { csv: 'text/csv', json: 'application/json', markdown: 'text/markdown', html: 'text/html' }[format];
  downloadText(formatOutput(payload, format), `results.${ext}`, mime);
}

function downloadText(body, filename, mime) {
  const url = URL.createObjectURL(new Blob([body], { type: mime }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

function flash(text) {
  const original = els.exportBtn.textContent;
  els.exportBtn.textContent = `✅ ${text}`;
  setTimeout(() => { els.exportBtn.textContent = original; }, 1200);
}

function escapeText(str) {
  return String(str).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
}

els.search.addEventListener('input', applyFilter);
els.prev.addEventListener('click', () => { state.page -= 1; render(); });
els.next.addEventListener('click', () => { state.page += 1; render(); });

els.thumbsToggle.addEventListener('click', () => {
  state.showThumbs = !state.showThumbs;
  els.thumbsToggle.classList.toggle('is-on', state.showThumbs);
  render();
});
els.thumbsToggle.classList.add('is-on');

els.exportBtn.addEventListener('click', (event) => {
  event.stopPropagation();
  els.exportMenu.hidden = !els.exportMenu.hidden;
});
els.exportMenu.addEventListener('click', (event) => {
  const format = event.target.closest('button')?.dataset.format;
  if (!format) return;
  els.exportMenu.hidden = true;
  exportAs(format);
});
document.addEventListener('click', () => { els.exportMenu.hidden = true; });

// The service worker overwrites lastResult when a new run finishes.
chrome.storage.onChanged.addListener((changes) => {
  if (changes.lastResult) load();
});

load();
