import { readLocalAssetInfo } from "@/lib/services/photoLocations";
import * as MediaLibrary from "expo-media-library";
/* 2026.11.04 스크린샷 판별 플랫폼 분기 by yen */
import { Platform } from "react-native";
/* 2026.04.15 MediaLibrary 자산을 SQLite 메타데이터로 동기화하는 서비스 레이어를 신규 추가 by June */

import {
  PhotoMetadataRow,
  ensureTakenMinutesMatchTimeZone,
  getNativeSyncCheckpoint,
  getPhotoMetadataCount,
  markDeletedNotStaged,
  markPhotoMetadataDeletedByAssetIds,
  resetSyncStaging,
  setNativeSyncCheckpoint,
  stageSyncSeenIds,
  getPhotoSyncState,
  initPhotoMetadataDb,
  markPhotoMetadataDeletedBefore,
  updatePhotoSyncState,
  upsertPhotoMetadataRows,
} from "@/lib/db/photoMetadataDb";
import { recordPerfMetric } from "@/lib/services/perfMetrics";
import { librarySync, type LibrarySyncAsset } from "@/lib/services/librarySync";

/* 2026.04.15 동기화 페이지 크기를 상수화해 앱 성능 이슈 시 운영값을 안전하게 조정하기 위해 추가 by June */
const SYNC_PAGE_SIZE = 300;

/* 2026.05.06 백그라운드 동기화 시 위치 메타 재수집 비용을 제어하기 위해 페이지당 상세조회 상한을 추가 by June */
const LOCATION_ENRICH_PER_PAGE = 80;

/* 2026.04.15 동기화 중복 실행을 막아 같은 시점 다중 동기화로 인한 성능 저하를 방지하기 위해 추가 by June */
type SyncProgress = "changes" | "ids";
let inFlightSync: Promise<void | SyncProgress> | null = null;

/* 2026.04.15 Asset timestamp 우선순위를 통일해 DB 저장 시 일관된 정렬 기준을 확보하기 위해 추가 by June */
const getAssetTakenAt = (asset: MediaLibrary.Asset) => {
  if (asset.creationTime && asset.creationTime > 0) return asset.creationTime;
  if (asset.modificationTime && asset.modificationTime > 0)
    return asset.modificationTime;
  return null;
};

/* 2026.04.15 시간 필터를 SQL 인덱스로 처리하기 위해 동기화 시점에 minute-of-day를 함께 계산해 저장하기 위해 추가 by June */
const getTakenMinute = (takenAt: number | null) => {
  if (typeof takenAt !== "number") return null;
  const local = new Date(takenAt);
  return local.getHours() * 60 + local.getMinutes();
};

/* 2026.05.06 Asset/AssetInfo의 위치값 파싱 로직을 공통화해 동기화 경로별 누락을 줄이기 위해 추가 by June */
const readLocation = (location: any) => {
  if (!location) return { latitude: null, longitude: null };

  const latitude = Number(location.latitude);
  const longitude = Number(location.longitude);

  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
    return { latitude: null, longitude: null };
  }

  return { latitude, longitude };
};

/* 2026.11.04 MediaLibrary 자산의 스크린샷 여부 — iOS는 mediaSubtypes, Android는 공식 플래그가 없어
   Screenshots 폴더/파일명으로 판별(네이티브 모듈과 같은 기준) by yen */
/* 2026.11.08 screen_shot/screencapture 파일명 규칙 추가 (네이티브 SCREENSHOT_NAME_PREFIXES와 동일) by yen */
const SCREENSHOT_NAME_PATTERN = /^(screenshot|screen_shot|screencapture)/i;
export const isScreenshotAsset = (asset: MediaLibrary.Asset) => {
  if (Platform.OS === "ios") {
    return asset.mediaSubtypes?.includes("screenshot") ?? false;
  }
  if (SCREENSHOT_NAME_PATTERN.test(asset.filename ?? "")) return true;
  return /\/screenshots\//i.test(decodeURIComponent(asset.uri ?? ""));
};

/* 2026.04.15 Asset 기본 메타를 DB row로 정규화해 동기화/업서트 입력 구조를 고정하기 위해 추가 by June */
const toMetadataRow = (
  asset: MediaLibrary.Asset,
  locationOverride?: { latitude: number | null; longitude: number | null },
): PhotoMetadataRow => {
  const now = Date.now();
  const takenAt = getAssetTakenAt(asset);
  const location = locationOverride ?? readLocation((asset as any).location);

  return {
    assetId: asset.id,
    uri: asset.uri,
    takenAt,
    takenMinute: getTakenMinute(takenAt),
    latitude: location.latitude,
    longitude: location.longitude,
    createdAt: now,
    updatedAt: now,
    isDeleted: 0,
    /* 2026.11.04 스크린샷 여부 저장 by yen */
    isScreenshot: isScreenshotAsset(asset) ? 1 : 0,
  };
};

