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

test("only indexed countries for the current date, time and language can skip GPS preparation", () => {
  const range = {
    dateStart: new Date(2026, 1, 1),
    dateEnd: new Date(2026, 1, 8),
    timeStart: 1320,
    timeEnd: 300,
  };
  const key = filters.placeOptionsKey(range, "en");
  const index = {
    key,
    options: [{ country: "Canada", city: null }],
    hasCountries: true,
  };
  assert.equal(filters.hasIndexedCountriesFor(index, key), true);
  for (const change of [
    { dateStart: new Date(2026, 0, 31) },
    { dateEnd: new Date(2026, 1, 9) },
    { timeStart: 1300 },
    { timeEnd: 310 },
  ]) {
    const other = filters.placeOptionsKey({ ...range, ...change }, "en");
    assert.equal(filters.hasIndexedCountriesFor(index, other), false);
  }
  assert.equal(
    filters.hasIndexedCountriesFor(index, filters.placeOptionsKey(range, "ko")),
    false,
  );
  for (const rows of [[], [{ country: "No location", city: null }]]) {
    const pending = filters.updatePlaceOptions(index, key, rows, false);
    assert.equal(filters.hasIndexedCountriesFor(pending, key), false);
  }
});

test("unchanged place rows preserve selection state but changed cities and removed countries refresh it", () => {
  const row = { country: "Canada", city: "Toronto" };
  const index = { key: "today", options: [row], hasCountries: true };
  const refresh = (rows) =>
    filters.updatePlaceOptions(index, index.key, rows, rows.length > 0);
  assert.equal(refresh([{ ...row }]), index);
  assert.notEqual(refresh([{ ...row, city: "Ottawa" }]), index);
  assert.notEqual(refresh([{ ...row, country: "USA" }]), index);
  assert.notEqual(refresh([]), index);
});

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
