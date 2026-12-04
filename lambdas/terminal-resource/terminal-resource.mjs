// Terminal resources (TerminalResources table): equipment types, units, gangs, closures and outages.
//
// Every route requires a verified Cognito access token from a user in the pcis_Terminal_Operator
// group, and acts only on terminals listed in that user's custom:terminalId attribute.
//
// Item shape: { terminalId, sk, record, createdAt, createdBy, updatedAt?, updatedBy?, deletedAt?, deletedBy? }
//   EQTYPE#<equipmentType>   UNIT#<unitId>   GANG#<gangId>   CLOSURE#<YYYY-MM-DD>   OUTAGE#<outageId>
//
// Weekly hours live in BerthConfig.weeklyHours (F-5); GET /listTerminalHours and PUT /saveTerminalHours
// read and update only that field and the terminal's timezone (plus updatedAt/updatedBy), never the
// rest of the record.
//
// Deletes are soft (record.active = false plus deletedAt), except closures, which nothing references.
// Lists and gets hide deleted items unless ?includeDeleted=true.

import { randomUUID } from "node:crypto";
import { GetCommand, PutCommand, DeleteCommand, QueryCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";

export const TERMINAL_RESOURCES_TABLE = process.env.TERMINAL_RESOURCES_TABLE || "TerminalResources";
export const BERTH_CONFIG_TABLE = process.env.BERTH_CONFIG_TABLE || "BerthConfig";
export const TERMINAL_OPERATOR_GROUP = "pcis_Terminal_Operator";
export const ENTITY_TYPES = ["EQTYPE", "UNIT", "GANG", "CLOSURE", "OUTAGE"];

const CORS_HEADERS = {
  "Content-Type": "application/json",
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Credentials": "true",
  "Access-Control-Allow-Methods": "OPTIONS, GET, POST, PUT, DELETE",
  "Access-Control-Allow-Headers": "Authorization, Content-Type",
};

const DAYS = ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"];
const FREQUENCIES = ["DAILY", "WEEKLY", "MONTHLY", "YEARLY"];
const CYCLES = ["EACH", "ON_THE"];
const WEEK_NUMBERS = ["FIRST", "SECOND", "THIRD", "FOURTH", "LAST"];
const RESOURCE_TYPES = ["UNIT", "GANG"];

export class HttpError extends Error {
  constructor(statusCode, message) {
    super(message);
    this.statusCode = statusCode;
  }
}

export function response(statusCode, body) {
  return { statusCode, headers: CORS_HEADERS, body: JSON.stringify(body) };
}

export function parseTerminalIds(value) {
  return String(value || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

function routeKey(event) {
  if (event.routeKey) return event.routeKey;
  if (event.requestContext?.resourcePath && event.httpMethod) {
    return `${event.httpMethod} ${event.requestContext.resourcePath}`;
  }
  return "";
}

function parseBody(event) {
  if (!event.body) throw new HttpError(400, "A request body is required.");
  try {
    const body = typeof event.body === "string" ? JSON.parse(event.body) : event.body;
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error();
    return body;
  } catch {
    throw new HttpError(400, "The request body must be a JSON object.");
  }
}

// ---------- Field checks ----------

function text(value, field, { max = 100, required = true } = {}) {
  if (value === undefined || value === null || String(value).trim() === "") {
    if (required) throw new HttpError(400, `${field} is required.`);
    return undefined;
  }
  if (typeof value !== "string") throw new HttpError(400, `${field} must be text.`);
  const s = value.trim();
  if (s.length > max) throw new HttpError(400, `${field} must be ${max} characters or fewer.`);
  return s;
}

function integer(value, field, min, max, { required = true } = {}) {
  if (value === undefined || value === null || value === "") {
    if (required) throw new HttpError(400, `${field} is required.`);
    return undefined;
  }
  const n = typeof value === "string" ? Number(value.trim()) : value;
  if (typeof n !== "number" || !Number.isInteger(n) || n < min || n > max) {
    throw new HttpError(400, `${field} must be a whole number from ${min} to ${max}.`);
  }
  return n;
}

function boolean(value, field, fallback) {
  if (value === undefined || value === null) return fallback;
  if (typeof value !== "boolean") throw new HttpError(400, `${field} must be true or false.`);
  return value;
}

function oneOf(value, field, allowed) {
  const v = String(value ?? "").trim().toUpperCase();
  if (!allowed.includes(v)) throw new HttpError(400, `${field} must be one of ${allowed.join(", ")}.`);
  return v;
}

// "Heavy-lift crane" -> "HEAVY_LIFT_CRANE"
export function equipmentCode(value, field = "equipmentType") {
  if (typeof value !== "string" || !value.trim()) throw new HttpError(400, `${field} is required.`);
  const code = value.trim().toUpperCase().replace(/[\s-]+/g, "_");
  if (!/^[A-Z][A-Z0-9_]{0,39}$/.test(code)) {
    throw new HttpError(400, `${field} must start with a letter and use only letters, digits and underscores.`);
  }
  return code;
}

// Like equipmentCode, but returns null instead of throwing (for comparing stored values).
function codeOrNull(value) {
  try {
    return equipmentCode(String(value ?? ""));
  } catch {
    return null;
  }
}

function isRealDate(y, m, d) {
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function calendarDate(value, field) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value ?? "").trim());
  if (!m || !isRealDate(+m[1], +m[2], +m[3])) throw new HttpError(400, `${field} must be a date like 2026-12-24.`);
  return m[0];
}

// Terminal-local wall-clock time, no zone: "2026-12-14T08:00" or "2026-12-14T08:00:00" -> "2026-12-14T08:00:00"
export function localDateTime(value, field) {
  const s = String(value ?? "").trim();
  if (/(Z|[+-]\d{2}:?\d{2})$/i.test(s)) {
    throw new HttpError(400, `${field} must be the terminal's local time with no time zone, like 2026-12-14T08:00:00.`);
  }
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::00)?$/.exec(s);
  if (!m || !isRealDate(+m[1], +m[2], +m[3]) || +m[4] > 23 || +m[5] > 59) {
    throw new HttpError(400, `${field} must be a local date and time like 2026-12-14T08:00:00.`);
  }
  return `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:00`;
}