/* 2026.04.15 이미 가져온 Asset 목록을 즉시 DB에 반영해 다음 조회에서 재사용 가능하게 만들기 위해 추가 by June */
export const upsertPhotoMetadataFromAssets = async (
  assets: MediaLibrary.Asset[],
) => {
  if (!assets.length) return;

  /* 2026.04.22 실시간 업서트 지연을 계측해 메타데이터 누적 처리의 병목 구간을 p50/p95로 확인하기 위해 타이머를 추가 by June */
  const startedAt = Date.now();
  await initPhotoMetadataDb();
  const rows = assets.map((asset) => toMetadataRow(asset));
  await upsertPhotoMetadataRows(rows);
  /* 2026.04.22 업서트 배치 크기별 처리 시간을 추적해 동기화 페이지 크기 조정 근거를 확보하기 위해 계측 로그를 추가 by June */
  recordPerfMetric("metadata.upsert_from_assets.ms", Date.now() - startedAt, {
    context: { assetCount: assets.length },
    logEvery: 3,
  });
};

/* 2026.10.18 네이티브 모듈이 알려준 자산을 기존 row 형태로 변환 by Claude */
const nativeAssetToRow = (asset: LibrarySyncAsset): PhotoMetadataRow => {
  const now = Date.now();
  const takenAt =
    asset.creationTime && asset.creationTime > 0
      ? Math.round(asset.creationTime)
      : asset.modificationTime && asset.modificationTime > 0
        ? Math.round(asset.modificationTime)
        : null;
  const latitude = Number(asset.latitude);
  const longitude = Number(asset.longitude);
  const hasCoords = Number.isFinite(latitude) && Number.isFinite(longitude);

  return {
    assetId: asset.id,
    uri: asset.uri,
    takenAt,
    takenMinute: getTakenMinute(takenAt),
    /* iOS는 bulk 응답에 좌표가 포함되므로 그대로 저장 — per-asset 조회가 줄어듦 */
    latitude: hasCoords ? latitude : null,
    longitude: hasCoords ? longitude : null,
    createdAt: now,
    updatedAt: now,
    isDeleted: 0,
    /* 2026.11.04 구 바이너리는 값을 주지 않으므로 null(기존 값 유지) by yen */
    isScreenshot:
      typeof asset.isScreenshot === "boolean"
        ? asset.isScreenshot
          ? 1
          : 0
        : null,
  };
};

/* 2026.10.19 네이티브 모듈로 모든 모드(full/delta/audit/reconcile)를 처리한다.
   delta가 아닌 패스에서는 본 id를 스테이징해 완주 시 삭제를 판별(PicQly-T의 sync_seen과 동일).
   세션은 모듈 스코프에 유지해, 폴라이트 루프가 호출할 때마다 정해진 페이지 수만 처리하고 양보한다 by Claude */
let nativeSession: { handle: string; mode: string; staging: boolean } | null =
  null;

const closeNativeSession = async () => {
  if (nativeSession && librarySync) {
    try {
      await librarySync.close(nativeSession.handle);
    } catch {}
  }
  nativeSession = null;
};

