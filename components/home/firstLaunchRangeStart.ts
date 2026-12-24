import * as MediaLibrary from "expo-media-library";
import { startOfDay } from "date-fns/startOfDay";
import { shiftMonthsClamped } from "../dateUtil";

export async function firstLaunchRangeStart(defaultStart: Date, end: Date) {
  // The local index may still be empty. One native lookup covers all windows.
  const tomorrow = new Date(
    end.getFullYear(),
    end.getMonth(),
    end.getDate() + 1,
  );
  const { assets } = await MediaLibrary.getAssetsAsync({
    first: 1,
    mediaType: MediaLibrary.MediaType.photo,
    sortBy: [[MediaLibrary.SortBy.creationTime, false]],
    createdBefore: tomorrow.getTime(),
  });
  const newest = assets[0]?.creationTime;
  if (newest >= defaultStart.getTime()) return defaultStart;
  for (const months of [3, 6, 9]) {
    const start = startOfDay(shiftMonthsClamped(end, -months));
    if (newest >= start.getTime()) return start;
  }
  return startOfDay(shiftMonthsClamped(end, -12));
}
