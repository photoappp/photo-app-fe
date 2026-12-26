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

test("country selections narrow the city list and removing a country drops only invalid cities", () => {
  const { indexPlaces, changePlaceDraft, citiesFor } = loadModule(
    "../lib/locationSelection.ts",
    {},
  );
  const index = indexPlaces(
    [
      { country: "None", city: null },
      { country: "Canada", city: "Toronto" },
      { country: "Japan", city: "Tokyo" },
      { country: "Canada", city: "Toronto" },
    ],
    "None",
  );
  assert.equal(index.countries.join(","), "Canada,Japan,None");
  let draft = {
    choice: { countries: [], cities: [] },
    all: { countries: false, cities: false },
  };
  const select = (axis, value) => {
    draft = changePlaceDraft(index, draft, axis, value);
  };
  select("countries", "Canada");
  assert.equal(citiesFor(index, draft.choice.countries).join(","), "Toronto");
  select("countries", "Japan");
  select("cities", "Tokyo");
  select("cities", "Toronto");
  select("countries", "Japan");
  assert.equal(draft.choice.cities.join(","), "Toronto");
  select("cities", "Toronto");
  assert.equal(draft.choice.cities.length, 0);
  assert.equal(draft.choice.countries.join(","), "Canada");
  select("countries", "Canada");
  assert.equal(draft.choice.countries.length + draft.choice.cities.length, 0);
  select("countries", "Japan");
  assert.equal(draft.choice.cities.join(","), "Tokyo");
});

test("location preview counts all matching photos beyond a page and agrees with search", async () => {
  const { raw, db } = openTestDb();
  await db.initPhotoMetadataDb();
  const takenAt = localMs(2026, 12, 10);
  for (let i = 0; i < 32; i++)
    insertPhoto(raw, {
      takenAt,
      countryCode: "CAN",
      city: i % 2 ? "Toronto" : "Vancouver",
      latitude: 45,
    });
  insertPhoto(raw, { takenAt, countryCode: "CAN", latitude: 45 });
  insertPhoto(raw, {
    takenAt,
    countryCode: "CAN",
    city: "Toronto",
    latitude: 45,
  });
  insertPhoto(raw, { takenAt });
  insertPhoto(raw, {
    takenAt: localMs(2026, 12, 10, 4),
    countryCode: "CAN",
    city: "Toronto",
    latitude: 45,
  });
  raw.exec(
    "UPDATE photo_metadata SET is_screenshot=0; UPDATE photo_metadata SET is_screenshot=1 WHERE rowid=34",
  );
  const base = {
    ...range(localMs(2026, 12, 10, 0), localMs(2026, 12, 11, 0), 540, 1020),
    mediaKinds: ["photos", "others"],
  };
  for (const [cities, includeNoLocation, expected] of [
    [["Toronto", "Vancouver"], false, 32],
    [["Toronto"], true, 17],
    [[], false, 33],
    [["Seoul"], false, 0],
  ]) {
    const params = {
      ...base,
      place: { countryCodes: ["CAN"], cities, includeNoLocation },
    };
    assert.equal(await db.countPhotoMetadataByDateTime(params), expected);
    assert.equal(
      (await db.queryPhotoMetadataByDateTime({ ...params, limit: 100 })).length,
      expected,
    );
    assert.equal(
      (await db.queryPhotoMetadataByDateTime({ ...params, limit: 30 })).length,
      Math.min(30, expected),
    );
  }
  raw.close();
});

test("date and time previews resolve reversed days and overnight changes exactly once", () => {
  const { resolveFilterDraft } = loadModule("../lib/photoDateTime.ts", {});
  const first = new Date(localMs(2026, 12, 10, 0));
  const second = new Date(localMs(2026, 12, 11, 0));
  const initial = {
    dateStart: second,
    dateEnd: first,
    timeStart: 0,
    timeEnd: 1439,
  };
  const sorted = resolveFilterDraft("date", initial, false);
  assert.equal(+sorted.dateStart, +first);
  assert.equal(+sorted.dateEnd, +second);
  const overnight = {
    ...initial,
    dateStart: first,
    timeStart: 1320,
    timeEnd: 60,
  };
  for (const kind of ["date", "time"]) {
    const applied = resolveFilterDraft(kind, overnight, false);
    assert.equal(+applied.dateEnd, +second);
    assert.equal(+resolveFilterDraft("time", applied, true).dateEnd, +second);
    assert.equal(
      +resolveFilterDraft("time", { ...applied, timeStart: 0 }, true).dateEnd,
      +first,
    );
  }
});

