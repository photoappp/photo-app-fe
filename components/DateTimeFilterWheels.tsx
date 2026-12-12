import { useMemo } from "react";
import { StyleSheet, View } from "react-native";
import FilterWheel from "@/components/FilterWheel";
import { Text } from "@/components/FixedText";
import { useI18n } from "@/components/context/useI18n";

const range = (start: number, end: number) =>
  Array.from({ length: end - start + 1 }, (_, index) => start + index);
const HOURS = range(0, 23);
const MINUTES = range(0, 59);
const pad = (value: number) => String(value).padStart(2, "0");

type Props<T> = {
  boundary: "start" | "end";
  value: T;
  onChange: (value: T) => void;
  onWheelScrolling: (field: string, active: boolean) => void;
  resetKey: number;
};

export function DateFilterWheels({
  boundary,
  value,
  onChange,
  onWheelScrolling,
  resetKey,
  maxDate,
}: Props<Date> & { maxDate: Date }) {
  const { t, language } = useI18n();
  const title = t(boundary === "start" ? "dateRangeStart" : "dateRangeEnd");
  const year = value.getFullYear();
  const month = value.getMonth() + 1;
  const day = value.getDate();
  const lastYear = maxDate.getFullYear();
  const firstYear = Math.min(1900, year);
  const lastMonth = year === lastYear ? maxDate.getMonth() + 1 : 12;
  const lastDay =
    year === lastYear && month === lastMonth
      ? maxDate.getDate()
      : new Date(year, month, 0).getDate();
  const years = useMemo(
    () => range(firstYear, lastYear),
    [firstYear, lastYear],
  );
  const months = useMemo(() => range(1, lastMonth), [lastMonth]);
  const days = useMemo(() => range(1, lastDay), [lastDay]);
  const monthFormatter = useMemo(
    () =>
      new Intl.DateTimeFormat(language, { month: "short", timeZone: "UTC" }),
    [language],
  );
  const change = (
    nextYear: number,
    requestedMonth: number,
    requestedDay: number,
  ) => {
    const nextMonth =
      nextYear === lastYear
        ? Math.min(requestedMonth, maxDate.getMonth() + 1)
        : requestedMonth;
    const maxDay = new Date(nextYear, nextMonth, 0).getDate();
    const nextDate = new Date(
      nextYear,
      nextMonth - 1,
      Math.min(requestedDay, maxDay),
    );
    onChange(nextDate > maxDate ? maxDate : nextDate);
  };
  const columns = [
    {
      field: "month",
      label: t("filterWheelMonth"),
      values: months,
      value: month,
      change: (next: number) => change(year, next, day),
      format: (next: number) =>
        language === "ko"
          ? String(next)
          : monthFormatter.format(new Date(Date.UTC(2020, next - 1, 1))),
    },
    {
      field: "day",
      label: t("filterWheelDay"),
      values: days,
      value: day,
      change: (next: number) => change(year, month, next),
    },
    {
      field: "year",
      label: t("filterWheelYear"),
      values: years,
      value: year,
      change: (next: number) => change(next, month, day),
    },
  ];

  return (
    <View>
      <Text style={styles.title}>{title}</Text>
      <View style={styles.wheels}>
        {columns.map((column) => (
          <FilterWheel
            key={column.field}
            label={column.label}
            accessibilityLabel={`${title}, ${column.label}`}
            values={column.values}
            value={column.value}
            onChange={column.change}
            onScrolling={(active) =>
              onWheelScrolling(`date-${boundary}-${column.field}`, active)
            }
            resetKey={resetKey}
            format={column.format}
          />
        ))}
      </View>
    </View>
  );
}

export function TimeFilterWheels({
  boundary,
  value,
  onChange,
  onWheelScrolling,
  resetKey,
}: Props<number>) {
  const { t } = useI18n();
  const title = t(boundary === "start" ? "dateRangeStart" : "dateRangeEnd");
  const hour = Math.floor(value / 60);
  const minute = value % 60;
  const columns = [
    {
      field: "hour",
      label: t("filterWheelHour"),
      values: HOURS,
      value: hour,
      change: (next: number) => onChange(next * 60 + minute),
    },
    {
      field: "minute",
      label: t("filterWheelMinute"),
      values: MINUTES,
      value: minute,
      change: (next: number) => onChange(hour * 60 + next),
    },
  ];
  return (
    <View style={styles.timeGroup}>
      <Text style={[styles.title, styles.timeTitle]}>{title}</Text>
      <View style={styles.wheels}>
        {columns.map((column) => (
          <FilterWheel
            key={column.field}
            label={column.label}
            accessibilityLabel={`${title}, ${column.label}`}
            values={column.values}
            value={column.value}
            onChange={column.change}
            onScrolling={(active) =>
              onWheelScrolling(`time-${boundary}-${column.field}`, active)
            }
            resetKey={resetKey}
            format={pad}
          />
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  title: { color: "#273247", fontSize: 15, marginBottom: 8 },
  timeGroup: { flex: 1, minWidth: 0 },
  timeTitle: { textAlign: "center" },
  wheels: {
    flexDirection: "row",
    gap: 4,
    borderWidth: 1,
    borderColor: "#E9EDF5",
    borderRadius: 15,
    padding: 6,
  },
});
