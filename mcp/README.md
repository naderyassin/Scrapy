# MCP server

Lets Claude drive the extension. Claude asks; **your** Chrome does the work,
with your own sessions and cookies.

```
Claude  ──stdio/MCP──▶  mcp/server.js  ──WebSocket 127.0.0.1:8900──▶  extension
```

The server holds no scraping logic and stores nothing — it is a relay. Both hops
are local; nothing is sent anywhere.

## Setup

**1. Install** (once):

```bash
npm install --prefix "mcp"
```

**2. Turn the bridge on** in the extension: popup → ⚙ → *Connect to local MCP
server* → Save. Status should read `waiting for the server`.

**3. Register the server with Claude.**

Claude Code:

```bash
claude mcp add ultimate-web-scraper -- node "C:/Users/Nader/Desktop/Code/web scraper/mcp/server.js"
```

Claude Desktop — add to `%APPDATA%\Claude\claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "ultimate-web-scraper": {
      "command": "node",
      "args": ["C:/Users/Nader/Desktop/Code/web scraper/mcp/server.js"]
    }
  }
}
```

Restart Claude. The extension's status should flip to `connected`.

## Tools

| Tool | What it does |
| --- | --- |
| `scrape_products` | Listing → each product page → folders of images + `product.json` |
| `extract_page` | Full page: text, Markdown, metadata, links, images, tables, JSON-LD |
| `extract_elements` | Every match of a CSS selector, as rows |
| `suggest_selector` | Inspect a page and propose the repeating-item selector |
| `export_results` | Write the last result as JSON / CSV / Markdown / HTML / Shopify CSV |
| `get_status` | Connection state and a summary of the last run |

Each accepts an optional `url`. Without one they act on the tab you are looking
at; with one they open a background tab and close it afterwards.

Ask for things like:

> Scrape the products from https://shop.example.com/collections/all, first 20
> only, and give me a Shopify CSV.

## Configuration

| Variable | Default | Meaning |
| --- | --- | --- |
| `UWS_BRIDGE_PORT` | `8900` | Bridge port. Must match the port in extension Settings. |
| `UWS_TIMEOUT_MS` | `300000` | Per-command timeout. Raise it for large catalogs. |

## Security

The WebSocket binds to `127.0.0.1`, so only programs on this machine can reach
it — but that is the whole trust boundary. **While the bridge is on, any local
program can tell the extension to open pages and extract from them**, using your
logged-in sessions. There is no authentication.

Leave it off when you are not using it. The toggle is in extension Settings and
defaults to off.

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| `The Chrome extension is not connected` | Turn the toggle on in Settings and Save; make sure Chrome is running. |
| Status stuck on `waiting for the server` | The server is not running, or the ports differ. |
| Reconnects every 30s | Normal. MV3 suspends idle service workers; the bridge reconnects on wake. |
| Timeouts on big catalogs | Pass `limit`, or raise `UWS_TIMEOUT_MS`. |

## Test

```bash
node mcp/test-bridge.mjs
```

Starts the server, speaks MCP over stdio, and stands in for the extension on the
WebSocket side. No Chrome required.
