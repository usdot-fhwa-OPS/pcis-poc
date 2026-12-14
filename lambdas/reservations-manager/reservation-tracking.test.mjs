import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { createReservationTrackingRoutes, cognitoUserLookup, NOT_FOUND, terminalNote } from "./reservation-tracking.mjs";

const response = (statusCode, body) => ({ statusCode, body });

const RESERVATION = {
  reservationId: "r1",
  confirmationCode: "PCIS-AB12-CD34",
  terminalId: "NHMT",
  status: "CONFIRMED",
  modifiedByTerminal: true,
  startAt: "2026-11-20T14:00:00.000Z",
  endAt: "2026-11-20T15:30:00.000Z",
  preferredStartAt: "2026-11-20T13:00:00.000Z",
  requestingUserEmail: "tc@example.com",
  requestingUserName: "Robert Brown",
  executingUserEmail: "tc@example.com",
  twicEscortRequired: true,
  confirmedBy: "to@example.com",
  updatedAt: "2026-11-19T16:00:00.000Z",
};
const MOVES = [
  { moveId: "m2", reservationId: "r1", cargoUnitID: "MSCU-2", bookingNumber: "BKG-5501", equipmentType: "Crane", sequence: 2, gangName: "GANG A", gangId: "g-a" },
  { moveId: "m1", reservationId: "r1", cargoUnitID: "HLCU-1", equipmentType: "Forklift", sequence: 1, gangName: "GANG F", gangId: "g-f" },
];
const EVENTS = [
  { eventId: "e2", reservationId: "r1", type: "MODIFIED", actorEmail: "to@example.com", createdAt: "2026-11-19T16:00:00.000Z", data: { status: "CONFIRMED", before: {}, after: {}, gangs: [] } },
  { eventId: "e1", reservationId: "r1", type: "CREATED", actorEmail: "tc@example.com", createdAt: "2026-11-19T15:00:00.000Z", data: { status: "REQUESTED" } },
];
const CARGO = {
  "HLCU-1": {
    cargoUnitID: "HLCU-1", billOfLading: "BL-777", bcoName: "Dave Park", bcoEmail: "bco@example.com", transopName: "Jessica Taylor",
    transopEmail: "tc@example.com", voyageVesselName: "MV Pacific Star", vesselID: "1001", origin: "Oakland", destination: "Norfolk",
    weight: 4800, weightUnit: "lbs", hazmatClass: "3", unNumber: "UN1993", containerStatus: "On-Dock", yardBlock: "4-A",
    arrivalDate: "11/16/2026", reservationStatus: "Pending Pick Up", holds: { customs: true }, carrierScac: "MSCU",
  },
  "MSCU-2": { cargoUnitID: "MSCU-2", billOfLading: "BL-888", vesselID: "1002", containerStatus: "On-Ship" },
};
const BERTH_CONFIG = {
  NHMT: { terminalId: "NHMT", terminalName: "North Harbor Marine Terminal", address: "100 Example Pier Rd, Anytown, VA 00000", timezone: "America/New_York", terminalEmail: "ops@example.com", overtimeRatePerHour: "250" },
};
const PEOPLE = {
  "to@example.com": { name: "Carlos Martinez", role: "Terminal Operator" },
  "tc@example.com": { name: "Robert Brown", role: "Trucking Operator" },
};

// Answers the GSI queries and the CargoUnits and BerthConfig GetItems the route makes, and records every call.
function fakeDb({ reservations = [RESERVATION], moves = MOVES, events = EVENTS, cargo = CARGO, berthConfig = BERTH_CONFIG } = {}) {
  const calls = [];
  return {
    calls,
    async send(cmd) {
      const { input } = cmd;
      calls.push({ name: cmd.constructor.name, table: input.TableName, index: input.IndexName });
      if (cmd.constructor.name === "GetCommand") {
        return { Item: input.TableName === "BerthConfig" ? berthConfig[input.Key.terminalId] : cargo[input.Key.cargoUnitID] };
      }
      const v = input.ExpressionAttributeValues;
      if (input.TableName === "Reservations") return { Items: reservations.filter((r) => r.confirmationCode === v[":c"]) };
      if (input.TableName === "ReservationMoves") return { Items: moves.filter((m) => m.reservationId === v[":r"]) };
      if (input.TableName === "ReservationEvents") return { Items: events.filter((e) => e.reservationId === v[":r"]) };
      throw new Error(`unexpected ${input.TableName}`);
    },
  };
}

