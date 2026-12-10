import { test, describe, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import {
  CognitoIdentityProviderClient,
  AdminGetUserCommand,
  ListUsersInGroupCommand,
} from "@aws-sdk/client-cognito-identity-provider";

const attrs = (obj) => Object.entries(obj).map(([Name, Value]) => ({ Name, Value }));
const user = (Username, org, role, extra = {}) => ({
  Username,
  Enabled: true,
  UserStatus: "CONFIRMED",
  Attributes: attrs({ email: `${Username}@example.com`, "custom:organization": org, "custom:role": role }),
  ...extra,
});

let callers;
let groups;

// Stub Cognito before the Lambda module creates its client.
CognitoIdentityProviderClient.prototype.send = async function (command) {
  if (command instanceof AdminGetUserCommand) {
    const found = callers[command.input.Username];
    if (!found) throw new Error("UserNotFoundException");
    return { UserAttributes: attrs(found) };
  }
  if (command instanceof ListUsersInGroupCommand) {
    return { Users: groups[command.input.GroupName] ?? [] };
  }
  throw new Error(`Unexpected command ${command.constructor.name}`);
};

let handler;
before(async () => {
  ({ handler } = await import("./index.mjs"));
});

const call = (username) =>
  handler({
    httpMethod: "GET",
    requestContext: { resourcePath: "/listAvailableOperators", authorizer: { claims: { username } } },
  });

describe("GET /listAvailableOperators", () => {
  beforeEach(() => {
    callers = {
      tpl: { "custom:role": "Third Party Logistics Provider", "custom:organization": "Leidos" },
      tplNoOrg: { "custom:role": "Third Party Logistics Provider" },
      trucker: { "custom:role": "Trucking Operator", "custom:organization": "Leidos" },
    };
    groups = {
      pcis_Trucking_Operator: [
        user("truck1", "Leidos", "Trucking Operator"),
        user("truck2", " leidos ", "Trucking Operator"),
        user("truckOther", "Acme", "Trucking Operator"),
        user("truckDisabled", "Leidos", "Trucking Operator", { Enabled: false }),
        user("truckUnconfirmed", "Leidos", "Trucking Operator", { UserStatus: "UNCONFIRMED" }),
        user("truckNoOrg", "", "Trucking Operator"),
      ],
      pcis_Rail_Operator: [
        user("rail1", "Leidos", "Rail Operator"),
        user("truck1", "Leidos", "Trucking Operator"), // duplicate across groups
      ],
    };
  });

  test("returns only enabled, confirmed operators in the caller's organization", async () => {
    const res = await call("tpl");
    assert.equal(res.statusCode, 200);
    const names = JSON.parse(res.body).users.map((u) => u.Username).sort();
    assert.deepEqual(names, ["rail1", "truck1", "truck2"]);
  });

  test("rejects non-3PL callers", async () => {
    const res = await call("trucker");
    assert.equal(res.statusCode, 403);
  });

  test("identifies the caller from the bearer token behind a Lambda authorizer", async () => {
    const payload = Buffer.from(JSON.stringify({ sub: "abc", username: "tpl" })).toString("base64url");
    const res = await handler({
      httpMethod: "GET",
      headers: { Authorization: `Bearer header.${payload}.signature` },
      requestContext: {
        resourcePath: "/listAvailableOperators",
        authorizer: { principalId: "PCIS::User::\"abc\"", actionId: "get /listAvailableOperators" },
      },
    });
    assert.equal(res.statusCode, 200);
    const names = JSON.parse(res.body).users.map((u) => u.Username).sort();
    assert.deepEqual(names, ["rail1", "truck1", "truck2"]);
  });

  test("returns 401 when no caller identity is present", async () => {
    const res = await handler({
      httpMethod: "GET",
      requestContext: { resourcePath: "/listAvailableOperators", authorizer: { claims: {} } },
    });
    assert.equal(res.statusCode, 401);
  });

  test("returns an empty list when the caller has no organization", async () => {
    const res = await call("tplNoOrg");
    assert.equal(res.statusCode, 200);
    assert.deepEqual(JSON.parse(res.body).users, []);
  });
});
