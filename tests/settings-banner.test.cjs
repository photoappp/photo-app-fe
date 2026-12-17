const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { test } = require("node:test");
const { runInNewContext } = require("node:vm");
const ts = require("typescript");

const source = readFileSync(
  require.resolve("../lib/ads/settingsBanner.ts"),
  "utf8",
);
const { outputText } = ts.transpileModule(source, {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2020,
  },
});

function harness(onRefresh = (state) => state) {
  let time = 0;
  let network = "online";
  let notify;
  const app = { currentState: "active" };
  const consent = { allowed: true };
  const timers = new Map();
  const modules = {
    "react-native": { AppState: app, Platform: { OS: "android" } },
    "./adNetwork": {
      getAdNetwork: () => network,
      refreshAdNetwork() {
        network = onRefresh(network);
        notify();
      },
      subscribeAdNetwork(fn) {
        notify = fn;
        return () => {};
      },
    },
    "./adsConsent": {
      getAdsConsentState: () => consent,
      subscribeToAdsConsent: () => () => {},
    },
  };
  const exports = {};
  runInNewContext(outputText, {
    exports,
    require: (name) => modules[name],
    console: { info() {} },
    performance: { now: () => time },
    setTimeout(fn, ms) {
      timers.set(fn, time + ms);
      return fn;
    },
    clearTimeout(fn) {
      timers.delete(fn);
    },
  });
  const banner = exports.settingsBanner;
  const owner = Symbol();
  let detach = banner.attach(owner);
  const layout = (width = 360) => banner.layout(owner, true, width);
  layout();
  return {
    banner,
    layout,
    app,
    consent,
    remount() {
      detach();
      detach = banner.attach(owner);
      layout();
    },
    update(value = network) {
      network = value;
      notify();
    },
    advance(ms) {
      time += ms;
      for (const [fn, due] of [...timers])
        if (due <= time) {
          timers.delete(fn);
          fn();
        }
    },
    issue() {
      const { id } = banner.read().request;
      banner.mounted(id);
      banner.mounted(id);
      return id;
    },
    fail(id) {
      banner.failed(id, new Error("load failed"));
      banner.failed(id, new Error("duplicate"));
      banner.removed(owner);
    },
  };
}

test("Settings rechecks stale connectivity on focus and before a due retry", () => {
  const h = harness(() => "checking");
  const read = h.banner.read;
  assert.equal(read().request, null);
  h.update("offline");
  assert.equal(read().request, null);
  h.update("online");
  h.fail(h.issue());
  h.advance(6000);
  assert.equal(read().request, null);
  h.update("offline");
  h.advance(30000);
  assert.equal(read().request, null);
  h.update("online");
  assert.equal(h.issue(), 2);
});

test("Settings allows three initial loads and one extra cycle across remounts", () => {
  const h = harness();
  const read = h.banner.read;
  for (let cycle = 0; cycle < 2; cycle++) {
    for (const delay of [6000, 12000]) {
      h.fail(h.issue());
      h.remount();
      h.advance(delay - 1);
      assert.equal(read().request, null);
      h.advance(1);
    }
    h.fail(h.issue());
    assert.equal(read().notice, true);
    h.advance(10000);
    assert.equal(read().notice, false);
    h.advance(59999);
    assert.equal(read().request, null);
    h.advance(1);
  }
  h.remount();
  h.advance(120000);
  assert.equal(read().request, null);
});

test("a due retry waits for foreground, consent and connectivity", () => {
  const h = harness();
  const first = h.issue();
  h.fail(first);
  h.update("offline");
  h.advance(9000);
  h.app.currentState = "background";
  h.update("online");
  assert.equal(h.banner.read().request, null);
  h.app.currentState = "active";
  h.consent.allowed = false;
  h.update();
  assert.equal(h.banner.read().request, null);
  h.consent.allowed = true;
  h.update("checking");
  assert.equal(h.banner.read().request, null);
  h.update("online");
  const second = h.issue();
  h.fail(first);
  h.update();
  assert.equal(h.banner.read().request.id, second);
});

test("SDK refresh failures and compatible widths keep a successful view", () => {
  const h = harness();
  const id = h.issue();
  assert.equal(h.banner.read().request.loaded, false);
  h.banner.loaded(id, { width: 360, height: 50 });
  assert.equal(h.banner.read().request.loaded, true);
  h.fail(id);
  assert.equal(h.banner.read().request.loaded, true);
  h.layout(600);
  h.advance(90000);
  assert.equal(h.banner.read().request.id, id);
  h.layout(320);
  assert.equal(h.banner.read().request, null);
  h.banner.removed(h.banner.read().owner);
  assert.equal(h.banner.read().request.width, 320);
  assert.notEqual(h.issue(), id);
  h.banner.loaded(id, { width: 360, height: 50 });
  assert.equal(h.banner.read().request.loaded, false);
});
