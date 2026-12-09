# Terminal Resource Manager (Backend Only)

This Lambda implements:
- CRUD and filtered listing endpoints for terminal resources (`EQTYPE`, `UNIT`, `GANG`, `CLOSURE`, `OUTAGE`) in `TerminalResources`
- Terminal weekly operating hours and timezone management on `BerthConfig`
- Cognito access-token verification (`aws-jwt-verify`) restricted to `pcis_Terminal_Operator` users and scoped to their `custom:terminalId` list
- Soft-delete support with referential integrity checks (preventing deletion of equipment types still used by active units)

## 1) DynamoDB Tables

Create one table (and ensure the existing `BerthConfig` table is present).

### A) `TerminalResources`

- Partition key: `terminalId` (String)
- Sort key: `sk` (String)
- Capacity mode: On-demand

Example CLI:

```bash
aws dynamodb create-table \
  --table-name TerminalResources \
  --attribute-definitions \
    AttributeName=terminalId,AttributeType=S \
    AttributeName=sk,AttributeType=S \
  --key-schema \
    AttributeName=terminalId,KeyType=HASH \
    AttributeName=sk,KeyType=RANGE \
  --billing-mode PAY_PER_REQUEST
```

### B) `BerthConfig` (Existing)

- Partition key: `terminalId` (String)
- Used by `GET /listTerminalHours` and `PUT /saveTerminalHours` to read and update `weeklyHours`, `timezone`, `updatedAt`, and `updatedBy`.

## 2) Lambda Setup

Source files:
- `index.mjs` (AWS client setup, JWT verifier, and handler export)
- `terminal-resource.mjs` (validation, route handlers, and DynamoDB operations)

Runtime:
- Node.js 24.x

Environment variables:
- `TERMINAL_RESOURCES_TABLE=TerminalResources`
- `BERTH_CONFIG_TABLE=BerthConfig`
- `USER_POOL_ID=us-east-1_ODcx7VXFP`
- `USER_POOL_CLIENT_IDS=3i3rr3m2vs2hn4ovq1b7rl8oa6,10gcf48k488jolhk4hs9ic5q9c`
- `AWS_REGION=us-east-1`

Install dependencies before zipping:

```bash
cd lambdas/terminal-resource
npm install
```

## 3) Required IAM Permissions

The Lambda role needs:
- DynamoDB (`TerminalResources`):
  - `dynamodb:GetItem`
  - `dynamodb:PutItem`
  - `dynamodb:DeleteItem`
  - `dynamodb:Query`
  - Resource: `TerminalResources`
- DynamoDB (`BerthConfig`):
  - `dynamodb:GetItem`
  - `dynamodb:UpdateItem`
  - Resource: `BerthConfig`
- Cognito Identity Provider:
  - `cognito-idp:AdminGetUser`
  - Resource: Cognito User Pool ARN (`USER_POOL_ID`)

## 4) API Gateway Routes

Create a REST API (or HTTP API) and map to this Lambda. All non-`OPTIONS` routes require a Cognito **access token** in `Authorization: Bearer <accessToken>` from a user in the `pcis_Terminal_Operator` group.

Supported routes:
- `GET /listTerminalHours`
- `PUT /saveTerminalHours`
- `GET /listTerminalResource`
- `GET /listEquipemnts` *(note exact route spelling in code)*
- `GET /listUnits`
- `GET /listGangs`
- `GET /listClosures`
- `GET /listOutages`
- `GET /getTerminalResource`
- `POST /createTerminalResource`
- `POST /createEquipment`
- `POST /createUnit`
- `POST /createGang`
- `POST /createClosure`
- `POST /createOutage`
- `PUT /saveTerminalResource`
- `DELETE /deleteTerminalResource`

## 5) Request/Response Notes

### List resources
- `GET /listTerminalResource?terminalId=DEFAULT_TERMINAL&includeDeleted=false`
- Type-specific lists: `GET /listEquipemnts`, `GET /listUnits`, `GET /listGangs`, `GET /listClosures`, `GET /listOutages`
- Omit `terminalId` to query across all terminals in the caller's `custom:terminalId` attribute.
- Pass `?includeDeleted=true` to include soft-deleted items.

### Get single resource
`GET /getTerminalResource?sk=EQTYPE#FORKLIFT&terminalId=DEFAULT_TERMINAL&includeDeleted=false`

