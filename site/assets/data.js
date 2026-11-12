/* Data layer: loads the JSON produced by scripts/ingest.mjs and exposes window.Wild. */
(function () {
  const CATS = ["MAMMALS", "BIRDS", "REPTILES", "AMPHIBIANS", "FISH", "INSECTS"];
  const CAT_ICON = { MAMMALS: "🐘", BIRDS: "🦅", REPTILES: "🐢", AMPHIBIANS: "🐸", FISH: "🦈", INSECTS: "🦋" };
  const STATUS = {
    CR: { label: "CRITICALLY ENDANGERED", short: "CR", rank: 0, color: "var(--color-crit)",
      blurb: "Facing an extremely high risk of extinction in the wild." },
    EN: { label: "ENDANGERED", short: "EN", rank: 1, color: "var(--color-accent)",
      blurb: "Facing a very high risk of extinction in the wild." },
    VU: { label: "VULNERABLE", short: "VU", rank: 2, color: "var(--color-accent-2-700)",
      blurb: "Facing a high risk of extinction in the wild." },
  };

  const Wild = {
    CATS, CAT_ICON, STATUS,
    species: [], regions: [], meta: null, byKey: new Map(), byIso: new Map(),
    ready: null, error: null,
  };

  const getJson = (u) => fetch(u, { cache: "no-cache" }).then((r) => {
    if (!r.ok) throw new Error(u + " → HTTP " + r.status);
    return r.json();
  });

  Wild.ready = Promise.all([getJson("data/species.json"), getJson("data/regions.json"), getJson("data/meta.json")])
    .then(([sp, rg, meta]) => {
      Wild.species = sp.species;
      Wild.regions = rg.regions;
      Wild.meta = meta;
      sp.species.forEach((s) => Wild.byKey.set(s.key, s));
      rg.regions.forEach((r) => Wild.byIso.set(r.iso2, r));
      // species list per region (each species' country list is ordered by record count)
      Wild.regions.forEach((r) => { r.species = []; });
      Wild.species.forEach((s) => s.countries.forEach(([iso, n]) => {
        const r = Wild.byIso.get(iso);
        if (r) r.species.push({ key: s.key, records: n });
      }));
      // shim for globe.js
      window.FIELD_DATA = {
        sites: Wild.regions.map((r) => Object.assign(r, { id: r.iso2, place: r.name })),
        routes: [], habitats: [],
      };
      return Wild;
    })
    .catch((e) => {
      Wild.error = e;
      window.FIELD_DATA = { sites: [], routes: [], habitats: [] };
      showError();
      return Wild;
    });

  /** Species in a region that match the active filters. */
  Wild.speciesIn = function (region, f) {
    return region.species
      .map((x) => Wild.byKey.get(x.key))
      .filter((s) => s && matchSpecies(s, f));
  };

  function matchSpecies(s, f) {
    if (f.cat && f.cat !== "ALL" && s.cat !== f.cat) return false;
    if (f.status && f.status !== "ALL" && s.status !== f.status) return false;
    return true;
  }
  Wild.matchSpecies = matchSpecies;

  Wild.textMatch = function (s, q) {
    q = (q || "").trim().toLowerCase();
    return !q || (s.name + " " + s.sci + " " + (s.family || "")).toLowerCase().includes(q);
  };

  Wild.fmt = (n) => Number(n).toLocaleString("en-US");
  Wild.updated = () => (Wild.meta ? new Date(Wild.meta.generatedAt).toISOString().slice(0, 10) : "—");
  Wild.esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

  function showError() {
    const bar = document.createElement("div");
    bar.className = "data-error";
    bar.innerHTML = "<strong>Data unavailable.</strong> Couldn't load <code>data/*.json</code>. " +
      "Run <code>npm run ingest</code> to generate it, then reload.";
    if (document.body) document.body.prepend(bar);
    else document.addEventListener("DOMContentLoaded", () => document.body.prepend(bar));
  }

  window.Wild = Wild;
})();
