import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { createTerminalCalendarRoutes, isOngoingUnit, moveDirection, visitDirection, RESERVATIONS_TERMINAL_START_GSI } from "./terminal-calendar.mjs";

const response = (statusCode, body) => ({ statusCode, body });

const TO = { email: "to@example.com", "custom:role": "Terminal Operator", "custom:terminalId": "NHMT" };
const verifyAs = (claims) => async () => claims;

const RESERVATIONS = [
  {
    reservationId: "r1", confirmationCode: "PCIS-AAAA-0001", terminalId: "NHMT", status: "CONFIRMED",
    startAt: "2026-12-14T14:00:00.000Z", endAt: "2026-12-14T15:30:00.000Z", durationMins: 90,
    equipmentType: "FORKLIFT", requestingUserEmail: "tc@example.com", requestingUserName: "Robert Brown",
  },
  // Starts the evening before the window and runs into it.
  {
    reservationId: "r2", confirmationCode: "PCIS-AAAA-0002", terminalId: "NHMT", status: "IN_PROGRESS",
    startAt: "2026-12-13T23:00:00.000Z", endAt: "2026-12-14T01:00:00.000Z", durationMins: 120,
    equipmentTypes: ["CRANE"], requestingUserEmail: "old@example.com", changeRequest: { startAt: "x" },
  },
  // Ended before the window.
  {
    reservationId: "r3", terminalId: "NHMT", status: "CONFIRMED",
    startAt: "2026-12-13T20:00:00.000Z", endAt: "2026-12-13T21:00:00.000Z", durationMins: 60,
  },
  // Not ongoing: the Ongoing tab doesn't show these.
  { reservationId: "r4", terminalId: "NHMT", status: "REQUESTED", startAt: "2026-12-15T14:00:00.000Z", endAt: "2026-12-15T15:00:00.000Z" },
  { reservationId: "r5", terminalId: "NHMT", status: "COMPLETED", startAt: "2026-12-15T16:00:00.000Z", endAt: "2026-12-15T17:00:00.000Z" },
  // Confirmed, but its only unit has already been picked up.
  { reservationId: "r6", terminalId: "NHMT", status: "CONFIRMED", startAt: "2026-12-16T14:00:00.000Z", endAt: "2026-12-16T15:00:00.000Z" },
];
const MOVES = [
  { moveId: "m2", reservationId: "r1", cargoUnitID: "MSCU-2", direction: "IMPORT", moveType: "PICKUP", equipmentType: "FORKLIFT", sequence: 2 },
  { moveId: "m1", reservationId: "r1", cargoUnitID: "HLCU-1", direction: "IMPORT", moveType: "PICKUP", equipmentType: "FORKLIFT", sequence: 1, durationMins: 45 },
  { moveId: "m3", reservationId: "r2", cargoUnitID: "TGHU-3", moveType: "PICKUP", equipmentType: "CRANE", sequence: 1 },
  // Export move on the same visit.
  { moveId: "m4", reservationId: "r2", cargoUnitID: "EXPU-4", direction: "EXPORT", moveType: "DROPOFF", sequence: 2 },
  { moveId: "m5", reservationId: "r4", cargoUnitID: "REQU-5", direction: "IMPORT", sequence: 1 },
  { moveId: "m6", reservationId: "r5", cargoUnitID: "DONE-6", direction: "IMPORT", sequence: 1 },
  { moveId: "m7", reservationId: "r6", cargoUnitID: "GONE-7", direction: "IMPORT", sequence: 1 },
];
const CARGO = {
  "HLCU-1": { cargoUnitID: "HLCU-1", reservationId: "r1", reservationStatus: "Pending Pick Up" },
  "MSCU-2": { cargoUnitID: "MSCU-2", reservationId: "r1", reservationStatus: "Late for Pick Up" },
  // An older unit without reservationId still counts.
  "TGHU-3": { cargoUnitID: "TGHU-3", reservationStatus: "Pending Pick Up" },
  "EXPU-4": { cargoUnitID: "EXPU-4", reservationId: "r2", reservationStatus: "Pending Pick Up" },
  "REQU-5": { cargoUnitID: "REQU-5", reservationId: "r4", reservationStatus: "Pending Reservation Approval" },
  "DONE-6": { cargoUnitID: "DONE-6", reservationId: "r5", reservationStatus: "Picked Up" },
  "GONE-7": { cargoUnitID: "GONE-7", reservationId: "r6", reservationStatus: "Picked Up" },
};
const LABELS = [
  { terminalId: "NHMT", sk: "EQTYPE#FORKLIFT", record: { equipmentType: "FORKLIFT", label: "Forklift" } },
  { terminalId: "NHMT", sk: "EQTYPE#CRANE", record: { equipmentType: "CRANE", label: "Mobile Crane" } },
];

function fakeDb({ missingIndex = false } = {}) {
  const calls = [];
  const inWindow = (r, v) => r.terminalId === v[":t"] && r.startAt >= v[":from"] && r.startAt <= v[":to"];
  return {
    calls,
    async send(cmd) {
      const name = cmd.constructor.name;
      const { input } = cmd;
      calls.push({ name, table: input.TableName, index: input.IndexName });
      const v = input.ExpressionAttributeValues;
      if (name === "GetCommand") {
        if (input.TableName === "CargoUnits") return { Item: CARGO[input.Key.cargoUnitID] };
        return { Item: { terminalId: "NHMT", timezone: "America/Chicago" } };
      }
      if (input.TableName === "Reservations") {
        if (name === "QueryCommand" && missingIndex) {
          throw Object.assign(new Error("The table does not have the specified index"), { name: "ValidationException" });
        }
        return { Items: RESERVATIONS.filter((r) => inWindow(r, v)) };
      }
      if (input.TableName === "ReservationMoves") return { Items: MOVES.filter((m) => m.reservationId === v[":r"]) };
      if (input.TableName === "TerminalResources") return { Items: LABELS };
      throw new Error(`unexpected ${name} ${input.TableName}`);
    },
  };
}

