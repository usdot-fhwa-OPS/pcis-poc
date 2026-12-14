import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { createBillOfLadingRoutes, currentAssignments } from "./bill-of-lading.mjs";

const NOW = new Date("2026-12-11T15:00:00Z");
const BCO = { email: "bco@example.com", "custom:role": "Beneficiary Cargo Owner", given_name: "Harry", family_name: "Williams" };
const TC = { email: "tc@example.com", "custom:role": "Third Party Logistics Provider", given_name: "Robert", family_name: "Brown" };
const PEOPLE = {
  "tc@example.com": { name: "Robert Brown", role: "Third Party Logistics Provider" },
  "jane@example.com": { name: "Jane Doe", role: "Trucking Operator" },
  "to@example.com": { name: "John Smith", role: "Terminal Operator" },
};

// In-memory CargoUnits and BerthConfig with just the expressions bill-of-lading.mjs uses.
class FakeDb {
  constructor() {
    this.units = new Map();
    this.berth = new Map([["NHMT", { terminalId: "NHMT", terminalName: "North Harbor Marine Terminal" }]]);
  }
  put(unit) {
    this.units.set(unit.cargoUnitID, structuredClone(unit));
  }
  conditionHolds(item, expr, values) {
    return expr.split(" AND ").every((part) => {
      let m;
      if ((m = part.match(/^attribute_not_exists\((\w+)\)$/))) return item[m[1]] === undefined;
      if ((m = part.match(/^(\w+) = (:\w+)$/))) return item[m[1]] === values[m[2]];
      throw new Error(`FakeDb can't read ${part}`);
    });
  }
  async send(cmd) {
    const { input } = cmd;
    switch (cmd.constructor.name) {
      case "QueryCommand":
        return { Items: [...this.units.values()].filter((u) => u.billOfLading === input.ExpressionAttributeValues[":bl"]).map((u) => structuredClone(u)) };
      case "ScanCommand": {
        const items = [...this.units.values()].filter((u) =>
          input.FilterExpression === "bcoEmail = :me"
            ? u.bcoEmail === input.ExpressionAttributeValues[":me"]
            : Boolean(u.blAssignments?.[input.ExpressionAttributeNames["#me"]]) || u.transopEmail === input.ExpressionAttributeValues[":me"]
        );
        return { Items: structuredClone(items) };
      }
      case "GetCommand":
        return { Item: input.TableName === "Reservations" ? this.reservations?.get(input.Key.reservationId) : this.berth.get(input.Key.terminalId) };
      case "TransactWriteCommand": {
        const ok = input.TransactItems.every(({ Update: u }) =>
          this.conditionHolds(this.units.get(u.Key.cargoUnitID), u.ConditionExpression, u.ExpressionAttributeValues)
        );
        if (!ok) {
          const err = new Error("cancelled");
          err.name = "TransactionCanceledException";
          throw err;
        }
        for (const { Update: u } of input.TransactItems) {
          const v = u.ExpressionAttributeValues;
          Object.assign(this.units.get(u.Key.cargoUnitID), { blAssignments: structuredClone(v[":m"]), blAssignmentsVersion: v[":v"], updatedAt: v[":now"] });
        }
        return {};
      }
      default:
        throw new Error(`Unexpected ${cmd.constructor.name}`);
    }
  }
}

const response = (statusCode, body) => ({ statusCode, body });
const post = (body) => ({ headers: { Authorization: "Bearer good" }, body: JSON.stringify(body) });
const get = () => ({ headers: { Authorization: "Bearer good" } });

