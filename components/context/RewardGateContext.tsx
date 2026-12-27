import AsyncStorage from "@react-native-async-storage/async-storage";
import { router } from "expo-router";
import { Animated, AppState, Easing, Platform, StyleSheet } from "react-native";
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
import { usePro } from "@/components/usePro";
import {
  codexSideRewardPreview,
  earnedAccessDurationMs,
  earnedAccessStorageKey,
} from "@/lib/ads/adBuildProfile";
import {
  isRewardedAdReady,
  loadRewardedAd,
  prepareExpiredRewardedAd,
  retryRewardedAd,
  setRewardedAccess,
  type RewardedAdStatus,
  showRewardedAd,
} from "@/lib/ads/rewardedAd";

// Map and location search share a grant. Date and time filters are always free.
type RewardFeatureKey = "map" | "location";

type PendingAccess = {
  feature: RewardFeatureKey;
  resolve: (granted: boolean) => void;
  attemptId?: number;
  earned: boolean;
  dismissed: boolean;
  prepareOnOpen: boolean;
};

interface RewardGateContextType {
  finishShopTransition: () => void;
  isAdTransitionActive: () => boolean;
  locationUnlockedUntil: number;
  showSettingsBanner: boolean;
  requestAccess: (
    feature: RewardFeatureKey,
    signal?: AbortSignal,
  ) => Promise<boolean>;
}

const RewardGateContext = createContext<RewardGateContextType | undefined>(
  undefined,
);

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

// An entry animation can pause behind AdActivity and resume on its first
// return frame. Mount a stable dim gallery and animate only after dismissal.
function AndroidAdBackdrop({ presenting }: { presenting: boolean }) {
  const [opacity] = useState(() => new Animated.Value(0.8));
  const [visible, setVisible] = useState(presenting);
  useLayoutEffect(() => {
    if (presenting || !visible) return;
    const transition = Animated.timing(opacity, {
      toValue: 0,
      duration: 360,
      easing: Easing.inOut(Easing.quad),
      useNativeDriver: true,
      isInteraction: false,
    });
    transition.start(({ finished }) => {
      if (finished) setVisible(false);
    });
    return () => transition.stop();
  }, [opacity, presenting, visible]);

  return visible ? (
    <Animated.View
      pointerEvents="none"
      style={[
        StyleSheet.absoluteFillObject,
        { backgroundColor: "#000", opacity },
      ]}
    />
  ) : null;
}