test("cities follow checked countries including the last deselection", () => {
  const { indexPlaces, changePlaceDraft, citiesFor, emptyPlaceDraft } =
    loadModule("../lib/locationSelection.ts", {});
  const index = indexPlaces(
    [
      { country: "Canada", city: "Toronto" },
      { country: "South Korea", city: "Daegu" },
      { country: "Others", city: null },
    ],
    "Others",
  );
  const all = {
    choice: { countries: [], cities: [] },
    all: { countries: true, cities: true },
  };
  const toggle = (draft, country) =>
    changePlaceDraft(index, draft, "countries", country);
  const visible = (draft) =>
    citiesFor(index, draft.choice.countries, draft.all.countries).join();
  const both = toggle(all, "Others");
  assert.equal(visible(both), "Daegu,Toronto");
  const canada = toggle(both, "South Korea");
  assert.equal(visible(canada), "Toronto");
  const none = toggle(canada, "Canada");
  assert.equal(visible(none), "");
  assert.equal(emptyPlaceDraft(none, false), true);
  const others = toggle(none, "Others");
  assert.equal(visible(others), "");
  assert.equal(emptyPlaceDraft(others, false), false);
  assert.equal(visible(toggle(all)), "");
  assert.equal(visible(toggle(none)), "Daegu,Toronto");
});

test("the two All buttons change only their own column and follow the country scope", () => {
  const {
    indexPlaces,
    changePlaceDraft,
    citiesFor,
    emptyPlaceDraft,
    canDeselectAll,
  } = loadModule("../lib/locationSelection.ts", {});
  const index = indexPlaces(
    [
      { country: "Canada", city: "Toronto" },
      { country: "Canada", city: "Ottawa" },
      { country: "Japan", city: "Tokyo" },
      { country: "Others", city: null },
    ],
    "Others",
  );
  const start = {
    choice: { countries: ["Canada"], cities: ["Toronto"] },
    all: { countries: false, cities: false },
  };
  const countries = changePlaceDraft(index, start, "countries");
  assert.equal(countries.all.countries, true);
  assert.equal(countries.choice.cities.join(), "Toronto");
  const cities = changePlaceDraft(index, start, "cities");
  assert.equal(cities.all.cities, true);
  assert.equal(cities.choice.countries.join(), "Canada");
  assert.equal(
    citiesFor(index, cities.choice.countries).join(),
    "Ottawa,Toronto",
  );
  const partial = changePlaceDraft(index, cities, "cities", "Toronto");
  assert.equal(partial.choice.cities.join(), "Ottawa");
  const both = changePlaceDraft(index, cities, "countries");
  assert.ok(both.all.countries && both.all.cities);
  assert.equal(both.choice.countries.length + both.choice.cities.length, 0);
  for (const axis of ["countries", "cities"]) {
    const values =
      axis === "countries" ? index.countries : citiesFor(index, [], true);
    const partialSelection = changePlaceDraft(index, both, axis, values[0]);
    assert.equal(canDeselectAll(values, partialSelection, axis), true);
    assert.equal(partialSelection.choice[axis].includes(values[0]), false);
    const lastOne = changePlaceDraft(index, partialSelection, axis, values[1]);
    assert.equal(canDeselectAll(values, lastOne, axis), true);
    const cleared = changePlaceDraft(index, lastOne, axis);
    assert.equal(canDeselectAll(values, cleared, axis), false);
    assert.equal(emptyPlaceDraft(cleared, true), true);
    const manual = changePlaceDraft(index, cleared, axis, values[0]);
    assert.equal(canDeselectAll(values, manual, axis), false);
    const none = changePlaceDraft(index, both, axis);
    assert.equal(emptyPlaceDraft(none, true), true);
    assert.equal(
      canDeselectAll(
        axis === "countries" ? index.countries : citiesFor(index, [], true),
        none,
        axis,
      ),
      false,
    );
    assert.equal(
      emptyPlaceDraft(changePlaceDraft(index, none, axis), true),
      false,
    );
  }
  assert.equal(
    emptyPlaceDraft(
      {
        choice: { countries: ["Others"], cities: [] },
        all: { countries: false, cities: false },
      },
      false,
    ),
    false,
  );
  const fewer = changePlaceDraft(index, both, "countries", "Japan");
  assert.ok(fewer.all.cities && !fewer.all.countries);
  assert.equal(fewer.choice.countries.join(), "Canada,Others");
});

