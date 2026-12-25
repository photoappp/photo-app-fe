import { Text } from "@/components/FixedText";
import { LinearGradient } from "expo-linear-gradient";
import { Platform, Pressable, StyleSheet, View } from "react-native";

const normalColors = ["#064AD9", "#713CDD"] as const;
const pressedColors = ["#0439A8", "#5729B5"] as const;
const disabledColors = ["#E7ECF5", "#E7ECF5"] as const;
const buttonRadius = 14;
const blue = "#2454D6";

export function FilterActionButton({
  label,
  suffix = "",
  accessibilityLabel,
  onPress,
  selected,
  primary = false,
  disabled = false,
  temporarilyBlocked = false,
}: {
  label: string;
  suffix?: string;
  accessibilityLabel?: string;
  onPress: () => void;
  selected?: boolean;
  primary?: boolean;
  disabled?: boolean;
  temporarilyBlocked?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label + suffix}
      accessibilityState={{
        selected,
        disabled: disabled || temporarilyBlocked,
      }}
      disabled={disabled || temporarilyBlocked}
      hitSlop={{ top: 4, bottom: 4, left: 0, right: 0 }}
      style={primary && !disabled && styles.shadow}
      onPress={onPress}
    >
      {({ pressed }) =>
        primary ? (
          <LinearGradient
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 0 }}
            colors={
              disabled ? disabledColors : pressed ? pressedColors : normalColors
            }
            style={styles.body}
          >
            <View style={styles.side} />
            <Text
              style={[
                styles.label,
                styles.primaryLabel,
                disabled && styles.disabledLabel,
              ]}
            >
              {label}
            </Text>
            <View style={styles.side}>
              {!!suffix && (
                <Text
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  style={[styles.suffix, disabled && styles.disabledLabel]}
                >
                  {suffix.trim()}
                </Text>
              )}
            </View>
          </LinearGradient>
        ) : (
          <View
            style={[
              styles.body,
              styles.secondary,
              pressed && styles.pressed,
              disabled && styles.disabled,
            ]}
          >
            {selected && (
              <View style={[styles.check, disabled && styles.disabledCheck]} />
            )}
            <Text style={[styles.label, disabled && styles.disabledLabel]}>
              {label}
            </Text>
          </View>
        )
      }
    </Pressable>
  );
}

const styles = StyleSheet.create({
  body: {
    minHeight: 48,
    padding: 8,
    flexDirection: "row",
    justifyContent: "center",
    alignItems: "center",
    borderRadius: buttonRadius,
  },
  shadow: {
    borderRadius: buttonRadius,
    ...Platform.select({
      web: { boxShadow: "0 3px 8px rgba(36, 84, 214, 0.18)" },
      android: { elevation: 3, backgroundColor: "#064AD9", shadowColor: blue },
      ios: {
        shadowColor: blue,
        shadowOffset: { width: 0, height: 3 },
        shadowOpacity: 0.18,
        shadowRadius: 4,
      },
    }),
  },
  secondary: {
    backgroundColor: "#EDF2FF",
    borderWidth: 1,
    borderColor: "#C7D7FF",
    gap: 10,
  },
  pressed: { backgroundColor: "#DCE6FF" },
  check: {
    width: 8,
    height: 15,
    marginBottom: 4,
    borderRightWidth: 2.5,
    borderBottomWidth: 2.5,
    borderColor: blue,
    transform: [{ rotate: "45deg" }],
  },
  label: {
    flexShrink: 1,
    fontSize: 16,
    fontWeight: "600",
    color: blue,
    textAlign: "center",
  },
  primaryLabel: { fontWeight: "700", color: "#FFEB3B" },
  side: { flex: 1, minWidth: 0 },
  suffix: {
    marginLeft: 5,
    fontSize: 14,
    fontWeight: "600",
    color: "#FFEB3B",
    textAlign: "left",
  },
  disabled: { backgroundColor: "#E7ECF5", borderColor: "#E7ECF5" },
  disabledCheck: { borderColor: "#475569" },
  disabledLabel: { color: "#475569" },
});
