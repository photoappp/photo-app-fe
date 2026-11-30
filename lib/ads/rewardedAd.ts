import * as Network from "expo-network";
import { AppState, Platform } from "react-native";
import { AdEventType, RewardedAd, RewardedAdEventType } from "react-native-google-mobile-ads";
import { AdUnitIds, hasAdUnitConfiguration } from "@/lib/ads/adUnitIds";
import {
  getAdsConsentState,
  retryAdsInitialization,
  subscribeToAdsConsent,
} from "@/lib/ads/adsConsent";

const RETRY_DELAYS_MS = [6000, 12000];
const AD_MAX_AGE_MS = 60 * 60 * 1000;
const SHOW_TO_OPEN_TIMEOUT_MS = 8000;

export type RewardedAdStatus =
  | "preparing" | "ready" | "unavailable" | "retryable" | "loadFailed" | "presenting";

type Failure = "load" | "expired" | "interrupted" | "privacyChanged" | "show";
type Slot = {
  state: "idle" | "loading" | "loaded" | "showing" | "failed";
  demanded: boolean;
  attempts: number;
  failures: number;
  retryAt: number;
  loadedAt: number;
  failure?: Failure;
  attempt?: Attempt;
};

type Attempt = {
  id: number;
  ad: RewardedAd;
  consentRevision: number;
  unsubscribe: () => void;
  showId?: number;
  opened: boolean;
  closed: boolean;
  earned: boolean;
};

type RewardedAdHandlers = {
  onRewardEarned: (id: number) => void;
  onClosed: (id: number) => void;
  onShowStarted: (id: number) => void;
  onOpened: (id: number) => void;
  onShowFailed: (id: number | null) => void;
  onOpenTimeout: (id: number) => void;
  onStatus: (status: RewardedAdStatus) => void;
};

function createSlot(demanded = false): Slot {
  return { state: "idle", demanded, attempts: 0, failures: 0, retryAt: 0, loadedAt: 0 };
}

let current = createSlot(true);
let next = createSlot();
let handlers: RewardedAdHandlers | null = null;
let presentation: Attempt | undefined;
let sequence = 0;
let consentRevision = 0;
let privacyOpen = false;
let recovering = false;
let connectivity: "checking" | "unknown" | "online" | "offline" = "checking";
let wakeTimer: ReturnType<typeof setTimeout> | undefined;
let openTimer: ReturnType<typeof setTimeout> | undefined;

function trace(slot: Slot, event: string, error?: unknown) {
  console.info("[RewardedAd]", {
    event,
    attempt: slot.attempt?.id,
    show: slot.attempt?.showId,
    slot: slot === current ? "current" : slot === next ? "next" : "completed",
    state: slot.state,
    requests: slot.attempts,
    platform: Platform.OS,
    timestamp: Date.now(),
    // Avoid SDK response objects or messages that may include request data.
    code: typeof error === "object" && error !== null && "code" in error
      ? error.code : undefined,
  });
}

function isExpired(slot: Slot) {
  return slot.state === "loaded" && Date.now() - slot.loadedAt >= AD_MAX_AGE_MS;
}

function canRequest() {
  const consent = getAdsConsentState();
  return hasAdUnitConfiguration && consent.allowed === true && !consent.privacyOptionsOpen &&
    AppState.currentState === "active" && connectivity !== "offline" &&
    connectivity !== "checking";
}

function isCurrentReady() {
  return !presentation && current.state === "loaded" && !isExpired(current) &&
    current.attempt?.ad.loaded === true && canRequest();
}

