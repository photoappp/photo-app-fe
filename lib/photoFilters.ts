import type * as MediaLibrary from "expo-media-library";
import type { Photo } from "@/types/Photo";
import type { MediaKind } from "@/lib/db/photoMetadataDb";
import { getOvernightDateBounds } from "./photoDateTime";
export type DateTimeFilterState = {
  dateStart: Date;
  dateEnd: Date;
  timeStart: number;
  timeEnd: number;
};

export type LocationFilterState = {
  countries: string[];
  cities: string[];
  // Only hidden countries. null means all cities, [] means none.
  cityMemory?: [string, string[] | null][];
  locationLabel?: string;
  noLocations?: boolean;
  // Preserve the country column when No Locations came from clearing cities.
  citiesCleared?: boolean;
};
/* 2026.11.04 사진/스크린샷 세그먼트 선택값 추가 by yen */
/* 2026.11.15 다중 선택 목록으로 변경(셋 다 선택 = 기존 All) by yen */
export type FilterState = DateTimeFilterState &
  LocationFilterState & { mediaKinds: MediaKind[] };
/* 2026.11.04 스크린샷은 위치 정보가 없다고 보고 Screenshots 선택 중에는 위치 조건을 무시.
   상태의 선택값은 그대로 두어 All/Photos로 돌아가면 다시 적용된다 by yen */
/* 2026.11.15 Photos가 선택되지 않으면(Screenshots/Others만) 위치 조건 무시 — Others도 위치가 없음 by yen */
export const isLocationApplicableForMediaKinds = (
  kinds: readonly MediaKind[],
) => kinds.includes("photos");
export const withLocationIgnoredForScreenshots = (
  filter: FilterState,
): FilterState =>
  !isLocationApplicableForMediaKinds(filter.mediaKinds)
    ? { ...filter, countries: [], cities: [], noLocations: false }
    : filter;

export const distinguishesPhotosAndOthers = (filter: FilterState) =>
  filter.mediaKinds.includes("photos") !== filter.mediaKinds.includes("others");

export const countExhaustedMediaLibraryMatches = (
  filter: FilterState,
  hasNextPage: boolean,
  visibleCount: number,
) => {
  const effective = withLocationIgnoredForScreenshots(filter);
  return !hasNextPage &&
    !distinguishesPhotosAndOthers(effective) &&
    effective.countries.length === 0 &&
    effective.cities.length === 0
    ? visibleCount
    : null;
};
export const shouldUseGeocoding = (currentFilter: FilterState) => {
  /* 2026.11.04 Screenshots 선택 중에는 위치 조건 무시 by yen */
  const effectiveFilter = withLocationIgnoredForScreenshots(currentFilter);
  const hasLocationFilter =
    effectiveFilter.countries.length > 0 || effectiveFilter.cities.length > 0;
  /* 2026.04.22 위치 필터가 실제로 사용될 때만 geocoding을 수행해 append/background에서 불필요한 메모리/CPU 사용을 줄이기 위해 정책을 단순화 by June */
  return hasLocationFilter;
};

export const inTimeWindow = (
  tsMs: string | number | Date,
  timeStart: number,
  timeEnd: number,
) => {
  const local = new Date(tsMs);
  const mins = local.getHours() * 60 + local.getMinutes();
  return mins >= timeStart && mins <= timeEnd;
};

/** timestamp 추출 */
const getAssetTimestampMs = (asset: MediaLibrary.Asset) => {
  const created =
    asset.creationTime && asset.creationTime > 0 ? asset.creationTime : null;

  const modified =
    asset.modificationTime && asset.modificationTime > 0
      ? asset.modificationTime
      : null;

  return created ?? modified;
};

export const dayStartMs = (d: Date) =>
  new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0).getTime();
export const dayEndNextMs = (d: Date) =>
  new Date(
    d.getFullYear(),
    d.getMonth(),
    d.getDate() + 1,
    0,
    0,
    0,
    0,
  ).getTime();