const lookupUser = async (email) => PEOPLE[email] || {};

const track = (db, body, lookup = lookupUser) =>
  createReservationTrackingRoutes({ db, response, lookupUser: lookup }).trackReservation({
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

describe("POST /public/track", () => {
  test("the right code and a cargo unit ID return the guest view from the G-2 mockup", async () => {
    const res = await track(fakeDb(), { code: "PCIS-AB12-CD34", factor: "HLCU-1" });
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body, {
      confirmationCode: "PCIS-AB12-CD34",
      status: "CONFIRMED",
      modifiedByTerminal: true,
      updatedAt: "2026-11-19T16:00:00.000Z",
      terminal: { id: "NHMT", name: "North Harbor Marine Terminal", address: "100 Example Pier Rd, Anytown, VA 00000", timezone: "America/New_York" },
      window: { start: "2026-11-20T14:00:00.000Z", end: "2026-11-20T15:30:00.000Z" },
      requestedStartAt: "2026-11-20T13:00:00.000Z",
      denialReason: null,
      terminalNote: null,
      twicEscortRequired: true,
      driver: { name: "Robert Brown" },
      equipment: ["Forklift", "Crane"],
      cargoUnits: [
        {
          cargoUnitID: "HLCU-1", quantity: 1, description: null, equipmentType: "Forklift", vessel: "MV Pacific Star", origin: "Oakland", destination: "Norfolk",
          weight: 4800, weightUnit: "lbs", hazmatClass: "3", unNumber: "UN1993", containerStatus: "On-Dock", location: "4-A",
          arrivalDate: "11/16/2026", pickupStatus: "Pending Pick Up", bcoName: "Dave Park", transportationCoordinatorName: "Jessica Taylor",
        },
        {
          cargoUnitID: "MSCU-2", quantity: 1, description: null, equipmentType: "Crane", vessel: "1002", origin: null, destination: null,
          weight: null, weightUnit: null, hazmatClass: null, unNumber: null, containerStatus: "On-Ship", location: null,
          arrivalDate: null, pickupStatus: null, bcoName: null, transportationCoordinatorName: null,
        },
      ],
      matchedCargoUnitIDs: ["HLCU-1"],
      history: [
        { type: "CREATED", status: "REQUESTED", at: "2026-11-19T15:00:00.000Z", actor: { name: "Robert Brown", role: "Trucking Operator" } },
        { type: "MODIFIED", status: "CONFIRMED", at: "2026-11-19T16:00:00.000Z", actor: { name: "Carlos Martinez", role: "Terminal Operator" } },
      ],
      matchedCargoUnitIDs: ["HLCU-1"],
    });
  });

  test("a bill of lading number works as the factor, ignoring case and spaces", async () => {
    const res = await track(fakeDb(), { code: " pcis-ab12-cd34 ", factor: " bl-888 " });
    assert.equal(res.statusCode, 200);
    // Names the unit the BL belongs to, without echoing the BL number.
    assert.deepEqual(res.body.matchedCargoUnitIDs, ["MSCU-2"]);
    assert.ok(!JSON.stringify(res.body).includes("BL-"));
  });

  test("an export booking number on a move works as the factor", async () => {
    const res = await track(fakeDb(), { code: "PCIS-AB12-CD34", factor: "bkg-5501" });
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body.matchedCargoUnitIDs, ["MSCU-2"]);
  });

  test("wrong code, wrong factor, both, or missing input give an identical not-found", async () => {
    const bodies = [
      { code: "PCIS-ZZZZ-ZZZZ", factor: "HLCU-1" },
      { code: "PCIS-AB12-CD34", factor: "NOPE-9" },
      { code: "PCIS-ZZZZ-ZZZZ", factor: "NOPE-9" },
      { code: "PCIS-AB12-CD34" },
      { factor: "HLCU-1" },
      { code: "not a code", factor: "HLCU-1" },
      { code: "PCIS-AB12-CD34", factor: "X".repeat(101) },
      "{not json",
      "[]",
    ];
    for (const body of bodies) {
      const res = await track(fakeDb(), body);
      assert.deepEqual(res, { statusCode: 404, body: NOT_FOUND }, JSON.stringify(body));
    }
  });

  test("never returns emails, BL or booking numbers, gangs, holds, or internal IDs", async () => {
    const res = await track(fakeDb(), { code: "PCIS-AB12-CD34", factor: "HLCU-1" });
    const text = JSON.stringify(res.body);
    for (const leak of ["@", "BL-", "BKG-", "GANG", "g-a", "customs", "MSCU\"", "reservationId", "\"r1\"", "moveId", "eventId", "250"]) {
      assert.ok(!text.includes(leak), `leaked ${leak}`);
    }
  });

  test("an unconfirmed reservation shows no time window but keeps the requested start", async () => {
    const db = fakeDb({ reservations: [{ ...RESERVATION, status: "REQUESTED", modifiedByTerminal: undefined, twicEscortRequired: undefined }] });
    const res = await track(db, { code: "PCIS-AB12-CD34", factor: "HLCU-1" });
    assert.equal(res.body.window, null);
    assert.equal(res.body.requestedStartAt, "2026-11-20T13:00:00.000Z");
    assert.equal(res.body.modifiedByTerminal, false);
    assert.equal(res.body.twicEscortRequired, null);
  });

  test("a 'Describe units' visit is found by its BL and shows the quantity and description, with no unit ID", async () => {
    const moves = [{ moveId: "d1", reservationId: "r1", billOfLading: "BL-900", quantity: 3, description: "any 3 crates", equipmentType: "Forklift", sequence: 1 }];
    const res = await track(fakeDb({ moves }), { code: "PCIS-AB12-CD34", factor: "bl-900" });
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body.matchedCargoUnitIDs, []);
    assert.equal(res.body.cargoUnits.length, 1);
    assert.equal(res.body.cargoUnits[0].cargoUnitID, null);
    assert.equal(res.body.cargoUnits[0].quantity, 3);
    assert.equal(res.body.cargoUnits[0].description, "any 3 crates");
    assert.equal(JSON.stringify(res.body).includes("BL-900"), false, "the BL itself never leaves the route");
  });

  test("a denied request shows the terminal's reason; other statuses show none", async () => {
    const denied = { ...RESERVATION, status: "DENIED", deniedReason: "Not enough information about the units" };
    let res = await track(fakeDb({ reservations: [denied] }), { code: "PCIS-AB12-CD34", factor: "HLCU-1" });
    assert.equal(res.body.denialReason, "Not enough information about the units");
    const events = [{ eventId: "e9", reservationId: "r1", type: "DENIED", actorEmail: "to@example.com", createdAt: "2026-11-19T17:00:00.000Z", data: { status: "DENIED", reason: "From the event" } }];
    res = await track(fakeDb({ reservations: [{ ...RESERVATION, status: "DENIED" }], events }), { code: "PCIS-AB12-CD34", factor: "HLCU-1" });
    assert.equal(res.body.denialReason, "From the event", "older denials read the reason from the DENIED event");
    res = await track(fakeDb({ reservations: [{ ...RESERVATION, deniedReason: "stale" }] }), { code: "PCIS-AB12-CD34", factor: "HLCU-1" });
    assert.equal(res.body.denialReason, null);
  });

  test("the visit's equipment list comes from the reservation when the terminal set it", async () => {
    const res = await track(fakeDb({ reservations: [{ ...RESERVATION, equipmentTypes: ["Forklift", "Heavy-Lift Crane"] }] }), { code: "PCIS-AB12-CD34", factor: "HLCU-1" });
    assert.deepEqual(res.body.equipment, ["Forklift", "Heavy-Lift Crane"]);
  });

  test("a confirmed visit shows its window even without confirmedAt", async () => {
    const res = await track(fakeDb({ reservations: [{ ...RESERVATION, status: "CONFIRMED" }] }), { code: "PCIS-AB12-CD34", factor: "HLCU-1" });
    assert.deepEqual(res.body.window, { start: RESERVATION.startAt, end: RESERVATION.endAt });
  });

  test("the confirmed window stays visible after confirmation: in progress, late, changed, cancelled or finished", async () => {
    for (const status of ["IN_PROGRESS", "LATE", "COMPLETED", "NO_SHOW", "CHANGE_REQUESTED", "CANCELLED"]) {
      const db = fakeDb({ reservations: [{ ...RESERVATION, status, confirmedAt: "2026-11-19T16:00:00.000Z" }] });
      const res = await track(db, { code: "PCIS-AB12-CD34", factor: "HLCU-1" });
      assert.deepEqual(res.body.window, { start: "2026-11-20T14:00:00.000Z", end: "2026-11-20T15:30:00.000Z" }, status);
    }
  });

  test("no window for a visit the terminal never confirmed: requested, denied, or cancelled while requested", async () => {
    for (const status of ["REQUESTED", "DENIED", "CANCELLED"]) {
      const db = fakeDb({ reservations: [{ ...RESERVATION, status }] });
      const res = await track(db, { code: "PCIS-AB12-CD34", factor: "HLCU-1" });
      assert.equal(res.body.window, null, status);
    }
  });

  test("matchedCargoUnitIDs names the unit the factor matched: its ID, its BL or its booking number", async () => {
    const cases = { "HLCU-1": ["HLCU-1"], "bl-777": ["HLCU-1"], "BL-888": ["MSCU-2"], "bkg-5501": ["MSCU-2"] };
    for (const [factor, expected] of Object.entries(cases)) {
      const res = await track(fakeDb(), { code: "PCIS-AB12-CD34", factor });
      assert.deepEqual(res.body.matchedCargoUnitIDs, expected, factor);
    }
  });

  test("a BL shared by several units on the visit matches all of them, in move order", async () => {
    const cargo = { ...CARGO, "MSCU-2": { ...CARGO["MSCU-2"], billOfLading: "BL-777" } };
    const res = await track(fakeDb({ cargo }), { code: "PCIS-AB12-CD34", factor: "BL-777" });
    assert.deepEqual(res.body.matchedCargoUnitIDs, ["HLCU-1", "MSCU-2"]);
  });

  test("a terminal with no BerthConfig record returns null name, address and time zone", async () => {
    const res = await track(fakeDb({ berthConfig: {} }), { code: "PCIS-AB12-CD34", factor: "HLCU-1" });
    assert.deepEqual(res.body.terminal, { id: "NHMT", name: null, address: null, timezone: null });
  });

  test("an actor the lookup can't find shows as null, and the lookup runs once per person", async () => {
    const seen = [];
    const lookup = async (email) => (seen.push(email), email === "to@example.com" ? {} : PEOPLE[email]);
    const events = [...EVENTS, { ...EVENTS[0], eventId: "e3", createdAt: "2026-11-19T17:00:00.000Z" }];
    const res = await track(fakeDb({ events }), { code: "PCIS-AB12-CD34", factor: "HLCU-1" }, lookup);
    assert.deepEqual(res.body.history[1].actor, { name: null, role: null });
    assert.deepEqual(seen.sort(), ["tc@example.com", "to@example.com"]);
  });

  test("looks up by the confirmation code index, never a table scan", async () => {
    const db = fakeDb();
    await track(db, { code: "PCIS-AB12-CD34", factor: "HLCU-1" });
    assert.ok(!db.calls.some((c) => c.name === "ScanCommand"));
    assert.deepEqual(db.calls[0], { name: "QueryCommand", table: "Reservations", index: "GSI_confirmationCode" });
  });

  test("a database error returns a generic 500 without internal details", async () => {
    const db = { async send() { throw new Error("AccessDeniedException: secret arn"); } };
    const original = console.error;
    console.error = () => {};
    try {
      const res = await track(db, { code: "PCIS-AB12-CD34", factor: "HLCU-1" });
      assert.equal(res.statusCode, 500);
      assert.ok(!JSON.stringify(res.body).includes("arn"));
    } finally {
      console.error = original;
    }
  });
});

