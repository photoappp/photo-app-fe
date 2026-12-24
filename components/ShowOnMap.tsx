import { useMapMarkers } from "./useMapMarkers";
import { getAssetIdFromPhUri } from "@/lib/photoAssetId";
import { createDetailWindow } from "@/lib/photoViewer";
import { useI18n } from "@/components/context/useI18n";
import { useSlideshowTime } from "@/components/context/SlideshowTimeContext";
/* 2026.10.25 CARTO 베이스맵 키 — 키가 없으면 타일이 'API KEY REQUIRED' 이미지로 온다 by Claude */
import { CARTO_API_KEY } from "@/constants/env";
import { createMapSource } from "@/lib/geo/mapWebView";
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
/* 2026.11.27 사진 공유는 공용 함수(캐시 복사 후 공유)로 처리 by yen */
import { sharePhoto } from "@/lib/share/sharePhoto";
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
};

const resolveDetailUri = async (sourceUri: string, localOnly = false) => {
  if (!sourceUri) return sourceUri;
  try {
    if (sourceUri.startsWith("ph://")) {
      const assetId = getAssetIdFromPhUri(sourceUri);
      if (!assetId) return sourceUri;
      const info = await MediaLibrary.getAssetInfoAsync(assetId, {
        shouldDownloadFromNetwork: !localOnly,
      });
      return (
        info?.localUri ?? (localOnly ? sourceUri : (info?.uri ?? sourceUri))
      );
    }
    return sourceUri;
  } catch {
    return sourceUri;
  }
};

