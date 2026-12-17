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
