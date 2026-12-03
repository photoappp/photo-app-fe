/* 2026.11.04 사진 영역과 날짜 필터 사이의 All | Photos | Screenshots 3분할 세그먼트 버튼 by yen */
/* 2026.11.15 Photos | Screenshots | Others 다중 선택으로 변경 — 처음엔 모두 선택, 최소 1개는 선택 유지 by yen */
import { useI18n } from "@/components/context/useI18n";
import { ALL_MEDIA_KINDS, type MediaKind } from "@/lib/db/photoMetadataDb";
/* 2026.11.30 선택된 버튼의 파랑→보라 그라데이션 복원 by yen */
import { LinearGradient } from "expo-linear-gradient";
import { Platform, StyleSheet, TouchableOpacity, View } from "react-native";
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

export default function MediaKindSegment({ value, onChange, disabled }: Props) {
  const { t } = useI18n();

  return (
    <View style={styles.container}>
      {OPTIONS.map((option, index) => {
        const selected = value.includes(option.value);
        const previousOption = OPTIONS[index - 1];
        const showDivider = previousOption && !selected && !value.includes(previousOption.value);

        return (
          <TouchableOpacity
            key={option.value}
            style={styles.segment}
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
            accessibilityRole="button"
            accessibilityState={{ selected, disabled }}
          >
            {showDivider && <View pointerEvents="none" style={styles.divider} />}
            {/* 2026.11.30 홈 리디자인에서 단색으로 바뀐 선택 상태를 기존 그라데이션(#2B7FFF→#AD46FF)으로 복원 by yen */}
            {selected ? (
              <LinearGradient
                colors={["#2B7FFF", "#AD46FF"]}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 0 }}
                style={styles.segmentFill}
              >
                <Text
                  style={[styles.label, styles.labelSelected]}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.8}
                >
                  {t(option.key)}
                </Text>
              </LinearGradient>
            ) : (
              <View style={styles.segmentFill}>
                <Text
                  style={styles.label}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.8}
                >
                  {t(option.key)}
                </Text>
              </View>
            )}
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: "row",
    gap: 2,
    paddingHorizontal: 4,
    marginBottom: 12,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "#CBD0DC",
    backgroundColor: "#F4F5FA",
  },
  segment: {
    flex: 1,
    minWidth: 0,
    minHeight: Platform.OS === "android" ? 48 : 44,
  },
  segmentFill: {
    flex: 1,
    marginVertical: 3,
    borderRadius: 12,
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 6,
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
    fontSize: 14,
    color: "#111318",
  },
  /* 2026.11.30 그라데이션 위 글자는 흰색 굵게(기존 디자인) by yen */
  labelSelected: {
    color: "#FFFFFF",
    fontWeight: "bold",
  },
});
