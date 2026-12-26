import { readLocalAssetInfo } from "@/lib/services/photoLocations";
import { getAssetIdFromPhUri } from "@/lib/photoAssetId";
import {
  useEffect,
  useState,
  useCallback,
  useMemo,
  type RefObject,
} from "react";
import { Platform } from "react-native";
import * as MediaLibrary from "expo-media-library";
import type { Photo } from "@/types/Photo";
import type { useHomeSlideshow } from "@/components/useHomeSlideshow";

import { upsertDisplayUriCacheRows } from "@/lib/db/photoMetadataDb";
import { recordAnalyticsEvent } from "@/lib/analytics";
import { createDetailWindow } from "@/lib/photoViewer";

type ViewerSource = { uri: string; sourceUri: string };
export function useViewerPlayback({
  viewerIndex,
  viewerVisible,
  viewerPhotoUris,
  displayUriMap,
  resolvedUriCacheRef,
  photosRef,
  viewerIndexRef,
  playSlides,
  slideshowOn,
  prioritizePhotoLocation,
}: {
  viewerIndex: number;
  viewerVisible: boolean;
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
    Record<string, ViewerSource>
  >({});
  const items = useMemo(
    () => viewerPhotoUris.map((sourceUri) => ({ sourceUri, uri: sourceUri })),
    [viewerPhotoUris],
  );
  // Keep the original list on Android and until the first local iOS URI
  // resolves. Never replace unaffected preview objects on a swipe.
  const previews = useMemo(() => {
    if (Platform.OS !== "ios") return items;
    let next = items;
    for (let i = 0; i < items.length; i++) {
      const { sourceUri } = items[i];
      const uri = displayUriMap[sourceUri];
      if (!uri || uri === sourceUri) continue;
      if (next === items) next = items.slice();
      next[i] = { sourceUri, uri };
    }
    return next;
  }, [displayUriMap, items]);
  const viewerImages = useMemo(() => {
    if (Platform.OS !== "ios") return previews;
    let next = previews;
    for (let i = 0; i < previews.length; i++) {
      const detail = viewerDetailUriMap[previews[i].sourceUri];
      if (!detail || detail.uri === previews[i].uri) continue;
      if (next === previews) next = previews.slice();
      next[i] = detail;
    }
    return next;
  }, [previews, viewerDetailUriMap]);

  /* 2026.04.15 iOS에서 ph:// URI를 file://(localUri)로 정규화해 RCTImageURLLoaders 충돌 에러를 회피하기 위해 추가 by June */
  const resolveDisplayUri = useCallback(
    async (uri: string, localOnly = false) => {
      if (Platform.OS !== "ios") return uri;
      if (!uri.startsWith("ph://")) return uri;

      const cached = resolvedUriCacheRef.current.get(uri);
      if (cached) return cached;

      try {
        const assetId = getAssetIdFromPhUri(uri);
        if (!assetId) return uri;
        const info = localOnly
          ? await readLocalAssetInfo(assetId)
          : await MediaLibrary.getAssetInfoAsync(assetId, {
              shouldDownloadFromNetwork: true,
            });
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

  const publishDetails = useCallback((updates: ViewerSource[]) => {
    setViewerDetailUriMap((prev) => {
      let next = prev;
      for (const source of updates) {
        const { sourceUri, uri } = source;
        if (uri === sourceUri || prev[sourceUri]?.uri === uri) continue;
        if (next === prev) next = { ...prev };
        next[sourceUri] = source;
      }
      return next;
    });
  }, []);
  const resolveViewerDetailUri = useCallback(
    async (sourceUri: string) => {
      const uri = await resolveDisplayUri(sourceUri);
      publishDetails([{ sourceUri, uri }]);
    },
    [resolveDisplayUri, publishDetails],
  );

  const loadWindow = useMemo(
    () => createDetailWindow(items, resolveDisplayUri),
    [items, resolveDisplayUri],
  );
  useEffect(() => {
    if (!viewerVisible || slideshowOn || Platform.OS !== "ios") return;
    let active = true;
    void loadWindow(
      viewerIndex,
      () => active,
      (updates) => {
        publishDetails(
          updates.map(({ index, uri }) => ({
            sourceUri: items[index].sourceUri,
            uri,
          })),
        );
      },
    );
    return () => {
      active = false;
    };
  }, [
    items,
    loadWindow,
    publishDetails,
    slideshowOn,
    viewerIndex,
    viewerVisible,
  ]);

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
    handleSlideshow,
    handleViewerPlayPress,
  };
}
