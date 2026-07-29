# libs/

Third-party bundles. MV3 forbids loading scripts from a CDN, so anything here
must be vendored into the repo.

## html-to-markdown.js — bundled, no action needed

A small HTML → Markdown converter written for this project. It covers headings,
paragraphs, emphasis, code, blockquotes, lists, links, images, and tables, which
is what article and product content actually uses.

## turndown.min.js — optional upgrade

Not included. If you want Turndown's broader coverage instead, download it here
as `turndown.min.js`:

    https://unpkg.com/turndown/dist/turndown.js

then add it to the `extract` list in `background/service-worker.js`.
`content/extractor.js` prefers `TurndownService` whenever the global exists and
falls back to the bundled converter otherwise, so nothing else has to change.
