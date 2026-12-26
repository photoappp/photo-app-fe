const assert = require("node:assert/strict");
const { test } = require("node:test");
const { readFileSync } = require("node:fs");
const { runInNewContext } = require("node:vm");
const ts = require("typescript");

function load(name, globals = {}) {
  const exports = {};
  const code = readFileSync(require.resolve("../lib/" + name + ".ts"), "utf8");
  runInNewContext(
    ts.transpileModule(code, {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
      },
    }).outputText,
    { exports, ...globals },
  );
  return exports;
}

test("wheel taps exclude padding and resolve both sides of a row boundary", () => {
  const { wheelTapIndex } = load("filterWheels");
  assert.deepEqual(
    [-1, 0, 39.9, 40, 119.9, 120, NaN].map((y) => wheelTapIndex(y, 40, 3)),
    [-1, 0, 0, 1, 2, -1, -1],
  );
});

test("first wheel paint keeps tap indices and the full scroll extent", () => {
  const { wheelWindow, wheelTapIndex } = load("filterWheels");
  for (const count of [1, 12, 24, 31, 60, 127]) {
    for (let i = 0; i < count; i++) {
      const { start, end } = wheelWindow(i, count, false);
      assert.ok(start >= 0 && end <= count && end - start <= 11);
      assert.ok(start <= Math.max(0, i - 1) && end >= Math.min(count, i + 2));
      for (const h of [44, 48]) {
        assert.equal(wheelTapIndex(i * h + h / 2, h, count), i);
        assert.equal(
          start * h + (end - start) * h + (count - end) * h,
          count * h,
        );
      }
      assert.deepEqual(
        { ...wheelWindow(i, count, true) },
        { start: 0, end: count },
      );
    }
  }
});

test("thumbnail warmup shares the visible cache key and excludes duplicates and cloud sources", () => {
  const { gridSource, nextGridThumbnails } = load("gridThumbnail");
  const a = { uri: "file:///a", assetId: "a", takenAt: 10 };
  const b = { uri: "content://media/b" };
  const c = { uri: "file:///c" };
  const pages = [
    [a, c, b],
    [b, c, a],
    [{ uri: "ph://d" }, { uri: "https://example.com/e" }],
  ];
  assert.equal(gridSource(a).cacheKey, "a:10");
  assert.deepEqual([...nextGridThumbnails([a], pages, 3)], [b, c]);
  assert.deepEqual([...nextGridThumbnails([], pages, 1)], [a]);
  assert.deepEqual([...nextGridThumbnails([], pages, 0)], []);
});

test("month labels are cached per language and preserve the localized calendar", () => {
  const { monthLabels } = load("filterWheels");
  for (const lang of ["en", "ko", "ja", "es", "fr", "zh-CN", "zh-TW"]) {
    const labels = monthLabels(lang);
    assert.equal(labels, monthLabels(lang));
    assert.equal(labels.length, 12);
    const formatter = new Intl.DateTimeFormat(lang, {
      month: "short",
      timeZone: "UTC",
    });
    labels.forEach((label, i) =>
      assert.equal(
        label,
        lang === "ko" ? String(i + 1) : formatter.format(Date.UTC(2020, i, 1)),
      ),
    );
  }
});

test("native dismissal releases only the latest tap once for the matching sheet", () => {
  const { createSheetTransition } = load("filterSheetTransition", {
    clearTimeout,
  });
  const opened = [];
  const gate = createSheetTransition((k) => opened.push(k), true);
  gate.request("date");
  gate.close("date");
  gate.request("location");
  gate.request("time");
  gate.finish("location");
  assert.deepEqual(opened, ["date"]);
  gate.finish("date");
  gate.finish("date");
  assert.deepEqual(opened, ["date", "time"]);
});

test("slide guard releases pending taps and cancels them on blur or unmount", () => {
  let run;
  const { createSheetTransition } = load("filterSheetTransition", {
    setTimeout(fn, delay) {
      assert.equal(delay, 350);
      run = fn;
      return 1;
    },
    clearTimeout() {
      run = undefined;
    },
  });
  const opened = [];
  const gate = createSheetTransition((k) => opened.push(k), false);
  gate.close("time");
  gate.request("date");
  assert.deepEqual(opened, []);
  run();
  gate.close("date");
  gate.request("time");
  gate.cancelPending();
  run();
  gate.close("location");
  gate.request("date");
  gate.dispose();
  assert.equal(run, undefined);
  assert.deepEqual(opened, ["date"]);
});

test("scroll preparation only reads the adjacent local row and keeps iOS keys", () => {
  const { directionalRow, gridSource } = load("gridThumbnail");
  const photos = [
    "file://a",
    "content://b",
    "ph://c",
    "ph://d",
    "file://e",
  ].map((uri, i) => ({ uri, assetId: String(i) }));
  const row = (start) =>
    directionalRow(
      photos,
      start,
      2,
      new Set(["file://a"]),
      new Map([["ph://c", "file://c"]]),
    );
  assert.equal(row(-2).length, 0);
  assert.equal(row(0)[0].uri, "content://b");
  assert.equal(row(2).length, 1);
  assert.equal(row(2)[0].uri, "file://c");
  assert.equal(gridSource(row(2)[0]).cacheKey, gridSource(photos[2]).cacheKey);
  assert.equal(row(4).length, 1);
});
