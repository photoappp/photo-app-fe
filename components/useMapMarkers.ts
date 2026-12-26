import { useCallback, useMemo, useState, useEffect, useRef } from "react";
import type { WebView } from "react-native-webview";
import * as MediaLibrary from "expo-media-library";
import type { Photo } from "@/types/Photo";
import { getAssetIdFromPhUri } from "@/lib/photoAssetId";
/* 2026.12.18 화면 기준 격자(getMapBounds/buildMapMarkers/pickMapThumbnails) 대신 거리 기반 묶음
   (Leaflet.markercluster, mapWebView 안에서 계산)으로 변경 — 앱은 사진 목록과 썸네일만 전달 by yen */
import {
  FALLBACK_MARKER_URI,
  buildMapPhotos,
  MarkerThumbnailCache,
  diffMapPhotos,
  patchMarkerThumbnails,
  type MapPhoto,
} from "@/lib/geo/photoMarkers";
/* 2026.05.26 마커 썸네일을 WebView에 임베드하기 위해 사진을 작은 크기로 리사이즈 + base64 인코딩하는 모듈 by yen */
import { manipulateAsync, SaveFormat } from "expo-image-manipulator";
import { lookupCountryCode } from "@/lib/geo/countryLookup";
const MAP_MARKER_THUMBNAIL_BATCH_SIZE = 8;
const MAP_MARKER_THUMBNAIL_WIDTH = 96;
// Keep each WebView script evaluation bounded even when photos span the globe.
const COUNTRY_OUTLINE_CHUNK_SIZE = 100_000;

