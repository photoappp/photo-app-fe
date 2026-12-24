import { useMemo, useRef, type ReactNode } from "react";
import {
  Modal,
  PanResponder,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { Text } from "@/components/FixedText";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import ICON_CLOSE from "@/assets/icons/ic_close.svg";
import { filterPresetColors } from "@/constants/Colors";
const FILTER_SHEET_GAP = 10;

export function FilterSheet({
  visible,
  title,
  closeLabel,
  onClose,
  onInteraction,
  onDismiss,
  children,
  footer,
}: {
  visible: boolean;
  title: string;
  closeLabel: string;
  onInteraction?: () => void;
  onDismiss: () => void;
  onClose: (source: string) => void;
  children: ReactNode;
  footer: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  const horizontalPadding = {
    paddingLeft: Math.max(14, insets.left),
    paddingRight: Math.max(14, insets.right),
  };
  const scrollRef = useRef<ScrollView>(null);
  const scrollMetrics = useRef({
    contentHeight: 0,
    viewportHeight: 0,
    offset: 0,
    dragStart: 0,
  });
  const footerDrag = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponderCapture: (_, { dx, dy }) => {
          const { contentHeight, viewportHeight } = scrollMetrics.current;
          // Tolerate small finger movements while still capturing intentional swipes.
          return (
            viewportHeight > 0 &&
            contentHeight > viewportHeight &&
            Math.abs(dy) > 12 &&
            Math.abs(dy) > Math.abs(dx)
          );
        },
        onPanResponderGrant: () => {
          scrollMetrics.current.dragStart = scrollMetrics.current.offset;
        },
        onPanResponderMove: (_, { dy }) => {
          const { contentHeight, viewportHeight, dragStart } =
            scrollMetrics.current;
          const maxOffset = Math.max(0, contentHeight - viewportHeight);
          const y = Math.max(0, Math.min(maxOffset, dragStart - dy));
          scrollRef.current?.scrollTo({ y, animated: false });
        },
      }),
    [],
  );

  return (
    <Modal
      visible={visible}
      onDismiss={onDismiss}
      transparent
      animationType="slide"
      onRequestClose={() => onClose("request")}
    >
      <View
        onTouchStart={onInteraction}
        style={[styles.modalBackdrop, { paddingTop: Math.max(12, insets.top) }]}
      >
        <Pressable
          style={StyleSheet.absoluteFill}
          accessible={false}
          onPress={() => onClose("backdrop")}
        />
        <View style={styles.sheet} accessibilityViewIsModal>
          <ScrollView
            ref={scrollRef}
            style={styles.sheetScroll}
            bounces={false}
            nestedScrollEnabled
            showsVerticalScrollIndicator={false}
            onLayout={(event) => {
              scrollMetrics.current.viewportHeight =
                event.nativeEvent.layout.height;
            }}
            onContentSizeChange={(_, height) => {
              scrollMetrics.current.contentHeight = height;
            }}
            onScroll={(event) => {
              scrollMetrics.current.offset = event.nativeEvent.contentOffset.y;
            }}
            scrollEventThrottle={16}
            contentContainerStyle={[styles.sheetContent, horizontalPadding]}
          >
            <View style={styles.sheetHeader}>
              <Text style={styles.sheetTitle}>{title}</Text>
              <Pressable
                style={({ pressed }) => [
                  styles.sheetClose,
                  pressed && styles.closePressed,
                ]}
                accessibilityRole="button"
                accessibilityLabel={closeLabel}
                onPress={() => onClose("header")}
              >
                <ICON_CLOSE width={32} height={32} />
              </Pressable>
            </View>
            {children}
          </ScrollView>
          <View
            style={[
              styles.sheetFooter,
              horizontalPadding,
              { paddingBottom: Math.max(14, insets.bottom + 8) },
            ]}
            {...footerDrag.panHandlers}
          >
            {footer}
          </View>
        </View>
      </View>
    </Modal>
  );
}

export function FilterButton({
  label,
  onPress,
  selected,
}: {
  label: string;
  onPress: () => void;
  selected: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      hitSlop={{ left: 4, right: 4, top: 0, bottom: 0 }}
      onPress={onPress}
      style={styles.pairedBtn}
    >
      {({ pressed }) => (
        <View
          style={[
            styles.filterButtonBody,
            selected ? styles.presetSelected : styles.presetIdle,
            pressed &&
              (selected
                ? styles.presetSelectedPressed
                : styles.presetIdlePressed),
          ]}
        >
          <Text
            style={[
              styles.presetTxt,
              selected ? styles.presetSelectedText : styles.presetIdleText,
            ]}
          >
            {label}
          </Text>
        </View>
      )}
    </Pressable>
  );
}

