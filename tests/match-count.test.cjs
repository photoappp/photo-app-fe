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
    assert.match(labels.checkingPhotoCount, /^.+\.\.\.$/);
  }
  assert.equal(TRANSLATIONS.ko.checkingPhotoCount, "확인 중...");
});

test("a draft keeps Checking through indexing and stale results, then switches directly to its count", async () => {
  let revision = 0,
    result,
    request,
    timer;
  const react = {
    useState: (initial) =>
      initial === 0
        ? [
            revision,
            (update) => {
              revision = update(revision);
            },
          ]
        : [
            result,
            (next) => {
              result = next;
            },
          ],
    useMemo: (create) => {
      const next = create();
      if (
        !request ||
        Object.keys(next).some((key) => request[key] !== next[key])
      ) {
        request = next;
      }
      return request;
    },
    useEffect: (effect) => {
      effect();
    },
  };
  const { useMatchCount } = load("../components/useMatchCount.ts", {
    require: (name) =>
      name === "react"
        ? react
        : { useI18n: () => ({ t: (key) => TRANSLATIONS.en[key] }) },
    setTimeout: (callback) => {
      timer = callback;
    },
  });
  const pending = [];
  const props = {
    countInvalidation: { current: null },
    countMatches: () => new Promise((resolve) => pending.push(resolve)),
  };
  const draft = {};
  const label = (updating = false) =>
    "View" + useMatchCount(props, draft, undefined, updating);
  const checking = "View (Checking...)";
  assert.equal(label(true), checking);
  assert.equal(timer, undefined);
  assert.equal(label(), checking);
  timer();
  pending.shift()("pending");
  await Promise.resolve();
  assert.equal(label(), checking);
  props.countInvalidation.current();
  assert.equal(label(), checking);
  timer();
  props.countInvalidation.current();
  assert.equal(label(), checking);
  timer();
  pending.shift()(7);
  await Promise.resolve();
  assert.equal(label(), checking);
  pending.shift()(32);
  await Promise.resolve();
  assert.equal(label(), "View (32)");
  props.countInvalidation.current();
  assert.equal(label(), checking);
  timer();
  pending.shift()(0);
  await Promise.resolve();
  assert.equal(label(), "View (0)");
});
