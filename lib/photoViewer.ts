import type { Photo } from "@/types/Photo";

// Preserve the first match and the unfiltered list's metadata precedence.
export function indexViewerPhotos(all: Photo[], filtered: Photo[]) {
  const byUri = new Map<string, Photo>();
  for (const list of [all, filtered]) {
    for (const photo of list)
      if (!byUri.has(photo.uri)) byUri.set(photo.uri, photo);
  }
  return byUri;
}

// Share an in-flight PhotoKit lookup across adjacent swipes within one cluster.
export function createDetailWindow(
  items: readonly { sourceUri: string }[],
  resolve: (uri: string) => Promise<string>,
) {
  const pending = new Map<string, Promise<string>>();
  const read = (uri: string) => {
    let result = pending.get(uri);
    if (!result) {
      result = resolve(uri);
      pending.set(uri, result);
    }
    return result;
  };
  return async (
    index: number,
    active: () => boolean,
    publish: (updates: { index: number; uri: string }[]) => void,
  ) => {
    const current = items[index];
    if (!current || !active()) return;
    const uri = await read(current.sourceUri);
    if (!active()) return;
    publish([{ index, uri }]);
    const neighbors = [index + 1, index - 1].filter((i) =>
      items[i]?.sourceUri.startsWith("ph://"),
    );
    if (!neighbors.length) return;
    const updates = await Promise.all(
      neighbors.map(async (i) => ({
        index: i,
        uri: await read(items[i].sourceUri),
      })),
    );
    if (active()) publish(updates);
  };
}
