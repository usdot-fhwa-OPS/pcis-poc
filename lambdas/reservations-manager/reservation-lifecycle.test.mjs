import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { createReservationLifecycleRoutes } from "./reservation-lifecycle.mjs";
import { ACCEPTED_STATUS } from "./reservation-request.mjs";

// Wed 2026-11-18 10:00 in New York. NHMT is open Mon-Fri 07:00-17:00.
const NOW = new Date("2026-11-18T15:00:00Z");
const TO = { email: "to@example.com", "custom:role": "Terminal Operator", "custom:terminalId": "NHMT" };
const TC = { email: "tc@example.com", "custom:role": "Trucking Operator", given_name: "Tess", family_name: "Coord" };
const BCO = { email: "bco@example.com", "custom:role": "Beneficiary Cargo Owner" };
const WEEK = Object.fromEntries(
  ["MON", "TUE", "WED", "THU", "FRI"].map((d) => [d, [{ open: "07:00", close: "17:00" }]]).concat([["SAT", []], ["SUN", []]])
);

const KEYS = { CargoUnits: "cargoUnitID", Reservations: "reservationId", ReservationMoves: "moveId", ReservationEvents: "eventId", BerthConfig: "terminalId" };

// In-memory DynamoDB stand-in for the expressions this module uses.
class FakeDb {
  constructor() {
    this.tables = Object.fromEntries([...Object.keys(KEYS), "TerminalResources"].map((t) => [t, new Map()]));
  }
  id(table, key) {
    return table === "TerminalResources" ? `${key.terminalId}|${key.sk}` : key[KEYS[table]];
  }
  put(table, item) {
    this.tables[table].set(this.id(table, item), structuredClone(item));
  }
  check(item, expr, names = {}, values = {}) {
    if (!expr) return true;
    const field = (f) => item?.[names[f] ?? f];
    const splitTop = (e, sep) => {
      const parts = [];
      let depth = 0;
      let last = 0;
      for (let i = 0; i < e.length; i++) {
        if (e[i] === "(") depth++;
        else if (e[i] === ")") depth--;
        else if (depth === 0 && e.startsWith(sep, i)) {
          parts.push(e.slice(last, i));
          last = i + sep.length;
        }
      }
      return [...parts, e.slice(last)];
    };
    const evaluate = (e) => {
      e = e.trim();
      const ands = splitTop(e, " AND ");
      if (ands.length > 1) return ands.every(evaluate);
      const ors = splitTop(e, " OR ");
      if (ors.length > 1) return ors.some(evaluate);
      if (e.startsWith("(") && e.endsWith(")") && splitTop(e.slice(1, -1), ")").length === 1) return evaluate(e.slice(1, -1));
      let m;
      if ((m = e.match(/^attribute_not_exists\((\w+)\)$/))) return field(m[1]) === undefined;
      if ((m = e.match(/^contains\((\w+), (:\w+)\)$/))) return (field(m[1]) || []).includes(values[m[2]]);
      if ((m = e.match(/^(#?\w+) IN \(([^)]*)\)$/))) return m[2].split(", ").map((k) => values[k]).includes(field(m[1]));
      if ((m = e.match(/^(#?\w+) (<=|>=|=) (:\w+)$/))) {
        const [a, b] = [field(m[1]), values[m[3]]];
        return m[2] === "=" ? a === b : m[2] === "<=" ? a <= b : a >= b;
      }
      throw new Error(`FakeDb can't read: ${e}`);
    };
    return evaluate(expr);
  }
  async send(cmd) {
    const name = cmd.constructor.name;
    const input = cmd.input;
    if (name === "GetCommand") {
      const item = this.tables[input.TableName].get(this.id(input.TableName, input.Key));
      return { Item: item && structuredClone(item) };
    }
    if (name === "QueryCommand") {
      const v = input.ExpressionAttributeValues;
      const items = [...this.tables[input.TableName].values()].filter((i) =>
        input.TableName === "TerminalResources" ? i.terminalId === v[":t"] && i.sk.startsWith(v[":p"]) : i.reservationId === v[":r"]
      );
      return { Items: structuredClone(items) };
    }
    if (name === "ScanCommand") {
      const items = [...this.tables[input.TableName].values()].filter((i) =>
        this.check(i, input.FilterExpression, input.ExpressionAttributeNames, input.ExpressionAttributeValues)
      );
      return { Items: structuredClone(items) };
    }
    if (name === "TransactWriteCommand") {
      const reasons = input.TransactItems.map((op) => {
        const u = op.Update || op.Put;
        const existing = op.Put ? undefined : this.tables[u.TableName].get(this.id(u.TableName, u.Key));
        const ok = op.Put || (existing && this.check(existing, u.ConditionExpression, u.ExpressionAttributeNames, u.ExpressionAttributeValues));
        return { Code: ok ? "None" : "ConditionalCheckFailed" };
      });
      if (reasons.some((r) => r.Code !== "None")) {
        const err = new Error("Transaction cancelled");
        err.name = "TransactionCanceledException";
        err.CancellationReasons = reasons;
        throw err;
      }
      for (const op of input.TransactItems) {
        if (op.Put) this.put(op.Put.TableName, op.Put.Item);
        if (op.Update) {
          const u = op.Update;
          const item = this.tables[u.TableName].get(this.id(u.TableName, u.Key));
          const [setPart, removePart] = u.UpdateExpression.replace(/^SET /, "").split(" REMOVE ");
          for (const assignment of setPart.split(", ")) {
            const [f, value] = assignment.split(" = ");
            item[u.ExpressionAttributeNames?.[f] ?? f] = structuredClone(u.ExpressionAttributeValues[value]);
          }
          for (const f of removePart ? removePart.split(", ") : []) delete item[f];
        }
      }
      return {};
    }
    throw new Error(`Unexpected command ${name}`);
  }
}

const response = (statusCode, body) => ({ statusCode, body });

// R1: CONFIRMED forklift visit Fri 11/20 09:00-10:00 New York (14:00-15:00Z), two cargo units, TC tc@, BCO bco@.
// R2: CONFIRMED visit today 08:00-09:00 (already over). R3: DENIED yesterday. R4: another terminal.
function setup({ claims = TO, now = NOW } = {}) {
  const db = new FakeDb();
  db.put("BerthConfig", { terminalId: "NHMT", timezone: "America/New_York", weeklyHours: WEEK });
  db.put("TerminalResources", { terminalId: "NHMT", sk: "CLOSURE#2026-11-26", record: { date: "2026-11-26", reason: "Thanksgiving" } });
  const base = { terminalId: "NHMT", requestingUserEmail: "tc@example.com", requestingUserName: "Tess Coord", cargoOwnerEmails: ["bco@example.com"], durationMins: 60, updatedAt: "2026-11-17T12:00:00.000Z" };
  db.put("Reservations", { ...base, reservationId: "R1", confirmationCode: "PCIS-AAAA-0001", status: "CONFIRMED", startAt: "2026-11-20T14:00:00.000Z", endAt: "2026-11-20T15:00:00.000Z" });
  db.put("Reservations", { ...base, reservationId: "R2", confirmationCode: "PCIS-AAAA-0002", status: "CONFIRMED", startAt: "2026-11-18T13:00:00.000Z", endAt: "2026-11-18T14:00:00.000Z" });
  db.put("Reservations", { ...base, reservationId: "R3", confirmationCode: "PCIS-AAAA-0003", status: "DENIED", deniedReason: "Crane out of service", deniedAt: "2026-11-17T12:00:00.000Z", startAt: "2026-11-19T14:00:00.000Z", endAt: "2026-11-19T15:00:00.000Z" });
  db.put("Reservations", { ...base, reservationId: "R4", confirmationCode: "PCIS-AAAA-0004", status: "CONFIRMED", terminalId: "SHMT", startAt: "2026-11-20T14:00:00.000Z", endAt: "2026-11-20T15:00:00.000Z" });
  db.put("Reservations", { ...base, reservationId: "R5", confirmationCode: "PCIS-AAAA-0005", status: "CANCELLED", updatedAt: "2026-09-01T12:00:00.000Z", startAt: "2026-09-02T14:00:00.000Z", endAt: "2026-09-02T15:00:00.000Z" });
  for (const [moveId, reservationId, cargoUnitID] of [["M1", "R1", "CU-1"], ["M2", "R1", "CU-2"], ["M3", "R2", "CU-3"], ["M4", "R4", "CU-4"], ["M5", "R3", "CU-5"]]) {
    db.put("ReservationMoves", { moveId, reservationId, cargoUnitID, status: "CONFIRMED", sequence: 1 });
  }
  for (const [cargoUnitID, reservationId] of [["CU-1", "R1"], ["CU-2", "R1"], ["CU-3", "R2"], ["CU-4", "R4"]]) {
    db.put("CargoUnits", {
      cargoUnitID, reservationId, terminalID: "NHMT", transopEmail: "tc@example.com", assignmentStatus: "ACCEPTED",
      reservationStatus: "Pending Pick Up", reservationDate: "11/20/2026", reservationTime: "09:00 AM",
    });
  }
  db.put("CargoUnits", { cargoUnitID: "CU-5", terminalID: "NHMT", transopEmail: "tc@example.com", assignmentStatus: "ACCEPTED", reservationStatus: ACCEPTED_STATUS });
  const verify = async (token) => {
    if (token !== "good") throw new Error("bad token");
    return claims;
  };
  return { db, routes: createReservationLifecycleRoutes({ db, response, verify, now: () => now }) };
}

const post = (body) => ({ headers: { Authorization: "Bearer good" }, body: JSON.stringify(body) });
const get = () => ({ headers: { Authorization: "Bearer good" } });
const events = (db, rid) => [...db.tables.ReservationEvents.values()].filter((e) => !rid || e.reservationId === rid);
const res = (db, id) => db.tables.Reservations.get(id);
const unit = (db, id) => db.tables.CargoUnits.get(id);

describe("listActiveReservations", () => {
  test("a TO sees their terminal's active visits plus recently closed ones, with what needs an outcome", async () => {
    const { routes } = setup();
    const r = await routes.listActiveReservations(get());
    assert.equal(r.statusCode, 200);
    assert.deepEqual(r.body.items.map((i) => i.reservationId), ["R2", "R3", "R1"], "SHMT's visit and the old cancel are left out");
    const byId = Object.fromEntries(r.body.items.map((i) => [i.reservationId, i]));
    assert.equal(byId.R2.requiresOutcome, true, "R2's slot is over");
    assert.equal(byId.R1.requiresOutcome, false);
    assert.deepEqual(byId.R1.cargoUnitIDs, ["CU-1", "CU-2"]);
    assert.deepEqual(byId.R1.units.map((u) => u.cargoUnitID), ["CU-1", "CU-2"], "unit details for the dialogs");
    assert.deepEqual(byId.R1.units[0].holds, [], "active hold names (none here)");
    assert.ok("containerStatus" in byId.R1.units[0]);
    assert.deepEqual(byId.R1.cargoOwnerEmails, ["bco@example.com"]);
    assert.deepEqual(byId.R3.closedNote, { status: "DENIED", note: "Crane out of service", at: "2026-11-17T12:00:00.000Z", byRole: "TERMINAL_OPERATOR" });
  });

  test("a TC sees their own visits, a BCO the visits for their cargo", async () => {
    let { routes } = setup({ claims: TC });
    assert.deepEqual((await routes.listActiveReservations(get())).body.items.map((i) => i.reservationId), ["R2", "R3", "R1", "R4"]);
    ({ routes } = setup({ claims: { ...TC, email: "someone@example.com" } }));
    assert.deepEqual((await routes.listActiveReservations(get())).body.items, []);
    ({ routes } = setup({ claims: BCO }));
    assert.equal((await routes.listActiveReservations(get())).body.items.length, 4);
  });

  test("recently completed visits are listed with their pickup time; older ones aren't", async () => {
    const { db, routes } = setup();
    const done = { terminalId: "NHMT", requestingUserEmail: "tc@example.com", cargoOwnerEmails: ["bco@example.com"], durationMins: 60, status: "COMPLETED", billOfLading: "BL-9" };
    db.put("Reservations", { ...done, reservationId: "R6", confirmationCode: "PCIS-AAAA-0006", startAt: "2026-11-17T14:00:00.000Z", endAt: "2026-11-17T15:00:00.000Z", completedAt: "2026-11-17T14:40:00.000Z", updatedAt: "2026-11-17T14:40:00.000Z" });
    db.put("Reservations", { ...done, reservationId: "R7", confirmationCode: "PCIS-AAAA-0007", startAt: "2026-09-01T14:00:00.000Z", endAt: "2026-09-01T15:00:00.000Z", completedAt: "2026-09-01T14:40:00.000Z", updatedAt: "2026-09-01T14:40:00.000Z" });
    const items = (await routes.listActiveReservations(get())).body.items;
    const r6 = items.find((i) => i.reservationId === "R6");
    assert.equal(r6.completedAt, "2026-11-17T14:40:00.000Z");
    assert.equal(r6.billOfLading, "BL-9");
    assert.equal(r6.closedNote, null);
    assert.equal(r6.requiresOutcome, false);
    assert.equal(items.find((i) => i.reservationId === "R7"), undefined, "completed over 30 days ago");
    assert.equal(items.find((i) => i.reservationId === "R1").completedAt, null);
  });

  test("a waiting change is answered before an outcome is asked for", async () => {
    const { db, routes } = setup();
    res(db, "R2").changeRequest = { startAt: "2026-11-18T19:00:00.000Z" };
    const r2 = (await routes.listActiveReservations(get())).body.items.find((i) => i.reservationId === "R2");
    assert.equal(r2.requiresOutcome, false);
    assert.equal(r2.changeRequest.startAt, "2026-11-18T19:00:00.000Z");
  });
});

describe("startDueReservations (every minute)", () => {
  test("moves CONFIRMED visits whose slot has started to IN_PROGRESS and records it", async () => {
    const { db, routes } = setup();
    const result = await routes.startDueReservations();
    assert.deepEqual(result, { due: 1, started: 1 });
    assert.equal(res(db, "R2").status, "IN_PROGRESS");
    assert.equal(res(db, "R2").startedAt, "2026-11-18T13:00:00.000Z");
    assert.equal(res(db, "R1").status, "CONFIRMED", "R1 starts on Friday");
    assert.equal(db.tables.ReservationMoves.get("M3").status, "IN_PROGRESS");
    const [started] = events(db, "R2");
    assert.equal(started.type, "STARTED");
    assert.equal(started.actorRole, "SYSTEM");
    assert.equal(unit(db, "CU-3").reservationStatus, "Pending Pick Up", "the old screens keep showing it");
    assert.deepEqual(await routes.startDueReservations(), { due: 0, started: 0 }, "nothing twice");
  });
});

describe("recordReservationOutcome (TO)", () => {
  const record = (routes, body) => routes.recordReservationOutcome(post({ reservationId: "R2", ...body }));

  test("Completed marks the visit and its units picked up", async () => {
    const { db, routes } = setup();
    const r = await record(routes, { outcome: "COMPLETED" });
    assert.equal(r.statusCode, 200, JSON.stringify(r.body));
    assert.equal(res(db, "R2").status, "COMPLETED");
    assert.equal(res(db, "R2").completedAt, NOW.toISOString());
    assert.equal(db.tables.ReservationMoves.get("M3").status, "COMPLETED");
    assert.equal(unit(db, "CU-3").reservationStatus, "Picked Up");
    assert.equal(unit(db, "CU-3").resPickupDate, "11/18/2026");
    const [e] = events(db, "R2");
    assert.equal(e.type, "COMPLETED");
    assert.equal(e.actorRole, "TERMINAL_OPERATOR");
    assert.equal(e.data.afterWindow, true);
  });

  test("No Show and Cancelled keep the TO's note and give the units back to the TC", async () => {
    for (const [outcome, field] of [["NO_SHOW", "outcomeNote"], ["CANCELLED", "cancelNote"]]) {
      const { db, routes } = setup();
      const r = await record(routes, { outcome, note: "Driver never called" });
      assert.equal(r.statusCode, 200, JSON.stringify(r.body));
      assert.equal(res(db, "R2").status, outcome);
      assert.equal(res(db, "R2")[field], "Driver never called");
      assert.equal(unit(db, "CU-3").reservationStatus, ACCEPTED_STATUS);
      assert.equal(unit(db, "CU-3").reservationId, undefined);
      assert.equal(events(db, "R2")[0].data.note, "Driver never called");
    }
  });

  test("Completed and No Show wait for the slot to start; Cancelled doesn't", async () => {
    const { db, routes } = setup();
    for (const outcome of ["COMPLETED", "NO_SHOW"]) {
      const r = await routes.recordReservationOutcome(post({ reservationId: "R1", outcome }));
      assert.equal(r.statusCode, 400, outcome);
    }
    assert.equal((await routes.recordReservationOutcome(post({ reservationId: "R1", outcome: "CANCELLED" }))).statusCode, 200);
    assert.equal(res(db, "R1").cancelledByRole, "TERMINAL_OPERATOR");
    assert.equal(unit(db, "CU-1").reservationStatus, ACCEPTED_STATUS);
    assert.equal(unit(db, "CU-2").reservationStatus, ACCEPTED_STATUS);
  });

  test("Change Requested reschedules and confirms at once; after hours needs overtime", async () => {
    const { db, routes } = setup();
    const late = await record(routes, { outcome: "CHANGE_REQUESTED", startAt: "2026-11-18T23:00:00.000Z" });
    assert.equal(late.statusCode, 400, "18:00 is after closing");
    assert.match(late.body.message, /overtime/);
    const r = await record(routes, { outcome: "CHANGE_REQUESTED", startAt: "2026-11-18T23:00:00.000Z", overtimeAccepted: true, note: "Truck broke down" });
    assert.equal(r.statusCode, 200, JSON.stringify(r.body));
    const saved = res(db, "R2");
    assert.equal(saved.status, "CONFIRMED");
    assert.equal(saved.startAt, "2026-11-18T23:00:00.000Z");
    assert.equal(saved.endAt, "2026-11-19T00:00:00.000Z");
    assert.equal(saved.overtimeAccepted, true);
    assert.equal(saved.modifiedByTerminal, true);
    assert.equal(unit(db, "CU-3").reservationStatus, "Pending Pick Up");
    assert.equal(unit(db, "CU-3").reservationTime, "06:00 PM");
    const [e] = events(db, "R2");
    assert.equal(e.type, "CHANGE_REQUESTED");
    assert.equal(e.data.resolution, "RESCHEDULED");
    assert.equal(e.data.requestedBy, "TERMINAL_OPERATOR");
    assert.deepEqual(e.data.before, { startAt: "2026-11-18T13:00:00.000Z", endAt: "2026-11-18T14:00:00.000Z", durationMins: 60 });
  });

  test("a reschedule within opening hours isn't overtime, and the TO isn't held to two weeks", async () => {
    const { db, routes } = setup();
    assert.equal((await record(routes, { outcome: "CHANGE_REQUESTED", startAt: "2026-11-18T19:00:00.000Z", overtimeAccepted: true })).statusCode, 200);
    assert.equal(res(db, "R2").overtimeAccepted, false);
    assert.equal((await routes.recordReservationOutcome(post({ reservationId: "R1", outcome: "CHANGE_REQUESTED", startAt: "2026-12-15T15:00:00.000Z" }))).statusCode, 200);
  });

  test("rejects bad outcomes, Denied, closed visits, other terminals and non-TOs", async () => {
    let { routes } = setup();
    assert.equal((await record(routes, { outcome: "DENIED" })).statusCode, 400, "Denied is only a review decision");
    assert.equal((await record(routes, { outcome: "LOST" })).statusCode, 400);
    assert.equal((await routes.recordReservationOutcome(post({ reservationId: "R3", outcome: "CANCELLED" }))).statusCode, 409);
    assert.equal((await routes.recordReservationOutcome(post({ reservationId: "R4", outcome: "CANCELLED" }))).statusCode, 404);
    assert.equal((await record(routes, { outcome: "CHANGE_REQUESTED", startAt: "2026-11-17T15:00:00.000Z" })).statusCode, 400, "past");
    ({ routes } = setup({ claims: TC }));
    assert.equal((await record(routes, { outcome: "COMPLETED" })).statusCode, 403);
  });
});

describe("requestReservationChange and cancelReservation (TC)", () => {
  const ask = (routes, body) => routes.requestReservationChange(post({ reservationId: "R1", ...body }));

  test("a reschedule inside opening hours waits for the TO; the original booking stands", async () => {
    const { db, routes } = setup({ claims: TC });
    const r = await ask(routes, { startAt: "2026-11-20T18:00:00.000Z", note: "Running late" });
    assert.equal(r.statusCode, 200, JSON.stringify(r.body));
    const saved = res(db, "R1");
    assert.equal(saved.status, "CONFIRMED");
    assert.equal(saved.startAt, "2026-11-20T14:00:00.000Z", "unchanged until the TO accepts");
    assert.equal(saved.changeRequest.startAt, "2026-11-20T18:00:00.000Z");
    assert.equal(saved.changeRequest.endAt, "2026-11-20T19:00:00.000Z");
    assert.equal(saved.changeRequest.overtimeAccepted, false);
    assert.equal(saved.changeRequest.requestedByName, "Tess Coord");
    assert.equal(unit(db, "CU-1").reservationTime, "09:00 AM");
    const [e] = events(db, "R1");
    assert.equal(e.type, "CHANGE_REQUESTED");
    assert.equal(e.data.pending, true);
    assert.equal(e.data.requestedBy, "TRANSPORTATION_COORDINATOR");
    assert.equal((await ask(routes, { startAt: "2026-11-20T19:00:00.000Z" })).statusCode, 409, "one change at a time");
  });

  test("after hours needs overtime; a closed day or more than two weeks out is refused either way", async () => {
    const { db, routes } = setup({ claims: TC });
    const noOvertime = await ask(routes, { startAt: "2026-11-20T23:00:00.000Z" });
    assert.equal(noOvertime.statusCode, 400);
    assert.match(noOvertime.body.message, /accept the overtime charges/);
    assert.equal((await ask(routes, { startAt: "2026-12-05T15:00:00.000Z", overtimeAccepted: true })).statusCode, 400, "past two weeks");
    assert.equal((await ask(routes, { startAt: "2026-11-17T15:00:00.000Z" })).statusCode, 400, "past");
    assert.equal((await ask(routes, { startAt: "2026-11-20T23:00:00.000Z", overtimeAccepted: true })).statusCode, 200);
    assert.equal(res(db, "R1").changeRequest.overtimeAccepted, true);
  });

  test("only the requesting TC, and only on an active visit", async () => {
    let { routes } = setup({ claims: { ...TC, email: "other@example.com" } });
    assert.equal((await ask(routes, { startAt: "2026-11-20T18:00:00.000Z" })).statusCode, 404);
    ({ routes } = setup({ claims: TC }));
    assert.equal((await routes.requestReservationChange(post({ reservationId: "R3", startAt: "2026-11-20T18:00:00.000Z" }))).statusCode, 409);
    ({ routes } = setup({ claims: TO }));
    assert.equal((await ask(routes, { startAt: "2026-11-20T18:00:00.000Z" })).statusCode, 403);
  });

  test("cancelling is immediate, keeps the note and gives the units back", async () => {
    const { db, routes } = setup({ claims: TC });
    await ask(routes, { startAt: "2026-11-20T18:00:00.000Z" });
    const r = await routes.cancelReservation(post({ reservationId: "R1", note: "Customer picked it up another way" }));
    assert.equal(r.statusCode, 200, JSON.stringify(r.body));
    const saved = res(db, "R1");
    assert.equal(saved.status, "CANCELLED");
    assert.equal(saved.cancelledByRole, "TRANSPORTATION_COORDINATOR");
    assert.equal(saved.cancelNote, "Customer picked it up another way");
    assert.equal(saved.changeRequest, undefined, "a waiting change goes with it");
    assert.equal(unit(db, "CU-1").reservationStatus, ACCEPTED_STATUS);
    assert.deepEqual(events(db, "R1").map((e) => e.type).sort(), ["CANCELLED", "CHANGE_REQUESTED"]);
    assert.equal((await routes.cancelReservation(post({ reservationId: "R1" }))).statusCode, 409);
  });
});

describe("reviewReservationChange (TO)", () => {
  async function withChange(overtime = false) {
    const ctx = setup({ claims: TC });
    await ctx.routes.requestReservationChange(
      post({ reservationId: "R1", startAt: overtime ? "2026-11-20T23:00:00.000Z" : "2026-11-20T18:00:00.000Z", overtimeAccepted: overtime })
    );
    const to = setup();
    to.db.tables = ctx.db.tables;
    return to;
  }

  test("accept moves the visit to the requested time, with overtime if it was accepted", async () => {
    const { db, routes } = await withChange(true);
    const r = await routes.reviewReservationChange(post({ reservationId: "R1", decision: "ACCEPT" }));
    assert.equal(r.statusCode, 200, JSON.stringify(r.body));
    const saved = res(db, "R1");
    assert.equal(saved.startAt, "2026-11-20T23:00:00.000Z");
    assert.equal(saved.overtimeAccepted, true);
    assert.equal(saved.changeRequest, undefined);
    assert.equal(saved.lastChangeDecision.decision, "ACCEPT");
    assert.equal(saved.lastChangeDecision.previousStartAt, "2026-11-20T14:00:00.000Z", "the time before the change");
    assert.equal(saved.lastChangeDecision.requested.startAt, "2026-11-20T23:00:00.000Z");
    assert.equal(unit(db, "CU-1").reservationTime, "06:00 PM");
    assert.ok(events(db, "R1").some((e) => e.type === "CHANGE_ACCEPTED" && e.data.overtimeAccepted === true));
  });

  test("decline keeps the original booking and the TO's note", async () => {
    const { db, routes } = await withChange();
    const r = await routes.reviewReservationChange(post({ reservationId: "R1", decision: "DECLINE", note: "No forklift free then" }));
    assert.equal(r.statusCode, 200, JSON.stringify(r.body));
    const saved = res(db, "R1");
    assert.equal(saved.startAt, "2026-11-20T14:00:00.000Z");
    assert.equal(saved.changeRequest, undefined);
    assert.equal(saved.lastChangeDecision.note, "No forklift free then");
    assert.ok(events(db, "R1").some((e) => e.type === "CHANGE_DECLINED"));
    assert.equal((await routes.reviewReservationChange(post({ reservationId: "R1", decision: "ACCEPT" }))).statusCode, 409, "nothing left to review");
  });

  // R1 is a forklift visit with GANG A and Forklift 1. The TC asks for Fri 11/20 13:00-14:00 New York.
  function withResources(db) {
    const put = (sk, record) => db.put("TerminalResources", { terminalId: "NHMT", sk, record });
    put("EQTYPE#FORKLIFT", { equipmentType: "FORKLIFT", label: "Forklift", defaultDurationMins: 60 });
    put("GANG#G1", { gangId: "G1", name: "GANG A", equipmentType: ["FORKLIFT"] });
    put("GANG#G2", { gangId: "G2", name: "GANG B", equipmentType: ["FORKLIFT"] });
    put("UNIT#U1", { unitId: "U1", name: "Forklift 1", equipmentType: "FORKLIFT" });
    put("UNIT#U2", { unitId: "U2", name: "Forklift 2", equipmentType: "FORKLIFT" });
    Object.assign(res(db, "R1"), {
      equipmentType: "FORKLIFT",
      gangs: [{ gangId: "G1", name: "GANG A" }],
      equipmentUnits: [{ unitId: "U1", name: "Forklift 1", equipmentType: "FORKLIFT" }],
    });
    // GANG A is in maintenance that afternoon.
    put("OUTAGE#O1", { entityType: "OUTAGE", resourceType: "GANG", resourceId: "G1", reason: "Maintenance", active: true, startAt: "2026-11-20T12:00:00", endAt: "2026-11-20T16:00:00" });
  }

  test("the TO's list has the terminal's gangs and units, and what's offline at the new time", async () => {
    const { db, routes } = await withChange();
    withResources(db);
    const body = (await routes.listActiveReservations(get())).body;
    assert.deepEqual(body.gangs.NHMT.map((g) => g.gangId), ["G1", "G2"]);
    assert.deepEqual(body.equipmentUnits.NHMT.map((u) => u.unitId), ["U1", "U2"]);
    const r1 = body.items.find((i) => i.reservationId === "R1");
    assert.deepEqual(r1.equipment, [{ equipmentType: "FORKLIFT", label: "Forklift" }]);
    assert.deepEqual(r1.gangs, [{ gangId: "G1", name: "GANG A" }]);
    assert.deepEqual(Object.keys(r1.changeRequest.offlineGangs), ["G1"]);
  });

  test("a TC's list doesn't get the terminal's gangs", async () => {
    const ctx = setup({ claims: TC });
    withResources(ctx.db);
    const body = (await ctx.routes.listActiveReservations(get())).body;
    assert.equal(body.gangs, undefined);
    assert.deepEqual(body.items.find((i) => i.reservationId === "R1").equipment, [{ equipmentType: "FORKLIFT", label: "Forklift" }]);
  });

  test("accept can assign other gangs and units for the new time", async () => {
    const { db, routes } = await withChange();
    withResources(db);
    const r = await routes.reviewReservationChange(post({ reservationId: "R1", decision: "ACCEPT", gangIds: ["G2"], equipmentUnitIds: ["U2"] }));
    assert.equal(r.statusCode, 200, JSON.stringify(r.body));
    const saved = res(db, "R1");
    assert.equal(saved.startAt, "2026-11-20T18:00:00.000Z");
    assert.deepEqual(saved.gangs, [{ gangId: "G2", name: "GANG B" }]);
    assert.deepEqual(saved.equipmentUnits, [{ unitId: "U2", name: "Forklift 2", equipmentType: "FORKLIFT" }]);
    assert.equal(saved.lastChangeDecision.requested.offlineGangs, undefined);
    const accepted = events(db, "R1").find((e) => e.type === "CHANGE_ACCEPTED");
    assert.deepEqual(accepted.data.previousGangs, [{ gangId: "G1", name: "GANG A" }]);
    assert.deepEqual(accepted.data.gangs, [{ gangId: "G2", name: "GANG B" }]);
  });

  test("accept refuses a gang that's offline at the new time, and a visit with no gang or unit", async () => {
    const { db, routes } = await withChange();
    withResources(db);
    const offline = await routes.reviewReservationChange(post({ reservationId: "R1", decision: "ACCEPT", gangIds: ["G1"], equipmentUnitIds: ["U1"] }));
    assert.equal(offline.statusCode, 409);
    assert.match(offline.body.message, /GANG A is offline during this visit/);
    assert.equal((await routes.reviewReservationChange(post({ reservationId: "R1", decision: "ACCEPT", gangIds: [], equipmentUnitIds: ["U1"] }))).statusCode, 400);
    assert.equal((await routes.reviewReservationChange(post({ reservationId: "R1", decision: "ACCEPT", gangIds: ["G2"], equipmentUnitIds: [] }))).statusCode, 400);
    assert.equal(res(db, "R1").startAt, "2026-11-20T14:00:00.000Z", "nothing changed");
    assert.ok(res(db, "R1").changeRequest, "still waiting");
  });

  test("decline keeps the reason code for KPIs and refuses a malformed one", async () => {
    const { db, routes } = await withChange();
    assert.equal((await routes.reviewReservationChange(post({ reservationId: "R1", decision: "DECLINE", reasonCode: "no good" }))).statusCode, 400);
    const r = await routes.reviewReservationChange(
      post({ reservationId: "R1", decision: "DECLINE", reasonCode: "NO_EQUIPMENT", note: "No equipment available at the requested time" })
    );
    assert.equal(r.statusCode, 200, JSON.stringify(r.body));
    assert.equal(res(db, "R1").lastChangeDecision.reasonCode, "NO_EQUIPMENT");
    assert.equal(events(db, "R1").find((e) => e.type === "CHANGE_DECLINED").data.reasonCode, "NO_EQUIPMENT");
  });

  test("a TO reschedule keeps its note on the reservation; a later accepted change clears it", async () => {
    const { db, routes } = setup();
    const r = await routes.recordReservationOutcome(
      post({ reservationId: "R1", outcome: "CHANGE_REQUESTED", startAt: "2026-11-20T16:00:00.000Z", note: "Driver stuck in traffic" })
    );
    assert.equal(r.statusCode, 200, JSON.stringify(r.body));
    assert.equal(res(db, "R1").rescheduleNote, "Driver stuck in traffic");
    await routes.recordReservationOutcome(post({ reservationId: "R1", outcome: "CHANGE_REQUESTED", startAt: "2026-11-20T17:00:00.000Z" }));
    assert.equal(res(db, "R1").rescheduleNote, undefined, "a reschedule without a note clears it");

    await routes.recordReservationOutcome(post({ reservationId: "R1", outcome: "CHANGE_REQUESTED", startAt: "2026-11-20T16:00:00.000Z", note: "Again" }));
    const tc = setup({ claims: TC });
    tc.db.tables = db.tables;
    await tc.routes.requestReservationChange(post({ reservationId: "R1", startAt: "2026-11-20T18:00:00.000Z" }));
    await routes.reviewReservationChange(post({ reservationId: "R1", decision: "ACCEPT" }));
    assert.equal(res(db, "R1").rescheduleNote, undefined, "accepting the TC's change clears it");
  });

  test("a TO reschedule answers a waiting change too", async () => {
    const { db, routes } = await withChange();
    const r = await routes.recordReservationOutcome(post({ reservationId: "R1", outcome: "CHANGE_REQUESTED", startAt: "2026-11-20T16:00:00.000Z" }));
    assert.equal(r.statusCode, 200);
    assert.equal(res(db, "R1").changeRequest, undefined);
    assert.ok(events(db, "R1").find((e) => e.data.resolution === "RESCHEDULED").data.supersededChangeRequest);
  });
});
