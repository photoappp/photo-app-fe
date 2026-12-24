const assert = require("node:assert/strict");
const { test } = require("node:test");
const { readFileSync } = require("node:fs");
const ts = require("typescript");
const { runInNewContext } = require("node:vm");
const source = (path) => readFileSync(require.resolve("../" + path), "utf8");
const api = {};
runInNewContext(
  ts.transpileModule(source("lib/proStore.ts"), {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
    },
  }).outputText,
  { exports: api },
);
const settle = () => new Promise((resolve) => setImmediate(resolve));
test("reopening Shop clears the previous restore notice and reloads pricing", async () => {
  const { store } = await shop();
  await store.restore();
  assert.equal(store.snapshot().notice, "none");
  store.shop(false);
  assert.equal(store.snapshot().quote, null);
  store.shop(true);
  await settle();
  assert.equal(store.snapshot().notice, null);
  assert.equal(store.snapshot().quote, original);
});
const original = {
  currency: "USD",
  price: "$1.99",
  key: "sku|offer|USD|1990000",
};
async function shop(overrides = {}) {
  const reads = [],
    buys = [];
  let emit;
  const native = {
    cached: () => false,
    ownership: async (restore) => {
      reads.push(restore);
      return "free";
    },
    quote: async () => original,
    buy: async (key) => {
      buys.push(key);
      return "submitted";
    },
    addListener: (_, fn) => {
      emit = (status) => fn({ status });
      return { remove() {} };
    },
    ...overrides,
  };
  const store = api.createProStore(native);
  store.start();
  await settle();
  store.shop(true);
  await settle();
  reads.length = 0;
  return { store, native, reads, buys, emit };
}
test("Shop qualifies dollar currencies and keeps the store amount", () => {
  for (const [price, currency, expected] of [
    ["$1.99", "BBD", "BB$1.99"],
    ["$1.99", "BMD", "BM$1.99"],
    ["$1.99", "BND", "BN$1.99"],
    ["$1.99", "BSD", "BS$1.99"],
    ["$1.99", "BZD", "BZ$1.99"],
    ["$1.99", "FJD", "FJ$1.99"],
    ["$1.99", "GYD", "GY$1.99"],
    ["$1.99", "HKD", "HK$1.99"],
    ["$1.99", "JMD", "JM$1.99"],
    ["$1.99", "KYD", "KY$1.99"],
    ["$1.99", "LRD", "LR$1.99"],
    ["$1.99", "NAD", "NA$1.99"],
    ["$1.99", "NZD", "NZ$1.99"],
    ["$1.99", "SBD", "SB$1.99"],
    ["$1.99", "SGD", "SG$1.99"],
    ["$1.99", "SRD", "SR$1.99"],
    ["$1.99", "TTD", "TT$1.99"],
    ["$1.99", "TWD", "TW$1.99"],
    ["$1.99", "XCD", "XC$1.99"],
    ["A$5.99", "AUD", "AU$5.99"],
    ["S$5.99", "SGD", "SG$5.99"],
    ["NT$190", "TWD", "TW$190"],
    ["1\u202f234,50 NZD", "NZD", "NZ$1\u202f234,50"],
    ["HK$1.99", "HKD", "HK$1.99"],
    ["SGD ٥٫٩٩", "SGD", "SG$٥٫٩٩"],
    ["—", "AUD", "—"],
    ["R$ 9,90", "BRL", "R$ 9,90"],
    ["$.99", "USD", "US$.99"],
    [",99 $", "CAD", "CA$,99"],
    ["EC$5.99", "XCD", "XC$5.99"],
    ["$1.99", "USD", "US$1.99"],
    ["$1.99", "CAD", "CA$1.99"],
    ["1,99 $", "CAD", "CA$1,99"],
    ["CA$1.99", "CAD", "CA$1.99"],
    ["US$1.99", "USD", "US$1.99"],
    ["$1.99", "AUD", "AU$1.99"],
    ["$1.99", undefined, "$1.99"],
    ["€2,99", "EUR", "€2,99"],
  ]) {
    assert.equal(api.displayPrice({ price, currency }), expected);
    if (process.env.SHOP_CURRENCY_PROOF === "1" && price === "$1.99") {
      process.stdout.write("SHOP_PRICE_OK:" + currency + ":" + expected + "\n");
    }
  }
  assert.match(source("components/ProShop.tsx"), /displayPrice\(quote\)/);
  const android = source(
    "modules/pro/android/src/main/java/expo/modules/picqlypro/PicQlyProModule.kt",
  );
  const ios = source("modules/pro/ios/PicQlyProModule.swift");
  assert.match(android, /offer.formattedPrice.*offer.priceCurrencyCode/);
  assert.match(
    ios,
    /item.priceFormatStyle.currencyCode[\s\S]*item.displayPrice.*"currency": code/,
  );
  for (const file of [ios, android]) assert.match(file, /picqly_pro_lifetime/);
});
test("a changed quote requires a second tap with the original native key", async () => {
  const { store, native, buys } = await shop();
  const next = { ...original, price: "$4.99", key: "sku|offer|USD|4990000" };
  native.buy = async (key) => {
    buys.push(key);
    native.quote = async () => next;
    return "changedPrice";
  };
  await store.buy(original);
  await settle();
  assert.equal(store.snapshot().notice, "changedPrice");
  assert.equal(store.snapshot().quote, next);
  await store.buy(original);
  assert.deepEqual(buys, [original.key]);
  await store.buy(next);
  assert.deepEqual(buys, [original.key, next.key]);
});
test("pending approval blocks double taps, restore remains available", async () => {
  const { store, buys, emit, native } = await shop();
  await Promise.all([store.buy(original), store.buy(original)]);
  assert.equal(store.snapshot().pending, true);
  native.ownership = async () => "pending";
  emit("confirm");
  await settle();
  await store.buy(original);
  assert.equal(buys.length, 1);
  assert.equal(store.snapshot().owned, false);
  native.ownership = async (restore) => (restore ? "owned" : "pending");
  await store.restore();
  assert.equal(store.snapshot().owned, true);
  assert.equal(store.snapshot().pending, false);
});
test("failed ownership preserves last purchase, successful empty query revokes it", async () => {
  const { store, native } = await shop({
    cached: () => true,
    ownership: async () => {
      throw Error();
    },
  });
  assert.equal(store.snapshot().owned, true);
  assert.equal(store.snapshot().known, false);
  native.ownership = async () => "free";
  await store.retry();
  assert.equal(store.snapshot().owned, false);
});
test("no price or unknown ownership blocks checkout, not restore", async () => {
  const { store, native, buys } = await shop({
    quote: async () => {
      throw Error();
    },
  });
  await store.buy(original);
  native.quote = async () => original;
  native.ownership = async () => {
    throw Error();
  };
  await store.retry();
  await store.buy(original);
  assert.equal(store.snapshot().notice, "failed");
  assert.equal(buys.length, 0);
  native.ownership = async () => "free";
  await store.restore();
  assert.equal(store.snapshot().notice, "none");
});
test("foreground signals during restore coalesce and wait until active", async () => {
  const { store, native, reads } = await shop();
  let release;
  native.ownership = (restore) => {
    reads.push(restore);
    return restore
      ? new Promise((resolve) => {
          release = resolve;
        })
      : "free";
  };
  const operation = store.restore();
  store.foreground(true);
  store.foreground(true);
  store.foreground(false);
  release("free");
  await operation;
  assert.deepEqual(reads, [true]);
  native.quote = async () => ({
    ...original,
    currency: "CAD",
    key: "sku|CAD|199",
  });
  store.foreground(true);
  await settle();
  assert.deepEqual(reads, [true, false]);
  assert.equal(api.displayPrice(store.snapshot().quote), "CA$1.99");
});
test("callback outranks late dispatch result and foreground never repurchases", async () => {
  const { store, native, emit, reads } = await shop();
  native.buy = async () => {
    store.foreground(true);
    store.foreground(true);
    emit("cancelled");
    return "submitted";
  };
  await store.buy(original);
  await settle();
  assert.equal(store.snapshot().pending, false);
  assert.equal(store.snapshot().notice, "cancelled");
  assert.deepEqual(reads, [false]);
});
test("already owned callback needs independent confirmation", async () => {
  const { store, emit } = await shop();
  emit("confirm");
  await settle();
  assert.equal(store.snapshot().owned, false);
  assert.equal(store.snapshot().notice, "failed");
});

