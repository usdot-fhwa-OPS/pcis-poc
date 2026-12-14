// I-4: Terminal review of requested reservations (accept, modify, deny).
//
// Routes (wired in index.mjs):
//   GET  /listReservationRequests   REQUESTED reservations for the caller's terminals
//   POST /acceptReservation         { reservationId, gangIds: [...], equipmentUnitIds: [...], cargoUnitIDs?: [...] }
//   POST /modifyReservation         { reservationId, startAt, equipmentTypes: [...], durationMins?, gangIds: [...],
//                                     equipmentUnitIds: [...], cargoUnitIDs?: [...] }
//   POST /denyReservation           { reservationId, reason, reasonCode? }  reasonCode from the dialog's list, or OTHER
//   GET  /listGangAvailability      ?terminalId=&startAt=&endAt=  which gangs and equipment units are offline
//                                   (outages) in that window
//
// Stakeholder decisions (Dec 2026):
// - Gangs are assigned to the whole visit, one or more of them (no longer one per cargo unit).
// - The TO assigns equipment units (Capacity > Equipment, e.g. "Forklift 2"), not just an equipment type: one or
//   more units for each of the visit's equipment types. A unit that's out of service or has an outage overlapping
//   the visit can't be assigned. The Modify dialog picks one equipment type (no "Add equipment" any more); the API
//   still takes a list so older multi-type visits keep working.
// - Modify can change the time and the equipment, including adding more equipment types. A visit with one type
//   defaults to that type's duration; with more than one, the TO must enter the duration in minutes.
// - A TWIC card or TWIC escort is always required, so the TO no longer answers it; it's saved as true.
// - A "Describe units" request (I-3) names no cargo units: on Accept or Modify the TO picks exactly the requested
//   number from the TC's free units on that Bill of Lading (cargoUnitIDs), and they replace the described move.
// - The deny reason is shown to guests on the /track page (G-1 returns it).
// - A gang with an active outage (C-8) overlapping the visit can't be assigned (see outage-schedule.mjs).
//
// Only Terminal Operators linked to the reservation's terminal (Cognito "custom:terminalId") may act.
// Every action writes exactly one ReservationEvents row; the described move's text stays in the CREATED event.

import { v4 as uuidv4 } from "uuid";
import { GetCommand, QueryCommand, ScanCommand, TransactWriteCommand } from "@aws-sdk/lib-dynamodb";
import {
  activeHoldNames,
  assignmentKey,
  authenticate,
  createUnitAvailability,
  heldByUnitAssignment,
  BL_ACCEPTED,
  HttpError,
  legacyDateTime,
  sameEmail,
  isUsableEquipment,
  toEquipmentOption,
  toReservableUnitView,
  ACCEPTED_STATUS,
  ASSIGNMENT_ACCEPTED,
  DESCRIBED_UNITS,
  LEGACY_VISIT_STATUSES,
  PAST_TOLERANCE_MS,
  SELECTED_UNITS,
  RESERVATIONS_TABLE,
  RESERVATION_EVENTS_TABLE,
  RESERVATION_MOVES_TABLE,
  CARGO_UNITS_TABLE,
  TERMINAL_RESOURCES_TABLE,
} from "./reservation-request.mjs";
import { formatLocal, instantToLocalMs, overlappingOccurrence } from "./outage-schedule.mjs";

export const TERMINAL_OPERATOR_ROLE = "Terminal Operator";
// Old CargoUnits.reservationStatus once the terminal approves (bridge until I-8 and I-10).
export const LEGACY_CONFIRMED_STATUS = "Pending Pick Up";

const RESERVATION_MOVES_GSI = process.env.RESERVATION_MOVES_GSI || "GSI_reservationId";
const BERTH_CONFIG_TABLE = process.env.BERTH_CONFIG_TABLE || "BerthConfig";
const TERMINAL_TIME_ZONE = process.env.TERMINAL_TIME_ZONE || "America/New_York";
const MAX_REASON_LENGTH = 500;
const MAX_DURATION_MINS = 1440;
const MAX_EQUIPMENT_TYPES = 5;

// Gang records store their equipment list as "equipmentType" (array) in the data; the domain type says "equipmentTypes".
export function toGangOption(record) {
  const types = record.equipmentTypes ?? record.equipmentType ?? [];
  return { gangId: record.gangId, name: record.name, equipmentTypes: Array.isArray(types) ? types : [types] };
}

function isUsableGang(record) {
  return Boolean(record?.gangId && record?.name) && record.active !== false;
}

// An equipment unit (TerminalResources UNIT#): a named machine of one equipment type, e.g. "Forklift 2".
export function toEquipmentUnitOption(record) {
  return { unitId: record.unitId, name: record.name, equipmentType: record.equipmentType, inService: record.inService !== false };
}

function isUsableEquipmentUnit(record) {
  return Boolean(record?.unitId && record?.name && record?.equipmentType) && record.active !== false;
}

// The visit's equipment types: the list the TO saved, else the TC's one type, else (older requests) the moves' types.
export function visitEquipmentTypes(reservation, moves) {
  if (Array.isArray(reservation.equipmentTypes) && reservation.equipmentTypes.length) return reservation.equipmentTypes;
  if (reservation.equipmentType) return [reservation.equipmentType];
  return [...new Set(moves.map((m) => m.equipmentType).filter(Boolean))];
}

// A "Describe units" move: a number of units on a BL, no cargo unit yet.
export const isDescribedMove = (move) => !move.cargoUnitID;

