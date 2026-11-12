/* Globe page controller (used by index.html and map.html).
   Filters: category, IUCN status, text search (species name). Everything is computed from window.Wild. */
(function () {
  const W = window.Wild;
  const globe = document.querySelector("field-globe");
  const $ = (id) => document.getElementById(id);
  const f = { cat: "ALL", status: "ALL", q: "" };

  function regionStat(region) {
    const list = W.speciesIn(region, f).filter((s) => W.textMatch(s, f.q));
    // colour = the status being filtered on; neutral (EN hue) when showing all statuses
    const sev = f.status !== "ALL" ? f.status : "EN";
    return { n: list.length, sev, list };
  }

  function chips(el, items, key) {
    if (!el) return;
    el.innerHTML = items.map(([v, label]) =>
      '<button class="chip' + (f[key] === v ? " active" : "") + '" data-v="' + v + '">' + label + "</button>").join("");
    el.querySelectorAll(".chip").forEach((b) => b.addEventListener("click", () => { f[key] = b.dataset.v; renderChips(); sync(); }));
  }
  function renderChips() {
    chips($("chip-row"), [["ALL", "ALL"]].concat(W.CATS.map((c) => [c, c])), "cat");
    chips($("status-row"), [["ALL", "ALL STATUSES"]].concat(Object.entries(W.STATUS).map(([k, v]) => [k, v.label])), "status");
  }

  function renderStats() {
    const el = $("stat-grid"); if (!el) return;
    const crit = W.species.filter((s) => s.status === "CR").length;
    const stats = [
      ["THREATENED SPECIES", W.species.length],
      ["COUNTRIES & TERRITORIES", W.regions.length],
      ["CRITICALLY ENDANGERED", crit],
      ["SPECIES GROUPS", new Set(W.species.map((s) => s.cat)).size],
    ];
    const t0 = performance.now();
    (function tick() {
      const e = Math.min(1, (performance.now() - t0) / 1200), k = 1 - Math.pow(1 - e, 3);
      el.innerHTML = stats.map(([l, v]) => '<div class="stat"><div class="value">' + W.fmt(Math.round(v * k)) + '</div><div class="label">' + l + "</div></div>").join("");
      if (e < 1) requestAnimationFrame(tick);
    })();
  }

  function sync() {
    if (globe) globe.setMatcher(regionStat);
    const rows = W.regions.map((r) => [r, regionStat(r)]).filter(([, s]) => s.n > 0).sort((a, b) => b[1].n - a[1].n);
    const count = $("visible-count"); if (count) count.textContent = rows.length + " / " + W.regions.length;
    const mc = $("match-count"); if (mc) mc.textContent = rows.length + " REGIONS · " + new Set(rows.flatMap(([, s]) => s.list.map((x) => x.key))).size + " SPECIES MATCHING";
    const list = $("signal-list");
    if (list) {
      list.innerHTML = rows.length ? rows.slice(0, 120).map(([r, s]) =>
        '<div class="signal-row" tabindex="0" data-iso="' + r.iso2 + '"><div class="top"><span class="status-dot" style="background:' + W.STATUS[s.sev].color + '"></span>' +
        '<span class="name">' + W.esc(r.name.toUpperCase()) + '</span></div><div class="meta"><span>' + W.esc(r.continent || "") + "</span><span>" + s.n + " species</span></div></div>").join("")
        : '<div class="signal-row" style="cursor:default;opacity:.6">No regions match these filters.</div>';
      list.querySelectorAll(".signal-row[data-iso]").forEach((row) => {
        const r = W.byIso.get(row.dataset.iso);
        const go = () => { globe && globe.focusSite(r); window.SpeciesPanel.openRegion(r, f); };
        row.addEventListener("mouseenter", () => globe && globe.focusSite(r));
        row.addEventListener("click", go);
        row.addEventListener("keydown", (e) => { if (e.key === "Enter") go(); });
      });
    }
  }

  function renderFeatured() {
    const el = $("featured"); if (!el) return;
    const picks = W.species.filter((s) => s.status === "CR" && s.wiki && s.wiki.image).slice(0, 3);
    el.innerHTML = picks.map((s) =>
      '<figure style="margin:0;cursor:pointer" tabindex="0" data-species="' + s.key + '">' +
      '<div class="species-tile" style="height:240px;border-radius:var(--radius-lg);background:var(--color-surface)">' + window.SpeciesPanel.photo(s) + "</div>" +
      '<div style="font-size:9.5px;letter-spacing:.18em;font-weight:600;opacity:.55;margin-top:14px">' + W.esc(s.cat) + " — " + W.fmt(s.records) + " GBIF RECORDS</div>" +
      '<div style="font-family:var(--font-heading);font-size:22px;margin-top:6px">' + W.esc(s.name) + "</div>" +
      '<div style="font-size:12px;font-style:italic;opacity:.6">' + W.esc(s.sci) + "</div></figure>").join("");
    el.querySelectorAll("[data-species]").forEach((n) => {
      const go = () => window.SpeciesPanel.openSpecies(Number(n.dataset.species));
      n.addEventListener("click", go); n.addEventListener("keydown", (e) => { if (e.key === "Enter") go(); });
    });
  }

  W.ready.then(() => {
    if (W.error || !W.regions.length) {
      const l = $("signal-list"); if (l) l.innerHTML = '<div class="signal-row" style="opacity:.6;cursor:default">No data loaded.</div>';
      return;
    }
    renderChips(); renderStats(); renderFeatured(); sync();
    const s = $("field-search");
    if (s) s.addEventListener("input", (e) => { f.q = e.target.value; sync(); });
    const reset = $("reset-view"); if (reset) reset.addEventListener("click", () => globe && globe.reset());
    document.addEventListener("site-hover", (e) => {
      if (e.detail) window.SpeciesPanel.showTooltip(e.detail.site, e.detail.x, e.detail.y, f); else window.SpeciesPanel.hideTooltip();
    });
    document.addEventListener("site-select", (e) => { window.SpeciesPanel.hideTooltip(); window.SpeciesPanel.openRegion(e.detail, f); });
  });
})();
