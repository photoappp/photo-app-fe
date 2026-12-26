const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { runInNewContext } = require("node:vm");
const ts = require("typescript");

// Exercise the existing callbacks with controlled effects and timers, without a native library.
function load(name, modules = {}) {
  const cleanups = [],
    timers = new Set(),
    listeners = new Set();
  const listen = (fn) => {
    listeners.add(fn);
    return { remove: () => listeners.delete(fn) };
  };
  const dependencies = {
    react: {
      useRef: (current) => ({ current }),
      useMemo: (f) => f(),
      useCallback: (f) => f,
      useState: (value) => [value, () => {}],
      useEffect: (f) => {
        const cleanup = f();
        if (cleanup) cleanups.push(cleanup);
      },
    },
    "react-native": {
      AppState: {
        currentState: "active",
        addEventListener: (_, fn) => listen(fn),
      },
    },
    "expo-media-library": { addListener: listen },
    "@/lib/db/photoMetadataDb": {
      isAllMediaKinds: (kinds) => kinds.length === 3,
    },
    ...modules,
  };
  const api = {};
  const source = readFileSync(
    require.resolve("../components/home/" + name + ".ts"),
    "utf8",
  );
  runInNewContext(
    ts.transpileModule(source, {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
      },
    }).outputText,
    {
      exports: api,
      require: (id) => dependencies[id],
      setTimeout: (callback, ms) => {
        const timer = { callback, ms };
        timers.add(timer);
        return timer;
      },
      clearTimeout: (timer) => timers.delete(timer),
    },
  );
  return {
    hook: api[name],
    timers,
    listeners,
    dispose: () => cleanups.forEach((f) => f()),
  };
}

function androidPermissions(granted) {
  return {
    PERMISSIONS: {
      READ_MEDIA_IMAGES: "photos",
      READ_EXTERNAL_STORAGE: "storage",
      READ_MEDIA_VISUAL_USER_SELECTED: "selected",
    },
    check: async (key) => granted.has(key),
  };
}

test("Android photo denial opens the settings path and returning never prompts again", async () => {
  let permission = { status: "undetermined", canAskAgain: true };
  let prompts = 0;
  const granted = new Set();
  const { hook } = load("checkPhotoAccess", {
    "react-native": {
      Platform: { OS: "android", Version: 34 },
      PermissionsAndroid: androidPermissions(granted),
    },
    "expo-media-library": {
      getPermissionsAsync: async () => permission,
      requestPermissionsAsync: async () => {
        prompts++;
        permission = { status: "denied", granted: false, canAskAgain: true };
        return permission;
      },
    },
  });
  assert.equal((await hook(true)).granted, false);
  assert.equal((await hook()).granted, false);
  // Photo access was enabled in Settings, but media location is still denied.
  granted.add("photos");
  assert.equal((await hook()).granted, true);
  assert.equal(prompts, 1);
});

test("Android and iOS check limited access independently of the active filters", async () => {
  const Platform = { OS: "android", Version: 34 };
  const assets = [];
  let reads = 0;
  const { hook } = load("checkPhotoAccess", {
    "react-native": {
      Platform,
      PermissionsAndroid: androidPermissions(new Set(["selected"])),
    },
    "expo-media-library": {
      MediaType: { photo: "photo" },
      getPermissionsAsync: async () => ({
        granted: true,
        accessPrivileges: "limited",
      }),
      getAssetsAsync: async (options) => {
        reads++;
        assert.deepEqual({ ...options }, { first: 1, mediaType: "photo" });
        return { assets };
      },
    },
  });
  assert.equal((await hook()).granted, false);
  assets.push({ id: "selected" });
  assert.equal((await hook()).granted, true);
  Platform.OS = "ios";
  assets.pop();
  assert.equal((await hook(true)).granted, false);
  assets.push({ id: "selected-in-settings" });
  assert.equal((await hook()).granted, true);
  assert.equal(reads, 4);
});

test("iOS full access does not require a nonempty library", async () => {
  const { hook } = load("checkPhotoAccess", {
    "react-native": { Platform: { OS: "ios" } },
    "expo-media-library": {
      getPermissionsAsync: async () => ({
        status: "undetermined",
        canAskAgain: true,
      }),
      requestPermissionsAsync: async () => ({
        granted: true,
        accessPrivileges: "all",
      }),
    },
  });
  const access = await hook(true);
  assert.equal(access.granted, true);
  assert.equal(access.firstFullAccess, true);
});

