import { test, describe, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createTerminalResourceHandler, parseTerminalIds, localDateTime, equipmentCode } from "./terminal-resource.mjs";

const NOW = new Date("2026-11-24T15:00:00Z");

// In-memory stand-in for the DynamoDB document client (TerminalResources only).
class FakeDb {
  constructor() {
    this.items = new Map();
    this.berthConfig = new Map();
    this.calls = [];
  }
  k(key) {
    return `${key.terminalId}|${key.sk}`;
  }
  seed(item) {
    this.items.set(this.k(item), structuredClone(item));
  }
  get(terminalId, sk) {
    return this.items.get(this.k({ terminalId, sk }));
  }
  async send(cmd) {
    const name = cmd.constructor.name;
    const input = cmd.input;
    this.calls.push(name);
    if (input.TableName === "BerthConfig") {
      if (name === "GetCommand") return { Item: structuredClone(this.berthConfig.get(input.Key.terminalId)) };
      if (name === "UpdateCommand") {
        const existing = this.berthConfig.get(input.Key.terminalId);
        if (!existing) {
          const err = new Error("The conditional request failed");
          err.name = "ConditionalCheckFailedException";
          throw err;
        }
        const v = input.ExpressionAttributeValues;
        Object.assign(existing, { weeklyHours: v[":w"], updatedAt: v[":now"], updatedBy: v[":by"] });
        if (v[":tz"]) {
          assert.match(input.UpdateExpression, /#tz = :tz/);
          assert.equal(input.ExpressionAttributeNames["#tz"], "timezone");
          existing.timezone = v[":tz"];
        }
        return {};
      }
      throw new Error(`Unexpected BerthConfig command ${name}`);
    }
    if (name === "GetCommand") {
      const item = this.items.get(this.k(input.Key));
      return { Item: item && structuredClone(item) };
    }
    if (name === "QueryCommand") {
      assert.ok(!/\bOR\b/.test(input.KeyConditionExpression), "key conditions can't use OR");
      const t = input.ExpressionAttributeValues[":t"];
      const p = input.ExpressionAttributeValues[":p"] ?? "";
      const all = [...this.items.values()].filter((i) => i.terminalId === t && i.sk.startsWith(p));
      // One item per page, to exercise paging.
      const start = input.ExclusiveStartKey ? all.findIndex((i) => i.sk === input.ExclusiveStartKey.sk) + 1 : 0;
      const page = all.slice(start, start + 1);
      const more = start + 1 < all.length;
      return { Items: structuredClone(page), LastEvaluatedKey: more ? { terminalId: t, sk: page[0].sk } : undefined };
    }
    if (name === "PutCommand") {
      const existing = this.items.get(this.k(input.Item));
      const cond = input.ConditionExpression || "";
      const fail = () => {
        const err = new Error("The conditional request failed");
        err.name = "ConditionalCheckFailedException";
        throw err;
      };
      if (cond.includes("attribute_not_exists(sk)") && existing) fail();
      if (cond.includes("attribute_exists(sk)") && !existing) fail();
      if (cond.includes("attribute_not_exists(deletedAt)") && existing?.deletedAt) fail();
      if (cond === "attribute_exists(deletedAt)" && !existing?.deletedAt) fail();
      this.items.set(this.k(input.Item), structuredClone(input.Item));
      return {};
    }
    if (name === "DeleteCommand") {
      this.items.delete(this.k(input.Key));
      return {};
    }
    throw new Error(`Unexpected command ${name}`);
  }
}

const TOKENS = {
  "to-nnmt": { username: "to1", "cognito:groups": ["pcis_Terminal_Operator"] },
  "to-two": { username: "to2", "cognito:groups": ["pcis_Terminal_Operator"] },
  "to-none": { username: "to3", "cognito:groups": ["pcis_Terminal_Operator"] },
  "to-nmt": { username: "to4", "cognito:groups": ["pcis_Terminal_Operator"] },
  bco: { username: "bco1", "cognito:groups": ["pcis_Beneficial_Cargo_Owner"] },
};
const USERS = {
  to1: { email: "to@nnmt.test", "custom:terminalId": "NHMT" },
  to2: { email: "to@both.test", "custom:terminalId": "NHMT, SHMT" },
  to3: { email: "to@none.test" },
  to4: { email: "to@nmt.test", "custom:terminalId": "NMT" },
  bco1: { email: "bco@x.test", "custom:terminalId": "NHMT" },
};

let db;
let handler;

function call(route, { token = "to-nnmt", body, qs } = {}) {
  const [method, path] = route.split(" ");
  return handler({
    httpMethod: method,
    requestContext: { resourcePath: path },
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    queryStringParameters: qs ?? null,
    body: body === undefined ? null : JSON.stringify(body),
  }).then((r) => ({ status: r.statusCode, body: JSON.parse(r.body), headers: r.headers }));
}

function item(sk, record, extra = {}) {
  return { terminalId: "NHMT", sk, record, createdAt: "2026-11-01T00:00:00Z", createdBy: "seed", ...extra };
}

beforeEach(() => {
  db = new FakeDb();
  handler = createTerminalResourceHandler({
    db,
    now: () => NOW,
    verify: async (token) => {
      if (!TOKENS[token]) throw new Error("bad token");
      return TOKENS[token];
    },
    getUser: async (username) => ({ username, attributes: USERS[username] }),
  });
  db.seed(item("EQTYPE#FORKLIFT", { entityType: "EQTYPE", equipmentType: "FORKLIFT", label: "Forklift", defaultDurationMins: 60, active: true }));
  db.seed(item("EQTYPE#CRANE", { entityType: "EQTYPE", equipmentType: "CRANE", label: "Crane", defaultDurationMins: 90, active: true }));
  db.seed(item("UNIT#u1", { entityType: "UNIT", unitId: "u1", name: "Forklift 1", equipmentType: "Forklift", inService: true }));
  db.seed(item("GANG#g1", { entityType: "GANG", gangId: "g1", name: "Gang A", equipmentType: ["FORKLIFT"], active: true }));
  db.seed({ terminalId: "SHMT", sk: "EQTYPE#CRANE", record: { entityType: "EQTYPE", equipmentType: "CRANE", label: "Crane", defaultDurationMins: 90, active: true } });
});

describe("authentication and access", () => {
  test("no token is 401 with CORS headers", async () => {
    const r = await call("GET /listUnits", { token: null });
    assert.equal(r.status, 401);
    assert.equal(r.headers["Access-Control-Allow-Origin"], "*");
  });

  test("a token that fails verification is 401", async () => {
    assert.equal((await call("GET /listUnits", { token: "forged" })).status, 401);
  });

  test("a user who isn't a Terminal Operator is 403, even with a terminal", async () => {
    assert.equal((await call("GET /listUnits", { token: "bco" })).status, 403);
  });

  test("a Terminal Operator with no terminal is 403", async () => {
    assert.equal((await call("GET /listUnits", { token: "to-none" })).status, 403);
  });

  test("terminal match is exact, not a substring: NMT can't write to NHMT", async () => {
    const r = await call("POST /createClosure", { token: "to-nmt", body: { terminalId: "NHMT", date: "2026-12-24", reason: "Eve" } });
    assert.equal(r.status, 403);
  });

  test("parseTerminalIds trims and drops blanks", () => {
    assert.deepEqual(parseTerminalIds(" NHMT, SHMT ,,"), ["NHMT", "SHMT"]);
  });

  test("unknown routes are 404 before auth", async () => {
    assert.equal((await call("GET /nope", { token: null })).status, 404);
  });
});

describe("lists", () => {
  test("a user with two terminals gets both, one query each, across pages", async () => {
    const r = await call("GET /listEquipemnts", { token: "to-two" });
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.map((i) => `${i.terminalId}:${i.sk}`).sort(), ["NHMT:EQTYPE#CRANE", "NHMT:EQTYPE#FORKLIFT", "SHMT:EQTYPE#CRANE"]);
  });

  test("?terminalId narrows to one terminal and is access-checked", async () => {
    const r = await call("GET /listEquipemnts", { token: "to-two", qs: { terminalId: "SHMT" } });
    assert.deepEqual(r.body.map((i) => i.sk), ["EQTYPE#CRANE"]);
    assert.equal((await call("GET /listEquipemnts", { qs: { terminalId: "SHMT" } })).status, 403);
  });

  test("deleted and record-less items are hidden unless includeDeleted=true", async () => {
    db.seed(item("GANG#old", { entityType: "GANG", gangId: "old", name: "Old", equipmentTypes: ["CRANE"], active: false }, { deletedAt: "x" }));
    db.seed({ terminalId: "NHMT", sk: "GANG#broken", createdAt: "x" });
    assert.deepEqual((await call("GET /listGangs")).body.map((i) => i.sk), ["GANG#g1"]);
    assert.deepEqual((await call("GET /listGangs", { qs: { includeDeleted: "true" } })).body.map((i) => i.sk).sort(), ["GANG#g1", "GANG#old"]);
  });

  test("getTerminalResource returns the matching item as an array", async () => {
    const r = await call("GET /getTerminalResource", { qs: { sk: "EQTYPE#CRANE" } });
    assert.equal(r.status, 200);
    assert.equal(r.body.length, 1);
    assert.equal((await call("GET /getTerminalResource", { qs: { sk: "bogus" } })).status, 400);
  });
});

