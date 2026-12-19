const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { runInNewContext } = require("node:vm");
const ts = require("typescript");

test("home slideshow ignores duplicate starts and cancels stale timers and pending warmups", async () => {
  const timers = new Set();
  const events = [];
  const modules = {
    react: {
      useState: (value) => [value, () => {}],
      useMemo: (f) => f(),
      useEffect: (f) => f(),
      useCallback: (f) => f,
      useRef: (current) => ({ current }),
    },
    "./context/SlideshowTimeContext": {
      useSlideshowTime: () => ({ slideshowTime: 3000 }),
    },
    "@/lib/analytics": { recordAnalyticsEvent: (name) => events.push(name) },
    "@/components/SlideshowWarmup": {
      useSlideshowWarmup: () => ({ warmUp: async () => {} }),
    },
  };
  const api = {};
  const source = readFileSync(
    require.resolve("../components/useHomeSlideshow.ts"),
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
      require: (id) => modules[id],
      setTimeout: (callback, ms) => {
        const timer = { callback, ms };
        timers.add(timer);
        return timer;
      },
      clearTimeout: (timer) => timers.delete(timer),
    },
  );
  let index = 0,
    starts = 0,
    visible = false;
  const controller = api.useHomeSlideshow({
    viewerIndexRef: { current: 0 },
    setViewerIndex: (n) => {
      index = typeof n === "function" ? n(index) : n;
    },
    setViewerVisible: (v) => {
      visible = v;
    },
    setViewerPhotoUris: () => {},
  });
  const args = {
    currentUris: ["a", "b", "c"],
    safeIndex: 1,
    resolveViewerDetailUri: async () => {},
    resolveDisplayUri: async (uri) => uri,
    onStart: () => starts++,
  };
  await Promise.all([controller.playSlides(args), controller.playSlides(args)]);
  assert.equal(starts, 1);
  assert.equal(index, 1);
  const pending = [...timers].find((t) => t.ms === 3000);
  controller.pauseSlideshowToDetail();
  assert.equal(visible, true);
  assert.ok(!timers.has(pending));
  pending.callback();
  assert.equal(index, 1);
  const warmup = controller.playSlides(args);
  controller.closeViewer();
  await warmup;
  assert.equal(starts, 1);
  assert.equal(visible, false);
  assert.deepEqual(events, []);
  controller.handleCloseSlideshow();
  assert.deepEqual(events, ["slideshow_closed"]);
});