// BL-1: three of bco@'s units (one on the ship, one with a customs hold). BL-X: a unit of another BCO's on the same BL.
function setup(claims = BCO, db = new FakeDb()) {
  if (db.units.size === 0) {
    const base = { billOfLading: "BL-1", terminalID: "NHMT", bcoEmail: "bco@example.com", bcoName: "Harry Williams", vesselID: "1001", reservationStatus: "unassigned" };
    db.put({ ...base, cargoUnitID: "U-1", containerStatus: "Released", holds: {}, arrivalDate: "2026-12-14" });
    db.put({ ...base, cargoUnitID: "U-2", containerStatus: "Released", holds: { customs: true, line: false }, arrivalDate: "2026-12-14" });
    db.put({ ...base, cargoUnitID: "U-3", containerStatus: "On-Ship", holds: {}, arrivalDate: "2026-12-18" });
    db.put({ ...base, cargoUnitID: "X-1", billOfLading: "BL-X", bcoEmail: "bco@example.com" });
    db.put({ ...base, cargoUnitID: "X-2", billOfLading: "BL-X", bcoEmail: "someone@example.com" });
  }
  const routes = createBillOfLadingRoutes({
    db,
    response,
    verify: async (token) => {
      if (token !== "good") throw new Error("bad");
      return claims;
    },
    now: () => NOW,
    lookupUser: async (email) => PEOPLE[email] ?? {},
  });
  return { db, routes };
}

describe("assignBillOfLading (BCO)", () => {
  test("assigns several Transportation Coordinators at once, whatever the cargo status, on every unit of the BL", async () => {
    const { db, routes } = setup();
    const r = await routes.assignBillOfLading(post({ billOfLading: "BL-1", transopEmails: ["TC@example.com", "jane@example.com"] }));
    assert.equal(r.statusCode, 200, JSON.stringify(r.body));
    assert.deepEqual(r.body.added, ["tc@example.com", "jane@example.com"]);
    for (const id of ["U-1", "U-2", "U-3"]) {
      const unit = db.units.get(id);
      assert.equal(unit.blAssignmentsVersion, 1);
      assert.deepEqual(Object.keys(unit.blAssignments).sort(), ["jane@example.com", "tc@example.com"]);
      assert.equal(unit.blAssignments["tc@example.com"].status, "PENDING");
      assert.equal(unit.blAssignments["jane@example.com"].name, "Jane Doe");
    }
  });

  test("assigning again adds only new TCs, and re-asks one who declined", async () => {
    const { db, routes } = setup();
    await routes.assignBillOfLading(post({ billOfLading: "BL-1", transopEmails: ["tc@example.com"] }));
    db.units.forEach((u) => u.blAssignments && (u.blAssignments["tc@example.com"].status = "DECLINED"));
    const r = await routes.assignBillOfLading(post({ billOfLading: "BL-1", transopEmails: ["tc@example.com", "jane@example.com"] }));
    assert.deepEqual(r.body.added, ["tc@example.com", "jane@example.com"]);
    assert.equal(db.units.get("U-1").blAssignments["tc@example.com"].status, "PENDING");
    const again = await routes.assignBillOfLading(post({ billOfLading: "BL-1", transopEmails: ["jane@example.com"] }));
    assert.deepEqual(again.body.added, []);
    assert.equal(db.units.get("U-1").blAssignmentsVersion, 2, "nothing written the second time");
  });

  test("refuses someone who isn't a Transportation Coordinator, another BCO's BL, and non-BCOs", async () => {
    const { routes } = setup();
    assert.equal((await routes.assignBillOfLading(post({ billOfLading: "BL-1", transopEmails: ["to@example.com"] }))).statusCode, 400);
    assert.equal((await routes.assignBillOfLading(post({ billOfLading: "BL-1", transopEmails: ["ghost@example.com"] }))).statusCode, 400);
    assert.equal((await routes.assignBillOfLading(post({ billOfLading: "BL-1", transopEmails: [] }))).statusCode, 400);
    assert.equal((await routes.assignBillOfLading(post({ billOfLading: "BL-X", transopEmails: ["tc@example.com"] }))).statusCode, 403);
    assert.equal((await routes.assignBillOfLading(post({ billOfLading: "BL-NONE", transopEmails: ["tc@example.com"] }))).statusCode, 404);
    const { routes: asTc } = setup(TC);
    assert.equal((await asTc.assignBillOfLading(post({ billOfLading: "BL-1", transopEmails: ["jane@example.com"] }))).statusCode, 403);
  });

  test("a change made at the same time as another fails instead of overwriting it", async () => {
    const { db, routes } = setup();
    await routes.assignBillOfLading(post({ billOfLading: "BL-1", transopEmails: ["tc@example.com"] }));
    // Someone else's write lands on one unit between our read and our write.
    const realSend = db.send.bind(db);
    db.send = async (cmd) => {
      if (cmd.constructor.name === "TransactWriteCommand") db.units.get("U-2").blAssignmentsVersion = 7;
      return realSend(cmd);
    };
    const r = await routes.assignBillOfLading(post({ billOfLading: "BL-1", transopEmails: ["jane@example.com"] }));
    assert.equal(r.statusCode, 409);
    assert.equal(db.units.get("U-1").blAssignments["jane@example.com"], undefined);
  });
});