### Create resource
Use the type-specific `POST` routes (`/createEquipment`, `/createUnit`, `/createGang`, `/createClosure`, `/createOutage`) or `POST /createTerminalResource` (which accepts `{ terminalId, record: { entityType, ... } }` or a flat object).

Equipment type example (`POST /createEquipment`):

```json
{
  "terminalId": "DEFAULT_TERMINAL",
  "equipmentType": "FORKLIFT",
  "label": "Forklift",
  "defaultDurationMins": 60,
  "active": true
}
```

Unit example (`POST /createUnit`):

```json
{
  "terminalId": "DEFAULT_TERMINAL",
  "name": "Forklift #1",
  "equipmentType": "FORKLIFT",
  "inService": true,
  "defaultDurationMins": 45,
  "notes": "North yard"
}
```

Gang example (`POST /createGang`):

```json
{
  "terminalId": "DEFAULT_TERMINAL",
  "name": "Crew Alpha",
  "equipmentTypes": ["FORKLIFT"],
  "notes": "Day shift"
}
```

Closure example (`POST /createClosure`):

```json
{
  "terminalId": "DEFAULT_TERMINAL",
  "date": "2026-12-25",
  "reason": "Christmas Day",
  "openIntervals": []
}
```

Outage example (`POST /createOutage`):

```json
{
  "terminalId": "DEFAULT_TERMINAL",
  "resourceType": "UNIT",
  "resourceId": "<unitId>",
  "reason": "Scheduled maintenance",
  "startAt": "2026-12-14T08:00:00",
  "endAt": "2026-12-14T12:00:00",
  "recurrence": {
    "frequency": "WEEKLY",
    "interval": 1,
    "daysOfWeek": ["MON"],
    "until": "2027-01-31"
  }
}
```

### Update resource
`PUT /saveTerminalResource`

Body example:

```json
{
  "terminalId": "DEFAULT_TERMINAL",
  "sk": "EQTYPE#FORKLIFT",
  "record": {
    "label": "Heavy Forklift",
    "defaultDurationMins": 45
  }
}
```

Immutable fields (`entityType`, `equipmentType`, `unitId`, `gangId`, `date`, `outageId`) cannot be changed.

### Delete resource
`DELETE /deleteTerminalResource?terminalId=DEFAULT_TERMINAL&sk=UNIT#<unitId>`

- `CLOSURE` items are hard-deleted.
- `EQTYPE`, `UNIT`, `GANG`, and `OUTAGE` items are soft-deleted (`record.active = false`, `deletedAt`, `deletedBy`).
- Deleting an `EQTYPE` returns `409` if any active `UNIT` at that terminal still references it.

### Read terminal hours
`GET /listTerminalHours?terminalId=DEFAULT_TERMINAL`

Returns `terminalId`, `terminalName`, `timezone`, `configured`, `weeklyHours` (all 7 days `MON`–`SUN`), `updatedAt`, and `updatedBy` from `BerthConfig`.

### Save terminal hours
`PUT /saveTerminalHours`

Body example:

```json
{
  "terminalId": "DEFAULT_TERMINAL",
  "timezone": "America/New_York",
  "weeklyHours": {
    "MON": [{ "open": "07:00", "close": "17:00" }],
    "TUE": [{ "open": "07:00", "close": "17:00" }],
    "WED": [{ "open": "07:00", "close": "17:00" }],
    "THU": [{ "open": "07:00", "close": "17:00" }],
    "FRI": [{ "open": "07:00", "close": "17:00" }],
    "SAT": [],
    "SUN": []
  }
}
```

- `timezone` is optional; omit it to leave the stored IANA timezone unchanged.
- Returns `404` if the `BerthConfig` record for `terminalId` does not exist yet.

## 6) Sort Key & Validation Notes

- Sort key (`sk`) formats:
  - `EQTYPE#<equipmentType>` (uppercased, spaces/hyphens converted to `_`)
  - `UNIT#<uuid>`
  - `GANG#<uuid>`
  - `CLOSURE#<YYYY-MM-DD>`
  - `OUTAGE#<uuid>`
- Outage `startAt` and `endAt` must be terminal-local wall-clock times with no timezone suffix (e.g., `2026-12-14T08:00:00`).
- `UNIT` and `GANG` names must be unique (case-insensitive) among active records at the same terminal.