function publishStatus() {
  const consent = getAdsConsentState();
  let status: RewardedAdStatus = "unavailable";
  if (presentation) status = "presenting";
  else if (isCurrentReady()) status = "ready";
  else if (!hasAdUnitConfiguration || connectivity === "offline") status = "unavailable";
  else if (recovering || consent.allowed === null) status = "preparing";
  else if (consent.initializationFailed) status = "retryable";
  else if (consent.allowed) {
    if (current.failure === "load") status = "loadFailed";
    else if (current.failure === "privacyChanged") status = "preparing";
    else if (current.failure || isExpired(current)) status = "retryable";
    else if (current.demanded || current.state === "loading") status = "preparing";
  }
  handlers?.onStatus(status);
}

function releaseAttempt(slot: Slot) {
  slot.attempt?.unsubscribe();
  slot.attempt = undefined;
}

function failSlot(slot: Slot, failure: Failure) {
  releaseAttempt(slot);
  slot.state = "failed";
  slot.failure = failure;
  slot.demanded = false;
  slot.retryAt = 0;
}

function expire(slot: Slot) {
  if (isExpired(slot)) {
    trace(slot, "expired");
    failSlot(slot, "expired");
  } else if (slot.state === "loaded" && !slot.attempt?.ad.loaded) {
    trace(slot, "inventory-invalidated");
    failSlot(slot, "interrupted");
  }
}

function reconcile() {
  if (wakeTimer !== undefined) clearTimeout(wakeTimer);
  wakeTimer = undefined;
  if (!handlers) return;

  // Replace only inventory invalidated by a completed privacy change.
  // The native SDK still owns any earlier load until it reports an outcome.
  if (current.failure === "privacyChanged" && canRequest() && !presentation &&
      next.state !== "loading") {
    current = createSlot(true);
  }

  const deadlines: number[] = [];
  for (const slot of [current, next]) {
    expire(slot);
    if (slot.state === "loaded") deadlines.push(slot.loadedAt + AD_MAX_AGE_MS);
    if (slot.state !== "idle" || !slot.demanded || !canRequest()) continue;
    if (slot === current && presentation) continue;
    if (slot.retryAt > Date.now()) deadlines.push(slot.retryAt);
    else issueLoad(slot);
  }

  if (deadlines.length) {
    wakeTimer = setTimeout(reconcile, Math.max(0, Math.min(...deadlines) - Date.now()));
  }
  publishStatus();
}

function handleLoadError(slot: Slot, attempt: Attempt, error: unknown) {
  if (slot.attempt !== attempt || slot.state !== "loading") return;
  trace(slot, "load-error", error);
  if (attempt.consentRevision !== consentRevision) {
    failSlot(slot, "privacyChanged");
  } else {
    const retryDelay = RETRY_DELAYS_MS[slot.attempts - 1];
    slot.failures += 1;
    if (retryDelay === undefined) {
      failSlot(slot, slot.failures === 3 ? "load" : "interrupted");
    } else {
      releaseAttempt(slot);
      slot.state = "idle";
      slot.retryAt = Date.now() + retryDelay;
    }
  }
  // Synchronous SDK errors can occur inside reconcile's dispatch.
  queueMicrotask(reconcile);
}

function clearOpenTimer() {
  if (openTimer !== undefined) clearTimeout(openTimer);
  openTimer = undefined;
}

function handleShowError(slot: Slot, attempt: Attempt, error: unknown) {
  if (presentation !== attempt || attempt.showId === undefined) return;
  const showId = attempt.showId;
  trace(slot, "show-error", error);
  clearOpenTimer();
  presentation = undefined;
  const code = typeof error === "object" && error !== null && "code" in error
    ? error.code : undefined;
  // These bridge rejections occur before the native SDK receives show().
  if ((code === "null-activity" || code === "nil-vc") && attempt.ad.loaded) {
    attempt.showId = undefined;
    slot.state = "failed";
    slot.failure = "show";
  } else {
    failSlot(slot, "show");
  }
  handlers?.onShowFailed(showId);
  reconcile();
}

