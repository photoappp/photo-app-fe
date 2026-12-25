import type { Photo } from "@/types/Photo";

// Include partially visible thumbnails, but never a row showing only its margin.
export function visibleGridRange(
  y: number,
  height: number,
  grid: { padding: number; margin: number; rowHeight: number; columns: number },
) {
  if (height <= 0) return { start: 0, end: 0 };
  const { padding, margin, rowHeight, columns } = grid;
  const top = y - padding - margin;
  const imageHeight = rowHeight - 2 * margin;
  const first = Math.max(0, Math.floor((top - imageHeight) / rowHeight) + 1);
  const end = Math.max(first, Math.ceil((top + height) / rowHeight));
  return { start: first * columns, end: end * columns };
}

// Android can expose one asset through both content:// and file:// URIs.
const photoIdentityKey = (photo: Photo) => photo.assetId || photo.uri;

const comparePhotosForDisplay = (a: Photo, b: Photo) => {
  const aTime =
    typeof a.takenAt === "number" && Number.isFinite(a.takenAt)
      ? a.takenAt
      : null;
  const bTime =
    typeof b.takenAt === "number" && Number.isFinite(b.takenAt)
      ? b.takenAt
      : null;
  if (aTime === null) return bTime === null ? 0 : 1;
  if (bTime === null) return -1;
  return bTime - aTime;
};

export function sortPhotosForDisplay(items: Photo[]): Photo[] {
  return [...items].sort(comparePhotosForDisplay);
}

export function dedupePhotosByUri(items: Photo[]): Photo[] {
  const seen = new Set<string>();
  const out: Photo[] = [];

  for (const item of items) {
    const key = photoIdentityKey(item);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }

  return out;
}

export function mergeDbPhotoPage(existing: Photo[], page: Photo[]): Photo[] {
  const seen = new Set<string>();
  for (let i = 0; i < existing.length; i++) {
    const key = photoIdentityKey(existing[i]);
    if (
      seen.has(key) ||
      (i > 0 && comparePhotosForDisplay(existing[i - 1], existing[i]) > 0)
    ) {
      // Other photo updates can replace the base during a page request.
      return sortPhotosForDisplay(dedupePhotosByUri([...existing, ...page]));
    }
    seen.add(key);
  }

  // The DB page already uses the display order and contains unique assets.
  const additions = page.filter((photo) => !seen.has(photoIdentityKey(photo)));
  if (additions.length === 0) return existing.slice();
  if (
    existing.length === 0 ||
    comparePhotosForDisplay(existing[existing.length - 1], additions[0]) <= 0
  ) {
    return existing.concat(additions);
  }

  const merged: Photo[] = [];
  let next = 0;
  for (const photo of existing) {
    // Keep existing items first on equal timestamps, as in the stable sort.
    while (
      next < additions.length &&
      comparePhotosForDisplay(additions[next], photo) < 0
    ) {
      merged.push(additions[next++]);
    }
    merged.push(photo);
  }
  return merged.concat(additions.slice(next));
}

// SQL counts can precede rendering and include rows removed by the grid filters.
export function matchingFooterCount(state: {
  visibleCount: number;
  hasNextPage: boolean;
  loading: boolean;
  painting: boolean;
}): number | null {
  return state.loading || state.hasNextPage || state.painting
    ? null
    : state.visibleCount;
}