export function RewardGateProvider({ children }: { children: ReactNode }) {
  const { owned, initialCheckComplete } = usePro();
  // Keep the banner unmounted until the persisted reward has been checked.
  const [unlockedUntil, setUnlockedUntil] = useState<number | null>(null);
  const [feature, setFeature] = useState<RewardFeatureKey | null>(null);
  const [popupVisible, setPopupVisible] = useState(false);
  const [shopCover, setShopCover] = useState<{
    feature: RewardFeatureKey;
    status: RewardedAdStatus;
  } | null>(null);
  const finishShopTransition = useCallback(() => setShopCover(null), []);
  const [adStatus, setAdStatus] = useState<RewardedAdStatus>("preparing");
  const [openTimedOut, setOpenTimedOut] = useState(false);
  const earnedUntil = useRef(0);
  const restore = useRef<Promise<void> | null>(null);
  const pending = useRef<PendingAccess | null>(null);
  const waitingForCommit = useRef(false);
  const presentationInFlight = useRef(false);
  // Read at each background batch boundary without rendering the grid on SDK events.
  const isAdTransitionActive = useCallback(
    () =>
      Platform.OS === "android" &&
      (waitingForCommit.current || presentationInFlight.current),
    [],
  );
  const cancelAfterDismissal = useRef<(() => void) | undefined>(undefined);

  const restoreEarnedAccess = useCallback(() => {
    if (codexSideRewardPreview) return Promise.resolve();
    restore.current ??= AsyncStorage.getItem(earnedAccessStorageKey)
      .then((stored) => {
        const until = Number(stored);
        if (
          !Number.isFinite(until) ||
          until <= Date.now() ||
          until <= earnedUntil.current
        )
          return;
        earnedUntil.current = until;
        setUnlockedUntil(until);
      })
      .catch((error) =>
        console.warn("[RewardGate] earned unlock restore failed", error),
      );
    return restore.current;
  }, []);

  const finishPending = useCallback((granted: boolean) => {
    const access = pending.current;
    pending.current = null;
    setPopupVisible(false);
    setFeature(null);
    access?.resolve(granted);
  }, []);

  useLayoutEffect(() => {
    setRewardedAccess(owned, initialCheckComplete ? unlockedUntil : null);
    if (owned) {
      waitingForCommit.current = false;
      finishPending(true);
    }
  }, [owned, initialCheckComplete, unlockedUntil, finishPending]);

  useEffect(() => {
    void restoreEarnedAccess().then(() => {
      setUnlockedUntil((current) => current ?? 0);
    });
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
        if (
          pending.current &&
          (id === null || pending.current.attemptId === id)
        ) {
          setPopupVisible(true);
        }
      },
      onRewardEarned: (id, until = Date.now() + earnedAccessDurationMs) => {
        earnedUntil.current = until;
        setUnlockedUntil(until);
        if (!codexSideRewardPreview) {
          void AsyncStorage.setItem(
            earnedAccessStorageKey,
            String(until),
          ).catch((error) => {
            console.warn("[RewardGate] earned unlock persist failed", error);
          });
        }

        const access = pending.current;
        if (access?.attemptId !== id) return;
        access.earned = true;
        if (
          access.dismissed &&
          !presentationInFlight.current &&
          !waitingForCommit.current
        ) {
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
    let timer: ReturnType<typeof setTimeout>;
    const checkExpiry = () => {
      clearTimeout(timer);
      const remaining = unlockedUntil - Date.now();
      if (remaining > 0) {
        timer = setTimeout(checkExpiry, remaining);
        return;
      }
      setUnlockedUntil((current) => (current === unlockedUntil ? 0 : current));
    };
    checkExpiry();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") checkExpiry();
    });
    return () => {
      clearTimeout(timer);
      subscription.remove();
    };
  }, [unlockedUntil]);

  const requestAccess = useCallback(
    async (requestedFeature: RewardFeatureKey, signal?: AbortSignal) => {
      await restoreEarnedAccess();
      if (
        signal?.aborted ||
        presentationInFlight.current ||
        waitingForCommit.current ||
        pending.current?.feature === "location"
      )
        return false;
      if (owned || earnedUntil.current > Date.now()) return true;
      pending.current?.resolve(false);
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
        setPopupVisible(true);
      });
    },
    [finishPending, restoreEarnedAccess, owned],
  );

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
    if (
      !pending.current ||
      !popupVisible ||
      presentationInFlight.current ||
      waitingForCommit.current ||
      !isRewardedAdReady()
    )
      return;
    waitingForCommit.current = true;
    setPopupVisible(false);
  };

  const closePopup = () => {
    waitingForCommit.current = false;
    finishPending(false);
  };

  const status = openTimedOut ? "unavailable" : adStatus;
  const openShop = () => {
    if (
      !pending.current ||
      !popupVisible ||
      waitingForCommit.current ||
      presentationInFlight.current
    )
      return;
    // Home aborts its access request on blur. Keep the same popup mounted
    // until the native stack has covered the gallery, without keeping access pending.
    setShopCover({ feature: pending.current.feature, status });
    closePopup();
    router.push("/shop");
  };

  const retryAd = () => {
    if (
      !pending.current ||
      !popupVisible ||
      waitingForCommit.current ||
      presentationInFlight.current
    )
      return;
    void retryRewardedAd();
  };

  const value = useMemo<RewardGateContextType>(
    () => ({
      finishShopTransition,
      isAdTransitionActive,
      locationUnlockedUntil: owned ? Infinity : (unlockedUntil ?? 0),
      showSettingsBanner: initialCheckComplete && !owned && unlockedUntil === 0,
      requestAccess,
    }),
    [
      unlockedUntil,
      requestAccess,
      owned,
      initialCheckComplete,
      finishShopTransition,
      isAdTransitionActive,
    ],
  );

  return (
    <RewardGateContext.Provider value={value}>
      {children}
      {Platform.OS === "android" && !popupVisible && !shopCover && (
        <AndroidAdBackdrop presenting={feature !== null} />
      )}
      <RewardPopup
        visible={popupVisible || !!shopCover}
        isLocation={(shopCover?.feature ?? feature) === "location"}
        status={shopCover?.status ?? status}
        onRetry={retryAd}
        onWatchAd={watchAd}
        onUpgrade={openShop}
        onClose={shopCover ? finishShopTransition : closePopup}
      />
    </RewardGateContext.Provider>
  );
}

export function useRewardGate() {
  const ctx = useContext(RewardGateContext);
  if (!ctx)
    throw new Error("useRewardGate must be used within a RewardGateProvider");
  return ctx;
}
