# Scrapy — UI Redesign Plan

Target: match the reference extension's UX (side panel, tool cards, numbered
steps, one primary action) without adding a single feature or breaking a single
handler.

Applied skill: `.agents/skills/redesign-existing-projects` (audit → diagnose →
fix in place, vanilla CSS, no framework migration).

---

## 0. Current state audit

| Surface | File | Interactive controls |
| --- | --- | --- |
| Popup | `popup/popup.html` | **35** |
| Results tab | `results/results.html` | 9 |
| Settings | `options/options.html` | 16 |

The popup packs 35 controls into 380px. Breakdown:

- 4 mode buttons
- 10 content-type checkboxes (Full Page)
- 5 checkboxes + 2 number inputs + 1 scan button + N category checkboxes (Products)
- 1 textarea + 1 checkbox (Batch)
- 4 preview format tabs
- 4 export buttons + Google Sheets + Open Results + Copy = **7 output buttons**
- Pause / Resume / Cancel + error log
- History list + clear

### Diagnosed problems

1. **Popup, not side panel.** Closes on page click. `popup.js:205-208` closes
   itself for smart-select; `service-worker.js:19-27` keeps the worker alive
   because the popup is gone. The whole architecture is working around this.
2. **No progressive disclosure.** Every option for every mode is visible at
   once. The reference greys out step ② until step ① is done.
3. **Format asked before the job.** 4 preview tabs + 5 export buttons sit in the
   panel before there is any data. The reference asks once, after, in the DATA view.
4. **Two modes that are one job.** "Full Page" and "Batch" both mean *extract
   these pages*. The reference's PAGE EXTRACTOR covers both with a source picker.
5. **Mixed-language copy.** `popup.html:66-68` is Arabic hint text in an
   otherwise English UI.
6. **No empty states, no first-run guidance.** The reference has both, per tool.
7. **Inline styles.** `popup.html:16,24,32,40` set `--theme-color` inline.
8. **Emoji as iconography.** 🔍 📄 🎯 🛍 🗂 🚀 ⬇ 📊 📋 — renders differently per
   OS, no stroke consistency, no color control.
9. **Dead code.** `popup.css:191-236` styles `.progress` / `.pause-btn`; the
   markup uses `.progress-panel` / `.ctrl-btn`. Never matches.

---

## 1. Redesign plan

### 1.1 The one structural change

**Popup → Chrome side panel.** Everything else is downstream of this.

```
manifest.json
+ "permissions": [... "sidePanel"]
+ "side_panel": { "default_path": "sidepanel/sidepanel.html" }
- "action": { "default_popup": "popup/popup.html" }   ← removed in the last phase
```

`service-worker.js:542-544` already opens the panel on action click. It starts
working the moment the manifest key exists.

This fixes, for free:
- element picking without the UI dying
- progress visible for the whole job (no keepalive hack needed for UI reasons)
- vertical room for the step layout

### 1.2 Screen inventory

Three tools, down from four modes. Seven screens total.

| # | Screen | Replaces |
| --- | --- | --- |
| S1 | **Menu** — 3 tool cards | 4 mode buttons |
| S2 | **Page Extractor** — steps | Full Page panel + Batch panel |
| S3 | **Product Extractor** — steps | Products panel |
| S4 | **List Extractor** — steps | Smart Select panel |
| S5 | **Running** — progress | Progress panel |
| S6 | **Done** — summary + one CTA | Preview tabs + 7 export buttons |
| S7 | **Data** — table (existing tab, restyled) | `results/` + history list |

Plus **Settings** (`options/`, restyled) and a per-tool **empty state**.

### 1.3 Design system

Vanilla CSS custom properties in a new `styles/tokens.css`, imported by the
panel, results tab, and settings page. One source of truth for all three.

