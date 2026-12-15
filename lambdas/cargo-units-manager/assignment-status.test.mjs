import { test } from "node:test";
import assert from "node:assert/strict";
import { withAssignmentStatus } from "./index.mjs";

test("assign, accept and decline set assignmentStatus from the old reservationStatus values", () => {
  const cases = {
    "Pending Transportation Coordinator Approval": "PENDING", // the BCO assigns a TC
    "Pending Reservation": "ACCEPTED", // the TC accepts
    unassigned: "UNASSIGNED", // the TC declines, or the unit is new
  };
  for (const [reservationStatus, expected] of Object.entries(cases)) {
    assert.equal(withAssignmentStatus({ cargoUnitID: "X", reservationStatus }).assignmentStatus, expected, reservationStatus);
  }
});

test("visit statuses and saves without a status leave assignmentStatus untouched", () => {
  for (const reservationStatus of ["Pending Reservation Approval", "Pending Pick Up", "Late for Pick Up", "Picked Up", undefined]) {
    const record = { cargoUnitID: "X", reservationStatus, containerStatus: "Released" };
    assert.deepEqual(withAssignmentStatus(record), record, String(reservationStatus));
  }
});

test("the server's value wins over one sent by the client", () => {
  const out = withAssignmentStatus({ cargoUnitID: "X", reservationStatus: "unassigned", assignmentStatus: "ACCEPTED" });
  assert.equal(out.assignmentStatus, "UNASSIGNED");
});

test("a client can't set assignmentStatus by itself", () => {
  const out = withAssignmentStatus({ cargoUnitID: "X", reservationStatus: "Pending Pick Up", assignmentStatus: "ACCEPTED" });
  assert.equal("assignmentStatus" in out, false);
});
