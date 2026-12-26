import { getAdNetwork, subscribeAdNetwork } from "@/lib/ads/adNetwork";
import { recordAnalyticsEvent } from "../analytics";
import { earnedAccessDurationMs } from "./adBuildProfile";
import { AppState, Platform } from "react-native";
import {
  AdEventType,
  RewardedAd,
  RewardedAdEventType,
} from "react-native-google-mobile-ads";
import { AdUnitIds, hasAdUnitConfiguration } from "@/lib/ads/adUnitIds";
import {
  getAdsConsentState,
  retryAdsInitialization,
  subscribeToAdsConsent,
} from "@/lib/ads/adsConsent";

const RETRY_DELAYS_MS = [6000, 12000];
const AD_MAX_AGE_MS = 60 * 60 * 1000;
const SHOW_TO_OPEN_TIMEOUT_MS = 8000;
const PREPARE_AHEAD_MS = 5 * 60 * 1000;

export type RewardedAdStatus =
  | "preparing"
  | "ready"
  | "unavailable"
  | "retryable"
  | "loadFailed"
  | "presenting";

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
  startedAt: number;
  shownAt?: number;
  cancelReward?: () => void;
};

type RewardedAdHandlers = {
  onRewardEarned: (id: number, until?: number) => void;
  onClosed: (id: number) => void;
  onShowStarted: (id: number) => void;
  onOpened: (id: number) => void;
  onShowFailed: (id: number | null) => void;
  onOpenTimeout: (id: number) => void;
  onStatus: (status: RewardedAdStatus) => void;
};

function createSlot(demanded = false): Slot {
  return {
    state: "idle",
    demanded,
    attempts: 0,
    failures: 0,
    retryAt: 0,
    loadedAt: 0,
  };
}

let current = createSlot(true);
let next = createSlot();
let handlers: RewardedAdHandlers | null = null;
let presentation: Attempt | undefined;
let sequence = 0;
let consentRevision = 0;
let privacyOpen = false;
let recovering = false;
let pro = false;
let accessUntil: number | null = null;
let wakeTimer: ReturnType<typeof setTimeout> | undefined;
let openTimer: ReturnType<typeof setTimeout> | undefined;

function trace(slot: Slot, event: string, error?: unknown) {
  const start = slot.attempt?.shownAt ?? slot.attempt?.startedAt;
  console.info("[RewardedAd]", {
    event,
    attempt: slot.attempt?.id,
    show: slot.attempt?.showId,
    slot: slot === current ? "current" : slot === next ? "next" : "completed",
    state: slot.state,
    requests: slot.attempts,
    platform: Platform.OS,
    timestamp: Date.now(),
    elapsedMs: start === undefined ? undefined : Date.now() - start,
    // Avoid SDK response objects or messages that may include request data.
    code:
      typeof error === "object" && error !== null && "code" in error
        ? error.code
        : undefined,
  });
}

export function setRewardedAccess(owned: boolean, until: number | null) {
  if (pro === owned && accessUntil === until) return;
  pro = owned;
  accessUntil = until;
  trace(
    current,
    pro ? "pro-paused" : until === null ? "checking-access" : "access-updated",
  );
  reconcile();
}

function isExpired(slot: Slot) {
  return slot.state === "loaded" && Date.now() - slot.loadedAt >= AD_MAX_AGE_MS;
}

function canRequest() {
  const consent = getAdsConsentState();
  return (
    !pro &&
    accessUntil !== null &&
    accessUntil - Date.now() <= PREPARE_AHEAD_MS &&
    hasAdUnitConfiguration &&
    consent.allowed === true &&
    !consent.privacyOptionsOpen &&
    AppState.currentState === "active" &&
    getAdNetwork() !== "offline" &&
    getAdNetwork() !== "checking"
  );
}

function isCurrentReady() {
  return (
    accessUntil !== null &&
    accessUntil <= Date.now() &&
    !presentation &&
    current.state === "loaded" &&
    !isExpired(current) &&
    current.attempt?.ad.loaded === true &&
    canRequest()
  );
}

