function renderTool(container, { toolId }) {
  const tool = TOOLS.find((t) => t.id === toolId);
  if (!tool) return renderMenu(container);

  container.innerHTML = '';
  const wrap = document.createElement('div');
  wrap.className = 'fade-in';

  // State for this tool screen
  const toolState = {
    step1Value: null,
    categories: [],
    toggles: {},
    config: {},
    urls: '',
    matchCount: 0,
  };

  // Init toggle defaults
  tool.steps.forEach((step) => {
    if (step.type === 'toggles') {
      step.items.forEach((item) => { toolState.toggles[item.key] = item.default; });
    }
  });
  tool.config.forEach((c) => { toolState.config[c.key] = c.default; });

  // ── Tool bar ──
  const bar = document.createElement('div');
  bar.className = 'tool-bar';
  bar.innerHTML = `
    <div class="icon-tile" style="background: color-mix(in srgb, ${tool.color} 12%, transparent); color: ${tool.color};">
      <svg class="icon"><use href="../icons/sprite.svg#icon-${tool.icon}"/></svg>
    </div>
    <div class="tool-bar__body">
      <div class="tool-bar__name" style="color: ${tool.color}">${tool.name}</div>
      <div class="tool-bar__desc">${tool.desc}</div>
    </div>
    <div class="tool-bar__actions">
      <button class="btn btn--icon btn--ghost" title="Close" data-action="close">
        <svg class="icon"><use href="../icons/sprite.svg#icon-x"/></svg>
      </button>
    </div>
  `;
  bar.querySelector('[data-action="close"]').addEventListener('click', () => navigate('menu'));
  wrap.append(bar);

  // ── Steps ──
  tool.steps.forEach((step, i) => {
    const stepEl = document.createElement('div');
    stepEl.className = 'step';
    if (i > 0 && step.type !== 'toggles') stepEl.classList.add('step--disabled');
    stepEl.dataset.stepIndex = i;

    const head = document.createElement('div');
    head.className = 'step__head';
    head.innerHTML = `
      <span class="step__num">${i + 1}</span>
      <span class="step__title">${step.title}</span>
    `;
    stepEl.append(head);

    const body = document.createElement('div');
    body.className = 'step__body';

    if (step.type === 'radio') {
      renderRadioStep(body, step, toolState, stepEl, wrap);
    } else if (step.type === 'picker') {
      renderPickerStep(body, step, tool, toolState, stepEl, wrap);
    } else if (step.type === 'toggles') {
      renderTogglesStep(body, step, toolState);
    }

    stepEl.append(body);
    wrap.append(stepEl);
  });

  // ── Config disclosure ──
  if (tool.config.length) {
    const details = document.createElement('details');
    details.className = 'disclosure';
    const summary = document.createElement('summary');
    summary.innerHTML = 'Configuration <span style="color:var(--fg-faint); margin-left:var(--s-2); font-size:11px;">Optional</span>';
    details.append(summary);

    const discBody = document.createElement('div');
    discBody.className = 'disclosure__body';
    tool.config.forEach((c) => {
      const field = document.createElement('div');
      field.className = 'config-field';
      field.innerHTML = `
        <label>${c.label}</label>
        <div style="display:flex;align-items:center;gap:var(--s-2)">
          <input type="number" value="${c.default}" min="0" data-config="${c.key}" />
          ${c.hint ? `<span class="config-field__hint">${c.hint}</span>` : ''}
        </div>
      `;
      field.querySelector('input').addEventListener('change', (e) => {
        toolState.config[c.key] = Number(e.target.value);
      });
      discBody.append(field);
    });
    details.append(discBody);
    wrap.append(details);
  }

  // ── Action bar ──
  const actionBar = document.createElement('div');
  actionBar.className = 'action-bar';

  const startBtn = document.createElement('button');
  startBtn.className = 'btn btn--primary';
  startBtn.innerHTML = `
    <svg class="icon"><use href="../icons/sprite.svg#icon-play"/></svg>
    Start extraction
  `;
  startBtn.addEventListener('click', () => startExtraction(tool, toolState));

  const dataBtn = document.createElement('button');
  dataBtn.className = 'btn btn--icon';
  dataBtn.title = 'View data';
  dataBtn.innerHTML = `<svg class="icon"><use href="../icons/sprite.svg#icon-data"/></svg>`;
  dataBtn.addEventListener('click', () => chrome.runtime.sendMessage({ type: 'OPEN_RESULTS' }));

  actionBar.append(startBtn, dataBtn);
  wrap.append(actionBar);

  container.append(wrap);
}

