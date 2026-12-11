import AsyncStorage from "@react-native-async-storage/async-storage";
import { AppState } from "react-native";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import RewardPopup from "@/components/RewardPopup";
import { codexSideRewardPreview, earnedAccessDurationMs, earnedAccessStorageKey } from "@/lib/ads/adBuildProfile";
import {
  isRewardedAdReady,
  loadRewardedAd,
  prepareExpiredRewardedAd,
  retryRewardedAd,
  type RewardedAdStatus,
  showRewardedAd,
} from "@/lib/ads/rewardedAd";

// The extended-date prompt may be requested while its date sheet is closing.
const POPUP_OPEN_DELAY_MS = 350;

type RewardFeatureKey = "map" | "olderPhotos" | "location";

type PendingAccess = {
  feature: RewardFeatureKey;
  resolve: (granted: boolean) => void;
  attemptId?: number;
  earned: boolean;
  dismissed: boolean;
  prepareOnOpen: boolean;
};

interface RewardGateContextType {
  isUnlocked: boolean;
  unlockedUntil: number;
  locationUnlockedUntil: number;
  requestAccess: (feature: RewardFeatureKey, signal?: AbortSignal) => Promise<boolean>;
}

const RewardGateContext = createContext<RewardGateContextType | undefined>(undefined);

function afterDismissal(callback: () => void) {
  let frame: number | undefined;
  const schedule = () => {
    if (AppState.currentState !== "active" || frame !== undefined) return;
    frame = requestAnimationFrame(() => {
      frame = undefined;
      if (AppState.currentState !== "active") return;
      subscription.remove();
      callback();
    });
  };
  const subscription = AppState.addEventListener("change", schedule);
  schedule();
  return () => {
    subscription.remove();
    if (frame !== undefined) cancelAnimationFrame(frame);
  };
}

