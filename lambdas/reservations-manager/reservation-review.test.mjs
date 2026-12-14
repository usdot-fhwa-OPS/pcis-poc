import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { createReservationReviewRoutes, LEGACY_CONFIRMED_STATUS } from "./reservation-review.mjs";
import { ACCEPTED_STATUS, LEGACY_REQUESTED_STATUS } from "./reservation-request.mjs";

const NOW = new Date("2026-11-18T15:00:00Z");
const TO = { email: "to@example.com", "custom:role": "Terminal Operator", "custom:terminalId": "SHMT,NHMT" };

const KEYS = { CargoUnits: "cargoUnitID", Reservations: "reservationId", ReservationMoves: "moveId", ReservationEvents: "eventId", BerthConfig: "terminalId" };

// In-memory DynamoDB stand-in that understands the simple SET/REMOVE updates and "a = :b AND …" conditions used here.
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
  resolve(name, names) {
    return names?.[name] ?? name;
  }
  // Understands "a = :b", "NOT (a IN (:x, :y))", AND, OR and parentheses: enough for the conditions used here.
  check(item, expr, names, values) {
    if (!expr) return true;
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
      if (e.startsWith("(") && splitTop(e.slice(1, -1), ")").length === 1) return evaluate(e.slice(1, -1));
      const notIn = e.match(/^NOT \((\w+) IN \(([^)]*)\)\)$/);
      if (notIn) return !notIn[2].split(", ").map((k) => values[k]).includes(item?.[notIn[1]]);
      const [field, value] = e.split(" = ").map((x) => x.trim());
      return item?.[this.resolve(field, names)] === values[value];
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
        input.TableName === "TerminalResources"
          ? i.terminalId === v[":t"] && i.sk.startsWith(v[":p"])
          : input.IndexName === "GSI_billOfLading"
            ? i.billOfLading === v[":bl"]
            : input.IndexName === "GSI_cargoUnitID"
              ? i.cargoUnitID === v[":c"]
              : i.reservationId === v[":r"]
      );
      return { Items: structuredClone(items) };
    }
    if (name === "ScanCommand") {
      const v = input.ExpressionAttributeValues;
      const terminals = Object.entries(v).filter(([k]) => k.startsWith(":t")).map(([, t]) => t);
      const items = [...this.tables[input.TableName].values()].filter(
        (i) => i.status === v[":requested"] && terminals.includes(i.terminalId)
      );
      return { Items: structuredClone(items) };
    }
    if (name === "TransactWriteCommand") {
      // All conditions first, then all writes, like a real transaction.
      const reasons = input.TransactItems.map((op) => {
        const u = op.Update || op.Put || op.Delete;
        const existing = op.Put ? undefined : this.tables[u.TableName].get(this.id(u.TableName, u.Key));
        const ok = op.Put || this.check(existing, u.ConditionExpression, u.ExpressionAttributeNames, u.ExpressionAttributeValues);
        return { Code: ok ? "None" : "ConditionalCheckFailed" };
      });
      if (reasons.some((r) => r.Code !== "None")) {
        const err = new Error("Transaction cancelled");
        err.name = "TransactionCanceledException";
        err.CancellationReasons = reasons;
        throw err;
      }
      this.lastTransaction = input.TransactItems;
      for (const op of input.TransactItems) {
        if (op.Put) this.put(op.Put.TableName, op.Put.Item);
        if (op.Delete) this.tables[op.Delete.TableName].delete(this.id(op.Delete.TableName, op.Delete.Key));
        if (op.Update) {
          const u = op.Update;
          const item = this.tables[u.TableName].get(this.id(u.TableName, u.Key));
          const [setPart, removePart] = u.UpdateExpression.replace(/^SET /, "").split(" REMOVE ");
          for (const assignment of setPart.split(", ")) {
            const [field, value] = assignment.split(" = ");
            item[this.resolve(field, u.ExpressionAttributeNames)] = u.ExpressionAttributeValues[value];
          }
          for (const field of removePart ? removePart.split(", ") : []) delete item[field];
        }
      }
      return {};
    }
    throw new Error(`Unexpected command ${name}`);
  }
}

const response = (statusCode, body) => ({ statusCode, body });

