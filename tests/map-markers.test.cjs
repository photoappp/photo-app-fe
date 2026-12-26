const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { test } = require("node:test");
const { runInNewContext } = require("node:vm");
const ts = require("typescript");

/* 2026.12.18 지도 묶음을 화면 기준 격자에서 거리 기반(Leaflet.markercluster)으로 바꾸면서
   지도 스크립트(가짜 L.markerClusterGroup)와 사진 변경분 계산(buildMapPhotos/diffMapPhotos) 테스트로 교체 by yen */
const loadModule = (path, modules = {}) => {
  const exports = {};
  runInNewContext(
    ts.transpileModule(readFileSync(require.resolve(path), "utf8"), {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
      },
    }).outputText,
    { exports, require: (name) => modules[name] },
  );
  return exports;
};
const markers = loadModule("../lib/geo/photoMarkers.ts");

const point = (x) => ({ distanceTo: (other) => Math.abs(x - other.x), x });

function loadMap() {
  const web = loadModule("../lib/geo/mapWebView.ts", {
    "@/lib/geo/photoMarkers": markers,
  });
  const { html } = web.createMapSource("fixture");
  assert.match(html, /leaflet\.markercluster@1\.5\.3/);
  const source = html.split("<script>")[1].split("</script>")[0];
  const messages = [];
  const timers = new Map();
  const handlers = {};
  const window = {
    ReactNativeWebView: {
      postMessage: (msg) => messages.push(JSON.parse(msg)),
    },
  };
  const map = {
    fitCalls: [],
    eachLayer(visit) {
      visit({});
      for (const marker of cluster.layers)
        if (!cluster.grouped.has(marker)) visit(marker);
      if (cluster.grouped.size) visit(clusterParent);
    },
    setView() {
      return this;
    },
    createPane: () => ({ style: {} }),
    getBounds: () => ({ pad: () => ({ contains: () => true }) }),
    getCenter: () => ({ x: 0 }),
    latLngToContainerPoint: (latLng) => point(latLng.x),
    fitBounds(bounds, options) {
      this.fitCalls.push(options);
    },
    on(event, callback) {
      handlers[`map:${event}`] = callback;
    },
    addLayer() {},
  };
  /* 가짜 묶음: grouped에 넣은 사진들은 하나의 묶음으로, 나머지는 각자 보임 */
  const cluster = { layers: new Set(), grouped: new Set(), options: null };
  const clusterParent = {
    getAllChildMarkers: () => [...cluster.grouped],
    getLatLng: () => ({ x: 1 }),
  };
  const L = {
    map: () => map,
    canvas: () => ({}),
    layerGroup: () => ({
      addTo() {
        return this;
      },
      clearLayers() {},
    }),
    tileLayer: (url, options) => {
      assert.ok(url.endsWith("?key=fixture"));
      assert.equal(options.maxZoom, 18);
      assert.match(options.attribution, /OpenStreetMap.*CARTO/);
      return { addTo() {} };
    },
    divIcon: ({ html }) => html,
    marker: ([latitude, longitude], { icon }) => ({
      latitude,
      longitude,
      icon,
      options: {},
      getLatLng() {
        return { lat: this.latitude, lng: this.longitude, x: longitude };
      },
      on(event, callback) {
        this[event] = callback;
        return this;
      },
      setIcon(value) {
        this.icon = value;
        return this;
      },
    }),
    markerClusterGroup: (options) => {
      cluster.options = options;
      return {
        on(event, callback) {
          handlers[`cluster:${event}`] = callback;
        },
        addLayers: (list) => list.forEach((m) => cluster.layers.add(m)),
        removeLayers: (list) => list.forEach((m) => cluster.layers.delete(m)),
        clearLayers: () => cluster.layers.clear(),
        refreshClusters() {},
        getBounds: () => ({ pad: () => "bounds" }),
      };
    },
  };
  let timerId = 0;
  const setTimeout = (callback, delay) => {
    timers.set(++timerId, { callback, delay });
    return timerId;
  };
  const clearTimeout = (id) => timers.delete(id);
  runInNewContext(source, { window, L, setTimeout, clearTimeout });
  const flushTimers = () => {
    const pending = [...timers.values()];
    timers.clear();
    pending.forEach(({ callback }) => callback());
  };
  return {
    window,
    map,
    cluster,
    clusterParent,
    messages,
    handlers,
    flushTimers,
    delays: () => [...timers.values()].map(({ delay }) => delay),
  };
}

