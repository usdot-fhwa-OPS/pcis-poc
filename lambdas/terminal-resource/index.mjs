// terminal-resource Lambda (API d4fnq7xnlc). Route logic lives in terminal-resource.mjs.
//
// The browser sends the Cognito ACCESS token ("Authorization: Bearer <accessToken>"). It is verified
// here (signature, expiry, app client), then the user's terminals are read fresh from Cognito
// (custom:terminalId), so a terminal change applies without signing in again.

import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import { AdminGetUserCommand, CognitoIdentityProviderClient } from "@aws-sdk/client-cognito-identity-provider";
import { CognitoJwtVerifier } from "aws-jwt-verify";
import { createTerminalResourceHandler } from "./terminal-resource.mjs";

const USER_POOL_ID = process.env.USER_POOL_ID || "us-east-1_ODcx7VXFP";
const USER_POOL_CLIENT_IDS = (process.env.USER_POOL_CLIENT_IDS || "3i3rr3m2vs2hn4ovq1b7rl8oa6,10gcf48k488jolhk4hs9ic5q9c")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

const db = DynamoDBDocumentClient.from(new DynamoDBClient({}), {
  marshallOptions: { removeUndefinedValues: true },
});
const cognito = new CognitoIdentityProviderClient({ region: process.env.AWS_REGION || "us-east-1" });

const verifier = CognitoJwtVerifier.create({
  userPoolId: USER_POOL_ID,
  tokenUse: "access",
  clientId: USER_POOL_CLIENT_IDS,
});

async function getUser(username) {
  const result = await cognito.send(new AdminGetUserCommand({ UserPoolId: USER_POOL_ID, Username: username }));
  const attributes = Object.fromEntries((result.UserAttributes || []).map((a) => [a.Name, a.Value]));
  return { username: result.Username, attributes };
}

export const handler = createTerminalResourceHandler({
  db,
  verify: (token) => verifier.verify(token),
  getUser,
});
