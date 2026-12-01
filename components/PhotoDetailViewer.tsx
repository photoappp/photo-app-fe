import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { useMemo, type ComponentType } from "react";
import {
  Modal,
  StyleSheet,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from "react-native";
/* 2026.11.30 슬라이드쇼 전용 표시(화면 크기 디코딩 + 다음 사진 미리 로드 + 크로스페이드) by yen */
import { Image as ExpoImage } from "expo-image";
/* 2026.11.27 시스템 글꼴 크기 영향 차단(allowFontScaling 기본 false) by yen */
import { Text } from "@/components/FixedText";
import ImageViewing from "react-native-image-viewing";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import IconPlay from "@/assets/icons/ic_play.svg";

/* 2026.11.16 라이브러리의 React 타입 버전 차이로 JSX 컴포넌트 타입 오류(TS2786)가 나 타입만 맞춤(동작 변경 없음) by yen */
const ImageViewingComponent = ImageViewing as unknown as ComponentType<
  Parameters<typeof ImageViewing>[0]
>;

type Props = {
  visible: boolean;
  images: Array<{ uri: string }>;
  imageIndex: number;
  onImageIndexChange?: (index: number) => void;
  onRequestClose: () => void;
  onPressPrimary?: () => void;
  primaryButtonMode?: "play" | "pause";
  /* 2026.10.25 슬라이드쇼 재생 중에는 일시정지 버튼 없이 닫기만 노출하기 위해 추가 by Claude */
  showPrimaryButton?: boolean;
  showCloseButton?: boolean;
  backgroundColor?: string;
  animationType?: "none" | "slide" | "fade";
  presentationStyle?: "fullScreen" | "pageSheet" | "formSheet" | "overFullScreen";
  dateText?: string;
  locationText?: string;
  onPressShare?: () => void;
  onPressDelete?: () => void;
  /* 2026.11.30 슬라이드쇼 재생 중 여부 — true면 react-native-image-viewing 대신 슬라이드쇼 전용 화면으로 표시 by yen */
  slideshow?: boolean;
};

/* 2026.11.30 슬라이드쇼 깜박임 수정: 기존 뷰어는 장마다 원본(12MP 등)을 그 순간에 디코딩해
   검은 화면+로딩 표시 후 페이드인되는 깜박임이 있었음(에뮬레이터 측정: 시작 시 약 1.25초 검은 화면).
   expo-image로 화면 크기에 맞춰 디코딩하고, 다음 사진을 같은 크기로 미리 로드(숨김 레이어)해 두며,
   사진이 바뀔 때는 새 사진이 준비된 뒤 크로스페이드(이전 사진을 유지한 채 전환)되도록 함 by yen */
const SLIDESHOW_TRANSITION = { duration: 350, effect: "cross-dissolve" as const };

function SlideshowStage({ images, index }: { images: { uri: string }[]; index: number }) {
  const current = images[index]?.uri;
  const next = images[index + 1]?.uri;
  /* 2026.11.30 첫 장 미리 디코딩(components/SlideshowWarmup.tsx)과 같은 크기를 써야 이미지 캐시가 그대로 재사용됨 by yen */
  const { width, height } = useWindowDimensions();
  const size = { width, height };
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      {next ? (
        /* 다음 사진을 같은 크기로 미리 디코딩해 메모리 캐시에 올려 둠(보이지 않음) */
        <ExpoImage
          source={{ uri: next }}
          style={[styles.stageImage, size, styles.preloadLayer]}
          contentFit="contain"
          /* 2026.11.30 기본값(disk)은 디코딩된 이미지를 메모리에 남기지 않아 미리 로드가 재사용되지 않음(iOS) — 메모리 캐시 사용 by yen */
          cachePolicy="memory-disk"
        />
      ) : null}
      {current ? (
        <ExpoImage
          source={{ uri: current }}
          style={[styles.stageImage, size]}
          contentFit="contain"
          cachePolicy="memory-disk"
          transition={SLIDESHOW_TRANSITION}
        />
      ) : null}
    </View>
  );
}

