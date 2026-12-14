// One-off backfill: set CargoUnits.terminalID on rows that have none. Without it a unit can't be reserved (its
// equipment can't be listed), and Terminal Operator screens never see it, since they filter on terminalID.
//
//   AWS_PROFILE=pcis AWS_REGION=us-east-1 node scripts/backfill-terminal-id.mjs --terminal NHMT           # dry run (default)
//   AWS_PROFILE=pcis AWS_REGION=us-east-1 node scripts/backfill-terminal-id.mjs --terminal NHMT --apply   # write
//
// The terminal is given, not guessed: the old imports never wrote one, and a vessel can berth at more than one
// terminal, so it can't be worked out from vesselID. --terminal must be a terminal in BerthConfig. Optional
// --only ID,ID,... limits the run to those units. Each write is conditioned on terminalID still being absent.

import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, GetCommand, ScanCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";

const TABLE = process.env.CARGO_UNITS_TABLE || "CargoUnits";
const BERTH_CONFIG_TABLE = process.env.BERTH_CONFIG_TABLE || "BerthConfig";
const APPLY = process.argv.includes("--apply");
const arg = (name) => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
};

async function main() {
  const terminalId = arg("--terminal");
  const only = arg("--only")?.split(",").map((s) => s.trim()).filter(Boolean);
  if (!terminalId) throw new Error("Give the terminal: --terminal NHMT");

  const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));
  const { Item: terminal } = await db.send(new GetCommand({ TableName: BERTH_CONFIG_TABLE, Key: { terminalId } }));
  if (!terminal) throw new Error(`Terminal ${terminalId} isn't in ${BERTH_CONFIG_TABLE}.`);

  const units = [];
  let ExclusiveStartKey;
  do {
    const page = await db.send(
      new ScanCommand({
        TableName: TABLE,
        ProjectionExpression: "cargoUnitID, terminalID, vesselID, transopEmail, assignmentStatus, reservationStatus",
        ExclusiveStartKey,
      })
    );
    units.push(...(page.Items || []));
    ExclusiveStartKey = page.LastEvaluatedKey;
  } while (ExclusiveStartKey);

  const plan = units
    .filter((u) => !u.terminalID && (!only || only.includes(u.cargoUnitID)))
    .sort((a, b) => a.cargoUnitID.localeCompare(b.cargoUnitID));

  console.log(`${APPLY ? "APPLY" : "DRY RUN"}: ${units.length} cargo units in ${TABLE}, ${plan.length} without a terminal → ${terminalId}\n`);
  console.log("cargoUnitID,vesselID,assignmentStatus,reservationStatus,transopEmail");
  for (const u of plan) {
    console.log([u.cargoUnitID, u.vesselID, u.assignmentStatus, u.reservationStatus, u.transopEmail].map((v) => `"${v ?? ""}"`).join(","));
  }
  if (only) {
    const missing = only.filter((id) => !plan.some((u) => u.cargoUnitID === id));
    if (missing.length) console.log(`\nNot updated (not found, or already has a terminal): ${missing.join(", ")}`);
  }

  if (!APPLY) {
    console.log("\nNothing written. Re-run with --apply to write.");
    return;
  }

  let written = 0;
  let skipped = 0;
  for (const u of plan) {
    try {
      await db.send(
        new UpdateCommand({
          TableName: TABLE,
          Key: { cargoUnitID: u.cargoUnitID },
          UpdateExpression: "SET terminalID = :t",
          ConditionExpression: "attribute_exists(cargoUnitID) AND attribute_not_exists(terminalID)",
          ExpressionAttributeValues: { ":t": terminalId },
        })
      );
      written++;
    } catch (err) {
      if (err.name !== "ConditionalCheckFailedException") throw err;
      skipped++;
    }
  }
  console.log(`\nWrote ${written}; skipped ${skipped} that changed since the scan.`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => {
    console.error(err.message || err);
    process.exit(1);
  });
}
