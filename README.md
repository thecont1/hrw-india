# hrw-india

Interactive timeline page, deployed to https://hrw.thecontrarian.in as a
Cloudflare Worker serving static assets.

## Files

- `hrw_india_timeline.html` — the page (single source of truth, fully self-contained)
- `hrw_india_timeline.csv`, `hrw_citations.csv`, `hrw_india_timeline.md` — source data
- `wrangler.jsonc` — Worker config (assets dir `./public`, custom domain `hrw.thecontrarian.in`)
- `public/index.html` — generated copy of the page; **not committed** (see `.gitignore`)

## Deploy

Automatic: pushes to `main` trigger a Cloudflare Workers Builds deploy.

Manual:

```sh
mkdir -p public && cp hrw_india_timeline.html public/index.html
wrangler deploy
```

