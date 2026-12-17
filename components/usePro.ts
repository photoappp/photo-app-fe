import { useEffect, useSyncExternalStore } from "react";
import { AppState } from "react-native";
import { requireOptionalNativeModule } from "expo-modules-core";
import { createProStore, type Store } from "@/lib/proStore";

export const proStore = createProStore(
  requireOptionalNativeModule<Store>("PicQlyPro"),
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
