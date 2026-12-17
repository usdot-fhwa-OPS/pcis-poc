// X-2 Export booking assignment (Dec 2026): the export side of Bill of Lading assignment. The BCO assigns an export
// booking to one or more Transportation Coordinators; each TC accepts or declines it once. Those who accept will
// request drop-offs for its cargo units (X-3). The Terminal Operator sees the bookings for their terminals.
//
// Routes (wired in index.mjs):
//   GET  /listExportBookings                   BCO: their bookings. TC: the ones assigned to them. TO: their terminals'.
//   POST /assignExportBooking                  BCO: { terminalId, bookingNumber, transopEmails: [...] }  adds TCs (PENDING)
//   POST /removeExportBookingAssignment        BCO: { terminalId, bookingNumber, transopEmail }
//   POST /respondExportBookingAssignment       TC:  { terminalId, bookingNumber, decision: ACCEPT | DECLINE }
//
// Storage: the ExportBookings table, one row per booking, keyed terminalId + bookingNumber. Its fields follow the
// Port of Virginia export booking API (GET /export-booking): shippingLine, shippingLineScac, vesselName,
// outboundVoyageNumber, beginReceiveDate, vessel ETA/ATA/ETD/ATD, canceledDate, lineItems [{ type, quantity }] and
// cargoUnits [{ cargoUnitID, cargoType, ... }] (the API's "containers"; general cargo has units and pieces). PCIS adds
// who the booking belongs to (bcoEmail, bcoName), where it came from (source) and the assignments:
//   assignments: { "<tc email, lower case>": { email, name, status: PENDING | ACCEPTED | DECLINED, assignedAt,
//                  assignedBy, respondedAt? } }
// plus assignmentsVersion; every change is conditioned on the version, so two changes at once can't overwrite each
// other (the second gets a 409 and retries). Bookings are entered by hand or seeded until X-1 adds booking entry.
//
// Drop-offs (example data until X-3 builds the requests): a booking row can carry the drop-off reservations its TCs
// made for its units, read-only for now:
//   dropOffs: [{ reservationId, confirmationCode, status: REQUESTED | CONFIRMED | IN_PROGRESS | COMPLETED | DENIED |
//                CANCELLED | NO_SHOW, transopEmail, transopName, startAt (ISO), durationMins, cargoUnitIDs: [...],
//                requestedAt, completedAt?, changeRequest?: { startAt, note, requestedAt } }]
// A TC sees only their own drop-offs; units on another TC's open drop-off come back marked reservedByOther.

