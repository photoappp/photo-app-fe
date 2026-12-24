import AsyncStorage from "@react-native-async-storage/async-storage";
import { format } from "date-fns/format";
import { parseISO } from "date-fns/parseISO";
import type { TranslationKey } from "@/constants/Translations";
import { ALL_MEDIA_KINDS } from "@/lib/db/photoMetadataDb";
import {
  countryCodeForDisplayName,
  countryDisplayName,
} from "@/lib/geo/countryNames";
import { describePlaceChoice } from "@/lib/locationSelection";
import type { FilterState } from "@/lib/photoFilters";

const key = "picqly.homeFilters.v1";
type Translate = (key: TranslationKey) => string;
const localDay = (date: Date) => format(date, "yyyy-MM-dd");
const minute = (n: number) => Number.isInteger(n) && n >= 0 && n < 1440;

// Serialize only committed selections. A later tap must win even on slow storage.
let pending = Promise.resolve();
export function saveHomeFilters(filter: FilterState, t: Translate) {
  const {
    dateStart,
    dateEnd,
    timeStart,
    timeEnd,
    mediaKinds,
    countries,
    cities,
    noLocations,
  } = filter;
  const value = JSON.stringify({
    dateStart: localDay(dateStart),
    dateEnd: localDay(dateEnd),
    timeStart,
    timeEnd,
    mediaKinds,
    countries: countries.map((name) =>
      name === t("othersNoLocation")
        ? null
        : { code: countryCodeForDisplayName(name), name },
    ),
    cities,
    cityMemory: filter.cityMemory?.map(([name, selected]) => ({
      name,
      code: countryCodeForDisplayName(name),
      selected,
    })),
    noLocations: !!noLocations,
    citiesCleared: !!filter.citiesCleared,
  });
  pending = pending
    .then(() => AsyncStorage.setItem(key, value))
    .catch((error) => console.warn("Could not save home filters", error));
  return pending;
}

export async function readHomeFilters(
  t: Translate,
): Promise<FilterState | null> {
  await pending;
  const raw = await AsyncStorage.getItem(key);
  if (raw === null) return null;
  const data = JSON.parse(raw);
  const { mediaKinds, timeStart, timeEnd, cities, noLocations } = data;
  const citiesCleared = data.citiesCleared ?? false;
  const dateStart = parseISO(data.dateStart);
  const dateEnd = parseISO(data.dateEnd);
  if (
    localDay(dateStart) !== data.dateStart ||
    localDay(dateEnd) !== data.dateEnd ||
    dateStart > dateEnd ||
    !minute(timeStart) ||
    !minute(timeEnd) ||
    !Array.isArray(mediaKinds) ||
    !mediaKinds.length ||
    !mediaKinds.every((kind) => ALL_MEDIA_KINDS.includes(kind)) ||
    new Set(mediaKinds).size !== mediaKinds.length ||
    !Array.isArray(data.countries) ||
    !Array.isArray(cities) ||
    !cities.every((city) => typeof city === "string" && city.length) ||
    typeof noLocations !== "boolean" ||
    typeof citiesCleared !== "boolean" ||
    (citiesCleared && !noLocations) ||
    (noLocations &&
      ((!citiesCleared && data.countries.length) || cities.length))
  )
    throw new Error("Invalid saved home filters");

  const countries = data.countries.map(
    (entry: { code: string | null; name: string } | null) => {
      if (entry === null) return t("othersNoLocation");
      if (
        typeof entry.name !== "string" ||
        !entry.name ||
        (entry.code !== null && typeof entry.code !== "string")
      )
        throw new Error("Invalid saved country");
      return entry.code
        ? (countryDisplayName(entry.code) ?? entry.name)
        : entry.name;
    },
  );
  const cityMemory: NonNullable<FilterState["cityMemory"]> = [];
  if (data.cityMemory !== undefined) {
    if (!Array.isArray(data.cityMemory)) throw new Error("Invalid city memory");
    for (const entry of data.cityMemory) {
      if (
        typeof entry?.name !== "string" ||
        !entry.name ||
        (entry.code !== null && typeof entry.code !== "string") ||
        (entry.selected !== null &&
          (!Array.isArray(entry.selected) ||
            !entry.selected.every(
              (city: unknown) => typeof city === "string" && city.length,
            )))
      )
        throw new Error("Invalid saved city selection");
      cityMemory.push([
        entry.code
          ? (countryDisplayName(entry.code) ?? entry.name)
          : entry.name,
        entry.selected,
      ]);
    }
  }
  return {
    cityMemory,
    dateStart,
    dateEnd,
    timeStart,
    timeEnd,
    mediaKinds,
    countries,
    cities,
    noLocations,
    citiesCleared,
    locationLabel: noLocations
      ? ""
      : describePlaceChoice({ countries, cities }, t),
  };
}