export default function MapView({
  images,
  onDeletePhoto,
  onOpenRequest,
  openToken = 0,
  preparingLocations = false,
}: Props) {
  const { t } = useI18n();
  const { slideshowTime } = useSlideshowTime();
  const [visible, setVisible] = useState(false);
  const [detailVisible, setDetailVisible] = useState(false);
  const [detailImages, setDetailImages] = useState<
    { uri: string; sourceUri: string }[]
  >([]);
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
    setDetailImages([]);
    setDetailItems([]);
    setDetailLoading(false);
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
        const total = detailImages.length;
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
      detailImages.length,
      slideshowDelayMs,
    ],
  );

  /* 2026.11.30 슬라이드쇼 화면으로 바꾸기 전에 현재 장을 같은 크기로 미리 디코딩해 전환 시 검은 화면을 없앰 by yen */
  const { warmUp: warmUpSlideshow, warmupElement: slideshowWarmupElement } =
    useSlideshowWarmup();
  const startDetailSlideshow = useCallback(async () => {
    if (detailImages.length <= 0) return;
    slideshowRunTokenRef.current += 1;
    const token = slideshowRunTokenRef.current;
    clearSlideshowTimer();
    /* 2026.11.30 지도에서는 사진이 이미 보이고 있으므로 짧은 제한 없이 준비될 때까지 기다린 뒤 전환(검은 화면 방지) by yen */
    await warmUpSlideshow(
      detailImages[detailIndex]?.uri,
      WARMUP_WAIT_UNTIL_READY_MS,
    );
    /* 미리 디코딩 중에 닫았으면 시작하지 않음 */
    if (token !== slideshowRunTokenRef.current) return;
    setSlideshowOn(true);
    scheduleNextDetailSlide(token);
  }, [
    clearSlideshowTimer,
    detailIndex,
    detailImages,
    scheduleNextDetailSlide,
    warmUpSlideshow,
  ]);

  const loadWindow = useMemo(
    () => createDetailWindow(detailItems, resolveDetailUri),
    [detailItems],
  );
  useEffect(() => {
    if (!detailVisible) return;
    let active = true;
    void loadWindow(
      detailIndex,
      () => active,
      (updates) => {
        setDetailImages((prev) => {
          let next = prev;
          for (const { index, uri } of updates) {
            if (!prev[index] || prev[index].uri === uri) continue;
            if (next === prev) next = prev.slice();
            next[index] = { ...prev[index], uri };
          }
          return next;
        });
        setDetailLoading(false);
      },
    );
    return () => {
      active = false;
    };
  }, [detailVisible, detailIndex, loadWindow]);

  const {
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
  } = useMapMarkers(images, visible, preparingLocations);
  const mapSource = useMemo(() => createMapSource(CARTO_API_KEY), []);

  // 웹뷰에서 메시지 받기
  const handleMessage = (event: WebViewMessageEvent) => {
    try {
      const data = JSON.parse(event.nativeEvent.data);
      /* 2026.12.18 화면 범위(viewport_change) 대신 지도가 화면에 보이는 묶음 대표 사진의 썸네일을 직접 요청 by yen */
      if (data.type === "thumbnail_request") {
        if (Array.isArray(data.sourceUris)) {
          setThumbnailRequest(
            data.sourceUris
              .map((uri: unknown) => String(uri ?? ""))
              .filter(Boolean),
          );
        }
        return;
      }
      if (data.type === "marker_click") {
        /* 2026.12.18 지도는 누른 마커/묶음의 사진 주소를 최신순으로 보냄 — 정보는 좌표 목록에서 찾음 by yen */
        const sourcePhotos = (
          Array.isArray(data.sourceUris) ? data.sourceUris : []
        )
          .map((uri: unknown) => coordinateByUri.get(String(uri ?? "")))
          .filter(Boolean);
        if (sourcePhotos.length === 0) return;
        void recordAnalyticsEvent("Location_Clicked");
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
        if (!detailMeta.length) return;
        setDetailItems(detailMeta);
        setDetailIndex(0);
        setDetailVisible(true);
        setDetailLoading(detailMeta[0].sourceUri.startsWith("ph://"));
        setDetailImages(
          detailMeta.map(({ sourceUri }: { sourceUri: string }) => ({
            sourceUri,
            uri: sourceUri,
          })),
        );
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
      detailItems[detailIndex]?.sourceUri ||
      detailImages[detailIndex]?.uri ||
      "";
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
    ? () => onDeletePhoto(detailAssetId, closeDetailSlideshow)
    : undefined;

  const performOpenMap = useCallback(() => {
    beginMap();
    setDetailVisible(false);
    setDetailLoading(false);
    setDetailImages([]);
    setDetailIndex(0);
    setDetailItems([]);

    setVisible(true);
  }, [beginMap]);

  const openMap = async () => {
    const shouldOpen = onOpenRequest ? await onOpenRequest() : true;
    if (!shouldOpen) return;
    performOpenMap();
  };

  const closeMap = () => {
    closeDetailSlideshow();
    endMap();
    setVisible(false);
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
      <Modal visible={visible} animationType="slide" onRequestClose={closeMap}>
        <View style={styles.container}>
          {(!coordinatesReady || coordinates.length > 0) && (
            <WebView
              ref={webViewRef}
              originWhitelist={["*"]}
              source={mapSource}
              style={styles.webview}
              startInLoadingState
              renderLoading={() => (
                <View
                  pointerEvents="none"
                  style={[
                    styles.mapStatusOverlay,
                    StyleSheet.absoluteFillObject,
                  ]}
                >
                  <ActivityIndicator size="large" color="#6366F1" />
                  <Text style={styles.mapStatusText}>
                    {t("loadingMapLocations")}
                  </Text>
                </View>
              )}
              onMessage={handleMessage}
              onLoadStart={onLoadStart}
              onLoad={onLoad}
            />
          )}
          {(preparingLocations || !coordinatesReady || !coordinates.length) && (
            <View
              style={[styles.mapStatusOverlay, StyleSheet.absoluteFillObject]}
            >
              {(preparingLocations || !coordinatesReady) && (
                <ActivityIndicator size="large" color="#6366F1" />
              )}
              <Text style={styles.mapStatusText}>
                {preparingLocations || !coordinatesReady
                  ? t("loadingMapLocations")
                  : t("noGeotaggedPhotos")}
              </Text>
            </View>
          )}
          {thumbnailLoading && coordinatesReady && coordinates.length > 0 ? (
            /* 2026.12.18 썸네일 불러오는 중에도 지도를 움직일 수 있게 터치를 통과시킴 by yen */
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
              onPress={closeMap}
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
            visible={detailVisible && !detailLoading && detailImages.length > 0}
            images={detailImages}
            imageIndex={Math.min(
              detailIndex,
              Math.max(detailImages.length - 1, 0),
            )}
            onImageIndexChange={(index) => {
              const safeIndex = Math.max(
                0,
                Math.min(index, detailImages.length - 1),
              );
              setDetailIndex(safeIndex);
            }}
            onRequestClose={closeDetailSlideshow}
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
  /* 2026.12.18 화면 전체를 어둡게 가리던 안내를 화면 아래 작은 상자로 변경 by yen */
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
