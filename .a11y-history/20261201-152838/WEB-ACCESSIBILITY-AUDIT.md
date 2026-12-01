# Web Accessibility Audit

An audit of web content, run on 2026-12-01. Read the executive summary for the verdict, the priorities section for what to do first, and the findings tables for detail.

## Metadata

What was audited, with what, and under which settings.

| Field | Value |
|---|---|
| Date | 2026-12-01 |
| Scope | 5 items |
| Skills run | web-accessibility-wizard |
| Tooling | node v26.13.1 |
| Scan configuration | defaults, no config file found |
| Checks counted | 28 |

Audited:

- `15 browser states: desktop/mobile, light/dark/black-and-white, English/Hindi/Urdu, overview/menu/drawer/citations open`
- `build/app.html`
- `build/app.js`
- `hrw_india_timeline.html`
- `public/index.html`

## Executive summary

Fail. Critical or serious findings must be fixed before this ships.

The headline numbers for this run.

| Measure | Value |
|---|---|
| Score | 54 out of 100 |
| Grade | F |
| Findings | 18 |
| Blocking (critical plus serious) | 9 |
| Verdict | Fail |

## Severity breakdown

Counts by severity, highest impact first.

| Severity | Count | What it means |
|---|---:|---|
| critical | 1 | Blocks a person from completing the task |
| serious | 8 | Major barrier with a difficult workaround |
| moderate | 8 | Real friction, workaround exists |
| minor | 1 | Noticeable but rarely blocking |

## Findings

18 findings, ordered by severity then by rule.

### Critical (1)

Each row names the rule, the criterion it fails, where it is, and what to change.

| Rule | WCAG | Location | Problem | Fix |
|---|---|---|---|---|
| `HRW-001` | 1.3.1 A | build/app.js:2878-2915 (.scroller/.canvas timeline) | The core timeline has no semantic linear equivalent, so blind users cannot browse the event record as structured content. | Add a synchronized Event list view containing exactly the 186 dated non-citation events in chronological order, grouped under year headings, with full event titles and summaries in normal document flow. Reuse the same event objects, translations, search results, selection state and Drawer. |

### Serious (8)

Each row names the rule, the criterion it fails, where it is, and what to change.

| Rule | WCAG | Location | Problem | Fix |
|---|---|---|---|---|
| `HRW-002` | 2.4.3 A | build/app.js:2900-2914 (lane/card rendering) | Keyboard focus follows lane grouping rather than chronology, so event order jumps across years and then back in time. | Use the Event list as the primary chronological keyboard path; in the canvas, consider DOM ordering or roving navigation that follows time within the active direction rather than lane completion order. |
| `HRW-003` | 2.5.8 AA | build/app.js:1339-1365 and overview rendering (scaled .ov-cat/.card controls) | Overview event miniatures and several V-Dem index controls are far below the 24 by 24 CSS pixel minimum target size. | Do not expose scaled miniature cards as independent controls, or provide a correctly sized overview interaction surface. Give V-Dem index controls at least 24 by 24 CSS pixels using min-inline-size/min-block-size and padding rather than fixed shrinking dimensions. |
| `HRW-004` | 1.4.3 AA | build/app.html:262,368,761 and related theme tokens | Multiple visible controls and counts fail the 4.5:1 normal-text contrast requirement in one or more themes or states. | Revise the underlying color tokens rather than patching individual elements: raise contrast for the overview/timeline header button, collapsed citations count, citation sort control, citation close name and rail count in light, dark and black-and-white themes; then rerun axe in every theme. |
| `HRW-005` | 1.3.2 A | build/app.js:922,1696; modal open state for .drawer and .mmenu | The event Drawer and mobile menu claim to be modal but do not inert the page background. | Prefer a native modal \<dialog> where compatible with the layout; otherwise restructure the overlay outside the page root and apply inert to every sibling/background region while either overlay is open. Keep the existing focus trap, Escape behavior and focus restoration. |
| `HRW-006` | 4.1.2 A | build/app.js:1696 | The mobile menu dialog has no accessible name. | Add a visible or visually hidden heading such as Menu/options and reference it with aria-labelledby, or add a translated aria-label. Do not reuse the event Drawer close label for this purpose. |
| `HRW-007` | 2.5.3 A | build/app.js:1700 | The mobile menu close button is announced as closing the detail panel, not the menu. | Give the menu close button its own translated accessible name, visually consistent with its actual action, such as Close menu. |
| `HRW-008` | 2.4.1 A | build/app.html document shell and build/app.js App layout | There is no skip link or other bypass mechanism around repeated header, lane and citation controls. | Add a visible-on-focus skip link to the main event content, with the target programmatically focusable using tabindex="-1". After the Event list exists, target its first meaningful heading/control rather than the entire region when that gives the better sequential-focus position. |
| `HRW-009` | 4.1.3 AA | build/app.js search, language loading, citations and view switching code | Important status changes are not announced because the initial page has no live region. | Add centralized polite and assertive visually hidden live regions. Debounce and announce search result counts, empty search results, language loading/completion, overview/timeline/list view changes, citation expansion and loading/error states. Coordinate updates so messages are not written into inert DOM. |