function setup({ claims = TO } = {}) {
  const db = new FakeDb();
  db.put("TerminalResources", { terminalId: "NHMT", sk: "EQTYPE#FORKLIFT", record: { equipmentType: "FORKLIFT", label: "Forklift", defaultDurationMins: 60, active: true } });
  db.put("TerminalResources", { terminalId: "NHMT", sk: "EQTYPE#CRANE", record: { equipmentType: "CRANE", label: "Crane", defaultDurationMins: 90, active: true } });
  db.put("Reservations", {
    reservationId: "R1", confirmationCode: "PCIS-AAAA-BBBB", status: "REQUESTED", terminalId: "NHMT",
    startAt: "2026-11-20T14:00:00.000Z", endAt: "2026-11-20T15:00:00.000Z", durationMins: 60,
    equipmentType: "FORKLIFT", unitSelection: "SELECTED", unitCount: 1,
    requestingUserEmail: "tc@example.com", createdAt: "2026-11-18T12:00:00.000Z",
  });
  db.put("ReservationMoves", { moveId: "M1", reservationId: "R1", cargoUnitID: "CU-1", equipmentType: "FORKLIFT", sequence: 1, status: "REQUESTED" });
  // R3: "Describe units", 2 units on BL-7. CU-7A and CU-7B are free, CU-7C is held, CU-7D belongs to another TC.
  db.put("Reservations", {
    reservationId: "R3", confirmationCode: "PCIS-DDDD-EEEE", status: "REQUESTED", terminalId: "NHMT",
    startAt: "2026-11-22T14:00:00.000Z", endAt: "2026-11-22T15:00:00.000Z", durationMins: 60,
    equipmentType: "FORKLIFT", unitSelection: "DESCRIBED", unitCount: 2, billOfLading: "BL-7",
    requestingUserEmail: "tc@example.com", createdAt: "2026-11-18T13:00:00.000Z",
  });
  db.put("ReservationMoves", { moveId: "D1", reservationId: "R3", billOfLading: "BL-7", quantity: 2, description: "any 2 crates", equipmentType: "FORKLIFT", sequence: 1, status: "REQUESTED" });
  for (const [id, extra] of [["CU-7A", {}], ["CU-7B", {}], ["CU-7C", { holds: { customs: true } }], ["CU-7D", { transopEmail: "other@example.com" }]]) {
    db.put("CargoUnits", {
      cargoUnitID: id, billOfLading: "BL-7", terminalID: "NHMT", containerStatus: "Released", bcoName: "BCO 7",
      transopEmail: "tc@example.com", assignmentStatus: "ACCEPTED", reservationStatus: ACCEPTED_STATUS, ...extra,
    });
  }
  db.put("CargoUnits", {
    cargoUnitID: "CU-1", vesselID: "1001", terminalID: "NHMT", bcoName: "BCO", transopName: "TC", transopEmail: "tc@example.com",
    assignmentStatus: "ACCEPTED", reservationStatus: LEGACY_REQUESTED_STATUS, reservationId: "R1", reservationDate: "11/20/2026", reservationTime: "09:00 AM",
  });
  db.put("Reservations", { reservationId: "R2", status: "REQUESTED", terminalId: "PORTX", startAt: "2026-11-21T14:00:00.000Z" });
  db.put("TerminalResources", { terminalId: "NHMT", sk: "GANG#G1", record: { entityType: "GANG", gangId: "G1", name: "GANG F", equipmentType: ["FORKLIFT"], active: true } });
  db.put("TerminalResources", { terminalId: "NHMT", sk: "GANG#G3", record: { entityType: "GANG", gangId: "G3", name: "GANG A", equipmentTypes: ["CRANE"], active: true } });
  db.put("TerminalResources", { terminalId: "NHMT", sk: "GANG#G2", record: { entityType: "GANG", gangId: "G2", name: "GANG OLD", equipmentType: ["CRANE"], active: false } });
  db.put("BerthConfig", { terminalId: "NHMT", terminalName: "North Harbor Marine Terminal", timezone: "America/New_York" });
  for (const [unitId, name, equipmentType, extra] of [
    ["U-F1", "Forklift 1", "FORKLIFT", {}],
    ["U-F2", "Forklift 2", "FORKLIFT", {}],
    ["U-F3", "Forklift 3", "FORKLIFT", { inService: false }],
    ["U-F9", "Forklift 9", "FORKLIFT", { active: false }],
    ["U-C1", "Crane 1", "CRANE", {}],
  ]) {
    db.put("TerminalResources", { terminalId: "NHMT", sk: `UNIT#${unitId}`, record: { entityType: "UNIT", unitId, name, equipmentType, inService: true, active: true, ...extra } });
  }
  db.put("TerminalResources", { terminalId: "PORTX", sk: "UNIT#U-X1", record: { entityType: "UNIT", unitId: "U-X1", name: "Forklift X", equipmentType: "FORKLIFT", inService: true, active: true } });
  db.put("TerminalResources", { terminalId: "PORTX", sk: "GANG#G9", record: { entityType: "GANG", gangId: "G9", name: "GANG X", equipmentTypes: ["CRANE"], active: true } });
  const verify = async (token) => {
    if (token !== "good") throw new Error("bad token");
    return claims;
  };
  return { db, routes: createReservationReviewRoutes({ db, response, verify, now: () => NOW }) };
}

const post = (body) => ({ headers: { Authorization: "Bearer good" }, body: JSON.stringify(body) });
const GANGS = ["G1"];
const events = (db) => [...db.tables.ReservationEvents.values()];

const getList = (routes) => routes.listReservationRequests({ headers: { Authorization: "Bearer good" } });