```css
:root {
  /* surface — off-black, cool-tinted, never #000 */
  --bg-0:        #0a0d13;   /* panel backdrop */
  --bg-1:        #10151d;   /* card */
  --bg-2:        #161c26;   /* card hover / raised */
  --bg-inset:    #070a0f;   /* code, inputs, wells */
  --border:      #1d242f;
  --border-lift: #2a3444;   /* hover / focus border */

  /* text */
  --fg:          #e8edf4;
  --fg-muted:    #8b97a8;
  --fg-faint:    #5b6674;

  /* one interactive accent — every primary action, every focus ring */
  --accent:      #f5b301;
  --accent-ink:  #1a1200;   /* text on accent */
  --accent-wash: #f5b3011a;

  /* tool identity — used ONLY for a tool's icon tile + title. Never for buttons. */
  --tool-page:    #3b82f6;
  --tool-product: #22c55e;
  --tool-list:    #f5b301;

  /* state */
  --ok:    #22c55e;
  --warn:  #f59e0b;
  --err:   #ef4444;

  /* space — 4px base */
  --s-1: 4px;  --s-2: 8px;  --s-3: 12px; --s-4: 16px;
  --s-5: 20px; --s-6: 24px; --s-8: 32px; --s-10: 40px;

  /* radius — tighter inside, softer outside */
  --r-sm: 6px;   /* badge, inline chip */
  --r-md: 10px;  /* button, icon tile */
  --r-lg: 14px;  /* card, panel section */

  /* type */
  --font: "Geist", ui-sans-serif, system-ui, "Segoe UI", sans-serif;
  --mono: "Geist Mono", ui-monospace, "SF Mono", Consolas, monospace;
  --t-display: 600 20px/1.25 var(--font);   /* letter-spacing: -0.02em */
  --t-title:   600 14px/1.35 var(--font);
  --t-body:    400 13px/1.5  var(--font);
  --t-label:   500 11px/1.4  var(--font);   /* letter-spacing: 0.06em, uppercase */
  --t-num:     600 13px/1.4  var(--mono);   /* font-variant-numeric: tabular-nums */

  /* motion */
  --ease: cubic-bezier(0.32, 0.72, 0, 1);
  --dur:  180ms;

  /* elevation — tinted to the surface hue, never pure black */
  --shadow-1: 0 1px 2px #04070c66;
  --shadow-2: 0 8px 24px -8px #04070ccc;
}
@media (prefers-reduced-motion: reduce) { :root { --dur: 0ms; } }
```

**Why one accent and per-tool identity colors both:** the reference uses 7
colors, which is what makes it scannable. But colored *buttons* make it unclear
what the primary action is. Rule: a tool's color appears on its icon tile and
its title only. Every button in the app is `--accent`. Identity vs. interaction.

**Iconography:** replace all emoji with a single inline SVG sprite, 1.5px
stroke, 20px grid, `currentColor`. ~12 icons needed. Ship it as
`icons/sprite.svg` referenced with `<use href="…#icon-page">`.

**Motion:** transform/opacity only. Screen transitions = 12px slide + fade over
`--dur`. Tool cards stagger in at 24ms intervals on menu mount. Press feedback
`scale(0.985)`. No spinners — skeleton rows in the Data view, a determinate bar
everywhere else.

---

## 2. Wireframes

Panel is 400px default, fluid 340–520px. `┃` = panel edge.

### S1 — Menu

```
┏━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┓
┃  ◐  Scrapy                      ⚙      ┃   header, 56px, sticky
┃     Data extraction, simplified         ┃   --fg-muted 11px
┠────────────────────────────────────────┨
┃  ┌──────────────┬──────────────┐        ┃   segmented, 34px, --bg-1
┃  │  ▣  Menu     │  ▤  Data     │        ┃   active pill = --bg-2 + --fg
┃  └──────────────┴──────────────┘        ┃
┃                                         ┃   --s-5
┃  TOOLS                                  ┃   --t-label, --fg-faint
┃                                         ┃
┃  ┌─────────────────────────────────┐   ┃
┃  │ ▢  PAGE EXTRACTOR               │   ┃   card: --bg-1, --r-lg,
┃  │    Extract text, links, images  │   ┃   1px --border, 16px pad
┃  │    ───                          │   ┃   accent underline 24x2px
┃  └─────────────────────────────────┘   ┃   = --tool-page
┃  ┌─────────────────────────────────┐   ┃
┃  │ ▢  PRODUCT EXTRACTOR            │   ┃   icon tile 36px, --r-md,
┃  │    Scrape a store's catalogue   │   ┃   bg = tool color @ 12%,
┃  │    ───                          │   ┃   glyph = tool color
┃  └─────────────────────────────────┘   ┃
┃  ┌─────────────────────────────────┐   ┃   hover: bg --bg-2,
┃  │ ▢  LIST EXTRACTOR               │   ┃   border --border-lift,
┃  │    Pick one item, get them all  │   ┃   translateY(-1px)
┃  │    ───                          │   ┃
┃  └─────────────────────────────────┘   ┃
┃                                         ┃
┃  RECENT                                 ┃   only if history exists
┃  ‧ nike.com/men          312 rows  2h  ┃   tap → S7 Data
┃  ‧ example.com/blog       48 rows  1d  ┃
┗━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┛
```

