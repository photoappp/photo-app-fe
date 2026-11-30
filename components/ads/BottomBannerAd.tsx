import { useIsFocused } from "@react-navigation/native";
import { useEffect, useRef, useState } from "react";
import { BannerAd, BannerAdSize } from "react-native-google-mobile-ads";
import { AppState, Platform, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AdUnitIds } from "@/lib/ads/adUnitIds";
/* 2026.11.25 동의(UMP) 확인 후에만 배너 표시 by yen */
import { useAdsAllowed } from "@/lib/ads/adsConsent";

type Props = {
  size?: (typeof BannerAdSize)[keyof typeof BannerAdSize];
  withBottomInset?: boolean;
};

export default function BottomBannerAd({
  size = BannerAdSize.ANCHORED_ADAPTIVE_BANNER,
  withBottomInset = true,
}: Props) {
  const insets = useSafeAreaInsets();
  const adsAllowed = useAdsAllowed();
  const focused = useIsFocused();
  const [active, setActive] = useState(AppState.currentState === "active");
  const [attached, setAttached] = useState(false);
  const loaded = useRef(false);
  const visible = focused && active;

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      setActive(state === "active");
    });
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    if (!adsAllowed) {
      loaded.current = false;
      setAttached(false);
    } else if (visible) {
      setAttached(true);
    }
  }, [adsAllowed, visible]);

  if (!adsAllowed || !attached) return null;

  return (
    <View
      pointerEvents={visible ? "auto" : "none"}
      accessibilityElementsHidden={!visible}
      importantForAccessibility={visible ? "auto" : "no-hide-descendants"}
      style={{
        display: visible ? "flex" : "none",
        paddingBottom: withBottomInset ? insets.bottom : 0,
        alignItems: "center",
        width: "100%",
      }}
    >
      <BannerAd
        unitId={AdUnitIds.banner}
        size={size}
        onAdLoaded={() => { loaded.current = true; }}
        onAdFailedToLoad={(error) => {
          console.warn("[SettingsBanner] ad load failed", {
            platform: Platform.OS,
            previouslyLoaded: loaded.current,
            code: "code" in error ? error.code : undefined,
          });
        }}
      />
    </View>
  );
}
