// Ingestion: IUCN-threatened species -> where they are recorded -> static JSON for the site.
//
//   node scripts/ingest.mjs              full run
//   PER_GROUP=5 node scripts/ingest.mjs  small smoke run
//
// Sources (all public, no API keys):
//   GBIF          https://api.gbif.org/v1       species, IUCN category, occurrence counts by country
//   Wikipedia     REST summary API               plain-language description + photo
//   Natural Earth country polygons (GitHub raw)  country names + label coordinates
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  CATEGORIES, STATUSES, getJson, pool, buildCountryIndex, buildRegions,
  dedupeSpecies, upscaleThumb, trimSummary, sleep,
} from "./lib.mjs";

const GBIF = "https://api.gbif.org/v1";
const NE_URL =
  "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_50m_admin_0_countries.geojson";

const PER_GROUP = Number(process.env.PER_GROUP ?? 40);
const CONCURRENCY = Number(process.env.CONCURRENCY ?? 4);
const OUT = path.resolve(
  process.env.OUT_DIR ?? path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "site", "data"),
);

const errors = [];
const logErr = (msg) => { errors.push(msg); console.warn("  ! " + msg); };
const t0 = Date.now();

async function loadPrevious() {
  try {
    const prev = JSON.parse(await readFile(path.join(OUT, "species.json"), "utf8"));
    return new Map(prev.species.map((s) => [s.key, s]));
  } catch { return new Map(); }
}

/** Step 1: top-N most-recorded threatened species per (category, status). */
async function discover() {
  const rows = [];
  for (const [cat, classKeys] of Object.entries(CATEGORIES)) {
    for (const status of Object.keys(STATUSES)) {
      const q = new URLSearchParams({ iucnRedListCategory: status, occurrenceStatus: "PRESENT", limit: "0", facet: "speciesKey", facetLimit: String(PER_GROUP) });
      classKeys.forEach((k) => q.append("classKey", k));
      try {
        const res = await getJson(`${GBIF}/occurrence/search?${q}`);
        const counts = res?.facets?.[0]?.counts ?? [];
        for (const c of counts) rows.push({ key: Number(c.name), cat, status, records: c.count });
        console.log(`  ${cat.padEnd(10)} ${status}: ${counts.length} species`);
      } catch (e) { logErr(`discover ${cat}/${status}: ${e.message}`); }
    }
  }
  return dedupeSpecies(rows);
}

/** Step 2: enrich one species (taxonomy, countries, description, photo). */
async function enrich(row, prev) {
  try {
    const sp = await getJson(`${GBIF}/species/${row.key}`);
    if (!sp?.canonicalName) throw new Error("no species record");
    const cq = new URLSearchParams({ speciesKey: row.key, occurrenceStatus: "PRESENT", limit: "0", facet: "country", facetLimit: "250" });
    const cres = await getJson(`${GBIF}/occurrence/search?${cq}`);
    const countries = (cres?.facets?.[0]?.counts ?? []).slice(0, 120).map((c) => [c.name, c.count]);
    if (!countries.length) throw new Error("no country records");

    return {
      key: row.key,
      sci: sp.canonicalName,
      name: sp.vernacularName || sp.canonicalName,
      vernacular: sp.vernacularName ?? null,
      cat: row.cat,
      status: row.status,
      family: sp.family ?? null,
      order: sp.order ?? null,
      records: row.records,
      countries,
      wiki: prev?.wiki ?? null,
    };
  } catch (e) {
    logErr(`species ${row.key}: ${e.message}`);
    return null;
  }
}

/** Step 3: descriptions + photos from Wikipedia. Throttled, cached between runs, and never fatal. */
async function addWikipedia(species) {
  const todo = species.filter((s) => !s.wiki);
  let failures = 0;
  for (const [i, s] of todo.entries()) {
    if (failures >= 8) { logErr("wikipedia: too many failures, skipping remaining descriptions"); break; }
    s.wiki = { title: null, summary: "", image: null, url: null };
    for (const title of [s.sci, s.vernacular].filter(Boolean)) {
      try {
        const w = await getJson(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title.replace(/ /g, "_"))}`);
        if (w && w.type === "standard" && w.extract) {
          s.wiki = { title: w.title, summary: trimSummary(w.extract), image: upscaleThumb(w.thumbnail?.source), url: w.content_urls?.desktop?.page ?? null };
          if (!s.vernacular) s.name = w.title;
          break;
        }
      } catch (e) { failures++; logErr(`wikipedia ${title}: ${e.message}`); s.wiki = null; break; }
    }
    await sleep(120);
    if ((i + 1) % 50 === 0) console.log(`    ${i + 1}/${todo.length}`);
  }
}

async function main() {
  console.log(`Ingest start — per-group=${PER_GROUP}, concurrency=${CONCURRENCY}`);
  const prev = await loadPrevious();

  console.log("1/5 Discovering threatened species (GBIF)…");
  const rows = await discover();
  console.log(`    ${rows.length} unique species`);

  console.log("2/5 Fetching taxonomy, countries and descriptions…");
  let done = 0;
  const enriched = await pool(rows, CONCURRENCY, async (r) => {
    const s = await enrich(r, prev.get(r.key));
    if (++done % 50 === 0) console.log(`    ${done}/${rows.length}`);
    return s;
  });
  const species = enriched.filter(Boolean).sort((a, b) => b.records - a.records);

  console.log("3/5 Fetching descriptions and photos (Wikipedia)…");
  await addWikipedia(species);

  console.log("4/5 Loading country reference data (Natural Earth)…");
  const countryIndex = buildCountryIndex(await getJson(NE_URL, { timeoutMs: 90000 }));

  console.log("5/5 Aggregating regions and writing JSON…");
  const { regions, unmapped } = buildRegions(species, countryIndex);

  if (species.length < Math.min(20, rows.length) || !regions.length) {
    throw new Error(`Refusing to write: only ${species.length} species / ${regions.length} regions`);
  }

  const generatedAt = new Date().toISOString();
  const meta = {
    generatedAt,
    durationSeconds: Math.round((Date.now() - t0) / 1000),
    speciesFetched: rows.length,
    speciesWritten: species.length,
    regionsWritten: regions.length,
    unmappedCountryLinks: unmapped,
    withPhoto: species.filter((s) => s.wiki?.image).length,
    perGroup: PER_GROUP,
    sources: [
      { name: "GBIF", url: "https://www.gbif.org", use: "IUCN category, taxonomy, occurrence records by country" },
      { name: "Wikipedia", url: "https://en.wikipedia.org", use: "species descriptions and photographs (CC BY-SA)" },
      { name: "Natural Earth", url: "https://www.naturalearthdata.com", use: "country names and map coordinates (public domain)" },
    ],
    errorCount: errors.length,
    errors: errors.slice(0, 50),
  };

  await mkdir(OUT, { recursive: true });
  await writeFile(path.join(OUT, "species.json"), JSON.stringify({ generatedAt, species }));
  await writeFile(path.join(OUT, "regions.json"), JSON.stringify({ generatedAt, regions }));
  await writeFile(path.join(OUT, "meta.json"), JSON.stringify(meta, null, 2));
  console.log(`Done in ${meta.durationSeconds}s — ${species.length} species, ${regions.length} regions, ${errors.length} errors.`);
}

main().catch((e) => { console.error("FATAL:", e.message); process.exit(1); });
