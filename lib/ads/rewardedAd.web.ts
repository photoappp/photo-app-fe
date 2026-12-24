import { codexSideRewardPreview } from "./adBuildProfile";
import type {
  loadRewardedAd as NativeLoader,
  RewardedAdStatus,
} from "./rewardedAd";

export type { RewardedAdStatus };
type Handlers = Parameters<typeof NativeLoader>[0];

let handlers: Handlers | undefined;
let sequence = 0;
let presenting = false;

// The web preview has no native inventory to schedule.
export function setRewardedAccess(_owned: boolean, _until: number | null) {}

export function loadRewardedAd(next: Handlers) {
  handlers = next;
  next.onStatus(codexSideRewardPreview ? "ready" : "unavailable");
  return () => {
    if (handlers === next) handlers = undefined;
  };
}

export function isRewardedAdReady() {
  return codexSideRewardPreview && !!handlers && !presenting;
}

export function prepareExpiredRewardedAd() {}
export async function retryRewardedAd() {}

export function showRewardedAd() {
  const active = handlers;
  if (!active) return;
  if (
    !isRewardedAdReady() ||
    globalThis.document?.visibilityState !== "visible"
  ) {
    active.onShowFailed(null);
    return;
  }
  const id = ++sequence;
  presenting = true;
  try {
    active.onStatus("presenting");
    active.onShowStarted(id);
    active.onRewardEarned(id);
  } finally {
    presenting = false;
    active.onClosed(id);
    active.onStatus("ready");
  }
}
