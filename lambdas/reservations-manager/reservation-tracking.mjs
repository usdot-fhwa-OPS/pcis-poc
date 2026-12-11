// G-1: Public reservation status lookup for guests (drivers and the cargo owner's customers).
//
// Route (wired in index.mjs; the API has no authorizer on it):
//   POST /public/track   { code, factor }
//
// The code alone is not enough: the factor must match one of the reservation's moves: its cargo unit ID,
// its booking number (export moves, X-1), or the cargo unit's bill of lading number. Truck plate is not used.
// Every failure returns the same 404, so a caller can't tell a wrong code from a wrong factor.
//
// What a guest sees follows the G-2 mockup (decided 2026-11-19): status, timeline, terminal (with its time zone),
// pickup window, TWIC escort, driver, and per cargo unit the vessel, route, weight, hazard class, location, BCO and
// TC names, plus which cargo units the entered factor matched.
// It also returns the deny reason, and the Terminal Operator's note on a No Show, cancel or reschedule (terminalNote).
// It never returns email addresses, gangs, BL or booking numbers, gate passes or vehicles.

import { GetCommand, QueryCommand } from "@aws-sdk/lib-dynamodb";
import { CognitoIdentityProviderClient, ListUsersCommand } from "@aws-sdk/client-cognito-identity-provider";

const RESERVATIONS_TABLE = process.env.RESERVATIONS_TABLE || "Reservations";
const RESERVATION_EVENTS_TABLE = process.env.RESERVATION_EVENTS_TABLE || "ReservationEvents";
const RESERVATION_MOVES_TABLE = process.env.RESERVATION_MOVES || "ReservationMoves";
const CARGO_UNITS_TABLE = process.env.CARGO_UNITS_TABLE || "CargoUnits";
const BERTH_CONFIG_TABLE = process.env.BERTH_CONFIG_TABLE || "BerthConfig";
const CONFIRMATION_CODE_GSI = process.env.CONFIRMATION_CODE_GSI || "GSI_confirmationCode";
const RESERVATION_EVENTS_GSI = process.env.RESERVATION_EVENTS_GSI || "GSI_reservationId";
const RESERVATION_MOVES_GSI = process.env.RESERVATION_MOVES_GSI || "GSI_reservationId";
const USER_POOL_ID = process.env.USER_POOL_ID || "us-east-1_ODcx7VXFP";

const CODE_PATTERN = /^PCIS-[A-Z0-9]{4}-[A-Z0-9]{4}$/;
const EMAIL_PATTERN = /^[^\s"\\]+@[^\s"\\]+$/;
const MAX_FACTOR_LENGTH = 100;

export const NOT_FOUND = { message: "We couldn't find a reservation matching those details." };

export function normalize(value) {
  return typeof value === "string" ? value.trim().toUpperCase() : "";
}

function parseBody(event) {
  try {
    const body = typeof event.body === "string" ? JSON.parse(event.body || "{}") : event.body || {};
    return body && typeof body === "object" ? body : {};
  } catch {
    return {};
  }
}

// What a move offers as a second factor without another read. A "Describe units" move (I-3) names no cargo unit,
// only the BL it draws from, so its BL counts too.
export function moveFactors(move) {
  return [move?.cargoUnitID, move?.bookingNumber, move?.billOfLading].map(normalize).filter(Boolean);
}

// What a cargo unit adds.
export function cargoUnitFactors(cargoUnit) {
  return [cargoUnit?.billOfLading].map(normalize).filter(Boolean);
}

const orNull = (v) => (v === undefined || v === "" ? null : v);

// One cargo unit as the guest sees it. Only fields listed here leave this route.
export function toCargoUnitView(move, unit = {}) {
  return {
    // null for a "Describe units" move until the terminal picks the units; quantity and description say what was asked.
    cargoUnitID: orNull(move.cargoUnitID),
    quantity: move.cargoUnitID ? 1 : Number(move.quantity) || null,
    description: orNull(move.description),
    equipmentType: orNull(move.equipmentType),
    vessel: orNull(unit.voyageVesselName ?? unit.vesselID),
    origin: orNull(unit.origin),
    destination: orNull(unit.destination),
    weight: orNull(unit.weight),
    weightUnit: orNull(unit.weightUnit),
    hazmatClass: orNull(unit.hazmatClass),
    unNumber: orNull(unit.unNumber),
    containerStatus: orNull(unit.containerStatus),
    location: orNull(unit.yardBlock),
    arrivalDate: orNull(unit.arrivalDate),
    // The old CargoUnits status (e.g. "Pending Pick Up", "Picked Up", "Late for Pick Up") until I-8 moves it.
    pickupStatus: orNull(unit.reservationStatus),
    bcoName: orNull(unit.bcoName),
    transportationCoordinatorName: orNull(unit.transopName),
  };
}

// Statuses that never have a terminal-confirmed time, even if startAt is set (it holds the requested time).
const UNCONFIRMED_STATUSES = new Set(["REQUESTED", "DENIED"]);

