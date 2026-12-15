// When a terminal is open for visits: BerthConfig.weeklyHours (F-5) plus TerminalResources CLOSURE records (holidays
// and other closures, C-2). Pure functions, no AWS calls.
//
// weeklyHours: { MON: [{ open: "07:00", close: "17:00" }], …, SUN: [] }; a missing or empty day is closed.
// A closure: { date: "2026-12-25", reason, openIntervals? } replaces that date's weekly hours; without
// openIntervals the terminal is closed all day.
// A terminal with no weeklyHours saved at all hasn't set its hours up yet: every day counts as open, and only
// closures apply. Times are the terminal's wall-clock time (BerthConfig.timezone).
//
// Stakeholder rules (Dec 2026) for Transportation Coordinators: no times in the past, at most two weeks ahead, and
// the whole visit inside the opening hours of its day. More than one visit in the same slot is allowed: that's the
// Terminal Operator's call.

import { formatLocal, instantToLocalMs } from "./outage-schedule.mjs";

export const BOOKING_HORIZON_DAYS = 14;
const WEEK = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];
const DAY_MS = 24 * 60 * 60 * 1000;
const DAY_NAMES = { SUN: "Sunday", MON: "Monday", TUE: "Tuesday", WED: "Wednesday", THU: "Thursday", FRI: "Friday", SAT: "Saturday" };

const minutesOf = (hhmm) => {
  const [h, m] = String(hhmm).split(":").map(Number);
  return h * 60 + m;
};
const dateMs = (date) => Date.parse(`${date}T00:00:00Z`);
const addDays = (date, days) => new Date(dateMs(date) + days * DAY_MS).toISOString().slice(0, 10);
const dayCode = (date) => WEEK[new Date(dateMs(date)).getUTCDay()];

// "Wed 12/23/2026" for messages.
export function formatDate(date) {
  const [y, m, d] = date.split("-");
  return `${dayCode(date).charAt(0)}${dayCode(date).slice(1).toLowerCase()} ${m}/${d}/${y}`;
}

const formatIntervals = (intervals) => intervals.map((i) => `${i.open}–${i.close}`).join(", ");

// closures: array of CLOSURE records → { "2026-12-25": record }.
export function closuresByDate(records = []) {
  return Object.fromEntries(records.filter((r) => r?.date).map((r) => [r.date, r]));
}

// The open intervals on one local date, and the closure reason if a closure applies.
export function hoursOn(date, weeklyHours, closures = {}) {
  const closure = closures[date];
  if (closure) return { intervals: Array.isArray(closure.openIntervals) ? closure.openIntervals : [], closure: closure.reason || "Closed" };
  if (!weeklyHours) return { intervals: [{ open: "00:00", close: "24:00" }], hoursNotSet: true };
  const day = weeklyHours[dayCode(date)];
  return { intervals: Array.isArray(day) ? day : [] };
}

// The terminal's local date of an instant: "2026-12-09".
export function localDate(iso, timeZone) {
  return formatLocal(instantToLocalMs(iso, timeZone)).slice(0, 10);
}

// The bookable days a Transportation Coordinator can pick from: today through today + BOOKING_HORIZON_DAYS.
export function bookingSchedule({ now, timeZone, weeklyHours, closures = {} }) {
  const today = localDate(now.toISOString(), timeZone);
  const days = [];
  for (let i = 0; i <= BOOKING_HORIZON_DAYS; i++) {
    const date = addDays(today, i);
    const { intervals, closure } = hoursOn(date, weeklyHours, closures);
    days.push({ date, day: dayCode(date), open: intervals, ...(closure ? { closure } : {}) });
  }
  return { timeZone, horizonDays: BOOKING_HORIZON_DAYS, lastDate: days[days.length - 1].date, hoursSet: Boolean(weeklyHours), days };
}

// Why [startAt, endAt) can't be booked by a Transportation Coordinator, or null.
// horizon: false skips the two-week limit (the Terminal Operator's reschedules).
export function windowProblem({ startAt, endAt, now, timeZone, weeklyHours, closures = {}, horizon = true }) {
  const startLocal = instantToLocalMs(startAt, timeZone);
  const endLocal = instantToLocalMs(endAt, timeZone);
  const date = formatLocal(startLocal).slice(0, 10);
  if (horizon) {
    const lastDate = addDays(localDate(now.toISOString(), timeZone), BOOKING_HORIZON_DAYS);
    if (date > lastDate) return `Reservations can be made up to two weeks ahead, through ${formatDate(lastDate)}.`;
  }
  return hoursProblem({ date, startLocal, endLocal, weeklyHours, closures });
}

// Why the window isn't inside that day's opening hours, or null.
export function hoursProblem({ date, startLocal, endLocal, weeklyHours, closures }) {
  const { intervals, closure } = hoursOn(date, weeklyHours, closures);
  if (intervals.length === 0) {
    return closure
      ? `The terminal is closed on ${formatDate(date)} (${closure}).`
      : `The terminal is closed on ${DAY_NAMES[dayCode(date)]}s.`;
  }
  const dayStart = dateMs(date);
  const startMin = (startLocal - dayStart) / 60000;
  const endMin = (endLocal - dayStart) / 60000;
  const fits = intervals.some((i) => startMin >= minutesOf(i.open) && endMin <= minutesOf(i.close));
  if (fits) return null;
  return `The visit has to fit inside the terminal's opening hours on ${formatDate(date)}: ${formatIntervals(intervals)}.`;
}

// Whether a window is outside opening hours (for overtime): the same check without the horizon.
export function isOutsideHours({ startAt, endAt, timeZone, weeklyHours, closures = {} }) {
  const startLocal = instantToLocalMs(startAt, timeZone);
  const endLocal = instantToLocalMs(endAt, timeZone);
  const date = formatLocal(startLocal).slice(0, 10);
  return hoursProblem({ date, startLocal, endLocal, weeklyHours, closures }) !== null;
}
