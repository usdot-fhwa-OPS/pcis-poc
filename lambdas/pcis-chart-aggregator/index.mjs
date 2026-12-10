import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, QueryCommand } from "@aws-sdk/lib-dynamodb";
import { CognitoJwtVerifier } from "aws-jwt-verify";

export const TERMINAL_OPERATOR_ROLE = "Terminal Operator";

const RESERVATIONS_TABLE = process.env.RESERVATIONS_TABLE || "Reservations";
const RESERVATION_MOVES_TABLE = process.env.RESERVATION_MOVES_TABLE || "ReservationMoves";
const RESERVATION_EVENTS_TABLE = process.env.RESERVATION_EVENTS_TABLE || "ReservationEvents";

// Coordinate this GSI name with the U-4 developer before deploying.
const RESERVATIONS_TERMINAL_START_GSI =
  process.env.RESERVATIONS_TERMINAL_START_GSI || "GSI_terminalId_startAt";
const RESERVATION_MOVES_GSI =
  process.env.RESERVATION_MOVES_GSI || "GSI_reservationId";
const RESERVATION_EVENTS_GSI =
  process.env.RESERVATION_EVENTS_GSI || "GSI_reservationId";

const TERMINAL_TIME_ZONE = process.env.TERMINAL_TIME_ZONE || "America/New_York";
const MAX_CONCURRENT_QUERIES = 15;

const OUTCOME_STATUSES = ["CONFIRMED", "NO_SHOW", "CANCELLED", "LATE", "COMPLETED"];

const CORS_HEADERS = {
  "Content-Type": "application/json",
  "Access-Control-Allow-Origin": process.env.CORS_ORIGIN || "*",
  "Access-Control-Allow-Headers": "Authorization,Content-Type",
  "Access-Control-Allow-Methods": "GET,OPTIONS",
};

const client = new DynamoDBClient({});
const defaultDb = DynamoDBDocumentClient.from(client);

let cachedVerifier = null;
function getDefaultVerifier() {
  if (cachedVerifier) return cachedVerifier;
  const userPoolId = process.env.COGNITO_USER_POOL_ID || process.env.USER_POOL_ID;
  const clientId = process.env.COGNITO_CLIENT_ID || process.env.USER_POOL_CLIENT_ID;
  if (!userPoolId || !clientId) {
    throw new Error("Missing COGNITO_USER_POOL_ID or COGNITO_CLIENT_ID environment variables.");
  }
  const verifier = CognitoJwtVerifier.create({
    userPoolId,
    tokenUse: "id",
    clientId,
  });
  cachedVerifier = (token) => verifier.verify(token);
  return cachedVerifier;
}

export class HttpError extends Error {
  constructor(statusCode, message) {
    super(message);
    this.statusCode = statusCode;
  }
}

function jsonResponse(statusCode, body) {
  return {
    statusCode,
    headers: CORS_HEADERS,
    body: JSON.stringify(body),
  };
}

// --------------------
// Auth (mirrors lambdas/reservations-manager/reservation-review.mjs)
// --------------------
function extractBearerToken(event) {
  const headers = event?.headers || {};
  const authHeader = headers.Authorization || headers.authorization || "";
  const match = String(authHeader).match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}

function parseTerminalIds(raw) {
  if (Array.isArray(raw)) {
    return raw.map((id) => String(id).trim()).filter(Boolean);
  }
  if (typeof raw !== "string") return [];
  const trimmed = raw.trim();
  if (!trimmed) return [];
  if (trimmed.startsWith("[")) {
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        return parsed.map((id) => String(id).trim()).filter(Boolean);
      }
    } catch {
      // Fall through to comma-delimited parsing
    }
  }
  return trimmed
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);
}

async function authenticate(event, verify) {
  const token = extractBearerToken(event);
  if (!token) {
    throw new HttpError(401, "Missing or malformed Authorization header.");
  }

  let claims;
  try {
    claims = await verify(token);
  } catch {
    throw new HttpError(401, "Invalid or expired token.");
  }

  const email = String(claims?.email || claims?.["cognito:username"] || "").trim();
  const role = String(claims?.["custom:role"] || "").trim();
  const terminalIds = parseTerminalIds(
    claims?.["custom:terminalId"] ?? claims?.["custom:terminalIds"] ?? ""
  );

  return { email, role, terminalIds, claims };
}