export default function PhotoDetailViewer({
  visible,
  images,
  imageIndex,
  onImageIndexChange,
  onRequestClose,
  onPressPrimary,
  primaryButtonMode = "play",
  showPrimaryButton = true,
  showCloseButton = true,
  backgroundColor = "rgba(0,0,0,0.98)",
  animationType = "fade",
  presentationStyle,
  dateText,
  locationText,
  onPressShare,
  onPressDelete,
  slideshow = false,
}: Props) {
  const insets = useSafeAreaInsets();

  const Header = useMemo(
    () => {
      const PhotoDetailViewerHeader = () => (
        <View style={styles.header}>
          <View
            style={[
              styles.headerBar,
              { paddingTop: Math.max(insets.top, 12) },
            ]}
          >
            {showPrimaryButton ? (
              <TouchableOpacity
                onPress={onPressPrimary}
                style={styles.primarySlot}
                activeOpacity={0.9}
              >
                <LinearGradient
                  colors={primaryButtonMode === "pause" ? ["#AD46FF", "#2B7FFF"] : ["#2B7FFF", "#AD46FF"]}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 0 }}
                  style={styles.primaryBg}
                >
                  {primaryButtonMode === "pause" ? (
                    <Text style={styles.pauseTxt}>Ⅱ</Text>
                  ) : (
                    <IconPlay width={18} height={18} color="#FFF" />
                  )}
                </LinearGradient>
              </TouchableOpacity>
            ) : (
              /* 자리만 차지하는 placeholder — headerBar가 space-between이라
                 이게 없으면 닫기 버튼이 왼쪽으로 끌려온다 by Claude */
              <View style={styles.primarySlotPlaceholder} />
            )}
            {showCloseButton ? (
              <TouchableOpacity onPress={onRequestClose} style={styles.closeBtn}>
                <Text style={styles.closeTxt}>✕</Text>
              </TouchableOpacity>
            ) : (
              <View style={styles.closeBtnPlaceholder} />
            )}
          </View>
        </View>
      );
      PhotoDetailViewerHeader.displayName = "PhotoDetailViewerHeader";
      return PhotoDetailViewerHeader;
    },
    [
      insets.top,
      onPressPrimary,
      onRequestClose,
      primaryButtonMode,
      showPrimaryButton,
      showCloseButton,
    ]
  );

  const Footer = useMemo(
    () => {
      const PhotoDetailViewerFooter = () => (
        <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom, 16) }]}>
          <TouchableOpacity onPress={onPressShare}>
            <Ionicons name="share-outline" size={24} color="#fff" />
          </TouchableOpacity>
          <View style={styles.metaWrap}>
            {!!dateText ? <Text style={styles.metaTxt}>{dateText}</Text> : null}
            {!!locationText ? <Text style={styles.locationTxt}>{locationText}</Text> : null}
          </View>
          <TouchableOpacity onPress={onPressDelete}>
            <Ionicons name="trash-outline" size={24} color="#fff" />
          </TouchableOpacity>
        </View>
      );
      PhotoDetailViewerFooter.displayName = "PhotoDetailViewerFooter";
      return PhotoDetailViewerFooter;
    },
    [dateText, insets.bottom, locationText, onPressDelete, onPressShare]
  );

  /* 2026.11.30 슬라이드쇼 중에는 같은 헤더/푸터를 쓰는 전용 화면으로 표시 by yen */
  if (slideshow) {
    if (!visible) return null;
    return (
      <Modal
        visible={visible}
        transparent={presentationStyle === "overFullScreen"}
        presentationStyle={presentationStyle}
        animationType={animationType}
        onRequestClose={onRequestClose}
        statusBarTranslucent
        supportedOrientations={["portrait"]}
        hardwareAccelerated
      >
        <View style={[styles.slideshowRoot, { backgroundColor }]}>
          <SlideshowStage images={images} index={imageIndex} />
          <Header />
          <View style={styles.slideshowFooter}>
            <Footer />
          </View>
        </View>
      </Modal>
    );
  }

  return (
    <ImageViewingComponent
      images={images}
      imageIndex={imageIndex}
      visible={visible}
      onRequestClose={onRequestClose}
      onImageIndexChange={onImageIndexChange}
      HeaderComponent={Header}
      FooterComponent={Footer}
      backgroundColor={backgroundColor}
      animationType={animationType}
      presentationStyle={presentationStyle}
      swipeToCloseEnabled={false}
      doubleTapToZoomEnabled
    />
  );
}

const styles = StyleSheet.create({
  /* 2026.11.30 슬라이드쇼 화면 by yen */
  slideshowRoot: {
    flex: 1,
  },
  slideshowFooter: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
  },
  preloadLayer: {
    opacity: 0,
  },
  stageImage: {
    position: "absolute",
    top: 0,
    left: 0,
  },
  header: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 10,
  },
  headerBar: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    paddingHorizontal: 16,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  primarySlot: {
    width: 108,
    height: 52,
    borderRadius: 16,
  },
  primaryBg: {
    width: "100%",
    height: "100%",
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
  },
  pauseTxt: {
    color: "#FFFFFF",
    fontSize: 22,
    fontWeight: "800",
    lineHeight: 22,
  },
  closeBtn: {
    width: 52,
    height: 52,
    borderRadius: 26,
    borderWidth: 1,
    borderColor: "rgba(173,70,255,0.5)",
    backgroundColor: "rgba(16,16,18,0.6)",
    alignItems: "center",
    justifyContent: "center",
  },
  closeTxt: {
    color: "#D9D9FF",
    fontSize: 24,
    fontWeight: "300",
  },
  closeBtnPlaceholder: {
    width: 52,
    height: 52,
  },
  /* 2026.10.25 primarySlot과 같은 크기의 빈 자리 by Claude */
  primarySlotPlaceholder: {
    width: 108,
    height: 52,
  },
  footer: {
    width: "100%",
    paddingHorizontal: 28,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  metaWrap: {
    flex: 1,
    alignItems: "center",
    paddingHorizontal: 12,
  },
  metaTxt: {
    color: "#fff",
    fontSize: 18,
    fontWeight: "700",
    textAlign: "center",
  },
  locationTxt: {
    color: "#fff",
    fontSize: 18,
    fontWeight: "700",
    textAlign: "center",
  },
});
