// null exits selection mode. An empty set keeps it open for the next tap.
export function createPhotoSelectionStore() {
  let ids: ReadonlySet<string> | null = null;
  const listeners = new Set<() => void>();
  const cells = new Map<string, Set<() => void>>();
  function publish(next: ReadonlySet<string> | null, toggled?: string) {
    const prev = ids;
    if (ids === next) return;
    ids = next;
    const notifyCell = (notify: () => void) => notify();
    if (toggled !== undefined && prev && next) {
      cells.get(toggled)?.forEach(notifyCell);
    } else {
      cells.forEach((subscribers, id) => {
        if (prev?.has(id) !== next?.has(id)) subscribers.forEach(notifyCell);
      });
    }
    listeners.forEach((notify) => notify());
  }
  return {
    subscribe(notify: () => void) {
      listeners.add(notify);
      return () => {
        listeners.delete(notify);
      };
    },
    subscribePhoto(id: string | undefined, notify: () => void) {
      const key = id ?? "";
      const group = cells.get(key) ?? new Set<() => void>();
      cells.set(key, group);
      group.add(notify);
      return () => {
        group.delete(notify);
        if (!group.size && cells.get(key) === group) cells.delete(key);
      };
    },
    read: () => ids,
    active: () => ids !== null,
    checked: (id?: string) => ids?.has(id ?? ""),
    replace: (next: ReadonlySet<string> | null) => publish(next),
    toggle(id: string) {
      const next = new Set(ids);
      if (!next.delete(id)) next.add(id);
      publish(next, id);
    },
  };
}

export type PhotoSelectionStore = ReturnType<typeof createPhotoSelectionStore>;