export function RewardGateProvider({ children }: { children: ReactNode }) {
  const [unlockedUntil, setUnlockedUntil] = useState(0);
  const [feature, setFeature] = useState<RewardFeatureKey | null>(null);
  const [popupVisible, setPopupVisible] = useState(false);
  const [adStatus, setAdStatus] = useState<RewardedAdStatus>("preparing");
  const [openTimedOut, setOpenTimedOut] = useState(false);
  const earnedUntil = useRef(0);
  const restore = useRef<Promise<void> | null>(null);
  const pending = useRef<PendingAccess | null>(null);
  const waitingForCommit = useRef(false);
  const presentationInFlight = useRef(false);
  const popupTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const cancelAfterDismissal = useRef<(() => void) | undefined>(undefined);

  const restoreEarnedAccess = useCallback(() => {
    if (codexSideRewardPreview) return Promise.resolve();
    restore.current ??= AsyncStorage.getItem(earnedAccessStorageKey)
      .then((stored) => {
        const until = Number(stored);
        if (!Number.isFinite(until) || until <= Date.now() || until <= earnedUntil.current) return;
        earnedUntil.current = until;
        setUnlockedUntil(until);
      })
      .catch((error) => console.warn("[RewardGate] earned unlock restore failed", error));
    return restore.current;
  }, []);

  const finishPending = useCallback((granted: boolean) => {
    if (popupTimer.current !== undefined) clearTimeout(popupTimer.current);
    popupTimer.current = undefined;
    const access = pending.current;
    pending.current = null;
    setPopupVisible(false);
    setFeature(null);
    access?.resolve(granted);
  }, []);

  useEffect(() => {
    void restoreEarnedAccess();
    const stopRewarded = loadRewardedAd({
      onStatus: setAdStatus,
      onShowStarted: (id) => {
        if (pending.current) pending.current.attemptId = id;
      },
      onOpened: (id) => {
        if (pending.current?.attemptId !== id) return;
        setOpenTimedOut(false);
        setPopupVisible(false);
      },
      onOpenTimeout: (id) => {
        if (pending.current?.attemptId !== id) return;
        setOpenTimedOut(true);
        setPopupVisible(true);
      },
      onShowFailed: (id) => {
        presentationInFlight.current = false;
        setOpenTimedOut(false);
        if (pending.current && (id === null || pending.current.attemptId === id)) {
          setPopupVisible(true);
        }
      },
      onRewardEarned: (id) => {
        const until = Date.now() + earnedAccessDurationMs;
        earnedUntil.current = until;
        setUnlockedUntil(until);
        if (!codexSideRewardPreview) {
          void AsyncStorage.setItem(earnedAccessStorageKey, String(until)).catch((error) => {
            console.warn("[RewardGate] earned unlock persist failed", error);
          });
        }

        const access = pending.current;
        if (access?.attemptId !== id) return;
        access.earned = true;
        if (access.dismissed && !presentationInFlight.current && !waitingForCommit.current) {
          finishPending(true);
        }
      },
      onClosed: (id) => {
        cancelAfterDismissal.current?.();
        cancelAfterDismissal.current = afterDismissal(() => {
          cancelAfterDismissal.current = undefined;
          presentationInFlight.current = false;
          setOpenTimedOut(false);
          const access = pending.current;
          if (access?.attemptId !== id) return;
          access.dismissed = true;
          if (access.earned) finishPending(true);
          else setPopupVisible(true);
        });
      },
    });
    return () => {
      stopRewarded();
      if (popupTimer.current !== undefined) clearTimeout(popupTimer.current);
      popupTimer.current = undefined;
      cancelAfterDismissal.current?.();
      cancelAfterDismissal.current = undefined;
      waitingForCommit.current = false;
      presentationInFlight.current = false;
      pending.current?.resolve(false);
      pending.current = null;
    };
  }, [finishPending, restoreEarnedAccess]);

  useEffect(() => {
    if (!unlockedUntil) return;
    const remaining = unlockedUntil - Date.now();
    if (remaining <= 0) {
      setUnlockedUntil(0);
      return;
    }
    const timer = setTimeout(() => setUnlockedUntil(0), remaining);
    return () => clearTimeout(timer);
  }, [unlockedUntil]);

  const requestAccess = useCallback(async (requestedFeature: RewardFeatureKey, signal?: AbortSignal) => {
    await restoreEarnedAccess();
    if (signal?.aborted || presentationInFlight.current || waitingForCommit.current ||
        pending.current?.feature === "location") return false;
    if (earnedUntil.current > Date.now()) return true;
    pending.current?.resolve(false);
    if (popupTimer.current !== undefined) clearTimeout(popupTimer.current);
    popupTimer.current = undefined;
    setFeature(requestedFeature);
    setOpenTimedOut(false);

    return new Promise<boolean>((resolve) => {
      const abort = () => {
        if (pending.current !== access) return;
        waitingForCommit.current = false;
        finishPending(false);
      };
      const access: PendingAccess = {
        feature: requestedFeature,
        earned: false,
        dismissed: false,
        prepareOnOpen: true,
        resolve: (granted) => {
          signal?.removeEventListener("abort", abort);
          resolve(granted);
        },
      };
      pending.current = access;
      signal?.addEventListener("abort", abort);
      if (requestedFeature === "olderPhotos") {
        popupTimer.current = setTimeout(() => {
          popupTimer.current = undefined;
          setPopupVisible(true);
        }, POPUP_OPEN_DELAY_MS);
      } else {
        setPopupVisible(true);
      }
    });
  }, [finishPending, restoreEarnedAccess]);

  useLayoutEffect(() => {
    const access = pending.current;
    if (!popupVisible || !access?.prepareOnOpen) return;
    access.prepareOnOpen = false;
    prepareExpiredRewardedAd();
  }, [popupVisible, feature]);

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active" || !waitingForCommit.current) return;
      waitingForCommit.current = false;
      finishPending(false);
    });
    return () => subscription.remove();
  }, [finishPending]);

  // Every reachable reward popup is an unanimated overlay in the app view.
  // Its removal commit precedes the one frame that dispatches the SDK show.
  useLayoutEffect(() => {
    if (popupVisible || !waitingForCommit.current) return;
    const frame = requestAnimationFrame(() => {
      if (!waitingForCommit.current) return;
      waitingForCommit.current = false;
      if (!pending.current || AppState.currentState !== "active") {
        finishPending(false);
        return;
      }
      pending.current.attemptId = undefined;
      pending.current.dismissed = false;
      presentationInFlight.current = true;
      showRewardedAd();
    });
    return () => cancelAnimationFrame(frame);
  }, [popupVisible, finishPending]);

  const watchAd = () => {
    if (!pending.current || !popupVisible || presentationInFlight.current ||
        waitingForCommit.current || !isRewardedAdReady()) return;
    waitingForCommit.current = true;
    setPopupVisible(false);
  };

  const closePopup = () => {
    waitingForCommit.current = false;
    finishPending(false);
  };

  const retryAd = () => {
    if (!pending.current || !popupVisible || waitingForCommit.current ||
        presentationInFlight.current) return;
    void retryRewardedAd();
  };

  const value = useMemo<RewardGateContextType>(() => ({
    isUnlocked: unlockedUntil > Date.now(),
    unlockedUntil,
    locationUnlockedUntil: unlockedUntil,
    requestAccess,
  }), [unlockedUntil, requestAccess]);

  const status = openTimedOut ? "unavailable" : adStatus;
  return (
    <RewardGateContext.Provider value={value}>
      {children}
      <RewardPopup
        visible={popupVisible}
        isLocation={feature === "location"}
        status={status}
        onRetry={retryAd}
        onWatchAd={watchAd}
        onClose={closePopup}
      />
    </RewardGateContext.Provider>
  );
}

export function useRewardGate() {
  const ctx = useContext(RewardGateContext);
  if (!ctx) throw new Error("useRewardGate must be used within a RewardGateProvider");
  return ctx;
}
