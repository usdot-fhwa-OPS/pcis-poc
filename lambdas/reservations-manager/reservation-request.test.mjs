import { test, describe, beforeEach } from "node:test";
import assert from "node:assert/strict";
import {
  createReservationRequestRoutes,
  legacyDateTime,
  hasActiveHolds,
  ACCEPTED_STATUS,
  LEGACY_REQUESTED_STATUS,
} from "./reservation-request.mjs";

const NOW = new Date("2026-11-18T15:00:00Z");
const TC = { email: "tc@example.com", "custom:role": "Trucking Operator", given_name: "Tess", family_name: "Coord" };

// In-memory stand-in for the DynamoDB document client.
class FakeDb {
  constructor() {
    this.tables = { BerthConfig: new Map(), CargoUnits: new Map(), TerminalResources: new Map(), Reservations: new Map(), ReservationMoves: new Map(), ReservationEvents: new Map() };
    this.transactions = [];
    this.failNextTransaction = false;
  }
  key(table, key) {
    return table === "TerminalResources" ? `${key.terminalId}|${key.sk}` : Object.values(key)[0];
  }
  put(table, item) {
    const key = table === "TerminalResources" ? { terminalId: item.terminalId, sk: item.sk } : item;
    const id = table === "TerminalResources" ? this.key(table, key) : item[{ BerthConfig: "terminalId", CargoUnits: "cargoUnitID", Reservations: "reservationId", ReservationMoves: "moveId", ReservationEvents: "eventId" }[table]];
    this.tables[table].set(id, structuredClone(item));
  }
  async send(cmd) {
    const name = cmd.constructor.name;
    const input = cmd.input;
    if (name === "GetCommand") {
      const item = this.tables[input.TableName].get(this.key(input.TableName, input.Key));
      return { Item: item && structuredClone(item) };
    }
    if (name === "QueryCommand" && input.IndexName === "GSI_billOfLading") {
      const bl = input.ExpressionAttributeValues[":bl"];
      return { Items: [...this.tables[input.TableName].values()].filter((i) => i.billOfLading === bl) };
    }
    if (name === "QueryCommand" && input.IndexName === "GSI_cargoUnitID") {
      const c = input.ExpressionAttributeValues[":c"];
      return { Items: [...this.tables.ReservationMoves.values()].filter((m) => m.cargoUnitID === c) };
    }
    if (name === "QueryCommand") {
      const t = input.ExpressionAttributeValues[":t"];
      const p = input.ExpressionAttributeValues[":p"];
      const Items = [...this.tables[input.TableName].values()].filter((i) => i.terminalId === t && i.sk.startsWith(p));
      return { Items };
    }
    if (name === "TransactWriteCommand") {
      if (this.failNextTransaction) {
        this.failNextTransaction = false;
        const err = new Error("Transaction cancelled");
        err.name = "TransactionCanceledException";
        throw err;
      }
      this.transactions.push(input.TransactItems);
      for (const op of input.TransactItems) {
        if (op.Put) this.put(op.Put.TableName, op.Put.Item);
        if (op.Update) {
          const unit = this.tables.CargoUnits.get(op.Update.Key.cargoUnitID);
          const v = op.Update.ExpressionAttributeValues;
          Object.assign(unit, {
            reservationStatus: v[":requested"], reservationDate: v[":d"], reservationTime: v[":t"],
            reservationId: v[":rid"], isTerminalNotify: true, isBCONotify: true, isTransportationNotify: false, updatedAt: v[":now"],
          });
        }
      }
      return {};
    }
    throw new Error(`Unexpected command ${name}`);
  }
}

const response = (statusCode, body) => ({ statusCode, body });

