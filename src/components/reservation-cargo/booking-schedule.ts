import { addMinutes, format, startOfDay } from "date-fns";
import type { BookingDay, BookingSchedule } from "./reservation-manager-client";

// Helpers for the terminal's bookable days (see listBookingOptions). Dates and times are compared in the browser's
// time zone, which is assumed to be the terminal's; the server checks again in the terminal's own zone.

const minutesOf = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
};

export function scheduleDay(schedule: BookingSchedule, date: Date): BookingDay | undefined {
  const key = format(date, "yyyy-MM-dd");
  return schedule.days.find((d) => d.date === key);
}

// Inside the booking horizon (today through two weeks ahead).
export function inHorizon(schedule: BookingSchedule, date: Date) {
  return Boolean(scheduleDay(schedule, date));
}

// A visit starting `slot` minutes after midnight and lasting durationMins fits one of the day's open intervals.
export function slotFits(day: BookingDay | undefined, slot: number, durationMins: number) {
  return Boolean(day?.open.some((i) => slot >= minutesOf(i.open) && slot + durationMins <= minutesOf(i.close)));
}

// Whether [start, start + durationMins) is inside opening hours: true, false, or undefined beyond the schedule.
export function fitsOpenHours(schedule: BookingSchedule | undefined, start: Date, durationMins: number) {
  if (!schedule) return undefined;
  const day = scheduleDay(schedule, start);
  if (!day) return undefined;
  const slot = (start.getTime() - startOfDay(start).getTime()) / 60000;
  return slotFits(day, slot, durationMins);
}

// "Mon–Fri 07:00–17:00" style summary of a day, for hints: "07:00–17:00", or "Closed (Christmas)".
export function hoursLabel(day: BookingDay | undefined) {
  if (!day) return "";
  if (day.open.length === 0) return day.closure ? `Closed (${day.closure})` : "Closed";
  const hours = day.open.map((i) => `${i.open}–${i.close}`).join(", ");
  return day.closure ? `${hours} (${day.closure})` : hours;
}

export function endOfVisit(start: Date, durationMins: number) {
  return addMinutes(start, durationMins);
}
