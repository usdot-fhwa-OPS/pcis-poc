// Terminal Operator schedule calendar: a terminal's visits in a time window, for the /schedule page's month and
// week views.
//
// It shows what the Cargo Reservations "Ongoing" tab shows: cargo waiting to be moved. A visit is listed when it's
// CONFIRMED or IN_PROGRESS, and only with its moves (import or export) whose cargo unit is "Pending Pick Up" or
// "Late for Pick Up" on that visit (the old CargoUnits status the Ongoing tab reads). A visit with none is left out.

import { GetCommand, QueryCommand, ScanCommand } from "@aws-sdk/lib-dynamodb";
import {
  authenticate,
  HttpError,
  BERTH_CONFIG_TABLE,
  CARGO_UNITS_TABLE,
  RESERVATIONS_TABLE,
  RESERVATION_MOVES_TABLE,
  TERMINAL_RESOURCES_TABLE,
  TERMINAL_TIME_ZONE,
} from "./reservation-request.mjs";
import { visitEquipmentTypes, TERMINAL_OPERATOR_ROLE } from "./reservation-review.mjs";
import { cognitoUserLookup } from "./reservation-tracking.mjs";

export const RESERVATIONS_TERMINAL_START_GSI = process.env.RESERVATIONS_TERMINAL_START_GSI || "GSI_terminalId_startAt";
const RESERVATION_MOVES_GSI = process.env.RESERVATION_MOVES_GSI || "GSI_reservationId";

// A month view shows up to six weeks
export const MAX_RANGE_DAYS = 45;
// A visit lasts at most a day
const MAX_VISIT_MS = 24 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
export const ONGOING_STATUSES = ["CONFIRMED", "IN_PROGRESS"];
// The Ongoing tab's CargoUnits.reservationStatus values (cargo-units-manager fetchTerminalOpOnGoing).
export const PENDING_PICKUP = "Pending Pick Up";
export const LATE_FOR_PICKUP = "Late for Pick Up";
const ONGOING_UNIT_STATUSES = [PENDING_PICKUP, LATE_FOR_PICKUP];

export const IMPORT = "IMPORT";
export const EXPORT = "EXPORT";
export const MIXED = "MIXED";

// A move's direction: the stored one, else from its move type (a pickup takes import cargo out of the terminal).
export function moveDirection(move) {
  const stored = String(move?.direction || "").toUpperCase();
  if (stored === IMPORT || stored === EXPORT) return stored;
  return String(move?.moveType || "PICKUP").toUpperCase() === "PICKUP" ? IMPORT : EXPORT;
}

// The visit's direction: IMPORT or EXPORT when all its moves agree, MIXED otherwise.
export function visitDirection(moves) {
  const directions = new Set(moves.map(moveDirection));
  if (directions.size === 0) return IMPORT;
  return directions.size === 1 ? [...directions][0] : MIXED;
}

// Whether a cargo unit is on the Ongoing tab for this visit. Units written before reservationId was stored on them
// count when their status matches.
export function isOngoingUnit(unit, reservationId) {
  if (!unit || !ONGOING_UNIT_STATUSES.includes(unit.reservationStatus)) return false;
  return !unit.reservationId || unit.reservationId === reservationId;
}

function parseInstant(value, name) {
  const ms = Date.parse(value ?? "");
  if (!value || Number.isNaN(ms)) throw new HttpError(400, `${name} must be a date and time (ISO 8601).`);
  return ms;
}

const isMissingIndex = (err) => err?.name === "ValidationException" && /index/i.test(String(err?.message));