### Moderate (8)

Each row names the rule, the criterion it fails, where it is, and what to change.

| Rule | WCAG | Location | Problem | Fix |
|---|---|---|---|---|
| `HRW-010` | 1.3.1 A | build/app.html document shell and build/app.js App layout | The page lacks a main landmark and most content is not organized by a heading outline. | Wrap the primary timeline/list content in one \<main> landmark, keep one page-level h1, and add a logical h2/h3 structure for the event record, years, citations, methodology and colophon without overusing region landmarks. |
| `HRW-011` | 4.1.2 A | build/app.js:1774,1816 | Several controls retain aria-controls references to elements absent from the DOM while collapsed. | Only emit aria-controls when the controlled element exists, or keep the controlled element in the DOM in a properly hidden state. Apply this consistently to the overview toggle and both search combobox instances. |
| `HRW-012` | 4.1.2 A | build/app.js:1707-1737 | Selected theme and language states in the mobile menu are visual only and are not programmatically exposed. | Expose state with appropriate native or ARIA semantics. Use radio-group-like semantics for single-choice theme/language selection or aria-pressed only where the control is truly a toggle; do not rely on the check mark and active class alone. |
| `HRW-013` | 3.1.1 A | build/app.html head metadata and build/app.js language switching | The document title remains English after switching to Hindi, Urdu or another interface language. | Translate or localize document.title through the same strings pipeline used by the masthead, preserving a concise unique page title and direction/language metadata. |
| `HRW-014` | 2.4.4 A | build/app.js:129,1744,1753,1757,1759,2864-2867,2876 | Links that open in a new tab do not warn users before activation. | Add a concise translated new-tab warning to the accessible name or adjacent visible text for external links and citation URLs; use one shared pattern rather than repeating inconsistent labels. |
| `HRW-015` | 2.1.1 A | build/app.js scroller keyboard handlers and timeline interaction model | Keyboard panning of the spatial timeline is not discoverable and there is no visible instruction or equivalent control for moving through the canvas. | Provide visible instructions and native previous/next or year-jump controls that move the timeline predictably. The Event list will supply the semantic alternative, but keyboard users of the canvas still need an operable and discoverable navigation path. |
| `HRW-016` | 1.3.1 A | build/app.js mobile menu section titles and rail/lane headings | Repeated controls are grouped visually but not exposed as lists or headed sections with consistent semantics. | Use real headings for menu sections and appropriate ul/ol/li markup for repeated contiguous choices where the order or count is meaningful. Preserve Safari list semantics when CSS removes list markers. |
| `HRW-017` | 1.1.1 A | build/app.js V-Dem overview visualization | The V-Dem index visualization lacks a concise text alternative explaining what the curves mean and how to access the values. | Provide a figure/figcaption or aria-describedby explanation near the visualization, plus a semantic table or list alternative for the plotted yearly values. Keep the existing methodology text, but connect it programmatically to the visual. |

### Minor (1)

Each row names the rule, the criterion it fails, where it is, and what to change.

| Rule | WCAG | Location | Problem | Fix |
|---|---|---|---|---|
| `HRW-018` | 2.4.7 AA | build/app.html focus-visible styles across themes | Focus indication exists, but its contrast and consistency across all themes and colored lane surfaces have not yet been verified. | During Phase 3, measure focus-outline contrast against adjacent colors in light, dark and black-and-white themes; provide a forced-colors-compatible outline fallback if box-shadow is relied on. |