const runNativeSync = async (
  maxPages: number,
): Promise<"done" | "progress" | "unavailable" | SyncProgress> => {
  if (!librarySync) return "unavailable";

  const startedAt = Date.now();
  try {
    if (!nativeSession) {
      const saved = await getNativeSyncCheckpoint();
      const plan = await librarySync.begin(saved, false);
      nativeSession = {
        handle: plan.handle,
        mode: plan.mode,
        staging: plan.mode !== "delta",
      };
      if (nativeSession.staging) await resetSyncStaging();
      /* 진행 중에는 인덱스를 미완료로 표시해 드레인 루프가 계속 호출하도록 함 */
      await updatePhotoSyncState({
        nextCursor: null,
        hasNextPage: true,
        lastSyncedAt: Date.now(),
        passStartedAt: null,
      });
      console.log("[NativeSync] begin", { mode: plan.mode, total: plan.total });
    }

    let pages = 0;
    let upserted = 0;
    let deleted = 0;

    while (pages < maxPages) {
      const page = await librarySync.read(nativeSession.handle, SYNC_PAGE_SIZE);
      pages += 1;

      if (page.assets.length > 0) {
        await upsertPhotoMetadataRows(page.assets.map(nativeAssetToRow));
        upserted += page.assets.length;
      }
      if (page.deleted.length > 0) {
        deleted += await markPhotoMetadataDeletedByAssetIds(page.deleted);
      }
      if (nativeSession.staging && page.ids.length > 0) {
        await stageSyncSeenIds(page.ids);
      }

      if (page.done) {
        const checkpoint = await librarySync.finish(nativeSession.handle);
        if (nativeSession.staging) {
          deleted += await markDeletedNotStaged();
        }
        if (checkpoint) await setNativeSyncCheckpoint(checkpoint);
        const mode = nativeSession.mode;
        await closeNativeSession();
        await updatePhotoSyncState({
          nextCursor: null,
          hasNextPage: false,
          lastSyncedAt: Date.now(),
          passStartedAt: null,
        });
        recordPerfMetric("metadata.native_sync.ms", Date.now() - startedAt, {
          context: { mode, upserted, deleted },
          logEvery: 1,
        });
        console.log("[NativeSync] applied", { mode, upserted, deleted });
        return "done";
      }

      if (
        page.assets.length === 0 &&
        page.deleted.length === 0 &&
        page.ids.length === 0
      ) {
        throw new Error("native sync pagination stalled");
      }
    }

    if (nativeSession.mode === "audit" && !upserted && !deleted) return "ids";
    if (nativeSession.mode === "delta" || nativeSession.mode === "audit")
      return "changes";
    return "progress";
  } catch (err) {
    console.log("native sync error:", err);
    await closeNativeSession();
    return "unavailable";
  }
};

