// Product scrape pipeline: listing → detail pages → per-product folders on disk.
//
// Layout under the browser's Downloads directory:
//
//   scrape/<site>/<category>/<product-name>/
//       product.json      full record
//       01-<name>.jpg     gallery images, in page order
//   scrape/<site>/index.json
//   scrape/<site>/products.csv
//
// Loaded by service-worker.js via importScripts, so it shares that file's
// globals (inject, run, waitForTabLoad, getSettings, …).

const PRODUCT_SCRIPTS = [
  'utils/dom-helpers.js',
  'content/product-extractor.js',
];

async function scrapeProducts({ options = {}, limit = 0 } = {}) {
  const settings = await getSettings();
  const tab = await getActiveTab();

  await inject(tab.id, [...PRODUCT_SCRIPTS, 'content/auto-scroll.js']);
  if (options.autoScroll !== false) {
    await run(tab.id, (waitMs) => window.__uws.autoScroll.autoScrollToBottom({ waitMs }), [settings.autoScrollWaitMs]);
  }

  const listing = await run(tab.id, () => window.__uws.products.scrapeListing());
  if (!listing?.products.length) {
    throw new Error('No products found on this page — try Smart Select instead');
  }

  const queue = limit > 0 ? listing.products.slice(0, limit) : listing.products;
  const site = safeHostname(listing.url);
  const root = `scrape/${site}`;
  const results = [];
  const errors = [];
  const usedFolders = new Set();

  for (const [index, card] of queue.entries()) {
    while (typeof isScrapePaused !== 'undefined' && isScrapePaused) {
      await wait(500);
    }

    await progress({ done: index, total: queue.length, url: card.url, label: card.name });

    try {
      const detail = options.followDetail === false
        ? { ...card, images: [card.thumbnail].filter(Boolean) }
        : await fetchDetail(card, settings);

      const product = { ...card, ...detail, listingUrl: listing.url };
      
      const categoryFolder = safeSegment(product.category) || 'Uncategorized';
      product.folder = `${root}/${categoryFolder}`;
      const productBaseName = uniqueFolder({ category: '', name: product.name }, usedFolders);

      if (options.downloadImages !== false) {
        const outcome = await downloadImages(product, productBaseName);
        product.savedImages = outcome.saved;
        product.failedImages = outcome.failed;
      }

      await saveJson(`${product.folder}/${productBaseName}.json`, product);
      results.push(product);

      // Inject visual effect in the current tab
      if (product.thumbnail || product.images?.[0]) {
        const imgToShow = product.thumbnail || product.images[0];
        const imgUrl = typeof imgToShow === 'string' ? imgToShow : imgToShow.url;
        if (imgUrl) {
          run(tab.id, (url) => {
            if (window.__uws && window.__uws.products && window.__uws.products.showScrapedImageEffect) {
              window.__uws.products.showScrapedImageEffect(url);
            }
          }, [imgUrl]).catch(() => {});
        }
      }

    } catch (error) {
      errors.push({ url: card.url, name: card.name, error: error.message });
    }

    await wait(settings.batchDelayMs);
  }

  const summary = {
    url: listing.url,
    extractedAt: new Date().toISOString(),
    mode: 'products',
    folder: root,
    products: results,
    errors,
    // `rows` is what the CSV exporter reads.
    rows: results.map((p) => ({
      name: p.name,
      price: p.price,
      currency: p.currency,
      sku: p.sku,
      brand: p.brand,
      category: p.category,
      url: p.url,
      folder: p.folder,
      images: p.savedImages ?? p.images?.length ?? 0,
    })),
    stats: {
      found: listing.products.length,
      scraped: results.length,
      failed: errors.length,
      images: results.reduce((sum, p) => sum + (p.savedImages ?? 0), 0),
    },
  };

  await saveJson(`${root}/index.json`, summary);
  await saveText(`${root}/products.csv`, formatOutput(summary, 'csv'), 'text/csv');
  await progress({ done: queue.length, total: queue.length, finished: true });
  await notify(
    'Product scrape finished',
    `${summary.stats.scraped} products, ${summary.stats.images} images → Downloads/${root}`
  );

  return summary;
}

