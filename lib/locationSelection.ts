import type { LocationFilterState } from "./photoFilters";

export type PlaceChoice = Pick<LocationFilterState, "countries" | "cities">;
export type PlaceOption = { country: string; city: string | null };

export function describePlaceChoice(
  { countries, cities }: PlaceChoice,
  t: (key: "allCountries" | "allCities") => string,
) {
  if (!countries.length && !cities.length) return "";
  const label = (values: string[], all: string) =>
    values.length > 1
      ? values[0] + "+" + (values.length - 1)
      : (values[0] ?? all);
  return [
    label(countries, t("allCountries")),
    label(cities, t("allCities")),
  ].join(", ");
}

export function indexPlaces(places: PlaceOption[], noLocation: string) {
  const byCountry = new Map<string, Set<string>>();
  for (const { country, city } of places) {
    if (!country) continue;
    const cities = byCountry.get(country) ?? new Set<string>();
    if (city) cities.add(city);
    byCountry.set(country, cities);
  }
  const countries = [...byCountry.keys()]
    .filter((c) => c !== noLocation)
    .sort();
  if (byCountry.has(noLocation)) countries.push(noLocation);
  return { byCountry, countries };
}

export function citiesFor(
  index: ReturnType<typeof indexPlaces>,
  countries: string[],
  allCountries = false,
) {
  const cities = new Set<string>();
  for (const country of allCountries ? index.countries : countries) {
    index.byCountry.get(country)?.forEach((city) => cities.add(city));
  }
  return [...cities].sort();
}

export type PlaceDraft = {
  cityMemory?: LocationFilterState["cityMemory"];
  choice: PlaceChoice;
  all: Record<keyof PlaceChoice, boolean>;
  keepDeselect?: Partial<Record<keyof PlaceChoice, boolean>>;
};

export function openPlaceDraft(filter: LocationFilterState): PlaceDraft {
  return {
    cityMemory: filter.cityMemory,
    choice: { countries: filter.countries, cities: filter.cities },
    all: {
      countries:
        (!filter.noLocations || !!filter.citiesCleared) &&
        !filter.countries.length,
      cities: !filter.noLocations && !filter.cities.length,
    },
  };
}

export function confirmPlaceDraft(
  draft: PlaceDraft,
  hasCities: boolean,
  t: Parameters<typeof describePlaceChoice>[1],
): Required<LocationFilterState> {
  const noLocations = emptyPlaceDraft(draft, hasCities);
  return {
    ...draft.choice,
    cityMemory: draft.cityMemory ?? [],
    noLocations,
    citiesCleared:
      noLocations && (draft.all.countries || draft.choice.countries.length > 0),
    locationLabel: noLocations ? "" : describePlaceChoice(draft.choice, t),
  };
}

function changeCountries(
  index: ReturnType<typeof indexPlaces>,
  draft: PlaceDraft,
  countries: string[],
  allCountries: boolean,
  keepDeselect: boolean,
): PlaceDraft {
  const before = new Set(
    draft.all.countries ? index.countries : draft.choice.countries,
  );
  const after = new Set(allCountries ? index.countries : countries);
  const memory = new Map(draft.cityMemory);
  const checked = new Set(draft.choice.cities);
  const selected = new Set<string>();
  for (const country of before) {
    const options = index.byCountry.get(country);
    if (after.has(country) || !options?.size) continue;
    memory.set(
      country,
      draft.all.cities
        ? null
        : [...options].filter((city) => checked.has(city)),
    );
  }
  let allCities = draft.all.cities;
  for (const country of after) {
    const saved = memory.get(country);
    const options = index.byCountry.get(country);
    if (!options?.size) continue;
    if (saved !== undefined) memory.delete(country);
    const useAll = saved === undefined ? draft.all.cities : saved === null;
    if (useAll) {
      for (const city of options) selected.add(city);
    } else {
      allCities = false;
      const wanted = saved ? new Set(saved) : checked;
      for (const city of options) if (wanted.has(city)) selected.add(city);
    }
  }
  return {
    cityMemory: [...memory],
    choice: { countries, cities: allCities ? [] : [...selected].sort() },
    all: { countries: allCountries, cities: allCities },
    keepDeselect: {
      countries: keepDeselect,
      cities: !!draft.keepDeselect?.cities && selected.size > 0,
    },
  };
}

export function canDeselectAll(
  values: string[],
  draft: PlaceDraft,
  axis: keyof PlaceChoice,
) {
  if (!values.length) return false;
  if (draft.all[axis]) return true;
  if (draft.keepDeselect?.[axis] && draft.choice[axis].length) return true;
  if (draft.choice[axis].length < values.length) return false;
  const selected = new Set(draft.choice[axis]);
  return values.every((value) => selected.has(value));
}

export function emptyPlaceDraft(draft: PlaceDraft, hasCities: boolean) {
  return (
    (!draft.all.countries && !draft.choice.countries.length) ||
    (hasCities && !draft.all.cities && !draft.choice.cities.length)
  );
}

export function changePlaceDraft(
  index: ReturnType<typeof indexPlaces>,
  draft: PlaceDraft,
  axis: keyof PlaceChoice,
  value?: string,
): PlaceDraft {
  const { choice, all } = draft;
  if (value === undefined) {
    const values =
      axis === "countries"
        ? index.countries
        : citiesFor(index, choice.countries, all.countries);
    if (!values.length) return draft;
    const selectAll = !canDeselectAll(values, draft, axis);
    if (axis === "countries") {
      return changeCountries(index, draft, [], selectAll, false);
    }
    return {
      cityMemory: draft.cityMemory,
      choice: { ...choice, cities: [] },
      all: { ...all, [axis]: selectAll },
      keepDeselect: { ...draft.keepDeselect, [axis]: false },
    };
  }

  // Expand only the edited column. The other column can still follow new entries.
  const previous = !all[axis]
    ? choice[axis]
    : axis === "countries"
      ? index.countries
      : citiesFor(index, choice.countries, all.countries);
  const next = previous.includes(value)
    ? previous.filter((item) => item !== value)
    : [...previous, value].sort();
  const keepDeselect =
    next.length > 0 && (all[axis] || !!draft.keepDeselect?.[axis]);
  if (axis === "countries") {
    return changeCountries(index, draft, next, false, keepDeselect);
  }
  return {
    ...draft,
    choice: { ...choice, cities: next },
    keepDeselect: { ...draft.keepDeselect, cities: keepDeselect },
    all: { ...all, cities: false },
  };
}
