import { useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Modal,
  Pressable,
  StyleSheet,
  View,
  useWindowDimensions,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { FilterActionButton } from "./FilterActionButton";
import { Text } from "@/components/FixedText";
import { useUserData } from "@/components/context/UserDataContext";
import { useI18n } from "@/components/context/useI18n";
import {
  citiesFor,
  indexPlaces,
  changePlaceDraft,
  canDeselectAll,
  emptyPlaceDraft,
  describePlaceChoice,
  type PlaceDraft,
  type PlaceChoice,
  type PlaceOption,
} from "@/lib/locationSelection";
import type { LocationFilterState } from "@/lib/photoFilters";
import { useMatchCount, type CountProps } from "./useMatchCount";
import type { Photo } from "@/types/Photo";

export type LocationPickerData = CountProps & {
  locationSelection: LocationFilterState;
};
type Props = LocationPickerData & {
  visible: boolean;
  onClose: () => void;
  onDismiss?: () => void;
  photos: Photo[];
  isPreparing?: boolean;
  updatingPlaces?: boolean;
  availablePlaces?: PlaceOption[];
  searching?: boolean;
  onSelectionChange: (selection: Required<LocationFilterState>) => void;
  onGate?: () => Promise<boolean>;
};

type Axis = keyof PlaceChoice;
const axes = ["countries", "cities"] as const;

export default function LocationSelector(props: Props) {
  const {
    visible,
    onDismiss,
    onClose,
    onGate,
    locationSelection,
    photos,
    availablePlaces,
    searching,
    isPreparing,
    updatingPlaces,
  } = props;
  const { t } = useI18n();
  const { incrementLocationFilter } = useUserData();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const [edited, setEdited] = useState<PlaceDraft | null>(null);
  const initial = useMemo<PlaceDraft>(
    () => ({
      cityMemory: locationSelection.cityMemory,
      choice: {
        countries: locationSelection.countries,
        cities: locationSelection.cities,
      },
      all: {
        countries:
          !locationSelection.noLocations && !locationSelection.countries.length,
        cities:
          !locationSelection.noLocations && !locationSelection.cities.length,
      },
    }),
    [locationSelection],
  );
  const current = edited ?? initial;
  const { choice: draft, all: allChecked } = current;
  const applying = useRef(false);
  useEffect(() => {
    if (!visible) {
      setEdited(null);
      applying.current = false;
    }
  }, [visible]);
  const noLocation = t("othersNoLocation");
  const fallback = availablePlaces?.length ? null : photos;
  const index = useMemo(
    () =>
      indexPlaces(
        !visible
          ? []
          : fallback
            ? fallback.map((photo) => ({
                country: photo.country ?? "",
                city: photo.city ?? photo.cityApprox ?? null,
              }))
            : (availablePlaces ?? []),
        noLocation,
      ),
    [visible, fallback, availablePlaces, noLocation],
  );
  const cities = useMemo(
    () => citiesFor(index, draft.countries, allChecked.countries),
    [index, draft.countries, allChecked.countries],
  );
  const empty = emptyPlaceDraft(current, cities.length > 0);
  const noLocations =
    !allChecked.countries &&
    !draft.countries.length &&
    ((!allChecked.cities && !draft.cities.length) || !cities.length);
  const incomplete = empty && !noLocations;
  const countLabel = useMatchCount(
    props,
    visible && !isPreparing && !empty ? draft : null,
    availablePlaces,
    updatingPlaces,
  );
  const checkedValues = useMemo(
    () => ({
      countries: new Set(
        allChecked.countries ? index.countries : draft.countries,
      ),
      cities: new Set(allChecked.cities ? cities : draft.cities),
    }),
    [allChecked, cities, draft, index],
  );
  const gated = async (action: () => void) => {
    if (onGate && !(await onGate())) {
      onClose();
      return;
    }
    action();
  };
  const toggle = (axis: Axis, value?: string) =>
    void gated(() =>
      setEdited((prev) =>
        changePlaceDraft(index, prev ?? initial, axis, value),
      ),
    );
  const apply = () => {
    if (applying.current || searching || isPreparing || incomplete) return;
    applying.current = true;
    void gated(() => {
      const { countries, cities } = draft;
      incrementLocationFilter();
      props.onSelectionChange({
        cityMemory: current.cityMemory ?? [],
        countries,
        cities,
        noLocations,
        locationLabel: describePlaceChoice(draft, t),
      });
      onClose();
    }).finally(() => {
      applying.current = false;
    });
  };
  const blocked = !!(searching || isPreparing);
  const compact = height - insets.top - insets.bottom < 490;
  return (
    <Modal
      transparent
      visible={visible}
      animationType="slide"
      onDismiss={onDismiss}
      onRequestClose={onClose}
    >
      <View style={[styles.overlay, { paddingTop: Math.max(8, insets.top) }]}>
        <Pressable
          style={StyleSheet.absoluteFill}
          accessible={false}
          onPress={onClose}
        />
        <View
          accessibilityViewIsModal
          style={[
            styles.sheet,
            {
              height: Math.min(
                height - insets.top - 8,
                Math.round(height * 0.9),
                880,
              ),
              paddingBottom: Math.max(insets.bottom, compact ? 6 : 16),
              paddingHorizontal: Math.max(18, insets.left, insets.right),
            },
          ]}
        >
          <View style={[styles.titleRow, compact && { height: 48 }]}>
            <Text accessibilityRole="header" style={styles.title}>
              {t("selectLocation")}
            </Text>
            {updatingPlaces && !isPreparing && (
              <ActivityIndicator
                color="#383838"
                accessibilityLabel={t("preparingLocationList")}
              />
            )}
            <Pressable
              accessibilityLabel={t("filterClose")}
              accessibilityRole="button"
              onPress={onClose}
              style={({ pressed }) => [styles.close, pressed && styles.pressed]}
            >
              <Text style={styles.cross}>×</Text>
            </Pressable>
          </View>
          {isPreparing ? (
            <View style={styles.loading}>
              <ActivityIndicator size="large" color="#333" />
              <Text style={styles.label}>{t("preparingLocationList")}</Text>
            </View>
          ) : (
            <View style={styles.columns}>
              {axes.map((axis) => (
                <View key={axis} style={styles.column}>
                  <View style={styles.section}>
                    <Text accessibilityRole="header" style={styles.heading}>
                      {t(axis === "countries" ? "country" : "city")}
                    </Text>
                  </View>
                  <FlatList
                    style={styles.list}
                    data={axis === "countries" ? index.countries : cities}
                    extraData={checkedValues[axis]}
                    keyExtractor={(value) => value}
                    renderItem={({ item: value }) => {
                      const checked = checkedValues[axis].has(value);
                      return (
                        <Pressable
                          accessibilityRole="checkbox"
                          accessibilityState={{ checked }}
                          onPress={() => toggle(axis, value)}
                          style={({ pressed }) => [
                            styles.row,
                            pressed && styles.pressed,
                          ]}
                        >
                          <View style={[styles.box, checked && styles.checked]}>
                            {checked && <View style={styles.tick} />}
                          </View>
                          <Text
                            style={[styles.label, checked && styles.emphasis]}
                          >
                            {value}
                          </Text>
                        </Pressable>
                      );
                    }}
                  />
                </View>
              ))}
              <View pointerEvents="none" style={styles.divider} />
            </View>
          )}
          <View style={[styles.footer, compact && { paddingTop: 6 }]}>
            <View style={styles.columnActions}>
              {axes.map((axis) => {
                const values = axis === "countries" ? index.countries : cities;
                const action = canDeselectAll(values, current, axis)
                  ? t("clearPhotoSelection")
                  : t("selectAllPlaces");
                return (
                  <View key={axis} style={styles.column}>
                    <FilterActionButton
                      label={action}
                      accessibilityLabel={
                        t(axis === "countries" ? "country" : "city") +
                        ", " +
                        action
                      }
                      disabled={blocked || !values.length}
                      onPress={() => toggle(axis)}
                    />
                  </View>
                );
              })}
            </View>
            <FilterActionButton
              label={
                searching
                  ? t("searching")
                  : t("viewResults") + (empty ? " (0)" : countLabel)
              }
              primary
              disabled={blocked || incomplete}
              onPress={apply}
            />
          </View>
        </View>
      </View>
    </Modal>
  );
}
const ink = "#161412";
const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.4)",
    justifyContent: "flex-end",
    alignItems: "center",
  },
  sheet: {
    width: "100%",
    maxWidth: 680,
    backgroundColor: "#fff",
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    overflow: "hidden",
  },
  titleRow: { height: 76, flexDirection: "row", alignItems: "center", gap: 12 },
  title: {
    flex: 1,
    fontSize: 28,
    fontWeight: "600",
    letterSpacing: -0.8,
    color: ink,
  },
  close: {
    height: 48,
    width: 48,
    borderRadius: 24,
    backgroundColor: "#f6f6f5",
    justifyContent: "center",
    alignItems: "center",
  },
  cross: { fontSize: 26, lineHeight: 30, color: ink },
  columns: { flex: 1, minHeight: 0, flexDirection: "row", gap: 24 },
  column: { flex: 1, minWidth: 0 },
  list: { flex: 1, minHeight: 0 },
  loading: { flex: 1, justifyContent: "center", alignItems: "center", gap: 12 },
  section: { minHeight: 58, justifyContent: "center" },
  heading: {
    flexShrink: 1,
    fontSize: 19,
    fontWeight: "600",
    color: ink,
    letterSpacing: -0.35,
  },
  divider: {
    position: "absolute",
    top: 10,
    bottom: 0,
    left: "50%",
    width: 1,
    backgroundColor: "#e8e8e6",
  },
  row: {
    minHeight: 48,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingVertical: 8,
    paddingRight: 4,
  },
  label: { fontSize: 16, lineHeight: 21, flexShrink: 1, color: ink },
  emphasis: { fontWeight: "500" },
  box: {
    width: 21,
    height: 21,
    borderWidth: 1.2,
    borderColor: "#878787",
    borderRadius: 5,
    alignItems: "center",
    justifyContent: "center",
  },
  checked: { backgroundColor: ink, borderColor: ink },
  tick: {
    width: 7,
    height: 13,
    borderRightWidth: 2,
    borderBottomWidth: 2,
    borderColor: "white",
    marginBottom: 3,
    transform: [{ rotate: "45deg" }],
  },
  columnActions: { flexDirection: "row", gap: 10 },
  footer: { paddingTop: 10, gap: 10 },
  pressed: { backgroundColor: "#ececec" },
});
