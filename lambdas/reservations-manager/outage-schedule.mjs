// When a terminal resource (a gang, or later a unit) is offline: TerminalResources OUTAGE records, as saved by the
// terminal-resource Lambda (C-8). Pure functions, no AWS calls.
//
// An outage's startAt and endAt are its FIRST occurrence, in the terminal's local time with no zone
// ("2026-12-15T08:00:00"). With a recurrence, every later occurrence has the same length and starts at the same time of
// day on each date the rule matches, from the first date until recurrence.until (inclusive) if set:
//   DAILY    every `interval` days
//   WEEKLY   every `interval` weeks (weeks start Monday), on daysOfWeek
//   MONTHLY  every `interval` months, on daysOfMonth (cycle EACH) or on the weekNumber dayOfWeek (cycle ON_THE)
//   YEARLY   every `interval` years, in `months` (default: the first occurrence's month), on daysOfMonth / weekNumber
//            dayOfWeek, or on the first occurrence's day of the month when no cycle is set
// An outage with active === false is ignored.

const DAY_CODES = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];
const WEEK_NUMBERS = { FIRST: 1, SECOND: 2, THIRD: 3, FOURTH: 4 };
const DAY_MS = 24 * 60 * 60 * 1000;

// "2026-12-15T08:00:00" (terminal local, no zone) → milliseconds, treating the wall-clock time as if it were UTC.
// Only ever compared with other values made the same way.
export function localMs(local) {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2}))?)?/.exec(String(local ?? ""));
  if (!m) return NaN;
  return Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0));
}

// A UTC instant → the terminal's wall-clock time, in the same "as if UTC" milliseconds as localMs.
export function instantToLocalMs(iso, timeZone) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    })
      .formatToParts(new Date(iso))
      .map((p) => [p.type, p.value])
  );
  return Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
}

const dayStart = (ms) => Math.floor(ms / DAY_MS) * DAY_MS;

function dayMatches(date, recurrence) {
  const day = date.getUTCDate();
  if (recurrence.cycle === "EACH") return (recurrence.daysOfMonth || []).map(Number).includes(day);
  if (recurrence.cycle === "ON_THE") {
    if (DAY_CODES[date.getUTCDay()] !== recurrence.dayOfWeek) return false;
    if (recurrence.weekNumber === "LAST") {
      const daysInMonth = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
      return day + 7 > daysInMonth;
    }
    return Math.ceil(day / 7) === WEEK_NUMBERS[recurrence.weekNumber];
  }
  return null; // no cycle
}

// Does the rule put an occurrence on this date? `dateMs` and `firstMs` are local midnights (localMs of a date).
export function occursOn(recurrence, firstMs, dateMs) {
  if (dateMs < firstMs) return false;
  if (recurrence.until && dateMs > localMs(recurrence.until)) return false;
  const interval = Math.max(1, Number(recurrence.interval) || 1);
  const date = new Date(dateMs);
  const first = new Date(firstMs);
  switch (recurrence.frequency) {
    case "DAILY":
      return Math.round((dateMs - firstMs) / DAY_MS) % interval === 0;
    case "WEEKLY": {
      if (!(recurrence.daysOfWeek || []).includes(DAY_CODES[date.getUTCDay()])) return false;
      const monday = (ms) => ms - ((new Date(ms).getUTCDay() + 6) % 7) * DAY_MS;
      return Math.round((monday(dateMs) - monday(firstMs)) / (7 * DAY_MS)) % interval === 0;
    }
    case "MONTHLY": {
      const months = (date.getUTCFullYear() - first.getUTCFullYear()) * 12 + date.getUTCMonth() - first.getUTCMonth();
      return months % interval === 0 && dayMatches(date, recurrence) === true;
    }
    case "YEARLY": {
      if ((date.getUTCFullYear() - first.getUTCFullYear()) % interval !== 0) return false;
      const months = recurrence.months?.length ? recurrence.months.map(Number) : [first.getUTCMonth() + 1];
      if (!months.includes(date.getUTCMonth() + 1)) return false;
      const byCycle = dayMatches(date, recurrence);
      return byCycle === null ? date.getUTCDate() === first.getUTCDate() : byCycle;
    }
    default:
      return false;
  }
}

// The first occurrence of `outage` that overlaps [windowStart, windowEnd) (both localMs), as { start, end } in localMs,
// or null.
export function overlappingOccurrence(outage, windowStart, windowEnd) {
  if (!outage || outage.active === false) return null;
  const firstStart = localMs(outage.startAt);
  const firstEnd = localMs(outage.endAt);
  if (!(firstEnd > firstStart) || !(windowEnd > windowStart)) return null;
  const overlaps = (start, end) => start < windowEnd && end > windowStart;

  if (!outage.recurrence) return overlaps(firstStart, firstEnd) ? { start: firstStart, end: firstEnd } : null;

  const length = firstEnd - firstStart;
  const timeOfDay = firstStart - dayStart(firstStart);
  const firstDate = dayStart(firstStart);
  // An occurrence starting up to `length` before the window can still reach into it.
  for (let date = dayStart(windowStart - length - timeOfDay); date <= dayStart(windowEnd); date += DAY_MS) {
    if (!occursOn(outage.recurrence, firstDate, date)) continue;
    const start = date + timeOfDay;
    if (overlaps(start, start + length)) return { start, end: start + length };
  }
  return null;
}

// "2026-12-15T08:00" for messages, from localMs.
export function formatLocal(ms) {
  return new Date(ms).toISOString().slice(0, 16);
}
