// Output formatters. Loaded as a classic script in both the popup and the
// service worker, so it defines globals rather than ES module exports.

function formatOutput(data, format) {
  if (!data) return '';
  switch (format) {
    case 'csv': return toCsv(data);
    case 'googlesheets': return toGoogleSheets(data);
    case 'markdown': return toMarkdown(data);
    case 'html': return toHtmlReport(data);
    case 'raw': return data.content?.text ?? JSON.stringify(data, null, 2);
    case 'json':
    default: return JSON.stringify(data, null, 2);
  }
}

// ---------------------------------------------------------------- CSV

// CSV targets the tabular parts of a result: smart-select rows first, then the
// first table, then links as a fallback. A whole page dump is not a table.
function tabularRows(data) {
  if (data.rows?.length) {
    return data.rows.map(({ links, images, fields, ...rest }) => ({
      ...rest,
      ...(fields ?? {}),
      links: links?.map((l) => l.href).join(' | '),
      images: images?.map((i) => i.src).join(' | '),
    }));
  }
  if (data.pages?.length) return data.pages.map((p) => ({ url: p.url, ...p.metadata, ...p.stats }));
  if (data.tables?.[0]?.rows?.length) return data.tables[0].rows;
  return flattenLinks(data.links);
}

function toCsv(data) {
  const rows = tabularRows(data);
  if (!rows.length) return '';

  const objects = rows.map((row) => (Array.isArray(row)
    ? Object.fromEntries(row.map((cell, i) => [`col${i + 1}`, cell]))
    : flatten(row)));

  const headers = [...new Set(objects.flatMap(Object.keys))];
  const lines = [headers.map(csvCell).join(',')];
  for (const obj of objects) lines.push(headers.map((h) => csvCell(obj[h])).join(','));
  // Excel needs the BOM to read UTF-8 without mangling non-Latin text.
  return `﻿${lines.join('\r\n')}`;
}

function flattenLinks(links) {
  if (!links) return [];
  return [
    ...(links.internal ?? []).map((l) => ({ ...l, type: 'internal' })),
    ...(links.external ?? []).map((l) => ({ ...l, type: 'external' })),
  ];
}

function flatten(value, prefix = '', out = {}) {
  if (value === null || typeof value !== 'object') {
    out[prefix || 'value'] = value;
    return out;
  }
  for (const [key, val] of Object.entries(value)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (val !== null && typeof val === 'object' && !Array.isArray(val)) {
      flatten(val, path, out);
    } else {
      out[path] = Array.isArray(val) ? val.join(' | ') : val;
    }
  }
  return out;
}

