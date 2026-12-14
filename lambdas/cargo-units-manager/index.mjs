import { randomUUID } from "node:crypto";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import {
  DynamoDBDocumentClient,
  PutCommand,
  GetCommand,
  ScanCommand,
  UpdateCommand,
  TransactWriteCommand,
} from "@aws-sdk/lib-dynamodb";
import { AdminGetUserCommand, CognitoIdentityProviderClient } from "@aws-sdk/client-cognito-identity-provider";
import { reservationGuardMessage } from "./reservation-guard.mjs";


const CARGO_UNITS_TABLE = process.env.CARGO_UNITS_TABLE || "CargoUnits";
const LIMIT_TABLE = process.env.LIMIT_TABLE || "Limit-sfyg4lmhl5axxnl6js6gbcn7fu-NONE";

const cognitoClient = new CognitoIdentityProviderClient({ region: process.env.AWS_REGION || 'us-east-1' });
const USER_POOL_ID = process.env.USER_POOL_ID || 'us-east-1_ODcx7VXFP';


const dynamo = DynamoDBDocumentClient.from(new DynamoDBClient({}), {
  marshallOptions: {
    removeUndefinedValues: true,
  },
});

const CORS_HEADERS = {
  "Content-Type": "application/json",
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Credentials": "true",
  "Access-Control-Allow-Methods": "OPTIONS, GET, POST, PUT, DELETE",
  "Access-Control-Allow-Headers": "Authorization, Content-Type",
};

const ALLOWED_SERVICES = new Set([
  "Food",
  "Water",
  "Crew Services",
  "Waste Disposal",
  "Fuel",
]);



function getRouteKey(event) {
  if (event.routeKey) return event.routeKey;
  if (event.requestContext?.resourcePath && event.httpMethod) {
    return `${event.httpMethod} ${event.requestContext.resourcePath}`;
  }
  return "";
}

// DynamoDB String Sets come back from the DocumentClient as JS Set objects.
// JSON.stringify turns a Set into {}, so convert Sets to arrays on the way out.
function response(statusCode, body) {
  return {
    statusCode,
    headers: CORS_HEADERS,
    body: JSON.stringify(body, (_key, value) =>
      value instanceof Set ? Array.from(value) : value
    ),
  };
}

function parseBody(event) {
  if (!event.body) return {};
  try {
    return typeof event.body === "string" ? JSON.parse(event.body) : event.body;
  } catch {
    return {};
  }
}


function getClaims(event) {
  return (
    event?.requestContext?.authorizer?.claims ||
    event?.requestContext?.authorizer?.jwt?.claims ||
    null
  );
}

function getRole(event) {
  const claims = getClaims(event);
  return (claims?.["custom:role"] || "").toString().trim();
}

function getUserIdentity(event) {
  const claims = getClaims(event);
  return (
    claims?.email ||
    claims?.["cognito:username"] ||
    claims?.sub ||
    "system"
  ).toString();
}

function roleIncludes(role, text) {
  return role.toLowerCase().includes(text.toLowerCase());
}

function ensureTerminalOperator(event) {
  const role = getRole(event);
  // Keep this permissive for local/manual testing where authorizer may be omitted.
  if (!role) return true;
  return roleIncludes(role, "terminal");
}

function toIsoOrNull(value) {
  if (!value) return null;
  const dt = new Date(value);
  if (Number.isNaN(dt.getTime())) return null;
  return dt.toISOString();
}

function encodeNextToken(lastKey) {
  if (!lastKey) return null;
  return Buffer.from(JSON.stringify(lastKey), "utf-8").toString("base64");
}

