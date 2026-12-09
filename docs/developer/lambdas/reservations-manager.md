# Reservations Manager (Backend Only)

This Lambda implements:
- Core CRUD and filtered listing endpoints for reservations, reservation moves, and reservation events
- Transportation Coordinator reservation request flow (equipment lookup + transactional multi-move booking)
- Terminal Operator review workflow (list pending requests, accept, modify with gang/duration assignment, and deny without deleting history)
- Unauthenticated public reservation tracking with two-factor verification (`confirmationCode` + cargo identifier)
- Legacy `CargoUnits` status synchronization bridge during request creation and terminal review

## 1) DynamoDB Tables

Create three reservation tables (and ensure the existing `CargoUnits`, `TerminalResources`, and `BerthConfig` tables are present).

### A) `Reservations`

- Partition key: `reservationId` (String)
- GSI: `GSI_confirmationCode` — Partition key: `confirmationCode` (String)
- Capacity mode: On-demand

Example CLI:

```bash
aws dynamodb create-table \
  --table-name Reservations \
  --attribute-definitions \
    AttributeName=reservationId,AttributeType=S \
    AttributeName=confirmationCode,AttributeType=S \
  --key-schema AttributeName=reservationId,KeyType=HASH \
  --global-secondary-indexes \
    '[{"IndexName":"GSI_confirmationCode","KeySchema":[{"AttributeName":"confirmationCode","KeyType":"HASH"}],"Projection":{"ProjectionType":"ALL"}}]' \
  --billing-mode PAY_PER_REQUEST
```

### B) `ReservationMoves`

- Partition key: `moveId` (String)
- GSI: `GSI_reservationId` — Partition key: `reservationId` (String)
- Capacity mode: On-demand

Example CLI:

```bash
aws dynamodb create-table \
  --table-name ReservationMoves \
  --attribute-definitions \
    AttributeName=moveId,AttributeType=S \
    AttributeName=reservationId,AttributeType=S \
  --key-schema AttributeName=moveId,KeyType=HASH \
  --global-secondary-indexes \
    '[{"IndexName":"GSI_reservationId","KeySchema":[{"AttributeName":"reservationId","KeyType":"HASH"}],"Projection":{"ProjectionType":"ALL"}}]' \
  --billing-mode PAY_PER_REQUEST
```

### C) `ReservationEvents`

- Partition key: `eventId` (String)
- GSI: `GSI_reservationId` — Partition key: `reservationId` (String)
- Capacity mode: On-demand

Example CLI:

```bash
aws dynamodb create-table \
  --table-name ReservationEvents \
  --attribute-definitions \
    AttributeName=eventId,AttributeType=S \
    AttributeName=reservationId,AttributeType=S \
  --key-schema AttributeName=eventId,KeyType=HASH \
  --global-secondary-indexes \
    '[{"IndexName":"GSI_reservationId","KeySchema":[{"AttributeName":"reservationId","KeyType":"HASH"}],"Projection":{"ProjectionType":"ALL"}}]' \
  --billing-mode PAY_PER_REQUEST
```

### D) Referenced Existing Tables

- `CargoUnits` — PK: `cargoUnitID` (String)
- `TerminalResources` — PK: `terminalId` (String), SK: `sk` (String; uses `EQTYPE#*` and `GANG#*` prefixes)
- `BerthConfig` — PK: `terminalId` (String; read for terminal name, address, and timezone)

## 2) Lambda Setup

Source files:
- `index.mjs` (handler & router)
- `reservation-request.mjs`
- `reservation-review.mjs`
- `reservation-tracking.mjs`

Runtime:
- Node.js 24.x

Environment variables:
- `RESERVATIONS_TABLE=Reservations`
- `RESERVATION_MOVES=ReservationMoves`
- `RESERVATION_EVENTS_TABLE=ReservationEvents`
- `CARGO_UNITS_TABLE=CargoUnits`
- `TERMINAL_RESOURCES_TABLE=TerminalResources`
- `BERTH_CONFIG_TABLE=BerthConfig`
- `CONFIRMATION_CODE_GSI=GSI_confirmationCode`
- `RESERVATION_MOVES_GSI=GSI_reservationId`
- `RESERVATION_EVENTS_GSI=GSI_reservationId`
- `USER_POOL_ID=us-east-1_ODcx7VXFP`
- `USER_POOL_CLIENT_IDS=3i3rr3m2vs2hn4ovq1b7rl8oa6,10gcf48k488jolhk4hs9ic5q9c`
- `TERMINAL_TIME_ZONE=America/New_York`

Install dependencies before zipping:

```bash
cd lambdas/reservations-manager
npm install
```

## 3) Required IAM Permissions

The Lambda role needs:
- DynamoDB:
  - `dynamodb:GetItem`
  - `dynamodb:PutItem`
  - `dynamodb:UpdateItem`
  - `dynamodb:DeleteItem`
  - `dynamodb:Scan`
  - `dynamodb:Query`
  - Resources: `Reservations`, `Reservations/index/*`, `ReservationMoves`, `ReservationMoves/index/*`, `ReservationEvents`, `ReservationEvents/index/*`, `CargoUnits`, `TerminalResources`, `BerthConfig`