// Opens the product page in a background tab, reads the full record, closes it.
async function fetchDetail(card, settings) {
  let tab;
  try {
    tab = await chrome.tabs.create({ url: card.url, active: false });
    await waitForTabLoad(tab.id);
    await inject(tab.id, PRODUCT_SCRIPTS);
    // Galleries are routinely lazy-loaded; give them a beat to populate.
    await wait(Math.min(settings.autoScrollWaitMs, 1200));
    const detail = await run(tab.id, () => window.__uws.products.extractDetail());
    if (!detail) throw new Error('Detail page returned nothing');
    return detail;
  } finally {
    if (tab) await chrome.tabs.remove(tab.id).catch(() => {});
  }
}

// ---------------------------------------------------------------- downloads

async function downloadImages(product, baseName) {
  let saved = 0;
  const failed = [];

  for (const [index, image] of (product.images ?? []).entries()) {
    const candidate = typeof image === 'string' ? { url: image, original: image } : image;
    const url = await pickReachable(candidate);
    if (!url) {
      failed.push({ url: candidate.url, error: 'unreachable' });
      continue;
    }

    const filename = `${product.folder}/${String(index + 1).padStart(2, '0')}-${imageName(url, baseName)}`;
    try {
      await download(url, filename);
      saved += 1;
    } catch (error) {
      failed.push({ url, error: error.message });
    }
  }
  return { saved, failed };
}

// The upgraded URL is a guess about the CDN's naming; confirm it resolves
// before downloading, and fall back to the URL the page actually used.
async function pickReachable({ url, original }) {
  if (url !== original && await isReachable(url)) return url;
  if (await isReachable(original)) return original;
  // HEAD is not universally supported; let the download attempt decide.
  return url !== original ? original : url;
}

async function isReachable(url) {
  try {
    const response = await fetch(url, { method: 'HEAD', redirect: 'follow' });
    return response.ok;
  } catch {
    return false;
  }
}

function download(url, filename) {
  return new Promise((resolve, reject) => {
    chrome.downloads.download({ url, filename, conflictAction: 'uniquify' }, (id) => {
      if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
      else resolve(id);
    });
  });
}

function saveJson(filename, data) {
  return saveText(filename, JSON.stringify(data, null, 2), 'application/json');
}

function saveText(filename, body, mime) {
  return download(`data:${mime};charset=utf-8,${encodeURIComponent(body)}`, filename);
}

function imageName(url, productName) {
  let base = 'image';
  let ext = 'jpg';
  try {
    const { pathname } = new URL(url);
    const last = pathname.split('/').pop() ?? '';
    const match = last.match(/^(.*?)\.(jpe?g|png|webp|avif|gif)$/i);
    if (match) {
      base = match[1];
      ext = match[2].toLowerCase();
    } else if (last) {
      base = last;
    }
  } catch {
    // Keep the defaults.
  }
  // CDN filenames are often opaque hashes; prefix with the product for sanity.
  return `${safeSegment(`${productName}-${base}`).slice(0, 80)}.${ext}`;
}

// ---------------------------------------------------------------- paths

// chrome.downloads rejects absolute paths, `..`, and the Windows-reserved set.
function safeSegment(text) {
  return String(text ?? '')
    .normalize('NFKC')
    .replace(/[\\/:*?"<>|]/g, '-')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+|[.\s]+$/g, '')
    .slice(0, 60)
    .trim() || 'untitled';
}

function uniqueFolder(product, used) {
  const category = product.category ? `${safeSegment(product.category)}/` : '';
  const base = `${category}${safeSegment(product.name)}`;

  // Two products can legitimately share a name (different variants); keep them
  // in separate folders rather than letting one overwrite the other.
  let folder = base;
  let n = 2;
  while (used.has(folder)) folder = `${base} (${n++})`;
  used.add(folder);
  return folder;
}
