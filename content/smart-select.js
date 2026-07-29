// Point & click selection. The user picks one element; we infer a selector that
// catches its siblings/cousins, show the matches, and extract rows from all of
// them once confirmed.
//
// The popup is closed while this runs (the user is clicking the page), so the
// result goes straight to the service worker over chrome.runtime.

(() => {
  const ns = (window.__uws ??= {});
  if (ns.smartSelect) return;

  const { textOf, absoluteUrl, isVisible } = ns.dom;
  const highlighter = ns.highlighter;
  const { generateSelector } = ns.patterns;

  let active = false;
  let anchor = null;     // the element the user actually clicked
  let scoped = null;     // anchor after any widen/narrow adjustments
  let selector = null;
  let matches = [];

  async function enable() {
    if (active) return;
    active = true;
    await highlighter.mount();

    document.addEventListener('mouseover', onHover, true);
    document.addEventListener('click', onPick, true);
    document.addEventListener('keydown', onKey, true);
  }

  function onHover(event) {
    if (scoped || isOverlay(event.target)) return;
    highlighter.setHover(event.target);
  }

  // Capture phase + full suppression: clicking a product card must not navigate
  // away mid-selection.
  function onPick(event) {
    if (isOverlay(event.target)) return;
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();

    anchor = event.target;
    scoped = anchor;
    highlighter.setHover(null);
    refresh();
  }

  function refresh() {
    selector = generateSelector(scoped);
    matches = selector ? [...document.querySelectorAll(selector)].filter(isVisible) : [scoped];
    if (!matches.includes(scoped)) matches.unshift(scoped);

    highlighter.setMatches(matches);
    highlighter.setHud({
      count: matches.length,
      selector,
      onUp: () => adjustScope('up'),
      onDown: () => adjustScope('down'),
      onConfirm: confirm,
      onCancel: disable,
    });
  }

  // "Wider" walks to the parent (grab the whole card instead of its title),
  // "narrower" walks back down toward the originally clicked element.
  function adjustScope(direction) {
    if (direction === 'up') {
      if (scoped.parentElement && scoped.parentElement !== document.body) {
        scoped = scoped.parentElement;
      }
    } else if (scoped !== anchor) {
      // Descend along the path back to the anchor rather than guessing a child.
      let node = anchor;
      while (node.parentElement && node.parentElement !== scoped) node = node.parentElement;
      scoped = node;
    }
    refresh();
  }

  function onKey(event) {
    if (event.key === 'Escape') {
      event.preventDefault();
      disable();
    }
  }

  function isOverlay(node) {
    return node?.id === highlighter.HOST_ID || node?.closest?.(`#${highlighter.HOST_ID}`);
  }

  function confirm() {
    const data = {
      url: location.href,
      extractedAt: new Date().toISOString(),
      mode: 'smart-select',
      selector,
      metadata: { title: document.title || null },
      rows: extractFromAll(matches),
      stats: { totalRows: matches.length },
    };
    chrome.runtime.sendMessage({ type: 'SMART_SELECT_RESULT', data });
    disable();
  }

  function extractFromAll(elements) {
    return elements.map((el, index) => ({
      index,
      text: textOf(el),
      fields: namedFields(el),
      links: [...el.querySelectorAll('a[href]')].map((a) => ({
        href: absoluteUrl(a.getAttribute('href')),
        text: textOf(a),
      })),
      images: [...el.querySelectorAll('img')].map((img) => ({
        src: img.currentSrc || img.src || img.getAttribute('data-src'),
        alt: img.alt || null,
      })),
    }));
  }

  // Best-effort column names so the CSV has real headers instead of "text".
  // Falls back to positional keys when the markup carries no hints.
  function namedFields(el) {
    const fields = {};
    for (const child of el.querySelectorAll('[itemprop], [data-field], [class*="title"], [class*="name"], [class*="price"], h1, h2, h3, h4')) {
      const key =
        child.getAttribute('itemprop') ||
        child.getAttribute('data-field') ||
        guessKey(child);
      const value = textOf(child);
      if (key && value && !fields[key]) fields[key] = value;
    }
    if (!Object.keys(fields).length) {
      [...el.children].forEach((child, i) => {
        const value = textOf(child);
        if (value) fields[`field${i + 1}`] = value;
      });
    }
    return fields;
  }

  function guessKey(el) {
    const cls = [...el.classList].find((c) => /title|name|price|desc|author|date|rating/i.test(c));
    if (cls) return cls.match(/title|name|price|desc|author|date|rating/i)[0].toLowerCase();
    return /^h[1-6]$/i.test(el.tagName) ? 'title' : null;
  }

  function disable() {
    active = false;
    document.removeEventListener('mouseover', onHover, true);
    document.removeEventListener('click', onPick, true);
    document.removeEventListener('keydown', onKey, true);
    highlighter.unmount();
    anchor = scoped = selector = null;
    matches = [];
  }

  ns.smartSelect = { enable, disable };
})();
