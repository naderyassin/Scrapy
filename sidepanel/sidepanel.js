// Router + glue. Each screen module exposes a render*(container, params) function.

const view = document.getElementById('view');
const navItems = document.querySelectorAll('.seg-nav__item');

let currentCleanup = null;

function navigate(screen, params = {}) {
  // Cleanup previous screen if needed
  if (currentCleanup) { currentCleanup(); currentCleanup = null; }
  const prev = view.firstElementChild;
  if (prev?._cleanup) prev._cleanup();

  switch (screen) {
    case 'menu':
      setActiveNav('menu');
      renderMenu(view);
      break;
    case 'tool':
      setActiveNav('menu');
      renderTool(view, params);
      break;
    case 'running':
      setActiveNav('menu');
      renderRunning(view, params);
      break;
    case 'done':
      setActiveNav('menu');
      renderDone(view, params);
      break;
    case 'data':
      setActiveNav('data');
      chrome.runtime.sendMessage({ type: 'OPEN_RESULTS' });
      renderMenu(view);
      break;
    default:
      renderMenu(view);
  }
}

function setActiveNav(tab) {
  navItems.forEach((item) => item.classList.toggle('is-active', item.dataset.tab === tab));
}

// Nav clicks
navItems.forEach((item) => {
  item.addEventListener('click', () => {
    navigate(item.dataset.tab);
  });
});

// Settings
document.getElementById('settings-btn').addEventListener('click', () => {
  chrome.runtime.openOptionsPage();
});

// Listen for smart-select results — the panel stays open, so we can catch this
chrome.runtime.onMessage.addListener((message) => {
  if (message.type === 'SMART_SELECT_RESULT') {
    navigate('done', { data: message.data, tool: TOOLS.find((t) => t.id === 'list') });
  }
});

// Load SVG sprite inline so <use> works in the side panel context
fetch('../icons/sprite.svg')
  .then((r) => r.text())
  .then((svg) => { document.getElementById('sprite-host').innerHTML = svg; });

// Boot
navigate('menu');
