import Ionicons from "@expo/vector-icons/Ionicons";
import { useFocusEffect } from "@react-navigation/native";
import * as MediaLibrary from "expo-media-library";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  BackHandler,
  Platform,
  Pressable,
  StyleSheet,
  TouchableOpacity,
  View,
} from "react-native";
import { Text } from "./FixedText";
import { useI18n } from "./context/useI18n";

type Options = {
  filterKey: string;
  disabled: boolean;
  total: number | null;
  readMatches: (ids?: string[]) => Promise<Set<string> | null>;
  onDeleted: (ids: string[]) => Promise<void>;
};

function confirmDeletion(
  title: string,
  message: string,
  cancel: string,
  remove: string,
) {
  return new Promise<boolean>((resolve) => {
    Alert.alert(
      title,
      message,
      [
        { text: cancel, style: "cancel", onPress: () => resolve(false) },
        { text: remove, style: "destructive", onPress: () => resolve(true) },
      ],
      { cancelable: true, onDismiss: () => resolve(false) },
    );
  });
}

export function usePhotoSelection({
  filterKey,
  disabled,
  total,
  readMatches,
  onDeleted,
}: Options) {
  const { t, language } = useI18n();
  const [selected, setSelected] = useState<Set<string> | null>(null);
  const [busy, setBusy] = useState(false);
  const locked = useRef(false);
  const generation = useRef(0);
  const active = selected !== null;
  const count = selected?.size ?? 0;
  const all = count > 0 && count === total;
  const cancel = useCallback(() => {
    if (!locked.current) setSelected(null);
  }, []);

  useEffect(() => {
    const version = generation.current;
    setSelected(null);
    return () => {
      generation.current = version + 1;
    };
  }, [filterKey]);

  useFocusEffect(
    useCallback(() => {
      if (!active) return;
      const subscription = BackHandler.addEventListener(
        "hardwareBackPress",
        () => {
          cancel();
          return true;
        },
      );
      return () => subscription.remove();
    }, [active, cancel]),
  );

  const toggle = useCallback((id: string) => {
    if (locked.current) return;
    setSelected((previous) => {
      const next = new Set(previous);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }, []);

  const run = async (action: (current: () => boolean) => Promise<void>) => {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    const version = generation.current;
    try {
      await action(() => generation.current === version);
    } finally {
      locked.current = false;
      setBusy(false);
    }
  };

  const toggleAll = () => {
    if (locked.current) return;
    if (all) {
      setSelected(new Set());
      return;
    }
    if (!total) return;
    void run(async (current) => {
      const matches = await readMatches().catch(() => null);
      if (!current()) return;
      if (!matches || matches.size !== total) {
        Alert.alert(t("errorTitle"), t("deleteTargetsError"));
        return;
      }
      setSelected(matches);
    });
  };

  const remove = (ids: string[], close?: () => void) => {
    if (!ids.length || Platform.OS === "web") return;
    void run(async (current) => {
      const single = ids.length === 1;
      const confirmed = await confirmDeletion(
        single
          ? t("deletePhotoTitle")
          : t("deletePhotosTitle").replace(
              "{count}",
              ids.length.toLocaleString(language),
            ),
        t(single ? "deletePhotoConfirm" : "deletePhotosConfirm"),
        t("cancel"),
        t("delete"),
      );
      if (!confirmed || !current()) return;
      // Never expand the confirmed snapshot to include newly indexed photos.
      const matches = close ? null : await readMatches(ids).catch(() => null);
      if (!current()) return;
      if (
        (!close && (!matches || ids.some((id) => !matches.has(id)))) ||
        ids.some(
          (id) => !id || (Platform.OS === "android" && !/^\d+$/.test(id)),
        )
      ) {
        Alert.alert(t("errorTitle"), t("deleteTargetsError"));
        return;
      }
      // Keep Android MediaStore requests bounded. Never repeat a failed batch.
      const size = Platform.OS === "android" ? 500 : ids.length;
      let completed = 0;
      let failed = false;
      try {
        for (let start = 0; start < ids.length && current(); start += size) {
          const batch = ids.slice(start, start + size);
          if (!(await MediaLibrary.deleteAssetsAsync(batch))) {
            failed = true;
            break;
          }
          completed += batch.length;
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : "";
        failed =
          !message.includes("User didn't grant write permission") &&
          !/PHPhotosErrorDomain.*3072|user cancel/i.test(message);
      }
      if (completed) {
        if (completed === ids.length) {
          close?.();
          setSelected(null);
        } else {
          setSelected(new Set(ids.slice(completed)));
        }
        try {
          await onDeleted(ids.slice(0, completed));
        } catch {
          failed = true;
        }
      }
      if (failed) Alert.alert(t("errorTitle"), t("deletePhotosError"));
    });
  };

  return {
    active,
    selected,
    toggle: disabled || Platform.OS === "web" ? undefined : toggle,
    deleteOne: (id: string, close: () => void) => remove([id], close),
    header: active ? (
      <View style={styles.actions}>
        <Pressable
          accessibilityRole="button"
          disabled={busy}
          onPress={cancel}
          style={({ pressed }) => [
            styles.action,
            pressed && styles.cancelPressed,
            busy && styles.dim,
          ]}
        >
          <Text numberOfLines={1} adjustsFontSizeToFit style={styles.label}>
            {t("cancel")}
          </Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          disabled={busy || disabled || !total}
          onPress={toggleAll}
          style={({ pressed }) => [
            styles.action,
            styles.selectAll,
            pressed && styles.selectAllPressed,
            (busy || disabled || !total) && styles.dim,
          ]}
        >
          <Text
            numberOfLines={1}
            adjustsFontSizeToFit
            style={[styles.label, styles.selectAllLabel]}
          >
            {t(all ? "clearPhotoSelection" : "selectAllPhotos")}
          </Text>
        </Pressable>
      </View>
    ) : null,
    deleteButton: active ? (
      <TouchableOpacity
        accessibilityRole="button"
        disabled={!count || busy || disabled}
        onPress={() => remove(Array.from(selected))}
        style={[styles.remove, (!count || disabled) && styles.dim]}
      >
        {busy ? (
          <ActivityIndicator color="#fff" />
        ) : (
          <>
            <Ionicons name="trash-outline" color="#fff" size={22} />
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              style={styles.removeLabel}
            >
              {t("deleteSelection").replace(
                "{count}",
                count.toLocaleString(language),
              )}
            </Text>
          </>
        )}
      </TouchableOpacity>
    ) : null,
  };
}

const styles = StyleSheet.create({
  actions: { flex: 1, flexDirection: "row", gap: 8, maxWidth: 340 },
  action: {
    flex: 1,
    height: 44,
    paddingHorizontal: 6,
    borderRadius: 14,
    backgroundColor: "#FFFFFF",
    justifyContent: "center",
    alignItems: "center",
  },
  cancelPressed: { backgroundColor: "#E2E8F0" },
  selectAll: { flex: 1.5, backgroundColor: "#DBEAFE" },
  selectAllPressed: { backgroundColor: "#BFDBFE" },
  label: {
    maxWidth: "100%",
    color: "#374151",
    fontSize: 16,
    fontWeight: "600",
  },
  selectAllLabel: { color: "#2563EB" },
  dim: { opacity: 0.45 },
  remove: {
    height: Platform.OS === "android" ? 50 : 46,
    marginBottom: 12,
    borderRadius: 14,
    backgroundColor: "#D82030",
    flexDirection: "row",
    gap: 6,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 8,
  },
  removeLabel: {
    flexShrink: 1,
    fontSize: 17,
    color: "#fff",
    fontWeight: "700",
  },
});
