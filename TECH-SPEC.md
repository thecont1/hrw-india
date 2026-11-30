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

- reverse-chronological canvas by default — newest month at the reading-start
  edge, panning away from it moves back in time; uniform 380 px per month
  (`MONTH_W`). The reader may reverse this; see *Which way time runs*
- one swimlane per category; same-month events expand horizontally, then wrap
  to sub-rows; lane heights derive from measured text metrics (`TITLE_LH`
  adjusts per script — Indic scripts are taller than Latin)
- a card's title may run to **three lines**, and the card's height grows to fit
  the lines it actually uses (`autoH`): the line budget caps at 3 in both the
  live metrics and `computeLaneRows`, and the clamp ellipses whatever would
  wrap to a fourth. The sub-row pitch floor (`MIN_PITCH`) already reserves
  three lines of room, so a grown card never collides with the next sub-row.
  The full title stays where it is meant to be read — the drawer, the overview
  preview and the card's own `aria-label`
- year-only events are placed at the centre of their year and the axis span
  follows the months cards actually occupy — a year-precision event can never
  fall outside the axis
- the axis band and the citations cover are sticky elements inside the canvas;
  everything else scrolls
- **both chronological ends reserve the frozen rail's clearance** (`PAD`, the
  measured rail width plus 14 px) *before* any mirroring. Clearance is a property
  of the end the reader opens on, not of the physical left edge, so a Forward
  canvas cannot slide its first cards under the category margin. Cards, ticks,
  year bands and the citations cover all derive from the same `PAD`/`totalWidth`,
  so the two ends stay symmetric in either order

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
- picking an event writes the vertical axis **before** the horizontal one: a
  direct `scrollTop` assignment cancels an in-flight smooth scroll on the other
  axis, so the horizontal glide is always the last write to the box

### One options menu, at every width

`MobileMenu` is the only options implementation. The hamburger is visible at
every width and is the single home for theme, language, time direction and
jump-to-year; the direct Theme button, Language dropdown and header year
dropdown are gone. Above 1024 px the rail's source plate and the fixed copyright
line are hidden too and
their content lives in the menu instead. The header keeps the masthead,
Overview, Search and the menu; citation sorting and Expand all rows still appear
there when they apply. Overview steps aside while the Citations panel is open:
that surface is a reading place of its own, and the header offers its sort order
rather than a miniature of the record the reader has stepped out of. The exit
toggle is the exception — while the overview holds the screen it stays visible,
so the way back is never hidden.

The menu keeps its measured placement — masthead, search field and close
button sit exactly where the header's own do — along with its focus trap,
restoration, backdrop and Escape. Hiding the rail foot changes the measured
footer height, so the axis band contracts through the existing hidden-footer
measurement path rather than a second set of breakpoint constants.

### Which way time runs

Time direction is the reader's choice, independent of the way the page reads.
**Backward** (the default) opens on the newest month and travels into the past;
**Forward** opens on the oldest and travels toward today. The option sits in the
menu between Language and Jump to a year, as two plain labelled buttons with the
same tick and `aria-pressed` treatment as Theme — no new CSS, no explanatory
copy, and no end labels on the axis: the years themselves say which way time
runs, and an "OLDER" caption at the 2014 end collided with the year label at
phone widths. The menu's tick is the only stated feedback.

Two independent mirrors compose, and only their XOR matters:

```
mirrored() = IS_RTL !== TIME_FWD
```

`IS_RTL` is the script's reading direction; `TIME_FWD` is the chosen order.
Either flip mirrors every physical x about the canvas, and the two together
cancel. What decides which end holds the older years is `mirrored()`, never
`IS_RTL` alone. Exactly three geometric reads use it: the card/year mirror block
in `buildLayout`, the axis tick x, and the citations-cover month position.
Everything else —
`onJump` (`yr.mid`), the search pick and drawer stepping (`ev._x`), the
chronological `visible` sort, the descending `yearList`, the masthead span —
already works in mirrored coordinates and needed no change.

Scrolling stays in **virtual units**: `v` is the distance travelled from the
opening end, positive into the record, whichever direction the page reads.
`vGet`/`vSet`/`physToV`/`scrollToX` remain keyed on `IS_RTL` alone, because they
translate physical `scrollLeft` (negative in RTL browsers), not time.

Turning the record around must not throw the reader away from the month they
were reading. The canvas is the same width in either order, so the position that
keeps the same month under the eye is the far end of the scroll range minus
where they stood:

```
vNew = maxV - vOld        maxV = scrollWidth - clientWidth
```

`setTimeDirection` records `vOld` in a ref, flips `TIME_FWD`, writes
`localStorage["hrw-time"]` and the `data-time` attribute, invalidates the
citation map, and forces a layout recompute (`setAllEvents(a => a.slice())` —
the layout memo is keyed on `[allEvents, railW]`). A post-render effect then
applies `vNew` **instantly**: a direction change is a new page, not a
thirty-thousand-pixel glide, and a smooth write would be cancelled by the next
vertical adjustment anyway. The same effect flips the overview's saved return
position when the miniature is holding the screen, so the two never disagree.

Persistence is read in the head bootstrap alongside the theme, before the first
layout, so a returning reader never watches the record turn around.

### Desktop overview (>1024 px only)

A uniformly scaled miniature of the whole record, offered only when
`window.innerWidth > 1024`. It is the same layout the live timeline draws —
same lanes, same sub-rows, same x positions, one scale factor — not a second
event map. Every event lane is open, including lanes collapsed in the live
view, and **all seven are the same height**: a lane with more sub-rows brings
its cards closer together instead of standing taller than its neighbours.
Citations have no place in the shape of the decade — the endnotes live in the
details and in their own reading panel — so the overview carries no strip,
no margin row and no marks for them.

