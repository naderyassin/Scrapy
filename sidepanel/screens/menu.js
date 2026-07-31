function renderMenu(container) {
  container.innerHTML = '';

  const section = document.createElement('section');
  section.className = 'fade-in';

  // Tools label
  const lbl = document.createElement('div');
  lbl.className = 'label';
  lbl.textContent = 'Tools';
  lbl.style.marginBottom = 'var(--s-3)';
  section.append(lbl);

  // Tool cards
  const cards = document.createElement('div');
  cards.className = 'tool-cards';

  TOOLS.forEach((tool, i) => {
    const card = document.createElement('div');
    card.className = 'card card--interactive tool-card';
    card.style.animationDelay = `${i * 40}ms`;
    card.classList.add('fade-in');

    card.innerHTML = `
      <div class="icon-tile" style="background: color-mix(in srgb, ${tool.color} 12%, transparent); color: ${tool.color};">
        <svg class="icon"><use href="../icons/sprite.svg#icon-${tool.icon}"/></svg>
      </div>
      <div class="tool-card__body">
        <div class="tool-card__name" style="color: ${tool.color}">${tool.name}</div>
        <div class="tool-card__desc">${tool.desc}</div>
        <div class="tool-card__rule" style="background: ${tool.color}"></div>
      </div>
    `;

    card.addEventListener('click', () => {
      navigate('tool', { toolId: tool.id });
    });

    cards.append(card);
  });

  section.append(cards);

  // Recent extractions
  renderRecent(section);

  container.append(section);
}

async function renderRecent(parent) {
  const { history = [] } = await chrome.storage.local.get('history');
  if (!history.length) return;

  const lbl = document.createElement('div');
  lbl.className = 'label';
  lbl.textContent = 'Recent';
  lbl.style.marginTop = 'var(--s-6)';
  lbl.style.marginBottom = 'var(--s-2)';
  parent.append(lbl);

  const list = document.createElement('ul');
  list.className = 'recent-list';

  history.slice(0, 5).forEach((entry) => {
    const li = document.createElement('li');
    li.className = 'recent-row';

    const label = document.createElement('span');
    label.className = 'recent-row__label';
    label.textContent = entry.title || entry.url;
    label.title = entry.url;

    const meta = document.createElement('span');
    meta.className = 'recent-row__meta';
    meta.textContent = relativeTime(entry.extractedAt);

    li.append(label, meta);
    li.addEventListener('click', () => {
      chrome.runtime.sendMessage({ type: 'OPEN_RESULTS' });
    });
    list.append(li);
  });

  parent.append(list);
}

function relativeTime(iso) {
  if (!iso) return '';
  const diffMin = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (diffMin < 1) return 'just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.round(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return `${Math.round(diffHr / 24)}d ago`;
}
