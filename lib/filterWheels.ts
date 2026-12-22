// Keep the same scroll extent and absolute row indices during the first paint.
export function wheelWindow(index: number, count: number, expanded: boolean) {
  if (expanded || index < 0 || index >= count) return { start: 0, end: count };
  return { start: Math.max(0, index - 5), end: Math.min(count, index + 6) };
}

// Native wheel rows share one press target. Padding belongs to the scroll
// container, so locationY starts at the top of the first real row.
export function wheelTapIndex(y: number, height: number, count: number) {
  const index = Math.floor(y / height);
  return index >= 0 && index < count ? index : -1;
}

const months = new Map<string, string[]>();
export function monthLabels(language: string) {
  const cached = months.get(language);
  if (cached) return cached;
  const formatter =
    language === "ko"
      ? null
      : new Intl.DateTimeFormat(language, {
          month: "short",
          timeZone: "UTC",
        });
  const labels = Array.from({ length: 12 }, (_, i) =>
    formatter ? formatter.format(Date.UTC(2020, i, 1)) : String(i + 1),
  );
  months.set(language, labels);
  return labels;
}
