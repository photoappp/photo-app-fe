import { useI18n } from "@/components/context/useI18n";
import { useSlideshowTime } from "@/components/context/SlideshowTimeContext";
/* 2026.10.25 CARTO 베이스맵 키 — 키가 없으면 타일이 'API KEY REQUIRED' 이미지로 온다 by Claude */
import { CARTO_API_KEY } from "@/constants/env";
import PhotoDetailViewer from "@/components/PhotoDetailViewer";
/* 2026.11.30 슬라이드쇼 첫 장 미리 디코딩 by yen */
import {
  useSlideshowWarmup,
  WARMUP_WAIT_UNTIL_READY_MS,
} from "@/components/SlideshowWarmup";
import { recordAnalyticsEvent } from "@/lib/analytics";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import IconMapPin from "@/assets/icons/ic_map_pin.svg";
import {
  ActivityIndicator,
  Alert,
  Dimensions,
  Modal,
  /* 2026.11.27 공유 처리를 공용 함수로 옮겨 Platform 미사용 — import 제거 by yen */
  StyleSheet,
  TouchableOpacity,
  View,
} from "react-native";
/* 2026.11.27 시스템 글꼴 크기 영향 차단(allowFontScaling 기본 false) by yen */
import { Text } from "@/components/FixedText";
import { WebView, type WebViewMessageEvent } from "react-native-webview";
import * as MediaLibrary from "expo-media-library";
/* 2026.05.26 마커 썸네일을 WebView에 임베드하기 위해 사진을 작은 크기로 리사이즈 + base64 인코딩하는 모듈 by yen */
import { manipulateAsync, SaveFormat } from "expo-image-manipulator";
/* 2026.11.27 사진 공유는 공용 함수(캐시 복사 후 공유)로 처리 by yen */
import { sharePhoto } from "@/lib/share/sharePhoto";
import { lookupCountryCode } from "@/lib/geo/countryLookup";
import type { Photo } from "@/types/Photo";

/* 2026.10.25 키가 비어 있으면 지도 전체가 'API KEY REQUIRED' 타일로 덮이는데 원인이 보이지 않아
   한참 헤매게 된다. 번들에 키가 들어갔는지 즉시 확인할 수 있도록 1회 경고 by Claude */
if (!CARTO_API_KEY) {
  console.warn(
    "[ShowOnMap] EXPO_PUBLIC_CARTO_API_KEY is not set — CARTO will serve 'API KEY REQUIRED' placeholder tiles. " +
      "Add it to .env and restart the Metro bundler (EXPO_PUBLIC_* values are inlined at build time).",
  );
}

type Props = {
  //images: Image[];
  images: Photo[];
  onDeletePhoto: (id: string, close: () => void) => void;
  onOpenRequest?: () => boolean | Promise<boolean>;
  openToken?: number;
  preparingLocations?: boolean;
  preparingMessage?: string;
};

/* 2026.05.12 이미지 로드 실패 시에도 좌표 마커는 유지하기 위해 공통 placeholder 이미지를 정의 by June
   2026.05.26 컴포넌트 외부로 이동해 useEffect 의존성 경고를 제거 by yen */
const FALLBACK_MARKER_URI =
  "data:image/svg+xml;utf8," +
  encodeURIComponent(
    "<svg xmlns='http://www.w3.org/2000/svg' width='80' height='80'><rect width='100%' height='100%' rx='16' ry='16' fill='#EEF2FF'/><circle cx='40' cy='40' r='14' fill='#6366F1'/></svg>",
  );

/* 2026.05.27 ph:// URI 변형(/L0/001, query)을 안전하게 정규화해 마커/상세 로딩에서 동일 assetId를 쓰도록 보강 by June */
const getAssetIdFromPhUri = (uri: string): string | null => {
  if (!uri?.startsWith("ph://")) return null;
  const raw = uri.slice("ph://".length);
  const withoutQuery = raw.split("?")[0];
  const normalized = withoutQuery.split("/")[0];
  return normalized || null;
};

const MAP_MARKER_THUMBNAIL_BATCH_SIZE = 8;
const MAP_MARKER_THUMBNAIL_WIDTH = 96;
const MAP_MARKER_VISIBLE_THUMBNAIL_MAX = 24;
const MAP_MARKER_DETAIL_ZOOM = 15.0;
const MAP_MARKER_THUMBNAIL_LOW_BUDGET = 8;
const MAP_MARKER_THUMBNAIL_MID_BUDGET = 12;
const MAP_MARKER_THUMBNAIL_HIGH_BUDGET = 16;
// Keep each WebView script evaluation bounded even when photos span the globe.
const COUNTRY_OUTLINE_CHUNK_SIZE = 100_000;

type ViewportBounds = {
  north: number;
  south: number;
  east: number;
  west: number;
} | null;

const getTakenAtValue = (coord: { takenAt?: number | null }) => {
  const value = Number(coord.takenAt);
  return Number.isFinite(value) ? value : Number.NEGATIVE_INFINITY;
};

const isBetterRepresentative = (candidate: any, current: any | null) => {
  if (!current) return true;
  const candidateTaken = getTakenAtValue(candidate);
  const currentTaken = getTakenAtValue(current);
  if (candidateTaken !== currentTaken) return candidateTaken > currentTaken;
  const candidateHasThumb =
    candidate.thumbnailUri && candidate.thumbnailUri !== FALLBACK_MARKER_URI;
  const currentHasThumb =
    current.thumbnailUri && current.thumbnailUri !== FALLBACK_MARKER_URI;
  if (candidateHasThumb !== currentHasThumb) return !!candidateHasThumb;
  return String(candidate.sourceUri ?? "") > String(current.sourceUri ?? "");
};

const isFallbackMarker = (markerUri: string | undefined) =>
  !markerUri || markerUri === FALLBACK_MARKER_URI;

