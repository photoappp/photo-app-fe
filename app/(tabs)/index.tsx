import {
  readHomeFilters,
  saveHomeFilters,
} from "@/components/home/homeFilterStorage";
import {
  type CountMatches,
  useDelayedCountStatus,
} from "@/components/useMatchCount";
import { firstLaunchRangeStart } from "@/components/home/firstLaunchRangeStart";
import { checkPhotoAccess } from "@/components/home/checkPhotoAccess";
import {
  useBackgroundPhotoSync,
  activePlaceRange,
} from "@/components/home/useBackgroundPhotoSync";
import { useLocationSearchWorkflow } from "@/components/home/useLocationSearchWorkflow";
import { usePhotoPageReaders } from "@/components/home/usePhotoPageReaders";
import { usePhotoRefresh } from "@/components/home/usePhotoRefresh";
import { getAssetIdFromPhUri } from "@/lib/photoAssetId";
import { useViewerDetails } from "@/components/home/useViewerDetails";
import { useViewerPlayback } from "@/components/home/useViewerPlayback";
import { useFilterKeys, mediaKindsKey } from "@/components/home/useFilterKeys";
import {
  enrichPhotoLocations,
  readLocalAssetInfo,
} from "@/lib/services/photoLocations";
import { usePhotoCoverage } from "@/components/home/usePhotoCoverage";

import {
  PhotoGridCell,
  GRID_LAYOUT,
  GridWarmup,
  type GridWarmupHandle,
  GRID_END_THRESHOLD,
  GRID_ROW_HEIGHT,
  GRID_PADDING,
  numColumns,
  imageWidth,
  horizontalPadding,
  nearGridEnd,
} from "@/components/home/PhotoGridCell";
import { nextGridThumbnails, directionalRow } from "@/lib/gridThumbnail";
import DateTimeFilter from "@/components/DateTimeFilter";
/* 2026.11.04 사진/스크린샷 세그먼트 버튼 by yen */
import MediaKindSegment from "@/components/MediaKindSegment";
import { usePhotoSelection } from "@/components/usePhotoSelection";
import PhotoDetailViewer from "@/components/PhotoDetailViewer";
import { useHomeSlideshow } from "@/components/useHomeSlideshow";
import ShowOnMap from "@/components/ShowOnMap";
import {
  type DateTimeFilterState,
  type LocationFilterState,
  type FilterState,
  isLocationApplicableForMediaKinds,
  withLocationIgnoredForScreenshots,
  distinguishesPhotosAndOthers,
  countExhaustedMediaLibraryMatches,
  shouldUseGeocoding,
  inTimeWindow,
  dayStartMs,
  dayEndNextMs,
  placeOptionsKey,
  hasIndexedCountriesFor,
  updatePlaceOptions,
  matchesDateTimeFilter,
  applyLocationFilter,
} from "@/lib/photoFilters";
import { Photo } from "@/types/Photo";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useFocusEffect } from "@react-navigation/native";

import { requireNativeView } from "expo";
import { librarySync } from "@/lib/services/librarySync";
/* 2026.10.12 그리드 썸네일을 expo-image로 교체 — 메모리/디스크 캐시, 리스트 리사이클링, 재렌더 시 재요청 방지 by Claude */
import { LinearGradient } from "expo-linear-gradient";
import * as MediaLibrary from "expo-media-library";
import { useNavigation, useRouter } from "expo-router";
import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ActivityIndicator,
  Alert,
  Animated,
  AppState,
  Dimensions,
  Easing,
  FlatList,
  Image,
  LayoutAnimation,
  Linking,
  ListRenderItem,
  Modal,
  PermissionsAndroid,
  Platform,
  RefreshControl,
  StyleSheet,
  TouchableOpacity,
  View,
  type ViewStyle,
} from "react-native";
import Svg, {
  Defs,
  LinearGradient as SvgLinearGradient,
  Stop,
  Text as SvgText,
} from "react-native-svg";
/* 2026.11.27 시스템 글꼴 크기 영향 차단(allowFontScaling 기본 false) by yen */
import { Text } from "@/components/FixedText";
import { Edges, SafeAreaView } from "react-native-safe-area-context";

import { useRewardGate } from "@/components/context/RewardGateContext";
import { useI18n } from "@/components/context/useI18n";
import { TranslationKey } from "@/constants/Translations";

import IconPlay from "@/assets/icons/ic_play.svg"; //2026.03.18 Change button UI by June

import { watchMediaIndex } from "@/lib/mediaIndexWait";
import { recordAnalyticsEvent } from "@/lib/analytics";
/* 2026.04.15 SQLite 메타데이터 DB/동기화 모듈을 홈 화면 로딩 파이프라인에 연결하기 위해 import 추가 by June */
import {
  countPhotoMetadataByDateTime,
  markPhotoMetadataDeletedByAssetIds,
  queryMatchingPhotoIds,
  countPhotosMissingCoordsByDateTime,
  getDistinctPlaces,
  hasPhotosWithoutLocation,
  getPhotosMissingCoords,
  getPhotosMissingPlace,
  updatePhotoPlacesByAssetIds,
  /* 2026.11.11 지도 마커 DB 조회 by yen */
  queryPhotoMapPointsByDateTime,
  getDisplayUriCacheBySourceUris,
  getOldestPhotoTakenAt,
  /* 2026.11.16 목록 조회 시 전체 COUNT 대신 존재 여부만 확인 by yen */
  hasPhotoMetadata,
  getPhotoSyncState,
  initPhotoMetadataDb,
  /* 2026.11.04 사진/스크린샷 세그먼트 필터 by yen */
  type MediaKind,
  /* 2026.11.15 Photos/Screenshots/Others 다중 선택 by yen */
  ALL_MEDIA_KINDS,
  isAllMediaKinds,
  type PhotoPageCursor,
  queryPhotoMetadataByDateTime,
  updatePhotoCoordinatesByAssetIds,
} from "@/lib/db/photoMetadataDb";
import {
  containsSelectedPhotos,
  planDeletionRefill,
} from "@/lib/photoDeletion";
import {
  dedupePhotosByUri,
  mergeDbPhotoPage,
  mergePhotoPlaces,
  sortPhotosForDisplay,
  visibleGridRange,
  matchingFooterCount,
} from "@/lib/photoList";
import { recordPerfMetric } from "@/lib/services/perfMetrics";
import {
  FETCH_PAGE_SIZE,
  hydrateAssetsToPhotos,
  mapDbRowsToPhotos,
  oldestCursorOfPhotos,
  fetchAssetsPage,
} from "@/lib/services/photoAssetPages";

/* 2026.10.04 좌표→국가 오프라인 판별(폴리곤) — 국가 표기는 지오코더 대신 이걸 우선 사용 by Claude */
import {
  lookupCountryCode,
  resolveCountryForCoords,
} from "@/lib/geo/countryLookup";
import {
  countryCodeForDisplayName,
  countryDisplayName,
  setCountryDisplayLanguage,
} from "@/lib/geo/countryNames";
/* 2026.10.12 좌표→근사 도시(영문) 플레이스홀더 — 정밀 도시 캐시 전까지 즉시 표시/필터용 by Claude */
import { approxCityForCoords, resolveIndexedPlace } from "@/lib/geo/cityLookup";

/* 2026.10.04 검색 예상 시간 공식 계수: 예상 = BASE + 좌표미보유수×RECOVERY + 전체행수×ROW.
   RECOVERY는 6-병렬 getAssetInfoAsync 1건의 실측 수준, ROW는 DB행 읽기/정렬/렌더 비용 by Claude */
const SEARCH_ESTIMATE_BASE_S = 4;
/* 2026.10.12 좌표 복구는 6-병렬이라 사진당 체감 비용은 호출 지연/동시성 — 직렬 가정(0.08)이 과대추정이라 보정 by Claude */
const SEARCH_ESTIMATE_RECOVERY_S_PER_PHOTO = 0.03;
const SEARCH_ESTIMATE_ROW_S_PER_ROW = 0.0004;
const SEARCH_ESTIMATE_MAX_S = 300;
/* 2026.10.11 적응형 검색 팝업: 예상 시간이 이 값 미만(＆인덱스 완성)이면 Start/진행 팝업 없이 조용히 실행 by Claude */
/* 2026.10.19 예상 시간 프롬프트(Start/Later)는 더 이상 노출하지 않음 — 검색이 즉시 시작되고,
   진행 모달은 실제로 오래 걸릴 때만(아래 지연 이후) 표시 by Claude */
/* 콜드 스캔의 장당 예상 비용(페이지 fetch+hydrate 기준) — 콜드 예상 시간 표기를 정직하게 만들기 위한 계수 by Claude */
const SEARCH_ESTIMATE_COLD_S_PER_PHOTO = 0.005;

/* 2026.11.11 검색 스트리밍 청크 상수 제거(스트리밍 준비 패스 삭제) by yen */

/* 2026.10.11 첫 페인트 직후 가시 영역(첫 페이지)의 도시를 즉시 해소할 사진 수 — 측정용으로 상한 없음 by Claude */
const FIRST_PAGE_CITY_COUNT = 100;

/* 2026.10.12 좌표 back-fill 루프: 인덱서가 타임스탬프만 적재하므로(Android는 bulk에 GPS 없음)
   좌표 미보유 row가 영구히 남아 검색 예상 시간이 줄지 않던 문제를 해소 by Claude */
/* 2026.10.18 전경 우선 신호의 안전 상한 — 썸네일 onLoad/onError가 한 장이라도 오지 않으면
   (셀 재활용/빠른 스크롤/무음 실패) 백그라운드 루프 5개가 영구히 멈추므로 워치독으로 해제 by Claude */
const FOREGROUND_BUSY_MAX_MS = 8000;

/* 2026.11.11 지도 마커 DB 조회 상한(클러스터링으로 표시) by yen */
const MAP_POINTS_LIMIT = 5000;
const ACTIVE_PLACE_BATCH = 64;
const screenHeight = Dimensions.get("window").height;
const GridCommit =
  Platform.OS === "android" && librarySync
    ? requireNativeView<{ revision: number; style: ViewStyle }>(
        "PicQlyPhotoSync",
      )
    : null;

function prepareGridReplacement(
  advance: React.Dispatch<React.SetStateAction<number>>,
) {
  if (Platform.OS === "web" || AppState.currentState !== "active") return;
  if (GridCommit) {
    advance((value) => value + 1);
    return;
  }
  LayoutAnimation.configureNext({
    duration: 100,
    delete: {
      type: LayoutAnimation.Types.easeOut,
      property: LayoutAnimation.Properties.opacity,
    },
  });
}
/* 2026.05.28 iOS ph:// 썸네일을 한 번에 대량 변환하면 메모리 피크가 커져 앱이 종료될 수 있어 화면 근처 항목만 작은 묶음으로 처리하기 위한 상수 by June */
const DISPLAY_URI_CACHE_MAX = 300;
const THUMBNAIL_BLOCKING_TARGET_COUNT = 20;
const DEFAULT_LOCATION_RANGE_DAYS = 31;
const INCREMENTAL_DATE_RELOAD_MAX_SHIFT_DAYS = 1;
const INCREMENTAL_DATE_RELOAD_MAX_BASE_SIZE = 600;
/* 2026.05.28 DB 인덱스가 아직 과거 날짜까지 도달하지 않은 경우 false-empty를 막기 위해 날짜 범위 도달까지 MediaLibrary를 제한 스캔하는 상한 by June */

/* 2026.11.04 세그먼트(All/Photos/Screenshots)별로 기억해 두는 DB 페이징 결과 by yen */
type MediaKindCacheEntry = {
  /* 2026.11.15 이 결과를 읽을 때의 DB 데이터 버전(백그라운드 쓰기마다 증가) — 다르면 낡은 결과 by yen */
  version: number;
  photos: Photo[];
  after: PhotoPageCursor | null;
  hasNextPage: boolean;
  totalCount: number | null;
  matchingTotalCount: number | null;
};

type MatchingPhotoCount = { filterKey: string; total: number | null };
/* 2026.11.04 현재 세그먼트 썸네일이 먼저 그려지도록 다른 세그먼트 미리 읽기는 잠시 뒤에 시작 by yen */
const HOME_IDLE_DELAY_MS = 800;
type PhotoLoadStartSource = "idle" | "medialibrary";

/** ---------- HomeScreen ---------- */

function groupPlaces(rows: Awaited<ReturnType<typeof getDistinctPlaces>>) {
  /* 2026.10.19 같은 장소가 보강 전후로 다른 이름(근사 'Suwon' / 정밀 '수원시')을 갖는 동안
         목록에 두 번 나오지 않도록, 근사 이름을 묶음 기준으로 삼고 표시만 정밀 이름을 쓴다.
         선택값(라벨)은 아래 cityAliases로 확장해 양쪽 이름 모두와 매칭된다 by Claude */
  const groups = new Map<
    string,
    { country: string; label: string | null; names: Set<string> }
  >();
  for (const row of rows) {
    if (!row.countryCode || row.countryCode === "XX") continue;
    const country = countryDisplayName(row.countryCode);
    if (!country) continue;
    const groupKey = `${country}__${row.cityApprox ?? row.city ?? ""}`;
    const group = groups.get(groupKey) ?? {
      country,
      label: null,
      names: new Set<string>(),
    };
    if (row.city) group.names.add(row.city);
    if (row.cityApprox) group.names.add(row.cityApprox);
    /* 정밀 이름이 있으면 그것을 라벨로, 없으면 근사 이름 */
    group.label = row.city ?? group.label ?? row.cityApprox ?? null;
    groups.set(groupKey, group);
  }

  const options: { country: string; city: string | null }[] = [];
  const aliases: Record<string, string[]> = {};
  for (const group of groups.values()) {
    options.push({ country: group.country, city: group.label });
    if (group.label) aliases[group.label] = [...group.names];
  }

  return { options, aliases, hasCountries: groups.size > 0 };
}