import { GetCommand, QueryCommand, ScanCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { assignmentKey, authenticate, isTransportationCoordinator, sameEmail, HttpError, BERTH_CONFIG_TABLE } from "./reservation-request.mjs";
import { cognitoUserLookup } from "./reservation-tracking.mjs";
import { BCO_ROLE, BL_ACCEPTED, BL_DECLINED, BL_PENDING } from "./bill-of-lading.mjs";

export const EXPORT_BOOKINGS_TABLE = process.env.EXPORT_BOOKINGS_TABLE || "ExportBookings";
export const TERMINAL_OPERATOR_ROLE = "Terminal Operator";
const MAX_TCS_PER_CALL = 20;

const orNull = (v) => (v === undefined || v === "" ? null : v);

function parseBody(event) {
  try {
    return typeof event.body === "string" ? JSON.parse(event.body || "{}") : event.body || {};
  } catch {
    throw new HttpError(400, "The request body isn't valid JSON.");
  }
}

function bookingKey(body) {
  const terminalId = String(body.terminalId || "").trim();
  const bookingNumber = String(body.bookingNumber || "").trim();
  if (!terminalId || !bookingNumber) throw new HttpError(400, "A terminal and a booking number are required.");
  return { terminalId, bookingNumber };
}

export function assignmentList(map) {
  return Object.values(map || {})
    .map((a) => ({
      email: a.email,
      name: a.name ?? null,
      status: a.status,
      assignedAt: a.assignedAt ?? null,
      respondedAt: a.respondedAt ?? null,
    }))
    .sort((a, b) => String(a.assignedAt).localeCompare(String(b.assignedAt)));
}

// Drop-off statuses that keep a unit on the drop-off (a denied, cancelled or no-show one frees it).
export const HOLDING_DROP_OFF_STATUSES = ["REQUESTED", "CONFIRMED", "IN_PROGRESS", "COMPLETED"];

const dropOffView = (d) => ({
  reservationId: d.reservationId,
  confirmationCode: d.confirmationCode,
  status: d.status,
  transopEmail: orNull(d.transopEmail),
  transopName: orNull(d.transopName),
  startAt: orNull(d.startAt),
  durationMins: Number(d.durationMins) || null,
  cargoUnitIDs: [...(d.cargoUnitIDs || [])].sort(),
  requestedAt: orNull(d.requestedAt),
  completedAt: orNull(d.completedAt),
  changeRequest: d.changeRequest
    ? { startAt: d.changeRequest.startAt, note: orNull(d.changeRequest.note), requestedAt: orNull(d.changeRequest.requestedAt) }
    : null,
});

const unitView = (u) => ({
  cargoUnitID: u.cargoUnitID,
  cargoType: orNull(u.cargoType),
  description: orNull(u.description),
  weight: orNull(u.weight),
  weightUnit: orNull(u.weightUnit),
  hazmatClass: orNull(u.hazmatClass),
  // When the unit came through the gate, and when it was loaded (from the port's API; null until then).
  inTime: orNull(u.inTime),
  vesselLoadTime: orNull(u.vesselLoadTime),
});

export function createExportBookingRoutes({ db, response, verify, now = () => new Date(), lookupUser = cognitoUserLookup() }) {
  async function run(fn) {
    try {
      const { statusCode, body } = await fn();
      return response(statusCode, body);
    } catch (err) {
      if (err instanceof HttpError) return response(err.statusCode, { message: err.message });
      if (err?.name === "ConditionalCheckFailedException") {
        return response(409, { message: "This booking was just changed by someone else. Refresh and try again." });
      }
      throw err;
    }
  }

  async function scanBookings(FilterExpression, ExpressionAttributeNames, ExpressionAttributeValues) {
    const items = [];
    let ExclusiveStartKey;
    do {
      const page = await db.send(
        new ScanCommand({ TableName: EXPORT_BOOKINGS_TABLE, FilterExpression, ExpressionAttributeNames, ExpressionAttributeValues, ExclusiveStartKey })
      );
      items.push(...(page.Items || []));
      ExclusiveStartKey = page.LastEvaluatedKey;
    } while (ExclusiveStartKey);
    return items;
  }

  async function queryTerminal(terminalId) {
    const items = [];
    let ExclusiveStartKey;
    do {
      const page = await db.send(
        new QueryCommand({
          TableName: EXPORT_BOOKINGS_TABLE,
          KeyConditionExpression: "terminalId = :t",
          ExpressionAttributeValues: { ":t": terminalId },
          ExclusiveStartKey,
        })
      );
      items.push(...(page.Items || []));
      ExclusiveStartKey = page.LastEvaluatedKey;
    } while (ExclusiveStartKey);
    return items;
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

  async function loadBooking(key) {
    const { Item } = await db.send(new GetCommand({ TableName: EXPORT_BOOKINGS_TABLE, Key: key }));
    return Item ?? null;
  }

  // The BCO's booking, refusing one that isn't theirs.
  async function loadForBco(user, body) {
    if (user.role !== BCO_ROLE) throw new HttpError(403, "Only Beneficiary Cargo Owners can assign export bookings.");
    const key = bookingKey(body);
    const booking = await loadBooking(key);
    if (!booking || !sameEmail(booking.bcoEmail, user.email)) throw new HttpError(404, "Export booking not found.");
    return { key, booking };
  }

  // Saves the new map, or nothing if the booking changed since it was read.
  async function writeAssignments(key, booking, map, extra = {}) {
    const version = Number(booking.assignmentsVersion ?? 0);
    const values = { ":m": map, ":v": version + 1, ":now": now().toISOString(), ...extra.values };
    let condition = booking.assignmentsVersion === undefined ? "attribute_not_exists(assignmentsVersion)" : "assignmentsVersion = :cur";
    if (booking.assignmentsVersion !== undefined) values[":cur"] = booking.assignmentsVersion;
    if (extra.condition) condition += ` AND ${extra.condition}`;
    await db.send(
      new UpdateCommand({
        TableName: EXPORT_BOOKINGS_TABLE,
        Key: key,
        UpdateExpression: "SET assignments = :m, assignmentsVersion = :v, updatedAt = :now",
        ConditionExpression: condition,
        ExpressionAttributeValues: values,
      })
    );
  }

  // ---- Reads ----------------------------------------------------------------------------------------------

  async function listExportBookings(event) {
    return run(async () => {
      const user = await authenticate(event, verify);
      let bookings;
      if (user.role === BCO_ROLE) {
        bookings = await scanBookings("bcoEmail = :me", undefined, { ":me": user.email });
      } else if (isTransportationCoordinator(user.role)) {
        bookings = await scanBookings("attribute_exists(assignments.#me)", { "#me": assignmentKey(user.email) }, undefined);
      } else if (user.role === TERMINAL_OPERATOR_ROLE) {
        bookings = (await Promise.all(user.terminalIds.map(queryTerminal))).flat();
      } else {
        throw new HttpError(403, "Only BCOs, Transportation Coordinators and Terminal Operators see export bookings.");
      }

      const names = await terminalNames(new Set(bookings.map((b) => b.terminalId)));
      const items = bookings.map((b) => {
        const map = b.assignments || {};
        const isTc = isTransportationCoordinator(user.role);
        const mine = isTc ? map[assignmentKey(user.email)] ?? null : null;
        const allDropOffs = b.dropOffs || [];
        const ownDropOffs = isTc ? allDropOffs.filter((d) => sameEmail(d.transopEmail, user.email)) : allDropOffs;
        // For a TC: units another TC has on an open drop-off, so they aren't offered as still to drop off.
        const takenByOther = new Set(
          isTc
            ? allDropOffs
                .filter((d) => !sameEmail(d.transopEmail, user.email) && HOLDING_DROP_OFF_STATUSES.includes(d.status))
                .flatMap((d) => d.cargoUnitIDs || [])
            : []
        );
        return {
          terminalId: b.terminalId,
          terminalName: names[b.terminalId] ?? b.terminalId,
          bookingNumber: b.bookingNumber,
          shippingLine: orNull(b.shippingLine),
          shippingLineScac: orNull(b.shippingLineScac),
          vesselName: orNull(b.vesselName),
          outboundVoyageNumber: orNull(b.outboundVoyageNumber),
          beginReceiveDate: orNull(b.beginReceiveDate),
          vesselEtaDate: orNull(b.vesselEtaDate),
          vesselEtdDate: orNull(b.vesselEtdDate),
          canceledDate: orNull(b.canceledDate),
          lineItems: (b.lineItems || []).map((li) => ({ type: li.type, quantity: Number(li.quantity) || 0 })),
          cargoUnits: (b.cargoUnits || [])
            .map((u) => ({ ...unitView(u), ...(isTc ? { reservedByOther: takenByOther.has(u.cargoUnitID) } : {}) }))
            .sort((x, y) => x.cargoUnitID.localeCompare(y.cargoUnitID)),
          dropOffs: ownDropOffs.map(dropOffView).sort((x, y) => String(x.startAt).localeCompare(String(y.startAt))),
          bcoName: orNull(b.bcoName),
          bcoEmail: orNull(b.bcoEmail),
          // A TC sees only their own assignment; the BCO and the TO see everyone's.
          assignments: mine ? assignmentList({ [user.email]: mine }) : isTc ? [] : assignmentList(map),
        };
      });
      items.sort((a, b) => a.bookingNumber.localeCompare(b.bookingNumber) || a.terminalId.localeCompare(b.terminalId));
      return { statusCode: 200, body: { items, count: items.length } };
    });
  }

  // ---- BCO ------------------------------------------------------------------------------------------------

  async function assignExportBooking(event) {
    return run(async () => {
      const user = await authenticate(event, verify);
      const body = parseBody(event);
      const { key, booking } = await loadForBco(user, body);
      if (booking.canceledDate) throw new HttpError(409, `Booking ${key.bookingNumber} was cancelled by the shipping line.`);
      const emails = [...new Set((Array.isArray(body.transopEmails) ? body.transopEmails : []).map(assignmentKey).filter(Boolean))];
      if (emails.length === 0) throw new HttpError(400, "Pick at least one Transportation Coordinator.");
      if (emails.length > MAX_TCS_PER_CALL) throw new HttpError(400, `Pick at most ${MAX_TCS_PER_CALL} Transportation Coordinators at a time.`);

      const map = { ...(booking.assignments || {}) };
      const nowIso = now().toISOString();
      const added = [];
      for (const email of emails) {
        const existing = map[email];
        // Already assigned and not declined: nothing to do. A TC who declined can be asked again.
        if (existing && existing.status !== BL_DECLINED) continue;
        const person = await lookupUser(email);
        if (!isTransportationCoordinator(person?.role)) throw new HttpError(400, `${email} isn't a Transportation Coordinator.`);
        map[email] = { email, name: person.name || email, status: BL_PENDING, assignedAt: nowIso, assignedBy: user.email };
        added.push(email);
      }
      if (added.length) await writeAssignments(key, booking, map, { condition: "bcoEmail = :bco", values: { ":bco": booking.bcoEmail } });
      return { statusCode: 200, body: { ...key, added, assignments: assignmentList(map) } };
    });
  }

  async function removeExportBookingAssignment(event) {
    return run(async () => {
      const user = await authenticate(event, verify);
      const body = parseBody(event);
      const { key, booking } = await loadForBco(user, body);
      const email = assignmentKey(body.transopEmail);
      const map = { ...(booking.assignments || {}) };
      if (!map[email]) throw new HttpError(404, "That Transportation Coordinator isn't assigned to this booking.");
      delete map[email];
      await writeAssignments(key, booking, map, { condition: "bcoEmail = :bco", values: { ":bco": booking.bcoEmail } });
      return { statusCode: 200, body: { ...key, assignments: assignmentList(map) } };
    });
  }

  // ---- TC -------------------------------------------------------------------------------------------------

  async function respondExportBookingAssignment(event) {
    return run(async () => {
      const user = await authenticate(event, verify);
      if (!isTransportationCoordinator(user.role)) throw new HttpError(403, "Only Transportation Coordinators can answer an assignment.");
      const body = parseBody(event);
      const decision = String(body.decision || "").toUpperCase();
      if (!["ACCEPT", "DECLINE"].includes(decision)) throw new HttpError(400, "The decision must be ACCEPT or DECLINE.");
      const key = bookingKey(body);
      const booking = await loadBooking(key);
      const me = assignmentKey(user.email);
      const mine = booking?.assignments?.[me];
      if (!mine) throw new HttpError(404, "Export booking not found.");
      const status = decision === "ACCEPT" ? BL_ACCEPTED : BL_DECLINED;
      if (mine.status === status) return { statusCode: 200, body: { ...key, status } };
      const map = { ...booking.assignments, [me]: { ...mine, status, respondedAt: now().toISOString(), ...(user.name ? { name: user.name } : {}) } };
      await writeAssignments(key, booking, map);
      return { statusCode: 200, body: { ...key, status } };
    });
  }

  return { listExportBookings, assignExportBooking, removeExportBookingAssignment, respondExportBookingAssignment };
}
