# Cognito Post-Confirmation Trigger

This Lambda implements:
- Automatic Cognito group assignment based on the user's `custom:role` attribute upon signup confirmation
- Automatic disabling of newly confirmed users so an administrator can review and enable accounts before login

## 1) DynamoDB Tables

None. This Lambda interacts only with Amazon Cognito.

## 2) Lambda Setup

Source file:
- `index.mjs`

Runtime:
- Node.js 24.x

Environment variables:
- None required (the User Pool ID is read dynamically from `event.userPoolId`, and the region defaults to the Lambda execution environment).

Install dependencies before zipping:

```bash
cd lambdas/cognito-post-confirmation-trigger
npm install
```

## 3) Required IAM Permissions

The Lambda role needs:
- Cognito Identity Provider:
  - `cognito-idp:AdminAddUserToGroup`
  - `cognito-idp:AdminDisableUser`
  - Resource: Cognito User Pool ARN (e.g., `arn:aws:cognito-idp:<region>:<account-id>:userpool/<user-pool-id>`)

> **Note:** To avoid a circular dependency in CloudFormation/CDK when attaching a Lambda trigger to a User Pool, you may need to scope the policy resource appropriately or attach the policy after pool creation.

## 4) Cognito Trigger Configuration

Attach this Lambda to your Cognito User Pool as a **Post confirmation** Lambda trigger (no API Gateway routes are needed).

Example CLI:

```bash
aws cognito-idp update-user-pool \
  --user-pool-id <USER_POOL_ID> \
  --lambda-config PostConfirmation=<LAMBDA_ARN>
```

Ensure the Cognito service has permission to invoke the Lambda:

```bash
aws lambda add-permission \
  --function-name cognito-post-confirmation-trigger \
  --statement-id CognitoPostConfirmationInvoke \
  --action lambda:InvokeFunction \
  --principal cognito-idp.amazonaws.com \
  --source-arn arn:aws:cognito-idp:<region>:<account-id>:userpool/<USER_POOL_ID>
```

## 5) Event & Processing Notes

### Trigger Event
Invoked automatically by Cognito after a user confirms their account (`PostConfirmation_ConfirmSignUp` or `PostConfirmation_ConfirmForgotPassword`).

Relevant event fields:
- `event.userPoolId`: Target Cognito User Pool ID
- `event.userName`: Confirmed username
- `event.request.userAttributes["custom:role"]`: Role name used to derive the Cognito group

### Group Mapping
If `custom:role` is present, spaces are replaced with underscores and prefixed with `pcis_`:

| `custom:role` Value | Target Cognito Group |
|---|---|
| `Terminal Operator` | `pcis_Terminal_Operator` |
| `Vessel Agent` | `pcis_Vessel_Agent` |

> **Prerequisite:** The target `pcis_*` groups must already exist in the Cognito User Pool, or `AdminAddUserToGroup` will fail.

### Account Disable Flow
1. Adds `event.userName` to the derived `pcis_<role>` group.
2. Calls `AdminDisableUser` on `event.userName` so the account remains inactive until manually enabled.
3. Returns the unmodified `event` object back to Cognito.