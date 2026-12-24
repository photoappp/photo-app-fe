import { useCallback, useRef, type RefObject } from "react";
import type { Photo } from "@/types/Photo";
import { type FilterState, dayStartMs, dayEndNextMs } from "@/lib/photoFilters";
import {
  type PhotoPageCursor,
  ALL_MEDIA_KINDS,
  isAllMediaKinds,
  countPhotoMetadataByDateTime,
  queryPhotoMetadataByDateTime,
} from "@/lib/db/photoMetadataDb";
import { mapDbRowsToPhotos } from "@/lib/services/photoAssetPages";
import { sortPhotosForDisplay, dedupePhotosByUri } from "@/lib/photoList";

export function usePhotoCoverage(
  photosAllRef: RefObject<Photo[]>,
  matchingFilterKey: (filter: FilterState) => string,
) {
  type DateTimeCoverageEntry = {
    dateStartMs: number;
    dateEndNextMs: number;
    timeStart: number;
    timeEnd: number;
    photos: Photo[];
    fullyLoaded: boolean;
    updatedAt: number;
  };
  const lastLoadedBaseFilterRef = useRef<FilterState | null>(null);
  const lastLoadedBaseFullyLoadedRef = useRef(false);
  const loadedDateTimeCoverageRef = useRef<DateTimeCoverageEntry[]>([]);
  const buildBaseDateTimeFilter = useCallback(
    (currentFilter: FilterState): FilterState => ({
      dateStart: new Date(currentFilter.dateStart),
      dateEnd: new Date(currentFilter.dateEnd),
      timeStart: currentFilter.timeStart,
      timeEnd: currentFilter.timeEnd,
      countries: [],
      cities: [],
      /* 2026.11.04 기준 범위는 사진/스크린샷 구분 없이 적재하고 표시 단계에서 거름 by yen */
      mediaKinds: [...ALL_MEDIA_KINDS],
    }),
    [],
  );
  const isDateTimeCoverageTimeCompatible = useCallback(
    (
      coverageFilter: Pick<FilterState, "timeStart" | "timeEnd">,
      currentFilter: FilterState,
    ) =>
      (coverageFilter.timeStart === 0 && coverageFilter.timeEnd === 1439) ||
      (coverageFilter.timeStart === currentFilter.timeStart &&
        coverageFilter.timeEnd === currentFilter.timeEnd),
    [],
  );
  const mergeDateTimeCoverageEntries = useCallback(
    (entries: DateTimeCoverageEntry[]) => {
      const dedupedAndSorted = entries
        .filter(
          (entry) =>
            entry.fullyLoaded &&
            Number.isFinite(entry.dateStartMs) &&
            Number.isFinite(entry.dateEndNextMs) &&
            entry.dateStartMs < entry.dateEndNextMs,
        )
        .sort((a, b) => {
          if (a.timeStart !== b.timeStart) return a.timeStart - b.timeStart;
          if (a.timeEnd !== b.timeEnd) return a.timeEnd - b.timeEnd;
          if (a.dateStartMs !== b.dateStartMs)
            return a.dateStartMs - b.dateStartMs;
          return a.dateEndNextMs - b.dateEndNextMs;
        });

      const merged: DateTimeCoverageEntry[] = [];

      for (const entry of dedupedAndSorted) {
        const current = merged[merged.length - 1];
        if (
          current &&
          current.timeStart === entry.timeStart &&
          current.timeEnd === entry.timeEnd &&
          current.dateEndNextMs >= entry.dateStartMs
        ) {
          current.dateStartMs = Math.min(
            current.dateStartMs,
            entry.dateStartMs,
          );
          current.dateEndNextMs = Math.max(
            current.dateEndNextMs,
            entry.dateEndNextMs,
          );
          current.photos = sortPhotosForDisplay(
            dedupePhotosByUri([...current.photos, ...entry.photos]),
          );
          current.updatedAt = Math.max(current.updatedAt, entry.updatedAt);
          continue;
        }

        merged.push({ ...entry });
      }

      return merged;
    },
    [],
  );
  const cloneBaseFilterState = useCallback(
    (currentFilter: FilterState) => buildBaseDateTimeFilter(currentFilter),
    [buildBaseDateTimeFilter],
  );
  const markLoadedBaseRange = useCallback(
    (currentFilter: FilterState, fullyLoaded: boolean) => {
      /* 2026.10.19 장소 필터가 걸린 결과는 그 날짜 범위의 '전부'가 아니다. 그대로 커버리지로
         기록하면 이후 같은 날짜 범위를 메모리에서 재사용할 때(인덱스 미완성 구간에서만 쓰는 경로)
         장소로 걸러진 일부가 전체인 것처럼 쓰인다 by Claude */
      /* 2026.11.08 Photos/Screenshots만 읽은 결과도 그 범위의 '전부'가 아니므로 같은 이유로 기록하지 않음 by yen */
      if (
        currentFilter.noLocations ||
        currentFilter.countries.length > 0 ||
        currentFilter.cities.length > 0 ||
        !isAllMediaKinds(currentFilter.mediaKinds) ||
        currentFilter.timeStart > currentFilter.timeEnd
      ) {
        lastLoadedBaseFilterRef.current = null;
        lastLoadedBaseFullyLoadedRef.current = false;
        return;
      }
      lastLoadedBaseFilterRef.current = cloneBaseFilterState(currentFilter);
      lastLoadedBaseFullyLoadedRef.current = fullyLoaded;
      if (fullyLoaded) {
        const nextCoverage: DateTimeCoverageEntry = {
          dateStartMs: dayStartMs(currentFilter.dateStart),
          dateEndNextMs: dayEndNextMs(currentFilter.dateEnd),
          timeStart: currentFilter.timeStart,
          timeEnd: currentFilter.timeEnd,
          photos: sortPhotosForDisplay(dedupePhotosByUri(photosAllRef.current)),
          fullyLoaded,
          updatedAt: Date.now(),
        };

        loadedDateTimeCoverageRef.current = mergeDateTimeCoverageEntries([
          ...loadedDateTimeCoverageRef.current,
          nextCoverage,
        ]);
      }
    },
    [cloneBaseFilterState, mergeDateTimeCoverageEntries, photosAllRef],
  );

  const loadAllPhotosFromDbForDateTime = useCallback(
    async (currentFilter: FilterState) => {
      const baseFilter = buildBaseDateTimeFilter(currentFilter);
      const totalCount = await countPhotoMetadataByDateTime({
        dateStartMs: dayStartMs(baseFilter.dateStart),
        dateEndNextMs: dayEndNextMs(baseFilter.dateEnd),
        timeStart: baseFilter.timeStart,
        timeEnd: baseFilter.timeEnd,
      });

      if (totalCount <= 0) {
        return {
          photos: [] as Photo[],
          totalCount: 0,
          isCacheHit: false,
        };
      }

      const rows = await queryPhotoMetadataByDateTime({
        dateStartMs: dayStartMs(baseFilter.dateStart),
        dateEndNextMs: dayEndNextMs(baseFilter.dateEnd),
        timeStart: baseFilter.timeStart,
        timeEnd: baseFilter.timeEnd,
        limit: totalCount,
      });

      return {
        photos: sortPhotosForDisplay(
          dedupePhotosByUri(mapDbRowsToPhotos(rows)),
        ),
        totalCount,
        isCacheHit: rows.length > 0,
      };
    },
    [buildBaseDateTimeFilter],
  );

  const scrollPage = useRef<{
    filter: FilterState;
    db: boolean;
    cursor: PhotoPageCursor | string | null;
    key: string;
  } | null>(null);
  const pageKeyFor = useCallback(
    (
      current: FilterState,
      paging: { enabled: boolean; after: PhotoPageCursor | null },
      endCursor: string | null,
    ) => {
      const cursor = paging.enabled ? paging.after : endCursor;

      const cached = scrollPage.current;
      if (
        !cached ||
        cached.filter !== current ||
        cached.db !== paging.enabled ||
        cached.cursor !== cursor
      ) {
        scrollPage.current = {
          filter: current,
          db: paging.enabled,
          cursor,
          key: JSON.stringify([
            matchingFilterKey(current),
            paging.enabled ? "db" : "library",
            cursor,
          ]),
        };
      }
      return scrollPage.current!.key;
    },
    [matchingFilterKey],
  );
  return {
    lastLoadedBaseFilterRef,
    lastLoadedBaseFullyLoadedRef,
    loadedDateTimeCoverageRef,
    buildBaseDateTimeFilter,
    isDateTimeCoverageTimeCompatible,
    markLoadedBaseRange,
    loadAllPhotosFromDbForDateTime,
    pageKeyFor,
  };
}