function issueLoad(slot: Slot) {
  const ad = RewardedAd.createForAdRequest(AdUnitIds.rewarded);
  const attempt: Attempt = {
    id: ++sequence,
    ad,
    consentRevision,
    unsubscribe: () => {},
    opened: false,
    closed: false,
    earned: false,
  };

  const unsubscribeEarned = ad.addAdEventListener(RewardedAdEventType.EARNED_REWARD, () => {
    if (attempt.showId === undefined || attempt.earned) return;
    attempt.earned = true;
    trace(slot, "earned");
    handlers?.onRewardEarned(attempt.showId);
    if (attempt.closed) unsubscribeEarned();
  });

  const lifecycleSubscriptions = [
    ad.addAdEventListener(RewardedAdEventType.LOADED, () => {
      if (slot.attempt !== attempt || slot.state !== "loading") return;
      trace(slot, "loaded");
      if (attempt.consentRevision !== consentRevision) {
        failSlot(slot, "privacyChanged");
      } else {
        slot.state = "loaded";
        slot.demanded = false;
        slot.loadedAt = Date.now();
      }
      reconcile();
    }),
    ad.addAdEventListener(AdEventType.OPENED, () => {
      if (presentation !== attempt || attempt.opened || attempt.showId === undefined) return;
      attempt.opened = true;
      clearOpenTimer();
      trace(slot, "opened");
      if (attempt.consentRevision === consentRevision && next.state === "idle") {
        next.demanded = true;
      }
      handlers?.onOpened(attempt.showId);
      reconcile();
    }),
    ad.addAdEventListener(AdEventType.ERROR, (error) => {
      if (presentation === attempt) handleShowError(slot, attempt, error);
      else handleLoadError(slot, attempt, error);
    }),
    ad.addAdEventListener(AdEventType.CLOSED, () => {
      if (presentation !== attempt || attempt.showId === undefined) return;
      trace(slot, "closed");
      attempt.closed = true;
      clearOpenTimer();
      presentation = undefined;
      // The SDK does not expose a terminal reward callback for an unearned
      // dismissal. Keep only the earned listener for a genuine late callback.
      lifecycleSubscriptions.forEach((unsubscribe) => unsubscribe());
      if (attempt.earned) unsubscribeEarned();
      current = next;
      next = createSlot();
      if (current.state === "idle" && !current.demanded) {
        failSlot(current, "interrupted");
      }
      handlers?.onClosed(attempt.showId);
      reconcile();
    }),
  ];
  attempt.unsubscribe = () => {
    lifecycleSubscriptions.forEach((unsubscribe) => unsubscribe());
    unsubscribeEarned();
  };
  slot.attempt = attempt;
  slot.state = "loading";
  slot.attempts += 1;
  slot.retryAt = 0;
  trace(slot, "load");
  try {
    ad.load();
  } catch (error) {
    handleLoadError(slot, attempt, error);
  }
}

export function loadRewardedAd(nextHandlers: RewardedAdHandlers) {
  handlers = nextHandlers;
  let enabled = true;
  let networkRevision = 0;
  connectivity = "checking";

  function applyNetwork(state: Network.NetworkState) {
    if (state.isConnected === true && state.isInternetReachable !== false) connectivity = "online";
    else if (state.type === Network.NetworkStateType.UNKNOWN) connectivity = "unknown";
    else if (state.isConnected === false || state.isInternetReachable === false) {
      connectivity = "offline";
    } else connectivity = "unknown";
    reconcile();
  }

  function refreshNetwork(lastEvent: Network.NetworkState = {}) {
    const revision = ++networkRevision;
    void Network.getNetworkStateAsync().then(
      (state) => { if (enabled && revision === networkRevision) applyNetwork(state); },
      () => { if (enabled && revision === networkRevision) applyNetwork(lastEvent); },
    );
  }

  const networkSubscription = Network.addNetworkStateListener((state) => {
    // A transition event can still describe the previous network. Hold dispatch
    // until the latest query settles rather than starting work from that event.
    connectivity = "checking";
    reconcile();
    refreshNetwork(state);
  });
  const foregroundSubscription = AppState.addEventListener("change", (state) => {
    if (state === "active") {
      connectivity = "checking";
      refreshNetwork();
    }
    reconcile();
  });
  const unsubscribeConsent = subscribeToAdsConsent(() => {
    const consent = getAdsConsentState();
    if (consent.privacyOptionsOpen && !privacyOpen) {
      consentRevision += 1;
      for (const slot of [current, next]) {
        if (slot.state === "loaded" || (slot.state === "failed" && slot.attempt) ||
            (slot.state === "idle" && (slot.attempts > 0 || (slot === next && slot.demanded)))) {
          failSlot(slot, "privacyChanged");
        }
      }
    }
    privacyOpen = consent.privacyOptionsOpen;
    reconcile();
  });

  refreshNetwork();
  reconcile();

  return () => {
    enabled = false;
    networkSubscription.remove();
    foregroundSubscription.remove();
    unsubscribeConsent();
    handlers = null;
    if (wakeTimer !== undefined) clearTimeout(wakeTimer);
    wakeTimer = undefined;
    // App-root remounts must not reset in-flight SDK work or retry deadlines.
  };
}

