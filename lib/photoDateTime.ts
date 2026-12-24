import { addDays } from "date-fns/addDays";
import { startOfDay } from "date-fns/startOfDay";

export function shiftLocalDay(date: Date | number, days: number): Date {
  return startOfDay(addDays(date, days));
}

export function getOvernightDateBounds(
  dateStartMs: number,
  dateEndNextMs: number,
) {
  // The first date has only the evening segment and the last date only the morning segment.
  return {
    firstMorningStartMs: shiftLocalDay(dateStartMs, 1).getTime(),
    lastEveningEndMs: shiftLocalDay(dateEndNextMs, -1).getTime(),
  };
}

// The preview and View action must use the same inclusive end date.
export function resolveFilterDraft(
  kind: "date" | "time",
  draft: import("./photoFilters").DateTimeFilterState,
  wasOvernight: boolean,
) {
  let { dateStart, dateEnd } = draft;
  const overnight = draft.timeStart > draft.timeEnd;
  if (kind === "date") {
    if (dateStart > dateEnd) [dateStart, dateEnd] = [dateEnd, dateStart];
    if (overnight && dateStart.getTime() === dateEnd.getTime())
      dateEnd = shiftLocalDay(dateEnd, 1);
  } else if (overnight !== wasOvernight) {
    dateEnd = shiftLocalDay(dateEnd, overnight ? 1 : -1);
  }
  return { ...draft, dateStart, dateEnd };
}
