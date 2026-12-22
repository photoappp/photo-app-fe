import { getAssetIdFromPhUri } from "@/lib/photoAssetId";
import * as MediaLibrary from "expo-media-library";
import { updatePhotoCoordinatesByAssetIds } from "@/lib/db/photoMetadataDb";
import { lookupCountryCode } from "@/lib/geo/countryLookup";
import { countryDisplayName } from "@/lib/geo/countryNames";
import { approxCityForCoords } from "@/lib/geo/cityLookup";
import { recordPerfMetric } from "@/lib/services/perfMetrics";

/* 2026.10.18 동시 getAssetInfoAsync가 썸네일(PHImageManager/Glide)과 같은 사진 서브시스템을 두고
   경쟁하므로 동시성을 낮추고 배치 간 간격을 넓힘 — 백그라운드 총 시간보다 전경 반응성 우선 by Claude */
/* 2026.11.11 PicQly-T와 동일하게 4개 동시, 배치 사이 대기 없이 연속 처리(렌더 양보만) by yen */
const COORD_BACKFILL_CONCURRENCY = 4;
/* 2026.11.15 getAssetInfoAsync의 exif에서 카메라 정보(Make/Model) 여부를 1/0으로 판별.
   Android는 평면 맵(Make/Model), iOS는 {TIFF} 사전 안에 있음.
   exif 자체를 못 읽은 경우(iCloud 원본 미다운로드 등)는 사진으로 두기 위해 1로 처리 by yen */
const readCameraExifFlag = (exif: unknown): number => {
  if (!exif || typeof exif !== "object") return 1;
  const record = exif as Record<string, unknown>;
  const tiff = record["{TIFF}"];
  const tiffRecord =
    tiff && typeof tiff === "object" ? (tiff as Record<string, unknown>) : {};
  const hasText = (value: unknown) =>
    typeof value === "string" && value.trim().length > 0;
  return hasText(record.Make) ||
    hasText(record.Model) ||
    hasText(tiffRecord.Make) ||
    hasText(tiffRecord.Model)
    ? 1
    : 0;
};

export async function readCoordinateBatch(
  assetIds: string[],
  shouldPause: () => boolean,
) {
  const resolved: {
    assetId: string;
    latitude: number;
    longitude: number;
    cameraExif: number;
  }[] = [];
  /* 2026.10.12 '조회 성공했지만 GPS 없음'과 '조회 실패(오류)'를 구분 —
               전자는 즉시 0/0으로 확정해 같은 사진이 매 배치마다 재조회되는 낭비를 제거하고,
               후자(일시적 오류)는 다음 기회에 재시도 by Claude */
  /* 2026.11.15 GPS 없는 사진은 카메라 EXIF 여부도 함께 기록(Others 판별) by yen */
  const noLocation: { assetId: string; cameraExif: number }[] = [];
  const errored: string[] = [];
  let cursor = 0;
  const workers = Array.from(
    {
      length: Math.min(COORD_BACKFILL_CONCURRENCY, assetIds.length),
    },
    async () => {
      while (cursor < assetIds.length) {
        // Unstarted IDs remain missing in SQLite for the next idle pass.
        if (shouldPause()) return;
        const assetId = assetIds[cursor];
        cursor += 1;
        try {
          const info = await MediaLibrary.getAssetInfoAsync(assetId, {
            shouldDownloadFromNetwork: false,
          });
          const lat = Number(info?.location?.latitude);
          const lon = Number(info?.location?.longitude);
          /* 2026.11.15 같은 조회 결과에서 카메라 EXIF(Make/Model) 여부 판별 — 추가 파일 읽기 없음 by yen */
          const cameraExif = readCameraExifFlag(info?.exif);
          if (Number.isFinite(lat) && Number.isFinite(lon)) {
            resolved.push({
              assetId,
              latitude: lat,
              longitude: lon,
              cameraExif,
            });
          } else {
            noLocation.push({ assetId, cameraExif });
          }
        } catch {
          errored.push(assetId);
        }
      }
    },
  );
  await Promise.all(workers);
  return { resolved, noLocation, errored };
}
/* 2026.09.02 사진 단위 직렬 처리(좌표조회→캐시조회→지오코딩 각각 N회)를 geo-key 단위로 재구성 —
     좌표 복구는 제한 병렬, 캐시는 1회 배치 조회, 지오코딩은 고유 키에만 수행. 시그니처/반환 형태는 기존과 동일 by Claude */
