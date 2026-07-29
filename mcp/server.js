// Local MCP server for the Ultimate Web Scraper extension.
//
//   Claude  ──stdio/MCP──▶  this server  ──WebSocket──▶  Chrome extension
//
// The extension does the actual work, in your own browser, with your own
// sessions. This server is only a relay: it owns no scraping logic, stores
// nothing, and talks to nothing but localhost.

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { WebSocketServer } from 'ws';
import { z } from 'zod';

const PORT = Number(process.env.UWS_BRIDGE_PORT ?? 8900);
const REQUEST_TIMEOUT_MS = Number(process.env.UWS_TIMEOUT_MS ?? 300000);

// ---------------------------------------------------------------- bridge

let socket = null;
let nextId = 1;
const pending = new Map();

// Bound to loopback only: nothing outside this machine can reach the bridge.
const wss = new WebSocketServer({ port: PORT, host: '127.0.0.1' });

wss.on('connection', (ws) => {
  // One browser at a time; a fresh connection replaces a stale one.
  socket?.close();
  socket = ws;
  log(`extension connected on :${PORT}`);

  ws.on('message', (raw) => {
    let message;
    try {
      message = JSON.parse(raw.toString());
    } catch {
      return;
    }
    const waiter = pending.get(message.id);
    if (!waiter) return;
    pending.delete(message.id);
    clearTimeout(waiter.timer);
    if (message.error) waiter.reject(new Error(message.error));
    else waiter.resolve(message.result);
  });

  ws.on('close', () => {
    if (socket === ws) socket = null;
    log('extension disconnected');
  });
  ws.on('error', (error) => log(`socket error: ${error.message}`));
});

wss.on('error', (error) => {
  log(`bridge failed to start on :${PORT} — ${error.message}`);
});

function call(command, params = {}) {
  if (!socket || socket.readyState !== socket.OPEN) {
    return Promise.reject(new Error(
      `The Chrome extension is not connected. Open the extension's Settings page and turn on "Connect to local MCP server", and make sure Chrome is running.`
    ));
  }

  const id = nextId++;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`Timed out after ${REQUEST_TIMEOUT_MS / 1000}s. Large catalogs can exceed this — raise UWS_TIMEOUT_MS or pass a smaller limit.`));
    }, REQUEST_TIMEOUT_MS);

    pending.set(id, { resolve, reject, timer });
    socket.send(JSON.stringify({ id, command, params }));
  });
}

// stdout is the MCP channel; anything human-readable has to go to stderr.
function log(message) {
  process.stderr.write(`[uws-mcp] ${message}\n`);
}

// ---------------------------------------------------------------- tools

const server = new McpServer({ name: 'ultimate-web-scraper', version: '1.0.0' });

function asResult(data, summary) {
  return {
    content: [
      ...(summary ? [{ type: 'text', text: summary }] : []),
      { type: 'text', text: JSON.stringify(data, null, 2) },
    ],
  };
}

server.registerTool(
  'extract_page',
  {
    title: 'Extract a page',
    description:
      'Extract the full contents of a web page: text, Markdown, metadata, links, images, tables, JSON-LD, forms. '
      + 'Give a url to open it in a new tab, or omit url to use the tab the user is looking at.',
    inputSchema: {
      url: z.string().url().optional().describe('Page to extract. Defaults to the active tab.'),
      autoScroll: z.boolean().optional().describe('Scroll to the bottom first, for lazy-loaded pages.'),
      includeStructuredData: z.boolean().optional(),
      includeForms: z.boolean().optional(),
    },
  },
  async ({ url, autoScroll, includeStructuredData, includeForms }) => {
    const data = await call('extract_page', {
      url,
      options: {
        autoScroll: autoScroll ?? false,
        structuredData: includeStructuredData ?? true,
        forms: includeForms ?? false,
      },
    });
    return asResult(data, `Extracted ${data.url} — ${data.stats?.totalLinks ?? 0} links, ${data.stats?.totalImages ?? 0} images.`);
  }
);