function decodeNextToken(token) {
  if (!token) return null;
  try {
    const parsed = JSON.parse(Buffer.from(token, "base64").toString("utf-8"));
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}


// A DynamoDB Scan "Limit" caps the rows *read*, not the rows that match the filter, so a single
// limited scan can return only some (or none) of the matches. This reads page by page instead.
// Without ?limit= every match is returned. With ?limit=N (1-100) it stops once it has at least N
// matches and returns a nextToken if rows remain.
export async function scanAllMatching(scanInput, event, db = dynamo) {
  const raw = event?.queryStringParameters?.limit;
  const requested = Number(raw);
  const maxItems = raw !== undefined && raw !== null && raw !== "" && Number.isFinite(requested)
    ? Math.max(1, Math.min(100, requested))
    : Infinity;
  // eslint-disable-next-line no-unused-vars
  const { Limit, ...input } = scanInput;
  const items = [];
  let lastKey = input.ExclusiveStartKey;
  do {
    const page = await db.send(new ScanCommand({ ...input, ExclusiveStartKey: lastKey }));
    items.push(...(page.Items || []));
    lastKey = page.LastEvaluatedKey;
  } while (lastKey && items.length < maxItems);
  return { Items: items, LastEvaluatedKey: lastKey };
}

async function getBookingsAmount(event) {
  
  const reservationDate = event.queryStringParameters?.reservationDate; 
  
  const expressionNames = {};
  const expressionValues = {};
  const clauses = [];

  
  
  if (reservationDate) {
    expressionNames["#reservationDate"] = "reservationDate";
    expressionValues[":reservationDate"] = reservationDate;
    clauses.push("#reservationDate = :reservationDate");
  }

  

  const scanInput = {
    TableName: CARGO_UNITS_TABLE,
    FilterExpression: clauses.length ? clauses.join(" AND ") : undefined,
    ExpressionAttributeNames: Object.keys(expressionNames).length ? expressionNames : undefined,
    ExpressionAttributeValues: Object.keys(expressionValues).length ? expressionValues : undefined,
  };

  const result = await scanAllMatching(scanInput, event);
  return response(200, {
    count: result?result.Items.length:0,
  });
}

async function fetchTransOpBookings(event) {
  
  const transopEmail = event.queryStringParameters?.transopEmail;

  const requestedLimit = Number(event.queryStringParameters?.limit || 25);
  const limit = Number.isFinite(requestedLimit)
    ? Math.max(1, Math.min(100, requestedLimit))
    : 25;

  const nextToken = event.queryStringParameters?.nextToken;
  const exclusiveStartKey = decodeNextToken(nextToken);
  if (nextToken && !exclusiveStartKey) {
    return response(400, { message: "Invalid nextToken" });
  }

  const expressionNames = {};
  const expressionValues = {};
  const clauses = [];

  
  
    expressionNames["#reservationStatus"] = "reservationStatus";
    expressionValues[":reservationStatus"] = 'Picked Up';
    clauses.push("#reservationStatus = :reservationStatus");
  
  if (transopEmail) {
    expressionNames["#transopEmail"] = "transopEmail";
    expressionValues[":transopEmail"] = transopEmail;
    clauses.push("#transopEmail = :transopEmail");
  }

  const scanInput = {
    TableName: CARGO_UNITS_TABLE,
    Limit: limit,
    ProjectionExpression: 'vesselID, cargoUnitID, origin, bcoName, bcoEmail, transopName, transopEmail, reservationDate, \
                            resApprovalDate, reservationStatus, resPickupDate, reservationTime, twicEscortRequired, holds',
    ExclusiveStartKey: exclusiveStartKey || undefined,
    FilterExpression: clauses.length ? clauses.join(" AND ") : undefined,
    ExpressionAttributeNames: Object.keys(expressionNames).length ? expressionNames : undefined,
    ExpressionAttributeValues: Object.keys(expressionValues).length ? expressionValues : undefined,
  };

  const result = await scanAllMatching(scanInput, event);
  const items = (result.Items || []).sort((a, b) =>
    (b.createdAt || "").localeCompare(a.createdAt || "")
  );

  return response(200, {
    items,
    count: items.length,
    nextToken: encodeNextToken(result.LastEvaluatedKey),
  });
}

async function fetchTermOperatorBookingsCargoUnits(event, userAttributes) {
  

  const requestedLimit = Number(event.queryStringParameters?.limit || 25);
  const limit = Number.isFinite(requestedLimit)
    ? Math.max(1, Math.min(100, requestedLimit))
    : 25;

  const nextToken = event.queryStringParameters?.nextToken;
  const exclusiveStartKey = decodeNextToken(nextToken);
  if (nextToken && !exclusiveStartKey) {
    return response(400, { message: "Invalid nextToken" });
  }

  const expressionNames = {};
  const expressionValues = {};
  const clauses = [];

  
  
    expressionNames["#reservationStatus"] = "reservationStatus";
    expressionValues[":reservationStatus"] = 'Picked Up';
    clauses.push("#reservationStatus = :reservationStatus");
  
addTerminalIdToClause(expressionNames, expressionValues, clauses, userAttributes);


  const scanInput = {
    TableName: CARGO_UNITS_TABLE,
    Limit: limit,
    ProjectionExpression: 'vesselID, cargoUnitID, origin, bcoName, bcoEmail, transopName, transopEmail, reservationDate, \
                            resApprovalDate, reservationStatus, resPickupDate, reservationTime, twicEscortRequired, holds',
    ExclusiveStartKey: exclusiveStartKey || undefined,
    FilterExpression: clauses.length ? clauses.join(" AND ") : undefined,
    ExpressionAttributeNames: Object.keys(expressionNames).length ? expressionNames : undefined,
    ExpressionAttributeValues: Object.keys(expressionValues).length ? expressionValues : undefined,
  };

  const result = await scanAllMatching(scanInput, event);
  const items = (result.Items || []).sort((a, b) =>
    (b.createdAt || "").localeCompare(a.createdAt || "")
  );

  return response(200, {
    items,
    count: items.length,
    nextToken: encodeNextToken(result.LastEvaluatedKey),
  });
}



async function fetchBcoUpcoming(event, userAttributes) {
  
  const bcoEmail = userAttributes.attributes.email;

  const requestedLimit = Number(event.queryStringParameters?.limit || 25);
  const limit = Number.isFinite(requestedLimit)
    ? Math.max(1, Math.min(100, requestedLimit))
    : 25;

  const nextToken = event.queryStringParameters?.nextToken;
  const exclusiveStartKey = decodeNextToken(nextToken);
  if (nextToken && !exclusiveStartKey) {
    return response(400, { message: "Invalid nextToken" });
  }

  const expressionNames = {};
  const expressionValues = {};
  const clauses = [];

  
  
    expressionNames["#reservationStatus"] = "reservationStatus";
    expressionValues[":reservationStatus"] = 'unassigned';
    clauses.push("#reservationStatus = :reservationStatus");
  
  if (bcoEmail) {
    expressionNames["#bcoEmail"] = "bcoEmail";
    expressionValues[":bcoEmail"] = bcoEmail;
    clauses.push("#bcoEmail = :bcoEmail");
  }

  const scanInput = {
    TableName: CARGO_UNITS_TABLE,
    Limit: limit,
    ProjectionExpression: 'vesselID, cargoUnitID, origin, destination, bcoName, bcoEmail, \
                            transopName, transopEmail, containerStatus, arrivalDate, flag, holds',
    ExclusiveStartKey: exclusiveStartKey || undefined,
    FilterExpression: clauses.length ? clauses.join(" AND ") : undefined,
    ExpressionAttributeNames: Object.keys(expressionNames).length ? expressionNames : undefined,
    ExpressionAttributeValues: Object.keys(expressionValues).length ? expressionValues : undefined,
  };

  const result = await scanAllMatching(scanInput, event);
  const items = (result.Items || []).sort((a, b) =>
    (b.createdAt || "").localeCompare(a.createdAt || "")
  );

  return response(200, {
    items,
    count: items.length,
    nextToken: encodeNextToken(result.LastEvaluatedKey),
  });
}

async function fetchBcoNotifications(event, userAttributes) {
  
  const selectionSet = ['cargoUnitID', 'reservationStatus', "updatedAt", "isBCONotify", "isTransportationNotify"];
  const expressionNames = {};
  const expressionValues = {};
  const clauses = [];
  const bcoEmail = userAttributes.attributes.email;

  expressionNames["#isBCONotify"] = "isBCONotify";
  expressionValues[":isBCONotify"] = true;
  clauses.push("#isBCONotify = :isBCONotify");


if (bcoEmail) {
  expressionNames["#bcoEmail"] = "bcoEmail";
  expressionValues[":bcoEmail"] = bcoEmail;
  clauses.push("#bcoEmail = :bcoEmail");
}

  return fetchCargoUnits(event, selectionSet.join(), expressionNames, expressionValues, (clauses.length ? clauses.join(" AND ") : undefined))
}

async function fetchTransportationNotifications(event) {
  
  const selectionSet = ['cargoUnitID', 'reservationStatus', "updatedAt", "isBCONotify", "isTransportationNotify"];
  const expressionNames = {};
  const expressionValues = {};
  const clauses = [];
  const bcoEmail = event.queryStringParameters?.bcoEmail;
  
  expressionNames["#isTransportationNotify"] = "isTransportationNotify";
  expressionValues[":isTransportationNotify"] = true;
  clauses.push("#isTransportationNotify = :isTransportationNotify");

  return fetchCargoUnits(event, selectionSet.join(), expressionNames, expressionValues, (clauses.length ? clauses.join(" AND ") : undefined))
}

async function fetchTerminalNotifications(event) {
  
  const selectionSet = ['cargoUnitID', 'reservationStatus', "updatedAt", "isBCONotify", "isTransportationNotify"];
  const expressionNames = {};
  const expressionValues = {};
  const clauses = [];
  const bcoEmail = event.queryStringParameters?.bcoEmail;
  
  expressionNames["#isTerminalNotify"] = "isTerminalNotify";
  expressionValues[":isTerminalNotify"] = true;
  clauses.push("#isTerminalNotify = :isTerminalNotify");

  return fetchCargoUnits(event, selectionSet.join(), expressionNames, expressionValues, (clauses.length ? clauses.join(" AND ") : undefined))
}

async function fetchBcoOngoing(event, userAttributes) {

  const selectionSet = ['vesselID', 'cargoUnitID', 'origin','destination', 'bcoName', 'bcoEmail', 'transopName', 'transopEmail','reservationDate','resApprovalDate','reservationStatus', 'resPickupDate','flag', 'updatedAt', 'containerStatus', 'holds'];
  const expressionNames = {};
  const expressionValues = {};
  const clauses = [];
  const bcoEmail = userAttributes.attributes.email;

  expressionNames["#reservationStatus1"] = "reservationStatus";
  expressionValues[":reservationStatus1"] = 'unassigned';
  clauses.push("#reservationStatus1 <> :reservationStatus1");


  expressionNames["#reservationStatus2"] = "reservationStatus";
  expressionValues[":reservationStatus2"] = 'Picked Up';
  clauses.push("#reservationStatus2 <> :reservationStatus2");

if (bcoEmail) {
  expressionNames["#bcoEmail"] = "bcoEmail";
  expressionValues[":bcoEmail"] = bcoEmail;
  clauses.push("#bcoEmail = :bcoEmail");
}

  return fetchCargoUnits(event, selectionSet.join(), expressionNames, expressionValues, (clauses.length ? clauses.join(" AND ") : undefined))
}

async function fetchBcoCompleted(event, userAttributes) {

  const bcoEmail = userAttributes.attributes.email;

  const requestedLimit = Number(event.queryStringParameters?.limit || 25);
  const limit = Number.isFinite(requestedLimit)
    ? Math.max(1, Math.min(100, requestedLimit))
    : 25;

  const nextToken = event.queryStringParameters?.nextToken;
  const exclusiveStartKey = decodeNextToken(nextToken);
  if (nextToken && !exclusiveStartKey) {
    return response(400, { message: "Invalid nextToken" });
  }

  const expressionNames = {};
  const expressionValues = {};
  const clauses = [];

  
  
    expressionNames["#reservationStatus"] = "reservationStatus";
    expressionValues[":reservationStatus"] = 'Picked Up';
    clauses.push("#reservationStatus = :reservationStatus");
  
  if (bcoEmail) {
    expressionNames["#bcoEmail"] = "bcoEmail";
    expressionValues[":bcoEmail"] = bcoEmail;
    clauses.push("#bcoEmail = :bcoEmail");
  }

  const scanInput = {
    TableName: CARGO_UNITS_TABLE,
    Limit: limit,
    ProjectionExpression: 'vesselID, cargoUnitID, origin, bcoName, bcoEmail, transopName, transopEmail, \
                          reservationDate, resApprovalDate, reservationStatus, destination, resPickupDate, flag, holds',
    ExclusiveStartKey: exclusiveStartKey || undefined,
    FilterExpression: clauses.length ? clauses.join(" AND ") : undefined,
    ExpressionAttributeNames: Object.keys(expressionNames).length ? expressionNames : undefined,
    ExpressionAttributeValues: Object.keys(expressionValues).length ? expressionValues : undefined,
  };

  const result = await scanAllMatching(scanInput, event);
  const items = (result.Items || []).sort((a, b) =>
    (b.createdAt || "").localeCompare(a.createdAt || "")
  );

  return response(200, {
    items,
    count: items.length,
    nextToken: encodeNextToken(result.LastEvaluatedKey),
  });
}

async function fetchTransOpUpcoming(event) {
  
  const transopEmail = event.queryStringParameters?.transopEmail;

  const requestedLimit = Number(event.queryStringParameters?.limit || 25);
  const limit = Number.isFinite(requestedLimit)
    ? Math.max(1, Math.min(100, requestedLimit))
    : 25;

  const nextToken = event.queryStringParameters?.nextToken;
  const exclusiveStartKey = decodeNextToken(nextToken);
  if (nextToken && !exclusiveStartKey) {
    return response(400, { message: "Invalid nextToken" });
  }

  const expressionNames = {};
  const expressionValues = {};
  const clauses = [];

  
  
    expressionNames["#reservationStatus"] = "reservationStatus";
    expressionValues[":reservationStatus"] = 'Pending Transportation Coordinator Approval';
    clauses.push("#reservationStatus = :reservationStatus");
  
  if (transopEmail) {
    expressionNames["#transopEmail"] = "transopEmail";
    expressionValues[":transopEmail"] = transopEmail;
    clauses.push("#transopEmail = :transopEmail");
  }

  const scanInput = {
    TableName: CARGO_UNITS_TABLE,
    Limit: limit,
    ProjectionExpression: 'vesselID, cargoUnitID, origin, bcoName, bcoEmail, transopName, \
                            transopEmail, assignmentDate, reservationStatus, flag, holds',
    ExclusiveStartKey: exclusiveStartKey || undefined,
    FilterExpression: clauses.length ? clauses.join(" AND ") : undefined,
    ExpressionAttributeNames: Object.keys(expressionNames).length ? expressionNames : undefined,
    ExpressionAttributeValues: Object.keys(expressionValues).length ? expressionValues : undefined,
  };

  const result = await scanAllMatching(scanInput, event);
  const items = (result.Items || []).sort((a, b) =>
    (b.createdAt || "").localeCompare(a.createdAt || "")
  );

  return response(200, {
    items,
    count: items.length,
    nextToken: encodeNextToken(result.LastEvaluatedKey),
  });
}

async function fetchTransOpOngoing(event) {
  
  const transopEmail = event.queryStringParameters?.transopEmail;

  const requestedLimit = Number(event.queryStringParameters?.limit || 25);
  const limit = Number.isFinite(requestedLimit)
    ? Math.max(1, Math.min(100, requestedLimit))
    : 25;

  const nextToken = event.queryStringParameters?.nextToken;
  const exclusiveStartKey = decodeNextToken(nextToken);
  if (nextToken && !exclusiveStartKey) {
    return response(400, { message: "Invalid nextToken" });
  }

  const expressionNames = {};
  const expressionValues = {};
  const clauses = [];

  
  
    expressionNames["#reservationStatus1"] = "reservationStatus";
    expressionValues[":reservationStatus1"] = 'unassigned';
    clauses.push("#reservationStatus1 <> :reservationStatus1");

    expressionNames["#reservationStatus2"] = "reservationStatus";
    expressionValues[":reservationStatus2"] = 'Pending Transportation Coordinator Approval';
    clauses.push("#reservationStatus2 <> :reservationStatus2");

    expressionNames["#reservationStatus3"] = "reservationStatus";
    expressionValues[":reservationStatus3"] = 'Picked Up';
    clauses.push("#reservationStatus3 <> :reservationStatus3");
  
  if (transopEmail) {
    expressionNames["#transopEmail"] = "transopEmail";
    expressionValues[":transopEmail"] = transopEmail;
    clauses.push("#transopEmail = :transopEmail");
  }

  const scanInput = {
    TableName: CARGO_UNITS_TABLE,
    Limit: limit,
    ProjectionExpression: 'vesselID, cargoUnitID, origin, bcoName, bcoEmail, transopName, transopEmail, reservationDate, \
                            reservationTime, reservationStatus, twicEscortRequired, flag, containerStatus, holds',
    ExclusiveStartKey: exclusiveStartKey || undefined,
    FilterExpression: clauses.length ? clauses.join(" AND ") : undefined,
    ExpressionAttributeNames: Object.keys(expressionNames).length ? expressionNames : undefined,
    ExpressionAttributeValues: Object.keys(expressionValues).length ? expressionValues : undefined,
  };

  const result = await scanAllMatching(scanInput, event);
  const items = (result.Items || []).sort((a, b) =>
    (b.createdAt || "").localeCompare(a.createdAt || "")
  );

  console.log(CARGO_UNITS_TABLE, JSON.stringify(result.Items));

  return response(200, {
    items,
    count: items.length,
    nextToken: encodeNextToken(result.LastEvaluatedKey),
  });
}


async function fetchTerminalOpRequested(event, userAttributes) {

  const selectionSet = 'vesselID, cargoUnitID, origin, bcoName, bcoEmail, transopName, transopEmail,reservationDate,reservationTime,reservationStatus, flag, holds';
  const expressionNames = {};
  const expressionValues = {};
  const clauses = [];
  expressionNames["#reservationStatus"] = "reservationStatus";
  expressionValues[":reservationStatus"] = 'Pending Reservation Approval';
  clauses.push("#reservationStatus = :reservationStatus");

  addTerminalIdToClause(expressionNames, expressionValues, clauses, userAttributes);


  return fetchCargoUnits(event, selectionSet, expressionNames, expressionValues, (clauses.length ? clauses.join(" AND ") : undefined))

}

async function fetchTerminalOpModifiedRequested(event, userAttributes) {

  const selectionSet = ['vesselID', 'cargoUnitID', 'origin', 'bcoName', 'bcoEmail', 'transopName', 'transopEmail','reservationDate','reservationTime', 'reservationStatus', 'modifiedReservationDate', 'modifiedReservationTime', 'holds']; 

  const expressionNames = {};
  const expressionValues = {};
  const clauses = [];
  expressionNames["#reservationStatus"] = "reservationStatus";
  expressionValues[":reservationStatus"] = 'Pickup Modification Requested';
  clauses.push("#reservationStatus = :reservationStatus");

  addTerminalIdToClause(expressionNames, expressionValues, clauses, userAttributes);


  return fetchCargoUnits(event, selectionSet.join(), expressionNames, expressionValues, (clauses.length ? clauses.join(" AND ") : undefined))

}
function addTerminalIdToClause(expressionNames, expressionValues, clauses, userAttributes) {
  const terminalIdList = userAttributes.attributes['custom:terminalId'];
  if (terminalIdList) {
    const orClause = [];
    terminalIdList.split(',').forEach((terminalId, i) => {
      expressionNames["#terminalId"] = "terminalID";
      expressionValues[":terminalId"+i] = terminalId;
      orClause.push("#terminalId = :terminalId"+i);

    })
    clauses.push('('+orClause.join(' OR ')+')')
  }
}

async function fetchTerminalOpCompleted(event, userAttributes) {

  const selectionSet = [
    'vesselID',
    'cargoUnitID',
    'origin',
    'bcoName',
    'bcoEmail',
    'transopName',
    'transopEmail',
    'reservationDate',
    'resApprovalDate',
    'reservationStatus',
    'resPickupDate',
    'reservationTime',
    'twicEscortRequired', 'holds'
  ] 
  const expressionNames = {};
  const expressionValues = {};
  const clauses = [];
  expressionNames["#reservationStatus"] = "reservationStatus";
  expressionValues[":reservationStatus"] = 'Picked Up';
  clauses.push("#reservationStatus = :reservationStatus");

 addTerminalIdToClause(expressionNames, expressionValues, clauses, userAttributes);

  return fetchCargoUnits(event, selectionSet.join(), expressionNames, expressionValues, (clauses.length ? clauses.join(" AND ") : undefined))

}


async function fetchTerminalOpOnGoing(event, userAttributes) {
  const selectionSet = 'vesselID, cargoUnitID, origin, bcoName, bcoEmail, transopName, transopEmail, reservationDate, reservationTime, reservationStatus, twicEscortRequired, flag, holds';
  const expressionNames = {};
  const expressionValues = {};

  expressionNames["#reservationStatus"] = "reservationStatus";
  expressionValues[":status1"] = "Pending Pick Up";
  expressionValues[":status2"] = "Late for Pick Up";

  const finalClauses = [
    "(#reservationStatus = :status1 OR #reservationStatus = :status2)",
  ];

  addTerminalIdToClause(expressionNames, expressionValues, finalClauses, userAttributes);

  return fetchCargoUnits(
    event,
    selectionSet,
    expressionNames,
    expressionValues,
    finalClauses.join(" AND ")
  );
}


async function fetchCargoUnits(event, selectionSet, expressionNames, expressionValues, clauses) {
  

  const requestedLimit = Number(event.queryStringParameters?.limit || 25);
  const limit = Number.isFinite(requestedLimit)
    ? Math.max(1, Math.min(100, requestedLimit))
    : 25;

  const nextToken = event.queryStringParameters?.nextToken;
  const exclusiveStartKey = decodeNextToken(nextToken);
  if (nextToken && !exclusiveStartKey) {
    return response(400, { message: "Invalid nextToken" });
  }


  
  

  const scanInput = {
    TableName: CARGO_UNITS_TABLE,
    Limit: limit,
    ProjectionExpression: selectionSet,
    ExclusiveStartKey: exclusiveStartKey || undefined,
    FilterExpression: clauses,
    ExpressionAttributeNames: Object.keys(expressionNames).length ? expressionNames : undefined,
    ExpressionAttributeValues: Object.keys(expressionValues).length ? expressionValues : undefined,
  };

  const result = await scanAllMatching(scanInput, event);
  const items = (result.Items || []).sort((a, b) =>
    (b.createdAt || "").localeCompare(a.createdAt || "")
  );

  return response(200, {
    items,
    count: items.length,
    nextToken: encodeNextToken(result.LastEvaluatedKey),
  });
}

async function fetchLimit(event) {


  const getInput = {
    TableName: LIMIT_TABLE,
    Key: {
      id: event.queryStringParameters?.id 
    },
    ProjectionExpression: "terminalCapacity"
  };

  const result = await dynamo.send(new GetCommand(getInput));

  return response(200,result.Item);
}

async function listCargoUnits(event, cognitoGroups, userAttributes) {
  
  const requestedLimit = Number(event.queryStringParameters?.limit || 25);
  const limit = Number.isFinite(requestedLimit)
    ? Math.max(1, Math.min(100, requestedLimit))
    : 25;

  const nextToken = event.queryStringParameters?.nextToken;
  const exclusiveStartKey = decodeNextToken(nextToken);
  if (nextToken && !exclusiveStartKey) {
    return response(400, { message: "Invalid nextToken" });
  }

  const expressionNames = {};
  const expressionValues = {};
  const clauses = [];

  if (isTerminalOperator(cognitoGroups)) {

    addTerminalIdToClause(expressionNames, expressionValues, clauses, userAttributes);
  }

  const scanInput = {
    TableName: CARGO_UNITS_TABLE,
    Limit: limit,
    ProjectionExpression: 'vesselID, cargoUnitID, origin, bcoName, bcoEmail, transopName, transopEmail, containerStatus, flag, holds',
    ExclusiveStartKey: exclusiveStartKey || undefined,
    FilterExpression: clauses.length ? clauses.join(" AND ") : undefined,
    ExpressionAttributeNames: Object.keys(expressionNames).length ? expressionNames : undefined,
    ExpressionAttributeValues: Object.keys(expressionValues).length ? expressionValues : undefined,
  };

  const result = await scanAllMatching(scanInput, event);
  const items = (result.Items || []).sort((a, b) =>
    (b.createdAt || "").localeCompare(a.createdAt || "")
  );

  return response(200, {
    items,
    count: items.length,
    nextToken: encodeNextToken(result.LastEvaluatedKey),
  });
}

// Reservation fields that can be cleared (e.g. a No Show sends the unit back to "unassigned").
// An empty value is deleted rather than stored, because transopEmail is a GSI key and DynamoDB
// rejects "" for index keys. Restored from cargo-units-manager v3 (2026-11-19).
const CLEARABLE = [
  "transopEmail",
  "transopName",
  "reservationDate",
  "reservationTime",
  "assignmentDate",
  "resApprovalDate",
  "resLatestUpdateDate",
  "modifiedReservationDate",
  "modifiedReservationTime",
];

const ALLOWED_CARGO_STATUSES = new Set(["On-Ship", "Discharged", "Released", "Under Inspection", "In-Yard"])

function getActiveHolds(holds) {
  if (!holds || typeof holds !== "object" || Array.isArray(holds)) {
    return []
  }
  return Object.entries(holds)
    .filter(([, active]) => Boolean(active))
    .map(([name]) => name)
}

// The BCO → TC assignment is tracked in its own field, assignmentStatus (UNASSIGNED → PENDING → ACCEPTED; a decline
// goes back to UNASSIGNED). Today's screens still assign, accept and decline by writing these old reservationStatus
// values, so the server derives assignmentStatus from them. Visit statuses (Pending Pick Up and so on) leave it as is:
// the unit stays ACCEPTED for the whole visit, and the visit itself lives in the Reservations tables.
export const ASSIGNMENT_STATUS_BY_LEGACY_STATUS = {
  unassigned: "UNASSIGNED",
  "Pending Transportation Coordinator Approval": "PENDING",
  "Pending Reservation": "ACCEPTED",
};

// Only the server sets assignmentStatus; a value sent by the client is dropped.
export function withAssignmentStatus({ assignmentStatus: _fromClient, ...record }) {
  const assignmentStatus = ASSIGNMENT_STATUS_BY_LEGACY_STATUS[record.reservationStatus];
  return assignmentStatus ? { ...record, assignmentStatus } : record;
}

async function saveCargoUnit(event, cognitoGroups) {
  const body = event.body
  if (!body) return response(400, { message: "Cargo Unit is required" })
  const nowIso = new Date().toISOString()
  let record = withAssignmentStatus(JSON.parse(body))

  // Only terminal operators may change holds or containerStatus.
  if (!isTerminalOperator(cognitoGroups)) {
    delete record.holds
    delete record.containerStatus
  } else if (
    record.containerStatus !== undefined &&
    !ALLOWED_CARGO_STATUSES.has(record.containerStatus)
  ) {
    return response(400, {
      message: `Invalid containerStatus: "${record.containerStatus}"`,
    })
  }

  const existingRec = await dynamo.send(
    new GetCommand({
      TableName: CARGO_UNITS_TABLE,
      Key: { cargoUnitID: record.cargoUnitID },
    })
  )
  let existingRecItem = existingRec.Item
  if (existingRecItem) {
    // Check against STORED values before merging the incoming body.
    const storedHolds = getActiveHolds(existingRecItem.holds)
    const storedStatus = existingRecItem.containerStatus || "On-Ship"

    const isAssigningTransop =
      record.reservationStatus ===
        "Pending Transportation Coordinator Approval" ||
      (record.transopEmail &&
        record.transopEmail !== existingRecItem.transopEmail)

    if (isAssigningTransop) {
      if (storedStatus !== "Released") {
        return response(409, {
          message: `Cannot assign a Transportation Coordinator while cargo status is "${storedStatus}" (must be Released).`,
        })
      }
      if (storedHolds.length > 0) {
        return response(409, {
          message: `Cannot assign a Transportation Coordinator while cargo has holds: ${storedHolds.join(", ")}`,
        })
      }
    }

    // A unit on an active reservation stays with its Transportation Coordinator (see reservation-guard.mjs).
    const guardMessage = await reservationGuardMessage(dynamo, existingRecItem, { ...existingRecItem, ...record }, {
      isTerminalOperator: Array.isArray(cognitoGroups) && isTerminalOperator(cognitoGroups),
    })
    if (guardMessage) return response(409, { message: guardMessage })

    existingRecItem.updatedAt = nowIso
    existingRecItem.createdAt = existingRec.Item.createdAt
    Object.keys(record).forEach((key) => {
      existingRecItem[key] = record[key]
    })
    record = existingRecItem
  } else {
    record.createdAt = nowIso
  }

  CLEARABLE.forEach((key) => {
    if (
      record[key] === null ||
      record[key] === undefined ||
      (typeof record[key] === "string" && record[key].trim() === "")
    ) {
      delete record[key]
    }
  })

  const result = await dynamo.send(
    new PutCommand({
      TableName: CARGO_UNITS_TABLE,
      Item: record,
    })
  )
  return response(200, result)
}

function decodeJwtPayload(token) {
  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new Error('Invalid JWT format');
  }
  const payload = Buffer.from(parts[1], 'base64url').toString('utf8');
  return JSON.parse(payload);
}
async function getUserAttributes(username) {
  const params = {
    UserPoolId: USER_POOL_ID, 
    Username: username, 
  };

  try {
    const command = new AdminGetUserCommand(params);
    const response = await cognitoClient.send(command);

    const attributes = response.UserAttributes.reduce((acc, attr) => {
      acc[attr.Name] = attr.Value;
      return acc;
    }, {});

    return {
      username: response.Username,
      status: response.UserStatus,
      enabled: response.Enabled,
      attributes, // Contains standard attributes (e.g., email) and custom attributes (e.g., custom:role)
    };
  } catch (error) {
    console.error("Error retrieving user attributes:", error);
    throw error;
  }
}

