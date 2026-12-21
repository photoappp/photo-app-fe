import { Text } from "@/components/FixedText";
import { LinearGradient } from "expo-linear-gradient";
import { Pressable, StyleSheet, View } from "react-native";

const normalColors = ["#064AD9", "#713CDD"] as const;
const pressedColors = ["#0439A8", "#5729B5"] as const;
const lightColors = ["#205DDD", "#804FE0"] as const;
const lightPressedColors = ["#1D4DB1", "#683EBC"] as const;
const disabledColors = ["#E7ECF5", "#E7ECF5"] as const;
const buttonRadius = 15;
const accentYellow = "#FFEB3B";

export function FilterActionButton({
  label,
  onPress,
  selected,
  outlined = false,
  lighter = false,
  disabled = false,
  temporarilyBlocked = false,
}: {
  label: string;
  onPress: () => void;
  selected?: boolean;
  outlined?: boolean;
  lighter?: boolean;
  disabled?: boolean;
  temporarilyBlocked?: boolean;
}) {
  const idleGradient = lighter ? lightColors : normalColors;
  const pressedGradient = lighter ? lightPressedColors : pressedColors;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{
        selected,
        disabled: disabled || temporarilyBlocked,
      }}
      disabled={disabled || temporarilyBlocked}
      hitSlop={{ top: 4, bottom: 4, left: 0, right: 0 }}
      onPress={onPress}
    >
      {({ pressed }) => (
        <LinearGradient
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 0 }}
          colors={
            disabled ? disabledColors : pressed ? pressedGradient : idleGradient
          }
          style={styles.body}
        >
          <Text
            style={[
              styles.label,
              pressed && styles.pressedLabel,
              selected && styles.selectedLabel,
              disabled && styles.disabledLabel,
            ]}
          >
            {label}
          </Text>
          {outlined && <View pointerEvents="none" style={styles.outline} />}
        </LinearGradient>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  body: {
    minHeight: 44,
    padding: 8,
    justifyContent: "center",
    alignItems: "center",
    borderRadius: buttonRadius,
  },
  outline: {
    ...StyleSheet.absoluteFillObject,
    borderRadius: buttonRadius,
    borderWidth: 2,
    borderColor: accentYellow,
  },
  label: {
    fontSize: 15,
    fontWeight: "400",
    color: "#FFFFFF",
    textAlign: "center",
  },
  pressedLabel: { color: "#DCEAFF", fontWeight: "700" },
  selectedLabel: { color: accentYellow },
  disabledLabel: { color: "#475569" },
});
