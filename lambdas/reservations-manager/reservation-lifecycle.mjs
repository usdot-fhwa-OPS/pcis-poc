// I-6, I-7, I-8: a visit's life after the Terminal Operator confirms it.
//
// Routes (wired in index.mjs):
//   GET  /listActiveReservations      the caller's visits: a TO's terminals, a TC's own requests, a BCO's cargo.
//                                     CONFIRMED and IN_PROGRESS ones, plus visits closed in the last 30 days
//                                     (DENIED, CANCELLED, NO_SHOW so their notes can be shown; COMPLETED for the
//                                     Completed tables' Bill of Lading, Confirmation Code and pickup time).
//   POST /recordReservationOutcome    TO: { reservationId, outcome, note?, startAt?, durationMins?, overtimeAccepted? }
//                                     outcome COMPLETED | NO_SHOW | CANCELLED | CHANGE_REQUESTED (a reschedule the
//                                     TO enters: auto-accepted, overtime when it's outside opening hours)
//   POST /requestReservationChange    TC: { reservationId, startAt, overtimeAccepted?, note? }  waits for the TO
//   POST /reviewReservationChange     TO: { reservationId, decision: ACCEPT | DECLINE, note?, reasonCode?,
//                                     gangIds?, equipmentUnitIds? }  On ACCEPT the TO may assign other gangs and
//                                     equipment units for the new time (checked as on Accept); without them the
//                                     visit keeps the ones it has. reasonCode: the Decline dialog's reason (KPIs).
//   POST /cancelReservation           TC: { reservationId, note? }  immediate
// Scheduled (EventBridge, every minute): startDueReservations() moves CONFIRMED visits to IN_PROGRESS at startAt.
//
// Stakeholder decisions (Dec 2026):
// - A visit is IN_PROGRESS automatically when its slot starts. Once the slot is over it "requires an outcome": the
//   TO marks Completed, No Show (note), Cancelled (note) or Change Requested (enters the new time). Denied is only a
//   review decision, never an outcome.
// - A driver running late calls the terminal: the TO reschedules (later that day, or after hours with overtime
//   charges accepted) or cancels, and the change is confirmed at once. A TC with an account can do the same
//   themselves: cancelling is immediate; a reschedule or overtime goes to the TO. While it waits the original
//   booking stands; the TO accepts (the visit moves) or declines (the original stays).
// - TC times follow the booking rules (not in the past, at most two weeks ahead, inside opening hours) unless they
//   accept overtime, which allows times outside opening hours. The TO's reschedules aren't limited to two weeks.
// - Every change writes one ReservationEvents row (STARTED, COMPLETED, NO_SHOW, CANCELLED, CHANGE_REQUESTED,
//   CHANGE_ACCEPTED, CHANGE_DECLINED) with who did it and the times involved, for the KPI story.
// - DENIED, CANCELLED and NO_SHOW give the cargo units back to the TC to request again; COMPLETED marks them
//   picked up. The old CargoUnits status fields are kept in step (bridge until the Ongoing views move over).

import { v4 as uuidv4 } from "uuid";
import { GetCommand, QueryCommand, ScanCommand, TransactWriteCommand } from "@aws-sdk/lib-dynamodb";
import {
  activeHoldNames,
  authenticate,
  HttpError,
  isTransportationCoordinator,
  legacyDateTime,
  loadTerminalHours,
  sameEmail,
  PAST_TOLERANCE_MS,
  CARGO_UNITS_TABLE,
  RESERVATIONS_TABLE,
  RESERVATION_EVENTS_TABLE,
  RESERVATION_MOVES_TABLE,
} from "./reservation-request.mjs";
import {
  createReservationReviewRoutes,
  isDescribedMove,
  releaseUnitUpdate,
  visitEquipmentTypes,
  LEGACY_CONFIRMED_STATUS,
  TERMINAL_OPERATOR_ROLE,
} from "./reservation-review.mjs";
import { isOutsideHours, windowProblem } from "./terminal-schedule.mjs";

const RESERVATION_MOVES_GSI = process.env.RESERVATION_MOVES_GSI || "GSI_reservationId";
export const LEGACY_PICKED_UP_STATUS = "Picked Up";
export const ACTIVE_STATUSES = ["CONFIRMED", "IN_PROGRESS"];
export const OUTCOMES = ["COMPLETED", "NO_SHOW", "CANCELLED", "CHANGE_REQUESTED"];
const CLOSED_WITH_NOTE = ["DENIED", "CANCELLED", "NO_SHOW"];
// Closed visits the list returns (for the same 30 days).
const RECENT_CLOSED = [...CLOSED_WITH_NOTE, "COMPLETED"];
const RECENT_CLOSED_DAYS = 30;
const MAX_NOTE_LENGTH = 500;
const MAX_DURATION_MINS = 1440;
const DAY_MS = 24 * 60 * 60 * 1000;