export function useMapMarkers(
  images: Photo[],
  visible: boolean,
  preparingLocations: boolean,
) {
  // 2026-03-18 get proper coordinates by yen
  const [coordinates, setCoordinates] = useState<any[]>([]);
  /* 2026.05.28 지도 좌표 로딩과 마커 썸네일 변환 상태를 분리해 썸네일 준비 중 안내가 누락되지 않도록 추가 by June */
  const [thumbnailLoading, setThumbnailLoading] = useState(false);
  const [coordinatesReady, setCoordinatesReady] = useState(false);
  /* 2026.12.18 화면 범위/줌 상태 대신 지도가 요청한(화면에 보이는 묶음 대표) 사진 주소 목록 by yen */
  const [thumbnailRequest, setThumbnailRequest] = useState<string[]>([]);
  const [webViewLoaded, setWebViewLoaded] = useState(false);
  // Home replaces the photo array on every map query and deletion.
  const lastImages = useRef<Photo[] | null>(null);
  /* 2026.05.26 sourceUri별로 변환된 markerUri를 캐싱해 모달 재오픈/리렌더 시 재인코딩 비용을 제거 by yen */
  const markerCacheRef = useRef(new MarkerThumbnailCache());
  const viewportRequestTokenRef = useRef(0);
  const webViewRef = useRef<WebView | null>(null);
  const hasAutoFitMapRef = useRef(false);
  const imageByUri = useMemo(() => {
    const index = new Map<string, Photo>();
    for (const img of images) index.set(String(img.uri ?? ""), img);
    return index;
  }, [images]);

  /* 2026.12.18 마커를 누르면 지도는 사진 주소만 보내므로 날짜·도시 등은 좌표 목록에서 찾음 by yen */
  const { coordinateByUri, highlightedCountryCodes } = useMemo(() => {
    const coordinateByUri = new Map<string, (typeof coordinates)[number]>();
    const codes = new Set<string>();
    for (const coord of coordinates) {
      coordinateByUri.set(String(coord.sourceUri), coord);
      if (coord.countryCode && coord.countryCode !== "XX")
        codes.add(coord.countryCode);
    }
    return {
      coordinateByUri,
      highlightedCountryCodes: [...codes].sort().join(","),
    };
  }, [coordinates]);
  /* 썸네일이 생길 때마다 진행 중인 썸네일 생성이 다시 시작되지 않도록 최신 목록은 ref로 읽음 */
  const sentMarkers = useRef<Map<string, MapPhoto> | null>(null);
  const updateCoordinatesIfChanged = useCallback((merged: any[]) => {
    setCoordinates((prev) => {
      if (
        prev.length === merged.length &&
        merged.every((item, i) => {
          const old = prev[i];
          return (
            item.sourceUri === old.sourceUri &&
            item.latitude === old.latitude &&
            item.longitude === old.longitude &&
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

      return markerUri;
    } catch {
      return FALLBACK_MARKER_URI;
    }
  };

  useEffect(() => {
    /* 2026.05.26 모달이 열릴 때까지 비용이 큰 썸네일 인코딩을 지연시켜 초기 렌더 비용을 제거 by yen */
    if (!visible || preparingLocations) return;
    if (lastImages.current === images) {
      setCoordinatesReady(true);
      setThumbnailLoading(false);
      return;
    }

    let cancelled = false;

    const loadCoordinates = async () => {
      setThumbnailLoading(false);
      setCoordinatesReady(false);
      try {
        /* 2026.05.28 좌표는 썸네일 변환을 기다리지 않고 placeholder로 먼저 세팅해 지도 마커를 안정적으로 선표시 by June */
        const baseCoordinates = [];
        for (const img of images) {
          if (!img.location) continue;
          const latitude = Number(img.location.latitude);
          const longitude = Number(img.location.longitude);
          if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
            continue;
          }
          const sourceUri = String(img.uri ?? "");
          baseCoordinates.push({
            sourceUri,
            latitude,
            longitude,
            city: img.city,
            country: img.country,
            countryCode:
              img.countryCode || lookupCountryCode(latitude, longitude),
            takenAt: img.takenAt ?? null,
          });
        }

        if (cancelled) return;

        lastImages.current = images;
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
  }, [visible, preparingLocations, images, updateCoordinatesIfChanged]);

  useEffect(() => {
    /* 2026.12.18 지도가 요청한 사진(화면에 보이는 묶음 대표, 화면 중앙부터)의 썸네일만 생성 by yen */
    if (
      !visible ||
      !coordinatesReady ||
      !webViewLoaded ||
      thumbnailRequest.length === 0
    ) {
      setThumbnailLoading(false);
      return;
    }

    let cancelled = false;
    // The WebView already coalesces viewport changes before requesting photos.

    const runToken = viewportRequestTokenRef.current + 1;
    viewportRequestTokenRef.current = runToken;

    const targetMarkers = thumbnailRequest
      .filter(
        (sourceUri) =>
          coordinateByUri.has(sourceUri) &&
          !sentMarkers.current?.get(sourceUri)?.markerUri,
      )
      .map((sourceUri) => ({ sourceUri }));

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
          if (cancelled || runToken !== viewportRequestTokenRef.current) return;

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

          if (cancelled || runToken !== viewportRequestTokenRef.current) return;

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

          const sent = sentMarkers.current;
          const webView = webViewRef.current;
          if (!sent || !webView) return;
          const changed = patchMarkerThumbnails(sent, resolved);
          if (!changed.length) continue;
          const cache = markerCacheRef.current;
          for (const photo of changed) {
            if (!photo.markerUri || photo.markerUri === FALLBACK_MARKER_URI)
              continue;
            cache.set(photo.sourceUri, photo.markerUri);
          }
          const payload = JSON.stringify({
            changed,
            removed: [],
            reset: false,
            fit: false,
          });
          webView.injectJavaScript(`window.setCoordinates(${payload}); true;`);
        }
      } finally {
        if (!cancelled && runToken === viewportRequestTokenRef.current) {
          setThumbnailLoading(false);
        }
      }
    };

    void loadVisibleThumbnails();

    return () => {
      cancelled = true;
    };
  }, [
    coordinateByUri,
    coordinatesReady,
    imageByUri,
    thumbnailRequest,
    visible,
    webViewLoaded,
  ]);

  /* 2026.12.18 사진마다 마커 하나 — 묶음은 지도(markercluster)가 계산하고, 앱은 바뀐 사진/빠진 사진만 전달 by yen */
  useEffect(() => {
    const webView = webViewRef.current;
    if (!visible || !coordinatesReady || !webView || !webViewLoaded) {
      sentMarkers.current = null;
      return;
    }
    const previous = sentMarkers.current;
    const mapPhotos = buildMapPhotos(
      coordinates,
      previous,
      markerCacheRef.current,
    );
    const { changed, removed } = diffMapPhotos(previous, mapPhotos);
    for (const uri of removed) markerCacheRef.current.delete(uri);
    if (previous && !changed.length && !removed.length) return;
    const fit = !hasAutoFitMapRef.current && mapPhotos.size > 0;
    const payload = JSON.stringify({ changed, removed, reset: !previous, fit });
    webView.injectJavaScript(`window.setCoordinates(${payload}); true;`);
    sentMarkers.current = mapPhotos;
    if (fit) hasAutoFitMapRef.current = true;
  }, [coordinatesReady, coordinates, visible, webViewLoaded]);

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

  const beginMap = useCallback(() => {
    setThumbnailLoading(false);
    setCoordinatesReady(false);
    setWebViewLoaded(false);
    setThumbnailRequest([]);
    hasAutoFitMapRef.current = false;
  }, []);
  const endMap = () => {
    viewportRequestTokenRef.current++;
    setThumbnailLoading(false);
    setThumbnailRequest([]);
  };
  const onLoadStart = () => {
    sentMarkers.current = null;
    hasAutoFitMapRef.current = false;
    setWebViewLoaded(false);
  };
  const onLoad = () => setWebViewLoaded(true);
  return {
    imageByUri,
    coordinateByUri,
    coordinatesReady,
    coordinates,
    thumbnailLoading,
    webViewRef,
    beginMap,
    endMap,
    onLoadStart,
    onLoad,
    setThumbnailRequest,
  };
}