function requireTerminalOperator(user) {
  if (user.role !== TERMINAL_OPERATOR_ROLE) {
    throw new HttpError(403, "Only Terminal Operators can view terminal metrics.");
  }
  if (user.terminalIds.length === 0) {
    throw new HttpError(403, "Your account isn't linked to a terminal.");
  }
}

// --------------------
// Query parameter validation
// --------------------
function parseMetricsParams(event, user) {
  const qs = event?.queryStringParameters || {};

  // Default to the operator's sole terminal if omitted, otherwise require explicit terminalId
  const terminalId = String(qs.terminalId || (user.terminalIds.length === 1 ? user.terminalIds[0] : "")).trim();
  if (!terminalId) {
    throw new HttpError(400, "Query parameter 'terminalId' is required.");
  }

  // Exact match against authorized terminalIds array (never substring matching)
  if (!user.terminalIds.includes(terminalId)) {
    throw new HttpError(403, "You are not authorized to view metrics for this terminal.");
  }

  const now = new Date();
  const defaultTo = now.toISOString();
  const defaultFrom = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000).toISOString();

  const fromRaw = qs.from ? String(qs.from).trim() : defaultFrom;
  const toRaw = qs.to ? String(qs.to).trim() : defaultTo;

  const fromDate = new Date(fromRaw);
  const toDate = new Date(toRaw);

  if (Number.isNaN(fromDate.getTime()) || Number.isNaN(toDate.getTime())) {
    throw new HttpError(400, "Query parameters 'from' and 'to' must be valid ISO-8601 dates.");
  }
  if (fromDate > toDate) {
    throw new HttpError(400, "'from' must be earlier than or equal to 'to'.");
  }

  const direction = qs.direction ? String(qs.direction).trim().toUpperCase() : null;
  const equipment = qs.equipment ? String(qs.equipment).trim().toUpperCase() : null;
  const bucket = qs.bucket ? String(qs.bucket).trim().toLowerCase() : "day";

  if (bucket !== "day" && bucket !== "week") {
    throw new HttpError(400, "Query parameter 'bucket' must be 'day' or 'week'.");
  }

  return {
    terminalId,
    from: fromDate.toISOString(),
    to: toDate.toISOString(),
    direction,
    equipment,
    bucket,
  };
}

// --------------------
// DynamoDB helpers
// --------------------
async function queryAll(db, params) {
  const items = [];
  let ExclusiveStartKey;
  do {
    const res = await db.send(new QueryCommand({ ...params, ExclusiveStartKey }));
    items.push(...(res.Items || []));
    ExclusiveStartKey = res.LastEvaluatedKey;
  } while (ExclusiveStartKey);
  return items;
}

async function mapWithConcurrency(items, concurrency, fn) {
  const results = new Array(items.length);
  let index = 0;

  async function worker() {
    while (index < items.length) {
      const current = index++;
      results[current] = await fn(items[current], current);
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, items.length) }, () => worker());
  await Promise.all(workers);
  return results;
}

async function queryReservationsByTerminalAndRange(db, terminalId, fromIso, toIso) {
  return queryAll(db, {
    TableName: RESERVATIONS_TABLE,
    IndexName: RESERVATIONS_TERMINAL_START_GSI,
    KeyConditionExpression: "terminalId = :t AND startAt BETWEEN :from AND :to",
    ExpressionAttributeValues: {
      ":t": terminalId,
      ":from": fromIso,
      ":to": toIso,
    },
  });
}

async function queryMovesByReservationId(db, reservationId) {
  const moves = await queryAll(db, {
    TableName: RESERVATION_MOVES_TABLE,
    IndexName: RESERVATION_MOVES_GSI,
    KeyConditionExpression: "reservationId = :r",
    ExpressionAttributeValues: { ":r": reservationId },
  });
  return moves.sort((a, b) => (Number(a.sequence) || 0) - (Number(b.sequence) || 0));
}

async function queryEventsByReservationId(db, reservationId) {
  try {
    return await queryAll(db, {
      TableName: RESERVATION_EVENTS_TABLE,
      IndexName: RESERVATION_EVENTS_GSI,
      KeyConditionExpression: "reservationId = :r",
      ExpressionAttributeValues: { ":r": reservationId },
    });
  } catch (err) {
    // Allow graceful degradation if ReservationEvents GSI is not yet provisioned in a dev env
    if (err?.name === "ValidationException" && /index/i.test(err.message || "")) {
      return [];
    }
    throw err;
  }
}

