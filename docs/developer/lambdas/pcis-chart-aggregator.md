# PCIS Chart Aggregator (Backend Only)

This Lambda implements:
- Role-based dashboard and chart data aggregation from `CargoUnits` using DynamoDB GSIs
- Status, booking, and reservation distributions plus upcoming event timelines (today and next 72 hours)
- Terminal capacity enrichment for Terminal Operators (14-day capacity trend, 3-day utilization projection, congestion alerts, and 24-hour activity breakdown)

## 1) DynamoDB Tables

Ensure two tables exist, with the required Global Secondary Indexes (GSIs) on `CargoUnits`.

### A) `CargoUnits`

- Partition key: `cargoUnitID` (String)
- Capacity mode: On-demand
- Required GSIs:
  - `GSI_BCO_Containers` — PK: `bcoEmail` (S), SK: `containerStatus` (S)
  - `GSI_Terminal_Status` — PK: `destination` (S), SK: `containerStatus` (S)
  - `GSI_Terminal_Approvals` — PK: `destination` (S), SK: `reservationStatus` (S)
  - `GSI_TransportationOperator_Decisions` — PK: `transopEmail` (S), SK: `reservationStatus` (S)
  - `GSI_TransportationOperator_Schedule` — PK: `transopEmail` (S), SK: `resPickupDate` (S)
  - *(Optional/reserved in code)* `GSI_BCO_Assignments`

Example CLI (creating `CargoUnits` with the active GSIs):

```bash
aws dynamodb create-table \
  --table-name CargoUnits \
  --attribute-definitions \
    AttributeName=cargoUnitID,AttributeType=S \
    AttributeName=bcoEmail,AttributeType=S \
    AttributeName=destination,AttributeType=S \
    AttributeName=transopEmail,AttributeType=S \
    AttributeName=containerStatus,AttributeType=S \
    AttributeName=reservationStatus,AttributeType=S \
    AttributeName=resPickupDate,AttributeType=S \
  --key-schema AttributeName=cargoUnitID,KeyType=HASH \
  --global-secondary-indexes \
    '[
      {"IndexName":"GSI_BCO_Containers","KeySchema":[{"AttributeName":"bcoEmail","KeyType":"HASH"},{"AttributeName":"containerStatus","KeyType":"RANGE"}],"Projection":{"ProjectionType":"ALL"}},
      {"IndexName":"GSI_Terminal_Status","KeySchema":[{"AttributeName":"destination","KeyType":"HASH"},{"AttributeName":"containerStatus","KeyType":"RANGE"}],"Projection":{"ProjectionType":"ALL"}},
      {"IndexName":"GSI_Terminal_Approvals","KeySchema":[{"AttributeName":"destination","KeyType":"HASH"},{"AttributeName":"reservationStatus","KeyType":"RANGE"}],"Projection":{"ProjectionType":"ALL"}},
      {"IndexName":"GSI_TransportationOperator_Decisions","KeySchema":[{"AttributeName":"transopEmail","KeyType":"HASH"},{"AttributeName":"reservationStatus","KeyType":"RANGE"}],"Projection":{"ProjectionType":"ALL"}},
      {"IndexName":"GSI_TransportationOperator_Schedule","KeySchema":[{"AttributeName":"transopEmail","KeyType":"HASH"},{"AttributeName":"resPickupDate","KeyType":"RANGE"}],"Projection":{"ProjectionType":"ALL"}}
    ]' \
  --billing-mode PAY_PER_REQUEST
```

### B) `TerminalCapacity`

- Partition key: `id` (String) *(scanned in full by this Lambda)*
- Capacity mode: On-demand

Example CLI:

```bash
aws dynamodb create-table \
  --table-name TerminalCapacity \
  --attribute-definitions AttributeName=id,AttributeType=S \
  --key-schema AttributeName=id,KeyType=HASH \
  --billing-mode PAY_PER_REQUEST
```

## 2) Lambda Setup

Source file:
- `index.mjs`

Runtime:
- Node.js 24.x

Environment variables:
- `DDB_TABLE_NAME=CargoUnits` *(falls back to `DYNAMODB_TABLE`, then `"CargoUnits"`)*
- `TERMINAL_CAPACITY_TABLE=TerminalCapacity`
- `DEFAULT_DESTINATION=NYNJ` *(optional fallback for Terminal Operators if no destination claim or query parameter is provided)*

Install dependencies before zipping:

```bash
cd lambdas/pcis-chart-aggregator
npm install
```

