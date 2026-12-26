const assert = require("node:assert/strict");
const { test } = require("node:test");
const { readFileSync } = require("node:fs");
const { runInNewContext } = require("node:vm");
const ts = require("typescript");

const source = readFileSync(require.resolve("../lib/photoList.ts"), "utf8");
const photoList = {};
runInNewContext(
  ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText,
  { exports: photoList },
);

// The first two images span [10, 70) and [74, 134) vertically.
const grid = { padding: 8, margin: 2, rowHeight: 64, columns: 5 };
test("footer waits for the filtered page and its thumbnails before showing a count", () => {
  const page = {
    visibleCount: 1,
    loading: false,
    hasNextPage: false,
    painting: false,
  };
  const count = (changes) =>
    photoList.matchingFooterCount({ ...page, ...changes });
  assert.equal(count({ loading: true }), null);
  assert.equal(count({ hasNextPage: true }), null);
  assert.equal(count({ visibleCount: 10, painting: true }), null);
  assert.equal(count({ visibleCount: 10 }), 10);
  assert.equal(count({}), 1);
  assert.equal(count({ visibleCount: 0, loading: true }), null);
  assert.equal(count({ visibleCount: 0 }), 0);
});
function range(y, height) {
  return { ...photoList.visibleGridRange(y, height, grid) };
}

test("Select All excludes unmeasured views, padding and gaps", () => {
  assert.deepEqual(range(30, 0), { start: 0, end: 0 });
  assert.deepEqual(range(0, 10), { start: 0, end: 0 });
  assert.deepEqual(range(70, 4), { start: 5, end: 5 });
});

test("Select All includes partial rows and excludes off-screen rows", () => {
  assert.deepEqual(range(0, 74), { start: 0, end: 5 });
  assert.deepEqual(range(69, 6), { start: 0, end: 10 });
  assert.deepEqual(range(70, 68), { start: 5, end: 10 });
});

test("refilling a deletion preserves retained photos and skips overlapping assets", () => {
  const photo = (assetId, takenAt) => ({
    assetId,
    takenAt,
    uri: "file://" + assetId,
  });
  const retained = [photo("a", 5), photo("c", 3)];
  const page = [
    { ...retained[1], uri: "content://c" },
    photo("d", 3),
    photo("e", 2),
  ];
  const merged = photoList.mergeDbPhotoPage(retained, page);
  assert.deepEqual(
    Array.from(merged, (p) => p.assetId),
    ["a", "c", "d", "e"],
  );
  assert.equal(merged[1], retained[1]);
  assert.equal(photoList.mergeDbPhotoPage(retained, []).length, 2);
});

const deletion = {};
runInNewContext(
  ts.transpileModule(
    readFileSync(require.resolve("../lib/photoDeletion.ts"), "utf8"),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
      },
    },
  ).outputText,
  { exports: deletion },
);
test("only a verified deletion on the same indexed page can reuse rows", () => {
  const base = [{ assetId: "a" }, { assetId: "b" }];
  assert.ok(deletion.containsSelectedPhotos(base, ["b"]));
  assert.equal(deletion.containsSelectedPhotos(base, ["b", "c"]), false);
  const snapshot = {
    base,
    removed: new Set(["b"]),
    count: { filterKey: "all", total: 40 },
    deletedRows: 1,
    version: 3,
    samePage: true,
    filterKey: "all",
    visibleCount: 2,
    indexing: false,
    visibleVersion: 3,
    currentVersion: 4,
  };
  const result = deletion.planDeletionRefill(snapshot);
  assert.equal(result.expectedTotal, 39);
  assert.deepEqual(result.retained, [base[0]]);
  for (const change of [
    { samePage: false },
    { currentVersion: 5 },
    { visibleVersion: 2 },
    { deletedRows: 0 },
    { indexing: true },
    { count: null },
    { filterKey: "changed" },
    { visibleCount: 1 },
    { removed: new Set(["absent"]) },
  ]) {
    assert.equal(
      deletion.planDeletionRefill({ ...snapshot, ...change }).retained,
      undefined,
    );
  }
});

test("place refresh reuses unchanged grids and replaces only changed photos", () => {
  const photos = [
    { uri: "a", location: { latitude: 45, longitude: -70 }, country: "Canada" },
    { uri: "b", city: "Seoul" },
  ];
  const same = photoList.mergePhotoPlaces(photos, [
    { ...photos[0], location: { ...photos[0].location } },
    { uri: "b", city: null },
  ]);
  assert.equal(same, photos);
  const next = photoList.mergePhotoPlaces(photos, [
    { uri: "a", city: "Toronto" },
  ]);
  assert.notEqual(next, photos);
  assert.equal(next[1], photos[1]);
  assert.equal(next[0].city, "Toronto");
  assert.equal(next[0].location, photos[0].location);
  assert.equal(photos[0].city, undefined);
});
