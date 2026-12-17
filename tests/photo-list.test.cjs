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
