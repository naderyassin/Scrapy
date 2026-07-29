// Visual overlay used by smart select: hover outline, match highlights, the
// element tooltip, and the confirm HUD.
//
// Everything lives inside a shadow root on a single host element, so page CSS
// can't restyle it and page scripts querying the DOM won't trip over it.

(() => {
  const ns = (window.__uws ??= {});
  if (ns.highlighter) return;

  const HOST_ID = '__uws_highlight_host__';

  let host = null;
  let root = null;
  let layer = null;
  let hoverBox = null;
  let tooltip = null;
  let hud = null;
  let matchBoxes = [];

  async function mount() {
    if (host) return;

    host = document.createElement('div');
    host.id = HOST_ID;
    host.style.cssText = 'all: initial; position: fixed; z-index: 2147483647;';
    root = host.attachShadow({ mode: 'closed' });

    const style = document.createElement('style');
    style.textContent = await loadStyles();
    root.append(style);

    layer = document.createElement('div');
    layer.className = 'uws-layer';
    root.append(layer);

    hoverBox = document.createElement('div');
    hoverBox.className = 'uws-box';
    hoverBox.style.display = 'none';

    tooltip = document.createElement('div');
    tooltip.className = 'uws-tooltip';
    tooltip.style.display = 'none';

    layer.append(hoverBox, tooltip);
    document.documentElement.append(host);

    window.addEventListener('scroll', reposition, true);
    window.addEventListener('resize', reposition, true);
  }

  async function loadStyles() {
    try {
      const response = await fetch(chrome.runtime.getURL('styles/overlay.css'));
      return await response.text();
    } catch {
      // The page's CSP can block the fetch; a bare outline still beats nothing.
      return '.uws-layer{position:fixed;inset:0;pointer-events:none}'
        + '.uws-box{position:absolute;border:2px solid #22d3ee;background:rgba(34,211,238,.12)}'
        + '.uws-box--match{border-color:#a3e635;background:rgba(163,230,53,.14)}'
        + '.uws-tooltip{position:absolute;padding:4px 8px;background:#0e1116;color:#e6edf3;'
        + 'font:11px monospace;border:1px solid #262c36;border-radius:4px;white-space:nowrap}'
        + '.uws-hud{position:fixed;bottom:20px;left:50%;transform:translateX(-50%);display:flex;'
        + 'gap:10px;align-items:center;padding:10px 14px;background:#0e1116;color:#e6edf3;'
        + 'border:1px solid #262c36;border-radius:8px;font:12px sans-serif;pointer-events:auto}';
    }
  }

  // Boxes are absolutely positioned inside a fixed layer, so viewport
  // coordinates from getBoundingClientRect() are exactly what we need.
  function place(box, element) {
    const rect = element.getBoundingClientRect();
    box.style.display = 'block';
    box.style.left = `${rect.left}px`;
    box.style.top = `${rect.top}px`;
    box.style.width = `${rect.width}px`;
    box.style.height = `${rect.height}px`;
  }

  let hovered = null;
  let matched = [];

  function setHover(element) {
    hovered = element;
    if (!element) {
      hoverBox.style.display = 'none';
      tooltip.style.display = 'none';
      return;
    }
    place(hoverBox, element);
    showTooltip(element);
  }

  function showTooltip(element) {
    const classes = [...element.classList].slice(0, 3).map((c) => `.${c}`).join('');
    tooltip.textContent = `${element.tagName.toLowerCase()}${classes}`;
    tooltip.style.display = 'block';

    const rect = element.getBoundingClientRect();
    const above = rect.top > 28;
    tooltip.style.left = `${Math.max(4, rect.left)}px`;
    tooltip.style.top = above ? `${rect.top - 26}px` : `${rect.bottom + 6}px`;
  }

  function setMatches(elements) {
    matched = elements ?? [];
    // Reuse the pool: re-highlighting 200 cards on every scope change should
    // not churn 200 nodes.
    while (matchBoxes.length < matched.length) {
      const box = document.createElement('div');
      box.className = 'uws-box uws-box--match';
      layer.append(box);
      matchBoxes.push(box);
    }
    matchBoxes.forEach((box, i) => {
      if (i < matched.length) place(box, matched[i]);
      else box.style.display = 'none';
    });
  }

  function reposition() {
    if (hovered) place(hoverBox, hovered);
    matched.forEach((el, i) => place(matchBoxes[i], el));
  }

  function setHud({ count, selector, onUp, onDown, onConfirm, onCancel }) {
    if (!hud) {
      hud = document.createElement('div');
      hud.className = 'uws-hud';
      layer.append(hud);
    }
    hud.replaceChildren();

    const label = document.createElement('span');
    label.innerHTML = `Found <b class="uws-count">${count}</b> similar element${count === 1 ? '' : 's'}`;
    label.title = selector ?? '';
    hud.append(label);

    hud.append(
      button('⬆ Wider', onUp),
      button('⬇ Narrower', onDown),
      button(`✅ Extract ${count}`, onConfirm, true),
      button('✕', onCancel)
    );
  }

  function button(text, handler, primary = false) {
    const btn = document.createElement('button');
    btn.textContent = text;
    if (primary) btn.className = 'uws-primary';
    btn.addEventListener('click', (event) => {
      event.stopPropagation();
      handler?.();
    });
    return btn;
  }

  function unmount() {
    window.removeEventListener('scroll', reposition, true);
    window.removeEventListener('resize', reposition, true);
    host?.remove();
    host = root = layer = hoverBox = tooltip = hud = null;
    matchBoxes = [];
    matched = [];
    hovered = null;
  }

  ns.highlighter = { mount, setHover, setMatches, setHud, unmount, HOST_ID };
})();