function clockTime(value, field) {
  const m = /^(\d{2}):(\d{2})$/.exec(String(value ?? "").trim());
  if (!m || +m[1] > 23 || +m[2] > 59) throw new HttpError(400, `${field} must be a 24-hour time like 07:00.`);
  return m[0];
}

function list(value, field) {
  if (value === undefined || value === null) return [];
  return Array.isArray(value) ? value : [value];
}

function intList(value, field, min, max) {
  const out = [...new Set(list(value, field).map((v) => integer(v, field, min, max)))].sort((a, b) => a - b);
  if (out.length === 0) throw new HttpError(400, `${field} needs at least one value.`);
  return out;
}

function dayList(value, field) {
  const out = [...new Set(list(value, field).map((v) => oneOf(v, field, DAYS)))].sort(
    (a, b) => DAYS.indexOf(a) - DAYS.indexOf(b)
  );
  if (out.length === 0) throw new HttpError(400, `${field} needs at least one day.`);
  return out;
}

// [{ open: "07:00", close: "12:00" }, …] -> sorted, each closing after it opens, none overlapping.
export function cleanIntervals(value, field) {
  const intervals = list(value, field).map((iv, i) => {
    if (!iv || typeof iv !== "object") throw new HttpError(400, `${field}[${i}] must have open and close times.`);
    const open = clockTime(iv.open, `${field}[${i}].open`);
    const close = clockTime(iv.close, `${field}[${i}].close`);
    if (close <= open) throw new HttpError(400, `${field}[${i}] must close after it opens.`);
    return { open, close };
  });
  intervals.sort((a, b) => a.open.localeCompare(b.open));
  for (let i = 1; i < intervals.length; i++) {
    if (intervals[i].open < intervals[i - 1].close) throw new HttpError(400, `${field} can't overlap.`);
  }
  return intervals;
}