// --------------------
// Aggregation helpers
// --------------------
function toLocalDateString(isoString, timeZone = TERMINAL_TIME_ZONE) {
  const date = new Date(isoString);
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const year = parts.find((p) => p.type === "year")?.value;
  const month = parts.find((p) => p.type === "month")?.value;
  const day = parts.find((p) => p.type === "day")?.value;
  return `${year}-${month}-${day}`;
}

function getBucketKey(isoString, bucket) {
  const localDate = toLocalDateString(isoString);
  if (bucket === "day") return localDate;

  // ISO week start (Monday)
  const [y, m, d] = localDate.split("-").map(Number);
  const utc = new Date(Date.UTC(y, m - 1, d));
  const dayOfWeek = utc.getUTCDay(); // 0=Sun, 1=Mon, ...
  const diffToMonday = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
  utc.setUTCDate(utc.getUTCDate() + diffToMonday);
  return utc.toISOString().slice(0, 10);
}

function classifyCancelledBy(reservation, events) {
  const cancelEvent = events
    .filter((e) => String(e.type || "").toUpperCase() === "CANCELLED")
    .sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")))[0];

  const raw = String(
    reservation.cancelledBy ||
      cancelEvent?.data?.cancelledBy ||
      cancelEvent?.actorRole ||
      ""
  )
    .trim()
    .toLowerCase();

  if (
    raw.includes("transportation") ||
    raw.includes("coordinator") ||
    raw === "tc"
  ) {
    return "transportationCoordinator";
  }
  if (raw.includes("terminal") || raw === "to") {
    return "terminal";
  }
  return "other";
}

function emptyOutcomeCounts() {
  return {
    CONFIRMED: 0,
    NO_SHOW: 0,
    CANCELLED: 0,
    LATE: 0,
    COMPLETED: 0,
  };
}

function aggregateMetrics({ enrichedReservations, filters }) {
  const outcomes = emptyOutcomeCounts();
  const cancellations = {
    total: 0,
    transportationCoordinator: 0,
    terminal: 0,
    other: 0,
  };

  const equipmentUsageMap = new Map();
  const gangUsageMap = new Map();
  const seriesMap = new Map();

  let matchedReservations = 0;
  let totalMoves = 0;
  let totalDurationMins = 0;

  for (const { reservation, moves, events } of enrichedReservations) {
    // Filter moves by direction and equipment if provided
    const filteredMoves = moves.filter((move) => {
      if (filters.direction && String(move.direction || "").toUpperCase() !== filters.direction) {
        return false;
      }
      if (filters.equipment && String(move.equipmentType || "").toUpperCase() !== filters.equipment) {
        return false;
      }
      return true;
    });

    // If direction or equipment filter is active and no moves match, exclude the reservation
    if ((filters.direction || filters.equipment) && filteredMoves.length === 0) {
      continue;
    }

    matchedReservations += 1;

    const status = String(reservation.status || "").toUpperCase();
    if (OUTCOME_STATUSES.includes(status)) {
      outcomes[status] += 1;
    }

    const bucketKey = getBucketKey(reservation.startAt, filters.bucket);
    if (!seriesMap.has(bucketKey)) {
      seriesMap.set(bucketKey, {
        bucket: bucketKey,
        totalReservations: 0,
        outcomes: emptyOutcomeCounts(),
        cancellations: {
          transportationCoordinator: 0,
          terminal: 0,
          other: 0,
        },
        equipmentDurationMins: 0,
        gangDurationMins: 0,
      });
    }
    const bucketEntry = seriesMap.get(bucketKey);
    bucketEntry.totalReservations += 1;
    if (OUTCOME_STATUSES.includes(status)) {
      bucketEntry.outcomes[status] += 1;
    }

    if (status === "CANCELLED") {
      const source = classifyCancelledBy(reservation, events);
      cancellations.total += 1;
      cancellations[source] += 1;
      bucketEntry.cancellations[source] += 1;
    }

    // Fallback duration per move if a move row doesn't explicitly carry durationMins
    const fallbackMoveDuration =
      filteredMoves.length > 0 && Number.isFinite(Number(reservation.durationMins))
        ? Number(reservation.durationMins) / filteredMoves.length
        : 0;

    // Fallback gang from reservation.gangs if moves don't carry gangId/gangName
    const reservationGangs = Array.isArray(reservation.gangs) ? reservation.gangs : [];

    for (const move of filteredMoves) {
      totalMoves += 1;

      const eqType = String(move.equipmentType || reservation.equipmentType || "UNKNOWN").toUpperCase();
      const durationMins = Number.isFinite(Number(move.durationMins))
        ? Number(move.durationMins)
        : fallbackMoveDuration;

      totalDurationMins += durationMins;
      bucketEntry.equipmentDurationMins += durationMins;

      if (!equipmentUsageMap.has(eqType)) {
        equipmentUsageMap.set(eqType, {
          equipmentType: eqType,
          moveCount: 0,
          reservationIds: new Set(),
          totalDurationMins: 0,
        });
      }
      const eqAgg = equipmentUsageMap.get(eqType);
      eqAgg.moveCount += 1;
      eqAgg.reservationIds.add(reservation.reservationId);
      eqAgg.totalDurationMins += durationMins;

      // Gang usage from move.gangId/gangName, falling back to reservation.gangs
      const gangsForMove = move.gangId
        ? [{ gangId: move.gangId, name: move.gangName || move.gangId }]
        : reservationGangs;

      for (const gang of gangsForMove) {
        if (!gang?.gangId) continue;
        bucketEntry.gangDurationMins += durationMins;
        if (!gangUsageMap.has(gang.gangId)) {
          gangUsageMap.set(gang.gangId, {
            gangId: gang.gangId,
            gangName: gang.name || gang.gangId,
            moveCount: 0,
            reservationIds: new Set(),
            totalDurationMins: 0,
          });
        }
        const gangAgg = gangUsageMap.get(gang.gangId);
        gangAgg.moveCount += 1;
        gangAgg.reservationIds.add(reservation.reservationId);
        gangAgg.totalDurationMins += durationMins;
      }
    }
  }

  const equipmentUsage = Array.from(equipmentUsageMap.values())
    .map((e) => ({
      equipmentType: e.equipmentType,
      moveCount: e.moveCount,
      reservationCount: e.reservationIds.size,
      totalDurationMins: Math.round(e.totalDurationMins),
    }))
    .sort((a, b) => b.totalDurationMins - a.totalDurationMins);

  const gangUsage = Array.from(gangUsageMap.values())
    .map((g) => ({
      gangId: g.gangId,
      gangName: g.gangName,
      moveCount: g.moveCount,
      reservationCount: g.reservationIds.size,
      totalDurationMins: Math.round(g.totalDurationMins),
    }))
    .sort((a, b) => b.totalDurationMins - a.totalDurationMins);

  const timeSeries = Array.from(seriesMap.values())
    .map((entry) => ({
      ...entry,
      equipmentDurationMins: Math.round(entry.equipmentDurationMins),
      gangDurationMins: Math.round(entry.gangDurationMins),
    }))
    .sort((a, b) => a.bucket.localeCompare(b.bucket));

  return {
    summary: {
      totalReservations: matchedReservations,
      totalMoves,
      totalDurationMins: Math.round(totalDurationMins),
      outcomes,
      cancellations,
    },
    equipmentUsage,
    gangUsage,
    timeSeries,
  };
}