describe("equipment types", () => {
  test("create normalizes the code, fills defaults and returns the item", async () => {
    const r = await call("POST /createEquipment", { body: { terminalId: "NHMT", equipmentType: "Heavy-lift crane", label: "Heavy-Lift Crane", defaultDurationMins: "180" } });
    assert.equal(r.status, 201);
    assert.equal(r.body.sk, "EQTYPE#HEAVY_LIFT_CRANE");
    assert.deepEqual(r.body.record, { entityType: "EQTYPE", equipmentType: "HEAVY_LIFT_CRANE", label: "Heavy-Lift Crane", defaultDurationMins: 180, active: true });
    assert.equal(r.body.createdBy, "to@nnmt.test");
  });

  test("gangsRequired is no longer stored, and an old value is dropped on save", async () => {
    db.seed(item("EQTYPE#OLD", { entityType: "EQTYPE", equipmentType: "OLD", label: "Old", defaultDurationMins: 30, gangsRequired: 2, active: true }));
    const created = await call("POST /createEquipment", { body: { terminalId: "NHMT", equipmentType: "NEW", label: "New", defaultDurationMins: 30, gangsRequired: 3 } });
    assert.equal(created.body.record.gangsRequired, undefined);
    await call("PUT /saveTerminalResource", { body: { terminalId: "NHMT", sk: "EQTYPE#OLD", record: { label: "Older" } } });
    assert.equal(db.get("NHMT", "EQTYPE#OLD").record.gangsRequired, undefined);
  });

  test("a duplicate is 409, not 500", async () => {
    const r = await call("POST /createEquipment", { body: { terminalId: "NHMT", equipmentType: "CRANE", label: "Crane", defaultDurationMins: 90 } });
    assert.equal(r.status, 409);
  });

  test("bad values are 400 with a message", async () => {
    for (const body of [
      { terminalId: "NHMT", equipmentType: "X", label: "", defaultDurationMins: 60 },
      { terminalId: "NHMT", equipmentType: "X", label: "X", defaultDurationMins: 0 },
      { terminalId: "NHMT", equipmentType: "9X", label: "X", defaultDurationMins: 60 },
      { terminalId: "NHMT", equipmentType: "X", label: "X", defaultDurationMins: 60, active: "yes" },
    ]) {
      const r = await call("POST /createEquipment", { body });
      assert.equal(r.status, 400, JSON.stringify(body));
      assert.ok(r.body.message);
    }
  });

  test("can't delete a type that a unit uses; can after the unit is gone, and can re-create it", async () => {
    let r = await call("DELETE /deleteTerminalResource", { qs: { terminalId: "NHMT", sk: "EQTYPE#FORKLIFT" } });
    assert.equal(r.status, 409);
    assert.match(r.body.message, /Forklift 1/);
    assert.equal((await call("DELETE /deleteTerminalResource", { qs: { terminalId: "NHMT", sk: "UNIT#u1" } })).status, 200);
    assert.equal((await call("DELETE /deleteTerminalResource", { qs: { terminalId: "NHMT", sk: "EQTYPE#FORKLIFT" } })).status, 200);
    const deleted = db.get("NHMT", "EQTYPE#FORKLIFT");
    assert.equal(deleted.record.active, false);
    assert.equal(deleted.deletedBy, "to@nnmt.test");
    r = await call("POST /createEquipment", { body: { terminalId: "NHMT", equipmentType: "FORKLIFT", label: "Forklift", defaultDurationMins: 45 } });
    assert.equal(r.status, 201);
    assert.equal(db.get("NHMT", "EQTYPE#FORKLIFT").deletedAt, undefined);
  });
});

