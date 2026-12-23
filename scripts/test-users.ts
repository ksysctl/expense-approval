import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import {
  AdminAddUserToGroupCommand,
  AdminCreateUserCommand,
  AdminDeleteUserCommand,
  AdminInitiateAuthCommand,
  AdminSetUserPasswordCommand,
  CognitoIdentityProviderClient,
} from "@aws-sdk/client-cognito-identity-provider";
import { StackOutput } from "../src/stack";
import { MANAGERS_GROUP, type User } from "../src/types";
import { readOutput } from "./outputs";

/** A temporary user, already signed in. */
export interface TestUser extends User {
  readonly token: string;
}

const cognito = new CognitoIdentityProviderClient();
const UserPoolId = readOutput(StackOutput.UserPoolId);
const ClientId = readOutput(StackOutput.ClientId);

/**
 * Creates a user with a permanent password, and signs in without the sign-in page.
 *
 * @param {User} user - The name, and whether to add the user to the managers.
 * @returns {Promise<TestUser>} The user with an access token.
 */
const createUser = async ({ name: Username, isManager }: User): Promise<TestUser> => {
  // The ending has one of each kind of character that Cognito asks for.
  const Password = `${randomBytes(12).toString("base64url")}aA1!`;
  await cognito.send(new AdminCreateUserCommand({
    UserPoolId,
    Username,
    MessageAction: "SUPPRESS",
  }));
  await cognito.send(new AdminSetUserPasswordCommand({
    UserPoolId,
    Username,
    Password,
    Permanent: true,
  }));

  if (isManager) {
    await cognito.send(new AdminAddUserToGroupCommand({
      UserPoolId,
      Username,
      GroupName: MANAGERS_GROUP,
    }));
  }

  const { AuthenticationResult } = await cognito.send(
    new AdminInitiateAuthCommand({
      UserPoolId,
      ClientId,
      AuthFlow: "ADMIN_USER_PASSWORD_AUTH",
      AuthParameters: { USERNAME: Username, PASSWORD: Password },
    }),
  );
  assert(AuthenticationResult?.AccessToken, `${Username} got no token`);

  return { name: Username, isManager, token: AuthenticationResult.AccessToken };
};

/**
 * Runs the work with new users, and always deletes them afterwards.
 *
 * @param {readonly User[]} users - The users to create.
 * @param {(users: readonly TestUser[]) => Promise<void>} work - Gets the signed-in users, in the
 *   same order.
 */
export const withTestUsers = async (
  users: readonly User[],
  work: (users: readonly TestUser[]) => Promise<void>,
): Promise<void> => {
  try {
    await work(await Promise.all(users.map(createUser)));
  } finally {
    // Settled, so one user that was never created does not keep the others from being deleted.
    await Promise.allSettled(
      users.map(({ name: Username }) => cognito.send(new AdminDeleteUserCommand({
        UserPoolId,
        Username,
      }))),
    );
  }
};