export const placeOptionsKey = (
  filter: DateTimeFilterState,
  language: string,
) =>
  [
    language,
    dayStartMs(filter.dateStart),
    dayEndNextMs(filter.dateEnd),
    filter.timeStart,
    filter.timeEnd,
  ].join("|");

type PlaceOption = { country: string; city: string | null };
type PlaceIndex = {
  key: string;
  options: PlaceOption[];
  hasCountries: boolean;
};

export function hasIndexedCountriesFor(index: PlaceIndex, key: string) {
  return index.key === key && index.hasCountries;
}

export function updatePlaceOptions(
  previous: PlaceIndex,
  key: string,
  options: PlaceOption[],
  hasCountries: boolean,
) {
  // Preserve the open selector's draft when a background refresh finds the same rows.
  if (
    previous.key === key &&
    previous.hasCountries === hasCountries &&
    previous.options.length === options.length &&
    options.every(
      (row, i) =>
        row.country === previous.options[i].country &&
        row.city === previous.options[i].city,
    )
  )
    return previous;
  return { key, options, hasCountries };
}

export const matchesDateTimeFilter = (
  asset: MediaLibrary.Asset,
  currentFilter: FilterState,
) => {
  const tsMs = getAssetTimestampMs(asset);
  const { timeStart, timeEnd } = currentFilter;
  const isOvernight = timeStart > timeEnd;

  if (!tsMs) return !isOvernight;

  const dateStartMs = dayStartMs(currentFilter.dateStart);
  const dateEndNextMs = dayEndNextMs(currentFilter.dateEnd);
  if (tsMs < dateStartMs || tsMs >= dateEndNextMs) return false;
  if (!isOvernight) return inTimeWindow(tsMs, timeStart, timeEnd);

  const { firstMorningStartMs, lastEveningEndMs } = getOvernightDateBounds(
    dateStartMs,
    dateEndNextMs,
  );
  return (
    (tsMs < lastEveningEndMs && inTimeWindow(tsMs, timeStart, 1439)) ||
    (tsMs >= firstMorningStartMs && inTimeWindow(tsMs, 0, timeEnd))
  );
};
export const applyLocationFilter = (
  items: Photo[],
  currentFilter: FilterState,
  noLocationLabel: string,
  cityAliases: Record<string, string[]>,
) => {
  /* 2026.11.04 Screenshots 선택 중에는 위치 조건 무시 by yen */
  const { countries, cities, noLocations } =
    withLocationIgnoredForScreenshots(currentFilter);
  if (noLocations) return [];

  if (countries.length === 0 && cities.length === 0) {
    return items;
  }

  /* 2026.10.19 SQL(buildPlaceClause)과 동일한 의미로 맞춤:
         - '위치 정보 없음' 항목은 좌표가 없는 사진을 포함
         - 도시는 정밀/근사 어느 이름이든 선택 라벨(및 그 별칭)과 일치하면 매칭
         - 위치를 모르는 사진은 도시 필터를 통과하지 않음 by Claude */
  const wantsNoLocation = countries.includes(noLocationLabel);
  const selectedCountries = countries.filter(
    (name) => name !== noLocationLabel,
  );
  const expandedCities = new Set(
    cities.flatMap((label) => cityAliases[label] ?? [label]),
  );

  return items.filter((photo) => {
    const country = String(photo.country ?? "").trim();
    const hasLocation = !!photo.location;

    if (selectedCountries.length > 0 || wantsNoLocation) {
      const matchesCountry = selectedCountries.includes(country);
      const matchesNoLocation = wantsNoLocation && !hasLocation;
      if (!matchesCountry && !matchesNoLocation) return false;
      if (matchesNoLocation) return true;
    }

    if (expandedCities.size === 0) return true;
    const city = String(photo.city ?? "").trim();
    const approx = String(photo.cityApprox ?? "").trim();
    return (
      (!!city && expandedCities.has(city)) ||
      (!!approx && expandedCities.has(approx))
    );
  });
};
