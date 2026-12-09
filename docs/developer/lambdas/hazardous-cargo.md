# Hazardous Cargo Manager (Backend Only)

This Lambda implements:
- Hazardous cargo listing, retrieval, and upsert endpoints
- Role-scoped filtering for Vessel Agents (`pcis_Vessel_Agent`) and Beneficiary Cargo Owners (`pcis_Beneficiary_Cargo_Owner`) via Cognito
- Compliance and review workflow endpoints (flagging, requesting additional documentation, marking documents checked/compliant)
- Transactional approval that updates `HazardousCargo` and promotes the cleared unit into `CargoUnits`

## 1) DynamoDB Tables

Create or ensure two tables exist.

### A) `HazardousCargo`

- Partition key: `vesselId` (String)
- Sort key: `cargoUnitID` (String)
- Capacity mode: On-demand

Example CLI:

```bash
aws dynamodb create-table \
  --table-name HazardousCargo \
  --attribute-definitions \
    AttributeName=vesselId,AttributeType=S \
    AttributeName=cargoUnitID,AttributeType=S \
  --key-schema \
    AttributeName=vesselId,KeyType=HASH \
    AttributeName=cargoUnitID,KeyType=RANGE \
  --billing-mode PAY_PER_REQUEST
```

### B) `CargoUnits`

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

## 2) Lambda Setup

Source file:
- `index.mjs`

Runtime:
- Node.js 24.x

Environment variables:
- `HAZARDOUS_CARGO_TABLE=HazardousCargo`
- `USER_POOL_ID=us-east-1_ODcx7VXFP`
- `AWS_REGION=us-east-1`

Install dependencies before zipping:

```bash
cd lambdas/hazardous-cargo
npm install
```

## 3) Required IAM Permissions

The Lambda role needs:
- DynamoDB:
  - `dynamodb:GetItem`
  - `dynamodb:PutItem`
  - `dynamodb:UpdateItem`
  - `dynamodb:Scan`
  - Resource: `HazardousCargo`
- DynamoDB (approval transaction target):
  - `dynamodb:PutItem`
  - Resource: `CargoUnits`
- Cognito Identity Provider:
  - `cognito-idp:AdminGetUser`
  - Resource: Cognito User Pool ARN (`USER_POOL_ID`)

## 4) API Gateway Routes

Create a REST API (or HTTP API) and map to this Lambda. All non-`OPTIONS` routes require an `Authorization: Bearer <JWT>` header.

Supported routes:
- `GET /hazardousCargos`
- `GET /hazardousCargos/{vesselId}/{cargoUnitID}`
- `PUT /hazardousCargos/{vesselId}`
- `PUT /requestAdditionalDocument`
- `PUT /flag`
- `PUT /approve`
- `PUT /setDocumentCompliant`
- `PUT /completeDocumentCheck`

Use Cognito authorizer if desired (the Lambda decodes the JWT `sub` and `cognito:groups` and fetches user attributes via `AdminGetUser`).

## 5) Request/Response Notes

### List hazardous cargo (paginated)
`GET /hazardousCargos?limit=25&nextToken=<token>&vesselId=VSL-100&reviewStatus=Flagged`

- If the caller is in `pcis_Vessel_Agent`, results are automatically filtered by `vesselAgentEmail = <user email>`.
- If the caller is in `pcis_Beneficiary_Cargo_Owner`, results are automatically filtered by `bcoEmail = <user email>`.

Response shape:

```json
{
  "items": [],
  "count": 0,
  "nextToken": null
}
```

### Get single hazardous cargo record
`GET /hazardousCargos/{vesselId}/{cargoUnitID}`

Returns the matching item from `HazardousCargo` or `404` if not found.

### Create or update hazardous cargo record
`PUT /hazardousCargos/{vesselId}`

Upserts the record by `vesselId` and `cargoUnitID` from the request body (preserves `createdAt` and sets `updatedAt` on existing records).

Body example:

```json
{
  "vesselId": "VSL-100",
  "cargoUnitID": "CU-100",
  "arrivalDate": "2026-03-30",
  "bcoEmail": "bco@example.com",
  "bcoName": "Jane Doe",
  "vesselAgentEmail": "agent@example.com",
  "origin": "NYC",
  "destination": "Baltimore",
  "isHazardous": true,
  "isCompliant": false,
  "documentsChecked": false,
  "reviewStatus": "Pending Review",
  "hazmatClass": "3",
  "unNumber": "UN1203"
}
```

### Request additional documentation
`PUT /requestAdditionalDocument?vesselId=VSL-100&cargoUnitID=CU-100`

Sets `reviewStatus` to `"Pending Documentation"` and updates `updatedAt`.

### Flag hazardous cargo
`PUT /flag?vesselId=VSL-100&cargoUnitID=CU-100`

Sets `reviewStatus` to `"Flagged"` and updates `updatedAt`.

### Mark document compliant
`PUT /setDocumentCompliant?vesselId=VSL-100&cargoUnitID=CU-100`

Sets `isCompliant` to `true` and updates `updatedAt`.

### Approve hazardous cargo
`PUT /approve?vesselId=VSL-100&cargoUnitID=CU-100`

Executes a DynamoDB transaction (`TransactWriteCommand`) that:
1. Updates `reviewStatus` to `"APPROVED"` on `HazardousCargo`.
2. Inserts a corresponding cleared record into `CargoUnits` with `reservationStatus: "unassigned"`, `containerStatus: "On-Ship"`, `documentsChecked: "TRUE"`, `isCompliant: "TRUE"`, and `isHazardous: "FALSE"`.

### Complete document check (full approval shortcut)
`PUT /completeDocumentCheck?vesselId=VSL-100&cargoUnitID=CU-100`

Sequentially runs:
1. Sets `documentsChecked = true`
2. Sets `isCompliant = true`
3. Executes the `approve` transaction (marks `APPROVED` and writes to `CargoUnits`)