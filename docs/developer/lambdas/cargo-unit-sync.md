# Cargo Unit Sync (WebSocket + DynamoDB Stream)

This Lambda implements:
- WebSocket connection lifecycle management (`$connect` / `$disconnect`)
- DynamoDB Stream listener for `CargoUnits` changes
- Real-time broadcast notifications to all connected WebSocket clients
- Automatic cleanup of stale/disconnected WebSocket connections (HTTP 410 / `GoneException`)

## 1) DynamoDB Tables

Create one table for WebSocket connections (and ensure Streams are enabled on the existing `CargoUnits` table).

### A) `PcisWebsocketConn`

- Partition key: `connectionId` (String)
- Capacity mode: On-demand

Example CLI:

```bash
aws dynamodb create-table \
  --table-name PcisWebsocketConn \
  --attribute-definitions AttributeName=connectionId,AttributeType=S \
  --key-schema AttributeName=connectionId,KeyType=HASH \
  --billing-mode PAY_PER_REQUEST
```

## 2) Lambda Setup

Source file:
- `index.mjs`

Runtime:
- Node.js 24.x

Environment variables:
- `WEBSOCKET_CONNECTIONS_TABLE=PcisWebsocketConn`

> **Note:** The WebSocket Management API callback URL is currently configured in code as `https://n7w79iw8p7.execute-api.us-east-1.amazonaws.com/dev/`. Update `callbackUrl` if deploying to a different API Gateway endpoint or stage.

Install dependencies before zipping:

```bash
cd lambdas/cargo-unit-sync
npm install
```

## 3) Required IAM Permissions

The Lambda role needs:
- DynamoDB:
  - `dynamodb:Scan`
  - `dynamodb:PutItem`
  - `dynamodb:DeleteItem`
  - Resource: `PcisWebsocketConn`
- DynamoDB Streams (Event Source Mapping):
  - `dynamodb:GetRecords`
  - `dynamodb:GetShardIterator`
  - `dynamodb:DescribeStream`
  - `dynamodb:ListStreams`
  - Resource: `CargoUnits` table stream ARN
- API Gateway Management API:
  - `execute-api:ManageConnections`
  - Resource: WebSocket API connections ARN (e.g., `arn:aws:execute-api:us-east-1:<account-id>:n7w79iw8p7/dev/POST/@connections/*`)

## 4) API Gateway Routes & Triggers

### WebSocket API
Create an API Gateway WebSocket API and map the following routes to this Lambda:
- `$connect`
- `$disconnect`

### DynamoDB Stream Trigger
Attach a DynamoDB Stream Event Source Mapping to this Lambda:
- Source table: `CargoUnits`

## 5) Event & Broadcast Notes

### WebSocket Connect
Triggered on `$connect` (`event.requestContext.eventType === "CONNECT"`).
- Saves `connectionId` to `PcisWebsocketConn`.
- Returns `{ "statusCode": 200 }`.

### WebSocket Disconnect
Triggered on `$disconnect` (`event.requestContext.eventType === "DISCONNECT"`).
- Deletes `connectionId` from `PcisWebsocketConn`.
- Returns `{ "statusCode": 200 }`.

### DynamoDB Stream Broadcast
Triggered when records change in `CargoUnits` (`event.Records`).
- Deduplicates `eventName` values (`INSERT`, `MODIFY`, `REMOVE`) within the batch so only one broadcast is sent per event type.
- Scans `PcisWebsocketConn` (paginated) and posts a plain-text message to every active connection in the format:

```text
<eventName> CargoUnits
```

Examples:
- `INSERT CargoUnits`
- `MODIFY CargoUnits`
- `REMOVE CargoUnits`

### Error & Stale Connection Handling
- Uses `Promise.allSettled` so a single failed connection does not fail the batch or block the DynamoDB Stream.
- If API Gateway returns `GoneException` (HTTP `410`), the stale `connectionId` is automatically removed from `PcisWebsocketConn`.