// The confirmed window, once the terminal has confirmed the visit: also while it is in progress, late, changed,
// cancelled or finished, so the guest still sees when it was booked for. confirmedAt is set by I-4's confirm.
// A visit cancelled while still REQUESTED was never confirmed, so it has no window.
export function confirmedWindow(reservation) {
  const wasConfirmed = Boolean(reservation.confirmedAt) || reservation.status === "CONFIRMED";
  if (!wasConfirmed || UNCONFIRMED_STATUSES.has(reservation.status) || !reservation.startAt || !reservation.endAt) return null;
  return { start: reservation.startAt, end: reservation.endAt };
}

// The cargo units whose own ID, booking number or BL equals the factor the guest entered, in move order, so the
// page can show the unit they asked about. Returns IDs only; the factor values themselves never leave this route.
export function findMatchedCargoUnitIDs(moves, cargoUnits, factor) {
  const ids = sortMoves(moves)
    .filter((m) => moveFactors(m).includes(factor) || cargoUnitFactors(cargoUnits.get(m.cargoUnitID)).includes(factor))
    .map((m) => m.cargoUnitID)
    .filter(Boolean);
  return [...new Set(ids)];
}

function sortMoves(moves) {
  return [...moves].sort((a, b) => (a.sequence ?? 0) - (b.sequence ?? 0));
}

export function deniedReason(reservation, events) {
  if (reservation.deniedReason) return reservation.deniedReason;
  const denied = [...events].reverse().find((e) => e.type === "DENIED" && e.data?.reason);
  return denied ? denied.data.reason : null;
}

const ROLE_TO = "TERMINAL_OPERATOR";
const VISIT_STATUSES = new Set(["CONFIRMED", "IN_PROGRESS", "COMPLETED"]);

// The Terminal Operator's note on a No Show, a cancel or a reschedule, for the page's blue note; null when they wrote
// none. A cancel by the Transportation Coordinator isn't the terminal's note. A reschedule note shows only while the
// TO's reschedule is the visit's latest time change; older visits without rescheduleNote read it from the events.
export function terminalNote(reservation, events) {
  if (reservation.status === "NO_SHOW") {
    return reservation.outcomeNote ? { kind: "NO_SHOW", note: reservation.outcomeNote, at: orNull(reservation.outcomeAt) } : null;
  }
  if (reservation.status === "CANCELLED") {
    return reservation.cancelledByRole === ROLE_TO && reservation.cancelNote
      ? { kind: "CANCELLED", note: reservation.cancelNote, at: orNull(reservation.cancelledAt) }
      : null;
  }
  if (!VISIT_STATUSES.has(reservation.status)) return null;
  if (reservation.rescheduleNote) return { kind: "RESCHEDULED", note: reservation.rescheduleNote, at: orNull(reservation.rescheduledAt) };
  const lastMove = [...events]
    .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))
    .reverse()
    .find((e) => e.type === "CHANGE_ACCEPTED" || (e.type === "CHANGE_REQUESTED" && e.data?.resolution === "RESCHEDULED"));
  return lastMove?.type === "CHANGE_REQUESTED" && lastMove.data?.note
    ? { kind: "RESCHEDULED", note: lastMove.data.note, at: lastMove.createdAt }
    : null;
}

export function toTrackingView({ reservation, moves, cargoUnits, events, terminalConfig, actors, matchedCargoUnitIDs = [] }) {
  const sortedMoves = sortMoves(moves);
  const history = [...events]
    .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))
    .map((e) => {
      const actor = actors.get(e.actorEmail) || {};
      return {
        type: e.type,
        status: e.data?.status ?? e.type,
        at: e.createdAt,
        actor: { name: actor.name || null, role: actor.role || null },
      };
    })
    .filter((h) => h.status && h.at);
  return {
    confirmationCode: reservation.confirmationCode,
    status: reservation.status,
    modifiedByTerminal: reservation.modifiedByTerminal === true,
    updatedAt: reservation.updatedAt,
    terminal: {
      id: reservation.terminalId,
      name: terminalConfig?.terminalName || null,
      address: terminalConfig?.address || null,
      // IANA zone saved with the terminal's weekly hours (C-8), e.g. "America/New_York". Show times in it.
      timezone: terminalConfig?.timezone || null,
    },
    window: confirmedWindow(reservation),
    requestedStartAt: orNull(reservation.preferredStartAt),
    // The terminal's reason, shown to the guest when the request was denied (e.g. not enough information).
    denialReason: reservation.status === "DENIED" ? deniedReason(reservation, events) : null,
    // The terminal's note on a No Show, cancel or reschedule, if it wrote one.
    terminalNote: terminalNote(reservation, events),
    twicEscortRequired: typeof reservation.twicEscortRequired === "boolean" ? reservation.twicEscortRequired : null,
    // The TC who requested the visit drives it (I-3).
    driver: { name: orNull(reservation.requestingUserName) },
    // The visit's equipment (I-4 can set several types); older visits list each move's type.
    equipment: Array.isArray(reservation.equipmentTypes) && reservation.equipmentTypes.length
      ? reservation.equipmentTypes
      : reservation.equipmentType
        ? [reservation.equipmentType]
        : [...new Set(sortedMoves.map((m) => m.equipmentType).filter(Boolean))],
    cargoUnits: sortedMoves.map((m) => toCargoUnitView(m, cargoUnits.get(m.cargoUnitID))),
    // Which of those units the guest's factor (cargo unit ID, BL or booking number) matched, so the page
    // can show that unit without the BL or booking number itself ever leaving this route.
    matchedCargoUnitIDs,
    history,
  };
}

