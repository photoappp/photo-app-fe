export type SheetKind = "date" | "time" | "location";
export const DISMISS_MS = 350;

export function createSheetTransition(
  open: (kind: SheetKind) => void,
  nativeDismiss: boolean,
) {
  let closing: SheetKind | null = null;
  let pending: SheetKind | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  function finish(kind: SheetKind) {
    if (closing !== kind) return;
    clearTimeout(timer);
    closing = null;
    const next = pending;
    pending = null;
    if (next) open(next);
  }
  return {
    finish,
    isClosing: () => closing !== null,
    request(kind: SheetKind) {
      if (closing) pending = kind;
      else open(kind);
    },
    close(kind: SheetKind) {
      clearTimeout(timer);
      closing = kind;
      pending = null;
      // iOS reports completion. Android keeps the existing slide guard.
      if (!nativeDismiss) timer = setTimeout(() => finish(kind), DISMISS_MS);
    },
    cancelPending() {
      pending = null;
    },
    dispose() {
      clearTimeout(timer);
      pending = closing = null;
    },
  };
}
