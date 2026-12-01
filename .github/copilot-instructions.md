# Copilot Instructions — HRW India Timeline

## Design Context

### Users

A reader-facing explainer for an independent publication in India. The reader arrives from an article link, on desktop or phone, with moderate patience and no interest in methodology unless it changes the reading.

- **The general reader** is civically curious but not a political junkie. Their job is to understand how India's democratic institutions were degraded between 2014 and 2026 and to move between a few dozen specific events without needing a guide. They should be able to (a) read the shape of the decade at a glance, (b) find the events that matter to them — a court ruling, a raid on an activist, an attack on a minority — and (c) learn enough about any single event to trust it.
- **Journalists and researchers** are the secondary audience. They will screenshot or quote individual cards, so every event must be self-contained enough to cite on its own.

The subject is serious and the reader knows it. The interface should produce **sober confidence** — the weight comes from the record, never from the design manufacturing urgency. There is no guide, no onboarding and no tooltips that explain the obvious.

### Brand Personality

Three words: **authoritative, lucid, unflinching.**

- Authority comes from the source being visibly credited and the data being shown exactly as recorded — never from the interface asserting that something matters.
- Lucid means plain, evidence-led, dry. The publication refuses to imitate other publications and does not perform outrage.
- Unflinching means the subject is not softened: no ironic framing, no false visual symmetry that implies equivalence between documented abuse and its denial, no agitprop styling. The gravity lives in the content; the interface stays even-handed.
- Never alarmist, triumphalist, gamified or moralising. The UI does not editorialise beyond what the report says.

### Aesthetic Direction

**Print-inspired editorial**, aligned with the NammaMetro-in-Charts register — a well-set broadsheet rather than a dashboard. Refined here for a human-rights record.

- **Surface and ink.** White and blue, not cream and brown. Paper-white canvas (`#ffffff`), cool lane tint (`#f6f9fd`), near-black ink with a blue cast (`#0d1b2a`), hairline rules in cool grey (`#e2e9f2`). Rules and type do the separating; panels are not needed.
- **One accent.** HRW blue `#0071CE` — reserved for the attribution lockup, focus rings and active/selected state. Never a page background, never decoration.
- **Category colour.** Seven muted, print-safe hues used *only* as data encoding for the seven category lanes. Each lane carries its category name in the frozen left rail, so hue is a redundant cue and never the sole carrier of meaning. No glow, no gradient fills.
- **Typography.** Three families, each with one job: **Fraunces** (serif) for the masthead, the drawer title and the axis year markers; **DM Sans** for UI and body; **JetBrains Mono** (tabular) for dates, counts and other numerals. Inter was dropped — it is the default face, and keeping it alongside DM Sans meant two near-identical geometric sans-serifs for no gain. One scale, 1.2 ratio from 9px, expressed in `rem`: `--t-micro` 9px, `--t-cap` 10.8px, `--t-small` 13px, `--t-body` 15.6px, `--t-read` 16px, `--t-sub` 18.7px, `--t-lead` 22.4px. Weights are role-bound: 400 body and glosses, 500 axis labels and numerals, 600 card titles and headings, 700 badges and the lockup.
- **Marginal furniture.** The 220px category rail is set like a book's marginalia column: each lane's name and gloss sit at the **top** of the lane, aligned with its first card; the foot of the margin carries the 84px mark with the source citation beside it on a ruled plate. The mark is sized against the margin, not the other way round. Controls never live in the margin — the "Show all categories" reset belongs in the header. The margin says what it must and no more: no scroll hints, no instructions.
- **Structure.** One story per view. The swimlane timeline is the single organising idea — no dashboard furniture, no metric tiles, no nested cards. The frozen category rail and the axis are the only chrome.
- **Density without clutter.** 187 events across a ~52,000px canvas; the visible window stays quiet and readable rather than crowded.
- **Motion.** Functional only — horizontal panning, drawer slide, hover tint. Nothing performs, and everything honours `prefers-reduced-motion`.
- **One place for context.** A card carries only what fits on it — date, category, title. Everything further (key entities, the full summary) lives in the sliding pane and nowhere else: no hover popover, no duplicated detail. Hover therefore does one thing only — it tints the card to a very light shade of its category colour and strengthens its border.
- **Anti-references.** Dense BI dashboard or admin UI; generic SaaS gradients and glassmorphism; neon/dark "activist" or agitprop styling — this subject must not borrow protest-poster aesthetics; hype-dataviz colour; nested-card soup; decorative animation; and spurious chart furniture (gauge dials, pie charts, big round percentage donuts) that decorates rather than explains.

### Design Principles

1. **The source is part of the interface.** Human Rights Watch attribution, the report title and a link stay visible. Every card traces to the report; no paraphrase, invented date or editorial emphasis appears in the UI that the report does not carry.
2. **Print, not dashboard.** Hairlines, serif emphasis, one organising idea, whitespace over panels. If a screen needs a tile, a metric card or a nested panel to make sense, the structure is wrong.
3. **Colour encodes, never decorates.** Greyscale chrome throughout; the seven category hues only ever identify a lane, and the lane name is always present beside them so hue is redundant.
4. **Show the shape before the detail.** The axis, the lane structure and the density of the record should read at a glance; a single event's detail is one click away and stays out of the way until asked for.
5. **Accessible by default.** WCAG 2.2 AA on every text tier, colourblind-safe redundancy, full keyboard paths, visible focus rings, reduced-motion support. Severity and category are never encoded by colour alone.

### Technical Notes

