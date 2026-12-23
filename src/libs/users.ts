import { HttpStatus, MANAGERS_GROUP, type Report, type User } from "../types";
import { RequestError, type JsonObject } from "./http";

/** What API Gateway adds to a request after it has checked the token. */
export interface SignedInEvent {
  readonly requestContext: { readonly authorizer: { readonly jwt: { readonly claims: JsonObject } } };
}

/**
 * API Gateway turns the list of groups into text, such as "[managers auditors]".
 *
 * @param {unknown} claim - The `cognito:groups` claim, missing for people without groups.
 * @returns {readonly string[]} The names of the groups.
 */
const parseGroups = (claim: unknown): readonly string[] =>
  typeof claim === "string" && claim.startsWith("[") && claim.endsWith("]") ? claim.slice(1, -1).split(" ") : [];

/**
 * Who sent the request, according to the token that API Gateway verified.
 *
 * @param {SignedInEvent} event - The part of the request that API Gateway adds.
 * @returns {User} The user's name and role.
 * @throws {Error} If the token has no username.
 */
export const readUser = ({ requestContext }: SignedInEvent): User => {
  const { username, "cognito:groups": groups } = requestContext.authorizer.jwt.claims;

  // API Gateway only lets access tokens through, and those always have a username.
  if (typeof username !== "string" || !username) throw new Error("the token has no username");

  return { name: username, isManager: parseGroups(groups).includes(MANAGERS_GROUP) };
};

/**
 * Throws a 403 unless the user is a manager.
 *
 * @param {User} user - The signed-in user.
 * @throws {RequestError} A 403 if the user is not a manager.
 */
export const requireManager = ({ isManager }: User): void => {
  if (!isManager) throw new RequestError(HttpStatus.Forbidden, "only managers can do this");
};

/**
 * Managers may view every report, and employees only their own.
 *
 * @param {User} user - Who wants to see the report.
 * @param {Pick<Report, "employee">} report - The report, or at least its owner.
 * @returns {boolean} Whether the user may see it.
 */
export const canView = ({ name, isManager }: User, { employee }: Pick<Report, "employee">): boolean =>
  isManager || employee === name;
