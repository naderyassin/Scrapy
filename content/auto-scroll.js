// Drives lazy-loaded / infinite-scroll pages to the bottom before extraction so
// the extractor sees the full DOM.

(() => {
  const ns = (window.__uws ??= {});
  if (ns.autoScroll) return;

  const DEFAULTS = {
    maxIterations: 50,
    waitMs: 1500,
    stableIterations: 3,
    clickLoadMore: true,
  };

  const LOAD_MORE_TEXT = /^(load|show|view|see)\s+(more|all)|^more\b|^عرض المزيد|^المزيد|^تحميل المزيد/i;

  async function autoScrollToBottom(options = {}) {
    const config = { ...DEFAULTS, ...options };
    const startCount = document.querySelectorAll('*').length;
    let lastHeight = document.body.scrollHeight;
    let stable = 0;
    let clicks = 0;

    for (let i = 0; i < config.maxIterations; i += 1) {
      window.scrollTo(0, document.body.scrollHeight);
      if (config.clickLoadMore && clickLoadMore()) clicks += 1;

      // Height is the primary signal; the observer catches pages that swap
      // content in place without ever growing taller.
      await Promise.race([
        wait(config.waitMs),
        waitForMutationsToSettle(600, config.waitMs),
      ]);

      const height = document.body.scrollHeight;
      stable = height === lastHeight ? stable + 1 : 0;
      lastHeight = height;
      if (stable >= config.stableIterations) break;
    }

    window.scrollTo(0, 0);
    return {
      newElements: document.querySelectorAll('*').length - startCount,
      loadMoreClicks: clicks,
    };
  }

  // Scores visible buttons near the bottom of the document by their label, and
  // clicks the single best one. Deliberately conservative — a wrong click on a
  // page can submit a form or navigate away.
  function clickLoadMore() {
    const candidates = [...document.querySelectorAll('button, a[role="button"], [class*="load"], [class*="more"]')]
      .filter((el) => ns.dom?.isVisible ? ns.dom.isVisible(el) : el.offsetParent !== null)
      .filter((el) => !el.disabled && el.getAttribute('aria-disabled') !== 'true')
      .filter((el) => !clicked.has(el))
      .map((el) => ({ el, score: scoreLoadMore(el) }))
      .filter((c) => c.score > 0)
      .sort((a, b) => b.score - a.score);

    const best = candidates[0];
    if (!best) return false;

    clicked.add(best.el);
    best.el.click();
    return true;
  }

  const clicked = new WeakSet();

  function scoreLoadMore(el) {
    const text = (el.innerText || el.getAttribute('aria-label') || '').trim();
    if (!text || text.length > 30) return 0;
    if (!LOAD_MORE_TEXT.test(text)) return 0;

    const rect = el.getBoundingClientRect();
    const nearBottom = rect.top > window.innerHeight * 0.3 ? 1 : 0.4;
    const isButton = el.tagName === 'BUTTON' ? 1 : 0.7;
    return nearBottom * isButton;
  }

  // Resolves once childList mutations stop for quietMs, or at timeoutMs.
  function waitForMutationsToSettle(quietMs = 2000, timeoutMs = 10000) {
    return new Promise((resolve) => {
      let timer = setTimeout(finish, quietMs);
      const hardStop = setTimeout(finish, timeoutMs);

      const observer = new MutationObserver(() => {
        clearTimeout(timer);
        timer = setTimeout(finish, quietMs);
      });
      observer.observe(document.body, { childList: true, subtree: true });

      function finish() {
        clearTimeout(timer);
        clearTimeout(hardStop);
        observer.disconnect();
        resolve();
      }
    });
  }

  // Pagination: find the "next page" link so the service worker can queue it.
  function findNextPageUrl() {
    const rel = document.querySelector('link[rel="next"], a[rel="next"]');
    if (rel) return ns.dom.absoluteUrl(rel.getAttribute('href'));

    const link = [...document.querySelectorAll('a[href]')].find((a) => {
      const text = (a.innerText || a.getAttribute('aria-label') || '').trim();
      return /^(next|next page|›|→|»|التالي|الصفحة التالية)$/i.test(text);
    });
    return link ? ns.dom.absoluteUrl(link.getAttribute('href')) : null;
  }

  function wait(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  ns.autoScroll = { autoScrollToBottom, findNextPageUrl, waitForMutationsToSettle };
})();
