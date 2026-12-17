import { useCallback } from "react";
import * as MediaLibrary from "expo-media-library";
import { Platform } from "react-native";
import type { Photo } from "@/types/Photo";
import {
  type PhotoPageCursor,
  getPhotoMediaKind,
  updatePhotoCoordinatesByAssetIds,
} from "@/lib/db/photoMetadataDb";
import { countryDisplayName } from "@/lib/geo/countryNames";
import {
  isScreenshotAsset,
  upsertPhotoMetadataFromAssets,
} from "./photoMetadataSync";
export const FETCH_PAGE_SIZE = 30;
export function useAssetPageLoader(updateTotalPhotos: (count: number) => void) {
  /** 페이지 1번 fetch */
  return useCallback(
    async (params?: {
      after?: string | null;
      first?: number;
      createdAfter?: number;
      createdBefore?: number;
    }) => {
      const result = await MediaLibrary.getAssetsAsync({
        first: params?.first ?? FETCH_PAGE_SIZE,
        mediaType: MediaLibrary.MediaType.photo,
        after: params?.after ?? undefined,
        sortBy: [MediaLibrary.SortBy.creationTime],
        createdAfter: params?.createdAfter,
        createdBefore: params?.createdBefore,
      });

      updateTotalPhotos(result.totalCount ?? 0);

      /* 2026.04.15 기존 MediaLibrary fetch 결과를 즉시 SQLite에 업서트해 UI 로직을 건드리지 않고도 메타데이터를 누적하기 위해 추가 by June */
      void upsertPhotoMetadataFromAssets(result.assets ?? []).catch((err) => {
        console.log("photo metadata upsert error:", err);
      });

      return result;
    },
    [updateTotalPhotos],
  );
}
/** asset → Photo 정규화 */
export const hydrateAssetsToPhotos = async (
  assets: MediaLibrary.Asset[],
  /* 2026.05.26 Android의 경우 bulk getAssetsAsync가 location을 반환하지 않으므로 위치 필터가 필요한 경로에서만
     per-asset getAssetInfoAsync를 호출해 location을 보강하기 위한 옵션 추가 by yen */
  options?: { enrichLocationOnAndroid?: boolean },
): Promise<Photo[]> => {
  const shouldEnrichOnAndroid =
    Platform.OS === "android" && !!options?.enrichLocationOnAndroid;

  const base = await Promise.all(
    assets.map(async (asset) => {
      const takenAt =
        asset.creationTime && asset.creationTime > 0
          ? asset.creationTime
          : asset.modificationTime && asset.modificationTime > 0
            ? asset.modificationTime
            : null;

      /* iOS는 bulk asset에 location이 포함되므로 우선 그 값을 사용 */
      const rawLoc = (asset as any).location;
      let location: { latitude: number; longitude: number } | null = null;
      if (
        rawLoc &&
        Number.isFinite(Number(rawLoc.latitude)) &&
        Number.isFinite(Number(rawLoc.longitude))
      ) {
        location = {
          latitude: Number(rawLoc.latitude),
          longitude: Number(rawLoc.longitude),
        };
      }

      /* Android에서 위치 필터가 적용된 경로에서만 추가 비용 감수하고 per-asset 보강 */
      if (!location && shouldEnrichOnAndroid) {
        try {
          /* 2026.10.04 위치 메타만 필요하므로 iCloud 원본 다운로드 방지 by Claude */
          const info = await MediaLibrary.getAssetInfoAsync(asset.id, {
            shouldDownloadFromNetwork: false,
          });
          if (info?.location) {
            const lat = Number(info.location.latitude);
            const lon = Number(info.location.longitude);
            if (Number.isFinite(lat) && Number.isFinite(lon)) {
              location = { latitude: lat, longitude: lon };
              /* 2026.10.04 복구 좌표 영속화 by Claude */
              void updatePhotoCoordinatesByAssetIds([
                { assetId: asset.id, latitude: lat, longitude: lon },
              ]).catch(() => {});
            }
          }
        } catch {
          // best-effort: skip on failure, photo will simply not match location filter
        }
      }

      return {
        uri: asset.uri,
        assetId: asset.id,
        takenAt,
        location,
        /* 2026.11.04 사진/스크린샷 세그먼트 필터용 by yen */
        isScreenshot: isScreenshotAsset(asset),
      };
    }),
  );
  /* 2026.04.22 썸네일 리스트 단계에서는 원본 URI를 유지해 대량 localUri 변환으로 인한 메모리 피크를 줄이고 상세 진입 시점에만 고해상도 로드를 하도록 변경 by June */
  return base;
};

