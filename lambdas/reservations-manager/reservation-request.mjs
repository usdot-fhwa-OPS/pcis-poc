// I-3: Create import reservation request.
//
// Routes (wired in index.mjs):
//   GET /listEquipmentTypes?cargoUnitID=...|terminalId=...
//   GET /listReservableCargoUnits?cargoUnitID=...   the TC's units on that unit's Bill of Lading, for the Reserve dialog
//   PUT /createReservationRequest
//
// Booking window (stakeholder feedback, Dec 2026): no past times, at most two weeks ahead, and the whole visit inside
// the terminal's opening hours, taking closures and holidays into account (see terminal-schedule.mjs).
// listEquipmentTypes returns the bookable days ("schedule") so the date picker can offer only those.
//
// The Reserve dialog has two tabs (stakeholder feedback, Dec 2026): "Select units" picks known cargo unit IDs on one
// Bill of Lading, and "Describe units" asks for a number of units on that BL with a free-text description (weight,
// dimensions, or "any 3"); the Terminal Operator picks the actual units at review. A visit uses one tab, one
// equipment type and one duration, however many units it covers.
//
// Both routes verify the caller's Cognito ID token (sent as "Authorization: Bearer <idToken>").
// The requester's email, name and role always come from the verified token, never from the body.

import { randomBytes } from "crypto";
import { v4 as uuidv4 } from "uuid";
import { GetCommand, QueryCommand, TransactWriteCommand } from "@aws-sdk/lib-dynamodb";
import { CognitoJwtVerifier } from "aws-jwt-verify";
import { bookingSchedule, closuresByDate, windowProblem } from "./terminal-schedule.mjs";

export const RESERVATIONS_TABLE = process.env.RESERVATIONS_TABLE || "Reservations";
export const RESERVATION_EVENTS_TABLE = process.env.RESERVATION_EVENTS_TABLE || "ReservationEvents";
export const RESERVATION_MOVES_TABLE = process.env.RESERVATION_MOVES || "ReservationMoves";
export const CARGO_UNITS_TABLE = process.env.CARGO_UNITS_TABLE || "CargoUnits";
export const TERMINAL_RESOURCES_TABLE = process.env.TERMINAL_RESOURCES_TABLE || "TerminalResources";
export const RESERVATION_MOVES_CARGO_GSI = process.env.RESERVATION_MOVES_CARGO_GSI || "GSI_cargoUnitID";
export const RESERVATION_MOVES_BL_GSI = process.env.RESERVATION_MOVES_BL_GSI || "GSI_billOfLading";
export const CARGO_UNITS_BL_GSI = process.env.CARGO_UNITS_BL_GSI || "GSI_billOfLading";

const USER_POOL_ID = process.env.USER_POOL_ID || "us-east-1_ODcx7VXFP";
const USER_POOL_CLIENT_IDS = (
  process.env.USER_POOL_CLIENT_IDS || "3i3rr3m2vs2hn4ovq1b7rl8oa6,10gcf48k488jolhk4hs9ic5q9c"
)
  .split(",")
  .map((id) => id.trim())
  .filter(Boolean);

// The old screens show reservation dates and times in the terminal's local time.
export const TERMINAL_TIME_ZONE = process.env.TERMINAL_TIME_ZONE || "America/New_York";
export const BERTH_CONFIG_TABLE = process.env.BERTH_CONFIG_TABLE || "BerthConfig";

// Roles that act as a Transportation Coordinator (the "custom:role" values in Cognito).
export const TC_ROLES = ["Trucking Operator", "Rail Operator", "Third Party Logistics Provider"];

// The TC has accepted the BCO's assignment (CargoUnits.assignmentStatus), so the unit can be requested.
export const ASSIGNMENT_ACCEPTED = "ACCEPTED";

// Bill of Lading assignments (see bill-of-lading.mjs): CargoUnits.blAssignments maps each assigned TC's email (lower
// case) to { status, ... }. A TC who ACCEPTED can request any free unit on the BL; the request then claims it.
export const BL_ACCEPTED = "ACCEPTED";
export const assignmentKey = (email) => String(email || "").trim().toLowerCase();

// This TC's assignment to the unit's Bill of Lading, or null.
export function blAssignmentFor(unit, email) {
  const map = unit?.blAssignments;
  if (!map || typeof map !== "object") return null;
  return map[assignmentKey(email)] ?? null;
}

// The unit is the TC's the old way: assigned to them unit by unit and accepted.
export function heldByUnitAssignment(unit, email) {
  return sameEmail(unit?.transopEmail, email) && unit?.assignmentStatus === ASSIGNMENT_ACCEPTED;
}