server.registerTool(
  'scrape_products',
  {
    title: 'Scrape a product catalog',
    description:
      'Find the products on a shop listing page, open each product page for its full details and gallery, and save '
      + 'every product into its own folder under Downloads (images + product.json). Returns the catalog as data. '
      + 'This opens real browser tabs, so it is slow — set limit while testing.',
    inputSchema: {
      url: z.string().url().optional().describe('Listing page. Defaults to the active tab.'),
      limit: z.number().int().min(0).max(5000).optional().describe('Max products. 0 = all. Default 0.'),
      followDetail: z.boolean().optional().describe('Open each product page for the full gallery. Default true.'),
      downloadImages: z.boolean().optional().describe('Save images to disk. Default true.'),
      maxPages: z.number().int().min(1).max(200).optional().describe('Follow this many pagination pages.'),
    },
  },
  async ({ url, limit, followDetail, downloadImages, maxPages }) => {
    const data = await call('scrape_products', {
      url,
      limit: limit ?? 0,
      maxPages: maxPages ?? 1,
      options: {
        followDetail: followDetail ?? true,
        downloadImages: downloadImages ?? true,
        autoScroll: true,
      },
    });
    const stats = data.stats ?? {};
    return asResult(
      data,
      `Scraped ${stats.scraped ?? 0} of ${stats.found ?? 0} products, saved ${stats.images ?? 0} images to Downloads/${data.folder}.`
    );
  }
);

server.registerTool(
  'extract_elements',
  {
    title: 'Extract repeated elements',
    description:
      'Extract every element matching a CSS selector as structured rows. Use this when you already know the '
      + 'selector for the repeating item (a card, a row, a listing entry).',
    inputSchema: {
      selector: z.string().describe('CSS selector for the repeating element, e.g. ".product-card"'),
      url: z.string().url().optional().describe('Page to run against. Defaults to the active tab.'),
      autoScroll: z.boolean().optional(),
    },
  },
  async ({ selector, url, autoScroll }) => {
    const data = await call('extract_elements', { selector, url, options: { autoScroll: autoScroll ?? false } });
    return asResult(data, `Matched ${data.rows?.length ?? 0} elements for \`${selector}\`.`);
  }
);

server.registerTool(
  'suggest_selector',
  {
    title: 'Suggest a selector',
    description:
      'Inspect a page and suggest the CSS selector for its repeating items, with a sample of what each one contains. '
      + 'Use this before extract_elements when the page structure is unknown.',
    inputSchema: {
      url: z.string().url().optional(),
    },
  },
  async ({ url }) => {
    const data = await call('suggest_selector', { url });
    return asResult(data, data.selector ? `Suggested \`${data.selector}\` — ${data.count} matches.` : 'No repeating structure found.');
  }
);

server.registerTool(
  'export_results',
  {
    title: 'Export the last result',
    description:
      'Write the most recent extraction to a file in Downloads, in the requested format. '
      + 'shopify is the Shopify product-import CSV.',
    inputSchema: {
      format: z.enum(['json', 'csv', 'markdown', 'html', 'shopify']),
    },
  },
  async ({ format }) => {
    const data = await call('export_results', { format });
    return asResult(data, `Wrote ${data.filename}.`);
  }
);

server.registerTool(
  'get_status',
  {
    title: 'Scraper status',
    description: 'Whether the browser extension is connected, plus a summary of the last extraction.',
    inputSchema: {},
  },
  async () => {
    if (!socket || socket.readyState !== socket.OPEN) {
      return asResult({ connected: false }, 'The Chrome extension is not connected.');
    }
    const data = await call('get_status');
    return asResult({ connected: true, ...data }, 'Extension connected.');
  }
);

// ---------------------------------------------------------------- start

const transport = new StdioServerTransport();
await server.connect(transport);
log(`ready — waiting for the extension on ws://127.0.0.1:${PORT}`);

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    wss.close();
    process.exit(0);
  });
}