/* 2026.09.02 keyset 페이지네이션 이어가기용: 이미 로드된 사진 중 가장 오래된 (takenAt, assetId) 커서 계산 헬퍼 by Claude */
export const oldestCursorOfPhotos = (
  photos: { takenAt?: number | null; assetId?: string }[],
): PhotoPageCursor | null => {
  let oldest: PhotoPageCursor | null = null;
  for (const photo of photos) {
    const takenAt = photo.takenAt;
    const assetId = photo.assetId;
    if (typeof takenAt !== "number" || !Number.isFinite(takenAt)) continue;
    if (typeof assetId !== "string" || assetId.length === 0) continue;
    if (
      !oldest ||
      takenAt < oldest.takenAt ||
      (takenAt === oldest.takenAt && assetId < oldest.assetId)
    ) {
      oldest = { takenAt, assetId };
    }
  }
  return oldest;
};

/* 2026.10.12 좌표 back-fill이 'GPS 없음'을 0/0으로 표시하므로, DB row를 Photo로 변환할 때
   정확히 0/0은 위치 없음으로 취급 — 지도에 Null Island 마커가 찍히는 것을 방지 by Claude */
const dbLocationOrNull = (
  latitude: number | null,
  longitude: number | null,
): { latitude: number; longitude: number } | null => {
  if (typeof latitude !== "number" || typeof longitude !== "number")
    return null;
  if (latitude === 0 && longitude === 0) return null;
  return { latitude, longitude };
};

/* 2026.04.15 DB 조회 결과를 기존 화면 Photo 타입으로 안전하게 변환해 기존 렌더링/로케이션 코드와 호환시키기 위해 추가 by June */
export const mapDbRowsToPhotos = (
  rows: {
    assetId?: string;
    uri: string;
    takenAt: number | null;
    latitude: number | null;
    longitude: number | null;
    /* 2026.10.18 장소 컬럼 (국가는 A3 코드) by Claude */
    countryCode?: string | null;
    city?: string | null;
    cityApprox?: string | null;
    /* 2026.11.04 사진/스크린샷 구분 by yen */
    isScreenshot?: number | null;
    /* 2026.11.15 Others 판별용 by yen */
    cameraExif?: number | null;
  }[],
): Photo[] => {
  return rows.map((row) => ({
    uri: row.uri,
    assetId: row.assetId,
    takenAt: row.takenAt,
    location: dbLocationOrNull(row.latitude, row.longitude),
    /* 2026.10.12 DB에 좌표 값이 있으면(0/0 'GPS 없음' 포함) 이미 조회를 마친 사진 by Claude */
    coordsChecked: row.latitude !== null && row.longitude !== null,
    /* 2026.10.18 장소도 DB에서 읽어옴 — 국가는 코드로 저장되므로 현재 언어 표시명으로 변환 by Claude */
    country: row.countryCode
      ? (countryDisplayName(row.countryCode) ?? undefined)
      : undefined,
    countryCode: row.countryCode ?? undefined,
    city: row.city ?? undefined,
    cityApprox: row.cityApprox ?? undefined,
    /* 2026.11.04 사진/스크린샷 세그먼트 필터용 by yen */
    isScreenshot: row.isScreenshot === 1,
    /* 2026.11.15 Photos/Screenshots/Others 판별 by yen */
    mediaKind: getPhotoMediaKind(row),
  }));
};
