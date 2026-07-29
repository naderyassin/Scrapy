// Turns one clicked element into a CSS selector that also matches its
// structural twins. Three strategies compete; the best score wins.

(() => {
  const ns = (window.__uws ??= {});
  if (ns.patterns) return;

  const { stableClasses, dataAttributes, depth, cssEscape, camelToKebab, isVisible } = ns.dom;

  // A named hook (class, data-attribute) survives a page re-render; a bare
  // `div > div` matches by accident and breaks on the next redesign. Equal
  // coverage must never let a structural selector beat a named one.
  const KIND_BONUS = { attribute: 0.30, class: 0.25, structure: 0 };

  function generateSelector(element) {
    const candidates = [
      ...classCandidates(element).map((selector) => ({ selector, kind: 'class' })),
      ...attributeCandidates(element).map((selector) => ({ selector, kind: 'attribute' })),
      ...structureCandidates(element).map((selector) => ({ selector, kind: 'structure' })),
    ].filter((c) => c.selector);

    const seen = new Set();
    const scored = candidates
      .filter(({ selector }) => !seen.has(selector) && seen.add(selector))
      .map(({ selector, kind }) => ({
        selector,
        score: scoreSelector(selector, element) + KIND_BONUS[kind],
      }))
      .filter((c) => Number.isFinite(c.score))
      .sort((a, b) => b.score - a.score);

    return scored[0]?.selector ?? fallbackSelector(element);
  }

  // Every stable class on the element, plus each one scoped to the parent tag.
  // The winner is picked by score, not by guessing which class is "the" one.
  function classCandidates(element) {
    const tag = element.tagName.toLowerCase();
    const parentTag = element.parentElement?.tagName.toLowerCase();
    const out = [];

    for (const cls of stableClasses(element)) {
      const escaped = cssEscape(cls);
      out.push(`${tag}.${escaped}`, `.${escaped}`);
      if (parentTag) out.push(`${parentTag} > ${tag}.${escaped}`);
    }
    return out;
  }

  // Walk up until an ancestor has a usable hook, then describe the element as
  // a child pattern of it. Catches card grids that have no classes at all.
  function structureCandidates(element) {
    const tag = element.tagName.toLowerCase();
    const out = [`${element.parentElement?.tagName.toLowerCase()} > ${tag}`];

    let anchor = element.parentElement;
    let path = tag;
    for (let hops = 0; anchor && hops < 4; hops += 1) {
      const anchorTag = anchor.tagName.toLowerCase();
      const anchorClass = stableClasses(anchor)[0];
      path = `${anchorTag} > ${path}`;

      if (anchorClass) {
        out.push(`${anchorTag}.${cssEscape(anchorClass)} > ${path.split(' > ').slice(1).join(' > ')}`);
        break;
      }
      if (anchor.id) {
        out.push(`#${cssEscape(anchor.id)} ${tag}`);
        break;
      }
      out.push(path);
      anchor = anchor.parentElement;
    }
    return out;
  }

  function attributeCandidates(element) {
    const tag = element.tagName.toLowerCase();
    const out = [];

    for (const { key } of dataAttributes(element)) {
      // The attribute name is the signal; its value is usually a unique id.
      out.push(`[data-${camelToKebab(key)}]`, `${tag}[data-${camelToKebab(key)}]`);
    }
    const itemprop = element.getAttribute('itemprop');
    if (itemprop) out.push(`[itemprop="${itemprop}"]`);
    const itemtype = element.getAttribute('itemtype');
    if (itemtype) out.push(`[itemtype="${itemtype}"]`);
    const role = element.getAttribute('role');
    if (role) out.push(`${tag}[role="${role}"]`);
    return out;
  }

  // Rewards selectors that catch the element's real siblings without sweeping
  // in unrelated blocks. Depth agreement is the proxy for "same kind of thing".
  function scoreSelector(selector, element) {
    let matches;
    try {
      matches = [...document.querySelectorAll(selector)].filter(isVisible);
    } catch {
      return -Infinity;
    }
    if (!matches.includes(element)) return -Infinity;
    if (matches.length === 1) return 0.15;
    if (matches.length > 500) return -Infinity;

    const target = depth(element);
    const sameDepth = matches.filter((m) => m !== element && depth(m) === target).length;
    const precision = sameDepth / (matches.length - 1);
    const reach = Math.min(matches.length / 12, 1);
    // Brevity is only a tiebreak between otherwise equal selectors; weighting
    // it any higher makes `div > div` beat `.product-card`.
    const brevity = Math.max(0, 1 - selector.length / 120);

    return precision * 0.6 + reach * 0.3 + brevity * 0.02;
  }

  // Last resort when nothing scores: an nth-child path that pins this element
  // alone. Better than returning null and dropping the user's click.
  function fallbackSelector(element) {
    const parts = [];
    for (let el = element; el && el !== document.body; el = el.parentElement) {
      const tag = el.tagName.toLowerCase();
      parts.unshift(el.id ? `#${cssEscape(el.id)}` : `${tag}:nth-child(${ns.dom.nthChildIndex(el)})`);
      if (el.id) break;
    }
    return parts.join(' > ');
  }

  ns.patterns = { generateSelector, scoreSelector };
})();
