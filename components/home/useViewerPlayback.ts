import { getAssetIdFromPhUri } from "@/lib/photoAssetId";
import { useState, useCallback, useMemo, type RefObject } from "react";
import { Platform } from "react-native";
import * as MediaLibrary from "expo-media-library";
import type { Photo } from "@/types/Photo";
import type { useHomeSlideshow } from "@/components/useHomeSlideshow";

import { upsertDisplayUriCacheRows } from "@/lib/db/photoMetadataDb";
import { recordAnalyticsEvent } from "@/lib/analytics";
export function useViewerPlayback({
  viewerPhotoUris,
  displayUriMap,
  resolvedUriCacheRef,
  photosRef,
  viewerIndexRef,
  playSlides,
  slideshowOn,
  prioritizePhotoLocation,
}: {
  viewerPhotoUris: string[];
  displayUriMap: Record<string, string>;
  resolvedUriCacheRef: RefObject<Map<string, string>>;
  photosRef: RefObject<Photo[]>;
  viewerIndexRef: RefObject<number>;
  playSlides: ReturnType<typeof useHomeSlideshow>["playSlides"];
  slideshowOn: boolean;
  prioritizePhotoLocation: (photo: Photo | undefined) => Promise<void>;
}) {
  /* 2026.04.22 썸네일 리스트는 경량 URI를 유지하고 상세 뷰어에서만 고해상도 URI를 점진 교체하기 위해 뷰어 전용 URI 맵 상태를 추가 by June */
  const [viewerDetailUriMap, setViewerDetailUriMap] = useState<
    Record<string, string>
  >({});
  // ImageViewing 에 넘길 images 배열 (형식: { uri: string }[])
  const viewerImages = useMemo(
    /* 2026.04.22 상세 진입 후 해상도 보강된 URI가 있으면 뷰어에서 우선 사용하도록 병합해 썸네일/상세 로딩 경로를 분리하기 위해 수정 by June */
    () =>
      viewerPhotoUris.map((uri) => ({
        uri: viewerDetailUriMap[uri] ?? displayUriMap[uri] ?? uri,
      })),
    [displayUriMap, viewerDetailUriMap, viewerPhotoUris],
  );

  /* 2026.04.15 iOS에서 ph:// URI를 file://(localUri)로 정규화해 RCTImageURLLoaders 충돌 에러를 회피하기 위해 추가 by June */
  const resolveDisplayUri = useCallback(
    async (uri: string) => {
      if (Platform.OS !== "ios") return uri;
      if (!uri.startsWith("ph://")) return uri;

      const cached = resolvedUriCacheRef.current.get(uri);
      if (cached) return cached;

      try {
        const assetId = getAssetIdFromPhUri(uri);
        if (!assetId) return uri;
        const info = await MediaLibrary.getAssetInfoAsync(assetId);
        const resolved = info?.localUri ?? "";
        if (!resolved.startsWith("file://")) {
          return uri;
        }
        resolvedUriCacheRef.current.set(uri, resolved);
        if (resolved !== uri) {
          void upsertDisplayUriCacheRows([
            {
              sourceUri: uri,
              assetId,
              displayUri: resolved,
              updatedAt: Date.now(),
            },
          ]).catch((err) => {
            console.log("[Cache] displayUri persistent save error", err);
          });
        }
        return resolved;
      } catch (err) {
        console.log("resolveDisplayUri error:", err);
        return uri;
      }
    },
    [resolvedUriCacheRef],
  );

  /* 2026.04.22 사용자가 사진을 눌렀을 때 해당 항목만 고해상도 URI로 보강해 리스트 전체 변환 없이 상세 품질을 확보하기 위해 뷰어 전용 로더를 추가 by June */
  const resolveViewerDetailUri = useCallback(
    async (sourceUri: string) => {
      const resolved = await resolveDisplayUri(sourceUri);
      setViewerDetailUriMap((prev) => {
        if (prev[sourceUri] === resolved) return prev;
        return { ...prev, [sourceUri]: resolved };
      });
    },
    [resolveDisplayUri],
  );

  const prepareAndStartSlideshow = useCallback(
    async (params?: { startIndex?: number; sourceUris?: string[] }) => {
      const currentUris =
        params?.sourceUris && params.sourceUris.length > 0
          ? params.sourceUris
          : photosRef.current.map((photo) => photo.uri);
      if (currentUris.length === 0) return;

      const safeIndex = Math.min(
        Math.max(params?.startIndex ?? 0, 0),
        currentUris.length - 1,
      );
      const sourcePhoto =
        photosRef.current.find(
          (photo) => photo.uri === currentUris[safeIndex],
        ) ?? photosRef.current[safeIndex];
      await playSlides({
        currentUris,
        safeIndex,
        resolveViewerDetailUri,
        resolveDisplayUri,
        onStart: () => {
          if (sourcePhoto) void prioritizePhotoLocation(sourcePhoto);
        },
      });
    },
    [
      photosRef,
      playSlides,
      prioritizePhotoLocation,
      resolveViewerDetailUri,
      resolveDisplayUri,
    ],
  );

  const handleSlideshow = useCallback(() => {
    void prepareAndStartSlideshow({
      /* 2026.11.30 홈 상단 Play는 항상 그리드의 첫 사진부터 시작 — 기존에는 마지막으로 본 사진 위치(viewerIndexRef)가
         남아 있어 뷰어를 닫고 홈에서 시작해도 그 사진부터 재생됐음. 뷰어의 Play는 보고 있는 사진부터(handleViewerPlayPress) by yen */
      startIndex: 0,
    });
    console.log("Slideshow start");

    void recordAnalyticsEvent("tap_slw_button", {
      screen_name: "home",
      slideshow_on: slideshowOn ? 1 : 0,
      photo_count: photosRef.current.length,
    });
  }, [prepareAndStartSlideshow, slideshowOn, photosRef]);
  /* 2026.04.22 사진 뷰어 상단 Play 버튼에서 현재 보고 있는 인덱스부터 슬라이드쇼가 시작되도록 전용 핸들러를 추가 by June */
  const handleViewerPlayPress = useCallback(() => {
    const startIndex = viewerIndexRef.current ?? 0;
    void prepareAndStartSlideshow({
      startIndex,
      sourceUris: viewerPhotoUris,
    });

    void recordAnalyticsEvent("tap_slideshow_button_from_viewer", {
      screen_name: "home",
      start_index: startIndex,
      photo_count: photosRef.current.length,
    });
  }, [prepareAndStartSlideshow, viewerPhotoUris, photosRef, viewerIndexRef]);

  return {
    viewerImages,
    setViewerDetailUriMap,
    resolveViewerDetailUri,
    handleSlideshow,
    handleViewerPlayPress,
  };
}
