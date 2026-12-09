# Cargo Units Manager (Backend Only)

This Lambda implements:
- Cargo unit create/update (merge upsert) endpoints
- Role-scoped and status-filtered cargo unit listing endpoints for BCO, Transportation Operator, and Terminal Operator views
- Notification query endpoints for BCO, Transportation, and Terminal users
- Booking count and terminal capacity limit lookups
- Cognito JWT decoding and user attribute resolution (`custom:terminalId`, `email`) for tenant/user filtering

## 1) DynamoDB Tables

Create two tables.

### A) `CargoUnits`

- Partition key: `cargoUnitID` (String)
- Capacity mode: On-demand

Example CLI:

```bash
aws dynamodb create-table \
  --table-name CargoUnits \
  --attribute-definitions AttributeName=cargoUnitID,AttributeType=S \
  --key-schema AttributeName=cargoUnitID,KeyType=HASH \
  --billing-mode PAY_PER_REQUEST
```

### B) `Limit-sfyg4lmhl5axxnl6js6gbcn7fu-NONE`

- Partition key: `id` (String)
- Capacity mode: On-demand

Example CLI:

```bash
aws dynamodb create-table \
  --table-name Limit-sfyg4lmhl5axxnl6js6gbcn7fu-NONE \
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
- `CARGO_UNITS_TABLE=CargoUnits`
- `LIMIT_TABLE=Limit-sfyg4lmhl5axxnl6js6gbcn7fu-NONE`
- `USER_POOL_ID=us-east-1_ODcx7VXFP`
- `AWS_REGION=us-east-1`

Install dependencies before zipping:

```bash
cd lambdas/cargo-units-manager
npm install
```

## 3) Required IAM Permissions

The Lambda role needs:
- DynamoDB:
  - `dynamodb:GetItem`
  - `dynamodb:PutItem`
  - `dynamodb:Scan`
  - Resources: `CargoUnits`, `Limit-sfyg4lmhl5axxnl6js6gbcn7fu-NONE`
- Cognito Identity Provider:
  - `cognito-idp:AdminGetUser`
  - Resource: Cognito User Pool ARN (`USER_POOL_ID`)

## 4) API Gateway Routes

Create a REST API (or HTTP API) and map to this Lambda. All non-`OPTIONS` routes require an `Authorization: Bearer <JWT>` header.

Supported routes:
- `GET /list`
- `PUT /saveCargoUnit`
- `PUT /cargoUnits/{cargoUnitID}`
- `GET /getBookingsAmount`
- `GET /fetchLimit`
- `GET /fetchBcoUpcoming`
- `GET /fetchBcoOngoing`
- `GET /fetchBcoCompleted`
- `GET /fetchBcoNotifications`
- `GET /fetchTransOpBookings`
- `GET /fetchTransOpUpcoming`
- `GET /fetchTransOpOngoing`
- `GET /fetchTransportationNotifications`
- `GET /fetchTerminalOpRequested`
- `GET /fetchTerminalOpOnGoing`
- `GET /fetchTerminalOpModifiedRequested`
- `GET /fetchTerminalOpCompleted`
- `GET /fetchTerminalNotifications`

Use Cognito authorizer if desired (the Lambda decodes the JWT `sub` and `cognito:groups` and fetches user attributes via `AdminGetUser`).

## 5) Request/Response Notes

### Create or update cargo unit
`PUT /saveCargoUnit` or `PUT /cargoUnits/{cargoUnitID}`

Performs a merge upsert by `cargoUnitID`: if the record exists, incoming fields are merged into the existing item and `updatedAt` is refreshed; otherwise, a new item is created with `createdAt`.

Body example:

```json
{
  "cargoUnitID": "CU-100",
  "vesselID": "VSL-100",
  "terminalID": "DEFAULT_TERMINAL",
  "origin": "NYC",
  "destination": "Baltimore",
  "bcoName": "Jane Doe",
  "bcoEmail": "bco@example.com",
  "transopName": "Fast Freight",
  "transopEmail": "transop@example.com",
  "containerStatus": "On-Ship",
  "reservationStatus": "Pending Reservation Approval",
  "reservationDate": "2026-03-30",
  "reservationTime": "14:00",
  "flag": false
}
```

### List cargo units
`GET /list?limit=25&nextToken=<token>`

- If the caller is in Cognito group `pcis_Terminal_Operator`, results are automatically filtered to the comma-separated `custom:terminalId` values on their user profile.

### Booking count by date
`GET /getBookingsAmount?reservationDate=2026-03-30`

Response example:

```json
{
  "count": 12
}
```

### Fetch terminal capacity limit
`GET /fetchLimit?id=<limitId>`

Returns the `terminalCapacity` field from `LIMIT_TABLE`.

### BCO views (filtered by caller's Cognito `email`)
- `GET /fetchBcoUpcoming`: `reservationStatus = "unassigned"`
- `GET /fetchBcoOngoing`: `reservationStatus <> "unassigned"` AND `reservationStatus <> "Picked Up"`
- `GET /fetchBcoCompleted`: `reservationStatus = "Picked Up"`
- `GET /fetchBcoNotifications`: `isBCONotify = true`

### Transportation Operator views
Accepts optional `?transopEmail=<email>` query parameter:
- `GET /fetchTransOpBookings`: `reservationStatus = "Picked Up"`
- `GET /fetchTransOpUpcoming`: `reservationStatus = "Pending Transportation Coordinator Approval"`
- `GET /fetchTransOpOngoing`: `reservationStatus` not in `("unassigned", "Pending Transportation Coordinator Approval", "Picked Up")`
- `GET /fetchTransportationNotifications`: `isTransportationNotify = true`

### Terminal Operator views (filtered by caller's `custom:terminalId`)
- `GET /fetchTerminalOpRequested`: `reservationStatus = "Pending Reservation Approval"`
- `GET /fetchTerminalOpOnGoing`: `reservationStatus = "Pending Pick Up"` OR `"Late for Pick Up"`
- `GET /fetchTerminalOpModifiedRequested`: `reservationStatus = "Pickup Modification Requested"`
- `GET /fetchTerminalOpCompleted`: `reservationStatus = "Picked Up"`
- `GET /fetchTerminalNotifications`: `isTerminalNotify = true`

### Pagination
All list/fetch endpoints support:
- `limit` (optional, `1`–`100`): when omitted, `scanAllMatching` paginates through the entire table and returns all matching items; when provided, it stops once at least `limit` matching items are collected.
- `nextToken` (optional): base64-encoded `LastEvaluatedKey` returned from the previous response.

Response shape:

```json
{
  "items": [],
  "count": 0,
  "nextToken": null
}
```