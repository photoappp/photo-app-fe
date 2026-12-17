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
/* 2026.12.16 지도 묶음 표시를 화면 기준 격자(이동/확대할 때마다 다시 나뉘어 사진이 사라지거나 다른 나라 사진 밑에
   숨던 문제)에서 Leaflet.markercluster의 거리 기반 묶음으로 변경 — 축소하면 가까운 사진끼리 하나로 묶이고(묶음 중심에 표시),
   확대하면 나뉘며, 상세 줌부터는 거의 같은 위치의 사진만 묶여 사진이 계속 보임 by yen */
const MAP_CLUSTER_RADIUS_PX = 72;
const MAP_CLUSTER_DETAIL_ZOOM = 15;
const MAP_CLUSTER_DETAIL_RADIUS_PX = 20;
/* 2026.12.16 화면에 보이는 묶음 대표 사진 중 썸네일을 한 번에 요청하는 최대 개수(화면 중앙부터) by yen */
const MAP_MARKER_THUMBNAIL_REQUEST_MAX = 24;
// Keep each WebView script evaluation bounded even when photos span the globe.
const COUNTRY_OUTLINE_CHUNK_SIZE = 100_000;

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
    Array<{
      sourceUri: string;
      city?: string;
      country?: string;
      takenAt?: number | null;
    }>
  >([]);
  // 2026-03-18 get proper coordinates by yen
  const [coordinates, setCoordinates] = useState<any[]>([]); // store base64 coords
  /* 2026.05.28 지도 좌표 로딩과 마커 썸네일 변환 상태를 분리해 썸네일 준비 중 안내가 누락되지 않도록 추가 by June */
  const [thumbnailLoading, setThumbnailLoading] = useState(false);
  const [coordinatesReady, setCoordinatesReady] = useState(false);
  /* 2026.12.16 지도(WebView)가 보내 준 '화면에 보이는 묶음 대표 사진 중 썸네일이 없는 것' 목록 — 이것만 썸네일 생성 by yen */
  const [thumbnailRequest, setThumbnailRequest] = useState<string[]>([]);
  const [webViewLoaded, setWebViewLoaded] = useState(false);
  /* 2026.04.15 동일 이미지 입력에서 좌표 재계산/재설정 루프를 막기 위해 마지막 처리 시그니처를 저장 by June */
  const lastImagesSigRef = useRef<string>("");
  /* 2026.05.26 sourceUri별로 변환된 markerUri를 캐싱해 모달 재오픈/리렌더 시 재인코딩 비용을 제거 by yen */
  const markerCacheRef = useRef<Map<string, string>>(new Map());
  const viewportRequestTokenRef = useRef(0);
  const webViewRef = useRef<WebView | null>(null);
  const hasAutoFitMapRef = useRef(false);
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

  const isFallbackMarker = (markerUri: string | undefined) =>
    !markerUri || markerUri === FALLBACK_MARKER_URI;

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

  /* 2026.12.16 화면 기준 격자 묶음(effectiveBounds/displayMarkers/thumbnailCandidates)과 대표 사진 선택 함수 제거 —
     묶음과 대표 사진(가장 최근 사진) 선택은 지도 안의 markercluster가 처리 by yen */

  const imageByUri = useMemo(
    () => new Map(images.map((img) => [String(img.uri ?? ""), img])),
    [images],
  );

  const updateCoordinatesIfChanged = (next: any[]) => {
    setCoordinates((prev) => {
      const prevByUri = new Map(prev.map((coord) => [coord.sourceUri, coord]));
      /* 2026.05.28 지도 재진입 시 placeholder 선표시가 이미 완성된 썸네일을 덮어쓰지 않도록 기존 markerUri를 보존 by June */
      const merged = next.map((coord) => {
        const prevCoord = prevByUri.get(coord.sourceUri);
        const nextThumbnailUri =
          coord.thumbnailUri ?? prevCoord?.thumbnailUri ?? null;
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
      const prevSig = JSON.stringify(prev);
      const nextSig = JSON.stringify(merged);
      if (prevSig === nextSig) return prev;
      return merged;
    });
  };

  /* 2026.04.15 이미지 값 기준 시그니처를 만들어 부모 리렌더 시 불필요한 좌표 로딩을 건너뛰기 위해 추가 by June */
  const imagesSignature = useMemo(() => {
    return images
      .map((img) => {
        const lat = img.location ? Number(img.location.latitude) : "";
        const lng = img.location ? Number(img.location.longitude) : "";
        return `${img.uri}|${lat}|${lng}|${img.countryCode ?? ""}`;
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
            const existingCoord = coordinates.find(
              (coord) => coord.sourceUri === sourceUri,
            );
            const existingThumbnailUri =
              existingCoord?.thumbnailUri ??
              markerCacheRef.current.get(sourceUri) ??
              null;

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
  }, [visible, imagesSignature, images]);

  /* 2026.12.16 지도가 요청한 '화면에 보이는 묶음 대표 사진'의 썸네일만 생성해 지도에 바로 반영.
     예전에는 화면 기준 격자로 고른 후보를 썸네일로 만들었는데, 이제 묶음은 지도 안에서 정해지므로
     지도에서 받은 목록(thumbnailRequest)을 그대로 처리 by yen */
  useEffect(() => {
    if (!visible || !coordinatesReady || thumbnailRequest.length === 0) return;

    let cancelled = false;
    const runToken = viewportRequestTokenRef.current + 1;
    viewportRequestTokenRef.current = runToken;
    const isCurrent = () =>
      !cancelled && runToken === viewportRequestTokenRef.current;

    const loadVisibleThumbnails = async () => {
      setThumbnailLoading(true);
      try {
        for (
          let start = 0;
          start < thumbnailRequest.length;
          start += MAP_MARKER_THUMBNAIL_BATCH_SIZE
        ) {
          if (!isCurrent()) return;
          const batch = thumbnailRequest.slice(
            start,
            start + MAP_MARKER_THUMBNAIL_BATCH_SIZE,
          );
          const settled = await Promise.allSettled(
            batch.map(async (sourceUri) => {
              const img = imageByUri.get(sourceUri);
              if (!img) return null;
              return [sourceUri, await resolveMarkerThumbnailUri(img)] as const;
            }),
          );
          if (!isCurrent()) return;

          /* 썸네일을 만들지 못한 사진은 기본 점 그대로 둠(같은 사진을 계속 다시 요청하지 않도록 지도에는 결과를 모두 전달) */
          const entries = settled.flatMap((result) =>
            result.status === "fulfilled" && result.value
              ? [result.value]
              : [],
          );
          if (entries.length > 0 && webViewRef.current) {
            webViewRef.current.injectJavaScript(`
              window.updateMarkerThumbnails?.(JSON.parse(${JSON.stringify(
                JSON.stringify(entries),
              )}));
              true;
            `);
          }
        }
      } finally {
        if (isCurrent()) setThumbnailLoading(false);
      }
    };

    void loadVisibleThumbnails();

    return () => {
      cancelled = true;
    };
  }, [coordinatesReady, imageByUri, thumbnailRequest, visible]);

  /* 2026.12.16 지도에 보낼 사진 목록 — 썸네일 변경은 updateMarkerThumbnails로 따로 보내므로 사진 목록이 바뀔 때만 다시 전송
     (예전에는 이동/확대할 때마다 마커 전체를 지우고 다시 그려 깜박였음) by yen */
  const mapPhotosSignature = useMemo(
    () =>
      coordinates
        .map(
          (c) =>
            `${c.sourceUri}|${c.latitude}|${c.longitude}|${c.takenAt ?? ""}|${c.city ?? ""}|${c.country ?? ""}`,
        )
        .join("||"),
    [coordinates],
  );
  const coordinatesRef = useRef(coordinates);
  coordinatesRef.current = coordinates;

  useEffect(() => {
    if (!visible || !coordinatesReady || !webViewRef.current || !webViewLoaded)
      return;
    const photos = coordinatesRef.current.map((c) => ({
      sourceUri: c.sourceUri,
      latitude: c.latitude,
      longitude: c.longitude,
      city: c.city,
      country: c.country,
      takenAt: c.takenAt ?? null,
      /* 이미 만든 썸네일은 바로 표시, 없으면 null(지도에서 기본 점으로 표시 후 보이면 요청) */
      markerUri: markerCacheRef.current.get(c.sourceUri) ?? null,
    }));
    const shouldFit = hasAutoFitMapRef.current ? "false" : "true";
    webViewRef.current.injectJavaScript(`
      window.setPhotoMarkers?.(JSON.parse(${JSON.stringify(
        JSON.stringify(photos),
      )}), ${shouldFit});
      true;
    `);
    if (!hasAutoFitMapRef.current && photos.length > 0) {
      hasAutoFitMapRef.current = true;
    }
  }, [mapPhotosSignature, coordinatesReady, visible, webViewLoaded]);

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

  const html = `
      <!DOCTYPE html>
      <html>
      <head>
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css"/>
        <script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
        <!-- 2026.12.16 거리 기반 사진 묶음 — Leaflet.markercluster by yen -->
        <link rel="stylesheet" href="https://unpkg.com/leaflet.markercluster@1.5.3/dist/MarkerCluster.css"/>
        <script src="https://unpkg.com/leaflet.markercluster@1.5.3/dist/leaflet.markercluster.js"></script>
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

          /* 2026.12.16 화면 기준 격자 대신 거리 기반 묶음(Leaflet.markercluster) — 사진마다 마커 하나를 두고
             묶음은 화면 거리로 계산(축소하면 묶이고 확대하면 나뉨, 이동해도 묶음이 바뀌지 않음).
             묶음은 가장 최근 사진 썸네일 + '+N' 배지로 묶음 중심에 표시, 누르면 묶음의 사진을 최신순으로 엶(기존 동작 유지).
             마커는 사진 목록이 바뀔 때만 추가/삭제하고 썸네일은 아이콘만 교체해 깜박임 제거 by yen */
          const FALLBACK_MARKER_URI = ${JSON.stringify(FALLBACK_MARKER_URI)};
          const markersByUri = new Map();

          function takenValue(photo) {
            const value = Number(photo && photo.takenAt);
            return Number.isFinite(value) ? value : -Infinity;
          }
          function hasThumbnail(photo) {
            return !!(photo && photo.markerUri);
          }
          /* 대표 사진: 가장 최근에 찍은 사진, 같으면 썸네일 있는 사진, 그다음 주소 순(항상 같은 결과) */
          function isNewer(candidate, current) {
            if (!current) return true;
            const a = takenValue(candidate);
            const b = takenValue(current);
            if (a !== b) return a > b;
            if (hasThumbnail(candidate) !== hasThumbnail(current)) return hasThumbnail(candidate);
            return String(candidate.sourceUri) > String(current.sourceUri);
          }
          function newestMarker(markers) {
            let best = null;
            for (const marker of markers) {
              if (!best || isNewer(marker.options.photo, best.options.photo)) best = marker;
            }
            return best;
          }
          function photoIcon(markerUri, count) {
            const additionalCount = Math.max(0, count - 1);
            const badgeHtml = additionalCount > 0
              ? '<div class="count-badge">+' + additionalCount + '</div>'
              : '';
            const iconHtml = '<div class="custom-marker">' +
              '<div class="photo-frame">' +
                '<img src="' + (markerUri || FALLBACK_MARKER_URI) + '">' +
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
            return L.divIcon({
              html: iconHtml,
              className: 'custom-marker',
              iconSize: [80, 120],
              iconAnchor: [40, 120]
            });
          }
          function postPhotos(markers) {
            const sorted = markers.slice().sort((left, right) => {
              const a = left.options.photo;
              const b = right.options.photo;
              if (takenValue(a) !== takenValue(b)) return takenValue(b) - takenValue(a);
              return String(a.sourceUri).localeCompare(String(b.sourceUri));
            });
            const first = sorted[0].options.photo;
            window.ReactNativeWebView.postMessage(JSON.stringify({
              type: 'marker_click',
              sourceUri: first.sourceUri,
              city: first.city,
              country: first.country,
              takenAt: first.takenAt ?? null,
              sourcePhotos: sorted.map((marker) => {
                const photo = marker.options.photo;
                return {
                  sourceUri: photo.sourceUri,
                  city: photo.city,
                  country: photo.country,
                  takenAt: photo.takenAt ?? null,
                };
              }),
            }));
          }

          const clusterLayer = L.markerClusterGroup({
            maxClusterRadius: (zoom) =>
              zoom >= ${MAP_CLUSTER_DETAIL_ZOOM}
                ? ${MAP_CLUSTER_DETAIL_RADIUS_PX}
                : ${MAP_CLUSTER_RADIUS_PX},
            showCoverageOnHover: false,
            zoomToBoundsOnClick: false,
            spiderfyOnMaxZoom: false,
            chunkedLoading: true,
            iconCreateFunction: (cluster) => {
              const markers = cluster.getAllChildMarkers();
              const representative = newestMarker(markers);
              return photoIcon(representative.options.photo.markerUri, markers.length);
            },
          });
          clusterLayer.on('clusterclick', (event) => {
            postPhotos(event.layer.getAllChildMarkers());
          });
          map.addLayer(clusterLayer);

          /* 화면에 보이는 마커/묶음의 대표 사진 중 썸네일이 없는 것을 화면 중앙부터 앱에 요청 */
          /* 요청할 때마다 화면 기준으로 다시 고름 — 앱은 새 요청이 오면 이전 요청을 멈추고, 이미 만든 썸네일은 캐시로 바로 돌려줌 */
          let thumbnailTimer = null;
          function requestVisibleThumbnails() {
            const visibleParents = new Set();
            const candidates = [];
            markersByUri.forEach((marker) => {
              const parent = clusterLayer.getVisibleParent(marker);
              if (!parent || visibleParents.has(parent)) return;
              visibleParents.add(parent);
              const representative = parent.getAllChildMarkers
                ? newestMarker(parent.getAllChildMarkers())
                : marker;
              const photo = representative.options.photo;
              if (hasThumbnail(photo)) return;
              candidates.push({
                sourceUri: photo.sourceUri,
                distance: map.latLngToContainerPoint(parent.getLatLng())
                  .distanceTo(map.latLngToContainerPoint(map.getCenter())),
              });
            });
            if (candidates.length === 0) return;
            const sourceUris = candidates
              .sort((left, right) => left.distance - right.distance)
              .slice(0, ${MAP_MARKER_THUMBNAIL_REQUEST_MAX})
              .map((candidate) => candidate.sourceUri);
            window.ReactNativeWebView.postMessage(JSON.stringify({
              type: 'thumbnail_request',
              sourceUris,
            }));
          }
          function scheduleThumbnailRequest() {
            if (thumbnailTimer) clearTimeout(thumbnailTimer);
            thumbnailTimer = setTimeout(requestVisibleThumbnails, 250);
          }

          window.setPhotoMarkers = (photos, shouldFit) => {
            const nextUris = new Set();
            const toAdd = [];
            const toRemove = [];
            const changed = [];
            photos.forEach((photo) => {
              nextUris.add(photo.sourceUri);
              const existing = markersByUri.get(photo.sourceUri);
              if (existing) {
                const position = existing.getLatLng();
                if (position.lat === photo.latitude && position.lng === photo.longitude) {
                  const markerUri = photo.markerUri || existing.options.photo.markerUri || null;
                  existing.options.photo = Object.assign({}, photo, { markerUri });
                  changed.push(existing);
                  return;
                }
                toRemove.push(existing);
              }
              const marker = L.marker([photo.latitude, photo.longitude], {
                icon: photoIcon(photo.markerUri, 1),
              });
              marker.options.photo = photo;
              marker.on('click', () => postPhotos([marker]));
              markersByUri.set(photo.sourceUri, marker);
              toAdd.push(marker);
            });
            markersByUri.forEach((marker, uri) => {
              if (!nextUris.has(uri)) {
                toRemove.push(marker);
                markersByUri.delete(uri);
              }
            });
            if (toRemove.length > 0) clusterLayer.removeLayers(toRemove);
            if (toAdd.length > 0) clusterLayer.addLayers(toAdd);
            if (changed.length > 0) clusterLayer.refreshClusters(changed);

            if (shouldFit && markersByUri.size > 0) {
              map.fitBounds(clusterLayer.getBounds().pad(0.2), {
                maxZoom: 12.4,
              });
            }
            scheduleThumbnailRequest();
          };

          /* 앱에서 만든 썸네일을 받아 아이콘만 교체(묶음 아이콘도 다시 그림) */
          window.updateMarkerThumbnails = (entries) => {
            const changed = [];
            entries.forEach(([sourceUri, markerUri]) => {
              const marker = markersByUri.get(sourceUri);
              if (!marker || marker.options.photo.markerUri === markerUri) return;
              /* 썸네일을 만들지 못한 사진(기본 점)은 다시 요청하지 않도록 표시만 남김 */
              marker.options.photo.markerUri = markerUri;
              marker.setIcon(photoIcon(markerUri, 1));
              changed.push(marker);
            });
            if (changed.length > 0) clusterLayer.refreshClusters(changed);
          };

          map.on('moveend', scheduleThumbnailRequest);
          clusterLayer.on('animationend', scheduleThumbnailRequest);
        </script>
      </body>
      </html>
    `;

  // 웹뷰에서 메시지 받기
  const handleMessage = (event: WebViewMessageEvent) => {
    try {
      const data = JSON.parse(event.nativeEvent.data);
      /* 2026.12.16 지도 이동/확대 정보(viewport_change) 대신, 지도가 화면에 보이는 묶음 대표 사진 중
         썸네일이 필요한 목록을 보내면 그것만 생성 by yen */
      if (data.type === "thumbnail_request") {
        const sourceUris = Array.isArray(data.sourceUris)
          ? data.sourceUris
              .map((uri: unknown) => String(uri ?? ""))
              .filter(Boolean)
          : [];
        if (sourceUris.length > 0) setThumbnailRequest(sourceUris);
        return;
      }
      if (data.type === "marker_click") {
        void recordAnalyticsEvent("Location_Clicked");
        const sourcePhotos = Array.isArray(data.sourcePhotos)
          ? data.sourcePhotos
          : [
              {
                sourceUri: String(data.sourceUri ?? ""),
                city: data.city,
                country: data.country,
                takenAt:
                  typeof data.takenAt === "number" &&
                  Number.isFinite(data.takenAt)
                    ? data.takenAt
                    : null,
              },
            ];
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

  /* 2026.12.16 지도 화면 범위/줌 상태 제거 — 지도를 열 때는 이전 썸네일 요청만 비움 by yen */
  const resetMapViewportState = () => {
    setThumbnailRequest([]);
  };

  const performOpenMap = () => {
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
  };

  const openMap = async () => {
    const shouldOpen = onOpenRequest ? await onOpenRequest() : true;
    if (!shouldOpen) return;
    performOpenMap();
  };

  useEffect(() => {
    if (!openToken) return;
    performOpenMap();
  }, [openToken]);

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
              source={{ html }}
              style={styles.webview}
              onMessage={handleMessage}
              onLoadEnd={() => setWebViewLoaded(true)}
            />
          )}
          {thumbnailLoading && coordinatesReady && coordinates.length > 0 ? (
            /* 2026.12.16 썸네일은 지도를 움직일 때마다 화면에 보이는 묶음만 불러오므로, 불러오는 동안에도
               지도 이동/확대가 막히지 않게 터치를 통과시키고 화면을 어둡게 하지 않음 by yen */
            <View style={styles.mapThumbnailOverlay} pointerEvents="none">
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
  /* 2026.12.16 썸네일 불러오는 중 안내를 화면 아래쪽 작은 상자로 — 지도를 가리거나 어둡게 하지 않음 by yen */
  mapThumbnailOverlay: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 8,
    alignItems: "center",
    justifyContent: "flex-end",
    paddingBottom: 48,
    backgroundColor: "transparent",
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