## Remediation priorities

Fix these components first. Each one carries the same defect in several places, so one fix clears every instance.

| Component | Instances | Worst severity | Rules |
|---|---:|---|---|
| Timeline canvas | 3 | critical | `HRW-001`, `HRW-002`, `HRW-015` |
| Mobile menu | 3 | serious | `HRW-006`, `HRW-007`, `HRW-012` |
| Page structure | 2 | serious | `HRW-008`, `HRW-010` |

Then the 9 remaining blocking findings, in this order:

1. `HRW-001` at build/app.js:2878-2915 (.scroller/.canvas timeline). Add a synchronized Event list view containing exactly the 186 dated non-citation events in chronological order, grouped under year headings, with full event titles and summaries in normal document flow. Reuse the same event objects, translations, search results, selection state and Drawer.
2. `HRW-002` at build/app.js:2900-2914 (lane/card rendering). Use the Event list as the primary chronological keyboard path; in the canvas, consider DOM ordering or roving navigation that follows time within the active direction rather than lane completion order.
3. `HRW-003` at build/app.js:1339-1365 and overview rendering (scaled .ov-cat/.card controls). Do not expose scaled miniature cards as independent controls, or provide a correctly sized overview interaction surface. Give V-Dem index controls at least 24 by 24 CSS pixels using min-inline-size/min-block-size and padding rather than fixed shrinking dimensions.
4. `HRW-004` at build/app.html:262,368,761 and related theme tokens. Revise the underlying color tokens rather than patching individual elements: raise contrast for the overview/timeline header button, collapsed citations count, citation sort control, citation close name and rail count in light, dark and black-and-white themes; then rerun axe in every theme.
5. `HRW-005` at build/app.js:922,1696; modal open state for .drawer and .mmenu. Prefer a native modal \<dialog> where compatible with the layout; otherwise restructure the overlay outside the page root and apply inert to every sibling/background region while either overlay is open. Keep the existing focus trap, Escape behavior and focus restoration.
6. `HRW-006` at build/app.js:1696. Add a visible or visually hidden heading such as Menu/options and reference it with aria-labelledby, or add a translated aria-label. Do not reuse the event Drawer close label for this purpose.
7. `HRW-007` at build/app.js:1700. Give the menu close button its own translated accessible name, visually consistent with its actual action, such as Close menu.
8. `HRW-008` at build/app.html document shell and build/app.js App layout. Add a visible-on-focus skip link to the main event content, with the target programmatically focusable using tabindex="-1". After the Event list exists, target its first meaningful heading/control rather than the entire region when that gives the better sequential-focus position.
9. `HRW-009` at build/app.js search, language loading, citations and view switching code. Add centralized polite and assertive visually hidden live regions. Debounce and announce search result counts, empty search results, language loading/completion, overview/timeline/list view changes, citation expansion and loading/error states. Coordinate updates so messages are not written into inert DOM.

The remaining 9 moderate and minor findings can follow in normal work.

## What passed

10 checks ran and found nothing.

- Build validation: 202 CSV events parsed, 458 endnotes validated, 255 cited endnotes, no validation errors
- Cards are native button elements with descriptive date/category/title accessible names
- Drawer Escape closes the dialog and focus returns to the invoking control
- Drawer implements a focus trap and focus restoration
- Forced-colors smoke check did not reveal an immediate blocking loss of the main controls
- No horizontal page overflow at a 320 CSS pixel viewport in the tested states
- Search combobox aria-expanded, aria-activedescendant, keyboard selection and Escape focus return behaved correctly in scripted browser checks
- Urdu html lang and dir attributes switch correctly; 201 UI strings were translated
- Uses lang/dir switching and localized UI string infrastructure for 13 languages
- prefers-reduced-motion support is partially present

## Needs a human

Items a skill could not decide, or could not check automatically.

