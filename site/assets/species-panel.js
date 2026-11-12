/* Slide-over panel (species profile / region view) + hover tooltip. Depends on window.Wild. */
window.SpeciesPanel = (function () {
  const W = () => window.Wild;
  const esc = (s) => W().esc(s);
  let panelEl = null, tooltipEl = null;

  function ensurePanel() {
    if (panelEl) return panelEl;
    panelEl = document.createElement("aside");
    panelEl.className = "field-panel";
    panelEl.setAttribute("aria-label", "Details");
    panelEl.style.display = "none";
    document.body.appendChild(panelEl);
    document.addEventListener("keydown", (e) => { if (e.key === "Escape") close(); });
    return panelEl;
  }

  const pill = (status) => {
    const st = W().STATUS[status];
    return '<span class="pill" style="--c:' + st.color + '">' + st.label + "</span>";
  };

  function photo(s, cls) {
    const icon = W().CAT_ICON[s.cat] || "🐾";
    const img = s.wiki && s.wiki.image
      ? '<img loading="lazy" alt="' + esc(s.name) + '" src="' + esc(s.wiki.image) + '" onerror="this.remove()">' : "";
    return '<span class="' + (cls || "") + '" style="font-size:inherit">' + icon + "</span>" + img;
  }

  function show(html) {
    const el = ensurePanel();
    el.innerHTML = html;
    el.style.display = "block";
    el.scrollTop = 0;
    el.querySelector("[data-close]").addEventListener("click", close);
    el.querySelectorAll("[data-species]").forEach((n) =>
      n.addEventListener("click", () => openSpecies(Number(n.dataset.species))));
    el.querySelector("[data-close]").focus({ preventScroll: true });
  }

  const closeBtn = '<button class="ghost-btn close-btn" data-close style="background:var(--color-bg)">CLOSE</button>';

  function openSpecies(keyOrSpecies) {
    const s = typeof keyOrSpecies === "object" ? keyOrSpecies : W().byKey.get(keyOrSpecies);
    if (!s) return;
    const st = W().STATUS[s.status];
    const top = s.countries.slice(0, 8);
    const max = top.length ? top[0][1] : 1;
    const name = (iso) => (W().byIso.get(iso) || {}).name || iso;
    const wiki = s.wiki || {};
    history.replaceState(null, "", "#" + s.key);

    show(
      '<div class="photo">' + photo(s) + closeBtn + "</div>" +
      '<div class="content">' +
        '<div class="id-line">' + pill(s.status) + "<span>/</span><span>" + esc(s.cat) + "</span></div>" +
        "<h2>" + esc(s.name) + "</h2>" +
        (s.name !== s.sci ? '<div class="sci">' + esc(s.sci) + "</div>" : "") +
        '<p class="note">' + esc(wiki.summary || "No description available for this species.") + "</p>" +
        (wiki.url ? '<div class="attr">Description and photo: <a href="' + esc(wiki.url) + '" target="_blank" rel="noopener">Wikipedia</a> (CC BY-SA; see page for photo credit)</div>' : "") +
      "</div>" +
      '<div class="block"><div class="block-head">CONSERVATION STATUS — IUCN RED LIST</div>' +
        '<div class="vitals-grid" style="grid-template-columns:1fr">' +
          '<div class="cell"><div class="k">CATEGORY</div><div class="v" style="color:' + st.color + '">' + st.label + "</div>" +
          '<div style="font-size:12px;opacity:.65;margin-top:6px">' + st.blurb + "</div></div>" +
        "</div></div>" +
      '<div class="block"><div class="block-head">TAXONOMY</div>' +
        '<div class="vitals-grid">' +
          cell("GROUP", s.cat) + cell("ORDER", s.order || "—") + cell("FAMILY", s.family || "—") + cell("GBIF KEY", s.key) +
        "</div></div>" +
      '<div class="block"><div class="block-head">WHERE IT IS RECORDED — TOP COUNTRIES</div>' +
        top.map(([iso, n]) =>
          '<div class="country-row"><span>' + esc(name(iso)) + '</span><span style="opacity:.6">' + W().fmt(n) + " records</span>" +
          '<div class="bar"><i style="width:' + Math.max(2, (n / max) * 100) + '%"></i></div></div>').join("") +
        '<div style="font-size:12px;opacity:.6;margin-top:12px">Recorded in ' + s.countries.length + " countries and territories · " + W().fmt(s.records) + " GBIF records in total.</div>" +
      "</div>" +
      '<div class="note-box">Counts are historical GBIF occurrence records (sightings, specimens, surveys). They show where the species has been documented — not where individuals are now, and not population size.</div>' +
      '<div class="block" style="padding-bottom:36px"><div class="block-head">SOURCES</div>' +
        '<p style="font-size:13px;margin:12px 0 0"><a href="https://www.gbif.org/species/' + s.key + '" target="_blank" rel="noopener">GBIF species page →</a></p></div>'
    );
  }

  function cell(k, v) {
    return '<div class="cell"><div class="k">' + esc(k) + '</div><div class="v" style="font-size:16px">' + esc(v) + "</div></div>";
  }

  /** Region view. `filters` = {cat, status} currently active on the page. */
  function openRegion(region, filters) {
    const f = filters || {};
    const list = W().speciesIn(region, f).sort((a, b) =>
      W().STATUS[a.status].rank - W().STATUS[b.status].rank || b.records - a.records);
    const cats = Object.entries(region.byCategory).sort((a, b) => sum(b[1]) - sum(a[1]));

    show(
      '<div class="photo" style="height:150px;font-size:52px">🌍' + closeBtn + "</div>" +
      '<div class="content">' +
        '<div class="id-line"><span>' + esc(region.continent || "") + "</span><span>/</span><span>" + esc((region.subregion || "").toUpperCase()) + "</span></div>" +
        "<h2>" + esc(region.name) + "</h2>" +
        '<p class="note"><strong>' + region.total + "</strong> catalogued threatened species have GBIF records here: " +
          region.status.CR + " critically endangered, " + region.status.EN + " endangered, " + region.status.VU + " vulnerable.</p>" +
      "</div>" +
      '<div class="block"><div class="block-head">BY GROUP</div><div class="cat-breakdown">' +
        cats.map(([c, v]) => "<div><span>" + esc(c) + "</span><span>" + sum(v) + "</span></div>").join("") +
      "</div></div>" +
      '<div class="block" style="padding-bottom:36px"><div class="block-head">SPECIES' +
        (f.cat && f.cat !== "ALL" || f.status && f.status !== "ALL" ? " — FILTERED (" + list.length + ")" : " (" + list.length + ")") + "</div>" +
        (list.length ? list.slice(0, 60).map((s) =>
          '<div class="sp-row" data-species="' + s.key + '" tabindex="0"><div class="th">' + photo(s) + '</div><div style="min-width:0"><div class="nm">' + esc(s.name) +
          '</div>' + (s.name !== s.sci ? '<div class="sc">' + esc(s.sci) + "</div>" : "") + '</div><div style="margin-left:auto">' + pill(s.status) + "</div></div>").join("")
          : '<p style="font-size:13px;opacity:.6">No species match the current filters in this region.</p>') +
        (list.length > 60 ? '<p style="font-size:12px;opacity:.55;margin-top:10px">Showing 60 of ' + list.length + ".</p>" : "") +
      "</div>" +
      '<div class="note-box" style="margin-bottom:30px">Only the most-recorded threatened species per group are catalogued, so this is a sample — not a complete national list.</div>'
    );
  }
  const sum = (v) => v.CR + v.EN + v.VU;

  function close() {
    if (panelEl) panelEl.style.display = "none";
    if (location.hash) history.replaceState(null, "", location.pathname + location.search);
  }

  function showTooltip(region, x, y, filters) {
    if (!tooltipEl) { tooltipEl = document.createElement("div"); tooltipEl.className = "field-tooltip"; document.body.appendChild(tooltipEl); }
    const n = W().speciesIn(region, filters || {});
    const c = { CR: 0, EN: 0, VU: 0 };
    n.forEach((s) => c[s.status]++);
    tooltipEl.innerHTML =
      '<div class="name">' + esc(region.name.toUpperCase()) + "</div>" +
      '<div class="sci" style="font-style:normal">' + esc(region.continent || "") + "</div><hr>" +
      '<div class="row">' + n.length + " threatened species</div>" +
      '<div class="row muted">' + c.CR + " CR · " + c.EN + " EN · " + c.VU + " VU</div>";
    tooltipEl.style.left = Math.min(x + 18, window.innerWidth - 250) + "px";
    tooltipEl.style.top = Math.min(y + 14, window.innerHeight - 140) + "px";
    tooltipEl.style.display = "block";
  }
  function hideTooltip() { if (tooltipEl) tooltipEl.style.display = "none"; }

  return { openSpecies, openRegion, close, showTooltip, hideTooltip, photo, pill };
})();
