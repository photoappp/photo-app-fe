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