const list = (db, params, claims = TO, lookupUser = async () => ({ name: "Old Timer" })) =>
  createTerminalCalendarRoutes({ db, response, verify: verifyAs(claims), lookupUser }).listTerminalSchedule({
    headers: { Authorization: "Bearer t" },
    queryStringParameters: params,
  });

const WEEK = { terminalId: "NHMT", from: "2026-12-14T06:00:00.000Z", to: "2026-12-21T06:00:00.000Z" };

describe("GET /listTerminalSchedule", () => {
  test("returns ongoing visits with their cargo awaiting pickup, using the terminal/startAt GSI", async () => {
    const db = fakeDb();
    const res = await list(db, { ...WEEK, from: "2026-12-14T00:30:00.000Z" });
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.timeZone, "America/Chicago");
    assert.deepEqual(res.body.items.map((i) => i.reservationId), ["r2", "r1"]);
    assert.ok(db.calls.some((c) => c.table === "Reservations" && c.name === "QueryCommand" && c.index === RESERVATIONS_TERMINAL_START_GSI));

    const [r2, r1] = res.body.items;
    assert.equal(r1.requestingUserName, "Robert Brown");
    assert.equal(r1.late, true);
    assert.equal(r1.direction, "IMPORT");
    assert.deepEqual(r1.equipment, [{ equipmentType: "FORKLIFT", label: "Forklift" }]);
    assert.deepEqual(
      r1.moves.map((m) => [m.moveId, m.pickupStatus, m.durationMins, m.equipmentLabel]),
      [["m1", "Pending Pick Up", 45, "Forklift"], ["m2", "Late for Pick Up", 90, "Forklift"]]
    );

    // Older reservation without a stored name: looked up. An import and an export move: MIXED.
    assert.equal(r2.requestingUserName, "Old Timer");
    assert.equal(r2.late, false);
    assert.equal(r2.changeRequested, true);
    assert.equal(r2.direction, "MIXED");
    assert.deepEqual(r2.moves.map((m) => [m.cargoUnitID, m.direction, m.pickupStatus]), [
      ["TGHU-3", "IMPORT", "Pending Pick Up"],
      ["EXPU-4", "EXPORT", "Pending Pick Up"],
    ]);
  });

  test("leaves out visits that aren't ongoing, have nothing awaiting pickup, or ended before the window", async () => {
    const res = await list(fakeDb(), { ...WEEK, from: "2026-12-14T02:00:00.000Z" });
    assert.deepEqual(res.body.items.map((i) => i.reservationId), ["r1"]);
  });

  test("falls back to a scan when the GSI isn't deployed", async () => {
    const db = fakeDb({ missingIndex: true });
    const res = await list(db, WEEK);
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body.items.map((i) => i.reservationId), ["r1"]);
    assert.ok(db.calls.some((c) => c.table === "Reservations" && c.name === "ScanCommand"));
  });

  test("defaults to the TO's only terminal", async () => {
    const res = await list(fakeDb(), { from: WEEK.from, to: WEEK.to });
    assert.equal(res.body.terminalId, "NHMT");
  });

  test("only Terminal Operators of that terminal", async () => {
    assert.equal((await list(fakeDb(), WEEK, { ...TO, "custom:role": "Trucking Operator" })).statusCode, 403);
    assert.equal((await list(fakeDb(), { ...WEEK, terminalId: "OTHER" })).statusCode, 404);
    assert.equal((await list(fakeDb(), WEEK, { ...TO, "custom:terminalId": "" })).statusCode, 403);
    const two = { ...TO, "custom:terminalId": "NHMT, SHMT" };
    assert.equal((await list(fakeDb(), { from: WEEK.from, to: WEEK.to }, two)).statusCode, 400);
  });

  test("validates the window", async () => {
    assert.equal((await list(fakeDb(), { ...WEEK, from: "soon" })).statusCode, 400);
    assert.equal((await list(fakeDb(), { ...WEEK, to: WEEK.from })).statusCode, 400);
    assert.equal((await list(fakeDb(), { ...WEEK, to: "2027-03-01T00:00:00.000Z" })).statusCode, 400);
  });
});

describe("helpers", () => {
  test("stored direction wins, else pickups are imports", () => {
    assert.equal(moveDirection({ direction: "export", moveType: "PICKUP" }), "EXPORT");
    assert.equal(moveDirection({ moveType: "PICKUP" }), "IMPORT");
    assert.equal(moveDirection({ moveType: "DROPOFF" }), "EXPORT");
    assert.equal(moveDirection({}), "IMPORT");
    assert.equal(visitDirection([{ direction: "EXPORT" }, { moveType: "DROPOFF" }]), "EXPORT");
    assert.equal(visitDirection([]), "IMPORT");
  });

  test("a unit is ongoing when pending or late for pickup on this visit", () => {
    assert.equal(isOngoingUnit({ reservationStatus: "Pending Pick Up", reservationId: "r1" }, "r1"), true);
    assert.equal(isOngoingUnit({ reservationStatus: "Late for Pick Up" }, "r1"), true);
    assert.equal(isOngoingUnit({ reservationStatus: "Pending Pick Up", reservationId: "other" }, "r1"), false);
    assert.equal(isOngoingUnit({ reservationStatus: "Picked Up", reservationId: "r1" }, "r1"), false);
    assert.equal(isOngoingUnit(undefined, "r1"), false);
  });
});
