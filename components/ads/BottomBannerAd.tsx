import { useIsFocused } from "@react-navigation/native";
import { useLayoutEffect, useState, useSyncExternalStore } from "react";
import { BannerAd, BannerAdSize } from "react-native-google-mobile-ads";
import { Text } from "../FixedText";
import { Animated, Easing, Platform, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AdUnitIds } from "@/lib/ads/adUnitIds";
import { useAdsAllowed } from "@/lib/ads/adsConsent";
import { settingsBanner as placement } from "@/lib/ads/settingsBanner";

export default function BottomBannerAd({
  unavailableText,
}: {
  unavailableText: string;
}) {
  const insets = useSafeAreaInsets();
  const focused = useIsFocused();
  const allowed = useAdsAllowed();
  const [owner] = useState(() => Symbol("settings"));
  const [width, setWidth] = useState(0);
  const state = useSyncExternalStore(
    placement.subscribe,
    placement.read,
    placement.read,
  );

  useLayoutEffect(() => {
    if (Platform.OS === "web") return;
    return placement.attach(owner);
  }, [owner]);
  useLayoutEffect(() => {
    placement.layout(owner, focused, width);
  }, [owner, focused, width]);
  useLayoutEffect(() => {
    if (!state.request && state.owner === owner) placement.removed(owner);
  }, [owner, state.owner, state.request]);

  const ownsView = state.owner === owner && allowed;
  const request = ownsView ? state.request : null;
  const loadedId = request?.loaded ? request.id : null;
  const [paintId, setPaintId] = useState<number | null>(null);
  const [opacity] = useState(() => new Animated.Value(0));
  useLayoutEffect(() => {
    if (Platform.OS !== "android" || loadedId === null) return;
    // The ad WebView can defer painting while fully transparent. Ramp up
    // from the first native frame instead of cutting directly to full opacity.
    opacity.setValue(0);
    const reveal = Animated.timing(opacity, {
      toValue: 1,
      duration: 180,
      easing: Easing.in(Easing.quad),
      useNativeDriver: true,
      isInteraction: false,
    });
    let current = true;
    reveal.start(() => {
      if (current) {
        opacity.setValue(1);
        setPaintId(loadedId);
      }
    });
    return () => {
      current = false;
      reveal.stop();
    };
  }, [loadedId, opacity]);

  if (Platform.OS === "web") return null;
  const visible = focused && state.visible && ownsView;
  const fits = visible && request && request.width <= width;
  // Keep the native view measured while Android prepares its first frame.
  // SDK refreshes retain the already visible creative.
  const ready = fits && (Platform.OS !== "android" || request.id === paintId);

  return (
    <View
      style={{
        paddingBottom: insets.bottom,
        paddingLeft: insets.left,
        paddingRight: insets.right,
      }}
    >
      <View
        onLayout={({ nativeEvent }) =>
          setWidth(Math.floor(nativeEvent.layout.width))
        }
        style={{ height: 90, alignItems: "center", justifyContent: "center" }}
      >
        {request && (
          <Animated.View
            style={{
              display: fits ? "flex" : "none",
              opacity:
                Platform.OS !== "android" ? 1 : request.loaded ? opacity : 0,
            }}
            pointerEvents={ready ? "auto" : "none"}
            accessibilityElementsHidden={!ready}
            importantForAccessibility={ready ? "auto" : "no-hide-descendants"}
          >
            <BannerAd
              key={request.id}
              ref={(ad) => {
                if (ad) placement.mounted(request.id);
              }}
              unitId={AdUnitIds.banner}
              size={BannerAdSize.ANCHORED_ADAPTIVE_BANNER}
              width={request.width}
              onAdLoaded={(size) => placement.loaded(request.id, size)}
              onAdFailedToLoad={(error) => placement.failed(request.id, error)}
              onAdImpression={() => placement.impression(request.id)}
            />
          </Animated.View>
        )}
        {visible && state.notice && (
          <Text
            numberOfLines={1}
            adjustsFontSizeToFit
            style={{ color: "#475569", fontSize: 14 }}
          >
            {unavailableText}
          </Text>
        )}
      </View>
    </View>
  );
}