describe("save", () => {
  test("changes allowed fields, drops unknown ones, records who and when", async () => {
    const r = await call("PUT /saveTerminalResource", { body: { terminalId: "NHMT", sk: "EQTYPE#CRANE", record: { defaultDurationMins: 120, hacked: true } } });
    assert.equal(r.status, 200);
    const saved = db.get("NHMT", "EQTYPE#CRANE");
    assert.equal(saved.record.defaultDurationMins, 120);
    assert.equal(saved.record.hacked, undefined);
    assert.equal(saved.updatedBy, "to@nnmt.test");
    assert.equal(saved.createdBy, "seed");
  });

  test("can't change entityType, the id or the natural key", async () => {
    for (const [sk, record] of [
      ["EQTYPE#CRANE", { entityType: "GANG" }],
      ["EQTYPE#CRANE", { equipmentType: "FORKLIFT" }],
      ["UNIT#u1", { unitId: "other" }],
      ["GANG#g1", { gangId: "other" }],
    ]) {
      assert.equal((await call("PUT /saveTerminalResource", { body: { terminalId: "NHMT", sk, record } })).status, 400, sk);
    }
  });

  test("a deleted or missing record is 404", async () => {
    assert.equal((await call("PUT /saveTerminalResource", { body: { terminalId: "NHMT", sk: "UNIT#nope", record: {} } })).status, 404);
  });

  test("saving a legacy gang moves equipmentType to equipmentTypes", async () => {
    await call("PUT /saveTerminalResource", { body: { terminalId: "NHMT", sk: "GANG#g1", record: { notes: "day crew" } } });
    const g = db.get("NHMT", "GANG#g1").record;
    assert.deepEqual(g.equipmentTypes, ["FORKLIFT"]);
    assert.equal(g.equipmentType, undefined);
    assert.equal(g.notes, "day crew");
  });

  test("saving a legacy unit normalizes its type code", async () => {
    await call("PUT /saveTerminalResource", { body: { terminalId: "NHMT", sk: "UNIT#u1", record: { name: "Forklift One" } } });
    assert.equal(db.get("NHMT", "UNIT#u1").record.equipmentType, "FORKLIFT");
  });

  test("a null optional field clears it", async () => {
    await call("PUT /saveTerminalResource", { body: { terminalId: "NHMT", sk: "UNIT#u1", record: { defaultDurationMins: 30 } } });
    assert.equal(db.get("NHMT", "UNIT#u1").record.defaultDurationMins, 30);
    await call("PUT /saveTerminalResource", { body: { terminalId: "NHMT", sk: "UNIT#u1", record: { defaultDurationMins: null } } });
    assert.equal(db.get("NHMT", "UNIT#u1").record.defaultDurationMins, undefined);
  });
});

