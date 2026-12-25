const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { runInNewContext } = require("node:vm");
const ts = require("typescript");

function load(path, context = {}) {
  const api = {};
  const source = readFileSync(require.resolve(path), "utf8");
  runInNewContext(
    ts.transpileModule(source, {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
      },
    }).outputText,
    { ...context, exports: api },
  );
  return api;
}

const { TRANSLATIONS } = load("../constants/Translations.ts");

test("all seven languages have an in-place count status", () => {
  assert.equal(Object.keys(TRANSLATIONS).length, 7);
  for (const labels of Object.values(TRANSLATIONS)) {
    assert.ok(labels.countingPhotos.endsWith(labels.checkingPhotoCount));
    assert.match(labels.checkingPhotoCount, /^.+\.\.\.$/);
  }
  assert.equal(TRANSLATIONS.ko.checkingPhotoCount, "불러오는 중...");
});

function countHarness() {
  const state = [],
    effects = [],
    timers = new Map();
  let slot,
    request,
    now = 0;
  const react = {
    useState(initial) {
      const i = slot++;
      if (!(i in state)) state[i] = initial;
      return [
        state[i],
        (next) => {
          state[i] = typeof next === "function" ? next(state[i]) : next;
        },
      ];
    },
    useMemo(create) {
      const next = create();
      if (
        !request ||
        Object.keys(next).some((key) => request[key] !== next[key])
      )
        request = next;
      return request;
    },
    useEffect(effect, deps) {
      const i = slot++;
      const prev = effects[i];
      if (prev && deps.every((dep, j) => dep === prev.deps[j])) return;
      prev?.cleanup?.();
      effects[i] = { deps, cleanup: effect() };
    },
  };
  const { useMatchCount, useDelayedCountStatus } = load(
    "../components/useMatchCount.ts",
    {
      require: (name) =>
        name === "react"
          ? react
          : { useI18n: () => ({ t: (key) => TRANSLATIONS.en[key] }) },
      setTimeout(callback, delay) {
        timers.set(callback, now + delay);
        return callback;
      },
      clearTimeout: (callback) => timers.delete(callback),
    },
  );
  function advance(ms) {
    now += ms;
    for (const [callback, deadline] of timers) {
      if (deadline > now) continue;
      timers.delete(callback);
      callback();
    }
  }
  function ViewLabel(props, draft, updating) {
    slot = 0;
    return "View" + useMatchCount(props, draft, undefined, updating);
  }
  function FooterStatus(key) {
    slot = 0;
    return useDelayedCountStatus(key);
  }
  return { advance, timers, ViewLabel, FooterStatus };
}

test("home count delay resets on filter changes and cancels on completion", () => {
  const { advance, timers, FooterStatus } = countHarness();
  assert.equal(FooterStatus("photos"), false);
  advance(999);
  assert.equal(FooterStatus(null), false);
  assert.equal(timers.size, 0);
  assert.equal(FooterStatus("photos"), false);
  advance(999);
  assert.equal(FooterStatus("photos"), false);
  advance(1);
  assert.equal(FooterStatus("photos"), true);
  assert.equal(FooterStatus("screenshots"), false);
  advance(1000);
  assert.equal(FooterStatus("screenshots"), true);
  assert.equal(FooterStatus(null), false);
  assert.equal(FooterStatus("screenshots"), false);
});

test("View delays Loading for one second per draft and ignores stale counts", async () => {
  const { advance, timers, ViewLabel } = countHarness();
  const pending = [];
  const props = {
    countInvalidation: { current: null },
    countMatches: () => new Promise((resolve) => pending.push(resolve)),
  };
  let draft = {};
  const label = (updating = false) => ViewLabel(props, draft, updating);
  const checking = "View (Loading...)";
  assert.equal(label(true), "View");
  advance(500);
  assert.equal(label(), "View");
  advance(499);
  pending.shift()("pending");
  await Promise.resolve();
  assert.equal(label(), "View");
  advance(1);
  assert.equal(label(), checking);
  props.countInvalidation.current();
  assert.equal(label(), checking);
  advance(80);
  props.countInvalidation.current();
  assert.equal(label(), checking);
  advance(80);
  pending.shift()(7);
  await Promise.resolve();
  assert.equal(label(), checking);
  pending.shift()(32);
  await Promise.resolve();
  assert.equal(label(), "View (32)");

  draft = {};
  assert.equal(label(), "View");
  advance(900);
  draft = {};
  assert.equal(label(), "View");
  advance(100);
  pending.shift()(9);
  await Promise.resolve();
  assert.equal(label(), "View");
  pending.shift()(0);
  await Promise.resolve();
  assert.equal(label(), "View (0)");
  advance(1000);
  assert.equal(label(), "View (0)");
  draft = {};
  assert.equal(label(), "View");
  draft = null;
  assert.equal(label(), "View");
  assert.equal(timers.size, 0);
});
