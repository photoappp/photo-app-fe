type Quote = { key: string; price: string; currency: string };
type Ownership = "submitted" | "free" | "owned" | "ownedUnfinished" | "pending";
type Result =
  | "submitted"
  | "changedPrice"
  | "confirm"
  | "failed"
  | "cancelled"
  | "owned"
  | "pending";
export interface Store {
  cached(): boolean;
  quote(): Promise<Quote>;
  ownership(restore: boolean): Promise<Ownership>;
  buy(key: string): Promise<Result>;
  addListener(
    event: "changed",
    callback: (event: { status: Result | "refresh" }) => void,
  ): { remove(): void };
}

// Use the quoted dollar currency, including XC for the shared East Caribbean dollar.
const dollarCurrencies = new Set([
  "AUD",
  "BBD",
  "BMD",
  "BND",
  "BSD",
  "BZD",
  "CAD",
  "FJD",
  "GYD",
  "HKD",
  "JMD",
  "KYD",
  "LRD",
  "NAD",
  "NZD",
  "SBD",
  "SGD",
  "SRD",
  "TTD",
  "TWD",
  "USD",
  "XCD",
]);
// Capture the localized amount without parsing, rounding or changing separators.
const dollarPrice =
  /^[\p{L}\p{M}\p{Cf}\s$＄.]*?([.,٫]?\p{Nd}(?:[\p{Nd}\p{Zs}.,'’٬٫]*\p{Nd})?)[\p{L}\p{M}\p{Cf}\s$＄.]*$/u;

export function displayPrice({ price, currency }: Quote) {
  if (!currency || !dollarCurrencies.has(currency)) return price;
  const amount = price.match(dollarPrice);
  return amount ? currency.slice(0, 2) + "$" + amount[1] : price;
}

type Operation = "refresh" | "buy" | "restore" | "retry";
type State = {
  initialCheckComplete: boolean;
  owned: boolean;
  pending: boolean;
  known: boolean;
  busy: boolean;
  quote: Quote | null;
  notice: "failed" | "cancelled" | "none" | "changedPrice" | null;
};

export function createProStore(
  store: Store | null,
  report?: (event: string) => void,
) {
  let state: State = {
    initialCheckComplete: !store,
    owned: store?.cached() ?? false,
    known: false,
    pending: false,
    busy: false,
    quote: null,
    notice: null,
  };
  const listeners = new Set<() => void>();
  let visible = false,
    active = true,
    queued = false,
    confirm = false,
    submitted = false;
  let callbackRevision = 0;
  let ownershipRevision = 0;
  let session = 0;
  let joinRefresh: (() => void) | undefined;
  function trace(stage: string, result: string, started: number) {
    console.info("[PicQlyPro]", {
      stage,
      result,
      elapsedMs: Date.now() - started,
    });
  }
  async function readPrice(view: number) {
    if (!store) return;
    const revision = ownershipRevision;
    const started = Date.now();
    try {
      const quote = await store.quote();
      if (
        revision !== ownershipRevision ||
        !visible ||
        session !== view ||
        state.owned
      )
        return;
      const valid = !!(quote.price.trim() && quote.key);
      update({ quote: valid ? quote : null });
      trace("quote", valid ? "ready" : "unavailable", started);
    } catch {
      if (revision === ownershipRevision && visible && session === view)
        update({ quote: null });
      trace("quote", "failed", started);
    }
  }
  function update(next: Partial<State>) {
    state = { ...state, ...next };
    listeners.forEach((fn) => fn());
  }
  function changed(status: Result | "refresh") {
    ownershipRevision++;
    if (status === "refresh") {
      void run("refresh");
      return;
    }
    if (status === "cancelled") report?.("purchase_cancelled");
    if (status === "failed") report?.("purchase_failed");
    submitted = status === "submitted";
    if (status === "owned")
      update({
        initialCheckComplete: true,
        known: true,
        owned: true,
        pending: false,
        quote: null,
        notice: null,
      });
    if (status === "pending" || submitted)
      update({ pending: true, notice: null });
    if (status === "changedPrice") update({ quote: null, notice: status });
    if (status === "cancelled" || status === "failed")
      update({ pending: false, notice: status });
    confirm = status === "confirm";
    if (!submitted) void run("refresh");
  }
  async function run(op: Operation, tapped?: Quote) {
    if (!store) {
      update({ notice: "failed" });
      return;
    }
    if (state.busy || !active) {
      if (op === "refresh") queued = true;
      return;
    }
    const displayed = state.quote;
    if (
      op === "buy" &&
      (!visible || !displayed || !state.known || state.pending || state.owned)
    )
      return;
    if (
      op === "buy" &&
      tapped?.key !== displayed?.key &&
      tapped?.currency === displayed?.currency
    ) {
      update({ notice: "changedPrice" });
      return;
    }
    queued = false;
    const started = Date.now();
    update({ busy: true, ...(op !== "refresh" ? { notice: null } : {}) });
    try {
      if (op === "buy" && displayed) {
        const revision = callbackRevision;
        report?.("purchase_initiated");
        const outcome = await store.buy(displayed.key);
        trace(op, outcome, started);
        if (revision === callbackRevision) changed(outcome);
        return;
      }
      const revision = ownershipRevision;
      const dispatchRevision = callbackRevision;
      const superseded = () =>
        op === "restore"
          ? dispatchRevision !== callbackRevision
          : revision !== ownershipRevision;
      let price: Promise<void> | undefined;
      let priceSession = -1;
      const startPrice = () => {
        if (!visible || state.owned || priceSession === session) return;
        priceSession = session;
        price = readPrice(session);
      };
      // Share a running app-start check with Shop. Publish a price early,
      // but keep checkout locked until both results are current.
      if (op === "refresh") joinRefresh = startPrice;
      if (op !== "restore") startPrice();
      try {
        const status = await store.ownership(op === "restore");
        trace(op, status, started);
        // A store sign-in can foreground the app before restore resolves.
        // Keep its explicit reconciliation unless a transaction superseded it.
        if (superseded()) return;
        const owned = status === "owned" || status === "ownedUnfinished";
        if (op === "restore" && owned) report?.("restore_completed");
        if (status === "submitted") submitted = true;
        else if (owned || status === "pending" || op === "restore")
          submitted = false;
        const pending = status === "pending" || submitted;
        const notice =
          status === "ownedUnfinished"
            ? "failed"
            : owned || pending
              ? null
              : confirm
                ? "failed"
                : op === "restore"
                  ? "none"
                  : state.notice;
        confirm = false;
        update({
          initialCheckComplete: true,
          known: true,
          owned,
          pending,
          notice,
          ...(owned ? { quote: null } : {}),
        });
      } catch {
        trace(op, "ownership-error", started);
        if (superseded()) return;
        update({ initialCheckComplete: true, known: false, notice: "failed" });
      }
      if (!queued) startPrice();
      while (price) {
        const requested = price;
        await requested;
        if (price === requested) break;
      }
    } catch {
      trace(op, "dispatch-error", started);
      if (op === "buy") report?.("purchase_failed");
      update({ known: false, notice: "failed" });
    } finally {
      joinRefresh = undefined;
      if (queued && active) {
        state = { ...state, busy: false };
        void run("refresh");
      } else update({ busy: false });
    }
  }
  return {
    snapshot: () => state,
    subscribe(fn: () => void) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    start() {
      const sub = store?.addListener("changed", ({ status }) => {
        console.info("[PicQlyPro]", { stage: "callback", result: status });
        if (status !== "refresh") callbackRevision++;
        changed(status);
      });
      void run("refresh");
      return () => sub?.remove();
    },
    foreground(value: boolean) {
      if (active === value) return;
      active = value;
      if (active) {
        ownershipRevision++;
        void run("refresh");
      }
    },
    shop(open: boolean) {
      if (visible === open) return;
      visible = open;
      if (open) report?.("shop_opened");
      session++;
      if (open && active && joinRefresh) joinRefresh();
      else if (open) void run("refresh");
      else update({ quote: null, notice: null });
    },
    buy: (quote: Quote) => run("buy", quote),
    restore: () => run("restore"),
    retry: () => run("retry"),
  };
}
