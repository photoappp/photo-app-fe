const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { runInNewContext } = require("node:vm");
const ts = require("typescript");
const source = readFileSync(
  require.resolve("../lib/services/photoAssetPages.ts"),
  "utf8",
);
const code = ts.transpileModule(source, {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2022,
  },
}).outputText;
function load(getAssetsAsync, onRows) {
  const api = {};
  const modules = {
    "expo-media-library": {
      getAssetsAsync,
      MediaType: { photo: "photo" },
      SortBy: { creationTime: "creationTime" },
    },
    "react-native": { Platform: { OS: "android" } },
    "@/lib/db/photoMetadataDb": { getPhotoMediaKind: () => "photos" },
    "@/lib/geo/countryNames": {},
    "./photoMetadataSync": { upsertPhotoMetadataFromAssets: onRows },
  };
  runInNewContext(code, { exports: api, require: (id) => modules[id] });
  return api;
}
test("paging forwards the cursor and date window and indexes each successful page once", async () => {
  const calls = [],
    rows = [];
  const page = { assets: [{ id: "asset" }], totalCount: 42, endCursor: "next" };
  const api = load(
    async (options) => {
      calls.push(options);
      if (calls.length === 3) throw Error("read failed");
      return options.createdAfter ? { ...page, totalCount: 7 } : page;
    },
    async (assets) => rows.push(assets),
  );
  const fetchPage = api.fetchAssetsPage;
  const first = await fetchPage();
  assert.equal(calls[0].first, 30);
  assert.equal(calls[0].after, undefined);
  const filtered = await fetchPage({
    after: first.endCursor,
    first: 12,
    createdAfter: 1,
    createdBefore: 2,
  });
  assert.deepEqual(
    { ...calls[1], sortBy: [...calls[1].sortBy] },
    {
      first: 12,
      after: "next",
      createdAfter: 1,
      createdBefore: 2,
      mediaType: "photo",
      sortBy: ["creationTime"],
    },
  );
  await assert.rejects(fetchPage(), /read failed/);
  assert.equal(calls.length, 3);
  assert.equal(first.totalCount, 42);
  assert.equal(filtered.totalCount, 7);
  assert.deepEqual(rows, [page.assets, page.assets]);
});
test("the oldest cursor resolves tied timestamps and ignores the zero GPS sentinel", () => {
  const api = load();
  const photos = api.mapDbRowsToPhotos(
    ["b", "a"].map((assetId) => ({
      assetId,
      uri: assetId,
      takenAt: 20,
      latitude: 0,
      longitude: 0,
    })),
  );
  assert.equal(photos[0].location, null);
  assert.equal(photos[0].coordsChecked, true);
  assert.deepEqual(
    { ...api.oldestCursorOfPhotos(photos) },
    { assetId: "a", takenAt: 20 },
  );
});

test("coordinate workers preserve GPS, missing location and failed read distinctions while pausing", async () => {
  const api = {};
  const calls = [];
  const modules = {
    "expo-media-library": {
      async getAssetInfoAsync(id, options) {
        calls.push([id, options.shouldDownloadFromNetwork]);
        if (id === "error") throw Error("unavailable");
        if (id === "camera") return { exif: { "{TIFF}": { Make: "camera" } } };
        if (id === "screenshot") return { exif: {} };
        return { location: { latitude: 43.651, longitude: -79.383 } };
      },
    },
  };
  const source = readFileSync(
    require.resolve("../lib/services/photoLocations.ts"),
    "utf8",
  );
  runInNewContext(
    ts.transpileModule(source, {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
      },
    }).outputText,
    { exports: api, require: (id) => modules[id] },
  );
  const result = await api.readCoordinateBatch(
    ["gps", "camera", "error", "screenshot", "deferred"],
    () => calls.length >= 4,
  );
  assert.deepEqual(calls, [
    ["gps", false],
    ["camera", false],
    ["error", false],
    ["screenshot", false],
  ]);
  assert.deepEqual(JSON.parse(JSON.stringify(result)), {
    resolved: [
      { assetId: "gps", latitude: 43.651, longitude: -79.383, cameraExif: 1 },
    ],
    noLocation: [
      { assetId: "camera", cameraExif: 1 },
      { assetId: "screenshot", cameraExif: 0 },
    ],
    errored: ["error"],
  });
});