### S2 — Page Extractor

```
┏━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┓
┃  ◐  Scrapy                      ⚙      ┃
┠────────────────────────────────────────┨
┃  ┌ Menu ┬ Data ┐                       ┃
┠────────────────────────────────────────┨
┃  ▢  PAGE EXTRACTOR              ⓘ  ✕   ┃  tool bar, title = --tool-page
┃     Extract text, links, images         ┃
┠────────────────────────────────────────┨
┃                                         ┃
┃  ① Pages                                ┃  step head: 20px numbered
┃  ┌─────────────────────────────────┐   ┃  disc, --accent when active
┃  │ ●  This page                    │   ┃  radio card, selected =
┃  │    nike.com/men/shoes           │   ┃  --accent border + --accent-wash
┃  ├─────────────────────────────────┤   ┃
┃  │ ○  A list of URLs               │   ┃  expands a textarea when picked
┃  └─────────────────────────────────┘   ┃
┃                                         ┃
┃  ② Depth                                ┃  greyed at 40% until ① answered
┃  ┌─────────────────────────────────┐   ┃
┃  │ ⇣  Auto-scroll            [ ○]  │   ┃  toggle rows, 44px
┃  │    Load infinite-scroll content │   ┃
┃  ├─────────────────────────────────┤   ┃
┃  │ →  Follow pagination      [ ○]  │   ┃
┃  │    Walk "Next" up to 5 pages    │   ┃
┃  └─────────────────────────────────┘   ┃
┃                                         ┃
┃  ▸ Configuration          Optional      ┃  collapsed <details>
┃                                         ┃
┠────────────────────────────────────────┨
┃  ┌───────────────────────────┐  ┌───┐  ┃  sticky footer bar,
┃  │      ▶  Start extraction  │  │ ▤ │  ┃  --bg-0 + top border
┃  └───────────────────────────┘  └───┘  ┃  44px, --accent, --r-md
┗━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┛
```

### S3 — Product Extractor

```
┃  ▢  PRODUCT EXTRACTOR           ⓘ  ✕   ┃
┃     Scrape a store's catalogue          ┃
┠────────────────────────────────────────┨
┃  ① Scope                                ┃
┃  ┌─────────────────────────────────┐   ┃
┃  │      ⌖  Scan for categories     │   ┃  dashed 1px --border-lift,
┃  │         Or use this page as-is  │   ┃  --bg-inset, 72px  ← mirrors
┃  └─────────────────────────────────┘   ┃  reference "Click to Select List"
┃                                         ┃
┃    ── after scan ──                     ┃
┃  ┌─────────────────────────────────┐   ┃
┃  │ 14 categories      [Select all] │   ┃
┃  │ ☑ Sneakers            ☑ Boots   │   ┃  2-col chip grid, max-h 180px
┃  │ ☑ Sandals             ☑ Kids    │   ┃  scrolls
┃  └─────────────────────────────────┘   ┃
┃                                         ┃
┃  ② Output                               ┃  greyed until ① done
┃  ┌─────────────────────────────────┐   ┃
┃  │ ⬒  Download images        [ ○]  │   ┃  the ONE expensive choice
┃  │    One folder per product       │   ┃  left in the flow
┃  └─────────────────────────────────┘   ┃
┃                                         ┃
┃  ▸ Configuration          Optional      ┃  → limit (0 = all)
┃                                         ┃
┠────────────────────────────────────────┨
┃  │      ▶  Start extraction  │  │ ▤ │  ┃
```

### S4 — List Extractor