test("the initial ownership check settles on error without dropping cached Pro", async () => {
  const store = api.createProStore({
    cached: () => true,
    addListener: () => ({ remove() {} }),
    ownership: async () => {
      throw new Error("offline");
    },
  });
  const stop = store.start();
  assert.equal(store.snapshot().initialCheckComplete, false);
  await settle();
  assert.equal(store.snapshot().initialCheckComplete, true);
  assert.equal(store.snapshot().known, false);
  assert.equal(store.snapshot().owned, true);
  stop();
});

test("Shop joins startup, publishes the price early and locks checkout until ownership settles", async () => {
  let release;
  let reads = 0,
    prices = 0,
    buys = 0;
  const store = api.createProStore({
    cached: () => false,
    addListener: () => ({ remove() {} }),
    ownership: () => {
      reads++;
      return new Promise((resolve) => {
        release = resolve;
      });
    },
    quote: async () => {
      prices++;
      return original;
    },
    buy: async () => {
      buys++;
      return "submitted";
    },
  });
  const stop = store.start();
  store.shop(true);
  store.shop(true);
  await settle();
  assert.equal(store.snapshot().quote, original);
  await store.buy(original);
  assert.equal(buys, 0);
  release("free");
  await settle();
  assert.equal(store.snapshot().busy, false);
  assert.deepEqual([reads, prices], [1, 1]);
  stop();
});