describe("removeBillOfLadingAssignment (BCO)", () => {
  test("takes the TC off every unit of the BL", async () => {
    const { db, routes } = setup();
    await routes.assignBillOfLading(post({ billOfLading: "BL-1", transopEmails: ["tc@example.com", "jane@example.com"] }));
    const r = await routes.removeBillOfLadingAssignment(post({ billOfLading: "BL-1", transopEmail: "tc@example.com" }));
    assert.equal(r.statusCode, 200);
    assert.deepEqual(r.body.assignments.map((a) => a.email), ["jane@example.com"]);
    assert.equal(db.units.get("U-3").blAssignments["tc@example.com"], undefined);
    assert.equal((await routes.removeBillOfLadingAssignment(post({ billOfLading: "BL-1", transopEmail: "tc@example.com" }))).statusCode, 404);
  });
});

describe("respondBillOfLadingAssignment (TC)", () => {
  test("the TC accepts or declines the whole BL once", async () => {
    const { db, routes } = setup();
    await routes.assignBillOfLading(post({ billOfLading: "BL-1", transopEmails: ["tc@example.com", "jane@example.com"] }));
    const { routes: tc } = setup(TC, db);
    const r = await tc.respondBillOfLadingAssignment(post({ billOfLading: "BL-1", decision: "ACCEPT" }));
    assert.equal(r.statusCode, 200, JSON.stringify(r.body));
    for (const id of ["U-1", "U-2", "U-3"]) assert.equal(db.units.get(id).blAssignments["tc@example.com"].status, "ACCEPTED");
    assert.equal(db.units.get("U-1").blAssignments["jane@example.com"].status, "PENDING", "the other TC is untouched");
    assert.equal((await tc.respondBillOfLadingAssignment(post({ billOfLading: "BL-1", decision: "maybe" }))).statusCode, 400);
    const { routes: stranger } = setup({ ...TC, email: "nobody@example.com" }, db);
    assert.equal((await stranger.respondBillOfLadingAssignment(post({ billOfLading: "BL-1", decision: "ACCEPT" }))).statusCode, 404);
  });
});

