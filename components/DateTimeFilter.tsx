// DateTimeFilter.tsx
import { Ionicons } from "@expo/vector-icons";
import { Photo } from "@/types/Photo";
import { LinearGradient } from "expo-linear-gradient";
import {
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  AppState,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  //Button, FlatList, PermissionsAndroid,
  TouchableOpacity,
  View,
} from "react-native";
/* 2026.11.27 시스템 글꼴 크기 영향 차단(allowFontScaling 기본 false) by yen */
import { Text } from "@/components/FixedText";
import { DateFilterWheels, TimeFilterWheels } from "./DateTimeFilterWheels";
// 2026-03-03 추가: LocationSelector 컴포넌트 import by yen
import { useSafeAreaInsets } from "react-native-safe-area-context";
import LocationSelector, { LocationSelectorHandle } from "./LocationSelector";

import { useI18n } from "@/components/context/useI18n";

import ICON_CLOSE from "@/assets/icons/ic_close.svg";
import ICON_DATE from "@/assets/icons/ic_date.svg";
import ICON_LOCATION from "@/assets/icons/ic_location.svg";
import ICON_TIME from "@/assets/icons/ic_time.svg";
import { clampToToday, shiftMonthsClamped } from "@/components/dateUtil";
import * as amplitude from "@amplitude/analytics-react-native";

const pad = (n: number) => `${n}`.padStart(2, "0");
const fmtDate = (d: Date) =>
  `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())}`;
const fmtTime = (m: number) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;

/* 2026.10.19 Search 버튼은 'All Dates'/'All Times' 프리셋과 같은 그라데이션 디자인을 쓴다 by Claude */
const SEARCH_GRADIENT = ["#2B7FFF", "#AD46FF"] as const;
const SEARCH_GRADIENT_DISABLED = ["#A9C4EC", "#CBB6E8"] as const;

const today = new Date();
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
  locationPreparingMessage?: string;
  /* 2026.10.11 백그라운드 도시 해소 잔여 수 — 위치 선택기에 '정리 중 (n)' 표시용 by Claude */
  geocodePendingCount?: number;
  /* 2026.10.19 DB 전체에서 구성한 장소 목록 by Claude */
  availablePlaces?: { country: string; city: string | null }[];
  onOpenLocationRequest?: () => boolean | Promise<boolean>;
  locationOpenToken?: number;
  interactionBlocked?: boolean;
  interactionBlockedReason?: string;
  /* 2026.10.19 검색 진행 중이면 시트의 Search 버튼을 비활성화하고 'Searching…'으로 표시 by Claude */
  searching?: boolean;
  /* 2026.11.04 Screenshots 선택 중에는 위치 조건을 쓰지 않으므로 Location 행을 비활성(회색) 처리 by yen */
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

function FilterReset({ label }: { label: string }) {
  return (
    <LinearGradient colors={SEARCH_GRADIENT} style={styles.resetBadge}>
      <Ionicons name="refresh" size={16} color="#FFF" />
      <Text style={styles.resetBadgeText}>{label}</Text>
    </LinearGradient>
  );
}

function FilterSheet({ visible, title, closeLabel, onClose, children }: {
  visible: boolean;
  title: string;
  closeLabel: string;
  onClose: (source: string) => void;
  children: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} transparent animationType="slide"
      onRequestClose={() => onClose("request")}>
      <View style={[styles.modalBackdrop, { paddingTop: Math.max(12, insets.top) }]}>
        <Pressable
          style={StyleSheet.absoluteFill}
          accessible={false}
          onPress={() => onClose("backdrop")}
        />
        <View style={styles.sheet} accessibilityViewIsModal>
          <ScrollView
            style={styles.sheetScroll}
            bounces={false}
            nestedScrollEnabled
            showsVerticalScrollIndicator={false}
            contentContainerStyle={[styles.sheetContent, {
              paddingBottom: Math.max(14, insets.bottom),
              paddingLeft: Math.max(14, insets.left),
              paddingRight: Math.max(14, insets.right),
            }]}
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
        </View>
      </View>
    </Modal>
  );
}

