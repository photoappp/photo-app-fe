import React, { useCallback, useState } from "react";
import {
  Animated,
  Dimensions,
  Pressable,
  StyleSheet,
  View,
} from "react-native";
import { Image as ExpoImage } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import Ionicons from "@expo/vector-icons/Ionicons";
import type { Photo } from "@/types/Photo";
import { gridSource } from "@/lib/gridThumbnail";
import type { PhotoSelectionStore } from "@/lib/photoSelectionStore";
// Responsive image grid calculations
const screenWidth = Dimensions.get("window").width;

export const horizontalPadding = 4;
const imageMargin = 2;
export const numColumns = 5;

// 실제로 쓸 수 있는 폭: 화면 - (바깥 24 + 안쪽 horizontalPadding) * 2
const usableWidth = screenWidth - (24 + horizontalPadding) * 2;
// 이 usableWidth 기준으로 5등분 + margin
export const imageWidth = Math.floor(
  (usableWidth - numColumns * imageMargin * 2) / numColumns,
);

type WarmRequest = { photos: Photo[]; stop: () => boolean };
export type GridWarmupHandle = {
  prepare: (request: WarmRequest | null) => void;
};

// Keep speculative work out of Home renders and out of visible-cell readiness.
export const GridWarmup = React.memo(
  React.forwardRef<GridWarmupHandle>(function GridWarmup(_, ref) {
    const [job, setJob] = useState<WarmRequest | null>(null);
    React.useImperativeHandle(ref, () => ({ prepare: setJob }), []);
    const pending = React.useMemo(
      () => new Set(job?.photos.slice(0, numColumns)),
      [job],
    );
    if (!job) return null;
    const batch = job.photos.slice(0, numColumns);
    return (
      <View
        pointerEvents="none"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={{ position: "absolute", opacity: 0 }}
      >
        {batch.map((photo) => {
          const source = gridSource(photo);
          return (
            <ExpoImage
              key={source.cacheKey}
              source={source}
              priority="low"
              cachePolicy="memory-disk"
              contentFit="cover"
              transition={0}
              style={{
                position: "absolute",
                width: imageWidth,
                height: imageWidth,
              }}
              onLoadEnd={() => {
                if (!pending.delete(photo) || pending.size) return;
                const remaining = job.photos.slice(batch.length);
                const next =
                  remaining.length && !job.stop()
                    ? { ...job, photos: remaining }
                    : null;
                setJob((current) => (current === job ? next : current));
              }}
            />
          );
        })}
      </View>
    );
  }),
);
/* 2026.10.12 그리드 셀을 모듈 스코프의 memo 컴포넌트로 분리 —
   스트리밍 청크/도시 갱신/썸네일 onLoad 등 상태 변화마다 보이는 셀 전체가 재렌더되던 비용 제거.
   props가 바뀐 셀만 재렌더됨 by Claude */
type PhotoGridCellProps = {
  item: Photo;
  index: number;
  skeletonTranslateX: Animated.AnimatedInterpolation<string | number>;
  onPress: (item: Photo, index: number) => void;
  store: PhotoSelectionStore;
  onSelect?: (id: string) => void;
  onReady: (uri: string) => void;
};