/* 2026.04.15 증분 동기화를 백그라운드에서 일정 페이지씩 진행해 UI 블로킹 없이 인덱싱을 누적하기 위해 추가 by June */
export const syncPhotoMetadataInBackground = async (params?: {
  maxPages?: number;
  /* 2026.09.02 첫 패스에서 위치 상세조회를 생략해 네이티브 API 경합과 패스 시간을 줄이기 위한 옵션 추가 by Claude */
  enrichLocation?: boolean;
}) => {
  if (inFlightSync) {
    return inFlightSync;
  }

  inFlightSync = (async () => {
    await initPhotoMetadataDb();

    /* 2026.10.04 기기 시간대 변경(여행/DST) 시 taken_minute가 과거 시간대 기준으로 남아 시간 필터가
       어긋나는 문제를 막기 위해, 패스 시작 전에 저장된 시간대와 비교해 일괄 재계산 by Claude */
    try {
      const deviceTimeZone =
        Intl.DateTimeFormat().resolvedOptions().timeZone ?? null;
      if (deviceTimeZone) {
        const tzStartedAt = Date.now();
        const tzResult = await ensureTakenMinutesMatchTimeZone(deviceTimeZone);
        if (tzResult.updated) {
          recordPerfMetric(
            "metadata.tz_recompute.ms",
            Date.now() - tzStartedAt,
            {
              context: {
                timeZone: deviceTimeZone,
                changedRows: tzResult.changedRows,
              },
              logEvery: 1,
            },
          );
        }
      }
    } catch (err) {
      console.log("timezone recompute check error:", err);
    }

    /* 2026.10.19 네이티브 모듈이 있으면 최초 전수 패스부터 증분까지 모두 네이티브로 처리.
       모듈이 없거나 실패한 경우에만 아래 JS 경로로 폴백 by Claude */
    const nativeResult = await runNativeSync(params?.maxPages ?? 1);
    if (nativeResult === "changes" || nativeResult === "ids")
      return nativeResult;
    if (nativeResult !== "unavailable") return;

    const maxPages = params?.maxPages ?? 3;
    const enrichLocation = params?.enrichLocation ?? true;
    let { nextCursor, hasNextPage, passStartedAt } = await getPhotoSyncState();

    /* 2026.04.15 이전 동기화가 끝났다면 다음 실행은 첫 페이지부터 재검증하도록 커서를 초기화하기 위해 추가 by June */
    if (!hasNextPage) {
      /* 2026.09.02 라이브러리/DB 건수가 같으면 재검증 패스를 생략해 불필요한 전체 재탐색 비용을 제거 by Claude
         (알려진 사각지대: 같은 수의 삭제+추가는 건수가 같아 다음 건수 변화 때까지 반영이 늦어질 수 있음 — 정책상 허용) */
      try {
        const librarySnapshot = await MediaLibrary.getAssetsAsync({
          first: 1,
          mediaType: MediaLibrary.MediaType.photo,
        });
        const dbCount = await getPhotoMetadataCount();
        if (
          typeof librarySnapshot.totalCount === "number" &&
          librarySnapshot.totalCount === dbCount
        ) {
          recordPerfMetric("metadata.sync_pass_skip.ms", 0, {
            context: { totalCount: dbCount },
            logEvery: 5,
          });
          return;
        }
      } catch {
        // 건수 비교 실패 시에는 기존처럼 재검증 패스를 진행
      }
      nextCursor = null;
      hasNextPage = true;
      /* 2026.09.02 패스 시작 시각을 기록해 완주 시 방문되지 않은 row(삭제된 사진)를 판별하기 위해 추가 by Claude */
      passStartedAt = Date.now();
      await updatePhotoSyncState({
        nextCursor,
        hasNextPage,
        lastSyncedAt: Date.now(),
        passStartedAt,
      });
    }
    /* 2026.09.02 진행 중이던 패스에 시작 시각이 없으면(마이그레이션 직후/최초 패스) 이번 완주에서는 삭제 정리를 생략 —
       이전 런치에서 이미 방문한 row의 updated_at이 지금 시각보다 과거라 살아있는 사진을 오삭제할 수 있기 때문.
       다음 패스가 시작 시각을 제대로 기록하고 정리를 수행함 by Claude */

    let pages = 0;
    let cursor = nextCursor;
    /* 2026.04.15 제어흐름 상 true 리터럴로 좁혀지는 타입 문제를 방지해 페이지네이션 상태를 boolean으로 유지하기 위해 수정 by June */
    let keepPaging: boolean = hasNextPage;

    while (keepPaging && pages < maxPages) {
      /* 2026.04.22 페이지 단위 동기화 지연을 측정해 증분 인덱싱 튜닝 지표를 확보하기 위해 루프 타이머를 추가 by June */
      const pageStartedAt = Date.now();
      pages += 1;

      const result = await MediaLibrary.getAssetsAsync({
        first: SYNC_PAGE_SIZE,
        mediaType: MediaLibrary.MediaType.photo,
        after: cursor ?? undefined,
        sortBy: [MediaLibrary.SortBy.creationTime],
      });

      const assets = result.assets ?? [];

      if (assets.length > 0) {
        let enrichedCount = 0;
        const rows: PhotoMetadataRow[] = [];

        for (const asset of assets) {
          let location = readLocation((asset as any).location);

          if (
            enrichLocation &&
            enrichedCount < LOCATION_ENRICH_PER_PAGE &&
            location.latitude === null &&
            location.longitude === null
          ) {
            try {
              /* 2026.10.04 위치 메타만 필요하므로 iCloud 원본 다운로드를 차단해 인덱싱 지연/데이터 사용을 방지 by Claude */
              const info = await readLocalAssetInfo(asset.id);
              location = readLocation(info.location);
            } catch {
              // 상세조회 실패 시 해당 자산은 기본 row로 유지
            }
            enrichedCount += 1;
          }

          rows.push(toMetadataRow(asset, location));
        }

        await upsertPhotoMetadataRows(rows);
      }

      cursor = result.endCursor ?? null;
      keepPaging = result.hasNextPage;

      await updatePhotoSyncState({
        nextCursor: cursor,
        hasNextPage: keepPaging,
        lastSyncedAt: Date.now(),
        passStartedAt,
      });

      /* 2026.04.22 동기화 페이지 처리 시간을 기록해 사진 수/계속여부와 함께 p50/p95를 분석할 수 있도록 계측을 추가 by June */
      recordPerfMetric("metadata.sync_page.ms", Date.now() - pageStartedAt, {
        context: {
          page: pages,
          assetCount: assets.length,
          keepPaging,
        },
        logEvery: 2,
      });
    }

    /* 2026.09.02 패스 완주 시 이번 패스에서 방문되지 않은 row를 삭제 처리해 삭제된 사진이 DB 경로에 남는 문제를 방지 by Claude */
    if (!keepPaging && typeof passStartedAt === "number") {
      const reconcileStartedAt = Date.now();
      const deletedCount = await markPhotoMetadataDeletedBefore(passStartedAt);
      recordPerfMetric(
        "metadata.deleted_reconcile.ms",
        Date.now() - reconcileStartedAt,
        {
          context: { deletedCount },
          logEvery: 1,
        },
      );
    }
  })().finally(() => {
    inFlightSync = null;
  });

  return inFlightSync;
};