// Why a requested unit can no longer go on this visit, or null. The BCO can unassign or reassign a unit after the TC
// asked for it, so a request can go stale while it waits for review. Such a request can only be denied.
export function unitProblem(cargoUnitID, unit, reservation) {
  if (!unit) return `Cargo unit ${cargoUnitID} no longer exists.`;
  if (unit.assignmentStatus !== ASSIGNMENT_ACCEPTED || !sameEmail(unit.transopEmail, reservation.requestingUserEmail)) {
    const who = reservation.requestingUserName || reservation.requestingUserEmail || "the Transportation Coordinator";
    return `Cargo unit ${cargoUnitID} is no longer assigned to ${who}.`;
  }
  if (unit.terminalID && unit.terminalID !== reservation.terminalId) return `Cargo unit ${cargoUnitID} is now at another terminal.`;
  if (unit.reservationId !== reservation.reservationId && LEGACY_VISIT_STATUSES.includes(unit.reservationStatus)) {
    return `Cargo unit ${cargoUnitID} is already on another visit (${unit.reservationStatus}).`;
  }
  return null;
}

// Gives a cargo unit back to the TC when its visit ends without a pickup (deny, cancel, no show), so they can request
// again. Only a unit that still points at this reservation is touched: if the BCO has since unassigned or reassigned
// it, its status is theirs, and only this visit's leftover date and time are cleared.
export function releaseUnitUpdate(unit, reservation, nowIso) {
  const rid = reservation.reservationId;
  const stillHeld = unit.assignmentStatus === ASSIGNMENT_ACCEPTED && sameEmail(unit.transopEmail, reservation.requestingUserEmail);
  const values = { ":rid": rid, ":now": nowIso };
  let set = "updatedAt = :now";
  let condition = "reservationId = :rid";
  if (stillHeld) {
    Object.assign(values, { ":accepted": ACCEPTED_STATUS, ":no": false, ":yes": true, ":assigned": ASSIGNMENT_ACCEPTED, ":tc": unit.transopEmail });
    set += ", reservationStatus = :accepted, isTerminalNotify = :no, isBCONotify = :no, isTransportationNotify = :yes";
    condition += " AND assignmentStatus = :assigned AND transopEmail = :tc";
  }
  return {
    Update: {
      TableName: CARGO_UNITS_TABLE,
      Key: { cargoUnitID: unit.cargoUnitID },
      UpdateExpression: `SET ${set} REMOVE reservationDate, reservationTime, reservationId`,
      ConditionExpression: condition,
      ExpressionAttributeValues: values,
    },
  };
}

// Deny reasons: the dialog offers a list (POV will supply the real one) plus "OTHER" with free text. The code is
// kept for KPIs; the text is what the TC and guests see.
export const MAX_REASON_CODE_LENGTH = 40;

function uniqueStrings(value, what) {
  if (!Array.isArray(value)) return [];
  const list = value.filter((v) => typeof v === "string" && v.trim()).map((v) => v.trim());
  if (new Set(list).size !== list.length) throw new HttpError(400, `The same ${what} is listed twice.`);
  return list;
}

// "11/18/2026", matching the old resApprovalDate written by toLocaleDateString("en-US").
export function legacyApprovalDate(date, timeZone = TERMINAL_TIME_ZONE) {
  return new Intl.DateTimeFormat("en-US", { timeZone, month: "numeric", day: "numeric", year: "numeric" }).format(date);
}

function parseBody(event) {
  try {
    return typeof event.body === "string" ? JSON.parse(event.body || "{}") : event.body || {};
  } catch {
    throw new HttpError(400, "The request body isn't valid JSON.");
  }
}

function requireTerminalOperator(user) {
  if (user.role !== TERMINAL_OPERATOR_ROLE) {
    throw new HttpError(403, "Only Terminal Operators can review reservations.");
  }
  if (user.terminalIds.length === 0) {
    throw new HttpError(403, "Your account isn't linked to a terminal.");
  }
}

