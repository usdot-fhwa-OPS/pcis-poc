// Bill of Lading assignment (Dec 2026 stakeholder decision): the BCO assigns a whole Bill of Lading to one or more
// Transportation Coordinators, whatever its cargo status. Each TC accepts or declines the assignment once. Every TC
// who accepted can then reserve any of its units that are released, hold-free and not on another visit; a unit
// becomes a TC's when their reservation claims it (see createReservationRequest), so two TCs can't reserve the same
// unit, even at the same moment.
//
// Routes (wired in index.mjs):
//   GET  /listBillsOfLading                  BCO: their Bills of Lading. TC: the ones assigned to them.
//   POST /assignBillOfLading                 BCO: { billOfLading, transopEmails: [...] }  adds TCs (PENDING)
//   POST /removeBillOfLadingAssignment       BCO: { billOfLading, transopEmail }  units the TC already reserved stay theirs
//   POST /respondBillOfLadingAssignment      TC:  { billOfLading, decision: ACCEPT | DECLINE }
//
// Storage: no new table. Each CargoUnits row on the BL carries the same map
//   blAssignments: { "<tc email, lower case>": { email, name, status: PENDING | ACCEPTED | DECLINED, assignedAt,
//                    assignedBy, respondedAt? } }
// plus blAssignmentsVersion. A change rewrites the map on every unit of the BL in one transaction, conditioned on each
// unit's version, so two changes at once can't overwrite each other (the second gets a 409 and retries).

import { QueryCommand, ScanCommand, TransactWriteCommand, GetCommand } from "@aws-sdk/lib-dynamodb";
import {
  assignmentKey,
  authenticate,
  hasActiveHolds,
  isTransportationCoordinator,
  sameEmail,
  HttpError,
  BERTH_CONFIG_TABLE,
  CARGO_UNITS_TABLE,
  CARGO_UNITS_BL_GSI,
  RESERVATIONS_TABLE,
  BL_ACCEPTED,
} from "./reservation-request.mjs";
import { cognitoUserLookup } from "./reservation-tracking.mjs";

export const BCO_ROLE = "Beneficiary Cargo Owner";
export const BL_PENDING = "PENDING";
export { BL_ACCEPTED };
export const BL_DECLINED = "DECLINED";
// A transaction holds at most 100 writes; a BL's units are all written together.
export const MAX_BL_UNITS = 100;
const MAX_TCS_PER_CALL = 20;

// The BL's current assignment map: the units should all carry the same one; the newest version wins.
export function currentAssignments(units) {
  let best = { version: -1, map: {} };
  for (const unit of units) {
    const version = Number(unit.blAssignmentsVersion ?? 0);
    if (version > best.version) best = { version, map: unit.blAssignments ?? {} };
  }
  return { version: Math.max(best.version, 0), map: { ...best.map } };
}

function activeHoldNames(holds) {
  if (!holds) return [];
  if (Array.isArray(holds)) return holds.filter(Boolean).map(String);
  if (typeof holds === "object") return Object.entries(holds).filter(([, on]) => Boolean(on)).map(([name]) => name);
  return holds ? [String(holds)] : [];
}

const orNull = (v) => (v === undefined || v === "" ? null : v);

const ON_VISIT = ["Pending Reservation Approval", "Pending Pick Up", "Late for Pick Up", "Picked Up"];

// What a viewer may see of a unit. A TC sharing a Bill of Lading sees that another TC reserved a unit, but not who
// or the reservation itself; the BCO sees everything.
function viewFor(user, unit) {
  if (user.role === BCO_ROLE) return { ...unit, reservedByOther: false };
  const heldByOther = unit.reservation
    ? !sameEmail(unit.reservation.requestingUserEmail, user.email)
    : ON_VISIT.includes(unit.reservationStatus) && !sameEmail(unit.transopEmail, user.email);
  if (!heldByOther) return { ...unit, reservedByOther: false };
  return {
    ...unit,
    reservedByOther: true,
    transopName: null,
    transopEmail: null,
    reservationId: null,
    reservation: null,
    reservationStatus: null,
    reservationDate: null,
    reservationTime: null,
    resPickupDate: null,
  };
}

function parseBody(event) {
  try {
    return typeof event.body === "string" ? JSON.parse(event.body || "{}") : event.body || {};
  } catch {
    throw new HttpError(400, "The request body isn't valid JSON.");
  }
}

