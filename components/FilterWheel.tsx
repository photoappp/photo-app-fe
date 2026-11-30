import { useLayoutEffect, useRef } from "react";
import { Platform, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Text } from "@/components/FixedText";

const ROW_HEIGHT = Platform.OS === "android" ? 48 : 44;
const SECONDARY_TEXT_COLOR = "#626F84";

type Props = {
  label: string;
  accessibilityLabel: string;
  values: readonly number[];
  value: number;
  onChange: (value: number) => void;
  onScrolling: (active: boolean) => void;
  resetKey: number;
  format?: (value: number) => string;
};

/** Drags over a wheel adjust that value. Adjacent space scrolls the sheet. */
export default function FilterWheel({
  label,
  accessibilityLabel,
  values,
  value,
  onChange,
  onScrolling,
  resetKey,
  format = String,
}: Props) {
  const index = values.indexOf(value);
  const list = useRef<ScrollView>(null);
  const scrolling = useRef(false);
  const webSettleTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const initialOffset = useRef({ x: 0, y: index * ROW_HEIGHT });

  useLayoutEffect(() => {
    if (scrolling.current) {
      scrolling.current = false;
      onScrolling(false);
    }
    list.current?.scrollTo({ y: index * ROW_HEIGHT, animated: false });
    return () => clearTimeout(webSettleTimer.current);
    // A new preset must clear a pending drag even when it selects the same item.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index, resetKey, values.length]);

  const select = (nextIndex: number) => {
    const clamped = Math.max(0, Math.min(values.length - 1, nextIndex));
    scrolling.current = false;
    clearTimeout(webSettleTimer.current);
    onScrolling(false);
    list.current?.scrollTo({ y: clamped * ROW_HEIGHT, animated: false });
    const selected = values[clamped];
    if (selected !== undefined && selected !== value) onChange(selected);
  };

  const settle = (offset: number) => {
    if (scrolling.current) select(Math.round(offset / ROW_HEIGHT));
  };

  const startScrolling = () => {
    if (scrolling.current) return;
    scrolling.current = true;
    onScrolling(true);
  };

  return (
    <View style={styles.column}>
      <Text style={styles.caption}>{label}</Text>
      <View style={styles.track}>
        <View pointerEvents="none" style={styles.selection} />
        <ScrollView
          ref={list}
          contentOffset={initialOffset.current}
          contentContainerStyle={styles.rows}
          nestedScrollEnabled
          bounces={false}
          overScrollMode="never"
          showsVerticalScrollIndicator={false}
          snapToInterval={ROW_HEIGHT}
          decelerationRate="fast"
          scrollEventThrottle={Platform.OS === "web" ? 16 : undefined}
          onScroll={Platform.OS === "web" ? ({ nativeEvent }) => {
            const offset = nativeEvent.contentOffset.y;
            if (!scrolling.current && Math.abs(offset - index * ROW_HEIGHT) < 1) return;
            startScrolling();
            clearTimeout(webSettleTimer.current);
            webSettleTimer.current = setTimeout(() => settle(offset), 120);
          } : undefined}
          accessibilityRole="adjustable"
          accessibilityLabel={accessibilityLabel}
          accessibilityValue={{ text: format(value) }}
          accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
          onAccessibilityAction={({ nativeEvent }) => {
            if (nativeEvent.actionName === "increment") select(index + 1);
            if (nativeEvent.actionName === "decrement") select(index - 1);
          }}
          onScrollBeginDrag={startScrolling}
          onScrollEndDrag={({ nativeEvent }) => {
            if (!nativeEvent.velocity?.y) {
              settle(nativeEvent.targetContentOffset?.y ?? nativeEvent.contentOffset.y);
            }
          }}
          onMomentumScrollEnd={({ nativeEvent }) => settle(nativeEvent.contentOffset.y)}
        >
          {values.map((item, itemIndex) => (
            <Pressable
              key={item}
              accessible={false}
              importantForAccessibility="no-hide-descendants"
              onPress={() => select(itemIndex)}
              style={styles.item}
            >
              <Text style={[styles.value, item === value && styles.selectedValue]}>
                {format(item)}
              </Text>
            </Pressable>
          ))}
        </ScrollView>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  column: { flex: 1, minWidth: 0 },
  caption: { color: SECONDARY_TEXT_COLOR, fontSize: 12, marginBottom: 4, textAlign: "center" },
  track: { height: ROW_HEIGHT * 3, overflow: "hidden", borderRadius: 12, backgroundColor: "#F8FAFC" },
  selection: {
    position: "absolute", top: ROW_HEIGHT, left: 0, right: 0,
    height: ROW_HEIGHT, backgroundColor: "#E9EFFE",
  },
  rows: { paddingVertical: ROW_HEIGHT },
  item: { height: ROW_HEIGHT, justifyContent: "center" },
  value: { fontSize: 21, textAlign: "center", color: SECONDARY_TEXT_COLOR, fontVariant: ["tabular-nums"] },
  selectedValue: { color: "#23304B", fontWeight: "700" },
});
