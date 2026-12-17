import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { createTerminalCalendarRoutes, moveDirection, visitDirection, RESERVATIONS_TERMINAL_START_GSI } from "./terminal-calendar.mjs";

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
    reservationId: "r3", terminalId: "NHMT", status: "COMPLETED",
    startAt: "2026-12-13T20:00:00.000Z", endAt: "2026-12-13T21:00:00.000Z", durationMins: 60,
  },
  { reservationId: "r4", terminalId: "NHMT", status: "DENIED", startAt: "2026-12-15T14:00:00.000Z", endAt: "2026-12-15T15:00:00.000Z" },
];
const MOVES = [
  { moveId: "m2", reservationId: "r1", cargoUnitID: "MSCU-2", direction: "IMPORT", moveType: "PICKUP", equipmentType: "FORKLIFT", sequence: 2 },
  { moveId: "m1", reservationId: "r1", cargoUnitID: "HLCU-1", direction: "IMPORT", moveType: "PICKUP", equipmentType: "FORKLIFT", sequence: 1, durationMins: 45 },
  { moveId: "m3", reservationId: "r2", cargoUnitID: "TGHU-3", moveType: "PICKUP", equipmentType: "CRANE", sequence: 1 },
  { moveId: "m4", reservationId: "r2", moveType: "DROPOFF", billOfLading: "BL-9", quantity: 2, sequence: 2 },
];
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
      if (name === "GetCommand") return { Item: { terminalId: "NHMT", timezone: "America/Chicago" } };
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
  test("returns visits overlapping the window with moves, equipment and requester, using the terminal/startAt GSI", async () => {
    const db = fakeDb();
    const res = await list(db, { ...WEEK, from: "2026-12-14T00:30:00.000Z" });
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.timeZone, "America/Chicago");
    assert.deepEqual(res.body.items.map((i) => i.reservationId), ["r2", "r1"]);
    assert.ok(db.calls.some((c) => c.table === "Reservations" && c.name === "QueryCommand" && c.index === RESERVATIONS_TERMINAL_START_GSI));

    const [r2, r1] = res.body.items;
    assert.equal(r1.requestingUserName, "Robert Brown");
    assert.equal(r1.direction, "IMPORT");
    assert.deepEqual(r1.equipment, [{ equipmentType: "FORKLIFT", label: "Forklift" }]);
    assert.deepEqual(r1.moves.map((m) => [m.moveId, m.durationMins, m.equipmentLabel]), [["m1", 45, "Forklift"], ["m2", 90, "Forklift"]]);

    // Older reservation without a stored name: looked up. Mixed moves: MIXED.
    assert.equal(r2.requestingUserName, "Old Timer");
    assert.equal(r2.direction, "MIXED");
    assert.equal(r2.changeRequested, true);
    assert.deepEqual(r2.moves[1], {
      moveId: "m4", sequence: 2, cargoUnitID: null, quantity: 2, direction: "EXPORT", moveType: "DROPOFF",
      equipmentType: null, equipmentLabel: null, durationMins: 120,
    });
  });

  test("leaves out denied requests and visits that ended before the window", async () => {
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

describe("directions", () => {
  test("stored direction wins, else pickups are imports", () => {
    assert.equal(moveDirection({ direction: "export", moveType: "PICKUP" }), "EXPORT");
    assert.equal(moveDirection({ moveType: "PICKUP" }), "IMPORT");
    assert.equal(moveDirection({ moveType: "DROPOFF" }), "EXPORT");
    assert.equal(moveDirection({}), "IMPORT");
    assert.equal(visitDirection([]), "IMPORT");
    assert.equal(visitDirection([{ direction: "IMPORT" }, { direction: "IMPORT" }]), "IMPORT");
  });
});