## 3) Required IAM Permissions

The Lambda role needs:
- DynamoDB:
  - `dynamodb:Query`
  - Resources: `CargoUnits` and `CargoUnits/index/*`
- DynamoDB:
  - `dynamodb:Scan`
  - Resource: `TerminalCapacity`

## 4) API Gateway Routes

Create a REST API or HTTP API with a **Cognito / JWT Authorizer** (required — this Lambda reads `event.requestContext.authorizer.claims` or `authorizer.jwt.claims` and returns `401` if absent).

Supported route:
- `GET /charts` *(the handler does not branch on route path; map your chosen GET endpoint directly to this Lambda)*

Optional query string parameter (Terminal Operators only):
- `?destination=<terminalDestination>` — used when Cognito claims (`custom:destination`, `custom:terminalDestination`, `custom:terminal`) are not set.

## 5) Request/Response Notes

### Authorization & Role Routing
The Lambda inspects `custom:role` (case-insensitive) from the JWT claims:
- **Terminal Operator** (`terminal`): queries `GSI_Terminal_Status` and `GSI_Terminal_Approvals` by `destination`, deduplicates by `cargoUnitID`, and enriches with `TerminalCapacity`.
- **Beneficial Cargo Owner** (`cargo owner`): queries `GSI_BCO_Containers` by `custom:bcoEmail` (or `email` / `cognito:username`).
- **Transportation / Logistics** (`trucking`, `transportation`, `rail`, `logistics`, `3pl`): queries `GSI_TransportationOperator_Decisions` and `GSI_TransportationOperator_Schedule` by `custom:transopEmail` (or `email` / `cognito:username`) and deduplicates by `cargoUnitID`.

Missing `custom:role` or any other role returns `403 Forbidden`.

### Response Envelope
All successful responses return `200` with:

```json
{
  "ok": true,
  "role": "terminal operator",
  "context": {
    "email": "operator@example.com",
    "destination": "NYNJ",
    "itemCount": 42
  },
  "data": {}
}
```

### Role-Specific `data` Shapes

#### Terminal Operator
```json
{
  "statusDistribution": { "On-Ship": 12, "In-Yard": 30 },
  "approvalQueueSummary": { "Pending Reservation Approval": 5, "Picked Up": 20 },
  "eventsToday": [],
  "terminalCapacity": {
    "capacityToday": 100,
    "arrivingToday": 18,
    "utilizationPct": 18
  },
  "capacityTrend": [
    { "date": "2026-03-30", "capacity": 100 }
  ],
  "capacityProjection": [
    { "date": "2026-03-30", "capacity": 100, "arriving": 18, "utilizationPct": 18 }
  ],
  "congestionAlert": null,
  "activityByHour": [
    { "hour": 0, "count": 0, "level": "low" }
  ],
  "thresholds": {
    "warningPct": 70,
    "congestionPct": 90
  }
}
```

#### Transportation / Trucking / Rail / 3PL
```json
{
  "workloadByStatus": { "unassigned": 4, "assigned": 10 },
  "decisionSummary": { "Pending Pick Up": 6, "Picked Up": 8 },
  "calendarEvents": []
}
```

#### Beneficial Cargo Owner (BCO)
```json
{
  "cargoStatus": { "On-Ship": 8, "In-Yard": 4 },
  "shipmentTimeline": [],
  "transportationAssignmentSummary": { "unassigned": 3, "assigned": 9 }
}
```

## 6) Terminal Capacity Schedule Rules

When computing the 14-day `capacityTrend` from `TerminalCapacity`:
- Active records (`isActive: true`, `capacity > 0`, valid `startDate` and `updatedAt`/`createdAt`) are sorted by `updatedAt` descending.
- For each day, `TEMPORARY` capacity records take precedence over `MAXIMUM` records.
- Supported `repeat` values: `Never`, `Daily`, `Weekdays`, `Weekends`, `Weekly`, `Biweekly`, `Monthly`, `Every 3 Months`, `Every 6 Months`, `Yearly`, and `Custom` (via `repeatConfig`: `frequency`, `interval`, `daysOfWeek`, `daysOfMonth`, `months`, `weekNumber`, `dayOfWeek`).
- `congestionAlert` is populated with the first day in the 3-day projection where `utilizationPct >= 90`.
- `activityByHour` buckets today's events into 24 hours with levels: `low` (`< 10`), `medium` (`10–24`), `high` (`>= 25`).