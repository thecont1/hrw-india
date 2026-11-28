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
- **Typography.** Fraunces (editorial serif) for the headline, year markers and emphasis; Inter for UI and body; DM Sans for compact lane labels and chip actions; JetBrains Mono with tabular figures for dates and counts. The serif is the voice of the publication; the sans is the voice of the instrument.
- **Structure.** One story per view. The swimlane timeline is the single organising idea — no dashboard furniture, no metric tiles, no nested cards. The frozen category rail and the axis are the only chrome.
- **Density without clutter.** 187 events across a ~52,000px canvas; the visible window stays quiet and readable rather than crowded.
- **Motion.** Functional only — horizontal panning, drawer slide, tooltip reveal. Nothing performs, and everything honours `prefers-reduced-motion`.
- **Anti-references.** Dense BI dashboard or admin UI; generic SaaS gradients and glassmorphism; neon/dark "activist" or agitprop styling — this subject must not borrow protest-poster aesthetics; hype-dataviz colour; nested-card soup; decorative animation; and spurious chart furniture (gauge dials, pie charts, big round percentage donuts) that decorates rather than explains.

### Design Principles

1. **The source is part of the interface.** Human Rights Watch attribution, the report title and a link stay visible. Every card traces to the report; no paraphrase, invented date or editorial emphasis appears in the UI that the report does not carry.
2. **Print, not dashboard.** Hairlines, serif emphasis, one organising idea, whitespace over panels. If a screen needs a tile, a metric card or a nested panel to make sense, the structure is wrong.
3. **Colour encodes, never decorates.** Greyscale chrome throughout; the seven category hues only ever identify a lane, and the lane name is always present beside them so hue is redundant.
4. **Show the shape before the detail.** The axis, the lane structure and the density of the record should read at a glance; a single event's detail is one click away and stays out of the way until asked for.
5. **Accessible by default.** WCAG 2.2 AA on every text tier, colourblind-safe redundancy, full keyboard paths, visible focus rings, reduced-motion support. Severity and category are never encoded by colour alone.

### Technical Notes

- **Deliverable:** one self-contained HTML file — React 18 + D3 v7 + htm inlined and the CSV embedded, so it opens from disk with no network, server or build step.
- **Data pipeline:** `hrw_india_timeline.csv` (203 rows) → cropped to `2014-01-01` onward = 187 events → `hrw_india_timeline.md` for spreadsheet and plotting use.
- **Canvas:** reverse chronological — newest month at x = 0, scrolling right moves back in time. Uniform 340px per month, ticks labelled "2026 October" → "2014 January".
- **Swimlanes:** one lane per category. Same-month, same-category events expand horizontally around their month, or open a second sub-row inside that lane when horizontal room runs out. Lane stack occupies ~90% of viewport height; the page never scrolls vertically.
- **Attribution:** blue HRW lockup in the header plus a visible source line naming the report and linking to it.
- **One category key, not two.** The frozen rail is the only category list and the only filter: clicking a lane toggles it (`aria-pressed`, dimmed row, "Show all categories" appears when anything is off). Cards carry a quiet small-caps category label so a copied card stays self-describing. No second legend strip.
- **Keyboard-first cards:** every event card is a real `<button>` with an `aria-label` of date, category and title. The detail drawer is a `role="dialog"` with `aria-modal`, focus moved in on open, restored on close, and Tab trapped inside.
- **Direction is stated, not assumed:** the axis carries `← NEWER` / `OLDER →` end labels because the timeline runs newest-first.
- **Search:** a single field in the header filters across title, entities, summary, category and date; matches stay lit, non-matches dim, Enter jumps to the first hit.
- **Same-month clusters are bracketed:** when one category has several events in one month, a bracket with the month label sits under the group, so a four-card spread is never mistaken for four months.
