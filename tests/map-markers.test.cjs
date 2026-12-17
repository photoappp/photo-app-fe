const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { test } = require("node:test");
const { runInNewContext } = require("node:vm");

test("the map updates individual markers and posts only the tapped key", () => {
  const source = readFileSync(
    require.resolve("../components/ShowOnMap.tsx"),
    "utf8",
  );
  const start = source.indexOf("const markers = new Map();");
  const end = source.indexOf("map.whenReady(", start);
  assert.ok(start >= 0 && end > start);
  const layers = new Set();
  const messages = [];
  const window = {
    ReactNativeWebView: {
      postMessage: (msg) => messages.push(JSON.parse(msg)),
    },
  };
  const L = {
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
  runInNewContext(source.slice(start, end), {
    window,
    L,
    postViewportBounds() {},
    markerLayer: {
      clearLayers: () => layers.clear(),
      removeLayer: (m) => layers.delete(m),
    },
  });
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
  a.click();
  assert.deepEqual(messages, [{ type: "marker_click", sourceUri: "a" }]);
  window.setCoordinates({ changed: [], removed: ["a"] });
  assert.deepEqual([...layers], [b]);
  window.setCoordinates({ reset: true, changed: [], removed: [] });
  assert.equal(layers.size, 0);
});