describe("listReservationRequests", () => {
  test("lists REQUESTED reservations only for the TO's terminals, with the visit's equipment and cargo details", async () => {
    const { routes } = setup();
    const res = await getList(routes);
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body.items.map((i) => i.reservationId), ["R1", "R3"]);
    const r1 = res.body.items[0];
    assert.deepEqual(r1.equipment, [{ equipmentType: "FORKLIFT", label: "Forklift" }]);
    assert.equal(r1.unitSelection, "SELECTED");
    assert.equal(r1.describedUnits, null);
    assert.equal(r1.moves[0].vesselID, "1001");
    assert.equal(r1.moves[0].transopName, "TC");
    assert.deepEqual(
      res.body.gangs.NHMT.map((g) => g.name),
      ["GANG A", "GANG F"],
      "active gangs only, sorted by name"
    );
  });

  test("a 'Describe units' request shows the quantity, description and the TC's units on the BL to pick from", async () => {
    const { routes } = setup();
    const r3 = (await getList(routes)).body.items.find((i) => i.reservationId === "R3");
    assert.equal(r3.unitSelection, "DESCRIBED");
    assert.deepEqual(r3.moves, []);
    assert.equal(r3.describedUnits.quantity, 2);
    assert.equal(r3.describedUnits.description, "any 2 crates");
    assert.deepEqual(
      r3.describedUnits.candidates.map((c) => [c.cargoUnitID, c.available, c.reason]),
      [["CU-7A", true, null], ["CU-7B", true, null], ["CU-7C", false, "On hold"]],
      "another TC's unit on the same BL is never offered"
    );
  });

  test("an older request without a visit equipment type reads it from its moves", async () => {
    const { db, routes } = setup();
    delete db.tables.Reservations.get("R1").equipmentType;
    const r1 = (await getList(routes)).body.items[0];
    assert.deepEqual(r1.equipment, [{ equipmentType: "FORKLIFT", label: "Forklift" }]);
  });

  test("flags a request whose unit the BCO has since unassigned, so the TO knows to deny it", async () => {
    const { db, routes } = setup();
    let r1 = (await getList(routes)).body.items[0];
    assert.deepEqual(r1.unitProblems, []);
    Object.assign(db.tables.CargoUnits.get("CU-1"), { assignmentStatus: "UNASSIGNED", reservationStatus: "unassigned" });
    db.tables.Reservations.get("R1").requestingUserName = "Robert Brown";
    r1 = (await getList(routes)).body.items[0];
    assert.deepEqual(r1.unitProblems, ["Cargo unit CU-1 is no longer assigned to Robert Brown."]);
  });

  test("refuses non-TOs and TOs without a terminal", async () => {
    let { routes } = setup({ claims: { ...TO, "custom:role": "Trucking Operator" } });
    assert.equal((await getList(routes)).statusCode, 403);
    ({ routes } = setup({ claims: { ...TO, "custom:terminalId": "" } }));
    assert.equal((await getList(routes)).statusCode, 403);
  });
});