const ROLE_TO = "TERMINAL_OPERATOR";
const ROLE_TC = "TRANSPORTATION_COORDINATOR";
const REASON_CODE = /^[A-Z0-9_]{1,40}$/;

function parseBody(event) {
  try {
    return typeof event.body === "string" ? JSON.parse(event.body || "{}") : event.body || {};
  } catch {
    throw new HttpError(400, "The request body isn't valid JSON.");
  }
}

function cleanNote(value) {
  const note = String(value ?? "").trim();
  if (note.length > MAX_NOTE_LENGTH) throw new HttpError(400, `The note can be at most ${MAX_NOTE_LENGTH} characters.`);
  return note || undefined;
}

function parseStart(value, nowMs) {
  const start = new Date(value);
  if (!value || Number.isNaN(start.getTime())) throw new HttpError(400, "A new date and time is required.");
  if (start.getTime() < nowMs - PAST_TOLERANCE_MS) throw new HttpError(400, "The new time is in the past.");
  return start;
}

function parseDuration(value, fallback) {
  if (value === undefined || value === null || value === "") return Number(fallback);
  const mins = Number(value);
  if (!Number.isInteger(mins) || mins < 1 || mins > MAX_DURATION_MINS) {
    throw new HttpError(400, `Duration must be a whole number of minutes from 1 to ${MAX_DURATION_MINS}.`);
  }
  return mins;
}

const statusWord = (status) => String(status).toLowerCase().replace(/_/g, " ");

// What the screens show for a visit's notes once it's closed: the deny reason, or the cancel / no-show note.
function closedNote(r) {
  if (r.status === "DENIED") return { status: r.status, note: r.deniedReason ?? null, at: r.deniedAt ?? r.updatedAt, byRole: ROLE_TO };
  if (r.status === "CANCELLED") return { status: r.status, note: r.cancelNote ?? null, at: r.cancelledAt ?? r.updatedAt, byRole: r.cancelledByRole ?? null };
  if (r.status === "NO_SHOW") return { status: r.status, note: r.outcomeNote ?? null, at: r.outcomeAt ?? r.updatedAt, byRole: ROLE_TO };
  return null;
}

