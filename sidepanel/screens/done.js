function renderDone(container, { data, error, tool }) {
  container.innerHTML = '';

  const wrap = document.createElement('div');
  wrap.className = 'done fade-in';

  if (error) {
    wrap.innerHTML = `
      <div class="empty-state__ring" style="border-color:var(--err);color:var(--err)">
        <svg class="icon icon--lg"><use href="../icons/sprite.svg#icon-x"/></svg>
      </div>
      <div class="done__title">Extraction failed</div>
      <div class="done__stats">${escapeHtml(error)}</div>
      <div class="done__actions">
        <button class="btn btn--primary" data-action="retry">
          <svg class="icon icon--sm"><use href="../icons/sprite.svg#icon-refresh"/></svg>
          Try again
        </button>
        <button class="text-link" data-action="back">Back to tools</button>
      </div>
    `;
  } else {
    const stats = data?.stats || {};
    const count = data?.products?.length ?? stats.pages ?? data?.rows?.length ?? 0;
    const images = stats.totalImages ?? 0;
    const failed = stats.failed ?? data?.errors?.length ?? 0;

    const parts = [];
    if (images) parts.push(`${images.toLocaleString()} images`);
    if (failed) parts.push(`${failed} skipped`);

    wrap.innerHTML = `
      <div class="done__check">
        <svg class="icon icon--lg"><use href="../icons/sprite.svg#icon-check"/></svg>
      </div>
      <div class="done__title">${count.toLocaleString()} ${tool?.id === 'product' ? 'products' : 'items'}</div>
      ${parts.length ? `<div class="done__stats">${parts.join(' · ')}</div>` : ''}
      <button class="btn btn--primary" data-action="data" style="margin-top:var(--s-2)">
        <svg class="icon icon--sm"><use href="../icons/sprite.svg#icon-data"/></svg>
        View data
      </button>
      <div class="done__actions">
        <button class="text-link" data-action="retry">Run again</button>
        <button class="text-link" data-action="back">Back to tools</button>
      </div>
    `;
  }

  wrap.addEventListener('click', (e) => {
    const action = e.target.closest('[data-action]')?.dataset.action;
    if (action === 'back') navigate('menu');
    else if (action === 'retry' && tool) navigate('tool', { toolId: tool.id });
    else if (action === 'data') chrome.runtime.sendMessage({ type: 'OPEN_RESULTS' });
  });

  container.append(wrap);
}

function escapeHtml(str) {
  return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