```
┃  ▢  LIST EXTRACTOR              ⓘ  ✕   ┃
┃     Pick one item, get them all         ┃
┠────────────────────────────────────────┨
┃  ① Select                               ┃
┃  ┌─────────────────────────────────┐   ┃
┃  │      ⌖  Click to select         │   ┃
┃  │         Pick any item on page   │   ┃
┃  └─────────────────────────────────┘   ┃
┃                                         ┃
┃  ── while picking (panel stays open) ── ┃  ← impossible in a popup
┃  ┌─────────────────────────────────┐   ┃
┃  │  ◉  24 matching items           │   ┃  live count from the page
┃  │     Widen  ‹ ─────●───── ›  Narrow │ ┃
┃  └─────────────────────────────────┘   ┃
┃                                         ┃
┠────────────────────────────────────────┨
┃  │      ▶  Extract 24 items  │  │ ▤ │  ┃  label carries the count
```

### S5 — Running

```
┃  ▢  PRODUCT EXTRACTOR                   ┃
┠────────────────────────────────────────┨
┃                                         ┃
┃              ━━━━━━━━━━━━━━━            ┃  --s-8 breathing room
┃                                         ┃
┃                 68%                     ┃  --t-num, 32px, tabular
┃         ████████████░░░░░░              ┃  4px bar, --accent, --r-sm
┃                                         ┃
┃         212 of 312 products             ┃  --fg-muted 12px
┃                                         ┃
┃  ┌─────────────────────────────────┐   ┃
┃  │ Air Zoom Pegasus 41             │   ┃  current item, mono, truncates
┃  │ Sneakers                        │   ┃  --fg-faint 11px
┃  └─────────────────────────────────┘   ┃
┃                                         ┃
┃  ▸ 3 skipped                            ┃  only if errors > 0, --warn
┃                                         ┃
┠────────────────────────────────────────┨
┃  ┌───────────────┐  ┌───────────────┐  ┃
┃  │   ⏸  Pause    │  │   ✕  Cancel   │  ┃  both --bg-1 + border;
┃  └───────────────┘  └───────────────┘  ┃  Cancel text --err on hover
```

Down from 4 status cards + 3 buttons + an error `<details>` to one number, one
bar, one line of context, two controls.

### S6 — Done

```
┃                                         ┃
┃                  ◉                      ┃  48px check, --ok, scale-in spring
┃                                         ┃
┃            312 products                 ┃  --t-display
┃         1,204 images · 3 skipped        ┃  --fg-muted
┃                                         ┃
┃  ┌─────────────────────────────────┐   ┃
┃  │        ▤  View data             │   ┃  --accent → opens S7
┃  └─────────────────────────────────┘   ┃
┃                                         ┃
┃           Run again    Back to tools    ┃  text links, --fg-muted
```

**No format question here.** That was 4 tabs + 7 buttons. It moves to one Export
menu in S7 — where `results/results.html:18-27` already implements exactly that.

### S7 — Data (existing `results/results.html`, restyled)

```
┏━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┓
┃  Results                      ⌕ Filter   ⬇ Export ▾ ┃
┃  nike.com · 312 rows · 2 min ago                    ┃
┠─────────────────────────────────────────────────────┨
┃  [ 312 rows ] [ 1,204 images ] [ 3 skipped ]        ┃  stat chips
┠─────────────────────────────────────────────────────┨
┃  ▢  Air Zoom Pegasus 41    Sneakers   £119.99  ...  ┃
┃  ▢  Invincible 3           Running    £169.99  ...  ┃
┗━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┛
```

### Empty state (per tool)

```
┃                  ⃝                       ┃  56px ring, --border, tool glyph
┃                                         ┃
┃          No products here               ┃  --t-title
┃    This page has no product cards.      ┃  --fg-muted, max 34ch
┃    Open a store listing and re-check.   ┃
┃                                         ┃
┃  ┌─────────────────────────────────┐   ┃
┃  │        ↻  Re-check page         │   ┃
┃  └─────────────────────────────────┘   ┃
┃            ← Back to tools              ┃
```

---

## 3. Component hierarchy

Vanilla JS + CSS, no framework, no build step — same stack as today.

```
sidepanel/
├── sidepanel.html          shell only; screens render into <main id="view">
├── sidepanel.css           imports ../styles/tokens.css + components.css
├── sidepanel.js            router + state
├── screens/
│   ├── menu.js             S1
│   ├── tool.js             S2/S3/S4 — one renderer, three configs
│   ├── running.js          S5
│   └── done.js             S6
└── tools.js                the three tool definitions (data, not code)

styles/
├── tokens.css              §1.3 — shared by panel, results, options
└── components.css          shared by panel, results, options
```

