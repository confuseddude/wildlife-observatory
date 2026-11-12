/* Shared chrome: header, footer, nav state. */
(function () {
  const NAV = [["index.html", "OBSERVATORY"], ["species.html", "SPECIES"], ["map.html", "MAP"], ["about.html", "ABOUT"]];
  const here = location.pathname.split("/").pop() || "index.html";
  const searchable = document.body.hasAttribute("data-search");

  const header = document.getElementById("site-header");
  if (header) {
    header.className = "field-header";
    header.innerHTML =
      '<a class="field-logo" href="index.html">LIVING PLANET</a>' +
      '<nav class="field-nav">' +
      NAV.map(([h, l]) => '<a href="' + h + '"' + (h === here ? ' aria-current="page"' : "") + ">" + l + "</a>").join("") +
      "</nav>" +
      '<div class="field-spacer"></div>' +
      '<div class="field-header-right">' +
      (searchable ? '<input id="field-search" class="field-search" placeholder="SEARCH SPECIES" aria-label="Search species">' : "") +
      '<div class="field-fresh" id="fresh" title="When the data was last refreshed from GBIF">DATA: …</div>' +
      "</div>";
  }

  const footer = document.getElementById("site-footer");
  if (footer) {
    footer.className = "field-footer";
    footer.innerHTML =
      "<span>LIVING PLANET — THREATENED SPECIES BY REGION</span>" +
      "<span>IUCN RED LIST CATEGORIES VIA GBIF · NOT LIVE TRACKING</span>" +
      '<span id="footer-extra"></span>';
  }

  if (window.Wild) {
    window.Wild.ready.then((w) => {
      const f = document.getElementById("fresh");
      if (f) f.textContent = w.meta ? "DATA UPDATED " + w.updated() : "DATA UNAVAILABLE";
    });
  }
})();