describe("listBillsOfLading", () => {
  test("the BCO sees each of their BLs with its units, holds, terminal and every assigned TC", async () => {
    const { routes } = setup();
    await routes.assignBillOfLading(post({ billOfLading: "BL-1", transopEmails: ["tc@example.com"] }));
    const r = await routes.listBillsOfLading(get());
    assert.equal(r.statusCode, 200);
    const bl = r.body.items.find((i) => i.billOfLading === "BL-1");
    assert.deepEqual(bl.units.map((u) => [u.cargoUnitID, u.containerStatus, u.holds]), [
      ["U-1", "Released", []],
      ["U-2", "Released", ["customs"]],
      ["U-3", "On-Ship", []],
    ]);
    assert.deepEqual(bl.terminals, [{ terminalId: "NHMT", name: "North Harbor Marine Terminal" }]);
    assert.equal(bl.arrivalDate, "2026-12-14");
    assert.deepEqual(bl.assignments.map((a) => [a.email, a.status]), [["tc@example.com", "PENDING"]]);
    assert.deepEqual(r.body.items.find((i) => i.billOfLading === "BL-X").units.map((u) => u.cargoUnitID), ["X-1"], "only the BCO's own units");
    assert.equal(bl.units[0].reservation, null);
  });

  test("a unit on a reservation carries its code, status and time", async () => {
    const { db, routes } = setup();
    db.units.get("U-1").reservationId = "R1";
    db.reservations = new Map([["R1", { reservationId: "R1", confirmationCode: "PCIS-AAAA-0001", status: "CONFIRMED", startAt: "2026-12-15T14:00:00.000Z" }]]);
    const bl = (await routes.listBillsOfLading(get())).body.items.find((i) => i.billOfLading === "BL-1");
    assert.equal(bl.units[0].reservation.confirmationCode, "PCIS-AAAA-0001");
    assert.equal(bl.units[0].reservation.status, "CONFIRMED");
  });

  test("a TC sees only the BLs assigned to them, with only their own assignment", async () => {
    const { db, routes } = setup();
    await routes.assignBillOfLading(post({ billOfLading: "BL-1", transopEmails: ["tc@example.com", "jane@example.com"] }));
    const { routes: tc } = setup(TC, db);
    const r = await tc.listBillsOfLading(get());
    assert.deepEqual(r.body.items.map((i) => i.billOfLading), ["BL-1"]);
    assert.deepEqual(r.body.items[0].assignments.map((a) => a.email), ["tc@example.com"]);
  });

  test("a TC sees that a unit is reserved by another TC, but not who or which reservation", async () => {
    const { db, routes } = setup();
    await routes.assignBillOfLading(post({ billOfLading: "BL-1", transopEmails: ["tc@example.com", "jane@example.com"] }));
    Object.assign(db.units.get("U-1"), { reservationId: "R1", transopEmail: "jane@example.com", transopName: "Jane Doe", reservationStatus: "Pending Pick Up" });
    Object.assign(db.units.get("U-2"), { reservationId: "R2", transopEmail: "tc@example.com", reservationStatus: "Pending Reservation Approval" });
    db.reservations = new Map([
      ["R1", { reservationId: "R1", confirmationCode: "PCIS-JANE-0001", status: "CONFIRMED", requestingUserEmail: "jane@example.com" }],
      ["R2", { reservationId: "R2", confirmationCode: "PCIS-TESS-0002", status: "REQUESTED", requestingUserEmail: "tc@example.com" }],
    ]);
    const { routes: tc } = setup(TC, db);
    const units = (await tc.listBillsOfLading(get())).body.items[0].units;
    const [u1, u2] = units;
    assert.equal(u1.reservedByOther, true);
    assert.equal(u1.reservation, null);
    assert.equal(u1.transopEmail, null);
    assert.equal(u2.reservedByOther, false);
    assert.equal(u2.reservation.confirmationCode, "PCIS-TESS-0002");
    // The BCO still sees both.
    const bcoUnits = (await routes.listBillsOfLading(get())).body.items.find((i) => i.billOfLading === "BL-1").units;
    assert.equal(bcoUnits[0].reservation.confirmationCode, "PCIS-JANE-0001");
  });

  test("a TC taken off a BL still sees the units they reserved", async () => {
    const { db } = setup();
    Object.assign(db.units.get("U-3"), { transopEmail: "tc@example.com", reservationStatus: "Pending Pick Up" });
    const { routes: tc } = setup(TC, db);
    const items = (await tc.listBillsOfLading(get())).body.items;
    assert.deepEqual(items.map((i) => [i.billOfLading, i.units.map((u) => u.cargoUnitID), i.assignments.length]), [["BL-1", ["U-3"], 0]]);
  });

  test("other roles get 403", async () => {
    const { routes } = setup({ email: "to@example.com", "custom:role": "Terminal Operator" });
    assert.equal((await routes.listBillsOfLading(get())).statusCode, 403);
  });
});

test("currentAssignments takes the newest map", () => {
  const { version, map } = currentAssignments([
    { blAssignmentsVersion: 1, blAssignments: { a: { status: "PENDING" } } },
    { blAssignmentsVersion: 3, blAssignments: { a: { status: "ACCEPTED" }, b: { status: "PENDING" } } },
    {},
  ]);
  assert.equal(version, 3);
  assert.deepEqual(Object.keys(map), ["a", "b"]);
});
