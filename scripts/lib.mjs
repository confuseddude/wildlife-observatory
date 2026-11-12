// Pure helpers + a polite HTTP client for the ingestion pipeline.

export const CATEGORIES = {
  MAMMALS: [359], // GBIF class keys
  BIRDS: [212],
  REPTILES: [358],
  AMPHIBIANS: [131],
  FISH: [204, 121], // ray-finned fishes + sharks/rays
  INSECTS: [216],
};

export const STATUSES = {
  CR: "CRITICALLY ENDANGERED",
  EN: "ENDANGERED",
  VU: "VULNERABLE",
};

const UA = process.env.INGEST_UA || "wildlife-observatory/1.0 (https://github.com/confuseddude/wildlife-observatory; open-source educational project)";

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** GET JSON with timeout, retry + exponential backoff. Returns null on 404. */
export async function getJson(url, { retries = 4, timeoutMs = 30000, fetchImpl = fetch } = {}) {
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetchImpl(url, {
        headers: { "User-Agent": UA, Accept: "application/json" },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (res.status === 404) return null;
      if (res.status === 429 || res.status >= 500) {
        const ra = Number(res.headers?.get?.("retry-after"));
        const err = new Error(`HTTP ${res.status}`);
        err.waitMs = Number.isFinite(ra) && ra > 0 ? Math.min(ra, 60) * 1000 : 0;
        throw err;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch (e) {
      lastErr = e;
      if (attempt < retries) await sleep(Math.max(e.waitMs ?? 0, 500 * 2 ** attempt));
    }
  }
  throw new Error(`${url} failed: ${lastErr?.message ?? lastErr}`);
}

/** Run `fn` over items with bounded concurrency (rate limiting). */
export async function pool(items, concurrency, fn) {
  const out = new Array(items.length);
  let i = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (i < items.length) {
      const idx = i++;
      out[idx] = await fn(items[idx], idx);
    }
  });
  await Promise.all(workers);
  return out;
}

/** Valid WGS84 coordinate pair [lon, lat]? */
export function validCoord(c) {
  return (
    Array.isArray(c) &&
    c.length === 2 &&
    Number.isFinite(c[0]) &&
    Number.isFinite(c[1]) &&
    Math.abs(c[0]) <= 180 &&
    Math.abs(c[1]) <= 90
  );
}

/** Natural Earth GeoJSON -> { ISO2: {name, continent, subregion, coord} } (invalid rows dropped). */
export function buildCountryIndex(geojson) {
  const out = {};
  for (const f of geojson.features ?? []) {
    const p = f.properties ?? {};
    const iso = [p.ISO_A2_EH, p.ISO_A2].find((v) => typeof v === "string" && /^[A-Z]{2}$/.test(v));
    if (!iso) continue;
    const coord = [Number(p.LABEL_X), Number(p.LABEL_Y)];
    if (!validCoord(coord)) continue;
    out[iso] = {
      name: p.NAME_LONG || p.NAME,
      continent: p.CONTINENT,
      subregion: p.SUBREGION,
      coord: [round(coord[0]), round(coord[1])],
    };
  }
  return out;
}

const round = (n) => Math.round(n * 100) / 100;

/** Collapse a Wikipedia thumbnail URL to a larger width. */
export function upscaleThumb(url, width = 960) {
  if (!url) return null;
  return url.replace(/\/\d+px-/, `/${width}px-`);
}

/** Trim a summary to ~max chars on a sentence boundary. */
export function trimSummary(text, max = 620) {
  if (!text) return "";
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  // last real sentence end: ". " not preceded by a lone capital (an initial like "A. zeteki")
  let end = -1;
  for (const m of cut.matchAll(/[.?!](?=\s)/g)) if (!/(^|[\s(])[A-Z]$/.test(cut.slice(0, m.index))) end = m.index;
  return end > 200 ? cut.slice(0, end + 1) : cut.trimEnd() + "…";
}

/** De-duplicate species rows by GBIF key (a species can only carry one IUCN status; keep the more severe). */
export function dedupeSpecies(rows) {
  const rank = { CR: 0, EN: 1, VU: 2 };
  const byKey = new Map();
  for (const r of rows) {
    const prev = byKey.get(r.key);
    if (!prev || rank[r.status] < rank[prev.status]) byKey.set(r.key, r);
  }
  return [...byKey.values()];
}

/** Aggregate species -> countries into per-country region records. Species in unmapped countries are counted separately. */
export function buildRegions(species, countryIndex) {
  const regions = {};
  let unmapped = 0;
  for (const sp of species) {
    for (const [iso] of sp.countries) {
      const meta = countryIndex[iso];
      if (!meta) { unmapped++; continue; }
      const r = (regions[iso] ??= {
        iso2: iso,
        name: meta.name,
        continent: meta.continent,
        subregion: meta.subregion,
        coord: meta.coord,
        status: { CR: 0, EN: 0, VU: 0 },
        byCategory: {},
        total: 0,
      });
      r.status[sp.status]++;
      r.byCategory[sp.cat] ??= { CR: 0, EN: 0, VU: 0 };
      r.byCategory[sp.cat][sp.status]++;
      r.total++;
    }
  }
  return { regions: Object.values(regions).sort((a, b) => b.total - a.total), unmapped };
}