export default function HomeScreen() {
  const router = useRouter();
  const navigation = useNavigation();
  /* 2026.04.22 홈 화면의 하드코딩 문구를 다국어로 전환하기 위해 공용 i18n 훅을 사용하도록 변경 by June */
  const { t, language } = useI18n();

  useEffect(() => {
    navigation.setOptions({ headerShown: false });
  }, [navigation]);

  const [matchingPhotoCount, setMatchingPhotoCount] =
    useState<MatchingPhotoCount | null>(null);
  const matchingPhotoCountRef = useRef<MatchingPhotoCount | null>(null);
  const [switchingKind, setSwitchingKind] = useState(false);
  const [indexRefresh, setIndexRefresh] = useState<symbol | null>(null);
  /* 2026.05.06 썸네일 선노출 이후 위치 팔로업 작업의 중복 실행을 막기 위해 in-flight ref를 추가 by June */
  /* 2026.05.06 기본 화면 위치 팔로업이 겹쳐 돌며 state 갱신 순서가 꼬이지 않도록 단일 실행 가드를 두기 위해 추가 by June */
  const locationFollowUpInFlightRef = useRef(false);
  /* 2026.05.06 동일 목록에 대한 위치 팔로업 반복 실행을 줄이기 위해 최근 처리 시그니처를 저장하는 ref를 추가 by June */
  /* 2026.05.06 동일 후보 목록에 대한 위치 팔로업 재실행을 건너뛰어 불필요한 OS 메타 조회/지오코딩 반복을 줄이기 위해 추가 by June */
  const locationFollowUpSignatureRef = useRef<string>("");
  /* 2026.05.26 Android에서 위치 권한 요청을 세션당 1회만 수행하기 위한 가드 ref by yen */
  const locationPermissionAskedRef = useRef(false);
  /* 2026.05.06 사용자가 선택한 사진의 우선 위치 로딩 중복 실행을 막기 위해 URI 기준 in-flight 집합을 추가 by June */
  /* 2026.05.06 사용자가 연속 탭/스와이프할 때 같은 URI 우선 로딩 중복 요청을 막아 체감 지연과 배터리 소모를 줄이기 위해 추가 by June */
  const priorityLocationInFlightRef = useRef<Set<string>>(new Set());
  /* 2026.04.15 iOS ph:// URI를 localUri로 변환한 결과를 재사용해 반복 조회 비용과 이미지 로더 충돌 노출을 줄이기 위해 캐시 추가 by June */
  const resolvedUriCacheRef = useRef<Map<string, string>>(new Map());

  // ---- 사진 목록/페이지네이션 ----
  const [photos, setPhotos] = useState<Photo[]>([]); // 화면에 뿌릴 가공된 데이터 (위치 필터 적용 후)
  const [gridRevision, setGridRevision] = useState(0);
  const warmRow = useRef({ start: -1, at: 0 });
  const gridWarmup = useRef<GridWarmupHandle>(null);
  const [photosAll, setPhotosAll] = useState<Photo[]>([]); // 날짜/시간 기준 원본 사진
  const [endCursor, setEndCursor] = useState<string | null>(null); // MediaLibrary가 돌려주는 다음 페이지 커서 문자열
  const [hasNextPage, setHasNextPage] = useState<boolean>(true); // 다음 페이지 있는지 여부

  const [viewerVisible, setViewerVisible] = useState(false);
  const [viewerIndex, setViewerIndex] = useState(0);
  const [viewerPhotoUris, setViewerPhotoUris] = useState<string[]>([]);
  /* 2026.04.28 썸네일 단계에서 ph:// 로더 충돌을 줄이기 위해 표시용 URI 캐시를 별도로 유지하도록 추가 by June */
  const [displayUriMap, setDisplayUriMap] = useState<Record<string, string>>(
    {},
  );
  const thumbnailReadyUrisRef = useRef(new Set<string>());
  const pendingPaintUrisRef = useRef(new Set<string>());
  const [hasPendingVisibleThumbnailPaint, setHasPendingVisibleThumbnailPaint] =
    useState(false);
  const thumbnailSkeletonAnim = useRef(new Animated.Value(0)).current;

  /** 2026.03.26 By June - 사진 목록/페이지네이션 관련 */
  const [initialLoading, setInitialLoading] = useState(false);
  const [backgroundLoading, setBackgroundLoading] = useState(false);
  const [emptyMessage, setEmptyMessage] = useState<TranslationKey | null>(null);
  const [didInitialLoad, setDidInitialLoad] = useState(false);
  const [hasPhotoAccess, setHasPhotoAccess] = useState<boolean | null>(null);
  const coordBackfillRunningRef = useRef(false);
  const placeBackfillRunningRef = useRef(false);
  const requestInFlightRef = useRef(false);
  const initialLoadStartedRef = useRef(false);
  /* 2026.05.28 사진 로딩/필터 변경 요청이 서로 덮어쓰지 않도록 최신 요청 ID와 pending reload를 추적 by June */
  const photoLoadRequestIdRef = useRef(0);
  const pendingReloadRef = useRef(false);
  const [pendingReloadVisible, setPendingReloadVisible] = useState(false);
  const [visibleLocationPreparing, setVisibleLocationPreparing] =
    useState(false);
  const visibleLocationPreparationPromiseRef = useRef<Promise<void> | null>(
    null,
  );
  const lastAutoAppendPageRef = useRef<string | null>(null);
  const photoGridListRef = useRef<FlatList<Photo> | null>(null);
  const photoGridScrollOffsetRef = useRef(0);
  const lastHomeInteractionAtRef = useRef(0);
  const markHomeInteraction = useCallback(() => {
    lastHomeInteractionAtRef.current = Date.now();
  }, []);
  /* 2026.04.22 날짜/시간 DB 경로에서도 스크롤 append를 지원하기 위해 현재 DB 페이지네이션 오프셋/활성 상태를 ref로 관리하도록 추가 by June */
  const dbDateTimePagingRef = useRef<{
    enabled: boolean;
    after: PhotoPageCursor | null;
  }>({
    enabled: false,
    after: null,
  });
  const [filterLoading, setFilterLoading] = useState(false);
  const [appendLoading, setAppendLoading] = useState(false);
  /** 2026.03.26 By June */

  const photosRef = useRef<Photo[]>(photos);
  const photosAllRef = useRef<Photo[]>(photosAll);
  const viewerIndexRef = useRef<number>(viewerIndex);
  const thumbnailBlockingUris = useMemo(
    () =>
      photos
        .slice(0, THUMBNAIL_BLOCKING_TARGET_COUNT)
        .map((photo) => photo.uri)
        .filter(Boolean),
    [photos],
  );
  const thumbnailBlockingSignature = useMemo(
    () => thumbnailBlockingUris.join("|"),
    [thumbnailBlockingUris],
  );

  // ----- analytics event helpers -----
  const home_view_start_ms_ref = useRef<number>(Date.now());

  // swipe threshold tracking (viewer)
  const swipe_count_ref = useRef(0);
  const swipe_threshold_fired_ref = useRef(false);
  const SWIPE_THRESHOLD = 10;

  const diffDaysDateOnly = useCallback((from: Date, to: Date) => {
    const fromMs = new Date(
      from.getFullYear(),
      from.getMonth(),
      from.getDate(),
      0,
      0,
      0,
      0,
    ).getTime();
    const toMs = new Date(
      to.getFullYear(),
      to.getMonth(),
      to.getDate(),
      0,
      0,
      0,
      0,
    ).getTime();
    return Math.round((toMs - fromMs) / 86400000);
  }, []);

  /** 2026.03.26 by June Edit Start */
  /* 2026.04.15 초기 기준 날짜를 렌더마다 재생성하지 않도록 고정해 필터/로드 콜백 재생성을 줄이기 위해 추가 by June */
  const baseTodayRef = useRef(new Date());
  const today = baseTodayRef.current;
  /* 2026.06.09 위치 검색 기본 범위를 최근 31일로 줄여 초기 비용과 첫 진입 대기 시간을 낮추기 위해 기본 시작일을 조정 by June */
  const defaultRangeStartRef = useRef(
    new Date(
      today.getFullYear(),
      today.getMonth(),
      today.getDate() - (DEFAULT_LOCATION_RANGE_DAYS - 1),
    ),
  );
  const defaultRangeStart = defaultRangeStartRef.current;

  const INITIAL_TARGET_COUNT = 30;
  const FILTER_RESET_TARGET_COUNT = 30;
  const APPEND_TARGET_COUNT = 30;

  /* 2026.04.22 빈 상태 문구를 다국어로 표시하기 위해 하드코딩 문자열을 번역 키 기반으로 교체 by June */
  const EMPTY_DEFAULT_MESSAGE = "noPhotosFound";

  const [filter, setFilter] = useState<FilterState>({
    dateStart: defaultRangeStart,
    /* 2026.04.15 초기 필터 종료일을 고정 기준 날짜로 맞춰 첫 렌더마다 값이 흔들리는 것을 방지하기 위해 수정 by June */
    dateEnd: today,
    timeStart: 0,
    timeEnd: 1439,
    countries: [],
    cities: [],
    /* 2026.11.04 기본 선택은 All by yen */
    /* 2026.11.15 기본은 셋 다 선택 by yen */
    mediaKinds: [...ALL_MEDIA_KINDS],
  });
  const filterRef = useRef<FilterState>(filter);
  const [restoredFilters, setRestoredFilters] = useState<boolean | null>(null);
  const commitFilters = useCallback(
    (next: FilterState) => {
      filterRef.current = next;
      setFilter(next);
      void saveHomeFilters(next, t);
    },
    [t],
  );

  const {
    mediaKindCacheSignature,
    matchingFilterKey,
    currentDateTimeFilterSignature,
    currentDateRangeDayCount,
  } = useFilterKeys(filter);
  const activeMatchingFilterKey = useMemo(
    () => matchingFilterKey(filter),
    [matchingFilterKey, filter],
  );
  const {
    lastLoadedBaseFilterRef,
    lastLoadedBaseFullyLoadedRef,
    loadedDateTimeCoverageRef,
    buildBaseDateTimeFilter,
    isDateTimeCoverageTimeCompatible,
    markLoadedBaseRange,
    loadAllPhotosFromDbForDateTime,
    pageKeyFor,
  } = usePhotoCoverage(photosAllRef, matchingFilterKey);
  const publishMatchingCount = useCallback(
    (f: FilterState, total: number | null) => {
      const filterKey = matchingFilterKey(f);
      if (filterKey !== matchingFilterKey(filterRef.current)) return;
      const previous = matchingPhotoCountRef.current;
      if (previous?.filterKey === filterKey && previous.total === total) return;
      const next = { filterKey, total };
      matchingPhotoCountRef.current = next;
      setMatchingPhotoCount(next);
    },
    [matchingFilterKey],
  );
  /* 2026.11.04 세그먼트 캐시 — 날짜/시간/위치 조건 시그니처가 같을 때만 유효 by yen */
  const mediaKindCacheRef = useRef<{
    signature: string;
    /* 2026.11.15 키는 선택 조합(mediaKindsKey) by yen */
    entries: Record<string, MediaKindCacheEntry>;
  } | null>(null);
  /* 2026.11.15 백그라운드 동기화/좌표·EXIF 판별이 DB를 바꾸면 세그먼트 캐시를 비움.
     그 전에 읽어 둔 화면 목록도 낡았으므로, 새로 조회하기 전까지는 떠날 때 캐시에 저장하지 않음 by yen */
  /* 2026.11.15 조회 도중 DB가 바뀌는 경우까지 막기 위해 플래그 대신 데이터 버전으로 비교 by yen */
  const dataVersionRef = useRef(0);
  const onCountInvalidated = useRef<(() => void) | null>(null);
  const visibleListVersionRef = useRef(0);
  const invalidateMediaKindCache = useCallback(() => {
    dataVersionRef.current += 1;
    onCountInvalidated.current?.();
    mediaKindCacheRef.current = null;
    console.log("[MediaKind] cache invalidated", {
      version: dataVersionRef.current,
    });
  }, []);
  /* 2026.11.04 빠르게 연속 전환할 때 늦게 도착한 이전 결과를 버리기 위한 토큰 by yen */
  const mediaKindSwitchTokenRef = useRef(0);
  /* 2026.11.08 인덱싱 중 Photos/Screenshots 결과가 비어 있으면 MediaLibrary 최근 30장만 거르는 폴백 대신
     DB를 주기적으로 다시 확인(인덱싱은 최신순이라 최근 사진의 판별은 금방 채워짐).
     토큰은 대기 중단 시 증가해 늦게 도착한 확인 결과를 버린다 by yen */
  /* 2026.11.08 인덱싱 중에 그려진 Photos/Screenshots 목록은 인덱싱이 끝나면 한 번 새로 고치기 위한 표시 by yen */
  const listLoadedWhileIndexingRef = useRef(false);
  const refreshMediaKindAfterIndexRef = useRef<(force?: boolean) => void>(
    () => {},
  );
  const [indexRefreshDeferred, setIndexRefreshDeferred] = useState(false);
  const [mediaKindIndexWaiting, setMediaKindIndexWaiting] = useState(0);
  const mediaKindIndexWaitTokenRef = useRef(0);
  const startMediaKindIndexWait = useCallback(() => {
    mediaKindIndexWaitTokenRef.current += 1;
    setEmptyMessage(null);
    setMediaKindIndexWaiting(mediaKindIndexWaitTokenRef.current);
  }, []);
  const stopMediaKindIndexWait = useCallback(() => {
    mediaKindIndexWaitTokenRef.current += 1;
    setMediaKindIndexWaiting(0);
  }, []);
  useEffect(() => {
    filterRef.current = filter;
  }, [filter]);

  /* 2026.10.19 장소 목록 갱신 함수는 아래에서 정의되므로(TDZ) ref로 간접 호출 by Claude */
  const refreshDbPlaceOptionsRef = useRef<() => void>(() => {});
  /* 2026.10.19 표시 라벨 → 해당 장소가 가질 수 있는 모든 도시명(정밀/근사) by Claude */
  const cityAliasesRef = useRef<Record<string, string[]>>({});
  /* 2026.06.23 해금 상태를 공용 리워드 게이트로 통합 — 광고 시청 시 모든 기능이 2시간 해금되고 위치 검색 게이트도 같은 해금을 공유 by yen */
  const {
    locationUnlockedUntil: earnedLocationUnlockedUntil,
    requestAccess: requestRewardAccess,
    isAdTransitionActive,
  } = useRewardGate();
  const recentHomeInteraction = useCallback(
    () =>
      isAdTransitionActive() ||
      Date.now() - lastHomeInteractionAtRef.current < HOME_IDLE_DELAY_MS,
    [isAdTransitionActive],
  );
  const rewardRoute = useRef<AbortController | null>(null);
  useFocusEffect(
    useCallback(() => {
      const controller = new AbortController();
      rewardRoute.current = controller;
      return () => {
        controller.abort();
        rewardRoute.current = null;
      };
    }, []),
  );
  const [locationSearchTargetTotalCount, setLocationSearchTargetTotalCount] =
    useState<number | null>(null);
  const reloadPhotosForFilterRef = useRef<() => Promise<void>>(async () => {});
  /* 2026.06.09 날짜 변경 후 팝업 응답 시점에 최신 재조회 함수를 안전하게 호출할 수 있도록 ref 선언을 앞당겨 TDZ를 제거 by June */
  const pendingTargetFilter = useRef<FilterState | null>(null);

  const currentSearchTargetCount = useMemo(() => {
    if (
      typeof locationSearchTargetTotalCount === "number" &&
      locationSearchTargetTotalCount > 0
    ) {
      return locationSearchTargetTotalCount;
    }
    if (photosAll.length > 0) return photosAll.length;
    if (photos.length > 0) return photos.length;
    return 30;
  }, [locationSearchTargetTotalCount, photos.length, photosAll.length]);

  const locationSearchTargetCountLabel = useMemo(
    () =>
      locationSearchTargetTotalCount === null
        ? "N+"
        : `${locationSearchTargetTotalCount.toLocaleString()}+`,
    [locationSearchTargetTotalCount],
  );

  const estimateLocationSearchSeconds = useCallback(
    (photoCount: number, dayCount: number) => {
      const normalizedPhotoCount = Math.max(1, photoCount);
      const normalizedDayCount = Math.max(1, dayCount);
      /* 2026.10.04 계수 재보정: 기존 0.18s/장·0.45s/일은 사진 단위 직렬 지오코딩 시절 값이라
         전체 기간 검색에서 추정치가 수십 분까지 치솟아 진행률이 1%에 고정되던 문제의 원인.
         키 단위 배치 + 오프라인 국가 판별 이후 실측 수준(수 초~수십 초)으로 낮추고 상한 90초 적용 by Claude */
      const estimated = Math.round(
        4 + normalizedPhotoCount * 0.006 + normalizedDayCount * 0.004,
      );
      return Math.max(6, Math.min(90, estimated));
    },
    [],
  );

  /* 2026.10.04 예상 시간을 '남은 실제 작업량' 기반 공식으로 계산:
     예상 = BASE + 좌표미보유수×RECOVERY + 전체행수×ROW (범위별 ms 단위 COUNT 2건).
     좌표가 영속화될수록(updatePhotoCoordinatesByAssetIds) 같은 범위의 예상/실제가 함께 줄어듦 by Claude */
  const [searchWorkEstimate, setSearchWorkEstimate] = useState<{
    signature: string;
    seconds: number;
    /* 2026.10.11 인덱스 미완성 구간은 카운트가 과소 추정되므로 적응형 스킵 판단에 함께 사용 by Claude */
    indexComplete: boolean;
    /* 콜드 구간에서 MediaLibrary가 알려준 범위 내 실제 사진 수(인덱스와 무관) by Claude */
    coldRangeCount: number | null;
  } | null>(null);

  const searchEstimateSignature = useCallback(
    (f: FilterState) =>
      `${dayStartMs(f.dateStart)}|${dayEndNextMs(f.dateEnd)}|${f.timeStart}|${f.timeEnd}`,
    [],
  );

  const refreshSearchWorkEstimate = useCallback(
    async (f: FilterState, updateTarget = false) => {
      try {
        const params = {
          dateStartMs: dayStartMs(f.dateStart),
          dateEndNextMs: dayEndNextMs(f.dateEnd),
          timeStart: f.timeStart,
          timeEnd: f.timeEnd,
        };
        const count = countPhotoMetadataByDateTime(params);
        // The progress estimate and pending search need the same date-only total.
        // The actual result count still applies location and media filters separately.
        if (updateTarget) {
          void count.then(
            (total) => {
              if (filterRef.current === f && !requestInFlightRef.current) {
                setLocationSearchTargetTotalCount(total >= 0 ? total : null);
              }
            },
            (error) =>
              console.log(
                "location search target count prefetch error:",
                error,
              ),
          );
        }
        const [totalRows, missingCoords, syncState] = await Promise.all([
          count,
          countPhotosMissingCoordsByDateTime(params),
          getPhotoSyncState(),
        ]);
        const indexComplete = !syncState.hasNextPage;

        /* 2026.10.11 콜드 구간은 DB 카운트가 과소라 MediaLibrary의 범위 실측 건수로 예상 시간을 계산 —
           '10장인데 5초' 같은 허위 표기와, 콜드 대범위의 과소 추정을 함께 수정 by Claude */
        let coldRangeCount: number | null = null;
        let seconds: number;
        if (indexComplete) {
          seconds = Math.round(
            Math.min(
              SEARCH_ESTIMATE_MAX_S,
              Math.max(
                SEARCH_ESTIMATE_BASE_S,
                SEARCH_ESTIMATE_BASE_S +
                  missingCoords * SEARCH_ESTIMATE_RECOVERY_S_PER_PHOTO +
                  totalRows * SEARCH_ESTIMATE_ROW_S_PER_ROW,
              ),
            ),
          );
        } else {
          try {
            const librarySnapshot = await MediaLibrary.getAssetsAsync({
              first: 1,
              mediaType: MediaLibrary.MediaType.photo,
              createdAfter: params.dateStartMs,
              createdBefore: params.dateEndNextMs,
            });
            coldRangeCount =
              typeof librarySnapshot.totalCount === "number"
                ? librarySnapshot.totalCount
                : null;
          } catch {
            coldRangeCount = null;
          }
          seconds = Math.round(
            Math.min(
              SEARCH_ESTIMATE_MAX_S,
              Math.max(
                SEARCH_ESTIMATE_BASE_S,
                SEARCH_ESTIMATE_BASE_S +
                  (coldRangeCount ?? totalRows) *
                    SEARCH_ESTIMATE_COLD_S_PER_PHOTO,
              ),
            ),
          );
        }

        if (filterRef.current !== f) return;
        setSearchWorkEstimate({
          signature: searchEstimateSignature(f),
          seconds,
          indexComplete,
          coldRangeCount,
        });
      } catch {
        /* 조회 실패 시 기존 카운트 공식으로 폴백 */
        if (filterRef.current === f) setSearchWorkEstimate(null);
      }
    },
    [searchEstimateSignature],
  );

  /* 필터가 바뀔 때마다 해당 범위의 작업량을 재조회 (COUNT 2건, ms 단위) */
  useEffect(() => {
    if (!didInitialLoad || hasPhotoAccess !== true) return;
    const updateTarget = pendingTargetFilter.current === filter;
    if (updateTarget) pendingTargetFilter.current = null;
    void refreshSearchWorkEstimate(filter, updateTarget);
  }, [didInitialLoad, hasPhotoAccess, filter, refreshSearchWorkEstimate]);

  /* 2026.10.19 Start/Later 프롬프트 제거로 '스킵 가능 여부' 판단이 더 이상 필요 없음.
     검색은 항상 즉시 실행되며, 느린 경우에만 지연된 진행 모달이 표시됨 by Claude */

  const estimateIncrementalLocationSearchSeconds = useCallback(
    (currentFilter: FilterState) => {
      const fallbackEstimate = estimateLocationSearchSeconds(
        currentSearchTargetCount,
        currentDateRangeDayCount,
      );

      /* 2026.10.04 범위별 실제 남은 작업량 기반 예상값이 있으면 우선 사용 by Claude */
      if (
        searchWorkEstimate &&
        searchWorkEstimate.signature === searchEstimateSignature(currentFilter)
      ) {
        return searchWorkEstimate.seconds;
      }

      const previousBaseFilter = lastLoadedBaseFilterRef.current;
      const loadedBaseCount = photosAllRef.current.length;

      if (!previousBaseFilter || loadedBaseCount <= 0) {
        return fallbackEstimate;
      }

      const previousStartMs = dayStartMs(previousBaseFilter.dateStart);
      const previousEndNextMs = dayEndNextMs(previousBaseFilter.dateEnd);
      const currentStartMs = dayStartMs(currentFilter.dateStart);
      const currentEndNextMs = dayEndNextMs(currentFilter.dateEnd);
      const overlaps =
        previousEndNextMs > currentStartMs &&
        previousStartMs < currentEndNextMs;

      if (!overlaps) {
        return fallbackEstimate;
      }

      const previousContainsCurrent =
        previousStartMs <= currentStartMs &&
        previousEndNextMs >= currentEndNextMs;

      if (previousContainsCurrent) {
        return Math.max(
          4,
          Math.min(10, Math.round(Math.max(4, fallbackEstimate * 0.18))),
        );
      }

      const currentRangeMs = Math.max(1, currentEndNextMs - currentStartMs);
      const overlapStartMs = Math.max(previousStartMs, currentStartMs);
      const overlapEndNextMs = Math.min(previousEndNextMs, currentEndNextMs);
      const overlapMs = Math.max(0, overlapEndNextMs - overlapStartMs);
      const reuseRatio = Math.min(1, Math.max(0, overlapMs / currentRangeMs));
      const newWorkRatio = Math.max(0.1, 1 - reuseRatio);
      const estimated = Math.round(fallbackEstimate * newWorkRatio);
      return Math.max(4, Math.min(fallbackEstimate, estimated));
    },
    [
      lastLoadedBaseFilterRef,
      currentDateRangeDayCount,
      currentSearchTargetCount,
      estimateLocationSearchSeconds,
      searchEstimateSignature,
      searchWorkEstimate,
    ],
  );

  const currentEstimatedLocationSearchSeconds = useMemo(
    () => estimateIncrementalLocationSearchSeconds(filter),
    [estimateIncrementalLocationSearchSeconds, filter],
  );

  const formatFilterForLog = useCallback((currentFilter: FilterState) => {
    return {
      dateStart: currentFilter.dateStart.toISOString().slice(0, 10),
      dateEnd: currentFilter.dateEnd.toISOString().slice(0, 10),
      timeStart: currentFilter.timeStart,
      timeEnd: currentFilter.timeEnd,
      countries: currentFilter.countries,
      cities: currentFilter.cities,
    };
  }, []);

  /* 2026.05.28 오래 걸리는 비동기 사진 로딩 요청이 최신 화면을 덮어쓰지 않도록 requestId 기반 가드 추가 by June */
  const beginPhotoLoad = useCallback(
    (source: PhotoLoadStartSource, currentFilter: FilterState) => {
      const requestId = photoLoadRequestIdRef.current + 1;
      photoLoadRequestIdRef.current = requestId;
      console.log("[PhotoLoad] start", {
        requestId,
        source,
        dateRange: formatFilterForLog(currentFilter),
      });
      return requestId;
    },
    [formatFilterForLog],
  );

  const isLatestPhotoLoad = useCallback((requestId: number) => {
    return photoLoadRequestIdRef.current === requestId;
  }, []);

  const skipStalePhotoLoad = useCallback((requestId: number, stage: string) => {
    console.log("[PhotoLoad] skipped stale", {
      requestId,
      current: photoLoadRequestIdRef.current,
      stage,
    });
  }, []);

  const prepareFilterChange = useCallback(
    (next: FilterState) => {
      pendingTargetFilter.current = next;
      setLocationSearchTargetTotalCount(null);
      commitFilters(next);
    },
    [commitFilters],
  );

  const pruneDisplayUriCacheForPhotos = useCallback((sourcePhotos: Photo[]) => {
    const keep = new Set(sourcePhotos.map((photo) => photo.uri));
    setDisplayUriMap((prev) => {
      const keptEntries = Object.entries(prev).filter(([uri]) => keep.has(uri));
      const fallbackEntries = Object.entries(prev).slice(
        -DISPLAY_URI_CACHE_MAX,
      );
      const next = Object.fromEntries(
        [...fallbackEntries, ...keptEntries].slice(-DISPLAY_URI_CACHE_MAX),
      );
      console.log("[Cache] displayUriMap size", {
        previous: Object.keys(prev).length,
        next: Object.keys(next).length,
      });
      return next;
    });
  }, []);

  const hydratePersistedDisplayUriCache = useCallback(
    async (sourcePhotos: Photo[], scope: string) => {
      if (Platform.OS !== "ios") return;
      const sourceUris = new Set<string>();
      const cache = resolvedUriCacheRef.current;
      const unresolvedUris: string[] = [];
      for (const { uri } of sourcePhotos) {
        if (!uri.startsWith("ph://") || sourceUris.has(uri)) continue;
        sourceUris.add(uri);
        if (!cache.has(uri)) unresolvedUris.push(uri);
      }
      if (sourceUris.size === 0) return;

      if (unresolvedUris.length > 0) {
        try {
          const rows = await getDisplayUriCacheBySourceUris(unresolvedUris);
          for (const row of rows) {
            if (
              !cache.has(row.sourceUri) &&
              row.displayUri.startsWith("file://")
            ) {
              cache.set(row.sourceUri, row.displayUri);
            }
          }
          console.log(
            `[Cache] displayUri persistent ${rows.length ? "hit" : "miss"}`,
            {
              scope,
              requested: unresolvedUris.length,
              hit: rows.length,
            },
          );
        } catch (err) {
          console.log("[Cache] displayUri persistent load error", {
            scope,
            err,
          });
        }
      }

      setDisplayUriMap((prev) => {
        let next = prev;
        for (const uri of sourceUris) {
          const resolved = cache.get(uri);
          if (!resolved || prev[uri] === resolved) continue;
          if (next === prev) next = { ...prev };
          next[uri] = resolved;
        }
        return next;
      });
    },
    [],
  );
  /** 2026.03.26 by June Edit End */

  const {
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
  } = useHomeSlideshow({
    viewerIndexRef,
    setViewerIndex,
    setViewerVisible,
    setViewerPhotoUris,
  });

  useEffect(() => {
    home_view_start_ms_ref.current = Date.now();

    void recordAnalyticsEvent("screen_home_viewed", {
      screen_name: "home",
    });
  }, []);

  useEffect(() => {
    photosRef.current = photos;
  }, [photos]);

  useEffect(() => {
    photosAllRef.current = photosAll;
  }, [photosAll]);

  /* 2026.04.15 SQLite 메타데이터 DB 초기화를 앱 진입 시 1회 수행해 동기화 대상 테이블/인덱스를 보장하기 위해 추가 by June */
  useEffect(() => {
    void initPhotoMetadataDb().catch((err) => {
      console.log("photo metadata db init error:", err);
    });
  }, []);

  useEffect(() => {
    return () => {
      // 앱 체류시간 측정
      const dwell_ms = Date.now() - home_view_start_ms_ref.current;
      void recordAnalyticsEvent("screen_home_exited", {
        screen_name: "home",
        dwell_ms,
      });
      // 화면 떠날 때 타이머 정리
      clearSlideshowTimer();
    };
  }, [clearSlideshowTimer]);

  const imagesWithLocation = useCallback(
    (images: Photo[]) =>
      enrichPhotoLocations(images, () => refreshDbPlaceOptionsRef.current()),
    [],
  );
  /* 2026.10.19 DB 경로가 위치 조건을 이미 SQL로 처리했으면 JS에서 다시 거르지 않는다.
     (MediaLibrary 폴백으로 들어온 사진은 SQL을 거치지 않았으므로 그때만 JS 필터 적용) by Claude */
  const deriveVisiblePhotos = useCallback(
    (
      baseItems: Photo[],
      currentFilter: FilterState,
      baseIsSortedAndUnique = false,
    ) => {
      const filteredBySql = dbDateTimePagingRef.current.enabled;
      const items = filteredBySql
        ? baseItems
        : applyLocationFilter(
            baseItems,
            currentFilter,
            t("othersNoLocation"),
            cityAliasesRef.current,
          );
      /* 2026.11.04 사진/스크린샷 조건은 항상 메모리에서도 거름 — SQL로 이미 걸렀으면 결과가 같고,
         기준 범위(mediaKind "all")로 적재한 경로에서는 이 단계가 실제 필터가 된다 by yen */
      /* 2026.11.15 다중 선택 — 판별값(mediaKind)이 없는 사진(MediaLibrary 경로)은 스크린샷 여부로만 구분 by yen */
      const mediaKinds = currentFilter.mediaKinds;
      const byKind = isAllMediaKinds(mediaKinds)
        ? items
        : items.filter((photo) =>
            mediaKinds.includes(
              photo.mediaKind ??
                (photo.isScreenshot ? "screenshots" : "photos"),
            ),
          );
      return baseIsSortedAndUnique
        ? byKind
        : sortPhotosForDisplay(dedupePhotosByUri(byKind));
    },
    [t],
  );

  /* 2026.10.04 오프라인 국가 표시명을 앱 언어 설정과 동기화하고, 이미 로드된 사진의 국가 라벨도
     즉시 재계산 — 언어 전환 직후 영어/한국어 국가명이 섞여 보이지 않도록 함 (좌표 기반 로컬 연산이라 µs 단위) by Claude */
  useEffect(() => {
    setCountryDisplayLanguage(language);

    setPhotosAll((prev) => {
      if (prev.length === 0) return prev;
      let changed = false;
      const next = prev.map((photo) => {
        const loc = photo.location;
        if (!loc) return photo;
        const latitude = Number(loc.latitude);
        const longitude = Number(loc.longitude);
        if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
          return photo;
        }
        const country = resolveCountryForCoords(latitude, longitude);
        if (!country || country === photo.country) return photo;
        changed = true;
        return { ...photo, country };
      });
      if (!changed) return prev;
      photosAllRef.current = next;
      const nextVisible = deriveVisiblePhotos(next, filterRef.current);
      photosRef.current = nextVisible;
      setPhotos(nextVisible);
      return next;
    });
  }, [language, deriveVisiblePhotos]);

  const ensureVisiblePhotosLocationReady = useCallback(async () => {
    if (visibleLocationPreparationPromiseRef.current) {
      return visibleLocationPreparationPromiseRef.current;
    }

    const currentPhotos = photosAllRef.current;
    if (currentPhotos.length === 0) return;

    const needsWork = currentPhotos.some(
      (photo) =>
        !photo.location ||
        !Number.isFinite(Number(photo.location.latitude)) ||
        !Number.isFinite(Number(photo.location.longitude)) ||
        !photo.city ||
        !photo.country,
    );

    if (!needsWork) return;

    const work = (async () => {
      setVisibleLocationPreparing(true);
      try {
        const withPlaces = await imagesWithLocation(currentPhotos);

        const nextByUri = new Map(
          withPlaces.map((photo) => [photo.uri, photo]),
        );

        setPhotosAll((prev) => {
          const nextBase = prev.map((photo) => {
            const next = nextByUri.get(photo.uri);
            return next ? { ...photo, ...next } : photo;
          });
          setPhotos(deriveVisiblePhotos(nextBase, filterRef.current));
          return nextBase;
        });
      } finally {
        setVisibleLocationPreparing(false);
        visibleLocationPreparationPromiseRef.current = null;
      }
    })();

    visibleLocationPreparationPromiseRef.current = work;
    return work;
  }, [deriveVisiblePhotos, imagesWithLocation]);

  const {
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
  } = useLocationSearchWorkflow({
    currentDateTimeFilterSignature,
    currentEstimatedLocationSearchSeconds,
    didInitialLoad,
    initialLoading,
    filterLoading,
    reloadPhotosForFilterRef,
    ensureVisiblePhotosLocationReady,
  });
  /** geocoding 필요 여부 판별 */
  /* 2026.05.06 사용자가 탭/스와이프로 선택한 단일 사진은 즉시 위치를 우선 보강해 체감 지연을 줄이기 위해 추가 by June */
  /* 2026.05.06 선택된 사진은 백그라운드 순서와 무관하게 즉시 위치를 보강해 상세 진입 직후 위치 공백 시간을 줄이기 위해 추가 by June */
  const prioritizePhotoLocation = useCallback(
    async (photo: Photo | undefined) => {
      if (!photo?.uri) return;
      if (
        photo.city ||
        photo.country ||
        (photo.coordsChecked && !photo.location)
      )
        return;
      if (priorityLocationInFlightRef.current.has(photo.uri)) return;

      priorityLocationInFlightRef.current.add(photo.uri);
      try {
        let latitude: number | null = photo.location
          ? Number(photo.location.latitude)
          : null;
        let longitude: number | null = photo.location
          ? Number(photo.location.longitude)
          : null;

        const hasValidCoords =
          typeof latitude === "number" &&
          typeof longitude === "number" &&
          Number.isFinite(latitude) &&
          Number.isFinite(longitude);

        if (!hasValidCoords) {
          try {
            const targetAssetId =
              photo.assetId ?? getAssetIdFromPhUri(photo.uri);
            /* 2026.10.04 위치 메타만 필요하므로 iCloud 원본 다운로드 방지 by Claude */
            const info = await readLocalAssetInfo(targetAssetId ?? photo.uri);
            if (info?.location) {
              const lat = Number(info.location.latitude);
              const lon = Number(info.location.longitude);
              if (Number.isFinite(lat) && Number.isFinite(lon)) {
                latitude = lat;
                longitude = lon;
                /* 2026.10.04 복구 좌표 영속화 by Claude */
                if (typeof targetAssetId === "string" && targetAssetId) {
                  void updatePhotoCoordinatesByAssetIds([
                    { assetId: targetAssetId, latitude: lat, longitude: lon },
                  ]).catch(() => {});
                }
              }
            }
          } catch (e) {
            console.log("priority location asset info error:", e);
          }
        }

        if (
          typeof latitude !== "number" ||
          typeof longitude !== "number" ||
          !Number.isFinite(latitude) ||
          !Number.isFinite(longitude)
        ) {
          return;
        }

        /* 2026.10.19 온라인 역지오코딩/지오코드 캐시를 사용하지 않는다 — 국가는 폴리곤,
           도시는 오프라인 도시 테이블로 통일해 목록/상세의 이름이 어긋나지 않게 함 by Claude */
        const countryCode = lookupCountryCode(latitude, longitude);
        const country = countryCode ? countryDisplayName(countryCode) : null;
        const city = countryCode
          ? approxCityForCoords(latitude, longitude, countryCode)
          : null;

        setPhotosAll((prev) => {
          const nextBase = prev.map((p) =>
            p.uri === photo.uri
              ? {
                  ...p,
                  location: p.location ?? { latitude, longitude },
                  city: city ?? p.city,
                  country: country ?? p.country,
                }
              : p,
          );
          setPhotos(deriveVisiblePhotos(nextBase, filterRef.current));
          return nextBase;
        });
      } finally {
        priorityLocationInFlightRef.current.delete(photo.uri);
      }
    },
    [deriveVisiblePhotos],
  );

  const {
    viewerByUri,
    currentViewerPhoto,
    fmtDateTime,
    viewerLocationText,
    handleViewerShare,
  } = useViewerDetails({
    photosAll,
    photos,
    viewerVisible,
    slideshowVisible,
    slideshowOn,
    viewerPhotoUris,
    viewerIndex,
    prioritizePhotoLocation,
    t,
  });
  /* 2026.05.27 선택 사진의 실제 위치 메타 보유 여부를 즉시 확인하기 위한 진단 로그 헬퍼 추가 by June */
  const debugPhotoLocationMeta = useCallback(async (photo: Photo) => {
    try {
      const uri = photo?.uri;
      if (!uri) return;

      const assetId = photo.assetId ?? getAssetIdFromPhUri(uri);
      if (!assetId && !uri.startsWith("file://")) {
        console.log(
          "[LOCATION_DEBUG] unsupported-uri",
          JSON.stringify({ uri }),
        );
        return;
      }
      const info = assetId
        ? await MediaLibrary.getAssetInfoAsync(assetId)
        : await MediaLibrary.getAssetInfoAsync(uri as any);
      if (!info) {
        console.log(
          "[LOCATION_DEBUG] selected_photo_meta",
          JSON.stringify({
            uri,
            assetId: assetId ?? null,
            infoIsNull: true,
            hasPhotoAssetId: !!photo.assetId,
          }),
        );
        return;
      }
      const exif: any = (info as any)?.exif ?? null;

      const exifGps =
        exif &&
        (exif.GPSLatitude ||
          exif.GPSLongitude ||
          exif.GPSLatitudeRef ||
          exif.GPSLongitudeRef)
          ? {
              GPSLatitude: exif.GPSLatitude ?? null,
              GPSLongitude: exif.GPSLongitude ?? null,
              GPSLatitudeRef: exif.GPSLatitudeRef ?? null,
              GPSLongitudeRef: exif.GPSLongitudeRef ?? null,
            }
          : null;

      console.log(
        "[LOCATION_DEBUG] selected_photo_meta",
        JSON.stringify({
          uri,
          assetId: assetId ?? null,
          hasPhotoAssetId: !!photo.assetId,
          infoHasLocation: !!info.location,
          infoLocation: info.location
            ? {
                latitude: Number(info.location.latitude),
                longitude: Number(info.location.longitude),
              }
            : null,
          localUri: info.localUri ?? null,
          infoUri: info.uri ?? null,
          exifGps,
        }),
      );
    } catch (e) {
      console.log("[LOCATION_DEBUG] selected_photo_meta_error", e);
    }
  }, []);

  /* 2026.05.06 초기 썸네일 선노출 후 위치(좌표→도시/국가)를 백그라운드에서 보강해 위치 누락 체감을 줄이기 위해 팔로업 함수를 추가 by June */
  /* 2026.05.06 초기 썸네일 노출 후 화면 상단 가시 범위 후보를 점진 보강해 썸네일 속도는 유지하면서 위치 누락을 줄이기 위해 추가 by June */
  const followUpVisibleLocations = useCallback(async () => {
    if (locationFollowUpInFlightRef.current) return;
    if (photosRef.current.length === 0) return;

    const candidates = photosRef.current
      .slice(0, 40)
      /* 2026.10.04 폴리곤으로 국가만 채워진 사진도 도시 후속 보강 대상이 되도록 OR 조건으로 변경 by Claude */
      .filter(
        (p) => (!p.city || !p.country) && (p.location || !p.coordsChecked),
      );

    if (candidates.length === 0) return;

    const signature = candidates.map((p) => p.uri).join("|");
    if (locationFollowUpSignatureRef.current === signature) return;

    locationFollowUpInFlightRef.current = true;
    locationFollowUpSignatureRef.current = signature;

    try {
      // Use the shared bounded reader and a single SQLite batch instead of
      // issuing up to 40 concurrent native reads before the same enrichment.
      const withPlaces = await imagesWithLocation(candidates);

      setPhotosAll((prev) => {
        const nextBase = mergePhotoPlaces(prev, withPlaces);
        if (nextBase === prev) return prev;
        setPhotos(deriveVisiblePhotos(nextBase, filterRef.current));
        return nextBase;
      });
    } finally {
      locationFollowUpInFlightRef.current = false;
    }
  }, [deriveVisiblePhotos, imagesWithLocation]);

  /* 2026.10.19 위치 선택기 목록을 '현재 로드된 사진'이 아니라 DB 전체에서 구성한다.
     기존에는 화면에 올라온 사진에만 있는 국가/도시가 보여서, 보유 중인데도 목록에
     없는 장소가 생겼다(PicQly-T는 DISTINCT 쿼리로 라이브러리 전체를 사용) by Claude */
  const [placeIndex, setPlaceIndex] = useState<
    ReturnType<typeof updatePlaceOptions>
  >({
    key: "",
    options: [],
    hasCountries: false,
  });
  const placeRangeKey = placeOptionsKey(filter, language);
  const dbPlaceOptions = placeIndex.options;
  const hasIndexedCountries = hasIndexedCountriesFor(placeIndex, placeRangeKey);

  /* 2026.11.11 PicQly-T처럼 위치 시트/지도는 탭하면 바로 연다 — 목록은 DB에서 바로 구성되고
     좌표/국가는 백그라운드 보강이 채운다. 이전엔 준비 중(preparing)이면 탭을 버리고, 준비가 끝나도
     시트를 열지 않아 '아무 반응 없음'으로 보였음 by yen */
  const prepareLocationPicker = useCallback(() => {
    if (!hasIndexedCountries) setPreparingRange(placeRangeKey);
    refreshDbPlaceOptionsRef.current();
    // The indexed list already covers this range. Leave GPS backfill to the sync loop.
    if (!hasIndexedCountries) void ensureVisiblePhotosLocationReady();
  }, [ensureVisiblePhotosLocationReady, hasIndexedCountries, placeRangeKey]);

  // Each publication belongs to the same date/time and language snapshot as its batch.
  type PlaceJob = {
    key: string;
    range: ReturnType<typeof activePlaceRange>;
    dirty: boolean;
  };
  const activePlaceJob = useRef<PlaceJob | null>(null);
  const publishPlaceOptions = useCallback(
    async (job: PlaceJob) => {
      try {
        /* 2026.12.18 선택한 날짜/시간 범위에 사진이 하나도 없는 나라/도시는 위치 목록에서 제외 by yen */
        const placeRange = job.range;
        const rows = await getDistinctPlaces(placeRange);
        if (job !== activePlaceJob.current) return;

        const { options, aliases, hasCountries } = groupPlaces(rows);

        /* 2026.10.19 위치 정보가 없는 사진 묶음 — PicQly-T의 Others 항목과 동일 by Claude */
        if (await hasPhotosWithoutLocation(placeRange)) {
          options.push({ country: t("othersNoLocation"), city: null });
        }
        if (job !== activePlaceJob.current) return;

        cityAliasesRef.current = aliases;
        const key = job.key;
        setPlaceIndex((prev) =>
          updatePlaceOptions(prev, key, options, hasCountries),
        );
      } catch (err) {
        console.log("place options load error:", err);
      }
    },
    [t],
  );

  const [preparingRange, setPreparingRange] = useState<string | null>(null);
  const refreshDbPlaceOptions = useCallback(async () => {
    if (hasPhotoAccess !== true) return;
    const current = filterRef.current;
    const key = placeOptionsKey(current, language);
    if (activePlaceJob.current?.key === key) {
      activePlaceJob.current.dirty = true;
      return;
    }
    const range = activePlaceRange(current);
    const job = { key, range, dirty: false };
    activePlaceJob.current = job;
    try {
      await publishPlaceOptions(job);
      let lastPublished = 0;
      let changed = false;
      while (activePlaceJob.current === job) {
        changed ||= job.dirty;
        job.dirty = false;
        const rows = await getPhotosMissingPlace(ACTIVE_PLACE_BATCH, range);
        if (activePlaceJob.current !== job) return;
        if (!rows.length) {
          if (changed || job.dirty) {
            await publishPlaceOptions(job);
            changed = false;
          }
          if (!job.dirty) break;
          continue;
        }
        setPreparingRange(key);
        await updatePhotoPlacesByAssetIds(rows.map(resolveIndexedPlace));
        if (activePlaceJob.current !== job) return;
        changed = true;
        if (Date.now() - lastPublished >= 200) {
          await publishPlaceOptions(job);
          lastPublished = Date.now();
          changed = false;
        }
        await new Promise((resolve) => setTimeout(resolve, 32));
      }
    } catch (error) {
      console.log("active place indexing error:", error);
    } finally {
      if (activePlaceJob.current === job) {
        activePlaceJob.current = null;
        setPreparingRange(null);
      }
    }
  }, [hasPhotoAccess, language, publishPlaceOptions]);

  useEffect(() => {
    refreshDbPlaceOptionsRef.current = () => {
      void refreshDbPlaceOptions();
    };
    return () => {
      refreshDbPlaceOptionsRef.current = () => {};
      activePlaceJob.current = null;
    };
  }, [refreshDbPlaceOptions]);

  /* 2026.12.18 날짜/시간 범위가 바뀌면 위치 시트를 열기 전에 목록을 미리 갱신 by yen */
  useEffect(() => {
    if (didInitialLoad || locationFilterOpenToken) void refreshDbPlaceOptions();
  }, [
    didInitialLoad,
    placeRangeKey,
    refreshDbPlaceOptions,
    locationFilterOpenToken,
  ]);

  /* 2026.10.11 첫 페인트 직후 첫 페이지(최대 100장)의 도시를 즉시 해소 — 상한 없이 실측해
     [FirstPageCity] 로그/metric으로 소요 시간을 확인한 뒤 예산(cutoff) 도입 여부를 결정 by Claude */
  const firstPageCityRanRef = useRef(false);
  const resolveFirstPageCities = useCallback(async () => {
    if (firstPageCityRanRef.current) return;
    const targets = photosAllRef.current.slice(0, FIRST_PAGE_CITY_COUNT);
    if (targets.length === 0) return;
    firstPageCityRanRef.current = true;
    const startedAt = Date.now();
    try {
      const withPlaces = await imagesWithLocation(targets);
      setPhotosAll((prev) => {
        const nextBase = mergePhotoPlaces(prev, withPlaces);
        if (nextBase === prev) return prev;
        photosAllRef.current = nextBase;
        const nextVisible = deriveVisiblePhotos(nextBase, filterRef.current);
        photosRef.current = nextVisible;
        setPhotos(nextVisible);
        return nextBase;
      });
      const elapsedMs = Date.now() - startedAt;
      console.log("[FirstPageCity] resolved", {
        ms: elapsedMs,
        photos: targets.length,
      });
      recordPerfMetric("home.first_page_city.ms", elapsedMs, {
        context: { photos: targets.length },
        logEvery: 1,
      });
    } catch (err) {
      console.log("[FirstPageCity] error", err);
    }
  }, [deriveVisiblePhotos, imagesWithLocation]);

  const {
    viewerImages,
    setViewerDetailUriMap,
    handleSlideshow,
    handleViewerPlayPress,
  } = useViewerPlayback({
    viewerVisible: viewerVisible && hasPhotoAccess === true,
    viewerIndex,
    viewerPhotoUris,
    displayUriMap,
    resolvedUriCacheRef,
    photosRef,
    viewerIndexRef,
    playSlides,
    slideshowOn,
    prioritizePhotoLocation,
  });
  /* 2026.10.12 '사진 세트 확정 → 첫 화면 썸네일 20장 페인트 완료'까지의 실제 시간을 계측 —
     남은 지연이 데이터 경로인지 디코드/렌더인지 분리하기 위한 지표 by Claude */
  const thumbnailPaintStartRef = useRef<number | null>(null);
  /* 2026.10.18 첫 화면 썸네일이 아직 그려지는 중이면 백그라운드 루프가 사진 API를 건드리지 않도록 하는 신호 by Claude */
  const foregroundBusyRef = useRef(true);
  const foregroundBusyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );

  const clearForegroundBusy = useCallback(() => {
    foregroundBusyRef.current = false;
    if (foregroundBusyTimerRef.current) {
      clearTimeout(foregroundBusyTimerRef.current);
      foregroundBusyTimerRef.current = null;
    }
  }, []);

  React.useLayoutEffect(() => {
    // Retain reused cells across filter changes. Appending leaves this group intact.
    warmRow.current.start = -1;
    gridWarmup.current?.prepare(null);
    const ready = thumbnailReadyUrisRef.current;
    if (ready.size) {
      const currentUris = new Set<string>();
      for (const photo of photos) currentUris.add(photo.uri);
      for (const uri of ready) {
        if (!currentUris.has(uri)) ready.delete(uri);
      }
    }
    const pending = new Set(
      thumbnailBlockingUris.filter((uri) => !ready.has(uri)),
    );
    pendingPaintUrisRef.current = pending;
    setHasPendingVisibleThumbnailPaint(pending.size > 0);
    thumbnailPaintStartRef.current =
      thumbnailBlockingUris.length > 0 ? Date.now() : null;
    /* 새 사진 세트가 그려지는 동안에는 다시 전경 우선 모드로 전환 by Claude */
    foregroundBusyRef.current = thumbnailBlockingUris.length > 0;
    if (foregroundBusyTimerRef.current) {
      clearTimeout(foregroundBusyTimerRef.current);
      foregroundBusyTimerRef.current = null;
    }
    if (thumbnailBlockingUris.length > 0) {
      /* 2026.10.18 onLoad 누락으로 백그라운드가 영구 정지하지 않도록 상한 해제 by Claude */
      foregroundBusyTimerRef.current = setTimeout(() => {
        foregroundBusyRef.current = false;
        foregroundBusyTimerRef.current = null;
      }, FOREGROUND_BUSY_MAX_MS);
    }
    /* 의도적으로 signature에만 반응 — 같은 세트의 ready 갱신에는 타이머를 리셋하지 않음 */
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [thumbnailBlockingSignature]);

  useEffect(() => {
    const startedAt = thumbnailPaintStartRef.current;
    if (startedAt === null) return;
    if (thumbnailBlockingUris.length === 0) return;
    if (pendingPaintUrisRef.current.size > 0) return;
    thumbnailPaintStartRef.current = null;
    clearForegroundBusy();
    const elapsedMs = Date.now() - startedAt;
    console.log("[ThumbnailPaint] first screen ready", {
      ms: elapsedMs,
      count: thumbnailBlockingUris.length,
    });
    recordPerfMetric("home.thumbnail_paint.ms", elapsedMs, {
      context: { count: thumbnailBlockingUris.length },
      logEvery: 1,
    });
  }, [
    thumbnailBlockingUris,
    hasPendingVisibleThumbnailPaint,
    clearForegroundBusy,
  ]);

  useEffect(() => {
    /* 언마운트 시 워치독 타이머 정리 by Claude */
    return () => {
      if (foregroundBusyTimerRef.current) {
        clearTimeout(foregroundBusyTimerRef.current);
        foregroundBusyTimerRef.current = null;
      }
    };
  }, []);

  // Only wait for the grid near the footer. Virtualized middle rows may never mount.
  const footerPending = useRef(new Set<string>());
  const [footerPainting, setFooterPainting] = useState(false);
  React.useLayoutEffect(() => {
    const pending = footerPending.current;
    pending.clear();
    if (!hasNextPage) {
      for (const { uri } of photos.slice(-INITIAL_TARGET_COUNT)) {
        if (uri && !thumbnailReadyUrisRef.current.has(uri)) pending.add(uri);
      }
    }
    setFooterPainting(pending.size > 0);
  }, [photos, hasNextPage]);

  const markThumbnailReady = useCallback((uri: string) => {
    if (!uri) return;
    thumbnailReadyUrisRef.current.add(uri);
    const footer = footerPending.current;
    if (footer.delete(uri) && !footer.size) setFooterPainting(false);
    const pending = pendingPaintUrisRef.current;
    if (pending.delete(uri) && pending.size === 0) {
      setHasPendingVisibleThumbnailPaint(false);
    }
  }, []);

  useEffect(() => {
    const loop = Animated.loop(
      Animated.timing(thumbnailSkeletonAnim, {
        toValue: 1,
        duration: 1550,
        isInteraction: false,
        easing: Easing.inOut(Easing.ease),
        useNativeDriver: true,
      }),
    );

    loop.start();

    return () => {
      loop.stop();
      thumbnailSkeletonAnim.stopAnimation();
      thumbnailSkeletonAnim.setValue(0);
    };
  }, [thumbnailSkeletonAnim]);

  const thumbnailSkeletonTranslateX = useMemo(
    () =>
      thumbnailSkeletonAnim.interpolate({
        inputRange: [0, 1],
        outputRange: [-imageWidth * 1.15, imageWidth * 1.35],
      }),
    [thumbnailSkeletonAnim],
  );

  /* 2026.06.02 초기/필터 로드 직후 자동 위치 보강은 사용자가 요청하지 않은 추가 작업이라 비활성화.
     위치 정보는 위치 필터 적용, 지도 진입, 썸네일 탭 같은 명시적 액션에서만 확장되도록 유지 by June */

  /* 2026.04.15 날짜/시간 전용 DB 조회 경로를 분리해 로케이션 필터 영역 영향 없이 성능 테스트 가능한 모듈 단위를 만들기 위해 추가 by June */
  /* 2026.11.11 화면의 국가/도시 선택을 SQL 장소 조건으로 변환 — 사진 목록과 지도 마커가 같은 기준을 쓰도록 분리.
     선택한 국가명 중 하나라도 코드로 변환되지 않으면 null by yen */
  const buildDbPlaceFilter = useCallback(
    (currentFilter: FilterState) => {
      /* 2026.10.18 국가/도시 조건을 SQL로 내림 — UI는 표시명으로 선택하므로 A3 코드로 역변환 by Claude */
      /* 2026.10.19 '위치 정보 없음' 항목은 국가 코드가 아니므로 분리해서 처리 by Claude */
      const noLocationLabel = t("othersNoLocation");
      const includeNoLocation =
        currentFilter.countries.includes(noLocationLabel);
      const selectedCountryNames = currentFilter.countries.filter(
        (name) => name !== noLocationLabel,
      );
      const mappedCountryCodes = selectedCountryNames
        .map((name) => countryCodeForDisplayName(name))
        .filter((code): code is string => !!code);
      if (mappedCountryCodes.length !== selectedCountryNames.length)
        return null;

      /* 선택한 도시 라벨을 같은 장소의 모든 이름(정밀/근사)으로 확장 */
      const expandedCities = Array.from(
        new Set(
          currentFilter.cities.flatMap(
            (label) => cityAliasesRef.current[label] ?? [label],
          ),
        ),
      );
      return {
        countryCodes: mappedCountryCodes,
        cities: expandedCities,
        includeNoLocation,
      };
    },
    [t],
  );

  const countMatches = useCallback<CountMatches>(
    async (draft) => {
      const current = withLocationIgnoredForScreenshots({
        ...filter,
        ...draft,
        noLocations: "countries" in draft ? false : filter.noLocations,
      });
      if (current.noLocations) return 0;
      const place = buildDbPlaceFilter(current);
      if (!place) return null;
      const version = dataVersionRef.current;
      const [state, total] = await Promise.all([
        getPhotoSyncState(),
        countPhotoMetadataByDateTime({
          dateStartMs: dayStartMs(current.dateStart),
          dateEndNextMs: dayEndNextMs(current.dateEnd),
          timeStart: current.timeStart,
          timeEnd: current.timeEnd,
          mediaKinds: current.mediaKinds,
          place,
        }),
      ]);
      return state.hasNextPage || version !== dataVersionRef.current
        ? "pending"
        : total;
    },
    [buildDbPlaceFilter, filter],
  );

  const tryLoadPhotosFromDbForDateTime = useCallback(
    async (
      currentFilter: FilterState,
      limit: number,
      after: PhotoPageCursor | null = null,
      shouldStopPrefetch?: () => boolean,
      assertCurrent?: () => void,
    ) => {
      /* 2026.04.22 DB 날짜/시간 조회 지연을 계측해 MediaLibrary fallback 대비 성능 차이를 수치화하기 위해 타이머를 추가 by June */
      const dbLoadStartedAt = Date.now();
      /* 2026.11.04 Screenshots 선택 중에는 장소 SQL 조건을 걸지 않음 by yen */
      currentFilter = withLocationIgnoredForScreenshots(currentFilter);
      if (currentFilter.noLocations) {
        return {
          usedDb: true as const,
          photos: [] as Photo[],
          dbHasMore: false,
          nextAfter: after,
          isIndexComplete: true,
          totalCount: 0,
          matchingTotalCount: 0,
        };
      }
      if (!shouldStopPrefetch) {
        await showLocationSearchPhaseText(locationSearchPhaseLabels.db);
      }
      const hasLocationFilter =
        currentFilter.countries.length > 0 || currentFilter.cities.length > 0;

      /* 2026.10.19 장소 준비 여부로 기존 경로에 양보하던 가드 제거 — PicQly-T처럼 항상 DB가
         답한다(아직 보강되지 않은 사진은 country_code가 없으므로 자연스럽게 매칭되지 않음) by Claude */

      /* 2026.11.16 전체 사진 COUNT(매번 전체 스캔) 대신 존재 여부만 확인하고, 동기화 상태 조회와 동시에 실행 by yen */
      const metaStartedAt = Date.now();
      assertCurrent?.();
      const [hasMetadata, syncState] = await Promise.all([
        hasPhotoMetadata(),
        getPhotoSyncState(),
      ]);
      assertCurrent?.();
      const metaMs = Date.now() - metaStartedAt;
      if (!shouldStopPrefetch && (!hasMetadata || syncState.hasNextPage)) {
        listLoadedWhileIndexingRef.current = true;
      }
      const prefetchInterrupted = shouldStopPrefetch?.();
      if (
        (!hasMetadata &&
          (syncState.hasNextPage ||
            isAllMediaKinds(currentFilter.mediaKinds))) ||
        prefetchInterrupted
      ) {
        /* 2026.04.22 DB 미적재 상태 분기를 계측해 초기 동기화 완료 전 fallback 비율을 확인하기 위해 추가 by June */
        recordPerfMetric(
          "home.db_datetime_query.ms",
          Date.now() - dbLoadStartedAt,
          {
            context: {
              usedDb: false,
              reason: prefetchInterrupted
                ? "prefetch_interrupted"
                : "metadata_empty",
              limit,
            },
            logEvery: 3,
          },
        );
        return {
          usedDb: false as const,
          photos: [] as Photo[],
          dbHasMore: false,
          nextAfter: after,
          isIndexComplete: false,
          totalCount: 0,
          matchingTotalCount: null,
        };
      }
      /* 2026.04.22 인덱싱 완료 여부를 함께 확인해 DB 단독 신뢰 여부를 결정하기 위해 동기화 상태 조회 추가 by June */
      /* 2026.11.16 동기화 상태는 위에서 함께 조회 by yen */
      const isIndexComplete = !syncState.hasNextPage;
      /* 2026.11.08 인덱싱 중 조회한 결과는 판별이 덜 된 상태 — 인덱싱 완료 후 새로 고침 대상으로 표시 by yen */
      const queryDateStartMs = dayStartMs(currentFilter.dateStart);
      const queryDateEndNextMs = dayEndNextMs(currentFilter.dateEnd);
      /* 2026.11.11 장소 조건 계산을 buildDbPlaceFilter로 분리(지도 마커 조회와 같은 기준 사용) by yen */
      const placeFilter = buildDbPlaceFilter(currentFilter);

      /* 2026.10.18 선택한 국가명 중 하나라도 코드로 변환되지 않으면(지오코더 표기 등 카탈로그 외 값)
         SQL 조건이 과소/누락되어 결과가 틀어지므로 기존 경로로 양보 by Claude */
      if (!placeFilter) {
        recordPerfMetric(
          "home.db_datetime_query.ms",
          Date.now() - dbLoadStartedAt,
          {
            context: {
              usedDb: false,
              reason: "country_code_unmapped",
              selected: currentFilter.countries.length,
            },
            logEvery: 1,
          },
        );
        return {
          usedDb: false as const,
          photos: [] as Photo[],
          dbHasMore: false,
          nextAfter: after,
          isIndexComplete: false,
          totalCount: 0,
          matchingTotalCount: null,
        };
      }

      /* 2026.11.16 전체 건수(COUNT)와 첫 페이지 조회를 순서대로 기다리지 않고 동시에 실행 by yen */
      const queryStartedAt = Date.now();
      let countQueryMs = 0;
      let pageQueryMs = 0;
      const readVersion = dataVersionRef.current;
      // Check pending work before reading results so a completed batch cannot
      // turn an earlier empty page into an apparently final zero.
      const range = activePlaceRange(currentFilter);
      const needsKind = distinguishesPhotosAndOthers(currentFilter);
      const [pendingCoords, pendingPlaces] = await Promise.all([
        !after && isIndexComplete && (needsKind || hasLocationFilter)
          ? getPhotosMissingCoords(4, range, !hasLocationFilter)
          : [],
        !after && isIndexComplete && hasLocationFilter
          ? getPhotosMissingPlace(1, range)
          : [],
      ]);
      const pendingKey =
        pendingCoords.length || pendingPlaces.length
          ? JSON.stringify([pendingCoords, pendingPlaces[0]?.assetId])
          : null;
      assertCurrent?.();
      const totalCountPromise = countPhotoMetadataByDateTime({
        dateStartMs: queryDateStartMs,
        dateEndNextMs: queryDateEndNextMs,
        timeStart: currentFilter.timeStart,
        timeEnd: currentFilter.timeEnd,
        place: placeFilter,
        /* 2026.11.04 사진/스크린샷 조건도 SQL로 by yen */
        mediaKinds: currentFilter.mediaKinds,
      }).finally(() => {
        countQueryMs = Date.now() - queryStartedAt;
      });

      const pageStartedAt = Date.now();
      const rowsPromise = queryPhotoMetadataByDateTime({
        dateStartMs: queryDateStartMs,
        dateEndNextMs: queryDateEndNextMs,
        timeStart: currentFilter.timeStart,
        timeEnd: currentFilter.timeEnd,
        /* 2026.04.22 hasMore 판정을 위해 limit+1을 조회하고 1건 초과 시 다음 페이지 존재로 판단하도록 수정 by June */
        limit: limit + 1,
        /* 2026.09.02 append 이어읽기를 OFFSET 대신 keyset 커서로 수행해 백그라운드 인덱싱 중 페이지 밀림을 방지 by Claude */
        after,
        place: placeFilter,
        /* 2026.11.04 사진/스크린샷 조건도 SQL로 by yen */
        mediaKinds: currentFilter.mediaKinds,
      }).finally(() => {
        pageQueryMs = Date.now() - pageStartedAt;
      });
      const [totalCount, rows] = await Promise.all([
        totalCountPromise,
        rowsPromise,
      ]);
      assertCurrent?.();
      const matchingTotalCount =
        isIndexComplete &&
        !pendingKey &&
        !(
          after &&
          (((needsKind || hasLocationFilter) &&
            coordBackfillRunningRef.current) ||
            (hasLocationFilter && placeBackfillRunningRef.current))
        ) &&
        readVersion === dataVersionRef.current
          ? totalCount
          : null;
      const queryMs = Date.now() - queryStartedAt;

      console.log("[PhotoLoad] db query range", {
        dateStart: new Date(queryDateStartMs).toISOString(),
        dateEndNext: new Date(queryDateEndNextMs).toISOString(),
        timeStart: currentFilter.timeStart,
        timeEnd: currentFilter.timeEnd,
        limit,
        after: after ? after.takenAt : null,
        isIndexComplete,
        /* 2026.11.16 단계별 소요 시간(상태 확인 / COUNT+페이지 조회) by yen */
        metaMs,
        queryMs,
        countQueryMs,
        pageQueryMs,
        kinds: currentFilter.mediaKinds.join("+"),
      });

      /* 2026.04.22 limit+1 조회 결과에서 초과 1건 존재 여부를 hasMore로 변환해 스크롤 추가 로딩 가능 여부를 계산하기 위해 추가 by June */
      const dbHasMore = rows.length > limit;
      /* 2026.04.22 실제 렌더에는 요청 limit까지만 반영해 이전 화면 밀도/성능 기준을 유지하기 위해 trim 처리 추가 by June */
      const trimmedRows = dbHasMore ? rows.slice(0, limit) : rows;

      // SQLite orders by taken_at DESC, asset_id DESC (the primary key).
      const photosFromDb = mapDbRowsToPhotos(trimmedRows);
      /* 2026.04.15 DB 조회 함수는 필터링/정렬만 담당하고 URI 정규화는 실제 노출 개수 확정 후 호출하도록 분리해 장기 범위 성능을 개선하기 위해 수정 by June */
      /* 2026.11.16 정렬은 수십 건이라 즉시 끝나므로 단계 문구 표시용 렌더 양보(await)를 생략 — 문구만 바로 갱신 by yen */
      if (!shouldStopPrefetch) {
        setLocationSearchPhaseText(locationSearchPhaseLabels.sort);
      }

      /* 2026.04.22 인덱싱 미완료 상태에서 DB 결과가 비어 있으면 MediaLibrary fallback을 허용해 false-empty를 방지하기 위해 가드 추가 by June */
      /* 2026.11.11 위치 조건이 있으면 PicQly-T처럼 DB만 답한다 — 폴백(MediaLibrary)은 사진마다 GPS를 다시 읽어
         느리고 위치 시트/스크롤을 막았음. GPS가 아직 안 읽힌 사진은 백그라운드 보강 후 매칭됨 by yen */
      if (!isIndexComplete && photosFromDb.length === 0 && !hasLocationFilter) {
        /* 2026.04.22 인덱싱 미완료 false-empty fallback을 계측해 재탐색 발생 빈도를 추적하기 위해 추가 by June */
        recordPerfMetric(
          "home.db_datetime_query.ms",
          Date.now() - dbLoadStartedAt,
          {
            context: { usedDb: false, reason: "index_incomplete_empty", limit },
            logEvery: 2,
          },
        );
        return {
          usedDb: false as const,
          photos: [] as Photo[],
          dbHasMore: false,
          nextAfter: after,
          isIndexComplete,
          totalCount,
          matchingTotalCount: null,
        };
      }

      /* 2026.04.22 DB 조회 성공 지연을 결과 건수와 함께 기록해 장기 범위 검색 최적화 튜닝 포인트를 찾기 위해 계측을 추가 by June */
      recordPerfMetric(
        "home.db_datetime_query.ms",
        Date.now() - dbLoadStartedAt,
        {
          context: {
            usedDb: true,
            resultCount: photosFromDb.length,
            limit,
            after: after ? after.takenAt : null,
            dbHasMore,
            isIndexComplete,
          },
          logEvery: 2,
        },
      );

      return {
        usedDb: true as const,
        photos: photosFromDb,
        pendingKey,
        dbHasMore,
        isIndexComplete,
        totalCount,
        matchingTotalCount,
        /* 2026.09.02 다음 append 시작점을 마지막 raw row의 (takenAt, assetId) keyset 커서로 계산해 OFFSET 드리프트를 제거 by Claude */
        nextAfter:
          trimmedRows.length > 0 &&
          typeof trimmedRows[trimmedRows.length - 1].takenAt === "number"
            ? {
                takenAt: trimmedRows[trimmedRows.length - 1].takenAt as number,
                assetId: trimmedRows[trimmedRows.length - 1].assetId,
              }
            : after,
      };
    },
    [
      locationSearchPhaseLabels.db,
      locationSearchPhaseLabels.sort,
      setLocationSearchPhaseText,
      showLocationSearchPhaseText,
      buildDbPlaceFilter,
    ],
  );

  /* 2026.11.11 지도 마커는 DB에서 현재 필터에 맞는 좌표 보유 사진 전체를 바로 조회(사진 파일별 GPS 읽기 없음) by yen */
  const [mapPhotos, setMapPhotos] = useState<Photo[]>([]);
  const [loadingMapPhotos, setLoadingMapPhotos] = useState(false);
  const mapRequest = useRef(0);
  const loadMapPhotos = useCallback(
    async (signal: AbortSignal) => {
      const request = ++mapRequest.current;
      const current = () => request === mapRequest.current && !signal.aborted;
      setLoadingMapPhotos(true);
      try {
        /* Screenshots 선택 중에는 장소 조건을 걸지 않음(목록과 동일) */
        const currentFilter = withLocationIgnoredForScreenshots(
          filterRef.current,
        );
        if (currentFilter.noLocations) {
          setMapPhotos([]);
          return;
        }
        const place = buildDbPlaceFilter(currentFilter);
        if (!place) {
          /* 장소 조건을 SQL로 못 바꾸는 예외 경우에는 그리드에 로드된 사진으로 대체 */
          setMapPhotos(photosAllRef.current);
          return;
        }
        const rows = await queryPhotoMapPointsByDateTime({
          dateStartMs: dayStartMs(currentFilter.dateStart),
          dateEndNextMs: dayEndNextMs(currentFilter.dateEnd),
          timeStart: currentFilter.timeStart,
          timeEnd: currentFilter.timeEnd,
          limit: MAP_POINTS_LIMIT,
          place,
          mediaKinds: currentFilter.mediaKinds,
        });
        if (current()) {
          setMapPhotos(mapDbRowsToPhotos(rows));
          if (
            rows.some(
              (row) =>
                !row.countryCode ||
                row.countryCode === "XX" ||
                (!row.city && !row.cityApprox),
            )
          )
            refreshDbPlaceOptionsRef.current();
        }
      } catch (error) {
        console.log("[Map] marker query failed", String(error));
        if (current()) setMapPhotos(photosAllRef.current);
      } finally {
        if (request === mapRequest.current) setLoadingMapPhotos(false);
      }
    },
    [buildDbPlaceFilter],
  );

  const collectAllPhotosForDateTimeRange = useCallback(
    async (currentFilter: FilterState) => {
      await showLocationSearchPhaseText(locationSearchPhaseLabels.target);
      const collected: Photo[] = [];
      let cursor: string | null = null;
      let nextPage = true;
      let totalCount = 0;
      /* 2026.09.02 필터 변경으로 최신 요청이 아니게 된 스캔이 끝까지 도는 문제를 막기 위해 시작 시점 요청 ID를 캡처 by Claude */
      const requestIdAtStart = photoLoadRequestIdRef.current;
      let aborted = false;

      while (nextPage) {
        /* 2026.09.02 페이지 단위로 최신 요청 여부를 확인해 stale 스캔을 조기 종료 by Claude */
        if (photoLoadRequestIdRef.current !== requestIdAtStart) {
          aborted = true;
          break;
        }
        const result = await fetchAssetsPage({
          after: cursor,
          first: FETCH_PAGE_SIZE,
          createdAfter: dayStartMs(currentFilter.dateStart),
          createdBefore: dayEndNextMs(currentFilter.dateEnd),
        });

        totalCount = result.totalCount ?? totalCount;
        const assets = (result.assets ?? []).filter((asset) =>
          matchesDateTimeFilter(asset, currentFilter),
        );
        await showLocationSearchPhaseText(locationSearchPhaseLabels.enrich);
        const needsLocation = shouldUseGeocoding(currentFilter);
        let photosChunk = await hydrateAssetsToPhotos(assets, {
          enrichLocationOnAndroid: needsLocation,
        });

        if (needsLocation) {
          photosChunk = await imagesWithLocation(photosChunk);
        }

        collected.push(...photosChunk);
        cursor = result.endCursor ?? null;
        nextPage = result.hasNextPage;
      }

      await showLocationSearchPhaseText(locationSearchPhaseLabels.sort);
      return {
        photos: sortPhotosForDisplay(dedupePhotosByUri(collected)),
        totalCount,
        aborted,
      };
    },
    [
      imagesWithLocation,
      locationSearchPhaseLabels.enrich,
      locationSearchPhaseLabels.sort,
      locationSearchPhaseLabels.target,
      showLocationSearchPhaseText,
    ],
  );

  const loadPhotosForDateTimeSegment = useCallback(
    async (currentFilter: FilterState) => {
      /* 2026.11.04 Screenshots 선택 중에는 위치 조건 무시 by yen */
      currentFilter = withLocationIgnoredForScreenshots(currentFilter);
      const hasLocationFilter =
        currentFilter.countries.length > 0 || currentFilter.cities.length > 0;
      // A nonempty DB slice is authoritative only after indexing finishes.
      if (!hasLocationFilter && !(await getPhotoSyncState()).hasNextPage) {
        await showLocationSearchPhaseText(locationSearchPhaseLabels.db);
        const dbLoaded = await loadAllPhotosFromDbForDateTime(currentFilter);
        if (dbLoaded.isCacheHit) {
          await showLocationSearchPhaseText(locationSearchPhaseLabels.sort);
          return {
            photos: dbLoaded.photos,
            totalCount: dbLoaded.totalCount,
            source: "db" as const,
            aborted: false,
          };
        }
      }

      await showLocationSearchPhaseText(locationSearchPhaseLabels.target);
      const mediaLoaded = await collectAllPhotosForDateTimeRange(currentFilter);
      return {
        photos: mediaLoaded.photos,
        totalCount: mediaLoaded.totalCount,
        source: "medialibrary" as const,
        aborted: mediaLoaded.aborted,
      };
    },
    [
      collectAllPhotosForDateTimeRange,
      loadAllPhotosFromDbForDateTime,
      locationSearchPhaseLabels.db,
      locationSearchPhaseLabels.sort,
      locationSearchPhaseLabels.target,
      showLocationSearchPhaseText,
    ],
  );

  /* 2026.06.11 완전 로드된 coverage를 여러 조각까지 재사용하고, 빠진 구간만 보충해서 이어붙이도록 확장 by June */
  const tryReuseLoadedBaseRangeFromMemory = useCallback(
    async (currentFilter: FilterState, requestId: number) => {
      await showLocationSearchPhaseText(locationSearchPhaseLabels.target);
      const requestedStartMs = dayStartMs(currentFilter.dateStart);
      const requestedEndNextMs = dayEndNextMs(currentFilter.dateEnd);

      const candidateCoverages = loadedDateTimeCoverageRef.current
        .filter(
          (entry) =>
            entry.fullyLoaded &&
            isDateTimeCoverageTimeCompatible(entry, currentFilter) &&
            entry.dateEndNextMs > requestedStartMs &&
            entry.dateStartMs < requestedEndNextMs,
        )
        .sort((a, b) => {
          if (a.dateStartMs !== b.dateStartMs) {
            return a.dateStartMs - b.dateStartMs;
          }
          return a.dateEndNextMs - b.dateEndNextMs;
        });

      if (candidateCoverages.length === 0) return false;

      const reusedPhotos: Photo[] = [];
      const missingIntervals: { startMs: number; endMs: number }[] = [];
      let cursor = requestedStartMs;

      for (const coverage of candidateCoverages) {
        const sliceStartMs = Math.max(requestedStartMs, coverage.dateStartMs);
        const sliceEndNextMs = Math.min(
          requestedEndNextMs,
          coverage.dateEndNextMs,
        );
        if (sliceStartMs >= sliceEndNextMs) continue;

        if (sliceStartMs > cursor) {
          missingIntervals.push({
            startMs: cursor,
            endMs: sliceStartMs,
          });
        }

        reusedPhotos.push(
          ...coverage.photos.filter((photo) => {
            const ts = photo.takenAt;
            if (typeof ts !== "number" || !Number.isFinite(ts)) return true;
            return ts >= sliceStartMs && ts < sliceEndNextMs;
          }),
        );

        cursor = Math.max(cursor, sliceEndNextMs);
      }

      if (reusedPhotos.length === 0) return false;

      if (cursor < requestedEndNextMs) {
        missingIntervals.push({
          startMs: cursor,
          endMs: requestedEndNextMs,
        });
      }

      const gapPhotos: Photo[] = [];

      for (const gap of missingIntervals) {
        if (gap.startMs >= gap.endMs) continue;

        const gapFilter = {
          ...currentFilter,
          dateStart: new Date(gap.startMs),
          dateEnd: new Date(gap.endMs - 1),
        };
        if (!isLatestPhotoLoad(requestId)) return false;
        const gapResult = await loadPhotosForDateTimeSegment(gapFilter);

        /* 2026.09.02 stale 스캔이 중단된 경우 부분 결과를 완전 로드로 오기록하지 않도록 적용을 건너뜀 (대기 중 재검색이 최신 필터로 다시 실행됨) by Claude */
        if (gapResult.aborted) {
          return true;
        }
        gapPhotos.push(...gapResult.photos);
      }

      await showLocationSearchPhaseText(locationSearchPhaseLabels.sort);
      const nextBase = sortPhotosForDisplay(
        dedupePhotosByUri([...reusedPhotos, ...gapPhotos]),
      );
      const nextVisible = deriveVisiblePhotos(nextBase, currentFilter, true);

      await showLocationSearchPhaseText(locationSearchPhaseLabels.thumbnail);
      if (!isLatestPhotoLoad(requestId)) return false;
      setPhotosAll(nextBase);
      setPhotos(nextVisible);
      photosAllRef.current = nextBase;
      photosRef.current = nextVisible;
      pruneDisplayUriCacheForPhotos(nextBase);
      setEndCursor(null);
      setHasNextPage(false);
      dbDateTimePagingRef.current = { enabled: false, after: null };
      setLocationSearchTargetTotalCount(nextVisible.length);
      await showLocationSearchPhaseText(locationSearchPhaseLabels.apply);
      markLoadedBaseRange(currentFilter, true);
      setEmptyMessage(nextVisible.length === 0 ? EMPTY_DEFAULT_MESSAGE : null);
      return true;
    },
    [
      isLatestPhotoLoad,
      loadedDateTimeCoverageRef,
      deriveVisiblePhotos,
      isDateTimeCoverageTimeCompatible,
      locationSearchPhaseLabels.apply,
      locationSearchPhaseLabels.sort,
      locationSearchPhaseLabels.target,
      locationSearchPhaseLabels.thumbnail,
      loadPhotosForDateTimeSegment,
      markLoadedBaseRange,
      pruneDisplayUriCacheForPhotos,
      showLocationSearchPhaseText,
    ],
  );

  const tryApplyIncrementalDateRangeReload = useCallback(
    async (currentFilter: FilterState, requestId: number) => {
      const previousBaseFilter = lastLoadedBaseFilterRef.current;
      // A partial first page cannot stand in for the entire previous date range.
      if (!previousBaseFilter || !lastLoadedBaseFullyLoadedRef.current)
        return false;

      const previousContainsCurrent =
        previousBaseFilter.dateStart <= currentFilter.dateStart &&
        previousBaseFilter.dateEnd >= currentFilter.dateEnd;

      if (
        previousContainsCurrent &&
        isDateTimeCoverageTimeCompatible(previousBaseFilter, currentFilter) &&
        photosAllRef.current.length > 0
      ) {
        const startMs = dayStartMs(currentFilter.dateStart);
        const endMs = dayEndNextMs(currentFilter.dateEnd);
        const nextBase = photosAllRef.current.filter((photo) => {
          const ts = photo.takenAt;
          if (typeof ts !== "number" || !Number.isFinite(ts)) return true;
          return (
            ts >= startMs &&
            ts < endMs &&
            inTimeWindow(ts, currentFilter.timeStart, currentFilter.timeEnd)
          );
        });
        const nextVisible = deriveVisiblePhotos(nextBase, currentFilter);

        await showLocationSearchPhaseText(locationSearchPhaseLabels.apply);
        if (!isLatestPhotoLoad(requestId)) return false;
        setPhotosAll(nextBase);
        setPhotos(nextVisible);
        photosAllRef.current = nextBase;
        photosRef.current = nextVisible;
        pruneDisplayUriCacheForPhotos(nextBase);
        setEndCursor(null);
        setHasNextPage(false);
        /* 2026.09.09 main 병합: 신규 fast-path가 구 오프셋 형태를 쓰던 것을 keyset 커서 형태로 정합 by Claude */
        dbDateTimePagingRef.current = { enabled: false, after: null };
        setLocationSearchTargetTotalCount(nextBase.length);
        markLoadedBaseRange(currentFilter, true);
        setEmptyMessage(
          nextVisible.length === 0 ? EMPTY_DEFAULT_MESSAGE : null,
        );
        return true;
      }

      await showLocationSearchPhaseText(locationSearchPhaseLabels.target);
      if (
        photosAllRef.current.length <= 0 ||
        photosAllRef.current.length > INCREMENTAL_DATE_RELOAD_MAX_BASE_SIZE
      ) {
        return false;
      }
      if (
        previousBaseFilter.timeStart !== currentFilter.timeStart ||
        previousBaseFilter.timeEnd !== currentFilter.timeEnd
      ) {
        return false;
      }

      const startShift = Math.abs(
        diffDaysDateOnly(previousBaseFilter.dateStart, currentFilter.dateStart),
      );
      const endShift = Math.abs(
        diffDaysDateOnly(previousBaseFilter.dateEnd, currentFilter.dateEnd),
      );
      if (
        startShift > INCREMENTAL_DATE_RELOAD_MAX_SHIFT_DAYS ||
        endShift > INCREMENTAL_DATE_RELOAD_MAX_SHIFT_DAYS
      ) {
        return false;
      }

      const nextBaseFilter = buildBaseDateTimeFilter(currentFilter);
      const keptBase = photosAllRef.current.filter((photo) => {
        const ts = photo.takenAt;
        if (typeof ts !== "number" || !Number.isFinite(ts)) return true;
        return (
          ts >= dayStartMs(nextBaseFilter.dateStart) &&
          ts < dayEndNextMs(nextBaseFilter.dateEnd)
        );
      });

      const additionalFilters: FilterState[] = [];
      if (currentFilter.dateStart < previousBaseFilter.dateStart) {
        const additionalEnd = new Date(previousBaseFilter.dateStart);
        additionalEnd.setDate(additionalEnd.getDate() - 1);
        additionalFilters.push(
          buildBaseDateTimeFilter({
            ...currentFilter,
            dateStart: currentFilter.dateStart,
            dateEnd: additionalEnd,
          }),
        );
      }
      if (currentFilter.dateEnd > previousBaseFilter.dateEnd) {
        const additionalStart = new Date(previousBaseFilter.dateEnd);
        additionalStart.setDate(additionalStart.getDate() + 1);
        additionalFilters.push(
          buildBaseDateTimeFilter({
            ...currentFilter,
            dateStart: additionalStart,
            dateEnd: currentFilter.dateEnd,
          }),
        );
      }

      const additionalSegments = await Promise.all(
        additionalFilters.map((segmentFilter) =>
          loadPhotosForDateTimeSegment(segmentFilter),
        ),
      );

      /* 2026.09.02 stale 스캔 중단 시 부분 세그먼트를 적용/캐시하지 않도록 조기 반환 (대기 중 재검색이 최신 필터로 다시 실행됨) by Claude */
      if (additionalSegments.some((segment) => segment.aborted)) {
        return true;
      }

      const nextBase = sortPhotosForDisplay(
        dedupePhotosByUri([
          ...keptBase,
          ...additionalSegments.flatMap((segment) => segment.photos),
        ]),
      );
      const nextVisible = deriveVisiblePhotos(nextBase, currentFilter, true);

      await showLocationSearchPhaseText(locationSearchPhaseLabels.thumbnail);
      if (!isLatestPhotoLoad(requestId)) return false;
      void hydratePersistedDisplayUriCache(nextBase, "incremental-date-reload");
      await showLocationSearchPhaseText(locationSearchPhaseLabels.apply);
      if (!isLatestPhotoLoad(requestId)) return false;
      setPhotosAll(nextBase);
      setPhotos(nextVisible);
      photosAllRef.current = nextBase;
      photosRef.current = nextVisible;
      pruneDisplayUriCacheForPhotos(nextBase);
      setEndCursor(null);
      setHasNextPage(false);
      dbDateTimePagingRef.current = {
        enabled: true,
        after: oldestCursorOfPhotos(nextBase),
      };
      setLocationSearchTargetTotalCount(nextBase.length);
      markLoadedBaseRange(currentFilter, true);
      return true;
    },
    [
      isLatestPhotoLoad,
      lastLoadedBaseFilterRef,
      lastLoadedBaseFullyLoadedRef,
      buildBaseDateTimeFilter,
      deriveVisiblePhotos,
      diffDaysDateOnly,
      hydratePersistedDisplayUriCache,
      isDateTimeCoverageTimeCompatible,
      locationSearchPhaseLabels.apply,
      locationSearchPhaseLabels.target,
      locationSearchPhaseLabels.thumbnail,
      loadPhotosForDateTimeSegment,
      markLoadedBaseRange,
      pruneDisplayUriCacheForPhotos,
      showLocationSearchPhaseText,
    ],
  );

  /* 2026.05.26 Android에서 사진 EXIF GPS를 읽기 위한 권한을 한 번만 요청 by yen
     (2026.10.19 온라인 역지오코딩 제거로 foreground 위치 권한은 더 이상 필요하지 않아 요청을 삭제 —
      좌표→국가/도시는 모두 오프라인 데이터로 처리한다 by Claude) */
  const ensureLocationPermissionOnce = useCallback(async () => {
    if (locationPermissionAskedRef.current) return;
    locationPermissionAskedRef.current = true;
    try {
      if (Platform.OS === "android") {
        /* 2026.05.27 Android에서 사진 EXIF GPS를 읽으려면 ACCESS_MEDIA_LOCATION 권한이 필요해 추가 요청 by June */
        const hasMediaLocation = await PermissionsAndroid.check(
          PermissionsAndroid.PERMISSIONS.ACCESS_MEDIA_LOCATION,
        );
        if (!hasMediaLocation) {
          await PermissionsAndroid.request(
            PermissionsAndroid.PERMISSIONS.ACCESS_MEDIA_LOCATION,
          );
        }
      }
    } catch {
      // 권한 요청 실패는 무시 — 위치 필터만 비어 있고 사진 로딩에는 영향 없음
    }
  }, []);

  /** 사진 접근 권한 처리 */
  const ensurePhotoPermission = useCallback(
    async (requestOnFirstUse = false) => {
      try {
        const access = await checkPhotoAccess(requestOnFirstUse);
        setHasPhotoAccess(access.granted);
        if (!access.granted) return null;

        /* 2026.05.26 Android는 사진 EXIF GPS 접근에 ACCESS_MEDIA_LOCATION이 필요 — 사진 권한 획득 후
         일회성으로 요청한다. iOS는 불필요하므로 건너뜀. 사용자가 거부해도 사진 로딩은 그대로 동작하며
         위치 필터만 빈 상태로 유지됨 by yen */
        if (Platform.OS === "android") {
          await ensureLocationPermissionOnce();
        }
        return access;
      } catch (error) {
        console.log("photo permission check failed", error);
        return null;
      }
    },
    [ensureLocationPermissionOnce],
  );

  const { collectPhotosForTarget, readInitialPage, readAdditionalPage } =
    usePhotoPageReaders(
      tryLoadPhotosFromDbForDateTime,
      imagesWithLocation,
      showLocationSearchPhaseText,
      locationSearchPhaseLabels,
    );
  /** 앱 기동 후 초기 진입 시 사진 로드 빠르게 처리 */
  const loadInitialPhotos = useCallback(async () => {
    if (requestInFlightRef.current || initialLoadStartedRef.current) {
      return;
    }

    initialLoadStartedRef.current = true;
    requestInFlightRef.current = true;
    let initialHasNextPage = false;
    /* 2026.04.22 초기 진입 로딩 총 시간을 계측해 사용자 첫 체감 속도를 p50/p95로 관리하기 위해 타이머를 추가 by June */
    const initialLoadStartedAt = Date.now();
    /* 2026.04.22 초기 로드가 DB/MediaLibrary 중 어떤 경로를 탔는지 성능 로그에 남기기 위해 경로 라벨 변수를 추가 by June */
    let initialLoadPath:
      | "db"
      | "medialibrary"
      | "permission_denied"
      | "skipped" = "skipped";

    let initialFilterForLoad = filterRef.current;
    const requestId = beginPhotoLoad("idle", initialFilterForLoad);

    const access = await ensurePhotoPermission(true);
    if (!access) {
      initialLoadPath = "permission_denied";
      requestInFlightRef.current = false;
      initialLoadStartedRef.current = false;
      /* 2026.04.22 권한 거부 케이스도 계측에 포함해 초기 로드 실패 원인 비율을 확인하기 위해 로그를 추가 by June */
      recordPerfMetric(
        "home.initial_load.ms",
        Date.now() - initialLoadStartedAt,
        {
          context: { path: initialLoadPath },
          logEvery: 1,
        },
      );
      return;
    }

    setInitialLoading(true);
    setEmptyMessage(null);

    try {
      if (access.firstFullAccess && !restoredFilters) {
        const dateStart = await firstLaunchRangeStart(
          defaultRangeStart,
          initialFilterForLoad.dateEnd,
        );
        if (!isLatestPhotoLoad(requestId)) return;
        if (dateStart !== defaultRangeStart) {
          initialFilterForLoad = { ...initialFilterForLoad, dateStart };
          filterRef.current = initialFilterForLoad;
          setFilter(initialFilterForLoad);
        }
      }
      // Restored cities need the same precise/approximate names as the picker
      // before its background refresh has published the first set of options.
      if (
        initialFilterForLoad.mediaKinds.includes("photos") &&
        initialFilterForLoad.cities.some(
          (city) => !cityAliasesRef.current[city],
        )
      ) {
        const rows = await getDistinctPlaces(
          activePlaceRange(initialFilterForLoad),
        );
        if (!isLatestPhotoLoad(requestId)) return;
        cityAliasesRef.current = groupPlaces(rows).aliases;
      }
      const page = await readInitialPage(
        initialFilterForLoad,
        INITIAL_TARGET_COUNT,
      );
      const { initialBase, nextCursor, nextHasPage, initialDbResult } = page;
      initialLoadPath = page.source;
      initialHasNextPage = nextHasPage;
      if (!isLatestPhotoLoad(requestId)) {
        skipStalePhotoLoad(requestId, "initial medialibrary apply");
        return;
      }

      dbDateTimePagingRef.current = page.paging;
      setLocationSearchTargetTotalCount(page.targetTotal);
      const initial = deriveVisiblePhotos(
        initialBase,
        initialFilterForLoad,
        true,
      );
      console.log("[PhotoLoad] fetched", {
        requestId,
        source: initialLoadPath,
        count: initialBase.length,
      });
      console.log("[PhotoLoad] sorted first", {
        requestId,
        creationTime: initialBase[0]?.takenAt ?? null,
      });
      void hydratePersistedDisplayUriCache(initialBase, "initial-medialibrary");
      setPhotos(initial);
      setPhotosAll(initialBase);
      /* 2026.11.08 바로 아래 markLoadedBaseRange가 ref를 읽으므로 즉시 동기화(effect 반영 전엔 이전 목록이 기록됐음) by yen */
      photosAllRef.current = initialBase;
      const initialMatchingTotal =
        initialLoadPath === "db" ||
        (initialDbResult.matchingTotalCount === 0 && initial.length === 0)
          ? initialDbResult.matchingTotalCount
          : countExhaustedMediaLibraryMatches(
              initialFilterForLoad,
              nextHasPage,
              initial.length,
            );
      publishMatchingCount(initialFilterForLoad, initialMatchingTotal);
      setEndCursor(nextCursor);
      setHasNextPage(nextHasPage);
      markLoadedBaseRange(initialFilterForLoad, !nextHasPage);
      if (
        !initial.length &&
        !isAllMediaKinds(initialFilterForLoad.mediaKinds) &&
        initialDbResult.matchingTotalCount === null
      )
        startMediaKindIndexWait();
      setDidInitialLoad(true);
    } catch (err) {
      console.log("initial load error:", err);
    } finally {
      /* 2026.04.22 초기 로드 전체 시간을 경로/결과건수와 함께 기록해 실제 체감 성능 회귀를 빠르게 탐지하기 위해 계측을 추가 by June */
      recordPerfMetric(
        "home.initial_load.ms",
        Date.now() - initialLoadStartedAt,
        {
          context: {
            path: initialLoadPath,
            visibleCount: photosRef.current.length,
            initialHasNextPage,
          },
          logEvery: 1,
        },
      );
      setInitialLoading(false);
      requestInFlightRef.current = false;
      /* 2026.09.02 진행 중 요청 종료 시 대기 중인 필터 재검색을 즉시 실행해 큐잉된 리로드가 유실되는 문제 수정 by Claude */
      if (pendingReloadRef.current) {
        pendingReloadRef.current = false;
        setPendingReloadVisible(false);
        void reloadPhotosForFilterRef.current();
      }
      if (!didInitialLoad) {
        initialLoadStartedRef.current = false;
      }

      /* 2026.04.22 자동 background append 대신 하단 명시적 버튼으로만 다음 페이지를 로드하도록 UX 정책을 변경해 예측 가능한 동작을 제공하기 위해 자동 호출 제거 by June */
    }
    /* 2026.04.15 loadMorePhotos 선언 순서와의 순환 참조를 피하기 위해 의존성 배열에서 제외하고 기존 동작과 동일하게 후속 로딩을 유지하도록 수정 by June */
  }, [
    beginPhotoLoad,
    readInitialPage,
    startMediaKindIndexWait,
    deriveVisiblePhotos,
    ensurePhotoPermission,
    hydratePersistedDisplayUriCache,
    isLatestPhotoLoad,
    markLoadedBaseRange,
    defaultRangeStart,
    restoredFilters,
    publishMatchingCount,
    skipStalePhotoLoad,

    didInitialLoad,
  ]);

  /** 날짜 필터 변경 처리 - 유저가 날짜 변경 시 해당 날짜 조건에 맞는 결과를 찾을 때까지 다시 탐색 */
  const reloadPhotosForFilter = useCallback(async () => {
    /* 2026.11.04 전체 재조회(필터 변경/새로고침)가 일어나면 세그먼트 캐시는 낡은 것이므로 비움 by yen */
    mediaKindCacheRef.current = null;
    /* 2026.11.15 지금 버전 기준으로 새로 조회(조회 중 DB가 바뀌면 버전이 달라져 캐시에 저장 안 됨) by yen */
    visibleListVersionRef.current = dataVersionRef.current;
    /* 2026.11.08 새 조회가 시작되면 이전 Photos/Screenshots 대기는 중단(필요하면 이 조회 끝에서 다시 시작) by yen */
    stopMediaKindIndexWait();
    const currentFilter = filterRef.current;
    const requestId = beginPhotoLoad("idle", currentFilter);
    const superseded = Symbol("superseded");
    const assertCurrent = () => {
      if (!isLatestPhotoLoad(requestId)) throw superseded;
    };

    if (requestInFlightRef.current) {
      pendingReloadRef.current = true;
      setPendingReloadVisible(true);
      console.log("[Filter] changed", {
        requestId,
        pending: true,
        filter: formatFilterForLog(currentFilter),
      });
      return;
    }

    /* 2026.04.22 필터 변경 시 재검색 총 시간을 계측해 사용자 액션 체감 속도를 p50/p95로 관리하기 위해 타이머를 추가 by June */
    const reloadStartedAt = Date.now();
    /* 2026.04.22 필터 재검색 경로(DB/MediaLibrary)를 로그에서 구분하기 위해 경로 라벨 변수를 추가 by June */
    let reloadPath: "db" | "medialibrary" | "permission_denied" | "skipped" =
      "skipped";

    await showLocationSearchPhaseText(locationSearchPhaseLabels.permission);
    if (!isLatestPhotoLoad(requestId)) return;
    const ok = await ensurePhotoPermission();
    if (!isLatestPhotoLoad(requestId)) return;
    if (!ok) {
      reloadPath = "permission_denied";
      /* 2026.04.22 권한 거부로 재검색이 중단된 케이스를 성능 로그에 함께 남겨 장애 원인 분리를 돕기 위해 추가 by June */
      recordPerfMetric("home.reload_filter.ms", Date.now() - reloadStartedAt, {
        context: { path: reloadPath },
        logEvery: 1,
      });
      return;
    }

    requestInFlightRef.current = true;
    setFilterLoading(true);
    setEmptyMessage(null);
    setAppendLoading(false);
    setBackgroundLoading(false);
    /* 2026.04.22 필터 변경 시 이전 상세 URI 캐시를 비워 누적 메모리 증가를 방지하기 위해 초기화 추가 by June */
    setViewerDetailUriMap({});
    /* 2026.04.22 필터 재검색 시작 시 progress를 초기화해 이전 필터 값이 남아 혼동되는 것을 방지하기 위해 추가 by June */
    publishMatchingCount(currentFilter, null);
    setLocationSearchTargetTotalCount(null);
    setEndCursor(null); // 새 필터는 처음부터 다시 시작
    setHasNextPage(true); // 새 필터는 다시 탐색 가능 상태로 초기화
    /* 2026.04.22 필터 변경 시 이전 DB 오프셋이 남아 다음 조회가 어긋나는 문제를 막기 위해 페이지네이션 상태를 먼저 초기화 by June */
    dbDateTimePagingRef.current = { enabled: false, after: null };
    console.log("[Filter] changed", {
      requestId,
      pending: false,
      filter: formatFilterForLog(currentFilter),
    });

    try {
      await showLocationSearchPhaseText(locationSearchPhaseLabels.target);
      /* 2026.10.19 인덱스가 완성돼 있으면 '메모리 재사용/증분 재적재' 경로를 건너뛰고
         곧바로 페이지 단위 DB 조회로 간다.
         두 경로 모두 내부에서 범위 전체를 적재(limit=totalCount, 전 페이지 순회)하기 때문에
         같은 필터를 다시 선택해도 매번 전체를 다시 올리는 원인이었다.
         키셋 페이지 조회는 첫 페이지만 읽고 나머지는 스크롤에서 이어 읽는다 by Claude */
      const indexReadyForPagedQuery = !(await getPhotoSyncState()).hasNextPage;
      if (!isLatestPhotoLoad(requestId)) return;
      if (!indexReadyForPagedQuery) listLoadedWhileIndexingRef.current = true;
      // Reusing calendar-day slices can drop the morning or evening at an overnight boundary.
      const canReuseDateSlices =
        !currentFilter.noLocations &&
        !indexReadyForPagedQuery &&
        currentFilter.timeStart <= currentFilter.timeEnd;

      const reusedLoadedBase =
        canReuseDateSlices &&
        (await tryReuseLoadedBaseRangeFromMemory(currentFilter, requestId));
      if (!isLatestPhotoLoad(requestId)) return;
      if (reusedLoadedBase) {
        reloadPath = "db";
        await showLocationSearchPhaseText(locationSearchPhaseLabels.apply);
        /* 2026.11.08 인덱싱 중(이 경로는 인덱스 미완성일 때만 탐) Photos/Screenshots가 비면 빈 안내 대신 DB 재확인 대기 by yen */
        if (
          photosRef.current.length === 0 &&
          !isAllMediaKinds(currentFilter.mediaKinds)
        ) {
          startMediaKindIndexWait();
        } else {
          setEmptyMessage(
            photosRef.current.length === 0 ? EMPTY_DEFAULT_MESSAGE : null,
          );
        }
        return;
      }

      await showLocationSearchPhaseText(locationSearchPhaseLabels.db);
      if (!isLatestPhotoLoad(requestId)) return;
      const incrementalApplied =
        canReuseDateSlices &&
        (await tryApplyIncrementalDateRangeReload(currentFilter, requestId));
      if (!isLatestPhotoLoad(requestId)) return;
      if (incrementalApplied) {
        reloadPath = "db";
        await showLocationSearchPhaseText(locationSearchPhaseLabels.apply);
        /* 2026.11.08 인덱싱 중(이 경로는 인덱스 미완성일 때만 탐) Photos/Screenshots가 비면 빈 안내 대신 DB 재확인 대기 by yen */
        if (
          photosRef.current.length === 0 &&
          !isAllMediaKinds(currentFilter.mediaKinds)
        ) {
          startMediaKindIndexWait();
        } else {
          setEmptyMessage(
            photosRef.current.length === 0 ? EMPTY_DEFAULT_MESSAGE : null,
          );
        }
        return;
      }

      /* 2026.10.19 buildBaseDateTimeFilter는 countries/cities를 []로 비운다. 그대로 넘기면
         목록 조회만 장소 조건 없이 돌아, 개수는 4인데 그리드에는 날짜 범위의 사진이 전부
         그려지는 상태가 됐다. 전체 필터를 그대로 넘겨 DB가 장소까지 처리하게 한다 by Claude */
      const dbResult = await tryLoadPhotosFromDbForDateTime(
        currentFilter,
        FILTER_RESET_TARGET_COUNT,
        null,
        undefined,
        assertCurrent,
      );

      if (!isLatestPhotoLoad(requestId)) return;
      let sortedBase: Photo[] = [];
      let sorted: Photo[] = [];
      let nextCursor: string | null = null;
      let nextHasPage = false;

      if (
        dbResult.usedDb &&
        (dbResult.photos.length > 0 ||
          (!isAllMediaKinds(currentFilter.mediaKinds) &&
            dbResult.isIndexComplete) ||
          withLocationIgnoredForScreenshots(currentFilter).noLocations)
      ) {
        reloadPath = "db";
        sortedBase = dbResult.photos.slice(0, FILTER_RESET_TARGET_COUNT);
        await showLocationSearchPhaseText(locationSearchPhaseLabels.sort);
        nextHasPage = dbResult.dbHasMore || !dbResult.isIndexComplete;
        /* 2026.10.19 deriveVisiblePhotos보다 먼저 세운다 — 이 플래그가 false인 동안에는
           JS 위치 필터가 한 번 더 돌아, SQL이 이미 통과시킨 행을 표시명(photo.country) 불일치로
           다시 떨어뜨릴 수 있다. SQL이 장소를 처리했으면 JS는 손대지 않아야 한다 by Claude */
        dbDateTimePagingRef.current = {
          enabled: true,
          after: dbResult.nextAfter,
        };
        sorted = deriveVisiblePhotos(sortedBase, currentFilter, true);
        setLocationSearchTargetTotalCount(
          dbResult.totalCount > 0 ? dbResult.totalCount : null,
        );
      } else {
        reloadPath = "medialibrary";
        await showLocationSearchPhaseText(locationSearchPhaseLabels.target);
        if (!isLatestPhotoLoad(requestId)) return;
        const result = await collectPhotosForTarget({
          currentFilter,
          targetCount: FILTER_RESET_TARGET_COUNT,
          startCursor: null,
          mode: "filter-reset",
          assertCurrent,
        });

        if (!isLatestPhotoLoad(requestId)) return;
        setLocationSearchTargetTotalCount(
          typeof result.totalCount === "number" && result.totalCount > 0
            ? result.totalCount
            : null,
        );
        sortedBase = sortPhotosForDisplay(dedupePhotosByUri(result.photos));
        sorted = deriveVisiblePhotos(sortedBase, currentFilter, true);
        nextCursor = result.endCursor;
        nextHasPage = result.hasNextPage;
        dbDateTimePagingRef.current = { enabled: false, after: null };
      }
      console.log("[PhotoLoad] fetched", {
        requestId,
        source: reloadPath,
        count: sortedBase.length,
      });
      console.log("[PhotoLoad] sorted first", {
        requestId,
        creationTime: sortedBase[0]?.takenAt ?? null,
      });
      if (!isLatestPhotoLoad(requestId)) {
        skipStalePhotoLoad(requestId, "filter medialibrary apply");
        return;
      }

      await showLocationSearchPhaseText(locationSearchPhaseLabels.thumbnail);
      void hydratePersistedDisplayUriCache(sortedBase, "filter-medialibrary");
      await showLocationSearchPhaseText(locationSearchPhaseLabels.apply);
      if (!isLatestPhotoLoad(requestId)) {
        skipStalePhotoLoad(requestId, "filter results apply");
        return;
      }
      setPhotos(sorted);
      setPhotosAll(sortedBase);
      /* 2026.11.08 바로 아래 markLoadedBaseRange가 ref를 읽으므로 즉시 동기화(effect 반영 전엔 이전 목록이 기록됐음) by yen */
      photosAllRef.current = sortedBase;
      pruneDisplayUriCacheForPhotos(sortedBase);
      const reloadedMatchingTotal =
        reloadPath === "db" ||
        (dbResult.matchingTotalCount === 0 && sorted.length === 0)
          ? dbResult.matchingTotalCount
          : countExhaustedMediaLibraryMatches(
              currentFilter,
              nextHasPage,
              sorted.length,
            );
      publishMatchingCount(currentFilter, reloadedMatchingTotal);
      setEndCursor(nextCursor);
      setHasNextPage(nextHasPage);
      markLoadedBaseRange(currentFilter, !nextHasPage);

      /* 2026.11.08 인덱싱 중 Photos/Screenshots: MediaLibrary 최근 30장에는 해당 종류가 없을 수 있으므로
         빈 화면으로 두지 않고 DB가 채워질 때까지 재확인 by yen */
      if (
        !isAllMediaKinds(currentFilter.mediaKinds) &&
        sorted.length === 0 &&
        dbResult.matchingTotalCount === null
      ) {
        startMediaKindIndexWait();
      } else if (sorted.length === 0 && !nextHasPage) {
        setEmptyMessage(EMPTY_DEFAULT_MESSAGE);
      } else {
        setEmptyMessage(null);
        /* 2026.04.22 필터 재조회 후 자동 background 로딩을 제거하고 사용자가 하단 버튼으로 명시적으로 추가 로드를 선택하도록 변경 by June */
      }
    } catch (err) {
      if (err === superseded) return;
      console.log("reload error:", err);
      /* 2026.04.22 필터 재조회 실패 알럿을 다국어 키로 전환해 비영어권 사용자도 즉시 원인을 이해할 수 있도록 수정 by June */
      Alert.alert(t("errorTitle"), t("reloadPhotosError"));
    } finally {
      /* 2026.04.22 필터 재검색 시간을 경로/결과건수와 함께 기록해 긴 기간 필터 성능 회귀를 빠르게 검출하기 위해 계측을 추가 by June */
      recordPerfMetric("home.reload_filter.ms", Date.now() - reloadStartedAt, {
        context: {
          path: reloadPath,
          visibleCount: photosRef.current.length,
          hasNextPage,
        },
        logEvery: 1,
      });
      setFilterLoading(false);
      requestInFlightRef.current = false;
      /* 2026.09.02 진행 중 요청 종료 시 대기 중인 필터 재검색을 즉시 실행해 큐잉된 리로드가 유실되는 문제 수정 by Claude */
      if (pendingReloadRef.current) {
        pendingReloadRef.current = false;
        setPendingReloadVisible(false);
        void reloadPhotosForFilterRef.current();
      }
    }
  }, [
    setViewerDetailUriMap,
    beginPhotoLoad,
    hasNextPage,
    locationSearchPhaseLabels,
    formatFilterForLog,
    deriveVisiblePhotos,
    ensurePhotoPermission,
    hydratePersistedDisplayUriCache,
    isLatestPhotoLoad,
    markLoadedBaseRange,
    pruneDisplayUriCacheForPhotos,
    publishMatchingCount,
    tryReuseLoadedBaseRangeFromMemory,
    skipStalePhotoLoad,
    t,
    collectPhotosForTarget,
    tryApplyIncrementalDateRangeReload,
    tryLoadPhotosFromDbForDateTime,
    showLocationSearchPhaseText,
    startMediaKindIndexWait,
    stopMediaKindIndexWait,
  ]);

  /** append/background 공용 로드 처리 */
  const loadMorePhotos = useCallback(
    async ({ mode }: { mode: "background" | "append" }) => {
      /* 2026.04.22 append/background 추가 로딩 시간을 계측해 스크롤 체감 지연을 p50/p95로 확인하기 위해 타이머를 추가 by June */
      const loadMoreStartedAt = Date.now();
      const currentFilter = filterRef.current;
      let requestId = photoLoadRequestIdRef.current;
      /* 2026.04.22 loadMore 경로에서 예외가 Promise rejection으로 전파되며 앱이 중단되는 문제를 막기 위해 전체 흐름을 try/catch로 감싸 안전화 by June */
      let acquiredInFlight = false;
      try {
        if (requestInFlightRef.current) {
          console.log("[PhotoLoad] skipped stale", {
            requestId,
            current: photoLoadRequestIdRef.current,
            stage: `${mode} request already in flight`,
          });
          return;
        }
        if (filterLoading) return;
        if (!hasNextPage) return;

        requestId = beginPhotoLoad("medialibrary", currentFilter);
        requestInFlightRef.current = true;
        acquiredInFlight = true;

        const ok = await ensurePhotoPermission();
        if (!ok) {
          /* 2026.04.22 권한 미허용으로 추가 로딩이 중단된 케이스를 별도 계측해 운영 로그 해석 정확도를 높이기 위해 추가 by June */
          recordPerfMetric(
            "home.load_more.ms",
            Date.now() - loadMoreStartedAt,
            {
              context: { mode, permission: "denied" },
              logEvery: 1,
            },
          );
          return;
        }

        if (mode === "append") {
          setAppendLoading(true);
        } else {
          setBackgroundLoading(true);
        }

        const startedWithDbPagination = dbDateTimePagingRef.current.enabled;
        const page = await readAdditionalPage(
          currentFilter,
          APPEND_TARGET_COUNT,
          dbDateTimePagingRef.current,
          endCursor,
          mode,
          () => isLatestPhotoLoad(requestId),
        );
        if (!isLatestPhotoLoad(requestId)) {
          skipStalePhotoLoad(requestId, mode + " " + page.source + " page");
          return;
        }
        if (page.done) {
          setEndCursor(null);
          setHasNextPage(false);
          markLoadedBaseRange(currentFilter, true);
          return;
        }
        const {
          fetchedPhotos,
          nextCursor,
          nextHasPage,
          source: sourceLabel,
          dbMatchingTotal,
        } = page;
        dbDateTimePagingRef.current = page.paging;
        setLocationSearchTargetTotalCount(page.targetTotal);
        const existing = photosAllRef.current;
        const sortedBase =
          sourceLabel === "db"
            ? mergeDbPhotoPage(existing, fetchedPhotos)
            : sortPhotosForDisplay(
                dedupePhotosByUri([...existing, ...fetchedPhotos]),
              );
        const sorted = deriveVisiblePhotos(sortedBase, currentFilter, true);
        console.log("[PhotoLoad] fetched", {
          requestId,
          source: sourceLabel,
          count: fetchedPhotos.length,
          mergedCount: sortedBase.length,
        });
        console.log("[PhotoLoad] sorted first", {
          requestId,
          creationTime: sortedBase[0]?.takenAt ?? null,
        });
        if (!isLatestPhotoLoad(requestId)) {
          skipStalePhotoLoad(requestId, `${mode} medialibrary apply`);
          return;
        }

        void hydratePersistedDisplayUriCache(
          sortedBase,
          `${mode}-medialibrary`,
        );
        setPhotos(sorted);
        setPhotosAll(sortedBase);
        /* 2026.11.08 바로 아래 markLoadedBaseRange가 ref를 읽으므로 즉시 동기화(effect 반영 전엔 이전 목록이 기록됐음) by yen */
        photosAllRef.current = sortedBase;
        pruneDisplayUriCacheForPhotos(sortedBase);
        const confirmedTotal =
          sourceLabel === "db"
            ? dbMatchingTotal
            : startedWithDbPagination
              ? null
              : countExhaustedMediaLibraryMatches(
                  currentFilter,
                  nextHasPage,
                  sorted.length,
                );
        if (sourceLabel === "db" || confirmedTotal !== null) {
          publishMatchingCount(currentFilter, confirmedTotal);
        }
        setEndCursor(nextCursor);
        setHasNextPage(nextHasPage);
        markLoadedBaseRange(currentFilter, !nextHasPage);
      } catch (err) {
        /* 2026.04.22 loadMore 예외를 여기서 흡수해 스크롤 이벤트 핸들러의 unhandled rejection 크래시를 방지하기 위해 로그 처리 by June */
        console.log("load more error:", err);
      } finally {
        /* 2026.04.22 추가 로딩 소요 시간을 모드/현재 노출건수와 함께 기록해 append 성능 튜닝 지표를 확보하기 위해 계측을 추가 by June */
        recordPerfMetric("home.load_more.ms", Date.now() - loadMoreStartedAt, {
          context: {
            mode,
            visibleCount: photosRef.current.length,
            hasNextPage,
          },
          logEvery: 2,
        });
        /* 2026.04.22 실제 loadMore가 시작된 경우에만 로딩 상태와 inFlight 잠금을 해제해 상태 불일치를 방지하기 위해 조건 가드 추가 by June */
        if (acquiredInFlight) {
          if (mode === "append") {
            setAppendLoading(false);
          } else {
            setBackgroundLoading(false);
          }
          requestInFlightRef.current = false;
          /* 2026.09.02 진행 중 요청 종료 시 대기 중인 필터 재검색을 즉시 실행해 큐잉된 리로드가 유실되는 문제 수정 by Claude */
          if (pendingReloadRef.current) {
            pendingReloadRef.current = false;
            setPendingReloadVisible(false);
            void reloadPhotosForFilterRef.current();
          }
        }
      }
    },
    [
      APPEND_TARGET_COUNT,
      beginPhotoLoad,
      readAdditionalPage,
      endCursor,
      deriveVisiblePhotos,
      ensurePhotoPermission,
      filterLoading,
      hasNextPage,
      hydratePersistedDisplayUriCache,
      isLatestPhotoLoad,
      markLoadedBaseRange,
      pruneDisplayUriCacheForPhotos,
      publishMatchingCount,
      skipStalePhotoLoad,
    ],
  );
  /** 2026.03.26 By June END */

  /* 2026.06.03 All Dates에서 실제 갤러리 최저 촬영일을 반복 탐색하지 않도록 세션 캐시와 in-flight ref를 추가 by June */
  const oldestGalleryDateRef = useRef<Date | null>(null);
  const oldestGalleryDateResolvedRef = useRef(false);
  const oldestGalleryDatePromiseRef = useRef<Promise<Date | null> | null>(null);
  /* 2026.04.22 All Dates 프리셋 시작일을 실제 최저 촬영일로 바꾸기 위해 DateTimeFilter에서 호출할 최소 날짜 resolver를 추가 by June */
  const resolveOldestPhotoDate = useCallback(async () => {
    if (oldestGalleryDateResolvedRef.current) {
      return oldestGalleryDateRef.current;
    }

    if (oldestGalleryDatePromiseRef.current) {
      return oldestGalleryDatePromiseRef.current;
    }

    const work = (async () => {
      try {
        /* 2026.06.03 All Dates는 DB 캐시가 아니라 실제 네이티브 갤러리 기준 최저 날짜를 우선 반영하기 위해 creationTime ASC 1건 조회를 1순위로 추가 by June */
        const permission = await MediaLibrary.getPermissionsAsync(false, [
          "photo",
        ]);
        if (permission.status === "granted") {
          const result = await MediaLibrary.getAssetsAsync({
            first: 1,
            mediaType: MediaLibrary.MediaType.photo,
            sortBy: [[MediaLibrary.SortBy.creationTime, true]],
          });
          const oldestAsset = result.assets?.[0];
          const oldestCreationTime = oldestAsset?.creationTime;
          if (
            oldestCreationTime &&
            Number.isFinite(oldestCreationTime) &&
            oldestCreationTime > 0
          ) {
            const oldestDate = new Date(oldestCreationTime);
            oldestGalleryDateRef.current = oldestDate;
            oldestGalleryDateResolvedRef.current = true;
            return oldestDate;
          }
        }
      } catch (error) {
        /* 2026.06.03 네이티브 최저 날짜 직접 조회 실패가 All Dates 전체 실패로 이어지지 않도록 기존 fallback으로 이어가기 위해 오류만 로깅 by June */
        console.log("resolve oldest photo date from gallery error:", error);
      }

      try {
        /* 2026.04.22 실제 갤러리 직접 조회 실패 시에는 기존 DB 최소 촬영일 fallback을 유지해 기능 회복력을 확보 by June */
        const oldestTakenAt = await getOldestPhotoTakenAt();
        if (oldestTakenAt && Number.isFinite(oldestTakenAt)) {
          const oldestDate = new Date(oldestTakenAt);
          oldestGalleryDateRef.current = oldestDate;
          oldestGalleryDateResolvedRef.current = true;
          return oldestDate;
        }
      } catch (error) {
        /* 2026.04.22 DB 조회 실패 시에도 All Dates 기능이 동작하도록 로컬 fallback으로 이어가기 위해 오류를 로그만 남기고 흡수 by June */
        console.log("resolve oldest photo date from db error:", error);
      }

      /* 2026.04.22 DB 미적재 초기 구간을 대비해 현재 메모리에 로드된 사진에서도 최소 날짜를 계산하는 fallback을 추가 by June */
      let minTakenAt: number | null = null;
      for (const photo of photosRef.current) {
        if (!photo.takenAt || !Number.isFinite(photo.takenAt)) continue;
        if (minTakenAt === null || photo.takenAt < minTakenAt) {
          minTakenAt = photo.takenAt;
        }
      }

      const fallbackDate = minTakenAt ? new Date(minTakenAt) : null;
      oldestGalleryDateRef.current = fallbackDate;
      oldestGalleryDateResolvedRef.current = true;
      return fallbackDate;
    })();

    oldestGalleryDatePromiseRef.current = work.finally(() => {
      oldestGalleryDatePromiseRef.current = null;
    });

    return oldestGalleryDatePromiseRef.current;
  }, []);

  /** 2026.03.03 사진 삭제 등으로 데이터 갱신 발생 시 새로고침 관련 추가 By June START */
  /** 초기 진입 이펙트 추가 2026.03.26 By June */
  // Read once after the display language is initialized. Never persist the
  // temporary defaults or run a search while the saved selection is pending.
  useEffect(() => {
    if (restoredFilters !== null) return;
    let active = true;
    void readHomeFilters(t)
      .then((saved) => {
        if (!active) return;
        if (saved) {
          filterRef.current = saved;
          setFilter(saved);
        }
        setRestoredFilters(saved !== null);
      })
      .catch((error) => {
        console.warn("Could not restore home filters", error);
        if (active) setRestoredFilters(false);
      });
    return () => {
      active = false;
    };
  }, [restoredFilters, t]);

  useEffect(() => {
    if (restoredFilters === null || didInitialLoad || hasPhotoAccess === false)
      return;
    void loadInitialPhotos();
  }, [restoredFilters, didInitialLoad, hasPhotoAccess, loadInitialPhotos]);

  // Returning from system Settings can change access without remounting Home.
  useEffect(() => {
    if (hasPhotoAccess === null) return;
    let active = true;
    const subscription = AppState.addEventListener("change", (state) => {
      if (state !== "active") return;
      void checkPhotoAccess()
        .then(({ granted }) => {
          if (!active || granted === hasPhotoAccess) return;
          setHasPhotoAccess(granted);
          if (granted && didInitialLoad)
            void reloadPhotosForFilterRef.current();
        })
        .catch((error) =>
          console.log("photo permission refresh failed", error),
        );
    });
    return () => {
      active = false;
      subscription.remove();
    };
  }, [didInitialLoad, hasPhotoAccess]);

  useBackgroundPhotoSync({
    didInitialLoad,
    hasPhotoAccess,
    filterRef,
    photosRef,
    requestInFlightRef,
    foregroundBusyRef,
    activePlaceJob,
    coordBackfillRunningRef,
    placeBackfillRunningRef,
    recentHomeInteraction,
    invalidateMediaKindCache,
    refreshDbPlaceOptionsRef,
    refreshMediaKindAfterIndexRef,
    refreshSearchWorkEstimate,
    refreshDbPlaceOptions,
    followUpVisibleLocations,
    resolveFirstPageCities,
  });
  const { refreshing, onRefresh } = usePhotoRefresh({
    reloadPhotosForFilter,
    reloadPhotosForFilterRef,
    pendingReloadVisible,
    requestInFlightRef,
    pendingReloadRef,
    setPendingReloadVisible,
  });
  useEffect(() => {
    lastAutoAppendPageRef.current = null;
  }, [activeMatchingFilterKey]);

  // 썸네일 그리드에 사진 데이터 렌더링
  /* 2026.10.12 셀 렌더를 memo 컴포넌트(PhotoGridCell)로 분리하고, 탭 핸들러를 안정 참조로 유지해
     상태 변화 시 보이는 셀 전체가 재렌더되지 않도록 변경 by Claude */
  const handlePhotoCellPress = useCallback(
    (item: Photo, index: number) => {
      void recordAnalyticsEvent("tap_photo_thumbnail", {
        screen_name: "home",
        photo_index: index,
        photo_count: photosRef.current.length,
      });
      // 뷰어 swipe 카운트 초기화 (열 때마다)
      swipe_count_ref.current = 0;
      swipe_threshold_fired_ref.current = false;

      setViewerPhotoUris(photosRef.current.map((photo) => photo.uri));
      setViewerIndex(index);
      setViewerVisible(true);
      /* 2026.05.27 선택한 사진의 위치 메타 유무를 즉시 확인하기 위한 진단 로그 추가 by June */
      if (__DEV__) void debugPhotoLocationMeta(item);
      /* 2026.05.06 사용자가 선택한 사진의 위치정보는 즉시 우선 보강해 상세 진입 직후 공백 시간을 줄이기 위해 추가 by June */
      void prioritizePhotoLocation(item);
    },
    [debugPhotoLocationMeta, prioritizePhotoLocation],
  );

  const normalizeDateOnly = useCallback((value: Date) => {
    return new Date(value.getFullYear(), value.getMonth(), value.getDate());
  }, []);

  const normalizeSelectionList = useCallback((values?: string[]) => {
    return [...new Set(values ?? [])].sort();
  }, []);

  const areSelectionListsEqual = useCallback(
    (a?: string[], b?: string[]) => {
      const left = normalizeSelectionList(a);
      const right = normalizeSelectionList(b);
      if (left.length !== right.length) return false;
      return left.every((value, index) => value === right[index]);
    },
    [normalizeSelectionList],
  );

  const handleLocationChange = useCallback(
    (selections: LocationFilterState) => {
      const prev = filterRef.current;
      const nextCountries = selections.countries ?? prev.countries;
      const nextCities = selections.cities ?? prev.cities;
      const nextLocationLabel = selections.locationLabel ?? prev.locationLabel;
      // Selecting every listed city can still exclude photos without a city.
      const valueUnchanged =
        !!prev.noLocations === !!selections.noLocations &&
        areSelectionListsEqual(prev.countries, nextCountries) &&
        areSelectionListsEqual(prev.cities, nextCities);
      const labelUnchanged = prev.locationLabel === nextLocationLabel;

      if (
        valueUnchanged &&
        labelUnchanged &&
        !!prev.citiesCleared === !!selections.citiesCleared &&
        prev.cityMemory === selections.cityMemory
      ) {
        void saveHomeFilters(prev, t);
        console.log("[Filter] unchanged", {
          type: "location",
          reason: "effective-selection-same",
        });
        return;
      }

      const nextFilter = {
        ...prev,
        countries: nextCountries,
        cities: nextCities,
        locationLabel: nextLocationLabel,
        noLocations: selections.noLocations,
        citiesCleared: selections.citiesCleared,
        cityMemory: selections.cityMemory,
      };

      if (valueUnchanged) {
        commitFilters(nextFilter);
        return;
      }

      /* 2026.10.19 장소 조건은 SQL(buildPlaceClause)에서 걸리므로, 이미 메모리에 올라온 사진만
         다시 거르는 것으로는 결과가 바뀌지 않는다 — SQL 페이징이 켜져 있으면 deriveVisiblePhotos는
         입력을 그대로 돌려준다. 그래서 '위치만 바꾸면 사진이 그대로'인 문제가 있었다.
         날짜/시간 변경(handleDateTimeChange)과 똑같이 워크플로를 재무장해 실제 재조회를 돌린다 by Claude */
      /* 2026.11.11 PicQly-T처럼 위치 변경은 항상 DB 재조회 — 이전엔 목록이 폴백(MediaLibrary)으로 올라온 경우
         메모리에 있던 사진(첫 페이지)만 걸러서 다른 나라 사진이 빠지거나 같은 사진이 보였음 by yen */
      prepareFilterChange(nextFilter);
      armLocationSearchWorkflowForFilter();
    },
    [
      areSelectionListsEqual,
      commitFilters,
      t,
      armLocationSearchWorkflowForFilter,
      prepareFilterChange,
    ],
  );

  /* 2026.11.04 시그니처가 바뀌었으면 캐시를 새로 시작 by yen */
  const getMediaKindCacheEntries = useCallback((signature: string) => {
    if (mediaKindCacheRef.current?.signature !== signature) {
      mediaKindCacheRef.current = { signature, entries: {} };
    }
    return mediaKindCacheRef.current.entries;
  }, []);

  /* 2026.11.04 캐시/조회 결과를 화면에 반영 — 전체 재조회 없이 목록과 페이징 상태만 교체 by yen */
  const applyMediaKindEntry = useCallback(
    (
      currentFilter: FilterState,
      entry: MediaKindCacheEntry,
      { preserveScroll = false } = {},
    ) => {
      if (
        matchingFilterKey(filterRef.current) !==
        matchingFilterKey(currentFilter)
      )
        return;
      /* 2026.11.15 표시 목록의 데이터 버전 기록 by yen */
      visibleListVersionRef.current = entry.version;
      dbDateTimePagingRef.current = { enabled: true, after: entry.after };
      const visible = deriveVisiblePhotos(entry.photos, currentFilter, true);
      if (!preserveScroll && visible.length && photosRef.current.length)
        prepareGridReplacement(setGridRevision);
      photosAllRef.current = entry.photos;
      photosRef.current = visible;
      setPhotosAll(entry.photos);
      setPhotos(visible);
      setEndCursor(null);
      setHasNextPage(entry.hasNextPage);
      setLocationSearchTargetTotalCount(entry.totalCount);
      publishMatchingCount(
        currentFilter,
        entry.version === dataVersionRef.current
          ? entry.matchingTotalCount
          : null,
      );
      setEmptyMessage(visible.length === 0 ? EMPTY_DEFAULT_MESSAGE : null);
      void hydratePersistedDisplayUriCache(entry.photos, "media-kind-switch");
      if (!preserveScroll) {
        photoGridListRef.current?.scrollToOffset({
          offset: 0,
          animated: false,
        });
      }
    },
    [
      deriveVisiblePhotos,
      hydratePersistedDisplayUriCache,
      matchingFilterKey,
      publishMatchingCount,
    ],
  );

  /* 2026.11.04 DB 페이징 중 세그먼트 전환 — 캐시가 있으면 즉시 표시, 없으면 해당 세그먼트 첫 페이지만 조회.
     전체 재조회(reloadPhotosForFilter)의 권한 확인/상태 초기화/로딩 표시를 거치지 않고,
     새 결과가 올 때까지 현재 목록을 그대로 보여준다 by yen */
  const switchMediaKindFromDb = useCallback(
    async (prevFilter: FilterState, nextFilter: FilterState) => {
      const signature = mediaKindCacheSignature(nextFilter);
      const entries = getMediaKindCacheEntries(signature);
      const currentCount = matchingPhotoCountRef.current;
      /* 떠나는 세그먼트의 현재 상태(스크롤로 더 읽은 분량 포함)를 저장 */
      /* 2026.11.08 빈 Photos/Screenshots(인덱싱 대기 중일 수 있음)는 저장하지 않음 — 다시 들어오면 새로 확인 by yen */
      if (
        /* 2026.11.15 DB가 바뀐 뒤의 낡은 목록은 저장하지 않음 by yen */
        visibleListVersionRef.current === dataVersionRef.current &&
        currentCount?.filterKey === matchingFilterKey(prevFilter) &&
        currentCount.total !== null &&
        !(
          !isAllMediaKinds(prevFilter.mediaKinds) &&
          photosAllRef.current.length === 0
        )
      ) {
        entries[mediaKindsKey(prevFilter.mediaKinds)] = {
          version: visibleListVersionRef.current,
          photos: photosAllRef.current,
          after: dbDateTimePagingRef.current.after,
          hasNextPage,
          totalCount: locationSearchTargetTotalCount,
          matchingTotalCount: currentCount.total,
        };
      }

      const token = ++mediaKindSwitchTokenRef.current;
      const superseded = Symbol("superseded");
      const cached = entries[mediaKindsKey(nextFilter.mediaKinds)];
      /* 2026.11.15 현재 데이터 버전의 결과만 재사용 by yen */
      if (cached && cached.version === dataVersionRef.current) {
        console.log("[MediaKind] switch from cache", {
          kind: mediaKindsKey(nextFilter.mediaKinds),
        });
        applyMediaKindEntry(nextFilter, cached);
        return;
      }
      publishMatchingCount(nextFilter, null);

      /* 다른 조회가 진행 중이면 커서가 엇갈리지 않도록 기존 전체 재조회 경로(대기열 지원)로 양보 */
      if (requestInFlightRef.current) {
        void reloadPhotosForFilterRef.current();
        return;
      }

      const startedAt = Date.now();
      let fallback = false;
      setSwitchingKind(true);
      requestInFlightRef.current = true;
      /* 2026.11.15 조회 시작 시점의 데이터 버전 by yen */
      const readVersion = dataVersionRef.current;
      try {
        const dbResult = await tryLoadPhotosFromDbForDateTime(
          nextFilter,
          FILTER_RESET_TARGET_COUNT,
          null,
          undefined,
          () => {
            if (
              token !== mediaKindSwitchTokenRef.current ||
              pendingReloadRef.current
            )
              throw superseded;
          },
        );
        if (
          token !== mediaKindSwitchTokenRef.current ||
          pendingReloadRef.current
        )
          return;
        if (
          !dbResult.usedDb &&
          !isAllMediaKinds(nextFilter.mediaKinds) &&
          !dbResult.isIndexComplete
        ) {
          /* 2026.11.08 인덱싱 중 Photos/Screenshots가 비면 MediaLibrary 폴백(최근 30장만 거름) 대신 빈 목록 + DB 재확인 대기 by yen */
          applyMediaKindEntry(nextFilter, {
            version: readVersion,
            photos: [],
            after: null,
            hasNextPage: false,
            totalCount: null,
            matchingTotalCount: null,
          });
          startMediaKindIndexWait();
        } else if (!dbResult.usedDb) {
          fallback = true;
        } else {
          const entry: MediaKindCacheEntry = {
            version: readVersion,
            photos: dbResult.photos,
            after: dbResult.nextAfter,
            hasNextPage: dbResult.dbHasMore || !dbResult.isIndexComplete,
            totalCount: dbResult.totalCount > 0 ? dbResult.totalCount : null,
            matchingTotalCount: dbResult.matchingTotalCount,
          };
          /* 인덱스가 완성된 결과만 캐시(인덱싱 중 결과는 곧 낡음) */
          /* 2026.11.15 Others 판별(좌표/EXIF 백그라운드)이 진행 중이면 결과가 곧 바뀌므로 캐시하지 않음 by yen */
          if (
            dbResult.matchingTotalCount !== null &&
            readVersion === dataVersionRef.current
          ) {
            entries[mediaKindsKey(nextFilter.mediaKinds)] = entry;
          }
          applyMediaKindEntry(nextFilter, entry);
          if (
            !entry.photos.length &&
            entry.matchingTotalCount === null &&
            !isAllMediaKinds(nextFilter.mediaKinds)
          )
            startMediaKindIndexWait();
          console.log("[MediaKind] switch from db", {
            kind: mediaKindsKey(nextFilter.mediaKinds),
            ms: Date.now() - startedAt,
          });
        }
      } catch (error) {
        if (error === superseded) return;
        console.log("[MediaKind] switch query failed", error);
        fallback = true;
      } finally {
        setSwitchingKind(false);
        requestInFlightRef.current = false;
        /* 2026.11.08 전환 조회 중에 들어온 필터 변경(Search/초기화)은 대기열에 쌓이는데, 다른 경로와 달리
           여기서 꺼내 실행하지 않아 검색이 사라졌다. 최신 필터로 재조회하므로 폴백 재조회는 생략 by yen */
        if (pendingReloadRef.current) {
          pendingReloadRef.current = false;
          setPendingReloadVisible(false);
          fallback = false;
          void reloadPhotosForFilterRef.current();
        }
      }

      if (fallback && token === mediaKindSwitchTokenRef.current) {
        void reloadPhotosForFilterRef.current();
      }
    },
    [
      FILTER_RESET_TARGET_COUNT,
      applyMediaKindEntry,
      getMediaKindCacheEntries,
      hasNextPage,
      locationSearchTargetTotalCount,
      mediaKindCacheSignature,
      matchingFilterKey,
      publishMatchingCount,
      startMediaKindIndexWait,
      tryLoadPhotosFromDbForDateTime,
    ],
  );

  /* 2026.11.04 사진/스크린샷 세그먼트 — Search/광고 게이트 없이 즉시 적용.
     SQL 페이징 중이면 캐시/첫 페이지 조회로 빠르게 전환, 메모리 경로면 이미 올라온 사진만 다시 거름 by yen */
  const handleMediaKindChange = useCallback(
    /* 2026.11.15 다중 선택 목록을 받음(최소 1개) by yen */
    (mediaKinds: MediaKind[]) => {
      const prev = filterRef.current;
      if (mediaKinds.length === 0) return;
      if (mediaKindsKey(prev.mediaKinds) === mediaKindsKey(mediaKinds)) return;

      const nextFilter = { ...prev, mediaKinds };
      commitFilters(nextFilter);
      /* 2026.11.08 세그먼트를 바꾸면 이전 대기는 중단 by yen */
      stopMediaKindIndexWait();

      /* 2026.11.04 DB 페이징 중이면 가벼운 전환 경로 사용(Screenshots의 위치 무시도 DB 조회가 처리) by yen */
      if (dbDateTimePagingRef.current.enabled) {
        void switchMediaKindFromDb(prev, nextFilter);
        return;
      }

      /* 2026.11.04 위치 조건이 있는 상태에서 Screenshots로 들어가거나 나오면 위치 적용 여부가 바뀌므로
         메모리 재필터 대신 재조회(메모리 사진은 위치 보강이 안 됐을 수 있음) by yen */
      const hasLocationSelection =
        prev.noLocations || prev.countries.length > 0 || prev.cities.length > 0;
      const locationApplicabilityChanged =
        hasLocationSelection &&
        isLocationApplicableForMediaKinds(prev.mediaKinds) !==
          isLocationApplicableForMediaKinds(mediaKinds);

      if (locationApplicabilityChanged) {
        void reloadPhotosForFilterRef.current();
        return;
      }

      const nextVisible = deriveVisiblePhotos(photosAllRef.current, nextFilter);
      if (nextVisible.length && photosRef.current.length)
        prepareGridReplacement(setGridRevision);
      setPhotos(nextVisible);
      const hasCompleteBase =
        matchingPhotoCountRef.current?.filterKey === matchingFilterKey(prev) &&
        lastLoadedBaseFullyLoadedRef.current;
      publishMatchingCount(
        nextFilter,
        countExhaustedMediaLibraryMatches(
          nextFilter,
          !hasCompleteBase,
          nextVisible.length,
        ),
      );
      /* 2026.11.08 메모리 경로(SQL 페이징 꺼짐 = 인덱싱 중)에서 Photos/Screenshots가 비면 DB 재확인 대기 by yen */
      if (!isAllMediaKinds(mediaKinds) && nextVisible.length === 0) {
        startMediaKindIndexWait();
        return;
      }
      setEmptyMessage(nextVisible.length === 0 ? EMPTY_DEFAULT_MESSAGE : null);
    },
    [
      commitFilters,
      lastLoadedBaseFullyLoadedRef,
      deriveVisiblePhotos,
      matchingFilterKey,
      publishMatchingCount,
      startMediaKindIndexWait,
      stopMediaKindIndexWait,
      switchMediaKindFromDb,
    ],
  );

  /* 2026.11.08 인덱싱이 끝나면, 인덱싱 중에 그려진 Photos/Screenshots 목록을 완성된 인덱스로 한 번 다시 조회.
     (인덱싱 중에는 판별 안 된 사진이 빠져 있거나 순서가 덜 채워져 있음) All은 판별과 무관하므로 그대로 둠 by yen */
  /* 2026.11.15 force: Others 판별(좌표/EXIF 백그라운드)이 끝났을 때도 현재 선택을 한 번 새로 고침 by yen */
  const refreshMediaKindAfterIndex = useCallback(
    async (
      force = false,
      deletion?: { retained?: Photo[]; expectedTotal?: number },
    ) => {
      const afterDeletion = !!deletion;
      if (!force && !listLoadedWhileIndexingRef.current) return;
      const currentFilter = filterRef.current;
      if (locationSearchWorkflowStatus !== "idle") return;
      if (
        !afterDeletion &&
        isAllMediaKinds(currentFilter.mediaKinds) &&
        matchingPhotoCountRef.current?.filterKey !==
          matchingFilterKey(currentFilter)
      )
        return;
      if (requestInFlightRef.current) {
        setIndexRefreshDeferred(true);
        return;
      }
      listLoadedWhileIndexingRef.current = false;
      const refresh = Symbol();
      setIndexRefresh(refresh);
      const switchToken = mediaKindSwitchTokenRef.current;
      const requestId = photoLoadRequestIdRef.current;
      /* 2026.11.15 조회 시작 시점의 데이터 버전 by yen */
      const readVersion = dataVersionRef.current;
      try {
        // A same-filter refresh must cover the loaded rows or native scrolling
        // clamps the offset to the end of the first page.
        const refreshLimit = Math.max(
          FILTER_RESET_TARGET_COUNT,
          photosRef.current.length,
        );
        // Keyset paging uses values, so the cursor remains valid even if its
        // asset was deleted. Refill only the holes in a verified, current page.
        const retained = deletion?.retained;
        const result = await tryLoadPhotosFromDbForDateTime(
          currentFilter,
          refreshLimit - (retained?.length ?? 0),
          retained ? dbDateTimePagingRef.current.after : null,
          afterDeletion
            ? () => requestId !== photoLoadRequestIdRef.current
            : undefined,
        );
        if (
          filterRef.current !== currentFilter ||
          requestInFlightRef.current ||
          requestId !== photoLoadRequestIdRef.current ||
          switchToken !== mediaKindSwitchTokenRef.current
        ) {
          return;
        }
        if (!result.usedDb || !result.isIndexComplete) return;
        // Keep the grid, cursor and count on the same index snapshot.
        if (!afterDeletion && readVersion !== dataVersionRef.current) return;
        if (
          retained &&
          (readVersion !== dataVersionRef.current ||
            result.matchingTotalCount !== deletion?.expectedTotal)
        )
          return;
        const refreshed = retained
          ? mergeDbPhotoPage(retained, result.photos)
          : result.photos;
        const entry: MediaKindCacheEntry = {
          version: readVersion,
          photos: refreshed,
          after: result.nextAfter,
          hasNextPage: result.dbHasMore,
          totalCount: result.totalCount > 0 ? result.totalCount : null,
          matchingTotalCount: result.matchingTotalCount,
        };
        if (
          !refreshed.length &&
          entry.matchingTotalCount === null &&
          !isAllMediaKinds(currentFilter.mediaKinds)
        ) {
          if (!photosRef.current.length) startMediaKindIndexWait();
          return;
        }
        if (
          entry.matchingTotalCount !== null &&
          readVersion === dataVersionRef.current
        ) {
          getMediaKindCacheEntries(mediaKindCacheSignature(currentFilter))[
            mediaKindsKey(currentFilter.mediaKinds)
          ] = entry;
        }
        /* 대기 중이었다면 여기서 끝내고 결과(없으면 빈 안내)를 표시 */
        stopMediaKindIndexWait();
        if (afterDeletion && refreshed.length > 0)
          prepareGridReplacement(setGridRevision);
        applyMediaKindEntry(currentFilter, entry, {
          preserveScroll: true,
        });
        console.log("[MediaKind] refreshed after indexing", {
          kind: mediaKindsKey(currentFilter.mediaKinds),
          count: refreshed.length,
        });
        return true;
      } catch (error) {
        console.log("[MediaKind] refresh after indexing failed", error);
        if (afterDeletion) throw error;
      } finally {
        setIndexRefresh((pending) => (pending === refresh ? null : pending));
      }
    },
    [
      FILTER_RESET_TARGET_COUNT,
      applyMediaKindEntry,
      getMediaKindCacheEntries,
      locationSearchWorkflowStatus,
      matchingFilterKey,
      mediaKindCacheSignature,
      startMediaKindIndexWait,
      stopMediaKindIndexWait,
      tryLoadPhotosFromDbForDateTime,
    ],
  );
  useEffect(() => {
    refreshMediaKindAfterIndexRef.current = (force?: boolean) => {
      void refreshMediaKindAfterIndex(force);
    };
  }, [refreshMediaKindAfterIndex]);
  useEffect(() => {
    if (
      !indexRefreshDeferred ||
      requestInFlightRef.current ||
      locationSearchWorkflowStatus !== "idle"
    )
      return;
    setIndexRefreshDeferred(false);
    void refreshMediaKindAfterIndex(true);
  }, [
    appendLoading,
    backgroundLoading,
    filterLoading,
    indexRefreshDeferred,
    initialLoading,
    locationSearchWorkflowStatus,
    photos,
    refreshMediaKindAfterIndex,
  ]);

  // Use a generation instead of a boolean: React can batch stop + start
  // into one render when the user switches between two empty categories.
  useEffect(() => {
    if (!mediaKindIndexWaiting) return;
    const current = () =>
      mediaKindIndexWaiting === mediaKindIndexWaitTokenRef.current;
    const selected = filterRef.current;
    if (isAllMediaKinds(selected.mediaKinds)) {
      stopMediaKindIndexWait();
      return;
    }
    let lastPendingVersion: number | undefined;
    return watchMediaIndex<MediaKindCacheEntry>({
      current,
      read: async () => {
        if (requestInFlightRef.current) return;
        const version = dataVersionRef.current;
        // Coordinate writes invalidate the version. Avoid repeating COUNT
        // and page queries while the same native batch is still running.
        if (lastPendingVersion === version && coordBackfillRunningRef.current)
          return;
        const result = await tryLoadPhotosFromDbForDateTime(
          selected,
          FILTER_RESET_TARGET_COUNT,
          null,
        );
        if (
          !current() ||
          requestInFlightRef.current ||
          filterRef.current !== selected
        )
          return;
        if (result.pendingKey) lastPendingVersion = version;
        const progress = result.pendingKey ?? String(version);
        if (
          !result.usedDb ||
          (!result.photos.length && result.matchingTotalCount === null)
        )
          return { progress };
        return {
          progress,
          result: {
            version,
            photos: result.photos,
            after: result.nextAfter,
            hasNextPage: result.dbHasMore || !result.isIndexComplete,
            totalCount: result.totalCount || null,
            matchingTotalCount: result.matchingTotalCount,
          },
        };
      },
      apply: (entry) => {
        stopMediaKindIndexWait();
        applyMediaKindEntry(selected, entry);
      },
      fail: (error) => {
        console.error("[MediaKind] index wait failed", error);
        stopMediaKindIndexWait();
        setEmptyMessage("reloadPhotosError");
      },
    });
  }, [
    FILTER_RESET_TARGET_COUNT,
    applyMediaKindEntry,
    mediaKindIndexWaiting,
    stopMediaKindIndexWait,
    tryLoadPhotosFromDbForDateTime,
  ]);

  /* 2026.11.04 현재 세그먼트가 표시된 뒤, 나머지 세그먼트의 첫 페이지를 조용히 미리 읽어 첫 전환도 즉시 되도록 함.
     다른 조회가 시작되거나 조건이 바뀌면 중단 by yen */
  useFocusEffect(
    useCallback(() => {
      if (
        appStateStatus !== "active" ||
        initialLoading ||
        filterLoading ||
        appendLoading ||
        backgroundLoading ||
        refreshing
      )
        return;
      if (!dbDateTimePagingRef.current.enabled) return;
      const baseFilter = filter;
      const signature = mediaKindCacheSignature(baseFilter);
      const warmup = gridWarmup.current;
      const foregroundRequestId = photoLoadRequestIdRef.current;
      let cancelled = false;
      const shouldStopPrefetch = () =>
        cancelled ||
        AppState.currentState !== "active" ||
        requestInFlightRef.current ||
        pendingReloadRef.current ||
        pendingAutoAppendRef.current ||
        foregroundBusyRef.current ||
        coordBackfillRunningRef.current ||
        photoLoadRequestIdRef.current !== foregroundRequestId ||
        recentHomeInteraction() ||
        mediaKindCacheSignature(filterRef.current) !== signature;

      const timer = setTimeout(() => {
        void (async () => {
          if (shouldStopPrefetch()) return;
          const entries = getMediaKindCacheEntries(signature);
          /* 2026.11.15 다중 선택 — 지금 선택에서 한 종류를 켜거나 끈 조합(다음에 누를 가능성이 큰 것)만 미리 읽음.
           Others 판별이 진행 중이면 결과가 곧 바뀌므로 미리 읽지 않음 by yen */
          const currentKinds = baseFilter.mediaKinds;
          const candidates = ALL_MEDIA_KINDS.map((toggled) =>
            currentKinds.includes(toggled)
              ? currentKinds.filter((kind) => kind !== toggled)
              : ALL_MEDIA_KINDS.filter(
                  (kind) => kind === toggled || currentKinds.includes(kind),
                ),
          ).filter((kinds) => kinds.length > 0);
          for (const candidateKinds of candidates) {
            if (shouldStopPrefetch()) return;
            const kind = mediaKindsKey(candidateKinds);
            if (
              kind === mediaKindsKey(filterRef.current.mediaKinds) ||
              entries[kind]
            ) {
              continue;
            }
            /* 2026.11.15 조회 시작 시점의 데이터 버전 by yen */
            const readVersion = dataVersionRef.current;
            try {
              const result = await tryLoadPhotosFromDbForDateTime(
                { ...baseFilter, mediaKinds: candidateKinds },
                FILTER_RESET_TARGET_COUNT,
                null,
                shouldStopPrefetch,
              );
              if (shouldStopPrefetch()) return;
              if (!result.usedDb || result.matchingTotalCount === null) return;
              if (mediaKindCacheRef.current?.signature !== signature) return;
              if (entries[kind]) continue;
              /* 2026.11.15 조회 중 DB가 바뀌었으면 저장하지 않음 by yen */
              if (readVersion !== dataVersionRef.current) return;
              entries[kind] = {
                version: readVersion,
                photos: result.photos,
                after: result.nextAfter,
                hasNextPage: result.dbHasMore,
                totalCount: result.totalCount > 0 ? result.totalCount : null,
                matchingTotalCount: result.matchingTotalCount,
              };
              console.log("[MediaKind] prefetched", {
                kind,
                count: result.photos.length,
              });
            } catch (error) {
              console.log("[MediaKind] prefetch failed", error);
              return;
            }
          }
          if (!warmup || shouldStopPrefetch()) return;
          const version = dataVersionRef.current;
          const pages = candidates
            .map((kinds) => entries[mediaKindsKey(kinds)])
            .filter((entry) => entry?.version === version)
            .map((entry) => entry.photos);
          const limit = Math.min(
            45,
            numColumns * Math.ceil(gridHeight.current / GRID_ROW_HEIGHT),
          );
          const thumbnails = nextGridThumbnails(
            photosRef.current,
            pages,
            limit,
          );
          if (thumbnails.length)
            warmup.prepare({
              photos: thumbnails,
              stop: () =>
                version !== dataVersionRef.current || shouldStopPrefetch(),
            });
        })();
      }, HOME_IDLE_DELAY_MS);
      return () => {
        cancelled = true;
        clearTimeout(timer);
        warmup?.prepare(null);
      };
    }, [
      FILTER_RESET_TARGET_COUNT,
      appStateStatus,
      appendLoading,
      backgroundLoading,
      filter,
      filterLoading,
      getMediaKindCacheEntries,
      initialLoading,
      mediaKindCacheSignature,
      recentHomeInteraction,
      refreshing,
      tryLoadPhotosFromDbForDateTime,
    ]),
  );

  const handleDateTimeChange = useCallback(
    (selections: Partial<DateTimeFilterState>) => {
      console.log("[Filter] date-time received", {
        dateStart: selections.dateStart?.toISOString?.() ?? null,
        dateEnd: selections.dateEnd?.toISOString?.() ?? null,
        timeStart: selections.timeStart ?? null,
        timeEnd: selections.timeEnd ?? null,
      });

      const prev = filterRef.current;
      const nextDateStart = selections.dateStart
        ? normalizeDateOnly(selections.dateStart)
        : prev.dateStart;
      const nextDateEnd = selections.dateEnd
        ? normalizeDateOnly(selections.dateEnd)
        : prev.dateEnd;
      const nextTimeStart = selections.timeStart ?? prev.timeStart;
      const nextTimeEnd = selections.timeEnd ?? prev.timeEnd;

      const valueUnchanged =
        dayStartMs(prev.dateStart) === dayStartMs(nextDateStart) &&
        dayStartMs(prev.dateEnd) === dayStartMs(nextDateEnd) &&
        prev.timeStart === nextTimeStart &&
        prev.timeEnd === nextTimeEnd;

      if (valueUnchanged) {
        void saveHomeFilters(prev, t);
        console.log("[Filter] unchanged", { type: "date-time" });
        return;
      }

      const nextFilter = {
        ...prev,
        dateStart: nextDateStart,
        dateEnd: nextDateEnd,
        timeStart: nextTimeStart,
        timeEnd: nextTimeEnd,
      };

      console.log("[Filter] date-time normalized", {
        from: {
          dateStart: prev.dateStart.toISOString(),
          dateEnd: prev.dateEnd.toISOString(),
          timeStart: prev.timeStart,
          timeEnd: prev.timeEnd,
        },
        to: {
          dateStart: nextDateStart.toISOString(),
          dateEnd: nextDateEnd.toISOString(),
          timeStart: nextTimeStart,
          timeEnd: nextTimeEnd,
        },
      });

      // The date/time signature effect arms the search once after this commit.
      prepareFilterChange(nextFilter);
    },
    [normalizeDateOnly, prepareFilterChange, t],
  );

  /* 2026.11.11 바쁠 때(검색/다른 로드 진행 중) 들어온 추가 로드 요청을 기억했다가 끝나면 실행 by yen */
  const pendingAutoAppendRef = useRef(false);

  const handleAutoLoadMoreOnScroll = useCallback(() => {
    if (hasPhotoAccess === false || !hasNextPage) {
      pendingAutoAppendRef.current = false;
      return;
    }
    const paging = dbDateTimePagingRef.current;
    const pageKey = pageKeyFor(filterRef.current, paging, endCursor);
    if (lastAutoAppendPageRef.current === pageKey) {
      pendingAutoAppendRef.current = false;
      return;
    }

    // Keep a request made during another load pending until the grid is ready.
    if (
      refreshing ||
      filterLoading ||
      appendLoading ||
      backgroundLoading ||
      initialLoading ||
      requestInFlightRef.current ||
      /* search-prompt는 곧바로 preparing으로 넘어가는 일시 상태라 막지 않음(고착 시 먹통 방지) */
      locationSearchWorkflowStatus === "preparing"
    ) {
      pendingAutoAppendRef.current = true;
      return;
    }

    pendingAutoAppendRef.current = false;
    if (photosAllRef.current.length === 0) return;
    lastAutoAppendPageRef.current = pageKey;
    void loadMorePhotos({ mode: "append" });
  }, [
    appendLoading,
    backgroundLoading,
    endCursor,
    filterLoading,
    hasPhotoAccess,
    hasNextPage,
    initialLoading,
    loadMorePhotos,
    locationSearchWorkflowStatus,
    pageKeyFor,
    refreshing,
  ]);

  /* 2026.11.11 대기 중인 추가 로드는 바쁜 상태가 풀리면 실행 by yen */
  useEffect(() => {
    if (!pendingAutoAppendRef.current) return;
    if (
      refreshing ||
      filterLoading ||
      appendLoading ||
      backgroundLoading ||
      initialLoading ||
      locationSearchWorkflowStatus === "preparing"
    ) {
      return;
    }
    const timer = setTimeout(() => handleAutoLoadMoreOnScroll(), 0);
    return () => clearTimeout(timer);
  }, [
    appendLoading,
    backgroundLoading,
    filterLoading,
    handleAutoLoadMoreOnScroll,
    initialLoading,
    locationSearchWorkflowStatus,
    refreshing,
  ]);

  const handleScrollDownHintPress = useCallback(() => {
    /* 2026.06.09 스크롤이 거의 생기지 않는 짧은 리스트에서도 사용자가 명시적으로 다음 구간 탐색을 진행할 수 있도록 하단 화살표 버튼을 추가 by June */
    photoGridListRef.current?.scrollToOffset({
      offset: photoGridScrollOffsetRef.current + screenHeight * 0.72,
      animated: true,
    });
    lastAutoAppendPageRef.current = null;
    void handleAutoLoadMoreOnScroll();
  }, [handleAutoLoadMoreOnScroll]);

  const edges = ["bottom", "left", "right"];
  if (Platform.OS === "ios") {
    edges.push("top"); // iOS는 top 추가해야 UI 안깨짐
  }
  const safeAreaEdges: Edges = edges as Edges;
  /* 2026.10.18 ph:// 직접 렌더로 전환되어 사전 해상 대기 상태가 사라짐 by Claude */
  const hasPendingDisplayThumbnails = false;
  const photoPermissionDenied = hasPhotoAccess === false;
  const isMainInteractionBlocked =
    photoPermissionDenied || !didInitialLoad || initialLoading;
  const mainInteractionBlockReason = photoPermissionDenied
    ? "photoPermissionDenied=true"
    : !didInitialLoad
      ? "didInitialLoad=false"
      : initialLoading
        ? "initialLoading=true"
        : "";
  /* 2026.05.28 위치 인덱싱/필터 갱신 중 위치 바텀시트에 아직 목록이 완성되지 않았음을 안내하기 위한 준비 상태 by June */
  const isLocationListPreparing =
    !didInitialLoad ||
    initialLoading ||
    filterLoading ||
    ((visibleLocationPreparing || preparingRange === placeRangeKey) &&
      !hasIndexedCountries);
  /* 2026.10.19 Start/Later 프롬프트는 렌더하지 않고, 지연 후의 진행 모달만 표시 by Claude */
  /* 2026.10.19 검색 관련 모달(예상 시간 프롬프트/진행 모달)을 모두 노출하지 않음.
     검색은 즉시 실행되고 결과가 스트리밍으로 채워지므로 그리드 자체가 피드백 역할을 한다 by Claude */

  const effectiveLocationSearchEstimatedSeconds =
    locationSearchEstimatedSeconds > 0
      ? locationSearchEstimatedSeconds
      : currentEstimatedLocationSearchSeconds;
  const locationSearchEstimatedMinutesLabel = useMemo(() => {
    if (effectiveLocationSearchEstimatedSeconds < 60) {
      return t("locationSearchEstimatedTimeShort")
        .replace("{seconds}", `${effectiveLocationSearchEstimatedSeconds}`)
        .trim();
    }
    const minutes = Math.floor(effectiveLocationSearchEstimatedSeconds / 60);
    const seconds = effectiveLocationSearchEstimatedSeconds % 60;
    return t("locationSearchEstimatedTimeLong")
      .replace("{minutes}", `${minutes}`)
      .replace("{seconds}", `${seconds}`)
      .trim();
  }, [effectiveLocationSearchEstimatedSeconds, t]);
  const locationSearchLaterButtonLabel = useMemo(
    () => t("locationSearchLater"),
    [t],
  );
  const locationSearchSearchPromptTitle = useMemo(
    () =>
      t("locationSearchSearchPromptTitle")
        .replace("{count}", locationSearchTargetCountLabel)
        .trim(),
    [locationSearchTargetCountLabel, t],
  );
  const locationSearchSearchPromptBody = useMemo(
    () =>
      t("locationSearchSearchPromptBody")
        .replace("{time}", locationSearchEstimatedMinutesLabel)
        .trim(),
    [locationSearchEstimatedMinutesLabel, t],
  );
  const locationSearchSearchPromptHint = useMemo(
    () => t("locationSearchSearchPromptHint"),
    [t],
  );

  useEffect(() => {
    if (!isMainInteractionBlocked) return;

    console.log("[FilterBlock] active", {
      reason: mainInteractionBlockReason,
      emptyMessage,
      photosLength: photos.length,
      initialLoading,
      filterLoading,
      appendLoading,
      backgroundLoading,
      thumbnailResolving: false,
      hasPendingDisplayThumbnails,
      hasPendingVisibleThumbnailPaint,
      didInitialLoad,
    });
  }, [
    appendLoading,
    backgroundLoading,
    didInitialLoad,
    emptyMessage,
    filterLoading,
    hasPendingDisplayThumbnails,
    hasPendingVisibleThumbnailPaint,
    initialLoading,
    isMainInteractionBlocked,
    mainInteractionBlockReason,
    photos.length,
  ]);

  useEffect(() => {
    if (!isMainInteractionBlocked) return;

    console.log("[OverlayDebug][1] main-block", {
      didInitialLoad,
      initialLoading,
      filterLoading,
      appendLoading,
      backgroundLoading,
      thumbnailResolving: false,
      hasPendingDisplayThumbnails,
      hasPendingVisibleThumbnailPaint,
      mainInteractionBlockReason,
    });
  }, [
    appendLoading,
    backgroundLoading,
    didInitialLoad,
    filterLoading,
    hasPendingDisplayThumbnails,
    hasPendingVisibleThumbnailPaint,
    initialLoading,
    isMainInteractionBlocked,
    mainInteractionBlockReason,
  ]);

  useEffect(() => {
    if (!viewerVisible && !slideshowVisible && !slideshowPreparing) return;

    console.log("[OverlayDebug][3] slideshow-viewer", {
      viewerVisible,
      slideshowVisible,
      slideshowPreparing,
      slideshowOn,
      viewerIndex,
      viewerPhotoCount: viewerPhotoUris.length,
      slideshowPhotoCount: slideshowPhotoUris.length,
    });
  }, [
    slideshowOn,
    slideshowPhotoUris.length,
    slideshowPreparing,
    slideshowVisible,
    viewerIndex,
    viewerPhotoUris.length,
    viewerVisible,
  ]);

  const showResultFooter =
    !photoPermissionDenied &&
    !initialLoading &&
    !filterLoading &&
    !mediaKindIndexWaiting;
  const isLoadingMorePhotos =
    showResultFooter && (appendLoading || backgroundLoading);
  const matchingTotal = matchingFooterCount({
    visibleCount: photos.length,
    hasNextPage,
    loading:
      !didInitialLoad ||
      !showResultFooter ||
      refreshing ||
      isLoadingMorePhotos ||
      switchingKind ||
      indexRefresh !== null ||
      indexRefreshDeferred ||
      matchingPhotoCount?.filterKey !== activeMatchingFilterKey ||
      (matchingPhotoCount.total === null && listLoadedWhileIndexingRef.current),
    painting: hasPendingVisibleThumbnailPaint || footerPainting,
  });
  const showProcessing = useDelayedCountStatus(
    hasPhotoAccess === true && matchingTotal === null
      ? activeMatchingFilterKey
      : null,
  );
  const [matchingLabel, countUnit] = t("filteredPhotos").split("{count}");
  const matchingValue =
    matchingTotal !== null
      ? matchingTotal.toLocaleString(language) + countUnit
      : showProcessing
        ? t("checkingPhotoCount")
        : "";

  const gridHeight = useRef(0);

  const selection = usePhotoSelection({
    filterKey: JSON.stringify([activeMatchingFilterKey, photoPermissionDenied]),
    disabled:
      isMainInteractionBlocked || filterLoading || refreshing || slideshowOn,
    photos,
    readMatches: async (selectedIds) => {
      if (activeMatchingFilterKey !== matchingFilterKey(filterRef.current)) {
        return null;
      }
      if (!containsSelectedPhotos(photosRef.current, selectedIds)) return null;
      if (!dbDateTimePagingRef.current.enabled) {
        return new Set(selectedIds);
      }
      const f = withLocationIgnoredForScreenshots(filterRef.current);
      const place = buildDbPlaceFilter(f);
      if (!place) return null;
      const ids = await queryMatchingPhotoIds({
        dateStartMs: dayStartMs(f.dateStart),
        dateEndNextMs: dayEndNextMs(f.dateEnd),
        timeStart: f.timeStart,
        timeEnd: f.timeEnd,
        mediaKinds: f.mediaKinds,
        place,
        selectedIds,
      });
      if (activeMatchingFilterKey !== matchingFilterKey(filterRef.current)) {
        return null;
      }
      return ids;
    },
    onDeleted: async (ids) => {
      const removed = new Set(ids);
      const keep = (photo: Photo) =>
        !photo.assetId || !removed.has(photo.assetId);
      const base = photosAllRef.current;
      const currentFilter = filterRef.current;
      const count = matchingPhotoCountRef.current;
      const version = dataVersionRef.current;
      const paging = dbDateTimePagingRef.current;
      setMapPhotos((items) => items.filter(keep));
      oldestGalleryDateResolvedRef.current = false;
      lastLoadedBaseFilterRef.current = null;
      invalidateMediaKindCache();
      // Replace the loaded range once, without briefly collapsing the grid.
      let replaced = false;
      try {
        const deletedRows = await markPhotoMetadataDeletedByAssetIds(ids);
        const refill = planDeletionRefill({
          base,
          removed,
          count,
          deletedRows,
          version,
          samePage:
            paging.enabled &&
            !!paging.after &&
            paging === dbDateTimePagingRef.current &&
            base === photosAllRef.current &&
            currentFilter === filterRef.current,
          filterKey: matchingFilterKey(currentFilter),
          visibleCount: photosRef.current.length,
          indexing: listLoadedWhileIndexingRef.current,
          visibleVersion: visibleListVersionRef.current,
          currentVersion: dataVersionRef.current,
        });
        invalidateMediaKindCache();
        void refreshDbPlaceOptions();
        if (dbDateTimePagingRef.current.enabled) {
          replaced = (await refreshMediaKindAfterIndex(true, refill)) === true;
        }
      } finally {
        if (!replaced) {
          invalidateMediaKindCache();
          photosAllRef.current = photosAllRef.current.filter(keep);
          photosRef.current = photosRef.current.filter(keep);
          if (photosRef.current.length > 0)
            prepareGridReplacement(setGridRevision);
          setPhotosAll(photosAllRef.current);
          setPhotos(photosRef.current);
          publishMatchingCount(filterRef.current, null);
        }
      }
      if (!replaced) await reloadPhotosForFilterRef.current();
    },
  });
  const { store, toggle, updateRange } = selection;
  const selectPhoto = useCallback(
    (id: string) => {
      updateRange(
        visibleGridRange(
          photoGridScrollOffsetRef.current,
          gridHeight.current,
          GRID_LAYOUT,
        ),
      );
      toggle?.(id);
    },
    [toggle, updateRange],
  );
  const renderItem: ListRenderItem<Photo> = useCallback(
    ({ item, index }) => (
      <PhotoGridCell
        item={item}
        index={index}
        store={store}
        onSelect={toggle && selectPhoto}
        skeletonTranslateX={thumbnailSkeletonTranslateX}
        onPress={handlePhotoCellPress}
        onReady={markThumbnailReady}
      />
    ),
    [
      store,
      selectPhoto,
      toggle,
      handlePhotoCellPress,
      markThumbnailReady,
      thumbnailSkeletonTranslateX,
    ],
  );

  return (
    <LinearGradient
      /* 2026.11.30 홈 배경 그라데이션 복원 — 연한 하늘색 + 약간 보라 느낌 by yen */
      colors={["#E8F2FF", "#F9F3FF"]}
      style={styles.screen}
    >
      <SafeAreaView style={{ flex: 1 }} edges={safeAreaEdges}>
        <View style={{ flex: 1 }}>
          <View style={styles.topArea}>
            {/* 상단버튼영역 수정 2026.03.18 by June START */}
            <View
              style={styles.topButtonsRow}
              onTouchStart={markHomeInteraction}
            >
              <View
                style={styles.homeTitle}
                accessible
                accessibilityRole="header"
                accessibilityLabel="PicQly"
              >
                <Svg
                  width="100%"
                  height={48}
                  viewBox="0 0 112 48"
                  preserveAspectRatio="xMinYMid meet"
                >
                  <Defs>
                    <SvgLinearGradient
                      id="homeTitleGradient"
                      x1={0}
                      y1={0}
                      x2={92}
                      y2={0}
                      gradientUnits="userSpaceOnUse"
                    >
                      <Stop offset="0%" stopColor="#0047E8" />
                      <Stop offset="100%" stopColor="#673ADC" />
                    </SvgLinearGradient>
                  </Defs>
                  <SvgText
                    x={0}
                    y={33}
                    fontSize={29}
                    fontWeight={800}
                    fill="url(#homeTitleGradient)"
                  >
                    PicQly
                  </SvgText>
                </Svg>
              </View>
              {/* 오른쪽 버튼 그룹 */}
              {selection.header}
              <View
                style={[
                  styles.topButtonsGroup,
                  selection.active && { display: "none" },
                ]}
              >
                {/* Play 버튼 */}
                <TouchableOpacity
                  style={[
                    styles.topButtonSlot,
                    !slideshowOn && styles.topButtonNeutral,
                  ]}
                  hitSlop={{ right: 3, left: 0, top: 0, bottom: 0 }}
                  disabled={photoPermissionDenied}
                  onPress={() =>
                    slideshowOn ? handleCloseSlideshow() : handleSlideshow()
                  }
                  activeOpacity={0.7}
                  accessibilityRole="button"
                  accessibilityState={{ selected: slideshowOn }}
                  accessibilityLabel={t(slideshowOn ? "filterClose" : "play")}
                >
                  {slideshowOn ? (
                    <LinearGradient
                      colors={["#2B7FFF", "#AD46FF"]}
                      start={{ x: 0, y: 0 }}
                      end={{ x: 1, y: 0 }}
                      style={styles.playButtonBg}
                    >
                      <IconPlay width={18} height={18} color="#FFF" />
                    </LinearGradient>
                  ) : (
                    <IconPlay width={18} height={18} color="#314158" />
                  )}
                </TouchableOpacity>

                {/* Map 버튼 */}
                <ShowOnMap
                  /* 2026.11.11 그리드에 로드된 사진 대신 DB에서 조회한 현재 필터의 좌표 보유 사진 전체 by yen */
                  images={mapPhotos}
                  onDeletePhoto={selection.deleteOne}
                  /* 2026.06.23 [포인트2] 지도를 열기 전에 리워드 팝업(메인 화면 위)을 먼저 표시.
                     광고를 보면 지도 열기 진행, 닫으면 지도 미오픈(앱은 계속 정상 이용) — Modal 중첩 프리즈 방지 by yen */
                  onOpenRequest={async () => {
                    if (photoPermissionDenied) return false;
                    const signal = rewardRoute.current?.signal;
                    if (
                      !signal ||
                      !(await requestRewardAccess("map", signal)) ||
                      signal.aborted
                    ) {
                      return false;
                    }
                    markHomeInteraction();
                    void loadMapPhotos(signal);
                    return true;
                  }}
                  openToken={mapOpenToken}
                  preparingLocations={loadingMapPhotos}
                />

                {/* Settings 버튼 */}
                <TouchableOpacity
                  onPress={() => router.push("/settings")}
                  hitSlop={{ left: 3, right: 0, top: 0, bottom: 0 }}
                  activeOpacity={0.7}
                  style={[styles.topButtonSlot, styles.topButtonNeutral]}
                  accessibilityRole="button"
                  accessibilityLabel={t("settings")}
                >
                  <Image
                    source={require("../../assets/icons/icon_config_DT_xxhdpi.png")}
                    style={styles.settingsIcon}
                  />
                </TouchableOpacity>
              </View>
            </View>
            {/* 상단버튼영역 수정 2026.03.18 by June END */}

            {/* 썸네일 그리드 START */}
            <View style={styles.gridWrap} onTouchStart={markHomeInteraction}>
              {Platform.OS !== "web" && hasPhotoAccess === true && (
                <GridWarmup ref={gridWarmup} />
              )}
              {GridCommit && (
                <GridCommit
                  revision={gridRevision}
                  style={{ position: "absolute", width: 0, height: 0 }}
                />
              )}
              <FlatList<Photo>
                ref={photoGridListRef}
                style={{ flex: 1 }} // 리스트가 남은 세로 공간을 다 차지
                data={photoPermissionDenied ? [] : photos}
                onLayout={({ nativeEvent: { layout } }) => {
                  gridHeight.current = layout.height;
                  updateRange(
                    visibleGridRange(
                      photoGridScrollOffsetRef.current,
                      layout.height,
                      GRID_LAYOUT,
                    ),
                  );
                }}
                numColumns={numColumns}
                /* 2026.04.22 index key 사용 시 append/재정렬 구간에서 셀 재생성이 과도해져 스크롤 안정성이 저하될 수 있어 URI 우선 key로 변경 by June */
                /* 2026.10.12 index를 키에서 제외 — 정렬/삽입 시 전체 셀이 remount되던 문제 방지 by Claude */
                keyExtractor={(item, i) => item.uri || `missing-uri-${i}`}
                renderItem={renderItem}
                /* 2026.04.22 대량 사진 스크롤 시 메모리 사용량을 낮춰 OS 강제 종료 가능성을 줄이기 위해 FlatList 배치 렌더 파라미터를 최적화 by June */
                /* 2026.10.12 고정 크기 그리드이므로 측정 없이 레이아웃 계산 by Claude */
                getItemLayout={(_data, index) => ({
                  length: GRID_ROW_HEIGHT,
                  offset: GRID_ROW_HEIGHT * index,
                  index,
                })}
                initialNumToRender={Math.ceil(
                  INITIAL_TARGET_COUNT / numColumns,
                )}
                /* FlatList batches rows here. Mount 15 thumbnails at a time. */
                maxToRenderPerBatch={3}
                updateCellsBatchingPeriod={16}
                windowSize={7}
                removeClippedSubviews
                /* Keep the Android scroll wrapper mounted across selection changes. */
                refreshControl={
                  <RefreshControl
                    refreshing={refreshing}
                    enabled={!photoPermissionDenied && !selection.active}
                    onRefresh={
                      photoPermissionDenied || selection.active
                        ? undefined
                        : onRefresh
                    }
                  />
                }
                contentContainerStyle={{
                  paddingHorizontal: horizontalPadding,
                  padding: GRID_PADDING,
                  flexGrow: 1, // 아이템 0개여도 높이 채우기
                  backgroundColor: "#FFF",
                  borderRadius: 10,
                }}
                ListEmptyComponent={
                  photoPermissionDenied ? (
                    <View style={styles.emptyWrap}>
                      <Text style={styles.emptyTitle}>
                        {t(EMPTY_DEFAULT_MESSAGE)}
                      </Text>
                      <Text style={styles.photoPermissionMessage}>
                        {t("photoPermissionSettingsMessage")
                          .split(/(photo access)/)
                          .map((part, index) =>
                            part === "photo access" ? (
                              <Text
                                key={index}
                                style={styles.photoPermissionEmphasis}
                              >
                                {part}
                              </Text>
                            ) : (
                              part
                            ),
                          )}
                      </Text>
                      <TouchableOpacity
                        accessibilityRole="button"
                        style={styles.photoPermissionSettingsButton}
                        onPress={() => {
                          void Linking.openSettings().catch((error) =>
                            console.log("openSettings failed", error),
                          );
                        }}
                      >
                        <View style={styles.photoPermissionSettingsButtonBody}>
                          <Text style={styles.photoPermissionSettingsText}>
                            {t("goToSettings")}
                          </Text>
                        </View>
                      </TouchableOpacity>
                    </View>
                  ) : mediaKindIndexWaiting ? (
                    <View style={styles.emptyWrap}>
                      <ActivityIndicator />
                      <Text style={styles.loadingSubText}>
                        {/* 2026.11.15 한 종류만 선택했을 때 그 종류 문구, 여러 개면 사진 문구 by yen */}
                        {filter.mediaKinds.length === 1 &&
                        filter.mediaKinds[0] === "screenshots"
                          ? t("mediaKindFindingScreenshots")
                          : filter.mediaKinds.length === 1 &&
                              filter.mediaKinds[0] === "others"
                            ? t("mediaKindFindingOthers")
                            : t("mediaKindFindingPhotos")}
                      </Text>
                    </View>
                  ) : !initialLoading && !filterLoading && !appendLoading ? (
                    <View style={styles.emptyWrap}>
                      <Text style={styles.emptyTitle}>
                        {t(emptyMessage ?? EMPTY_DEFAULT_MESSAGE)}
                      </Text>
                    </View>
                  ) : null
                }
                onEndReachedThreshold={GRID_END_THRESHOLD}
                onEndReached={handleAutoLoadMoreOnScroll}
                ListFooterComponent={
                  hasPhotoAccess === true &&
                  emptyMessage !== "reloadPhotosError" ? (
                    <View
                      accessibilityElementsHidden={selection.active}
                      importantForAccessibility={
                        selection.active ? "no-hide-descendants" : "auto"
                      }
                      style={{
                        opacity: selection.active ? 0 : 1,
                        paddingTop: 12,
                        paddingBottom: 7,
                        alignItems: "center",
                      }}
                    >
                      {isLoadingMorePhotos && (
                        <View style={{ alignItems: "center", gap: 8 }}>
                          <ActivityIndicator />
                          <Text style={styles.loadingSubText}>
                            {t("loadingMorePhotos")}
                          </Text>
                        </View>
                      )}
                      <View
                        accessible
                        accessibilityLabel={
                          matchingTotal === null && showProcessing
                            ? t("countingPhotos")
                            : matchingLabel + matchingValue
                        }
                        style={[
                          styles.matchingRow,
                          isLoadingMorePhotos && styles.loadMoreProgressSpacing,
                        ]}
                      >
                        <View style={styles.matchingSide} />
                        <Text
                          numberOfLines={1}
                          style={styles.loadMoreProgressText}
                        >
                          {matchingLabel.trimEnd()}
                        </Text>
                        <View style={styles.matchingSide}>
                          <Text
                            numberOfLines={1}
                            adjustsFontSizeToFit
                            style={styles.matchingValue}
                          >
                            {matchingValue}
                          </Text>
                        </View>
                      </View>
                    </View>
                  ) : null
                }
                onScrollBeginDrag={() => {
                  markHomeInteraction();
                  if (!requestInFlightRef.current)
                    lastAutoAppendPageRef.current = null;
                }}
                onScroll={({
                  nativeEvent: {
                    contentOffset,
                    contentSize,
                    layoutMeasurement,
                  },
                }) => {
                  const previousY = photoGridScrollOffsetRef.current;
                  const y = Math.max(0, contentOffset.y);
                  photoGridScrollOffsetRef.current = y;
                  gridHeight.current = layoutMeasurement.height;
                  if (selection.active) {
                    updateRange(
                      visibleGridRange(
                        y,
                        layoutMeasurement.height,
                        GRID_LAYOUT,
                      ),
                    );
                  }
                  if (y !== previousY) {
                    markHomeInteraction();
                    const now = Date.now();
                    if (
                      gridWarmup.current &&
                      !foregroundBusyRef.current &&
                      !requestInFlightRef.current &&
                      now - warmRow.current.at >= 120
                    ) {
                      const range = visibleGridRange(
                        y,
                        layoutMeasurement.height,
                        GRID_LAYOUT,
                      );
                      const start =
                        y > previousY ? range.end : range.start - numColumns;
                      if (start !== warmRow.current.start) {
                        warmRow.current = { start, at: now };
                        const row = directionalRow(
                          photosRef.current,
                          start,
                          numColumns,
                          thumbnailReadyUrisRef.current,
                          resolvedUriCacheRef.current,
                        );
                        gridWarmup.current.prepare(
                          row.length ? { photos: row, stop: () => true } : null,
                        );
                      }
                    }
                  }
                  if (
                    nearGridEnd(
                      y,
                      previousY,
                      contentSize.height,
                      layoutMeasurement.height,
                    )
                  ) {
                    handleAutoLoadMoreOnScroll();
                  }
                }}
                scrollEventThrottle={16}
              />
              {!photoPermissionDenied &&
              !initialLoading &&
              !filterLoading &&
              hasNextPage ? (
                <TouchableOpacity
                  style={styles.scrollDownHintButton}
                  hitSlop={4}
                  activeOpacity={0.9}
                  onPress={handleScrollDownHintPress}
                >
                  <Ionicons name="chevron-down" size={24} color="#ffffff" />
                </TouchableOpacity>
              ) : null}
              {/* 썸네일 그리드 END */}
            </View>
          </View>
          <View style={styles.bottomArea} onTouchStart={markHomeInteraction}>
            {/* 2026.11.04 사진 영역과 날짜 필터 사이 All | Photos | Screenshots 세그먼트 by yen */}
            {selection.deleteButton ?? (
              <MediaKindSegment
                value={filter.mediaKinds}
                onChange={handleMediaKindChange}
                disabled={isMainInteractionBlocked}
              />
            )}
            <View
              pointerEvents={selection.active ? "none" : "auto"}
              accessibilityElementsHidden={selection.active}
              importantForAccessibility={
                selection.active ? "no-hide-descendants" : "auto"
              }
              needsOffscreenAlphaCompositing={selection.active}
              style={selection.active && { opacity: 0.55 }}
            >
              <DateTimeFilter
                /* 2026.06.09 상위 필터 상태가 강제 보정돼도 바텀 필터 UI가 즉시 같은 값을 표시하도록 controlled value를 연결 by June */
                value={{
                  dateStart: filter.dateStart,
                  dateEnd: filter.dateEnd,
                  timeStart: filter.timeStart,
                  timeEnd: filter.timeEnd,
                }}
                onChange={handleDateTimeChange}
                onInteraction={markHomeInteraction}
                photos={photosAll}
                /* 2026.04.22 DateTimeFilter의 All Dates 프리셋이 DB 최소 날짜를 사용하도록 resolver prop을 연결하기 위해 추가 by June */
                resolveOldestPhotoDate={resolveOldestPhotoDate}
                locationSelection={filter}
                countMatches={countMatches}
                countInvalidation={onCountInvalidated}
                onLocationChange={handleLocationChange}
                /* Keep an open location sheet from applying changes after expiry. */
                onLocationGate={async () =>
                  earnedLocationUnlockedUntil > Date.now()
                }
                locationPreparing={isLocationListPreparing}
                updatingPlaces={
                  preparingRange === placeRangeKey && hasIndexedCountries
                }
                availablePlaces={
                  placeIndex.key === placeRangeKey ? dbPlaceOptions : undefined
                }
                onOpenLocationRequest={async () => {
                  if (photoPermissionDenied) return false;
                  const signal = rewardRoute.current?.signal;
                  if (
                    !signal ||
                    !(await requestRewardAccess("location", signal)) ||
                    signal.aborted
                  )
                    return false;
                  prepareLocationPicker();
                  return true;
                }}
                locationUnlockedUntil={earnedLocationUnlockedUntil}
                locationOpenToken={locationFilterOpenToken}
                interactionBlocked={
                  isMainInteractionBlocked || selection.active
                }
                interactionBlockedReason={mainInteractionBlockReason}
                /* 2026.10.19 검색 진행 중에는 시트의 Search 버튼을 비활성화 by Claude */
                searching={filterLoading || initialLoading}
                /* 2026.11.04 Screenshots 선택 중에는 Location 행 비활성 by yen */
                /* 2026.11.15 Photos가 선택되지 않으면(Screenshots/Others만) Location 비활성 by yen */
                locationDisabled={
                  !isLocationApplicableForMediaKinds(filter.mediaKinds)
                }
              />
            </View>
          </View>
        </View>

        <Modal
          visible={shouldShowLocationSearchModal}
          transparent
          animationType="fade"
          onRequestClose={() => {
            // blocked on purpose while workflow is active
          }}
        >
          <View style={styles.locationSearchModalBackdrop} pointerEvents="auto">
            {/* 2026.06.23 한 달 초과 광고 게이트는 공용 리워드 팝업(RewardGateProvider)으로 대체됨 by yen */}
            {locationSearchWorkflowStatus === "search-prompt" ? (
              <LinearGradient
                colors={["rgba(233,241,255,0.96)", "rgba(245,230,255,0.98)"]}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={styles.locationSearchModalFrame}
              >
                <View
                  style={[
                    styles.locationSearchModalCard,
                    { backgroundColor: "#EEF2FF" },
                  ]}
                >
                  <Text style={styles.locationSearchModalTitle}>
                    {locationSearchSearchPromptTitle}
                  </Text>
                  <Text style={styles.locationSearchModalBody}>
                    {locationSearchSearchPromptBody}
                  </Text>
                  {effectiveLocationSearchEstimatedSeconds > 30 ? (
                    <Text style={styles.locationSearchModalHint}>
                      {locationSearchSearchPromptHint}
                    </Text>
                  ) : null}
                  <View style={styles.locationSearchModalActions}>
                    <TouchableOpacity
                      activeOpacity={0.75}
                      onPress={() => void handleLocationSearchConfirm()}
                    >
                      <LinearGradient
                        colors={["#60A5FA", "#3B82F6"]}
                        start={{ x: 0, y: 0 }}
                        end={{ x: 1, y: 0 }}
                        style={styles.locationSearchPrimaryGradientButton}
                      >
                        <Text style={styles.locationSearchButtonText}>
                          {t("locationSearchStart")}
                        </Text>
                      </LinearGradient>
                    </TouchableOpacity>
                    <TouchableOpacity
                      activeOpacity={0.75}
                      onPress={handleLocationSearchDecline}
                    >
                      <LinearGradient
                        colors={["#D8B4FE", "#A855F7"]}
                        start={{ x: 0, y: 0 }}
                        end={{ x: 1, y: 0 }}
                        style={styles.locationSearchSecondaryGradientButton}
                      >
                        <Text style={styles.locationSearchButtonText}>
                          {locationSearchLaterButtonLabel}
                        </Text>
                      </LinearGradient>
                    </TouchableOpacity>
                  </View>
                </View>
              </LinearGradient>
            ) : null}

            {locationSearchWorkflowStatus === "preparing" ? (
              <LinearGradient
                colors={["rgba(248,245,255,0.96)", "rgba(255,242,251,0.98)"]}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={styles.locationSearchModalFrame}
              >
                <View
                  style={[
                    styles.locationSearchModalCard,
                    { backgroundColor: "#FCF3FB" },
                  ]}
                >
                  <Text style={styles.locationSearchModalTitle}>
                    {t("locationSearchPreparingTitle")}
                  </Text>
                  <Text style={styles.locationSearchProgressBody}>
                    {t("locationSearchProgressBody").replace(
                      "{count}",
                      `${Math.max(
                        locationSearchProgressTotal,
                        currentSearchTargetCount,
                      ).toLocaleString()}`,
                    )}
                  </Text>
                  <View style={styles.locationSearchProgressTrack}>
                    <View
                      style={[
                        styles.locationSearchProgressFill,
                        {
                          width: `${Math.max(4, Math.min(100, locationSearchProgressPercent))}%`,
                        },
                      ]}
                    />
                  </View>
                  <Text style={styles.locationSearchProgressPercentText}>
                    {t("locationSearchProgressPercentLabel").replace(
                      "{percent}",
                      `${locationSearchProgressPercent}`,
                    )}
                  </Text>
                  <Text style={styles.locationSearchProgressSubText}>
                    {t(locationSearchPhaseText)}
                  </Text>
                  <TouchableOpacity
                    activeOpacity={0.75}
                    onPress={handleLocationSearchCancel}
                  >
                    <LinearGradient
                      colors={["#7C3AED", "#D946EF"]}
                      start={{ x: 0, y: 0 }}
                      end={{ x: 1, y: 0 }}
                      style={styles.locationSearchCancelGradientButton}
                    >
                      <Text style={styles.locationSearchButtonText}>
                        {t("locationSearchCancel")}
                      </Text>
                    </LinearGradient>
                  </TouchableOpacity>
                </View>
              </LinearGradient>
            ) : null}
          </View>
        </Modal>

        {/* 2026.11.30 슬라이드쇼 첫 장 미리 디코딩용(보이지 않음) by yen */}
        {slideshowWarmupElement}
        <PhotoDetailViewer
          visible={
            !photoPermissionDenied && (viewerVisible || slideshowVisible)
          }
          images={viewerImages}
          imageIndex={viewerIndex}
          onRequestClose={closeViewer}
          onImageIndexChange={(i: number) => {
            setViewerIndex(i);
            viewerIndexRef.current = i;
            swipe_count_ref.current += 1;
            if (
              !swipe_threshold_fired_ref.current &&
              swipe_count_ref.current >= SWIPE_THRESHOLD
            ) {
              swipe_threshold_fired_ref.current = true;
              const dwell_ms = Date.now() - home_view_start_ms_ref.current;
              void recordAnalyticsEvent("photo_swipe_threshold_reached", {
                screen_name: "home",
                threshold: SWIPE_THRESHOLD,
                swipe_count: swipe_count_ref.current,
                current_index: i,
                dwell_ms,
              });
            }
            const nextViewerUri = viewerPhotoUris[i] ?? "";
            if (nextViewerUri) {
              const nextViewerPhoto = viewerByUri?.get(nextViewerUri);
              void prioritizePhotoLocation(nextViewerPhoto);
            }
          }}
          primaryButtonMode={slideshowOn ? "pause" : "play"}
          onPressPrimary={
            slideshowOn ? pauseSlideshowToDetail : handleViewerPlayPress
          }
          /* 2026.10.25 슬라이드쇼 재생 중에는 일시정지 버튼을 감추고 닫기만 남긴다.
             이전에는 반대로 일시정지만 있고 닫기가 없어 슬라이드쇼를 끝내려면
             일시정지를 거쳐야 했다 by Claude */
          showPrimaryButton={!slideshowOn}
          showCloseButton
          /* 2026.11.30 슬라이드쇼 재생 중에는 깜박임 없는 전용 화면(화면 크기 디코딩·미리 로드·크로스페이드) by yen */
          slideshow={slideshowOn}
          dateText={
            currentViewerPhoto ? fmtDateTime(currentViewerPhoto.takenAt) : ""
          }
          locationText={viewerLocationText}
          onPressShare={handleViewerShare}
          onPressDelete={
            currentViewerPhoto?.assetId && Platform.OS !== "web"
              ? () =>
                  selection.deleteOne(currentViewerPhoto.assetId!, closeViewer)
              : undefined
          }
        />

        {/* 2026.11.30 슬라이드쇼 준비 카드를 Modal 대신 화면 위 오버레이로 표시 — iOS는 한 Modal이 닫히는 중에
            다른 Modal(슬라이드쇼 화면)을 띄우지 못해, 준비 카드가 닫히면서 슬라이드쇼 화면이 나타나지 않았음 by yen */}
        {!photoPermissionDenied && slideshowPreparing ? (
          <View style={styles.mapPreparingOverlay}>
            <View style={styles.mapPreparingCard}>
              <ActivityIndicator size="large" color="#ffffff" />
              <Text style={styles.mapPreparingTitle}>
                {t("preparingSlideshow")}
              </Text>
              <Text style={styles.mapPreparingSubtitle}>
                {t("preparingSlideshowPhotos")}
              </Text>
            </View>
          </View>
        ) : null}
      </SafeAreaView>
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    paddingHorizontal: 20,
    ...Platform.select({
      //ios: { paddingTop: 0 },
      android: { paddingTop: 50 },
    }),
  },
  topArea: {
    flex: 1, // 남은 공간 다 차지
    // 여기 안에서 썸네일 카드에 shadow, radius 등 주면 됨
    paddingBottom: 12, // 밑 여백
  },
  bottomArea: {
    //paddingBottom: 15,    // 밑 여백
    ...Platform.select({
      ios: { paddingBottom: 10 },
      android: { paddingBottom: 20 },
    }),
    paddingTop: 8,
  },
  // topButtonsRow: {
  //   flexDirection: 'row',
  //   alignItems: 'center',
  //   justifyContent: 'flex-start',
  //   marginBottom: 16,
  //   paddingLeft: 20,
  // },

  // 메인 파란 버튼
  // 흰색 보조 버튼

  /* 2026.04.22 이미지 뷰어 헤더의 Play 버튼 영역을 메인 버튼과 유사한 비율로 노출하기 위해 전용 슬롯 스타일을 추가 by June */
  gridWrap: {
    flex: 1,
    position: "relative", // overlay 기준점
  },
  scrollDownHintButton: {
    position: "absolute",
    right: 18,
    bottom: 22,
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: "rgba(17,24,39,0.82)",
    alignItems: "center",
    justifyContent: "center",
    shadowColor: "#000",
    shadowOpacity: 0.18,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
    elevation: 8,
    zIndex: 12,
  },

  mapPreparingOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "rgba(0,0,0,0.58)",
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 24,
  },
  mapPreparingCard: {
    width: "100%",
    maxWidth: 320,
    borderRadius: 20,
    paddingHorizontal: 22,
    paddingVertical: 24,
    backgroundColor: "rgba(17,24,39,0.94)",
    alignItems: "center",
    shadowColor: "#000",
    shadowOpacity: 0.28,
    shadowRadius: 24,
    shadowOffset: { width: 0, height: 14 },
    elevation: 10,
  },
  mapPreparingTitle: {
    marginTop: 14,
    fontSize: 17,
    fontWeight: "700",
    color: "#FFFFFF",
    textAlign: "center",
  },
  mapPreparingSubtitle: {
    marginTop: 8,
    fontSize: 13,
    lineHeight: 18,
    color: "rgba(255,255,255,0.78)",
    textAlign: "center",
  },

  loadingSubText: {
    marginTop: 4,
    fontSize: 12,
    color: "#374151",
  },
  matchingRow: {
    width: "100%",
    flexDirection: "row",
    alignItems: "center",
  },
  matchingSide: { flex: 1, minWidth: 0 },
  matchingValue: {
    marginLeft: 4,
    fontSize: 11.5,
    color: "#374151",
    fontVariant: ["tabular-nums"],
  },
  loadMoreProgressText: {
    fontSize: 11.5,
    color: "#374151",
    textAlign: "center",
  },
  loadMoreProgressSpacing: {
    marginTop: 8,
  },

  emptyWrap: {
    flex: 1, // contentContainerStyle flexGrow:1 와 세트
    justifyContent: "center",
    alignItems: "center",
    padding: 20,
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: "700",
    color: "#111",
    textAlign: "center",
  },
  photoPermissionMessage: {
    marginTop: 16,
    fontSize: 14,
    color: "#344054",
    textAlign: "center",
  },
  photoPermissionEmphasis: {
    fontWeight: "700",
  },
  photoPermissionSettingsButton: {
    marginTop: 12,
    minHeight: 48,
    justifyContent: "center",
  },
  photoPermissionSettingsButtonBody: {
    minHeight: 43.2,
    paddingVertical: 8,
    paddingHorizontal: 16,
    borderRadius: 12,
    backgroundColor: "#064AD9",
    justifyContent: "center",
    alignItems: "center",
  },
  photoPermissionSettingsText: {
    color: "#FFF",
    fontSize: 15,
    fontWeight: "600",
    textAlign: "center",
  },

  /** 2026.03.18 Add by June */
  topButtonsRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    marginBottom: 16,
    width: "100%",
  },

  homeTitle: {
    width: 112,
    flexShrink: 1,
  },

  topButtonsGroup: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },

  topButtonSlot: {
    width: 48,
    height: 48,
    alignItems: "center",
    justifyContent: "center",
  },

  topButtonNeutral: {
    borderRadius: 24,
    backgroundColor: "#FFFFFF",
    shadowColor: "#000",
    shadowOpacity: 0.12,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 8 },
  },

  settingsIcon: {
    width: 24,
    height: 24,
    tintColor: "#000000",
  },

  playButtonBg: {
    width: "100%",
    height: "100%",
    borderRadius: 24,
    alignItems: "center",
    justifyContent: "center",
    shadowColor: "#2563EB",
    shadowOpacity: 0.25,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 6 },
  },
  locationSearchModalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(15,23,42,0.42)",
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 28,
  },
  locationSearchModalFrame: {
    width: "100%",
    maxWidth: 360,
    borderRadius: 30,
    padding: 2,
    shadowColor: "#7C3AED",
    shadowOpacity: 0.14,
    shadowRadius: 24,
    shadowOffset: { width: 0, height: 12 },
    elevation: 12,
  },
  locationSearchModalCard: {
    borderRadius: 28,
    backgroundColor: "#F8FAFF",
    paddingHorizontal: 24,
    paddingTop: 30,
    paddingBottom: 24,
  },
  locationSearchModalTitle: {
    fontSize: 24,
    lineHeight: 34,
    fontWeight: "800",
    color: "#1F2937",
    textAlign: "center",
  },
  locationSearchModalBody: {
    marginTop: 16,
    fontSize: 17,
    lineHeight: 28,
    fontWeight: "600",
    color: "#4B5563",
    textAlign: "center",
  },
  locationSearchModalHint: {
    marginTop: 22,
    fontSize: 15,
    lineHeight: 24,
    color: "#6B7280",
    textAlign: "center",
  },
  locationSearchModalActions: {
    marginTop: 28,
    gap: 12,
  },
  locationSearchPrimaryGradientButton: {
    borderRadius: 18,
    minHeight: 54,
    paddingHorizontal: 18,
    alignItems: "center",
    justifyContent: "center",
    shadowColor: "#3B82F6",
    shadowOpacity: 0.22,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
    elevation: 4,
  },
  locationSearchSecondaryGradientButton: {
    borderRadius: 18,
    minHeight: 54,
    paddingHorizontal: 18,
    alignItems: "center",
    justifyContent: "center",
    shadowColor: "#A855F7",
    shadowOpacity: 0.18,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
    elevation: 4,
  },
  locationSearchCancelGradientButton: {
    borderRadius: 18,
    minHeight: 54,
    paddingHorizontal: 18,
    alignItems: "center",
    justifyContent: "center",
    shadowColor: "#8B5CF6",
    shadowOpacity: 0.18,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
    elevation: 4,
  },
  locationSearchButtonText: {
    color: "#FFFFFF",
    fontSize: 17,
    fontWeight: "800",
  },
  locationSearchProgressBody: {
    marginTop: 20,
    fontSize: 17,
    lineHeight: 28,
    color: "#374151",
    textAlign: "center",
    fontWeight: "600",
  },
  locationSearchProgressTrack: {
    marginTop: 18,
    height: 12,
    borderRadius: 999,
    backgroundColor: "#E5E7EB",
    overflow: "hidden",
  },
  locationSearchProgressFill: {
    height: "100%",
    borderRadius: 999,
    backgroundColor: "#7C3AED",
  },
  locationSearchProgressPercentText: {
    marginTop: 14,
    fontSize: 17,
    color: "#1F2937",
    textAlign: "center",
    fontWeight: "800",
  },
  locationSearchProgressSubText: {
    // Preserve the spacing between the percentage and the current search phase.
    marginTop: 40,
    fontSize: 15,
    color: "#6B7280",
    textAlign: "center",
    lineHeight: 24,
  },
  /** 2026.03.18 Add by June */
});
