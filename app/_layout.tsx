import { useFonts } from 'expo-font';
import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useState } from 'react';
import 'react-native-reanimated';
/* 2026.11.25 광고 SDK 초기화를 동의(UMP) 확인 후로 변경 by yen */
import { initializeAdsWithConsent } from "@/lib/ads/adsConsent";

import { LanguageProvider } from '@/components/context/LanguageContext';
import { RewardGateProvider } from '@/components/context/RewardGateContext';
import { SlideshowTimeProvider } from '@/components/context/SlideshowTimeContext';
import { ThemeProvider } from '@/components/context/ThemeContext';
import { UserDataProvider } from '@/components/context/UserDataContext';

/* 2026.05.12 스플래시가 즉시 사라지지 않도록 자동 숨김을 비활성화 by June */
void SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  const [loaded] = useFonts({
    SpaceMono: require('../assets/fonts/SpaceMono-Regular.ttf'),
  });
  const [languageResolved, setLanguageResolved] = useState(false);
  const onLanguageResolved = useCallback(() => setLanguageResolved(true), []);

  useEffect(() => {
    if (!loaded || !languageResolved) return;

    /* 2026.05.12 앱 시작 시 스플래시를 1.5초 유지 후 숨기도록 지연 처리 by June */
    const timer = setTimeout(() => {
      void SplashScreen.hideAsync();
    }, 1500);

    return () => clearTimeout(timer);
  }, [loaded, languageResolved]);

  useEffect(() => {
    /* 2026.11.25 동의 확인(필요한 지역만 폼 표시) → 광고 요청 가능할 때만 SDK 초기화 by yen */
    void initializeAdsWithConsent();
  }, []);

  if (!loaded) {
    // Async font loading only occurs in development.
    return null;
  }

  return (
		<UserDataProvider>
			<ThemeProvider>
				<LanguageProvider onResolved={onLanguageResolved}>
					<SlideshowTimeProvider>
						<RewardGateProvider>
							<Stack>
								<Stack.Screen name="(tabs)" options={{ headerShown: false }} />
								<Stack.Screen name="+not-found" />
							</Stack>
							<StatusBar style="auto" />
						</RewardGateProvider>
					</SlideshowTimeProvider>
				</LanguageProvider>
			</ThemeProvider>
		</UserDataProvider>
  );
}