export function createReservationLifecycleRoutes({ db, response, verify, now = () => new Date() }) {
  // Gang and equipment unit lists and checks, shared with the review routes.
  const resources = createReservationReviewRoutes({ db, response, verify, now });

  async function run(fn) {
    try {
      const { statusCode, body } = await fn();
      return response(statusCode, body);
    } catch (err) {
      if (err instanceof HttpError) return response(err.statusCode, { message: err.message });
      throw err;
    }
  }

  async function transact(items, conflictMessage) {
    try {
      await db.send(new TransactWriteCommand({ TransactItems: items }));
    } catch (err) {
      if (err?.name === "TransactionCanceledException") throw new HttpError(409, conflictMessage);
      throw err;
    }
  }

  async function getReservation(reservationId) {
    if (!reservationId) throw new HttpError(400, "A reservationId is required.");
    const { Item } = await db.send(new GetCommand({ TableName: RESERVATIONS_TABLE, Key: { reservationId } }));
    return Item;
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

  // The visit's cargo units that still point at it (the BCO may have moved one on since).
  async function linkedUnits(reservation, moves) {
    const ids = moves.filter((m) => !isDescribedMove(m)).map((m) => m.cargoUnitID);
    const units = await Promise.all(
      ids.map(async (cargoUnitID) => (await db.send(new GetCommand({ TableName: CARGO_UNITS_TABLE, Key: { cargoUnitID } }))).Item)
    );
    return units.filter((u) => u?.reservationId === reservation.reservationId);
  }

  // A TO may act on visits at their own terminals; anything else looks like it doesn't exist.
  async function loadForOperator(event, reservationId) {
    const user = await authenticate(event, verify);
    if (user.role !== TERMINAL_OPERATOR_ROLE) throw new HttpError(403, "Only Terminal Operators can do this.");
    if (user.terminalIds.length === 0) throw new HttpError(403, "Your account isn't linked to a terminal.");
    const reservation = await getReservation(reservationId);
    if (!reservation || !user.terminalIds.includes(reservation.terminalId)) throw new HttpError(404, "Reservation not found.");
    return { user, reservation };
  }

  // A TC may act on their own requests only.
  async function loadForCoordinator(event, reservationId) {
    const user = await authenticate(event, verify);
    if (!isTransportationCoordinator(user.role)) throw new HttpError(403, "Only Transportation Coordinators can do this.");
    const reservation = await getReservation(reservationId);
    if (!reservation || !sameEmail(reservation.requestingUserEmail, user.email)) throw new HttpError(404, "Reservation not found.");
    return { user, reservation };
  }

  function requireActive(reservation) {
    if (!ACTIVE_STATUSES.includes(reservation.status)) {
      throw new HttpError(409, `This reservation is already ${statusWord(reservation.status)}.`);
    }
  }

  function newEvent(reservationId, type, actor, nowIso, data) {
    return { eventId: uuidv4(), reservationId, type, actorEmail: actor.email, actorRole: actor.role, createdAt: nowIso, data };
  }

  const eventPut = (event) => ({ Put: { TableName: RESERVATION_EVENTS_TABLE, Item: event } });

  const moveUpdates = (moves, reservationId, status, nowIso) =>
    moves.map((move) => ({
      Update: {
        TableName: RESERVATION_MOVES_TABLE,
        Key: { moveId: move.moveId },
        UpdateExpression: "SET #s = :s, updatedAt = :now",
        ConditionExpression: "reservationId = :rid",
        ExpressionAttributeNames: { "#s": "status" },
        ExpressionAttributeValues: { ":s": status, ":now": nowIso, ":rid": reservationId },
      },
    }));

  // The old CargoUnits fields for a visit at a (new) time: Pending Pick Up on that date and time.
  const rescheduledUnitUpdates = (units, reservation, startAt, timeZone, nowIso) => {
    const { reservationDate, reservationTime } = legacyDateTime(new Date(startAt), timeZone);
    return units.map((unit) => ({
      Update: {
        TableName: CARGO_UNITS_TABLE,
        Key: { cargoUnitID: unit.cargoUnitID },
        UpdateExpression:
          "SET reservationStatus = :s, reservationDate = :d, reservationTime = :t, updatedAt = :now, " +
          "isTransportationNotify = :yes, isBCONotify = :yes, isTerminalNotify = :no",
        ConditionExpression: "reservationId = :rid",
        ExpressionAttributeValues: {
          ":s": LEGACY_CONFIRMED_STATUS,
          ":d": reservationDate,
          ":t": reservationTime,
          ":now": nowIso,
          ":yes": true,
          ":no": false,
          ":rid": reservation.reservationId,
        },
      },
    }));
  };

  const pickedUpUnitUpdates = (units, reservation, timeZone, nowIso) =>
    units.map((unit) => ({
      Update: {
        TableName: CARGO_UNITS_TABLE,
        Key: { cargoUnitID: unit.cargoUnitID },
        UpdateExpression: "SET reservationStatus = :s, resPickupDate = :d, updatedAt = :now, isTransportationNotify = :yes, isBCONotify = :yes",
        ConditionExpression: "reservationId = :rid",
        ExpressionAttributeValues: {
          ":s": LEGACY_PICKED_UP_STATUS,
          ":d": legacyDateTime(new Date(nowIso), timeZone).reservationDate,
          ":now": nowIso,
          ":yes": true,
          ":rid": reservation.reservationId,
        },
      },
    }));

  // ---- Reads ----------------------------------------------------------------------------------------------

  async function listActiveReservations(event) {
    return run(async () => {
      const user = await authenticate(event, verify);
      const nowMs = now().getTime();
      const names = { "#s": "status" };
      const values = { ":cutoff": new Date(nowMs - RECENT_CLOSED_DAYS * DAY_MS).toISOString() };
      ACTIVE_STATUSES.forEach((s, i) => (values[`:a${i}`] = s));
      RECENT_CLOSED.forEach((s, i) => (values[`:c${i}`] = s));
      let scope;
      if (user.role === TERMINAL_OPERATOR_ROLE) {
        if (user.terminalIds.length === 0) throw new HttpError(403, "Your account isn't linked to a terminal.");
        user.terminalIds.forEach((t, i) => (values[`:t${i}`] = t));
        scope = `terminalId IN (${user.terminalIds.map((_, i) => `:t${i}`).join(", ")})`;
      } else if (isTransportationCoordinator(user.role)) {
        values[":me"] = user.email;
        scope = "requestingUserEmail = :me";
      } else {
        values[":me"] = user.email;
        scope = "contains(cargoOwnerEmails, :me)";
      }
      const filter =
        `${scope} AND (#s IN (${ACTIVE_STATUSES.map((_, i) => `:a${i}`).join(", ")}) OR ` +
        `(#s IN (${RECENT_CLOSED.map((_, i) => `:c${i}`).join(", ")}) AND updatedAt >= :cutoff))`;

      const reservations = [];
      let ExclusiveStartKey;
      do {
        const page = await db.send(
          new ScanCommand({ TableName: RESERVATIONS_TABLE, FilterExpression: filter, ExpressionAttributeNames: names, ExpressionAttributeValues: values, ExclusiveStartKey })
        );
        reservations.push(...(page.Items || []));
        ExclusiveStartKey = page.LastEvaluatedKey;
      } while (ExclusiveStartKey);

      // Equipment labels for every terminal on the list; a TO also gets each terminal's gangs and equipment units,
      // to assign when accepting a change.
      const isOperator = user.role === TERMINAL_OPERATOR_ROLE;
      const terminalIds = [...new Set([...reservations.map((r) => r.terminalId), ...(isOperator ? user.terminalIds : [])])];
      const byTerminal = Object.fromEntries(
        await Promise.all(terminalIds.map(async (t) => [t, await resources.terminalResources(t)]))
      );

      const items = await Promise.all(
        reservations.map(async (r) => {
          const moves = await loadMoves(r.reservationId);
          const active = ACTIVE_STATUSES.includes(r.status);
          // Each cargo unit's details for the dialogs' reservation box (as on the Requested tab).
          const units = await Promise.all(
            moves
              .filter((m) => !isDescribedMove(m))
              .map(async (m) => {
                const { Item: unit = {} } = await db.send(new GetCommand({ TableName: CARGO_UNITS_TABLE, Key: { cargoUnitID: m.cargoUnitID } }));
                return {
                  cargoUnitID: m.cargoUnitID,
                  weight: unit.weight ?? null,
                  weightUnit: unit.weightUnit ?? null,
                  yardBlock: unit.yardBlock ?? null,
                  hazmatClass: unit.hazmatClass ?? null,
                  containerStatus: unit.containerStatus ?? null,
                  holds: activeHoldNames(unit.holds),
                  bcoName: unit.bcoName ?? null,
                  bcoEmail: unit.bcoEmail ?? null,
                };
              })
          );
          const labels = byTerminal[r.terminalId]?.labels ?? {};
          let changeRequest = r.changeRequest ?? null;
          if (changeRequest?.startAt && changeRequest.endAt && isOperator && active) {
            // What's offline at the new time, so the Accept dialog can grey it out.
            const offline = await resources.offlineResources(r.terminalId, changeRequest.startAt, changeRequest.endAt);
            changeRequest = { ...changeRequest, offlineGangs: offline.gangs, offlineEquipmentUnits: offline.equipmentUnits };
          }
          return {
            reservationId: r.reservationId,
            confirmationCode: r.confirmationCode,
            status: r.status,
            terminalId: r.terminalId,
            startAt: r.startAt,
            endAt: r.endAt,
            durationMins: Number(r.durationMins),
            overtimeAccepted: Boolean(r.overtimeAccepted),
            modifiedByTerminal: Boolean(r.modifiedByTerminal),
            requestingUserEmail: r.requestingUserEmail,
            requestingUserName: r.requestingUserName ?? null,
            billOfLading: r.billOfLading || [...new Set(moves.map((m) => m.billOfLading).filter(Boolean))].join(", ") || null,
            cargoUnitIDs: moves.filter((m) => !isDescribedMove(m)).map((m) => m.cargoUnitID),
            units,
            cargoOwnerEmails: r.cargoOwnerEmails ?? [],
            equipment: visitEquipmentTypes(r, moves).map((equipmentType) => ({ equipmentType, label: labels[equipmentType] || equipmentType })),
            gangs: r.gangs ?? [],
            equipmentUnits: r.equipmentUnits ?? [],
            // Over and not yet resolved: the TO records what happened. A waiting change is answered first.
            requiresOutcome: active && !r.changeRequest && Date.parse(r.endAt) <= nowMs,
            changeRequest,
            lastChangeDecision: r.lastChangeDecision ?? null,
            closedNote: closedNote(r),
            completedAt: r.status === "COMPLETED" ? r.completedAt ?? r.outcomeAt ?? r.updatedAt : null,
            updatedAt: r.updatedAt,
          };
        })
      );
      items.sort((a, b) => String(a.startAt).localeCompare(String(b.startAt)));
      const body = { items, count: items.length };
      if (isOperator) {
        body.gangs = Object.fromEntries(user.terminalIds.map((t) => [t, byTerminal[t].gangs]));
        body.equipmentUnits = Object.fromEntries(user.terminalIds.map((t) => [t, byTerminal[t].equipmentUnits]));
      }
      return { statusCode: 200, body };
    });
  }

  // ---- Scheduled: CONFIRMED -> IN_PROGRESS -----------------------------------------------------------------

  async function startDueReservations() {
    const nowIso = now().toISOString();
    const due = [];
    let ExclusiveStartKey;
    do {
      const page = await db.send(
        new ScanCommand({
          TableName: RESERVATIONS_TABLE,
          FilterExpression: "#s = :confirmed AND startAt <= :now",
          ExpressionAttributeNames: { "#s": "status" },
          ExpressionAttributeValues: { ":confirmed": "CONFIRMED", ":now": nowIso },
          ExclusiveStartKey,
        })
      );
      due.push(...(page.Items || []));
      ExclusiveStartKey = page.LastEvaluatedKey;
    } while (ExclusiveStartKey);

    let started = 0;
    for (const reservation of due) {
      const moves = await loadMoves(reservation.reservationId);
      const items = [
        {
          Update: {
            TableName: RESERVATIONS_TABLE,
            Key: { reservationId: reservation.reservationId },
            UpdateExpression: "SET #s = :ip, startedAt = :start, updatedAt = :now",
            // Not if it was rescheduled or closed since the scan.
            ConditionExpression: "#s = :confirmed AND startAt = :start",
            ExpressionAttributeNames: { "#s": "status" },
            ExpressionAttributeValues: { ":ip": "IN_PROGRESS", ":confirmed": "CONFIRMED", ":start": reservation.startAt, ":now": nowIso },
          },
        },
        ...moveUpdates(moves, reservation.reservationId, "IN_PROGRESS", nowIso),
        eventPut(
          newEvent(reservation.reservationId, "STARTED", { email: "system", role: "SYSTEM" }, nowIso, {
            status: "IN_PROGRESS",
            previousStatus: "CONFIRMED",
            scheduledStartAt: reservation.startAt,
            scheduledEndAt: reservation.endAt,
          })
        ),
      ];
      try {
        await db.send(new TransactWriteCommand({ TransactItems: items }));
        started++;
      } catch (err) {
        if (err?.name !== "TransactionCanceledException") throw err;
      }
    }
    return { due: due.length, started };
  }

  // ---- TO: outcomes and reschedules ------------------------------------------------------------------------

  async function recordReservationOutcome(event) {
    return run(async () => {
      const body = parseBody(event);
      const { user, reservation } = await loadForOperator(event, body.reservationId);
      requireActive(reservation);
      const outcome = String(body.outcome || "").toUpperCase();
      if (!OUTCOMES.includes(outcome)) throw new HttpError(400, `Pick an outcome: ${OUTCOMES.join(", ")}.`);
      const note = cleanNote(body.note);
      const nowMs = now().getTime();
      const nowIso = new Date(nowMs).toISOString();
      const actor = { email: user.email, role: ROLE_TO };

      if (outcome === "CHANGE_REQUESTED") {
        return rescheduleByOperator({ reservation, body, note, actor, nowMs });
      }
      if ((outcome === "COMPLETED" || outcome === "NO_SHOW") && nowMs < Date.parse(reservation.startAt)) {
        throw new HttpError(400, `A visit can be marked ${statusWord(outcome)} once its slot has started.`);
      }

      const moves = await loadMoves(reservation.reservationId);
      const units = await linkedUnits(reservation, moves);
      const { timeZone } = await loadTerminalHours(db, reservation.terminalId);
      const values = { ":s": outcome, ":current": reservation.status, ":now": nowIso, ":by": user.email };
      let set = "#s = :s, outcomeAt = :now, outcomeBy = :by, updatedAt = :now";
      if (note) {
        set += outcome === "CANCELLED" ? ", cancelNote = :note" : ", outcomeNote = :note";
        values[":note"] = note;
      }
      if (outcome === "CANCELLED") {
        set += ", cancelledAt = :now, cancelledBy = :by, cancelledByRole = :role";
        values[":role"] = ROLE_TO;
      }
      if (outcome === "COMPLETED") set += ", completedAt = :now";

      const items = [
        {
          Update: {
            TableName: RESERVATIONS_TABLE,
            Key: { reservationId: reservation.reservationId },
            UpdateExpression: `SET ${set} REMOVE changeRequest, changeRequestId`,
            ConditionExpression: "#s = :current",
            ExpressionAttributeNames: { "#s": "status" },
            ExpressionAttributeValues: values,
          },
        },
        ...moveUpdates(moves, reservation.reservationId, outcome, nowIso),
        eventPut(
          newEvent(reservation.reservationId, outcome, actor, nowIso, {
            status: outcome,
            previousStatus: reservation.status,
            scheduledStartAt: reservation.startAt,
            scheduledEndAt: reservation.endAt,
            afterWindow: nowMs >= Date.parse(reservation.endAt),
            ...(note ? { note } : {}),
            ...(reservation.changeRequest ? { supersededChangeRequest: reservation.changeRequest } : {}),
          })
        ),
        ...(outcome === "COMPLETED"
          ? pickedUpUnitUpdates(units, reservation, timeZone, nowIso)
          : units.map((unit) => releaseUnitUpdate(unit, reservation, nowIso))),
      ];
      await transact(items, "This reservation was just changed by someone else. Refresh and try again.");
      return { statusCode: 200, body: { reservationId: reservation.reservationId, status: outcome } };
    });
  }

  // The TO's "Change Requested": the driver called to come later (or after hours with overtime). Auto-accepted.
  async function rescheduleByOperator({ reservation, body, note, actor, nowMs }) {
    const start = parseStart(body.startAt, nowMs);
    const durationMins = parseDuration(body.durationMins, reservation.durationMins);
    const startAt = start.toISOString();
    const endAt = new Date(start.getTime() + durationMins * 60_000).toISOString();
    if (startAt === reservation.startAt && durationMins === Number(reservation.durationMins)) {
      throw new HttpError(400, "That's the time it already has. Pick a new time.");
    }
    const hours = await loadTerminalHours(db, reservation.terminalId);
    const outside = isOutsideHours({ startAt, endAt, ...hours });
    if (outside && !body.overtimeAccepted) {
      throw new HttpError(400, "That time is outside opening hours. Confirm the driver accepted overtime charges, or pick a time within opening hours.");
    }
    const overtimeAccepted = outside;
    const nowIso = new Date(nowMs).toISOString();
    const moves = await loadMoves(reservation.reservationId);
    const units = await linkedUnits(reservation, moves);
    const before = { startAt: reservation.startAt, endAt: reservation.endAt, durationMins: Number(reservation.durationMins) };
    const after = { startAt, endAt, durationMins };
    // Like a deny reason, the TO's note is kept on the reservation (guests see it on the tracking page). A reschedule
    // without a note clears the last one.
    const noteValues = note ? { ":rnote": note } : {};

    const items = [
      {
        Update: {
          TableName: RESERVATIONS_TABLE,
          Key: { reservationId: reservation.reservationId },
          UpdateExpression:
            "SET #s = :confirmed, startAt = :start, endAt = :end, durationMins = :dur, overtimeAccepted = :ot, " +
            "modifiedByTerminal = :yes, rescheduledAt = :now, rescheduledBy = :by, updatedAt = :now" +
            (note ? ", rescheduleNote = :rnote REMOVE changeRequest, changeRequestId" : " REMOVE changeRequest, changeRequestId, rescheduleNote"),
          ConditionExpression: "#s = :current",
          ExpressionAttributeNames: { "#s": "status" },
          ExpressionAttributeValues: {
            ":confirmed": "CONFIRMED",
            ":current": reservation.status,
            ":start": startAt,
            ":end": endAt,
            ":dur": durationMins,
            ":ot": overtimeAccepted,
            ":yes": true,
            ":now": nowIso,
            ":by": actor.email,
            ...noteValues,
          },
        },
      },
      ...moveUpdates(moves, reservation.reservationId, "CONFIRMED", nowIso),
      eventPut(
        newEvent(reservation.reservationId, "CHANGE_REQUESTED", actor, nowIso, {
          status: "CONFIRMED",
          previousStatus: reservation.status,
          requestedBy: ROLE_TO,
          resolution: "RESCHEDULED",
          before,
          after,
          overtimeAccepted,
          afterWindow: nowMs >= Date.parse(reservation.endAt),
          ...(note ? { note } : {}),
          ...(reservation.changeRequest ? { supersededChangeRequest: reservation.changeRequest } : {}),
        })
      ),
      ...rescheduledUnitUpdates(units, reservation, startAt, hours.timeZone, nowIso),
    ];
    await transact(items, "This reservation was just changed by someone else. Refresh and try again.");
    return { statusCode: 200, body: { reservationId: reservation.reservationId, status: "CONFIRMED", startAt, endAt, durationMins, overtimeAccepted } };
  }

  // ---- TC: change request and cancel -----------------------------------------------------------------------

  async function requestReservationChange(event) {
    return run(async () => {
      const body = parseBody(event);
      const { user, reservation } = await loadForCoordinator(event, body.reservationId);
      requireActive(reservation);
      if (reservation.changeRequest) {
        throw new HttpError(409, "You've already asked for a change to this reservation. Wait for the terminal's answer.");
      }
      const note = cleanNote(body.note);
      const nowMs = now().getTime();
      const start = parseStart(body.startAt, nowMs);
      const durationMins = Number(reservation.durationMins);
      const startAt = start.toISOString();
      const endAt = new Date(start.getTime() + durationMins * 60_000).toISOString();
      if (startAt === reservation.startAt) throw new HttpError(400, "That's the time it already has. Pick a new time.");

      const hours = await loadTerminalHours(db, reservation.terminalId);
      const nowDate = new Date(nowMs);
      // Overtime lifts the opening-hours rule, never the two-week limit.
      const horizon = windowProblem({ startAt, endAt, now: nowDate, timeZone: hours.timeZone, weeklyHours: null, closures: {} });
      if (horizon) throw new HttpError(400, horizon);
      const outside = windowProblem({ startAt, endAt, now: nowDate, ...hours });
      if (outside && !body.overtimeAccepted) {
        throw new HttpError(400, `${outside} To come after hours, accept the overtime charges.`);
      }
      const overtimeAccepted = Boolean(outside);
      const nowIso = nowDate.toISOString();
      const changeRequestId = uuidv4();
      const changeRequest = {
        changeRequestId,
        startAt,
        endAt,
        durationMins,
        overtimeAccepted,
        ...(note ? { note } : {}),
        requestedAt: nowIso,
        requestedBy: user.email,
        ...(user.name ? { requestedByName: user.name } : {}),
      };
      await transact(
        [
          {
            Update: {
              TableName: RESERVATIONS_TABLE,
              Key: { reservationId: reservation.reservationId },
              UpdateExpression: "SET changeRequest = :cr, changeRequestId = :cid, updatedAt = :now",
              ConditionExpression: "#s = :current AND attribute_not_exists(changeRequestId)",
              ExpressionAttributeNames: { "#s": "status" },
              ExpressionAttributeValues: { ":cr": changeRequest, ":cid": changeRequestId, ":current": reservation.status, ":now": nowIso },
            },
          },
          eventPut(
            newEvent(reservation.reservationId, "CHANGE_REQUESTED", { email: user.email, role: ROLE_TC }, nowIso, {
              status: reservation.status,
              requestedBy: ROLE_TC,
              pending: true,
              changeRequestId,
              before: { startAt: reservation.startAt, endAt: reservation.endAt },
              after: { startAt, endAt, durationMins },
              overtimeAccepted,
              ...(note ? { note } : {}),
            })
          ),
        ],
        "This reservation was just changed. Refresh and try again."
      );
      return { statusCode: 200, body: { reservationId: reservation.reservationId, changeRequest } };
    });
  }

  async function cancelReservation(event) {
    return run(async () => {
      const body = parseBody(event);
      const { user, reservation } = await loadForCoordinator(event, body.reservationId);
      if (![...ACTIVE_STATUSES, "REQUESTED"].includes(reservation.status)) {
        throw new HttpError(409, `This reservation is already ${statusWord(reservation.status)}.`);
      }
      const note = cleanNote(body.note);
      const nowMs = now().getTime();
      const nowIso = new Date(nowMs).toISOString();
      const moves = await loadMoves(reservation.reservationId);
      const units = await linkedUnits(reservation, moves);
      const values = { ":s": "CANCELLED", ":current": reservation.status, ":now": nowIso, ":by": user.email, ":role": ROLE_TC };
      let set = "#s = :s, cancelledAt = :now, cancelledBy = :by, cancelledByRole = :role, updatedAt = :now";
      if (note) {
        set += ", cancelNote = :note";
        values[":note"] = note;
      }
      await transact(
        [
          {
            Update: {
              TableName: RESERVATIONS_TABLE,
              Key: { reservationId: reservation.reservationId },
              UpdateExpression: `SET ${set} REMOVE changeRequest, changeRequestId`,
              ConditionExpression: "#s = :current",
              ExpressionAttributeNames: { "#s": "status" },
              ExpressionAttributeValues: values,
            },
          },
          ...moveUpdates(moves, reservation.reservationId, "CANCELLED", nowIso),
          eventPut(
            newEvent(reservation.reservationId, "CANCELLED", { email: user.email, role: ROLE_TC }, nowIso, {
              status: "CANCELLED",
              previousStatus: reservation.status,
              scheduledStartAt: reservation.startAt,
              scheduledEndAt: reservation.endAt,
              afterWindow: nowMs >= Date.parse(reservation.endAt),
              ...(note ? { note } : {}),
            })
          ),
          ...units.map((unit) => releaseUnitUpdate(unit, reservation, nowIso)),
        ],
        "This reservation was just changed by the terminal. Refresh and try again."
      );
      return { statusCode: 200, body: { reservationId: reservation.reservationId, status: "CANCELLED" } };
    });
  }

  // ---- TO: answer a TC's change ----------------------------------------------------------------------------

  async function reviewReservationChange(event) {
    return run(async () => {
      const body = parseBody(event);
      const { user, reservation } = await loadForOperator(event, body.reservationId);
      requireActive(reservation);
      const change = reservation.changeRequest;
      if (!change) throw new HttpError(409, "There's no change waiting for review on this reservation.");
      const decision = String(body.decision || "").toUpperCase();
      if (!["ACCEPT", "DECLINE"].includes(decision)) throw new HttpError(400, "The decision must be ACCEPT or DECLINE.");
      const note = cleanNote(body.note);
      const reasonCode = body.reasonCode ? String(body.reasonCode) : undefined;
      if (reasonCode && !REASON_CODE.test(reasonCode)) throw new HttpError(400, "That reason code isn't valid.");
      const nowMs = now().getTime();
      const nowIso = new Date(nowMs).toISOString();
      const actor = { email: user.email, role: ROLE_TO };
      // Stored without the offline lists listActiveReservations adds.
      const requested = { ...change };
      // The record that a modification was requested and how it was answered, with the time the visit had before.
      const lastChangeDecision = {
        decision,
        ...(note ? { note } : {}),
        ...(reasonCode ? { reasonCode } : {}),
        at: nowIso,
        by: user.email,
        requested,
        previousStartAt: reservation.startAt,
        previousEndAt: reservation.endAt,
      };
      const condition = "#s = :current AND changeRequestId = :cid";

      if (decision === "DECLINE") {
        await transact(
          [
            {
              Update: {
                TableName: RESERVATIONS_TABLE,
                Key: { reservationId: reservation.reservationId },
                UpdateExpression: "SET lastChangeDecision = :d, updatedAt = :now REMOVE changeRequest, changeRequestId",
                ConditionExpression: condition,
                ExpressionAttributeNames: { "#s": "status" },
                ExpressionAttributeValues: { ":d": lastChangeDecision, ":now": nowIso, ":current": reservation.status, ":cid": change.changeRequestId },
              },
            },
            eventPut(
              newEvent(reservation.reservationId, "CHANGE_DECLINED", actor, nowIso, {
                status: reservation.status,
                changeRequestId: change.changeRequestId,
                requested: { startAt: change.startAt, endAt: change.endAt, overtimeAccepted: Boolean(change.overtimeAccepted) },
                ...(note ? { note } : {}),
                ...(reasonCode ? { reasonCode } : {}),
              })
            ),
          ],
          "This reservation was just changed. Refresh and try again."
        );
        return { statusCode: 200, body: { reservationId: reservation.reservationId, status: reservation.status, decision } };
      }

      if (Date.parse(change.startAt) < nowMs - PAST_TOLERANCE_MS) {
        throw new HttpError(409, "The requested time has already passed. Decline it, or reschedule the visit yourself.");
      }
      const { timeZone } = await loadTerminalHours(db, reservation.terminalId);
      const moves = await loadMoves(reservation.reservationId);
      const units = await linkedUnits(reservation, moves);
      // A different time can need different gangs and equipment units. Without them the visit keeps its own.
      const reassign = body.gangIds !== undefined || body.equipmentUnitIds !== undefined;
      const assigned = reassign
        ? await resources.resolveVisitResources({
            body: { gangIds: body.gangIds ?? [], equipmentUnitIds: body.equipmentUnitIds ?? [] },
            terminalId: reservation.terminalId,
            startAt: change.startAt,
            endAt: change.endAt,
            equipmentTypes: visitEquipmentTypes(reservation, moves),
          })
        : null;
      const acceptValues = {
        ":confirmed": "CONFIRMED",
        ":start": change.startAt,
        ":end": change.endAt,
        ":dur": Number(change.durationMins),
        ":ot": Boolean(change.overtimeAccepted),
        ":d": lastChangeDecision,
        ":now": nowIso,
        ":current": reservation.status,
        ":cid": change.changeRequestId,
      };
      let acceptSet =
        "#s = :confirmed, startAt = :start, endAt = :end, durationMins = :dur, overtimeAccepted = :ot, " +
        "lastChangeDecision = :d, updatedAt = :now";
      if (assigned) {
        acceptSet += ", gangs = :gangs, equipmentUnits = :units";
        acceptValues[":gangs"] = assigned.gangs;
        acceptValues[":units"] = assigned.equipmentUnits;
      }
      await transact(
        [
          {
            Update: {
              TableName: RESERVATIONS_TABLE,
              Key: { reservationId: reservation.reservationId },
              // The visit moves again, so an earlier reschedule note no longer applies.
              UpdateExpression: `SET ${acceptSet} REMOVE changeRequest, changeRequestId, rescheduleNote`,
              ConditionExpression: condition,
              ExpressionAttributeNames: { "#s": "status" },
              ExpressionAttributeValues: acceptValues,
            },
          },
          ...moveUpdates(moves, reservation.reservationId, "CONFIRMED", nowIso),
          eventPut(
            newEvent(reservation.reservationId, "CHANGE_ACCEPTED", actor, nowIso, {
              status: "CONFIRMED",
              previousStatus: reservation.status,
              changeRequestId: change.changeRequestId,
              before: { startAt: reservation.startAt, endAt: reservation.endAt },
              after: { startAt: change.startAt, endAt: change.endAt, durationMins: Number(change.durationMins) },
              overtimeAccepted: Boolean(change.overtimeAccepted),
              ...(assigned
                ? {
                    gangs: assigned.gangs,
                    equipmentUnits: assigned.equipmentUnits,
                    previousGangs: reservation.gangs ?? [],
                    previousEquipmentUnits: reservation.equipmentUnits ?? [],
                  }
                : {}),
              ...(note ? { note } : {}),
            })
          ),
          ...rescheduledUnitUpdates(units, reservation, change.startAt, timeZone, nowIso),
        ],
        "This reservation was just changed. Refresh and try again."
      );
      return { statusCode: 200, body: { reservationId: reservation.reservationId, status: "CONFIRMED", decision, startAt: change.startAt, endAt: change.endAt } };
    });
  }

  return {
    listActiveReservations,
    startDueReservations,
    recordReservationOutcome,
    requestReservationChange,
    cancelReservation,
    reviewReservationChange,
  };
}