// Looks up a person's name and role in Cognito by email. Returns {} when unknown or on any error.
export function cognitoUserLookup(client = new CognitoIdentityProviderClient({})) {
  return async (email) => {
    if (!email || !EMAIL_PATTERN.test(email)) return {};
    try {
      const { Users = [] } = await client.send(
        new ListUsersCommand({ UserPoolId: USER_POOL_ID, Filter: `email = "${email}"`, Limit: 1 })
      );
      const attrs = Object.fromEntries((Users[0]?.Attributes || []).map((a) => [a.Name, a.Value]));
      return {
        name: [attrs.given_name, attrs.family_name].filter(Boolean).join(" ") || null,
        role: attrs["custom:role"] || null,
      };
    } catch (err) {
      console.error("public track user lookup failed:", err?.name);
      return {};
    }
  };
}

export function createReservationTrackingRoutes({ db, response, lookupUser = cognitoUserLookup() }) {
  async function queryAll(input) {
    const items = [];
    let ExclusiveStartKey;
    do {
      const page = await db.send(new QueryCommand({ ...input, ExclusiveStartKey }));
      items.push(...(page.Items || []));
      ExclusiveStartKey = page.LastEvaluatedKey;
    } while (ExclusiveStartKey);
    return items;
  }

  const byReservation = (TableName, IndexName, reservationId) =>
    queryAll({ TableName, IndexName, KeyConditionExpression: "reservationId = :r", ExpressionAttributeValues: { ":r": reservationId } });

  async function getItem(TableName, Key) {
    const { Item } = await db.send(new GetCommand({ TableName, Key }));
    return Item;
  }

  // Reads each cargo unit once; the reads are reused for the response.
  async function loadCargoUnits(moves) {
    const ids = [...new Set(moves.map((m) => m.cargoUnitID).filter(Boolean))];
    const units = await Promise.all(ids.map((cargoUnitID) => getItem(CARGO_UNITS_TABLE, { cargoUnitID })));
    return new Map(ids.map((id, i) => [id, units[i]]));
  }

  async function loadActors(events) {
    const emails = [...new Set(events.map((e) => e.actorEmail).filter(Boolean))];
    const found = await Promise.all(emails.map((email) => lookupUser(email)));
    return new Map(emails.map((email, i) => [email, found[i] || {}]));
  }

  async function trackReservation(event) {
    try {
      const body = parseBody(event);
      const code = normalize(body.code);
      const factor = normalize(body.factor);
      if (!CODE_PATTERN.test(code) || !factor || factor.length > MAX_FACTOR_LENGTH) {
        return response(404, NOT_FOUND);
      }

      const reservations = await queryAll({
        TableName: RESERVATIONS_TABLE,
        IndexName: CONFIRMATION_CODE_GSI,
        KeyConditionExpression: "confirmationCode = :c",
        ExpressionAttributeValues: { ":c": code },
      });

      for (const reservation of reservations) {
        const moves = await byReservation(RESERVATION_MOVES_TABLE, RESERVATION_MOVES_GSI, reservation.reservationId);
        const cargoUnits = await loadCargoUnits(moves);
        const matches = moves.some(
          (m) => moveFactors(m).includes(factor) || cargoUnitFactors(cargoUnits.get(m.cargoUnitID)).includes(factor)
        );
        if (!matches) continue;
        // Empty when the factor matched only a "Describe units" move, which names no cargo unit yet.
        const matchedCargoUnitIDs = findMatchedCargoUnitIDs(moves, cargoUnits, factor);

        const [events, terminalConfig] = await Promise.all([
          byReservation(RESERVATION_EVENTS_TABLE, RESERVATION_EVENTS_GSI, reservation.reservationId),
          reservation.terminalId ? getItem(BERTH_CONFIG_TABLE, { terminalId: reservation.terminalId }) : undefined,
        ]);
        const actors = await loadActors(events);
        return response(200, toTrackingView({ reservation, moves, cargoUnits, events, terminalConfig, actors, matchedCargoUnitIDs }));
      }
      return response(404, NOT_FOUND);
    } catch (err) {
      // Never echo internal errors to an unauthenticated caller.
      console.error("public track error:", err);
      return response(500, { message: "Something went wrong. Please try again." });
    }
  }

  return { trackReservation };
}