function setup({ claims = TC } = {}) {
  const db = new FakeDb();
  db.put("CargoUnits", {
    cargoUnitID: "HLCU-1", terminalID: "NHMT", transopEmail: "TC@example.com", bcoEmail: "bco@example.com",
    reservationStatus: ACCEPTED_STATUS, assignmentStatus: "ACCEPTED", containerStatus: "Released", holds: {},
  });
  db.put("CargoUnits", {
    cargoUnitID: "HLCU-2", terminalID: "NHMT", transopEmail: "tc@example.com", bcoEmail: "bco@example.com",
    reservationStatus: ACCEPTED_STATUS, assignmentStatus: "ACCEPTED", containerStatus: "Released", holds: {},
  });
  // Same BL: one of this TC's units that's still on the ship, and one assigned to another TC (never listed).
  db.put("CargoUnits", {
    cargoUnitID: "HLCU-3", terminalID: "NHMT", transopEmail: "tc@example.com", bcoEmail: "bco@example.com",
    reservationStatus: ACCEPTED_STATUS, assignmentStatus: "ACCEPTED", containerStatus: "On-Ship", holds: {},
  });
  db.put("CargoUnits", {
    cargoUnitID: "HLCU-9", terminalID: "NHMT", transopEmail: "other@example.com", bcoEmail: "bco@example.com",
    reservationStatus: ACCEPTED_STATUS, assignmentStatus: "ACCEPTED", containerStatus: "Released", holds: {},
  });
  for (const id of ["HLCU-1", "HLCU-2", "HLCU-3", "HLCU-9"]) db.tables.CargoUnits.get(id).billOfLading = "BL-1";
  db.put("TerminalResources", { terminalId: "NHMT", sk: "EQTYPE#FORKLIFT", record: { equipmentType: "FORKLIFT", label: "Forklift", defaultDurationMins: 60, active: true } });
  db.put("TerminalResources", { terminalId: "NHMT", sk: "EQTYPE#HEAVY_LIFT_CRANE", record: { equipmentType: "HEAVY_LIFT_CRANE", label: "Heavy-Lift Crane", defaultDurationMins: 180, active: true } });
  db.put("TerminalResources", { terminalId: "NHMT", sk: "EQTYPE#CRANE", record: { equipmentType: "CRANE", label: "Crane", defaultDurationMins: 90, active: false } });
  db.put("TerminalResources", { terminalId: "NHMT", sk: "GANG#1", record: { name: "Gang A" } });
  const verify = async (token) => {
    if (token !== "good") throw new Error("bad token");
    return claims;
  };
  const routes = createReservationRequestRoutes({ db, response, verify, now: () => NOW });
  return { db, routes };
}

const authed = (extra = {}) => ({ headers: { Authorization: "Bearer good" }, ...extra });
const createEvent = (body) => authed({ body: JSON.stringify(body) });
const validBody = (over = {}) => ({
  preferredStartAt: "2026-11-20T14:00:00.000Z",
  moves: [{ cargoUnitID: "HLCU-1", equipmentType: "HEAVY_LIFT_CRANE" }],
  ...over,
});

describe("listEquipmentTypes", () => {
  test("lists active equipment types for the cargo unit's terminal, sorted by label", async () => {
    const { routes } = setup();
    const res = await routes.listEquipmentTypes(authed({ queryStringParameters: { cargoUnitID: "HLCU-1" } }));
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.terminalId, "NHMT");
    assert.deepEqual(res.body.items.map((i) => i.equipmentType), ["FORKLIFT", "HEAVY_LIFT_CRANE"]);
  });

  test("rejects a TC asking about cargo that isn't assigned to them", async () => {
    const { routes } = setup({ claims: { ...TC, email: "other@example.com" } });
    const res = await routes.listEquipmentTypes(authed({ queryStringParameters: { cargoUnitID: "HLCU-1" } }));
    assert.equal(res.statusCode, 403);
  });

  test("requires a valid token", async () => {
    const { routes } = setup();
    assert.equal((await routes.listEquipmentTypes({ headers: {} })).statusCode, 401);
    assert.equal((await routes.listEquipmentTypes({ headers: { Authorization: "Bearer bad" } })).statusCode, 401);
  });
});

