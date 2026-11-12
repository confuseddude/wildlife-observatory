/* <field-globe> — orthographic globe drawn on canvas. One marker per country/territory.
   Needs window.d3 (d3 7), window.topojson, window.FIELD_DATA.sites = [{id, name, coord:[lon,lat], ...}].
   The host page calls globe.setMatcher(site => ({n, sev})) to say how many species match the current
   filters (n, drives marker size/dimming) and the most severe status among them (sev: CR|EN|VU).
   Events: site-hover {site, x, y} | null, site-select {site}, globe-ready */
(function () {
  const ATLAS = "https://cdn.jsdelivr.net/npm/world-atlas@2.0.2/countries-110m.json";

  function cssVar(name, fallback) {
    const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    return v || fallback;
  }
  const waitFor = (test) => new Promise((res) => {
    (function tick() { test() ? res() : setTimeout(tick, 60); })();
  });

  class FieldGlobe extends HTMLElement {
    static get observedAttributes() { return ["focus-id"]; }

    constructor() {
      super();
      this.attachShadow({ mode: "open" });
      this.shadowRoot.innerHTML =
        '<style>:host{display:block;position:relative;width:100%;height:100%;min-height:320px;cursor:grab;touch-action:none}' +
        ':host([dragging]){cursor:grabbing}canvas{display:block;width:100%;height:100%}</style>' +
        "<canvas></canvas>";
      this.canvas = this.shadowRoot.querySelector("canvas");
      this.ctx = this.canvas.getContext("2d");
      this.rotate = [-18, -12];
      this.zoom = 1;
      this.matcher = (s) => ({ n: s.total || 0, sev: "VU" });
      this.focusId = null;
      this.hover = null;
      this.pointer = null;
      this.t = 0;
      this.anim = null;
      this.land = null;
      this._sites = [];
    }

    attributeChangedCallback(n, _o, v) {
      if (n === "focus-id") this.setFocus(v);
    }

    async connectedCallback() {
      await waitFor(() => window.d3 && window.topojson && window.FIELD_DATA);
      const d3 = window.d3;
      this.data = window.FIELD_DATA;
      this._sites = this.data.sites;
      this.colors = {
        ink: cssVar("--color-text", "#201e1d"),
        bg: cssVar("--color-bg", "#f5ead8"),
        surface: cssVar("--color-surface", "#ebddc5"),
        accent: cssVar("--color-accent", "#c67139"),
        accentDeep: cssVar("--color-accent-700", "#8c491a"),
        sage: cssVar("--color-accent-2", "#7a8a5e"),
        sageDeep: cssVar("--color-accent-2-700", "#56633f"),
        land: cssVar("--color-neutral-300", "#dcd3c4"),
        landEdge: cssVar("--color-neutral-500", "#a19786"),
        crit: cssVar("--color-crit", "#a2321f")
      };
      this.projection = d3.geoOrthographic().rotate(this.rotate).clipAngle(90);
      this.path = d3.geoPath(this.projection);
      this.graticule = d3.geoGraticule().step([15, 15])();

      this.ro = new ResizeObserver(() => this.resize());
      this.ro.observe(this);
      this.resize();
      this.bindPointer();
      this.loop = this.loop.bind(this);
      this.lastFrame = 0;
      this.raf = requestAnimationFrame(this.loop);
      this.draw();
      // rAF is paused in hidden/offscreen frames — keep a low-rate fallback ticker
      this.fallback = setInterval(() => {
        if (performance.now() - this.lastFrame > 250) { this.t += 2; this.step(performance.now()); }
      }, 40);

      try {
        const topo = await (await fetch(ATLAS)).json();
        this.land = window.topojson.feature(topo, topo.objects.countries);
      } catch (e) { /* ocean-only fallback */ }
      this.dispatchEvent(new CustomEvent("globe-ready", { bubbles: true }));
    }

    disconnectedCallback() {
      cancelAnimationFrame(this.raf); clearInterval(this.fallback);
      this.ro && this.ro.disconnect();
    }

    resize() {
      const r = this.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) { clearTimeout(this._rt); this._rt = setTimeout(() => this.resize(), 120); return; }
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      this.w = r.width; this.h = r.height;
      this.canvas.width = this.w * dpr; this.canvas.height = this.h * dpr;
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      this.baseScale = Math.min(this.w, this.h) * 0.44;
    }

    /* ---------- interaction ---------- */
    bindPointer() {
      let last = null;
      this.addEventListener("pointerdown", (e) => {
        last = [e.clientX, e.clientY]; this.dragging = true; this.anim = null;
        this.setAttribute("dragging", ""); this.setPointerCapture(e.pointerId);
      });
      this.addEventListener("pointermove", (e) => {
        const r = this.getBoundingClientRect();
        this.pointer = [e.clientX - r.left, e.clientY - r.top];
        if (this.dragging && last) {
          const k = 0.26 / this.zoom;
          this.rotate = [this.rotate[0] + (e.clientX - last[0]) * k,
                         Math.max(-75, Math.min(75, this.rotate[1] - (e.clientY - last[1]) * k))];
          last = [e.clientX, e.clientY];
          this.moved = true;
        } else {
          this.hitTest(e);
        }
      });
      const end = (e) => {
        if (this.dragging) { this.dragging = false; this.removeAttribute("dragging");
          try { this.releasePointerCapture(e.pointerId); } catch (_) {} }
        last = null; setTimeout(() => { this.moved = false; }, 0);
      };
      this.addEventListener("pointerup", end);
      this.addEventListener("pointercancel", end);
      this.addEventListener("pointerleave", () => {
        this.pointer = null;
        if (this.hover) { this.hover = null; this.emitHover(null); }
      });
      this.addEventListener("click", (e) => {
        if (this.moved) return;
        this.hitTest(e);
        if (this.hover) { this.focusSite(this.hover); this.dispatchEvent(new CustomEvent("site-select", { detail: this.hover, bubbles: true })); }
      });
      this.addEventListener("wheel", (e) => {
        e.preventDefault();
        this.zoom = Math.max(1, Math.min(3.4, this.zoom * (e.deltaY > 0 ? 0.93 : 1.075)));
      }, { passive: false });
    }

    visible(site) {
      const d3 = window.d3;
      return d3.geoDistance(site.coord, [-this.rotate[0], -this.rotate[1]]) < Math.PI / 2 - 0.02;
    }
    setMatcher(fn) { this.matcher = fn; }
    stat(site) { return this.matcher(site); }
    dim(site) { return this.stat(site).n === 0; }

    hitTest(e) {
      const r = this.getBoundingClientRect();
      const mx = e.clientX - r.left, my = e.clientY - r.top;
      let found = null, best = 18;
      for (const s of this._sites) {
        if (!this.visible(s) || this.dim(s)) continue;
        const p = this.projection(s.coord); if (!p) continue;
        const d = Math.hypot(p[0] - mx, p[1] - my);
        if (d < best) { best = d; found = s; }
      }
      if (found !== this.hover) { this.hover = found; this.emitHover(found, e.clientX, e.clientY); }
      else if (found) this.emitHover(found, e.clientX, e.clientY);
    }
    emitHover(site, x, y) {
      this.dispatchEvent(new CustomEvent("site-hover", { detail: site ? { site, x, y } : null, bubbles: true }));
    }

    setFocus(id) {
      const s = this._sites.find((x) => x.id === id);
      if (s) this.focusSite(s); else this.focusId = null;
    }
    focusSite(site) {
      const d3 = window.d3;
      this.focusId = site.id;
      const from = this.rotate.slice(), fromZ = this.zoom;
      const to = [-site.coord[0], -site.coord[1]], toZ = 2.1;
      const i = d3.interpolate(from, to), iz = d3.interpolate(fromZ, toZ);
      this.anim = { t0: performance.now(), dur: 1400, i, iz };
    }
    reset() { this.anim = { t0: performance.now(), dur: 1100,
      i: window.d3.interpolate(this.rotate.slice(), [-18, -12]), iz: window.d3.interpolate(this.zoom, 1) };
      this.focusId = null; }

    /* ---------- drawing ---------- */
    loop(now) {
      this.raf = requestAnimationFrame(this.loop);
      this.lastFrame = now;
      this.t += 1;
      this.step(now);
    }

    step(now) {
      const r = this.getBoundingClientRect();
      if (r.width > 1 && (Math.abs(r.width - this.w) > 1 || Math.abs(r.height - this.h) > 1)) this.resize();
      if (this.anim) {
        const e = Math.min(1, (now - this.anim.t0) / this.anim.dur);
        const k = e < 0.5 ? 4 * e * e * e : 1 - Math.pow(-2 * e + 2, 3) / 2;
        this.rotate = this.anim.i(k); this.zoom = this.anim.iz(k);
        if (e === 1) this.anim = null;
      } else if (!this.dragging && !this.focusId && this.autoRotate !== false) {
        this.rotate = [this.rotate[0] + 0.055, this.rotate[1]];
      }
      this.draw();
    }

    draw() {
      const ctx = this.ctx, c = this.colors, d3 = window.d3;
      if (!this.w || this.w < 2 || !this.baseScale) return;
      const r = this.baseScale * this.zoom;
      this.projection.rotate(this.rotate).scale(r).translate([this.w / 2, this.h / 2]);
      this.path.context(ctx);
      ctx.clearRect(0, 0, this.w, this.h);
      const cx = this.w / 2, cy = this.h / 2;

      // ocean sphere
      const g = ctx.createRadialGradient(cx - r * 0.35, cy - r * 0.4, r * 0.1, cx, cy, r * 1.05);
      g.addColorStop(0, mix(c.surface, c.sage, 0.14)); g.addColorStop(0.62, mix(c.sage, c.surface, 0.45)); g.addColorStop(1, mix(c.sage, c.ink, 0.3));
      ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fillStyle = g; ctx.fill();

      // graticule
      ctx.save(); ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.clip();
      ctx.beginPath(); this.path(this.graticule);
      ctx.lineWidth = 0.5; ctx.strokeStyle = alpha(c.ink, 0.13); ctx.stroke();

      // land
      if (this.land) {
        ctx.beginPath(); this.path(this.land);
        ctx.fillStyle = mix(c.land, c.bg, 0.6); ctx.fill();
        ctx.lineWidth = 0.7; ctx.strokeStyle = alpha(c.ink, 0.3); ctx.stroke();
        // topographic hint: a second offset stroke
        ctx.lineWidth = 2.4; ctx.strokeStyle = alpha(c.landEdge, 0.18); ctx.stroke();
      }

      // markers: one per country, sized by matching threatened-species count
      const sevColor = { CR: c.crit, EN: c.accent, VU: c.sageDeep };
      for (const s of this._sites) {
        if (!this.visible(s)) continue;
        const p = this.projection(s.coord); if (!p) continue;
        const st = this.stat(s), dimmed = st.n === 0;
        const focused = this.focusId === s.id, hovered = this.hover === s;
        const col = dimmed ? c.landEdge : sevColor[st.sev] || c.accent;
        const rad = dimmed ? 1.4 : Math.min(10, 2.2 + Math.sqrt(st.n) * 0.5) * (hovered || focused ? 1.25 : 1);
        if (!dimmed) {
          ctx.beginPath(); ctx.arc(p[0], p[1], rad + 4, 0, Math.PI * 2);
          ctx.fillStyle = alpha(col, 0.16); ctx.fill();
        }
        ctx.beginPath(); ctx.arc(p[0], p[1], rad, 0, Math.PI * 2);
        ctx.fillStyle = dimmed ? alpha(col, 0.35) : alpha(col, 0.7); ctx.fill();
        if (!dimmed) { ctx.lineWidth = 0.8; ctx.strokeStyle = alpha(c.bg, 0.9); ctx.stroke(); }
        if (hovered || focused) {
          ctx.beginPath(); ctx.arc(p[0], p[1], rad + 8, 0, Math.PI * 2);
          ctx.strokeStyle = alpha(c.ink, 0.5); ctx.lineWidth = 0.8; ctx.setLineDash([2, 3]); ctx.stroke(); ctx.setLineDash([]);
          ctx.beginPath(); ctx.moveTo(p[0] + rad + 8, p[1]); ctx.lineTo(p[0] + rad + 28, p[1]);
          ctx.strokeStyle = alpha(c.ink, 0.45); ctx.stroke();
          ctx.font = '600 9px "Figtree", system-ui, sans-serif';
          ctx.fillStyle = alpha(c.ink, 0.8); ctx.textBaseline = "middle";
          ctx.fillText((s.name || "").toUpperCase() + "  " + st.n, p[0] + rad + 33, p[1]);
        }
      }
      ctx.restore();

      // limb
      ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.lineWidth = 1; ctx.strokeStyle = alpha(c.ink, 0.35); ctx.stroke();
      ctx.beginPath(); ctx.arc(cx, cy, r + 14, 0, Math.PI * 2);
      ctx.lineWidth = 0.5; ctx.strokeStyle = alpha(c.ink, 0.14); ctx.setLineDash([2, 6]); ctx.stroke(); ctx.setLineDash([]);

      this.crosshair(ctx, c, cx, cy, r);
    }

    crosshair(ctx, c, cx, cy, r) {
      if (!this.pointer || this.hover) return;
      const [mx, my] = this.pointer;
      if (Math.hypot(mx - cx, my - cy) > r) return;
      const inv = this.projection.invert && this.projection.invert([mx, my]);
      if (!inv) return;
      ctx.strokeStyle = alpha(c.ink, 0.22); ctx.lineWidth = 0.5;
      ctx.beginPath(); ctx.moveTo(mx - 12, my); ctx.lineTo(mx - 4, my);
      ctx.moveTo(mx + 4, my); ctx.lineTo(mx + 12, my);
      ctx.moveTo(mx, my - 12); ctx.lineTo(mx, my - 4);
      ctx.moveTo(mx, my + 4); ctx.lineTo(mx, my + 12); ctx.stroke();
      const lat = inv[1], lon = inv[0];
      const txt = Math.abs(lat).toFixed(2) + "° " + (lat >= 0 ? "N" : "S") + "   " +
                  Math.abs(lon).toFixed(2) + "° " + (lon >= 0 ? "E" : "W");
      ctx.font = '500 9.5px "Figtree", system-ui, sans-serif';
      ctx.fillStyle = alpha(c.ink, 0.6); ctx.textBaseline = "middle";
      ctx.fillText(txt, mx + 16, my + 14);
    }
  }

  /* tiny color helpers (hex or rgb in, rgba out) */
  function parse(col) {
    if (col.startsWith("#")) {
      let h = col.slice(1);
      if (h.length === 3) h = h.split("").map((x) => x + x).join("");
      return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
    }
    const m = col.match(/[\d.]+/g) || [0, 0, 0];
    return [+m[0], +m[1], +m[2]];
  }
  function alpha(col, a) { const [r, g, b] = parse(col); return "rgba(" + r + "," + g + "," + b + "," + a + ")"; }
  function mix(a, b, k) {
    const A = parse(a), B = parse(b);
    return "rgb(" + A.map((v, i) => Math.round(v + (B[i] - v) * k)).join(",") + ")";
  }

  if (!customElements.get("field-globe")) customElements.define("field-globe", FieldGlobe);
})();
