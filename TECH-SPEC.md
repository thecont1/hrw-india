# Technical specification

How the timeline is built, verified and deployed. For the project itself, see
[README.md](README.md).

## Architecture in one paragraph

There is no app server and no framework runtime beyond what ships inside the
page. The deliverable is a **generated static HTML file**: a Python build reads
two source CSVs, validates them hard, and stamps out the timeline by filling a
template with the vendored React 18 + htm runtime, the application code, the
data, the fonts, and — in the standalone variant — all twelve translation
packs. The same build produces the lean hosted copy that the Cloudflare Worker
serves. Everything else — layout, swimlanes, search, i18n, the citations
directory — is plain JavaScript in `build/app.js` running against the embedded
data. No D3, no bundler, no network dependency at runtime.

**Never hand-edit the generated files** — `hrw_india_timeline.html`,
`hrw_india_timeline.md` and everything in `public/` are overwritten on every
build. Edit the sources (the CSVs, or `build/`) and re-run the generator. The
`CITATIONS` map inside `build/app.js` is likewise filled at build time from
`hrw_citations.csv`; change the CSV, never the built file.

## Repository layout

```
hrw_india_timeline.csv     events — the source of truth (edit this)
hrw_citations.csv          endnotes, verbatim from the report (edit this)
hrw_india_timeline.html    the standalone single-file build product (generated)
hrw_india_timeline.md      the events as a markdown table (generated)
public/                    what the Worker serves (generated, gitignored)
build/
  build.py                 the generator + validator
  app.html                 the page template with __SLOT__ placeholders
  app.js                   the entire application
  og.html                  OpenGraph image source (1200×630) — render it in
                           a browser and save the capture as assets/og.png
  assets/                  files served from the site root — favicon.svg + PNG
                           fallbacks, apple-touch-icon.png, og.png — copied
                           into public/ on every build
  vendor/                  react, react-dom, htm, fonts — pinned, offline
  i18n/                    strings.en.json + 12 translation packs
  translate.py             translation tooling for the packs
wrangler.jsonc             Worker config (assets ./public, custom domain)
```

## Data schema

| File | Columns |
|---|---|
| `hrw_india_timeline.csv` | `Date`, `Date Precision`, `Event Title`, `Category`, `Key Entities`, `Event Summary`, `Citation Numbers` |
| `hrw_citations.csv` | `Citation_Number`, `Date`, `Date Precision`, `Citation_Text` (verbatim from the report) — `Date` and `Date Precision` stay blank for undated citations such as statutes |

`Citation Numbers` holds the superscript footnote numbers the report attaches
to that event, separated by semicolons (`142; 143`), blank when the report
attaches none. Every number must exist in `hrw_citations.csv` — the
anti-hallucination guard.

## The build

```
python3 build/build.py          # write hrw_india_timeline.html + public/index.html + .md
python3 build/build.py --check  # validate everything, write nothing, fail on stale outputs
python3 build/build.py --watch  # rebuild when a source CSV changes
```

The build **refuses a broken source rather than publishing one**: it collects
every problem it finds, writes nothing, and exits non-zero. Validation
includes:

- CSV structure — exact columns, field counts, non-empty required fields
- real calendar dates in both files (`2025-02-31` fails), precision discipline
  (`Year`/`Month` rows must be day `01`), precision values in `Year|Month|Exact`
- citation referential integrity — every `Citation Numbers` entry must exist
  in the citations file
- template completeness — every `__SLOT__` placeholder must be filled
- standalone asset presence — a missing font fails the build rather than
  silently shipping external references
- duplicated or non-contiguous citation numbers, empty endnotes
- sources containing `</script`, which would break the page
- unbalanced or missing script elements in the output; the application
  JavaScript itself is syntax-checked with `node --check` when node is present
- `--check` drift detection — committed outputs are compared against a fresh
  in-memory build, so a stale generated file is a build failure

Output is written through a temporary file and moved into place atomically, so
an interrupted run can never leave a truncated page.

### Two output variants from one template

| | `hrw_india_timeline.html` | `public/index.html` |
|---|---|---|
| purpose | the portable artifact | what the Worker serves |
| fonts | embedded as base64 data URIs | root-relative files, preloaded |
| language packs | all 12 embedded in `__EMBEDDED_PACKS__` | fetched once per switch from `i18n/` |
| size | ~3.2 MB | ~0.5 MB |

