import { useCallback, useEffect, useRef, type RefObject } from "react";
import { AppState } from "react-native";
import * as MediaLibrary from "expo-media-library";
import {
  type FilterState,
  dayStartMs,
  dayEndNextMs,
  distinguishesPhotosAndOthers,
  withLocationIgnoredForScreenshots,
} from "@/lib/photoFilters";
import {
  getPhotosMissingCoords,
  getPhotosMissingPlace,
  getPhotoSyncState,
  updatePhotoCoordinatesByAssetIds,
  updatePhotoPlacesByAssetIds,
} from "@/lib/db/photoMetadataDb";
import { readCoordinateBatch } from "@/lib/services/photoLocations";
import { resolveIndexedPlace } from "@/lib/geo/cityLookup";
import { syncPhotoMetadataInBackground } from "@/lib/services/photoMetadataSync";
/* 2026.09.02 백그라운드 인덱싱 폴라이트 드레인 루프 운영값 by Claude */
const BACKGROUND_SYNC_INITIAL_DELAY_MS = 3000;
const BACKGROUND_SYNC_IDLE_DELAY_MS = 1500;
const BACKGROUND_SYNC_BUSY_RETRY_MS = 1000;
const BACKGROUND_SYNC_ERROR_RETRY_MS = 15000;
const BACKGROUND_SYNC_MAX_ERROR_STREAK = 3;
const BACKGROUND_SYNC_FALLBACK_START_MS = 10000;
/* 2026.10.04 라이브러리 변경 이벤트 버스트(iCloud 가져오기 등)를 묶어 한 번만 재검증을 nudge하기 위한 디바운스 by Claude */
const MEDIA_LIBRARY_CHANGE_DEBOUNCE_MS = 1500;

/* 2026.10.18 배치 간 idle(1.5s)이 전체 시간을 지배하므로 배치를 키워 대기 횟수를 줄임 —
   동시 네이티브 호출 수(=경합 수준)는 CONCURRENCY가 결정하므로 그대로 유지 by Claude */
const COORD_BACKFILL_BATCH = 60;
const COORD_BACKFILL_IDLE_DELAY_MS = 0;
const COORD_BACKFILL_BUSY_RETRY_MS = 200;
const COORD_BACKFILL_MAX_ERROR_STREAK = 3;

/* 2026.10.18 장소 보강은 전부 로컬 연산이라 배치를 크게 잡아도 네이티브 경합이 없음 by Claude */
const PLACE_BACKFILL_BATCH = 300;
/* 2026.11.11 PicQly-T와 동일하게 배치 사이 대기 없이 연속 처리 by yen */
const PLACE_BACKFILL_IDLE_DELAY_MS = 0;
const PLACE_BACKFILL_BUSY_RETRY_MS = 200;
const PLACE_BACKFILL_MAX_ERROR_STREAK = 3;

export const activePlaceRange = (current: FilterState) => ({
  dateStartMs: dayStartMs(current.dateStart),
  dateEndNextMs: dayEndNextMs(current.dateEnd),
  timeStart: current.timeStart,
  timeEnd: current.timeEnd,
});