export function createTerminalCalendarRoutes({ db, response, verify, lookupUser = cognitoUserLookup() }) {
  async function run(fn) {
    try {
      const { statusCode, body } = await fn();
      return response(statusCode, body);
    } catch (err) {
      if (err instanceof HttpError) return response(err.statusCode, { message: err.message });
      throw err;
    }
  }

  async function queryAll(input, Command = QueryCommand) {
    const items = [];
    let ExclusiveStartKey;
    do {
      const page = await db.send(new Command({ ...input, ExclusiveStartKey }));
      items.push(...(page.Items || []));
      ExclusiveStartKey = page.LastEvaluatedKey;
    } while (ExclusiveStartKey);
    return items;
  }

  // Reservations at the terminal that start in
  async function reservationsStarting(terminalId, startFrom, to) {
    const values = { ":t": terminalId, ":from": startFrom, ":to": to };
    try {
      return await queryAll({
        TableName: RESERVATIONS_TABLE,
        IndexName: RESERVATIONS_TERMINAL_START_GSI,
        KeyConditionExpression: "terminalId = :t AND startAt BETWEEN :from AND :to",
        ExpressionAttributeValues: values,
      });
    } catch (err) {
      if (!isMissingIndex(err)) throw err;
      console.warn(`listTerminalSchedule: index ${RESERVATIONS_TERMINAL_START_GSI} not found, scanning instead`);
      return queryAll(
        {
          TableName: RESERVATIONS_TABLE,
          FilterExpression: "terminalId = :t AND startAt BETWEEN :from AND :to",
          ExpressionAttributeValues: values,
        },
        ScanCommand
      );
    }
  }

  const loadMoves = async (reservationId) =>
    (
      await queryAll({
        TableName: RESERVATION_MOVES_TABLE,
        IndexName: RESERVATION_MOVES_GSI,
        KeyConditionExpression: "reservationId = :r",
        ExpressionAttributeValues: { ":r": reservationId },
      })
    ).sort((a, b) => (a.sequence ?? 0) - (b.sequence ?? 0));

  async function equipmentLabels(terminalId) {
    const items = await queryAll({
      TableName: TERMINAL_RESOURCES_TABLE,
      KeyConditionExpression: "terminalId = :t AND begins_with(sk, :p)",
      ExpressionAttributeValues: { ":t": terminalId, ":p": "EQTYPE#" },
    });
    return Object.fromEntries(
      items.filter((i) => i.record?.equipmentType).map((i) => [i.record.equipmentType, i.record.label || i.record.equipmentType])
    );
  }

  async function getCargoUnit(cargoUnitID) {
    const { Item } = await db.send(new GetCommand({ TableName: CARGO_UNITS_TABLE, Key: { cargoUnitID } }));
    return Item;
  }

  // The visit's moves whose cargo unit is on the Ongoing tab, each with that unit's pickup status.
  async function ongoingMoves(reservation) {
    const moves = (await loadMoves(reservation.reservationId)).filter((m) => m.cargoUnitID);
    const units = await Promise.all(moves.map((m) => getCargoUnit(m.cargoUnitID)));
    return moves
      .map((move, i) => ({ move, unit: units[i] }))
      .filter(({ unit }) => isOngoingUnit(unit, reservation.reservationId));
  }

  async function terminalTimeZone(terminalId) {
    const { Item } = await db.send(new GetCommand({ TableName: BERTH_CONFIG_TABLE, Key: { terminalId } }));
    return Item?.timezone || TERMINAL_TIME_ZONE;
  }

  // Names for requesters whose reservation predates requestingUserName; one lookup per email.
  async function requesterNames(reservations) {
    const emails = [...new Set(reservations.filter((r) => !r.requestingUserName && r.requestingUserEmail).map((r) => r.requestingUserEmail))];
    const found = await Promise.all(emails.map((email) => lookupUser(email)));
    return new Map(emails.map((email, i) => [email, found[i]?.name || null]));
  }

  async function listTerminalSchedule(event) {
    return run(async () => {
      const user = await authenticate(event, verify);
      if (user.role !== TERMINAL_OPERATOR_ROLE) throw new HttpError(403, "Only Terminal Operators can view the terminal schedule.");
      if (user.terminalIds.length === 0) throw new HttpError(403, "Your account isn't linked to a terminal.");

      const query = event.queryStringParameters || {};
      let terminalId = String(query.terminalId || "").trim();
      if (!terminalId) {
        if (user.terminalIds.length > 1) throw new HttpError(400, "Choose a terminal (terminalId).");
        terminalId = user.terminalIds[0];
      }
      // Same answer as an unknown terminal, so other terminals' IDs can't be probed.
      if (!user.terminalIds.includes(terminalId)) throw new HttpError(404, "Terminal not found.");

      const fromMs = parseInstant(query.from, "from");
      const toMs = parseInstant(query.to, "to");
      if (toMs <= fromMs) throw new HttpError(400, "to must be after from.");
      if (toMs - fromMs > MAX_RANGE_DAYS * DAY_MS) throw new HttpError(400, `The window can be at most ${MAX_RANGE_DAYS} days.`);
      const from = new Date(fromMs).toISOString();
      const to = new Date(toMs).toISOString();

      const [found, labels, timeZone] = await Promise.all([
        reservationsStarting(terminalId, new Date(fromMs - MAX_VISIT_MS).toISOString(), to),
        equipmentLabels(terminalId),
        terminalTimeZone(terminalId),
      ]);
      // BETWEEN includes `to`; the window is [from, to). Keep ongoing visits that overlap it.
      const candidates = found.filter(
        (r) => ONGOING_STATUSES.includes(r.status) && r.startAt < to && String(r.endAt || r.startAt) > from
      );
      const withMoves = await Promise.all(candidates.map(async (r) => ({ r, moves: await ongoingMoves(r) })));
      const visits = withMoves.filter(({ moves }) => moves.length > 0);
      const names = await requesterNames(visits.map(({ r }) => r));

      const items = visits.map(({ r, moves }) => {
        const visitMins = Number(r.durationMins) || Math.round((Date.parse(r.endAt) - Date.parse(r.startAt)) / 60000) || 0;
        const equipmentTypes = visitEquipmentTypes(r, moves.map(({ move }) => move));
        return {
          reservationId: r.reservationId,
          confirmationCode: r.confirmationCode,
          status: r.status,
          // A unit the TO marked late on the Ongoing tab.
          late: moves.some(({ unit }) => unit.reservationStatus === LATE_FOR_PICKUP),
          direction: visitDirection(moves.map(({ move }) => move)),
          terminalId: r.terminalId,
          startAt: r.startAt,
          endAt: r.endAt,
          durationMins: visitMins,
          overtimeAccepted: Boolean(r.overtimeAccepted),
          changeRequested: Boolean(r.changeRequest),
          requestingUserEmail: r.requestingUserEmail ?? null,
          requestingUserName: r.requestingUserName || names.get(r.requestingUserEmail) || null,
          billOfLading: r.billOfLading || [...new Set(moves.map(({ move }) => move.billOfLading).filter(Boolean))].join(", ") || null,
          equipment: equipmentTypes.map((equipmentType) => ({ equipmentType, label: labels[equipmentType] || equipmentType })),
          gangs: r.gangs ?? [],
          moves: moves.map(({ move, unit }) => {
            const equipmentType = move.equipmentType || r.equipmentType || null;
            return {
              moveId: move.moveId,
              sequence: move.sequence ?? null,
              cargoUnitID: move.cargoUnitID,
              pickupStatus: unit.reservationStatus,
              direction: moveDirection(move),
              moveType: move.moveType || "PICKUP",
              equipmentType,
              equipmentLabel: equipmentType ? labels[equipmentType] || equipmentType : null,
              // Moves share the visit's time unless the TO set one when modifying.
              durationMins: Number(move.durationMins) || visitMins,
            };
          }),
        };
      });

      items.sort((a, b) => String(a.startAt).localeCompare(String(b.startAt)));
      return { statusCode: 200, body: { terminalId, timeZone, from, to, items, count: items.length } };
    });
  }

  return { listTerminalSchedule };
}