test("only the initial full grant widens the default window", async () => {
  for (const OS of ["android", "ios"]) {
    for (const limited of [false, true]) {
      let permission = { status: "undetermined", canAskAgain: true };
      const { hook } = load("checkPhotoAccess", {
        "react-native": {
          Platform: { OS, Version: 34 },
          PermissionsAndroid: androidPermissions(
            new Set([limited ? "selected" : "photos"]),
          ),
        },
        "expo-media-library": {
          MediaType: { photo: "photo" },
          getPermissionsAsync: async () => permission,
          requestPermissionsAsync: async () => {
            permission = {
              granted: true,
              accessPrivileges: limited ? "limited" : "all",
            };
            return permission;
          },
          getAssetsAsync: async () => ({ assets: [{ id: "one" }] }),
        },
      });
      assert.equal((await hook(true)).firstFullAccess, !limited);
      assert.equal((await hook(true)).firstFullAccess, false);
      assert.equal((await hook()).firstFullAccess, false);
    }
  }
});

test("first full grant chooses the shortest matching range and stops at 12 months", async () => {
  const end = new Date(2024, 4, 31, 17);
  const start = new Date(2024, 4, 1);
  const cases = [
    [start, start],
    [new Date(2024, 3, 30), new Date(2024, 1, 29)],
    [new Date(2024, 1, 29), new Date(2024, 1, 29)],
    [new Date(2024, 1, 28, 23, 59), new Date(2023, 10, 30)],
    [new Date(2023, 10, 29), new Date(2023, 7, 31)],
    [new Date(2023, 7, 30), new Date(2023, 4, 31)],
    [new Date(2020, 0, 1), new Date(2023, 4, 31)],
    [null, new Date(2023, 4, 31)],
  ];
  for (const [latest, expected] of cases) {
    let reads = 0;
    const { hook } = load("firstLaunchRangeStart", {
      "../dateUtil": {
        shiftMonthsClamped: require("date-fns/addMonths").addMonths,
      },
      "date-fns/startOfDay": require("date-fns/startOfDay"),
      "expo-media-library": {
        MediaType: { photo: "photo" },
        SortBy: { creationTime: "created" },
        getAssetsAsync: async (options) => {
          reads++;
          assert.equal(options.first, 1);
          assert.equal(options.mediaType, "photo");
          assert.equal(options.createdBefore, +new Date(2024, 5, 1));
          assert.equal(options.sortBy[0][0], "created");
          assert.equal(options.sortBy[0][1], false);
          return { assets: latest ? [{ creationTime: +latest }] : [] };
        },
      },
    });
    assert.equal(+(await hook(start, end)), +expected);
    assert.equal(reads, 1);
  }
});

test("initial and additional pages keep the filter, database cursor and incomplete-index flag", async () => {
  const filter = { countries: ["Canada"] },
    cursor = { takenAt: 101, assetId: "x" };
  const calls = [];
  const { hook } = load("usePhotoPageReaders");
  const pages = hook(
    async (f, n, after) => {
      calls.push([f, n, after]);
      return {
        usedDb: true,
        photos: [{ uri: "a" }, { uri: "b" }],
        nextAfter: cursor,
        isIndexComplete: false,
        dbHasMore: false,
        totalCount: 2,
        matchingTotalCount: null,
      };
    },
    null,
    () => assert.fail("unexpected library read"),
    { target: "locationSearchTarget", enrich: "locationSearchEnrich" },
  );
  const first = await pages.readInitialPage(filter, 1);
  assert.equal(first.initialBase.length, 1);
  assert.equal(first.nextHasPage, true);
  const next = await pages.readAdditionalPage(
    filter,
    1,
    first.paging,
    null,
    "append",
    () => true,
  );
  assert.equal(next.source, "db");
  assert.equal(next.nextHasPage, true);
  assert.equal(next.dbMatchingTotal, null);
  assert.deepEqual(calls, [
    [filter, 1, null],
    [filter, 1, cursor],
  ]);
});

test("a stale database page cannot trigger a media-library read", async () => {
  const { hook } = load("usePhotoPageReaders");
  const pages = hook(
    async () => ({ usedDb: false, isIndexComplete: false }),
    null,
    () => assert.fail("unexpected library read"),
    { target: "locationSearchTarget", enrich: "locationSearchEnrich" },
  );
  const page = await pages.readAdditionalPage(
    {},
    30,
    { enabled: true, after: null },
    null,
    "append",
    () => false,
  );
  assert.equal(page.done, true);
});

test("pull to refresh uses the latest reload and keeps a busy request queued", async () => {
  const { hook } = load("usePhotoRefresh");
  let reloads = 0;
  const pending = { current: true };
  const refresh = hook({
    reloadPhotosForFilter: async () => {
      reloads++;
    },
    reloadPhotosForFilterRef: { current: null },
    pendingReloadVisible: true,
    requestInFlightRef: { current: true },
    pendingReloadRef: pending,
  });
  assert.equal(reloads, 0);
  assert.equal(pending.current, true);
  await refresh.onRefresh();
  assert.equal(reloads, 1);
});