describe("createReservationRequest", () => {
  let ctx;
  beforeEach(() => {
    ctx = setup();
  });

  test("creates a REQUESTED reservation, one move per unit, a CREATED event and updates the old CargoUnits fields", async () => {
    const res = await ctx.routes.createReservationRequest(createEvent(validBody()));
    assert.equal(res.statusCode, 201);
    assert.match(res.body.confirmationCode, /^PCIS-[A-Z0-9]{4}-[A-Z0-9]{4}$/);
    assert.equal(res.body.durationMins, 180);
    assert.equal(res.body.endAt, "2026-11-20T17:00:00.000Z");
    assert.equal(res.body.unitSelection, "SELECTED");
    assert.deepEqual(res.body.cargoUnitIDs, ["HLCU-1"]);

    const reservation = ctx.db.tables.Reservations.get(res.body.reservationId);
    assert.equal(reservation.status, "REQUESTED");
    assert.equal(reservation.terminalId, "NHMT");
    assert.equal(reservation.requestingUserEmail, "tc@example.com");
    assert.equal(reservation.executingUserEmail, "tc@example.com");
    assert.deepEqual(reservation.cargoOwnerEmails, ["bco@example.com"]);
    assert.equal(reservation.equipmentType, "HEAVY_LIFT_CRANE");
    assert.equal(reservation.durationMins, 180);
    assert.equal(reservation.unitCount, 1);
    assert.equal(reservation.billOfLading, "BL-1");
    assert.equal(reservation.twicEscortRequired, true, "TWIC is always required");

    const moves = [...ctx.db.tables.ReservationMoves.values()];
    assert.equal(moves.length, 1);
    assert.equal(moves[0].sequence, 1);
    assert.equal(moves[0].durationMins, undefined, "the visit has one duration, kept on the reservation");
    assert.equal(moves[0].equipmentType, "HEAVY_LIFT_CRANE");
    assert.equal(moves[0].billOfLading, "BL-1");
    assert.equal(moves[0].moveType, "PICKUP");

    const events = [...ctx.db.tables.ReservationEvents.values()];
    assert.equal(events.length, 1);
    assert.equal(events[0].type, "CREATED");

    const unit = ctx.db.tables.CargoUnits.get("HLCU-1");
    assert.equal(unit.reservationStatus, LEGACY_REQUESTED_STATUS);
    assert.equal(unit.reservationDate, "11/20/2026");
    assert.equal(unit.reservationTime, "09:00 AM");
    assert.equal(unit.reservationId, res.body.reservationId);
  });

  test("a two-unit visit has one equipment type and one duration, and keeps the moves in order", async () => {
    const res = await ctx.routes.createReservationRequest(
      createEvent({ preferredStartAt: "2026-11-20T14:00:00.000Z", equipmentType: "FORKLIFT", cargoUnitIDs: ["HLCU-2", "HLCU-1"] })
    );
    assert.equal(res.statusCode, 201, JSON.stringify(res.body));
    assert.equal(res.body.durationMins, 60);
    assert.equal(res.body.unitCount, 2);
    const moves = [...ctx.db.tables.ReservationMoves.values()].sort((a, b) => a.sequence - b.sequence);
    assert.deepEqual(moves.map((m) => [m.cargoUnitID, m.sequence, m.equipmentType]), [["HLCU-2", 1, "FORKLIFT"], ["HLCU-1", 2, "FORKLIFT"]]);
    assert.equal(ctx.db.transactions[0].filter((op) => op.Update).length, 2, "both units get the bridge update");
  });

  test("the older moves[] body still works, but only with one equipment type", async () => {
    const ok = await ctx.routes.createReservationRequest(
      createEvent(validBody({ moves: [{ cargoUnitID: "HLCU-1", equipmentType: "FORKLIFT" }, { cargoUnitID: "HLCU-2", equipmentType: "FORKLIFT" }] }))
    );
    assert.equal(ok.statusCode, 201);
    assert.equal(ok.body.durationMins, 60);
    const c = setup();
    const mixed = await c.routes.createReservationRequest(
      createEvent(validBody({ moves: [{ cargoUnitID: "HLCU-1", equipmentType: "FORKLIFT" }, { cargoUnitID: "HLCU-2", equipmentType: "HEAVY_LIFT_CRANE" }] }))
    );
    assert.equal(mixed.statusCode, 400);
  });

  test("units on different Bills of Lading can't share a visit", async () => {
    ctx.db.tables.CargoUnits.get("HLCU-2").billOfLading = "BL-2";
    const res = await ctx.routes.createReservationRequest(
      createEvent({ preferredStartAt: "2026-11-20T14:00:00.000Z", equipmentType: "FORKLIFT", cargoUnitIDs: ["HLCU-1", "HLCU-2"] })
    );
    assert.equal(res.statusCode, 400);
    assert.match(res.body.message, /same Bill of Lading/);
  });

  test("ignores any duration sent by the client", async () => {
    const res = await ctx.routes.createReservationRequest(
      createEvent(validBody({ moves: [{ cargoUnitID: "HLCU-1", equipmentType: "FORKLIFT", durationMins: 1 }] }))
    );
    assert.equal(res.body.durationMins, 60);
  });

  const rejections = [
    ["a role that isn't a TC", () => setup({ claims: { ...TC, "custom:role": "Beneficiary Cargo Owner" } }), validBody(), 403],
    ["cargo assigned to another TC", () => setup({ claims: { ...TC, email: "other@example.com" } }), validBody(), 403],
    ["a missing time", null, validBody({ preferredStartAt: undefined }), 400],
    ["a time in the past", null, validBody({ preferredStartAt: "2026-11-17T10:00:00Z" }), 400],
    ["no cargo units", null, validBody({ moves: [] }), 400],
    ["the same unit twice", null, validBody({ moves: [{ cargoUnitID: "HLCU-1", equipmentType: "FORKLIFT" }, { cargoUnitID: "HLCU-1", equipmentType: "FORKLIFT" }] }), 400],
    ["an unknown cargo unit", null, validBody({ moves: [{ cargoUnitID: "NOPE", equipmentType: "FORKLIFT" }] }), 404],
    ["an inactive equipment type", null, validBody({ moves: [{ cargoUnitID: "HLCU-1", equipmentType: "CRANE" }] }), 400],
    ["an unknown equipment type", null, validBody({ moves: [{ cargoUnitID: "HLCU-1", equipmentType: "ROCKET" }] }), 400],
    ["a mismatched terminalId", null, validBody({ terminalId: "OTHER" }), 400],
  ];
  for (const [label, makeCtx, body, status] of rejections) {
    test(`rejects ${label} (${status}) and writes nothing`, async () => {
      const c = makeCtx ? makeCtx() : ctx;
      const res = await c.routes.createReservationRequest(createEvent(body));
      assert.equal(res.statusCode, status, JSON.stringify(res.body));
      assert.equal(c.db.transactions.length, 0);
    });
  }

  test("rejects units that aren't Released, held, at another terminal or already reserved", async () => {
    const cases = [
      [{ containerStatus: "On-Ship" }, 422],
      [{ containerStatus: "Discharged" }, 422],
      [{ containerStatus: "In-Yard" }, 422],
      [{ containerStatus: "Undergoing Inspection" }, 422],
      [{ containerStatus: undefined }, 422],
      [{ holds: { customs: true } }, 422],
      [{ terminalID: undefined }, 422],
      [{ reservationStatus: LEGACY_REQUESTED_STATUS }, 409],
      [{ reservationStatus: "Pending Pick Up" }, 409],
      [{ reservationStatus: "Picked Up" }, 409],
      [{ assignmentStatus: "PENDING" }, 409],
      [{ assignmentStatus: undefined }, 409],
    ];
    for (const [patch, status] of cases) {
      const c = setup();
      Object.assign(c.db.tables.CargoUnits.get("HLCU-1"), patch);
      const res = await c.routes.createReservationRequest(createEvent(validBody()));
      assert.equal(res.statusCode, status, JSON.stringify(patch));
      assert.equal(c.db.transactions.length, 0);
    }
    const c = setup();
    c.db.tables.CargoUnits.get("HLCU-2").terminalID = "OTHER";
    const res = await c.routes.createReservationRequest(createEvent(validBody({ moves: [
      { cargoUnitID: "HLCU-1", equipmentType: "FORKLIFT" },
      { cargoUnitID: "HLCU-2", equipmentType: "FORKLIFT" },
    ] })));
    assert.equal(res.statusCode, 400);
  });

  // A visit in the new tables that still holds the unit blocks a second request; a finished one that freed it doesn't.
  for (const [status, expected] of [
    ["REQUESTED", 409], ["CONFIRMED", 409], ["IN_PROGRESS", 409], ["LATE", 409], ["CHANGE_REQUESTED", 409], ["COMPLETED", 409],
    ["DENIED", 201], ["CANCELLED", 201], ["NO_SHOW", 201],
  ]) {
    test(`a unit whose earlier visit is ${status} ${expected === 409 ? "can't" : "can"} be requested again`, async () => {
      const c = setup();
      c.db.put("Reservations", { reservationId: "OLD", confirmationCode: "PCIS-OLD1-OLD1", status });
      c.db.put("ReservationMoves", { moveId: "M-OLD", reservationId: "OLD", cargoUnitID: "HLCU-1" });
      const res = await c.routes.createReservationRequest(createEvent(validBody()));
      assert.equal(res.statusCode, expected, JSON.stringify(res.body));
      if (expected === 409) {
        assert.match(res.body.message, /PCIS-OLD1-OLD1/);
        assert.equal(c.db.transactions.length, 0);
      }
    });
  }

  test("the CargoUnits write is conditioned on the accepted assignment and no old-model visit", async () => {
    await ctx.routes.createReservationRequest(createEvent(validBody()));
    const update = ctx.db.transactions[0].find((op) => op.Update).Update;
    assert.match(update.ConditionExpression, /assignmentStatus = :accepted/);
    assert.equal(update.ExpressionAttributeValues[":accepted"], "ACCEPTED");
    assert.match(update.ConditionExpression, /NOT \(reservationStatus IN/);
    assert.equal(update.ExpressionAttributeValues[":v1"], "Pending Pick Up");
  });

  test("returns 409 when the unit changes between the check and the write", async () => {
    ctx.db.failNextTransaction = true;
    const res = await ctx.routes.createReservationRequest(createEvent(validBody()));
    assert.equal(res.statusCode, 409);
  });
});

describe("helpers", () => {
  test("legacyDateTime formats in the terminal's time zone", () => {
    assert.deepEqual(legacyDateTime(new Date("2026-04-24T16:00:00Z")), { reservationDate: "04/24/2026", reservationTime: "12:00 PM" });
    assert.deepEqual(legacyDateTime(new Date("2026-12-01T05:30:00Z")), { reservationDate: "12/01/2026", reservationTime: "12:30 AM" });
  });

  test("hasActiveHolds treats empty maps and lists as no holds", () => {
    assert.equal(hasActiveHolds({}), false);
    assert.equal(hasActiveHolds([]), false);
    assert.equal(hasActiveHolds(undefined), false);
    assert.equal(hasActiveHolds({ customs: false }), false);
    assert.equal(hasActiveHolds({ customs: true }), true);
    assert.equal(hasActiveHolds(["CUSTOMS"]), true);
  });
});

describe("listReservableCargoUnits", () => {
  const list = (routes, cargoUnitID = "HLCU-1") =>
    routes.listReservableCargoUnits(authed({ queryStringParameters: { cargoUnitID } }));

  test("lists the TC's own units on the BL, each with whether it can be picked and why not", async () => {
    const { routes } = setup();
    const res = await list(routes);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.billOfLading, "BL-1");
    assert.equal(res.body.terminalId, "NHMT");
    assert.deepEqual(
      res.body.units.map((u) => [u.cargoUnitID, u.available, u.reason]),
      [["HLCU-1", true, null], ["HLCU-2", true, null], ["HLCU-3", false, "Not released yet"]]
    );
    assert.equal(res.body.availableCount, 2);
    assert.equal(res.body.units.some((u) => u.cargoUnitID === "HLCU-9"), false, "another TC's unit is never listed");
  });

  test("a unit already on a visit shows its confirmation code as the reason", async () => {
    const { db, routes } = setup();
    db.put("Reservations", { reservationId: "R0", confirmationCode: "PCIS-AAAA-BBBB", status: "CONFIRMED", requestingUserEmail: "tc@example.com" });
    db.put("ReservationMoves", { moveId: "M0", reservationId: "R0", cargoUnitID: "HLCU-2" });
    const res = await list(routes);
    assert.equal(res.body.units.find((u) => u.cargoUnitID === "HLCU-2").reason, "Already reserved (PCIS-AAAA-BBBB)");
    assert.equal(res.body.availableCount, 1);
  });

  test("a unit without a BL lists only itself", async () => {
    const { db, routes } = setup();
    delete db.tables.CargoUnits.get("HLCU-1").billOfLading;
    const res = await list(routes);
    assert.equal(res.body.billOfLading, null);
    assert.deepEqual(res.body.units.map((u) => u.cargoUnitID), ["HLCU-1"]);
  });

  test("only the assigned TC can list, and only TCs", async () => {
    assert.equal((await list(setup({ claims: { ...TC, email: "other@example.com" } }).routes)).statusCode, 403);
    assert.equal((await list(setup({ claims: { ...TC, "custom:role": "Terminal Operator" } }).routes)).statusCode, 403);
    assert.equal((await list(setup().routes, "NOPE")).statusCode, 404);
  });
});