- **web-accessibility-wizard**: VoiceOver in Safari was not run in this baseline audit; findings marked high confidence are browser-observed or axe-measured, while screen-reader-specific outcomes remain to be verified manually after remediation.
- **web-accessibility-wizard**: The audit evaluated the unmodified generated HTML output, but source locations point to build/app.js and build/app.html because generated files must not be edited directly.
- **web-accessibility-wizard**: The visual timeline contains 186 dated non-citation events from April 2014 onward. Citations/endnotes are supporting evidence, not part of the requested 186-event semantic equivalent.
- **web-accessibility-wizard**: Axe-core catches only part of WCAG conformance. The critical semantic-equivalence and interaction-order findings are manual/expert findings even where no axe rule fired.
- **web-accessibility-wizard**: Modern Web Guidance informed the report structure and remediation direction, especially the preference for native landmarks/lists/dialog behavior, skip-link focus targets, centralized live regions and minimum 24 by 24 CSS pixel targets.

## Next steps

1. Fix the 9 blocking findings above, starting with any repeated component.
2. Re-run this audit and check the delta section for regressions.
3. Wire the scan into continuous integration so the next regression is caught before review.

Automated checks find a minority of accessibility barriers. A passing score is a floor, not a guarantee.

## Findings data

The merged findings, embedded so the next run can compute a delta without parsing this document.

