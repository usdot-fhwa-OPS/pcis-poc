// A cargo unit on an active reservation stays with the Transportation Coordinator who reserved it. Without this, a
// BCO could unassign or reassign the unit (or the TC hand it back) while the reservation still stands, and the
// Terminal Operator would be left with a request for cargo the TC no longer has. Cancel or deny the reservation first.

import { GetCommand, QueryCommand } from "@aws-sdk/lib-dynamodb";

const RESERVATIONS_TABLE = process.env.RESERVATIONS_TABLE || "Reservations";
const RESERVATION_MOVES_TABLE = process.env.RESERVATION_MOVES_TABLE || "ReservationMoves";
const RESERVATION_MOVES_CARGO_GSI = process.env.RESERVATION_MOVES_CARGO_GSI || "GSI_cargoUnitID";

// Reservation statuses that hold the unit (the same list reservations-manager uses).
export const HOLDING_RESERVATION_STATUSES = ["REQUESTED", "CONFIRMED", "IN_PROGRESS", "LATE", "CHANGE_REQUESTED"];

const sameEmail = (a, b) => String(a || "").trim().toLowerCase() === String(b || "").trim().toLowerCase();

// Does saving `next` over `stored` take an accepted unit away from its TC (unassign, back to pending, or another TC)?
export function takesUnitFromTc(stored, next) {
  if (stored?.assignmentStatus !== "ACCEPTED") return false;
  return next.assignmentStatus !== "ACCEPTED" || !sameEmail(next.transopEmail, stored.transopEmail);
}

// The first active reservation with a move for this unit, or null.
export async function activeReservationFor(db, cargoUnitID) {
  const reservationIds = new Set();
  let ExclusiveStartKey;
  do {
    const page = await db.send(
      new QueryCommand({
        TableName: RESERVATION_MOVES_TABLE,
        IndexName: RESERVATION_MOVES_CARGO_GSI,
        KeyConditionExpression: "cargoUnitID = :c",
        ExpressionAttributeValues: { ":c": cargoUnitID },
        ExclusiveStartKey,
      })
    );
    (page.Items || []).forEach((move) => move.reservationId && reservationIds.add(move.reservationId));
    ExclusiveStartKey = page.LastEvaluatedKey;
  } while (ExclusiveStartKey);

  for (const reservationId of reservationIds) {
    const { Item } = await db.send(new GetCommand({ TableName: RESERVATIONS_TABLE, Key: { reservationId } }));
    if (Item && HOLDING_RESERVATION_STATUSES.includes(Item.status)) return Item;
  }
  return null;
}

// null if the save may go ahead, else the 409 message. Terminal Operators are let through: the old No Show screen
// sends the unit back to "unassigned" until I-8 replaces it with a reservation status.
export async function reservationGuardMessage(db, stored, next, { isTerminalOperator }) {
  if (isTerminalOperator || !takesUnitFromTc(stored, next)) return null;
  const reservation = await activeReservationFor(db, stored.cargoUnitID);
  if (!reservation) return null;
  const code = reservation.confirmationCode || reservation.reservationId;
  return (
    `Cargo unit ${stored.cargoUnitID} is on reservation ${code} (${String(reservation.status).toLowerCase().replace("_", " ")}), ` +
    "so it can't be unassigned or reassigned. Cancel the reservation, or ask the Terminal Operator to deny it, first."
  );
}
