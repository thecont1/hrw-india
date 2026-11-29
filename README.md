# hrw-india

Interactive timeline page, deployed to https://hrw.thecontrarian.in as a
Cloudflare Worker serving static assets.

## Files

- `hrw_india_timeline.html` — the page as one self-contained file: fonts and every language pack embedded, so it opens from disk with no network, server or build step.
  **Generated** — edit the CSVs or `build/` and run `python3 build/build.py`
- `hrw_india_timeline.csv`, `hrw_citations.csv`, `hrw_india_timeline.md` — source data
- `wrangler.jsonc` — Worker config (assets dir `./public`, custom domain `hrw.thecontrarian.in`)
- `public/index.html` — generated copy of the page that the Worker serves; **not committed** (see `.gitignore`)
- `build/` — the generator: `build.py`, the page shell `app.html`, the application `app.js`, and the vendored React/htm/fonts

## Deploy

Automatic: pushes to `main` trigger a Cloudflare Workers Builds deploy.

Manual:

```sh
python3 build/build.py     # writes hrw_india_timeline.html and public/index.html
wrangler deploy
```

`python3 build/build.py --watch` rebuilds whenever either source CSV changes;
`--check` validates the sources without writing anything. See `build/README.md`.

