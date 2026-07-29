// End-to-end check: start the MCP server, speak MCP to it over stdio, and
// stand in for the Chrome extension on the WebSocket side.
import { spawn } from 'node:child_process';
import { WebSocket } from 'ws';

const SERVER = 'C:\\Users\\Nader\\Desktop\\Code\\web scraper\\mcp\\server.js';
let failures = 0;

function check(name, ok, detail = '') {
  if (ok) console.log(`ok   ${name}`);
  else { failures++; console.log(`FAIL ${name} ${detail}`); }
}

const proc = spawn('node', [SERVER], { stdio: ['pipe', 'pipe', 'pipe'] });
proc.stderr.on('data', (d) => process.stdout.write(`     [stderr] ${d}`));

let buffer = '';
const waiters = new Map();
proc.stdout.on('data', (chunk) => {
  buffer += chunk.toString();
  let i;
  while ((i = buffer.indexOf('\n')) >= 0) {
    const line = buffer.slice(0, i).trim();
    buffer = buffer.slice(i + 1);
    if (!line) continue;
    const msg = JSON.parse(line);
    waiters.get(msg.id)?.(msg);
    waiters.delete(msg.id);
  }
});

let id = 0;
function rpc(method, params = {}) {
  const reqId = ++id;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timeout on ${method}`)), 15000);
    waiters.set(reqId, (msg) => { clearTimeout(timer); resolve(msg); });
    proc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: reqId, method, params })}\n`);
  });
}

const init = await rpc('initialize', {
  protocolVersion: '2024-11-05',
  capabilities: {},
  clientInfo: { name: 'test', version: '1.0.0' },
});
check('initialize', init.result?.serverInfo?.name === 'ultimate-web-scraper', JSON.stringify(init.result?.serverInfo));
proc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);

const tools = await rpc('tools/list');
const names = (tools.result?.tools ?? []).map((t) => t.name).sort();
check('tools/list', names.length === 6, names.join(','));
check('has scrape_products', names.includes('scrape_products'));
check('has extract_page', names.includes('extract_page'));
check('has suggest_selector', names.includes('suggest_selector'));

const schema = tools.result.tools.find((t) => t.name === 'scrape_products').inputSchema;
check('scrape_products schema', Boolean(schema.properties.limit && schema.properties.url), JSON.stringify(Object.keys(schema.properties)));

// No extension attached yet: the error must say so rather than hang.
const noExt = await rpc('tools/call', { name: 'get_status', arguments: {} });
check('status without extension', JSON.stringify(noExt.result).includes('not connected'), JSON.stringify(noExt.result).slice(0, 120));

// Now pretend to be the extension.
const ws = new WebSocket('ws://127.0.0.1:8900');
await new Promise((resolve, reject) => {
  ws.once('open', resolve);
  ws.once('error', reject);
});
check('extension can connect', true);

ws.on('message', (raw) => {
  const req = JSON.parse(raw.toString());
  if (req.ping) return;
  const replies = {
    get_status: { historyCount: 3, lastResult: { url: 'https://shop.test', mode: 'products' } },
    scrape_products: {
      url: 'https://shop.test',
      mode: 'products',
      folder: 'scrape/shop.test',
      products: [{ name: 'Widget', price: '$29' }],
      stats: { found: 1, scraped: 1, images: 4 },
    },
    extract_page: { url: 'https://shop.test', stats: { totalLinks: 12, totalImages: 5 } },
  };
  ws.send(JSON.stringify({ id: req.id, result: replies[req.command] ?? { echoed: req.command, params: req.params } }));
});

const status = await rpc('tools/call', { name: 'get_status', arguments: {} });
check('status with extension', JSON.stringify(status.result).includes('Extension connected'));

const scrape = await rpc('tools/call', { name: 'scrape_products', arguments: { url: 'https://shop.test', limit: 5 } });
const text = scrape.result.content.map((c) => c.text).join('\n');
check('scrape_products relays', text.includes('Scraped 1 of 1 products, saved 4 images'), text.slice(0, 160));
check('scrape_products returns data', text.includes('"name": "Widget"'));

const extract = await rpc('tools/call', { name: 'extract_page', arguments: {} });
check('extract_page relays', extract.result.content[0].text.includes('12 links, 5 images'));

// Params must survive the hop with defaults applied.
const elements = await rpc('tools/call', { name: 'extract_elements', arguments: { selector: '.card' } });
check('extract_elements passes selector', elements.result.content.at(-1).text.includes('"selector": ".card"'));

ws.close();
proc.kill();
console.log(failures ? `\n${failures} FAILED` : '\nAll passed');
process.exit(failures ? 1 : 0);