export async function enrichPhotoLocations(
  images: any[],
  onRecovered: () => void,
) {
  const geocodeStartedAt = Date.now();
  const precision = 2; // 좌표 라운딩 자릿수(2 ≈ ~1km)

  type Place = { country: string | null; city: string | null };
  type Coord = { latitude: number; longitude: number };

  /* 1단계: 좌표 확보 — 이미 있는 좌표는 그대로, 없는 사진만 제한 병렬(6)로 상세조회 */
  const resolvedCoords: (Coord | null)[] = new Array(images.length).fill(null);
  const recoveryIndices: number[] = [];

  images.forEach((img, index) => {
    const loc = img.location;
    if (loc) {
      const latitude = Number(loc.latitude);
      const longitude = Number(loc.longitude);
      if (Number.isFinite(latitude) && Number.isFinite(longitude)) {
        resolvedCoords[index] = { latitude, longitude };
        return;
      }
    }
    /* 2026.10.12 이미 조회가 끝난(GPS 없음으로 확인된) 사진은 매 검색마다 재조회하지 않음 by Claude */
    if (typeof img.uri === "string" && !img.coordsChecked) {
      recoveryIndices.push(index);
    }
  });

  /* 2026.10.04 복구한 좌표를 DB에 영속화해 같은 사진의 복구 비용을 평생 1회로 제한 by Claude */
  const recoveredCoordRows: {
    assetId: string;
    latitude: number;
    longitude: number;
  }[] = [];

  if (recoveryIndices.length > 0) {
    const RECOVERY_CONCURRENCY = 6;
    let cursor = 0;
    const workers = Array.from(
      { length: Math.min(RECOVERY_CONCURRENCY, recoveryIndices.length) },
      async () => {
        while (cursor < recoveryIndices.length) {
          const index = recoveryIndices[cursor];
          cursor += 1;
          const img = images[index];
          try {
            // 2026-05-12: location이 비어 있으면 ph:// URI로 좌표를 보강해 위치 필터 적용 시 모든 사진이 사라지는 버그 수정 by yen
            const targetAssetId = img.assetId ?? getAssetIdFromPhUri(img.uri);
            /* 2026.10.04 위치 메타만 필요하므로 iCloud 원본 다운로드 방지 by Claude */
            const info = targetAssetId
              ? await MediaLibrary.getAssetInfoAsync(targetAssetId, {
                  shouldDownloadFromNetwork: false,
                })
              : await MediaLibrary.getAssetInfoAsync(img.uri as any, {
                  shouldDownloadFromNetwork: false,
                });
            if (info?.location) {
              const latitude = Number(info.location.latitude);
              const longitude = Number(info.location.longitude);
              if (Number.isFinite(latitude) && Number.isFinite(longitude)) {
                resolvedCoords[index] = { latitude, longitude };
                if (typeof targetAssetId === "string" && targetAssetId) {
                  recoveredCoordRows.push({
                    assetId: targetAssetId,
                    latitude,
                    longitude,
                  });
                }
              }
            }
          } catch {}
        }
      },
    );
    await Promise.all(workers);

    if (recoveredCoordRows.length > 0) {
      /* 검색을 막지 않도록 fire-and-forget — 실패해도 다음 검색에서 재복구됨 */
      void updatePhotoCoordinatesByAssetIds(recoveredCoordRows)
        .then(onRecovered)
        .catch((error) =>
          console.log("location coordinate write error:", error),
        );
    }
  }

  /* 2단계: geo-key로 그룹핑 — 여행 사진 수백 장이 보통 5~8개 키로 수렴 */
  const keyByIndex: (string | null)[] = new Array(images.length).fill(null);
  const coordByKey = new Map<string, Coord>();
  resolvedCoords.forEach((coord, index) => {
    if (!coord) return;
    const key = `${coord.latitude.toFixed(precision)},${coord.longitude.toFixed(precision)}`;
    keyByIndex[index] = key;
    if (!coordByKey.has(key)) coordByKey.set(key, coord);
  });

  /* 2026.10.04 국가는 오프라인 폴리곤 판별을 우선 사용(µs, 오프라인 동작) — 과거 캐시/지오코더의
       상이한 국가 표기가 섞이지 않도록 키 단위로 먼저 계산해 모든 경로에서 덮어씀 by Claude */
  const polygonCountryByKey = new Map<string, string | null>();
  /* 2026.10.12 같은 레이캐스트 1회로 국가명과 근사 도시를 함께 계산 by Claude */
  const approxCityByKey = new Map<string, string | null>();
  for (const [key, coord] of coordByKey) {
    const code = lookupCountryCode(coord.latitude, coord.longitude);
    polygonCountryByKey.set(key, code ? countryDisplayName(code) : null);
    approxCityByKey.set(
      key,
      code ? approxCityForCoords(coord.latitude, coord.longitude, code) : null,
    );
  }

  /* 2026.10.19 지오코드 캐시(과거 온라인 조회 결과)는 더 이상 사용하지 않는다.
       일부 사진만 정밀 현지화 이름('수원시')을 갖고 나머지는 근사 이름('Suwon')을 갖게 되어
       같은 장소가 목록에 두 번 나오던 문제가 생기므로, 도시는 오프라인 테이블로 통일 by Claude */
  const placeByKey = new Map<string, Place>();
  const dbCacheHits = 0;

  /* 2026.10.19 4단계: 도시/국가를 오프라인 데이터로만 채운다.
       (온라인 역지오코딩·캐시 업서트·작업 큐 적재는 모두 제거 — PicQly-T와 동일) by Claude */
  for (const [key] of coordByKey) {
    if (placeByKey.has(key)) continue;
    placeByKey.set(key, {
      country: polygonCountryByKey.get(key) ?? null,
      city: approxCityByKey.get(key) ?? null,
    });
  }

  const photosWithCoords = resolvedCoords.filter(Boolean).length;

  /* 5단계: 키 결과를 사진에 매핑(순수 JS) */
  const updated = images.map((img, index) => {
    const key = keyByIndex[index];
    const coord = resolvedCoords[index];
    if (!key || !coord) {
      return { ...img, country: null, city: null };
    }
    const place = placeByKey.get(key) ?? { country: null, city: null };
    /* 2026.05.27 ph:// 폴백으로 복구한 좌표(imgLocation)를 결과 photo에 반영 — 그래야 ShowOnMap이 마커를 표시할 수 있음 by yen */
    return {
      ...img,
      location: coord,
      cityApprox: approxCityByKey.get(key) ?? img.cityApprox,
      ...place,
    };
  });

  /* 2026.04.22 위치 보강 처리 시간을 기록해 다음 최적화 근거를 확보하기 위해 계측을 추가 by June
       (2026.09.02 memoryCacheHits는 키 그룹핑으로 흡수된 중복 사진 수를 의미하도록 재정의 by Claude)
       (2026.10.19 온라인 역지오코딩 제거로 reverseLookups/queuedJobs 항목은 삭제 by Claude) */
  recordPerfMetric(
    "home.images_with_location.ms",
    Date.now() - geocodeStartedAt,
    {
      context: {
        inputCount: images.length,
        memoryCacheHits: Math.max(0, photosWithCoords - coordByKey.size),
        dbCacheHits,
        polygonResolved: [...polygonCountryByKey.values()].filter(Boolean)
          .length,
      },
      logEvery: 2,
    },
  );

  return updated;
}