describe("createReservationRequest: Describe units", () => {
  const describeBody = (over = {}) => ({
    preferredStartAt: "2026-11-20T14:00:00.000Z",
    equipmentType: "FORKLIFT",
    describedUnits: { cargoUnitID: "HLCU-1", quantity: 2, description: "  2 crates, about 2,000 lb each  " },
    ...over,
  });

  test("creates one move with the BL, quantity and description, no cargo unit, and no CargoUnits update", async () => {
    const { db, routes } = setup();
    const res = await routes.createReservationRequest(createEvent(describeBody()));
    assert.equal(res.statusCode, 201, JSON.stringify(res.body));
    assert.equal(res.body.unitSelection, "DESCRIBED");
    assert.equal(res.body.unitCount, 2);
    assert.equal(res.body.durationMins, 60, "one duration for the visit, not 60 x 2");
    assert.deepEqual(res.body.cargoUnitIDs, []);

    const moves = [...db.tables.ReservationMoves.values()];
    assert.equal(moves.length, 1);
    assert.equal(moves[0].cargoUnitID, undefined);
    assert.equal(moves[0].billOfLading, "BL-1");
    assert.equal(moves[0].quantity, 2);
    assert.equal(moves[0].description, "2 crates, about 2,000 lb each");

    const reservation = db.tables.Reservations.get(res.body.reservationId);
    assert.equal(reservation.unitSelection, "DESCRIBED");
    assert.deepEqual(reservation.cargoOwnerEmails, ["bco@example.com"]);
    assert.equal(db.transactions[0].some((op) => op.Update), false);
    assert.equal(db.tables.CargoUnits.get("HLCU-1").reservationStatus, ACCEPTED_STATUS);
  });

  test("the description is optional ('any 2')", async () => {
    const { db, routes } = setup();
    const res = await routes.createReservationRequest(createEvent(describeBody({ describedUnits: { cargoUnitID: "HLCU-1", quantity: 2 } })));
    assert.equal(res.statusCode, 201);
    assert.equal([...db.tables.ReservationMoves.values()][0].description, undefined);
  });

  test("the quantity can't exceed the free units on the BL (HLCU-3 is still on the ship)", async () => {
    const { db, routes } = setup();
    const res = await routes.createReservationRequest(createEvent(describeBody({ describedUnits: { cargoUnitID: "HLCU-1", quantity: 3 } })));
    assert.equal(res.statusCode, 409);
    assert.match(res.body.message, /Only 2 unit/);
    assert.equal(db.transactions.length, 0);
  });

  test("a pending described request holds its units: a second one, or selecting units on top, is capped", async () => {
    const { routes } = setup();
    assert.equal((await routes.createReservationRequest(createEvent(describeBody({ describedUnits: { cargoUnitID: "HLCU-1", quantity: 1 } })))).statusCode, 201);

    const listed = await routes.listReservableCargoUnits(authed({ queryStringParameters: { cargoUnitID: "HLCU-1" } }));
    assert.equal(listed.body.describedHeld, 1);
    assert.equal(listed.body.availableCount, 1);

    const second = await routes.createReservationRequest(createEvent(describeBody({ describedUnits: { cargoUnitID: "HLCU-2", quantity: 2 } })));
    assert.equal(second.statusCode, 409);

    const both = await routes.createReservationRequest(
      createEvent({ preferredStartAt: "2026-11-20T14:00:00.000Z", equipmentType: "FORKLIFT", cargoUnitIDs: ["HLCU-1", "HLCU-2"] })
    );
    assert.equal(both.statusCode, 409);
    assert.match(both.body.message, /already requested as described units/);

    const one = await routes.createReservationRequest(
      createEvent({ preferredStartAt: "2026-11-20T14:00:00.000Z", equipmentType: "FORKLIFT", cargoUnitIDs: ["HLCU-2"] })
    );
    assert.equal(one.statusCode, 201, JSON.stringify(one.body));
  });

  test("a denied or cancelled described request frees its units again", async () => {
    const { db, routes } = setup();
    const first = await routes.createReservationRequest(createEvent(describeBody()));
    db.tables.Reservations.get(first.body.reservationId).status = "DENIED";
    const again = await routes.createReservationRequest(createEvent(describeBody()));
    assert.equal(again.statusCode, 201);
  });

  const rejections = [
    ["both tabs at once", describeBody({ cargoUnitIDs: ["HLCU-1"] }), 400],
    ["a zero quantity", describeBody({ describedUnits: { cargoUnitID: "HLCU-1", quantity: 0 } }), 400],
    ["a fractional quantity", describeBody({ describedUnits: { cargoUnitID: "HLCU-1", quantity: 1.5 } }), 400],
    ["a quantity over 10", describeBody({ describedUnits: { cargoUnitID: "HLCU-1", quantity: 11 } }), 400],
    ["a description over 500 characters", describeBody({ describedUnits: { cargoUnitID: "HLCU-1", quantity: 1, description: "x".repeat(501) } }), 400],
    ["no starting cargo unit", describeBody({ describedUnits: { quantity: 1 } }), 400],
    ["another TC's unit", describeBody({ describedUnits: { cargoUnitID: "HLCU-9", quantity: 1 } }), 403],
    ["no equipment type", describeBody({ equipmentType: undefined }), 400],
  ];
  for (const [label, body, status] of rejections) {
    test(`rejects ${label} (${status})`, async () => {
      const { db, routes } = setup();
      const res = await routes.createReservationRequest(createEvent(body));
      assert.equal(res.statusCode, status, JSON.stringify(res.body));
      assert.equal(db.transactions.length, 0);
    });
  }

  test("a unit with no BL can't be described", async () => {
    const { db, routes } = setup();
    delete db.tables.CargoUnits.get("HLCU-1").billOfLading;
    const res = await routes.createReservationRequest(createEvent(describeBody({ describedUnits: { cargoUnitID: "HLCU-1", quantity: 1 } })));
    assert.equal(res.statusCode, 422);
  });
});