describe("acceptReservation", () => {
  test("confirms with one or more gangs for the visit, TWIC always required, and bridges the cargo unit", async () => {
    const { db, routes } = setup();
    const res = await routes.acceptReservation(post({ reservationId: "R1", gangIds: ["G1", "G3"] }));
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    const r = db.tables.Reservations.get("R1");
    assert.equal(r.status, "CONFIRMED");
    assert.equal(r.twicEscortRequired, true, "no TWIC answer needed: it's always required");
    assert.equal(r.confirmedBy, "to@example.com");
    assert.deepEqual(r.gangs, [{ gangId: "G1", name: "GANG F" }, { gangId: "G3", name: "GANG A" }]);
    assert.deepEqual(r.equipmentTypes, ["FORKLIFT"]);
    const move = db.tables.ReservationMoves.get("M1");
    assert.equal(move.status, "CONFIRMED");
    assert.equal(move.gangId, undefined, "gangs belong to the visit, not to each move");
    assert.deepEqual(events(db).map((e) => e.type), ["CONFIRMED"]);
    assert.deepEqual(events(db)[0].data.gangs.map((g) => g.name), ["GANG F", "GANG A"]);
    const unit = db.tables.CargoUnits.get("CU-1");
    assert.equal(unit.reservationStatus, LEGACY_CONFIRMED_STATUS);
    assert.equal(unit.twicEscortRequired, true);
    assert.equal(unit.resApprovalDate, "11/18/2026");
    assert.equal(unit.reservationTime, "09:00 AM", "time unchanged on accept");
  });

  test("still reads the older gangAssignments body", async () => {
    const { db, routes } = setup();
    const res = await routes.acceptReservation(post({ reservationId: "R1", gangAssignments: [{ moveId: "M1", gangId: "G1" }] }));
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    assert.deepEqual(db.tables.Reservations.get("R1").gangs, [{ gangId: "G1", name: "GANG F" }]);
  });

  test("requires at least one active gang from the reservation's terminal, each listed once", async () => {
    for (const gangIds of [undefined, [], ["G2"], ["G9"], ["NOPE"], ["G1", "G1"]]) {
      const { db, routes } = setup();
      const res = await routes.acceptReservation(post({ reservationId: "R1", gangIds }));
      assert.equal(res.statusCode, 400, JSON.stringify(gangIds));
      assert.equal(db.tables.Reservations.get("R1").status, "REQUESTED");
    }
  });

  test("another terminal's reservation looks like it doesn't exist", async () => {
    const { routes } = setup();
    assert.equal((await routes.acceptReservation(post({ reservationId: "R2", gangIds: GANGS }))).statusCode, 404);
  });

  test("can't accept twice", async () => {
    const { routes } = setup();
    await routes.acceptReservation(post({ reservationId: "R1", gangIds: GANGS }));
    assert.equal((await routes.acceptReservation(post({ reservationId: "R1", gangIds: GANGS }))).statusCode, 409);
  });

  test("accepts a unit the BCO unassigned and gave back to the same TC, and restores its visit fields", async () => {
    const { db, routes } = setup();
    Object.assign(db.tables.CargoUnits.get("CU-1"), { reservationStatus: ACCEPTED_STATUS });
    delete db.tables.CargoUnits.get("CU-1").reservationDate;
    const res = await routes.acceptReservation(post({ reservationId: "R1", gangIds: GANGS }));
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    const unit = db.tables.CargoUnits.get("CU-1");
    assert.equal(unit.reservationStatus, LEGACY_CONFIRMED_STATUS);
    assert.equal(unit.reservationId, "R1");
    assert.equal(unit.reservationDate, "11/20/2026");
  });

  test("a unit no longer assigned to the requester: 409 that names it, nothing written", async () => {
    for (const change of [
      { assignmentStatus: "UNASSIGNED", reservationStatus: "unassigned", transopEmail: undefined },
      { transopEmail: "someone-else@example.com" },
      { assignmentStatus: "PENDING" },
    ]) {
      const { db, routes } = setup();
      Object.assign(db.tables.CargoUnits.get("CU-1"), change);
      const res = await routes.acceptReservation(post({ reservationId: "R1", gangIds: GANGS }));
      assert.equal(res.statusCode, 409, JSON.stringify(change));
      assert.match(res.body.message, /CU-1 is no longer assigned to tc@example\.com\. This request can only be denied\./);
      assert.equal(db.tables.Reservations.get("R1").status, "REQUESTED");
      assert.equal(events(db).length, 0);
    }
  });

  test("the requester's email may differ in case", async () => {
    const { db, routes } = setup();
    db.tables.CargoUnits.get("CU-1").transopEmail = "TC@Example.com";
    assert.equal((await routes.acceptReservation(post({ reservationId: "R1", gangIds: GANGS }))).statusCode, 200);
  });

  test("a unit already on another visit: 409", async () => {
    const { db, routes } = setup();
    Object.assign(db.tables.CargoUnits.get("CU-1"), { reservationStatus: LEGACY_CONFIRMED_STATUS, reservationId: "OTHER" });
    const res = await routes.acceptReservation(post({ reservationId: "R1", gangIds: GANGS }));
    assert.equal(res.statusCode, 409);
    assert.match(res.body.message, /already on another visit/);
  });

  test("a unit that changes between the check and the write: 409 that names the unit", async () => {
    const { db, routes } = setup();
    const send = db.send.bind(db);
    db.send = async (cmd) => {
      if (cmd.constructor.name === "TransactWriteCommand") db.tables.CargoUnits.get("CU-1").assignmentStatus = "UNASSIGNED";
      return send(cmd);
    };
    const res = await routes.acceptReservation(post({ reservationId: "R1", gangIds: GANGS }));
    assert.equal(res.statusCode, 409);
    assert.match(res.body.message, /Cargo unit CU-1 changed while you were reviewing/);
    assert.equal(db.tables.Reservations.get("R1").status, "REQUESTED");
  });

  test("someone else reviewing it between the read and the write: 409 that says so", async () => {
    const { db, routes } = setup();
    const send = db.send.bind(db);
    db.send = async (cmd) => {
      if (cmd.constructor.name === "TransactWriteCommand") db.tables.Reservations.get("R1").status = "DENIED";
      return send(cmd);
    };
    const res = await routes.acceptReservation(post({ reservationId: "R1", gangIds: GANGS }));
    assert.equal(res.statusCode, 409);
    assert.match(res.body.message, /Someone else already reviewed this request/);
  });
});

describe("acceptReservation: 'Describe units' requests", () => {
  test("the TO picks exactly the requested units: they replace the described move and are bridged", async () => {
    const { db, routes } = setup();
    const res = await routes.acceptReservation(post({ reservationId: "R3", gangIds: GANGS, cargoUnitIDs: ["CU-7B", "CU-7A"] }));
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    assert.equal(db.tables.ReservationMoves.has("D1"), false, "the described move is replaced");
    const moves = [...db.tables.ReservationMoves.values()].filter((m) => m.reservationId === "R3").sort((a, b) => a.sequence - b.sequence);
    assert.deepEqual(moves.map((m) => [m.cargoUnitID, m.sequence, m.status, m.billOfLading, m.linkedFromMoveId]), [
      ["CU-7B", 1, "CONFIRMED", "BL-7", "D1"],
      ["CU-7A", 2, "CONFIRMED", "BL-7", "D1"],
    ]);
    assert.equal(db.tables.Reservations.get("R3").unitCount, 2);
    assert.deepEqual(events(db)[0].data.linkedCargoUnitIDs, ["CU-7B", "CU-7A"]);
    for (const id of ["CU-7A", "CU-7B"]) {
      const unit = db.tables.CargoUnits.get(id);
      assert.equal(unit.reservationStatus, LEGACY_CONFIRMED_STATUS);
      assert.equal(unit.reservationId, "R3");
      assert.equal(unit.reservationTime, "09:00 AM");
    }
  });

  test("rejects the wrong number of units, a held unit, another TC's unit and a unit already on a visit", async () => {
    const cases = [
      [["CU-7A"], 400],
      [["CU-7A", "CU-7B", "CU-7C"], 400],
      [["CU-7A", "CU-7A"], 400],
      [["CU-7A", "CU-7C"], 409],
      [["CU-7A", "CU-7D"], 400],
      [undefined, 400],
    ];
    for (const [cargoUnitIDs, status] of cases) {
      const { db, routes } = setup();
      const res = await routes.acceptReservation(post({ reservationId: "R3", gangIds: GANGS, cargoUnitIDs }));
      assert.equal(res.statusCode, status, JSON.stringify(cargoUnitIDs));
      assert.equal(db.tables.Reservations.get("R3").status, "REQUESTED");
    }
    const { db, routes } = setup();
    db.put("Reservations", { reservationId: "R9", confirmationCode: "PCIS-9999-9999", status: "CONFIRMED", requestingUserEmail: "tc@example.com" });
    db.put("ReservationMoves", { moveId: "M9", reservationId: "R9", cargoUnitID: "CU-7A" });
    const res = await routes.acceptReservation(post({ reservationId: "R3", gangIds: GANGS, cargoUnitIDs: ["CU-7A", "CU-7B"] }));
    assert.equal(res.statusCode, 409);
    assert.match(res.body.message, /PCIS-9999-9999/);
  });
});