function renderRadioStep(body, step, toolState, stepEl, wrap) {
  step.items.forEach((item, j) => {
    const card = document.createElement('div');
    card.className = 'radio-card';
    if (j === 0) { card.classList.add('is-active'); toolState.step1Value = item.key; }

    card.innerHTML = `
      <div class="radio-dot"></div>
      <div>
        <div style="font-size:13px;font-weight:500">${item.label}</div>
        ${item.hint ? `<div style="font-size:11px;color:var(--fg-muted)">${item.hint}</div>` : ''}
        ${item.key === 'current' ? `<div class="radio-card__url" style="font-size:11px;color:var(--fg-faint);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:260px"></div>` : ''}
      </div>
    `;

    if (item.key === 'current') {
      chrome.tabs.query({ active: true, currentWindow: true }).then(([tab]) => {
        const urlEl = card.querySelector('.radio-card__url');
        if (urlEl && tab?.url) {
          try { urlEl.textContent = new URL(tab.url).hostname + new URL(tab.url).pathname; } catch { urlEl.textContent = tab.url; }
        }
      });
    }

    card.addEventListener('click', () => {
      body.querySelectorAll('.radio-card').forEach((c) => c.classList.remove('is-active'));
      card.classList.add('is-active');
      toolState.step1Value = item.key;

      // Show/hide URL textarea
      const ta = body.querySelector('.url-input');
      if (item.key === 'urls') {
        if (!ta) {
          const textarea = document.createElement('textarea');
          textarea.className = 'url-input';
          textarea.placeholder = 'https://example.com/page/1\nhttps://example.com/page/2';
          textarea.addEventListener('input', (e) => { toolState.urls = e.target.value; });
          body.append(textarea);
        }
      } else if (ta) {
        ta.remove();
      }

      // Enable step 2
      const step2 = wrap.querySelector('[data-step-index="1"]');
      if (step2) step2.classList.remove('step--disabled');
    });

    body.append(card);
  });

  // Enable step 2 by default since first radio is selected
  setTimeout(() => {
    const step2 = wrap.querySelector('[data-step-index="1"]');
    if (step2) step2.classList.remove('step--disabled');
  });
}

function renderPickerStep(body, step, tool, toolState, stepEl, wrap) {
  const well = document.createElement('div');
  well.className = 'well';
  well.innerHTML = `
    <svg class="icon icon--lg" style="color:${tool.color}"><use href="../icons/sprite.svg#icon-scan"/></svg>
    <div class="well__title">${step.pickerLabel}</div>
    <div class="well__hint">${step.pickerHint}</div>
  `;

  const resultArea = document.createElement('div');
  resultArea.hidden = true;

  well.addEventListener('click', async () => {
    well.innerHTML = `<div class="well__title" style="color:var(--fg-muted)">Scanning…</div>`;

    if (step.action === 'DETECT_CATEGORIES') {
      try {
        const res = await chrome.runtime.sendMessage({ type: 'DETECT_CATEGORIES' });
        toolState.categories = res.categories || [];
        toolState.step1Value = 'scanned';
        renderCategoryResult(resultArea, toolState);
        resultArea.hidden = false;
        well.hidden = true;

        const step2 = wrap.querySelector('[data-step-index="1"]');
        if (step2) step2.classList.remove('step--disabled');
      } catch {
        well.innerHTML = `
          <svg class="icon icon--lg" style="color:${tool.color}"><use href="../icons/sprite.svg#icon-scan"/></svg>
          <div class="well__title">${step.pickerLabel}</div>
          <div class="well__hint">Scan failed — try again</div>
        `;
      }
    } else if (step.action === 'SMART_SELECT') {
      toolState.step1Value = 'picking';
      try {
        await chrome.runtime.sendMessage({ type: 'EXTRACT', mode: 'smart-select', options: {} });
        well.innerHTML = `
          <svg class="icon icon--lg" style="color:var(--accent)"><use href="../icons/sprite.svg#icon-scan"/></svg>
          <div class="well__title">Selecting on page…</div>
          <div class="well__hint">Click any item, then confirm</div>
        `;
      } catch {
        well.innerHTML = `
          <svg class="icon icon--lg" style="color:${tool.color}"><use href="../icons/sprite.svg#icon-scan"/></svg>
          <div class="well__title">${step.pickerLabel}</div>
          <div class="well__hint">Selection failed — try again</div>
        `;
      }
    }
  });

  body.append(well, resultArea);
}

