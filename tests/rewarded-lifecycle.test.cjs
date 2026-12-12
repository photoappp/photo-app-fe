const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { runInNewContext } = require("node:vm");
const ts = require("typescript");

const source = path.resolve(__dirname, "../lib/ads/rewardedAd.ts");
const { outputText } = ts.transpileModule(readFileSync(source, "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS },
  fileName: source,
});

function createHarness() {
  let time = 1;
  let nextTimer = 0;
  let consent = {
    allowed: true,
    privacyOptionsOpen: false,
    initializationFailed: false,
  };
  let status;
  let consentListener;
  const timers = new Map();
  const ads = [];
  const rewards = [];
  const shows = [];
  const closed = [];
  const exports = {};
  const adEvents = { OPENED: "opened", CLOSED: "closed", ERROR: "error" };
  const rewardedEvents = { LOADED: "loaded", EARNED_REWARD: "earned" };
  const dependencies = {
    "expo-network": {
      NetworkStateType: { UNKNOWN: "unknown" },
      getNetworkStateAsync: async () => ({ isConnected: true }),
      addNetworkStateListener: () => ({ remove() {} }),
    },
    "react-native": {
      Platform: { OS: "android" },
      AppState: {
        currentState: "active",
        addEventListener: () => ({ remove() {} }),
      },
    },
    "react-native-google-mobile-ads": {
      AdEventType: adEvents,
      RewardedAdEventType: rewardedEvents,
      RewardedAd: {
        createForAdRequest() {
          const listeners = new Map();
          const ad = {
            loaded: false,
            loads: 0,
            shows: 0,
            callback: (event) => listeners.get(event),
            emit(event) {
              if (event === "loaded") ad.loaded = true;
              if (event === "error" || event === "closed") ad.loaded = false;
              listeners.get(event)?.();
            },
            addAdEventListener(event, callback) {
              listeners.set(event, callback);
              return () => listeners.delete(event);
            },
            load() {
              ad.loads += 1;
            },
            async show() {
              ad.shows += 1;
            },
          };
          ads.push(ad);
          return ad;
        },
      },
    },
    "@/lib/ads/adUnitIds": {
      AdUnitIds: { rewarded: "local-fixture" },
      hasAdUnitConfiguration: true,
    },
    "@/lib/ads/adsConsent": {
      getAdsConsentState: () => consent,
      subscribeToAdsConsent(listener) {
        consentListener = listener;
        return () => {
          consentListener = undefined;
        };
      },
      retryAdsInitialization: async () => false,
    },
  };
  const network = {};
  const networkSource = readFileSync(
    path.join(path.dirname(source), "adNetwork.ts"),
    "utf8",
  );
  runInNewContext(
    ts.transpileModule(networkSource, {
      compilerOptions: { module: ts.ModuleKind.CommonJS },
    }).outputText,
    { exports: network, require: (name) => dependencies[name] },
  );
  dependencies["@/lib/ads/adNetwork"] = network;
  runInNewContext(outputText, {
    exports,
    require(name) {
      assert.ok(Object.hasOwn(dependencies, name), name);
      return dependencies[name];
    },
    console: { info() {} },
    queueMicrotask,
    Date: { now: () => time },
    setTimeout(callback, delay) {
      timers.set(++nextTimer, { callback, dueAt: time + delay });
      return nextTimer;
    },
    clearTimeout: (id) => timers.delete(id),
  });
  const stop = exports.loadRewardedAd({
    onRewardEarned: (id) => rewards.push(id),
    onShowStarted: (id) => shows.push(id),
    onClosed: (id) => closed.push(id),
    onOpened() {},
    onShowFailed() {},
    onOpenTimeout() {},
    onStatus: (value) => {
      status = value;
    },
  });
  return {
    ads,
    rewards,
    shows,
    closed,
    stop,
    status: () => status,
    retry: exports.retryRewardedAd,
    show: exports.showRewardedAd,
    consent(allowed, privacyOptionsOpen) {
      consent = { ...consent, allowed, privacyOptionsOpen };
      consentListener();
    },
    async advance(ms) {
      time += ms;
      for (const [id, timer] of timers) {
        if (timer.dueAt > time) continue;
        timers.delete(id);
        timer.callback();
      }
      await flush();
    },
  };
}

async function flush() {
  await Promise.resolve();
  await Promise.resolve();
}

test("eligible privacy close replaces an invalidated ad once after its own SDK result", async (t) => {
  const h = createHarness();
  t.after(h.stop);
  await flush();
  const [old] = h.ads;
  const staleLoaded = old.callback("loaded");
  h.consent(null, true);
  h.consent(false, false);
  assert.equal(h.ads.length, 1);

  h.consent(null, true);
  h.consent(true, false);
  h.consent(true, false);
  await h.retry();
  assert.equal(h.ads.length, 1);

  old.emit("loaded");
  assert.equal(h.ads.length, 2);
  staleLoaded();
  assert.equal(h.status(), "preparing");
  h.ads[1].emit("loaded");
  assert.equal(h.status(), "ready");
  assert.deepEqual(
    h.ads.map((ad) => [ad.loads, ad.shows]),
    [
      [1, 0],
      [1, 0],
    ],
  );
});

test("an eligible privacy close replaces ready inventory but does not restart a spent load budget", async (t) => {
  const h = createHarness();
  t.after(h.stop);
  await flush();
  h.ads[0].emit("loaded");
  h.consent(null, true);
  h.consent(true, false);
  assert.equal(h.ads.length, 2);

  h.ads[1].emit("error");
  await flush();
  await h.advance(6000);
  h.ads[2].emit("error");
  await flush();
  await h.advance(12000);
  h.ads[3].emit("error");
  await flush();
  assert.equal(h.status(), "loadFailed");
  h.consent(null, true);
  h.consent(true, false);
  assert.equal(h.ads.length, 4);
  assert.equal(h.status(), "loadFailed");
});

test("close never grants a reward, and duplicate late reward stays with the original show", async (t) => {
  const h = createHarness();
  t.after(h.stop);
  await flush();
  const [first] = h.ads;
  first.emit("loaded");
  h.show();
  first.emit("opened");
  const lateReward = first.callback("earned");
  h.ads[1].emit("loaded");
  first.emit("closed");
  assert.deepEqual(h.closed, [h.shows[0]]);
  assert.deepEqual(h.rewards, []);

  h.show();
  lateReward();
  lateReward();
  assert.deepEqual(h.rewards, [h.shows[0]]);
  h.ads[1].emit("earned");
  assert.deepEqual(h.rewards, h.shows);
});