describe("modifyReservation", () => {
  const modify = (routes, body) =>
    routes.modifyReservation(post({ reservationId: "R1", startAt: "2026-11-20T14:00:00.000Z", equipmentTypes: ["FORKLIFT"], gangIds: GANGS, ...body }));

  test("changes the time and equipment, uses the new type's default duration, confirms and records before/after", async () => {
    const { db, routes } = setup();
    const res = await modify(routes, { startAt: "2026-11-20T18:00:00.000Z", equipmentTypes: ["CRANE"] });
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    const r = db.tables.Reservations.get("R1");
    assert.equal(r.status, "CONFIRMED");
    assert.equal(r.modifiedByTerminal, true);
    assert.equal(r.twicEscortRequired, true);
    assert.equal(r.startAt, "2026-11-20T18:00:00.000Z");
    assert.equal(r.endAt, "2026-11-20T19:30:00.000Z");
    assert.equal(r.durationMins, 90);
    assert.deepEqual(r.equipmentTypes, ["CRANE"]);
    const [event] = events(db);
    assert.equal(event.type, "MODIFIED");
    assert.deepEqual(event.data.before.equipmentTypes, ["FORKLIFT"]);
    assert.deepEqual(event.data.after, { startAt: "2026-11-20T18:00:00.000Z", endAt: "2026-11-20T19:30:00.000Z", durationMins: 90, equipmentTypes: ["CRANE"] });
    const unit = db.tables.CargoUnits.get("CU-1");
    assert.equal(unit.reservationStatus, LEGACY_CONFIRMED_STATUS);
    assert.equal(unit.reservationTime, "01:00 PM");
  });

  test("a unit no longer assigned to the requester: 409, nothing written", async () => {
    const { db, routes } = setup();
    Object.assign(db.tables.CargoUnits.get("CU-1"), { assignmentStatus: "UNASSIGNED", reservationStatus: "unassigned" });
    const res = await modify(routes, { startAt: "2026-11-20T18:00:00.000Z" });
    assert.equal(res.statusCode, 409);
    assert.match(res.body.message, /no longer assigned/);
    assert.equal(db.tables.Reservations.get("R1").status, "REQUESTED");
  });

  test("adding a second equipment type needs a duration the TO enters", async () => {
    const { db, routes } = setup();
    const missing = await modify(routes, { equipmentTypes: ["FORKLIFT", "CRANE"] });
    assert.equal(missing.statusCode, 400);
    assert.match(missing.body.message, /more than one equipment type/);
    const res = await modify(routes, { equipmentTypes: ["FORKLIFT", "CRANE"], durationMins: 150 });
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    const r = db.tables.Reservations.get("R1");
    assert.deepEqual(r.equipmentTypes, ["FORKLIFT", "CRANE"]);
    assert.equal(r.equipmentType, "FORKLIFT");
    assert.equal(r.durationMins, 150);
    assert.equal(r.endAt, "2026-11-20T16:30:00.000Z");
  });

  test("lets the TO override a single type's duration (forklift in 30 minutes instead of 60)", async () => {
    const { db, routes } = setup();
    const res = await modify(routes, { durationMins: 30 });
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    assert.equal(db.tables.Reservations.get("R1").durationMins, 30);
    assert.equal(db.tables.Reservations.get("R1").endAt, "2026-11-20T14:30:00.000Z");
  });

  test("rejects bad durations, equipment and gangs, no-op changes and past times", async () => {
    const cases = [
      { durationMins: 0 },
      { durationMins: 1441 },
      { durationMins: 12.5 },
      { durationMins: 30, gangIds: [] },
      { startAt: "2026-11-20T18:00:00.000Z", equipmentTypes: [] },
      { startAt: "2026-11-20T18:00:00.000Z", equipmentTypes: ["ROCKET"] },
      { startAt: "2026-11-20T18:00:00.000Z", equipmentTypes: ["CRANE", "CRANE"] },
      {},
      { startAt: "2026-11-17T14:00:00.000Z" },
    ];
    for (const extra of cases) {
      const { db, routes } = setup();
      const res = await modify(routes, extra);
      assert.equal(res.statusCode, 400, JSON.stringify(extra));
      assert.equal(db.tables.Reservations.get("R1").status, "REQUESTED");
    }
  });

  test("the older Modify body (per-move equipment and duration) still works", async () => {
    const { db, routes } = setup();
    const res = await routes.modifyReservation(
      post({ reservationId: "R1", startAt: "2026-11-20T18:00:00.000Z", moves: [{ moveId: "M1", equipmentType: "CRANE", durationMins: 75 }], twicEscortRequired: false, gangAssignments: [{ moveId: "M1", gangId: "G1" }] })
    );
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    const r = db.tables.Reservations.get("R1");
    assert.deepEqual(r.equipmentTypes, ["CRANE"]);
    assert.equal(r.durationMins, 75);
    assert.equal(r.twicEscortRequired, true);
  });

  test("a 'Describe units' request is modified with its units picked too", async () => {
    const { db, routes } = setup();
    const noUnits = await routes.modifyReservation(
      post({ reservationId: "R3", startAt: "2026-11-22T16:00:00.000Z", equipmentTypes: ["FORKLIFT"], gangIds: GANGS })
    );
    assert.equal(noUnits.statusCode, 400);
    const res = await routes.modifyReservation(
      post({ reservationId: "R3", startAt: "2026-11-22T16:00:00.000Z", equipmentTypes: ["FORKLIFT"], gangIds: GANGS, cargoUnitIDs: ["CU-7A", "CU-7B"] })
    );
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    assert.equal(db.tables.CargoUnits.get("CU-7A").reservationTime, "11:00 AM");
    assert.equal(db.tables.ReservationMoves.has("D1"), false);
  });
});

