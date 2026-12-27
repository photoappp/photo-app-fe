/* 2026.11.04 사진 영역과 날짜 필터 사이의 All | Photos | Screenshots 3분할 세그먼트 버튼 by yen */
/* 2026.11.15 Photos | Screenshots | Others 다중 선택으로 변경 — 처음엔 모두 선택, 최소 1개는 선택 유지 by yen */
import { useI18n } from "@/components/context/useI18n";
import { ALL_MEDIA_KINDS, type MediaKind } from "@/lib/db/photoMetadataDb";
/* 2026.11.30 선택된 버튼의 파랑→보라 그라데이션 복원 by yen */
import { LinearGradient } from "expo-linear-gradient";
import { memo, useState } from "react";
import {
  PixelRatio,
  Platform,
  StyleSheet,
  TouchableOpacity,
  View,
} from "react-native";
/* 2026.11.27 시스템 글꼴 크기 영향 차단(allowFontScaling 기본 false) by yen */
import { Text } from "@/components/FixedText";

type Props = {
  /* 2026.11.15 선택된 종류 목록 by yen */
  value: MediaKind[];
  onChange: (value: MediaKind[]) => void;
  disabled?: boolean;
};

const OPTIONS = [
  { value: "photos", key: "mediaKindPhotos" },
  { value: "screenshots", key: "mediaKindScreenshots" },
  /* 2026.11.15 Others 추가 by yen */
  { value: "others", key: "mediaKindOthers" },
] as const;

const LABEL_SIZE = 14;
const BOX_SIZE = 16;
const LABEL_GAP = 4;
const SCREENSHOT_INSET = 10;
const SCREENSHOT_SPACE = BOX_SIZE + LABEL_GAP + 2 * SCREENSHOT_INSET;
const SEGMENT_GAP = 2;
const ROW_PADDING = 4;
const ROW_BORDER = 1;

