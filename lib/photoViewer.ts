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

// Reuse local files across swipes. Only the current page can request iCloud.
export function createDetailWindow(
  items: readonly { sourceUri: string }[],
  resolve: (uri: string, localOnly: boolean) => Promise<string>,
) {
  const pending = new Map<
    string,
    { result: Promise<string>; localOnly: boolean }
  >();
  const completed = new Set<string>();
  const read = (uri: string, localOnly: boolean, active: () => boolean) => {
    const entry = pending.get(uri);
    if (entry && (localOnly || !entry.localOnly)) {
      if (completed.delete(uri)) completed.add(uri);
      return entry.result;
    }
    completed.delete(uri);
    const result = entry
      ? entry.result.then((file) =>
          file === uri && active() ? resolve(uri, false) : file,
        )
      : resolve(uri, localOnly);
    pending.set(uri, { result, localOnly });
    const forget = () => {
      if (pending.get(uri)?.result === result) pending.delete(uri);
    };
    void result.then((file) => {
      if (pending.get(uri)?.result !== result) return;
      if (file === uri) return forget();
      completed.add(uri);
      if (completed.size > 64) {
        const oldest = completed.values().next().value!;
        completed.delete(oldest);
        pending.delete(oldest);
      }
    }, forget);
    return result;
  };
  return async (
    index: number,
    active: () => boolean,
    publish: (updates: { index: number; uri: string }[]) => void,
  ) => {
    const current = items[index];
    if (!current || !active()) return;
    const uri = await read(current.sourceUri, false, active);
    if (!active()) return;
    publish([{ index, uri }]);
    const neighbors = [index + 1, index - 1].filter((i) =>
      items[i]?.sourceUri.startsWith("ph://"),
    );
    if (!neighbors.length) return;
    const updates = await Promise.all(
      neighbors.map(async (i) => ({
        index: i,
        uri: await read(items[i].sourceUri, true, active),
      })),
    );
    if (active()) publish(updates);
  };
}
