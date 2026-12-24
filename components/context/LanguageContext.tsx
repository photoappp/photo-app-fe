import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { Platform, Pressable, StyleSheet, View } from "react-native";
import * as RNLocalize from "react-native-localize";
import { Text } from "@/components/FixedText";
import {
  isSupportedLanguage,
  translateText,
  type SupportedLanguage,
} from "@/constants/Translations";

const LANGUAGE_STORAGE_KEY = "appLanguage";
type LanguageState =
  | { status: "loading" }
  | { status: "ready"; language: SupportedLanguage }
  | { status: "error"; noticeLanguage: SupportedLanguage };

const LanguageContext = createContext<
  | {
      language: SupportedLanguage;
      setLanguage: (language: string | null) => void;
    }
  | undefined
>(undefined);

function detectDeviceLanguage(): SupportedLanguage {
  // The installed web adapter drops subtags after the second segment.
  const webTag =
    Platform.OS === "web" ? globalThis.navigator?.language : undefined;
  const primary = webTag ? undefined : RNLocalize.getLocales()[0];
  const subtags = (webTag ?? primary?.languageTag ?? "")
    .trim()
    .replace(/_/g, "-")
    .toLowerCase()
    .split("-");
  const language =
    primary?.languageCode.trim().toLowerCase().split(/[-_]/)[0] || subtags[0];
  const script =
    primary?.scriptCode?.trim().toLowerCase() ||
    (/^[a-z]{4}$/.test(subtags[1] ?? "") ? subtags[1] : undefined);
  const region =
    primary?.countryCode?.trim().toUpperCase() ||
    subtags
      .slice(script ? 2 : 1)
      .find((part) => /^[a-z]{2}$/.test(part))
      ?.toUpperCase();

  let candidate = language;
  if (language === "zh") {
    if (script === "hant") candidate = "zh-Hant";
    else if (script === "hans") candidate = "zh-Hans";
    else if (script) candidate = "en";
    else
      candidate =
        region === "TW" || region === "HK" || region === "MO"
          ? "zh-Hant"
          : "zh-Hans";
  }
  return isSupportedLanguage(candidate) ? candidate : "en";
}

export function LanguageProvider({
  children,
  onResolved,
}: {
  children: ReactNode;
  onResolved: () => void;
}) {
  const [state, setState] = useState<LanguageState>({ status: "loading" });

  useEffect(() => {
    let cancelled = false;
    const resolve = async () => {
      try {
        const stored = await AsyncStorage.getItem(LANGUAGE_STORAGE_KEY);
        if (cancelled) return;
        if (stored !== null && !isSupportedLanguage(stored)) {
          throw new Error(
            "Saved appLanguage is not a supported canonical language.",
          );
        }
        setState({
          status: "ready",
          language: stored ?? detectDeviceLanguage(),
        });
      } catch (error) {
        if (cancelled) return;
        console.error(
          "[Language] Could not load the language preference.",
          error,
        );
        let noticeLanguage: SupportedLanguage = "en";
        try {
          noticeLanguage = detectDeviceLanguage();
        } catch (localeError) {
          console.error(
            "[Language] Could not read the device locale.",
            localeError,
          );
        }
        setState({ status: "error", noticeLanguage });
      }
    };
    void resolve();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (state.status !== "loading") onResolved();
  }, [state.status, onResolved]);

  if (state.status === "loading") return null;
  if (state.status === "error") {
    return (
      <View style={styles.errorScreen}>
        <Text style={styles.errorText}>
          {translateText(state.noticeLanguage, "languageLoadFailed")}
        </Text>
        <Pressable
          style={({ pressed }) => [styles.button, pressed && styles.pressed]}
          accessibilityRole="button"
          onPress={() => {
            try {
              setState({ status: "ready", language: detectDeviceLanguage() });
            } catch (error) {
              console.error(
                "[Language] Could not read the device locale.",
                error,
              );
            }
          }}
        >
          <Text style={styles.buttonText}>
            {translateText(state.noticeLanguage, "continueWithDeviceLanguage")}
          </Text>
        </Pressable>
      </View>
    );
  }

  const setLanguage = (language: string | null) => {
    if (!language || !isSupportedLanguage(language)) {
      console.error("[Language] Rejected an unsupported language selection.");
      return;
    }
    setState({ status: "ready", language });
    void AsyncStorage.setItem(LANGUAGE_STORAGE_KEY, language).catch((error) => {
      console.error(
        "[Language] Could not save the language preference.",
        error,
      );
    });
  };

  return (
    <LanguageContext.Provider value={{ language: state.language, setLanguage }}>
      {children}
    </LanguageContext.Provider>
  );
}

export function useLanguage() {
  const context = useContext(LanguageContext);
  if (!context)
    throw new Error("useLanguage must be used within LanguageProvider");
  return context;
}

const styles = StyleSheet.create({
  errorScreen: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 16,
    padding: 24,
    backgroundColor: "#FFFFFF",
  },
  errorText: { color: "#273247", fontSize: 17, textAlign: "center" },
  pressed: { opacity: 0.7 },
  button: {
    minHeight: 48,
    justifyContent: "center",
    padding: 12,
    borderRadius: 12,
    backgroundColor: "#255ACA",
  },
  buttonText: {
    color: "#FFFFFF",
    fontSize: 15,
    fontWeight: "600",
    textAlign: "center",
  },
});