// { MON: [intervals], … } -> all seven days present; a missing or empty day is closed.
export function cleanWeeklyHours(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new HttpError(400, "weeklyHours must be an object keyed by day, e.g. { MON: [{ open: \"07:00\", close: \"17:00\" }] }.");
  }
  for (const key of Object.keys(value)) {
    if (!DAYS.includes(key)) throw new HttpError(400, `weeklyHours has an unknown day "${key}". Use ${DAYS.join(", ")}.`);
  }
  return Object.fromEntries(DAYS.map((day) => [day, cleanIntervals(value[day], `weeklyHours.${day}`)]));
}

// An IANA zone name such as "America/New_York".
export function cleanTimeZone(value) {
  const tz = String(value ?? "").trim();
  if (!/^[A-Za-z]+(?:\/[A-Za-z0-9_+-]+)+$/.test(tz)) {
    throw new HttpError(400, "timezone must be an IANA time zone name, like America/New_York.");
  }
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
  } catch {
    throw new HttpError(400, `${tz} isn't a known time zone.`);
  }
  return tz;
}

// ---------- Record cleaners: each returns the stored `record` for its type ----------

function cleanRecurrence(r, startDate) {
  if (r === undefined || r === null) return undefined;
  if (typeof r !== "object" || Array.isArray(r)) throw new HttpError(400, "recurrence must be an object.");
  const frequency = oneOf(r.frequency, "recurrence.frequency", FREQUENCIES);
  const out = { frequency, interval: integer(r.interval ?? 1, "recurrence.interval", 1, 99) };

  const cycleFields = (required) => {
    if (r.cycle === undefined || r.cycle === null || r.cycle === "") {
      if (required) throw new HttpError(400, "recurrence.cycle is required for monthly repeats.");
      return;
    }
    out.cycle = oneOf(r.cycle, "recurrence.cycle", CYCLES);
    if (out.cycle === "EACH") {
      out.daysOfMonth = intList(r.daysOfMonth, "recurrence.daysOfMonth", 1, 31);
    } else {
      out.weekNumber = oneOf(r.weekNumber, "recurrence.weekNumber", WEEK_NUMBERS);
      out.dayOfWeek = oneOf(r.dayOfWeek, "recurrence.dayOfWeek", DAYS);
    }
  };

  if (frequency === "WEEKLY") out.daysOfWeek = dayList(r.daysOfWeek, "recurrence.daysOfWeek");
  if (frequency === "MONTHLY") cycleFields(true);
  if (frequency === "YEARLY") {
    out.months = intList(r.months, "recurrence.months", 1, 12);
    cycleFields(false);
  }
  if (r.until !== undefined && r.until !== null && r.until !== "") {
    out.until = calendarDate(r.until, "recurrence.until");
    if (out.until < startDate) throw new HttpError(400, "recurrence.until can't be before the first occurrence.");
  }
  return out;
}

function sameId(a, b) {
  return a !== undefined && a === b;
}

async function requireUniqueName(ctx, prefix, idField, name, existing, label) {
  const lower = name.toLowerCase();
  const clash = (await ctx.list(prefix)).find(
    (i) => i.record?.name?.toLowerCase() === lower && !sameId(i.record?.[idField], existing?.[idField])
  );
  if (clash) throw new HttpError(409, `A ${label} named "${clash.record.name}" already exists at this terminal.`);
}

async function requireEquipmentType(ctx, code, { mustBeActive }) {
  const type = (await ctx.list("EQTYPE#")).find((i) => i.record?.equipmentType === code);
  if (!type) throw new HttpError(400, `Equipment type ${code} doesn't exist at this terminal.`);
  if (mustBeActive && type.record.active === false) throw new HttpError(400, `Equipment type ${code} is inactive.`);
}

