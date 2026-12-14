// One-off (2026-12-09): replace the real terminal IDs and details with placeholders.
//   NNMT -> NHMT "North Harbor Marine Terminal"     PMT -> SHMT "South Harbor Marine Terminal"
//
//   AWS_PROFILE=pcis AWS_REGION=us-east-1 node scripts/rename-terminal-ids.mjs --backup <file>            # dry run
//   AWS_PROFILE=pcis AWS_REGION=us-east-1 node scripts/rename-terminal-ids.mjs --backup <file> --apply    # write
//
// Where terminal IDs live (found by scanning every PCIS table): BerthConfig (key), TerminalResources (partition
// key), CargoUnits.terminalID, Reservations.terminalId and BerthRequests.terminalId. Events and moves don't store
// it. The Cognito attribute custom:terminalId on Terminal Operators is changed separately with the AWS CLI
// (aws cognito-idp admin-update-user-attributes), since this package doesn't ship the Cognito SDK.
//
// Order keeps the app working throughout: copy the keyed records (BerthConfig, TerminalResources) to the new IDs,
// move every reference over, then delete the old keyed records. Every write is conditional, so a re-run only does
// what's left. The backup file gets the before-image of every item and user touched; it's written before any change.

import { writeFileSync } from "node:fs";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DeleteCommand, DynamoDBDocumentClient, PutCommand, ScanCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
const RENAMES = {
  NNMT: {
    to: "NHMT",
    details: {
      terminalName: "North Harbor Marine Terminal",
      address: "100 Example Pier Rd, Anytown, VA 00000",
      terminalPhone: "555-0101",
      terminalEmail: "info@northharbor.example",
    },
  },
  PMT: {
    to: "SHMT",
    details: {
      terminalName: "South Harbor Marine Terminal",
      address: "200 Example Dock Ave, Anytown, VA 00000",
      terminalPhone: "555-0102",
      terminalEmail: "info@southharbor.example",
    },
  },
};
const REFERENCES = [
  { table: "CargoUnits", key: ["cargoUnitID"], field: "terminalID" },
  { table: "Reservations", key: ["reservationId"], field: "terminalId" },
  { table: "BerthRequests", key: ["requestId"], field: "terminalId" },
];

const args = process.argv.slice(2);
const APPLY = args.includes("--apply");
const backupPath = args[args.indexOf("--backup") + 1];
if (!args.includes("--backup") || !backupPath) throw new Error("Give a backup file: --backup <file>");

const db = DynamoDBDocumentClient.from(new DynamoDBClient({}), { marshallOptions: { removeUndefinedValues: true } });

async function scan(TableName) {
  const items = [];
  let ExclusiveStartKey;
  do {
    const page = await db.send(new ScanCommand({ TableName, ExclusiveStartKey }));
    items.push(...(page.Items || []));
    ExclusiveStartKey = page.LastEvaluatedKey;
  } while (ExclusiveStartKey);
  return items;
}

// ---- Plan --------------------------------------------------------------------------------------------------
const [berthConfig, resources, ...references] = await Promise.all([
  scan("BerthConfig"),
  scan("TerminalResources"),
  ...REFERENCES.map((r) => scan(r.table)),
]);

const plan = {
  berthConfig: berthConfig.filter((i) => RENAMES[i.terminalId]),
  resources: resources.filter((i) => RENAMES[i.terminalId]),
  references: REFERENCES.map((r, i) => ({ ...r, items: references[i].filter((item) => RENAMES[item[r.field]]) })),
};
const clash = [...berthConfig, ...resources].filter((i) => Object.values(RENAMES).some((r) => r.to === i.terminalId));

console.log(`BerthConfig: ${plan.berthConfig.map((i) => `${i.terminalId} -> ${RENAMES[i.terminalId].to} "${RENAMES[i.terminalId].details.terminalName}"`).join(", ") || "nothing"}`);
console.log(`TerminalResources: ${plan.resources.length} items to move`);
for (const r of plan.references) console.log(`${r.table}.${r.field}: ${r.items.length} items`);
if (clash.length) console.log(`Already present under a new ID (a re-run): ${clash.length} keyed items`);

writeFileSync(
  backupPath,
  JSON.stringify(
    {
      takenAt: new Date().toISOString(),
      renames: RENAMES,
      berthConfig: plan.berthConfig,
      terminalResources: plan.resources,
      ...Object.fromEntries(plan.references.map((r) => [r.table, r.items])),
    },
    null,
    1
  )
);
console.log(`Before-images written to ${backupPath}`);
if (!APPLY) {
  console.log("DRY RUN: nothing written.");
  process.exit(0);
}

// ---- Apply -------------------------------------------------------------------------------------------------
const conditional = async (cmd) => {
  try {
    await db.send(cmd);
    return 1;
  } catch (err) {
    if (err.name === "ConditionalCheckFailedException") return 0; // already done, or changed since: leave it
    throw err;
  }
};
const nowIso = new Date().toISOString();
const done = {};

// 1. Copies under the new IDs.
done.berthConfigCreated = 0;
for (const item of plan.berthConfig) {
  const { to, details } = RENAMES[item.terminalId];
  done.berthConfigCreated += await conditional(
    new PutCommand({
      TableName: "BerthConfig",
      Item: { ...item, ...details, terminalId: to, updatedAt: nowIso, updatedBy: "rename-terminal-ids" },
      ConditionExpression: "attribute_not_exists(terminalId)",
    })
  );
}
done.resourcesCopied = 0;
for (const item of plan.resources) {
  done.resourcesCopied += await conditional(
    new PutCommand({
      TableName: "TerminalResources",
      Item: { ...item, terminalId: RENAMES[item.terminalId].to },
      ConditionExpression: "attribute_not_exists(sk)",
    })
  );
}

// 2. References.
for (const r of plan.references) {
  done[r.table] = 0;
  for (const item of r.items) {
    const from = item[r.field];
    done[r.table] += await conditional(
      new UpdateCommand({
        TableName: r.table,
        Key: Object.fromEntries(r.key.map((k) => [k, item[k]])),
        UpdateExpression: "SET #f = :to",
        ConditionExpression: "#f = :from",
        ExpressionAttributeNames: { "#f": r.field },
        ExpressionAttributeValues: { ":to": RENAMES[from].to, ":from": from },
      })
    );
  }
}
// 3. The old keyed records.
done.resourcesDeleted = 0;
for (const item of plan.resources) {
  done.resourcesDeleted += await conditional(
    new DeleteCommand({ TableName: "TerminalResources", Key: { terminalId: item.terminalId, sk: item.sk }, ConditionExpression: "attribute_exists(sk)" })
  );
}
done.berthConfigDeleted = 0;
for (const item of plan.berthConfig) {
  done.berthConfigDeleted += await conditional(
    new DeleteCommand({ TableName: "BerthConfig", Key: { terminalId: item.terminalId }, ConditionExpression: "attribute_exists(terminalId)" })
  );
}
console.log("Applied:", JSON.stringify(done));
