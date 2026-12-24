import type { ScheduledReservation } from "../reservation-cargo/reservation-manager-client";
import type { DayCode, TerminalHours } from "../terminal-resource/terminal-resource-manager-client";
import { toZonedWallClock } from "../reservation-cargo/reservation-format";

export const DEFAULT_TIME_ZONE = "America/New_York";

// ---------- Block colour, directions and statuses ----------

// One colour for every block for now; statuses will get their own colours later. Direction is shown by an icon.
export const BLOCK_COLOR = "#2563eb";

export const DIRECTIONS = [
  { value: "IMPORT", label: "Import" },
  { value: "EXPORT", label: "Export" },
  { value: "MIXED", label: "Import & export" },
] as const;

export const directionLabel = (direction: string) => DIRECTIONS.find((d) => d.value === direction)?.label ?? direction;

// The Ongoing tab's pickup statuses: a visit is late when any of its units is "Late for Pick Up"; otherwise it's
// pending pickup, or in progress once its slot has started.
export const STATUSES = [
  { value: "PENDING", label: "Pending pick up" },
  { value: "IN_PROGRESS", label: "In progress" },
  { value: "LATE", label: "Late for pick up" },
] as const;

export function displayStatus(v: ScheduledReservation) {
  if (v.late) return "LATE";
  return v.status === "IN_PROGRESS" ? "IN_PROGRESS" : "PENDING";
}

export const statusLabel = (status: string) => STATUSES.find((s) => s.value === status)?.label ?? status;

// ---------- Terminal hours → grid range and shading ----------

const DAY_INDEX: Record<DayCode, number> = { SUN: 0, MON: 1, TUE: 2, WED: 3, THU: 4, FRI: 5, SAT: 6 };

const toMinutes = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + (m || 0);
};
const toHHMM = (minutes: number) =>
  `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

// Whether the terminal has saved any opening hours (with none, every day counts as open all day).
export function hasHours(hours: TerminalHours | undefined) {
  return Boolean(hours?.weeklyHours && Object.values(hours.weeklyHours).some((day) => day?.length));
}

// FullCalendar businessHours: the open intervals, so closed time is shaded.
export function businessHours(hours: TerminalHours | undefined) {
  if (!hours || !hasHours(hours)) return false;
  return (Object.entries(hours.weeklyHours) as [DayCode, { open: string; close: string }[]][]).flatMap(([day, intervals]) =>
    (intervals ?? []).map((i) => ({ daysOfWeek: [DAY_INDEX[day]], startTime: i.open, endTime: i.close }))
  );
}

// The week view's first and last time: the earliest opening to the latest closing across the week, widened to
// whole hours and to fit any visit outside them (overtime), all in the terminal's time zone.
export function gridTimeRange(hours: TerminalHours | undefined, visits: ScheduledReservation[], timeZone: string) {
  if (!hours || !hasHours(hours)) return { slotMinTime: "00:00", slotMaxTime: "24:00" };
  let min = 24 * 60;
  let max = 0;
  for (const intervals of Object.values(hours.weeklyHours)) {
    for (const i of intervals ?? []) {
      min = Math.min(min, toMinutes(i.open));
      max = Math.max(max, toMinutes(i.close));
    }
  }
  for (const v of visits) {
    const start = toZonedWallClock(v.startAt, timeZone);
    const end = toZonedWallClock(v.endAt, timeZone);
    min = Math.min(min, start.getHours() * 60 + start.getMinutes());
    // A visit that runs past midnight fills the rest of its first day.
    const sameDay = end.toDateString() === start.toDateString();
    max = Math.max(max, sameDay ? end.getHours() * 60 + end.getMinutes() : 24 * 60);
  }
  min = Math.floor(min / 60) * 60;
  max = Math.min(24 * 60, Math.ceil(max / 60) * 60);
  if (max <= min) return { slotMinTime: "00:00", slotMaxTime: "24:00" };
  return { slotMinTime: toHHMM(min), slotMaxTime: toHHMM(max) };
}

// ---------- Filters ----------

export type ScheduleFilters = {
  directions: string[];
  equipment: string[];
  statuses: string[];
  coordinators: string[];
};

// An empty list means "any".
export const DEFAULT_FILTERS: ScheduleFilters = { directions: [], equipment: [], statuses: [], coordinators: [] };

export const coordinatorKey = (v: ScheduledReservation) => (v.requestingUserEmail ?? "").toLowerCase();
export const coordinatorName = (v: ScheduledReservation) => v.requestingUserName || v.requestingUserEmail || "Unknown";

export function visitEquipmentTypes(v: ScheduledReservation) {
  return [...new Set([...v.equipment.map((e) => e.equipmentType), ...v.moves.map((m) => m.equipmentType).filter(Boolean)])] as string[];
}

export function matchesFilters(v: ScheduledReservation, f: ScheduleFilters) {
  if (f.directions.length && !f.directions.includes(v.direction)) return false;
  if (f.statuses.length && !f.statuses.includes(displayStatus(v))) return false;
  if (f.coordinators.length && !f.coordinators.includes(coordinatorKey(v))) return false;
  if (f.equipment.length && !visitEquipmentTypes(v).some((e) => f.equipment.includes(e))) return false;
  return true;
}

// "3 units", "1 unit".
export function unitSummary(v: ScheduledReservation) {
  const count = v.moves.length;
  return `${count} ${count === 1 ? "unit" : "units"}`;
}
