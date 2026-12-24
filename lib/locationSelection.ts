import type { LocationFilterState } from "./photoFilters";

export type PlaceChoice = Pick<LocationFilterState, "countries" | "cities">;
export type PlaceOption = { country: string; city: string | null };
export const unrestricted: PlaceChoice = { countries: [], cities: [] };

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
) {
  const cities = new Set<string>();
  for (const country of countries.length ? countries : index.countries) {
    index.byCountry.get(country)?.forEach((city) => cities.add(city));
  }
  return [...cities].sort();
}

// Empty arrays mean unrestricted, just as in the photo and map queries.
export function togglePlace(
  index: ReturnType<typeof indexPlaces>,
  choice: PlaceChoice,
  axis: keyof PlaceChoice,
  value: string,
): PlaceChoice {
  const prev = choice[axis];
  const next = prev.includes(value)
    ? prev.filter((v) => v !== value)
    : [...prev, value].sort();
  if (axis === "cities") return { ...choice, cities: next };
  const allowed = new Set(citiesFor(index, next));
  return {
    countries: next,
    cities: choice.cities.filter((city) => allowed.has(city)),
  };
}

export type PlaceDraft = {
  choice: PlaceChoice;
  all: Record<keyof PlaceChoice, boolean>;
  keepDeselect?: Partial<Record<keyof PlaceChoice, boolean>>;
};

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
        : citiesFor(index, choice.countries);
    return {
      choice: { ...choice, [axis]: unrestricted[axis] },
      all: { ...all, [axis]: !canDeselectAll(values, draft, axis) },
      keepDeselect: { ...draft.keepDeselect, [axis]: false },
    };
  }

  // Expand only the edited column. The other column can still follow new entries.
  const previous = all[axis]
    ? {
        ...choice,
        [axis]:
          axis === "countries"
            ? index.countries
            : citiesFor(index, choice.countries),
      }
    : choice;
  const next = togglePlace(index, previous, axis, value);
  // Keep the clear action available without treating unchecked items as selected.
  const keepDeselect = {
    ...draft.keepDeselect,
    [axis]:
      next[axis].length > 0 && (all[axis] || !!draft.keepDeselect?.[axis]),
  };
  if (!next.cities.length) keepDeselect.cities = false;
  return {
    choice: next,
    keepDeselect,
    all: { ...all, [axis]: false },
  };
}