function csvCell(value) {
  if (value === null || value === undefined) return '';
  const str = String(value);
  // A leading =, +, - or @ turns a cell into a formula in Excel — neutralise it.
  const safe = /^[=+\-@]/.test(str) ? `'${str}` : str;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

function toGoogleSheets(data) {
  const rows = tabularRows(data);
  if (!rows.length) return '';

  const objects = rows.map((row) => (Array.isArray(row)
    ? Object.fromEntries(row.map((cell, i) => [`col${i + 1}`, cell]))
    : flatten(row)));

  const headers = [...new Set(objects.flatMap(Object.keys))];
  const lines = [headers.join('\t')];
  for (const obj of objects) {
    lines.push(headers.map((h) => String(obj[h] ?? '').replace(/\t|\r?\n/g, ' ')).join('\t'));
  }
  return lines.join('\n');
}

// ---------------------------------------------------------------- Markdown

function toMarkdown(data) {
  // Each page already opens with its own `---` frontmatter block, which reads
  // as the page break; an extra `---` rule would collide with it.
  if (data.mode === 'batch') {
    return (data.pages ?? []).map(toMarkdown).join('\n\n');
  }

  const out = ['---', `url: ${data.url}`, `extractedAt: ${data.extractedAt}`];
  for (const [key, value] of Object.entries(data.metadata ?? {})) {
    if (value) out.push(`${key}: ${yamlScalar(value)}`);
  }
  out.push('---', '');

  if (data.mode === 'smart-select') {
    out.push(`> Selector: \`${data.selector}\` — ${data.rows.length} rows`, '');
    out.push(markdownTable({ rows: tabularRows(data) }), '');
    return out.join('\n');
  }

  if (data.content?.markdown || data.content?.text) {
    out.push(data.content.markdown ?? data.content.text, '');
  }

  if (data.links?.totalCount) {
    out.push('## Links', '');
    for (const link of [...(data.links.internal ?? []), ...(data.links.external ?? [])]) {
      out.push(`- [${link.text || link.href}](${link.fullUrl ?? link.href})`);
    }
    out.push('');
  }

  if (data.images?.length) {
    out.push('## Images', '');
    for (const img of data.images) out.push(`![${img.alt ?? ''}](${img.src})`);
    out.push('');
  }

  for (const table of data.tables ?? []) {
    out.push(`## Table ${table.index + 1}`, '', markdownTable(table), '');
  }

  return out.join('\n');
}

function markdownTable(table) {
  const rows = table.rows ?? [];
  const headers = table.headers?.length
    ? table.headers
    : [...new Set(rows.flatMap((r) => (Array.isArray(r) ? [] : Object.keys(r))))];
  if (!headers.length || !rows.length) return '';

  const lines = [
    `| ${headers.join(' | ')} |`,
    `| ${headers.map(() => '---').join(' | ')} |`,
  ];
  for (const row of rows) {
    const cells = Array.isArray(row) ? row : headers.map((h) => row[h] ?? '');
    lines.push(`| ${cells.map((c) => String(c ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ')).join(' | ')} |`);
  }
  return lines.join('\n');
}

function yamlScalar(value) {
  const str = String(value);
  return /[:#\n]/.test(str) ? JSON.stringify(str) : str;
}

// ---------------------------------------------------------------- HTML report

function toHtmlReport(data) {
  const title = data.metadata?.title ?? data.url ?? 'Extraction report';
  const sections = [];

  sections.push(section('Overview', `
    <dl class="grid">
      ${Object.entries({ url: data.url, mode: data.mode, extractedAt: data.extractedAt, ...data.stats })
        .filter(([, v]) => v !== undefined && v !== null)
        .map(([k, v]) => `<dt>${escapeHtml(k)}</dt><dd>${escapeHtml(v)}</dd>`).join('')}
    </dl>`));

  if (data.metadata) {
    sections.push(section('Metadata', `
      <dl class="grid">
        ${Object.entries(data.metadata).filter(([, v]) => v)
          .map(([k, v]) => `<dt>${escapeHtml(k)}</dt><dd>${escapeHtml(v)}</dd>`).join('')}
      </dl>`));
  }

  if (data.headings?.length) {
    sections.push(section('Outline', `<ul class="outline">${headingList(data.headings)}</ul>`));
  }

  const rows = tabularRows(data);
  if (rows.length) sections.push(section(`Rows (${rows.length})`, htmlTable(rows)));

  if (data.images?.length) {
    sections.push(section(`Images (${data.images.length})`, `
      <div class="thumbs">${data.images.slice(0, 60).map((img) =>
        `<figure><img src="${escapeHtml(img.src)}" alt="${escapeHtml(img.alt ?? '')}" loading="lazy"><figcaption>${escapeHtml(img.alt ?? '')}</figcaption></figure>`
      ).join('')}</div>`));
  }

  if (data.content?.text) {
    sections.push(section('Text', `<pre class="text">${escapeHtml(data.content.text)}</pre>`));
  }

  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
  :root{color-scheme:dark;--bg:#0e1116;--elev:#161b22;--border:#262c36;--fg:#e6edf3;--dim:#8b949e;--accent:#22d3ee}
  *{box-sizing:border-box}
  body{margin:0;padding:32px;background:var(--bg);color:var(--fg);font:15px/1.6 system-ui,sans-serif}
  main{max-width:960px;margin:0 auto}
  h1{font-size:22px;margin:0 0 4px}
  .src{color:var(--dim);font-size:13px;word-break:break-all;margin-bottom:28px}
  section{margin-bottom:28px;padding:18px;background:var(--elev);border:1px solid var(--border);border-radius:10px}
  h2{margin:0 0 12px;font-size:13px;text-transform:uppercase;letter-spacing:.8px;color:var(--accent)}
  dl.grid{display:grid;grid-template-columns:180px 1fr;gap:6px 16px;margin:0;font-size:13px}
  dt{color:var(--dim)}
  dd{margin:0;word-break:break-word}
  .scroll{overflow-x:auto}
  table{border-collapse:collapse;width:100%;font-size:13px}
  th,td{padding:7px 10px;border-bottom:1px solid var(--border);text-align:left;vertical-align:top}
  th{color:var(--dim);font-weight:600;white-space:nowrap}
  .outline{list-style:none;padding-left:16px;font-size:14px}
  .thumbs{display:grid;grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:12px}
  .thumbs img{width:100%;height:110px;object-fit:cover;border-radius:6px;background:#000}
  figure{margin:0}
  figcaption{font-size:11px;color:var(--dim);margin-top:4px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  pre.text{white-space:pre-wrap;word-break:break-word;font:12px/1.6 ui-monospace,monospace;color:var(--dim);max-height:520px;overflow:auto;margin:0}
</style></head>
<body><main>
<h1>${escapeHtml(title)}</h1>
<div class="src">${escapeHtml(data.url ?? '')}</div>
${sections.join('\n')}
</main></body></html>`;
}

function section(title, body) {
  return `<section><h2>${escapeHtml(title)}</h2>${body}</section>`;
}

function headingList(nodes) {
  return nodes.map((n) =>
    `<li>${escapeHtml(n.text)}${n.children?.length ? `<ul class="outline">${headingList(n.children)}</ul>` : ''}</li>`
  ).join('');
}

function htmlTable(rows) {
  const objects = rows.map((r) => (Array.isArray(r)
    ? Object.fromEntries(r.map((c, i) => [`col${i + 1}`, c]))
    : flatten(r)));
  const headers = [...new Set(objects.flatMap(Object.keys))];

  return `<div class="scroll"><table><thead><tr>${
    headers.map((h) => `<th>${escapeHtml(h)}</th>`).join('')
  }</tr></thead><tbody>${
    objects.slice(0, 500).map((obj) =>
      `<tr>${headers.map((h) => `<td>${escapeHtml(obj[h] ?? '')}</td>`).join('')}</tr>`
    ).join('')
  }</tbody></table></div>`;
}

function escapeHtml(str) {
  return String(str ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}
