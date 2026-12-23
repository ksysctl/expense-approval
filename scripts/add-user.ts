import { randomBytes } from "node:crypto";
import { parseArgs } from "node:util";
import {
  AdminAddUserToGroupCommand,
  AdminCreateUserCommand,
  CognitoIdentityProviderClient,
} from "@aws-sdk/client-cognito-identity-provider";
import { StackOutput } from "../src/stack";
import { MANAGERS_GROUP } from "../src/types";
import { readOutput } from "./outputs";

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: { manager: { type: "boolean" } },
});
const [Username] = positionals;

if (!Username) throw new Error("usage: npm run add-user -- <name> [--manager]");

const cognito = new CognitoIdentityProviderClient();
const UserPoolId = readOutput(StackOutput.UserPoolId);
// The ending has one of each kind of character that Cognito asks for.
const TemporaryPassword = `${randomBytes(12).toString("base64url")}aA1!`;

await cognito.send(new AdminCreateUserCommand({
  UserPoolId,
  Username,
  TemporaryPassword,
  MessageAction: "SUPPRESS",
}));

if (values.manager) {
  await cognito.send(new AdminAddUserToGroupCommand({
    UserPoolId,
    Username,
    GroupName: MANAGERS_GROUP,
  }));
}

console.log(`Added ${Username}${values.manager ? " as a manager" : ""}`);
console.log(`Temporary password, to change at the first sign-in: ${TemporaryPassword}`);
