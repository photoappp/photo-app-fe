import { differenceInCalendarDays } from "date-fns/differenceInCalendarDays";
import { useCallback, useMemo } from "react";
import { type FilterState, dayStartMs, dayEndNextMs } from "@/lib/photoFilters";
import {
  type MediaKind,
  ALL_MEDIA_KINDS,
  isAllMediaKinds,
} from "@/lib/db/photoMetadataDb";
/* 2026.11.15 선택 조합의 캐시 키 — 셋 다 선택이면 "all" by yen */
export const mediaKindsKey = (kinds: readonly MediaKind[]) =>
  isAllMediaKinds(kinds)
    ? "all"
    : ALL_MEDIA_KINDS.filter((kind) => kinds.includes(kind)).join("+");

export function useFilterKeys(filter: FilterState) {
  const mediaKindCacheSignature = useCallback(
    (f: FilterState) =>
      JSON.stringify([
        dayStartMs(f.dateStart),
        dayEndNextMs(f.dateEnd),
        f.timeStart,
        f.timeEnd,
        f.countries,
        f.cities,
        !!f.noLocations,
      ]),
    [],
  );
  const matchingFilterKey = useCallback(
    (f: FilterState) =>
      `${mediaKindCacheSignature(f)}|${mediaKindsKey(f.mediaKinds)}`,
    [mediaKindCacheSignature],
  );
  const buildDateTimeFilterSignature = useCallback(
    (currentFilter: FilterState) =>
      JSON.stringify({
        dateStart: currentFilter.dateStart.toISOString().slice(0, 10),
        dateEnd: currentFilter.dateEnd.toISOString().slice(0, 10),
        timeStart: currentFilter.timeStart,
        timeEnd: currentFilter.timeEnd,
      }),
    [],
  );

  const currentDateTimeFilterSignature = useMemo(
    () => buildDateTimeFilterSignature(filter),
    [buildDateTimeFilterSignature, filter],
  );
  const getDateRangeDayCountInclusive = useCallback(
    (currentFilter: FilterState) => {
      const days = differenceInCalendarDays(
        currentFilter.dateEnd,
        currentFilter.dateStart,
      );
      // For overnight filters, the final morning belongs to the previous day's search window.
      return days + (currentFilter.timeStart > currentFilter.timeEnd ? 0 : 1);
    },
    [],
  );

  const currentDateRangeDayCount = useMemo(
    () => getDateRangeDayCountInclusive(filter),
    [filter, getDateRangeDayCountInclusive],
  );
  return {
    mediaKindCacheSignature,
    matchingFilterKey,
    currentDateTimeFilterSignature,
    currentDateRangeDayCount,
  };
}