- **Bounds.** `computeLaneRows` is shared with the live view; the overview
  passes its own stack metrics with a zero origin and an `equalLaneH` share.
  The stage height (less the year band) is divided by the lane count, and each
  lane divides its own share by its sub-rows, so the pitch is per-lane rather
  than uniform. A short window closes the rows rather than cropping the
  record: the densest lane keeps `OV_MIN_ROW_PX` per sub-row, and the scale
  gives way before any lane is cut off. The year scale's 42 px band
  (`OV_YEARS_PX`, matching `.ov-years`) is reserved from the stage height
  *before* lane height, scale and vertical centring are computed, so the whole
  record sits above the years and the years stay inside the stage at any
  window height.
- **Frame.** The category margin and the year scale are drawn *outside* the
  scale at reading size, positioned from the same geometry the marks use, so
  lanes are named and years are legible at any width. Lane rules are unscaled
  hairlines for the same reason. In RTL the margin flips to the right through
  logical properties.
- **Marks.** A miniature card is a few pixels wide, so its hairline border and
  3 px colour bar would round away to nothing: the mark is painted in the
  category hue as a solid fill with its inner text hidden. Hover and focus
  rings are expressed in canvas units (`--ov-ring`) so they survive the scale.
- **Preview.** Hover *or* keyboard focus raises one non-interactive preview
  carrying date, category and the full title, associated by `aria-describedby`
  and set to `pointer-events: none`. It clears on pointer leave, blur,
  activation and exit.
- **Activation.** Clicking a mark spends the scroll snapshot and hands the
  event to the existing search-pick flow: the destination lane expands, the
  citations curtain drops, both axes move to the card and the drawer opens.
  The handover runs in an effect after the commit that releases the live
  surface's inert flags, and bumps a pick nonce so **every** pick produces a
  commit — including a pick of the event already selected, whose pending scroll
  would otherwise wait for an unrelated later render. A second effect keyed on
  `[selected, pickNonce]` moves focus into the pane once the selection has
  landed, which also covers a drawer that was already open; ordinary dismissal
  still restores focus to the toggle, and drawer prev/next stepping is untouched.
- **Suspension.** The region is `overflow: hidden`, `overscroll-behavior: none`,
  `touch-action: none`, with no scrollable descendant. Wheel, shift+wheel,
  drag-pan, touch, arrow and paging keys are all guarded — neither axis moves.
  The scroller, rail, citations cover, copyright and drawer are marked `inert`;
  the drawer takes a `suspended` prop so its own inert/focus choreography stays
  in step and its outside-click dismissal ignores the overview.
- **Restoration.** Toggle, blank-space click and Escape restore the exact
  pre-overview scroll on both axes in virtual units (so RTL returns to the same
  month), lane and citation state, drawer state, and focus to the toggle.
  Keyboard focus leaving the region (`focusin`, captured alongside `mousedown`
  and removed with it in cleanup) dismisses too, so tabbing into the header
  never leaves the miniature holding an inert page. `dismissOverview` returns
  early once the snapshot is spent, so a second dismissal arriving in the same
  breath — focus chasing a pick, a stray press — cannot overwrite the
  restoration with an empty one. Focus returns to the saved element only if it
  is still connected, visible and actually focusable — `body` and `html` pass a
  contains/width test but take no focus — and otherwise lands on the overview
  toggle, or on the citations sort button when the toggle has stepped aside. A
  press that travelled, or began on a mark and ended off it, is a drag and does
  not dismiss. Other header actions dismiss and proceed without pulling focus
  back. Resizing to ≤1024 px auto-exits and restores. The header is deliberately
  **not** inert, so a keyboard reader can reach the menu while the miniature
  holds the screen; a time-direction change made there flips the saved return
  position along with the live one, or exiting would set the reader down on the
  mirrored month.
- **Layering.** The region sits at z-index 102, above the drawer; the masthead
  is lifted to 103 while it is open so the toggle is always reachable, and the
  menu (105/110) still paints above both.
- **Motion.** One short transform/opacity entrance, disabled under
  `prefers-reduced-motion`. The stage is measured with `clientWidth`/`Height`,
  never a client rect — a rect read mid-entrance would feed the animation's
  scale back into the layout for good.

### i18n

`strings.en.json` plus twelve packs keyed by content hash. Language switching
commits atomically — text, direction and geometry flip together only after the
pack arrives, and the preference persists only on success. RTL (Urdu) reverses
scroll semantics through a `vGet`/`vSet` normalization layer, and composes with
the reader's time direction through `mirrored()`; the citation
column map invalidates on every language commit and on every direction change.
Stale translations fall back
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

light / dark / black-and-white, set in the options menu, persisted, with the
pre-paint bootstrap script preventing flashes. The same bootstrap settles the
persisted time direction (`data-time`) before the first layout.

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
3. for direction work, exercise all four `IS_RTL × TIME_FWD` combinations: the
   opening end holds the right year and its first cards clear the frozen rail,
   a switch keeps the same month under the eye, the choice survives a reload, and
   search pick / year jump / overview activation still land in view. Measure the
   **sticky** axis inside the window — the full-canvas axis January ticks sit
   far off-screen, and a year jump centres mid-year, so the January label is not
   the thing to assert on. In Urdu the rail is on the right and the drawer on
   the left, so any "is it visible" region must be computed from both. For the
   overview, assert against the stage rect that the year band's bottom is inside
   the stage and the record's bottom is above the band — at a short window
   (e.g. 1280×560) as well as a tall one.

## License and attribution

Report text and endnotes © Human Rights Watch, used here for public service
without affiliation. React and htm carry their MIT licenses inside the
embedded file. Interactive timeline © Mahesh Shantaram.
