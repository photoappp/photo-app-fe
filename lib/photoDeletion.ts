import type { Photo } from "@/types/Photo";
export function containsSelectedPhotos(photos: Photo[], selectedIds: string[]) {
  const missing = new Set(selectedIds);
  for (const photo of photos) {
    if (photo.assetId) missing.delete(photo.assetId);
    if (!missing.size) break;
  }
  return missing.size === 0;
}

type DeletionSnapshot = {
  base: Photo[];
  removed: ReadonlySet<string>;
  count: { filterKey: string; total: number | null } | null;
  deletedRows: number;
  version: number;
  samePage: boolean;
  filterKey: string;
  visibleCount: number;
  indexing: boolean;
  visibleVersion: number;
  currentVersion: number;
};

// An empty plan asks the caller to refresh the full range. A deleted cursor
// still identifies the next page by its timestamp and asset ID.
export function planDeletionRefill({
  base,
  removed,
  count,
  deletedRows,
  version,
  samePage,
  filterKey,
  visibleCount,
  indexing,
  visibleVersion,
  currentVersion,
}: DeletionSnapshot) {
  if (
    !samePage ||
    base.length !== visibleCount ||
    !count ||
    count.filterKey !== filterKey ||
    count.total === null ||
    count.total < base.length ||
    indexing ||
    visibleVersion !== version ||
    currentVersion !== version + 1 ||
    deletedRows !== removed.size
  )
    return {};
  const retained = base.filter(
    (photo) => !photo.assetId || !removed.has(photo.assetId),
  );
  return base.length - retained.length === removed.size
    ? { retained, expectedTotal: count.total - removed.size }
    : {};
}
