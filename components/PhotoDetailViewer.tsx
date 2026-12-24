import Ionicons from "@expo/vector-icons/Ionicons";
import { LinearGradient } from "expo-linear-gradient";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type ReactNode,
} from "react";
import {
  Modal,
  Platform,
  StyleSheet,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from "react-native";
/* 2026.11.30 슬라이드쇼 전용 표시(화면 크기 디코딩 + 다음 사진 미리 로드 + 크로스페이드) by yen */
import { Image as ExpoImage } from "expo-image";
/* 2026.11.27 시스템 글꼴 크기 영향 차단(allowFontScaling 기본 false) by yen */
import { Text } from "@/components/FixedText";
import { useI18n } from "@/components/context/useI18n";
import ImageViewing from "react-native-image-viewing";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import IconPlay from "@/assets/icons/ic_play.svg";

/* 2026.11.16 라이브러리의 React 타입 버전 차이로 JSX 컴포넌트 타입 오류(TS2786)가 나 타입만 맞춤(동작 변경 없음) by yen */
/* 2026.12.01 overlay: 사진 보기 화면(Modal) 안에서 사진 위를 덮는 레이어 — patches/react-native-image-viewing에서 추가 by yen */
const ImageViewingComponent = ImageViewing as unknown as ComponentType<
  Parameters<typeof ImageViewing>[0] & { overlay?: ReactNode }
>;

type Props = {
  visible: boolean;
  images: { uri: string; sourceUri?: string }[];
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
  presentationStyle?:
    | "fullScreen"
    | "pageSheet"
    | "formSheet"
    | "overFullScreen";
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
const SLIDESHOW_TRANSITION = {
  duration: 350,
  effect: "cross-dissolve" as const,
};
/* 2026.12.01 슬라이드쇼 → 사진 보기로 돌아갈 때 사진 보기 화면(페이드 인)이 다 뜰 때까지 슬라이드쇼 화면을 유지하는 시간 by yen */
const SLIDESHOW_HANDOFF_MS = 500;
/* 2026.12.01 슬라이드쇼 첫 장 표시 알림이 오지 않을 때 사진 보기 화면을 닫기까지 최대 대기 시간 by yen */
const SLIDESHOW_READY_FALLBACK_MS = 1000;
/* 2026.12.01 사진 보기 → 슬라이드쇼 전환 방식: Android는 두 Modal을 잠깐 겹치고, iOS는 사진 보기 안에 덮는 레이어로 표시 by yen */
const handoffEnabled = Platform.OS === "android";
const overlayMode = Platform.OS === "ios";

function SlideshowStage({
  images,
  index,
  onFirstDisplay,
}: {
  images: { uri: string }[];
  index: number;
  /* 2026.12.01 첫 장이 화면에 그려졌을 때 알림 — 그 뒤에 아래의 사진 보기 화면을 닫음 by yen */
  onFirstDisplay?: () => void;
}) {
  const current = images[index]?.uri;
  const next = images[index + 1]?.uri;
  /* 2026.11.30 첫 장 미리 디코딩(components/SlideshowWarmup.tsx)과 같은 크기를 써야 이미지 캐시가 그대로 재사용됨 by yen */
  const { width, height } = useWindowDimensions();
  const size = { width, height };
  /* 2026.12.01 첫 장은 페이드 없이 바로 표시 — 사진 보기에서 넘어올 때 같은 사진이 검은 화면에서 다시 페이드인되며
     깜박였음. 이후 장부터 크로스페이드 by yen */
  const firstUriRef = useRef(current);
  const transition =
    current === firstUriRef.current ? undefined : SLIDESHOW_TRANSITION;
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
          transition={transition}
          onDisplay={
            current === firstUriRef.current ? onFirstDisplay : undefined
          }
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
  const { t } = useI18n();

  const Header = useMemo(() => {
    const PhotoDetailViewerHeader = () => (
      <View style={styles.header}>
        <View
          style={[styles.headerBar, { paddingTop: Math.max(insets.top, 12) }]}
        >
          {showPrimaryButton ? (
            <TouchableOpacity
              onPress={onPressPrimary}
              style={styles.primarySlot}
              activeOpacity={0.9}
            >
              <LinearGradient
                colors={
                  primaryButtonMode === "pause"
                    ? ["#AD46FF", "#2B7FFF"]
                    : ["#2B7FFF", "#AD46FF"]
                }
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
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel={t("filterClose")}
              onPress={onRequestClose}
              style={styles.closeBtn}
            >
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
  }, [
    insets.top,
    onPressPrimary,
    onRequestClose,
    primaryButtonMode,
    showPrimaryButton,
    showCloseButton,
    t,
  ]);

  const Footer = useMemo(() => {
    const PhotoDetailViewerFooter = () => (
      <View
        style={[styles.footer, { paddingBottom: Math.max(insets.bottom, 16) }]}
      >
        <LinearGradient
          pointerEvents="none"
          colors={["rgba(0,0,0,0)", "rgba(0,0,0,0.35)", "rgba(0,0,0,0.7)"]}
          style={styles.footerGradient}
        />
        <TouchableOpacity
          onPress={onPressShare}
          style={styles.footerAction}
          accessibilityRole="button"
        >
          <Ionicons name="share-outline" size={24} color="#fff" />
        </TouchableOpacity>
        <View style={styles.metaWrap}>
          {!!dateText ? <Text style={styles.metaTxt}>{dateText}</Text> : null}
          {!!locationText ? (
            <Text style={styles.locationTxt}>{locationText}</Text>
          ) : null}
        </View>
        {onPressDelete && Platform.OS !== "web" ? (
          <TouchableOpacity
            onPress={onPressDelete}
            style={styles.footerAction}
            accessibilityRole="button"
            accessibilityLabel={t("delete")}
          >
            <Ionicons name="trash-outline" size={24} color="#fff" />
          </TouchableOpacity>
        ) : (
          <View style={styles.footerAction} />
        )}
      </View>
    );
    PhotoDetailViewerFooter.displayName = "PhotoDetailViewerFooter";
    return PhotoDetailViewerFooter;
  }, [dateText, insets.bottom, locationText, onPressDelete, onPressShare, t]);

  /* 2026.12.01 사진 보기 ↔ 슬라이드쇼 전환 시 홈 화면이 잠깐 보이던 문제 수정(Android).
     두 화면이 서로 다른 Modal이라, 전환할 때 이전 Modal이 바로 닫히고 새 Modal이 페이드로 열리는 사이 홈이 드러났음.
     이제 새 화면이 완전히 뜬 뒤(슬라이드쇼 첫 장이 그려진 뒤, 되돌아갈 때는 잠시 후) 이전 화면을 닫아 두 화면이 잠깐 겹치게 함.
     iOS는 이미 떠 있는 Modal 위에 형제 Modal을 띄울 수 없어(같은 화면에서 이미 다른 화면을 띄우는 중이면 무시됨)
     두 번째 Modal 대신 사진 보기 화면 안에 슬라이드쇼를 덮는 레이어(overlay)로 표시 — 창 전환이 없어 홈이 보이지 않음 by yen */
  /* 슬라이드쇼 첫 장이 실제로 그려졌는지 — 그 전에 사진 보기 화면을 닫으면 잠깐 어두운 화면이 보였음 */
  const [slideshowReady, setSlideshowReady] = useState(false);
  const [slideshowLingering, setSlideshowLingering] = useState(false);
  const slideshowRef = useRef(slideshow);
  slideshowRef.current = slideshow;
  const readyFallbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  /* 슬라이드쇼가 끝난 뒤 늦게 도착한 알림으로 준비 완료가 되지 않도록 재생 중일 때만 반영 */
  const markSlideshowReady = () => {
    if (slideshowRef.current) setSlideshowReady(true);
  };
  /* 직전 렌더에서 사진 보기 화면이 떠 있었는지 — 홈에서 바로 시작한 슬라이드쇼는 사진 보기 화면을 띄우지 않기 위함 */
  const viewerWasVisibleRef = useRef(false);
  const handingOffToSlideshow =
    handoffEnabled &&
    slideshow &&
    !slideshowReady &&
    viewerWasVisibleRef.current;
  const viewerModalVisible = overlayMode
    ? visible
    : visible && (!slideshow || handingOffToSlideshow);
  const slideshowModalVisible =
    !overlayMode &&
    visible &&
    (slideshow || (handoffEnabled && slideshowLingering));

  /* 2026.12.01 슬라이드쇼 화면이 떠 있는 동안 애니메이션 값을 바꾸지 않음 — Android는 떠 있는 Modal의
     animationType이 바뀌면 창을 닫았다가 다시 열어(그 사이 홈 화면이 보임) 열릴 때의 값을 끝까지 유지 by yen */
  /* transparent도 같은 이유로 열릴 때 값을 유지. 사진 보기에서 넘어올 때는 첫 장이 그려질 때까지
     슬라이드쇼 화면을 투명하게 두어 아래의 같은 사진이 계속 보이게 함 by yen */
  const slideshowModeRef = useRef<{
    animationType: typeof animationType;
    transparent: boolean;
    handoff: boolean;
  } | null>(null);
  if (!slideshowModalVisible) {
    slideshowModeRef.current = null;
  } else if (slideshowModeRef.current === null) {
    slideshowModeRef.current = handingOffToSlideshow
      ? { animationType: "none", transparent: true, handoff: true }
      : {
          animationType,
          transparent: presentationStyle === "overFullScreen",
          handoff: false,
        };
  }
  const slideshowBackground =
    slideshowModeRef.current?.handoff && !slideshowReady
      ? "transparent"
      : backgroundColor;

  useEffect(() => {
    viewerWasVisibleRef.current = viewerModalVisible;
  });

  useEffect(() => {
    if (slideshow) {
      setSlideshowLingering(true);
      /* 2026.12.01 iOS 레이어는 Modal onShow가 없으므로 시작 시점부터 최대 대기 시간을 셈 by yen */
      if (overlayMode) {
        if (readyFallbackTimerRef.current)
          clearTimeout(readyFallbackTimerRef.current);
        readyFallbackTimerRef.current = setTimeout(
          markSlideshowReady,
          SLIDESHOW_READY_FALLBACK_MS,
        );
      }
      return;
    }
    if (readyFallbackTimerRef.current)
      clearTimeout(readyFallbackTimerRef.current);
    setSlideshowReady(false);
    /* 사진 보기 화면이 슬라이드쇼 위에 다시 뜰 시간을 준 뒤 슬라이드쇼 화면을 닫음 */
    const timer = setTimeout(
      () => setSlideshowLingering(false),
      SLIDESHOW_HANDOFF_MS,
    );
    return () => clearTimeout(timer);
  }, [slideshow]);

  return (
    <>
      {/* 2026.11.30 슬라이드쇼 중에는 같은 헤더/푸터를 쓰는 전용 화면으로 표시 by yen */}
      {slideshowModalVisible ? (
        <Modal
          visible
          transparent={
            slideshowModeRef.current?.transparent ??
            presentationStyle === "overFullScreen"
          }
          presentationStyle={presentationStyle}
          /* 2026.12.01 사진 보기에서 넘어올 때는 같은 사진 위로 바로 뜨도록 애니메이션 없음 by yen */
          animationType={
            slideshowModeRef.current?.animationType ?? animationType
          }
          /* 첫 장 표시 알림이 오지 않는 경우(로드 실패 등)를 대비해 창이 뜬 뒤 잠시 후에도 준비 완료로 처리 */
          onShow={() => {
            if (readyFallbackTimerRef.current)
              clearTimeout(readyFallbackTimerRef.current);
            readyFallbackTimerRef.current = setTimeout(
              markSlideshowReady,
              SLIDESHOW_READY_FALLBACK_MS,
            );
          }}
          onRequestClose={onRequestClose}
          statusBarTranslucent={
            Platform.OS === "android" && Platform.Version < 35
          }
          supportedOrientations={["portrait"]}
          hardwareAccelerated
        >
          <View
            style={[
              styles.slideshowRoot,
              { backgroundColor: slideshowBackground },
            ]}
          >
            <SlideshowStage
              images={images}
              index={imageIndex}
              onFirstDisplay={markSlideshowReady}
            />
            <Header />
            <View style={styles.slideshowFooter}>
              <Footer />
            </View>
          </View>
        </Modal>
      ) : null}
      <ImageViewingComponent
        images={images}
        keyExtractor={(_, index) =>
          images[index].sourceUri ?? images[index].uri
        }
        imageIndex={imageIndex}
        visible={viewerModalVisible}
        onRequestClose={onRequestClose}
        onImageIndexChange={onImageIndexChange}
        HeaderComponent={Header}
        FooterComponent={Footer}
        backgroundColor={backgroundColor}
        animationType={animationType}
        presentationStyle={presentationStyle}
        swipeToCloseEnabled={false}
        doubleTapToZoomEnabled
        /* 2026.12.01 iOS 슬라이드쇼 — 사진 보기 화면 위를 덮어 표시(끝나면 레이어만 사라지고 아래 사진 보기가 그대로 보임) by yen */
        overlay={
          overlayMode && slideshow ? (
            /* 첫 장이 그려질 때까지 투명 — 그동안 아래 사진 보기의 같은 사진이 보여 어두운 깜박임이 없음 */
            <View
              style={[
                StyleSheet.absoluteFill,
                {
                  backgroundColor: slideshowReady
                    ? backgroundColor
                    : "transparent",
                },
              ]}
            >
              <SlideshowStage
                images={images}
                index={imageIndex}
                onFirstDisplay={markSlideshowReady}
              />
              <Header />
              <View style={styles.slideshowFooter}>
                <Footer />
              </View>
            </View>
          ) : undefined
        }
      />
    </>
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
  footerGradient: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    height: 120,
  },
  footer: {
    width: "100%",
    paddingHorizontal: 16,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  footerAction: {
    width: 48,
    height: 48,
    alignItems: "center",
    justifyContent: "center",
  },
  metaWrap: { flex: 1, alignItems: "center" },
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
