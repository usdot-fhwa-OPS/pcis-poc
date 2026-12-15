// One-off backfill: set CargoUnits.assignmentStatus (UNASSIGNED / PENDING / ACCEPTED) on existing rows,
// derived from the old reservationStatus field.
//
//   AWS_PROFILE=pcis AWS_REGION=us-east-1 node scripts/backfill-assignment-status.mjs           # dry run (default)
//   AWS_PROFILE=pcis AWS_REGION=us-east-1 node scripts/backfill-assignment-status.mjs --apply   # write
//
// Mapping: "unassigned" or no status → UNASSIGNED; "Pending Transportation Coordinator Approval" → PENDING; any later
// status (Pending Reservation, a visit status, Picked Up) → ACCEPTED, since the TC accepted before the visit began.
// Rows that already have an assignmentStatus are skipped; each write is conditioned on it still being absent, so a
// row the new code wrote in the meantime is never overwritten. The dry run lists every row and flags odd ones.

import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, ScanCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";

const TABLE = process.env.CARGO_UNITS_TABLE || "CargoUnits";
const APPLY = process.argv.includes("--apply");

export function assignmentStatusFor(reservationStatus) {
  if (!reservationStatus || reservationStatus === "unassigned") return "UNASSIGNED";
  if (reservationStatus === "Pending Transportation Coordinator Approval") return "PENDING";
  return "ACCEPTED";
}

export function warningFor(unit, assignmentStatus) {
  if (assignmentStatus !== "UNASSIGNED" && !unit.transopEmail) return "no TC email on an assigned unit";
  if (assignmentStatus === "UNASSIGNED" && unit.transopEmail) return "TC email on an unassigned unit";
  return "";
}

async function main() {
  const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));
  const units = [];
  let ExclusiveStartKey;
  do {
    const page = await db.send(
      new ScanCommand({
        TableName: TABLE,
        ProjectionExpression: "cargoUnitID, reservationStatus, assignmentStatus, transopEmail",
        ExclusiveStartKey,
      })
    );
    units.push(...(page.Items || []));
    ExclusiveStartKey = page.LastEvaluatedKey;
  } while (ExclusiveStartKey);

  const counts = {};
  const plan = [];
  for (const unit of units.sort((a, b) => a.cargoUnitID.localeCompare(b.cargoUnitID))) {
    if (unit.assignmentStatus) {
      counts[`(already set) ${unit.assignmentStatus}`] = (counts[`(already set) ${unit.assignmentStatus}`] || 0) + 1;
      continue;
    }
    const assignmentStatus = assignmentStatusFor(unit.reservationStatus);
    const key = `${unit.reservationStatus || "(none)"} → ${assignmentStatus}`;
    counts[key] = (counts[key] || 0) + 1;
    plan.push({ cargoUnitID: unit.cargoUnitID, from: unit.reservationStatus || "(none)", assignmentStatus, warning: warningFor(unit, assignmentStatus) });
  }

  console.log(`${APPLY ? "APPLY" : "DRY RUN"}: ${units.length} cargo units in ${TABLE}, ${plan.length} to update\n`);
  console.log("cargoUnitID,reservationStatus,assignmentStatus,warning");
  for (const p of plan) console.log([p.cargoUnitID, p.from, p.assignmentStatus, p.warning].map((v) => `"${v}"`).join(","));
  console.log("\nCounts:");
  for (const [k, v] of Object.entries(counts)) console.log(`  ${v}  ${k}`);

  if (!APPLY) {
    console.log("\nNothing written. Re-run with --apply to write.");
    return;
  }

  let written = 0;
  let skipped = 0;
  for (const p of plan) {
    try {
      await db.send(
        new UpdateCommand({
          TableName: TABLE,
          Key: { cargoUnitID: p.cargoUnitID },
          UpdateExpression: "SET assignmentStatus = :s",
          ConditionExpression: "attribute_exists(cargoUnitID) AND attribute_not_exists(assignmentStatus)",
          ExpressionAttributeValues: { ":s": p.assignmentStatus },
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
    console.error(err);
    process.exit(1);
  });
}
