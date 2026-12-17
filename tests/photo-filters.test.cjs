const assert = require("node:assert/strict");
const { test } = require("node:test");
const { readFileSync } = require("node:fs");
const { runInNewContext } = require("node:vm");
const ts = require("typescript");
function load(name) {
  const exports = {};
  const code = readFileSync(require.resolve("../lib/" + name + ".ts"), "utf8");
  runInNewContext(
    ts.transpileModule(code, {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
      },
    }).outputText,
    {
      exports,
      require: (id) =>
        id === "./photoDateTime" ? load("photoDateTime") : require(id),
    },
  );
  return exports;
}
const filters = load("photoFilters");
test("overnight searches keep only the evening and following morning, inclusively", () => {
  const f = {
    dateStart: new Date(2026, 0, 1),
    dateEnd: new Date(2026, 0, 2),
    timeStart: 1320,
    timeEnd: 120,
  };
  const match = (day, hour) =>
    filters.matchesDateTimeFilter(
      { creationTime: new Date(2026, 0, day, hour).getTime() },
      f,
    );
  assert.equal(match(1, 2), false);
  assert.equal(match(1, 22), true);
  assert.equal(match(2, 2), true);
  assert.equal(match(2, 3), false);
  assert.equal(match(2, 22), false);
});
test("location filtering keeps aliases and missing locations, and ignores screenshot-only filters", () => {
  const photos = [
    {},
    { location: {}, country: "Canada", cityApprox: "Toronto" },
    { location: {}, country: "Canada", city: "Ottawa" },
  ];
  const f = {
    mediaKinds: ["photos"],
    countries: ["Canada", "None"],
    cities: ["GTA"],
  };
  const apply = () =>
    filters.applyLocationFilter(photos, f, "None", { GTA: ["Toronto"] });
  assert.deepEqual(apply(), photos.slice(0, 2));
  f.mediaKinds = ["screenshots"];
  assert.equal(apply(), photos);
});

test("location enrichment depends on active photo filters", () => {
  const filter = { mediaKinds: ["photos"], countries: [], cities: [] };
  assert.equal(filters.shouldUseGeocoding(filter), false);
  filter.countries = ["Canada"];
  assert.equal(filters.shouldUseGeocoding(filter), true);
  filter.countries = [];
  filter.cities = ["Toronto"];
  assert.equal(filters.shouldUseGeocoding(filter), true);
  filter.mediaKinds = ["screenshots", "others"];
  assert.equal(filters.shouldUseGeocoding(filter), false);
});
