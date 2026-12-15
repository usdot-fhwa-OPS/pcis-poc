// One-off (Dec 2026): carry the old unit-by-unit Transportation Coordinator assignments over to Bill of Lading
// assignments (CargoUnits.blAssignments, see bill-of-lading.mjs), so the BCO's new screens show who each BL is with.
//
//   AWS_PROFILE=pcis AWS_REGION=us-east-1 node scripts/backfill-bl-assignments.mjs --backup <file>            # dry run
//   AWS_PROFILE=pcis AWS_REGION=us-east-1 node scripts/backfill-bl-assignments.mjs --backup <file> --apply    # write
//
// For each Bill of Lading whose units have no blAssignments yet: every TC that any of its units is assigned to
// (assignmentStatus PENDING or ACCEPTED) is assigned to the whole BL, ACCEPTED if they accepted any unit, else
// PENDING. The units' own transopEmail and assignmentStatus are left as they are, so the old screens keep working.
// Each BL is written in one transaction, conditioned on no unit having blAssignmentsVersion yet; a re-run skips
// BLs already done. The backup gets the before-image of every unit on a BL that would change.

import { writeFileSync } from "node:fs";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, ScanCommand, TransactWriteCommand } from "@aws-sdk/lib-dynamodb";

const TABLE = "CargoUnits";
const args = process.argv.slice(2);
const apply = args.includes("--apply");
const backupFile = args[args.indexOf("--backup") + 1];
if (!args.includes("--backup") || !backupFile) {
  console.error("Usage: node scripts/backfill-bl-assignments.mjs --backup <file> [--apply]");
  process.exit(1);
}

const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const units = [];
let ExclusiveStartKey;
do {
  const page = await db.send(new ScanCommand({ TableName: TABLE, ExclusiveStartKey }));
  units.push(...(page.Items || []));
  ExclusiveStartKey = page.LastEvaluatedKey;
} while (ExclusiveStartKey);

const byBl = new Map();
for (const unit of units) {
  if (!unit.billOfLading) continue;
  if (!byBl.has(unit.billOfLading)) byBl.set(unit.billOfLading, []);
  byBl.get(unit.billOfLading).push(unit);
}

const nowIso = new Date().toISOString();
const plan = [];
for (const [bl, list] of [...byBl.entries()].sort(([a], [b]) => a.localeCompare(b))) {
  if (list.some((u) => u.blAssignments || u.blAssignmentsVersion !== undefined)) continue;
  const map = {};
  for (const unit of list) {
    const email = String(unit.transopEmail || "").trim().toLowerCase();
    if (!email || !["PENDING", "ACCEPTED"].includes(unit.assignmentStatus)) continue;
    const entry = map[email] ?? { email, name: unit.transopName || email, status: "PENDING", assignedAt: nowIso, assignedBy: "backfill-bl-assignments" };
    if (unit.assignmentStatus === "ACCEPTED") entry.status = "ACCEPTED";
    map[email] = entry;
  }
  if (Object.keys(map).length === 0) continue;
  if (list.length > 100) {
    console.warn(`SKIP ${bl}: ${list.length} units (over 100, one transaction can't hold them)`);
    continue;
  }
  plan.push({ bl, units: list, map });
}

for (const { bl, units: list, map } of plan) {
  console.log(`${bl} (${list.length} units): ${Object.values(map).map((a) => `${a.name} <${a.email}> ${a.status}`).join("; ")}`);
}
console.log(`\n${plan.length} Bill(s) of Lading, ${plan.reduce((n, p) => n + p.units.length, 0)} unit(s) to update.`);

writeFileSync(backupFile, JSON.stringify({ at: nowIso, units: plan.flatMap((p) => p.units) }, null, 2));
console.log(`Before-images written to ${backupFile}`);

if (!apply) {
  console.log("Dry run: nothing written. Add --apply to write.");
  process.exit(0);
}

for (const { bl, units: list, map } of plan) {
  await db.send(
    new TransactWriteCommand({
      TransactItems: list.map((unit) => ({
        Update: {
          TableName: TABLE,
          Key: { cargoUnitID: unit.cargoUnitID },
          UpdateExpression: "SET blAssignments = :m, blAssignmentsVersion = :v",
          ConditionExpression: "attribute_not_exists(blAssignmentsVersion)",
          ExpressionAttributeValues: { ":m": map, ":v": 1 },
        },
      })),
    })
  );
  console.log(`wrote ${bl}`);
}
console.log("Done.");
