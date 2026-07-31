function renderRunning(container, { tool }) {
  container.innerHTML = '';

  const wrap = document.createElement('div');
  wrap.className = 'running fade-in';

  wrap.innerHTML = `
    <div class="running__pct" id="run-pct">0%</div>
    <div class="bar-track" style="width:80%">
      <div class="bar-fill" id="run-bar"></div>
    </div>
    <div class="running__label" id="run-label">Starting…</div>
    <div class="running__current" id="run-current" hidden>
      <div class="running__current-name" id="run-name">—</div>
      <div class="running__current-cat" id="run-cat"></div>
    </div>
    <div class="running__errors" id="run-errors" hidden></div>
    <div class="running__controls">
      <button class="btn" id="run-pause">
        <svg class="icon icon--sm"><use href="../icons/sprite.svg#icon-pause"/></svg>
        Pause
      </button>
      <button class="btn btn--danger" id="run-cancel">
        <svg class="icon icon--sm"><use href="../icons/sprite.svg#icon-x"/></svg>
        Cancel
      </button>
    </div>
  `;

  const pct = wrap.querySelector('#run-pct');
  const bar = wrap.querySelector('#run-bar');
  const label = wrap.querySelector('#run-label');
  const current = wrap.querySelector('#run-current');
  const name = wrap.querySelector('#run-name');
  const cat = wrap.querySelector('#run-cat');
  const errBox = wrap.querySelector('#run-errors');
  const pauseBtn = wrap.querySelector('#run-pause');
  const cancelBtn = wrap.querySelector('#run-cancel');

  let paused = false;

  function onProgress(message) {
    if (message.type !== 'PROGRESS') return;
    const p = message.total ? Math.round((message.done / message.total) * 100) : 0;
    pct.textContent = `${p}%`;
    bar.style.width = `${p}%`;
    label.textContent = `${message.done ?? 0} of ${message.total ?? '?'}`;

    if (message.currentProduct || message.currentCategory) {
      current.hidden = false;
      if (message.currentProduct) name.textContent = message.currentProduct;
      if (message.currentCategory) cat.textContent = message.currentCategory;
    }

    if (message.errors?.length) {
      errBox.hidden = false;
      errBox.innerHTML = `
        <details class="disclosure">
          <summary style="color:var(--warn)">${message.errors.length} skipped</summary>
          <div class="disclosure__body" style="font-size:11px;color:var(--fg-faint)">
            ${message.errors.map((e) => `<div>${e.name || e.url}: ${e.error}</div>`).join('')}
          </div>
        </details>
      `;
    }
  }

  chrome.runtime.onMessage.addListener(onProgress);

  // Cleanup when leaving this screen
  wrap._cleanup = () => chrome.runtime.onMessage.removeListener(onProgress);

  pauseBtn.addEventListener('click', () => {
    paused = !paused;
    chrome.runtime.sendMessage({ type: paused ? 'PAUSE_SCRAPE' : 'RESUME_SCRAPE' });
    pauseBtn.innerHTML = paused
      ? `<svg class="icon icon--sm"><use href="../icons/sprite.svg#icon-play"/></svg> Resume`
      : `<svg class="icon icon--sm"><use href="../icons/sprite.svg#icon-pause"/></svg> Pause`;
  });

  cancelBtn.addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: 'CANCEL_SCRAPE' });
    navigate('menu');
  });

  container.append(wrap);
}
