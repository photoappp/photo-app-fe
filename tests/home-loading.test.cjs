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