export function createReservationReviewRoutes({ db, response, verify, now = () => new Date() }) {
  const availability = createUnitAvailability(db);

  async function run(fn) {
    try {
      const { statusCode, body } = await fn();
      return response(statusCode, body);
    } catch (err) {
      if (err instanceof HttpError) return response(err.statusCode, { message: err.message });
      if (err?.name === "TransactionCanceledException") {
        return response(409, { message: "This reservation was just changed by someone else. Refresh and try again." });
      }
      throw err;
    }
  }

  async function authenticateOperator(event) {
    const user = await authenticate(event, verify);
    requireTerminalOperator(user);
    return user;
  }

  async function loadReservationForReview(user, reservationId) {
    if (!reservationId) throw new HttpError(400, "A reservationId is required.");
    const { Item: reservation } = await db.send(
      new GetCommand({ TableName: RESERVATIONS_TABLE, Key: { reservationId } })
    );
    if (!reservation || !user.terminalIds.includes(reservation.terminalId)) {
      // Same answer for "missing" and "another terminal's", so IDs can't be probed.
      throw new HttpError(404, "Reservation not found.");
    }
    if (reservation.status !== "REQUESTED") {
      throw new HttpError(409, `This reservation is already ${String(reservation.status).toLowerCase()}.`);
    }
    return reservation;
  }

  async function loadMoves(reservationId) {
    const moves = [];
    let ExclusiveStartKey;
    do {
      const page = await db.send(
        new QueryCommand({
          TableName: RESERVATION_MOVES_TABLE,
          IndexName: RESERVATION_MOVES_GSI,
          KeyConditionExpression: "reservationId = :r",
          ExpressionAttributeValues: { ":r": reservationId },
          ExclusiveStartKey,
        })
      );
      moves.push(...(page.Items || []));
      ExclusiveStartKey = page.LastEvaluatedKey;
    } while (ExclusiveStartKey);
    return moves.sort((a, b) => (a.sequence ?? 0) - (b.sequence ?? 0));
  }

  async function getCargoUnit(cargoUnitID) {
    const { Item } = await db.send(new GetCommand({ TableName: CARGO_UNITS_TABLE, Key: { cargoUnitID } }));
    return Item;
  }

  async function getEquipmentType(terminalId, equipmentType) {
    const { Item } = await db.send(
      new GetCommand({ TableName: TERMINAL_RESOURCES_TABLE, Key: { terminalId, sk: `EQTYPE#${equipmentType}` } })
    );
    return isUsableEquipment(Item?.record) ? toEquipmentOption(Item.record) : null;
  }

  async function equipmentLabels(terminalId) {
    const labels = {};
    let ExclusiveStartKey;
    do {
      const page = await db.send(
        new QueryCommand({
          TableName: TERMINAL_RESOURCES_TABLE,
          KeyConditionExpression: "terminalId = :t AND begins_with(sk, :p)",
          ExpressionAttributeValues: { ":t": terminalId, ":p": "EQTYPE#" },
          ExclusiveStartKey,
        })
      );
      for (const item of page.Items || []) {
        if (item.record?.equipmentType) labels[item.record.equipmentType] = item.record.label || item.record.equipmentType;
      }
      ExclusiveStartKey = page.LastEvaluatedKey;
    } while (ExclusiveStartKey);
    return labels;
  }

  async function loadResourceRecords(terminalId, prefix) {
    const records = [];
    let ExclusiveStartKey;
    do {
      const page = await db.send(
        new QueryCommand({
          TableName: TERMINAL_RESOURCES_TABLE,
          KeyConditionExpression: "terminalId = :t AND begins_with(sk, :p)",
          ExpressionAttributeValues: { ":t": terminalId, ":p": prefix },
          ExclusiveStartKey,
        })
      );
      for (const item of page.Items || []) if (item.record) records.push(item.record);
      ExclusiveStartKey = page.LastEvaluatedKey;
    } while (ExclusiveStartKey);
    return records;
  }

  async function loadGangs(terminalId) {
    const records = await loadResourceRecords(terminalId, "GANG#");
    return records.filter(isUsableGang).map(toGangOption).sort((a, b) => a.name.localeCompare(b.name));
  }

  // Active equipment units, in service or not (the dialog shows out-of-service ones greyed out).
  async function loadEquipmentUnits(terminalId) {
    const records = await loadResourceRecords(terminalId, "UNIT#");
    return records
      .filter(isUsableEquipmentUnit)
      .map(toEquipmentUnitOption)
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  }

  async function terminalTimeZone(terminalId) {
    const { Item } = await db.send(new GetCommand({ TableName: BERTH_CONFIG_TABLE, Key: { terminalId } }));
    return Item?.timezone || TERMINAL_TIME_ZONE;
  }

  // Gangs and equipment units that are offline at some point in [startAt, endAt) (UTC ISO), each a map of
  // id -> "Maintenance, 2026-12-02 08:00 to 12:00": { gangs: {...}, equipmentUnits: {...} }.
  async function offlineResources(terminalId, startAt, endAt) {
    const [timeZone, records] = await Promise.all([terminalTimeZone(terminalId), loadResourceRecords(terminalId, "OUTAGE#")]);
    const from = instantToLocalMs(startAt, timeZone);
    const to = instantToLocalMs(endAt, timeZone);
    const offline = { GANG: {}, UNIT: {} };
    for (const outage of records) {
      const byId = offline[outage.resourceType];
      if (!byId || outage.active === false || byId[outage.resourceId]) continue;
      const hit = overlappingOccurrence(outage, from, to);
      if (hit) {
        const start = formatLocal(hit.start);
        const end = formatLocal(hit.end);
        const until = end.slice(0, 10) === start.slice(0, 10) ? end.slice(11) : end.replace("T", " ");
        byId[outage.resourceId] = `${outage.reason || "Outage"}, ${start.replace("T", " ")} to ${until}`;
      }
    }
    return { gangs: offline.GANG, equipmentUnits: offline.UNIT };
  }

  async function listGangAvailability(event) {
    return run(async () => {
      const user = await authenticateOperator(event);
      const { terminalId, startAt, endAt } = event.queryStringParameters || {};
      if (!terminalId || !user.terminalIds.includes(terminalId)) throw new HttpError(404, "Terminal not found.");
      const start = new Date(startAt);
      const end = new Date(endAt);
      if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) {
        throw new HttpError(400, "A startAt and a later endAt are required.");
      }
      const offline = await offlineResources(terminalId, start.toISOString(), end.toISOString());
      return { statusCode: 200, body: { terminalId, offlineGangs: offline.gangs, offlineEquipmentUnits: offline.equipmentUnits } };
    });
  }

  // One or more active gangs from the reservation's terminal, for the whole visit. Returns [{ gangId, name }].
  // The older body shape ({ gangAssignments: [{ moveId, gangId }] }) is read as the set of its gangs.
  async function resolveGangs(body, terminalId, offline) {
    const fromAssignments = Array.isArray(body.gangAssignments) ? body.gangAssignments.map((a) => a?.gangId) : [];
    const gangIds = uniqueStrings(body.gangIds ?? [...new Set(fromAssignments.filter(Boolean))], "gang");
    if (gangIds.length === 0) throw new HttpError(400, "Assign at least one gang.");
    const gangs = await loadGangs(terminalId);
    return gangIds.map((gangId) => {
      const gang = gangs.find((g) => g.gangId === gangId);
      if (!gang) throw new HttpError(400, `That gang isn't available at terminal ${terminalId}.`);
      if (offline[gangId]) throw new HttpError(409, `${gang.name} is offline during this visit (${offline[gangId]}).`);
      return { gangId: gang.gangId, name: gang.name };
    });
  }

  // One or more equipment units for each of the visit's equipment types. Returns [{ unitId, name, equipmentType }].
  // A body without equipmentUnitIds comes from a dialog older than unit assignment: it's accepted without units
  // until that frontend is replaced. An empty list is refused.
  async function resolveEquipmentUnits(body, terminalId, equipmentTypes, offline, labels = {}) {
    if (body.equipmentUnitIds === undefined) return [];
    const unitIds = uniqueStrings(body.equipmentUnitIds, "equipment unit");
    const units = await loadEquipmentUnits(terminalId);
    const chosen = unitIds.map((unitId) => {
      const unit = units.find((u) => u.unitId === unitId);
      if (!unit) throw new HttpError(400, `That equipment unit isn't available at terminal ${terminalId}.`);
      if (!equipmentTypes.includes(unit.equipmentType)) {
        throw new HttpError(400, `${unit.name} isn't ${equipmentTypes.map((t) => labels[t] || t).join(" or ")} equipment.`);
      }
      if (!unit.inService) throw new HttpError(409, `${unit.name} is out of service.`);
      if (offline[unitId]) throw new HttpError(409, `${unit.name} is offline during this visit (${offline[unitId]}).`);
      return { unitId: unit.unitId, name: unit.name, equipmentType: unit.equipmentType };
    });
    const missing = equipmentTypes.filter((t) => !chosen.some((u) => u.equipmentType === t));
    if (missing.length) {
      throw new HttpError(400, `Assign at least one ${missing.map((t) => labels[t] || t).join(" and one ")} unit.`);
    }
    return chosen;
  }

  // For a "Describe units" request: the TC's units on its BL that are free right now, each with why not if not.
  async function describedCandidates(reservation, describedMove) {
    const tc = { email: reservation.requestingUserEmail };
    const { rows } = await availability.reservableUnits(
      { billOfLading: describedMove.billOfLading, terminalID: reservation.terminalId },
      tc
    );
    return rows;
  }

  // The units the TO picked for a "Describe units" request: exactly the number asked, all free. Returns unit records.
  async function resolveLinkedUnits(body, reservation, moves) {
    const describedMove = moves.find(isDescribedMove);
    if (!describedMove) return { describedMove: null, linkedUnits: [] };
    const quantity = Number(describedMove.quantity);
    const ids = uniqueStrings(body.cargoUnitIDs, "cargo unit");
    if (ids.length !== quantity) {
      throw new HttpError(400, `Pick exactly ${quantity} cargo unit${quantity === 1 ? "" : "s"} for this request.`);
    }
    const rows = await describedCandidates(reservation, describedMove);
    const linkedUnits = ids.map((id) => {
      const row = rows.find((r) => r.unit.cargoUnitID === id);
      if (!row) throw new HttpError(400, `Cargo unit ${id} isn't one of the requester's units on this Bill of Lading.`);
      if (row.reason) throw new HttpError(409, `Cargo unit ${id} can't go on this visit: ${row.reason}.`);
      return row.unit;
    });
    return { describedMove, linkedUnits };
  }

  // The requested units of a "Select units" request, each still free to go on this visit. Throws 409 naming the
  // first problem, so the TO knows to deny rather than retry.
  async function loadHeldUnits(reservation, moves) {
    const unitMoves = moves.filter((m) => !isDescribedMove(m));
    const units = await Promise.all(unitMoves.map((m) => getCargoUnit(m.cargoUnitID)));
    unitMoves.forEach((move, i) => {
      const problem = unitProblem(move.cargoUnitID, units[i], reservation);
      if (problem) throw new HttpError(409, `${problem} This request can only be denied.`);
    });
    return units;
  }

  // Bridge: keep the old CargoUnits fields in step so today's Ongoing tabs still work. The condition re-checks, at
  // write time, what loadHeldUnits/resolveLinkedUnits checked on read: still the TC's, accepted, and on no other
  // old-model visit (this reservation's own "Pending Reservation Approval" is fine).
  // claimFor: for a unit the TO picks for a "Describe units" request, the requesting TC ({ email, name }). A unit they
  // reach through its Bill of Lading assignment becomes theirs here, as a TC's own request claims it.
  function unitBridgeUpdate(unit, reservationId, set, claimFor = null) {
    const values = { ":accepted": ASSIGNMENT_ACCEPTED, ":rid": reservationId };
    LEGACY_VISIT_STATUSES.forEach((status, i) => (values[`:l${i}`] = status));
    const viaBl = claimFor && !heldByUnitAssignment(unit, claimFor.email);
    const fields = { ...set, reservationId };
    if (viaBl) Object.assign(fields, { transopEmail: claimFor.email, assignmentStatus: ASSIGNMENT_ACCEPTED }, claimFor.name ? { transopName: claimFor.name } : {});
    const assignments = Object.entries(fields).map(([field, value], i) => {
      values[`:v${i}`] = value;
      return `${field} = :v${i}`;
    });
    const free = `(reservationId = :rid OR NOT (reservationStatus IN (${LEGACY_VISIT_STATUSES.map((_, i) => `:l${i}`).join(", ")})))`;
    let condition;
    let names;
    if (viaBl) {
      names = { "#tc": assignmentKey(claimFor.email), "#st": "status" };
      values[":bl"] = BL_ACCEPTED;
      condition = `blAssignments.#tc.#st = :bl AND ${free}`;
    } else {
      values[":tc"] = unit.transopEmail;
      condition = `assignmentStatus = :accepted AND transopEmail = :tc AND ${free}`;
    }
    return {
      Update: {
        TableName: CARGO_UNITS_TABLE,
        Key: { cargoUnitID: unit.cargoUnitID },
        UpdateExpression: `SET ${assignments.join(", ")}`,
        ConditionExpression: condition,
        ...(names ? { ExpressionAttributeNames: names } : {}),
        ExpressionAttributeValues: values,
      },
    };
  }

  // Runs a review transaction. A failed condition becomes a 409 that says what changed.
  async function transact(items) {
    try {
      await db.send(new TransactWriteCommand({ TransactItems: items }));
    } catch (err) {
      if (err?.name !== "TransactionCanceledException") throw err;
      const failed = (err.CancellationReasons || []).findIndex((r) => r?.Code === "ConditionalCheckFailed");
      const op = failed >= 0 ? Object.values(items[failed])[0] : null;
      if (op?.TableName === CARGO_UNITS_TABLE) {
        throw new HttpError(409, `Cargo unit ${op.Key.cargoUnitID} changed while you were reviewing this request. Refresh and try again.`);
      }
      if (op?.TableName === RESERVATIONS_TABLE) {
        throw new HttpError(409, "Someone else already reviewed this request. Refresh the list.");
      }
      throw err;
    }
  }

  // The one place a reservation becomes CONFIRMED (Accept and Modify both use it).
  // C-5 and C-7 extend this to book and assign terminal resources in the same transaction.
  function confirm({ reservation, moves, heldUnits, user, nowIso, gangs, equipmentUnits = [], event, equipmentTypes, changes = null, describedMove = null, linkedUnits = [] }) {
    const reservationValues = {
      ":confirmed": "CONFIRMED",
      ":requested": "REQUESTED",
      ":twic": true,
      ":now": nowIso,
      ":by": user.email,
      ":gangs": gangs,
      ":units": equipmentUnits,
      ":eqs": equipmentTypes,
      ":eq": equipmentTypes[0],
    };
    let reservationSet =
      "#s = :confirmed, twicEscortRequired = :twic, confirmedAt = :now, confirmedBy = :by, gangs = :gangs, " +
      "equipmentUnits = :units, equipmentTypes = :eqs, equipmentType = :eq, updatedAt = :now";
    if (changes) {
      reservationSet += ", startAt = :startAt, endAt = :endAt, durationMins = :duration, modifiedByTerminal = :modified";
      Object.assign(reservationValues, {
        ":startAt": changes.startAt,
        ":endAt": changes.endAt,
        ":duration": changes.durationMins,
        ":modified": true,
      });
    }
    if (linkedUnits.length) {
      reservationSet += ", unitCount = :count";
      reservationValues[":count"] = linkedUnits.length;
    }

    const items = [
      {
        Update: {
          TableName: RESERVATIONS_TABLE,
          Key: { reservationId: reservation.reservationId },
          UpdateExpression: `SET ${reservationSet}`,
          ConditionExpression: "#s = :requested",
          ExpressionAttributeNames: { "#s": "status" },
          ExpressionAttributeValues: reservationValues,
        },
      },
    ];

    const unitMoves = moves.filter((m) => !isDescribedMove(m));
    for (const move of unitMoves) {
      items.push({
        Update: {
          TableName: RESERVATION_MOVES_TABLE,
          Key: { moveId: move.moveId },
          UpdateExpression: "SET #s = :confirmed, updatedAt = :now",
          ConditionExpression: "reservationId = :rid",
          ExpressionAttributeNames: { "#s": "status" },
          ExpressionAttributeValues: { ":confirmed": "CONFIRMED", ":now": nowIso, ":rid": reservation.reservationId },
        },
      });
    }

    // The described move becomes one move per picked unit.
    if (describedMove) {
      items.push({
        Delete: {
          TableName: RESERVATION_MOVES_TABLE,
          Key: { moveId: describedMove.moveId },
          ConditionExpression: "reservationId = :rid",
          ExpressionAttributeValues: { ":rid": reservation.reservationId },
        },
      });
      linkedUnits.forEach((unit, i) => {
        items.push({
          Put: {
            TableName: RESERVATION_MOVES_TABLE,
            Item: {
              moveId: uuidv4(),
              reservationId: reservation.reservationId,
              cargoUnitID: unit.cargoUnitID,
              billOfLading: unit.billOfLading || describedMove.billOfLading,
              direction: describedMove.direction || "IMPORT",
              moveType: describedMove.moveType || "PICKUP",
              status: "CONFIRMED",
              sequence: i + 1,
              linkedFromMoveId: describedMove.moveId,
              createdAt: nowIso,
              updatedAt: nowIso,
            },
          },
        });
      });
    }

    items.push({ Put: { TableName: RESERVATION_EVENTS_TABLE, Item: event } });

    const startForLegacy = new Date(changes ? changes.startAt : reservation.startAt);
    const legacyFields = {
      reservationStatus: LEGACY_CONFIRMED_STATUS,
      resApprovalDate: legacyApprovalDate(new Date(nowIso)),
      twicEscortRequired: true,
      isTerminalNotify: false,
      isBCONotify: true,
      isTransportationNotify: true,
      updatedAt: nowIso,
    };
    // Always write the visit's date and time: a unit that was unassigned and reassigned may have lost them.
    Object.assign(legacyFields, legacyDateTime(startForLegacy));
    for (const unit of heldUnits) items.push(unitBridgeUpdate(unit, reservation.reservationId, legacyFields));
    const requester = { email: reservation.requestingUserEmail, name: reservation.requestingUserName };
    for (const unit of linkedUnits) items.push(unitBridgeUpdate(unit, reservation.reservationId, legacyFields, requester));
    return items;
  }

  function newEvent(reservationId, type, user, nowIso, data) {
    return { eventId: uuidv4(), reservationId, type, actorEmail: user.email, createdAt: nowIso, data };
  }

  async function listReservationRequests(event) {
    return run(async () => {
      const user = await authenticateOperator(event);
      const terminalValues = {};
      user.terminalIds.forEach((id, i) => (terminalValues[`:t${i}`] = id));
      const reservations = [];
      let ExclusiveStartKey;
      do {
        const page = await db.send(
          new ScanCommand({
            TableName: RESERVATIONS_TABLE,
            FilterExpression: `#s = :requested AND terminalId IN (${Object.keys(terminalValues).join(", ")})`,
            ExpressionAttributeNames: { "#s": "status" },
            ExpressionAttributeValues: { ":requested": "REQUESTED", ...terminalValues },
            ExclusiveStartKey,
          })
        );
        reservations.push(...(page.Items || []));
        ExclusiveStartKey = page.LastEvaluatedKey;
      } while (ExclusiveStartKey);

      const labelsByTerminal = {};
      const gangsByTerminal = {};
      const unitsByTerminal = {};
      await Promise.all(
        user.terminalIds.map(async (t) => {
          [labelsByTerminal[t], gangsByTerminal[t], unitsByTerminal[t]] = await Promise.all([
            equipmentLabels(t),
            loadGangs(t),
            loadEquipmentUnits(t),
          ]);
        })
      );

      const items = await Promise.all(
        reservations.map(async (reservation) => {
          const moves = await loadMoves(reservation.reservationId);
          const labels = labelsByTerminal[reservation.terminalId] || {};
          const unitMoves = moves.filter((m) => !isDescribedMove(m));
          const describedMove = moves.find(isDescribedMove);

          const unitProblems = [];
          const detailed = await Promise.all(
            unitMoves.map(async (move) => {
              const found = await getCargoUnit(move.cargoUnitID);
              const problem = unitProblem(move.cargoUnitID, found, reservation);
              if (problem) unitProblems.push(problem);
              const unit = found || {};
              return {
                moveId: move.moveId,
                sequence: move.sequence,
                cargoUnitID: move.cargoUnitID,
                moveType: move.moveType,
                billOfLading: unit.billOfLading ?? move.billOfLading ?? null,
                vesselID: unit.vesselID,
                origin: unit.origin,
                weight: unit.weight ?? null,
                weightUnit: unit.weightUnit ?? null,
                yardBlock: unit.yardBlock ?? null,
                hazmatClass: unit.hazmatClass ?? null,
                containerStatus: unit.containerStatus ?? null,
                holds: activeHoldNames(unit.holds),
                bcoName: unit.bcoName,
                bcoEmail: unit.bcoEmail,
                transopName: unit.transopName,
                transopEmail: unit.transopEmail,
              };
            })
          );

          let describedUnits = null;
          if (describedMove) {
            const rows = await describedCandidates(reservation, describedMove);
            describedUnits = {
              moveId: describedMove.moveId,
              quantity: Number(describedMove.quantity),
              description: describedMove.description ?? null,
              billOfLading: describedMove.billOfLading,
              // The TC's units on that BL; the TO picks `quantity` of the available ones.
              candidates: rows.map(({ unit, reason }) => ({
                ...toReservableUnitView(unit, reason),
                bcoName: unit.bcoName ?? null,
                origin: unit.origin ?? null,
              })),
            };
          }

          const equipmentTypes = visitEquipmentTypes(reservation, moves);
          const offline = await offlineResources(reservation.terminalId, reservation.startAt, reservation.endAt);
          return {
            reservationId: reservation.reservationId,
            confirmationCode: reservation.confirmationCode,
            status: reservation.status,
            terminalId: reservation.terminalId,
            preferredStartAt: reservation.preferredStartAt,
            startAt: reservation.startAt,
            endAt: reservation.endAt,
            durationMins: Number(reservation.durationMins),
            equipment: equipmentTypes.map((equipmentType) => ({ equipmentType, label: labels[equipmentType] || equipmentType })),
            unitSelection: reservation.unitSelection || (describedMove ? DESCRIBED_UNITS : SELECTED_UNITS),
            unitCount: Number(reservation.unitCount) || (describedMove ? Number(describedMove.quantity) : unitMoves.length),
            billOfLading: reservation.billOfLading ?? describedMove?.billOfLading ?? null,
            cargoOwnerEmails: reservation.cargoOwnerEmails || [],
            requestingUserEmail: reservation.requestingUserEmail,
            requestingUserName: reservation.requestingUserName,
            createdAt: reservation.createdAt,
            moves: detailed,
            describedUnits,
            // Gangs and equipment units with an outage during the requested window; the dialog can't pick them.
            offlineGangs: offline.gangs,
            offlineEquipmentUnits: offline.equipmentUnits,
            // Requested units that can no longer go on this visit. When there are any, the request can only be denied.
            unitProblems,
          };
        })
      );

      items.sort((a, b) => String(a.startAt).localeCompare(String(b.startAt)));
      return { statusCode: 200, body: { items, count: items.length, gangs: gangsByTerminal, equipmentUnits: unitsByTerminal } };
    });
  }

  async function acceptReservation(event) {
    return run(async () => {
      const user = await authenticateOperator(event);
      const body = parseBody(event);
      const reservation = await loadReservationForReview(user, body.reservationId);
      const moves = await loadMoves(reservation.reservationId);
      const heldUnits = await loadHeldUnits(reservation, moves);
      const equipmentTypes = visitEquipmentTypes(reservation, moves);
      const [offline, labels] = await Promise.all([
        offlineResources(reservation.terminalId, reservation.startAt, reservation.endAt),
        equipmentLabels(reservation.terminalId),
      ]);
      const gangs = await resolveGangs(body, reservation.terminalId, offline.gangs);
      const equipmentUnits = await resolveEquipmentUnits(body, reservation.terminalId, equipmentTypes, offline.equipmentUnits, labels);
      const { describedMove, linkedUnits } = await resolveLinkedUnits(body, reservation, moves);
      const nowIso = now().toISOString();

      const confirmedEvent = newEvent(reservation.reservationId, "CONFIRMED", user, nowIso, {
        status: "CONFIRMED",
        twicEscortRequired: true,
        gangs,
        equipmentUnits,
        ...(describedMove ? { linkedCargoUnitIDs: linkedUnits.map((u) => u.cargoUnitID) } : {}),
      });
      await transact(
        confirm({ reservation, moves, heldUnits, user, nowIso, gangs, equipmentUnits, event: confirmedEvent, equipmentTypes, describedMove, linkedUnits })
      );
      return {
        statusCode: 200,
        body: { reservationId: reservation.reservationId, status: "CONFIRMED", startAt: reservation.startAt, endAt: reservation.endAt },
      };
    });
  }

  async function modifyReservation(event) {
    return run(async () => {
      const user = await authenticateOperator(event);
      const body = parseBody(event);
      const reservation = await loadReservationForReview(user, body.reservationId);
      const moves = await loadMoves(reservation.reservationId);
      const heldUnits = await loadHeldUnits(reservation, moves);

      const start = new Date(body.startAt);
      if (!body.startAt || Number.isNaN(start.getTime())) throw new HttpError(400, "A new date and time is required.");
      if (start.getTime() < now().getTime() - PAST_TOLERANCE_MS) throw new HttpError(400, "The new time is in the past.");

      // The older Modify dialog sends { moves: [{ moveId, equipmentType, durationMins }] }: read it as the visit's
      // types and total duration, so it keeps working until the new frontend is live.
      if (!body.equipmentTypes && Array.isArray(body.moves) && body.moves.length) {
        body.equipmentTypes = [...new Set(body.moves.map((m) => m?.equipmentType).filter(Boolean))];
        if (body.durationMins === undefined && body.moves.every((m) => m?.durationMins !== undefined && m?.durationMins !== null)) {
          body.durationMins = body.moves.reduce((sum, m) => sum + Number(m.durationMins), 0);
        }
      }
      const equipmentTypes = uniqueStrings(body.equipmentTypes, "equipment type");
      if (equipmentTypes.length === 0) throw new HttpError(400, "Choose at least one equipment type.");
      if (equipmentTypes.length > MAX_EQUIPMENT_TYPES) {
        throw new HttpError(400, `A visit can use at most ${MAX_EQUIPMENT_TYPES} equipment types.`);
      }
      const equipment = await Promise.all(equipmentTypes.map((t) => getEquipmentType(reservation.terminalId, t)));
      equipment.forEach((eq, i) => {
        if (!eq) throw new HttpError(400, `Equipment type ${equipmentTypes[i]} isn't available at terminal ${reservation.terminalId}.`);
      });

      // One equipment type: its default unless the TO enters a duration. More than one: the TO must enter it.
      let durationMins;
      if (body.durationMins !== undefined && body.durationMins !== null && body.durationMins !== "") {
        durationMins = Number(body.durationMins);
        if (!Number.isInteger(durationMins) || durationMins < 1 || durationMins > MAX_DURATION_MINS) {
          throw new HttpError(400, `Duration must be a whole number of minutes from 1 to ${MAX_DURATION_MINS}.`);
        }
      } else if (equipmentTypes.length === 1) {
        durationMins = equipment[0].defaultDurationMins;
      } else {
        throw new HttpError(400, "Enter the visit's duration in minutes when it uses more than one equipment type.");
      }

      const startAt = start.toISOString();
      const endAt = new Date(start.getTime() + durationMins * 60 * 1000).toISOString();
      const [offline, labels] = await Promise.all([
        offlineResources(reservation.terminalId, startAt, endAt),
        equipmentLabels(reservation.terminalId),
      ]);
      const gangs = await resolveGangs(body, reservation.terminalId, offline.gangs);
      const equipmentUnits = await resolveEquipmentUnits(body, reservation.terminalId, equipmentTypes, offline.equipmentUnits, labels);
      const { describedMove, linkedUnits } = await resolveLinkedUnits(body, reservation, moves);

      const beforeEquipment = visitEquipmentTypes(reservation, moves);
      const before = { startAt: reservation.startAt, endAt: reservation.endAt, durationMins: Number(reservation.durationMins), equipmentTypes: beforeEquipment };
      const sameEquipment =
        beforeEquipment.length === equipmentTypes.length && beforeEquipment.every((t) => equipmentTypes.includes(t));
      if (before.startAt === startAt && sameEquipment && before.durationMins === durationMins) {
        throw new HttpError(400, "Nothing was changed. Use Accept to confirm the request as it is.");
      }

      const nowIso = now().toISOString();
      const after = { startAt, endAt, durationMins, equipmentTypes };
      const modifiedEvent = newEvent(reservation.reservationId, "MODIFIED", user, nowIso, {
        status: "CONFIRMED",
        twicEscortRequired: true,
        before,
        after,
        gangs,
        equipmentUnits,
        ...(describedMove ? { linkedCargoUnitIDs: linkedUnits.map((u) => u.cargoUnitID) } : {}),
      });
      await transact(
        confirm({
          reservation,
          moves,
          heldUnits,
          user,
          nowIso,
          gangs,
          equipmentUnits,
          event: modifiedEvent,
          equipmentTypes,
          changes: after,
          describedMove,
          linkedUnits,
        })
      );
      return {
        statusCode: 200,
        body: { reservationId: reservation.reservationId, status: "CONFIRMED", modifiedByTerminal: true, startAt, endAt, durationMins, equipmentTypes },
      };
    });
  }

  // Deny gives each unit back to the TC, who can request another time. A described move named no cargo unit.
  async function denyBridgeUpdates(reservation, moves, nowIso) {
    const unitMoves = moves.filter((m) => !isDescribedMove(m));
    const units = await Promise.all(unitMoves.map((m) => getCargoUnit(m.cargoUnitID)));
    return units.filter((unit) => unit?.reservationId === reservation.reservationId).map((unit) => releaseUnitUpdate(unit, reservation, nowIso));
  }

  async function denyReservation(event) {
    return run(async () => {
      const user = await authenticateOperator(event);
      const body = parseBody(event);
      const reason = String(body.reason || "").trim();
      if (!reason) throw new HttpError(400, "A reason is required to deny a request.");
      if (reason.length > MAX_REASON_LENGTH) {
        throw new HttpError(400, `The reason can be at most ${MAX_REASON_LENGTH} characters.`);
      }
      const reasonCode = body.reasonCode === undefined ? "OTHER" : String(body.reasonCode).trim().toUpperCase();
      if (!/^[A-Z0-9_]+$/.test(reasonCode) || reasonCode.length > MAX_REASON_CODE_LENGTH) {
        throw new HttpError(400, "That deny reason isn't valid.");
      }
      const reservation = await loadReservationForReview(user, body.reservationId);
      const moves = await loadMoves(reservation.reservationId);
      const nowIso = now().toISOString();

      const items = [
        {
          Update: {
            TableName: RESERVATIONS_TABLE,
            Key: { reservationId: reservation.reservationId },
            UpdateExpression:
              "SET #s = :denied, deniedReason = :reason, deniedReasonCode = :code, deniedAt = :now, deniedBy = :by, updatedAt = :now",
            ConditionExpression: "#s = :requested",
            ExpressionAttributeNames: { "#s": "status" },
            ExpressionAttributeValues: { ":denied": "DENIED", ":requested": "REQUESTED", ":reason": reason, ":code": reasonCode, ":now": nowIso, ":by": user.email },
          },
        },
        ...moves.map((move) => ({
          Update: {
            TableName: RESERVATION_MOVES_TABLE,
            Key: { moveId: move.moveId },
            UpdateExpression: "SET #s = :denied, updatedAt = :now",
            ConditionExpression: "reservationId = :rid",
            ExpressionAttributeNames: { "#s": "status" },
            ExpressionAttributeValues: { ":denied": "DENIED", ":now": nowIso, ":rid": reservation.reservationId },
          },
        })),
        { Put: { TableName: RESERVATION_EVENTS_TABLE, Item: newEvent(reservation.reservationId, "DENIED", user, nowIso, { status: "DENIED", reason, reasonCode }) } },
        ...(await denyBridgeUpdates(reservation, moves, nowIso)),
      ];
      await transact(items);
      return { statusCode: 200, body: { reservationId: reservation.reservationId, status: "DENIED", reason, reasonCode } };
    });
  }

  // For the lifecycle routes (I-7): a TO accepting a TC's new time assigns gangs and equipment units for that time,
  // checked the same way as on Accept.
  async function terminalResources(terminalId) {
    const [labels, gangs, equipmentUnits] = await Promise.all([equipmentLabels(terminalId), loadGangs(terminalId), loadEquipmentUnits(terminalId)]);
    return { labels, gangs, equipmentUnits };
  }

  async function resolveVisitResources({ body, terminalId, startAt, endAt, equipmentTypes }) {
    const [offline, labels] = await Promise.all([offlineResources(terminalId, startAt, endAt), equipmentLabels(terminalId)]);
    const gangs = await resolveGangs(body, terminalId, offline.gangs);
    const equipmentUnits = await resolveEquipmentUnits(body, terminalId, equipmentTypes, offline.equipmentUnits, labels);
    return { gangs, equipmentUnits };
  }

  return {
    listReservationRequests,
    acceptReservation,
    modifyReservation,
    denyReservation,
    listGangAvailability,
    terminalResources,
    offlineResources,
    resolveVisitResources,
  };
}
