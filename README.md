# Living Planet

**Where are the world's threatened animals recorded?** An interactive globe of IUCN-listed
Critically Endangered / Endangered / Vulnerable species, by country, built from open data.

> Observe. Understand. Protect.

This is deliberately small: **no servers, no database, no API keys.** A Node script pulls open data,
writes static JSON, and a plain HTML/JS site renders it. GitHub Actions refreshes the data weekly.

## What it does

- **Observatory** (`index.html`) — 3D-style globe, one marker per country sized by how many catalogued
  threatened species are recorded there; filter by group and IUCN status; searchable region index.
- **Species** (`species.html`) — searchable, filterable, sortable catalogue with photos and "load more".
  Each species opens a profile: description, IUCN status, taxonomy, top countries by record count.
- **Map** (`map.html`) — full-screen globe with the same filters; click a country for its species list.
- **About** (`about.html`) — methodology, sources, licensing, limitations.

### What it intentionally does *not* do
No live tracking, GPS positions, vitals, battery levels, migration paths, or population counts — none of that
is available from open sources, so none of it is shown. Everything is a **historical GBIF record**, not a
live position, and record counts reflect observer effort, not abundance.

## Data sources

| Source | Used for | Key needed |
|---|---|---|
| [GBIF](https://www.gbif.org) API | IUCN category, taxonomy, occurrence records by country | no |
| [Wikipedia](https://en.wikipedia.org) REST API | description + photo (CC BY-SA) | no |
| [Natural Earth](https://www.naturalearthdata.com) | country names and map coordinates | no |

The IUCN categories come via GBIF's Red List integration. eBird and iNaturalist were considered but
add nothing to "what is threatened where" and are not used.

## Run it locally

Requires Node 20+.

```bash
npm run ingest        # fetch data -> site/data/*.json (~10-15 min; PER_GROUP=5 npm run ingest for a quick run)
npm run serve         # http://localhost:8934
npm test              # unit tests for the pipeline helpers
```

`site/data/` is committed so the site works immediately after cloning.

### How ingestion works (`scripts/`)
1. **Discover** — per group × category (CR/EN/VU), the species with the most GBIF records.
2. **Enrich** — taxonomy + per-country record counts from GBIF.
3. **Describe** — description and photo from Wikipedia (throttled, cached between runs, failures non-fatal).
4. **Aggregate** — species→countries into per-country records using Natural Earth coordinates.

Retries with exponential backoff, request timeouts, honours `Retry-After`, bounded concurrency, de-duplication
by GBIF key, coordinate validation, and per-item error logging in `site/data/meta.json`. The script refuses to
overwrite data if too little was fetched.

Settings are in `.env.example` (all optional).

## Deploy

**Frontend** — it's a static folder (`site/`):
- *Cloudflare Pages*: connect the repo, build command empty, output directory `site`.
- *Vercel*: import the repo; `vercel.json` already sets the output directory.
- *GitHub Pages*: publish the `site/` folder.

**Scheduled refresh** — `.github/workflows/ingest.yml` runs weekly (and on demand via *Actions → Refresh wildlife
data → Run workflow*), commits updated `site/data/*.json`, and your host redeploys on that commit. No secrets needed.
Make sure *Settings → Actions → General → Workflow permissions* allows read/write.

## Project layout

```
site/            static frontend (HTML, CSS, vanilla JS, canvas globe via D3)
  data/          generated JSON (species, regions, meta)
scripts/         ingest.mjs (pipeline) + lib.mjs (tested helpers)
test/            node:test unit tests
.github/         weekly ingest + CI
```

## Credits
Data: GBIF, IUCN Red List, Wikipedia contributors, Natural Earth. Globe: D3 + world-atlas.
