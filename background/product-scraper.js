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

async function scrapeProducts({ options = {}, limit = 0, selectedCategories = [] } = {}) {
  const settings = await getSettings();
  const tab = await getActiveTab();

  // 1. Gather listing cards across all pages for selected categories
  let listingCards = [];
  const maxPages = 50;

  const categoryTargets = selectedCategories.length > 0
    ? selectedCategories
    : [{ name: 'All Products', url: tab.url }];

  // When the user picked specific categories, that selection is the source of
  // truth for organising folders — it's more specific than a page's generic
  // breadcrumb (e.g. selected "Men Fragrances" vs. breadcrumb "Fragrances").
  const useTargetName = selectedCategories.length > 0;

  for (const catTarget of categoryTargets) {
    if (typeof isScrapeCancelled !== 'undefined' && isScrapeCancelled) break;
    
    let currentUrl = catTarget.url || tab.url;
    let pageNum = 1;
    const visitedPages = new Set();

    while (currentUrl && !visitedPages.has(currentUrl) && pageNum <= maxPages) {
      if (typeof isScrapeCancelled !== 'undefined' && isScrapeCancelled) break;
      visitedPages.add(currentUrl);

      if (currentUrl !== tab.url) {
        await chrome.tabs.update(tab.id, { url: currentUrl });
        await waitForTabLoad(tab.id);
      }

      await inject(tab.id, [...PRODUCT_SCRIPTS, 'content/auto-scroll.js']);
      if (options.autoScroll !== false) {
        await run(tab.id, (waitMs) => window.__uws.autoScroll.autoScrollToBottom({ waitMs }), [settings.autoScrollWaitMs]);
      }

      const listing = await run(tab.id, () => window.__uws.products.scrapeListing());
      if (listing?.products?.length) {
        listing.products.forEach((p) => {
          if (useTargetName || !p.category || p.category === 'Uncategorized') p.category = catTarget.name;
        });
        listingCards.push(...listing.products);
      }

      // Check for next pagination page link
      const nextPageUrl = await run(tab.id, () => window.__uws.autoScroll.findNextPageUrl());
      if (!nextPageUrl || visitedPages.has(nextPageUrl)) break;
      currentUrl = nextPageUrl;
      pageNum += 1;
    }
  }

  // Deduplicate cards by URL
  const uniqueCardsMap = new Map();
  listingCards.forEach((c) => { if (c.url && !uniqueCardsMap.has(c.url)) uniqueCardsMap.set(c.url, c); });
  listingCards = [...uniqueCardsMap.values()];

  if (!listingCards.length) {
    throw new Error('No products found matching the selected categories across the pages.');
  }

  const queue = limit > 0 ? listingCards.slice(0, limit) : listingCards;
  const root = `Export`;
  const results = [];
  const errors = [];
  const usedFolders = new Set();

  // ---------------- Phase 1: Rapid Detail & Metadata Extraction ----------------
  // Workers pull from a shared cursor so 3 detail tabs run at once. uniqueFolder
  // stays correct because it's synchronous — no await splits its check-and-add.
  const DETAIL_CONCURRENCY = Math.max(1, Math.min(10, Math.floor(options.concurrency) || 3));
  let cursor = 0;
  let completed = 0;

  async function detailWorker() {
    while (true) {
      if (isScrapeCancelled) return;
      while (isScrapePaused) {
        if (isScrapeCancelled) return;
        await wait(500);
      }
      const index = cursor++;
      if (index >= queue.length) return;
      const card = queue[index];
      const productCategory = card.category || 'Uncategorized';

      if (card.url) {
        run(tab.id, (u) => {
          if (window.__uws?.products?.highlightProductCard) {
            window.__uws.products.highlightProductCard(u);
          }
        }, [card.url]).catch(() => {});
      }

      try {
        const detail = options.followDetail === false
          ? { ...card, images: [card.thumbnail].filter(Boolean) }
          : await fetchDetail(card, settings);

        const product = { ...card, ...detail, category: productCategory, listingUrl: tab.url };

        const categorySegment = safeSegment(product.category);
        const productSegment = uniqueFolder({ category: '', name: product.name }, usedFolders);
        product.folder = `${root}/${categorySegment}/${productSegment}`;

        // Per-product record. The tabular view lives in the master CSV at root.
        if (options.saveJson !== false) {
          await saveJson(`${product.folder}/product.json`, product);
        }

        results.push(product);

        if (product.thumbnail || product.images?.[0]) {
          const imgToShow = product.thumbnail || product.images[0];
          const imgUrl = typeof imgToShow === 'string' ? imgToShow : imgToShow.url;
          if (imgUrl) {
            run(tab.id, (url) => {
              if (window.__uws?.products?.showScrapedImageEffect) {
                window.__uws.products.showScrapedImageEffect(url);
              }
            }, [imgUrl]).catch(() => {});
          }
        }
      } catch (error) {
        errors.push({ url: card.url, name: card.name, error: error.message, time: new Date().toLocaleTimeString() });
      }

      completed += 1;
      await progress({
        done: completed,
        total: queue.length,
        remaining: queue.length - completed,
        url: card.url,
        label: card.name,
        currentProduct: card.name,
        currentCategory: productCategory,
        errors,
      });

      // Politeness delay — per worker, so the site sees ~DETAIL_CONCURRENCY× the rate.
      await wait(settings.batchDelayMs);
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(DETAIL_CONCURRENCY, queue.length) }, detailWorker)
  );

  // Clear visual highlights
  run(tab.id, () => {
    if (window.__uws?.products?.clearProductHighlight) {
      window.__uws.products.clearProductHighlight();
    }
  }).catch(() => {});

  // ---------------- Phase 2: Fast Deferred Batch Image Downloading (Optional) ----------------
  if (options.downloadImages === true && results.length > 0) {
    const totalImages = results.reduce((sum, p) => sum + (p.images?.length || 0), 0);
    let downloadedSoFar = 0;

    for (const product of results) {
      if (typeof isScrapeCancelled !== 'undefined' && isScrapeCancelled) break;

      let saved = 0;
      const failed = [];
      const imagesList = product.images || [];

      for (const [imgIdx, imgItem] of imagesList.entries()) {
        const rawUrl = typeof imgItem === 'string' ? imgItem : imgItem.url || imgItem.original;
        if (!rawUrl) continue;

        const ext = imageExtension(rawUrl);
        const filename = `${product.folder}/image${imgIdx + 1}.${ext}`;

        try {
          await download(rawUrl, filename);
          saved += 1;
        } catch (error) {
          failed.push({ url: rawUrl, error: error.message });
        }

        downloadedSoFar += 1;
        await progress({
          done: results.length,
          total: queue.length,
          remaining: 0,
          currentProduct: `Image ${downloadedSoFar}/${totalImages}`,
          currentCategory: product.name,
          errors: errors,
        });
      }

      product.savedImages = saved;
      product.failedImages = failed;
      if (options.saveJson !== false) {
        await saveJson(`${product.folder}/product.json`, product);
      }
    }
  }

  const summary = {
    url: tab.url,
    extractedAt: new Date().toISOString(),
    mode: 'products',
    folder: root,
    products: results,
    errors,
    rows: results.map((p) => ({
      name: p.name,
      category: p.category,
      price: p.price,
      currency: p.currency,
      sku: p.sku,
      brand: p.brand,
      url: p.url,
      image_urls: Array.isArray(p.images)
        ? p.images.map((i) => (typeof i === 'string' ? i : i.url || i.original)).join(' | ')
        : (p.thumbnail || ''),
      description: p.description,
      folder: p.folder,
      images_count: Array.isArray(p.images) ? p.images.length : (p.thumbnail ? 1 : 0),
    })),
    stats: {
      found: listingCards.length,
      scraped: results.length,
      failed: errors.length,
      images: results.reduce((sum, p) => sum + (p.savedImages ?? 0), 0),
    },
  };

  // Save Master CSV and Index JSON based on options
  if (results.length > 0) {
    if (options.saveCsv !== false) {
      await saveText(`${root}/master_products.csv`, formatOutput(summary, 'csv'), 'text/csv');
    }
    if (options.saveJson !== false) {
      await saveJson(`${root}/index.json`, summary);
    }
  }

  await progress({
    done: results.length,
    total: queue.length,
    remaining: 0,
    finished: true,
    currentProduct: 'Completed',
    currentCategory: '-',
    errors: errors,
  });

  await notify(
    'Product scrape finished',
    `${summary.stats.scraped} products saved to Downloads/${root}`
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
    // Poll in-page until the product renders (client-rendered stores fetch
    // their data after load), instead of racing a fixed timer.
    const detail = await run(tab.id, () => window.__uws.products.extractDetailReady());
    if (!detail) throw new Error('Detail page returned nothing');
    return detail;
  } finally {
    if (tab) await chrome.tabs.remove(tab.id).catch(() => {});
  }
}

// ---------------------------------------------------------------- downloads

async function downloadImages(product, productFolder) {
  let saved = 0;
  const failed = [];

  for (const [index, image] of (product.images ?? []).entries()) {
    const candidate = typeof image === 'string' ? { url: image, original: image } : image;
    const url = await pickReachable(candidate);
    if (!url) {
      failed.push({ url: candidate.url, error: 'unreachable' });
      continue;
    }

    const ext = imageExtension(url);
    const filename = `${productFolder}/image${index + 1}.${ext}`;
    try {
      await download(url, filename);
      saved += 1;
    } catch (error) {
      failed.push({ url, error: error.message });
    }
  }
  return { saved, failed };
}

function imageExtension(url) {
  try {
    const { pathname } = new URL(url);
    const match = pathname.match(/\.(jpe?g|png|webp|avif|gif)$/i);
    return match ? match[1].toLowerCase() : 'jpg';
  } catch {
    return 'jpg';
  }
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