function MediaKindSegment({ value, onChange, disabled }: Props) {
  const { t, language } = useI18n();
  const [rowWidth, setRowWidth] = useState(0);
  const [screenshotWidth, setScreenshotWidth] = useState(0);
  const [labelWidth, setLabelWidth] = useState(0);
  const scale = PixelRatio.get();
  const sideMinimum = language === "ja" ? 70 : 76;
  const screenshotBasis = Math.ceil(labelWidth) + SCREENSHOT_SPACE + 1;
  const usableWidth =
    rowWidth -
    2 * (ROW_PADDING + ROW_BORDER) -
    (OPTIONS.length - 1) * SEGMENT_GAP;
  const equalWidth = usableWidth / OPTIONS.length;
  const middleWidth = Math.max(
    equalWidth,
    Math.min(screenshotBasis, usableWidth - 2 * sideMinimum),
  );
  const sideWidth = (usableWidth - middleWidth) / 2;
  const availablePixels = (screenshotWidth - SCREENSHOT_SPACE) * scale;
  // React Native Web does not implement adjustsFontSizeToFit.
  const webSize =
    labelWidth > 0 && availablePixels > 0
      ? Math.min(
          LABEL_SIZE,
          (LABEL_SIZE * availablePixels) / (scale * (labelWidth + 1)),
        )
      : LABEL_SIZE;

  return (
    <View
      style={styles.container}
      onLayout={(event) => setRowWidth(event.nativeEvent.layout.width)}
    >
      <Text
        aria-hidden
        numberOfLines={1}
        style={styles.measure}
        onLayout={(event) => setLabelWidth(event.nativeEvent.layout.width)}
      >
        {t("mediaKindScreenshots")}
      </Text>
      {OPTIONS.map((option, index) => {
        const selected = value.includes(option.value);
        const label = t(option.key);
        const isScreenshot = option.value === "screenshots";
        const fitKana = language === "ja" && isScreenshot;
        // Each kana in スクリーンショット occupies one em. Round down before Android rounds to pixels.
        const fontSize =
          isScreenshot && Platform.OS === "web"
            ? webSize
            : fitKana && availablePixels >= label.length
              ? Math.min(
                  LABEL_SIZE,
                  Math.floor(availablePixels / label.length) / scale,
                )
              : LABEL_SIZE;
        const fill = isScreenshot
          ? [styles.segmentFill, styles.screenshotFill]
          : styles.segmentFill;
        const caption = (
          <>
            <View style={[styles.box, selected && styles.checked]}>
              {selected && <View style={styles.tick} />}
            </View>
            <Text
              style={[
                styles.label,
                isScreenshot && styles.screenshotLabel,
                selected && styles.labelSelected,
                { fontSize },
              ]}
              numberOfLines={1}
              adjustsFontSizeToFit={isScreenshot && !fitKana}
              minimumFontScale={0.8}
            >
              {label}
            </Text>
          </>
        );
        const previousOption = OPTIONS[index - 1];
        const showDivider =
          previousOption && !selected && !value.includes(previousOption.value);

        return (
          <TouchableOpacity
            key={option.value}
            hitSlop={{ left: SEGMENT_GAP / 2, right: SEGMENT_GAP / 2 }}
            style={[
              styles.segment,
              {
                width:
                  usableWidth > 0
                    ? isScreenshot
                      ? middleWidth
                      : sideWidth
                    : "33%",
              },
            ]}
            onLayout={
              isScreenshot
                ? (event) => setScreenshotWidth(event.nativeEvent.layout.width)
                : undefined
            }
            activeOpacity={0.8}
            disabled={disabled}
            onPress={() => {
              /* 2026.11.15 토글 — 마지막 남은 선택은 해제하지 않음 by yen */
              if (selected) {
                if (value.length <= 1) return;
                onChange(value.filter((kind) => kind !== option.value));
              } else {
                onChange(
                  ALL_MEDIA_KINDS.filter(
                    (kind) => kind === option.value || value.includes(kind),
                  ),
                );
              }
            }}
            accessibilityRole="checkbox"
            accessibilityLabel={label}
            accessibilityState={{ checked: selected, disabled }}
          >
            {showDivider && (
              <View pointerEvents="none" style={styles.divider} />
            )}
            {/* 2026.11.30 홈 리디자인에서 단색으로 바뀐 선택 상태를 기존 그라데이션(#2B7FFF→#AD46FF)으로 복원 by yen */}
            {selected ? (
              <LinearGradient
                colors={["#2B7FFF", "#AD46FF"]}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 0 }}
                style={fill}
              >
                {caption}
              </LinearGradient>
            ) : (
              <View style={fill}>{caption}</View>
            )}
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

export default memo(MediaKindSegment);

const styles = StyleSheet.create({
  container: {
    flexDirection: "row",
    gap: SEGMENT_GAP,
    paddingHorizontal: ROW_PADDING,
    marginBottom: 12,
    borderRadius: 14,
    borderWidth: ROW_BORDER,
    borderColor: "#CBD0DC",
    backgroundColor: "#F4F5FA",
  },
  segment: {
    minHeight: Platform.OS === "android" ? 48 : 44,
  },
  screenshotLabel: {
    fontWeight: "bold",
    flexShrink: Platform.OS === "web" ? 0 : 1,
  },
  screenshotFill: { paddingHorizontal: SCREENSHOT_INSET },
  measure: {
    position: "absolute",
    opacity: 0,
    pointerEvents: "none",
    fontWeight: "bold",
    fontSize: LABEL_SIZE,
  },
  segmentFill: {
    flex: 1,
    marginVertical: 3,
    borderRadius: 12,
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
    flexDirection: "row",
    gap: LABEL_GAP,
    paddingHorizontal: 3,
  },
  box: {
    width: BOX_SIZE,
    height: BOX_SIZE,
    borderRadius: 4,
    borderWidth: 1.5,
    borderColor: "#667085",
    backgroundColor: "#FFFFFF",
    alignItems: "center",
    justifyContent: "center",
  },
  checked: { borderColor: "#FFFFFF" },
  tick: {
    width: 6,
    height: 10,
    marginBottom: 2,
    borderRightWidth: 2,
    borderBottomWidth: 2,
    borderColor: "#3449C9",
    transform: [{ rotate: "45deg" }],
  },
  divider: {
    position: "absolute",
    start: -1,
    top: 4,
    bottom: 4,
    width: 1,
    backgroundColor: "#D7DBE5",
  },
  label: {
    flexShrink: 1,
    color: "#111318",
  },
  /* 2026.11.30 그라데이션 위 글자는 흰색 굵게(기존 디자인) by yen */
  labelSelected: {
    color: "#FFFFFF",
    fontWeight: "bold",
  },
});
