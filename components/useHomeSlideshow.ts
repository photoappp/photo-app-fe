import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
  type RefObject,
} from "react";
import { useSlideshowTime } from "./context/SlideshowTimeContext";
import { recordAnalyticsEvent } from "@/lib/analytics";
/* 2026.11.30 슬라이드쇼 첫 장 미리 디코딩 by yen */
import {
  useSlideshowWarmup,
  WARMUP_WAIT_UNTIL_READY_MS,
} from "@/components/SlideshowWarmup";
const SLIDESHOW_PREP_TIMEOUT_MS = 1200;
type ViewerControls = {
  viewerIndexRef: RefObject<number>;
  setViewerIndex: Dispatch<SetStateAction<number>>;
  setViewerVisible: (visible: boolean) => void;
  setViewerPhotoUris: (uris: string[]) => void;
};
type Playback = {
  currentUris: string[];
  safeIndex: number;
  resolveViewerDetailUri: (uri: string) => Promise<unknown>;
  resolveDisplayUri: (uri: string) => Promise<string>;
  onStart: () => void;
};
export function useHomeSlideshow({
  viewerIndexRef,
  setViewerIndex,
  setViewerVisible,
  setViewerPhotoUris,
}: ViewerControls) {
  // 슬라이드쇼 관련
  const { slideshowTime } = useSlideshowTime();
  const [slideshowOn, setSlideshowOn] = useState(false);
  const [slideshowVisible, setSlideshowVisible] = useState(false);
  const [slideshowPreparing, setSlideshowPreparing] = useState(false);
  const [slideshowPhotoUris, setSlideshowPhotoUris] = useState<string[]>([]);
  const slideshowTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const slideshowRunTokenRef = useRef(0);
  const slideshowPhotoUrisRef = useRef<string[]>([]);
  const slideshowStartIndexRef = useRef(0);
  /* 2026.11.30 슬라이드쇼 화면을 열기 전 첫 장을 같은 크기로 미리 디코딩(시작 시 검은 화면 제거) by yen */
  const { warmUp: warmUpSlideshow, warmupElement: slideshowWarmupElement } =
    useSlideshowWarmup();
  const slideshowStartingRef = useRef(false);
  /* 2026.04.22 Settings에서 slideshowTime을 ms 단위로 저장하므로 여기서 초→ms 재변환을 제거해 3초 설정이 3초로 정확히 동작하도록 수정 by June */
  const slideshowDelayMs = useMemo(() => {
    const delayMs = Number(slideshowTime);
    /* 2026.04.22 비정상 값 유입 시에도 슬라이드쇼가 멈추지 않도록 최소 1초 기본값으로 안전 처리하기 위해 유효성 검사를 유지 by June */
    if (!Number.isFinite(delayMs) || delayMs <= 0) return 3000;
    return Math.max(1000, Math.round(delayMs));
  }, [slideshowTime]);
  /* 2026.04.22 슬라이드쇼 타이머 정리를 공용화해 중복 clear 호출/누락을 방지하기 위해 헬퍼를 추가 by June */
  const clearSlideshowTimer = useCallback(() => {
    if (slideshowTimerRef.current !== null) {
      clearTimeout(slideshowTimerRef.current);
      slideshowTimerRef.current = null;
    }
  }, []);
  /* 2026.04.22 실행 세션 토큰 기반으로 슬라이드쇼를 종료해 이전 타이머 콜백의 상태 업데이트 경쟁을 차단하기 위해 종료 함수를 재구현 by June */
  const closeSlideshow = useCallback(
    (options?: { trackClose?: boolean }) => {
      slideshowRunTokenRef.current += 1;
      clearSlideshowTimer();
      setSlideshowPreparing(false);
      setSlideshowOn(false);
      setSlideshowVisible(false);
      setSlideshowPhotoUris([]);

      if (options?.trackClose) {
        void recordAnalyticsEvent("slideshow_closed", {
          screen_name: "home",
          end_index: viewerIndexRef.current ?? 0,
        });
      }
    },
    [clearSlideshowTimer, viewerIndexRef],
  );
  /* 2026.04.22 화면 뷰어 종료 시 슬라이드쇼만 중지하고 별도 close 이벤트는 남기지 않기 위해 전용 stop 함수를 분리 by June */
  const stopSlideshow = useCallback(() => {
    closeSlideshow({ trackClose: false });
  }, [closeSlideshow]);
  /* 2026.04.22 재귀 setTimeout 기반으로 다음 슬라이드를 예약해 interval 대비 종료 제어를 단순화하기 위해 스케줄러 함수를 추가 by June */
  const scheduleNextSlide = useCallback(
    (token: number) => {
      clearSlideshowTimer();
      slideshowTimerRef.current = setTimeout(() => {
        if (token !== slideshowRunTokenRef.current) return;
        const total = slideshowPhotoUrisRef.current.length;
        if (total <= 0) {
          closeSlideshow({ trackClose: true });
          return;
        }

        setViewerIndex((prev) => {
          const next = prev + 1;
          if (next >= total) {
            closeSlideshow({ trackClose: true });
            return prev;
          }

          viewerIndexRef.current = next;
          scheduleNextSlide(token);
          return next;
        });
      }, slideshowDelayMs);
    },
    [
      clearSlideshowTimer,
      closeSlideshow,
      slideshowDelayMs,
      viewerIndexRef,
      setViewerIndex,
    ],
  );
  /* 2026.04.22 시작 인덱스를 경계값으로 보정하고 세션 토큰을 새로 발급해 슬라이드쇼 시작 흐름을 재구성하기 위해 start 함수를 재구현 by June */
  const startSlideshow = useCallback(
    (startIndex: number = 0, sourceUris?: string[]) => {
      const uris =
        sourceUris && sourceUris.length > 0
          ? sourceUris
          : slideshowPhotoUrisRef.current;
      const total = uris.length;
      if (total <= 0) return;

      const safeIndex = Math.min(Math.max(startIndex, 0), total - 1);
      slideshowRunTokenRef.current += 1;
      const token = slideshowRunTokenRef.current;

      clearSlideshowTimer();
      slideshowPhotoUrisRef.current = uris;
      slideshowStartIndexRef.current = safeIndex;
      setSlideshowPhotoUris(uris);
      setViewerIndex(safeIndex);
      viewerIndexRef.current = safeIndex;
      setViewerVisible(true);
      setSlideshowVisible(true);
      setSlideshowOn(true);

      scheduleNextSlide(token);
    },
    [
      clearSlideshowTimer,
      scheduleNextSlide,
      viewerIndexRef,
      setViewerIndex,
      setViewerVisible,
    ],
  );

  useEffect(() => {
    slideshowPhotoUrisRef.current = slideshowPhotoUris;
  }, [slideshowPhotoUris]);
  const closeViewer = useCallback(() => {
    stopSlideshow();
    setViewerVisible(false);
    setViewerPhotoUris([]);
  }, [stopSlideshow, setViewerVisible, setViewerPhotoUris]);

  const pauseSlideshowToDetail = useCallback(() => {
    slideshowRunTokenRef.current += 1;
    clearSlideshowTimer();
    setSlideshowPreparing(false);
    setSlideshowOn(false);
    setSlideshowVisible(false);
    setViewerVisible(true);
  }, [clearSlideshowTimer, setViewerVisible]);

  /* 2026.04.22 닫기 버튼 동작은 close event를 남겨야 하므로 래퍼 함수를 분리해 추적 일관성을 유지하기 위해 추가 by June */
  const handleCloseSlideshow = useCallback(() => {
    closeSlideshow({ trackClose: true });
  }, [closeSlideshow]);

  const waitWithTimeout = useCallback(
    async (work: Promise<unknown>, timeoutMs: number) => {
      await Promise.race([
        work,
        new Promise((resolve) => setTimeout(resolve, timeoutMs)),
      ]);
    },
    [],
  );

  const playSlides = useCallback(
    async ({
      currentUris,
      safeIndex,
      resolveViewerDetailUri,
      resolveDisplayUri,
      onStart,
    }: Playback) => {
      /* 2026.11.30 첫 장을 미리 디코딩하는 동안 Play를 다시 눌러도 중복 시작하지 않도록 함 by yen */
      if (slideshowStartingRef.current) return;
      slideshowStartingRef.current = true;
      slideshowRunTokenRef.current += 1;
      const warmupToken = slideshowRunTokenRef.current;
      const currentUri = currentUris[safeIndex];
      /* 2026.11.30 첫 장 준비가 잠깐(250ms) 넘게 걸리면(큰 사진·느린 기기) 홈 화면에 '슬라이드쇼 준비 중' 카드를 표시.
       금방 끝나는 경우엔 카드가 깜박이지 않도록 바로 띄우지 않음 by yen */
      const preparingCardTimer = setTimeout(
        () => setSlideshowPreparing(true),
        250,
      );
      try {
        /* 2026.11.30 슬라이드쇼 화면을 열기 전에 첫 장의 표시 URI를 확정하고(iOS는 ph:// → 파일 경로) 같은 크기로 미리 디코딩.
         열린 뒤 디코딩하면 그동안 검은 화면이 보였음. 짧은 제한(1.5초)으로 먼저 열면 느린 기기에서 검은 화면이 남아,
         첫 장이 실제로 준비될 때까지 기다림(로드가 끝나지 않는 경우 대비 안전 상한만 둠) by yen */
        await waitWithTimeout(
          resolveViewerDetailUri(currentUri),
          SLIDESHOW_PREP_TIMEOUT_MS,
        ).catch(() => {});
        const firstDisplayUri = await resolveDisplayUri(currentUri).catch(
          () => currentUri,
        );
        await warmUpSlideshow(firstDisplayUri, WARMUP_WAIT_UNTIL_READY_MS);
      } finally {
        clearTimeout(preparingCardTimer);
        slideshowStartingRef.current = false;
      }
      /* 미리 디코딩 중에 다른 동작(닫기 등)으로 세션이 바뀌었으면 시작하지 않음 */
      if (warmupToken !== slideshowRunTokenRef.current) {
        setSlideshowPreparing(false);
        return;
      }

      setSlideshowPreparing(true);
      try {
        setViewerPhotoUris(currentUris);
        setSlideshowPhotoUris(currentUris);

        startSlideshow(safeIndex, currentUris);

        /* 2026.06.03 슬라이드쇼 시작은 즉시성을 우선하고 위치 reverse geocode까지 기다리지는 않도록 현재 장 상세 URI만 짧게 준비 by Codex */
        void waitWithTimeout(
          resolveViewerDetailUri(currentUri),
          SLIDESHOW_PREP_TIMEOUT_MS,
        ).catch(() => {});
        onStart();
      } finally {
        setSlideshowPreparing(false);
      }
    },
    [startSlideshow, waitWithTimeout, warmUpSlideshow, setViewerPhotoUris],
  );
  return {
    slideshowOn,
    slideshowVisible,
    slideshowPreparing,
    slideshowPhotoUris,
    slideshowWarmupElement,
    clearSlideshowTimer,
    closeViewer,
    pauseSlideshowToDetail,
    handleCloseSlideshow,
    playSlides,
  };
}