describe("units and gangs", () => {
  test("a unit's type must be an existing, active equipment type", async () => {
    assert.equal((await call("POST /createUnit", { body: { terminalId: "NHMT", name: "Reach 1", equipmentType: "REACH_STACKER" } })).status, 400);
    const r = await call("POST /createUnit", { body: { terminalId: "NHMT", name: "Crane 1", equipmentType: "crane" } });
    assert.equal(r.status, 201);
    assert.match(r.body.sk, /^UNIT#[0-9a-f-]{36}$/);
    assert.equal(r.body.record.unitId, r.body.sk.slice(5));
    assert.equal(r.body.record.inService, true);
  });

  test("names are unique per terminal, ignoring case", async () => {
    assert.equal((await call("POST /createUnit", { body: { terminalId: "NHMT", name: "forklift 1", equipmentType: "FORKLIFT" } })).status, 409);
    assert.equal((await call("POST /createGang", { body: { terminalId: "NHMT", name: "GANG A", equipmentTypes: ["CRANE"] } })).status, 409);
  });

  test("renaming a unit to its own name is fine", async () => {
    assert.equal((await call("PUT /saveTerminalResource", { body: { terminalId: "NHMT", sk: "UNIT#u1", record: { name: "Forklift 1" } } })).status, 200);
  });

  test("a gang needs only a name; any equipment types listed must be known", async () => {
    const plain = await call("POST /createGang", { body: { terminalId: "NHMT", name: "Gang C" } });
    assert.equal(plain.status, 201);
    assert.deepEqual(plain.body.record.equipmentTypes, []);
    assert.equal((await call("POST /createGang", { body: { terminalId: "NHMT", name: "Gang B", equipmentTypes: ["BOAT"] } })).status, 400);
    const r = await call("POST /createGang", { body: { terminalId: "NHMT", name: "Gang B", equipmentTypes: ["crane", "CRANE", "Forklift"] } });
    assert.equal(r.status, 201);
    assert.deepEqual(r.body.record.equipmentTypes, ["CRANE", "FORKLIFT"]);
  });

  test("deleting a gang is soft", async () => {
    assert.equal((await call("DELETE /deleteTerminalResource", { qs: { terminalId: "NHMT", sk: "GANG#g1" } })).status, 200);
    const g = db.get("NHMT", "GANG#g1");
    assert.equal(g.record.active, false);
    assert.equal(g.deletedAt, NOW.toISOString());
    assert.equal((await call("DELETE /deleteTerminalResource", { qs: { terminalId: "NHMT", sk: "GANG#g1" } })).status, 404);
  });

  test("a record with no body is removed outright", async () => {
    db.seed({ terminalId: "NHMT", sk: "GANG#broken", createdAt: "x" });
    assert.equal((await call("DELETE /deleteTerminalResource", { qs: { terminalId: "NHMT", sk: "GANG#broken" } })).status, 200);
    assert.equal(db.get("NHMT", "GANG#broken"), undefined);
  });
});

describe("closures", () => {
  test("closed all day, or reduced hours that are sorted and can't overlap", async () => {
    let r = await call("POST /createClosure", { body: { terminalId: "NHMT", date: "2026-12-25", reason: "Christmas" } });
    assert.equal(r.status, 201);
    assert.equal(r.body.record.openIntervals, undefined);
    r = await call("POST /createClosure", { body: { terminalId: "NHMT", date: "2026-12-24", reason: "Eve", openIntervals: [{ open: "13:00", close: "15:00" }, { open: "07:00", close: "12:00" }] } });
    assert.deepEqual(r.body.record.openIntervals.map((i) => i.open), ["07:00", "13:00"]);
    r = await call("POST /createClosure", { body: { terminalId: "NHMT", date: "2026-12-31", reason: "NYE", openIntervals: [{ open: "07:00", close: "12:00" }, { open: "11:00", close: "15:00" }] } });
    assert.equal(r.status, 400);
  });

  test("bad dates and duplicate dates are refused", async () => {
    assert.equal((await call("POST /createClosure", { body: { terminalId: "NHMT", date: "2026-02-30", reason: "x" } })).status, 400);
    await call("POST /createClosure", { body: { terminalId: "NHMT", date: "2026-12-25", reason: "x" } });
    assert.equal((await call("POST /createClosure", { body: { terminalId: "NHMT", date: "2026-12-25", reason: "y" } })).status, 409);
  });

  test("deleting a closure removes it", async () => {
    await call("POST /createClosure", { body: { terminalId: "NHMT", date: "2026-12-25", reason: "x" } });
    assert.equal((await call("DELETE /deleteTerminalResource", { qs: { terminalId: "NHMT", sk: "CLOSURE#2026-12-25" } })).status, 200);
    assert.equal(db.get("NHMT", "CLOSURE#2026-12-25"), undefined);
  });
});

describe("outages", () => {
  const base = { terminalId: "NHMT", resourceType: "UNIT", resourceId: "u1", reason: "Maintenance", startAt: "2026-12-15T08:00", endAt: "2026-12-15T12:00:00" };

  test("one-off outage on an existing unit, stored in local time", async () => {
    const r = await call("POST /createOutage", { body: base });
    assert.equal(r.status, 201);
    assert.equal(r.body.record.startAt, "2026-12-15T08:00:00");
    assert.equal(r.body.record.recurrence, undefined);
  });

  test("UTC or offset times, end before start, and unknown targets are refused", async () => {
    assert.equal((await call("POST /createOutage", { body: { ...base, startAt: "2026-12-15T13:00:00Z" } })).status, 400);
    assert.equal((await call("POST /createOutage", { body: { ...base, endAt: "2026-12-15T07:00:00" } })).status, 400);
    assert.equal((await call("POST /createOutage", { body: { ...base, resourceId: "nope" } })).status, 400);
    assert.equal((await call("POST /createOutage", { body: { ...base, resourceType: "GANG" } })).status, 400);
  });

  test("weekly repeat needs days; numbers are coerced and lists sorted", async () => {
    assert.equal((await call("POST /createOutage", { body: { ...base, recurrence: { frequency: "WEEKLY", interval: 1 } } })).status, 400);
    const r = await call("POST /createOutage", { body: { ...base, recurrence: { frequency: "weekly", interval: "2", daysOfWeek: ["WED", "MON", "MON"] } } });
    assert.deepEqual(r.body.record.recurrence, { frequency: "WEEKLY", interval: 2, daysOfWeek: ["MON", "WED"] });
  });

  test("monthly keeps only the fields its cycle uses", async () => {
    const r = await call("POST /createOutage", {
      body: { ...base, recurrence: { frequency: "MONTHLY", interval: 3, cycle: "EACH", daysOfMonth: ["27", 10, 15], weekNumber: "THIRD" } },
    });
    assert.deepEqual(r.body.record.recurrence, { frequency: "MONTHLY", interval: 3, cycle: "EACH", daysOfMonth: [10, 15, 27] });
    assert.equal((await call("POST /createOutage", { body: { ...base, recurrence: { frequency: "MONTHLY", interval: 1 } } })).status, 400);
    assert.equal((await call("POST /createOutage", { body: { ...base, recurrence: { frequency: "MONTHLY", interval: 1, cycle: "ON_THE", weekNumber: "LAST" } } })).status, 400);
  });

  test("yearly needs months; until can't be before the start", async () => {
    assert.equal((await call("POST /createOutage", { body: { ...base, recurrence: { frequency: "YEARLY", interval: 1 } } })).status, 400);
    const r = await call("POST /createOutage", { body: { ...base, recurrence: { frequency: "YEARLY", interval: 1, months: [12, 6], cycle: "ON_THE", weekNumber: "FIRST", dayOfWeek: "MON", until: "2030-01-01" } } });
    assert.deepEqual(r.body.record.recurrence.months, [6, 12]);
    assert.equal((await call("POST /createOutage", { body: { ...base, recurrence: { frequency: "DAILY", interval: 1, until: "2026-12-01" } } })).status, 400);
  });

  test("saving recurrence: null turns a repeat into a one-off", async () => {
    const created = await call("POST /createOutage", { body: { ...base, recurrence: { frequency: "DAILY", interval: 1 } } });
    const r = await call("PUT /saveTerminalResource", { body: { terminalId: "NHMT", sk: created.body.sk, record: { recurrence: null } } });
    assert.equal(r.status, 200);
    assert.equal(db.get("NHMT", created.body.sk).record.recurrence, undefined);
  });
});

describe("generic create", () => {
  test("dispatches on entityType and validates like the typed routes", async () => {
    const r = await call("POST /createTerminalResource", { body: { terminalId: "NHMT", record: { entityType: "CLOSURE", date: "2027-01-01", reason: "New Year" } } });
    assert.equal(r.status, 201);
    assert.equal(r.body.sk, "CLOSURE#2027-01-01");
    assert.equal((await call("POST /createTerminalResource", { body: { terminalId: "NHMT", sk: "ANYTHING", record: { entityType: "ROOT" } } })).status, 400);
  });
});

describe("weekly hours (BerthConfig)", () => {
  beforeEach(() => {
    db.berthConfig.set("NHMT", {
      terminalId: "NHMT", terminalName: "North Harbor Marine Terminal", timezone: "America/New_York",
      overtimeRatePerHour: "250", berthDesignations: ["16A"],
      weeklyHours: { MON: [{ open: "07:00", close: "17:00" }], SUN: [] },
    });
  });

  test("list returns all seven days, with missing days closed, plus the terminal's name", async () => {
    const r = await call("GET /listTerminalHours", { token: "to-two" });
    assert.equal(r.status, 200);
    const nnmt = r.body.find((t) => t.terminalId === "NHMT");
    assert.equal(nnmt.terminalName, "North Harbor Marine Terminal");
    assert.deepEqual(Object.keys(nnmt.weeklyHours), ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"]);
    assert.deepEqual(nnmt.weeklyHours.TUE, []);
    const pmt = r.body.find((t) => t.terminalId === "SHMT");
    assert.equal(pmt.configured, false);
  });

  test("save updates only weeklyHours and leaves the rest of BerthConfig alone", async () => {
    const r = await call("PUT /saveTerminalHours", {
      body: { terminalId: "NHMT", weeklyHours: { MON: [{ open: "13:00", close: "17:00" }, { open: "07:00", close: "12:00" }], TUE: [{ open: "07:00", close: "17:00" }] } },
    });
    assert.equal(r.status, 200);
    const cfg = db.berthConfig.get("NHMT");
    assert.deepEqual(cfg.weeklyHours.MON.map((i) => i.open), ["07:00", "13:00"]);
    assert.deepEqual(cfg.weeklyHours.SUN, []);
    assert.equal(cfg.overtimeRatePerHour, "250");
    assert.deepEqual(cfg.berthDesignations, ["16A"]);
    assert.equal(cfg.updatedBy, "to@nnmt.test");
  });

  test("timezone is optional, saved when given, and must be a real IANA zone", async () => {
    let r = await call("PUT /saveTerminalHours", { body: { terminalId: "NHMT", weeklyHours: {} } });
    assert.equal(r.status, 200);
    assert.equal(db.berthConfig.get("NHMT").timezone, "America/New_York");
    r = await call("PUT /saveTerminalHours", { body: { terminalId: "NHMT", weeklyHours: {}, timezone: "America/Chicago" } });
    assert.equal(r.status, 200);
    assert.equal(r.body.timezone, "America/Chicago");
    assert.equal(db.berthConfig.get("NHMT").timezone, "America/Chicago");
    for (const timezone of ["Eastern", "America/Nowhere_City", "", 5]) {
      assert.equal((await call("PUT /saveTerminalHours", { body: { terminalId: "NHMT", weeklyHours: {}, timezone } })).status, 400, String(timezone));
    }
    assert.equal(db.berthConfig.get("NHMT").timezone, "America/Chicago");
  });

  test("bad days, bad times and overlaps are 400; no BerthConfig is 404; other terminals are 403", async () => {
    assert.equal((await call("PUT /saveTerminalHours", { body: { terminalId: "NHMT", weeklyHours: { MONDAY: [] } } })).status, 400);
    assert.equal((await call("PUT /saveTerminalHours", { body: { terminalId: "NHMT", weeklyHours: { MON: [{ open: "17:00", close: "07:00" }] } } })).status, 400);
    assert.equal((await call("PUT /saveTerminalHours", { body: { terminalId: "NHMT", weeklyHours: { MON: [{ open: "07:00", close: "12:00" }, { open: "11:00", close: "13:00" }] } } })).status, 400);
    assert.equal((await call("PUT /saveTerminalHours", { body: { terminalId: "NHMT", weeklyHours: [] } })).status, 400);
    assert.equal((await call("PUT /saveTerminalHours", { token: "to-two", body: { terminalId: "SHMT", weeklyHours: {} } })).status, 404);
    assert.equal((await call("PUT /saveTerminalHours", { body: { terminalId: "SHMT", weeklyHours: {} } })).status, 403);
  });
});

describe("helpers", () => {
  test("localDateTime and equipmentCode", () => {
    assert.equal(localDateTime("2026-12-15T08:05", "x"), "2026-12-15T08:05:00");
    assert.throws(() => localDateTime("2026-12-15T08:05:30", "x"));
    assert.equal(equipmentCode(" reach stacker "), "REACH_STACKER");
  });

  test("an unexpected error is a generic 500 without internals", async () => {
    db.send = async () => {
      throw new Error("secret table detail");
    };
    const r = await call("GET /listUnits");
    assert.equal(r.status, 500);
    assert.doesNotMatch(r.body.message, /secret/);
  });
});
