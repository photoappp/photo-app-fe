import {
  createPhotoSelectionStore,
  type PhotoSelectionStore,
} from "@/lib/photoSelectionStore";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useFocusEffect } from "@react-navigation/native";
import * as MediaLibrary from "expo-media-library";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { Photo } from "@/types/Photo";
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

// Only the header subscribes to scrolling. Home and the photo list stay mounted.
function createGridRange() {
  let current = { start: 0, end: 0 };
  const listeners = new Set<() => void>();
  return {
    read: () => current,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    update(next: typeof current) {
      if (current.start === next.start && current.end === next.end) return;
      current = next;
      listeners.forEach((notify) => notify());
    },
  };
}

function VisiblePhotoButton({
  range,
  photos,
  store,
  disabled,
  onSelect,
}: {
  range: ReturnType<typeof createGridRange>;
  photos: Photo[];
  store: PhotoSelectionStore;
  disabled: boolean;
  onSelect: (ids: string[], all: boolean) => void;
}) {
  const { t, language } = useI18n();
  const selected = useSyncExternalStore(
    store.subscribe,
    store.read,
    store.read,
  );
  const { start, end } = useSyncExternalStore(
    range.subscribe,
    range.read,
    range.read,
  );
  const visibleIds = photos
    .slice(start, end)
    .flatMap((p) => (p.assetId ? [p.assetId] : []));
  const all =
    selected !== null &&
    selected.size > 0 &&
    selected.size === visibleIds.length &&
    visibleIds.every((id) => selected.has(id));
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled || !visibleIds.length}
      onPress={() => onSelect(visibleIds, all)}
      style={({ pressed }) => [
        styles.action,
        styles.selectAll,
        pressed && styles.selectAllPressed,
        (disabled || !visibleIds.length) && styles.dim,
      ]}
    >
      <Text
        numberOfLines={1}
        adjustsFontSizeToFit
        style={[styles.label, styles.selectAllLabel]}
      >
        {all
          ? t("clearPhotoSelection")
          : t("selectVisiblePhotos").replace(
              "{count}",
              visibleIds.length.toLocaleString(language),
            )}
      </Text>
    </Pressable>
  );
}

type Options = {
  filterKey: string;
  disabled: boolean;
  photos: Photo[];
  readMatches: (ids: string[]) => Promise<Set<string> | null>;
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
  photos,
  readMatches,
  onDeleted,
}: Options) {
  const { t, language } = useI18n();
  const [store] = useState(createPhotoSelectionStore);
  const { replace: setSelected } = store;
  const [busy, setBusy] = useState(false);
  const locked = useRef(false);
  const generation = useRef(0);
  const active = useSyncExternalStore(
    store.subscribe,
    store.active,
    store.active,
  );
  const [range] = useState(createGridRange);
  const cancel = useCallback(() => {
    if (!locked.current) setSelected(null);
  }, [setSelected]);

  useEffect(() => {
    const version = generation.current;
    setSelected(null);
    return () => {
      generation.current = version + 1;
    };
  }, [filterKey, setSelected]);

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

  const toggle = useCallback(
    (id: string) => {
      if (locked.current) return;
      store.toggle(id);
    },
    [store],
  );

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

  const toggleAll = (visibleIds: string[], all: boolean) => {
    if (locked.current || disabled || !visibleIds.length) return;
    // Replace any off-screen selection. Scrolling never expands this snapshot.
    setSelected(new Set(all ? [] : visibleIds));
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
        if (completed === ids.length) close?.();
        try {
          await onDeleted(ids.slice(0, completed));
        } catch {
          failed = true;
        }
        if (current()) {
          setSelected(
            completed === ids.length ? null : new Set(ids.slice(completed)),
          );
        }
      }
      if (failed) Alert.alert(t("errorTitle"), t("deletePhotosError"));
    });
  };

  return {
    active,
    store,
    updateRange: range.update,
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
        <VisiblePhotoButton
          range={range}
          photos={photos}
          store={store}
          disabled={busy || disabled}
          onSelect={toggleAll}
        />
      </View>
    ) : null,
    deleteButton: active ? (
      <DeleteSelectionButton
        store={store}
        busy={busy}
        disabled={disabled}
        onDelete={remove}
      />
    ) : null,
  };
}

function DeleteSelectionButton({
  store,
  busy,
  disabled,
  onDelete,
}: {
  store: PhotoSelectionStore;
  busy: boolean;
  disabled: boolean;
  onDelete: (ids: string[]) => void;
}) {
  const { t, language } = useI18n();
  const selected = useSyncExternalStore(
    store.subscribe,
    store.read,
    store.read,
  );
  const count = selected?.size ?? 0;
  return (
    <TouchableOpacity
      accessibilityRole="button"
      disabled={!count || busy || disabled}
      onPress={() => {
        if (selected) onDelete(Array.from(selected));
      }}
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
  );
}

const styles = StyleSheet.create({
  actions: { flex: 1, flexDirection: "row", gap: 8, maxWidth: 340 },
  action: {
    flex: 1,
    height: Platform.OS === "android" ? 48 : 44,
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
