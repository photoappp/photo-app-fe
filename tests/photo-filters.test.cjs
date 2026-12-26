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

test("rapid taps update only the targeted photo snapshot and preserve selection mode", () => {
  const store = load("photoSelectionStore").createPhotoSelectionStore();
  assert.equal(store.checked("a"), undefined);
  store.toggle("a");
  const first = store.read();
  const history = [];
  const stop = store.subscribe(() =>
    history.push([
      store.active(),
      store.checked("a"),
      store.checked("b"),
      store.read()?.size,
    ]),
  );
  store.toggle("b");
  store.toggle("b");
  store.toggle("a");
  stop();
  store.replace(null);
  assert.deepEqual(history, [
    [true, true, true, 2],
    [true, true, false, 1],
    [true, false, false, 0],
  ]);
  assert.deepEqual([...first], ["a"]);
  assert.equal(store.active(), false);
});

test("select visible replaces earlier taps and the next tap uses that selection", () => {
  const store = load("photoSelectionStore").createPhotoSelectionStore();
  store.toggle("offscreen");
  store.replace(new Set(["a", "b"]));
  store.toggle("a");
  assert.deepEqual([...store.read()], ["b"]);
  store.replace(new Set());
  assert.equal(store.active(), true);
  store.toggle("b");
  assert.deepEqual([...store.read()], ["b"]);
});

test("cell listeners follow mode, targeted taps, bulk changes and recycling", () => {
  const store = load("photoSelectionStore").createPhotoSelectionStore();
  const events = [];
  const stop = store.subscribePhoto("a", () => events.push("a"));
  store.subscribePhoto("b", () => events.push("b"));
  store.toggle("a");
  store.toggle("a");
  store.replace(new Set(["b"]));
  stop();
  store.toggle("a");
  store.replace(null);
  assert.deepEqual(events, ["a", "b", "a", "b", "b"]);
});

test("viewer preserves first metadata match and filtered-only photos", () => {
  const a = { uri: "a" };
  const b = { uri: "b" };
  const index = load("photoViewer").indexViewerPhotos(
    [a, { uri: "a" }],
    [{ uri: "a" }, b],
  );
  assert.equal(index.get("a"), a);
  assert.equal(index.get("b"), b);
  assert.equal(index.get("unknown"), undefined);
});

test("map opens first photo before adjacent reads and shares them across swipes", async () => {
  const reads = [];
  const seen = [];
  const items = Array.from({ length: 1000 }, (_, i) => ({
    sourceUri: "ph://" + i,
  }));
  const show = load("photoViewer").createDetailWindow(items, async (uri) => {
    reads.push(uri);
    return uri + "-local";
  });
  await show(
    0,
    () => true,
    (updates) => seen.push([reads.length, updates[0].uri]),
  );
  assert.deepEqual(seen, [
    [1, "ph://0-local"],
    [2, "ph://1-local"],
  ]);
  await show(
    1,
    () => true,
    () => {},
  );
  assert.deepEqual(reads, ["ph://0", "ph://1", "ph://2"]);
});

test("swipes prepare only immediate local neighbors and share a pending lookup on reversal", async () => {
  const reads = [];
  let release;
  const slow = new Promise((resolve) => {
    release = resolve;
  });
  const items = ["a", "b", "c", "d"].map((id) => ({ sourceUri: "ph://" + id }));
  const show = load("photoViewer").createDetailWindow(
    items,
    async (uri, localOnly) => {
      reads.push([uri, localOnly]);
      if (uri === "ph://c") await slow;
      return uri + "-local";
    },
  );
  const seen = [];
  let index = 1;
  const visit = (i) =>
    show(
      i,
      () => index === i,
      (updates) => seen.push(...updates.map((u) => u.uri)),
    );
  const first = visit(1);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(reads, [
    ["ph://b", false],
    ["ph://c", true],
    ["ph://a", true],
  ]);
  index = 2;
  const second = visit(2);
  release();
  await Promise.all([first, second]);
  assert.deepEqual(seen, [
    "ph://b-local",
    "ph://c-local",
    "ph://d-local",
    "ph://b-local",
  ]);
  index = 1;
  await visit(1);
  assert.equal(reads.length, 4);
});

test("swiping onto a cloud-only photo can request its original after local preparation", async () => {
  const reads = [];
  const items = [{ sourceUri: "ph://a" }, { sourceUri: "ph://b" }];
  const show = load("photoViewer").createDetailWindow(
    items,
    async (uri, localOnly) => {
      reads.push([uri, localOnly]);
      return localOnly ? uri : uri + "-original";
    },
  );
  await show(
    0,
    () => true,
    () => {},
  );
  const seen = [];
  await show(
    1,
    () => true,
    (updates) => seen.push(updates[0].uri),
  );
  assert.deepEqual(reads, [
    ["ph://a", false],
    ["ph://b", true],
    ["ph://b", false],
  ]);
  assert.equal(seen[0], "ph://b-original");
});

test("viewer patch keeps the loaded iOS layer and skips scroll echoes", () => {
  const patch = readFileSync(
    require.resolve("../patches/react-native-image-viewing+0.2.2.patch"),
    "utf8",
  );
  const { parsePatchFile } = require("patch-package/dist/patch/parse");
  assert.equal(parsePatchFile(patch).length, 2);
  assert.match(patch, /if \(!visible \|\| imageIndex === currentImageIndex\)/);
  assert.match(patch, /\[displayed, imageSrc\]/);
  assert.match(patch, /key=\{source.uri\}/);
  assert.match(patch, /requested.current.uri === source.uri/);
});

test("closing a map cluster suppresses late updates and adjacent reads", async () => {
  let active = true;
  let count = 0;
  const show = load("photoViewer").createDetailWindow(
    [{ sourceUri: "ph://a" }, { sourceUri: "ph://b" }],
    async (uri) => {
      count++;
      return uri;
    },
  );
  const pending = show(
    0,
    () => active,
    () => assert.fail("stale image"),
  );
  active = false;
  await pending;
  assert.equal(count, 1);
});

test("home and map use the same PhotoKit identifier with suffixes and queries", () => {
  const parse = load("photoAssetId").getAssetIdFromPhUri;
  assert.equal(parse("ph://asset/L0/001?size=small"), "asset");
  assert.equal(parse("ph://asset?size=small"), "asset");
  assert.equal(parse("ph://"), null);
  assert.equal(parse("content://asset"), null);
});

test("viewer trims completed lookups and reuses recent results", async () => {
  const calls = [];
  const items = Array.from({ length: 70 }, (_, i) => ({
    sourceUri: "content://" + i,
  }));
  const show = load("photoViewer").createDetailWindow(items, async (uri) => {
    calls.push(uri);
    return "file://" + uri;
  });
  for (let i = 0; i < 70; i++)
    await show(
      i,
      () => true,
      () => {},
    );
  await show(
    69,
    () => true,
    () => {},
  );
  await show(
    0,
    () => true,
    () => {},
  );
  assert.equal(calls.length, 71);
  assert.equal(calls.at(-1), items[0].sourceUri);
});