function publishStatus() {
  const consent = getAdsConsentState();
  let status: RewardedAdStatus = "unavailable";
  if (presentation) status = "presenting";
  else if (accessUntil === null) status = "preparing";
  else if (isCurrentReady()) status = "ready";
  else if (!hasAdUnitConfiguration || getAdNetwork() === "offline")
    status = "unavailable";
  else if (recovering || consent.allowed === null) status = "preparing";
  else if (consent.initializationFailed) status = "retryable";
  else if (consent.allowed) {
    if (current.failure === "load") status = "loadFailed";
    else if (current.failure === "privacyChanged") status = "preparing";
    else if (current.failure || isExpired(current)) status = "retryable";
    else if (current.demanded || current.state === "loading")
      status = "preparing";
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

  const delay = (accessUntil ?? 0) - Date.now() - PREPARE_AHEAD_MS;
  if (pro || accessUntil === null || delay > 0) {
    // Let native loads settle and keep genuine show callbacks attached.
    // Preserve retry budgets and terminal errors across entitlement changes.
    for (const slot of [current, next]) {
      if (slot.state !== "loaded") continue;
      trace(slot, pro ? "discard-pro" : "discard-benefit");
      releaseAttempt(slot);
      Object.assign(slot, createSlot(true));
    }
    if (!pro && accessUntil !== null && delay > 0) {
      wakeTimer = setTimeout(reconcile, Math.min(delay, 2147483647));
    }
    publishStatus();
    return;
  }

  // Replace only inventory invalidated by a completed privacy change.
  // The native SDK still owns any earlier load until it reports an outcome.
  if (
    current.failure === "privacyChanged" &&
    canRequest() &&
    !presentation &&
    next.state !== "loading"
  ) {
    current = createSlot(true);
  }

  const deadlines: number[] = [];
  for (const slot of [current, next]) {
    expire(slot);
    if (slot.state === "loaded") deadlines.push(slot.loadedAt + AD_MAX_AGE_MS);
    if (slot.state !== "idle" || !slot.demanded || !canRequest()) continue;
    if (slot === current && presentation) continue;
    // OPENED owns next demand. A two-hour grant outlives the creative.
    if (slot === next && presentation && earnedAccessDurationMs > AD_MAX_AGE_MS)
      continue;
    if (slot.retryAt > Date.now()) deadlines.push(slot.retryAt);
    else issueLoad(slot);
  }

  if (deadlines.length) {
    wakeTimer = setTimeout(
      reconcile,
      Math.max(0, Math.min(...deadlines) - Date.now()),
    );
  }
  publishStatus();
}

function handleLoadError(slot: Slot, attempt: Attempt, error: unknown) {
  if (slot.attempt !== attempt || slot.state !== "loading") return;
  trace(slot, "load-error", error);
  if (attempt.consentRevision === consentRevision)
    void recordAnalyticsEvent("rewarded_ad_failed");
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
  attempt.cancelReward?.();
  attempt.cancelReward = undefined;
  clearOpenTimer();
  presentation = undefined;
  const code =
    typeof error === "object" && error !== null && "code" in error
      ? error.code
      : undefined;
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

// A late reward needs only its original show identity, never the slot or the UI.
function listenForReward(
  ad: RewardedAd,
  id: number,
  showId: number,
  shownAt: number,
) {
  let listening = true;
  const cancel = () => {
    if (!listening) return;
    listening = false;
    unsubscribe();
  };
  const unsubscribe = ad.addAdEventListener(
    RewardedAdEventType.EARNED_REWARD,
    () => {
      if (!listening) return;
      cancel();
      const now = Date.now();
      accessUntil = now + earnedAccessDurationMs;
      void recordAnalyticsEvent("rewarded_ad_earned");
      console.info("[RewardedAd]", {
        event: "earned",
        attempt: id,
        show: showId,
        timestamp: now,
        elapsedMs: now - shownAt,
        afterClose: presentation?.showId !== showId,
        platform: Platform.OS,
      });
      handlers?.onRewardEarned(showId, accessUntil);
      reconcile();
    },
  );
  return cancel;
}

function issueLoad(slot: Slot) {
  const ad = RewardedAd.createForAdRequest(AdUnitIds.rewarded);
  const attempt: Attempt = {
    id: ++sequence,
    ad,
    consentRevision,
    unsubscribe: () => {},
    opened: false,
    startedAt: Date.now(),
  };

  const lifecycleSubscriptions = [
    ad.addAdEventListener(RewardedAdEventType.LOADED, () => {
      if (slot.attempt !== attempt || slot.state !== "loading") return;
      trace(slot, "loaded");
      if (attempt.consentRevision !== consentRevision) {
        failSlot(slot, "privacyChanged");
      } else {
        slot.state = "loaded";
        void recordAnalyticsEvent("rewarded_ad_loaded");
        slot.demanded = false;
        slot.loadedAt = Date.now();
      }
      reconcile();
    }),
    ad.addAdEventListener(AdEventType.OPENED, () => {
      if (
        presentation !== attempt ||
        attempt.opened ||
        attempt.showId === undefined
      )
        return;
      attempt.opened = true;
      clearOpenTimer();
      trace(slot, "opened");
      if (
        attempt.consentRevision === consentRevision &&
        next.state === "idle"
      ) {
        next.demanded = true;
        if (earnedAccessDurationMs > AD_MAX_AGE_MS)
          trace(next, "deferred-until-outcome");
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
      clearOpenTimer();
      presentation = undefined;
      // The SDK does not expose a terminal reward callback for an unearned
      // dismissal. Keep only the earned listener for a genuine late callback.
      lifecycleSubscriptions.splice(0).forEach((unsubscribe) => unsubscribe());
      slot.attempt = undefined;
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
    attempt.cancelReward?.();
  };
  slot.attempt = attempt;
  slot.state = "loading";
  slot.attempts += 1;
  slot.retryAt = 0;
  trace(slot, "load");
  try {
    void recordAnalyticsEvent("rewarded_ad_requested");
    ad.load();
  } catch (error) {
    handleLoadError(slot, attempt, error);
  }
}

export function loadRewardedAd(nextHandlers: RewardedAdHandlers) {
  handlers = nextHandlers;
  const unsubscribeNetwork = subscribeAdNetwork(reconcile);
  const unsubscribeConsent = subscribeToAdsConsent(() => {
    const consent = getAdsConsentState();
    if (consent.privacyOptionsOpen && !privacyOpen) {
      consentRevision += 1;
      for (const slot of [current, next]) {
        if (
          slot.state === "loaded" ||
          (slot.state === "failed" && slot.attempt) ||
          (slot.state === "idle" &&
            (slot.attempts > 0 || (slot === next && slot.demanded)))
        ) {
          failSlot(slot, "privacyChanged");
        }
      }
    }
    privacyOpen = consent.privacyOptionsOpen;
    reconcile();
  });

  reconcile();

  return () => {
    unsubscribeNetwork();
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
    if (
      hasAdUnitConfiguration &&
      !consent.privacyOptionsOpen &&
      consent.allowed === true &&
      AppState.currentState === "active"
    ) {
      current = createSlot(true);
    }
  }
  reconcile();
}

export async function retryRewardedAd() {
  const consent = getAdsConsentState();
  if (
    pro ||
    accessUntil === null ||
    accessUntil > Date.now() ||
    !handlers ||
    recovering ||
    presentation ||
    !hasAdUnitConfiguration ||
    (current.failure === "privacyChanged" &&
      (!consent.initializationFailed || next.state === "loading")) ||
    AppState.currentState !== "active" ||
    getAdNetwork() === "offline" ||
    consent.privacyOptionsOpen ||
    (!consent.allowed && !consent.initializationFailed)
  )
    return;

  expire(current);
  if (
    current.state === "loading" ||
    current.state === "loaded" ||
    (current.demanded && !consent.initializationFailed)
  )
    return;
  recovering = true;
  publishStatus();
  try {
    if (consent.initializationFailed && !(await retryAdsInitialization()))
      return;
    if (
      current.failure === "show" &&
      current.attempt?.ad.loaded &&
      current.attempt.consentRevision === consentRevision &&
      Date.now() - current.loadedAt < AD_MAX_AGE_MS
    ) {
      current.state = "loaded";
      current.failure = undefined;
      return;
    }
    if (
      current.failure === "show" &&
      (next.demanded || next.state !== "idle")
    ) {
      releaseAttempt(current);
      current = next;
      next = createSlot();
      expire(current);
    }
    if (
      current.state === "failed" ||
      (current.state === "idle" && !current.demanded)
    ) {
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
  attempt.shownAt = Date.now();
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
    attempt.cancelReward = listenForReward(
      attempt.ad,
      attempt.id,
      showId,
      attempt.shownAt,
    );
    void attempt.ad
      .show({ immersiveModeEnabled: Platform.OS === "android" })
      .catch((error) => handleShowError(slot, attempt, error));
  } catch (error) {
    handleShowError(slot, attempt, error);
  }
}