### Component tree

```
AppShell
├── AppHeader           logo · wordmark · tagline · SettingsButton
├── SegmentedNav        Menu | Data
└── View (router outlet)
    │
    ├── MenuScreen
    │   ├── SectionLabel "TOOLS"
    │   ├── ToolCard ×3          IconTile · title · description · accent rule
    │   └── RecentList           RecentRow ×n   (was: history list)
    │
    ├── ToolScreen               driven by tools.js, identical for all three
    │   ├── ToolBar              IconTile · title · description · Info · Close
    │   ├── Step ×2              StepHeader(index, title, enabled)
    │   │   └── one of:
    │   │       ├── RadioCardGroup     S2 ①
    │   │       ├── PickerWell         S3 ① / S4 ①   (dashed call-to-action)
    │   │       ├── ChipGrid           S3 ① result    (categories)
    │   │       ├── ToggleRow ×n       S2 ② / S3 ②
    │   │       └── UrlInput           S2 ① expanded
    │   ├── ConfigDisclosure     <details> — number fields only
    │   └── ActionBar            PrimaryButton · IconButton(Data)
    │
    ├── RunningScreen
    │   ├── ProgressRing/Bar · CountLabel · CurrentItem
    │   ├── ErrorDisclosure
    │   └── ActionBar            Pause · Cancel
    │
    ├── DoneScreen
    │   ├── SuccessMark · StatLine
    │   └── PrimaryButton "View data" · TextLink ×2
    │
    └── EmptyState               ring · title · body · PrimaryButton · TextLink
```

### Shared primitives (`styles/components.css`)

`.btn` `.btn--primary` `.btn--ghost` `.btn--icon` · `.card` · `.icon-tile` ·
`.toggle` · `.radio-card` · `.chip` · `.well` · `.step` · `.label` · `.stat` ·
`.bar` · `.disclosure`

Fifteen classes. Every screen in all three surfaces is built from them.

### Tool definition shape

Adding or changing a tool is a data edit, not a code edit:

```js
// sidepanel/tools.js
{
  id: 'product',
  name: 'Product Extractor',
  desc: "Scrape a store's catalogue",
  color: 'var(--tool-product)',
  icon: 'tag',
  steps: [
    { title: 'Scope',  type: 'picker',  action: 'DETECT_CATEGORIES' },
    { title: 'Output', type: 'toggles', items: [
        { key: 'downloadImages', label: 'Download images',
          hint: 'One folder per product', default: false },
      ] },
  ],
  config: [{ key: 'limit', label: 'Limit', type: 'number', default: 0,
             hint: '0 = all' }],
  run: 'PRODUCT_SCRAPE',
}
```

---

## 4. User flow

```
                    click toolbar icon
                            │
                            ▼
                    ┌──────────────┐
                    │  S1  Menu    │◀──────────────┐
                    └──────┬───────┘               │
                           │ tap a tool            │ "Back to tools"
                           ▼                       │
                    ┌──────────────┐               │
              ┌────▶│  S2/3/4 Tool │───────────────┤
              │     └──────┬───────┘               │
    "Run again"│           │ ▶ Start               │
              │           ▼                       │
              │     ┌──────────────┐   nothing     │
              │     │  S5 Running  │───found──▶ Empty state
              │     └──────┬───────┘               │
              │            │ done                  │
              │            ▼                       │
              │     ┌──────────────┐               │
              └─────│  S6 Done     │───────────────┘
                    └──────┬───────┘
                           │ View data
                           ▼
                    ┌──────────────┐
                    │  S7 Data tab │──▶ ⬇ Export ▾ (one menu, 6 items)
                    └──────────────┘
```

### Taps to result

| Job | Today | After |
| --- | --- | --- |
| Extract this page | mode → verify 10 checkboxes → Extract → pick tab → pick export = **5+** | tool → Start = **2** |
| Scrape products | mode → Detect → review 5 checkboxes + 2 numbers → Extract → Open Results → Export = **7+** | tool → Scan → Start → Export = **4** |
| Pick a list | mode → Extract → *popup dies* → click → confirm → reopen popup = **5 + a dead window** | tool → click → Start = **3** |

The format question is asked **once, at the end, only when exporting** — instead
of four preview tabs and seven buttons sitting there before any data exists.