test("Canada remembers individual cities and later Select All across country toggles and restarts", async () => {
  const { indexPlaces, changePlaceDraft, citiesFor } = loadModule(
    "../lib/locationSelection.ts",
    {},
  );
  const index = indexPlaces(
    [
      { country: "Canada", city: "Toronto" },
      { country: "Canada", city: "Vancouver" },
      { country: "South Korea", city: "Daegu" },
    ],
    "Others",
  );
  const toggle = (draft, country) =>
    changePlaceDraft(index, draft, "countries", country);
  const checked = (draft) =>
    (draft.all.cities
      ? citiesFor(index, draft.choice.countries, draft.all.countries)
      : draft.choice.cities
    ).join();
  const all = {
    choice: { countries: [], cities: [] },
    all: { countries: true, cities: true },
  };
  const canada = toggle(all, "South Korea");
  const toronto = changePlaceDraft(index, canada, "cities", "Vancouver");
  const hidden = toggle(toronto, "Canada");
  assert.equal(checked(hidden), "");
  assert.equal(checked(toggle(hidden, "Canada")), "Toronto");
  const restored = toggle(hidden);
  assert.equal(checked(restored), "Daegu,Toronto");
  const both = changePlaceDraft(index, restored, "cities");
  assert.equal(checked(toggle(toggle(both))), "Daegu,Toronto,Vancouver");
  const { open } = homeStorage();
  await open().saveHomeFilters(
    {
      ...savedFilters,
      ...hidden.choice,
      noLocations: true,
      cityMemory: hidden.cityMemory,
    },
    translate,
  );
  const saved = await open().readHomeFilters(translate);
  const reopened = {
    choice: { countries: saved.countries, cities: saved.cities },
    cityMemory: saved.cityMemory,
    all: { countries: false, cities: false },
  };
  assert.equal(checked(toggle(reopened, "Canada")), "Toronto");
  assert.equal(checked(toggle(reopened)), "Daegu,Toronto");
});

function homeStorage() {
  const store = new Map();
  const names = loadModule("../lib/geo/countryNames.ts", {});
  const open = () =>
    loadModule("../components/home/homeFilterStorage.ts", {
      "@react-native-async-storage/async-storage": {
        getItem: async (key) => store.get(key) ?? null,
        setItem: async (key, value) => {
          store.set(key, value);
        },
      },
      "@/lib/db/photoMetadataDb": {
        ALL_MEDIA_KINDS: ["photos", "screenshots", "others"],
      },
      "@/lib/geo/countryNames": names,
      "@/lib/locationSelection": loadModule("../lib/locationSelection.ts", {}),
    });
  return { store, names, open };
}

const savedFilters = {
  dateStart: new Date(2024, 1, 29),
  dateEnd: new Date(2024, 2, 2),
  timeStart: 1380,
  timeEnd: 60,
  mediaKinds: ["photos", "others"],
  countries: ["Canada"],
  cities: ["Toronto"],
};
const translate = (key) => (key === "othersNoLocation" ? "Others" : key);

test("a cold start reads the last committed local range, categories and places without writing defaults", async () => {
  const { store, open, names } = homeStorage();
  const first = open();
  assert.equal(await first.readHomeFilters(translate), null);
  assert.equal(store.size, 0);
  await first.saveHomeFilters(savedFilters, translate);
  const snapshot = [...store.values()][0];
  assert.equal(JSON.parse(snapshot).dateStart, "2024-02-29");
  const restored = await open().readHomeFilters(translate);
  assert.equal(+restored.dateStart, +savedFilters.dateStart);
  assert.equal(+restored.dateEnd, +savedFilters.dateEnd);
  assert.deepEqual([restored.timeStart, restored.timeEnd], [1380, 60]);
  assert.deepEqual([...restored.mediaKinds], savedFilters.mediaKinds);
  assert.equal(restored.locationLabel, "Canada, Toronto");
  names.setCountryDisplayLanguage("ko");
  assert.equal(
    (await open().readHomeFilters(translate)).locationLabel,
    "캐나다, Toronto",
  );
  assert.equal([...store.values()][0], snapshot);
});

test("View (0) saves cleared cities without clearing the country column", async () => {
  const { openPlaceDraft, confirmPlaceDraft, changePlaceDraft, indexPlaces } =
    loadModule("../lib/locationSelection.ts", {});
  const { open } = homeStorage();
  const index = indexPlaces(
    [
      { country: "Canada", city: "Toronto" },
      { country: "South Korea", city: "Daegu" },
      { country: "Others", city: null },
    ],
    "Others",
  );
  for (const countries of [[], ["Canada"]]) {
    const initial = openPlaceDraft({ countries, cities: [] });
    const cleared = changePlaceDraft(index, initial, "cities");
    const selection = confirmPlaceDraft(cleared, true, translate);
    assert.equal(selection.noLocations, true);
    await open().saveHomeFilters({ ...savedFilters, ...selection }, translate);
    const restored = await open().readHomeFilters(translate);
    assert.equal(restored.noLocations, true);
    const draft = openPlaceDraft(restored);
    assert.equal(draft.all.countries, !countries.length);
    assert.deepEqual([...draft.choice.countries], countries);
    assert.equal(draft.all.cities, false);
    assert.equal(draft.choice.cities.length, 0);
    const again = changePlaceDraft(index, draft, "cities");
    assert.equal(confirmPlaceDraft(again, true, translate).noLocations, false);
  }
});