const CLEANERS = {
  async EQTYPE(input) {
    return {
      entityType: "EQTYPE",
      equipmentType: equipmentCode(input.equipmentType),
      label: text(input.label, "label"),
      defaultDurationMins: integer(input.defaultDurationMins, "defaultDurationMins", 1, 1440),
      active: boolean(input.active, "active", true),
    };
  },

  async UNIT(input, ctx, existing) {
    const name = text(input.name, "name");
    const equipmentType = equipmentCode(input.equipmentType);
    const typeChanged = !existing || codeOrNull(existing.equipmentType) !== equipmentType;
    await requireEquipmentType(ctx, equipmentType, { mustBeActive: typeChanged });
    await requireUniqueName(ctx, "UNIT#", "unitId", name, existing, "unit");
    return {
      entityType: "UNIT",
      unitId: existing?.unitId,
      name,
      equipmentType,
      inService: boolean(input.inService, "inService", true),
      defaultDurationMins: integer(input.defaultDurationMins, "defaultDurationMins", 1, 1440, { required: false }),
      notes: text(input.notes, "notes", { max: 500, required: false }),
      active: boolean(input.active, "active", true),
    };
  },

  async GANG(input, ctx, existing) {
    const name = text(input.name, "name");
    // Gangs are general crews the TO assigns at their discretion (port decision, 2026-11-24): no shifts,
    // no availability rules, never blocked by bookings. equipmentTypes is an optional hint that only
    // orders the gang list in review. Older records stored it as "equipmentType"; accept either name.
    const raw = input.equipmentTypes ?? input.equipmentType;
    const equipmentTypes = [...new Set(list(raw, "equipmentTypes").map((v) => equipmentCode(v, "equipmentTypes")))];
    for (const code of equipmentTypes) await requireEquipmentType(ctx, code, { mustBeActive: false });
    await requireUniqueName(ctx, "GANG#", "gangId", name, existing, "gang");
    return {
      entityType: "GANG",
      gangId: existing?.gangId,
      name,
      equipmentTypes,
      notes: text(input.notes, "notes", { max: 500, required: false }),
      active: boolean(input.active, "active", true),
    };
  },

  async CLOSURE(input) {
    const record = {
      entityType: "CLOSURE",
      date: calendarDate(input.date, "date"),
      reason: text(input.reason, "reason"),
    };
    const intervals = cleanIntervals(input.openIntervals, "openIntervals");
    // No intervals = closed all day.
    if (intervals.length) record.openIntervals = intervals;
    return record;
  },

  async OUTAGE(input, ctx, existing) {
    const resourceType = oneOf(input.resourceType, "resourceType", RESOURCE_TYPES);
    const resourceId = text(input.resourceId, "resourceId");
    const target = (await ctx.list(`${resourceType}#`)).find((i) => i.sk === `${resourceType}#${resourceId}`);
    if (!target) throw new HttpError(400, `That ${resourceType.toLowerCase()} doesn't exist at this terminal.`);
    const startAt = localDateTime(input.startAt, "startAt");
    const endAt = localDateTime(input.endAt, "endAt");
    if (endAt <= startAt) throw new HttpError(400, "endAt must be after startAt.");
    return {
      entityType: "OUTAGE",
      outageId: existing?.outageId,
      resourceType,
      resourceId,
      reason: text(input.reason, "reason", { max: 200 }),
      startAt,
      endAt,
      recurrence: cleanRecurrence(input.recurrence, startAt.slice(0, 10)),
      active: boolean(input.active, "active", true),
    };
  },
};

// Fields a save can't change: the sort key is built from them, or they identify the record.
const IMMUTABLE = {
  EQTYPE: ["entityType", "equipmentType"],
  UNIT: ["entityType", "unitId"],
  GANG: ["entityType", "gangId"],
  CLOSURE: ["entityType", "date"],
  OUTAGE: ["entityType", "outageId"],
};

const ID_FIELD = { UNIT: "unitId", GANG: "gangId", OUTAGE: "outageId" };

function sortKeyFor(entityType, record) {
  if (entityType === "EQTYPE") return `EQTYPE#${record.equipmentType}`;
  if (entityType === "CLOSURE") return `CLOSURE#${record.date}`;
  return `${entityType}#${record[ID_FIELD[entityType]]}`;
}

function entityTypeOf(sk) {
  const type = String(sk || "").split("#")[0];
  if (!sk || !ENTITY_TYPES.includes(type) || !String(sk).includes("#")) {
    throw new HttpError(400, "sk must look like EQTYPE#FORKLIFT, UNIT#<id>, GANG#<id>, CLOSURE#<date> or OUTAGE#<id>.");
  }
  return type;
}

// ---------- Routes ----------