describe("booking window: two weeks ahead, opening hours, closures", () => {
  // NOW is Wed 2026-11-18 10:00 in New York. NHMT is open Mon-Fri 07:00-17:00; Thanksgiving is closed, and
  // Fri 11/27 opens 07:00-12:00 only. A forklift visit is 60 minutes.
  const WEEK = { MON: [{ open: "07:00", close: "17:00" }], TUE: [{ open: "07:00", close: "17:00" }], WED: [{ open: "07:00", close: "17:00" }], THU: [{ open: "07:00", close: "17:00" }], FRI: [{ open: "07:00", close: "17:00" }], SAT: [], SUN: [] };
  const withHours = () => {
    const ctx = setup();
    ctx.db.put("BerthConfig", { terminalId: "NHMT", timezone: "America/New_York", weeklyHours: WEEK });
    ctx.db.put("TerminalResources", { terminalId: "NHMT", sk: "CLOSURE#2026-11-26", record: { entityType: "CLOSURE", date: "2026-11-26", reason: "Thanksgiving" } });
    ctx.db.put("TerminalResources", { terminalId: "NHMT", sk: "CLOSURE#2026-11-27", record: { entityType: "CLOSURE", date: "2026-11-27", reason: "Half day", openIntervals: [{ open: "07:00", close: "12:00" }] } });
    return ctx;
  };
  const request = (routes, preferredStartAt) =>
    routes.createReservationRequest(createEvent({ preferredStartAt, equipmentType: "FORKLIFT", cargoUnitIDs: ["HLCU-1"] }));

  test("accepts a visit inside opening hours, up to the last minute and up to two weeks ahead", async () => {
    for (const start of ["2026-11-20T12:00:00.000Z", "2026-11-20T21:00:00.000Z", "2026-12-02T15:00:00.000Z"]) {
      const { routes } = withHours();
      const res = await request(routes, start);
      assert.equal(res.statusCode, 201, `${start}: ${JSON.stringify(res.body)}`);
    }
  });

  test("refuses more than two weeks ahead, weekends, closures, and visits that run past closing", async () => {
    const cases = [
      ["2026-12-03T15:00:00.000Z", /up to two weeks ahead, through Wed 12\/02\/2026/],
      ["2026-11-21T15:00:00.000Z", /closed on Saturdays/],
      ["2026-11-26T15:00:00.000Z", /closed on Thu 11\/26\/2026 \(Thanksgiving\)/],
      ["2026-11-27T16:30:00.000Z", /opening hours on Fri 11\/27\/2026: 07:00–12:00/],
      ["2026-11-20T21:30:00.000Z", /opening hours on Fri 11\/20\/2026: 07:00–17:00/],
      ["2026-11-20T11:30:00.000Z", /opening hours/],
    ];
    for (const [start, message] of cases) {
      const { db, routes } = withHours();
      const res = await request(routes, start);
      assert.equal(res.statusCode, 400, start);
      assert.match(res.body.message, message);
      assert.equal(db.tables.Reservations.size, 0);
    }
  });

  test("a terminal with no hours saved only applies closures", async () => {
    const { db, routes } = setup();
    assert.equal((await request(routes, "2026-11-21T03:00:00.000Z")).statusCode, 201, "Fri 22:00 with no hours set");
    db.put("TerminalResources", { terminalId: "NHMT", sk: "CLOSURE#2026-11-26", record: { date: "2026-11-26", reason: "Thanksgiving" } });
    db.tables.CargoUnits.get("HLCU-2").reservationStatus = ACCEPTED_STATUS;
    const closed = await routes.createReservationRequest(createEvent({ preferredStartAt: "2026-11-26T15:00:00.000Z", equipmentType: "FORKLIFT", cargoUnitIDs: ["HLCU-2"] }));
    assert.equal(closed.statusCode, 400);
  });

  test("listEquipmentTypes returns the bookable days for the date picker", async () => {
    const { routes } = withHours();
    const res = await routes.listEquipmentTypes(authed({ queryStringParameters: { cargoUnitID: "HLCU-1" } }));
    const { schedule } = res.body;
    assert.equal(schedule.timeZone, "America/New_York");
    assert.equal(schedule.days.length, 15);
    assert.equal(schedule.days[0].date, "2026-11-18");
    assert.equal(schedule.lastDate, "2026-12-02");
    const byDate = Object.fromEntries(schedule.days.map((d) => [d.date, d]));
    assert.deepEqual(byDate["2026-11-21"].open, []);
    assert.equal(byDate["2026-11-26"].closure, "Thanksgiving");
    assert.deepEqual(byDate["2026-11-27"].open, [{ open: "07:00", close: "12:00" }]);
    assert.deepEqual(byDate["2026-11-20"].open, [{ open: "07:00", close: "17:00" }]);
  });
});

