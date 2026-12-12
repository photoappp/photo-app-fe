/* 2026.11.30 슬라이드쇼 첫 장 미리 디코딩 — 슬라이드쇼 화면을 연 뒤 첫 사진(12MP 원본 등)을 디코딩하면
   그동안(에뮬레이터 측정 약 1.2초) 검은 화면이 보였음. 화면을 열기 전에 슬라이드쇼와 같은 크기·같은 contentFit으로
   보이지 않게 먼저 디코딩해 이미지 메모리 캐시에 올려 두고, 준비되면(또는 최대 대기 시간 후) 슬라이드쇼를 시작 by yen */
import { Image as ExpoImage } from "expo-image";
import { useCallback, useRef, useState } from "react";
import { StyleSheet, useWindowDimensions, View } from "react-native";

const WARMUP_TIMEOUT_MS = 1500;
/* 2026.11.30 지도 슬라이드쇼처럼 사진이 이미 화면에 떠 있는 경우에는 준비될 때까지 기다려도 검은 화면이 아니므로
   짧은 제한 대신 긴 안전 상한만 둠(로드가 영영 끝나지 않는 경우 대비) by yen */
export const WARMUP_WAIT_UNTIL_READY_MS = 10000;

export function useSlideshowWarmup() {
  const [uri, setUri] = useState<string | null>(null);
  const resolveRef = useRef<(() => void) | null>(null);
  const { width, height } = useWindowDimensions();

  const finish = useCallback(() => {
    resolveRef.current?.();
    resolveRef.current = null;
  }, []);

  /* 첫 장을 미리 디코딩하고 끝나면 resolve(실패/시간 초과여도 resolve — 슬라이드쇼는 항상 시작) */
  const warmUp = useCallback(
    (
      nextUri: string | null | undefined,
      timeoutMs: number = WARMUP_TIMEOUT_MS,
    ) =>
      new Promise<void>((resolve) => {
        if (!nextUri) {
          resolve();
          return;
        }
        resolveRef.current?.();
        const timer = setTimeout(() => {
          if (resolveRef.current === done) finish();
        }, timeoutMs);
        const done = () => {
          clearTimeout(timer);
          setUri(null);
          resolve();
        };
        resolveRef.current = done;
        setUri(nextUri);
      }),
    [finish],
  );

  const warmupElement = uri ? (
    <View pointerEvents="none" style={styles.hidden}>
      <ExpoImage
        source={{ uri }}
        style={{ width, height }}
        contentFit="contain"
        /* 2026.11.30 슬라이드쇼 화면이 같은 디코딩 결과를 재사용하도록 메모리 캐시 사용(기본값 disk는 메모리에 남기지 않음) by yen */
        cachePolicy="memory-disk"
        onLoad={finish}
        onError={finish}
      />
    </View>
  ) : null;

  return { warmUp, warmupElement };
}

const styles = StyleSheet.create({
  hidden: {
    position: "absolute",
    top: 0,
    left: 0,
    opacity: 0,
  },
});
