// Example export drop-off reservations (Dec 2026), until X-3 lets Transportation Coordinators request them. Adds
// `dropOffs` to the example bookings from seed-export-bookings.mjs, so every stage has rows to show:
//
//   EXBK2003  Requested (2 of 3 units)                     Requested tab, BCO/TC Ongoing
//   EXBK2004  Confirmed (1 of 2 units), change requested   Modification Requested tab, BCO/TC Ongoing
//   EXBK2007  Confirmed (2 of 3 units), Test BCO 2's        Ongoing
//   EXBK2010  2 dropped off, 1 confirmed, 1 requested,      Completed, Ongoing, Requested; 20 units still to drop off
//             receive-from moved 3 days back so the past drop-offs fall inside it
//
// All by Robert Brown, the TC who accepted those bookings. Dates are relative to the day it runs.
//
//   AWS_PROFILE=pcis AWS_REGION=us-east-1 node scripts/seed-export-drop-offs.mjs            # dry run: prints them
//   AWS_PROFILE=pcis AWS_REGION=us-east-1 node scripts/seed-export-drop-offs.mjs --apply    # writes them
//
// Each update only touches an example booking (testData starts with the seed's tag) that has no dropOffs yet.
// Cleanup: REMOVE dropOffs from those bookings (and set EXBK2010's beginReceiveDate back), or delete the bookings.

import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, UpdateCommand } from "@aws-sdk/lib-dynamodb";

const TABLE = process.env.EXPORT_BOOKINGS_TABLE || "ExportBookings";
const TAG_PREFIX = "Export booking examples (X-2)";
const apply = process.argv.includes("--apply");
const today = new Date();
const ROBERT = { transopEmail: "gaf1r@indigobook.com", transopName: "Robert Brown" };

// A time `days` from today at `hour`:`minute` Eastern (UTC-5 in winter), as an ISO string.
function at(days, hour, minute = 0) {
  const d = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + days, hour + 5, minute));
  return d.toISOString();
}
const plusMinutes = (iso, mins) => new Date(Date.parse(iso) + mins * 60_000).toISOString();
const units = (n, from, to) => Array.from({ length: to - from + 1 }, (_, i) => `EXP-${n}-${String(from + i).padStart(2, "0")}`);

function dropOff(n, seq, code, status, startAt, durationMins, cargoUnitIDs, extra = {}) {
  return {
    reservationId: `EXDO-${n}-${seq}`,
    confirmationCode: code,
    status,
    ...ROBERT,
    startAt,
    durationMins,
    cargoUnitIDs,
    requestedAt: at(-4, 10),
    ...(status === "COMPLETED" ? { completedAt: plusMinutes(startAt, durationMins + 10) } : {}),
    ...extra,
  };
}

const updates = [
  { terminalId: "NHMT", bookingNumber: "EXBK2003", dropOffs: [dropOff(2003, 1, "PCIS-X3RQ-7M2K", "REQUESTED", at(5, 9), 60, units(2003, 1, 2))] },
  {
    terminalId: "NHMT",
    bookingNumber: "EXBK2004",
    dropOffs: [
      dropOff(2004, 1, "PCIS-X4CF-9T3D", "CONFIRMED", at(6, 8), 120, units(2004, 1, 1), {
        changeRequest: {
          startAt: at(12, 10),
          note: "The heavy-lift trailer is booked through the holidays. Can we come the week after?",
          requestedAt: at(-1, 15),
        },
      }),
    ],
  },
  { terminalId: "NHMT", bookingNumber: "EXBK2007", dropOffs: [dropOff(2007, 1, "PCIS-X7CF-4H8P", "CONFIRMED", at(5, 13), 90, units(2007, 1, 2))] },
  {
    terminalId: "NHMT",
    bookingNumber: "EXBK2010",
    beginReceiveDate: `${at(-3, 7).slice(0, 10)}T07:00:00`,
    dropOffs: [
      dropOff(2010, 1, "PCIS-X0DN-2B6W", "COMPLETED", at(-2, 8), 120, units(2010, 1, 10)),
      dropOff(2010, 2, "PCIS-X0DN-5F1Q", "COMPLETED", at(-1, 9, 30), 90, units(2010, 11, 18)),
      dropOff(2010, 3, "PCIS-X0CF-8L4R", "CONFIRMED", at(1, 8), 150, units(2010, 19, 30)),
      dropOff(2010, 4, "PCIS-X0RQ-3V9N", "REQUESTED", at(2, 13), 120, units(2010, 41, 50)),
    ],
  },
];

console.log(`${apply ? "Writing" : "Dry run:"} drop-offs on ${updates.length} example bookings in ${TABLE}`);
for (const u of updates) {
  console.log(`  ${u.terminalId} ${u.bookingNumber}${u.beginReceiveDate ? `  receive from ${u.beginReceiveDate}` : ""}`);
  for (const d of u.dropOffs) {
    console.log(`    ${d.confirmationCode}  ${d.status}${d.changeRequest ? " + change request" : ""}  ${d.startAt}  ${d.cargoUnitIDs.length} units`);
  }
}
if (!apply) process.exit(0);

const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));
let written = 0;
for (const u of updates) {
  const set = ["dropOffs = :d", "updatedAt = :now"];
  const values = { ":d": u.dropOffs, ":now": today.toISOString(), ":tag": TAG_PREFIX };
  if (u.beginReceiveDate) {
    set.push("beginReceiveDate = :r");
    values[":r"] = u.beginReceiveDate;
  }
  try {
    await db.send(
      new UpdateCommand({
        TableName: TABLE,
        Key: { terminalId: u.terminalId, bookingNumber: u.bookingNumber },
        UpdateExpression: `SET ${set.join(", ")}`,
        ConditionExpression: "attribute_exists(bookingNumber) AND begins_with(testData, :tag) AND attribute_not_exists(dropOffs)",
        ExpressionAttributeValues: values,
      })
    );
    written += 1;
  } catch (err) {
    if (err.name !== "ConditionalCheckFailedException") throw err;
    console.log(`  skipped ${u.bookingNumber}: not an example booking, or it already has drop-offs`);
  }
}
console.log(`Done: ${written} updated.`);