function renderCategoryResult(container, toolState) {
  container.innerHTML = '';
  const cats = toolState.categories;

  if (!cats.length) {
    container.innerHTML = `<p style="font-size:12px;color:var(--fg-muted);padding:var(--s-2) 0">
      No category links found. Extraction will use this page.
    </p>`;
    return;
  }

  const header = document.createElement('div');
  header.className = 'cat-header';
  header.innerHTML = `
    <span>${cats.length} categories</span>
    <button class="text-link" data-action="toggle-all">Select all</button>
  `;

  const grid = document.createElement('div');
  grid.className = 'cat-grid';

  const selected = new Set(cats.map((_, i) => i));

  cats.forEach((cat, i) => {
    const chip = document.createElement('button');
    chip.className = 'chip is-active';
    chip.textContent = cat.name;
    chip.addEventListener('click', () => {
      if (selected.has(i)) { selected.delete(i); } else { selected.add(i); }
      chip.classList.toggle('is-active', selected.has(i));
    });
    grid.append(chip);
  });

  header.querySelector('[data-action="toggle-all"]').addEventListener('click', () => {
    const allSelected = selected.size === cats.length;
    grid.querySelectorAll('.chip').forEach((chip, i) => {
      if (allSelected) { selected.delete(i); chip.classList.remove('is-active'); }
      else { selected.add(i); chip.classList.add('is-active'); }
    });
  });

  // Store getter on toolState
  toolState.getSelectedCategories = () => cats.filter((_, i) => selected.has(i));

  container.append(header, grid);
}

function renderTogglesStep(body, step, toolState) {
  step.items.forEach((item) => {
    const row = document.createElement('div');
    row.className = 'toggle-row';
    row.innerHTML = `
      <div class="toggle-row__text">
        <div class="toggle-row__title">${item.label}</div>
        ${item.hint ? `<div class="toggle-row__hint">${item.hint}</div>` : ''}
      </div>
      <label class="toggle">
        <input type="checkbox" ${item.default ? 'checked' : ''} data-key="${item.key}" />
        <span class="toggle__track"></span>
      </label>
    `;
    row.querySelector('input').addEventListener('change', (e) => {
      toolState.toggles[e.target.dataset.key] = e.target.checked;
    });
    body.append(row);
  });
}

async function startExtraction(tool, toolState) {
  const send = (type, payload = {}) => chrome.runtime.sendMessage({ type, ...payload });

  if (tool.run === 'page') {
    const options = {
      text: true, links: true, images: true, tables: true, metadata: true,
      structuredData: true, forms: true, media: true,
      autoScroll: toolState.toggles.autoScroll || false,
      followPagination: toolState.toggles.followPagination || false,
    };

    navigate('running', { tool });

    try {
      let response;
      if (toolState.step1Value === 'urls') {
        const urls = toolState.urls.split('\n').map((u) => u.trim()).filter(Boolean);
        if (!urls.length) return navigate('menu');
        response = await send('BATCH_EXTRACT', { urls, options });
      } else if (options.followPagination) {
        response = await send('FOLLOW_PAGINATION', { maxPages: 5, options });
      } else {
        response = await send('EXTRACT', { mode: 'full-page', options });
      }

      if (response?.error) throw new Error(response.error);
      navigate('done', { data: response.data, tool });
    } catch (err) {
      navigate('done', { error: err.message, tool });
    }
  } else if (tool.run === 'product') {
    navigate('running', { tool });
    try {
      const selectedCategories = toolState.getSelectedCategories?.() || [];
      const { settings } = await chrome.runtime.sendMessage({ type: 'GET_SETTINGS' });
      const response = await send('PRODUCT_SCRAPE', {
        limit: Number(toolState.config.limit) || 0,
        selectedCategories,
        options: {
          followDetail: true,
          saveJson: false,
          saveCsv: true,
          downloadImages: toolState.toggles.downloadImages || false,
          autoScroll: true,
          concurrency: settings.concurrency ?? 3,
        },
      });
      if (response?.error) throw new Error(response.error);
      navigate('done', { data: response.data, tool });
    } catch (err) {
      navigate('done', { error: err.message, tool });
    }
  } else if (tool.run === 'list') {
    try {
      await send('EXTRACT', { mode: 'smart-select', options: {} });
    } catch (err) {
      navigate('done', { error: err.message, tool });
    }
  }
}
