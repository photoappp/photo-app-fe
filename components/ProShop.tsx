import Ionicons from "@expo/vector-icons/Ionicons";
import { useCallback } from "react";
import { useFocusEffect } from "@react-navigation/native";
import {
  ActivityIndicator,
  BackHandler,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { PRO_TEXT } from "@/constants/pro";
import { displayPrice } from "@/lib/proStore";
import { useLanguage } from "./context/LanguageContext";
import { useTheme } from "./context/ThemeContext";
import { Text } from "./FixedText";
import { proStore, usePro } from "./usePro";
import { TRANSLATIONS } from "@/constants/Translations";

export default function ProShop({ back }: { back: () => void }) {
  const { language } = useLanguage();
  const t = PRO_TEXT[language];
  const { colors, isDarkTheme } = useTheme();
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const size = Math.min(96, width * 0.2, height * 0.1);
  const ink = { color: colors.text };
  const accent = isDarkTheme ? "#EADDFF" : "#6750A4";
  const borderColor = isDarkTheme ? "#49454f" : "#ddd9e4";
  const { owned, pending, known, busy, quote, notice } = usePro();
  useFocusEffect(
    useCallback(() => {
      proStore.shop(true);
      const sub = BackHandler.addEventListener("hardwareBackPress", () => {
        back();
        return true;
      });
      return () => {
        sub.remove();
        proStore.shop(false);
      };
    }, [back]),
  );
  const disabled = owned || pending || busy || !quote || !known;
  const purchaseLabel = owned ? t.owned : pending ? t.pending : t.buy;
  const retry = !known || (!quote && !owned) || notice === "failed";
  return (
    <View
      style={{
        flex: 1,
        backgroundColor: colors.background,
        paddingTop: insets.top,
        paddingBottom: insets.bottom,
        paddingLeft: insets.left,
        paddingRight: insets.right,
      }}
    >
      <View style={[s.header, { borderColor }]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={TRANSLATIONS[language].settingsBack}
          style={({ pressed }) => [s.back, pressed && s.pressed]}
          onPress={back}
        >
          <Image
            style={{ height: 24, width: 24, tintColor: colors.text }}
            source={require("../assets/icons/icon_arrow_back_DT_xxhdpi.png")}
          />
        </Pressable>
        <Text style={[s.bold, ink, { fontSize: width >= 768 ? 28 : 22 }]}>
          {t.shop}
        </Text>
      </View>
      <ScrollView contentContainerStyle={s.content}>
        <View
          style={[
            s.card,
            { borderColor, backgroundColor: isDarkTheme ? "#222" : "white" },
          ]}
        >
          <View style={s.product}>
            <Image
              style={{ width: size, height: size }}
              source={require("../assets/images/pro-cup.png")}
            />
            <View style={{ flex: 1 }}>
              <Text style={[s.bold, ink]}>PicQly Pro</Text>
              <Text
                textBreakStrategy="balanced"
                style={[s.caption, { color: colors.secondary }]}
              >
                {t.intro}
              </Text>
            </View>
          </View>
          <View style={[s.benefits, { borderColor }]}>
            {[t.ads, t.map, t.location].map((label) => (
              <View key={label} style={s.line}>
                <Ionicons
                  name="checkmark-circle-outline"
                  size={20}
                  color={accent}
                />
                <Text textBreakStrategy="balanced" style={[s.feature, ink]}>
                  {label}
                </Text>
              </View>
            ))}
          </View>
          {!owned && (
            <View style={s.price}>
              {quote ? (
                <Text style={[s.bold, ink, { fontSize: 20 }]}>
                  {displayPrice(quote)}
                </Text>
              ) : busy ? (
                <ActivityIndicator color={accent} />
              ) : (
                <Text style={ink}>{t.unavailable}</Text>
              )}
            </View>
          )}
          <Pressable
            accessibilityRole="button"
            disabled={disabled}
            accessibilityLabel={purchaseLabel}
            accessibilityState={{ disabled, busy: busy || undefined }}
            onPress={() => quote && proStore.buy(quote)}
            style={({ pressed }) => [
              s.purchase,
              { opacity: pressed ? 0.75 : disabled && !owned ? 0.65 : 1 },
            ]}
          >
            <Text style={[s.bold, { color: "#fff" }]}>{purchaseLabel}</Text>
          </Pressable>
        </View>
        {notice && (
          <Text accessibilityLiveRegion="polite" style={[s.note, ink]}>
            {t[notice]}
          </Text>
        )}
        <View style={s.actions}>
          {retry && (
            <Pressable
              accessibilityRole="button"
              disabled={busy}
              style={({ pressed }) => [s.action, pressed && s.pressed]}
              onPress={proStore.retry}
            >
              <Text style={[s.bold, { color: accent }]}>{t.retry}</Text>
            </Pressable>
          )}
          <Pressable
            accessibilityRole="button"
            disabled={busy}
            style={({ pressed }) => [s.action, pressed && s.pressed]}
            onPress={proStore.restore}
          >
            <Text style={[s.bold, { color: accent }]}>{t.restore}</Text>
          </Pressable>
        </View>
        {busy && quote && <ActivityIndicator color={accent} />}
      </ScrollView>
    </View>
  );
}
const s = StyleSheet.create({
  header: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 10,
    paddingTop: 10,
    paddingBottom: 20,
    borderBottomWidth: 1,
  },
  back: {
    width: 48,
    height: 48,
    justifyContent: "center",
    alignItems: "center",
  },
  bold: { fontSize: 16, fontWeight: "700" },
  content: { width: "100%", maxWidth: 560, alignSelf: "center", padding: 20 },
  card: {
    borderRadius: 16,
    borderWidth: 1,
    elevation: 4,
    shadowColor: "#18122E",
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.12,
    shadowRadius: 8,
  },
  product: { flexDirection: "row", alignItems: "center", padding: 16, gap: 16 },
  caption: { marginTop: 6, fontSize: 13, lineHeight: 19 },
  benefits: {
    marginHorizontal: 20,
    borderTopWidth: 1,
    paddingVertical: 18,
    gap: 14,
  },
  line: { flexDirection: "row", alignItems: "center", gap: 10 },
  feature: { flex: 1, fontSize: 15, lineHeight: 22 },
  price: {
    minHeight: 30,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 6,
    marginBottom: 18,
  },
  purchase: {
    backgroundColor: "#6750A4",
    padding: 16,
    alignItems: "center",
    borderBottomLeftRadius: 15,
    borderBottomRightRadius: 15,
  },
  note: {
    marginTop: 20,
    paddingHorizontal: 4,
    textAlign: "center",
    fontSize: 13,
    lineHeight: 20,
  },
  actions: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "center",
    marginTop: 8,
  },
  action: {
    minWidth: 48,
    minHeight: 48,
    paddingHorizontal: 12,
    justifyContent: "center",
  },
  pressed: { opacity: 0.6 },
});
