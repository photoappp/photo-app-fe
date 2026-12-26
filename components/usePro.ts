import { useEffect, useSyncExternalStore } from "react";
import { AppState } from "react-native";
import { requireOptionalNativeModule } from "expo-modules-core";
import { recordAnalyticsEvent } from "@/lib/analytics";
import { createProStore, type Store } from "@/lib/proStore";

export const proStore = createProStore(
  requireOptionalNativeModule<Store>("PicQlyPro"),
  (event) => {
    void recordAnalyticsEvent(event);
  },
);
export const usePro = () =>
  useSyncExternalStore(
    proStore.subscribe,
    proStore.snapshot,
    proStore.snapshot,
  );

export function useProLifecycle() {
  useEffect(() => {
    const stop = proStore.start();
    const subscription = AppState.addEventListener("change", (state) =>
      proStore.foreground(state === "active"),
    );
    return () => {
      subscription.remove();
      stop();
    };
  }, []);
}