test("cancelling location search ignores late results and unmount clears the completion timer", async () => {
  const { hook, timers, dispose, listeners } = load(
    "useLocationSearchWorkflow",
  );
  let ready = 0;
  const workflow = hook({
    currentDateTimeFilterSignature: "a",
    currentEstimatedLocationSearchSeconds: 10,
    didInitialLoad: false,
    reloadPhotosForFilterRef: { current: async () => {} },
    ensureVisiblePhotosLocationReady: async () => {
      ready++;
    },
  });
  const pending = workflow.handleLocationSearchConfirm();
  workflow.handleLocationSearchCancel();
  await pending;
  assert.equal(ready, 0);
  await workflow.handleLocationSearchConfirm();
  assert.equal(ready, 1);
  assert.ok([...timers].some((t) => t.ms === 180));
  dispose();
  assert.equal(listeners.size, 0);
  assert.ok(![...timers].some((t) => t.ms === 180));
});

test("metadata start is shared across initial loading and delayed startup, and stops on unmount", async () => {
  let reads = 0;
  const { hook, timers, listeners, dispose } = load("useBackgroundPhotoSync", {
    "@/lib/services/photoMetadataSync": {
      syncPhotoMetadataInBackground: async () => {
        reads++;
      },
    },
  });
  const noop = () => {};
  hook({
    didInitialLoad: true,
    hasPhotoAccess: true,
    filterRef: { current: {} },
    refreshSearchWorkEstimate: noop,
    resolveFirstPageCities: noop,
    refreshDbPlaceOptions: noop,
    requestInFlightRef: { current: false },
    foregroundBusyRef: { current: false },
    recentHomeInteraction: () => false,
  });
  assert.equal(listeners.size, 2);
  [...timers].find((t) => t.ms === 10000).callback();
  const starts = [...timers].filter((t) => t.ms === 3000);
  assert.equal(starts.length, 1);
  dispose();
  starts[0].callback();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(listeners.size, 0);
  assert.equal(reads, 0);
});

test("restoring No Locations keeps the first page empty without reading unfiltered assets", async () => {
  const { hook } = load("usePhotoPageReaders");
  const pages = hook(
    async () => ({
      usedDb: true,
      photos: [],
      dbHasMore: false,
      isIndexComplete: true,
      totalCount: 0,
      matchingTotalCount: 0,
      nextAfter: null,
    }),
    null,
    () => assert.fail("unexpected media query"),
    {},
  );
  const page = await pages.readInitialPage(
    { noLocations: true, mediaKinds: ["photos"] },
    30,
  );
  assert.equal(page.initialBase.length, 0);
  assert.equal(page.nextHasPage, false);
});

test("restored category with no matches uses a completed empty DB page", async () => {
  const { hook } = load("usePhotoPageReaders");
  const pages = hook(
    async () => ({
      usedDb: true,
      photos: [],
      dbHasMore: false,
      isIndexComplete: true,
      totalCount: 0,
      matchingTotalCount: 0,
      nextAfter: null,
    }),
    null,
    () => assert.fail("unexpected library read"),
    {},
  );
  for (const kind of ["others", "photos", "screenshots"]) {
    const page = await pages.readInitialPage({ mediaKinds: [kind] }, 30);
    assert.equal(page.source, "db");
    assert.equal(page.nextHasPage, false);
    assert.equal(page.initialBase.length, 0);
  }
});

test("only Others needs early EXIF classification between library pages", async () => {
  for (const kind of ["photos", "screenshots", "others"]) {
    const writes = [],
      scopes = [];
    const { hook, timers, dispose } = load("useBackgroundPhotoSync", {
      "@/lib/photoFilters": { dayStartMs: () => 100, dayEndNextMs: () => 200 },
      "@/lib/services/photoMetadataSync": {
        syncPhotoMetadataInBackground: async () => {},
      },
      "@/lib/db/photoMetadataDb": {
        getPhotoSyncState: async () => ({ hasNextPage: true }),
        getPhotosMissingCoords: async (limit, scope, exclude) => {
          scopes.push([
            limit,
            scope.dateStartMs,
            scope.dateEndNextMs,
            scope.timeStart,
            scope.timeEnd,
            exclude,
          ]);
          return ["one"];
        },
        updatePhotoCoordinatesByAssetIds: async (rows) => writes.push(...rows),
      },
      "@/lib/services/photoLocations": {
        readCoordinateBatch: async (ids) => ({
          resolved: [],
          noLocation: [{ assetId: ids[0], cameraExif: 0 }],
          errored: [],
        }),
      },
    });
    const noop = () => {};
    hook({
      didInitialLoad: true,
      hasPhotoAccess: true,
      filterRef: {
        current: { mediaKinds: [kind], timeStart: 20, timeEnd: 30 },
      },
      photosRef: { current: [] },
      coordBackfillRunningRef: { current: false },
      refreshSearchWorkEstimate: noop,
      resolveFirstPageCities: noop,
      refreshDbPlaceOptions: noop,
      invalidateMediaKindCache: noop,
      requestInFlightRef: { current: false },
      foregroundBusyRef: { current: false },
      recentHomeInteraction: () => false,
    });
    [...timers].find((t) => t.ms === 3000).callback();
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(
      scopes,
      kind === "others" ? [[8, 100, 200, 20, 30, true]] : [],
    );
    assert.equal(writes.length, kind === "others" ? 1 : 0);
    if (writes.length) assert.equal(writes[0].cameraExif, 0);
    dispose();
  }
});

