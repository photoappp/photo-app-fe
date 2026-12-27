/* 2026.06.23 버튼 클릭 시 노출되는 공용 리워드(광고 시청) 팝업 UI by yen
   - 디자인: 상단 그라데이션 헤더(선물 아이콘) + 혜택 목록 + 광고 시청 및 Pro 버튼
   - 게이트 로직은 RewardGateContext가 담당하고, 이 컴포넌트는 표시만 담당해 재사용 가능하게 분리 */
import Ionicons from "@expo/vector-icons/Ionicons";
import { LinearGradient } from "expo-linear-gradient";
import { useEffect } from "react";
import {
  ActivityIndicator,
  BackHandler,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  View,
} from "react-native";
/* 2026.11.27 시스템 글꼴 크기 영향 차단(allowFontScaling 기본 false) by yen */
import { Text } from "@/components/FixedText";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useI18n } from "@/components/context/useI18n";
import { PRO_TEXT } from "@/constants/pro";
import type { RewardedAdStatus } from "@/lib/ads/rewardedAd";

const rewardBackdropColor = "rgba(0,0,0,0.45)";

type RewardBenefit = {
  icon: keyof typeof Ionicons.glyphMap;
  color: string;
  labelKey: "rewardFeatureViewOnMap" | "rewardFeaturePlaceSearch";
};

const BENEFITS: RewardBenefit[] = [
  {
    icon: "map-outline",
    color: "#8B5CF6",
    labelKey: "rewardFeatureViewOnMap",
  },
  {
    icon: "location-outline",
    color: "#AD46FF",
    labelKey: "rewardFeaturePlaceSearch",
  },
];

type Props = {
  visible: boolean;
  isLocation: boolean;
  status: RewardedAdStatus;
  onWatchAd: () => void;
  onUpgrade: () => void;
  onClose: () => void;
  onRetry: () => void;
};

