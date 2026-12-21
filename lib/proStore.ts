type Quote = { key: string; price: string; currency: string };
type Ownership = "free" | "owned" | "ownedUnfinished" | "pending";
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
  owned: boolean;
  pending: boolean;
  known: boolean;
  busy: boolean;
  quote: Quote | null;
  notice: "failed" | "cancelled" | "none" | "changedPrice" | null;
};

export function createProStore(store: Store | null) {
  let state: State = {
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
  function update(next: Partial<State>) {
    state = { ...state, ...next };
    listeners.forEach((fn) => fn());
  }
  function changed(status: Result | "refresh") {
    if (status === "refresh") {
      void run("refresh");
      return;
    }
    submitted = status === "submitted";
    if (status === "owned")
      update({ known: true, owned: true, pending: false, notice: null });
    if (status === "pending" || submitted)
      update({ pending: true, notice: null });
    if (status === "changedPrice") update({ quote: null, notice: status });
    if (status === "cancelled" || status === "failed")
      update({ pending: false, notice: status });
    if (status === "confirm") confirm = true;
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
    update({ busy: true, ...(op !== "refresh" ? { notice: null } : {}) });
    try {
      if (op === "buy" && displayed) {
        const revision = callbackRevision;
        const outcome = await store.buy(displayed.key);
        if (revision === callbackRevision) changed(outcome);
        return;
      }
      const checking = confirm;
      confirm = false;
      try {
        const status = await store.ownership(op === "restore");
        const owned = status === "owned" || status === "ownedUnfinished";
        if (owned || status === "pending" || op === "restore")
          submitted = false;
        const pending = status === "pending" || submitted;
        const notice =
          status === "ownedUnfinished"
            ? "failed"
            : owned || pending
              ? null
              : checking
                ? "failed"
                : op === "restore"
                  ? "none"
                  : state.notice;
        update({ known: true, owned, pending, notice });
      } catch {
        update({ known: false, notice: "failed" });
      }
      if (visible && !state.owned) {
        try {
          const quote = await store.quote();
          if (visible)
            update({ quote: quote.price.trim() && quote.key ? quote : null });
        } catch {
          update({ quote: null });
        }
      }
    } catch {
      update({ known: false, notice: "failed" });
    } finally {
      update({ busy: false });
      if (queued && active) void run("refresh");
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
        if (status !== "refresh") callbackRevision++;
        changed(status);
      });
      void run("refresh");
      return () => sub?.remove();
    },
    foreground(value: boolean) {
      active = value;
      if (active) void run("refresh");
    },
    shop(open: boolean) {
      visible = open;
      if (open) void run("refresh");
      else update({ quote: null, notice: null });
    },
    buy: (quote: Quote) => run("buy", quote),
    restore: () => run("restore"),
    retry: () => run("retry"),
  };
}
