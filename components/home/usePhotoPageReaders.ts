import { useCallback } from "react";
import type { TranslationKey } from "@/constants/Translations";
import type { Photo } from "@/types/Photo";
import {
  isAllMediaKinds,
  type PhotoPageCursor,
} from "@/lib/db/photoMetadataDb";
import {
  type FilterState,
  dayStartMs,
  dayEndNextMs,
  matchesDateTimeFilter,
  shouldUseGeocoding,
} from "@/lib/photoFilters";
import {
  fetchAssetsPage,
  hydrateAssetsToPhotos,
} from "@/lib/services/photoAssetPages";
import { recordPerfMetric } from "@/lib/services/perfMetrics";
import { sortPhotosForDisplay, dedupePhotosByUri } from "@/lib/photoList";
type Paging = { enabled: boolean; after: PhotoPageCursor | null };
type DbPage = {
  usedDb: boolean;
  photos: Photo[];
  dbHasMore: boolean;
  isIndexComplete: boolean;
  totalCount: number;
  matchingTotalCount: number | null;
  nextAfter: PhotoPageCursor | null;
};
export function usePhotoPageReaders(
  readDb: (
    filter: FilterState,
    count: number,
    after: PhotoPageCursor | null,
  ) => Promise<DbPage>,
  imagesWithLocation: (photos: Photo[]) => Promise<Photo[]>,
  showLocationSearchPhaseText: (phase: TranslationKey) => Promise<void>,
  locationSearchPhaseLabels: { target: TranslationKey; enrich: TranslationKey },
) {
  /** 목표 개수 확보까지 반복 fetch 처리 */
  const collectPhotosForTarget = useCallback(
    async ({
      currentFilter,
      targetCount,
      startCursor = null,
      mode,
      assertCurrent,
    }: {
      assertCurrent?: () => void;
      currentFilter: FilterState;
      targetCount: number;
      startCursor?: string | null;
      mode: "initial" | "background" | "append" | "filter-reset";
    }) => {
      await showLocationSearchPhaseText(locationSearchPhaseLabels.target);
      /* 2026.04.22 MediaLibrary 기반 수집 경로의 전체 지연을 계측해 DB 경로 대비 잔여 병목을 비교하기 위해 타이머를 추가 by June */
      const collectStartedAt = Date.now();
      const pageStartedAt = Date.now();
      assertCurrent?.();
      const result = await fetchAssetsPage({
        after: startCursor,
        first: targetCount,
        createdAfter: dayStartMs(currentFilter.dateStart),
        createdBefore: dayEndNextMs(currentFilter.dateEnd),
      });

      assertCurrent?.();
      const totalCount = result.totalCount ?? 0;
      const assets = result.assets ?? [];
      const dateTimeMatched = assets.filter((asset) =>
        matchesDateTimeFilter(asset, currentFilter),
      );

      /* 2026.05.26 위치 필터가 활성일 때만 Android에서 per-asset location 보강을 활성화 — 그래야
       Android에서 country/city 필터링이 실제로 동작 by yen */
      const needsLocation = shouldUseGeocoding(currentFilter);
      await showLocationSearchPhaseText(locationSearchPhaseLabels.enrich);
      assertCurrent?.();
      let photosChunk = await hydrateAssetsToPhotos(dateTimeMatched, {
        enrichLocationOnAndroid: needsLocation,
      });

      assertCurrent?.();
      if (needsLocation) {
        photosChunk = await imagesWithLocation(photosChunk);
      }

      /* 2026.04.22 페이지 처리 시간을 모드/누적건수와 함께 기록해 append/background 튜닝 근거를 확보하기 위해 계측을 추가 by June */
      recordPerfMetric("home.collect_page.ms", Date.now() - pageStartedAt, {
        context: {
          mode,
          pageCount: 1,
          collected: photosChunk.length,
          totalCount,
        },
        logEvery: 3,
      });

      /* 2026.04.22 수집 루프 전체 시간을 기록해 날짜 범위별 체감 지연과의 상관관계를 추적하기 위해 계측을 추가 by June */
      recordPerfMetric("home.collect_total.ms", Date.now() - collectStartedAt, {
        context: {
          mode,
          pageCount: 1,
          collected: photosChunk.length,
          targetCount,
        },
        logEvery: 2,
      });

      return {
        photos: photosChunk,
        endCursor: result.endCursor ?? null,
        hasNextPage: result.hasNextPage,
        totalCount,
      };
    },
    [
      imagesWithLocation,
      locationSearchPhaseLabels.enrich,
      locationSearchPhaseLabels.target,
      showLocationSearchPhaseText,
    ],
  );

  const readInitialPage = useCallback(
    async (currentFilter: FilterState, targetCount: number) => {
      const initialDbResult = await readDb(currentFilter, targetCount, null);
      if (
        initialDbResult.usedDb &&
        (initialDbResult.photos.length > 0 ||
          (initialDbResult.isIndexComplete &&
            !isAllMediaKinds(currentFilter.mediaKinds)) ||
          (currentFilter.noLocations &&
            currentFilter.mediaKinds.includes("photos")))
      ) {
        return {
          source: "db" as const,
          initialDbResult,
          initialBase: initialDbResult.photos.slice(0, targetCount),
          nextCursor: null,
          nextHasPage:
            initialDbResult.dbHasMore || !initialDbResult.isIndexComplete,
          paging: { enabled: true, after: initialDbResult.nextAfter },
          targetTotal:
            initialDbResult.totalCount > 0 ? initialDbResult.totalCount : null,
        };
      }
      const result = await collectPhotosForTarget({
        currentFilter,
        targetCount,
        startCursor: null,
        mode: "initial",
      });
      return {
        source: "medialibrary" as const,
        initialDbResult,
        initialBase: sortPhotosForDisplay(
          dedupePhotosByUri(result.photos),
        ).slice(0, targetCount),
        nextCursor: result.endCursor ?? null,
        nextHasPage: result.hasNextPage,
        paging: { enabled: false, after: null },
        targetTotal: result.totalCount > 0 ? result.totalCount : null,
      };
    },
    [readDb, collectPhotosForTarget],
  );
  const readAdditionalPage = useCallback(
    async (
      currentFilter: FilterState,
      targetCount: number,
      paging: Paging,
      endCursor: string | null,
      mode: "background" | "append",
      isCurrent: () => boolean,
    ) => {
      if (paging.enabled) {
        const result = await readDb(currentFilter, targetCount, paging.after);
        if (!isCurrent()) return { source: "db" as const, done: true as const };
        if (result.usedDb)
          return {
            done: false as const,
            source: "db" as const,
            dbMatchingTotal: result.matchingTotalCount,
            fetchedPhotos: result.photos,
            nextCursor: endCursor,
            nextHasPage: result.dbHasMore || !result.isIndexComplete,
            paging: { enabled: true, after: result.nextAfter ?? paging.after },
            targetTotal: result.totalCount > 0 ? result.totalCount : null,
          };
        if (result.isIndexComplete)
          return { source: "db" as const, done: true as const };
      }
      const result = await collectPhotosForTarget({
        currentFilter,
        targetCount,
        startCursor: endCursor,
        mode,
      });
      return {
        done: false as const,
        source: "medialibrary" as const,
        dbMatchingTotal: null,
        fetchedPhotos: result.photos,
        nextCursor: result.endCursor,
        nextHasPage: result.hasNextPage,
        paging: { enabled: false, after: null },
        targetTotal: result.totalCount > 0 ? result.totalCount : null,
      };
    },
    [readDb, collectPhotosForTarget],
  );
  return { collectPhotosForTarget, readInitialPage, readAdditionalPage };
}
