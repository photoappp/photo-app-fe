import {
  useState,
  useEffect,
  useMemo,
  useCallback,
  useRef,
  type RefObject,
} from "react";
import { AppState, type AppStateStatus } from "react-native";
import type { TranslationKey } from "@/constants/Translations";
type LocationSearchEntryPoint = "location-filter" | "map";
type LocationSearchWorkflowStatus =
  | "idle"
  | "search-prompt"
  | "preparing"
  | "completed";

type DeferredLocationFeatureOpen = LocationSearchEntryPoint | null;

/* 2026.10.19 'preparing' 상태가 이 시간을 넘기면 강제로 해제한다.
   준비 루틴은 runToken 불일치 시 곧바로 return하는 분기가 여러 곳 있는데(광고 전후의 앱 상태
   전환 등으로 발생), 그 경로들이 status를 'preparing'으로 남겨 화면이 멈춘 것처럼 보였다 by Claude */
const SEARCH_PREPARING_MAX_MS = 15000;

export function useLocationSearchWorkflow({
  currentDateTimeFilterSignature,
  currentEstimatedLocationSearchSeconds,
  didInitialLoad,
  initialLoading,
  filterLoading,
  reloadPhotosForFilterRef,
  ensureVisiblePhotosLocationReady,
}: {
  currentDateTimeFilterSignature: string;
  currentEstimatedLocationSearchSeconds: number;
  didInitialLoad: boolean;
  initialLoading: boolean;
  filterLoading: boolean;
  reloadPhotosForFilterRef: RefObject<() => Promise<void>>;
  ensureVisiblePhotosLocationReady: () => Promise<void>;
}) {
  const lastDeclinedLocationSearchSignatureRef = useRef<string | null>(null);
  const lastPreparedLocationSearchSignatureRef = useRef<string | null>(null);
  /* 2026.10.18 적응형 자동 시작이 같은 필터에서 반복 실행되지 않도록 하는 가드 by Claude */
  const autoStartedSearchSignatureRef = useRef<string | null>(null);
  /* 2026.10.19 준비 루틴이 실제로 실행 중인지 추적 by Claude */
  const searchRunInFlightRef = useRef(false);
  const locationSearchResumeSignatureRef = useRef<string | null>(null);
  /* 2026.10.19 재무장마다 증가하는 nonce — 상태값이 그대로(예: 이미 search-prompt)면
     자동 시작 effect가 다시 돌지 않아 Search가 아무 일도 하지 않는 경우가 생긴다 by Claude */
  const [locationSearchArmNonce, setLocationSearchArmNonce] = useState(0);
  const [locationSearchWorkflowStatus, setLocationSearchWorkflowStatus] =
    useState<LocationSearchWorkflowStatus>("idle");
  const [locationSearchEntryPoint, setLocationSearchEntryPoint] =
    useState<LocationSearchEntryPoint | null>(null);
  const [deferredLocationFeatureOpen, setDeferredLocationFeatureOpen] =
    useState<DeferredLocationFeatureOpen>(null);
  const [locationFilterOpenToken, setLocationFilterOpenToken] = useState(0);
  const [mapOpenToken, setMapOpenToken] = useState(0);
  const [locationSearchProgressPercent, setLocationSearchProgressPercent] =
    useState(0);
  const [locationSearchProgressTotal, setLocationSearchProgressTotal] =
    useState(0);
  const [locationSearchEstimatedSeconds, setLocationSearchEstimatedSeconds] =
    useState(0);
  const [locationSearchPhaseText, setLocationSearchPhaseText] =
    useState<TranslationKey>("locationSearchPreparing");
  const [appStateStatus, setAppStateStatus] = useState<AppStateStatus>(
    AppState.currentState,
  );
  const previousDateTimeFilterSignatureRef = useRef<string | null>(null);
  const locationSearchRunTokenRef = useRef(0);
  const pendingLocationSearchPromptSignatureRef = useRef<string | null>(null);
  const locationSearchProgressTimerRef = useRef<ReturnType<
    typeof setInterval
  > | null>(null);
  const locationSearchCompletionTimerRef = useRef<ReturnType<
    typeof setTimeout
  > | null>(null);
  /* 2026.11.08 워치독 타이머를 다시 걸지 않고 최신 값을 읽기 위한 ref by yen */
  const currentDateTimeFilterSignatureRef = useRef(
    currentDateTimeFilterSignature,
  );
  currentDateTimeFilterSignatureRef.current = currentDateTimeFilterSignature;
  const deferredLocationFeatureOpenRef = useRef(deferredLocationFeatureOpen);
  deferredLocationFeatureOpenRef.current = deferredLocationFeatureOpen;

  const clearLocationSearchProgressTimer = useCallback(() => {
    if (locationSearchProgressTimerRef.current) {
      clearInterval(locationSearchProgressTimerRef.current);
      locationSearchProgressTimerRef.current = null;
    }
  }, []);

  const clearLocationSearchCompletionTimer = useCallback(() => {
    if (locationSearchCompletionTimerRef.current) {
      clearTimeout(locationSearchCompletionTimerRef.current);
      locationSearchCompletionTimerRef.current = null;
    }
  }, []);

  const locationSearchPhaseLabels = useMemo(
    () =>
      ({
        preparing: "locationSearchPreparing",
        permission: "locationSearchPermission",
        target: "locationSearchTarget",
        db: "locationSearchDb",
        sort: "locationSearchSort",
        enrich: "locationSearchEnrich",
        thumbnail: "locationSearchThumbnail",
        apply: "locationSearchApply",
      }) as const,
    [],
  );

  const showLocationSearchPhaseText = useCallback(
    async (nextPhase: TranslationKey) => {
      /* 2026.10.11 단계 문구당 최소 140ms 노출 대기가 검색당 ~1초의 인위적 지연을 만들어 제거 —
         문구가 빨리 지나가는 것은 검색이 빠르다는 뜻이므로 허용. 렌더 양보용 yield만 유지 by Claude */
      setLocationSearchPhaseText(nextPhase);
      await new Promise((resolve) => setTimeout(resolve, 0));
    },
    [],
  );

  const resetLocationSearchProgress = useCallback(() => {
    clearLocationSearchProgressTimer();
    clearLocationSearchCompletionTimer();
    setLocationSearchProgressPercent(0);
    setLocationSearchProgressTotal(0);
    setLocationSearchEstimatedSeconds(0);
    setLocationSearchPhaseText(locationSearchPhaseLabels.preparing);
  }, [
    clearLocationSearchCompletionTimer,
    clearLocationSearchProgressTimer,
    locationSearchPhaseLabels.preparing,
  ]);

  const openDeferredLocationFeature = useCallback(
    (entryPoint: DeferredLocationFeatureOpen) => {
      if (!entryPoint) return;
      if (entryPoint === "location-filter") {
        setLocationFilterOpenToken((prev) => prev + 1);
        return;
      }
      if (entryPoint === "map") {
        setMapOpenToken((prev) => prev + 1);
      }
    },
    [],
  );

  // The committed filter effects own the estimate and the indexed place query.
  const armLocationSearchWorkflowForFilter = useCallback(() => {
    lastDeclinedLocationSearchSignatureRef.current = null;
    lastPreparedLocationSearchSignatureRef.current = null;
    locationSearchResumeSignatureRef.current = null;
    pendingLocationSearchPromptSignatureRef.current = null;
    /* 2026.10.19 자동 시작 가드도 함께 초기화 — 그러지 않으면 같은 필터로 재무장될 때
         (앱 복귀/재진입 등) 자동 시작이 막혀 search-prompt 상태로 멈춘 채 아무 것도 진행되지 않음.
         무한 반복 방지는 실패 시 declined 표시가 담당하므로 안전 by Claude */
    autoStartedSearchSignatureRef.current = null;
    setLocationSearchEntryPoint(null);
    setDeferredLocationFeatureOpen(null);
    setLocationSearchWorkflowStatus("search-prompt");
    /* 상태가 같은 값으로 재설정돼도 자동 시작 effect가 반드시 한 번 더 돌게 한다 by Claude */
    setLocationSearchArmNonce((nonce) => nonce + 1);
  }, []);

  /* 2026.06.23 해금 상태 로드/만료 정리는 RewardGateProvider로 이동(통합) by yen */

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (nextState) => {
      setAppStateStatus(nextState);
    });

    return () => {
      subscription.remove();
    };
  }, []);

  useEffect(() => {
    const previousSignature = previousDateTimeFilterSignatureRef.current;
    if (
      didInitialLoad &&
      previousSignature &&
      previousSignature !== currentDateTimeFilterSignature
    ) {
      /* 2026.06.09 날짜/시간 조건이 실제로 바뀌면 같은 세션에서도 이전 거절/완료 상태를 새 범위에 재사용하지 않도록 초기화 by June */
      lastDeclinedLocationSearchSignatureRef.current = null;
      lastPreparedLocationSearchSignatureRef.current = null;
      locationSearchResumeSignatureRef.current = null;
      armLocationSearchWorkflowForFilter();
    }
    previousDateTimeFilterSignatureRef.current = currentDateTimeFilterSignature;
  }, [
    armLocationSearchWorkflowForFilter,
    currentDateTimeFilterSignature,
    didInitialLoad,
  ]);

  useEffect(() => {
    if (appStateStatus === "active") return;
    if (locationSearchWorkflowStatus !== "preparing") return;

    /* 2026.06.09 백그라운드 진입 시 강행하지 않고 현재 날짜 시그니처의 재개 포인트만 남겨 복귀 후 이어갈 수 있게 준비 by June */
    locationSearchResumeSignatureRef.current = currentDateTimeFilterSignature;
    locationSearchRunTokenRef.current += 1;
    clearLocationSearchProgressTimer();
    setLocationSearchWorkflowStatus("idle");
  }, [
    appStateStatus,
    clearLocationSearchProgressTimer,
    currentDateTimeFilterSignature,
    locationSearchWorkflowStatus,
  ]);

  useEffect(() => {
    if (locationSearchWorkflowStatus === "idle") return;
    console.log("[LocationSearchWorkflow]", {
      status: locationSearchWorkflowStatus,
      entryPoint: locationSearchEntryPoint,
      signature: currentDateTimeFilterSignature,
    });
  }, [
    currentDateTimeFilterSignature,
    locationSearchEntryPoint,
    locationSearchWorkflowStatus,
  ]);

  useEffect(() => {
    if (!didInitialLoad) return;
    if (locationSearchWorkflowStatus !== "idle") return;
    const hasPendingPrompt =
      pendingLocationSearchPromptSignatureRef.current ===
      currentDateTimeFilterSignature;
    if (!hasPendingPrompt && (initialLoading || filterLoading)) return;
    if (hasPendingPrompt) {
      pendingLocationSearchPromptSignatureRef.current = null;
      setLocationSearchEntryPoint(null);
      setDeferredLocationFeatureOpen(null);
      setLocationSearchWorkflowStatus("search-prompt");
      return;
    }
    if (
      lastPreparedLocationSearchSignatureRef.current ===
        currentDateTimeFilterSignature ||
      lastDeclinedLocationSearchSignatureRef.current ===
        currentDateTimeFilterSignature
    ) {
      return;
    }

    setLocationSearchEntryPoint(null);
    setDeferredLocationFeatureOpen(null);
    setLocationSearchWorkflowStatus("search-prompt");
  }, [
    currentDateTimeFilterSignature,
    didInitialLoad,
    filterLoading,
    initialLoading,
    locationSearchWorkflowStatus,
  ]);

  useEffect(() => {
    return () => {
      locationSearchRunTokenRef.current += 1;
      clearLocationSearchProgressTimer();
      clearLocationSearchCompletionTimer();
    };
  }, [clearLocationSearchProgressTimer, clearLocationSearchCompletionTimer]);

  /* 2026.11.11 runLightweightLocationSearchPreparation(날짜 범위 전체 재적재 + 사진별 GPS 읽기) 제거 — PicQly-T처럼 DB 조회만 사용 by yen */

  const finalizeLocationSearchPreparation = useCallback(
    (entryPoint: DeferredLocationFeatureOpen | null) => {
      void (async () => {
        const runToken = locationSearchRunTokenRef.current;
        /* 2026.11.11 진행 모달이 숨겨져 있어 100% 애니메이션(최대 0.9초)은 대기만 늘리므로 생략 by yen */
        if (runToken !== locationSearchRunTokenRef.current) return;

        setLocationSearchProgressPercent(100);
        void showLocationSearchPhaseText(locationSearchPhaseLabels.apply);
        locationSearchResumeSignatureRef.current = null;
        lastPreparedLocationSearchSignatureRef.current =
          currentDateTimeFilterSignature;
        lastDeclinedLocationSearchSignatureRef.current = null;
        clearLocationSearchCompletionTimer();
        locationSearchCompletionTimerRef.current = setTimeout(() => {
          setLocationSearchWorkflowStatus("idle");
          openDeferredLocationFeature(entryPoint);
          setDeferredLocationFeatureOpen(null);
          setLocationSearchEntryPoint(null);
          resetLocationSearchProgress();
        }, 180);
      })();
    },
    [
      clearLocationSearchCompletionTimer,
      currentDateTimeFilterSignature,
      locationSearchPhaseLabels.apply,
      openDeferredLocationFeature,
      resetLocationSearchProgress,
      showLocationSearchPhaseText,
    ],
  );

  const handleLocationSearchConfirm = useCallback(async () => {
    const runToken = locationSearchRunTokenRef.current + 1;
    locationSearchRunTokenRef.current = runToken;
    const deferredEntryPoint = deferredLocationFeatureOpen;

    /* 2026.10.19 실제 준비 작업이 돌고 있는지 표시 — 'preparing'인데 아무도 일하지 않는
       고착 상태(광고 전후 상태 전환으로 early-return된 경우)를 즉시 구분하기 위함 by Claude */
    searchRunInFlightRef.current = true;
    setLocationSearchWorkflowStatus("preparing");
    setLocationSearchEstimatedSeconds(currentEstimatedLocationSearchSeconds);

    try {
      await reloadPhotosForFilterRef.current();
      if (runToken !== locationSearchRunTokenRef.current) return;

      /* 2026.10.19 DB가 필터를 그대로 처리했으면(인덱스/장소 준비 완료) 여기서 끝낸다.
         이전에는 그 위에 전 범위를 메모리로 끌어올리는 준비 패스를 매번 추가로 돌려서,
         같은 필터를 다시 선택해도 전체를 다시 적재했다. 페이지 단위 조회만으로 충분하므로
         추가 패스를 생략해 반복 검색이 즉시 끝나게 함(나머지는 스크롤 시 이어서 로드) by Claude */
      /* 2026.11.11 PicQly-T처럼 검색은 DB 조회 1회로 끝낸다 — 날짜 범위 전체를 다시 읽고 사진마다 GPS를 읽던
         추가 준비 패스(runLightweightLocationSearchPreparation)를 제거. 그 패스가 최대 15초 동안
         위치 시트와 하단 추가 로드를 막았음. 위치는 백그라운드 보강(좌표 → lib/geo)이 DB에 채움 by yen */
      /* 라벨(도시/국가)은 화면을 막지 않고 캐시 기반으로 뒤따라 채움 */
      void ensureVisiblePhotosLocationReady();
      finalizeLocationSearchPreparation(deferredEntryPoint);
    } catch (error) {
      if (runToken !== locationSearchRunTokenRef.current) return;
      /* 2026.10.18 실패 시 같은 시그니처로 즉시 재무장되어 프롬프트/자동시작이 반복되지 않도록 표시.
         사용자는 필터를 다시 바꾸면 재시도할 수 있음 by Claude */
      console.log("[LocationSearch] preparation failed", {
        signature: currentDateTimeFilterSignature,
        error: String(error),
      });
      lastDeclinedLocationSearchSignatureRef.current =
        currentDateTimeFilterSignature;
      setLocationSearchWorkflowStatus("idle");
      resetLocationSearchProgress();
      /* 2026.11.08 준비가 실패해도 사용자가 연 시트(위치/지도)는 열어 줌 — 이전엔 아무 반응이 없었음 by yen */
      openDeferredLocationFeature(deferredEntryPoint);
      setDeferredLocationFeatureOpen(null);
      setLocationSearchEntryPoint(null);
    } finally {
      /* early-return 경로를 포함해 이 실행이 끝났음을 항상 표시 by Claude */
      searchRunInFlightRef.current = false;
    }
  }, [
    currentDateTimeFilterSignature,
    currentEstimatedLocationSearchSeconds,
    deferredLocationFeatureOpen,
    ensureVisiblePhotosLocationReady,
    finalizeLocationSearchPreparation,
    openDeferredLocationFeature,
    resetLocationSearchProgress,
    reloadPhotosForFilterRef,
  ]);

  useEffect(() => {
    if (locationSearchWorkflowStatus !== "search-prompt") return;
    /* 2026.10.18 같은 필터에서는 자동 시작을 1회로 제한.
       준비 중 예외가 나면 catch에서 idle로 돌아가고 → 재무장 → 자동 시작이 즉시 반복되어
       검색이 무한히 재실행되며 앱이 먹통이 되는 문제가 있었음(테스터 리포트) by Claude */
    if (
      autoStartedSearchSignatureRef.current === currentDateTimeFilterSignature
    ) {
      return;
    }
    autoStartedSearchSignatureRef.current = currentDateTimeFilterSignature;
    void handleLocationSearchConfirm();
  }, [
    locationSearchWorkflowStatus,
    currentDateTimeFilterSignature,
    /* 2026.10.19 재무장 nonce — 위 주석 참고 by Claude */
    locationSearchArmNonce,
    handleLocationSearchConfirm,
  ]);

  /* 2026.10.19 광고 종료 등으로 앱이 다시 활성화됐을 때, 준비 작업이 돌고 있지 않은데도
     'preparing'으로 남아 화면이 잠겨 있으면 즉시 해제 — 워치독(15초)을 기다리지 않도록 by Claude */
  useEffect(() => {
    if (appStateStatus !== "active") return;
    if (locationSearchWorkflowStatus !== "preparing") return;
    if (searchRunInFlightRef.current) return;
    console.log("[LocationSearch] stale preparing on resume — releasing UI");
    locationSearchRunTokenRef.current += 1;
    clearLocationSearchProgressTimer();
    clearLocationSearchCompletionTimer();
    setLocationSearchWorkflowStatus("idle");
    resetLocationSearchProgress();
    /* 2026.11.08 워치독과 같은 처리 — 기록 없이 풀면 다음 탭이 자동 시작 가드에 막혀 시트가 열리지 않음 by yen */
    lastDeclinedLocationSearchSignatureRef.current =
      currentDateTimeFilterSignatureRef.current;
    openDeferredLocationFeature(deferredLocationFeatureOpenRef.current);
    setDeferredLocationFeatureOpen(null);
    setLocationSearchEntryPoint(null);
  }, [
    appStateStatus,
    locationSearchWorkflowStatus,
    clearLocationSearchProgressTimer,
    clearLocationSearchCompletionTimer,
    openDeferredLocationFeature,
    resetLocationSearchProgress,
  ]);

  /* 2026.10.19 preparing 고착 방지 워치독 — 광고 시청 후 화면이 멈춘 것처럼 보이던 문제의 안전망.
     준비 루틴의 runToken 불일치 early-return들이 status를 되돌리지 않아도 여기서 복구된다 by Claude */
  useEffect(() => {
    if (locationSearchWorkflowStatus !== "preparing") return;
    const timer = setTimeout(() => {
      console.log("[LocationSearch] preparing timed out — releasing UI");
      locationSearchRunTokenRef.current += 1;
      clearLocationSearchProgressTimer();
      clearLocationSearchCompletionTimer();
      setLocationSearchWorkflowStatus("idle");
      resetLocationSearchProgress();
      /* 2026.11.08 시간 초과 시 이 조건의 준비를 '건너뜀'으로 기록 — 기록이 없으면 다음 탭에서
         자동 시작 가드(같은 조건 1회)에 막혀 search-prompt로 멈추고 위치 시트가 영영 열리지 않았음.
         사용자가 연 시트는 열어 주고, 위치 라벨은 열린 뒤 백그라운드로 채움 by yen */
      lastDeclinedLocationSearchSignatureRef.current =
        currentDateTimeFilterSignatureRef.current;
      openDeferredLocationFeature(deferredLocationFeatureOpenRef.current);
      setDeferredLocationFeatureOpen(null);
      setLocationSearchEntryPoint(null);
    }, SEARCH_PREPARING_MAX_MS);
    return () => clearTimeout(timer);
  }, [
    locationSearchWorkflowStatus,
    clearLocationSearchProgressTimer,
    clearLocationSearchCompletionTimer,
    openDeferredLocationFeature,
    resetLocationSearchProgress,
  ]);

  const handleLocationSearchDecline = useCallback(async () => {
    locationSearchResumeSignatureRef.current = null;
    pendingLocationSearchPromptSignatureRef.current = null;
    lastDeclinedLocationSearchSignatureRef.current =
      currentDateTimeFilterSignature;
    setLocationSearchWorkflowStatus("idle");
    setDeferredLocationFeatureOpen(null);
    setLocationSearchEntryPoint(null);
    resetLocationSearchProgress();
    await reloadPhotosForFilterRef.current();
  }, [
    currentDateTimeFilterSignature,
    reloadPhotosForFilterRef,
    resetLocationSearchProgress,
  ]);

  const handleLocationSearchCancel = useCallback(() => {
    locationSearchRunTokenRef.current += 1;
    locationSearchResumeSignatureRef.current = null;
    pendingLocationSearchPromptSignatureRef.current = null;
    lastDeclinedLocationSearchSignatureRef.current =
      currentDateTimeFilterSignature;
    setLocationSearchWorkflowStatus("idle");
    setDeferredLocationFeatureOpen(null);
    setLocationSearchEntryPoint(null);
    resetLocationSearchProgress();
  }, [currentDateTimeFilterSignature, resetLocationSearchProgress]);

  useEffect(() => {
    if (appStateStatus !== "active") return;
    if (locationSearchWorkflowStatus !== "idle") return;
    if (
      locationSearchResumeSignatureRef.current !==
      currentDateTimeFilterSignature
    ) {
      return;
    }
    if (
      lastPreparedLocationSearchSignatureRef.current ===
        currentDateTimeFilterSignature ||
      lastDeclinedLocationSearchSignatureRef.current ===
        currentDateTimeFilterSignature
    ) {
      return;
    }

    void handleLocationSearchConfirm();
  }, [
    appStateStatus,
    currentDateTimeFilterSignature,
    handleLocationSearchConfirm,
    locationSearchWorkflowStatus,
  ]);

  const shouldShowLocationSearchModal = false;
  useEffect(() => {
    if (!shouldShowLocationSearchModal) return;

    console.log("[OverlayDebug][2] location-workflow", {
      status: locationSearchWorkflowStatus,
      entryPoint: locationSearchEntryPoint,
      currentDateTimeFilterSignature,
      pendingPrompt:
        pendingLocationSearchPromptSignatureRef.current ===
        currentDateTimeFilterSignature,
      prepared:
        lastPreparedLocationSearchSignatureRef.current ===
        currentDateTimeFilterSignature,
      declined:
        lastDeclinedLocationSearchSignatureRef.current ===
        currentDateTimeFilterSignature,
    });
  }, [
    currentDateTimeFilterSignature,
    locationSearchEntryPoint,
    locationSearchWorkflowStatus,
    shouldShowLocationSearchModal,
  ]);

  return {
    appStateStatus,
    armLocationSearchWorkflowForFilter,
    handleLocationSearchCancel,
    handleLocationSearchConfirm,
    handleLocationSearchDecline,
    locationFilterOpenToken,
    locationSearchEstimatedSeconds,
    locationSearchPhaseLabels,
    locationSearchPhaseText,
    locationSearchProgressPercent,
    locationSearchProgressTotal,
    locationSearchWorkflowStatus,
    mapOpenToken,
    setLocationSearchPhaseText,
    showLocationSearchPhaseText,
    shouldShowLocationSearchModal,
  };
}