- Cognito Identity Provider:
  - `cognito-idp:ListUsers`
  - Resource: Cognito User Pool ARN (`USER_POOL_ID`) — used by public tracking to resolve event actor names and roles

## 4) API Gateway Routes

Create a REST API (or HTTP API) and map to this Lambda.

### Reservation Request & Review Routes (Cognito ID Token verified in Lambda via `aws-jwt-verify`)
- `GET /listEquipmentTypes`
- `PUT /createReservationRequest`
- `GET /listReservationRequests`
- `POST /acceptReservation`
- `POST /modifyReservation`
- `POST /denyReservation`

### Public Tracking Route (No API Gateway Authorizer)
- `POST /public/track`

### Direct CRUD & List Routes
- `PUT /createReservation`
- `POST /saveReservation`
- `POST /listReservations`
- `DELETE /deleteReservation`
- `PUT /createReservationMove`
- `POST /saveReservationMove`
- `POST /listReservationMoves`
- `DELETE /deleteReservationMove`
- `PUT /createReservationEvent`
- `POST /listReservationEvents`
- `DELETE /deleteReservationEvent`

## 5) Request/Response Notes

### List equipment types for a cargo unit or terminal
`GET /listEquipmentTypes?cargoUnitID=CU-100` or `GET /listEquipmentTypes?terminalId=DEFAULT_TERMINAL`

Returns active equipment options from `TerminalResources` (`EQTYPE#*`) sorted by label.

### Create reservation request (Transportation Coordinator)
`PUT /createReservationRequest`

Requires a Cognito ID token with `custom:role` in `["Trucking Operator", "Rail Operator", "Third Party Logistics Provider"]`. Supports 1–10 cargo units at the same terminal.

Body example:

```json
{
  "preferredStartAt": "2026-04-24T16:00:00Z",
  "moves": [
    { "cargoUnitID": "CU-100", "equipmentType": "FORKLIFT" }
  ]
}
```

Transactionally writes to `Reservations`, `ReservationMoves`, `ReservationEvents` (`CREATED`), and updates `CargoUnits` (`reservationStatus = "Pending Reservation Approval"`). Returns `201` with `reservationId`, `confirmationCode`, `status`, `terminalId`, `startAt`, `endAt`, and `durationMins`.

### List pending reservation requests (Terminal Operator)
`GET /listReservationRequests`

Requires `custom:role = "Terminal Operator"` and a non-empty `custom:terminalId` claim. Returns all `REQUESTED` reservations for the operator's terminals, enriched with move/cargo unit details and available gangs per terminal.

### Accept reservation (Terminal Operator)
`POST /acceptReservation`

Body example:

```json
{
  "reservationId": "uuid",
  "twicEscortRequired": false,
  "gangAssignments": [
    { "moveId": "move-uuid", "gangId": "GANG-1" }
  ]
}
```

Transactionally marks the reservation and moves `CONFIRMED`, assigns gangs, logs a `CONFIRMED` event, and updates `CargoUnits` (`reservationStatus = "Pending Pick Up"`).

### Modify & confirm reservation (Terminal Operator)
`POST /modifyReservation`

Body example:

```json
{
  "reservationId": "uuid",
  "startAt": "2026-04-24T17:00:00Z",
  "twicEscortRequired": true,
  "gangAssignments": [
    { "moveId": "move-uuid", "gangId": "GANG-1" }
  ],
  "moves": [
    { "moveId": "move-uuid", "equipmentType": "FORKLIFT", "durationMins": 30 }
  ]
}
```

Requires at least one change to `startAt`, `equipmentType`, or `durationMins` (`1`–`1440` mins). Marks `modifiedByTerminal = true`, logs a `MODIFIED` event with `before`/`after` snapshots, and confirms the reservation.

### Deny reservation (Terminal Operator)
`POST /denyReservation`

Body example:

```json
{
  "reservationId": "uuid",
  "reason": "No gang availability for requested window"
}
```

Marks the reservation and moves `DENIED`, logs a `DENIED` event, and resets `CargoUnits` back to `"Pending Reservation"` so the Transportation Coordinator can request another slot.

### Public guest tracking
`POST /public/track`

Body example:

```json
{
  "code": "PCIS-ABCD-1234",
  "factor": "CU-100"
}
```

- `code` must match `^PCIS-[A-Z0-9]{4}-[A-Z0-9]{4}\$`.
- `factor` must match a move's `cargoUnitID`, `bookingNumber`, or the cargo unit's `billOfLading` (case-insensitive).
- Any mismatch returns the same `404` (`"We couldn't find a reservation matching those details."`) to prevent probing.
- Redacts PII and internal details (never returns email addresses, gangs, BL/booking numbers, gate passes, or vehicles).

### Direct list & delete endpoints
- `POST /listReservations`, `POST /listReservationMoves`, `POST /listReservationEvents`: accept optional filter fields in the JSON body and `?limit=25&nextToken=<token>` query parameters.
- `DELETE /deleteReservation?reservationId=<id>`, `DELETE /deleteReservationMove?moveId=<id>`, `DELETE /deleteReservationEvent?eventId=<id>`.