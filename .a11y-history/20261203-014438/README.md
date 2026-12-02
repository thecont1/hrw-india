# Timeline attribution and accessible Logbook copy verification

Evidence for moving the HRW mark and report source link into the Timeline entry of the menu's Views guide, and for identifying Logbook as the accessible view.

- `menu-attribution-check.mjs` / `.out`: focused English, Hindi, Urdu, mobile, and desktop assertions covering logo placement, report-link placement, footer removal, overflow, unresolved placeholders, and copy.
- `menu-views-all-langs.out`: all-12-language menu assertions.
- `axe-desktop-menu.json` / `axe-mobile-menu.json`: menu-open axe scans; zero violations. The remaining incomplete color-contrast probe is the pre-existing active-checkmark issue. Inline text links below 24px fall within the WCAG inline-target exception.
- PNGs: visual checks for grouping, measure, wrapping, and Urdu RTL mixed-direction rendering.