test("initial fit requests photos without the pan delay and movement stays coalesced", () => {
  const { window, handlers, delays, flushTimers, messages } = loadMap();
  window.setCoordinates({
    reset: true,
    fit: true,
    changed: [{ sourceUri: "first", latitude: 1, longitude: 2, takenAt: 1 }],
    removed: [],
  });
  assert.deepEqual(delays(), [0]);
  flushTimers();
  assert.deepEqual(messages, [
    { type: "thumbnail_request", sourceUris: ["first"] },
  ]);
  handlers["map:moveend"]({});
  handlers["map:moveend"]({});
  handlers["cluster:animationend"]({});
  assert.deepEqual(delays(), [250]);
});

test("the map clusters by screen distance and splits at the detail zoom", () => {
  const { cluster } = loadMap();
  const radius = cluster.options.maxClusterRadius;
  assert.equal(
    radius(markers.MAP_CLUSTER_DETAIL_ZOOM - 1),
    markers.MAP_CLUSTER_RADIUS_PX,
  );
  assert.equal(
    radius(markers.MAP_CLUSTER_DETAIL_ZOOM),
    markers.MAP_CLUSTER_DETAIL_RADIUS_PX,
  );
  assert.equal(cluster.options.zoomToBoundsOnClick, false);
});

test("the map applies photo changes, shows the newest photo per group and opens photos newest first", () => {
  const {
    window,
    map,
    cluster,
    clusterParent,
    messages,
    handlers,
    flushTimers,
  } = loadMap();
  const photo = (sourceUri, takenAt, longitude, markerUri = null) => ({
    sourceUri,
    latitude: 1,
    longitude,
    takenAt,
    markerUri,
  });
  window.setCoordinates({
    reset: true,
    fit: true,
    changed: [photo("old", 1, 3), photo("new", 5, 1), photo("far", 2, 9)],
    removed: [],
  });
  assert.equal(cluster.layers.size, 3);
  assert.equal(map.fitCalls.length, 1);
  const byUri = new Map(
    [...cluster.layers].map((m) => [m.options.photo.sourceUri, m]),
  );

  /* 사진 "old"와 "new"를 한 묶음으로: 대표는 가장 최근 사진, 배지는 +1 */
  cluster.grouped.add(byUri.get("old")).add(byUri.get("new"));
  window.setCoordinates({
    changed: [photo("new", 5, 1, "thumb-new")],
    removed: [],
  });
  assert.equal(byUri.get("new").icon.includes("thumb-new"), true);
  const icon = cluster.options.iconCreateFunction(clusterParent);
  assert.match(icon, /thumb-new/);
  assert.match(icon, /\+1/);

  /* 보이는 묶음 대표 중 썸네일 없는 사진만 화면 중앙부터 요청 */
  messages.length = 0;
  flushTimers();
  assert.deepEqual(messages, [
    { type: "thumbnail_request", sourceUris: ["far"] },
  ]);

  messages.length = 0;
  handlers["cluster:clusterclick"]({ layer: clusterParent });
  byUri.get("far").click();
  assert.deepEqual(messages, [
    { type: "marker_click", sourceUris: ["new", "old"] },
    { type: "marker_click", sourceUris: ["far"] },
  ]);

  window.setCoordinates({ changed: [], removed: ["far"] });
  assert.equal(cluster.layers.size, 2);
  window.setCoordinates({ reset: true, changed: [], removed: [] });
  assert.equal(cluster.layers.size, 0);
});

/* 2026.12.18 찍은 시각이 같은 사진들: 사진 보기 첫 장 = 묶음 썸네일 사진(같은 정렬 규칙) by yen */
test("photos taken at the same time open with the group's thumbnail photo first", () => {
  const { window, cluster, clusterParent, messages, handlers } = loadMap();
  const photo = (sourceUri, markerUri = null) => ({
    sourceUri,
    latitude: 1,
    longitude: 1,
    takenAt: 7,
    markerUri,
  });
  window.setCoordinates({
    reset: true,
    changed: [
      photo("ph://a", "thumb-a"),
      photo("ph://c"),
      photo("ph://b", "thumb-b"),
    ],
    removed: [],
  });
  [...cluster.layers].forEach((m) => cluster.grouped.add(m));
  /* 같은 시각이면 썸네일 있는 사진, 그중 주소가 큰 사진이 대표 */
  assert.match(cluster.options.iconCreateFunction(clusterParent), /thumb-b/);
  messages.length = 0;
  handlers["cluster:clusterclick"]({ layer: clusterParent });
  assert.deepEqual(messages, [
    { type: "marker_click", sourceUris: ["ph://b", "ph://a", "ph://c"] },
  ]);
});