---

## 5. Migration plan

Non-negotiable rule: **the popup keeps working until the last phase.** No
message type, no storage key, no content script changes at any point. Every
phase ships independently and is revertable with one file.

### Phase 0 — Scaffold (no user-visible change)

```jsonc
// manifest.json
"permissions": [..., "sidePanel"],
"side_panel": { "default_path": "sidepanel/sidepanel.html" },
"action": { "default_popup": "popup/popup.html" }   // ← STAYS
```

With both present, `openPanelOnActionClick` at `service-worker.js:542` is
ignored while `default_popup` exists. Open the panel manually from Chrome's side
panel menu to develop against it.

- Add `styles/tokens.css`, `styles/components.css`, `icons/sprite.svg`.
- ✅ `node test/logic.test.js` passes (untouched).
- ✅ Popup behaves exactly as before.

### Phase 1 — Shell

Build `AppShell` + `SegmentedNav` + `MenuScreen`. Tool cards open a stub.
Data tab opens `results.html` via the existing `OPEN_RESULTS` message.

- ✅ Panel renders, nav works, no handler is called yet.

### Phase 2 — Page Extractor (S2)

`tools.js` entry + `ToolScreen` renderer. Wire ① / ② to the **existing**
handlers, unchanged:

| Choice | Message | Payload |
| --- | --- | --- |
| This page | `EXTRACT` | `{ mode:'full-page', options }` |
| This page + Follow pagination | `FOLLOW_PAGINATION` | `{ maxPages:5, options }` |
| List of URLs | `BATCH_EXTRACT` | `{ urls, options }` |

`options` is now a constant, not read from checkboxes:

```js
const EXTRACT_ALL = {
  text: true, links: true, images: true, tables: true, metadata: true,
  structuredData: true, forms: true, media: true,
};
```

> ⚠️ **The one real risk in this plan.** `structuredData`, `forms`, and `media`
> default to `false` today (`service-worker.js:43-44`). Turning them on grows
> the payload written to `chrome.storage.local`. `recordExtraction()` already
> has a `trimForStorage` fallback (`service-worker.js:417-427`), so an oversized
> run degrades rather than fails — but verify against a large real catalogue
> before Phase 6. If it bites, drop `forms` and `media` from the constant; both
> are rare and neither appears in the reference.

- ✅ Extract a page from the panel; compare the stored `lastResult` against the
  same run from the popup. Same shape, superset of fields.

### Phase 3 — Product Extractor (S3)

`DETECT_CATEGORIES` → `PRODUCT_SCRAPE` with:

```js
{ limit, selectedCategories, options: {
    followDetail: true,   // was a checkbox — it is the point of the tool
    saveCsv:      true,   // always; format is chosen at export time
    saveJson:     true,   // always
    autoScroll:   true,   // was a checkbox — a listing without it is incomplete
    downloadImages,       // ← the only survivor: slow, disk-heavy, real choice
    concurrency,          // ← moves to Settings, default 3
} }
```

- ✅ Run against `test/shop.html` via `node test/serve.js`. Folder layout under
  `Downloads/Export/` is byte-identical to a popup run.

### Phase 4 — List Extractor (S4) + Running/Done (S5/S6)

The payoff phase. `EXTRACT { mode:'smart-select' }` → `startSmartSelect` →
the panel **stays open** while the user clicks the page.

- Delete `popup.js:205-208`'s `window.close()` equivalent — the panel never closes.
- `content/smart-select.js` posts a live match count; the panel renders it and
  the widen/narrow control. *(Uses the existing `SMART_SELECT_RESULT` channel —
  no new message type, and the current confirm-in-page bar still works as the
  fallback.)*
- `PROGRESS` listener moves to `running.js` unchanged.
- Translate `popup.html:66-68` (Arabic) into the English tool description.

- ✅ Pick a list on `test/fixture.html`; the panel survives the whole interaction.

### Phase 5 — Restyle Data + Settings

`results/results.css` and `options/options.css` swap their hardcoded values for
`tokens.css` variables. **No markup changes** to `results.html` — its export
menu (`results.html:18-27`) is already the single-button pattern this plan
wants. Add the Recent runs list to the Data tab; drop it from the panel.