test("rapid changes preserve the final state and distinguish all, none and untagged photos", async () => {
  const { open } = homeStorage();
  const { saveHomeFilters, readHomeFilters } = open();
  const all = { ...savedFilters, countries: [], cities: [] };
  await saveHomeFilters(all, translate);
  assert.equal((await open().readHomeFilters(translate)).noLocations, false);
  void saveHomeFilters(savedFilters, translate);
  void saveHomeFilters(
    { ...all, noLocations: true, mediaKinds: ["screenshots"] },
    translate,
  );
  const restored = await readHomeFilters(translate);
  assert.equal(restored.noLocations, true);
  assert.deepEqual([...restored.mediaKinds], ["screenshots"]);
  await saveHomeFilters({ ...all, countries: ["Others"] }, translate);
  const others = await open().readHomeFilters((key) =>
    key === "othersNoLocation" ? "기타" : key,
  );
  assert.deepEqual([...others.countries], ["기타"]);
  assert.equal(others.noLocations, false);
});

test("invalid stored filters are reported without overwriting the storage entry", async () => {
  const { store, open } = homeStorage();
  await open().saveHomeFilters(savedFilters, translate);
  const [key, value] = [...store][0];
  for (const invalid of [
    { mediaKinds: [] },
    { timeStart: 1440 },
    { dateEnd: "2023-02-29" },
    { noLocations: true },
  ]) {
    const raw = JSON.stringify({ ...JSON.parse(value), ...invalid });
    store.set(key, raw);
    await assert.rejects(open().readHomeFilters(translate));
    assert.equal(store.get(key), raw);
  }
});

test("category classification only waits on in-range non-screenshots", async () => {
  for (const platform of ["android", "ios"]) {
    const { raw, db } = openTestDb(new DatabaseSync(":memory:"), platform);
    await db.initPhotoMetadataDb();
    const period = range(
      localMs(2026, 12, 1, 0),
      localMs(2026, 12, 2, 0),
      540,
      1020,
    );
    for (const hour of [10, 11, 12, 20])
      insertPhoto(raw, { takenAt: localMs(2026, 12, 1, hour) });
    raw.exec("UPDATE photo_metadata SET is_screenshot=(rowid=1)");
    const pending = () => db.getPhotosMissingCoords(4, period, true);
    const count = (kind) =>
      db.countPhotoMetadataByDateTime({ ...period, mediaKinds: [kind] });
    assert.equal((await pending()).length, 2);
    assert.equal(await count("screenshots"), 1);
    assert.equal(await count("others"), 0);
    await db.updatePhotoCoordinatesByAssetIds(
      (await pending()).map((assetId, cameraExif) => ({
        assetId,
        latitude: 0,
        longitude: 0,
        cameraExif,
      })),
    );
    assert.equal((await pending()).length, 0);
    assert.equal((await db.getPhotosMissingCoords(4)).length, 2);
    for (const kind of ["others", "photos", "screenshots"])
      assert.equal(await count(kind), 1);
    raw.close();
  }
});

test("index wait publishes zero or first matches, ignores stale reads and bounds a stuck query", async () => {
  let now = 0,
    tick,
    stops = 0,
    reads = 0;
  const api = {};
  runInNewContext(transpile("../lib/mediaIndexWait.ts"), {
    exports: api,
    Date: { now: () => now },
    setInterval: (fn) => {
      tick = fn;
      return 1;
    },
    clearInterval: () => stops++,
  });
  const results = [],
    errors = [];
  let generation = 0;
  const start = (read) => {
    const token = ++generation;
    return api.watchMediaIndex({
      current: () => token === generation,
      read,
      apply: (value) => results.push(value),
      fail: (e) => errors.push(e.message),
    });
  };
  const flush = () => new Promise((resolve) => setImmediate(resolve));
  let late;
  start(
    () =>
      new Promise((resolve) => {
        late = resolve;
      }),
  );
  start(async () => ({ progress: "done", result: 0 }));
  late({ progress: "old", result: 99 });
  await flush();
  assert.deepEqual(results, [0]);
  start(async () => ({
    progress: String(++reads),
    result: reads === 3 ? 1 : undefined,
  }));
  await flush();
  for (const time of [45000, 90000]) {
    now = time;
    tick();
    await flush();
  }
  assert.deepEqual(results, [0, 1]);
  start(
    () =>
      new Promise((resolve) => {
        late = resolve;
      }),
  );
  now += 60000;
  tick();
  late({ progress: "late", result: 3 });
  await flush();
  assert.deepEqual(results, [0, 1]);
  start(async () => {
    throw new Error("DB error");
  });
  await flush();
  start(async () => ({ progress: "unchanged" }));
  await flush();
  now += 61000;
  tick();
  await flush();
  assert.deepEqual(errors, [
    "Photo index stalled",
    "DB error",
    "Photo index stalled",
  ]);
  assert.equal(stops, 5);
});