export function isRewardedAdReady() {
  expire(current);
  publishStatus();
  return isCurrentReady();
}

export function prepareExpiredRewardedAd() {
  expire(current);
  if (!presentation && current.failure === "expired") {
    const consent = getAdsConsentState();
    if (hasAdUnitConfiguration && !consent.privacyOptionsOpen &&
        consent.allowed === true && AppState.currentState === "active") {
      current = createSlot(true);
    }
  }
  reconcile();
}

export async function retryRewardedAd() {
  const consent = getAdsConsentState();
  if (!handlers || recovering || presentation || !hasAdUnitConfiguration ||
      (current.failure === "privacyChanged" && (!consent.initializationFailed || next.state === "loading")) ||
      AppState.currentState !== "active" || connectivity === "offline" ||
      consent.privacyOptionsOpen || (!consent.allowed && !consent.initializationFailed)) return;

  expire(current);
  if (current.state === "loading" || current.state === "loaded" ||
      (current.demanded && !consent.initializationFailed)) return;
  recovering = true;
  publishStatus();
  try {
    if (consent.initializationFailed && !(await retryAdsInitialization())) return;
    if (current.failure === "show" && current.attempt?.ad.loaded &&
        current.attempt.consentRevision === consentRevision &&
        Date.now() - current.loadedAt < AD_MAX_AGE_MS) {
      current.state = "loaded";
      current.failure = undefined;
      return;
    }
    if (current.failure === "show" && (next.demanded || next.state !== "idle")) {
      releaseAttempt(current);
      current = next;
      next = createSlot();
      expire(current);
    }
    if (current.state === "failed" || (current.state === "idle" && !current.demanded)) {
      releaseAttempt(current);
      current = createSlot(true);
    }
  } finally {
    recovering = false;
    reconcile();
  }
}

export function showRewardedAd() {
  if (!isRewardedAdReady() || !current.attempt) {
    trace(current, "show-blocked");
    handlers?.onShowFailed(null);
    return;
  }

  const slot = current;
  const attempt = current.attempt;
  const showId = ++sequence;
  current.state = "showing";
  presentation = attempt;
  attempt.showId = showId;
  handlers?.onShowStarted(showId);
  publishStatus();
  trace(slot, "show");

  openTimer = setTimeout(() => {
    openTimer = undefined;
    if (presentation !== attempt || attempt.opened) return;
    trace(slot, "open-timeout");
    handlers?.onOpenTimeout(showId);
  }, SHOW_TO_OPEN_TIMEOUT_MS);

  try {
    void attempt.ad.show({ immersiveModeEnabled: Platform.OS === "android" })
      .catch((error) => handleShowError(slot, attempt, error));
  } catch (error) {
    handleShowError(slot, attempt, error);
  }
}
