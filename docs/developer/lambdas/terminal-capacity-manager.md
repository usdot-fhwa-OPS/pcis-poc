# Terminal Capacity Manager (Backend Only)

This Lambda implements:
- Terminal capacity CRUD endpoints (`TerminalCapacity`)
- Filtered listing endpoints for regular (`MAXIMUM`), temporary (`TEMPORARY`), and expired temporary capacity schedules

## 1) DynamoDB Tables

Create one table.

### A) `TerminalCapacity`

- Partition key: `capacityId` (String)
- Capacity mode: On-demand

Example CLI:

```bash
aws dynamodb create-table \
  --table-name TerminalCapacity \
  --attribute-definitions AttributeName=capacityId,AttributeType=S \
  --key-schema AttributeName=capacityId,KeyType=HASH \
  --billing-mode PAY_PER_REQUEST
```

## 2) Lambda Setup

Source file:
- `index.mjs`

Runtime:
- Node.js 24.x

Environment variables:
- None required (the table name is currently hardcoded in `index.mjs` as `TerminalCapacity`).

Install dependencies before zipping:

```bash
cd lambdas/terminal-capacity-manager
npm install
```

## 3) Required IAM Permissions

The Lambda role needs:
- DynamoDB:
  - `dynamodb:GetItem`
  - `dynamodb:PutItem`
  - `dynamodb:DeleteItem`
  - `dynamodb:Scan`
  - Resource: `TerminalCapacity`

## 4) API Gateway Routes

Create a REST API (or HTTP API) and map to this Lambda.

Supported routes:
- `GET /terminalCapacityList`
- `GET /terminalCapacity/{capacityId}`
- `PUT /terminalCapacity`
- `DELETE /terminalCapacity/{capacityId}`
- `GET /terminalCapacity/regular`
- `GET /terminalCapacity/temporary`
- `GET /terminalCapacity/expiredTempSchedules`

Use Cognito authorizer if desired.

## 5) Request/Response Notes

### Create or update terminal capacity
`PUT /terminalCapacity`

Writes the full JSON payload directly to `TerminalCapacity` (requires `capacityId`).

Body example:

```json
{
  "capacityId": "CAP-100",
  "terminalId": "DEFAULT_TERMINAL",
  "capacity": 120,
  "capacityType": "TEMPORARY",
  "isActive": true,
  "startDate": "2026-04-01T00:00:00Z",
  "endDate": "2026-04-07T23:59:59Z",
  "repeat": "Daily"
}
```

Response:

```json
"Put item CAP-100"
```

### Read single capacity record
`GET /terminalCapacity/{capacityId}`

Returns the matching item from `TerminalCapacity`.

### Delete capacity record
`DELETE /terminalCapacity/{capacityId}`

Deletes the item by `capacityId` and returns `"Deleted item <capacityId>"`.

### List all capacity records
`GET /terminalCapacityList`

Scans `TerminalCapacity` and returns an array of all items.

### List regular capacity schedules
`GET /terminalCapacity/regular`

Scans `TerminalCapacity` where `capacityType = "MAXIMUM"` and returns the matching items array.

### List temporary capacity schedules
`GET /terminalCapacity/temporary`

Scans `TerminalCapacity` where `capacityType = "TEMPORARY"` and returns the matching items array.

### List expired temporary schedules
`GET /terminalCapacity/expiredTempSchedules`

Scans `TerminalCapacity` where `capacityType = "TEMPORARY"` and `endDate < <current ISO timestamp>` and returns the matching items array.

### Error handling
Unsupported routes or DynamoDB/JSON errors return HTTP `400` with the error message string in the response body.