// Product scraping: find product cards on a listing page, and pull the full
// detail + gallery from a product page.
//
// Listing thumbnails are almost always downscaled, so the useful images come
// from the detail page — and even there the <img> src is often a resized
// variant that has to be upgraded to the original.

(() => {
  const ns = (window.__uws ??= {});
  if (ns.products) return;

  const { textOf, absoluteUrl, isVisible } = ns.dom;

  const PRICE_RE = /(?:[$€£¥₪]|\bEGP\b|\bUSD\b|\bSAR\b|\bAED\b|ج\.?م|جنيه|ر\.?س|د\.?إ)\s?\d[\d.,]*|\d[\d.,]*\s?(?:[$€£¥]|EGP|USD|SAR|AED|ج\.?م|جنيه|ر\.?س)/i;

  // ------------------------------------------------------------- listing

  function findProducts() {
    return (
      fromMicrodata() ??
      fromRepeatedCards() ??
      []
    );
  }

  function fromMicrodata() {
    const nodes = [...document.querySelectorAll('[itemtype*="schema.org/Product"], [data-product-id], [data-product-handle]')]
      .filter(isVisible);
    return nodes.length >= 2 ? nodes : null;
  }

  // Group every product-looking element by the selector its container implies,
  // then keep the largest consistent group. A product card is an element that
  // contains a link, an image, and something that reads as a price.
  function fromRepeatedCards() {
    const candidates = [...document.querySelectorAll('li, div, article, section')]
      .filter(isVisible)
      .filter(looksLikeCard);

    if (!candidates.length) return null;

    // Cards that are ancestors of other cards are grids, not products.
    const leafCards = candidates.filter(
      (el) => !candidates.some((other) => other !== el && el.contains(other))
    );

    const groups = new Map();
    for (const el of leafCards) {
      const key = groupKey(el);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(el);
    }

    const best = [...groups.values()].sort((a, b) => b.length - a.length)[0];
    return best?.length >= 2 ? best : leafCards.length ? leafCards : null;
  }

  function looksLikeCard(el) {
    if (!el.querySelector('a[href]')) return false;
    if (!el.querySelector('img, picture, [style*="background-image"]')) return false;
    const text = textOf(el);
    if (!text || text.length > 600) return false;
    return PRICE_RE.test(text) || /product|item|card|tile/i.test(el.className);
  }

  function groupKey(el) {
    const parent = el.parentElement;
    const cls = [...el.classList].filter((c) => !/active|selected|first|last/i.test(c)).sort().join('.');
    return `${parent?.tagName}.${[...(parent?.classList ?? [])].sort().join('.')}>${el.tagName}.${cls}`;
  }

  function extractCard(el) {
    const link = el.querySelector('a[href]');
    return {
      name: cardName(el),
      price: (textOf(el).match(PRICE_RE) ?? [null])[0],
      url: link ? absoluteUrl(link.getAttribute('href')) : null,
      thumbnail: bestImageUrl(el.querySelector('img')),
      category: currentCategory(),
    };
  }

  function cardName(el) {
    const named = el.querySelector('[itemprop="name"], h1, h2, h3, h4, h5, [class*="title"], [class*="name"]');
    if (named && textOf(named)) return textOf(named);

    const link = el.querySelector('a[href]');
    return textOf(link) || link?.getAttribute('title') || el.querySelector('img')?.alt || 'product';
  }

  // ------------------------------------------------------------- detail page

  function extractDetail() {
    const jsonLd = productJsonLd();

    return {
      url: location.href,
      extractedAt: new Date().toISOString(),
      name: jsonLd?.name ?? detailName(),
      price: jsonLd?.offers?.price ?? detailPrice(),
      currency: jsonLd?.offers?.priceCurrency ?? null,
      sku: jsonLd?.sku ?? jsonLd?.mpn ?? attrText('[itemprop="sku"], [class*="sku"]'),
      brand: typeof jsonLd?.brand === 'object' ? jsonLd.brand.name : jsonLd?.brand ?? null,
      availability: jsonLd?.offers?.availability ?? null,
      category: jsonLd?.category ?? currentCategory(),
      breadcrumbs: breadcrumbs(),
      description: jsonLd?.description ?? detailDescription(),
      specs: specTable(),
      images: galleryImages(jsonLd),
    };
  }

  function productJsonLd() {
    for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
      let parsed;
      try {
        parsed = JSON.parse(script.textContent);
      } catch {
        continue;
      }
      const graph = [parsed, ...(parsed['@graph'] ?? []), ...(Array.isArray(parsed) ? parsed : [])];
      const product = graph.find((n) => n && /Product/i.test(String(n['@type'])));
      if (product) return product;
    }
    return null;
  }

  function detailName() {
    return attrText('[itemprop="name"]') ?? textOf(document.querySelector('h1')) ?? document.title;
  }

  function detailPrice() {
    const el = document.querySelector('[itemprop="price"], [class*="price"]:not([class*="old"]):not([class*="was"])');
    const content = el?.getAttribute('content');
    if (content) return content;
    return (textOf(el).match(PRICE_RE) ?? [null])[0];
  }

  function detailDescription() {
    const el = document.querySelector(
      '[itemprop="description"], #description, [class*="product-description"], [class*="description"]'
    );
    return el ? textOf(el).slice(0, 5000) : null;
  }

  function specTable() {
    const specs = {};
    for (const row of document.querySelectorAll('table tr, dl > div, [class*="spec"] li, [class*="attribute"] li')) {
      const cells = row.querySelectorAll('th, td, dt, dd, span');
      if (cells.length < 2) continue;
      const key = textOf(cells[0]);
      const value = textOf(cells[1]);
      if (key && value && key !== value && key.length < 60) specs[key.replace(/:$/, '')] = value;
    }
    return specs;
  }

  function breadcrumbs() {
    const nav = document.querySelector('[class*="breadcrumb"], nav[aria-label*="readcrumb"], [itemtype*="BreadcrumbList"]');
    if (!nav) return [];
    // The trailing crumb is often a plain <span>, not a link, so read leaf
    // elements rather than anchors only.
    return [...nav.querySelectorAll('a, li, span, [itemprop="name"]')]
      .filter((el) => !el.querySelector('a, li, span'))
      .map(textOf)
      .map((t) => t.replace(/^[/>›»\s]+|[/>›»\s]+$/g, ''))
      .filter((t) => t && t.length < 60 && !/^home$/i.test(t))
      .filter((t, i, arr) => arr.indexOf(t) === i);
  }

  // On a listing page the last crumb is the category; on a product page it is
  // the product itself, so drop any crumb that echoes the page's own title.
  function currentCategory() {
    const own = [textOf(document.querySelector('h1')), document.title]
      .filter(Boolean)
      .map((t) => t.toLowerCase());

    const crumbs = breadcrumbs().filter(
      (crumb) => !own.some((title) => title.includes(crumb.toLowerCase()))
    );
    if (crumbs.length) return crumbs[crumbs.length - 1];

    return attrText('meta[property="product:category"]')
      ?? attrText('meta[property="article:section"]')
      ?? null;
  }

  // ------------------------------------------------------------- images

  // Gallery images come from several places at once; collect them all, upgrade
  // each to its largest known variant, and dedupe on the upgraded URL.
  // Returns { url, original } pairs: `url` is the upgraded full-size guess and
  // `original` is the URL exactly as the page had it. Stripping a CDN's size
  // suffix is a guess — when the unsuffixed file does not exist, the caller
  // needs something that definitely does.
  function galleryImages(jsonLd) {
    const urls = new Set();

    const jsonLdImages = jsonLd?.image;
    for (const img of [jsonLdImages].flat().filter(Boolean)) {
      urls.add(absoluteUrl(typeof img === 'string' ? img : img.url ?? img.contentUrl));
    }

    const gallery = document.querySelector(
      '[class*="gallery"], [class*="carousel"], [class*="slider"], [id*="gallery"], [class*="product-images"], [class*="thumbnails"]'
    );
    const scope = gallery ?? document;

    for (const img of scope.querySelectorAll('img')) {
      const url = rawImageUrl(img);
      if (url && !isChrome(img, url)) urls.add(url);
    }

    for (const source of scope.querySelectorAll('source[srcset]')) {
      const url = largestFromSrcset(source.getAttribute('srcset'));
      if (url) urls.add(absoluteUrl(url));
    }

    // Zoom widgets keep the full-resolution file on the anchor, not the img.
    for (const a of scope.querySelectorAll('a[href]')) {
      const href = a.getAttribute('href');
      if (/\.(jpe?g|png|webp|avif)(\?|$)/i.test(href)) urls.add(absoluteUrl(href));
    }

    const og = document.querySelector('meta[property="og:image"]')?.content;
    if (og) urls.add(absoluteUrl(og));

    const seen = new Set();
    return [...urls]
      .filter((u) => u && !u.startsWith('data:'))
      .map((original) => ({ url: upgrade(original), original }))
      // Two thumbnails of the same photo upgrade to one URL — keep it once.
      .filter(({ url }) => !seen.has(url) && seen.add(url));
  }

  // Logos, payment badges and icons live in the same DOM; skip the obvious ones.
  // `resolvedUrl` is what we would actually download, which is not necessarily
  // what the element is currently displaying.
  function isChrome(img, resolvedUrl) {
    const hay = `${img.className} ${img.alt} ${resolvedUrl}`.toLowerCase();
    if (/logo|icon|badge|payment|flag|avatar|sprite|placeholder|loading|spinner/.test(hay)) return true;

    // The decoded pixels belong to the placeholder whenever we resolved the URL
    // from a lazy attribute, so its size says nothing about the real image.
    if (resolvedUrl !== img.getAttribute('src')) return false;

    // Intrinsic size, not rendered size: a broken image lays out at a few
    // pixels, and a background tab never lays out at all. naturalWidth is 0
    // until decoded, so only judge once it is known.
    return img.naturalWidth > 0 && img.naturalWidth < 100 && img.naturalHeight < 100;
  }

  const HI_RES_ATTRS = [
    'data-zoom-image', 'data-large_image', 'data-large-image', 'data-full-image',
    'data-image-large', 'data-full', 'data-original', 'data-hires', 'data-old-hires',
    'data-lazy', 'data-lazy-src', 'data-src',
  ];

  // The best source the page itself offers, before any URL rewriting.
  function rawImageUrl(img) {
    if (!img) return null;

    for (const attr of HI_RES_ATTRS) {
      const value = img.getAttribute(attr);
      if (value && !value.startsWith('data:')) return absoluteUrl(value);
    }

    const fromSrcset = largestFromSrcset(img.getAttribute('srcset'))
      ?? largestFromSrcset(img.closest('picture')?.querySelector('source')?.getAttribute('srcset'));
    if (fromSrcset) return absoluteUrl(fromSrcset);

    // currentSrc is the placeholder while a lazy image is pending, so prefer
    // the src attribute unless it is a data: stub.
    const src = img.getAttribute('src') || img.currentSrc;
    return src && !src.startsWith('data:') ? absoluteUrl(src) : null;
  }

  function bestImageUrl(img) {
    const raw = rawImageUrl(img);
    return raw ? upgrade(raw) : null;
  }

  function largestFromSrcset(srcset) {
    if (!srcset) return null;
    const entries = srcset.split(',').map((part) => {
      const [url, descriptor = '1x'] = part.trim().split(/\s+/);
      const width = descriptor.endsWith('w') ? parseInt(descriptor, 10) : parseFloat(descriptor) * 1000;
      return { url, width: Number.isFinite(width) ? width : 0 };
    });
    return entries.sort((a, b) => b.width - a.width)[0]?.url ?? null;
  }

  // Strip the resize hints CDNs bake into URLs so we fetch the original file.
  function upgrade(url) {
    try {
      const parsed = new URL(url);
      for (const param of ['width', 'height', 'w', 'h', 'size', 'resize', 'fit', 'quality', 'q', 'crop', 'sw', 'sh']) {
        parsed.searchParams.delete(param);
      }
      // Shopify (_600x600.jpg) and WordPress (-600x600.jpg) size suffixes.
      parsed.pathname = parsed.pathname
        .replace(/_\d{2,4}x\d{0,4}(?=\.[a-z]{3,4}$)/i, '')
        .replace(/-\d{2,4}x\d{2,4}(?=\.[a-z]{3,4}$)/i, '');
      return parsed.href;
    } catch {
      return url;
    }
  }

  function attrText(selector) {
    const el = document.querySelector(selector);
    if (!el) return null;
    return el.getAttribute('content') ?? textOf(el) ?? null;
  }

  // ------------------------------------------------------------- categories

  // Nav links that are never a product category, matched on their text.
  const NON_CATEGORY = /^(skip to( main)? content|menu|home|shop|shop all|all|about( us)?|contact( us)?|blog|news|faq|help|support|login|log ?in|sign ?in|sign ?up|register|account|my account|cart|bag|checkout|wishlist|search|orders?|track order|store locator|stores?|locations?|gift cards?|careers|press)$/i;
  // URL paths that look like a category/collection listing.
  const CATEGORY_PATH = /\/(collections?|categor(y|ies)|product-category|departments?|shop|catalog(ue)?|range|c)\//i;

  function detectCategories() {
    // Explicit category / collection nav
    const explicit = [...document.querySelectorAll(
      '[class*="categor"] a[href], [class*="department"] a[href], [class*="collection"] a[href], ' +
      '[id*="categor"] a[href], [id*="department"] a[href], [id*="collection"] a[href], ' +
      'nav[class*="sidebar"] a[href], aside a[href], [class*="facet"] a[href], [class*="filter-group"] a[href]'
    )];

    // Any link whose URL path looks like a category listing (but not a product
    // detail page nested under it). Class names are unreliable, so this catches
    // menus the selectors above miss — the common cause of "only 1 category".
    const byPath = [...document.querySelectorAll('a[href]')].filter((a) => {
      try {
        const { pathname } = new URL(a.href);
        return CATEGORY_PATH.test(pathname) && !/\/products?\//i.test(pathname);
      } catch { return false; }
    });

    let candidates = [...explicit, ...byPath];

    // Fallback: largest group of primary-nav links sharing a path prefix.
    if (candidates.length < 2) {
      const navLinks = [...document.querySelectorAll('nav a[href], [role="navigation"] a[href]')];
      const byPrefix = new Map();
      for (const a of navLinks) {
        try {
          const { pathname } = new URL(a.href);
          const prefix = pathname.split('/').slice(0, 2).join('/');
          if (prefix.length > 1) {
            if (!byPrefix.has(prefix)) byPrefix.set(prefix, []);
            byPrefix.get(prefix).push(a);
          }
        } catch { /* skip */ }
      }
      const best = [...byPrefix.values()].sort((a, b) => b.length - a.length)[0];
      if (best?.length >= 2) candidates = best;
    }

    // No isVisible filter: category menus (mega-menus, sub-category dropdowns
    // like men/women/unisex) are commonly display:none until hovered. The
    // class/URL constraints above already exclude non-nav links, and URL-dedup
    // drops footer duplicates.
    const seen = new Set();
    return candidates
      .map((a) => {
        const name = textOf(a).replace(/\(\d+\)$/, '').trim();
        const url = absoluteUrl(a.getAttribute('href'));
        if (!name || !url || name.length > 80 || NON_CATEGORY.test(name)) return null;
        if (seen.has(url)) return null;
        seen.add(url);
        return { name, url };
      })
      .filter(Boolean);
  }

  // ------------------------------------------------------------- entry points

  function scrapeListing() {
    const cards = findProducts();
    return {
      url: location.href,
      extractedAt: new Date().toISOString(),
      mode: 'products',
      category: currentCategory(),
      products: cards.map(extractCard).filter((p) => p.name && p.url),
      stats: { found: cards.length },
    };
  }

  // Marks the listing card for `url` as scraped: a checkmark badge + outline,
  // like crossing an item off a list. Persists across the whole run so
  // progress is visible at a glance; clearProductHighlight() wipes it all
  // once the run finishes.
  function highlightProductCard(url) {
    const link = [...document.querySelectorAll('a[href]')]
      .find((a) => absoluteUrl(a.getAttribute('href')) === url);
    if (!link) return;
    const card = link.closest('li, article, [class*="card"], [class*="item"], [class*="product"]') ?? link;

    card.classList.add('uws-scraped-card');
    card.style.outline = '2px solid #22d3ee';
    card.style.outlineOffset = '2px';

    if (getComputedStyle(card).position === 'static') card.style.position = 'relative';
    if (card.querySelector(':scope > .uws-scraped-badge')) return;

    const badge = document.createElement('div');
    badge.className = 'uws-scraped-badge';
    Object.assign(badge.style, {
      position: 'absolute', top: '6px', right: '6px', width: '22px', height: '22px',
      borderRadius: '50%', background: '#22d3ee', display: 'flex', alignItems: 'center',
      justifyContent: 'center', zIndex: '2147483647', boxShadow: '0 2px 6px rgba(0,0,0,0.35)',
      pointerEvents: 'none',
    });
    badge.innerHTML = '<svg width="13" height="13" viewBox="0 0 20 20" fill="none" stroke="white" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="4 10 8 14 16 6"/></svg>';
    card.appendChild(badge);
  }

  function clearProductHighlight() {
    document.querySelectorAll('.uws-scraped-badge').forEach((b) => b.remove());
    document.querySelectorAll('.uws-scraped-card').forEach((c) => {
      c.classList.remove('uws-scraped-card');
      c.style.outline = '';
      c.style.outlineOffset = '';
    });
  }

  function showScrapedImageEffect(url) {
    let container = document.getElementById('uws-effect-container');
    if (!container) {
      container = document.createElement('div');
      container.id = 'uws-effect-container';
      Object.assign(container.style, {
        position: 'fixed',
        bottom: '20px',
        right: '20px',
        width: '120px',
        height: '120px',
        pointerEvents: 'none',
        zIndex: '2147483647',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'flex-end',
        alignItems: 'center'
      });
      document.body.appendChild(container);
    }
    
    const wrapper = document.createElement('div');
    Object.assign(wrapper.style, {
      width: '100%',
      height: '100%',
      position: 'absolute',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      background: 'white',
      border: '2px solid #22d3ee',
      borderRadius: '8px',
      boxShadow: '0 4px 12px rgba(0,0,0,0.2)',
      padding: '4px',
      transform: 'translateY(150px)',
      opacity: '0',
      transition: 'all 0.6s cubic-bezier(0.34, 1.56, 0.64, 1)'
    });

    const img = document.createElement('img');
    img.src = url;
    Object.assign(img.style, {
      maxWidth: '100%',
      maxHeight: '100%',
      objectFit: 'contain'
    });
    
    wrapper.appendChild(img);
    container.appendChild(wrapper);
    
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        wrapper.style.transform = 'translateY(0)';
        wrapper.style.opacity = '1';
      });
    });
    
    setTimeout(() => {
      wrapper.style.transform = 'translateX(-150px) scale(0.8)';
      wrapper.style.opacity = '0';
      setTimeout(() => wrapper.remove(), 600);
    }, 1500);
  }

  // On client-rendered stores (React/Vue) the product data is fetched after
  // the `load` event, so extracting on a fixed timer races the render and
  // yields blank name / zero images. Poll until the name is on the page, then
  // extract. Falls through after timeoutMs so a genuinely empty page still
  // returns something rather than hanging.
  async function extractDetailReady({ timeoutMs = 8000, stepMs = 200 } = {}) {
    const rendered = () => {
      const name = attrText('[itemprop="name"]') || textOf(document.querySelector('h1'));
      return !!(name && name.length > 1) && galleryImages(productJsonLd()).length > 0;
    };
    const deadline = Date.now() + timeoutMs;
    while (!rendered() && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, stepMs));
    }
    return extractDetail();
  }

  ns.products = {
    detectCategories,
    scrapeListing,
    findProducts,
    extractCard,
    extractDetail,
    extractDetailReady,
    galleryImages,
    bestImageUrl,
    rawImageUrl,
    upgrade,
    showScrapedImageEffect,
    highlightProductCard,
    clearProductHighlight,
  };
})();