export function FilterRow({
  icon,
  label,
  value,
  emptySelection = false,
  onPress,
  disabled = false,
}: {
  icon: ReactNode;
  label: string;
  value: string;
  emptySelection?: boolean;
  onPress: () => void;
  disabled?: boolean;
}) {
  return (
    <Pressable
      style={styles.filterRow}
      hitSlop={{ top: 5, bottom: 5, left: 0, right: 0 }}
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={`${label}, ${value}`}
      accessibilityState={{ disabled }}
    >
      {({ pressed }) => (
        <>
          {icon}
          <View
            style={[
              styles.filterCard,
              disabled && styles.filterCardNoShadow,
              pressed && !disabled && styles.filterCardPressed,
            ]}
          >
            <Text
              style={[styles.filterValue, emptySelection && styles.emptyValue]}
              numberOfLines={1}
            >
              {value}
            </Text>
            {disabled && <View style={styles.disabledCardOverlay} />}
          </View>
        </>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  filterCard: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#fff",
    borderWidth: 1,
    borderColor: "#E2E8F2",
    paddingHorizontal: 14,
    height: 50,
    borderRadius: 12,
    elevation: 1,
    shadowColor: "#000",
    shadowOpacity: 0.06,
    shadowOffset: { width: 0, height: 1 },
    shadowRadius: 3,
    flex: 1,
  },
  filterCardPressed: {
    backgroundColor: "#F0F4FF",
  },
  emptyValue: { color: "#C0392B" },
  filterValue: {
    fontSize: 12.5,
    color: "#000",
    flex: 1,
    textAlign: "center",
  },
  filterPanel: {
    //borderTopWidth: 1,
    //borderColor: '#eee',
    //backgroundColor: '#fff',
    paddingHorizontal: 0,
    paddingTop: 0,
    paddingBottom: 0,
  },
  filterRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    marginBottom: 12,
  },
  disabledCardOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "rgba(229, 231, 235, 0.85)",
    borderRadius: 12,
  },
  filterCardNoShadow: {
    elevation: 0,
    shadowOpacity: 0,
  },
  modalBackdrop: {
    flex: 1,
    justifyContent: "flex-end",
    alignItems: "center",
    backgroundColor: "rgba(23,33,51,0.40)",
  },
  sheet: {
    width: "100%",
    maxWidth: 800,
    maxHeight: "100%",
    flexShrink: 1,
    backgroundColor: "#FFF",
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    overflow: "hidden",
  },
  sheetScroll: { flexGrow: 0, flexShrink: 1 },
  sheetContent: { paddingHorizontal: 14, paddingTop: 8, gap: FILTER_SHEET_GAP },
  sheetFooter: {
    flexShrink: 0,
    paddingTop: FILTER_SHEET_GAP,
    gap: FILTER_SHEET_GAP,
  },
  sheetHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    // Cancel the content gap after the header while keeping the close hit area.
    marginBottom: -FILTER_SHEET_GAP,
  },
  sheetTitle: {
    flex: 1,
    fontWeight: "700",
    fontSize: 20,
    color: "#273247",
    top: 3,
  },
  sheetClose: {
    width: 48,
    height: 48,
    alignItems: "center",
    justifyContent: "center",
  },
  closePressed: { opacity: 0.6 },
  sheetRow: { flexDirection: "row", gap: 10 },
  pairedBtn: { flex: 1, minWidth: 0, borderRadius: 15 },
  presetTxt: {
    textAlign: "center",
    fontSize: 15,
    fontWeight: "600",
    color: "#FFF",
  },
  /* 2026.12.01 선택된 프리셋: 연한 파랑 배경 + 얇은 #2B7FFF 테두리 + #2B7FFF 글자 by yen */
  presetSelected: {
    backgroundColor: filterPresetColors.selected,
    borderWidth: 1,
    borderColor: filterPresetColors.selectedBorder,
  },
  presetSelectedText: { color: filterPresetColors.selectedText },
  presetSelectedPressed: {
    backgroundColor: filterPresetColors.selectedPressed,
  },
  presetIdle: { backgroundColor: filterPresetColors.idle },
  presetIdlePressed: { backgroundColor: filterPresetColors.idlePressed },
  presetIdleText: { color: filterPresetColors.idleText },
  filterButtonBody: {
    flexGrow: 1,
    minHeight: 48,
    paddingVertical: 10,
    paddingHorizontal: 8,
    borderRadius: 15,
    justifyContent: "center",
    alignItems: "center",
  },
  searchHintTxt: {
    marginTop: 8,
    textAlign: "center",
    color: "#C0392B",
    fontSize: 12,
  },
});

export { styles as filterStyles };