export default function MapView({
  images,
  onDeletePhoto,
  onOpenRequest,
  openToken = 0,
  preparingLocations = false,
  preparingMessage,
}: Props) {
  const { t } = useI18n();
  const { slideshowTime } = useSlideshowTime();
  const [visible, setVisible] = useState(false);
  const [detailVisible, setDetailVisible] = useState(false);
  const [detailUris, setDetailUris] = useState<string[]>([]);
  const [detailIndex, setDetailIndex] = useState(0);
  const [detailLoading, setDetailLoading] = useState(false);
  const [slideshowOn, setSlideshowOn] = useState(false);
  const [detailItems, setDetailItems] = useState<
    {
      sourceUri: string;
      city?: string;
      country?: string;
      takenAt?: number | null;
    }[]
  >([]);
  // 2026-03-18 get proper coordinates by yen
  const [coordinates, setCoordinates] = useState<any[]>([]); // store base64 coords
  /* 2026.05.28 지도 좌표 로딩과 마커 썸네일 변환 상태를 분리해 썸네일 준비 중 안내가 누락되지 않도록 추가 by June */
  const [thumbnailLoading, setThumbnailLoading] = useState(false);
  const [coordinatesReady, setCoordinatesReady] = useState(false);
  const [viewportBounds, setViewportBounds] = useState<ViewportBounds>(null);
  const [mapZoom, setMapZoom] = useState(0);
  const [webViewLoaded, setWebViewLoaded] = useState(false);
  /* 2026.04.15 동일 이미지 입력에서 좌표 재계산/재설정 루프를 막기 위해 마지막 처리 시그니처를 저장 by June */
  const lastImagesSigRef = useRef<string>("");
  /* 2026.05.26 sourceUri별로 변환된 markerUri를 캐싱해 모달 재오픈/리렌더 시 재인코딩 비용을 제거 by yen */
  const markerCacheRef = useRef<Map<string, string>>(new Map());
  const viewportRequestTokenRef = useRef(0);
  const webViewRef = useRef<WebView | null>(null);
  const hasAutoFitMapRef = useRef(false);
  const lastViewportBoundsRef = useRef<ViewportBounds>(null);
  const lastViewportZoomRef = useRef<number>(0);
  const slideshowTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const slideshowRunTokenRef = useRef(0);
  const slideshowDelayMs = useMemo(() => {
    const delayMs = Number(slideshowTime);
    if (!Number.isFinite(delayMs) || delayMs <= 0) return 3000;
    return Math.max(1000, Math.round(delayMs));
  }, [slideshowTime]);

  const clearSlideshowTimer = useCallback(() => {
    if (slideshowTimerRef.current !== null) {
      clearTimeout(slideshowTimerRef.current);
      slideshowTimerRef.current = null;
    }
  }, []);

  const closeDetailSlideshow = useCallback(() => {
    slideshowRunTokenRef.current += 1;
    clearSlideshowTimer();
    setSlideshowOn(false);
    setDetailVisible(false);
  }, [clearSlideshowTimer]);

  const pauseDetailSlideshow = useCallback(() => {
    slideshowRunTokenRef.current += 1;
    clearSlideshowTimer();
    setSlideshowOn(false);
  }, [clearSlideshowTimer]);

  const scheduleNextDetailSlide = useCallback(
    (token: number) => {
      clearSlideshowTimer();
      slideshowTimerRef.current = setTimeout(() => {
        if (token !== slideshowRunTokenRef.current) return;
        const total = detailUris.length;
        if (total <= 0) {
          closeDetailSlideshow();
          return;
        }

        setDetailIndex((prev) => {
          const next = prev + 1;
          if (next >= total) {
            closeDetailSlideshow();
            return prev;
          }

          scheduleNextDetailSlide(token);
          return next;
        });
      }, slideshowDelayMs);
    },
    [
      clearSlideshowTimer,
      closeDetailSlideshow,
      detailUris.length,
      slideshowDelayMs,
    ],
  );

  /* 2026.11.30 슬라이드쇼 화면으로 바꾸기 전에 현재 장을 같은 크기로 미리 디코딩해 전환 시 검은 화면을 없앰 by yen */
  const { warmUp: warmUpSlideshow, warmupElement: slideshowWarmupElement } =
    useSlideshowWarmup();
  const startDetailSlideshow = useCallback(async () => {
    if (detailUris.length <= 0) return;
    slideshowRunTokenRef.current += 1;
    const token = slideshowRunTokenRef.current;
    clearSlideshowTimer();
    /* 2026.11.30 지도에서는 사진이 이미 보이고 있으므로 짧은 제한 없이 준비될 때까지 기다린 뒤 전환(검은 화면 방지) by yen */
    await warmUpSlideshow(detailUris[detailIndex], WARMUP_WAIT_UNTIL_READY_MS);
    /* 미리 디코딩 중에 닫았으면 시작하지 않음 */
    if (token !== slideshowRunTokenRef.current) return;
    setSlideshowOn(true);
    scheduleNextDetailSlide(token);
  }, [
    clearSlideshowTimer,
    detailIndex,
    detailUris,
    scheduleNextDetailSlide,
    warmUpSlideshow,
  ]);

  const normalizeLongitudeForBounds = (
    longitude: number,
    bounds: ViewportBounds,
  ) => {
    if (!bounds || bounds.west <= bounds.east) return longitude;
    return longitude < bounds.west ? longitude + 360 : longitude;
  };

  const resolveDetailUri = async (sourceUri: string) => {
    if (!sourceUri) return sourceUri;
    try {
      if (sourceUri.startsWith("ph://")) {
        const assetId = getAssetIdFromPhUri(sourceUri);
        if (!assetId) return sourceUri;
        const info = await MediaLibrary.getAssetInfoAsync(assetId);
        return info?.localUri ?? info?.uri ?? sourceUri;
      }
      return sourceUri;
    } catch {
      return sourceUri;
    }
  };

  const effectiveBounds = useMemo(() => {
    if (viewportBounds) return viewportBounds;
    let north = -Infinity;
    let south = Infinity;
    let east = -Infinity;
    let west = Infinity;
    for (const coord of coordinates) {
      const lat = Number(coord.latitude);
      const lng = Number(coord.longitude);
      if (Number.isFinite(lat)) {
        north = Math.max(north, lat);
        south = Math.min(south, lat);
      }
      if (Number.isFinite(lng)) {
        east = Math.max(east, lng);
        west = Math.min(west, lng);
      }
    }
    return north === -Infinity || east === -Infinity
      ? null
      : { north, south, east, west };
  }, [coordinates, viewportBounds]);

  const displayMarkers = useMemo(() => {
    if (!effectiveBounds || coordinates.length === 0) return [];
    if ((mapZoom || 2) >= MAP_MARKER_DETAIL_ZOOM) {
      return coordinates.map((coord) => ({
        sourceUri: coord.sourceUri,
        sourcePhotos: [
          {
            sourceUri: coord.sourceUri,
            city: coord.city,
            country: coord.country,
            takenAt: coord.takenAt,
          },
        ],
        latitude: coord.latitude,
        longitude: coord.longitude,
        markerUri:
          coord.thumbnailUri && coord.thumbnailUri !== FALLBACK_MARKER_URI
            ? coord.thumbnailUri
            : FALLBACK_MARKER_URI,
        city: coord.city,
        country: coord.country,
        takenAt: coord.takenAt,
        count: 1,
        isCluster: false,
        renderMode: "photo" as const,
      }));
    }

    const latSpan = Math.max(
      0.000001,
      effectiveBounds.north - effectiveBounds.south,
    );
    const lngSpan = Math.max(
      0.000001,
      effectiveBounds.west <= effectiveBounds.east
        ? effectiveBounds.east - effectiveBounds.west
        : 180 - effectiveBounds.west + (effectiveBounds.east + 180),
    );

    const zoom = mapZoom || 2;
    const densityBias = Math.max(0, 13 - zoom);
    const budget = Math.min(
      MAP_MARKER_VISIBLE_THUMBNAIL_MAX,
      Math.max(6, Math.round(8 + Math.max(0, zoom - 6) * 2)),
    );
    const cols = Math.max(1, Math.round(Math.sqrt(budget + densityBias * 1.5)));
    const rows = Math.max(1, Math.ceil((budget + densityBias) / cols));

    const clusters = new Map<
      string,
      { items: any[]; latest: any | null; representativeInView: boolean }
    >();
    coordinates.forEach((coord) => {
      const latitude = Number(coord.latitude);
      const latNorm = Math.min(
        0.999999,
        Math.max(0, (latitude - effectiveBounds.south) / latSpan),
      );
      const lngAdjusted = normalizeLongitudeForBounds(
        Number(coord.longitude),
        effectiveBounds,
      );
      const lngBase = effectiveBounds.west;
      const east =
        effectiveBounds.east < lngBase
          ? effectiveBounds.east + 360
          : effectiveBounds.east;
      const inView =
        latitude >= effectiveBounds.south &&
        latitude <= effectiveBounds.north &&
        lngAdjusted >= lngBase &&
        lngAdjusted <= east;
      const lngNorm = Math.min(
        0.999999,
        Math.max(0, (lngAdjusted - lngBase) / lngSpan),
      );
      const row = Math.min(rows - 1, Math.floor(latNorm * rows));
      const col = Math.min(cols - 1, Math.floor(lngNorm * cols));
      const key = `${row}:${col}`;
      const bucket = clusters.get(key) ?? {
        items: [],
        latest: null,
        representativeInView: false,
      };
      bucket.items.push(coord);
      // An off-screen photo can share an edge cell with a visible photo.
      if (
        inView !== bucket.representativeInView
          ? inView
          : isBetterRepresentative(coord, bucket.latest)
      ) {
        bucket.latest = coord;
        bucket.representativeInView = inView;
      }
      clusters.set(key, bucket);
    });

    return Array.from(clusters.values()).map(({ items, latest }) => {
      const representative = latest ?? items[0];
      const count = items.length;

      return {
        sourceUri: representative.sourceUri,
        sourcePhotos: [...items]
          .sort((left, right) => {
            const leftTaken = getTakenAtValue(left);
            const rightTaken = getTakenAtValue(right);
            if (leftTaken !== rightTaken) return rightTaken - leftTaken;
            return String(left.sourceUri ?? "").localeCompare(
              String(right.sourceUri ?? ""),
            );
          })
          .map((item) => ({
            sourceUri: item.sourceUri,
            city: item.city,
            country: item.country,
            takenAt: item.takenAt ?? null,
          })),
        latitude: representative.latitude,
        longitude: representative.longitude,
        markerUri:
          representative.thumbnailUri &&
          representative.thumbnailUri !== FALLBACK_MARKER_URI
            ? representative.thumbnailUri
            : FALLBACK_MARKER_URI,
        city: representative.city,
        country: representative.country,
        takenAt: representative.takenAt,
        count,
        isCluster: count > 1,
        renderMode: "representative" as const,
      };
    });
  }, [coordinates, mapZoom, effectiveBounds]);

  const imageByUri = useMemo(
    () => new Map(images.map((img) => [String(img.uri ?? ""), img])),
    [images],
  );

  const thumbnailCandidates = useMemo(() => {
    if (!coordinatesReady || !effectiveBounds || displayMarkers.length === 0)
      return [];

    const zoom = mapZoom || 2;
    const budget =
      zoom >= 16
        ? MAP_MARKER_THUMBNAIL_HIGH_BUDGET
        : zoom >= 15
          ? MAP_MARKER_THUMBNAIL_MID_BUDGET
          : MAP_MARKER_THUMBNAIL_LOW_BUDGET;
    const takenValues = displayMarkers
      .map((marker) => Number(marker.takenAt))
      .filter((value) => Number.isFinite(value));
    const minTaken =
      takenValues.length > 0 ? Math.min(...takenValues) : Number.NaN;
    const maxTaken =
      takenValues.length > 0 ? Math.max(...takenValues) : Number.NaN;
    const latSpan = Math.max(
      0.000001,
      effectiveBounds.north - effectiveBounds.south,
    );
    const lngSpan = Math.max(
      0.000001,
      effectiveBounds.west <= effectiveBounds.east
        ? effectiveBounds.east - effectiveBounds.west
        : 180 - effectiveBounds.west + (effectiveBounds.east + 180),
    );

    const scoreMarker = (marker: (typeof displayMarkers)[number]) => {
      const latNorm = Math.min(
        1,
        Math.max(
          0,
          (Number(marker.latitude) - effectiveBounds.south) / latSpan,
        ),
      );
      const lngAdjusted = normalizeLongitudeForBounds(
        Number(marker.longitude),
        effectiveBounds,
      );
      const lngBase = effectiveBounds.west;
      const lngNorm = Math.min(
        1,
        Math.max(0, (lngAdjusted - lngBase) / lngSpan),
      );
      const dx = latNorm - 0.5;
      const dy = lngNorm - 0.5;
      const centerScore = 1 - Math.min(1, Math.sqrt(dx * dx + dy * dy) * 1.35);
      const takenAt = Number(marker.takenAt);
      const recencyScore = Number.isFinite(takenAt)
        ? Math.max(
            0,
            Math.min(
              1,
              (takenAt - minTaken) / Math.max(1, maxTaken - minTaken),
            ),
          )
        : 0.5;
      const clusterPenalty =
        marker.count > 1 ? Math.min(0.45, (marker.count - 1) * 0.12) : 0;
      return centerScore * 2.2 + recencyScore - clusterPenalty;
    };

    return displayMarkers
      .filter((marker) => marker.markerUri === FALLBACK_MARKER_URI)
      .map((marker) => ({ marker, score: scoreMarker(marker) }))
      .sort((left, right) => right.score - left.score)
      .slice(0, budget)
      .map(({ marker }) => marker);
  }, [effectiveBounds, coordinatesReady, displayMarkers, mapZoom]);

  const updateCoordinatesIfChanged = useCallback((next: any[]) => {
    setCoordinates((prev) => {
      const prevByUri = new Map(prev.map((coord) => [coord.sourceUri, coord]));
      /* 2026.05.28 지도 재진입 시 placeholder 선표시가 이미 완성된 썸네일을 덮어쓰지 않도록 기존 markerUri를 보존 by June */
      const merged = next.map((coord) => {
        const prevCoord = prevByUri.get(coord.sourceUri);
        const nextThumbnailUri =
          prevCoord?.thumbnailUri ?? coord.thumbnailUri ?? null;
        if (
          prevCoord &&
          !isFallbackMarker(prevCoord.markerUri) &&
          isFallbackMarker(coord.markerUri)
        ) {
          return {
            ...coord,
            markerUri: prevCoord.markerUri,
            thumbnailUri: nextThumbnailUri,
          };
        }
        return {
          ...coord,
          thumbnailUri: nextThumbnailUri,
        };
      });
      if (
        prev.length === merged.length &&
        merged.every((item, i) => {
          const old = prev[i];
          return (
            item.sourceUri === old.sourceUri &&
            item.latitude === old.latitude &&
            item.longitude === old.longitude &&
            item.markerUri === old.markerUri &&
            item.thumbnailUri === old.thumbnailUri &&
            item.city === old.city &&
            item.country === old.country &&
            item.countryCode === old.countryCode &&
            item.takenAt === old.takenAt
          );
        })
      )
        return prev;
      return merged;
    });
  }, []);

  /* 2026.04.15 이미지 값 기준 시그니처를 만들어 부모 리렌더 시 불필요한 좌표 로딩을 건너뛰기 위해 추가 by June */
  const imagesSignature = useMemo(() => {
    return images
      .map((img) => {
        const lat = img.location ? Number(img.location.latitude) : "";
        const lng = img.location ? Number(img.location.longitude) : "";
        return JSON.stringify([
          img.uri,
          lat,
          lng,
          img.countryCode,
          img.city,
          img.country,
          img.takenAt,
        ]);
      })
      .join("||");
  }, [images]);

  const resolveMarkerThumbnailUri = async (img: Photo) => {
    const sourceUri = String(img.uri ?? "");
    const cached = markerCacheRef.current.get(sourceUri);
    if (cached) return cached;

    let localFileUri = "";
    if (sourceUri.startsWith("file://")) {
      localFileUri = sourceUri;
    } else if (
      sourceUri.startsWith("ph://") ||
      /* 2026.11.11 Android는 DB/네이티브 동기화 사진 주소가 content://라 썸네일이 항상 기본 점으로 표시됐음 —
         assetId로 실제 파일 경로(file://)를 받아 같은 방식으로 썸네일 생성 by yen */
      sourceUri.startsWith("content://")
    ) {
      try {
        const assetId = img.assetId ?? getAssetIdFromPhUri(sourceUri);
        if (assetId) {
          const info = await MediaLibrary.getAssetInfoAsync(assetId);
          const resolved = info?.localUri ?? info?.uri ?? "";
          if (typeof resolved === "string" && resolved.startsWith("file://")) {
            localFileUri = resolved;
          }
        }
      } catch {
        localFileUri = "";
      }
    }

    if (!localFileUri) return FALLBACK_MARKER_URI;

    try {
      /* 2026.06.10 지도 버벅임과 메모리 피크를 줄이기 위해 현재 viewport 안의 일부 마커만 더 작은 썸네일로 변환 by June */
      const result = await manipulateAsync(
        localFileUri,
        [{ resize: { width: MAP_MARKER_THUMBNAIL_WIDTH } }],
        { compress: 0.42, format: SaveFormat.JPEG, base64: true },
      );
      if (!result.base64) return FALLBACK_MARKER_URI;
      const markerUri = `data:image/jpeg;base64,${result.base64}`;
      markerCacheRef.current.set(sourceUri, markerUri);
      return markerUri;
    } catch {
      return FALLBACK_MARKER_URI;
    }
  };

  useEffect(() => {
    /* 2026.05.26 모달이 열릴 때까지 비용이 큰 썸네일 인코딩을 지연시켜 초기 렌더 비용을 제거 by yen */
    if (!visible) return;
    if (
      lastImagesSigRef.current === imagesSignature &&
      coordinates.length > 0
    ) {
      setCoordinatesReady(true);
      setThumbnailLoading(false);
      return;
    }
    lastImagesSigRef.current = imagesSignature;

    let cancelled = false;

    const loadCoordinates = async () => {
      setThumbnailLoading(false);
      setCoordinatesReady(false);
      try {
        /* 2026.05.28 좌표는 썸네일 변환을 기다리지 않고 placeholder로 먼저 세팅해 지도 마커를 안정적으로 선표시 by June */
        const baseCoordinates = images
          .filter((img) => img.location)
          .map((img) => {
            const latitude = Number(img.location!.latitude);
            const longitude = Number(img.location!.longitude);
            if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
              return null;
            }
            const sourceUri = String(img.uri ?? "");
            const existingThumbnailUri =
              markerCacheRef.current.get(sourceUri) ?? null;

            return {
              markerUri: FALLBACK_MARKER_URI,
              thumbnailUri: existingThumbnailUri,
              sourceUri,
              latitude,
              longitude,
              city: img.city,
              country: img.country,
              countryCode:
                img.countryCode || lookupCountryCode(latitude, longitude),
              takenAt: img.takenAt ?? null,
            };
          })
          .filter(Boolean);

        if (cancelled) return;

        updateCoordinatesIfChanged(baseCoordinates);
        setCoordinatesReady(true);
        setThumbnailLoading(false);
      } catch (e) {
        console.error("Failed to load marker thumbnails", e);
      } finally {
        if (!cancelled) {
          setCoordinatesReady(true);
          setThumbnailLoading(false);
        }
      }
    };

    loadCoordinates();

    return () => {
      cancelled = true;
    };
  }, [
    visible,
    imagesSignature,
    images,
    coordinates.length,
    updateCoordinatesIfChanged,
  ]);

  useEffect(() => {
    if (
      !visible ||
      !coordinatesReady ||
      displayMarkers.length === 0 ||
      !viewportBounds
    ) {
      return;
    }

    let cancelled = false;
    const startTimer = setTimeout(() => {
      if (cancelled) return;

      const runToken = viewportRequestTokenRef.current + 1;
      viewportRequestTokenRef.current = runToken;

      const targetMarkers = thumbnailCandidates.filter(
        (marker) => marker.markerUri === FALLBACK_MARKER_URI,
      );

      if (targetMarkers.length === 0) {
        setThumbnailLoading(false);
        return;
      }

      const loadVisibleThumbnails = async () => {
        setThumbnailLoading(true);
        try {
          for (
            let start = 0;
            start < targetMarkers.length;
            start += MAP_MARKER_THUMBNAIL_BATCH_SIZE
          ) {
            if (cancelled || runToken !== viewportRequestTokenRef.current)
              return;

            const batch = targetMarkers.slice(
              start,
              start + MAP_MARKER_THUMBNAIL_BATCH_SIZE,
            );
            const settled = await Promise.allSettled(
              batch.map(async (marker) => {
                const img = imageByUri.get(marker.sourceUri);
                if (!img) return null;
                const thumbnailUri = await resolveMarkerThumbnailUri(img);
                return {
                  sourceUri: marker.sourceUri,
                  thumbnailUri,
                };
              }),
            );

            if (cancelled || runToken !== viewportRequestTokenRef.current)
              return;

            const resolved = new Map(
              settled
                .filter(
                  (
                    r,
                  ): r is PromiseFulfilledResult<{
                    sourceUri: string;
                    thumbnailUri: string;
                  } | null> => r.status === "fulfilled" && !!r.value,
                )
                .map((r) => [r.value!.sourceUri, r.value!.thumbnailUri]),
            );

            if (resolved.size > 0) {
              setCoordinates((prev) => {
                let changed = false;
                const next = prev.map((coord) => {
                  const thumbnailUri = resolved.get(coord.sourceUri);
                  if (
                    !thumbnailUri ||
                    (coord.thumbnailUri === thumbnailUri &&
                      coord.markerUri === thumbnailUri)
                  )
                    return coord;
                  changed = true;
                  return {
                    ...coord,
                    thumbnailUri,
                    markerUri: thumbnailUri,
                  };
                });
                return changed ? next : prev;
              });
            }
          }
        } finally {
          if (!cancelled && runToken === viewportRequestTokenRef.current) {
            setThumbnailLoading(false);
          }
        }
      };

      void loadVisibleThumbnails();
    }, 280);

    return () => {
      cancelled = true;
      clearTimeout(startTimer);
    };
  }, [
    coordinatesReady,
    imageByUri,
    thumbnailCandidates,
    visible,
    displayMarkers.length,
    viewportBounds,
  ]);

  // Keep full cluster membership on the native side. Only visual changes cross the bridge.
  const markersByUri = useMemo(
    () => new Map(displayMarkers.map((m) => [String(m.sourceUri), m] as const)),
    [displayMarkers],
  );
  const sentMarkers = useRef<typeof markersByUri | null>(null);
  useEffect(() => {
    const webView = webViewRef.current;
    if (!visible || !coordinatesReady || !webView || !webViewLoaded) {
      sentMarkers.current = null;
      return;
    }
    const previous = sentMarkers.current;
    const removed: string[] = [];
    previous?.forEach((_, key) => {
      if (!markersByUri.has(key)) removed.push(key);
    });
    const changed: {
      sourceUri: string;
      latitude: number;
      longitude: number;
      markerUri: string;
      count: number;
    }[] = [];
    for (const [sourceUri, marker] of markersByUri) {
      const old = previous?.get(sourceUri);
      const { latitude, longitude, markerUri, count } = marker;
      if (
        old &&
        old.latitude === latitude &&
        old.longitude === longitude &&
        old.markerUri === markerUri &&
        old.count === count
      )
        continue;
      changed.push({ sourceUri, latitude, longitude, markerUri, count });
    }
    if (previous && !changed.length && !removed.length) return;
    const fit = !hasAutoFitMapRef.current && markersByUri.size > 0;
    const payload = JSON.stringify({ changed, removed, reset: !previous, fit });
    webView.injectJavaScript(`window.setCoordinates(${payload}); true;`);
    sentMarkers.current = markersByUri;
    if (fit) hasAutoFitMapRef.current = true;
  }, [coordinatesReady, markersByUri, visible, webViewLoaded]);

  const highlightedCountryCodes = useMemo(() => {
    const codes = new Set<string>();
    for (const { countryCode } of coordinates) {
      if (countryCode && countryCode !== "XX") codes.add(countryCode);
    }
    return [...codes].sort().join(",");
  }, [coordinates]);

  useEffect(() => {
    const webView = webViewRef.current;
    if (!visible || !coordinatesReady || !webViewLoaded || !webView) return;

    let countries: string[][][] = [];
    if (highlightedCountryCodes) {
      const outlines =
        require("@/lib/geo/countries/map-outlines.json") as Record<
          string,
          string[][] | undefined
        >;
      countries = highlightedCountryCodes
        .split(",")
        .map((code) => outlines[code])
        .filter((outline) => outline !== undefined);
    }
    const payload = JSON.stringify(countries);
    for (
      let offset = 0;
      offset < payload.length;
      offset += COUNTRY_OUTLINE_CHUNK_SIZE
    ) {
      const end = offset + COUNTRY_OUTLINE_CHUNK_SIZE;
      const chunk = JSON.stringify(payload.slice(offset, end));
      webView.injectJavaScript(`
        window.setPhotoCountryOutlines?.(${chunk}, ${offset === 0}, ${end >= payload.length});
        true;
      `);
    }
  }, [coordinatesReady, highlightedCountryCodes, visible, webViewLoaded]);

  const mapSource = useMemo(
    () => ({
      html: `
      <!DOCTYPE html>
      <html>
      <head>
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css"/>
        <script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
        <style>
          html, body { margin:0; height:100%; }
          #map { height:100%; width:100%; }
          .leaflet-top.leaflet-left {
            top: 4%;
            left: 2%;
        }
            // 2026-03-18 custom marker style by yen
            .custom-marker {
              display: flex !important;
                  flex-direction: column !important;
                  align-items: center !important;
                  width: 80px !important;
                  height: 140px !important;
                  background: transparent !important;
              }
              .custom-marker .photo-frame {
              width: 80px !important;
                  height: 80px !important;
                  background: linear-gradient(135deg, #4facfe, #a855f7) !important;
                  padding: 6px !important;
                  border-radius: 20px !important;
                  box-sizing: border-box !important;
                  overflow: hidden !important;
                  position: relative !important;
              }
              .custom-marker .photo-frame img {
              width: 100% !important;
                  height: 100% !important;
                  object-fit: cover !important;
                  border-radius: 15px !important;
                  display: block !important;
              }
              .custom-marker .photo-frame .count-badge {
                position: absolute;
                right: 4px;
                bottom: 4px;
                min-width: 24px;
                height: 24px;
                padding: 0 7px;
                border-radius: 999px;
                background: rgba(91, 33, 182, 0.92);
                color: #fff;
                font-size: 12px;
                font-weight: 800;
                line-height: 24px;
                text-align: center;
                box-shadow: 0 4px 10px rgba(0,0,0,0.18);
              }
              .connector-line {
                width: 1px;
                height: 30px;
                background: #a855f7;
                margin: 0 auto !important;
              }
              .target-container {
                position: relative; /* CRITICAL: Creates positioning context */
                width: 40px;        /* Total width including white ring */
                height: 40px;       /* Total height */
                margin: 0 auto;    /* Centers it horizontally if needed */
                display: flex;
                align-items: center;
                justify-content: center;

                /* Slight drop shadow to pop from the background */
                box-shadow: 0 4px 10px rgba(0,0,0,0.1);
                border-radius: 50%;
              }
              /* 2. The crosshair lines (transparent purple, overlapping) */
              .line {
                position: absolute;
                background-color: #8a2be2;
                opacity: 0.5; /* Transparent purple */
                z-index: 10;
              }
              .horizontal {
                width: 100%; /* Spans the container */
                height: 1px;  /* Thin lines */
              }
              .vertical {
                width: 1px;
                height: 100%; /* Spans the container */
              }
              /* 3. The nested circles (The Target) */
              .circle {
                border-radius: 50%;
                display: flex;
                align-items: center;
                justify-content: center;
              }
              .outer {
                width: 32px; /* Inner circle size (white) */
                height: 32px;
                background-color: white;
                z-index: 1; /* Puts target above the lines */
              }
              .middle-gradient {
                width: 22px; /* Middle ring (main purple) */
                height: 22px;
                background: linear-gradient(135deg, #4facfe 0%, #8a2be2 100%);
              }
              .middle-white {
                width: 16px; /* Middle ring (white) */
                height: 16px;
                background-color: white;
              }
              .inner {
                width: 8px; /* Inner point (white) */
                height: 8px;
                background: linear-gradient(135deg, #4facfe 0%, #8a2be2 100%);
              }

        </style>
      </head>
      <body>
        <div id="map"></div>
        <script>
          // Initialize map centered at first photo or world
          const map = L.map('map').setView([0,0], 2);
          let markerLayer = L.layerGroup().addTo(map);
          const countryPane = map.createPane('photoCountries');
          countryPane.style.zIndex = 350;
          countryPane.style.pointerEvents = 'none';
          const countryRenderer = L.canvas({ pane: 'photoCountries' });
          const countryLayer = L.layerGroup().addTo(map);
          let countryOutlineChunks = [];

          function decodeOutline(encoded) {
            const points = [];
            let index = 0;
            let latitude = 0;
            let longitude = 0;
            function readDelta() {
              let value = 0;
              let shift = 0;
              let byte;
              do {
                byte = encoded.charCodeAt(index++) - 63;
                value |= (byte & 31) << shift;
                shift += 5;
              } while (byte >= 32);
              return value & 1 ? ~(value >> 1) : value >> 1;
            }
            while (index < encoded.length) {
              latitude += readDelta();
              longitude += readDelta();
              points.push([latitude / 10000, longitude / 10000]);
            }
            return points;
          }

          window.setPhotoCountryOutlines = (chunk, first, last) => {
            if (first) countryOutlineChunks = [];
            countryOutlineChunks.push(chunk);
            if (!last) return;
            const countries = JSON.parse(countryOutlineChunks.join(''));
            countryOutlineChunks = [];
            countryLayer.clearLayers();
            for (const polygons of countries) {
              L.polygon(polygons.map((rings) => rings.map(decodeOutline)), {
                renderer: countryRenderer,
                pane: 'photoCountries',
                interactive: false,
                color: '#064AD9',
                weight: 1,
                opacity: 0.55,
                fillOpacity: 0.19,
              }).addTo(countryLayer);
            }
          };

          // 2026-03-18 CartoDB Voyager tiles (more colorful, works on both iOS and Android)
          /* 2026.10.25 CARTO가 2025년부터 키를 요구한다. 키 없이 요청하면 'API KEY REQUIRED'가
             적힌 플레이스홀더 PNG를 HTTP 200으로 돌려줘서 지도 전체가 그 이미지로 덮였다.
             - 파라미터 이름은 api_key가 아니라 key
             - 키를 쓸 때는 서브도메인(a~d) 없이 basemaps.cartocdn.com 단일 호스트
             - 래스터 타일은 zoom 18까지만 허용(19 이상은 403) → maxZoom 19에서 18로 낮춤 by Claude */
          L.tileLayer('https://basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}.png?key=${CARTO_API_KEY ?? ""}', {
            maxZoom: 18,
            attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>'
          }).addTo(map);

          const postViewportBounds = () => {
            const bounds = map.getBounds();
            window.ReactNativeWebView.postMessage(JSON.stringify({
              type: 'viewport_change',
              north: bounds.getNorth(),
              south: bounds.getSouth(),
              east: bounds.getEast(),
              west: bounds.getWest(),
              zoom: map.getZoom()
            }));
          };

          const markers = new Map();
          window.setCoordinates = ({ changed, removed, reset, fit }) => {
            if (reset) {
              markerLayer.clearLayers();
              markers.clear();
            }
            removed.forEach(key => {
              const marker = markers.get(key);
              if (marker) markerLayer.removeLayer(marker);
              markers.delete(key);
            });
            changed.forEach(c => {
              const additionalCount = Math.max(0, Number(c.count ?? 1) - 1);
              const badgeHtml =
                additionalCount > 0
                  ? '<div class="count-badge">+' + additionalCount + '</div>'
                  : "";
              const iconHtml = '<div class="custom-marker">' +
                '<div class="photo-frame">' +
                  '<img src="' + c.markerUri + '">' +
                  badgeHtml +
                '</div>' +
                '<div class="connector-line"></div>' +
                '<div class="target-container">' +
                  '<div class="line horizontal"></div>' +
                  '<div class="line vertical"></div>' +
                  '<div class="circle outer">' +
                    '<div class="circle middle-gradient">' +
                      '<div class="circle middle-white">' +
                      '<div class="circle inner"></div>' +
                    '</div>'+
                    '</div>'+
                  '</div>'+
                '</div>'+
              '</div>';
              const customIcon = L.divIcon({
                html: iconHtml,
                className: 'custom-marker',
                iconSize: [80, 120],
                iconAnchor: [40, 120]
              });
              const existing = markers.get(c.sourceUri);
              if (existing) {
                existing.setLatLng([c.latitude, c.longitude]).setIcon(customIcon);
                return;
              }
              const key = c.sourceUri;
              const marker = L.marker([c.latitude, c.longitude], { icon: customIcon })
                .addTo(markerLayer)
                .on('click', () => {
                  window.ReactNativeWebView.postMessage(JSON.stringify({
                    type: 'marker_click', sourceUri: key,
                  }));
                });
              markers.set(key, marker);
            });

            if (markers.size && fit) {
              const bounds = L.latLngBounds(Array.from(markers.values(), m => m.getLatLng()));
              map.fitBounds(bounds.pad(0.2), {
                maxZoom: 12.4,
              });
            }

            postViewportBounds();
          };
          map.whenReady(() => {
            postViewportBounds();
          });
          map.on('moveend zoomend', () => {
            postViewportBounds();
          });
        </script>
      </body>
      </html>
    `,
    }),
    [],
  );

  // 웹뷰에서 메시지 받기
  const handleMessage = (event: WebViewMessageEvent) => {
    try {
      const data = JSON.parse(event.nativeEvent.data);
      if (data.type === "viewport_change") {
        if (
          Number.isFinite(Number(data.north)) &&
          Number.isFinite(Number(data.south)) &&
          Number.isFinite(Number(data.east)) &&
          Number.isFinite(Number(data.west))
        ) {
          const nextBounds = {
            north: Number(data.north),
            south: Number(data.south),
            east: Number(data.east),
            west: Number(data.west),
          } satisfies NonNullable<ViewportBounds>;
          const nextZoom = Number.isFinite(Number(data.zoom))
            ? Number(data.zoom)
            : lastViewportZoomRef.current;
          const prevBounds = lastViewportBoundsRef.current;
          const prevZoom = lastViewportZoomRef.current;
          const boundsChanged =
            !prevBounds ||
            Math.abs(prevBounds.north - nextBounds.north) > 0.00001 ||
            Math.abs(prevBounds.south - nextBounds.south) > 0.00001 ||
            Math.abs(prevBounds.east - nextBounds.east) > 0.00001 ||
            Math.abs(prevBounds.west - nextBounds.west) > 0.00001;
          const zoomChanged = Math.abs(prevZoom - nextZoom) > 0.01;
          if (boundsChanged) {
            lastViewportBoundsRef.current = nextBounds;
            setViewportBounds(nextBounds);
          }
          if (zoomChanged) {
            lastViewportZoomRef.current = nextZoom;
            setMapZoom(nextZoom);
          }
        }
        return;
      }
      if (data.type === "marker_click") {
        const sourcePhotos = markersByUri.get(data.sourceUri)?.sourcePhotos;
        if (!sourcePhotos) return;
        void recordAnalyticsEvent("Location_Clicked");
        const sourceUris = sourcePhotos
          .map((item: any) => String(item?.sourceUri ?? ""))
          .filter(Boolean);
        const detailMeta = sourcePhotos
          .map((item: any) => ({
            sourceUri: String(item?.sourceUri ?? ""),
            city: item?.city,
            country: item?.country,
            takenAt:
              typeof item?.takenAt === "number" &&
              Number.isFinite(item?.takenAt)
                ? item.takenAt
                : null,
          }))
          /* 2026.11.16 암시적 any 타입 오류 수정(동작 변경 없음) by yen */
          .filter((item: { sourceUri: string }) => item.sourceUri);
        if (sourceUris.length === 0) return;

        setDetailItems(detailMeta);
        setDetailIndex(0);
        setDetailVisible(true);
        setDetailLoading(true);
        setDetailUris([]);

        void (async () => {
          try {
            const resolved = await Promise.all(
              /* 2026.11.16 암시적 any 타입 오류 수정(동작 변경 없음) by yen */
              sourceUris.map((uri: string) => resolveDetailUri(uri)),
            );
            setDetailUris(resolved);
          } catch {
            setDetailUris(sourceUris);
          } finally {
            setDetailLoading(false);
          }
        })();
      }
    } catch (e) {
      console.error("WebView message parse error", e);
    }
  };

  const fmtDateTime = (ms: number | null) => {
    if (!ms) return "";
    const d = new Date(ms);
    if (Number.isNaN(d.getTime())) return "";
    const yyyy = d.getFullYear();
    const MM = `${d.getMonth() + 1}`.padStart(2, "0");
    const DD = `${d.getDate()}`.padStart(2, "0");
    const hh = `${d.getHours()}`.padStart(2, "0");
    const mm = `${d.getMinutes()}`.padStart(2, "0");
    return `${yyyy}/${MM}/${DD} ${hh}:${mm}`;
  };

  const onPressShare = async () => {
    /* 2026.11.27 원본 사진 주소(ph:// / content://)로 공용 공유 함수 호출 — Android의 file:// 접두 오류 수정,
       캐시 복사본을 공유해 두 플랫폼 동일하게 동작 by yen */
    const uri =
      detailItems[detailIndex]?.sourceUri || detailUris[detailIndex] || "";
    if (!uri) return;
    try {
      await sharePhoto({
        uri,
        message: t("sharePhotoMessagePrefix"),
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "";
      if (msg !== "User did not share") {
        Alert.alert(t("errorTitle"), t("shareFailedMessage"));
      }
    }
  };

  const detailAssetId = imageByUri.get(
    detailItems[detailIndex]?.sourceUri ?? "",
  )?.assetId;
  const onPressDelete = detailAssetId
    ? () => onDeletePhoto(detailAssetId, () => setDetailVisible(false))
    : undefined;

  const resetMapViewportState = useCallback(() => {
    setViewportBounds(null);
    setMapZoom(0);
    lastViewportBoundsRef.current = null;
    lastViewportZoomRef.current = 0;
  }, []);

  const performOpenMap = useCallback(() => {
    setThumbnailLoading(false);
    setCoordinatesReady(false);
    setWebViewLoaded(false);
    setDetailVisible(false);
    setDetailLoading(false);
    setDetailUris([]);
    setDetailIndex(0);
    setDetailItems([]);
    resetMapViewportState();
    hasAutoFitMapRef.current = false;
    setVisible(true);
  }, [resetMapViewportState]);

  const openMap = async () => {
    const shouldOpen = onOpenRequest ? await onOpenRequest() : true;
    if (!shouldOpen) return;
    performOpenMap();
  };

  useEffect(() => {
    if (!openToken) return;
    performOpenMap();
  }, [openToken, performOpenMap]);

  useEffect(() => {
    return () => {
      slideshowRunTokenRef.current += 1;
      clearSlideshowTimer();
    };
  }, [clearSlideshowTimer]);

  return (
    <View style={{ paddingHorizontal: 3, marginHorizontal: -3 }}>
      <TouchableOpacity
        style={styles.mapButtonBg}
        hitSlop={3}
        onPress={() => void openMap()}
        activeOpacity={0.8}
        accessibilityRole="button"
        accessibilityLabel={t("map")}
      >
        <IconMapPin width={18} height={18} />
      </TouchableOpacity>
      <Modal visible={visible} animationType="slide">
        <View style={styles.container}>
          {preparingLocations ? (
            <View style={styles.mapStatusOverlay}>
              <ActivityIndicator size="large" color="#6366F1" />
              <Text style={styles.mapStatusText}>
                {preparingMessage ?? t("preparingMapLocations")}
              </Text>
            </View>
          ) : !coordinatesReady ? (
            <View style={styles.mapStatusOverlay}>
              <ActivityIndicator size="large" color="#6366F1" />
              <Text style={styles.mapStatusText}>
                {t("loadingMapLocations")}
              </Text>
            </View>
          ) : coordinates.length === 0 ? (
            <View style={styles.mapStatusOverlay}>
              <Text style={styles.mapStatusText}>{t("noGeotaggedPhotos")}</Text>
            </View>
          ) : (
            <WebView
              ref={webViewRef}
              originWhitelist={["*"]}
              source={mapSource}
              style={styles.webview}
              onMessage={handleMessage}
              onLoadStart={() => {
                sentMarkers.current = null;
                hasAutoFitMapRef.current = false;
                setWebViewLoaded(false);
              }}
              onLoad={() => setWebViewLoaded(true)}
            />
          )}
          {thumbnailLoading && coordinatesReady && coordinates.length > 0 ? (
            <View style={styles.mapThumbnailOverlay} pointerEvents="auto">
              <View style={styles.mapThumbnailBox}>
                <ActivityIndicator size="small" color="#6366F1" />
                <Text style={styles.mapThumbnailText}>
                  {t("loadingMapThumbnails")}
                </Text>
              </View>
            </View>
          ) : null}
          <View style={styles.closeButton}>
            <TouchableOpacity
              accessibilityLabel={t("filterClose")}
              accessibilityRole="button"
              hitSlop={3}
              onPress={() => {
                slideshowRunTokenRef.current += 1;
                clearSlideshowTimer();
                setSlideshowOn(false);
                setVisible(false);
              }}
              style={{
                width: 44,
                height: 44,
                borderRadius: 14,
                backgroundColor: "#FFFFFF",
                alignItems: "center",
                justifyContent: "center",
                shadowColor: "#000",
                shadowOpacity: 0.12,
                shadowRadius: 16,
                shadowOffset: { width: 0, height: 8 },
                elevation: 6,
              }}
            >
              <Text
                style={{
                  color: "#374151",
                  fontSize: 16,
                  fontWeight: "bold",
                }}
              >
                X
              </Text>
            </TouchableOpacity>
          </View>

          {detailVisible && detailLoading ? (
            <View style={styles.detailLoadingOverlay} pointerEvents="auto">
              <View style={styles.detailLoadingCard}>
                <ActivityIndicator size="large" color="#6366F1" />
                <Text style={styles.detailLoadingText}>
                  {t("preparingPhoto")}
                </Text>
              </View>
            </View>
          ) : null}
          {/* 2026.11.30 슬라이드쇼 첫 장 미리 디코딩용(보이지 않음) by yen */}
          {slideshowWarmupElement}
          <PhotoDetailViewer
            visible={detailVisible && !detailLoading && detailUris.length > 0}
            images={detailUris.map((uri) => ({ uri }))}
            imageIndex={Math.min(
              detailIndex,
              Math.max(detailUris.length - 1, 0),
            )}
            onImageIndexChange={(index) => {
              const safeIndex = Math.max(
                0,
                Math.min(index, detailUris.length - 1),
              );
              setDetailIndex(safeIndex);
            }}
            onRequestClose={() => {
              slideshowRunTokenRef.current += 1;
              clearSlideshowTimer();
              setSlideshowOn(false);
              setDetailVisible(false);
            }}
            primaryButtonMode={slideshowOn ? "pause" : "play"}
            onPressPrimary={
              slideshowOn ? pauseDetailSlideshow : startDetailSlideshow
            }
            /* 2026.11.30 홈 슬라이드쇼와 동일하게: 재생 중에는 일시정지 버튼을 숨기고 닫기(✕)는 항상 표시 —
               닫기를 누르면 슬라이드쇼를 멈추고 지도로 돌아감(onRequestClose) by yen */
            showPrimaryButton={!slideshowOn}
            showCloseButton
            /* 2026.11.30 홈과 같은 깜박임 없는 슬라이드쇼 화면 사용 by yen */
            slideshow={slideshowOn}
            /* 2026.11.27 홈 사진 보기와 같은 배경색(기본값 rgba(0,0,0,0.98))으로 변경 — 투명이라 뒤의 지도가 비쳐 보였음.
               overFullScreen은 유지해 닫을 때 지도가 다시 로드되지 않도록 함 by yen */
            backgroundColor="rgba(0,0,0,0.98)"
            animationType="fade"
            presentationStyle="overFullScreen"
            dateText={fmtDateTime(detailItems[detailIndex]?.takenAt ?? null)}
            locationText={[
              detailItems[detailIndex]?.city,
              detailItems[detailIndex]?.country,
            ]
              .filter(Boolean)
              .join(", ")}
            onPressShare={onPressShare}
            onPressDelete={onPressDelete}
          />
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  webview: {
    width: Dimensions.get("window").width,
    height: Dimensions.get("window").height,
  },
  closeButton: {
    padding: 3,
    margin: -3,
    backgroundColor: "transparent",
    position: "absolute",
    top: "5%",
    right: "4%",
    zIndex: 10,
  },
  /* Map button 변경에 따른 CSS 추가 2026.03.18 by June */
  mapButtonBg: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: "#FFFFFF",
    alignItems: "center",
    justifyContent: "center",
    shadowColor: "#000",
    shadowOpacity: 0.1,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 8 },
  },
  detailLoadingOverlay: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 20,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "transparent",
  },
  detailLoadingCard: {
    minWidth: 220,
    paddingHorizontal: 22,
    paddingVertical: 18,
    borderRadius: 20,
    backgroundColor: "rgba(255,255,255,0.96)",
    alignItems: "center",
    justifyContent: "center",
    gap: 12,
    shadowColor: "#000",
    shadowOpacity: 0.16,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 8 },
    elevation: 10,
  },
  detailLoadingText: {
    color: "#1F2937",
    fontSize: 15,
    fontWeight: "700",
  },
  mapStatusOverlay: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#F8FAFC",
    gap: 12,
  },
  mapStatusText: {
    color: "#374151",
    fontSize: 15,
    fontWeight: "600",
  },
  mapThumbnailOverlay: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 8,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(15,23,42,0.18)",
  },
  mapThumbnailBox: {
    minWidth: 220,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
    borderRadius: 16,
    backgroundColor: "rgba(255,255,255,0.96)",
    paddingHorizontal: 16,
    paddingVertical: 12,
    shadowColor: "#000",
    shadowOpacity: 0.12,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
    elevation: 4,
  },
  mapThumbnailText: {
    color: "#374151",
    fontSize: 13,
    fontWeight: "600",
  },
});