```json a11y-findings
{
  "skills": [
    "web-accessibility-wizard"
  ],
  "scope": [
    "15 browser states: desktop/mobile, light/dark/black-and-white, English/Hindi/Urdu, overview/menu/drawer/citations open",
    "build/app.html",
    "build/app.js",
    "hrw_india_timeline.html",
    "public/index.html"
  ],
  "findings": [
    {
      "rule": "HRW-001",
      "wcag": "1.3.1 A",
      "severity": "critical",
      "location": "build/app.js:2878-2915 (.scroller/.canvas timeline)",
      "summary": "The core timeline has no semantic linear equivalent, so blind users cannot browse the event record as structured content.",
      "fix": "Add a synchronized Event list view containing exactly the 186 dated non-citation events in chronological order, grouped under year headings, with full event titles and summaries in normal document flow. Reuse the same event objects, translations, search results, selection state and Drawer.",
      "evidence": "The 186 event cards are absolutely positioned buttons inside a horizontally scrolling spatial canvas. Their accessible names expose date, category and title, but not the summary or reading order of the record.",
      "component": "Timeline canvas",
      "foundBy": [
        "web-accessibility-wizard"
      ]
    },
    {
      "rule": "HRW-002",
      "wcag": "2.4.3 A",
      "severity": "serious",
      "location": "build/app.js:2900-2914 (lane/card rendering)",
      "summary": "Keyboard focus follows lane grouping rather than chronology, so event order jumps across years and then back in time.",
      "fix": "Use the Event list as the primary chronological keyboard path; in the canvas, consider DOM ordering or roving navigation that follows time within the active direction rather than lane completion order.",
      "evidence": "Observed Tab order: overview, search, menu, then lane/collapse controls and all cards in the first lane before later-lane events. The first event card is reached after 12 visible tab stops.",
      "component": "Timeline canvas",
      "foundBy": [
        "web-accessibility-wizard"
      ]
    },
    {
      "rule": "HRW-003",
      "wcag": "2.5.8 AA",
      "severity": "serious",
      "location": "build/app.js:1339-1365 and overview rendering (scaled .ov-cat/.card controls)",
      "summary": "Overview event miniatures and several V-Dem index controls are far below the 24 by 24 CSS pixel minimum target size.",
      "fix": "Do not expose scaled miniature cards as independent controls, or provide a correctly sized overview interaction surface. Give V-Dem index controls at least 24 by 24 CSS pixels using min-inline-size/min-block-size and padding rather than fixed shrinking dimensions.",
      "evidence": "Measured overview event targets were approximately 1 by 122 CSS pixels; some V-Dem controls measured about 14 CSS pixels high.",
      "component": "Timeline overview",
      "foundBy": [
        "web-accessibility-wizard"
      ]
    },
    {
      "rule": "HRW-004",
      "wcag": "1.4.3 AA",
      "severity": "serious",
      "location": "build/app.html:262,368,761 and related theme tokens",
      "summary": "Multiple visible controls and counts fail the 4.5:1 normal-text contrast requirement in one or more themes or states.",
      "fix": "Revise the underlying color tokens rather than patching individual elements: raise contrast for the overview/timeline header button, collapsed citations count, citation sort control, citation close name and rail count in light, dark and black-and-white themes; then rerun axe in every theme.",
      "evidence": "Axe measured the overview/timeline header button at about 4.48:1, collapsed citations count at about 3.94:1, and four additional failures in the open-citations state.",
      "component": "Theme tokens",
      "foundBy": [
        "web-accessibility-wizard"
      ]
    },
    {
      "rule": "HRW-005",
      "wcag": "1.3.2 A",
      "severity": "serious",
      "location": "build/app.js:922,1696; modal open state for .drawer and .mmenu",
      "summary": "The event Drawer and mobile menu claim to be modal but do not inert the page background.",
      "fix": "Prefer a native modal <dialog> where compatible with the layout; otherwise restructure the overlay outside the page root and apply inert to every sibling/background region while either overlay is open. Keep the existing focus trap, Escape behavior and focus restoration.",
      "evidence": "With both dialogs open in turn, the scroller, rail and topbar still reported inert: false, leaving background content in the accessibility tree and keyboard/browser navigation path.",
      "component": "Drawer and mobile menu",
      "foundBy": [
        "web-accessibility-wizard"
      ]
    },
    {
      "rule": "HRW-006",
      "wcag": "4.1.2 A",
      "severity": "serious",
      "location": "build/app.js:1696",
      "summary": "The mobile menu dialog has no accessible name.",
      "fix": "Add a visible or visually hidden heading such as Menu/options and reference it with aria-labelledby, or add a translated aria-label. Do not reuse the event Drawer close label for this purpose.",
      "evidence": "The element is <div class=\"mmenu\" role=\"dialog\" aria-modal=\"true\"> with no aria-label or aria-labelledby.",
      "component": "Mobile menu",
      "foundBy": [
        "web-accessibility-wizard"
      ]
    },
    {
      "rule": "HRW-007",
      "wcag": "2.5.3 A",
      "severity": "serious",
      "location": "build/app.js:1700",
      "summary": "The mobile menu close button is announced as closing the detail panel, not the menu.",
      "fix": "Give the menu close button its own translated accessible name, visually consistent with its actual action, such as Close menu.",
      "evidence": "aria-label uses T[\"drawer-close-aria\"] on .mmenu-x, so the control inherits the Drawer's label.",
      "component": "Mobile menu",
      "foundBy": [
        "web-accessibility-wizard"
      ]
    },
    {
      "rule": "HRW-008",
      "wcag": "2.4.1 A",
      "severity": "serious",
      "location": "build/app.html document shell and build/app.js App layout",
      "summary": "There is no skip link or other bypass mechanism around repeated header, lane and citation controls.",
      "fix": "Add a visible-on-focus skip link to the main event content, with the target programmatically focusable using tabindex=\"-1\". After the Event list exists, target its first meaningful heading/control rather than the entire region when that gives the better sequential-focus position.",
      "evidence": "No skip link was present. Initial visible keyboard inventory was about 197 controls, rising to 657 when citations were open.",
      "component": "Page structure",
      "foundBy": [
        "web-accessibility-wizard"
      ]
    },
    {
      "rule": "HRW-009",
      "wcag": "4.1.3 AA",
      "severity": "serious",
      "location": "build/app.js search, language loading, citations and view switching code",
      "summary": "Important status changes are not announced because the initial page has no live region.",
      "fix": "Add centralized polite and assertive visually hidden live regions. Debounce and announce search result counts, empty search results, language loading/completion, overview/timeline/list view changes, citation expansion and loading/error states. Coordinate updates so messages are not written into inert DOM.",
      "evidence": "Initial scan found liveRegionCount: 0 even though search results, language changes and overlay states update without a page navigation.",
      "component": "Status announcements",
      "foundBy": [
        "web-accessibility-wizard"
      ]
    },
    {
      "rule": "HRW-010",
      "wcag": "1.3.1 A",
      "severity": "moderate",
      "location": "build/app.html document shell and build/app.js App layout",
      "summary": "The page lacks a main landmark and most content is not organized by a heading outline.",
      "fix": "Wrap the primary timeline/list content in one <main> landmark, keep one page-level h1, and add a logical h2/h3 structure for the event record, years, citations, methodology and colophon without overusing region landmarks.",
      "evidence": "Observed landmarks were essentially header/nav plus dialog/region overlays; there was no <main>. The visible masthead clones duplicate h1 semantics unless hidden correctly.",
      "component": "Page structure",
      "foundBy": [
        "web-accessibility-wizard"
      ]
    },
    {
      "rule": "HRW-011",
      "wcag": "4.1.2 A",
      "severity": "moderate",
      "confidence": "medium",
      "location": "build/app.js:1774,1816",
      "summary": "Several controls retain aria-controls references to elements absent from the DOM while collapsed.",
      "fix": "Only emit aria-controls when the controlled element exists, or keep the controlled element in the DOM in a properly hidden state. Apply this consistently to the overview toggle and both search combobox instances.",
      "evidence": "The overview button references timeline-overview when closed, and closed search inputs reference search-results-* IDs that are not rendered. Most audited states had about three invalid references.",
      "component": "ARIA wiring",
      "foundBy": [
        "web-accessibility-wizard"
      ]
    },
    {
      "rule": "HRW-012",
      "wcag": "4.1.2 A",
      "severity": "moderate",
      "location": "build/app.js:1707-1737",
      "summary": "Selected theme and language states in the mobile menu are visual only and are not programmatically exposed.",
      "fix": "Expose state with appropriate native or ARIA semantics. Use radio-group-like semantics for single-choice theme/language selection or aria-pressed only where the control is truly a toggle; do not rely on the check mark and active class alone.",
      "evidence": "Theme and language buttons use an .active class plus aria-hidden check mark. Time direction exposes aria-pressed, but theme and language do not expose equivalent state.",
      "component": "Mobile menu",
      "foundBy": [
        "web-accessibility-wizard"
      ]
    },
    {
      "rule": "HRW-013",
      "wcag": "3.1.1 A",
      "severity": "moderate",
      "location": "build/app.html head metadata and build/app.js language switching",
      "summary": "The document title remains English after switching to Hindi, Urdu or another interface language.",
      "fix": "Translate or localize document.title through the same strings pipeline used by the masthead, preserving a concise unique page title and direction/language metadata.",
      "evidence": "Urdu verification found correct html lang/dir behavior, but the browser title stayed in English while 201 UI strings were translated.",
      "component": "Internationalization",
      "foundBy": [
        "web-accessibility-wizard"
      ]
    },
    {
      "rule": "HRW-014",
      "wcag": "2.4.4 A",
      "severity": "moderate",
      "location": "build/app.js:129,1744,1753,1757,1759,2864-2867,2876",
      "summary": "Links that open in a new tab do not warn users before activation.",
      "fix": "Add a concise translated new-tab warning to the accessible name or adjacent visible text for external links and citation URLs; use one shared pattern rather than repeating inconsistent labels.",
      "evidence": "The initial audit found four new-tab links and zero with a new-tab notice; additional external links repeat the same pattern in the menu and colophon.",
      "component": "External links",
      "foundBy": [
        "web-accessibility-wizard"
      ]
    },
    {
      "rule": "HRW-015",
      "wcag": "2.1.1 A",
      "severity": "moderate",
      "confidence": "medium",
      "location": "build/app.js scroller keyboard handlers and timeline interaction model",
      "summary": "Keyboard panning of the spatial timeline is not discoverable and there is no visible instruction or equivalent control for moving through the canvas.",
      "fix": "Provide visible instructions and native previous/next or year-jump controls that move the timeline predictably. The Event list will supply the semantic alternative, but keyboard users of the canvas still need an operable and discoverable navigation path.",
      "evidence": "Manual scripted keyboard checks confirmed focus movement and dialog Escape behavior, but the canvas's arrow-key spatial navigation is not exposed in visible text or control names.",
      "component": "Timeline canvas",
      "foundBy": [
        "web-accessibility-wizard"
      ]
    },
    {
      "rule": "HRW-016",
      "wcag": "1.3.1 A",
      "severity": "moderate",
      "location": "build/app.js mobile menu section titles and rail/lane headings",
      "summary": "Repeated controls are grouped visually but not exposed as lists or headed sections with consistent semantics.",
      "fix": "Use real headings for menu sections and appropriate ul/ol/li markup for repeated contiguous choices where the order or count is meaningful. Preserve Safari list semantics when CSS removes list markers.",
      "evidence": "Menu groups are div-based .mmenu-sec sections with div titles; event cards are a flat sequence of buttons rather than a list.",
      "component": "Content structure",
      "foundBy": [
        "web-accessibility-wizard"
      ]
    },
    {
      "rule": "HRW-017",
      "wcag": "1.1.1 A",
      "severity": "moderate",
      "confidence": "medium",
      "location": "build/app.js V-Dem overview visualization",
      "summary": "The V-Dem index visualization lacks a concise text alternative explaining what the curves mean and how to access the values.",
      "fix": "Provide a figure/figcaption or aria-describedby explanation near the visualization, plus a semantic table or list alternative for the plotted yearly values. Keep the existing methodology text, but connect it programmatically to the visual.",
      "evidence": "The scrub panel exposes some compared values when operated, but the underlying chart shape and full data series have no structured equivalent.",
      "component": "V-Dem visualization",
      "foundBy": [
        "web-accessibility-wizard"
      ]
    },
    {
      "rule": "HRW-018",
      "wcag": "2.4.7 AA",
      "severity": "minor",
      "confidence": "medium",
      "location": "build/app.html focus-visible styles across themes",
      "summary": "Focus indication exists, but its contrast and consistency across all themes and colored lane surfaces have not yet been verified.",
      "fix": "During Phase 3, measure focus-outline contrast against adjacent colors in light, dark and black-and-white themes; provide a forced-colors-compatible outline fallback if box-shadow is relied on.",
      "evidence": ":focus-visible rules are present and keyboard focus is generally visible in the default theme, but the audit did not establish 3:1 contrast for every state.",
      "component": "Focus indication",
      "foundBy": [
        "web-accessibility-wizard"
      ]
    }
  ],
  "passed": [
    "Build validation: 202 CSV events parsed, 458 endnotes validated, 255 cited endnotes, no validation errors",
    "Cards are native button elements with descriptive date/category/title accessible names",
    "Drawer Escape closes the dialog and focus returns to the invoking control",
    "Drawer implements a focus trap and focus restoration",
    "Forced-colors smoke check did not reveal an immediate blocking loss of the main controls",
    "No horizontal page overflow at a 320 CSS pixel viewport in the tested states",
    "Search combobox aria-expanded, aria-activedescendant, keyboard selection and Escape focus return behaved correctly in scripted browser checks",
    "Urdu html lang and dir attributes switch correctly; 201 UI strings were translated",
    "Uses lang/dir switching and localized UI string infrastructure for 13 languages",
    "prefers-reduced-motion support is partially present"
  ],
  "notes": [
    {
      "skill": "web-accessibility-wizard",
      "note": "VoiceOver in Safari was not run in this baseline audit; findings marked high confidence are browser-observed or axe-measured, while screen-reader-specific outcomes remain to be verified manually after remediation."
    },
    {
      "skill": "web-accessibility-wizard",
      "note": "The audit evaluated the unmodified generated HTML output, but source locations point to build/app.js and build/app.html because generated files must not be edited directly."
    },
    {
      "skill": "web-accessibility-wizard",
      "note": "The visual timeline contains 186 dated non-citation events from April 2014 onward. Citations/endnotes are supporting evidence, not part of the requested 186-event semantic equivalent."
    },
    {
      "skill": "web-accessibility-wizard",
      "note": "Axe-core catches only part of WCAG conformance. The critical semantic-equivalence and interaction-order findings are manual/expert findings even where no axe rule fired."
    },
    {
      "skill": "web-accessibility-wizard",
      "note": "Modern Web Guidance informed the report structure and remediation direction, especially the preference for native landmarks/lists/dialog behavior, skip-link focus targets, centralized live regions and minimum 24 by 24 CSS pixel targets."
    }
  ],
  "counts": {
    "critical": 1,
    "serious": 8,
    "moderate": 8,
    "minor": 1
  },
  "components": [
    {
      "component": "Timeline canvas",
      "count": 3,
      "worst": "critical",
      "rules": [
        "HRW-001",
        "HRW-002",
        "HRW-015"
      ]
    },
    {
      "component": "Mobile menu",
      "count": 3,
      "worst": "serious",
      "rules": [
        "HRW-006",
        "HRW-007",
        "HRW-012"
      ]
    },
    {
      "component": "Page structure",
      "count": 2,
      "worst": "serious",
      "rules": [
        "HRW-008",
        "HRW-010"
      ]
    }
  ],
  "score": 54,
  "grade": "F",
  "penalty": 64.9,
  "checks": 28,
  "generated": "2026-12-01",
  "template": "web"
}
```
