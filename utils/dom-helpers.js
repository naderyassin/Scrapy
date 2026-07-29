// DOM traversal utilities shared by smart-select and pattern-matcher.
//
// Injected into the page repeatedly (once per Extract click), so every module
// registers itself on window.__uws and bails out if it is already there —
// re-running a top-level `const` would throw a redeclaration error.

(() => {
  const ns = (window.__uws ??= {});
  if (ns.dom) return;

  function nthChildIndex(element) {
    return [...(element.parentElement?.children ?? [])].indexOf(element) + 1;
  }

  // Utility-framework and hashed build classes make terrible selectors: they
  // either match half the page or change on every deploy.
  function stableClasses(element) {
    return [...element.classList].filter(
      (c) =>
        c.length > 2 &&
        !/^(is-|has-|js-|active|selected|hover)/i.test(c) &&
        !/\d{4,}/.test(c) &&
        !/^[a-z]+_[a-z0-9]{5,}$/i.test(c) &&
        !/^[a-z]{1,3}-\d+$/i.test(c)
    );
  }

  function dataAttributes(element) {
    return Object.entries(element.dataset).map(([key, value]) => ({ key, value }));
  }

  // Deliberately layout-independent. A background tab (which is exactly where
  // batch and product scraping run) often never lays out, so every element
  // reports a 0x0 rect there — gating on geometry would find nothing at all.
  function isVisible(element) {
    const style = getComputedStyle(element);
    if (style.visibility === 'hidden' || style.display === 'none' || style.opacity === '0') return false;
    return !element.hasAttribute('hidden') && element.getAttribute('aria-hidden') !== 'true';
  }

  // Use only where real geometry is required and the tab is known to be
  // rendered — the highlighter overlay, for instance.
  function hasSize(element) {
    const rect = element.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function depth(element) {
    let d = 0;
    for (let el = element; el; el = el.parentElement) d += 1;
    return d;
  }

  function textOf(element) {
    return (element?.innerText ?? '').replace(/\s+/g, ' ').trim();
  }

  function absoluteUrl(href) {
    try {
      return new URL(href, location.href).href;
    } catch {
      return href;
    }
  }

  function camelToKebab(str) {
    return str.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
  }

  function cssEscape(value) {
    return window.CSS?.escape ? CSS.escape(value) : value.replace(/([^\w-])/g, '\\$1');
  }

  ns.dom = {
    nthChildIndex,
    stableClasses,
    dataAttributes,
    isVisible,
    hasSize,
    depth,
    textOf,
    absoluteUrl,
    camelToKebab,
    cssEscape,
  };
})();