// --------------------
// Handler factory (injectable for unit tests)
// --------------------
export function createMetricsHandler({ db = defaultDb, verify = null } = {}) {
  return async function handler(event) {
    if (event?.requestContext?.http?.method === "OPTIONS" || event?.httpMethod === "OPTIONS") {
      return { statusCode: 204, headers: CORS_HEADERS, body: "" };
    }

    try {
      const verifyFn = verify || getDefaultVerifier();
      const user = await authenticate(event, verifyFn);
      requireTerminalOperator(user);

      const filters = parseMetricsParams(event, user);

      const reservations = await queryReservationsByTerminalAndRange(
        db,
        filters.terminalId,
        filters.from,
        filters.to
      );

      const enrichedReservations = await mapWithConcurrency(
        reservations,
        MAX_CONCURRENT_QUERIES,
        async (reservation) => {
          const [moves, events] = await Promise.all([
            queryMovesByReservationId(db, reservation.reservationId),
            reservation.status === "CANCELLED"
              ? queryEventsByReservationId(db, reservation.reservationId)
              : Promise.resolve([]),
          ]);
          return { reservation, moves, events };
        }
      );

      const metrics = aggregateMetrics({ enrichedReservations, filters });

      return jsonResponse(200, {
        ok: true,
        role: user.role,
        filters,
        ...metrics,
      });
    } catch (err) {
      if (err instanceof HttpError) {
        return jsonResponse(err.statusCode, { ok: false, message: err.message });
      }
      console.error("pcis-chart-aggregator error:", err);
      return jsonResponse(500, {
        ok: false,
        message: "Internal server error",
      });
    }
  };
}

export const handler = createMetricsHandler();