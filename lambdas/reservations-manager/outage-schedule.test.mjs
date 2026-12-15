import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { instantToLocalMs, localMs, occursOn, overlappingOccurrence } from "./outage-schedule.mjs";

const hits = (outage, from, to) => overlappingOccurrence(outage, localMs(from), localMs(to)) !== null;

describe("one-off outages", () => {
  const outage = { startAt: "2026-12-02T08:00:00", endAt: "2026-12-02T12:00:00" };
  test("overlap, touching edges and inactive", () => {
    assert.equal(hits(outage, "2026-12-02T11:00", "2026-12-02T13:00"), true);
    assert.equal(hits(outage, "2026-12-02T06:00", "2026-12-02T09:00"), true);
    assert.equal(hits(outage, "2026-12-02T12:00", "2026-12-02T13:00"), false, "a visit starting as the outage ends is fine");
    assert.equal(hits(outage, "2026-12-02T07:00", "2026-12-02T08:00"), false);
    assert.equal(hits({ ...outage, active: false }, "2026-12-02T09:00", "2026-12-02T10:00"), false);
  });
});

describe("repeating outages", () => {
  test("daily every 2 days, until a date", () => {
    const outage = { startAt: "2026-12-01T08:00:00", endAt: "2026-12-01T10:00:00", recurrence: { frequency: "DAILY", interval: 2, until: "2026-12-07" } };
    assert.equal(hits(outage, "2026-12-03T09:00", "2026-12-03T09:30"), true);
    assert.equal(hits(outage, "2026-12-04T09:00", "2026-12-04T09:30"), false, "off day");
    assert.equal(hits(outage, "2026-12-09T09:00", "2026-12-09T09:30"), false, "after until");
    assert.equal(hits(outage, "2026-11-29T09:00", "2026-11-29T09:30"), false, "before the first occurrence");
  });

  test("weekly every 2 weeks on Mon and Wed", () => {
    // 2026-12-07 is a Monday.
    const outage = { startAt: "2026-12-07T13:00:00", endAt: "2026-12-07T15:00:00", recurrence: { frequency: "WEEKLY", interval: 2, daysOfWeek: ["MON", "WED"] } };
    assert.equal(hits(outage, "2026-12-09T14:00", "2026-12-09T14:30"), true, "Wed, same week");
    assert.equal(hits(outage, "2026-12-14T14:00", "2026-12-14T14:30"), false, "Mon of the off week");
    assert.equal(hits(outage, "2026-12-21T14:00", "2026-12-21T14:30"), true, "Mon two weeks later");
    assert.equal(hits(outage, "2026-12-22T14:00", "2026-12-22T14:30"), false, "Tue");
  });

  test("an occurrence that runs past midnight reaches a visit the next morning", () => {
    const outage = { startAt: "2026-12-12T22:00:00", endAt: "2026-12-13T06:00:00", recurrence: { frequency: "WEEKLY", interval: 1, daysOfWeek: ["SAT"] } };
    assert.equal(hits(outage, "2026-12-20T05:00", "2026-12-20T07:00"), true, "Sunday 5 AM, inside Saturday night's outage");
    assert.equal(hits(outage, "2026-12-20T07:00", "2026-12-20T08:00"), false);
  });

  test("monthly on given dates and on the last Friday", () => {
    const each = { startAt: "2027-01-10T10:00:00", endAt: "2027-01-10T12:00:00", recurrence: { frequency: "MONTHLY", interval: 3, cycle: "EACH", daysOfMonth: [10, 15, 27] } };
    assert.equal(hits(each, "2027-04-15T11:00", "2027-04-15T11:30"), true, "3 months on, the 15th");
    assert.equal(hits(each, "2027-02-15T11:00", "2027-02-15T11:30"), false, "off month");
    const lastFri = { startAt: "2026-12-25T08:00:00", endAt: "2026-12-25T09:00:00", recurrence: { frequency: "MONTHLY", interval: 1, cycle: "ON_THE", weekNumber: "LAST", dayOfWeek: "FRI" } };
    assert.equal(hits(lastFri, "2027-01-29T08:30", "2027-01-29T08:45"), true, "Jan 29 2027 is the last Friday");
    assert.equal(hits(lastFri, "2027-01-22T08:30", "2027-01-22T08:45"), false);
    const second = { startAt: "2026-12-08T08:00:00", endAt: "2026-12-08T09:00:00", recurrence: { frequency: "MONTHLY", interval: 1, cycle: "ON_THE", weekNumber: "SECOND", dayOfWeek: "TUE" } };
    assert.equal(hits(second, "2027-01-12T08:30", "2027-01-12T08:45"), true, "Jan 12 2027 is the second Tuesday");
  });

  test("yearly in June and December on the first Monday, and yearly on the same date", () => {
    const outage = { startAt: "2026-12-07T08:00:00", endAt: "2026-12-07T17:00:00", recurrence: { frequency: "YEARLY", interval: 1, months: [6, 12], cycle: "ON_THE", weekNumber: "FIRST", dayOfWeek: "MON" } };
    assert.equal(hits(outage, "2027-06-07T09:00", "2027-06-07T10:00"), true, "June 7 2027 is the first Monday");
    assert.equal(hits(outage, "2027-07-05T09:00", "2027-07-05T10:00"), false);
    const sameDate = { startAt: "2026-07-04T00:00:00", endAt: "2026-07-05T00:00:00", recurrence: { frequency: "YEARLY", interval: 1 } };
    assert.equal(hits(sameDate, "2027-07-04T12:00", "2027-07-04T13:00"), true);
    assert.equal(hits(sameDate, "2027-07-05T12:00", "2027-07-05T13:00"), false);
  });

  test("occursOn ignores dates before the first one", () => {
    assert.equal(occursOn({ frequency: "DAILY", interval: 1 }, localMs("2026-12-10"), localMs("2026-12-09")), false);
  });
});

test("instantToLocalMs converts a UTC instant to the terminal's wall clock, across daylight saving", () => {
  assert.equal(instantToLocalMs("2026-12-02T14:00:00.000Z", "America/New_York"), localMs("2026-12-02T09:00:00"));
  assert.equal(instantToLocalMs("2026-07-02T14:00:00.000Z", "America/New_York"), localMs("2026-07-02T10:00:00"));
});