describe("Bill of Lading assignments (shared by several TCs)", () => {
  // BL-2: three units, no unit-by-unit TC, assigned through the BL to tc@ (accepted) and jane@ (pending).
  function shared() {
    const ctx = setup();
    const blAssignments = {
      "tc@example.com": { email: "tc@example.com", name: "Tess Coord", status: "ACCEPTED" },
      "jane@example.com": { email: "jane@example.com", name: "Jane Doe", status: "PENDING" },
    };
    for (const [id, containerStatus, holds] of [["BL2-1", "Released", {}], ["BL2-2", "Released", { customs: true }], ["BL2-3", "On-Ship", {}]]) {
      ctx.db.put("CargoUnits", {
        cargoUnitID: id, billOfLading: "BL-2", terminalID: "NHMT", bcoEmail: "bco@example.com", reservationStatus: "unassigned",
        assignmentStatus: "UNASSIGNED", containerStatus, holds, blAssignments, blAssignmentsVersion: 1,
      });
    }
    return ctx;
  }

  test("an accepted TC lists every unit on the BL, with why each one can't be picked yet", async () => {
    const { routes } = shared();
    const res = await routes.listReservableCargoUnits(authed({ queryStringParameters: { billOfLading: "BL-2" } }));
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    assert.deepEqual(
      res.body.units.map((u) => [u.cargoUnitID, u.available, u.reason]),
      [["BL2-1", true, null], ["BL2-2", false, "On hold"], ["BL2-3", false, "Not released yet"]]
    );
  });

  test("a TC whose assignment is still pending sees the units but can't pick them", async () => {
    const ctx = shared();
    const jane = createReservationRequestRoutes({ db: ctx.db, response, verify: async () => ({ ...TC, email: "jane@example.com" }), now: () => NOW });
    const res = await jane.listReservableCargoUnits(authed({ queryStringParameters: { billOfLading: "BL-2" } }));
    assert.equal(res.statusCode, 200);
    assert.ok(res.body.units.every((u) => u.reason === "Assignment not accepted yet"));
  });

  test("a TC not assigned to the BL can't see it", async () => {
    const ctx = shared();
    const other = createReservationRequestRoutes({ db: ctx.db, response, verify: async () => ({ ...TC, email: "nobody@example.com" }), now: () => NOW });
    assert.equal((await other.listReservableCargoUnits(authed({ queryStringParameters: { billOfLading: "BL-2" } }))).statusCode, 404);
  });

  test("requesting a unit claims it for that TC, conditioned on their accepted BL assignment and no other visit", async () => {
    const ctx = shared();
    const res = await ctx.routes.createReservationRequest(
      createEvent({ preferredStartAt: "2026-11-20T14:00:00.000Z", equipmentType: "FORKLIFT", cargoUnitIDs: ["BL2-1"] })
    );
    assert.equal(res.statusCode, 201, JSON.stringify(res.body));
    const update = ctx.db.transactions[0].find((op) => op.Update).Update;
    assert.match(update.ConditionExpression, /^blAssignments\.#tc\.#st = :bl AND NOT \(reservationStatus IN/);
    assert.equal(update.ExpressionAttributeNames["#tc"], "tc@example.com");
    assert.equal(update.ExpressionAttributeValues[":bl"], "ACCEPTED");
    assert.match(update.UpdateExpression, /transopEmail = :me, assignmentStatus = :accepted, transopName = :name/);
    assert.equal(update.ExpressionAttributeValues[":me"], "tc@example.com");
  });

  test("a unit another TC on the BL already reserved can't be requested", async () => {
    const ctx = shared();
    Object.assign(ctx.db.tables.CargoUnits.get("BL2-1"), { transopEmail: "jane@example.com", reservationStatus: LEGACY_REQUESTED_STATUS });
    const res = await ctx.routes.createReservationRequest(
      createEvent({ preferredStartAt: "2026-11-20T14:00:00.000Z", equipmentType: "FORKLIFT", cargoUnitIDs: ["BL2-1"] })
    );
    assert.equal(res.statusCode, 409);
    assert.match(res.body.message, /Reserved by another Transportation Coordinator/);
  });

  test("the Reserve list says a unit is another TC's without naming the reservation", async () => {
    const ctx = shared();
    ctx.db.put("Reservations", { reservationId: "RJ", confirmationCode: "PCIS-JANE-0001", status: "CONFIRMED", requestingUserEmail: "jane@example.com" });
    ctx.db.put("ReservationMoves", { moveId: "MJ", reservationId: "RJ", cargoUnitID: "BL2-1" });
    const res = await ctx.routes.listReservableCargoUnits(authed({ queryStringParameters: { billOfLading: "BL-2" } }));
    assert.equal(res.body.units.find((u) => u.cargoUnitID === "BL2-1").reason, "Reserved by another Transportation Coordinator");
  });
});
