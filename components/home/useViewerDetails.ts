import { indexViewerPhotos } from "@/lib/photoViewer";
/* 2026.11.27 사진 공유는 공용 함수(캐시 복사 후 공유)로 처리 by yen */
import { sharePhoto } from "@/lib/share/sharePhoto";
import { useMemo, useEffect, useCallback, useRef } from "react";
import { Alert } from "react-native";
import type { Photo } from "@/types/Photo";
import type { useI18n } from "@/components/context/useI18n";
export function useViewerDetails({
  photosAll,
  photos,
  viewerVisible,
  slideshowVisible,
  slideshowOn,
  viewerPhotoUris,
  viewerIndex,
  prioritizePhotoLocation,
  t,
}: {
  photosAll: Photo[];
  photos: Photo[];
  viewerVisible: boolean;
  slideshowVisible: boolean;
  slideshowOn: boolean;
  viewerPhotoUris: string[];
  viewerIndex: number;
  prioritizePhotoLocation: (photo: Photo | undefined) => Promise<void>;
  t: ReturnType<typeof useI18n>["t"];
}) {
  /* 2026.11.30 슬라이드쇼 전용 화면은 장이 바뀔 때 onImageIndexChange를 부르지 않으므로,
     하단 위치 표시를 위해 현재 장의 위치 보강을 여기서 요청(기존 뷰어 동작과 동일한 효과) by yen */
  const viewerOpen = viewerVisible || slideshowVisible || slideshowOn;
  const viewerByUri = useMemo(
    () => (viewerOpen ? indexViewerPhotos(photosAll, photos) : null),
    [viewerOpen, photosAll, photos],
  );
  const currentViewerUri = viewerPhotoUris[viewerIndex] ?? "";
  const currentViewerPhoto = viewerByUri?.get(currentViewerUri);
  const lastSlideLocationUri = useRef<string | null>(null);
  useEffect(() => {
    if (!slideshowOn || !currentViewerUri || !currentViewerPhoto) {
      lastSlideLocationUri.current = null;
      return;
    }
    // Updating metadata may replace the photo even when no place name exists.
    if (lastSlideLocationUri.current === currentViewerUri) return;
    lastSlideLocationUri.current = currentViewerUri;
    void prioritizePhotoLocation(currentViewerPhoto);
  }, [
    prioritizePhotoLocation,
    slideshowOn,
    currentViewerUri,
    currentViewerPhoto,
  ]);

  // 하루 안의 시각 범위를 분 단위로 비교한다.
  /** 2026.03.26 By June */
  const fmtDateTime = (ms: string | number | Date | null | undefined) => {
    /* 2026.04.22 날짜 정보 없음 문구를 다국어 키로 전환해 메타 정보 미존재 케이스도 현지화되도록 수정 by June */
    if (!ms) return t("noDateInfo");

    const d = new Date(ms);
    if (Number.isNaN(d.getTime())) return t("noDateInfo");

    const yyyy = d.getFullYear();
    const MM = `${d.getMonth() + 1}`.padStart(2, "0");
    const DD = `${d.getDate()}`.padStart(2, "0");
    const hh = `${d.getHours()}`.padStart(2, "0");
    const mm = `${d.getMinutes()}`.padStart(2, "0");
    return `${yyyy}/${MM}/${DD} ${hh}:${mm}`;
  };

  const viewerLocationText =
    currentViewerPhoto?.city && currentViewerPhoto?.country
      ? `${currentViewerPhoto.city}, ${currentViewerPhoto.country}`
      : currentViewerPhoto?.country
        ? currentViewerPhoto.country
        : !currentViewerPhoto?.location
          ? t("noLocationInfo")
          : t("loadingLocationInfo");

  const handleViewerShare = useCallback(async () => {
    if (!currentViewerPhoto?.uri) return;
    try {
      const messagePrefix = t("sharePhotoMessagePrefix");
      const message = viewerLocationText
        ? `${messagePrefix} ${viewerLocationText}`
        : messagePrefix;
      /* 2026.11.27 Android의 file:// 접두 오류(content:// 주소에 덧붙여 항상 실패)와 iOS의 ph:// 링크 공유를 고치기 위해
         실제 파일을 캐시에 복사해 공유하는 공용 함수 사용 by yen */
      await sharePhoto({
        uri: currentViewerPhoto.uri,
        assetId: currentViewerPhoto.assetId,
        message,
      });
    } catch (err: unknown) {
      const errMessage = err instanceof Error ? err.message : "";
      if (errMessage !== "User did not share") {
        Alert.alert(t("errorTitle"), t("shareFailedMessage"));
      }
    }
  }, [
    currentViewerPhoto?.assetId,
    currentViewerPhoto?.uri,
    t,
    viewerLocationText,
  ]);

  return {
    viewerByUri,
    currentViewerPhoto,
    fmtDateTime,
    viewerLocationText,
    handleViewerShare,
  };
}