describe("denyReservation", () => {
  test("marks DENIED with the reason, keeps history and returns the cargo to the TC", async () => {
    const { db, routes } = setup();
    const res = await routes.denyReservation(post({ reservationId: "R1", reason: "  Crane out of service  " }));
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    const r = db.tables.Reservations.get("R1");
    assert.equal(r.status, "DENIED");
    assert.equal(r.deniedReason, "Crane out of service");
    assert.equal(db.tables.ReservationMoves.get("M1").status, "DENIED");
    assert.deepEqual(events(db).map((e) => [e.type, e.data.reason]), [["DENIED", "Crane out of service"]]);
    const unit = db.tables.CargoUnits.get("CU-1");
    assert.equal(unit.reservationStatus, ACCEPTED_STATUS);
    assert.equal(unit.reservationId, undefined);
    assert.equal(unit.reservationDate, undefined);
    assert.equal(unit.transopEmail, "tc@example.com", "the TC keeps the cargo");
  });

  test("a unit the BCO has since unassigned keeps its status: only this request's leftovers are cleared", async () => {
    const { db, routes } = setup();
    Object.assign(db.tables.CargoUnits.get("CU-1"), { assignmentStatus: "UNASSIGNED", reservationStatus: "unassigned", transopEmail: undefined });
    const res = await routes.denyReservation(post({ reservationId: "R1", reason: "The unit was unassigned" }));
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    assert.equal(db.tables.Reservations.get("R1").status, "DENIED");
    const unit = db.tables.CargoUnits.get("CU-1");
    assert.equal(unit.reservationStatus, "unassigned");
    assert.equal(unit.assignmentStatus, "UNASSIGNED");
    assert.equal(unit.reservationId, undefined);
    assert.equal(unit.reservationDate, undefined);
  });

  test("a unit that has moved on to another visit isn't touched", async () => {
    const { db, routes } = setup();
    Object.assign(db.tables.CargoUnits.get("CU-1"), { reservationStatus: LEGACY_CONFIRMED_STATUS, reservationId: "OTHER" });
    const before = structuredClone(db.tables.CargoUnits.get("CU-1"));
    const res = await routes.denyReservation(post({ reservationId: "R1", reason: "Stale" }));
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    assert.deepEqual(db.tables.CargoUnits.get("CU-1"), before);
  });

  test("a 'Describe units' request can be denied; it touched no cargo unit", async () => {
    const { db, routes } = setup();
    const res = await routes.denyReservation(post({ reservationId: "R3", reason: "Not enough information about the units" }));
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    assert.equal(db.tables.Reservations.get("R3").status, "DENIED");
    assert.equal(db.tables.ReservationMoves.get("D1").status, "DENIED");
  });

  test("requires a reason", async () => {
    const { routes } = setup();
    assert.equal((await routes.denyReservation(post({ reservationId: "R1", reason: "   " }))).statusCode, 400);
    assert.equal((await routes.denyReservation(post({ reservationId: "R1", reason: "x".repeat(501) }))).statusCode, 400);
  });
});

