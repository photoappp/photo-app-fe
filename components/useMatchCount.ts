import { useEffect, useMemo, useState, type RefObject } from "react";
import type { DateTimeFilterState } from "@/lib/photoFilters";
import type { PlaceChoice } from "@/lib/locationSelection";

type Draft = PlaceChoice | DateTimeFilterState;
export type CountMatches = (draft: Draft) => Promise<number | null>;
export type CountProps = {
  countMatches: CountMatches;
  countInvalidation: RefObject<(() => void) | null>;
};

// Only the active sheet subscribes. Never display a previous draft's count.
export function useMatchCount(
  { countMatches, countInvalidation }: CountProps,
  draft: Draft | null,
  places?: readonly unknown[],
  updatingPlaces?: boolean,
) {
  const [revision, setRevision] = useState(0);
  const active = draft !== null;
  const request = useMemo(
    () => ({ draft, countMatches, revision, places, updatingPlaces }),
    [draft, countMatches, revision, places, updatingPlaces],
  );
  const [result, setResult] = useState<{
    request: typeof request;
    count: number | null;
  }>();
  useEffect(() => {
    if (!active) return;
    const invalidate = () => setRevision((n) => n + 1);
    countInvalidation.current = invalidate;
    return () => {
      if (countInvalidation.current === invalidate)
        countInvalidation.current = null;
    };
  }, [active, countInvalidation]);
  useEffect(() => {
    const currentDraft = request.draft;
    if (!currentDraft) return;
    let current = true;
    const timer = setTimeout(() => {
      request.countMatches(currentDraft).then(
        (count) => {
          if (current) setResult({ request, count });
        },
        (error) => {
          if (!current) return;
          console.warn("[Filters] Photo count unavailable", error);
          setResult({ request, count: null });
        },
      );
    }, 80);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [request]);
  const count = result?.request === request ? result.count : undefined;
  return count === null
    ? ""
    : " (" + (count === undefined ? "…" : count.toLocaleString()) + ")";
}
