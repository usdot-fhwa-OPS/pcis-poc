import { format } from "date-fns";

// "45 Minutes", "1 Hour", "2.5 Hours"
export function formatDuration(minutes: number) {
  if (minutes < 60) return `${minutes} Minutes`;
  const hours = Number((minutes / 60).toFixed(2));
  return `${hours} ${hours === 1 ? "Hour" : "Hours"}`;
}

export function toZonedWallClock(value: Date | string, timeZone: string) {
  const date = typeof value === "string" ? new Date(value) : value;
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    })
      .formatToParts(date)
      .map((p) => [p.type, p.value])
  );
  return new Date(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
}

// "Fri, 4/24/2026, 12:00 PM" (dates always show the day of week)
export function formatReservationTime(value: Date | string, timeZone?: string) {
  const date = typeof value === "string" ? new Date(value) : value;
  return format(timeZone ? toZonedWallClock(date, timeZone) : date, "EEE, M/d/yyyy, h:mm a");
}
