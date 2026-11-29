# Build

The timeline is generated. **Never hand-edit `hrw_india_timeline.html`** — it is
overwritten on every build. Edit the sources and re-run the generator.

```
python3 build/build.py            # build the page and the markdown table
python3 build/build.py --check    # validate the sources, write nothing
python3 build/build.py --watch    # rebuild whenever either source CSV changes
```

## Sources

| File | What it holds |
|---|---|
| `hrw_india_timeline.csv` | the events: `Date`, `Date Precision`, `Event Title`, `Category`, `Key Entities`, `Event Summary`, `Citation Numbers` |
| `hrw_citations.csv` | the endnotes: `Citation_Number`, `Date`, `Date Precision`, `Citation_Text` (verbatim from the report); `Date` and `Date Precision` stay blank for undated citations such as statutes |

`Citation Numbers` holds the superscript footnote numbers the report attaches to
that event, separated by semicolons (`142; 143`), blank when the report attaches
none. Every number must exist in `hrw_citations.csv`.

## Parts

| File | What it is |
|---|---|
| `build/app.html` | the page template, with `__FONTS__`, `__CSV__`, `__REACT__`, `__REACTDOM__`, `__HTM__`, `__D3__`, `__APP__` and `__CITATIONS__` slots |
| `build/app.js` | the application: layout, swimlanes, search, drawer, the Sources & Citations pane |
| `build/vendor/` | React 18, ReactDOM, htm, D3 v7 and the base64 web fonts — all pinned here so the build needs no network |
| `build/og.html` | the OpenGraph image source (1200×630): render it in a browser and save as `build/assets/og.png` |
| `build/assets/` | files served from the site root — `favicon.svg` + PNG fallbacks, `apple-touch-icon.png`, `og.png`; copied into `public/` on every build |

## What the generator refuses

The build reports **every** problem it finds, writes nothing, and exits non-zero.
A broken source can never overwrite a working page.

- a missing or renamed column in either CSV
- a date that is not `YYYY-MM-DD`, or a month/day outside the calendar
- a `Date Precision` that is not `Year`, `Month` or `Exact`
- a `Year` or `Month` event carrying a day other than `01`
- an empty title, category or summary
- a citation number that is not in `hrw_citations.csv` — the anti-hallucination guard
- a duplicated or non-contiguous citation number, or an empty endnote
- a source containing `</script`, which would break the page
- an unfilled placeholder, a missing or unbalanced script element
- app JavaScript that does not parse (checked with `node --check` when node is installed)

Output is written through a temporary file and moved into place, so an
interrupted run cannot leave a truncated page.

## What it writes

| File | What it is |
|---|---|
| `hrw_india_timeline.html` | the page, and the single source of truth |
| `hrw_india_timeline.md` | the same events as a markdown table |
| `public/index.html` | the copy the Cloudflare Worker serves — regenerated too, so the deployed page can never lag the source |

Because `public/` is gitignored, a fresh checkout has no deploy copy: the
Workers build command should be `python3 build/build.py` so the copy is
created before the assets are uploaded.

## Changing the app

Edit `build/app.js` (the application) or `build/app.html` (the page shell), then
run `python3 build/build.py`. The generator validates the result, so a mistake in
the app source is caught at build time rather than in the browser.

The `CITATIONS` map inside `build/app.js` is filled at build time from
`hrw_citations.csv`; do not edit it in the built file — change the CSV and rebuild.