function isTerminalOperator(cognitoGroups){
  return Array.isArray(cognitoGroups) && cognitoGroups.includes('pcis_Terminal_Operator');
}

export const handler = async (event) => {
  try {
    if (event.httpMethod === "OPTIONS") {
      return response(200, { ok: true });
    }

    const authHeader = event.headers?.authorization || event.headers?.Authorization;
    if (!authHeader) {
      return { statusCode: 401, body: 'No authorization header' };
    }

  const token = authHeader.replace(/^Bearer\s+/i, '');
  const decoded = decodeJwtPayload(token);
  const userId = decoded.sub;
  const cognitoGroups = decoded['cognito:groups']

  const userAttributes = await getUserAttributes(userId);

    const routeKey = getRouteKey(event);

    switch (routeKey) {
      case "GET /list":
        return await listCargoUnits(event, cognitoGroups, userAttributes);
      case "PUT /saveCargoUnit":
        return await saveCargoUnit(event, cognitoGroups);
      case "GET /getBookingsAmount":
        return await getBookingsAmount(event);
      case "GET /fetchTransOpBookings":
        return await fetchTransOpBookings(event);
      case "GET /fetchBcoUpcoming":
        return await fetchBcoUpcoming(event, userAttributes);
      case "GET /fetchBcoOngoing":
        return await fetchBcoOngoing(event, userAttributes);
      case "GET /fetchBcoCompleted":
        return await fetchBcoCompleted(event, userAttributes);
      case "GET /fetchTransOpUpcoming":
        return await fetchTransOpUpcoming(event);
      case "GET /fetchTransOpOngoing":
        return await fetchTransOpOngoing(event);
      case "GET /fetchTerminalOpRequested":
        return await fetchTerminalOpRequested(event, userAttributes);
      case "GET /fetchTerminalOpOnGoing":
        return await fetchTerminalOpOnGoing(event, userAttributes);
      case "GET /fetchTerminalOpModifiedRequested":
        return await fetchTerminalOpModifiedRequested(event,  userAttributes);
      case "GET /fetchLimit":
        return await fetchLimit(event);
      case "GET /fetchTerminalOpCompleted":
        return await fetchTerminalOpCompleted(event, userAttributes);
      case "GET /fetchBcoNotifications":
        return await fetchBcoNotifications(event, userAttributes);
      case "GET /fetchTransportationNotifications":
        return await fetchTransportationNotifications(event);
      case "GET /fetchTerminalNotifications":
        return await fetchTerminalNotifications(event);
      
        
      case "PUT /cargoUnits/{cargoUnitID}":
        return await saveCargoUnit(event, cognitoGroups);
      default:
        return response(404, { message: `Unsupported route: ${routeKey}` });
    }
  } catch (err) {
    if (err?.name === "ConditionalCheckFailedException") {
      return response(404, { message: "HazardousCargo not found" });
    }

    console.error("hazardous-cargo-manager error:", err);
    return response(500, { message: err?.message || "Internal server error" });
  }
};