function FilterButton({ label, onPress, disabled = false, paired = false }: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  paired?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.presetBtn, paired && styles.pairedBtn, pressed && styles.presetPressed,
      ]}
    >
      <LinearGradient
        colors={disabled ? SEARCH_GRADIENT_DISABLED : SEARCH_GRADIENT}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 0 }}
        style={styles.rangeBtnGradient}
      >
        <Text style={styles.presetTxt}>{label}</Text>
      </LinearGradient>
    </Pressable>
  );
}

export default function DateTimeFilter({
  value,
  onChange,
  photos,
  resolveOldestPhotoDate,
  locationPreparing = false,
  locationPreparingMessage,
  geocodePendingCount,
  availablePlaces,
  onOpenLocationRequest,
  locationOpenToken = 0,
  interactionBlocked = false,
  interactionBlockedReason,
  searching = false,
  /* 2026.11.04 Location 행 비활성 여부 by yen */
  locationDisabled = false,
  onLocationChange,
  onLocationGate,
  locationUnlockedUntil,
}: DateTimeFilterProps) {
  // ---- 필터 상태 ----
  const [dateStart, setDateStart] = useState(recent31DaysStart);
  const [dateEnd, setDateEnd] = useState(today);

  // 시간은 분 단위 (0~1439; 1439=24:00 허용)
  const [timeStart, setTimeStart] = useState(0);
  const [timeEnd, setTimeEnd] = useState(1439);

  const normalizeTimeRange = useCallback((nextStart: number, nextEnd: number) => {
    const clampTime = (value: number) => Math.max(0, Math.min(1439, value));
    const start = clampTime(nextStart);
    const end = clampTime(nextEnd);

    if (start > end) {
      return { timeStart: start, timeEnd: start };
    }

    return { timeStart: start, timeEnd: end };
  }, []);

  // ---- 모달 표시 상태 ----
  const [dateModalVisible, setDateModalVisible] = useState(false);
  const [timeModalVisible, setTimeModalVisible] = useState(false);
  const [locationModalVisible, setLocationModalVisible] = useState(false);
  // 2026-03-04 추가: LocationSelector에 전달할 ref by yen
  const locationRef = useRef<LocationSelectorHandle>(null);
  const [wheelResetKey, setWheelResetKey] = useState(0);
  const [wheelsScrolling, setWheelsScrolling] = useState(false);
  const scrollingFields = useRef(new Set<string>());
  const datePresetRevisionRef = useRef(0);
  const [datePresetPending, setDatePresetPending] = useState(false);

  const cancelDatePreset = useCallback(() => {
    datePresetRevisionRef.current += 1;
    setDatePresetPending(false);
  }, []);

  useEffect(() => () => { datePresetRevisionRef.current += 1; }, []);

  const onWheelScrolling = useCallback((field: string, active: boolean) => {
    if (active) {
      scrollingFields.current.add(field);
      if (field.startsWith("date-")) cancelDatePreset();
    } else {
      scrollingFields.current.delete(field);
    }
    setWheelsScrolling(scrollingFields.current.size > 0);
  }, [cancelDatePreset]);

  const resetWheels = () => {
    scrollingFields.current.clear();
    setWheelsScrolling(false);
    setWheelResetKey(key => key + 1);
  };

  /* 2026.10.19 시트를 여는 순간의 값을 스냅샷으로 들고, 시트 안의 조작은 모두 '초안(draft)'으로 취급한다.
     Search를 누르면 초안을 확정해 onChange로 올리고, 닫기(X/배경/백버튼)는 스냅샷으로 되돌린다.
     기존 디바운스 자동 emit(DEBOUNCE_MS/debounceTimerRef/bypassDebounceRef)은 '닫기=검색'이었기 때문에
     전부 제거했다 — Search만이 검색의 유일한 트리거 (PicQly-T와 동일) by Claude */
  const dateDraftSnapshotRef = useRef<{ dateStart: Date; dateEnd: Date } | null>(
    null,
  );
  const timeDraftSnapshotRef = useRef<{
    timeStart: number;
    timeEnd: number;
  } | null>(null);
  const closingDateRef = useRef<{ start: Date; end: Date } | null>(null);
  const closingTimeRef = useRef<{ start: number; end: number } | null>(null);
  const sheetTransitionLockUntilRef = useRef(0);

  const isSheetTransitionLocked = (type: string, action: string) => {
    const now = Date.now();
    if (now < sheetTransitionLockUntilRef.current) {
      console.log("[FilterSheet] ignored transition", {
        type,
        action,
        remainingMs: sheetTransitionLockUntilRef.current - now,
      });
      return true;
    }
    return false;
  };

  const lockSheetTransition = () => {
    sheetTransitionLockUntilRef.current = Date.now() + 350;
  };

  /* 2026.10.19 닫기는 아무것도 적용하지 않는다 — 시트를 열 때 찍어둔 스냅샷으로 값을 되돌리고 닫기만 한다.
     (이전에는 닫기가 flushPendingChange로 검색을 트리거했다) by Claude */
  const closeDateSheet = (source: string) => {
    const snapshot = dateDraftSnapshotRef.current;
    if (!dateModalVisible || !snapshot) return;
    dateDraftSnapshotRef.current = null;
    closingDateRef.current = { start: dateStart, end: dateEnd };
    lockSheetTransition();
    console.log("[FilterSheet] close", { type: "date", source, applied: false });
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
    lockSheetTransition();
    console.log("[FilterSheet] close", { type: "time", source, applied: false });
    setTimeStart(snapshot.timeStart);
    setTimeEnd(snapshot.timeEnd);
    resetWheels();
    setTimeModalVisible(false);
  };

  const closeLocationSheet = (source: string) => {
    if (!locationModalVisible) return;
    if (isSheetTransitionLocked("location", `close:${source}`)) return;
    lockSheetTransition();
    console.log("[FilterSheet] close", { type: "location", source });
    setLocationModalVisible(false);
  };

  const openDateSheet = () => {
    console.log("[FilterTap] date", {
      interactionBlocked,
      interactionBlockedReason: interactionBlockedReason ?? null,
      dateModalVisible,
      timeModalVisible,
      locationModalVisible,
      transitionLocked:
        Date.now() < sheetTransitionLockUntilRef.current,
      remainingMs: Math.max(
        0,
        sheetTransitionLockUntilRef.current - Date.now(),
      ),
    });
    if (dateModalVisible) return;
    if (isSheetTransitionLocked("date", "open")) return;
    lockSheetTransition();
    console.log("[FilterSheet] open", { type: "date" });
    amplitude.track("tap_date_filter", { screen_name: "home" });
    /* 2026.10.19 되돌리기용 스냅샷 — 닫기로 빠져나가면 이 값으로 복원 by Claude */
    dateDraftSnapshotRef.current = { dateStart, dateEnd };
    setDateModalVisible(true);
  };

  const openTimeSheet = () => {
    console.log("[FilterTap] time", {
      interactionBlocked,
      interactionBlockedReason: interactionBlockedReason ?? null,
      dateModalVisible,
      timeModalVisible,
      locationModalVisible,
      transitionLocked:
        Date.now() < sheetTransitionLockUntilRef.current,
      remainingMs: Math.max(
        0,
        sheetTransitionLockUntilRef.current - Date.now(),
      ),
    });
    if (timeModalVisible) return;
    if (isSheetTransitionLocked("time", "open")) return;
    lockSheetTransition();
    console.log("[FilterSheet] open", { type: "time" });
    amplitude.track("tap_time_filter", { screen_name: "home" });
    /* 2026.10.19 되돌리기용 스냅샷 — 닫기로 빠져나가면 이 값으로 복원 by Claude */
    timeDraftSnapshotRef.current = { timeStart, timeEnd };
    setTimeModalVisible(true);
  };

  const performOpenLocationSheet = () => {
    if (locationModalVisible) return;
    if (isSheetTransitionLocked("location", "open")) return;
    lockSheetTransition();
    console.log("[FilterSheet] open", { type: "location" });
    amplitude.track("tap_location_filter", { screen_name: "home" });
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
      transitionLocked:
        Date.now() < sheetTransitionLockUntilRef.current,
      remainingMs: Math.max(
        0,
        sheetTransitionLockUntilRef.current - Date.now(),
      ),
    });
    const shouldOpen = onOpenLocationRequest
      ? await onOpenLocationRequest()
      : true;
    if (!shouldOpen) return;
    performOpenLocationSheet();
  };

  useEffect(() => {
    if (!locationOpenToken || locationUnlockedUntil <= Date.now()) return;
    performOpenLocationSheet();
    // Only a new deferred-open token should open the sheet.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [locationOpenToken]);

  useEffect(() => {
    if (!locationModalVisible) return;
    const closeIfExpired = () => {
      if (locationUnlockedUntil <= Date.now()) setLocationModalVisible(false);
    };
    closeIfExpired();
    const timer = setTimeout(closeIfExpired, Math.max(0, locationUnlockedUntil - Date.now()));
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") closeIfExpired();
    });
    return () => {
      clearTimeout(timer);
      subscription.remove();
    };
  }, [locationModalVisible, locationUnlockedUntil]);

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

    const nextDateStart = clampToToday(value.dateStart);
    const nextDateEnd = clampToToday(value.dateEnd);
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
        const fallbackOldestDate = getOldestDateFromLoadedPhotos();
        const oldestDate = resolvedOldestDate ?? fallbackOldestDate;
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
    amplitude.track("tap_date_preset", {
      screen_name: "home",
      preset_key: key,
      start_ms: start.getTime(),
      end_ms: end.getTime(),
    });

    /* 2026.10.19 프리셋은 초안만 바꾼다 — 검색은 Search 버튼에서만 (PicQly-T와 동일) by Claude */
    setDateStart(clampToToday(start, now));
    setDateEnd(clampToToday(end, now));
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

  /*
  // ---- 즐겨찾기 ----
  const favOneYearAgo = () => {
    amplitude.track("tap_date_favorite", {
      screen_name: "home",
      favorite_key: "one_year_ago",
    });

    const now = new Date();
    const d = new Date(now.getFullYear() - 1, now.getMonth(), now.getDate());
    setDateStart(d);
    setDateEnd(d);
  };
  const favOneMonthAgo = () => {
    amplitude.track("tap_date_favorite", {
      screen_name: "home",
      favorite_key: "one_month_ago",
    });
    const now = new Date();
    const d = shiftMonthsClamped(now, -1);
    setDateStart(d);
    setDateEnd(d);
  };
  const favPastMonth = () => {
    amplitude.track("tap_date_favorite", {
      screen_name: "home",
      favorite_key: "past_month",
    });
    const now = new Date();
    const first = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const last = new Date(now.getFullYear(), now.getMonth(), 0);
    setDateStart(first);
    setDateEnd(last);
  };
  const favPastWeek = () => {
    amplitude.track("tap_date_favorite", {
      screen_name: "home",
      favorite_key: "past_week",
    });
    const now = new Date();
    const s = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 7);
    const e = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
    setDateStart(s);
    setDateEnd(e);
  }; */

  // ---- Time 수정 유틸 (시/분을 분단위로) ----
  // ---- 렌더 ----
  const dateSnapshot = dateModalVisible ? dateDraftSnapshotRef.current : null;
  const timeSnapshot = timeModalVisible ? timeDraftSnapshotRef.current : null;
  const dateLabel = `${fmtDate(dateSnapshot?.dateStart ?? dateStart)} – ${fmtDate(dateSnapshot?.dateEnd ?? dateEnd)}`;
  const timeLabel = `${fmtTime(timeSnapshot?.timeStart ?? timeStart)} – ${fmtTime(timeSnapshot?.timeEnd ?? timeEnd)}`;
  /* 2026.04.22 번역 처리 재구현을 위해 컴포넌트에서 TRANSLATIONS 직접 접근 대신 공용 i18n 훅을 사용하도록 변경 by June */
  const { t } = useI18n();
  /* 2026.04.22 위치 라벨 기본값도 다국어로 노출되도록 빈 상태를 두고 렌더 시 번역 fallback을 사용하도록 변경 by June */
  const [locationLabel, setLocationLabel] = useState("");

  const emitCountRef = useRef(0);
  /* 2026.10.19 emit할 값을 인자로 받는다 — 이전에는 렌더 클로저의 state를 읽어서,
     setState 직후에 호출하면 한 틱 전 값이 올라가는 문제가 있었다(칩 초기화 버튼이 그 경로였다) by Claude */
  const emitChange = (payload: DateTimeFilterValue) => {
    const { dateStart: nextStart, dateEnd: nextEnd, timeStart: nextTimeStart, timeEnd: nextTimeEnd } =
      payload;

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
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const timeZoneLabel = timeZone ? t("filterTimeZone").replace("{zone}", timeZone) : undefined;
  // iOS can keep the sheet mounted through the native dismissal animation.
  const sheetDate = dateModalVisible ? null : closingDateRef.current;
  const sheetTime = timeModalVisible ? null : closingTimeRef.current;
  const visibleDateStart = sheetDate?.start ?? dateStart;
  const visibleDateEnd = sheetDate?.end ?? dateEnd;

  /* 2026.10.19 Search 버튼 — 시트 안의 초안을 확정해 검색을 돌린다. 검색의 유일한 트리거 by Claude */
  const isDateRangeInvalid =
    clampToToday(visibleDateStart, currentDay) > clampToToday(visibleDateEnd, currentDay);
  const isSearchDisabled = searching || interactionBlocked || wheelsScrolling;
  const isDateSearchDisabled = isSearchDisabled || isDateRangeInvalid || datePresetPending;

  const runDateSearch = () => {
    if (!dateDraftSnapshotRef.current || isDateSearchDisabled || scrollingFields.current.size) return;
    console.log("[FilterSheet] search", { type: "date" });
    /* 닫기와 같은 전환 잠금 — 닫히는 애니메이션 중 재오픈으로 시트가 꼬이지 않게 by Claude */
    lockSheetTransition();
    /* 되돌릴 대상이 없어지므로 스냅샷을 비운다 — 이후 닫기에서 복원되지 않도록 */
    dateDraftSnapshotRef.current = null;
    closingDateRef.current = { start: dateStart, end: dateEnd };
    cancelDatePreset();
    resetWheels();
    setDateModalVisible(false);
    emitChange({ dateStart, dateEnd, timeStart, timeEnd });
  };

  const runTimeSearch = () => {
    if (!timeDraftSnapshotRef.current || isSearchDisabled || scrollingFields.current.size) return;
    console.log("[FilterSheet] search", { type: "time" });
    lockSheetTransition();
    timeDraftSnapshotRef.current = null;
    closingTimeRef.current = { start: timeStart, end: timeEnd };
    resetWheels();
    setTimeModalVisible(false);
    emitChange({ dateStart, dateEnd, timeStart, timeEnd });
  };

  // 날짜, 시간 초기화 버튼
  // const resetProcess = () => {

  // };

  /* 2026.04.15 렌더링 반복 시 콘솔 스팸으로 실제 에러 분석이 어려워져 ICON_DATE 디버그 로그를 제거 by June */

  return (
    <View>
      {/* 하단 고정 필터 패널 */}
      <View style={styles.filterPanel}>
        {/* Date row */}
        <View style={styles.filterRow}>
          <TouchableOpacity
            style={styles.filterIcon}
            activeOpacity={0.8}
            onPress={openDateSheet}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
          >
            <ICON_DATE width={50} height={50} />
          </TouchableOpacity>
          <TouchableOpacity
            onPress={openDateSheet}
            activeOpacity={0.8}
            style={styles.filterCard}
          >
            <Text style={styles.filterValue} numberOfLines={1}>
              {dateLabel}
            </Text>
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel={t("reset")}
              hitSlop={{ top: 10, bottom: 10 }}
              onPress={() => {
                /* 2026.10.19 칩의 초기화 버튼은 시트 밖이라 Search가 없으므로 즉시 적용 —
                   emitChange에 새 값을 직접 넘긴다(이전엔 state 갱신 전 값이 올라갔다) by Claude */
                /* 2026.11.08 앱 시작 시점의 오늘을 쓰면 자정을 넘긴 뒤 초기화 시 어제까지로 설정됐음 — 누른 시점 기준으로 계산 by yen */
                const resetEnd = new Date();
                const resetStart = new Date(
                  resetEnd.getFullYear(),
                  resetEnd.getMonth(),
                  resetEnd.getDate() - 30,
                );
                setDateStart(resetStart);
                setDateEnd(resetEnd);
                emitChange({
                  dateStart: resetStart,
                  dateEnd: resetEnd,
                  timeStart,
                  timeEnd,
                });
              }}
            >
              <FilterReset label={t("reset")} />
            </TouchableOpacity>
          </TouchableOpacity>
        </View>

        {/* Time row */}
        <View style={styles.filterRow}>
          <TouchableOpacity
            style={styles.filterIcon}
            activeOpacity={0.8}
            onPress={openTimeSheet}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
          >
            <ICON_TIME width={50} height={50} />
          </TouchableOpacity>
          <TouchableOpacity
            onPress={openTimeSheet}
            activeOpacity={0.8}
            style={styles.filterCard}
          >
            <Text style={styles.filterValue} numberOfLines={1}>
              {timeLabel}
            </Text>
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel={t("reset")}
              hitSlop={{ top: 10, bottom: 10 }}
              onPress={() => {
                /* 2026.10.19 칩의 초기화 버튼은 즉시 적용 — 위 날짜 초기화와 동일 정책 by Claude */
                setTimeStart(0);
                setTimeEnd(1439);
                emitChange({
                  dateStart,
                  dateEnd,
                  timeStart: 0,
                  timeEnd: 1439,
                });
              }}
            >
              <FilterReset label={t("reset")} />
            </TouchableOpacity>
          </TouchableOpacity>
        </View>
        {/* 하단 고정 필터 패널 END */}

        {/* Location row */}
        {/* 2026.11.04 Screenshots 선택 중에는 회색 처리하고 탭을 막음(선택값은 유지) by yen */}
        <View
          style={styles.filterRow}
          pointerEvents={locationDisabled ? "none" : "auto"}
          accessibilityState={{ disabled: locationDisabled }}
        >
          {/* 2026.03.03 아이콘 버튼 클릭 시에도 바텀시트 표출되도록 수정 June */}
          <TouchableOpacity
            style={styles.filterIcon}
            activeOpacity={0.8}
            onPress={openLocationSheet}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
          >
            <ICON_LOCATION width={50} height={50} />
            {/* 2026.11.04 반투명 opacity 대신 회색 레이어로 아이콘 전체를 덮어 비활성 표시 by yen */}
            {locationDisabled ? (
              <View style={[styles.disabledOverlay, styles.disabledIconOverlay]} />
            ) : null}
          </TouchableOpacity>
          <TouchableOpacity
            onPress={openLocationSheet}
            activeOpacity={0.8}
            /* 2026.11.04 비활성 시 그림자 제거 — Android에서 그림자 있는 뷰가 회색 박스 테두리로 보이던 문제 by yen */
            style={[styles.filterCard, locationDisabled && styles.filterCardNoShadow]}
          >
            <View style={styles.filterValueArea}>
              <Text style={styles.filterValue} numberOfLines={1}>
                {/* 2026.04.22 선택 위치가 없을 때 현재 언어의 기본 라벨을 표시하도록 fallback을 적용 by June */}
                {/* 2026-05-12: 'Anywhere' 표기를 폐기하고 'All Locations' 하나로 통일 by yen */}
                {locationLabel || t("allLocations")}
              </Text>
              {/* 2026-02-21 location reset function trigger added by yen*/}
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel={t("reset")}
                hitSlop={{ top: 10, bottom: 10 }}
                onPress={() => {
                  locationRef.current?.handleReset();
                }}
              >
                <View style={styles.filterIcon}>
                  <FilterReset label={t("reset")} />
                </View>
              </TouchableOpacity>
            </View>
            {/* 2026.11.04 입력 박스(라벨/Reset 포함) 전체를 회색 레이어로 덮어 비활성 표시 by yen */}
            {locationDisabled ? (
              <View style={[styles.disabledOverlay, styles.disabledCardOverlay]} />
            ) : null}
          </TouchableOpacity>
        </View>
      </View>

      <FilterSheet
        visible={dateModalVisible}
        title={t("selectDate")}
        closeLabel={t("filterClose")}
        onClose={closeDateSheet}
      >
        <DateFilterWheels
          boundary="start"
          today={currentDay}
          value={visibleDateStart}
          onChange={date => {
            if (!dateDraftSnapshotRef.current) return;
            cancelDatePreset();
            setDateStart(date);
          }}
          onWheelScrolling={onWheelScrolling}
          resetKey={wheelResetKey}
        />
        <DateFilterWheels
          boundary="end"
          today={currentDay}
          value={visibleDateEnd}
          onChange={date => {
            if (!dateDraftSnapshotRef.current) return;
            cancelDatePreset();
            setDateEnd(date);
          }}
          onWheelScrolling={onWheelScrolling}
          resetKey={wheelResetKey}
        />
        {[0, 2, 4].map(index => (
          <View key={index} style={styles.sheetRow}>
            {DATE_PRESETS.slice(index, index + 2).map(preset => (
              <FilterButton paired key={preset.key} label={t(preset.key)}
                onPress={() => void applyDatePreset(preset.key)} />
            ))}
          </View>
        ))}
        <FilterButton label={t("all_times")} onPress={() => void applyDatePreset("all_times")} />
        {isDateRangeInvalid && (
          <Text style={styles.searchHintTxt}>{t("invalidDateRange")}</Text>
        )}
        <FilterButton label={t(searching ? "searching" : "search")}
          disabled={isDateSearchDisabled} onPress={runDateSearch} />
        {timeZoneLabel && <Text style={styles.timeZone}>{timeZoneLabel}</Text>}
      </FilterSheet>

      <FilterSheet
        visible={timeModalVisible}
        title={t("selectTime")}
        closeLabel={t("filterClose")}
        onClose={closeTimeSheet}
      >
        <View style={styles.sheetRow}>
          <TimeFilterWheels boundary="start" value={sheetTime?.start ?? timeStart} onChange={onChangeTimeStartSafe}
            onWheelScrolling={onWheelScrolling} resetKey={wheelResetKey} />
          <TimeFilterWheels boundary="end" value={sheetTime?.end ?? timeEnd} onChange={onChangeTimeEndSafe}
            onWheelScrolling={onWheelScrolling} resetKey={wheelResetKey} />
        </View>
        {[0, 2].map(index => (
          <View key={index} style={styles.sheetRow}>
            {PRESETS.slice(index, index + 2).map(preset => (
              <FilterButton paired key={preset.label} label={preset.label} onPress={() => {
                amplitude.track("tap_time_favorite", {
                  screen_name: "home",
                  preset_label: preset.label,
                  time_start_min: preset.s,
                  time_end_min: preset.e,
                });
                applyTimePreset(preset.s, preset.e);
              }} />
            ))}
          </View>
        ))}
        <FilterButton label={t("all_day")} onPress={() => {
          amplitude.track("tap_time_favorite", {
            screen_name: "home",
            preset_label: "all_day",
            time_start_min: 0,
            time_end_min: 1439,
          });
          applyTimePreset(0, 1439);
        }} />
        <FilterButton label={t(searching ? "searching" : "search")}
          disabled={isSearchDisabled} onPress={runTimeSearch} />
        {timeZoneLabel && <Text style={styles.timeZone}>{timeZoneLabel}</Text>}
      </FilterSheet>
      <LocationSelector
        ref={locationRef}
        visible={locationModalVisible}
        onClose={() => closeLocationSheet("selector")}
        onSelectionChange={({ countries, cities, locationLabel }) => {
          onLocationChange({ countries, cities, locationLabel });
          setLocationLabel(locationLabel);
        }}
        photos={photos}
        isPreparing={locationPreparing}
        preparingMessage={locationPreparingMessage}
        pendingCityCount={geocodePendingCount}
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
    justifyContent: "space-between",
    backgroundColor: "#fff",
    paddingHorizontal: 14,
    //paddingVertical: 10,
    height: 50,
    borderRadius: 12,
    // 그림자
    elevation: 3,
    shadowColor: "#000",
    shadowOpacity: 0.12,
    shadowOffset: { width: 0, height: 2 },
    shadowRadius: 4,
    flex: 1, // ← 레이블 옆에서 가능한 공간을 전부 차지함
    marginLeft: 12,
  },
  filterIcon: {
    alignItems: "center",
    justifyContent: "center",
  },
  filterValue: {
    fontSize: 12,
    color: "#000",
    flex: 1,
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
    justifyContent: "space-between",
    marginBottom: 12,
  },
  /* 2026.11.04 Location 행 비활성 표시 — 아이콘/입력 박스 위에 회색 레이어를 덮음 by yen */
  disabledOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "rgba(229, 231, 235, 0.85)",
  },
  disabledIconOverlay: {
    borderRadius: 13,
  },
  disabledCardOverlay: {
    borderRadius: 12,
  },
  filterCardNoShadow: {
    elevation: 0,
    shadowOpacity: 0,
  },
  filterValueArea: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },

  resetBadge: {
    flexDirection: "row", alignItems: "center", gap: 4, minHeight: 28,
    paddingHorizontal: 6, paddingVertical: 4, borderRadius: 6, marginLeft: 4, maxWidth: 130,
  },
  resetBadgeText: { flexShrink: 1, color: "#FFF", fontSize: 11, fontWeight: "700" },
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
  sheetContent: { paddingHorizontal: 14, paddingTop: 8, gap: 10 },
  sheetHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  sheetTitle: { flex: 1, fontWeight: "700", fontSize: 20, color: "#273247" },
  sheetClose: { width: 48, height: 48, alignItems: "center", justifyContent: "center" },
  sheetRow: { flexDirection: "row", gap: 10 },
  presetBtn: { minWidth: 0, borderRadius: 15 },
  pairedBtn: { flex: 1 },
  presetPressed: { opacity: 0.8 },
  presetTxt: { textAlign: "center", fontSize: 15, fontWeight: "600", color: "#FFF" },
  rangeBtnGradient: {
    flexGrow: 1,
    minHeight: 48,
    paddingVertical: 10,
    paddingHorizontal: 8,
    borderRadius: 15,
    justifyContent: "center",
    alignItems: "center",
  },
  timeZone: { marginTop: 3, color: "#778399", fontSize: 11 },
  searchHintTxt: {
    marginTop: 8,
    textAlign: "center",
    color: "#C0392B",
    fontSize: 12,
  },
});