describe("terminalNote", () => {
  const ev = (type, createdAt, data = {}) => ({ type, createdAt, data });

  test("a No Show or a terminal cancel shows the TO's note; a TC's cancel doesn't", () => {
    assert.deepEqual(terminalNote({ status: "NO_SHOW", outcomeNote: "No call", outcomeAt: "T1" }, []), { kind: "NO_SHOW", note: "No call", at: "T1" });
    assert.equal(terminalNote({ status: "NO_SHOW" }, []), null);
    assert.deepEqual(
      terminalNote({ status: "CANCELLED", cancelNote: "Crane down", cancelledByRole: "TERMINAL_OPERATOR", cancelledAt: "T2" }, []),
      { kind: "CANCELLED", note: "Crane down", at: "T2" }
    );
    assert.equal(terminalNote({ status: "CANCELLED", cancelNote: "Not needed", cancelledByRole: "TRANSPORTATION_COORDINATOR" }, []), null);
  });

  test("a reschedule note shows while that reschedule is the latest time change", () => {
    assert.deepEqual(terminalNote({ status: "CONFIRMED", rescheduleNote: "Coming at 3", rescheduledAt: "T3" }, []), {
      kind: "RESCHEDULED", note: "Coming at 3", at: "T3",
    });
    const rescheduled = ev("CHANGE_REQUESTED", "2026-12-01T10:00:00Z", { resolution: "RESCHEDULED", note: "Traffic" });
    assert.deepEqual(terminalNote({ status: "IN_PROGRESS" }, [rescheduled]), { kind: "RESCHEDULED", note: "Traffic", at: "2026-12-01T10:00:00Z" });
    assert.equal(terminalNote({ status: "CONFIRMED" }, [rescheduled, ev("CHANGE_ACCEPTED", "2026-12-01T11:00:00Z")]), null, "moved again since");
    assert.equal(terminalNote({ status: "CONFIRMED" }, [ev("CHANGE_REQUESTED", "2026-12-01T10:00:00Z", { pending: true, note: "TC's own note" })]), null);
    assert.equal(terminalNote({ status: "DENIED", rescheduleNote: "x" }, []), null);
  });
});

describe("cognitoUserLookup", () => {
  test("builds name and role from Cognito attributes, filtering by email", async () => {
    let sent;
    const client = {
      async send(cmd) {
        sent = cmd.input;
        return { Users: [{ Attributes: [{ Name: "given_name", Value: "Carlos" }, { Name: "family_name", Value: "Martinez" }, { Name: "custom:role", Value: "Terminal Operator" }, { Name: "email", Value: "to@example.com" }] }] };
      },
    };
    assert.deepEqual(await cognitoUserLookup(client)("to@example.com"), { name: "Carlos Martinez", role: "Terminal Operator" });
    assert.equal(sent.Filter, 'email = "to@example.com"');
  });

  test("refuses values that could break the filter, and swallows errors", async () => {
    const client = { async send() { throw new Error("boom"); } };
    const original = console.error;
    console.error = () => {};
    try {
      assert.deepEqual(await cognitoUserLookup(client)('x" or email ^= "'), {});
      assert.deepEqual(await cognitoUserLookup(client)("to@example.com"), {});
    } finally {
      console.error = original;
    }
  });
});