type SyncInputs = {
  didInitialLoad: boolean;
  hasPhotoAccess: boolean | null;
  filterRef: RefObject<FilterState>;
  requestInFlightRef: RefObject<boolean>;
  foregroundBusyRef: RefObject<boolean>;
  activePlaceJob: RefObject<unknown>;
  coordBackfillRunningRef: RefObject<boolean>;
  placeBackfillRunningRef: RefObject<boolean>;
  recentHomeInteraction: () => boolean;
  invalidateMediaKindCache: () => void;
  refreshDbPlaceOptionsRef: RefObject<() => void>;
  refreshMediaKindAfterIndexRef: RefObject<(force?: boolean) => void>;
  refreshSearchWorkEstimate: (filter: FilterState) => void;
  refreshDbPlaceOptions: () => void;
  followUpVisibleLocations: () => void;
  resolveFirstPageCities: () => void;
};
export function useBackgroundPhotoSync({
  didInitialLoad,
  hasPhotoAccess,
  filterRef,
  requestInFlightRef,
  foregroundBusyRef,
  activePlaceJob,
  coordBackfillRunningRef,
  placeBackfillRunningRef,
  recentHomeInteraction,
  invalidateMediaKindCache,
  refreshDbPlaceOptionsRef,
  refreshMediaKindAfterIndexRef,
  refreshSearchWorkEstimate,
  refreshDbPlaceOptions,
  followUpVisibleLocations,
  resolveFirstPageCities,
}: SyncInputs) {
  /* 2026.09.02 메타데이터 인덱싱 완료 후 geocode 큐를 소모하는 드레인 루프 — 같은 pause 규칙, 스로틀 백오프, 큐 소진 시 종료.
     시딩은 인덱스 완성 시 1회. 취소 플래그는 메타데이터 루프와 공유(언마운트 시 함께 중단) by Claude */
  /* 2026.10.12 좌표 back-fill 드레인: 인덱스 완성 후 좌표 미보유 사진의 GPS를 백그라운드에서 채워
     (사진당 평생 1회) 이후 모든 검색의 예상/실제 비용에서 복구 항을 제거 by Claude */
  /* 2026.10.12 실행 중 여부로 관리 — 완료 후 새 사진이 들어오면 다음 패스에서 다시 돌 수 있어야 함 by Claude */

  const startCoordBackfill = useCallback(
    (onDone: () => void) => {
      if (coordBackfillRunningRef.current) {
        /* 이미 돌고 있으면 후속(geocode 드레인)은 그 실행의 완료 콜백이 책임 — 중복 실행 방지 by Claude */
        return;
      }
      coordBackfillRunningRef.current = true;

      const sleep = (ms: number) =>
        new Promise<void>((resolve) => setTimeout(resolve, ms));

      void (async () => {
        let errorStreak = 0;
        let batchCount = 0;
        let exhaustedRange = "";
        try {
          while (!backgroundMetadataSyncCancelledRef.current) {
            if (requestInFlightRef.current || recentHomeInteraction()) {
              await sleep(COORD_BACKFILL_BUSY_RETRY_MS);
              continue;
            }
            let assetIds: string[] = [];
            try {
              const range = activePlaceRange(filterRef.current);
              const rangeKey = JSON.stringify(range);
              if (rangeKey !== exhaustedRange) {
                assetIds = await getPhotosMissingCoords(
                  COORD_BACKFILL_BATCH,
                  range,
                );
                if (!assetIds.length) exhaustedRange = rangeKey;
              }
              if (!assetIds.length)
                assetIds = await getPhotosMissingCoords(COORD_BACKFILL_BATCH);
            } catch (err) {
              errorStreak += 1;
              console.log("coord backfill query error:", err);
              if (errorStreak >= COORD_BACKFILL_MAX_ERROR_STREAK) break;
              await sleep(COORD_BACKFILL_IDLE_DELAY_MS);
              continue;
            }
            if (assetIds.length === 0) break;
            const { resolved, noLocation, errored } = await readCoordinateBatch(
              assetIds,
              () =>
                backgroundMetadataSyncCancelledRef.current ||
                requestInFlightRef.current ||
                recentHomeInteraction(),
            );

            if (backgroundMetadataSyncCancelledRef.current) break;

            const writes = [
              ...resolved,
              /* GPS 없음이 확인된 사진은 0/0으로 표시(= 조회 완료) — 재조회 대상에서 제외 by Claude */
              ...noLocation.map(({ assetId, cameraExif }) => ({
                assetId,
                latitude: 0,
                longitude: 0,
                cameraExif,
              })),
            ];
            if (writes.length > 0) {
              try {
                await updatePhotoCoordinatesByAssetIds(writes);
                /* 2026.11.15 Photos/Others 판별이 바뀌었으므로 세그먼트 캐시 비움 by yen */
                invalidateMediaKindCache();
                errorStreak = 0;
                /* 2026.11.11 읽은 좌표는 바로 오프라인 국가/도시(lib/geo)로 변환해 저장 — 전체 GPS가 끝날 때까지
                   위치 목록이 비어 있지 않도록 최신 사진부터 국가가 채워짐 by yen */
                if (resolved.length > 0) {
                  await updatePhotoPlacesByAssetIds(
                    resolved.map(resolveIndexedPlace),
                  );
                }
              } catch (err) {
                errorStreak += 1;
                console.log("coord backfill write error:", err);
                if (errorStreak >= COORD_BACKFILL_MAX_ERROR_STREAK) break;
              }
            } else if (errored.length === assetIds.length) {
              /* 배치 전체가 오류면 일시적 장애로 보고 스트릭 종료 조건 적용 by Claude */
              errorStreak += 1;
              if (errorStreak >= COORD_BACKFILL_MAX_ERROR_STREAK) break;
            }

            batchCount += 1;
            /* 2026.10.12 COUNT 2건을 매 배치마다 돌리지 않도록 10배치마다 예상치 갱신 by Claude */
            if (batchCount % 10 === 0) {
              void refreshSearchWorkEstimate(filterRef.current);
            }
            // Publish newly resolved places without waiting for the entire GPS pass.
            if (resolved.length > 0 || batchCount % 5 === 0) {
              refreshDbPlaceOptionsRef.current();
            }
            await sleep(COORD_BACKFILL_IDLE_DELAY_MS);
          }
        } finally {
          coordBackfillRunningRef.current = false;
          /* 2026.11.15 판별 중 캐시하지 않던 Photos/Others 조합을 이제 정확한 결과로 다시 표시 by yen */
          /* Photos+Others를 같이 고른 경우엔 결과가 바뀌지 않으므로 새로 고치지 않음(스크롤 위치 유지) */
          if (
            !backgroundMetadataSyncCancelledRef.current &&
            batchCount > 0 &&
            distinguishesPhotosAndOthers(filterRef.current)
          ) {
            refreshMediaKindAfterIndexRef.current(true);
          }
          if (!backgroundMetadataSyncCancelledRef.current) {
            /* 완료 시점의 잔여 작업량을 한 번 더 반영 by Claude */
            void refreshSearchWorkEstimate(filterRef.current);
            onDone();
          }
        }
      })();
    },
    /* 2026.11.15 캐시 무효화 추가 by yen */
    [
      coordBackfillRunningRef,
      requestInFlightRef,
      filterRef,
      refreshDbPlaceOptionsRef,
      refreshMediaKindAfterIndexRef,
      invalidateMediaKindCache,
      recentHomeInteraction,
      refreshSearchWorkEstimate,
    ],
  );

  /* 2026.10.18 장소(국가코드/도시) 보강 루프 — 전부 로컬 연산(폴리곤 레이캐스트 + 도시 그리드 +
     지오코드 캐시 배치 읽기)이라 네이티브/네트워크 호출이 없음. 이 값이 채워져야 위치 필터가
     SQL로 처리됨 by Claude */

  const startPlaceBackfill = useCallback(
    (onDone: () => void) => {
      if (placeBackfillRunningRef.current) return;
      placeBackfillRunningRef.current = true;

      const sleep = (ms: number) =>
        new Promise<void>((resolve) => setTimeout(resolve, ms));

      void (async () => {
        let errorStreak = 0;
        try {
          while (!backgroundMetadataSyncCancelledRef.current) {
            if (
              activePlaceJob.current ||
              requestInFlightRef.current ||
              recentHomeInteraction()
            ) {
              await sleep(PLACE_BACKFILL_BUSY_RETRY_MS);
              continue;
            }
            let pending: Awaited<ReturnType<typeof getPhotosMissingPlace>>;
            try {
              pending = await getPhotosMissingPlace(PLACE_BACKFILL_BATCH);
            } catch (err) {
              errorStreak += 1;
              console.log("place backfill query error:", err);
              if (errorStreak >= PLACE_BACKFILL_MAX_ERROR_STREAK) break;
              await sleep(PLACE_BACKFILL_IDLE_DELAY_MS);
              continue;
            }
            if (pending.length === 0) break;
            if (backgroundMetadataSyncCancelledRef.current) break;
            if (
              activePlaceJob.current ||
              requestInFlightRef.current ||
              recentHomeInteraction()
            )
              continue;

            /* 2026.10.19 좌표 → 국가코드/도시를 모두 오프라인 데이터로만 채운다
             (지오코드 캐시 조회 제거 — 정밀/근사 이름이 섞이지 않게 함) by Claude */
            const writes = pending.map(resolveIndexedPlace);

            try {
              await updatePhotoPlacesByAssetIds(writes);
              errorStreak = 0;
            } catch (err) {
              errorStreak += 1;
              console.log("place backfill write error:", err);
              if (errorStreak >= PLACE_BACKFILL_MAX_ERROR_STREAK) break;
            }

            await sleep(PLACE_BACKFILL_IDLE_DELAY_MS);
          }
        } finally {
          placeBackfillRunningRef.current = false;
          if (!backgroundMetadataSyncCancelledRef.current) onDone();
        }
      })();
    },
    [
      recentHomeInteraction,
      placeBackfillRunningRef,
      activePlaceJob,
      requestInFlightRef,
    ],
  );

  /* 2026.09.02 첫 페인트 이후 사진 메타데이터 인덱스를 백그라운드에서 완성하는 폴라이트 드레인 루프.
     a42ee9a에서 제거된 상시 동기화의 스케줄링 재설계: 초기 로드 완료 후 시작, 사용자 요청 진행 중에는 양보,
     첫 패스는 위치 보강 없이 타임스탬프만 인덱싱 by Claude */
  const backgroundMetadataSyncStartedRef = useRef(false);
  const backgroundMetadataSyncCancelledRef = useRef(false);
  /* 2026.10.04 라이브러리 변경 nudge로 완료된 루프를 재가동하기 위한 활성/재실행 플래그 by Claude */
  const backgroundMetadataSyncActiveRef = useRef(false);
  const backgroundMetadataSyncRerunRef = useRef(false);
  const runMetadataSyncLoopRef = useRef<() => void>(() => {});

  const runMetadataSyncLoop = useCallback(() => {
    if (backgroundMetadataSyncCancelledRef.current) return;
    if (backgroundMetadataSyncActiveRef.current) {
      /* 2026.10.04 이미 도는 중이면 종료 후 한 번 더 돌도록 예약만 하고 반환 by Claude */
      backgroundMetadataSyncRerunRef.current = true;
      return;
    }
    backgroundMetadataSyncActiveRef.current = true;

    const sleep = (ms: number) =>
      new Promise<void>((resolve) => setTimeout(resolve, ms));

    void (async () => {
      try {
        await sleep(BACKGROUND_SYNC_INITIAL_DELAY_MS);
        let errorStreak = 0;
        /* 2026.11.08 인덱싱이 실제로 끝났을 때만 목록 새로 고침 by yen */
        let indexCompleted = false;
        while (!backgroundMetadataSyncCancelledRef.current) {
          /* 2026.09.02 사용자 요청이 진행 중이면 동기화를 양보해 6월 장애(초기 로드 경합) 재발을 방지 by Claude */
          /* 2026.10.18 썸네일이 그려지는 중에도 양보 — 사진 API 경합으로 첫 화면이 밀리는 것을 방지 by Claude */
          if (
            requestInFlightRef.current ||
            foregroundBusyRef.current ||
            recentHomeInteraction()
          ) {
            await sleep(BACKGROUND_SYNC_BUSY_RETRY_MS);
            continue;
          }
          try {
            await syncPhotoMetadataInBackground({
              /* 2026.10.18 호출당 3페이지(900장)는 양보 지점이 너무 드물어 사용자 입력이 뒤에 밀림 —
                 1페이지로 줄여 pause 체크 빈도를 3배로 by Claude */
              maxPages: 1,
              enrichLocation: false,
            });
            /* 2026.11.15 새로 들어온/바뀐 사진이 세그먼트 캐시에 빠지지 않도록 비움 by yen */
            invalidateMediaKindCache();
            errorStreak = 0;
          } catch (err) {
            errorStreak += 1;
            console.log("background metadata sync error:", err);
            if (errorStreak >= BACKGROUND_SYNC_MAX_ERROR_STREAK) break;
            await sleep(BACKGROUND_SYNC_ERROR_RETRY_MS);
            continue;
          }
          const syncState = await getPhotoSyncState();
          if (!syncState.hasNextPage) {
            indexCompleted = true;
            break;
          }
          await sleep(BACKGROUND_SYNC_IDLE_DELAY_MS);
        }
        if (indexCompleted && !backgroundMetadataSyncCancelledRef.current) {
          refreshMediaKindAfterIndexRef.current();
          refreshDbPlaceOptionsRef.current();
        }
      } finally {
        backgroundMetadataSyncActiveRef.current = false;
      }

      if (backgroundMetadataSyncCancelledRef.current) return;

      /* 2026.10.04 루프 진행 중 라이브러리 변경 nudge가 있었으면 한 번 더 패스 — 건수가 같으면 count-skip으로 저비용 종료 by Claude */
      if (backgroundMetadataSyncRerunRef.current) {
        backgroundMetadataSyncRerunRef.current = false;
        runMetadataSyncLoopRef.current();
        return;
      }

      /* 2026.10.12 메타데이터 패스 → 좌표 back-fill → 장소 보강 순으로 직렬 실행
         (백그라운드 루프가 서로 겹치지 않게 유지) by Claude */
      startCoordBackfill(() => {
        if (backgroundMetadataSyncCancelledRef.current) return;
        startPlaceBackfill(() => {
          if (backgroundMetadataSyncCancelledRef.current) return;
          /* 2026.10.19 지오코드 큐/워커는 사용하지 않는다(도시는 오프라인 테이블).
             장소 보강이 끝나면 화면 라벨과 위치 목록만 갱신하고 백그라운드 작업 종료 by Claude */
          void followUpVisibleLocations();
          void refreshDbPlaceOptions();
          const effective = withLocationIgnoredForScreenshots(
            filterRef.current,
          );
          if (effective.countries.length > 0 || effective.cities.length > 0) {
            refreshMediaKindAfterIndexRef.current(true);
          }
        });
      });
    })();
  }, [
    /* 2026.11.15 캐시 무효화 추가 by yen */
    invalidateMediaKindCache,
    recentHomeInteraction,
    filterRef,
    foregroundBusyRef,
    requestInFlightRef,
    refreshMediaKindAfterIndexRef,
    refreshDbPlaceOptionsRef,
    startCoordBackfill,
    startPlaceBackfill,
    followUpVisibleLocations,
    refreshDbPlaceOptions,
  ]);

  useEffect(() => {
    runMetadataSyncLoopRef.current = runMetadataSyncLoop;
  }, [runMetadataSyncLoop]);

  const startBackgroundMetadataSync = useCallback(() => {
    if (backgroundMetadataSyncStartedRef.current) return;
    backgroundMetadataSyncStartedRef.current = true;
    runMetadataSyncLoop();
  }, [runMetadataSyncLoop]);

  useEffect(() => {
    if (!didInitialLoad || hasPhotoAccess !== true) return;
    startBackgroundMetadataSync();
    void refreshSearchWorkEstimate(filterRef.current);
    void resolveFirstPageCities();
    void refreshDbPlaceOptions();
  }, [
    filterRef,
    didInitialLoad,
    hasPhotoAccess,
    startBackgroundMetadataSync,
    refreshSearchWorkEstimate,
    resolveFirstPageCities,
    refreshDbPlaceOptions,
  ]);

  useEffect(() => {
    /* 2026.09.02 초기 로드가 지연/중단돼도 인덱싱이 시작되도록 10초 후 fallback 시작을 보장 by Claude */
    if (hasPhotoAccess !== true) return;
    const timer = setTimeout(() => {
      startBackgroundMetadataSync();
    }, BACKGROUND_SYNC_FALLBACK_START_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [hasPhotoAccess, startBackgroundMetadataSync]);

  useEffect(() => {
    /* 2026.09.02 취소 플래그는 언마운트 시에만 설정 — 의존성 변화로 cleanup이 재실행되며
       백그라운드 루프가 영구 중단되는 문제 방지(빈 deps 필수) by Claude */
    return () => {
      backgroundMetadataSyncCancelledRef.current = true;
    };
  }, []);

  useEffect(() => {
    /* 2026.10.04 촬영/삭제 등 라이브러리 변경을 감지해 재검증 패스를 nudge — 새 사진/삭제가
       다음 앱 재시작까지 반영되지 않던 공백을 해소 by Claude */
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    let subscription: { remove: () => void } | null = null;
    try {
      subscription = MediaLibrary.addListener(() => {
        if (debounceTimer) clearTimeout(debounceTimer);
        debounceTimer = setTimeout(() => {
          if (backgroundMetadataSyncCancelledRef.current) return;
          if (AppState.currentState !== "active") return;
          /* 초기 로드 이전이면 기존 시작 경로(didInitialLoad/10초 fallback)에 맡김 */
          if (!backgroundMetadataSyncStartedRef.current) return;
          runMetadataSyncLoopRef.current();
        }, MEDIA_LIBRARY_CHANGE_DEBOUNCE_MS);
      });
    } catch (err) {
      console.log("media library change listener error:", err);
    }
    return () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      subscription?.remove();
    };
  }, []);

  useEffect(() => {
    /* 2026.10.04 앱 복귀 시 기기 시간대 변경(여행/DST)을 감지해 재검증 패스를 nudge —
       동기화 시작 시 ensureTakenMinutesMatchTimeZone이 taken_minute를 일괄 재계산함 by Claude */
    let lastTimeZone: string | null = null;
    try {
      lastTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone ?? null;
    } catch {}
    const subscription = AppState.addEventListener("change", (state) => {
      if (state !== "active") return;
      try {
        const timeZone =
          Intl.DateTimeFormat().resolvedOptions().timeZone ?? null;
        if (
          timeZone &&
          lastTimeZone &&
          timeZone !== lastTimeZone &&
          !backgroundMetadataSyncCancelledRef.current &&
          backgroundMetadataSyncStartedRef.current
        ) {
          runMetadataSyncLoopRef.current();
        }
        if (timeZone) lastTimeZone = timeZone;
      } catch {}
    });
    return () => subscription.remove();
  }, []);
}
