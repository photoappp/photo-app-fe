const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { test } = require("node:test");
const { runInNewContext } = require("node:vm");
const { DatabaseSync } = require("node:sqlite");
const ts = require("typescript");

/* 2026.12.18 위치 목록이 선택한 날짜/시간 범위에 사진이 있는 장소만 보여 주는지 실제 SQL로 확인 by yen
   (expo-sqlite 대신 node:sqlite로 lib/db/photoMetadataDb.ts를 그대로 실행) */
const transpile = (path) =>
  ts.transpileModule(readFileSync(require.resolve(path), "utf8"), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      esModuleInterop: true,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;

const loadModule = (path, modules) => {
  const exports = {};
  const localRequire = require("node:module").createRequire(
    require.resolve(path),
  );
  runInNewContext(transpile(path), {
    exports,
    require: (name) => modules[name] ?? localRequire(name),
    console,
  });
  return exports;
};

function openTestDb(raw = new DatabaseSync(":memory:"), platform = "ios") {
  const params = (args) =>
    args.length === 1 && Array.isArray(args[0]) ? args[0] : args;
  const adapter = {
    execAsync: async (sql) => raw.exec(sql),
    getAllAsync: async (sql, ...args) => raw.prepare(sql).all(...params(args)),
    getFirstAsync: async (sql, ...args) =>
      raw.prepare(sql).get(...params(args)) ?? null,
    runAsync: async (sql, ...args) => raw.prepare(sql).run(...params(args)),
  };
  const dateTime = loadModule("../lib/photoDateTime.ts", {});
  const db = loadModule("../lib/db/photoMetadataDb.ts", {
    "expo-sqlite": { openDatabaseAsync: async () => adapter },
    "react-native": { Platform: { OS: platform } },
    "../photoDateTime": dateTime,
  });
  return { raw, db };
}

const localMs = (y, m, d, hh = 12, mm = 0) =>
  new Date(y, m - 1, d, hh, mm).getTime();
let nextId = 0;
function insertPhoto(
  raw,
  { takenAt, countryCode = null, city = null, latitude = null },
) {
  const date = new Date(takenAt);
  raw
    .prepare(
      `INSERT INTO photo_metadata
        (asset_id, uri, taken_at, taken_minute, latitude, longitude, created_at, updated_at,
         is_deleted, country_code, city)
       VALUES (?, ?, ?, ?, ?, ?, 0, 0, 0, ?, ?)`,
    )
    .run(
      `id${++nextId}`,
      `ph://id${nextId}`,
      takenAt,
      date.getHours() * 60 + date.getMinutes(),
      latitude,
      latitude === null ? null : 127,
      countryCode,
      city,
    );
}
const range = (start, end, timeStart = 0, timeEnd = 1439) => ({
  dateStartMs: start,
  dateEndNextMs: end,
  timeStart,
  timeEnd,
});
const countries = (rows) => [...new Set(rows.map((r) => r.countryCode))].sort();

test("the place list only includes countries with photos in the selected date range", async () => {
  const { raw, db } = openTestDb();
  await db.initPhotoMetadataDb();
  insertPhoto(raw, {
    takenAt: localMs(2026, 12, 10),
    countryCode: "KOR",
    city: "Seoul",
    latitude: 37,
  });
  insertPhoto(raw, {
    takenAt: localMs(2026, 5, 1),
    countryCode: "JPN",
    city: "Tokyo",
    latitude: 35,
  });
  insertPhoto(raw, { takenAt: localMs(2026, 5, 2) });

  /* 범위가 없으면 기존처럼 전체 */
  assert.deepEqual(countries(await db.getDistinctPlaces()), ["JPN", "KOR"]);
  assert.equal(await db.hasPhotosWithoutLocation(), true);

  const december = range(localMs(2026, 12, 1, 0), localMs(2027, 1, 1, 0));
  assert.deepEqual(countries(await db.getDistinctPlaces(december)), ["KOR"]);
  /* 위치 없는 사진은 5월에만 있으므로 12월 범위에서는 Others 없음 */
  assert.equal(await db.hasPhotosWithoutLocation(december), false);

  const may = range(localMs(2026, 5, 1, 0), localMs(2026, 6, 1, 0));
  assert.deepEqual(countries(await db.getDistinctPlaces(may)), ["JPN"]);
  assert.equal(await db.hasPhotosWithoutLocation(may), true);
});

test("the place list follows the selected time range, including overnight ranges", async () => {
  const { raw, db } = openTestDb();
  await db.initPhotoMetadataDb();
  insertPhoto(raw, {
    takenAt: localMs(2026, 12, 10, 23, 30),
    countryCode: "KOR",
    latitude: 37,
  });
  insertPhoto(raw, {
    takenAt: localMs(2026, 12, 11, 1, 0),
    countryCode: "USA",
    latitude: 40,
  });
  insertPhoto(raw, {
    takenAt: localMs(2026, 12, 11, 12, 0),
    countryCode: "JPN",
    latitude: 35,
  });
  const days = [localMs(2026, 12, 10, 0), localMs(2026, 12, 12, 0)];

  /* 09:00–18:00 */
  assert.deepEqual(
    countries(await db.getDistinctPlaces(range(...days, 540, 1080))),
    ["JPN"],
  );
  /* 22:00–02:00(자정 넘김) */
  assert.deepEqual(
    countries(await db.getDistinctPlaces(range(...days, 1320, 120))),
    ["KOR", "USA"],
  );
});

test("GPS map rows become searchable in the current range before the rest of the library", async () => {
  const { raw, db } = openTestDb();
  await db.initPhotoMetadataDb();
  const loaders = loadModule("../lib/geo/countries/loaders.ts", {});
  const countriesModule = loadModule("../lib/geo/countryLookup.ts", {
    "./countries/loaders": loaders,
    "./countryNames": {},
  });
  const { resolveIndexedPlace } = loadModule("../lib/geo/cityLookup.ts", {
    "./countryLookup": countriesModule,
  });
  const period = range(
    localMs(2026, 12, 1, 0),
    localMs(2026, 12, 3, 0),
    22 * 60,
    6 * 60,
  );
  for (const [latitude, longitude, countryCode] of [
    [43.6532, -79.3832, null],
    [37.5665, 126.978, "XX"],
    [35.6762, 139.6503, "JPN"],
    [0, 0, null],
    [0, -30, null],
  ]) {
    insertPhoto(raw, {
      takenAt: localMs(2026, 12, 1, 23),
      countryCode,
      latitude,
    });
    raw
      .prepare(
        "UPDATE photo_metadata SET longitude=?,camera_exif=0 WHERE asset_id=?",
      )
      .run(longitude, "id" + nextId);
    raw
      .prepare("UPDATE photo_metadata SET country_code=? WHERE asset_id=?")
      .run(countryCode, "id" + nextId);
  }
  insertPhoto(raw, { takenAt: localMs(2026, 12, 1, 23) });
  const missing = "id" + nextId;
  insertPhoto(raw, { takenAt: localMs(2026, 12, 2, 12), latitude: 37 });
  insertPhoto(raw, { takenAt: localMs(2026, 12, 4, 23) });
  assert.deepEqual(Array.from(await db.getPhotosMissingCoords(50, period)), [
    missing,
  ]);
  const map = await db.queryPhotoMapPointsByDateTime({ ...period, limit: 100 });
  assert.equal(map.length, 4);
  const pending = await db.getPhotosMissingPlace(100, period);
  assert.deepEqual(
    Array.from(pending, (r) => r.assetId),
    Array.from(map, (r) => r.assetId),
  );
  await db.updatePhotoPlacesByAssetIds(pending.map(resolveIndexedPlace));
  const rows = await db.getDistinctPlaces(period);
  assert.deepEqual(countries(rows), ["CAN", "JPN", "KOR", "XX"]);
  for (const row of rows)
    if (row.countryCode !== "XX") assert.ok(row.cityApprox, row.countryCode);
  assert.equal((await db.getPhotosMissingPlace(10, period)).length, 0);
  assert.equal((await db.getPhotosMissingPlace(10)).length, 1);
  assert.ok(await db.hasPhotosWithoutLocation(period));
  const old = pending.find((r) => r.latitude === 43.6532);
  await db.updatePhotoCoordinatesByAssetIds([
    { assetId: old.assetId, latitude: 37.5665, longitude: 126.978 },
  ]);
  await db.updatePhotoPlacesByAssetIds([resolveIndexedPlace(old)]);
  assert.equal((await db.getPhotosMissingPlace(10, period)).length, 1);
  assert.ok(!countries(await db.getDistinctPlaces(period)).includes("CAN"));
  raw.close();
});

for (const platform of ["android", "ios"])
  test(
    platform + " upgrades a v11 photo index without losing existing places",
    async () => {
      const { raw, db } = openTestDb(undefined, platform);
      await db.initPhotoMetadataDb();
      raw.exec(
        "DROP TRIGGER photo_place_changed; DROP INDEX idx_photo_pending_places; ALTER TABLE photo_metadata DROP COLUMN place_checked; PRAGMA user_version=11;",
      );
      const takenAt = localMs(2026, 12, 1);
      insertPhoto(raw, {
        takenAt,
        latitude: 37,
        countryCode: "KOR",
        city: "Seoul",
      });
      insertPhoto(raw, { takenAt, latitude: 37 });
      insertPhoto(raw, { takenAt, latitude: 37, countryCode: "XX" });
      insertPhoto(raw, { takenAt, latitude: 37, countryCode: "KOR" });
      insertPhoto(raw, { takenAt, latitude: 37 });
      raw
        .prepare("UPDATE photo_metadata SET is_deleted=1 WHERE asset_id=?")
        .run("id" + nextId);
      const upgraded = openTestDb(raw, platform).db;
      await upgraded.initPhotoMetadataDb();
      assert.equal(raw.prepare("PRAGMA user_version").get().user_version, 12);
      assert.equal((await upgraded.getPhotosMissingPlace(10)).length, 3);
      assert.equal(
        (await upgraded.getDistinctPlaces()).find((r) => r.city === "Seoul")
          .countryCode,
        "KOR",
      );
      raw.close();
    },
  );