test("a previous Shop session cannot replace a newer quote", async () => {
  const { store, native } = await shop();
  let release;
  native.quote = () =>
    new Promise((resolve) => {
      release = resolve;
    });
  store.shop(false);
  store.shop(true);
  await settle();
  store.shop(false);
  const updated = { ...original, key: "new" };
  native.quote = async () => updated;
  store.shop(true);
  await settle();
  release(original);
  await settle();
  assert.equal(store.snapshot().quote, updated);
  assert.equal(store.snapshot().busy, false);
});

test("newer ownership callback beats a stale free result, even when follow-up fails", async () => {
  const { store, emit, native } = await shop();
  let release;
  native.ownership = () =>
    new Promise((resolve) => {
      release = resolve;
    });
  const check = store.retry();
  emit("owned");
  native.ownership = async () => {
    throw Error("offline");
  };
  release("free");
  await check;
  await settle();
  assert.equal(store.snapshot().owned, true);
  assert.equal(store.snapshot().known, false);
  assert.equal(store.snapshot().quote, null);
});

test("only an explicit restore or terminal result clears an interrupted submission", async () => {
  const { store, native, buys } = await shop({
    ownership: async () => "submitted",
  });
  native.ownership = async () => "free";
  await store.retry();
  await store.buy(original);
  assert.equal(buys.length, 0);
  assert.equal(store.snapshot().pending, true);
  await store.restore();
  assert.equal(store.snapshot().pending, false);
  await store.buy(original);
  assert.equal(buys.length, 1);
});

test("confirmed pending survives restore and later approval, refund and cancellation reconcile", async () => {
  const { store, native, emit, reads } = await shop({
    ownership: async () => "pending",
  });
  await store.restore();
  assert.equal(store.snapshot().pending, true);
  native.ownership = async () => "owned";
  emit("refresh");
  await settle();
  assert.equal(store.snapshot().owned, true);
  assert.equal(store.snapshot().pending, false);
  native.ownership = async (restore) => {
    reads.push(restore);
    return "free";
  };
  store.foreground(false);
  store.foreground(true);
  store.foreground(true);
  await settle();
  assert.equal(store.snapshot().owned, false);
  assert.equal(store.snapshot().quote, original);
  assert.deepEqual(reads, [false]);
  await store.buy(original);
  emit("cancelled");
  await settle();
  assert.equal(store.snapshot().pending, false);
  assert.equal(store.snapshot().notice, "cancelled");
});

test("foreground during store authentication preserves explicit restore and shares the price refresh", async () => {
  const { store, native } = await shop({ ownership: async () => "submitted" });
  let prices = 0;
  native.quote = async () => {
    prices++;
    return original;
  };
  native.ownership = async (restore) => {
    if (restore) {
      store.foreground(false);
      store.foreground(true);
    }
    return "free";
  };
  await store.restore();
  await settle();
  assert.equal(store.snapshot().pending, false);
  assert.equal(store.snapshot().notice, "none");
  assert.equal(prices, 1);
});
