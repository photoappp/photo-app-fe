import type { Photo } from "@/types/Photo";

export function gridSource({
  uri,
  assetId,
  takenAt,
}: Pick<Photo, "uri" | "assetId" | "takenAt">) {
  return { uri, cacheKey: `${assetId ?? uri}:${takenAt ?? 0}` };
}

// Only warm device-local sources. ph:// may download originals from iCloud.
export function nextGridThumbnails(
  current: Photo[],
  pages: Photo[][],
  limit: number,
) {
  const seen = new Set(
    current.slice(0, limit).map((p) => gridSource(p).cacheKey),
  );
  const result: Photo[] = [];
  for (let i = 0; i < limit; i++) {
    for (const page of pages) {
      const photo = page[i];
      if (!photo || !/^(file|content):\/\//.test(photo.uri)) continue;
      const { cacheKey } = gridSource(photo);
      if (seen.has(cacheKey)) continue;
      seen.add(cacheKey);
      result.push(photo);
      if (result.length === limit) return result;
    }
  }
  return result;
}

// At most one adjacent row per scroll sample. Never fetch iCloud originals.
export function directionalRow(
  photos: Photo[],
  start: number,
  columns: number,
  ready: ReadonlySet<string>,
  local: ReadonlyMap<string, string>,
) {
  if (start < 0 || start >= photos.length) return [];
  const row = photos
    .slice(start, start + columns)
    .filter((p) => !ready.has(p.uri))
    .map((p) => {
      const file = p.assetId && p.uri.startsWith("ph://") && local.get(p.uri);
      return file && file.startsWith("file://") ? { ...p, uri: file } : p;
    });
  return nextGridThumbnails([], [row], columns);
}