`loadLang` checks the embedded table before touching the network, so the
standalone file genuinely opens from disk in every language.

### Markdown export

`hrw_india_timeline.md` is the event table for spreadsheet and plotting use,
normalized so embedded newlines and pipes can't corrupt the grid.

## The application

### Canvas and layout

- reverse-chronological canvas — newest month at x = 0, panning right moves
  back in time; uniform 340 px per month
- one swimlane per category; same-month events expand horizontally, then wrap
  to sub-rows; lane heights derive from measured text metrics (`TITLE_LH`
  adjusts per script — Indic scripts are taller than Latin)
- year-only events are placed at the centre of their year and the axis span
  follows the months cards actually occupy — a year-precision event can never
  fall outside the axis
- the axis band and the citations cover are sticky elements inside the canvas;
  everything else scrolls

### The rail is content, not a mirror

The category rail rows live **inside the scroller** as a `position: sticky`
left column. Compositor-driven momentum scrolling therefore moves rows and
lanes as one surface — the tearing that a JS scroll-mirror inevitably produces
is structurally impossible. Details that make this work:

- the host compensates its flow position after the axis band with a negative
  margin derived from the same layout metrics, per breakpoint
- an `direction: ltr` anchor wrapper gives the column a physical left origin
  in RTL languages
- the column is an opaque paper surface above every card state (cards rise to
  z-index 5–6 on hover/focus; the column sits at 7), so horizontally panning
  cards pass behind the category margin; the seam rule is the column's own
  right edge, which no card can cross — never an overlay line painted over them
- row padding belongs to the text toggle, not the row, so the colour stripe
  stretches the full row height and meets the first card row's top border flush
- the mobile rail fold (deep pan → colour stripes) is keyed on the host's own
  class, with widths transitioning in sync

### Interaction discipline

- search is a jump, not a filter — ranked results, picking one scrolls both
  axes to the card and opens its drawer; collapsed lanes expand first
- keyboard: no selection of invisible results (Escape closes the list, arrows
  reopen it, Enter fires only when it's open), the active option scrolls into
  view, keys inside dialogs belong to those surfaces
- the citations curtain drops if a pick lands beneath it; the drawer walks
  events in date order; drag-panning works from any surface with capture-phase
  click suppression

### i18n

`strings.en.json` plus twelve packs keyed by content hash. Language switching
commits atomically — text, direction and geometry flip together only after the
pack arrives, and the preference persists only on success. RTL (Urdu) reverses
scroll semantics through a `vGet`/`vSet` normalization layer; the citation
column map invalidates on every language commit. Stale translations fall back
to English per-key, never per-page.

`build/translate.py` manages the packs: it re-translates only what changed
(content-hash diffing), deletes entries whose source events are gone even when
that's the only change, and exits non-zero if any task fails.

### Accessibility

real `<button>` cards with date/category/title labels, `role="dialog"` drawer
with focus trap and restoration, combobox ARIA on search with distinct
instances per surface, `aria-disabled` future years, reduced-motion honoured
across every animation, theme tokens guaranteeing contrast.

### Themes

light / dark / black-and-white, cycled from the header or set in the menu,
persisted, with the pre-paint bootstrap script preventing flashes.

## Deployment

Cloudflare Workers Builds watches `main`: push → install → build command →
deploy static assets from `public/` to `hrw.thecontrarian.in`. Because `public/`
is gitignored, a fresh checkout has no deploy copy — the Workers build command
must be `python3 build/build.py` so the copy is created before the assets are
uploaded. There is no
server-side code at all — the "Worker" is Cloudflare's static-assets
machinery. Verify a deploy with:

```
gh api repos/thecont1/hrw-india/commits/main/check-runs
```

Non-production branches trigger preview builds that currently fail at the
platform configuration level — this is expected noise, not a regression in the
code.

## Verifying changes

1. `python3 build/build.py --check` — sources clean, outputs fresh
2. serve locally (`python3 -m http.server 8792` in `public/`) and exercise the
   page at 390 / 800 / 1000 / 1280 px widths, in English and Urdu, with the
   rail fold, the citations cover, and keyboard-only search

## License and attribution

Report text and endnotes © Human Rights Watch, used here for public service
without affiliation. React and htm carry their MIT licenses inside the
embedded file. Interactive timeline © Mahesh Shantaram.