- **The page is generated, never hand-edited.** `hrw_india_timeline.html` and `hrw_india_timeline.md` are build products. The sources are the two CSVs and the app under `build/`; `python3 build/build.py` regenerates the page, `--check` validates without writing, `--watch` rebuilds on any change to a source CSV. The build refuses a broken source rather than publishing one: it reports every problem it finds, writes nothing, and exits non-zero, so a mistyped date or a citation number with no endnote can never reach the page.
- **Deliverable:** one self-contained HTML file — React 18 + htm inlined and the CSV embedded, so it opens from disk with no network, server or build step.
- **Data pipeline:** `hrw_india_timeline.csv` (202 rows) → interactive timeline cropped to `2014-04-01` onward = 186 events → `hrw_india_timeline.md` exports the full table for spreadsheet and plotting use.
- **Canvas:** chronological by default — 2014 at the reading-start edge, panning away from it moves toward today. Uniform 380px per month. A January tick carries the year alone, set large in the serif face so each year can be picked out at a glance; the other months keep their full "2026 October" label. The canvas inset tracks the measured rail width, so the two never drift apart.
- **Swimlanes:** one lane per category. Same-month, same-category events expand horizontally around their month, or open a second sub-row inside that lane when horizontal room runs out. The whole category container is a single light colour, so each category reads as one seamless bar separated from the next by a hairline — never a striped or tinted field. The lane stack ends on the top border of the logo and source block, so the page never scrolls vertically and the axis rule runs unbroken across the foot of the app.
- **Attribution:** a visible source line naming the report and linking to it. The organisation's mark appears once, in the foot of the category rail. No lockup in the header.
- **A year-only event wears the year, not a date.** Where the report dates an event only to a year, the card shows the year alone, set in the serif face, and stands in the middle of its own year — placed within the year, but never pinned to a month it never had. The axis still spans the real months of the record.
- **One category key, and it is a control.** The frozen rail is the only category list. Clicking a category name collapses its row to a thin bar with no cards visible, and the remaining rows expand to fill the freed height; clicking again restores it. The header offers "Expand all rows" whenever anything is collapsed. Cards carry a quiet small-caps category label so a copied card stays self-describing. No second legend strip, and no dimming — a hidden row is hidden.
- **Header is a masthead, not a toolbar.** Title, event count and span, then the controls: "Jump to year", then the search field. No logo plate, no download link, no direction hint — the axis already says which way time runs.
- **One mark, in the margin.** The Human Rights Watch mark — a blue square (`#3070C7`) with "HUMAN / RIGHTS / WATCH" in letterspaced white, drawn as inline SVG — appears once, at full opacity, in the foot of the category rail directly above the source citation. Scattering marks across the background was tried and rejected: the organisation's identity belongs in one place, not repeated across the data.
- **Search is a jump, not a filter.** Typing ranks every event by relevance — title matches outrank entity, category and summary matches — and lists them in a dropdown. Choosing a result scrolls the timeline to that card and opens its detail. The timeline itself is never dimmed by a search, and neither are cards: a collapsed lane removes its cards from the render entirely — a hidden row is hidden, not dimmed.
- **Hover tints, it does not explain.** Each category has a fixed light tint (the colour at ~7% over white) used as the card's hover background, so hovering identifies a category at a glance without a popover. The lane background stays a single neutral for every category: colour belongs to the card, never to the container behind it.
- **Keyboard-first cards:** every event card is a real `<button>` with an `aria-label` of date, category and title. The detail drawer is a `role="dialog"` with `aria-modal`, focus moved in on open, restored on close, and Tab trapped inside.
- **Direction is read from the years, not captioned:** the axis carries no end labels — the years themselves say which way time runs. There is no separate year axis — the year appears in the month labels and, on its own and large, at each January tick.
- **Search:** one field in the header, ranked by relevance across title, entities, summary, category and date. Enter or a click jumps to the event; the timeline is never dimmed by a query.
- **Every card carries its own coloured top border.** A shared rule across a group of same-month cards was rejected — it made two separate cards read as one long border. Same-month cards instead sit shoulder to shoulder (5px apart, against 12px between months), so a cluster reads as a bundle without any shared edge.
- **Tokens, not literals:** spacing (`--s-1`…`--s-6`), motion (`--fast`/`--slow`/`--ease`), structure (`--header-h`, `--rail-w`) and type (`--t-*`) are all custom properties, so the rail, the drawer and the breakpoints stay in step.
- **Sources & citations.** The detail pane carries a "Sources & Citations" block under the event summary: every footnote the report attaches to that event, by number, with the endnote text exactly as printed and its URL rendered as an external link. A footnote that reads only "Ibid." shows the note it refers to rather than the word, so the reader never meets a citation they cannot follow. Where the report attaches no endnote to an event, the block says "No specific endnote cited in report" — it never guesses a source.
- **Endnotes are transcribed, not authored.** All 458 endnotes are extracted verbatim from the report's own endnotes section and embedded in the file as `CITATIONS`; a footnote number is a key into that map, never a paraphrase. The event-to-footnote mapping is recorded per row in the "Citation Numbers" column of `hrw_india_timeline.csv` and the full endnote list lives in `hrw_citations.csv`.
- **The background curves are data, not decoration — overview only.** V-Dem v16 annual scores (2013–2025, `src/data/vdemIndia.json`, generated by `build/vdem_extract.py`) run behind the overview's marks as quiet horizon ribbons in each lane's own hue — a low area wash and a hairline stroke, no y-axis, no gridlines, no badges; one hairline and one plain-English callout on hover. The live view carries no curves. The ribbons hold their first score flat to April 2014 and their last score flat to the newest record edge — no fade, no hard stop; 2026 is unrated until v17 ships in March 2027 — and mirror with the canvas so they always slope the way time runs. All decorative SVG is `pointer-events: none`. Methodology: the options menu's "About the background curves" section.
- **Motion is functional and optional:** 160ms for state changes, 240ms for the drawer, one ease-out quint; `prefers-reduced-motion` disables both the transitions and the smooth scrolling.
