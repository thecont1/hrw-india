# Menu Views verification — 20261203-011605

Evidence for replacing the menu's "About the background curves" section with the three-view "Views" guide and the inline Varieties of Democracy / V-Dem attribution link.

- `menu-views-check.mjs` / `menu-views-check.out`: focused English, Hindi, Urdu, mobile, and desktop assertions.
- `menu-views-all-langs.mjs`: all-language placeholder, link, direction-isolation, three-label, and overflow assertions.
- `axe-desktop-menu.json` / `axe-mobile-menu.json`: axe scans with the menu open; zero violations. The single incomplete color-contrast result is the pre-existing active-checkmark probe, not the new copy or link. Inline text links below 24px are within the WCAG inline-target exception.
- PNGs: visual checks of measure, wrapping, and RTL mixed-direction rendering.
