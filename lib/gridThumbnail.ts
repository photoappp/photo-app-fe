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
