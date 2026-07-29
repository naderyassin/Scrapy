// Full page extraction. Injected on demand by the service worker via
// chrome.scripting.executeScript — never registered as a static content script.
//
// The return value is structured-cloneable so it can cross the message port.

(() => {
  const ns = (window.__uws ??= {});
  if (ns.extractor) return;

  function extractFullPage(options = {}) {
    const startedAt = performance.now();

    const result = {
      url: location.href,
      extractedAt: new Date().toISOString(),
      mode: 'full-page',
    };

    if (options.metadata !== false) result.metadata = getMetadata();
    if (options.text !== false) {
      result.content = getText();
      result.headings = getHeadingsTree();
    }
    if (options.links !== false) result.links = getLinks();
    if (options.images !== false) result.images = getImages();
    if (options.tables !== false) result.tables = getTables();
    if (options.structuredData) result.structuredData = getStructuredData();
    if (options.forms) result.forms = getForms();
    if (options.media) result.media = getMedia();

    result.stats = {
      totalLinks: result.links?.totalCount ?? 0,
      totalImages: result.images?.length ?? 0,
      totalTables: result.tables?.length ?? 0,
      extractionTimeMs: Math.round(performance.now() - startedAt),
    };

    return result;
  }

  function getMetadata() {
    const meta = (selector, attr = 'content') =>
      document.querySelector(selector)?.getAttribute(attr) ?? null;

    return {
      title: document.title || null,
      description: meta('meta[name="description"]'),
      canonical: meta('link[rel="canonical"]', 'href'),
      favicon: meta('link[rel~="icon"]', 'href'),
      ogImage: meta('meta[property="og:image"]'),
      ogTitle: meta('meta[property="og:title"]'),
      ogDescription: meta('meta[property="og:description"]'),
      language: document.documentElement.lang || null,
    };
  }

  function getText() {
    const text = document.body?.innerText ?? '';
    const html = document.body?.innerHTML ?? '';
    return {
      text,
      markdown: toMarkdown(html),
      html,
      wordCount: text.split(/\s+/).filter(Boolean).length,
    };
  }

  // Turndown when it has been vendored into libs/, otherwise the bundled
  // fallback converter. See libs/README.md.
  function toMarkdown(html) {
    if (typeof TurndownService === 'function') {
      return new TurndownService({ headingStyle: 'atx', codeBlockStyle: 'fenced' }).turndown(html);
    }
    return ns.htmlToMarkdown ? ns.htmlToMarkdown(document.body) : null;
  }

  function getHeadingsTree() {
    const flat = [...document.querySelectorAll('h1,h2,h3,h4,h5,h6')].map((h) => ({
      level: Number(h.tagName[1]),
      text: h.innerText.trim(),
      children: [],
    }));

    const roots = [];
    const stack = [];
    for (const node of flat) {
      while (stack.length && stack.at(-1).level >= node.level) stack.pop();
      (stack.at(-1)?.children ?? roots).push(node);
      stack.push(node);
    }
    return roots;
  }

  function getLinks() {
    const internal = [];
    const external = [];
    const anchors = [];
    const other = [];
    const seen = new Set();

    for (const a of document.querySelectorAll('a[href]')) {
      const href = a.getAttribute('href');
      const text = a.innerText.trim();
      const key = `${href}|${text}`;
      if (seen.has(key)) continue;
      seen.add(key);

      if (href.startsWith('#')) {
        anchors.push({ href, text });
        continue;
      }
      if (/^(mailto|tel):/i.test(href)) {
        other.push({ href, text, type: href.split(':')[0].toLowerCase() });
        continue;
      }

      let fullUrl;
      try {
        fullUrl = new URL(href, location.href).href;
      } catch {
        continue;
      }
      const entry = { href, text, fullUrl };
      if (new URL(fullUrl).hostname === location.hostname) {
        internal.push(entry);
      } else {
        external.push({ ...entry, rel: a.getAttribute('rel') || null });
      }
    }

    return {
      internal,
      external,
      anchors,
      other,
      totalCount: internal.length + external.length + anchors.length + other.length,
    };
  }

  function getImages() {
    return [...document.querySelectorAll('img')]
      // Drop tracking pixels, which are exactly 1x1. Anything reporting 0x0 is
      // lazy, offscreen, or still decoding — never discard those, they are the
      // product images we actually came for.
      .filter((img) => !(img.naturalWidth === 1 && img.naturalHeight === 1))
      .map((img) => ({
        src: img.currentSrc || img.src || null,
        alt: img.alt || null,
        width: img.naturalWidth || null,
        height: img.naturalHeight || null,
        lazySrc: img.getAttribute('data-src') || img.getAttribute('data-lazy-src') || null,
        srcset: img.getAttribute('srcset') || null,
      }));
  }

  function getTables() {
    return [...document.querySelectorAll('table')].map((table, index) => {
      const headers = [...table.querySelectorAll('thead th, tr:first-child th')]
        .map((th) => th.innerText.trim());

      const bodyRows = [...table.querySelectorAll('tbody tr, tr')]
        .filter((tr) => tr.querySelector('td'));

      const rows = bodyRows.map((tr) => {
        const cells = [...tr.querySelectorAll('td')].map((td) => td.innerText.trim());
        if (!headers.length) return cells;
        return Object.fromEntries(cells.map((cell, i) => [headers[i] ?? `col${i}`, cell]));
      });

      return { index, headers, rows };
    });
  }

  function getStructuredData() {
    const out = [];
    for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
      try {
        const parsed = JSON.parse(script.textContent);
        out.push(...(Array.isArray(parsed) ? parsed : [parsed]));
      } catch {
        // Malformed JSON-LD is common in the wild — skip it rather than fail.
      }
    }
    return out;
  }

  function getForms() {
    return [...document.querySelectorAll('form')].map((form) => ({
      action: form.getAttribute('action') || null,
      method: (form.getAttribute('method') || 'GET').toUpperCase(),
      fields: [...form.querySelectorAll('input, select, textarea')]
        // Never carry password or hidden token values out of the page.
        .filter((field) => field.type !== 'password')
        .map((field) => ({
          name: field.name || null,
          type: field.type || field.tagName.toLowerCase(),
          placeholder: field.placeholder || null,
        })),
    }));
  }

  function getMedia() {
    const embeds = [...document.querySelectorAll('iframe[src]')].map((frame) => {
      const src = frame.src;
      return {
        type: /youtube|youtu\.be/.test(src) ? 'youtube'
          : /vimeo/.test(src) ? 'vimeo'
          : 'iframe',
        src,
        title: frame.title || null,
      };
    });

    const videos = [...document.querySelectorAll('video')].map((video) => ({
      type: 'video',
      src: video.currentSrc || video.src || video.querySelector('source')?.src || null,
      poster: video.poster || null,
    }));

    return [...embeds, ...videos].filter((m) => m.src);
  }

  ns.extractor = { extractFullPage };
})();
