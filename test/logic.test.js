// Smoke test for the pure-logic modules, run outside Chrome.
const fs = require('fs');
const vm = require('vm');
const path = require('path');

const ROOT = 'C:\\Users\\Nader\\Desktop\\Code\\web scraper';
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

let failures = 0;
function check(name, actual, expected) {
  const ok = expected instanceof RegExp ? expected.test(actual) : actual === expected;
  if (!ok) {
    failures++;
    console.log(`FAIL ${name}\n  got:      ${JSON.stringify(actual)}\n  expected: ${expected}`);
  } else {
    console.log(`ok   ${name}`);
  }
}

// --- load service-worker.js with stubs so we can reach its helpers ----------
const ctx = {
  console,
  setTimeout,
  clearTimeout,
  fetch: async () => ({ ok: false }),
  // Real importScripts is variadic and loads every argument, in order.
  importScripts: (...rels) => {
    for (const rel of rels) vm.runInContext(read(path.join('background', rel)), ctx);
  },
  WebSocket: class { static OPEN = 1; },
  // Recursive no-op stub: any chrome.* path is callable and returns a promise.
  chrome: (function stub() {
    return new Proxy(function () {}, {
      get: (t, prop) => (prop === 'then' ? undefined : stub()),
      apply: () => Promise.resolve({}),
    });
  })(),
};
vm.createContext(ctx);
vm.runInContext(read('background/service-worker.js'), ctx);

// --- robots.txt ------------------------------------------------------------
const robots = `
User-agent: BadBot
Disallow: /

User-agent: *
Disallow: /private/
Disallow: /admin
Allow: /private/public/
`;
check('robots: plain path allowed', ctx.isDisallowed(robots, '/products/1'), false);
check('robots: disallowed path', ctx.isDisallowed(robots, '/private/secret'), true);
check('robots: longer allow wins', ctx.isDisallowed(robots, '/private/public/a'), false);
check('robots: other agent group ignored', ctx.isDisallowed(robots, '/'), false);
check('robots: empty file', ctx.isDisallowed('', '/anything'), false);

// --- export ----------------------------------------------------------------
const fullPage = {
  url: 'https://example.com/p',
  extractedAt: '2026-07-29T14:30:00Z',
  mode: 'full-page',
  metadata: { title: 'Hello: World', description: 'A page' },
  content: { text: 'Body text', markdown: '# Body text', html: '<p>x</p>', wordCount: 2 },
  headings: [{ level: 1, text: 'Main', children: [{ level: 2, text: 'Sub', children: [] }] }],
  links: {
    internal: [{ href: '/about', text: 'About', fullUrl: 'https://example.com/about' }],
    external: [{ href: 'https://other.com', text: 'Partner', rel: 'nofollow' }],
    anchors: [], other: [], totalCount: 2,
  },
  images: [{ src: 'https://example.com/i.jpg', alt: 'Pic', width: 8, height: 6, lazySrc: null }],
  tables: [{ index: 0, headers: ['Name', 'Price'], rows: [{ Name: 'A, Inc', Price: '=1+1' }] }],
  stats: { totalLinks: 2, totalImages: 1, totalTables: 1, extractionTimeMs: 12 },
};

const csv = ctx.formatOutput(fullPage, 'csv');
check('csv: quotes a comma cell', csv, /"A, Inc"/);
check('csv: neutralises formula', csv, /'=1\+1/);
check('csv: has BOM', csv.charCodeAt(0), 0xfeff);

const md = ctx.formatOutput(fullPage, 'markdown');
check('md: frontmatter', md, /^---\nurl: https:\/\/example\.com\/p/);
check('md: quotes colon value', md, /title: "Hello: World"/);
check('md: link list', md, /- \[About\]\(https:\/\/example\.com\/about\)/);
check('md: table', md, /\| Name \| Price \|/);

const smart = {
  url: 'https://shop.com', extractedAt: 'now', mode: 'smart-select', selector: '.card',
  metadata: { title: 'Shop' },
  rows: [
    { index: 0, text: 'A', fields: { title: 'Widget', price: '$9' }, links: [{ href: 'https://shop.com/a', text: 'A' }], images: [] },
    { index: 1, text: 'B', fields: { title: 'Gadget', price: '$19' }, links: [], images: [] },
  ],
  stats: { totalRows: 2 },
};
const smartCsv = ctx.formatOutput(smart, 'csv');
check('csv: smart-select headers from fields', smartCsv.split('\r\n')[0], /title,price/);
check('csv: smart-select row count', smartCsv.trim().split('\r\n').length, 3);

const html = ctx.formatOutput(fullPage, 'html');
check('html: escapes title', html, /<title>Hello: World<\/title>/);
check('html: renders outline', html, /<li>Main<ul class="outline"><li>Sub<\/li>/);
check('html: no raw script injection', ctx.formatOutput(
  { ...fullPage, metadata: { title: '<script>alert(1)</script>' } }, 'html'
), /&lt;script&gt;/);

const batch = {
  url: 'https://a.com', extractedAt: 'now', mode: 'batch',
  pages: [fullPage, { ...fullPage, url: 'https://example.com/p2' }],
  errors: [{ url: 'https://b.com', error: 'boom' }],
  rows: [], stats: { pages: 2, failed: 1 },
};
const batchMd = ctx.formatOutput(batch, 'markdown');
check('md: batch includes both pages', batchMd, /url: https:\/\/example\.com\/p2/);
check('md: batch has no ambiguous rule', batchMd.includes('---\n\n---\nurl'), false);
check('json: round-trips', JSON.parse(ctx.formatOutput(fullPage, 'json')).stats.totalLinks, 2);
check('empty data', ctx.formatOutput(null, 'csv'), '');

console.log(failures ? `\n${failures} FAILED` : '\nAll passed');
process.exit(failures ? 1 : 0);