export default function RewardPopup({
  visible,
  isLocation,
  status,
  onWatchAd,
  onUpgrade,
  onClose,
  onRetry,
}: Props) {
  const { language, t } = useI18n();
  const insets = useSafeAreaInsets();
  const watchDisabled = status !== "ready";
  const statusText =
    status === "preparing"
      ? t("locationRewardPreparing")
      : status === "loadFailed"
        ? t("rewardAdLoadFailed")
        : status === "unavailable" || status === "retryable"
          ? t("locationRewardUnavailable")
          : "";

  useEffect(() => {
    if (!visible) return;
    const subscription = BackHandler.addEventListener(
      "hardwareBackPress",
      () => {
        onClose();
        return true;
      },
    );
    return () => subscription.remove();
  }, [onClose, visible]);

  if (!visible) return null;

  const preparing = status === "preparing" || status === "loadFailed";
  const watchLabel = preparing
    ? t("rewardAdPreparingLabel")
    : isLocation && language === "ko"
      ? "광고 보기"
      : t("watchAd");

  return (
    <View style={styles.overlayFill}>
      <View
        style={[
          styles.backdrop,
          {
            paddingTop: insets.top + 12,
            paddingBottom: insets.bottom + 12,
            paddingLeft: insets.left + 24,
            paddingRight: insets.right + 24,
          },
        ]}
        collapsable={false}
      >
        <View style={styles.card} accessibilityViewIsModal>
          <ScrollView style={styles.cardScroll} bounces={false}>
            <LinearGradient
              colors={["#2B7FFF", "#AD46FF"]}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={styles.header}
            >
              <TouchableOpacity
                style={styles.closeButton}
                accessibilityRole="button"
                accessibilityLabel={t("filterClose")}
                onPress={onClose}
                activeOpacity={0.8}
                hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
              >
                <Ionicons name="close" size={20} color="#FFFFFF" />
              </TouchableOpacity>
              <View style={styles.giftCircle}>
                <Ionicons name="gift" size={36} color="#FFFFFF" />
              </View>
              <Text style={styles.title} textBreakStrategy="balanced">
                {isLocation ? t("locationRewardTitle") : t("rewardPopupTitle")}
              </Text>
            </LinearGradient>
            <View style={styles.body}>
              {isLocation ? (
                <Text
                  style={[
                    styles.locationDescription,
                    language === "ja" && styles.locationDescriptionJa,
                  ]}
                >
                  {t("locationRewardDescription")}
                </Text>
              ) : (
                BENEFITS.map((benefit) => (
                  <View key={benefit.labelKey} style={styles.benefitRow}>
                    <View
                      style={[
                        styles.benefitIcon,
                        { backgroundColor: benefit.color },
                      ]}
                    >
                      <Ionicons name={benefit.icon} size={18} color="#FFFFFF" />
                    </View>
                    <Text style={styles.benefitLabel}>
                      {t(benefit.labelKey)}
                    </Text>
                  </View>
                ))
              )}
              <View style={styles.adStatus}>
                {statusText ? (
                  <Text
                    accessibilityLiveRegion="polite"
                    style={styles.adStatusText}
                  >
                    {statusText}
                  </Text>
                ) : null}
              </View>
              <TouchableOpacity
                activeOpacity={0.75}
                onPress={onWatchAd}
                disabled={watchDisabled}
                accessibilityRole="button"
                accessibilityState={{ disabled: watchDisabled }}
                style={[
                  styles.watchButtonWrap,
                  watchDisabled && styles.disabledWatchButton,
                ]}
              >
                <LinearGradient
                  colors={["#2B7FFF", "#AD46FF"]}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 0 }}
                  style={styles.watchButton}
                >
                  {status === "presenting" ? (
                    <ActivityIndicator color="#FFFFFF" />
                  ) : (
                    <>
                      <Ionicons name="play" size={18} color="#FFFFFF" />
                      <Text style={styles.watchButtonText}>{watchLabel}</Text>
                    </>
                  )}
                </LinearGradient>
              </TouchableOpacity>
              <TouchableOpacity
                accessibilityRole="button"
                onPress={onUpgrade}
                disabled={status === "presenting"}
                activeOpacity={0.8}
                style={[styles.watchButton, styles.upgradeButton]}
              >
                <Text style={[styles.watchButtonText, styles.upgradeText]}>
                  {PRO_TEXT[language].upgrade}
                </Text>
              </TouchableOpacity>
              <View style={styles.retrySlot}>
                {(status === "retryable" || status === "loadFailed") && (
                  <TouchableOpacity
                    accessibilityRole="button"
                    onPress={onRetry}
                    style={styles.retryButton}
                  >
                    <Text style={styles.retryText}>{t("rewardAdRetry")}</Text>
                  </TouchableOpacity>
                )}
              </View>
            </View>
          </ScrollView>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  overlayFill: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 9999,
    elevation: 9999,
  },
  backdrop: {
    flex: 1,
    backgroundColor: rewardBackdropColor,
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 24,
  },
  card: {
    width: "100%",
    maxWidth: 420,
    borderRadius: 28,
    overflow: "hidden",
    backgroundColor: "#FFFFFF",
    flexShrink: 1,
  },
  cardScroll: {
    flexGrow: 0,
    flexShrink: 1,
  },
  locationDescription: {
    color: "#1F2937",
    fontSize: 16,
    lineHeight: 23,
    textAlign: "center",
  },
  locationDescriptionJa: {
    fontSize: 15,
  },
  adStatus: {
    minHeight: 66,
    justifyContent: "center",
    paddingVertical: 6,
  },
  adStatusText: {
    color: "#57615C",
    fontSize: 14,
    lineHeight: 19,
    textAlign: "center",
  },
  disabledWatchButton: {
    opacity: 0.55,
  },
  retrySlot: {
    minHeight: 48,
  },
  retryButton: {
    minHeight: 48,
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 12,
  },
  retryText: {
    color: "#245DC1",
    fontSize: 16,
    fontWeight: "700",
    textAlign: "center",
  },
  header: {
    paddingTop: 28,
    paddingBottom: 32,
    paddingHorizontal: 24,
    alignItems: "center",
  },
  closeButton: {
    position: "absolute",
    top: 16,
    right: 16,
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: "rgba(255,255,255,0.25)",
    justifyContent: "center",
    alignItems: "center",
  },
  giftCircle: {
    width: 84,
    height: 84,
    borderRadius: 42,
    backgroundColor: "rgba(255,255,255,0.22)",
    justifyContent: "center",
    alignItems: "center",
    marginBottom: 18,
  },
  title: {
    color: "#FFFFFF",
    fontSize: 22,
    fontWeight: "800",
    textAlign: "center",
    lineHeight: 30,
  },
  body: {
    paddingHorizontal: 20,
    paddingTop: 20,
    paddingBottom: 24,
  },
  benefitRow: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#F7F5FC",
    borderRadius: 16,
    paddingVertical: 16,
    paddingHorizontal: 16,
    marginBottom: 14,
  },
  benefitIcon: {
    width: 36,
    height: 36,
    borderRadius: 18,
    justifyContent: "center",
    alignItems: "center",
    marginRight: 14,
  },
  benefitLabel: {
    flex: 1,
    fontSize: 17,
    fontWeight: "700",
    color: "#1F2937",
  },
  watchButtonWrap: {
    marginTop: 6,
  },
  upgradeButton: {
    marginTop: 12,
    backgroundColor: "#F7F5FC",
    borderWidth: 1,
    borderColor: "#C4B5FD",
  },
  upgradeText: {
    color: "#5B3D99",
  },
  watchButton: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 18,
    minHeight: 56,
    paddingHorizontal: 14,
    paddingVertical: 16,
    gap: 8,
  },
  watchButtonText: {
    color: "#FFFFFF",
    fontSize: 18,
    fontWeight: "800",
    flexShrink: 1,
    textAlign: "center",
  },
});
