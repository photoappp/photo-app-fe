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
  const first = api.readLocalAssetInfo("shared");
  assert.equal(first, api.readLocalAssetInfo("shared"));
  await first;
  await api.readLocalAssetInfo("shared");
  await assert.rejects(api.readLocalAssetInfo("error"));
  await assert.rejects(api.readLocalAssetInfo("error"));
  assert.deepEqual(calls.splice(0), [
    ["shared", false],
    ["shared", false],
    ["error", false],
    ["error", false],
  ]);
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

test("location enrichment skips known missing GPS and resolves shared places once", async () => {
  const api = {},
    reads = [],
    writes = [];
  let lookups = 0;
  const modules = {
    "expo-media-library": {
      getAssetInfoAsync: async (id, options) => {
        reads.push([id, options.shouldDownloadFromNetwork]);
        return { location: { latitude: 43.65, longitude: -79.38 } };
      },
    },
    "@/lib/db/photoMetadataDb": {
      updatePhotoCoordinatesByAssetIds: async (rows) =>
        writes.push(rows.length),
    },
    "@/lib/geo/countryLookup": {
      lookupCountryCode: () => {
        lookups++;
        return "CAN";
      },
    },
    "@/lib/geo/countryNames": { countryDisplayName: () => "Canada" },
    "@/lib/geo/cityLookup": { approxCityForCoords: () => "Toronto" },
    "@/lib/services/perfMetrics": { recordPerfMetric: () => {} },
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
  const photos = await api.enrichPhotoLocations(
    [
      { uri: "a", assetId: "a" },
      { uri: "b", assetId: "b" },
      { uri: "c", coordsChecked: true },
    ],
    () => {},
  );
  assert.deepEqual(reads, [
    ["a", false],
    ["b", false],
  ]);
  assert.deepEqual(writes, [2]);
  assert.equal(lookups, 1);
  assert.equal(photos[0].city, "Toronto");
  assert.equal(photos[1].country, "Canada");
  assert.equal(photos[2].city, null);
});

test("checkpoint sync prioritizes changes and completes deletion checks before committing", async () => {
  const source = readFileSync(
    require.resolve("../lib/services/photoMetadataSync.ts"),
    "utf8",
  );
  const js = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;
  for (const mode of ["audit", "delta", "full"]) {
    const api = {},
      events = [];
    const pages = [
      {
        assets: [{ id: "added", uri: "new" }],
        ids: ["added"],
        deleted: [],
        done: false,
      },
      {
        assets: [],
        ids: mode === "delta" ? [] : ["old"],
        deleted: mode === "delta" ? ["gone"] : [],
        done: false,
      },
      { assets: [], ids: [], deleted: [], done: true },
    ];
    const modules = {
      "@/lib/services/librarySync": {
        librarySync: {
          begin: async (saved) => {
            assert.equal(saved, "before");
            return { handle: "session", mode };
          },
          read: async () => pages.shift(),
          finish: async () => "after",
          close: async () => {},
        },
      },
      "@/lib/services/perfMetrics": { recordPerfMetric: () => {} },
      "@/lib/db/photoMetadataDb": {
        initPhotoMetadataDb: async () => {},
        ensureTakenMinutesMatchTimeZone: async () => ({ updated: false }),
        getNativeSyncCheckpoint: async () => "before",
        resetSyncStaging: async () => {},
        updatePhotoSyncState: async (state) => {
          if (!state.hasNextPage) events.push("done");
        },
        upsertPhotoMetadataRows: async (rows) => events.push(rows[0].assetId),
        stageSyncSeenIds: async (ids) => events.push("seen:" + ids[0]),
        markPhotoMetadataDeletedByAssetIds: async (ids) => {
          events.push(ids[0]);
          return 1;
        },
        markDeletedNotStaged: async () => {
          events.push("audit");
          return 1;
        },
        setNativeSyncCheckpoint: async (key) => events.push(key),
      },
    };
    runInNewContext(js, { exports: api, require: (id) => modules[id] });
    const read = () => api.syncPhotoMetadataInBackground({ maxPages: 1 });
    assert.equal(await read(), mode === "full" ? undefined : "changes");
    assert.equal(
      await read(),
      mode === "audit" ? "ids" : mode === "delta" ? "changes" : undefined,
    );
    assert.ok(!events.includes("after"));
    await read();
    assert.deepEqual(
      events,
      mode === "delta"
        ? ["added", "gone", "after", "done"]
        : ["added", "seen:added", "seen:old", "audit", "after", "done"],
    );
  }
});