// The TC can see this unit: it's assigned to them unit by unit, or its Bill of Lading is (any answer so far).
export function visibleToCoordinator(unit, email) {
  return sameEmail(unit?.transopEmail, email) || Boolean(blAssignmentFor(unit, email));
}

// Reservation statuses that hold a cargo unit: while one of its visits is in one of these, the unit can't be
// requested again. COMPLETED holds it for good (picked up). DENIED, CANCELLED and NO_SHOW free it for a new request.
// CHANGE_REQUESTED is held here; once I-8 lets the TO set it as a final outcome, that case frees the unit too.
export const HOLDING_RESERVATION_STATUSES = new Set([
  "REQUESTED",
  "CONFIRMED",
  "IN_PROGRESS",
  "LATE",
  "CHANGE_REQUESTED",
  "COMPLETED",
]);

// Old CargoUnits.reservationStatus values (bridge until I-8 and I-10 move the screens to the new tables).
export const ACCEPTED_STATUS = "Pending Reservation";
export const LEGACY_REQUESTED_STATUS = "Pending Reservation Approval";
// Old-model visits. Units reserved before I-3 have no Reservations row until I-11 migrates them, so their old status
// is what blocks a second request. Remove with the bridge.
export const LEGACY_VISIT_STATUSES = [LEGACY_REQUESTED_STATUS, "Pending Pick Up", "Late for Pick Up", "Picked Up"];

const MAX_MOVES = 10;
export const MAX_DESCRIPTION_LENGTH = 500;

// Reservations.unitSelection: which tab of the Reserve dialog made the request.
export const SELECTED_UNITS = "SELECTED";
export const DESCRIBED_UNITS = "DESCRIBED";
// Allow a little clock skew between the browser and the server.
export const PAST_TOLERANCE_MS = 5 * 60 * 1000;

export class HttpError extends Error {
  constructor(statusCode, message) {
    super(message);
    this.statusCode = statusCode;
  }
}

let cachedVerifier;
function defaultVerify(token) {
  if (!cachedVerifier) {
    cachedVerifier = CognitoJwtVerifier.create({
      userPoolId: USER_POOL_ID,
      tokenUse: "id",
      clientId: USER_POOL_CLIENT_IDS,
    });
  }
  return cachedVerifier.verify(token);
}

export async function authenticate(event, verify = defaultVerify) {
  const header = event?.headers?.Authorization || event?.headers?.authorization;
  if (!header) throw new HttpError(401, "Sign in to continue.");
  const token = header.replace(/^Bearer\s+/i, "").trim();
  let claims;
  try {
    claims = await verify(token);
  } catch {
    throw new HttpError(401, "Your session has expired. Sign in again.");
  }
  if (!claims?.email) throw new HttpError(401, "Your sign-in is missing an email address.");
  return {
    email: String(claims.email).toLowerCase(),
    role: String(claims["custom:role"] || ""),
    name: [claims.given_name, claims.family_name].filter(Boolean).join(" "),
    terminalIds: String(claims["custom:terminalId"] || "")
      .split(",")
      .map((id) => id.trim())
      .filter(Boolean),
  };
}

export function isTransportationCoordinator(role) {
  return TC_ROLES.includes(role);
}

// The names of a unit's active holds, e.g. ["customs", "line"] (holds are a map of name -> bool).
export function activeHoldNames(holds) {
  if (!holds) return [];
  if (Array.isArray(holds)) return holds.filter(Boolean).map(String);
  if (typeof holds === "object") return Object.entries(holds).filter(([, on]) => Boolean(on)).map(([name]) => name);
  return [String(holds)];
}

export function hasActiveHolds(holds) {
  if (!holds) return false;
  if (Array.isArray(holds)) return holds.some(Boolean);
  if (typeof holds === "object") return Object.values(holds).some(Boolean);
  return Boolean(holds);
}

// Only "Released" counts (user decision, 2026-12-11): On-Ship, Discharged, In-Yard and Undergoing Inspection don't.
export const RELEASED_STATUS = "Released";
export function isReleased(unit) {
  return unit?.containerStatus === RELEASED_STATUS;
}

export function generateConfirmationCode() {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  const part = () => {
    const bytes = randomBytes(4);
    let out = "";
    for (let i = 0; i < 4; i++) out += chars[bytes[i] % chars.length];
    return out;
  };
  return `PCIS-${part()}-${part()}`;
}