const PhotoThumbnail = React.memo(function PhotoThumbnail({
  uri,
  assetId,
  takenAt,
  onReady,
  skeletonTranslateX,
}: Pick<Photo, "uri" | "assetId" | "takenAt"> &
  Pick<PhotoGridCellProps, "onReady" | "skeletonTranslateX">) {
  /* 2026.10.18 iOS ph:// URI를 expo-image가 PhotoLibraryAssetLoader(PHImageManager)로 직접 로드 —
     getAssetInfoAsync로 localUri를 미리 해상하던 단계를 제거. 그 경로는 사진당 네이티브 왕복이고
     iCloud 최적화 보관 시 원본 다운로드까지 유발해 첫 화면이 수십 초 걸리던 원인.
     OS가 뷰 크기에 맞춘 썸네일을 돌려주므로 원본 풀해상도 디코딩도 사라짐 by Claude */
  // Keep image completion local so a page of thumbnails doesn't rerender Home.
  const [readyUri, setReadyUri] = useState<string | null>(null);
  const isReady = readyUri === uri;
  const handleImageEnd = useCallback(() => {
    setReadyUri(uri);
    onReady(uri);
  }, [uri, onReady]);

  return (
    <>
      {/* Paint behind the native image so a busy JS thread cannot hide a decoded thumbnail. */}
      {!isReady ? (
        /* 2026.04.28 빈 URI 전달 경고를 없애기 위해 미해결 ph:// 썸네일은 임시 플레이스홀더로 렌더링 by June */
        <View
          style={[
            styles.image,
            styles.imagePlaceholder,
            styles.imagePlaceholderLayer,
          ]}
        >
          <LinearGradient
            colors={["#F4F7FB", "#EAEFF6", "#F7FAFC"]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={StyleSheet.absoluteFillObject}
          />
          <View style={styles.imagePlaceholderTint} />
          <View style={styles.imagePlaceholderBars}>
            <View
              style={[
                styles.imagePlaceholderBar,
                styles.imagePlaceholderBarWide,
              ]}
            />
            <View
              style={[
                styles.imagePlaceholderBar,
                styles.imagePlaceholderBarMedium,
              ]}
            />
          </View>
          <Animated.View
            pointerEvents="none"
            style={[
              styles.imagePlaceholderSheen,
              {
                transform: [
                  { translateX: skeletonTranslateX },
                  { skewX: "-12deg" },
                ],
              },
            ]}
          />
        </View>
      ) : null}
      <ExpoImage
        source={gridSource({ uri, assetId, takenAt })}
        style={[styles.image, styles.imageLayer]}
        contentFit="cover"
        recyclingKey={uri}
        cachePolicy="memory-disk"
        transition={0}
        onLoad={handleImageEnd}
        onError={handleImageEnd}
      />
    </>
  );
});

export const PhotoGridCell = React.memo(function PhotoGridCell({
  item,
  index,
  skeletonTranslateX,
  onPress,
  onReady,
  store,
  onSelect,
}: PhotoGridCellProps) {
  const readChecked = () => store.checked(item.assetId);
  const checked = React.useSyncExternalStore(
    useCallback(
      (notify: () => void) => store.subscribePhoto(item.assetId, notify),
      [store, item.assetId],
    ),
    readChecked,
    readChecked,
  );
  return (
    <Pressable
      style={styles.imageContainer}
      hitSlop={checked === undefined ? undefined : imageMargin}
      accessibilityRole={checked === undefined ? "button" : "checkbox"}
      accessibilityState={{ checked }}
      onLongPress={
        item.assetId && onSelect ? () => onSelect(item.assetId!) : undefined
      }
      onPress={() => {
        if (checked === undefined) onPress(item, index);
        else if (item.assetId) onSelect?.(item.assetId);
      }}
    >
      <View style={styles.imageFrame}>
        <PhotoThumbnail
          uri={item.uri}
          assetId={item.assetId}
          takenAt={item.takenAt}
          onReady={onReady}
          skeletonTranslateX={skeletonTranslateX}
        />
        {checked !== undefined && (
          <View
            pointerEvents="none"
            style={[styles.selectionCheck, checked && styles.selectionChecked]}
          >
            {checked && <Ionicons name="checkmark" size={13.5} color="#fff" />}
          </View>
        )}
      </View>
    </Pressable>
  );
});

/* 2026.10.12 고정 크기 그리드이므로 getItemLayout으로 측정 비용을 제거 by Claude */
export const GRID_ROW_HEIGHT = imageWidth + imageMargin * 2;
export const GRID_PADDING = 8;

export const GRID_LAYOUT = {
  padding: GRID_PADDING,
  margin: imageMargin,
  rowHeight: GRID_ROW_HEIGHT,
  columns: numColumns,
};
// Leave two viewports for the page query, cell mounting and native decoding.
export const GRID_END_THRESHOLD = 2;

export function nearGridEnd(
  y: number,
  previousY: number,
  height: number,
  viewport: number,
) {
  return (
    y > previousY && height - viewport - y <= viewport * GRID_END_THRESHOLD
  );
}
const styles = StyleSheet.create({
  selectionCheck: {
    position: "absolute",
    top: 3,
    right: 3,
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 1.5,
    borderColor: "#fff",
    backgroundColor: "rgba(0,0,0,0.28)",
    alignItems: "center",
    justifyContent: "center",
  },
  selectionChecked: { backgroundColor: "#165DF5" },
  imageContainer: {
    width: imageWidth,
    margin: imageMargin,
  },
  imageFrame: {
    width: "100%",
    aspectRatio: 1,
    height: imageWidth,
    borderRadius: 10,
    overflow: "hidden",
    shadowColor: "#000",
    shadowOpacity: 0.1,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 10 },
  },
  image: {
    width: "100%",
    aspectRatio: 1,
    height: imageWidth,
    borderRadius: 10,
    // 살짝 떠 있는 느낌
    shadowColor: "#000",
    shadowOpacity: 0.1,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 10 },
  },
  imageLayer: {
    position: "absolute",
    top: 0,
    left: 0,
  },
  /* 2026.04.28 ph:// 미해결 구간의 빈 썸네일을 명시적으로 표시해 로딩 중 화면이 깨진 것처럼 보이지 않도록 추가 by June */
  imagePlaceholder: {
    backgroundColor: "#EEF2F7",
    overflow: "hidden",
    justifyContent: "flex-end",
  },
  imagePlaceholderLayer: {
    position: "absolute",
    top: 0,
    left: 0,
  },
  imagePlaceholderTint: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "rgba(255,255,255,0.18)",
  },
  imagePlaceholderBars: {
    position: "absolute",
    left: 12,
    right: 12,
    bottom: 12,
    gap: 7,
  },
  imagePlaceholderBar: {
    height: 9,
    borderRadius: 999,
    backgroundColor: "rgba(255,255,255,0.52)",
  },
  imagePlaceholderBarWide: {
    width: "72%",
  },
  imagePlaceholderBarMedium: {
    width: "46%",
  },
  imagePlaceholderSheen: {
    position: "absolute",
    top: 0,
    bottom: 0,
    width: "34%",
    backgroundColor: "rgba(255,255,255,0.48)",
    opacity: 0.9,
  },
});
