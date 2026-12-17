const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { test } = require("node:test");
const { runInNewContext } = require("node:vm");

test("the map updates individual markers and posts only the tapped key", () => {
  const web = {};
  runInNewContext(
    ts.transpileModule(
      readFileSync(require.resolve("../lib/geo/mapWebView.ts"), "utf8"),
      {
        compilerOptions: {
          module: ts.ModuleKind.CommonJS,
          target: ts.ScriptTarget.ES2022,
        },
      },
    ).outputText,
    { exports: web },
  );
  const { html } = web.createMapSource("fixture");
  const source = html.split("<script>")[1].split("</script>")[0];
  const layers = new Set();
  const messages = [];
  const window = {
    ReactNativeWebView: {
      postMessage: (msg) => messages.push(JSON.parse(msg)),
    },
  };
  const map = {
    setView() {
      return this;
    },
    createPane: () => ({ style: {} }),
    getBounds: () => ({
      getNorth: () => 1,
      getSouth: () => 0,
      getEast: () => 1,
      getWest: () => 0,
    }),
    getZoom: () => 2,
    whenReady: (callback) => callback(),
    on() {},
  };
  const L = {
    map: () => map,
    canvas: () => ({}),
    layerGroup: () => ({
      addTo() {
        return this;
      },
      clearLayers: () => layers.clear(),
      removeLayer: (m) => layers.delete(m),
    }),
    tileLayer: (url, options) => {
      assert.ok(url.endsWith("?key=fixture"));
      assert.equal(options.maxZoom, 18);
      assert.match(options.attribution, /OpenStreetMap.*CARTO/);
      return { addTo() {} };
    },
    divIcon: ({ html }) => html,
    marker: (point, { icon }) => ({
      point,
      icon,
      addTo() {
        layers.add(this);
        return this;
      },
      on(event, callback) {
        this[event] = callback;
        return this;
      },
      setLatLng(value) {
        this.point = value;
        return this;
      },
      setIcon(value) {
        this.icon = value;
        return this;
      },
    }),
  };
  runInNewContext(source, { window, L });
  assert.equal(messages[0].type, "viewport_change");
  const marker = (sourceUri) => ({
    sourceUri,
    latitude: 1,
    longitude: 2,
    markerUri: "old",
  });
  window.setCoordinates({
    reset: true,
    changed: [marker("a"), marker("b")],
    removed: [],
  });
  const [a, b] = layers;
  window.setCoordinates({
    changed: [{ ...marker("a"), count: 3, markerUri: "new" }],
    removed: [],
  });
  assert.deepEqual([...layers], [a, b]);
  assert.match(a.icon, /new/);
  assert.match(a.icon, /\+2/);
  assert.match(b.icon, /old/);
  messages.length = 0;
  a.click();
  assert.deepEqual(messages, [{ type: "marker_click", sourceUri: "a" }]);
  window.setCoordinates({ changed: [], removed: ["a"] });
  assert.deepEqual([...layers], [b]);
  window.setCoordinates({ reset: true, changed: [], removed: [] });
  assert.equal(layers.size, 0);
});

const ts = require("typescript");
const markers = {};
runInNewContext(
  ts.transpileModule(
    readFileSync(require.resolve("../lib/geo/photoMarkers.ts"), "utf8"),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
      },
    },
  ).outputText,
  { exports: markers },
);
test("map clusters prefer visible photos, retain all members and split at zoom 15", () => {
  const photos = [
    { sourceUri: "outside", latitude: 5, longitude: 11, takenAt: 3 },
    { sourceUri: "inside", latitude: 5, longitude: 9.99, takenAt: 1 },
  ];
  const bounds = { north: 10, south: 0, west: 0, east: 10 };
  const clusters = markers.buildMapMarkers(photos, 14, bounds);
  assert.equal(clusters.length, 1);
  assert.equal(clusters[0].sourceUri, "inside");
  assert.equal(clusters[0].sourcePhotos.length, 2);
  const detail = markers.buildMapMarkers(photos, 15, bounds);
  assert.equal(detail.length, 2);
  assert.equal(markers.pickMapThumbnails(detail, 15, bounds, false).length, 0);
  assert.equal(markers.pickMapThumbnails(detail, 15, bounds, true).length, 2);
  const before = new Map(detail.map((m) => [m.sourceUri, m]));
  const after = new Map([
    ["inside", { ...before.get("inside"), markerUri: "new" }],
  ]);
  const delta = markers.diffMapMarkers(before, after);
  assert.equal(delta.changed.length, 1);
  assert.equal(delta.changed[0].markerUri, "new");
  assert.ok(!("sourcePhotos" in delta.changed[0]));
  assert.equal(delta.removed[0], "outside");
  assert.equal(markers.diffMapMarkers(after, after).changed.length, 0);
});