test("viewer reuses original sources and preserves local iOS previews", () => {
  for (const os of ["ios", "android"]) {
    let items;
    const { hook } = load("useViewerPlayback", {
      "react-native": { Platform: { OS: os } },
      "@/lib/photoViewer": {
        createDetailWindow: (sources) => {
          items = sources;
          return () => {};
        },
      },
    });
    const original = hook({
      viewerPhotoUris: ["a", "b"],
      displayUriMap: {},
      viewerVisible: false,
    });
    assert.equal(original.viewerImages, items);
    const preview = hook({
      viewerPhotoUris: ["a", "b"],
      displayUriMap: os === "ios" ? { a: "file://a" } : {},
      viewerVisible: false,
    });
    assert.equal(preview.viewerImages[0].uri, os === "ios" ? "file://a" : "a");
    assert.equal(preview.viewerImages[1], items[1]);
    assert.equal(items[0].uri, "a");
  }
});

test("startup defers city enrichment during thumbnail paint and interactions without duplicate reads", () => {
  const { hook, timers, dispose } = load("useBackgroundPhotoSync");
  const busy = { current: true };
  let touches = true,
    cities = 0,
    reads = 0;
  hook({
    didInitialLoad: true,
    hasPhotoAccess: true,
    filterRef: { current: {} },
    requestInFlightRef: { current: false },
    foregroundBusyRef: busy,
    recentHomeInteraction: () => touches,
    refreshSearchWorkEstimate: () => reads++,
    refreshDbPlaceOptions: () => reads++,
    resolveFirstPageCities: () => cities++,
  });
  const tick = () =>
    [...timers]
      .filter((t) => t.ms === 1000)
      .at(-1)
      .callback();
  tick();
  busy.current = false;
  tick();
  assert.equal(cities, 0);
  touches = false;
  tick();
  assert.equal(cities, 1);
  assert.equal(reads, 0);
  dispose();
});

test("superseded filter stops after native page read before hydration", async () => {
  let stale = false;
  const { hook } = load("usePhotoPageReaders", {
    "@/lib/photoFilters": { dayStartMs: () => 1, dayEndNextMs: () => 2 },
    "@/lib/services/photoAssetPages": {
      fetchAssetsPage: async () => {
        stale = true;
        return { assets: [] };
      },
      hydrateAssetsToPhotos: () => assert.fail("unexpected hydration"),
    },
  });
  const pages = hook(null, null, async () => {}, {});
  await assert.rejects(
    pages.collectPhotosForTarget({
      mode: "filter-reset",
      currentFilter: {},
      targetCount: 5,
      assertCurrent() {
        if (stale) throw Error("stale");
      },
    }),
    /stale/,
  );
});

test("incremental pages yield to active touches before reading another page", async () => {
  for (const [progress, budget] of [
    ["ids", 50],
    ["changes", 250],
    [undefined, 1500],
  ]) {
    let reads = 0,
      busy = false;
    const { hook, timers, dispose } = load("useBackgroundPhotoSync", {
      "@/lib/services/photoMetadataSync": {
        syncPhotoMetadataInBackground: async () => {
          reads++;
          return progress;
        },
      },
      "@/lib/db/photoMetadataDb": {
        getPhotoSyncState: async () => ({ hasNextPage: true }),
      },
    });
    hook({
      didInitialLoad: true,
      hasPhotoAccess: true,
      filterRef: { current: { mediaKinds: ["photos"] } },
      requestInFlightRef: { current: false },
      foregroundBusyRef: { current: false },
      recentHomeInteraction: () => busy,
      invalidateMediaKindCache: () => {},
    });
    [...timers].find((t) => t.ms === 3000).callback();
    await new Promise((resolve) => setImmediate(resolve));
    const next = [...timers].at(-1);
    assert.ok(next.ms >= 0 && next.ms <= budget);
    busy = true;
    next.callback();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(reads, 1);
    assert.equal([...timers].at(-1).ms, 1000);
    dispose();
  }
});