describe("offline gangs (outages)", () => {
  // R1 is requested for 2026-11-20 14:00-15:00 UTC = 09:00-10:00 in New York.
  const outage = (extra) => ({
    terminalId: "NHMT", sk: `OUTAGE#${extra.outageId}`,
    record: { entityType: "OUTAGE", resourceType: "GANG", resourceId: "G1", reason: "Maintenance", active: true, ...extra },
  });

  test("a gang with an outage during the visit can't be accepted; others can", async () => {
    const { db, routes } = setup();
    db.put("TerminalResources", outage({ outageId: "O1", startAt: "2026-11-20T09:30:00", endAt: "2026-11-20T11:00:00" }));
    const res = await routes.acceptReservation(post({ reservationId: "R1", gangIds: ["G1", "G3"] }));
    assert.equal(res.statusCode, 409);
    assert.match(res.body.message, /GANG F is offline during this visit \(Maintenance, 2026-11-20 09:30 to 11:00\)/);
    assert.equal(db.tables.Reservations.get("R1").status, "REQUESTED");
    assert.equal((await routes.acceptReservation(post({ reservationId: "R1", gangIds: ["G3"] }))).statusCode, 200);
  });

  test("the list marks offline gangs for each request's window, using the terminal's time zone", async () => {
    const { db, routes } = setup();
    db.put("TerminalResources", outage({ outageId: "O1", startAt: "2026-11-20T09:30:00", endAt: "2026-11-20T11:00:00" }));
    const items = (await getList(routes)).body.items;
    assert.deepEqual(Object.keys(items.find((i) => i.reservationId === "R1").offlineGangs), ["G1"]);
    assert.deepEqual(items.find((i) => i.reservationId === "R3").offlineGangs, {}, "R3 is on another day");
  });

  test("an outage outside the window, an inactive one and a unit outage don't block the gang", async () => {
    const { db, routes } = setup();
    db.put("TerminalResources", outage({ outageId: "O1", startAt: "2026-11-20T10:00:00", endAt: "2026-11-20T11:00:00" }));
    db.put("TerminalResources", outage({ outageId: "O2", startAt: "2026-11-20T08:00:00", endAt: "2026-11-20T12:00:00", active: false }));
    db.put("TerminalResources", outage({ outageId: "O3", startAt: "2026-11-20T08:00:00", endAt: "2026-11-20T12:00:00", resourceType: "UNIT" }));
    assert.equal((await routes.acceptReservation(post({ reservationId: "R1", gangIds: ["G1"] }))).statusCode, 200);
  });

  test("a repeating outage blocks the gang on a matching day, and Modify checks the new time", async () => {
    const { db, routes } = setup();
    // Every Friday 13:00-15:00 local from Nov 6; Nov 20 2026 is a Friday.
    db.put("TerminalResources", outage({ outageId: "O1", startAt: "2026-11-06T13:00:00", endAt: "2026-11-06T15:00:00", recurrence: { frequency: "WEEKLY", interval: 1, daysOfWeek: ["FRI"] } }));
    const moved = await routes.modifyReservation(
      post({ reservationId: "R1", startAt: "2026-11-20T18:30:00.000Z", equipmentTypes: ["FORKLIFT"], gangIds: ["G1"] })
    );
    assert.equal(moved.statusCode, 409, "13:30 local is inside Friday's outage");
    const ok = await routes.modifyReservation(
      post({ reservationId: "R1", startAt: "2026-11-20T20:00:00.000Z", equipmentTypes: ["FORKLIFT"], gangIds: ["G1"] })
    );
    assert.equal(ok.statusCode, 200, JSON.stringify(ok.body));
  });

  test("listGangAvailability answers for any window at the TO's own terminals only", async () => {
    const { db, routes } = setup();
    db.put("TerminalResources", outage({ outageId: "O1", startAt: "2026-11-20T09:30:00", endAt: "2026-11-20T11:00:00" }));
    const ask = (q) => routes.listGangAvailability({ headers: { Authorization: "Bearer good" }, queryStringParameters: q });
    const res = await ask({ terminalId: "NHMT", startAt: "2026-11-20T14:00:00.000Z", endAt: "2026-11-20T15:00:00.000Z" });
    assert.equal(res.statusCode, 200);
    assert.deepEqual(Object.keys(res.body.offlineGangs), ["G1"]);
    assert.deepEqual((await ask({ terminalId: "NHMT", startAt: "2026-11-21T14:00:00.000Z", endAt: "2026-11-21T15:00:00.000Z" })).body.offlineGangs, {});
    assert.equal((await ask({ terminalId: "OTHER", startAt: "2026-11-20T14:00:00.000Z", endAt: "2026-11-20T15:00:00.000Z" })).statusCode, 404);
    assert.equal((await ask({ terminalId: "NHMT", startAt: "2026-11-20T15:00:00.000Z", endAt: "2026-11-20T14:00:00.000Z" })).statusCode, 400);
  });
});