export function createBillOfLadingRoutes({ db, response, verify, now = () => new Date(), lookupUser = cognitoUserLookup() }) {
  async function run(fn) {
    try {
      const { statusCode, body } = await fn();
      return response(statusCode, body);
    } catch (err) {
      if (err instanceof HttpError) return response(err.statusCode, { message: err.message });
      if (err?.name === "TransactionCanceledException") {
        return response(409, { message: "This Bill of Lading was just changed by someone else. Refresh and try again." });
      }
      throw err;
    }
  }

  async function loadUnits(billOfLading) {
    const units = [];
    let ExclusiveStartKey;
    do {
      const page = await db.send(
        new QueryCommand({
          TableName: CARGO_UNITS_TABLE,
          IndexName: CARGO_UNITS_BL_GSI,
          KeyConditionExpression: "billOfLading = :bl",
          ExpressionAttributeValues: { ":bl": billOfLading },
          ExclusiveStartKey,
        })
      );
      units.push(...(page.Items || []));
      ExclusiveStartKey = page.LastEvaluatedKey;
    } while (ExclusiveStartKey);
    return units.sort((a, b) => a.cargoUnitID.localeCompare(b.cargoUnitID));
  }

  async function scanUnits(FilterExpression, ExpressionAttributeNames, ExpressionAttributeValues) {
    const units = [];
    let ExclusiveStartKey;
    do {
      const page = await db.send(
        new ScanCommand({ TableName: CARGO_UNITS_TABLE, FilterExpression, ExpressionAttributeNames, ExpressionAttributeValues, ExclusiveStartKey })
      );
      units.push(...(page.Items || []));
      ExclusiveStartKey = page.LastEvaluatedKey;
    } while (ExclusiveStartKey);
    return units;
  }

  async function terminalNames(ids) {
    const names = {};
    await Promise.all(
      [...ids].map(async (terminalId) => {
        const { Item } = await db.send(new GetCommand({ TableName: BERTH_CONFIG_TABLE, Key: { terminalId } }));
        names[terminalId] = Item?.terminalName || terminalId;
      })
    );
    return names;
  }

  // The BCO's units on the BL, refusing a BL that isn't (only) theirs.
  async function loadForBco(user, billOfLading) {
    if (user.role !== BCO_ROLE) throw new HttpError(403, "Only Beneficiary Cargo Owners can assign Bills of Lading.");
    const bl = String(billOfLading || "").trim();
    if (!bl) throw new HttpError(400, "A Bill of Lading is required.");
    const units = await loadUnits(bl);
    if (units.length === 0 || !units.some((u) => sameEmail(u.bcoEmail, user.email))) throw new HttpError(404, "Bill of Lading not found.");
    if (units.some((u) => !sameEmail(u.bcoEmail, user.email))) {
      throw new HttpError(403, `Bill of Lading ${bl} has cargo for another BCO. Ask the terminal to check it.`);
    }
    if (units.length > MAX_BL_UNITS) throw new HttpError(400, `Bills of Lading with more than ${MAX_BL_UNITS} cargo units can't be assigned yet.`);
    return { bl, units };
  }

  // Writes the new map to every unit of the BL, or nothing if any unit changed since it was read.
  async function writeAssignments(units, map, version, extraCondition) {
    const next = version + 1;
    const nowIso = now().toISOString();
    await db.send(
      new TransactWriteCommand({
        TransactItems: units.map((unit) => {
          const values = { ":m": map, ":v": next, ":now": nowIso };
          let condition = unit.blAssignmentsVersion === undefined ? "attribute_not_exists(blAssignmentsVersion)" : "blAssignmentsVersion = :cur";
          if (unit.blAssignmentsVersion !== undefined) values[":cur"] = unit.blAssignmentsVersion;
          if (extraCondition) {
            condition += ` AND ${extraCondition.expression}`;
            Object.assign(values, extraCondition.values(unit));
          }
          return {
            Update: {
              TableName: CARGO_UNITS_TABLE,
              Key: { cargoUnitID: unit.cargoUnitID },
              UpdateExpression: "SET blAssignments = :m, blAssignmentsVersion = :v, updatedAt = :now",
              ConditionExpression: condition,
              ExpressionAttributeValues: values,
            },
          };
        }),
      })
    );
    return map;
  }

  const sameBco = { expression: "bcoEmail = :bco", values: (unit) => ({ ":bco": unit.bcoEmail }) };

  function assignmentList(map) {
    return Object.values(map)
      .map((a) => ({
        email: a.email,
        name: a.name ?? null,
        status: a.status,
        assignedAt: a.assignedAt ?? null,
        respondedAt: a.respondedAt ?? null,
      }))
      .sort((a, b) => String(a.assignedAt).localeCompare(String(b.assignedAt)));
  }

  // ---- Reads ----------------------------------------------------------------------------------------------

  async function listBillsOfLading(event) {
    return run(async () => {
      const user = await authenticate(event, verify);
      let units;
      if (user.role === BCO_ROLE) {
        units = await scanUnits("bcoEmail = :me", undefined, { ":me": user.email });
      } else if (isTransportationCoordinator(user.role)) {
        // The BLs assigned to them, plus any unit they hold the old way or through a reservation (e.g. after being
        // taken off its BL, their reserved units stay theirs).
        units = await scanUnits("attribute_exists(blAssignments.#me) OR transopEmail = :me", { "#me": assignmentKey(user.email) }, { ":me": user.email });
      } else {
        throw new HttpError(403, "Only BCOs and Transportation Coordinators have Bills of Lading.");
      }

      const groups = new Map();
      for (const unit of units) {
        // A unit without a BL can't be assigned this way; it's listed on its own so the BCO still sees it.
        const key = unit.billOfLading || `#${unit.cargoUnitID}`;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(unit);
      }
      const names = await terminalNames(new Set(units.map((u) => u.terminalID).filter(Boolean)));
      // Each unit's current reservation (code, status, time), for the BCO's Ongoing and Completed rows.
      const reservations = new Map();
      await Promise.all(
        [...new Set(units.map((u) => u.reservationId).filter(Boolean))].map(async (reservationId) => {
          const { Item } = await db.send(new GetCommand({ TableName: RESERVATIONS_TABLE, Key: { reservationId } }));
          if (Item) {
            reservations.set(reservationId, {
              reservationId,
              confirmationCode: Item.confirmationCode,
              status: Item.status,
              startAt: orNull(Item.startAt),
              requestingUserName: orNull(Item.requestingUserName),
              requestingUserEmail: orNull(Item.requestingUserEmail),
            });
          }
        })
      );

      const items = [...groups.entries()].map(([key, list]) => {
        list.sort((a, b) => a.cargoUnitID.localeCompare(b.cargoUnitID));
        const { map } = currentAssignments(list);
        const mine = isTransportationCoordinator(user.role) ? map[assignmentKey(user.email)] ?? null : null;
        const first = list[0];
        const terminalIds = [...new Set(list.map((u) => u.terminalID).filter(Boolean))];
        return {
          billOfLading: key.startsWith("#") ? null : key,
          terminals: terminalIds.map((id) => ({ terminalId: id, name: names[id] ?? id })),
          vesselID: orNull(first.vesselID),
          arrivalDate: orNull(list.map((u) => u.arrivalDate).filter(Boolean).sort()[0]),
          bcoName: orNull(first.bcoName),
          bcoEmail: orNull(first.bcoEmail),
          // A TC sees only their own assignment; the BCO sees everyone's.
          assignments: mine ? assignmentList({ [user.email]: mine }) : user.role === BCO_ROLE ? assignmentList(map) : [],
          units: list.map((u) => viewFor(user, {
            cargoUnitID: u.cargoUnitID,
            containerStatus: u.containerStatus || "On-Ship",
            holds: activeHoldNames(u.holds),
            onHold: hasActiveHolds(u.holds),
            weight: orNull(u.weight),
            weightUnit: orNull(u.weightUnit),
            yardBlock: orNull(u.yardBlock),
            hazmatClass: orNull(u.hazmatClass),
            origin: orNull(u.origin),
            destination: orNull(u.destination),
            arrivalDate: orNull(u.arrivalDate),
            terminalId: orNull(u.terminalID),
            // Who reserved it (set when a reservation claims the unit) and the old status fields.
            transopName: orNull(u.transopName),
            transopEmail: orNull(u.transopEmail),
            reservationId: orNull(u.reservationId),
            reservation: (u.reservationId && reservations.get(u.reservationId)) || null,
            reservationStatus: orNull(u.reservationStatus),
            reservationDate: orNull(u.reservationDate),
            reservationTime: orNull(u.reservationTime),
            resPickupDate: orNull(u.resPickupDate),
          })),
        };
      });
      items.sort((a, b) => String(a.billOfLading ?? "~").localeCompare(String(b.billOfLading ?? "~")));
      return { statusCode: 200, body: { items, count: items.length } };
    });
  }

  // ---- BCO ------------------------------------------------------------------------------------------------

  async function assignBillOfLading(event) {
    return run(async () => {
      const user = await authenticate(event, verify);
      const body = parseBody(event);
      const { bl, units } = await loadForBco(user, body.billOfLading);
      const emails = [...new Set((Array.isArray(body.transopEmails) ? body.transopEmails : []).map(assignmentKey).filter(Boolean))];
      if (emails.length === 0) throw new HttpError(400, "Pick at least one Transportation Coordinator.");
      if (emails.length > MAX_TCS_PER_CALL) throw new HttpError(400, `Pick at most ${MAX_TCS_PER_CALL} Transportation Coordinators at a time.`);

      const { version, map } = currentAssignments(units);
      const nowIso = now().toISOString();
      const added = [];
      for (const email of emails) {
        const existing = map[email];
        // Already assigned and not declined: nothing to do. A TC who declined can be asked again.
        if (existing && existing.status !== BL_DECLINED) continue;
        const person = await lookupUser(email);
        if (!isTransportationCoordinator(person?.role)) {
          throw new HttpError(400, `${email} isn't a Transportation Coordinator.`);
        }
        map[email] = { email, name: person.name || email, status: BL_PENDING, assignedAt: nowIso, assignedBy: user.email };
        added.push(email);
      }
      if (added.length) await writeAssignments(units, map, version, sameBco);
      return { statusCode: 200, body: { billOfLading: bl, added, assignments: assignmentList(map) } };
    });
  }

  async function removeBillOfLadingAssignment(event) {
    return run(async () => {
      const user = await authenticate(event, verify);
      const body = parseBody(event);
      const { bl, units } = await loadForBco(user, body.billOfLading);
      const email = assignmentKey(body.transopEmail);
      const { version, map } = currentAssignments(units);
      if (!map[email]) throw new HttpError(404, "That Transportation Coordinator isn't assigned to this Bill of Lading.");
      delete map[email];
      await writeAssignments(units, map, version, sameBco);
      // Units they already reserved keep their reservation (the unit's own transopEmail); nothing else changes.
      return { statusCode: 200, body: { billOfLading: bl, assignments: assignmentList(map) } };
    });
  }

  // ---- TC -------------------------------------------------------------------------------------------------

  async function respondBillOfLadingAssignment(event) {
    return run(async () => {
      const user = await authenticate(event, verify);
      if (!isTransportationCoordinator(user.role)) throw new HttpError(403, "Only Transportation Coordinators can answer an assignment.");
      const body = parseBody(event);
      const decision = String(body.decision || "").toUpperCase();
      if (!["ACCEPT", "DECLINE"].includes(decision)) throw new HttpError(400, "The decision must be ACCEPT or DECLINE.");
      const bl = String(body.billOfLading || "").trim();
      const units = bl ? await loadUnits(bl) : [];
      const { version, map } = currentAssignments(units);
      const key = assignmentKey(user.email);
      const mine = map[key];
      if (!mine) throw new HttpError(404, "Bill of Lading not found.");
      if (units.length > MAX_BL_UNITS) throw new HttpError(400, `Bills of Lading with more than ${MAX_BL_UNITS} cargo units can't be answered yet.`);
      const status = decision === "ACCEPT" ? BL_ACCEPTED : BL_DECLINED;
      if (mine.status === status) return { statusCode: 200, body: { billOfLading: bl, status } };
      map[key] = { ...mine, status, respondedAt: now().toISOString(), ...(user.name ? { name: user.name } : {}) };
      await writeAssignments(units, map, version);
      return { statusCode: 200, body: { billOfLading: bl, status } };
    });
  }

  return { listBillsOfLading, assignBillOfLading, removeBillOfLadingAssignment, respondBillOfLadingAssignment };
}