// "04/24/2026" and "12:00 PM" in the terminal's time zone, matching the old reservationDate/reservationTime fields.
export function legacyDateTime(date, timeZone = TERMINAL_TIME_ZONE) {
  const reservationDate = new Intl.DateTimeFormat("en-US", {
    timeZone,
    month: "2-digit",
    day: "2-digit",
    year: "numeric",
  }).format(date);
  const reservationTime = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  }).format(date);
  return { reservationDate, reservationTime };
}

// A terminal's opening hours, closures and time zone, for terminal-schedule.mjs.
export async function loadTerminalHours(db, terminalId) {
  const [config, closures] = await Promise.all([
    db.send(new GetCommand({ TableName: BERTH_CONFIG_TABLE, Key: { terminalId } })),
    (async () => {
      const records = [];
      let ExclusiveStartKey;
      do {
        const page = await db.send(
          new QueryCommand({
            TableName: TERMINAL_RESOURCES_TABLE,
            KeyConditionExpression: "terminalId = :t AND begins_with(sk, :p)",
            ExpressionAttributeValues: { ":t": terminalId, ":p": "CLOSURE#" },
            ExclusiveStartKey,
          })
        );
        for (const item of page.Items || []) if (item.record) records.push(item.record);
        ExclusiveStartKey = page.LastEvaluatedKey;
      } while (ExclusiveStartKey);
      return records;
    })(),
  ]);
  const item = config.Item || {};
  return {
    timeZone: item.timezone || TERMINAL_TIME_ZONE,
    weeklyHours: item.weeklyHours && typeof item.weeklyHours === "object" ? item.weeklyHours : null,
    closures: closuresByDate(closures),
  };
}

export function sameEmail(a, b) {
  return Boolean(a) && Boolean(b) && String(a).toLowerCase() === String(b).toLowerCase();
}

export function toEquipmentOption(record) {
  return {
    equipmentType: record.equipmentType,
    label: record.label || record.equipmentType,
    defaultDurationMins: Number(record.defaultDurationMins),
  };
}

export function isUsableEquipment(record) {
  return (
    record &&
    record.active !== false &&
    record.equipmentType &&
    Number.isFinite(Number(record.defaultDurationMins)) &&
    Number(record.defaultDurationMins) > 0
  );
}

export const RESERVED_BY_OTHER = "Reserved by another Transportation Coordinator";

// Why this cargo unit can't go on a TC's visit at this terminal right now, or null if it can.
// (Whether another reservation already holds it is checked separately, since that needs a query.)
// A TC may use a unit assigned to them the old way (unit by unit) or through its Bill of Lading.
export function unitBlocker(unit, user, terminalId) {
  const byBl = blAssignmentFor(unit, user.email);
  if (!sameEmail(unit.transopEmail, user.email) && !byBl) return "Not assigned to you";
  if (!heldByUnitAssignment(unit, user.email) && byBl?.status !== BL_ACCEPTED) return "Assignment not accepted yet";
  if (LEGACY_VISIT_STATUSES.includes(unit.reservationStatus)) {
    // On a shared Bill of Lading, another TC's reservation is theirs: say so without naming it.
    return sameEmail(unit.transopEmail, user.email) ? "Already reserved" : RESERVED_BY_OTHER;
  }
  if (!isReleased(unit)) return "Not released yet";
  if (hasActiveHolds(unit.holds)) return "On hold";
  if (!unit.terminalID) return "No terminal";
  if (terminalId && unit.terminalID !== terminalId) return "At another terminal";
  return null;
}

// The HTTP status createReservationRequest answers with for each unitBlocker reason.
export const BLOCKER_STATUS = {
  "Not assigned to you": 403,
  "Assignment not accepted yet": 409,
  "Already reserved": 409,
  "Reserved by another Transportation Coordinator": 409,
  "Not released yet": 422,
  "On hold": 422,
  "No terminal": 422,
  "At another terminal": 400,
};

// What the Reserve dialog shows for each unit. Only the TC's own units are listed.
export function toReservableUnitView(unit, reason) {
  const orNull = (v) => (v === undefined || v === "" ? null : v);
  return {
    cargoUnitID: unit.cargoUnitID,
    billOfLading: orNull(unit.billOfLading),
    vesselID: orNull(unit.vesselID),
    weight: orNull(unit.weight),
    weightUnit: orNull(unit.weightUnit),
    yardBlock: orNull(unit.yardBlock),
    hazmatClass: orNull(unit.hazmatClass),
    containerStatus: orNull(unit.containerStatus),
    available: !reason,
    reason: reason || null,
  };
}

