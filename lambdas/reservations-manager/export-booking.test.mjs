import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { createExportBookingRoutes } from "./export-booking.mjs";

const NOW = new Date("2026-12-16T15:00:00Z");
const BCO = { email: "bco@example.com", "custom:role": "Beneficiary Cargo Owner", given_name: "Harry", family_name: "Williams" };
const TC = { email: "tc@example.com", "custom:role": "Third Party Logistics Provider", given_name: "Robert", family_name: "Brown" };
const TO = { email: "to@example.com", "custom:role": "Terminal Operator", "custom:terminalId": "NHMT" };
const PEOPLE = {
  "tc@example.com": { name: "Robert Brown", role: "Third Party Logistics Provider" },
  "jane@example.com": { name: "Jane Doe", role: "Trucking Operator" },
  "to@example.com": { name: "John Smith", role: "Terminal Operator" },
};

const keyOf = (k) => `${k.terminalId}|${k.bookingNumber}`;

// In-memory ExportBookings and BerthConfig with just the expressions export-booking.mjs uses.
class FakeDb {
  constructor() {
    this.bookings = new Map();
    this.berth = new Map([["NHMT", { terminalId: "NHMT", terminalName: "North Harbor Marine Terminal" }]]);
  }
  put(b) {
    this.bookings.set(keyOf(b), structuredClone(b));
  }
  get(terminalId, bookingNumber) {
    return this.bookings.get(keyOf({ terminalId, bookingNumber }));
  }
  conditionHolds(item, expr, values) {
    return expr.split(" AND ").every((part) => {
      let m;
      if ((m = part.match(/^attribute_not_exists\((\w+)\)$/))) return item?.[m[1]] === undefined;
      if ((m = part.match(/^(\w+) = (:\w+)$/))) return item?.[m[1]] === values[m[2]];
      throw new Error(`FakeDb can't read ${part}`);
    });
  }
  async send(cmd) {
    const { input } = cmd;
    switch (cmd.constructor.name) {
      case "GetCommand":
        if (input.TableName === "BerthConfig") return { Item: this.berth.get(input.Key.terminalId) };
        return { Item: structuredClone(this.bookings.get(keyOf(input.Key))) };
      case "QueryCommand":
        return { Items: structuredClone([...this.bookings.values()].filter((b) => b.terminalId === input.ExpressionAttributeValues[":t"])) };
      case "ScanCommand": {
        const items = [...this.bookings.values()].filter((b) =>
          input.FilterExpression === "bcoEmail = :me"
            ? b.bcoEmail === input.ExpressionAttributeValues[":me"]
            : Boolean(b.assignments?.[input.ExpressionAttributeNames["#me"]])
        );
        return { Items: structuredClone(items) };
      }
      case "UpdateCommand": {
        const item = this.bookings.get(keyOf(input.Key));
        if (!this.conditionHolds(item, input.ConditionExpression, input.ExpressionAttributeValues)) {
          const err = new Error("failed");
          err.name = "ConditionalCheckFailedException";
          throw err;
        }
        const v = input.ExpressionAttributeValues;
        Object.assign(item, { assignments: structuredClone(v[":m"]), assignmentsVersion: v[":v"], updatedAt: v[":now"] });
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

// BK-1: bco@'s booking at NHMT with two cargo units. BK-2: another BCO's. BK-3: bco@'s, cancelled by the line.
function setup(claims = BCO, db = new FakeDb()) {
  if (db.bookings.size === 0) {
    const base = { terminalId: "NHMT", bcoEmail: "bco@example.com", bcoName: "Harry Williams", shippingLine: "HYUNDAI", vesselName: "ULSAN EXPRESS" };
    db.put({
      ...base,
      bookingNumber: "BK-1",
      outboundVoyageNumber: "038W",
      beginReceiveDate: "2026-12-20T07:00:00",
      lineItems: [{ type: "Ro-Ro", quantity: "2" }],
      cargoUnits: [
        { cargoUnitID: "EXP-2", cargoType: "Ro-Ro", weight: 12000, weightUnit: "kg" },
        { cargoUnitID: "EXP-1", cargoType: "Ro-Ro", weight: 9000, weightUnit: "kg" },
      ],
    });
    db.put({ ...base, bookingNumber: "BK-2", bcoEmail: "someone@example.com", cargoUnits: [] });
    db.put({ ...base, bookingNumber: "BK-3", canceledDate: "2026-12-15T10:00:00", cargoUnits: [] });
  }
  const routes = createExportBookingRoutes({
    db,
    response,
    verify: async () => claims,
    now: () => NOW,
    lookupUser: async (email) => PEOPLE[email] ?? null,
  });
  return { db, routes };
}

describe("listExportBookings", () => {
  test("a BCO lists only their own bookings, with units sorted and line items as numbers", async () => {
    const { routes } = setup();
    const res = await routes.listExportBookings(get());
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body.items.map((b) => b.bookingNumber), ["BK-1", "BK-3"]);
    const bk1 = res.body.items[0];
    assert.equal(bk1.terminalName, "North Harbor Marine Terminal");
    assert.deepEqual(bk1.cargoUnits.map((u) => u.cargoUnitID), ["EXP-1", "EXP-2"]);
    assert.deepEqual(bk1.lineItems, [{ type: "Ro-Ro", quantity: 2 }]);
  });

  test("a TC lists only bookings assigned to them and sees only their own assignment", async () => {
    const { db } = setup();
    await setup(BCO, db).routes.assignExportBooking(post({ terminalId: "NHMT", bookingNumber: "BK-1", transopEmails: ["tc@example.com", "jane@example.com"] }));
    const res = await setup(TC, db).routes.listExportBookings(get());
    assert.deepEqual(res.body.items.map((b) => b.bookingNumber), ["BK-1"]);
    assert.deepEqual(res.body.items[0].assignments.map((a) => a.email), ["tc@example.com"]);
  });

  test("a Terminal Operator lists every booking at their terminals, with all assignments", async () => {
    const { db } = setup();
    db.put({ terminalId: "SHMT", bookingNumber: "BK-9", bcoEmail: "bco@example.com" });
    await setup(BCO, db).routes.assignExportBooking(post({ terminalId: "NHMT", bookingNumber: "BK-1", transopEmails: ["tc@example.com"] }));
    const res = await setup(TO, db).routes.listExportBookings(get());
    assert.deepEqual(res.body.items.map((b) => b.bookingNumber), ["BK-1", "BK-2", "BK-3"]);
    assert.equal(res.body.items[0].assignments.length, 1);
  });

  test("drop-offs: the BCO and the TO see all; a TC sees their own, and other TCs' open ones only as taken units", async () => {
    const { db } = setup();
    const bk1 = [...db.bookings.values()].find((b) => b.bookingNumber === "BK-1");
    bk1.assignments = { "tc@example.com": { email: "tc@example.com", status: "ACCEPTED" } };
    bk1.dropOffs = [
      { reservationId: "D2", confirmationCode: "PCIS-BBBB-2222", status: "CONFIRMED", transopEmail: "jane@example.com", startAt: "2026-12-22T14:00:00.000Z", durationMins: "90", cargoUnitIDs: ["EXP-2"] },
      { reservationId: "D1", confirmationCode: "PCIS-AAAA-1111", status: "REQUESTED", transopEmail: "TC@example.com", startAt: "2026-12-21T14:00:00.000Z", durationMins: 60, cargoUnitIDs: ["EXP-1"], changeRequest: { startAt: "2026-12-23T14:00:00.000Z", note: "Later" } },
    ];
    const asBco = (await setup(BCO, db).routes.listExportBookings(get())).body.items[0];
    assert.deepEqual(asBco.dropOffs.map((d) => d.reservationId), ["D1", "D2"]);
    assert.equal(asBco.dropOffs[1].durationMins, 90);
    assert.deepEqual(asBco.dropOffs[0].changeRequest, { startAt: "2026-12-23T14:00:00.000Z", note: "Later", requestedAt: null });
    assert.equal(asBco.cargoUnits[0].reservedByOther, undefined);
    const asTo = (await setup(TO, db).routes.listExportBookings(get())).body.items[0];
    assert.equal(asTo.dropOffs.length, 2);
    const asTc = (await setup(TC, db).routes.listExportBookings(get())).body.items[0];
    assert.deepEqual(asTc.dropOffs.map((d) => d.reservationId), ["D1"]);
    assert.deepEqual(asTc.cargoUnits.map((u) => [u.cargoUnitID, u.reservedByOther]), [["EXP-1", false], ["EXP-2", true]]);
  });

  test("other roles are refused", async () => {
    const { routes } = setup({ email: "va@example.com", "custom:role": "Vessel Agent" });
    assert.equal((await routes.listExportBookings(get())).statusCode, 403);
  });
});

describe("assignExportBooking", () => {
  test("adds Transportation Coordinators as PENDING", async () => {
    const { db, routes } = setup();
    const res = await routes.assignExportBooking(post({ terminalId: "NHMT", bookingNumber: "BK-1", transopEmails: ["TC@example.com", "jane@example.com"] }));
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body.added, ["tc@example.com", "jane@example.com"]);
    const saved = db.get("NHMT", "BK-1");
    assert.equal(saved.assignmentsVersion, 1);
    assert.equal(saved.assignments["tc@example.com"].status, "PENDING");
    assert.equal(saved.assignments["tc@example.com"].name, "Robert Brown");
    assert.equal(saved.assignments["tc@example.com"].assignedBy, "bco@example.com");
  });

  test("refuses someone who isn't a Transportation Coordinator", async () => {
    const { routes } = setup();
    const res = await routes.assignExportBooking(post({ terminalId: "NHMT", bookingNumber: "BK-1", transopEmails: ["to@example.com"] }));
    assert.equal(res.statusCode, 400);
  });

  test("another BCO's booking is not found, and a TC can't assign", async () => {
    assert.equal((await setup().routes.assignExportBooking(post({ terminalId: "NHMT", bookingNumber: "BK-2", transopEmails: ["tc@example.com"] }))).statusCode, 404);
    assert.equal((await setup(TC).routes.assignExportBooking(post({ terminalId: "NHMT", bookingNumber: "BK-1", transopEmails: ["tc@example.com"] }))).statusCode, 403);
  });

  test("a booking cancelled by the shipping line can't be assigned", async () => {
    const res = await setup().routes.assignExportBooking(post({ terminalId: "NHMT", bookingNumber: "BK-3", transopEmails: ["tc@example.com"] }));
    assert.equal(res.statusCode, 409);
  });

  test("needs a terminal, a booking number and at least one TC", async () => {
    const { routes } = setup();
    assert.equal((await routes.assignExportBooking(post({ bookingNumber: "BK-1", transopEmails: ["tc@example.com"] }))).statusCode, 400);
    assert.equal((await routes.assignExportBooking(post({ terminalId: "NHMT", bookingNumber: "BK-1", transopEmails: [] }))).statusCode, 400);
  });

  test("a TC who declined can be asked again; one already pending is left as is", async () => {
    const { db } = setup();
    await setup(BCO, db).routes.assignExportBooking(post({ terminalId: "NHMT", bookingNumber: "BK-1", transopEmails: ["tc@example.com"] }));
    await setup(TC, db).routes.respondExportBookingAssignment(post({ terminalId: "NHMT", bookingNumber: "BK-1", decision: "DECLINE" }));
    const again = await setup(BCO, db).routes.assignExportBooking(post({ terminalId: "NHMT", bookingNumber: "BK-1", transopEmails: ["tc@example.com"] }));
    assert.deepEqual(again.body.added, ["tc@example.com"]);
    assert.equal(db.get("NHMT", "BK-1").assignments["tc@example.com"].status, "PENDING");
    const noop = await setup(BCO, db).routes.assignExportBooking(post({ terminalId: "NHMT", bookingNumber: "BK-1", transopEmails: ["tc@example.com"] }));
    assert.deepEqual(noop.body.added, []);
  });

  test("a change made meanwhile by someone else gives 409 and saves nothing", async () => {
    const { db, routes } = setup();
    const realSend = db.send.bind(db);
    let bumped = false;
    db.send = async (cmd) => {
      if (cmd.constructor.name === "UpdateCommand" && !bumped) {
        bumped = true;
        db.get("NHMT", "BK-1").assignmentsVersion = 7;
      }
      return realSend(cmd);
    };
    const res = await routes.assignExportBooking(post({ terminalId: "NHMT", bookingNumber: "BK-1", transopEmails: ["tc@example.com"] }));
    assert.equal(res.statusCode, 409);
    assert.equal(db.get("NHMT", "BK-1").assignments, undefined);
  });
});

describe("removeExportBookingAssignment", () => {
  test("takes a TC off the booking", async () => {
    const { db } = setup();
    await setup(BCO, db).routes.assignExportBooking(post({ terminalId: "NHMT", bookingNumber: "BK-1", transopEmails: ["tc@example.com", "jane@example.com"] }));
    const res = await setup(BCO, db).routes.removeExportBookingAssignment(post({ terminalId: "NHMT", bookingNumber: "BK-1", transopEmail: "tc@example.com" }));
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body.assignments.map((a) => a.email), ["jane@example.com"]);
    assert.equal((await setup(BCO, db).routes.removeExportBookingAssignment(post({ terminalId: "NHMT", bookingNumber: "BK-1", transopEmail: "tc@example.com" }))).statusCode, 404);
  });
});

describe("respondExportBookingAssignment", () => {
  test("the TC accepts once; answering the same again changes nothing", async () => {
    const { db } = setup();
    await setup(BCO, db).routes.assignExportBooking(post({ terminalId: "NHMT", bookingNumber: "BK-1", transopEmails: ["tc@example.com"] }));
    const tc = setup(TC, db).routes;
    const res = await tc.respondExportBookingAssignment(post({ terminalId: "NHMT", bookingNumber: "BK-1", decision: "accept" }));
    assert.equal(res.statusCode, 200);
    const saved = db.get("NHMT", "BK-1");
    assert.equal(saved.assignments["tc@example.com"].status, "ACCEPTED");
    assert.equal(saved.assignments["tc@example.com"].respondedAt, NOW.toISOString());
    const version = saved.assignmentsVersion;
    await tc.respondExportBookingAssignment(post({ terminalId: "NHMT", bookingNumber: "BK-1", decision: "ACCEPT" }));
    assert.equal(db.get("NHMT", "BK-1").assignmentsVersion, version);
  });

  test("a TC who isn't assigned gets 404; a bad decision gets 400; a BCO can't answer", async () => {
    const { db } = setup();
    assert.equal((await setup(TC, db).routes.respondExportBookingAssignment(post({ terminalId: "NHMT", bookingNumber: "BK-1", decision: "ACCEPT" }))).statusCode, 404);
    assert.equal((await setup(TC, db).routes.respondExportBookingAssignment(post({ terminalId: "NHMT", bookingNumber: "BK-1", decision: "MAYBE" }))).statusCode, 400);
    assert.equal((await setup(BCO, db).routes.respondExportBookingAssignment(post({ terminalId: "NHMT", bookingNumber: "BK-1", decision: "ACCEPT" }))).statusCode, 403);
  });
});
