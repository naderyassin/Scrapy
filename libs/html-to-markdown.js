// Minimal HTML → Markdown converter, so Markdown export works out of the box
// without vendoring Turndown. Handles the block and inline elements that show
// up in article content; anything unknown falls through to its children.
//
// If libs/turndown.min.js is present, extractor.js prefers it over this.

(() => {
  const ns = (window.__uws ??= {});
  if (ns.htmlToMarkdown) return;

  const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'SVG', 'CANVAS', 'IFRAME']);

  function htmlToMarkdown(root) {
    return collapse(walk(root, { listDepth: 0 }));
  }

  function walk(node, ctx) {
    if (node.nodeType === Node.TEXT_NODE) {
      return node.textContent.replace(/\s+/g, ' ');
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return '';
    if (SKIP.has(node.tagName)) return '';
    if (node.id === '__uws_highlight_host__') return '';

    const children = () => [...node.childNodes].map((child) => walk(child, ctx)).join('');
    const tag = node.tagName;

    switch (tag) {
      case 'H1': case 'H2': case 'H3': case 'H4': case 'H5': case 'H6':
        return `\n\n${'#'.repeat(Number(tag[1]))} ${inline(children())}\n\n`;

      case 'P':
        return `\n\n${children()}\n\n`;

      case 'BR':
        return '  \n';

      case 'HR':
        return '\n\n---\n\n';

      case 'STRONG': case 'B': {
        const text = inline(children());
        return text ? `**${text}**` : '';
      }

      case 'EM': case 'I': {
        const text = inline(children());
        return text ? `*${text}*` : '';
      }

      case 'DEL': case 'S': {
        const text = inline(children());
        return text ? `~~${text}~~` : '';
      }

      case 'CODE':
        // A <code> inside <pre> is handled by the PRE branch.
        return node.closest('pre') ? children() : `\`${inline(children())}\``;

      case 'PRE': {
        const lang = node.querySelector('code')?.className.match(/language-([\w-]+)/)?.[1] ?? '';
        return `\n\n\`\`\`${lang}\n${node.textContent.replace(/\n$/, '')}\n\`\`\`\n\n`;
      }

      case 'BLOCKQUOTE':
        return `\n\n${children().trim().split('\n').map((l) => `> ${l}`).join('\n')}\n\n`;

      case 'A': {
        const text = inline(children());
        const href = node.getAttribute('href');
        if (!text) return '';
        if (!href || href.startsWith('javascript:')) return text;
        return `[${text}](${ns.dom?.absoluteUrl(href) ?? href})`;
      }

      case 'IMG': {
        const src = node.currentSrc || node.getAttribute('src');
        return src ? `![${node.alt ?? ''}](${src})` : '';
      }

      case 'UL': case 'OL': {
        const depth = ctx.listDepth;
        ctx.listDepth += 1;
        const items = [...node.children]
          .filter((li) => li.tagName === 'LI')
          .map((li, i) => {
            const marker = tag === 'OL' ? `${i + 1}.` : '-';
            const body = walk(li, ctx).trim().replace(/\n/g, `\n${'  '.repeat(depth + 1)}`);
            return `${'  '.repeat(depth)}${marker} ${body}`;
          });
        ctx.listDepth -= 1;
        return `\n\n${items.join('\n')}\n\n`;
      }

      case 'LI':
        return children();

      case 'TABLE':
        return `\n\n${tableToMarkdown(node)}\n\n`;

      case 'DIV': case 'SECTION': case 'ARTICLE': case 'MAIN':
      case 'HEADER': case 'FOOTER': case 'ASIDE': case 'NAV':
      case 'FIGURE': case 'FIGCAPTION': case 'DL': case 'DD': case 'DT':
        return `\n${children()}\n`;

      default:
        return children();
    }
  }

  function tableToMarkdown(table) {
    const rows = [...table.rows].map((row) =>
      [...row.cells].map((cell) => cell.innerText.replace(/\s+/g, ' ').trim().replace(/\|/g, '\\|'))
    );
    if (!rows.length) return '';

    const width = Math.max(...rows.map((r) => r.length));
    const pad = (r) => [...r, ...Array(width - r.length).fill('')];
    const [head, ...body] = rows;

    return [
      `| ${pad(head).join(' | ')} |`,
      `| ${Array(width).fill('---').join(' | ')} |`,
      ...body.map((r) => `| ${pad(r).join(' | ')} |`),
    ].join('\n');
  }

  function inline(text) {
    return text.replace(/\s+/g, ' ').trim();
  }

  function collapse(markdown) {
    return markdown
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .replace(/^\s+|\s+$/g, '');
  }

  ns.htmlToMarkdown = htmlToMarkdown;
})();
