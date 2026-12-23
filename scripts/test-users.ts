import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import {
  AdminAddUserToGroupCommand,
  AdminCreateUserCommand,
  AdminDeleteUserCommand,
  AdminInitiateAuthCommand,
  AdminSetUserPasswordCommand,
  CognitoIdentityProviderClient,
  CognitoIdentityProviderServiceException,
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
 * Tells if Cognito surely created no user. A failure of the network or the server may come after the
 * user was created. So may a refusal of a retry, because the lost first attempt may have worked.
 *
 * @param {unknown} err - Why the creation failed.
 * @returns {boolean} Whether Cognito refused the first and only attempt.
 */
const isCertainRefusal = (err: unknown): boolean =>
  err instanceof CognitoIdentityProviderServiceException &&
  err.$fault === "client" &&
  err.$metadata.attempts === 1;

/**
 * Creates a user that cannot sign in yet. If this succeeds, the user belongs to this run.
 *
 * @param {User} user - The user to create.
 * @throws {Error} If the user was not created, or if that is not certain.
 */
const createUser = async ({ name: Username }: User): Promise<void> => {
  try {
    await cognito.send(new AdminCreateUserCommand({
      UserPoolId,
      Username,
      MessageAction: "SUPPRESS",
    }));
  } catch (err) {
    if (isCertainRefusal(err)) throw err;

    // Deleting it could remove the user of somebody else, so a person has to look.
    throw new Error(`${Username} may be left in the user pool: it is not certain who created it`, { cause: err });
  }
};

/**
 * Gives a new user a permanent password, and signs in without the sign-in page.
 *
 * @param {User} user - The name, and whether to add the user to the managers.
 * @returns {Promise<TestUser>} The user with an access token.
 */
const signInUser = async ({ name: Username, isManager }: User): Promise<TestUser> => {
  // The ending has one of each kind of character that Cognito asks for.
  const Password = `${randomBytes(12).toString("base64url")}aA1!`;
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
 * Deletes a user that this run created.
 *
 * @param {User} user - The user to delete.
 * @throws {Error} If the user may still be there.
 */
const deleteUser = async ({ name: Username }: User): Promise<void> => {
  try {
    await cognito.send(new AdminDeleteUserCommand({ UserPoolId, Username }));
  } catch (err) {
    throw new Error(`could not delete ${Username} from the user pool`, { cause: err });
  }
};

/**
 * Collects what went wrong in work that has settled.
 *
 * @param {ReadonlyArray<PromiseSettledResult<unknown>>} results - The outcomes.
 * @returns {readonly unknown[]} The reasons of those that failed.
 */
const errorsOf = (results: ReadonlyArray<PromiseSettledResult<unknown>>): readonly unknown[] =>
  results.flatMap((result) => (result.status === "rejected" ? [result.reason] : []));

/**
 * Throws a single error unchanged, and several as one that lists them all.
 *
 * @param {readonly unknown[]} errors - What went wrong, the original problem first.
 * @throws {Error} If there is any error.
 */
const throwAny = (errors: readonly unknown[]): void => {
  if (errors.length > 1) throw new AggregateError(errors, errors.map(String).join("; "), { cause: errors[0] });
  if (errors.length) throw errors[0];
};

/**
 * Signs the users in, and runs the work once all of them are ready.
 *
 * @param {readonly User[]} users - Users that exist.
 * @param {(users: readonly TestUser[]) => Promise<void>} work - Gets the signed-in users.
 * @throws {Error} If a sign-in or the work fails.
 */
const runSignedIn = async (
  users: readonly User[],
  work: (users: readonly TestUser[]) => Promise<void>,
): Promise<void> => {
  const signIns = await Promise.allSettled(users.map(signInUser));
  throwAny(errorsOf(signIns));
  await work(signIns.flatMap((result) => (result.status === "fulfilled" ? [result.value] : [])));
};

/**
 * Runs the work with new users, and afterwards deletes those that it created, and no others.
 *
 * @param {readonly User[]} users - The users to create.
 * @param {(users: readonly TestUser[]) => Promise<void>} work - Gets the signed-in users, in the
 *   same order. Does not run if a user is missing.
 * @throws {Error} If the setup, the work or the cleanup fails. An `AggregateError` if several do.
 */
export const withTestUsers = async (
  users: readonly User[],
  work: (users: readonly TestUser[]) => Promise<void>,
): Promise<void> => {
  // Every step settles before the next one, so no user is created or used after the cleanup.
  const creations = await Promise.allSettled(users.map(createUser));
  const owned = users.filter((_, index) => creations[index]?.status === "fulfilled");
  const runs = owned.length === users.length ? await Promise.allSettled([runSignedIn(users, work)]) : [];
  const deletions = await Promise.allSettled(owned.map(deleteUser));
  throwAny(errorsOf([...creations, ...runs, ...deletions]));
};
