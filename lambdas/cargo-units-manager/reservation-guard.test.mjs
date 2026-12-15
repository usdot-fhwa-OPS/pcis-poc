import { test } from "node:test";
import assert from "node:assert/strict";
import { reservationGuardMessage, takesUnitFromTc } from "./reservation-guard.mjs";

function fakeDb({ moves = [], reservations = [] } = {}) {
  return {
    async send(cmd) {
      const { input } = cmd;
      if (cmd.constructor.name === "QueryCommand") return { Items: moves.filter((m) => m.cargoUnitID === input.ExpressionAttributeValues[":c"]) };
      if (cmd.constructor.name === "GetCommand") return { Item: reservations.find((r) => r.reservationId === input.Key.reservationId) };
      throw new Error(`unexpected ${cmd.constructor.name}`);
    },
  };
}

const stored = { cargoUnitID: "CU-1", assignmentStatus: "ACCEPTED", transopEmail: "tc@example.com", reservationStatus: "Pending Reservation Approval" };
const unassign = { ...stored, assignmentStatus: "UNASSIGNED", reservationStatus: "unassigned", transopEmail: "" };
const db = (status) =>
  fakeDb({
    moves: [{ moveId: "M0", cargoUnitID: "CU-1", reservationId: "OLD" }, { moveId: "M1", cargoUnitID: "CU-1", reservationId: "R1" }],
    reservations: [{ reservationId: "OLD", status: "DENIED" }, { reservationId: "R1", confirmationCode: "PCIS-AAAA-BBBB", status }],
  });

test("takesUnitFromTc: unassign, back to pending, or another TC; not the same TC in another case, nor an unaccepted unit", () => {
  assert.equal(takesUnitFromTc(stored, unassign), true);
  assert.equal(takesUnitFromTc(stored, { ...stored, assignmentStatus: "PENDING" }), true);
  assert.equal(takesUnitFromTc(stored, { ...stored, transopEmail: "other@example.com" }), true);
  assert.equal(takesUnitFromTc(stored, { ...stored, transopEmail: "TC@Example.com", reservationStatus: "Pending Pick Up" }), false);
  assert.equal(takesUnitFromTc({ ...stored, assignmentStatus: "PENDING" }, unassign), false, "a TC declining a pending assignment");
});

test("blocks a BCO or TC from taking a unit off an active reservation, naming it", async () => {
  for (const status of ["REQUESTED", "CONFIRMED", "IN_PROGRESS", "LATE", "CHANGE_REQUESTED"]) {
    const message = await reservationGuardMessage(db(status), stored, unassign, { isTerminalOperator: false });
    assert.match(message, /^Cargo unit CU-1 is on reservation PCIS-AAAA-BBBB/, status);
  }
});

test("lets it through once the reservation is over, for Terminal Operators, and for saves that keep the TC", async () => {
  for (const status of ["DENIED", "CANCELLED", "COMPLETED", "NO_SHOW"]) {
    assert.equal(await reservationGuardMessage(db(status), stored, unassign, { isTerminalOperator: false }), null, status);
  }
  assert.equal(await reservationGuardMessage(db("CONFIRMED"), stored, unassign, { isTerminalOperator: true }), null);
  assert.equal(await reservationGuardMessage(db("CONFIRMED"), stored, { ...stored, reservationStatus: "Pending Pick Up" }, { isTerminalOperator: false }), null);
  assert.equal(await reservationGuardMessage(fakeDb(), stored, unassign, { isTerminalOperator: false }), null, "no reservation at all");
});
