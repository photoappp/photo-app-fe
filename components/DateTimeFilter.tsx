// DateTimeFilter.tsx
import { useFocusEffect } from "@react-navigation/native";
import {
  createSheetTransition,
  DISMISS_MS,
  type SheetKind,
} from "@/lib/filterSheetTransition";
import { Photo } from "@/types/Photo";
import { FilterActionButton } from "./FilterActionButton";
import {
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  AppState,
  BackHandler,
  Modal,
  PanResponder,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
/* 2026.11.27 시스템 글꼴 크기 영향 차단(allowFontScaling 기본 false) by yen */
import { Text } from "@/components/FixedText";
import { DateFilterWheels, TimeFilterWheels } from "./DateTimeFilterWheels";
// 2026-03-03 추가: LocationSelector 컴포넌트 import by yen
import { useSafeAreaInsets } from "react-native-safe-area-context";
import LocationSelector from "./LocationSelector";

import { useUserData } from "@/components/context/UserDataContext";
import { useI18n } from "@/components/context/useI18n";

import ICON_CLOSE from "@/assets/icons/ic_close.svg";
import ICON_DATE from "@/assets/icons/ic_date.svg";
import ICON_LOCATION from "@/assets/icons/ic_location.svg";
import ICON_TIME from "@/assets/icons/ic_time.svg";
import { clampToToday, shiftMonthsClamped } from "@/components/dateUtil";
import { filterPresetColors } from "@/constants/Colors";
import { shiftLocalDay } from "@/lib/photoDateTime";
import { recordAnalyticsEvent } from "@/lib/analytics";

const pad = (n: number) => `${n}`.padStart(2, "0");
const fmtDate = (d: Date) =>
  `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())}`;
const fmtTime = (m: number) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;

const today = clampToToday(new Date());
const recent31DaysStart = new Date(
  today.getFullYear(),
  today.getMonth(),
  today.getDate() - 30,
);

type DateTimeFilterValue = {
  dateStart: Date;
  dateEnd: Date;
  timeStart: number; // 0~1439
  timeEnd: number;
};

type DateTimeFilterProps = {
  value?: DateTimeFilterValue;
  onChange?: (value: DateTimeFilterValue) => void;
  photos: Photo[]; // add photos here
  /* 2026.04.22 All Dates 선택 시 실제 사진첩 최저 날짜를 외부(DB 우선)에서 주입받아 1970 고정 범위를 제거하기 위해 비동기 resolver prop을 추가 by June */
  resolveOldestPhotoDate?: () => Promise<Date | null>;
  /* 2026.05.28 위치 목록이 아직 인덱싱/지오코딩 중일 때 바텀시트 안에서 명확한 안내를 보여주기 위한 상태 by June */
  locationPreparing?: boolean;
  updatingPlaces?: boolean;
  /* 2026.10.19 DB 전체에서 구성한 장소 목록 by Claude */
  availablePlaces?: { country: string; city: string | null }[];
  onOpenLocationRequest?: () => boolean | Promise<boolean>;
  locationOpenToken?: number;
  interactionBlocked?: boolean;
  interactionBlockedReason?: string;
  /* 2026.10.19 검색 진행 중이면 시트의 Search 버튼을 비활성화하고 'Searching…'으로 표시 by Claude */
  searching?: boolean;
  /* 2026.11.04 Screenshots 선택 중에는 위치 조건을 쓰지 않으므로 Location 행을 비활성(회색) 처리 by yen */
  onInteraction?: () => void;
  locationDisabled?: boolean;
  onLocationChange: (value: {
    countries: string[];
    cities: string[];
    locationLabel: string;
  }) => void;
  /* 2026.06.23 [포인트3] 위치 메뉴 내부 버튼용 리워드 게이트 콜백을 LocationSelector로 전달 by yen */
  onLocationGate?: () => Promise<boolean>;
  locationUnlockedUntil: number;
};

type TimePreset = {
  label: string;
  s: number; // start minute (0~1439)
  e: number; // end minute (0~1439)
};

const PRESETS: TimePreset[] = [
  { label: "00:00–05:59", s: 0, e: 6 * 60 - 1 }, // 00:00 – 05:59
  { label: "06:00–11:59", s: 6 * 60, e: 12 * 60 - 1 }, // 06:00 – 11:59
  { label: "12:00–17:59", s: 12 * 60, e: 18 * 60 - 1 }, // 12:00 – 17:59
  { label: "18:00–23:59", s: 18 * 60, e: 24 * 60 - 1 }, // 18:00 – 23:59
];
const ALL_TIME_PRESET = { s: 0, e: 1439 };

type DatePreset = {
  key:
    | "one_year_ago"
    | "past_12_months"
    | "one_month_ago"
    | "past_30_days"
    | "one_week_ago"
    | "past_7_days"
    | "all_times";
  getRange: (now: Date) => { start: Date; end: Date };
};

const DATE_PRESETS: DatePreset[] = [
  {
    key: "one_year_ago",
    getRange: (now) => {
      const d = shiftMonthsClamped(now, -12);
      return { start: d, end: d };
    },
  },
  {
    key: "past_12_months",
    getRange: (now) => {
      const end = clampToToday(now);
      const start = shiftMonthsClamped(end, -12);
      start.setDate(start.getDate() + 1);
      return { start, end };
    },
  },
  {
    key: "one_month_ago",
    getRange: (now) => {
      const d = shiftMonthsClamped(now, -1);
      return { start: d, end: d };
    },
  },
  {
    key: "past_30_days",
    getRange: (now) => {
      const end = new Date(now);
      const start = new Date(now);
      start.setDate(start.getDate() - 29);
      return { start, end };
    },
  },
  {
    key: "one_week_ago",
    getRange: (now) => {
      const d = new Date(now);
      d.setDate(d.getDate() - 7);
      return { start: d, end: d };
    },
  },
  {
    key: "past_7_days",
    getRange: (now) => {
      const end = new Date(now);
      const start = new Date(now);
      start.setDate(start.getDate() - 6);
      return { start, end };
    },
  },
  {
    key: "all_times",
    getRange: (now) => {
      const start = new Date(1970, 0, 1);
      const end = new Date(now);
      return { start, end };
    },
  },
];

const RELATIVE_DATE_PRESETS = DATE_PRESETS.filter(
  (preset) => preset.key !== "all_times",
);

const FILTER_SHEET_GAP = 10;

function FilterSheet({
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
                style={styles.sheetClose}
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

function FilterButton({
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

function FilterRow({
  icon,
  label,
  value,
  onPress,
  disabled = false,
}: {
  icon: ReactNode;
  label: string;
  value: string;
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
            <Text style={styles.filterValue} numberOfLines={1}>
              {value}
            </Text>
            {disabled && <View style={styles.disabledCardOverlay} />}
          </View>
        </>
      )}
    </Pressable>
  );
}

export default function DateTimeFilter({
  value,
  onChange,
  photos,
  resolveOldestPhotoDate,
  locationPreparing = false,
  updatingPlaces,
  availablePlaces,
  onOpenLocationRequest,
  locationOpenToken = 0,
  interactionBlocked = false,
  interactionBlockedReason,
  searching = false,
  /* 2026.11.04 Location 행 비활성 여부 by yen */
  onInteraction,
  locationDisabled = false,
  onLocationChange,
  onLocationGate,
  locationUnlockedUntil,
}: DateTimeFilterProps) {
  // ---- 필터 상태 ----
  const [dateStart, setDateStart] = useState(recent31DaysStart);
  const [dateEnd, setDateEnd] = useState(today);

  // 시간은 분 단위 (0~1439; 1439=23:59)
  const [timeStart, setTimeStart] = useState(0);
  const [timeEnd, setTimeEnd] = useState(1439);

  const normalizeTimeRange = useCallback(
    (nextStart: number, nextEnd: number) => {
      const clampTime = (value: number) => Math.max(0, Math.min(1439, value));
      return { timeStart: clampTime(nextStart), timeEnd: clampTime(nextEnd) };
    },
    [],
  );

  // ---- 모달 표시 상태 ----
  const [dateModalVisible, setDateModalVisible] = useState(false);
  const [timeModalVisible, setTimeModalVisible] = useState(false);
  const [locationModalVisible, setLocationModalVisible] = useState(false);
  // 2026-03-04 추가: LocationSelector에 전달할 ref by yen
  const [wheelResetKey, setWheelResetKey] = useState(0);
  const [wheelsScrolling, setWheelsScrolling] = useState(false);
  const scrollingFields = useRef(new Set<string>());
  const datePresetRevisionRef = useRef(0);
  const [datePresetPending, setDatePresetPending] = useState(false);
  const chosenDatePresetRef = useRef<DatePreset["key"] | undefined>(undefined);
  const allDatesRangeRef = useRef<{ start: Date; end: Date } | undefined>(
    undefined,
  );

  const cancelDatePreset = useCallback(() => {
    datePresetRevisionRef.current += 1;
    setDatePresetPending(false);
  }, []);

  useEffect(
    () => () => {
      datePresetRevisionRef.current += 1;
    },
    [],
  );

  const onWheelScrolling = useCallback(
    (field: string, active: boolean) => {
      onInteraction?.();
      if (active) {
        scrollingFields.current.add(field);
        if (field.startsWith("date-")) cancelDatePreset();
      } else {
        scrollingFields.current.delete(field);
      }
      setWheelsScrolling(scrollingFields.current.size > 0);
    },
    [cancelDatePreset, onInteraction],
  );

  const resetWheels = () => {
    scrollingFields.current.clear();
    setWheelsScrolling(false);
    setWheelResetKey((key) => key + 1);
  };

  /* 2026.10.19 시트를 여는 순간의 값을 스냅샷으로 들고, 시트 안의 조작은 모두 '초안(draft)'으로 취급한다.
     Search를 누르면 초안을 확정해 onChange로 올리고, 닫기(X/배경/백버튼)는 스냅샷으로 되돌린다.
     기존 디바운스 자동 emit(DEBOUNCE_MS/debounceTimerRef/bypassDebounceRef)은 '닫기=검색'이었기 때문에
     전부 제거했다 — Search만이 검색의 유일한 트리거 (PicQly-T와 동일) by Claude */
  const dateDraftSnapshotRef = useRef<{
    dateStart: Date;
    dateEnd: Date;
    presetKey?: DatePreset["key"];
  } | null>(null);
  const timeDraftSnapshotRef = useRef<{
    timeStart: number;
    timeEnd: number;
  } | null>(null);
  const closingDateRef = useRef<{
    start: Date;
    end: Date;
    presetKey?: DatePreset["key"];
  } | null>(null);
  const closingTimeRef = useRef<{ start: number; end: number } | null>(null);
  const openRef = useRef<(kind: SheetKind) => void>(() => {});
  const [transition] = useState(() =>
    createSheetTransition(
      (kind) => openRef.current(kind),
      Platform.OS === "ios",
    ),
  );
  const requestingLocation = useRef(false);
  const locationSheetOpenRef = useRef(false);
  const locationClosingUntilRef = useRef(0);

  useEffect(() => () => transition.dispose(), [transition]);
  useFocusEffect(
    useCallback(() => {
      const sub = AppState.addEventListener("change", (state) => {
        if (state !== "active") transition.cancelPending();
      });
      return () => {
        sub.remove();
        transition.cancelPending();
      };
    }, [transition]),
  );
  const sheetActive = () =>
    !!(
      dateDraftSnapshotRef.current ||
      timeDraftSnapshotRef.current ||
      locationSheetOpenRef.current
    );

  /* 2026.10.19 닫기는 아무것도 적용하지 않는다 — 시트를 열 때 찍어둔 스냅샷으로 값을 되돌리고 닫기만 한다.
     (이전에는 닫기가 flushPendingChange로 검색을 트리거했다) by Claude */
  const closeDateSheet = (source: string) => {
    const snapshot = dateDraftSnapshotRef.current;
    if (!dateModalVisible || !snapshot) return;
    dateDraftSnapshotRef.current = null;
    closingDateRef.current = {
      start: dateStart,
      end: dateEnd,
      presetKey: chosenDatePresetRef.current,
    };
    chosenDatePresetRef.current = snapshot.presetKey;
    transition.close("date");
    console.log("[FilterSheet] close", {
      type: "date",
      source,
      applied: false,
    });
    setDateStart(snapshot.dateStart);
    setDateEnd(snapshot.dateEnd);
    cancelDatePreset();
    resetWheels();
    setDateModalVisible(false);
  };

  const closeTimeSheet = (source: string) => {
    const snapshot = timeDraftSnapshotRef.current;
    if (!timeModalVisible || !snapshot) return;
    timeDraftSnapshotRef.current = null;
    closingTimeRef.current = { start: timeStart, end: timeEnd };
    transition.close("time");
    console.log("[FilterSheet] close", {
      type: "time",
      source,
      applied: false,
    });
    setTimeStart(snapshot.timeStart);
    setTimeEnd(snapshot.timeEnd);
    resetWheels();
    setTimeModalVisible(false);
  };

  const closeLocationSheet = useCallback(
    (source: string) => {
      if (!locationSheetOpenRef.current) return;
      locationSheetOpenRef.current = false;
      transition.close("location");
      locationClosingUntilRef.current = Date.now() + DISMISS_MS;
      console.log("[FilterSheet] close", { type: "location", source });
      setLocationModalVisible(false);
    },
    [transition],
  );

  useEffect(() => {
    if (Platform.OS !== "android") return;
    // The Modal handles Back once shown. The Activity may receive Back
    // while the native dialog is opening or dismissing.
    const subscription = BackHandler.addEventListener(
      "hardwareBackPress",
      () => {
        if (locationSheetOpenRef.current) {
          closeLocationSheet("android-back");
          return true;
        }
        return Date.now() < locationClosingUntilRef.current;
      },
    );
    return () => subscription.remove();
  }, [closeLocationSheet]);

  const openDateSheet = () => {
    console.log("[FilterTap] date", {
      interactionBlocked,
      interactionBlockedReason: interactionBlockedReason ?? null,
      dateModalVisible,
      timeModalVisible,
      locationModalVisible,
      transitionLocked: transition.isClosing(),
    });
    if (dateModalVisible) return;
    console.log("[FilterSheet] open", { type: "date" });
    void recordAnalyticsEvent("tap_date_filter", { screen_name: "home" });
    /* 2026.10.19 되돌리기용 스냅샷 — 닫기로 빠져나가면 이 값으로 복원 by Claude */
    dateDraftSnapshotRef.current = {
      dateStart,
      dateEnd,
      presetKey: chosenDatePresetRef.current,
    };
    setDateModalVisible(true);
  };

  const openTimeSheet = () => {
    console.log("[FilterTap] time", {
      interactionBlocked,
      interactionBlockedReason: interactionBlockedReason ?? null,
      dateModalVisible,
      timeModalVisible,
      locationModalVisible,
      transitionLocked: transition.isClosing(),
    });
    if (timeModalVisible) return;
    console.log("[FilterSheet] open", { type: "time" });
    void recordAnalyticsEvent("tap_time_filter", { screen_name: "home" });
    /* 2026.10.19 되돌리기용 스냅샷 — 닫기로 빠져나가면 이 값으로 복원 by Claude */
    timeDraftSnapshotRef.current = { timeStart, timeEnd };
    setTimeModalVisible(true);
  };

  const performOpenLocationSheet = () => {
    if (sheetActive() || transition.isClosing()) return;
    console.log("[FilterSheet] open", { type: "location" });
    void recordAnalyticsEvent("tap_location_filter", { screen_name: "home" });
    locationSheetOpenRef.current = true;
    setLocationModalVisible(true);
  };

  const openLocationSheet = async () => {
    console.log("[FilterTap] location", {
      interactionBlocked,
      interactionBlockedReason: interactionBlockedReason ?? null,
      locationPreparing,
      dateModalVisible,
      timeModalVisible,
      locationModalVisible,
      transitionLocked: transition.isClosing(),
    });
    requestingLocation.current = true;
    try {
      const shouldOpen = onOpenLocationRequest
        ? await onOpenLocationRequest()
        : true;
      if (!shouldOpen) return;
      performOpenLocationSheet();
    } finally {
      requestingLocation.current = false;
    }
  };

  useLayoutEffect(() => {
    openRef.current = (kind) => {
      if (sheetActive() || requestingLocation.current) return;
      onInteraction?.();
      if (kind === "date") openDateSheet();
      else if (kind === "time") openTimeSheet();
      else if (!locationDisabled) void openLocationSheet();
    };
  });

  useEffect(() => {
    if (!locationOpenToken || locationUnlockedUntil <= Date.now()) return;
    performOpenLocationSheet();
    // Only a new deferred-open token should open the sheet.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [locationOpenToken]);

  useEffect(() => {
    if (!locationModalVisible || locationUnlockedUntil === Infinity) return;
    const closeIfExpired = () => {
      if (locationUnlockedUntil <= Date.now()) closeLocationSheet("expired");
    };
    closeIfExpired();
    const timer = setTimeout(
      closeIfExpired,
      Math.max(0, locationUnlockedUntil - Date.now()),
    );
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") closeIfExpired();
    });
    return () => {
      clearTimeout(timer);
      subscription.remove();
    };
  }, [closeLocationSheet, locationModalVisible, locationUnlockedUntil]);

  /* 2026.10.19 값이 바뀌면 디바운스 후 자동으로 onChange를 쏘던 effect를 제거했다 —
     시트를 닫는 것만으로 검색이 돌던 동작의 원인이었다. 지금은 Search 버튼과
     칩의 초기화 버튼만 emitChange를 호출한다 by Claude */

  /* 2026.10.19 상위가 '새로' 밀어준 값만 받아들인다 — 이전에는 local != value 이면 언제든 덮어썼기 때문에,
     Search로 확정한 직후(상위가 아직 반영 전) 이 effect가 돌면 방금 확정한 값이 옛 value로 되돌아갔다.
     value가 지난번에 본 값과 같으면(=상위에서 새로 온 게 없음) 아무것도 하지 않는다 by Claude */
  const lastSeenValueSigRef = useRef<string | null>(null);

  useEffect(() => {
    if (!value) return;
    if (dateModalVisible || timeModalVisible) return;

    const now = new Date();
    const nextDateStart = clampToToday(value.dateStart, now);
    const latestEnd =
      value.timeStart > value.timeEnd ? shiftLocalDay(now, 1) : now;
    const nextDateEnd = clampToToday(value.dateEnd, latestEnd);
    const externalSig = `${nextDateStart.getTime()}|${nextDateEnd.getTime()}|${value.timeStart}|${value.timeEnd}`;

    if (externalSig === lastSeenValueSigRef.current) return;
    lastSeenValueSigRef.current = externalSig;

    const localSig = `${dateStart.getTime()}|${dateEnd.getTime()}|${timeStart}|${timeEnd}`;
    if (externalSig === localSig) return;

    setDateStart(nextDateStart);
    setDateEnd(nextDateEnd);
    const normalizedTime = normalizeTimeRange(value.timeStart, value.timeEnd);
    setTimeStart(normalizedTime.timeStart);
    setTimeEnd(normalizedTime.timeEnd);
  }, [
    dateEnd,
    dateModalVisible,
    dateStart,
    normalizeTimeRange,
    timeEnd,
    timeModalVisible,
    timeStart,
    value,
  ]);

  /* 2026.04.22 현재 로드된 사진 배열에서도 최소 날짜를 계산할 수 있도록 fallback 헬퍼를 추가해 DB 미적재 구간의 All Dates 정확도를 보강하기 위해 추가 by June */
  const getOldestDateFromLoadedPhotos = () => {
    let minTakenAt: number | null = null;
    for (const photo of photos) {
      if (!photo.takenAt || !Number.isFinite(photo.takenAt)) continue;
      if (minTakenAt === null || photo.takenAt < minTakenAt) {
        minTakenAt = photo.takenAt;
      }
    }
    return minTakenAt ? new Date(minTakenAt) : null;
  };

  /* 2026.04.22 All Dates 프리셋에서 비동기 최소 날짜 해석(DB 우선, 로컬 fallback)을 지원하기 위해 preset 적용 함수를 async로 확장 by June */
  const applyDatePreset = async (key: DatePreset["key"]) => {
    if (!dateDraftSnapshotRef.current) return;
    const preset = DATE_PRESETS.find((p) => p.key === key);
    if (!preset) return;
    const revision = ++datePresetRevisionRef.current;
    setDatePresetPending(key === "all_times");
    resetWheels();

    const now = new Date();
    let { start, end } = preset.getRange(now);

    /* 2026.04.22 all_times에서만 동적 최소 날짜를 적용해 기존 다른 프리셋 동작은 완전히 유지하기 위해 조건 분기 추가 by June */
    if (key === "all_times") {
      try {
        /* 2026.04.22 우선순위를 DB resolver로 두어 전체 라이브러리 기준 최저 날짜를 반영하도록 먼저 조회 by June */
        const resolvedOldestDate = resolveOldestPhotoDate
          ? await resolveOldestPhotoDate()
          : null;
        /* 2026.04.22 resolver 미응답 시 현재 로드된 사진으로 보정해 사용자가 즉시 체감 가능한 범위를 제공하기 위해 fallback 적용 by June */
        const oldestDate =
          resolvedOldestDate ?? getOldestDateFromLoadedPhotos();
        if (oldestDate && Number.isFinite(oldestDate.getTime())) {
          /* 2026.04.22 필터 시작 시각 변동으로 인한 일자 경계 흔들림을 막기 위해 시작일을 해당 날짜의 자정으로 정규화 by June */
          start = new Date(
            oldestDate.getFullYear(),
            oldestDate.getMonth(),
            oldestDate.getDate(),
          );
        }
      } catch (error) {
        /* 2026.04.22 최소 날짜 조회 실패가 프리셋 전체 실패로 이어지지 않도록 1970 fallback을 유지하면서 오류만 로깅하기 위해 보호 처리 추가 by June */
        console.log("all_times oldest date resolve error:", error);
      }
    }

    if (revision !== datePresetRevisionRef.current) return;
    setDatePresetPending(false);
    void recordAnalyticsEvent("tap_date_preset", {
      screen_name: "home",
      preset_key: key,
      start_ms: start.getTime(),
      end_ms: end.getTime(),
    });

    /* 2026.10.19 프리셋은 초안만 바꾼다 — 검색은 Search 버튼에서만 (PicQly-T와 동일) by Claude */
    const nextStart = clampToToday(start, now);
    const nextEnd = clampToToday(end, now);
    if (key === "all_times") {
      allDatesRangeRef.current = { start: nextStart, end: nextEnd };
    }
    chosenDatePresetRef.current = key;
    setDateStart(nextStart);
    setDateEnd(timeStart > timeEnd ? shiftLocalDay(nextEnd, 1) : nextEnd);
  };

  const applyTimePreset = (s: number, e: number) => {
    if (!timeDraftSnapshotRef.current) return;
    /* 2026.10.19 프리셋은 초안만 바꾼다 — 검색은 Search 버튼에서만 by Claude */
    resetWheels();
    const normalized = normalizeTimeRange(s, e);
    setTimeStart(normalized.timeStart);
    setTimeEnd(normalized.timeEnd);
  };

  const onChangeTimeStartSafe = (nextStart: number) => {
    if (!timeDraftSnapshotRef.current) return;
    const normalized = normalizeTimeRange(nextStart, timeEnd);
    setTimeStart(normalized.timeStart);
    setTimeEnd(normalized.timeEnd);
  };

  const onChangeTimeEndSafe = (nextEnd: number) => {
    if (!timeDraftSnapshotRef.current) return;
    const normalized = normalizeTimeRange(timeStart, nextEnd);
    setTimeStart(normalized.timeStart);
    setTimeEnd(normalized.timeEnd);
  };

  const dateSnapshot = dateModalVisible ? dateDraftSnapshotRef.current : null;
  const timeSnapshot = timeModalVisible ? timeDraftSnapshotRef.current : null;
  const dateLabel = `${fmtDate(dateSnapshot?.dateStart ?? dateStart)} – ${fmtDate(dateSnapshot?.dateEnd ?? dateEnd)}`;
  const timeLabel = `${fmtTime(timeSnapshot?.timeStart ?? timeStart)} – ${fmtTime(timeSnapshot?.timeEnd ?? timeEnd)}`;
  /* 2026.04.22 번역 처리 재구현을 위해 컴포넌트에서 TRANSLATIONS 직접 접근 대신 공용 i18n 훅을 사용하도록 변경 by June */
  const { t } = useI18n();
  const { incrementDateFilter, incrementTimeFilter } = useUserData();
  /* 2026.04.22 위치 라벨 기본값도 다국어로 노출되도록 빈 상태를 두고 렌더 시 번역 fallback을 사용하도록 변경 by June */
  const [locationLabel, setLocationLabel] = useState("");

  const emitCountRef = useRef(0);
  /* 2026.10.19 emit할 값을 인자로 받는다 — 이전에는 렌더 클로저의 state를 읽어서,
     setState 직후에 호출하면 한 틱 전 값이 올라가는 문제가 있었다(칩 초기화 버튼이 그 경로였다) by Claude */
  const emitChange = (payload: DateTimeFilterValue) => {
    const {
      dateStart: nextStart,
      dateEnd: nextEnd,
      timeStart: nextTimeStart,
      timeEnd: nextTimeEnd,
    } = payload;

    /* 2026.10.19 동일 값 중복 emit 가드를 제거했다 — 상위 handleDateTimeChange가 이미
       valueUnchanged로 걸러내고, 여기서 또 막으면 직전 emit이 적용되지 않은 상황(검색 취소 등)에서
       Search가 아무 반응도 하지 않는 막힌 상태가 생긴다 by Claude */
    emitCountRef.current += 1;
    console.log(`[EMIT #${emitCountRef.current}]`, new Date().toISOString(), {
      dateStart: nextStart.toISOString().slice(0, 10),
      dateEnd: nextEnd.toISOString().slice(0, 10),
      timeStart: nextTimeStart,
      timeEnd: nextTimeEnd,
    });

    onChange?.(payload);
  };

  const currentDay = clampToToday(new Date());
  const isOvernight =
    (timeSnapshot?.timeStart ?? timeStart) > (timeSnapshot?.timeEnd ?? timeEnd);
  const latestEnd = isOvernight ? shiftLocalDay(currentDay, 1) : currentDay;
  // iOS can keep the sheet mounted through the native dismissal animation.
  const sheetDate = dateModalVisible ? null : closingDateRef.current;
  const sheetTime = timeModalVisible ? null : closingTimeRef.current;
  const visibleDateStart = sheetDate?.start ?? dateStart;
  const visibleDateEnd = sheetDate?.end ?? dateEnd;
  const visibleTimeStart = sheetTime?.start ?? timeStart;
  const visibleTimeEnd = sheetTime?.end ?? timeEnd;
  const matchesTimeRange = ({ s, e }: { s: number; e: number }) =>
    s === visibleTimeStart && e === visibleTimeEnd;
  const selectedTimePreset = matchesTimeRange(ALL_TIME_PRESET)
    ? ALL_TIME_PRESET
    : PRESETS.find(matchesTimeRange);
  const draftStartDay = fmtDate(visibleDateStart);
  const draftEndDay = fmtDate(
    isOvernight ? shiftLocalDay(visibleDateEnd, -1) : visibleDateEnd,
  );
  const matchesDraft = ({ start, end }: { start: Date; end: Date }) =>
    fmtDate(start) === draftStartDay && fmtDate(end) === draftEndDay;
  const relativePreset = RELATIVE_DATE_PRESETS.find((preset) =>
    matchesDraft(preset.getRange(currentDay)),
  );
  const chosenDatePreset = sheetDate
    ? sheetDate.presetKey
    : chosenDatePresetRef.current;
  const allDatesRange = allDatesRangeRef.current;
  const matchesAllDates =
    allDatesRange !== undefined && matchesDraft(allDatesRange);
  const shouldSelectAllDates =
    datePresetPending ||
    (matchesAllDates && (chosenDatePreset === "all_times" || !relativePreset));
  const selectedDatePreset = shouldSelectAllDates
    ? "all_times"
    : relativePreset?.key;

  /* 2026.10.19 Search 버튼 — 시트 안의 초안을 확정해 검색을 돌린다. 검색의 유일한 트리거 by Claude */
  const isDateRangeReversed = visibleDateStart > visibleDateEnd;
  const isSearchDisabled = searching || interactionBlocked || wheelsScrolling;

  const runDateSearch = () => {
    if (
      !dateDraftSnapshotRef.current ||
      isSearchDisabled ||
      datePresetPending ||
      scrollingFields.current.size
    )
      return;
    const [appliedStart, sortedEnd] = isDateRangeReversed
      ? [dateEnd, dateStart]
      : [dateStart, dateEnd];
    const appliedEnd =
      isOvernight && sortedEnd.getTime() === appliedStart.getTime()
        ? shiftLocalDay(sortedEnd, 1)
        : sortedEnd;
    console.log("[FilterSheet] search", { type: "date" });
    incrementDateFilter();
    /* 닫기와 같은 전환 잠금 — 닫히는 애니메이션 중 재오픈으로 시트가 꼬이지 않게 by Claude */
    transition.close("date");
    /* 되돌릴 대상이 없어지므로 스냅샷을 비운다 — 이후 닫기에서 복원되지 않도록 */
    dateDraftSnapshotRef.current = null;
    // Keep the displayed draft stable until the native sheet finishes dismissing.
    closingDateRef.current = {
      start: dateStart,
      end: dateEnd,
      presetKey: chosenDatePresetRef.current,
    };
    setDateStart(appliedStart);
    setDateEnd(appliedEnd);
    cancelDatePreset();
    resetWheels();
    setDateModalVisible(false);
    emitChange({
      dateStart: appliedStart,
      dateEnd: appliedEnd,
      timeStart,
      timeEnd,
    });
  };

  const runTimeSearch = () => {
    const snapshot = timeDraftSnapshotRef.current;
    if (!snapshot || isSearchDisabled || scrollingFields.current.size) return;
    const wasOvernight = snapshot.timeStart > snapshot.timeEnd;
    const nextOvernight = timeStart > timeEnd;
    const endDayOffset = Number(nextOvernight) - Number(wasOvernight);
    const appliedEnd =
      endDayOffset === 0 ? dateEnd : shiftLocalDay(dateEnd, endDayOffset);
    console.log("[FilterSheet] search", { type: "time" });
    incrementTimeFilter();
    transition.close("time");
    timeDraftSnapshotRef.current = null;
    closingTimeRef.current = { start: timeStart, end: timeEnd };
    setDateEnd(appliedEnd);
    resetWheels();
    setTimeModalVisible(false);
    emitChange({ dateStart, dateEnd: appliedEnd, timeStart, timeEnd });
  };

  /* 2026.04.15 렌더링 반복 시 콘솔 스팸으로 실제 에러 분석이 어려워져 ICON_DATE 디버그 로그를 제거 by June */

  return (
    <View>
      {/* 하단 고정 필터 패널 */}
      <View style={styles.filterPanel}>
        <FilterRow
          icon={<ICON_DATE width={50} height={50} />}
          label={t("selectDate")}
          value={dateLabel}
          onPress={() => transition.request("date")}
        />
        <FilterRow
          icon={<ICON_TIME width={50} height={50} />}
          label={t("selectTime")}
          value={timeLabel}
          onPress={() => transition.request("time")}
        />
        <FilterRow
          icon={<ICON_LOCATION width={50} height={50} />}
          label={t("selectLocation")}
          value={locationLabel || t("allLocations")}
          onPress={() => transition.request("location")}
          disabled={locationDisabled}
        />
      </View>

      <FilterSheet
        visible={dateModalVisible}
        onDismiss={() => transition.finish("date")}
        onInteraction={onInteraction}
        title={t("selectDate")}
        closeLabel={t("filterClose")}
        onClose={closeDateSheet}
        footer={
          <>
            {isDateRangeReversed && (
              <Text style={styles.searchHintTxt}>{t("invalidDateRange")}</Text>
            )}
            <FilterActionButton
              label={t("all_times")}
              selected={selectedDatePreset === "all_times"}
              lighter
              onPress={() => void applyDatePreset("all_times")}
            />
            <FilterActionButton
              label={t(searching ? "searching" : "search")}
              outlined
              disabled={isSearchDisabled}
              temporarilyBlocked={datePresetPending}
              onPress={runDateSearch}
            />
          </>
        }
      >
        <DateFilterWheels
          boundary="start"
          maxDate={currentDay}
          value={visibleDateStart}
          onChange={(date) => {
            if (!dateDraftSnapshotRef.current) return;
            cancelDatePreset();
            setDateStart(date);
          }}
          onWheelScrolling={onWheelScrolling}
          resetKey={wheelResetKey}
        />
        <DateFilterWheels
          boundary="end"
          maxDate={latestEnd}
          value={visibleDateEnd}
          onChange={(date) => {
            if (!dateDraftSnapshotRef.current) return;
            cancelDatePreset();
            setDateEnd(date);
          }}
          onWheelScrolling={onWheelScrolling}
          resetKey={wheelResetKey}
        />
        {[0, 2, 4].map((index) => (
          <View key={index} style={styles.sheetRow}>
            {RELATIVE_DATE_PRESETS.slice(index, index + 2).map((preset) => (
              <FilterButton
                key={preset.key}
                label={t(preset.key)}
                selected={selectedDatePreset === preset.key}
                onPress={() => void applyDatePreset(preset.key)}
              />
            ))}
          </View>
        ))}
      </FilterSheet>

      <FilterSheet
        visible={timeModalVisible}
        onDismiss={() => transition.finish("time")}
        onInteraction={onInteraction}
        title={t("selectTime")}
        closeLabel={t("filterClose")}
        onClose={closeTimeSheet}
        footer={
          <>
            <FilterActionButton
              label={t("all_day")}
              selected={selectedTimePreset === ALL_TIME_PRESET}
              onPress={() => {
                void recordAnalyticsEvent("tap_time_favorite", {
                  screen_name: "home",
                  preset_label: "all_day",
                  time_start_min: ALL_TIME_PRESET.s,
                  time_end_min: ALL_TIME_PRESET.e,
                });
                applyTimePreset(ALL_TIME_PRESET.s, ALL_TIME_PRESET.e);
              }}
            />
            <FilterActionButton
              label={t(searching ? "searching" : "search")}
              outlined
              disabled={isSearchDisabled}
              onPress={runTimeSearch}
            />
          </>
        }
      >
        <View style={styles.sheetRow}>
          <TimeFilterWheels
            boundary="start"
            value={visibleTimeStart}
            onChange={onChangeTimeStartSafe}
            onWheelScrolling={onWheelScrolling}
            resetKey={wheelResetKey}
          />
          <TimeFilterWheels
            boundary="end"
            value={visibleTimeEnd}
            onChange={onChangeTimeEndSafe}
            onWheelScrolling={onWheelScrolling}
            resetKey={wheelResetKey}
          />
        </View>
        {[0, 2].map((index) => (
          <View key={index} style={styles.sheetRow}>
            {PRESETS.slice(index, index + 2).map((preset) => (
              <FilterButton
                key={preset.label}
                label={preset.label}
                selected={selectedTimePreset === preset}
                onPress={() => {
                  void recordAnalyticsEvent("tap_time_favorite", {
                    screen_name: "home",
                    preset_label: preset.label,
                    time_start_min: preset.s,
                    time_end_min: preset.e,
                  });
                  applyTimePreset(preset.s, preset.e);
                }}
              />
            ))}
          </View>
        ))}
      </FilterSheet>
      <LocationSelector
        visible={locationModalVisible}
        onDismiss={() => transition.finish("location")}
        onClose={() => closeLocationSheet("selector")}
        onSelectionChange={({ countries, cities, locationLabel }) => {
          onLocationChange({ countries, cities, locationLabel });
          setLocationLabel(locationLabel);
        }}
        photos={photos}
        isPreparing={locationPreparing}
        updatingPlaces={updatingPlaces}
        availablePlaces={availablePlaces}
        searching={searching}
        onGate={onLocationGate}
      />
    </View>
  );
}

/* ---------------- 스타일 ---------------- */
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
