// Example export bookings for X-2 (Dec 2026), until X-1 adds booking entry and the port's booking API exists.
// Each booking follows the Port of Virginia export booking shape (shipping line, vessel and voyage, receive-from
// date, vessel ETA/ETD, line items) with cargoUnits in place of the API's containers, and covers one point of the
// assignment flow: not assigned, pending, accepted, accepted by one TC and pending for another, declined, cancelled
// by the shipping line, another BCO's, the second terminal, and one large booking.
//
//   AWS_PROFILE=pcis AWS_REGION=us-east-1 node scripts/seed-export-bookings.mjs            # dry run: prints the items
//   AWS_PROFILE=pcis AWS_REGION=us-east-1 node scripts/seed-export-bookings.mjs --apply    # writes them
//
// Every item is tagged testData. Puts are conditional, so an existing booking is never overwritten.
// Cleanup: delete the ExportBookings items whose testData is the TAG below.

import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, PutCommand } from "@aws-sdk/lib-dynamodb";

const TABLE = process.env.EXPORT_BOOKINGS_TABLE || "ExportBookings";
const apply = process.argv.includes("--apply");
const today = new Date();
const TAG = `Export booking examples (X-2), created ${today.toISOString().slice(0, 10)}`;

const HARRY = { bcoName: "Harry Williams", bcoEmail: "99lqt@indigobook.com" };
const BCO2 = { bcoName: "Test BCO 2", bcoEmail: "zdacr@indigobook.com" };
const ROBERT = { email: "gaf1r@indigobook.com", name: "Robert Brown" };
const JANE = { email: "yfd1k@indigobook.com", name: "Jane Doe" };

const VESSELS = [
  { shippingLine: "ATLANTIC RO-RO LINES", shippingLineScac: "ARRL", vesselName: "NORTHERN STAR", outboundVoyageNumber: "112E" },
  { shippingLine: "HARBOR BULK CARRIERS", shippingLineScac: "HBCX", vesselName: "CAPE MERIDIAN", outboundVoyageNumber: "045W" },
  { shippingLine: "COASTAL PROJECT SHIPPING", shippingLineScac: "CPSH", vesselName: "IRON HERON", outboundVoyageNumber: "007N" },
];

// Local time at the terminal, no zone, as the port's API sends it.
function localDate(daysAhead, hour) {
  const d = new Date(today);
  d.setDate(d.getDate() + daysAhead);
  return `${d.toISOString().slice(0, 10)}T${String(hour).padStart(2, "0")}:00:00`;
}

const CARGO = {
  "Ro-Ro": (i) => ({ cargoType: "Ro-Ro", description: ["Wheel loader", "Excavator", "Tractor", "Passenger bus"][i % 4], weight: 9000 + (i % 5) * 1500, weightUnit: "kg" }),
  Breakbulk: (i) => ({ cargoType: "Breakbulk", description: ["Steel coil", "Steel beam bundle", "Lumber bundle"][i % 3], weight: 14000 + (i % 4) * 2000, weightUnit: "kg" }),
  Project: (i) => ({ cargoType: "Project", description: ["Transformer", "Turbine section", "Boiler module"][i % 3], weight: 60000 + (i % 3) * 15000, weightUnit: "kg", hazmatClass: null }),
};

function booking(n, { terminalId = "NHMT", owner = HARRY, vessel = 0, receiveIn = 4, types = { "Ro-Ro": 3 }, assignments = [], canceled = false }) {
  const bookingNumber = `EXBK${n}`;
  const v = VESSELS[vessel];
  const lineItems = Object.entries(types).map(([type, quantity]) => ({ type, quantity: String(quantity) }));
  let seq = 0;
  const cargoUnits = Object.entries(types).flatMap(([type, quantity]) =>
    Array.from({ length: quantity }, (_, i) => {
      seq += 1;
      return { cargoUnitID: `EXP-${n}-${String(seq).padStart(2, "0")}`, ...CARGO[type](i), inTime: null, vesselLoadTime: null };
    })
  );
  const at = today.toISOString();
  const map = {};
  for (const [tc, status] of assignments) {
    map[tc.email] = { email: tc.email, name: tc.name, status, assignedAt: at, assignedBy: owner.bcoEmail, ...(status === "PENDING" ? {} : { respondedAt: at }) };
  }
  return {
    terminalId,
    bookingNumber,
    ...v,
    beginReceiveDate: localDate(receiveIn, 7),
    vesselEtaDate: localDate(receiveIn + 9, 6),
    vesselAtaDate: null,
    vesselEtdDate: localDate(receiveIn + 10, 18),
    vesselAtdDate: null,
    canceledDate: canceled ? localDate(-1, 10) : null,
    lineItems,
    cargoUnits,
    ...owner,
    ...(assignments.length ? { assignments: map, assignmentsVersion: 1 } : {}),
    source: "SEED",
    createdAt: at,
    updatedAt: at,
    testData: TAG,
  };
}

const items = [
  booking(2001, { types: { "Ro-Ro": 3 } }),
  booking(2002, { vessel: 1, types: { Breakbulk: 4 }, assignments: [[ROBERT, "PENDING"]] }),
  booking(2003, { types: { "Ro-Ro": 2, Breakbulk: 1 }, assignments: [[ROBERT, "ACCEPTED"]] }),
  booking(2004, { vessel: 2, receiveIn: 6, types: { Project: 2 }, assignments: [[ROBERT, "ACCEPTED"], [JANE, "PENDING"]] }),
  booking(2005, { vessel: 1, types: { Breakbulk: 5 }, assignments: [[JANE, "DECLINED"]] }),
  booking(2006, { owner: BCO2, types: { "Ro-Ro": 2 } }),
  booking(2007, { owner: BCO2, vessel: 1, types: { Breakbulk: 3 }, assignments: [[ROBERT, "ACCEPTED"]] }),
  booking(2008, { types: { "Ro-Ro": 2 }, canceled: true }),
  booking(2009, { terminalId: "SHMT", vessel: 2, types: { Project: 1 } }),
  booking(2010, { receiveIn: 2, types: { "Ro-Ro": 40, Breakbulk: 20 }, assignments: [[ROBERT, "ACCEPTED"]] }),
];

console.log(`${apply ? "Writing" : "Dry run:"} ${items.length} export bookings to ${TABLE} (tag "${TAG}")`);
for (const item of items) {
  const who = Object.values(item.assignments ?? {}).map((a) => `${a.name} ${a.status}`).join(", ") || "not assigned";
  console.log(`  ${item.terminalId} ${item.bookingNumber}  ${item.cargoUnits.length} units  ${item.bcoName}  ${who}${item.canceledDate ? "  CANCELLED" : ""}`);
}
if (!apply) process.exit(0);

const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));
let written = 0;
for (const item of items) {
  try {
    await db.send(new PutCommand({ TableName: TABLE, Item: item, ConditionExpression: "attribute_not_exists(bookingNumber)" }));
    written += 1;
  } catch (err) {
    if (err.name !== "ConditionalCheckFailedException") throw err;
    console.log(`  skipped ${item.terminalId} ${item.bookingNumber}: already there`);
  }
}
console.log(`Done: ${written} written.`);