Settings gains: `concurrency`, `respectRobots`, delays. Keeps: MCP/Claude
toggle *(the reference also files Claude under Settings → Integrations)*.

- ✅ Both pages render with zero layout regressions.

### Phase 6 — Flip and delete

```jsonc
- "action": { "default_popup": "popup/popup.html", "default_icon": {…} },
+ "action": { "default_icon": {…} },
```

Then delete `popup/` (843 lines) and the dead CSS at `popup.css:191-236`.

- ✅ Clicking the toolbar icon opens the panel. Keyboard shortcut, context menu,
  and MCP bridge are untouched throughout — they call the service worker
  directly and never knew the popup existed.

**Rollback at any phase:** restore `default_popup`. `popup/` is not touched
until Phase 6.

---

## 6. Remove / simplify / merge

### Remove — 24 controls, zero capability lost

| Control | Where | Why it is safe |
| --- | --- | --- |
| 8 content-type checkboxes | `popup.html:52-59` | Output becomes a superset. Nobody wants *fewer* links. |
| `prod-detail` | `popup.html:84` | Turning it off makes the Product tool a List tool. Hardcode `true`. |
| `prod-csv`, `prod-json` | `popup.html:85-86` | Format is an export-time question, not a pre-flight one. Both always saved. |
| `prod-scroll` | `popup.html:88` | A listing scraped without it is silently incomplete. Hardcode `true`. |
| 4 preview format tabs | `popup.html:151-154` | Preview belongs in the Data table, not a 160px `<pre>`. |
| 4 export buttons + Sheets | `popup.html:160-164` | One Export menu in Data — `results.html:18-27` already has it. |
| Copy to Clipboard | `popup.html:166` | Already an item in the Data export menu (`results.html:25`). |
| Open Results Table | `popup.html:165` | Becomes the Data nav tab. |
| History list + clear | `popup.html:169-175` | Recent runs move to Data; clear moves to Settings. |
| Dead `.progress`/`.pause-btn` CSS | `popup.css:191-236` | Selectors that never match the markup. |
| 4 inline `style="--theme-color"` | `popup.html:16,24,32,40` | Moves to `tools.js` data. |

### Simplify

| Today | After |
| --- | --- |
| 4 status cards + 3 buttons + error `<details>` | one %, one bar, one item line, Pause + Cancel |
| Category checkbox list, unbounded | 2-col chip grid, `max-height`, Select all |
| `prod-limit` + `prod-concurrency` inline | `limit` → Configuration; `concurrency` → Settings |
| Emoji icons (9 distinct) | one SVG sprite, 1.5px stroke, `currentColor` |
| Arabic hint block (`popup.html:66-68`) | English tool description |
| Batch `robots` checkbox | Settings only, default on |

### Merge

| Merged | Into | Why |
| --- | --- | --- |
| Full Page + Batch modes | **Page Extractor**, step ① source picker | Same job, different source. Exactly the reference's PAGE EXTRACTOR. |
| `followPagination` + `autoScroll` | **Page Extractor** step ② "Depth" | Both mean "get more than the first screen". |
| Panel preview + results tab | **Data** tab | One place data is looked at. |
| Options page + scattered inline settings | **Settings** | One place preferences live. |

### Explicitly NOT removed

Ponytail rule — never simplify away safety or data integrity:

- **Cancel** during a run. Long, disk-writing, tab-opening job. Always stoppable.
- **robots.txt check** (`service-worker.js:357`). Moves to Settings, stays on.
- **Error log.** Collapses to a `▸ 3 skipped` disclosure. A silent partial scrape
  is worse than an ugly one.
- **Export formats.** All six survive in the Data export menu. The user asked to
  remove format *clutter*, not the ability to get data out — that is the product.
- **`downloadImages` toggle.** Minutes of runtime and hundreds of MB. Stays a
  deliberate, visible choice.
- **MCP off-by-default.** It opens a local socket (`service-worker.js:50-53`).

---

## Scorecard

| | Before | After |
| --- | --- | --- |
| Controls in the panel | 35 | **8** |
| Top-level modes/tools | 4 | 3 |
| Taps to extract a page | 5+ | 2 |
| Surface for element picking | popup (dies on click) | side panel |
| Places data is viewed | 3 (preview, table, downloads) | 1 |
| Sources of styling truth | 4 files, hardcoded | 1 token file |
```
