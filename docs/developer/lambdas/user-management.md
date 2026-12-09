# User Management (Backend Only)

This Lambda implements:
- Listing all Cognito User Pool users with flattened attributes
- Admin user lifecycle actions (enable, disable, delete)
- Updating user name attributes (`given_name`, `family_name`) in Cognito

## 1) DynamoDB Tables

None. This Lambda interacts only with Amazon Cognito.

## 2) Lambda Setup

Source file:
- `index.mjs`

Runtime:
- Node.js 24.x

Environment variables:
- `USER_POOL_ID=us-east-1_ODcx7VXFP`
- `AWS_REGION=us-east-1`

Install dependencies before zipping:

```bash
cd lambdas/user-management
npm install
```

## 3) Required IAM Permissions

The Lambda role needs:
- Cognito Identity Provider:
  - `cognito-idp:ListUsers`
  - `cognito-idp:AdminEnableUser`
  - `cognito-idp:AdminDisableUser`
  - `cognito-idp:AdminUpdateUserAttributes`
  - `cognito-idp:AdminDeleteUser`
  - Resource: Cognito User Pool ARN (`USER_POOL_ID`)

## 4) API Gateway Routes

Create a REST API (or HTTP API) and map to this Lambda.

Supported routes:
- `GET /listUsers`
- `POST /enableUser`
- `POST /disableUser`
- `POST /updateUser`
- `POST /deleteUser`

Use a Cognito authorizer (restricted to admin users) if desired.

## 5) Request/Response Notes

> **Note:** `enableUser`, `disableUser`, `updateUser`, and `deleteUser` read parameters from `event.queryStringParameters` or directly from `event.body.<param>` (without parsing a JSON string body). When calling through API Gateway, pass parameters as query string parameters.

### List all users
`GET /listUsers`

Paginates through the entire Cognito User Pool (up to 60 users per Cognito API page) and flattens each user's `Attributes` array into top-level keys alongside `Username`.

Response example:

```json
{
  "message": "Successfully retrieved 2 users.",
  "users": [
    {
      "Username": "jsmith",
      "email": "jsmith@example.com",
      "given_name": "Jane",
      "family_name": "Smith",
      "custom:role": "Terminal Operator"
    }
  ]
}
```

### Enable user
`POST /enableUser?username=jsmith`

Calls `AdminEnableUser` for the specified `username`.

Response example:

```json
{
  "message": "User jsmith enabled successfully."
}
```

### Disable user
`POST /disableUser?username=jsmith`

Calls `AdminDisableUser` for the specified `username`.

Response example:

```json
{
  "message": "User jsmith has been successfully disabled."
}
```

### Update user attributes
`POST /updateUser?username=jsmith&givenname=Jane&familyname=Doe`

Updates `given_name` and/or `family_name` in Cognito via `AdminUpdateUserAttributes`.

Response example:

```json
{
  "message": "Attributes updated successfully",
  "response": {}
}
```

### Delete user
`POST /deleteUser?username=jsmith`

Permanently deletes the user from the Cognito User Pool via `AdminDeleteUser`.

Response example:

```json
{
  "message": "Successfully deleted user jsmith"
}
```