describe("equipment units", () => {
  const unitOutage = (extra) => ({
    terminalId: "NHMT", sk: `OUTAGE#${extra.outageId}`,
    record: { entityType: "OUTAGE", resourceType: "UNIT", resourceId: "U-F1", reason: "Maintenance", active: true, ...extra },
  });

  test("the list gives each terminal's active units, in service or not, sorted by name", async () => {
    const { routes } = setup();
    const res = await getList(routes);
    assert.deepEqual(
      res.body.equipmentUnits.NHMT.map((u) => [u.name, u.equipmentType, u.inService]),
      [["Crane 1", "CRANE", true], ["Forklift 1", "FORKLIFT", true], ["Forklift 2", "FORKLIFT", true], ["Forklift 3", "FORKLIFT", false]]
    );
    assert.deepEqual(res.body.items[0].offlineEquipmentUnits, {});
  });

  test("accept saves the units on the visit and in the event", async () => {
    const { db, routes } = setup();
    const res = await routes.acceptReservation(post({ reservationId: "R1", gangIds: GANGS, equipmentUnitIds: ["U-F2", "U-F1"] }));
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    const expected = [
      { unitId: "U-F2", name: "Forklift 2", equipmentType: "FORKLIFT" },
      { unitId: "U-F1", name: "Forklift 1", equipmentType: "FORKLIFT" },
    ];
    assert.deepEqual(db.tables.Reservations.get("R1").equipmentUnits, expected);
    assert.deepEqual(events(db)[0].data.equipmentUnits, expected);
  });

  test("refuses no units, a unit of another type, out of service, inactive, unknown or another terminal's", async () => {
    const cases = [
      [[], 400, /Assign at least one Forklift unit/],
      [["U-C1"], 400, /Crane 1 isn't Forklift equipment/],
      [["U-F3"], 409, /Forklift 3 is out of service/],
      [["U-F9"], 400, /isn't available/],
      [["NOPE"], 400, /isn't available/],
      [["U-X1"], 400, /isn't available/],
      [["U-F1", "U-F1"], 400, /./],
    ];
    for (const [equipmentUnitIds, status, message] of cases) {
      const { db, routes } = setup();
      const res = await routes.acceptReservation(post({ reservationId: "R1", gangIds: GANGS, equipmentUnitIds }));
      assert.equal(res.statusCode, status, JSON.stringify(equipmentUnitIds));
      assert.match(res.body.message, message);
      assert.equal(db.tables.Reservations.get("R1").status, "REQUESTED");
    }
  });

  test("a unit with an outage during the visit is listed as offline and can't be assigned", async () => {
    const { db, routes } = setup();
    db.put("TerminalResources", unitOutage({ outageId: "O1", startAt: "2026-11-20T09:30:00", endAt: "2026-11-20T11:00:00" }));
    const items = (await getList(routes)).body.items;
    assert.deepEqual(Object.keys(items.find((i) => i.reservationId === "R1").offlineEquipmentUnits), ["U-F1"]);
    assert.deepEqual(items.find((i) => i.reservationId === "R1").offlineGangs, {}, "a unit outage isn't a gang outage");
    const res = await routes.acceptReservation(post({ reservationId: "R1", gangIds: GANGS, equipmentUnitIds: ["U-F1"] }));
    assert.equal(res.statusCode, 409);
    assert.match(res.body.message, /Forklift 1 is offline during this visit \(Maintenance, 2026-11-20 09:30 to 11:00\)/);
    assert.equal((await routes.acceptReservation(post({ reservationId: "R1", gangIds: GANGS, equipmentUnitIds: ["U-F2"] }))).statusCode, 200);
  });

  test("modify checks the units against the new equipment type and the new time", async () => {
    const { db, routes } = setup();
    db.put("TerminalResources", unitOutage({ outageId: "O1", resourceId: "U-C1", startAt: "2026-11-20T13:00:00", endAt: "2026-11-20T14:00:00" }));
    const modify = (body) =>
      routes.modifyReservation(post({ reservationId: "R1", startAt: "2026-11-20T18:00:00.000Z", equipmentTypes: ["CRANE"], gangIds: GANGS, ...body }));
    const wrongType = await modify({ equipmentUnitIds: ["U-F1"] });
    assert.equal(wrongType.statusCode, 400);
    assert.match(wrongType.body.message, /Forklift 1 isn't Crane equipment/);
    assert.equal((await modify({ equipmentUnitIds: ["U-C1"] })).statusCode, 409, "13:00 local is inside Crane 1's outage");
    const res = await modify({ startAt: "2026-11-20T20:00:00.000Z", equipmentUnitIds: ["U-C1"] });
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    assert.deepEqual(db.tables.Reservations.get("R1").equipmentUnits, [{ unitId: "U-C1", name: "Crane 1", equipmentType: "CRANE" }]);
  });

  test("an older multi-type visit needs a unit of each type", async () => {
    const { routes } = setup();
    const modify = (equipmentUnitIds) =>
      routes.modifyReservation(post({ reservationId: "R1", startAt: "2026-11-20T20:00:00.000Z", equipmentTypes: ["FORKLIFT", "CRANE"], durationMins: 120, gangIds: GANGS, equipmentUnitIds }));
    const missing = await modify(["U-F1"]);
    assert.equal(missing.statusCode, 400);
    assert.match(missing.body.message, /Assign at least one Crane unit/);
    assert.equal((await modify(["U-F1", "U-C1"])).statusCode, 200);
  });

  test("listGangAvailability also gives offline units for the window", async () => {
    const { db, routes } = setup();
    db.put("TerminalResources", unitOutage({ outageId: "O1", startAt: "2026-11-20T09:30:00", endAt: "2026-11-20T11:00:00" }));
    const res = await routes.listGangAvailability({
      headers: { Authorization: "Bearer good" },
      queryStringParameters: { terminalId: "NHMT", startAt: "2026-11-20T14:00:00.000Z", endAt: "2026-11-20T15:00:00.000Z" },
    });
    assert.deepEqual(res.body.offlineGangs, {});
    assert.deepEqual(Object.keys(res.body.offlineEquipmentUnits), ["U-F1"]);
  });
});