export function createTerminalResourceHandler({ db, verify, getUser, now = () => new Date() }) {
  async function authenticate(event) {
    const header = event?.headers?.Authorization || event?.headers?.authorization;
    if (!header) throw new HttpError(401, "Sign in to continue.");
    let claims;
    try {
      claims = await verify(header.replace(/^Bearer\s+/i, "").trim());
    } catch {
      throw new HttpError(401, "Your session has expired. Sign in again.");
    }
    const groups = claims["cognito:groups"] || [];
    if (!groups.includes(TERMINAL_OPERATOR_GROUP)) {
      throw new HttpError(403, "Only Terminal Operators can manage terminal resources.");
    }
    const user = await getUser(claims.username || claims.sub);
    const terminalIds = parseTerminalIds(user?.attributes?.["custom:terminalId"]);
    if (terminalIds.length === 0) throw new HttpError(403, "Your account isn't linked to a terminal.");
    return { email: user.attributes.email || claims.username || claims.sub, terminalIds };
  }

  function requireTerminal(user, terminalId) {
    const id = String(terminalId ?? "").trim();
    if (!id) throw new HttpError(400, "terminalId is required.");
    if (!user.terminalIds.includes(id)) throw new HttpError(403, "You don't have access to that terminal.");
    return id;
  }

  // Terminals to read: the one asked for (if allowed), else all of the user's terminals.
  function terminalsToRead(user, qs) {
    return qs?.terminalId ? [requireTerminal(user, qs.terminalId)] : user.terminalIds;
  }

  async function queryTerminal(terminalId, prefix) {
    const items = [];
    let ExclusiveStartKey;
    do {
      const page = await db.send(
        new QueryCommand({
          TableName: TERMINAL_RESOURCES_TABLE,
          KeyConditionExpression: prefix ? "terminalId = :t AND begins_with(sk, :p)" : "terminalId = :t",
          ExpressionAttributeValues: prefix ? { ":t": terminalId, ":p": prefix } : { ":t": terminalId },
          ExclusiveStartKey,
        })
      );
      items.push(...(page.Items || []));
      ExclusiveStartKey = page.LastEvaluatedKey;
    } while (ExclusiveStartKey);
    return items;
  }

  const visible = (includeDeleted) => (item) => Boolean(item?.record) && (includeDeleted || !item.deletedAt);

  // Cached reads of one terminal's live (not deleted) records, for the cleaners' cross-checks.
  function lookups(terminalId) {
    const cache = {};
    return {
      list: (prefix) => (cache[prefix] ??= queryTerminal(terminalId, prefix).then((items) => items.filter(visible(false)))),
    };
  }

  async function getItem(terminalId, sk) {
    const { Item } = await db.send(new GetCommand({ TableName: TERMINAL_RESOURCES_TABLE, Key: { terminalId, sk } }));
    return Item || null;
  }

  async function listRoute(event, user, prefix) {
    const qs = event.queryStringParameters || {};
    const includeDeleted = qs.includeDeleted === "true";
    const results = await Promise.all(terminalsToRead(user, qs).map((t) => queryTerminal(t, prefix)));
    return response(200, results.flat().filter(visible(includeDeleted)));
  }

  async function getRoute(event, user) {
    const qs = event.queryStringParameters || {};
    entityTypeOf(qs.sk);
    const includeDeleted = qs.includeDeleted === "true";
    const items = await Promise.all(terminalsToRead(user, qs).map((t) => getItem(t, qs.sk)));
    return response(200, items.filter(visible(includeDeleted)));
  }

  async function createEntity(entityType, input, user) {
    const terminalId = requireTerminal(user, input.terminalId);
    const record = await CLEANERS[entityType](input, lookups(terminalId), null);
    if (ID_FIELD[entityType]) record[ID_FIELD[entityType]] = randomUUID();
    const sk = sortKeyFor(entityType, record);

    // Equipment types and closures have natural keys: refuse a live duplicate, but allow
    // re-creating one that was deleted.
    const existing = ID_FIELD[entityType] ? null : await getItem(terminalId, sk);
    if (existing && !existing.deletedAt) {
      throw new HttpError(409, entityType === "EQTYPE"
        ? `Equipment type ${record.equipmentType} already exists at this terminal.`
        : `There's already a closure on ${record.date}.`);
    }
    const item = { terminalId, sk, record, createdAt: now().toISOString(), createdBy: user.email };
    await db.send(
      new PutCommand({
        TableName: TERMINAL_RESOURCES_TABLE,
        Item: item,
        ConditionExpression: existing ? "attribute_exists(deletedAt)" : "attribute_not_exists(sk)",
      })
    );
    return response(201, item);
  }

  // The generic create takes { terminalId, record: { entityType, ... } } or a flat record.
  async function createGenericRoute(event, user) {
    const body = parseBody(event);
    const input = body.record && typeof body.record === "object" ? { ...body.record, terminalId: body.terminalId } : body;
    const entityType = oneOf(input.entityType, "entityType", ENTITY_TYPES);
    return createEntity(entityType, input, user);
  }

  async function saveRoute(event, user) {
    const body = parseBody(event);
    const terminalId = requireTerminal(user, body.terminalId);
    const entityType = entityTypeOf(body.sk);
    const changes = body.record ?? {};
    if (typeof changes !== "object" || Array.isArray(changes)) throw new HttpError(400, "record must be an object.");

    const existing = await getItem(terminalId, body.sk);
    if (!existing?.record || existing.deletedAt) throw new HttpError(404, "That terminal resource wasn't found.");

    for (const field of IMMUTABLE[entityType]) {
      if (field in changes && changes[field] !== existing.record[field]) {
        throw new HttpError(400, `${field} can't be changed. Delete this one and create a new one instead.`);
      }
    }
    const merged = { ...existing.record, ...changes };
    if (entityType === "GANG" && ("equipmentTypes" in changes || "equipmentType" in changes)) {
      merged.equipmentTypes = changes.equipmentTypes ?? changes.equipmentType;
    }
    const record = await CLEANERS[entityType](merged, lookups(terminalId), existing.record);
    const item = { ...existing, record, updatedAt: now().toISOString(), updatedBy: user.email };
    await db.send(
      new PutCommand({
        TableName: TERMINAL_RESOURCES_TABLE,
        Item: item,
        ConditionExpression: "attribute_exists(sk) AND attribute_not_exists(deletedAt)",
      })
    );
    return response(200, item);
  }

  async function deleteRoute(event, user) {
    const qs = event.queryStringParameters || {};
    const terminalId = requireTerminal(user, qs.terminalId);
    const entityType = entityTypeOf(qs.sk);
    const existing = await getItem(terminalId, qs.sk);
    if (!existing || existing.deletedAt) throw new HttpError(404, "That terminal resource wasn't found.");

    if (entityType === "CLOSURE" || !existing.record) {
      await db.send(new DeleteCommand({ TableName: TERMINAL_RESOURCES_TABLE, Key: { terminalId, sk: qs.sk } }));
      return response(200, { terminalId, sk: qs.sk, deleted: true });
    }

    if (entityType === "EQTYPE") {
      const code = existing.record.equipmentType;
      const units = (await lookups(terminalId).list("UNIT#")).filter(
        (u) => codeOrNull(u.record.equipmentType) === code
      );
      if (units.length) {
        throw new HttpError(409, `${existing.record.label || code} is used by ${units.length} unit(s): ${units
          .map((u) => u.record.name)
          .join(", ")}. Delete or change those units first.`);
      }
    }

    const nowIso = now().toISOString();
    const item = {
      ...existing,
      record: { ...existing.record, active: false },
      deletedAt: nowIso,
      deletedBy: user.email,
      updatedAt: nowIso,
      updatedBy: user.email,
    };
    await db.send(
      new PutCommand({
        TableName: TERMINAL_RESOURCES_TABLE,
        Item: item,
        ConditionExpression: "attribute_exists(sk) AND attribute_not_exists(deletedAt)",
      })
    );
    return response(200, { terminalId, sk: qs.sk, deleted: true });
  }

  // One entry per terminal the user can see, with the BerthConfig name, timezone and weekly hours.
  async function listHoursRoute(event, user) {
    const results = await Promise.all(
      terminalsToRead(user, event.queryStringParameters || {}).map(async (terminalId) => {
        const { Item } = await db.send(new GetCommand({ TableName: BERTH_CONFIG_TABLE, Key: { terminalId } }));
        const stored = Item?.weeklyHours && typeof Item.weeklyHours === "object" ? Item.weeklyHours : {};
        return {
          terminalId,
          terminalName: Item?.terminalName ?? null,
          timezone: Item?.timezone ?? null,
          configured: Boolean(Item),
          weeklyHours: Object.fromEntries(DAYS.map((day) => [day, Array.isArray(stored[day]) ? stored[day] : []])),
          updatedAt: Item?.updatedAt ?? null,
          updatedBy: Item?.updatedBy ?? null,
        };
      })
    );
    return response(200, results);
  }

  async function saveHoursRoute(event, user) {
    const body = parseBody(event);
    const terminalId = requireTerminal(user, body.terminalId);
    const weeklyHours = cleanWeeklyHours(body.weeklyHours);
    // Optional: omit timezone to leave the stored one unchanged.
    const timezone = body.timezone === undefined || body.timezone === null ? undefined : cleanTimeZone(body.timezone);
    const nowIso = now().toISOString();
    const values = { ":w": weeklyHours, ":now": nowIso, ":by": user.email };
    if (timezone) values[":tz"] = timezone;
    try {
      await db.send(
        new UpdateCommand({
          TableName: BERTH_CONFIG_TABLE,
          Key: { terminalId },
          // "timezone" is a DynamoDB reserved word, so it goes through a name placeholder.
          UpdateExpression: `SET weeklyHours = :w, ${timezone ? "#tz = :tz, " : ""}updatedAt = :now, updatedBy = :by`,
          ConditionExpression: "attribute_exists(terminalId)",
          ExpressionAttributeNames: timezone ? { "#tz": "timezone" } : undefined,
          ExpressionAttributeValues: values,
        })
      );
    } catch (err) {
      if (err?.name === "ConditionalCheckFailedException") {
        throw new HttpError(404, `Terminal ${terminalId} has no BerthConfig record yet.`);
      }
      throw err;
    }
    return response(200, { terminalId, weeklyHours, timezone: timezone ?? null, updatedAt: nowIso, updatedBy: user.email });
  }

  const routes = {
    "GET /listTerminalHours": listHoursRoute,
    "PUT /saveTerminalHours": saveHoursRoute,
    "GET /listTerminalResource": (e, u) => listRoute(e, u, ""),
    "GET /listEquipemnts": (e, u) => listRoute(e, u, "EQTYPE#"),
    "GET /listUnits": (e, u) => listRoute(e, u, "UNIT#"),
    "GET /listGangs": (e, u) => listRoute(e, u, "GANG#"),
    "GET /listClosures": (e, u) => listRoute(e, u, "CLOSURE#"),
    "GET /listOutages": (e, u) => listRoute(e, u, "OUTAGE#"),
    "GET /getTerminalResource": getRoute,
    "POST /createTerminalResource": createGenericRoute,
    "POST /createEquipment": (e, u) => createEntity("EQTYPE", parseBody(e), u),
    "POST /createUnit": (e, u) => createEntity("UNIT", parseBody(e), u),
    "POST /createGang": (e, u) => createEntity("GANG", parseBody(e), u),
    "POST /createClosure": (e, u) => createEntity("CLOSURE", parseBody(e), u),
    "POST /createOutage": (e, u) => createEntity("OUTAGE", parseBody(e), u),
    "PUT /saveTerminalResource": saveRoute,
    "DELETE /deleteTerminalResource": deleteRoute,
  };

  return async function handler(event) {
    try {
      if (event?.httpMethod === "OPTIONS") return response(200, { ok: true });
      const route = routes[routeKey(event)];
      if (!route) return response(404, { message: `Unsupported route: ${routeKey(event)}` });
      const user = await authenticate(event);
      return await route(event, user);
    } catch (err) {
      if (err instanceof HttpError) return response(err.statusCode, { message: err.message });
      if (err?.name === "ConditionalCheckFailedException") {
        return response(409, { message: "Someone else changed this record. Reload and try again." });
      }
      console.error("terminal-resource error:", err);
      return response(500, { message: "Something went wrong. Try again." });
    }
  };
}
