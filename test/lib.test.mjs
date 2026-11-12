import { test } from "node:test";
import assert from "node:assert/strict";
import {
  validCoord, buildCountryIndex, buildRegions, dedupeSpecies, upscaleThumb, trimSummary, getJson, pool,
} from "../scripts/lib.mjs";

test("validCoord accepts real coords and rejects junk", () => {
  assert.ok(validCoord([37.2, -2.6]));
  assert.ok(!validCoord([200, 0]));
  assert.ok(!validCoord([0, 91]));
  assert.ok(!validCoord([NaN, 0]));
  assert.ok(!validCoord(null));
});

test("buildCountryIndex uses ISO_A2_EH fallback and drops bad rows", () => {
  const idx = buildCountryIndex({ features: [
    { properties: { ISO_A2: "-99", ISO_A2_EH: "FR", NAME: "France", LABEL_X: 2.5, LABEL_Y: 46.5, CONTINENT: "Europe" } },
    { properties: { ISO_A2: "KE", NAME: "Kenya", LABEL_X: 37.9, LABEL_Y: 0.5 } },
    { properties: { ISO_A2: "XX", NAME: "Bad", LABEL_X: 999, LABEL_Y: 0 } },
    { properties: { ISO_A2: "-99", ISO_A2_EH: "-99", NAME: "Nowhere", LABEL_X: 1, LABEL_Y: 1 } },
  ] });
  assert.deepEqual(Object.keys(idx).sort(), ["FR", "KE"]);
});

test("dedupeSpecies keeps the most severe status per key", () => {
  const out = dedupeSpecies([
    { key: 1, status: "VU" }, { key: 1, status: "CR" }, { key: 2, status: "EN" }, { key: 2, status: "EN" },
  ]);
  assert.equal(out.length, 2);
  assert.equal(out.find((r) => r.key === 1).status, "CR");
});

test("buildRegions counts distinct species per country and reports unmapped links", () => {
  const idx = { KE: { name: "Kenya", continent: "Africa", subregion: "Eastern Africa", coord: [37, 0] } };
  const sp = [
    { cat: "MAMMALS", status: "EN", countries: [["KE", 10], ["ZZ", 1]] },
    { cat: "BIRDS", status: "CR", countries: [["KE", 4]] },
  ];
  const { regions, unmapped } = buildRegions(sp, idx);
  assert.equal(regions.length, 1);
  assert.equal(regions[0].total, 2);
  assert.deepEqual(regions[0].status, { CR: 1, EN: 1, VU: 0 });
  assert.equal(regions[0].byCategory.MAMMALS.EN, 1);
  assert.equal(unmapped, 1);
});

test("buildRegions handles empty input", () => {
  assert.deepEqual(buildRegions([], {}), { regions: [], unmapped: 0 });
});

test("upscaleThumb / trimSummary", () => {
  assert.equal(upscaleThumb("https://x/a/330px-Foo.jpg"), "https://x/a/960px-Foo.jpg");
  assert.equal(upscaleThumb(undefined), null);
  assert.equal(trimSummary("short"), "short");
  const long = ("Sentence one is here. ".repeat(60)).trim();
  assert.ok(trimSummary(long, 300).length <= 300);
  assert.ok(trimSummary(long, 300).endsWith("."));
});

test("trimSummary does not cut after an initial", () => {
  const s = ("Word ".repeat(60)) + "subspecies of A. zeteki and more text here. " + "Tail ".repeat(20);
  const out = trimSummary(s, 330);
  assert.ok(!/ A\.$/.test(out), out.slice(-30));
});

test("getJson returns null on 404, retries 5xx, throws after retries", async () => {
  const mk = (status, body) => async () => ({ status, ok: status < 400, json: async () => body });
  assert.equal(await getJson("u", { fetchImpl: mk(404) }), null);
  let calls = 0;
  const flaky = async () => (++calls < 2 ? { status: 503, ok: false } : { status: 200, ok: true, json: async () => ({ a: 1 }) });
  assert.deepEqual(await getJson("u", { fetchImpl: flaky, retries: 2 }), { a: 1 });
  await assert.rejects(getJson("u", { fetchImpl: mk(500), retries: 0 }), /failed/);
});

test("pool bounds concurrency and preserves order", async () => {
  let active = 0, peak = 0;
  const out = await pool([1, 2, 3, 4, 5, 6], 2, async (n) => {
    peak = Math.max(peak, ++active);
    await new Promise((r) => setTimeout(r, 5));
    active--;
    return n * 2;
  });
  assert.deepEqual(out, [2, 4, 6, 8, 10, 12]);
  assert.ok(peak <= 2);
});
