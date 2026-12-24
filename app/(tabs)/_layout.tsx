import { Stack } from "expo-router";
import { Platform } from "react-native";
import { useRewardGate } from "@/components/context/RewardGateContext";

export default function RootLayout() {
  const { finishShopTransition } = useRewardGate();
  return (
    <Stack screenOptions={{ headerShown: false }}>
      <Stack.Screen name="index" />
      {/* 2026-04-15: Settings 페이지 추가 by yen */}
      <Stack.Screen name="settings" />
      <Stack.Screen
        name="shop"
        listeners={{
          transitionEnd: finishShopTransition,
          blur: finishShopTransition,
          // Web has no native stack transition.
          focus: Platform.OS === "web" ? finishShopTransition : undefined,
        }}
      />
    </Stack>
  );
}