// Which of a TC's cargo units can go on a new visit. Shared by the request routes (I-3) and the terminal review (I-4),
// so the TO is offered the same free units the TC saw. `user` is the TC: { email }.
export function createUnitAvailability(db) {
  async function getCargoUnit(cargoUnitID) {
    const result = await db.send(new GetCommand({ TableName: CARGO_UNITS_TABLE, Key: { cargoUnitID } }));
    return result.Item;
  }

  // The first reservation on this cargo unit that still holds it (see HOLDING_RESERVATION_STATUSES), or null.
  async function findHoldingReservation(cargoUnitID) {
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
      for (const move of page.Items || []) if (move.reservationId) reservationIds.add(move.reservationId);
      ExclusiveStartKey = page.LastEvaluatedKey;
    } while (ExclusiveStartKey);

    for (const reservationId of reservationIds) {
      const { Item } = await db.send(new GetCommand({ TableName: RESERVATIONS_TABLE, Key: { reservationId } }));
      if (Item && HOLDING_RESERVATION_STATUSES.has(Item.status)) return Item;
    }
    return null;
  }

  // The TC's own cargo units on the anchor unit's Bill of Lading (just the anchor when it has no BL). Emails are
  // compared in code, ignoring case, so a unit whose stored TC email differs only in capitals still counts.
  // `anchor` may also be just { billOfLading, terminalID } (the terminal review has no starting unit).
  async function loadBillOfLadingUnits(anchor, user) {
    if (!anchor.billOfLading) return anchor.cargoUnitID ? [anchor] : [];
    const byId = new Map(anchor.cargoUnitID ? [[anchor.cargoUnitID, anchor]] : []);
    let ExclusiveStartKey;
    do {
      const page = await db.send(
        new QueryCommand({
          TableName: CARGO_UNITS_TABLE,
          IndexName: CARGO_UNITS_BL_GSI,
          KeyConditionExpression: "billOfLading = :bl",
          ExpressionAttributeValues: { ":bl": anchor.billOfLading },
          ExclusiveStartKey,
        })
      );
      for (const unit of page.Items || []) {
        if (visibleToCoordinator(unit, user.email)) byId.set(unit.cargoUnitID, unit);
      }
      ExclusiveStartKey = page.LastEvaluatedKey;
    } while (ExclusiveStartKey);
    return [...byId.values()].sort((a, b) => a.cargoUnitID.localeCompare(b.cargoUnitID));
  }

  // How many units on this BL are already asked for through "Describe units" requests that still hold them: the
  // TC's own, plus those of other TCs the BL is assigned to (they draw on the same units). Those requests name no
  // unit, so they count against the BL as a whole until the TO picks the units at review.
  async function describedUnitsHeld(billOfLading, user) {
    if (!billOfLading) return 0;
    const moves = [];
    const sharedWith = new Set();
    for (const unit of await loadBillOfLadingUnits({ billOfLading }, user)) {
      for (const key of Object.keys(unit.blAssignments ?? {})) sharedWith.add(key);
    }
    let ExclusiveStartKey;
    do {
      const page = await db.send(
        new QueryCommand({
          TableName: RESERVATION_MOVES_TABLE,
          IndexName: RESERVATION_MOVES_BL_GSI,
          KeyConditionExpression: "billOfLading = :bl",
          ExpressionAttributeValues: { ":bl": billOfLading },
          ExclusiveStartKey,
        })
      );
      moves.push(...(page.Items || []).filter((m) => !m.cargoUnitID && Number(m.quantity) > 0));
      ExclusiveStartKey = page.LastEvaluatedKey;
    } while (ExclusiveStartKey);

    let held = 0;
    for (const move of moves) {
      const { Item } = await db.send(
        new GetCommand({ TableName: RESERVATIONS_TABLE, Key: { reservationId: move.reservationId } })
      );
      const requester = assignmentKey(Item?.requestingUserEmail);
      if (Item && HOLDING_RESERVATION_STATUSES.has(Item.status) && (requester === assignmentKey(user.email) || sharedWith.has(requester))) {
        held += Number(move.quantity);
      }
    }
    return held;
  }

  // Every unit the TC could put on this visit, each with whether it can be picked and, if not, why.
  async function reservableUnits(anchor, user) {
    const terminalId = anchor.terminalID;
    const units = await loadBillOfLadingUnits(anchor, user);
    const rows = await Promise.all(
      units.map(async (unit) => {
        let reason = unitBlocker(unit, user, terminalId);
        if (!reason) {
          const holding = await findHoldingReservation(unit.cargoUnitID);
          if (holding) {
            reason = sameEmail(holding.requestingUserEmail, user.email) ? `Already reserved (${holding.confirmationCode})` : RESERVED_BY_OTHER;
          }
        }
        return { unit, reason };
      })
    );
    const describedHeld = await describedUnitsHeld(anchor.billOfLading, user);
    const selectable = rows.filter((r) => !r.reason).length;
    return { terminalId, rows, describedHeld, availableCount: Math.max(0, selectable - describedHeld) };
  }

  return { getCargoUnit, findHoldingReservation, loadBillOfLadingUnits, describedUnitsHeld, reservableUnits };
}