test("only new, moved or re-thumbnailed photos cross the bridge", () => {
  const photos = markers.buildMapPhotos([
    { sourceUri: "a", latitude: 1, longitude: 2, takenAt: 3 },
    {
      sourceUri: "b",
      latitude: 1,
      longitude: 2,
      takenAt: null,
      thumbnailUri: "t",
    },
  ]);
  assert.deepEqual(
    { ...photos.get("a") },
    {
      sourceUri: "a",
      latitude: 1,
      longitude: 2,
      takenAt: 3,
      markerUri: null,
    },
  );
  assert.equal(photos.get("b").markerUri, "t");
  assert.equal(markers.diffMapPhotos(null, photos).changed.length, 2);
  assert.equal(markers.diffMapPhotos(photos, photos).changed.length, 0);
  const next = markers.buildMapPhotos([
    {
      sourceUri: "a",
      latitude: 1,
      longitude: 2,
      takenAt: 3,
      thumbnailUri: "new",
    },
  ]);
  const delta = markers.diffMapPhotos(photos, next);
  /* 다른 vm 컨텍스트의 배열이라 JSON으로 비교 */
  assert.equal(
    JSON.stringify(delta.changed.map((p) => [p.sourceUri, p.markerUri])),
    JSON.stringify([["a", "new"]]),
  );
  assert.equal(JSON.stringify(delta.removed), JSON.stringify(["b"]));
});

test("thumbnail batches touch only known changed markers and survive GPS updates", () => {
  const coords = [
    { sourceUri: "a", latitude: 1, longitude: 2 },
    { sourceUri: "b", latitude: 2, longitude: 3 },
  ];
  const sent = markers.buildMapPhotos(coords);
  const untouched = sent.get("b");
  const patch = new Map([
    ["a", "thumb"],
    ["deleted", "ignored"],
  ]);
  const changes = markers.patchMarkerThumbnails(sent, patch);
  assert.equal(changes.length, 1);
  assert.equal(changes[0].markerUri, "thumb");
  assert.equal(sent.get("b"), untouched);
  assert.equal(markers.patchMarkerThumbnails(sent, patch).length, 0);
  coords[0].latitude = 4;
  const next = markers.buildMapPhotos(coords, sent);
  assert.equal(next.get("a").markerUri, "thumb");
  assert.equal(next.get("a").latitude, 4);
});

test("only mounted map markers are considered for thumbnail requests", () => {
  const { window, map, cluster, flushTimers, messages } = loadMap();
  window.setCoordinates({
    reset: true,
    fit: true,
    removed: [],
    changed: Array.from({ length: 500 }, (_, i) => ({
      sourceUri: String(i),
      latitude: 1,
      longitude: 2,
      takenAt: i,
    })),
  });
  const one = [...cluster.layers].at(-1);
  map.eachLayer = (visit) => {
    visit(one);
    visit(one);
    visit({ getLatLng: () => ({}), getAllChildMarkers: () => [] });
  };
  flushTimers();
  assert.deepEqual(messages, [
    { type: "thumbnail_request", sourceUris: ["499"] },
  ]);
});
test("marker cache retains recently used thumbnails within count and data limits", () => {
  const cache = new markers.MarkerThumbnailCache();
  for (let i = 0; i < 128; i++) cache.set(String(i), "small");
  cache.get("0");
  cache.set("new", "next");
  assert.equal(cache.get("1"), undefined);
  assert.equal(cache.get("0"), "small");
  const large = "a".repeat(1024 * 1024);
  cache.set("a", large);
  cache.set("b", large);
  assert.equal(cache.get("0"), undefined);
  assert.equal(cache.get("a"), large);
  cache.delete("b");
  cache.set("c", large);
  assert.equal(cache.get("a"), large);
});
