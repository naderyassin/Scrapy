const TOOLS = [
  {
    id: 'page',
    name: 'Page Extractor',
    desc: 'Extract text, links, images, and tables',
    color: 'var(--tool-page)',
    icon: 'page',
    steps: [
      {
        title: 'Pages',
        type: 'radio',
        items: [
          { key: 'current', label: 'This page', hint: null },
          { key: 'urls', label: 'A list of URLs', hint: 'One per line' },
        ],
      },
      {
        title: 'Depth',
        type: 'toggles',
        items: [
          { key: 'autoScroll', label: 'Auto-scroll', hint: 'Load infinite-scroll content', default: false },
          { key: 'followPagination', label: 'Follow pagination', hint: 'Walk "Next" up to 5 pages', default: false },
        ],
      },
    ],
    config: [],
    run: 'page',
  },
  {
    id: 'product',
    name: 'Product Extractor',
    desc: "Scrape a store's catalogue",
    color: 'var(--tool-product)',
    icon: 'product',
    steps: [
      {
        title: 'Scope',
        type: 'picker',
        action: 'DETECT_CATEGORIES',
        pickerLabel: 'Scan for categories',
        pickerHint: 'Or use this page as-is',
      },
      {
        title: 'Output',
        type: 'toggles',
        items: [
          { key: 'downloadImages', label: 'Download images', hint: 'One folder per product', default: false },
        ],
      },
    ],
    config: [
      { key: 'limit', label: 'Limit', type: 'number', default: 0, hint: '0 = all' },
    ],
    run: 'product',
  },
  {
    id: 'list',
    name: 'List Extractor',
    desc: 'Pick one item, get them all',
    color: 'var(--tool-list)',
    icon: 'list',
    steps: [
      {
        title: 'Select',
        type: 'picker',
        action: 'SMART_SELECT',
        pickerLabel: 'Click to select',
        pickerHint: 'Pick any item on the page',
      },
    ],
    config: [],
    run: 'list',
  },
];
