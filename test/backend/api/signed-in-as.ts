import type { SignedInEvent } from "../../../src/libs";

/**
 * The part of a request that API Gateway adds for a signed-in person.
 *
 * @param {string} username - The name in the token.
 * @param {...string} groups - The Cognito groups in the token.
 * @returns {SignedInEvent} The part to spread into a test's event.
 */
export const signedInAs = (username: string, ...groups: readonly string[]): SignedInEvent => ({
  requestContext: {
    requestId: "api-request-1",
    authorizer: {
      jwt: {
        claims: {
          username,
          ...(groups.length ? { "cognito:groups": `[${groups.join(" ")}]` } : {}),
        },
      },
    },
  },
});