export function createReservationRequestRoutes({ db, response, verify = defaultVerify, now = () => new Date() }) {
  const { getCargoUnit, findHoldingReservation, loadBillOfLadingUnits, describedUnitsHeld, reservableUnits } = createUnitAvailability(db);

  async function getEquipmentType(terminalId, equipmentType) {
    const result = await db.send(
      new GetCommand({
        TableName: TERMINAL_RESOURCES_TABLE,
        Key: { terminalId, sk: `EQTYPE#${equipmentType}` },
      })
    );
    const record = result.Item?.record;
    return isUsableEquipment(record) ? toEquipmentOption(record) : null;
  }

  async function queryEquipmentTypes(terminalId) {
    const items = [];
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
      items.push(...(page.Items || []));
      ExclusiveStartKey = page.LastEvaluatedKey;
    } while (ExclusiveStartKey);
    return items
      .map((item) => item.record)
      .filter(isUsableEquipment)
      .map(toEquipmentOption)
      .sort((a, b) => a.label.localeCompare(b.label));
  }

  async function run(fn) {
    try {
      const { statusCode, body } = await fn();
      return response(statusCode, body);
    } catch (err) {
      if (err instanceof HttpError) return response(err.statusCode, { message: err.message });
      throw err;
    }
  }

  async function listEquipmentTypes(event) {
    return run(async () => {
      const user = await authenticate(event, verify);
      const params = event.queryStringParameters || {};
      let terminalId = params.terminalId;

      if (params.cargoUnitID) {
        const unit = await getCargoUnit(params.cargoUnitID);
        if (!unit) throw new HttpError(404, `Cargo unit ${params.cargoUnitID} wasn't found.`);
        if (isTransportationCoordinator(user.role) && !visibleToCoordinator(unit, user.email)) {
          throw new HttpError(403, `Cargo unit ${params.cargoUnitID} isn't assigned to you.`);
        }
        if (!unit.terminalID) {
          throw new HttpError(422, `Cargo unit ${params.cargoUnitID} has no terminal, so equipment can't be listed.`);
        }
        terminalId = unit.terminalID;
      }

      if (!terminalId) throw new HttpError(400, "A cargoUnitID or terminalId is required.");

      const [items, hours] = await Promise.all([queryEquipmentTypes(terminalId), loadTerminalHours(db, terminalId)]);
      return { statusCode: 200, body: { terminalId, items, schedule: bookingSchedule({ now: now(), ...hours }) } };
    });
  }

  function parseJsonBody(event) {
    try {
      return typeof event.body === "string" ? JSON.parse(event.body || "{}") : event.body || {};
    } catch {
      throw new HttpError(400, "The request body isn't valid JSON.");
    }
  }

  async function listReservableCargoUnits(event) {
    return run(async () => {
      const user = await authenticate(event, verify);
      if (!isTransportationCoordinator(user.role)) {
        throw new HttpError(403, "Only Transportation Coordinators can request reservations.");
      }
      // Either a cargo unit (its BL's units are listed) or, for a Bill of Lading assigned to the TC, the BL itself.
      let cargoUnitID = event.queryStringParameters?.cargoUnitID;
      const requestedBl = event.queryStringParameters?.billOfLading;
      if (!cargoUnitID && requestedBl) {
        const visible = (await loadBillOfLadingUnits({ billOfLading: requestedBl }, user))[0];
        if (!visible) throw new HttpError(404, `Bill of Lading ${requestedBl} isn't assigned to you.`);
        cargoUnitID = visible.cargoUnitID;
      }
      if (!cargoUnitID) throw new HttpError(400, "A cargoUnitID or billOfLading is required.");
      const anchor = await getCargoUnit(cargoUnitID);
      if (!anchor) throw new HttpError(404, `Cargo unit ${cargoUnitID} wasn't found.`);
      if (!visibleToCoordinator(anchor, user.email)) {
        throw new HttpError(403, `Cargo unit ${cargoUnitID} isn't assigned to you.`);
      }

      const { terminalId, rows, describedHeld, availableCount } = await reservableUnits(anchor, user);
      return {
        statusCode: 200,
        body: {
          cargoUnitID,
          billOfLading: anchor.billOfLading || null,
          terminalId: terminalId || null,
          describedHeld,
          availableCount,
          units: rows.map(({ unit, reason }) => toReservableUnitView(unit, reason)),
        },
      };
    });
  }

  // The body takes one of two shapes (the two tabs of the Reserve dialog):
  //   { preferredStartAt, equipmentType, cargoUnitIDs: [...] }                                 "Select units"
  //   { preferredStartAt, equipmentType, describedUnits: { cargoUnitID, quantity, description } }  "Describe units"
  // The older { preferredStartAt, moves: [{ cargoUnitID, equipmentType }] } is still read as "Select units".
  function readRequestShape(body) {
    let { equipmentType, cargoUnitIDs } = body;
    if (!cargoUnitIDs && Array.isArray(body.moves)) {
      cargoUnitIDs = body.moves.map((m) => m?.cargoUnitID);
      const types = [...new Set(body.moves.map((m) => m?.equipmentType).filter(Boolean))];
      if (types.length > 1) throw new HttpError(400, "A visit uses one equipment type.");
      equipmentType = equipmentType || types[0];
    }
    const described = body.describedUnits;
    if (cargoUnitIDs && described) throw new HttpError(400, "Select units or describe them, not both.");
    if (!equipmentType) throw new HttpError(400, "An equipment type is required.");

    if (described) {
      const quantity = Number(described.quantity);
      if (!described.cargoUnitID) throw new HttpError(400, "Described units need the cargo unit the request started from.");
      if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_MOVES) {
        throw new HttpError(400, `The number of units must be a whole number from 1 to ${MAX_MOVES}.`);
      }
      const description = String(described.description ?? "").trim();
      if (description.length > MAX_DESCRIPTION_LENGTH) {
        throw new HttpError(400, `The description can be at most ${MAX_DESCRIPTION_LENGTH} characters.`);
      }
      return { mode: DESCRIBED_UNITS, equipmentType, anchorID: described.cargoUnitID, quantity, description: description || null };
    }

    const ids = Array.isArray(cargoUnitIDs) ? cargoUnitIDs : [];
    if (ids.length === 0) throw new HttpError(400, "At least one cargo unit is required.");
    if (ids.length > MAX_MOVES) throw new HttpError(400, `A visit can include at most ${MAX_MOVES} cargo units.`);
    if (ids.some((id) => !id || typeof id !== "string")) throw new HttpError(400, "Each cargo unit needs a cargoUnitID.");
    if (new Set(ids).size !== ids.length) throw new HttpError(400, "A cargo unit can only appear once in a visit.");
    return { mode: SELECTED_UNITS, equipmentType, ids };
  }

  async function createReservationRequest(event) {
    return run(async () => {
      const user = await authenticate(event, verify);
      if (!isTransportationCoordinator(user.role)) {
        throw new HttpError(403, "Only Transportation Coordinators can request reservations.");
      }

      const body = parseJsonBody(event);
      const preferredStart = new Date(body.preferredStartAt);
      if (!body.preferredStartAt || Number.isNaN(preferredStart.getTime())) {
        throw new HttpError(400, "A requested date and time is required.");
      }
      if (preferredStart.getTime() < now().getTime() - PAST_TOLERANCE_MS) {
        throw new HttpError(400, "The requested time is in the past.");
      }
      const request = readRequestShape(body);

      let terminalId;
      let selectedUnits = [];
      let billOfLading;
      let cargoOwnerUnits;

      if (request.mode === SELECTED_UNITS) {
        const units = await Promise.all(request.ids.map(getCargoUnit));
        units.forEach((unit, i) => {
          const id = request.ids[i];
          if (!unit) throw new HttpError(404, `Cargo unit ${id} wasn't found.`);
          const reason = unitBlocker(unit, user, unit.terminalID);
          if (reason) throw new HttpError(BLOCKER_STATUS[reason] || 409, `Cargo unit ${id}: ${reason}.`);
        });
        terminalId = units[0].terminalID;
        if (units.some((u) => u.terminalID !== terminalId)) {
          throw new HttpError(400, "All cargo units in a visit must be at the same terminal.");
        }
        billOfLading = units[0].billOfLading || undefined;
        if (units.length > 1 && units.some((u) => !u.billOfLading || u.billOfLading !== billOfLading)) {
          throw new HttpError(400, "All cargo units in a visit must be on the same Bill of Lading.");
        }

        const holding = await Promise.all(request.ids.map(findHoldingReservation));
        holding.forEach((reservation, i) => {
          if (reservation) {
            throw new HttpError(409, `Cargo unit ${request.ids[i]} already has a reservation (${reservation.confirmationCode}).`);
          }
        });

        // Units already asked for by a "Describe units" request can't be selected on top of it.
        if (billOfLading && (await describedUnitsHeld(billOfLading, user)) > 0) {
          const { availableCount, describedHeld } = await reservableUnits(units[0], user);
          if (units.length > availableCount) {
            throw new HttpError(
              409,
              `Only ${availableCount} unit(s) on Bill of Lading ${billOfLading} are free: ${describedHeld} are already requested as described units.`
            );
          }
        }
        selectedUnits = units;
        cargoOwnerUnits = units;
      } else {
        const anchor = await getCargoUnit(request.anchorID);
        if (!anchor) throw new HttpError(404, `Cargo unit ${request.anchorID} wasn't found.`);
        if (!visibleToCoordinator(anchor, user.email)) {
          throw new HttpError(403, `Cargo unit ${request.anchorID} isn't assigned to you.`);
        }
        if (!anchor.billOfLading) {
          throw new HttpError(422, `Cargo unit ${request.anchorID} has no Bill of Lading, so units can't be described. Select it instead.`);
        }
        if (!anchor.terminalID) throw new HttpError(422, `Cargo unit ${request.anchorID} has no terminal.`);
        const { rows, availableCount } = await reservableUnits(anchor, user);
        if (request.quantity > availableCount) {
          throw new HttpError(
            409,
            `Only ${availableCount} unit(s) on Bill of Lading ${anchor.billOfLading} can be requested right now.`
          );
        }
        terminalId = anchor.terminalID;
        billOfLading = anchor.billOfLading;
        cargoOwnerUnits = rows.filter((r) => !r.reason).map((r) => r.unit);
      }

      if (body.terminalId && body.terminalId !== terminalId) {
        throw new HttpError(400, "The terminal doesn't match the cargo units.");
      }

      // One equipment type and one duration for the whole visit, however many units (stakeholder decision, Dec 2026).
      // The duration always comes from the terminal's equipment type, never from the client.
      const equipment = await getEquipmentType(terminalId, request.equipmentType);
      if (!equipment) {
        throw new HttpError(400, `Equipment type ${request.equipmentType} isn't available at terminal ${terminalId}.`);
      }

      const durationMins = equipment.defaultDurationMins;
      const startAt = preferredStart.toISOString();
      const endAt = new Date(preferredStart.getTime() + durationMins * 60 * 1000).toISOString();
      const outside = windowProblem({ startAt, endAt, now: now(), ...(await loadTerminalHours(db, terminalId)) });
      if (outside) throw new HttpError(400, outside);
      const nowIso = now().toISOString();
      const reservationId = uuidv4();
      const confirmationCode = generateConfirmationCode();
      const cargoOwnerEmails = [...new Set(cargoOwnerUnits.map((u) => u.bcoEmail).filter(Boolean))];
      const unitCount = request.mode === SELECTED_UNITS ? selectedUnits.length : request.quantity;

      const reservation = {
        reservationId,
        confirmationCode,
        status: "REQUESTED",
        terminalId,
        preferredStartAt: startAt,
        startAt,
        endAt,
        equipmentType: equipment.equipmentType,
        durationMins,
        unitSelection: request.mode,
        unitCount,
        billOfLading,
        requestingUserEmail: user.email,
        requestingUserName: user.name || undefined,
        // The TC drives the truck, so the executing user is the requester.
        executingUserEmail: user.email,
        cargoOwnerEmails,
        // A TWIC card or TWIC escort is always required (stakeholder decision, Dec 2026); the TO no longer answers it.
        twicEscortRequired: true,
        modifiedByTerminal: false,
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      const moveBase = {
        reservationId,
        direction: "IMPORT",
        moveType: "PICKUP",
        equipmentType: equipment.equipmentType,
        status: "REQUESTED",
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      const moves =
        request.mode === SELECTED_UNITS
          ? selectedUnits.map((unit, i) => ({
              ...moveBase,
              moveId: uuidv4(),
              cargoUnitID: unit.cargoUnitID,
              billOfLading: unit.billOfLading || undefined,
              sequence: i + 1,
            }))
          : [
              {
                ...moveBase,
                moveId: uuidv4(),
                // No cargoUnitID: the TO picks the units at review. Until then the move holds `quantity` units on the BL.
                billOfLading,
                quantity: request.quantity,
                description: request.description || undefined,
                sequence: 1,
              },
            ];

      const createdEvent = {
        eventId: uuidv4(),
        reservationId,
        type: "CREATED",
        actorEmail: user.email,
        createdAt: nowIso,
        data: {
          status: "REQUESTED",
          preferredStartAt: startAt,
          equipmentType: equipment.equipmentType,
          durationMins,
          unitSelection: request.mode,
          unitCount,
          moves: moves.map(({ cargoUnitID, quantity, description, sequence }) =>
            cargoUnitID ? { cargoUnitID, sequence } : { quantity, description: description ?? null, sequence }
          ),
        },
      };

      // Bridge: keep the old CargoUnits status fields in step so today's TO and TC screens still work.
      // Remove once I-8 and I-10 read from the reservation tables. Described units name no cargo unit, so they have none.
      const { reservationDate, reservationTime } = legacyDateTime(preferredStart);
      // The claim. Two requests for the same unit at once, from this TC or another TC on the same Bill of Lading: the
      // first sets LEGACY_REQUESTED_STATUS, so the second fails here. A unit reached through its BL becomes this TC's.
      const cargoUnitUpdates = selectedUnits.map((unit) => {
        const values = {
          ":requested": LEGACY_REQUESTED_STATUS,
          ":accepted": ASSIGNMENT_ACCEPTED,
          ...Object.fromEntries(LEGACY_VISIT_STATUSES.map((status, i) => [`:v${i}`, status])),
          ":d": reservationDate,
          ":t": reservationTime,
          ":rid": reservationId,
          ":yes": true,
          ":no": false,
          ":now": nowIso,
        };
        const notOnVisit = "NOT (reservationStatus IN (:v0, :v1, :v2, :v3))";
        let set =
          "reservationStatus = :requested, reservationDate = :d, reservationTime = :t, " +
          "reservationId = :rid, isTerminalNotify = :yes, isBCONotify = :yes, isTransportationNotify = :no, updatedAt = :now";
        let condition;
        let names;
        if (heldByUnitAssignment(unit, user.email)) {
          values[":tc"] = unit.transopEmail;
          condition = `assignmentStatus = :accepted AND transopEmail = :tc AND ${notOnVisit}`;
        } else {
          names = { "#tc": assignmentKey(user.email), "#st": "status" };
          values[":me"] = user.email;
          values[":bl"] = BL_ACCEPTED;
          set += ", transopEmail = :me, assignmentStatus = :accepted";
          if (user.name) {
            values[":name"] = user.name;
            set += ", transopName = :name";
          }
          condition = `blAssignments.#tc.#st = :bl AND ${notOnVisit}`;
        }
        return {
          Update: {
            TableName: CARGO_UNITS_TABLE,
            Key: { cargoUnitID: unit.cargoUnitID },
            UpdateExpression: `SET ${set}`,
            ConditionExpression: condition,
            ...(names ? { ExpressionAttributeNames: names } : {}),
            ExpressionAttributeValues: values,
          },
        };
      });

      try {
        await db.send(
          new TransactWriteCommand({
            TransactItems: [
              {
                Put: {
                  TableName: RESERVATIONS_TABLE,
                  Item: reservation,
                  ConditionExpression: "attribute_not_exists(reservationId)",
                },
              },
              ...moves.map((Item) => ({ Put: { TableName: RESERVATION_MOVES_TABLE, Item } })),
              { Put: { TableName: RESERVATION_EVENTS_TABLE, Item: createdEvent } },
              ...cargoUnitUpdates,
            ],
          })
        );
      } catch (err) {
        if (err?.name === "TransactionCanceledException") {
          throw new HttpError(409, "This cargo unit was just reserved or changed. Refresh and try again.");
        }
        throw err;
      }

      return {
        statusCode: 201,
        body: {
          reservationId,
          confirmationCode,
          status: "REQUESTED",
          terminalId,
          startAt,
          endAt,
          durationMins,
          equipmentType: equipment.equipmentType,
          unitSelection: request.mode,
          unitCount,
          billOfLading: billOfLading || null,
          cargoUnitIDs: selectedUnits.map((u) => u.cargoUnitID),
        },
      };
    });
  }

  return { listEquipmentTypes, listReservableCargoUnits, createReservationRequest };
}
